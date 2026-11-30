#!/usr/bin/env node
// Mutation check: a green test counts only if a doctored source turns it red.
//
// The table is every tests/mutants/*.json file (a unit adds a file of its
// own, so two branches never edit one file): one row per mutant, naming the source
// file, the exact text to find (once) and its replacement, and the TARGET
// that must turn red: a test file, and optionally a `-t` name filter.
//
// How it runs (gct-build-notes: target-only mutants; and the owner's two
// rules of 2026-11-24, "profile the ladder as it runs" and "stop on the
// first failure and fix"):
//   - Each mutant runs against its target only, never the whole suite.
//   - Each distinct target runs once UNMUTATED first, as a control: it must
//     be green, and its time is the yardstick for the mutants aimed at it.
//   - Cheapest targets first (by the last run's times, else table order), so
//     a survivor shows early.
//   - It STOPS at the first mutant that is not RED: a SURVIVOR (the target
//     stayed green), or UNCLEAR (the target timed out, ran no test, or the
//     mutant no longer applies). Fix the binding or the row, then run again;
//     mutants already RED against an unchanged source file and target are
//     skipped (--all runs them again). --keep-going reads the whole table.
//   - Every run prints its time as it ends and appends it to the times file;
//     the end of the run names the slow targets and what they cost.
//   - One mutant at a time: it edits the working tree. Run it in a clean
//     checkout or worktree; it refuses a file with uncommitted changes, and
//     restores every file it touches, also on Ctrl-C.
//
// What a row depends on (scripts/mutation-deps.mjs has the rule): its source
// file, its target test file, and the step and harness files the target
// imports: a charter shard's steps (tests/journal/steps/*.steps.ts) and the
// harness beside them (tests/journal/*.ts, one hop), a design-tier target's
// steps likewise. `--changed` selects a row when any of them changed, and the
// stamp of a row cached RED covers all of them: weaken a step and the row runs again.
//
// usage: node scripts/mutation-check.mjs [--keep-going] [--all] [--changed <git-ref>]
//                                        [--list] [--slow <seconds>] [name ...]
//   --changed <ref>  only mutants whose source file, target file, or a file the target depends on differs from <ref>
//   --changed-files <a,b,...>  the same selection from a given list of changed paths (for the selection's test)
//   --list           print the selection and its order, run nothing
//   --slow <s>       a control slower than this is reported as a slow target (default 30)
// Exit: 0 every selected mutant RED; 1 a survivor or an unclear verdict; 2 usage or table error.
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync, readdirSync } from 'node:fs'
import { spawnSync, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { targetDependencies } from './mutation-deps.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
process.chdir(root)
const TABLE = 'tests/mutants'
const STATE_DIR = 'node_modules/.cache/mutation-check'
const TIMES = join(STATE_DIR, 'times.ndjson')
const DONE = join(STATE_DIR, 'red.json')
const scale = Number(process.env.ABDD_TIME_SCALE || 1) || 1

const args = process.argv.slice(2)
const flag = (name) => { const i = args.indexOf(name); if (i < 0) return false; args.splice(i, 1); return true }
const value = (name) => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; if (v === undefined) usage(`${name} needs a value`); args.splice(i, 2); return v }
function usage(msg) { console.error(msg); process.exit(2) }
const keepGoing = flag('--keep-going')
const runAll = flag('--all')
const listOnly = flag('--list')
const changedRef = value('--changed')
const changedList = value('--changed-files')
const slowAt = Number(value('--slow') ?? 30)
const names = args
if (names.some((n) => n.startsWith('--'))) usage(`unknown option ${names.find((n) => n.startsWith('--'))}`)

const table = readdirSync(TABLE).filter((f) => f.endsWith('.json')).sort()
  .flatMap((f) => JSON.parse(readFileSync(join(TABLE, f), 'utf8')).map((m) => ({ ...m, from: f })))
const seen = new Set()
for (const m of table) {
  for (const k of ['name', 'file', 'find', 'replace', 'test']) if (typeof m[k] !== 'string' || m[k] === '') usage(`${TABLE}/${m.from}: a row lacks "${k}": ${JSON.stringify(m).slice(0, 120)}`)
  if (seen.has(m.name)) usage(`${TABLE}/${m.from}: two rows are named "${m.name}"`)
  seen.add(m.name)
  if (m.find === m.replace) usage(`${TABLE}/${m.from}: "${m.name}" replaces its text with itself`)
}
for (const n of names) if (!seen.has(n)) usage(`no mutant is named "${n}"`)

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16)
const targetKey = (m) => `${m.test}${m.filter ? ` -t ${JSON.stringify(m.filter)}` : ''}`
const depsOf = (m) => targetDependencies(m.test)
const stamp = (m) => existsSync(m.file) && existsSync(m.test)
  ? sha([m.find, m.replace, m.filter ?? '', readFileSync(m.file, 'utf8'), readFileSync(m.test, 'utf8'), ...depsOf(m).map((d) => `${d}\n${readFileSync(d, 'utf8')}`)].join('\0'))
  : 'missing'

