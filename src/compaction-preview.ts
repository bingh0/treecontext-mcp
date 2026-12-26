/**
 * Where a hit's preview of Claude Code's summary at a compaction begins, and
 * what it says it left out (D1906, D1911).
 *
 * The client writes its working notes first, in `<analysis>`, and then the
 * summary, in `<summary>`. Every recorded `compact_summary` has that shape,
 * and in real ones the notes run to about 550 to 1,970 characters, so a
 * preview cut from the entry's start can end before the summary begins. The
 * place is read from the text at each read; nothing is stored. A leaf.
 */

/** The notes' end and the summary's opening, one after the other, as the
 *  client writes them. A text that quotes `<summary>` alone, in the notes or
 *  in the summary's own words, holds no such pair. */
const NOTES_END_THEN_SUMMARY = /<\/analysis>\s*<summary>(?:\r?\n)?/

/**
 * How many characters of a compaction summary's text stand before the
 * summary itself: up to and with the opening tag where the text begins with
 * the client's notes and the summary follows them. 0 for any other shape (no
 * notes, no tag, the tag elsewhere, nothing after it): the text is then read
 * from its start.
 */
export function notesLengthOf(text: string): number {
  if (!/^\s*<analysis>/.test(text)) return 0
  const m = NOTES_END_THEN_SUMMARY.exec(text)
  if (m === null) return 0
  const end = m.index + m[0].length
  return end < text.length ? end : 0
}

/** What a part of a compaction summary left out, both sides counted: said
 *  only where notes stand before it, since a part cut from the start is
 *  counted by its marker's own total. */
export function leftOutWords(before: number, after: number): string {
  return `the ${before} before it, Claude Code's working notes, and ${after} after it`
}
