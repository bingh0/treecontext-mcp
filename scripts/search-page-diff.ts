/**
 * The differential check of a search's page, as a script: what this build
 * replies to a set of searches, recorded, or held against what another build
 * recorded. Counts only: it prints no entry's text and no id.
 *
 *   # the generated journal (the recording the test reads)
 *   npx tsx scripts/search-page-diff.ts record-generated tests/fixtures/search-page/generated-pages.json
 *   npx tsx scripts/search-page-diff.ts check-generated  tests/fixtures/search-page/generated-pages.json
 *
 *   # a copy of a real store and the searches recorded in it, two builds side by side:
 *   # run `record` in a checkout of the build before, `check` in the build after.
 *   npx tsx scripts/search-page-diff.ts record --store <copy.db> --searches <searches.json> --out <before.json>
 *   npx tsx scripts/search-page-diff.ts check  --store <copy.db> --searches <searches.json> --against <before.json>
 *
 * `--store` is never opened: every run works on a copy of it made in a new
 * temporary folder and removed at the end, so the two builds start from the
 * same bytes and the file given is left as it was. Give it a copy all the
 * same (`sqlite3 -readonly <store> ".backup <copy.db>"`), never a live store.
 *
 * `--searches` is a JSON list. Each entry is `{ session, agent, args }` (the
 * session that searched, the subagent's id or null, the query tool's
 * arguments), or an entry of the scout's extraction (`{ session, agent, p }`,
 * `p` the arguments flattened, as text). `--only <name>` keeps the entries
 * whose `store` is that name. Every search is run as recorded and then with
 * other options laid over it, so that each option a caller can give is run
 * on real rows; and through the library as well.
 *
 * The clock is held at one moment for the whole run (`--now <unix seconds>`,
 * else one second after the store's newest entry), because a reply holds
 * ages. HOME is a throw-away folder.
 */
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'

// Nothing of the developer's home, and nothing of a client's session, reaches a run.
const scratch = mkdtempSync(join(tmpdir(), 'tc-search-page-diff-'))
process.env['HOME'] = join(scratch, 'home')
process.env['USERPROFILE'] = process.env['HOME']
mkdirSync(process.env['HOME'], { recursive: true })
for (const k of Object.keys(process.env)) {
  if (k.startsWith('TREECONTEXT_') || k.startsWith('CLAUDE') || k.startsWith('CODEX_')) delete process.env[k]
}

const { FlatStore } = await import('../src/flat-store.js')
const { openNodeSqlite } = await import('../src/persistence/node-sqlite.js')
const { writeCallRecord } = await import('../src/hooks/call-record.js')
const corpus = await import('../tests/search-page/corpus.js')

type Recording = { made: string; cases: Record<string, { page: string; sha: string }> }

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

function finish(code: number): never {
  rmSync(scratch, { recursive: true, force: true })
  process.exit(code)
}

/** Hold a run's replies against a recording; print counts; the exit code says whether they are the same. */
function compare(now: Recording, before: Recording): number {
  const keys = Object.keys(before.cases)
  const mine = Object.keys(now.cases)
  let same = 0
  const differ: number[] = []
  let pageDiffers = 0
  keys.forEach((k, i) => {
    const a = before.cases[k]!
    const b = now.cases[k]
    if (b !== undefined && a.sha === b.sha) { same++; return }
    differ.push(i)
    if (b === undefined || a.page !== b.page) pageDiffers++
  })
  const extra = mine.filter((k) => before.cases[k] === undefined).length
  console.log(`searches recorded before: ${String(keys.length)}; run now: ${String(mine.length)}`)
  console.log(`same reply: ${String(same)}; different: ${String(differ.length)} (of them the page itself, its entries, order or scores: ${String(pageDiffers)}); run now and not recorded: ${String(extra)}`)
  if (differ.length > 0) console.log(`the different ones, by their place in the recording: ${differ.slice(0, 40).join(', ')}${differ.length > 40 ? ', ...' : ''}`)
  return differ.length === 0 && extra === 0 && keys.length === mine.length ? 0 : 1
}

