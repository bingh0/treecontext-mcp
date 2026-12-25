# u27-dependencies: the development dependencies at their latest versions, and the shipped MCP SDK as a choice

Branch `b6/u27-dependencies`, base `68830e2`. Docket rows D1839 [V], D1840 [I], and D1841 [I], which came
with step 8 alone. No scenario, no source file, no migration. A second builder finished it: the first made
`node_modules` with `npm ci`, built `dist` and ran the baseline, and moved no package.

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
| 8 (6c3e474) | `@modelcontextprotocol/server` | 2.4.0 | 2.6.0 | SHIPPED | below | green; the owner's choice |
| 9, fix round | `typescript` | 7.0.2 | 7.1.2 | development | stricter checks of conditional types and new DOM types; no change of emitted code named | green; see "Fix round" |
| not moved | `gherkin-node-test` | 0.12.1 | | development | 0.13 is not out; 0.12.1 is the newest | |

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
  built with `openTelemetry: true`, which treecontext does not pass. This commit is not what brings it to a user:
  the range was `^2.4.0` and the package ships no lock file, so npm already gives a new install 2.6.0 and
  `@opentelemetry/api`, `0.1.0-beta.5` included. An install made before 2.5.0 came out (2026-12-08) has four packages
  and goes to five at its next install, 17.1 MB to 21.9 MB on disk, with this commit or without it.
- Large messages over stdio are read in linear time (2.6.0); before, each chunk copied and scanned all that had come.
- Two endless error loops of the stdio reader are fixed (2.6.0); this server reaches neither (it sets no encoding
  on stdin and no larger buffer).
- An invalid request of a method of the protocol is answered with `-32602` in place of `-32603` (2.6.0).

