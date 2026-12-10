import { prisma } from '@/lib/prisma'
import { randomId } from '@/lib/utils'
import { expect, Page, test } from '@playwright/test'
import { navigateToGroup } from '../helpers'
import { createExpenseViaAPI, createGroupViaAPI } from '../helpers/batch-api'

/**
 * Moving an expense to another group: chosen from the expense, checked in the other group's form —
 * which says who was left out or added — and moved with one press. It leaves one group and
 * arrives in the other, and both histories say so.
 */

async function twoGroups(
  page: Page,
  tripCurrency = 'USD',
  flatCurrency = 'USD',
) {
  await page.goto('/groups')
  const tripName = `Trip ${randomId(4)}`
  const flatName = `Flat ${randomId(4)}`
  const trip = await createGroupViaAPI(
    page,
    tripName,
    ['Ann', 'Bo', 'Cy'],
    tripCurrency,
  )
  const flat = await createGroupViaAPI(
    page,
    flatName,
    ['Ann', 'Bo', 'Di'],
    flatCurrency,
  )
  return { trip, flat, tripName, flatName }
}

test('an expense moves to another group, matching who can be matched', async ({
  page,
}) => {
  const { trip, flat, tripName, flatName } = await twoGroups(page)
  const expenseId = await createExpenseViaAPI(page, trip, {
    title: 'Pizza',
    amount: 3000,
    payerName: 'Ann',
  })
  await navigateToGroup(page, trip)
  await expect(page.getByTestId('expense-title')).toHaveText('Pizza')

  await page.getByTestId(`expense-actions-${expenseId}`).click()
  await page.getByRole('menuitem', { name: 'Move to another group' }).click()
  const dialog = page.getByTestId('move-expense-dialog')
  await dialog.getByRole('button', { name: flatName }).click()
  await page.waitForURL(`**/groups/${flat}/expenses/create?**`)

  // What the move changes, said before anything moves.
  const notice = page.getByTestId('move-notice')
  await expect(notice).toContainText(`from ${tripName}`)
  await expect(notice).toContainText(`Not in ${flatName}, so left out: Cy`)
  await expect(notice).toContainText(': Di')
  await expect(page.locator('[name="title"]')).toHaveValue('Pizza')
  // A move, not a new expense: titled so, and nothing to scan.
  await expect(
    page.getByRole('heading', { name: 'Move expense' }),
  ).toBeVisible()
  await expect(page.getByTestId('scan-receipt-in-form')).toHaveCount(0)

  await page.getByRole('button', { name: 'Move', exact: true }).click()
  await page.waitForURL(`**/groups/${flat}/expenses`)
  await expect(page.getByTestId('expense-title')).toHaveText('Pizza')

  // Ann paid $30 for Ann, Bo and Di: $20 back to her, $10 each from the other two.
  await page.getByRole('tab', { name: 'Balances' }).click()
  await expect(page.getByTestId('balances-list')).toContainText('$20.00')

  await page.getByRole('tab', { name: 'Activity' }).click()
  await expect(page.getByTestId('activity-list')).toContainText(
    `here from ${tripName}`,
  )

  // Gone from the trip, where the history says where it went and offers no restore.
  await navigateToGroup(page, trip)
  await expect(page.getByText('Nothing here yet')).toBeVisible()
  await page.getByRole('tab', { name: 'Activity' }).click()
  await expect(page.getByTestId('activity-list')).toContainText(
    `to ${flatName}`,
  )
  await expect(page.getByRole('button', { name: 'Restore' })).toHaveCount(0)
})

test('an expense moving to a group in another currency is converted at its own date’s rate', async ({
  page,
}) => {
  const asked: string[] = []
  await page.route('**/api.frankfurter.dev/**', (route) => {
    asked.push(route.request().url())
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        date: '2026-11-02',
        base: 'EUR',
        quote: 'USD',
        rate: 1.1,
      }),
    })
  })
  const { trip, flat, flatName } = await twoGroups(page, 'EUR', 'USD')
  const expenseId = await createExpenseViaAPI(page, trip, {
    title: 'Museum',
    amount: 3000,
    payerName: 'Bo',
    expenseDate: new Date('2026-11-02'),
  })

  // From the expense itself this time.
  await page.goto(`/groups/${trip}/expenses/${expenseId}/edit`)
  await page.getByRole('button', { name: 'Move to another group' }).click()
  await page
    .getByTestId('move-expense-dialog')
    .getByRole('button', { name: flatName })
    .click()
  await page.waitForURL(`**/groups/${flat}/expenses/create?**`)

  const notice = page.getByTestId('move-notice')
  await expect(notice).toContainText('Entered in EUR: converted to USD')
  await expect(notice).toContainText('1 EUR = 1.1 USD')
  expect(
    asked.some(
      (url) => url.includes('/EUR/USD') && url.includes('date=2026-11-02'),
    ),
  ).toBe(true)

  // Twice, quickly: it still moves once.
  const move = page.getByRole('button', { name: 'Move', exact: true })
  await move.dblclick()
  await page.waitForURL(`**/groups/${flat}/expenses`)
  await expect(page.getByTestId('expense-title')).toHaveCount(1)
  await expect(page.getByTestId('expense-title')).toHaveText('Museum')
  // €30.00 at 1.1.
  await expect(page.getByTestId('expenses-group-total')).toContainText('$33.00')
})

