/**
 * The page judge's kept copies (D1921): copies of real journals in a folder
 * the developer names, outside this repository, and the private copy of a copy
 * every reading works on.
 *
 * A kept copy is opened read-only, to be hashed and backed up, and never by
 * the store's own code: a build that opened it would migrate it, and the copy
 * would no longer be what it was kept as.
 */
import { createHash } from 'node:crypto'
import { chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FlatStore } from '../../src/flat-store.js'
import type { Database } from '../../src/persistence/database.js'
import { openNodeSqlite, openRaw, pragmaValue, setPragma } from '../../src/persistence/node-sqlite.js'
import { SCHEMA_HEAD } from '../../src/persistence/schema-head.js'
import { parseMeta } from '../../src/dedup-identity.js'
import { backupTo, copyStore } from './journal-reads.js'

/** An error of the judge's own, whose words hold nothing of a store and may be printed. */
export class JudgeError extends Error {}

const REPO_ROOT = realpathSync(fileURLToPath(new URL('../../', import.meta.url)))

export interface Manifest {
  /** When the copy was made, ISO 8601, UTC. */
  made: string
  /** The store it was made from: a path, for the developer's own eyes. */
  store: string
  schema: number
  entries: number
  sessions: number
  bytes: number
  sha256: string
}

export interface KeptCopy { file: string; manifest: Manifest }

/** What `.git` at `dir` belongs to: the repository's common directory, or null where there is none. */
function commonGitDir(dir: string): string | null {
  const git = join(dir, '.git')
  if (!existsSync(git)) return null
  try {
    if (statSync(git).isDirectory()) return realpathSync(git)
    const named = /^gitdir: (.+)$/m.exec(readFileSync(git, 'utf8'))?.[1]
    if (named === undefined) return null
    const own = resolve(dir, named.trim())
    const common = join(own, 'commondir')
    return realpathSync(existsSync(common) ? resolve(own, readFileSync(common, 'utf8').trim()) : own)
  } catch { return null }
}

/** The folder of kept copies, resolved; refused inside this repository or any checkout of it, by what the path really is. */
export function setsFolder(given: string | undefined): string {
  if (!given) throw new JudgeError('name the folder of kept copies: --sets <dir>, or TREECONTEXT_JUDGE_SETS')
  const asked = resolve(given)
  // The nearest part of the path that exists, with its links followed.
  let there = asked
  while (!existsSync(there) && dirname(there) !== there) there = dirname(there)
  there = realpathSync(there)
  const ours = commonGitDir(REPO_ROOT)
  for (let at = there; ; at = dirname(at)) {
    if (at === REPO_ROOT || (ours !== null && commonGitDir(at) === ours)) {
      throw new JudgeError('the folder of kept copies lies in this repository: a kept copy holds a journal\'s text, so name a folder outside every checkout of it')
    }
    if (dirname(at) === at) break
  }
  return asked
}

async function sha256Of(file: string): Promise<string> {
  const h = createHash('sha256')
  for await (const chunk of createReadStream(file)) h.update(chunk as Buffer)
  return h.digest('hex')
}

