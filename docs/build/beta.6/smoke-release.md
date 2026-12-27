# Smoke test of the built package, 0.1.0-beta.6 at fd18b35b

Run on 2026-12-27, Linux x64, Node 26.15.1. The package was made as the release makes it: a worktree of fd18b35b, `npm run build`,
`npm pack`, and the tarball installed with npm into a throw-away prefix. Every command ran with an emptied environment and a throw-away
HOME. The published 0.1.0-beta.5 and beta.4 came from the registry. A small script stood in for the client: it ran the hook commands
`settings.json` names, fed them the recorded payloads, and spoke to the server over stdio. No model was called.

**No FAIL. No journal was lost or damaged, except in 6e, where the damage was made on purpose.**

| Step | What was run | Result |
| --- | --- | --- |
| 1 | the tarball's file list | PASS |
| 2a | fresh install, `claude` answering 2.1.358, 2.1.334, none; doctor; version | PASS |
| 2b | second install; uninstall beside other hooks | PASS |
| 3 | the server over stdio | PASS |
| 4 | recorded payloads through the installed hooks, drain, rows | PASS |
| 5 | upgrade from published beta.5 | PASS |
| 6a | doing nothing: beta.5 over a beta.6 store, then beta.6 again | PASS |
| 6b | going back, after a clean stop and after a SIGKILL with a `-wal` left | PASS (both) |
| 6c | forward again, beta.5's server killed | PASS (both) |
| 6d | a project first used under beta.6; a beta.4 project with a `-v37` copy | PASS; one unclear sentence |
| 6e | the four facts | three true as written; the `sweep` one is imprecise |
| 7 | Codex CLI 0.180.0 and Antigravity CLI 1.6.4: install, doctor, uninstall | PASS (install side only) |
| 8a | a Windows-forced write | skipped, as asked |
| 8b | a worker through `treecontext run`, and the search that names its lane | PASS |
| 8c | a handoff between two homes, from the shell | PASS; the known issue is as the changelog says |

## Unclear README sentences

**1. "A project you first used under beta.6 has no copy to go back to: the one its folder holds, `treecontext.db.pre-migration-v5.bak`, is
empty. Move its whole folder out and keep it" (6d).** Every store made by beta.4, beta.5 or beta.6 holds an empty `-v5.bak`. So a project
used under beta.5 and not opened since the upgrade also holds only `-v5.bak`, and by its files it looks the same as one first used under
beta.6. A reader who goes by the file name moves that journal out too, and beta.5 then starts it empty. Run: left in place, beta.5 opened
such a store and found its note. Nothing is lost, since the reader keeps the folder, but their notes seem to be gone. What tells the two apart is
beta.5's `doctor`: its "Store schema" row names the stores that are "newer than this build", and only those have to move.
Suggested addition: "A project beta.6 never opened needs nothing: leave its folder. beta.5's `doctor` names the ones it cannot open."

**2. "`treecontext stores sweep` deletes the copy" (6e).** As typed there, it deletes nothing. It lists what is eligible and says "Dry-run: 5 of 5
backup(s) eligible. Re-run with --yes to delete." It asks no question, on a terminal or off one. `sweep --yes` deletes at once, also with
no question, in every project: here `-v54.bak`, `-v37.bak` and every `-v5.bak`. The README's later section says this correctly. The warning
errs on the safe side; "`treecontext stores sweep --yes` deletes the copies, of every project" would be exact.

## What was seen, by step

**1.** 453 files, 1.6 MB packed, 5.4 MB unpacked: `dist` (225 `.js`, 225 `.d.ts`), `README.md`, `LICENSE`, `package.json`. No test, fixture, `docs`,
`.env` or source map. Files holding "/home/": 0. Files holding the machine's user name: 0; its host name: 0.

**2a.** `treecontext --version`: 0.1.0-beta.6. 2.1.358: 14 events, `Interrupt` among them, idle compaction off. 2.1.334: 13, and install says why there is no
`Interrupt`. None on PATH, with a Claude Code file present: 13, the idle key not written, both said. With no `claude` and no such file, install says no agent was
detected. Doctor exits 0 with no warning on the three.

**2b.** A second install changed no file but its own new debug log, on all three homes. Uninstall left a developer's hook in its own group, one
named `tc-mine`, one of another tool inside a treecontext group, and one whose command holds the words `tc-pre-compact`, with their matchers and
options. The developer's model, permission rule and `tc-mine` script stayed.

**3.** `initialize` answers version 0.1.0-beta.6 and a card of 2,039 characters; 8 tools; insert, search, status and export by id work. Status was 1,213 characters.

