/**
 * Migration 054 (D1618, amending D263): every row a store holds that the
 * client wrote by itself is fenced, with no guessing which side call it
 * was. 029's predicate runs again without its handoff-lane exception (the
 * untyped, unregistered subagent reports D263's fail-open let through, and
 * the side calls a beta.1 handoff file carried in), then every
 * `internal-summary` row becomes `client-side-call`. Only the kind (and, off
 * a handoff lane, 029's writer) changes; content bytes never. Each row is
 * seeded in the shape an earlier treecontext left it, the store is rewound
 * to schema 53 and opened by this build, and every row is read straight
 * from SQLite. Temp stores only.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { rmTree } from '../helpers/fs.js'
import { openNodeSqlite, pragmaValue, setPragma } from '../../src/persistence/node-sqlite.js'
import { FlatStore } from '../../src/flat-store.js'
import { maxSupportedVersion } from '../../src/persistence/migrations/index.js'
import { SCHEMA_HEAD } from '../../src/persistence/schema-head.js'
import { handoffMetadata, SUBAGENT_SUMMARY_KIND } from '../../src/handoff.js'
import { CLIENT_SIDE_CALL_KIND, CLIENT_WRITER, INTERNAL_SUMMARY_KIND, registerSubagent } from '../../src/persistence/session-registry.js'

type Raw = { node_id: string; metadata_json: string | null; content: Buffer | string | null; source_label: string | null; session_key: string | null }

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmTree(d) })

describe('migration 054 (D1618)', () => {
  it('054 is this build\'s head, and the hooks\' head says the same', () => {
    expect(maxSupportedVersion).toBe(54)
    expect(SCHEMA_HEAD).toBe(54)
  })

  it('fences the untyped unregistered reports (handoff lanes too) and every internal summary; nothing else changes, content bytes never', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tc-m054-'))
    dirs.push(dir)
    const path = join(dir, 's.db')
    const open = (): Promise<FlatStore> => FlatStore.open({ database: openNodeSqlite(new DatabaseSync(path)), ownsDatabase: true, retentionInterval: 1_000_000 })
    const store = await open()
    const S = 'cc-sess'
    const hook = (writer: string, agentId: string, kind = SUBAGENT_SUMMARY_KIND): Record<string, unknown> => ({
      source: 'auto-capture', role: 'assistant', session_id: S, priority: 1, kind,
      _writer: writer, _writer_agent_id: agentId, _writer_src: 'hook',
    })
    const ids: Record<string, string> = {}
    const put = async (name: string, text: string, metadata: Record<string, unknown>): Promise<void> => {
      ids[name] = (await store.insert(text, { metadata })).nodeId
    }
    // D263's fail-open: an untyped stop whose registry the hook could not
    // read, kept as a subagent's summary under its agent id.
    await put('failOpen', 'go ahead with round 8', hook('a-sugg', 'a-sugg'))
    // The same shape, escaped writer (an agent id the drain wrote as `agent:<id>`).
    await put('failOpenEscaped', 'a side answer: Four.', hook('agent:a-btw', 'a-btw'))
    // Kept: a typed subagent's report, an untyped one whose start registered,
    // a caller's own note marked subagent-summary, an ordinary note.
    await put('typed', 'tester: 12 tests pass, CSRF fails', hook('tester', 'a-tester'))
    await put('registered', 'untyped but registered subagent report', hook('a-reg', 'a-reg'))
    await put('curated', 'a hand-written subagent summary note', { kind: SUBAGENT_SUMMARY_KIND, _cc_session_id: S })
    await put('note', 'decision: the login form posts to /session', { _cc_session_id: S })
    // D263's marking, in the main lane: a compaction summarizer's stop.
    await put('internal', '<analysis> the login form is wired; next: refresh the token', hook(CLIENT_WRITER, 'a-compact', INTERNAL_SUMMARY_KIND))
    // A beta.1 handoff: a typed summary and an untyped one, each in its
    // handoff lane, the writer only under the claims; and a later file's
    // internal summary.
    const source = { file: 'handoffs/beta1.json', sender: 'a@host', importer: S }
    await put('importedTyped', 'imported: tester says 12 pass', handoffMetadata(hook('tester', 'b-tester'), source, 1))
    await put('importedUntyped', 'imported: a prompt suggestion, run the tests', handoffMetadata(hook('b-sugg', 'b-sugg'), source, 1))
    await put('importedInternal', 'imported: a compaction summary of theirs', handoffMetadata(hook(CLIENT_WRITER, 'b-compact', INTERNAL_SUMMARY_KIND), source, 1))
    await store.close()

    const reg = new DatabaseSync(path)
    registerSubagent(openNodeSqlite(reg), S, 'a-reg', null, { worktree: null, branch: null, cwd: dir, toplevel: null, commonDir: null }, 1)
    setPragma(reg, 'user_version = 53')
    const read = (db: DatabaseSync): Record<string, Raw> => Object.fromEntries(Object.entries(ids).map(([k, id]) => [k,
      db.prepare('SELECT node_id, metadata_json, content, source_label, session_key FROM nodes WHERE node_id = ?').get(id) as Raw]))
    const before = read(reg)
    reg.close()
    // The seeds are the shapes they claim to be.
    for (const k of ['importedTyped', 'importedUntyped', 'importedInternal']) {
      expect(before[k]!.session_key, k).toMatch(/^handoff:/)
      expect((JSON.parse(before[k]!.metadata_json!) as Record<string, unknown>)['_writer'], k).toBeUndefined()
    }

    await (await open()).close()
    expect(existsSync(`${path}.pre-migration-v53.bak`), 'taken behind the copy every migration is').toBe(true)
    const db = new DatabaseSync(path, { readOnly: true })
    expect(pragmaValue(db, 'user_version')).toBe(54)
    const after = read(db)
    db.close()

    const meta = (r: Raw): Record<string, unknown> => JSON.parse(r.metadata_json!) as Record<string, unknown>
    // Pass 1, off a handoff lane: the kind, and 029's writer.
    for (const k of ['failOpen', 'failOpenEscaped']) {
      expect(meta(after[k]!), k).toEqual({ ...meta(before[k]!), kind: CLIENT_SIDE_CALL_KIND, _writer: CLIENT_WRITER })
    }
    // Pass 1 on a handoff lane: the kind alone; the writer stays the claim.
    expect(meta(after['importedUntyped']!)).toEqual({ ...meta(before['importedUntyped']!), kind: CLIENT_SIDE_CALL_KIND })
    // Pass 2: every internal summary, in any lane, the kind alone.
    for (const k of ['internal', 'importedInternal']) {
      expect(meta(after[k]!), k).toEqual({ ...meta(before[k]!), kind: CLIENT_SIDE_CALL_KIND })
    }
    // Content bytes identical, every row.
    for (const k of Object.keys(ids)) {
      expect(Buffer.from(after[k]!.content as Buffer).equals(Buffer.from(before[k]!.content as Buffer)), k).toBe(true)
    }
    // Every other row: byte for byte as it was.
    for (const k of ['typed', 'registered', 'curated', 'note', 'importedTyped']) {
      expect(after[k], k).toEqual(before[k])
    }

    // And the fence holds them back from a search that does not name the kind.
    const s = await open()
    try {
      const hits = await s.query('round tests summary compaction login', { topK: 50 })
      const got = new Set(hits.map((h) => h.nodeId))
      for (const k of ['failOpen', 'internal', 'importedUntyped', 'importedInternal']) expect(got.has(ids[k]!), k).toBe(false)
      const named = await s.query('round tests summary compaction login', { topK: 50, metadataFilter: { kind: CLIENT_SIDE_CALL_KIND } })
      expect(new Set(named.map((h) => h.nodeId))).toEqual(new Set([ids['failOpen'], ids['internal'], ids['importedUntyped'], ids['importedInternal']]))
    } finally { await s.close() }
  })
})
