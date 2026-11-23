/**
 * The key lookup, the harness's and the agent's one reply
 * (features/journal-runs.feature, journal-legs.feature; rulings D289,
 * D296, D301, D312, D320, D326, D336, D337, D341, D343, D344).
 *
 * By run and key together, with no model in the loop (D289): the phantom
 * pass on this host first (the lookup is a reader of the registry, D297),
 * then every checkpoint in effect under the key with its writer (two as
 * two, none as an honest nothing, runs.ts), each with
 *  - the flag in words when its writer is not the checkpointer the brief
 *    or ticket named, or when it arrived by import (D296, D343);
 *  - the pointer to the return of the leg that wrote it, its summary row,
 *    or the plain statement that it left none (D336);
 * and beside them the run's facts: legs run, keyless legs among them,
 * checkpoints under the key, the run's start and age, the sizes of the
 * last {3} checkpoints under the key (D301, D320, D344), and each leg of
 * the run as live or how it ended, a live leg with its start and its last
 * write (D289, D312).
 *
 * The store judges nothing (D293, D296, D301, D312): nothing is withheld,
 * re-ranked or called stuck; the flag says a fact about a writer, the
 * facts are numbers and moments, and the harness or the next leg decides.
 *
 * The library door returns a KeyLookup (lookupKey, FlatStore.lookupKey);
 * keyLookupReply turns it into the reply both doors hand over, the
 * harness's through the library and the agent's through the query tool's
 * key_lookup mode (D337), so the two are one shape by construction.
 */
import {
  legsOfRun, legOf, retirePhantoms, isLiveLeg, NOTICED_BY_LOOKUP, WORKER_AGENT_ID,
  type LegRegistration, type PhantomPass,
} from './persistence/leg-registry.js'
import { agentWriterOf, workflowLaneStateOf, laneRegistrationOf, ENDED_NO_STOP, WORKFLOW_SUBAGENT_AGENT_TYPE, type RegistryHandle } from './persistence/session-registry.js'
import { laneSessionsWithMoved, ownerOf } from './fork-owner.js'
import { OUTCOME_NO_STOP, sessionsContinuing } from './subagent-endings.js'
import type { ProcessProbe } from './persistence/process-probe.js'
import { SUBAGENT_SUMMARY_KIND } from './handoff.js'
import { parseMeta } from './dedup-identity.js'
import { HANDOFF_LANE_PREFIX } from './handoff.js'
import { writerOf } from './references.js'
import { RUN_META_KEY, KEY_META_KEY } from './run-kinds.js'
import {
  checkpointsUnder, inEffectAmong, inEffectLine, briefsOfKey, runOpenOf, importedLegsOf, importedRunRowsOf, importedBriefsCount,
  numberWords, HANDOFF_CLAIMS_KEY,
  type CheckpointRecord, type RunReadHandle, type ImportedLeg,
} from './runs.js'

// ── Names ──────────────────────────────────────────────────────────

/** D344: the reply carries the sizes of the last {3} checkpoints under the
 *  key, newest last ({3} chosen at the gate over {5}: enough to see a
 *  trend, small enough to read in one line). */
export const LAST_SIZES_SHOWN = 3

/** D337 (the carrier [chosen] in DESIGN.md): the query tool's run-and-key
 *  lookup mode, the parameter that names the run and the key. With it the
 *  tool returns this module's reply, not search hits. */
export const KEY_LOOKUP_PARAM = 'key_lookup'

const treeClause = (treeId: number | null): string => (treeId === null ? 'tree_id IN (SELECT tree_id FROM trees)' : 'tree_id = ?')
const treeParams = (treeId: number | null): unknown[] => (treeId === null ? [] : [treeId])

/** How a reply names a checkpoint: by its number, or as unnumbered. */
export function checkpointName(number: number | null): string {
  return number === null ? 'an unnumbered checkpoint' : `checkpoint number ${number}`
}
const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** How a reply names a checkpoint it has the record of: a local one by the
 *  number this store gave it, an imported one by the number its own store
 *  gave it, said to be numbered there (D360). */
export function checkpointNameOf(cp: Pick<CheckpointRecord, 'number' | 'claimedNumber' | 'imported'>): string {
  const words = numberWords(cp)
  return words === 'unnumbered' ? 'an unnumbered checkpoint' : `checkpoint ${words}`
}

// ── Legs ───────────────────────────────────────────────────────────

/**
 * Whether a leg counts as keyless in the run's facts (D320, D326, D341):
 * a worker whose ticket declared in words that it has no key; or a leg
 * whose key never became its own or declared (inferred from a brief,
 * ambiguous between briefs, or none) and that has ended, so it wrote under
 * no key. A live leg whose key is inferred is not yet either: its first
 * write under a key may still settle it.
 */
