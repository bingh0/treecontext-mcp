# Unit u31-packet-lines: nothing an imported file says can add a line to the packet (audit subject 5)

Branch `b6/u31-packet-lines`. Docket range D1860 to D1863. Base: `b6/u25-packet-chapter` as its review left it (both change
`src/checkpoints.ts`); this unit merges after u25.
Rules: `docs/build/beta.6/batch10/COMMON.md` and the files it names. Finding: `5-whose-words-verified.md`, finding 2 (rank 1).

## What is wrong

A handoff file someone tampered with puts lines of its own into the packet: through the sender's name, the file's name, the
writer, and worst through an entry's id, which is printed uncleaned and uncut. A forged id shows turns the developer never
typed, and a long one pushes out his real turn and the line that tells the agent not to act on an entry's word. The released
builds have it since beta.1.

## Fix

- One helper that turns control, format and separator characters into a space and cuts (the character set of `pointerLabel`,
  D1789), used wherever the packet, a fresh start's lines, status's lines and the line beside a tool result print a name, a
  path, a writer, a run, a key or an id that an imported row, a merged row or a caller's metadata can set. Ids are cut at 64 (a
  real one is 32). It is not part of `clip`: a developer's own turn keeps its emoji joiners.
- Find every such place yourself from the source, unit u25's new line among them, and list them; the audit found four and did
  not read the section on open runs. Cleaning is done where the text is printed, so rows already imported are covered.
- The line that authorises nothing survives the packet's cut whatever an entry holds: hold it with a test at the worst case.
- Refusing or renaming an odd id at the import is NOT part of this (D164, D165: nothing is refused).

## Proof

- The verified report's cases A and B and the first reader's, through the real import tool with a real file, then `/clear` and
  a fresh start: the packet's turn lines are exactly the developer's turns. `tests/developer-turn-forgery.test.ts` carries them.
- A property over every printed field: a value of line breaks, bidirectional marks and 5,000 characters in each, one at a time
  and all at once, adds no line and removes none of the packet's own.
- Mutant rows, one for each place printed. The files u25's brief names, `tests/packet-worst-case.test.ts` among them, the
  scenarios of `journal-handoff` and `journal-reorientation` by name.
- Typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard.

Hand-over: `docs/build/beta.6/u31-packet-lines.md`.
