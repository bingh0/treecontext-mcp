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
import { transcriptRetryDue, FORK_RETRY_EAGER, FORK_RETRY_EVERY_MS, FORK_RETRY_MAX } from '../src/hooks/fork-event.js'
import { sessionChainWith, registryChainOf } from '../src/persistence/session-registry.js'
import { conversationChainWith, conversationContinuing } from '../src/fork-history-read.js'
import { FORK_LINK_PREFIX, parseForkLink, recordForkLink, walksFork, walkedForksOf, type ForkLink } from '../src/persistence/fork-links.js'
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
    expect(originFromTranscript(p, copy)).toEqual({ origin: 'S1', readable: true, by: 'carried rows' })
  })

  it('reads a row by requestSessionId alone, and passes over lines that are not JSON and rows of another session', () => {
    const p = write([
      'not json',
      JSON.stringify({ type: 'user', sessionId: 'someone-else', session_id: 'S9', timestamp: '2026-11-21T13:00:00.000Z' }),
      JSON.stringify({ type: 'assistant', sessionId: copy, requestSessionId: 'S1', timestamp: '2026-11-21T11:00:00.000Z' }),
      '{"truncated":',
    ].join('\n'))
    expect(originFromTranscript(p, copy)).toEqual({ origin: 'S1', readable: true, by: 'carried rows' })
  })

  it('reads the client\'s provenance row first, the newest row\'s first entry that is not the fork, its via kept; a disagreement with the carried rows is kept beside it', () => {
    const p = write([
      { type: 'derived-from', v: 1, sessionId: copy, sessions: [{ type: 'claude_code_session', id: 'S0', via: 'fork' }] },
      { type: 'user', sessionId: copy, session_id: 'S9', timestamp: '2026-11-21T10:00:00.000Z' },
      { type: 'derived-from', v: 1, sessionId: copy, sessions: [{ type: 'other', id: 'X' }, { type: 'claude_code_session', id: copy }, { type: 'claude_code_session', id: 'S1', via: 'branch' }, { type: 'claude_code_session', id: 'S2', via: 'fork' }] },
    ])
    expect(originFromTranscript(p, copy)).toEqual({ origin: 'S1', readable: true, by: 'derived-from', via: 'branch', carriedNamed: 'S9' })
  })

  it('passes over a provenance row of another version, shape or session, and falls back to the carried rows', () => {
    const p = write([
      { type: 'derived-from', v: 2, sessionId: copy, sessions: [{ type: 'claude_code_session', id: 'S7' }] },
      { type: 'derived-from', v: 1, sessionId: copy, sessions: 'S7' },
      { type: 'derived-from', v: 1, sessionId: 'someone-else', sessions: [{ type: 'claude_code_session', id: 'S7' }] },
      { type: 'derived-from', v: 1, sessionId: copy, sessions: [{ type: 'claude_code_session', id: 'S8', via: 'Not A Word!' }] },
      { type: 'user', sessionId: copy, session_id: 'S1', timestamp: '2026-11-21T10:00:00.000Z' },
    ])
    // D906: the last row's via is no fork's word, so it names no origin
    // (it was taken, its via dropped, before D906): the carried rows decide
    expect(originFromTranscript(p, copy)).toEqual({ origin: 'S1', readable: true, by: 'carried rows' })
  })

  it('names none where no row is carried, and says when the file cannot be read', () => {
    expect(originFromTranscript(write([{ type: 'user', sessionId: copy, session_id: copy }]), copy)).toEqual({ origin: null, readable: true })
    expect(originFromTranscript(join(dir(), 'missing.jsonl'), copy)).toEqual({ origin: null, readable: false })
    expect(originFromTranscript(undefined, copy)).toEqual({ origin: null, readable: false })
  })
})

describe('the history read crosses a branch, never a copy; every action\'s chain is the /clear line alone (D886, D887, D891, D904)', () => {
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
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE store_config (key TEXT PRIMARY KEY, value TEXT)')
    for (const k of ['session_chain:S1', `${FORK_LINK_PREFIX}S2`, 'session_chain:S3']) db.prepare('INSERT INTO store_config VALUES (?, ?)').run(k, lookup(k)!)
    expect(registryChainOf(db as never, 'S3')).toEqual(['S3', 'S2'])
    db.close()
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
    recordForkLink(db as never, 'S2', JSON.parse(link({ origin: 'S1', kind: 'branch' })) as ForkLink)
    recordForkLink(db as never, 'S9', JSON.parse(link({ origin: 'S1', kind: 'copy' })) as ForkLink)
    expect(conversationContinuing(db as never, 'S0')).toEqual(['S0', 'S1', 'S2'])
    expect(sessionsContinuing(db as never, 'S0')).toEqual(['S0', 'S1'])
    expect(walkedForksOf(db as never, 'S1')).toEqual(['S2'])
    db.close()
  })
})

describe('the transcript retry is bounded (round two, the pre-step\'s cost)', () => {
  it('reads again at the first events, then at most once a minute, and never past the bound', () => {
    const m = (reads: number, last: number): Parameters<typeof transcriptRetryDue>[0] => ({ kind: 'unknown', reads, first: 0, last })
    for (let n = 0; n < FORK_RETRY_EAGER; n++) expect(transcriptRetryDue(m(n, 1_000), 1_000)).toBe(true)
    expect(transcriptRetryDue(m(FORK_RETRY_EAGER, 1_000), 1_000 + FORK_RETRY_EVERY_MS - 1)).toBe(false)
    expect(transcriptRetryDue(m(FORK_RETRY_EAGER, 1_000), 1_000 + FORK_RETRY_EVERY_MS)).toBe(true)
    expect(transcriptRetryDue(m(FORK_RETRY_MAX, 0), 1e12)).toBe(false)
  })
})
