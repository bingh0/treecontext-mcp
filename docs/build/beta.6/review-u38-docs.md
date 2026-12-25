# Review: u38-docs, round 1

Branch `b6/u38-docs` at c33195b, against 9701709. Read fresh. Verdict: **FIX FIRST**, for finding 1 (and 2, in the same
bullet). Everything else is a sentence or less.

How it was run: the branch built from a clean export of its tip, the published `0.1.0-beta.5`, both only in throw-away homes; the
installed hooks and server driven by a script as Claude Code drives them, each call with its call record; recorded payloads for
the notification, the message of another session, the Esc session and the open workflow; models for the rest. A stand-in
`claude` for the versions. Linux only.

## Findings

**1. Following "Going back" can leave a store no version opens (README, the beta.6 upgrade notes). Fix before merging.**
The notes say to put the copy in the store's place "while nothing has the store open". A server that was killed, not quit, leaves
`treecontext.db-wal` beside the store, and nothing has the store open then. Run: beta.6 server, 30 notes, SIGKILL (a `-wal` of 1.9 MB
stays), the copy put over `treecontext.db`. SQLite applies the newer log to the older file: "malformed database schema ... orphan index",
and beta.5 stops with it. The same copy with `-wal` and `-shm` gone opens at 54, `integrity_check` ok. `treecontext uninstall`,
which the notes run first, does not fold the log in. A server ended by SIGTERM leaves none. The beta.5 notes name the
`-wal` file (as a live one); the new ones dropped even that. The copy itself is not harmed, so it can be put right, by
someone who knows how. Write: "delete `treecontext.db-wal` and `treecontext.db-shm` beside it if they are there, then put that copy in its
place". A line in the README case of `release-notes-words` would hold the words.

**2. "Going back" does not say to wire beta.5 again.** After beta.6's uninstall no hook and no MCP entry is left. "Install
beta.5" reads as the npm step, which wires nothing; and `@beta`, the only npm command the README gives, brings beta.6 back.
Write both: `npm install -g treecontext-mcp@0.1.0-beta.5`, then `treecontext install`. With both, the road works: run to the end, beta.5
read the restored store and gave its plan at the start.

**3. The skill gives the packet's order wrongly.** The unit found that open workflow runs come before the developer's turns and
corrected `docs/hooks/claude-code.md`; the skill's "After a /clear", which it rewrote in the same commit, still lists them after the turns and after
other sessions' messages. Run on `clear-then-stop.ndjson`: the run's lines come first. The skill tells the agent to show the packet
"in order", so it is a small thing, but it is one sentence in two pages that disagree.

**4. README §7, the record of an Antigravity CLI status call.** "a search or an export recorded before stays held, and so does the
record of a status call" reads as a status call recorded *before*. A new one is held too: `tests/agy-echoes.test.ts` asserts it, and the
D1793 entry says "any status call". The sentence is the brief's. Write "and so does the record of any status call, a new one too".

