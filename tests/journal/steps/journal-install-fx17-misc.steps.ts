/**
 * journal-install, unit fx17-misc (debt round 7, 2026-11-28).
 *
 * D413's scenario of the developer's hook beside treecontext's, its fourth
 * Then: "a real agy run fires both the developer's hook and treecontext's,
 * and agy's log records no error for the file" (D1334, the owner's answer of
 * 2026-11-28 to item 3.6, B).
 *
 * The run is a recording, `tests/fixtures/agy-hooks/1.5.19/hooks-install.*`
 * (agy 1.5.19, a session typed by a script: `agy -p`, one tool call, in a
 * scratch home where THIS build's install had written treecontext's named
 * hook; the developer's dump hook sat in the workspace's `.agents/hooks.json`).
 * What the recording cannot show by itself is that the file it ran is the
 * file THIS build writes and that this build's commands do for those events
 * what the recorded run's did, so the step reads three things against the
 * install the scenario has just run:
 *  1. the recorded named hook, as the recorded install wrote it, is the
 *     named hook this install wrote under the world's home (every event,
 *     matcher, command and timeout; only the home path differs);
 *  2. the recorded events are fed to the commands this install wrote for
 *     them, run as agy runs them (through `sh -c`, the payload on stdin, the
 *     hooks file's directory as the working directory), and what each leaves
 *     in staging is what treecontext's own hook logged when agy ran it;
 *  3. the recorded run's evidence: both hooks fired for every event, and
 *     agy's log says it loaded two named hooks from two files and names no
 *     error for a hooks file.
 */
import { mkdirSync, readFileSync, readdirSync, existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect } from 'vitest'
import { type Registry } from 'gherkin-node-test/vitest'
import { type InstallWorld } from '../install-harness.js'
import { RECORDED_AGY_EVENTS } from '../standins.js'
import { AGY_HOOK_NAME, commandsIn } from '../../../src/server/agy-hooks.js'
import { sandboxedSpawnEnv } from '../../helpers/cli-spawn.js'
import { placeBuiltPackage } from '../../helpers/built-package.js'
import { storesDirIn } from '../../helpers/store-fixtures.js'

const RECORDING = join(RECORDED_AGY_EVENTS, '1.5.19')

/** One line of the recording: the event, the dump hook that fired beside
 *  treecontext's, treecontext's own hook log for that fire, agy's payload. */
interface Fired { event: string; dump_hook: string; treecontext_hook_log: string; payload: Record<string, unknown> }

/** What a hook log says it staged: `staging write ok {"role":..,"toolName":..}`. */
const stagedIn = (log: string): string[] => log.split('\n')
  .map((l) => /\[hook\] staging write ok (\{.*\})$/.exec(l)?.[1])
  .filter((j): j is string => j !== undefined)
  .map((j) => { const o = JSON.parse(j) as { role: string; toolName: string | null }; return `${o.role}:${o.toolName ?? ''}` })

