# Unit u25-packet-chapter: a session's packet keeps its own chapter when another session retired it (ruled 2026-12-02)

Branch `b6/u25-packet-chapter`. Docket range D1830 to D1834. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch8/COMMON.md` and the files it names.

## What is wrong today

After a `/clear` the packet shows the session's newest live chapter summary and bookmark. Another session of the
same checkout may supersede that chapter (it tidies the lane's list, or the server filed its entry under a
guessed session). The first session then clears and its packet opens with nothing of its own plan, or with the
other session's.

## What the owner ruled (recs-turns, Part 1 item 3)

Another session may tidy the lane's list, but it never takes a session's plan out of that session's packet: a
session's packet keeps its own chapter plus one line naming what replaced it.

Build it as the note's Part 2 says: section C4 (`newestLive` for the `/clear` packet only takes a row that is
live, or retired with `superseded_by` naming a row whose session is not in the chain; the line after the chapter
or bookmark line, built like `referencedByLine` and counted in the head lines' budget; the edge cases it lists),
B lines 7 to 9 (the state is read at read time; a retirement from outside the chain counts whatever rung
resolved it; the line names the entry and its writer, never a session), the scenario sentences of section D for
this item, row T4 of section E, G (the SQL was designed from the code and never run: your first test settles
it).

Since the note was written: the packet's opening line names its pointer by the writer's kind (D1788,
`pointerLabel`); the search's last place goes to the newest live pointer, the session's own chain first (D1776).
Your line and the chapter it follows use the label as the opening line does. The fresh-start packet and status
are unchanged: they show the lane's live pointers.

## Not yours

- The files of batch 7's two units (`batch8/COMMON.md`).
- The 191-character record line (`PACKET_RECORD_LINE`), the fresh start's own lines and the status reply: a
  later unit. Change no other line of the packet.
- Columns, the migration and retention (unit u24, working now); the writer-trail export (unit u26, working now).

## Proof

- The scenarios, and the edge cases as tests: a session ended and resumed later; the chain's own later
  supersession stays retired; an entry keyed by a guessed resolution; a bookmark retired from outside; the head
  lines' budget at the packet's limit (`tests/packet-worst-case.test.ts`: say the worst case you measured).
- Mutant rows, each red against its target: a row retired by its own chain shown again; the outside line
  missing; the line naming a session; the rule applied to the fresh start or to status.
- Test files: `tests/developer-turn-forgery.test.ts`, `tests/references.test.ts`,
  `tests/checkpoint-kinds.test.ts`, `tests/checkpoint-cap.test.ts`, `tests/packet-runs.test.ts`,
  `tests/packet-worst-case.test.ts`, the shards `journal-reorientation` and `journal-orchestration`, and every
  test file that names a function you change.
- Typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard.

Hand-over: `docs/build/beta.6/u25-packet-chapter.md`.
