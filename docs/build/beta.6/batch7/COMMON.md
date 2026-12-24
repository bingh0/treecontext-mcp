# beta.6 build batch 7: what holds beside the earlier rules

Read `docs/build/beta.6/batch6/COMMON.md` first, and through it `batch5/COMMON.md` and `batch2/COMMON.md`. All
hold for this batch, with these changes.

- Two units are built at the same time: u22-windows-identity and u23-interrupt. Each brief names what the other
  changes.
- No unit of this batch takes a migration. If you find you need one, stop, and say so in the hand-over.
- Each unit was designed and then attacked by a second reader before it was briefed. Both files are in the notes
  folder your prompt names. The attack's findings are part of the brief: where the design and the attack
  disagree, the attack's fix is what is built, unless you can show by running it that the attack is wrong, and
  then you say so with the run.
- The owner ruled on 2026-12-24, in chat, on the coordinator's recommendation after the case against each was
  put to him ("i agree with the recs"). A row for a behaviour your brief names as ruled is `[V]` citing that;
  anything you add beyond it is `[I]`.
- The outside tester is never named in a committed file: "the tester".
- The docket lint is ALWAYS run with the corpus: `npx docketry lint features/DOCKET.md --corpus features`. Say the
  count before and after in the hand-over. Batch 6 let two findings through because a builder and a reviewer ran
  it without.
- `tests/mutation-table-guard.test.ts` fails on a mutant row whose `find` text is no longer in its source file.
  Run it after your last change: a row of another unit that your change made stale is yours to re-aim.
- The schema head is 55 (unit u20's migration). The next free number is 056.
- Batch 6 is merged into the base. Unit u21 changed the fence entries on the Windows session identity (D598,
  D1799) and on the server's notice at exit (the Declined entry; D1798), and rows D1797 to D1803 are new: read them
  as they stand before you change what they say. D1799's fence sentence ("reopens when that design is put to the
  owner and accepted") was met by the owner's ruling of 2026-12-24.
- Docket numbers D1804 to D1809 are the coordinator's. D1804 to D1806 ratify D1777, D1781 and D1786.
