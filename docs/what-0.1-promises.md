# What 0.1 promises

The owner's statement of 2026-12-27 (docket D1930), given at the reassessment of the beta.6 build. It replaces the closed
list of the 0.1 release charter of 2026-08-12 ([release-charter-0.1.md](release-charter-0.1.md), historical), which
never named most of what exists today. The feature files in `features/` say what each promise means in detail; this
page says which promises 0.1 makes.

## The bare minimum, in the owner's words

Asked "when a stranger installs 0.1, what should they be able to rely on?":

> they should rely on correct installation into claude code, seamless stores per project, automatic journaling of the
> sessions, seamless checkpointing and recall on cold starts, clears, and restarts, and ability for the agent to search
> the store for information. this extends to subagents including headless cli calls.

> once last thing, treecontext, once installed properly, should essentially be maintenance free

As seven promises (the numbering is this page's, the words are his):

| # | Promise | Where it is specified |
| --- | --- | --- |
| 1 | Correct installation into Claude Code | `journal-install`, `journal-clients` |
| 2 | Seamless stores per project | `features/design/store-bindings`, [project-identity.md](project-identity.md) |
| 3 | Automatic journaling of the sessions | `journal-capture`, `journal-session-echo` |
| 4 | Seamless checkpointing and recall on cold starts, clears and restarts | `journal-reorientation`, `journal-recall`, `journal-agent-surface` |
| 5 | The agent can search the store for information | `journal-recall`, `journal-search-modes` |
| 6 | All of it extends to subagents, headless CLI calls included | `journal-orchestration`, `journal-legs`, `journal-workers`, `journal-runs`, the four `journal-workflow*` features |
| 7 | Once installed properly, essentially maintenance free | need N26; doctor's scenarios in `journal-install` |

## Also promised

Asked about the surfaces the statement did not name: "all of those are promises too, what i stated was the bare bones
minimum."

| Surface | Where it is specified |
| --- | --- |
| The handoff file between teammates | `journal-handoff` |
| Namespaces and merges | `journal-namespaces`, `journal-session-namespace`, `features/design/stores-merge` |
| Session forks | `journal-forks` |
| A harness's runs, keys and checkpoints | `journal-runs`, `journal-legs`, `journal-workers` |
| The library as a public API | `journal-library` |
| The sidecar panes | `journal-sidecar` |
| Media references | `journal-media` |
| Policy tiers (`--policy full`, `contributor`, `read_only`) | `journal-policy` ("policy tiers are needed") |
| Windows and macOS, beside Linux | the three-system matrix |

## Best effort, not required

Codex CLI and Antigravity CLI **as the main client**: "best effort, but not required". As headless workers started from a
session they are inside promise 6.

## What this page does not say

What is frozen at 0.1 (the store's format, the handoff file's, the tools' names and replies, the library's exported
names), what must have happened in the field before the release, and what may be known and unfixed on the day. Those
are still the owner's to state.
