# beta.5 read list 4: forks

For the owner, 2026-11-21 (D877). This is the contract for the fork unit:
`features/journal-forks.feature` (18 scenarios, docket D860 to D876).
Nothing is built yet. The unit waits for your answers below.

---

## What a fork is in the journal

Claude Code can start a new session that already holds the conversation
of an earlier one. It calls that a "fork". You can make one in four ways.
In each case the new session gets a new id. Your rulings of today say that
the journal links the new session to the old one only when something
shows the link. It never guesses. The work that the new session's own
events name (a subagent, a workflow's task) is followed into it. Nothing
else moves.

| How you make it | What happens to the original | Running work | How the journal knows the link |
| --- | --- | --- | --- |
| `/branch` | It ends (the client's word: "resume"). The same program carries on as the branch. | Moves to the branch. The subagents finish there and the result arrives there. | The same client process. A second sign: the end and the start share a prompt id. |
| `/fork` | It goes on, untouched. The copy runs in the background. | Stays with the original. | Only the copy's transcript file, which names the original. |
| `claude --continue --fork-session` | It had already ended. | None. | Only the copy's transcript file. |
| "Move to background and exit" | It ends by your exit, so its workflow stops with it. | Is not resumed. The fork gets a "failed" notice for it. | The notice names the workflow's task. |

A fork is never treated like a `/clear`. After a `/fork`, both sessions
are alive, so the journal cannot treat the copy as the original going on.

---

## Choices for you

### 1. How a copy is linked to its original

Ruling 37 names two signs: the same client process, and a first event
that names another session's work. A copy made by `/fork` or
`--fork-session` shows neither. Its start event names nothing. Its events
name nothing of the original. The only sign is the copy's transcript
file, which names the original's session id. Claude Code has not
promised this. (The transcript is not among the fixtures yet. The builder
needs a small cleaned piece of it.)

- A (recommended): use the transcript as a hint, as your ruling of
  2026-11-19 on undocumented signals allows. If the transcript names the
  original, the copy reads "forked from S1". If not, the copy reads "a
  fork, its origin not known". Nothing breaks if the client changes.
- B: use only the two signs of ruling 37. Every copy then reads "a fork,
  its origin not known", and you cannot ask the journal where a copy came
  from.

Answer: A / B

### 2. What a fork is told when it starts

The fork's agent already has the conversation. Every fork start in your
recordings carries the conversation's size.

- A (recommended): no re-orientation packet (no chapter summary, no
  bookmark, no recent turns), as after a `/restart`. Instead, one line
  says where the session came from ("forked from S1 as a branch", "forked
  from S1, as its transcript shows", or "a fork whose origin the journal
  does not know"). After a `/branch`, the line of each run still open
  that came with it follows, in the same words the `/clear` packet uses.
- B: the full `/clear` packet. The agent reads again what it already has,
  and each fork costs a larger start.

Answer: A / B

### 3. The count line, and a `/clear` inside a copy

The count line is the line at the end of each search that counts lanes
with no summary in "this session's chain".

- Proposed: a branch counts the original's lanes and its own together,
  because it is the same conversation under a new id. A copy counts only
  its own lanes, from its start. A bookmark or chapter written in one of
  the two sessions never replaces anything in the other.

Answer: yes / no

Then, if you type `/clear` inside a copy, what does the packet re-orient
from?

- A (recommended): the original's chapter summary and bookmark as they
  were at the moment of the fork, then the copy's own. Nothing the
  original wrote after the fork is included. This matches "recall what
  was going on before the /clear". It is more to build.
- B: the copy's own notes only. A chapter you wrote before the fork is
  not offered after a `/clear` in the copy.

Answer: A / B

### 4. An install from before this release

Today `treecontext install` does not register the session start for a
fork. On an existing install, a fork's start reaches no treecontext hook
until you run `treecontext install` again.

- A (recommended): both. The doctor's Claude Code row says the fork's
  start is not wired and gives the command. Until you re-run it, a
  branch is still linked at the first event that names the original's
  work (ruling 37's own rule), so the carried subagents and the result
  are not lost. What is lost is said: when the branch started, and the
  line it would have been told. A copy is not linked under an old
  install.
- B: the doctor's row only. After a `/branch` under an old install, the
  workflow's subagents stay "not yet ended" and its run never closes
  until you re-install.

Answer: A / B

### 5. A fork with no sign at all

- Proposed: it reads "a fork, its origin not known". It is never linked
  by folder, by time, or because it is the newest session in the
  checkout. Your `/fork` recording shows why: the `claude agents` screen
  starts short sessions of its own in the same checkout, and a guess
  could pick one of them.

Answer: yes / no

### 6. The fence

Each of these is kept out of beta.5, best effort, with no scenario.

- 6a. Going back to the original with `/resume` after a `/branch`, while
  the branch still holds its work (D873). Answer: yes / no
- 6b. Two copies of one session, a fork of a fork, and workflows larger
  than the three subagents you recorded (D874). Answer: yes / no
- 6c. Forks on Codex CLI and Antigravity CLI. Neither client is known to
  report a fork (D875). Answer: yes / no

---

## Written as ruled, nothing to decide

These scenarios only spell out rulings 37 to 39. The entries under the
first group read [I] in the docket only because the words are mine. One
"ratify" covers them.

Ruling 39 (D862), from your "Move to background and exit" recording:

- after "Move to background and exit" the run stays stopped with its
  session and carries the client's words from the fork's failed
  notification
- the fork's failed notification does not reopen, finish or relaunch the
  stopped run

Ruling 37 at a `/branch` (D860, D863, D864), from your two `/branch`
recordings:

- a /branch while two subagents work carries the run into the branch,
  and its result closes the one run there
- after a /branch the original reads as ended with the client's word and
  branched, never as gone or stopped
- a /branch does not settle the subagents it carries, leave them live
  under the original, or dismiss its result as another session's
- a /branch made after the workflow finished carries nothing and leaves
  the finished run as it was
- a branch's exit while the workflow it carried still runs stops the run
  with the branch (no recording yet: it needs a `/branch` while two
  subagents work, then `/exit` with "Exit and stop tasks" in the branch)

Ruling 37 at a `/fork` (D865, D866, D872), from your `/fork` recording:

- a /fork while a workflow runs records the copy as forked from the
  original and leaves the run with the original
- a copy that ends while the original's workflow runs stops nothing of
  the original's (no recording yet: it needs a `/fork` while two
  subagents work, then the copy stopped with `claude stop`, and once
  more exited, before the result)
- a session end for a session the journal never saw start changes no run
  and is no capture gap
- a claude agents screen session is an ordinary short session, never
  read as a fork or as the origin of one

The install and the doctor (D871) follow your item 4 answer: install
wires the fork's start, and the doctor names it when it is missing.
