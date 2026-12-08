import {
  readRecentCurrencies,
  rememberRecentCurrency,
  suggestedCurrencyCodes,
} from './currency-suggestions'

const available = new Set(['EUR', 'ALL', 'USD', 'GBP', 'JPY', 'CHF', 'SEK'])

describe('the currencies the picker suggests', () => {
  it('starts with the group’s own, then the group’s, then this device’s', () => {
    expect(
      suggestedCurrencyCodes({
        groupCurrency: 'EUR',
        usedInGroup: ['ALL', 'USD'],
        recent: ['GBP', 'ALL'],
        available,
      }),
    ).toEqual(['EUR', 'ALL', 'USD', 'GBP'])
  })

  it('offers only the group’s currency to a group with no history', () => {
    // Not padded with unrelated "common" currencies: those were the complaint.
    expect(
      suggestedCurrencyCodes({
        groupCurrency: 'EUR',
        usedInGroup: [],
        recent: [],
        available,
      }),
    ).toEqual(['EUR'])
  })

  it('leaves out what the picker cannot offer, and a custom group’s missing code', () => {
    expect(
      suggestedCurrencyCodes({
        groupCurrency: '',
        usedInGroup: ['BAM', 'USD'],
        recent: [''],
        available,
      }),
    ).toEqual(['USD'])
  })

  it('stops at the limit', () => {
    expect(
      suggestedCurrencyCodes({
        groupCurrency: 'EUR',
        usedInGroup: ['ALL', 'USD', 'GBP'],
        recent: ['JPY', 'CHF', 'SEK'],
        available,
        limit: 4,
      }),
    ).toEqual(['EUR', 'ALL', 'USD', 'GBP'])
  })
})

describe('the currencies this device saved expenses in', () => {
  const store = new Map<string, string>()
  beforeEach(() => {
    store.clear()
    ;(globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    }
  })
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage
  })

  it('keeps the latest first, once each, six at most', () => {
    for (const code of [
      'USD',
      'ALL',
      'GBP',
      'USD',
      'JPY',
      'CHF',
      'SEK',
      'EUR',
    ]) {
      rememberRecentCurrency(code)
    }
    expect(readRecentCurrencies()).toEqual([
      'EUR',
      'SEK',
      'CHF',
      'JPY',
      'USD',
      'GBP',
    ])
  })

  it('shrugs off what it cannot read', () => {
    store.set('spliit-recent-currencies', 'not json')
    expect(readRecentCurrencies()).toEqual([])
    store.set('spliit-recent-currencies', JSON.stringify(['USD', 4, null]))
    expect(readRecentCurrencies()).toEqual(['USD'])
  })
})