mkdirSync(STATE_DIR, { recursive: true })
const done = existsSync(DONE) ? JSON.parse(readFileSync(DONE, 'utf8')) : {}
const lastTime = {}
if (existsSync(TIMES)) {
  for (const line of readFileSync(TIMES, 'utf8').split('\n')) {
    if (!line) continue
    try { const r = JSON.parse(line); if (r.kind === 'control') lastTime[r.target] = r.seconds } catch { /* a torn line */ }
  }
}

let selected = table.filter((m) => names.length === 0 || names.includes(m.name))
if (changedRef || changedList !== null) {
  const changed = new Set(changedList !== null ? changedList.split(',').filter(Boolean)
    : execFileSync('git', ['diff', '--name-only', changedRef], { encoding: 'utf8' }).split('\n').filter(Boolean))
  selected = selected.filter((m) => changed.has(m.file) || changed.has(m.test) || depsOf(m).some((d) => changed.has(d)))
}
const skipped = []
if (!runAll) {
  selected = selected.filter((m) => { if (done[m.name] === stamp(m)) { skipped.push(m.name); return false } return true })
}
// Cheapest target first; a target never timed goes after the timed ones, in table order.
selected = selected
  .map((m, i) => ({ m, i, t: lastTime[targetKey(m)] ?? Number.MAX_SAFE_INTEGER }))
  .sort((a, b) => a.t - b.t || a.i - b.i)
  .map((x) => x.m)

console.log(`mutation check: ${selected.length} of ${table.length} mutants selected${skipped.length ? `, ${skipped.length} already RED on unchanged files (--all runs them)` : ''}; one at a time; ${keepGoing ? 'reading the whole selection' : 'stopping at the first that is not RED'}; time scale ${scale}`)
if (listOnly) {
  // One write, and the exit only once it is flushed: process.exit() right
  // after console.log drops what a full pipe has not taken yet, and a pipe
  // can be as small as one page when the machine holds many (the full suite
  // saw this list arrive short: 133 of 165 lines).
  const list = selected.map((m) => `  ${m.name}  ->  ${targetKey(m)}${lastTime[targetKey(m)] !== undefined ? `  (control ${lastTime[targetKey(m)]} s last time)` : ''}\n`).join('')
  // (A reader that closes early, `| head`, ends the list quietly.)
  process.stdout.on('error', () => process.exit(0))
  await new Promise((flushed) => process.stdout.write(list, flushed))
  process.exit(0)
}
if (selected.length === 0) process.exit(0)

const dirty = execFileSync('git', ['status', '--porcelain', '--', ...new Set(selected.map((m) => m.file))], { encoding: 'utf8' }).trim()
if (dirty) usage(`these files have uncommitted changes; commit them or set them aside first:\n${dirty}`)

let restore = null
const onSignal = () => { if (restore) restore(); process.exit(130) }
process.on('SIGINT', onSignal)
process.on('SIGTERM', onSignal)

/** One vitest run of a target. Verdict: green, red, or unclear with its reason. */
function runTarget(m, limitSeconds) {
  const cmd = ['vitest', 'run', m.test, ...(m.filter ? ['-t', m.filter] : [])]
  const started = Date.now()
  const r = spawnSync('npx', cmd, { encoding: 'utf8', timeout: limitSeconds * 1000, killSignal: 'SIGKILL', maxBuffer: 256 * 1024 * 1024 })
  const seconds = Math.round((Date.now() - started) / 100) / 10
  const out = (r.stdout ?? '') + (r.stderr ?? '')
  const tests = /^\s*Tests\s+(.*)$/m.exec(out)?.[1]?.trim() ?? ''
  const failed = Number(/(\d+) failed/.exec(tests)?.[1] ?? 0)
  const passed = Number(/(\d+) passed/.exec(tests)?.[1] ?? 0)
  let verdict
  if (r.error?.code === 'ETIMEDOUT' || r.signal === 'SIGKILL') verdict = { kind: 'unclear', why: `timed out at ${limitSeconds} s` }
  else if (tests === '' || failed + passed === 0) verdict = { kind: 'unclear', why: 'ran no test (a filter that matches nothing, or a file that did not load)' }
  else if (failed > 0) verdict = { kind: 'red' }
  else if (r.status === 0) verdict = { kind: 'green' }
  else verdict = { kind: 'unclear', why: `exit ${r.status} with no failed test` }
  const firstFailure = /^\s*(?:FAIL|×)\s+(.*)$/m.exec(out)?.[1]?.trim().slice(0, 160) ?? ''
  return { seconds, tests, verdict, firstFailure, out }
}
const record = (row) => appendFileSync(TIMES, JSON.stringify({ at: new Date().toISOString(), ...row }) + '\n')

