/**
 * The runtime import graph of src/, read from the source text alone: each
 * `import … from` and `export … from` of a relative `.js` path, never an
 * `import type` / `export type` or one whose every specifier is a type.
 * A conservative reading (an import used only as a type without saying so
 * still counts), the same on every tree it is given.
 */
import { posix } from 'node:path'

const FROM = /^\s*(import|export)\s+(type\s+)?([^;'"]*?)\s*from\s*['"]([^'"]+)['"]/gm
const BARE = /^\s*import\s+['"]([^'"]+)['"]/gm

function typeOnly(clause: string): boolean {
  const braces = clause.match(/^\{([\s\S]*)\}$/)
  if (!braces) return false
  const specs = braces[1]!.split(',').map((s) => s.trim()).filter(Boolean)
  return specs.length > 0 && specs.every((s) => s.startsWith('type '))
}

/** Each module's runtime imports, by path relative to the root (src/x.ts). */
export function importGraph(files: Map<string, string>): Map<string, string[]> {
  const graph = new Map<string, string[]>()
  for (const [file, text] of files) {
    const out = new Set<string>()
    const add = (spec: string): void => {
      if (!spec.startsWith('.')) return
      const target = posix.normalize(posix.join(posix.dirname(file), spec)).replace(/\.js$/, '.ts')
      if (files.has(target)) out.add(target)
    }
    for (const m of text.matchAll(FROM)) {
      if (m[2] || typeOnly(m[3]!.trim())) continue
      add(m[4]!)
    }
    for (const m of text.matchAll(BARE)) add(m[1]!)
    graph.set(file, [...out].sort())
  }
  return graph
}

/** The graph's cycles: each strongly connected component of two or more
 *  modules (or one that imports itself), its members sorted. */
export function importCycles(graph: Map<string, string[]>): string[][] {
  let index = 0
  const idx = new Map<string, number>()
  const low = new Map<string, number>()
  const stack: string[] = []
  const on = new Set<string>()
  const out: string[][] = []
  const visit = (v: string): void => {
    idx.set(v, index); low.set(v, index); index++
    stack.push(v); on.add(v)
    for (const w of graph.get(v) ?? []) {
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)) } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!))
    }
    if (low.get(v) === idx.get(v)) {
      const scc: string[] = []
      let w: string
      do { w = stack.pop()!; on.delete(w); scc.push(w) } while (w !== v)
      if (scc.length > 1 || (graph.get(v) ?? []).includes(v)) out.push(scc.sort())
    }
  }
  for (const v of [...graph.keys()].sort()) if (!idx.has(v)) visit(v)
  return out.sort((a, b) => a[0]!.localeCompare(b[0]!))
}
