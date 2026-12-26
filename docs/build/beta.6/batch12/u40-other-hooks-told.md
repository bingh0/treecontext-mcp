# Unit u40-other-hooks-told: a developer is told when another tool's hook changes what treecontext's tools answer

Branch `b6/u40-other-hooks-told`. Docket range D1895 to D1904.
Rules: `docs/build/beta.6/batch12/COMMON.md` and the files it names. Design and its attack: `design-other-hooks.md` and
`design-other-hooks-attack.md` in the notes folder your prompt names (outside the repository, reference, read-only).
Where they disagree the attack holds. The ruling this builds is the second sentence of D1877's ruling ("if they
interfere with treecontext, user should be notified with a pathway to choose one or the other"); its first sentence is
built (u35). Ruled 2026-12-26: option C with the changes below.

## Step 1, before anything is built: run the real plugin

The one real case known is a public plugin, context-mode (v2.2.24 was read, never run), which replaces a tool result
over 4,096 bytes with a short pointer, other MCP servers' included. Install it as its own instructions say, in a
throw-away home, beside this build of treecontext, and drive calls of `treecontext_status` and `treecontext_query` whose
answers exceed 4,096 bytes through a real Claude Code in that home if a signed-in one can be had without the real home,
else through the client's hook protocol with the plugin's own hook scripts run as its settings name them. Record what
treecontext's PostToolUse event and the PostToolBatch event each hold.

- If it does NOT cut treecontext's answers: build nothing. Write a short README section that says what was run and what
  a developer who meets such a hook can do, write the hand-over, and stop.
- If it does: keep the recording as a fixture (scrubbed: no home path, no account) and build the rest. A recording from
  a real client is "as Claude Code sends it"; one made through the protocol by hand is a model and is named so.

## What is built (option C)

- **Judged from what Claude Code reports, never from a hook's name.** The answer treecontext's own PostToolUse event
  held against what the PostToolBatch event says the model was given. An answer counts as replaced only where the
  batch's text lacks the first 200 characters of treecontext's answer (the attack's fix: Claude Code itself files an
  answer over 50,000 characters away after our event, and the first rule raised a false alarm on that in 2 of 4 calls).
  A call another hook refused is seen by the refusal the client reports. A rewritten input is out of scope: say so.
- **A doctor row, "Other hooks".** What was seen, when last, which of treecontext's tools, and three choices with their
  exact steps, "keep both" first (with what keeping both costs: the extra calls), then the two ways to choose one. It
  says that the developer chooses and that an agent reading doctor changes nothing. Where the hook is in managed
  settings the developer cannot edit, it says that. After a fix it says "if you have changed the hook since then,
  nothing more is needed" while the sighting is within its window.
- **One line, once per machine**, at a session start, through the channel the developer sees (`systemMessage`): that
  another hook changes treecontext's answers, and `treecontext doctor`. Once per machine, not per project. A headless
  start (`CLAUDE_CODE_ENTRYPOINT` `sdk-cli`) says nothing and does not count as told.
- **treecontext never edits, moves or disables another tool's hook** (D1877), and install and uninstall say nothing of it.
- Claude Code only. Codex CLI and Antigravity CLI: not built, and the changelog's "Not in this build yet" says so.
- Where the sightings are kept: the design names it. It is not a journal row and takes no migration; if it cannot be
  done without one, stop and say so.

## Proof

- The fixture of step 1 through the installed hooks: the row and the line appear. The 118 recorded treecontext calls
  and a recorded answer over 50,000 characters: neither appears. The line is said once across two projects of one
  machine, and a headless start before an open one does not use it up. Red without each rule.
- Scenarios in the install or doctor feature as the design places them; rows in `tests/packet-printed-fields.test.ts`
  for anything printed that another tool's file can set (D1860); mutant rows.
- Typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard, the test files that name
  what you change.

Hand-over: `docs/build/beta.6/u40-other-hooks-told.md`.
