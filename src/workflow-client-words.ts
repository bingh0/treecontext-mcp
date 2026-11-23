/**
 * D862: the client's words about a workflow run that had already stopped
 * with its session, kept beside the run (a move to the background: the
 * client's fork receives the run's notification with the status `failed`
 * and a summary saying it could not be resumed). Quoted and marked as the
 * client's when read; extra detail nothing depends on: they reopen, finish
 * or relaunch nothing.
 *
 * Storage: one store_config row per task, `workflow_client_words:<task>`,
 * its value JSON, so no migration.
 */
import type { RegistryHandle } from './persistence/session-registry.js'

export const CLIENT_WORDS_PREFIX = 'workflow_client_words:'

/** A summary is kept to this many characters; the rest is said to be cut. */
export const CLIENT_SUMMARY_MAX = 600

export interface ClientWords { status: string | null; summary: string | null; session: string; at: number }

/** The text of the notification's `<summary>` element (its first), bounded,
 *  or null where it has none. */
export function summaryOfNotification(prompt: unknown): string | null {
  if (typeof prompt !== 'string') return null
  const m = /<summary>([\s\S]*?)<\/summary>/.exec(prompt.slice(0, 64 * 1024))
  if (!m) return null
  const t = m[1]!.trim()
  return t.length > CLIENT_SUMMARY_MAX ? `${t.slice(0, CLIENT_SUMMARY_MAX)}… (cut)` : t
}

/** Keep the client's words of a task's notification (the newest wins). */
export function keepClientWords(db: RegistryHandle, taskId: string, words: ClientWords): void {
  db.prepare('INSERT OR REPLACE INTO store_config (key, value) VALUES (?, ?)').run(CLIENT_WORDS_PREFIX + taskId, JSON.stringify(words))
}

/** The client's words kept for any launch of a run, the newest; null for
 *  none. `launchedHere` keeps to the launches of one namespace's sessions
 *  (workflow-run-census.ts namespaceOfRun, D196); every launch by default. */
export function clientWordsOfRun(db: RegistryHandle, run: string, launchedHere: (session: string) => boolean = () => true): ClientWords | null {
  try {
    const tasks = (db.prepare('SELECT task_id, session_id FROM workflow_launches WHERE run = ?').all(run) as Array<{ task_id: string; session_id: string }>)
      .filter((r) => launchedHere(r.session_id)).map((r) => r.task_id)
    let best: ClientWords | null = null
    for (const t of tasks) {
      const r = db.prepare('SELECT value FROM store_config WHERE key = ?').get(CLIENT_WORDS_PREFIX + t) as { value: string } | undefined
      if (!r) continue
      const v = JSON.parse(r.value) as ClientWords
      if (best === null || v.at > best.at) best = v
    }
    return best
  } catch { return null }
}
