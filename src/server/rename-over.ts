import { renameSync, unlinkSync } from 'node:fs'

/**
 * How long a refused rename waits before each further try, on Windows alone:
 * six tries over about half a second. A client reading its settings, or a
 * virus scanner, holds a file for a moment and lets it go.
 */
const RENAME_WAITS_MS: readonly number[] = [20, 40, 80, 160, 320]

/** What Windows answers while something holds one of the two files. */
const HELD_CODES = new Set(['EPERM', 'EACCES', 'EBUSY'])

/**
 * Give the temporary file `tmp` the name `file`, replacing what is there
 * (D1932). Node's rename replaces an existing file on Windows too
 * (MoveFileExW with MOVEFILE_REPLACE_EXISTING), so the old file is never
 * taken away first: where the rename is refused, on any system and after
 * every try, it is thrown, the old file is as it was and `tmp` is removed.
 */
export function renameOver(tmp: string, file: string): void {
  for (let tried = 0; ; tried++) {
    try {
      renameSync(tmp, file)
      return
    } catch (err) {
      const wait = process.platform === 'win32' && HELD_CODES.has((err as NodeJS.ErrnoException).code ?? '') ? RENAME_WAITS_MS[tried] : undefined
      if (wait === undefined) {
        try { unlinkSync(tmp) } catch { /* already gone, or held too */ }
        throw err
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait)
    }
  }
}
