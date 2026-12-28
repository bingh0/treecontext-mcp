# Release checklist

What a release of treecontext goes through, in order. Written at the release of `0.1.0-beta.6` from what that release
did and from what it nearly missed. Each release's own account goes in a gate file beside its build
(`docs/build/beta.6/gate-release.md` is the first written this way).

A step is done when its result is written in the gate file, with what was not run said beside it.

## 1. Close the scope

- Say what is in the release and what is not, and where the rest goes (the list the next release starts from).
- Run the three-system matrix at each merge batch while building, not only at the end: beta.6 went about 300 commits
  without one, and its release matrix then needed three runs, every fix in tests that had never run on Windows or macOS.

## 2. The version

- `package.json`, `package-lock.json` (two places), the README's banner, the changelog's heading with its date.
- Right after the bump, run the whole suite and the mutation rows of the changed files. The bump itself can switch a
  check off or fail a test that names the previous release: both happened at beta.6.

## 3. What is known

- Every known fault is fixed, shown harmless, or listed: in the changelog's "Known in this build", in plain words a user
  can act on, and in the next release's list with its evidence.

## 4. The documentation

Done before the package is built, because the README ships in it.

- **An audit by an agent that did not write the changes.** It reads every document, by reader, against every unit
  merged since the last audit, and against the source: the README and changelog for a user; the handshake, the skill,
  the tools' descriptions and the texts a hook prints for the agent in use; `AGENTS.md`, `ARCHITECTURE.md` and the
  hooks' documents for whoever changes the code; `features/DESIGN.md`, the needs ledger and the build's state file for
  the owner. It reports what is wrong now (with the replacement text), what is built and said nowhere, and what is
  stale. Each row is applied or left with a reason.
- **Every change of this release is in the changelog**, in a user's words, and the README says the same wherever it
  speaks of the same thing.
- **The same fact has the same number everywhere:** hook events, schema versions, version floors, limits.
- **Every relative link resolves.**
- **The install instructions are run by an agent**, as most users will have one run them: the commands exactly as
  written, with no terminal, in a throw-away home, from the built package. The agent reports where a sentence left it
  unsure what to do.
- **User-facing prose is in the owner's voice**: the problem first, plain paragraphs, no slogan.
- The tests that read the documents pass (`tests/release-notes-words.test.ts`, `tests/server/readme-commands.test.ts`).

## 5. Mutation

- The whole table on the release head, then the rows of every file changed after it. A survivor is repaired in its test
  or its row, never waved through. Say how much of the source has no row.

## 6. The outside review

- One read-only run by another vendor's model over what is new or most changed.
- Every claim is reproduced from source by a second agent before anything is fixed.
- What is confirmed and safe is fixed in a unit of its own, with a builder, a reviewer and a gate; the rest is listed
  as known or goes to the next list.

## 7. The smoke test of the built package

- The tarball's contents; a fresh install; a second install that changes nothing; the server; recorded hooks through
  the installed commands; the upgrade from the published previous release; going back and coming forward, word for
  word as the README says it.

## 8. The matrix on the release head

- Linux on both Node versions, Windows, macOS. A failure is read whole before anything is changed. A fault of timing is
  reproduced locally and compared with the previous release's tag before it is called a flake, and gets a row in
  `docs/flake-record.md`. A job that got no runner is said as not run.

## 9. Nothing private goes out

- `npm run release-scan` with the files staged, before every commit, a brief included.
- Before the first push of a branch, search its whole unpushed history for a home path, a user name and a host name.

## 10. The package

- `npm run pack:beta` on the release head: the release gate, the scan, typecheck, the whole suite, the build, the
  tarball and its install smoke. The tarball's hashes go in the gate file. Any change to a packed file afterwards (the
  README is one) means packing again.

## 11. Release

- The owner's yes for `main`, the tag and the GitHub prerelease. The owner publishes to npm by hand.
- Afterwards: the registry's tarball is compared with the local one by hash and installed into a throw-away folder;
  the tag's own matrix is read; the owner's machines are upgraded on his word.

## 12. After

- A chapter summary in the journal; the next release's list checked against what shipped; merged worktrees and
  branches removed on the owner's word.