export const installFx17MiscDefiner = (reg: Registry<InstallWorld>): void => {
  reg.define(/^a real agy run fires both the developer's hook and treecontext's, and agy's log records no error for the file$/, (w: InstallWorld) => {
    expect(w.irun!.status, w.irun!.out).toBe(0)
    const hooksFile = join(w.ihome!, '.gemini', 'config', 'hooks.json')
    const ours = (JSON.parse(readFileSync(hooksFile, 'utf8')) as Record<string, Record<string, unknown>>)[AGY_HOOK_NAME]!
    expect(ours, 'the hooks file holds the named hook').toBeDefined()

    // 1. The recorded install's named hook is the one this install wrote.
    const home = w.ihome!.replace(/\\/g, '/')
    const here = JSON.parse(JSON.stringify(ours).split(home).join('/home/dev')) as unknown
    // The recording is Linux's. On Windows install writes the wrapper's .cmd
    // and no `exec`, which a .cmd cannot do (agyHookCommand); nothing else of
    // the named hook differs, so the recording is read in that form there.
    const recordedText = readFileSync(join(RECORDING, 'hooks-install.installer-hooks.json'), 'utf8')
    const recordedInstall = JSON.parse(process.platform === 'win32'
      ? recordedText.replace(/exec \\"(\/home\/dev\/\.claude\/hooks\/tc-agy)\\"/g, '\\"$1.cmd\\"')
      : recordedText) as Record<string, unknown>
    expect(Object.keys(recordedInstall), 'the recorded installer file holds the one named hook').toEqual([AGY_HOOK_NAME])
    expect(here, 'the named hook this install wrote is the named hook of the recorded run').toEqual(recordedInstall[AGY_HOOK_NAME])

    // 2. Both hooks fired for every event of the recorded run; the developer's
    //    own named hook is the one the workspace's file holds, in agy's shape.
    const fired = readFileSync(join(RECORDING, 'hooks-install.ndjson'), 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as Fired)
    expect(fired.map((f) => f.event)).toEqual(['SessionStart', 'PreInvocation', 'PostToolUse', 'PostInvocation', 'PreInvocation', 'PostInvocation', 'Stop'])
    const developer = JSON.parse(readFileSync(join(RECORDING, 'hooks-install.workspace-hooks.json'), 'utf8')) as Record<string, Record<string, unknown>>
    expect(Object.keys(developer)).toEqual(['devdump'])
    expect(Object.keys(developer['devdump']!).sort(), 'the developer\'s hook is wired for the events treecontext\'s is').toEqual(Object.keys(ours).sort())
    for (const f of fired) {
      expect(f.dump_hook, `the developer's hook fired at ${f.event}`).toBe('devdump')
      expect(f.payload['hookEventName'], 'the payload is the one the dump hook was handed').toBe(f.event)
      expect(f.treecontext_hook_log, `treecontext's hook fired at ${f.event}`).toContain('[hook] resolveDbPath')
    }

    // 3. agy's log: the two files loaded, and no line of a warning or an error naming a hook.
    const log = readFileSync(join(RECORDING, 'hooks-install.agy.log'), 'utf8').split('\n').filter((l) => l !== '')
    expect(log.filter((l) => /hooks_manager\.go.*loaded \d+ named hooks from \d+ hooks\.json file/.test(l)).map((l) => /loaded (\d+ named hooks from \d+ hooks\.json file\(s\))/.exec(l)![1])).toEqual(['1 named hooks from 1 hooks.json file(s)', '2 named hooks from 2 hooks.json file(s)'])
    expect(log.filter((l) => /^[EW]\d{4} /.test(l) && /hook/i.test(l)), 'a warning or error line naming a hook').toEqual([])
    expect(log.filter((l) => /command hook must specify/.test(l)), 'agy refused the hooks file').toEqual([])

    // 4. The recorded events, fed to the commands this install wrote.
    const unplace = placeBuiltPackage(w.ihome!)
    w.defer(unplace)
    const proj = realpathSync.native(mkdtempSync(join(tmpdir(), 'tc-agy-run-')))
    w.defer(() => rmSync(proj, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }))
    mkdirSync(join(proj, '.git'))
    const stagedNow = (): string[] => {
      const stores = existsSync(storesDirIn(w.ihome!)) ? readdirSync(storesDirIn(w.ihome!)) : []
      const rows: string[] = []
      for (const s of stores) {
        const db = new DatabaseSync(join(storesDirIn(w.ihome!), s, 'treecontext.db'), { readOnly: true })
        try { rows.push(...(db.prepare('SELECT role, tool_name FROM staging ORDER BY id').all() as Array<{ role: string; tool_name: string | null }>).map((r) => `${r.role}:${r.tool_name ?? ''}`)) } finally { db.close() }
      }
      return rows
    }
    let seen = 0
    for (const f of fired) {
      const command = commandsIn(ours[f.event]).find((c) => new RegExp(` ${f.event} --client agy$`).test(c))
      expect(command, `this install wrote a command for ${f.event}`).toBeDefined()
      // The recorded payload; only the places the world has moved.
      const payload = { ...f.payload, cwd: proj, workspacePaths: [proj], transcriptPath: join(w.ihome!, 'agy-transcripts', `${String(f.payload['conversationId'])}.jsonl`) }
      const r = spawnSync('sh', ['-c', command!], { input: JSON.stringify(payload), env: sandboxedSpawnEnv(w.ihome!), cwd: join(w.ihome!, '.gemini', 'config'), encoding: 'utf8', timeout: 60_000 })
      expect(r.status, `${command}: ${r.stderr}`).toBe(0)
      expect(r.stdout.trim(), 'a hook answers agy with an object at once').toBe('{}')
      const now = stagedNow()
      // What this build's hook staged for the event is what treecontext's hook staged when agy ran it.
      expect(now.slice(seen), `${f.event}: what the hook staged`).toEqual(stagedIn(f.treecontext_hook_log))
      seen = now.length
    }
    expect(seen, 'the run staged the prompt and the call').toBe(2)
  })
}
