/**
 * A scenario's temp directory taken away at its end, and where that fails,
 * why: on Windows a directory a live process holds (its working directory,
 * an open file) cannot be removed (EPERM, EBUSY), and the error alone does
 * not say which process. The 0.1.0-beta.5 Windows matrix failed one
 * scenario so (journal-orchestration, "a recovery snapshot an earlier
 * treecontext wrote ..."), its assertions all passed; whether the holder is
 * a test's own child or a treecontext process outliving its session decides
 * whether it is a test's leak or the product's. The failure stays a
 * failure; its message carries what is left in the directory and the
 * processes running then, with this test process's id, so the next run's
 * log names the holder.
 */
import { readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

export function removeOrSayWhy(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  } catch (err) {
    throw new Error(`${err instanceof Error ? err.message : String(err)}\n${holdersOf(dir)}`, { cause: err })
  }
}

const MAX_LEFT = 40
const MAX_PROCESS_TEXT = 8_000

function holdersOf(dir: string): string {
  const left: string[] = []
  const walk = (d: string, depth: number): void => {
    if (left.length >= MAX_LEFT || depth > 4) return
    let entries
    try { entries = readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (left.length >= MAX_LEFT) return
      const p = join(d, e.name)
      left.push(p.slice(dir.length + 1) + (e.isDirectory() ? '/' : ''))
      if (e.isDirectory()) walk(p, depth + 1)
    }
  }
  walk(dir, 0)
  // Windows: each node, shell and cmd process with its parent and command
  // line (Get-CimInstance; wmic is gone from current Windows). Elsewhere ps.
  const r = process.platform === 'win32'
    ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process | Where-Object { $_.Name -in @('node.exe','cmd.exe','sh.exe','bash.exe','conhost.exe') } | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.Name) $($_.CommandLine)\" }"],
      { encoding: 'utf8', timeout: 30_000 })
    : spawnSync('ps', ['-eo', 'pid,ppid,args'], { encoding: 'utf8', timeout: 30_000 })
  const procs = (r.stdout ?? '').trim() || `(could not list: ${r.error?.message ?? r.stderr ?? 'no output'})`
  return [
    `left in ${dir} (up to ${MAX_LEFT}): ${left.length === 0 ? 'nothing' : left.join(', ')}`,
    `this test process: ${process.pid}; processes running (pid, parent, name or args):`,
    procs.length > MAX_PROCESS_TEXT ? `${procs.slice(0, MAX_PROCESS_TEXT)}\n…` : procs,
  ].join('\n')
}
