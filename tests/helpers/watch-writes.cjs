'use strict'
/**
 * Preloaded into the real CLI (`NODE_OPTIONS=--require <this file>`): says how
 * each file is changed, as a hook or a client reading it at that moment would
 * meet it. One JSON line a change, appended to the file TC_WATCH_WRITES names:
 *
 * - `{ how: 'in-place', path, there }`: the file is opened for writing under
 *   its own name; where it was `there`, a reader can find it cut short.
 * - `{ how: 'rename', path, there }`: another file takes its name; `there` is
 *   whether something had that name until then, so false over a file that was
 *   installed before means a reader could find it gone.
 *
 * It changes nothing of what the calls do.
 */
const fs = require('node:fs')
const { syncBuiltinESMExports } = require('node:module')

const log = process.env.TC_WATCH_WRITES
const { writeFileSync, renameSync, existsSync, openSync, writeSync, closeSync } = fs
const say = (how, path) => {
  const line = JSON.stringify({ how, path: String(path), there: existsSync(path) }) + '\n'
  const fd = openSync(log, 'a')
  try { writeSync(fd, line) } finally { closeSync(fd) }
}
if (log) {
  fs.writeFileSync = (path, ...rest) => {
    if (typeof path === 'string') say('in-place', path)
    return writeFileSync(path, ...rest)
  }
  fs.renameSync = (from, to) => {
    say('rename', to)
    return renameSync(from, to)
  }
  syncBuiltinESMExports()
}
