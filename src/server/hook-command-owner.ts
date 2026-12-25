/**
 * What makes a hook command treecontext's own: the one predicate the copy
 * writer, the remover, doctor's consistency check and Claude Code's
 * presence test (agents.ts) share, and the names it reads. A leaf: it imports no
 * treecontext module, so agents.ts can use it without a cycle.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

export const TC_HOOK_PREFIX = 'tc-'

/** The Claude Code hook scripts `install` writes, in install order. */
export const CLAUDE_HOOK_SCRIPTS = [
  'session-reminder', 'session-start', 'pre-compact',
  'post-tool-use', 'user-prompt-submit', 'stop',
  'subagent-start', 'subagent-stop', 'agy',
  'session-end', 'stop-failure', 'call-record', 'post-compact', 'interrupt',
] as const

export const HOOK_SCRIPTS_DIR_NAME = 'hooks'

export const AGENT_HOOK_WRAPPER_STEMS = {
  // Gemini CLI is retired (D399): install writes no wrapper of its, and its
  // stems stay only so uninstall's sweep, doctor's leftover row and the
  // predicate below still recognise what an earlier build wrote.
  gemini: ['session-start', 'before-agent', 'after-tool', 'pre-compress'],
  vscode: ['session-start', 'user-prompt-submit', 'post-tool-use', 'stop', 'pre-compact'],
  codex: ['session-start', 'user-prompt-submit', 'post-tool-use', 'pre-compact'],
  cursor: ['session-start', 'user-prompt-submit', 'post-tool-use', 'pre-compact'],
} as const

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** A path or a command with `/` for every separator and, on Windows, in lower
 *  case, so two spellings of one path compare equal. */
export function normalizeHookPath(p: string): string {
  const slashed = p.replace(/\\/g, '/')
  return process.platform === 'win32' ? slashed.toLowerCase() : slashed
}

/** Does `cmd` run one of the named scripts in treecontext's own hooks directory? */
export function runsOwnHookScript(cmd: string, names: readonly string[]): boolean {
  const c = normalizeHookPath(cmd)
  const dir = normalizeHookPath(join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME)) + '/'
  return names.some(n => new RegExp(`${escapeRegex(dir + n)}(?:\\.cmd)?(?![\\w.-])`).test(c))
}

export const CLAUDE_SCRIPT_NAMES = CLAUDE_HOOK_SCRIPTS.map(n => `${TC_HOOK_PREFIX}${n}`)
const LEGACY_WRAPPER_NAMES = Object.entries(AGENT_HOOK_WRAPPER_STEMS)
  .flatMap(([a, stems]) => stems.map(st => `${TC_HOOK_PREFIX}${a}-${st}`))

const OWN_SCRIPT_NAMES = [...CLAUDE_SCRIPT_NAMES, ...LEGACY_WRAPPER_NAMES]

/** An earlier build's adapter entry point, and its CLI, by the package folder
 *  that build ran from: never `hooks/codex/session-start.js` or `cli.js` of
 *  another program (D1854). */
const LEGACY_ENTRY_RE = new RegExp(
  `(?:^|/)treecontext(?:-mcp)?/dist/hooks/(?:${Object.keys(AGENT_HOOK_WRAPPER_STEMS).join('|')})/(?:${[...new Set(Object.values(AGENT_HOOK_WRAPPER_STEMS).flat())].join('|')})\\.js$`,
)
const OWN_CLI_RE = /(?:^|\/)treecontext(?:-mcp)?\/dist\/server\/cli\.js$/
const TREECONTEXT_BIN_RE = /(?:^|\/)treecontext(?:\.cmd|\.exe|\.ps1)?$/

/**
 * A command line cut into its simple commands, each its words with the quotes
 * taken off, at the operators that stand outside quotes (`&&`, `||`, `;`,
 * `|`, `&`, parentheses, a new line). A redirection and its file are left
 * out, and so is a comment, to the end of its line. A backslash escapes only
 * what a shell would read as something else, so a Windows path keeps its own;
 * PowerShell's call operator is an operator before an empty command, which is
 * dropped.
 */
