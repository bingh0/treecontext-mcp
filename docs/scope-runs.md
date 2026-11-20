# Scope runs — the installation's run record

Statistics on how the scope skill works on this repository's projects,
kept outside the plugin directory so a plugin update cannot delete it
(scope skill SKILL.md, "Run statistics"). One dated entry per run; a
follow-up line when a scoped project reaches build.

## 2026-10-05 to 2026-10-07 — treecontext, the hackathon re-cut

- Skill: scope 5.0.0, local checkout; gherkin-node-test 0.11.0 and
  docketry 0.1.0, local checkouts.
- Project scoped: a feature set inside the existing treecontext repo for
  the `0.1.0-beta.1` public release of 2026-10-12, target user a junior
  four-person hackathon team on macOS using Claude Code with /clear.
- Structured questions: about 60, of which 14 were rejected or reframed
  by the visionary before an answer landed (the reframes became the
  decision points: re-orientation feedback, the stop-hook bookmark, the
  two checkpoint kinds, git-convention references, the lane principle).
- Reviewed corpus: 4 new feature files, 38 scenarios and 4 outlines,
  plus 5 scenarios added to 2 bound files; whole corpus after the run 17
  files, 220 scenarios, 5 outlines, zero strict findings.
- Needs ledger: 4 new rows (N23–N26); 2 of them arrived only through the
  Phase 3¼ sweep (N25 usability, N26 ops burden); 9 of 10 checklist
  categories selected at triage, 3 domain items accepted.
- Electives (Phase 5½): offered, declined ("make it so"); 0 ruled
  electives; the design doc carries 8 `chosen` constraints beside 23
  `ruled` tags for the re-cut plus the structural index.
- Assumptions surfaced by the boundary question: 0 at every boundary
  (1½, 3, 3¼, 3½, 5).
- Protocol critiques (Phase 5, second question): 0.
- Adversarial pass (3½): 7 substantive objections and 2 small, every one
  ended as a ruling; two reversed a ratified ruling by dated amendment
  (D122 → D191, D106 → D194) and one amended the chosen re-orientation
  shape (D159 → D187).
- One research run on request (rule 6): the hook survey of five clients,
  which reshaped D152 into D153.
- Gate mode: interactive (ruled before the audit).
- Post-draft pass: a cold Fable CINO review of the feature files, by
  ruling D202, run before the visionary's read: 25 findings in layer
  order (8 cino:spec, 4 cino:assertion, 4 cino:binding, 1 cino:code,
  2 cino:decision, 5 blind:surface, 1 blind:need, plus a
  one-behaviour sweep). 20 were drafting defects or gaps derivable from
  a ruling's own text and were fixed before the read; 5 went to the
  visionary as questions under the interactive gate, in order: the
  imported entries' lane (D206), the interval boundary (D207 amends
  D156), the installer copy versus the experimental flag (D208 amends
  D161), group membership in beta.2 (D209 defers D168), the handshake
  length (D210). Every question produced a ruling; two amended the
  interview's own rulings and one deferred a scenario.
- Visionary's corrections during their own read, with review-order
  positions: 0 corrections across the four new files (read in weight
  order) and the ledger; the ledger's new rows were accepted with the
  note that the final `0.1.0` release will update, remove or
  generalize them.
- Visionary's self-reported read depth: superficial by their own
  account ("the scenarios are dense so it's hard to fully understand
  them, or negative scenarios are hard to think of; they superficially
  look okay"). Attention data for this run: WEAK. The density of a
  38-scenario corpus with concrete values is itself a finding for the
  protocol: a reviewer-facing rendering (one line per scenario, the
  failing world named) may be the missing surface.
- Ratifications at review (2026-10-08): N25 (D211), N26 (D212), D144
  (D213), and the interview's record by chain (D214 ratifies D145
  through D213). The backport's own queue of 27 lint findings remains
  the owner's, untouched by this run.
