# u27-dependencies: the development dependencies at their latest versions, and the shipped MCP SDK as a choice

Branch `b6/u27-dependencies`, base `68830e2`. Docket rows D1839 [V], D1840 [I], and D1841 [I] in the last commit
only. No scenario, no source file, no migration. A second builder finished it: the first made `node_modules` with
`npm ci`, built `dist` and ran the baseline, and moved no package.

Versions are the registry's `latest` on 2026-12-25. The bot's pull requests (21 and 19) are older for three packages:
`oxlint` (1.98.0 there), `vite` (8.4.4) and the MCP SDK (2.5.0). Neither pull request was closed or touched.

## The packages

| step | package | from | to | kind | what its notes say that matters here | result |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `vitest`, `@vitest/coverage-v8` | 5.1.1 | 5.1.2 | development | fixes only; an error in the global setup is now reported as itself, not as "no test files" (this repository has a global setup) | green |
| 2 | `@types/node` | 26.6.6 | 26.6.12 | development | types only | green |
| 3 | `oxlint` | 1.94.0 | 1.99.0 | development | its breaking changes are the bare `--no-ignore` flag, which no script here passes, and parser internals; new rules are outside the "correctness" category this repository turns on | green, no finding; the same 81 rules over the same 706 files as 1.94.0 |
| 4 | `tsx` | 4.23.15 | 4.23.16 | development | fixes to its transform cache: it no longer deletes the shared temporary directory, and expiry scans of several processes no longer collide (many tests start `tsx` children at once) | green |
| 5 | `vite` | 8.3.8 | 8.4.6 | development | a minor, no breaking change named, with rolldown 1.2.19 to 1.6.0; its development server no longer adds `require()` to a file with no import or export | green |
| 6 | `@modelcontextprotocol/client` | 2.4.0 | 2.6.0 | development (the tests' and the benchmarks' client) | see the server package below; a new dependency, `@opentelemetry/api` | green against the server package still at 2.4.0 |
| 7 | `cross-spawn` (lock file only) | 7.0.6 | 7.1.2 | development (only the test client brings it) | command-injection fixes on Windows; on Windows a command run through `cmd.exe` must now be one program, its arguments apart | green on Linux, where its Windows path does not run |
| 8, last commit | `@modelcontextprotocol/server` | 2.4.0 | 2.6.0 | SHIPPED | below | green; the owner's choice |
| not moved | `gherkin-node-test` | 0.12.1 | | development | 0.13 is not out; 0.12.1 is the newest | |
| not moved | `typescript` | 7.0.2 | (7.1.2 is out) | development | not named in the brief or by the bot | tried outside the tree, see "For the owner" |

`cross-spawn` 8.0.0 is out; the test client admits `^7.0.5`, so 7.1.2 is the newest it can have.

## What else moved in the lock file

- Step 1, required by the new versions: `@vitest/mocker` and `@vitest/spy` 5.1.2. Chosen by npm inside the asked
  range: `@vitest/istanbul-lib-coverage` and `-report` 2.2.0 (asked: `^2.1.1`) and `magic-string` 1.4.5 to 1.5.3
  (asked: `^1.4.5`, so the old one would have done; npm moved it with `vitest`, and the lock file was not edited by
  hand to undo that).
- Step 5: `rolldown` and its per-system packages 1.6.0, `@rolldown/pluginutils`, `@oxc-project/types`, `postcss`
  8.5.35, `source-map-js` 1.3.0. Six packages of rolldown's WebAssembly build are gone. One is new:
  `napi-windows-process-start-time` 0.1.0, an optional native package that `vite` installs on Windows alone (its
  maintainer is a vite maintainer). The Windows run of the matrix is the first to load it.
- Step 6: `@opentelemetry/api` 1.9.1; until step 8 the client holds a copy of `@modelcontextprotocol/core` of its own.
- Step 8: `@modelcontextprotocol/core` 2.6.0; `@opentelemetry/api` changes from a development to a shipped package.

The machine's npm is set to `legacy-peer-deps`. The lock file of step 5 was also installed with that setting off
(`npm ci --legacy-peer-deps=false`), as the hosted runners do: it installs.

## Tests

After each step, 1 to 8: `npm run typecheck`, `npm run lint`, the docket lint with the corpus (144, as on the base;
145 with D1840 and 146 with D1841, the marks of the two `[I]` rows),
`tests/feature-guards.test.ts`, `tests/mutation-table-guard.test.ts`, then the 114 test files under `tests/server/`
and `tests/hooks/`, each in a process of its own, one at a time. All green after every step: no step brought a
failure. The machine was heavily loaded throughout (load average 14 to 75).