export function isKeylessLeg(leg: Pick<LegRegistration, 'key' | 'keySrc' | 'ended' | 'stoppedAt'>): boolean {
  if (leg.keySrc === 'declared') return leg.key === null
  if (leg.keySrc === 'own') return false
  return !isLiveLeg(leg)
}

/** A leg of the run as the lookup shows it: live or how it ended (D289),
 *  keyless or not (D320), and for a live leg its last write (D312). */
export interface LegState {
  sessionId: string
  agentId: string
  role: string | null
  kind: LegRegistration['kind']
  key: string | null
  keySrc: LegRegistration['keySrc']
  /** D547: `no-stop`, a subagent whose stop event never came, settled
   *  when something else showed it over (an earlier build's `cut` on a
   *  subagent reads so too), its state the outcome's words (D655,
   *  subagent-endings.ts OUTCOME_NO_STOP); `cut` only a worker the door saw
   *  ended by a signal. */
  state: 'live' | 'retired' | 'cut' | typeof OUTCOME_NO_STOP | 'phantom' | 'invalid'
  /** D320, D326, D341: see isKeylessLeg. */
  keyless: boolean
  /** D279, D291, D316: how many checkpoints the leg wrote in its lane
   *  under the run's key it is registered for; null for a leg with no key
   *  of its own or declared. An ended leg with none ended without a
   *  checkpoint, visibly so; the store says the count, never a verdict. */
  checkpointsWritten: number | null
  startedAt: number
  /** D312: the moment of the newest row in the leg's lane, by the row's
   *  own moment, never the drain's; read for a live leg, null otherwise
   *  and for a live leg that has written nothing. */
  lastWriteAt: number | null
  stoppedAt: number | null
  noticedAt: number | null
  noticedBy: string | null
  openedRuns: string[]
  registration: LegRegistration
  /** D310, D343: the leg ran in another store and arrived by import: its
   *  registration is the file's claim, its state the file's as of the
   *  export (nothing here can check it), and no registration of this
   *  store's. Null for a leg registered here. */
  imported: { file: string | null; nodeId: string } | null
}

export function legStateOf(leg: LegRegistration, lastWriteAt: number | null = null, checkpointsWritten: number | null = null, imported: ImportedLeg | null = null): LegState {
  const state: LegState['state'] = isLiveLeg(leg) ? 'live'
    : leg.ended === ENDED_NO_STOP || (leg.ended === 'cut' && leg.kind !== 'worker') ? OUTCOME_NO_STOP
      : ((leg.ended as LegState['state'] | null) ?? 'retired')
  return {
    sessionId: leg.sessionId, agentId: leg.agentId, role: leg.role, kind: leg.kind, key: leg.key, keySrc: leg.keySrc,
    state, keyless: isKeylessLeg(leg), checkpointsWritten, startedAt: leg.startedAt, lastWriteAt, stoppedAt: leg.stoppedAt,
    noticedAt: leg.noticedAt, noticedBy: leg.noticedBy, openedRuns: leg.openedRuns, registration: leg,
    imported: imported ? { file: imported.file, nodeId: imported.nodeId } : null,
  }
}

/** The legs of a run that arrived by import and are no registration of
 *  this store: a leg exported from here and imported back is the
 *  registration it always was, counted once (D310). */
export function importedLegsNotRegistered(
  db: RunReadHandle, treeId: number | null, run: string, registrations: readonly Pick<LegRegistration, 'sessionId' | 'agentId'>[],
): ImportedLeg[] {
  const here = new Set(registrations.map((l) => `${l.sessionId}\0${l.agentId}`))
  return importedLegsOf(db, treeId, run).filter((i) => !here.has(`${i.leg.sessionId}\0${i.leg.agentId}`))
}

/** The sessions a subagent leg's rows sit in: its registration's session
 *  and every session that continues it across a /clear (a reviewer briefed
 *  under one session writes and stops under the one a /clear made, D489,
 *  D966), then every session a fork's link moved the lane from (D904). */
function legSessionsOf(db: RunReadHandle, leg: Pick<LegRegistration, 'agentId' | 'sessionId'>): string[] {
  const h = db as unknown as RegistryHandle
  return [...new Set([...sessionsContinuing(h, leg.sessionId), ...laneSessionsWithMoved(h, leg.sessionId, leg.agentId)])]
}

/** The SQL that picks a leg's lane (D289's recipe): a worker's lane is its
 *  whole session; a subagent's is its sessions and its own agent id. */