What was checked beside the tests: the built server was started in an empty home on both versions and sent the same
14 requests as raw lines: initialize, the tool list, an insert, a search, a status, a 3 MB insert, and requests that
are malformed, name no tool, name an unknown tool or call an unknown method. The replies are the same but for ids,
moments and timings, the tool list included; standard error is empty and the exit is 0 on both. The change to
`-32602` did not show in those, since malformed tool calls were answered `-32602` on 2.4.0 too. It does show
elsewhere (the review's run): `tools/list` with `cursor: 7`, or an `initialize` with a wrong `protocolVersion`, is
answered `-32603` by 2.4.0 and `-32602` by 2.6.0, with "Invalid params for ..." ahead of the text. It is harmless:
nothing under `src/` or `tests/` reads that code for those methods.

## For the owner

1. **The shipped MCP SDK: which versions do we accept, and which do we test?** A new user already gets 2.6.0,
   whatever is chosen here, unless the version is pinned (`0.1.0-beta.5` installed today gets it too).
   - A. Keep the commit: the lowest version accepted becomes 2.6.0, the one this repository tests. Weakness: 2.6.0 is
     eight days old, and an install that still holds 2.4.0 gains `@opentelemetry/api`, whose code treecontext never
     turns on (it gains it at its next install in B too).
   - B. Drop the commit: this repository tests 2.4.0. Weakness: new users still get 2.6.0, untested here; and
     D322 ("every development and release dependency" at its latest stable) would need a recorded exception.
   - C. Pin `2.4.0` exactly, the only way to hold users there. Weakness: it goes against D322, and users get no fix of
     the SDK until we release.
   - Recommended: A.
   The same holds for the other shipped ranges (`smol-toml`, `zod`) at any release: a user gets the newest version
   the range admits, tested here or not. Whether to pin is the owner's, and not this unit's.
2. **`npm run test:coverage` and `npm run coverage:merge` call scripts that are in no commit (below): add
   `scripts/coverage/` to the repository, or remove the two scripts and the provider line of `vitest.config.ts`?**

## Found on the way, not fixed

`npm run test:coverage` and `npm run coverage:merge` cannot run in any checkout: `scripts/coverage/` is not in the
repository and never was, because the line `coverage/` of `.gitignore` matches it too. `vitest.config.ts` names
`scripts/coverage/provider.ts` as its coverage provider, so `vitest --coverage` fails on loading it, before and after
this unit. The new `@vitest/coverage-v8` was therefore run only with its own provider named on the command line, on
one test file: it runs and reports.

## What a reviewer is likely to question

- Seven commits where the order names three steps and "the rest": `tsx`, `vite`, the test client and `cross-spawn`
  each have one, so that a step can be dropped. Not every one drops with a plain `git revert`: see "Fix round", N4.
- The client was moved as a development package: it is in `devDependencies`, and nothing under `src/` imports it.
- `cross-spawn` was moved with `npm update cross-spawn`, since `npm install cross-spawn` would have declared it as a
  dependency of this package.
- No changelog line for steps 1 to 7: nobody who installs the package gets any of them.

## Claims of the brief and the notes found wrong

- The brief: what ships "was not ruled". D322 rules it in general (above).
- The notes (C7) name the bot's pull request 18; the open ones are 19 and 21.

## Fix round

By a new agent, after `docs/build/beta.6/review-u27-dependencies.md` (FIX FIRST: F1, notes N1 to N5). No source, test
or setting changed.

- **F1, fixed in the three texts.** Confirmed first: `treecontext-mcp@0.1.0-beta.5` installed from the registry into an
  empty folder gets the SDK's server 2.6.0 and `@opentelemetry/api` 1.9.1. "For the owner" 1 and the section on the
  shipped package above are rewritten in place; so are the changelog's line and D1841, in a commit of their own.
- **N1, corrected** in the section on the shipped package.
- **N2, two release notes that touch the Windows tests.** Neither has run on Windows; if the Windows lane goes red, look
  here first.
  - MCP client 2.6.0: on Windows a variable in `StdioClientTransport`'s `env` now replaces the inherited one whatever
    its letter case, so a `Path` given there becomes the server's whole `PATH`. The tests and their stand-ins pass whole
    environments. All start `process.execPath`, an absolute path, so the server is still found.
  - `cross-spawn` 7.1.0: on Windows an argument with a line break throws when the command runs through `cmd.exe`. The
    same absolute path means `cmd.exe` is not used.
- **N3, the age of the versions on 2026-12-25.** `vite` 8.4.6 was published on 2026-12-24 and `rolldown` 1.6.0 on
  2026-12-23, one and two days before. `typescript` 7.1.2 and the SDK's 2.6.0 are of 2026-12-17. The first three are
  development only.
- **N4, dropping a step.** Tried with `git revert` from step 9 (541aef5), in a scratch clone: clean for `@types/node`,
  `cross-spawn`, the SDK server and `typescript`; a conflict in `package.json` and the lock file for `vitest`, `oxlint`,
  `tsx` and `vite` (neighbouring lines; `tsx` was clean until `typescript` moved beside it), and in the lock file for
  the MCP client. Those need the lock file made again with npm. To drop the SDK server, revert the commit that corrects
  D1841 and the changelog first (796508a), then 6c3e474: tried, the package and lock files revert cleanly, and
  `features/DOCKET.md` conflicts where D1840's row meets D1841's (keep D1840 as it stands, remove D1841). This hand-over
  then still describes the SDK step and needs a word.
- **N5** (conflicts with today's `beta.6/scoping`) is the coordinator's; nothing was merged or rebased.

**Step 9, `typescript` 7.0.2 to 7.1.2**, in a commit of its own, under the owner's standing rule and D322; D1840 now names
it. Its announcement names stricter checks of distributed type parameters, new DOM types and options this repository
does not set. In the lock file only `typescript` and its per-system packages moved, with one new,
`@typescript/typescript-android-arm64` (optional). No new install script; `npm audit` finds nothing and the registry
signatures verify.

| check, with 7.1.2 | result |
| --- | --- |
| typecheck (both projects and the whole-project ratchet) | green, 0 errors |
| lint | green |
| build against the 7.0.2 build of the same commit | all 212 `.js` and 212 `.d.ts` files byte for byte the same; the 424 source maps differ (an empty `sourceRoot` is no longer written, and 55 differ in their mappings), and they are not shipped |
| `tests/feature-guards.test.ts`, `tests/mutation-table-guard.test.ts` | 20 of 20, 1 of 1 |
| `tests/scripts/tsc-ratchet.test.ts`, `tests/server/as-is-capture-drain.test.ts` (builds the package) | 11 of 11, 3 of 3 |
| `tests/release-notes-words.test.ts` | 15 of 15 |
| docket lint with the corpus | 146, as before |

Nothing declared is behind now: each of the 22 packages of `package.json` was compared with the registry's `latest`, and
`npm outdated` lists none. `cross-spawn`, which is not declared, stays at 7.1.2 (above).

Not run: the full suite, macOS, Windows, `npm run install-smoke`, and the 114 files of `tests/server/` and `tests/hooks/`
on step 9 (the built code is the same bytes). New bindings: none; all seven counts are 0.
