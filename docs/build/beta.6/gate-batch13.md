# Gate: beta.6 build batch 13, unit s1-one-ranking-function

Read on 2026-12-26 by the main session on the strongest model, with no agent. Branch `b6/s1-one-ranking-function` at
4f297f27, from 76a3871. Built on the strongest model (a re-architecture of the search's core path), reviewed on Opus
MERGEABLE WITH NOTES, six of seven notes fixed by a third agent; the seventh is a cost on record.

| Unit | Verdict | In one line |
|---|---|---|
| s1-one-ranking-function | MERGE | Every number that shapes a page stands in one table (`SERVED_RULE`, and `LIBRARY_RULE` for a plain library call) and every search goes through one function. No page of any search changed. |

- **Read:** the builder's, reviewer's and fixer's results and the hand-over's "For the owner". **Not read:** the source
  (848 lines added, 364 taken out, in 11 files). I rely on the review, whose first job was to break "no page changed"
  with its own generator and its own copies of real stores.
- **The claim, held three ways:** the builder's differential test over a generated journal (1,438 records, in every
  suite); the builder's two builds over ten copies of real stores (3,200 replies, 0 different, again on the fixed
  head); the reviewer's own (15,900 replies, 3,200 of them on seven real copies, and 7,807 telemetry lines, 0
  different). The check can fail: recency at 0.1 changed 92 of 282 replies on one store.
- **Merged** in the trial worktree with no conflict (head 47363792). Typecheck and lint clean; the docket lint 220 (216
  and the four `[I]` rows). **The whole suite: 353 files passed and 1 skipped, 6184 tests passed and 6 skipped, 0
  failed.** The skipped file is `tests/search-page-fixtures.test.ts`: it builds the stores of the five recorded sessions
  for the two-build script and runs only when asked (some minutes of hook processes); what those recordings assert of a
  reply is held by three files that run in every suite.
- **Cost:** the score on the widest match went from 32.3 to 40.2 ms on the largest copy; whole searches from 1% faster
  to 5% slower.
- **An incident:** the builder unpacked the base into a folder of the session's shared scratch folder that held another
  agent's clone, and restored that clone's tracked files from its head. The clone was a finished agent's.
- **Not run by anyone:** Windows, macOS, the whole mutation table.

## For the owner

1. **The seat's "newest" reads the stored date,** so a live pointer dated past every calendar holds the last place of
   every orientation page for ever (only a library caller can write one today). Kept, since changing it changes a page.
   It goes to the design "an imported entry's place in time", in the one reading of how new an entry is.
2. **`namespace_weights` undoes the seat, the chapter's placement and a listing by time.** Today's behaviour, kept; no
   recorded search of ten stores gives it. *The builder recommends* saying it in the parameter's words. *The gate's
   view:* a fault, small; to be ruled with the reply's names (S4).
3. **A call that weighs an agent's prose weighs the reports with it** (D1916): S5 adds `summary` to `role_weights`.
4. **Three new options of the library** (`rule`, `listing`, `namespaceWeights`; D1919): public and additive; the judge
   needs the first.

**The docket.** `[V]` on the ruling of 2026-12-26: D1915. `[I]`: D1916 to D1919.

# Gate: beta.6 build batch 13, units s2-the-judge and s4-the-reply-names

Read on 2026-12-26 by the main session on the strongest model, with no agent. Branches `b6/s2-the-judge` at 7d07b78f
and `b6/s4-the-reply-names` at d57c30c6, both from de88f8ec. Each built on Opus, reviewed on Opus by a second agent, and
fixed by a third (workflow `wf_c77a3d0b-418`). S2's review was FIX FIRST: the judge was sound and the result its
hand-over gave the owner was wrong, because a sample of 80 decided a set's outcome and the output never said so. S4's
was MERGEABLE WITH NOTES.

| Unit | Verdict | In one line |
|---|---|---|
| s2-the-judge | MERGE | A change to what a search's page holds is now judged by one tool on kept copies of real journals, through the search's own code. Nothing under `src/` changed. Its first finding is against a number the owner ruled: see "For the owner", 1 |
| s4-the-reply-names | MERGE | Beside its hits a search's reply names where else to look and counts nothing: at most three helpers' lanes whose best entry holds more of the words than every hit, then the best entry for a rare word no hit holds. No page of any search changed |

