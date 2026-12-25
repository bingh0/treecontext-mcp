/**
 * Whose a hook command is (D1544 as D1854 carries it out): the one reading
 * install, uninstall and doctor take, over
 *
 * - every command a published build wrote into a client's hooks, read from the
 *   tags (`git show <tag>:src/server/installer.ts`, `codex-hooks.ts`,
 *   `agy-hooks.ts`): `claudeHookDispatch` over `CLAUDE_HOOK_SCRIPTS`, whose
 *   text changed once, at 0.1.0-beta.4, which names the client;
 * - the forms builds before 0.1.0-beta.1 had, which no published build wrote
 *   and the predicate still knows: the `hook` subcommand, the adapters and the
 *   per-client wrappers;
 * - other programs' and developers' commands, the second reader's matrix of
 *   the audit of 2026-12-24 (subject 3, finding B2), whole.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { hookOwnership, isOwnHookCommand, namesHookScript } from '../../src/server/hook-command-owner.js'
import { redirectHome } from '../helpers/home.js'
import { CBM_COMMANDS } from '../helpers/other-tools-hooks.js'

const undo: Array<() => void> = []
afterEach(() => { for (const f of undo.splice(0).reverse()) f() })
/** The home this machine's Node says it has, for as long as a test runs. */
function homeIs(dir: string): void { undo.push(redirectHome(dir)) }

const SCRIPTS_BETA_1 = ['session-reminder', 'session-start', 'pre-compact', 'post-tool-use', 'user-prompt-submit', 'stop', 'subagent-start', 'subagent-stop']
const SCRIPTS_BETA_5 = [...SCRIPTS_BETA_1, 'session-end', 'stop-failure', 'call-record', 'post-compact']
/** What each published build wrote: its scripts, and what follows the script's path. */
const PUBLISHED: Array<[string, string[], string[]]> = [
  ['0.1.0-beta.1', SCRIPTS_BETA_1, ['']],
  ['0.1.0-beta.2', SCRIPTS_BETA_1, ['']],
  ['0.1.0-beta.2.1', SCRIPTS_BETA_1, ['']],
  ['0.1.0-beta.3', SCRIPTS_BETA_1, ['']],
  ['0.1.0-beta.3.1', SCRIPTS_BETA_1, ['']],
  ['0.1.0-beta.4', SCRIPTS_BETA_1, ['', ' --client claude-code', ' --client codex']],
  ['0.1.0-beta.5', SCRIPTS_BETA_5, ['', ' --client claude-code', ' --client codex']],
  ['this build', [...SCRIPTS_BETA_5, 'interrupt'], ['', ' --client claude-code', ' --client codex']],
]
const AGY_EVENTS = ['SessionStart', 'PreInvocation', 'PostToolUse', 'PostInvocation', 'Stop']

