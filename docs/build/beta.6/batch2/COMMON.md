# beta.6 build batch 2: rules for builders, reviewers and fixers

Repo: treecontext, branch `beta.6/scoping`. TypeScript, Node >= 24.16, a SQLite journal for coding agents, built
under aBDD: feature files in `features/`, every ruling in `features/DOCKET.md` (rows `D<n>`), step definitions in
`tests/journal/steps/`, stand-ins only in `tests/journal/standins.ts`. Read `AGENTS.md`. Batch 1's hand-overs
(`docs/build/beta.6/u1-*.md` to `u4-*.md`) show the expected shape of a hand-over.

The owner is asleep and nobody answers questions. Where a choice is the owner's (a behaviour the docket does not
already settle), do NOT decide it: make the narrowest choice that keeps the brief's ruled behaviour, mark it in the
code comment and the hand-over, and write it under "For the owner" with a recommendation.

The coordinator's design notes (the "notes" a brief cites: recs-reads, recs-smalls, recs-turns and their design and
attack drafts) are outside the repository; the path is in your prompt. They are reference, read-only. Verify every
claim of theirs you build on against the source; list each one you found wrong.

## Builder

- You start in a fresh git worktree. FIRST: `git checkout -b <your branch> <base given in your prompt>`.
  If `node_modules` is missing, link it from the main checkout (path in your prompt). Never run npm install or ci.
- Behaviour changes go charter first (AGENTS.md): the scenario in `features/`, the docket row in `features/DOCKET.md`,
  then code, then bindings. New docket rows take numbers ONLY from your brief's range, follow the grammar of recent
  rows (D1739 to D1741, D1730), and carry a `#` comment saying where the row comes from. Rows the owner ruled on
  2026-12-02 (named in your brief as ruled) are written `[V]`, citing "the owner's ruling of 2026-12-02, by a
  structured question: the option he chose, in the coordinator's wording". Anything else you add is `[I]`.
  Run the docket lint the repo uses and add no new finding beyond your rows' `[I]` marks.
- Build ONLY what the brief lists.
- Prove narrowly: the test files your brief names and any you touch, the feature shards you touched,
  `npm run typecheck`, `npm run lint`, `tests/feature-guards.test.ts`. No full suite: at most 3 to 4 heavy test runs
  run at once on this machine across all agents, so run one test command at a time, in the foreground, with a
  timeout. For each behaviour fix, do a revert check: undo the fix, see your new test fail, restore. Where the
  mutation table (`tests/mutants/`, `scripts/mutation-check.mjs`) covers the area, add rows for your fix and run
  those rows only.
- The repository is public: no home paths, host names, account names or user name in any committed file. Run
  `npm run release-scan` before your last commit.
- Write your hand-over to `docs/build/beta.6/<unit>.md` and commit it on your branch with the work: what was built
  (file:line), what you tried and rejected, what surprised you, which of your choices a reviewer is likely to question
  and why, each wrong claim of the notes, tests run with results, revert checks, mutant rows, what was NOT done and
  why, "For the owner". Counts for your new bindings: hollow / half-lit / vacuous / narrowed / unlit / absent / mirror.
- Commit messages in the repo's style, ending with `Co-Authored-By: Claude <noreply@anthropic.com>`. Do not push,
  merge, tag or touch `main`. Never change global client configuration (~/.claude, ~/.codex, ~/.gemini, ~/.treecontext);
  tests use sandbox homes. Leave the tree clean.

## Reviewer (failure ladder)

- Work in the builder's worktree (path in your prompt), read-only for tracked files. Probe files are allowed and are
  deleted before you finish (`git status` clean, HEAD unchanged).
- (1) Boundary inventory first, reading only: each door the change touches, the foreign party behind it, the
  provenance of every stand-in's input (recorded / cited / hand-written), who enumerated the domain of every
  "every/never". (2) Each rung's own catch, far side first: a census against the foreign system's record where one
  exists, then mutation (mutate the fix, see the named test go red), then executing the built thing. (3) A report
  line per rung: which catch ran, against what; "not run" is allowed and must be said. (4) Counts: hollow / half-lit /
  vacuous / narrowed / unlit / absent / mirror.
- Also check: did the builder decide anything that was the owner's? Does the work match the brief and the ruled rows
  word for word? Is anything private in a committed file? Did the builder touch anything outside the brief?
- Verdict, on its own line: `VERDICT: MERGEABLE`, `VERDICT: MERGEABLE WITH NOTES` or `VERDICT: FIX FIRST`; each
  finding with file:line, a reproduction and a fix. Named test files only, one at a time.
- Write the review to the file your prompt names (outside the worktree; the coordinator commits it).

## Fixer

- A new agent. Read the brief, the builder's hand-over and the review. Work in the builder's worktree on its branch.
  Fix every FIX FIRST finding, and each note that is cheap and plainly right; for any finding you reject, say why.
  Same proof rules as the builder. Append a "Fix round" section to the hand-over and commit.
