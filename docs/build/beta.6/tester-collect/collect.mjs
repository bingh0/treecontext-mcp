// treecontext 0.1.0-beta.5: read-only fact collector for the Windows session identity question.
// usage: node collect.mjs '<store_path from treecontext_status>' <marker> [seconds to wait first]
// Reads: the store (opened read-only), the files beside it (call-records.d, sessions), its call-record
// place in the temp directory, the user's Claude Code settings (one yes/no) and, of the client's own
// transcripts, per session: version, entrypoint, and how often each kind of session start fired. It makes and
// changes no file (SQLite itself marks a reader in the live store's -shm, as for every reader), uses no network
// and starts no process.
// Prints one JSON object: counts, yes/no, versions, moments, first 8 characters of ids, the store's own words.
import { DatabaseSync } from 'node:sqlite'
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs'
import { homedir, release, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import * as zlib from 'node:zlib'

const [, , storeArg, MARKER, waitArg] = process.argv
const WAIT = /^\d{1,3}$/.test(waitArg ?? '') ? Number(waitArg) : 0
if (WAIT) await new Promise((r) => setTimeout(r, WAIT * 1000))
const NOW = Date.now() / 1000
const DAYS = 30
const SINCE = NOW - DAYS * 86400
const out = { collector: 2, run_at: null, waited: WAIT }

const iso = (s) => (typeof s === 'number' && Number.isFinite(s) && s > 0 ? new Date(s * 1000).toISOString().slice(0, 19) + 'Z' : null)
const isWord = (v) => typeof v === 'string' && /^[A-Za-z][A-Za-z_-]{0,23}$/.test(v)
const word = (v) => (v === null || v === undefined || v === '' ? null : isWord(v) ? v : '(other)')
// The store's own stamp words (writer and session source); anything else is not printed.
const STAMPS = new Set(['registry', 'provisional', 'concurrent', 'self', 'ambiguous', 'unregistered', 'echo', 'hook', 'declared', 'store', 'ticket-claim', 'call', 'pid', 'explicit', 'beacon-unanimous', 'beacon-ambiguous'])
const stamp = (v) => (v === null || v === undefined || v === '' ? null : STAMPS.has(v) ? v : '(other)')
// A session id (a uuid): its first 8 characters.
const id8 = (v) => (v === null || v === undefined || v === '' ? null : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{8,}$/i.test(String(v)) ? String(v).slice(0, 8) : '(other)')
// A call id: 8 characters after "toolu_" (that prefix and "01" are the same in every real id).
const call8 = (v) => (v === null || v === undefined || v === '' ? null : /^toolu_([A-Za-z0-9]{8})/.exec(String(v))?.[1] ?? '(other)')
const errOf = (e) => {
  const c = e?.code ?? e?.name
  const code = typeof c === 'string' && /^[A-Za-z_0-9]{1,40}$/.test(c) ? c : 'Error'
  return Number.isInteger(e?.errcode) ? `${code}:${e.errcode}` : code
}
const probe = (name, fn) => {
  if (!db && !['store', 'versions', 'call_records'].includes(name)) { out[name] = { could_not_read: 'StoreNotOpened' }; return }
  try { out[name] = fn() } catch (e) { out[name] = { could_not_read: errOf(e) } }
}
const json = (s) => { try { const v = JSON.parse(s); return v && typeof v === 'object' && !Array.isArray(v) ? v : {} } catch { return {} } }
const count = (obj, k) => { obj[k] = (obj[k] ?? 0) + 1 }
const alive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return null
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'ESRCH' ? false : true }
}
const text = (c) => {
  if (c === null || c === undefined) return ''
  if (typeof c === 'string') return c
  const b = Buffer.from(c)
  return (b[0] === 1 ? zlib.zstdDecompressSync(b.subarray(1)) : b.subarray(1)).toString('utf8')
}
// One value out of the reply a captured call holds (escaped or not).
const replyPart = (content) => { const i = content.lastIndexOf('\nOutput:'); return i < 0 ? '' : content.slice(i) }
const field = (s, name, pattern) => new RegExp(`\\b${name}\\\\*"\\s*:\\s*\\\\*"?(${pattern})`).exec(s)?.[1] ?? null

