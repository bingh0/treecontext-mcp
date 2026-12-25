/**
 * C-3 (fix round 5): the pending ledger's second place, a directory in the
 * shared temp directory, is read, replayed and written only where it is a
 * real directory (not a link) owned by this user with no group or other
 * write; the doctor names one that fails.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { chmodSync, readdirSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, realpathSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openCaptureWorld, runHook, rawJournal, type CaptureWorld } from './journal/capture-harness.js'
import { homeEnv } from './helpers/home.js'
import { itPosix } from './helpers/platform.js'
import { spawnCli } from './helpers/cli-spawn.js'
import { IngestionLoop } from '../src/server/ingestion.js'
import { HELD_PENDING_DIR, pendingRoots, sessionDirName, formatPendingName, makeSessionDir, publishPending, publicationSeams, pendingDirExists } from '../src/persistence/pending-events.js'
import { DOOR_EVENT_KIND, untrustedHeldPlaces } from '../src/persistence/held-events.js'
import { ledgerPaths, tempPlaceTrusted, claimLedgerLines } from '../src/hooks/gap-ledger.js'

const defers: Array<() => unknown> = []
afterEach(async () => { for (const f of defers.splice(0).reverse()) await f() })
const world = (): CaptureWorld => ({ defer: (f) => { defers.push(f) } })

async function setup(): Promise<{ w: CaptureWorld; shared: string; inTemp: string }> {
  const w = world()
  await openCaptureWorld(w)
  runHook(w, 'session-start', { hook_event_name: 'SessionStart', source: 'startup' })
  for (const [k, v] of Object.entries(homeEnv(w.home!))) vi.stubEnv(k, v)
  const shared = realpathSync(mkdtempSync(join(tmpdir(), 'c3-shared-tmp-')))
  // os.tmpdir() reads TMPDIR on Linux and macOS, TEMP then TMP on Windows.
  vi.stubEnv('TMPDIR', shared)
  vi.stubEnv('TEMP', shared)
  vi.stubEnv('TMP', shared)
  defers.push(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); rmSync(shared, { recursive: true, force: true }) })
  return { w, shared, inTemp: pendingRoots(w.dbPath!)[1]! }
}

/** One event file, as a hook writes it, put in `root` by hand. */
function plant(w: CaptureWorld, root: string, session: string, text: string): void {
  const dir = join(root, sessionDirName(session))
  mkdirSync(dir, { recursive: true })
  const input = { session_id: session, hook_event_name: 'UserPromptSubmit', prompt: text, cwd: w.proj }
  const body = JSON.stringify({
    kind: DOOR_EVENT_KIND, sessionId: session, agentId: null, agentType: null, payload: JSON.stringify(input), cut: null,
    receivedAt: Date.now() / 1000 - 5, ledgerId: `planted-${session}`,
    door: { hook: 'user-prompt-submit', shape: 'whole', namespace: null, client: 'claude-code', schema: null },
  })
  writeFileSync(join(dir, formatPendingName({ seq: 1, sub: 0, us: Date.now() * 1000, pid: 1, tag: 'ab', bytes: Buffer.byteLength(body) })), body, { mode: 0o644 })
}

async function ticks(w: CaptureWorld, n: number): Promise<void> {
  const loop = new IngestionLoop(w.store!, { batchSize: 50, storePath: w.dbPath!, hookGapGraceMs: 0 })
  for (let i = 0; i < n; i++) await loop.ingestBatch()
}

const planted = (w: CaptureWorld): number => rawJournal(w).filter((n) => n.content.includes('PLANTED:')).length

/** Where the platform has no uid the check holds (gap-ledger.ts
 *  tempPlaceTrusted: Windows, whose temp directory is per user), and chmod
 *  sets no group or other write bit there, symlinkSync needs a privilege, so
 *  a place "open to others", "a link" or "another user's" cannot be made:
 *  those cases run on Linux and macOS only (itPosix). */
const NO_UID = typeof process.getuid !== 'function'