- Protocol changes the run motivated: none proposed yet. Two
  observations for the skill: the visionary rejected option sets to
  reframe 14 times, so a "reframe" answer may deserve first-class
  handling; docketry's lint keys spread and amends findings by the chain
  root, so an outline must carry the root's tag as well as the
  amendment's.
- Host inventory findings: a whole-feature WIP ruling must not coexist
  with a definer in the runner's map (feature-guards); moving DESIGN.md
  beside the corpus lit 40 pre-existing uncited structural rulings,
  indexed in the design doc rather than left dark.

## 2026-10-29 to 2026-10-31 — treecontext, the beta.3 subagent cut

- Skill: scope 5.2.0 (gherkin-node-test 0.11.0, docketry 0.1.0). Two
  sessions: 2026-10-29 (Phase 0 to mid-Phase 2, N27–N32 and D279–D285,
  paused by the beta.2.1 hotfix) and 2026-10-31 (Phase 2 resumed through
  drafting, D288–D323). Vision in the visionary's own words: subagent
  support — legs through Claude Code's hooks, headless workers of any of
  three CLIs through a ticket door, runs a harness reads by key with no
  model in the loop, and a run anyone reconstructs with plain SQL.
- Rulings: D279–D323 (45 entries, 6 needs N27–N32); 14 amendments by
  dated entry; 1 fence-assumption (D283); 1 fence-declined (D306); 1
  boundary (D282); 2 structural (D293, D308); 1 ratifies (D321); 2 means
  (D322, D323).
- Structured questions, 2026-10-31 session: about 49 (one at a time;
  the one sanctioned batch was the Phase 3¼ triage). Rejected option sets
  ("wants to clarify") in Phase 3: 7, each resolved by a direct
  recommendation with reasons and a yes; after the fourth the visionary
  asked that every option set end with a "discuss first" option, adopted
  from D300 on and taken 3 times.
- Corrections to the interviewer's record: 1 misread (a Claude Code
  internal-summary row taken for the visionary's confirmation of the
  workers path, caught by the journal's writer stamp before recording);
  1 rule-6 self-refutation (D308 and D313 claimed the retention valve
  carries first-moment rows; a read of the valve showed it evicts
  capture rows only, returned as objection 7 and ruled D319); 2 reframes
  by the visionary that became the decision point (the unknown-parent
  question from permission to traceability, D293; the big-checkpoint
  question from cut-or-cap to references-plus-cap, D299).
- Reviewed corpus, after the post-draft pass: 3 new feature files
  (journal-legs 29 scenarios and 1 outline; journal-workers 26 scenarios
  and 6 outlines; journal-runs 19 scenarios), plus 6 scenarios and 2
  outlines added to 3 bound files (journal-install, journal-reorientation,
  journal-storage); whole corpus after the run 20 files, 343 scenarios,
  14 outlines, zero strict findings.