test('moving needs a connection', async ({ page, context }) => {
  const { trip, flat } = await twoGroups(page)
  const expenseId = await createExpenseViaAPI(page, trip, {
    title: 'Taxi',
    amount: 1500,
    payerName: 'Ann',
  })
  await page.goto(
    `/groups/${flat}/expenses/create?moveFrom=${trip}&expense=${expenseId}`,
  )
  await expect(page.getByTestId('move-notice')).toBeVisible()

  await context.setOffline(true)
  await expect(page.getByTestId('move-notice')).toContainText(
    'Moving needs a connection.',
  )
  await expect(
    page.getByRole('button', { name: 'Move', exact: true }),
  ).toBeDisabled()

  await context.setOffline(false)
  await expect(
    page.getByRole('button', { name: 'Move', exact: true }),
  ).toBeEnabled()
})

test.describe('right after a page loads', () => {
  // Without the service worker, so the account check below can be held back for sure.
  test.use({ serviceWorkers: 'block' })

  test('the choice of group lists this device’s groups while the app is still loading', async ({
    page,
  }) => {
    const { trip, flatName } = await twoGroups(page)
    const expenseId = await createExpenseViaAPI(page, trip, {
      title: 'Ferry',
      amount: 2000,
      payerName: 'Ann',
    })
    // The group list waits on the account check; hold that back as a slow phone would.
    await page.route('**/api/auth/session', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 5_000))
      await route.continue()
    })
    await page.goto(`/groups/${trip}/expenses/${expenseId}/edit`)
    await page.getByRole('button', { name: 'Move to another group' }).click()
    await expect(
      page
        .getByTestId('move-expense-dialog')
        .getByRole('button', { name: flatName }),
    ).toBeVisible({ timeout: 2_000 })
  })
})

test('between two groups in the same currency, an expense keeps the rate it was entered with', async ({
  page,
}) => {
  // Were the rate asked for again, it would come back as this, and the €30 would become €16.50.
  await page.route('**/api.frankfurter.dev/**', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        date: '2026-11-02',
        base: 'USD',
        quote: 'EUR',
        rate: 0.5,
      }),
    }),
  )
  const { trip, flat, flatName } = await twoGroups(page, 'EUR', 'EUR')
  const expenseId = await createExpenseViaAPI(page, trip, {
    title: 'Concert',
    amount: 3000,
    payerName: 'Ann',
    expenseDate: new Date('2026-11-02'),
  })
  // Entered as $33.00 at a rate typed in by hand: €30.00.
  await prisma.expense.update({
    where: { id: expenseId },
    data: {
      originalCurrency: 'USD',
      originalAmount: 3300,
      conversionRate: '0.909091',
    },
  })

  await page.goto(`/groups/${trip}/expenses/${expenseId}/edit`)
  await page.getByRole('button', { name: 'Move to another group' }).click()
  await page
    .getByTestId('move-expense-dialog')
    .getByRole('button', { name: flatName })
    .click()
  await page.waitForURL(`**/groups/${flat}/expenses/create?**`)
  const notice = page.getByTestId('move-notice')
  await expect(notice).toContainText('at the rate it was entered with')
  // The rate it shows is the one kept, not the one the mock would give.
  await expect(notice).toContainText('1 USD = 0.909091 EUR')
  await expect(notice).not.toContainText('0.5 EUR')
  await page.getByRole('button', { name: 'Move', exact: true }).click()
  await page.waitForURL(`**/groups/${flat}/expenses`)
  await expect(page.getByTestId('expenses-group-total')).toContainText('€30.00')
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('a long press on a row offers the move too', async ({ page }) => {
    const { trip, flat, flatName } = await twoGroups(page)
    const expenseId = await createExpenseViaAPI(page, trip, {
      title: 'Snacks',
      amount: 900,
      payerName: 'Ann',
    })
    await navigateToGroup(page, trip)
    const row = page.getByTestId(`expense-item-${expenseId}`)
    await expect(row).toBeVisible()
    // A finger held on the row, as `expense-row-actions.spec.ts` holds one.
    const hold = async () => {
      const box = (await row.boundingBox())!
      const at = {
        pointerType: 'touch',
        isPrimary: true,
        pointerId: 1,
        clientX: box.x + 40,
        clientY: box.y + box.height / 2,
      }
      await row.dispatchEvent('pointerdown', at)
      await page.waitForTimeout(700)
      await row.dispatchEvent('pointerup', at)
    }

    // Backing out of the choice leaves the list answering taps.
    await hold()
    await page.getByRole('button', { name: 'Move to another group' }).click()
    await expect(page.getByTestId('move-expense-dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('move-expense-dialog')).toHaveCount(0)
    await row.tap()
    await page.waitForURL(`**/expenses/${expenseId}/edit`)
    await page.goBack()
    await expect(row).toBeVisible()

    await hold()
    await page.getByRole('button', { name: 'Move to another group' }).click()
    await page
      .getByTestId('move-expense-dialog')
      .getByRole('button', { name: flatName })
      .click()
    await page.waitForURL(`**/groups/${flat}/expenses/create?**`)
    await expect(page.getByTestId('move-notice')).toBeVisible()
  })
})

test('closing the choice of group without choosing leaves the page as it was', async ({
  page,
}) => {
  const { trip } = await twoGroups(page)
  const expenseId = await createExpenseViaAPI(page, trip, {
    title: 'Bread',
    amount: 400,
    payerName: 'Ann',
  })
  await navigateToGroup(page, trip)
  await page.getByTestId(`expense-actions-${expenseId}`).click()
  await page.getByRole('menuitem', { name: 'Move to another group' }).click()
  await expect(page.getByTestId('move-expense-dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('move-expense-dialog')).toHaveCount(0)
  // Still answers a click: the row opens the expense.
  await page.getByTestId('expense-title').filter({ hasText: 'Bread' }).click()
  await page.waitForURL(`**/expenses/${expenseId}/edit`)
})
