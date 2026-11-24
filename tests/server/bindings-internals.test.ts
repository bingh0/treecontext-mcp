/**
 * Bindings-machinery unit pins — functions, not scenarios. Relocated
 * byte-for-byte from the old store-bindings vitest-cucumber binding
 * when the feature converted to gnt (executor-migration Phase 2,
 * 2026-08-26; the stores-merge-internals precedent): these pins are
 * feature-independent library contracts, not steps of any scenario.
 *
 * TREECONTEXT_BINDINGS_FILE is the sanctioned sandbox seam — bindings.ts
 * reads it per call, so no import-order dance is needed.
 */
import {
  mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync, chmodSync, symlinkSync, statSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, describe, it } from 'vitest'

import { SAFE_STORE_RE } from '../../src/tools/store-name.js'
import { resolveStoreName, repointBindings, identityEnv, frozenBindingsChange, looseBindingsDirMode } from '../../src/server/bindings.js'
import { itPosix } from '../helpers/platform.js'
import { allBindings, bindingFiles, bindingsDirOf, writeBindingFile } from '../helpers/bindings-dir.js'

// ── Read failure is not corruption (F review 2026-08-15) ─────────────
// EACCES on a healthy machine-wide bindings.json must never side-file
// or rewrite it: resolution continues unpersisted. POSIX-only — chmod
// carries no meaning on Windows, and root would bypass it anyway.

itPosix('an unreadable bindings file is neither side-filed nor rewritten', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tc-bindings-eacces-'))
  const bindingsPath = join(dir, 'bindings.json')
  const proj = join(dir, 'proj')
  mkdirSync(proj)
  const prev = process.env['TREECONTEXT_BINDINGS_FILE']
  process.env['TREECONTEXT_BINDINGS_FILE'] = bindingsPath
  try {
    const healthy = JSON.stringify({
      version: 1,
      projects: { feedfacecafef00d: { store: 'neighbor-store', updatedAt: 1, source: 'path' } },
    })
    writeFileSync(bindingsPath, healthy)
    chmodSync(bindingsPath, 0o000)

    const resolved = resolveStoreName(proj)
    expect(resolved.storeName).toMatch(SAFE_STORE_RE)

    chmodSync(bindingsPath, 0o600)
    expect(existsSync(`${bindingsPath}.corrupt`)).toBe(false)
    expect(readFileSync(bindingsPath, 'utf8')).toBe(healthy)
    // It may hold this project's binding: nothing is published beside it either.
    expect(existsSync(bindingsDirOf(bindingsPath))).toBe(false)
  } finally {
    if (prev === undefined) delete process.env['TREECONTEXT_BINDINGS_FILE']
    else process.env['TREECONTEXT_BINDINGS_FILE'] = prev
    rmSync(dir, { recursive: true, force: true })
  }
})

// ── repointBindings preserves and reports honestly (B3/B4) ───────────