On the baseline one file failed once, `tests/hooks/codex-turns.test.ts` (the hook under a locked store, a time
bound), under load; run again alone it passed, and it passed in all eight later passes.

With step 8, also: the 23 test files at the top of `tests/` that use the SDK, and the shards of storage, clients,
handoff, runs, agent-surface, session-namespace and namespaces: 30 of 30 green. `npm pack` and
`npm run install-smoke` (the tarball installed into a throwaway home, `doctor` passing): green.

Not run: the full suite and the three-system matrix (the coordinator's). No mutant row and no revert check: no
source changed. New bindings: none, so hollow, half-lit, vacuous, narrowed, unlit, absent and mirror are all 0.

## The shipped package: `@modelcontextprotocol/server` 2.4.0 to 2.6.0

What this code uses of it: `McpServer`, `registerTool` with zod input schemas, and the stdio transport. No HTTP
transport, OAuth, resources, `outputSchema`, `structuredContent` or extension; most of the notes are about those.

What touches this code:

- **A new shipped package.** Since 2.5.0 the server package depends on `@opentelemetry/api` (`~1.9.0`, Apache-2.0,
  no dependency, no install script, no native part) and loads it at start. Telemetry is off unless the server is
  built with `openTelemetry: true`, which treecontext does not pass. A user's install goes from four
  packages to five, and those packages from 17.1 MB to 21.9 MB on disk.
- Large messages over stdio are read in linear time (2.6.0); before, each chunk copied and scanned all that had come.
- Two endless error loops of the stdio reader are fixed (2.6.0); this server reaches neither (it sets no encoding
  on stdin and no larger buffer).
- An invalid request of a method of the protocol is answered with `-32602` in place of `-32603` (2.6.0).

What was checked beside the tests: the built server was started in an empty home on both versions and sent the same
14 requests as raw lines: initialize, the tool list, an insert, a search, a status, a 3 MB insert, and requests that
are malformed, name no tool, name an unknown tool or call an unknown method. The replies are the same but for ids,
moments and timings, the tool list included; standard error is empty and the exit is 0 on both. The change to
`-32602` did not show: the malformed tool calls sent were answered `-32602` on 2.4.0 too.

## For the owner

1. **Keep or drop the last commit (the shipped MCP SDK).**
   - A. Keep it. Weakness: every user's install gains a package whose code treecontext never turns on, and 2.6.0 is
     eight days old.
   - B. Drop it for beta.6. Weakness: D322 says a release with a dependency behind its latest stable is not ready,
     "every development and release dependency"; beta.6 would need a recorded exception. The test client stays at
     2.6.0 and speaks to a server at 2.4.0, which step 6 shows green.
   - Recommended: A. The brief says the shipped package was not ruled; D322 (ruled 2026-10-31) does cover it, so
     dropping is what would need a new ruling.
2. **`typescript` 7.1.2 is out (2026-12-17) and is now the one declared package behind.** D322 asks for it before the
   release; the brief names no such step, so it was not moved. Tried from a folder outside the tree: both projects
   check with no error, and the build's `.js` and `.d.ts` files are byte for byte the same as with 7.0.2.
   Recommended: one more step of this kind.

## Found on the way, not fixed

`npm run test:coverage` and `npm run coverage:merge` cannot run in any checkout: `scripts/coverage/` is not in the
repository and never was, because the line `coverage/` of `.gitignore` matches it too. `vitest.config.ts` names
`scripts/coverage/provider.ts` as its coverage provider, so `vitest --coverage` fails on loading it, before and after
this unit. The new `@vitest/coverage-v8` was therefore run only with its own provider named on the command line, on
one test file: it runs and reports.

## What a reviewer is likely to question

- Seven commits where the order names three steps and "the rest": `tsx`, `vite`, the test client and `cross-spawn`
  each have one, so that any of them can be dropped alone.
- The client was moved as a development package: it is in `devDependencies`, and nothing under `src/` imports it.
- `cross-spawn` was moved with `npm update cross-spawn`, since `npm install cross-spawn` would have declared it as a
  dependency of this package.
- No changelog line for steps 1 to 7: nobody who installs the package gets any of them.

## Claims of the brief and the notes found wrong

- The brief: what ships "was not ruled". D322 rules it in general (above).
- The notes (C7) name the bot's pull request 18; the open ones are 19 and 21.
