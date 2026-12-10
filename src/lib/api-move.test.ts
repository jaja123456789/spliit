import { ActivityType, PrismaClient } from '@prisma/client'
import { decodeActivityData } from './activity-changes'
import {
  RestoreExpenseError,
  createExpense,
  createExpenseComment,
  getExpense,
  moveExpense,
  restoreExpense,
} from './api'
import { ExpenseFormValues } from './schemas'

jest.mock('nanoid', () => ({
  nanoid: () => Math.random().toString(36).substring(2, 15),
}))

const prisma = new PrismaClient()
const id = () => Math.random().toString(36).substring(2, 15)
const newId = () => `${id()}${id()}`.slice(0, 20)

/**
 * Moving an expense to another group: it is written there and leaves here in one go, with its
 * comments, and each group's history says where it went.
 */
describe('moving an expense to another group', () => {
  let trip: string
  let flat: string
  const people = {} as Record<
    'tripAnn' | 'tripBo' | 'tripCy' | 'flatAnn' | 'flatBo' | 'flatDi',
    string
  >

  const values = (
    paidBy: string,
    paidFor: string[],
    overrides: Partial<ExpenseFormValues> = {},
  ) =>
    ({
      expenseDate: new Date('2026-11-02'),
      title: 'Pizza',
      category: 3,
      amount: 30,
      paidBy: [{ participant: paidBy, amount: 30 }],
      paidFor: paidFor.map((participant) => ({ participant, shares: 1 })),
      splitMode: 'EVENLY',
      saveDefaultSplittingOptions: false,
      isReimbursement: false,
      documents: [],
      notes: '',
      recurrenceRule: 'NONE',
      items: [],
      ...overrides,
    }) as unknown as ExpenseFormValues

  const group = async (name: string, names: [string, string][]) => {
    const groupId = id()
    await prisma.group.create({
      data: {
        id: groupId,
        name,
        currency: '€',
        currencyCode: 'EUR',
        participants: {
          createMany: {
            data: names.map(([key, participant]) => {
              people[key as keyof typeof people] = id()
              return {
                id: people[key as keyof typeof people],
                name: participant,
              }
            }),
          },
        },
      },
    })
    return groupId
  }

  beforeEach(async () => {
    trip = await group('Trip', [
      ['tripAnn', 'Ann'],
      ['tripBo', 'Bo'],
      ['tripCy', 'Cy'],
    ])
    flat = await group('Flat', [
      ['flatAnn', 'Ann'],
      ['flatBo', 'Bo'],
      ['flatDi', 'Di'],
    ])
  })

  afterEach(async () => {
    await prisma.group.deleteMany({ where: { id: { in: [trip, flat] } } })
  })

  afterAll(() => prisma.$disconnect())

  const moveToFlat = (expenseId: string, newExpenseId = newId()) =>
    moveExpense({
      fromGroupId: trip,
      expenseId,
      toGroupId: flat,
      newExpenseId,
      expenseFormValues: values(people.flatAnn, [
        people.flatAnn,
        people.flatBo,
        people.flatDi,
      ]),
      participantId: people.flatBo,
      fromParticipantId: people.tripBo,
    })

  it('writes it there and takes it away here, with its comments and a line in each history', async () => {
    const { id: expenseId } = await createExpense(
      values(people.tripAnn, [people.tripAnn, people.tripBo, people.tripCy]),
      trip,
    )
    await createExpenseComment(trip, expenseId, 'Ann’s treat', people.tripAnn)
    await createExpenseComment(trip, expenseId, 'Thanks', people.tripCy)

    const moved = await moveToFlat(expenseId)

    expect(await getExpense(trip, expenseId)).toBeNull()
    const there = await getExpense(flat, moved.id)
    expect(there?.title).toBe('Pizza')
    expect(there?.amount).toBe(3000)
    expect(there?.paidFor.map((p) => p.participantId).sort()).toEqual(
      [people.flatAnn, people.flatBo, people.flatDi].sort(),
    )
    // Authors matched by name; Cy is not in the flat, so hers reads as from "someone".
    expect(
      there?.comments
        .map(({ text, participantId }) => [text, participantId])
        .sort(),
    ).toEqual([
      ['Ann’s treat', people.flatAnn],
      ['Thanks', null],
    ])

    const left = await prisma.activity.findFirst({
      where: { groupId: trip, activityType: ActivityType.DELETE_EXPENSE },
    })
    expect(left?.participantId).toBe(people.tripBo)
    expect(decodeActivityData(left?.data).movedTo).toEqual({
      groupId: flat,
      name: 'Flat',
    })
    const arrived = await prisma.activity.findFirst({
      where: { groupId: flat, activityType: ActivityType.CREATE_EXPENSE },
    })
    expect(arrived?.participantId).toBe(people.flatBo)
    expect(decodeActivityData(arrived?.data).movedFrom).toEqual({
      groupId: trip,
      name: 'Trip',
    })

    // What it left behind is not a deletion to undo: the expense lives on in the flat.
    await expect(restoreExpense(trip, left!.id)).rejects.toEqual(
      new RestoreExpenseError('moved'),
    )
  })

  it('moves once, however often it is asked with the same id', async () => {
    const { id: expenseId } = await createExpense(
      values(people.tripAnn, [people.tripAnn]),
      trip,
    )
    const newExpenseId = newId()
    const [first, second] = await Promise.all([
      moveToFlat(expenseId, newExpenseId),
      moveToFlat(expenseId, newExpenseId),
    ])
    expect(first.id).toBe(newExpenseId)
    expect(second.id).toBe(newExpenseId)
    expect(await prisma.expense.count({ where: { groupId: flat } })).toBe(1)
    expect(await moveToFlat(expenseId, newExpenseId)).toMatchObject({
      id: newExpenseId,
    })
  })

  it('moves nothing when the expense has gone meanwhile', async () => {
    const { id: expenseId } = await createExpense(
      values(people.tripAnn, [people.tripAnn]),
      trip,
    )
    await moveToFlat(expenseId)
    // A second move from another phone, with its own id.
    await expect(moveToFlat(expenseId)).rejects.toThrow('Invalid expense ID')
    expect(await prisma.expense.count({ where: { groupId: flat } })).toBe(1)
  })

  it('refuses anyone who is not in the group it goes to, item lines included', async () => {
    const { id: expenseId } = await createExpense(
      values(people.tripAnn, [people.tripAnn]),
      trip,
    )
    await expect(
      moveExpense({
        fromGroupId: trip,
        expenseId,
        toGroupId: flat,
        newExpenseId: newId(),
        expenseFormValues: values(people.flatAnn, [people.flatAnn], {
          splitMode: 'BY_AMOUNT',
          items: [
            {
              id: 'line',
              name: 'Pizza',
              price: 30,
              participantIds: [people.tripCy],
            },
          ],
        } as Partial<ExpenseFormValues>),
      }),
    ).rejects.toThrow('Invalid participant ID')
    // Nothing moved: it is still here.
    expect(await getExpense(trip, expenseId)).not.toBeNull()
    expect(await prisma.expense.count({ where: { groupId: flat } })).toBe(0)
  })
})
