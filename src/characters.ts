/**
 * The one counter of a text's size in characters (D299, D344), kept in a
 * module of its own so a reader of runs.ts and of handoff.ts can share it
 * without the two importing each other.
 */
/**
 * A text's size in characters, the unit D299 and D344 count in: Unicode
 * code points, so ten emoji are ten characters, never the twenty UTF-16
 * units a JavaScript string's length reports. One counter for every size
 * a run reports or caps: the lookup's sizes here, and the checkpoint cap
 * (CHECKPOINT_CAP_CHARS) counts with this same function.
 */
export function charactersOf(text: string): number {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const d = text.charCodeAt(i + 1)
      if (d >= 0xdc00 && d <= 0xdfff) i++
    }
    n++
  }
  return n
}
