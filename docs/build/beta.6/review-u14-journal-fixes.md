# Review: u14-journal-fixes (beta.6 batch 3), round 1

Branch `b6/u14-journal-fixes` at 9db9307 (3 commits over `beta.6/scoping` 28a79e8). Reviewer worked read-only in
the builder's worktree; no probe file was left in it (`git status` clean, HEAD unchanged). Probes and the binary's
string dump stayed in the session scratchpad.

VERDICT: MERGEABLE WITH NOTES

The five items of the brief are built and match the ruled rows. Every named test passes, and every mutant row I ran
turns red. One note (N1) is a gap between D1774's `[V]` wording and the code. It is cheap to fix and the fixer
should take it. The other notes are small.

## Boundary inventory (rung 1, reading only)

| Door | Foreign party | Stand-in input and its provenance | Who enumerated "every/never" |
|---|---|---|---|
| `treecontext_delete` (MCP tool, `src/server/server.ts:2034`, unchanged) → `FlatStore.delete` → `Persistence.deleteNode` | the agent's MCP client (Claude Code, Codex, agy) | in-process MCP client in `tests/server/export-prefix.test.ts` and the journal-recall step; ids hand-written | not applicable (any id the store does not hold; the store decides) |
| UserPromptSubmit hook: `promptKindOf` → `readsWhole` → `clientNotificationWithoutTaskIdOf` (`src/door-tools.ts:200`) | Claude Code's notification builder `ca` | `builtTaskNotifications` (`tests/journal/standins.ts`), **cited** from the 2.1.333 binary, with hand-written free text; no recording holds an id-less notification | the builder, by a string search of the 2.1.333 binary. I repeated that census (below). |
| SessionStart hook, source `compact`: `buildRehydrationPayload` → `getRecentPeerMessages` (`src/hooks/shared.ts:961`) | Claude Code's cross-session message | **recorded** `2.1.335/cross-session-message-receiver(-2).ndjson`, replayed, with the words replaced (D1767's method) | D1767's kind `peer-message`, written by the store only |
| `export` session candidates (`src/id-prefix.ts:73`, unchanged) | none (the store's own fork links) | `recordForkLink` in the test; hand-written | not applicable |

Other callers of the changed contracts: `FlatStore.delete` has one other caller in `src/` (`src/server/ingestion.ts:1467`, the tombstone take-back, inside a `try`/`catch`, so a throw changes nothing there). `deleteNode`'s other callers (`flat-store.ts:5339`, `:5568`, `:5660`, `tests/helpers/seq-writer.ts`, two feature-design step files) ignore the new return value. `MemoryStore` has no other implementation.

## Rungs

1. **Census against the foreign record: ran**, against the installed `~/.local/share/claude/versions/2.1.333` binary
   (a `strings` dump). The builder `ca({taskId,toolUseId,taskType,outputFile,status,summary,summaryLead,body,trailing})`
   is exactly as the hand-over describes it: it writes a field only if the field is truthy, in that order, then an
   optional inserted text after `\n`, then the body, then `\n</task-notification>`, then the escaped `trailing`. I
   listed every `ca({` call whose head has no `taskId`. Their task types are `artifact-auto-react`, `pV` =
   `artifact-watch-lifecycle`, `FDs` = `artifact-changed`, `AKe` = `tool_call`, `ZBa` = `queued-remote-notifications`,
   and the inbox pointer's `a`, which I could not resolve either. The other id-less calls are a summary alone, a
   status and a summary, and a body alone. The Monitor call is `ca({taskId:t?pn(t):void 0, summary:\`${'Monitor event: "'}${pn(e)}"\`, body:V(...)})`.
   All of this matches the hand-over and the D1774 list. One exception: I found no `ca` call that passes
   `artifact-room-view` (see N3).
2. **Mutation: ran**, 3 of the 14 new rows with `--all` (D1772 [1], D1774 [3], D1750 fork): 3 RED, 0 survivors.
   The builder reports 14 of 14 RED plus the two re-aimed rows. I read the re-aimed fx19 [15] and fx21 D1754 rows: the
   replacement is unchanged and the target still catches both kinds. One survivor found by reading: N2.
3. **Execution: ran.**
   - The named files, one command at a time: export-prefix, client-tag-catalogue and packet-client-envelope-turns
     (126 of 126); fts-dual-cap, role-weighted-fts, developer-turn-forgery, post-compact-hook, release-notes-words,
     feature-guards and persistence/round2-regressions (93 of 93); the journal-reorientation and journal-recall shards
     (79 of 79).
   - `npm run typecheck` 0, `npm run lint` clean, `npm run release-scan` clean.
   - `docketry lint`: 134 findings at HEAD against 134 at the base (rebuilt from `git archive beta.6/scoping
     features`). The only diff is D1571 leaving "resolves to boundary", plus D1773 and D1774 among the visionary-tagged
     rows.
   - A direct probe of `clientNotificationWithoutTaskIdOf` and `promptKindOf` with adversarial prompts (results in
     N1 and N2). Typed text before or after a notification, and a notification with no reader loaded, read as the
     developer's, as ruled. Two notifications in a row read as the client's.
   - Not run: the full suite and the journal-workflow-continuity shard. That shard's fx13 steps name "Recent user
     messages" but hold no peer message.

## Findings

**N1 (note; fix it, it is cheap). `src/door-tools.ts:205`. A head field that comes after the matched head is read
as the body, so some shapes that are out of the builder's order are read as Claude Code's.** D1774's `[V]` row
(`features/DOCKET.md:9356`) says "a field out of the builder's order ... leaves the prompt the developer's". The
regex matches the longest prefix of the fields that is in order. Whatever follows counts as body if it opens on a
new line. Reproduced with a probe:
- `<task-notification>\n<task-type>tool_call</task-type>\n<task-id>x</task-id>\n</task-notification>` gives
  `client-envelope`.
- `<task-notification>\n<summary>Monitor event: "a"</summary>\n<status>completed</status>\n<event>e</event>\n</task-notification>`
  gives `client-envelope`, although the row says a log watch's summary must stand alone.

The one near-miss in the catalogue (`tests/client-tag-catalogue.test.ts:228`) puts the summary before the task type.
That shape fails for another reason (no task type is captured), so the gap goes unseen. Every body the builder writes
opens with something other than a head field: `<event>`, `<result>` or the tool-use prefix, free text, or the
queued-notices sentence. The fix: return null when `rest` matches `/^\n<(task-id|tool-use-id|task-type|output-file|status|summary)>/`.
Add the two shapes above as near-misses, and add a mutant row that removes the check. If the fixer would rather not
touch the code, D1774's wording must be narrowed. The code change is the better choice: the brief asks for "only in
the shapes the client's builders write".

**N2 (note). `src/door-tools.ts:209`. The guard `summary.length > MONITOR_SUMMARY_LEAD.length` is not tested.**
Nothing in `tests/` holds a summary that is only `Monitor event: "`, so removing the guard survives. A cheap fix: a
near-miss `watch.replace('Monitor event: "watch the log"', 'Monitor event: "')` in the D1774 describe.

**N3 (note, hand-over wording). The provenance of `artifact-room-view`.** In the 2.1.333 strings, no `ca` call passes
it. It is cited from the client's own prefix test (`MAd()` = `<task-notification>\n<task-type>artifact-room-view</task-type>\n`,
used by `startsWith`), and that shape implies no task id and no tool-use id. That is good evidence, but it is not a
builder call (the chunk that builds it may be in bytecode). It also has no built shape in `builtTaskNotifications`,
and neither does `artifact-changed`. Say so in the hand-over and in D1774's `#` line. No code change.

