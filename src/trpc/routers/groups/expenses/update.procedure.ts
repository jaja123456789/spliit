import { runAfterResponse } from '@/lib/after-response'
import { updateExpense } from '@/lib/api'
import { guessCategoryAfterSave } from '@/lib/category-guess'
import { env } from '@/lib/env'
import { expenseFormSchema } from '@/lib/schemas'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

export const updateGroupExpenseProcedure = baseProcedure
  .input(
    z.object({
      expenseId: z.string().min(1),
      groupId: z.string().min(1),
      expenseFormValues: expenseFormSchema,
      participantId: z.string().optional(),
      /**
       * The expense was renamed and its new category guess had not come back when Save was
       * pressed. The server asks instead, once it has answered — as for a new expense.
       */
      guessCategory: z.boolean().optional(),
    }),
  )
  .mutation(
    async ({
      input: {
        expenseId,
        groupId,
        expenseFormValues,
        participantId,
        guessCategory,
      },
    }) => {
      const cleanedPayers = expenseFormValues.paidBy.filter(
        (p) => Number(p.amount) !== 0,
      )
      expenseFormValues.paidBy =
        cleanedPayers.length > 0 ? cleanedPayers : [expenseFormValues.paidBy[0]] // Keep at least one to satisfy Zod
      const expense = await updateExpense(
        groupId,
        expenseId,
        expenseFormValues,
        participantId,
      )
      if (guessCategory && env.NEXT_PUBLIC_ENABLE_CATEGORY_EXTRACT) {
        const { id, title, categoryId } = expense
        runAfterResponse('Category guess after save', () =>
          guessCategoryAfterSave({
            groupId,
            expenseId: id,
            title,
            savedCategoryId: categoryId,
          }),
        )
      }
      return { expenseId: expense.id }
    },
  )
