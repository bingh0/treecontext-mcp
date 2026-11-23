/**
 * The bindings as they lie on disk (D970 to D975): one file per binding in
 * the bindings directory beside the bindings file, and the frozen
 * bindings.json an older build wrote, read only for a fingerprint with no
 * file. Read and written here directly, never through bindings.ts, so a
 * test's view of the disk does not depend on the code it tests.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface DiskBinding { store: string; updatedAt: number; source: string; from?: string[]; [k: string]: unknown }

/** The bindings directory for a bindings file: `x.json` gives `x.d`. */
export function bindingsDirOf(file: string): string {
  return `${file.endsWith('.json') ? file.slice(0, -5) : file}.d`
}

/** Every binding file that parses, by fingerprint. */
export function bindingFiles(file: string): Record<string, DiskBinding> {
  const dir = bindingsDirOf(file)
  const out: Record<string, DiskBinding> = {}
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    if (!/^[0-9a-f]{16}\.json$/.test(name)) continue
    try { out[name.slice(0, 16)] = JSON.parse(readFileSync(join(dir, name), 'utf8')) as DiskBinding } catch { /* not a binding */ }
  }
  return out
}

/** bindings.json's entries, or none when it is absent or not a version-1 file. */
export function legacyBindings(file: string): Record<string, DiskBinding> {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as { version?: number; projects?: Record<string, DiskBinding> }
    return parsed.version === 1 && parsed.projects ? parsed.projects : {}
  } catch { return {} }
}

/** What a reader sees: each binding file, and bindings.json's entries for fingerprints with no file. */
export function allBindings(file: string): Record<string, DiskBinding> {
  const files = bindingFiles(file)
  const dir = bindingsDirOf(file)
  const out: Record<string, DiskBinding> = {}
  for (const [fp, e] of Object.entries(legacyBindings(file))) {
    if (!existsSync(join(dir, `${fp}.json`))) out[fp] = e
  }
  return { ...out, ...files }
}

/** Write one binding file, as a published binding looks. */
export function writeBindingFile(file: string, fp: string, entry: DiskBinding): string {
  const dir = bindingsDirOf(file)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, `${fp}.json`)
  writeFileSync(path, JSON.stringify({ version: 1, ...entry }) + '\n')
  return path
}

/** The bindings' bytes on disk: bindings.json and every name in the directory with its bytes. */
export function bindingsBytes(file: string): string {
  const parts: string[] = [existsSync(file) ? readFileSync(file, 'utf8') : '<no bindings.json>']
  const dir = bindingsDirOf(file)
  if (existsSync(dir)) {
    for (const name of readdirSync(dir).sort()) parts.push(`${name}\n${readFileSync(join(dir, name), 'utf8')}`)
  } else {
    parts.push('<no bindings directory>')
  }
  return parts.join('\n--\n')
}
