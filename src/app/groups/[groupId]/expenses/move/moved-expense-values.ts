import { getOriginalTotalInMinorUnits } from '@/app/groups/[groupId]/expenses/expense-form-sections/helpers'
import { getCurrency } from '@/lib/currency'
import { matchParticipants, NamedParticipant } from '@/lib/match-participants'
import { ExpenseFormValues } from '@/lib/schemas'
import {
  convertAmountPartsBack,
  formatAmountAsDecimal,
  getCurrencyFromGroup,
  randomId,
} from '@/lib/utils'
import { RecurrenceRule, SplitMode } from '@prisma/client'

export type MoveGroup = {
  id: string
  name: string
  currency: string
  currencyCode: string | null
  participants: NamedParticipant[]
}

/** The expense being moved, as `groups.expenses.get` returns it. */
export type MoveSource = {
  title: string
  expenseDate: Date
  categoryId: number
  amount: number
  originalAmount: number | null
  originalCurrency: string | null
  conversionRate: { toNumber(): number } | null
  splitMode: SplitMode
  isReimbursement: boolean
  notes: string | null
  recurrenceRule: RecurrenceRule | null
  recurringExpenseLink: unknown
  paidBy: { participantId: string; amount: number }[]
  paidFor: { participantId: string; shares: number }[]
  items: { name: string; price: number; participantIds: string[] }[]
  documents: { id: string; url: string; width: number; height: number }[]
}

/** What the move changed on the way, for the form to say before anything is saved. */
export type MoveSummary = {
  /** People here who paid or had a share, and are not in the other group: left out there. */
  leftOut: string[]
  /** People there who are in nobody's place here: in the split, as a new expense would have them. */
  added: string[]
  /** Who is down as paying instead of the payers that are not in the other group. */
  payerFallback?: string
  /** The split was by exact amounts or percentages and lost someone: it is even now. */
  splitReset: boolean
  /**
   * Entered in another currency than the other group's: converted at the rate of its own date —
   * or, between two groups in the same currency, at the rate it was entered with (`rateKept`).
   */
  conversion?: { from: string; to: string; rateKept: boolean }
  /** The currencies cannot be converted between (a custom symbol on either side). */
  blocked: boolean
  /** It is the latest of a recurring series, and the series goes with it. */
  recurring: boolean
}

/**
 * The expense, filled in for the other group: the form a move opens with.
 *
 * People are matched by name. Whoever is matched keeps what they paid and their place in the
 * split. Otherwise it is what a new expense there would have: a payer who is not in the other group
 * is replaced by its default payer, and everyone there who is in nobody's place is in the split.
 * A split by exact amounts or percentages is kept only if all of it was matched — anyone added to
 * it would need an amount nobody can know — and is even otherwise. Item lines keep the people who
 * were matched; a line left with nobody is shared by everyone, as a new line is.
 *
 * The amounts stay in the currency the expense was entered in. The form converts them to the other
 * group's currency at the rate of the expense's own date, which it asks for itself.
 */
