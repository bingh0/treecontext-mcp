# Review of unit r1-outside-review-fixes

Head 1e20e5a4, base e871c8c2. Linux, Node 26.15.1. Every Windows statement here is by a platform said to be Windows
and a rename refused by the probe. Probes ran in a throw-away home; mutants ran in a copy of the head.

**Verdict: FIX FIRST**, for one finding (F1): one file, about three lines, one test. B, C, D and E hold, and so does A for
the client files install writes.

## Findings

**F1. `ccr wire --force` can still lose the operator's file, and says it kept it.** `src/server/ccr-pane.ts:485`, the
comment at 490. For a configuration that does not parse, `applyWire` first renames the file to its `.bak` name and
swallows a refusal ("nothing to move"). Then `renameOver` puts the new file over it. Run through the real command:

| Renames refused | After it | What it said |
|---|---|---|
| none | `config.json`, `config.json.bak` | moved aside, true |
| the first only | `config.json` alone; the operator's text is in no file | "Moved the unreadable config aside to config.json.bak", then "Wired", no error |
| all but the first (through `applyWire`) | `config.json.bak` alone, no `config.json` | the error alone, the copy not named |
| all | `config.json` as it was | the error |

- The first row of loss is the short hold this unit is built for. The base loses the text there too, so the unit did not
  bring it in. But the brief asked for this function to keep its promise or correct it, and three texts now say it does:
  the new comment ("never absent for a window ... never ends with neither file"), D1932 ("or ccr's configuration ... the
  old file is as it was") and the hand-over ("The old file is never unlinked, so there is no moment with neither").
- Fix: do what `backupCorrupt` (installer.ts) does. Copy with `COPYFILE_EXCL` to `backedUpTo` in place of the rename, and
  let a failed copy throw before anything is written. The old file then stays until the new one takes its name. The
  copy is made from `target`, so a link still works. Test: `--force` over a file that does not parse, with the first
  rename refused, and with all refused: the old text is in a file each time. One mutant: the failed copy is swallowed.

**N1. The refused target of a link is not "the write fails".** `src/server/installer.ts:700-707`. Where a settings file is
a link and its target is held past the last try, `EPERM` takes D1440's branch for a target that cannot be written: the
link is replaced by a plain file, with a warning. Run: the target is as it was, the link is gone. No text is lost, and it
is older than this unit. D1932 reads as if the write failed. Say so in D1932's comment line, or put it on the beta.7 list;
on Windows a held file and one that may not be written give the same code.

**N2. The named call still misses the notes of a worker a merge brought with no registration.** `src/flat-store.ts:3637`,
by reading; the hand-over and D1933's comment say it. D1928 names such a worker, so its reply still gives a call that
finds a part, while the changelog says the call "finds everything in that lane". Neither "Known in this build" nor the
beta.7 list holds it. One row in section 2 of the list, and a few words in the changelog.

**N3. A stale comment.** `tests/journal/steps/journal-install-u30-fixes.steps.ts`, above the changed line: "Windows alone
takes the old file away first." It is no longer so. Delete it.

**N4. Two of my twelve hand mutants survive.**
- `Atomics.wait` taken out of `rename-over.ts`: the six tries then run without a pause and all tests stay green,
  so the "half a second" the changelog promises is not held. Assert that the always-refused case takes at least 600 ms.
- `workerLaneOf(...)?.sessionId === named` made `!== null` in `flat-store.ts`: a client's own session id is then read as a
  lane. The test expects nothing for it either way. Add a note whose metadata names the client's session, and expect it.

## Boundary inventory

| Door | Foreign party | Where the input comes from | Who listed the domain |
|---|---|---|---|
| Install's writers, ccr's configuration, the marker | the file system of Windows | hand-written refusals; what Windows answers is not recorded | the three codes are the brief's; the writers I counted in `src/` |
| The search's filter | the calling agent | the reply's own words, parsed and made | one kind of worker with hooks, one without |
| The interrupt hook | Claude Code | recorded payload and transcript, the command alone made longer | sizes chosen by the brief |
| The start hook, `export` with `session` | git, the file system | real worktrees made by git | the characters of D1860 |

## What I ran, by rung

- **Far side.** No record of a refused rename on Windows exists: not run, and only the Windows lane can show it. For C the
  recorded Esc was replayed through the real hook. For D git itself made the worktrees.
- **A, built thing.** A settings file, an instructions file and `writeAtomic` (Codex's and Antigravity CLI's hooks files).
  Refused once: the new text, two tries. Refused always: the old text, six tries, about 625 ms, nothing beside it. A refusal
  aimed at the second try is never met, since the first succeeds. Another code: thrown at once. The real `install` with
  `settings.json` always refused says "Claude Code could not be wired", ends as incomplete and leaves the file as it was.
- **A, every `unlinkSync` and `rmSync` beside a `renameSync` in `src/`.** None removes a developer's file ahead of its
  replacement. The one move ahead of it is F1. `backupCorrupt` moves a directory only, and copies a file.
- **B, built thing.** The real `treecontext run`, then the reply's own call: 4 of 4 entries that hold the words for a worker
  with hooks, 3 of 3 for one without, `best_entry` among them. The fifth row was an empty first moment of my probe; a listing
  by time with no words shows it too. A prefix of the lane, the id without `worker-`, upper case, the client's id, null,
  an empty text and a list find nothing. The main session's id finds its captured entry alone, as before. With a row of the
  same lane in another namespace, each namespace finds its own rows only. Another key beside the lane still narrows.
- **B, nothing else moved.** `search-page-differential` passes, and `git diff` over `tests/fixtures` is empty.
- **C, built thing.** Inputs of 499, 500, 501, 600, 8000 and 9000 characters: the hit shows the line, its words find the
  entry, the export by id holds the whole input and the line once. The index boundary is 8000 at the two largest. Also a
  `Read` with a long path, an emoji at the cut, and a `treecontext_delete`. A stopped `treecontext_insert` is indexed by its
  tool name alone, so the words do not find it: that is D261's rule.
- **D, built thing.** Names with a carriage return, U+2028, U+202E and an escape: none reaches the packet or the export. A
  newline still places the session outside git, as before.
- **E, built thing.** Refused for a marker that exists, a new marker and a namespace annotation: nothing is left, and the old
  marker reads as it did.
- **Mutation.** The unit's 12 rows and the 4 re-aimed: 16 RED. Mine: 10 RED, 2 survive (N4).
- **Named tests.** 13 files, 333 passed: the differential, the worker's lane, the aside, the interrupt, the printed fields,
  the session's place and identity, the install fixes, ccr's pane, the guards, the filter, the release's words.
  Typecheck, lint and release-scan are clean.
- **Not run.** The whole suite, the whole mutation table, the docket lint, macOS, Windows.

## The rules of the unit

- The owner's decisions: none taken. D1932 and D1933 are new rows marked `[I]`; no existing row changed, `[V]` or not.
- Scenarios: no step or title changed. One comment in `journal-install.feature` did, and it is right to.
- Private text: none in the six commits' files. The base commit e871c8c2 still holds a home path in the brief's first text,
  as the hand-over says, and is on no remote branch: it reaches the public history when the branch is pushed, unless the
  owner has it squashed.
- Not to build: claims 5, 6 and 7 are not built. Claim 6 is under "Known in this build"; all three are on the beta.7 list.

## Counts of the new bindings

Hollow 0; half-lit 1 (D1932's promise for ccr's configuration is bound with `backedUpTo: null` alone, which is how F1
passed); vacuous 1 (the client's id in the lane test, N4); narrowed 1 (the refusals are the test's own); unlit 0; absent 1
(no recording holds a stopped call with a long input); mirror 0.
