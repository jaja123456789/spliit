import { randomId } from '@/lib/utils'
import { Browser, BrowserContext, expect, Page, test } from '@playwright/test'
import { signInWithMagicLink } from '../helpers'
import { createExpenseViaAPI, createGroupViaAPI } from '../helpers/batch-api'
import {
  startCuttableProxy,
  untilSavingSettles,
} from '../helpers/cuttable-proxy'

/**
 * Using the app with no network at all, on a phone-sized screen. The app runs behind a proxy
 * that the test switches off, because `setOffline` alone left the service worker reaching the
 * server (see `startCuttableProxy`). `setOffline` is still turned on, so the page knows it is
 * offline the way a phone's browser would.
 */

let proxy: Awaited<ReturnType<typeof startCuttableProxy>>
test.beforeEach(async () => {
  proxy = await startCuttableProxy()
})
test.afterEach(async () => {
  await proxy.close()
})

async function openApp(browser: Browser, storageState?: string) {
  const context = await browser.newContext({
    baseURL: proxy.url,
    viewport: { width: 390, height: 844 },
    storageState: storageState as never,
  })
  const page = await context.newPage()
  return { context, page }
}

/** Two groups, one with an expense, saved on this device as recently opened (Flat, then Trip). */
async function twoGroups(page: Page) {
  await page.goto('/groups')
  const tripName = `Trip ${randomId(4)}`
  const flatName = `Flat ${randomId(4)}`
  const trip = await createGroupViaAPI(page, tripName, ['Ann', 'Bo'])
  const flat = await createGroupViaAPI(page, flatName, ['Cy', 'Di'])
  await createExpenseViaAPI(page, trip, {
    title: 'Pizza',
    amount: 1000,
    payerName: 'Ann',
  })
  await page.evaluate(
    (ids) =>
      ids.forEach((id) => localStorage.setItem(`${id}-activeUser`, 'None')),
    [trip, flat],
  )
  // The worker installs on the first visit and is in charge from the next.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await page.reload()
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true)
  await page.goto(`/groups/${trip}/expenses`)
  await expect(page.getByTestId('expense-title')).toHaveText('Pizza')
  await page.goto(`/groups/${flat}/expenses`)
  await expect(page.getByText('Nothing here yet')).toBeVisible()
  return { trip, flat, tripName, flatName }
}

async function goOffline(context: BrowserContext, page: Page) {
  await untilSavingSettles(page)
  proxy.cut()
  await context.setOffline(true)
}

/** Whether the worker has saved something whose address has every one of `parts`. */
async function saved(page: Page, cacheName: string, ...parts: string[]) {
  return page.evaluate(
    async ({ cacheName, parts }) => {
      const cache = await caches.open(cacheName)
      return (await cache.keys()).some((key) =>
        parts.every((part) => decodeURIComponent(key.url).includes(part)),
      )
    },
    { cacheName, parts },
  )
}

test('the group list opens offline after a group has been opened since', async ({
  browser,
}) => {
  const { context, page } = await openApp(browser)
  const { trip, tripName, flatName } = await twoGroups(page)
  await page.goto('/groups')
  await expect(page.getByText(tripName)).toBeVisible()
  // Opening a group moves it to the top of the recent list: the list then asks about its groups
  // in a different order than the last time it was online.
  await page.getByText(tripName).click()
  await page.waitForURL(`**/groups/${trip}/expenses`)
  await expect(page.getByTestId('expense-title')).toHaveText('Pizza')

  await goOffline(context, page)
  await page.goto('/groups')
  await expect(page.getByText(tripName)).toBeVisible()
  await expect(page.getByText(flatName)).toBeVisible()
  await context.close()
})

