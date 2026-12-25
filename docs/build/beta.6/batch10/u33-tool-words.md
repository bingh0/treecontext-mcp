# Unit u33-tool-words: the tools say what they left behind (audit subject 4)

Branch `b6/u33-tool-words`. Docket range D1869 to D1873. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch10/COMMON.md` and the files it names. Findings: `4-tools-verified.md`, W1, W2, W3 and what is
left of W4.

## Fix, one commit each

1. **A delete says that the text stays in the record of the call that wrote it** (W1): `treecontext_delete`'s
   description, `docs/security.md` section 3. Words only: D261 and D269 keep the echo.
2. **A delete names the entries it leaves retired** (W2): where the deleted entry had superseded others, the reply lists
   their ids and says that they stay retired and how to bring one back (a new entry; D185). It restores nothing.
3. **A reply that quotes no row says so** (W3): `"fence": "closed"` on an ambiguous short id, a session read, a refused
   path, the whole-export warning, a file written, and errors, so the journal shows them in its record of the call. NOT on
   a run's export and not on any reply that can hold an entry's text: go through every reply of the three tools, list
   them, and give each its reason. D1623 is an `[I]` row that says some of these are held: amend it by an `[I]` row of
   yours. An error's text can quote a caller's argument: show that nothing Claude Code wrote by itself can reach a reply
   you mark closed. The README's sentence on `fence`, and the two tool descriptions, are then true: check them.
4. **`sort_by` is described as it works** (W4, a note): it orders the strongest matches by time (D56, D275); for a period
   use `time_range`. The tool's description and the skill's recipe "what was I working on recently".

## Not yours

- The status reply's shape and `scope` (unit u29, briefed, not started). The writer-trail export's preview (u26).
- Any change to what `treecontext_clear` removes: that is with the owner.
- The instructions card's byte limit holds.

## Proof

- Tests through the real server, the journal read by SQLite afterwards; one that walks every reply of status, search and
  export and asks for the key and its value; one that deletes with the hooks wired and reads the trail.
- Mutant rows. Test files: `tests/server/flat-store-server.test.ts`, `tests/server/export-prefix.test.ts`,
  `tests/read-echo-view.test.ts`, `tests/search-placement.test.ts`, `tests/instructions-drift.test.ts`,
  `tests/readme-commands.test.ts`, the scenarios of `journal-agent-surface` and `journal-storage` by name, and every test
  file that names a string you change.
- Typecheck, lint, the docket lint with the corpus (145 on this base), release-scan, the mutation-table guard.

Hand-over: `docs/build/beta.6/u33-tool-words.md`.
