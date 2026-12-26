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
