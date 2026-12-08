import { randomId } from '@/lib/utils'
import { Page, expect, test } from '@playwright/test'
import { navigateToGroup, waitForExpenseList } from '../helpers'
import { createExpenseViaAPI, createGroupViaAPI } from '../helpers/batch-api'

/**
 * Guessing an expense's category from its title, against the stubbed model in
 * `tests/fixtures/receipt-extraction-stub.cjs`: every title is "General" at once, except
 * `SLOW_TAXI_TITLE`, which is Taxi after three seconds, and `BUSY_GEMINI_TITLE`, which Gemini
 * refuses and OpenRouter answers.
 */
const SLOW_TAXI_TITLE = 'Slow taxi to the airport'
const BUSY_GEMINI_TITLE = 'Taxi while Gemini is busy'
// A title of each kind for one test: the server reuses an answer for the same title for a minute,
// so tests sharing a title saw each other's answers.
const slowTaxi = () => `${SLOW_TAXI_TITLE} ${randomId(4)}`
const busyGemini = () => `${BUSY_GEMINI_TITLE} ${randomId(4)}`

// A 2x2 JPEG, as in `receipt-scan.spec.ts`: the scanner draws it to a canvas before sending it.
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAACAAIBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APn+v//Z',
  'base64',
)

async function storedCategoryId(page: Page, groupId: string, title: string) {
  return page.evaluate(
    async ({ groupId, title }) => {
      const call = async (path: string, input: unknown) => {
        const query = encodeURIComponent(JSON.stringify({ json: input }))
        const res = await fetch(`/api/trpc/${path}?input=${query}`)
        return (await res.json()).result.data.json
      }
      const { expenses } = await call('groups.expenses.list', { groupId })
      const listed = expenses.find(
        (expense: { title: string }) => expense.title === title,
      )
      if (!listed) return undefined
      const { expense } = await call('groups.expenses.get', {
        groupId,
        expenseId: listed.id,
      })
      return expense.categoryId as number
    },
    { groupId, title },
  )
}

async function startExpense(page: Page, title: string, query = '') {
  await page.goto('/groups')
  const groupId = await createGroupViaAPI(page, `guess ${randomId(4)}`, [
    'Alice',
    'Bob',
  ])
  await page.goto(`/groups/${groupId}/expenses/create${query}`)
  await page.locator('[name="title"]').fill(title)
  // Leaving the title is what asks for the guess.
  await page.getByRole('textbox', { name: 'Amount' }).fill('25.00')
  await page.getByTestId('paid-by-select-0').click()
  await page.getByRole('option', { name: 'Alice' }).click()
  return groupId
}

/** An expense saved as Groceries, open in the edit form. */
async function editGroceries(page: Page) {
  await page.goto('/groups')
  const groupId = await createGroupViaAPI(page, `guess edit ${randomId(4)}`, [
    'Alice',
    'Bob',
  ])
  const expenseId = await createExpenseViaAPI(page, groupId, {
    title: 'Lidl',
    amount: 2500,
    payerName: 'Alice',
    category: 9,
  })
  await page.goto(`/groups/${groupId}/expenses/${expenseId}/edit`)
  const trigger = page.getByTestId('category-trigger')
  await expect(trigger).toHaveAttribute('title', 'Groceries')
  return { groupId, trigger }
}