describe('D1854: every command a published build wrote is still treecontext\'s', () => {
  for (const [build, scripts, tails] of PUBLISHED) {
    it(`${build}, on Linux and macOS`, () => {
      for (const home of ['/home/ada', '/Users/Ada Lovelace']) {
        homeIs(home)
        for (const s of scripts) for (const tail of tails) expect(hookOwnership(`exec "${home}/.claude/hooks/tc-${s}"${tail}`), `${s}${tail}`).toBe('own')
      }
    })
    it(`${build}, on Windows, with Git Bash and without`, () => {
      homeIs('C:\\Users\\Ada Lovelace')
      for (const s of scripts) {
        for (const tail of tails) {
          expect(hookOwnership(`"C:/Users/Ada Lovelace/.claude/hooks/tc-${s}.cmd"${tail}`), `${s}${tail}, bash`).toBe('own')
          expect(hookOwnership(`& "C:\\Users\\Ada Lovelace\\.claude\\hooks\\tc-${s}.cmd"${tail}`), `${s}${tail}, PowerShell`).toBe('own')
        }
      }
    })
  }

  it('Antigravity CLI\'s named hook, from 0.1.0-beta.4', () => {
    homeIs('/home/ada')
    for (const event of AGY_EVENTS) expect(hookOwnership(`exec "/home/ada/.claude/hooks/tc-agy" ${event} --client agy`)).toBe('own')
    homeIs('C:\\Users\\ada')
    for (const event of AGY_EVENTS) expect(hookOwnership(`& "C:\\Users\\ada\\.claude\\hooks\\tc-agy.cmd" ${event} --client agy`)).toBe('own')
  })

  it('the forms of the builds before the first published one', () => {
    homeIs('/home/ada')
    for (const cmd of [
      'treecontext hook session-start',
      '/usr/local/bin/treecontext hook stop',
      'npx treecontext hook pre-compact',
      'npx -y treecontext hook pre-compact',
      'treecontext hook stop 2>/dev/null || true',
      'TREECONTEXT_DEBUG=1 treecontext hook stop >> "/tmp/a log" 2>&1',
      'node "/opt/node_modules/treecontext/dist/server/cli.js" hook stop',
      '"/usr/bin/node" "/opt/node_modules/treecontext-mcp/dist/server/cli.js" hook stop',
      'node "/opt/node_modules/treecontext/dist/hooks/codex/session-start.js"',
      '"/usr/bin/node" "/opt/node_modules/treecontext/dist/hooks/gemini/after-tool.js"',
      '"/home/ada/.claude/hooks/tc-gemini-before-agent"',
      '"/home/ada/.claude/hooks/tc-codex-session-start"',
      '/home/ada/.claude/hooks/tc-stop',
      'bash "/home/ada/.claude/hooks/tc-stop"',
      'sh -c \'exec "/home/ada/.claude/hooks/tc-stop"\'',
    ]) expect(hookOwnership(cmd), cmd).toBe('own')
    homeIs('/Users/Ada Lovelace')
    // An early build's path, unquoted though the home has a space.
    expect(hookOwnership('/Users/Ada Lovelace/.claude/hooks/tc-stop')).toBe('own')
  })
})

/** Deleted, unsaid, by every release up to 0.1.0-beta.5, and not treecontext's: the audit's list, whole (the `cbm-` rows, D1877). */
const TAKEN_WRONGLY = [
  ...CBM_COMMANDS,
  'node /opt/othertool/dist/cli.js hook stop',
  'node "/opt/other tool/cli.js" hook session-start --json',
  'node /opt/x/mycli.js hook stop',
  'node /opt/x/cli.js hook stop-all',
  'my-treecontext hook stop',
  'echo "see treecontext hook stop"',
  'node ~/.claude/hooks/codex/session-start.js',
  'node /opt/mytool/hooks/gemini/after-tool.js',
]
/** Kept before, and still: the audit's list. */
const KEPT = [
  '/home/ada/.local/bin/codebase-memory-mcp',
  'cbm_done',
  '/opt/CBM-tool',
  "node '/opt/x/cli.js' hook stop",
  '/opt/othertool/bin/othertool hook post-tool-use',
  'cli.js hooks stop',
  'node /opt/x/cli.js hook notification',
  'node /opt/x/cli.mjs hook stop',
  'node /opt/x/cli.js --json hook stop',
  'node /opt/x/cli.js hook Stop',
  'mytreecontext hook stop',
  'treecontext-mcp hook stop',
  'treecontext doctor',
  '/home/ada/.claude/hooks/tc-stop-notify',
  '/home/ada/.claude/hooks/tc-notes',
  'bash ~/opt/etc-tools/greet.sh',
  'node ~/hooks/codex/notify.js',
  // The same places under another name than the package's own folder.
  'node /opt/othertool/dist/hooks/codex/session-start.js',
  'node /opt/not-treecontext/dist/server/cli.js hook stop',
  'treecontext hook stop-all',
  '/srv/app/.git/hooks/tc-stop',
  // Words printed, and a comment, run nothing.
  'echo treecontext hook stop',
  '/bin/echo treecontext hook stop >> ~/log',
  'printf treecontext hook stop',
  '~/bin/mine.sh # treecontext hook stop',
  "~/bin/mine.sh # it's done; treecontext hook stop",
]

