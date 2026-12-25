/**
 * Forks (features/journal-forks.feature; D860, D862, D885 to D895): a session
 * the client starts with the source `fork`, linked by evidence and never by
 * a guess. The edge and its storage are persistence/fork-links.ts; this
 * module reads the signs and says what a fork is told.
 *
 *  - at a fork's start (linkForkAtStart): a BRANCH by the prompt id its start
 *    shares with the end of another session given the reason `resume`
 *    (D885), the same client process corroborating where it can be told; else
 *    a COPY by its transcript naming the session it was copied from (D887,
 *    read structurally, bounded and tolerant); else a fork whose origin is not
 *    known (D868). Never by the folder, the time, the newest session or the
 *    process marker alone;
 *  - at a later event of a fork whose origin is not known, or of a session
 *    whose start the journal never saw (linkForkAtEvent): the transcript
 *    again (a copy's, D887), else the first event that names a subagent or a
 *    task of another session (D888). A task a list of background tasks names
 *    is evidence of the origin only; a subagent's event or a workflow's
 *    notification names work to follow. A session holding a worker's ticket
 *    is never a fork.
 */
import { dirname } from 'node:path'
import { readClientFile } from './subagent-endings.js'
import { FORK_LINK_PREFIX, forkLinkOf, forksOfPrompt, deleteForkPrompt, type ForkLink } from './persistence/fork-links.js'
import { recordForkLinkMoving } from './fork-move.js'
import { printedId, printedName, PRINTED_NAME_CHARS } from './packet-limit.js'
import { hasRegistry, registryChainOf, registryHasColumn, type RegistryHandle } from './persistence/session-registry.js'

export { FORK_LINK_PREFIX, forkLinkOf, type ForkLink }

/** The held kind of the client's session end event (held-events.ts). */
const SESSION_END = 'session-end'
/** The session end's reason at a /branch: the original is left as a /resume leaves it. */
export const BRANCH_END_REASON = 'resume'

/** A fork's transcript is read from its head, at most this much (the rows
 *  it carried come first; a long conversation's fork is cut, never read
 *  whole). */
export const FORK_TRANSCRIPT_MAX_BYTES = 4 * 1024 * 1024
/** And from its tail, at most this much, where the head did not hold the
 *  whole file (N-B): the two windows are all of it that is ever read. */
export const FORK_TRANSCRIPT_TAIL_BYTES = 4 * 1024 * 1024

/** The words a fork's kind is read in. */
export const FORK_KIND_WORDS: Readonly<Record<ForkLink['kind'], string>> = {
  branch: 'a branch',
  copy: 'a copy',
  event: 'linked by an event',
  unknown: 'origin not known',
}

/** The session whose end, given the reason "resume", carries `promptId`:
 *  the original of a /branch (D885), the newest such end; null for none. */
export function branchOriginByPrompt(db: RegistryHandle, sessionId: string, promptId: string, at?: number): { session: string; endedAt: number } | null {
  if (promptId === '') return null
  try {
    const rows = db.prepare(
      'SELECT session_id, payload, received_at FROM held_events WHERE kind = ? AND session_id != ? AND instr(payload, ?) > 0 ORDER BY received_at DESC, id DESC LIMIT 8',
    ).all(SESSION_END, sessionId, promptId) as Array<{ session_id: string; payload: string; received_at: number }>
    for (const r of rows) {
      let p: Record<string, unknown>
      try { p = JSON.parse(r.payload) as Record<string, unknown> } catch { continue }
      if (p['prompt_id'] !== promptId || p['reason'] !== BRANCH_END_REASON) continue
      // Argon 9.1: the window is checked on this side too: an end long
      // before the fork's start is another /branch's, never this one's.
      if (at !== undefined && Math.abs(at - r.received_at) > FORK_PROMPT_WINDOW_S) continue
      return { session: r.session_id, endedAt: r.received_at }
    }
  } catch { /* no held events: no sign */ }
  return null
}

/** What a fork's transcript shows of where it came from (D887 as the
 *  round-two ruling reads it). */
export interface TranscriptOrigin {
  /** The session it names as the one the fork came from, or null. */
  origin: string | null
  /** Whether the file could be read at all. */
  readable: boolean
  /** Which hint named it: the client's provenance row, or the carried rows. */
  by?: 'derived-from' | 'carried rows'
  /** The provenance row's own word for how the fork was made (`via`:
   *  "background", "fork", "branch"), quoted as the client's; nothing
   *  depends on it alone. */
  via?: string
  /** Where both hints exist and name different sessions: what the carried
   *  rows named (the provenance row wins). */
  carriedNamed?: string
}

