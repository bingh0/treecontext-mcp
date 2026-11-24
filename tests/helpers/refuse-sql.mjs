// An outage's refusal injected inside a hook process, with no lock held:
// loaded with `--import` (through NODE_OPTIONS) where TC_REFUSE_SQL is set,
// every statement whose SQL matches that pattern fails when run with the
// words SQLite's busy refusal carries ("database is locked"), or with
// TC_REFUSE_MESSAGE and TC_REFUSE_ERRCODE where they are set (another
// outage: "database or disk is full", 13), and nothing else is touched. It stands in for a lock that refused that one write and
// was gone by the hook's next statement: a moment of a few milliseconds no
// real lock can be timed to. Where TC_REFUSE_MARK names a file, it is written
// at the first refusal, for the test to see that it was made. The hook's own
// code is untouched. Plain JavaScript, so it loads before tsx does.
import { writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const source = process.env.TC_REFUSE_SQL
if (source) {
  const pattern = new RegExp(source)
  const prepare = DatabaseSync.prototype.prepare
  DatabaseSync.prototype.prepare = function (sql, ...rest) {
    const stmt = prepare.call(this, sql, ...rest)
    if (pattern.test(sql)) {
      stmt.run = () => {
        if (process.env.TC_REFUSE_MARK) writeFileSync(process.env.TC_REFUSE_MARK, 'refused')
        const message = process.env.TC_REFUSE_MESSAGE || 'database is locked'
        const err = new Error(message)
        err.code = 'ERR_SQLITE_ERROR'
        err.errcode = process.env.TC_REFUSE_ERRCODE ? Number(process.env.TC_REFUSE_ERRCODE) : 5
        err.errstr = message
        throw err
      }
    }
    return stmt
  }
}
