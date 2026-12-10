'use client'
import { useEnv } from '@/components/env-provider'
import { trpc } from '@/trpc/client'
import { useEffect } from 'react'

/** How many activity lines a page of the Activity tab asks for. */
export const ACTIVITY_PAGE_SIZE = 20

/** How long after a group opens its other screens are saved for offline use. */
const WARM_DELAY_MS = 3_000

/** The group's screens worth having without a network, besides adding an expense. */
const OFFLINE_PAGES = ['expenses', 'balances', 'stats', 'activity']

/**
 * While online, makes sure this group can be used offline later. The service worker only saves a
 * page that was loaded in full, and moving between tabs loads none — so a group opened from the
 * list, and every tab of it, used to be missing offline. Here the worker is asked to save each
 * screen and the code it loads, and what those screens ask for first is asked for here, so the
 * worker has an answer saved for each. Same inputs as the screens' own queries: the worker finds
 * a saved answer by the question it answers.
 *
 * Once per group per session: each page saved is one the server renders. Adding an expense at
 * once — it is what offline use is mostly for, and the network can go moments after the group
 * opens. The rest a few seconds later, so that it does not compete with the screen being opened,
 * on a slow phone or on a small server.
 */
export function useWarmOffline(groupId: string) {
  const utils = trpc.useUtils()
  const { NEXT_PUBLIC_BASE_PATH } = useEnv()

  useEffect(() => {
    if (!navigator.onLine || !('serviceWorker' in navigator)) return
    // Not in charge of this page yet — the app's very first visit on this device: what is asked
    // for now goes past the worker and is not saved. The next group opened is warmed instead.
    if (!navigator.serviceWorker.controller) return

    const groupPath = `${NEXT_PUBLIC_BASE_PATH}/groups/${groupId}`
    const save = (urls: string[]) =>
      navigator.serviceWorker.ready.then(
        (registration) =>
          registration.active?.postMessage({ type: 'warm', urls }),
      )
    // Asked past the screens' own cache, for the worker only: a prefetch would also fill that
    // cache, and a screen opened within the next half minute showed the answer from now instead of
    // asking — the Activity tab, for one, without the lines a recurring expense adds as it opens.
    const { client } = utils
    const ask = (question: Promise<unknown>) => question.catch(() => {})

    if (firstThisSession(`spliit-offline-add-${groupId}`)) {
      save([`${groupPath}/expenses/create`])
      ask(client.categories.list.query())
      ask(client.groups.expenses.shortcuts.query({ groupId }))
    }

    const timer = window.setTimeout(() => {
      if (!navigator.onLine) return
      if (!firstThisSession(`spliit-offline-${groupId}`)) return
      const urls = OFFLINE_PAGES.map((page) => `${groupPath}/${page}`)
      // The way back to every other group, for someone who opened this one from a link.
      if (firstThisSession('spliit-offline-groups'))
        urls.push(`${NEXT_PUBLIC_BASE_PATH}/groups`)
      save(urls)
      ask(client.groups.balances.list.query({ groupId }))
      ask(client.groups.payments.list.query({ groupId }))
      ask(client.groups.expenses.facets.query({ groupId }))
      // As the Activity tab's infinite query asks for its first page.
      ask(
        client.groups.activities.list.query({
          groupId,
          limit: ACTIVITY_PAGE_SIZE,
          direction: 'forward',
        } as { groupId: string; limit: number }),
      )
    }, WARM_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [groupId, utils, NEXT_PUBLIC_BASE_PATH])
}

/** True the first time a key is seen in this session, and true every time without storage. */
function firstThisSession(key: string) {
  try {
    if (sessionStorage.getItem(key)) return false
    sessionStorage.setItem(key, '1')
  } catch {
    // No session storage: warm every time rather than never.
  }
  return true
}