/** Make one kept copy of `store` in `sets`. Nothing that is there is ever overwritten. */
export async function keepCopy(o: { store: string; sets: string; name?: string | undefined; now?: Date }): Promise<KeptCopy> {
  const sets = setsFolder(o.sets)
  if (!existsSync(o.store)) throw new JudgeError('no store at the path given')
  const now = o.now ?? new Date()
  const name = (o.name ?? basename(dirname(resolve(o.store)))).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^\.+/, '') || 'journal'
  const file = join(sets, `${name}-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}.db`)
  if (existsSync(file)) throw new JudgeError('a kept copy of that name and moment is there already')
  mkdirSync(sets, { recursive: true, mode: 0o700 })
  try {
    await backupTo(o.store, file)
    chmodSync(file, 0o600)
    const db = openRaw(file)
    let read: Pick<Manifest, 'schema' | 'entries' | 'sessions'>
    try {
      // Out of WAL mode, so that reading the copy later leaves nothing beside it.
      setPragma(db, 'journal_mode = DELETE')
      const one = (sql: string): number => Number((db.prepare(sql).get() as { c: number }).c)
      read = {
        schema: Number(pragmaValue(db, 'user_version')),
        entries: one('SELECT COUNT(*) AS c FROM nodes'),
        sessions: one('SELECT COUNT(DISTINCT session_key) AS c FROM nodes'),
      }
    } finally { db.close() }
    const manifest: Manifest = { made: now.toISOString(), store: resolve(o.store), ...read, bytes: statSync(file).size, sha256: await sha256Of(file) }
    writeFileSync(manifestOf(file), JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
    return { file, manifest }
  } catch (err) {
    for (const f of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`]) rmSync(f, { force: true })
    throw err
  }
}

const manifestOf = (file: string): string => file.replace(/\.db$/, '.json')

function readKept(file: string): KeptCopy {
  let manifest: Manifest | null = null
  try { manifest = JSON.parse(readFileSync(manifestOf(file), 'utf8')) as Manifest } catch { /* said below */ }
  if (typeof manifest?.sha256 !== 'string' || typeof manifest.store !== 'string' || typeof manifest.schema !== 'number' || typeof manifest.made !== 'string') {
    throw new JudgeError('a copy in the folder has no manifest that reads: make kept copies with the keep command')
  }
  return { file, manifest }
}

/** The kept copy at a path. */
export function keptCopyAt(file: string): KeptCopy {
  if (!file.endsWith('.db') || !existsSync(file)) throw new JudgeError('no kept copy at the path given')
  setsFolder(dirname(file))
  return readKept(resolve(file))
}

/** The kept copies of a folder, by name: of each store the newest, or those whose file name starts with a word of `only`. */
export function keptCopies(sets: string, only: readonly string[] = []): KeptCopy[] {
  const dir = setsFolder(sets)
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.db')).sort() : []
  const all = files.filter((f) => only.length === 0 || only.some((o) => f.startsWith(o))).map((f) => readKept(join(dir, f)))
  if (all.length === 0) throw new JudgeError('no kept copy there: make one with the keep command')
  if (only.length > 0) return all
  const newest = new Map<string, KeptCopy>()
  for (const c of all) {
    const held = newest.get(c.manifest.store)
    if (held === undefined || held.manifest.made < c.manifest.made) newest.set(c.manifest.store, c)
  }
  return all.filter((c) => newest.get(c.manifest.store) === c)
}

// ── The copy of a copy, and taking it back in time ────────────────────

/** A private copy of a kept copy, open in this build's own search. */
export interface Work {
  store: FlatStore
  db: Database
  /** The entries by when they reached the store, latest last; `rewindTo` takes from the end. */
  arrivals: Array<{ id: string; at: number }>
  /** The retired pointers by when they were retired, latest last. */
  retired: Array<{ id: string; at: number }>
  /** The moment the copy stands at; null is as it was kept. */
  at: number | null
  close: () => Promise<void>
}

/**
 * Copy a kept copy and open the copy. `migrated`: as this build opens the
 * store, its own migrations run on the private copy. `as kept`: the words
 * where they sat, for a judgement of a migration itself: this build opens no
 * store below its schema without migrating it, so the private copy alone is
 * marked as this build's schema and searched as it is; where a migration not
 * run made something the search reads, the search cannot run and the judge
 * says so.
 */
export async function workOn(kept: KeptCopy, how: 'migrated' | 'as kept'): Promise<Work> {
  if (kept.manifest.schema > SCHEMA_HEAD) throw new JudgeError('a kept copy is of a newer schema than this checkout reads')
  if (await sha256Of(kept.file) !== kept.manifest.sha256) throw new JudgeError('a kept copy is not the file its manifest describes: something wrote to it, so keep a new one')
  const copy = await copyStore(kept.file, 'tc-page-judge-')
  const onExit = (): void => copy.remove()
  process.once('exit', onExit)
  try {
    const raw = openRaw(copy.file)
    if (how === 'as kept') setPragma(raw, `user_version = ${String(SCHEMA_HEAD)}`)
    const db = openNodeSqlite(raw)
    const store = await FlatStore.open({ database: db, ownsDatabase: true, retentionInterval: 1_000_000_000 })
    // A private copy thrown away at the end: nothing waits for the disk.
    setPragma(raw, 'synchronous = OFF')
    const rows = db.prepare('SELECT node_id, created_at, metadata_json FROM nodes').all() as Array<{ node_id: string; created_at: number; metadata_json: string | null }>
    const arrivals: Work['arrivals'] = []
    const retired: Work['retired'] = []
    for (const r of rows) {
      const meta = parseMeta(r.metadata_json)
      const drained = meta?.['ingested_at']
      arrivals.push({ id: r.node_id, at: typeof drained === 'number' ? Math.max(drained, r.created_at) : r.created_at })
      const at = retiredAt(meta)
      if (at !== null) retired.push({ id: r.node_id, at })
    }
    arrivals.sort((a, b) => a.at - b.at)
    retired.sort((a, b) => a.at - b.at)
    return {
      store, db, arrivals, retired, at: null,
      close: async () => { try { await store.close() } finally { copy.remove(); process.removeListener('exit', onExit) } },
    }
  } catch (err) { copy.remove(); process.removeListener('exit', onExit); throw err }
}

function retiredAt(meta: Record<string, unknown> | null): number | null {
  const at = meta?.['superseded_at']
  const prior = meta?.['_superseded_prior']
  return typeof at === 'number' && prior !== null && typeof prior === 'object' ? at : null
}

/** A pointer's metadata as it stood before its last retirement (writer-heal.ts `retireMeta`, undone). */
export function beforeRetirement(meta: Record<string, unknown>): Record<string, unknown> {
  const { superseded_by: _by, superseded_at: _at, _superseded_prior: kept, ...rest } = meta
  const { prior, ...flags } = kept as Record<string, unknown>
  return { ...rest, ...flags, ...(prior !== undefined ? { _superseded_prior: prior } : {}) }
}

/**
 * Take a private copy back to a moment: what reached the store at it or later
 * leaves the store and its index, and a pointer retired at it or later is live
 * again. Only ever backwards. So a search "as of" a moment is the store's own
 * search and nothing is written a second time. What it cannot take back: what
 * retention shortened or removed, a text changed since, the registry of
 * sessions.
 */
export function rewindTo(w: Work, at: number): void {
  if (w.at !== null && at > w.at) throw new JudgeError('a copy is taken back in time, never forward')
  if (w.at === at) return
  w.db.transaction(() => {
    while (w.arrivals.length > 0 && w.arrivals.at(-1)!.at >= at) w.store.store.deleteNode(w.arrivals.pop()!.id)
    const read = w.db.prepare('SELECT metadata_json FROM nodes WHERE node_id = ?')
    const write = w.db.prepare('UPDATE nodes SET metadata_json = ? WHERE node_id = ?')
    const earlier: Work['retired'] = []
    while (w.retired.length > 0 && w.retired.at(-1)!.at >= at) {
      const { id } = w.retired.pop()!
      const row = read.get(id) as { metadata_json: string | null } | undefined
      if (row === undefined) continue
      let meta = parseMeta(row.metadata_json) ?? {}
      for (let then = retiredAt(meta); then !== null && then >= at; then = retiredAt(meta)) meta = beforeRetirement(meta)
      write.run(JSON.stringify(meta), id)
      const still = retiredAt(meta)
      if (still !== null) earlier.push({ id, at: still })
    }
    if (earlier.length > 0) w.retired = [...w.retired, ...earlier].sort((a, b) => a.at - b.at)
  })
  w.at = at
}