**4.** Five recordings, 136 payloads, 96 hook runs: every exit 0, nothing on stderr. Schema 56, `integrity_check` ok. Every tool call of four recordings has
exactly one row (9, 7, 13 and 4 calls), with failures as `failed`/`error`/`client` and calls without an event of their own as `batch`. In the fifth (Esc), the stopped
`sleep 40` is a `no-result` row and the turns are two `interrupted-turn` rows, with the recorded transcript put where the payload names it. Without that file the two turn
rows are there and the stopped call has no row of its own. A skill's own shell command (`PreSkillShellCommand`) has no row: the repository's event list says it is not captured.
The drain comes a few seconds after the server starts: a server closed after 4 seconds had drained nothing, and the events stayed staged for the next one.

**5.** A beta.5 store of 26 rows. After the tarball and one server start: schema 54 to 56, `treecontext.db.pre-migration-v54.bak` beside it with a success verdict (26 of
26), no row's content or metadata changed, all three notes found by a search. Doctor's "v54→v56, migrates on next server start" before that open is as expected. One doctor warning, about a
call that came without the client's id, is this test's stand-in client and not the build. Install kept copies of the hook script and the skill it replaced, as the README says.

**6a.** beta.5's server refused: "Store schema version 56 is newer than this build's max 54", exit 1. Its hooks ran for two sessions, exit 0, and staged 13 events. After beta.6 was installed again, the first
server journaled all 13: 44 rows became 57, the 44 unchanged, every note found, `integrity_check` ok. The same with a session that had a subagent: 16 of 16. An interrupted turn
in that time leaves no line, since beta.5 does not know the `Interrupt` event; its hook exits 0 and says nothing.

**6b.** The README's words, followed in order. beta.5 opened the copy: the old notes found, the beta.6 ones not there, a new note taken, a session captured. The folder moved out
stayed byte for byte, its `-wal` of 86,552 bytes included in the killed case. No beta.5 `install` was needed: beta.6's hook scripts ran beta.5 without an error.

**6c.** beta.5's server was killed and left a `-wal`. Folder out, kept folder back. beta.6 opened it: every note there, the one that was only in the `-wal` included, `integrity_check` ok on all
three stores. The FAIL of 2026-12-25 does not arise with the whole-folder move.

**6d.** First used under beta.6: its `-v5.bak` holds 0 rows; folder out, beta.5 starts empty; folder back, both notes are there, the one only in the `-wal` too. beta.4 project: with
its `-v37.bak` as `treecontext.db`, beta.5 opens it and finds the beta.4 note; put back, beta.6 has both.

**6e.**
- Doing nothing is safe: true (6a).
- `sweep` deletes the copy: true with `--yes` only (above).
- Never copy a file over one: true. The `.bak` was copied over `treecontext.db` with a killed beta.6 server's `-wal` beside it. beta.5's server **starts and does not refuse**; every search answers `database disk image is
  malformed`. The file is damaged for good (taking the `-wal` away does not help), and the beta.6 notes in it are gone. The `.bak` itself was not touched. beta.6 on the same mix: `Fatal: database disk image is malformed`.
- beta.5's doctor names the wrong package: true. It prints `fix: Upgrade treecontext: npm install -g treecontext@latest`. beta.6's own line names `treecontext-mcp@beta`.

**7.** The real `codex` and `agy`, called by treecontext's own install and doctor, with HOME and `CODEX_HOME` throw-away. Install wired 9 Codex hooks and the five Antigravity ones. A second install changed no file of either but Codex's own temporary files. Uninstall gave the
developer's Codex `hooks.json` back as it was and removed the Antigravity files it had created. In Codex's `config.toml` the developer's comment is gone (install says so and keeps the old file beside it) and an empty `[mcp_servers]`
stays. Doctor's one warning is that Codex's hooks are not yet trusted.

**8b.** A shell script as the worker wrote a note and a checkpoint through the server; both landed as the worker's (`declared`). The main session's search named the worker's lane, with "5 of the 5 words", the note's id and a ready
call. That call, `scope: "all"` with `metadata_filter {"session_id": "worker-..."}`, gave 3 hits: the note, the checkpoint and the report, which are all the lane's rows that hold one of the words. The known issue "a worker's session is not found by the id `treecontext run` prints" is as
the changelog says.

**8c.** `treecontext export handoffs/login-plan.json`: "Wrote 3 entries". `treecontext import` in the second home: "3 entries landed", and a second time "0 entries landed; 3 were already present". The next fresh start says "No chapter summary, bookmark or brief exists for the main lane yet; it starts
fresh." and does not name the handoff; status lists no pointer. A search finds the chapter. The packet after a `/clear` names it: "Handoff claimed from ... (handoffs/login-plan.json): 3 entries, newest chapter summary ...". The changelog's words describe this exactly.

## Seen, not counted as failures

1. A handoff file holds more about its sender than the head the README describes: the worker's report in it carries `_cwd`, the full path of the sender's project, home folder included. The file is meant to be committed. The README does not mention that key.

## Not run

- A real Claude Code, Codex or Antigravity session, and hooks firing in them.
- macOS and Windows; the first-open time on a large journal; migration 055 on real Antigravity rows.
- `npm install -g treecontext-mcp@beta` for beta.6: not published, so the tarball stood in for it.
