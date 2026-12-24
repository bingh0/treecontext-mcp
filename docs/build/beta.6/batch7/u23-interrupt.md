# Unit u23-interrupt: a call or a reply the developer stops with Esc is kept (ruled 2026-12-24)

Branch `b6/u23-interrupt`. Docket range D1816 to D1821. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch7/COMMON.md` and the files it names.
Design: `design-interrupt.md`; attack: `design-interrupt-attack.md` (verdict: build with changes). Both in the
notes folder, with the designer's probes under `interrupt-probe/`.

## The hole

The charter says no invocation is filtered out and a dropped event leaves a visible gap. On Claude Code a call
stopped with Esc sends `PreToolUse`, then `Interrupt` (the event exists since 2.1.335), and nothing else. The
journal holds no entry for the call and no gap; a stopped reply leaves nothing either. `events.json` and the
README say a failed call's event also fires for an interrupted one: no recording shows that.

## What the owner ruled

Wire `Interrupt` in beta.6 at the smallest honest size: a line saying the turn was interrupted, and the calls
the client's transcript shows had no result; no hook on every tool call.

Build the design (its sections 2 to 7: a script of its own for the event, the transcript read through
`readClientFile` with a bounded wait, one entry per stopped call carrying the client's own id and the existing
`no-result` mark, one line for the turn, nothing ended, nothing asked) with the attack's findings, all of them:

1. **Which calls are the stopped ones (BREAKS).** Not "the calls the client marked as denied": that mark also
   sits on a call refused by a permission rule or by auto mode, and a call refused for its input has none. Take
   every call of the interrupted message that has no staged row of its own, and word each by what its result
   line shows (stopped while running; refused before it ran; no result on record). A parallel batch with an Esc
   was inferred, not recorded: say so in the row's comment and as a limit.
2. **The turn's line is written as the `turn-failed` row is written**, by the hook's own door, not staged for
   the drain: a server of the released beta.5 may still be draining this store at the same schema and would
   file a staged row of a kind it does not know among the developer's words.
3. **A write that fails** leaves a gap record that says what it is (not "the batch's account", not another
   hook's name), and the call's input is not lost with it.
4. **Nothing waits for the wait.** Write what is known at once (the turn was interrupted), then add what the
   transcript gives within the bound: a client closed straight after the Esc must still leave the line.
5. **A second delivery** of the event adds nothing and contradicts nothing: fold by the turn, not by the whole
   text.
6. **Install.** The entry is written only for a Claude Code at or above 2.1.335, read as the idle-compaction
   key's floor is read (`src/server/idle-compaction.ts`): below it the entry is not written and one an earlier
   install wrote is taken out; doctor says which. A version that cannot be read (no `claude` on PATH, as with
   the editor extension alone): follow what the idle-compaction key does in that case, mark it as your choice,
   and put it to the owner with what each answer costs (never wired there, against a warning dialog at every
   start on a client too old to know the event). Codex CLI's block and its own `Interrupt` are untouched.
7. The partial reply is said to be missing, not kept. The words of the client's result line ("rejected") are
   never copied as the call's output: the call had been running.

Also yours: `tests/fixtures/claude-code-hooks/events.json` gains `Interrupt` (wired) and `PreSkillShellCommand`
(not captured, with what is lost), `UserPromptExpansion` is now observed, the reference's re-read date and
version, and the sentence that wrongly covers an interrupted call is corrected there and in the README.

## The fixture

The coordinator made it from the recording of 2026-12-24 and read it for private text; it is in the notes
folder under `interrupt-fixture/`: `esc-during-call-and-reply.ndjson` (the sixteen hook payloads in the order
the client fired them, cut after the second `Interrupt`), `esc-during-call-and-reply.transcript.jsonl` (seven
lines of the client's transcript, byte for byte but for the fixtures' usual substitutions) and
`derive-interrupt-transcript.mjs` (the script that took those lines out). Copy the three into a new
`tests/fixtures/claude-code-hooks/2.1.358/`, describe them in the fixtures' README as the other sets are
described, stage them and run release-scan. Change no byte of a payload. A shape these files do not hold is not
written by hand: it is a limit, or a recording the hand-over asks for.

## Not yours

- The session rungs, the call record, the drain's heals (unit u22, working now in `src/server/server.ts`,
  `src/server/ingestion.ts`, `src/persistence/writer-heal.ts`, `src/session-beacon.ts`).
- Codex CLI's gap rows for an interrupted turn, which doctor counts as dead letters (the design found it): not
  this unit; write what you see of it under "For the owner".
- Any hook on `PreToolUse` for tools other than treecontext's own.

## Proof

- The design's five scenarios, the first four replaying the fixture through what install wires
  (`replayRecordedSession`), the transcript served as the recorded file and as a prefix of it for the late case.
- The census counts the stopped call found, by its id.
- Mutant rows, each red against its target: the stopped call classed a success; the call's entry written twice
  on a second delivery; the interrupt taken for an end (a session, a subagent or a run marked ended); the entry
  written below the version floor; the turn's line staged, not written.
- Every test file that names a function, constant or string you change; the hooks' import guard
  (`tests/hooks/hook-imports.test.ts`); install's and uninstall's tests (a reinstall that changes nothing leaves
  the settings byte for byte); the shards `journal-capture`, `journal-install` and `journal-clients`.
- Typecheck, lint, the docket lint (no new finding beyond your rows), release-scan.

Hand-over: `docs/build/beta.6/u23-interrupt.md`.
