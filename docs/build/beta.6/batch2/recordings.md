# Batch 2 recordings: three driven Claude Code sessions (authorised by the owner for the night of 2026-12-03)

One agent drives the recordings, one at a time, with the coordinator's driver (tmux, a real Claude Code client
started through the account launcher in a throw-away test folder; path in your prompt). The scenario scripts there
are the templates: read `drive.py`, `lib.py` and two or three scenarios first (`scenarios/r-legs.py`,
`scenarios/clear-then-stop.py`, `scenarios/sidecall-envelopes.py`). Use the driver's default account and the cheapest
driven model that does the job (haiku for subagents, sonnet for a main if haiku will not follow the script).
Never point a driven session at a real repository. Never switch to API billing.

What each recording must show (the design notes recs-turns C2 and recs-smalls C4 and G, in the notes folder):

1. **cross-session message (recs-turns C2).** Two driven sessions in two test folders. Session A sends session B a
   message with Claude Code's own cross-session tool (`SendMessage` to another local session, found with
   `ListAgents`). Twice: once while B is idle, once while B is busy in a turn (a `sh pause.sh 30` Bash call). Read
   from B's hook dump: whether the message reaches `UserPromptSubmit` as `prompt`; the exact head and attributes; the
   body's indentation; how a closing tag quoted in the body arrives (send one); the closing tag's place and every frame
   sentence after it, for the idle and the busy receiver; if it arrives with a task notification or typed text in one
   prompt, that too. If the message never reaches the prompt hook, say so: that is a result. If the client offers no
   cross-session send at all in this version, stop and say so.
2. **sent-back leg, plain (R1, D1583).** A briefed leg (a brief for `reviewer` written first, as `r-legs.py` does): an
   Agent-tool subagent of type reviewer told to stop with a closing sentence and NOT to hand back its report, so that
   the client sends it back to hand it back. Show: whether Claude Code (this version) still sends it back, the order
   of the report reaching the main agent and the second stop, the two `SubagentStop` payloads.
3. **sent-back leg across /clear (R2, D1583).** As 2, with `/clear` typed between the two stops. Show the session id
   of each stop and of the hand-back.

For each: a results JSON through `Check.report`, a folder per recording, and a plain-text account. Do NOT commit
anything to the treecontext repository and do not copy fixtures into it: the coordinator reads them for privacy
first. Write the account to the file your prompt names: per recording, what was run, PASS/FAIL/INCONCLUSIVE, the
facts above with payload excerpts (text you quote must hold no home path, user name or host), the client version, and
what the result means for recs-turns C2 and recs-smalls C4 (does D1583's fix as designed still apply?).
If something does not work after two honest tries, record what you saw and move on.
