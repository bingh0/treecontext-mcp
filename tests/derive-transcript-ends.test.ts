/**
 * The script that cuts a subagent's transcript down to the rows that show how
 * its work ended (tests/fixtures/claude-code-hooks/2.1.332/derive-transcript-ends.mjs,
 * D494): it takes lines out and does nothing else. The committed derived
 * files are the control: cut again each is itself, and every line it holds is
 * a line the script keeps. The filler rows below are the rule's own cases, not
 * client payloads.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
// @ts-expect-error a plain ES module beside the fixtures
import { derive, keeps } from './fixtures/claude-code-hooks/2.1.332/derive-transcript-ends.mjs'

const BASE = join(__dirname, 'fixtures', 'claude-code-hooks', '2.1.332', 'run-files', 'r10-unstopped-plus-turn-limited', '0b73c90b-c725-4d22-9905-6e25a8ca63f1', 'subagents', 'workflows')
const FILES = readdirSync(BASE).flatMap((run) => readdirSync(join(BASE, run)).filter((f) => f.startsWith('agent-')).map((f) => join(BASE, run, f)))

describe('the derived transcripts of the turn-limited and the refused subagents (D494)', () => {
  it('holds the four derived files', () => { expect(FILES).toHaveLength(4) })

  for (const file of FILES) {
    it(`cut again, ${file.split('/').pop()} is itself: the script keeps every line, byte for byte, in its order`, () => {
      const whole = readFileSync(file, 'utf8')
      expect(derive(whole)).toBe(whole)
      const lines = whole.split('\n').filter(Boolean)
      expect(lines.length).toBeGreaterThan(0)
      expect(lines.every((l: string) => keeps(l))).toBe(true)
    })
  }

  it('left among rows it must take out, it keeps the call rows and the result rows and adds and changes nothing', () => {
    const [call, result] = readFileSync(FILES.find((f) => f.includes('a39d19f41a5e94e34'))!, 'utf8').split('\n').filter(Boolean)
    const filler = [
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'a prompt' } }),
      JSON.stringify({ type: 'attachment', attachment: { type: 'x' } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: '', signature: 'x' }] } }),
      JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '   ' }] } }),
      JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'no result here' }] } }),
      'not json',
      '',
    ]
    const input = [filler[0], filler[1], call, filler[2], filler[3], result, filler[4], filler[5], filler[6]].join('\n')
    expect(derive(input)).toBe(`${call}\n${result}\n`)
    const inLines = input.split('\n')
    let at = -1
    for (const l of derive(input).split('\n').filter(Boolean)) {
      const i = inLines.indexOf(l, at + 1)
      expect(i, 'an output line is a line of the input, later than the one before').toBeGreaterThan(at)
      at = i
    }
  })

  it('keeps a closing text of the assistant: a subagent that ended with a message shows it', () => {
    const text = JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'a1' }] } })
    expect(keeps(text)).toBe(true)
  })
})
