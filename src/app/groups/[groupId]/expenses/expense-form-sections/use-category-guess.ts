'use client'

import { extractCategoryFromTitle } from '@/components/expense-form-actions'
import { CategoryGuessState } from '@/lib/category-guess-state'
import { ExpenseFormValues } from '@/lib/schemas'
import { useCallback, useState } from 'react'
import { UseFormReturn } from 'react-hook-form'

/**
 * Guessing an expense's category from its title, for one form: when to ask, whether the answer may
 * be applied, and whether saving should ask the server to finish it. The rules are in
 * `CategoryGuessState`; this runs them against the form.
 */
export function useCategoryGuess(
  form: UseFormReturn<ExpenseFormValues>,
  {
    enabled,
    replaceableCategory,
  }: {
    enabled: boolean
    /** Besides General, the category a guess may replace: an edited or copied expense's own. */
    replaceableCategory: number | null
  },
) {
  const [state] = useState(() => new CategoryGuessState(replaceableCategory))
  const [isLoading, setLoading] = useState(false)

  /** Asks for the typed title's category, if there is one to ask for and a category to replace. */
  const guessNow = useCallback(async () => {
    if (!enabled) return
    const category = () => Number(form.getValues('category'))
    const guess = state.start(category())
    if (!guess) return
    setLoading(true)
    try {
      const { categoryId } = await extractCategoryFromTitle(guess.title)
      // Saved before it came back, the form is gone and the server guesses.
      if (categoryId !== null && state.landed(guess, category(), categoryId)) {
        form.setValue('category', categoryId)
      }
    } catch (error) {
      // Offline, or the server could not be reached. The title stays unguessed, so saving asks
      // the server to guess it when the expense arrives.
      console.warn('Could not guess the category', error)
    } finally {
      if (state.isLatest(guess)) setLoading(false)
    }
  }, [enabled, form, state])

  /**
   * A scanned receipt replaced the expense. One that named no category — the model was not sure —
   * has its category guessed from its title, the merchant, at once: nobody has to leave the field.
   */
  const receiptApplied = useCallback(
    (title: string, categoryId: number) => {
      state.replaced(categoryId ? null : title)
      setLoading(false)
      if (!categoryId) void guessNow()
    },
    [state, guessNow],
  )

  return { state, isLoading, guessNow, receiptApplied }
}

export type CategoryGuess = ReturnType<typeof useCategoryGuess>
