import { describe, expect, it } from 'vitest'
import { matureJournal, scoreMatureJournal } from '../../bench/arms/mature-journal.js'
import { ORIENTATION_QUERY } from '../../bench/fixtures/mature-journal/index.js'

/**
 * The regression arm's journal as D1924 has it: a helper's report is something
 * sought, and every search is made from the main checkout's lane, so that the
 * seat runs. The journal is generated; its captured rows go through the real
 * hooks and the real drain.
 */
describe('the mature-journal arm', () => {
  it('asks for each session\'s report by its own words, and gives the seat its place', async () => {
    const s = await scoreMatureJournal({})
    const reports = s.queries.flatMap((q, i) => (q.kind === 'report-lookup' ? [i] : []))
    expect(reports).toHaveLength(12)
    expect(new Set(reports.map((i) => s.journal.ids[s.queries[i]!.gold[0]!])).size).toBe(6)
    // Each half of a report's sentence finds its own session's report on the page of five, and the row found is a report.
    for (const i of reports) {
      const at = s.ranked[i]!.indexOf(s.journal.ids[s.queries[i]!.gold[0]!]!)
      expect(at, s.queries[i]!.text).toBeGreaterThanOrEqual(0)
      expect(s.topKinds[i]![at]).toBe('report')
    }
    // The newest plan is on every orientation page that shares a word with it, in the last place where its words would not have put it there.
    const last = s.queries.flatMap((q, i) => (q.kind === 'orientation' && s.ranked[i]![4] === s.journal.freshPlanId ? [q.text] : []))
    expect(last).toContain('where was I, what was I working on')
    const handshake = s.queries.findIndex((q) => q.text === ORIENTATION_QUERY)
    expect(s.ranked[handshake]).toContain(s.journal.freshPlanId)
    expect(matureJournal.mappingVersion).toBe(5)
  }, 280_000)
})