out.run_at = iso(NOW)
const dbPath = storeArg ? resolve(storeArg) : null
let db = null
probe('store', () => {
  if (!dbPath) return { could_not_read: 'NoStorePathArgument' }
  statSync(dbPath)
  // With no -wal file, a plain read-only open would create the -wal and -shm files.
  let target = dbPath
  if (!existsSync(`${dbPath}-wal`)) { target = pathToFileURL(dbPath); target.search = '?immutable=1' }
  db = new DatabaseSync(target, { readOnly: true, timeout: 5000 })
  return { opened: true, schema: db.prepare('PRAGMA user_version').get().user_version, marker_given: Boolean(MARKER) }
})

probe('versions', () => ({ node: process.version, platform: process.platform, arch: process.arch, os_release: /^[\d.]+/.exec(release())?.[0] ?? null }))

// ── From the client's transcript of a session: its version and entrypoint, and which session starts fired in it ──
const configDir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')
let projectDirs = null
const clientOf = (sid) => {
  try {
    if (!/^[0-9a-f-]{36}$/i.test(sid)) return { transcript: null }
    projectDirs ??= readdirSync(join(configDir, 'projects'))
    for (const d of projectDirs) {
      const file = join(configDir, 'projects', d, `${sid}.jsonl`)
      if (!existsSync(file)) continue
      const fd = openSync(file, 'r')
      try {
        const size = fstatSync(fd).size
        const buf = Buffer.alloc(Math.min(size, 64 * 1024 * 1024))
        readSync(fd, buf, 0, buf.length, size - buf.length)
        const lines = buf.toString('utf8').split('\n')
        const starts = new Map()
        for (const l of lines) {
          if (!l.includes('"SessionStart')) continue
          const e = json(l)
          const a = e.attachment
          if (a?.hookEvent !== 'SessionStart') continue
          // The client also writes a record named plainly "SessionStart" for the same start: not another one.
          const named = /^SessionStart:(.+)$/.exec(a.hookName)?.[1]
          const kind = named && (/^(startup|resume|clear|compact|fork)$/.test(named) ? named : 'other')
          if (kind && !starts.has(a.toolUseID ?? e.timestamp)) starts.set(a.toolUseID ?? e.timestamp, { kind, at: Date.parse(e.timestamp) / 1000 })
        }
        const fired = [...starts.values()].map((x) => `${x.kind} ${iso(x.at)}`)
        const res = { transcript: true, starts_fired: fired.length, last_starts: fired.slice(-4) }
        for (let i = lines.length - 1; i >= 0; i--) {
          const e = json(lines[i])
          if (typeof e.version === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,6}$/.test(e.version)) return { client: e.version, entrypoint: word(e.entrypoint), ...res }
        }
        return res
      } finally { closeSync(fd) }
    }
    return { transcript: false }
  } catch (e) { return { client: `could not read ${errOf(e)}` } }
}

// ── Rows the rest reads ──
let nodes = []
probe('rows', () => {
  nodes = db.prepare(
    `SELECT node_id, created_at, metadata_json FROM nodes
      WHERE created_at >= ? AND metadata_json IS NOT NULL ORDER BY created_at`,
  ).all(SINCE).map((r) => ({ id: r.node_id, at: r.created_at, m: json(r.metadata_json) }))
  return { days: DAYS, rows_read: nodes.length }
})
const contentOf = (id) => text(db.prepare('SELECT content FROM nodes WHERE node_id = ?').get(id)?.content)
const captured = (tool) => nodes.filter((n) => n.m.source === 'auto-capture' && typeof n.m.tool_name === 'string' && n.m.tool_name.startsWith('mcp__') && n.m.tool_name.endsWith(`__treecontext_${tool}`))

