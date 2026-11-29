# Recorded installs

What a published build of treecontext wrote when it installed, kept so a
binding can stand an earlier build's install up from the build's own
output rather than from this build with parts taken out. Each directory is
named for the published version it was recorded from. Nothing here was
written by hand.

## 0.1.0-beta.4 (recorded 2026-11-18, Linux)

`claude-settings-hooks.json`: the `hooks` block the published
`treecontext-mcp@0.1.0-beta.4` (the npm package, installed globally under
Node 24.22.3) wrote into `~/.claude/settings.json`, and the names of the
hook scripts it wrote into `~/.claude/hooks` (`hook_scripts`). Produced by
`treecontext install --yes --agent claude` with `HOME` pointed at an empty
scratch directory holding only `~/.claude/projects` (so Claude Code reads
as installed) and an environment cleared to `PATH` and `HOME`. The only
edit is the substitution of that scratch home with `/home/dev`, the same
string throughout; `npm run release-scan` was run over the file.

What it shows: beta.4 wired nine events (SessionStart on `startup`,
`resume`, `clear` and `compact`, PreCompact, PostToolUse,
PostToolUseFailure, PostToolBatch, UserPromptSubmit, Stop, SubagentStart,
SubagentStop), each command naming `--client claude-code`, and neither
SessionEnd nor StopFailure; it wrote no `tc-session-end` and no
`tc-stop-failure` script. Read by the journal-workflow-continuity binding
of "an installation made before 0.1.0-beta.5".

`unnamed-runs/<name>/treecontext.db` (recorded 2026-11-20, Linux): stores
the published `treecontext-mcp@0.1.0-beta.4` wrote, each made by
`make-unnamed-runs-stores.mjs` (beside this file) running that build's own
library (`FlatStore`), its own MCP server's insert tool (the caller an MCP
client over a linked pair) and its own hook scripts (`post-tool-use`,
`session-start`) against a scratch home and project under the system's
temporary directory, then copied out with `VACUUM INTO`. Nothing in them is
this build's writing or written by hand. Each run is opened and closed
through the insert tool by a Claude Code session no hook had registered,
which 0.1.0-beta.4 records as opened and closed by "unnamed"; the calls'
PostToolUse echoes are captured and drained by 0.1.0-beta.4's own drain. A
"settled" session is registered afterwards by 0.1.0-beta.4's SessionStart
hook (source `resume`), so the journal's own records then show who it was;
an "unsettled" one never is; a "library" run is opened through the library
with no one named. `runs-0` holds one run of a session registered before
its calls (named at insert); `runs-1-named-1`, `runs-1-named-0` and
`runs-7-named-5` (5 settled, 1 unsettled, 1 library) hold that many runs
recorded "unnamed". `runs-mixed` holds the other shapes that build left: a
session registered between its calls and the drain (the published echo heal
set the writer and left "unnamed" as opener), one registered with its calls'
echoes never captured, calls made by a subagent the hooks never registered,
a session started with `--agent` (an agent type and no agent id), an open
long enough to be stored compressed, and a run another 0.1.0-beta.4 store
recorded and that build's own export and import tools carried in. The one
edit in `runs-mixed`: the exported file names its exporter as this machine's
`user@host`, replaced by `dev@host` throughout before the import. `strings` over each finds no home directory, user or
host name. Read by the journal-workflow-continuity binding of the upgrade's
pass (D541, D548) and tests/run-by-pass.test.ts.

`sessions-40/treecontext.db` (recorded 2026-11-27, Linux): a store the
published `treecontext-mcp@0.1.0-beta.4` wrote, made by
`make-sessions-store.mjs` (beside this file) running that build's own
`session-start` hook script against a scratch home and project, once for
each of 40 recorded Claude Code sessions (`tests/fixtures/claude-code-hooks`,
the first recorded SessionStart of each session, source `startup`, in file
order), then copied out with `VACUUM INTO`. The only edit to a payload is
the replay's own: `cwd` and `transcript_path` name the scratch project (the
recordings read `/probe/work`). It holds 40 registered sessions at schema 37
and nothing else of note: 0.1.0-beta.4 wires no session-end event and
records no client process, so no session in it has an end or a process.
`strings` over it finds no home directory, user or host name. Read by the
journal-workflow-continuity binding of "sessions from before 0.1.0-beta.5
with no end recorded" (D648).

