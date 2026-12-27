/**
 * The release's own papers held against the build and against each other
 * (the second gate's reader D-words, rows D-words-1 to D-words-6, and the
 * rows of A-caller, B-sessions and C-install-handoff that are words only).
 * Static: reads files, runs no hook and opens no store. Started from the
 * gate's probe zz-probe-D-words-docs.test.ts, whose four cases are kept
 * (case 4 as the owner's narrowing of 2026-11-29 left the register, D1580).
 */
import { describe, it, expect } from 'vitest'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeHooksBlock } from '../src/server/installer.js'
import { CLAUDE_HOOK_SCRIPTS } from '../src/server/hook-command-owner.js'
import { WHOLE_FEATURE_WIP } from './journal/wip-register.js'
import { isClientEnvelope } from '../src/prompt-kind.js'
import { PEER_MESSAGES_HEADING, PROMPT_ORIGIN_LINES } from '../src/door-tools.js'
import { ECHO_OUTPUT_STAND_IN, IMPORT_INPUT_STAND_IN } from '../src/persistence/echo-index.js'
import { maxSupportedVersion, migrations } from '../src/persistence/migrations/index.js'
import { readTaskNotificationOf } from '../src/workflow-runs.js'
import { gateReport, readmeVersionProblems, rulingLines } from '../scripts/release-gate.js'

const ROOT = join(import.meta.dirname, '..')
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8')
const beta5 = (): string => {
  const c = read('CHANGELOG.md')
  const from = c.indexOf('## 0.1.0-beta.5')
  return c.slice(from, c.indexOf('\n## 0.1.0-beta.4'))
}
const notYet = (): string => {
  const s = beta5()
  return s.slice(s.indexOf('### Not in this build yet'))
}
/** One bullet of a CHANGELOG section, by the start of its bold title. */
const entry = (section: string, title: string): string => {
  const at = section.indexOf(`- **${title}`)
  expect(at, `no entry "${title}"`).toBeGreaterThanOrEqual(0)
  const end = section.indexOf('\n- **', at + 1)
  return section.slice(at, end < 0 ? undefined : end)
}
/** A section of a Markdown file, from its heading to the next of its level. */
const mdSection = (text: string, heading: string): string => {
  const at = text.indexOf(`\n## ${heading}\n`)
  expect(at, `no section "${heading}"`).toBeGreaterThanOrEqual(0)
  const end = text.indexOf('\n## ', at + 1)
  return text.slice(at, end < 0 ? undefined : end)
}
const oneLine = (s: string): string => s.replace(/\s+/g, ' ')

const next = (): string => {
  const c = read('CHANGELOG.md')
  return c.slice(c.indexOf('\n## ') + 1, c.indexOf('\n## 0.1.0-beta.5'))
}