const controls = new Map()
const rows = []
let stoppedAt = null
for (const [n, m] of selected.entries()) {
  const key = targetKey(m)
  const tag = `[${n + 1}/${selected.length}] ${m.name}`
  if (!existsSync(m.file) || !existsSync(m.test)) {
    rows.push({ m, verdict: 'UNCLEAR', why: `${existsSync(m.file) ? m.test : m.file} does not exist` })
  } else {
    if (!controls.has(key)) {
      const c = runTarget(m, 900 * scale)
      controls.set(key, c)
      record({ kind: 'control', target: key, seconds: c.seconds, verdict: c.verdict.kind })
      console.log(`  control  ${c.seconds} s  ${c.verdict.kind.toUpperCase()}  ${key}  (${c.tests})${c.seconds > slowAt ? '  SLOW TARGET' : ''}`)
    }
    const control = controls.get(key)
    const src = readFileSync(m.file, 'utf8')
    const count = src.split(m.find).length - 1
    if (control.verdict.kind !== 'green') {
      rows.push({ m, verdict: 'UNCLEAR', why: `its target is not green unmutated (${control.verdict.why ?? control.firstFailure})` })
    } else if (count !== 1) {
      rows.push({ m, verdict: 'UNCLEAR', why: `its text is found ${count} times in ${m.file}, not once: the row is stale` })
    } else {
      restore = () => writeFileSync(m.file, src)
      let r
      try {
        writeFileSync(m.file, src.replace(m.find, () => m.replace))
        // The mutant gets three times its control's time, and never less than a minute.
        r = runTarget(m, Math.max(60, Math.ceil(control.seconds * 3)) * scale)
      } finally { restore(); restore = null }
      const verdict = r.verdict.kind === 'red' ? 'RED' : r.verdict.kind === 'green' ? 'SURVIVOR' : 'UNCLEAR'
      rows.push({ m, verdict, why: r.verdict.why ?? '', seconds: r.seconds, control: control.seconds, tests: r.tests, firstFailure: r.firstFailure })
      record({ kind: 'mutant', name: m.name, target: key, seconds: r.seconds, verdict })
      if (verdict === 'RED') { done[m.name] = stamp(m); writeFileSync(DONE, JSON.stringify(done, null, 1)) }
    }
  }
  const row = rows.at(-1)
  console.log(`${tag}: ${row.verdict}${row.seconds !== undefined ? `  ${row.seconds} s` : ''}${row.tests ? `  (${row.tests})` : ''}${row.why ? `  ${row.why}` : ''}`)
  if (row.verdict !== 'RED') {
    console.log(`    source: ${m.file}\n    target: ${key}${m.note ? `\n    note:   ${m.note}` : ''}`)
    if (row.verdict === 'SURVIVOR') console.log('    The target stayed green with this change in place: the binding does not check it. Strengthen the test (or aim the row at the test that does), then run again.')
    if (!keepGoing) { stoppedAt = m.name; break }
  }
}

// The profile: what the run cost, and which targets are worth making cheaper.
const perTarget = new Map()
for (const r of rows) {
  if (r.seconds === undefined) continue
  const key = targetKey(r.m)
  const t = perTarget.get(key) ?? { control: r.control, mutants: 0, seconds: 0 }
  t.mutants++; t.seconds += r.seconds
  perTarget.set(key, t)
}
const total = [...controls.values()].reduce((a, c) => a + c.seconds, 0) + rows.reduce((a, r) => a + (r.seconds ?? 0), 0)
console.log(`\nprofile: ${Math.round(total)} s in ${controls.size} controls and ${rows.filter((r) => r.seconds !== undefined).length} mutant runs`)
const slow = [...perTarget.entries()].filter(([, t]) => t.control > slowAt).sort((a, b) => (b[1].control + b[1].seconds) - (a[1].control + a[1].seconds))
for (const [key, t] of slow) console.log(`  slow target: ${Math.round(t.control + t.seconds)} s for ${t.mutants} mutant(s), control ${t.control} s: ${key}  -> narrow it with a filter, or aim these mutants at a cheaper test of the same line`)
const counts = { RED: 0, SURVIVOR: 0, UNCLEAR: 0 }
for (const r of rows) counts[r.verdict]++
console.log(`verdicts: ${counts.RED} RED, ${counts.SURVIVOR} SURVIVOR, ${counts.UNCLEAR} UNCLEAR${stoppedAt ? `; stopped at "${stoppedAt}", ${selected.length - rows.length} not run` : ''}`)
process.exit(counts.SURVIVOR + counts.UNCLEAR > 0 ? 1 : 0)
