# Smoke test of the built package, beta.6 at 3c7d4f7

Run on 2026-12-25, Linux x64, Node 26.15.1. The package was made as the release makes it: a worktree of 3c7d4f7,
`npm run build`, `npm pack`, and the tarball installed with npm into a throw-away prefix (the registry was reachable). Every
command ran with an emptied environment, HOME a throw-away folder; `CLAUDE_CONFIG_DIR` unset. The published 0.1.0-beta.5
and beta.4 were installed from the registry into throw-away prefixes. The version still reads 0.1.0-beta.5 (not bumped yet), so
"this build" and beta.5 print the same version; they were told apart by schema (56 against 54) and by prefix.

**One FAIL, and it destroys a journal: the README's way forward again, step 6c.**

| Step | What was run | Result |
| --- | --- | --- |
| 1 | the tarball's file list | PASS |
| 2a | fresh install, `claude` answering 2.1.358, 2.1.334, none | PASS |
| 2b | second install; uninstall beside other hooks | PASS |
| 3 | the server over stdio | PASS |
| 4 | recorded payloads through the installed hooks, drain, rows | PASS |
| 5 | upgrade from published beta.5 | PASS |
| 6a | going back, steps 1 to 3, after a SIGKILL with a `-wal` left | PASS |
| 6b | forward again, the copy's own `-wal` and `-shm` moved away with it | PASS |
| 6c | forward again as the README says it, beta.5's server killed on the copy | **FAIL** |
| 6d | a project first used under beta.6; a project beta.5 never opened (`-v37`) | PASS |
| 7 | Codex CLI 0.180.0 and Antigravity CLI 1.6.4, install, doctor, uninstall | PASS (install side only) |

## The FAIL: 6c, putting the moved files back

The README, "Going back": "It is in the three files you moved: keep them, and beta.6 opens them again where you put them back in
place of the copy, while nothing has the store open."

What happened, twice out of two:

1. A beta.6 store closed cleanly, so step 3 had only `treecontext.db` to move (the README allows it: "if they are there").
2. The `.bak` copied to `treecontext.db`; beta.5 opened it and took notes; its server was killed (SIGKILL). beta.5's own
   `treecontext.db-wal` and `-shm` stay beside the copy.
3. The moved `treecontext.db` put back over the copy, as the sentence says. Nothing had the store open.
4. beta.6's server: `Fatal: malformed database schema (1)`, exit 1.
5. **The file put back is itself damaged.** Its bytes changed (first difference at byte 28), and with the `-wal` and `-shm` then
   taken away it still does not open: `database disk image is malformed`. SQLite had written beta.5's log into it. The notes
   written under beta.6 are lost unless the developer kept another copy.

Control: the same file, put back after the copy's `-wal` and `-shm` were moved out, opens and has all 29 rows.

