# Unit u37-odd-dates: one entry with an impossible date never makes a search or an export fail

Branch `b6/u37-odd-dates`. Docket range D1887 to D1889. Base: `b6/u31-packet-lines` with its review's notes fixed (u31 found it and
bounded the packet's own read, D1863).
Rules: `docs/build/beta.6/batch10/COMMON.md` and the files it names. Finding: `review-u31-packet-lines.md`, note 3, and "For the owner" item 1 of
u31's hand-over.

## What is wrong

A handoff file can carry an entry dated like 1e18. Once imported, every search that meets it, a whole export and a merge fail with a date
error, until the entry is deleted; and where its id is odd too, the id printed for it finds and deletes nothing. The released build has it.

## Fix

- One helper that writes a moment as text and never throws, used by every reader that prints one (search, export, status, the merge, the
  exports to a file). A moment no calendar holds is shown as unknown, in words, beside the number the file gave. List the readers from the source.
- Nothing is refused or changed at the import (D164, D165): the entry lands as it came, and rows already imported are covered.
- An order by time and the recency part of a search's ranking do not let such an entry take the first place for ever: say what they do with
  it today, and bound it only if that is a few lines and touches no `[V]` row; else write it under "For the owner".
- An entry whose id cannot be typed can still be deleted: say how, or write it under "For the owner".

## Proof

- The file of the finding through the real import tool, then search, export, status, a merge and `/clear`, red without the fix. A property over
  odd numbers (huge, negative, a fraction, not finite as JSON can carry it) in every reader. Mutant rows.
- Typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard; the test files that name what you change.

Hand-over: `docs/build/beta.6/u37-odd-dates.md`.
