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
// LINK_FAIL=<code>: this filesystem has no hard links (link fails with that code).
if (process.env['LINK_FAIL']) {
  const code = process.env['LINK_FAIL']
  fs.linkSync = (() => { throw Object.assign(new Error(`${code}: link`), { code }) }) as typeof fs.linkSync
}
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
// PAUSE_DIR: before the first link (or, with no hard links, the exclusive
// create) of a binding file, say so (<dir>/paused) and wait for
// <dir>/resume: the moment between a resolver's read and its publish.
// PAUSE_AT=readdir pauses after a repoint's first listing of the directory instead.
const pauseDir = process.env['PAUSE_DIR']
const waitHere = (): void => {
  writeFileSync(join(pauseDir!, 'paused'), '')
  const deadline = Date.now() + 30_000
  while (!existsSync(join(pauseDir!, 'resume')) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5)
}
if (pauseDir && process.env['PAUSE_AT'] === 'readdir') {
  const readdir = fs.readdirSync
  let paused = false
  fs.readdirSync = ((p: string, ...rest: unknown[]) => {
    const out = (readdir as (...a: unknown[]) => unknown)(p, ...rest)
    if (!paused && String(p).endsWith('.d') && new Error().stack?.includes('repointBindings')) { paused = true; waitHere() }
    return out
  }) as typeof fs.readdirSync
} else if (pauseDir && process.env['PAUSE_AT'] === 'open3') {
  // Before the third open of a binding file (the lookup, the read after the link, then the side-file's own look): between a writer's read that
  // judged it damaged and its side-file's own look.
  const open = fs.openSync
  let opens = 0
  fs.openSync = ((p: string, ...rest: unknown[]) => {
    if (/[0-9a-f]{16}\.json$/.test(String(p)) && ++opens === 3) waitHere()
    return (open as (...a: unknown[]) => number)(p, ...rest)
  }) as typeof fs.openSync
} else if (pauseDir && process.env['PAUSE_AT'] === 'judge') {
  // Before a side-file's own look at the file it judged (its inode and bytes checked again).
  const open = fs.openSync
  let paused = false
  fs.openSync = ((p: string, ...rest: unknown[]) => {
    if (!paused && new Error().stack?.includes('judgeNow')) { paused = true; waitHere() }
    return (open as (...a: unknown[]) => number)(p, ...rest)
  }) as typeof fs.openSync
} else if (pauseDir && process.env['PAUSE_AT'] === 'write') {
  // Before the first write into a binding file created in place (no hard links).
  const open = fs.openSync
  const write = fs.writeSync
  const watched = new Set<number>()
  let paused = false
  fs.openSync = ((p: string, ...rest: unknown[]) => {
    const fd = (open as (...a: unknown[]) => number)(p, ...rest)
    if (/[0-9a-f]{16}\.json$/.test(String(p))) watched.add(fd)
    return fd
  }) as typeof fs.openSync
  fs.writeSync = ((fd: number, ...rest: unknown[]) => {
    if (!paused && watched.has(fd)) { paused = true; waitHere() }
    return (write as (...a: unknown[]) => number)(fd, ...rest)
  }) as typeof fs.writeSync
} else if (pauseDir) {
  const link = fs.linkSync
  let paused = false
  fs.linkSync = ((a: string, b: string) => {
    if (!paused && /[0-9a-f]{16}\.json$/.test(String(b))) { paused = true; waitHere() }
    link(a, b)
  }) as typeof fs.linkSync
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
