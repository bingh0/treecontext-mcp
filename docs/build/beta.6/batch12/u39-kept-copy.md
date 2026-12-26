# Unit u39-kept-copy: an edit made before the upgrade is kept as a copy

Branch `b6/u39-kept-copy`. Docket range D1890 to D1894.
Rules: `docs/build/beta.6/batch12/COMMON.md` and the files it names. Finding: `gate-batch11.md`, "For the owner" item 1,
and u38's hand-over. Ruled 2026-12-26: "fix lost edits as proposed".

## What is wrong

A reinstall keeps a copy of the reference skill or a hook script the developer edited since install wrote it, under
`replaced/<UTC moment>/` beside install's record (D1762; `src/server/installer.ts`, the two places marked D1762, and the
function that names the folder). It can tell an edit only where its record names the file with the hash it wrote.
`0.1.0-beta.5` and earlier kept no such record. So at the first beta.6 install over an older one the file is not in the
record, the edit is replaced, and no copy is kept. The README and the changelog warn of it; a warning is read after the
edit is gone.

## Fix

- At an install whose record does not name the file: where the file exists and its bytes differ from what this build is
  about to write, keep a copy in the same `replaced/<UTC moment>/` folder, by the same code, and say it in the same line
  install prints for a kept copy, with one clause that says why (the file is from an earlier install, so install cannot
  tell an edit of yours from an older build's text).
- This also copies an untouched file of an older build. That is the price and it is accepted: the copy is small, is made
  once (the next install has a record), and treecontext never deletes it. Do not ship or compare hashes of earlier
  builds' files to avoid it.
- It covers every file install writes whole and may replace: the skill's `SKILL.md`, each hook script, the launcher.
  List them from the source and say in the hand-over which you covered and which need no copy, with the reason.
- Nothing changes where the record names the file (D1762 as built), where the bytes are equal (`writeOwnScript`,
  D1858: nothing is written and nothing copied), at a dry run (it says what it would copy), or at uninstall.
- The README's and the changelog's warning become the true sentence: the copy is kept, and where.

## Proof

- An install of the published `0.1.0-beta.5` in a throw-away home (the globally installed one may be RUN with HOME set
  to the throw-away home; if it is not installed, build the tag in a scratch worktree), an edit to the skill and to one
  hook script, then this build's install: both copies are there byte for byte, the line is printed, the new files are in
  place, and a second install copies nothing. Red without the fix.
- A scenario beside D1762's in the install feature; mutant rows; the page test for the changed sentences.
- Typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard, the test files that name
  what you change.

Hand-over: `docs/build/beta.6/u39-kept-copy.md`.
