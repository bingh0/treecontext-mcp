import { describe, it } from 'vitest'

/**
 * POSIX-only gate for claims Windows genuinely cannot answer: file-mode and
 * symlink assertions (Node on Windows reports `mode & 0o777 === 0o666`
 * regardless of chmod, because NTFS has no POSIX permission bits), and tests
 * that execute an emitted /bin/bash script or a version-manager layout Windows
 * does not use. Skip those rather than weaken the assertion everywhere.
 *
 * Use this rather than an `if (process.platform === 'win32') return` inside the
 * test body. An early return reports a PASS, so a claim Windows never checked
 * looks identical to one it satisfied — which is how three win32 gates went
 * five releases being read as coverage. A skip is visible in the count and has
 * to be justified; a silent pass is not and does not.
 */
const isWin = process.platform === 'win32'

// Explicit annotations: the inferred type reaches names inside vitest's
// runner bundle that the declaration emitter cannot spell (TS4023). The
// `.skip` branch's type is the annotation because it is the narrower of the
// two — both `describe` and `describe.skip` satisfy it.
export const describePosix: typeof describe.skip = isWin ? describe.skip : describe
export const itPosix: typeof it.skip = isWin ? it.skip : it

/** How many seconds after the moment a test gave a hook the store may hold
 *  for it, where the hook's clock must run (TC_HOOK_CLOCK_AT without
 *  TC_HOOK_CLOCK_FROZEN). A test that names a moment freezes the hook clock
 *  and asserts the moment exactly (D1713); the running clock stays only
 *  where a hook meets a locked store, because a hook waits on a lock until a
 *  deadline it reads from Date.now, and a frozen clock never reaches it. A
 *  running clock reads later by the time the hook took from its receipt:
 *  under a second on a developer's machine, and seen past two on a hosted
 *  runner (the release matrix of 2026-11-30: 2.3 s on Windows, 1.005 s where
 *  one was allowed on macOS). A moment written at the wrong time is off by
 *  minutes or hours, so the wider bound on a runner still tells it. One
 *  shared value: the outage steps' own copy (1 s, 8 s on a runner) is this. */
export const MOMENT_SLACK_S = process.env['CI'] ? 8 : 1

/** The margin, in ms, a test of a bounded wait adds to the bound it asserts. The bound guards a wait that has
 *  no bound at all (a fresh 7 s behind a connection that has 500 ms left), so what it must tell apart is
 *  seconds from sub-second, not the exact oversleep. Locally the margin stays the 400 ms the tests were
 *  written with; on a hosted runner a loaded machine stretches a real wait by more than that (macOS CI run
 *  47064386507: 1012 ms against a 1000 ms bound). */
export const HOOK_WAIT_MARGIN_MS = process.env['CI'] ? 1500 : 400
