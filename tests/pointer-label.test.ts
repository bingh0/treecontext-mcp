/**
 * D1788, D1789: a resume pointer is named by the kind its writer gave it, in
 * status, in status's block of other lanes and in the opening line of the
 * packet after a /clear. The label only: the seat, the handoff's default form
 * and the packet's choice of chapter read the two kinds of D158 as before.
 * Status is read through the real server's tool over an in-memory transport;
 * the self registrations are seeded by the registry's own writer.
 */
import { describe, expect, it, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client } from '@modelcontextprotocol/client'
import { InMemoryTransport } from '@modelcontextprotocol/server'
import { FlatStore } from '../src/flat-store.js'
import { openNodeSqlite } from '../src/persistence/node-sqlite.js'
import { registerSelf, type GitSelf } from '../src/persistence/session-registry.js'
import { createServer } from '../src/server/server.js'
import { buildClearPacket } from '../src/checkpoints.js'
import { pointerLabel } from '../src/references.js'
import { SKILL_REFERENCE_BODY } from '../src/server/instructions.js'
import { INSTRUCTIONS_CONTENT } from '../src/server/installer.js'
import { parseToolResult } from './helpers/mcp-result.js'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tc-label-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const MAIN: GitSelf = { worktree: null, branch: 'main', cwd: '/repo', toplevel: '/repo', commonDir: '/repo/.git' }
const WT: GitSelf = { worktree: 'feature-login', branch: 'login-form', cwd: '/feature-login', toplevel: '/feature-login', commonDir: '/repo/.git' }

describe('pointerLabel (D1788, D1789)', () => {
  it('names a bookmark, a chapter, and any other kind in the writer\'s own word', () => {
    expect(pointerLabel({ kind: 'bookmark' })).toBe('bookmark')
    for (const meta of [{}, { kind: 'chapter' }, { kind: null }, { kind: '' }, { kind: 7 }, { kind: ['decision'] }, null, undefined]) {
      expect(pointerLabel(meta), JSON.stringify(meta)).toBe('chapter summary')
    }
    expect(pointerLabel({ kind: 'decision' })).toBe('resume pointer (decision)')
    expect(pointerLabel({ kind: 'plan' })).toBe('resume pointer (plan)')
  })

  it('removes control, format and line characters, then cuts the word at 32 code points', () => {
    expect(pointerLabel({ kind: 'user\n\u0000\u001b\u009b\u2028\u2029\u202e-constraint\r\t' })).toBe('resume pointer (user-constraint)')
    expect(pointerLabel({ kind: '\n\u0007' })).toBe('chapter summary')
    expect(pointerLabel({ kind: 'chap\nter' })).toBe('chapter summary')
    // Blanks only are no kind, and blanks at the ends are no part of the word.
    expect(pointerLabel({ kind: '   ' })).toBe('chapter summary')
    expect(pointerLabel({ kind: ' chapter ' })).toBe('chapter summary')
    expect(pointerLabel({ kind: '  decision ' })).toBe('resume pointer (decision)')
    expect(pointerLabel({ kind: 'k'.repeat(32) })).toBe(`resume pointer (${'k'.repeat(32)})`)
    expect(pointerLabel({ kind: 'k'.repeat(33) })).toBe(`resume pointer (${'k'.repeat(32)})`)
    // Removed first, then cut: the removed characters take none of the 32.
    expect(pointerLabel({ kind: `\n\n${'k'.repeat(32)}z` })).toBe(`resume pointer (${'k'.repeat(32)})`)
    // A code point of two units is one of the 32 and is never halved.
    expect(pointerLabel({ kind: `${'k'.repeat(31)}\u{1F600}z` })).toBe(`resume pointer (${'k'.repeat(31)}\u{1F600})`)
  })
})