Expected: beta.6 opens it with the notes. The section warns of this for the way back ("with them beside it no version opens
the copy") and does not say it for the way forward, where it costs the journal and not a copy. Where all three files were
moved, all three are overwritten, and the case does not arise.

Suggested words: "To go forward again, while nothing has the store open: first move the copy's `treecontext.db`, and its `-wal` and `-shm`
if they are there, into another folder; then **copy** the files you moved back." Copying keeps a second one if anything goes wrong.

## What was seen, by step

**1.** 441 files, 1.6 MB packed: `dist` (`.js` and `.d.ts` only), `README.md`, `LICENSE`, `package.json`. No test, fixture, `docs`, `.env`,
source map, home path or account name. The hook scripts and the skill are written from `dist` by install; all of them landed.

**2a.** 2.1.358: 14 events, `Interrupt` among them, idle compaction off. 2.1.334: 13, no `Interrupt`, and install says why. None on PATH: 13, no
`Interrupt`, the idle key not written, both said. Each: 15 scripts, the skill, the four approvals. Doctor has no `[warn]` on any
of the three (the third with a Claude Code file present, as the editor extension leaves). With no `claude` and no such file, install says no
agent was detected; forced with `--agent claude` it installs and doctor then warns that Claude Code is not present.

**2b.** The second install left `settings.json` and `.claude.json` byte for byte. Uninstall took out only its own: a developer's hook in
its own group, one in a group install had joined, and two of another tool inside treecontext's own groups, one of them named `tc-...`,
all stayed with their command, matcher and options; so did a developer's `tc-mine` script. What stays behind: `"hooks": {}` and
`"mcpServers": {}` in files install created.

**3.** `initialize` answers with the instructions card (2,039 characters); 8 tools; insert, search, export by id and clear work. Status: 1,666
characters on a two-note store, `"fence": "closed"`, a `scope` saying what it listed, one pointer with id, kind, lane, age and preview and
no metadata.

**4.** 29 payloads of 2.1.319 and 16 of 2.1.358 through the commands `settings.json` names: every hook exit 0, nothing on stderr. By SQLite: 18
rows; 4 failed calls `failed`/`error`/`client`, 2 successes `success`/`client`, 3 `batch`, the prompts and replies, two `interrupted-turn`
rows, and the stopped `sleep 40` as `no-result` naming the client's transcript. Schema 56, `integrity_check` ok.

**5.** A beta.5 store of 14 rows. After the new install and one server start: schema 54 to 56, the copy named
`treecontext.db.pre-migration-v54.bak` with a success verdict, 14 of 14 rows, no content or metadata changed, all three notes found, doctor
without a warning. Before that first open doctor warns "v54→v56, migrates on next server start", as expected. The README's warning on an edited skill
or hook script is **true**: both edits were gone, no `replaced/` folder, and install said only `[updated]`. On the next edit the copy is kept and named, also true.
A project's `AGENTS.md` is not touched by install, and `treecontext init` updates it: true.

**6a.** beta.6 killed with a `-wal` of 721,032 bytes. In the README's order: beta.6's uninstall; beta.5 and its install (13 events); before step 3
beta.5 refuses with `SchemaVersionError`; the three files moved, the `.bak` copied. beta.5 opens it: 14 rows, the notes from before found, those from
after not there, new notes taken. The moved files stayed byte for byte.
Also true as written: beta.5's uninstall leaves the `Interrupt` hook in the settings; beta.5 does not open the copy with beta.6's `-wal` beside it (beta.6 not tried).

**6b.** All 24 rows back, the notes from before and after the upgrade found, `integrity_check` ok.

**6d.** First used under beta.6 and killed: its `-v5.bak` holds 0 rows; folder moved out, beta.5 starts empty; swapped back, beta.6 has both
notes, the ones only in the `-wal` included. A store of beta.4 opened by beta.6 has `-v37.bak`: beta.5 opens it and finds the beta.4 note; put
back, beta.6 has both.

**7.** The real `codex` (with `CODEX_HOME`, and with its default folder) and `agy`, in the throw-away home. A second install changed no byte of Codex's or
Antigravity's files; uninstall gave both `hooks.json` files back byte for byte. Doctor's one `[warn]` is that Codex's hooks are not yet trusted, as the
README says. With a `timeout` of 12345678901234567890 in the developer's Codex hook, Codex's own hook listing panics; install says it could not read it and goes on.

## Seen, not counted as failures

1. After an upgrade doctor says "reclaim verified ones: treecontext stores sweep", and `sweep --yes` deletes the `-v54.bak`, the only way back. "Going
   back" does not say so; one clause would do.
2. Install writes `.claude.json` and `settings.json` anew with two-space indentation, so a developer's own spacing there changes at the first install
   (`1.50` becomes `1.5`), and a number past 2^53 loses its last digits. Values within that range keep. Codex's and Antigravity's files are edited in place.
3. Install calls an existing Codex `config.toml` it added an entry to `[created]`, as it does an existing `.claude.json`.

## Not run

- A real Claude Code, Codex or Antigravity session: no model was called. The hooks were run as the settings name them, by a stand-in for the client.
- Codex's and Antigravity's hooks firing, and trust in Codex: they need a signed-in session.
- macOS and Windows; the 6.6 seconds of a 230 MB first open; migration 055's re-indexing of real Antigravity rows; VS Code, Cursor and OpenCode.
- `npm install -g treecontext-mcp@beta` for beta.6 itself: not published, so the tarball stood in for it.
