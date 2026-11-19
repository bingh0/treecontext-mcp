/**
 * A JSON object cut to fit a cap, kept valid JSON (held events, a
 * subagent's held reply). Shared by both: what can be kept is kept.
 */
import { STORE_SAFETY_CAP } from './capture-constants.js'

/** The smallest cap the cut honours: `{}`, the shortest valid object. A
 *  smaller cap is read as this one. */
export const MIN_JSON_CUT_CAP = 2

/** The payload as kept, always valid JSON and never longer than the cap,
 *  and what was cut (`cut`, a JSON object naming each cut top-level field
 *  with its full size in characters; null when nothing was):
 *  1. the client's JSON whole while it fits;
 *  2. past it, the largest top-level value is cut first, then the next
 *     largest, until the text fits: a string to its longest prefix whose
 *     JSON text fits, measured after JSON.stringify (an escaped character
 *     takes more than one) and never ending inside a surrogate pair; an
 *     array to its longest run of leading elements that fits, an object to
 *     its leading keys that fit (each named with the full size of the
 *     value's JSON text); a value cut to nothing stays, empty;
 *  3. should every value be cut to nothing and the text still not fit (a
 *     cap smaller than the field names themselves), top-level fields are
 *     dropped from the end, each named, down to `{}`, which always fits
 *     (MIN_JSON_CUT_CAP). */
export function heldEventContent(input: Record<string, unknown>, cap = STORE_SAFETY_CAP): { payload: string; cut: string | null } {
  const limit = Math.max(cap, MIN_JSON_CUT_CAP)
  const whole = JSON.stringify(input)
  if (whole.length <= limit) return { payload: whole, cut: null }
  const out: Record<string, unknown> = { ...input }
  const cut: Record<string, number> = {}
  const sizeOf = (v: unknown): number => (typeof v === 'string' ? v.length : (JSON.stringify(v) ?? '').length)
  const name = (key: string): void => { if (cut[key] === undefined) cut[key] = sizeOf(input[key]) }
  const fits = (): boolean => JSON.stringify(out).length <= limit
  const done = new Set<string>()
  while (!fits()) {
    // The largest value not yet cut to nothing.
    const next = Object.entries(out)
      .filter(([k, v]) => !done.has(k) && (typeof v === 'string' ? v.length > 0 : Array.isArray(v) ? v.length > 0 : v !== null && typeof v === 'object' && Object.keys(v).length > 0))
      .sort((a, b) => sizeOf(b[1]) - sizeOf(a[1]))[0]
    if (next === undefined) break
    const [key, value] = next
    name(key)
    if (typeof value === 'string') out[key] = longestFittingPrefix(out, key, value, limit)
    else if (Array.isArray(value)) out[key] = value.slice(0, longestFittingCount(out, key, value.length, (n) => value.slice(0, n), limit))
    else {
      const entries = Object.entries(value as Record<string, unknown>)
      out[key] = Object.fromEntries(entries.slice(0, longestFittingCount(out, key, entries.length, (n) => Object.fromEntries(entries.slice(0, n)), limit)))
    }
    done.add(key)
  }
  // 3. Drop fields from the end until it fits; `{}` always does.
  const keys = Object.keys(out)
  while (!fits() && keys.length > 0) {
    const key = keys.pop()!
    name(key)
    delete out[key]
  }
  return { payload: JSON.stringify(out), cut: JSON.stringify(cut) }
}

/** The most leading items `n` (of `total`) such that `out` with `key` set to
 *  `take(n)` fits the cap; 0 when none does. The JSON length only grows
 *  with `n`, so a binary search finds it. */
function longestFittingCount(out: Record<string, unknown>, key: string, total: number, take: (n: number) => unknown, cap: number): number {
  const fitsAt = (n: number): boolean => JSON.stringify({ ...out, [key]: take(n) }).length <= cap
  let lo = 0
  let hi = total
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fitsAt(mid)) lo = mid
    else hi = mid - 1
  }
  return lo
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
