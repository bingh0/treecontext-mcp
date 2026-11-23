/**
 * The marker an earlier beta.5 build kept beside the store for a fork's move
 * (finding 41 retired it) is removed by the sweep that already reads the
 * sessions directory; a file of any other kind is left alone.
 */
import { afterEach, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sessionsDir, sweepSessionNamespaceAnnotations } from '../src/session-beacon.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

it('the sweep removes a leftover fork-moved-from file and no other file of the sessions directory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tc-fmf-'))
  dirs.push(dir)
  const db = join(dir, 'treecontext.db')
  mkdirSync(sessionsDir(db), { recursive: true })
  for (const f of ['fork-moved-from-S2', 'fork-pending-S2', 'pid-123.json', 'worker-linked-W1']) writeFileSync(join(sessionsDir(db), f), '{}')
  sweepSessionNamespaceAnnotations(db, 3600)
  expect(readdirSync(sessionsDir(db)).sort()).toEqual(['fork-pending-S2', 'pid-123.json', 'worker-linked-W1'])
})
