# Review, round 2: u33-tool-words

Branch `b6/u33-tool-words` at 2959855, against `beta.6/scoping` (merge base 682a4a2). A fresh reader. The builder's worktree
was only read, and is clean. Base and branch were each built in a scratch copy and installed for Claude Code into
throw-away homes. The hook payloads there are models of the recorded shape, not recordings.

VERDICT: MERGEABLE WITH NOTES

All seven findings of round 1 are fixed, and none was rejected. I found three notes. None holds the merge; the first is one
sentence and worth taking before the release.

## The seven findings of round 1

| Finding | Checked by | Result |
|---|---|---|
| 1. The delete tool's advice wrote the text back | installed hooks, every call journaled, both builds | Fixed. The words promise no removal. The text is in the insert's and the search's record, and after a listing in the export's too, as the description now says |
| 2. A caller's own store got an error | own stores that return nothing, null, a boolean, a promise and `{leftRetired: undefined}`; `tsc` on three such stores | Fixed. The reply is the base's in all five, and the types compile |
| 3. The advice did nothing for a plain note | the new scenario; a mutant row | Fixed in the entry's own lane. See note 1 |
| 4. "A delete restores nothing" was not true of checkpoints and briefs | read in DESIGN, D1870 and the changelog; the test | Fixed |
| 5. The README's list missed a refused argument | 24 calls through the installed hooks, held against the list | Fixed. Each reply with no `fence` that I met is in the list |
| 6. An error's words reach the journal on Claude Code only | the 2.1.319 recording (an MCP error's text is bare); the test on the Codex CLI and Antigravity CLI recordings | Fixed |
| 7. Words with no test | the four mutations are rows, all RED | Fixed |

## Findings

### 1. Note: the reply's advice for a plan does nothing from another checkout's lane

- **What it says.** `src/server/server.ts:2150`: "To bring a plan back, insert its text again with
  metadata.next_session=true." D1870 says the same with no limit.
- **What happens.** That works only in the lane the plan was written in.
- **Ran**, on the branch: a worktree's session writes plan one, then plan two, which supersedes it. The main checkout deletes
  plan two and follows the advice.

  | Who follows the advice | Reply of the insert | Live pointers after |
  |---|---|---|
  | the worktree's session | the retired entry, `deduplicated: true` | plan one |
  | the main checkout | the same entry, "nothing landed in your lane" | none |

- **Why it is only a note.** Deleting another lane's plan is rare, the insert's own reply says that nothing landed, and new
  words work.
- **Fix:** "To bring a plan back, insert its text again with metadata.next_session=true from the lane it was written in, or
  write it in new words from another." The same limit in D1870.

### 2. Note: four things with no test

I made 12 hand mutations. Eight were RED and four stayed green:

| Mutation | Where |
|---|---|
| The sentence on the staged copy that is purged after a day is removed. D1869 lists it as something `docs/security.md` says | `docs/security.md:188` |
| "the entries shown around another hit can include one" says the opposite | `docs/security.md:184` |
| The README's last sentence on `fence` (what the journal shows of a reply) is removed | `README.md:672` |
| After a delete of an entry of another namespace, the entries left retired are looked for in the caller's namespace | `src/flat-store.ts:3941` |

- **Fix:** two more phrases in the D1869 test, one in the README test, and one delete across namespaces in the D1870 tests. Add
  the four as mutant rows.

### 3. Note: D1870 is not clear on namespaces

- D1870 says of the entries left retired: "an entry of another namespace is not" listed. The code looks in the namespace of the
  **deleted** entry (`src/flat-store.ts:3932`). A delete by whole id reaches another namespace's entry (D1772's marked choice), so
  the reply then names that namespace's ids. I read this in the source and did not run it.
- The behaviour looks right to me. The row should say it: "of another namespace than the deleted entry's".

## The audit's reproductions, base and branch

| Finding | Base | Branch |
|---|---|---|
| W1 | the text stays in the records, nothing said | the same, and the description says so |
| W2 | `deleted: true` alone; no plan in status | names the older plan; status still lists none; its text inserted again brings it back |
| W3, 24 calls through the installed hooks | 19 held | 11 held: a session read (2), a run's export (2), a file written, the trail of `claude-code`, the key lookup, the lane list, three arguments the SDK refused |
| W4 | the skill gives the order alone | the skill gives the period and the order; the description says a newer, weaker match may be missing |

