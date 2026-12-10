import { moveExpense } from '@/lib/api'
import { expenseFormSchema } from '@/lib/schemas'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

/** Moves an expense from another group into this one. See `moveExpense`. */
export const moveGroupExpenseProcedure = baseProcedure
  .input(
    z.object({
      /** The group it goes to. */
      groupId: z.string().min(1),
      fromGroupId: z.string().min(1),
      expenseId: z.string().min(1),
      /** Chosen by the client, so that a second tap or a retry moves it once. */
      newExpenseId: z.string().regex(/^[A-Za-z0-9_-]{10,40}$/),
      expenseFormValues: expenseFormSchema,
      participantId: z.string().optional(),
      fromParticipantId: z.string().optional(),
    }),
  )
  .mutation(async ({ input }) => {
    const { expenseFormValues } = input
    // As a create does: payers of nothing are dropped, keeping one.
    const payers = expenseFormValues.paidBy.filter(
      (payer) => Number(payer.amount) !== 0,
    )
    expenseFormValues.paidBy =
      payers.length > 0 ? payers : [expenseFormValues.paidBy[0]]
    const expense = await moveExpense({
      fromGroupId: input.fromGroupId,
      expenseId: input.expenseId,
      toGroupId: input.groupId,
      newExpenseId: input.newExpenseId,
      expenseFormValues,
      participantId: input.participantId,
      fromParticipantId: input.fromParticipantId,
    })
    return { expenseId: expense.id }
  })
