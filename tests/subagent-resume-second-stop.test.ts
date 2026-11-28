/**
 * A subagent resumed under its id that stops a second time without a
 * summary of its own is "stopped leaving no summary", and never "ended with a
 * summary" because its first life ended with one (D608, D1282), below the
 * charter: the client never produced the case (four tries of
 * `rec-b6-d608-resume-stops-again-4` ended in the client's refusal: a stop in
 * a resumed life always followed a hand-back with a message, and `TaskStop`
 * on the resumed subagent sent no stop at all), so no scenario row holds it
 * and no recording does.
 *
 * (constructed: the recorded resume of `agent-tool-resumed-after-summary`
 * with the second `SubagentStop`'s `last_assistant_message` taken out and
 * nothing else changed or added; the first life, the resume and the second
 * start are the client's own payloads, replayed as recorded.)
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { openCaptureWorld, drainStaging, runHook, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession } from './journal/standins.js'
import { endingOf, OUTCOME_NO_SUMMARY, OUTCOME_LIVE, OUTCOME_WITH_SUMMARY } from '../src/subagent-endings.js'

const VERSION = '2.1.328'
const FILE = 'agent-tool-resumed-after-summary.ndjson'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

function rows<T>(dbPath: string, sql: string, ...params: Array<string | number>): T[] {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try { return db.prepare(sql).all(...params) as T[] } finally { db.close() }
}

describe('a resumed subagent that stops again with no summary of its own (D608)', () => {
  it('reads "stopped leaving no summary", its first life\'s summary staying in its lane as history', async () => {
    const w = world()
    await openCaptureWorld(w)
    const events = recordedSession(VERSION, FILE)
    const stops = events.flatMap((e, i) => (e['hook_event_name'] === 'SubagentStop' ? [i] : []))
    expect(stops).toHaveLength(2)
    const agent = String(events[stops[0]!]!['agent_id'])
    const session = String(events[0]!['session_id'])
    const secondStart = events.findIndex((e, i) => i > stops[0]! && e['hook_event_name'] === 'SubagentStart')
    expect(events[secondStart]!['agent_id']).toBe(agent)
    const db = (): never => w.store!.store.database as never

    // First life: ended with the summary the client's stop carried.
    replayRecordedSession(w, events, { lines: (l) => l <= stops[0]! })
    await drainStaging(w)
    expect(endingOf(db(), session, agent)?.outcome).toBe(OUTCOME_WITH_SUMMARY)

    // The resume: live again in its one lane.
    replayRecordedSession(w, events, { lines: (l) => l > stops[0]! && l < stops[1]! })
    await drainStaging(w)
    expect(endingOf(db(), session, agent)?.outcome).toBe(OUTCOME_LIVE)

    // Its second stop, with the message taken out: no new summary.
    const { last_assistant_message: said, ...second } = events[stops[1]!]!
    expect(typeof said, 'the recorded second stop carried a message').toBe('string')
    const r = runHook(w, 'subagent-stop', { ...second, cwd: w.proj })
    expect(r.status).toBe(0)
    await drainStaging(w)

    expect(endingOf(db(), session, agent)?.outcome).toBe(OUTCOME_NO_SUMMARY)
    const summaries = rows<{ content: string }>(w.dbPath!,
      "SELECT content FROM nodes WHERE json_extract(metadata_json, '$._writer_agent_id') = ? AND json_extract(metadata_json, '$.kind') = 'subagent-summary' ORDER BY created_at, rowid", agent)
    expect(summaries).toEqual([{ content: String(events[stops[0]!]!['last_assistant_message']) }])
    expect(rows(w.dbPath!, 'SELECT COUNT(*) AS n FROM session_registry WHERE agent_id = ?', agent)).toEqual([{ n: 1 }])
  }, 120_000)
})
