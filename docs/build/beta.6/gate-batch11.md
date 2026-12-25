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

## After the smoke tests (`smoke-beta6.md`)

One failure, and it was this gate's own sentence. I had written that the files moved aside can be "put back in place
of the copy". Where beta.5 was killed on the copy, its `-wal` and `-shm` stay in the folder; the moved
`treecontext.db` put beside them gives "malformed database schema", and SQLite writes the other store's log into the
file, so what was written under beta.6 is lost (reproduced 2 of 2; with the copy's files moved out first, all 29
rows are there). The README now says: first move the copy's three files into another folder, then copy the kept
files back; never put a `treecontext.db` beside a `-wal` or `-shm` that another one left. The page test holds both
sentences. It also says that `treecontext stores sweep`, which doctor suggests after an upgrade, deletes the copy
the way back needs.

The lesson for the release: this paragraph was changed twice after its last independent run. It is run once more,
whole and as written, by whoever does the release's smoke test.

Everything else the smoke tests ran passed: the tarball's 441 files; install at three client versions, a second
install byte for byte, uninstall beside other tools' hooks; the server over stdio; 45 recorded payloads through the
installed hooks and 18 rows read from SQLite; the upgrade from the published beta.5 (54 to 56, 14 of 14 rows
unchanged); the way back after a kill with a 721 KB log; the real Codex 0.180.0 and agy 1.6.4 in throw-away homes.

Seen there, for the owner's list: install says `[created]` for a `config.toml` or `.claude.json` that existed and
that it only added to; install rewrites `.claude.json` and `settings.json` with its own spacing, and a number past
2^53 in them loses digits (u35's review, note 6, said the same of `settings.json`).
