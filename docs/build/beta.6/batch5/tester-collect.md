# A collector the tester's agent can run: the facts the Windows identity design still lacks (asked for by the owner 2026-12-24)

The design note on the Windows session identity (D598) and its attack leave facts only the tester's machine
holds. The owner's condition: the tester is busy and is not asked to test by hand. Whatever is asked must be
something his agent does alone from one mailbox message and its attachments: no window reloaded, no second
window opened, no step only a person can take.

Two agents: a builder writes the collector and the message, a reviewer reads and runs both. Nothing is committed
to the repository and nothing is posted: the coordinator shows both to the owner first. Work in the scratch
folder your prompt names. The repository is read-only for you.

## What to make

1. **`collect.mjs`**, one file, no dependency beyond what Node 24.16 or later ships (`node:sqlite`, `node:fs`,
   `node:os`, `node:path`). It runs on Windows, macOS and Linux against a store written by the released
   0.1.0-beta.5. It reads only: the store is opened read-only, no file is written anywhere, no network, no
   child process. It prints one JSON object. Every probe is in a try of its own and reports "could not read"
   with the error's code, so one failure never hides the rest.
2. **The mailbox message**, plain text of at most 30 lines, written to the tester's agent: what to do, in order,
   and what to post back. Its steps are tool calls and commands an agent makes itself: one `treecontext_status`,
   one `treecontext_insert` of a short note carrying a marker the message gives, a wait, the collector run with
   the store's path from the status reply and the marker, `treecontext doctor`, the client's version. It says
   plainly that nothing else is wanted and that no reply is needed from the tester himself.

## What must leave the tester's machine, and what must not

Counts, booleans, versions, platform, moments, the first eight characters of a session or call id, the words of
the store's own stamps (`_cc_session_src`, `_writer_src` and the like). Never an entry's text, a whole id, a file
path, a user or host name, an environment variable's value beyond those eight characters. The reviewer checks
this by running the collector on a store with known content and searching its output.

## The facts to collect

Read `design-windows-identity.md` (its sections 2, 3, 6 and 8) and the attack (every finding, and "Still
unknown") in the notes folder, then decide the exact fields against the source. At the least:

- **Does the client's call id reach the server?** The note the agent inserts is the probe. Find its row and the
  captured row of the same call by the marker; say what each is stamped with, whether the two name the same
  session, and whether a call record named by that call's id is still in either place the hook writes it
  (`src/hooks/call-record.ts`) a minute later. The attack says leftover files alone prove nothing: say in the
  output's own words what each combination means, and which combinations stay inconclusive.
- **One conversation under several ids.** The registry's own-agent registrations of the last days: for each, the
  id's first eight characters, when it started, whether and how it ended, what the registration holds of its
  client process and its checkout. The window reloads the tester already made are in there: nobody is asked to
  reload anything.
- **How often the session was a guess.** Over the tool-written rows of the last days, the count for each value
  of the session's and the writer's source stamps, and how many were healed by their echo.
- **What the hooks are handed.** Whether `CLAUDE_PID` and `CLAUDE_CODE_SESSION_ID` are set where the collector
  runs (the agent's shell), the second one's first eight characters, and whether a registration starts with
  them. The attack's finding 5 says what this does and does not show: label it so.
- **The session markers** the hooks keep (`src/session-beacon.ts`): how many, how old, how many of their
  processes exist now.
- Versions: Node, the platform and its release, the store's schema.

## Proof

- Run it on Linux against a store made by the released build in a throw-away home (or a copy of one), with a
  probe note made the same way the message asks, and show the output. Run it once against a store with the
  call-record leftover present and once absent.
- It cannot be run on Windows here. Say which lines depend on the platform (the temp place, the home, path
  separators, how a process is checked) and how each was checked by reading.
- The reviewer answers one more question: does this output settle what the design and the attack call unknown,
  and if not, which fact is still missing and whether anything short of a manual step could supply it.
