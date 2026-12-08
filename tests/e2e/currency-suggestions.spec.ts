import { randomId } from '@/lib/utils'
import { expect, test, type Page } from '@playwright/test'
import { createGroupViaAPI } from '../helpers/batch-api'

async function trpc(page: Page, path: string, input: unknown, query = false) {
  return page.evaluate(
    async ([path, input, query]) => {
      const body = JSON.stringify({ json: input })
      const res = query
        ? await fetch(`/api/trpc/${path}?input=${encodeURIComponent(body)}`)
        : await fetch(`/api/trpc/${path}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
          })
      return (await res.json()).result.data.json
    },
    [path, input, query] as const,
  )
}

/** An expense entered in `currency` and converted into the group's euros. */
async function expenseIn(
  page: Page,
  groupId: string,
  participants: { id: string }[],
  currency: string,
) {
  await trpc(page, 'groups.expenses.create', {
    groupId,
    expenseFormValues: {
      expenseDate: new Date().toISOString(),
      title: `Paid in ${currency}`,
      category: 0,
      paidBy: [{ participant: participants[0].id, amount: '10.00' }],
      paidFor: participants.map((p) => ({ participant: p.id, shares: '1' })),
      splitMode: 'EVENLY',
      saveDefaultSplittingOptions: false,
      isReimbursement: false,
      documents: [],
      notes: '',
      recurrenceRule: 'NONE',
      items: [],
      originalAmount: '20',
      originalCurrency: currency,
      conversionRate: '0.5',
    },
  })
}

/**
 * The currency picker used to offer the same five "most common" currencies — USD, EUR, JPY, GBP,
 * CNY — to every group, so the one wanted was usually further down the list.
 */
test('the currency picker suggests the group’s currencies, then this device’s', async ({
  page,
}) => {
  await page.goto('/groups')
  const groupId = await createGroupViaAPI(
    page,
    `Currencies ${randomId(4)}`,
    ['Alice', 'Bob'],
    'EUR',
  )
  const { group } = await trpc(page, 'groups.get', { groupId }, true)
  await expenseIn(page, groupId, group.participants, 'USD')
  await expenseIn(page, groupId, group.participants, 'ALL')
  await expenseIn(page, groupId, group.participants, 'ALL')
  // Saved in pounds in another group on this device.
  await page.evaluate(() =>
    localStorage.setItem('spliit-recent-currencies', JSON.stringify(['GBP'])),
  )

  await page.goto(`/groups/${groupId}/expenses/create`)
  await page.getByTestId('currency-trigger').click()

  const suggested = page.locator('[cmdk-group]', {
    has: page.locator('[cmdk-group-heading]', { hasText: /^Suggested$/ }),
  })
  // The group's own currency, its most used one, its other one, then this device's.
  await expect(suggested.locator('[cmdk-item]')).toHaveText([
    /\(EUR\)$/,
    /\(ALL\)$/,
    /\(USD\)$/,
    /\(GBP\)$/,
  ])
  await expect(page.getByText('Most common')).toHaveCount(0)
})

test('a group with no history is offered its own currency, not a fixed five', async ({
  page,
}) => {
  await page.goto('/groups')
  const groupId = await createGroupViaAPI(
    page,
    `Currencies new ${randomId(4)}`,
    ['Alice', 'Bob'],
    'EUR',
  )
  await page.evaluate(() => localStorage.removeItem('spliit-recent-currencies'))

  await page.goto(`/groups/${groupId}/expenses/create`)
  await page.getByTestId('currency-trigger').click()

  const suggested = page.locator('[cmdk-group]', {
    has: page.locator('[cmdk-group-heading]', { hasText: /^Suggested$/ }),
  })
  await expect(suggested.locator('[cmdk-item]')).toHaveText([/\(EUR\)$/])
  // Everything else is still there, below, and searchable.
  await page.getByPlaceholder(/search/i).fill('lek')
  await expect(
    page.locator('[cmdk-item]').filter({ hasText: /\(ALL\)$/ }),
  ).toHaveCount(1)
})

test('saving an expense in another currency puts it among this device’s suggestions', async ({
  page,
}) => {
  // The rate comes from the exchange-rate service; answered here, so the test needs no network.
  await page.route('**/api.frankfurter.dev/**', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        date: '2026-12-08',
        base: 'ALL',
        quote: 'EUR',
        rate: 0.0107,
      }),
    }),
  )
  await page.goto('/groups')
  const groupId = await createGroupViaAPI(
    page,
    `Currencies save ${randomId(4)}`,
    ['Alice', 'Bob'],
    'EUR',
  )
  await page.evaluate(() => localStorage.removeItem('spliit-recent-currencies'))

  await page.goto(`/groups/${groupId}/expenses/create`)
  await page.locator('[name="title"]').fill('Byrek')
  await page.getByTestId('currency-trigger').click()
  await page.getByPlaceholder(/search/i).fill('ALL')
  await page
    .locator('[cmdk-item]')
    .filter({ hasText: /\(ALL\)$/ })
    .click()
  await expect(page.getByTestId('currency-trigger')).toContainText('ALL')
  await page.getByRole('textbox', { name: 'Amount' }).fill('500')
  await page.getByTestId('paid-by-select-0').click()
  await page.getByRole('option', { name: 'Alice' }).click()
  await page.getByRole('button', { name: 'Create' }).click()
  await page.waitForURL(/\/groups\/[^/]+\/expenses$/)

  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem('spliit-recent-currencies') ?? '[]'),
    ),
  ).toEqual(['ALL'])
})