A bookmark that a later one retired by itself (D241) is named too, and the advice for a plan brings it back as a bookmark.

## What was run, by rung

- **Far side:** the recorded MCP errors of Claude Code 2.1.319, read again. No live client was run.
- **Mutation:** the unit's 31 rows, u14's three D1772 rows and the two re-aimed D1643 rows: 36 of 36 RED. My own: 8 of 12 RED.
- **Executed:** both builds installed, and the probes above.
- **Tests, all green on the branch:** `tool-words` 14, `mutation-table-guard`, `release-notes-words`, `read-echo-view`,
  `search-placement`, `memory-store`, `agy-echoes`, `feature-guards`, `key-lookup`, `run-export` 24, `run-import-rule`, `pointer-label`,
  `dedup-rulings`, `flat-store`, `session-told-by-call`; in `tests/server/`: `reply-ceiling`, `flat-store-server`, `export-prefix`,
  `instructions-drift`, `readme-commands`, `query-telemetry`, `handoff-path`, `policy`, `stale-schema-reply`, `agy-client`, `echo-heal`,
  `schema-write-guard`, `tool-approvals`; `persistence/echo-index` and `migration-055`; the design tier's `flat-store-c4-read-view` and
  `fts-dual-cap`; the shards `journal-clients` (65) and `journal-agent-surface` (27) whole; the related scenarios of `journal-storage`,
  `journal-orchestration`, `journal-handoff` and `journal-recall` by name; two delete tests of `search-aside` by name.
- **One failure that is not the unit's:** a test of `run-export` failed in my scratch copy, on the base too, because it asks that
  a run's export does not hold `r2` and my folder's name did. It passes in the builder's worktree.
- **Docket lint with the corpus:** 145 on the base, 153 on the branch, all eight "inferred". Typecheck, lint and release-scan are clean.
- **Not run:** the full suite, the rest of `search-aside` after the fix round, Windows, macOS.

Bindings: hollow 0, half-lit 0, vacuous 0, narrowed 0, unlit 3 (note 2, the words), absent 1 (note 2, the namespace), mirror 0.

## Rulings and choices

No existing docket row was edited, and no row marked `[V]` was changed. In the feature files no scenario was changed; six were
added. D1696 `[V]` ratifies D1623 with its clause on the replies that carry no key, so the builder was right to leave those out.

For the gate. Each is said in the hand-over or in a row, unless marked:

1. A session read, a run's export that wrote nothing, and a file written still carry no word. Put to the owner.
2. A session id's first characters that fit several sessions, and a run's export refused for its path or its form, now say
   closed. Put to the owner with the first.
3. Whether a text should be removable from the journal at all. Put to the owner. Until then the words promise nothing.
4. The delete's reply gains two keys where entries stay retired. D1772 `[V]` has the reply as `deleted: true` with the id; that
   stays true, and a plain delete's reply is unchanged.
5. The library's `FlatStore.delete()` returns a value where it returned nothing. The changelog says so.
6. The reply does not name a checkpoint or brief that a delete puts in effect again.
7. Antigravity CLI's record of an error stays held.
8. **Not said anywhere:** which namespace's entries a delete across namespaces names (note 3).

## Merging

It merges into `beta.6/scoping` (9d2c11e) with no conflict. Against u23, u24, u25, u26 and u30 the conflicts are in
`features/DESIGN.md` and `features/DOCKET.md`, with u23, u24 and u26 also in `CHANGELOG.md`, and with u24 also in
`tests/journal/shards/journal-storage.test.ts`. None of the five changes `src/server/server.ts`, so the list `SITES` in
`tests/tool-words.test.ts` stays true after them. u29 will change it, as the hand-over says.

## For the next reviewer who installs a build

Setting `HOME` to a throw-away folder is not enough where the shell sets `CLAUDE_CONFIG_DIR`: install follows that variable to
the real configuration. My first install did this, and I put it back; the coordinator has the details. Start from an empty
environment (`env -i`) with `HOME`, `CLAUDE_CONFIG_DIR` and `CODEX_HOME` all set to the throw-away home.
