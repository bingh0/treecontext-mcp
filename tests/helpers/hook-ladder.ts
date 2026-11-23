/**
 * The migration ladder, loaded in every in-process test file (#65). A hook
 * loads the ladder only where it meets a store below this build's schema
 * (hooks/shared.ts hookLadder): a module this process already loaded, else
 * a synchronous require of the module beside it, which the built hooks and
 * a TypeScript child (tsx) resolve but vitest's in-process module runner
 * does not. Importing it here provides it (persistence/schema-head.ts), so
 * an in-process caller of openHookDb bootstraps a fresh store as a hook
 * process does. Spawned hooks never see this file.
 */
import '../../src/persistence/migrations.js'
