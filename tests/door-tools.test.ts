/**
 * door-tools.ts: the prompt hook's cheap first test agrees with the reader
 * it stands in front of (#65). mayBeTaskNotification says "no" only where
 * readTaskNotificationOf would read nothing, so a hook that skips the
 * door's graph on its "no" skips no notification.
 */
import { describe, it, expect } from 'vitest'
import { mayBeTaskNotification, TASK_NOTIFICATION_OPEN } from '../src/door-tools.js'
import { readTaskNotificationOf } from '../src/workflow-runs.js'

const note = `${TASK_NOTIFICATION_OPEN}\n<task-id>t1</task-id>\n<status>completed</status>\n</task-notification>`

describe('mayBeTaskNotification is never "no" for a prompt the reader reads', () => {
  for (const [what, prompt] of [
    ['bare', note],
    ['after a newline', `\n${note}`],
    ['after spaces and a tab', `  \t ${note}`],
  ] as const) {
    it(`a notification ${what} is read by the reader, and the first test says it may be one`, () => {
      expect(readTaskNotificationOf(prompt)?.done.taskId).toBe('t1')
      expect(mayBeTaskNotification(prompt)).toBe(true)
    })
  }
  it('a prompt that only mentions the tag later, and a prompt that is no string, are neither', () => {
    for (const prompt of [`please read ${note}`, '', 42, null, undefined]) {
      expect(readTaskNotificationOf(prompt)).toBeNull()
      expect(mayBeTaskNotification(prompt)).toBe(false)
    }
  })
})
