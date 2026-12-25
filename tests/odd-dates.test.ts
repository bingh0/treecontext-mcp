/**
 * D1888: a stored entry's moment is written as text whatever number it is.
 */
import { describe, expect, it } from 'vitest'
import { clientKindLine } from '../src/persistence/session-registry.js'
import { momentText } from '../src/first-moment.js'
import { heardAt } from '../src/heard-at.js'
import { isoMoment } from '../src/packet-limit.js'
import { runReadOf } from '../src/run-read.js'
import { workflowResultLine } from '../src/workflow-result-line.js'

type Reply = Record<string, unknown>

describe('D1888: a moment is written as text, and one no calendar holds as unknown', () => {
  it('for any number', () => {
    // Every bit pattern is a number: a fixed walk over them, NaN among them.
    const view = new DataView(new ArrayBuffer(8))
    let x = 0x9E3779B97F4A7C15n
    for (let i = 0; i < 2000; i++) {
      x = BigInt.asUintN(64, x * 6364136223846793005n + 1442695040888963407n)
      view.setBigUint64(0, x)
      const n = i < 1000 ? view.getFloat64(0) : Number(BigInt.asIntN(64, x)) / 2 ** (i % 30)
      expect(isoMoment(n)).toBe(Math.abs(n) <= 8.64e12 ? new Date(n * 1000).toISOString() : `unknown (no calendar holds ${n} seconds)`)
    }
    expect(isoMoment(1760000000.25)).toBe('2025-10-09T08:53:20.250Z')
    expect(isoMoment(1e18)).toBe('unknown (no calendar holds 1000000000000000000 seconds)')
  })
  it('where a first message, a run\'s read, the line on a workflow\'s result or on a compaction\'s summary says it', () => {
    const words = 'unknown (no calendar holds 1000000000000000000 seconds)'
    expect(momentText(1e18)).toBe(words)
    expect(heardAt(1e18, 1760000000)).toBe(words)
    expect((runReadOf({
      run: 'r', open: { metadata: {}, createdAt: 1e18 }, openSession: 's', chain: ['s'], runFileFound: false, lanes: [], subagents: [], gaps: new Map(),
      closedAt: null, closed: false, launches: 1, notYetKnown: 0, lastHeard: null, unlistedAt: null, archived: [], down: null,
    }).runRead['facts'] as Reply)['opened_at']).toBe(words)
    expect(workflowResultLine({
      journal: 'readable', run: 'r', label: null, openedBeforeClearAt: 1e18, status: null, subagents: [], workers: [], launches: 1, replayed: null, down: null, notYetKnown: 0,
    })).toContain(`, opened at ${words} before this session's /clear`)
    expect(clientKindLine('compaction-summary', 1e18)).toMatch(/^Claude Code's summary at a compaction on an unknown date;/)
    expect(clientKindLine('compaction-summary', 1760000000)).toMatch(/^Claude Code's summary at a compaction on 2025-10-09;/)
  })
})