describe('the pages say what beta.6 does (u38-docs, the audit of 2026-12-24)', () => {
  it('the README has the upgrade to beta.6: the schema it moves to, the copy it leaves', () => {
    const readme = oneLine(read('README.md'))
    const at = readme.indexOf('**Upgrading to `0.1.0-beta.6`.**')
    expect(at).toBeGreaterThan(0)
    const upgrade = readme.slice(at, readme.indexOf('**Upgrading to `0.1.0-beta.5`.**'))
    // 54 is beta.5's schema: what a released store is at. 56 is beta.6's: until beta.6 is out it is the
    // newest the code has, so a migration added before then is told here; a later release's is not.
    const version = (JSON.parse(read('package.json')) as { version: string }).version
    // At the bump to 0.1.0-beta.6 this read only beta.5 and so checked nothing (the mutant of the migrations' list survived).
    if (version === '0.1.0-beta.5' || version === '0.1.0-beta.6') expect(maxSupportedVersion).toBe(56)
    expect(upgrade).toContain('moves from 54 to 56 the first time')
    expect(upgrade).toContain('copy `treecontext.db.pre-migration-v54.bak` beside it')
    for (const v of migrations.map((m) => m.version).filter((n) => n > 54 && n <= 56)) expect(upgrade).toContain(`Migration 0${v}`)
    // Going back (D1931, the owner's model): always to the moment of the upgrade, by the copy; what came after is not
    // promised. The four facts that prevent harm are each said, and the way back moves whole folders: no step puts one
    // store's file beside another's (copying the copy over a store with a killed server's log damaged it, run twice).
    const back = upgrade.slice(upgrade.indexOf('**Going back.**'), upgrade.indexOf('- Install adds one hook for Claude Code'))
    expect(back).toContain('so you can always go back to that moment. What you wrote after it is not in the copy, and going back with it is not promised.')
    expect(back).toContain('the install command its `doctor` then prints names the wrong package, so do not run that command')
    expect(back).toContain('**If you do nothing, the journal is safe.** Run `npm install -g treecontext-mcp@beta` and beta.6 opens it again')
    expect(back).toContain('**`treecontext stores sweep` deletes the copy.** Doctor suggests it after an upgrade. Alone it only lists what it would delete; with `--yes` it deletes the copies of every project at once and does not ask again. Run that only once you will not go back.')
    expect(back).toContain('**Never copy a file over one in a store\'s folder.**')
    const steps = ['run `npm install -g treecontext-mcp@0.1.0-beta.5`', 'that holds `treecontext.db.pre-migration-v54.bak`: move the whole folder out of `stores/` and keep it',
      'make a new folder of the same name', 'copy only the `.bak` file into it, under the name `treecontext.db`', 'What you wrote under beta.6 stays in the folder you moved out.',
      'install beta.6, move the new folder out and put the kept one back'].map((s) => back.indexOf(s))
    expect(steps).not.toContain(-1)
    expect(steps).toEqual([...steps].sort((a, b) => a - b))
    // No step handles a store's own files by hand any more.
    expect(back).not.toMatch(/move `treecontext\.db`|copy the `\.bak` file to the name|treecontext\.db-shm/)
    // A project first used under beta.6 has no copy to go back to.
    // Two kinds of folder hold no -v54 copy (the smoke test of the release: a reader moved out a journal beta.5 could open).
    expect(back).toContain('If beta.6 never opened that project, leave the folder alone: beta.5 opens the journal as it is.')
    expect(back).toContain('the `-v5.bak` in the folder is empty. Move that whole folder out and keep it, and beta.5 starts an empty journal')
  })

  it('an edit made before the upgrade is kept as a copy, and the pages say so with the folder install uses (D1890)', () => {
    // What install does is tests/server/install-kept-copy.test.ts; here, that no page still says the edit is lost.
    const upgrade = oneLine(read('README.md'))
    const says = upgrade.slice(upgrade.indexOf('- If you edited the reference skill or a hook script'), upgrade.indexOf('**Upgrading to `0.1.0-beta.5`.**'))
    expect(says).toContain('your edit is replaced and a copy of it is kept under `~/.treecontext/replaced/`, in a folder named by the UTC moment')
    expect(says).toContain('it keeps a copy of every such file it replaces, edited or not')
    expect(entry(next(), 'The first install over an older release keeps a copy')).toContain('edited or not, under `~/.treecontext/replaced/`, in a folder named by the UTC moment')
    // Back to an older release and forward again: its text is not what the record says install wrote (run, u39's review).
    expect(says).toContain('If you go back to beta.5 and then upgrade again, it does so once more, and its line then calls each file edited.')
    expect(entry(next(), 'The first install over an older release keeps a copy')).toContain('copies only what you edited, unless you went back to an older release between the two: install then copies each file whose text it changes once more')
    for (const page of [upgrade, next()]) expect(page).not.toMatch(/replaces your edit without a copy|without keeping a copy: copy it first|copy it before this install/)
    expect(oneLine(read('docs/security.md'))).toContain('from the first install over `0.1.0-beta.5` or earlier, a copy of each such file it replaced, edited or not')
  })

  it('the README\'s two edges of a task notification are the ones the prompt hook\'s reader has', () => {
    const readme = oneLine(read('README.md'))
    expect(readme).toContain('so what you type after it stays your turn, whatever tags it holds. Two edges remain')
    expect(readme).toContain('a report that quotes that closing tag alone on a line')
    expect(readme).toContain('and a closing tag followed by a space or a carriage return, read as yours')
    const recorded = read('tests/fixtures/claude-code-hooks/2.1.332/headless-remark-reply.ndjson').split('\n').filter(Boolean)
      .map((l) => JSON.parse(l) as { prompt?: string; payload?: { prompt?: string } }).map((l) => (l.payload ?? l).prompt)
      .find((p) => p?.startsWith('<task-notification>'))!
    const tag = '</task-notification>'
    const report = (text: string): string => recorded.replace(/<result>[\s\S]*<\/result>/, () => `<result>${text}</result>`)
    const client = (p: string): boolean => isClientEnvelope(p, readTaskNotificationOf)
    expect([recorded, report(`the tag ${tag} ends it`)].map(client)).toEqual([true, true])
    expect([`${recorded}\nwhat now? ${tag}`, `${recorded}\nwhat is this:\n${tag}`].map(client), 'typed after it').toEqual([false, false])
    expect([report(`x\n${tag}\ny`), `${recorded} `, `${recorded}\r\n`].map(client), 'the edges').toEqual([false, false, false])
  })

  it('the README quotes the build\'s own words on another session\'s message and on a held record', () => {
    const readme = oneLine(read('README.md'))
    expect(readme).toContain(`a hit says "${PROMPT_ORIGIN_LINES.peer}"`)
    expect(readme).toContain(`under "${PEER_MESSAGES_HEADING}"`)
    const held = readme.slice(readme.indexOf('**The journal\'s record of treecontext\'s own calls**'))
    for (const line of [ECHO_OUTPUT_STAND_IN, IMPORT_INPUT_STAND_IN]) expect(line.startsWith('(not shown:')).toBe(true)
    expect(held.slice(0, 400)).toContain('a line beginning "(not shown:"')
  })

  it('the newest release says itself what is not built, with nothing this build has built or a recording shows', () => {
    const s = next()
    const list = s.slice(s.indexOf('### Not in this build yet'))
    expect(s).toContain('### Not in this build yet')
    expect(list, 'D1765 built it').not.toMatch(/when it is a briefed leg/)
    expect(list, 'D1798').not.toContain('open for beta.6')
    expect(oneLine(list)).toContain('is not built (D1798)')
    // Recorded, and replayed by scenarios of journal-workflow-continuity.
    for (const f of ['logout-with-workflow', 'compact-during-workflow']) expect(existsSync(join(ROOT, `tests/fixtures/claude-code-hooks/2.1.332/${f}.ndjson`))).toBe(true)
    expect(oneLine(list)).toContain('a logout and a `/compact` are checked against recordings of Claude Code')
    const readme = oneLine(read('README.md'))
    expect(readme).not.toContain('a session end for `logout`')
    expect(readme).toContain('under "Not in this build yet" of this release')
  })

  it('the newest release\'s entries stand one blank line apart, each once', () => {
    const lines = next().trimEnd().split('\n')
    lines.forEach((l, i) => { if (i > 0) expect(l === '', `line ${i}: ${l.slice(0, 60)}`).toBe(lines[i - 1] !== '') })
    const titles = lines.filter((l) => l.startsWith('- **')).map((l) => l.slice(4, l.indexOf('**', 4)))
    expect(new Set(titles).size).toBe(titles.length)
  })
})

