/**
 * Feature-file guards — gherkin-node-test lints AND executes the whole
 * corpus. (Original runner decision ratified 2026-07-17; runner switch
 * 2026-07-23 put GNT_RUN_DIRS on gnt's vitest adapter; the executor
 * migration completed 2026-08-26 when the last vitest-cucumber binding
 * converted, retiring the second parser and the two-parser cross-check
 * with it. This file lives at tests/ root because it guards the whole
 * corpus, not just the journal charter.)
 *
 * The executor fails loudly on scenario- and step-level drift within the
 * files it runs. This guard adds only what the executor cannot see:
 *
 *  1. DIALECT — every feature file parses under gherkin-node-test's
 *     restricted dialect, keeping the corpus portable to gherkin-cargo-test
 *     verbatim. The pinned gherkin-node-test version in package.json is the
 *     de-facto dialect version.
 *  2. ORPHANS — every feature file sits under a GNT_RUN_DIRS directory
 *     whose runner discovers it, so a spec can't sit in the tree silently
 *     decorating nothing; the runner file must exist and actually call
 *     runFeatures.
 *  3. SPEC QUALITY — the deterministic lints (no-then / vague-then /
 *     single-row-outline / near-miss-keyword / unused-column), plus the
 *     step-source lint over every definer module.
 *
 * Every exemption lives in a register below with a reason, and each register
 * is a RATCHET, checked in both directions: an unregistered violation fails
 * the suite, and a stale entry (one whose violation no longer exists) also
 * fails, so the registers can only shrink truthfully.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import { lintFeature, lintStepDefinitionSource, parseFeature } from 'gherkin-node-test'
import { WHOLE_FEATURE_WIP } from './journal/wip-register.js'
import { ALL_HOST_SKIP_TITLES } from './journal/shard.js'
import { GUARDED_DOOR_CALLS, DOOR_ROW_KINDS } from './journal/standins.js'

// ── Debt registers ──────────────────────────────────────────────────────────

// Files that legitimately use full Gherkin (doc strings) and are executor-only:
// NOT portable to gherkin-cargo-test. Emptied at the deletion phase
// (2026-07-25) when the ts-graph specs left with the code tool; the register
// stays because the hazard class (doc-string features splitting the dialect)
// outlives any one suite. The click: rework a file, delete its entry.
const EXECUTOR_ONLY = new Set<string>([])

// Directories whose features are EXECUTED by gnt's vitest adapter, one
// feature per test file (gnt 0.12.1 sharding): each .feature has exactly
// one shard file `<shards>/<basename>.test.ts` that calls runFeatures with
// `only: [<basename>]`, and the vitest config's gnt reporter joins the
// shards into one run and writes the manifest. The binding ratchet is
// gnt's own; the unbound-step debt register is the `wip` list every shard
// passes whole (tests/journal/wip-list.ts for the charter tier — grep-able
// there, scenario-scoped, ratcheted in both directions by gnt; the design
// tier holds none). Features under these directories are therefore banned
// from the WIP register below: one debt ledger per feature, never two.
// `shared` is the module the shards of the directory run through, if any.
interface GntRunDir { shards: string; shared?: string }
const GNT_RUN_DIRS = new Map<string, GntRunDir>([
  // Most-specific prefix first: the design tier is a subdirectory of the
  // intent tier's root.
  ['features/design/', { shards: 'tests/features-design/' }],
  ['features/', { shards: 'tests/journal/shards/', shared: 'tests/journal/shard.ts' }],
])
const gntRunDirFor = (file: string): [string, GntRunDir] | undefined => {
  for (const entry of GNT_RUN_DIRS) if (file.startsWith(entry[0])) return entry
  return undefined
}
/** The shard file of a feature file, repo-relative. */
const shardOf = (file: string): string | undefined => {
  const hit = gntRunDirFor(file)
  return hit && `${hit[1].shards}${file.split('/').pop()!.replace(/\.feature$/, '')}.test.ts`
}

// The spec-first WIP register retired with the second executor
// (2026-08-26): its role — a debt ledger for features bound to nothing —
// lives entirely in the runners' wip lists now, scenario-scoped and
// ratcheted in both directions by gnt itself. Its history (the absorb
// pass 2026-07-25, the migration-backup corpus's same-day full cycle
// 2026-08-06) is in git.

// Accepted warn-level lint findings, as `${rule} ${file}:${line}`. Empty is
// the goal state and the current state; an entry needs a `// why` comment.
const LINT_DEBT = new Set<string>([])

// ── Corpus discovery ─────────────────────────────────────────────────────────

const TESTS_DIR = fileURLToPath(new URL('.', import.meta.url))
// Since the 2026-08-25 reorg the corpus lives in two roots: bindings,
// guards, and runners stay under tests/, while the feature files sit at
// features/ (intent tier) and features/design/ (builder tier). Both roots
// are walked; every path is reported repo-relative with POSIX separators.
const FEATURES_DIR = join(TESTS_DIR, '..', 'features')
// POSIX separators, always. readdirSync({recursive}) yields paths with the
// PLATFORM separator, and every register above (GNT_RUN_DIRS,
// EXECUTOR_ONLY, LINT_DEBT — the spec-first WIP register retired with the
// second executor) plus the basename splits below are written with
// '/'. Joining with the platform separator therefore produced
// `tests\journal\x.feature` on Windows, where startsWith('tests/journal/') is
// false for every entry: GNT_RUN_DIRS covered nothing, `split('/').pop()`
// returned the whole path instead of a basename, and all 23 features reported
// "no binding .test.ts". This file is the abdd ratchet — a guard that reads
// differently per platform grades a different corpus than it claims to.
const walkFrom = (root: string, prefix: string, ext: string): string[] =>
  readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith(ext))
    .map((f) => `${prefix}${f.split(sep).join('/')}`)
    .sort()
const walk = (ext: string): string[] =>
  [...walkFrom(TESTS_DIR, 'tests/', ext), ...walkFrom(FEATURES_DIR, 'features/', ext)]

const featureFiles = walk('.feature')
const read = (rel: string) => readFileSync(join(TESTS_DIR, '..', rel), 'utf8')
/** The shard files of a directory (repo-relative, POSIX), sorted. */
const shardFilesIn = (dir: string): string[] =>
  walkFrom(join(TESTS_DIR, '..', dir), dir, '.test.ts')
