'use server'
import { guessCategory } from '@/lib/category-guess'

/**
 * The category for an expense title, asked for when the title loses focus.
 *
 * `categoryId` is `null` when no provider answered — not 0, which is the answer "General". The form
 * needs the difference: an expense saved without an answer has its category guessed again on the
 * server, after the save (see `guessCategoryAfterSave`).
 */
export async function extractCategoryFromTitle(description: string) {
  'use server'
  return { categoryId: await guessCategory(description) }
}

export type TitleExtractedInfo = Awaited<
  ReturnType<typeof extractCategoryFromTitle>
>
