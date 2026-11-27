// What a mutation row's target depends on, beyond the target file itself.
// Used by scripts/mutation-check.mjs for `--changed` and for the stamp of its
// cache of rows already RED.
//
//   - a charter shard (tests/journal/shards/<feature>.test.ts) depends on the
//     step files it imports (tests/journal/steps/*.steps.ts) and on the
//     harness files it imports directly (tests/journal/*.ts, e.g. shard.ts);
//   - a design-tier target (tests/features-design/*.test.ts, or any test that
//     imports a steps file from a `steps` folder) depends likewise on its steps;
//   - every step file so found depends on the harness files under
//     tests/journal/ it imports directly (world.ts, standins.ts ...).
// One hop each; imports of src/ are not followed (a row's own source file is
// already part of its selection and its stamp).
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'

const IMPORT = /(?:^|\n)\s*(?:import|export)\s[^'"`;]*?from\s*['"](\.[^'"]+)['"]|(?:^|\n)\s*import\s*['"](\.[^'"]+)['"]/g

/** Repo-relative paths of the relative imports of a TypeScript file that exist on disk. */
export function relativeImports(file) {
  if (!existsSync(file)) return []
  const src = readFileSync(file, 'utf8')
  const found = []
  for (const m of src.matchAll(IMPORT)) {
    const spec = m[1] ?? m[2]
    const base = normalize(join(dirname(file), spec)).replaceAll('\\', '/')
    for (const cand of [base.replace(/\.js$/, '.ts'), base + '.ts', base]) {
      if (existsSync(cand) && /\.(ts|mjs|js)$/.test(cand)) { found.push(cand); break }
    }
  }
  return found
}

const isStepsFile = (f) => /^tests\/(?:journal\/)?steps\/[^/]+\.ts$/.test(f)
const isHarness = (f) => /^tests\/journal\/[^/]+\.ts$/.test(f)

/** The files a target test depends on besides itself, sorted, repo-relative. */
export function targetDependencies(test) {
  const deps = new Set()
  const isShard = /^tests\/journal\/shards\/[^/]+\.test\.ts$/.test(test)
  for (const f of relativeImports(test)) {
    if (isStepsFile(f) || (isShard && isHarness(f))) deps.add(f)
  }
  for (const s of [...deps].filter(isStepsFile)) {
    for (const f of relativeImports(s)) if (isHarness(f)) deps.add(f)
  }
  deps.delete(test)
  return [...deps].sort()
}
