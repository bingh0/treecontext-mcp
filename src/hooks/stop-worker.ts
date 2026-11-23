/**
 * A worker's stop at the hooks door (D295, D279, D291, D303, D342): split
 * from stop.ts so an ordinary stop, of a session that is no worker, loads
 * none of the send-back's graph (the ticket door, the first moment, the
 * journal through the hook's connection); stop.ts loads this module only
 * once the guard read found the session's worker lane (#65).
 */
import type { DatabaseSync } from 'node:sqlite'
import { writeStaging, openHookDb, storeRefusesWrites, blockOutput, HOOK_STARTED_AT, hookDeadlineLeft } from './shared.js'
import { activeIndexCap } from '../persistence/capture-constants.js'
import { dbg } from '../debug.js'
import { capRefusalOf, type LegRegistration, type LegRef } from '../persistence/leg-registry.js'
import { checkpointsUnder } from '../runs.js'
import { sendBackDecision } from '../ticket-door.js'
import { composeSendBackMessage, composeFirstMessage, fitHookCap, laneRowsOf, firstMomentFactsOf } from '../first-moment.js'
import { WORKER_SESSION_ENV } from '../ticket.js'
import { FIRST_MOMENT_KIND } from '../run-kinds.js'
import { decodeContent } from '../persistence/content-codec.js'
import { hookStoreOn, hookTreeOf } from './hook-store.js'
import { recordHookGap } from './gap-ledger.js'
import { admissionRefusal, endAdmission } from './admission.js'

/** A worker's lane at its stop (stop.ts workerAtStopOn found it): whether
 *  a checkpoint under its key is newer than its start, and its first
 *  moment. Read on the guard's connection; a read that throws is the
 *  caller's "no worker", as before. */
export function workerAtStopOf(db: DatabaseSync, leg: LegRegistration): WorkerAtStop {
  const since = leg.startedAt
  const checkpointSinceStart = leg.run !== null && leg.key !== null
    && checkpointsUnder(db, null, leg.run, leg.key).some((c) => !c.imported && c.createdAt >= since)
  const first = db.prepare(
    `SELECT node_id, content FROM nodes WHERE session_key = ? AND json_extract(metadata_json, '$.kind') = ? ORDER BY created_at, rowid LIMIT 1`,
  ).get(leg.sessionId, FIRST_MOMENT_KIND) as { node_id: string; content: string | Buffer } | undefined
  return { leg, checkpointSinceStart, prompt: first ? decodeContent(first.content) : null, firstMomentId: first?.node_id ?? null }
}

export type WorkerAtStop = { leg: LegRegistration; checkpointSinceStart: boolean; prompt: string | null; firstMomentId: string | null }

/** D303, D342: the line a worker with no valid instructions is told at its
 *  stop, when its own session-start hook was its door and no wrapper waits
 *  to tell its spawner: the ticket door's words for that ending. */
export function invalidStopLine(leg: LegRegistration): string {
  return `treecontext: the ${leg.role ?? 'unnamed'} worker${leg.run ? ` of the run "${leg.run}"` : ''} (session ${leg.sessionId}) `
    + `stopped and ended with invalid instructions: its ticket could not be read whole (unreadable: ${leg.ticketAbsent.join(', ')}).`
}

/**
 * D295, D279, D291: a `claude -p` worker's stop is its leg's stop at the
 * hooks door. A worker that stops with no checkpoint under its key newer
 * than its start, whose ticket was read whole, names a key and names the
 * worker itself as the one who will checkpoint it, declares a way to
 * write, and was never sent back by either door, is sent back once here:
 * the stop is blocked with the same message the ticket door's re-run
 * opens on (the reason, the first moment composed again, the trail), its
 * row lands in the worker's lane and the send-back is counted on the
 * registration, so the wrapper that spawned it sees the leg's one spent
 * and starts no run after it. A store this hook cannot write asks
 * nothing, and the wrapper's send-back is then the leg's one. A worker is
 * never a self: no bookmark is asked of it.
 */
