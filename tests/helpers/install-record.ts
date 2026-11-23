/**
 * Install's record as it lies on disk (D976): a small SQLite database,
 * `~/.treecontext/install-state.db`, one row holding the record's JSON.
 * Read and written here directly, never through install-state.ts, so a
 * test's view of the record does not depend on the code it tests.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const recordPath = (home: string): string => join(home, '.treecontext', 'install-state.db')
export const legacyRecordPath = (home: string): string => join(home, '.treecontext', 'install-state.json')
export const recordMarkPath = (home: string): string => join(home, '.treecontext', 'install-state.made')

/** A home with no record at all, as before any install: the database and its mark gone. */
export function forgetRecord(home: string): void {
  rmSync(recordPath(home), { force: true })
  rmSync(recordMarkPath(home), { force: true })
}

/** The record's JSON, or null when there is no record yet. */
export function readRecord<T = Record<string, unknown>>(home: string): T | null {
  const file = recordPath(home)
  if (!existsSync(file)) return null
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const row = db.prepare('SELECT doc FROM record WHERE id = 1').get() as { doc: string } | undefined
    return row ? JSON.parse(row.doc) as T : null
  } finally {
    db.close()
  }
}

/** Replace the record with `state`, as a record install wrote. */
export function writeRecord(home: string, state: unknown): void {
  mkdirSync(join(home, '.treecontext'), { recursive: true })
  const db = new DatabaseSync(recordPath(home))
  try {
    db.exec('PRAGMA journal_mode = DELETE')
    db.exec('CREATE TABLE IF NOT EXISTS record (id INTEGER PRIMARY KEY CHECK (id = 1), doc TEXT NOT NULL, imported_from TEXT, legacy TEXT)')
    db.prepare('INSERT INTO record (id, doc) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET doc = excluded.doc').run(JSON.stringify(state))
  } finally {
    db.close()
  }
}

/** A record database that is not one. */
export function corruptRecord(home: string, bytes = 'these bytes are not a database, not even its header'): void {
  mkdirSync(join(home, '.treecontext'), { recursive: true })
  writeFileSync(recordPath(home), bytes)
}

/** A record database whose row is not a record. */
export function corruptRecordRow(home: string, text = '{"toolApprovals": {"off": {"claude"'): void {
  writeRecord(home, {})
  const db = new DatabaseSync(recordPath(home))
  try { db.prepare('UPDATE record SET doc = ? WHERE id = 1').run(text) } finally { db.close() }
}