// ── The call records ──
const recordPlaces = () => {
  const keyed = createHash('sha1').update(dbPath).digest('hex').slice(0, 12)
  return { beside: join(dirname(dbPath), 'call-records.d'), temp: join(tmpdir(), `treecontext-${keyed}-call-records.d`) }
}
const recordLeft = (callId) => {
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(String(callId ?? ''))) return null
  const places = recordPlaces()
  const found = Object.entries(places).filter(([, dir]) => existsSync(join(dir, `${callId}.json`))).map(([k]) => k)
  return found.length ? found.join('+') : 'none'
}
let hookMadeAt = null
probe('call_records', () => {
  if (!dbPath) return { could_not_read: 'NoStorePathArgument' }
  const res = {}
  // The treecontext calls the store captured: a leftover of one of them is a call that ran, never a denied one.
  const calls = nodes.filter((n) => n.m.source === 'auto-capture' && typeof n.m.tool_use_id === 'string' && /^mcp__.*__treecontext_[a-z_]+$/.test(n.m.tool_name ?? ''))
  const ran = new Set(calls.map((n) => n.m.tool_use_id))
  res.calls_captured_24h = calls.filter((n) => n.at >= NOW - 86400).length
  for (const [name, dir] of Object.entries(recordPlaces())) {
    try {
      const st = statSync(dir)
      const names = readdirSync(dir)
      const files = names.filter((n) => n.endsWith('.json'))
      const left = files.map((n) => {
        try {
          const r = json(readFileSync(join(dir, n), 'utf8'))
          return { at: r.at, id: n.slice(0, -5), call: call8(n), session: id8(r.session_id), tool: /__(treecontext_(?:status|query|export|insert|import|delete|clear|merge_from_agent))$/.exec(r.tool_name ?? '')?.[1] ?? '(other)' }
        } catch (e) { return { at: null, call: call8(n), error: errOf(e) } }
      }).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
      res[name] = { exists: true, dir_last_changed: iso(st.mtimeMs / 1000), leftover_files: files.length, leftover_whose_call_ran: left.filter((r) => ran.has(r.id)).length, half_written: names.filter((n) => n.endsWith('.tmp')).length, newest: left.slice(0, 5).map(({ id, ...r }) => ({ ...r, at: iso(r.at), call_ran: ran.has(id) })) }
    } catch (e) { res[name] = e.code === 'ENOENT' ? { exists: false } : { could_not_read: errOf(e) } }
  }
  try {
    res.hook_named_in_user_settings = readFileSync(join(configDir, 'settings.json'), 'utf8').includes('tc-call-record')
  } catch (e) { res.hook_named_in_user_settings = `could not read ${errOf(e)}` }
  // When the hook's script was put there: a server started before then is an older build, which takes no record.
  try {
    const st = statSync(join(configDir, 'hooks', process.platform === 'win32' ? 'tc-call-record.cmd' : 'tc-call-record'))
    hookMadeAt = Math.min(st.birthtimeMs || st.mtimeMs, st.mtimeMs) / 1000
    res.hook_script_made = iso(hookMadeAt)
  } catch (e) { res.hook_script_made = `could not read ${errOf(e)}` }
  return res
})

// ── What the store remembers of folded calls (a second identical note) ──
let folds = []
probe('fold_traces', () => {
  folds = db.prepare("SELECT value FROM store_config WHERE key LIKE 'fold_memory:%'").all().map((r) => json(r.value))
  const entries = folds.flatMap((f) => [...(f.entries ?? []), ...(f.given_up_folds ?? [])])
  return { memories: folds.length, ids_of_echoed_folds: folds.reduce((n, f) => n + (f.settled_ids?.length ?? 0), 0), waiting_with_id: entries.filter((e) => e.call_id).length, waiting_without_id: entries.filter((e) => !e.call_id).length }
})