function simpleCommands(line: string): string[][] {
  const out: string[][] = []
  let words: string[] = []
  let word: string | null = null
  let quote: string | null = null
  let skipWord = false
  const endWord = (): void => {
    if (word === null) return
    if (skipWord) skipWord = false
    else words.push(word)
    word = null
  }
  const endCommand = (): void => { endWord(); skipWord = false; if (words.length > 0) out.push(words); words = [] }
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    const next = line[i + 1]
    if (quote !== null) {
      if (c === quote) quote = null
      else if (c === '\\' && quote === '"' && next === '"') { word += next; i++ }
      else word += c
    } else if (c === '#' && word === null) {
      while (i + 1 < line.length && line[i + 1] !== '\n') i++
    } else if (c === '"' || c === "'") {
      quote = c
      word ??= ''
    } else if (c === '\\' && next !== undefined && /[\s"'\\&|;<>()$`]/.test(next)) {
      word = (word ?? '') + next
      i++
    } else if (c === '>' || c === '<' || (c === '&' && next === '>')) {
      // `2>&1`, `>/dev/null`, `&> file`: the number before it, and the file.
      if (word !== null && !/^\d+$/.test(word)) endWord()
      word = null
      while (/[<>&|]/.test(line[i + 1] ?? '')) i++
      skipWord = true
    } else if (/[&|;()\n`]/.test(c)) endCommand()
    else if (/\s/.test(c)) endWord()
    else word = (word ?? '') + c
  }
  endCommand()
  return out
}

/** Whose a simple command is, by the program it runs. */
function ownershipOfWords(words: string[]): 'own' | 'joined' | 'other' | 'nothing' {
  let w = words
  for (;;) {
    const program = normalizeHookPath(w[0] ?? '').replace(/^.*\//, '').replace(/\.exe$/i, '')
    if (/^[A-Za-z_]\w*=/.test(w[0] ?? '') || ['exec', 'command', 'env', 'nohup', 'time'].includes(w[0] ?? '')) w = w.slice(1)
    else if (['bash', 'sh', 'zsh', 'dash', 'node', 'npx', 'cmd'].includes(program)) {
      let rest = w.slice(1)
      while (/^(?:-|\/c$)/i.test(rest[0] ?? '')) {
        // `sh -c '<line>'`: what the line itself is.
        if (program !== 'node' && program !== 'npx' && program !== 'cmd' && /^-[a-z]*c$/.test(rest[0]!)) return rest[1] === undefined ? 'other' : hookOwnership(rest[1])
        rest = rest.slice(1)
      }
      w = rest
    } else break
  }
  if (w.length === 0) return words.length === 0 ? 'nothing' : 'other'
  const program = normalizeHookPath(w[0]!)
  if (isOwnScriptPath(program) || LEGACY_ENTRY_RE.test(program)) return 'own'
  const hookAt = (i: number): boolean => w[i] === 'hook' && (CLAUDE_HOOK_SCRIPTS as readonly string[]).includes(w[i + 1] ?? '')
  const runsHook = (i: number): boolean => hookAt(i + 1) && (TREECONTEXT_BIN_RE.test(normalizeHookPath(w[i]!)) || OWN_CLI_RE.test(normalizeHookPath(w[i]!)))
  if (runsHook(0)) return 'own'
  // `true`, `:` and `exit 0` do nothing of anybody's: `... || true`.
  if (w[0] === 'true' || w[0] === ':' || (w[0] === 'exit' && w.length <= 2)) return 'nothing'
  // What prints its words runs none of them, quoted or not.
  if (/(?:^|\/)(?:echo|printf)$/.test(program)) return 'other'
  return w.some((_, i) => i > 0 && runsHook(i)) ? 'joined' : 'other'
}

/** The home directory in place of the names a shell knows it by. */
export function withHomeSpelledOut(cmd: string): string {
  return cmd.replace(/\$HOME\b|\$\{HOME\}|\$env:USERPROFILE\b|%USERPROFILE%|(?<=^|[\s"'=;&|(])~(?=[\\/])/gi, () => homedir())
}

/** Whether a path, whole, is one of treecontext's own scripts in its own folder. */
function isOwnScriptPath(path: string): boolean {
  const dir = normalizeHookPath(join(homedir(), '.claude', HOOK_SCRIPTS_DIR_NAME)) + '/'
  return path.startsWith(dir) && OWN_SCRIPT_NAMES.includes(path.slice(dir.length).replace(/\.cmd$/, ''))
}

/**
 * Whose a hook command is: ONE reading, shared by the writers of every
 * client's hooks, the removers, doctor and Claude Code's presence test (D1544,
 * D1854).
 *
 * - `own`: treecontext's, and nothing else. It runs a hook script or an
 *   earlier build's per-client wrapper in treecontext's own folder
 *   (`<home>/.claude/hooks/tc-<known name>`), which is every command a
 *   published build wrote; or, as builds before 0.1.0-beta.1 had them, the
 *   `treecontext hook <event>` subcommand, by its command or by the package's
 *   own `cli.js`, or an adapter in the package's own folder. Install and
 *   uninstall may take it out.
 * - `joined`: it runs or names one of those, but is no line treecontext wrote:
 *   a command of the developer's before or after it, a wrapper round it, the
 *   home spelled `~` or `$HOME`. Whether a command that names one in its
 *   arguments also runs it (`timeout 10 ...` does, `cat ...` does not) is not
 *   read. It is the developer's line: kept whole, said, and the script it
 *   names kept with it.
 * - `other`: the developer's or another program's, whatever its text holds.
 */
export function hookOwnership(cmd: unknown): 'own' | 'joined' | 'other' {
  if (typeof cmd !== 'string') return 'other'
  // The bare path an early build wrote, spaces in it unquoted.
  const bare = cmd.trim().replace(/^(?:exec\s+|&\s+)/, '').replace(/^(["'])([^"']*)\1$/, '$2')
  if (isOwnScriptPath(normalizeHookPath(bare))) return 'own'
  const parts = simpleCommands(cmd).map(ownershipOfWords).filter(p => p !== 'nothing')
  if (parts.length > 0 && parts.every(p => p === 'own')) return 'own'
  if (parts.some(p => p !== 'other') || runsOwnHookScript(withHomeSpelledOut(cmd), OWN_SCRIPT_NAMES)) return 'joined'
  return 'other'
}

/** One of these scripts named as a path's last part, whatever the path. */
const scriptNamedRe = (names: readonly string[]): RegExp => new RegExp(`(?:^|[\\\\/"'\\s])(?:${names.join('|')})(?:\\.cmd)?(?![\\w.-])`)
const HOOK_SCRIPT_NAMED_RE = scriptNamedRe(CLAUDE_SCRIPT_NAMES)

/**
 * Whether a command is one doctor grades as treecontext's: it names a hook
 * script install writes as a path's last part, under whatever home and with
 * whatever separators an earlier install spelled it, since a spelling the
 * shell cannot open is what doctor looks for (D1856). Never the letters `tc-`
 * inside another word (`/opt/etc-tools/greet.sh`), another script's name
 * (`tc-notes`), or a developer's line round one, which install does not
 * rewrite.
 */
export function namesHookScript(cmd: unknown): boolean {
  return typeof cmd === 'string' && HOOK_SCRIPT_NAMED_RE.test(cmd) && hookOwnership(cmd) !== 'joined'
}

/** Whether a command names this one hook script (`session-start`) in that way,
 *  a developer's line round it included: how doctor reads which matchers a
 *  script is wired on. */
export function namesScript(cmd: unknown, script: typeof CLAUDE_HOOK_SCRIPTS[number]): boolean {
  return typeof cmd === 'string' && scriptNamedRe([`${TC_HOOK_PREFIX}${script}`]).test(cmd)
}

/** Whether a hook command is treecontext's alone (hookOwnership `own`). */
export function isOwnHookCommand(cmd: unknown): boolean {
  return hookOwnership(cmd) === 'own'
}

/** Doctor's mode words for Codex CLI, the README matrix's too (D406, D407):
 *  here, in the leaf, so installer.ts and codex-hooks.ts share it without
 *  an import cycle deciding which loads first. */
export const CODEX_HOOK_MODE = 'keeps its own hook configuration, where install writes Codex\'s own block from 0.167.0 '
  + '(~/.codex/hooks.json beside the developer\'s hooks; Codex runs a hook only once it is trusted with /hooks)'