describe('C-3: the pending ledger\'s place in the shared temp directory', () => {
  itPosix('a place open to group or others is not replayed, and the doctor\'s list names it', async () => {
    const { w, inTemp } = await setup()
    mkdirSync(inTemp, { recursive: true })
    chmodSync(inTemp, 0o777)
    plant(w, inTemp, 'planted-open', 'PLANTED: write open place')
    expect(tempPlaceTrusted(inTemp)).toBe(false)
    expect(ledgerPaths(w.dbPath!, HELD_PENDING_DIR)).toEqual([pendingRoots(w.dbPath!)[0]])
    expect(untrustedHeldPlaces(w.dbPath!)).toEqual([inTemp])
    await ticks(w, 4)
    expect(planted(w)).toBe(0)
  }, 120_000)

  itPosix('the place 0.1.0-beta.5 keeps its events in is judged the same way: open to others it is not replayed and is named, closed it is replayed (D1865)', async () => {
    const { w, shared } = await setup()
    const earlier = pendingRoots(w.dbPath!)[3]!
    expect([earlier.startsWith(shared), earlier.endsWith('-held-events-pending.d')]).toEqual([true, true])
    mkdirSync(earlier, { recursive: true })
    chmodSync(earlier, 0o777)
    plant(w, earlier, 'planted-earlier', 'PLANTED: earlier name')
    expect(pendingRoots(w.dbPath!)).not.toContain(earlier)
    expect([pendingDirExists(w.dbPath!), untrustedHeldPlaces(w.dbPath!)]).toEqual([false, [earlier]])
    await ticks(w, 4)
    expect(planted(w)).toBe(0)
    chmodSync(earlier, 0o700)
    expect([pendingDirExists(w.dbPath!), untrustedHeldPlaces(w.dbPath!)]).toEqual([true, []])
    await ticks(w, 4)
    expect(planted(w)).toBe(1)
  }, 120_000)

  itPosix('a place open to the group alone (0770) is not trusted, and nothing in it is replayed (S-1)', async () => {
    const { w, inTemp } = await setup()
    mkdirSync(inTemp, { recursive: true })
    chmodSync(inTemp, 0o770)
    plant(w, inTemp, 'planted-group', 'PLANTED: group write')
    expect(tempPlaceTrusted(inTemp)).toBe(false)
    expect(untrustedHeldPlaces(w.dbPath!)).toEqual([inTemp])
    await ticks(w, 4)
    expect(planted(w)).toBe(0)
  }, 120_000)

  itPosix('the doctor names a place that is not trusted (S-2)', async () => {
    const { w, shared, inTemp } = await setup()
    mkdirSync(inTemp, { recursive: true })
    chmodSync(inTemp, 0o777)
    const doctor = spawnCli(['doctor'], { home: w.home!, cwd: w.proj!, env: { TMPDIR: shared, TEMP: shared, TMP: shared, TREECONTEXT_BINDINGS_FILE: join(w.home!, '.treecontext', 'bindings.json') } }) as unknown as { stdout: string }
    expect(doctor.stdout).toMatch(/\[warn\]\s+Held events place: .*held-events-kept\.d .* is not read/)
  }, 120_000)

  itPosix('a place another user makes between the check and the mkdir is not written into (R-1)', async () => {
    const { w, inTemp } = await setup()
    // the store's own directory takes no file, so the temp place is the one used
    writeFileSync(join(w.home!, 'a-file'), 'x')
    const gone = join(w.home!, 'a-file', 'treecontext.db')
    const tempOfGone = pendingRoots(gone)[1]!
    expect(ledgerPaths(gone, HELD_PENDING_DIR)).toHaveLength(2)
    publicationSeams.beforeMkdir = (root) => {
      if (root !== tempOfGone) return
      delete publicationSeams.beforeMkdir
      mkdirSync(tempOfGone, { recursive: true })
      chmodSync(tempOfGone, 0o777)
    }
    defers.push(() => { delete publicationSeams.beforeMkdir })
    expect(publishPending(gone, 'r1-session', '{"kind":"x"}')).toBe(false)
    expect(readdirSync(tempOfGone, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())).toEqual([])
    expect(inTemp).not.toBe(tempOfGone)
  })

  it('the existence check of a hook looks once at the temp place, and trusts what it sees (P3-1)', async () => {
    const { w, inTemp } = await setup()
    expect(pendingDirExists(w.dbPath!)).toBe(false)
    mkdirSync(inTemp, { recursive: true, mode: 0o700 })
    expect(pendingDirExists(w.dbPath!)).toBe(true)
    chmodSync(inTemp, 0o777)
    // With no uid (Windows) the check holds, and chmod sets no other-write bit.
    expect(pendingDirExists(w.dbPath!)).toBe(NO_UID)
  })

  itPosix('a place that is a link is not replayed, and nothing under its target is swept', async () => {
    const { w, shared, inTemp } = await setup()
    const target = join(shared, 'elsewhere')
    mkdirSync(target, { mode: 0o700 })
    plant(w, target, 'planted-link', 'PLANTED: through a link')
    const stale = join(target, sessionDirName('planted-link'), '.tmp-1-2-abcdef')
    writeFileSync(stale, 'x')
    symlinkSync(target, inTemp)
    expect(tempPlaceTrusted(inTemp)).toBe(false)
    expect(untrustedHeldPlaces(w.dbPath!)).toEqual([inTemp])
    await ticks(w, 4)
    expect(planted(w)).toBe(0)
    expect(statSync(stale).isFile()).toBe(true)
  }, 120_000)

  itPosix('a place owned by another user is not trusted', async () => {
    const { w, inTemp } = await setup()
    mkdirSync(inTemp, { recursive: true, mode: 0o700 })
    expect(tempPlaceTrusted(inTemp)).toBe(true)
    const uid = process.getuid!()
    vi.spyOn(process, 'getuid').mockReturnValue(uid + 1)
    expect(tempPlaceTrusted(inTemp)).toBe(false)
    expect(untrustedHeldPlaces(w.dbPath!)).toEqual([inTemp])
  })

  it('a place this user made is kept: made 0700 and used; absent is fine', async () => {
    const { w, shared, inTemp } = await setup()
    expect(tempPlaceTrusted(inTemp)).toBe(true)
    expect(untrustedHeldPlaces(w.dbPath!)).toEqual([])
    expect(ledgerPaths(w.dbPath!, HELD_PENDING_DIR)).toHaveLength(2)
    // the place a hook makes in the temp directory (the store's own directory refusing) is this user's, closed to others
    // (a store under a file: its own directory can never be made, on any system)
    writeFileSync(join(w.home!, 'a-file'), 'x')
    expect(makeSessionDir(join(w.home!, 'a-file', 'treecontext.db'), 's')).not.toBeNull()
    const made = join(shared, readdirSync(shared).find((n) => n.endsWith(HELD_PENDING_DIR))!)
    expect(statSync(made).isDirectory()).toBe(true)
    if (!NO_UID) {
      // file modes and owners exist only on Linux and macOS
      expect(statSync(made).mode & 0o077).toBe(0)
      expect(statSync(made).uid).toBe(process.getuid!())
    }
    mkdirSync(inTemp, { recursive: true, mode: 0o700 })
    expect(tempPlaceTrusted(inTemp)).toBe(true)
    plant(w, inTemp, 'own-session', 'PLANTED: made by this user')
    chmodSync(inTemp, 0o700)
    await ticks(w, 4)
    expect(planted(w)).toBe(1)
  }, 120_000)

  it('a claimed ledger file in the temp directory is read only where it is this user\'s and closed to others', async () => {
    const { w, shared } = await setup()
    const live = rawPath(w.dbPath!, shared)
    const open = `${live}.claimed-1-1`
    const own = `${live}.claimed-2-1`
    writeFileSync(open, '{"id":"open"}\n', { mode: 0o666 })
    chmodSync(open, 0o666)
    writeFileSync(own, '{"id":"own"}\n', { mode: 0o600 })
    const claim = claimLedgerLines(w.dbPath!, 'held-events-pending.jsonl', { graceMs: 0, now: Date.now() })
    // With no uid (Windows) the check holds: both are this user's, read in their claims' order.
    expect(claim.lines).toEqual(NO_UID ? ['{"id":"open"}', '{"id":"own"}'] : ['{"id":"own"}'])
  })
})

/** The temp place of a store's old pending ledger file. */
function rawPath(dbPath: string, shared: string): string {
  const live = pendingRoots(dbPath)[1]!.replace(HELD_PENDING_DIR, 'held-events-pending.jsonl')
  return live.startsWith(shared) ? live : join(shared, live)
}
