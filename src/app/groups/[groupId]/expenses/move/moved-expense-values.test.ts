import { matchParticipants } from '@/lib/match-participants'
import { Prisma } from '@prisma/client'
import {
  MoveGroup,
  MoveSource,
  movedExpenseValues,
} from './moved-expense-values'

const trip: MoveGroup = {
  id: 'trip',
  name: 'Trip',
  currency: '€',
  currencyCode: 'EUR',
  participants: [
    { id: 't-ann', name: 'Ann' },
    { id: 't-bo', name: 'Bo' },
    { id: 't-cy', name: 'Cy' },
  ],
}
const flat: MoveGroup = {
  id: 'flat',
  name: 'Flat',
  currency: '€',
  currencyCode: 'EUR',
  participants: [
    { id: 'f-bo', name: 'bo ' },
    { id: 'f-ann', name: 'ANN' },
    { id: 'f-di', name: 'Di' },
  ],
}

function expense(overrides: Partial<MoveSource> = {}): MoveSource {
  return {
    title: 'Pizza',
    expenseDate: new Date('2026-11-02'),
    categoryId: 3,
    amount: 3000,
    originalAmount: null,
    originalCurrency: null,
    conversionRate: null,
    splitMode: 'EVENLY',
    isReimbursement: false,
    notes: 'with drinks',
    recurrenceRule: 'NONE',
    recurringExpenseLink: null,
    paidBy: [{ participantId: 't-ann', amount: 3000 }],
    paidFor: [
      { participantId: 't-ann', shares: 100 },
      { participantId: 't-bo', shares: 100 },
      { participantId: 't-cy', shares: 100 },
    ],
    items: [],
    documents: [],
    ...overrides,
  }
}

describe('matchParticipants', () => {
  it('matches names whatever their case, accents and spaces', () => {
    const matches = matchParticipants(
      [
        { id: '1', name: 'José' },
        { id: '2', name: 'anna' },
      ],
      [
        { id: 'a', name: ' Anna' },
        { id: 'b', name: 'jose' },
      ],
    )
    expect(Object.fromEntries(matches)).toEqual({ '1': 'b', '2': 'a' })
  })

  it('claims each person there once, in order', () => {
    const matches = matchParticipants(
      [
        { id: '1', name: 'Ann' },
        { id: '2', name: 'Ann' },
        { id: '3', name: 'Ann' },
      ],
      [
        { id: 'a', name: 'Ann' },
        { id: 'b', name: 'Ann' },
      ],
    )
    expect(Object.fromEntries(matches)).toEqual({ '1': 'a', '2': 'b' })
  })
})

