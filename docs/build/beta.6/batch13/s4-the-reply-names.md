# Unit s4-the-reply-names: beside its hits a search's reply names where else to look, and counts nothing

Branch `b6/s4-the-reply-names`. Docket range D1925 to D1932. Base: the commit your prompt names (S1 is merged).
Rules: `docs/build/beta.6/batch13/COMMON.md`. Design: sections 2 ("Account"), 3.2 and 4 (rows PE, PF and their scenarios)
of `design-search-page.md`; attack: must-fix M3 and M4 and should-fix S9 of `attack-search-page.md`; the measurement
`measure-one-report.md`, item 6. Ruled 2026-12-26 (item 5 of COMMON); it amends D834, whose words and purpose are the
owner's: read D834, D551 to D554, D590, D646 and their chains first.

## Why

Search joins its words with OR. The reply's `trails` block counts every row of a helper's trail that shares one word: it
stood on nearly every recorded search with a median of about five thousand rows, the same run first on 33 of 43
consecutive different searches. A line that is always there says nothing. Breadcrumbs exist so that an empty or weak page
"is never read as 'the journal does not hold it'" (D834; N2, N39): the reply must speak when a better match lies where
the search did not look, and be quiet otherwise.

## What is built

- **A lane first, by name.** Where a row of a trail the scope left out holds MORE of the search's kept words than every
  hit on the page, the reply names that lane (and its run), how to read it, and how many of the words its best row holds.
  At most a few, the best first; where more tie than can be named, it says so in words. This is the case the attack found
  silent in 18 of 111 recorded searches.
- **Then a word no hit held,** only where the word is rare in the store (the index's own count; the table's
  `commonWords` is the reading of "common"): the best entry holding it and where it lies. Words set aside as common are
  said as set aside, once.
- **The fixed orientation search** (the instruction block's own words) and filler words say nothing of this kind. The
  measurement found that naming a lane there would speak on 42 of 91 with a median of seven lanes tied: measure your rule
  on the scout's replay sets and say in the hand-over how often the reply speaks, on orientation and on topical searches,
  and that it is silent where no lane or rare word qualifies.
- **Counts go.** `trails` as a count of matching rows, and the halving search for what fits, are deleted; the lanes that
  have no summary keep their line as it is (D553 and its kin), unless you show it is the same noise, and then it goes to
  "For the owner".
- Every caller the scope treats differently keeps its rule: a subagent's read, a ticket-door worker (whole store), a
  caller that cannot be placed, scope "all", a run's search. A worker's trail is named as a subagent's is (unit u46 left
  it counting the worker's compaction summary alone: bring it under this rule and say so).
- Nothing named passes the fence, the scope's promise or the filters (D1615); every printed name goes through
  `printedName` or `printedId` with its row in `tests/packet-printed-fields.test.ts` (D1860); every reply keeps its word
  in `tests/tool-words.test.ts`.
- `namespace_weights` undoing the seat and a listing by time (S1's gate, item 2): not yours; say in the parameter's words
  what it does today.

## Charter

D834 is amended by a `[V]` row on the ruling: "always leaves breadcrumbs" becomes names, in the two cases above; say in the
row what the owner gave up (the count). The existing breadcrumb scenarios keep their text wherever their sentence is still
true; one that is no longer true is changed deliberately and listed in the hand-over, never reworded to pass. New
scenarios, among them the attack's: two notes hold "token" and "mismatch" apart, a tool call of a helper holds "CSRF token
mismatch" whole, the page is full, and the reply names that helper's lane.

## Proof

- The recorded searches of the repository's fixtures through what install wires; the new scenarios red without the fix.
- A census on the replay sets, counts only: every search where a trail row holds more of the words than every hit names
  that lane; no reply names a lane that holds fewer.
- Mutant rows; typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard; the skill's and
  the tool descriptions' words where they speak of breadcrumbs, held by their page tests.

Hand-over: `docs/build/beta.6/s4-the-reply-names.md`.