- **Read:** the three results of each unit, both hand-overs' "For the owner" and "After the review", S4's
  `src/search-names.ts` whole, and every changed line of the two feature files. **Not read:** the rest of the source
  (1,838 lines added and 511 taken out in 21 files of `src/` and `bench/`). I rely on the reviews: S2's reproduced 480 of
  480 pages against the real server over stdio on three real journals; S4's ran its own census of 123 searches on five
  real copies (0 lanes wrongly named, no word count wrong) and followed each reply over stdio as an agent would.
- **Merged** in the trial worktree. Three conflicts, each two units appending at one place (`features/DOCKET.md` once,
  `features/DESIGN.md` twice): both sides kept, S2's rows first (D1920 to D1924, then D1925 to D1929). Head 670ed8be.
  Typecheck and lint clean. **The whole suite: 356 files passed and 1 skipped (it runs only when asked), 6238 tests
  passed and 6 skipped, 0 failed**, in 758 s. The run manifest gained the four new scenarios, all passed.
- **Mutants, by the units' own runs:** S2's 42 rows and S4's 70 rows touching the changed files, all RED. S2's reviewer
  found 10 of its own 13 mutations green; the fix round added a test and a row for each of the nine rules.
- **Not run by anyone:** Windows, macOS, the whole mutation table, lane and subagent scope over stdio on real journals.
- **S5 does not start** until the owner has answered item 1.

## For the owner

1. **Recency 0.1 has a cost that was not known when it was ruled.** Entries that a note links to (the decision a note
   says it follows) leave the page more than chance allows: 21 left and 3 came, of 944 (p 0.0003). The cause is recency
   0.1 alone. *Every other set gains:* 572 searches gain their entry and 5 lose it, and no entry an agent went on to
   use left a page.
   - **A.** Keep 0.1. *Weakness:* the loss stands, and links are how work is traced back.
   - **B.** Recency 0.2. That set is then within chance (5 left, 2 came). *Weakness:* half the gain in developer's turns
     goes (52 come on, not 103), and 43 of the 310 reports.
   - 0.15 is no middle way: still flagged (17 left, 2 came).
   - *The builder recommends* A: a linked entry is reached by its id without a search. *The gate's view:* the
     recommendation has not been attacked by a second agent, and the builder's own case against it is fair (the other
     sets search an entry by its own words, which favours less recency by construction). To be attacked before it is
     put to him as a recommendation.
2. **What the merged migrations 055 and 056 took off pages.** Four entries an agent had used, of 228, on three journals
   of five; on one journal the reports lose (18 left, 5 came) though the five together gain (135 left, 175 came). The
   first hand-over said "one entry on one store"; the review corrected it. *The builder recommends* no change.
3. **Where kept copies of journals live.** None is kept now. The judge refuses any folder inside a git repository
   (wider than D1921's first words). A folder outside every repository is his to name, before S5.
4. **Five scenario sentences changed, by the ruling "the reply names, never counts"** (D552, D590, D646, D1905, D1912).
   In three the Then follows the ruling directly. **In D590 and D646 one word was added to the recorded search**
   ("stdout", "string") and to the Given, because the recording's developer typed the phrase, so the page holds it
   whole and no lane qualifies. With the recorded words alone the reply now names nothing, which a test on a third
   recording holds. The binding is narrowed and says so. Feature-file changes are his review.
5. **An orientation word in a topical search counts for nothing** (D1926): searching "migration step", a lane holding
   both words is not named if a hit holds "migration". Seen in 1 of 41.
6. **A search with scope "all" is told of no word its hits lack** (left as D834 has it).
7. **`trails` changes shape:** a script that read its counts breaks. The changelog names each key that is gone.
8. **A loss within chance is called "holds" and shown as a leaning.** The first hand-over's reader stopped at "holds"
   and missed a loss. Every entry is now read unless a sample is asked for, and a sample is said.

**The docket.** `[V]` on the rulings of 2026-12-26: D1920 (amends D1778), D1925 (amends D834). `[I]`: D1921 to D1924,
D1926 to D1929 (D1928 amends D1913). D1930 to D1932 are free.
