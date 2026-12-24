# Unit u19-label: a resume pointer is labelled by the kind its writer gave it (ruled 2026-12-02)

Branch `b6/u19-label`. Docket range D1788 to D1791. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch6/COMMON.md` and the files it names.

## What is wrong today

Status calls every live pointer that is not a bookmark a "chapter summary", whatever its writer called it: a
ruling, a finding, a constraint, a reminder (`src/server/server.ts`, the `resume_pointers` entry's `kind`;
`src/checkpoints.ts`, the label function near the top and the packet's line "Chapter summary, … old"). An agent
reading status cannot tell the plan from twenty rulings.

## What the owner ruled (recs-reads, Part 1 item 2)

"chapter summary" for kind "chapter" or no kind, "bookmark", and otherwise "resume pointer (decision)" with the
writer's word, cut to 32 characters. The packet's opening line uses the same label. Only the label changes: what
is listed, seated or handed off stays the same. The reference skill and the AGENTS.md block ask agents to give a
ruling or a constraint its own kind. He gave up: a ruling written with no kind is still called a chapter
summary.

Build it as the note's Part 2 says: section C3 (one function, `pointerLabel(meta)`; its three readers: the
status pointers' `kind`, the status lane block's kind words, the packet's head line; control characters removed
from the kind word, finding F17), findings F1, F2 and F14 (selection keeps the two-valued term everywhere: the
seat, the handoff's default form, the packet's handoff line, `newestCheckpoint`, D378, D275), D (the `@D158`
scenario), E (the "Label" row: closes D1712's label item, ratified open by D1719; touches D158, D372; states that
selection keeps the two-valued term).

Also yours, carried from batch 5:

- The sentence of the server's instructions text that promises "after a restart your own chapter is in the
  orientation search's results" (`src/server/instructions.ts`, near line 225) is no longer true as written:
  since D1776 the place goes to the lane's newest live pointer that is not a bookmark, which may be a ruling.
  Make the sentence true. Find out which text it belongs to and what bound that text has (the card has a byte
  limit with almost no room; a test holds it): stay inside it, and change no other sentence of the card.
- The reference skill's checkpoint paragraph and the AGENTS.md block install writes gain the one sentence the
  ruling names ("give a ruling or a constraint its own `kind`, such as "decision""). Install's block is compared
  byte for byte by tests and by a reinstall: find every test and fixture that holds it.

## Not yours

- The status reply's shape (slim pointers, no metadata, compact JSON, the rename of `other_lanes`, scope "all",
  the separate count of old lanes in a run's entry): the next unit. Change the label's words only.
- The index of Antigravity CLI's echoes, the reply reader and migration 055 (unit u20, working now in
  `src/persistence/echo-index.ts` and `echo-reindex.ts`).
- The mutation table's stale rows, `src/subagent-endings.ts`, the docket's fence text (unit u21, working now).
- The 191-character packet line (`PACKET_RECORD_LINE`): a later unit.

## Proof

- The scenario. A kind with control characters and one longer than 32 characters. A pointer with no kind, with
  kind "chapter", a bookmark. The seat still goes to the newest that is not a bookmark, whatever its label.
- Mutant rows, each red against its target: every non-bookmark labelled "chapter summary" again; the cut at 32
  dropped; control characters kept; the packet's line not using the label.
- Test files: `tests/session-registry.test.ts`, `tests/packet-runs.test.ts`, `tests/packet-worst-case.test.ts`,
  `tests/checkpoint-cap.test.ts`, the shards `journal-reorientation`, `journal-handoff`, `journal-agent-surface`
  and `journal-install` under `tests/journal/shards/`, `tests/release-notes-words.test.ts`,
  `tests/feature-guards.test.ts`; and every test file that names a function, constant or reply string you change
  (search `tests/` for "chapter summary" and "Chapter summary").
- The packet has a length budget (`tests/packet-worst-case.test.ts`): a longer label must not push a packet past
  it. Say the worst case you measured.
- Typecheck, lint, the docket lint (no new finding beyond your rows), release-scan.

Hand-over: `docs/build/beta.6/u19-label.md`.
