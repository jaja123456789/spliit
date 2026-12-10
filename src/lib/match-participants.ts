/**
 * Who is who in another group, by name: what moving an expense between groups goes by. Names are
 * compared without case, accents or surrounding spaces, and each person in the other group is
 * claimed once — two Annas here meet the first two Annas there, in order.
 */
export type NamedParticipant = { id: string; name: string }

export function participantNameKey(name: string) {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .trim()
    .toLocaleLowerCase()
}

/** Each person here who has a namesake there, to that namesake's id. */
export function matchParticipants(
  from: NamedParticipant[],
  to: NamedParticipant[],
): Map<string, string> {
  const matches = new Map<string, string>()
  const claimed = new Set<string>()
  for (const person of from) {
    const key = participantNameKey(person.name)
    const namesake = to.find(
      (candidate) =>
        !claimed.has(candidate.id) &&
        participantNameKey(candidate.name) === key,
    )
    if (!namesake) continue
    matches.set(person.id, namesake.id)
    claimed.add(namesake.id)
  }
  return matches
}
