# Unit u24-columns-retention: what Claude Code delivered and the store's own notices rank like tool output, and retention archives delivered reports after tool output (ruled 2026-12-02)

Branch `b6/u24-columns-retention`. Docket range D1823 to D1829. Base: `beta.6/scoping`. Migration 056 is yours.
Rules: `docs/build/beta.6/batch8/COMMON.md` and the files it names.

## What is wrong today

The search weights a row by the column its text is indexed in: the developer's words and agents' notes at 1.0,
assistant prose at 0.25, tool output at 0.1. Three kinds of row sit in the wrong column: a report or task result
that Claude Code delivered into the conversation is indexed as the developer's words (on one measured store 94%
of the text in that column); a workflow's or worker's summary is indexed at the weight of a decision; the store's
own notices (a session archived, a run opened or closed) likewise. So the orientation search finds old delivered
reports ahead of plans (D1717's smoke test).

## What the owner ruled (recs-reads, Part 1 items 6, 7 and 11, accepted in the group 6 to 12)

6. Deliveries and the store's own notices rank like tool output: reports and task results Claude Code delivered,
   workflow and worker summaries, archive and run notices rank like tool output or like an agent's prose. A store
   from before this release is fixed when it is first opened. Gap warnings keep their weight. No text is changed,
   and nothing is hidden.
7. Old delivered reports are re-ranked but not relabelled: a packet that reaches back to before beta.5 still
   lists them as before (D1570's last clause stands).
11. Over its size budget, the store archives delivered reports after tool output and before any of the
    developer's or the agents' words. Archived text stays readable from the archive.

Build it as the note's Part 2 says: section C2 (columns at insert, and the migration in one transaction behind
the backup: the three moves (a), (b), (c); a contentless delete from the old column, an insert into the new, the
row's index column updated, no metadata written, idempotent, content bytes equal), C6 (retention's three
classes: tool bulk, then envelopes, then prose), findings F6 to F9 and F11, section B (the lines on the
migration, the summary rule, the notices, the retention predicate, "no kind stamp on old rows"), D (the two
`@D1668` column scenarios and the retention scenario), E (the "Columns" and "Retention" rows and the note that
D1668 keeps open), G (the identity of run open and close notices: list them from the writers).

Since the note was written, two things landed that you must keep straight:

- A message another Claude session or a teammate sent is kind `peer-message` (D1767): it stays in the user
  column. The migration moves the client's envelopes only, never this kind (recs-turns, Part 2, B line 5).
- The test of "wholly the client's" is the one the hooks use today (`isClientEnvelope` with the notification
  reader, as amended by D1754, D1774): use it as it stands at your base, through its own function, never a copy.

## The migration is on users' stores

- Shape and tests follow the last index migrations (048 and 055): read both and their tests first.
- Run it on a copy of a real store and report counts only: `bench/start-reads.ts` shows how a store is copied
  from a read-only connection into a temporary folder and never written. Say how many rows each of the three
  moves took, how long it ran, that a second run moves none, and that no row's content bytes changed. Print no
  text, id or path.
- A beta.5 server may still be draining the same store while this build's hooks run, and a store moved to 056
  may be opened again by an older build: say what each does, by running where you can.

## Not yours

- The files of batch 7's two units (`batch8/COMMON.md`). Unit u23 adds a journal-line kind for an interrupted
  turn, ranked as a tool event: leave `src/run-kinds.ts` and its ranking rule alone; if your column rule needs to
  name kinds, name the ones at your base.
- The packet (`src/checkpoints.ts`: unit u25, working now) and the writer-trail export (unit u26, working now, in
  `src/flat-store.ts`'s `writerTrail`: keep out of that function).
- The status reply and the label: a later unit.

## Proof

- The three scenarios. For the store "an earlier release wrote": made by the stand-in that stands for the
  earlier build, or a fixture store, never raw SQL in a step.
- The migration's own test with a per-row check that a MATCH on the old column no longer returns the row and a
  MATCH on the new one does; idempotence; a store with nothing to move is not rewritten.
- Mutant rows, each red against its target: the text test dropped (every user row moved); the summary rule; the
  notice rule; the `_door` exclusion; a `peer-message` moved; retention's class order turned round.
- Test files: the new migration test, `tests/persistence/migration-048.test.ts`,
  `tests/packet-client-envelope-turns.test.ts`, `tests/retention-archive.test.ts`,
  `tests/retention-door-rows.test.ts`, `tests/held-events-retention.test.ts`, `tests/search-aside.test.ts`, the
  shards `journal-recall`, `journal-capture`, `journal-storage` and `journal-clients`, every test file that names
  the schema head, and every test file that names a function you change.
- The measured effect: run `bench/start-reads.ts` on a copy of a real store before and after and give its lines
  on doubled reports and on the eighty sampled lookups.
- Typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard.

Hand-over: `docs/build/beta.6/u24-columns-retention.md`.
