/**
 * The parts of the probe of letter case in an import's path (D1842,
 * D1843): what one run saw, the one line that says it, and what each system
 * is held to. The run itself is tests/server/import-letter-case-probe.test.ts.
 *
 * macOS cannot be run where this is built, so the probe reports and the
 * decision is read from the macOS job's log of the release matrix: nothing
 * here, and nothing in the test, holds macOS to an outcome of the import.
 */

/** The fixed text the probe's line starts with, in every system's log. */
export const IMPORT_CASE_PROBE_MARKER = 'tc-probe u28-import-letter-case:'

/** What one run of the probe saw. The handoff file is `plan.json`; the
 *  import named it `Plan.json`. */
export interface ImportCaseSeen {
  /** The system the run was on (`process.platform`). */
  platform: string
  /** The Node that ran it (`process.version`). */
  node: string
  /** Whether the temp folder's file system opens a file under another
   *  letter case, tested by making one and opening it so: `yes`, `no`, or
   *  the error's code where the open failed otherwise. */
  fsFoldsCase: string
  /** Whether the import by the other spelling found the file (it was not
   *  refused). */
  found: boolean
  /** Why it was refused, in the server's words between the path and the
   *  rule; null when it was found. */
  why: string | null
  /** The reply's `landed`, null when the import was refused. */
  landed: number | null
  /** Whether the reply carries the server's word, `"from_file": true`. */
  fromFile: boolean
  /** Whether the echo of that call, composed as the PostToolUse hook
   *  composes it, is held by the store's own rule (`importEchoHolds`). */
  echoHeld: boolean
  /** The name the server recorded for the file (the reply's `label`), null
   *  when the import was refused. */
  label: string | null
  /** What `realpathSync.native` returns for the other spelling, relative to
   *  the project, or the error's code. */
  realNative: string
  /** The same of `realpathSync`, Node's own walk. */
  realJs: string
  /** Whether the control, the import by the file's own name `plan.json`,
   *  was given the word. */
  controlFromFile: boolean
}

/** A value as one token of the line: no white space, no control character. */
const token = (v: string): string => v.replace(/[\s\p{Cc}]+/gu, '-')

/**
 * What the run answers of the question the owner ruled on (D1842): does an
 * import whose path differs from the file's name only in letter case get
 * its echo held?
 *  - `problem-shown`: the file was found and the word was not given.
 *  - `no-problem`: the file was found and the word was given.
 *  - `not-answered`: the file was not found, so the volume keeps letter
 *    case apart and the run says nothing of a volume that folds it.
 */
export function importCaseAnswer(seen: ImportCaseSeen): 'problem-shown' | 'no-problem' | 'not-answered' {
  if (!seen.found) return 'not-answered'
  return seen.fromFile ? 'no-problem' : 'problem-shown'
}

/** The probe's one line: the marker, then what was seen, a `key=value`
 *  each, then the answer. */
export function importCaseProbeLine(seen: ImportCaseSeen): string {
  return [
    IMPORT_CASE_PROBE_MARKER,
    `platform=${token(seen.platform)}`,
    `node=${token(seen.node)}`,
    `fs_folds_case=${token(seen.fsFoldsCase)}`,
    `import=${seen.found ? 'found' : 'not-found'}`,
    ...(seen.why !== null ? [`why=${token(seen.why)}`] : []),
    ...(seen.landed !== null ? [`landed=${seen.landed}`] : []),
    `from_file=${seen.fromFile ? 'given' : 'not-given'}`,
    `echo=${seen.echoHeld ? 'held' : 'shown'}`,
    ...(seen.label !== null ? [`label=${token(seen.label)}`] : []),
    `realpath_native=${token(seen.realNative)}`,
    `realpath_js=${token(seen.realJs)}`,
    `control_from_file=${seen.controlFromFile ? 'given' : 'not-given'}`,
    `answer=${importCaseAnswer(seen)}`,
  ].join(' ')
}

/**
 * The line as the run prints it. On the macOS job of a GitHub Actions run it
 * is written as a notice, so the run's own page lists it beside the job and
 * nobody has to open the job's log; the marker is in the line either way.
 * A notice's message escapes `%`, and holds no line break (the line is
 * tokens).
 */
export function importCaseProbeOutput(line: string, platform: string, env: Record<string, string | undefined>): string {
  if (platform !== 'darwin' || env['GITHUB_ACTIONS'] !== 'true') return line
  return `::notice title=treecontext probe u28 (letter case in an import's path)::${line.replace(/%/g, '%25')}`
}

/** Prints a run's one line: the probe's whole product, held by the run's own
 *  test. */
export function sayImportCase(seen: ImportCaseSeen, platform: string, env: Record<string, string | undefined>): void {
  console.log(importCaseProbeOutput(importCaseProbeLine(seen), platform, env))
}

/**
 * What a system is held to, as the list of what the run saw otherwise;
 * empty where the run is as expected.
 *  - Linux: the file system keeps letter case apart, so the import finds no
 *    file, is refused as "does not exist", and gets no word.
 *  - Windows: the file is found and the word given (D1725).
 *  - macOS, and any other system: nothing. The run reports.
 */
export function importCaseBreaches(platform: string, seen: ImportCaseSeen): string[] {
  const out: string[] = []
  if (platform === 'linux') {
    if (seen.found) {
      out.push(`on Linux the import by "Plan.json" found a file where only "plan.json" exists (the temp folder's file system folds letter case: ${seen.fsFoldsCase})`)
    } else if (seen.why !== 'does not exist') {
      out.push(`on Linux the import by "Plan.json" was refused, but not as a file that does not exist: ${String(seen.why)}`)
    }
    if (seen.fromFile) out.push('on Linux the import by "Plan.json" was given the word "from_file"')
    if (!seen.echoHeld) out.push('on Linux the echo of the import by "Plan.json" is shown as stored')
  } else if (platform === 'win32') {
    if (!seen.found) out.push(`on Windows the import by "Plan.json" did not find "plan.json": ${String(seen.why)}`)
    else if (seen.landed !== 1) out.push(`on Windows the import by "Plan.json" landed ${String(seen.landed)} entries, not the handoff's one`)
    if (!seen.fromFile) out.push('on Windows the import by "Plan.json" was not given the word "from_file" (D1725)')
    if (seen.echoHeld) out.push('on Windows the echo of the import by "Plan.json" is held (D1725)')
  }
  return out
}