export async function workerStop(input: Record<string, unknown>, dbPath: string, sessionId: string, w: WorkerAtStop, capped: string | null, at: number): Promise<void> {
  const ref: LegRef = { sessionId: w.leg.sessionId, agentId: w.leg.agentId }
  // No wrapper watches a worker its own hook claimed (no lane in the
  // environment): its stop says how it ended when that is invalid
  // instructions, the spawner's line it would otherwise never get.
  const invalid = (w.leg.ticketAbsent.length > 0 || w.leg.ticketRaw !== null) && !process.env[WORKER_SESSION_ENV]
  const active = input['stop_hook_active'] === true
  let owed = false
  if (!invalid && !active) {
    const refusal = storeRefusesWrites(dbPath)
    const verdict = sendBackDecision({
      exit: { code: 0, signal: null }, ticketValid: w.leg.ticketAbsent.length === 0 && w.leg.ticketRaw === null,
      noKey: w.leg.key === null, role: w.leg.role, checkpointer: w.leg.checkpointer, canWrite: w.leg.canWrite,
      sendBacks: w.leg.sendBacks, checkpointSinceStart: w.checkpointSinceStart, storeWritable: refusal === null,
      capRefused: capRefusalOf(w.leg),
    })
    dbg('hook:stop', 'a worker\'s stop', { lane: ref.sessionId, sendBack: verdict.sendBack, why: verdict.why })
    owed = verdict.sendBack
  }
  // One write budget for the stop behind its guard: when a send-back is
  // owed, the door's connection is opened first, and the turn's staging
  // write below is made while it is open, so it waits what is left of it
  // (openWriteDeadline), never a fresh 7 s on top; the door's writes then
  // wait what is left of the hook's (hookStoreOn).
  let db: DatabaseSync | null = null
  let openError: unknown = null
  if (owed) {
    try { db = openHookDb(dbPath) } catch (err) { openError = err }
  }
  try {
    if (capped) {
      // The door's open failed: it holds nothing to inherit from, so the
      // staging write waits what is left of the hook's budget, never a
      // fresh 7 s behind a failed 7 s (re-check of 2364fdf, s5: 14.0 s).
      writeStaging(dbPath, {
        sessionId, role: 'assistant', content: capped, timestamp: at, priority: 2,
        indexLen: Math.min(activeIndexCap('assistant'), capped.length),
      }, undefined, openError !== null ? { deadlineAt: hookDeadlineLeft(HOOK_STARTED_AT) } : undefined)
      // Refused by an outage before anything of it landed (admission.ts):
      // the whole stop waits; a worker owed its send-back is not sent back
      // into a store that cannot record it (its wrapper's is then its one).
      if (admissionRefusal() !== null) return
    }
    if (invalid) {
      process.stdout.write(JSON.stringify({ systemMessage: invalidStopLine(w.leg) }) + '\n')
      return
    }
    if (!owed) return
    if (db === null) throw openError
    // The send-back is no row a replay makes again (its moment passes with
    // the stop): an outage refusing it from here is its gap, never the whole
    // stop kept beside the store (admission.ts).
    endAdmission()
    const opened = await hookStoreOn(db, dbPath, sessionId, HOOK_STARTED_AT)
    if (!opened || 'refused' in opened) {
      if (opened) recordHookGap(dbPath, { hook: 'stop', sessionId, at: Date.now() / 1000, error: opened.refused, lost: 'The worker was owed its one send-back and was not sent back here; its wrapper may send it back at its exit.' })
      return
    }
    const store = opened.store
    try {
      const leg = w.leg
      const facts = firstMomentFactsOf(db, hookTreeOf(db, opened.namespace), {
        run: leg.run!, key: leg.key, role: leg.role ?? 'unnamed', checkpointer: leg.checkpointer, checkpointedBy: leg.checkpointedBy, self: ref,
      })
      const rows = laneRowsOf(db, leg)
      const compose = (o: Parameters<typeof composeFirstMessage>[2]): string => composeSendBackMessage({
        facts, prompt: w.prompt ?? '', sessionId: ref.sessionId, firstMomentId: w.firstMomentId, rows, capRefused: capRefusalOf(w.leg),
        firstMessage: composeFirstMessage(facts, w.prompt ?? '', o),
      })
      const message = fitHookCap(facts, { compose }).message
      const sent = store.recordWorkerSendBack(ref, {
        message, refs: [...(w.firstMomentId ? [w.firstMomentId] : []), ...facts.checkpoints.map((c) => c.nodeId)], door: 'hooks',
      })
      if (sent) process.stdout.write(blockOutput(message))
    } finally { await store.close() }
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    dbg('hook:stop', 'worker send-back write FAILED — not sent back', { error })
    recordHookGap(dbPath, { hook: 'stop', sessionId, at: Date.now() / 1000, error, lost: 'The worker was owed its one send-back and was not sent back here; its wrapper may send it back at its exit.' })
  } finally { if (db) db.close() }
}

