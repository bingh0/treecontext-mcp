/**
 * D651, review3-read S3: a lane reads as run in "a temporary worktree of its
 * own, which the client made for this run" only where the directory is
 * `<checkout>/.claude/worktrees/<THIS run>-<n>`. A worktree the client made
 * for another run does not read so.
 *
 * Below the charter, with no hand-written payload: the directories and run
 * ids are the ones the recordings hold. workflow-subagent-in-worktree
 * (2.1.328) gives the run, the worktree its subagent started in and the
 * session's own directory; workflow-3-subagents-2-calls (2.1.328) gives
 * another run's id.
 */
import { describe, it, expect } from 'vitest'
import { recordedSession } from './journal/standins.js'
import { workflowLaunchOf } from '../src/workflow-runs.js'
import { ranInOf, RAN_IN_TEMPORARY_WORKTREE, RAN_IN_OTHER_DIRECTORY, EXTRA_DETAIL_MARK } from '../src/subagent-endings.js'

const runOf = (file: string): string => {
  const launch = recordedSession('2.1.328', file).flatMap((e) => (e['hook_event_name'] === 'PostToolUse' ? [workflowLaunchOf(e['tool_name'], e['tool_response'])] : [])).filter((l) => l !== null)
  expect(launch, `${file}: one workflow launch`).toHaveLength(1)
  return launch[0]!.run
}

describe('D651: where a lane ran, from a recording', () => {
  const events = recordedSession('2.1.328', 'workflow-subagent-in-worktree.ndjson')
  const run = runOf('workflow-subagent-in-worktree.ndjson')
  const starts = events.filter((e) => e['hook_event_name'] === 'SubagentStart')
  const session = String(events.find((e) => e['hook_event_name'] === 'SessionStart' || (!e['agent_id'] && typeof e['cwd'] === 'string'))!['cwd'])
  const worktree = String(starts.find((e) => String(e['cwd']) !== session)!['cwd'])
  const otherRun = runOf('workflow-3-subagents-2-calls.ndjson')

  it('the recording: the worktree is the client\'s layout for this run, under the session\'s directory', () => {
    expect(worktree).toBe(`${session}/.claude/worktrees/${run}-1`)
    expect(otherRun).not.toBe(run)
  })

  it('this run\'s worktree reads as a temporary worktree', () => {
    expect(ranInOf(run, worktree, session)).toEqual({ ran_in: { mark: EXTRA_DETAIL_MARK, reads: RAN_IN_TEMPORARY_WORKTREE, cwd: worktree } })
  })

  it('a worktree the client made for another run does not read as this run\'s', () => {
    expect(ranInOf(otherRun, worktree, session)).toEqual({ ran_in: { mark: EXTRA_DETAIL_MARK, reads: RAN_IN_OTHER_DIRECTORY, cwd: worktree } })
  })

  it('a directory under worktrees whose name is not <run>-<n> does not read as this run\'s', () => {
    const named = `${session}/.claude/worktrees/${run}-x`
    expect(ranInOf(run, named, session)).toEqual({ ran_in: { mark: EXTRA_DETAIL_MARK, reads: RAN_IN_OTHER_DIRECTORY, cwd: named } })
  })

  it('the session\'s own directory says nothing of where', () => {
    expect(ranInOf(run, session, session)).toEqual({})
  })
})
