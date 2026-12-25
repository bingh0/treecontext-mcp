# Review of u27-dependencies, round 1

Branch `b6/u27-dependencies` at 6c3e474, base 68830e2. Everything was run in scratch clones; the worktree is clean and
its HEAD has not moved.

VERDICT: FIX FIRST

The lock file and the version moves are sound. No package change needs redoing. The fix is to text only: the choice put
to the owner, the changelog line and row D1841 rest on something that is not so (F1). Steps 1 to 7 could merge as
they are, less the hand-over's text.

## Findings

### F1 (fix first). Dropping the last commit does not keep users on the MCP SDK 2.4.0

`package.json` declares `^2.4.0`, and the package ships no lock file. So npm already gives a new install 2.6.0.

| installed into an empty folder today | SDK server | `@opentelemetry/api` |
| --- | --- | --- |
| `treecontext-mcp@0.1.0-beta.5` from the registry | 2.6.0 | 1.9.1 |
| the tarball of 82c3ee4 (last commit dropped) | 2.6.0 | 1.9.1 |
| the tarball of 6c3e474 (last commit kept) | 2.6.0 | 1.9.1 |

Without `treecontext-mcp` itself, the installed packages take the same 21912 kB in the last two. Three texts are
therefore wrong:

- `docs/build/beta.6/u27-dependencies.md`, "For the owner" 1. Option A's weakness ("every user's install gains a
  package") is as true of B. Option B ("drop it for beta.6") only means that this repository tests 2.4.0 while new users
  run 2.6.0. The section on the shipped package ("goes from four packages to five") has the same fault.
- `CHANGELOG.md:5`: "Your install gains one package". Not so for anyone who installed beta.5 since the SDK's 2.5.0 of
  2026-12-08.
- `features/DOCKET.md`, D1841: "with it a user's install gains `@opentelemetry/api`".

Fix: put the real choice to the owner. (A) Keep the commit: the lowest version accepted becomes the one tested.
(B) Drop it: new users still get 2.6.0, untested here. (C) Pin `2.4.0` exactly, the only way to hold users there; it goes
against D322. A is still the right recommendation, and stronger than the hand-over says. In the changelog, say that
2.6.0 is now the lowest version accepted, that a recent install may already have it, and that an older one gains the
package. The same holds for every shipped range at any release; whether to pin is the owner's, and not this unit's.

### N1. The change from `-32603` to `-32602` does show

The hand-over says it "did not show": it sent malformed `tools/call` requests only. With `tools/list` and
`cursor: 7`, or an `initialize` with a wrong `protocolVersion`, 2.4.0 answers `-32603` and 2.6.0 answers `-32602` with
"Invalid params for ..." ahead of the text. It is harmless: nothing under `src/` or `tests/` reads that code for those
methods. Correct the sentence.

### N2. Release notes that touch the Windows tests are left out

- MCP client 2.6.0: on Windows, a variable in `StdioClientTransport`'s `env` now replaces the inherited one whatever its
  letter case, so a `Path` given there becomes the server's whole `PATH`. The tests pass whole environments in seven
  places. I read each: all start `process.execPath`, an absolute path, so the server is still found.
- `cross-spawn` 7.1.0: an argument with a line break now throws on Windows when the command runs through `cmd.exe`. The
  same absolute path means `cmd.exe` is not used.

Neither ran on Windows. Name both in the hand-over, so that a red Windows lane is read quickly.

### N3. Two of the versions are one and two days old

`vite` 8.4.6 was published 2026-12-24 and `rolldown` 1.6.0 on 2026-12-23. The hand-over gives the SDK's age (eight days)
and not these. They are development only, and their registry signatures verify.

### N4. "Any of them can be dropped alone" holds for four of the eight steps

`git revert` from HEAD is clean, and `npm ci` then passes, for `@types/node`, `tsx`, `cross-spawn` and the SDK server.
It conflicts for `vitest`, `oxlint` and `vite` (neighbouring lines) and for the MCP client (the last commit
rewrote its entries). Those need the lock file made again with npm. If the last commit is dropped, the hand-over still
describes it.

### N5. Merging needs a hand

`CHANGELOG.md` and `features/DOCKET.md` conflict with today's `beta.6/scoping`. `package.json` and the lock file do not.

## The lock file

Compared package by package, commit by commit. Beside the packages each step names, these moved:

