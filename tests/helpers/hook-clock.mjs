// A hook's clock for a binding that names the moment a hook received its
// event (D653): loaded into a hook process with `--import` (through
// NODE_OPTIONS) where TC_HOOK_CLOCK_AT is set, it makes Date.now read
// TC_HOOK_CLOCK_AT (unix seconds) at the moment the hook's read of its stdin
// returns, the event's receipt, and run on from there at the real pace. The
// hook's own code is untouched; only the clock it reads is set. Plain
// JavaScript, so it loads before tsx does.
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'

const at = Number(process.env.TC_HOOK_CLOCK_AT)
if (Number.isFinite(at) && at > 0) {
  const realNow = Date.now.bind(Date)
  let offset = at * 1000 - realNow()
  const read = fs.readFileSync
  fs.readFileSync = function readFileSync(path, ...rest) {
    const out = read.call(this, path, ...rest)
    // fd 0: the payload the client handed the hook.
    if (path === 0) offset = at * 1000 - realNow()
    return out
  }
  syncBuiltinESMExports()
  Date.now = () => realNow() + offset
}
