/**
 * Where a session runs, as git reports it (D190, D167): the hook reads it
 * for the payload's cwd and registers it, so self is recovered from the
 * directory a session runs in, never from its process.
 *
 * The roots come from the same vetted probe store resolution uses
 * (bindings.ts gitRoots: one rev-parse, offsets resolved against the
 * physical cwd, a toplevel that does not contain the cwd distrusted), and a
 * checkout is a LINKED worktree only on git's full worktree signature
 * (primaryRepoRoot), so a hand-written `.git` file cannot pose as one, and
 * read through the binding's own resolution (resolvedGitRoots, D419). The
 * branch is one more rev-parse. Outside git, every field but the directory
 * is null.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import { resolvedGitRoots, primaryRepoRoot, identityEnv } from '../server/bindings.js'
import type { GitSelf } from '../persistence/session-registry.js'

export function gitSelfOf(cwd: string): GitSelf {
  // The one resolution the store binding reads (D419): where a `.git` file
  // git cannot read stops git's discovery below the checkout, git is asked
  // again from the repository the binding found, so a session is never
  // placed in a lane other than the one its store was bound through.
  const { roots, from } = resolvedGitRoots(cwd)
  if (!roots) return { worktree: null, branch: null, cwd, toplevel: null, commonDir: null }
  const primary = primaryRepoRoot(roots.toplevel, roots.gitDir, roots.commonDir, roots.backPointerRoot)
  let branch: string | null = null
  try {
    branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
      cwd: from, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], env: identityEnv(), timeout: 2000,
    }).trim() || null
  } catch { /* an unborn branch or no HEAD: the branch stays unknown */ }
  // A detached HEAD names no branch: rev-parse says the literal "HEAD".
  if (branch === 'HEAD') branch = null
  return {
    worktree: primary !== roots.toplevel ? basename(roots.toplevel) : null,
    branch,
    cwd,
    toplevel: roots.toplevel,
    commonDir: roots.commonDir,
  }
}

const realOr = (path: string): string => {
  try { return realpathSync.native(path) } catch { return path }
}

/**
 * D1884: whether Claude Code keeps the session in the checkout `self` was
 * read in. The client writes a session's transcript in a folder named for
 * the directory the session is in, each character that is no ASCII letter or
 * digit a dash. The folder follows the session when the client itself moves
 * it (its EnterWorktree and ExitWorktree tools, `/cd`) and stays when a
 * command of the agent's changes directory, or when a subagent works
 * elsewhere. One move of the client's it does not follow: into a worktree a
 * `WorktreeCreate` hook of the developer's made (recorded on 2.1.358; its
 * worktrees page says the transcript follows into one "that Claude Code
 * created with git"). That reads here as a `cd` does, so such a session stays
 * registered where it started until Claude Code is started inside the
 * worktree; the client names the move in the results of those two tools,
 * which no hook here reads for a session's place.
 * The folder is read against each directory from the event's own up to its
 * checkout's top, never above it: a worktree under the main checkout is not
 * the main checkout. No match says nothing of where the session is: a path so
 * long that the client shortens the name, a directory of the checkout beside
 * the one the session started in, another client's transcript, or a session
 * whose worktree was removed: the client goes on in the main checkout and
 * leaves the transcript where it was (recorded on 2.1.358; checkoutStands).
 */
export function clientKeepsSessionIn(self: Pick<GitSelf, 'cwd' | 'toplevel'>, transcriptPath: unknown): boolean {
  if (typeof transcriptPath !== 'string') return false
  const folder = transcriptPath.split(/[\\/]/).at(-2) ?? ''
  if (folder === '') return false
  const named = (dir: string): boolean => {
    const name = dir.replace(/[^a-zA-Z0-9]/g, '-')
    return process.platform === 'win32' ? name.toLowerCase() === folder.toLowerCase() : name === folder
  }
  const top = realOr(self.toplevel ?? self.cwd)
  for (let dir = self.cwd; ;) {
    const real = realOr(dir)
    const below = relative(top, real)
    if (below === '..' || below.startsWith(`..${sep}`) || isAbsolute(below)) return false
    if (named(dir) || named(real)) return true
    const parent = dirname(dir)
    if (parent === dir) return false
    dir = parent
  }
}

/** Whether two registrations name one checkout: the same git top level, or
 *  none for both (outside git). */
export function sameCheckout(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return a === b
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

/** D1884: whether the checkout a session is registered in is still there: its
 *  top still holds a `.git`, a directory or a worktree's file. A directory
 *  left behind by a removed worktree (build output) is no checkout. A
 *  registration outside git names no checkout that could be gone. */
export function checkoutStands(toplevel: string | null): boolean {
  return toplevel === null || existsSync(join(toplevel, '.git'))
}
