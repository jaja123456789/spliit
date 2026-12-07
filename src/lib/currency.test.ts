import {
  Currency,
  defaultCurrencyList,
  getCurrency,
  normalizeCurrencyCode,
  supportedCurrencyCodes,
} from './currency'
import currencyData from './currency-data.json'
import {
  amountAsDecimal,
  amountAsMinorUnits,
  formatAmountAsDecimal,
  getCurrencyFromGroup,
} from './utils'

// currency-data.json stores the locale-independent fields once and only the display name per
// locale. These check that reading it back reproduces a complete currency in every locale.
describe('currency data', () => {
  const locales = Object.keys(
    currencyData.names,
  ) as (keyof typeof currencyData.names)[]

  it('translates names per locale', () => {
    expect(getCurrency('USD', 'en-US').name).toBe('US Dollar')
    expect(getCurrency('USD', 'de-DE').name).toBe('US-Dollar')
    expect(getCurrency('JPY', 'de-DE').name).toBe('Japanischer Yen')
  })

  it('falls back to en-US names for an unknown locale', () => {
    expect(getCurrency('USD', 'xx-XX' as any).name).toBe(
      getCurrency('USD', 'en-US').name,
    )
  })

  it('keeps the locale-independent fields the same in every locale', () => {
    for (const locale of locales) {
      const usd = getCurrency('USD', locale)
      expect(usd.symbol).toBe('$')
      expect(usd.decimal_digits).toBe(2)
      expect(getCurrency('JPY', locale).decimal_digits).toBe(0)
    }
  })

  it('resolves every supported currency in every locale', () => {
    for (const locale of locales) {
      for (const code of supportedCurrencyCodes) {
        const currency = getCurrency(code, locale)
        expect(currency.code).toBe(code)
        expect(currency.name.length).toBeGreaterThan(0)
        expect(Number.isFinite(currency.decimal_digits)).toBe(true)
      }
    }
  })

  it('lists every supported currency, in order', () => {
    expect(defaultCurrencyList('en-US').map((c) => c.code)).toEqual([
      ...supportedCurrencyCodes,
    ])
  })
})

describe('getCurrency', () => {
  it('returns currency by code', () => {
    const usd = getCurrency('USD')

    expect(usd.code).toBe('USD')
    expect(typeof usd.decimal_digits).toBe('number')
    expect(Number.isFinite(usd.decimal_digits)).toBe(true)

    expect(typeof usd.name).toBe('string')
    expect(usd.name.length).toBeGreaterThan(0)
  })

  it('returns custom currency for empty code', () => {
    const empty = getCurrency('')
    expect(empty.code).toBe('')
    expect(empty.name).toBe('Custom')
    expect(empty.decimal_digits).toBe(2)

    const nullCode = getCurrency(null)
    expect(nullCode.code).toBe('')
    expect(nullCode.name).toBe('Custom')

    const undefinedCode = getCurrency(undefined)
    expect(undefinedCode.code).toBe('')
    expect(undefinedCode.name).toBe('Custom')
  })

  it('handles locale variations by falling back to en-US', () => {
    const usd = getCurrency('USD', 'en-GB' as any)
    expect(usd.code).toBe('USD')
    expect(typeof usd.name).toBe('string')
    expect(usd.name.length).toBeGreaterThan(0)

    const unknown = getCurrency('USD', 'xx-XX' as any)
    expect(unknown.code).toBe('USD')
    expect(typeof unknown.name).toBe('string')
    expect(unknown.name.length).toBeGreaterThan(0)
  })
})

// The lek has no ECB rate, so it was missing while the currency list followed Frankfurter v1.
describe('Albanian lek', () => {
  it('is a supported currency, written without decimals', () => {
    const lek = getCurrency('ALL', 'en-US')
    expect(lek.code).toBe('ALL')
    expect(lek.name).toBe('Albanian Lek')
    expect(lek.symbol_native).toBe('Lek')
    expect(lek.decimal_digits).toBe(0)
  })

  // A scanned receipt's currency goes through this; an unknown code read as the group's own.
  it('is kept when a scanned receipt names it', () => {
    expect(normalizeCurrencyCode(' all ')).toBe('ALL')
    expect(normalizeCurrencyCode('MYR')).toBe('MYR')
    expect(normalizeCurrencyCode('XXX')).toBeUndefined()
  })
})