describe('the readers of the label (D1788)', () => {
  it('status names each pointer and each other lane\'s newest by it; the packet\'s opening line is one line under it', async () => {
    const path = join(dir, 'label.db')
    const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), retentionInterval: 1_000_000 })
    const raw = new DatabaseSync(path)
    try {
      registerSelf(raw, 'wt', WT, 100)
      registerSelf(raw, 'm', MAIN, 100)
      const now = Date.now() / 1000
      const put = async (content: string, session: string, meta: Record<string, unknown>, at: number): Promise<string> =>
        (await store.insert(content, { metadata: { next_session: true, _cc_session_id: session, ...meta }, createdAt: at })).nodeId
      const chapter = await put('plan: main\'s chapter', 'm', { kind: 'chapter' }, now - 300)
      const ruling = await put('ruling: keep the header row', 'm', { kind: 'dec\nision' }, now - 200)
      await put('plan: the worktree\'s older chapter', 'wt', {}, now - 400)
      await put('constraint: no new dependency', 'wt', { kind: 'user-constraint' }, now - 100)

      const server = createServer(store, { ccSessionId: 'm' })
      const [ct, st] = InMemoryTransport.createLinkedPair()
      const client = new Client({ name: 'label', version: '0' })
      await server.connect(st)
      await client.connect(ct)
      try {
        const status = parseToolResult(await client.callTool({ name: 'treecontext_status', arguments: {} }))
        expect((status['resume_pointers'] as Array<{ node_id: string; kind: string }>).map((p) => [p.node_id, p.kind]))
          .toEqual([[ruling, 'resume pointer (decision)'], [chapter, 'chapter summary']])
        expect((status['scope'] as { lanes: Array<{ lane: string; kind: string }> }).lanes.map((l) => [l.lane, l.kind]))
          .toEqual([['worktree:feature-login', 'resume pointer (user-constraint)']])
      } finally {
        await client.close()
        await server.close()
      }

      // A bookmark and a developer's turn, both older than the decision: the packet counts from the decision.
      await put('where I am', 'm', { kind: 'bookmark', next_session: undefined }, now - 260)
      await store.insert('and the footer?', { metadata: { source: 'auto-capture', role: 'user', session_id: 'm' }, createdAt: now - 230 })

      // Selection keeps the two-valued term: the packet's chapter is the
      // newest pointer that is not a bookmark, whatever it is labelled.
      const { text } = buildClearPacket(raw, ['m'], now, '2026-12-24')
      expect(text.split('\n')[0]).toBe(`Resume pointer (decision), 3 minutes old (id ${ruling}): ruling: keep the header row`)
      // The README and the skill say the older chapter summary is then in no line of it (u38).
      expect(text).not.toContain('plan: main\'s chapter')
      expect(text).not.toContain(chapter)
      const said = 'chapter summary is then not in the packet'
      expect(readFileSync(join(import.meta.dirname, '..', 'README.md'), 'utf8').replace(/\s+/g, ' ')).toContain(said)
      const skill = SKILL_REFERENCE_BODY.replace(/\s+/g, ' ')
      expect(skill).toContain(said)
      // The skill gives the packet's order as the packet has it: the runs still open ahead of the developer's turns.
      const withRuns = buildClearPacket(raw, ['m'], now, '2026-12-24', [], { compose: () => ['THE RUNS'], briefs: { full: 0, one: 0 } }).text
      const runsFirst = (text: string, runs: string, turns: string): boolean => {
        expect(text).toContain(runs)
        expect(text).toContain(turns)
        return text.indexOf(runs) < text.indexOf(turns)
      }
      expect(runsFirst(withRuns, 'THE RUNS', 'No developer turn has arrived')).toBe(true)
      const packet = skill.slice(skill.indexOf('## After a /clear'), skill.indexOf('## Handoff to a teammate'))
      expect(runsFirst(packet, 'the workflow runs still open', 'the newest developer turns')).toBe(true)
      expect(text).toContain('Bookmark, 4 minutes old')
      expect(text).toContain('No developer turn has arrived since the chapter summary')
      expect(packet).toContain('the newest developer turns since the newer of that pointer and the bookmark')
    } finally {
      raw.close()
      await store.close()
    }
  })
})

describe('the reference skill on a restart (D1776)', () => {
  it('names the session\'s own newest pointer before the lane\'s', () => {
    expect(SKILL_REFERENCE_BODY.replace(/\s+/g, ' ')).toContain("after a restart your own session's newest live pointer that is not a bookmark, else your lane's, is in the orientation search's results when it shares a word with that search, not promised first.")
  })
})

describe('the agent is asked for a kind of its own (D1788)', () => {
  it('the reference skill and the block install writes say it in the same words', () => {
    for (const text of [SKILL_REFERENCE_BODY, INSTRUCTIONS_CONTENT]) {
      expect(text.replace(/\s+/g, ' ')).toContain('give a ruling or a constraint its own `kind`, such as "decision".')
    }
  })
})
