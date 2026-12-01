# Unit u3-docs: the README brought up to beta.5's behaviour (D1717)

Branch `b6/u3-docs`. Documentation only: README.md and CHANGELOG.md. No source, no docket row, no test, no binding.

## What the unit set out to do
Write every behaviour beta.5 has and the README lacked into the README section it belongs to, in the README's own
plain voice, each stated from the source and the tool descriptions rather than from the scout's paraphrase. Correct
two wrong statements (the shared temp place on Windows; PostCompact among Codex's hook events). Add to the CHANGELOG,
under an "Unreleased" heading only, the DEP0190 fix (D1719), and the one missing sentence on the refusal of a final
symbolic link on Windows (D1715). Describe nothing beta.6 has not built.

## What was built, by file
- README.md, section 5: what the replies tell the agent (a record authorises nothing new; `fence`; what insert
  drops and says: `kind_ignored`, `source_ignored`, `claimed_session_id`, `session_id_ignored`; the writer in a
  reply; strict import and `from_file`; export `session`, `max_export_nodes`, `lanes_page`; `scope.searched`;
  the fresh-start packet carrying a newer bookmark, and `/restart` getting no packet).
- README.md, section 6: Codex CLI gets no PostCompact hook from install; nine events are wired.
- README.md, section 7: side calls kept as `client-side-call`, the readers that never return them, three ways to
  read them, which stops count, where the fence ends, the PostCompact summary, imports and restores landing as side
  calls, "developer said it" resting on the hooks' word alone, row folding, Windows (temp place, final link, no
  client process recorded). Section 8: the Windows "Held events place" row.
- README.md, dynamic workflows: `launched_at`, `client_status`, `inner_workflow` in a run's read.
- CHANGELOG.md: new "Unreleased" heading with the DEP0190 fix; one sentence at the end of the beta.5 run-file
  bullet on the Windows final-link refusal.
- Fix round (after review): see the findings below.

## Tried and rejected
- Writing each statement from the scout's list: rejected; each was re-derived from source, and several scout items
  were found already present in the README (16, 22, 23, 26) or only partly missing (13).
- Linking docs/security.md instead of repeating guard sentences: left as is; it already agrees with the README.
- Adding a row to the README for the D1583 limit: not built; it needs the beta.6 decision on the fix.

## What surprised us
- The CHANGELOG had no "Unreleased" heading; it was created.
- Scout 2.3 point 2 (the matrix column) was true: it is the client's offer. A sentence was added under the table.
- The doctor's fork-label finding is never cleared (`NOT_CLEARABLE` in src/field-check.ts), unlike the other
  findings, so the section 8 text had to say so.

## The review's findings and what became of each
Review verdict: MERGEABLE WITH NOTES.
- N1 (`lanes_page` said "a workflow run's lanes"; the page lists only subagents that ended with a summary,
  src/server/server.ts, the `lanes_page` description): fixed in README section 5.
- N2 (the Windows spelling of an import path that is not the file's own path): not added. It is built on another
  branch and joins the README when that merges.
- N3 (section 8 had no text for the finding on a stop typed with a client fork label): fixed. The "Workflow runs"
  row's list of findings now names it, from src/field-check.ts (`fork-label`, its message, `NOT_CLEARABLE`).
- N4 (CHANGELOG headline named only `doctor`; "Node 26.13.0 warns" read as if only that version does): fixed.
  The headline says "doctor and install"; the version is given as the one a tester saw.
- N5 (a README line 93 columns wide): fixed, reflowed.
- N6 ("two turns that end with the same words" is ambiguous): fixed. It now says "two replies of the agent".

## Tests run
Builder: tests/server/instructions-drift.test.ts, release-notes-words, server/readme-commands,
server/hand-kept-event-lists, server/claude-event-list, forks-recordings, feature-guards; `npm run release-scan`.
Reviewer: the same, plus tests/journal/shards/journal-clients.test.ts (65 of 65 passed).
Fixer: results are in the commit's hand-over reply; see "Fix-round tests" below.

Fix-round tests: instructions-drift, release-notes-words, readme-commands, hand-kept-event-lists, journal-clients
shard, feature-guards, typecheck, lint, `npm run release-scan`.

## What is not done
- The D1583 limit has no README line.
- The release step "docs checked against CHANGELOG" is not written anywhere.
- Doctor rows were not diffed beyond the temp place, Windows and fork-label rows.
- The Windows import path spelling (N2) waits for its branch.
- No full suite, no mutation run (text only).

## Choices a later reviewer may question
- The D1668 open edges are named once in section 7, because the CHANGELOG already names them publicly.
- The README repeats guard sentences rather than linking docs/security.md, so a reader of the README alone has them.
- The reader list in section 7 is written from the CHANGELOG and spot-checked against the users of the fence
  predicate, not run reader by reader.

## For the owner
1. D1583 limit: recommend one line in "Running work as legs" once beta.6 decides on the fix.
2. The release step "docs checked against CHANGELOG": recommend a human step in the release checklist, not a test.
3. Whether the README names the open D1668 edges: recommend yes, once, as now.
4. A link to docs/security.md instead of repeated guard sentences: recommend a link only if the README grows.
5. The Windows import path spelling: recommend adding it to the README when its branch merges.