describe('the release notes say what the build does (gate 2, D-words)', () => {
  it('1. the CHANGELOG does not say only searches use the call record while the insert uses it (D-words-1, A2-2)', () => {
    const server = read('src/server/server.ts')
    const insert = server.slice(server.indexOf("'treecontext_insert',"))
    expect(insert.slice(0, 20000)).toMatch(/takeCall\(/)
    expect(beta5()).toContain('`treecontext_insert` now reads the same record of who makes the call that a search reads')
    expect(beta5(), 'the D1240 entry still says the opposite').not.toContain('only searches use the file in this build')
  })

  it('2. the CHANGELOG does not call all seventeen migrations additive while naming six that change rows (D-words-6, 1)', () => {
    const s = beta5()
    expect(s).toContain('one of six migrations of this build that change rows already in a store')
    expect(s, 'the Upgrading entry').not.toMatch(/by migrations 038 to 05\d, all additive/)
    expect(entry(s, 'Upgrading: restart every open Claude Code session')).toContain('044, 045, 048, 049, 050 and 054 also change rows already in a store')
  })

  it('3. docs/hooks/claude-code.md counts the hook events and wrappers install writes (D-words-6, 3)', () => {
    const n = Object.keys(claudeHooksBlock()).length
    // D1640: PostCompact and its script tc-post-compact; D1816: Interrupt and tc-interrupt.
    expect(n).toBe(14)
    const wrappers = CLAUDE_HOOK_SCRIPTS.filter((s) => s !== 'agy').length
    expect(wrappers).toBe(13)
    const doc = oneLine(read('docs/hooks/claude-code.md'))
    expect(doc, `install writes ${n}`).not.toMatch(/(?:Twelve|Thirteen) hook events are installed/)
    expect(doc).not.toMatch(/registers all (?:twelve|thirteen) events/)
    expect(doc).toContain('Fourteen hook events are installed')
    expect(doc).toContain('registers all fourteen events')
    expect(doc).toContain('Thirteen wrapper scripts back them, and `tc-agy` beside them for Antigravity CLI (`CLAUDE_HOOK_SCRIPTS`): twelve dispatchers plus the static')
  })

  it('4. no ruling is left in the release gate\'s register and no example is unbound (D-words-2, D1580)', () => {
    const unbound = read('run-manifest.ndjson').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l) as { file?: string; title?: string; status?: string }).filter((r) => r.status === 'unbound')
    expect(unbound).toEqual([])
    expect(WHOLE_FEATURE_WIP).toEqual([])
    const feature = read('features/journal-workflow-continuity.feature')
    expect(feature, 'the struck row (D1580)').not.toMatch(/\|\s*is noticed gone\s*\|/)
    expect(feature).toContain('Scenario: a run whose session ends without being identified reads "never identified", with why')
  })

  it('5. the release gate names a ruling\'s scenarios and its unbound example count (D-words-2)', () => {
    const root = mkdtempSync(join(tmpdir(), 'tc-gate-'))
    try {
      writeFileSync(join(root, 'run-manifest.ndjson'), [
        '{"run-manifest":1}',
        '{"file":"features/f-one.feature","title":"x [1]","status":"passed"}',
        '{"file":"features/f-one.feature","title":"x [2]","status":"unbound"}',
        '{"file":"features/f-one.feature","title":"y","status":"unbound"}',
        '{"file":"features/f-two.feature","title":"z","status":"unbound"}',
      ].join('\n') + '\n')
      const lines = rulingLines({ feature: 'f-one', reason: 'why it is held', ruledOn: '2026-11-28', scenarios: ['x', 'y'] }, root)
      expect(lines).toEqual([
        '  f-one   (ruled 2026-11-28)',
        '    why it is held',
        '    holds 2 scenarios open; 2 unbound examples in the last full run:',
        '      - x',
        '      - y',
      ])
      expect(rulingLines({ feature: 'f-two', reason: 'all of it', ruledOn: '2026-11-18' }, root)).toEqual([
        '  f-two   (ruled 2026-11-18)',
        '    all of it',
        '    holds the whole feature open; 1 unbound example in the last full run',
      ])
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

  it('6. the D802 entry says when a repeat is a twin, and no outline bound from 2.1.332 is called held (A2-2, 2 and 3)', () => {
    const s = oneLine(beta5())
    expect(s).not.toContain('In a workflow every insert after the main agent\'s turn ended is stamped concurrent')
    expect(s).toContain('In a call with no record of its caller (a client that sends no call id, or an install from before this release; D1350 below), every insert of a workflow after the main agent\'s turn ended is stamped concurrent')
    expect(s).not.toContain('The D511 outline stays held')
    expect(entry(notYet(), 'A workflow subagent\'s note.')).toContain('The D511 and D537 outlines bind from recordings of Claude Code 2.1.332')
  })

  it('7. the upgrade notes tell a relocated profile what to run (D-words-5)', () => {
    const want = 'run `treecontext install --force` with the variable set as each profile sets it, once for each profile, and run `treecontext doctor` the same way'
    expect(entry(beta5(), 'Upgrading: restart every open Claude Code session')).toContain(`If a launcher sets \`CLAUDE_CONFIG_DIR\` for your sessions, ${want}`)
    const readme = oneLine(read('README.md'))
    const upgrade = readme.slice(readme.indexOf('**Upgrading to `0.1.0-beta.5`.**'), readme.indexOf('**Upgrading to `0.1.0-beta.4`.**'))
    expect(upgrade).toContain(`**If a launcher sets \`CLAUDE_CONFIG_DIR\` for your sessions,** ${want}`)
  })

  it('8. the held calls become rows at a capturing server\'s drain (D-words-6, 2)', () => {
    const was = 'next drain of any treecontext server open on that store'
    for (const f of ['CHANGELOG.md', 'README.md', 'features/OUT-OF-SCOPE.md']) {
      const t = oneLine(read(f))
      expect(t, f).not.toContain(was)
      expect(t, f).toContain('next drain of any capturing treecontext server open on that store (Claude Code\'s, or Codex CLI\'s or Antigravity CLI\'s with their hooks installed')
    }
    const design = oneLine(read('features/DESIGN.md'))
    expect(design).not.toContain('next drain of any server open on that store')
    expect(design).toContain('next drain of any capturing server open on that store, else when the next capturing one starts')
  })

  it('9. the trust contract lists the call records, and the README says when an unread one goes (D-words-6, 4; A2-5)', () => {
    const security = read('docs/security.md')
    expect(security).toContain('| `~/.treecontext/stores/<name>/call-records.d/` |')
    expect(security, 'the A2-5 claim again (R1)').not.toContain('one no call read is swept once it is a day old')
    expect(security).toContain('one no call read is deleted once it is a day old, by the next sweep of that store (a server open on the store sweeps it; so does about one record write in a hundred there), so one written beside a store no server opens can stay longer.')
    const readme = oneLine(read('README.md'))
    expect(readme).not.toContain('or a session that crashed) is deleted after a day.')
    expect(readme).toContain('is deleted once it is a day old, by the next sweep of that store')
  })

  it('10. the workflows section names the client version most of it rests on (D-words-6, 5)', () => {
    expect(oneLine(read('README.md'))).toContain('The journal records workflows from Claude Code only (checked against recorded sessions of 2.1.327, 2.1.328, 2.1.330 and 2.1.332)')
  })

  it('11. a file install writes through a link is any such file, not a settings file alone (C-N2)', () => {
    const s = oneLine(beta5())
    expect(s).not.toContain('except that a settings file that is a link to a file install can write is now written through the link')
    expect(s).toContain('except that a file install writes that is a link to a file install can write (a settings file, a client\'s JSON MCP configuration, an instruction file, the skill) is now written through the link')
    const readme = oneLine(read('README.md'))
    expect(readme).toContain('A file install writes (a `settings.json` there, a client\'s JSON MCP configuration, an instruction file, the skill) that is a link to a shared file is written where it points')
    // The TOML files (Codex CLI's config, treecontext's own) went through
    // writeTarget before beta.5 too, and an unwritable target is refused,
    // not replaced: they are said apart, not in the list of what is new
    // (review11-words N4; the gate's "treecontext's own config" item).
    const toml = /export function writeTomlKeepingBackup[\s\S]*?\n}\n/.exec(read('src/server/installer.ts'))![0]
    expect(toml).toContain('unwritableFile(path)')
    expect(toml).toContain('writeTarget(path)')
    expect(s).toContain('A TOML file install writes (Codex CLI\'s `config.toml`, treecontext\'s own `config.toml`) that is a link was written through it before this release too; where the file it points to cannot be written, install refuses the write and says why, and the link is not replaced.')
    expect(readme).toContain('A TOML file install writes (Codex CLI\'s `config.toml`, treecontext\'s own `config.toml`) that is a link is written where it points too; where that file cannot be written, install refuses the write and says why.')
  })

  it('12. the hand-back promise is said as far as it reaches, and fenced where it does not (A2-1, B2-2, B2-3, D1583, D1765)', () => {
    // beta.5's own notes stay what beta.5 did: the promise stopped short of
    // a briefed leg and of a /clear between the two stops (D1583).
    const s = beta5()
    expect(entry(s, 'An Agent-tool subagent that Claude Code sends back')).toContain('where it is not a briefed leg (D1360, D1362).**')
    expect(entry(s, 'An Agent-tool subagent that Claude Code sends back')).toContain('A briefed leg sent back so, and a subagent with a `/clear` between its two stops, are not changed')
    const fence = entry(notYet(), 'An Agent-tool subagent sent back to hand back its report, when it is a briefed leg')
    expect(fence).toContain('keeps the text of its first stop as its return and summary')
    expect(fence).toContain('the pointer beside its report names the first stop\'s row')
    expect(fence).toContain('leaves its hand-back unheld, and its lane ends at the first stop')
    expect(fence).toContain('is open for beta.6, bound from one driven recording')
    // beta.6 built it (D1765): the deferral is a road not taken now, never
    // back under Deferred.
    const oos = read('features/OUT-OF-SCOPE.md')
    expect(oneLine(mdSection(oos, 'Deferred')), 'D1583\'s fence entry is back under Deferred').not.toContain('sent back to hand back its report')
    expect(mdSection(oos, 'Deferred')).not.toContain('(D1583,')
    expect(mdSection(oos, 'Deferred'), 'D1583 is cited under Deferred again').not.toMatch(/\bD1583\b/)
    const road = oneLine(mdSection(oos, 'Roads not taken'))
    expect(road).toContain('a deferral taken up, an Agent-tool subagent sent back to hand back its report when it is a briefed leg or a /clear comes between its two stops')
    expect(road).toContain('(D1583 reversed by D1765, 2026-12-03)')
    // The next release's notes say how far it reaches, and no further: the
    // hand-back is held only for a leg its own stop retired, of no workflow
    // (recordReply's leg clause), and the notes name what it misses.
    const clause = read('src/subagent-endings.ts')
    expect(clause).toContain("OR (ended = 'retired' AND kind = 'subagent' AND noticed_at IS NULL AND reply IS NULL AND stopped_at <= ? AND ${ofNoWorkflow})")
    expect(clause).toContain("'workflow_run IS NULL AND COALESCE(workflow_wait, 0) = 0'")
    const c = read('CHANGELOG.md')
    const next = c.slice(c.indexOf('## 0.1.0-beta.6'), c.indexOf('\n## 0.1.0-beta.5'))
    const built = oneLine(entry(next, 'A subagent that Claude Code sends back to hand in its report'))
    expect(built).toContain('in the two cases beta.5 missed (D1765, ending D1583\'s deferral).**')
    expect(built).toContain('a subagent working under a brief that you or an agent wrote for it')
    expect(built).toContain('and any subagent when you type `/clear` between its two stops')
    expect(built).toContain('The subagent still counts as finished at its first stop.')
    expect(built, 'the notes over-promise: the fence of what the hold misses is gone').toContain('Still not covered: a subagent that is part of a workflow run (or may be), and one that treecontext had already marked as ended before it handed in its report, because its run closed, its session ended, or it was given up as gone. Those keep their closing words as their summary, as in `0.1.0-beta.5`.')
    expect(next, 'the notes over-promise: every subagent sent back').not.toMatch(/every (Agent-tool )?subagent (that Claude Code )?sen[dt]s? back/i)
  })

  it('13. the first gate\'s two notes are said in the notes (B2-5: D1-4, D1-5)', () => {
    const killed = entry(notYet(), 'A killed session resumed under its own id.')
    expect(killed).toContain('reads that workflow open, its subagents ended without a stop event, until the resumed session\'s first turn ends')
    expect(killed).toContain('not "stopped with its session"')
    const carried = entry(notYet(), 'A workflow carried across a `/clear`, then stopped.')
    expect(carried).toContain('its subagents still working read "not yet ended" until that session ends')
  })

  it('14. a run of a session the journal never registered is said as a limit, not as work held (D1580, D1581)', () => {
    const s = beta5()
    expect(oneLine(s)).not.toContain('ended or was found gone without the journal identifying it')
    const limit = entry(notYet(), 'A run whose session vanished unregistered')
    expect(limit).toContain('(D540, D1580, D1581).**')
    expect(limit).toContain('reads "not yet known" for its opener or closer unless that session\'s end reaches the journal or this store\'s own records later name who')
    expect(limit).toContain('is open for beta.6 as an improvement, not owed')
    expect(limit).not.toContain('Held past this build')
    const oos = read('features/OUT-OF-SCOPE.md')
    expect(oneLine(mdSection(oos, 'Declined'))).toContain('(D1581, D1580, D1305, 2026-11-29)')
    expect(oneLine(mdSection(oos, 'Deferred'))).not.toContain('A run whose session the journal never identified, noticed gone')
  })

  it('15. the gate\'s refusal and its proceeding line name each ruling\'s scenarios and count (D-words-2, review11-words N2)', () => {
    const root = mkdtempSync(join(tmpdir(), 'tc-gate-'))
    try {
      writeFileSync(join(root, 'run-manifest.ndjson'), [
        '{"run-manifest":1}',
        '{"file":"features/f-one.feature","title":"x","status":"unbound"}',
        '{"file":"features/f-two.feature","title":"z [1]","status":"unbound"}',
        '{"file":"features/f-two.feature","title":"z [2]","status":"unbound"}',
      ].join('\n') + '\n')
      // Two rulings made for the test: one scoped, one whole.
      const rulings = [
        { feature: 'f-one', reason: 'one row held', ruledOn: '2026-11-28', scenarios: ['x'] },
        { feature: 'f-two', reason: 'all of it', ruledOn: '2026-11-18' },
      ]
      const one = rulingLines(rulings[0]!, root)
      const two = rulingLines(rulings[1]!, root)
      expect(one).toContain('    holds 1 scenario open; 1 unbound example in the last full run:')
      expect(two).toContain('    holds the whole feature open; 2 unbound examples in the last full run')

      const refused = gateReport(rulings, 'f-one', root)
      expect(refused.exit).toBe(1)
      expect(refused.lines).toEqual([
        'release-gate: REFUSING to pack.\n',
        'These product surfaces have a charter that has not executed whole:\n',
        ...two,
        '',
        'Bind the feature, or state that this release does not need it:\n',
        '  TREECONTEXT_RELEASE_ACCEPTS_UNBOUND="f-two" npm run pack:beta\n',
      ])

      const none = gateReport(rulings, undefined, root)
      expect(none.exit).toBe(1)
      expect(none.lines.slice(2, 2 + one.length)).toEqual(one)
      expect(none.lines).toContain('  TREECONTEXT_RELEASE_ACCEPTS_UNBOUND="f-one,f-two" npm run pack:beta\n')

      const proceeding = gateReport(rulings, 'f-one, f-two', root)
      expect(proceeding.exit).toBe(0)
      expect(proceeding.lines).toEqual(['release-gate: proceeding — this release accepts f-one, f-two as unbound:\n', ...one, ...two])

      const unknown = gateReport(rulings, 'f-three', root)
      expect(unknown.exit).toBe(1)
      expect(unknown.lines[0]).toBe('release-gate: TREECONTEXT_RELEASE_ACCEPTS_UNBOUND names features with no whole-feature ruling: f-three')
    } finally { rmSync(root, { recursive: true, force: true }) }
  })
})

describe('the release gate reads the versions a README names', () => {
  const readme = [
    '> **This is a public beta (`0.1.0-beta.6`).** It installs from npm',
    'npm install -g treecontext-mcp@beta',
    '**Upgrading to `0.1.0-beta.6`.** Run `treecontext install`.',
    '- **Going back.** `0.1.0-beta.5` refuses a store beta.6 has opened.',
    '  2. Run `npm install -g treecontext-mcp@0.1.0-beta.5` (`@beta` brings',
    '     beta.6 back), then `treecontext install`.',
    '**Upgrading to `0.1.0-beta.5`.** Run `treecontext install`.',
    'npm install -g treecontext-mcp@0.1.0-beta.4',
  ]
  it('leaves the release a "Going back" step returns to, and nothing after the step ends', () => {
    expect(readmeVersionProblems(readme, '0.1.0-beta.6')).toEqual(['README.md:8 names 0.1.0-beta.4, package.json is 0.1.0-beta.6'])
  })
  it('still refuses a banner or an install command of another release', () => {
    expect(readmeVersionProblems(readme, '0.1.0-beta.7')).toEqual([
      'README.md:1 names 0.1.0-beta.6, package.json is 0.1.0-beta.7',
      'README.md:8 names 0.1.0-beta.4, package.json is 0.1.0-beta.7',
    ])
  })
  it('the README of this release passes', () => {
    const version = (JSON.parse(read('package.json')) as { version: string }).version
    expect(readmeVersionProblems(read('README.md').split('\n'), version)).toEqual([])
  })
})