describe('D1854, D1877: another program\'s command, and a developer\'s, is theirs', () => {
  it('whatever its text shares with one of treecontext\'s', () => {
    homeIs('/home/ada')
    for (const cmd of [...TAKEN_WRONGLY, ...KEPT]) expect(hookOwnership(cmd), cmd).toBe('other')
    for (const v of [undefined, null, 5, {}, '', '   ']) expect(hookOwnership(v), JSON.stringify(v)).toBe('other')
  })

  it('a line that runs treecontext\'s hook beside something else is the developer\'s, and told apart', () => {
    homeIs('/home/ada')
    for (const cmd of [
      '~/bin/after.sh && treecontext hook stop',
      '/home/ada/.claude/hooks/tc-stop; ~/bin/mine.sh',
      'exec "/home/ada/.claude/hooks/tc-stop" --client claude-code | tee /tmp/log',
      'treecontext hook stop & ~/bin/mine.sh',
      'bash -c "~/bin/after.sh && treecontext hook stop"',
      'if [ -d .git ]; then treecontext hook stop; fi',
      'timeout 10 treecontext hook stop',
      'timeout 10 "/home/ada/.claude/hooks/tc-stop"',
      '~/.claude/hooks/tc-stop',
      '"$HOME/.claude/hooks/tc-stop"',
      '${HOME}/.claude/hooks/tc-stop',
      // What prints the words does not run them; what stands beside it, or in it, does.
      'echo done; treecontext hook stop',
      'echo $(treecontext hook stop)',
      '~/bin/mine.sh # mine\ntreecontext hook stop',
      '~/bin/mine.sh a#b && treecontext hook stop',
    ]) {
      expect(hookOwnership(cmd), cmd).toBe('joined')
      expect(isOwnHookCommand(cmd), cmd).toBe(false)
    }
  })

  it('a quoted operator or a redirection joins nothing', () => {
    homeIs('/home/a&b; c')
    expect(hookOwnership('exec "/home/a&b; c/.claude/hooks/tc-stop" --client claude-code')).toBe('own')
    homeIs('/home/ada')
    expect(hookOwnership('exec "/home/ada/.claude/hooks/tc-stop" --client claude-code &>/dev/null &')).toBe('own')
  })
})

describe('D1856: what doctor grades as a hook command of treecontext\'s', () => {
  it('a script install writes, as a path\'s last part, in any home and spelling', () => {
    homeIs('/home/ada')
    for (const cmd of [
      'exec "/home/ada/.claude/hooks/tc-stop" --client claude-code',
      'exec "/home/earlier/.claude/hooks/tc-stop"',
      'C:\\Users\\user\\.claude\\hooks\\tc-stop.cmd',
      '"C:\\Users\\user\\.claude\\hooks\\tc-post-tool-use.cmd"',
      '& "C:\\Users\\user\\.claude\\hooks\\tc-session-start.cmd" --client claude-code',
      '/home/earlier/.claude/hooks/tc-interrupt',
    ]) expect(namesHookScript(cmd), cmd).toBe(true)
  })

  it('never another word that holds tc-, another script\'s name, or a developer\'s line round one', () => {
    homeIs('/home/ada')
    for (const cmd of [
      'bash ~/opt/etc-tools/greet.sh', '~/bin/tc-notes --lint', 'rustc-wrapper --check x', '/usr/local/bin/tc-notes',
      '/home/ada/.claude/hooks/tc-stop-notify', '/home/ada/.claude/hooks/tc-stop.sh', '/home/ada/.claude/hooks/tc-stopper',
      '/home/ada/bin/etc-stop', '"/home/ada/.claude/hooks/tc-stop"; ~/bin/mine.sh', '"$HOME/.claude/hooks/tc-stop"', undefined,
    ]) expect(namesHookScript(cmd), String(cmd)).toBe(false)
  })
})
