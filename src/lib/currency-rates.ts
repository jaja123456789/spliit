import dayjs from 'dayjs'

// `api.frankfurter.app` only redirects here now, and browsers reject the redirect because the
// 301 itself carries no CORS headers, so the request has to go to the current host directly.
// v1 serves only the European Central Bank's ~30 currencies; v2 adds rates from other central banks,
// which is where currencies such as the Albanian lek come from.
const FRANKFURTER_API_URL = 'https://api.frankfurter.dev/v2'

/** What `/v2/rate/{base}/{quote}` answers: one unit of `base` is worth `rate` of `quote`. */
export interface FrankfurterRateResponse {
  date: string
  base: string
  quote: string
  rate: number
}

/**
 * The currencies the European Central Bank publishes a reference rate for, plus BGN, which it
 * published until Bulgaria joined the euro. v1 served these and nothing else.
 */
const ECB_CURRENCIES = new Set([
  'EUR',
  'USD',
  'JPY',
  'BGN',
  'CZK',
  'DKK',
  'GBP',
  'HUF',
  'PLN',
  'RON',
  'SEK',
  'CHF',
  'ISK',
  'NOK',
  'TRY',
  'AUD',
  'BRL',
  'CAD',
  'CNY',
  'HKD',
  'IDR',
  'ILS',
  'INR',
  'KRW',
  'MXN',
  'MYR',
  'NZD',
  'PHP',
  'SGD',
  'THB',
  'ZAR',
])

/** The expense date is a day stored as its UTC midnight, so its day is read in UTC. */
function expenseDay(date: Date) {
  return date.toISOString().slice(0, 10)
}

/**
 * Frankfurter answers 404 for dates it has no rates for, which includes dates far in the future,
 * so a future date asks for the most recent rate instead.
 *
 * Between two currencies the ECB publishes, the rate is the ECB's own, as v1 gave it: v2's default
 * blends dozens of central banks and differs from the ECB by up to about 0.6%, which would have
 * moved every conversion the app already made. Any other pair has no ECB rate and gets the blend.
 */
export function exchangeRateUrl(
  date: Date,
  baseCurrency: string,
  targetCurrency: string,
  now: Date = new Date(),
) {
  // Read in local time, everyone west of UTC asked for the day before. Today is the reader's own day.
  const day = expenseDay(date)
  const today = dayjs(now).format('YYYY-MM-DD')
  const params = new URLSearchParams()
  if (day <= today) params.set('date', day)
  if (ECB_CURRENCIES.has(baseCurrency) && ECB_CURRENCIES.has(targetCurrency))
    params.set('providers', 'ECB')
  const query = params.toString()
  const pair = [baseCurrency, targetCurrency].map(encodeURIComponent).join('/')
  return `${FRANKFURTER_API_URL}/rate/${pair}${query ? `?${query}` : ''}`
}

/**
 * Whether a rate is needed and can be looked up at all: two different, non-empty currency codes
 * and a usable date.
 */
export function isExchangeRateNeeded(
  date: Date,
  baseCurrency: string,
  targetCurrency: string,
) {
  return (
    !isNaN(date.getTime()) &&
    !!baseCurrency.length &&
    !!targetCurrency.length &&
    baseCurrency !== targetCurrency
  )
}

export class ExchangeRateError extends Error {}

/**
 * Looks up how much one unit of `baseCurrency` was worth in `targetCurrency` on `date`.
 *
 * Runs server-side, where the CORS restrictions that apply in the browser do not, so it can be
 * called straight from a route handler. Returns 1 when no conversion is needed.
 *
 * @throws {ExchangeRateError} when the rate cannot be established, rather than guessing — storing
 * an unconverted amount as though it were converted would silently corrupt a group's balances.
 */
export async function getExchangeRate(
  date: Date,
  baseCurrency: string,
  targetCurrency: string,
  { timeoutMs = 5000 }: { timeoutMs?: number } = {},
): Promise<number> {
  if (!isExchangeRateNeeded(date, baseCurrency, targetCurrency)) {
    if (baseCurrency === targetCurrency) return 1
    throw new ExchangeRateError(
      `Cannot convert between "${baseCurrency}" and "${targetCurrency}".`,
    )
  }

  let response: Response
  try {
    response = await fetch(
      exchangeRateUrl(date, baseCurrency, targetCurrency),
      {
        signal: AbortSignal.timeout(timeoutMs),
        // Rates for a past date never change, and today's change at most once a day.
        next: { revalidate: 3600 },
      },
    )
  } catch (error) {
    throw new ExchangeRateError(
      `Could not reach the exchange rate service: ${
        error instanceof Error ? error.message : String(error)
      }`,
    )
  }

  const notPublished = new ExchangeRateError(
    `The exchange rate service has no ${baseCurrency}/${targetCurrency} rate for ${expenseDay(
      date,
    )}.`,
  )
  // 404: no rate for that pair on that day. 422: a currency it does not know at all.
  if (response.status === 404 || response.status === 422) throw notPublished
  if (!response.ok) {
    throw new ExchangeRateError(
      `The exchange rate service could not answer (HTTP ${response.status}).`,
    )
  }

  const data = (await response.json()) as Partial<FrankfurterRateResponse>
  const rate = data.rate
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
    throw notPublished
  }
  return rate
}
