# Review: u38-docs, round 2

Branch `b6/u38-docs` at 1ad6ae4, against 9701709. A fresh reader. Verdict: **MERGEABLE WITH NOTES**. Every finding of round 1 is
fixed, or left for the owner with a reason I agree with. No changed or added sentence was found false. Six small things are left, none a blocker;
note 1 is one sentence worth adding before the release.

How it was run: a clean export of the tip, built, and the published `0.1.0-beta.5`, both only in throw-away homes; the installed hooks run
as `settings.json` has them, the server over stdio, each call with its call record; recorded payloads for the Esc session (2.1.358), another
session's message (2.1.335) and the task notification (2.1.332), models for the rest; stand-ins for the clients' version commands.
Linux only.

## Round 1's findings

| # | State | Run, and seen |
| --- | --- | --- |
| 1 | fixed | beta.5 store at 54; beta.6 took it to 56; its server killed, a `-wal` stays, also after beta.6's uninstall. The copy with that `-wal` beside it: "malformed database schema ... orphan index", with or without the `-shm`. By the notes' three steps: 54, `integrity_check` ok, beta.5 serves its status and takes a note |
| 2 | fixed | after beta.6's uninstall `settings.json` holds `"hooks": {}` and there is no MCP entry; beta.5's plain install wires it again. The npm line itself not run |
| 3 | fixed | the skill's order is the packet's; mutants 20 and 21 RED on either side |
| 4 | fixed | read against the D1793 entry; not run by me |
| 5 | fixed, two parts to the owner | the backup row, both `config.toml.corrupt` rows and doctor's three answers on the interrupt hook, each seen as written. The handoff: chapters, a tagged decision, a subagent's report, no bookmark, as README and skill say |
| 6 | fixed | the case pins 56 and ties it to the newest migration only while the package is `0.1.0-beta.5` |

## Notes

1. **"Going back" says nothing of a project first used under beta.6.** Its store has no `treecontext.db.pre-migration-v54.bak` (run: only a
   `pre-migration-v5.bak`, the empty store from before its first migration). beta.5 refuses it ("at v56, newer than this build"), and step 3, "in the
   folder of each store beta.6 opened", has the developer delete a killed server's `-wal`, which holds that store's newest notes, and
   then look for a copy that is not there. Write after step 3: "A project you first used under beta.6 has no such copy: leave its files as they
   are and move its folder out of `stores/`; beta.5 then starts an empty journal there."
2. **The skill, "After a /clear": "the newest developer turns since the bookmark".** The packet counts from the newer of the bookmark and the
   pointer it opens with. Run with a decision newer than the bookmark: "No developer turn has arrived since the chapter summary", though one
   had arrived since the bookmark. `docs/hooks/claude-code.md` has it right ("since the newer checkpoint"). Old words, in the
   paragraph the unit rewrote.
3. **The handoff's old words are in one more place than the owner's item names:** `treecontext export` in the CLI's own help ("this project's
   chapter summaries and subagent summaries"), beside the tool's description, its `form` and the file's `holds` line. Run: that line
   heads a file with a decision in it. Add it to the owner's item.
4. **`ARCHITECTURE.md` §8 still says "newest chapter (or bookmark)"** of a fresh start, and "the lane's own matching chapter" of a search's last place
   (D1776, D1788 changed both). Not a page of the brief; two phrases.
5. **`docs/security.md` §8: uninstall "removes ... hook scripts, the installed skill"**, with no word that one you edited is kept. README §3 says so.
   Run: an edited `tc-stop` stays and is named.
6. The hand-over's two tests-not-written lists are honest; nothing holds the README's words on short ids or the new table rows.

## The changed sentences, checked

- **The upgrade.** Plain install: 13 hooks became 14, skill and scripts `[updated]`; the store 54 to 56, the copy at 54 beside it; beta.5's start:
  `SchemaVersionError`, max 54. An upgrade again after going back: the earlier copy set aside as `.bak.earlier-<ms>-<8hex>`, a fresh one under the name.
- **What install writes.** Claude Code, Codex CLI, Antigravity CLI and OpenCode in one home: every file found is in the README's table or the
  sentence after it. `~/.claude.json.treecontext-backup` keeps the first contents through reinstall and uninstall.
- **`docs/security.md`.** After install, an edit of both files, two broken `config.toml`, reinstall and uninstall, everything under
  `~/.treecontext` has its row; every file there is 0600.
- **Served texts.** The search's scope: one subagent live, with and without the call's record: its role's trail; two live: with the record its
  trail, without it "the whole store" and why. Weights, one text by five writers: yours 3.26, the reply 1.87, a tool's output 0.93, a
  delivered report 0.22, a subagent's summary 0.17 (a much longer text). The lane read: the hand-back call a preview naming the summary, the
  summary whole. Delete: "Node nope not found"; 7 characters are not read, 8 are, with `resolved_from`.
- **Esc, recorded:** a `no-result` entry with its input, and a line for each of the two turns.
- **Another session's message, recorded:** the hit's words; the packet's group after the turns, "the newest 3 of 4".

## Untouched sentences checked the same way

True, each by a run: the five kinds dropped with `kind_ignored`; `source_ignored`; `session_id_ignored` and `claimed_session_id`; `refs` shown as `referencedBy`;
`writer_src` "call"; no `fence` on a key lookup, a lane list, a session read, a file written; "closed" on refusals and warnings, "opened" on a
whole export; `scope.searched`'s ending; `nodesExported`; `max_export_nodes` saying what it left; an import's extra argument refused;
`from_file` for the file's own name and not for `./`; an import twice lands once; a path in `.git`, outside the project or over a file that
is no handoff refused; a whole export warns first; `left_retired`; a brief for `workflow-subagent` refused, one for `general-purpose` told its reach; a
checkpoint of 16,001 characters refused once, then marked; a subagent's same words land in its own lane; its `supersedes` becomes a reference;
the fresh start of a worktree and of the main checkout, other lanes counted and named without text; no packet at a resume; status
in the lane and with scope "all", each lane's newest first; the three tools of `read_only`, four of `contributor`; a second install `[unchanged]`; `cbm-` named by
install, both by uninstall; uninstall without its record incomplete, naming what it leaves; idle compaction "not applicable" on 2.1.289; doctor's first line with
nothing wired; call records gone once read. More than thirty; false: none; short of the truth: notes 2 to 5.

## The changelog

By script: `0.1.0-beta.5` and older are byte for byte the base's. Every entry of the base's "Unreleased" is there word for word but D1788 and D1765, as the
brief asks. Five are new (D1750, D1730, D1754, D1758, D1725), and "Not in this build yet". One blank line between entries.

## Tests

`release-notes-words`, `pointer-label`, `instructions-drift`, `readme-commands`, `tool-words`, `mutation-table-guard`: 97 passed. `feature-guards` with the shards
`journal-clients` and `journal-agent-surface`: 112. Shard `journal-install`: 138. The unit's 21 mutant rows by name, all run anew: 21 RED, 11 controls
green. Typecheck, lint, release-scan clean; docket lint with the corpus 206. No `.feature` file changed; under `src/` only served words. No failure.

By rung: far side: the published beta.5 and three recordings, as above; mutation: the 21 rows; no census run. New cases: hollow 0, half-lit 0, vacuous 0,
narrowed 1 (row 8's words, as the hand-over says), unlit 0, absent 6 (the hand-over's list), mirror 0.

## Not run

Windows and macOS (D1725 read only); a live client; Codex's own reading of its hooks; the npm line; the 6.6 s on 230 MB; the agy 1.6.4 session;
the workflow-run part of the packet but by its test; the full suite.