/** The provenance row's version this build reads. */
export const DERIVED_FROM_VERSION = 1
/** D906: the client's words in a provenance entry that name a fork's
 *  origin; every other via (`subprocess`, any unknown) names none. */
export const FORK_VIAS: ReadonlySet<string> = new Set(['branch', 'fork', 'background'])

/**
 * The session a fork's transcript names as the one it came from, read as
 * the journal reads every file of the client's (readClientFile: confined to
 * its own directory, no link followed, a regular file, a bounded head),
 * each line parsed on its own and a line that is not JSON passed over:
 *  1. first, the client's provenance row: a row `{"type":"derived-from",
 *     "v":1,"sessionId":<the fork>,"sessions":[{"type":"claude_code_session",
 *     "id":…,"via":…}]}`; of several such rows the newest (the last in the
 *     file), and in it the first `claude_code_session` entry that is not the
 *     fork itself and whose via is `branch`, `fork` or `background` (D906:
 *     `subprocess` and an unknown via name no origin). A row of another
 *     version or shape is silently unused; a row with its origin's carried
 *     rows before it and another session's after it is inherited, and
 *     passed over (Argon 13, Neon 7); a later row naming no qualifying
 *     entry leaves the earlier one;
 *  2. else the carried rows: rows whose `sessionId` is the fork's and whose
 *     `session_id` or `requestSessionId` names another session, the newest
 *     of them (by its `timestamp`, then its place).
 * Where both name a session and they differ, the provenance row wins and
 * the carried rows' session is kept beside it.
 */
export function originFromTranscript(transcriptPath: unknown, sessionId: string): TranscriptOrigin {
  if (typeof transcriptPath !== 'string' || transcriptPath === '') return { origin: null, readable: false }
  const root = dirname(transcriptPath)
  const head = readClientFile(transcriptPath, FORK_TRANSCRIPT_MAX_BYTES, root, 'head')
  if (head === null) return { origin: null, readable: false }
  // N-B: a long fork's own provenance row can lie past the head (its
  // carried rows come first): the tail is read too, the rows of both
  // windows taken in file order, so the newest row of the fork's own wins.
  const tail = Buffer.byteLength(head) >= FORK_TRANSCRIPT_MAX_BYTES ? readClientFile(transcriptPath, FORK_TRANSCRIPT_TAIL_BYTES, root, 'tail') : null
  const text = tail !== null ? `${head}\n${tail}` : head
  let best: { origin: string; at: number; place: number } | null = null
  let provenance: { origin: string; via: string | null; place: number } | null = null
  /** Argon 13: the place of the last carried row naming another session
   *  than the provenance row does, to tell an inherited row. */
  const carriedPlaces: Array<{ origin: string; place: number }> = []
  const okId = (v: unknown): v is string => typeof v === 'string' && v !== '' && v !== sessionId && v.length <= 128
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim()
    if (line === '' || line[0] !== '{') continue
    let row: unknown
    try { row = JSON.parse(line) } catch { continue }
    if (row === null || typeof row !== 'object' || Array.isArray(row)) continue
    const r = row as Record<string, unknown>
    if (r['sessionId'] !== sessionId) continue
    if (r['type'] === 'derived-from') {
      if (r['v'] !== DERIVED_FROM_VERSION || !Array.isArray(r['sessions'])) continue
      // D906: only an entry whose via is a fork's word names an origin; a
      // "subprocess" entry (a session started from another session's
      // shell) and any via this build does not know never do. The newest
      // such row decides: one with no qualifying entry names none.
      const entry = (r['sessions'] as unknown[]).find((e): e is Record<string, unknown> => e !== null && typeof e === 'object' && !Array.isArray(e)
        && (e as Record<string, unknown>)['type'] === 'claude_code_session' && okId((e as Record<string, unknown>)['id'])
        && typeof (e as Record<string, unknown>)['via'] === 'string' && FORK_VIAS.has((e as Record<string, unknown>)['via'] as string))
      // Neon 7: a later row with no qualifying entry (a "subprocess" one)
      // leaves the earlier provenance as it was.
      if (entry !== undefined) provenance = { origin: String(entry['id']), via: String(entry['via']), place: i }
      continue
    }
    const named = [r['session_id'], r['requestSessionId']].find(okId)
    if (named === undefined) continue
    const ts = typeof r['timestamp'] === 'string' ? Date.parse(r['timestamp']) : NaN
    const at = Number.isFinite(ts) ? ts : -Infinity
    if (best === null || at > best.at || (at === best.at && i > best.place)) best = { origin: named, at, place: i }
    carriedPlaces.push({ origin: named, place: i })
  }
  // Argon 13, D906: a provenance row older than a carried row naming
  // another session is the original's own, inherited (a copy of a branch
  // whose own row is not written yet): the carried rows decide.
  // Neon 7: only a row with the origin's carried rows before it and another
  // session's after it is inherited; a fork's own row at the head of its
  // transcript (Claude Code writes it there) stands before any carried row.
  if (provenance !== null
    && carriedPlaces.some((c) => c.place < provenance!.place && c.origin === provenance!.origin)
    && carriedPlaces.some((c) => c.place > provenance!.place && c.origin !== provenance!.origin)) provenance = null
  if (provenance !== null) {
    return {
      origin: provenance.origin, readable: true, by: 'derived-from',
      ...(provenance.via !== null ? { via: provenance.via } : {}),
      ...(best !== null && best.origin !== provenance.origin ? { carriedNamed: best.origin } : {}),
    }
  }
  return best !== null ? { origin: best.origin, readable: true, by: 'carried rows' } : { origin: null, readable: true }
}