describe('repointBindings', () => {
  let dir: string
  let bindingsPath: string
  let prev: string | undefined

  const use = (fn: () => void): void => {
    dir = mkdtempSync(join(tmpdir(), 'tc-repoint-'))
    bindingsPath = join(dir, 'bindings.json')
    prev = process.env['TREECONTEXT_BINDINGS_FILE']
    process.env['TREECONTEXT_BINDINGS_FILE'] = bindingsPath
    try { fn() } finally {
      if (prev === undefined) delete process.env['TREECONTEXT_BINDINGS_FILE']
      else process.env['TREECONTEXT_BINDINGS_FILE'] = prev
      rmSync(dir, { recursive: true, force: true })
    }
  }

  it('B3: a bystander entry with an unsafe store name survives the repoint', () => {
    use(() => {
      // The bystander's store name has a space — validProjects would DROP
      // it on read. The old repoint read through that filter and persisted
      // the filtered map, deleting the bystander for good. It must survive.
      const file = {
        version: 1,
        anUnknownTopLevelField: { keep: 'me' },
        projects: {
          aaaaaaaaaaaaaaaa: { store: 'src', updatedAt: 1, source: 'path' },
          bbbbbbbbbbbbbbbb: { store: 'has a space', updatedAt: 2, source: 'git', extra: 'field' },
        },
      }
      writeFileSync(bindingsPath, JSON.stringify(file, null, 2) + '\n')

      const before = readFileSync(bindingsPath, 'utf8')
      const res = repointBindings('src', 'dst')
      expect(res).toEqual({ changed: 1, persisted: true, health: 'ok' })

      // The target moved, as its own file, every field carried…
      expect(bindingFiles(bindingsPath)).toEqual({
        aaaaaaaaaaaaaaaa: { version: 1, store: 'dst', updatedAt: 1, source: 'path' },
      })
      // …the unsafe-named bystander is still read from bindings.json as it
      // was, and that file, unknown fields and all, is never written.
      expect(allBindings(bindingsPath).bbbbbbbbbbbbbbbb).toEqual({
        store: 'has a space', updatedAt: 2, source: 'git', extra: 'field',
      })
      expect(readFileSync(bindingsPath, 'utf8')).toBe(before)
      // Running it again finds nothing more to move.
      expect(repointBindings('src', 'dst')).toEqual({ changed: 0, persisted: true, health: 'ok' })
    })
  })

  it('B4: a corrupt bindings file warns and does not claim success', () => {
    use(() => {
      writeFileSync(bindingsPath, '{ these bytes are not JSON')
      const res = repointBindings('src', 'dst')
      // Distinct from "read ok, nothing matched": persisted is false and
      // the health names the failure, so the CLI can WARN rather than say
      // "no binding names src".
      expect(res.persisted).toBe(false)
      expect(res.changed).toBe(0)
      expect(res.health).toBe('corrupt')
      // The corrupt file is left exactly as it was — repoint never touched it.
      expect(readFileSync(bindingsPath, 'utf8')).toBe('{ these bytes are not JSON')
    })
  })

  it('a binding file a repoint cannot read is counted, and the repoint does not claim success', () => {
    use(() => {
      writeBindingFile(bindingsPath, 'cccccccccccccccc', { store: 'src', updatedAt: 1, source: 'path' })
      const bad = writeBindingFile(bindingsPath, 'dddddddddddddddd', { store: 'x', updatedAt: 1, source: 'path' })
      writeFileSync(bad, '{ not json')
      const res = repointBindings('src', 'dst')
      expect(res).toEqual({ changed: 1, persisted: false, health: 'corrupt', unreadable: 1 })
      expect(readFileSync(bad, 'utf8')).toBe('{ not json')
      expect(bindingFiles(bindingsPath)['cccccccccccccccc']!.store).toBe('dst')
    })
  })

  it('a bindings directory that is a symlink is not repointed through', () => {
    use(() => {
      const elsewhere = join(dir, 'elsewhere')
      mkdirSync(elsewhere)
      writeFileSync(join(elsewhere, 'eeeeeeeeeeeeeeee.json'), JSON.stringify({ version: 1, store: 'src', updatedAt: 1, source: 'path' }))
      symlinkSync(elsewhere, bindingsDirOf(bindingsPath))
      expect(repointBindings('src', 'dst')).toEqual({ changed: 0, persisted: false, health: 'symlink' })
      expect(JSON.parse(readFileSync(join(elsewhere, 'eeeeeeeeeeeeeeee.json'), 'utf8')).store).toBe('src')
    })
  })

  it('a binding file of a future version is never rewritten as version 1: counted as one the repoint could not read', () => {
    use(() => {
      const future = writeBindingFile(bindingsPath, 'ffffffffffffff01', { store: 'src', updatedAt: 1, source: 'path' })
      writeFileSync(future, JSON.stringify({ version: 2, store: 'src', shape: 'newer' }))
      writeBindingFile(bindingsPath, 'ffffffffffffff02', { store: 'src', updatedAt: 1, source: 'path' })
      expect(repointBindings('src', 'dst')).toEqual({ changed: 1, persisted: false, health: 'corrupt', unreadable: 1 })
      expect(JSON.parse(readFileSync(future, 'utf8'))).toEqual({ version: 2, store: 'src', shape: 'newer' })
    })
  })

  it('a key of bindings.json that is no fingerprint never becomes a file name', () => {
    use(() => {
      writeFileSync(bindingsPath, JSON.stringify({ version: 1, projects: { '../../escape': { store: 'src', updatedAt: 1, source: 'path' }, aaaaaaaaaaaaaaab: { store: 'src', updatedAt: 1, source: 'path' } } }))
      expect(repointBindings('src', 'dst')).toEqual({ changed: 1, persisted: true, health: 'ok' })
      expect(Object.keys(bindingFiles(bindingsPath))).toEqual(['aaaaaaaaaaaaaaab'])
      expect(existsSync(join(dir, '..', 'escape.json'))).toBe(false)
    })
  })

  it('a damaged binding file answers from bindings.json before a fresh store is derived, and the entry is published over it', () => {
    use(() => {
      const proj = join(dir, 'proj')
      mkdirSync(proj)
      const derived = resolveStoreName(proj).storeName
      const fp = Object.keys(bindingFiles(bindingsPath))[0]!
      const path = writeBindingFile(bindingsPath, fp, { store: 'x', updatedAt: 1, source: 'path' })
      writeFileSync(path, JSON.stringify({ version: 1, store: 'has a space' }))
      writeFileSync(bindingsPath, JSON.stringify({ version: 1, projects: { [fp]: { store: 'older-store', updatedAt: 1, source: 'path' } } }))
      expect(resolveStoreName(proj).storeName).toBe('older-store')
      expect(bindingFiles(bindingsPath)[fp]!.store).toBe('older-store')
      expect(derived).not.toBe('older-store')
    })
  })

  it('bindings.json written again after this build first read it is named, fingerprint by fingerprint (D975)', () => {
    use(() => {
      writeFileSync(bindingsPath, JSON.stringify({ version: 1, projects: { aaaaaaaaaaaaaaa1: { store: 'one', updatedAt: 1, source: 'path' } } }))
      const proj = join(dir, 'proj')
      mkdirSync(proj)
      resolveStoreName(proj)
      expect(frozenBindingsChange()).toBeNull()
      // An older treecontext binds a project and repoints the first.
      writeFileSync(bindingsPath, JSON.stringify({ version: 1, projects: { aaaaaaaaaaaaaaa1: { store: 'two', updatedAt: 2, source: 'path' }, aaaaaaaaaaaaaaa2: { store: 'three', updatedAt: 2, source: 'git' } } }))
      expect(frozenBindingsChange()?.changed).toEqual([
        { fingerprint: 'aaaaaaaaaaaaaaa1', store: 'two', shadowed: false },
        { fingerprint: 'aaaaaaaaaaaaaaa2', store: 'three', shadowed: false },
      ])
    })
  })

  it('the frozen copy is the first read, kept through this build\'s later publishes (D975)', () => {
    use(() => {
      writeFileSync(bindingsPath, JSON.stringify({ version: 1, projects: { aaaaaaaaaaaaaaa1: { store: 'one', updatedAt: 1, source: 'path' } } }))
      const a = join(dir, 'a')
      const b = join(dir, 'b')
      mkdirSync(a)
      mkdirSync(b)
      resolveStoreName(a)
      // An older build writes the file; then this build publishes another binding.
      writeFileSync(bindingsPath, JSON.stringify({ version: 1, projects: { aaaaaaaaaaaaaaa1: { store: 'two', updatedAt: 2, source: 'path' } } }))
      resolveStoreName(b)
      expect(frozenBindingsChange()?.changed).toEqual([{ fingerprint: 'aaaaaaaaaaaaaaa1', store: 'two', shadowed: false }])
    })
  })

  it('B-1.5: a repoint as the first write of this build keeps the frozen copy: an older build writing afterwards is named (D979)', () => {
    use(() => {
      writeFileSync(bindingsPath, JSON.stringify({ version: 1, projects: { '1111111111111111': { store: 'src-store', updatedAt: 1, source: 'path' } } }))
      expect(repointBindings('src-store', 'dst-store')).toEqual({ changed: 1, persisted: true, health: 'ok' })
      writeFileSync(bindingsPath, JSON.stringify({ version: 1, projects: {
        '1111111111111111': { store: 'src-store', updatedAt: 1, source: 'path' },
        '2222222222222222': { store: 'old-build-store', updatedAt: 2, source: 'path' },
      } }))
      expect(frozenBindingsChange()?.changed).toEqual([{ fingerprint: '2222222222222222', store: 'old-build-store', shadowed: false }])
    })
  })

  itPosix('a bindings directory another user can write is named with its mode, and left as it is', () => {
    use(() => {
      writeBindingFile(bindingsPath, 'aaaaaaaaaaaaaaa3', { store: 'x', updatedAt: 1, source: 'path' })
      expect(looseBindingsDirMode()).toBeNull()
      chmodSync(bindingsDirOf(bindingsPath), 0o777)
      expect(looseBindingsDirMode()).toEqual({ dir: bindingsDirOf(bindingsPath), mode: 0o777 })
      resolveStoreName(dir)
      expect(statSync(bindingsDirOf(bindingsPath)).mode & 0o777).toBe(0o777)
    })
  })

  it('an absent bindings file is nothing to repoint, not a failure', () => {
    use(() => {
      const res = repointBindings('src', 'dst')
      expect(res).toEqual({ changed: 0, persisted: true, health: 'absent' })
    })
  })
})

