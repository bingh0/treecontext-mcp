# Review: s2-the-judge (beta.6 batch 13)

Reviewed at 0026dc67, base de88f8ec, 2026-12-26. Tracked files were not changed; mutations and probes ran in an archive
copy of the tree, on read-only backups of the same five real journals, all deleted. Counts only below.

## Verdict: FIX FIRST

The instrument is sound: its pages are the server's, its kept copies stay as kept, its numbers repeat. What must change
is what was read from it. **The hand-over tells the owner that no set is flagged under the two ruled numbers. R, the
entries a note links to, is flagged.** The default sample hid it, and nothing in the output says a sample decided it.

## Must fix

### F1. R is flagged; the hand-over's result is the luck of one sample
`bench/page-judge.ts:45` (SAMPLE 80), `:225` (`setRows`), `bench/lib/judge-sets.ts:276`,
`docs/build/beta.6/s2-the-judge.md` ("No set is flagged", "S5 can build on this", For the owner 1 and 2).

The builder's own command, the same five journals, one of them 188 entries smaller than in the builder's run:

| R, served against the ruled two | n | on page, A | on page, B | left | came | p | outcome |
|---|---:|---:|---:|---:|---:|---:|---|
| the hand-over | 397 | 238 | 232 | 7 | 1 | 0.0703 | holds |
| my run, default sample | 403 | 235 | 225 | 11 | 1 | 0.0063 | **flagged** |
| every note with links, no sample | 1,708 | 944 | 925 | 22 | 3 | 0.0002 | **flagged** |

- Counted by note and not by link, it is the same: 22 notes lose, 3 gain.
- The whole loss is recency's. Recency 0.1 alone: 22 left, 2 came. A report at 0.5 alone: 1 left, 2 came.
  Recency 0.15 with 0.5: 18 left, 2 came, so a middle value does not avoid it.
- On the largest journal alone, unsampled, it is flagged (13 left, 2 came, p 0.007); 80 of its 742 notes were read.
- Every other set gave the hand-over's outcome in my run.
- The reader's walk: S5's builder reads "holds, leaning down" and "accept it" and builds. The owner is asked to accept a
  loss "within chance" which is not. The size is still small (19 net of 944, 2%) against large gains elsewhere, so the
  ruling may well stand; but it is the owner's to weigh with the true number.

**Fix.**
1. Print, for each set, how many there were beside how many were drawn ("80 of 742"), in the table and the JSON.
2. Do not let the sample decide R: take it whole (all five journals took under six minutes for five rules), or draw far
   more, and say in README that "holds" on a sample is not "holds". A test: a journal with more entries than the sample
   prints both numbers.
3. Run again; correct the table, "No set is flagged", and items 1 and 2 for the owner. Put R's flag to the owner before S5.

### F2. The merged migrations took an agent's entry off its page on three journals of five, not "one entry on one store"
`docs/build/beta.6/s2-the-judge.md`, "The migration mode" and For the owner 3.

The hand-over says one live store is still at schema 54. All five kept copies are. The mode run on each:

| copy | U: n, left | S: left, came |
|---|---|---|
| A | 4, 0 | 4, 7 |
| B | 5, 0 | 4, 8 |
| C | 199, **2** | 3, 11 |
| D | 15, **1** (the hand-over's line, repeated exactly) | 1, 0 |
| E | 3, **1** | **11, 3** (p 0.057) |

Four entries of 226, and one journal whose reports lean clearly down. The change is 055 and 056, already merged, not
this unit's. But "no change; one entry on one store" was put to the owner on one fifth of the evidence at hand.
**Fix.** Correct the hand-over and the recommendation's reason with these counts. No code.

## Should fix

### F3. Two kept copies of different days: the store's growth reads as the change's effect
`bench/page-judge.ts:129` (entries are side A's alone), `:244`; README "one rule over two kept copies of one journal".

A copy of one journal as it stood seven days earlier against the same journal now, same rule, same schema: P2 4 left and
1 came, S 4 left and 0 came, V14 3 left and 0 came. Nothing in the ranking or the index differed. The output says
"2550 entries" and is silent on the other side's 8,813. This is the flaw the mark of 2 was withdrawn for.
**Fix.** Print both sides' entries, and say in words, or refuse, where the two do not hold the same entries.

### F4. A released rule does not stay what it was
`bench/rules.ts:5-8`, `:15`. The header says each row is spelled "with each number it stands for, so that it stays what it
was when the served table moves on". `over` pins `summary` and `recency` only; a later change of the tool weight, the
page, the window or the seat silently changes `before-2026-12-26`.
**Fix.** Write every number of the two rows out, and pin `before-2026-12-26` in the test by a literal.

### F5. Rules of the sets no test holds
Mutated by hand, `tests/bench/page-judge.test.ts` stayed GREEN:

| rule | mutation |
|---|---|
| R is as of the note's moment (D1922) | R's `at` made the far future, so searched as of now |
| R looks only for entries older than the note | the age condition removed |
| an entry reached the store when it was drained | `created_at` alone |
| a subagent's search has the subagent's scope | made the lane's |
| what a search or a status returned is not the agent's use | the skip removed |
| a pointer retired twice goes back twice in a further rewind | the second retirement dropped |
| O2 is a day | a week |
| O1 asks nothing of a filtered search, or of a page of one | either condition removed |
| a bookmark is no note (N) | the condition removed |

The first four decide R and U. The code is right by reading; only the binding is missing.
**Fix.** Plant one case for each and add the rows to `tests/mutants/s2-the-judge.json`.

## Nits

- **N1.** `bench/lib/journal-reads.ts:104` `spreadOver`: "from its first to its last" and the hand-over's "to the newest
  prompt" are not so. 80 of 81 ends at the 80th, 80 of 1,000 at the 988th. Use `i * (length - 1) / (n - 1)`, or reword.
- **N2.** `bench/lib/judge-copies.ts:41-71`: a separate clone of this repository is accepted as the folder, though D1921
  and README say "any checkout of it". Refuse any folder inside any git repository (the command's own advice), or reword.
- **N3.** The brief's Size is a reply "by part". The asides are left out; README says so, the hand-over does not. S4
  changes the asides, so it cannot be judged here: say it in the hand-over.
- **N4.** An imported or merged entry counts as present from its own moment, not the import's (`judge-copies.ts:187`).
  An import carries `_handoff_imported_at`: read it, and add the merge to "what it cannot take back". One of the
  journals holds 305 such entries; whether any moved a page I did not measure.
- **N5.** On the generated arm the orientation slice falls from 53% to 42% at recency 0.1 (six queries). README's table
  has it; the hand-over's list of costs does not.

## The ladder, rung by rung

**Boundary inventory.** (1) The journal's file: real ones, read only. (2) The recorded calls: the client's own captures in
the real journals; in the tests hand-written payloads through the hooks' own composer. (3) The query tool, whose page the
judge says it reproduces. (4) The developer's folder. (5) The reader of the output: S5's builder and the owner. The
"never" claims (no word, no id, no write) are enumerated by the test over a generated journal.

| rung | catch run, against what | result |
|---|---|---|
| far side, the served page | the real server over stdio in a throw-away home, three real journals, scope "all", 480 searches (recorded ones as asked, and set searches) | 480 of 480 the same page; recorded replies' characters equal to the byte |
| far side, the census of calls | every captured search in five journals against what was drawn | 607 calls: 586 drawn, 21 whose reply does not read whole, all counted; none lost silently |
| replay of the result | the hand-over's command and the migration mode | the migration table exact; the rules table repeats but for R (F1) |
| population against sample | R whole | F1 |
| kept copies | hash against manifest after every run | five of five intact, nothing beside them, nothing left in the temporary folder by the judge |
| mutation | 6 of the builder's rows by hand: 6 RED, each in the test named for it; 13 of my own | 3 RED, 10 GREEN (F5) |
| what it prints | the output of every run read by eye | counts only |
| not run | lane and subagent scope over stdio on a real journal (the builder's test holds the lane's on the generated one), Windows, macOS, the whole suite, the whole mutation table | |

Bindings, my count: hollow 0, half-lit 1 (Claude Code's shape alone, as the builder says), vacuous 0, narrowed 2 (the
caller left out of the tool comparison; R's "as of"), unlit 1 (Windows, macOS), absent 8 (the rest of F5), mirror 0.

## What was asked of a reviewer

- **The owner's decisions.** None taken. The loss within chance was put to the owner; F1 changes the answer needed.
- **Docket.** Five rows added, none edited. D1920 is `[V]`, cites the ruling and amends D1778, which itself amends D1763.
- **Scenarios.** None touched.
- **Fence and scope.** Searches run through the store's own eligibility; no text or id printed.
- **Private.** No store's name, path or person in the diff; release-scan clean.
- **Checks I ran green.** `page-judge` (26, in the archive copy given a `.git`), `start-reads` and `mature-arm` (19), the feature and
  mutation-table guards (21), typecheck, lint. The arm's slices equal README's at the served rule where I read them.
