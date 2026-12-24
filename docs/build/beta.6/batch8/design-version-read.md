# Design note: install reads Claude Code's version from the command on PATH, and that can be the wrong client (found on the tester's machine, 2026-12-24)

Not a build. A designer writes the note, a second reader attacks it; both read-only; both files go outside the
repository, to the paths your prompt names.

## The fault

Install decides two things by Claude Code's version, read from `claude --version`
(`src/server/idle-compaction.ts`: the idle-compaction key's floors, D290, D304, D338) and, with unit u23
(`docs/build/beta.6/batch7/u23-interrupt.md`, on its branch), a third: whether the `Interrupt` hook is written
(floor 2.1.335; a client below it shows a warning dialog at every start for a hook event it does not know).

On the tester's Windows machine a read-only collector found: `claude --version` on PATH says 2.1.299, while the
client he runs is the editor extension, whose transcripts say 2.1.357. Install's read is the wrong client's. For
him the `Interrupt` hook would not be written although his client has the event, and the idle-compaction key is
judged from the wrong number today. The opposite case exists too: a new command on PATH and an older extension
(the warning dialog). And a machine with the extension alone has no `claude` on PATH: the version cannot be read.

## What the note must settle

1. Every decision install, uninstall and doctor take from a client's version today (Claude Code's, Codex CLI's,
   Antigravity CLI's), and what each does when the version is wrong in each direction or unreadable. Source,
   file and line.
2. What tells the version of the client that will actually run the hooks: what the hook payloads carry (the
   recordings under `tests/fixtures/claude-code-hooks/`; the 2.1.358 payloads of 2026-12-24 are described in
   `recordings-clients.md` in the notes folder), what the client's transcripts carry, what the settings files or
   the extension's own files say, what the store's registrations already record of a client. One machine can run
   two clients of two versions over one settings file.
3. The candidates, each with what it costs and what breaks it: (a) decide at install from the command, as today,
   and say so honestly where an extension may differ; (b) decide at hook time: write the entry always and let
   the script do nothing on a client that cannot have sent the event (does an old client ever run an entry for
   an event it does not know, or only warn?); (c) decide from what the store has seen (the newest and oldest
   client version among recent registrations or payloads), re-judged by doctor and at a server start; (d)
   detect the extension's own version. For the warning dialog on an old client: how bad is it, measured from
   the client's reference and the older recordings, against losing interrupted calls on a new one.
4. A recommendation for each of the three decisions (the idle-compaction key, `Interrupt`, anything else found
   in 1), which may differ, with the scenarios in owner language, the docket rows amended, the size, and what
   stays a stated limit. Say plainly which parts are the owner's choice and what each answer costs him.

The attacker checks every fact against the source and the recordings and tries to break the recommendation: a
client broken or nagged that works today; an install that changes a settings file it left byte for byte before;
a decision that flips back and forth between two clients on one machine. BREAKS, WEAKENS or NOTE.

Keep both files free of home paths, host names, account names and the tester's name.