**N4 (nit). `src/hooks/shared.ts:961`.** If the staging window holds no user or tool rows but a peer message is staged,
the group prints with no "[Continuation from prior context]" line above it (`:932` adds that line only when `staging`
is not empty). This is cosmetic. Either leave it, or push the continuation line when `peers.length > 0` as well.

## Other checks

- **Owner's decisions.** Each choice beyond the rulings is the narrowest one, marked in code, row and hand-over, and
  listed under "For the owner": "holds" means the file, the not-found reply keeps its existing shape, the list is
  closed, the group's size and place, the `trailing` text left alone. Nothing was decided silently.
- **Brief, word for word.** u7's sentence is restored verbatim (`features/journal-recall.feature:274`). The rows cite
  "the owner's ruling of 2026-12-03, in chat" with his words. The stand-in comment is corrected (gate notes item 3).
  The fork test and its mutant row are present. The CHANGELOG has three plain entries. D1775 is unused, which is
  allowed.
- **Private data.** None in the diff (release-scan is clean; the sender name `recay` comes from the committed
  recording and D1767's tests already use it).
- **Outside the brief.** Moving `PEER_MESSAGES_HEADING` to `door-tools.ts` and re-exporting it from
  `checkpoints.ts` is needed for D1773 (one constant). The `echo-capture.ts` comment fix follows from item 1. Nothing
  else is outside the brief.

## Counts for the new bindings

hollow 0 / half-lit 0 / vacuous 0 / narrowed 1 / unlit 0 / absent 0 / mirror 1

- **mirror 1**: the D1774 scenario outline and the catalogue's built shapes are cited, with no recording. My census
  confirms the builder and its calls, but the reader and the stand-in come from one reading. This agrees with the
  builder's count.
- **narrowed 1**: D1774's catalogue near-misses claim "a field out of the builder's order" but test one ordering
  only, which fails for another reason (N1).
