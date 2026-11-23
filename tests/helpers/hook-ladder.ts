/**
 * The migration ladder, loaded in every in-process test file (#65). A hook
 * loads the ladder only where it meets a store below this build's schema
 * (hooks/shared.ts hookLadder): a module this process already loaded, else
 * a synchronous require of the module beside it, which the built hooks and
 * a TypeScript child (tsx) resolve but vitest's in-process module runner
 * does not. Importing it here provides it (persistence/schema-head.ts), so
 * an in-process caller of openHookDb bootstraps a fresh store as a hook
 * process does. Spawned hooks never see this file.
 *
 * WHEN it loads matters. The ladder's graph holds src/debug.ts, whose
 * LOGS_DIR freezes from homedir() as the module loads. A static import
 * here ran before the test file's own first line, so every file that
 * redirects its home and then imports src (debug-fatal, doctor-store-schema,
 * log-rotation and the rest) got a debug module frozen at the developer's
 * REAL home: their crash records landed in the real ~/.treecontext/logs and
 * the doctor rows read them back (found by the suite of the fifth pass's
 * merge, 2026-11-23). So the load waits for beforeAll, which runs after the
 * test file's top level (its redirect and its dynamic imports), and where
 * debug.ts is still not loaded by then it loads under a throwaway home,
 * never the real one: a file that redirects later than that fails loudly
 * on its own assertions instead of writing into the developer's profile.
 */
import { beforeAll, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { redirectHome } from './home.js'

let throwaway: string | null = null

beforeAll(async () => {
  throwaway = mkdtempSync(join(tmpdir(), 'tc-ladder-home-'))
  const restore = redirectHome(throwaway)
  try {
    await import('../../src/persistence/migrations.js')
  } finally {
    restore()
  }
})

afterAll(() => {
  if (throwaway) rmSync(throwaway, { recursive: true, force: true })
})
