/**
 * Subprocess driver for the bindings proofs (tests/server/bindings-files.test.ts):
 * one real process writing bindings, so N of them contend as hooks and a
 * repoint do. argv: <barrierDir|-> <command> <args...>, commands:
 *   resolve <dir>...                 resolveStoreName for each directory
 *   publish <fp>=<store>...          publishFirstBinding for each pair
 *   carry <pred> <fp>=<store>...     each a carried-forward binding from <pred>
 *   repoint <from> <to>              repointBindings
 * Prints one JSON array of results. KILL_AT kills the process with SIGKILL
 * at one step of a write (after-temp, after-link, before-unlink,
 * mid-repoint), by wrapping node:fs before bindings.ts is loaded.
 */
import { existsSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createRequire, syncBuiltinESMExports } from 'node:module'

const require = createRequire(import.meta.url)
const fs = require('node:fs') as typeof import('node:fs')
const die = (): never => { process.kill(process.pid, 'SIGKILL'); throw new Error('unreachable') }
const killAt = process.env['KILL_AT']
if (killAt === 'after-temp') {
  const link = fs.linkSync
  fs.linkSync = ((a: string, b: string) => { die(); link(a, b) }) as typeof fs.linkSync
} else if (killAt === 'after-link') {
  const link = fs.linkSync
  fs.linkSync = ((a: string, b: string) => { link(a, b); die() }) as typeof fs.linkSync
} else if (killAt === 'before-unlink') {
  const unlink = fs.unlinkSync
  fs.unlinkSync = ((p: string) => { if (basename(String(p)).startsWith('.tmp-')) die(); unlink(p) }) as typeof fs.unlinkSync
} else if (killAt === 'mid-repoint') {
  const rename = fs.renameSync
  let n = 0
  fs.renameSync = ((a: string, b: string) => { rename(a, b); if (++n === 3) die() }) as typeof fs.renameSync
}
syncBuiltinESMExports()

const { resolveStoreName, publishFirstBinding, repointBindings } = await import('../../src/server/bindings.js')

const [barrierDir, command, ...args] = process.argv.slice(2)
if (barrierDir && barrierDir !== '-') {
  writeFileSync(join(barrierDir, `ready-${process.pid}`), '')
  const goFile = join(barrierDir, 'go')
  const deadline = Date.now() + 60_000
  while (!existsSync(goFile)) {
    if (Date.now() > deadline) throw new Error('barrier go-file never appeared')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2)
  }
}

const pairs = (list: string[]): [string, string][] => list.map((p) => p.split('=') as [string, string])
const out: unknown[] = []
if (command === 'resolve') {
  for (const dir of args) out.push(resolveStoreName(dir).storeName)
} else if (command === 'publish') {
  for (const [fp, store] of pairs(args)) out.push(publishFirstBinding(fp, store).store)
} else if (command === 'carry') {
  const [pred, ...rest] = args
  for (const [fp, store] of pairs(rest)) out.push(publishFirstBinding(fp, store, [pred!]).store)
} else if (command === 'repoint') {
  out.push(repointBindings(args[0]!, args[1]!))
} else {
  throw new Error(`unknown command ${command}`)
}
process.stdout.write(JSON.stringify(out))