describe('movedExpenseValues', () => {
  it('keeps matched people, leaves out the rest, and adds the people there in nobody’s place', () => {
    const { values, summary } = movedExpenseValues(
      expense(),
      trip,
      flat,
      'f-di',
    )
    expect(values.paidBy).toEqual([{ participant: 'f-ann', amount: '30.00' }])
    expect(values.paidFor).toEqual([
      { participant: 'f-bo', shares: '1' },
      { participant: 'f-ann', shares: '1' },
      { participant: 'f-di', shares: '1' },
    ])
    expect(values.splitMode).toBe('EVENLY')
    expect(summary.leftOut).toEqual(['Cy'])
    expect(summary.added).toEqual(['Di'])
    expect(summary.payerFallback).toBeUndefined()
    expect(summary.conversion).toBeUndefined()
    expect(summary.blocked).toBe(false)
    // The rest comes along as it was.
    expect(values.title).toBe('Pizza')
    expect(values.expenseDate).toEqual(new Date('2026-11-02'))
    expect(values.category).toBe(3)
    expect(values.notes).toBe('with drinks')
    expect(values.originalCurrency).toBe('EUR')
  })

  it('gives an unmatched payer’s amount to the default payer, as one payer with a matched one', () => {
    const { values, summary } = movedExpenseValues(
      expense({
        paidBy: [
          { participantId: 't-ann', amount: 1000 },
          { participantId: 't-cy', amount: 2000 },
        ],
      }),
      trip,
      flat,
      'f-ann',
    )
    expect(values.paidBy).toEqual([{ participant: 'f-ann', amount: '30.00' }])
    expect(summary.payerFallback).toBe('ANN')
    expect(summary.leftOut).toContain('Cy')
  })

  it('keeps shares by shares, and gives the people added one each', () => {
    const { values } = movedExpenseValues(
      expense({
        splitMode: 'BY_SHARES',
        paidFor: [
          { participantId: 't-ann', shares: 200 },
          { participantId: 't-bo', shares: 150 },
        ],
      }),
      trip,
      flat,
      'f-ann',
    )
    expect(values.splitMode).toBe('BY_SHARES')
    expect(values.paidFor).toEqual([
      { participant: 'f-bo', shares: '1.5' },
      { participant: 'f-ann', shares: '2' },
      { participant: 'f-di', shares: '1' },
    ])
  })

  it('keeps an exact split exactly when all of it was matched, adding nobody', () => {
    const { values, summary } = movedExpenseValues(
      expense({
        splitMode: 'BY_AMOUNT',
        paidFor: [
          { participantId: 't-ann', shares: 1000 },
          { participantId: 't-bo', shares: 2000 },
        ],
      }),
      trip,
      flat,
      'f-ann',
    )
    expect(values.splitMode).toBe('BY_AMOUNT')
    expect(values.paidFor).toEqual([
      { participant: 'f-bo', shares: '20.00' },
      { participant: 'f-ann', shares: '10.00' },
    ])
    expect(summary.added).toEqual([])
    expect(summary.splitReset).toBe(false)
  })

  it('makes an exact split even when someone in it is not there', () => {
    const { values, summary } = movedExpenseValues(
      expense({
        splitMode: 'BY_PERCENTAGE',
        paidFor: [
          { participantId: 't-ann', shares: 5000 },
          { participantId: 't-cy', shares: 5000 },
        ],
      }),
      trip,
      flat,
      'f-ann',
    )
    expect(values.splitMode).toBe('EVENLY')
    // Bo is in both groups but was not in this split, so he stays out of it.
    expect(values.paidFor).toEqual([
      { participant: 'f-ann', shares: '1' },
      { participant: 'f-di', shares: '1' },
    ])
    expect(summary.splitReset).toBe(true)
    expect(summary.leftOut).toEqual(['Cy'])
  })

  it('sends a payment to its matched recipient, and adds nobody to it', () => {
    const { values, summary } = movedExpenseValues(
      expense({
        isReimbursement: true,
        paidBy: [{ participantId: 't-bo', amount: 3000 }],
        paidFor: [{ participantId: 't-ann', shares: 100 }],
      }),
      trip,
      flat,
      'f-ann',
    )
    expect(values.isReimbursement).toBe(true)
    expect(values.paidBy).toEqual([{ participant: 'f-bo', amount: '30.00' }])
    expect(values.paidFor).toEqual([{ participant: 'f-ann', shares: '1' }])
    expect(summary.added).toEqual([])
  })

  it('maps the people on each line, and gives a line that lost everyone to everyone', () => {
    const { values, summary } = movedExpenseValues(
      expense({
        splitMode: 'BY_AMOUNT',
        items: [
          { name: 'Wine', price: 1200, participantIds: ['t-ann', 't-cy'] },
          { name: 'Cake', price: 800, participantIds: ['t-cy'] },
          { name: 'Tip', price: 1000, participantIds: [] },
        ],
      }),
      trip,
      flat,
      'f-ann',
    )
    expect(
      values.items.map(({ name, price, participantIds }) => ({
        name,
        price,
        participantIds,
      })),
    ).toEqual([
      { name: 'Wine', price: '12.00', participantIds: ['f-ann'] },
      {
        name: 'Cake',
        price: '8.00',
        participantIds: ['f-bo', 'f-ann', 'f-di'],
      },
      { name: 'Tip', price: '10.00', participantIds: [] },
    ])
    expect(values.splitMode).toBe('BY_AMOUNT')
    expect(summary.leftOut).toEqual(['Cy'])
    expect(summary.added).toEqual(['Di'])
  })

  it('keeps an expense entered in another currency in that currency, by its own amount', () => {
    const { values, summary } = movedExpenseValues(
      expense({
        // ¥4,800 at 0.0062 is €29.76 in the trip's euros.
        amount: 2976,
        originalAmount: 4800,
        originalCurrency: 'JPY',
        conversionRate: new Prisma.Decimal('0.0062'),
        paidBy: [{ participantId: 't-ann', amount: 2976 }],
      }),
      trip,
      { ...flat, currency: '$', currencyCode: 'USD' },
      'f-ann',
    )
    expect(values.originalCurrency).toBe('JPY')
    expect(values.paidBy).toEqual([{ participant: 'f-ann', amount: '4800' }])
    expect(values.conversionRate).toBeUndefined()
    expect(summary.conversion).toEqual({
      from: 'JPY',
      to: 'USD',
      rateKept: false,
    })
  })

  it('keeps the rate it was entered with between two groups in the same currency', () => {
    const { values, summary } = movedExpenseValues(
      expense({
        amount: 2976,
        originalAmount: 4800,
        originalCurrency: 'JPY',
        conversionRate: new Prisma.Decimal('0.0062'),
        paidBy: [{ participantId: 't-ann', amount: 2976 }],
      }),
      trip,
      flat,
      'f-ann',
    )
    expect(values.originalCurrency).toBe('JPY')
    expect(values.paidBy).toEqual([{ participant: 'f-ann', amount: '4800' }])
    expect(values.conversionRate).toBe(0.0062)
    expect(summary.conversion).toEqual({
      from: 'JPY',
      to: 'EUR',
      rateKept: true,
    })
  })

  it('needs no conversion when the other group uses the currency it was entered in', () => {
    const { values, summary } = movedExpenseValues(
      expense({
        amount: 2976,
        originalAmount: 4800,
        originalCurrency: 'JPY',
        conversionRate: new Prisma.Decimal('0.0062'),
        paidBy: [{ participantId: 't-ann', amount: 2976 }],
      }),
      trip,
      { ...flat, currency: '¥', currencyCode: 'JPY' },
      'f-ann',
    )
    expect(values.originalCurrency).toBe('JPY')
    expect(values.paidBy).toEqual([{ participant: 'f-ann', amount: '4800' }])
    expect(summary.conversion).toBeUndefined()
  })

  it('converts the group currency of an ordinary expense to the other group’s', () => {
    const { values, summary } = movedExpenseValues(
      expense(),
      trip,
      { ...flat, currency: '$', currencyCode: 'USD' },
      'f-ann',
    )
    expect(values.originalCurrency).toBe('EUR')
    expect(values.paidBy).toEqual([{ participant: 'f-ann', amount: '30.00' }])
    expect(summary.conversion).toEqual({
      from: 'EUR',
      to: 'USD',
      rateKept: false,
    })
  })

  it('cannot convert to or from a custom symbol', () => {
    const toCustom = movedExpenseValues(
      expense(),
      trip,
      { ...flat, currency: 'pts', currencyCode: null },
      'f-ann',
    )
    expect(toCustom.summary.blocked).toBe(true)
    const sameSymbol = movedExpenseValues(
      expense(),
      { ...trip, currency: 'pts', currencyCode: null },
      { ...flat, currency: 'pts', currencyCode: null },
      'f-ann',
    )
    expect(sameSymbol.summary.blocked).toBe(false)
    expect(sameSymbol.summary.conversion).toBeUndefined()
  })

  it('carries a recurrence only from the latest of its series', () => {
    const latest = movedExpenseValues(
      expense({ recurrenceRule: 'MONTHLY', recurringExpenseLink: { id: 'x' } }),
      trip,
      flat,
      'f-ann',
    )
    expect(latest.values.recurrenceRule).toBe('MONTHLY')
    expect(latest.summary.recurring).toBe(true)
    const earlier = movedExpenseValues(
      expense({ recurrenceRule: 'MONTHLY', recurringExpenseLink: null }),
      trip,
      flat,
      'f-ann',
    )
    expect(earlier.values.recurrenceRule).toBe('NONE')
    expect(earlier.summary.recurring).toBe(false)
  })
})