async function generated(): Promise<Recording> {
  const thaw = corpus.freezeClock()
  try {
    const g = await corpus.buildGeneratedStore(join(scratch, 'generated.db'))
    const runner = corpus.runnerOver(g.store, g.dbPath)
    const cases: Recording['cases'] = {}
    for (const c of corpus.generatedCases()) cases[corpus.caseKey(c)] = corpus.recordOf(corpus.canonical(await runner.run(c), g.ordinals))
    cases[corpus.SURFACE_KEY] = corpus.recordOf(await corpus.querySurface(g.store))
    await runner.close()
    await g.close()
    return { made: 'the generated journal of tests/search-page/corpus.ts', cases }
  } finally { thaw() }
}

// ── A real store's recorded searches ──────────────────────────────────

const NUMBERS = new Set(['top_k', 'conversation_window', 'recency_weight', 'adaptive_max', 'time_range.after', 'time_range.before',
  'role_weights.user', 'role_weights.assistant', 'role_weights.tool', 'role_weights.note'])
const BOOLEANS = new Set(['adaptive'])

/** The scout's flattened arguments, as the tool's: `a.b` nested, numbers and booleans read from their text. */
function unflatten(p: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, raw] of Object.entries(p)) {
    let v: unknown = raw
    if (typeof raw === 'string' && NUMBERS.has(k) && raw.trim() !== '' && Number.isFinite(Number(raw))) v = Number(raw)
    else if (typeof raw === 'string' && BOOLEANS.has(k)) v = raw === 'true'
    else if (typeof raw === 'string' && k.startsWith('metadata_filter.')) {
      // A filter's value was written as JSON where it was not plain text.
      try { const j: unknown = JSON.parse(raw); if (typeof j !== 'object' || j === null) v = j } catch { /* plain text */ }
    }
    const dot = k.indexOf('.')
    if (dot < 0) { out[k] = v; continue }
    const head = k.slice(0, dot)
    const cur = (typeof out[head] === 'object' && out[head] !== null ? out[head] : {}) as Record<string, unknown>
    cur[k.slice(dot + 1)] = v
    out[head] = cur
  }
  return out
}

/** Options laid over a recorded search, so each one a caller can give is run on real rows. */
const OVERLAYS: ReadonlyArray<Record<string, unknown>> = [
  { adaptive: true, sort_by: undefined, recency_weight: undefined },
  { adaptive: true, adaptive_max: 9, recency_weight: 0.25, sort_by: undefined },
  { namespace_weights: { project: 2, alpha: 0.5 } },
  { sort_by: 'chronological' },
  { sort_by: 'reverse_chronological', namespace_weights: { project: 3 } },
  { recency_weight: 0 },
  { recency_weight: 0.1, top_k: 6 },
  { top_k: 1, sort_by: undefined },
  { top_k: 2, sort_by: undefined, adaptive: undefined },
  { top_k: 20, conversation_window: 0 },
  { conversation_window: 5, top_k: 3 },
  { role_weights: { assistant: 1, tool: 0 } },
  { scope: 'all', run: undefined },
  { scope: undefined, run: undefined, metadata_filter: undefined, time_range: undefined, sort_by: undefined, top_k: 3 },
  { exclude_namespaces: ['project'] },
  { metadata_filter: { role: 'user' }, top_k: 5 },
  { metadata_filter: { kind: 'subagent-summary' }, sort_by: undefined },
  { metadata_filter: { next_session: true }, sort_by: undefined },
  { time_range: { after: 0 }, sort_by: undefined, top_k: 4 },
]

function over(args: Record<string, unknown>, overlay: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...args, ...overlay }
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k]
  return out
}

