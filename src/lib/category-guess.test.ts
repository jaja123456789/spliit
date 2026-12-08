const mockGetCategories = jest.fn()
const mockOpenRouterCreate = jest.fn()
const mockUpdateMany = jest.fn()

jest.mock('@/lib/api', () => ({ getCategories: mockGetCategories }))
jest.mock('@/lib/prisma', () => ({
  prisma: { expense: { updateMany: mockUpdateMany } },
}))
jest.mock('openai', () =>
  jest.fn().mockImplementation(() => ({
    chat: { completions: { create: mockOpenRouterCreate } },
  })),
)

const originalEnv = process.env
const originalFetch = global.fetch

const baseEnv = {
  POSTGRES_PRISMA_URL: 'postgresql://postgres:password@localhost:5432/spliit',
  POSTGRES_URL_NON_POOLING:
    'postgresql://postgres:password@localhost:5432/spliit',
  NEXT_PUBLIC_ENABLE_CATEGORY_EXTRACT: 'true',
  GEMINI_API_KEY: 'gemini-key',
  OPENROUTER_API_KEY: 'openrouter-key',
}

function geminiAnswer(text: string, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue({
      candidates: [{ content: { parts: [{ text }] } }],
    }),
  } as unknown as Response
}

function openRouterAnswer(content: string | null) {
  return { choices: [{ message: { content } }] }
}

async function load(overrides: NodeJS.ProcessEnv = {}) {
  jest.resetModules()
  process.env = { ...baseEnv, ...overrides }
  Object.keys(process.env).forEach((key) => {
    if (process.env[key] === undefined) delete process.env[key]
  })
  return import('./category-guess')
}

