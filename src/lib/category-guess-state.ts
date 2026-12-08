/**
 * What an expense form knows about guessing its category: the title field writes to it as the
 * title is typed and the category picked, and saving reads it.
 *
 * A guess only ever replaces "General" — the category a new expense starts with — a category an
 * earlier guess put there, or the one an expense being edited (or copied) came with: renaming it
 * asks again, as it always did. Any other category somebody chose — by hand, or before the form
 * opened: a payment's Payment, a preset from a link, the one a receipt names — a guess leaves
 * alone. A late guess used to overwrite those.
 *
 * Kept by the form in `useState` rather than a ref, because saving reads it from the submit
 * handler, and React cannot tell that handler is not run during render.
 */
export class CategoryGuessState {
  /** Picked in the selector. No guess replaces a category somebody chose. */
  private handPicked = false
  /**
   * A title typed in the field whose guess has not come back — still out, failed, or never asked
   * because the field was never left. `null` once a guess has landed, and for a title nobody
   * typed: one filled in from a receipt, a copy or the expense being edited keeps the category it
   * came with.
   */
  private unguessedTitle: string | null = null
  /** Each guess's number, so that only the latest one is applied. */
  private latestRequest = 0
  /**
   * Besides General, the category a guess may replace: the expense's own, when it is being edited
   * or copied, and from then on whatever the last guess set.
   */
  private replaceableCategory: number | null

  constructor(replaceableCategory: number | null = null) {
    this.replaceableCategory = replaceableCategory
  }

  /** The title was typed in. */
  typed(title: string) {
    this.unguessedTitle = title.trim() || null
  }

  /** A category was picked by hand. */
  picked() {
    this.handPicked = true
  }

  private mayReplace(category: number) {
    return (
      !this.handPicked &&
      (category === 0 || category === this.replaceableCategory)
    )
  }

  /**
   * A guess to ask for now, given the form's category, or `null` when there is nothing to ask —
   * or nothing a guess could replace.
   */
  start(category: number): { title: string; request: number } | null {
    if (!this.unguessedTitle || !this.mayReplace(category)) return null
    return { title: this.unguessedTitle, request: ++this.latestRequest }
  }

  /**
   * Whether a guess that came back may be applied over the form's category: nothing moved on
   * meanwhile — not a newer guess, not a category chosen while it was out, not a retyped title.
   * When it may, the title counts as guessed from then on.
   */
  landed(
    guess: { title: string; request: number },
    category: number,
    guessedCategory: number,
  ) {
    const applies =
      guess.request === this.latestRequest &&
      this.mayReplace(category) &&
      this.unguessedTitle === guess.title
    if (applies) {
      this.unguessedTitle = null
      this.replaceableCategory = guessedCategory
    }
    return applies
  }

  /**
   * A scanned receipt replaced the whole expense, so nothing picked or typed before counts. `title`
   * is a title to guess from — the receipt's, when it named no category — or `null`. A guess still
   * out for the old title is dropped.
   */
  replaced(title: string | null) {
    this.handPicked = false
    this.replaceableCategory = null
    this.unguessedTitle = title?.trim() || null
    this.latestRequest++
  }

  /** Whether this is the latest guess asked for, which is the one the spinner is for. */
  isLatest(guess: { request: number }) {
    return guess.request === this.latestRequest
  }

  /**
   * Whether the server should guess the category of the expense being saved under this title and
   * category: nobody chose one and no guess came back for the title. Saving used to throw the late
   * guess away.
   */
  needsGuessAfterSave(title: string, category: number) {
    return (
      this.mayReplace(category) &&
      this.unguessedTitle !== null &&
      this.unguessedTitle === title.trim()
    )
  }
}