// Strict (gnt 0.12, "Lint from the first commit"): a spec-quality finding
// such as `vague-then` is an error here, not a warning. The corpus had no
// strict finding when this was switched on (2026-11-15).
const lintOf = new Map(featureFiles.map((f) => [f, lintFeature(read(f), f, { strict: true })]))

describe('feature-file guards (gherkin-node-test lints and executes the corpus)', () => {
  test('the corpus is where the registers think it is', () => {
    expect(featureFiles.length).toBeGreaterThan(0)
    for (const f of EXECUTOR_ONLY) {
      expect(featureFiles, `register entry names a missing file: ${f}`).toContain(f)
    }
    for (const [dir, { shards, shared }] of GNT_RUN_DIRS) {
      expect(featureFiles.some((f) => f.startsWith(dir)),
        `GNT_RUN_DIRS entry covers no feature files: ${dir}`).toBe(true)
      // The shared module must exist and genuinely execute — an empty or
      // renamed one would leave a whole directory bound to nothing.
      if (shared !== undefined) {
        const src = read(shared)
        expect(src, `${shared}: does not bind the gnt runner`).toContain('gnt.bindRunner(')
        expect(src, `${shared}: does not call runFeatures`).toContain('runFeatures(')
        expect(src, `${shared}: shards must run one feature each (only)`).toContain('only: [base]')
        expect(src, `${shared}: shards must all pass the whole wip list`).toContain('wip: CHARTER_WIP')
      }
      expect(shardFilesIn(shards).length, `${shards}: no shard files`).toBeGreaterThan(0)
    }
  })

  test('every feature file is in-dialect, or registered executor-only', () => {
    const problems: string[] = []
    for (const [file, findings] of lintOf) {
      const dialect = findings.filter((f) => f.severity === 'error')
      if (dialect.length && !EXECUTOR_ONLY.has(file)) {
        problems.push(...dialect.map((f) => `${file}:${f.line}: ${f.message}`))
      }
      // Stale-exemption ratchet: an entry whose file now parses clean must go.
      if (!dialect.length && EXECUTOR_ONLY.has(file)) {
        problems.push(`${file}: parses in-dialect — remove its EXECUTOR_ONLY entry`)
      }
    }
    expect(problems).toEqual([])
  })

  test('warn-level lint findings match the debt register exactly', () => {
    const found = new Set<string>()
    for (const [file, findings] of lintOf) {
      for (const f of findings) {
        if (f.severity === 'warn') found.add(`${f.rule} ${file}:${f.line}`)
      }
    }
    const unregistered = [...found].filter((k) => !LINT_DEBT.has(k))
    const stale = [...LINT_DEBT].filter((k) => !found.has(k))
    expect(unregistered, 'unregistered lint findings (fix the spec or register with a why)').toEqual([])
    expect(stale, 'stale LINT_DEBT entries (finding no longer exists — remove them)').toEqual([])
  })

  test('every step definition earns its absences (gnt 0.11 step-source lint)', () => {
    // lintStepDefinitionSource (gh#4 §4.2) reads the OTHER side of the
    // contract from lintFeature above: binding source, not feature text.
    // The default rule — unearned-absence — fires on literal-needle
    // negations, the shape of an assertion that cannot fail. Scan-root
    // coverage is this caller's job: the gnt runners' inline definers, the
    // extracted definer modules (every *.steps.ts, both tiers), and the
    // journal tier's shared harness layer (tests/journal/*.ts — world,
    // wave harnesses, wip register), whose helpers carry assertions the
    // steps lean on and which lived inside the runner's scan until the
    // 2026-08-26 mega-runner extraction. Sanction is a
    // statement-attached `// step-lint: allow <rule> -- <reason>` marker
    // naming its prover; a marker whose rule no longer fires is itself a
    // finding.
    const runnerFiles = [...GNT_RUN_DIRS.values()].flatMap((d) => shardFilesIn(d.shards))
    const stepsFiles = walk('.steps.ts')
    const harnessFiles = walkFrom(join(TESTS_DIR, 'journal'), 'tests/journal/', '.ts')
      .filter((f) => !f.endsWith('.test.ts') && !f.endsWith('.steps.ts'))
    const helperFiles = walkFrom(join(TESTS_DIR, 'helpers'), 'tests/helpers/', '.ts')
    const sources = [...runnerFiles, ...stepsFiles, ...harnessFiles, ...helperFiles]
    expect(sources.length, 'step-source discovery found no bindings').toBeGreaterThan(0)
    const problems: string[] = []
    for (const file of sources) {
      for (const x of lintStepDefinitionSource(read(file), file)) {
        problems.push(`${file}:${x.line}: [${x.rule}] ${x.message}`)
      }
    }
    expect(problems, 'hollow-absence shapes in step definitions — prove the needle, rewrite positive, or sanction with a prover-naming marker').toEqual([])
  })

  test('every feature file sits under a gnt runner directory', () => {
    // The one-executor orphan guard: each directory's runner discovers
    // every .feature under it and holds its own binding ratchet (unbound
    // steps land in its wip list, loudly), so the only way a spec can
    // silently decorate nothing is to sit OUTSIDE every runner's
    // directory. Unique basenames stay load-bearing: the definer maps and
    // the gt journal join key on them.
    const bases = featureFiles.map((f) => f.split('/').pop()!)
    expect(new Set(bases).size, 'duplicate .feature basenames break the orphan guard').toBe(bases.length)

    const problems: string[] = []
    for (const file of featureFiles) {
      if (!gntRunDirFor(file)) problems.push(`${file}: outside every GNT_RUN_DIRS directory — no runner discovers it`)
    }
    expect(problems).toEqual([])
  })

  test('every feature file has exactly one shard test file, and every shard a feature file', () => {
    // What the single whole-directory runner gave for free (it discovered
    // every .feature itself) the shards must be held to: gnt's reporter
    // names an unrun feature on a full run, but only then. Here it fails
    // the guard run too, and also names a shard whose feature went.
    const problems: string[] = []
    for (const file of featureFiles) {
      const hit = gntRunDirFor(file)
      if (!hit) continue
      const base = file.split('/').pop()!.replace(/\.feature$/, '')
      const shard = shardOf(file)!
      const found = shardFilesIn(hit[1].shards).filter((f) => f === shard)
      if (found.length !== 1) { problems.push(`${file}: no shard file ${shard}`); continue }
      const src = read(shard)
      if (hit[1].shared === undefined) {
        // The runFeatures call itself: this feature's definer, its own `only`.
        if (!src.includes(`only: ['${base}']`)) problems.push(`${shard}: does not run only '${base}'`)
        if (!src.includes(`{ '${base}': `)) problems.push(`${shard}: registers no definer for '${base}'`)
        if (!/manifest: join\(HERE, '..\/..\/features\/design\/run-manifest\.ndjson'\)/.test(src)) problems.push(`${shard}: not the design manifest`)
        if (src.includes('wip')) problems.push(`${shard}: the design tier holds no wip list`)
      } else if (!/runCharterShard\('/.test(src) || !src.includes(`runCharterShard('${base}'`)) {
        // The shared module carries the manifest, the wip list and the host skips.
        problems.push(`${shard}: does not call runCharterShard('${base}', ...)`)
      }
    }
    for (const [dir, { shards }] of GNT_RUN_DIRS) {
      for (const shard of shardFilesIn(shards)) {
        if (!featureFiles.some((f) => shardOf(f) === shard)) problems.push(`${shard}: no feature file under ${dir} for this shard`)
      }
    }
    // A whole-directory runFeatures call beside the shards is red in gnt
    // (and would run every feature twice): only shard files and the shared
    // module may call it.
    const allowed = new Set([...GNT_RUN_DIRS.values()].flatMap((d) => [...shardFilesIn(d.shards), ...(d.shared ? [d.shared] : [])]))
    for (const f of walkFrom(TESTS_DIR, 'tests/', '.ts')) {
      if (f === 'tests/feature-guards.test.ts' || allowed.has(f)) continue
      if (/\brunFeatures\(/.test(read(f)) && !f.endsWith('.steps.ts')) problems.push(`${f}: calls runFeatures outside the shards`)
    }
    expect(problems).toEqual([])
  })

  test('every host skip names a scenario of a charter feature', () => {
    // The check that closed the single charter runner (every host skip names
    // a scenario this run registered) saw the whole directory; a shard sees
    // only its own feature, so it is held here, over every host's list (the
    // win32 skips and the pid-sandbox skips alike, whatever this host is).
    const titles = new Set(featureFiles
      .filter((f) => !f.startsWith('features/design/') && f.startsWith('features/'))
      .flatMap((f) => parseFeature(read(f), f).scenarios.map((sc) => sc.name)))
    expect(ALL_HOST_SKIP_TITLES.length, 'the host-skip list is empty').toBeGreaterThan(0)
    expect(ALL_HOST_SKIP_TITLES.filter((t) => !titles.has(t))).toEqual([])
  })

  test('only @bug and ruling-id tags are tagged', () => {
    // gnt rejects @only and near-misses natively and treats unknown tags
    // as inert; the allowlist applies so an inert tag can't accumulate as
    // folklore. Skipping is a wip-register decision, not a tag. (The
    // VITEST_INCLUDE_TAGS/EXCLUDE_TAGS env guards retired with
    // vitest-cucumber 2026-08-26 — those variables were its run-narrowing
    // seam and no longer reach anything.)
    const problems: string[] = []
    for (const [file, findings] of lintOf) {
      if (findings.some((f) => f.severity === 'error')) continue // executor-only: unparseable here
      const parsed = parseFeature(read(file), file)
      // Feature-level tags propagate onto every scenario in gnt's parse, so
      // scanning scenarios covers both levels.
      const tags = parsed.scenarios.flatMap((s) => s.tags)
      for (const t of tags) {
        // A ruling-id tag (@D41) names the docket entry the scenario proves —
        // the join key docketry reads (features/DOCKET.md, backport 2026-09-28).
        if (t !== '@bug' && !/^@D\d+$/u.test(t)) problems.push(`${file}: tag ${t} is not on the allowlist (@bug and @D<n> only)`)
      }
    }
    expect(problems).toEqual([])
  })

  // The two-parser cross-check ('linter and executor agree on every
  // in-dialect file's scenario titles') retired here 2026-08-26, the day
  // store-bindings — the last vitest-cucumber-bound feature — converted
  // to gnt: its anti-vacuity guard fired over an empty checked set, which
  // was the designed retirement signal. One parser now lints and executes
  // the whole corpus; the outline-collapse comparison logic it carried
  // exists only in git history.

  // ── Whole-feature WIP needs a ruling ──────────────────────────────────
  //
  // Scenario-scoped debt is ordinary. An entire unbound feature is not: it
  // means a whole surface has a charter that has never executed, which is
  // how 0.0.9-beta shipped journal-install — added and released in the same
  // commit, thirteen scenarios of prose, zero of them run. The ratchet below
  // makes that state cost a written ruling, and scripts/release-gate.ts
  // makes it cost a decision at release time.
  describe('whole-feature WIP rulings', () => {
    test('every whole-feature wip entry carries a reasoned ruling', () => {
      for (const ruling of WHOLE_FEATURE_WIP) {
        expect(featureFiles.some(f => f.endsWith(`/${ruling.feature}.feature`)),
          `ruling names a feature file that does not exist: ${ruling.feature}`).toBe(true)
        expect(ruling.reason.length,
          `${ruling.feature}: a ruling needs a reason, not a placeholder`).toBeGreaterThan(60)
        expect(ruling.ruledOn, `${ruling.feature}: ruling needs an ISO date`).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      }
    })

    test('the runner declares no whole-feature wip outside the register', () => {
      const wipSrc = read('tests/journal/wip-list.ts')
      const wipBlock = wipSrc.slice(wipSrc.indexOf('export const CHARTER_WIP'))
      const bare = [...wipBlock.slice(0, wipBlock.indexOf('\n]')).matchAll(/^\s{2}'([a-z0-9-]+)',$/gm)]
        .map(m => m[1])
      expect(bare,
        'a whole-feature wip entry was added inline instead of as a ruling in wip-register.ts')
        .toEqual([])
      expect(wipSrc, 'the wip list no longer sources whole-feature wip from the register')
        .toContain('...wholeFeatureWip()')
    })

    test('a ruling says which of its scenarios are open once any of it binds', () => {
      // Stale-ruling ratchet: a ruling with nothing bound has no definer; a
      // ruling whose surface has partly bound carries the scenarios still
      // open, so the runner holds those and no more, while the gate keeps
      // refusing on the ruling until its own leaving condition holds. gnt
      // fails a scenario entry that has become fully bound, so the list
      // cannot outlive that signal silently either.
      // A feature has a definer when its shard registers one.
      for (const ruling of WHOLE_FEATURE_WIP) {
        const bound = read(`tests/journal/shards/${ruling.feature}.test.ts`).includes(`runCharterShard('${ruling.feature}', `)
        expect(bound ? (ruling.scenarios?.length ?? 0) > 0 : ruling.scenarios === undefined,
          bound
            ? `${ruling.feature} has a definer registered: its ruling must list the scenarios still open, or be removed`
            : `${ruling.feature} has no definer: its ruling holds the whole feature and lists no scenarios`)
          .toBe(true)
      }
    })
  })
})

describe('no binding stands in for a door outside the stand-in harness', () => {
  // A door's own acts (a registration, a retirement, a send-back, a key
  // settled, a worker started, claimed or re-run, a door row composed, the
  // echo heal: GUARDED_DOOR_CALLS) are the door's to make. A binding that
  // needs one already made, because its scenario's Given is history, makes
  // it through a named helper of tests/journal/standins.ts, where each
  // stand-in says what it stands in for; anywhere else a mention of the
  // act would stand in for the door silently.
  //
  // What is checked, in every steps file of both tiers, every journal
  // harness module but standins.ts, and every file under tests/helpers:
  //  1. a guarded name anywhere outside comments and strings, as a word:
  //     a call (split across lines or not), `.call`/`.bind`/`.apply`, an
  //     import and its alias; and a string whose whole text is a guarded
  //     name (`store['retireLeg']`). A template literal's text is a string;
  //     its `${}` expressions are code. A regex literal is skipped whole.
  //  2. a plain `insert(` whose arguments name a door's row kind
  //     (DOOR_ROW_KINDS, quoted or by its constant).
  // Each finding outside the harness fails unless ALLOWED names its file
  // and line with a reason; an ALLOWED entry that no longer matches fails.
  // Not checked: a name assembled at run time (`store['retire' + 'Leg']`),
  // a door reached through a variable holding the store's prototype, or a
  // door row written through raw SQL.
  const HARNESS = 'tests/journal/standins.ts'
  const ALLOWED: Array<{ file: string; finding: string; line: string; why: string }> = [
    // The stand-in headless worker is the worker: a worker started with a
    // ticket and no wrapper claims it itself through claimTicket, the
    // production surface such a worker calls (D291), and under the door it
    // takes the lane the door registered. It never registers through the
    // registry directly.
    { file: 'tests/helpers/standin-worker.ts', finding: 'claimTicket', line: "import { claimTicket } from '../../src/ticket-door.js'", why: 'the worker imports its own claim surface' },
    { file: 'tests/helpers/standin-worker.ts', finding: 'claimTicket', line: 'const claim = await claimTicket({ store, ...(plan.claim?.prompt !== undefined ? { prompt: plan.claim.prompt } : {}) })', why: 'the worker claims its ticket as a real worker does' },
    // The run-open race (D302, tests/legs-and-runs.test.ts) needs two
    // processes registering first legs of the same runs at once; the
    // library door a spawner calls is the act under test there.
    { file: 'tests/helpers/run-opener.ts', finding: 'registerWorker', line: 'await store.registerWorker({', why: 'the run-open race is two spawners registering through the library door at once' },
    // A beta.1 handoff Given (journal-handoff, "the default export carries
    // summaries only"): a plain subagent's summary row as the drain writes
    // it, seeded so the export's selection by kind is under test, not the
    // door. Older than the harness; a plain subagent is no leg.
    { file: 'tests/journal/steps/journal-handoff.steps.ts', finding: 'insert kind subagent-summary', line: 'await w.aStore!.insert(w.testerText, {', why: "the export's selection by kind is under test; the row is seeded as the drain writes it" },
  ]
  const NAMES = new Set<string>(GUARDED_DOOR_CALLS)
  const KIND_CONSTS: Record<string, string> = { FIRST_MOMENT_KIND: 'first-moment', SEND_BACK_KIND: 'send-back', SUBAGENT_SUMMARY_KIND: 'subagent-summary' }

  /** The source as code alone, line for line: comments dropped, a string's
   *  text blanked unless it is exactly a guarded name, a template's text
   *  blanked with its `${}` kept, a regex literal blanked. `keepStrings`
   *  keeps every string's text (for the insert check). */
  const codeOf = (src: string, keepStrings = false): string => {
    let out = ''
    let i = 0
    const exprDepth: number[] = []
    let depth = 0
    let prev = ''
    const blank = (t: string): string => t.replace(/[^\n]/g, ' ')
    const str = (t: string): string => (keepStrings ? t : NAMES.has(t.slice(1, -1)) ? ` ${t.slice(1, -1)} ` : blank(t))
    const template = (): void => {
      // at the char after ` or after the } closing a ${}
      let t = ''
      while (i < src.length) {
        if (src[i] === '\\') { t += src.slice(i, i + 2); i += 2; continue }
        if (src[i] === '`') { out += keepStrings ? t + '`' : blank(t) + ' '; i++; prev = '`'; return }
        if (src[i] === '$' && src[i + 1] === '{') { out += (keepStrings ? t : blank(t)) + '  '; i += 2; exprDepth.push(depth); depth++; prev = '{'; return }
        t += src[i]; i++
      }
      out += keepStrings ? t : blank(t)
    }
    while (i < src.length) {
      const c = src[i]!
      const n = src[i + 1]
      if (c === '/' && n === '/') { while (i < src.length && src[i] !== '\n') i++; continue }
      if (c === '/' && n === '*') { const end = src.indexOf('*/', i + 2); const stop = end === -1 ? src.length : end + 2; out += blank(src.slice(i, stop)); i = stop; continue }
      if (c === '/' && (prev === '' || /[(,=:[!&|?{};\n]/.test(prev))) {
        // A regex literal: to its unescaped closing slash outside a class.
        let j = i + 1
        let cls = false
        while (j < src.length && src[j] !== '\n') {
          if (src[j] === '\\') { j += 2; continue }
          if (src[j] === '[') cls = true
          else if (src[j] === ']') cls = false
          else if (src[j] === '/' && !cls) break
          j++
        }
        while (j + 1 < src.length && /[a-z]/.test(src[j + 1]!)) j++
        out += blank(src.slice(i, j + 1)); i = j + 1; prev = '/'; continue
      }
      if (c === "'" || c === '"') {
        let j = i + 1
        while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1
        out += str(src.slice(i, j + 1)); i = j + 1; prev = c; continue
      }
      if (c === '`') { out += ' '; i++; template(); continue }
      if (c === '{') depth++
      if (c === '}') {
        depth--
        if (exprDepth.length > 0 && exprDepth[exprDepth.length - 1] === depth) { exprDepth.pop(); out += ' '; i++; template(); continue }
      }
      out += c
      if (!/\s/.test(c) || c === '\n') prev = c
      i++
    }
    return out
  }
  const lineAt = (text: string, at: number): number => text.slice(0, at).split('\n').length
  /** Each finding: its line number, what was found. */
  const findingsIn = (src: string): Array<{ n: number; finding: string }> => {
    const found: Array<{ n: number; finding: string }> = []
    const code = codeOf(src)
    for (const m of code.matchAll(/[A-Za-z_$][\w$]*/g)) if (NAMES.has(m[0])) found.push({ n: lineAt(code, m.index), finding: m[0] })
    const kept = codeOf(src, true)
    for (const m of kept.matchAll(/(?<![\w$])insert\s*\(/g)) {
      let d = 0
      let j = m.index + m[0].length - 1
      for (; j < kept.length; j++) { if (kept[j] === '(') d++; else if (kept[j] === ')' && --d === 0) break }
      const args = kept.slice(m.index, j + 1)
      const quoted = new RegExp(`kind\\s*:\\s*['"\`](${DOOR_ROW_KINDS.join('|')})['"\`]`).exec(args)?.[1]
      const named = /kind\s*:\s*([A-Z_]+_KIND)\b/.exec(args)?.[1]
      const kind = quoted ?? (named ? KIND_CONSTS[named] : undefined)
      if (kind) found.push({ n: lineAt(kept, m.index), finding: `insert kind ${kind}` })
    }
    return found
  }
  const scanned = (): string[] => [
    ...walkFrom(TESTS_DIR, 'tests/', '.steps.ts'),
    ...walkFrom(join(TESTS_DIR, 'journal'), 'tests/journal/', '.ts').filter((f) => !f.endsWith('.test.ts') && !f.endsWith('.steps.ts')),
    ...walkFrom(join(TESTS_DIR, 'helpers'), 'tests/helpers/', '.ts').filter((f) => !f.endsWith('.test.ts')),
    ...walkFrom(join(TESTS_DIR, 'helpers'), 'tests/helpers/', '.cjs'),
  ].filter((f) => f !== HARNESS)
  const names = (src: string): string[] => findingsIn(src).map((x) => x.finding)

  test('the matcher finds every shape of a door act and passes over prose', () => {
    // The anti-vacuity half: each evasion shape a binding could write is
    // found; a comment, a string mentioning the name, a look-alike name and
    // a regex literal are not.
    expect(names("    expect(w.store!.retireLeg(ref, 'cut')).toBe(true)")).toEqual(['retireLeg'])
    expect(names("  w.store!['retireLeg'](ref, 'cut')")).toEqual(['retireLeg'])
    expect(names('  w.store!.retireLeg\n    (ref, "cut")')).toEqual(['retireLeg'])
    expect(names('  w.store!.retireLeg.call(w.store, ref, "cut")')).toEqual(['retireLeg'])
    expect(names('  const r = w.store!.retireLeg.bind(w.store)')).toEqual(['retireLeg'])
    expect(names("import { retireLeg as end } from '../../src/persistence/leg-registry.js'\nend(db, ref, 'cut', 0)")).toEqual(['retireLeg'])
    expect(names('  const msg = `${w.store!.recordSendBack(ref)} sent back`')).toEqual(['recordSendBack'])
    expect(names("  define(/^the \"([^\"]+)\" leg ends$/, (w) => w.store!.registerWorker({ door: 'library' }))")).toEqual(['registerWorker'])
    expect(names("  await w.store!.insert('x', { metadata: { kind: 'first-moment', run: 'r1' } })")).toEqual(['insert kind first-moment'])
    expect(names('  await store.insert(text, {\n    metadata: { kind: SEND_BACK_KIND },\n  })')).toEqual(['insert kind send-back'])
    expect(names("  // the hook calls retireLeg(db, ref) at its stop\n  /* registerWorker( */")).toEqual([])
    expect(names("  const why = 'the retireLeg of a leg, said in prose'")).toEqual([])
    expect(names('  await w.store!.retireLegacy(ref)\n  const reRegisterWorker = 1')).toEqual([])
    expect(names("  define(/^a leg retireLeg\\(s\\) here$/, () => {})")).toEqual([])
    expect(names("  await w.store!.insert('x', { metadata: { kind: 'checkpoint' } })")).toEqual([])
  })

  test('the harness is where the door acts are', () => {
    const inHarness = new Set(names(read(HARNESS)))
    // The library-door stand-ins the bindings use live here, so the scan
    // below has something it would have found elsewhere.
    for (const n of ['registerWorker', 'retireLeg', 'retireWorker']) expect(inHarness, n).toContain(n)
  })

  test('no steps file, journal harness module or test helper stands in for a door outside its allowlist', () => {
    const files = scanned()
    expect(files.filter((f) => f.endsWith('.steps.ts')).length, 'no steps files found').toBeGreaterThan(20)
    expect(files, 'the scan roots').toEqual(expect.arrayContaining(['tests/journal/run-world.ts', 'tests/journal/world.ts', 'tests/helpers/standin-worker.ts', 'tests/helpers/standin-claude-p.ts']))
    const problems: string[] = []
    const used = new Set<number>()
    for (const f of files) {
      const src = read(f)
      const lines = src.split('\n')
      for (const x of findingsIn(src)) {
        const text = lines[x.n - 1]!.trim()
        const k = ALLOWED.findIndex((a) => a.file === f && a.finding === x.finding && a.line === text)
        if (k === -1) problems.push(`${f}:${x.n}: ${x.finding} — ${text}`)
        else used.add(k)
      }
    }
    expect(problems, `a binding stands in for a door's own act; go through a named stand-in in ${HARNESS}, or allowlist the line with its reason`).toEqual([])
    const stale = ALLOWED.filter((_, k) => !used.has(k)).map((a) => `${a.file}: ${a.finding} — ${a.line}`)
    expect(stale, 'stale ALLOWED entries (the line no longer holds the finding — remove them)').toEqual([])
  })
})

describe('a step that says an event is as Claude Code sends it replays a recording', () => {
  // D402: "as Claude Code sends it" is a claim about the far side of the
  // hooks door, and the only evidence the repository holds of it is the
  // recorded sessions under tests/fixtures/claude-code-hooks. A step whose
  // text says a payload or event is as Claude Code sends (or sent) it must
  // be bound by a step definition whose body takes the payload from a
  // recording through the stand-in helpers (`recordedSession` or
  // `replayRecordedSession`, tests/journal/standins.ts), not from a literal
  // in the steps file.
  //
  // What is checked: every step line of every feature file whose text
  // matches CLAIM; the steps files' `reg.define(/…/, …)` whose regex matches
  // that text (one must, so does the executor); and that its body, up to the
  // next `reg.define(`, calls one of the two helpers and that the file
  // imports it from the stand-ins module.
  // A body that writes a payload field as an object key (`tool_response:`,
  // `hook_event_name:` ...) beside the helper fails: a literal payload next
  // to an unused recording. And the recordings are branded by
  // `recordedSession`, which `replayRecordedSession` insists on.
  // Not seen: a claim in other words ("the real payload", "a Claude
  // Code-shaped payload" is in a scenario title, not a step), a step's claim
  // carried by a neighbouring step, what the body does with the recorded
  // event after taking it (a call to the helper beside a hand-written
  // payload would pass), and a definition built from a computed regex.
  // Every step that says what Claude Code sends, sent, fires or fired (found
  // by a grep of features/: "as Claude Code sends it", "the events Claude
  // Code sent for ...").
  const CLAIM = /\bClaude Code\b[^.]*?\b(?:sends?|sent|fires?|fired)\b/i
  /** The steps the corpus holds today (D404 added two of the first seven, D1816 three, D1881 to D1884 five, D1905 to D1909 two, D1895 to D1897 four); a new one is a deliberate change here. */
  const CLAIMS_TODAY = 21
  const withoutComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
  /** A payload field written as an object key: a literal payload in the body. */
  const LITERAL_PAYLOAD = /\b(?:tool_response|tool_input|tool_output|hook_event_name|last_assistant_message|prompt)\s*:/
  const HELPERS = /\b(?:recordedSession|replayRecordedSession)\s*\(/

  interface Definition { file: string; regex: RegExp; body: string; imports: boolean }
  const definitionsIn = (file: string, src: string): Definition[] => {
    const starts = [...src.matchAll(/reg\.define\(\//g)]
    const imports = /import\s*\{[^}]*\b(?:recordedSession|replayRecordedSession)\b[^}]*\}\s*from\s*'[^']*standins\.js'/.test(src)
    return starts.flatMap((m, i) => {
      let j = m.index + m[0].length
      let cls = false
      while (j < src.length && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue }
        if (src[j] === '[') cls = true
        else if (src[j] === ']') cls = false
        else if (src[j] === '/' && !cls) break
        j++
      }
      const source = src.slice(m.index + m[0].length, j)
      const flags = /^[a-z]*/.exec(src.slice(j + 1))![0]
      try {
        return [{ file, regex: new RegExp(source, flags), body: src.slice(m.index, starts[i + 1]?.index ?? src.length), imports }]
      } catch { return [] }
    })
  }
  const stepsFiles = walkFrom(TESTS_DIR, 'tests/', '.steps.ts')
  const definitions = stepsFiles.flatMap((f) => definitionsIn(f, read(f)))
  const claims = featureFiles.flatMap((f) => read(f).split('\n').map((line, n) => ({ f, n: n + 1, line: line.trim() }))
    .filter((x) => /^(Given|When|Then|And|But)\s/.test(x.line) && CLAIM.test(x.line))
    .map((x) => ({ ...x, text: x.line.replace(/^(Given|When|Then|And|But)\s+/, '') })))

  const unreplayed = (cs: Array<{ text: string }>, defs: Definition[]): string[] => cs.flatMap(({ text }) => {
    const bound = defs.filter((d) => d.regex.test(text))
    if (bound.length === 0) return [`${text}: no step definition matches`]
    return bound.filter((d) => !(HELPERS.test(withoutComments(d.body)) && d.imports && !LITERAL_PAYLOAD.test(withoutComments(d.body)))).map((d) => `${text}: bound in ${d.file} without replaying a recording (no helper call outside comments, no import from the stand-ins, or a payload field written as a literal)`)
  })

  test('every such step is bound by a definition that replays a recording', () => {
    expect(claims.length, `the steps that say what Claude Code sends or sent are not the ${CLAIMS_TODAY} the guard was written against; found:\n${claims.map((c) => `${c.f}:${c.n} ${c.text}`).join('\n')}`).toBe(CLAIMS_TODAY)
    expect(unreplayed(claims, definitions), 'a step says its payload is as Claude Code sends it but its binding does not take it from tests/fixtures/claude-code-hooks').toEqual([])
  })

  test('the matcher is not vacuous: a literal-payload binding is found, a replaying one is not', () => {
    const literal = definitionsIn('x.steps.ts', "reg.define(/^a payload as Claude Code sends it$/, (w) => {\n  w.payload = { tool_response: 'hand written' }\n})\n")
    const replay = definitionsIn('y.steps.ts', "import { recordedSession } from '../journal/standins.js'\nreg.define(/^a payload as Claude Code sends it$/, (w) => {\n  w.payload = recordedSession('2.1.319', 'f.ndjson')[0]\n})\n")
    const commented = definitionsIn('z.steps.ts', "import { recordedSession } from '../journal/standins.js'\nreg.define(/^a payload as Claude Code sends it$/, (w) => {\n  // recordedSession('2.1.319', 'f') is what this should call\n  w.payload = { tool_response: 'hand written' }\n})\n")
    const unused = definitionsIn('u.steps.ts', "import { recordedSession } from '../journal/standins.js'\nreg.define(/^a payload as Claude Code sends it$/, (w) => {\n  w.payload = { tool_response: 'hand written' } /* recordedSession( */\n})\n")
    const beside = definitionsIn('v.steps.ts', "import { recordedSession } from '../journal/standins.js'\nreg.define(/^a payload as Claude Code sends it$/, (w) => {\n  recordedSession('2.1.319', 'f')\n  w.payload = { tool_response: 'hand written' }\n})\n")
    const claim = [{ text: 'a payload as Claude Code sends it' }]
    expect(unreplayed(claim, beside)).toHaveLength(1)
    expect(unreplayed(claim, commented)).toHaveLength(1)
    expect(unreplayed(claim, unused)).toHaveLength(1)
    expect(unreplayed(claim, literal)).toHaveLength(1)
    expect(unreplayed(claim, replay)).toEqual([])
    expect(unreplayed(claim, [])).toHaveLength(1)
  })
})

describe('a step that says an event is as Codex sends it replays a Codex recording', () => {
  // D409: the guard of D402 widened to Codex CLI. A step whose text says
  // what Codex sends or sent must be bound by a definition that takes its
  // events from Codex's own recordings (tests/fixtures/codex-hooks) through
  // the stand-in helpers: its body calls `recordedSession(..., 'codex')` or
  // `replayRecordedSession(` (which replays only events `recordedSession`
  // branded, each through the block of the client it was recorded from),
  // and its steps file reads Codex's directory (a `recordedSession` call
  // naming 'codex'). A Then that compares the journal with what Codex sent
  // may read the world's recorded events (`w.recorded`) instead, which only
  // `recordedSession` fills. No literal payload field beside it.
  // Not seen: what the guard of D402 does not see, and a body that hands a
  // Claude Code recording to the replay under a Codex claim (the brand
  // replays it through Claude Code's block, which a scenario's Then on
  // Codex's hooks would have to miss).
  const CODEX_CLAIM = /\bCodex\b[^.]*?\b(?:sends?|sent|fires?|fired)\b/
  /** The sixteen steps the corpus holds today (D406-D411; the fifteenth, D408's turn with no end the hooks heard, 2026-11-10; the sixteenth, D1750's read of a worker's client session, which says again the step D410 binds, 2026-12-03). */
  const CODEX_CLAIMS_TODAY = 16
  const withoutComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
  const LITERAL_PAYLOAD = /\b(?:tool_response|tool_input|tool_output|hook_event_name|last_assistant_message|prompt)\s*:/
  const HELPER = /\brecordedSession\([^)]*'codex'\)|\breplayRecordedSession\(/
  interface Definition { file: string; regex: RegExp; body: string; readsCodex: boolean }
  const definitionsIn = (file: string, src: string): Definition[] => {
    const starts = [...src.matchAll(/(?:reg\.)?define\((?:new RegExp\(`|\/)/g)]
    const readsCodex = /\brecordedSession\([^)]*'codex'\)/.test(withoutComments(src))
    return starts.flatMap((m, i) => {
      const body = src.slice(m.index, starts[i + 1]?.index ?? src.length)
      const lit = /^(?:reg\.)?define\(\/((?:\\.|[^/\\\n])+)\//.exec(body)
      if (!lit) return []
      try { return [{ file, regex: new RegExp(lit[1]!), body, readsCodex }] } catch { return [] }
    })
  }
  const definitions = walkFrom(TESTS_DIR, 'tests/', '.steps.ts').flatMap((f) => definitionsIn(f, read(f)))
  const claims = featureFiles.flatMap((f) => read(f).split('\n').map((line, n) => ({ f, n: n + 1, line: line.trim() }))
    .filter((x) => /^(Given|When|Then|And|But)\s/.test(x.line) && CODEX_CLAIM.test(x.line))
    .map((x) => ({ ...x, text: x.line.replace(/^(Given|When|Then|And|But)\s+/, ''), rows: exampleRows(read(x.f).split('\n'), x.n) })))
  /** An outline step's Examples rows, as header-to-cell maps (none for a plain step). */
  function exampleRows(lines: string[], from: number): Array<Record<string, string>> {
    let i = from
    while (i < lines.length && !/^\s*(Scenario|Examples:)/.test(lines[i]!)) i++
    if (i >= lines.length || !/Examples:/.test(lines[i]!)) return []
    const cells = (l: string): string[] => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
    const table = lines.slice(i + 1).filter((l) => !/^\s*#/.test(l))
    const rows: string[][] = []
    for (const l of table) { if (!/^\s*\|/.test(l)) break; rows.push(cells(l)) }
    const [head, ...body] = rows
    return body.map((r) => Object.fromEntries(head!.map((h, k) => [h, r[k] ?? ''])))
  }
  const unreplayed = (cs: Array<{ text: string; rows?: Array<Record<string, string>> }>, defs: Definition[]): string[] => cs.flatMap(({ text, rows }) => {
    const texts = /<[^>]+>/.test(text) && rows && rows.length > 0 ? rows.map((r) => text.replace(/<([^>]+)>/g, (_m, k: string) => r[k] ?? '')) : [text]
    const bound = defs.filter((d) => texts.every((t) => d.regex.test(t)))
    if (bound.length === 0) return [`${text}: no step definition matches`]
    return bound.filter((d) => {
      const body = withoutComments(d.body)
      const takes = HELPER.test(body) || /\bw\.recorded\b/.test(body)
      return !(takes && d.readsCodex && !LITERAL_PAYLOAD.test(body))
    }).map((d) => `${text}: bound in ${d.file} without Codex's recordings`)
  })

  test('every such step is bound by a definition that takes Codex\'s recorded events', () => {
    expect(claims.length, `the steps that say what Codex sends are not the ${CODEX_CLAIMS_TODAY} the guard was written against; found:\n${claims.map((c) => `${c.f}:${c.n} ${c.text}`).join('\n')}`).toBe(CODEX_CLAIMS_TODAY)
    expect(unreplayed(claims, definitions)).toEqual([])
  })
  test('the matcher is not vacuous', () => {
    const claim = [{ text: 'a start as Codex sends it' }]
    const literal = definitionsIn('x.steps.ts', "reg.define(/^a start as Codex sends it$/, (w) => {\n  w.payload = { hook_event_name: 'SessionStart' }\n})\n")
    const claude = definitionsIn('c.steps.ts', "reg.define(/^a start as Codex sends it$/, (w) => {\n  w.payload = recordedSession('2.1.319', 'f.ndjson')[0]\n})\n")
    const codex = definitionsIn('y.steps.ts', "reg.define(/^a start as Codex sends it$/, (w) => {\n  w.payload = recordedSession('0.167.0', 'f.ndjson', 'codex')[0]\n})\n")
    expect(unreplayed(claim, literal)).toHaveLength(1)
    expect(unreplayed(claim, claude)).toHaveLength(1)
    expect(unreplayed(claim, codex)).toEqual([])
  })
})

/** How many steps say an event is as Antigravity sends it (unit 11). */
const AGY_CLAIMS_TODAY = 9
/** Claims of a scenario still in the wip register, unbound (tests/journal/wip-list.ts, unit 11): checked again when it is bound. */
const AGY_HELD = ['an `agy -p` worker, as Antigravity sends its events, under agy\'s default with no permission preset set, that reaches for a shell command no rule of agy\'s allows']

describe('a step that says an event is as Antigravity sends it replays an agy recording', () => {
  // D417: the guard of D402 widened to Antigravity CLI, as D409 widened it
  // to Codex CLI (the block above, read with agy's names). A step whose text says
  // what Codex sends or sent must be bound by a definition that takes its
  // events from Codex's own recordings (tests/fixtures/codex-hooks) through
  // the stand-in helpers: its body calls `recordedSession(..., 'codex')` or
  // `replayRecordedSession(` (which replays only events `recordedSession`
  // branded, each through the block of the client it was recorded from),
  // and its steps file reads Codex's directory (a `recordedSession` call
  // naming 'codex'). A Then that compares the journal with what Codex sent
  // may read the world's recorded events (`w.recorded`) instead, which only
  // `recordedSession` fills. No literal payload field beside it.
  // Not seen: what the guard of D402 does not see, and a body that hands a
  // Claude Code recording to the replay under a Codex claim (the brand
  // replays it through Claude Code's block, which a scenario's Then on
  // Codex's hooks would have to miss).
  const CODEX_CLAIM = /\bAntigravity\b[^.]*?\b(?:sends?|sent|fires?|fired)\b/
  /** The steps the corpus holds today (D414, D415, D416, D417, D421; unit 11, 2026-11-10). */
  const CODEX_CLAIMS_TODAY = AGY_CLAIMS_TODAY
  const withoutComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
  const LITERAL_PAYLOAD = /\b(?:tool_response|tool_input|tool_output|hook_event_name|last_assistant_message|prompt)\s*:/
  const HELPER = /\brecordedSession\([^)]*'agy'\)|\breplayRecordedSession\(/
  interface Definition { file: string; regex: RegExp; body: string; readsCodex: boolean }
  const definitionsIn = (file: string, src: string): Definition[] => {
    const starts = [...src.matchAll(/(?:reg\.)?define\((?:new RegExp\(`|\/)/g)]
    const readsCodex = /\brecordedSession\([^)]*'agy'\)/.test(withoutComments(src))
    return starts.flatMap((m, i) => {
      const body = src.slice(m.index, starts[i + 1]?.index ?? src.length)
      const lit = /^(?:reg\.)?define\(\/((?:\\.|[^/\\\n])+)\//.exec(body)
      if (!lit) return []
      try { return [{ file, regex: new RegExp(lit[1]!), body, readsCodex }] } catch { return [] }
    })
  }
  const definitions = walkFrom(TESTS_DIR, 'tests/', '.steps.ts').flatMap((f) => definitionsIn(f, read(f)))
  const claims = featureFiles.flatMap((f) => read(f).split('\n').map((line, n) => ({ f, n: n + 1, line: line.trim() }))
    .filter((x) => /^(Given|When|Then|And|But)\s/.test(x.line) && CODEX_CLAIM.test(x.line))
    .map((x) => ({ ...x, text: x.line.replace(/^(Given|When|Then|And|But)\s+/, ''), rows: exampleRows(read(x.f).split('\n'), x.n) })))
  /** An outline step's Examples rows, as header-to-cell maps (none for a plain step). */
  function exampleRows(lines: string[], from: number): Array<Record<string, string>> {
    let i = from
    while (i < lines.length && !/^\s*(Scenario|Examples:)/.test(lines[i]!)) i++
    if (i >= lines.length || !/Examples:/.test(lines[i]!)) return []
    const cells = (l: string): string[] => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())
    const table = lines.slice(i + 1).filter((l) => !/^\s*#/.test(l))
    const rows: string[][] = []
    for (const l of table) { if (!/^\s*\|/.test(l)) break; rows.push(cells(l)) }
    const [head, ...body] = rows
    return body.map((r) => Object.fromEntries(head!.map((h, k) => [h, r[k] ?? ''])))
  }
  const unreplayed = (cs: Array<{ text: string; rows?: Array<Record<string, string>> }>, defs: Definition[]): string[] => cs.flatMap(({ text, rows }) => {
    const texts = /<[^>]+>/.test(text) && rows && rows.length > 0 ? rows.map((r) => text.replace(/<([^>]+)>/g, (_m, k: string) => r[k] ?? '')) : [text]
    const bound = defs.filter((d) => texts.every((t) => d.regex.test(t)))
    if (bound.length === 0) return [`${text}: no step definition matches`]
    return bound.filter((d) => {
      const body = withoutComments(d.body)
      const takes = HELPER.test(body) || /\bw\.recorded\b/.test(body)
      return !(takes && d.readsCodex && !LITERAL_PAYLOAD.test(body))
    }).map((d) => `${text}: bound in ${d.file} without agy's recordings`)
  })

  test('every such step is bound by a definition that takes agy\'s recorded events', () => {
    expect(claims.length, `the steps that say what Codex sends are not the ${CODEX_CLAIMS_TODAY} the guard was written against; found:\n${claims.map((c) => `${c.f}:${c.n} ${c.text}`).join('\n')}`).toBe(CODEX_CLAIMS_TODAY)
    expect(unreplayed(claims.filter((c) => !AGY_HELD.includes(c.text)), definitions)).toEqual([])
  })
  test('the matcher is not vacuous', () => {
    const claim = [{ text: 'a start as Antigravity sends it' }]
    const literal = definitionsIn('x.steps.ts', "reg.define(/^a start as Antigravity sends it$/, (w) => {\n  w.payload = { hook_event_name: 'SessionStart' }\n})\n")
    const claude = definitionsIn('c.steps.ts', "reg.define(/^a start as Antigravity sends it$/, (w) => {\n  w.payload = recordedSession('2.1.319', 'f.ndjson')[0]\n})\n")
    const codex = definitionsIn('y.steps.ts', "reg.define(/^a start as Antigravity sends it$/, (w) => {\n  w.payload = recordedSession('1.5.3', 'f.ndjson', 'agy')[0]\n})\n")
    expect(unreplayed(claim, literal)).toHaveLength(1)
    expect(unreplayed(claim, claude)).toHaveLength(1)
    expect(unreplayed(claim, codex)).toEqual([])
  })
})