export function movedExpenseValues(
  source: MoveSource,
  from: MoveGroup,
  to: MoveGroup,
  defaultPayerId: string,
): { values: ExpenseFormValues; summary: MoveSummary } {
  const fromCurrency = getCurrencyFromGroup(from)
  const rate = source.conversionRate?.toNumber()
  const converted =
    !!from.currencyCode &&
    !!rate &&
    !!source.originalCurrency &&
    source.originalCurrency !== from.currencyCode
  const ownCode = converted ? source.originalCurrency! : from.currencyCode ?? ''
  const ownCurrency = converted ? getCurrency(ownCode) : fromCurrency
  const toCode = to.currencyCode ?? ''
  const sameCustomSymbol = !ownCode && !toCode && from.currency === to.currency
  const blocked = !sameCustomSymbol && !(ownCode && toCode)
  // Converted already, into the currency the other group uses as well: the amount there is the
  // amount here, so it keeps the rate it was entered with — a rate typed in by hand included —
  // rather than one asked for again.
  const rateKept = converted && toCode === from.currencyCode

  // Every set of parts read back into the expense's own currency, adding up to its own total.
  const total = converted
    ? getOriginalTotalInMinorUnits(source, rate!, fromCurrency, ownCurrency)
    : source.amount
  const own = (parts: number[]) =>
    converted
      ? convertAmountPartsBack(parts, rate!, fromCurrency, total, ownCurrency)
      : parts
  const decimal = (minorUnits: number) =>
    formatAmountAsDecimal(minorUnits, ownCurrency) as unknown as number

  const matches = matchParticipants(from.participants, to.participants)
  const leftOut = new Set<string>()
  const matchedTargets = new Set(matches.values())
  const unmatchedTargets = to.participants.filter(
    ({ id }) => !matchedTargets.has(id),
  )
  const everyone = to.participants.map(({ id }) => id)
  const inTargetOrder = (ids: Iterable<string>) => {
    const wanted = new Set(ids)
    return everyone.filter((id) => wanted.has(id))
  }

  // Payers. Two payers ending up as the same person are one payer paying both amounts.
  const payerParts = own(source.paidBy.map(({ amount }) => amount))
  const paying = new Map<string, number>()
  let payerFallback: string | undefined
  source.paidBy.forEach(({ participantId }, index) => {
    let payer = matches.get(participantId)
    if (!payer) {
      payer = defaultPayerId
      payerFallback = defaultPayerId
      leftOut.add(participantId)
    }
    paying.set(payer, (paying.get(payer) ?? 0) + payerParts[index])
  })
  const paidBy = inTargetOrder(paying.keys()).map((participant) => ({
    participant,
    amount: decimal(paying.get(participant)!),
  }))

  let splitMode: SplitMode = source.splitMode
  let splitReset = false
  let paidFor: ExpenseFormValues['paidFor']
  let items: ExpenseFormValues['items'] = []
  const oneShare = (participant: string) => ({
    participant,
    shares: '1' as unknown as number,
  })

  if (source.isReimbursement) {
    // A payment goes to one person. Nobody is added to it.
    const recipient = source.paidFor[0]?.participantId
    let recipientThere = recipient ? matches.get(recipient) : undefined
    if (!recipientThere) {
      if (recipient) leftOut.add(recipient)
      recipientThere = everyone.find((id) => !paying.has(id)) ?? everyone[0]
    }
    splitMode = 'EVENLY'
    paidFor = [oneShare(recipientThere)]
  } else if (source.items.length > 0) {
    const itemParts = own(source.items.map(({ price }) => price))
    items = source.items.map((item, index) => {
      const kept: string[] = []
      for (const id of item.participantIds) {
        const match = matches.get(id)
        if (match) kept.push(match)
        else leftOut.add(id)
      }
      return {
        id: randomId(),
        name: item.name,
        price: decimal(itemParts[index]),
        // A line nobody shared stays that way; one that lost all its people is everyone's.
        participantIds:
          item.participantIds.length > 0 && kept.length === 0
            ? everyone
            : inTargetOrder(kept),
      }
    })
    // Worked out from the lines on save; this only has to name the same people.
    const sharing = inTargetOrder(items.flatMap((item) => item.participantIds))
    splitMode = 'BY_AMOUNT'
    paidFor = (sharing.length > 0 ? sharing : everyone).map(oneShare)
  } else {
    const splitParts =
      source.splitMode === 'BY_AMOUNT'
        ? own(source.paidFor.map(({ shares }) => shares))
        : []
    const kept = new Map<string, number | string>()
    source.paidFor.forEach(({ participantId, shares }, index) => {
      const match = matches.get(participantId)
      if (!match) {
        leftOut.add(participantId)
        return
      }
      kept.set(
        match,
        source.splitMode === 'BY_AMOUNT'
          ? decimal(splitParts[index])
          : source.splitMode === 'EVENLY'
          ? '1'
          : (shares / 100).toString(),
      )
    })
    const lostSomeone = kept.size < source.paidFor.length
    const exact =
      source.splitMode === 'BY_AMOUNT' || source.splitMode === 'BY_PERCENTAGE'
    if (exact && !lostSomeone) {
      paidFor = inTargetOrder(kept.keys()).map((participant) => ({
        participant,
        shares: kept.get(participant) as unknown as number,
      }))
    } else {
      if (exact) {
        splitMode = 'EVENLY'
        splitReset = true
        for (const id of kept.keys()) kept.set(id, '1')
      }
      for (const { id } of unmatchedTargets) kept.set(id, '1')
      paidFor = inTargetOrder(kept.keys()).map((participant) => ({
        participant,
        shares: kept.get(participant) as unknown as number,
      }))
    }
    if (paidFor.length === 0) {
      splitMode = 'EVENLY'
      paidFor = everyone.map(oneShare)
    }
  }

  const inResult = new Set([
    ...paidFor.map(({ participant }) => participant),
    ...items.flatMap(({ participantIds }) => participantIds),
  ])
  const nameThere = (id: string) =>
    to.participants.find((person) => person.id === id)?.name ?? ''
  const nameHere = (id: string) =>
    from.participants.find((person) => person.id === id)?.name ?? ''
  const recurring =
    !!source.recurringExpenseLink &&
    !!source.recurrenceRule &&
    source.recurrenceRule !== RecurrenceRule.NONE

  return {
    values: {
      title: source.title,
      // Derived from the payers on save; here for completeness.
      amount: Number(formatAmountAsDecimal(total, ownCurrency)),
      expenseDate: source.expenseDate,
      category: source.categoryId,
      originalCurrency: blocked || sameCustomSymbol ? toCode : ownCode,
      originalAmount: undefined,
      conversionRate: rateKept ? rate : undefined,
      paidBy,
      paidFor,
      splitMode,
      saveDefaultSplittingOptions: false,
      isReimbursement: source.isReimbursement,
      documents: source.documents.map(({ id, url, width, height }) => ({
        id,
        url,
        width,
        height,
      })),
      notes: source.notes ?? '',
      // Only the latest of a series carries it on: an earlier one moving with its rule would
      // start a second series next to the one that goes on here.
      recurrenceRule: recurring ? source.recurrenceRule! : RecurrenceRule.NONE,
      items,
    },
    summary: {
      leftOut: [...leftOut].map(nameHere),
      added: unmatchedTargets
        .filter(({ id }) => inResult.has(id))
        .map(({ id }) => nameThere(id)),
      payerFallback: payerFallback ? nameThere(payerFallback) : undefined,
      splitReset,
      conversion:
        !blocked && !sameCustomSymbol && ownCode !== toCode
          ? { from: ownCode, to: toCode, rateKept }
          : undefined,
      blocked,
      recurring,
    },
  }
}

/** What a move form opens with: the values, what changed on the way, and where it came from. */
export type MovedExpense = {
  values: ExpenseFormValues
  summary: MoveSummary
  fromGroupName: string
}