test.describe('Guessing the category', () => {
  test('a guess still out when Create is pressed reaches the expense', async ({
    page,
  }) => {
    const title = slowTaxi()
    // Pressing Create before the answer came back used to throw it away: the form was gone, and
    // the expense kept "General" for good.
    const groupId = await startExpense(page, title)
    await page.getByRole('button', { name: 'Create' }).click()
    await page.waitForURL(/\/groups\/[^/]+\/expenses$/)

    // Saved before the guess: still General a moment later...
    expect(await storedCategoryId(page, groupId, title)).toBe(0)
    // ...and Taxi once the server's own guess comes back.
    await expect
      .poll(() => storedCategoryId(page, groupId, title), {
        timeout: 15_000,
      })
      .toBe(35)
  })

  test('a category the form opened with is kept, even saved before the guess', async ({
    page,
  }) => {
    const title = slowTaxi()
    // A link can open the form with a category, as a payment opens with Payment. Typing a title
    // and saving at once must not let the server's guess replace it.
    const groupId = await startExpense(page, title, '?categoryId=8')
    await expect(page.getByTestId('category-trigger')).toHaveAttribute(
      'title',
      'Dining Out',
    )
    await page.getByRole('button', { name: 'Create' }).click()
    await page.waitForURL(/\/groups\/[^/]+\/expenses$/)
    await page.waitForTimeout(5_000)
    expect(await storedCategoryId(page, groupId, title)).toBe(8)
  })

  test('an expense saved offline is guessed when it arrives', async ({
    page,
    context,
  }) => {
    const title = slowTaxi()
    // Offline the form cannot ask at all. The outbox carries the request with the expense, and the
    // server guesses once it has it.
    await page.goto('/groups')
    const groupId = await createGroupViaAPI(page, `guess off ${randomId(4)}`, [
      'Alice',
      'Bob',
    ])
    // As in `offline.spec.ts`: an expense in the list is how to tell the offline page is ready.
    await createExpenseViaAPI(page, groupId, {
      title: 'Before',
      amount: 1000,
      payerName: 'Alice',
    })
    await navigateToGroup(page, groupId)
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await page.reload()
    await expect
      .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
      .toBe(true)
    await expect
      .poll(() =>
        page.evaluate(async (id) => {
          const cache = await caches.open('spliit-pages-v1')
          return !!(await cache.match(`/groups/${id}/expenses/create`))
        }, groupId),
      )
      .toBe(true)

    await context.setOffline(true)
    await page.reload()
    await expect(page.getByTestId('offline-banner')).toBeVisible()
    await expect(page.getByTestId('expense-title')).toHaveText('Before')
    await page.getByRole('link', { name: 'Create expense' }).first().click()
    await page.waitForURL(/\/expenses\/create$/)
    await page.locator('[name="title"]').fill(title)
    await page.getByRole('textbox', { name: 'Amount' }).fill('25.00')
    await page.getByRole('button', { name: 'Create' }).click()
    await page.waitForURL(/\/expenses$/)
    await expect(page.locator('[data-testid^="pending-expense-"]')).toHaveCount(
      1,
    )

    await context.setOffline(false)
    await expect(page.locator('[data-testid^="pending-expense-"]')).toHaveCount(
      0,
    )
    expect(await storedCategoryId(page, groupId, title)).toBe(0)
    await expect
      .poll(() => storedCategoryId(page, groupId, title), {
        timeout: 15_000,
      })
      .toBe(35)
  })

  test('a busy Gemini hands the guess to OpenRouter', async ({ page }) => {
    const title = busyGemini()
    await startExpense(page, title)
    await expect(page.getByTestId('category-trigger')).toHaveAttribute(
      'title',
      'Taxi',
    )
  })

  test('a category picked by hand while the guess is out is kept', async ({
    page,
  }) => {
    const title = slowTaxi()
    const groupId = await startExpense(page, title)
    await page.getByTestId('category-trigger').click()
    await page.getByRole('option', { name: 'Groceries' }).first().click()
    await expect(page.getByTestId('category-trigger')).toHaveAttribute(
      'title',
      'Groceries',
    )

    // The guess lands now; it used to replace the pick.
    await page.waitForTimeout(4_000)
    await expect(page.getByTestId('category-trigger')).toHaveAttribute(
      'title',
      'Groceries',
    )

    await page.getByRole('button', { name: 'Create' }).click()
    await page.waitForURL(/\/groups\/[^/]+\/expenses$/)
    await page.waitForTimeout(4_000)
    expect(await storedCategoryId(page, groupId, title)).toBe(9)
  })

  test('leaving a title read from a receipt keeps the receipt’s category', async ({
    page,
  }) => {
    // The receipt fixture says Music. Leaving its title used to ask for a guess from the title
    // alone — "General", here — which then replaced what the receipt said.
    await page.goto('/groups')
    const groupId = await createGroupViaAPI(page, `guess scan ${randomId(4)}`, [
      'Alice',
      'Bob',
    ])
    await navigateToGroup(page, groupId)
    await waitForExpenseList(page)
    await page
      .getByRole('button', { name: /create expense from receipt/i })
      .or(page.getByRole('button', { name: /^scan a receipt$/i }))
      .filter({ visible: true })
      .first()
      .click()
    await page.locator('input[type="file"]').first().setInputFiles({
      name: 'receipt.jpg',
      mimeType: 'image/jpeg',
      buffer: JPEG,
    })
    await page.getByRole('button', { name: /analyze receipt/i }).click()
    await page
      .getByRole('button', { name: /^continue$/i })
      .click({ timeout: 30_000 })
    await page.waitForURL(/fromReceipt=true/)

    const trigger = page.getByTestId('category-trigger')
    await expect(trigger).toHaveAttribute('title', 'Music')
    await page.locator('[name="title"]').click()
    await page.getByRole('textbox', { name: 'Amount' }).click()
    await page.waitForTimeout(1_500)
    await expect(trigger).toHaveAttribute('title', 'Music')
  })
  test('a receipt that names no category has one guessed from its title', async ({
    page,
  }) => {
    const title = slowTaxi()
    // The model says 0 when it is not sure. The merchant's name is then guessed from at once —
    // nobody has to touch the title for it.
    await page.goto('/groups')
    const groupId = await createGroupViaAPI(page, `guess rcpt ${randomId(4)}`, [
      'Alice',
      'Bob',
    ])
    await page.goto(`/groups/${groupId}/expenses`)
    await page.evaluate((title) => {
      sessionStorage.setItem(
        'pendingReceiptData',
        JSON.stringify({ title, amount: 25, categoryId: 0, items: [] }),
      )
    }, title)
    await page.goto(`/groups/${groupId}/expenses/create?fromReceipt=true`)

    await expect(page.locator('[name="title"]')).toHaveValue(title)
    await expect(page.getByTestId('category-trigger')).toHaveAttribute(
      'title',
      'Taxi',
      { timeout: 10_000 },
    )
  })

  test('renaming an expense being edited guesses its category again', async ({
    page,
  }) => {
    const title = busyGemini()
    const { trigger } = await editGroceries(page)
    await page.locator('[name="title"]').fill(title)
    await page.getByRole('textbox', { name: 'Amount' }).click()
    await expect(trigger).toHaveAttribute('title', 'Taxi')
  })

  test('an edit saved before its guess comes back still gets it', async ({
    page,
  }) => {
    const title = slowTaxi()
    const { groupId } = await editGroceries(page)
    await page.locator('[name="title"]').fill(title)
    await page.getByRole('button', { name: 'Save' }).click()
    await page.waitForURL(/\/groups\/[^/]+(\/expenses)?$/)

    expect(await storedCategoryId(page, groupId, title)).toBe(9)
    await expect
      .poll(() => storedCategoryId(page, groupId, title), {
        timeout: 15_000,
      })
      .toBe(35)
  })

  test('leaving an edited title without changing it keeps the category', async ({
    page,
  }) => {
    // Blurring the title used to ask for a guess whatever happened to it — "General", here —
    // and replace the category the expense was saved with.
    const { trigger } = await editGroceries(page)
    await page.locator('[name="title"]').click()
    await page.getByRole('textbox', { name: 'Amount' }).click()
    await page.waitForTimeout(1_500)
    await expect(trigger).toHaveAttribute('title', 'Groceries')
  })
})