// ── M7: identity git runs must not suppress global/system config ─────

describe('identityEnv', () => {
  it('scrubs every GIT_* variable but leaves config scope alone (M7)', () => {
    const saved = { count: process.env['GIT_CONFIG_COUNT'], glob: process.env['GIT_CONFIG_GLOBAL'] }
    try {
      process.env['GIT_CONFIG_COUNT'] = '1'
      const env = identityEnv()
      // S2's carriers are all GIT_* env vars, and every one is removed.
      expect(env['GIT_CONFIG_COUNT']).toBeUndefined()
      // But global/system config is NOT pinned to /dev/null: doing so would
      // strip safe.directory and break rev-parse on a root-owned or
      // bind-mounted repo, degrading identity git→path and minting a fresh
      // store — the exact defect this program exists to kill.
      expect(env['GIT_CONFIG_GLOBAL']).toBeUndefined()
      expect(env['GIT_CONFIG_NOSYSTEM']).toBeUndefined()
    } finally {
      if (saved.count === undefined) delete process.env['GIT_CONFIG_COUNT']
      else process.env['GIT_CONFIG_COUNT'] = saved.count
      if (saved.glob === undefined) delete process.env['GIT_CONFIG_GLOBAL']
      else process.env['GIT_CONFIG_GLOBAL'] = saved.glob
    }
  })
})
