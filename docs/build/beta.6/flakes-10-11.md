# Flakes 10, 11 and 12 of the flake record

Base 446098b. Tests only; nothing under `src/`, no `.feature` text and no docket row changed. All three causes were the tests'.

## Row 11: `database is locked` in the sidecar scenario

**Which two connections.** The spawned server's store connection, and the test's own bare `new DatabaseSync(path)` in
"staged events waiting to be drained". The test waited for the store's file to appear, slept 500 ms and wrote five staging rows.

**Which gives up, after how long.** The test's, after 0 to 2 ms: `node:sqlite`'s default busy timeout is 0
(`src/persistence/node-sqlite.ts`, the note on `timeoutMs`, says so). The server's connection waits 5 s at its open and 10 s after.

**What holds the lock.** The server's start, not the drain's first tick, as the record supposed: that comes 5 s after the start.
With every statement of the server timed, the ones under way at a failure were:

- `PRAGMA journal_mode = WAL` at the open, up to 1.2 s there;
- the migrations' transaction (`runMigrations`, from `serve` in `src/server/cli.ts`), about 160 ms;
- the `wal_checkpoint(TRUNCATE)` after it, up to 0.7 s.

On a quiet machine all startup writes end 50 to 90 ms after the file appears, so 500 ms was enough.

**How often.** A script making the same start and the same write, then the scenario itself:

| Load | Writer | Failed |
| --- | --- | --- |
| none | the test's | 0 of 4 |
| 40 busy processes on 20 threads | the test's | 0 of 8 |
| 60 busy processes and 4 that sync 4 MB again and again | the test's | 11 of 12, then 3 of 7 |
| the same | the test's, given a 10 s wait | 4 of 7, all `no such table: staging` |
| the same | the hooks' own `writeStaging` | 0 of 7 (35 of 35 events) |
| the same | the scenario before the repair | 3 of 8 (2 locked, 1 no such table) |
| the same | the scenario after it | 0 of 10 |

A longer wait alone would therefore not have repaired it: the file exists before its tables do.

**Can it happen outside the test?** Not in this way.

- A hook does meet a starting server, and it waits: up to 7 s in slices (`openHookDb`), making the schema itself where there is none.
  Its slowest group of five writes took 3.8 s under this load. Past 7 s the event goes to the gap ledger, as designed.
- A reader of the pane never opens the store: it reads a JSON file put in place by a rename.
- Every raw open of a store under `src/` goes through `openRaw`, whose default is 5 s; the few that set less (0.5 to 1 s) are the doctor's
  and the `stores` command's reads.
- A program of someone else's that opens the file with a bare `DatabaseSync` gets 0 ms, as this test did. Through the library it does not.

**Repair.** The step makes the store and stages the five rows first, checks that they wait and that no pane exists, and then starts the server.
"The drain runs" now covers the server's start too (20 s and four drain intervals) and waits for the last of the three panes a drain writes.

**The other line in that log**, `[IngestionLoop] Unhandled error in batch: … database is not open`, is not part of this failure.
It is printed by the next scenario ("shutting down cleanly …"), in every green run too: `stop()` does not wait for a batch in flight, and the store
closes behind it, so the batch's last step (`releaseStagingClaims`, `src/server/ingestion.ts`) finds it closed. By reading alone, a real
shutdown can print it as well; `stop()` has released the claims by then. If the line is unwanted, the loop could stay silent about an error
once it is stopped. The cost: a real error in the last batch would go unsaid. Not built.

## Row 10: a packet printed twice across a minute

`importJson` stamps `_handoff_imported_at` from `Date.now()` and takes no moment from its caller, so the test holds `Date` (timers run) from the
beginning of each test to its end. Every case of the file is covered. Under a machine clock jumping one minute every 40 ms, 9 cases of the
old file failed (two of D1860, all seven of D1861); all 30 pass now.

## Rows 7 and 12: the late writer of the ticket door

Row 12 was not row 7's cause: the test waited for the mark file to exist, and the shell makes it before it writes `status 0`. It read `''`.
Both tests share that look, so both now wait for the text. With the shell held 600 ms in between, both old tests failed and both new ones pass.

## Runs

The three changed files, 122 tests, three times: green. The mutation-table guard, the feature guards, typecheck and lint: green.
The whole suite was not run.
