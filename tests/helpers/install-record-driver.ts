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
 * transaction, after its write and before its COMMIT.
 */
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

if (process.env['KILL_AT'] === 'commit') {
  const exec = DatabaseSync.prototype.exec
  DatabaseSync.prototype.exec = function (this: DatabaseSync, sql: string) {
    if (sql === 'COMMIT') process.kill(process.pid, 'SIGKILL')
    return exec.call(this, sql)
  }
}

const { updateInstallState, recordCreatedFile, forgetCreatedFile } = await import('../../src/server/install-state.js')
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
