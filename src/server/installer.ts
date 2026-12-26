/**
 * Installer for treecontext MCP server.
 *
 * Detects installed coding agents, writes MCP configs, installs hooks,
 * and injects instruction files.
 */

import { TICKET_ENV, WORKER_SESSION_ENV } from '../ticket.js'
import { ORIENTATION_QUERY } from '../orientation-query.js'
import { HOOK_CLIENT_FLAG, CLAUDE_CODE_CLIENT } from '../hooks/hook-client.js'
import { CALL_RECORD_MATCHER, CALL_RECORD_TIMEOUT_S } from '../hooks/call-record.js'
import { BLOCK_RECORD_LINE } from '../record-guidance.js'
import {
  existsSync, readFileSync, writeFileSync, renameSync, mkdirSync,
  unlinkSync, readdirSync, lstatSync, statSync, rmSync,  realpathSync, readlinkSync, chmodSync,
  copyFileSync, constants as fsConstants, accessSync,
} from 'node:fs'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { homedir, hostname } from 'node:os'
import { join, dirname, basename, resolve, isAbsolute, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml'
import { SIDECAR_JOURNAL_FILE } from './sidecar-blob.js'
import {
  CCR_MIN_VERSION, ccrConfigPath, ccrInstanceDirs, cycleHint, readCcrConfig,
  type CcrConfigState,
} from './ccr-pane.js'
import { redactHome } from '../debug.js'
import {
  IDLE_COMPACTION_KEY, decideIdleCompaction, idleCompactionRow, installLine, readClaudeVersion,
  installStatePath, parseTolerantJson, readIdleCompaction, readSettingsObject, recordIdleCompactionWrite, removeIdleCompactionWritten,
  withIdleCompactionOff, type IdleCompactionDecision, type IdleCompactionSetting,
} from './idle-compaction.js'
import { INTERRUPT_EVENT, interruptInstallLine, interruptRow, interruptSupport, wiresInterrupt } from './claude-event-floors.js'
import { leaseHolders } from '../persistence/leases.js'
import { SCHEMA_HEAD } from '../persistence/schema-head.js'
import {
  APPROVED_TOOLS, APPROVAL_CLIENT_NAMES, CODEX_APPROVE, NO_TOOL_APPROVALS_FLAG, TOOL_APPROVALS_OFF_COMMAND,
  TOOL_APPROVALS_ON_COMMAND, andList, approvalsChoice, claudeApprovalClause, claudeView, clientStateWords, codexHeadlessClause,
  codexView, isApprovalClient, recordApprovalsChoice, recordWrittenApprovals, toolWords, viewWords, withAllowRules, withCodexApprovals,
  withoutAllowRules, withoutCodexApprovals, writtenApprovals, agyView, agyHeadlessClause, CLAUDE_DIALECT, AGY_DIALECT, APPROVAL_CLIENTS, UNVERIFIED_SHAPE,
  type AgyEntryState, type ApprovalClause, type ApprovalClient, type ClaudeSettingsSource, type ClientView, type CodexApprovalSupport, type ApprovalsChoice,
} from './tool-approvals.js'
import {
  CODEX_APPROVALS_FLOOR, codexApprovalSupport, codexOriginFile, readCodexConfig, readCodexVersion, runCodexSandboxCheck, sandboxRow, readCodexHooksTrust,
} from './codex-client.js'
import { readAgyVersion, agyCaptureOf, agyToolsOnlyLine, installAgyHooks, takeBackAgyHooks, agyHooksPresent, agyHookCommands, readAgyHooksFile, agyHookReport, AGY_HOOK_NAME, type AgyHooksOutcome } from './agy-hooks.js'
import {
  codexCaptureOf, installCodexHooks, takeBackCodexHooksFile, readCodexHooksFile,
  codexToolsOnlyLine, codexHooksPath, codexHookReport, codexHooksPresent, writeTarget, unwritableFile, otherWiredCodexLine, CODEX_INSTALL_PROBE_TIMEOUT_MS, type CodexHooksOutcome,
} from './codex-hooks.js'
import { codexHome, codexHomeNote } from './codex-home.js'
import { forgetCreatedFile, forgetWritten, installCreated, installStateAbsent, installStateLocked, installStateMarkPath, installStateUnreadable, readWritten, recordCreatedFile, recordWritten, repairInstallState, type WrittenFile, type WrittenWhat } from './install-state.js'
import {
  type AgentDefinition, type Platform,
  AGENTS, claudeCodePresent, detectAgents, geminiSettingsPath, getAgent, getConfigPath,
  getHookSettingsPath, getInstructionsPath, claudeLegacyMcpPath, legacyMcpConfigs,
  claudeConfigDir, claudeConfigRelocated, claudeCodeArtifactsIn, claudeHomeDir, claudeSettingsPath,
  agySettingsPath, agyProjectsDir, agyHooksPath, agyMcpConfigPath,
} from './agents.js'
import {
  TC_HOOK_PREFIX, CLAUDE_HOOK_SCRIPTS, HOOK_SCRIPTS_DIR_NAME, AGENT_HOOK_WRAPPER_STEMS,
  escapeRegex, runsOwnHookScript, CLAUDE_SCRIPT_NAMES, isOwnHookCommand as copyOwnedCommand, hookOwnership, namesHookScript, namesScript, withHomeSpelledOut, CODEX_HOOK_MODE,
} from './hook-command-owner.js'
export { AGENT_HOOK_WRAPPER_STEMS } from './hook-command-owner.js'
import {
  SKILL_REFERENCE_NAME, SKILL_REFERENCE_DESCRIPTION, SKILL_REFERENCE_BODY,
} from './instructions.js'

// ── Types ──────────────────────────────────────────────────────────

export interface InstallOptions {
  yes: boolean
  dryRun: boolean
  force: boolean
  agents: string[] | null
  useNpx: boolean
  debug?: boolean
  /** Register the lexical FlatStore backend (serve --lexical, no embedder). */
  lexical?: boolean
  /**
   * Install capture hooks for platforms whose adapter has not yet earned a
   * live-payload verification pass. Opt-in and loud: trying it on a real
   * session is exactly how an adapter earns that pass, so the flag exists —
   * but nobody gets it by accident.
   */
  /**
   * Write no tool approval in any client, take back what an earlier install
   * wrote, and record the choice so every later install keeps it (D390).
   */
  noToolApprovals?: boolean
}

export interface ActionResult {
  type: 'mcp-config' | 'hook-script' | 'hook-settings' | 'instructions' | 'global-config' | 'skill'
  path: string
  /** `unchanged`: the file was already as this build writes it, and was not written (D1858). */
  status: 'created' | 'updated' | 'unchanged' | 'skipped' | 'dry-run' | 'error'
  detail?: string
}

export interface AgentInstallResult {
  agent: string
  slug: string
  actions: ActionResult[]
  /** Set when part of the asked-for removal was refused, with the reason. */
  refused?: string
}

export interface DiagnosticResult {
  check: string
  status: 'ok' | 'warn' | 'error'
  detail: string
  fix?: string
}

// ── MCP entry builders ─────────────────────────────────────────────

const SAFE_CMD_RE = /^[A-Za-z0-9._/-]+$/

function isCommandAvailable(cmd: string): boolean {
  if (!SAFE_CMD_RE.test(cmd)) return false
  try {
    if (process.platform === 'win32') {
      execFileSync('where', [cmd], { stdio: 'ignore' })
    } else {
      execFileSync('/bin/sh', ['-c', 'command -v "$1"', '--', cmd], { stdio: 'ignore' })
    }
    return true
  } catch {
    return false
  }
}

/**
 * Resolve the absolute path to the CLI script (cli.js) relative to this module.
 * Works whether running from a repo build (dist/) or an installed package.
 */
function resolveCliPath(): string {
  const thisFile = fileURLToPath(import.meta.url)
  return resolve(dirname(thisFile), 'cli.js')
}

/**
 * The managed layouts a global install can land in, in ONE table.
 *
 * The same handful of roots has to be spelled four ways — a POSIX shell glob
 * (posixModuleGlobs), a cmd-batch probe (windowsCliResolveSnippet), and two
 * TypeScript scans (nodeCandidates, moduleFallbackExists) — and they had
 * drifted into four hand-synced copies, each of which a new layout has to be
 * remembered in separately. Every spelling below is RENDERED from this table,
 * so a layout is added once.
 *
 * A version manager keeps one directory per installed version, so what
 * separates fnm from nvm is the per-version prefix (`inner`) its installs sit
 * under. The fixed prefixes are the system-wide npm roots: never
 * version-stamped, so nothing about them needs scanning.
 */
const MANAGED_VERSION_MANAGERS = [
  { dir: ['.nvm', 'versions', 'node'], shellDir: '"$HOME"/.nvm/versions/node', inner: [] },
  { dir: ['.fnm', 'node-versions'], shellDir: '"$HOME"/.fnm/node-versions', inner: ['installation'] },
] as const

/**
 * The per-version prefixes, cross-producted with EVERY manager root by the
 * TypeScript probes below. The shell globs pair each root with its own prefix;
 * the probes stay deliberately wider, because a probe that guesses wrong costs
 * a false "reinstall" (or an unfound interpreter) while a probe that looks in
 * one extra empty directory costs a stat.
 */
const MANAGED_INNERS: ReadonlyArray<readonly string[]> = MANAGED_VERSION_MANAGERS.map(m => m.inner)

/**
 * The directory names a global install of this package can sit under, the
 * current name first. The package was published as `treecontext-mcp` at
 * 0.1.0-beta.1; every release candidate before it installed as
 * `treecontext`, and the wrappers those installs wrote bake that name into
 * their own search. Both are searched so a new wrapper still recovers onto a
 * surviving old copy, and the current name is preferred wherever both are
 * found: the old one is an older release, and running it against a store a
 * newer build has migrated is the worse failure.
 */
const PACKAGE_DIRS = ['treecontext-mcp', 'treecontext'] as const
type PackageDir = typeof PACKAGE_DIRS[number]

/**
 * Lowest preference first: the order a last-match-wins search wants. Shared
 * by the POSIX globs and the probe that mirrors them, so they cannot drift.
 */
const PACKAGE_DIRS_LAST_WINS: readonly PackageDir[] = [...PACKAGE_DIRS].reverse()

/** Fixed (never version-stamped) POSIX `node_modules` roots a global install lands in. */
const MANAGED_POSIX_ROOTS = [
  '/opt/homebrew/lib/node_modules',
  '/usr/local/lib/node_modules',
] as const

/**
 * The package directory names a wrapper body's own fallback search names,
 * in PACKAGE_DIRS order. A body written before the rename names only the old
 * one, and its shell search finds only that one — a probe that looked wider
 * would call such a wrapper healthy while it dies.
 */
function searchedPackageDirs(body: string): PackageDir[] {
  const flat = body.replace(/\\/g, '/')
  return PACKAGE_DIRS.filter(name => flat.includes(`node_modules/${name}/`))
}

/** The package-relative module path a body's fallback search looks for. */
function searchedModuleRel(body: string): string | undefined {
  return /node_modules\/(?:treecontext-mcp|treecontext)\/([^\s"';]+)/.exec(body.replace(/\\/g, '/'))?.[1]
}

/**
 * Their Windows counterparts, named by the environment variable that locates
 * them: nvm-windows keeps the active version behind a fixed symlink and npm's
 * global prefix is %APPDATA%\npm, so neither is version-stamped.
 */
const MANAGED_WINDOWS_PREFIXES = [
  { env: 'APPDATA', sub: ['npm'] },
  { env: 'ProgramFiles', sub: ['nodejs'] },
] as const

/**
 * Version directories under one managed root, memoized.
 *
 * doctor grades up to ~25 wrapper bodies in a run and moduleFallbackExists
 * re-walked the nvm/fnm roots from scratch for every one of them. The memo is
 * keyed by the root path — which embeds the home directory, so a redirected
 * HOME never reads another home's scan — and is cleared at the top of each
 * doctor run, so one report is one consistent snapshot and the next run sees
 * the disk again.
 */
let managedVersionsCache = new Map<string, string[]>()

function managedVersions(root: string): string[] {
  const hit = managedVersionsCache.get(root)
  if (hit) return hit
  let versions: string[] = []
  // An unreadable root gives the same answer as an absent one: nothing found.
  try { if (existsSync(root)) versions = readdirSync(root) } catch { versions = [] }
  managedVersionsCache.set(root, versions)
  return versions
}

/** Seam for doctor (and tests): forget the memoized layout scan. */
export function resetManagedLayoutScan(): void {
  managedVersionsCache = new Map()
}

/**
 * Interpreters to try, most-likely-correct first. `process.execPath` leads
 * because it is the node the user chose to run `install` with.
 *
 * Capped: each probe spawns a process, and a long-lived nvm directory can hold
 * dozens of versions. The cap is generous enough that the realistic answers
 * (the running interpreter, PATH's node, the newest managed versions) are all
 * inside it.
 */
const MAX_NODE_CANDIDATES = 8

function nodeCandidates(): string[] {
  const out = [process.execPath]
  const fromPath = whichNode()
  if (fromPath) out.push(fromPath)
  for (const manager of MANAGED_VERSION_MANAGERS) {
    const root = join(homedir(), ...manager.dir)
    // Newest version directory first (lexically, which is what the wrappers'
    // shell globs also settle for), then each per-version prefix.
    for (const v of [...managedVersions(root)].sort().reverse()) {
      for (const inner of MANAGED_INNERS) {
        const p = join(root, v, ...inner, 'bin', 'node')
        if (existsSync(p)) out.push(p)
      }
    }
  }
  return [...new Set(out)].slice(0, MAX_NODE_CANDIDATES)
}

/** First `node` on PATH, or null. */
function whichNode(): string | null {
  try {
    const found = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['node'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000,
    }).split('\n')[0]?.trim()
    return found && existsSync(found) ? found : null
  } catch {
    return null
  }
}

/** The Node floor the package declares (`engines.node`, without its `>=`),
 *  read from the manifest so doctor and install never repeat the number. */
export function nodeFloor(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(join(import.meta.dirname ?? '.', '../../package.json'), 'utf8'),
    ) as { engines?: { node?: string } }
    const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(pkg.engines?.node ?? '')
    return m ? `${m[1]}.${m[2]}.${m[3] ?? '0'}` : NODE_FLOOR_FALLBACK
  } catch {
    return NODE_FLOOR_FALLBACK
  }
}
/** What the manifest says today; only read when the manifest cannot be. */
const NODE_FLOOR_FALLBACK = '24.16.0'

/** True when `version` (a bare `x.y.z`) is at or above `floor`. */
export function meetsNodeFloor(version: string, floor: string = nodeFloor()): boolean {
  const parse = (v: string): number[] | null => {
    const m = /(\d+)\.(\d+)\.(\d+)/.exec(v)
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
  }
  const a = parse(version); const b = parse(floor)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) {
    if (a[i]! !== b[i]!) return a[i]! > b[i]!
  }
  return true
}

/** What a candidate interpreter runs to prove it can run this package: open
 *  its built-in SQLite, build an FTS5 table, and say which Node it is. */
const RUNS_PACKAGE_PROBE =
  'const {DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(":memory:");'
  + 'd.exec("CREATE VIRTUAL TABLE t USING fts5(a)");d.close();process.stdout.write(process.versions.node)'

/**
 * True when `candidate` meets the Node floor and runs this package (D278):
 * it carries a `node:sqlite` with FTS5 and is at or above `engines.node`.
 *
 * Being executable is not enough, and this is the failure the check exists
 * for: on a Mac with Homebrew node first on PATH and an nvm node further
 * down, the wrappers once picked an interpreter that could not run the
 * package and every capture hook died on its first require. Hooks end in
 * `2>/dev/null; exit 0`, so the whole thing failed silently — hooks
 * "running", nothing ever stored. The probe executes the candidate rather
 * than comparing versions: a distro Node built against a system SQLite can
 * lack FTS5 at any version, and only opening finds that out.
 */
function nodeRunsPackage(candidate: string): boolean {
  try {
    // 8s: opening an in-memory database takes milliseconds, and a candidate
    // that has not managed it by then is not going to. The timeout is a hang
    // guard, and with up to MAX_NODE_CANDIDATES of them the worst case is
    // what a user experiences as a frozen terminal.
    const out = execFileSync(candidate, ['-e', RUNS_PACKAGE_PROBE], {
      stdio: ['ignore', 'pipe', 'ignore'], timeout: 8_000, encoding: 'utf8',
    })
    return meetsNodeFloor(out.trim())
  } catch {
    return false
  }
}

/**
 * The interpreter to bake into the generated wrappers as first choice, or null
 * when none of the candidates runs this package (in which case the wrappers
 * keep their runtime discovery and doctor reports the failure).
 *
 * Memoized: a single `install` writes seven wrappers plus the MCP launcher,
 * and each probe spawns a node process.
 */
let verifiedNodeCache: string | null | undefined
let rejectedInterpreterCache: string[] = []
export function verifiedNode(): string | null {
  if (verifiedNodeCache === undefined) {
    verifiedNodeCache = null
    rejectedInterpreterCache = []
    for (const candidate of nodeCandidates()) {
      if (nodeRunsPackage(candidate)) {
        verifiedNodeCache = candidate
        break
      }
      rejectedInterpreterCache.push(candidate)
    }
  }
  return verifiedNodeCache
}

/**
 * Interpreters the probe tried and rejected, for reporting.
 *
 * Worth surfacing rather than deciding silently: the beta-1 macOS failure was
 * precisely "the obvious node on PATH is not the one that works", and a user
 * who sees their Homebrew node listed as skipped learns more from one line
 * than from any amount of documentation.
 */
export function rejectedInterpreters(): string[] {
  return rejectedInterpreterCache
}

/** Test seam: forget the memoized probe result. */
export function resetVerifiedNodeCache(): void {
  verifiedNodeCache = undefined
  rejectedInterpreterCache = []
}

/**
 * POSIX-shell snippet that resolves an executable `node` into $TC_NODE.
 *
 * Order: an install-time *verified* interpreter (one proven to meet the Node
 * floor and run this package) → PATH → nvm/fnm version-manager glob → the install-time execPath.
 *
 * The verified path leads because "first node on PATH" is not the same
 * question as "a node this package works under". The discovery chain stays
 * behind it so a version-manager upgrade (e.g. nvm v24.17→v24.18, which
 * deletes the old version dir) never strands a hardcoded interpreter path.
 */
function posixNodeResolveSnippet(verified: string | null): string {
  const preferred = verified
    ? `TC_NODE="${verified}"\nif [ ! -x "$TC_NODE" ]; then\n`
    : 'TC_NODE=""\nif true; then\n'
  return `${preferred}PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
TC_NODE="$(command -v node || true)"
if [ ! -x "$TC_NODE" ]; then for _n in "$HOME"/.nvm/versions/node/*/bin/node "$HOME"/.fnm/node-versions/*/installation/bin/node; do [ -x "$_n" ] && TC_NODE="$_n"; done; fi
[ -x "$TC_NODE" ] || TC_NODE="${process.execPath}"
fi`
}

/**
 * cmd-batch snippet that resolves an executable `node` into %TC_NODE%.
 *
 * The Windows counterpart of posixNodeResolveSnippet, and deliberately in the
 * SAME order: an install-time *verified* interpreter (one proven to meet the
 * Node floor and run this package) first, whatever `node` PATH offers behind it.
 *
 * It used to be the inverse —
 *   `where node >nul 2>nul && (node "<cli>" %*) || ("<execPath>" "<cli>" %*)`
 * — which preferred whichever node was on PATH over the one install had
 * actually checked, and pinned `process.execPath` (never probed) as the
 * fallback. A node that cannot run this package therefore won on Windows,
 * capture died on require, and `2>nul` swallowed the error. That is precisely
 * the macOS beta-1 failure, reproduced on the platform that had no coverage to
 * notice it.
 *
 * When nothing verifies, the pin is SKIPPED rather than filled with
 * process.execPath: execPath is the first candidate nodeCandidates() probes,
 * so a null result means execPath itself was tried and REJECTED. Pinning it
 * would bake an interpreter already proven broken. PATH leads in that case,
 * with execPath as the last resort — the same shape the POSIX snippet takes.
 *
 * `set "VAR=value"` quoting keeps paths holding spaces or `&` intact, and
 * `if not exist` is the batch spelling of the POSIX `[ -x ]` guard. The bare
 * `node` written by the fallback is a sentinel meaning "resolve at runtime",
 * and launcherInterpreter() reads it as "nothing pinned" — the same state the
 * POSIX dialect spells as an empty TC_NODE.
 */
function windowsNodeResolveSnippet(verified: string | null): string {
  return verified
    ? `set "TC_NODE=${verified}"\r\nif not exist "%TC_NODE%" set "TC_NODE=node"\r\n`
    : `set "TC_NODE=node"\r\nwhere node >nul 2>nul || set "TC_NODE=${process.execPath}"\r\n`
}

/**
 * Layouts a global install can land in, searched when the baked path is
 * gone. Last match wins, so the VERSION-MANAGER globs sit last on purpose:
 * a baked path only dies version-stamped, which makes the nvm/fnm user the
 * near-certain owner of any wrapper that reaches this search — the system
 * prefixes are a lifeline for the remainder, not a preference. (The
 * interpreter chain leans the other way, PATH-prepending the system
 * prefixes; that asymmetry is deliberate: an interpreter is resolved on
 * every run, this search runs only after a version-stamped death.)
 *
 * Within one glob the shell expands lexicographically, so among several
 * surviving copies the winner is the alphabetically-last version directory,
 * not the numerically newest (v24.9.0 outsorts v24.18.0). Any live copy
 * beats the dead pin; picking the numerically newest would take a real sort
 * the wrapper deliberately does not spend a process on.
 *
 * Parameterised on the package-relative module path because cli.js is not the
 * only version-stamped module the installer bakes into a script: the agent
 * hook wrappers (agentHookWrapperContent) dispatch to dist/hooks/<agent>/
 * entry points that live in the same deletable directory.
 */
function posixModuleGlobs(rel: string): string[] {
  // The package name is the outer key: every old-name layout before every
  // current-name one, so a surviving current copy wins over any old copy
  // (PACKAGE_DIRS says why). Within one name the layout order is as before.
  return PACKAGE_DIRS_LAST_WINS.flatMap(name => [
    ...MANAGED_POSIX_ROOTS.map(r => `${r}/${name}/${rel}`),
    // Version-manager globs last, for the last-match-wins reason above. Their
    // order among themselves is a tie-break with no argument either way; it is
    // reverse table order, and pinned only so the generated text does not churn.
    ...[...MANAGED_VERSION_MANAGERS].reverse().map(m =>
      `${m.shellDir}/*/${[...m.inner, 'lib', 'node_modules', name, rel].join('/')}`),
  ])
}

/**
 * POSIX-shell snippet that resolves the CLI module into $TC_CLI.
 *
 * The interpreter learned to survive a version-manager upgrade; the MODULE it
 * runs had not. `install` bakes an absolute cli.js path, and for a global npm
 * install that path is itself version-stamped —
 * ~/.nvm/versions/node/<version>/lib/node_modules/treecontext-mcp/dist/server/cli.js.
 * The next `nvm install` deletes that directory, so TC_NODE resolves to a
 * perfectly good new node and hands it a file that is gone. What the user sees
 * is MODULE_NOT_FOUND surfacing as a bare "Connection closed" from the MCP
 * client, and from the hooks nothing whatsoever — they redirect stderr and
 * exit 0. Observed in the wild on an nvm v24.18→v24.20 bump, where the one
 * session still holding the deleted files open kept working and every new one
 * did not, which made it look like a per-project fault.
 *
 * Same shape as posixNodeResolveSnippet and for the same reason: the
 * install-time path leads (it is the build `install` actually ran from, and a
 * repo checkout is never version-stamped, so it stays correct indefinitely),
 * with the glob behind it for when it vanishes.
 */
function posixCliResolveSnippet(cliPath: string, rel = 'dist/server/cli.js'): string {
  return `TC_CLI="${cliPath}"
if [ ! -f "$TC_CLI" ]; then for _c in ${posixModuleGlobs(rel).join(' ')}; do [ -f "$_c" ] && TC_CLI="$_c"; done; fi`
}

/**
 * cmd-batch counterpart of posixCliResolveSnippet.
 *
 * Deliberately probes rather than globs: nvm-windows keeps the active version
 * behind a fixed symlink and npm's global prefix is %APPDATA%\npm, so the
 * Windows layouts a global install lands in are not version-stamped in the
 * first place. Two `if not exist` probes cover them, and batch has no clean
 * way to expand a directory wildcard anyway.
 */
function windowsCliResolveSnippet(cliPath: string, rel = 'dist\\server\\cli.js'): string {
  // First existing probe wins here, so the current package name goes first.
  return [
    `set "TC_CLI=${cliPath}"`,
    ...PACKAGE_DIRS.flatMap(name => MANAGED_WINDOWS_PREFIXES.map(p =>
      `if not exist "%TC_CLI%" set "TC_CLI=%${p.env}%\\${p.sub.join('\\')}\\node_modules\\${name}\\${rel}"`)),
    '',
  ].join('\r\n')
}

/**
 * Absolute path to the generated MCP launcher wrapper. The wrapper resolves
 * node at runtime, so pointing an agent's MCP `command` at this stable path
 * (instead of a version-stamped interpreter) survives node upgrades.
 * Lives in the treecontext-owned scripts dir so uninstall cleans it up.
 */
export function mcpLauncherPath(): string {
  const ext = process.platform === 'win32' ? '.cmd' : ''
  return join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME, `${TC_HOOK_PREFIX}mcp-serve${ext}`)
}

/**
 * Body of the MCP launcher wrapper. Resolves node the same way the hooks do,
 * then `exec`s the stdio server (args are forwarded so per-agent flags like
 * --lexical still flow through). Unlike the hooks it does NOT suppress
 * stderr: the MCP client surfaces it, and swallowing it is exactly what hid
 * the original "exec fails 127" breakage.
 */
export function mcpLauncherScriptContent(): string {
  const cliPath = resolveCliPath()
  if (process.platform === 'win32') {
    // Same resolution order as the POSIX branch below (verified pin → PATH),
    // via the shared snippet. Args forwarded with %*; `setlocal` keeps TC_NODE
    // out of a caller's environment. stderr is NOT suppressed here for the
    // reason in this function's doc comment.
    return `@echo off\r\nREM treecontext: MCP stdio launcher\r\nREM Installed by: treecontext install\r\nsetlocal\r\n${windowsNodeResolveSnippet(verifiedNode())}${windowsCliResolveSnippet(cliPath)}"%TC_NODE%" "%TC_CLI%" %*\r\n`
  }
  return `#!/bin/bash
# treecontext: MCP stdio launcher
# Installed by: treecontext install
${posixNodeResolveSnippet(verifiedNode())}
${posixCliResolveSnippet(cliPath)}
exec "$TC_NODE" "$TC_CLI" "$@"
`
}

/**
 * The command and arguments install writes for the server.
 *
 * `capture` is whether the agent's capture hooks are installed (D386): the
 * server starts in capture mode, and with the debug flag, only for Claude
 * Code and for a copying client opted in by name under the experimental
 * flag. Every other entry starts it without capture: a capture-mode line on
 * a client nothing captures is the promise D29 forbids. That entry says
 * `--no-capture` rather than leaving the flag out, because the global
 * config install writes (installGlobalConfig) sets `capture = true`, and a
 * server started with no capture flag reads it and captures. Debug logs
 * stay on by the server's own default, so an entry without `--debug` loses
 * nothing doctor's log row reads.
 */
export function mcpCommand(useNpx: boolean, lexical = false, capture = true): { command: string; args: string[] } {
  const serveArgs = ['serve', '--transport', 'stdio', ...(capture ? ['--capture', '--debug'] : ['--no-capture'])]
  // Lexical FlatStore backend (FTS5 bm25, no embedder/ONNX). When set, the
  // served store bypasses the embedder + tree path (cli.ts serve --lexical).
  if (lexical) serveArgs.push('--lexical')
  if (useNpx) {
    // The package's npm name, not the command's: `treecontext` is held by
    // nobody on npm and anyone could register it, so `npx -y treecontext`
    // would run whatever they published. (`--npx` itself stays refused during
    // the beta — npx resolves `latest`, which is the name reservation.)
    return { command: 'npx', args: ['-y', 'treecontext-mcp', ...serveArgs] }
  }
  // Local install: launch through the generated wrapper (installMcpLauncher),
  // which resolves node at runtime. Emitting a bare interpreter path here —
  // process.execPath, or a version-managed `treecontext` bin — bakes a
  // version-stamped path into every agent config; an nvm/fnm upgrade deletes
  // the old version dir and strands it, killing the MCP server until a manual
  // reinstall. The wrapper path is stable across upgrades.
  return { command: mcpLauncherPath(), args: serveArgs }
}

/** The environment a headless worker's ticket travels in (D288): the
 *  variables the ticket door sets on the worker, which the worker's own
 *  MCP server must receive for the worker's tool rows to land in its lane. */
export const WORKER_ENV_VARS: readonly string[] = [TICKET_ENV, WORKER_SESSION_ENV]

export function buildMcpEntry(
  agent: AgentDefinition, useNpx: boolean, lexical = false,
  capture: boolean = CAPTURE_PLATFORMS.has(agent.slug),
): Record<string, unknown> {
  const { command, args } = mcpCommand(useNpx, lexical, capture)
  switch (agent.configFormat) {
    case 'json-servers':
      return { type: 'stdio', command, args }
    case 'json-opencode':
      return { type: 'local', command: [command, ...args] }
    case 'toml-codex':
      // Codex CLI forwards a parent's environment to an MCP server only for
      // the names its `env_vars` lists (developers.openai.com/codex/mcp);
      // without them a `codex exec` worker's checkpoint lands in no lane
      // and names no writer (live run, 2026-11-01, D370).
      return { command, args, env_vars: [...WORKER_ENV_VARS] }
    default:
      return { command, args }
  }
}

export function configRootKey(agent: AgentDefinition): string {
  switch (agent.configFormat) {
    case 'json-mcpServers': return 'mcpServers'
    case 'json-servers': return 'servers'
    case 'json-opencode': return 'mcp'
    case 'toml-codex': return 'mcp_servers'
  }
}

// ── Atomic file I/O ────────────────────────────────────────────────

function ensureDir(filePath: string): void {
  const dir = dirname(filePath)
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
  }
}

/** Files install creates owner-only, as their client does: Antigravity CLI's MCP configuration and settings (agy writes both 0600). */
function ownerOnlyWhenNew(filePath: string): boolean {
  const p = resolve(filePath)
  return p === resolve(agyMcpConfigPath()) || p === resolve(agySettingsPath())
}

/** Whether a file holds exactly these bytes, and, where a mode is asked for, is no more open than it and as usable by its owner. */
function holdsAlready(filePath: string, content: string, mode?: number): boolean {
  try {
    if (!readFileSync(filePath).equals(Buffer.from(content))) return false
    if (mode === undefined || process.platform === 'win32') return true
    const have = statSync(filePath).mode & 0o777
    return (have & 0o700) === (mode & 0o700) && (have & ~mode) === 0
  } catch {
    return false
  }
}

/**
 * Write a file whole, or not at all where it already holds these bytes
 * (D1858): a hook may start, or a client read its settings, at any moment of
 * an install. Returns whether it wrote.
 */
function atomicWrite(filePath: string, content: string, mode?: number): boolean {
  if (holdsAlready(filePath, content, mode)) return false
  // A file that is a symlink is written where it points, and the link stays:
  // a Claude Code profile CLAUDE_CONFIG_DIR names can hold its settings.json
  // as a link to a file several profiles share (D1440), and a rename over the
  // link would cut that profile off from it. A link that points at a file not
  // made yet is written where it points too, the file created there, when
  // that directory exists and can be written (D1740); where it cannot, the
  // link is replaced by a plain file, and said.
  let target: string | null = null
  let isLink = false
  try { isLink = lstatSync(filePath).isSymbolicLink() } catch { /* absent */ }
  if (isLink) {
    try { target = realpathSync(filePath) } catch { writeThroughDanglingLink(filePath, content, mode); return true }
  }
  if (target === null) { writeReplacing(filePath, content, mode); return true }
  try {
    // Asked first: a rename in a directory that can be written would replace
    // a read-only file there without a word, and before D1440 that file was
    // left alone.
    accessSync(target, fsConstants.W_OK)
    writeReplacing(target, content, mode)
  } catch (err) {
    // A link to a file that cannot be written there (a read-only copy in a
    // read-only directory, as a home-manager layout keeps it): what install
    // did before D1440, the link replaced by a plain file holding the
    // merged content, and said, so an install that wired a machine before
    // still wires it (D1440, the fix round's ruling 1).
    const code = (err as NodeJS.ErrnoException).code
    if (code !== 'EACCES' && code !== 'EPERM' && code !== 'EROFS') throw err
    writeReplacing(filePath, content, mode)
    console.error(`[warn] ${filePath} was a link to ${target}, which cannot be written there (${code}): the link is replaced by a plain file holding the merged content, and ${target} is left as it was`)
  }
  return true
}

/**
 * D1740: `link` is a symbolic link that resolves nowhere (a file not made
 * yet, as a launcher that shares one settings file among profiles leaves for
 * a new user). Followed by hand, a chain of links included, to the path that
 * is not there; the file is created there, the link kept, where that path's
 * directory exists and can be written. Otherwise the link is replaced by a
 * plain file holding the merged content, and the line says the link and where
 * it pointed: install never replaces a link without that line.
 */
function writeThroughDanglingLink(link: string, content: string, mode?: number): void {
  let target = link
  for (let hops = 0; hops < 40; hops++) {
    let next: string
    try { if (!lstatSync(target).isSymbolicLink()) break; next = readlinkSync(target) } catch { break }
    // A relative link is read from the real directory it sits in, as the
    // kernel reads it, not by the spelling of a path that may pass a link.
    let from = dirname(target)
    try { from = realpathSync(from) } catch { /* the directory is gone: the spelling stands */ }
    target = resolve(from, next)
  }
  let code: string | null = null
  try {
    if (!statSync(dirname(target)).isDirectory()) code = 'ENOTDIR'
  } catch (err) {
    code = (err as NodeJS.ErrnoException).code ?? 'ENOENT'
  }
  // A chain that still ends at a link after the last hop is a loop: nothing
  // may be renamed over it, so it goes to the replace-and-say branch.
  try { if (lstatSync(target).isSymbolicLink()) code = 'ELOOP' } catch { /* not there: the usual end */ }
  if (code === null) {
    // The directory can be written when the temporary file beside the target
    // can be made: asked by doing it, as no mode alone says (a read-only mount,
    // an ACL), and nothing is left behind when it fails.
    try { writeReplacing(target, content, mode ?? (ownerOnlyWhenNew(link) ? 0o600 : undefined)); return } catch (err) {
      code = (err as NodeJS.ErrnoException).code ?? 'EACCES'
      if (code !== 'EACCES' && code !== 'EPERM' && code !== 'EROFS' && code !== 'ENOENT') throw err
    }
  }
  writeReplacing(link, content, mode ?? (ownerOnlyWhenNew(link) ? 0o600 : undefined))
  console.error(`[warn] ${link} was a link to ${target}, which does not exist and cannot be created there (${code}): the link is replaced by a plain file holding the merged content`)
}

/** Write a file by a temporary file beside it and a rename over it (atomicWrite). */
function writeReplacing(filePath: string, content: string, mode?: number): void {
  ensureDir(filePath)
  // A file that is already there keeps its own permissions exactly (Antigravity
  // CLI and Claude Code keep theirs owner-only): a rewrite never loosens them,
  // whatever the umask. A new file of agy's is created owner-only, as agy
  // creates it; any other new file takes the umask's default.
  let keep: number | undefined
  if (mode === undefined) {
    try { keep = statSync(filePath).mode & 0o777 } catch { keep = ownerOnlyWhenNew(filePath) ? 0o600 : undefined }
  }
  const tmp = `${filePath}.tmp.${process.pid}`
  writeFileSync(tmp, content, { mode: mode ?? keep ?? 0o644 })
  try {
    if (mode === undefined && keep !== undefined && process.platform !== 'win32') chmodSync(tmp, keep)
    // On Windows a rename onto an existing file can fail, so there the old
    // file goes first. Anywhere else the rename replaces it in one step, and
    // no reader ever finds the file gone (D1858).
    if (process.platform === 'win32') try { unlinkSync(filePath) } catch { /* may not exist yet */ }
    renameSync(tmp, filePath)
  } catch (err) {
    try { unlinkSync(tmp) } catch { /* already gone */ }
    throw err
  }
}

// ── JSON config merge ──────────────────────────────────────────────

/** The name a file that does not parse is kept under: `<file>.bak` (for
 *  treecontext's own config.toml `<file>.corrupt`) while that name is free,
 *  else a dated name beside it, numbered where even that is taken. Never a
 *  name something already holds. */
function freeBackupPath(filePath: string, suffix: '.bak' | '.corrupt' = '.bak'): string {
  const first = `${filePath}${suffix}`
  if (!pathHeld(first)) return first
  const stem = `${first}-${backupStamp()}`
  let bak = stem
  for (let n = 2; pathHeld(bak); n++) bak = `${stem}-${n}`
  return bak
}

/** Whether anything sits at a path, a dangling link included. */
function pathHeld(path: string): boolean {
  try { lstatSync(path); return true } catch { return false }
}

/**
 * Keep a configuration file that does not parse beside itself before install
 * writes a fresh one, and say where. It never writes over an earlier backup
 * (D120's rule, never destroy, applied to the developer's own file: a second
 * broken file used to be renamed onto the first one's `.bak`), and a backup
 * that cannot be made is a refusal: the caller writes nothing (D53). A file
 * is copied, exclusively, so the original stays until the fresh one replaces
 * it; a directory at the file's path is moved, since nothing can be written
 * there while it stays.
 */
function backupCorrupt(filePath: string, suffix: '.bak' | '.corrupt' = '.bak'): string {
  let isDir = false
  try { isDir = statSync(filePath).isDirectory() } catch { /* the copy below says why */ }
  for (let attempt = 0; ; attempt++) {
    const bak = freeBackupPath(filePath, suffix)
    try {
      if (isDir) renameSync(filePath, bak)
      else copyFileSync(filePath, bak, fsConstants.COPYFILE_EXCL)
      return bak
    } catch (err) {
      // Another process took the name between the look and the copy: look again.
      if ((err as NodeJS.ErrnoException).code === 'EEXIST' && attempt < 5) continue
      throw new Error(`${filePath} does not parse as JSON and could not be kept aside as ${bak} (${(err as NodeJS.ErrnoException).code ?? String(err)}); nothing was written. Fix or move the file, then run install again.`)
    }
  }
}

/** A JSON file's object, or `{}` for a missing one; `corrupt` says the file
 *  is there and does not parse (or cannot be read). */
function readJsonState(path: string): { data: Record<string, unknown>; corrupt: boolean } {
  if (!existsSync(path)) return { data: {}, corrupt: false }
  try {
    return { data: JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>, corrupt: false }
  } catch {
    return { data: {}, corrupt: true }
  }
}

function readJsonSafe(path: string): Record<string, unknown> {
  return readJsonState(path).data
}

// ── Convergence: what install owns in an entry (D385) ──────────────

/**
 * The serve flags install owns (D385, D386): the capture and debug flags it
 * writes where the agent's capture hooks are installed, and the backend
 * flag. Their opposites are owned too, since install decides that question.
 * `--no-debug` is not here: debug is on by the server's own default, and a
 * developer who turned it off keeps it off.
 */
const OWNED_SERVE_FLAGS: ReadonlySet<string> = new Set([
  '--capture', '--no-capture', '--debug', '--lexical', '--no-lexical',
])
/** Owned serve flags that take a value (the transport). */
const OWNED_SERVE_VALUE_FLAGS: ReadonlySet<string> = new Set(['--transport'])

interface SplitArgs {
  /** What runs before `serve`: a script path or npx's package, part of the command. */
  prefix: string[]
  hasServe: boolean
  /** The owned tokens after `serve`, in their order. */
  owned: string[]
  /** Everything else after `serve`: the developer's, in their order. */
  developer: string[]
}

function splitServeArgs(args: readonly string[], extraOwned: ReadonlySet<string> = new Set()): SplitArgs {
  const at = args.indexOf('serve')
  let prefix: string[]
  let rest: string[]
  if (at >= 0) {
    prefix = args.slice(0, at)
    rest = args.slice(at + 1)
  } else {
    // No `serve`: what leads up to the first flag belongs with the command.
    let j = 0
    while (j < args.length && !args[j]!.startsWith('-')) j++
    prefix = args.slice(0, j)
    rest = args.slice(j)
  }
  const owned: string[] = []
  const developer: string[] = []
  for (let i = 0; i < rest.length; i++) {
    const t = rest[i]!
    if (OWNED_SERVE_VALUE_FLAGS.has(t)) {
      owned.push(t)
      if (i + 1 < rest.length) owned.push(rest[++i]!)
    } else if (OWNED_SERVE_FLAGS.has(t) || extraOwned.has(t)) {
      owned.push(t)
    } else {
      developer.push(t)
    }
  }
  return { prefix, hasServe: at >= 0, owned, developer }
}

/** A developer's arguments as they read: a flag with its value, one item each. */
function argItems(tokens: readonly string[]): string[] {
  const items: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!
    const next = tokens[i + 1]
    if (t.startsWith('-') && next !== undefined && !next.startsWith('-')) {
      items.push(`${t} ${next}`)
      i++
    } else {
      items.push(t)
    }
  }
  return items
}

/** An entry's command and its arguments, whichever shape the client keeps them in. */
function entryCommand(entry: Record<string, unknown>): { command: string | undefined; args: string[]; array: boolean } {
  if (Array.isArray(entry.command)) {
    const parts = (entry.command as unknown[]).map(String)
    return { command: parts[0], args: parts.slice(1), array: true }
  }
  const command = typeof entry.command === 'string' ? entry.command : undefined
  const args = Array.isArray(entry.args) ? (entry.args as unknown[]).map(String) : []
  return { command, args, array: false }
}

/**
 * Whether an existing entry's command still starts a server: a bare
 * interpreter name (PATH-dependent, breaks GUI-launched agents), a name
 * nothing resolves, and an absolute path that no longer exists are not.
 */
function commandNeedsRepair(command: string | undefined): boolean {
  if (!command) return true
  if (command === 'node' || command === 'treecontext') return true
  if (command !== 'npx' && !isAbsolute(command) && !isCommandAvailable(command)) return true
  if (isAbsolute(command) && !existsSync(command)) return true
  return false
}

/**
 * A token an earlier build of install wrote before `serve`: the CLI module a
 * pre-launcher build ran under `node` (or the bare `treecontext` command
 * wrote none), and npx's `-y` with the package name, either name, any version.
 */
function isInstallPrefixToken(t: string): boolean {
  return t === '-y'
    || /^treecontext(-mcp)?(@\S+)?$/.test(t)
    || /(^|[\\/])(dist|src)[\\/]server[\\/]cli\.[jt]s$/.test(t)
}

export interface ConvergedEntry {
  entry: Record<string, unknown>
  /** False when the existing entry already says what install would write. */
  changed: boolean
  /** The developer's additions kept, as the install output names them. */
  kept: string[]
  /** What the developer had that install could not keep, each named, so nothing goes silently. */
  dropped: string[]
}

/**
 * Converge an existing treecontext entry on the one install would write,
 * changing only what install owns (D385): the command (when it no longer
 * starts a server, or under force), its own arguments (`serve`, the
 * transport, the capture and debug flags per D386, the backend flag), the
 * keys the desired entry carries (a `type`), and Codex's `env_vars`, whose
 * names are unioned in. Every other key and argument stays as the developer
 * left it, force or not: force is consent to rewrite what install owns even
 * when it is valid, never consent to remove the developer's additions.
 */
export function convergeMcpEntry(
  existing: Record<string, unknown>, desired: Record<string, unknown>, force: boolean,
): ConvergedEntry {
  const have = entryCommand(existing)
  const want = entryCommand(desired)
  const wantSplit = splitServeArgs(want.args)
  // Whatever the desired entry writes after `serve` is install's, so it is
  // never also kept as the developer's (a second copy of it).
  const written = [...wantSplit.owned, ...wantSplit.developer]
  const extraOwned = new Set(written.filter(t => t.startsWith('-')))
  const haveSplit = splitServeArgs(have.args, extraOwned)

  const replaceCommand = force || commandNeedsRepair(have.command)
  const command = replaceCommand ? want.command : have.command
  const prefix = replaceCommand ? wantSplit.prefix : haveSplit.prefix
  const dropped: string[] = []
  // What ran before `serve` belongs with the command it ran under: when that
  // command is replaced, it goes too, and the line says so.
  // Install's own earlier shapes (the module path a pre-launcher build ran
  // under `node`, npx's `-y` and package) are install's, never reported as
  // the developer's.
  const theirs = replaceCommand ? haveSplit.prefix.filter(t => !isInstallPrefixToken(t) && !wantSplit.prefix.includes(t)) : []
  if (theirs.length > 0) dropped.push(`${theirs.join(' ')} (before serve, with the old command)`)
  // An args value that is not a list cannot be read as arguments.
  if (!have.array && existing.args !== undefined && !Array.isArray(existing.args) && 'args' in desired) {
    dropped.push(`args ${JSON.stringify(existing.args)} (not a list)`)
  }
  const args = [
    ...prefix,
    ...(wantSplit.hasServe ? ['serve'] : []),
    ...written,
    ...haveSplit.developer,
  ]

  const kept: string[] = argItems(haveSplit.developer)
  const entry: Record<string, unknown> = { ...existing }
  for (const [key, value] of Object.entries(desired)) {
    if (key === 'command') {
      entry.command = want.array ? [command, ...args] : command
    } else if (key === 'args') {
      entry.args = args
    } else if (key === 'env_vars' && Array.isArray(value)) {
      // A single name written as a string is read as the list of that name.
      const raw = existing.env_vars
      const names = Array.isArray(raw) ? (raw as unknown[]).map(String)
        : typeof raw === 'string' && raw.length > 0 ? [raw] : []
      if (raw !== undefined && !Array.isArray(raw) && typeof raw !== 'string') {
        dropped.push(`env_vars ${JSON.stringify(raw)} (not a list of names)`)
      }
      const extra = names.filter(n => !(value as unknown[]).includes(n))
      if (extra.length > 0) kept.push(`env_vars ${extra.join(' ')}`)
      entry.env_vars = [...names, ...(value as unknown[]).map(String).filter(n => !names.includes(n))]
    } else {
      if (key in existing && JSON.stringify(existing[key]) !== JSON.stringify(value)) {
        dropped.push(`${key} ${JSON.stringify(existing[key])} (install writes ${JSON.stringify(value)})`)
      }
      entry[key] = value
    }
  }
  for (const key of Object.keys(existing)) {
    if (!(key in desired)) kept.push(key)
  }

  // The same entry in another order is the same entry: compare what each
  // side means, so an equivalent entry is left byte for byte as it is.
  const meaning = (e: Record<string, unknown>): string => {
    const c = entryCommand(e)
    const sp = splitServeArgs(c.args, extraOwned)
    const rest = Object.fromEntries(Object.entries(e)
      .filter(([k]) => k !== 'command' && k !== 'args')
      .sort(([a], [b]) => a.localeCompare(b)))
    return JSON.stringify({
      command: c.command, prefix: sp.prefix, serve: sp.hasServe,
      owned: [...sp.owned].sort(), developer: sp.developer, rest,
    })
  }
  const changed = meaning(entry) !== meaning(existing)
  return { entry: changed ? entry : existing, changed, kept, dropped: changed ? dropped : [] }
}

/**
 * Turn an existing treecontext entry's capture mode on or off, changing
 * nothing else in it: its command, its other owned flags (the transport,
 * the backend flag) and every addition of the developer's stay. Null when
 * the agent has no treecontext entry.
 */
export function setEntryCapture(agent: AgentDefinition, configPath: string, capture: boolean, dryRun: boolean): ActionResult | null {
  if (!existsSync(configPath)) return null
  let existing: unknown
  try {
    const data = agent.configFormat === 'toml-codex'
      ? parseToml(readFileSync(configPath, 'utf8')) as Record<string, unknown>
      : JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>
    existing = ((data[configRootKey(agent)] ?? {}) as Record<string, unknown>).treecontext
  } catch {
    return null
  }
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) return null
  const have = entryCommand(existing as Record<string, unknown>)
  const split = splitServeArgs(have.args)
  const owned = split.owned.filter(t => t !== '--capture' && t !== '--no-capture' && t !== '--debug')
  const args = [...split.prefix, 'serve', ...owned, ...(capture ? ['--capture', '--debug'] : ['--no-capture'])]
  const desired: Record<string, unknown> = have.array
    ? { command: [have.command, ...args] }
    : { command: have.command, args }
  return agent.configFormat === 'toml-codex'
    ? upsertTomlMcp(configPath, desired, false, dryRun, { mode: 'leave', ours: writtenApprovals('codex')[configPath]?.items ?? [] })
    : upsertJsonMcp(configPath, configRootKey(agent), desired, false, dryRun)
}

/** The install output's words for an entry install converged: what it kept, and what it could not. */
function keptDetail(converged: Pick<ConvergedEntry, 'kept' | 'dropped'>, dryRun: boolean, extra: string[] = []): string | undefined {
  const parts: string[] = []
  if (converged.kept.length > 0) parts.push(`${dryRun ? 'would keep' : 'kept'} your ${converged.kept.join(', ')}`)
  if (converged.dropped.length > 0) parts.push(`${dryRun ? 'would not keep' : 'did not keep'} your ${converged.dropped.join(', ')}`)
  parts.push(...extra)
  return parts.length > 0 ? parts.join('; ') : undefined
}

/** The stem every backup of a TOML file install rewrites starts with. */
export function tomlBackupStem(path: string): string {
  return `${path}.treecontext-bak-`
}

/** The UTC moment a backup is named by: YYYYMMDDTHHMMSSZ. */
function backupStamp(at: Date = new Date()): string {
  return at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

/**
 * Rewrite an existing TOML file, keeping its previous bytes beside it first.
 * smol-toml re-serializes the whole file and does not keep comments, so the
 * file as it was goes to a backup of its own, named by the UTC moment
 * (`<file>.treecontext-bak-YYYYMMDDTHHMMSSZ`, a `-2`, `-3`… suffix on a
 * collision), created exclusively: no backup, and no file of the
 * developer's, is ever overwritten, so a second rewrite never replaces the
 * copy that still has the comments. Callers reach this only when the file
 * changes. Returns the words the line adds, naming the exact backup, or
 * nothing for a file that did not exist.
 */
export function writeTomlKeepingBackup(path: string, data: Record<string, unknown>, mode?: number): string[] {
  // D53: a file the developer made read-only, a directory that refuses the
  // write, or a link that resolves nowhere writable is never rewritten (the
  // callers refuse it before any write of the run; this is the last guard).
  // A symlink is written through to where it resolves, the link kept.
  const refused = unwritableFile(path)
  if (refused) throw new Error(refused)
  const place = writeTarget(path)
  const target = place.ok ? place.target : path
  let note: string[] = []
  if (existsSync(target)) {
    const bytes = readFileSync(target)
    const keepMode = statSync(target).mode & 0o777
    const stem = `${tomlBackupStem(path)}${backupStamp()}`
    let bak = stem
    for (let n = 2; ; n++) {
      try {
        writeFileSync(bak, bytes, { flag: 'wx', mode: keepMode })
        break
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
        bak = `${stem}-${n}`
      }
    }
    note = [`comments are not preserved; the file as it was is at ${bak}`]
  }
  atomicWrite(target, stringifyToml(data) + '\n', mode)
  return note
}

export function upsertJsonMcp(
  path: string, rootKey: string, entry: Record<string, unknown>,
  force: boolean, dryRun: boolean,
): ActionResult {
  // A file that does not parse is kept beside itself before the fresh one is
  // written, never in a dry run (which changes nothing and says what a run
  // would do), and never over an earlier backup.
  const { data, corrupt } = readJsonState(path)
  const servers = (data[rootKey] ?? {}) as Record<string, unknown>

  const existing = servers.treecontext
  let report: Pick<ConvergedEntry, 'kept' | 'dropped'> = { kept: [], dropped: [] }
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    // Converge only what install owns (D385), force or not.
    const converged = convergeMcpEntry(existing as Record<string, unknown>, entry, force)
    if (!converged.changed) {
      return { type: 'mcp-config', path, status: 'skipped', detail: 'already configured' }
    }
    servers.treecontext = converged.entry
    report = converged
  } else {
    if (existing !== undefined) report = { kept: [], dropped: [`entry ${JSON.stringify(existing)} (not an object)`] }
    servers.treecontext = entry
  }
  const status = existing ? 'updated' : 'created'
  data[rootKey] = servers

  if (dryRun) {
    const detail = keptDetail(report, dryRun, corrupt
      ? [`the file does not parse as JSON; install would keep it as it is at ${freeBackupPath(path)} and write a fresh one`] : [])
    return { type: 'mcp-config', path, status: 'dry-run', ...(detail ? { detail } : {}) }
  }
  const bak = corrupt ? backupCorrupt(path) : null
  const detail = keptDetail(report, dryRun, bak
    ? [`the file did not parse as JSON, so a fresh one was written; the file as it was is at ${bak}`] : [])
  atomicWrite(path, JSON.stringify(data, null, 2) + '\n')
  return { type: 'mcp-config', path, status, ...(detail ? { detail } : {}) }
}

export function removeJsonMcp(path: string, rootKey: string, dryRun: boolean, dropEmptyRoot = false): ActionResult | null {
  if (!existsSync(path)) return null
  const data = readJsonSafe(path)
  const servers = (data[rootKey] ?? {}) as Record<string, unknown>
  if (!servers.treecontext) return null
  delete servers.treecontext
  // The archived sweep takes a root key it emptied, as treecontext's alone.
  if (dropEmptyRoot && Object.keys(servers).length === 0) delete data[rootKey]
  else data[rootKey] = servers
  if (!dryRun) atomicWrite(path, JSON.stringify(data, null, 2) + '\n')
  return { type: 'mcp-config', path, status: dryRun ? 'dry-run' : 'updated', detail: 'removed' }
}

// ── TOML config merge (Codex) ──────────────────────────────────────

/** What install does about Codex's per-tool approvals in the same rewrite as the entry (D381, D390). */
export interface CodexApprovalPlan {
  /**
   * `write`: approve the four where nothing of the developer's decides them;
   * `remove`: take back what install approved (an off the developer chose);
   * `leave`: write none and take none back (a Codex that cannot read them,
   * or a rewrite about something else).
   */
  mode: 'write' | 'remove' | 'leave'
  /** What install approved in this entry before, by its record. */
  ours: readonly string[]
}

export interface CodexApprovalOutcome {
  /** Tools whose approval this run wrote, or took back. */
  added: string[]
  removed: string[]
  /** Every tool install has approved in the entry afterwards. */
  ours: string[]
  /** The four tools each held by an approval of the developer's. */
  developer: Array<{ tool: string; value: unknown }>
  defaultMode?: unknown
  unwritable?: string
}

export interface TomlMcpResult extends ActionResult {
  approvals?: CodexApprovalOutcome
}

/** The developer's keys under `tools` (every key there but install's own approvals), dotted, for the kept list. */
function developerToolKeys(entry: Record<string, unknown>, ours: readonly string[]): string[] {
  const tools = entry['tools']
  if (tools === undefined) return []
  if (tools === null || typeof tools !== 'object' || Array.isArray(tools)) return ['tools']
  const keys: string[] = []
  for (const [tool, table] of Object.entries(tools as Record<string, unknown>)) {
    if (table === null || typeof table !== 'object' || Array.isArray(table)) { keys.push(`tools.${tool}`); continue }
    for (const [k, v] of Object.entries(table as Record<string, unknown>)) {
      if (k === 'approval_mode' && v === CODEX_APPROVE && ours.includes(tool)) continue
      keys.push(`tools.${tool}.${k}`)
    }
  }
  return keys
}

export function upsertTomlMcp(
  path: string, entry: Record<string, unknown>,
  force: boolean, dryRun: boolean,
  approvals: CodexApprovalPlan = { mode: 'leave', ours: [] },
): TomlMcpResult {
  let data: Record<string, unknown> = {}
  if (existsSync(path)) {
    try {
      data = parseToml(readFileSync(path, 'utf8')) as Record<string, unknown>
    } catch {
      const bakPath = backupCorrupt(path)
      console.error(`[warn] corrupt TOML at ${path} — backed up to ${bakPath}`)
    }
  }

  const servers = (data.mcp_servers ?? {}) as Record<string, unknown>
  const existing = servers.treecontext
  let report: Pick<ConvergedEntry, 'kept' | 'dropped'> = { kept: [], dropped: [] }
  let next: Record<string, unknown>
  let changed: boolean
  if (existing && typeof existing === 'object' && !Array.isArray(existing)) {
    // Converge only what install owns (D385), force or not: the command, its
    // own arguments and the forwarded worker variables (an entry an earlier
    // build wrote without `env_vars` strands every Codex worker's rows);
    // the developer's approvals, enabled tools, env and other args stay.
    const converged = convergeMcpEntry(existing as Record<string, unknown>, entry, force)
    next = converged.entry
    changed = converged.changed
    report = converged
  } else {
    if (existing !== undefined) report = { kept: [], dropped: [`entry ${JSON.stringify(existing)} (not a table)`] }
    next = entry
    changed = true
  }

  // The four approvals, in the same rewrite (one backup), where they are
  // absent and nothing of the developer's decides them (D381, D385, D390).
  let outcome: CodexApprovalOutcome | undefined
  if (approvals.mode === 'write') {
    const merge = withCodexApprovals(next, approvals.ours)
    if (merge.entry) { next = merge.entry; changed = true }
    outcome = {
      added: merge.added, removed: merge.removed, ours: merge.ours, developer: merge.developer,
      ...(merge.defaultMode !== undefined ? { defaultMode: merge.defaultMode } : {}),
      ...(merge.unwritable ? { unwritable: merge.unwritable } : {}),
    }
  } else if (approvals.mode === 'remove') {
    const taken = withoutCodexApprovals(next, approvals.ours)
    if (taken.entry) { next = taken.entry; changed = true }
    outcome = { added: [], removed: taken.removed, ours: [], developer: [] }
  }
  // `tools` is install's where it holds install's approvals: the developer's
  // keys in it are named one by one, never install's as theirs.
  if (report.kept.includes('tools')) {
    report = { ...report, kept: [...report.kept.filter(k => k !== 'tools'), ...developerToolKeys(next, outcome?.ours ?? approvals.ours)] }
  }

  if (!changed) {
    return { type: 'mcp-config', path, status: 'skipped', detail: 'already configured', ...(outcome ? { approvals: outcome } : {}) }
  }
  servers.treecontext = next
  const status = existing ? 'updated' : 'created'
  data.mcp_servers = servers

  if (dryRun) {
    const detail = keptDetail(report, true, existsSync(path) ? [`comments are not preserved; the file as it is would be kept at ${tomlBackupStem(path)}<UTC moment>`] : [])
    return { type: 'mcp-config', path, status: 'dry-run', ...(detail ? { detail } : {}), ...(outcome ? { approvals: outcome } : {}) }
  }
  const detail = keptDetail(report, false, writeTomlKeepingBackup(path, data))
  return { type: 'mcp-config', path, status, ...(detail ? { detail } : {}), ...(outcome ? { approvals: outcome } : {}) }
}

export function removeTomlMcp(path: string, dryRun: boolean): ActionResult | null {
  if (!existsSync(path)) return null
  try {
    const data = parseToml(readFileSync(path, 'utf8')) as Record<string, unknown>
    const servers = (data.mcp_servers ?? {}) as Record<string, unknown>
    if (!servers.treecontext) return null
    delete servers.treecontext
    data.mcp_servers = servers
    const note = dryRun ? [] : writeTomlKeepingBackup(path, data)
    return { type: 'mcp-config', path, status: dryRun ? 'dry-run' : 'updated', detail: ['removed', ...note].join('; ') }
  } catch {
    return null
  }
}

// ── Install's record of the files it wrote (D1758) ─────────────────

/** The line every script install writes carries in its first lines (every published build, D1761). */
const INSTALLED_BY_MARKER = 'Installed by: treecontext install'

const sha256Of = (bytes: string | Buffer): string => createHash('sha256').update(bytes).digest('hex')

/**
 * One entry of install's record for a file install wrote: the real path (links
 * followed, so linked profile folders are one file), the path it was reached
 * by, the client and profile, and what install put there. A whole file carries
 * the fingerprint of its bytes as install left them; a file that cannot be
 * read back has no entry. `profile` is the folder Claude Code read the file
 * from, for Claude Code's own files, else empty.
 */
function writtenEntry(path: string, client: string, what: WrittenWhat, profile = ''): WrittenFile | null {
  const entry: WrittenFile = { real: samePath(path), shown: path, client, profile, what }
  if (what === 'whole-file') {
    try { entry.sha256 = sha256Of(readFileSync(path)) } catch { return null }
  }
  return entry
}

/** Record the files an install step wrote (never in a dry run), in one transaction. */
function recordInstalled(dryRun: boolean, entries: ReadonlyArray<WrittenFile | null>): void {
  if (dryRun) return
  recordWritten(entries.filter((e): e is WrittenFile => e !== null))
}

/** The whole-file entry install's record holds for a real file, if any. */
function wholeFileRecord(path: string, written: readonly WrittenFile[] = readWritten()): WrittenFile | undefined {
  const real = samePath(path)
  return written.find(w => w.what === 'whole-file' && w.real === real)
}

/**
 * A whole file the record names, against what is on disk now: 'match' (the
 * bytes install wrote), 'edited' (they differ: the developer's change), or
 * 'no-record' (an install from before the record, or none that named it).
 */
function wholeFileState(path: string, written: readonly WrittenFile[] = readWritten()): 'match' | 'edited' | 'no-record' {
  const rec = wholeFileRecord(path, written)
  if (rec?.sha256 === undefined) return 'no-record'
  try { return sha256Of(readFileSync(path)) === rec.sha256 ? 'match' : 'edited' } catch { return 'edited' }
}

/**
 * D1762, D1890: install is about to replace a whole file whose bytes are not
 * the new content. Where its record says what it wrote there, a file that is
 * still that needs no copy, and any other is the developer's edit. Where the
 * record does not name the file (`0.1.0-beta.5` and earlier kept no such
 * record) an edit cannot be told from an older build's text, so it is kept
 * too. The copy goes under the store's own home, in a folder dated by the UTC
 * moment. Returns the words install's line for the file adds, or null where
 * there is nothing to keep. Where no copy can be made it throws, naming the
 * file, so the caller never replaces it (D1892). A dry run copies nothing and
 * says what an install would (D1891).
 */
function keepEditedCopy(path: string, content: string, written: readonly WrittenFile[], dryRun: boolean): string | null {
  let current: Buffer
  try { current = readFileSync(path) } catch { return null }
  const recorded = wholeFileRecord(path, written)?.sha256
  if (sha256Of(current) === recorded || current.toString('utf8') === content) return null
  const replaced = join(dirname(installStatePath()), 'replaced')
  const stem = `${basename(dirname(path))}-${basename(path)}`
  const words = (copy: string): string => recorded === undefined
    ? `the file is from an earlier install that left no record of it, so install cannot tell an edit of yours from an older build's text: a copy of it as it was ${dryRun ? 'would be' : 'is'} kept at ${copy}`
    : `the file had been edited since install wrote it: your edited copy ${dryRun ? 'would be' : 'is'} kept at ${copy}`
  if (dryRun) return words(join(replaced, '<UTC moment>', stem))
  const dir = join(replaced, backupStamp())
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    for (let n = 1; ; n++) {
      const dest = join(dir, n === 1 ? stem : `${stem}-${n}`)
      try { copyFileSync(path, dest, fsConstants.COPYFILE_EXCL); return words(dest) } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || n > 50) throw e
      }
    }
  } catch (e) {
    // The system's own words up to the path they name, which is said here whole.
    const why = (e instanceof Error ? e.message : String(e)).split(', ')[0]
    throw new Error(`${path} was left as it was: it may hold an edit of yours, and install could not keep a copy of it under ${replaced} (${why}). Once a folder can be made there, run install again`, { cause: e })
  }
}

/** Whether a script carries install's marker line among its first lines (D1761). */
function carriesInstallMarker(path: string): boolean {
  try {
    const st = lstatSync(path)
    if (!st.isFile()) return false
    return readFileSync(path, 'utf8').split(/\r?\n/, 8).some(l => l.includes(INSTALLED_BY_MARKER))
  } catch { return false }
}

// ── Hook installation ──────────────────────────────────────────────



/** Windows needs a .cmd extension for a hook script to be executable. */
function hookScriptExt(platform: Platform = process.platform as Platform): string {
  return platform === 'win32' ? '.cmd' : ''
}

/**
 * Absolute paths of the Claude Code hook scripts, named as they actually land
 * on this platform.
 *
 * `install` and `doctor` MUST agree on these names, and they did not: install
 * appended `.cmd` on Windows while doctor's presence check listed the six
 * scripts extensionless. Every Windows install therefore wrote six working
 * hooks and was then told "hooks missing", with an offered fix
 * (`install --force --agent claude`) that rewrote the same six files and left
 * the warning exactly where it was — a loop the user cannot break. The same
 * extensionless paths made the legacy bare-`node` check dead on Windows.
 *
 * One definition, so the two sides cannot drift apart again. `platform` is
 * injectable for the same reason getConfigPath's is: the defect is invisible
 * on the platform the suite usually runs on.
 */
export function claudeHookScriptPaths(platform: Platform = process.platform as Platform): string[] {
  const hooksDir = join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME)
  const ext = hookScriptExt(platform)
  return CLAUDE_HOOK_SCRIPTS.map(n => join(hooksDir, `${TC_HOOK_PREFIX}${n}${ext}`))
}
/** Another prefix the sweeps of the hook scripts folder look at (D1761, D1769),
 *  taking only a script with install's marker line. Never read off a hook
 *  command: a `cbm-` hook in a settings file is another tool's (D1877). */
const LEGACY_SCRIPT_PREFIXES = ['cbm-']

/**
 * Agent slugs whose entry always serves in capture mode: Claude Code, the
 * reference platform, whose hooks block install always writes.
 *
 * Codex CLI and Antigravity CLI are captured too, from their version
 * floors, but not through this set: their entries serve in capture mode
 * exactly while treecontext's hooks are in their own hooks files
 * (`captureHooksInstalled`, D386, D406, D413). Every other agent gets its
 * MCP registration alone, because a hook config a user can see in their
 * settings reads as a promise that capture is running
 * (`src/hooks/README.md`).
 */
export const CAPTURE_PLATFORMS = new Set(['claude'])

/**
 * Clients that keep their own hook configuration rather than reading the
 * Claude settings file, so capture reaches them only through hooks written
 * there: Codex CLI (D154), whose own block install writes from 0.167.0
 * with no flag (D406, codex-hooks.ts; the --experimental-capture copy of
 * earlier builds is gone, and install still knows it by its commands).
 * Gemini CLI, the other copying client, is retired (D399): its translated
 * copy is only ever removed, by uninstall's archived sweep.
 */
export const COPYING_CLIENTS = new Set(['codex'])

/**
 * Whether a capture hooks block runs for an agent, which is when its entry
 * starts the server in capture mode (D386: "a capture-mode line on a client
 * nothing captures is the promise D29 forbids", so a client whose hooks do
 * run gets capture): Claude Code always; a copying client when its copy is
 * installed (by the experimental flag naming it in this run, or an earlier
 * copy still in place); Cursor whenever the Claude Code block is installed,
 * since it reads that block by default; VS Code when the block is installed
 * and chat.useClaudeHooks is on. Install writes the entry from it and doctor
 * reads the entry against it, so the two cannot disagree; a VS Code setting
 * toggled after install is the disagreement doctor names.
 *
 * `claudeBlockPlanned` is a dry run that would write the Claude Code block
 * before this agent: the block is not on disk yet, but the plan writes it.
 */
export function captureHooksInstalled(
  agent: AgentDefinition, platform: Platform,
  opts: { codexCapture?: boolean; claudeBlockPlanned?: boolean; agyCapture?: boolean } = {},
): boolean {
  if (CAPTURE_PLATFORMS.has(agent.slug)) return true
  if (agent.slug === 'agy') {
    // D386, D413: treecontext's named hook in agy's hooks file
    // (agyHooksPresent), the one reading install, uninstall and doctor
    // share; or what this run's hooks step leaves there.
    if (opts.agyCapture !== undefined) return opts.agyCapture
    return agyHooksPresent()
  }
  if (!agent.hooks) return false
  if (agent.slug === 'codex') {
    // D386, D406: treecontext's hooks in Codex's hooks file, whichever
    // build wrote them (codexHooksPresent), the one reading install,
    // uninstall and doctor share; or a dry run's plan of what its hooks
    // step would leave there.
    if (opts.codexCapture !== undefined) return opts.codexCapture
    return codexHooksPresent()
  }
  if (AS_IS_CLIENTS.has(agent.slug)) {
    const block = opts.claudeBlockPlanned === true || asIsHooksBlockState(platform) !== 'absent'
    if (!block) return false
    if (agent.slug === 'cursor') return true
    const settings = vscodeUserSettingsPath(platform)
    return settings != null && vscodeClaudeHooksSetting(settings) === 'on'
  }
  return false
}

/**
 * Whether a serve argument list starts the server in capture mode, as the
 * CLI parses it: the last of `--capture` / `--no-capture` wins, and with
 * neither the server takes `capture` from its config file (applyConfigFile),
 * which doctor reads as the global one, `configCapture`.
 */
export function serveCaptures(args: readonly string[], configCapture: boolean): boolean {
  const on = args.lastIndexOf('--capture')
  const off = args.lastIndexOf('--no-capture')
  if (on < 0 && off < 0) return configCapture
  return on > off
}

/** The global config's `[server] capture`, which a server started with no capture flag takes. */
function globalConfigCapture(): boolean {
  try {
    const data = parseToml(readFileSync(join(homedir(), '.treecontext', 'config.toml'), 'utf8')) as Record<string, unknown>
    return ((data.server ?? {}) as Record<string, unknown>).capture === true
  } catch {
    return false
  }
}

/**
 * Clients that read the Claude settings file as-is (D154): the installer
 * writes nothing for them (D208, D226). Their old adapters
 * (src/hooks/vscode, src/hooks/cursor) left the build with the
 * experimental flag (D406); uninstall still removes what earlier builds
 * wrote, and doctor flags such a copy as a second route.
 */
export const AS_IS_CLIENTS = new Set(['vscode', 'cursor'])

// States the TRIGGER_CORE orientation protocol (instructions.ts) with
// hook-channel framing; protocol conformance is enforced by
// tests/server/instructions-drift.test.ts.
export const SESSION_REMINDER_TEXT = `CRITICAL - Treecontext Session Orientation (do this BEFORE responding or calling any other tool):
1. treecontext_status — check for resume_pointers (nodes tagged next_session=true or status=active)
2. If resume_pointers exist, treecontext_export(node_id) on each one — these are plans and active threads from the prior session
3. treecontext_query("${ORIENTATION_QUERY}") — it recovers the thread around those pointers
Only THEN respond to the user. Skipping this re-litigates prior decisions and loses session continuity.
When you later write a plan/close-out that replaces one of these pointers, pass supersedes: [old_node_ids] to treecontext_insert.`

/** D1882: how the reminder script tells a subagent's compaction from its
 *  session's start, by the event on its stdin: Claude Code (from 2.1.323)
 *  names the subagent there (`"agent_id":"<id>"`), beside the session's own
 *  id. The key's own quotes are part of each pattern, so JSON quoted inside
 *  another field (its quotes escaped) is no match, nor is an id that is
 *  empty or null. `agent_type` alone is no sign (D1881).
 *  POSIX: a `grep` pattern. A terminal on stdin is a hand run, never read.
 *  Windows: a `findstr` pattern with no quote in it, since a quote inside
 *  the string would change how cmd reads the rest of its line; the two
 *  characters that are no letter, digit or underscore stand for it. */
const REMINDER_SUBAGENT_GREP = '"agent_id"[[:space:]]*:[[:space:]]*"[^"]'
const REMINDER_SUBAGENT_FINDSTR = '[^a-z_]agent_id[^a-z_] *: *[^ a-z0-9][0-9a-zA-Z]'

export function sessionReminderContent(platform: NodeJS.Platform = process.platform): string {
  if (platform === 'win32') {
    const unlessSubagent = `REM Not said to a subagent whose conversation was compacted: its event names it.\r\nfindstr /R /C:"${REMINDER_SUBAGENT_FINDSTR}" >nul && exit /b 0\r\n`
    return `@echo off\r\nREM treecontext: session-start orientation reminder\r\nREM Installed by: treecontext install\r\n${unlessSubagent}echo ${SESSION_REMINDER_TEXT.replace(/\n/g, '\r\necho ')}\r\n`
  }
  return `#!/bin/bash
# treecontext: session-start orientation reminder
# Installed by: treecontext install
# Not said to a subagent whose conversation was compacted: its event names it.
if [ ! -t 0 ] && grep -q '${REMINDER_SUBAGENT_GREP}'; then exit 0; fi
cat << 'REMINDER'
${SESSION_REMINDER_TEXT}
REMINDER
`
}

/** The hook scripts whose stdout is `{}` and exit 0 whatever node does:
 *  agy's (D413) and the call record's (D1240). */
const PRINTS_EMPTY_OBJECT: ReadonlySet<string> = new Set(['agy', 'call-record'])

export function hookScriptContent(event: string, debug = false): string {
  const cliPath = resolveCliPath()
  if (process.platform === 'win32') {
    const dbgLine = debug ? 'set TREECONTEXT_DEBUG=1\r\n' : ''
    // Was `"<execPath>" "<cli>" hook <event> 2>nul` — pinned only, with NO
    // fallback and no verification. A routine node upgrade that moves execPath
    // stranded every capture hook, and `2>nul` meant the user never saw it.
    // The POSIX branch survives that through its discovery chain; this now
    // does too, through the shared snippet.
    //
    // `exit /b 0` is this dialect's spelling of the exit-status guarantee the
    // POSIX branch below documents. Batch has no exec, so the dispatch is
    // already an ordinary child and the script's own status is the last word:
    // one line covers a missing module, a missing interpreter and anything
    // else, where the POSIX branch needs a pre-exec guard.
    return `@echo off\r\nREM treecontext: ${event} hook\r\nREM Installed by: treecontext install\r\nsetlocal\r\n${dbgLine}${windowsNodeResolveSnippet(verifiedNode())}${windowsCliResolveSnippet(cliPath)}"%TC_NODE%" "%TC_CLI%" hook ${event} %* ${PRINTS_EMPTY_OBJECT.has(event) ? '>nul 2>nul\r\necho {}' : '2>nul'}\r\nexit /b 0\r\n`
  }
  const prefix = debug ? 'TREECONTEXT_DEBUG=1 ' : ''
  // Resolve node at runtime via the shared snippet (PATH → nvm/fnm glob →
  // embedded execPath). None alone is enough: `command -v node` misses the
  // minimal PATH that GUI/router launches (ccs/ccr, launchd) hand hooks; the
  // version-manager glob survives upgrades where a hardcoded path is stranded
  // (v24.17→24.18 deletes the old dir → exec fails 127); execPath is the
  // last-resort fallback for exotic layouts. The MCP launcher reuses the
  // identical snippet — see mcpLauncherScriptContent.
  //
  // The GUARD line is the exit-status guarantee (ruling 2026-08-15: a hook
  // exit is NEVER non-zero — Claude Code acts on these codes, and a capture
  // channel that is merely broken must not also perturb the session). The CLI
  // honours that ruling from the inside for every failure after it loads (see
  // the hook fast path in cli.ts); the two it cannot answer for are failing to
  // load at all — a TC_CLI pin that died with its directory and a fallback
  // search that came up empty, which exits MODULE_NOT_FOUND — and an
  // interpreter that will not execute, which exits 126/127 from the shell.
  // `exec` puts both beyond reach of the trailing `exit 0`, because exec has
  // already replaced this shell. So the resolution is checked BEFORE the exec
  // rather than the exec being dropped:
  //
  // dropping exec would break session identity. Both this script and the MCP
  // launcher exec into node so the node process's own `process.ppid` IS the
  // claude process's pid, which is the exact, race-free key the session beacon
  // is built on (docs/session-identity.md §3, rung 1 'pid'; see
  // src/session-beacon.ts and src/hooks/session-start.ts). Leave a shell in
  // between and the beacon is keyed on a shell pid that dies immediately and
  // is recycled — the agent wrappers can drop exec because they carry no such
  // key, these cannot.
  // Antigravity CLI reads a hook's stdout and wants one JSON object (D413):
  // its script runs node as a child, never through exec (agy's hooks carry
  // no pid-keyed identity), lets nothing node prints through, and answers
  // `{}` and exit 0 whatever node does: missing, too old, a CLI that throws.
  // The call record (D1240) answers the same way: a PreToolUse hook decides
  // no permission, and a client that reads the Claude settings file (VS Code)
  // documents `{}` as "no decision".
  if (PRINTS_EMPTY_OBJECT.has(event)) {
    return `#!/bin/bash
# treecontext: ${event} hook
# Installed by: treecontext install
${posixNodeResolveSnippet(verifiedNode())}
${posixCliResolveSnippet(cliPath)}
if [ -x "$TC_NODE" ] && [ -f "$TC_CLI" ]; then
  ${prefix}"$TC_NODE" "$TC_CLI" hook ${event} "$@" >/dev/null 2>&1
fi
printf '{}\\n'
exit 0
`
  }
  return `#!/bin/bash
# treecontext: ${event} hook
# Installed by: treecontext install
${posixNodeResolveSnippet(verifiedNode())}
${posixCliResolveSnippet(cliPath)}
[ -x "$TC_NODE" ] && [ -f "$TC_CLI" ] || exit 0
${prefix}exec "$TC_NODE" "$TC_CLI" hook ${event} "$@" 2>/dev/null
exit 0
`
}

/**
 * Write one of treecontext's own scripts (D1858): nothing where it already is
 * as this build writes it, else whole, by a rename, so a hook that starts in
 * that moment never reads it cut short. A script that is there keeps its mode;
 * one its owner could not run gets the usual one back.
 */
function writeOwnScript(path: string, content: string): 'created' | 'updated' | 'unchanged' {
  let mode: number | undefined = 0o755
  const existed = existsSync(path)
  if (existed && (statSync(path).mode & 0o100) !== 0) mode = undefined
  if (!atomicWrite(path, content, mode)) return 'unchanged'
  return existed ? 'updated' : 'created'
}

/**
 * Write the MCP launcher wrapper (mcpLauncherPath). Idempotent; overwrites so
 * a repo move or resolution-logic change propagates on `install`. Referenced
 * by every non-npx agent's MCP `command`, so it is installed once up front,
 * independent of which agents use claude-format hooks.
 */
function installMcpLauncher(dryRun: boolean): ActionResult {
  const scriptPath = mcpLauncherPath()
  const content = mcpLauncherScriptContent()
  const kept = keepEditedCopy(scriptPath, content, readWritten(), dryRun)
  if (dryRun) return { type: 'hook-script', path: scriptPath, status: 'dry-run', ...(kept ? { detail: kept } : {}) }
  const status = writeOwnScript(scriptPath, content)
  recordInstalled(false, [writtenEntry(scriptPath, 'shared', 'whole-file')])
  return { type: 'hook-script', path: scriptPath, status, ...(kept ? { detail: kept } : {}) }
}

// Exported so the loop-closing test can drive the real writer against a
// sandboxed HOME: whatever install writes has to satisfy the check that
// grades it, and asserting that against a hand-rolled imitation of what
// install writes would only ever prove the imitation right.
export function installClaudeHookScripts(
  dryRun: boolean, debug = false,
  /** The scripts a dry run has already said a copy of would be kept, for another client (D1891). */
  planned: Set<string> = new Set(),
): ActionResult[] {
  const results: ActionResult[] = []
  const hooksDir = join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME)

  // Remove legacy hook scripts (e.g. cbm-*) that are now superseded
  if (existsSync(hooksDir)) {
    for (const name of readdirSync(hooksDir)) {
      if (LEGACY_SCRIPT_PREFIXES.some(p => name.startsWith(p))) {
        const scriptPath = join(hooksDir, name)
        // D1769: the marker rule of D1761 holds here too. No published build
        // wrote a `cbm-` script (the prefix is in the 0.1.0-beta.1 source only
        // as a name to clean up, never as one written), so a file with no
        // marker line is the developer's, or another program's: kept, and named.
        if (!carriesInstallMarker(scriptPath)) {
          const why = `it has no "${INSTALLED_BY_MARKER}" line, so install did not write it`
          results.push({ type: 'hook-script', path: scriptPath, status: 'skipped', detail: `kept: ${why}` })
          continue
        }
        if (!dryRun) unlinkSync(scriptPath)
        results.push({ type: 'hook-script', path: scriptPath, status: dryRun ? 'dry-run' : 'updated', detail: 'removed legacy' })
      }
    }
  }

  // Names come from claudeHookScriptPaths so doctor's presence check and this
  // write can never disagree about the .cmd extension again.
  const bodies: Record<string, string> = {
    'session-reminder': sessionReminderContent(),
    'session-start': hookScriptContent('session-start', debug),
    'pre-compact': hookScriptContent('pre-compact', debug),
    // D1640: the compaction's own summary, one row per compaction.
    'post-compact': hookScriptContent('post-compact', debug),
    'post-tool-use': hookScriptContent('post-tool-use', debug),
    'user-prompt-submit': hookScriptContent('user-prompt-submit', debug),
    'stop': hookScriptContent('stop', debug),
    'subagent-start': hookScriptContent('subagent-start', debug),
    'subagent-stop': hookScriptContent('subagent-stop', debug),
    // D519, D607: the client's session-end and failure events, held.
    'session-end': hookScriptContent('session-end', debug),
    'stop-failure': hookScriptContent('stop-failure', debug),
    // D413: Antigravity CLI's named hook, the event after the script's path.
    'agy': hookScriptContent('agy', debug),
    // D1240: who makes each treecontext call (PreToolUse).
    'call-record': hookScriptContent('call-record', debug),
    // D1816: a turn an interrupt ended, and the calls it stopped.
    'interrupt': hookScriptContent('interrupt', debug),
  }
  const scripts: Array<[string, string]> = claudeHookScriptPaths().map((p) => {
    const stem = basename(p).slice(TC_HOOK_PREFIX.length).replace(/\.cmd$/, '')
    const body = bodies[stem]
    if (body === undefined) throw new Error(`no body for hook script ${stem}`)
    return [basename(p), body]
  })

  const written = readWritten()
  const entries: Array<WrittenFile | null> = []
  for (const [name, content] of scripts) {
    const scriptPath = join(hooksDir, name)
    // D1762, D1890: a copy of what may be the developer's edit is kept before the script is replaced.
    const kept = keepEditedCopy(scriptPath, content, written, dryRun)
    if (dryRun) {
      // An install copies once, at the first client that runs the script: the plan says it once.
      if (planned.has(scriptPath)) { results.push({ type: 'hook-script', path: scriptPath, status: 'dry-run' }); continue }
      planned.add(scriptPath)
      results.push({ type: 'hook-script', path: scriptPath, status: 'dry-run', ...(kept ? { detail: kept } : {}) })
      continue
    }
    const status = writeOwnScript(scriptPath, content)
    entries.push(writtenEntry(scriptPath, 'claude', 'whole-file'))
    results.push({
      type: 'hook-script', path: scriptPath,
      status,
      ...(kept ? { detail: kept } : {}),
    })
  }
  recordInstalled(dryRun, entries)

  // Also remove old extensionless scripts on Windows (from prior installs)
  if (process.platform === 'win32') {
    for (const [name] of scripts) {
      const oldPath = join(hooksDir, name.replace(/\.cmd$/, ''))
      if (existsSync(oldPath)) {
        if (!dryRun) try { unlinkSync(oldPath) } catch { /* best-effort */ }
        results.push({ type: 'hook-script', path: oldPath, status: dryRun ? 'dry-run' : 'updated', detail: 'removed extensionless' })
      }
    }
  }

  return results
}

// Exported for the same loop-closing reason as installClaudeHookScripts:
// the sweep's sparing rules (MCP launcher under --hooks-only, other agents'
// wrappers always) are claims about what uninstall actually leaves behind.
export function removeClaudeHookScripts(
  dryRun: boolean, hooksOnly = false, spareClaudeScripts = false, spareLauncher = false,
  /** Hook commands left in a settings file: the scripts they run stay (D1853). */
  leftCommands: readonly string[] = [],
): ActionResult[] {
  const results: ActionResult[] = []
  const hooksDir = join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME)
  if (!existsSync(hooksDir)) return results
  // Scripts a Codex copy still runs (uninstall's refusal, D225).
  const sparedScripts = new Set(claudeHookScriptPaths().map(p => basename(p))
    .filter(name => spareClaudeScripts || leftCommands.some(c => runsOwnHookScript(withHomeSpelledOut(c), [name.replace(/\.cmd$/, '')]))))

  // The MCP launcher shares this directory and prefix but is not a hook:
  // --hooks-only keeps the MCP registration, and the registration points
  // at this script — deleting it left a working config aimed at nothing
  // (F1 defect, 2026-08-15). A full uninstall still takes it.
  // Every other agent's MCP entry starts the server through this launcher
  // too, so uninstalling Claude Code alone keeps it while one of them is
  // still wired; it goes with the last entry that names it.
  const spared = hooksOnly || spareLauncher ? basename(mcpLauncherPath()) : null
  const ownedPrefixes = [TC_HOOK_PREFIX, ...LEGACY_SCRIPT_PREFIXES]
  const written = readWritten()
  // The other agents' wrappers share this directory and prefix but belong to
  // THEIR uninstall branches (removeAgentHookWrappers): sweeping them here
  // while a still-installed vscode/codex/cursor config references
  // them leaves a working config aimed at nothing — the same F1 shape the
  // `spared` comment above documents for the MCP launcher.
  const agentWrapperPrefixes = (Object.keys(AGENT_HOOK_WRAPPER_STEMS) as AgentHookAgent[])
    .map(a => `${TC_HOOK_PREFIX}${a}-`)
  for (const name of readdirSync(hooksDir)) {
    if (name === spared) continue
    if (sparedScripts.has(name)) continue
    if (agentWrapperPrefixes.some(p => name.startsWith(p))) continue
    if (ownedPrefixes.some(p => name.startsWith(p))) {
      const scriptPath = join(hooksDir, name)
      // D1761: a name with an owned prefix is not enough; the script must say
      // install wrote it, and, where the record names it, still be what install
      // wrote. Anything else is the developer's: kept, and named.
      const why = notInstallsToDelete(scriptPath, written)
      if (why !== null) {
        results.push({ type: 'hook-script', path: scriptPath, status: 'skipped', detail: `kept: ${why}` })
        console.log(`kept ${scriptPath}: ${why}`)
        continue
      }
      if (!dryRun) unlinkSync(scriptPath)
      results.push({ type: 'hook-script', path: scriptPath, status: dryRun ? 'dry-run' : 'updated', detail: 'removed' })
    }
  }
  return results
}

/**
 * Why a script in treecontext's hooks folder is not install's to delete (D1761),
 * or null where it is: it carries no `Installed by: treecontext install` line
 * among its first lines (a script of the developer's whose name starts as
 * treecontext's does), or install's record names it and its bytes are no
 * longer the ones install wrote.
 */
function notInstallsToDelete(scriptPath: string, written: readonly WrittenFile[]): string | null {
  if (!carriesInstallMarker(scriptPath)) return `it has no "${INSTALLED_BY_MARKER}" line, so install did not write it`
  if (wholeFileState(scriptPath, written) === 'edited') return 'you edited it after install wrote it'
  return null
}

// ── Agent hook wrapper scripts (vscode / codex / cursor; gemini's swept only) ──
//
// These agents' hook configs used to carry `"<execPath>" "<entry.js>"`
// verbatim — both halves version-stamped for a global install, so the same
// nvm upgrade that once stranded the Claude hooks stranded these four AND
// their interpreter in one stroke, with no resolution chain to survive on.
// They now point at generated wrapper scripts, exactly the arrangement the
// Claude hooks and the MCP launcher already survive upgrades with.
//
// The wrappers live in the treecontext-owned ~/.claude/hooks directory
// beside tc-mcp-serve — which every agent's MCP config already references,
// so the location is agent-neutral by precedent, and the tc- prefix sweep
// in removeClaudeHookScripts cleans them up on uninstall.

/** Hook entry-point stems per agent, mirroring dist/hooks/<agent>/<stem>.js. */

export type AgentHookAgent = keyof typeof AGENT_HOOK_WRAPPER_STEMS

export function agentHookWrapperPath(agent: AgentHookAgent, stem: string): string {
  const ext = process.platform === 'win32' ? '.cmd' : ''
  return join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME, `${TC_HOOK_PREFIX}${agent}-${stem}${ext}`)
}

/**
 * Body of an agent hook wrapper: the same TC_NODE + TC_CLI resolution the
 * Claude hook scripts carry, dispatching to the agent's entry point instead
 * of `cli.js hook <event>`. The module search is re-rooted at
 * dist/hooks/<agent>/<stem>.js — the entry lives in the same version-stamped
 * package directory as cli.js and vanishes with it.
 *
 * stderr is NOT suppressed (unlike the Claude hook scripts): these runners
 * are opt-in experimental capture, and what their hosts do with hook stderr
 * is theirs to decide — swallowing it here is exactly what hid the original
 * breakage. Args and stdin flow through so a runner that hands the payload
 * either way keeps working.
 *
 * The exit status IS masked (plain invocation + exit 0, no exec): capture is
 * passive and must never block the host, but Cursor's beforeSubmitPrompt
 * acts on hook exit codes — a stranded install execing a
 * gone interpreter would hand them the shell's 126/127 and perturb the
 * user's prompt flow instead of merely losing capture. The Claude wrappers
 * get the same guarantee from the CLI itself (hook exits are NEVER non-zero,
 * ruling 2026-08-15); these entry points are reached without the CLI, so the
 * wrapper is where the guarantee has to live.
 */
export function agentHookWrapperContent(agent: AgentHookAgent, stem: string): string {
  const entryPath = resolve(dirname(resolveCliPath()), '..', 'hooks', agent, `${stem}.js`)
  if (process.platform === 'win32') {
    const rel = `dist\\hooks\\${agent}\\${stem}.js`
    return `@echo off\r\nREM treecontext: ${agent} ${stem} hook\r\nREM Installed by: treecontext install\r\nsetlocal\r\n${windowsNodeResolveSnippet(verifiedNode())}${windowsCliResolveSnippet(entryPath, rel)}"%TC_NODE%" "%TC_CLI%" %*\r\nexit /b 0\r\n`
  }
  return `#!/bin/bash
# treecontext: ${agent} ${stem} hook
# Installed by: treecontext install
${posixNodeResolveSnippet(verifiedNode())}
${posixCliResolveSnippet(entryPath, `dist/hooks/${agent}/${stem}.js`)}
"$TC_NODE" "$TC_CLI" "$@"
exit 0
`
}


/**
 * Remove one agent's hook wrappers. Owned by that agent's uninstall branch —
 * NOT by the claude tc- sweep, which spares them: `uninstall claude` on a
 * machine that still runs cursor capture must not delete the scripts
 * cursor's config points at. Gemini CLI's, from earlier builds, go with the
 * archived sweep (D399). Both dialect spellings are taken, so a
 * cross-platform home sync never strands the other platform's copy. One a
 * hook command left in a client's file still names stays (D1854).
 */
export function removeAgentHookWrappers(agent: AgentHookAgent, dryRun: boolean, leftCommands: readonly string[] = []): ActionResult[] {
  const results: ActionResult[] = []
  const hooksDir = join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME)
  const written = readWritten()
  for (const stem of AGENT_HOOK_WRAPPER_STEMS[agent]) {
    for (const ext of ['', '.cmd']) {
      const scriptPath = join(hooksDir, `${TC_HOOK_PREFIX}${agent}-${stem}${ext}`)
      if (!existsSync(scriptPath)) continue
      if (leftCommands.some(c => runsOwnHookScript(withHomeSpelledOut(c), [`${TC_HOOK_PREFIX}${agent}-${stem}`]))) continue
      // D1761: one with no marker line of install's, or that its record names and the developer edited, is kept, and named.
      const why = notInstallsToDelete(scriptPath, written)
      if (why !== null) {
        results.push({ type: 'hook-script', path: scriptPath, status: 'skipped', detail: `kept: ${why}` })
        console.log(`kept ${scriptPath}: ${why}`)
        continue
      }
      if (!dryRun) unlinkSync(scriptPath)
      results.push({ type: 'hook-script', path: scriptPath, status: dryRun ? 'dry-run' : 'updated', detail: 'removed' })
    }
  }
  return results
}

/**
 * First problem among an agent's hook wrappers, or null — doctor's read of the
 * same classes hookScriptIssue grades for the Claude scripts. The bodies are
 * where a stale TC_CLI pin with an empty fallback search hides.
 *
 * A wrapper that is simply ABSENT used to be waved through here, on the claim
 * that the config-command grading catches it. It did not: that grading walks
 * `command` keys, and Copilot's schema carries the invocation under
 * `bash`/`powershell` — so a deleted tc-vscode-* wrapper was invisible to
 * doctor from both sides at once. collectCommandStrings now reads those keys
 * too, and this reads the config's own commands (`referenced`) so a wrapper
 * the agent will actually try to run is reported when it is not there. A
 * wrapper nothing references is still not judged: an agent installed without
 * `--experimental-capture` has no wrappers by design.
 */
export function agentHookWrapperIssue(
  agent: AgentHookAgent, referenced: readonly string[] = [],
): string | null {
  for (const stem of AGENT_HOOK_WRAPPER_STEMS[agent]) {
    const p = agentHookWrapperPath(agent, stem)
    if (!existsSync(p)) {
      // Matched on the file NAME: a command spells the path with forward
      // slashes even on Windows (claudeHookCommand) while the wrapper path
      // keeps native separators, and the name is the half both dialects agree
      // on. It is tc-<agent>-<stem>, so it collides with nothing else.
      const name = basename(p)
      if (referenced.some(c => c.includes(name))) {
        return `hook wrapper ${name}: referenced by the hook config but missing from disk — capture records nothing; reinstall`
      }
      continue
    }
    const issue = hookScriptIssue(readFileSync(p, 'utf8'))
    if (issue) return `hook wrapper ${basename(p)}: ${issue}`
  }
  return null
}

export interface ClaudeHookEntry {
  type: string
  command: string
  /** Which shell Claude Code should run `command` in. Windows only — see
   *  hookShellFor. Absent on POSIX, where `sh -c` is the only option. */
  shell?: HookShell
  /** Seconds before the client cancels the hook; written only where its
   *  default would cut a hook short (SessionEnd, SESSION_END_HOOK_TIMEOUT_S). */
  timeout?: number
}

/** The shells Claude Code will hand a hook command to. */
export type HookShell = 'bash' | 'powershell'

export interface ClaudeHookMatcher {
  matcher?: string
  hooks: ClaudeHookEntry[]
}

/**
 * A hook path as Claude Code's settings.json should carry it.
 *
 * Claude Code runs a hook command THROUGH A SHELL, and on Windows the shell
 * seen in the field is bash (Git Bash on PATH), not cmd — beta reports carry
 * `/usr/bin/bash: line 1:` on every hook error. Two consequences, both
 * verified against bash rather than assumed:
 *
 *   BACKSLASHES ARE ESCAPES. A bare `C:\Users\user\.claude\hooks\tc-stop.cmd`
 *   reaches bash as `C:Usersuser.claudehookstc-stop.cmd` — every separator
 *   eaten — so every hook fails with "command not found" and capture silently
 *   records nothing. Forward slashes are the only form that survives, and
 *   Windows accepts them.
 *
 *   A STRING WITH NO SLASH IS A COMMAND NAME. Quoting alone does not fix it:
 *   bash only treats an argument as a path if it contains `/`, so a quoted
 *   backslash path is looked up in PATH instead of opened. Both halves are
 *   needed, which is why this does not simply add quotes.
 *
 * The quotes are for paths containing spaces (`C:\Users\John Smith` is
 * ordinary, and `/Users/John Smith` equally so), which is why POSIX gets them
 * too — an unquoted path with a space split into two arguments on every
 * platform. Residual, stated rather than hidden: a `$` in the path still
 * expands inside double quotes. Single quotes would stop that and break cmd,
 * and `$` in a Windows profile name is rare enough to be the better trade.
 */
/**
 * Which shell will run our hooks on this machine.
 *
 * Claude Code's own rule (docs: hooks): `sh -c` on macOS and Linux, Git Bash
 * on Windows, PowerShell on Windows when Git Bash is not installed. We mirror
 * that detection so the command form we write matches the shell that will
 * read it, and we ALSO write the `shell` field so the pairing does not rest
 * on two independent detections agreeing forever.
 *
 * `bash.exe` in System32 is deliberately not accepted: that is the WSL
 * launcher, not Git Bash. Treating it as Git Bash would write bash-form
 * commands for a machine whose Claude Code falls back to PowerShell — the
 * exact mismatch this function exists to prevent.
 */
export function hookShellFor(platform: NodeJS.Platform = process.platform): HookShell {
  if (platform !== 'win32') return 'bash'
  const candidates = [
    join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
    join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Git', 'bin', 'bash.exe'),
    join(process.env['LOCALAPPDATA'] ?? '', 'Programs', 'Git', 'bin', 'bash.exe'),
  ]
  if (candidates.some(p => p && existsSync(p))) return 'bash'
  try {
    const found = execFileSync('where', ['bash.exe'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
    const real = found.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
      .filter(p => !/\\System32\\/i.test(p) && !/\\SysWOW64\\/i.test(p))
    if (real.length > 0) return 'bash'
  } catch { /* `where` found nothing, or is unavailable */ }
  return 'powershell'
}

/**
 * A hook path as Claude Code's settings.json should carry it, in the form the
 * shell that will run it actually understands.
 *
 * There is no single string that works everywhere, which is why this takes
 * the shell rather than guessing:
 *
 *   BASH (macOS, Linux, and Windows with Git Bash). Backslashes are escapes,
 *   so a bare `C:\Users\user\...` arrives as `C:Usersuser...` and the hook
 *   silently never runs — the defect 0.0.13-beta was cut for. Quoting alone
 *   does not fix it either: quoted, the backslashes survive but leave a
 *   string containing no `/`, which bash resolves as a command NAME against
 *   PATH instead of opening as a file. Forward slashes AND quotes are both
 *   required. Windows accepts forward slashes, and this form is valid in cmd
 *   too, which costs nothing and covers any host that ever uses it.
 *
 *   POWERSHELL (Windows without Git Bash). A quoted string is an EXPRESSION,
 *   not an invocation: PowerShell evaluates `"C:\...\tc-stop.cmd"`, prints
 *   it, and runs nothing. It needs the call operator. Backslashes are safe
 *   here — PowerShell escapes with a backtick, not a backslash — so this
 *   keeps native separators rather than inventing a second dialect.
 *
 * Both forms quote, because `C:\Users\John Smith` and `/Users/John Smith`
 * are ordinary and an unquoted path with a space splits into two arguments
 * on every shell here.
 */
export function claudeHookCommand(scriptPath: string, shell: HookShell = hookShellFor()): string {
  if (shell === 'powershell') return `& "${scriptPath}"`
  return `"${scriptPath.replace(/\\/g, '/')}"`
}

/**
 * A Claude Code hook command as install writes it (D251): on POSIX the
 * quoted wrapper path behind `exec`, so the `/bin/sh -c` Claude Code runs
 * every hook through REPLACES itself with the wrapper, which in turn
 * execs node. Without it dash (Debian's and Ubuntu's /bin/sh) forks, the
 * hook's `process.ppid` is a short-lived sh rather than claude, and every
 * pid-keyed join — the session beacon of rung 1, the /clear predecessor
 * of D216, the hook's namespace annotation — misses (live probe,
 * 2026-10-08). Windows keeps the plain forms: its `.cmd` wrappers cannot
 * exec, and the session-keyed channels carry identity there.
 *
 * D404: `client`, when given, is the client the command is written for,
 * named after the script as `--client <name>`; the script hands its
 * arguments on to `treecontext hook <event>`, and the hook takes its client
 * from there (hooks/hook-client.ts), never from the payload.
 */
export function claudeHookDispatch(
  scriptPath: string, shell: HookShell = hookShellFor(), platform: NodeJS.Platform = process.platform,
  client: string | null = null,
): string {
  const cmd = `${claudeHookCommand(scriptPath, shell)}${client ? ` ${HOOK_CLIENT_FLAG} ${client}` : ''}`
  return platform === 'win32' ? cmd : `exec ${cmd}`
}

/** A bash-form hook command with the leading `exec ` of D251 removed — the
 *  one place every reader of a written command strips it. */
export function withoutExec(command: string): string {
  return command.replace(/^\s*exec\s+/, '')
}

/** A hook command with the client it names (`--client <name>`, D404)
 *  taken off its end: the script path and the shell's own words alone, for
 *  a reader that grades the path. */
export function withoutClientArg(command: string): string {
  return command.replace(new RegExp(`\\s+${HOOK_CLIENT_FLAG}\\s+\\S+\\s*$`), '')
}

/**
 * A Claude Code settings file's object as Claude Code reads it (comments and
 * trailing commas are valid there), or `{}` where the file is absent or is no
 * settings object: the one read of doctor's rows, uninstall and the block's
 * state, so none of them calls a file with a comment in it empty (D1853).
 */
function settingsData(path: string): Record<string, unknown> {
  const read = readSettingsObject(path)
  return read.state === 'ok' ? read.data : {}
}

type HookEntry = { command?: unknown; shell?: unknown } & Record<string, unknown>
/**
 * Every hook entry of a settings object's hooks, event by event, whatever
 * else the file holds (D1853): an event that is not a list, a group that is
 * null or has no `hooks` list and an entry that is not an object are passed
 * over, never read into.
 */
function hookEntries(hooks: unknown): Array<{ event: string; matcher: unknown; entry: HookEntry }> {
  const out: Array<{ event: string; matcher: unknown; entry: HookEntry }> = []
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return out
  for (const [event, groups] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(groups)) continue
    for (const g of groups as Array<LooseMatcher | null>) {
      if (!g || typeof g !== 'object' || !Array.isArray(g.hooks)) continue
      for (const h of g.hooks as unknown[]) if (h && typeof h === 'object') out.push({ event, matcher: g.matcher, entry: h as HookEntry })
    }
  }
  return out
}

/** The treecontext hook commands of a Claude-format settings object that
 *  run without `exec` on a POSIX host — each one leaves an sh between
 *  claude and the hook, so session identity by pid is lost (D251). */
export function claudeHookCommandsWithoutExec(
  settings: Record<string, unknown>, platform: NodeJS.Platform = process.platform,
): string[] {
  if (platform === 'win32') return []
  const out: string[] = []
  for (const { entry: { command: c } } of hookEntries(settings['hooks'])) {
    // Ownership as uninstall reads it: the command runs one of our own
    // scripts by its exact name, never a substring a foreign hook shares, and
    // never a developer's line round one, which install does not rewrite (D1854).
    if (typeof c !== 'string' || !copyOwnedCommand(c) || !runsOwnHookScript(c, CLAUDE_SCRIPT_NAMES)) continue
    if (!/^\s*exec\s/.test(c)) out.push(c)
  }
  return out
}

/**
 * Grade a hook wrapper script BODY for the failure classes that have
 * actually shipped, in whichever dialect the body is written — dialect
 * is read from the body, never from process.platform, so the grader
 * can judge a .cmd found on disk regardless of where doctor runs.
 *
 * Only INTERPRETER WRAPPERS are graded: a managed script that invokes
 * nothing (the session reminder echoes text and exits) has no
 * interpreter to be wrong about, and calling it a "legacy wrapper" put
 * every healthy Windows install in an unclearable warn loop
 * (fifth-pass review, finding 1).
 *
 * Classes, both dialects: the legacy shapes that shipped silent-capture
 * breakage (the pre-0.0.15 pinned-only .cmd of 0.0.13/0.0.14; the
 * bare-`node` POSIX wrapper), and a pinned verified interpreter that no
 * longer exists — capture survives on the resolution chain, but what
 * runs is no longer what install proved could run this package.
 * The pins are parsed by launcherInterpreter and launcherCliPath, the
 * battle-tested readers for both dialects, and their existence is probed
 * only when the pin's path style matches the host (judging C:\ paths from
 * POSIX would report every cross-host body as vanished).
 *
 * Returns the human-readable problem, or null for a healthy body.
 */
export function hookScriptIssue(body: string): string | null {
  const isCmd = body.startsWith('@echo off')
  const invokesCli = isCmd
    ? body.includes('"%TC_NODE%"') || /"[^"]+" hook /.test(body)
    : /(?:^|\n)(?:TREECONTEXT_DEBUG=1 )?(?:exec )?(?:"\$TC_NODE"|node) "/.test(body)
  if (!invokesCli) return null

  if (isCmd && !body.includes('TC_NODE')) {
    return 'legacy Windows wrapper — pinned interpreter, no fallback chain; a node upgrade strands every capture hook silently'
  }
  if (!isCmd && /(?:^|\r?\n)(?:TREECONTEXT_DEBUG=1 )?(?:exec )?node "/.test(body)) {
    return "legacy wrapper invokes bare 'node' (PATH-dependent — fails for GUI-launched agents)"
  }

  const pinned = launcherInterpreter(body)
  if (pinned && hostStylePinMissing(pinned)) {
    return `pinned interpreter no longer exists (${pinned}) — hooks fall back to unverified PATH node`
  }

  // The MODULE, against the same hazard: a global install's cli.js path is
  // version-stamped, and the next version-manager upgrade deletes the
  // directory under it.
  //
  // A dead pin in a body with NO TC_CLI fallback is dead outright: the MCP
  // server exits MODULE_NOT_FOUND and the hooks report nothing whatsoever,
  // having redirected stderr and exited 0. That silence is why this class
  // needs a grader at all. A body WITH the fallback is cleared only when the
  // search would actually land somewhere — machinery is not recovery, and a
  // layout outside the managed globs (volta, asdf, a moved repo checkout)
  // leaves the chain empty-handed and the wrapper dying exactly as before
  // the fallback existed. When the search does land, that is the healthy
  // case by design: unlike an unpinned interpreter there is no
  // runs-this-package question to report about which copy of the same package
  // it finds, so warning there would be noise.
  const pinnedCli = launcherCliPath(body)
  if (pinnedCli && hostStylePinMissing(pinnedCli)) {
    if (!body.includes('TC_CLI=')) {
      return `pinned cli.js no longer exists (${pinnedCli}) and this wrapper has no fallback — the MCP server dies with MODULE_NOT_FOUND and the hooks fail silently; reinstall`
    }
    if (!moduleFallbackExists(body)) {
      return `pinned cli.js no longer exists (${pinnedCli}) and no fallback copy was found in a managed layout — the wrapper's search comes up empty and hooks fail silently; reinstall`
    }
  }
  return null
}

/**
 * True when `p` is a pin this host can meaningfully probe AND the probe says
 * it is gone. Path style is read from the pin itself — drive-letter and UNC
 * spellings are both Windows paths (the install harness's batch patterns
 * accept both, so both are legitimate installer output) — and only
 * host-style pins are probed: judging C:\ or \\server paths from POSIX
 * would report every cross-host body as vanished. A missing `.js` pin whose
 * `.ts` twin exists counts as present, the same twin rule the BDD oracle
 * applies to TS-source runs of the installer.
 */
function hostStylePinMissing(p: string): boolean {
  const winStyle = /^[A-Za-z]:[\\/]|^\\\\/.test(p)
  if (winStyle !== (process.platform === 'win32')) return false
  return !entryPointPresent(p)
}

/** The twin rule on its own: a `.js` entry point whose `.ts` twin exists is present. */
function entryPointPresent(p: string): boolean {
  return existsSync(p) || (p.endsWith('.js') && existsSync(`${p.slice(0, -3)}.ts`))
}

/**
 * Would a wrapper body's TC_CLI fallback search actually land on a file?
 *
 * The package-relative module path is read from the body's own search list
 * (`node_modules/<package>/<rel>` appears in every generated fallback, both
 * dialects, under `treecontext-mcp` and, for old installs, `treecontext`),
 * then probed across the same managed layouts the snippets search, under
 * exactly the package names the body's own search names — no wider, or a
 * pre-rename wrapper would read as healthy beside a copy it cannot find. A
 * body whose rel cannot be read is cleared rather than flagged — a
 * hand-rolled or future-shape wrapper should degrade to "not judged", never
 * to a false "reinstall". A body that IS read and finds no copy under either
 * name is false: the wrapper dies.
 */
function moduleFallbackExists(body: string): boolean {
  const rel = searchedModuleRel(body)
  if (!rel) return true
  const relParts = rel.split('/')
  const candidates: string[] = []
  for (const name of searchedPackageDirs(body)) {
    for (const manager of MANAGED_VERSION_MANAGERS) {
      const root = join(homedir(), ...manager.dir)
      for (const v of managedVersions(root)) {
        for (const inner of MANAGED_INNERS) {
          candidates.push(join(root, v, ...inner, 'lib', 'node_modules', name, ...relParts))
        }
      }
    }
    for (const r of MANAGED_POSIX_ROOTS) candidates.push(join(r, name, ...relParts))
    for (const prefix of MANAGED_WINDOWS_PREFIXES) {
      const base = process.env[prefix.env]
      if (base) candidates.push(join(base, ...prefix.sub, 'node_modules', name, ...relParts))
    }
  }
  return candidates.some(c => existsSync(c))
}

/**
 * Owned hook commands in a settings file that the shell running them will not
 * resolve, each with the reason.
 *
 * Doctor used to grade hooks by whether the SCRIPT FILE existed. That is a
 * different question from whether the COMMAND runs, and the gap shipped: on
 * Windows every script was present and every hook was dead, because the
 * command carried backslashes and bash ate them — while doctor reported
 * "hooks installed" throughout.
 *
 * The tempting check — does the command's path exist? — does NOT catch it.
 * `C:\Users\user\.claude\hooks\tc-stop.cmd` is a perfectly good Windows path
 * and `existsSync` says so; it only becomes `C:Usersuser...` once a shell
 * interprets it. The property that actually distinguishes a runnable command
 * is textual, so that is what this grades.
 */
export function unrunnableHookCommands(
  settingsPath: string,
): Array<{ command: string; reason: string }> {
  if (!existsSync(settingsPath)) return []
  const out: Array<{ command: string; reason: string }> = []
  // What will actually read these commands if the entry does not say.
  const ambientShell = hookShellFor()

  for (const { entry } of hookEntries(settingsData(settingsPath)['hooks'])) {
    const command = entry.command
    if (typeof command !== 'string' || !namesHookScript(command)) continue
    const shell: HookShell = entry.shell === 'powershell' ? 'powershell'
      : entry.shell === 'bash' ? 'bash'
      : ambientShell

    // The pinned interpreter has to still exist. Installing with Git
    // Bash present and removing it later leaves every command written
    // for a shell that is gone — nothing about the command itself looks
    // wrong, which is why it needs saying out loud.
    if (entry.shell === 'bash' && ambientShell !== 'bash') {
      out.push({ command, reason: 'pinned to Git Bash, which is no longer installed' })
      continue
    }

    // Grading is per-shell, because the shells disagree about what a
    // runnable command even looks like. "No backslashes" was never a
    // universal rule — it is bash's rule, and applying it to a
    // PowerShell command would condemn the only form that works there.
    if (shell === 'powershell') {
      if (!command.startsWith('& ')) {
        out.push({ command, reason: 'PowerShell needs the call operator — a quoted path alone is just a string' })
        continue
      }
    } else if (command.includes('\\')) {
      // Bare: bash eats each backslash as an escape. Quoted: they
      // survive, but leave a string with no `/`, which bash resolves as
      // a command NAME against PATH rather than opening as a path.
      out.push({ command, reason: 'backslash path — the shell running hooks eats it' })
      continue
    }

    const body = withoutClientArg(shell === 'powershell' ? command.slice(2) : withoutExec(command))
    const quoted = /^"(.*)"$/.exec(body)
    const target = quoted?.[1] ?? body
    if (!quoted && /\s/.test(body)) {
      out.push({ command, reason: 'unquoted path containing a space — the shell splits it' })
      continue
    }
    if (!existsSync(target)) {
      out.push({ command, reason: 'names a script that is not there' })
    }
  }
  return out
}

/** D404: the treecontext hook commands of a Claude-format settings object
 *  that do not name Claude Code as their client (a block an earlier build
 *  wrote): their hooks state nothing about how a call ended. */
export function claudeHookCommandsNamingNoClient(settings: Record<string, unknown>): string[] {
  const named = new RegExp(`\\s${HOOK_CLIENT_FLAG}\\s+${CLAUDE_CODE_CLIENT}(?:\\s|$)`)
  const out: string[] = []
  for (const { entry: { command: c } } of hookEntries(settings['hooks'])) {
    if (typeof c !== 'string' || !copyOwnedCommand(c) || !runsOwnHookScript(c, CLAUDE_SCRIPT_NAMES)) continue
    if (!named.test(c)) out.push(c)
  }
  return out
}

/** Whether these settings wire treecontext's session-start for a fork's
 *  start (D895): false on an install from before 0.1.0-beta.5. */
export function claudeForkStartUnwired(settings: Record<string, unknown>): boolean {
  const starts = sessionStartMatchers(settings)
  // Only an install that wires session-start at all is judged here (one
  // that wires none is the hooks' own row's).
  if (starts.length === 0) return false
  const matchesFork = (m: unknown): boolean => {
    if (typeof m !== 'string' || m === '' || m === '*') return true
    try { return new RegExp(`^(?:${m})$`).test('fork') } catch { return m === 'fork' }
  }
  return !starts.some(matchesFork)
}

/** The matcher of each SessionStart entry that runs treecontext's session-start. */
function sessionStartMatchers(settings: Record<string, unknown>): unknown[] {
  return hookEntries(settings['hooks'])
    .filter(({ event, entry }) => event === 'SessionStart' && namesScript(entry.command, 'session-start'))
    .map(({ matcher }) => matcher)
}

/** What the journal does not capture while a fork's start is not wired (D895). */
export const FORK_START_UNWIRED_LOST = "a fork's start, its link known at the start, the line it is told, and, after a /branch, which session the agent's own writes and a later /clear belong to until the first event that links it"

/** The SessionStart matchers among clear and resume whose hooks do not
 *  run treecontext's session-start (the pre-beta.1 wiring). */
export function claudeSessionStartUnwired(settings: Record<string, unknown>): string[] {
  const wired = sessionStartMatchers(settings)
  return ['clear', 'resume'].filter((m) => !wired.includes(m))
}

/** The events of the block install writes today that hold none of
 *  treecontext's entries in these settings, where they hold some: an
 *  installation wired by a build from before an event was added (D402;
 *  PostToolUseFailure and PostToolBatch, D400 and D401). A line of the
 *  developer's that names a hook of treecontext's (hookOwnership `joined`)
 *  stands for its event and for no other. Empty when the settings hold
 *  neither: doctor's own row says that (claudeHooksNotWired). */
export function claudeCaptureEventsUnwired(settings: Record<string, unknown>, claudeVersion: string | null = null): string[] {
  const view = ownedHookView(settings['hooks'])
  for (const { event, entry } of hookEntries(settings['hooks'])) if (hookOwnership(entry.command) === 'joined') view[event] ??= []
  if (Object.keys(view).length === 0) return []
  // D1821: the Interrupt event is missed only by a client known to have it;
  // for any other its own row speaks (claude-event-floors.ts interruptRow).
  return Object.keys(claudeHooksBlock()).filter((event) => !(event in view) && (event !== INTERRUPT_EVENT || interruptSupport(claudeVersion) === 'has-it'))
}

/** The tool name a search is called by under the server key install
 *  writes; the call record's entry must cover it (D1240). */
export const CALL_RECORD_PROBE_TOOL = 'mcp__treecontext__treecontext_query'

/**
 * D1240: the owned PreToolUse entries that run the call-record hook, and
 * whether any of them covers a search, its matcher tested as the client
 * tests it (a regex anchored at both ends; none, empty or `*` match every
 * tool). Null where the settings hold no such entry (the capture-events row
 * names an unwired PreToolUse); otherwise the matchers, and false when none
 * matches the query tool, so every search falls back to the time rule.
 */
export function claudeCallRecordCoverage(settings: Record<string, unknown>): { matchers: Array<string | null>; coversQuery: boolean } | null {
  const hooks = settings['hooks']
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return null
  const arr = (hooks as Record<string, unknown>)['PreToolUse']
  if (!Array.isArray(arr)) return null
  const matchers: Array<string | null> = []
  for (const m of arr as LooseMatcher[]) {
    if (!m || typeof m !== 'object' || !Array.isArray(m.hooks)) continue
    if (!m.hooks.some((h) => namesScript(h?.command, 'call-record'))) continue
    matchers.push(typeof m.matcher === 'string' ? m.matcher : null)
  }
  if (matchers.length === 0) return null
  const covers = (matcher: string | null): boolean => {
    if (matcher === null || matcher === '' || matcher === '*') return true
    try { return new RegExp(`^(?:${matcher})$`).test(CALL_RECORD_PROBE_TOOL) } catch { return false }
  }
  return { matchers, coversQuery: matchers.some(covers) }
}

/** What the journal misses while an event of the block is not wired,
 *  for doctor's row; an event with no entry here is named alone. */
const CLAUDE_EVENT_MISSED: Readonly<Record<string, string>> = {
  PostToolUseFailure: 'a tool call that fails is not journaled',
  PostToolBatch: 'a tool call the client resolved without running it (input rejected, permission denied, blocked by a hook) is not journaled',
  SubagentStart: 'a subagent is not registered, so its rows are not stamped with it as writer',
  SubagentStop: "a subagent's report is not journaled",
  PostToolUse: 'no tool call is journaled',
  UserPromptSubmit: "the developer's turns are not journaled",
  Stop: "the assistant's responses are not journaled",
  PreCompact: 'no recovery snapshot is written before a compaction',
  PostCompact: 'no compaction summary is captured',
  SessionStart: 'no session is registered and no re-orientation packet is shown',
  SessionEnd: "a session's end is not read",
  StopFailure: 'a failed subagent reads live until its workflow finishes',
  PreToolUse: "a subagent's search made while another agent of the session is active cannot be told from the main agent's",
  Interrupt: 'a turn the developer interrupts, and a call it stops, leave nothing',
}

/** Doctor's words for the unwired events: each event and what is missed,
 *  and no guess at why (an older build, or a hand edit, D402). */
export function claudeUnwiredEventsDetail(events: string[]): string {
  const what = events.map((e) => (CLAUDE_EVENT_MISSED[e] ? `${e} (${CLAUDE_EVENT_MISSED[e]})` : e))
  return what.join('; ')
}

/**
 * Merge treecontext's hook entries into a Claude-format hooks map, in place,
 * and return it: foreign entries kept, owned ones rewritten to this build's
 * form. ONE definition of "the Claude Code block", shared by the Claude
 * settings writer, the copy written into Codex CLI, and doctor's
 * consistency check against it (D154, D161) — so the block a
 * copy is graded against is the one install would write today, never a
 * stored snapshot of it.
 */
function applyClaudeHookBlock(
  hooks: Record<string, ClaudeHookMatcher[]>,
  // D404: the client each command names, from which the hook takes its
  // client; null writes commands that name none (a copy for another client).
  client: string | null = CLAUDE_CODE_CLIENT,
  // D1821: whether the Interrupt event is written (claude-event-floors.ts).
  interrupt = true,
): Record<string, ClaudeHookMatcher[]> {
  const hooksDir = join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME)
  const ext = process.platform === 'win32' ? '.cmd' : ''
  // One detection per install, shared by every hook entry and by the `shell`
  // field written beside it, so the whole file cannot end up half-bash.
  const hookShell = hookShellFor()
  const hookCmd = (name: string): string =>
    claudeHookDispatch(join(hooksDir, `${TC_HOOK_PREFIX}${name}${ext}`), hookShell, process.platform, client)
  const reminderCmd = hookCmd('session-reminder')
  const sessionStartCmd = hookCmd('session-start')
  const preCompactCmd = hookCmd('pre-compact')
  const postCompactCmd = hookCmd('post-compact')
  const postToolUseCmd = hookCmd('post-tool-use')
  const userPromptSubmitCmd = hookCmd('user-prompt-submit')
  const stopCmd = hookCmd('stop')
  const subagentStartCmd = hookCmd('subagent-start')
  const subagentStopCmd = hookCmd('subagent-stop')
  const sessionEndCmd = hookCmd('session-end')
  const stopFailureCmd = hookCmd('stop-failure')
  const callRecordCmd = hookCmd('call-record')
  const interruptCmd = hookCmd('interrupt')

  function ensureHookEntries(
    matchers: ClaudeHookMatcher[], matcherStr: string | undefined, commands: string[],
    // Seconds, written only where the client's default would cut the hook
    // short of its own budget (SessionEnd's shared 1.5 s).
    timeout?: number,
  ): ClaudeHookMatcher[] {
    // A group of the developer's that is null or has no `hooks` list is not
    // one ours can join: it stays as it is, and ours get a group beside it (D1853).
    let entry = matchers.find(m => m && m.matcher === matcherStr && Array.isArray(m.hooks))
    if (!entry) {
      entry = matcherStr !== undefined
        ? { matcher: matcherStr, hooks: [] }
        : { hooks: [] } as ClaudeHookMatcher
      matchers.push(entry)
    }
    for (const cmd of commands) {
      // The `shell` field is written on Windows only, and it is what keeps
      // the command form and its interpreter pinned together. Without it the
      // pairing rests on our Git-Bash detection agreeing with Claude Code's
      // forever — and a PowerShell-form command read by bash (or the
      // reverse) is a hook that silently never runs. On POSIX there is one
      // shell and nothing to disambiguate, so the key stays absent.
      entry.hooks.push({
        type: 'command', command: cmd,
        ...(process.platform === 'win32' ? { shell: hookShell } : {}),
        ...(timeout !== undefined ? { timeout } : {}),
      })
    }
    return matchers
  }

  // ensureHookEntries writes only the matcher it is handed, so our command
  // under any other matcher (a hand-merged `startup|clear`, one an earlier
  // build wrote) survived every re-run and fired beside the new one (D51:
  // no entry registered twice). Take ours out of every matcher first, and
  // nothing else: another tool's hook stays, whatever its command says
  // (D1877), a developer's hook of a type with no `command` too (D1540), and a
  // group or an event the developer left empty (D1853).
  stripOwnedHooks(hooks as Record<string, unknown>)

  // SessionStart hooks: orientation reminder + session snapshot recovery
  const sessionStart = hooks.SessionStart ?? []
  ensureHookEntries(sessionStart, 'startup', [reminderCmd, sessionStartCmd])
  // Every start carries the capture sign (D171), and a /clear carries the
  // re-orientation packet (D187) — so session-start runs on every source.
  ensureHookEntries(sessionStart, 'resume', [reminderCmd, sessionStartCmd])
  ensureHookEntries(sessionStart, 'clear', [reminderCmd, sessionStartCmd])
  ensureHookEntries(sessionStart, 'compact', [reminderCmd, sessionStartCmd])
  // D871 as D895: a fork's start (/branch, /fork, --fork-session, a move to
  // the background, Claude Code 2.1.330) records where it came from and
  // tells its agent so (forks.ts).
  // Claude Code's own block only (F11): the copy written for another client
  // (Cursor, VS Code: `client` null) has no `fork` source to match.
  if (client !== null) ensureHookEntries(sessionStart, 'fork', [reminderCmd, sessionStartCmd])
  hooks.SessionStart = sessionStart

  // PreCompact hook: checkpoint working memory before compaction
  const preCompact = hooks.PreCompact ?? []
  ensureHookEntries(preCompact, undefined, [preCompactCmd])
  hooks.PreCompact = preCompact

  // PostCompact (D1640): the client's own summary of the compacted
  // conversation, staged as one `compaction-summary` row
  // (hooks/post-compact.ts). Claude Code's own block alone: a copy for
  // another client (client null) never had it, and Codex's PostCompact
  // carries no summary and its block wires none (codex-hooks.ts).
  if (client !== null) {
    const postCompact = hooks.PostCompact ?? []
    ensureHookEntries(postCompact, undefined, [postCompactCmd])
    hooks.PostCompact = postCompact
  }

  // PostToolUse hook: captures tool inputs/outputs into staging table
  const postToolUse = hooks.PostToolUse ?? []
  ensureHookEntries(postToolUse, undefined, [postToolUseCmd])
  hooks.PostToolUse = postToolUse

  // PostToolUseFailure (D400) and PostToolBatch (D401): Claude Code fires
  // PostToolUse only for a call that succeeded; a failed call fires
  // PostToolUseFailure, and a call the client resolved without running it
  // is named only in the batch's account. The same script serves all
  // three, by the payload's hook_event_name (hooks/post-tool-use.ts).
  const postToolUseFailure = hooks.PostToolUseFailure ?? []
  ensureHookEntries(postToolUseFailure, undefined, [postToolUseCmd])
  hooks.PostToolUseFailure = postToolUseFailure
  const postToolBatch = hooks.PostToolBatch ?? []
  ensureHookEntries(postToolBatch, undefined, [postToolUseCmd])
  hooks.PostToolBatch = postToolBatch

  // UserPromptSubmit hook: captures user messages into staging table
  const userPromptSubmit = hooks.UserPromptSubmit ?? []
  ensureHookEntries(userPromptSubmit, undefined, [userPromptSubmitCmd])
  hooks.UserPromptSubmit = userPromptSubmit

  // Stop hook (C4): captures the assistant's final response of a turn
  const stop = hooks.Stop ?? []
  ensureHookEntries(stop, undefined, [stopCmd])
  hooks.Stop = stop

  // SubagentStart / SubagentStop (D190, D147): register a live subagent
  // under the session it shares with its orchestrator, then retire it and
  // capture its report as the subagent's summary. The server stamps every
  // tool-written row from that registration.
  const subagentStart = hooks.SubagentStart ?? []
  ensureHookEntries(subagentStart, undefined, [subagentStartCmd])
  hooks.SubagentStart = subagentStart
  const subagentStop = hooks.SubagentStop ?? []
  ensureHookEntries(subagentStop, undefined, [subagentStopCmd])
  hooks.SubagentStop = subagentStop

  // SessionEnd (D519, D637) and StopFailure (D607, D647): the session's end
  // with the reason the client gave, and a turn that ended on an error in
  // place of a stop, a subagent's naming it. Each hook holds the event in
  // staging as the client sent it (hooks/held-event.ts). Claude Code gives
  // SessionEnd hooks a shared 1.5 s unless an entry's `timeout` is longer;
  // the hook's own write waits up to HOOK_DB_TIMEOUT_MS on a busy store, so
  // the entry carries the 15 s every hook's budget is held under
  // (hooks/shared.ts). Written for Claude Code alone: a copy for another
  // client (client null, the Codex copy an earlier build wrote) never had
  // them, and Codex's own block wires only the events Codex's list marks
  // wired (D406).
  if (client !== null) {
    const sessionEnd = hooks.SessionEnd ?? []
    ensureHookEntries(sessionEnd, undefined, [sessionEndCmd], SESSION_END_HOOK_TIMEOUT_S)
    hooks.SessionEnd = sessionEnd
    const stopFailure = hooks.StopFailure ?? []
    ensureHookEntries(stopFailure, undefined, [stopFailureCmd])
    hooks.StopFailure = stopFailure
  }

  // D1240: who makes each treecontext call (hooks/call-record.ts). PreToolUse
  // of treecontext's own tools only, under any server key; Claude Code's own
  // block alone (a copy for another client has no call id to join it to), and
  // never Codex's, whose PreToolUse is its own (D408). The timeout bounds what
  // a node start that hangs can hold the call for.
  if (client !== null) {
    const preToolUse = hooks.PreToolUse ?? []
    ensureHookEntries(preToolUse, CALL_RECORD_MATCHER, [callRecordCmd], CALL_RECORD_TIMEOUT_S)
    hooks.PreToolUse = preToolUse
  }

  // Interrupt (D1816, D1821): a turn an interrupt ended, and the calls it
  // stopped, which no other event reports (hooks/interrupt.ts). Claude Code's
  // own block alone, and only where the client found has the event; a script
  // of its own, not `tc-stop` as on Codex, so an older package's dispatcher
  // meeting this entry knows no such hook and exits 0, instead of taking the
  // interrupt for a stop.
  if (client !== null && interrupt) {
    const onInterrupt = hooks.Interrupt ?? []
    ensureHookEntries(onInterrupt, undefined, [interruptCmd])
    hooks.Interrupt = onInterrupt
  }

  return hooks
}

/** The `timeout` (seconds) on the SessionEnd entry: Claude Code runs
 *  SessionEnd hooks within a shared 1.5 s unless an entry asks for longer,
 *  and a hook's own budget is held under 15 s (hooks/shared.ts
 *  HOOK_DB_TIMEOUT_MS, tests/hooks/hook-budget-locked.test.ts). */
export const SESSION_END_HOOK_TIMEOUT_S = 15

/** What each Claude Code hook event install registers is for — the
 *  install summary's gloss. An event without one is still listed. */
const CLAUDE_HOOK_PURPOSE: Readonly<Record<string, string>> = {
  SessionStart: 'orientation + snapshot',
  PreCompact: 'checkpoint before compaction',
  PostCompact: "the client's compaction summary",
  PostToolUse: 'conversation capture',
  PostToolUseFailure: 'failed tool call capture',
  PostToolBatch: 'capture of calls no event of their own reports',
  UserPromptSubmit: 'conversation capture',
  Stop: 'assistant response capture',
  SubagentStart: 'subagent registration',
  SubagentStop: 'subagent report capture',
  SessionEnd: "the session's end and the reason the client gave",
  StopFailure: 'a turn that ended on an error, a subagent\'s naming it',
  PreToolUse: 'who makes each treecontext call',
  Interrupt: 'a turn you interrupt and the calls it stops',
}

/** The install summary's hook lines, one per event of the block install
 *  writes, read from that block itself (D250); `interrupt` false where the
 *  file was given none (D1821). */
export function claudeHookSummaryLines(interrupt = true): string[] {
  return Object.keys(applyClaudeHookBlock({}, CLAUDE_CODE_CLIENT, interrupt)).map((event) => {
    const purpose = CLAUDE_HOOK_PURPOSE[event]
    return `  hooks: ${event}${purpose ? ` (${purpose})` : ''}`
  })
}

/**
 * The Claude Code hooks block exactly as install writes it into an empty
 * settings file today, for a client that has every event it names (an older
 * one is given no Interrupt, D1821): treecontext's own entries and nothing
 * else.
 */
export function claudeHooksBlock(): Record<string, ClaudeHookMatcher[]> {
  return applyClaudeHookBlock({})
}

/**
 * Claude Code's idle compaction, at install (D290, D304, D338): write the
 * key off when the client is known to read it and the user's settings carry
 * no such key; never write a key that is there; below the floor or at a
 * version that cannot be read, write nothing and say so. Returns the
 * decision and what it wrote, so the caller can report and a test can pin it.
 */
export function applyIdleCompaction(
  settingsPath: string, version: string | null, dryRun: boolean,
  // What the file said BEFORE the hooks step rewrote it: that step may have
  // rebuilt a file it could not read, and the key must be looked for in the
  // user's bytes, never in ours.
  before: IdleCompactionSetting = readIdleCompaction(settingsPath),
): { decision: IdleCompactionDecision; line: string | null; written: boolean; statePath: string | null } {
  const decision = decideIdleCompaction(version, before)
  let written = false
  if (decision.action === 'write-off' && !dryRun) {
    const read = readSettingsObject(settingsPath)
    const merged = read.state === 'unreadable' ? null : withIdleCompactionOff(read.state === 'ok' ? read.data : {})
    if (merged) {
      atomicWrite(settingsPath, JSON.stringify(merged, null, 2) + '\n')
      try {
        recordIdleCompactionWrite(settingsPath)
      } catch (e) {
        // The key is written; without the record uninstall will leave it, the
        // safe side. Say so rather than failing the whole agent over it.
        console.error(`[warn] could not record the idle-compaction key in ${installStatePath()}: ${e instanceof Error ? e.message : String(e)}`)
      }
      written = true
    }
  }
  // The record is a path install writes, so a dry run lists it as it lists the rest.
  const statePath = decision.action === 'write-off' ? installStatePath() : null
  return { decision, line: installLine(decision, version, settingsPath, dryRun), written, statePath }
}

/** Whether a Claude settings object holds treecontext's Interrupt entry. */
export function holdsInterruptHook(settings: Record<string, unknown>): boolean {
  return INTERRUPT_EVENT in ownedHookView(settings['hooks'])
}

/** `claudeVersion`: the Claude Code found (readClaudeVersion), which decides
 *  whether the Interrupt event is written, kept or taken out (D1821); null
 *  is a version that could not be read. */
export function upsertClaudeSettingsHooks(path: string, dryRun: boolean, claudeVersion: string | null = null): ActionResult {
  // Read the way Claude Code reads it (comments and trailing commas are the
  // user's valid settings, and every key in them survives); a file that is
  // not a settings object at all is backed up beside itself before it is
  // rebuilt, as the MCP config is, never silently replaced.
  const read = readSettingsObject(path)
  let data: Record<string, unknown> = {}
  if (read.state === 'ok') {
    data = read.data
    const problem = hooksShapeProblem(data['hooks'])
    if (problem !== null) throw new Error(`${path}: ${problem}`)
  } else if (read.state === 'unreadable' && !dryRun) {
    const bak = backupCorrupt(path)
    console.error(`[warn] ${path} is not a settings object — backed up to ${bak}`)
  }
  if (dryRun) return { type: 'hook-settings', path, status: 'dry-run' }
  // Settings that hold treecontext's hooks as this build writes them are left
  // as the developer has them, their comments, spacing and key order too
  // (D1858), and each hook another tool added since at its place (D1879).
  const interrupt = wiresInterrupt(claudeVersion, holdsInterruptHook(data))
  if (hookViewDifferences(ownedHookView(data.hooks), ownedHookView(applyClaudeHookBlock({}, CLAUDE_CODE_CLIENT, interrupt))).length === 0) {
    return { type: 'hook-settings', path, status: 'unchanged' }
  }
  data.hooks = applyClaudeHookBlock((data.hooks ?? {}) as Record<string, ClaudeHookMatcher[]>, CLAUDE_CODE_CLIENT, interrupt)
  atomicWrite(path, JSON.stringify(data, null, 2) + '\n')
  return { type: 'hook-settings', path, status: 'updated' }
}

export function removeClaudeSettingsHooks(path: string, dryRun: boolean): ActionResult | null {
  // Read as install reads it (a comment in the file is no reason to leave
  // treecontext's hooks there), and only what is treecontext's taken: the
  // developer's groups and events stay as they are, an empty or a malformed
  // one too (D1853).
  const data = settingsData(path)
  const hooks = data['hooks']
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return null
  if (!stripOwnedHooks(hooks as Record<string, unknown>)) return null
  if (!dryRun) atomicWrite(path, JSON.stringify(data, null, 2) + '\n')
  return { type: 'hook-settings', path, status: dryRun ? 'dry-run' : 'updated', detail: 'removed tc hooks' }
}

// ── Settings install and uninstall cannot work with (D1853) ──

const jsonKind = (v: unknown): string =>
  v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`

/**
 * Why the `hooks` of a settings object cannot be worked with, naming the
 * event, or null where it can. A map of events, each a list of groups, is
 * what the client reads and what install writes into; a group or an entry
 * of another shape inside such a list is passed over and kept.
 */
function hooksShapeProblem(hooks: unknown): string | null {
  if (hooks === undefined || hooks === null) return null
  if (typeof hooks !== 'object' || Array.isArray(hooks)) return `"hooks" is ${jsonKind(hooks)}, where Claude Code reads an object of events`
  const odd = Object.entries(hooks as Record<string, unknown>).filter(([, v]) => !Array.isArray(v))
  if (odd.length === 0) return null
  return odd.map(([event, v]) => `the event "${event}" in "hooks" is ${jsonKind(v)}, where Claude Code reads a list`).join('; ')
}

/**
 * Why Claude Code runs none of treecontext's hooks though their scripts are in
 * place, naming the settings file install writes, or null where a settings file
 * it reads for this directory runs one (D1855), under whatever home the
 * command spells it: a home with two spellings (a link to it) runs them, and
 * one that is gone is the row of the commands that will not run (D1856).
 */
function claudeHooksNotWired(platform: Platform): string | null {
  const { sources, unreadable, userFile } = claudeSettingsSources(platform, process.cwd())
  if (sources.some(s => hookEntries(s.data?.['hooks']).some(({ entry }) => hookOwnership(entry.command) !== 'other' || namesHookScript(entry.command)))) return null
  const user = sources.find(s => s.file === userFile)
  const why = unreadable.includes(userFile) ? 'does not parse' : !user ? 'is not there' : "holds none of treecontext's"
  return `no hook wired (${userFile} ${why}): nothing of Claude Code's sessions is captured`
}

/** The commands that run treecontext's hooks in a value read from a settings
 *  file, wherever they sit in it, a developer's line round one included
 *  (hookOwnership `joined`). */
const ownCommandsIn = (value: unknown): string[] => collectCommandStrings(value).filter(c => hookOwnership(c) !== 'other')

/** The commands that run treecontext's hooks written in the text of a file that does not parse. */
function ownCommandsInText(text: string): string[] {
  return [...text.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].flatMap(m => {
    try { return ownCommandsIn({ command: JSON.parse(m[0]) as unknown }) } catch { return [] /* no JSON string */ }
  })
}

/**
 * Why uninstall cannot take treecontext's hooks out of a settings file, or
 * null where it can or where none is in it (D1853): the file cannot be read or
 * does not parse, or its `hooks` have a shape with no list to take them from.
 * Asked before anything is removed, since the hooks it would leave run the
 * scripts it deletes.
 */
function whyHooksStay(path: string): string | null {
  let text: string
  try { text = readFileSync(path, 'utf8') } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    return code === 'ENOENT' ? null : `${path} cannot be read (${code ?? 'unknown error'})`
  }
  const read = readSettingsObject(path)
  if (read.state !== 'ok') {
    return ownCommandsInText(text).length > 0 ? `${path} does not parse as a settings file, and treecontext's hooks are written in it` : null
  }
  const problem = hooksShapeProblem(read.data['hooks'])
  return problem !== null && ownCommandsIn(read.data['hooks']).length > 0 ? `${path}: ${problem}, and treecontext's hooks are in the file` : null
}

/**
 * Every settings file of Claude Code's uninstall takes treecontext's hooks out
 * of, each real file once: the one this shell's Claude Code reads,
 * `~/.claude/settings.json` where CLAUDE_CONFIG_DIR names another (D1440),
 * CCS's, and every one install's record names (D1542, D1758).
 */
function claudeSettingsFiles(platform: Platform): string[] {
  const claude = getAgent('claude')
  const candidates = [
    claude ? getHookSettingsPath(claude, platform) : null,
    claudeHomeSettings(platform)?.path ?? null,
    ...getCcsHookTargets(),
    ...Object.keys(writtenApprovals('claude')),
    ...readWritten().filter(w => w.client === 'claude' && (w.what === 'hooks-block' || w.what === 'approvals')).map(w => existsSync(w.shown) ? w.shown : w.real),
  ]
  const seen = new Set<string>()
  return candidates.filter((f): f is string => {
    if (f === null || !existsSync(f) || seen.has(samePath(f))) return false
    seen.add(samePath(f))
    return true
  })
}

/** A command that runs a hook of treecontext's and is left where it is. */
interface LeftCommand { file: string; event: string; command: string }

/** The commands that run treecontext's hooks in the hooks of a client's file
 *  once treecontext's own entries are out of them (in a dry run: would be). */
function commandsLeftIn(file: string, hooks: unknown, strip: (hooks: Record<string, unknown>) => boolean = stripOwnedHooks): LeftCommand[] {
  if (!hooks || typeof hooks !== 'object') return []
  const rest = structuredClone(hooks)
  if (Array.isArray(rest)) return ownCommandsIn(rest).map(command => ({ file, event: 'hooks', command }))
  strip(rest as Record<string, unknown>)
  return Object.entries(rest).flatMap(([event, value]) => ownCommandsIn(value).map(command => ({ file, event, command })))
}

/**
 * The same in Antigravity CLI's hooks file: every command that names one of
 * treecontext's hooks, but for the named hook its own step takes back, also a
 * copy of treecontext's command under another name (D1853). A file agy cannot
 * read is left as it is by that step, and its hooks run again once it is
 * corrected, so what its text holds counts too.
 */
function agyCommandsLeft(): LeftCommand[] {
  const file = agyHooksPath()
  const { state } = readAgyHooksFile(file)
  if (state === 'unparsed' || state === 'unplaceable') {
    let text = ''
    try { text = readFileSync(file, 'utf8') } catch { /* the step's own line says it cannot be read */ }
    return ownCommandsInText(text).map(command => ({ file, event: 'which agy cannot read now', command }))
  }
  const takenBack = agyHooksPresent(file) ? AGY_HOOK_NAME : null
  return agyHookCommands(file).filter(({ name, command }) => name !== takenBack && hookOwnership(command) !== 'other')
    .map(({ where, command }) => ({ file, event: where, command }))
}

/**
 * Every command an uninstall leaves that still runs a script in treecontext's
 * hooks folder, or its `hook` subcommand (D1853, D1854): in Claude Code's
 * settings files, in the hooks of Codex CLI and Antigravity CLI, whose own
 * steps have taken treecontext's out by then, and in the files an earlier
 * build wrote its hooks into (VS Code, Cursor, Gemini CLI; D1878). The scripts
 * they name stay.
 */
function hookCommandsLeft(platform: Platform, inScope: (slug: string) => boolean): LeftCommand[] {
  const out = inScope('claude') ? claudeSettingsFiles(platform).flatMap(file => commandsLeftIn(file, settingsData(file)['hooks'])) : []
  const joined = (l: LeftCommand): boolean => hookOwnership(l.command) === 'joined'
  const codex = getAgent('codex')
  if (codex && inScope('codex')) out.push(...copiedHookSources(codex, platform).flatMap(({ where, hooks }) => commandsLeftIn(where, hooks)).filter(joined))
  if (inScope('agy')) out.push(...agyCommandsLeft())
  for (const slug of ['vscode', 'cursor']) {
    const file = inScope(slug) ? getHookSettingsPath(getAgent(slug)!, platform) : null
    if (file) out.push(...commandsLeftIn(file, readJsonSafe(file)?.['hooks'], stripOwnedFlatHooks).filter(joined))
  }
  if (inScope('gemini')) out.push(...commandsLeftIn(geminiSettingsPath(), readJsonSafe(geminiSettingsPath())?.['hooks']).filter(joined))
  return out
}

/** What a run says of a command it leaves (hookCommandsLeft). */
const leftCommandLine = (l: LeftCommand): string => hookOwnership(l.command) === 'joined'
  ? `left as it is in ${l.file}, ${l.event}: ${l.command} — it names treecontext's hook, but install did not write that line, so uninstall does not take it out: take treecontext's part out of it by hand, then run uninstall again`
  : `left as it is in ${l.file}, ${l.event}: ${l.command} — ${l.file === agyHooksPath() ? `uninstall takes out only the named hook "${AGY_HOOK_NAME}" that install wrote, and only from a file it can read` : 'uninstall takes nothing out of a group with no list of hooks'}: take it out by hand, then run uninstall again`

/** What install says of a line of the developer's that names one of treecontext's hooks (D1854). Whether the line runs it is not read, so neither is said. */
const keptCommandLine = (l: LeftCommand): string =>
  `  hooks: kept as it is in ${l.file}, ${l.event}: ${l.command} — it names treecontext's hook, but install did not write that line; treecontext's own entry is beside it, so that hook may run twice until you take it out of your line`

/** Install's lines for such commands in a client's hooks, where they begin at the events. */
function joinedCommandLines(file: string, hooks: unknown): string[] {
  return hookEntries(hooks).flatMap(({ event, entry }) => hookOwnership(entry.command) !== 'joined' ? [] : [
    keptCommandLine({ file, event, command: String(entry.command) }),
  ])
}

// ── Copies of the Claude Code block: Codex CLI verbatim ──
//
// The copying client keeps its own hook configuration rather than reading
// the Claude settings file, so capture reaches it only through a copy of the
// Claude Code block (D154, D161), written behind --experimental-capture
// (D208). The copy is the block itself — the same entries running the same
// ~/.claude/hooks/tc-* scripts — verbatim for Codex CLI, whose documented
// contract is Claude Code's. Doctor grades a copy against what these
// functions would write today, so the remedy it names is the command that
// produces exactly what it grades as consistent. Gemini CLI's translated
// copy is no longer written (D399); removeGeminiHooks takes back one an
// earlier build wrote.

type LooseMatcher = { matcher?: unknown; hooks?: Array<{ command?: unknown } & Record<string, unknown>> }

/**
 * Take treecontext's entries out of a hooks map, in place: the one removal of
 * install's merge and of every remover, by the one reading of whose a command
 * is (hookOwnership; D1544, D1877). Only the matcher entries THIS pass emptied
 * are dropped — a foreign `{"matcher":"git","hooks":[]}`, or one carrying no
 * hooks key at all, is the user's and survives — and only the events this pass
 * emptied are deleted.
 */
function stripOwnedHooks(hooks: Record<string, unknown>): boolean {
  let changed = false
  for (const [event, arr] of Object.entries(hooks)) {
    if (!Array.isArray(arr)) continue
    const emptied = new Set<unknown>()
    for (const m of arr as LooseMatcher[]) {
      if (!m || typeof m !== 'object' || !Array.isArray(m.hooks)) continue
      const before = m.hooks.length
      m.hooks = m.hooks.filter(h => !copyOwnedCommand(h?.command))
      if (m.hooks.length < before) {
        changed = true
        if (m.hooks.length === 0) emptied.add(m)
      }
    }
    if (emptied.size === 0) continue
    const kept = arr.filter(m => !emptied.has(m))
    if (kept.length === 0) delete hooks[event]
    else hooks[event] = kept
  }
  return changed
}


/** JSON with object keys sorted, so two equal entries always print alike. */
function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as Record<string, unknown>).sort()
      .map(k => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`).join(',')}}`
  }
  return JSON.stringify(v)
}

/**
 * treecontext's part of a hooks map, per event, in a form two maps can be
 * compared by: each matcher entry reduced to its matcher (absent and empty
 * read alike, since both match everything) and its owned hook entries in
 * order. Foreign hooks — whether in their own entries or sharing one with
 * ours — are not part of the copy and do not count against it. Matcher
 * entries are sorted, so the order a hand-copy lists them in is not drift.
 */
export function ownedHookView(hooks: unknown): Record<string, string[]> {
  const view: Record<string, string[]> = {}
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return view
  for (const [event, arr] of Object.entries(hooks as Record<string, unknown>)) {
    if (!Array.isArray(arr)) continue
    const keys: string[] = []
    for (const m of arr as LooseMatcher[]) {
      if (!m || typeof m !== 'object' || !Array.isArray(m.hooks)) continue
      const owned = m.hooks.filter(h => h && copyOwnedCommand(h.command))
      if (owned.length === 0) continue
      const matcher = typeof m.matcher === 'string' && m.matcher !== '' ? m.matcher : null
      keys.push(canonicalJson([matcher, owned]))
    }
    if (keys.length > 0) view[event] = keys.sort()
  }
  return view
}

/** The events on which two owned views differ, in the expected block's order first. */
export function hookViewDifferences(actual: Record<string, string[]>, expected: Record<string, string[]>): string[] {
  const events = [...Object.keys(expected), ...Object.keys(actual).filter(e => !(e in expected))]
  return events.filter(e => JSON.stringify(actual[e] ?? []) !== JSON.stringify(expected[e] ?? []))
}

/** The block a copying client's configuration should hold today: the Claude Code block's events and scripts, its commands naming no client (D404). */
export function expectedHookCopy(): Record<string, ClaudeHookMatcher[]> {
  // D404: the copy names no client. Its commands run for a client whose
  // payloads only look like Claude Code's, so they must never say Claude
  // Code stated how a call ended; a command naming no client states nothing.
  return applyClaudeHookBlock({}, null)
}

/**
 * Take back the copy of the hooks an earlier build's
 * `install --agent gemini --experimental-capture` wrote into Gemini CLI's
 * settings.json (D399's archived sweep): treecontext's entries, in every
 * spelling an earlier build wrote, and nothing else. The developer's own
 * hooks and every other key stay; a `hooks` key this leaves empty goes, as
 * treecontext's alone. A file that does not parse is left as it is.
 */
export function removeGeminiHooks(path: string, dryRun: boolean): ActionResult | null {
  if (!existsSync(path)) return null
  const data = readJsonSafe(path)
  if (!data.hooks || typeof data.hooks !== 'object' || Array.isArray(data.hooks)) return null
  const hooks = data.hooks as Record<string, unknown>
  if (!stripOwnedHooks(hooks)) return null
  if (Object.keys(hooks).length === 0) delete data.hooks
  else data.hooks = hooks
  if (!dryRun) atomicWrite(path, JSON.stringify(data, null, 2) + '\n')
  return { type: 'hook-settings', path, status: dryRun ? 'dry-run' : 'updated', detail: 'removed' }
}

// ── VS Code Copilot hooks (.github/hooks/ or ~/.copilot/hooks/) ────

/**
 * Copilot's event vocabulary, paired with the wrapper stem each event
 * dispatches to. ONE table: doctor graded this config against the
 * PascalCase Claude Code spellings (SessionStart/UserPromptSubmit/…) while
 * the builder wrote camelCase, so a perfectly healthy vscode install always
 * read as 'hooks incomplete' and the offered reinstall changed nothing.
 */
const VSCODE_HOOK_EVENTS = {
  sessionStart: 'session-start',
  userPromptSubmitted: 'user-prompt-submit',
  postToolUse: 'post-tool-use',
  agentStop: 'stop',
  preCompact: 'pre-compact',
} as const

/**
 * Does a Copilot hooks file carry every event the builder writes? Doctor's
 * completeness grade, exported so the test that closes the drift can put a
 * freshly-built config in front of the grader that reads it.
 */
export function vscodeHooksComplete(data: Record<string, unknown>): boolean {
  const hooks = (data.hooks ?? {}) as Record<string, unknown>
  return Object.keys(VSCODE_HOOK_EVENTS)
    .every(e => Array.isArray(hooks[e]) && (hooks[e] as unknown[]).length > 0)
}

/**
 * Build the GitHub Copilot hooks config, written to
 * `~/.copilot/hooks/treecontext.json` (user-level, applies to every
 * workspace).
 *
 * Three things about this file are load-bearing, and the previous version
 * got all three wrong:
 *
 *  1. `version: 1` is required. Without it the file is not a valid hook
 *     config and is ignored — silently.
 *  2. The timeout key is `timeoutSec`, not `timeout`.
 *  3. The command is given as SEPARATE `bash` and `powershell` fields,
 *     not one `command` string. Emitting only `command` left Windows with
 *     nothing runnable at all.
 *
 * Event names use Copilot's camelCase vocabulary. `agentStop` is what
 * gives Copilot assistant-turn capture, which the previous config never
 * registered.
 */
export function buildVscodeHooksConfig(): Record<string, unknown> {
  // Both shells invoke the same wrapper. Quoting differs: POSIX shells take
  // the forward-slash "..." form and PowerShell needs the call operator for
  // a quoted path — claudeHookCommand is the one definition of both rules.
  const entry = (stem: string): { type: string; bash: string; powershell: string; timeoutSec: number } => {
    const wrapper = agentHookWrapperPath('vscode', stem)
    return {
      type: 'command',
      bash: claudeHookCommand(wrapper, 'bash'),
      powershell: claudeHookCommand(wrapper, 'powershell'),
      // 15 s: the hooks are held to this kill less a second on every OS
      // (tests/hooks/hook-budget-locked.test.ts reads it from this config);
      // at 10 s a slow machine's process start alone overran Stop (CI run
      // 41646667559, 2026-11-03: 11.2 s on the macOS runner, the lock adding
      // only its 8 s).
      timeoutSec: 15,
    }
  }

  return {
    version: 1,
    hooks: Object.fromEntries(
      Object.entries(VSCODE_HOOK_EVENTS).map(([event, stem]) => [event, [entry(stem)]]),
    ),
  }
}


/**
 * stripOwnedHooks where an event lists its hooks with no groups, as Cursor's
 * file and Copilot's do (`{ version, hooks: { <event>: [entry, …] } }`), by
 * the same reading of whose a command is (D1878), never by letters it shares
 * with one of treecontext's: an entry loses the commands that are
 * treecontext's (Copilot's carries one for each shell), and goes when it
 * carries no other.
 */
function stripOwnedFlatHooks(hooks: Record<string, unknown>): boolean {
  let changed = stripOwnedHooks(hooks)
  for (const [event, entries] of Object.entries(hooks)) {
    if (!Array.isArray(entries)) continue
    const kept = (entries as Array<Record<string, unknown> | null>).filter(e => {
      const commands = [...COMMAND_KEYS].filter(k => typeof e?.[k] === 'string')
      const own = commands.filter(k => copyOwnedCommand(e![k]))
      for (const k of own) delete e![k]
      if (own.length > 0) changed = true
      return own.length === 0 || own.length < commands.length
    })
    if (kept.length === entries.length) continue
    if (kept.length > 0) hooks[event] = kept
    else delete hooks[event]
  }
  return changed
}

/**
 * Take treecontext's entries out of Cursor's or Copilot's hooks file, where an
 * earlier build wrote them, deleting the file only when nothing of the
 * developer's or another tool's is left in it.
 */
export function removeFlatHooks(path: string, dryRun: boolean): ActionResult | null {
  if (!existsSync(path)) return null
  const data = readJsonSafe(path) ?? {}
  const hooks = (data.hooks ?? {}) as Record<string, unknown>
  if (!stripOwnedFlatHooks(hooks)) return null

  // Nothing left but our own scaffolding (an emptied hooks map, the schema's
  // `version`): the file is ours alone, so take it rather than leave a husk
  // the agent will keep reading.
  const foreignKeys = Object.keys(data).filter(k => k !== 'hooks' && k !== 'version')
  const emptied = Object.keys(hooks).length === 0 && foreignKeys.length === 0
  if (!dryRun) {
    if (emptied) {
      unlinkSync(path)
    } else {
      data.hooks = hooks
      atomicWrite(path, JSON.stringify(data, null, 2) + '\n')
    }
  }
  return { type: 'hook-settings', path, status: dryRun ? 'dry-run' : 'updated', detail: 'removed' }
}

// ── Codex CLI hooks (~/.codex/hooks.json) ─────────────────────────

/** Keys of a Codex hooks.json that are not hook events. */
const CODEX_NON_EVENT_KEYS = new Set(['hooks', 'mcpServers', 'servers', 'mcp_servers'])


/**
 * Take treecontext's entries out of the `[hooks]` table of Codex's
 * config.toml, keeping the user's own. Install writes the copy into
 * hooks.json only, but Codex also reads `[hooks]` here and doctor grades
 * it; a copy there that install never cleared would read inconsistent
 * forever after the very command doctor names, and outlive uninstall.
 */
export function stripCodexTomlHooks(path: string, dryRun: boolean): ActionResult | null {
  if (!existsSync(path)) return null
  let data: Record<string, unknown>
  try {
    data = parseToml(readFileSync(path, 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
  const hooks = data['hooks']
  if (!hooks || typeof hooks !== 'object' || Array.isArray(hooks)) return null
  if (!stripOwnedHooks(hooks as Record<string, unknown>)) return null
  if (Object.keys(hooks).length === 0) delete data['hooks']
  const note = dryRun ? [] : writeTomlKeepingBackup(path, data)
  return { type: 'hook-settings', path, status: dryRun ? 'dry-run' : 'updated', detail: ['removed treecontext entries from [hooks]', ...note].join('; ') }
}

export function removeCodexHooks(path: string, dryRun: boolean): ActionResult | null {
  if (!existsSync(path)) return null
  const data = readJsonSafe(path)
  const legacy: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(data)) if (!CODEX_NON_EVENT_KEYS.has(k)) legacy[k] = v
  let changed = stripOwnedHooks(legacy)
  for (const k of Object.keys(data)) if (!CODEX_NON_EVENT_KEYS.has(k) && !(k in legacy)) delete data[k]
  Object.assign(data, legacy)
  if (data.hooks && typeof data.hooks === 'object') {
    const hooks = data.hooks as Record<string, unknown>
    if (stripOwnedHooks(hooks)) changed = true
    if (Object.keys(hooks).length === 0) delete data.hooks
  }
  if (!changed) return null
  if (!dryRun) atomicWrite(path, JSON.stringify(data, null, 2) + '\n')
  return { type: 'hook-settings', path, status: dryRun ? 'dry-run' : 'updated', detail: 'removed' }
}

// ── Instruction file injection ─────────────────────────────────────

export const MARKER_START = '<!-- treecontext:start -->'
export const MARKER_END = '<!-- treecontext:end -->'

// States the TRIGGER_CORE orientation protocol (instructions.ts) with
// AGENTS.md reference framing; protocol conformance is enforced by
// tests/server/instructions-drift.test.ts. Its one worker line (D382)
// quotes the ticket door's first-message openings literally, never from
// first-moment.ts's code: journal-agent-surface's outline holds the two
// together, so a reword of either side fails it.
export const INSTRUCTIONS_CONTENT = `${MARKER_START}
# Treecontext — Working Memory

This project uses treecontext: a searchable chat-session journal
(flat SQLite store, BM25 search). On Claude Code, and on Codex CLI or
Antigravity CLI where their hooks are installed and running, conversation
hooks auto-capture tool-use and user messages — you don't need to manually
record what happened, only the *why* (decisions, plans, rejected paths).
Elsewhere nothing is captured for you: only what you insert is kept.

## Session Start
1. \`treecontext_status\` — check resume_pointers.
   If resume_pointers non-empty, \`treecontext_export(node_id)\` on each.
2. \`treecontext_query("${ORIENTATION_QUERY}")\`
Only then proceed with the user's request.
A session whose first message opens with "treecontext: you are the … worker of the run", "treecontext: you are a one-off … worker of the run" or "treecontext: your instructions were invalid" is a worker of a run: it skips these Session Start steps and begins from that message.

## What to Write Manually
Hooks capture the *what*. You record the *why*:
- Decisions and reasoning ("chose X over Y because Z")
- Plans and next steps
- Rejected alternatives and dead ends
- Constraints the user stated
- Synthesized findings from research

Use \`treecontext_insert\` at natural breaks: decision reached, subtask
complete, direction changed. Tag plans with \`metadata.next_session = true\`
so future sessions find them. When a new plan or close-out replaces an
earlier one, pass \`supersedes: [old_node_ids]\` to clear its stale flags.

## Checkpoints
Two kinds:
- **Bookmark** — when the stop hook asks, insert a short "at: …; next: …"
  note with \`metadata.kind = "bookmark"\`.
- **Chapter summary** — when the developer says "checkpoint", insert a
  curated summary with \`metadata.next_session = true\` and
  \`supersedes: [<previous chapter id>]\`, then suggest that this is a
  good moment to /clear.

Status labels each pointer by its kind: give a ruling or a constraint its own
\`kind\`, such as "decision".

After a /clear, open your first reply with the re-orientation packet you
received at session start, shown to the developer as is, in order.
${BLOCK_RECORD_LINE}
Handoff: export the chapter summaries to a file in the repository and
commit it; the teammate pulls and imports it with \`treecontext_import\`
and the file's path.
When capture or recall looks wrong, run \`treecontext doctor\` before
anything else. The long form is the treecontext-reference skill.

## Key Tools
- \`treecontext_insert\` — record decisions, reasoning, plans
- \`treecontext_query\` — recall context by topic (supports time_range, sort_by)
- \`treecontext_export\` — fetch an entry by ID (omit the ID for a handoff of the chapter and subagent summaries)
- \`treecontext_status\` — orientation panel with resume pointers

Don't put project-scoped facts in global auto-memory — each entry is permanent
context-window tax for every other project. Use treecontext_insert instead.
${MARKER_END}`

export function upsertInstructions(path: string, force: boolean, dryRun: boolean): ActionResult {
  let existing = ''
  if (existsSync(path)) {
    existing = readFileSync(path, 'utf8')
  }

  if (existing.includes(MARKER_START)) {
    const re = new RegExp(`${escapeRegex(MARKER_START)}[\\s\\S]*?${escapeRegex(MARKER_END)}`)
    const match = existing.match(re)
    if (match && match[0] === INSTRUCTIONS_CONTENT && !force) {
      return { type: 'instructions', path, status: 'skipped', detail: 'already present' }
    }
    existing = existing.replace(re, '').trim()
  }

  const content = existing
    ? `${existing}\n\n${INSTRUCTIONS_CONTENT}\n`
    : `${INSTRUCTIONS_CONTENT}\n`

  if (dryRun) return { type: 'instructions', path, status: 'dry-run' }
  const existed = existsSync(path)
  if (!atomicWrite(path, content)) return { type: 'instructions', path, status: 'unchanged' }
  return { type: 'instructions', path, status: existed ? 'updated' : 'created' }
}

export function removeInstructions(path: string, dryRun: boolean): ActionResult | null {
  if (!existsSync(path)) return null
  const content = readFileSync(path, 'utf8')
  if (!content.includes(MARKER_START)) return null

  const re = new RegExp(`\\n*${escapeRegex(MARKER_START)}[\\s\\S]*?${escapeRegex(MARKER_END)}\\n*`)
  const cleaned = content.replace(re, '\n').trim()

  // The file goes only when install's record says install created it and the
  // block was all it held; a file the developer had stays, even left empty.
  if (!dryRun) {
    if (cleaned) {
      atomicWrite(path, cleaned + '\n')
      forgetCreatedFile(path)
    } else if (installCreated(path)) {
      unlinkSync(path)
      forgetCreatedFile(path)
    } else {
      atomicWrite(path, '')
    }
  }
  return { type: 'instructions', path, status: dryRun ? 'dry-run' : 'updated', detail: 'removed' }
}

// ── Claude Code skill installation ─────────────────────────────────

export function skillFilePath(): string {
  return join(claudeConfigDir(), 'skills', SKILL_REFERENCE_NAME, 'SKILL.md')
}

/** The skill where an install from before D1440 wrote it while CLAUDE_CONFIG_DIR
 *  relocated Claude Code's config: under `~/.claude`, which Claude Code then
 *  does not read. Null where the two are one place. */
export function homeSkillLeftoverPath(): string | null {
  if (!claudeConfigRelocated()) return null
  const home = join(claudeHomeDir(), 'skills', SKILL_REFERENCE_NAME, 'SKILL.md')
  const same = (p: string): string => { try { return realpathSync(dirname(p)) } catch { return resolve(dirname(p)) } }
  return same(home) === same(skillFilePath()) ? null : home
}

export function skillFileContent(): string {
  return [
    '---',
    `name: ${SKILL_REFERENCE_NAME}`,
    `description: ${SKILL_REFERENCE_DESCRIPTION}`,
    '---',
    '',
    SKILL_REFERENCE_BODY,
    '',
  ].join('\n')
}

export function installClaudeSkill(dryRun: boolean): ActionResult {
  const path = skillFilePath()
  const content = skillFileContent()
  const profile = claudeConfigDir()
  if (existsSync(path) && readFileSync(path, 'utf8') === content) {
    // Present as this build writes it: recorded all the same, so an install
    // from before the record is named by it from here on (D1758).
    recordInstalled(dryRun, [writtenEntry(path, 'claude', 'whole-file', profile)])
    return { type: 'skill', path, status: 'skipped', detail: 'already present' }
  }
  const existed = existsSync(path)
  const status = existed ? 'updated' : 'created'
  // D1762, D1890: a copy of what may be the developer's edit is kept before the skill is replaced.
  const kept = keepEditedCopy(path, content, readWritten(), dryRun)
  if (dryRun) return { type: 'skill', path, status: 'dry-run', ...(kept ? { detail: kept } : {}) }
  atomicWrite(path, content)
  recordInstalled(dryRun, [writtenEntry(path, 'claude', 'whole-file', profile)])
  return { type: 'skill', path, status, ...(kept ? { detail: kept } : {}) }
}

/**
 * Take the reference skill's directory back (D1761): where install's record
 * names the skill and its bytes are still the ones install wrote, it goes;
 * where they are not, the developer edited it, and it is kept (status
 * `skipped`, the detail starting `kept`). Where the record does not name it
 * (an install from before the record), it goes as before, and the detail says
 * it went without an edit check (D1761, W8).
 */
export function removeClaudeSkill(dryRun: boolean, path: string = skillFilePath()): ActionResult | null {
  const skillDir = dirname(path)
  if (!existsSync(skillDir)) return null
  const state = existsSync(path) ? wholeFileState(path) : 'no-record'
  if (state === 'edited') {
    return { type: 'skill', path: skillDir, status: 'skipped', detail: 'kept: you edited it after install wrote it, and uninstall does not delete a file you changed' }
  }
  // D1768: treecontext's whole entry is its own SKILL.md; the folder goes only
  // if nothing else is in it, and a file of the developer's beside it stays,
  // named. A folder that is itself a link (two profiles may share one) is
  // followed to the real folder, so the file is taken from where it is, and
  // the link goes with the folder only when the folder goes.
  const realDir = samePath(skillDir)
  const realFile = join(realDir, basename(path))
  const others = readdirSync(realDir).filter(n => n !== basename(path))
  if (!existsSync(realFile) && others.length > 0) return null
  if (!dryRun) {
    rmSync(realFile, { force: true })
    if (others.length === 0) {
      if (realDir !== resolve(skillDir)) rmSync(skillDir, { recursive: true, force: true })
      rmSync(realDir, { recursive: true, force: true })
    }
  }
  const head = state === 'no-record' ? "removed without an edit check: install's record does not name it" : 'removed'
  return {
    type: 'skill', path: skillDir, status: dryRun ? 'dry-run' : 'updated',
    detail: others.length > 0 ? `${head}; the folder stays, since it holds ${others.map(n => join(realDir, n)).join(', ')}, which install did not write` : head,
  }
}


// ── Global config (capture mode) ───────────────────────────────────

const CAPTURE_ALREADY_SET = 'capture already set'

export function installGlobalConfig(dryRun: boolean): ActionResult {
  const configPath = join(homedir(), '.treecontext', 'config.toml')
  let detail: string | null = null
  if (existsSync(configPath)) {
    // The catch below covers ONLY read+parse: 'corrupt' is a verdict on
    // the bytes, and a failed UPDATE write (ENOSPC, EACCES) on a valid
    // file must propagate as the error it is — the old shape routed it
    // into the corrupt-file handler, which side-filed the healthy config
    // and replaced it with the template (F review 2026-08-15).
    let data: Record<string, unknown> | null = null
    try {
      data = parseToml(readFileSync(configPath, 'utf8')) as Record<string, unknown>
    } catch {
      data = null
    }
    if (data) {
      const server = (data.server ?? {}) as Record<string, unknown>
      // An explicit value — true OR false — is the user's, and install
      // must not flip it (ruling 2026-08-15, standing defect
      // dispositions). The old skip condition demanded a codeIndex/
      // codeAnnotation marker no loader ever read, so a plain
      // `capture = false` was force-rewritten to true on every install.
      // Skipping also preserves the file byte-for-byte: the update path
      // below re-serializes and loses comments.
      if (server.capture !== undefined) {
        return { type: 'global-config', path: configPath, status: 'skipped', detail: CAPTURE_ALREADY_SET }
      }
      server.capture = true
      // Retired marker keys from the skip-condition hack; drop them when
      // already rewriting rather than leaving dead config behind.
      delete server.codeIndex
      delete server.codeAnnotation
      data.server = server
      // config.toml lives under ~/.treecontext — private by mode, like
      // everything else the tool writes there (docs/security.md §3).
      const note = dryRun ? [] : writeTomlKeepingBackup(configPath, data, 0o600)
      return { type: 'global-config', path: configPath, status: 'updated', ...(note.length > 0 ? { detail: note.join('; ') } : {}) }
    }
    // Corrupt file: the fresh template below replaces it, but the bytes
    // are the user's — side-file them first, under a name nothing holds, so
    // a second broken file never takes the first one's copy (D1859), and say
    // where. If that copy cannot be made (Windows lock, permissions), REFUSE
    // the replacement rather than clobber the only copy (same policy as
    // persistBindings).
    if (dryRun) {
      detail = `it does not parse as TOML; install would keep it as it is at ${freeBackupPath(configPath, '.corrupt')} and write a fresh one`
    } else {
      try {
        detail = `it did not parse as TOML, so a fresh one was written and what it set is back at the defaults; the file as it was is at ${backupCorrupt(configPath, '.corrupt')}`
      } catch {
        return {
          type: 'global-config', path: configPath, status: 'skipped',
          detail: 'unparseable config could not be side-filed; left untouched',
        }
      }
    }
  }

  const content = `# treecontext global configuration
# Generated by: treecontext install
# Docs: https://github.com/bingh0/treecontext-mcp

[server]
# Enable conversation capture (conversation indexer).
# Hooks feed tool-use events into a staging table; the server's
# ingestion loop processes them into the journal.
capture = true

[retention]
# The store's byte budget and session cap (D141). A project's own
# treecontext.toml replaces this file whole for that project.
# max_store_bytes = 268435456   # 256 MiB, the default
# max_sessions = 100            # the default; the entry safety net is 200 per session
`

  if (dryRun) return { type: 'global-config', path: configPath, status: 'dry-run', ...(detail ? { detail } : {}) }
  atomicWrite(configPath, content, 0o600)
  return { type: 'global-config', path: configPath, status: 'created', ...(detail ? { detail } : {}) }
}

// ── CCS (Claude Code Switch) compatibility ────────────────────────

/**
 * Discover all CCS instance settings.json files that need hook updates.
 * Returns paths that are NOT symlinks to the shared file (i.e. bare/isolated instances)
 * plus the shared file itself if it exists.
 */
function getCcsHookTargets(): string[] {
  const ccsDir = join(homedir(), '.ccs')
  if (!existsSync(ccsDir)) return []

  const targets: string[] = []
  const sharedSettings = join(ccsDir, 'shared', 'settings.json')

  // Always include the shared settings if it exists (covers symlinked instances)
  if (existsSync(sharedSettings)) {
    targets.push(sharedSettings)
  }

  // Also find bare/isolated instances with standalone settings.json
  const instancesDir = join(ccsDir, 'instances')
  if (existsSync(instancesDir)) {
    for (const name of readdirSync(instancesDir)) {
      const instanceSettings = join(instancesDir, name, 'settings.json')
      if (!existsSync(instanceSettings)) continue
      try {
        const stats = lstatSync(instanceSettings)
        if (!stats.isSymbolicLink()) {
          // Standalone file — bare instance, needs direct write
          targets.push(instanceSettings)
        }
      } catch { /* skip */ }
    }
  }

  return targets
}

function getCcsMcpTargets(): string[] {
  const ccsDir = join(homedir(), '.ccs')
  if (!existsSync(ccsDir)) return []

  const targets: string[] = []
  const instancesDir = join(ccsDir, 'instances')
  if (!existsSync(instancesDir)) return targets

  for (const name of readdirSync(instancesDir)) {
    const instanceConfig = join(instancesDir, name, '.claude.json')
    if (!existsSync(instanceConfig)) continue
    try {
      const data = readJsonSafe(instanceConfig)
      const servers = (data.mcpServers ?? {}) as Record<string, unknown>
      if (servers.treecontext) {
        targets.push(instanceConfig)
      }
    } catch { /* skip */ }
  }

  return targets
}

// ── Install ────────────────────────────────────────────────────────

// ── Tool approvals (D381, D390) ────────────────────────────────────

/** The settings files Claude Code's grant goes into: the user's, and each CCS instance's, as the hooks. */
export function claudeApprovalFiles(platform: Platform = process.platform as Platform): string[] {
  const claude = getAgent('claude')
  const main = claude ? getHookSettingsPath(claude, platform) : null
  return [...(main ? [main] : []), ...getCcsHookTargets().filter(p => p !== main)]
}

/** Claude Code's managed settings, at the system path its documentation gives for each OS. */
export function claudeManagedSettingsPaths(platform: Platform = process.platform as Platform): string[] {
  if (platform === 'darwin') return ['/Library/Application Support/ClaudeCode/managed-settings.json']
  if (platform === 'win32') return ['C:\\Program Files\\ClaudeCode\\managed-settings.json', 'C:\\ProgramData\\ClaudeCode\\managed-settings.json']
  return ['/etc/claude-code/managed-settings.json']
}

/**
 * Every settings file Claude Code reads for a session in `cwd`, as read:
 * managed settings where present, the user's file (with install's record),
 * and the project's `.claude/settings.json` and `.claude/settings.local.json`.
 * Install writes only the user's; doctor and the echoes read them all,
 * since a rule in any of them decides a tool.
 */
export function claudeSettingsSources(platform: Platform, cwd: string): { sources: ClaudeSettingsSource[]; unreadable: string[]; userFile: string } {
  const claude = getAgent('claude')
  const userFile = (claude ? getHookSettingsPath(claude, platform) : null) ?? claudeSettingsPath()
  const files = [...claudeManagedSettingsPaths(platform), userFile, join(cwd, '.claude', 'settings.json'), join(cwd, '.claude', 'settings.local.json')]
  const seen = new Set<string>()
  const sources: ClaudeSettingsSource[] = []
  const unreadable: string[] = []
  const recorded = writtenApprovals('claude')
  for (const file of files) {
    const key = resolve(file)
    if (seen.has(key)) continue
    seen.add(key)
    const read = readSettingsObject(file)
    if (read.state === 'absent') continue
    if (read.state === 'unreadable') { unreadable.push(file); continue }
    sources.push({ file, data: read.data, ...(recorded[file] ? { recorded: recorded[file] } : {}) })
  }
  return { sources, unreadable, userFile }
}

/** Codex's treecontext entry in the user's config file, read as install reads it; null when there is none. */
function codexUserEntry(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null
  try {
    const servers = ((parseToml(readFileSync(path, 'utf8')) as Record<string, unknown>).mcp_servers ?? {}) as Record<string, unknown>
    const e = servers.treecontext
    return e && typeof e === 'object' && !Array.isArray(e) ? e as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** Every path a JSON value names: strings that are absolute paths or file URIs, anywhere inside it. */
function pathsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    const p = value.startsWith('file://') ? (() => { try { return fileURLToPath(value) } catch { return null } })() : value
    if (p && isAbsolute(p)) out.push(p)
  } else if (Array.isArray(value)) {
    for (const v of value) pathsIn(v, out)
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) pathsIn(v, out)
  }
  return out
}

/** A path as the file system resolves it (symlinks followed), or as written where it does not exist. */
function realOr(p: string): string {
  try { return realpathSync.native(p) } catch { return resolve(p) }
}

/** How closely a project root holds `cwd`: its length when `cwd` is the root or lies under it, else -1. Both are compared by realpath. */
export function projectMatchLength(cwd: string, root: string): number {
  const r = realOr(root)
  const d = realOr(cwd)
  if (d === r) return r.length
  return d.startsWith(r.endsWith(sep) ? r : r + sep) ? r.length : -1
}

/** The global settings' parse error in the parser's own words, or null when it parses as an object (or is absent). */
function settingsParseError(file: string): string | null {
  if (!existsSync(file)) return null
  let text: string
  try { text = readFileSync(file, 'utf8') } catch (e) { return (e as Error).message }
  try {
    const v = parseTolerantJson(text)
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? null : 'it is not a JSON object'
  } catch (e) {
    try { JSON.parse(text) } catch (strict) { return (strict as Error).message }
    return (e as Error).message
  }
}

/** The settings agy reads for a directory, with what doctor could not place or read. */
export interface AgySettingsRead {
  /** In agy's precedence: the project file that applies first, then the global file. */
  sources: ClaudeSettingsSource[]
  unreadable: string[]
  unplaced: string[]
  settingsFile: string
  /** The project file that applies, and whether it matches only through `/`. */
  project?: { file: string; weak: boolean }
  /** The global settings file's parse error, when it does not parse. */
  settingsError?: string
}

/**
 * Every settings file Antigravity CLI reads permission rules from for a
 * session in `cwd` (D383, D387): the project file that applies, then the
 * global `settings.json` (with install's record), in agy's stated
 * precedence, a project's rules over the global ones. agy documents no
 * shape for a project file, so this reads its undocumented one: a file
 * under `~/.gemini/config/projects/` that carries `permissions` and names
 * directories (absolute paths or file URIs anywhere in it). The one that
 * applies names `cwd` or its nearest ancestor (the longest match wins,
 * compared by realpath); a bare `/` applies only where nothing longer does,
 * and is a weak match. A file that carries rules but names no directory is
 * `unplaced`, and the row says agy may apply its rules here. Install writes
 * only the global file.
 */
export function agySettingsSources(cwd: string): AgySettingsRead {
  const settingsFile = agySettingsPath()
  const sources: ClaudeSettingsSource[] = []
  const unreadable: string[] = []
  const unplaced: string[] = []
  const recorded = writtenApprovals('agy')
  const projects: string[] = []
  try {
    for (const f of readdirSync(agyProjectsDir()).sort()) if (f.endsWith('.json')) projects.push(join(agyProjectsDir(), f))
  } catch { /* no projects directory */ }
  let best: { file: string; data: Record<string, unknown>; length: number; weak: boolean } | null = null
  for (const file of projects) {
    const read = readSettingsObject(file)
    if (read.state !== 'ok') { if (read.state === 'unreadable') unreadable.push(file); continue }
    if (read.data['permissions'] === undefined) continue
    const { permissions: _p, ...rest } = read.data
    const paths = pathsIn(rest)
    if (paths.length === 0) { unplaced.push(file); continue }
    for (const root of paths) {
      const length = projectMatchLength(cwd, root)
      if (length < 0) continue
      const weak = realOr(root) === sep || /^[A-Za-z]:\\?$/.test(realOr(root))
      if (!best || length > best.length) best = { file, data: read.data, length, weak }
    }
  }
  if (best) sources.push({ file: best.file, data: best.data })
  const read = readSettingsObject(settingsFile)
  if (read.state === 'unreadable') unreadable.push(settingsFile)
  else if (read.state === 'ok') sources.push({ file: settingsFile, data: read.data, ...(recorded[settingsFile] ? { recorded: recorded[settingsFile] } : {}) })
  // The parser's words on one line: V8 quotes the text it read, newlines and all.
  const settingsError = read.state === 'unreadable' ? (settingsParseError(settingsFile) ?? 'it does not parse').replace(/\s+/g, ' ').trim() : undefined
  return {
    sources, unreadable, unplaced, settingsFile,
    ...(best ? { project: { file: best.file, weak: best.weak } } : {}),
    ...(settingsError !== undefined ? { settingsError } : {}),
  }
}

/**
 * The backup an earlier install made of agy's MCP configuration when it did
 * not parse (install keeps such a file beside it, as `<file>.bak` or a dated name
 * where that is taken, and writes a fresh one), told by such a backup that
 * still does not parse; null otherwise.
 */
export function agyReplacedBackup(path: string = agyMcpConfigPath()): string | null {
  // `<file>.bak`, or a dated `<file>.bak-<stamp>` where that name was taken:
  // the newest one that still does not parse.
  let names: string[]
  try { names = readdirSync(dirname(path)) } catch { return null }
  const stem = `${basename(path)}.bak`
  const found: Array<{ bak: string; at: number }> = []
  for (const n of names) {
    if (n !== stem && !n.startsWith(`${stem}-`)) continue
    const bak = join(dirname(path), n)
    try {
      const st = statSync(bak)
      if (!st.isFile()) continue
      try { JSON.parse(readFileSync(bak, 'utf8')) } catch { found.push({ bak, at: st.mtimeMs }) }
    } catch { /* gone, or not ours to read */ }
  }
  found.sort((a, b) => b.at - a.at)
  return found[0]?.bak ?? null
}

/** What agy's MCP configuration holds for treecontext. */
export function agyEntryState(path: string = agyMcpConfigPath()): AgyEntryState {
  if (!existsSync(path)) return { state: 'absent' }
  let data: unknown
  try { data = JSON.parse(readFileSync(path, 'utf8')) } catch { return { state: 'unreadable' } }
  const servers = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>)['mcpServers'] : undefined
  const e = servers && typeof servers === 'object' && !Array.isArray(servers) ? (servers as Record<string, unknown>)['treecontext'] : undefined
  if (!e || typeof e !== 'object' || Array.isArray(e)) return { state: 'absent' }
  return { state: 'present', disabled: (e as Record<string, unknown>)['disabled'] === true }
}

/** What a client's files decide now: Claude Code's and agy's for `cwd`, Codex's user file. */
function currentView(slug: ApprovalClient, platform: Platform, codexPath: string | null): ClientView | null {
  if (slug === 'claude') return claudeView(claudeSettingsSources(platform, process.cwd()).sources)
  if (slug === 'agy') return agyView(agySettingsSources(process.cwd()).sources)
  const entry = codexPath ? codexUserEntry(codexPath) : null
  return entry && codexPath ? codexView(entry, writtenApprovals('codex')[codexPath]?.items ?? [], codexPath) : null
}

/** One file's share of an approvals step: what was added or taken back there. */
export interface ApprovalFileOutcome {
  file: string
  added: string[]
  removed: string[]
  /** Install's approvals in the file afterwards. */
  ours: string[]
  /** Why something could not be written, or why install took its own back. */
  problem?: string
}

/**
 * Merge a client's four allow rules into one settings file, and record
 * them: Claude Code's `mcp__treecontext__<tool>` or agy's
 * `mcp(treecontext/<tool>)`. Every other key the file holds stays.
 */
export function writeAllowRules(slug: 'claude' | 'agy', file: string, dryRun: boolean): ApprovalFileOutcome {
  const read = readSettingsObject(file)
  if (read.state === 'unreadable') {
    return { file, added: [], removed: [], ours: [], problem: `${file} could not be read as a settings object, so no rule was added` }
  }
  const recorded = writtenApprovals(slug)[file]
  const merge = withAllowRules(read.state === 'ok' ? read.data : {}, recorded, slug === 'agy' ? AGY_DIALECT : CLAUDE_DIALECT)
  if (merge.data && !dryRun) {
    atomicWrite(file, JSON.stringify(merge.data, null, 2) + '\n')
    if (slug === 'agy' && read.state === 'absent') recordCreatedFile(file)
  }
  if (!dryRun && !merge.unwritable) recordWrittenApprovals(slug, file, merge.ours, merge.created)
  const leftAlone = merge.leftAlone.length > 0
    ? `${toolWords(merge.leftAlone.map(l => l.tool))} left alone beside your ${((rules: string[]): string => `${rules.length === 1 ? 'rule' : 'rules'} ${andList(rules)}`)([...new Set(merge.leftAlone.flatMap(l => l.rules))])}, which may decide ${merge.leftAlone.length === 1 ? 'it' : 'them'} (${UNVERIFIED_SHAPE})`
    : null
  const problems = [...(merge.unwritable ? [`${merge.unwritable} in ${file}, so no rule was added`] : []), ...(leftAlone ? [leftAlone] : [])]
  return {
    file, added: merge.added, removed: merge.removed, ours: merge.ours,
    ...(problems.length > 0 ? { problem: problems.join('; ') } : {}),
  }
}

/** Take the allow rules install wrote back out of one settings file, by the record. */
export function removeAllowRules(slug: 'claude' | 'agy', file: string, dryRun: boolean): ApprovalFileOutcome {
  const recorded = writtenApprovals(slug)[file]
  const none: ApprovalFileOutcome = { file, added: [], removed: [], ours: [] }
  if (!recorded) return none
  const read = readSettingsObject(file)
  if (read.state === 'unreadable') return { ...none, ours: recorded.items, problem: `${file} cannot be read now, so install's rules there were left for a later run` }
  if (read.state === 'ok') {
    const taken = withoutAllowRules(read.data, recorded)
    if (taken.data && !dryRun) atomicWrite(file, JSON.stringify(taken.data, null, 2) + '\n')
    if (!dryRun) recordWrittenApprovals(slug, file, [])
    return { ...none, removed: taken.removed }
  }
  if (!dryRun) recordWrittenApprovals(slug, file, [])
  return none
}

/** Whether a client file holds nothing: `{}`, or `{"mcpServers": {}}`. */
function emptyClientFile(data: Record<string, unknown>): boolean {
  const keys = Object.keys(data)
  if (keys.length === 0) return true
  const servers = data['mcpServers']
  return keys.length === 1 && servers !== null && typeof servers === 'object' && !Array.isArray(servers) && Object.keys(servers).length === 0
}

/**
 * Delete a file install created (its record says so) once uninstall has
 * left it empty; a dry run reads what the file would hold after this
 * uninstall's removals. A file install did not create is never deleted, and
 * one the developer has since filled is no longer install's to delete.
 */
function removeCreatedIfEmpty(file: string, dryRun: boolean): ActionResult | null {
  if (!installCreated(file)) return null
  if (!existsSync(file)) { if (!dryRun) forgetCreatedFile(file); return null }
  const read = readSettingsObject(file)
  if (read.state !== 'ok') return null
  let data = read.data
  if (dryRun) {
    const servers = data['mcpServers']
    if (servers && typeof servers === 'object' && !Array.isArray(servers) && 'treecontext' in servers) {
      const { treecontext: _t, ...rest } = servers as Record<string, unknown>
      data = { ...data, mcpServers: rest }
    }
    const recorded = writtenApprovals('agy')[file]
    if (recorded) data = withoutAllowRules(data, recorded).data ?? data
  }
  if (!emptyClientFile(data)) { if (!dryRun) forgetCreatedFile(file); return null }
  if (!dryRun) {
    unlinkSync(file)
    forgetCreatedFile(file)
  }
  return { type: 'mcp-config', path: file, status: dryRun ? 'dry-run' : 'updated', detail: 'deleted: install created it and it is left empty' }
}

/** Merge Claude Code's four allow rules into one settings file, and record them. */
export function writeClaudeApprovals(file: string, dryRun: boolean): ApprovalFileOutcome {
  return writeAllowRules('claude', file, dryRun)
}

/** Take Claude Code's rules install wrote back out of one settings file, by the record. */
export function removeClaudeApprovals(file: string, dryRun: boolean): ApprovalFileOutcome {
  return removeAllowRules('claude', file, dryRun)
}

/** Codex's approvals in its config file's treecontext entry, rewritten alone (the config command): null when there is no entry. */
export function rewriteCodexApprovals(path: string, plan: CodexApprovalPlan, dryRun: boolean): TomlMcpResult | null {
  if (!existsSync(path)) return null
  let data: Record<string, unknown>
  try {
    data = parseToml(readFileSync(path, 'utf8')) as Record<string, unknown>
  } catch {
    return { type: 'mcp-config', path, status: 'error', detail: `${path} does not parse as TOML, so nothing was changed` }
  }
  const servers = (data.mcp_servers ?? {}) as Record<string, unknown>
  const entry = servers.treecontext
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
  let next: Record<string, unknown> | null = null
  let outcome: CodexApprovalOutcome
  if (plan.mode === 'write') {
    const merge = withCodexApprovals(entry as Record<string, unknown>, plan.ours)
    next = merge.entry
    outcome = {
      added: merge.added, removed: merge.removed, ours: merge.ours, developer: merge.developer,
      ...(merge.defaultMode !== undefined ? { defaultMode: merge.defaultMode } : {}),
      ...(merge.unwritable ? { unwritable: merge.unwritable } : {}),
    }
  } else if (plan.mode === 'remove') {
    const taken = withoutCodexApprovals(entry as Record<string, unknown>, plan.ours)
    next = taken.entry
    outcome = { added: [], removed: taken.removed, ours: [], developer: [] }
  } else {
    return { type: 'mcp-config', path, status: 'skipped' }
  }
  if (!next) return { type: 'mcp-config', path, status: 'skipped', approvals: outcome }
  servers.treecontext = next
  data.mcp_servers = servers
  if (dryRun) return { type: 'mcp-config', path, status: 'dry-run', approvals: outcome }
  const note = writeTomlKeepingBackup(path, data)
  return { type: 'mcp-config', path, status: 'updated', ...(note.length > 0 ? { detail: note.join('; ') } : {}), approvals: outcome }
}

/** A Codex outcome in the words of an approvals line. */
function codexFileOutcome(path: string, result: TomlMcpResult): ApprovalFileOutcome {
  const a = result.approvals
  const problems: string[] = []
  if (a?.defaultMode !== undefined) problems.push(`your default_tools_approval_mode = ${JSON.stringify(a.defaultMode)} decides every tool, so install approves none one by one${(a.removed.length > 0) ? ' and took its own back' : ''}`)
  if (a?.unwritable) problems.push(`${a.unwritable} in the treecontext entry of ${path}, so no approval was written there`)
  return {
    file: path, added: a?.added ?? [], removed: a?.removed ?? [], ours: a?.ours ?? [],
    ...(problems.length > 0 ? { problem: problems.join('; ') } : {}),
  }
}

/** The per-agent line for an approvals step, naming every change. */
function approvalsLine(o: ApprovalFileOutcome, dryRun: boolean, where: string): string {
  const parts: string[] = []
  if (o.added.length > 0) parts.push(`${dryRun ? 'would approve' : 'approved'} ${andList(o.added)}`)
  if (o.removed.length > 0) parts.push(`${dryRun ? 'would take back' : 'took back'} install's ${andList(o.removed)}`)
  if (o.added.length === 0 && o.removed.length === 0 && o.ours.length > 0) parts.push(`${andList(o.ours)} already approved by install`)
  if (o.problem) parts.push(o.problem)
  const status = o.added.length + o.removed.length > 0 ? (dryRun ? 'dry-run' : 'updated') : o.problem ? 'skipped' : 'unchanged'
  return `  tool approvals: ${o.file} (${where}) [${status}${parts.length > 0 ? ` — ${parts.join('; ')}` : ''}]`
}

/** One client's share of the install message, read from its files after the step. */
export interface ApprovalSummary {
  slug: ApprovalClient
  state: 'on' | 'off' | 'unknown' | 'unsupported'
  where: string
  /** What the client's files decide now, tool by tool. */
  view: ClientView | null
  /** Why none was written (unknown, unsupported). */
  note?: string
}

/** Where a client's grant lives, in the developer's words. */
function grantWhere(slug: ApprovalClient, files: readonly string[]): string {
  return slug === 'claude' || slug === 'agy'
    ? `permissions.allow in ${files.join(' and ')}`
    : `mcp_servers.treecontext.tools in ${files.join(' and ')}`
}

/** The words for an unknown choice. */
function unknownChoiceNote(backup: string | null, why?: 'locked'): string {
  if (why === 'locked') return 'whether you turned tool approvals off is not known (install\'s record could not be locked or written: another treecontext command holds it, or this filesystem does not lock files)'
  return `whether you turned tool approvals off is not known (install's record could not be read${backup ? `; it is kept at ${backup}` : ''}); choose with ${TOOL_APPROVALS_ON_COMMAND}, or off`
}

/** The install message for tool approvals (D390): per client what install approved and where, what the developer's rules decide, what still asks; and the way back. */
export function approvalsMessage(summaries: readonly ApprovalSummary[], dryRun: boolean, statePath: string | null): string[] {
  if (summaries.length === 0) return []
  const lines = ['Tool approvals:']
  for (const s of summaries) {
    const name = APPROVAL_CLIENT_NAMES[s.slug]
    const state = s.view ? clientStateWords(s.view, s.where) : 'not wired'
    if (s.state === 'off') lines.push(`  ${name}: off by your choice — ${state}`)
    else if (s.state === 'unknown' || s.state === 'unsupported') lines.push(`  ${name}: none written — ${s.note ?? ''}${s.view ? `; ${state}` : ''}`)
    else lines.push(`  ${name}: ${state}${s.note ? `; ${s.note}` : ''}`)
  }
  lines.push('  a tool nothing approves keeps asking, and a headless worker is refused it')
  if (summaries.some(s => s.state === 'on')) lines.push(`  the way back: ${TOOL_APPROVALS_OFF_COMMAND}, or treecontext ${NO_TOOL_APPROVALS_FLAG}`)
  const off = summaries.filter(s => s.state === 'off')
  if (off.length > 0) {
    lines.push(`  tool approvals are off by your choice for ${andList(off.map(s => APPROVAL_CLIENT_NAMES[s.slug]))}; to turn them on: ${TOOL_APPROVALS_ON_COMMAND}`)
  }
  if (statePath) lines.push(`  install state: ${statePath} [${dryRun ? 'dry-run' : 'recorded'}]`, `  install state's mark: ${installStateMarkPath()} [${dryRun ? 'dry-run' : 'recorded'}]`)
  return lines
}

/** What a client's view leaves a headless worker, as the config command echoes it. */
function inForceLine(name: string, view: ClientView, off: boolean): string {
  const w = viewWords(view)
  const can = APPROVED_TOOLS.filter(t => !w.refused.includes(t))
  const asking = (w.asking.length > 0 ? `; ${toolWords(w.asking)} still ask, so a headless worker is refused them` : '')
    + (w.uncertain.length > 0 ? `; ${andList(w.uncertainRules)}, named above, may decide otherwise (${UNVERIFIED_SHAPE})` : '')
  if (off) {
    return w.refused.length > 0
      ? `headless workers will now be refused ${toolWords(w.refused)} in ${name}${can.length > 0 ? `; ${toolWords(can)} ${can.length === 1 ? 'stays' : 'stay'} approved by your own rules, named above` : ''}${asking}`
      : `headless workers can still use ${toolWords(can)} in ${name}: your own rules, named above, approve them${asking}`
  }
  return can.length > 0
    ? `headless workers can use ${toolWords(can)} in ${name}${w.refused.length > 0 ? ` and are refused ${toolWords(w.refused)}` : ''}${asking}`
    : `headless workers are refused ${toolWords(w.refused)} in ${name}${asking}`
}

/** A path as the file system resolves it where it exists, else as written. */
function samePath(path: string): string {
  try { return realpathSync(path) } catch { return resolve(path) }
}

/** Whether a JSON file of Claude Code's holds treecontext's MCP entry: read only, for a line that says where one is left. */
function mcpEntryNamesTreecontext(path: string): boolean {
  if (!existsSync(path)) return false
  const servers = readJsonSafe(path)['mcpServers']
  return !!servers && typeof servers === 'object' && 'treecontext' in (servers as Record<string, unknown>)
}

/** Whether an agent's MCP configuration carries a treecontext entry. */
function hasTreecontextEntry(agent: AgentDefinition, platform: Platform): boolean {
  const path = getConfigPath(agent, platform)
  if (!path || !existsSync(path)) return false
  try {
    const data = agent.configFormat === 'toml-codex'
      ? parseToml(readFileSync(path, 'utf8')) as Record<string, unknown>
      : JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    const servers = data[configRootKey(agent)]
    return !!servers && typeof servers === 'object' && 'treecontext' in (servers as Record<string, unknown>)
  } catch {
    return false
  }
}

/** The command that removes what an earlier install wrote for Gemini CLI: uninstall's archived sweep, and nothing else (D399). */
export const GEMINI_SWEEP_COMMAND = 'treecontext uninstall --agent gemini'

/**
 * What an earlier install left for Gemini CLI, retired (D399): its
 * treecontext entry or a copy of the hooks in `~/.gemini/settings.json`, and
 * the `tc-gemini-*` wrappers an earlier build wrote. Gemini CLI's own
 * presence is not read: nothing of treecontext's there is used any more,
 * whether Gemini CLI is installed or not. Each part in words, or null.
 * Doctor warns and names GEMINI_SWEEP_COMMAND; install never removes it.
 */
export function leftoverGeminiCli(): string[] | null {
  const found: string[] = []
  const path = geminiSettingsPath()
  if (existsSync(path)) {
    try {
      const data = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      const servers = data?.['mcpServers']
      if (servers && typeof servers === 'object' && 'treecontext' in servers) found.push(`its treecontext entry in ${path}`)
      if (Object.keys(ownedHookView(data?.['hooks'])).length > 0) found.push(`a copy of the treecontext hooks in ${path}`)
    } catch { /* a file treecontext cannot read holds nothing it can name */ }
  }
  const wrappers = AGENT_HOOK_WRAPPER_STEMS.gemini.flatMap(stem => ['', '.cmd']
    .map(ext => join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME, `${TC_HOOK_PREFIX}gemini-${stem}${ext}`)))
    .filter(p => existsSync(p))
  if (wrappers.length > 0) found.push(`${wrappers.length} Gemini CLI hook wrapper${wrappers.length === 1 ? '' : 's'} in ${join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME)}`)
  // The block in ~/.gemini/GEMINI.md is Antigravity CLI's: a leftover only
  // where Antigravity CLI is not wired.
  const agy = getAgent('agy')
  const block = agy ? getInstructionsPath(agy, process.platform as Platform) : null
  if (agy && block && existsSync(block) && !hasTreecontextEntry(agy, process.platform as Platform)) {
    try {
      if (readFileSync(block, 'utf8').includes(MARKER_START)) found.push(`the treecontext block in ${block}`)
    } catch { /* unreadable: nothing it can name */ }
  }
  return found.length > 0 ? found : null
}

/**
 * A phantom Claude Code wiring (D51): an earlier install, which read the
 * `~/.claude` directory its own MCP launcher lives in as Claude Code, wrote
 * Claude Code's treecontext entry or hooks block, and Claude Code is not
 * present (no `claude` on PATH, none of its artifacts). The files that hold
 * the wiring, or null. Doctor warns and names the uninstall; install never
 * removes it on its own.
 */
export function phantomClaudeWiring(platform: Platform): string[] | null {
  const claude = getAgent('claude')
  if (!claude || claudeCodePresent(platform)) return null
  const files: string[] = []
  const configPath = getConfigPath(claude, platform)
  if (configPath && hasTreecontextEntry(claude, platform)) files.push(configPath)
  const settingsPath = getHookSettingsPath(claude, platform)
  if (settingsPath && claudeHooksBlockState(platform) !== 'absent') files.push(settingsPath)
  return files.length > 0 ? files : null
}

/** Whether agy's MCP configuration carries a treecontext entry (install wired it). */
function agyWired(): boolean {
  return agyEntryState().state === 'present'
}

/** Whether Claude Code carries a treecontext entry (install wired it). */
function claudeWired(platform: Platform): boolean {
  const claude = getAgent('claude')
  const path = claude ? getConfigPath(claude, platform) : null
  if (!path || !existsSync(path)) return false
  const servers = readJsonSafe(path)['mcpServers']
  return !!servers && typeof servers === 'object' && 'treecontext' in (servers as Record<string, unknown>)
}

/**
 * `treecontext config tool-approvals on|off [--agent <name>]` (D390): off
 * takes back exactly what install wrote, by its record, and records the
 * choice so later installs keep it; on clears the choice and re-adds the
 * four where nothing of the developer's decides them. Returns the lines it
 * prints: what it did, and the behaviour the files leave in force.
 */
export async function configToolApprovals(on: boolean, only: string[] | null): Promise<string[]> {
  const platform = process.platform as Platform
  const unknown = (only ?? []).filter(s => !isApprovalClient(s))
  if (unknown.length > 0) {
    throw new Error(`config tool-approvals: ${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not a client install approves tools in — the clients are ${andList(Object.keys(APPROVAL_CLIENT_NAMES))}`)
  }
  repairInstallState()
  const scope: ApprovalClient[] = only && only.length > 0 ? [...new Set(only.filter(isApprovalClient))] : [...APPROVAL_CLIENTS]
  const names = andList(scope.map(s => APPROVAL_CLIENT_NAMES[s]))
  const lines: string[] = [`tool approvals: ${on ? 'on' : 'off'} for ${names}`]
  const tail: string[] = []
  const codex = getAgent('codex')
  const codexPath = codex ? getConfigPath(codex, platform) : null
  const where = (slug: ApprovalClient): string => grantWhere(slug, slug === 'claude' ? claudeApprovalFiles(platform) : slug === 'agy' ? [agySettingsPath()] : [codexPath ?? '~/.codex/config.toml'])

  if (!on) {
    recordApprovalsChoice(scope, 'off', 'config')
    for (const slug of scope) {
      const name = APPROVAL_CLIENT_NAMES[slug]
      const taken: string[] = []
      for (const [file, rec] of Object.entries(writtenApprovals(slug))) {
        if (slug === 'claude' || slug === 'agy') {
          const o = removeAllowRules(slug, file, false)
          if (o.removed.length > 0) taken.push(`took back install's ${andList(o.removed)} from ${file}`)
          if (o.problem) taken.push(o.problem)
        } else {
          const r = rewriteCodexApprovals(file, { mode: 'remove', ours: rec.items }, false)
          if (r?.status === 'error') { taken.push(r.detail ?? `${file} could not be read`); continue }
          recordWrittenApprovals('codex', file, [])
          const removed = r?.approvals?.removed ?? []
          if (removed.length > 0) taken.push(`took back install's approval of ${andList(removed)} from ${file}${r?.detail ? ` (${r.detail})` : ''}`)
        }
      }
      // An agy that install never wired has no view to echo: its off is recorded for a later install.
      const view = slug === 'agy' && !agyWired() ? null : currentView(slug, platform, codexPath)
      lines.push(`  ${name}: ${taken.length > 0 ? taken.join('; ') : 'nothing of install\'s to take back by its record'}${view ? `; now ${clientStateWords(view, where(slug))}` : ''}`)
      if (view) tail.push(inForceLine(name, view, true))
    }
    lines.push(...tail)
    lines.push(`recorded in ${installStatePath()}: every later install keeps them off`)
    lines.push(`to turn them back on: ${TOOL_APPROVALS_ON_COMMAND}${only && only.length > 0 ? ` --agent ${scope.join(' --agent ')}` : ''}`)
    return lines
  }

  recordApprovalsChoice(scope, 'on', 'config')
  for (const slug of scope) {
    const name = APPROVAL_CLIENT_NAMES[slug]
    if (slug === 'claude' || slug === 'agy') {
      if (slug === 'claude' ? !claudeWired(platform) : !agyWired()) { lines.push(`  ${name}: not wired — treecontext install --agent ${slug} wires it with its approvals`); continue }
      const said: string[] = []
      const files = slug === 'claude' ? claudeApprovalFiles(platform) : [agySettingsPath()]
      for (const o of files.map(f => writeAllowRules(slug, f, false))) {
        if (o.added.length > 0) said.push(`approved ${andList(o.added)} in ${o.file}`)
        if (o.problem) said.push(o.problem)
      }
      const view = currentView(slug, platform, codexPath)!
      lines.push(`  ${name}: ${[...said, `now ${clientStateWords(view, where(slug))}`].join('; ')}`)
      tail.push(inForceLine(name, view, false))
    } else {
      if (!codexPath || !codexUserEntry(codexPath)) { lines.push(`  ${name}: not wired — treecontext install --agent codex wires it with its approvals`); continue }
      const support = codexApprovalSupport(await readCodexVersion())
      if (support.state !== 'reads') {
        const why = support.state === 'below-floor' ? `Codex ${support.version} cannot read per-tool approvals` : 'the codex command could not be run (codex --version)'
        lines.push(`  ${name}: none written — ${why}: its headless workers need Codex ${CODEX_APPROVALS_FLOOR} or newer for the tools`)
        continue
      }
      const r = rewriteCodexApprovals(codexPath, { mode: 'write', ours: writtenApprovals('codex')[codexPath]?.items ?? [] }, false)
      if (!r || r.status === 'error') { lines.push(`  ${name}: ${r?.detail ?? 'not wired'}`); continue }
      recordWrittenApprovals('codex', codexPath, r.approvals?.ours ?? [])
      const o = codexFileOutcome(codexPath, r)
      const said = [
        ...(o.added.length > 0 ? [`approved ${andList(o.added)} in ${codexPath}${r.detail ? ` (${r.detail})` : ''}`] : []),
        ...(o.removed.length > 0 ? [`took back install's ${andList(o.removed)}`] : []),
        ...(o.problem ? [o.problem] : []),
      ]
      const view = currentView(slug, platform, codexPath)!
      lines.push(`  ${name}: ${[...said, `now ${clientStateWords(view, where(slug))}`].join('; ')}`)
      tail.push(inForceLine(name, view, false))
    }
  }
  lines.push(...tail)
  lines.push(`to turn them off: ${TOOL_APPROVALS_OFF_COMMAND}`)
  return lines
}

/** What install and uninstall say of Gemini CLI, retired (D399). */
export const RETIRED_GEMINI_LINE = 'Gemini CLI is retired (Google deprecated it for Antigravity CLI): install no longer wires it. '
  + `Antigravity CLI is wired as \`agy\` (treecontext install --agent agy); `
  + `a treecontext entry or hooks an earlier install left for Gemini CLI are removed by \`${GEMINI_SWEEP_COMMAND}\`.`

export async function install(opts: InstallOptions): Promise<AgentInstallResult[]> {
  const platform = process.platform as Platform
  const results: AgentInstallResult[] = []

  let agents: AgentDefinition[]
  if (opts.agents && opts.agents.length > 0) {
    // Gemini CLI is retired (D399): install never wires it, flag or not, and
    // naming it is refused in so many words rather than as an unknown agent.
    const named = opts.agents.map(s => s.toLowerCase())
    if (named.includes('gemini')) {
      console.error(RETIRED_GEMINI_LINE)
      const err = new Error('Gemini CLI is retired: install does not wire it')
      ;(err as Error & { code?: string }).code = 'INSTALL_RETIRED'
      throw err
    }
    agents = named
      .map(slug => getAgent(slug))
      .filter((a): a is AgentDefinition => a !== undefined)
    if (agents.length === 0) {
      console.error(`No matching agents found for: ${opts.agents.join(', ')}`)
      console.error(`Available: ${AGENTS.map(a => a.slug).join(', ')}`)
      // Named alone, an agent that is none of the table's is a failed command, not an empty one.
      const err = new Error(`unknown agent: ${opts.agents.join(', ')}`)
      ;(err as Error & { code?: string }).code = 'INSTALL_UNKNOWN'
      throw err
    }
  } else {
    agents = detectAgents(platform)
  }

  console.log(`treecontext install v${getVersion()}\n`)
  console.log(`Detected agents: ${agents.map(a => a.name).join(' ') || '(none)'}\n`)

  if (agents.length === 0) {
    console.log('No coding agents detected. Install one first, then re-run.')
    return []
  }

  // Tool approvals (D381, D390): an off the developer chose, by this run's
  // flag or recorded earlier, is honoured for every client it names; the
  // flag records it, so every later install keeps it until `config
  // tool-approvals on`. A record that does not parse leaves the choice
  // unknown, and install writes none. A Codex that cannot read per-tool
  // approvals gets none.
  if (!opts.dryRun) repairInstallState()
  const approvalScope = agents.map(a => a.slug).filter(isApprovalClient)
  if (opts.noToolApprovals && !opts.dryRun && approvalScope.length > 0) recordApprovalsChoice(approvalScope, 'off', 'install')
  const choiceOf = (slug: ApprovalClient): ApprovalsChoice => opts.noToolApprovals === true
    ? { state: 'off', at: new Date().toISOString(), how: 'install' }
    : approvalsChoice(slug)
  // D406: the Codex on PATH, read once, for its approvals (D381) and for
  // whether install writes its hooks: at the floor or later, Codex gets its
  // own block where Codex loads its hooks file (its own verdict, asked of
  // it before and after the write, codex-hooks.ts installCodexHooks), and
  // its entry starts the server in capture mode only on that step's word;
  // otherwise it stays tools-only.
  const codexWanted = agents.some(a => a.slug === 'codex')
  const codexVersion = codexWanted ? await readCodexVersion() : null
  const codexSupport: CodexApprovalSupport | null = approvalScope.includes('codex') && choiceOf('codex').state === 'on'
    ? codexApprovalSupport(codexVersion)
    : null
  const codexCapture = codexWanted ? codexCaptureOf(codexVersion) : null
  // D413: the agy on PATH, read once: at 1.5.3 or later install writes its
  // named hook; below, or unread, it takes back what install wrote and agy
  // stays tools-only.
  const agyCapture = agents.some(a => a.slug === 'agy') ? agyCaptureOf(await readAgyVersion()) : null
  const approvalSummaries: ApprovalSummary[] = []
  let approvalsRecorded = opts.noToolApprovals === true && approvalScope.length > 0
  const dryNote = (added: string[]): { note: string } | Record<string, never> => opts.dryRun && added.length > 0 ? { note: `dry run: would approve ${andList(added)}` } : {}

  // Global config
  const configResult = installGlobalConfig(opts.dryRun)
  // One that could not be set aside is said too: it stays, and still does not parse (D1859).
  const configKept = configResult.status === 'skipped' && configResult.detail !== CAPTURE_ALREADY_SET
  if (configResult.status !== 'skipped' || configKept) {
    console.log(`Global config:`)
    console.log(`  ${configResult.path} [${configResult.status}${configResult.detail ? ` — ${configResult.detail}` : ''}]`)
    if (!configKept) console.log(`  capture = true (conversation indexer enabled)`)
    console.log()
  }

  // MCP launcher wrapper — resolves node at runtime so the MCP `command` in
  // every agent config survives a node version-manager upgrade. Not needed for
  // npx installs (npx re-resolves node itself).
  if (!opts.useNpx) {
    // Probe first and say what it found. This step spawns a process per
    // candidate, so on an unusual machine it is the one place install can
    // pause; announcing it turns a mysterious wait into visible progress,
    // and naming the rejects explains a choice users would otherwise find
    // surprising (the node on their PATH is not the one that got picked).
    const chosen = verifiedNode()
    console.log(`Interpreter:`)
    if (chosen) {
      console.log(`  ${chosen} [verified — meets the Node floor and runs this package]`)
    } else {
      console.log(`  none verified — wrappers will resolve node at runtime`)
      console.log(`  capture may not work; run treecontext doctor after installing`)
    }
    for (const skipped of rejectedInterpreters()) {
      console.log(`  skipped: ${skipped} (cannot run this package: below the Node floor, or no node:sqlite with FTS5)`)
    }
    console.log()

    const launcherResult = installMcpLauncher(opts.dryRun)
    console.log(`MCP launcher:`)
    console.log(`  ${launcherResult.path} [${launcherResult.status}${launcherResult.detail ? ` — ${launcherResult.detail}` : ''}]\n`)
  }

  const plannedScripts = new Set<string>()
  let ccsMcpSynced = false
  // D1758: every file this run writes into, by real path and what went there,
  // recorded once after the agents (the scripts, the launcher and the skill
  // record themselves where they are written).
  const wrote: Array<WrittenFile | null> = []
  const wroteIn = (path: string | null, client: string, what: WrittenWhat, profile = '', status?: string): void => {
    if (opts.dryRun || path === null || status === 'error' || !existsSync(path)) return
    wrote.push(writtenEntry(path, client, what, profile))
  }
  const claudeProfile = (slug: string): string => slug === 'claude' ? claudeConfigDir() : ''
  // One agent's broken configuration must not decide whether the agents
  // beside it get wired. Before this was isolated, a single unwritable
  // directory aborted the whole run at whatever point it was reached, so
  // which agents survived depended on their order in AGENTS — the earlier
  // ones kept their config, the later ones silently got nothing.
  const failed: Array<{ agent: string; message: string }> = []
  for (const agent of agents) {
    const agentResult: AgentInstallResult = { agent: agent.name, slug: agent.slug, actions: [] }
    console.log(`${agent.name}:`)
    try {

    // Claude Code's settings files whose hooks install cannot write into, an
    // event that is not a list among them: said before anything of Claude
    // Code's is written, so a refused file leaves no entry and no script
    // behind that nothing runs (D53, D1853).
    if (agent.hooks?.format === 'claude-settings' && CAPTURE_PLATFORMS.has(agent.slug)) {
      for (const file of new Set([getHookSettingsPath(agent, platform), ...getCcsHookTargets()])) {
        const read = file === null ? null : readSettingsObject(file)
        const problem = read?.state === 'ok' ? hooksShapeProblem(read.data['hooks']) : null
        if (problem !== null) throw new Error(`${file}: ${problem}; install changed nothing of ${agent.name}'s. Correct the file and run install again`)
      }
    }

    // Codex's refusals, before anything of Codex's is written (D53): a
    // CODEX_HOME Codex itself refuses to start with, or a config.toml
    // install may not write. Its entry and its hooks are one fact (D386,
    // D406), so neither is written without the other: nothing is.
    if (agent.slug === 'codex') {
      const ch = codexHome()
      const note = codexHomeNote()
      if (note) console.log(`  ${note}`)
      const cfg = getConfigPath(agent, platform)
      const refusal = !ch.ok ? ch.why : cfg ? unwritableFile(cfg) : null
      if (refusal) {
        console.log(`  none written — Codex CLI: ${refusal}; install changes nothing of Codex's, its entry, hooks and instructions alike`)
        failed.push({ agent: agent.name, message: `${refusal}; install changed nothing of Codex's` })
        agentResult.actions.push({ type: 'mcp-config', path: cfg ?? ch.dir, status: 'error', detail: refusal })
        results.push(agentResult)
        continue
      }
    }

    // D406: Codex's hooks step runs before its entry is written, at the
    // floor (its own block) and below it (the take-back) alike, since the
    // entry's capture mode is read from what the step leaves in Codex's
    // hooks file (`present`, codexHooksPresent): treecontext's hooks are in
    // the file if and only if the entry starts the server in capture mode,
    // because hooks that are written can run and only a capture-mode server
    // drains what they stage. Its lines are said under the entry's.
    let codexHooks: CodexHooksOutcome | null = null
    let codexTakeBack: CodexHooksOutcome | null = null
    const codexScriptLines: string[] = []
    if (agent.slug === 'codex' && agent.hooks && codexCapture?.state === 'capture') {
      codexHooks = await installCodexHooks(opts.dryRun, {
        ask: (cwd) => readCodexHooksTrust(cwd, CODEX_INSTALL_PROBE_TIMEOUT_MS),
        config: (cwd) => readCodexConfig(cwd, CODEX_INSTALL_PROBE_TIMEOUT_MS),
        onWait: (line) => console.log(line),
        // The scripts the block runs are written first, so the block never
        // names a script install did not write (D406: wherever a hook
        // install writes runs them, Claude Code wired or not).
        beforeWrite: () => {
          const scriptResults = installClaudeHookScripts(opts.dryRun, opts.debug, plannedScripts)
          agentResult.actions.push(...scriptResults)
          for (const s of scriptResults) codexScriptLines.push(`  hooks: ${s.path} [${s.status}${s.detail ? ` — ${s.detail}` : ''}]`)
        },
      })
    } else if (agent.slug === 'codex' && agent.hooks && codexCapture && codexCapture.state !== 'capture') {
      codexTakeBack = await takeBackCodexHooksFile(opts.dryRun, { ask: (cwd) => readCodexHooksTrust(cwd, CODEX_INSTALL_PROBE_TIMEOUT_MS), onWait: (line) => console.log(line) })
    }
    const codexStep = codexHooks ?? codexTakeBack
    let agyStep: AgyHooksOutcome | null = null
    const agyScriptLines: string[] = []
    if (agent.slug === 'agy' && agyCapture) {
      agyStep = agyCapture.state === 'capture'
        ? installAgyHooks(opts.dryRun, () => {
          // The scripts the named hook runs, written first (D406, D413).
          const scriptResults = installClaudeHookScripts(opts.dryRun, opts.debug, plannedScripts)
          agentResult.actions.push(...scriptResults)
          for (const s of scriptResults) agyScriptLines.push(`  hooks: ${s.path} [${s.status}${s.detail ? ` — ${s.detail}` : ''}]`)
        })
        : takeBackAgyHooks(opts.dryRun)
      if (agyStep.action) agentResult.actions.push(agyStep.action)
      if (agyStep.refused) failed.push({ agent: agent.name, message: agyStep.refused })
    }

    // MCP config
    const configPath = getConfigPath(agent, platform)
    if (configPath) {
      // Capture mode wherever a capture hooks block runs for the agent (D386).
      const entry = buildMcpEntry(agent, opts.useNpx, opts.lexical, captureHooksInstalled(agent, platform, {
        ...(codexStep ? { codexCapture: codexStep.present } : {}),
        ...(agyStep ? { agyCapture: agyStep.present } : {}),
        claudeBlockPlanned: opts.dryRun && agents.some(a => a.slug === 'claude'),
      }))

      // ~/.claude.json is Claude Code's live state file, not a config file we
      // own: it also holds project history and onboarding state, and Claude
      // Code rewrites it as sessions change. Our read-modify-write is atomic,
      // but a running Claude Code could still lose a concurrent update to
      // last-writer-wins. Copy what was there *before* we touch it, so that is
      // recoverable rather than merely unlikely. (Taken pre-write on purpose:
      // a copy made afterwards preserves our own output, which is no backup
      // at all.)
      // Only before a write that changes it (D1858): a copy of a file install
      // leaves alone would replace the one worth having.
      if (agent.slug === 'claude' && !opts.dryRun && existsSync(configPath)
        && upsertJsonMcp(configPath, configRootKey(agent), entry, opts.force, true).status !== 'skipped') {
        try {
          writeFileSync(`${configPath}.treecontext-backup`, readFileSync(configPath), { mode: 0o600 })
        } catch { /* best effort — never block the install on the backup */ }
      }

      let result: TomlMcpResult
      // The approvals line goes under the entry's own line.
      let approvalLine: string | null = null
      if (agent.configFormat === 'toml-codex') {
        // Codex's four approvals ride in the same rewrite as its entry (one
        // backup): written where absent, taken back under an off, left alone
        // for a Codex that cannot read them (D381, D385, D390).
        const ours = agent.slug === 'codex' ? writtenApprovals('codex')[configPath]?.items ?? [] : []
        const choice = choiceOf('codex')
        const plan: CodexApprovalPlan = agent.slug !== 'codex' || choice.state === 'unknown'
          ? { mode: 'leave', ours }
          : choice.state === 'off' ? { mode: 'remove', ours } : codexSupport?.state === 'reads' ? { mode: 'write', ours } : { mode: 'leave', ours }
        result = upsertTomlMcp(configPath, entry, opts.force, opts.dryRun, plan)
        if (agent.slug === 'codex') {
          if (!opts.dryRun && plan.mode !== 'leave') recordWrittenApprovals('codex', configPath, result.approvals?.ours ?? [])
          const where = grantWhere('codex', [configPath])
          // What the summary says is what the file says now (D390).
          const view = currentView('codex', platform, configPath)
          if (choice.state === 'unknown') {
            approvalSummaries.push({ slug: 'codex', state: 'unknown', where, view, note: unknownChoiceNote(choice.backup, choice.why) })
          } else if (plan.mode === 'leave') {
            const why = codexSupport?.state === 'below-floor'
              ? `Codex ${codexSupport.version} cannot read per-tool approvals`
              : 'the codex command could not be run (codex --version), so whether it reads per-tool approvals is not known'
            approvalSummaries.push({ slug: 'codex', state: 'unsupported', where, view, note: `${why}: its headless workers need Codex ${CODEX_APPROVALS_FLOOR} or newer for the tools` })
          } else {
            const o = codexFileOutcome(configPath, result)
            if (plan.mode === 'write' || o.removed.length > 0) approvalLine = approvalsLine(o, opts.dryRun, 'mcp_servers.treecontext.tools')
            if (o.ours.length > 0 || o.removed.length > 0) approvalsRecorded = true
            approvalSummaries.push({ slug: 'codex', state: plan.mode === 'remove' ? 'off' : 'on', where, view, ...dryNote(o.added) })
          }
        }
      } else {
        const fresh = agent.slug === 'agy' && !existsSync(configPath)
        result = upsertJsonMcp(configPath, configRootKey(agent), entry, opts.force, opts.dryRun)
        // A file install made for agy is install's to delete again, once empty.
        if (fresh && !opts.dryRun && existsSync(configPath)) recordCreatedFile(configPath)
      }
      const { approvals: _approvals, ...action } = result
      agentResult.actions.push(action)
      console.log(`  mcp: ${configPath} [${result.status}${result.detail ? ` — ${result.detail}` : ''}]`)
      wroteIn(configPath, agent.slug, 'mcp-entry', claudeProfile(agent.slug), result.status)
      if (approvalLine) console.log(approvalLine)

      // 0.0.9-beta wrote Claude Code's entry to ~/.claude/.mcp.json, which
      // Claude Code never reads. Leaving it behind means an upgraded user has
      // a dead config that still *looks* like a registration. Take back only
      // our own entry; anything else in that file belongs to someone else.
      if (agent.slug === 'claude') {
        const legacy = claudeLegacyMcpPath()
        if (legacy !== configPath) {
          const migrated = removeJsonMcp(legacy, 'mcpServers', opts.dryRun)
          if (migrated) {
            agentResult.actions.push(migrated)
            console.log(`  mcp: removed dead 0.0.9-beta entry from ${legacy} (Claude Code never read it)`)
          }
        }
      }

      // Sync MCP config to CCS per-instance .claude.json files (once, for first claude-settings agent)
      if (!ccsMcpSynced && (agent.slug === 'claude' || agent.slug === 'vscode' || agent.slug === 'cursor')) {
        ccsMcpSynced = true
        // A CCS instance is a Claude Code profile: its entry is Claude Code's,
        // in capture mode, whichever agent of the three reached this first.
        const claude = getAgent('claude')
        const ccsEntry = claude ? buildMcpEntry(claude, opts.useNpx, opts.lexical, true) : entry
        for (const ccsConfig of getCcsMcpTargets()) {
          const ccsResult = upsertJsonMcp(ccsConfig, 'mcpServers', ccsEntry, true, opts.dryRun)
          agentResult.actions.push(ccsResult)
          wroteIn(ccsConfig, 'claude', 'mcp-entry', dirname(ccsConfig), ccsResult.status)
          if (ccsResult.status !== 'skipped') {
            console.log(`  mcp: synced to CCS (${ccsConfig}) [${ccsResult.status}]`)
          }
        }
      }
    }

    // Hooks
    const unverifiedCapture = agent.hooks && !CAPTURE_PLATFORMS.has(agent.slug)
    if (agent.slug === 'codex' && agent.hooks) {
      // D406: Codex's own block from 0.167.0, by default, beside the
      // developer's hooks, said here (written above, before the entry);
      // below the floor, or where its version cannot be read, what install
      // wrote for Codex is taken back and Codex stays tools-only. A hooks
      // file Codex does not load is left byte for byte; one install may not
      // write (D53) is a refusal, said loudly, and the run fails.
      if (codexHooks) {
        for (const l of codexScriptLines) console.log(l)
        if (codexHooks.action) agentResult.actions.push(codexHooks.action)
        for (const l of codexHooks.lines) console.log(l)
        if (codexHooks.present) for (const src of copiedHookSources(agent, platform)) for (const l of joinedCommandLines(src.where, src.hooks)) console.log(l)
        if (codexHooks.refused) {
          failed.push({ agent: agent.name, message: `Codex's hooks file: ${codexHooks.refused}; install changed nothing in it, and Codex CLI stays tools-only` })
          agentResult.actions.push({ type: 'hook-settings', path: codexHooksPath(), status: 'error', detail: codexHooks.refused })
        }
      } else if (codexTakeBack && codexCapture && codexCapture.state !== 'capture') {
        const out = codexTakeBack
        if (out.action) agentResult.actions.push(out.action)
        for (const l of out.lines) console.log(l)
        if (out.refused) failed.push({ agent: agent.name, message: `Codex's hooks file: ${out.refused}` })
        console.log(`  hooks: none — ${codexToolsOnlyLine(codexCapture)}`)
        if (out.present) console.log('  hooks: treecontext\'s hooks remain in Codex\'s hooks file, so Codex CLI\'s entry starts the server in capture mode to drain what they stage')
      } else {
        console.log('  hooks: none written — Codex CLI stays tools-only')
      }
      // One place for Codex's hooks: an entry of treecontext's in
      // config.toml's [hooks] would fire beside hooks.json's (Codex merges
      // the two and warns), so one an earlier build left there goes; the
      // developer's own hooks in that table stay as they are.
      const tomlPath = getConfigPath(agent, platform)
      const tomlResult = tomlPath ? stripCodexTomlHooks(tomlPath, opts.dryRun) : null
      if (tomlResult) {
        agentResult.actions.push(tomlResult)
        console.log(`  hooks: ${tomlPath} [${tomlResult.status} — ${tomlResult.detail}]`)
      }
    } else if (unverifiedCapture) {
      // The adapter exists but has never been exercised against this
      // platform's live payloads. Writing its hook config anyway is the
      // loudest possible advertisement that capture works here — louder
      // than any README disclaimer — and the charter's verification rule
      // says reading a platform's docs is not verification. Register MCP
      // (which is a standard the agent either speaks or doesn't) and stop
      // there, saying so plainly.
      console.log(`  hooks: skipped — automatic capture is unverified on ${agent.name}`)
      console.log(`         MCP tools work; nothing is captured for you.`)
    } else if (agent.hooks) {
      const settingsPath = getHookSettingsPath(agent, platform)
      if (agent.hooks.format === 'claude-settings' && settingsPath) {
        // Claude-format hooks (shared by Claude Code, VS Code, Cursor)
        const scriptResults = installClaudeHookScripts(opts.dryRun, opts.debug, plannedScripts)
        agentResult.actions.push(...scriptResults)
        // The user's key, read before the hooks step touches the file (D361).
        const idleBefore = agent.slug === 'claude' ? readIdleCompaction(settingsPath) : null
        // The Claude Code found decides about the Interrupt event (D1821) and
        // the idle-compaction key (D304): read once, before the write.
        const claudeVersion = await readClaudeVersion()
        const settingsBefore = readSettingsObject(settingsPath)
        const interruptHeld = settingsBefore.state === 'ok' && holdsInterruptHook(settingsBefore.data)
        const settingsResult = upsertClaudeSettingsHooks(settingsPath, opts.dryRun, claudeVersion)
        agentResult.actions.push(settingsResult)
        wroteIn(settingsPath, agent.slug, 'hooks-block', claudeProfile(agent.slug), settingsResult.status)
        // Name the files, not just the events. A dry run that lists the
        // events it will register but not the scripts and settings file it
        // will write is not the whole plan — and the seven paths it stayed
        // quiet about are the ones a reviewer would most want to see.
        for (const s of scriptResults) {
          console.log(`  hooks: ${s.path} [${s.status}${s.detail ? ` — ${s.detail}` : ''}]`)
        }
        console.log(`  hooks: ${settingsPath} [${settingsResult.status}${settingsResult.detail ? ` — ${settingsResult.detail}` : ''}]`)
        // D1854: a line of the developer's that also runs a hook of ours.
        const sayJoined = (file: string): void => { for (const l of joinedCommandLines(file, settingsData(file)['hooks'])) console.log(l) }
        sayJoined(settingsPath)
        // Also sync to all CCS instance settings (shared + bare instances)
        for (const ccsPath of getCcsHookTargets()) {
          if (ccsPath === settingsPath) continue
          const ccsResult = upsertClaudeSettingsHooks(ccsPath, opts.dryRun, claudeVersion)
          agentResult.actions.push(ccsResult)
          wroteIn(ccsPath, 'claude', 'hooks-block', dirname(ccsPath), ccsResult.status)
          console.log(`  hooks: synced to CCS (${ccsPath}) [${ccsResult.status}]`)
          sayJoined(ccsPath)
        }
        // D1440: ~/.claude/settings.json while CLAUDE_CONFIG_DIR has Claude
        // Code read another file. Where something reads it (a Claude Code
        // profile of its own there that holds the block, or Cursor or VS
        // Code, which read it as it is), it gets the current block, on a
        // fresh install too: Claude Code runs a handler that is in two of
        // its settings files once, so two blocks of the same text never both
        // fire. D1741: install never takes treecontext's out of this file:
        // a launcher can merge it into the file Claude Code reads, and none
        // of what install can see (a profile of its own there, a client) tells
        // that it does not. Where it holds them, this build's block is written
        // there, whatever else is found; uninstall takes them out of both.
        if (agent.slug === 'claude') {
          const home = claudeHomeSettings(platform)
          if (home && (home.hooks || home.clients.length > 0)) {
            // D1541: this file is a second copy, written after the file
            // Claude Code reads. Its failure is said as its own and never
            // fails the agent, which is wired by then: the allow rules, the
            // idle-compaction key and the skill below are still written.
            try {
              const kept = upsertClaudeSettingsHooks(home.path, opts.dryRun, claudeVersion)
              agentResult.actions.push(kept)
              wroteIn(home.path, 'claude', 'hooks-block', claudeHomeDir(), kept.status)
              console.log(`  hooks: ${home.hooks ? `treecontext's also in ${home.path}, kept and written as this build writes them` : `also ${home.path}`} [${kept.status}] — ${home.readers.length > 0 ? `${home.readers.join('; ')}; ` : ''}Claude Code reads ${settingsPath} while CLAUDE_CONFIG_DIR is set, and runs a hook that is in both files once`)
              sayJoined(home.path)
            } catch (e) {
              const message = redactHome(e instanceof Error ? e.message : String(e))
              agentResult.actions.push({ type: 'hook-settings', path: home.path, status: 'error', detail: message })
              console.error(`  [warn] hooks: could not write treecontext's into ${home.path} (${message}); Claude Code is wired in ${settingsPath}, which it reads while CLAUDE_CONFIG_DIR is set. What reads ${home.path}${home.readers.length > 0 ? ` (${home.readers.join('; ')})` : ''} runs no treecontext hooks until install --force writes them there`)
            }
          }
        }
        // The events listed are the block's own keys, so the summary can
        // never name fewer events than install wrote (D250).
        for (const line of claudeHookSummaryLines(wiresInterrupt(claudeVersion, interruptHeld))) console.log(line)
        const interruptLine = interruptInstallLine(claudeVersion, interruptHeld, opts.dryRun)
        if (interruptLine !== null) console.log(interruptLine)
        // Claude Code's own idle compaction (D290): only Claude Code reads
        // this key, so not the other clients that share the hook format.
        if (agent.slug === 'claude' && idleBefore) {
          const idle = applyIdleCompaction(settingsPath, claudeVersion, opts.dryRun, idleBefore)
          if (idle.written) agentResult.actions.push({ type: 'hook-settings', path: settingsPath, status: 'updated', detail: `${IDLE_COMPACTION_KEY} off` })
          if (idle.line) console.log(idle.line)
          if (idle.statePath) {
            console.log(`  install state: ${idle.statePath} [${opts.dryRun ? 'dry-run' : 'recorded'}]`)
            console.log(`  install state's mark: ${installStateMarkPath()} [${opts.dryRun ? 'dry-run' : 'recorded'}]`)
          }
        }
      }
    } else if (agent.slug === 'opencode') {
      // The unverified plugin adapter is not advertised (D30); this is what
      // doctor's OpenCode row says too.
      console.log(`  hooks: none — OpenCode offers no shell hooks; the MCP tools are its whole surface`)
    } else if (agent.slug === 'agy') {
      // D413: its own named hook from 1.5.3, beside the developer's; below
      // the floor, or unread, tools-only, what install wrote taken back.
      for (const l of agyScriptLines) console.log(l)
      if (agyCapture && agyCapture.state !== 'capture') {
        for (const l of agyStep?.lines ?? []) console.log(l)
        console.log(`  hooks: none written — ${agyToolsOnlyLine(agyCapture)}`)
      } else {
        for (const l of agyStep?.lines ?? []) console.log(l)
        // D1854: a line of the developer's in another named hook of theirs, beside treecontext's own.
        if (agyStep?.present) for (const l of hookCommandsLeft(platform, slug => slug === 'agy')) console.log(keptCommandLine(l))
      }
    } else {
      console.log(`  hooks: not supported by ${agent.name}`)
      console.log(`         conversation indexer unavailable — agent uses standard mode (manual treecontext_insert/query)`)
    }

    // Instructions. `~/.gemini/GEMINI.md` is Antigravity CLI's alone since
    // Gemini CLI was retired (D399, amending D383's shared block).
    if (agent.instructions) {
      const instrPath = getInstructionsPath(agent, platform)
      if (instrPath) {
        const existedBefore = existsSync(instrPath)
        const instrResult = upsertInstructions(instrPath, opts.force, opts.dryRun)
        // A file install makes is install's to delete again (see removeInstructions).
        if (!existedBefore && !opts.dryRun && existsSync(instrPath)) recordCreatedFile(instrPath)
        agentResult.actions.push(instrResult)
        wroteIn(instrPath, agent.slug, 'instructions-block', '', instrResult.status)
        console.log(`  instructions: ${instrPath} [${instrResult.status}]`)
      }
    }

    // Claude Code's grant (D390): the four allow rules in its settings, and
    // in each CCS instance's as the hooks are, merged beside the
    // developer's own rules; taken back under an off.
    if (agent.slug === 'claude') {
      const choice = choiceOf('claude')
      const files = claudeApprovalFiles(platform)
      const where = grantWhere('claude', files)
      if (choice.state === 'unknown') {
        approvalSummaries.push({ slug: 'claude', state: 'unknown', where, view: currentView('claude', platform, null), note: unknownChoiceNote(choice.backup, choice.why) })
      } else {
        const off = choice.state === 'off'
        const outcomes = files.map(f => off ? removeClaudeApprovals(f, opts.dryRun) : writeClaudeApprovals(f, opts.dryRun))
        for (const o of outcomes) {
          if (off && o.removed.length === 0 && !o.problem) continue
          console.log(approvalsLine(o, opts.dryRun, 'permissions.allow'))
          if (o.added.length > 0 || o.removed.length > 0) {
            agentResult.actions.push({ type: 'hook-settings', path: o.file, status: opts.dryRun ? 'dry-run' : 'updated', detail: o.added.length > 0 ? `allowed ${andList(o.added)}` : `removed ${andList(o.removed)}` })
          }
          if (o.ours.length > 0 || o.removed.length > 0) approvalsRecorded = true
          if (o.ours.length > 0) wroteIn(o.file, 'claude', 'approvals', dirname(o.file))
        }
        approvalSummaries.push({ slug: 'claude', state: off ? 'off' : 'on', where, view: currentView('claude', platform, null), ...dryNote(outcomes.flatMap(o => o.added)) })
      }
    }

    // Antigravity CLI's grant (D383, D390): its four allow rules,
    // `mcp(treecontext/<tool>)`, merged into the permissions of its global
    // settings beside the developer's own rules and every other key there;
    // taken back under an off.
    if (agent.slug === 'agy') {
      const choice = choiceOf('agy')
      const file = agySettingsPath()
      const where = grantWhere('agy', [file])
      if (choice.state === 'unknown') {
        approvalSummaries.push({ slug: 'agy', state: 'unknown', where, view: currentView('agy', platform, null), note: unknownChoiceNote(choice.backup, choice.why) })
      } else {
        const off = choice.state === 'off'
        const o = off ? removeAllowRules('agy', file, opts.dryRun) : writeAllowRules('agy', file, opts.dryRun)
        if (!off || o.removed.length > 0 || o.problem) console.log(approvalsLine(o, opts.dryRun, 'permissions.allow'))
        if (o.added.length > 0 || o.removed.length > 0) {
          agentResult.actions.push({ type: 'hook-settings', path: o.file, status: opts.dryRun ? 'dry-run' : 'updated', detail: o.added.length > 0 ? `allowed ${andList(o.added)}` : `removed ${andList(o.removed)}` })
        }
        if (o.ours.length > 0 || o.removed.length > 0) approvalsRecorded = true
        if (o.ours.length > 0) wroteIn(o.file, 'agy', 'approvals')
        approvalSummaries.push({ slug: 'agy', state: off ? 'off' : 'on', where, view: currentView('agy', platform, null), ...dryNote(o.added) })
      }
    }

    // Reference skill (Claude Code only — skills are CC-specific)
    if (agent.slug === 'claude') {
      const skillResult = installClaudeSkill(opts.dryRun)
      agentResult.actions.push(skillResult)
      console.log(`  skill: ${skillResult.path} [${skillResult.status}${skillResult.detail ? ` — ${skillResult.detail}` : ''}]`)
    }
    } catch (e) {
      // Name the agent and the underlying path/permission, then carry on to
      // the next one. The run still ends non-zero (below) — isolation is not
      // the same as forgiveness.
      // Sanitized like the fatal handler (D5): these lines are what users
      // paste into issues, and the home path is not ours to publish.
      const message = redactHome(e instanceof Error ? e.message : String(e))
      failed.push({ agent: agent.name, message })
      console.error(`  [error] ${message}`)
      console.error(`  ${agent.name} was left unwired; continuing with the remaining agents.`)
    }

    results.push(agentResult)
  }

  recordInstalled(opts.dryRun, wrote)

  // One message for the approvals of every client (D390): what was
  // approved and where, what still asks, and the way back.
  const approvalLines = approvalsMessage(approvalSummaries, opts.dryRun, approvalsRecorded ? installStatePath() : null)
  if (approvalLines.length > 0) console.log(`\n${approvalLines.join('\n')}`)

  if (failed.length > 0) {
    console.error(`\n${failed.length} agent${failed.length === 1 ? '' : 's'} could not be wired:`)
    for (const f of failed) console.error(`  ${f.agent}: ${f.message}`)
  }

  // D1855: an install that failed for a client is not complete.
  console.log(failed.length > 0
    ? `\nInstall incomplete: ${andList([...new Set(failed.map(f => f.agent))])} could not be wired, see above.${opts.dryRun ? ' (dry-run — no files were modified)' : ''}`
    : `\nInstall complete.${opts.dryRun ? ' (dry-run — no files were modified)' : ' Restart your coding agent to start using treecontext.'}`)

  if (!opts.dryRun && !isCommandAvailable('treecontext')) {
    const cliPath = resolveCliPath()
    const shell = process.env.SHELL ?? ''
    const rcFile = shell.endsWith('/zsh') ? '~/.zshrc'
      : shell.endsWith('/fish') ? '~/.config/fish/config.fish'
      : '~/.bashrc'
    console.log(`\nTip: add a shell alias so you can run "treecontext" from anywhere:`)
    console.log(`  echo 'alias treecontext="node ${cliPath}"' >> ${rcFile} && source ${rcFile}`)
  }

  // Surfaced after the per-agent summary so the exit code still reports the
  // failure: isolating a fault must not turn a broken install into a silent
  // success.
  if (failed.length > 0) {
    const err = new Error(`could not wire ${failed.map(f => f.agent).join(', ')} — see the errors above`)
    ;(err as Error & { code?: string }).code = 'INSTALL_PARTIAL'
    throw err
  }

  return results
}

// ── Uninstall ──────────────────────────────────────────────────────

/**
 * Whether a record entry still holds: the file is there, and what install put
 * in it is (a whole file's presence; a treecontext MCP entry, hooks block or
 * instructions block in the file; allow rules install's approvals record still
 * names). An entry whose file no longer holds what install wrote is forgotten
 * (D1758).
 */
function entryStillWritten(w: WrittenFile): boolean {
  const path = existsSync(w.shown) ? w.shown : existsSync(w.real) ? w.real : null
  if (path === null) return false
  switch (w.what) {
    case 'whole-file': return true
    case 'mcp-entry': {
      const agent = getAgent(w.client)
      if (agent?.configFormat === 'toml-codex') {
        try {
          const servers = (parseToml(readFileSync(path, 'utf8')) as Record<string, unknown>)['mcp_servers']
          return !!servers && typeof servers === 'object' && 'treecontext' in (servers as Record<string, unknown>)
        } catch { return true }
      }
      return mcpEntryNamesTreecontext(path)
    }
    case 'hooks-block': return claudeHooksBlockState(process.platform as Platform, path) !== 'absent'
    case 'instructions-block': {
      try { return readFileSync(path, 'utf8').includes(MARKER_START) } catch { return true }
    }
    case 'approvals': {
      if (!isApprovalClient(w.client)) return true
      return Object.keys(writtenApprovals(w.client)).some(f => samePath(f) === w.real)
    }
  }
}

/**
 * What uninstall leaves when install's record does not parse: each client
 * file install writes into by its record, with the shapes install writes
 * there, so the developer can remove them by hand. Only files that exist,
 * for the clients in this uninstall's scope; nothing here is removed, since
 * none of it can be proved install's.
 */
export function lostRecordLeftovers(platform: Platform, inScope: (slug: string) => boolean): string[] {
  const lines: string[] = []
  const allows = (rule: (t: string) => string): string => andList(APPROVED_TOOLS.map(rule))
  if (inScope('claude')) {
    const main = getAgent('claude') ? getHookSettingsPath(getAgent('claude')!, platform) : null
    for (const file of claudeApprovalFiles(platform).filter(f => existsSync(f))) {
      const idle = file === main ? `, and "${IDLE_COMPACTION_KEY}": false` : ''
      lines.push(`Claude Code: ${file} — the permissions.allow rules ${allows(t => `mcp__treecontext__${t}`)}${idle}`)
    }
  }
  if (inScope('agy')) {
    const settings = agySettingsPath()
    if (existsSync(settings)) lines.push(`Antigravity CLI: ${settings} — the permissions.allow rules ${allows(t => `mcp(treecontext/${t})`)}; the file itself, if install created it and nothing else is left in it`)
    const mcp = agyMcpConfigPath()
    if (existsSync(mcp)) lines.push(`Antigravity CLI: ${mcp} — the file itself, if install created it and it is left empty`)
  }
  return lines
}

/**
 * What uninstall leaves where there is no install record at all (the whole
 * `~/.treecontext` deleted first, say): the same shapes, but only those a
 * settings file really holds, since a home install never wrote into has no
 * record either. Nothing is removed (D1859).
 */
function noRecordLeftovers(platform: Platform, inScope: (slug: string) => boolean): string[] {
  const lines: string[] = []
  const rulesIn = (data: Record<string, unknown>, rule: (t: string) => string): string[] => {
    const allow = (data['permissions'] as { allow?: unknown } | null | undefined)?.allow
    return Array.isArray(allow) ? APPROVED_TOOLS.map(rule).filter(r => allow.includes(r)) : []
  }
  const rulesLine = (rules: string[]): string => `the permissions.allow ${rules.length === 1 ? 'rule' : 'rules'} ${andList(rules)}`
  if (inScope('claude')) {
    const main = getAgent('claude') ? getHookSettingsPath(getAgent('claude')!, platform) : null
    for (const file of claudeApprovalFiles(platform)) {
      const data = settingsData(file)
      const rules = rulesIn(data, CLAUDE_DIALECT.rule)
      // The key alone is as likely the developer's own: it is named beside another thing install writes there.
      const installWasHere = rules.length > 0 || hookEntries(data['hooks']).some(h => typeof h.entry.command === 'string' && copyOwnedCommand(h.entry.command))
      const idle = file === main && data[IDLE_COMPACTION_KEY] === false && installWasHere
      const held = [...(rules.length > 0 ? [rulesLine(rules)] : []), ...(idle ? [`"${IDLE_COMPACTION_KEY}": false`] : [])]
      if (held.length > 0) lines.push(`Claude Code: ${file} — ${held.join(', and ')}`)
    }
  }
  if (inScope('agy')) {
    const rules = rulesIn(settingsData(agySettingsPath()), AGY_DIALECT.rule)
    if (rules.length > 0) lines.push(`Antigravity CLI: ${agySettingsPath()} — ${rulesLine(rules)}`)
  }
  return lines
}

export async function uninstall(opts: {
  yes: boolean
  dryRun: boolean
  agents: string[] | null
  /**
   * Remove hook config only, leaving MCP registration, instructions and the
   * reference skill alone. This is what doctor offers for hooks left behind
   * on a platform install does not manage: the stale hooks must go, but the
   * MCP tools there are working and should survive the cleanup.
   */
  hooksOnly?: boolean
}): Promise<AgentInstallResult[]> {
  const platform = process.platform as Platform
  const results: AgentInstallResult[] = []

  let agents: AgentDefinition[]
  // Names that are no agent of the table, and no archived platform either:
  // named alone they fail the command.
  const unknownNamed: string[] = []
  if (opts.agents && opts.agents.length > 0) {
    agents = opts.agents
      .map(typed => {
        const slug = typed.toLowerCase()
        const a = getAgent(slug)
        // Parity with install: a silently dropped unknown slug reads as
        // "uninstalled" to the user who typed it (fifth-pass review). The
        // archived-build five are the expected case here.
        if (!a) {
          if (slug !== 'gemini' && !legacyMcpConfigs(platform).some(l => l.slug === slug)) unknownNamed.push(typed)
          const swept = opts.hooksOnly ? 'run it without --hooks-only to sweep its old configuration' : 'its old configuration is swept below'
          console.log(slug === 'gemini'
            ? `gemini: Gemini CLI is retired (D399) — ${swept}`
            : `unknown agent: ${typed}` +
              (legacyMcpConfigs(platform).some(l => l.slug === slug)
                ? ` (archived-build platform — ${swept})`
                : ''),
          )
        }
        return a
      })
      .filter((a): a is AgentDefinition => a !== undefined)
  } else {
    // An agent whose entry is gone may still hold rules install wrote in
    // another of its files (Antigravity CLI's settings): its record names
    // them, so the agent is still uninstalled.
    // D1758: or install's record names a file of its (a profile's, which a
    // shell without that profile's folder does not compute).
    const recordedClients = new Set(readWritten().map(w => w.client))
    agents = AGENTS.filter(a => {
      const path = getConfigPath(a, platform)
      return (path && existsSync(path)) || (isApprovalClient(a.slug) && Object.keys(writtenApprovals(a.slug)).length > 0) || recordedClients.has(a.slug)
        // D1853: or its settings still hold treecontext's hooks, though its
        // entry and the record are gone: the scripts below go with them.
        || (a.slug === 'claude' && claudeSettingsFiles(platform).some(f => ownCommandsIn(settingsData(f)['hooks']).length > 0))
        // D1854: or its hooks file still holds a line an earlier uninstall left and named, or treecontext's named hook in a file corrected since.
        || (a.slug === 'agy' && agyHooksPresent())
        || (a.slug !== 'claude' && hookCommandsLeft(platform, slug => slug === a.slug).length > 0)
    })
  }
  // A run that names no agent is a FULL uninstall, and a full uninstall owns
  // every file it ever wrote — including the wrappers of an agent whose config
  // has since been deleted. See the sweep after the loop.
  const fullScope = !(opts.agents && opts.agents.length > 0)

  console.log(`treecontext uninstall v${getVersion()}\n`)

  // Install's record does not parse (D51, D361, D390): only the record can
  // tell install's approvals, its idle-compaction key and the files it
  // created from the developer's own, so uninstall removes none of them. It
  // moves the record aside as install does, and names what it left, file by
  // file and in the shapes install writes, for the developer to remove by
  // hand. It still exits 0, as install does over the same record.
  // A record that cannot be locked is not lost: the first write below says so (D976).
  const inScope = (slug: string): boolean => fullScope || agents.some(a => a.slug === slug)
  const lostRecord = !opts.hooksOnly && installStateUnreadable() && !installStateLocked()
    ? lostRecordLeftovers(platform, inScope)
    : null
  // D1859: no record at all, over files that hold what only a record can
  // give back. The same words; nothing to repair, and nothing to say where
  // the files hold none of it.
  const noRecord = !opts.hooksOnly && !lostRecord && installStateAbsent() ? noRecordLeftovers(platform, inScope) : []
  const withoutRecordWarning = '[warn] Without install\'s record uninstall cannot tell what install wrote from what you wrote, so it removes none of the following; '
    + 'remove them by hand where install wrote them:'
  if (noRecord.length > 0) {
    console.error(`[warn] treecontext's install record ${installStatePath()} is not there.`)
    console.error(withoutRecordWarning)
    for (const line of noRecord) console.error(`  ${line}`)
    console.log()
  }
  if (lostRecord) {
    // The repair says where the record went; a dry run moves nothing.
    if (opts.dryRun) console.error(`[warn] treecontext's install record ${installStatePath()} could not be read (a real run settles it, as install does).`)
    else repairInstallState()
    console.error(withoutRecordWarning)
    for (const line of lostRecord) console.error(`  ${line}`)
    if (lostRecord.length === 0) console.error('  (none of the files install writes these into is here)')
    console.log()
  }

  // D386, D406: Codex's hooks are taken back before anything else, since
  // what the take-back leaves decides the rest: treecontext's hooks that
  // remain in Codex's hooks file (a file that refuses the write, or one
  // install cannot read its hooks in) still run once trusted, so Codex's
  // entry stays, in capture mode, to drain what they stage, the scripts
  // they run stay, and the run says so and fails.
  // Before any of that, Codex's refusals (D53): a CODEX_HOME Codex refuses
  // to start with, or a config.toml uninstall may not write, leaves every
  // file of Codex's as it is, its hooks and its entry alike.
  const codexAgent = agents.find(a => a.hooks?.format === 'codex-hooks')
  const codexCfg = codexAgent ? getConfigPath(codexAgent, platform) : null
  const codexHomeNow = codexHome()
  const codexRefusal = !codexAgent ? null
    : !codexHomeNow.ok ? codexHomeNow.why
      : codexCfg && existsSync(codexCfg) ? unwritableFile(codexCfg) : null
  if (codexAgent && codexHomeNote()) console.log(`${codexAgent.name}: ${codexHomeNote()}`)
  const codexOut = codexAgent && !codexRefusal
    ? await takeBackCodexHooksFile(opts.dryRun, { ask: (cwd) => readCodexHooksTrust(cwd, CODEX_INSTALL_PROBE_TIMEOUT_MS), onWait: (line) => console.log(line) })
    : null
  // Hooks left written in a file that does not parse run again once the
  // developer repairs it: kept, as hooks a read-only file keeps.
  const codexKept = codexOut?.present === true || codexOut?.leftInText === true || (codexRefusal !== null && codexHooksPresent())
  // D413: agy's named hook, taken back first, by the same rule: where it
  // remains (a file that refuses the write), agy's entry stays draining.
  const agyOut = agents.some(a => a.slug === 'agy') ? takeBackAgyHooks(opts.dryRun) : null
  const agyKept = agyOut?.present === true
  // D1853: a settings file uninstall cannot take treecontext's hooks out of
  // (it does not parse, or an event in it is not a list) refuses Claude Code's
  // part before anything of it is removed: the hooks left there run the
  // scripts, so neither goes without the other.
  const claudeStays = agents.some(a => a.slug === 'claude')
    ? claudeSettingsFiles(platform).map(whyHooksStay).filter((why): why is string => why !== null) : []
  // The agents whose hooks this run takes away: Codex not, where its hooks remain.
  const leaving = new Set(agents.filter(a => !(a.hooks?.format === 'codex-hooks' && codexKept) && !(a.slug === 'agy' && agyKept)
    && !(a.slug === 'claude' && claudeStays.length > 0)).map(a => a.slug))

  // D1758: what install's record says it wrote for Claude Code, in any profile:
  // uninstall visits these as well as the places it computes from this shell.
  const recordedClaude = readWritten().filter(w => w.client === 'claude')
  // The commands a client's hooks keep (D1853, D1854), each named; its uninstall is then not complete.
  const sayLeft = (agent: Pick<AgentDefinition, 'name'>, result: AgentInstallResult, left: LeftCommand[]): void => {
    for (const l of left) console.log(`${agent.name}: ${leftCommandLine(l)}`)
    if (left.length > 0) result.refused ??= `treecontext's hooks are still named in ${andList([...new Set(left.map(l => l.file))])}`
  }
  // Those of every client's file: the scripts and the wrappers they name stay.
  const stillNamedAnywhere = (): string[] => hookCommandsLeft(platform, () => true).map(l => l.command)
  // The skills visited so far, by real path, so a skill folder two profiles share is one file.
  const skillsVisited = new Set<string>()

  for (const agent of agents) {
    const agentResult: AgentInstallResult = { agent: agent.name, slug: agent.slug, actions: [] }
    const configPath = getConfigPath(agent, platform)

    if (agent.hooks?.format === 'codex-hooks' && codexRefusal) {
      agentResult.refused = `${codexRefusal}; uninstall changed nothing of Codex's, its entry, hooks and instructions alike`
      console.log(`${agent.name}: refused — ${agentResult.refused}`)
      results.push(agentResult)
      continue
    }

    if (agent.slug === 'claude' && claudeStays.length > 0) {
      agentResult.refused = `${claudeStays.join('; ')}; uninstall changed nothing of Claude Code's: correct ${claudeStays.length === 1 ? 'the file' : 'the files'} and run uninstall again`
      console.log(`${agent.name}: refused — ${agentResult.refused}`)
      results.push(agentResult)
      continue
    }

    if (agent.slug === 'agy' && agyOut) {
      if (agyOut.action) agentResult.actions.push(agyOut.action)
      for (const l of agyOut.lines) console.log(`${agent.name}:${l.replace(/^ {2}hooks:/, ' hooks:')}`)
      if (agyOut.refused) agentResult.refused = agyOut.refused
      sayLeft(agent, agentResult, hookCommandsLeft(platform, slug => slug === 'agy'))
    }
    if (configPath && !opts.hooksOnly && agent.slug === 'agy' && agyKept) {
      const mode = setEntryCapture(agent, configPath, true, opts.dryRun)
      if (mode) agentResult.actions.push(mode)
      console.log(`${agent.name}: mcp entry kept in ${configPath}, in capture mode — treecontext's named hook remains in ${agyHooksPath()} and agy still runs it, so the server stays to drain what it stages; take it out and run uninstall again${mode && mode.status !== 'skipped' ? ` [${mode.status}]` : ''}`)
    } else if (configPath && !opts.hooksOnly && agent.hooks?.format === 'codex-hooks' && codexKept) {
      const mode = setEntryCapture(agent, configPath, true, opts.dryRun)
      if (mode) agentResult.actions.push(mode)
      console.log(`${agent.name}: mcp entry kept in ${configPath}, in capture mode — treecontext's hooks remain in ${codexHooksPath()} and still run once trusted, so the server stays to drain what they stage; take them out (below) and run uninstall again${mode && mode.status !== 'skipped' ? ` [${mode.status}]` : ''}`)
    } else if (configPath && !opts.hooksOnly) {
      let result: ActionResult | null
      if (agent.configFormat === 'toml-codex') {
        result = removeTomlMcp(configPath, opts.dryRun)
      } else {
        result = removeJsonMcp(configPath, configRootKey(agent), opts.dryRun)
      }
      if (result) {
        agentResult.actions.push(result)
        console.log(`${agent.name}: mcp removed from ${configPath}${result.detail && result.detail !== 'removed' ? ` [${result.detail.replace(/^removed; /, '')}]` : ''}`)
        // Codex's approvals lived in that entry and left with it (D390).
        if (agent.slug === 'codex' && !opts.dryRun) recordWrittenApprovals('codex', configPath, [])
      }
      // Clean the dead 0.0.9-beta location too, so uninstall leaves nothing.
      if (agent.slug === 'claude' && claudeLegacyMcpPath() !== configPath) {
        const legacy = removeJsonMcp(claudeLegacyMcpPath(), 'mcpServers', opts.dryRun)
        if (legacy) {
          agentResult.actions.push(legacy)
          console.log(`${agent.name}: mcp removed from ${claudeLegacyMcpPath()} (legacy)`)
        }
      }
    }

    // Remove hooks
    if (agent.hooks?.format === 'claude-settings') {
      const settingsPath = getHookSettingsPath(agent, platform)
      let blockGone = false
      if (settingsPath) {
        const hookResult = removeClaudeSettingsHooks(settingsPath, opts.dryRun)
        if (hookResult) agentResult.actions.push(hookResult)
        // D1440: the scripts both blocks run are going, so a block an
        // earlier install left in ~/.claude while CLAUDE_CONFIG_DIR moved
        // Claude Code's settings goes too, whatever still reads it.
        const left = claudeHomeHooksLeftover(platform)
        const leftResult = left ? removeClaudeSettingsHooks(left.path, opts.dryRun) : null
        if (leftResult) {
          agentResult.actions.push(leftResult)
          // D1543: true whichever way the variable stood at install: set
          // (the D1441 copy for Cursor or VS Code) or unset (the file
          // Claude Code read then).
          console.log(`${agent.name}: hooks removed from ${leftResult.path} too, where install wrote them for the programs that read that file`)
        }
        // D1543: the MCP entry an install with the variable unset wrote in
        // `~/.claude.json` is not this run's to take out (the variable names
        // another profile), and names the launcher this run may delete: say so.
        const homeMcp = join(dirname(claudeHomeDir()), '.claude.json')
        if (agent.slug === 'claude' && !opts.hooksOnly && claudeConfigRelocated()
          && samePath(homeMcp) !== samePath(configPath ?? '') && mcpEntryNamesTreecontext(homeMcp)
          && !recordedClaude.some(w => w.what === 'mcp-entry' && w.real === samePath(homeMcp))) {
          console.log(`${agent.name}: the MCP entry in ${homeMcp} is left, since CLAUDE_CONFIG_DIR names another profile: run uninstall again with CLAUDE_CONFIG_DIR unset to take it out`)
        }
        // D1542, D1758: every settings file install's record names (the files
        // its allow rules went into, and every file it wrote a hooks block or
        // allow rules into), as the allow rules are taken out below: an
        // install run with CLAUDE_CONFIG_DIR set and an uninstall run without
        // it leave no hook of treecontext's in that profile naming the scripts
        // this run deletes. What else the record names in a profile (its MCP
        // entry, its skill) is taken out by the sweep after this block.
        if (agent.slug === 'claude') {
          const done = new Set([settingsPath, left?.path ?? null, ...getCcsHookTargets()].filter((f): f is string => f !== null).map(samePath))
          const files = [
            ...Object.keys(writtenApprovals('claude')),
            ...recordedClaude.filter(w => w.what === 'hooks-block' || w.what === 'approvals').map(w => existsSync(w.shown) ? w.shown : w.real),
          ]
          for (const file of files) {
            if (done.has(samePath(file))) continue
            done.add(samePath(file))
            const recorded = removeClaudeSettingsHooks(file, opts.dryRun)
            if (!recorded) continue
            agentResult.actions.push(recorded)
            console.log(`${agent.name}: hooks removed from ${file} too, which install's record names`)
            // What the record does not name (an install from before it) is left, as it was before the record (W8).
            const profileMcp = join(dirname(file), '.claude.json')
            const profileSkill = join(dirname(file), 'skills', SKILL_REFERENCE_NAME)
            const named = (path: string): boolean => recordedClaude.some(w => w.real === samePath(path))
            const leftBehind = [
              ...(profileMcp !== configPath && !named(profileMcp) && mcpEntryNamesTreecontext(profileMcp) ? [`the MCP entry in ${profileMcp}`] : []),
              ...(samePath(profileSkill) !== samePath(dirname(skillFilePath())) && !named(join(profileSkill, 'SKILL.md')) && existsSync(join(profileSkill, 'SKILL.md')) ? [`the skill in ${profileSkill}`] : []),
            ]
            if (leftBehind.length > 0) {
              console.log(`${agent.name}: ${leftBehind.join(' and ')} ${leftBehind.length === 1 ? 'is' : 'are'} left, since install's record does not name ${leftBehind.length === 1 ? 'it' : 'them'}: run uninstall again with CLAUDE_CONFIG_DIR set as that profile's sessions set it to take ${leftBehind.length === 1 ? 'it' : 'them'} out`)
            }
          }
        }
        blockGone = opts.dryRun ? hookResult !== null || claudeHooksBlockState(platform) === 'absent' : claudeHooksBlockState(platform) === 'absent'
      }
      // Cursor and VS Code read the Claude Code hooks block as it is (D154):
      // with the block gone no capture hooks run for them, so an entry of
      // theirs that stays converges to no capture (D386), as install would
      // write it now, and keeps everything else (D385).
      if (agent.slug === 'claude' && blockGone) {
        for (const other of AGENTS.filter(a => AS_IS_CLIENTS.has(a.slug) && !agents.includes(a))) {
          const otherPath = getConfigPath(other, platform)
          const mode = otherPath ? setEntryCapture(other, otherPath, false, opts.dryRun) : null
          if (mode && mode.status !== 'skipped') {
            agentResult.actions.push(mode)
            console.log(`${other.name}: mcp entry set to no capture in ${otherPath} — it read the Claude Code hooks block, which is gone [${mode.status}${mode.detail ? ` — ${mode.detail}` : ''}]`)
          }
        }
      }
      // Also remove from all CCS instance settings (shared + bare instances)
      for (const ccsPath of getCcsHookTargets()) {
        if (ccsPath === settingsPath) continue
        const ccsResult = removeClaudeSettingsHooks(ccsPath, opts.dryRun)
        if (ccsResult) agentResult.actions.push(ccsResult)
      }
      // The scripts last, once no settings file names them: a write above that
      // fails ends the run with every script still there (D1853).
      // A Codex copy runs these same scripts. Removing them under
      // it would leave every entry of the copy aimed at nothing, so the
      // scripts stay and the command that removes the copy first is named.
      const copies = copiesRunningClaudeScripts(platform, leaving)
      const removing = leaving
      const launcherUsers = AGENTS.filter(a => !removing.has(a.slug) && hasTreecontextEntry(a, platform))
      // A command uninstall takes nothing out of (a line of the developer's
      // that runs a hook of treecontext's, a group with no list of hooks)
      // stays, and so does the script it runs (D1853, D1854).
      // One in another client's file is said by that client's own step, or here
      // where this run has none for it and leaves it no hook of treecontext's.
      const saidElsewhere = new Set([...agents, ...copies].map(a => a.slug))
      // Gemini CLI's is said by its own sweep below, which a hooks-only run has not.
      if (!opts.hooksOnly) saidElsewhere.add('gemini')
      const stillNamed = hookCommandsLeft(platform, slug => slug === 'claude' || !saidElsewhere.has(slug))
      const scriptResults = removeClaudeHookScripts(opts.dryRun, opts.hooksOnly, copies.length > 0, launcherUsers.length > 0, stillNamedAnywhere())
      sayLeft(agent, agentResult, stillNamed)
      if (launcherUsers.length > 0 && !opts.hooksOnly) {
        console.log(`${agent.name}: kept the MCP launcher ${mcpLauncherPath()}: ${launcherUsers.map(a => a.name).join(', ')} still start${launcherUsers.length === 1 ? 's' : ''} treecontext through it`)
      }
      agentResult.actions.push(...scriptResults)
      if (copies.length > 0) {
        const cmds = copies.map(a => `treecontext uninstall --agent ${a.slug}`).join(' and ')
        agentResult.refused = `kept the Claude Code hook scripts in ${join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME)}: `
          + `${copies.map(a => a.name).join(' and ')} still run${copies.length === 1 ? 's' : ''} them through ${copies.length === 1 ? 'its' : 'their'} own hooks; `
          + `remove those hooks first: ${cmds}, then uninstall Claude Code again`
        console.log(`${agent.name}: refused — ${agentResult.refused}`)
      }
      if (scriptResults.some(r => r.status !== 'skipped')) console.log(`${agent.name}: hooks removed`)
    } else if (agent.slug === 'vscode' || agent.slug === 'cursor') {
      const settingsPath = getHookSettingsPath(agent, platform)
      const hookResult = settingsPath ? removeFlatHooks(settingsPath, opts.dryRun) : null
      if (hookResult) {
        agentResult.actions.push(hookResult)
        console.log(`${agent.name}: hooks removed from ${settingsPath}`)
      }
      sayLeft(agent, agentResult, hookCommandsLeft(platform, slug => slug === agent.slug))
      // Outside the settingsPath gate: the wrappers exist whether or not the
      // config file still does, and an explicit `uninstall vscode` must
      // orphan neither half.
      agentResult.actions.push(...removeAgentHookWrappers(agent.slug, opts.dryRun, stillNamedAnywhere()))
    } else if (agent.hooks?.format === 'codex-hooks') {
      // An earlier build's per-agent wrappers, known by their names.
      agentResult.actions.push(...removeAgentHookWrappers('codex', opts.dryRun, stillNamedAnywhere()))
      // D406: the hooks install recorded writing and, where no record names
      // them, an earlier build's (its verbatim copy of the Claude Code block
      // among them), known by their commands; never a hook of the
      // developer's, and each of the developer's hooks the removal moved is
      // named, since Codex will ask to trust it again.
      const out = codexOut ?? await takeBackCodexHooksFile(opts.dryRun)
      if (out.action) agentResult.actions.push(out.action)
      for (const l of out.lines) console.log(`${agent.name}:${l.replace(/^ {2}hooks:/, ' hooks:')}`)
      const elsewhere = otherWiredCodexLine()
      if (elsewhere) console.log(`${agent.name}: treecontext's hooks are ${elsewhere}`)
      if (out.leftInText && !out.refused) {
        agentResult.refused = `treecontext's hooks are still written in ${codexHooksPath()}, which does not parse now, and will run when it does; repair the file and run uninstall again (Codex CLI's entry is kept draining until then)`
        console.log(`${agent.name}: incomplete — ${agentResult.refused}`)
      }
      // D1854: a line of the developer's that runs treecontext's hook stays, is
      // said, and keeps the uninstall from calling itself complete.
      sayLeft(agent, agentResult, hookCommandsLeft(platform, slug => slug === 'codex'))
      // A take-back the file refused is not a finished uninstall: the hooks
      // remain and still run, so the run says so and exits non-zero, as
      // install does for the same refusal (D53).
      if (out.refused) agentResult.refused = out.refused
      const tomlPath = getConfigPath(agent, platform)
      const tomlResult = tomlPath ? stripCodexTomlHooks(tomlPath, opts.dryRun) : null
      if (tomlResult) {
        agentResult.actions.push(tomlResult)
        console.log(`${agent.name}: hooks removed from [hooks] in ${tomlPath} [${tomlResult.detail ?? ''}]`)
      }
    }

    // A copying client whose copy is gone runs no capture hooks, so its
    // entry converges to no capture (D386) and keeps everything else
    // (D385): doctor reads the hooks-only uninstall as correct straight away.
    // Codex's entry follows what is left in its hooks file (D406).
    if (opts.hooksOnly && configPath && COPYING_CLIENTS.has(agent.slug)) {
      const keep = agent.hooks?.format === 'codex-hooks' && codexKept
      const mode = setEntryCapture(agent, configPath, keep, opts.dryRun)
      if (mode) {
        agentResult.actions.push(mode)
        console.log(`${agent.name}: mcp entry ${keep ? 'kept in capture mode' : 'set to no capture'} in ${configPath}${keep ? ' — treecontext\'s hooks remain and still run once trusted' : ''} [${mode.status}${mode.detail ? ` — ${mode.detail}` : ''}]`)
      }
    }

    // Remove instructions. No two agents share a file since Gemini CLI was
    // retired (D399): `~/.gemini/GEMINI.md` goes with Antigravity CLI's.
    if (agent.instructions && !opts.hooksOnly) {
      const instrPath = getInstructionsPath(agent, platform)
      if (instrPath) {
        const instrResult = removeInstructions(instrPath, opts.dryRun)
        if (instrResult) {
          agentResult.actions.push(instrResult)
          console.log(`${agent.name}: instructions removed from ${instrPath}`)
        }
      }
    }

    // Claude Code's and Antigravity CLI's grants (D383, D390): the rules
    // install wrote, by its record, and nothing else; the developer's own
    // rules, and every other key of the file, stay.
    if ((agent.slug === 'claude' || agent.slug === 'agy') && !opts.hooksOnly) {
      for (const file of Object.keys(writtenApprovals(agent.slug))) {
        const o = removeAllowRules(agent.slug, file, opts.dryRun)
        if (o.removed.length > 0) {
          agentResult.actions.push({ type: 'hook-settings', path: file, status: opts.dryRun ? 'dry-run' : 'updated', detail: `removed ${andList(o.removed)}` })
          console.log(`${agent.name}: tool approvals install wrote (${andList(o.removed)}) removed from ${file}`)
        } else if (o.problem) {
          console.log(`${agent.name}: ${o.problem}`)
        }
      }
    }

    // A file install created for agy and leaves empty goes with it; a file
    // the developer had stays, empty or not (D383).
    if (agent.slug === 'agy' && !opts.hooksOnly) {
      for (const file of [agyMcpConfigPath(), agySettingsPath()]) {
        const gone = removeCreatedIfEmpty(file, opts.dryRun)
        if (gone) {
          agentResult.actions.push(gone)
          console.log(`${agent.name}: ${opts.dryRun ? 'would delete' : 'deleted'} ${file} — install created it, and it is left empty`)
        }
      }
    }

    // Remove reference skill, and what else install's record names for Claude
    // Code in a profile this shell does not name (D1758).
    if (agent.slug === 'claude' && !opts.hooksOnly) {
      // D1440: and the copy an earlier install left in ~/.claude while
      // CLAUDE_CONFIG_DIR moved Claude Code's config.
      const leftover = homeSkillLeftoverPath()
      const takeSkill = (path: string | null): void => {
        if (path === null) return
        const real = samePath(path)
        if (skillsVisited.has(real)) return
        skillsVisited.add(real)
        const skillResult = removeClaudeSkill(opts.dryRun, path)
        if (!skillResult) return
        agentResult.actions.push(skillResult)
        if (skillResult.status === 'skipped') console.log(`${agent.name}: skill kept in ${skillResult.path} — ${skillResult.detail?.replace(/^kept: /, '')}`)
        else {
          const [head, kept] = (skillResult.detail ?? '').split('; the folder stays, since it holds ')
          console.log(`${agent.name}: skill removed from ${skillResult.path}${head?.startsWith('removed without') ? ` (${head.replace(/^removed /, '')})` : ''}`)
          if (kept) {
            const keptList = kept.replace(/, which install did not write$/, '')
            console.log(`${agent.name}: kept ${keptList} beside the skill: not ${keptList.includes(', ') ? 'files' : 'a file'} install wrote, and the folder stays`)
          }
        }
      }
      takeSkill(skillFilePath())
      takeSkill(leftover)
      // The record's places: each real path once, whichever profile reached it.
      // Review u9 N1: the MCP files the agent branch above already took the entry
      // from (a dry run left them in place, so the sweep must not say it twice).
      const visitedFiles = new Set<string>()
      if (configPath) visitedFiles.add(`mcp:${samePath(configPath)}`)
      for (const w of recordedClaude) {
        const path = existsSync(w.shown) ? w.shown : w.real
        if (w.what === 'mcp-entry') {
          if (visitedFiles.has(`mcp:${w.real}`)) continue
          visitedFiles.add(`mcp:${w.real}`)
          const gone = removeJsonMcp(path, 'mcpServers', opts.dryRun)
          if (gone) {
            agentResult.actions.push(gone)
            console.log(`${agent.name}: mcp removed from ${path}${w.profile ? ` (the profile ${w.profile}, from install's record)` : ''}`)
          }
        } else if (w.what === 'whole-file' && basename(w.real) === 'SKILL.md' && basename(dirname(w.real)) === SKILL_REFERENCE_NAME) {
          takeSkill(path)
        }
      }
    }

    if (agentResult.actions.length > 0 || agentResult.refused) results.push(agentResult)
  }

  // The idle-compaction key install wrote (D361): out again only while the
  // file still holds the value install wrote, by install's own record.
  if (!opts.hooksOnly && claudeStays.length === 0 && (fullScope || agents.some(a => a.slug === 'claude'))) {
    for (const r of removeIdleCompactionWritten(opts.dryRun, atomicWrite)) {
      if (r.removed) {
        results.push({ agent: 'Claude Code (idle compaction)', slug: 'claude', actions: [{ type: 'hook-settings', path: r.file, status: opts.dryRun ? 'dry-run' : 'updated', detail: `${IDLE_COMPACTION_KEY} removed` }] })
        console.log(`Claude Code: idle compaction setting that install wrote removed from ${r.file}`)
      }
    }
  }

  // Wrappers of agents the loop above never reached.
  //
  // The selection at the top of a full uninstall keeps only agents whose
  // config path still EXISTS, so a user who deleted ~/.gemini never ran the
  // gemini branch an earlier build had — and removeClaudeHookScripts spares
  // every tc-<agent>-* name on purpose, for the branch that was supposed to
  // take them. The four gemini wrappers therefore survived `treecontext
  // uninstall` permanently, with nothing left on the machine that could ever
  // name them again. (Gemini CLI is retired, D399; its wrappers are still
  // swept here, and by the archived sweep below.)
  // Config-file cleanup stays gated on the config existing; wrapper removal
  // must not be. Idempotent, so an agent the loop DID handle contributes
  // nothing here.
  if (fullScope) {
    // Treecontext's own scripts in ~/.claude/hooks, where Claude Code's own
    // branch above never ran (its config is gone, or install never wired it):
    // an install for another agent alone wrote them, so a full uninstall takes
    // them, sparing the launcher while another agent's entry still names it.
    if (!opts.hooksOnly && !agents.some(a => a.slug === 'claude')) {
      const removing = leaving
      const launcherUsers = AGENTS.filter(a => !removing.has(a.slug) && hasTreecontextEntry(a, platform))
      const copies = copiesRunningClaudeScripts(platform, removing)
      const orphaned = removeClaudeHookScripts(opts.dryRun, false, copies.length > 0, launcherUsers.length > 0, stillNamedAnywhere())
      if (orphaned.some(r => r.status !== 'skipped')) {
        results.push({ agent: 'Claude Code (hook scripts)', slug: 'claude', actions: orphaned })
        console.log(`Claude Code: orphaned hook scripts removed from ${join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME)}`)
      }
      if (launcherUsers.length > 0) {
        console.log(`kept the MCP launcher ${mcpLauncherPath()}: ${launcherUsers.map(a => a.name).join(', ')} still start${launcherUsers.length === 1 ? 's' : ''} treecontext through it`)
      }
    }
    for (const agent of Object.keys(AGENT_HOOK_WRAPPER_STEMS) as AgentHookAgent[]) {
      const swept = removeAgentHookWrappers(agent, opts.dryRun, stillNamedAnywhere())
      if (!swept.some(r => r.status !== 'skipped')) continue
      results.push({ agent: `${agent} (hook wrappers)`, slug: agent, actions: swept })
      console.log(`${agent}: orphaned hook wrappers removed`)
    }
  }

  // The archived-build five left the registry at the 0.1 cold-read, but a
  // 0.0.x install may have written entries into their configs pointing at
  // the launcher THIS uninstall deletes — leaving them behind would
  // strand each agent erroring on a nonexistent path forever
  // (fifth-pass review). Same posture as claudeLegacyMcpPath above: the
  // platform is gone, its debris is still ours to clean.
  // Gemini CLI, retired (D399), is swept the same way, with what else an
  // earlier install wrote for it: the copy of the hooks in the same
  // settings.json, and the `tc-gemini-*` wrappers. The developer's own keys
  // and hooks there stay; `~/.gemini/GEMINI.md` is Antigravity CLI's.
  if (!opts.hooksOnly) {
    for (const legacy of legacyMcpConfigs(platform)) {
      const swept: AgentInstallResult = { agent: `${legacy.slug} (archived)`, slug: legacy.slug, actions: [] }
      const actions = swept.actions
      const removed = existsSync(legacy.path) ? removeJsonMcp(legacy.path, legacy.rootKey, opts.dryRun, legacy.slug === 'gemini') : null
      if (removed) {
        actions.push(removed)
        console.log(`${legacy.slug} (archived): mcp removed from ${legacy.path}`)
      }
      if (legacy.slug === 'gemini') {
        const hooks = removeGeminiHooks(legacy.path, opts.dryRun)
        if (hooks) {
          actions.push(hooks)
          console.log(`${legacy.slug} (archived): hooks removed from ${legacy.path}`)
        }
        // A settings file install's record says it created, now `{}`, goes.
        if (!opts.dryRun && (removed || hooks)) {
          const gone = removeCreatedIfEmpty(legacy.path, false)
          if (gone) {
            actions.push(gone)
            console.log(`${legacy.slug} (archived): deleted ${legacy.path} — install created it, and it is left empty`)
          }
        }
        sayLeft({ name: swept.agent }, swept, hookCommandsLeft(platform, slug => slug === 'gemini'))
        const wrappers = removeAgentHookWrappers('gemini', opts.dryRun, stillNamedAnywhere())
        if (wrappers.length > 0) {
          actions.push(...wrappers)
          if (wrappers.some(r => r.status !== 'skipped')) console.log(`${legacy.slug} (archived): hook wrappers removed`)
        }
        // A full uninstall owns the block an earlier install wrote into
        // `~/.gemini/GEMINI.md` for Gemini CLI as well: with Antigravity CLI
        // not wired (else its own branch above took the block), nothing reads
        // it for treecontext. A run naming other agents leaves the file to agy's;
        // one naming `gemini` sweeps it, where Antigravity CLI is not wired.
        const agy = getAgent('agy')
        const block = agy ? getInstructionsPath(agy, platform) : null
        const namedGemini = (opts.agents ?? []).some(s => s.toLowerCase() === 'gemini')
        if ((fullScope || namedGemini) && block && agy && !agents.some(a => a.slug === 'agy') && !hasTreecontextEntry(agy, platform)) {
          const instr = removeInstructions(block, opts.dryRun)
          if (instr) {
            actions.push(instr)
            console.log(`${legacy.slug} (archived): instructions removed from ${block}`)
          }
        }
      }
      if (actions.length > 0 || swept.refused) results.push(swept)
    }
  }

  if (agents.length === 0 && unknownNamed.length > 0 && opts.agents && unknownNamed.length === opts.agents.length) {
    const refused = `unknown agent: ${unknownNamed.join(', ')}; available: ${AGENTS.map(a => a.slug).join(', ')}`
    console.error(refused)
    results.push({ agent: unknownNamed.join(', '), slug: unknownNamed[0]!, actions: [], refused })
  }

  // D1758: what uninstall took back is out of the record; what it kept stays
  // named by it. A dry run changes nothing.
  if (!opts.dryRun) forgetWritten(w => !entryStillWritten(w))

  const lostNote = lostRecord && lostRecord.length > 0 ? ' install\'s record could not be read, so what it would have named was left: see the warning above.'
    : noRecord.length > 0 ? ' install\'s record is not there, so what it would have named was left: see the warning above.' : ''
  if (results.length === 0) {
    console.log(`Nothing to uninstall.${lostNote}`)
  } else {
    console.log(results.some(r => r.refused)
      ? `\nUninstall incomplete: part of it was refused, see above.${lostNote}${opts.dryRun ? ' (dry-run)' : ''}`
      : lostNote
        ? `\nUninstall incomplete:${lostNote}${opts.dryRun ? ' (dry-run)' : ''}`
        : `\nUninstall complete.${opts.dryRun ? ' (dry-run)' : ''}`)
  }
  return results
}

// ── Doctor ─────────────────────────────────────────────────────────

/**
 * Diagnose the interpreter token of an installed command. Returns a
 * human-readable problem description or null if the command is healthy.
 * Two failure classes: bare names (PATH-dependent, fail for GUI-launched
 * agents) and stale absolute paths (node upgraded/removed since install).
 */
/**
 * The interpreter install pinned into the MCP launcher, or null if it pinned
 * none — read from whichever wrapper dialect is on disk.
 *
 * Both dialects now open the same way — POSIX with `TC_NODE="<verified>"`, the
 * .cmd with `set "TC_NODE=<verified>"` — because both resolve in the same
 * order. Doctor once understood only the POSIX spelling and the whole check
 * was gated off with `process.platform !== 'win32'`, which left Windows in the
 * state the caller's comment describes: a wrapper whose interpreter cannot
 * run this package leaves every capture hook running, storing nothing, and
 * suppressing the error that would say so, while doctor reports the install
 * healthy.
 *
 * The caveat this comment used to carry — that on Windows the pinned
 * interpreter was the FALLBACK, so a bad `node` on PATH would win and escape
 * this check — is gone with the precedence that caused it (see
 * windowsNodeResolveSnippet). What this reads is now what actually runs, on
 * both platforms.
 */
export function launcherInterpreter(body: string): string | null {
  if (body.startsWith('@echo off')) {
    const pinned = /^set "TC_NODE=([^"]+)"/m.exec(body)?.[1] ?? null
    // The snippet's "resolve at runtime" sentinel is a bare `node`, which is
    // not a pin. POSIX spells that state as an empty TC_NODE — handled below.
    return pinned === 'node' ? null : pinned
  }
  // `[^"]*`, not `[^"]+`. With `+` the empty pin an unverified install writes
  // (`TC_NODE=""`) failed to match, and `m` then found the NEXT line-initial
  // assignment — the discovery chain's own `TC_NODE="$(command -v node ||
  // true)"` — handing doctor a shell fragment as though it were a path. Doctor
  // probed it, could not run the package with it, and reported
  //   [err] $(command -v node || true) cannot load the database driver
  // on exactly the machine that verified no interpreter at all, instead of the
  // accurate "no verified interpreter pinned" warning and its --force fix.
  // Matching the empty pin is what makes the first assignment always the
  // answer; an empty capture means the same thing here as the bare-`node`
  // sentinel does above.
  return /^TC_NODE="([^"]*)"/m.exec(body)?.[1] || null
}

/**
 * The cli.js path a wrapper body pins, or null when it names none.
 *
 * Counterpart of launcherInterpreter, parsed the same way so each dialect has
 * exactly one reader. Bodies written before the TC_CLI fallback existed inline
 * the module path in the invocation line instead of pinning it; those are read
 * from that line, because a wrapper this build did not write is exactly the
 * one doctor most needs to grade.
 *
 * A capture that is still a shell/batch variable means the body pinned nothing
 * concrete, which is the same "nothing to check" answer as no match at all.
 */
export function launcherCliPath(body: string): string | null {
  const found = body.startsWith('@echo off')
    ? /^set "TC_CLI=([^"]+)"/m.exec(body)?.[1] ?? /"%TC_NODE%" "([^"]+)"/.exec(body)?.[1]
    : /^TC_CLI="([^"]+)"/m.exec(body)?.[1] ?? /"\$TC_NODE" "([^"]+)"/.exec(body)?.[1]
  if (!found || found.startsWith('$') || found.startsWith('%')) return null
  return found
}

// ── Which build is which ────────────────────────────────────────────

/**
 * Every `treecontext` the shell would find, first match first. POSIX asks
 * the shell itself (`command -v`), so a box without `which` answers the way
 * its shell does; `where` lists every match on Windows (the .cmd shim, the
 * sh shim beside it for Git Bash, the .ps1). Empty when nothing is found —
 * or when the lookup itself fails, which is the same answer.
 */
function commandsOnPath(name: string): string[] {
  const opts = { encoding: 'utf8' as const, stdio: ['ignore', 'pipe', 'ignore'] as ['ignore', 'pipe', 'ignore'], timeout: 5000 }
  try {
    const out = process.platform === 'win32'
      ? execFileSync('where', [name], opts)
      : execFileSync('/bin/sh', ['-c', 'command -v -- "$1"', 'sh', name], opts)
    return out.split(/\r?\n/).map(l => l.trim()).filter(l => l !== '' && isAbsolute(l) && existsSync(l))
  } catch {
    return []
  }
}

/**
 * One spelling for a location on this host: the real path, case-folded where
 * the file system is. Two roots are the same build when their canonical
 * spellings agree — `where` hands back PATH's spelling of a directory and
 * `import.meta.url` the loader's, and on Windows those can differ in case.
 */
function canonicalPath(p: string): string {
  let real = p
  try { real = realpathSync.native(p) } catch {
    try { real = realpathSync(p) } catch { real = resolve(p) }
  }
  return process.platform === 'win32' ? real.toLowerCase() : real
}

function sameLocation(a: string, b: string): boolean {
  return canonicalPath(a) === canonicalPath(b)
}

/**
 * The script a command shim runs, or null when the body pins nothing this
 * reader knows. Two shapes cover every npm global install: a symlink (POSIX,
 * and `npm link`) whose real path is the entry point, and npm's cmd-shim
 * family (the .cmd, the sh shim beside it, the .ps1), which spell the entry
 * point relative to the shim's own directory as `%dp0%\...` or
 * `$basedir/...`. The capture is anchored on a script extension because the
 * .cmd body also spells `%dp0%\node.exe` — its interpreter probe — before
 * the entry point. A target is returned whether or not it still exists; the
 * caller grades a vanished one.
 */
export function shimTarget(shimPath: string, body?: string): string | null {
  try {
    if (lstatSync(shimPath).isSymbolicLink()) {
      try { return realpathSync.native(shimPath) } catch { return resolve(dirname(shimPath), readlinkSync(shimPath)) }
    }
  } catch {
    return null
  }
  let text: string
  try { text = body ?? readFileSync(shimPath, 'utf8') } catch { return null }
  const m = /(?:%dp0%\\|\$basedir\/)([^"\r\n]*?\.(?:[cm]?js|ts))"/.exec(text)
  if (!m) return null
  return resolve(dirname(shimPath), m[1]!.split(/[\\/]/).join(sep))
}

/**
 * What a command shim answers to `--version`, or why it could not. The last
 * resort for a shim this reader cannot follow — Volta's binary, an asdf or
 * pnpm script, a hand-rolled wrapper: running it is what the user would do,
 * and its answer is the one fact about it doctor can still report. Bounded;
 * never through a shell on POSIX. A Windows .cmd can be spawned no other
 * way, so that one goes through cmd.exe.
 */
function shimVersion(shim: string): { version: string } | { error: string } {
  try {
    const r = process.platform === 'win32'
      ? spawnSync(process.env['COMSPEC'] ?? 'cmd.exe', ['/d', '/s', '/c', `"${shim}" --version`],
        { encoding: 'utf8', timeout: 10_000, windowsVerbatimArguments: true })
      : spawnSync(shim, ['--version'], { encoding: 'utf8', timeout: 10_000 })
    if (r.error) return { error: r.error.message }
    const m = /treecontext\s+(\S+)/.exec(`${r.stdout ?? ''}\n${r.stderr ?? ''}`)
    if (m) return { version: m[1]! }
    return { error: r.status === 0 ? 'it printed no version' : `exit ${r.status ?? r.signal ?? '?'}` }
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) }
  }
}

/** What one entry point belongs to: its package root, name and version. */
export interface BuildIdentity { cli: string; root: string; name: string; version: string }

/**
 * The package an entry point belongs to. Both layouts a cli lives in —
 * dist/server/cli.js in an installed package, src/server/cli.ts in a
 * checkout — sit two directories under the package root, the same
 * relation getVersion() relies on for this build. Null when the root has
 * no readable package.json.
 */
export function buildIdentity(cliPath: string): BuildIdentity | null {
  // The entry point itself need not exist: a checkout run through tsx has
  // src/server/cli.ts where this module computes cli.js, and the identity
  // lives in package.json either way. Its DIRECTORY is real in both cases,
  // so the root is canonical (a symlinked checkout compares equal to
  // itself). Callers that care whether the entry point is there ask first.
  let cli = resolve(cliPath)
  try { cli = realpathSync.native(cli) } catch {
    try { cli = join(realpathSync.native(dirname(cli)), basename(cli)) } catch { /* as given */ }
  }
  const root = resolve(dirname(cli), '..', '..')
  try {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { name?: unknown; version?: unknown }
    return {
      cli, root,
      name: typeof pkg.name === 'string' ? pkg.name : '?',
      version: typeof pkg.version === 'string' ? pkg.version : '?',
    }
  } catch {
    return null
  }
}

/**
 * True for the layout npm's GLOBAL install produces — `<prefix>/lib/
 * node_modules/<name>` on POSIX, `<prefix>\node_modules\<name>` under
 * npm's or Node's own prefix on Windows — and false for a checkout or a
 * project-local node_modules, whose "bin directory" would be nonsense.
 */
function isGlobalNpmLayout(root: string): boolean {
  if (basename(dirname(root)) !== 'node_modules') return false
  const above = basename(resolve(root, '..', '..'))
  return process.platform === 'win32' ? ['npm', 'nodejs'].includes(above.toLowerCase()) : above === 'lib'
}

/**
 * Where npm put the command shim for a global layout: `<prefix>/bin` on
 * POSIX, the prefix itself on Windows.
 */
function globalShimDir(root: string): string {
  return process.platform === 'win32'
    ? resolve(root, '..', '..')
    : resolve(root, '..', '..', '..', 'bin')
}

/**
 * How to run THIS build by hand, as a command that exists: its entry point
 * under node, or — a checkout under tsx, where this module computes a
 * cli.js beside its own cli.ts — the .ts twin through tsx. Never a file
 * that is not there.
 */
export function selfCommandFor(thisCli: string): string {
  if (existsSync(thisCli)) return `node "${thisCli}"`
  const twin = thisCli.endsWith('.js') ? `${thisCli.slice(0, -3)}.ts` : thisCli
  return existsSync(twin) ? `npx tsx "${twin}"` : `node "${thisCli}"`
}

/** The row plus the one fact doctor's later fix lines depend on. */
export interface CommandOnPathRow extends DiagnosticResult {
  /** True only when typing `treecontext` runs exactly this build. */
  reachesThisBuild: boolean
}

/**
 * The `Command on PATH` row: which build the shell runs when someone types
 * `treecontext`, against the build printing this report.
 *
 * Every doctor before this one was honest about itself and silent about
 * the other. A tester with a 0.1.0-rc.2 global install built a 2.0.0
 * checkout of the retired tree-era repository, ran `node
 * dist/server/cli.js install` from it, and reported that 2.0.0 "did not
 * install an executable on path": the number read as an ordering, and
 * nothing on screen said the two were different builds. A checkout is
 * never on PATH by construction — a fact worth one line rather than a
 * surprise.
 *
 * `shims` is the shell's answer, first match first (commandsOnPath): the
 * first is the one the shell runs, so it is the one graded, by reading
 * where it leads or, failing that, by asking it. The row never ranks two
 * versions: across lineages the larger number is not the newer build,
 * which is the whole lesson. And a warn is a defect with a way out, never
 * a nag: two copies of one version are reported, not warned about.
 *
 * `npm install -g "<root>"` is the one way out in every warn state: it
 * links a checkout (npm 7+ links a folder rather than copying it) or
 * installs a package, and either way the shim then leads here — measured
 * to replace a dangling shim as well. `npm uninstall -g` does NOT remove
 * an orphaned shim (it reports "up to date"), so it is never offered.
 */
export function commandOnPathRow(shims: string[], thisCli: string): CommandOnPathRow {
  const check = 'Command on PATH'
  const self = buildIdentity(thisCli)
  const selfRoot = self?.root ?? resolve(dirname(thisCli), '..', '..')
  const here = `v${self?.version ?? '?'} at ${selfRoot}`
  const makeThis = `npm install -g "${selfRoot}"`
  const rm = process.platform === 'win32' ? 'del' : 'rm'
  const warn = (detail: string, fix: string): CommandOnPathRow => ({ check, status: 'warn', detail, fix, reachesThisBuild: false })

  if (shims.length === 0) {
    return warn(
      `no \`treecontext\` command on PATH — this report comes from ${here}`,
      isGlobalNpmLayout(selfRoot)
        ? `add ${globalShimDir(selfRoot)} to PATH (npm's global bin directory for this install)`
        : `${makeThis}   (links this checkout as the global command — build it first so dist/server/cli.js exists; until then, run it as ${selfCommandFor(thisCli)} <command>)`,
    )
  }

  const shim = shims[0]!
  const target = shimTarget(shim)
  if (target && !entryPointPresent(target)) {
    return warn(
      `${shim} points at ${target}, which no longer exists — typing \`treecontext\` runs nothing; this report comes from ${here}`,
      `${makeThis}   (replaces the dead command; or delete the shim: ${rm} "${shim}")`,
    )
  }
  const other = target ? buildIdentity(target) : null
  if (!other) {
    // A shim this reader cannot follow — Volta's binary, an asdf or pnpm
    // script, a hand-rolled wrapper. Ask it what it is.
    const probe = shimVersion(shim)
    if ('error' in probe) {
      return warn(
        `${shim} is on PATH but running it failed (${probe.error}) — typing \`treecontext\` fails; this report comes from ${here}`,
        `${makeThis}   (replaces the command; or delete the shim: ${rm} "${shim}")`,
      )
    }
    if (probe.version === self?.version) {
      return {
        check, status: 'ok', reachesThisBuild: false,
        detail: `${shim} reports v${probe.version}, the same version as this build — a shim this reader cannot follow, so whether it is the same copy is not knowable here`,
      }
    }
    return warn(
      `${shim} reports v${probe.version} — this report comes from ${here}. Typing \`treecontext\` gets the v${probe.version} build; anything \`install\` wrote from here points at this one`,
      `${makeThis}   (makes this build the command; make sure npm's global bin directory precedes ${dirname(shim)} on PATH)`,
    )
  }
  if (sameLocation(other.root, selfRoot)) {
    return { check, status: 'ok', reachesThisBuild: true, detail: `${shim} → this build (v${other.version})` }
  }
  if (other.name === self?.name && other.version === self.version) {
    // A checkout beside a global install of the same release — the
    // maintainer's own dogfood layout. Two builds, no defect: reported, not
    // warned about, and the fix lines below still reach THIS one by path.
    return {
      check, status: 'ok', reachesThisBuild: false,
      detail: `${shim} runs a different copy of v${other.version}, at ${other.root} — this report comes from ${selfRoot}; anything \`install\` wrote from here points at this copy`,
    }
  }
  return warn(
    `${shim} runs ${other.name} v${other.version} at ${other.root} — this report comes from ${here}. Typing \`treecontext\` gets the v${other.version} build; anything \`install\` wrote from here points at this one`,
    `${makeThis}   (makes this build the command; make sure npm's global bin directory precedes ${dirname(shim)} on PATH — to audit the other build first: node "${other.cli}" doctor)`,
  )
}

/**
 * Where the launcher's own fallback search lands when its pin is gone, or
 * null when it lands nowhere. Mirrors the generated body exactly rather than
 * probing wide (moduleFallbackExists is the wide probe, for the existence
 * grader): the POSIX loop walks posixModuleGlobs in order, each glob
 * expanding lexicographically, and the LAST match wins; the batch body
 * probes the fixed Windows prefixes in table order and the FIRST that
 * exists wins. This is the build the agent is actually running once a
 * version-manager upgrade has deleted the pinned one.
 */
export function moduleFallbackTarget(body: string): string | null {
  const rel = searchedModuleRel(body)
  if (!rel) return null
  const relParts = rel.split('/')
  const names = searchedPackageDirs(body)
  if (body.startsWith('@echo off')) {
    for (const name of names) {
      for (const prefix of MANAGED_WINDOWS_PREFIXES) {
        const base = process.env[prefix.env]
        if (!base) continue
        const c = join(base, ...prefix.sub, 'node_modules', name, ...relParts)
        if (existsSync(c)) return c
      }
    }
    return null
  }
  const candidates: string[] = []
  for (const name of PACKAGE_DIRS_LAST_WINS.filter(n => names.includes(n))) {
    for (const r of MANAGED_POSIX_ROOTS) candidates.push(join(r, name, ...relParts))
    for (const manager of [...MANAGED_VERSION_MANAGERS].reverse()) {
      const root = join(homedir(), ...manager.dir)
      for (const v of [...managedVersions(root)].sort()) {
        candidates.push(join(root, v, ...manager.inner, 'lib', 'node_modules', name, ...relParts))
      }
    }
  }
  let last: string | null = null
  for (const c of candidates) if (existsSync(c)) last = c
  return last
}

/**
 * The `Wired build` row: which build the agent actually talks to. `install`
 * bakes its own cli.js into the MCP launcher, so a launcher pinned under a
 * different package root than this one means a different build ran
 * `install` last — the agent's server and every hook are that build's,
 * whatever this report says about itself.
 *
 * A pin that is gone is not the end of the question: the wrapper carries a
 * fallback search, and when that search lands somewhere the agent is
 * running THAT — a deleted checkout beside a surviving global install is
 * exactly the case this row exists for, and the first cut went silent on
 * it (adversarial review, finding 1). Only a pin that is gone with nowhere
 * to land is left to hookScriptIssue, which reports the death: null here.
 */
export function wiredBuildRow(launcherBody: string, thisCli: string, selfCommand: string): DiagnosticResult | null {
  const pinned = launcherCliPath(launcherBody)
  if (!pinned) return null
  let entry = pinned
  let via = ''
  if (!entryPointPresent(pinned)) {
    const landed = moduleFallbackTarget(launcherBody)
    if (!landed) return null
    entry = landed
    via = ` — the pinned ${pinned} is gone, and the launcher's own search lands on ${landed}`
  }
  const self = buildIdentity(thisCli)
  const other = buildIdentity(entry)
  if (!self || !other) return null
  if (sameLocation(other.root, self.root)) {
    return { check: 'Wired build', status: 'ok', detail: `the MCP launcher and hooks run this build (v${self.version})${via}` }
  }
  if (other.name === self.name && other.version === self.version) {
    // The same rule as the PATH row: a checkout beside the global install
    // that owns the wiring (the dogfood layout) is two builds, no defect.
    return {
      check: 'Wired build', status: 'ok',
      detail: `the MCP launcher and hooks run a different copy of v${self.version}, at ${other.root} — this report comes from ${self.root}${via}`,
    }
  }
  return {
    check: 'Wired build', status: 'warn',
    detail: `the MCP launcher runs ${other.name} v${other.version} at ${other.root}, not this build (v${self.version} at ${self.root})${via} — that build ran install last, and your agent talks to it`,
    fix: `${selfCommand} install --force   (rewires the launcher and hooks to this build)`,
  }
}

export function interpreterIssue(command: string): string | null {
  const m = withoutExec(command).match(/^\s*(?:"([^"]+)"|(\S+))/)
  const tok = m ? (m[1] ?? m[2] ?? '') : ''
  if (tok === 'node' || tok === 'treecontext') {
    return `bare '${tok}' command (PATH-dependent — fails for GUI-launched agents)`
  }
  if (tok === 'npx') return null
  if (isAbsolute(tok) && !existsSync(tok)) {
    return `interpreter missing: ${tok} (node upgraded or removed since install)`
  }
  return null
}

/**
 * Recursively collect every string value that IS an invocation.
 *
 * `bash` and `powershell` are here because Copilot's hook schema spells the
 * invocation with one key per shell instead of a single `command`
 * (buildVscodeHooksConfig). Reading only `command` meant a Copilot config was
 * walked and nothing was found in it: doctor's interpreter grading, its
 * unmanaged-hooks row and the wrapper-ownership filters all looked straight
 * past the only strings that name anything executable.
 */
const COMMAND_KEYS = new Set(['command', 'bash', 'powershell'])

function collectCommandStrings(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const v of value) collectCommandStrings(v, out)
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (COMMAND_KEYS.has(k) && typeof v === 'string') out.push(v)
      else collectCommandStrings(v, out)
    }
  }
  return out
}

/**
 * The hook part of a hook settings file, and nothing else. Gemini CLI kept
 * its hooks in the same settings.json as its MCP registration, so walking the
 * whole file collected the MCP launcher (`…/tc-mcp-serve`) as if it were a
 * hook command, and a tools-only install read as "hooks present". Files
 * that nest hooks under a `hooks` key (Claude, Gemini, Copilot, Cursor) are
 * read there; Codex's hooks.json holds its events at the top level, so it is
 * read whole, minus any MCP registration key.
 */
function hookSubtree(data: Record<string, unknown>): unknown {
  const nested = data['hooks']
  if (nested && typeof nested === 'object') return nested
  const rest: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(data)) {
    if (k !== 'mcpServers' && k !== 'servers' && k !== 'mcp_servers') rest[k] = v
  }
  return rest
}

/** Command strings of a hook settings file's hooks — never its MCP entries. */
function hookCommandStrings(data: Record<string, unknown>): string[] {
  return collectCommandStrings(hookSubtree(data))
}

/** Matches commands that belong to treecontext (vs other tools' hooks). */
const TC_COMMAND_HINT_RE = /(hooks[\\/](gemini|vscode|codex|cursor)[\\/]|tc-|cli\.js|treecontext)/

/** First interpreter problem among treecontext-owned hook commands, or null. */
function hookSettingsInterpreterIssue(settings: Record<string, unknown>): string | null {
  for (const cmd of hookCommandStrings(settings)) {
    if (!TC_COMMAND_HINT_RE.test(cmd)) continue
    const issue = interpreterIssue(cmd)
    if (issue) return issue
  }
  return null
}

/** Absolute `.js` script targets referenced by a hook command string. */
function hookScriptTargets(command: string): string[] {
  const out: string[] = []
  const re = /"([^"]+\.js)"|(\S+\.js)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(command)) !== null) {
    const p = m[1] ?? m[2]
    if (p && isAbsolute(p)) out.push(p)
  }
  return out
}

/** True when `target` lives inside the currently-running install's dist tree. */
function isCurrentInstallTarget(target: string): boolean {
  const root = resolve(dirname(resolveCliPath()), '..')
  return target === root || target.startsWith(root + sep)
}

/**
 * Advisory row for treecontext hooks found in an agent whose hooks `install`
 * does not manage.
 *
 * On every platform outside CAPTURE_PLATFORMS, `install` deliberately writes
 * no hook config — so it also never *rewrites* one left behind by an earlier
 * version or an `--experimental-capture` run. Grading those hooks on the
 * agent's own row produced a warning whose offered fix
 * (`install --force --agent <slug>`) is a no-op by construction: beta-1
 * testers ran it and watched the warning survive. The condition is real —
 * stale entries keep executing whatever build they name — so it gets its own
 * row, with a command that actually clears it.
 */
export function unmanagedHookState(
  agent: AgentDefinition, platform: Platform,
): { present: boolean; row: DiagnosticResult | null } {
  const absent = { present: false, row: null }
  const settingsPath = getHookSettingsPath(agent, platform)
  if (!settingsPath || !existsSync(settingsPath)) return absent

  const data = readJsonSafe(settingsPath)
  // What the uninstall this row names takes out, and nothing else (D1878).
  const ours = hookCommandStrings(data).filter(copyOwnedCommand)
  if (ours.length === 0) return absent

  const foreign: string[] = []
  let missingTarget = false
  for (const cmd of ours) {
    for (const target of hookScriptTargets(cmd)) {
      if (!existsSync(target)) missingTarget = true
      else if (!isCurrentInstallTarget(target)) foreign.push(target)
    }
  }
  const issue = ours.map(interpreterIssue).find(i => i !== null) ?? null

  // Hooks that point at this install and run a resolvable interpreter are
  // working hooks, the state an earlier build's opt-in left. Warning about
  // those would nag a user every time they run doctor. Only a real
  // defect earns the row: a foreign build, a vanished target, or a bad
  // interpreter. Those are the ones `install` will never come back to repair.
  if (foreign.length === 0 && !missingTarget && !issue) {
    return { present: true, row: null }
  }

  const notes = [`${settingsPath} — treecontext hooks present, but install does not manage hooks for ${agent.name} (capture unverified there), so they are never refreshed`]
  if (foreign.length > 0) notes.push(`they run a different treecontext build: ${foreign[0]}`)
  if (missingTarget) notes.push('some hook targets no longer exist')
  if (issue) notes.push(`hook ${issue}`)
  // The adapters these hooks ran left the build with the experimental flag
  // (D406), and install writes none for this client: the remedy that is
  // true today is taking them out.
  notes.push(`no build installs these hooks any more; to remove them: treecontext uninstall --agent ${agent.slug} --hooks-only`)

  return {
    present: true,
    row: {
      check: `${agent.name} hooks (unmanaged)`,
      status: 'warn',
      detail: notes.join('; '),
      fix: `treecontext uninstall --agent ${agent.slug} --hooks-only`,
    },
  }
}

// ── Doctor's row per client: mode, state, remedy (D161, D208) ─────

/**
 * How each documented client other than Claude Code meets the hooks: the
 * README compatibility matrix's Mode cell, verbatim (the binding compares
 * the two exactly), from D153/D154: it copies them
 * into its own configuration, reads the Claude settings file as-is, or has
 * no shell hooks at all. Doctor names this on the client's row, with the
 * state it found and the remedy, so no row is the half-answer D161 removes.
 */
export const CLIENT_HOOK_MODES: Readonly<Record<string, string>> = {
  codex: CODEX_HOOK_MODE,
  vscode: 'reads the Claude settings file when its Claude-hooks setting is on (chat.useClaudeHooks, off by default; read as-is, matcher values ignored; also reads .github/hooks/*.json); with it on, the call-record hook (PreToolUse) runs on every tool call, writes nothing for a tool not treecontext\'s and answers {}, VS Code\'s documented "no decision"',
  cursor: 'reads the Claude settings file by default (as-is, through its Include Third-Party configs setting), and so runs the call-record hook (PreToolUse) where its matcher matches a tool name Cursor gives; it answers {} and decides nothing, and what Cursor makes of that answer is not documented, and this hook has not been tested on Cursor',
  opencode: 'offers no shell hooks, so the tools are its whole surface (the MCP tools; JS/TS plugins are not hooks)',
  agy: 'keeps its own hook configuration, which install leaves alone, so the tools are its whole surface (~/.gemini/config/hooks.json, workspace .agents/hooks.json; no adapter, nothing is captured)',
}

/** A client row's hook clause: the three halves D161 asks for, and its grade. */
export interface ClientHookReport {
  mode: string
  state: string
  remedy: string
  /** The state is wrong and the remedy is the fix. */
  warn: boolean
  fix?: string
  /** treecontext hooks are present in the client's own configuration. */
  hooksPresent: boolean
}

/**
 * Parse a JSON-with-comments file the way VS Code writes its settings:
 * line and block comments and trailing commas are allowed. Strings are
 * respected, so a URL's `//` inside a value is not a comment.
 */
export function parseJsonc(text: string): unknown {
  let out = ''
  let i = 0
  while (i < text.length) {
    const c = text[i]!
    if (c === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      out += text.slice(i, j + 1)
      i = j + 1
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 2
    } else if (c === ',') {
      let j = i + 1
      while (j < text.length && /\s/.test(text[j]!)) j++
      // A comment between the comma and the bracket still makes it trailing.
      const next = firstSignificantChar(text.slice(j))
      if (next !== '}' && next !== ']') out += c
      i++
    } else {
      out += c
      i++
    }
  }
  return JSON.parse(out)
}
/** The first character of `rest` that is neither whitespace nor inside a comment. */
function firstSignificantChar(rest: string): string {
  return rest.replace(/^(?:\s+|\/\/[^\n]*\n?|\/\*[\s\S]*?\*\/)*/, '')[0] ?? ''
}

/** VS Code's user settings.json — beside the mcp.json install writes, in the directory detection looks for. */
export function vscodeUserSettingsPath(platform: Platform): string | null {
  const vscode = getAgent('vscode')
  const dir = (vscode?.detectDirs[platform] ?? vscode?.detectDirs.linux ?? [])[0]
  return dir ? join(dir, 'settings.json') : null
}

/** chat.useClaudeHooks as VS Code's user settings hold it. Off by default. */
export function vscodeClaudeHooksSetting(path: string): 'on' | 'off' | 'unset' | 'unreadable' {
  if (!existsSync(path)) return 'unset'
  let data: unknown
  try {
    data = parseJsonc(readFileSync(path, 'utf8'))
  } catch {
    return 'unreadable'
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'unreadable'
  const v = (data as Record<string, unknown>)['chat.useClaudeHooks']
  if (v === undefined) return 'unset'
  return v === true ? 'on' : 'off'
}

/**
 * Whether the Claude Code hooks block is installed in the Claude settings
 * file, graded against the block install writes today: the same owned view
 * a copy is graded by, so "installed" means this build's block, not any
 * treecontext entry at all.
 */
export function claudeHooksBlockState(platform: Platform, file?: string | null): 'installed' | 'stale' | 'absent' {
  const claude = getAgent('claude')
  const path = file !== undefined ? file : claude ? getHookSettingsPath(claude, platform) : null
  if (!path || !existsSync(path)) return 'absent'
  const view = ownedHookView(settingsData(path)['hooks'])
  if (Object.keys(view).length === 0) return 'absent'
  if (hookViewDifferences(view, ownedHookView(claudeHooksBlock())).length === 0) return 'installed'
  // F11: the fork's start alone missing is the fork row's (D895), never a
  // stale block for the clients that read it and send no `fork` start.
  const block = claudeHooksBlock()
  // D1821: so is the Interrupt event alone missing, where the client found
  // has none: the capture-events row's, or its own.
  if (!(INTERRUPT_EVENT in view)) delete block[INTERRUPT_EVENT]
  if (hookViewDifferences(view, ownedHookView(block)).length === 0) return 'installed'
  block['SessionStart'] = (block['SessionStart'] ?? []).filter((m) => m.matcher !== 'fork')
  return hookViewDifferences(view, ownedHookView(block)).length === 0 ? 'installed' : 'stale'
}

/**
 * D1440: `~/.claude/settings.json` while CLAUDE_CONFIG_DIR has Claude Code
 * read another settings file. Claude Code reads one user settings file, so
 * a block there fires for no session of the relocated profile; `readers`
 * names what may still read the file: a Claude Code profile of its own in
 * `~/.claude` (claudeCodeArtifactsIn: its sessions, its sign-in, a key of the
 * developer's in that settings file), and Cursor and VS Code (`clients`),
 * which read the Claude Code hooks block as it is (D154) from
 * `~/.claude/settings.json`, not known to follow the variable. `hooks`:
 * whether the file holds treecontext's hooks (an install from before D1440
 * left them, or install keeps them there for a reader). Null when the
 * variable moves nothing.
 */
export function claudeHomeSettings(platform: Platform): { path: string; hooks: boolean; readers: string[]; clients: string[] } | null {
  if (!claudeConfigRelocated()) return null
  const path = join(claudeHomeDir(), 'settings.json')
  const hooks = existsSync(path) && Object.keys(ownedHookView(settingsData(path)['hooks'])).length > 0
  const readers = claudeCodeArtifactsIn(claudeHomeDir()).map(a => `Claude Code run without CLAUDE_CONFIG_DIR reads it (${a} is there)`)
  const clients = detectAgents(platform).filter(x => AS_IS_CLIENTS.has(x.slug)).map(a => a.name)
  for (const name of clients) readers.push(`${name} reads it as it is`)
  return { path, hooks, readers, clients }
}

/** claudeHomeSettings where that file holds treecontext's hooks, else null. */
export function claudeHomeHooksLeftover(platform: Platform): { path: string; readers: string[] } | null {
  const home = claudeHomeSettings(platform)
  return home && home.hooks ? { path: home.path, readers: home.readers } : null
}

/**
 * The settings file Cursor and VS Code read the Claude Code block from
 * (D154): `~/.claude/settings.json`, whatever CLAUDE_CONFIG_DIR says, since
 * neither is known to follow the variable (D1440, the fix round's ruling 3).
 * With the variable unset it is the file Claude Code reads.
 */
export function asIsClaudeSettingsPath(platform: Platform): string | null {
  if (claudeConfigRelocated()) return join(claudeHomeDir(), 'settings.json')
  const claude = getAgent('claude')
  return claude ? getHookSettingsPath(claude, platform) : null
}

/** The Claude Code block's state in the file Cursor and VS Code read (asIsClaudeSettingsPath). */
export function asIsHooksBlockState(platform: Platform): 'installed' | 'stale' | 'absent' {
  return claudeHooksBlockState(platform, asIsClaudeSettingsPath(platform))
}

/** Where a copying client's hooks can live, each with the hooks map found there. */
function copiedHookSources(agent: AgentDefinition, platform: Platform): Array<{ where: string; hooks: unknown; unreadable?: boolean }> {
  const out: Array<{ where: string; hooks: unknown; unreadable?: boolean }> = []
  const hooksPath = getHookSettingsPath(agent, platform)
  if (hooksPath && existsSync(hooksPath)) {
    let data: Record<string, unknown> | null = null
    try {
      data = JSON.parse(readFileSync(hooksPath, 'utf8')) as Record<string, unknown>
    } catch {
      out.push({ where: hooksPath, hooks: {}, unreadable: true })
    }
    if (data && typeof data === 'object') {
      out.push({ where: hooksPath, hooks: data['hooks'] })
      if (agent.slug === 'codex') {
        // Earlier builds wrote Codex's entries at the top level of hooks.json.
        const top: Record<string, unknown> = {}
        for (const [k, v] of Object.entries(data)) if (!CODEX_NON_EVENT_KEYS.has(k)) top[k] = v
        out.push({ where: `${hooksPath} (top level)`, hooks: top })
      }
    }
  }
  if (agent.slug === 'codex') {
    // Codex also reads a [hooks] table in config.toml.
    const configPath = getConfigPath(agent, platform)
    if (configPath && existsSync(configPath)) {
      try {
        const toml = parseToml(readFileSync(configPath, 'utf8')) as Record<string, unknown>
        if (toml['hooks'] !== undefined) out.push({ where: `[hooks] in ${configPath}`, hooks: toml['hooks'] })
      } catch { /* the MCP half of the row reports an unparseable config */ }
    }
  }
  return out
}

/**
 * The copying clients whose configuration still runs the Claude Code hook
 * scripts, leaving out `except` (the clients this very run removes).
 * Uninstalling Claude Code alone must not delete scripts these copies run.
 */
export function copiesRunningClaudeScripts(platform: Platform, except: ReadonlySet<string>): AgentDefinition[] {
  // D413: Antigravity CLI's named hook runs the same scripts.
  const agy = AGENTS.filter(a => a.slug === 'agy' && !except.has('agy') && agyHooksPresent())
  return [...AGENTS.filter(a => COPYING_CLIENTS.has(a.slug) && !except.has(a.slug)
    && copiedHookSources(a, platform).some(src => !src.unreadable
      && collectCommandStrings(src.hooks).some(c => runsOwnHookScript(c, CLAUDE_SCRIPT_NAMES)))), ...agy]
}

/**
 * A copying client's copy, graded against the block install would write
 * into it today (expectedHookCopy): present and consistent, present and
 * inconsistent (naming where and on which events), or not copied.
 */
export function copiedHookState(agent: AgentDefinition, platform: Platform): {
  state: 'absent' | 'consistent' | 'inconsistent'
  where: string[]
  problems: string[]
} {
  const expected = ownedHookView(expectedHookCopy())
  const where: string[] = []
  const problems: string[] = []
  for (const src of copiedHookSources(agent, platform)) {
    if (src.unreadable) {
      where.push(src.where)
      problems.push(`${src.where} does not parse`)
      continue
    }
    const view = ownedHookView(src.hooks)
    if (Object.keys(view).length === 0) continue
    where.push(src.where)
    const diff = hookViewDifferences(view, expected)
    if (diff.length > 0) problems.push(`differs on ${diff.join(' / ')}`)
  }
  if (where.length === 0) return { state: 'absent', where, problems }
  if (where.length > 1) {
    problems.push(`copied in more than one place, so the hooks would fire twice`)
  }
  if (problems.length === 0) {
    // A copy that matches but runs scripts that are gone captures nothing.
    const missing = claudeHookScriptPaths(platform).filter(p => !existsSync(p))
    if (missing.length > 0) {
      problems.push(`the hook scripts it runs are missing: ${missing.map(p => basename(p).replace(TC_HOOK_PREFIX, '')).join(' / ')}`)
    }
  }
  return { state: problems.length > 0 ? 'inconsistent' : 'consistent', where, problems }
}

/**
 * The hook clause of a documented client's doctor row — every client but
 * Claude Code, whose own row grades the block itself. Null for an agent the
 * mode table does not know.
 */
export function clientHookReport(agent: AgentDefinition, platform: Platform): ClientHookReport | null {
  const report = clientHookReportBase(agent, platform)
  if (!report || !AS_IS_CLIENTS.has(agent.slug)) return report
  // An as-is client with a copy of our hooks in its OWN configuration, from
  // an earlier build's --experimental-capture: a second route beside the
  // Claude settings file, so hooks would run twice — never "nothing to do"
  // (D226). Uninstalling the client's hooks removes it and leaves the tools.
  if (!unmanagedHookState(agent, platform).present) return report
  const own = getHookSettingsPath(agent, platform)
  const fix = `treecontext uninstall --agent ${agent.slug} --hooks-only`
  return {
    ...report,
    state: `${report.state} — and a copy of the hooks an earlier build wrote in ${own} runs beside it (two hook routes)`,
    remedy: `to remove the second route: ${fix}`,
    warn: true, fix, hooksPresent: true,
  }
}

function clientHookReportBase(agent: AgentDefinition, platform: Platform): ClientHookReport | null {
  const mode = CLIENT_HOOK_MODES[agent.slug]
  if (!mode) return null
  const copyCmd = `treecontext install --agent ${agent.slug}`

  if (COPYING_CLIENTS.has(agent.slug)) {
    const copy = copiedHookState(agent, platform)
    const block = 'the Claude Code block'
    if (copy.state === 'absent') {
      const path = getHookSettingsPath(agent, platform)
      return {
        mode,
        state: `hooks not copied into ${path} (capture unverified — MCP tools only)`,
        remedy: `to copy them: ${copyCmd}`,
        warn: false, hooksPresent: false,
      }
    }
    if (copy.state === 'consistent') {
      return {
        mode,
        state: `hooks copied into ${copy.where.join(' and ')}: present and consistent with ${block} (experimental capture — unverified)`,
        remedy: 'nothing to do',
        warn: false, hooksPresent: true,
      }
    }
    return {
      mode,
      state: `hooks copied into ${copy.where.join(' and ')}: present and inconsistent with ${block} (${copy.problems.join('; ')})`,
      remedy: `to rewrite the copy: ${copyCmd}`,
      warn: true, fix: copyCmd, hooksPresent: true,
    }
  }

  if (agent.slug === 'opencode') {
    return { mode, state: 'no hooks to install — MCP tools only (nothing is captured)', remedy: 'nothing to do', warn: false, hooksPresent: false }
  }

  if (agent.slug === 'agy') {
    // Its hooks are its own (D383): install writes none, and a treecontext
    // hook someone wrote there by hand is named, since no adapter reads
    // what it stages and nothing it captures is verified.
    const path = agyHooksPath()
    let ours: string[] = []
    let unreadable = false
    if (existsSync(path)) {
      try {
        ours = collectCommandStrings(JSON.parse(readFileSync(path, 'utf8'))).filter(c => TC_COMMAND_HINT_RE.test(c))
      } catch { unreadable = true }
    }
    if (ours.length > 0) {
      return {
        mode,
        state: `${ours.length} treecontext hook command${ours.length === 1 ? '' : 's'} in ${path}, which install does not write and no adapter reads (nothing they stage is verified)`,
        remedy: `remove them from ${path}; install writes no Antigravity CLI hooks`,
        warn: true, fix: `remove the treecontext hooks from ${path}`, hooksPresent: false,
      }
    }
    return {
      mode,
      state: `no treecontext hooks in ${path}${unreadable ? ' (it does not parse as JSON)' : ''} — MCP tools only (nothing is captured)`,
      remedy: 'nothing to do', warn: false, hooksPresent: false,
    }
  }

  // Graded from the file these clients read (D1440): ~/.claude/settings.json,
  // named where CLAUDE_CONFIG_DIR has Claude Code read another.
  const block = asIsHooksBlockState(platform)
  const where = claudeConfigRelocated() ? ` in ${asIsClaudeSettingsPath(platform)}` : ''
  const blockText = block === 'installed'
    ? `the Claude Code hooks block is installed${where}`
    : block === 'stale'
      ? `the Claude Code hooks block${where} differs from what this build installs`
      : `the Claude Code hooks block is not installed${where}`
  const installClaude = 'treecontext install --agent claude'

  if (agent.slug === 'cursor') {
    if (block === 'installed') {
      return { mode, state: `${blockText} — Cursor reads it (capture unverified)`, remedy: 'nothing to do', warn: false, hooksPresent: false }
    }
    return {
      mode,
      state: block === 'stale' ? `${blockText} — Cursor reads the stale block` : `${blockText} — Cursor has nothing to read (MCP tools only)`,
      remedy: `to ${block === 'stale' ? 'rewrite' : 'install'} it: ${installClaude}`,
      warn: block === 'stale', ...(block === 'stale' ? { fix: installClaude } : {}), hooksPresent: false,
    }
  }

  // VS Code: the block, behind chat.useClaudeHooks.
  const settingsPath = vscodeUserSettingsPath(platform)
  const setting = settingsPath ? vscodeClaudeHooksSetting(settingsPath) : 'unset'
  const settingText = setting === 'on'
    ? `chat.useClaudeHooks is on in ${settingsPath}`
    : setting === 'off'
      ? `chat.useClaudeHooks is off in ${settingsPath}`
      : setting === 'unset'
        ? `chat.useClaudeHooks is off (not set in ${settingsPath} — VS Code's default)`
        : `chat.useClaudeHooks could not be read (${settingsPath} does not parse)`
  const turnOn = "turn chat.useClaudeHooks on in VS Code's settings"
  if (block === 'installed') {
    if (setting === 'on') {
      return { mode, state: `${settingText} and ${blockText} — VS Code runs it (capture unverified)`, remedy: 'nothing to do', warn: false, hooksPresent: false }
    }
    return {
      mode,
      state: `${settingText} and ${blockText}`,
      remedy: setting === 'unreadable'
        ? `fix ${settingsPath} so it parses and then ${turnOn}`
        : `to have VS Code run the Claude Code hooks: ${turnOn} (capture there stays unverified)`,
      warn: false, hooksPresent: false,
    }
  }
  return {
    mode,
    state: `${settingText} and ${blockText}`,
    remedy: `to ${block === 'stale' ? 'rewrite' : 'install'} the block: ${installClaude}${setting === 'on' ? '' : ` and then ${turnOn}`}`,
    warn: block === 'stale' && setting === 'on',
    ...(block === 'stale' && setting === 'on' ? { fix: installClaude } : {}),
    hooksPresent: false,
  }
}

// ── The ccr join, reported link by link ────────────────────────────

/** Format an elapsed millisecond duration in doctor's compact units. */
function formatAgeMs(ms: number): string {
  if (ms < 90_000) return `${Math.max(0, Math.round(ms / 1000))}s`
  if (ms < 90 * 60_000) return `${Math.round(ms / 60_000)}m`
  if (ms < 48 * 3_600_000) return `${Math.round(ms / 3_600_000)}h`
  return `${Math.round(ms / 86_400_000)}d`
}

/** How long ago a file was last written, in the pane's own vocabulary. */
function ageOf(path: string): string {
  try {
    return `${formatAgeMs(Date.now() - statSync(path).mtimeMs)} ago`
  } catch {
    return 'unknown'
  }
}

/**
 * ccr's version, or null when it is not installed. Best-effort by
 * construction: a doctor row is not worth hanging a terminal over, so the
 * probe is bounded and every failure reads as "not found" rather than
 * throwing into the report.
 */
function probeCcrVersion(): string | null {
  if (!isCommandAvailable('ccr')) return null
  const read = (file: string, args: string[]): string | null => {
    try {
      return execFileSync(file, args, {
        encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'],
      })
    } catch {
      return null
    }
  }
  // On Windows `ccr` is a .cmd shim, and execFile cannot run one without a
  // shell — so the direct call always failed there and every Windows
  // report said "version unknown", on the platform the testers are on.
  // The command is a literal, so the cmd.exe hop carries no user input.
  const out = read('ccr', ['--version'])
    ?? (process.platform === 'win32'
      ? read(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', 'ccr --version'])
      : null)
  if (out === null) return 'version unknown'
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(out)
  return m ? m[0] : 'version unknown'
}

/** Numeric semver compare, enough for a floor check. Unknown sorts high. */
function compareVersions(a: string, b: string): number {
  if (!/^\d/.test(a)) return 1
  const pa = a.split('.').map((n) => Number.parseInt(n, 10) || 0)
  const pb = b.split('.').map((n) => Number.parseInt(n, 10) || 0)
  for (let i = 0; i < 3; i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

/**
 * One row for the config file itself. Each arm is a state ccr renders
 * identically — as nothing at all — which is exactly why they are worth
 * separating here.
 */
function describeCcrConfig(state: CcrConfigState, path: string): DiagnosticResult {
  const wire = 'treecontext ccr wire'
  switch (state.kind) {
    case 'missing':
      return { check: 'ccr config', status: 'warn', detail: `${path} does not exist — ccr has no panes to draw`, fix: wire }
    case 'empty':
      return { check: 'ccr config', status: 'warn', detail: `${path} is empty`, fix: wire }
    case 'not-a-file':
      return {
        check: 'ccr config', status: 'warn',
        detail: `${path} is ${state.what} — ccr expects a JSON file there`,
        fix: 'move it aside yourself, or point CCR_CONFIG at a file',
      }
    case 'too-large':
      return {
        check: 'ccr config', status: 'warn',
        detail: `${path} is ${Math.round(state.bytes / 1024)}KB — past the window ccr reads, so it draws no panes from it`,
        fix: 'trim the file, or point CCR_CONFIG at a smaller one',
      }
    case 'bom':
      return {
        check: 'ccr config', status: 'warn',
        detail: `${path} starts with a UTF-8 byte-order mark — ccr's JSON.parse rejects it and renders "no panes configured"`,
        fix: `${wire} (rewrites it as BOM-free UTF-8, keeping your other panes)`,
      }
    case 'utf16':
      return {
        check: 'ccr config', status: 'warn',
        detail: `${path} is UTF-16 (what PowerShell's \`>\` writes) — ccr reads it as UTF-8 and finds no panes`,
        fix: `${wire} (rewrites it as UTF-8, keeping your other panes)`,
      }
    case 'unparseable':
      return {
        check: 'ccr config', status: 'warn',
        detail: `${path} is not valid JSON (${state.error}) — ccr renders that as "no panes configured", silently`,
        fix: `${wire} --force (moves it aside to .bak and writes a fresh one)`,
      }
    case 'not-object':
      return { check: 'ccr config', status: 'warn', detail: `${path} holds JSON that is not an object`, fix: `${wire} --force` }
    case 'no-panes':
      return { check: 'ccr config', status: 'warn', detail: `${path} parses but has no "panes" array`, fix: wire }
    case 'ok': {
      const bare = state.entries.filter((e) => e.shape === 'bare-string').length
      const unusable = state.entries.filter((e) => e.shape === 'unusable').length
      const notes: string[] = []
      if (bare > 0) notes.push(`${bare} bare-string entr${bare === 1 ? 'y' : 'ies'} ccr skips`)
      if (unusable > 0) notes.push(`${unusable} entr${unusable === 1 ? 'y' : 'ies'} of an unusable shape`)
      return {
        check: 'ccr config', status: notes.length > 0 ? 'warn' : 'ok',
        detail: `${path}: ${state.entries.length} pane entr${state.entries.length === 1 ? 'y' : 'ies'}${notes.length > 0 ? ` (${notes.join(', ')})` : ''}`,
        ...(notes.length > 0 ? { fix: wire } : {}),
      }
    }
  }
}

/** The processes around a locked store (D175). Only the holder of a WRITE
 *  lock on the database file is the cause; a running `treecontext serve`
 *  or any other reader keeps the file open too. Whether the two can be
 *  told apart depends on the platform, and the row doctor renders must
 *  never claim more than the platform said. Every list excludes this
 *  process. */
export interface StoreLockProcesses {
  /** pids known to hold the write lock (Linux, through /proc/locks, is the platform that can say). */
  holders: number[]
  /** Every other pid with the file open, with a short command label where the platform gives one. */
  openers: Array<{ pid: number; command?: string }>
  /** True when holder can be told from bystander: Linux with /proc/locks readable, or a lock lsof actually reported. */
  canTellHolder: boolean
}

let storeLockProbeOverride: ((dbPath: string) => StoreLockProcesses) | null = null

/** Seam for tests: replace the platform probe (null restores it). */
export function setStoreLockProbeForTests(fn: ((dbPath: string) => StoreLockProcesses) | null): void {
  storeLockProbeOverride = fn
}

/** Restart Manager (rstrtmgr.dll) asks Windows which processes hold a
 *  file open — the one API that answers without native code of our own.
 *  It cannot say which of them owns a byte-range lock. The path arrives
 *  in an environment variable so no quoting reaches the script. */
const WINDOWS_OPENERS_SCRIPT = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class TreecontextRm {
  [StructLayout(LayoutKind.Sequential)]
  struct RM_UNIQUE_PROCESS { public int dwProcessId; public System.Runtime.InteropServices.ComTypes.FILETIME ProcessStartTime; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct RM_PROCESS_INFO {
    public RM_UNIQUE_PROCESS Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 256)] public string strAppName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 64)] public string strServiceShortName;
    public int ApplicationType;
    public uint AppStatus;
    public uint TSSessionId;
    [MarshalAs(UnmanagedType.Bool)] public bool bRestartable;
  }
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  static extern int RmStartSession(out uint handle, int flags, StringBuilder key);
  [DllImport("rstrtmgr.dll")]
  static extern int RmEndSession(uint handle);
  [DllImport("rstrtmgr.dll", CharSet = CharSet.Unicode)]
  static extern int RmRegisterResources(uint handle, uint nFiles, string[] files, uint nApps, IntPtr apps, uint nServices, string[] services);
  [DllImport("rstrtmgr.dll")]
  static extern int RmGetList(uint handle, out uint needed, ref uint count, [In, Out] RM_PROCESS_INFO[] info, ref uint reasons);
  public static string[] List(string path) {
    uint handle;
    var lines = new List<string>();
    if (RmStartSession(out handle, 0, new StringBuilder(64)) != 0) return lines.ToArray();
    try {
      if (RmRegisterResources(handle, 1, new string[] { path }, 0, IntPtr.Zero, 0, null) != 0) return lines.ToArray();
      uint needed = 0, count = 0, reasons = 0;
      int rc = RmGetList(handle, out needed, ref count, null, ref reasons);
      if (rc != 234 || needed == 0) return lines.ToArray();
      var info = new RM_PROCESS_INFO[needed];
      count = needed;
      if (RmGetList(handle, out needed, ref count, info, ref reasons) != 0) return lines.ToArray();
      for (int i = 0; i < count; i++) lines.Add(info[i].Process.dwProcessId + "\\t" + info[i].strAppName);
      return lines.ToArray();
    } finally { RmEndSession(handle); }
  }
}
'@
[TreecontextRm]::List($env:TREECONTEXT_LOCKED_STORE) | ForEach-Object { [Console]::Out.WriteLine($_) }
`

/** lsof's `-F pcfl` fields as the store's openers: a process counts only
 *  through an open file descriptor (a numeric `f` field). A process that
 *  has the file only memory-mapped (`txt`, `mem`) holds no fcntl lock and
 *  cannot be the cause, so it is no opener: on macOS a process keeps a
 *  store it once opened mapped after closing it, and doctor's
 *  stop-every-opener fix named such a process (it killed the test runner's
 *  own worker, CI 2026-11-03). Off Linux, a write-lock field (`l` with
 *  W/w) on a descriptor names a holder. */
export function parseLsofOpeners(stdout: string, platform: NodeJS.Platform): { openers: Map<number, string | undefined>; holders: Set<number> } {
  const commands = new Map<number, string | undefined>()
  const withFd = new Set<number>()
  const holders = new Set<number>()
  let pid = 0
  let fdOpen = false
  for (const field of stdout.split('\n')) {
    const tag = field[0]
    const value = field.slice(1)
    if (tag === 'p') { pid = Number(value) || 0; fdOpen = false; if (pid && !commands.has(pid)) commands.set(pid, undefined) }
    else if (tag === 'c' && pid) commands.set(pid, value || undefined)
    else if (tag === 'f' && pid) { fdOpen = /^\d+$/.test(value); if (fdOpen) withFd.add(pid) }
    else if (tag === 'l' && pid && fdOpen && /[wW]/.test(value) && platform !== 'linux') holders.add(pid)
  }
  const openers = new Map<number, string | undefined>()
  for (const [p, command] of commands) if (withFd.has(p)) openers.set(p, command)
  return { openers, holders }
}

/** Probe who has a locked store open, as honestly as this platform can.
 *  Linux reads /proc/locks by the file's inode for the holder; lsof
 *  (`-F pcl`) lists openers with their command, and on Darwin its lock
 *  field — which does not report fcntl locks, so in practice never names
 *  a holder there. Windows asks the Restart Manager from PowerShell.
 *  Nothing named is better than a wrong name: any failure leaves a list
 *  empty. */
export function probeStoreLock(dbPath: string): StoreLockProcesses {
  if (storeLockProbeOverride) return storeLockProbeOverride(dbPath)
  const holders = new Set<number>()
  const openers = new Map<number, string | undefined>()
  let canTellHolder = false
  if (process.platform === 'win32') {
    try {
      // -EncodedCommand (base64 UTF-16LE): the C# carries double quotes,
      // and Windows argv quoting of a multi-line -Command is fragile.
      const encoded = Buffer.from(WINDOWS_OPENERS_SCRIPT, 'utf16le').toString('base64')
      const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
        encoding: 'utf8', timeout: 8000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, TREECONTEXT_LOCKED_STORE: dbPath },
      })
      if (r.status === 0) {
        for (const line of (r.stdout ?? '').split(/\r?\n/)) {
          const m = /^(\d+)\t(.*)$/.exec(line)
          if (m && Number(m[1]) > 0) openers.set(Number(m[1]), m[2]!.trim() || undefined)
        }
      }
    } catch { /* nothing named is better than a wrong name */ }
  } else {
    try {
      if (process.platform === 'linux' && existsSync('/proc/locks')) {
        const ino = statSync(dbPath).ino
        const locks = readFileSync('/proc/locks', 'utf8')
        canTellHolder = true
        for (const line of locks.split('\n')) {
          // "1: POSIX  ADVISORY  WRITE 12345 08:02:1234567 0 EOF"
          const m = /^\d+:\s+(?:->\s+)?\S+\s+\S+\s+(READ|WRITE)\s+(\d+)\s+[0-9a-f]+:[0-9a-f]+:(\d+)\s/i.exec(line)
          if (m && m[1]!.toUpperCase() === 'WRITE' && Number(m[3]) === ino) holders.add(Number(m[2]))
        }
      }
    } catch { canTellHolder = false; holders.clear() }
    try {
      const r = spawnSync('lsof', ['-F', 'pcfl', '--', dbPath], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] })
      const parsed = parseLsofOpeners(r.stdout ?? '', process.platform)
      for (const [pid, command] of parsed.openers) openers.set(pid, command)
      for (const pid of parsed.holders) { holders.add(pid); canTellHolder = true }
    } catch { /* nothing named is better than a wrong name */ }
  }
  holders.delete(process.pid)
  openers.delete(process.pid)
  return {
    holders: [...holders],
    openers: [...openers].filter(([pid]) => !holders.has(pid)).map(([pid, command]) => (command ? { pid, command } : { pid })),
    canTellHolder: canTellHolder || holders.size > 0,
  }
}

function platformName(platform: NodeJS.Platform): string {
  switch (platform) {
    case 'linux': return 'Linux'
    case 'darwin': return 'macOS'
    case 'win32': return 'Windows'
    default: return platform
  }
}

/** The doctor row for a locked store (D175): the piece that is down and
 *  the one command that clears it. Where the platform names the holder,
 *  the fix kills that one and the other openers are left be. Where it
 *  cannot (Darwin's lsof does not see fcntl locks; Windows has no
 *  lock-holder API), nobody is called "not the cause": the one command
 *  stops every process with the store open, which is what clears it. */
export function storeLockRow(label: string, dbPath: string, found: StoreLockProcesses, platform: NodeJS.Platform = process.platform): DiagnosticResult {
  const down = `${label} is locked by another process`
  const wait = ' — reads and captures wait on it until it lets go'
  const windows = platform === 'win32'
  const pids = found.openers.map((o) => o.pid)
  if (found.holders.length > 0 || (found.canTellHolder && !windows)) {
    return {
      check: 'Store lock', status: 'error',
      detail: `${down}${found.holders.length > 0 ? ` (pid ${found.holders.join(', ')})` : ''}${wait}`
        + (pids.length > 0 ? `; also open, and not the cause: pid ${pids.join(', ')} (a running server or reader — leave it be)` : ''),
      fix: found.holders.length > 0
        ? (windows ? `taskkill /F ${found.holders.map((p) => `/PID ${p}`).join(' ')}` : `kill ${found.holders.join(' ')}`)
        : `lsof "${dbPath}"   # the process holding a write lock (W) is the cause; stop that one`,
    }
  }
  if (pids.length > 0) {
    const named = found.openers.map((o) => `pid ${o.pid}${o.command ? ` (${o.command})` : ''}`).join(', ')
    // The fix is the bare command: a trailing `# note` is fine in sh, but
    // on Windows neither cmd's `& rem` nor PowerShell's `#` survives the
    // other shell, so the note lives here in the detail instead.
    return {
      check: 'Store lock', status: 'error',
      detail: `${down}${wait}; ${platformName(platform)} cannot say which of the processes holding it open owns the lock: ${named}`
        + ' — the fix stops every one of them, and a running server reopens the store on the next session',
      fix: windows ? `taskkill /F ${pids.map((p) => `/PID ${p}`).join(' ')}` : `kill ${pids.join(' ')}`,
    }
  }
  return {
    check: 'Store lock', status: 'error',
    detail: `${down}${wait}; no process was found holding it open at the moment doctor looked`,
    fix: windows
      ? 'Run treecontext doctor again; if the lock persists, close the other Claude Code and editor windows that use this project'
      : `Run treecontext doctor again; if the lock persists, lsof "${dbPath}" lists every process with the store open`,
  }
}

/** The command that wires treecontext into every detected agent. */
export const INSTALL_COMMAND = 'treecontext install'

/** Doctor's first line after its header on a machine where nothing is
 *  wired yet (D276). */
export const NOT_SET_UP_HEADLINE = `treecontext is not set up for any agent yet — run: ${INSTALL_COMMAND}`

/** A documented client's doctor row that shows nothing of treecontext
 *  wired: no MCP entry, and no hooks of ours (installed, partial, present
 *  or copied by a copying client) and no skill on disk. */
function unwiredAgentRow(detail: string): boolean {
  return detail.includes('MCP not configured')
    && !/hooks (installed|incomplete|present|copied into)|two hook routes|hook scripts:|skill (installed|outdated)|config parse error/.test(detail)
}

export async function doctor(): Promise<DiagnosticResult[]> {
  const results: DiagnosticResult[] = []
  const platform = process.platform as Platform

  // One layout scan per run: the wrapper-body grading below asks the same
  // nvm/fnm question of every script it reads, and the answer cannot change
  // meaningfully inside one report. Clearing it here (rather than never) keeps
  // a second doctor run in the same process honest about the disk.
  resetManagedLayoutScan()

  console.log(`treecontext doctor v${getVersion()}\n`)
  console.log(`Platform: ${process.platform}/${process.arch}`)

  // Node version — held to the one floor the manifest declares (D278); the
  // row names the floor so the two cannot drift.
  const nodeVer = process.version
  const floor = nodeFloor()
  if (meetsNodeFloor(process.versions.node, floor)) {
    results.push({ check: 'Node.js', status: 'ok', detail: `${nodeVer} (floor >=${floor})` })
  } else {
    results.push({
      check: 'Node.js', status: 'error',
      detail: `${nodeVer} is below the floor this package declares (>=${floor})`,
      fix: `Install Node.js ${floor} or newer`,
    })
  }

  // Which build is which: the command the shell runs versus the one printing
  // this. Before the launcher rows, because their fix command depends on it —
  // `treecontext install --force` only reaches this build when PATH does.
  const thisCli = resolveCliPath()
  const pathRow = commandOnPathRow(commandsOnPath('treecontext'), thisCli)
  results.push(pathRow)
  // `treecontext install --force` reaches this build only when typing
  // `treecontext` runs exactly this build — a same-version copy elsewhere
  // does not qualify, or the fix would rewire the agent to that copy.
  const selfCommand = pathRow.reachesThisBuild ? 'treecontext' : selfCommandFor(thisCli)

  // SQLite — the one the running Node carries, read by opening a database
  // (D278): the version from the process, FTS5 from the compile options.
  // Never a table of versions: a distro Node built against a system SQLite
  // carries whatever that system has.
  try {
    const { openRaw, hasFts5, sqliteVersion } = await import('../persistence/node-sqlite.js')
    const testDb = openRaw(':memory:')
    let fts5 = false
    try {
      testDb.exec('SELECT 1')
      fts5 = hasFts5(testDb)
    } finally {
      testDb.close()
    }
    if (fts5) {
      results.push({ check: 'SQLite', status: 'ok', detail: `${sqliteVersion()} built into this Node, FTS5 compiled in` })
    } else {
      results.push({
        check: 'SQLite', status: 'error',
        detail: `${sqliteVersion()} built into this Node lacks FTS5 (a Node built against a system SQLite)`,
        fix: 'Install Node.js from nodejs.org or a version manager; its bundled SQLite has FTS5',
      })
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    results.push({
      check: 'SQLite', status: 'error',
      detail: `node:sqlite could not open a database: ${msg.slice(0, 100)}`,
      fix: `Install Node.js ${floor} or newer`,
    })
  }

  // Hook interpreter — the SQLite check above used the node running doctor,
  // which is not necessarily the node the wrappers pick. When they differ and
  // the wrappers' choice cannot run this package, every capture hook dies on
  // require and swallows the error (`2>/dev/null; exit 0`): hooks look like
  // they are running and nothing is ever stored. Probe what they actually run.
  const launcher = mcpLauncherPath()
  if (existsSync(launcher)) {
    const launcherBody = readFileSync(launcher, 'utf8')
    const wired = wiredBuildRow(launcherBody, thisCli, selfCommand)
    if (wired) results.push(wired)
    const wrapperNode = launcherInterpreter(launcherBody)
    if (!wrapperNode) {
      results.push({
        check: 'Hook interpreter', status: 'warn',
        detail: 'wrappers resolve node at runtime with no verified interpreter pinned',
        fix: 'treecontext install --force',
      })
    } else if (wrapperNode === process.execPath) {
      results.push({ check: 'Hook interpreter', status: 'ok', detail: `${wrapperNode} (same as this process)` })
    } else if (nodeRunsPackage(wrapperNode)) {
      results.push({ check: 'Hook interpreter', status: 'ok', detail: `${wrapperNode} — runs this package` })
    } else {
      results.push({
        check: 'Hook interpreter', status: 'error',
        detail: `${wrapperNode} cannot run this package (below the Node floor, or no node:sqlite with FTS5) — hooks run but capture nothing (their errors are suppressed)`,
        fix: 'treecontext install --force',
      })
    }
  }

  // Store directory
  const storesDir = join(homedir(), '.treecontext', 'stores')
  if (existsSync(storesDir)) {
    // Existence alone is not health: an unreadable stores dir made every
    // downstream section degrade to its empty case, so doctor printed a
    // green 'no stores yet' for a machine full of stores it could not
    // enumerate (third-pass review). The dedicated row names the real
    // problem; the sections below then stay silent rather than claim.
    try {
      readdirSync(storesDir)
      results.push({ check: 'Store directory', status: 'ok', detail: storesDir })
    } catch (e) {
      results.push({
        check: 'Store directory', status: 'error',
        detail: `${storesDir} exists but cannot be read: ${e instanceof Error ? e.message : String(e)}`,
        fix: `check ownership and permissions on ${storesDir}`,
      })
    }
  } else {
    // Not a failure and not fixable — the directory is created on first use.
    // Reporting it as a warning made it the one row carrying no fix command,
    // which is the charter's "every failing check is accompanied by the
    // command that fixes it" broken on a technicality: it was never a
    // failing check.
    results.push({ check: 'Store directory', status: 'ok', detail: 'not created yet (created on first use)' })
  }

  // The project this directory's store binding and config file follow
  // (D255), and every `.git` resolution passed over because it is no
  // repository (D419): an empty directory or a file git cannot read is never
  // a project root, and a developer whose journal is not where they expected
  // reads why here. Read-only: the root is resolved, never bound.
  {
    const { projectRootReport } = await import('./bindings.js')
    const { root, repository, passedOver, priorBindings, boundStore } = projectRootReport(process.cwd())
    const kind = repository ? 'a repository\'s root' : 'no repository: keyed by this directory itself'
    const ignoredClause = passedOver.map((p) => `; ${p} ignored because it is no repository`).join('')
    // A binding an earlier build made for the stub's directory: its store is
    // left as it was, never moved or merged here; the merge is the
    // developer's command to run (D419).
    const priorClause = priorBindings.map((b) => `; an earlier treecontext bound this project to ${b.dir}, taking its .git for a root, `
      + `in store "${b.store}", which is left as it was; to bring its entries into this project's store run `
      + `treecontext stores merge ${b.store} ${boundStore ?? '<this project\'s store, named once the server has started here>'}`).join('')
    results.push({
      check: 'Project root', status: 'ok',
      detail: `the store binding and config file follow ${root} (${kind})${ignoredClause}${priorClause}`,
    })
  }

  // Store schema — the check whose absence made a dead server look healthy.
  //
  // Every row above validates an *installation artifact* (a config file, a
  // registration, an interpreter). None of them opens a store, so a v0.0.10
  // doctor reported all-clear on a machine whose MCP server was refusing to
  // start on every launch: the bound store sat below the schema head and the
  // failure lived in data the installer never looked at. Health of the
  // install is not health of the thing the install runs on.
  //
  // Read-only and version-only on purpose: doctor diagnoses, it does not
  // migrate, and opening read-only cannot create -wal/-shm files or take a
  // lock away from a running server.
  await (async () => {
    if (!existsSync(storesDir)) return
    // Unreadable: the Store-directory row above already carries the
    // error — a green 'no stores yet' here would contradict it.
    try {
      readdirSync(storesDir)
    } catch {
      return
    }
    // The walk is listStoreDirs — same enumeration as stores list, the
    // sweep, and the backup section below; this section then narrows to
    // directories that actually hold a database.
    const { listStoreDirs } = await import('../tools/stores.js')
    const storeDirs = listStoreDirs(storesDir)
      .filter(({ path }) => existsSync(join(path, 'treecontext.db')))
      .map(({ name }) => name)
    if (storeDirs.length === 0) {
      results.push({ check: 'Store schema', status: 'ok', detail: 'no stores yet (created on first use)' })
      return
    }

    const { maxSupportedVersion, migrations } = await import('../persistence/migrations/index.js')
    const { openRaw, pragmaRows, isBusyError } = await import('../persistence/node-sqlite.js')

    // Name the store this cwd is bound to — the global-vs-project split is
    // invisible otherwise, and a store that is only reached from one
    // directory is exactly the one a user reports as "works in my project".
    //
    // lookupStoreName, never resolveStoreName: the latter writes a binding
    // on a miss, which would make running `doctor` anywhere register that
    // directory. A diagnostic that edits the configuration it reports on is
    // no longer describing the system the user has.
    let boundStore: string | null = null
    try {
      const { lookupStoreName } = await import('./bindings.js')
      boundStore = lookupStoreName(process.cwd())
    } catch { /* binding is advisory here */ }
    // Only claim a binding we can point at on disk — naming a store that is
    // absent from the list above reads as if it were one of them.
    if (boundStore !== null && !storeDirs.includes(boundStore)) boundStore = null

    const behind: string[] = []
    const ahead: string[] = []
    const unreadable: string[] = []
    const locked: Array<{ label: string; path: string }> = []
    const roleHolders: string[] = []
    for (const name of storeDirs) {
      const label = name === boundStore ? `${name} (this directory)` : name
      try {
        // A short busy wait: a store another process holds locked must be
        // named as locked (D175), not leave doctor hanging on it.
        const db = openRaw(join(storesDir, name, 'treecontext.db'), { readOnly: true, timeoutMs: 1000 })
        let raw: Array<{ user_version: number }>
        try {
          raw = pragmaRows(db, 'user_version') as Array<{ user_version: number }>
          // Role holders via the same leaseHolders() the lease client's
          // tests pin (G4 — closes C-review finding 10): read-only, so
          // doctor can never take a role away from a running server. Only
          // a missing table means "pre-arbiter store" — any OTHER failure
          // is itself a diagnostic, not silence: this line exists exactly
          // for the user debugging a refusal.
          try {
            for (const l of leaseHolders(db as unknown as Parameters<typeof leaseHolders>[0])) {
              roleHolders.push(
                `${name}: ${l.role} held by pid ${l.holderPid}@${l.holderHost}${l.live ? '' : ' (expired)'}`,
              )
            }
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e)
            if (!/no such table/i.test(msg)) {
              roleHolders.push(`${name}: leases unreadable (${msg})`)
            }
          }
        } finally {
          // A busy throw above must not leak the read handle for the rest
          // of doctor's run.
          db.close()
        }
        const v = raw[0]?.user_version ?? 0
        if (v > maxSupportedVersion) ahead.push(`${label} at v${v}`)
        else if (v < maxSupportedVersion) {
          const pending = migrations.filter((m) => m.version > v)
          const destructive = pending.filter((m) => m.kind === 'destructive').length
          behind.push(`${label} at v${v}→v${maxSupportedVersion}${destructive > 0 ? `, ${destructive} destructive` : ''}`)
        }
      } catch (e) {
        if (isBusyError(e)) {
          locked.push({ label, path: join(storesDir, name, 'treecontext.db') })
        } else {
          unreadable.push(`${label} (${e instanceof Error ? e.message : String(e)})`)
        }
      }
    }

    for (const l of locked) {
      // D175: name the piece that is down and the one command that clears
      // it, claiming no more about the holder than the platform can say.
      results.push(storeLockRow(l.label, l.path, probeStoreLock(l.path)))
    }

    if (ahead.length > 0) {
      results.push({
        check: 'Store schema', status: 'error',
        detail: `${ahead.join('; ')} — newer than this build (max v${maxSupportedVersion})`,
        // D1857: the package this build is, on the tag its betas ship under.
        fix: `Upgrade treecontext: npm install -g ${packageName()}@beta`,
      })
    }
    if (unreadable.length > 0) {
      results.push({
        check: 'Store schema', status: 'error',
        detail: `cannot read ${unreadable.join('; ')}`,
        fix: 'Move the store aside to start clean: mv ~/.treecontext/stores/<name> ~/.treecontext/stores/<name>.bak',
      })
    }
    if (behind.length > 0) {
      results.push({
        check: 'Store schema', status: 'warn',
        detail: `${behind.join('; ')} — migrates on next server start`,
        fix: 'Normally automatic. If the server fails to connect instead, run: treecontext doctor --dump-logs',
      })
    }
    if (roleHolders.length > 0) {
      results.push({
        check: 'Store roles', status: 'ok',
        detail: roleHolders.join('; '),
      })
    }
    if (ahead.length === 0 && unreadable.length === 0 && behind.length === 0 && locked.length === 0) {
      results.push({
        check: 'Store schema', status: 'ok',
        detail: `${storeDirs.length} store${storeDirs.length !== 1 ? 's' : ''} at v${maxSupportedVersion}${boundStore ? ` (this directory: ${boundStore})` : ''}`,
      })
    }

    // Sidecar pane path. Store directories are named by hashed project
    // identity, so a user wiring the pane into a renderer would otherwise
    // have to work out which of forty directories is theirs. Reported, not
    // checked: an absent pane means no server has drained here yet, which
    // is the honest state and not a fault.
    //
    // The fix line is a PASTE-READY config entry, forward slashes on every
    // platform: a Windows path printed with backslashes and pasted into
    // ccr's config.json is invalid JSON (`\U`, `\.` are illegal escapes),
    // and ccr's defensive parse renders a malformed config as "no panes
    // configured" — silently. Both 0.0.16-beta field reports ("the pane
    // never registered", mac + windows) were this wiring seam; Node accepts
    // forward-slash paths on Windows, so the snippet sidesteps the whole
    // class (2026-08-15).
    //
    // The config FILE is named the same way — resolved, never spelled `~`.
    // ccr (src/pane-config.js) reads CCR_CONFIG, else
    // $XDG_CONFIG_HOME/ccr/config.json, else ~/.config/ccr/config.json — on
    // EVERY platform, so on Windows that is %USERPROFILE%\.config, never
    // %APPDATA%. A `~` printed at a PowerShell user names no path they can
    // act on, and a wired pane nobody cycles to looks identical to a broken
    // one, so the line also names the key (2026-08-21).
    if (boundStore !== null) {
      const paneDir = join(storesDir, boundStore)
      const pane = join(paneDir, SIDECAR_JOURNAL_FILE)
      const ccrConfig = ccrConfigPath()
      // ── The join, link by link ──────────────────────────────────
      //
      // Closed-beta reports were unanimous and unhelpful in the same way:
      // "the pane never showed up." Every link between our file and ccr's
      // panel can break silently — ccr renders ANY config problem as "no
      // panes configured" by its own survive-a-typo ruling — so a doctor
      // that only prints our side of the seam confirms the half nobody
      // doubted. These rows walk the rest of it (2026-08-22).
      const ccrState = readCcrConfig(ccrConfig)
      const ccrVersion = probeCcrVersion()
      // Quiet for people who do not use ccr: with no ccr on PATH and no
      // config of its own, there is no join to report on, and a standing
      // warn about an uninstalled optional renderer is just noise.
      const usesCcr = ccrVersion !== null || ccrState.kind !== 'missing'
      // Symlinks on either side (a symlinked home, a store dir reached
      // through a link) would otherwise make a correctly wired pane read
      // as "not wired" — a false alarm in the one row people trust.
      const canonical = (p: string): string => {
        try { return realpathSync.native(p) } catch { return p }
      }
      const wanted = new Set(
        [SIDECAR_JOURNAL_FILE, 'sidecar-threads.json', 'sidecar-trail.json']
          .flatMap((f) => { const abs = join(paneDir, f); return [abs, canonical(abs)] }),
      )
      const isOurs = (resolved: string): boolean => wanted.has(resolved) || wanted.has(canonical(resolved))
      const wiredHere = ccrState.kind === 'ok'
        && ccrState.entries.some((e) => e.shape === 'object' && isOurs(e.resolved))

      results.push({
        check: 'Sidecar pane',
        status: 'ok',
        detail: existsSync(pane)
          ? `${pane} (written ${ageOf(pane)})`
          : `${pane} (written on the first drain)`,
        ...(wiredHere ? {} : { fix: 'show it in ccr: treecontext ccr wire' }),
      })

      // 1. The renderer. Panes need ccr 0.3.0 or newer; below that there
      // is no pane cycle for a correct config to appear in.
      if (!usesCcr) {
        // Nothing further to say, and saying it would be noise.
      } else if (ccrVersion === null) {
        results.push({
          check: 'ccr renderer', status: 'warn',
          detail: `ccr is configured (${ccrConfig}) but not on PATH — nothing is drawing the panes`,
          fix: 'npm i -g claude-code-runrate',
        })
      } else if (compareVersions(ccrVersion, CCR_MIN_VERSION) < 0) {
        results.push({
          check: 'ccr renderer', status: 'warn',
          detail: `ccr ${ccrVersion} — older than ${CCR_MIN_VERSION}, which is where the pane cycle shipped`,
          fix: 'npm i -g claude-code-runrate',
        })
      } else {
        results.push({ check: 'ccr renderer', status: 'ok', detail: `ccr ${ccrVersion} (panes shipped in ${CCR_MIN_VERSION})` })
      }

      // 2. The config file, named as ccr resolves it — and each way it can
      // be present but unreadable, which is the invisible class.
      if (usesCcr) results.push(describeCcrConfig(ccrState, ccrConfig))

      // 3. Whether THIS project's pane is among the entries ccr will read.
      if (!usesCcr) {
        // No renderer, no config: the pane file is written and that is all
        // treecontext can honestly claim.
      } else if (ccrState.kind === 'ok') {
        const listed = ccrState.entries.filter((e) => isOurs(e.resolved))
        const drawable = listed.filter((e) => e.shape === 'object')
        const skipped = listed.filter((e) => e.shape === 'bare-string')
        if (drawable.length > 0) {
          results.push({
            check: 'ccr pane wiring', status: 'ok',
            detail: `this project's pane${drawable.length > 1 ? 's are' : ' is'} listed (${drawable.length} of ${ccrState.entries.length} configured pane(s))`,
          })
        } else if (skipped.length > 0) {
          results.push({
            check: 'ccr pane wiring', status: 'warn',
            detail: `this project's pane is listed as a bare string, which ccr skips without a word`,
            fix: 'treecontext ccr wire',
          })
        } else {
          results.push({
            check: 'ccr pane wiring', status: 'warn',
            detail: `${ccrConfig} lists ${ccrState.entries.length} pane(s), none of them this project's`,
            fix: 'treecontext ccr wire',
          })
        }
      } else {
        results.push({
          check: 'ccr pane wiring', status: 'warn',
          detail: 'this project\'s pane is not wired into ccr',
          fix: 'treecontext ccr wire',
        })
      }

      // 4. The step no config can substitute for. A wired pane is invisible
      // until the view is cycled, and Windows Terminal binds no key at all.
      const hint = cycleHint()
      const instances = ccrInstanceDirs()
      if (usesCcr) results.push({
        check: 'ccr pane viewing', status: 'ok',
        detail: `${hint.host}: ${hint.move}`
          + (instances.length === 0 ? ' — no ccr instance dir under ~/.ccr/instances yet' : ''),
        ...(instances.length === 0 ? { fix: 'start the sidecar first: run `ccr` in your project' } : {}),
      })
    }
  })()

  // Split candidates — one project, two journals (§4, amended 2026-08-20).
  //
  // The identity defect this reports: a directory bound by path before it
  // had a remote, gained one, and bound again — two stores holding one
  // project's journal, with nothing inside either one able to show the
  // other. Phase 1a's succession stops new splits; the ones already on
  // disk are only visible from outside, and doctor is outside.
  //
  // READ-ONLY twice over, and deliberately so. It reads the bindings FILE
  // (readBindingsSnapshot — not resolveStoreName, which left a binding
  // behind for every directory doctor ran from, and not even
  // lookupStoreName, which derives an identity for one directory: a check
  // describing the whole machine has no directory to derive from). It
  // opens each store through describeStore — readonly, mustExist, no
  // migration — the same idiom the schema section above uses, so a store
  // that is missing or unopenable costs a "?" and never a crash.
  // The two files older builds wrote, frozen since this build first read them
  // (D975), and the bindings directory's own mode (D972). An older
  // treecontext still open keeps writing bindings.json and install-state.json,
  // and this build reads neither again once it holds a file or a record of
  // its own: said, file by file, never merged. Read only.
  await (async () => {
    const { frozenBindingsChange, looseBindingsDirMode, bindingsDirPath, healthySideFiles } = await import('./bindings.js')
    const { isCliAddressableStoreName } = await import('../tools/store-name.js')
    // D972's disclosed bound: writers of one project, a damaged binding and a
    // sticky or a derivation all meeting in one instant, can leave the
    // project's first binding in a side-file. Each is named, and how to choose.
    for (const side of healthySideFiles()) {
      if (side.store === side.liveStore) continue
      const live = side.liveStore
      const addressable = isCliAddressableStoreName(side.store) && (live === null || isCliAddressableStoreName(live))
      results.push({
        check: 'Binding kept aside', status: 'warn',
        detail: `${side.file} reads as a healthy binding: project ${side.fingerprint} named ${side.store} there, and its binding now names ${live ?? 'nothing'};`
          + ' writers of this project met a damaged binding in the same instant, and one of their bindings was kept aside rather than lost',
        fix: live === null
          ? `rename ${side.file} to ${join(bindingsDirPath(), `${side.fingerprint}.json`)} to restore it`
          : addressable
            ? `to keep ${side.store}: treecontext stores merge ${live} ${side.store} --repoint --yes, then remove ${side.file}; to keep ${live}: remove ${side.file}`
            : `the CLI cannot address these store names; to keep ${live}, remove ${side.file}`,
      })
    }
    const { frozenInstallStateChange, legacyInstallStatePath } = await import('./install-state.js')
    const loose = looseBindingsDirMode()
    if (loose) {
      results.push({
        check: 'Bindings directory', status: 'warn',
        detail: `${loose.dir} has mode ${loose.mode.toString(8).padStart(4, '0')}: another user can write a binding there and point a project at a store of theirs`,
        fix: `chmod 700 ${loose.dir} (treecontext changes no mode itself)`,
      })
    }
    const bindings = frozenBindingsChange()
    if (bindings && bindings.changed.length > 0) {
      const said = bindings.changed.map((c) => `${c.fingerprint} ${c.store === null ? 'removed' : `now naming ${c.store}`}${c.shadowed ? ' (this build reads its binding file instead)' : ''}`)
      results.push({
        check: 'Older build still writing', status: 'warn',
        detail: `bindings.json has changed since this build first read it as frozen${bindings.since > 0 ? ` (${new Date(bindings.since).toISOString().slice(0, 10)})` : ''}: an older treecontext is still writing here: ${said.join('; ')}. This build does not read those changes where it holds a binding file of its own (${bindingsDirPath()})`,
        fix: 'restart every open session, so every process is this build; nothing is merged for you',
      })
    }
    const record = frozenInstallStateChange()
    if (record && (record.keys.length > 0 || record.present !== record.recorded)) {
      results.push({
        check: 'Older build still writing', status: 'warn',
        detail: `${legacyInstallStatePath()} has changed since this build imported it${record.keys.length > 0 ? ` (${record.keys.join(', ')})` : ''}: an older treecontext is still writing here, and what it records (approvals it wrote, files it created) this build's record does not hold, so uninstall and config tool-approvals do not take it back`,
        fix: 'restart every open session, so every process is this build; nothing is merged for you',
      })
    }
  })()

  await (async () => {
    let projects: import('./split-candidates.js').BoundProjects
    try {
      const { readBindingsSnapshot } = await import('./bindings.js')
      projects = readBindingsSnapshot().projects
    } catch {
      // An unreadable bindings file is the resolver's diagnosis to make,
      // not this check's — and a claim about splits built on nothing read
      // would be worse than silence.
      return
    }
    const bindingCount = Object.keys(projects).length
    // Nothing bound: no claim to make, exhaustive or otherwise.
    if (bindingCount === 0) return

    const { findSplitCandidates, carriedForwardBindings } = await import('./split-candidates.js')
    const { describeStore } = await import('../tools/stores.js')
    const { isCliAddressableStoreName } = await import('../tools/store-name.js')

    // Total nodes, or an honest "?" — an absent store, an unreadable one,
    // and a pre-`nodes` store all degrade the same way. describeStore
    // never migrates and never writes.
    const nodes = (store: string): string => {
      try {
        const desc = describeStore(join(storesDir, store), store)
        return desc.totalNodes === null ? '?' : String(desc.totalNodes)
      } catch {
        return '?'
      }
    }

    const candidates = findSplitCandidates(projects)
    for (const c of candidates) {
      // A pair is only a two-journal split when both sides hold a store
      // ON DISK. A side with no database is a DANGLING BINDING — residue
      // pointing at nothing — and the merge advice below would refuse
      // ("found no source store"), so advising it tells the operator to
      // run a command that cannot run (finding B, 2026-08-22). The
      // filesystem fact is tested directly, the same discrimination the
      // sweep's orphan classification uses — NOT the "?" node count,
      // which also covers unreadable and pre-`nodes` stores that merge
      // can still answer for with its own refusal messages.
      const missing = [c.pathStore, c.gitStore]
        .filter((store) => !existsSync(join(storesDir, store, 'treecontext.db')))
      if (missing.length > 0) {
        results.push({
          check: 'Split candidates', status: 'warn',
          detail: `${c.pathStore} (bound by path) and ${c.gitStore} (bound by git) pair by name, `
            + `but ${missing.join(' and ')} ${missing.length === 1 ? 'holds' : 'hold'} no store on disk — `
            + 'a dangling binding, not two journals; there is nothing to merge',
        })
        continue
      }
      // The fix is `stores merge` (Phase 4, same release). Advise it only
      // for names the parser will accept — the same predicate the backup
      // section's rm advice uses, so the two cannot disagree about which
      // stores are stranded.
      const addressable = isCliAddressableStoreName(c.pathStore)
        && isCliAddressableStoreName(c.gitStore)
      results.push({
        check: 'Split candidates', status: 'warn',
        detail: `${c.pathStore} (${nodes(c.pathStore)} nodes, bound by path) and `
          + `${c.gitStore} (${nodes(c.gitStore)} nodes, bound by git) — one project, two journals; `
          + 'a candidate, not a verdict: this name shape also belongs to projects genuinely named that way',
        fix: addressable
          ? `treecontext stores merge ${c.pathStore} ${c.gitStore}`
          : 'The CLI cannot address these store names — the two journals are at '
            + `${join(storesDir, c.pathStore)} and ${join(storesDir, c.gitStore)}`,
      })
    }

    // The disclosure rides with every claim, in the check's OWN output
    // and not only in the design note (D4, A6, A11, §3.2). Under-reporting
    // is this heuristic's accepted failure mode; a silent list would read
    // as an all-clear it never earned.
    results.push({
      check: 'Split candidates', status: 'ok',
      detail: `${candidates.length} candidate${candidates.length !== 1 ? 's' : ''} `
        + `among ${bindingCount} binding${bindingCount !== 1 ? 's' : ''} — NOT an exhaustive list: `
        + 'a split whose two stores do not share the derived-name shape (an explicit or '
        + 'migrated-sticky binding), a repo rename or org move, a directory renamed before '
        + 'it had a remote, a worktree that was path-bound before worktree identity landed '
        + '(path-sourced on both sides, so the pairing above cannot see it), and worktrees '
        + 'of a bare repo with no remote are all invisible to this check',
    })

    // Adoption audit trail (O3): information, never a warning. Succession
    // working as designed still deserves to be sayable out loud — it is
    // the one binding on the machine the user did not initiate.
    const carried = carriedForwardBindings(projects)
    if (carried.length > 0) {
      results.push({
        check: 'Carried-forward bindings', status: 'ok',
        detail: carried
          .map(c => `${c.store} (adopted ${c.updatedAt > 0 ? new Date(c.updatedAt).toISOString().slice(0, 10) : 'date unrecorded'}`
            + `${c.bindings > 1 ? `, ${c.bindings} identities` : ''})`)
          .join('; ')
          + ' — a predecessor journal this machine carried forward when the project\'s identity'
          + ' changed under it; no byte was copied or moved (§3)',
      })
    }

    // A carried-forward binding a repoint went past (D973): its
    // predecessors all name one other store now, so the repoint that moved
    // them ran while this binding was being carried forward from them. The
    // resolver follows them itself; this names what is left (a resolver
    // killed between its link and that check, or a machine upgraded from a
    // build without it). Read only.
    for (const [key, entry] of Object.entries(projects)) {
      if (entry.source !== 'carried-forward' || !entry.from || entry.from.length === 0) continue
      const now = entry.from.map((p) => projects[p]?.store ?? null)
      if (now.some((st) => st === null || st === entry.store)) continue
      const moved = [...new Set(now as string[])].sort()
      if (moved.length > 1) {
        // Two repoints moved its predecessors to two stores: no one command is the fix.
        results.push({
          check: 'Bindings a repoint went past', status: 'warn',
          detail: `a binding (${key}) carried forward onto ${entry.store} names it still, while the bindings it was carried from now name ${moved.join(' and ')}:`
            + ' two repoints moved them while this one was being made',
          fix: `merge ${entry.store} into the store that holds the project's journal, with --repoint: treecontext stores merge ${entry.store} <one of ${moved.join(', ')}> --repoint --yes`,
        })
        continue
      }
      const target = moved[0]!
      const addressable = isCliAddressableStoreName(entry.store) && isCliAddressableStoreName(target)
      results.push({
        check: 'Bindings a repoint went past', status: 'warn',
        detail: `a binding (${key}) carried forward onto ${entry.store} names it still, while the binding`
          + `${entry.from.length > 1 ? 's' : ''} it was carried from now name${entry.from.length > 1 ? '' : 's'} ${target}:`
          + ' a repoint moved them while this one was being made',
        fix: addressable
          ? `treecontext stores merge ${entry.store} ${target} --repoint --yes (the merge itself is idempotent)`
          : `the CLI cannot address these store names; the binding is ${join((await import('./bindings.js')).bindingsDirPath(), `${key}.json`)}`,
      })
    }
  })()

  // Fingerprint collisions and bound-but-empty stores (§11a checks 2-3).
  //
  // The same class as the split above, one layer down: work merged into
  // the wrong place, and a journal that is not where it looks like it is.
  // Both are silent by construction — a colliding row is dropped on an
  // import with nothing left behind, and an empty store answers every
  // query with "I never wrote that down."
  //
  // Machine-wide over the bindings FILE, exactly as the split check is,
  // and read-only by the same two mechanisms: readBindingsSnapshot for
  // what is written down, and raw node:sqlite handles opened
  // { readOnly, mustExist } for the stores themselves — no
  // migration, no lock taken from a running server, and no page
  // written. (SQLite DOES mint -shm/-wal side files for any reader of
  // a WAL store, read-only included — Phase-2 review S5; the database
  // itself is never touched, which is what the corpus pins.)
  // Anything unopenable degrades to "?" and never to a claim.
  await (async () => {
    let projects: import('./split-candidates.js').BoundProjects
    try {
      const { readBindingsSnapshot } = await import('./bindings.js')
      projects = readBindingsSnapshot().projects
    } catch {
      // Same silence as the split check: a claim about stores built on a
      // bindings file we could not read would be worse than none.
      return
    }
    const { boundStores, fingerprintCollisions, bindingStamp } = await import('./store-audit.js')
    const stores = boundStores(projects)
    if (stores.length === 0) return

    const { openRaw } = await import('../persistence/node-sqlite.js')
    const now = Date.now()

    const colliding: string[] = []
    const unmigrated: string[] = []
    const unreadable: string[] = []
    const empty: string[] = []
    let scanned = 0
    let absent = 0
    for (const bound of stores) {
      const dbPath = join(storesDir, bound.store, 'treecontext.db')
      // A binding naming a store that is not on disk yet is not a
      // finding here. It is the ordinary state of a project bound in a
      // session that never captured anything, and the emptiness check
      // below would report every one of them as an orphan.
      if (!existsSync(dbPath)) {
        absent++
        continue
      }
      let db: DatabaseSync | null = null
      try {
        db = openRaw(dbPath, { readOnly: true, mustExist: true })
        // `nodes` must be a real TABLE before any query runs: a crafted
        // store where it is an infinite recursive VIEW wedges the
        // synchronous query forever — no JS timer can rescue a blocked
        // event loop (Phase-2 review S4, measured). A view is "?".
        const kind = db.prepare("SELECT type FROM sqlite_schema WHERE name = 'nodes'").get() as
          { type: string } | undefined
        if (kind?.type !== 'table') throw new Error('nodes is not a table')
        const counts = fingerprintCollisions(db)
        if (counts.groups > 0) {
          colliding.push(`${bound.store} (${counts.groups} group${counts.groups !== 1 ? 's' : ''}, `
            + `${counts.rows} row${counts.rows !== 1 ? 's' : ''})`)
        }
        // Only ever asked of a store at the digest schema — below it
        // every key is old-form, and calling the norm "unmigrated" would
        // put a permanent finding on every store on the machine.
        if (counts.unmigrated !== null && counts.unmigrated > 0) {
          unmigrated.push(`${bound.store} (${counts.unmigrated} row${counts.unmigrated !== 1 ? 's' : ''})`)
        }
        const nodes = db.prepare('SELECT COUNT(*) AS n FROM nodes').get() as { n: number } | undefined
        if (Number(nodes?.n ?? 0) === 0) {
          empty.push(`${bound.store} (${bindingStamp(bound.updatedAt, now)})`)
        }
        // Counted only after every query on it succeeded — a store that
        // opens and then fails mid-scan is unreadable, not scanned, or
        // the coverage line double-counts it (Phase-2 review S6).
        scanned++
      } catch {
        // Unopenable, pre-`nodes`, pre-`fingerprint` — one degradation
        // for all of them, and it is a "?" rather than silence so the
        // count above is never read as covering a store it could not open.
        unreadable.push(bound.store)
      } finally {
        try { db?.close() } catch { /* nothing was written to lose */ }
      }
    }

    // Bindings naming a store not on disk (D973): the ordinary state of a
    // project bound and never captured, and the state a store removed after
    // a merge leaves, which the next capture would start again empty under
    // the old name. Nothing tells the two apart; the age is worth reading.
    const missing = stores.filter((b) => !existsSync(join(storesDir, b.store, 'treecontext.db')))
    if (missing.length > 0) {
      results.push({
        check: 'Bindings to a store not on disk', status: 'ok',
        detail: missing.map((b) => `${b.store} (${bindingStamp(b.updatedAt, now)})`).join('; ')
          + ' — a project bound and not yet captured looks exactly like one whose store was removed after a'
          + ' merge; a binding left on a removed store starts it again, empty, at the next capture. If it was'
          + ` merged into another store, the binding is one a repoint missed (the bindings are in ${(await import('./bindings.js')).bindingsDirPath()})`,
      })
    }

    const coverage = `${scanned} bound store${scanned !== 1 ? 's' : ''}`
      + (absent > 0 ? `, ${absent} not on disk yet` : '')
      + (unreadable.length > 0 ? `, ${unreadable.length} unreadable (${unreadable.join(', ')}: ?)` : '')

    // INFO, not a warning, and the reason rides in the row: a colliding
    // group is inert where it sits. The key is only consulted by the
    // dedup predicates, and the one that has no window at all
    // (curatedHolder) is reached on the IMPORT and MERGE paths — which is
    // where a colliding row is skipped as a duplicate and lost. Phase 3's
    // digest migration is what retires the class; until it lands this row
    // is a measurement, not a task.
    results.push({
      check: 'Fingerprint collisions', status: 'ok',
      detail: (colliding.length > 0
        ? `${colliding.join('; ')} among ${coverage}`
        : `none among ${coverage}`)
        + ' — one dedup key covering more than one content (§9.2). Nothing is at risk in place:'
        + ' these rows are only dropped on the import and merge paths, where a colliding row is'
        + ' skipped as a duplicate. The Phase 3 digest migration retires the class.',
    })
    if (unmigrated.length > 0) {
      // Never folded into the count above: an undecodable row keeps its
      // pre-digest key by design, and a collision count that included
      // them could not read zero after the migration (§11b finding 10).
      results.push({
        check: 'Fingerprint keys', status: 'ok',
        detail: `${unmigrated.join('; ')} — rows still carrying a pre-digest key, counted apart from`
          + ' the collision groups above: their content could not be decoded to rehash, so the old'
          + ' key is the only one they can have',
      })
    }

    // Bound-but-empty stores. The orphaned-successor shape the name
    // heuristic cannot pair: a project whose identity changed under it
    // binds somewhere new, and the new store stays empty while the
    // journal sits elsewhere under a name nothing relates to this one.
    results.push({
      check: 'Bound-but-empty stores', status: 'ok',
      detail: (empty.length > 0
        ? `${empty.join('; ')} among ${coverage}`
        : `none among ${coverage}`)
        + ' — emptiness alone proves NOTHING: a project that has simply not been captured yet'
        + ' looks exactly like a journal left behind by an identity change. It is the age that'
        + ' is worth reading — a store bound long ago and still empty is the shape worth chasing.',
    })
  })()

  // The one section on workflow runs (D574) for the store THIS directory is
  // bound to: the runs still open, the runs stopped unfinished, the runs
  // with a gap in a lane, and what the journal's check in the field has
  // found (D570, D656). Nothing else for workflows: the events held beside
  // the store have their own row (below, whatever their kind). Read only,
  // as the checks above; absent where the directory is unbound, the store
  // is not on disk, or it holds no workflow run and no finding.
  await (async () => {
    let boundStore: string | null = null
    try {
      const { lookupStoreName } = await import('./bindings.js')
      boundStore = lookupStoreName(process.cwd())
    } catch { /* unbound: the capture debt row says so */ }
    if (boundStore === null) return
    const dbPath = join(storesDir, boundStore, 'treecontext.db')
    if (!existsSync(dbPath)) return
    const { openRaw } = await import('../persistence/node-sqlite.js')
    let db: DatabaseSync | null = null
    try {
      db = openRaw(dbPath, { readOnly: true, mustExist: true })
      const { readWorkflowRuns, workflowRunsRow } = await import('../field-check.js')
      const row = workflowRunsRow(readWorkflowRuns(db as unknown as Parameters<typeof readWorkflowRuns>[0]))
      if (row !== null) results.push({ check: 'Workflow runs', status: row.status, detail: `${boundStore}: ${row.detail}` })
      // D528: the sessions whose kill the journal can never notice.
      const { unwatchedSessions, unwatchedSessionsRow } = await import('../session-ends.js')
      const unwatched = unwatchedSessionsRow(unwatchedSessions(db as never))
      if (unwatched !== null) results.push({ check: 'Session ends', status: unwatched.status, detail: `${boundStore}: ${unwatched.detail}` })
      // D541: the runs whose opener or closer reads "never identified".
      const { neverIdentifiedRunsRow } = await import('../persistence/run-by-names.js')
      const never = neverIdentifiedRunsRow(db as never)
      if (never !== null) results.push({ check: 'Runs never identified', status: never.status, detail: `${boundStore}: ${never.detail}` })
      // D1895: another tool's hook that changes what treecontext's tools answer.
      const { readOtherHooks, otherHooksRow } = await import('../other-hooks.js')
      const others = otherHooksRow(readOtherHooks(db as never, Date.now() / 1000))
      if (others !== null) results.push({ check: 'Other hooks', status: 'warn', detail: `${boundStore}: ${others.detail}`, fix: others.fix })
    } catch {
      // The schema section reports an unreadable store in its own voice.
    } finally {
      try { db?.close() } catch { /* nothing was written to lose */ }
    }
  })()

  // Capture debt for the store THIS directory is bound to (§11a check 4).
  //
  // The sidecar pane already computes these, and that is the problem: the
  // pane is opt-in wiring in another program's config, so a store quietly
  // failing to drain is invisible on every machine that never wired it.
  // doctor is the surface everyone is told to run.
  //
  // Current store, not machine-wide: dead letters and a staging backlog
  // are about the drain that is running HERE, and the whole point of
  // naming this directory's store is that the reader can act on it. Same
  // binding lookup the schema section's sidecar row uses — lookupStoreName
  // and never resolveStoreName, which would register every directory
  // doctor was ever run from.
  await (async () => {
    let boundStore: string | null = null
    try {
      const { lookupStoreName } = await import('./bindings.js')
      boundStore = lookupStoreName(process.cwd())
    } catch { /* unbound is the ordinary state of most directories */ }
    if (boundStore === null) {
      // Say so rather than dropping the row (Phase-2 review, §11a
      // conformance): doctor run from $HOME is the ordinary case, and a
      // silently absent check reads as a passing one.
      results.push({
        check: 'Capture debt', status: 'ok',
        detail: 'this directory is not bound to a store — run doctor from a project directory to grade its drain',
      })
      return
    }
    const dbPath = join(storesDir, boundStore, 'treecontext.db')
    // No store yet is not debt. It is a directory that has not captured
    // anything, and the schema section already says so.
    if (!existsSync(dbPath)) return

    // D505, D532: the briefs in effect and those no longer handed out, named
    // with their age and last hand-out. Silent when the store holds none.
    try {
      const { briefLines } = await import('../brief-policy.js')
      const { openRaw: openBriefRaw } = await import('../persistence/node-sqlite.js')
      const briefDb = openBriefRaw(dbPath, { readOnly: true, mustExist: true })
      try {
        const lines = briefLines(briefDb, null, Date.now() / 1000)
        if (lines.length > 0) {
          const asideBriefs = lines.some((l) => l.startsWith('Brief no longer handed out'))
          results.push({
            check: 'Briefs', status: asideBriefs ? 'warn' : 'ok',
            detail: `${boundStore}: ${lines.join(' ')}`,
            ...(asideBriefs ? { fix: 'Brief a workflow\'s subagents through a named agent type; close the old brief\'s run to take it off this list' } : {}),
          })
        }
      } finally { try { briefDb.close() } catch { /* read only */ } }
    } catch { /* an unreadable store is reported by the schema section */ }

    // Events kept beside the store (read before the store itself, which an
    // older schema may not let the debt read below open): those set aside after their attempts to
    // land failed (each has its "[capture gap]" entry), and those still
    // waiting from an upgrade's window for this version's drain to replay
    // them (hooks/door-wait.ts). Silent when there are none.
    const { setAsideLines, readPendingLines, heldEventOfLine, heldForLaterBuild, DOOR_EVENT_KIND, untrustedHeldPlaces } = await import('../persistence/held-events.js')
    const aside = setAsideLines(dbPath)
    // C-3: a place in the shared temp directory that is not this user's own
    // is never read or replayed; say so.
    const untrusted = untrustedHeldPlaces(dbPath)
    if (untrusted.length > 0) {
      results.push({
        check: 'Held events place', status: 'warn',
        detail: `${boundStore}: ${untrusted.join(' and ')} in the shared temp directory ${untrusted.length === 1 ? 'is' : 'are'} not read: not a plain directory or file owned by this user and closed to group and others, so treecontext does not trust what is in ${untrusted.length === 1 ? 'it' : 'them'}`,
        fix: `Look at who made ${untrusted.length === 1 ? 'it' : 'them'}, remove ${untrusted.length === 1 ? 'it' : 'them'} when it is not yours to keep, or set TMPDIR to a directory of your own`,
      })
    }
    let waiting = 0
    // D564, D588: events that met the store unable to be written wait the
    // same way, told apart by the refusal they met (the line beside a
    // workflow's result that arrived then says "treecontext doctor says why").
    let outage = 0
    let refusal: string | null = null
    // D1865: kept by a later version's hooks, which no server of this one lets in.
    let later: { events: unknown[]; schema: number } = { events: [], schema: 0 }
    try {
      const pending = readPendingLines(dbPath).map((l) => heldEventOfLine(l))
      later = heldForLaterBuild(null, pending)
      for (const e of pending) {
        if (e.kind !== DOOR_EVENT_KIND || later.events.includes(e)) continue
        if (e.door?.outage) { outage++; refusal ??= e.door.outage } else waiting++
      }
    } catch { /* unreadable: not counted */ }
    if (aside.lines > 0 || waiting > 0 || outage > 0 || later.events.length > 0) {
      const parts: string[] = []
      const n = later.events.length
      if (n > 0) {
        parts.push(`${n} event${n !== 1 ? 's' : ''} wait${n !== 1 ? '' : 's'} beside it for a later treecontext than this one (for store schema ${later.schema}; this one writes ${SCHEMA_HEAD}): `
          + `kept by that version's hooks before its server opened the store, and nothing of this version lets ${n !== 1 ? 'them' : 'it'} in`)
      }
      if (aside.lines > 0) {
        parts.push(`${aside.lines} event${aside.lines !== 1 ? 's' : ''} set aside in ${aside.paths.join(' and ')} after repeated attempts to land ${aside.lines !== 1 ? 'them' : 'it'} failed; `
          + `each has a "[capture gap]" entry saying what was not done, and nothing replays ${aside.lines !== 1 ? 'them' : 'it'}`)
      }
      if (waiting > 0) {
        parts.push(`${waiting} event${waiting !== 1 ? 's' : ''} that arrived while the store waited for its upgrade still wait${waiting !== 1 ? '' : 's'} beside it, for this version's drain to replay`)
      }
      if (outage > 0) {
        parts.push(`${outage} event${outage !== 1 ? 's' : ''} that arrived while the store could not be written (${String(refusal).slice(0, 200)}) still wait${outage !== 1 ? '' : 's'} beside it, `
          + `for the drain to write once the store can be written; until then the journal is unavailable to them, and a workflow's result that arrives meanwhile is told so`)
      }
      results.push({
        check: 'Held events', status: aside.lines > 0 || outage > 0 || n > 0 ? 'warn' : 'ok',
        detail: `${boundStore}: ${parts.join('; ')}`,
        ...(n > 0 ? { fix: `Install the later version again (npm install -g treecontext-mcp@beta), run treecontext install --force, and start a session: its server lets ${n !== 1 ? 'them' : 'it'} in` } : aside.lines > 0
          ? { fix: `Read the "[capture gap]" entries in ${dbPath}; each set-aside line keeps the event whole, as the client sent it, for a reader` }
          : {}),
      })
    }

    const { captureDebt, humanAge, runawayStaging, RUNAWAY_ATTEMPTS_FACTOR } = await import('./store-audit.js')
    const { MAX_INGEST_ATTEMPTS } = await import('../persistence/capture-constants.js')
    const { openRaw } = await import('../persistence/node-sqlite.js')
    let debt: import('./store-audit.js').CaptureDebt
    let runaway: import('./store-audit.js').RunawayStaging | null = null
    let drainHolder: (ReturnType<typeof leaseHolders>[number]) | null = null
    // D265: "far past the ceiling" is more than ten times the retry
    // ceiling (RUNAWAY_ATTEMPTS_FACTOR × MAX_INGEST_ATTEMPTS).
    const runawayThreshold = RUNAWAY_ATTEMPTS_FACTOR * MAX_INGEST_ATTEMPTS
    let db: DatabaseSync | null = null
    try {
      db = openRaw(dbPath, { readOnly: true, mustExist: true })
      debt = captureDebt(db)
      runaway = runawayStaging(db, runawayThreshold)
      if (runaway) {
        // The drain releases its row claims at every tick's end, so the
        // one persisted evidence of who spins is the drain lease's holder.
        try {
          drainHolder = leaseHolders(db as unknown as Parameters<typeof leaseHolders>[0])
            .find((l) => l.role === 'drain') ?? null
        } catch { /* a pre-arbiter store has no leases table */ }
      }
    } catch {
      // The schema section above already reports an unreadable store, in
      // its own voice and with its own fix. Saying it twice reads as two
      // faults.
      return
    } finally {
      try { db?.close() } catch { /* nothing was written to lose */ }
    }

    const staged = debt.unprocessed === 0
      ? 'staging clear'
      : `${debt.unprocessed} event${debt.unprocessed !== 1 ? 's' : ''} still staged`
        + (debt.oldestPendingAt !== null
          ? `, oldest waiting ${humanAge(Date.now() - debt.oldestPendingAt * 1000)}`
          : '')

    const { DRAIN_BACKLOG_WARN } = await import('./sidecar-blob.js')
    const { STAGING_CLAIM_TTL_SECS } = await import('../persistence/capture-constants.js')
    // Depth alone cannot grade a drain (Phase-3 review B1: the warn
    // line equals ONE drain batch, so a healthy mid-tick drain holds
    // 20 staged by construction). Depth past the pane's line AND an
    // oldest row older than the claim TTL is what a live drain cannot
    // produce.
    const stalled = debt.unprocessed > DRAIN_BACKLOG_WARN
      && debt.oldestPendingAt !== null
      && Date.now() / 1000 - debt.oldestPendingAt > STAGING_CLAIM_TTL_SECS
    // A dead drain is the more urgent finding, so the stalled note
    // rides the gap warning rather than being shadowed by it (B3).
    const stalledNote = ' — and a backlog this old with nothing drained usually means'
      + ' nothing is draining this store (an idle machine between sessions can look the'
      + ' same; the age is the tell)'
    if (runaway) {
      // D265: a row retried this far past the ceiling is a drain whose
      // dead-letter insert fails every tick — on the beta.1 night, an
      // rc.7 server beside a store a newer release had migrated retried 5
      // rows every 5 s for 2 h 20 min. The fix names the process to quit
      // (D51: a runnable command, the locked-store row's shape).
      const windows = process.platform === 'win32'
      // The kill is offered only for a process this machine can stop and
      // that is still heartbeating: a live lease held on this host. An
      // expired lease or a foreign host gets the plain command instead.
      const killable = drainHolder !== null && drainHolder.live && drainHolder.holderHost === hostname()
      const who = drainHolder
        ? `the drain is held by pid ${drainHolder.holderPid}@${drainHolder.holderHost}`
          + (drainHolder.holderLabel ? ` (${drainHolder.holderLabel})` : '')
          + (drainHolder.live ? '' : ', its lease expired — the last holder')
        : 'no drain holder is recorded'
      const more = runaway.count > 1 ? ` (${runaway.count} rows are past it)` : ''
      const act = killable
        ? ` Quit and restart the session whose server is pid ${drainHolder!.holderPid} (the fix stops it);`
          + ' `treecontext doctor --dump-logs` first shows what it logged.'
        : ' Quit every running session (Claude Code, VS Code) and start again;'
          + ' the fix shows what the drain logged.'
      results.push({
        check: 'Capture debt', status: 'warn',
        detail: `${boundStore}: staging row ${runaway.id} has been retried ${runaway.attempts} times,`
          + ` more than ten times the retry ceiling of ${MAX_INGEST_ATTEMPTS}${more}, and ${who}`
          + ' — a server whose every attempt fails before it can record the gap; the rows are kept, not lost; '
          + staged
          + (debt.deadLetters > 0 ? `; ${debt.deadLetters} capture gap${debt.deadLetters !== 1 ? 's' : ''} recorded` : '')
          + '.' + act,
        // D51: the fix is a bare runnable command (the locked-store row's shape).
        fix: killable
          ? (windows ? `taskkill /F /PID ${drainHolder!.holderPid}` : `kill ${drainHolder!.holderPid}`)
          : 'treecontext doctor --dump-logs',
      })
    } else if (debt.deadLetters > 0) {
      results.push({
        check: 'Capture debt', status: 'warn',
        detail: `${boundStore}: ${debt.deadLetters} capture gap${debt.deadLetters !== 1 ? 's' : ''}`
          + ` — holes this store admitted in itself (dead letters, malformed snapshots, valve drops); ${staged}`
          + (stalled ? stalledNote : ''),
        // No command clears this: the source event is gone, and nothing
        // re-ingests a dead letter. So the fix line says where to READ
        // them, which is the only action there is — each one is a
        // "[capture gap]" entry naming what was lost and why.
        fix: `Read them from the journal — they are the "[capture gap]" entries in ${dbPath};`
          + ' nothing re-ingests a dead letter, so the count only ever grows',
      })
    } else if (stalled) {
      results.push({
        check: 'Capture debt', status: 'warn',
        detail: `${boundStore}: no capture gaps recorded, but ${staged}${stalledNote}`,
        fix: 'Start (or restart) a capture-enabled server for this project — the drain'
          + ' re-attempts staged events on its next tick; the backlog is not lost, it is waiting',
      })
    } else {
      results.push({
        check: 'Capture debt', status: 'ok',
        detail: `${boundStore}: no capture gaps, ${staged}`,
      })
    }
  })()

  // Migration backups — the copies every migration run leaves beside each
  // store are invisible disk debt until someone looks, and doctor is the
  // single surface that reports them (backup-visibility.feature). Silence
  // when there are none is part of the contract; when there are some, the
  // section ends with the one line naming the command that reclaims them.
  await (async () => {
    if (!existsSync(storesDir)) return
    const {
      listMigrationBackups, listMigrationLeftovers, listOrphanVerdictSidecars,
    } = await import('../persistence/backup-verdict.js')
    // listStoreDirs is THE stores-directory walk — doctor enumerating a
    // different set of directories than the sweep it advises would send
    // users to a command that sees different backups than this report.
    const {
      formatBytes, listStoreDirs, isLiveRollback, verdictLabel,
      SWEEP_COMMAND, isCliAddressableStoreName, rmCommandFor,
    } = await import('../tools/stores.js')
    const found: Array<{ store: string; backup: import('../persistence/backup-verdict.js').MigrationBackup; liveGone: boolean }> = []
    const orphanSidecars: Array<{ store: string; fileName: string }> = []
    const leftovers: Array<{ store: string; leftover: import('../persistence/backup-verdict.js').MigrationLeftover }> = []
    for (const { name, path: dir } of listStoreDirs(storesDir)) {
      // Orphaned sidecars are migration residue like the backups
      // themselves — doctor is the visibility surface, and a leftover
      // the sweep would reclaim must not wait for the user to happen to
      // re-run sweep unprompted.
      for (const fileName of listOrphanVerdictSidecars(dir)) {
        orphanSidecars.push({ store: name, fileName })
      }
      for (const leftover of listMigrationLeftovers(dir)) {
        leftovers.push({ store: name, leftover })
      }
      const backups = listMigrationBackups(dir)
      if (backups.length === 0) continue
      const liveGone = !existsSync(join(dir, 'treecontext.db'))
      for (const backup of backups) found.push({ store: name, backup, liveGone })
    }
    if (found.length === 0 && orphanSidecars.length === 0 && leftovers.length === 0) return

    // detail says what a row IS; every warn row's way out goes in fix —
    // the channel journal-install's universal clause enumerates. Full
    // rationale: backup-visibility.feature preamble.
    let totalBytes = 0
    for (const { store, backup, liveGone } of found) {
      totalBytes += backup.sizeBytes
      const head = `${store}: ${backup.fileName} (from v${backup.sourceVersion}, ${formatBytes(backup.sizeBytes)}`
      if (liveGone && !isLiveRollback(backup)) {
        // The reclaimable orphan (ruling 2026-08-10): verified, live
        // store gone — explicit rm is the sanctioned way out, and doctor
        // is where the user learns the command. But only advise a
        // command the parser will accept: a name rm's guard refuses
        // (spaces, unicode — creatable via unvalidated --store) gets
        // honest by-hand advice, never a string that shell-splits into
        // a sibling store's name.
        results.push({
          check: 'Migration backups', status: 'warn',
          detail: `${head}, verdict: ${verdictLabel(backup)}) — its live store is gone; an orphaned verified backup`,
          fix: isCliAddressableStoreName(store)
            ? rmCommandFor(store)
            : `The CLI cannot address this store name — remove the directory by hand: ${dirname(backup.path)}`,
        })
      } else if (liveGone) {
        // The shell state: a spared live rollback whose store was removed.
        results.push({
          check: 'Migration backups', status: 'warn',
          detail: `${head}, verdict: ${verdictLabel(backup)}) — its live store is gone; a spared live rollback`,
          fix: `Restoring or deleting it is a by-hand decision: ${backup.path}`,
        })
      } else if (!isLiveRollback(backup)) {
        results.push({ check: 'Migration backups', status: 'ok', detail: `${head}, verdict: ${verdictLabel(backup)})` })
      } else if (backup.verdict === 'failed') {
        results.push({
          check: 'Migration backups', status: 'warn',
          detail: `${head}, verdict: failed) — the backup is the intact pre-migration copy`,
          fix: `Restore it by hand: copy ${backup.fileName} over treecontext.db while nothing has the store open — anything written since the migration began is lost that way, so export the live store first and import it back after`,
        })
      } else {
        results.push({
          check: 'Migration backups', status: 'warn',
          detail: `${head}) — no migration verdict`,
          fix: `Removing it is a by-hand decision: ${backup.path}`,
        })
      }
    }
    for (const { store, fileName } of orphanSidecars) {
      results.push({
        check: 'Migration backups', status: 'warn',
        detail: `${store}: ${fileName} — orphaned verdict sidecar (its backup is gone)`,
        // --yes, because the bare sweep is a dry-run: the fix channel
        // promises the command that CLEARS the finding, and rmCommandFor
        // already carries its --yes for the same reason (review of E
        // chunk 3). The ok-status summary row keeps the bare form — it
        // advises, it does not remediate.
        fix: `${SWEEP_COMMAND} --yes`,
      })
    }
    for (const { store, leftover } of leftovers) {
      const age = formatAgeMs(Date.now() - leftover.mtimeMs)
      if (leftover.kind === 'suspect') {
        results.push({
          check: 'Migration backups', status: 'warn',
          detail: `${store}: ${leftover.fileName} (${formatBytes(leftover.sizeBytes)}, ${age} old) — suspect backup remnant quarantined before migration`,
          fix: `Safe to remove by hand after checking you do not need it: ${leftover.path}`,
        })
      } else if (leftover.kind === 'earlier') {
        results.push({
          check: 'Migration backups', status: 'warn',
          detail: `${store}: ${leftover.fileName} (${formatBytes(leftover.sizeBytes)}, ${age} old) — an earlier pre-migration copy, set aside when a later migration took a fresh copy of the store as it was then`,
          fix: `Safe to remove by hand after checking you do not need it (it may hold rows the newer copy lacks): ${leftover.path}`,
        })
      } else {
        results.push({
          check: 'Migration backups', status: 'warn',
          detail: `${store}: ${leftover.fileName} (${formatBytes(leftover.sizeBytes)}, ${age} old) — incomplete pre-migration backup temp file`,
          fix: `Safe to remove by hand (stale temp files older than 1 day are also removed before the next migration backup): ${leftover.path}`,
        })
      }
    }
    if (found.length > 0) {
      results.push({
        check: 'Migration backups', status: 'ok',
        detail: `${found.length} backup${found.length !== 1 ? 's' : ''} occupying ${formatBytes(totalBytes)} — reclaim verified ones: ${SWEEP_COMMAND}`,
      })
    }
  })()

  // Global config
  const globalConfig = join(homedir(), '.treecontext', 'config.toml')
  if (existsSync(globalConfig)) {
    try {
      const data = parseToml(readFileSync(globalConfig, 'utf8')) as Record<string, unknown>
      const server = (data.server ?? {}) as Record<string, unknown>
      const capture = server.capture === true ? 'enabled' : 'disabled'
      results.push({ check: 'Global config', status: 'ok', detail: `capture: ${capture}` })
    } catch {
      results.push({ check: 'Global config', status: 'warn', detail: 'parse error', fix: 'Delete and re-run: treecontext install' })
    }
  } else {
    results.push({ check: 'Global config', status: 'warn', detail: 'not found', fix: 'treecontext install' })
  }

  // CCS (Claude Code Switch) detection
  {
    const ccsDir = join(homedir(), '.ccs')
    if (existsSync(ccsDir)) {
      const targets = getCcsHookTargets()
      const sharedSettings = join(ccsDir, 'shared', 'settings.json')
      const hasShared = existsSync(sharedSettings)
      const instancesDir = join(ccsDir, 'instances')
      const instances = existsSync(instancesDir)
        ? readdirSync(instancesDir).filter(n => {
            try { return lstatSync(join(instancesDir, n)).isDirectory() && n !== '.locks' } catch { return false }
          })
        : []
      const bareCount = targets.filter(t => t !== sharedSettings).length

      // Check if hooks are installed in CCS targets
      const hooksInstalled = targets.every(t => {
        return existsSync(t) && hookEntries(settingsData(t)['hooks']).some(({ entry }) => namesHookScript(entry.command))
      })
      // "Synced" only ever meant "the name appears in the file", which is
      // true of a command the shell cannot run. Grade runnability here too:
      // a CCS user has one of these per instance, so a format that breaks
      // breaks all of them at once and this row is where they would look.
      const deadCcs = targets.flatMap(t => unrunnableHookCommands(t))

      const detail = [
        `${instances.length} instance${instances.length !== 1 ? 's' : ''}`,
        hasShared ? 'shared mode' : 'no shared settings',
        bareCount > 0 ? `${bareCount} bare` : null,
        hooksInstalled ? 'hooks synced' : 'hooks not synced',
        deadCcs.length > 0
          ? `${deadCcs.length} command${deadCcs.length === 1 ? '' : 's'} will not run (${deadCcs[0]!.reason})`
          : null,
      ].filter(Boolean).join(', ')

      const ccsHealthy = hooksInstalled && deadCcs.length === 0
      results.push({
        check: 'CCS',
        status: ccsHealthy ? 'ok' : deadCcs.length > 0 ? 'error' : 'warn',
        detail,
        ...(!ccsHealthy ? { fix: 'treecontext install' } : {}),
      })

      // Per-instance MCP mode check
      for (const name of instances) {
        const instanceConfig = join(instancesDir, name, '.claude.json')
        if (!existsSync(instanceConfig)) continue
        try {
          const data = readJsonSafe(instanceConfig)
          const servers = (data.mcpServers ?? {}) as Record<string, unknown>
          if (!servers.treecontext) continue
          const entry = servers.treecontext as Record<string, unknown>
          // A stranded interpreter (node upgraded/removed since install) is
          // the failure that silently kills the MCP server — surface it as an
          // error before the mode check. Mirrors the per-agent loop below.
          const cmd = typeof entry.command === 'string' ? entry.command : null
          const interp = cmd ? interpreterIssue(cmd) : null
          if (interp) {
            results.push({
              check: `CCS instance ${name}`,
              status: 'error',
              detail: `mcp ${interp}`,
              fix: 'treecontext install',
            })
            continue
          }
          const args = (entry.args ?? []) as string[]
          const hasCapture = args.includes('--capture')
          const mode = hasCapture ? 'capture' : 'standard (no auto-capture)'
          const ok = hasCapture
          results.push({
            check: `CCS instance ${name}`,
            status: ok ? 'ok' : 'warn',
            detail: `mode: ${mode}`,
            ...(!ok ? { fix: 'treecontext install --force' } : {}),
          })
        } catch { /* skip unparseable */ }
      }
    }
  }

  // Per-agent checks
  const detected = detectAgents(platform)
  // Each documented client's row, kept for the headline (D276).
  const agentRows: DiagnosticResult[] = []
  let agentsCapture = 0
  let agentsModeWrong = 0
  // The clients whose server serves in capture mode while no hook of theirs runs (D1855).
  const agentsUnhooked: Array<{ name: string; fix: string }> = []
  // Codex's own directory, where CODEX_HOME names one (codex-home.ts): the
  // directory every Codex row reads, or one Codex itself refuses to start
  // with, which no agent row would show (nothing of Codex's is found there).
  {
    const ch = codexHome()
    if (!ch.ok) results.push({ check: 'Codex CLI directory', status: 'warn', detail: ch.why, fix: 'point CODEX_HOME at a directory that exists, or unset it, then run treecontext install --agent codex' })
    else if (ch.fromEnv) results.push({ check: 'Codex CLI directory', status: 'ok', detail: codexHomeNote() ?? ch.dir })
  }
  // The fix each mode-disagreeing row names, for the indexer row (one cause, one command).
  const modeFixes: string[] = []
  // The Codex on PATH, read once if a Codex row needs it.
  let codexVersion: { version: string | null } | undefined
  // The Claude Code on PATH, read once for the rows that need its version.
  let claudeRead: Promise<string | null> | undefined
  const claudeVersionOnce = (): Promise<string | null> => (claudeRead ??= readClaudeVersion())
  let agentsTotal = 0
  /** The install command an approvals clause names as its remedy, per row: the row's fix must name the same one. */
  const approvalRemedies = new Map<DiagnosticResult, string>()

  for (const agent of detected) {
    const configPath = getConfigPath(agent, platform)
    if (!configPath) continue
    agentsTotal++

    const parts: string[] = []
    let mcpArgs: string[] | null = null
    let mcpCmd: string | null = null
    let interpreterProblem = false
    /** The treecontext entry as the client's file holds it, for the approvals clause. */
    let entryObject: Record<string, unknown> | null = null

    if (existsSync(configPath)) {
      try {
        let hasEntry = false
        if (agent.configFormat === 'toml-codex') {
          const data = parseToml(readFileSync(configPath, 'utf8')) as Record<string, unknown>
          const servers = (data.mcp_servers ?? {}) as Record<string, unknown>
          hasEntry = !!servers.treecontext
          if (hasEntry) {
            const entry = servers.treecontext as Record<string, unknown>
            if (typeof entry === 'object' && !Array.isArray(entry)) entryObject = entry
            mcpArgs = (entry.args ?? []) as string[]
            mcpCmd = typeof entry.command === 'string' ? entry.command : null
          }
        } else {
          const data = readJsonSafe(configPath)
          const key = configRootKey(agent)
          const servers = (data[key] ?? {}) as Record<string, unknown>
          hasEntry = !!servers.treecontext
          if (hasEntry) {
            const entry = servers.treecontext as Record<string, unknown>
            if (typeof entry === 'object' && !Array.isArray(entry)) entryObject = entry
            if (agent.configFormat === 'json-opencode') {
              mcpArgs = (entry.command ?? []) as string[]
              mcpCmd = typeof mcpArgs[0] === 'string' ? mcpArgs[0] : null
            } else {
              mcpArgs = (entry.args ?? []) as string[]
              mcpCmd = typeof entry.command === 'string' ? entry.command : null
            }
          }
        }
        parts.push(hasEntry ? 'MCP configured' : 'MCP not configured')
      } catch {
        parts.push('config parse error')
      }
    } else {
      parts.push('MCP not configured')
    }

    if (mcpCmd) {
      const issue = interpreterIssue(mcpCmd)
      if (issue) {
        parts.push(`mcp ${issue}`)
        interpreterProblem = true
      }
    }

    // Every documented client but Claude Code gets the three halves on its
    // row: the mode, the state found, the remedy (D161, D208).
    const client = CAPTURE_PLATFORMS.has(agent.slug) ? null
      : agent.slug === 'codex'
        // D407: Codex's own account of which hooks it trusts, read from its
        // app server; never computed here.
        // Asked from the project doctor runs in: the report is on this
        // project, whose own settings Codex reads (codexHookReport).
        ? await codexHookReport(process.cwd(), { version: () => readCodexVersion(), trust: (cwd) => readCodexHooksTrust(cwd), config: (cwd) => readCodexConfig(cwd) })
        // D414: agy's named hook, read from agy's own files and its version.
        : agent.slug === 'agy' ? agyHookReport(await readAgyVersion())
        : clientHookReport(agent, platform)

    // Mode detection from MCP args. On a client other than Claude Code this
    // is the SERVER's mode: the client itself captures nothing unless its
    // own hooks run, and the row must not read as if it did.
    // The mode is read against the hooks doctor finds (D386), the same
    // predicate install writes the entry from: capture wherever a capture
    // hooks block runs for the client, without capture everywhere else,
    // which is the honest entry, not a problem. Any disagreement warns: a
    // capture-mode server for a client nothing captures (the promise D29
    // forbids), and hooks that run beside a server that will not drain them
    // (a copy installed by hand, VS Code's setting turned on after install).
    // A plain install converges the flag.
    const captureExpected = captureHooksInstalled(agent, platform)
    let hasModeProblem = false
    if (mcpArgs) {
      const hasCapture = serveCaptures(mcpArgs, globalConfigCapture())
      const hasDebug = mcpArgs.includes('--debug')
      const hasNoDebug = mcpArgs.includes('--no-debug')
      const label = client ? 'server mode' : 'mode'
      const thisClient = client
        ? ` (this client: ${captureExpected ? (agent.slug === 'codex' || agent.slug === 'agy' ? 'its own hooks' : 'reads the Claude Code hooks block') : 'tools only'})`
        : ''
      hasModeProblem = hasCapture !== captureExpected
      // A Codex hooks file that does not parse is the client row's to name,
      // with its one remedy (fixing the file by hand): the entry's mode beside
      // it is no second finding (an uninstall keeps it draining, an install
      // keeps it tools-only, until the file parses again).
      if (agent.slug === 'codex' && readCodexHooksFile().state !== 'ok' && readCodexHooksFile().state !== 'absent') hasModeProblem = false
      const note = !hasModeProblem ? ''
        : agent.slug === 'codex'
          // D386, D406: the hooks in Codex's hooks file and the entry's
          // mode, one fact; either way round, install converges the entry.
          ? hasCapture
            ? ` — but no hook of treecontext's is in ${codexHooksPath()}, so this server has nothing to drain`
            : ` — but treecontext's hooks are in ${codexHooksPath()} and run once Codex trusts and loads them, and this server does not drain what they stage`
          : hasCapture
          ? ' — but no capture hooks run for this client'
          : " — but this client's hooks run, and this server does not drain what they stage"
      if (hasCapture) {
        parts.push(`${label}: capture${thisClient}${note}`)
      } else {
        parts.push(`${label}: standard (no auto-capture)${thisClient}${note}`)
      }
      if (hasCapture) agentsCapture++
      if (hasModeProblem) agentsModeWrong++
      if (hasNoDebug) {
        parts.push('debug: off')
      } else if (hasDebug) {
        parts.push('debug: on')
      } else {
        parts.push('debug: on (default)')
      }
    }

    // Hook health belongs on the agent's own row only where `install` actually
    // manages hooks. Everywhere else the row's fix would be `install --force`,
    // which by design writes nothing there — so those get their own advisory
    // row (unmanagedHookRow) carrying a command that works.
    let unmanagedRow: DiagnosticResult | null = null
    let unmanagedHooksPresent = false
    // D1855: no hook wired, which install puts right; and a settings shape
    // install refuses, which only the developer can.
    let unhooked = false
    let hooksNeedInstall = false
    let handFix: string | null = null
    const hooksUnmanaged = agent.hooks != null && !CAPTURE_PLATFORMS.has(agent.slug)
    // The client clause (computed above) is appended last, after the MCP
    // and instruction parts, so it reads as one unit.
    if (agent.hooks && hooksUnmanaged && COPYING_CLIENTS.has(agent.slug)) {
      // A copying client's own configuration is graded by the copy state
      // (clientHookReport): install writes the copy behind the experimental
      // flag and rewrites a drifted one with the same command, so a separate
      // "install does not manage them" row would contradict the remedy.
      unmanagedHooksPresent = client?.hooksPresent ?? false
    } else if (agent.hooks && hooksUnmanaged) {
      const state = unmanagedHookState(agent, platform)
      unmanagedRow = state.row
      unmanagedHooksPresent = state.present
      // An as-is client's own copy is graded on the client clause (D226).
      if (state.present && !AS_IS_CLIENTS.has(agent.slug)) {
        parts.push('hooks present (experimental capture — install does not manage them)')
      }
    } else if (agent.hooks) {
      if (agent.hooks.format === 'claude-settings') {
        // Same names install writes, .cmd and all — see claudeHookScriptPaths.
        const requiredScripts = claudeHookScriptPaths(platform)
        const missing = requiredScripts.filter(p => !existsSync(p))
        // D1855: the scripts in place capture nothing until a settings file
        // Claude Code reads runs them.
        const notWired = claudeHooksNotWired(platform)
        const userSettings = getHookSettingsPath(agent, platform)
        const odd = userSettings ? hooksShapeProblem(settingsData(userSettings)['hooks']) : null
        unhooked = notWired !== null || missing.length === requiredScripts.length
        if (notWired !== null && missing.length < requiredScripts.length) {
          parts.push(notWired)
          hooksNeedInstall = true
        }
        if (odd !== null && userSettings) {
          parts.push(`${userSettings}: ${odd}, so install writes nothing there`)
          handFix = `correct "hooks" in ${userSettings} by hand, then run treecontext install --agent ${agent.slug}`
        }
        if (missing.length === 0) {
          if (notWired === null) parts.push('hooks installed')
        } else if (missing.length === requiredScripts.length) {
          parts.push('hooks missing')
        } else {
          parts.push(`hooks incomplete (missing: ${missing.map(p => basename(p).replace(TC_HOOK_PREFIX, '')).join(', ')})`)
        }
        // Grade each script BODY per its dialect (hookScriptIssue): the
        // POSIX bare-`node` legacy AND the Windows classes — the
        // pre-0.0.15 pinned-only .cmd was invisible here while capture
        // died silently behind 2>nul (0.1 charter pull-in, 2026-08-12).
        for (const p of requiredScripts) {
          if (!existsSync(p)) continue
          const issue = hookScriptIssue(readFileSync(p, 'utf8'))
          if (issue) {
            parts.push(`hook scripts: ${issue}`)
            interpreterProblem = true
            break // one loud reason beats five copies of it
          }
        }
        // The scripts being present says nothing about whether the commands
        // that invoke them run. Grade those too, or a settings file whose
        // every hook is dead still reports "hooks installed".
        const settingsPath = getHookSettingsPath(agent, platform)
        if (settingsPath && existsSync(settingsPath)) {
          // D171/D187: session-start must run on clear and resume too, or a
          // /clear gets no packet and a resumed session no capture sign.
          // Installs from before 0.1.0-beta.1 wired it on startup and
          // compact only; re-running install rewrites the matchers.
          const unwired = claudeSessionStartUnwired(settingsData(settingsPath))
          if (unwired.length > 0 && notWired === null) {
            results.push({
              check: `${agent.name}: re-orientation hooks`, status: 'warn',
              detail: `session-start is not wired on ${unwired.join(' and ')} — a /clear gets no re-orientation packet and the session no capture sign`,
              fix: 'treecontext install',
            })
          }
        }
        if (settingsPath && existsSync(settingsPath) && claudeForkStartUnwired(settingsData(settingsPath))) {
          // D871 as D895: an install from before 0.1.0-beta.5 never hears a
          // fork's start; a branch's carried work is still followed from the
          // first event that links it (D888).
          results.push({
            check: `${agent.name}: fork start`, status: 'warn',
            detail: `the session start for a fork is not wired, so the journal does not capture ${FORK_START_UNWIRED_LOST}`,
            fix: 'treecontext install',
          })
        }
        if (settingsPath && existsSync(settingsPath)) {
          // D402: an installation wired by a build from before a capture
          // event was added (PostToolUseFailure and PostToolBatch, D400 and
          // D401) keeps the events it had and never hears the new one, so
          // the calls only that event carries are never journaled.
          const missing = claudeCaptureEventsUnwired(settingsData(settingsPath), await claudeVersionOnce())
          if (missing.length > 0) {
            results.push({
              check: `${agent.name}: capture events`, status: 'warn',
              detail: `not wired: ${claudeUnwiredEventsDetail(missing)}`,
              fix: `treecontext install --force --agent ${agent.slug}`,
            })
          }
        }
        if (settingsPath && existsSync(settingsPath)) {
          // D1240 (the attack on its design, break 3): the call record's
          // entry is present but its matcher, hand-edited or narrowed, no
          // longer covers a search, which every other row passes.
          const cover = claudeCallRecordCoverage(settingsData(settingsPath))
          if (cover !== null && !cover.coversQuery) {
            results.push({
              check: `${agent.name}: call record`, status: 'warn',
              detail: `the PreToolUse entry that records who makes each treecontext call has the matcher ${cover.matchers.map((m) => JSON.stringify(m ?? '')).join(', ')}, which does not match ${CALL_RECORD_PROBE_TOOL}, so ${CLAUDE_EVENT_MISSED['PreToolUse']}`,
              fix: `treecontext install --force --agent ${agent.slug}`,
            })
          }
        }
        if (settingsPath && existsSync(settingsPath)) {
          // D404: a block an earlier build wrote names no client in its
          // commands, so its hooks state nothing about how a call ended and
          // a call Claude Code said succeeded is classed by its text.
          const unnamed = claudeHookCommandsNamingNoClient(settingsData(settingsPath))
          if (unnamed.length > 0) {
            results.push({
              check: `${agent.name}: exit classes`, status: 'warn',
              detail: `${unnamed.length} hook command${unnamed.length === 1 ? '' : 's'} written by an earlier build name${unnamed.length === 1 ? 's' : ''} no client, so a call ${agent.name} says succeeded is classed by its output's text (a status call whose reply says "error" is filed as an error); install rewrites the commands to name ${agent.name}`,
              fix: `treecontext install --force --agent ${agent.slug}`,
            })
          }
        }
        if (settingsPath && existsSync(settingsPath)) {
          // D251: a hook command without `exec` leaves /bin/sh between
          // claude and the hook, so the pid-keyed session joins miss —
          // capture still runs, identity falls back to the echo.
          const noExec = claudeHookCommandsWithoutExec(settingsData(settingsPath))
          if (noExec.length > 0) {
            results.push({
              check: `${agent.name}: session identity`, status: 'warn',
              detail: `degraded session identity — ${noExec.length} hook command${noExec.length === 1 ? '' : 's'} run${noExec.length === 1 ? 's' : ''} without \`exec\`, so the shell that runs ${noExec.length === 1 ? 'it' : 'them'} may stand between ${agent.name} and the hook: where /bin/sh is dash, the session beacon, the /clear predecessor link and the hook's namespace annotation are keyed on that shell and may not match; capture is unaffected. A plain \`treecontext install\` rewrites the commands too`,
              fix: `treecontext install --force --agent ${agent.slug}`,
            })
          }
        }
        if (settingsPath) {
          const dead = unrunnableHookCommands(settingsPath)
          if (dead.length > 0) {
            parts.push(
              `${dead.length} hook command${dead.length === 1 ? '' : 's'} will not run ` +
              `(${dead[0]!.reason}) — capture records nothing`,
            )
            interpreterProblem = true
          }
        }
        // D1440: the file Claude Code reads (CLAUDE_CONFIG_DIR's) holds none
        // of treecontext's hooks while ~/.claude's does, as an install from
        // before D1440 left it: every hook row above reads the file the
        // client reads, so this says why they found nothing there.
        const left = agent.slug === 'claude' && settingsPath ? claudeHomeHooksLeftover(platform) : null
        if (left && settingsPath) {
          const block = claudeHooksBlockState(platform)
          results.push(block === 'absent'
            ? {
                check: `${agent.name}: config directory`, status: 'error',
                detail: `Claude Code reads ${settingsPath} (CLAUDE_CONFIG_DIR is set), which holds no hooks of treecontext's; they are in ${left.path}, which Claude Code does not read while CLAUDE_CONFIG_DIR is set, so nothing of its sessions is captured`,
                fix: `treecontext install --force --agent ${agent.slug}`,
              }
            : {
                check: `${agent.name}: config directory`, status: 'ok',
                detail: `Claude Code reads ${settingsPath} (CLAUDE_CONFIG_DIR is set), where the hooks are; ${left.path} holds them too, read only ${left.readers.length > 0 ? `where CLAUDE_CONFIG_DIR is not set or by another client (${left.readers.join('; ')})` : 'where CLAUDE_CONFIG_DIR is not set'}`,
              })
        }
      } else if (agent.hooks.format === 'vscode-hooks') {
        const settingsPath = getHookSettingsPath(agent, platform)
        if (settingsPath && existsSync(settingsPath)) {
          const data = readJsonSafe(settingsPath)
          // Graded against the builder's own event table (vscodeHooksComplete),
          // never a hand-copied list — the two spellings had drifted.
          parts.push(vscodeHooksComplete(data) ? 'hooks installed' : 'hooks incomplete')
          const issue = hookSettingsInterpreterIssue(data)
          if (issue) {
            parts.push(`hook ${issue}`)
            interpreterProblem = true
          }
          const wrapperIssue = agentHookWrapperIssue('vscode', hookCommandStrings(data))
          if (wrapperIssue) {
            parts.push(wrapperIssue)
            interpreterProblem = true
          }
        } else {
          parts.push('hooks missing')
        }
      } else if (agent.hooks.format === 'codex-hooks') {
        const settingsPath = getHookSettingsPath(agent, platform)
        if (settingsPath && existsSync(settingsPath)) {
          const data = readJsonSafe(settingsPath)
          const hasAll = ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'PreCompact']
            .every(e => Array.isArray(data[e]) && (data[e] as unknown[]).length > 0)
          parts.push(hasAll ? 'hooks installed' : 'hooks incomplete')
          const issue = hookSettingsInterpreterIssue(data)
          if (issue) {
            parts.push(`hook ${issue}`)
            interpreterProblem = true
          }
          const wrapperIssue = agentHookWrapperIssue('codex', hookCommandStrings(data))
          if (wrapperIssue) {
            parts.push(wrapperIssue)
            interpreterProblem = true
          }
        } else {
          parts.push('hooks missing')
        }
      } else if (agent.hooks.format === 'cursor-hooks') {
        const settingsPath = getHookSettingsPath(agent, platform)
        if (settingsPath && existsSync(settingsPath)) {
          const data = readJsonSafe(settingsPath)
          const hooks = (data.hooks ?? {}) as Record<string, unknown[]>
          const hasAll = ['sessionStart', 'beforeSubmitPrompt', 'postToolUse', 'preCompact']
            .every(e => Array.isArray(hooks[e]) && hooks[e].length > 0)
          parts.push(hasAll ? 'hooks installed' : 'hooks incomplete')
          const issue = hookSettingsInterpreterIssue(data)
          if (issue) {
            parts.push(`hook ${issue}`)
            interpreterProblem = true
          }
          const wrapperIssue = agentHookWrapperIssue('cursor', hookCommandStrings(data))
          if (wrapperIssue) {
            parts.push(wrapperIssue)
            interpreterProblem = true
          }
        } else {
          parts.push('hooks missing')
        }
      }
    } else if (!client) {
      parts.push('no hook support (standard mode only — no auto-capture)')
    }

    // Channel-dedup safety net (AC5.4): --instructions none means the MCP
    // instructions channel is off — something else must carry the
    // orientation trigger, and the only other always-on channel is hooks.
    // Hooks in an unmanaged settings file still execute, so they still carry
    // the trigger: what disqualifies a channel is absence, not who wrote it.
    let channelProblem = false
    if (mcpArgs) {
      const idx = mcpArgs.indexOf('--instructions')
      if (idx >= 0 && mcpArgs[idx + 1] === 'none') {
        const hooksDelivering = parts.some(p => p === 'hooks installed')
          || (hooksUnmanaged && unmanagedHooksPresent)
        if (!hooksDelivering) {
          parts.push("instructions 'none' but hook channel not delivering — no channel carries the orientation trigger")
          channelProblem = true
        }
      }
    }

    // Managed instruction block (AC3.1): present + current / outdated / missing
    if (agent.instructions) {
      const instrPath = getInstructionsPath(agent, platform)
      if (instrPath) {
        if (existsSync(instrPath)) {
          const content = readFileSync(instrPath, 'utf8')
          const re = new RegExp(`${escapeRegex(MARKER_START)}[\\s\\S]*?${escapeRegex(MARKER_END)}`)
          const block = content.match(re)?.[0]
          if (!block) {
            parts.push('instructions missing')
          } else if (block === INSTRUCTIONS_CONTENT) {
            parts.push('instructions current')
          } else {
            parts.push('instructions outdated')
          }
        } else {
          parts.push('instructions missing')
        }
      }
    }

    // Reference skill (Claude Code only)
    if (agent.slug === 'claude') {
      const skillPath = skillFilePath()
      if (!existsSync(skillPath)) {
        parts.push('skill missing')
      } else if (readFileSync(skillPath, 'utf8') === skillFileContent()) {
        parts.push('skill installed')
      } else {
        parts.push('skill outdated')
      }
    }

    const installNeeded = interpreterProblem || channelProblem || hooksNeedInstall || handFix !== null || !parts.every(p =>
      !p.includes('not configured') && !p.includes('missing') && !p.includes('error')
      && !p.includes('outdated'),
    )
    const allGood = !hasModeProblem && !installNeeded
    // Whether a headless worker of the client can use the tools (D387,
    // D390): Claude Code's grant in its settings, Codex's worker variables
    // and per-tool approvals in its entry, from what the files hold. Graded
    // on its own terms, after the grader above, with its one remedy; an off
    // the developer chose is a state, not a failure.
    let approval: ApprovalClause | null = null
    if (entryObject && agent.slug === 'claude') {
      // Every settings file Claude Code reads for this directory: managed,
      // the user's, the project's and its local one; the row names the file
      // whose rule decides.
      const { sources, unreadable, userFile } = claudeSettingsSources(platform, process.cwd())
      approval = claudeApprovalClause(claudeView(sources), unreadable, userFile, approvalsChoice('claude'))
    } else if (entryObject && agent.slug === 'codex') {
      codexVersion ??= { version: await readCodexVersion() }
      const support = codexApprovalSupport(codexVersion.version)
      // Codex's own reading for this directory, where it can be asked: a
      // trusted project's .codex/config.toml can override the user's file.
      let effective = entryObject
      let fileOf = (_key: string): string => configPath
      let note: string | undefined
      let refused: string | undefined
      if (support.state === 'reads') {
        const read = await readCodexConfig(process.cwd())
        const seen = read.ok ? ((read.config['mcp_servers'] ?? {}) as Record<string, unknown>)['treecontext'] : undefined
        if (read.ok && seen && typeof seen === 'object' && !Array.isArray(seen)) {
          effective = seen as Record<string, unknown>
          fileOf = (key: string): string => codexOriginFile(read.origins, key, configPath)
        } else {
          note = `read from ${configPath}; Codex's own reading was not available: ${read.ok ? 'it shows no treecontext server' : read.why}`
          if (!read.ok) refused = read.refused
        }
      }
      const view = codexView(effective, writtenApprovals('codex')[configPath]?.items ?? [], configPath, fileOf)
      approval = codexHeadlessClause({
        configPath, entry: effective, view, workerVars: WORKER_ENV_VARS, choice: approvalsChoice('codex'),
        support, floor: CODEX_APPROVALS_FLOOR, ...(note ? { note } : {}), ...(refused ? { refused } : {}),
      })
    }
    if (agent.slug === 'agy') {
      // Antigravity CLI (D383, D387): its MCP entry, the four allow rules in
      // the settings it reads for this directory, and any ask or deny rule
      // of the developer's over one of them, named with its file.
      const read = agySettingsSources(process.cwd())
      const backup = agyReplacedBackup(configPath)
      const settings = read.sources.find(s => s.file === read.settingsFile)?.data
      const preset = settings && Object.hasOwn(settings, 'toolPermission') ? { value: settings['toolPermission'] } : 'absent' as const
      approval = agyHeadlessClause({
        mcpPath: configPath, entry: agyEntryState(configPath), view: agyView(read.sources), settingsFile: read.settingsFile, preset,
        choice: approvalsChoice('agy'), unreadable: read.unreadable, unplaced: read.unplaced,
        ...(read.project ? { project: read.project } : {}),
        ...(read.settingsError !== undefined ? { settingsError: read.settingsError } : {}),
        ...(backup ? { replacedBackup: backup } : {}),
      })
    }
    // A row the install must fix (a hook script missing, an outdated part)
    // carries its fix line; an approvals clause with nothing to do then says
    // its "nothing to do" is the approvals', never the row's (a beta.4
    // install read by this build: "hooks incomplete (missing: ...), ...;
    // remedy: nothing to do" above "fix: treecontext install --force").
    if (approval) parts.push(installNeeded && approval.remedy === 'nothing to do'
      ? `${approval.text}; remedy: nothing to do for the approvals`
      : `${approval.text}; remedy: ${approval.remedy}`)
    // The client clause is graded on its own terms: its state words (a copy
    // whose scripts are "missing") must not trip the MCP grader above, and
    // its fix is the remedy it names, unless the MCP half needs the install.
    // After an approvals clause the client's hooks clause starts a sentence of
    // its own, so the approvals remedy does not run into it ("nothing to do,
    // the client copies the hooks...").
    if (client) parts.push(`${approval ? 'Hooks: ' : ''}the client ${client.mode}; state: ${client.state}; remedy: ${client.remedy}`)
    // One command per row. A copy that needs rewriting is rewritten only by
    // the flagged install, so when the copy warns the fix carries the flag,
    // and --force when the MCP half needs it too. A mode that disagrees with
    // the hooks needs no force: install converges its own flags (D385), and
    // the flagged install that rewrites a copy converges them with it.
    const flag = ''
    // An agy row whose one finding is the missing entry names the plain
    // install its headless clause names: install writes the entry (D383).
    const agyEntryOnly = agent.slug === 'agy' && installNeeded && !interpreterProblem && !channelProblem
      && parts.filter(p => /not configured|missing|error|outdated/.test(p) && !p.startsWith('headless workers:')).every(p => p === 'MCP not configured')
    const fix = agyEntryOnly
      ? approval?.fix
      : handFix !== null
      ? handFix
      : installNeeded
      ? `treecontext install --force --agent ${agent.slug}${flag}`
      : hasModeProblem
        ? `treecontext install --agent ${agent.slug}${flag}`
        : client?.warn ? client.fix : approval?.warn ? approval.fix : undefined
    const agentRow: DiagnosticResult = {
      check: agent.name,
      status: allGood && !client?.warn && !approval?.warn ? 'ok' : 'warn',
      detail: parts.reduce((acc, p, i) => i === 0 ? p : `${acc}${p.startsWith('Hooks: ') ? '. ' : ', '}${p}`, ''),
      ...(fix ? { fix } : {}),
    }
    results.push(agentRow)
    agentRows.push(agentRow)
    if (approval) approvalRemedies.set(agentRow, approval.remedy)
    if (hasModeProblem && fix) modeFixes.push(fix)
    if (unhooked && mcpArgs && serveCaptures(mcpArgs, globalConfigCapture())) agentsUnhooked.push({ name: agent.name, fix: fix ?? INSTALL_COMMAND })
    if (agent.slug === 'claude') {
      const settingsPath = getHookSettingsPath(agent, platform)
      if (settingsPath) {
        const row = idleCompactionRow(await claudeVersionOnce(), readIdleCompaction(settingsPath), settingsPath)
        results.push({ check: 'Idle compaction', ...row })
        // D1821: the Interrupt event has a floor of its own; what the client
        // found makes of it is said where the capture-events row cannot.
        const settings = settingsData(settingsPath)
        const interrupt = Object.keys(ownedHookView(settings['hooks'])).length > 0
          ? interruptRow(await claudeVersionOnce(), holdsInterruptHook(settings), `treecontext install --force --agent ${agent.slug}`) : null
        if (interrupt !== null) results.push({ check: 'Interrupted turns', ...interrupt })
      }
    }
    // Codex's own sandbox check, on Linux only, where Codex sandboxes with
    // bubblewrap (D387): it runs `true` in the sandbox and calls no model.
    // No codex command on PATH is no Codex to check: no row (D387).
    if (agent.slug === 'codex' && platform === 'linux') {
      const check = await runCodexSandboxCheck()
      if (!check.missing) results.push({ check: 'Codex sandbox', ...sandboxRow(check) })
    }
    if (unmanagedRow) results.push(unmanagedRow)
  }

  // Gemini CLI is retired (D399): it has no client row, and what an earlier
  // install wrote for it is named, with the archived sweep that removes it
  // and nothing else. Install leaves it, so doctor names the way out.
  {
    const leftover = leftoverGeminiCli()
    const agyDef = getAgent('agy')
    const agyWired = !!agyDef && hasTreecontextEntry(agyDef, platform)
    if (leftover) {
      results.push({
        check: 'Gemini CLI',
        status: 'warn',
        detail: `Gemini CLI is retired; an earlier install left ${andList(leftover)}, which nothing of treecontext's uses any more (install leaves ${leftover.length === 1 ? 'it' : 'them'} alone${agyWired ? "; ~/.gemini/GEMINI.md is Antigravity CLI's and stays" : ''})`,
        fix: GEMINI_SWEEP_COMMAND,
      })
    }
  }

  // A phantom Claude Code wiring (D51): an earlier install read the
  // `~/.claude` directory its own launcher lives in as Claude Code and wired
  // it, and Claude Code is not present. Install leaves it; doctor names the
  // way out.
  {
    const phantom = phantomClaudeWiring(platform)
    if (phantom) {
      results.push({
        check: 'Claude Code',
        status: 'warn',
        detail: `an earlier install wired Claude Code, which is not present — ${andList(phantom)} ${phantom.length === 1 ? 'holds' : 'hold'} its treecontext wiring, and no \`claude\` command or Claude Code file of its own is here (install leaves it alone)`,
        fix: 'treecontext uninstall --agent claude',
      })
    }
  }

  // Conversation indexer summary
  // Graded the way each agent's row is (D386): an agent without capture
  // hooks runs its server without capture, and that is correct.
  if (agentsTotal > 0) {
    const plural = (n: number): string => `${n} agent${n !== 1 ? 's' : ''}`
    if (agentsModeWrong === 0 && agentsUnhooked.length > 0) {
      // D1855: capture mode is the server's half; with no hook that runs there is nothing to index.
      results.push({
        check: 'Conversation indexer', status: 'warn',
        detail: `${agentsCapture} of ${plural(agentsTotal)} in capture mode, but no capture hook of ${andList(agentsUnhooked.map(a => a.name))} is wired, so nothing of its sessions is captured`,
        fix: agentsUnhooked[0]!.fix,
      })
    } else if (agentsModeWrong === 0) {
      results.push({
        check: 'Conversation indexer', status: 'ok',
        detail: `${agentsCapture} of ${plural(agentsTotal)} in capture mode, each as its capture hooks call for`,
      })
    } else {
      results.push({
        check: 'Conversation indexer', status: 'warn',
        detail: `${agentsModeWrong} of ${plural(agentsTotal)} in a mode their capture hooks disagree with`,
        // The per-agent row's own command where one agent is the cause; a
        // plain install converges every agent's flag where several are.
        fix: modeFixes.length === 1 ? modeFixes[0]! : INSTALL_COMMAND,
      })
    }
  }

  // Debug logging
  {
    const { LOGS_DIR, FATAL_PREFIX } = await import('../debug.js')
    const logsExist = existsSync(LOGS_DIR)
    const logFiles = logsExist
      ? readdirSync(LOGS_DIR).filter(f => f.startsWith('debug-') && f.endsWith('.log')).sort().reverse()
      : []

    // Recorded crashes, surfaced without asking the user to read logs.
    // logFatal writes these regardless of --debug, so a server that died
    // before its transport came up still leaves something doctor can find:
    // the host only ever showed "Connection closed".
    const fatals: string[] = []
    for (const f of logFiles) {
      try {
        for (const line of readFileSync(join(LOGS_DIR, f), 'utf8').split('\n')) {
          if (line.startsWith(FATAL_PREFIX)) fatals.push(line)
        }
      } catch { /* unreadable log is not itself a diagnosis */ }
    }
    if (fatals.length > 0) {
      // Newest file sorts first. Drop the machine prefix but keep the
      // context tag — "[serve]" vs "[hook]" is the first thing to know.
      // Redact home→~ before truncating: this excerpt lands in default
      // doctor output, the other surface users paste into issues
      // (ruling 2026-08-15 — same rule as dumpDebugLogs).
      const latest = redactHome(fatals[0]!
        .replace(/^\[treecontext:fatal \+\d+ms\] /, ''))
        .slice(0, 160)
      results.push({
        check: 'Recent crashes', status: 'error',
        detail: `${fatals.length} fatal error${fatals.length !== 1 ? 's' : ''} recorded — latest: ${latest}`,
        fix: 'Full context: treecontext doctor --dump-logs',
      })
    } else if (logFiles.length > 0) {
      results.push({ check: 'Recent crashes', status: 'ok', detail: 'none recorded' })
    }

    if (logFiles.length > 0) {
      const newest = logFiles[0]!
      const newestPath = join(LOGS_DIR, newest)
      const size = statSync(newestPath).size
      results.push({
        check: 'Debug logs',
        status: 'ok',
        detail: `${logFiles.length} log file${logFiles.length !== 1 ? 's' : ''} in ${LOGS_DIR} (latest: ${newest}, ${Math.round(size / 1024)}KB)`,
      })
    } else {
      results.push({
        check: 'Debug logs',
        status: 'warn',
        detail: `no log files in ${LOGS_DIR}`,
        fix: 'Debug logs are on by the server\'s own default (an entry with --no-debug turns them off); a session that starts its server writes one.',
      })
    }
  }

  // D276: nothing wired yet — every documented client's row unconfigured
  // (no MCP entry, no hooks of ours, no skill) and no CCS hooks synced.
  // Keyed on the wiring, not on install artifacts: a config.toml or a logs
  // directory an uninstall left behind wires nothing. A wall of right
  // warnings read as a failed install; one line above them says what the
  // state is and the one command that ends it. On that machine the plain
  // command is every client row's fix too: it wires each detected client
  // whole, so the rows and the headline name the same command (D51 still
  // holds: that command clears every one of them).
  const nothingWired = !results.some((r) => r.check === 'CCS' && r.detail.includes('hooks synced'))
    && agentRows.every((r) => unwiredAgentRow(r.detail))
  if (nothingWired) {
    for (const r of agentRows) {
      if (r.fix?.startsWith(`${INSTALL_COMMAND} --force --agent `)) r.fix = INSTALL_COMMAND
    }
    console.log(NOT_SET_UP_HEADLINE)
  }

  // One command per row: where the approvals clause's remedy is an install
  // and the row's fix is another spelling of it (the forced install a
  // missing file asks for, or the plain one of a machine with nothing
  // wired), the clause names the fix, so the two lines never disagree.
  for (const [row, remedy] of approvalRemedies) {
    if (!row.fix || row.fix === remedy || !remedy.startsWith(`${INSTALL_COMMAND} `) || !row.fix.startsWith(INSTALL_COMMAND)) continue
    row.detail = row.detail.replace(`; remedy: ${remedy}`, `; remedy: ${row.fix}`)
  }

  // Print results
  for (const r of results) {
    const icon = r.status === 'ok' ? '[ok]  ' : r.status === 'warn' ? '[warn]' : '[err] '
    console.log(`${icon} ${r.check}: ${r.detail}`)
    if (r.fix) console.log(`       fix: ${r.fix}`)
  }

  // Debug log access guidance
  console.log(`
─── Debug log access ───────────────────────────────────────
  Log directory:  ${join(homedir(), '.treecontext', 'logs')}
  View latest:    cat ~/.treecontext/logs/$(ls -t ~/.treecontext/logs/ | head -1)
  Dump all:       treecontext doctor --dump-logs
  Send to dev:    treecontext doctor --dump-logs | pbcopy   (macOS)
                  treecontext doctor --dump-logs | xclip    (Linux)
  Disable:        Add --no-debug to your MCP args
────────────────────────────────────────────────────────────`)

  return results
}

// ── Debug log dump ─────────────────────────────────────────────────

/**
 * Dump recent debug logs to stdout. Useful for copying/pasting to a
 * developer when stderr is not visible (e.g. Claude Code MCP servers).
 *
 * Redaction happens HERE, at the sharing surface (ruling 2026-08-15):
 * this output is written to be pasted into public issues, so the home
 * directory — the username on most machines — becomes `~` as it prints.
 * The on-disk logs keep full fidelity inside the 0700 logs dir; an
 * operator reading their own files sees real paths.
 */
export async function dumpDebugLogs(): Promise<void> {
  const { LOGS_DIR, redactHome: redact, isLogWriterAlive } = await import('../debug.js')

  if (!existsSync(LOGS_DIR)) {
    console.log('No debug logs found. Ensure --debug is enabled (it is by default).')
    console.log(`Expected directory: ${redact(LOGS_DIR)}`)
    return
  }

  const files = readdirSync(LOGS_DIR)
    .filter(f => f.startsWith('debug-') && f.endsWith('.log'))
    .sort()
    .reverse() // newest first

  if (files.length === 0) {
    console.log('No debug log files found.')
    console.log(`Directory exists but is empty: ${redact(LOGS_DIR)}`)
    return
  }

  console.log(`=== treecontext debug logs (${files.length} file${files.length !== 1 ? 's' : ''}) ===`)
  console.log(`Platform: ${process.platform}/${process.arch}, Node ${process.version}`)
  console.log(`Logs dir: ${redact(LOGS_DIR)}`)
  console.log()

  // Show up to 3 most recent log files (full content), and every file
  // whose writer is still running: a serving server's log is the only
  // home of its diagnostics (D258), and the hooks of one busy turn
  // outnumber it among the newest names.
  const toShow = [...files.slice(0, 3), ...files.slice(3).filter(isLogWriterAlive)]
  for (const name of toShow) {
    const path = join(LOGS_DIR, name)
    const size = statSync(path).size
    console.log(`── ${name} (${Math.round(size / 1024)}KB) ──`)
    const content = readFileSync(path, 'utf8')
    // Truncate if huge (>100KB) to avoid flooding terminal
    if (content.length > 100_000) {
      console.log(redact(content.slice(0, 50_000)))
      console.log(`\n... truncated (${Math.round(content.length / 1024)}KB total) ...`)
      console.log(redact(content.slice(-50_000)))
    } else {
      console.log(redact(content))
    }
    console.log()
  }

  if (files.length > toShow.length) {
    const hidden = files.length - toShow.length
    console.log(`(${hidden} older log file${hidden !== 1 ? 's' : ''} not shown)`)
  }
}

// ── Helpers ─────────────────────────────────────────────────────────

function ownPackageJson(): { name?: string; version?: string } {
  try {
    return JSON.parse(readFileSync(join(import.meta.dirname ?? '.', '../../package.json'), 'utf8')) as { name?: string; version?: string }
  } catch {
    return {}
  }
}

const getVersion = (): string => ownPackageJson().version ?? 'unknown'
/** The name this package is installed by. */
const packageName = (): string => ownPackageJson().name ?? 'treecontext-mcp'