test('a group opens offline from the group list', async ({ browser }) => {
  const { context, page } = await openApp(browser)
  const { trip, tripName } = await twoGroups(page)
  await page.goto('/groups')
  await expect(page.getByText(tripName)).toBeVisible()

  await goOffline(context, page)
  await page.getByText(tripName).click()
  await page.waitForURL(`**/groups/${trip}/expenses`)
  await expect(page.getByTestId('expense-title')).toHaveText('Pizza')

  // And back, by the header's link: a link the app had prefetched while online.
  await page.getByRole('link', { name: 'Groups', exact: true }).click()
  await page.waitForURL('**/groups')
  await expect(page.getByText(tripName)).toBeVisible()
  await context.close()
})

test('a link to a group itself, as a notification sends, opens offline', async ({
  browser,
}) => {
  const { context, page } = await openApp(browser)
  const { trip } = await twoGroups(page)

  await goOffline(context, page)
  await page.goto(`/groups/${trip}`)
  await page.waitForURL(`**/groups/${trip}/expenses`)
  await expect(page.getByTestId('expense-title')).toHaveText('Pizza')
  await context.close()
})

test("a group's tabs open offline, though only the list was opened online", async ({
  browser,
}) => {
  const { context, page } = await openApp(browser)
  const { trip, tripName } = await twoGroups(page)
  // Into the group the way a phone does it: from the list, without loading a page.
  await page.goto('/groups')
  await page.getByText(tripName).click()
  await page.waitForURL(`**/groups/${trip}/expenses`)
  await expect(page.getByTestId('expense-title')).toHaveText('Pizza')
  // Saved in the background a few seconds after the group opens.
  for (const tab of ['balances', 'stats', 'activity']) {
    await expect
      .poll(() => saved(page, 'spliit-pages-v1', `/groups/${trip}/${tab}`), {
        timeout: 20_000,
      })
      .toBe(true)
  }
  for (const procedure of [
    'groups.balances.list',
    'groups.payments.list',
    'groups.activities.list',
    'groups.expenses.facets',
  ]) {
    await expect
      .poll(
        () =>
          saved(
            page,
            'spliit-data-v1',
            `/${procedure}?`,
            `"groupId":"${trip}"`,
          ),
        { timeout: 20_000 },
      )
      .toBe(true)
  }

  await goOffline(context, page)
  await page.getByRole('tab', { name: 'Balances' }).click()
  await page.waitForURL(`**/groups/${trip}/balances`)
  await expect(page.getByTestId('balances-list')).toContainText('$5.00')
  await expect(page.getByTestId('payments-list')).toBeVisible()

  await page.getByRole('tab', { name: 'Stats' }).click()
  await page.waitForURL(`**/groups/${trip}/stats`)
  await expect(page.getByText('Group total')).toBeVisible()
  await expect(page.getByText('$10.00').first()).toBeVisible()

  await page.getByRole('tab', { name: 'More' }).click()
  await page.getByRole('link', { name: 'Activity' }).click()
  await page.waitForURL(`**/groups/${trip}/activity`)
  await expect(page.getByTestId('activity-list')).toContainText('Pizza')
  await context.close()
})

test('signed in, the group list still opens offline', async ({ browser }) => {
  // Signed in on the app's own address: the magic link comes back there. The session cookie
  // ignores the port, so it carries over to the proxy.
  const signIn = await browser.newContext({ baseURL: 'http://localhost:3000' })
  const signInPage = await signIn.newPage()
  await signInWithMagicLink(signInPage, `test-${randomId(4)}@example.com`)
  const storageState = await signIn.storageState()
  await signIn.close()

  const { context, page } = await openApp(browser, storageState as never)
  const { trip, tripName, flatName } = await twoGroups(page)
  await page.goto('/groups')
  await expect(page.getByText(tripName)).toBeVisible()
  await page.getByText(tripName).click()
  await page.waitForURL(`**/groups/${trip}/expenses`)
  await expect(page.getByTestId('expense-title')).toHaveText('Pizza')

  await goOffline(context, page)
  await page.goto('/groups')
  await expect(page.getByText(tripName)).toBeVisible()
  await expect(page.getByText(flatName)).toBeVisible()
  await context.close()
})
