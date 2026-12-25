# Review, round 1: u33-tool-words

Branch `b6/u33-tool-words` at bbd5bbd, against `beta.6/scoping` (682a4a2). The builder's worktree was only read, and is
clean. Base and branch were each built in a scratch copy and installed for Claude Code into throw-away homes. The hook
payloads there are models of the recorded shape, not recordings.

VERDICT: FIX FIRST

One finding holds the merge: the new delete words tell an agent how to remove a deleted text, and that way does not
remove it. Finding 2 is one line and belongs in the same round. The other five are notes. Fixes 2, 3 and 4 do what the
brief asks.

## Findings

### 1. FIX FIRST: following the delete tool's own advice writes the text into the journal again

- **What it says.** `src/server/server.ts:2124`: "delete those entries too to remove it (treecontext_export with writer
  lists them)". The same in `docs/security.md` ("To remove the text, delete those entries too"), `CHANGELOG.md`, D1869
  and the scenario tagged `@D1869`.
- **What happens.** The words are for a client whose hooks capture the calls. There, the listing is itself a captured
  call, and its reply holds the text. Each round deletes the old records and leaves a new one.
- **Ran**, installed hooks, every call journaled:

  | Step | Rows that hold the word |
  |---|---|
  | after the insert and one search | the note, the insert's record, the search's record |
  | after the delete | the insert's record, the search's record |
  | round 1: trail listed 2, both deleted | the record of the listing |
  | round 2: trail listed 1, deleted | the record of the listing |
  | round 3: the same | the record of the listing |

  The base behaves the same, but it promises nothing.
- **Why the scenario is green.** `tests/journal/steps/journal-storage-u33-delete.steps.ts`, "the agent finds that record in
  its own trail and deletes it by its id", calls the export and the delete without journaling them, although the Given
  says the client's hooks journal its calls. I journaled that one export (`callEchoed`, `spawnHook`, `drainStaging`) in a
  scratch copy: `Then no entry of the journal holds the words` fails.
- **Fix, either one:**
  - (a) Say only what is true, as the brief asked: the record keeps the text, and listing the records with
    `treecontext_export` writes it once more. Drop "to remove it" in all five places, and the scenario's last two
    steps.
  - (b) Name a way that works, with every call of the scenario journaled. One that worked here: export the whole journal
    with `path` (the reply holds no text), list the ids of the entries that hold the deleted entry's **id** (not its
    words, which would be in that command's record), and delete those. It left no row with the word. It also leaves the
    file, which must be removed, and the staged copy stays up to a day.
  - I recommend (a). (b) is long for a tool description.
  - Mutant row D1869 [2] pins the false words and must be re-aimed.

### 2. Fix in the same round: a caller's own store now gets an error for a delete that worked

- `src/server/server.ts:2135`: `const { leftRetired } = resolve().delete(node_id)`. `treecontext-mcp/server` is a public
  export, and `createServer` takes the caller's own `MemoryStore`. Until now its `delete` returned nothing.
- **Ran** with such a store. Base: `{"deleted":true,"node_id":"a"}`. Branch: `isError`, "Cannot destructure property
  'leftRetired' of 'resolve(...).delete(...)' as it is undefined." The entry is gone in both.
- **Fix:** `?.leftRetired ?? []`, and `delete(nodeId: string): DeleteResult | void` in `src/memory-store.ts`. I tried the
  first in the scratch copy: the reply is as before. Add a test with a store whose `delete` returns nothing.

### 3. Note: for a plain note, the reply's advice does nothing

- `left_retired_note`: "To bring one back, insert a new entry that says it again".
- **Ran:** "the port is 80", corrected by "the port is 81"; delete the correction; insert "the port is 80" again. The
  reply is `deduplicated: true`, "no new entry was written", and the note still says `superseded_by` the deleted id.
  Only a plan written again with `next_session: true` comes back, and that is the only case the scenario has.
- **Fix:** say that a plan comes back when the same text is inserted with `metadata.next_session=true`, and that a plain
  note needs new words.

### 4. Note: "a delete restores nothing" is not true of a run's checkpoints and briefs

- Which checkpoint is in effect is read from the newer row's own `supersedes` (`src/runs.ts:467`). Delete that row, and
  the older one is in effect again.
- **Ran**, on both builds: the key lookup gives checkpoint two; delete it; the lookup gives checkpoint one. The reply says
  `deleted: true` alone. It lists nothing false, but says nothing of the change either. For briefs I read the same rule
  in the source (`unsupersededBriefs`).
- `features/DESIGN.md` ("A delete restores nothing") and D1870 ("restores none of them") say otherwise.
- **Fix:** limit both sentences to resume pointers and notes. Whether the reply should name the checkpoint that is in
  effect again is for the gate; the brief does not ask for it.

### 5. Note: the README's list of replies with no `fence` misses the commonest error

- An argument the SDK refuses (`form: "nope"`, `top_k: 5000`, `sort_by: "newest"`, `status` with `scope: "nope"`) comes
  back as the plain text "Input validation error: ...", with no word, and its record is held.
- The README says "`_status` always says "closed", and so does an error", and this case is not among its exceptions.
  The two tool descriptions and `AGENTS.md` ("Every reply ...") have the same gap. The hand-over knows it; the brief
  asked for these sentences to be true.
