import { CategoryGuessState } from './category-guess-state'

const GENERAL = 0
const GROCERIES = 9
const TAXI = 35
const PAYMENT = 1

describe('what the form knows about guessing the category', () => {
  it('asks for a typed title, and hands the guess back for that title', () => {
    const state = new CategoryGuessState()
    state.typed(' Taxi ')

    const guess = state.start(GENERAL)
    expect(guess).toEqual({ title: 'Taxi', request: 1 })
    expect(state.landed(guess!, GENERAL, TAXI)).toBe(true)
    expect(state.needsGuessAfterSave('Taxi', TAXI)).toBe(false)
  })

  it('asks the server when Create is pressed before the guess comes back', () => {
    const state = new CategoryGuessState()
    state.typed('Taxi')
    state.start(GENERAL)

    expect(state.needsGuessAfterSave('Taxi', GENERAL)).toBe(true)
  })

  it('asks the server when the guess failed, or was never asked', () => {
    const failed = new CategoryGuessState()
    failed.typed('Taxi')
    failed.start(GENERAL) // …and nothing came back
    expect(failed.needsGuessAfterSave('Taxi', GENERAL)).toBe(true)

    const neverLeft = new CategoryGuessState()
    neverLeft.typed('Taxi')
    expect(neverLeft.needsGuessAfterSave('Taxi', GENERAL)).toBe(true)
  })

  it('leaves a title nobody typed alone: from a receipt, a copy, an edit', () => {
    const state = new CategoryGuessState()

    expect(state.start(GENERAL)).toBeNull()
    expect(state.needsGuessAfterSave('Cervejaria Ramiro', GENERAL)).toBe(false)
  })

  it('never replaces a category picked by hand', () => {
    const state = new CategoryGuessState()
    state.typed('Taxi')
    const guess = state.start(GENERAL)!
    state.picked()

    expect(state.landed(guess, GROCERIES, TAXI)).toBe(false)
    expect(state.start(GROCERIES)).toBeNull()
    expect(state.needsGuessAfterSave('Taxi', GROCERIES)).toBe(false)
  })

  it('never replaces a category the expense started with: a payment, a preset', () => {
    // Typing a new title on a payment, or on a form opened with a category, used to let a late
    // guess — and, once saving could finish the guess, the server — overwrite it.
    const state = new CategoryGuessState()
    state.typed('Paid back the taxi')

    expect(state.start(PAYMENT)).toBeNull()
    expect(state.needsGuessAfterSave('Paid back the taxi', PAYMENT)).toBe(false)
  })

  it('guesses again over its own guess when the title is retyped', () => {
    const state = new CategoryGuessState()
    state.typed('Lidl')
    expect(state.landed(state.start(GENERAL)!, GENERAL, GROCERIES)).toBe(true)

    state.typed('Taxi home from Lidl')
    const again = state.start(GROCERIES)
    expect(again).not.toBeNull()
    expect(state.needsGuessAfterSave('Taxi home from Lidl', GROCERIES)).toBe(
      true,
    )
    expect(state.landed(again!, GROCERIES, TAXI)).toBe(true)
  })

  it('guesses again when an edited expense is renamed, over the category it came with', () => {
    // The edit form: an expense saved as Groceries, renamed. The form is told its own category.
    const state = new CategoryGuessState(GROCERIES)
    expect(state.start(GROCERIES)).toBeNull() // nothing typed: leaving the field asks nothing

    state.typed('Taxi to the airport')
    const guess = state.start(GROCERIES)
    expect(guess).not.toBeNull()
    expect(state.needsGuessAfterSave('Taxi to the airport', GROCERIES)).toBe(
      true,
    )
    expect(state.landed(guess!, GROCERIES, TAXI)).toBe(true)
  })

  it('leaves an edited payment as Payment', () => {
    // The form gives no replaceable category for a reimbursement.
    const state = new CategoryGuessState(null)
    state.typed('Paid back the taxi')

    expect(state.start(PAYMENT)).toBeNull()
  })

  it('starts over when a receipt replaces the expense', () => {
    const state = new CategoryGuessState()
    state.typed('Lunch')
    const stale = state.start(GENERAL)!
    state.picked()

    // A receipt that named no category: guess from its title, whatever was picked before.
    state.replaced('Cervejaria Ramiro')
    expect(state.landed(stale, GENERAL, TAXI)).toBe(false)
    const guess = state.start(GENERAL)
    expect(guess).toEqual({ title: 'Cervejaria Ramiro', request: 3 })
    expect(state.needsGuessAfterSave('Cervejaria Ramiro', GENERAL)).toBe(true)

    // A receipt that named one: nothing to guess.
    state.replaced(null)
    expect(state.start(5)).toBeNull()
    expect(state.needsGuessAfterSave('Cervejaria Ramiro', 5)).toBe(false)
  })

  it('drops a guess for a title that has since been retyped', () => {
    const state = new CategoryGuessState()
    state.typed('Tax')
    const stale = state.start(GENERAL)!
    state.typed('Taxi')

    expect(state.landed(stale, GENERAL, TAXI)).toBe(false)
    expect(state.needsGuessAfterSave('Taxi', GENERAL)).toBe(true)
  })

  it('applies only the latest of two guesses for the same title', () => {
    const state = new CategoryGuessState()
    state.typed('Taxi')
    const first = state.start(GENERAL)!
    const second = state.start(GENERAL)!

    expect(state.isLatest(first)).toBe(false)
    expect(state.landed(first, GENERAL, TAXI)).toBe(false)
    expect(state.landed(second, GENERAL, TAXI)).toBe(true)
  })
})
