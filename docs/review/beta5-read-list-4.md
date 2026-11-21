# beta.5 read list 4: forks (answered)

This file records your answers about forks, given on 2026-11-21 (D878). It
also records what was decided under your delegation, and what was fenced.
There is nothing here for you to answer. The contract is
`features/journal-forks.feature`.

## What a fork is in the journal

Claude Code can start a new session that already holds the conversation
of an earlier one. It calls this a "fork". The journal links a fork to the
session it came from only when something shows the link. It never guesses.

| How you make it | What happens to the original | Running work | How the journal knows the link |
| --- | --- | --- | --- |
| `/branch` | It ends (the client's word: "resume"). | Everything open moves to the branch when the branch starts. | The branch's start has the same prompt id as the original's end. |
| `/fork` | It goes on. The copy runs in the background. | Stays with the original. The copy takes nothing. | The copy's transcript names the original. |
| `claude --continue --fork-session` | It had already ended. | None. | The copy's transcript names the original. |
| "Move to background and exit" | It ends at your exit, and its workflow stops with it. | Is not resumed. The fork gets a "failed" notice. | The notice names the workflow's task. |

## Your answer

> "i'm ok with your recommendations, these things are really in the weeds
> and tc is complex enough it's hard for me to say one way or another -
> just that we need to reliably record the full journal regardless of how
> the subagents were created, with enough data to keep lanes straight, and
> be able to query within and across lanes when appropriate"

This is also the test for the remaining choices:

- nothing is lost from the journal, however a subagent, worker or fork
  was created;
- lanes are kept straight;
- search works within one lane and across lanes.

What you accepted:

1. A copy is linked by its transcript, used as a hint. This is one
   signal, not several. Without it, the copy reads "a fork, its origin
   not known".
2. A fork is told one line about where it came from. It gets no packet.
3. A branch counts the original's lanes and its own. A copy counts only
   its own.
   - 3b. A `/clear` inside a copy uses the copy's own notes only.
4. The doctor shows a missing fork entry in an old install. A branch is
   still linked at its first event that names the original's work.
5. A fork with no sign is never linked by a guess.
6. These stay on the fence: forks beyond the recordings, and forks on
   Codex and Antigravity. The `/resume` item changed; see decision 7.

## Decided under your test

1. **The branch's sign** is the prompt id its start shares with the
   original's "resume" end. The client process confirms it where it can
   be seen, but never links on its own. *(Lanes kept straight: a process
   marker can name the wrong session.)*
2. **The rule.** At a `/branch`, everything open is followed into the
   branch. Into any other fork, only what its own events name is
   followed, and a copy takes nothing. A task in a copy's list only shows
   where the copy came from. This narrows ruling 37's "followed into it"
   for a copy, as your table above already showed. *(Lanes kept straight.)*
3. **A `/clear` inside a branch** continues through the branch to the
   original. Its notes, turns and open runs stay in view, and nothing is
   settled. A branch of a session that had been cleared carries that
   whole line's open runs. *(Nothing lost.)*
4. **A `/clear` inside a copy** uses the copy's own notes. If the copy
   has no chapter, the packet names the original's chapter as of the
   fork and says how to read it. It does not say that none exists. A note
   written in the copy replaces nothing of the original's unless the
   agent names it. *(Nothing lost.)*
5. **Kills.**
   - A branch killed while its carried run is open is found gone once, as
     the branch. The run then reads stopped with the branch.
   - A copy killed while the original runs stops nothing of the
     original's. *(Lanes kept straight.)*
6. **Who wrote it.**
   - Notes written in a branch belong to the branch. Notes in a copy
     belong to the copy. Notes in the original stay with the original.
   - Under an old install, notes made before the linking event are
     stamped with the original. The link corrects this from that event
     on, and the doctor says so. *(Lanes kept straight.)*
7. **`/resume` of the original after a `/branch`** does not take back or
   settle the work the branch holds. The original is told in one line
   that the work went with the branch. *(Nothing lost.)*
8. **A copy is told** that the original's open runs stay with the
   original, so its agent does not wait for a result that will not come
   to it. *(Search across lanes stays honest.)*
9. **A worker's session** (`treecontext run`) is never read as a fork.
   *(Nothing lost.)*
10. **A transcript that names the original only later.** The copy first
    reads "origin not known", and the link is recorded at the first later
    event. If the transcript names several sessions, the newest one wins.
    *(Nothing lost.)*
11. **Fenced, and assumptions named.** These are fenced: a move to the
    background that the client does resume; a fork's start held during an
    outage; and re-orienting a copy from the original's notes. Two
    assumptions are named: which process each kind of fork runs in, and
    that the transcript names the original.
12. **Record fixes.** One example in D529 was wrong and is corrected:
    your recording shows the exit stops the run first. For an exit, a
    kill, the client's list and a manual close, the branch is now the
    run's session.

## On the fence

- After `/resume` of the original, with both sessions live and typed in:
  what each does next with the branch's work.
- Two copies of one session; a fork of a fork; larger workflows.
- Forks on Codex CLI and Antigravity CLI.
- A move to the background that the client does resume.
- A fork's start held through an outage.
- A `/clear` in a copy re-oriented from the original's notes.
- The process and transcript assumptions above.

## Recordings being made

- rec5d: `/branch`, then exit in the branch.
- rec5e: `/fork`, a turn in the copy, then `claude stop`.
- rec5f: `/branch`, then `/clear` in the branch.

Each binds scenarios that now wait for it.
