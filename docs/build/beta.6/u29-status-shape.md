# Hand-over: u29-status-shape (beta.6 batch 9), builder

Branch `b6/u29-status-shape`, from 984348f. Docket D1844 to D1850: D1844 to D1847 are `[V]` (the ruled items 3, 4, 8
and 12), D1848 to D1850 `[I]`. D1851 is not used. No migration. No dependency.

## Measured, on one copy of a real store (counts only)

**Overtaken by "Fix round" at the end: a pointer no longer gives its moment, and the sizes are smaller.**

`bench/start-reads.ts`, the same copy before and after (22,245 entries, 38 live pointers, 2 placed lanes):

| | Before | After |
|---|---|---|
| status, main checkout (20 of 37 pointers) | 25,190 bytes | **9,439 bytes, 37%** |
| status, the worktree's lane (1 pointer) | 2,687 | 1,751 |
| status with scope "all" | 24,743 | 9,220 |
| startup packet, main checkout | 1,762 characters | 1,687 |

Every acceptance line passes: at most 10 KB, at most 40%, no sampled prompt dropped off its page.
**The margin is thin:** 801 bytes under 10 KB. The 20 previews alone are 4,062 bytes, and only 5 replaced ids are
listed. Previews in a script of three bytes a character, or pointers that each replaced many entries, pass 10 KB; no
bound is built, since the ruling gives none. The store of the second machine was not measured.

## What was built

1. **Lighter status (D1844)**, `src/server/server.ts`, the status handler. A pointer gives `node_id`, `kind` (the
   label), `lane`, `age`, `created_at`, `supersedes`, `preview`. No `metadata`. One line of JSON, key order kept.
2. **`other_lane_pointers` (D1845)**, no old name beside it. The changelog says that it takes back beta.3's promise.
3. **Every lane (D1846).** `FlatStore.status({ everyLane: true })` (`src/flat-store.ts`): each lane's newest first,
   the lanes by that pointer, then the rest newest first, up to 20. The block gives `listed`, `lane_count`,
   `lanes_left_out` (only above 20 lanes) and `pointers_left_out`; `resume_message` says "each lane's newest first".
   A search with scope "all" gives `scope: {searched: "the whole store, every lane"}`.
4. **The packet's line (D1847)**, `src/record-guidance.ts`: the 191 characters. The AGENTS.md block has its own
   constant (`BLOCK_RECORD_LINE`) and its text is unchanged, so a reinstall does not rewrite it.
5. **One name for the plan (D1848).** `packetRecordLine(opensWith)`: "A resume pointer or bookmark is a plan to
   resume." where the packet opens with a pointer of another kind. `buildClearPacket` takes `recordLine` as a function
   of that label; `selfThread` (`src/checkpoints.ts`) returns a fresh start's lines with it. A fresh start's own lines
   and its line of other lanes use `pointerLabel`; `pointerKindWords` had no reader left and is gone.
6. **Old lanes in a run's entry (D1849)**, `runsForStatus` in `src/packet-runs.ts`: a count of their own, keyed
   "no end recorded (from before 0.1.0-beta.5)" as in the read of the run, only where there are any.
7. **Words:** the status tool's description and its `scope` parameter, the reference skill (status's new shape; a
   "writer unknown" pointer's metadata is read by exporting it), README, AGENTS.md, DESIGN.md, CHANGELOG.md. The
   instructions card is unchanged, byte for byte: it names neither key nor shape that moved.

Everything is in one commit plus one for the mutant rows: items 1 to 3 share one handler, 4 and 5 one constant. Item 6
stands alone in `src/packet-runs.ts` and can be dropped by hand with its scenario and row D1849.

## Where the brief and the base disagree

- The brief names the rows of `fx20-postcompact.json` that quote the line. The base had four more that my change made
  stale: one in `fx20-fence.json`, two in `u31-packet-lines.json`, one in `u37-odd-dates.json`. All eight are re-aimed
  at the same mutation and RED. "The clear packet places the caller's line" is written differently, since the option is
  now a function.
- `tests/tool-words.test.ts` (u33) lists every reply by its source line: status's row is re-aimed. What status says of
  the fence is as it was ("closed").
- `caller_record` (u22) stays in the flat block of a session that cannot be placed. It was never on scope "all", and is
  not now. `tests/session-told-by-call.test.ts` is green unchanged.
