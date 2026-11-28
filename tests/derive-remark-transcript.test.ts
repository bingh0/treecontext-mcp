/**
 * The script that cuts a subagent's transcript down to its remark and its
 * reply call (tests/fixtures/claude-code-hooks/2.1.332/derive-remark-transcript.mjs,
 * D1278): it takes lines out and does nothing else. The committed derived
 * file is the control: cut again it is itself, and every line it holds is a
 * line the script keeps. The filler rows below are the rule's own cases, not
 * client payloads.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error a plain ES module beside the fixtures
import { derive, keeps } from './fixtures/claude-code-hooks/2.1.332/derive-remark-transcript.mjs'

const DERIVED = join(__dirname, 'fixtures', 'claude-code-hooks', '2.1.332', 'run-files', 'headless-remark-reply', 'e269fcfd-fc7c-47d3-baa5-2b82a6772d65', 'subagents', 'workflows', 'wf_7a1c0cae-e8b', 'agent-a09c56bce6e245180.jsonl')

describe('the derived transcript of the remark and the reply (D1278)', () => {
  const whole = readFileSync(DERIVED, 'utf8')

  it('cut again, it is itself: the script keeps every line of it, byte for byte, in its order', () => {
    expect(derive(whole)).toBe(whole)
    const lines = whole.split('\n').filter(Boolean)
    expect(lines).toHaveLength(2)
    expect(lines.every((l) => keeps(l))).toBe(true)
  })

  it('left among rows it must take out, it keeps those two lines and adds and changes nothing', () => {
    const [remark, reply] = whole.split('\n').filter(Boolean)
    const filler = [
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'a prompt' } }),
      JSON.stringify({ type: 'attachment', attachment: { type: 'x' } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: '', signature: 'x' }] } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '   ' }] } }),
      'not json',
      '',
    ]
    const input = [filler[0], filler[1], filler[2], remark, filler[3], reply, filler[4], filler[5], filler[0]].join('\n')
    const out = derive(input)
    expect(out).toBe(`${remark}\n${reply}\n`)
    // Every output line is an input line (nothing added or changed), in the input's order.
    const inLines = input.split('\n')
    let at = -1
    for (const l of out.split('\n').filter(Boolean)) {
      const i = inLines.indexOf(l, at + 1)
      expect(i, 'an output line is a line of the input, later than the one before').toBeGreaterThan(at)
      at = i
    }
  })
})