function laneWhere(db: RunReadHandle, leg: Pick<LegRegistration, 'kind' | 'agentId' | 'sessionId'>): string {
  return leg.kind === 'worker' || leg.agentId === WORKER_AGENT_ID
    ? 'session_key = ?'
    : `session_key IN (${legSessionsOf(db, leg).map(() => '?').join(', ')}) AND json_extract(metadata_json, '$._writer_agent_id') = ?`
}
function laneParams(db: RunReadHandle, leg: Pick<LegRegistration, 'kind' | 'agentId' | 'sessionId'>): unknown[] {
  return leg.kind === 'worker' || leg.agentId === WORKER_AGENT_ID ? [leg.sessionId] : [...legSessionsOf(db, leg), leg.agentId]
}

/** The checkpoints a leg wrote in its own lane under a run's key (D279,
 *  D291): none means it ended, or is live, without one. */
export function checkpointsWrittenBy(
  db: RunReadHandle, treeId: number | null, leg: Pick<LegRegistration, 'kind' | 'agentId' | 'sessionId'>, run: string, key: string,
): CheckpointRecord[] {
  const worker = leg.kind === 'worker' || leg.agentId === WORKER_AGENT_ID
  const sessions = new Set(worker ? [leg.sessionId] : legSessionsOf(db, leg))
  return checkpointsUnder(db, treeId, run, key)
    .filter((c) => !c.imported && c.sessionKey !== null && (worker ? c.sessionKey === leg.sessionId : sessions.has(c.sessionKey) && c.writerAgentId === leg.agentId))
}

/** D312: the moment of the newest row in a leg's lane, or null. */
export function lastWriteOf(db: RunReadHandle, treeId: number | null, leg: Pick<LegRegistration, 'kind' | 'agentId' | 'sessionId'>): number | null {
  const r = db.prepare(`SELECT MAX(created_at) AS t FROM nodes WHERE ${treeClause(treeId)} AND ${laneWhere(db, leg)}`)
    .get(...treeParams(treeId), ...laneParams(db, leg)) as { t: number | null } | undefined
  return r?.t ?? null
}

// ── The checkpointer named (D281, D296) ────────────────────────────

/** Who the run named as the checkpointer of the key, and where. */
export interface NamedCheckpointer {
  names: string[]
  /** `brief`: the briefs of the run's key; `ticket`: the run's workers'
   *  tickets under the key, read when no brief names one; null: nobody
   *  named one, so no writer is flagged against a name. */
  by: 'brief' | 'ticket' | null
}

/**
 * The checkpointer the run named for its key (D281, D296): who will
 * checkpoint it at the end and who checkpointed the work it resumes, both
 * of a brief's tenses (`checkpointer`, `checkpointed_by`), from every brief
 * of the run's key that no newer brief for its role supersedes, whatever
 * its role; when no brief of the key names either, the same two facts the
 * tickets of the run's workers under the key declared (D281: the harness
 * puts them in each ticket). Briefs first because a brief is the run's
 * word for the key and a ticket is minted from it; a ticket a worker
 * minted for itself (D293) names only what its minter wanted. A writer
 * either tense names is not flagged: D296 flags only a writer other than
 * the one named.
 */
export function namedCheckpointerOf(db: RunReadHandle, treeId: number | null, run: string, key: string, legs: LegRegistration[]): NamedCheckpointer {
  const uniq = (xs: Array<string | null>): string[] => [...new Set(xs.filter((c): c is string => c !== null && c.trim() !== ''))]
  const fromBriefs = uniq(briefsOfKey(db, treeId, run, key).flatMap((b) => [b.checkpointer, b.checkpointedBy]))
  if (fromBriefs.length > 0) return { names: fromBriefs, by: 'brief' }
  const fromTickets = uniq(legs.filter((l) => l.kind === 'worker' && l.key === key).flatMap((l) => [l.checkpointer, l.checkpointedBy]))
  if (fromTickets.length > 0) return { names: fromTickets, by: 'ticket' }
  return { names: [], by: null }
}

/** Whether a writer is one of the named checkpointers: a role as named,
 *  or as the store spells a role's writer (agentWriterOf). */
export function isNamedCheckpointer(writer: string, named: NamedCheckpointer): boolean {
  return named.names.some((n) => writer === n || writer === agentWriterOf(n, null))
}

/**
 * D296: the sentence the reply carries beside a checkpoint whose writer is
 * not the checkpointer the brief or ticket named. A fact about the writer,
 * never a verdict: the checkpoint is returned in effect all the same.
 */
export function checkpointerFlag(cp: Pick<CheckpointRecord, 'number' | 'writer'>, named: NamedCheckpointer): string {
  const names = named.names.map((n) => `"${n}"`).join(' or ')
  return `The writer of ${checkpointName(cp.number)}, "${cp.writer}", is not the checkpointer the ${named.by ?? 'brief'} names (${names}).`
}

