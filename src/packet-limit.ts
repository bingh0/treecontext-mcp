/**
 * D630: "under" a limit means fewer characters than it. What treecontext
 * adds unasked, a session-start packet, comes to fewer characters than its
 * source's budget: a packet of exactly the budget is over it and gives way
 * as one that passes it does. This is the one place that rule lives: every
 * budget comparison in the packet's building goes through the most a packet
 * may hold, so "fits" there reads `<= packetRoom(budget)`.
 */
export const packetRoom = (limit: number): number => limit - 1

/** The characters a printed name never holds: control, format and separator
 *  characters, the set `pointerLabel` removes from a kind word (D1789). A
 *  line break is one of them, and so are the marks that turn the direction
 *  of the text after them. */
const NOT_PRINTED = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu

/** Text on one line: each such character a space. */
export const onOneLine = (text: string): string => text.replace(NOT_PRINTED, ' ')

/**
 * D1860: a name, a path, a writer, a run, a key or an id as a line hands it
 * to an agent or a developer, at most `most` characters. An imported row, a
 * merged one or a caller's metadata sets it to anything at all, and a line
 * break in it would write lines of its own into the packet, shaped as the
 * packet's own (a turn the developer never typed). It is read here, where it
 * is printed, so a row that landed before this rule is covered, and no import
 * refuses or renames anything (D165).
 *
 * For names alone. An entry's own text goes through `clip` or `clipText`: a
 * developer's turn keeps the joiners of its emoji, which are format
 * characters.
 */
export function printedName(value: unknown, most = Infinity): string {
  const text = onOneLine(String(value ?? '')).trim()
  // The cut never leaves half of a surrogate pair.
  return text.length <= most ? text : `${text.slice(0, most - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
}

/** The most characters of an entry's id on a line: the store's own ids hold 32. */
export const PRINTED_ID_CHARS = 64
export const printedId = (id: unknown): string => printedName(id, PRINTED_ID_CHARS)

/** The most characters of a name on the line beside a tool's result, and of
 *  a run's name on a line of runs: the cut of `quoteClientText`. */
export const PRINTED_NAME_CHARS = 100

/** Whether a calendar holds `sec`, a moment in unix seconds: a handoff file
 *  may date an entry with any number at all, 1e18 among them, and a Date past
 *  its range (some 270,000 years either way) throws where it is written. */
export const onCalendar = (sec: number): boolean => !Number.isNaN(new Date(sec * 1000).getTime())

/**
 * D1888: a moment in unix seconds as text, in universal time (D184), and
 * never an error: one that no calendar holds is said to be unknown, beside
 * the number the entry gives. Every reader that writes a stored entry's
 * moment goes through it.
 */
export function isoMoment(sec: number): string {
  return onCalendar(sec) ? new Date(sec * 1000).toISOString() : `unknown (no calendar holds ${String(sec)} seconds)`
}