`cut-legs/treecontext.db` (recorded 2026-11-28, Linux): a store the
published `treecontext-mcp@0.1.0-beta.4` (installed from npm under Node
24.22.3) wrote, made by `make-cut-legs-store.mjs` (beside this file)
running that build's own library (`FlatStore.writeBrief`) and its own
`session-start` and `subagent-start` hook scripts against a scratch home and
project, fed five events of one recorded Claude Code session
(`tests/fixtures/claude-code-hooks/2.1.327/terminal-clear-stop-restart.ndjson`,
session 675f1889, lines 27, 65, 66, 67 and 99, in file order): the session
starts, a brief for the role `workflow-subagent` (run `r1`, key
`login-form`) is written, the three default subagents of a workflow start
and are stopped from the `/workflows` view with no stop event of theirs,
and the client is restarted (`SessionStart` source `resume`, the same
session id); then copied out with `VACUUM INTO`. The brief makes
0.1.0-beta.4 register each subagent as a leg of `r1` (`kind = 'subagent'`,
its key inferred), and the restart's hook retires each leg left live as cut
(`ended = 'cut'`, `noticed_by` the session-start hook, no `stopped_at`): the
only kind of subagent a published build recorded as cut, a plain one getting
`stopped_at` instead. The only edit to a payload is the replay's own:
`cwd` and `transcript_path` name the scratch project. `strings` over it
finds no home directory, user or host name (the scratch project's path
under the system's temporary directory is in it). Read by the
journal-workflows binding of D328's "never called cut" scenario, its
"scout" being the first leg (D547).

## Schema 49 (commit 71e09c5, recorded 2026-11-23, Linux)

`schema-49/open-clear-lines/treecontext.db`: a store written at schema 49
by the build of commit 71e09c5, the last before migration 050, made by
`make-open-clear-lines-store.ts` (beside it) running that commit's own
`src` (`FlatStore`, `registerSelf`, `recordSessionProcess`,
`recordSessionLink`, `registerSubagent`, `actOnSessionEnd`), then copied
out with `VACUUM INTO`. It holds three `/clear` lines whose work is still
open: S1 to S2 in one client process with a launch of S1 landing after the
link; B1 to B2 with B1 resumed in another process and launching there; C1
to C2 with no process recorded. The client process is given by a probe
(host `host`); the sessions' folder is `/x`. `strings` over it finds no
home directory, user or host name. Read by tests/persistence/migration-050.test.ts.


## This build, a session of another host (commit of unit fx18-fixture, recorded 2026-11-28, Linux)

`other-host/killed-on-another-host/treecontext.db`: a store this build's own
hooks wrote, made by `make-other-host-store.ts` (beside it; from the
repository root, after `npm run build`:
`npx tsx tests/fixtures/installs/other-host/make-other-host-store.ts`),
then copied out with `VACUUM INTO`. The recorded session
`session-killed-with-workflow-running` (Claude Code 2.1.328: a workflow of
3 subagents, the client killed, no end event) is replayed through the
commands `install` wires, from its first line to the line before the next
session starts (`replayRecordedSession`), each hook run as the child of a
client stand-in that exits after the hook (a killed client's process is
gone), the whole of it under `unshare -r --uts` after `hostname
other-machine`: a user namespace and a host-name namespace of this
machine's kernel, in which the hooks read the machine's name as
`other-machine`. The hooks write the session's registration as they always
do, its host column included, so the registry holds `other-machine` and the
client's process as the namespace's hook read it. Nothing in the store was
written or edited by hand; the only departure from a real client's run is
the one the replay makes for every recording (`cwd` and `transcript_path`
name a scratch project). It holds one registered session with no end, its
3 subagents not yet ended, and the run open. `strings` over it finds no
home directory, user or host name (`/home/dev` is the recordings' scrubbed
name). Read by the journal-workflow-continuity binding of "a session
registered on another machine" (D528, D1480), which copies the committed
file and never makes a namespace, so no test depends on a host that allows
one, and by nothing else.
