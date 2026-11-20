/**
 * One writer process of tests/capture-seq.test.ts: random inserts at a few
 * shared instants and deletes of its own rows, through this build's store,
 * and now and then a row written as an older server writes it in the
 * upgrade window (no capture sequence number), all against one store file
 * another such process writes at the same time.
 *
 * argv: <db path> <seed> <count> <tag>
 */
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { FlatStore } from '../../src/flat-store.js'
import { openNodeSqlite } from '../../src/persistence/node-sqlite.js'

const [dbPath, seedArg, countArg, tag] = process.argv.slice(2)
let s = Number(seedArg) >>> 0
const r = (): number => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const T = 1_790_000_000
const raw = new DatabaseSync(dbPath!, { timeout: 30_000 })
const store = await FlatStore.open({ database: openNodeSqlite(new DatabaseSync(dbPath!, { timeout: 30_000 })), ownsDatabase: true, retentionInterval: 1_000_000 })
const mine: string[] = []
try {
  for (let i = 0; i < Number(countArg); i++) {
    const at = T + Math.floor(r() * 3)
    const pick = r()
    if (pick < 0.15 && mine.length > 0) {
      const [id] = mine.splice(Math.floor(r() * mine.length), 1)
      store.store.deleteNode(id!)
    } else if (pick < 0.22) {
      // An older server's insert: the 044 build's columns, no number.
      raw.prepare(
        "INSERT INTO nodes (node_id, tree_id, parent_id, depth, is_leaf, content, summary, created_at, updated_at, summary_stale, read_only, decay_exempt, utility_score, source_label, metadata_json, fingerprint, dedup_class, session_key) "
          + "VALUES (?, 1, NULL, 0, 1, ?, '', ?, ?, 0, 0, 0, 0.5, 'auto-capture', ?, ?, 'auto', 's1')",
      ).run(randomUUID().replace(/-/g, ''), `${tag} old ${i}`, at, at, JSON.stringify({ source: 'auto-capture', session_id: 's1' }), `${tag}-old-${i}`)
    } else {
      const res = await store.insert(`${tag} row ${i}`, { createdAt: at, metadata: { source: 'auto-capture', role: 'tool', session_id: 's1', tool_use_id: `${tag}_${i}` } })
      mine.push(res.nodeId)
    }
  }
} finally { await store.close(); raw.close() }
