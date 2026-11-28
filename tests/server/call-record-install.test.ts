/**
 * The call record's install, uninstall, upgrade and doctor (D1240): the
 * PreToolUse entry install writes into Claude Code's own block, the one it
 * takes back, an install from before it named by doctor's capture-events row
 * (D402), and Claude Code's own row testing the entry's matcher against the
 * query tool as the client tests it (the attack on the design, break 3).
 *
 * The doctor runs are real CLI runs in a sandboxed home (install-harness.ts
 * tcCli), as the fork-start row's are (journal-forks.steps.ts).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  claudeHooksBlock, claudeHookSummaryLines, claudeCaptureEventsUnwired, claudeUnwiredEventsDetail, claudeCallRecordCoverage,
  upsertClaudeSettingsHooks, removeClaudeSettingsHooks, expectedHookCopy,
} from '../../src/server/installer.js'
import { codexHooksBlock } from '../../src/server/codex-hooks.js'
import { CALL_RECORD_MATCHER, CALL_RECORD_TIMEOUT_S } from '../../src/hooks/call-record.js'
import { openInstallWorld, tcCli, type InstallWorld } from '../journal/install-harness.js'

const defers: Array<() => unknown> = []
const dirs: string[] = []
afterEach(async () => {
  for (const f of defers.splice(0).reverse()) await f()
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const readJson = (p: string): Record<string, unknown> => JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>
const anchored = (matcher: string, tool: string): boolean => new RegExp(`^(?:${matcher})$`).test(tool)

describe('the PreToolUse entry install writes', () => {
  it('is Claude Code\'s own: one entry, every treecontext tool under any server key, the call-record script, a 10 s timeout', () => {
    const pre = claudeHooksBlock()['PreToolUse']!
    expect(pre).toHaveLength(1)
    expect(pre[0]!.matcher).toBe(CALL_RECORD_MATCHER)
    expect(pre[0]!.hooks).toHaveLength(1)
    expect(pre[0]!.hooks[0]!.command).toMatch(/tc-call-record(\.cmd)?"? --client claude-code$/)
    expect(pre[0]!.hooks[0]!.timeout).toBe(CALL_RECORD_TIMEOUT_S)
    for (const t of ['mcp__treecontext__treecontext_query', 'mcp__treecontext__treecontext_insert', 'mcp__tc-work__treecontext_status']) expect(anchored(CALL_RECORD_MATCHER, t), t).toBe(true)
    for (const t of ['Bash', 'mcp__other__query', 'Agent', 'treecontext_query']) expect(anchored(CALL_RECORD_MATCHER, t), t).toBe(false)
    expect(claudeHookSummaryLines()).toContain('  hooks: PreToolUse (who makes each treecontext call)')
  })

  it('is in neither the copy for another client nor Codex\'s own block, whose PreToolUse is Codex\'s (D408)', () => {
    expect(Object.keys(expectedHookCopy())).not.toContain('PreToolUse')
    const codexPre = JSON.stringify(codexHooksBlock()['PreToolUse'] ?? [])
    expect(codexPre).not.toContain('call-record')
  })

  it('a re-install leaves the file as it was, the developer\'s own PreToolUse kept; uninstall takes ours back and keeps theirs', () => {
    const d = mkdtempSync(join(tmpdir(), 'tc-callrec-inst-')); dirs.push(d)
    const p = join(d, 'settings.json')
    writeFileSync(p, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'my-bash-guard' }] }] } }))
    upsertClaudeSettingsHooks(p, false)
    const once = readFileSync(p, 'utf8')
    upsertClaudeSettingsHooks(p, false)
    expect(readFileSync(p, 'utf8')).toBe(once)
    const pre = (readJson(p)['hooks'] as Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>>)['PreToolUse']!
    expect(pre.map((m) => m.matcher)).toEqual(['Bash', CALL_RECORD_MATCHER])
    removeClaudeSettingsHooks(p, false)
    const after = (readJson(p)['hooks'] as Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>>)['PreToolUse']!
    expect(after).toEqual([{ matcher: 'Bash', hooks: [{ type: 'command', command: 'my-bash-guard' }] }])
  })
})

describe('doctor on the call record', () => {
  it('an install from before it is named by the capture-events row, with what is missed', () => {
    const older = { hooks: claudeHooksBlock() } as Record<string, Record<string, unknown>>
    delete older['hooks']!['PreToolUse']
    expect(claudeCaptureEventsUnwired(older)).toEqual(['PreToolUse'])
    expect(claudeUnwiredEventsDetail(['PreToolUse'])).toBe("PreToolUse (a subagent's search made while another agent of the session is active cannot be told from the main agent's)")
  })

  it('the entry\'s matcher, read as the client reads it, covers a search or not', () => {
    expect(claudeCallRecordCoverage({ hooks: claudeHooksBlock() })).toEqual({ matchers: [CALL_RECORD_MATCHER], coversQuery: true })
    const narrowed = { hooks: claudeHooksBlock() } as { hooks: Record<string, Array<{ matcher?: string }>> }
    narrowed.hooks['PreToolUse']![0]!.matcher = 'mcp__treecontext__treecontext_insert'
    expect(claudeCallRecordCoverage(narrowed)).toEqual({ matchers: ['mcp__treecontext__treecontext_insert'], coversQuery: false })
    // An unanchored-looking prefix the client anchors does not cover it.
    narrowed.hooks['PreToolUse']![0]!.matcher = 'mcp__treecontext__'
    expect(claudeCallRecordCoverage(narrowed)?.coversQuery).toBe(false)
    expect(claudeCallRecordCoverage({ hooks: {} })).toBeNull()
  })

  it('Claude Code\'s own row names a narrowed matcher, with the command that rewrites it, and says nothing once it is rewritten', async () => {
    const w = { defer: (f: () => unknown) => { defers.push(f) } } as InstallWorld
    await openInstallWorld(w, ['.claude'])
    expect(tcCli(w, ['install', '--yes']).status).toBe(0)
    const settings = join(w.ihome!, '.claude', 'settings.json')
    const data = readJson(settings) as { hooks: Record<string, Array<{ matcher?: string }>> }
    expect(data.hooks['PreToolUse']![0]!.matcher).toBe(CALL_RECORD_MATCHER)
    const clean = tcCli(w, ['doctor']).stdout
    expect(clean).toMatch(/Claude Code: /)
    expect(clean).not.toMatch(/Claude Code: call record/)
    data.hooks['PreToolUse']![0]!.matcher = 'mcp__treecontext__treecontext_insert'
    writeFileSync(settings, JSON.stringify(data, null, 2))
    const out = tcCli(w, ['doctor']).stdout.split('\n')
    const i = out.findIndex((l) => /^\[warn\]\s+Claude Code: call record:/.test(l))
    expect(i, out.join('\n')).toBeGreaterThanOrEqual(0)
    expect(out[i]).toContain('"mcp__treecontext__treecontext_insert", which does not match mcp__treecontext__treecontext_query')
    expect(out[i + 1]).toMatch(/^\s+fix: treecontext install --force --agent claude$/)
    const fix = tcCli(w, out[i + 1]!.replace(/^\s+fix: treecontext /, '').split(' ').concat('--yes'))
    expect(fix.status, fix.out).toBe(0)
    expect(tcCli(w, ['doctor']).stdout).not.toMatch(/Claude Code: call record/)
  }, 180_000)
})
