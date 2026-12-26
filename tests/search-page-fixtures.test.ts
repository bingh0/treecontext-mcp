/**
 * The differential check's stores of the repository's recordings (unit s1):
 * each recorded session that holds searches is replayed through the commands
 * install wires into a store, its recorded inserts made through this build's
 * server where they stand, and the store is written out with the searches
 * the recording holds (who made each, and its arguments as the client sent
 * them). `scripts/search-page-diff.ts` then runs two builds over that store
 * and those searches, as it does over a copy of a real one.
 *
 * It runs only when asked, since a replay starts a hook process for every
 * recorded event (some minutes for the five sessions):
 *
 *   SEARCH_PAGE_FIXTURES_OUT=<an empty folder> npx vitest run tests/search-page-fixtures.test.ts
 *   # then, for each <name>.db there: record in the build before, check in the build after
 *   npx tsx scripts/search-page-diff.ts record --store <name>.db --searches <name>.searches.json --out <name>.before.json
 *   npx tsx scripts/search-page-diff.ts check  --store <name>.db --searches <name>.searches.json --against <name>.before.json
 *
 * What the recorded searches assert of a reply, search by search, is held by
 * tests/search-caller-recorded.test.ts, tests/search-caller-recorded-3.test.ts
 * and tests/live-caller-recorded.test.ts, which run in every suite. The
 * searches here run over the session's END state, not at the moment each was
 * made: the check is whether two builds reply alike, not what the reply was.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Client } from '@modelcontextprotocol/client'
import { openCaptureWorld, drainStaging, type CaptureWorld } from './journal/capture-harness.js'
import { recordedSession, replayRecordedSession, replayedCwd } from './journal/standins.js'
import { mcpOver } from './journal/world.js'

const OUT = process.env['SEARCH_PAGE_FIXTURES_OUT']
const ROOT = '/probe/work'
const RECORDINGS = ['r-search', 'r-search-2', 'r-search-3', 'r-search-4', 'live-caller']
const TOOL = (name: string): string => `mcp__treecontext__${name}`

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })

describe.skipIf(!OUT)('the recorded sessions that hold searches, replayed into stores for the differential check', () => {
  it.each(RECORDINGS)('%s: replayed through the installed hooks, its inserts made through the server, written out with its searches', async (name) => {
    const w: CaptureWorld = { defer: (f) => { defers.push(f) } }
    await openCaptureWorld(w)
    const events = recordedSession('2.1.332', `${name}.ndjson`)
    // Each checkout a session ran in other than the project's own: a worktree, made with git as its developer made it.
    const git = (...a: string[]): void => { execFileSync('git', a, { cwd: w.proj!, stdio: 'ignore' }) }
    git('init', '-q')
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'x')
    const made = new Set<string>()
    for (const e of events) {
      const top = /^(.*\/\.claude\/worktrees\/[^/]+)/.exec(String(e['cwd'] ?? ''))?.[1]
      if (top === undefined || made.has(top)) continue
      made.add(top)
      mkdirSync(dirname(replayedCwd(w, top, ROOT)), { recursive: true })
      git('worktree', 'add', '-q', replayedCwd(w, top, ROOT))
    }
    const clients = new Map<string, Client>()
    const clientOf = async (e: Record<string, unknown>): Promise<Client> => {
      const s = String(e['session_id'])
      let c = clients.get(s)
      if (!c) {
        c = await mcpOver(w, { ccSessionId: s, projectDir: replayedCwd(w, String(e['cwd']), ROOT), info: { storePath: w.dbPath! } })
        clients.set(s, c)
      }
      return c
    }
    // A call of the insert or the query tool, by the first event that names it (its PreToolUse where the recording holds one).
    const first = new Map<string, number>()
    events.forEach((e, line) => {
      const id = e['tool_use_id']
      if (typeof id !== 'string' || first.has(id)) return
      if (e['tool_name'] === TOOL('treecontext_insert') || e['tool_name'] === TOOL('treecontext_query')) first.set(id, line)
    })
    const replies: Record<string, string> = {}
    const searches: Array<{ session: string; agent: string | null; args: unknown }> = []
    let next = 0
    const replayTo = (to: number): void => {
      if (to < next) return
      replayRecordedSession(w, events, { recordedCwd: { root: ROOT }, insertReplies: replies, lines: (l) => l >= next && l <= to })
      next = to + 1
    }
    for (const [id, line] of [...first.entries()].sort((a, b) => a[1] - b[1])) {
      const e = events[line]!
      if (e['tool_name'] === TOOL('treecontext_query')) {
        searches.push({ session: String(e['session_id']), agent: typeof e['agent_id'] === 'string' ? e['agent_id'] : null, args: e['tool_input'] })
        continue
      }
      // An insert: made through this build's server where it stands, with the recorded input and id.
      replayTo(e['hook_event_name'] === 'PreToolUse' ? line : line - 1)
      await drainStaging(w)
      const res = await (await clientOf(e)).callTool({ name: 'treecontext_insert', arguments: e['tool_input'] as never, _meta: { 'claudecode/toolUseId': id } })
      replies[id] = (res as { content: Array<{ text: string }> }).content[0]!.text
    }
    replayTo(events.length - 1)
    await drainStaging(w)
    expect(searches.length, `${name} holds searches`).toBeGreaterThan(0)

    mkdirSync(OUT!, { recursive: true })
    const { DatabaseSync } = await import('node:sqlite')
    const raw = new DatabaseSync(w.dbPath!)
    try {
      const rows = Number((raw.prepare('SELECT COUNT(*) AS c FROM nodes').get() as { c: number }).c)
      expect(rows).toBeGreaterThan(10)
      raw.exec(`VACUUM INTO '${join(OUT!, `${name}.db`).replace(/'/g, "''")}'`)
    } finally { raw.close() }
    writeFileSync(join(OUT!, `${name}.searches.json`), JSON.stringify(searches))
  }, 600_000)
})