describe('guessing a category from a title', () => {
  let fetchMock: jest.Mock
  let warn: jest.SpyInstance

  beforeEach(() => {
    // The guesses in flight and the recent answers live on `globalThis`, which outlives
    // `jest.resetModules()`: without this, one test's answer is the next test's cache hit.
    delete (globalThis as { spliitCategoryGuesses?: unknown })
      .spliitCategoryGuesses
    mockGetCategories.mockReset().mockResolvedValue([
      { id: 0, grouping: 'Uncategorized', name: 'General' },
      { id: 9, grouping: 'Food and Drink', name: 'Groceries' },
      { id: 35, grouping: 'Transportation', name: 'Taxi' },
    ])
    mockOpenRouterCreate.mockReset()
    mockUpdateMany.mockReset().mockResolvedValue({ count: 1 })
    fetchMock = jest.fn()
    global.fetch = fetchMock as unknown as typeof fetch
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    process.env = originalEnv
    global.fetch = originalFetch
    warn.mockRestore()
  })

  it('asks Gemini Flash-Lite first, with its thinking at the minimum', async () => {
    fetchMock.mockResolvedValueOnce(geminiAnswer('9'))
    const { guessCategory } = await load()

    await expect(guessCategory('Lidl weekly shop')).resolves.toBe(9)

    expect(mockOpenRouterCreate).not.toHaveBeenCalled()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toContain('/models/gemini-3.5-flash-lite:generateContent')
    const body = JSON.parse(init.body)
    expect(body.generationConfig.thinkingConfig).toEqual({
      thinkingLevel: 'MINIMAL',
    })
    expect(body.contents[0].parts[0].text).toBe('Lidl weekly shop')
    expect(body.systemInstruction.parts[0].text).toContain(
      '"Food and Drink/Groceries" (ID: 9)',
    )
  })

  it('sends only the start of a long title', async () => {
    fetchMock.mockResolvedValueOnce(geminiAnswer('9'))
    const { guessCategory } = await load()

    await guessCategory('x'.repeat(80))

    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(body.contents[0].parts[0].text).toHaveLength(50)
  })

  it.each([
    ['is busy', () => Promise.resolve(geminiAnswer('', 503))],
    ['is rate limited', () => Promise.resolve(geminiAnswer('', 429))],
    [
      'times out',
      () =>
        Promise.reject(
          Object.assign(new Error('aborted'), { name: 'TimeoutError' }),
        ),
    ],
    [
      'answers with no ID',
      () => Promise.resolve(geminiAnswer('Taxi, I think')),
    ],
    [
      'answers with an ID not in the list',
      () => Promise.resolve(geminiAnswer('99')),
    ],
  ])('asks OpenRouter when Gemini %s', async (_, gemini) => {
    fetchMock.mockImplementationOnce(gemini)
    mockOpenRouterCreate.mockResolvedValueOnce(
      openRouterAnswer('<think>a ride</think> 35'),
    )
    const { guessCategory } = await load()

    await expect(guessCategory('Taxi to airport')).resolves.toBe(35)
    expect(mockOpenRouterCreate).toHaveBeenCalledTimes(1)
  })

  it('works with only an OpenRouter key, as every setup did before', async () => {
    mockOpenRouterCreate.mockResolvedValueOnce(openRouterAnswer('35'))
    const { guessCategory } = await load({ GEMINI_API_KEY: undefined })

    await expect(guessCategory('Taxi')).resolves.toBe(35)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('says it could not tell — null, not "General" — when nobody answers', async () => {
    fetchMock.mockResolvedValueOnce(geminiAnswer('', 503))
    mockOpenRouterCreate.mockRejectedValueOnce(new Error('429'))
    const { guessCategory } = await load()

    await expect(guessCategory('Taxi')).resolves.toBeNull()
  })

  it('treats "General" as an answer', async () => {
    fetchMock.mockResolvedValueOnce(geminiAnswer('0'))
    const { guessCategory } = await load()

    await expect(guessCategory('Misc')).resolves.toBe(0)
  })

  it('shares one request between two askers of the same title', async () => {
    let answer: (response: Response) => void = () => {}
    fetchMock.mockReturnValueOnce(
      new Promise<Response>((resolve) => (answer = resolve)),
    )
    const { guessCategory } = await load()

    const fromTheForm = guessCategory('Lidl')
    const afterSave = guessCategory(' Lidl ')
    answer(geminiAnswer('9'))

    await expect(Promise.all([fromTheForm, afterSave])).resolves.toEqual([9, 9])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reuses an answer from the last minute, so a save right after costs nothing', async () => {
    // The form's guess can land on the server a moment before the save asks for the same title.
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000)
    fetchMock.mockResolvedValueOnce(geminiAnswer('9'))
    const { guessCategory } = await load()

    await expect(guessCategory('Lidl')).resolves.toBe(9)
    now.mockReturnValue(1_000_000 + 59_000)
    await expect(guessCategory('Lidl')).resolves.toBe(9)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    // A minute on, it is asked again.
    now.mockReturnValue(1_000_000 + 61_000)
    fetchMock.mockResolvedValueOnce(geminiAnswer('35'))
    await expect(guessCategory('Lidl')).resolves.toBe(35)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    now.mockRestore()
  })

  it('does not reuse a failure', async () => {
    fetchMock
      .mockResolvedValueOnce(geminiAnswer('', 503))
      .mockResolvedValueOnce(geminiAnswer('9'))
    mockOpenRouterCreate.mockRejectedValueOnce(new Error('429'))
    const { guessCategory } = await load()

    await expect(guessCategory('Lidl')).resolves.toBeNull()
    await expect(guessCategory('Lidl')).resolves.toBe(9)
  })

  describe('after a save', () => {
    const saved = {
      groupId: 'group',
      expenseId: 'expense',
      title: 'Lidl',
      savedCategoryId: 0,
      retryDelaysMs: [0, 0],
    }

    it('writes the guess only over the category and title it was saved with', async () => {
      fetchMock.mockResolvedValueOnce(geminiAnswer('9'))
      const { guessCategoryAfterSave } = await load()

      await guessCategoryAfterSave(saved)

      expect(mockUpdateMany).toHaveBeenCalledWith({
        where: {
          id: 'expense',
          groupId: 'group',
          title: 'Lidl',
          categoryId: 0,
        },
        data: { categoryId: 9 },
      })
    })

    it('asks again, twice, while nobody answers', async () => {
      // Two slow answers in a row is what the real free tier did to one save in five.
      fetchMock
        .mockResolvedValueOnce(geminiAnswer('', 503))
        .mockResolvedValueOnce(geminiAnswer('', 503))
        .mockResolvedValueOnce(geminiAnswer('9'))
      mockOpenRouterCreate.mockRejectedValue(new Error('429'))
      const { guessCategoryAfterSave } = await load()

      await guessCategoryAfterSave(saved)

      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(mockUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { categoryId: 9 } }),
      )
    })

    it('gives up after the third ask', async () => {
      fetchMock.mockResolvedValue(geminiAnswer('', 503))
      mockOpenRouterCreate.mockRejectedValue(new Error('429'))
      const { guessCategoryAfterSave } = await load()

      await guessCategoryAfterSave(saved)

      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(mockUpdateMany).not.toHaveBeenCalled()
    })

    it('leaves the expense alone when the guess changes nothing or never comes', async () => {
      fetchMock.mockResolvedValueOnce(geminiAnswer('0'))
      const { guessCategoryAfterSave } = await load()
      await guessCategoryAfterSave(saved)

      fetchMock.mockResolvedValue(geminiAnswer('', 503))
      mockOpenRouterCreate.mockRejectedValue(new Error('429'))
      await guessCategoryAfterSave(saved)

      expect(mockUpdateMany).not.toHaveBeenCalled()
    })
  })
})