- The note's section 8 lists each lane's newest three; C8 replaced that by the newest one. C8 is built.
- The scenario tagged `@D376` said "its other metadata readable" of a status. The ruling takes metadata out, so its
  words are now "and fetching it gives its metadata". The `@D372` scenario on scope "all" is replaced by the note's.
  These two are changes the ruling makes, not words bent to the build; please read both.

## Every reader of the status reply

| Reader | Still true? |
|---|---|
| The drain's namespace reader (`extractStatusNamespace`) | Yes. It takes the first `namespace`, which stands before the pointers. Tested with the real reply and an opening text that spells another namespace |
| The echo's fence word (`replyFenceOf`, `withReplyFence`) | Yes. It parses the JSON; `fence` is the first key. `read-echo-view` and `agy-echoes` green |
| The echo's index boundary | Yes. It ends at the tool line and reads nothing of the reply |
| The stop hook's settle, the session and writer heals | They read insert echoes only |
| The sidecar panes | They read the store, never the reply. No key of it is in `src/server/sidecar-blob.ts` |
| The instructions card, the AGENTS.md block, the reminder | They name `resume_pointers` alone, which is kept |
| `bench/` | `start-reads.ts` counts bytes; the mature-journal generator calls status for its echo |
| Tests' helpers and steps | `metadata` had one reader (the `@D376` step). `other_lanes` stood on 20 lines of the tests; all renamed |

## Tried and rejected

- **Dropping `created_at` for `age`.** The ruling says age, C8's shape has the moment. Both are given (about 440 bytes
  for 20 pointers): the words answer the ruling, and the moment is what D1888 promises.
- **The rule by lane for the flat lists too.** See "For the owner", 1.
- **Reading the opening from the packet's text** to choose the line. A label is text of the writer's; the code passes
  the label it printed.

## Surprises

- The shorter line made room in packets that tests had filled to the limit. In `tests/packet-own-chapter.test.ts` the
  referrers now have long writer names, and in one step of `journal-workflow-reading-fx15-rest.steps.ts` the run's
  name is long again and one more note refers to both pointers. The expectations did not change; only the worlds are
  as full as before.
- Seven assertions said that a search of every lane carries **no** scope. They now assert the exact block.

## Choices a reviewer may question

- `lane_count` counts lanes that hold a live pointer, not every lane of the store.
- "newer than that chapter summary" at a fresh start follows the label; "entries between it and the chapter summary"
  after `/clear` does not. The brief keeps the packet's later lines, and names only the fresh start's own.
- A subagent or a worker that searches with scope "all" also gets the new block.
- The line of other lanes now shows another lane's kind word, cleaned and cut at 32 (D1789). Status already did.

## Boundary inventory

| Door | Far party | Where the input comes from |
|---|---|---|
| status, search (tools) | the agent, through the real MCP server in memory | pointers written by the insert tool, sessions registered by the real hook |
| the packet, `/clear` and startup | Claude Code | the real session-start hook as a process; the event is the harness's, as in the scenarios beside it |
| the status echo | the drain | `composeToolEntry` over the real reply |
| a run's lanes | Claude Code | the recorded session `2.1.327/terminal-clear-stop-restart`; the old lane is a stand-in (`registeredByAnEarlierBuild`, new option `run`) |
| scope "all" | whoever writes the lanes | "every lane" is counted against SQLite |

New bindings: hollow 0, half-lit 1 (more than 20 lanes is a unit test, not a scenario), vacuous 0, narrowed 1 (the
count of lanes with two lanes in the scenario, 20 and 24 in the unit test), unlit 0, absent 1 (no bound on the reply's
weight where previews are wide), mirror 0.

## Checks

| Check | Result |
|---|---|
| typecheck, lint, release-scan | clean |
| docket lint with the corpus | 203 before, 206 after: the three `[I]` marks |
| `tests/mutants/u29-status-shape.json` | 18 rows, all RED; the 8 re-aimed rows RED |
| feature guards, mutation-table guard, release-notes words, tool words | green |
| 23 test files that name a key or a string I changed | 762 passed |
| Shards run whole | orchestration 95, workers 83, recall 34, handoff 22, reorientation 51, agent-surface 27, clients 65, install 138, forks 40, workflow-briefs 49, session-namespace 9: green |
| Shards workflow-reading and workflow-continuity, whole, after the last change | 164 passed |

- `journal-recall` failed three scenarios once, while the machine was loaded ("staged 0 rows" in the generator), and
  passed whole when run again alone.
- `tests/hooks/codex-turns.test.ts` has one test that needs a build (`npm run build first`); this worktree has none, so
  that one failed here and proves nothing either way.
