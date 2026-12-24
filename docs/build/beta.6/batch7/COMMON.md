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