| step | moved | reason |
| --- | --- | --- |
| 1 `vitest` | `@vitest/mocker`, `@vitest/spy` 5.1.2 | required, exact |
| 1 | `@vitest/istanbul-lib-coverage`, `-report` 2.1.0 to 2.2.0 | required: `^2.1.1` |
| 1 | `magic-string` 1.4.5 to 1.5.3 | NOT required (`^1.4.5`); npm moved it. The hand-over says so. Harmless |
| 3 `oxlint` | its 19 per-system packages | required, exact |
| 5 `vite` | `rolldown` and its 16 per-system packages 1.6.0, `@oxc-project/types` 0.164.0, `postcss` 8.5.35, `source-map-js` 1.3.0 | required |
| 5 | `@rolldown/pluginutils` 1.1.1 to 1.1.2 | NOT required (`^1.0.0`); npm moved it. The hand-over lists it without saying so |
| 5 | new: `napi-windows-process-start-time` 0.1.0 | optional, Windows only, asked for by `vite` |
| 5 | gone: `@emnapi/core`, `/runtime`, `/wasi-threads`, `@napi-rs/wasm-runtime`, `@tybys/wasm-util`, `tslib` | rolldown's WebAssembly build no longer asks for them |
| 6 client | new: `@opentelemetry/api` 1.9.1, a nested `@modelcontextprotocol/core` 2.6.0 | required |
| 8 server | `@modelcontextprotocol/core` 2.6.0, the nested copy gone | required |

`@types/node`, `tsx` and `cross-spawn` moved nothing else.

- **Install scripts:** none new. `esbuild` and `fsevents` had one before and still do, at the same versions.
- **Hosts:** every entry is on `registry.npmjs.org`, before and after. Every one has a sha512 integrity.
- **Registry:** `npm audit signatures` verifies all 85 installed packages; `npm audit` finds nothing.
- **Clean `npm ci` in a scratch clone:** the same 3794 files, byte for byte, as the worktree's `node_modules`.
- **Each commit alone:** `npm ci` passes at all nine commits, with `legacy-peer-deps` on and off, and `tsc` is clean at
  each. I ran the tests at the last two commits only, not at steps 1 to 7.

## Was the source bent?

No. The diff touches `package.json`, the lock file, the changelog, the docket, the design note and the hand-over. No
source, test, lint setting or TypeScript setting changed.

## The release notes, read by me

- **MCP SDK 2.5.0 and 2.6.0.** This server uses `McpServer`, `registerTool` and the stdio transport. It has no
  `outputSchema`, `structuredContent`, `extensions` or HTTP, so most entries do not reach it. What does: linear-time
  reading of large messages, the error code (N1), and the new package. In the shipped code the telemetry is attached
  only on `openTelemetry === true`, which nothing here passes.
- **`vitest` 5.1.2:** fixes only. **`tsx` 4.23.16:** its cache is now private to its user and expiry scans are
  coordinated. **`oxlint`:** the bare `--no-ignore` change; no script passes that flag. **`vite` 8.4 and `rolldown` 1.3
  to 1.6:** rolldown's breaking changes concern bundled output, which this repository does not make.
- **`cross-spawn` 7.1.0 and 7.1.1:** security fixes, Windows only. See N2.

## Tests, with and without the last commit

The machine was loaded (16 to 88), four workers for each run.

| run | without (82c3ee4) | with (6c3e474) |
| --- | --- | --- |
| build, typecheck, lint | green | green |
| docket lint with the corpus | 145 | 146 (D1841's own mark) |
| `tests/server`, 87 files | 1311 of 1311 | 1310 of 1311; the one passed alone |
| 23 more test files that use the SDK, and the shards of storage and clients | 698 passed, 1 skipped | 697 passed, 1 skipped, 1 failed; that file passed alone, twice |
| `tests/hooks` and three guard files, 31 files | not run | 338 of 338 |

The two failures, both with the last commit and both under load:

- `tests/server/install-state.test.ts`, "8 processes by 20 coupled updates": one child exited 1. The file under test
  imports no SDK.
- `tests/sandboxed-workers.test.ts`, "unshare --pid --fork without --mount-proc": the worker's id was read as null.
  Alone, the file passed.

I take both for load, since neither came back alone. That they fell on the same side is noted, not explained. The
coordinator's full suite should be looked at for these two.

Raw requests over stdio to the built server on both versions: the tool list is the same, and so are the tool replies but
for ids and moments. The only other difference is N1. Standard error is empty and the exit is 0.

## By rung

- **Far-side census:** the lock file against the registry (signatures), and real installs from the registry and from both
  tarballs. This is what found F1.
- **Execution:** the built server on both versions, and the tests above.
- **Mutation:** not run; no source or binding changed.
- **Not run:** the full suite, macOS, Windows, `npm run install-smoke`.
- hollow / half-lit / vacuous / narrowed / unlit / absent / mirror: 0 / 0 / 0 / 0 / 0 / 0 / 0 (no new binding).

## Other checks

- D1839 matches the ruled words. D1840 and D1841 are marked `[I]`, as they should be.
- `typescript` 7.1.2 is confirmed as the one declared package behind (`npm outdated`). It is rightly left to the owner.
- `scripts/coverage/` is confirmed missing from the repository, matched by `.gitignore:4`.
- `npm run release-scan` is clean.
