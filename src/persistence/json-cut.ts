/**
 * A JSON object cut to fit a cap, kept valid JSON (held-events, a
 * subagent's held reply): the longest string field is cut first, then the
 * next, each to the longest prefix that fits, never inside a surrogate
 * pair; `cut` names each cut field with its full length, or `*` with the
 * whole text's length when strings alone could not make it fit (then only
 * the non-string scalars are kept). Moved here unchanged from
 * hooks/held-event.ts so the registry's reply hold reuses it.
 */
import { STORE_SAFETY_CAP } from './capture-constants.js'

/** The payload as kept, always valid JSON, and what was cut to fit the
 *  store's per-row cap: the client's JSON whole while it fits; past it, the
 *  longest string field is cut, then the next, until it fits, each cut
 *  field named in `cut` with its full length in characters. A cut keeps the
 *  longest prefix whose JSON text fits, measured after JSON.stringify (a
 *  quote or a control character takes more than one character there), and
 *  never ending inside a surrogate pair (longestFittingPrefix). Should strings alone not make it
 *  fit, only the payload's non-string scalar fields are kept and `cut` says
 *  so (`*` with the whole payload's length). */
export function heldEventContent(input: Record<string, unknown>, cap = STORE_SAFETY_CAP): { payload: string; cut: string | null } {
  const whole = JSON.stringify(input)
  if (whole.length <= cap) return { payload: whole, cut: null }
  const out: Record<string, unknown> = { ...input }
  const cut: Record<string, number> = {}
  for (;;) {
    const text = JSON.stringify(out)
    if (text.length <= cap) return { payload: text, cut: JSON.stringify(cut) }
    const longest = Object.entries(out)
      .filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].length > 0)
      .sort((a, b) => b[1].length - a[1].length)[0]
    if (longest === undefined) break
    const [key, value] = longest
    if (cut[key] === undefined) cut[key] = (input[key] as string).length
    out[key] = longestFittingPrefix(out, key, value, cap)
  }
  const scalars = Object.fromEntries(Object.entries(input).filter(([, v]) => v === null || ['number', 'boolean'].includes(typeof v)))
  return { payload: JSON.stringify(scalars), cut: JSON.stringify({ '*': whole.length }) }
}

/** The longest prefix of `value` that, put under `key`, makes `out`'s
 *  JSON text fit `cap` (empty when none does). The search runs over code
 *  point boundaries only: there the JSON length only grows with the prefix
 *  (each code point adds at least one character), so a binary search finds
 *  the longest. Over every index it would not: a prefix ending on the first
 *  half of a surrogate pair is escaped as six characters where the whole
 *  pair costs two, so a shorter prefix can fail where a longer one fits
 *  (the review's fuzzer, 2026-11-19: up to five characters short). */
function longestFittingPrefix(out: Record<string, unknown>, key: string, value: string, cap: number): string {
  const bounds: number[] = [0]
  for (let k = 1; k <= value.length; k++) {
    const hi = value.charCodeAt(k - 1)
    const lo = value.charCodeAt(k)
    // k splits a pair when it falls between a first half and a second
    if (hi >= 0xd800 && hi <= 0xdbff && lo >= 0xdc00 && lo <= 0xdfff) continue
    bounds.push(k)
  }
  const fits = (k: number): boolean => JSON.stringify({ ...out, [key]: value.slice(0, k) }).length <= cap
  let lo = 0
  let hi = bounds.length - 1
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fits(bounds[mid]!)) lo = mid
    else hi = mid - 1
  }
  return value.slice(0, fits(bounds[lo]!) ? bounds[lo]! : 0)
}


/** A text's longest prefix of at most `cap` UTF-16 units that does not end
 *  inside a surrogate pair. */
export function prefixWithin(value: string, cap: number): string {
  if (value.length <= cap) return value
  let k = Math.max(0, cap)
  const hi = value.charCodeAt(k - 1)
  if (k > 0 && hi >= 0xd800 && hi <= 0xdbff) k--
  return value.slice(0, k)
}
