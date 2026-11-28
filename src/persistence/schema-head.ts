/**
 * The schema this build writes, and the migration ladder for a hook that
 * needs it, without the ladder's graph (#65).
 *
 * The ladder (persistence/migrations.ts and migrations/index.ts) imports
 * every migration, and the late migrations import the runtime modules whose
 * constants and passes they apply (the workflow registry, the worker starts,
 * the run-by pass, the held-event ledger): loaded by every hook fire, it
 * was about half of what an ordinary fire loaded. A hook needs the ladder
 * only to bootstrap a fresh store (hooks/shared.ts bootstrapFreshStore), and
 * the head's number for its schema checks; so the number lives here, a
 * leaf, and the ladder is loaded where a fresh store is met.
 *
 * SCHEMA_HEAD must equal migrations/index.ts maxSupportedVersion: a new
 * migration raises both (tests/hooks/hook-imports.test.ts holds them
 * equal).
 */

/** The highest schema version this build understands (the ladder's head). */
export const SCHEMA_HEAD = 53

/** What a hook's bootstrap uses of the ladder. */
export interface HookLadder {
  ensureBaseSchema: typeof import('./migrations.js').ensureBaseSchema
  runMigrations: typeof import('./migrations.js').runMigrations
}

let provided: HookLadder | null = null

/** The ladder, once any module of this process has loaded it by import
 *  (migrations.ts provides itself as it loads), or null. */
export function providedLadder(): HookLadder | null { return provided }

/** Called by migrations.ts as it loads. */
export function provideLadder(l: HookLadder): void { provided = l }
