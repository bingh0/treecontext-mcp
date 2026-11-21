/**
 * The fork link's pieces (src/forks.ts, src/persistence/fork-links.ts):
 * the transcript read and the chain walk. The behaviour through the hooks
 * is features/journal-forks.feature's.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { originFromTranscript } from '../src/forks.js'
import { conversationChainWith, sessionChainWith } from '../src/persistence/session-registry.js'
import { FORK_LINK_PREFIX, parseForkLink, walksFork, walkedForksOf, type ForkLink } from '../src/persistence/fork-links.js'
import { sessionsContinuing } from '../src/subagent-endings.js'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
const dir = (): string => { const d = mkdtempSync(join(tmpdir(), 'tc-forks-')); dirs.push(d); return d }

describe('a copy\'s transcript (D887)', () => {
  const copy = 'c0c0c0c0-0000-4000-8000-000000000002'
  const write = (rows: unknown[] | string): string => {
    const p = join(dir(), `${copy}.jsonl`)
    writeFileSync(p, typeof rows === 'string' ? rows : rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
    return p
  }

  it('names the session of its newest carried row, by its timestamp', () => {
    const p = write([
      { type: 'attachment', sessionId: copy },
      { type: 'user', sessionId: copy, session_id: 'S0', timestamp: '2026-11-21T10:00:00.000Z' },
      { type: 'assistant', sessionId: copy, session_id: 'S1', requestSessionId: 'S1', timestamp: '2026-11-21T11:00:00.000Z' },
      { type: 'assistant', sessionId: copy, session_id: copy, timestamp: '2026-11-21T12:00:00.000Z' },
    ])
    expect(originFromTranscript(p, copy)).toEqual({ origin: 'S1', readable: true })
  })

  it('reads a row by requestSessionId alone, and passes over lines that are not JSON and rows of another session', () => {
    const p = write([
      'not json',
      JSON.stringify({ type: 'user', sessionId: 'someone-else', session_id: 'S9', timestamp: '2026-11-21T13:00:00.000Z' }),
      JSON.stringify({ type: 'assistant', sessionId: copy, requestSessionId: 'S1', timestamp: '2026-11-21T11:00:00.000Z' }),
      '{"truncated":',
    ].join('\n'))
    expect(originFromTranscript(p, copy)).toEqual({ origin: 'S1', readable: true })
  })

  it('names none where no row is carried, and says when the file cannot be read', () => {
    expect(originFromTranscript(write([{ type: 'user', sessionId: copy, session_id: copy }]), copy)).toEqual({ origin: null, readable: true })
    expect(originFromTranscript(join(dir(), 'missing.jsonl'), copy)).toEqual({ origin: null, readable: false })
    expect(originFromTranscript(undefined, copy)).toEqual({ origin: null, readable: false })
  })
})

describe('the chain walks a branch, never a copy (D886, D887, D891)', () => {
  const link = (l: Partial<ForkLink> & Pick<ForkLink, 'origin' | 'kind'>): string => JSON.stringify({ sign: 's', at: 1, start: 'seen', ...l })
  const store = (rows: Record<string, string>): (k: string) => string | undefined => (k) => rows[k]

  it('a /clear in a branch reaches the original and its /clear line; the /clear chain alone stops at the branch', () => {
    const lookup = store({
      'session_chain:S1': JSON.stringify('S0'),
      [`${FORK_LINK_PREFIX}S2`]: link({ origin: 'S1', kind: 'branch' }),
      'session_chain:S3': JSON.stringify('S2'),
    })
    expect(conversationChainWith(lookup, 'S3')).toEqual(['S3', 'S2', 'S1', 'S0'])
    expect(sessionChainWith(lookup, 'S3')).toEqual(['S3', 'S2'])
  })

  it('a copy, an unknown fork and a fork linked by a list alone are not walked; one that followed work is', () => {
    expect(conversationChainWith(store({ [`${FORK_LINK_PREFIX}S2`]: link({ origin: 'S1', kind: 'copy' }) }), 'S2')).toEqual(['S2'])
    expect(conversationChainWith(store({ [`${FORK_LINK_PREFIX}S2`]: link({ origin: null, kind: 'unknown' }) }), 'S2')).toEqual(['S2'])
    expect(conversationChainWith(store({ [`${FORK_LINK_PREFIX}S2`]: link({ origin: 'S1', kind: 'event' }) }), 'S2')).toEqual(['S2'])
    expect(conversationChainWith(store({ [`${FORK_LINK_PREFIX}S2`]: link({ origin: 'S1', kind: 'event', followed: true }) }), 'S2')).toEqual(['S2', 'S1'])
  })

  it('a link that is not one is read as none, and a session is never its own origin', () => {
    expect(parseForkLink('{"kind":"sideways","origin":"S1"}')).toBeNull()
    expect(parseForkLink('not json')).toBeNull()
    expect(walksFork(parseForkLink(link({ origin: 'S1', kind: 'branch' })))).toBe(true)
    expect(conversationChainWith(store({ [`${FORK_LINK_PREFIX}S2`]: link({ origin: 'S2', kind: 'branch' }) }), 'S2')).toEqual(['S2'])
  })

  it('the reverse walk finds the branch that continues a session', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE store_config (key TEXT PRIMARY KEY, value TEXT)')
    db.prepare('INSERT INTO store_config VALUES (?, ?)').run('session_chain:S1', JSON.stringify('S0'))
    db.prepare('INSERT INTO store_config VALUES (?, ?)').run(`${FORK_LINK_PREFIX}S2`, link({ origin: 'S1', kind: 'branch' }))
    db.prepare('INSERT INTO store_config VALUES (?, ?)').run(`${FORK_LINK_PREFIX}S9`, link({ origin: 'S1', kind: 'copy' }))
    expect(sessionsContinuing(db as never, 'S0')).toEqual(['S0', 'S1', 'S2'])
    expect(walkedForksOf(db as never, 'S1')).toEqual(['S2'])
    db.close()
  })
})
