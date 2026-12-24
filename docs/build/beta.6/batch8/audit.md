# An audit of beta.6 as merged, before its gate (2026-12-24)

Read-only reviewers, one per subject, each followed by a second reader who tries to refute its findings. Nobody
changes the repository. Each reviewer works in a worktree of its own at the merged head, may write probe files
there, and leaves it clean. The report goes to the file the prompt names, outside the repository.

What is merged: units u1 to u21 of beta.6 over `v0.1.0-beta.5` (`git log --oneline v0.1.0-beta.5..HEAD`,
`CHANGELOG.md` under "Unreleased", the hand-overs and reviews under `docs/build/beta.6/`, the gate notes
`gate-batch*.md`). Not merged and not yours: u22, u23 (batch 7) and u24 to u26 (batch 8), building now.

The discipline is the failure ladder (`AGENTS.md`, "Why a green suite can lie"): far side first. A finding is a
behaviour shown by running, with the command or probe that shows it, the file and line, how bad it is for a
developer who upgrades from beta.5, and the smallest fix. "I read the code and it looks wrong" is a suspicion:
say so and say what run would settle it. A unit's own reviews already ran its named tests and mutant rows: do
not repeat them; look where they did not.

The machine is loaded today. Read first. Run one test file or one probe at a time, with a time limit; a failure
that looks like timing or a locked store is run again alone before it is believed.

## Subjects

1. **The upgrade from beta.5.** A store the released build wrote, opened by this one: migrations 053 to 055 on
   copies of real stores (copy as `bench/start-reads.ts` does; counts only, never text, ids or paths in the
   report); the pre-migration copy; a released server still draining while this build's hooks run and the other
   way round (the upgrade's window, D563, D564); an older build opening the store afterwards; what install does
   over a beta.5 install (hooks block, launcher, record). What does a developer see at the first start after
   upgrading, and is every word of it true?
2. **Capture on today's Claude Code.** The recordings of 2026-12-24 (their account: `recordings-clients.md` in
   the notes folder; the folders hold private text: read in place, quote nothing) against
   `tests/fixtures/claude-code-hooks/events.json` and the hooks' code: new payload keys (`model`,
   `context_window`), every event the client now sends that no hook is wired for and what is lost with each, the
   census on the 2.1.358 core recording replayed through the installed hooks of this branch's build.
3. **Install, uninstall and doctor.** In throw-away homes: fresh install, reinstall (byte for byte where nothing
   changed), `CLAUDE_CONFIG_DIR`, a settings file that is a link, uninstall by the record and with the record
   lost, the developer's own hooks and scripts beside ours, Codex's and Antigravity's files untouched by a
   Claude-only change. The units: u5, u9, u13 and their reviews.
4. **The tools as an agent meets them.** Every reply of status, search, export (entry, session, writer, run,
   prefix ids), insert and delete against what the tool descriptions, the instructions text, the reference skill
   and the README say: the seat, the label, old lanes, the import's echo, the delete of an unknown id. One
   scripted agent session against a sandbox store, every sentence of the documentation it relies on checked.
5. **Whose words a row holds.** The developer's turn against the client's envelopes, a task notification's end,
   messages from other sessions, imported summaries, the fence: try to make the journal say the developer typed
   something he did not, or hide from a search something he did, with typed tags, quoted closing lines, a
   forged handoff file. The units: u8, u12, u14, u18.
6. **Are the new scenarios honest?** Every scenario added since beta.5 (`run-manifest.ndjson` against the tag):
   for each, what the binding really does: recorded payloads through installed hooks, or a stand-in, or a call
   into the code under test; hollow, half-lit, vacuous, narrowed, mirror. And the mutation table: 27 rows whose
   filter is put together at run time may match no test (review of u21): run exactly those rows and say which
   are RED, SURVIVOR or UNCLEAR.
7. **The documentation against the build.** `README.md`, `CHANGELOG.md`, `docs/`, the tool descriptions and the
   AGENTS.md block install writes: every behaviour of beta.6 a developer would look for, said once and truly;
   every sentence about a client's version, a limit or a platform still true (`docs/beta6-list-2026-12-01.md`
   lists what the README lacked at beta.5). The result is the list of edits for a documentation unit: file,
   place, what is wrong or missing, the true sentence.

## The report

Per finding: a short name; BREAKS (data lost or a false statement to the developer or the agent), WEAKENS, or
NOTE; what ran and what it showed; file and line; the smallest fix; which unit's it is. Then: what you looked at
and found sound, in one line each; what you did not look at. No finding without its evidence.