describe('getCurrencyFromGroup', () => {
  it('extracts custom currency symbol when no currencyCode', () => {
    const currency = getCurrencyFromGroup({
      currency: 'ƃ',
      currencyCode: null,
    })
    expect(currency.code).toBe('')
    expect(currency.symbol).toBe('ƃ')
    expect(currency.symbol_native).toBe('ƃ')
    expect(currency.decimal_digits).toBe(2)
  })

  it('extracts currency by code when currencyCode exists', () => {
    const currency = getCurrencyFromGroup({
      currency: '$',
      currencyCode: 'USD',
    })
    expect(currency.code).toBe('USD')
    expect(typeof currency.name).toBe('string')
    expect(currency.name.length).toBeGreaterThan(0)
  })
})

describe('defaultCurrencyList', () => {
  it('includes custom currency choice when provided', () => {
    const list = defaultCurrencyList('en-US', 'My Currency')
    expect(list[0]?.code).toBe('')
    expect(list[0]?.name).toBe('My Currency')
    expect(list[0]?.name_plural).toBe('My Currency')

    const hasUsd = list.some((c: Currency) => c.code === 'USD')
    expect(hasUsd).toBe(true)
  })
})

describe('amountAsDecimal', () => {
  it('converts minor units to decimal major units', () => {
    const usd = getCurrency('USD')

    expect(amountAsDecimal(0, usd)).toBe(0)
    expect(amountAsDecimal(1, usd)).toBe(0.01)
    expect(amountAsDecimal(1050, usd)).toBe(10.5)
    expect(amountAsDecimal(1234, usd)).toBe(12.34)
  })

  it('handles negative and large inputs', () => {
    const usd = getCurrency('USD')
    expect(amountAsDecimal(-1, usd)).toBe(-0.01)
    expect(amountAsDecimal(999_999_999, usd)).toBe(9_999_999.99)
  })

  it('respects currencies with 0 decimal digits', () => {
    const jpy = getCurrency('JPY')
    expect(amountAsDecimal(1000, jpy)).toBe(1000)
  })
})

describe('amountAsMinorUnits', () => {
  it('converts decimal major units to minor units', () => {
    const usd = getCurrency('USD')
    expect(amountAsMinorUnits(10, usd)).toBe(1000)
  })

  it('rounds safely for common floating point cases', () => {
    const usd = getCurrency('USD')
    expect(amountAsMinorUnits(10.01, usd)).toBe(1001)
  })

  it('respects currencies with 0 decimal digits', () => {
    const jpy = getCurrency('JPY')
    expect(amountAsMinorUnits(1000, jpy)).toBe(1000)
  })
})

describe('formatAmountAsDecimal', () => {
  it('formats with correct decimals for 2-digit currency', () => {
    const usd = getCurrency('USD')
    expect(formatAmountAsDecimal(0, usd)).toBe('0.00')
    expect(formatAmountAsDecimal(1, usd)).toBe('0.01')
    expect(formatAmountAsDecimal(1050, usd)).toBe('10.50')
    expect(formatAmountAsDecimal(1234, usd)).toBe('12.34')
  })

  it('formats with correct decimals for 0-digit currency', () => {
    const jpy = getCurrency('JPY')
    expect(formatAmountAsDecimal(1000, jpy)).toBe('1000')
    expect(formatAmountAsDecimal(1, jpy)).toBe('1')
  })

  it('handles negative amounts', () => {
    const usd = getCurrency('USD')
    expect(formatAmountAsDecimal(-1, usd)).toBe('-0.01')
    expect(formatAmountAsDecimal(-1050, usd)).toBe('-10.50')
  })
})
