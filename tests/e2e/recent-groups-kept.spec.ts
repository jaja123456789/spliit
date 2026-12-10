import { randomId } from '@/lib/utils'
import { expect, test } from '@playwright/test'
import { createGroupViaAPI } from '../helpers/batch-api'

// Without the service worker, so the account check below can be held back for sure.
test.use({ serviceWorkers: 'block' })

/**
 * Opening a group puts it at the top of this device's recent list. When that happened before the
 * list had loaded — the account check still out, on a slow connection — it was added to an empty
 * list, and the device's other groups, stars and archive were written over with it.
 */
test('opening a group while the list is still loading keeps the other groups', async ({
  page,
}) => {
  await page.goto('/groups')
  const first = await createGroupViaAPI(page, `First ${randomId(4)}`, ['Ann'])
  const second = await createGroupViaAPI(page, `Second ${randomId(4)}`, ['Bo'])
  await page.evaluate(
    (id) => localStorage.setItem('starredGroups', JSON.stringify([id])),
    first,
  )

  await page.route('**/api/auth/session', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 5_000))
    await route.continue()
  })
  await page.goto(`/groups/${second}/expenses`)
  await expect(page.getByText('Nothing here yet')).toBeVisible()
  // The group has been saved as recent by now: it is at the top.
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem('recentGroups') ?? '[]').map(
          (group: { id: string }) => group.id,
        ),
      ),
    )
    .toEqual([second, first])
  expect(await page.evaluate(() => localStorage.getItem('starredGroups'))).toBe(
    JSON.stringify([first]),
  )
})