/**
 * D343: the sentence beside a checkpoint that arrived by import. Its claim
 * that it supersedes a checkpoint of the key is the file's claim, believed
 * by this lookup (runs.ts checkpointsInEffect) and said so, as D296 says a
 * stranger's writer; the local checkpoint it names is untouched.
 */
export function importFlag(cp: Pick<CheckpointRecord, 'number' | 'claimedNumber' | 'imported' | 'importedFrom' | 'claimedSupersedes' | 'metadata'>, under: readonly CheckpointRecord[] = []): string {
  const claims = cp.metadata[HANDOFF_CLAIMS_KEY]
  const claimedWriter = claims !== null && typeof claims === 'object' && !Array.isArray(claims)
    && typeof (claims as Record<string, unknown>)['_writer'] === 'string' ? (claims as Record<string, string>)['_writer'] : null
  const named = cp.claimedSupersedes.map((id) => {
    const there = under.find((c) => c.nodeId === id)
    return there ? checkpointNameOf(there) : id
  })
  // The number is the file's word, numbered in the sender's store and in
  // no sequence of this one (D360).
  return `${capital(checkpointNameOf({ ...cp, imported: true }))} arrived by import${cp.importedFrom ? ` from "${cp.importedFrom}"` : ''}`
    + (claimedWriter ? `, written there by "${claimedWriter}"` : '')
    + (named.length > 0 ? `; the file claims it supersedes ${named.join(' and ')}, and this lookup believes the claim` : '')
    + '.'
}

// ── The leg's return (D336) ────────────────────────────────────────

/** The pointer to the return of the leg that wrote a checkpoint. */
export interface LegReturn {
  /** The leg that wrote it, by its registration; null when no registered
   *  leg did (the main agent, a declared writer, an import). */
  leg: { sessionId: string; agentId: string; role: string | null; state: LegState['state'] } | null
  /** Its summary row, the newest in its lane; null when it left none. */
  summary: { nodeId: string; writer: string; run: string | null; key: string | null; createdAt: number } | null
  /** One line: the pointer, or why there is none, never a guess. */
  line: string
}

const endedWords: Record<Exclude<LegState['state'], 'live'>, string> = {
  retired: 'retired', cut: 'cut', [OUTCOME_NO_STOP]: 'without a stop event', phantom: 'as a phantom', invalid: 'with no valid instructions',
}

/**
 * D310, D343: the return of the leg that wrote an imported checkpoint. The
 * leg is the one the file claims in the checkpoint's own handoff lane (an
 * imported registration row of the run: no registration of this store),
 * its return the newest summary row of that lane, which sits in the
 * handoff lane too and is pointed to there, named as arrived by import.
 * A subagent's summary row is told from its session's other agents by the
 * writer agent the file claims for it, read from the claims alone: every
 * row of a handoff lane landed through the import rule, which keeps the
 * sender's stamps under the file's claims and never at the top (D360).
 * Without the leg's registration in the file, or without a summary row,
 * the line says which, never a guess.
 */
