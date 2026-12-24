# Unit u27-dependencies: the development dependencies moved to their latest versions (D1714; ruled 2026-12-02)

Branch `b6/u27-dependencies`. Docket range D1839 to D1841. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch8/COMMON.md` and the files it names, with one exception that is this unit's
whole point: you DO run `npm install` in your own worktree (never in the main checkout, and never a link to its
`node_modules`): make a real `node_modules` of your own with `npm ci` first.

## What the owner ruled (recs-smalls, Part 1 item 11, and Part 2 C7)

The dependency bump is in beta.6, on its own branch, with the suite and the three-system matrix run on that
batch alone. Order: gherkin-node-test 0.13 pinned exactly if it is out (it is not: 0.12.1 is the newest; note it
and leave it); the vitest family together; `@types/node`; `oxlint` alone. The dependency bot's pull requests
close as replaced; they are never merged to `main`.

The bot's open pull requests name the candidates: number 21 (a group of eight: `@modelcontextprotocol/server`
and `client` 2.4.0 to 2.5.0, `@types/node`, `@vitest/coverage-v8` and `vitest` 5.1.1 to 5.1.2, `oxlint`, `tsx`,
`vite`) and number 19 (`cross-spawn` 7.0.6 to 7.1.2). Read them with `gh pr view <n> --repo bingh0/treecontext-mcp`.

- Bump the DEVELOPMENT dependencies, in the ruled order, one commit for each step, so that a step that breaks
  something can be dropped alone: the vitest family; `@types/node`; `oxlint`; then the rest of the development
  ones the bot names (`tsx`, `vite`).
- What the package ships to users is not a development dependency and was not ruled: the MCP SDK
  (`@modelcontextprotocol/server`; and `client` if it is one), `cross-spawn` if it is one. For each: read its
  changes between the two versions (its changelog or release notes) and what of them touches this code; try the
  bump in a commit of its own AFTER the others; run the server's tests on it; and put the choice to the owner
  with what you found. Leave that commit on the branch, last, so the coordinator can keep or drop it.
- After each step: typecheck, lint (a new lint rule that fires is fixed or, if it is noise, said), the docket
  lint with the corpus, `tests/feature-guards.test.ts`, `tests/mutation-table-guard.test.ts`, and the test files
  under `tests/server/` and `tests/hooks/` one at a time. No full suite: the coordinator runs it on your
  worktree. Say exactly which step each failure came with.
- `package-lock.json` changes only by `npm install` of the named packages; no other package moves unless a
  bumped one requires it, and then say which.
- A docket row records the bump and the versions; the changelog gets a line only if a developer who installs the
  package would notice anything.

Hand-over: `docs/build/beta.6/u27-dependencies.md`, with a table: package, from, to, development or shipped,
what its notes say that matters here, result.
