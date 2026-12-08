/**
 * The currencies the expense form's currency picker offers first.
 *
 * It used to offer the same five everywhere — USD, EUR, JPY, GBP, CNY — whatever the group, so the
 * currency someone actually wanted was usually further down. Now, in this order: the group's own
 * currency (to switch back), the ones this group's expenses were entered in (most used first), and
 * the ones this device saved expenses in lately, in any group (a trip's currency, before this group
 * has used it). Nothing is padded with unrelated "common" currencies; the full list is right below.
 *
 * No database change: a group's currencies come from the expenses it already has, and the device's
 * from local storage.
 */

const KEY = 'spliit-recent-currencies'
const RECENT_LIMIT = 6

/** At most this many suggestions; past it, they stop being a shortlist. */
export const SUGGESTION_LIMIT = 6

export function suggestedCurrencyCodes({
  groupCurrency,
  usedInGroup,
  recent,
  available,
  limit = SUGGESTION_LIMIT,
}: {
  groupCurrency: string | null | undefined
  /** The currencies the group's expenses were entered in, most used first. */
  usedInGroup: string[]
  /** The currencies this device saved expenses in, latest first. */
  recent: string[]
  /** The codes the picker can offer; anything else is left out. */
  available: ReadonlySet<string>
  limit?: number
}) {
  const codes: string[] = []
  for (const code of [groupCurrency ?? '', ...usedInGroup, ...recent]) {
    if (codes.length >= limit) break
    if (code && available.has(code) && !codes.includes(code)) codes.push(code)
  }
  return codes
}

/** The currencies this device saved expenses in, latest first. Empty where there is no storage. */
export function readRecentCurrencies(): string[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(stored)
      ? stored.filter((code): code is string => typeof code === 'string')
      : []
  } catch {
    return []
  }
}

/** Called when an expense is saved in a currency other than its group's. */
export function rememberRecentCurrency(code: string) {
  if (!code || typeof localStorage === 'undefined') return
  try {
    const next = [code, ...readRecentCurrencies().filter((c) => c !== code)]
    localStorage.setItem(KEY, JSON.stringify(next.slice(0, RECENT_LIMIT)))
  } catch {
    // Storage full or refused (private mode): the suggestions just know less.
  }
}
