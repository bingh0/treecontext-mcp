/**
 * D402's event list guard, held to account: it is green on the list as kept
 * and red on each way the list can drift from the client, from install's
 * block and from the recordings (the red-proof, kept as tests). The @D402
 * scenario (features/journal-install.feature) binds the same checks.
 */
import { describe, it, expect } from 'vitest'
import { existsSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { claudeHooksBlock } from '../../src/server/installer.js'
import { recordedSession, replayRecordedSession, isRecordedEvent, RECORDED_HOOK_EVENTS, RECORDED_CODEX_EVENTS, RECORDED_AGY_EVENTS, type RecordedClient } from '../journal/standins.js'
import type { CaptureWorld } from '../journal/capture-harness.js'
import {
  type EventList, readEventList, recordedEventNames, provenanceProblems, dispositionProblems, unlistedWiredProblems, recordingProblems,
} from '../journal/event-list.js'

const all = (l: EventList, wired = Object.keys(claudeHooksBlock())): string[] => [
  ...provenanceProblems(l), ...dispositionProblems(l, wired), ...unlistedWiredProblems(l, wired), ...recordingProblems(l),
]
const clone = (): EventList => structuredClone(readEventList())

describe('the Claude Code event list', () => {
  it('is green as kept', () => { expect(all(readEventList())).toEqual([]) })
  it('holds 33 events and every recorded event', () => {
    expect(readEventList().events).toHaveLength(33)
    expect(recordedEventNames().size).toBeGreaterThan(5)
  })
  it('goes red when an event is removed from the list', () => {
    const l = clone()
    l.events = l.events.filter((e) => e.event !== 'PostToolBatch')
    expect(all(l)).toEqual(expect.arrayContaining([expect.stringMatching(/install wires PostToolBatch/), expect.stringMatching(/recording shows PostToolBatch/)]))
  })
  it('goes red when install wires an event the list lacks', () => {
    expect(all(readEventList(), [...Object.keys(claudeHooksBlock()), 'SomeNewEvent'])).toEqual([expect.stringMatching(/install wires SomeNewEvent/)])
  })
  it('goes red when a not-captured event names nothing it loses', () => {
    const l = clone()
    l.events.find((e) => e.disposition === 'not-captured')!.lost = ''
    expect(all(l)).toEqual([expect.stringMatching(/names nothing it loses/)])
  })
  it('goes red when a wired event is misspelled in the list and the block alike', () => {
    const l = clone()
    l.events.find((e) => e.event === 'Stop')!.event = 'Stopp'
    expect(all(l, Object.keys(claudeHooksBlock()).map((e) => (e === 'Stop' ? 'Stopp' : e)))).toEqual(expect.arrayContaining([
      expect.stringMatching(/Stopp is wired but no recording shows it/), expect.stringMatching(/recording shows Stop, which is not on the list/),
    ]))
  })
  it('goes red when the provenance note is missing', () => {
    const l = clone()
    l.provenance = ''
    expect(provenanceProblems(l)).toEqual([expect.stringMatching(/provenance note/)])
  })
  it('goes red when an event is listed twice, or wired and not-captured at once', () => {
    const l = clone()
    l.events.push({ ...l.events[0]! })
    expect(provenanceProblems(l)).toEqual([expect.stringMatching(/on the list twice/)])
    const m = clone()
    m.events.find((e) => e.event === 'Stop')!.disposition = 'not-captured'
    expect(all(m).join('\n')).toMatch(/Stop is not captured and names nothing[\s\S]*Stop is listed as not captured but install's block wires it/)
  })
  // D1240: PreToolUse is wired for treecontext's own tools only, and names
  // what is lost for every other tool; that pairing needs its scope.
  it('holds PreToolUse wired with a scope, and goes red without the scope, without the loss line or without the entry', () => {
    const pre = (l: EventList) => l.events.find((e) => e.event === 'PreToolUse')!
    const l = clone()
    expect(pre(l)).toMatchObject({ disposition: 'wired', scope: expect.stringMatching(/treecontext's own tools only/), lost: expect.any(String) })
    const noScope = clone()
    delete pre(noScope).scope
    expect(all(noScope)).toEqual([expect.stringMatching(/PreToolUse is wired and also names what is lost/)])
    const noLoss = clone()
    delete pre(noLoss).lost
    expect(all(noLoss)).toEqual([expect.stringMatching(/PreToolUse is wired for part of what it fires on and names nothing lost/)])
    const block = Object.keys(claudeHooksBlock()).filter((e) => e !== 'PreToolUse')
    expect(all(clone(), block)).toEqual([expect.stringMatching(/PreToolUse is listed as wired but install's block does not hold it/)])
  })
})

describe('the replay refuses a payload that is not a recording', () => {
  const world = {} as CaptureWorld // the refusal comes before the world is touched
  it('brands what recordedSession returns and nothing else', () => {
    const [first] = recordedSession('2.1.319', 'serial-failures-and-denials.ndjson')
    expect(isRecordedEvent(first!)).toBe(true)
    expect(isRecordedEvent({ ...first! })).toBe(false)
  })
  it('throws on a hand-written event and on a copy of a recorded one', () => {
    const [first] = recordedSession('2.1.319', 'serial-failures-and-denials.ndjson')
    expect(() => replayRecordedSession(world, [{ hook_event_name: 'PostToolUse', tool_name: 'Bash' }])).toThrow(/did not come from recordedSession/)
    expect(() => replayRecordedSession(world, [{ ...first! }])).toThrow(/did not come from recordedSession/)
  })
})

describe('recordedSession reads only a recording of hook events', () => {
  // 2.1.327 keeps the client's own run files beside its recordings
  // (run-files/: a workflow's journal.jsonl and run record), which no hook
  // was handed: loaded as a recording they would be replayed as the
  // client's hook events.
  const runJournal = (): string => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true })
      .flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
    const found = walk(join(RECORDED_HOOK_EVENTS, '2.1.327', 'run-files')).find((f) => f.endsWith('journal.jsonl'))
    expect(found, 'no run file to refuse').toBeDefined()
    return relative(join(RECORDED_HOOK_EVENTS, '2.1.327'), found!)
  }
  it('refuses a run file, by its place and by its extension', () => {
    const file = runJournal()
    expect(existsSync(join(RECORDED_HOOK_EVENTS, '2.1.327', file))).toBe(true)
    expect(() => recordedSession('2.1.327', file)).toThrow(/refuses .*run-files\/, the client's own run files/)
  })
  it('refuses anything under run-files even when named .ndjson, and a version naming run-files', () => {
    expect(() => recordedSession('2.1.327', 'run-files/workflow-nested/x.ndjson')).toThrow(/run-files/)
    expect(() => recordedSession('2.1.327/run-files', 'workflow-nested.ndjson')).toThrow(/run-files/)
  })
  it('refuses a file that is not a .ndjson recording, and a path out of its version', () => {
    expect(() => recordedSession('2.1.327', 'README.md')).toThrow(/not a \.ndjson recording/)
    expect(() => recordedSession('2.1.319', '../2.1.327/workflow-nested.ndjson')).toThrow(/outside its version/)
  })
  it('still loads every recording each client has', () => {
    const dirs: Array<[RecordedClient, string]> = [['claude-code', RECORDED_HOOK_EVENTS], ['codex', RECORDED_CODEX_EVENTS], ['agy', RECORDED_AGY_EVENTS]]
    let n = 0
    for (const [client, root] of dirs) {
      for (const v of readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory())) {
        for (const f of readdirSync(join(root, v.name)).filter((x) => x.endsWith('.ndjson'))) {
          const events = recordedSession(v.name, f, client)
          expect(events.length, `${client} ${v.name}/${f}`).toBeGreaterThan(0)
          expect(events.every((e) => isRecordedEvent(e))).toBe(true)
          n++
        }
      }
    }
    // 2.1.319: 4, 2.1.321: 1, 2.1.327: 13, 2.1.328: 21, and Codex's and agy's
    expect(n).toBeGreaterThanOrEqual(39 + 2)
  })
})