**5. Sentences the unit did not touch that are short of the truth** (all minor, none made worse):
- README §3, "Everything it writes": no row for `~/.claude.json.treecontext-backup`, the copy install makes of the
  file before it changes it (D1858 names it in this release's changelog). It stays after uninstall.
- README §5, "By default it holds your chapter summaries and your subagents' summaries": a decision tagged for the next session goes
  into the file too (run: 2 entries, the chapter and the decision). Now that pages call such a pointer something else than a chapter summary,
  a developer who commits the file is not told. The tool's description and the file's own `holds` line say the same words; those are the
  build's, so for the owner.
- README §3, "The interrupt hook": "doctor says which on its 'Interrupted turns' row". Where the hook is wired and the client has the
  event there is no such row, and where it is missing the "capture events" row says it. `docs/hooks/claude-code.md` has it right.
- `docs/security.md` §1's table: no row for `config.toml.corrupt` (and its dated ones), which hold your old settings. The events
  waiting beside the store are in §3, not in the table.

**6. A test that will need an edit at the next migration.** The first new case of `release-notes-words` compares the beta.6
paragraph with the newest schema the code has. Migration 057 of a later release makes it red though the paragraph is still
true. Pin 56, or say in the case that it is to be pinned at the release.

## What was checked and is true

| Subject | Run, and seen |
| --- | --- |
| The upgrade | beta.5 wrote a store at 54 (6 rows). Plain `treecontext install`: 13 hooks became 14 (`Interrupt`), the skill and scripts `[updated]`; `AGENTS.md` byte for byte the same. First server start: 56, 6 rows, `treecontext.db.pre-migration-v54.bak` at 54. beta.5: "Store schema version 56 is newer", `SchemaVersionError` in its crash row |
| An edit before the upgrade | the line added to the skill and to `tc-stop` is gone, no copy, no word: as the notes warn |
| beta.5's uninstall over beta.6 | leaves the `Interrupt` entry in `settings.json`: as said |
| The floor | 2.1.334: not written, or taken out; version unreadable: left as it was, said |
| Global blocks | Codex CLI (under `CODEX_HOME`), Antigravity CLI and OpenCode: beta.5's file `[updated]` by beta.6; removed at uninstall |
| `docs/security.md` table | after install, edit, reinstall, uninstall: `install-state.db`, `.made`, `replaced/<UTC>/` with both edited copies, kept by uninstall |
| `cbm-` and `tc-` scripts of yours | both kept; install names the `cbm-` one, uninstall both |
| Delete, short ids | "Node <id> not found" for an unknown id and for 10 characters; 8 characters read an entry and a session with `resolved_from`, 7 do not |
| The packet, the fresh start, status | chapter, decision, bookmark: the packet and the fresh start open on "resume pointer (decision)", the chapter in neither, status lists all three; the counting line still says "the chapter summary", as the D1788 entry says |
| Notifications | 8 shapes on both builds: every sentence of README and of the D1754 entry holds, the two edges being new in beta.6 among them |
| Another session's message | the hit's words, the packet's group, newest three of four |
| A subagent's search | two live: with the call's record the tester's trail, without it the whole store with why |
| Records of treecontext's calls | status, search, entry export, errors, import by name shown; session read, file written, refused argument held; import by `./` held whole |
| Esc | the recorded 2.1.358 session: a `no-result` entry with its input, a line for each of the two turns |

**Untouched sentences checked the same way, true:** the 14 hooks and their two timeouts; `PreToolUse`'s matcher; idle compaction on 2.1.289;
`[unchanged]` on a second install; a broken `config.toml` and a broken `settings.json` and the names of their copies, a second one dated; approvals off kept by
a later install; `kind_ignored`, `source_ignored`, `session_id_ignored`; `writer_src` "call"; no `fence` on a key lookup, a run's export, a refused
argument; the lane, `other_lane_pointers`, scope "all" of status and of search from a worktree; a search's last place for the
newest plan; `left_retired`; a kind cut at 32 characters; uninstall without its record; the "Interrupted turns" row's three other
answers; `writer_src`'s and the search weights' words against the tool's own description. More than twenty.

**The changelog.** By script: 56 entries on the base, all there; words changed in D1788 and D1765 alone, as the brief asks; five new
entries, true so far as run; beta.5's section and older identical byte for byte. "Not in this build yet" was read
against beta.5's list item by item: what went is built or recorded, nothing else was dropped.

**Tests.** `release-notes-words`, `instructions-drift`, `readme-commands`, `tool-words`, `mutation-table-guard`, `pointer-label`: 97 passed. `feature-guards`
with the shards `journal-clients` and `journal-agent-surface`: 112 passed. Shard `journal-install`: 138 passed. The unit's 17 mutant rows by name: 17 RED, 11
controls green. Typecheck, lint, release-scan clean; docket lint with the corpus 206. No `.feature` file changed. Nothing failed.

## Not run

Windows and macOS (rows 15 and D1725 read in the code only); any live client; the 6.6 s on 230 MB (the gate's figure, at a load of 10); the
agy 1.6.4 session (the coordinator's account); a hand-back sent back twice (D1766); a session registered live, gone and ended in turn;
the full suite.

## On the hand-over's questions

Its owner item 1 (the edit lost at this one upgrade) is real: seen for both files. The warning in the notes is the most a page can
do. Its item 3 (the card's "chapter, bookmark, recent developer turns") I agree to leave.