function importedReturnOf(db: RunReadHandle & RegistryHandle, treeId: number | null, cp: CheckpointRecord): LegReturn {
  const name = checkpointNameOf(cp)
  const claims = cp.metadata[HANDOFF_CLAIMS_KEY]
  const claimedAgent = claims !== null && typeof claims === 'object' && !Array.isArray(claims)
    && typeof (claims as Record<string, unknown>)['_writer_agent_id'] === 'string' ? (claims as Record<string, string>)['_writer_agent_id'] : null
  const lane = cp.sessionKey ?? ''
  // The leg is the one the file registered in the checkpoint's own lane.
  const claimed = importedLegsOf(db, treeId, cp.run).find((i) =>
    `${HANDOFF_LANE_PREFIX}${i.leg.sessionId}` === lane
    && (i.leg.agentId === claimedAgent || ((i.leg.kind === 'worker' || i.leg.agentId === WORKER_AGENT_ID) && claimedAgent === null)))
  if (!claimed) {
    return { leg: null, summary: null, line: `${capital(name)} arrived by import, so no leg registered in this store wrote it and there is no leg return to point to here.` }
  }
  const leg = claimed.leg
  const state = legStateOf(leg).state
  const role = leg.role ?? leg.agentId
  const worker = leg.kind === 'worker' || leg.agentId === WORKER_AGENT_ID
  const row = db.prepare(
    `SELECT node_id, created_at, metadata_json FROM nodes
      WHERE ${treeClause(treeId)} AND session_key = ?${worker ? '' : ` AND json_extract(metadata_json, '$.${HANDOFF_CLAIMS_KEY}._writer_agent_id') = ?`}
        AND json_extract(metadata_json, '$.kind') = '${SUBAGENT_SUMMARY_KIND}'
      ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  ).get(...treeParams(treeId), lane, ...(worker ? [] : [leg.agentId])) as { node_id: string; created_at: number; metadata_json: string | null } | undefined
  const ref = { sessionId: leg.sessionId, agentId: leg.agentId, role: leg.role, state }
  if (!row) {
    return { leg: ref, summary: null, line: `The ${role} leg that wrote ${name} arrived by import with the file, which carries no summary row for it: it left no return in the file.` }
  }
  const meta = parseMeta(row.metadata_json) ?? {}
  const run = typeof meta[RUN_META_KEY] === 'string' ? meta[RUN_META_KEY] : null
  const key = typeof meta[KEY_META_KEY] === 'string' ? meta[KEY_META_KEY] : null
  const writer = writerOf(meta)
  return {
    leg: ref,
    summary: { nodeId: row.node_id, writer, run, key, createdAt: row.created_at },
    line: `Return of the ${role} leg that wrote ${name}, which arrived by import: the summary row ${row.node_id} in the handoff lane ${lane} `
      + `(writer "${writer}"${run !== null ? `, run "${run}"` : ''}${key !== null ? `, key "${key}"` : ''}).`,
  }
}

/**
 * D336 (ratified D348): the leg that wrote a checkpoint is the
 * registration of the checkpoint's lane, its session and writer agent; its
 * return is the newest summary row in that lane (the SubagentStop summary
 * the drain stamped with the run and key, or the ticket door's at a
 * worker's exit). A leg that left none is said so, live or ended; a
 * checkpoint no registered leg wrote has no leg return, and is said so.
 */
/** What a live leg that left no return is: a workflow's subagent "not yet
 *  ended" (its lane placed in a workflow's run, or the type a workflow's
 *  default subagents carry); "live" for an Agent-tool subagent (D547); and,
 *  while its lane only waits for a run (D669), not known to be either. */
function liveLegWords(db: RegistryHandle, reg: { sessionId: string; agentId: string; role: string | null }): string {
  if (reg.role === WORKFLOW_SUBAGENT_AGENT_TYPE) return 'it has not yet ended'
  let lane: ReturnType<typeof workflowLaneStateOf> = null
  try { lane = workflowLaneStateOf(db, reg.sessionId, reg.agentId) } catch { lane = null }
  if (lane === null) return 'it is live'
  return lane.waiting ? "it is not settled, and whether it is a workflow's subagent is not yet known" : 'it has not yet ended'
}

/** The session of the registration a leg's write under `session` belongs
 *  to: its own session's, or one a /clear carried to it (laneRegistrationOf,
 *  the stored holder, D966); the session itself where neither is found. */
function legRegistrationSessionOf(db: RegistryHandle, session: string, agentId: string): string {
  try { return laneRegistrationOf(db, session, agentId)?.sessionId ?? session } catch { return session }
}

export function legReturnOf(db: RunReadHandle & RegistryHandle, treeId: number | null, cp: CheckpointRecord): LegReturn {
  const name = checkpointName(cp.number)
  if (cp.imported) return importedReturnOf(db, treeId, cp)
  // D904: the leg is read at its present owner, where a fork's link moved
  // it after it wrote the checkpoint under the original's id.
  const reg = cp.sessionKey !== null && cp.writerAgentId !== null && cp.writerAgentId !== ''
    ? legOf(db, { sessionId: legRegistrationSessionOf(db, ownerOf(db, { sessionId: cp.sessionKey, agentId: cp.writerAgentId }), cp.writerAgentId), agentId: cp.writerAgentId }) : null
  if (!reg) {
    return { leg: null, summary: null, line: `${capital(name)} was written by "${cp.writer}", not by a registered leg, so there is no leg return to point to.` }
  }
  const state = legStateOf(reg).state
  const leg = { sessionId: reg.sessionId, agentId: reg.agentId, role: reg.role, state }
  const role = reg.role ?? reg.agentId
  const row = db.prepare(
    `SELECT node_id, created_at, metadata_json FROM nodes
      WHERE ${treeClause(treeId)} AND ${laneWhere(db, reg)} AND json_extract(metadata_json, '$.kind') = '${SUBAGENT_SUMMARY_KIND}'
      ORDER BY created_at DESC, rowid DESC LIMIT 1`,
  ).get(...treeParams(treeId), ...laneParams(db, reg)) as { node_id: string; created_at: number; metadata_json: string | null } | undefined
  if (!row) {
    // A live leg that is a workflow's subagent reads "not yet ended" (the
    // owner's ruling of 2026-11-19); an Agent-tool leg keeps "live" (D547).
    const line = state === 'live'
      ? `The ${role} leg that wrote ${name} left no return yet: ${liveLegWords(db, reg)}.`
      : `The ${role} leg that wrote ${name} left no return: it ended ${endedWords[state]}, with no summary row.`
    return { leg, summary: null, line }
  }
  const meta = parseMeta(row.metadata_json) ?? {}
  const run = typeof meta[RUN_META_KEY] === 'string' ? meta[RUN_META_KEY] : null
  const key = typeof meta[KEY_META_KEY] === 'string' ? meta[KEY_META_KEY] : null
  const writer = writerOf(meta)
  return {
    leg,
    summary: { nodeId: row.node_id, writer, run, key, createdAt: row.created_at },
    line: `Return of the ${role} leg that wrote ${name}: the summary row ${row.node_id} (writer "${writer}"`
      + `${run !== null ? `, run "${run}"` : ''}${key !== null ? `, key "${key}"` : ''}).`,
  }
}

// ── The run's facts (D301, D312, D320, D344) ───────────────────────

export interface RunFacts {
  /** D301: how many legs have run on the run, live or ended. A leg that
   *  opened a run of its own counts once here (D311). */
  legsRun: number
  /** D320, D326, D341: how many of them are keyless (isKeylessLeg). */
  keylessLegs: number
  /** D310, D343: how many of the legs run arrived by import: they ran in
   *  another store, and their states are the file's claims. */
  importedLegs: number
  /** D360: how many briefs of the key arrived by import (in effect for no
   *  role here), and how many of the run's opens and closes did (a close
   *  that arrived ends no brief here). */
  importedBriefs: number
  importedOpens: number
  importedCloses: number
  /** D301: how many checkpoints sit under the key, imported ones too. */
  checkpointsUnderKey: number
  /** D301: when the run started: its open row's moment, else its first
   *  leg's start; null for a run the store holds nothing of. */
  runStartedAt: number | null
  /** D301: how long ago that was, in seconds, as of `asOf`. */
  runAgeSeconds: number | null
  /** D344: the sizes in characters of the last LAST_SIZES_SHOWN
   *  checkpoints under the key, by number, newest last. */
  lastSizes: number[]
  /** The moment the lookup read the store. */
  asOf: number
}

/** A checkpoint as the lookup returns it. */
export interface LookupCheckpoint extends CheckpointRecord {
  /** D296, D343: the flag in words, or null when there is nothing to say. */
  flag: string | null
  /** D336: the pointer to the return of the leg that wrote it. */
  legReturn: LegReturn
}

export interface KeyLookup {
  run: string
  key: string
  /** The checkpoints in effect, in number order: none, one, or more. */
  checkpoints: LookupCheckpoint[]
  /** The line saying what is in effect. */
  line: string
  /** Every leg registered under the run, live or how it ended. */
  legs: LegState[]
  /** The run's facts beside the checkpoint. */
  facts: RunFacts
  /** Who the run named as the key's checkpointer, and where. */
  namedCheckpointer: NamedCheckpointer
  /** The phantom pass this lookup ran (D297): who it retired, and one
   *  sentence per worker it could not check. */
  phantoms: PhantomPass
  notes: string[]
}

/**
 * The harness's lookup by run and key together (D289), with no model in
 * the loop: see the module comment. `phantomPass: false` reads without
 * writing the registry (a read-only server), and the notes say so.
 */
export function lookupKey(db: RunReadHandle & RegistryHandle, treeId: number | null, opts: {
  run: string
  key: string
  probe?: ProcessProbe
  noticedBy?: string
  at?: number
  phantomPass?: boolean
}): KeyLookup {
  const at = opts.at ?? Date.now() / 1000
  let phantoms: PhantomPass
  if (opts.phantomPass === false) {
    phantoms = { retired: [], unchecked: [], notes: ['This reader does not write the registry, so no gone worker was retired; a worker shown live may be gone.'] }
  } else {
    try {
      phantoms = retirePhantoms(db, {
        noticedBy: opts.noticedBy ?? NOTICED_BY_LOOKUP,
        run: opts.run,
        ...(opts.probe ? { probe: opts.probe } : {}),
        at,
      })
    } catch (err) {
      // A reader that cannot write (a read-only handle) still reads; it
      // says it retired nothing, never that nothing was gone.
      phantoms = { retired: [], unchecked: [], notes: [`The registry could not be written from this handle, so no gone worker was retired: ${err instanceof Error ? err.message : String(err)}`] }
    }
  }
  const registrations = legsOfRun(db, opts.run)
  const local = registrations.map((leg) => legStateOf(leg, isLiveLeg(leg) ? lastWriteOf(db, treeId, leg) : null,
    leg.run !== null && leg.key !== null && (leg.keySrc === 'own' || leg.keySrc === 'declared')
      ? checkpointsWrittenBy(db, treeId, leg, leg.run, leg.key).length : null))
  // D310: a leg that ran elsewhere and came back by the handoff is a leg of
  // the run, counted and marked as arrived by import.
  const arrived = importedLegsNotRegistered(db, treeId, opts.run, registrations)
  const legs = [...local, ...arrived.map((i) => legStateOf(i.leg, null, null, i))].sort((a, b) => a.startedAt - b.startedAt)
  const all = checkpointsUnder(db, treeId, opts.run, opts.key)
  const named = namedCheckpointerOf(db, treeId, opts.run, opts.key, registrations)
  const checkpoints: LookupCheckpoint[] = inEffectAmong(all).map((cp) => ({
    ...cp,
    flag: cp.imported ? importFlag(cp, all) : (named.by !== null && !isNamedCheckpointer(cp.writer, named) ? checkpointerFlag(cp, named) : null),
    legReturn: legReturnOf(db, treeId, cp),
  }))
  const open = runOpenOf(db, treeId, opts.run)
  const importedOpens = importedRunRowsOf(db, treeId, opts.run, 'run-open')
  const importedCloses = importedRunRowsOf(db, treeId, opts.run, 'run-close')
  // This store's own open, else the first leg's start here; an open that
  // arrived by import is the file's account and starts nothing here (D360).
  const runStartedAt = open?.createdAt ?? (registrations.length > 0 ? Math.min(...registrations.map((l) => l.startedAt)) : null)
  const facts: RunFacts = {
    legsRun: legs.length,
    keylessLegs: legs.filter((l) => l.keyless).length,
    importedLegs: arrived.length,
    importedBriefs: importedBriefsCount(db, treeId, opts.run, opts.key),
    importedOpens: importedOpens.length,
    importedCloses: importedCloses.length,
    checkpointsUnderKey: all.length,
    runStartedAt,
    runAgeSeconds: runStartedAt === null ? null : Math.max(0, at - runStartedAt),
    lastSizes: all.slice(-LAST_SIZES_SHOWN).map((c) => c.size),
    asOf: at,
  }
  return {
    run: opts.run,
    key: opts.key,
    checkpoints,
    line: inEffectLine(opts.run, opts.key, checkpoints),
    legs,
    facts,
    namedCheckpointer: named,
    phantoms,
    notes: [
      ...phantoms.notes,
      ...(importedBriefsCount(db, treeId, opts.run, opts.key) + importedCloses.length > 0
        ? [`${importedBriefsCount(db, treeId, opts.run, opts.key)} brief(s) of this key and ${importedCloses.length} close(s) of this run arrived by import: `
          + 'a review of what happened elsewhere, so a brief is in effect for no role here and a close ends no brief here.']
        : []),
      ...importedLegsOf(db, treeId, opts.run).filter((i) => i.differs.length > 0 || i.claimedSession !== null).map((i) =>
        `The file's registration of the ${i.leg.role ?? 'unnamed'} leg (${i.leg.agentId}) differs from what this store holds in: ${[...i.differs, ...(i.claimedSession !== null ? ['session (the claim names ' + i.claimedSession + ', the lane is ' + i.leg.sessionId + ')'] : [])].join(', ')}.`),
      ...(arrived.length > 0
        ? [`${arrived.length} of the ${legs.length} ${legs.length === 1 ? 'leg' : 'legs'} of this run arrived by import: they ran in another store, `
          + 'and their states are the file\'s claims as of its export, which this store cannot check.']
        : []),
    ],
  }
}