- **Fix:** add "an argument refused for its type or value" to the README's list and to `AGENTS.md`.

### 6. Note: "the journal's record now shows why it was refused" holds for errors on Claude Code only

- **Codex CLI:** in the recorded session (`tests/fixtures/codex-hooks/0.167.0/headless-session.ndjson`) the refused export
  has a PreToolUse and no PostToolUse, so the journal never gets the words.
- **Antigravity CLI:** the recorded transcript puts "Encountered error in step execution: " ahead of the reply. I put the
  branch's reply into that recorded text: the drain reads no word, and the record stays held.
- Replies that are not errors (the warning, an ambiguous id) are not affected.
- **Fix:** name Claude Code in the changelog entry and in D1871.

### 7. Note: words with no test

Hand mutations that stayed green:

| Mutation | Result |
|---|---|
| The paragraph "What a delete leaves" removed from `docs/security.md` (D1869 lists it) | green |
| "and of any call whose reply showed it" removed from the delete description | green |
| The skill's sentence on `time_range` and the strongest matches removed (the example line stays) | green |
| `status: "active"` no longer counts as live again in `stillRetiredBy` | green |

## The reproductions, base and branch

| Finding | Base | Branch |
|---|---|---|
| W1 | the text stays in the record, nothing said | said; the advice is finding 1 |
| W2 | `deleted: true` alone, status lists no plan | names the older plan; status still lists none, as ruled |
| W3, 24 calls through the installed hooks | 19 held | 11 held: a run's export (2), a session read (2), a file written, the key lookup, the lane list, four arguments the SDK refused |
| W4 | the skill's line gives the order alone | gives the period too; the results of a search are unchanged |

**Can Claude Code's own text reach a closed reply?** I found no way. I read the errors thrown in the server, the store and
the export code (found by a search for `throw new Error`), the path refusals, the ambiguous reply and the over-ceiling message.
They hold arguments, ids, paths, counts and a kind word.

## What was run, by rung

- **Far side:** the recorded failure payload of Claude Code 2.1.319 gives an MCP error's text bare, as the stand-in does.
  The recorded refusals of Codex CLI and Antigravity CLI are finding 6. No live client was run.
- **Mutation:** 22 of 22 rows of the unit and the 2 re-aimed rows RED. Seven hand mutations: 4 stayed green (above); RED were
  a delete that restores, a session read said closed, and the scenario with its listing journaled (finding 1).
- **Executed:** both builds installed, the probes above.
- **Tests, all green:** `tool-words` 8, `read-echo-view` 18, `search-placement` 10, `flat-store`, `memory-store` 9, `agy-echoes` 7,
  `key-lookup` 29, `run-export` 24, `feature-guards` 20, `release-notes-words` 15, `mutation-table-guard`; in `tests/server/`:
  `flat-store-server` 5, `export-prefix` 33, `instructions-drift` 20, `readme-commands` 30, `query-telemetry` 9, `handoff-path` 19,
  `policy` 7, `tool-approvals` 28, `schema-write-guard` 44; the `journal-clients` shard whole, 65; the related scenarios of
  `journal-storage`, `journal-orchestration` and `journal-agent-surface` by name.
- `tests/search-aside.test.ts`, which the builder could not finish: 45 of 45, 293 s.
- Docket lint with the corpus: 145 on the base, 153 on the branch, as the hand-over says. Typecheck, lint, release-scan clean.
- A delete in a store of 60,000 entries of 6 KB: about 150 ms on the base, 340 ms on the branch. No objection.
- **Not run:** the full suite, Windows, macOS.

Bindings: hollow 0, half-lit 1 (finding 1), vacuous 0, narrowed 1 (the walk of "every reply" reads `server.ts` and cannot see
the SDK's refusals), unlit 1 (`docs/security.md`), absent 1 (a caller's own store), mirror 0.

## Rulings and choices

No existing docket row was edited: the diff of `features/DOCKET.md` only adds lines. The builder is right that D1696 `[V]`
ratifies D1623, so the brief's list for fix 3 could not be built whole.

For the gate:

1. **Session read, and a run's export that wrote nothing, still carry no word.** Correctly left out and put to the owner.
2. **A file written carries no word, because of D199.** This one is not settled by D1623, which does not name it, and the
   D199 reading is narrow: that reply already carries `workflow_summaries` (D567), and the import's reply gained
   `from_file` (D1628, accepted by the owner). The brief asked for it. I would let the owner's one question cover it.
3. **An ambiguous session id says closed**, though D1623 says a session read carries no key. The hand-over names it, but not
   under "For the owner". D1750 says that nothing is read there, so I think it holds.
4. **A run's export with a refused path, or with a wrong form, says closed too**, though D1623 says a run's export carries no
   key. The hand-over does not say so. It exports nothing; it needs a sentence in D1871.
5. **The delete words name the records of searches and exports too**, beyond the brief. True, and useful once finding 1 is
   fixed.
6. **The library's `delete` returns a value.** Finding 2 is its cost.

## Merging

Against the branches that wait, the conflicts are in `CHANGELOG.md`, `features/DESIGN.md` and `features/DOCKET.md`, and with u24 also in
`tests/journal/shards/journal-storage.test.ts`. `SITES` in `tests/tool-words.test.ts` will fail when u26 or u29 changes a reply, as
the hand-over says; that is its purpose.
