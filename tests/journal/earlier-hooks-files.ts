/**
 * The hooks files earlier builds wrote into and this one only takes back from
 * (Cursor's, VS Code's Copilot file, Gemini CLI's settings), laid as those
 * builds' own writers left them (../helpers/earlier-build-writers.ts,
 * layEarlierGeminiInstall), beside hooks of other tools: before treecontext's
 * and, on an event both have, in its list.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { redirectHome } from '../helpers/home.js'
import { installAgentHookWrappers, upsertCursorHooks, upsertVscodeHooks } from '../helpers/earlier-build-writers.js'
import { layEarlierGeminiInstall } from './install-harness.js'

export interface EarlierHooksFile {
  client: 'Cursor' | 'VS Code' | 'Gemini CLI'
  agent: 'cursor' | 'vscode' | 'gemini'
  /** The client's name in uninstall's lines. */
  name: string
  /** One of the wrappers that build wrote for it. */
  wrapper: string
  file: (home: string) => string
  /** Lays the file and the wrappers; returns the hooks that are not treecontext's, as they stand in it. */
  lay: (home: string, commands: string[]) => Record<string, unknown[]>
}

type Hooks = Record<string, unknown[]>
/** The file as that build's writer left it, then with the other tools' hooks put before its own. */
function layBeside(home: string, file: string, theirs: Hooks, write: () => void): Hooks {
  const undo = redirectHome(home)
  try { mkdirSync(dirname(file), { recursive: true }); write() } finally { undo() }
  const data = JSON.parse(readFileSync(file, 'utf8')) as { hooks: Hooks }
  const hooks = { ...theirs, ...data.hooks }
  for (const event of Object.keys(theirs)) hooks[event] = [...theirs[event]!, ...(data.hooks[event] ?? [])]
  writeFileSync(file, JSON.stringify({ ...data, hooks }, null, 2) + '\n')
  return theirs
}

export const EARLIER_HOOKS_FILES: readonly EarlierHooksFile[] = [
  {
    client: 'Cursor', agent: 'cursor', name: 'Cursor', wrapper: 'tc-cursor-session-start',
    file: (home) => join(home, '.cursor', 'hooks.json'),
    lay(home, commands) {
      const theirs = { stop: commands.map((command) => ({ command })), sessionStart: [{ command: commands[0], timeout: 5 }] }
      return layBeside(home, this.file(home), theirs, () => { installAgentHookWrappers('cursor'); upsertCursorHooks(this.file(home)) })
    },
  },
  {
    client: 'VS Code', agent: 'vscode', name: 'VS Code', wrapper: 'tc-vscode-session-start',
    file: (home) => join(home, '.copilot', 'hooks', 'treecontext.json'),
    lay(home, commands) {
      const theirs = { agentStop: commands.map((bash) => ({ type: 'command', bash, powershell: `& ${bash}`, timeoutSec: 5 })) }
      return layBeside(home, this.file(home), theirs, () => { installAgentHookWrappers('vscode'); upsertVscodeHooks(this.file(home)) })
    },
  },
  {
    client: 'Gemini CLI', agent: 'gemini', name: 'gemini (archived)', wrapper: 'tc-gemini-after-tool',
    file: (home) => join(home, '.gemini', 'settings.json'),
    lay(home, commands) {
      const theirs = { AfterTool: commands.map((command) => ({ matcher: 'grep_search', hooks: [{ type: 'command', command }] })) }
      layEarlierGeminiInstall(home, { theme: 'GitHub', hooks: theirs }, { wrappers: true })
      return theirs
    },
  },
]