// ── The reply both doors hand over (D337) ──────────────────────────

/** The key lookup's reply, plain JSON: what the harness receives through
 *  the library (keyLookupReply over lookupKey) and the agent through the
 *  query tool's key_lookup mode, the same object (D337, ratified D349). */
export interface KeyLookupReply {
  run: string
  key: string
  /** D280, D289, D329: none, one, or how many are in effect. */
  line: string
  /** D289: each checkpoint in effect with its writer and moment. */
  checkpoints: Array<{
    node_id: string
    number: number | null
    /** D360: an imported checkpoint's number as its own store gave it,
     *  the file's claim, in no sequence of this store; null for a local one. */
    claimed_number: number | null
    writer: string
    writer_src: string | null
    moment: number
    size: number
    /** D321: accepted past the cap on its writer's second write, marked by
     *  the store; null for a checkpoint within the cap. */
    over_cap: { size: number; cap: number; second: boolean } | null
    /** D359: what an imported checkpoint's file claims of the mark; a claim, never the mark. */
    claimed_over_cap: { size: number; cap: number; second: boolean } | null
    content: string
    supersedes: string[]
    supersedes_src: string | null
    rests_on: string[]
    /** D343: arrived by import, and from which file. */
    imported: boolean
    imported_from: string | null
    claimed_supersedes: string[]
    /** D296, D343: the flag in words, or null. */
    flag: string | null
    /** D336: the leg's return, or the line saying there is none. */
    return: {
      line: string
      summary_node_id: string | null
      leg: { session_id: string; agent_id: string; role: string | null; state: LegState['state'] } | null
    }
  }>
  /** D301, D320, D344: the run's facts. */
  facts: {
    legs_run: number
    keyless_legs: number
    /** D310, D343: how many of legs_run arrived by import. */
    imported_legs: number
    /** D360: briefs of the key, and opens and closes of the run, that arrived
     *  by import: read back as imported, in effect or closing nothing here. */
    imported_briefs: number
    imported_opens: number
    imported_closes: number
    checkpoints_under_key: number
    run_started_at: number | null
    run_age_seconds: number | null
    last_sizes: number[]
    as_of: number
  }
  /** D289, D312: each leg of the run, live or how it ended; a live leg
   *  with its start and its last write. */
  legs: Array<{
    session_id: string
    agent_id: string
    role: string | null
    kind: string | null
    key: string | null
    key_src: string | null
    state: LegState['state']
    keyless: boolean
    /** D279, D291, D316: see LegState.checkpointsWritten. */
    checkpoints_written: number | null
    started_at: number
    last_write_at: number | null
    stopped_at: number | null
    noticed_at: number | null
    noticed_by: string | null
    opened_runs: string[]
    /** D310: present only for a leg that arrived by import (it ran in
     *  another store): the file it came from and its registration row. A
     *  leg registered here carries no such key. */
    imported?: { file: string | null; node_id: string }
    /** D499: the workflow run the leg's lane was placed in, as the run's
     *  export gives it (run-export.ts legFactsOf).
     *  `workflow_subagent_not_yet_known` while it waits for its stop (D669).
     *  Each present only when it holds, so an ordinary leg's entry is as before. */
    workflow_run?: string
    workflow_subagent_not_yet_known?: true
  }>
  /** D296: who the run named as the key's checkpointer, and where. */
  named_checkpointer: { names: string[]; by: NamedCheckpointer['by'] }
  /** D297: the phantom pass's sentences. */
  notes: string[]
}

