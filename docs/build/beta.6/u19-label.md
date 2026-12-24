# u19-label: a resume pointer is labelled by the kind its writer gave it

Branch `b6/u19-label`, from `beta.6/scoping`. Brief: `docs/build/beta.6/batch6/u19-label.md`. Docket D1788 (`[V]`,
the owner's ruling of 2026-12-02) and D1789 (`[I]`). D1790 and D1791 are not used.

## What was built

- `src/references.ts` `pointerLabel(meta)` (and `POINTER_KIND_WORD_CHARS`): "bookmark"; "chapter summary" for kind
  "chapter" or no kind; else "resume pointer (<word>)", with `\p{Cc}`, `\p{Cf}`, `\p{Zl}`, `\p{Zp}` removed, then
  cut to 32 code points.
- Readers: status's `resume_pointers[].kind` and the tool's description (`src/server/server.ts`); status's block of
  other lanes (`scope.lanes[].kind`, through `LaneSummary.newestLabel`: `src/references.ts` `summarizeLanes`,
  `src/flat-store.ts` `status`, `src/core/types.ts`); the opening line of the packet after a `/clear`
  (`src/checkpoints.ts` `buildClearPacket`), with its first letter capitalised.
- Guidance: one sentence in the reference skill's checkpoint paragraph (`src/server/instructions.ts`) and in the
  block install writes (`src/server/installer.ts` `INSTRUCTIONS_CONTENT`). The card is unchanged.
- The skill's sentence on what a restart finds now reads: "after a restart your lane's newest live pointer that is
  not a bookmark and shares a word with the orientation search is in its results, not promised first."
- Charter: two scenarios in `features/journal-reorientation.feature` (`@D1788`), bound in
  `tests/journal/steps/journal-reorientation.steps.ts`. `tests/pointer-label.test.ts` is new.
  `tests/packet-worst-case.test.ts` now runs twice, the second time with the longest label.
  `tests/session-registry.test.ts`: one expectation gained `newestLabel`.
- `CHANGELOG.md`, `README.md`, `AGENTS.md`.

`summarizeLanes` takes `label` as optional and falls back to the two-valued words, so the existing call in the
tests type-checks.

## Tried and rejected

- A required `label` on `summarizeLanes`' input: it turned the type ratchet red on an existing test.
- Running every mutant that `--changed beta.6/scoping` selects: 358 of 1283, because the changed files are the
  large ones. I ran this unit's 7 rows by name and checked by a script that no row's `find` text stopped matching
  once through my change (none did).

## What surprised me

The sentence the brief places in the "instructions card" is not in the card. It is in the reference skill's body
(`SKILL_REFERENCE_BODY`), which has no byte limit. The card (D210, 2048 bytes) is untouched.

## Claims of the brief and notes found wrong

- Brief: the restart sentence belongs to the text with a byte limit. It belongs to the skill, which has none.
- Note C3: `server.ts:1871` is the pointers' `kind`; the line had moved. The note's other claims that I built on
  (three readers in the source; the label of the packet at one line) held.

## Choices a reviewer is likely to question

- Only the three named readers use the label. A fresh start's own lines ("The main lane's own chapter summary,
  ..."), its line of other lanes, the packet's "Since the chapter summary:" and "between it and the chapter
  summary", and the stop hook's request still say the two-valued words, so a packet headed "Resume pointer
  (decision)" can say "the chapter summary" a few lines below. Narrow reading of "the packet's opening line" and
  C3's "nothing else reads it".
- Format characters are removed with the control characters, so that a direction override from an imported file
  cannot reorder the packet's line. This also removes a zero-width joiner inside an emoji.
- A kind that is not text (a number, a list) is treated as no kind.
- The word is not quoted or escaped beyond that: a kind of up to 32 printable characters is shown as written,
  brackets included.
- The status tool's description was changed with the reply (it listed the two words as the only kinds).

## Tests run

All passed on the final source (the docket and `AGENTS.md` were edited after the large runs; the guards, the
release-notes test and `tests/pointer-label.test.ts` were run again after that).

- `tests/pointer-label.test.ts`, `tests/packet-worst-case.test.ts`.
- `tests/session-registry`, `packet-runs`, `checkpoint-cap`, `release-notes-words`, `feature-guards`,
  `server/instructions-drift`, `server/installer`, `send-back-opening`, `field-check`, `workflow-brief-packet`,
  `background-subagent`, `hooks/session-start-chain`: 511 tests, one failure (the expectation above), fixed and
  run again.
- `session-start-outage`, `packet-client-envelope-turns`, `workflow-handoff`, `developer-turn-forgery`,
  `flat-store`, shards `journal-recall`, `journal-workers` and `session-registry` again: 358 passed.
- Shards `journal-reorientation`, `journal-handoff`, `journal-agent-surface`, `journal-install`: 206 passed.
  `journal-orchestration`: 70 passed. `journal-forks`, `journal-workflow-reading`, `journal-workflows`,
  `journal-workflow-continuity`: 260 passed.
- `npm run typecheck`, `npm run lint`, `npm run release-scan`: clean. No full suite.
- Docket lint: 79 findings before; after, one more, the `[inferred]` mark of D1789.

Packet worst case, measured by `tests/packet-worst-case.test.ts`: 7733 characters with "Chapter summary", 7767
with a 32-character kind word (34 more); 9267 with the stale briefs at 1500, under the client's 10000.

## Revert checks and mutants

`tests/mutants/u19-label.json`, 7 rows, all red with green controls: everything labelled "chapter summary" again
(unit test and scenario), the cut dropped, control characters kept, the packet's line not using the label, the
status pointers and the block of other lanes keeping the old words. No mutant row holds the two guidance
sentences or the restart sentence.

Counts for the new bindings: hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 / unlit 0 / absent 0 / mirror 0.
Narrowed: the scenarios take one plain kind word each; control characters, the cut and non-text kinds are held by
the unit test alone. The restart sentence of the skill has no binding of its own.

## Not done

- Nothing of the status reply's shape, the echo index, migration 055, the stale mutant rows or
  `PACKET_RECORD_LINE`.

## For the owner

- Should the fresh start's lines and the packet's later "the chapter summary" mentions use the label too? I
  recommend the fresh start's own lines and its line of other lanes, in a later unit: the same pointer is otherwise
  called two things by status and by a restart. The "Since the ..." lines can stay.
