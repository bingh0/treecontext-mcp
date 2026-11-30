/**
 * Subprocess driver for the install record proofs
 * (tests/server/install-state.test.ts): one real process changing install's
 * record the way install, uninstall and `config tool-approvals` do, so N of
 * them contend. argv: <barrierDir|-> <worker number> <updates>. Each update
 * is one of the record's coupled changes, chosen by its number: the
 * approvals choice on or off for a client (unknown cleared with it), a file
 * recorded as created or forgotten, Codex's hooks recorded or removed with
 * the wired list beside them. Prints the list of what it did, in order.
 * KILL_AT=commit kills the process with SIGKILL inside its first
 * transaction, after its write and before its COMMIT (self-kill.ts: an
 * abrupt end on every system, read by the tests on each as it shows there).
 */
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { createRequire, syncBuiltinESMExports } from 'node:module'
import { selfKill } from './self-kill.js'

if (process.env['KILL_AT'] === 'commit' || process.env['KILL_AT'] === 'spill') {
  const exec = DatabaseSync.prototype.exec
  const spill = process.env['KILL_AT'] === 'spill'
  DatabaseSync.prototype.exec = function (this: DatabaseSync, sql: string) {
    if (sql === 'COMMIT') {
      // spill: enough pages written past a one-page cache that the database
      // file itself holds them, so the journal left behind is a hot one.
      if (spill) exec.call(this, 'PRAGMA cache_size = 1; CREATE TABLE spill (x); WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 5000) INSERT INTO spill SELECT randomblob(200) FROM c')
      selfKill()
    }
    return exec.call(this, sql)
  }
}
// PAUSE_DIR: after a rename onto or away from install-state.db lands, say so
// (<dir>/paused) and wait for <dir>/resume: the moment a reader may come.
if (process.env['PAUSE_DIR']) {
  const pause = process.env['PAUSE_DIR']
  const require = createRequire(import.meta.url)
  const fs = require('node:fs') as typeof import('node:fs')
  const rename = fs.renameSync
  const link = fs.linkSync
  let done = false
  const wait = (): void => {
    done = true
    writeFileSync(join(pause, 'paused'), '')
    const deadline = Date.now() + 30_000
    while (!existsSync(join(pause, 'resume')) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
  }
  // PAUSE_AT=before-move: just before the name is moved aside (a rename of
  // install-state.db to its .corrupt- backup), the moment after this repair judged
  // the record corrupt and before it acts on that judgement.
  // PAUSE_AT=before-swap: just before the fresh record takes the database's
  // name (a rename or a link onto it); otherwise just after the first rename
  // onto or away from that name.
  const beforeSwap = process.env['PAUSE_AT'] === 'before-swap'
  const beforeMove = process.env['PAUSE_AT'] === 'before-move'
  const moving = (a: string, b: string): boolean => String(a).endsWith('install-state.db') && String(b).includes('.corrupt-')
  const swapping = (a: string, b: string): boolean => String(a).includes('.fresh-') && String(b).endsWith('install-state.db')
  fs.renameSync = ((a: string, b: string) => {
    if (!done && beforeSwap && swapping(a, b)) wait()
    if (!done && beforeMove && moving(a, b)) wait()
    rename(a, b)
    if (!done && !beforeSwap && !beforeMove && (String(a).endsWith('install-state.db') || String(b).endsWith('install-state.db'))) wait()
  }) as typeof fs.renameSync
  fs.linkSync = ((a: string, b: string) => {
    if (!done && beforeSwap && swapping(a, b)) wait()
    link(a, b)
  }) as typeof fs.linkSync
  syncBuiltinESMExports()
}

const { updateInstallState, recordCreatedFile, forgetCreatedFile, repairInstallState } = await import('../../src/server/install-state.js')
const { recordApprovalsChoice } = await import('../../src/server/tool-approvals.js')

const [barrierDir, workerArg, countArg] = process.argv.slice(2)
const worker = Number(workerArg)
const count = Number(countArg)
if (barrierDir && barrierDir !== '-') {
  writeFileSync(join(barrierDir, `ready-${process.pid}`), '')
  const goFile = join(barrierDir, 'go')
  const deadline = Date.now() + 60_000
  while (!existsSync(goFile)) {
    if (Date.now() > deadline) throw new Error('barrier go-file never appeared')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2)
  }
}

if (workerArg === 'repair') {
  process.stdout.write(JSON.stringify([repairInstallState()]))
  process.exit(0)
}
const clients = ['claude', 'codex', 'agy'] as const
const done: string[] = []
for (let i = 0; i < count; i++) {
  const kind = i % 4
  if (kind === 0) {
    const client = clients[(worker + i) % 3]!
    const choice = (i >> 2) % 2 === 0 ? 'off' : 'on'
    recordApprovalsChoice([client], choice, 'config')
    done.push(`approvals ${client} ${choice}`)
  } else if (kind === 1) {
    recordCreatedFile(`/w${worker}/f${i}`)
    done.push(`created /w${worker}/f${i}`)
  } else if (kind === 2) {
    // The file recorded two updates ago is forgotten every other time.
    if ((i >> 2) % 2 === 0) { forgetCreatedFile(`/w${worker}/f${i - 1}`); done.push(`forgot /w${worker}/f${i - 1}`) } else done.push('kept')
  } else {
    // Codex's hooks and the wired list beside them, as recordCodexHooks changes them: one transaction.
    const file = `/codex${worker}/hooks.json`
    const commands = (i >> 2) % 2 === 0 ? [`cmd-${worker}-${i}`] : []
    updateInstallState((state) => {
      const wired = new Set(state.codexWired ?? [])
      if (commands.length === 0) wired.delete(file); else wired.add(file)
      if (wired.size > 0) state.codexWired = [...wired].sort(); else delete state.codexWired
      if (commands.length === 0) { if (state.codexHooks?.file === file) delete state.codexHooks }
      else state.codexHooks = { file, commands, at: new Date().toISOString() }
      return state
    })
    done.push(commands.length ? `hooks ${file} ${commands[0]}` : `unhooked ${file}`)
  }
}
process.stdout.write(JSON.stringify(done))