export function keyLookupReply(l: KeyLookup): KeyLookupReply {
  return {
    run: l.run,
    key: l.key,
    line: l.line,
    checkpoints: l.checkpoints.map((c) => ({
      node_id: c.nodeId, number: c.number, claimed_number: c.claimedNumber, writer: c.writer, writer_src: c.writerSrc, moment: c.createdAt, size: c.size, over_cap: c.overCap, claimed_over_cap: c.claimedOverCap,
      content: c.content, supersedes: c.supersedes, supersedes_src: c.supersedesSrc, rests_on: c.restsOn,
      imported: c.imported, imported_from: c.importedFrom, claimed_supersedes: c.claimedSupersedes,
      flag: c.flag,
      return: {
        line: c.legReturn.line,
        summary_node_id: c.legReturn.summary?.nodeId ?? null,
        leg: c.legReturn.leg
          ? { session_id: c.legReturn.leg.sessionId, agent_id: c.legReturn.leg.agentId, role: c.legReturn.leg.role, state: c.legReturn.leg.state }
          : null,
      },
    })),
    facts: {
      legs_run: l.facts.legsRun,
      keyless_legs: l.facts.keylessLegs,
      imported_legs: l.facts.importedLegs,
      imported_briefs: l.facts.importedBriefs,
      imported_opens: l.facts.importedOpens,
      imported_closes: l.facts.importedCloses,
      checkpoints_under_key: l.facts.checkpointsUnderKey,
      run_started_at: l.facts.runStartedAt,
      run_age_seconds: l.facts.runAgeSeconds,
      last_sizes: l.facts.lastSizes,
      as_of: l.facts.asOf,
    },
    legs: l.legs.map((g) => ({
      session_id: g.sessionId, agent_id: g.agentId, role: g.role, kind: g.kind, key: g.key, key_src: g.keySrc,
      state: g.state, keyless: g.keyless, checkpoints_written: g.checkpointsWritten, started_at: g.startedAt, last_write_at: g.lastWriteAt,
      stopped_at: g.stoppedAt, noticed_at: g.noticedAt, noticed_by: g.noticedBy, opened_runs: g.openedRuns,
      ...(g.imported ? { imported: { file: g.imported.file, node_id: g.imported.nodeId } } : {}),
      // Only when there is one, as the run's export gives it (legFactsOf).
      ...(g.registration.workflowRun !== null ? { workflow_run: g.registration.workflowRun } : {}), ...(g.registration.workflowWaiting ? { workflow_subagent_not_yet_known: true as const } : {}),
    })),
    named_checkpointer: { names: l.namedCheckpointer.names, by: l.namedCheckpointer.by },
    notes: l.notes,
  }
}
