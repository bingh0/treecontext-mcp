# beta.6 build batch 10: fixes for what the audit confirmed, where no ruling is needed

Read `docs/build/beta.6/batch8/COMMON.md` first, and through it the common files of batches 7, 6, 5 and 2. All hold
for this batch, with these changes.

- The units answer an audit of beta.6 as merged at 08f8077 (`docs/build/beta.6/batch8/audit.md`). Each finding was
  read by a second reader who tried to refute it; the reports with their reproductions and tried fixes are in the
  audit folder your prompt names, `<n>-<subject>-verified.md`. They are outside the repository, reference, read-only.
  Where the first report and the verified one differ, the verified one holds. Run a finding's reproduction before you
  fix it, and again after.
- Almost everything here is older than beta.6: the released `0.1.0-beta.5` has it too. The changelog says plainly what
  was wrong and since when, never that this release broke it.
- Nothing here may need the owner's ruling. The findings that do are NOT in the briefs and are not to be built: whether
  `cbm-` hooks are treecontext's (D1544, D1601), which journal owns an event sent from another directory, whether a
  `treecontext_clear` destroys what is staged, whether a subagent's message without its frame is Claude Code's envelope
  (D1754), and whether a `bridge:` address is another session's (D1767). If a fix turns out to change a row marked
  `[V]`, stop at that fix, leave it out, and write the question under "For the owner" with an example, the case against
  and a recommendation.
- Docket rows of this batch are `[I]`, from your brief's range only, each citing the audit's finding. Migrations: none.
- Units u22 is merged. u23 (the `Interrupt` event), u24 (columns, migration 056), u25 (the packet's chapter) and u26 (the
  trail preview) are built and wait for their gate on branches of their own. Keep out of the functions they change; your
  brief names the overlaps.
- One commit for each fix, so that one can be dropped alone.
- Several projects test on this machine at once and it is near its limit. Keep each command short: run a shard's
  scenarios by name (`-t "<Feature title> :: <Scenario title>"`), not the whole shard, and run at most two short commands
  side by side. A failure that looks like timing or a locked store is run again alone before it is believed, and said
  in the hand-over.
- Files that are committed hold no home path, host name, account name or private project name.