// ── The probe note and its calls ──
probe('probe', () => {
  if (!MARKER || !/^[A-Za-z0-9-]{8,40}$/.test(MARKER)) return { could_not_read: 'NoMarkerArgument' }
  const notes = nodes.filter((n) => n.m._door === 'tools' && n.m.source !== 'auto-capture' && contentOf(n.id).includes(MARKER))
  const calls = captured('insert').map((n) => ({ n, c: contentOf(n.id) })).filter((x) => x.c.includes(MARKER))
  const res = { note_rows: notes.length, captured_insert_calls: calls.length }
  try {
    const st = db.prepare('SELECT processed FROM staging WHERE instr(content, ?) > 0 AND tool_name LIKE ?').all(MARKER, '%treecontext_insert')
    res.still_in_staging = st.filter((r) => !r.processed).length
  } catch (e) { res.still_in_staging = `could not read ${errOf(e)}` }
  res.notes = notes.map(({ id, at, m }) => ({
    at: iso(at), session: id8(m._cc_session_id), session_src: stamp(m._cc_session_src), writer_src: stamp(m._writer_src),
    guess_was_wrong: m._cc_session_prev !== undefined, guessed_session: id8(m._cc_session_prev),
    writer_src_before_echo: stamp(m._writer_stamped?.src),
    candidates: Array.isArray(m._cc_session_candidates) ? m._cc_session_candidates.map(id8) : null,
    echoed: calls.some((x) => field(replyPart(x.c), 'node_id', '[0-9a-f]+') === id),
  }))
  res.calls = calls.map(({ n, c }) => {
    const r = replyPart(c)
    const cid = n.m.tool_use_id
    const note = notes.find((x) => x.id === field(r, 'node_id', '[0-9a-f]+'))
    const waiting = folds.flatMap((f) => [...(f.entries ?? []), ...(f.given_up_folds ?? [])])
    return {
      at: iso(n.at), call: call8(cid), session: id8(n.m.session_id),
      reply_writer_src: stamp(field(r, 'writer_src', '[a-z-]+')),
      reply_deduplicated: field(r, 'deduplicated', 'true|false') === 'true',
      reply_caller_record: r.includes('carried no id of the client') ? 'no id' : r.includes('no record of this call') ? 'no record' : r.includes('named another session') ? 'other session' : r.includes('named another tool') ? 'other tool' : null,
      note_session_is_this_session: note ? note.m._cc_session_id === n.m.session_id : null,
      record_left: cid ? recordLeft(cid) : null,
      store_kept_its_id: Boolean(cid) && folds.some((f) => (f.settled_ids ?? []).includes(cid) || [...(f.entries ?? []), ...(f.given_up_folds ?? [])].some((e) => e.call_id === cid)),
      waiting_fold_without_id: waiting.some((e) => !e.call_id && e.meta?._cc_session_id !== undefined && Math.abs(e.at - n.at) < 10),
    }
  })
  return res
})

