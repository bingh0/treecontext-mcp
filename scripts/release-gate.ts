/**
 * Release gate — refuse to cut an artifact while a whole product surface has
 * a charter that has never executed, or has not executed whole.
 *
 * This exists because of 0.0.9-beta. `journal-install.feature` was added in
 * the same commit the release tarball was built from, all thirteen of its
 * scenarios unbound, and five field-reported defects then walked past a suite
 * that contained prose describing every one of them. The wip register was
 * honest the whole time — it said "awaiting the binding wave". Nothing
 * required anyone to read that before shipping.
 *
 * So: a whole-feature wip ruling now blocks `npm run pack:beta`. It is not a
 * veto — some releases genuinely do not touch the unbound surface, and the
 * owner is entitled to say so. It only demands that saying so be deliberate
 * and on the record for *that* release:
 *
 *   TREECONTEXT_RELEASE_ACCEPTS_UNBOUND="journal-policy" npm run pack:beta
 *
 * Each named feature must match a ruling. Naming one that is not ruled (or
 * misspelling one) fails rather than silently waving everything through, and
 * a bare `=1`-style catch-all is deliberately not supported: the override has
 * to name what is being accepted.
 */
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WHOLE_FEATURE_WIP, type WholeFeatureWipRuling } from '../tests/journal/wip-register.js'

const ENV_KEY = 'TREECONTEXT_RELEASE_ACCEPTS_UNBOUND'
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

/**
 * The README lines a tester copies (an install command, the banner that says
 * which beta this is) must name the release being cut. One place names an
 * older release on purpose: the steps of "Going back", which tell the reader
 * to install the release they return to. Those steps run from the item that
 * opens with **Going back.** to the next "**Upgrading to" paragraph or
 * heading, and a version named there is left alone, there and nowhere else.
 */
export function readmeVersionProblems(readme: readonly string[], version: string): string[] {
  const problems: string[] = []
  const isCopyPasted = /gh release download|npm install|git\+ssh|private beta|public beta/
  let goingBack = false
  readme.forEach((line, i) => {
    if (/^\*\*Upgrading to /.test(line) || /^#{1,6} /.test(line)) goingBack = false
    if (/^- \*\*Going back\.\*\*/.test(line)) goingBack = true
    if (goingBack || !isCopyPasted.test(line)) return
    // The whole prerelease tag: `0.1.0-beta.1` must not read as `0.1.0-beta`,
    // nor a hotfix `0.1.0-beta.2.1` as `0.1.0-beta.2`.
    for (const m of line.matchAll(/\d+\.\d+\.\d+-(?:beta|rc)(?:\.\d+)*/g)) {
      if (m[0] !== version) problems.push(`README.md:${i + 1} names ${m[0]}, package.json is ${version}`)
    }
  })
  return problems
}

/**
 * The version a release *claims* lives in three files, and only one of them
 * is the one anybody edits. Both of the others have already shipped wrong:
 *
 * - package-lock.json's own `version` was left at 0.0.12-beta through the
 *   v0.0.13-beta and v0.0.14-beta tags. Harmless to consumers (the lockfile
 *   is not in the tarball) but it makes the tag describe the wrong build.
 * - README.md carries the install commands testers copy verbatim. Packing
 *   before bumping them means shipping a README that tells a tester to
 *   download a different release than the one being cut. That has already
 *   happened once and was caught by hand, late, after packing.
 *
 * Prose that names an old version on purpose ("0.0.9-beta wrote this entry
 * to ...") is left alone — only the lines a tester would actually run, plus
 * the banner that states which beta this is, have to agree.
 */
function checkVersionConsistency(version: string): string[] {
  const problems: string[] = []

  const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as {
    version?: string
    packages?: Record<string, { version?: string }>
  }
  for (const [where, found] of [
    ['package-lock.json version', lock.version],
    ['package-lock.json packages[""].version', lock.packages?.['']?.version],
  ] as const) {
    if (found !== version) problems.push(`${where} is ${found ?? '(absent)'}, package.json is ${version}`)
  }

  problems.push(...readmeVersionProblems(readFileSync(join(ROOT, 'README.md'), 'utf8').split('\n'), version))

  return problems
}


/** A scenario-scoped wip entry still open: a feature, the scenario titles
 *  the runner holds unbound (read from the runner's own source, so the gate
 *  cannot drift from what the runner holds) and how many examples of it the
 *  last full run left unbound (read from the run manifest, which lists every
 *  example, an outline's rows each). */
interface OpenScenarios { feature: string; titles: string[]; examples: number }

/**
 * The scenario-scoped wip entries the runner still holds open. They are
 * ordinary debt, not the gate's to refuse on, but a success line that says
 * only "every charter surface is bound" reads as a clean bill while
 * examples are still open, so the line counts them.
 */
export function openScenarioWip(root: string = ROOT): OpenScenarios[] {
  const src = readFileSync(join(root, 'tests', 'journal', 'wip-list.ts'), 'utf8')
  const block = src.slice(src.indexOf('export const CHARTER_WIP'))
  const unbound = new Map<string, number>()
  try {
    for (const line of readFileSync(join(root, 'run-manifest.ndjson'), 'utf8').split('\n')) {
      if (line.trim() === '') continue
      const row = JSON.parse(line) as { file?: string; status?: string }
      if (row.status === 'unbound' && row.file) unbound.set(row.file, (unbound.get(row.file) ?? 0) + 1)
    }
  } catch { /* no manifest yet: the examples are then the titles */ }
  const out: OpenScenarios[] = []
  for (const m of block.matchAll(/\{\s*feature:\s*'([a-z0-9-]+)',\s*scenarios:\s*(\[[\s\S]*?\n\s*\])/g)) {
    const list = m[2]!.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
    const titles = new Function(`return ${list}`)() as string[]
    out.push({ feature: m[1]!, titles, examples: unbound.get(`features/${m[1]}.feature`) ?? titles.length })
  }
  return out
}

function openWipSentence(root: string = ROOT): string {
  const open = openScenarioWip(root)
  const entries = open.reduce((n, o) => n + o.titles.length, 0)
  const examples = open.reduce((n, o) => n + o.examples, 0)
  if (entries === 0) return 'every whole-feature ruling is bound and no scenario-scoped entry is open.'
  return `every whole-feature ruling is bound; ${entries} scenario-scoped ${entries === 1 ? 'entry' : 'entries'} (${examples} ${examples === 1 ? 'example' : 'examples'}) remain open: `
    + open.map((o) => `${o.feature} (${o.titles.length}${o.examples !== o.titles.length ? `, ${o.examples} examples` : ''})`).join(', ') + '.'
}

/** How many examples the last full run left unbound in a feature, read
 *  from the run manifest (an outline's rows each); null with no manifest. */
export function unboundExamplesOf(feature: string, root: string = ROOT): number | null {
  let text: string
  try { text = readFileSync(join(root, 'run-manifest.ndjson'), 'utf8') } catch { return null }
  let n = 0
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    const row = JSON.parse(line) as { file?: string; status?: string }
    if (row.status === 'unbound' && row.file === `features/${feature}.feature`) n++
  }
  return n
}

/**
 * What the gate tells the person cutting the release about one ruling, on
 * the refusal and on the line that proceeds: the feature, the date and the
 * reason, then what the ruling holds open: its scenarios by title, or the
 * whole feature, and how many examples the last full run left unbound
 * there. Naming the rows is the point: a reason written when the surface
 * was scoped can outlive most of what it held (gate 2, D-words-2).
 */
export function rulingLines(r: WholeFeatureWipRuling, root: string = ROOT): string[] {
  const examples = unboundExamplesOf(r.feature, root)
  const count = examples === null ? 'no run manifest to count its unbound examples'
    : `${examples} unbound ${examples === 1 ? 'example' : 'examples'} in the last full run`
  const lines = [`  ${r.feature}   (ruled ${r.ruledOn})`, `    ${r.reason}`]
  if (r.scenarios === undefined) lines.push(`    holds the whole feature open; ${count}`)
  else {
    lines.push(`    holds ${r.scenarios.length} ${r.scenarios.length === 1 ? 'scenario' : 'scenarios'} open; ${count}:`)
    for (const t of r.scenarios) lines.push(`      - ${t}`)
  }
  return lines
}

function main(): void {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }
  const drift = checkVersionConsistency(pkg.version)
  if (drift.length > 0) {
    console.error('release-gate: REFUSING to pack — the version this release claims is inconsistent.\n')
    for (const p of drift) console.error(`  ${p}`)
    console.error('\nRun `npm install` to resync the lockfile, and bump the README install commands.')
    process.exit(1)
  }

  const report = gateReport(WHOLE_FEATURE_WIP, process.env[ENV_KEY])
  for (const l of report.lines) (report.exit === 0 ? console.log : console.error)(l)
  if (report.exit !== 0) process.exit(report.exit)
}

