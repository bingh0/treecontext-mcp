// A lock taken at a chosen moment inside a hook process: loaded with
// `--import` (through NODE_OPTIONS) where TC_LOCK_AFTER_SQL is set, it lets
// the first statement whose SQL matches that pattern run and land, and then
// takes the store's write lock (BEGIN IMMEDIATE) on a second connection to
// TC_LOCK_DB, held until the hook process exits. So the hook's writes up to
// and including that statement land, and every write after it meets the
// lock. Where TC_LOCK_MARK names a file, it is written once the lock is
// taken, for the test to see that it was. The hook's own code is untouched.
// Plain JavaScript, so it loads before tsx does.
import { writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const source = process.env.TC_LOCK_AFTER_SQL
const target = process.env.TC_LOCK_DB
if (source && target) {
  const pattern = new RegExp(source)
  let held = null
  const lock = () => {
    if (held !== null) return
    held = new DatabaseSync(target)
    held.exec('BEGIN IMMEDIATE')
    if (process.env.TC_LOCK_MARK) writeFileSync(process.env.TC_LOCK_MARK, 'locked')
  }
  // A statement run inside a transaction (a write the store's connection
  // runs as its own checked transaction, D928) lands at its COMMIT: the
  // lock is taken right after it.
  let pending = null
  const prepare = DatabaseSync.prototype.prepare
  DatabaseSync.prototype.prepare = function (sql, ...rest) {
    const stmt = prepare.call(this, sql, ...rest)
    if (held === null && this !== held && pattern.test(sql)) {
      const run = stmt.run.bind(stmt)
      const conn = this
      stmt.run = (...args) => {
        const r = run(...args)
        if (Number(r?.changes ?? 0) > 0) { if (conn.isTransaction) pending = conn; else lock() }
        return r
      }
    }
    return stmt
  }
  const exec = DatabaseSync.prototype.exec
  DatabaseSync.prototype.exec = function (sql, ...rest) {
    const r = exec.call(this, sql, ...rest)
    if (pending === this && !this.isTransaction) { pending = null; if (!/^\s*ROLLBACK/i.test(sql)) lock() }
    return r
  }
}
