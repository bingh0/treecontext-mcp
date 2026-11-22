/**
 * The dispatcher's cheap look before a fork's pre-step (hooks/fork-quick.ts,
 * #65): it says "none" only where the full pre-step would return without
 * opening the store, and it names the same markers the pre-step keeps.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { forkCheckNeeded, forkPendingPath as quickPending, QUICK_TICKET_ENV } from '../src/hooks/fork-quick.js'
import { forkPendingPath, markForkPending } from '../src/hooks/fork-event.js'
import { TICKET_ENV } from '../src/ticket.js'
import { resolveDbPath } from '../src/hooks/shared.js'
import { writeSessionBeacon } from '../src/session-beacon.js'

const roots: string[] = []
afterEach(() => { vi.unstubAllEnvs(); for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }) })

function home(): { root: string; path: string } {
  const root = mkdtempSync(join(tmpdir(), 'fork-quick-'))
  roots.push(root)
  vi.stubEnv('HOME', root)
  vi.stubEnv('USERPROFILE', root)
  vi.stubEnv(TICKET_ENV, undefined as unknown as string)
  delete process.env[TICKET_ENV]
  const path = resolveDbPath(root)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, '')
  return { root, path }
}

describe('the cheap look before the fork pre-step', () => {
  it('reads the ticket under the ticket door\'s own name, and the pending marker the pre-step writes', () => {
    expect(QUICK_TICKET_ENV).toBe(TICKET_ENV)
    expect(quickPending('/s/treecontext.db', 'a b')).toBe(forkPendingPath('/s/treecontext.db', 'a b'))
  })

  it('the ordinary event of a session its start named: no fork handling', () => {
    const { root, path } = home()
    writeSessionBeacon(path, process.ppid, 'S1', root, { rewrite: true })
    expect(forkCheckNeeded({ hook_event_name: 'PostToolUse', session_id: 'S1', cwd: root, agent_id: 'A' })).toBe(false)
  })

  it('an event naming a subagent in a session no marker names, a fork marker, or a ticket: the pre-step decides', () => {
    const { root, path } = home()
    expect(forkCheckNeeded({ hook_event_name: 'PostToolUse', session_id: 'S1', cwd: root })).toBe(false)
    expect(forkCheckNeeded({ hook_event_name: 'PostToolUse', session_id: 'S1', cwd: root, agent_id: 'A' })).toBe(true)
    expect(forkCheckNeeded({ hook_event_name: 'Stop', session_id: 'S1', cwd: root, background_tasks: [{ id: 't' }] })).toBe(true)
    markForkPending(path, 'S2')
    writeSessionBeacon(path, process.ppid, 'S2', root, { rewrite: true })
    expect(forkCheckNeeded({ hook_event_name: 'Stop', session_id: 'S2', cwd: root })).toBe(true)
    vi.stubEnv(TICKET_ENV, 'ticket')
    expect(forkCheckNeeded({ hook_event_name: 'Stop', session_id: 'S3', cwd: root })).toBe(true)
  })
})