/** What the gate prints and how it exits, for the rulings in the register
 *  and the value of TREECONTEXT_RELEASE_ACCEPTS_UNBOUND: exit 0 prints to
 *  stdout (no ruling, or every ruling accepted: "proceeding"), exit 1 to
 *  stderr (a name with no ruling, or a ruling not accepted: "REFUSING").
 *  Each ruling on the refusal and on the proceeding line is told by
 *  `rulingLines` (gate 2, D-words-2). Exported so the refusal and the
 *  proceeding print can be tested with a ruling made for the test. */
export interface GateReport { exit: 0 | 1; lines: string[] }

export function gateReport(rulings: readonly WholeFeatureWipRuling[], acceptsEnv: string | undefined, root: string = ROOT): GateReport {
  if (rulings.length === 0) {
    return { exit: 0, lines: [`release-gate: no whole-feature wip rulings — ${openWipSentence(root)}`] }
  }

  const accepted = (acceptsEnv ?? '')
    .split(/[,\s]+/)
    .map(s => s.trim())
    .filter(Boolean)

  const ruled = new Set(rulings.map(r => r.feature))
  const unknown = accepted.filter(a => !ruled.has(a))
  if (unknown.length > 0) {
    return { exit: 1, lines: [
      `release-gate: ${ENV_KEY} names features with no whole-feature ruling: ${unknown.join(', ')}`,
      `             ruled surfaces are: ${[...ruled].join(', ')}`,
    ] }
  }

  const blocking = rulings.filter(r => !accepted.includes(r.feature))
  if (blocking.length === 0) {
    const lines = [`release-gate: proceeding — this release accepts ${accepted.join(', ')} as unbound:\n`]
    for (const r of rulings) lines.push(...rulingLines(r, root))
    return { exit: 0, lines }
  }

  const lines = ['release-gate: REFUSING to pack.\n', 'These product surfaces have a charter that has not executed whole:\n']
  for (const r of blocking) {
    lines.push(...rulingLines(r, root))
    lines.push('')
  }
  lines.push('Bind the feature, or state that this release does not need it:\n')
  lines.push(`  ${ENV_KEY}="${blocking.map(r => r.feature).join(',')}" npm run pack:beta\n`)
  return { exit: 1, lines }
}

// Run as the gate (`npm run release-gate`, `tsx scripts/release-gate.ts`);
// imported, as by its test, it prints nothing and exits nothing.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()
