# Design note: how a server finds its own session on Windows (D598; asked for by the owner 2026-12-24)

Not a build. Two agents, one after the other: a designer writes the note, a second reader attacks it. The
coordinator then puts numbered recommendations to the owner. Nothing in the repository is changed by either; the
note and the attack are written to the files your prompt names, outside the repository.

## The defect

On Windows, with several Claude Code windows open on one project, `treecontext_status` reads the session as
"ambiguous" and the agent's own notes are stamped unregistered or with a guessed writer. The one outside tester
has this setup. Read from the source and the docket, do not take from this brief: the server and each hook run
under a `cmd.exe` of their own (install's `.cmd` wrappers), so the process a hook sees as its parent is never the
process the server sees as its parent, and the rung that ties a server to its session by the client's process
(`src/session-beacon.ts`, `docs/session-identity.md`) never fires. The tester's chain was
`node.exe <- cmd.exe <- claude.exe <- Code.exe`. D598 fenced the report until the tester answered; he has. D515
and D540 are the rows it touches. The client-exit notice (D1581, D1584, D1464) was held back for the same reason
and reopens with this.

## The owner's direction

"Let's try to figure out the Windows identity, we have some ideas to try." The ideas on the table, to weigh
against each other and against any better one you find:

1. **The call's own record.** Since D1240 install wires Claude Code's PreToolUse for treecontext's tools to a hook
   that writes one file per call, named by the call's id and holding the session and the calling agent
   (`src/hooks/call-record.ts`); the server reads the file its request's own id names (`_meta`
   `claudecode/toolUseId`, D837; `takeCall`, `callIdOfRequest` in `src/server/server.ts`). No process is compared.
   Today the record is used only "where it names the connection's session or one that session continues across a
   /clear": the server must already know its session. Could a record named by the request's own id be the
   evidence of the session itself, where no other rung can tell? Find out why D1240 kept that condition (its
   design and attack are cited in its row) and what would have to hold for it to be dropped or narrowed: who can
   write a record, what an id proves, two servers over one store, a session resumed after an upgrade (the tester's
   case), a `/clear`, a fork, a subagent's call, the first call of a session (status, before anything else), a
   call whose PreToolUse never ran or whose file never reached the server in time on Windows.
2. **The echo.** The drain already heals a tool-written row's session and writer from the call's PostToolUse on
   every system, and on Windows it is the main channel. With the call id on both sides the heal is exact. Is the
   defect then only what the server says and scopes BEFORE the echo (status, the search's lane, the stamp at
   insert)? Name each reader of the server's session and what it does while the session is not known.
3. **The client process two levels up.** Walk past the wrapper to the client's own process on both sides. What
   does it cost on Windows (no /proc; what Node can ask the OS without a native dependency, and how slowly), and
   what breaks it (another shell in between, a different wrapper depth, VS Code's extension host)?
4. Anything the client sends that names the session to the server directly (the MCP request, the server's
   environment, the roots or client info of the handshake). Read what recordings of MCP requests exist
   (`tests/fixtures/claude-code-hooks/*/…mcp-requests.jsonl`) before you say there is nothing.

## What the note must hold

- The facts, each marked read (file:line or docket row), ran (what you ran, where) or inferred.
- Every reader of the server's own session and what each does today on Windows with two windows open.
- For each route: what it would change, what it leaves ambiguous, what can forge or confuse it, what it costs
  per call, and how it would be proven. Proof matters most: no Claude Code runs on the CI's Windows lane. Say what
  that lane can prove (a recorded payload replayed through what install wires, under the real wrappers and a
  real process tree), what only the tester's machine can, and the smallest thing to ask him to run.
- A recommendation: one route or an order of routes, the size of the build, the scenarios in owner language, the
  docket rows it would amend, and whether the exit notice can reopen with it.
- What stays a stated limit if nothing can be proven.

The attacker reads the note cold, checks its facts against the source, and tries to break the recommended
route: a case where it names the wrong session with confidence is worse than "ambiguous". Each finding is
BREAKS, WEAKENS or NOTE, with how it was checked.

Keep both files free of home paths, host names, account names and the tester's name.
