import {
  ExchangeRateError,
  exchangeRateUrl,
  getExchangeRate,
  isExchangeRateNeeded,
} from './currency-rates'
import { todayAsDateOnly } from './utils'

// These lock in the URL and the guard that used to live inside `useCurrencyRate`, so the browser
// and the server keep asking for the same rate.
describe('exchangeRateUrl', () => {
  it('asks for the ECB rate of the expense date between two ECB currencies', () => {
    expect(
      exchangeRateUrl(new Date('2026-03-04T12:00:00Z'), 'EUR', 'USD'),
    ).toBe(
      'https://api.frankfurter.dev/v2/rate/EUR/USD?date=2026-03-04&providers=ECB',
    )
  })

  // The ECB publishes no lek rate; the blend of other central banks is the only one there is.
  it('asks for the blended rate when either currency has no ECB rate', () => {
    expect(
      exchangeRateUrl(new Date('2026-03-04T12:00:00Z'), 'EUR', 'ALL'),
    ).toBe('https://api.frankfurter.dev/v2/rate/EUR/ALL?date=2026-03-04')
    expect(
      exchangeRateUrl(new Date('2026-03-04T12:00:00Z'), 'ALL', 'USD'),
    ).toBe('https://api.frankfurter.dev/v2/rate/ALL/USD?date=2026-03-04')
  })

  it('asks for the latest rate when the date is in the future', () => {
    const nextYear = new Date()
    nextYear.setFullYear(nextYear.getFullYear() + 1)
    expect(exchangeRateUrl(nextYear, 'USD', 'EUR')).toBe(
      'https://api.frankfurter.dev/v2/rate/USD/EUR?providers=ECB',
    )
    expect(exchangeRateUrl(nextYear, 'USD', 'ALL')).toBe(
      'https://api.frankfurter.dev/v2/rate/USD/ALL',
    )
  })

  it('uses today’s date rather than the latest rate for today', () => {
    expect(exchangeRateUrl(todayAsDateOnly(), 'USD', 'EUR')).toContain('date=')
  })

  // An expense date is a day stored as its UTC midnight, read here through its UTC parts. Formatted
  // in local time it was the day before for everyone west of UTC (checked in a separate process:
  // jest cannot switch the zone of the one it runs in).
  it('asks for the expense’s own day, not the local reading of it', () => {
    expect(
      exchangeRateUrl(
        new Date('2026-11-20T00:00:00.000Z'),
        'USD',
        'EUR',
        new Date('2026-11-25T12:00:00.000Z'),
      ),
    ).toBe(
      'https://api.frankfurter.dev/v2/rate/USD/EUR?date=2026-11-20&providers=ECB',
    )
  })
})

describe('isExchangeRateNeeded', () => {
  const date = new Date('2026-03-04T12:00:00Z')

  it('is true for two different currencies', () => {
    expect(isExchangeRateNeeded(date, 'EUR', 'USD')).toBe(true)
  })

  it('is false when the currencies are the same', () => {
    expect(isExchangeRateNeeded(date, 'EUR', 'EUR')).toBe(false)
  })

  it('is false when either code is missing', () => {
    expect(isExchangeRateNeeded(date, '', 'USD')).toBe(false)
    expect(isExchangeRateNeeded(date, 'EUR', '')).toBe(false)
  })

  it('is false for an invalid date', () => {
    expect(isExchangeRateNeeded(new Date('nonsense'), 'EUR', 'USD')).toBe(false)
  })
})

describe('getExchangeRate', () => {
  const date = new Date('2026-03-04T12:00:00Z')
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  const mockFetch = (response: Partial<Response> & { json?: () => any }) => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({}),
      ...response,
    })
    global.fetch = fetchMock as any
    return fetchMock
  }

  it('returns the rate for the target currency', async () => {
    const fetchMock = mockFetch({
      json: async () => ({
        date: '2026-03-04',
        base: 'EUR',
        quote: 'USD',
        rate: 1.0854,
      }),
    })
    await expect(getExchangeRate(date, 'EUR', 'USD')).resolves.toBe(1.0854)
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://api.frankfurter.dev/v2/rate/EUR/USD?date=2026-03-04&providers=ECB',
    )
  })

  it('returns a rate for a currency the ECB does not publish', async () => {
    const fetchMock = mockFetch({
      json: async () => ({
        date: '2026-03-04',
        base: 'EUR',
        quote: 'ALL',
        rate: 98.03,
      }),
    })
    await expect(getExchangeRate(date, 'EUR', 'ALL')).resolves.toBe(98.03)
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://api.frankfurter.dev/v2/rate/EUR/ALL?date=2026-03-04',
    )
  })

  it('returns 1 without a request when the currencies match', async () => {
    const fetchMock = mockFetch({})
    await expect(getExchangeRate(date, 'EUR', 'EUR')).resolves.toBe(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('throws when the service has no rate for the date', async () => {
    mockFetch({ ok: false, status: 404 })
    await expect(getExchangeRate(date, 'EUR', 'USD')).rejects.toThrow(
      'The exchange rate service has no EUR/USD rate for 2026-03-04.',
    )
  })

  it('throws when the service does not know the currency', async () => {
    mockFetch({ ok: false, status: 422 })
    await expect(getExchangeRate(date, 'EUR', 'XXX')).rejects.toBeInstanceOf(
      ExchangeRateError,
    )
  })

  it('throws when the service fails', async () => {
    mockFetch({ ok: false, status: 503 })
    await expect(getExchangeRate(date, 'EUR', 'USD')).rejects.toThrow(
      'HTTP 503',
    )
  })

  it('throws rather than using a missing or unusable rate', async () => {
    for (const rate of [undefined, 0, -1, 'x']) {
      mockFetch({ json: async () => ({ rate }) })
      await expect(getExchangeRate(date, 'EUR', 'USD')).rejects.toBeInstanceOf(
        ExchangeRateError,
      )
    }
  })

  it('throws rather than guessing when the service is unreachable', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('network down')) as any
    await expect(getExchangeRate(date, 'EUR', 'USD')).rejects.toBeInstanceOf(
      ExchangeRateError,
    )
  })
})
