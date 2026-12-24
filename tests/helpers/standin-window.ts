/**
 * One window of Claude Code, as a process (standins.ts `startClientWindow`,
 * whose table says what it stands in for): it starts the MCP server its
 * entry names and runs each hook command it is handed, all of them its own
 * children, the way the client starts them on this system.
 *
 * Told by lines of JSON on stdin, answering one line of JSON each on stdout:
 *  - `{ id, op: 'hook', command, payload, env }`: the command, through the
 *    shell the client runs it with, the payload on its stdin;
 *  - `{ id, op: 'mcp', message }`: one JSON-RPC message to the server, whole
 *    and unchanged; the reply is the server's message of the same id, or
 *    nothing for a notification;
 *  - `{ id, op: 'end' }`: the server's stdin closed, as a client closing
 *    does, and the server's exit waited for.
 * It reads no payload, writes nothing to the store, and decides nothing.
 */
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline'

interface Config {
  server: { command: string; args: string[] }
  /** The shell and its arguments a hook command follows (`/bin/sh -c`). */
  hookShell: { file: string; args: string[] }
  /** POSIX only: a shell that forks, left between this process and what it
   *  starts, as a `.cmd` wrapper's own cmd.exe is on Windows. */
  passingShell: boolean
}
const cfg = JSON.parse(process.argv[2]!) as Config
const win = process.platform === 'win32'
const say = (o: Record<string, unknown>): void => { process.stdout.write(`${JSON.stringify(o)}\n`) }
const quoted = (s: string): string => `'${s.replace(/'/g, `'\\''`)}'`

const server = cfg.passingShell
  ? spawn('/bin/sh', ['-c', `${[cfg.server.command, ...cfg.server.args].map(quoted).join(' ')}; exit $?`], { stdio: ['pipe', 'pipe', 'pipe'] })
  : spawn(win ? `"${cfg.server.command}"` : cfg.server.command, cfg.server.args, { stdio: ['pipe', 'pipe', 'pipe'], shell: win })
let serverStderr = ''
server.stderr!.on('data', (d: Buffer) => { serverStderr = (serverStderr + d.toString()).slice(-4000) })
let exited: number | null | undefined
const waiting = new Map<unknown, (message: unknown) => void>()
server.on('exit', (code) => {
  exited = code
  for (const answer of waiting.values()) answer({ exited: code, stderr: serverStderr })
  waiting.clear()
})
createInterface({ input: server.stdout! }).on('line', (line) => {
  let m: { id?: unknown }
  try { m = JSON.parse(line) as { id?: unknown } } catch { return }
  const answer = waiting.get(m.id)
  if (answer) { waiting.delete(m.id); answer(m) }
})

createInterface({ input: process.stdin }).on('line', (line) => {
  const o = JSON.parse(line) as { id: number; op: string; command?: string; payload?: string; env?: Record<string, string>; message?: { id?: unknown } }
  if (o.op === 'hook') {
    const command = cfg.passingShell ? `${o.command!.replace(/^\s*exec\s+/, '')}; exit $?` : o.command!
    const r = spawnSync(cfg.hookShell.file, [...cfg.hookShell.args, command], {
      input: o.payload!, encoding: 'utf8', timeout: 90_000,
      // Claude Code's own number, in every hook's environment (env-vars page).
      env: { ...process.env, ...o.env, CLAUDE_PID: String(process.pid) },
    })
    say({ id: o.id, status: r.status, stdout: r.stdout, stderr: r.stderr, ...(r.error ? { error: r.error.message } : {}) })
  } else if (o.op === 'mcp') {
    if (exited !== undefined) { say({ id: o.id, reply: { exited, stderr: serverStderr } }); return }
    if (o.message!.id !== undefined) waiting.set(o.message!.id, (reply) => say({ id: o.id, reply }))
    server.stdin!.write(`${JSON.stringify(o.message)}\n`)
    if (o.message!.id === undefined) say({ id: o.id, reply: null })
  } else {
    const done = (): void => { say({ id: o.id, exited: exited ?? null }); process.exit(0) }
    if (exited !== undefined) done()
    else { server.once('exit', done); server.stdin!.end() }
  }
})