- Needs ledger: 6 new rows (N27–N32), all from Phase 1; N26 widened by
  D308 from the sprint's day to the installed life. Checklist sweep: 7
  of 10 categories selected at triage (Performance declined, D306;
  Security confirmed by D293), 0 new needs from the sweep, 2 rulings
  from it (D307, D308). The domain question (interviewer's priors)
  produced 4 items, all accepted (D309–D312).
- Electives (Phase 5½): taken; 2 ruled (D322 dependencies at latest
  stable, D323 one store); 1 queued item left to the build bound by its
  behavior ruling (D320).
- Assumptions surfaced by the boundary question: 1 at Phase 1½ (D283),
  0 at 3, 3¼, 3½ and 5. Four "nothing" answers in one session count
  against the question.
- Protocol critiques (Phase 5, second question): 0 at the question; 2
  during the run: the "discuss first" option, adopted mid-run, and the
  gate's adversarial pre-resolution of its questions (D333).
- Adversarial pass (3½): 9 objections, 2 examined and dropped; 8 ended
  as amendments (D313–D320) and 1 as a reaffirmation (D321 ratifies
  D299). Two rested on platform facts verified through the hooks
  documentation before they were put (SubagentStart cannot block and
  carries no prompt).
- Host inventory: new feature files enter the suite through the
  whole-feature wip register with a dated reason, and added scenarios in
  bound files through scenario-scoped wip entries; bound scenarios
  touched: none (fence, Sanctioned changes). The runner's definer map
  carries no entry for an unbound file.
- Gate mode: interactive (D324, ruled before the audit).
- Post-draft pass: three Opus reviewers against the failure ladder, one
  per new feature file and one over the touched files, ledger, design
  doc and fence, gated by the interviewer (Fable) before the read, as the
  visionary's build-staffing rule asks. Findings in layer order: 25
  cino:spec, 13 cino:assertion, 10 cino:binding, 11 cino:decision, 20
  blind:surface, 6 blind:need, plus 17 on the ledger, design doc and
  fence. Drafting defects fixed before the read: the legs file and the
  workers file rewritten (every Then now reads the hook's context, the
  hook's output or the store, never a live reply; Givens carry the facts
  their Thens rely on; half-lit producers became outlines over door,
  spawner, reader and CLI pair), the runs file rewritten (plain SQL named
  in the When, the no-flag counter-case, the zero-checkpoint key, a
  second key and writer in the export), the ledger's N27 restored
  verbatim, the design doc's citations corrected, the fence's
  misfiled entries moved. Two rule-6 verifications during the pass
  against the hooks reference: SubagentStart carries no prompt (D320's
  premise), and a hook's injected context is capped at 10,000
  characters per string, which no ruling had seen. Contract-level
  findings held for the read as questions: 21.
- The interactive gate, 2026-10-31 to 2026-11-01: 8 questions put one
  at a time and ruled (D325 hooks-door cap, D326 inferred keys, D327
  brief lifetime, D328 cuts at the hooks door, D329 numbering and the
  two-in-effect first moment, D330 the pointer channel, D331 stamped
  supersession, D332 the state-not-history line); then the visionary's
  protocol critique, "these are a little bit too technical for me
  without more context. can i suggest an adversarial review of these,
  if they are clean, any of these that cannot be resolved, bring back
  to me?" (D333). The remaining 13 went through two Opus reviewers:
  7 resolved from the record and recorded as inferred entries awaiting
  ratification (D334 recovery after any end without a checkpoint and
  the unregistered stop, D335 the re-run is the same leg, D336 the
  lookup carries the leg's return, D337 the agent's door, D338 the
  settings line alone, D339 the valve's treatment of first moments, and
  two ledger ladderings, N28 and N31); 5 returned to the visionary in
  plain language and ruled (D340 ticket door default, D341 a blank key
  is damage, against the recommendation, D342 the garbled-ticket
  lookup, D343 the imported claim believed and flagged, D344 three
  sizes). Corpus after the gate: 20 files, 371 scenarios, 16 outlines,
  zero strict findings.
- Build staffing ruled by the visionary at the readback: triage, Sonnet
  and Opus builders by difficulty, Opus reviewers running the failure
  ladder, a Fable gate last.

## 2026-11-15 to 2026-11-18 — treecontext, the beta.5 workflow cut

- Skill: scope 5.6.0 (gherkin-node-test 0.12.0, docketry 0.2.0). Four
  sittings: 2026-11-15 (Phases 0 to 2), 2026-11-16 and 2026-11-17 (Phase
  2 and coverage forcing), 2026-11-18 (the rest of coverage forcing, the
  sweep, the adversarial pass, the fence, the readback, the electives,
  the probes, drafting, two review passes, the gate and the signature).
  Vision in the visionary's own words: a dynamic workflow of Claude Code
  journaled as one run in which every subagent keeps its own history and
  summary, findable after a `/clear`, the journal relying only on what
  the client documents.
- Rulings: D479–D663 (185 entries, 8 needs N33–N40, one of them a
  restatement). In the last sitting: 35 amendments, reversals and
  reaffirmations by dated entry; fence-deferred 8, fence-declined 5,
  fence-assumption 2; structural 5; means 2 (D605 reaffirming D322,
  D606); boundary 9; ratifies 19; one signs entry (D663, chain
  `1c98521ae607`).
- Questions: 29 structured (the Phase 3¼ triage counted once), 33 option
  sets or paths put in prose. From the checklist sweep's fifth category
  on, at the visionary's request, questions were put as numbered
  recommendations for his comment: five lists, of 10, 12, 15 (the
  fence), 5 and 31 (the gate) items.
- Needs ledger: 7 rows added (N33–N39, N39 carrying its restatement).
  Needs that arrived only through the Phase 3¼ sweep: 1 (N39). All ten
  checklist categories were selected at the triage; none went to the
  fence from it.
- Assumptions surfaced by the boundary question: 0 at every phase (four
  boundaries asked). One assumption was volunteered during the sweep
  (D555, that an agent which misses a search searches again).
- Electives (Phase 5½): taken, 2 ruled constraints, one a reaffirmation
  of a standing one, the other "no requirement beyond what is in use".
- Protocol critiques: 1, given mid-sweep rather than at the readback:
  "with these remaining questions, review and offer recommendations, i
  will comment. they are getting a bit too technical for me". The same
  critique as the beta.3 gate's (D333), a phase earlier. Three times
  before it the visionary answered an open question with "what do you
  think". Evidence that the settling test should widen from the gate to
  the sweep and the adversarial pass: of the roughly 60 items put as
  recommendations from the sweep on, none was rejected, and five drew a
  comment that changed the ruling.
- Probes before drafting, the visionary's word ("we need to thoroughly
  investigate and research before we build beta 5 feature files and
  code"): 15 headless runs on the smallest model and 3 at the terminal,
  on Claude Code 2.1.327. Each ruling that named two branches took the
  one the probes selected (D613, D614). Three findings no ruling had
  anticipated: the client's failure event names a refused subagent
  (D607), an ended subagent can be resumed under the same id (D608), and
  a stopped workflow delivers no result a hook sees (D610). The
  interviewer's first recommendations on two of the three were attacked
  by the interviewer at the visionary's prompt ("ok on 1-5 if you think
  they are solid and do not need adversarial pass") and amended before
  recording.
- Drafting: four Opus drafters, one feature file each, from a brief of
  ruling ids and a ratified style file; 299 scenarios at first, one
  clause to a scenario, consolidated at the interviewer's request to
  159; central strict lint after every pass. Reviewed corpus at the
  signature: 4 files, 187 scenarios before expansion, 57 outlines, zero
  strict findings in the feature lint; the host corpus is 24 files.
- Gate mode: interactive, chosen before any audit (D617).
- Post-draft pass, models: every drafter and reviewer Opus; the
  interviewer (Fable) judged. First pass, five reviewers on the failure
  ladder, about 77 findings: cino:spec 32 (two reviewers), cino:assertion
  and cino:binding 16, blind:surface, blind:need and the fence rule 13,
  cino:decision 16. About 45 were drafting defects, fixed before the
  read. Second pass, two reviewers on the final text after the fixes and
  the gate's additions: 20 defects and 1 question; four of the defects
  sat in text the first pass's fixes had written, one of them from the
  interviewer's own instruction ("names at least 1"). The second pass
  exists because the visionary asked what confidence the register gave:
  until then no independent reader had seen the final text.
- Gate questions by route: 31 put as one list with a recommendation
  each, after each was tried against the record; 5 of them settled from
  rulings in effect (D630–D634) and shown with their derivation; the
  rest were conflicts between rulings (6), gaps (8), wording (7),
  confirmations of the interviewer's own wording (4) and the older lint
  debt (1). All accepted with "ok, continue". Two reopening conditions
  the interviewer left off the list were put afterwards and ratified
  (D660, D661). Mid-interview questions that would have met the settling
  test: about 12 of the coverage-forcing paths, each answered "yes,
  continue".
- Provenance, said plainly: the interviewer read "i agree with summary
  and your recs on 8-10" as agreement with ten recommendations and
  tagged six rulings accordingly; the decisions reviewer flagged it,
  four were retagged as the interviewer's, and the visionary ratified
  them at the gate (D621–D624). The docket's distribution at the
  signature: V 235, I>V 767, I+V 23, I 153.
- The read: sampled. The visionary did not read the scenarios' text:
  "that's probably more than i can reasonably review". He read twenty
  decisions in plain language, sixteen chosen by the two second-pass
  reviewers and four by the interviewer as the least sure; corrections:
  0. Attention data: weak, by his own description of the read, and the
  correction positions carry no signal. The `signs` entry (D663) was
  written after the read and says what was read.
- Interviewer's errors caught in the run: a recommendation resting on a
  false premise (that "cut" named one state; a grep refuted it before
  recording); a ruling's claim that a recorded payload would fail when
  the client changed (corrected, D569); a day's entries dated a day
  ahead after a long gap in the session (corrected throughout).
- The docket's strict lint does not exit clean at the signature: 50
  findings in entries from before this interview, there since docketry
  0.2.0, deferred to a housekeeping pass by ruling (D658). No finding
  from this interview's entries remains.
- Protocol changes this run motivates, for the visionary to rule on:
  offer the recommend-and-comment mode at Phase 0 for a visionary who
  has asked for it before; make the second review of the final text a
  standing step whenever fixes follow the first; have drafters briefed
  on a scenario budget, since one clause to a scenario doubled the
  corpus; and name a sampled read as a legitimate signature with its
  own wording, since a full read of this corpus was never realistic.

### Build note, 2026-11-19 — billing and staffing during the beta.5 build

Rulings of the day that belong to the run and not to the contract, so
they are recorded here and not in the docket (the docket's entries of
the day are D664 to D691).

- Subscription first. The night's standing assumptions, put by the
  interviewer and accepted with the six authorizations ("okay, yes agree
  with all of the above"): subscription only; local commits per unit on
  the build branch, nothing pushed, no release, no install on the
  visionary's machines; any other question that needs him leaves its
  scenario unbound, written down. The headless probes are paid within
  that: approved in his words, "i approve headless, cheap probes."
  (D666), and further ones capped at about a dollar for the night,
  Haiku by default, Sonnet for one (D667, the interviewer's draft,
  accepted whole). The second probe round cost about nineteen cents.
- Free models in the build. Put as item 13 of the day's list: "I plan
  to keep Particle-1 as the only free shadow reviewer and move all three
  large free models to builder work." The visionary: "ok, over in sy
  repo i think they concluded particle-1 only as tightly scoped
  builder." Read as an "ok" with a qualification, not as agreement
  with the plan whole: the switchyard project's own experience favours
  Particle-1 as a tightly scoped builder, so its builder use is
  weighted; whether it also stays the one shadow reviewer was not
  asked again. The evidence behind the plan, three review rounds of
  one-shot free reviewers ruled by an Opus reviewer, is in the journal's
  instrumentation entries for units 0c and 1.
- Builder and reviewer staffing otherwise stands as ruled at the beta.1
  readback: Opus builders, Opus reviewers on the failure ladder, the
  Fable gate last, now run by the interviewer with contract questions
  held for the visionary's morning read (D691).

### Build note, 2026-11-19, second set — review depth for the remaining units

Put to the visionary by structured question on the morning of
2026-11-19, the second set of the day, item 2, with options in the
interviewer's wording; he chose: review sized to the unit, one Opus
review pass scaled to the unit, one confirmation after its fixes, and
the full Fable gate at the end (D691). No words of his own are recorded.
It belongs to the run and not to the contract, so it is recorded here
and not in the docket; the docket's entries of that set are D692 to
D715.
