/**
 * journal-workflow-continuity, unit u4-session-read (beta.6 batch 1).
 *
 * Bound here:
 *  - D1730: the read of a session with no client process on record says
 *    where the session was registered, in the words a start uses. The Given
 *    runs the real session-start hook in a real git repository, once in a
 *    linked worktree ("wt1", branch "wt1-br") and once in the main checkout
 *    (branch "trunk") and once in the main checkout on a detached HEAD; the hook runs under no recognised client, so no
 *    process is recorded (asserted, never set). The Then reads the session
 *    through the export tool's `session`, as an agent does, and asserts no
 *    path of the sandbox appears in the read.
 *  - D1731: the 40 recorded sessions of the store the published
 *    0.1.0-beta.4 wrote (the Given and When are unit fx8's, D648): their
 *    registrations hold no worktree, branch or top level, and the read says
 *    that, naming no place.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { openCaptureSandbox, adoptCaptureStore, runHook, hookJson } from '../capture-harness.js'
import { mcpOver, parseTool } from '../world.js'
import { storesDirIn } from '../../helpers/store-fixtures.js'
import { type WorkflowEndsWorld, sql } from './journal-workflow-continuity-ends.steps.js'

export interface U4World extends WorkflowEndsWorld {
  u4?: { session: string; root: string; started: string }
  /** Set by unit fx8's Given of D648: the 40 sessions of the store from before beta.5. */
  fxOld?: { sessions: string[] }
}

const GIT_ENV = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))),
  GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
}

const readOf = async (w: U4World, session: string): Promise<Record<string, unknown>> => {
  const client = await mcpOver(w)
  const reply = parseTool(await client.callTool({ name: 'treecontext_export', arguments: { session } }))
  const read = reply['session_read'] as Record<string, unknown> | undefined
  expect(read, `no read of ${session}: ${JSON.stringify(reply).slice(0, 300)}`).toBeDefined()
  return read!
}

export const workflowContinuityU4ReadDefiner = (reg: Registry<U4World>): void => {
  reg.define(/^a session "S5" started in (the worktree "wt1"|the main checkout on a detached HEAD|the main checkout), registered with no client process on record$/, async (w: U4World, place: unknown) => {
    openCaptureSandbox(w)
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'tc-u4-repo-')))
    w.defer(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))
    const repo = join(root, 'repo')
    execFileSync('git', ['init', '-q', '-b', 'trunk', repo], { env: GIT_ENV })
    execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'init'], { cwd: repo, env: GIT_ENV })
    let cwd = repo
    if (String(place).startsWith('the worktree')) {
      cwd = join(root, 'wt1')
      execFileSync('git', ['worktree', 'add', '-q', '-b', 'wt1-br', cwd], { cwd: repo, env: GIT_ENV })
    }
    if (String(place).includes('detached')) execFileSync('git', ['checkout', '-q', '--detach'], { cwd: repo, env: GIT_ENV })
    cwd = realpathSync.native(cwd)
    const session = w.sessionId!
    // The real hook, under no recognised client: it registers the session and records no process.
    const started = runHook(w, 'session-start', { session_id: session, hook_event_name: 'SessionStart', source: 'startup', cwd }).stdout
    const stores = readdirSync(storesDirIn(w.home!)).filter((d) => existsSync(join(storesDirIn(w.home!), d, 'treecontext.db')))
    expect(stores, 'the hook made one store').toHaveLength(1)
    w.dbPath = join(storesDirIn(w.home!), stores[0]!, 'treecontext.db')
    w.proj = cwd
    await adoptCaptureStore(w)
    const [own] = sql<{ pid: number | null; worktree: string | null; branch: string | null }>(w, "SELECT pid, worktree, branch FROM session_registry WHERE session_id = ? AND agent_id = ''", session)
    expect(own, 'the session is registered').toBeDefined()
    expect(own!.pid, 'no client process is on record').toBeNull()
    expect(own!.worktree, 'the registration holds the worktree the session started in').toBe(String(place).startsWith('the worktree') ? 'wt1' : null)
    if (String(place).includes('detached')) expect(own!.branch, 'a detached HEAD holds no branch').toBeNull()
    w.u4 = { session, root, started }
  })

  reg.define(/^an agent that reads the session "S5" sees it registered (.+), in the words a session's start uses, and no path$/, async (w: U4World, words: unknown) => {
    const read = await readOf(w, w.u4!.session)
    expect(read['state']).toBe('no end recorded')
    expect(read['registered']).toBe(String(words))
    // The words are the start's own: its first line names the same place.
    const context = String((hookJson(w.u4!.started)?.['hookSpecificOutput'] as Record<string, unknown> | undefined)?.['additionalContext'])
    expect(context, 'the start said where the session runs').toContain(`This session runs ${String(words)};`)
    const whole = JSON.stringify(read)
    expect(whole, 'no directory of the sandbox is shown').not.toContain(w.u4!.root)
    expect(whole).not.toContain(w.home!)
  })

  reg.define(/^an agent that reads each of the (?:40) sessions is told that the registry holds no worktree, branch or checkout for it, and is told no place$/, async (w: U4World) => {
    expect(w.fxOld!.sessions).toHaveLength(40)
    for (const id of w.fxOld!.sessions) {
      const read = await readOf(w, id)
      expect(read['state'], id).toBe('no end recorded')
      // The recorded store: the registration holds none of the three (what the read stands on, read by SQL).
      expect(sql(w, "SELECT worktree, branch, toplevel FROM session_registry WHERE session_id = ? AND agent_id = ''", id), id).toEqual([{ worktree: null, branch: null, toplevel: null }])
      expect(read['registered'], id).toBe('the registry holds no worktree, branch or checkout for it')
    }
  })
}