probe('status_calls', () => captured('status').filter((n) => n.at >= NOW - 3600).slice(-3).map((n) => {
  const r = replyPart(contentOf(n.id))
  const why = field(r, 'unplaced', '[^"\\\\]+')
  return {
    at: iso(n.at), session: id8(n.m.session_id),
    server_said: why === null ? (/\blane\\*"\s*:/.test(r) ? 'placed in a lane' : 'nothing about its session') : why.includes('ambiguous') ? 'session ambiguous' : why.includes('knows no session') ? 'no session' : 'session not registered',
    record_left: recordLeft(n.m.tool_use_id),
  }
}))

// Live servers of this store that started before the hook's script was made.
const olderServers = () => {
  if (hookMadeAt === null) return null
  const dir = join(dirname(dbPath), 'sessions')
  return readdirSync(dir).filter((n) => /^pid-\d+\.ns\.json$/.test(n)).map((n) => { try { return json(readFileSync(join(dir, n), 'utf8')) } catch { return {} } })
    .filter((a) => typeof a.written_at === 'number' && a.written_at < hookMadeAt && alive(a.server_pid)).length
}

probe('reading_call_id', () => {
  const calls = out.probe?.calls
  if (!calls?.length) return { verdict: 'no reading', why: 'no captured insert call with the marker: capture is off, not drained yet, or the wrong store or marker' }
  const rec = out.call_records
  const yes = []
  const no = []
  if (calls.some((c) => c.reply_writer_src === 'call')) yes.push('the reply said writer_src call: the server read this call\'s record by its id')
  if (calls.some((c) => c.reply_caller_record === 'no id')) no.push('the reply said the call carried no id')
  if (calls.some((c) => ['no record', 'other session', 'other tool'].includes(c.reply_caller_record))) yes.push('the reply gave a reason that needs an id: the server looked the record up by it')
  if (calls.some((c) => c.store_kept_its_id)) yes.push('the store kept the call id of the folded second note: the request carried it')
  if (calls.some((c) => c.waiting_fold_without_id)) no.push('the store remembers the second note with no call id: the request carried none')
  if (calls.some((c) => c.record_left && c.record_left !== 'none')) no.push('a record named by the probe call\'s own id is still there: the server never took it')
  if (yes.length && no.length) return { verdict: 'mixed', yes, no }
  if (yes.length) return { verdict: 'THE ID REACHES THE SERVER', yes }
  if (no.length) {
    const old = olderServers()
    return { verdict: 'THE ID DOES NOT REACH THE SERVER (or is not the hook\'s id)', no, live_servers_older_than_the_hook: old, ...(old ? { caution: 'a server started before the hook was installed may be an older build, which takes no record whatever the id: if this session\'s is one, this verdict does not hold' } : {}) }
  }
  const first = Math.min(...captured('insert').filter((n) => contentOf(n.id).includes(MARKER)).map((n) => n.at))
  const changed = ['beside', 'temp'].map((k) => Date.parse(rec?.[k]?.dir_last_changed ?? '') / 1000).filter(Number.isFinite)
  if (changed.some((t) => t >= first - 5)) return { verdict: 'probably reaches the server (inconclusive)', why: 'no record left, and a record directory changed at or after the call, so a file was probably made and removed; another session or a sweep could also have changed it' }
  return { verdict: 'no reading (inconclusive)', why: 'no record left and no record directory changed since before the call: the hook wrote none, which says nothing about the id' }
})

// The registry says what noticed an end in a sentence; only the client's reason word is taken from it.
const endReason = (v) => {
  if (typeof v !== 'string') return null
  const r = /\(SessionEnd\), reason "([a-z_]{1,40})"/.exec(v)?.[1]
  return r ?? (v.includes('(SessionEnd)') ? 'none given' : v.includes('found its process gone') ? 'process found gone' : '(other)')
}

// ── One conversation under several ids: the own-agent registrations ──
probe('registrations', () => {
  const all = db.prepare("SELECT * FROM session_registry WHERE agent_id = '' ORDER BY started_at DESC").all()
  const byId = new Map(all.map((r) => [r.session_id, r]))
  const seen = new Map()
  for (const { at, m } of nodes) {
    const captureId = m.source === 'auto-capture' ? m.session_id : null
    const sid = captureId ?? (m._door === 'tools' ? m._cc_session_id : null)
    if (typeof sid !== 'string' || sid.startsWith('handoff:')) continue
    const s = seen.get(sid) ?? { prompts: 0, captured: 0, tool_written: 0, first: at, last: at }
    if (captureId) { s.captured++; if (m.role === 'user') s.prompts++ } else s.tool_written++
    s.first = Math.min(s.first, at); s.last = Math.max(s.last, at)
    seen.set(sid, s)
  }
  const ids = [...new Set([...all.filter((r) => r.started_at >= SINCE).map((r) => r.session_id), ...seen.keys()])]
  const newestOf = (sid) => Math.max(byId.get(sid)?.started_at ?? 0, seen.get(sid)?.last ?? 0)
  ids.sort((a, b) => newestOf(b) - newestOf(a))
  const checkouts = []
  const list = ids.slice(0, 20).map((sid) => {
    const r = byId.get(sid)
    const s = seen.get(sid)
    if (r?.toplevel && !checkouts.includes(r.toplevel)) checkouts.push(r.toplevel)
    let more = 0
    try { more = JSON.parse(r?.client_sessions ?? '[]').length } catch { more = '?' }
    return {
      id: id8(sid), registered: Boolean(r), started: iso(r?.started_at), resumed: iso(r?.resumed_at),
      ended: r?.ended ? (/^(session-end|no-stop|gone|cut|phantom|invalid|retired)$/.test(r.ended) ? r.ended : '(other)') : null, end_reason: endReason(r?.noticed_by), noticed: iso(r?.noticed_at), stopped: iso(r?.stopped_at),
      pid_recorded: r ? r.pid !== null && r.pid !== undefined : null, proc_start_recorded: r ? Boolean(r.proc_start) : null,
      linked_client_sessions: r ? more : null, carried: r ? Boolean(r.carried_by) : null,
      checkout: r?.toplevel ? checkouts.indexOf(r.toplevel) + 1 : null, worktree: r ? Boolean(r.worktree) : null,
      prompts: s?.prompts ?? 0, captured: s?.captured ?? 0, tool_written: s?.tool_written ?? 0,
      first_row: iso(s?.first), last_row: iso(s?.last), ...clientOf(sid),
    }
  })
  return { total_own_agent: all.length, in_window: ids.length, shown_newest_first: list }
})

// ── How often the session was a guess ──
// Twice: the last days, which may hold an older build's rows, and since this build's hook was put there.
probe('tool_rows', () => ({ last_30_days: tally(SINCE), since_hook_script_made: hookMadeAt !== null && hookMadeAt > SINCE ? tally(hookMadeAt) : null }))
function tally(from) {
  const rows = nodes.filter((n) => n.m._door === 'tools' && n.at >= from)
  const res = { rows: rows.length, session_src: {}, writer_src: {}, session_set_by_echo: 0, guess_proved_wrong: 0, guess_wrong_and_writer_still_unknown: 0, writer_changed_by_echo_from: {}, still_flagged_ambiguous: 0, insert_reply_writer_src: {}, note_against_its_own_echo: { compared: 0, same_session: 0, differs_by_session_src: {}, last_difference: null } }
  for (const { m } of rows) {
    count(res.session_src, stamp(m._cc_session_src) ?? 'none')
    count(res.writer_src, stamp(m._writer_src) ?? 'none')
    if (m._cc_session_src === 'echo') res.session_set_by_echo++
    if (m._cc_session_prev !== undefined) { res.guess_proved_wrong++; if (m._writer_src !== 'echo') res.guess_wrong_and_writer_still_unknown++ }
    if (m._writer_stamped) count(res.writer_changed_by_echo_from, stamp(m._writer_stamped.src) ?? 'none')
    if (m._cc_session_ambiguous) res.still_flagged_ambiguous++
  }
  const byNode = new Map(rows.map((r) => [r.id, r.m]))
  for (const n of captured('insert')) {
    if (n.at < from) continue
    const r = replyPart(contentOf(n.id))
    count(res.insert_reply_writer_src, stamp(field(r, 'writer_src', '[a-z-]+')) ?? 'none')
    if (field(r, 'deduplicated', 'true|false') !== 'false') continue
    const m = byNode.get(field(r, 'node_id', '[0-9a-f]+'))
    if (!m || typeof m._cc_session_id !== 'string') continue
    res.note_against_its_own_echo.compared++
    if (m._cc_session_id === n.m.session_id) res.note_against_its_own_echo.same_session++
    else { count(res.note_against_its_own_echo.differs_by_session_src, stamp(m._cc_session_src) ?? 'none'); res.note_against_its_own_echo.last_difference = iso(n.at) }
  }
  return res
}

probe('field_findings', () => db.prepare("SELECT key, value FROM store_config WHERE key IN ('field_finding:call-id','field_finding:call-record','field_finding:call-echo')").all().map((r) => {
  const v = json(r.value)
  return { finding: r.key.slice('field_finding:'.length), first: iso(v.at), last: iso(v.last_at) }
}))

// ── What this shell is handed (NOT what a hook or the server is handed) ──
probe('agent_shell', () => {
  const sid = process.env.CLAUDE_CODE_SESSION_ID
  let registered = null
  if (sid) { try { registered = Boolean(db.prepare("SELECT 1 FROM session_registry WHERE session_id = ? AND agent_id = ''").get(sid)) } catch (e) { registered = `could not read ${errOf(e)}` } }
  return {
    note: 'the shell of the agent that ran this; says nothing about the value the MCP server was started with',
    CLAUDE_PID_set: Boolean(process.env.CLAUDE_PID), CLAUDE_CODE_SESSION_ID_set: Boolean(sid), session: id8(sid),
    session_is_registered: registered, session_is_the_probe_calls: sid ? (out.probe?.calls?.[0] ? id8(sid) === out.probe.calls[0].session : null) : null,
  }
})

// ── The session markers the hooks keep ──
probe('markers', () => {
  const dir = join(dirname(dbPath), 'sessions')
  const names = readdirSync(dir)
  const read = (n) => { try { return json(readFileSync(join(dir, n), 'utf8')) } catch { return {} } }
  const marks = new Map()
  for (const n of names) {
    const m = /^pid-(\d+)\.json$/.exec(n)
    if (m) { const b = read(n); if (typeof b.last_seen === 'number') marks.set(Number(m[1]), b) }
  }
  const all = [...marks.values()]
  const live = [...marks].filter(([, b]) => NOW - b.last_seen <= 900)
  const perId = new Map()
  for (const [pid, b] of marks) {
    if (NOW - b.last_seen > 86400) continue
    const s = perId.get(b.cc_session_id) ?? { files: 0, processes_exist: 0, last_seen: 0 }
    s.files++; if (alive(pid)) s.processes_exist++; s.last_seen = Math.max(s.last_seen, b.last_seen)
    perId.set(b.cc_session_id, s)
  }
  const cwds = live.map(([, b]) => String(b.cwd ?? ''))
  return {
    files: all.length, seen_15min: live.length, seen_24h: all.filter((b) => NOW - b.last_seen <= 86400).length,
    oldest: iso(all.reduce((t, b) => Math.min(t, b.last_seen), NOW)), newest: iso(all.reduce((t, b) => Math.max(t, b.last_seen), 0)),
    processes_exist: [...marks.keys()].filter((p) => alive(p)).length,
    ids_last_24h: [...perId].sort((a, b) => b[1].last_seen - a[1].last_seen).slice(0, 8).map(([sid, s]) => ({ id: id8(sid), ...s, last_seen: iso(s.last_seen) })),
    live_cwd_spellings: new Set(cwds).size, live_cwd_spellings_ignoring_case_and_slash: new Set(cwds.map((c) => c.toLowerCase().replaceAll('\\', '/').replace(/\/+$/, ''))).size,
    // One per server start: the server's parent process number, and whether a hook marked that same number.
    servers: names.map((n) => /^pid-(\d+)\.ns\.json$/.exec(n)).filter(Boolean).map((m) => ({ parent: Number(m[1]), a: read(m[0]) }))
      .sort((a, b) => (b.a.written_at ?? 0) - (a.a.written_at ?? 0)).slice(0, 6).map(({ parent, a }) => ({
        started: iso(a.written_at), server_exists: alive(a.server_pid), parent_exists: alive(parent),
        a_hook_marked_the_same_parent: marks.has(parent), that_marker_session: id8(marks.get(parent)?.cc_session_id),
      })),
  }
})

try { db?.close() } catch { /* read-only */ }
process.stdout.write(JSON.stringify(out) + '\n')
