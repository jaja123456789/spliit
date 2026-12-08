/**
 * Answers the receipt extractor's outbound calls from a fixture, so the scan flow can be tested
 * without an API key and without spending anyone's credits.
 *
 * Loaded into the *server* with `NODE_OPTIONS=--require ./tests/fixtures/receipt-extraction-stub.cjs`
 * (see `playwright.config.ts`), because the providers are called from the server action, not from
 * the browser — there is nothing for Playwright's request interception to catch.
 *
 * Three things here are load-bearing and were each found the hard way:
 *
 * - **Log to stderr, never stdout.** npm shells out to node and parses its stdout, so a `console.log`
 *   in a preload breaks `npm run` itself with a MODULE_NOT_FOUND for a path with the log line
 *   spliced into it.
 * - **Use a relative `--require` path.** An absolute Windows path inside `NODE_OPTIONS` gets
 *   rewritten by MSYS and the module is not found.
 * - **Block OpenRouter too.** It is the fallback provider, so a run that means to exercise the
 *   failure path would otherwise quietly succeed through it — and bill the account.
 *
 * `RECEIPT_STUB_MODE=error` makes both providers fail, which is how the failure screen is tested.
 *
 * It answers the category guess too, which asks Gemini with the title alone. Every title gets 0,
 * "General", at once — the category every expense starts with, so a test that never thinks about
 * guessing is not changed by it — except `SLOW_TAXI_TITLE`, which gets Taxi three seconds later:
 * long enough to press Create while the guess is still out. OpenRouter gets the same answers to
 * the same question: it is where the guess used to be asked, and where it still goes when Gemini
 * cannot answer — which `BUSY_GEMINI_TITLE` makes happen: Gemini answers it 503, OpenRouter Taxi.
 * Both match the start of a title, so each test can add something of its own: the server reuses
 * an answer for the same title for a minute, and tests sharing one title saw each other's.
 */

/**
 * Deliberately awkward: quantities above 1, so line expansion has to run, and a total larger than
 * the lines add up to — the "usually tax and service" branch of the lines check, and the case that
 * caught the minor-units bug in the first place.
 */
const FIXTURE = {
  amount: 87.4,
  date: '2026-08-11',
  title: 'Cervejaria Ramiro',
  categoryId: 5,
  currency: 'EUR',
  items: [
    { name: 'Gambas ao alhinho', quantity: 1, price: 18.5 },
    { name: 'Presa de porco preto', quantity: 2, unitPrice: 16.0, price: 32.0 },
    { name: 'Vinho verde', quantity: 1, price: 14.0 },
    { name: 'Pao e manteiga', quantity: 3, unitPrice: 1.5, price: 4.5 },
    { name: 'Cafe', quantity: 2, unitPrice: 1.4, price: 2.8 },
  ],
}

const SLOW_TAXI_TITLE = 'Slow taxi to the airport'
const BUSY_GEMINI_TITLE = 'Taxi while Gemini is busy'
const TAXI_CATEGORY_ID = 35

const MODE = process.env.RECEIPT_STUB_MODE || 'ok'
const log = (message) =>
  process.stderr.write('[receipt-stub] ' + message + '\n')

const rateLimited = () =>
  new Response('{"error":{"code":429,"message":"stubbed"}}', {
    status: 429,
    headers: { 'content-type': 'application/json' },
  })

const realFetch = globalThis.fetch
if (typeof realFetch === 'function') {
  globalThis.fetch = function stubbedFetch(input, init) {
    let url = ''
    try {
      url = typeof input === 'string' ? input : (input && input.url) || ''
    } catch {
      url = ''
    }

    const body = typeof (init && init.body) === 'string' ? init.body : ''
    const isGemini = url.includes('generativelanguage.googleapis.com')
    const isOpenRouter = url.includes('openrouter.ai')
    if (
      (isGemini && body.includes('"systemInstruction"')) ||
      (isOpenRouter && body.includes('Receive expense titles'))
    ) {
      const request = JSON.parse(body)
      const title = isGemini
        ? request.contents[0].parts[0].text
        : request.messages.find((message) => message.role === 'user').content
      if (isGemini && title.startsWith(BUSY_GEMINI_TITLE)) {
        log('answered a category guess 503 (Gemini, busy)')
        return Promise.resolve(
          new Response('{"error":{"code":503,"message":"stubbed busy"}}', {
            status: 503,
            headers: { 'content-type': 'application/json' },
          }),
        )
      }
      const slow = title.startsWith(SLOW_TAXI_TITLE)
      const taxi = slow || title.startsWith(BUSY_GEMINI_TITLE)
      const id = String(taxi ? TAXI_CATEGORY_ID : 0)
      log(
        'answered a category guess for ' +
          JSON.stringify(title) +
          (isGemini ? ' (Gemini)' : ' (OpenRouter)'),
      )
      const answer = () =>
        new Response(
          JSON.stringify(
            isGemini
              ? { candidates: [{ content: { parts: [{ text: id }] } }] }
              : {
                  id: 'stub',
                  object: 'chat.completion',
                  created: 0,
                  model: 'stub',
                  choices: [
                    {
                      index: 0,
                      finish_reason: 'stop',
                      message: { role: 'assistant', content: id },
                    },
                  ],
                },
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      return slow
        ? new Promise((resolve) => setTimeout(() => resolve(answer()), 3000))
        : Promise.resolve(answer())
    }

    if (url.includes('generativelanguage.googleapis.com')) {
      log('intercepted Gemini, mode=' + MODE)
      if (MODE === 'error') return Promise.resolve(rateLimited())
      return Promise.resolve(
        new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: JSON.stringify(FIXTURE) }] } },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
    }

    if (url.includes('openrouter.ai')) {
      log('blocked the OpenRouter fallback')
      return Promise.resolve(rateLimited())
    }

    return realFetch.call(this, input, init)
  }
  log('installed, mode=' + MODE)
}

module.exports = { FIXTURE, SLOW_TAXI_TITLE, BUSY_GEMINI_TITLE }
