import { runAfterResponse } from '@/lib/after-response'
import { createExpense } from '@/lib/api'
import { guessCategoryAfterSave } from '@/lib/category-guess'
import { env } from '@/lib/env'
import { expenseFormSchema } from '@/lib/schemas'
import { baseProcedure } from '@/trpc/init'
import { z } from 'zod'

export const createGroupExpenseProcedure = baseProcedure
  .input(
    z.object({
      groupId: z.string().min(1),
      expenseFormValues: expenseFormSchema,
      participantId: z.string().optional(),
      /**
       * Chosen by the client so that sending the same expense twice creates it once: an expense
       * added offline is retried from the outbox until an answer gets back.
       */
      expenseId: z
        .string()
        .regex(/^[A-Za-z0-9_-]{10,40}$/)
        .optional(),
      /**
       * Nobody chose the category and its guess had not come back when Create was pressed — or
       * could not be asked at all, offline. The server asks instead, once it has answered.
       */
      guessCategory: z.boolean().optional(),
    }),
  )
  .mutation(
    async ({
      input: {
        groupId,
        expenseFormValues,
        participantId,
        expenseId,
        guessCategory,
      },
    }) => {
      const cleanedPayers = expenseFormValues.paidBy.filter(
        (p) => Number(p.amount) !== 0,
      )
      expenseFormValues.paidBy =
        cleanedPayers.length > 0 ? cleanedPayers : [expenseFormValues.paidBy[0]] // Keep at least one to satisfy Zod
      const expense = await createExpense(
        expenseFormValues,
        groupId,
        participantId,
        { expenseId },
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