async function realStore(storePath: string, searchesPath: string, only: string | undefined, limit: number): Promise<Recording> {
  const work = join(scratch, 'store.db')
  copyFileSync(storePath, work)
  const all = JSON.parse(readFileSync(searchesPath, 'utf8')) as Array<Record<string, unknown>>
  const searches = all.filter((s) => only === undefined || s['store'] === only).slice(0, limit)
  const raw = new DatabaseSync(work)
  const newest = Number((raw.prepare('SELECT MAX(created_at) AS t FROM nodes WHERE created_at < 4102444800').get() as { t: number | null }).t ?? corpus.NOW_S)
  const now = Number(arg('--now') ?? Math.floor(newest) + 1)
  const thaw = corpus.freezeClock(now * 1000)
  try {
    const store = await FlatStore.open({ database: openNodeSqlite(raw), ownsDatabase: false, retentionInterval: 1_000_000_000 })
    const typeOf = (session: string, agent: string): string | null => {
      try {
        const r = raw.prepare('SELECT agent_type FROM session_registry WHERE session_id = ? AND agent_id = ?').get(session, agent) as { agent_type: string | null } | undefined
        return r?.agent_type ?? null
      } catch { return null }
    }
    const runner = corpus.runnerOver(store, work)
    const cases: Recording['cases'] = {}
    let n = 0
    const put = async (name: string, c: Parameters<typeof runner.run>[0]): Promise<void> => {
      cases[name] = corpus.recordOf(corpus.canonical(await runner.run(c)))
    }
    for (const [i, s] of searches.entries()) {
      const args = s['args'] !== undefined ? { ...(s['args'] as Record<string, unknown>) } : unflatten((s['p'] ?? {}) as Record<string, unknown>)
      const text = typeof args['query'] === 'string' ? args['query'] : ''
      delete args['query']
      if (text === '') continue
      const session = typeof s['session'] === 'string' ? s['session'] : null
      const agent = typeof s['agent'] === 'string' ? s['agent'] : null
      const asSelf = session ?? 'none'
      const variants = [args, over(args, OVERLAYS[i % OVERLAYS.length]!), over(args, OVERLAYS[(i * 7 + 3) % OVERLAYS.length]!)]
      for (const [v, a] of variants.entries()) {
        await put(`${String(i)}/self/${String(v)}`, { door: 'tool', caller: asSelf, text, args: a })
        n++
      }
      if (agent !== null && session !== null) {
        // As the subagent that made it, told by a call record as the client's hook writes one.
        const callId = `spd_real_${String(i)}`
        writeCallRecord(work, { sessionId: session, agentId: agent, agentType: typeOf(session, agent), toolName: 'mcp__treecontext__treecontext_query', callId, at: now })
        await put(`${String(i)}/subagent`, { door: 'tool', caller: asSelf, callId, text, args })
        n++
      }
      // The library, where the server never goes: an order by time taken in the store, no options at all.
      const lane = session !== null ? store.placedLaneOf(session) : null
      const lib: Array<Record<string, unknown>> = [
        {}, { sortBy: i % 2 === 0 ? 'chronological' : 'reverse_chronological', topK: 4 },
        { recencyWeight: 0.25, topK: 3, ...(lane ? { lane, laneSession: session } : {}) },
        { adaptive: true, topK: 3, ...(lane ? { lane } : {}) },
      ]
      await put(`${String(i)}/library`, { door: 'library', text, args: lib[i % lib.length]! })
      n++
    }
    await runner.close()
    await store.close()
    raw.close()
    console.log(`searches taken from the list: ${String(searches.length)}; calls made: ${String(n)}`)
    return { made: `a store copy, ${createHash('sha256').update(readFileSync(storePath)).digest('hex').slice(0, 12)}, at ${String(now)}`, cases }
  } finally { thaw() }
}

const command = process.argv[2]
try {
  if (command === 'record-generated' || command === 'check-generated') {
    const file = process.argv[3]
    if (!file) throw new Error('give the recording\'s file')
    const now = await generated()
    if (command === 'record-generated') {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(now, null, 1) + '\n')
      console.log(`recorded ${String(Object.keys(now.cases).length)} searches of the generated journal`)
      finish(0)
    }
    finish(compare(now, JSON.parse(readFileSync(file, 'utf8')) as Recording))
  }
  if (command === 'record' || command === 'check') {
    const store = arg('--store')
    const searches = arg('--searches')
    if (!store || !searches) throw new Error('give --store and --searches')
    const now = await realStore(store, searches, arg('--only'), Number(arg('--limit') ?? 1_000_000))
    if (command === 'record') {
      const out = arg('--out')
      if (!out) throw new Error('give --out')
      writeFileSync(out, JSON.stringify(now) + '\n')
      console.log(`recorded ${String(Object.keys(now.cases).length)} replies`)
      finish(0)
    }
    const against = arg('--against')
    if (!against) throw new Error('give --against')
    const before = JSON.parse(readFileSync(against, 'utf8')) as Recording
    if (before.made !== now.made) console.log('the two runs did not read the same store at the same moment: every difference below may come from that')
    finish(compare(now, before))
  }
  throw new Error('usage: record-generated|check-generated <file>, or record|check --store <copy.db> --searches <list.json> (--out|--against) <file>')
} catch (err) {
  console.error(String(err instanceof Error ? err.message : err))
  finish(2)
}
