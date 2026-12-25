# Gate: beta.6 build batch 11, unit u38-docs

Read on 2026-12-25 by the main session on the strongest model, with no agent. Branch `b6/u38-docs` at 5796de5, on
`beta.6/scoping` with every other unit merged. Two reviews: FIX FIRST, fixed; MERGEABLE WITH NOTES, all six notes
done by a third agent; then one change of this gate's own (below).

| Unit | Verdict | In one line |
|---|---|---|
| u38-docs | MERGE | The pages say what the merged build does; each changed sentence was checked by running the build, the upgrade and the way back against the published beta.5. No behaviour, no scenario text and no docket row changed. Five items for the owner. |

## What I read and changed, and what I did not

- **Read:** both reviews' results, the hand-over's questions, and the README's "Upgrading to `0.1.0-beta.6`"
  paragraph whole, because it is the text a developer acts on with his journal at stake. The rest of the diff: not
  read; I rely on the second review, which found no false sentence among the changed ones it ran and thirty-odd
  untouched ones (Linux only).
- **Changed at the gate: "Going back" no longer tells anyone to delete a file of the store.** As reviewed, step 3
  had the developer delete `treecontext.db-wal` and `treecontext.db-shm` beside the copy he restores, and a
  paragraph in bold warned him to delete a log nowhere else, since in a project first used under beta.6 it can hold
  every note (the notes fixer ran that: 30 of 30 lost). A step that is safe only where a warning is read is the
  wrong step. Now: move `treecontext.db` and the two files into a folder of their own, copy the `.bak` to the
  store's name, keep what was moved (beta.6 opens it again), and "Never delete a `treecontext.db-wal`". The test
  that holds the steps and two mutant rows follow. **Not run by me against beta.5:** the moved-aside variant; the
  reviewed variant was (delete, then restore: opens at 54). Moving three files in place of deleting two changes
  nothing beta.5 sees. The smoke tests run it.
- **Also:** the 6.6 s for the first open says that it is one machine's measure.
- **Ran:** `tests/release-notes-words.test.ts`, `tests/mutation-table-guard.test.ts`,
  `tests/server/readme-commands.test.ts` after the change: green.
- **Not run by anyone:** the `npm install -g treecontext-mcp@0.1.0-beta.5` line itself, Windows, macOS, a live
  client, the full suite on this branch (it runs once after the merge with the mutation and flake branches).

## For the owner

1. **An edit you made to the reference skill or a hook script before the upgrade is lost at the first beta.6
   install, without a copy** (beta.5 kept no record of what it wrote, D1762). The README and the changelog now warn.
   *The hand-over recommends:* at an install whose record does not name the file, keep a copy when the bytes differ.
   *The gate's view:* yes, and before the release if you rule in time: it is small, and a warning in a README is read
   after the edit is gone.
2. **Nothing tells a developer that a project's `AGENTS.md` block is old;** install refreshes the global files, not
   a project's. *Recommendation:* a doctor line, after beta.6.
3. **The instructions card still says "in order: chapter, bookmark, recent developer turns"**, true but where a
   newer decision opens the packet; its bytes are pinned and it is near its limit. *Recommendation:* leave it.
4. **The export tool's description, its `form`, the CLI help and a handoff file's `holds` line say "chapter
   summaries and subagent summaries", and a tagged decision goes in too.** D177 uses the same words, so either the
   words or the export is wrong. Yours.
5. **A whole export of beta.6 imports into beta.5** (30 of 30, as handoff entries): a way back for a project first
   used under beta.6. Left out of the README, since a whole export can carry secrets. *The gate's view:* leave it
   out; say it to someone who asks.
