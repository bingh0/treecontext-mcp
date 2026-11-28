/**
 * A placement at the packet that cannot be made leaves the lanes as they were
 * and says so in the debug log, as the placement at a stop does (D1370,
 * review6-place): it never throws and never goes silent.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { enableDebug } from '../src/debug.js'
import { placeAtPacket } from '../src/workflow-runs.js'

afterEach(() => { vi.restoreAllMocks() })

describe('placeAtPacket', () => {
  it('writes a debug line when the placement fails, and places nothing', () => {
    const lines: string[] = []
    vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: unknown) => { lines.push(String(chunk)); return true }) as never)
    enableDebug({ stderrOnly: true })
    // A registry that has the placement column and fails on the first read of its lanes.
    const db = {
      prepare: (sql: string) => {
        if (/PRAGMA/i.test(sql)) return { all: () => [{ name: 'workflow_wait' }, { name: 'workflow_run' }, { name: 'ended' }], get: () => undefined, run: () => ({ changes: 0 }) }
        throw new Error('the registry cannot be read')
      },
    }
    expect(placeAtPacket(db as never, 's1', 1_790_000_000)).toBe(0)
    expect(lines.join('')).toMatch(/\[workflow-runs\] placement at the packet FAILED.*the registry cannot be read/)
  })
})
