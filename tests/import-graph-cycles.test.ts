/**
 * No runtime import cycle in src/ that f3dd1ca (the commit before the fork
 * unit) did not have. tests/import-cycles.test.ts loads fourteen modules
 * first and starts four CLI commands; this reads the whole graph from the
 * source text (tests/helpers/import-graph.ts) and holds every edge that
 * lies on a cycle to the edges that lay on one at f3dd1ca, so a new cycle,
 * or a new edge inside an old one, fails here by name.
 */
import { describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { importCycles, importGraph } from './helpers/import-graph.js'

/** The edges on a cycle at f3dd1ca: three strongly connected components,
 *  computed once with `git show f3dd1ca:<file>` over every src/ module. */
const BASELINE_CYCLE_EDGES = [
  'src/field-check.ts -> src/handoff.ts',
  'src/handoff.ts -> src/run-read.ts',
  'src/handoff.ts -> src/workflow-handoff.ts',
  'src/run-read.ts -> src/worker-starts.ts',
  'src/worker-starts.ts -> src/field-check.ts',
  'src/workflow-handoff.ts -> src/run-read.ts',
  'src/hooks/codex-calls.ts -> src/hooks/post-tool-use.ts',
  'src/hooks/post-tool-use.ts -> src/hooks/codex-calls.ts',
  'src/server/agy-hooks.ts -> src/server/codex-hooks.ts',
  'src/server/agy-hooks.ts -> src/server/installer.ts',
  'src/server/codex-hooks.ts -> src/server/installer.ts',
  'src/server/installer.ts -> src/server/agy-hooks.ts',
  'src/server/installer.ts -> src/server/codex-hooks.ts',
]

function sources(dir: string, out = new Map<string, string>()): Map<string, string> {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) sources(p, out)
    else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) out.set(relative(process.cwd(), p).split(sep).join('/'), readFileSync(p, 'utf8'))
  }
  return out
}

function cycleEdges(files: Map<string, string>): string[] {
  const graph = importGraph(files)
  return importCycles(graph).flatMap((c) => c.flatMap((a) => graph.get(a)!.filter((b) => c.includes(b)).map((b) => `${a} -> ${b}`))).sort()
}

describe('the runtime import graph of src/', () => {
  it('has no edge on a cycle that f3dd1ca did not have', () => {
    const files = sources(join(process.cwd(), 'src'))
    expect(files.size).toBeGreaterThan(100)
    expect(cycleEdges(files).filter((e) => !BASELINE_CYCLE_EDGES.includes(e))).toEqual([])
  })

  it('reads a cycle, and skips type-only imports (the reader\'s control)', () => {
    const files = new Map([
      ['src/a.ts', "import { b } from './b.js'\nexport const a = 1\n"],
      ['src/b.ts', "import { type A } from './a.js'\nimport type { C } from './c.js'\nexport { c } from './c.js'\nexport const b = 2\n"],
      ['src/c.ts', "import {\n  a,\n  type X,\n} from './a.js'\nexport const c = a\n"],
    ])
    expect(cycleEdges(files)).toEqual(['src/a.ts -> src/b.ts', 'src/b.ts -> src/c.ts', 'src/c.ts -> src/a.ts'])
    files.set('src/c.ts', "import { type X } from './a.js'\nexport const c = 3\n")
    expect(cycleEdges(files)).toEqual([])
  })
})
