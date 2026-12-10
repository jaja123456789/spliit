'use client'
import { useEnv } from '@/components/env-provider'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect } from 'react'

/*
 * Without a network, moving around the app has to be a full page load. Next's client-side
 * navigation asks the server for the next screen; for a screen it prefetched while online, it
 * waits on that answer and, when the request fails, drops the failure without a word (Next 16,
 * `listenForDynamicRequest`) — a tap that does nothing. A full page load goes to the service
 * worker instead, which answers from the pages it saved, or says that it has none.
 *
 * Only while the browser says it is offline. Online, navigation stays client-side and as quick
 * as it was.
 */

/** `router.push`, but a full page load while offline. */
export function useNavigate() {
  const router = useRouter()
  const { NEXT_PUBLIC_BASE_PATH } = useEnv()
  return useCallback(
    (href: string) => {
      if (navigator.onLine) router.push(href)
      else window.location.assign(`${NEXT_PUBLIC_BASE_PATH ?? ''}${href}`)
    },
    [router, NEXT_PUBLIC_BASE_PATH],
  )
}

/**
 * The same for every link in the app: while offline, a plain click on a link to another page of
 * the app loads that page in full, before Next's `Link` can start its client-side navigation.
 */
export function OfflineNavigation() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (navigator.onLine) return
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return
      }
      const link =
        event.target instanceof Element
          ? event.target.closest<HTMLAnchorElement>('a[href]')
          : null
      if (!link || link.hasAttribute('download')) return
      if (link.target && link.target !== '_self') return
      const url = new URL(link.href, window.location.href)
      if (url.origin !== window.location.origin) return
      // A jump within the page.
      if (
        url.hash &&
        url.pathname === window.location.pathname &&
        url.search === window.location.search
      ) {
        return
      }
      // Capturing at the document: neither the link's own handlers nor Next's run.
      event.preventDefault()
      event.stopPropagation()
      window.location.assign(url.href)
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])
  return null
}