- The mutants are the revert checks: each fix undone turns its named test red.
- Not run: the full suite, the full mutation table, the second machine's store.

## For the owner

1. **A session the server cannot place still gets the old list.** Your ruling is about "all" lanes when asked for. A
   client without hooks, or a headless worker, gets every lane without asking, newest first, so a busy lane still hides
   a quiet one. *Example:* Cursor on a store with 40 plans of the main checkout and 2 older ones of a worktree: it sees
   20 of main and neither of the worktree's. *Case against changing it:* such a session has no lane, and the 20 newest
   may be what it wants. *Recommendation:* give it the same list by lane; it is one condition, and one row of the
   docket (D1850) changes.
2. **"A resume pointer or bookmark is a plan to resume" (D1848).** *Example:* the packet opens "Resume pointer
   (constraint), 2 days old: no new dependency", and the line then calls that a plan to resume. *Case against:* a
   constraint is no plan, so the sentence is loose there. *Recommendation:* keep it. The packet opened with that entry
   for the agent to work from, and the second sentence still says that it authorises nothing.
3. **The line of other lanes shows a word another lane wrote.** *Example:* "worktree:subproject (resume pointer
   (user-constraint), 3 hours old, 2 live pointers)". You ruled that this line never carries another lane's text.
   *Case against:* a kind word is text its writer chose, up to 32 characters. *Recommendation:* keep it. Status has
   shown it since D1788, and without it the two disagree.
4. **The 10 KB is a measure, not a limit.** *Example:* 20 plans written in Japanese give previews of three bytes a
   character, and the reply is then about 17 KB (computed, not run). *Case against a limit:* it would hide pointers you asked to keep.
   *Recommendation:* no limit; measure the second machine's store before the release.

## Fix round

A new agent, on the review's round 1 (`review-u29-status-shape.md`). Findings 1, 2, 3 and 5 are fixed. Finding 4 stands.

1. **A pointer gives no `created_at` (finding 1).** The ruling names an age, not a moment. The export of the entry
   gives the moment. `pending_supersessions` keeps its own. Changed with it: D1850, D1888's list (both `[I]`),
   AGENTS.md, the changelog's sizes, D1844's comment, the scenario's exact key list and `tests/odd-dates.test.ts`,
   which now reads the age of a pointer dated by an impossible number. Row "u37 D1888 [13]" is taken out: the line it
   changed is gone. Row "u29 D1850 [19]" puts the moment back and is RED.

   `bench/start-reads.ts` on one copy each of the review's two stores, 984348f and then this branch:

   | Store | Main checkout, before | After | Share | Scope "all", before and after |
   |---|---|---|---|---|
   | A (38 live pointers) | 25,190 | 8,640 | 34% | 24,743 / 8,421 |
   | B (about 50) | 25,193 | 9,330 | 37% | 24,843 / 9,107 |

   Every acceptance line passes on both. These are the instrument's sizes (finding 5): it opens the server with no
   store path, and a client's real reply also holds that path and the file's size, about 90 bytes on store A.
   On store B 910 bytes are left under 10 KB, so "For the owner" 4 still stands.
2. **The old lanes' count is absent where a run has none (finding 2).** One assertion in `tests/packet-runs.test.ts`,
   on the recorded session. Row "u29 D1849 [20]" always writes the count and is RED.
3. **"Never their text" (finding 3).** README, the reference skill, AGENTS.md and the comment in `src/checkpoints.ts`
   now say that a lane is named with its newest pointer's kind and age, never its text. That is what the build does. If
   the owner decides "For the owner" 3 the other way, these sentences go back with the code.
4. **Not changed (finding 4).** "Since the chapter summary" after a `/clear`: the brief keeps the packet's "Since the"
   lines, and D1848 says so. *For the owner:* a packet that opens "Resume pointer (decision)" later says "Since the
   chapter summary". *Case against changing it:* the brief keeps those lines. *Recommendation:* let those lines follow
   the label too, in a later unit.

| Check | Result |
|---|---|
| typecheck, lint, release-scan | clean |
| docket lint with the corpus | 206, as before the round |
| Shards run whole | orchestration 95, clients 65, agent-surface 27: green |
| status-shape, odd-dates, tool-words, packet-runs, session-registry, echo-heal, packet-printed-fields, instructions-drift, release-notes-words, feature guards, mutation-table guard | green |
| Mutant rows, by name | the two new ones and "u29 D1844 [1]" and "[4]": 4 RED |

Not run: the full suite, the full mutation table, the other rows of this unit (their source lines did not change), the
second machine's store.