/** The sign a transcript's hint is recorded with, in the journal's words. */
export function transcriptSign(t: TranscriptOrigin, at?: string): string {
  const where = at !== undefined ? `, read at its event ${at}` : ''
  const by = t.by === 'derived-from'
    ? `its transcript's provenance row names the session ${t.origin}${t.via !== undefined ? ` (the client's word: via "${t.via}")` : ''}`
    : `its transcript names the session ${t.origin} in the rows it carried`
  const differ = t.carriedNamed !== undefined ? `; the rows it carried name ${t.carriedNamed} instead, and the provenance row is taken` : ''
  return `${by}${where}${differ}`
}

/** Whether a session is a worker's (its registration, or a worker linked to
 *  its client session): never a fork (D888). */
export function isWorkerSession(db: RegistryHandle, sessionId: string): boolean {
  try {
    if (registryHasColumn(db, 'kind') && db.prepare("SELECT 1 FROM session_registry WHERE session_id = ? AND kind = 'worker' LIMIT 1").get(sessionId) !== undefined) return true
    if (registryHasColumn(db, 'client_sessions') && db.prepare("SELECT 1 FROM session_registry WHERE client_sessions IS NOT NULL AND instr(client_sessions, ?) > 0 LIMIT 1").get(JSON.stringify(sessionId)) !== undefined) return true
  } catch { /* not a worker's, as far as the store says */ }
  return false
}

/** The client process a session's start recorded, or null. */
function recordedPidOf(db: RegistryHandle, sessionId: string): number | null {
  if (!hasRegistry(db) || !registryHasColumn(db, 'pid')) return null
  try {
    const r = db.prepare("SELECT pid FROM session_registry WHERE session_id = ? AND agent_id = ''").get(sessionId) as { pid: number | null } | undefined
    return r?.pid ?? null
  } catch { return null }
}

/**
 * A fork's start (source `fork`): the link its start shows, recorded. The
 * prompt id first (a branch), then the transcript (a copy), else origin not
 * known. `clientPid` is the hook's parent, the client's process, which
 * corroborates a branch where both are recorded (`recordable`: whether this
 * build records it as a client, session-ends.ts), and links nothing alone.
 */
export function linkForkAtStart(db: RegistryHandle, input: Record<string, unknown>, o: { at: number; clientPid: number; recordable: boolean }): ForkLink {
  const sessionId = String(input['session_id'])
  const existing = forkLinkOf(db, sessionId)
  if (existing !== null && existing.kind !== 'unknown') return existing
  const promptId = typeof input['prompt_id'] === 'string' ? input['prompt_id'] : ''
  const branch = branchOriginByPrompt(db, sessionId, promptId, o.at)
  // The transcript is read at every fork's start: its provenance row (or
  // its carried rows) names the origin, and the client's word `via` is kept.
  const read = originFromTranscript(input['transcript_path'], sessionId)
  const via = read.via !== undefined ? { via: read.via } : {}
  const keepPrompt = promptId !== '' ? { promptId } : {}
  const processOf = (origin: string): 'same' | 'other' | 'not told' => {
    const pid = recordedPidOf(db, origin)
    return pid !== null && o.recordable ? (pid === o.clientPid ? 'same' : 'other') : 'not told'
  }
  const processWords = (p: 'same' | 'other' | 'not told'): string => (p === 'same' ? ', in the same client process' : p === 'other' ? '; its client process is not the one that session\'s start recorded' : '; whether it is the same client process cannot be told')
  let link: ForkLink
  if (read.via === 'branch' && read.origin !== null && !isWorkerSession(db, read.origin)) {
    // F7: the client's provenance row calling it a branch makes it one by
    // itself (its start may run before the original's end has landed); the
    // shared prompt id is corroboration, recorded when it is seen.
    const p = processOf(read.origin)
    const prompt = branch !== null && branch.session === read.origin ? `; corroborated by the prompt id ${promptId} its start shares with that session's end given the reason "resume"` : ''
    const corroborated = branch !== null && branch.session === read.origin
    link = {
      origin: read.origin, kind: 'branch', at: o.at, start: 'seen', startedAt: o.at, process: p, ...via, ...keepPrompt,
      ...(!corroborated && promptId !== '' ? { awaitsPrompt: true } : {}),
      ...(branch !== null && branch.session !== read.origin ? { disagrees: `the end sharing its prompt id is session ${branch.session}'s` } : {}),
      ...(read.carriedNamed !== undefined ? { disagrees: `its carried rows name ${read.carriedNamed}` } : {}),
      sign: `${transcriptSign(read)}${prompt}${processWords(p)}`,
    }
  } else if (branch !== null && !isWorkerSession(db, branch.session)) {
    const p = processOf(branch.session)
    link = {
      origin: branch.session, kind: 'branch', at: o.at, start: 'seen', startedAt: o.at, process: p, ...via, ...keepPrompt,
      ...(read.origin !== null && read.origin !== branch.session ? { disagrees: `its transcript names ${read.origin}` } : {}),
      sign: `the prompt id ${promptId} its start shares with the end of session ${branch.session} given the reason "resume"${processWords(p)}`,
    }
  } else {
    const origin = read.origin
    link = origin !== null && !isWorkerSession(db, origin)
      ? {
        origin, kind: 'copy', at: o.at, start: 'seen', startedAt: o.at, ...via, ...keepPrompt, ...(promptId !== '' ? { awaitsPrompt: true } : {}),
        ...(read.carriedNamed !== undefined ? { disagrees: `its carried rows name ${read.carriedNamed}` } : {}),
        sign: transcriptSign(read),
      }
      : { origin: null, kind: 'unknown', at: o.at, start: 'seen', startedAt: o.at, ...keepPrompt, ...(promptId !== '' ? { awaitsPrompt: true } : {}), sign: !read.readable ? 'its transcript could not be read, and its start named no turn of another session' : 'its transcript names no other session, and its start named no turn of another session' }
  }
  // D904: a branch's link moves what the original's conversation has open.
  return recordForkLinkMoving(db, sessionId, link)
}

/** N-C: how far from a fork's start (seconds) the original's end given the
 *  reason "resume" may land and still be the /branch both hooks belong to:
 *  the recordings show 9 ms between them; a stalled hook gets room. */
export const FORK_PROMPT_WINDOW_S = 10

/**
 * F7: the original's end given the reason "resume" lands after its branch's
 * start (the two hooks raced): a fork whose start carried the same prompt
 * id, started within FORK_PROMPT_WINDOW_S of this end, is a branch of the
 * ending session. A link made as a copy or with its origin not known is
 * upgraded, carrying what the original then has open, and says when; a
 * branch the provenance row made has the corroboration added. Each fork's
 * prompt row is dropped once read here (used, or out of its window).
 * Returns the forks upgraded or corroborated.
 */
export function branchAtResumeEnd(db: RegistryHandle, endingSession: string, promptId: string, at: number): string[] {
  if (promptId === '') return []
  const out: string[] = []
  for (const fork of forksOfPrompt(db as never, promptId)) {
    if (fork === endingSession) continue
    const link = forkLinkOf(db, fork)
    // A row no link waits on any more goes; one out of its window goes
    // (no later end can be its /branch's). Argon 9.2: a row is never
    // dropped by an end that is not its fork's origin, so the origin's own
    // end, landing later, still finds it.
    if (link === null || link.promptId !== promptId || link.awaitsPrompt !== true) { deleteForkPrompt(db as never, promptId, fork); continue }
    if (Math.abs(at - (link.startedAt ?? link.at)) > FORK_PROMPT_WINDOW_S) { deleteForkPrompt(db as never, promptId, fork); continue }
    if (link.origin !== null && link.origin !== endingSession) continue
    deleteForkPrompt(db as never, promptId, fork)
    if (link.kind === 'branch') {
      const { awaitsPrompt: _a, ...rest } = link
      void _a
      recordForkLinkMoving(db, fork, { ...rest, sign: `${link.sign}; corroborated by the prompt id ${promptId} its start shares with that session's end given the reason "resume", which landed after it` })
      out.push(fork)
      continue
    }
    if (link.kind !== 'copy' && link.kind !== 'unknown' && link.kind !== 'event') continue
    const { awaitsPrompt: _b, ...rest } = link
    void _b
    recordForkLinkMoving(db, fork, ({
      ...rest, origin: endingSession, kind: 'branch',
      sign: `the prompt id ${promptId} its start shares with the end of session ${endingSession} given the reason "resume"`,
      upgraded: `at ${new Date(at * 1000).toISOString()}, from ${FORK_KIND_WORDS[link.kind]}, when that end landed after the fork's start`,
    }))
    out.push(fork)
  }
  return out
}



/** The one line a fork is told at its start (D889). */
export function forkStartLine(link: ForkLink, openOfOrigin: readonly string[] = []): string {
  if (link.kind === 'branch' && link.origin !== null) {
    return `treecontext: this session was forked from session ${link.origin} as a branch (/branch), known by ${link.sign}. `
      + 'It is the same conversation, so no re-orientation packet follows; the work that session had open came with it.'
  }
  if (link.kind === 'copy' && link.origin !== null) {
    const stays = openOfOrigin.length === 0 ? ''
      : ` The open ${openOfOrigin.length === 1 ? 'run' : 'runs'} ${openOfOrigin.map((r) => `"${printedName(r, PRINTED_NAME_CHARS)}"`).join(', ')} ${openOfOrigin.length === 1 ? 'stays' : 'stay'} with session ${link.origin}: ${openOfOrigin.length === 1 ? 'its result comes' : 'their results come'} there, not here.`
    return `treecontext: this session was forked from session ${link.origin}, as its transcript shows (a copy, made with /fork or --fork-session); it has the conversation already, so no re-orientation packet follows.${stays}`
  }
  // Neon 9: a fork linked by an event of it that named its origin's work.
  if (link.kind === 'event' && link.origin !== null) {
    return `treecontext: this session was forked from session ${link.origin}, known by ${link.sign}. It has the conversation already, so no re-orientation packet follows${link.followed === true ? '; the work that session had open came with it' : ''}.`
  }
  return 'treecontext: this session is a fork whose origin the journal does not know: nothing its start carried named the session it came from. It has the conversation already, so no re-orientation packet follows.'
}




/** D892: the chapter summary of a copy's original as of the fork: the
 *  newest chapter summary of the original's chain written at or before the
 *  copy was linked (live or since superseded), or null. */
export function originChapterAsOfFork(db: RegistryHandle, origin: string, at: number): { nodeId: string; createdAt: number } | null {
  const chain = registryChainOf(db, origin)
  try {
    const r = db.prepare(
      `SELECT node_id, created_at FROM nodes WHERE tree_id IN (SELECT tree_id FROM trees) AND session_key IN (${chain.map(() => '?').join(', ')})
          AND COALESCE(source_label, '') != 'auto-capture' AND COALESCE(json_extract(metadata_json, '$.kind'), '') != 'bookmark'
          AND (json_extract(metadata_json, '$.next_session') = 1 OR json_extract(metadata_json, '$.status') IN ('active', 'superseded'))
          AND json_extract(metadata_json, '$._writer_agent_id') IS NULL AND created_at <= ?
        ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    ).get(...chain, at) as { node_id: string; created_at: number } | undefined
    return r ? { nodeId: r.node_id, createdAt: r.created_at } : null
  } catch { return null }
}

/** D892: the line a /clear's packet in a copy carries in place of saying no
 *  chapter summary exists, when the copy's own line holds none. */
export function copyChapterPointerLine(origin: string, linkedAt: number, chapter: { nodeId: string } | null, kind: 'copy' | 'branch' = 'copy'): string {
  const when = new Date(linkedAt * 1000).toISOString()
  const id = printedId(chapter?.nodeId)
  // Neon 8: a branch whose original was written to after it started is
  // pointed to the original's chapter as of the /branch, as a copy is.
  if (kind === 'branch') {
    return chapter !== null
      ? `This session continues a branch of session ${origin}, made at ${when}; that session went on after it, and its chapter summary as of the /branch is ${id}: read it with treecontext_export and node_id "${id}". It is the original's: a chapter summary written here supersedes it only if it names it.`
      : `This session continues a branch of session ${origin}, made at ${when}; that session went on after it and held no chapter summary then, and this branch has none of its own yet.`
  }
  return chapter !== null
    ? `This session continues a copy of session ${origin}, made at ${when}; that session's chapter summary as of then is ${id}: read it with treecontext_export and node_id "${id}". It is the original's, not this copy's: a chapter summary written here supersedes it only if it names it.`
    : `This session continues a copy of session ${origin}, made at ${when}; that session held no chapter summary then, and this copy has none of its own yet.`
}
