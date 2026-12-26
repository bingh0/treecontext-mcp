/**
 * Where else to look, beside a search's hits (D1925, the owner's ruling of
 * 2026-12-26: "the reply names, never counts"): which helper's lane holds an
 * entry with MORE of the words searched for than every hit, and which entry
 * holds a rare word that no hit does. Nothing is counted for the reader, and
 * where neither case holds nothing is said.
 *
 * A leaf with no SQL: FlatStore.searchAside hands it the index's own answer
 * to "which entries hold this word" and a walk over entries the search may
 * show (the fence, the filters and the time range, D1917); search-aside.ts
 * words what it finds. An entry here is a rowid until the walk has admitted it.
 */
import { ORIENTATION_QUERY } from './orientation-query.js'
import type { RankingRule } from './search-page.js'

/** At most this many lanes are named, and this many entries for the words no
 *  hit holds (D1926, D1927): the number status and the packet name other
 *  lanes by (references.ts OTHER_LANES_NAMED). */
export const NAMED_AT_MOST = 3

/** D1927: a word is rare where no more than this share of the store's entries
 *  hold it. The number is the build's: what it leaves out was words such as
 *  "error", "user" and "steps" on the recorded searches. */
export const RARE_WORD_SHARE = 0.1

/** The most entries that may hold a rare word. A store smaller than the one
 *  D54 reads common words in is read as one of that size: in a store of ten
 *  entries a word two of them hold is not a frequent one. */
export const rareAtMost = (entries: number, rule: RankingRule): number => RARE_WORD_SHARE * Math.max(entries, rule.commonWords.minRows)

/** A word as the index compares it: case and accents aside. */
const foldWord = (word: string): string => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

const ORIENTATION_WORDS: ReadonlySet<string> = new Set(ORIENTATION_QUERY.match(/[\p{L}\p{N}_]+/gu)!.map(foldWord))

/** The words of a search, each once, by what they count for (D1926). */
export interface CountedWords {
  /** Those the names are decided on. */
  counted: string[]
  /** Those the search set aside as too common (D54). */
  tooCommon: string[]
  /** Those of the orientation search, which name nothing in any search. */
  orientation: string[]
}

/** `kept` are the words the search ran on, `all` those it was given. */
export function countedWords(all: readonly string[], kept: readonly string[]): CountedWords {
  const keptFolded = new Set(kept.map(foldWord))
  const out: CountedWords = { counted: [], tooCommon: [], orientation: [] }
  const seen = new Set<string>()
  for (const word of all) {
    // The index holds no underscore: one standing alone is no word an entry could hold.
    if (!/[\p{L}\p{N}]/u.test(word)) continue
    const f = foldWord(word)
    if (seen.has(f)) continue
    seen.add(f)
    ;(!keptFolded.has(f) ? out.tooCommon : ORIENTATION_WORDS.has(f) ? out.orientation : out.counted).push(word)
  }
  return out
}

/** Where an entry is looked for: the search's own scope, the helpers' trails
 *  that scope left out, or the whole store. */
export type Place = 'lane' | 'trails' | 'store'

/** An entry the search may show, as the walk hands it over. */
export interface EntrySeen {
  rowid: number
  nodeId: string
  sessionKey: string | null
  metadata: Record<string, unknown> | null
}

export interface NamesReader {
  /** The entries whose index holds the word. */
  holding: (word: string) => readonly number[]
  /** Hands over those of `rowids` that lie in `place` and the search may
   *  show, in the order given, until `visit` answers true. */
  walk: (rowids: readonly number[], place: Place, visit: (entry: EntrySeen) => boolean) => void
  /** What tells one lane of the trails from another. */
  laneKey: (entry: EntrySeen) => string
}

export interface NamedLaneEntry { entry: EntrySeen; held: number }
export interface NamedWords { words: string[]; entry: EntrySeen; place: Place }
export interface WhereElse {
  lanes: NamedLaneEntry[]
  /** More lanes than those hold more of the words than every hit. */
  moreLanes: boolean
  words: NamedWords[]
  /** More rare words than those lie in an entry and in no hit. */
  moreWords: boolean
}

/**
 * What the reply names. `hits` are the page's rowids; `entries` how many the
 * store holds, for how rare a word is.
 */
export function whereElse(words: readonly string[], hits: readonly number[], entries: number, rule: RankingRule, reader: NamesReader): WhereElse {
  const out: WhereElse = { lanes: [], moreLanes: false, words: [], moreWords: false }
  if (words.length === 0) return out
  const holding = words.map((w) => new Set(reader.holding(w)))
  const held = new Map<number, number>()
  const rarity = new Map<number, number>()
  for (const rows of holding) {
    const weight = Math.log(1 + entries / Math.max(1, rows.size))
    for (const r of rows) {
      held.set(r, (held.get(r) ?? 0) + 1)
      rarity.set(r, (rarity.get(r) ?? 0) + weight)
    }
  }
  // The most of the words first, then the rarer words, then the one written last.
  const best = (rows: number[]): number[] => rows.sort((a, b) => held.get(b)! - held.get(a)! || rarity.get(b)! - rarity.get(a)! || b - a)

  const most = Math.max(0, ...hits.map((r) => held.get(r) ?? 0))
  if (most < words.length) {
    const lanes = new Set<string>()
    reader.walk(best([...held.keys()].filter((r) => held.get(r)! > most)), 'trails', (entry) => {
      const key = reader.laneKey(entry)
      if (lanes.has(key)) return false
      if (out.lanes.length === NAMED_AT_MOST) { out.moreLanes = true; return true }
      lanes.add(key)
      out.lanes.push({ entry, held: held.get(entry.rowid)! })
      return false
    })
  }

  const atMost = rareAtMost(entries, rule)
  const answered = (rows: ReadonlySet<number>): boolean => hits.some((r) => rows.has(r)) || out.lanes.some((l) => rows.has(l.entry.rowid))
  const missed = words.map((word, i) => ({ word, rows: holding[i]! }))
    .filter(({ rows }) => rows.size > 0 && rows.size <= atMost && !answered(rows))
    .sort((a, b) => a.rows.size - b.rows.size)
  const said = new Set<string>()
  for (const { word, rows } of missed) {
    if (said.has(word)) continue
    const ordered = best([...rows])
    for (const place of ['lane', 'trails', 'store'] as const) {
      const first: EntrySeen[] = []
      reader.walk(ordered, place, (entry) => { first.push(entry); return true })
      const found = first[0]
      if (found === undefined) continue
      if (out.words.length === NAMED_AT_MOST) { out.moreWords = true; return out }
      const together = missed.filter((m) => m.rows.has(found.rowid) && !said.has(m.word)).map((m) => m.word)
      for (const w of together) said.add(w)
      out.words.push({ words: together, entry: found, place })
      break
    }
  }
  return out
}
