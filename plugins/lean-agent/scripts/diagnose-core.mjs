// The logic of scripts/diagnose.mjs, as plain functions over an `io` object (no imports at all: hooks/diagnose.test.ts imports this file, and a
// hooks module may import only its own files). `collect` gathers the facts, `decide` turns them into ONE verdict with its next step, `render`
// writes the report: the verdict line first, then the facts in plain words. Paths are joined with "/" (the mod does the same).
const join = (...p) => p.join('/').replace(/\/{2,}/g, '/')


// (the order they are decided in, see decide)
export const VERDICTS = ['OLD-DESK', 'PLUGIN-DISABLED', 'LOGIN', 'PLUGIN-OLD', 'MOD-CRASHED', 'MOD-SLOW', 'MOD-BUSY', 'MOD-UNLOADED', 'MOD-NEVER-LOADED', 'NOT-DESK-FOLDER', 'SETUP-MISSING', 'NO-CAUSE-FOUND']
export const RELOAD = '/reload-plugins --force' // a Claude Code command the user types; it brought the mod back for a user (it is not in the plugin reference: docs/desk-tools-missing.md)
export const STALE_MS = 3 * 60_000 // a heartbeat older than this, in a session that is in use, says the mod stopped
export const SLOW_VERDICT_MS = 10_000 // a hook this slow (or five slow ones) is MOD-SLOW
const DESK_TOOLS = ['lean_doctor', 'lean_thread', 'lean_config', 'lean_memory'] // a slow call of one of these is a stalled desk (hooks/boundary.tsx counts the same)
export const BUSY_MS = 5_000 // a start phase or an event-loop gap this long (hooks/startup.ts) is MOD-BUSY
// 1.0.43: only records of THIS session (its id) written in the last 60 minutes count for MOD-CRASHED / MOD-SLOW / MOD-BUSY: a record of the mod from before a fix (the 1.0.40 timers
// that walked every thread folder) kept the verdict for good. Older ones are ONE "history" line (historyText) and never fail anything.
export const WINDOW_MS = 60 * 60_000
export const DESK_LABEL = 'com.lean-agent.desk' // the macOS launch agent (doctor.ts DESK_LABEL)
const SID = /^[A-Za-z0-9][A-Za-z0-9_-]{5,79}$/ // a session id (a uuid): a placeholder the skill did not fill in is not one
const SEMVER = /^\d+\.\d+\.\d+/
export const NOT_LOADED_LINE = 'lean-agent: hooks module not loaded'

// ---- small helpers -----------------------------------------------------------------------------------------------------------------
// one spelling of a path (Windows: backslashes, a drive letter in either case, a trailing slash) so folders compare
const norm = p => String(p ?? '').replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `${d.toLowerCase()}:`).replace(/(.)\/+$/, '$1')
const json = text => {
  try {
    return text == null ? null : JSON.parse(text)
  } catch {
    return null
  }
}
const pad = n => String(n).padStart(2, '0')
export const hhmm = ms => (typeof ms === 'number' && ms > 0 ? `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}` : '')
// "2026-12-01 10:02" (the machine's local time, like hhmm)
export const stamp = ms => (typeof ms === 'number' && ms > 0 ? `${new Date(ms).getFullYear()}-${pad(new Date(ms).getMonth() + 1)}-${pad(new Date(ms).getDate())} ${hhmm(ms)}` : '')
const flat = (s, n = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
// the slow records of the session grouped by what ran (`what`, else `event`): the top 3 by max time then by total time
const culpritsOf = rows => {
  const by = new Map()
  for (const r of rows) {
    const k = flat(r.what || r.event, 60)
    const ms = Number(r.ms) || 0
    const c = by.get(k) ?? { what: k, n: 0, totalMs: 0, maxMs: 0, maxAt: 0 }
    c.n++
    c.totalMs += ms
    if (ms >= c.maxMs) [c.maxMs, c.maxAt] = [ms, Number(r.ts) || 0]
    by.set(k, c)
  }
  const all = [...by.values()]
  const out = []
  for (const c of [...all.sort((a, b) => b.maxMs - a.maxMs).slice(0, 3), ...all.sort((a, b) => b.totalMs - a.totalMs).slice(0, 3)]) if (!out.includes(c)) out.push(c)
  return out.slice(0, 3)
}
const sec = ms => Math.round(ms / 100) / 10
const nice = w => w.replace(/ = (.+)$/, ' ($1)') // 'timer 10s #10 = first-turn watch' -> 'timer 10s #10 (first-turn watch)'
const culpritText = c => (c.n > 1 ? `${nice(c.what)} ${c.n} x ${sec(c.totalMs / c.n)} s` : `${nice(c.what)} ${sec(c.maxMs)} s${hhmm(c.maxAt) ? ` at ${hhmm(c.maxAt)}` : ''}`)
// The records of this session that are older than the window: ONE line, never a verdict ("14 slow hooks before 2026-12-01 10:02, last: timer 10s #10 (first-turn watch): not counted"). '' = none.
export function historyText(m) {
  const h = m?.history
  if (!h) return ''
  const before = `before ${stamp(m.window.since)}`
  const parts = []
  if (h.slow) parts.push(`${h.slow} slow hook${h.slow === 1 ? '' : 's'} ${before}, last: ${nice(h.lastSlow)}`)
  if (h.errors) parts.push(`${h.errors} error${h.errors === 1 ? '' : 's'} ${before}, last: ${h.lastError}`)
  if (h.undated) parts.push(`${h.undated} more in the heartbeat's own count (no time to judge them by)`)
  return parts.length ? `${parts.join('; ')}: not counted` : ''
}
const windowMin = m => Math.round((m?.window?.ms ?? WINDOW_MS) / 60_000)
const HEAVY = /worktrees|prune-worktrees|cleanup|selftest|export|check/i
const slowNext = what =>
  /^timer /i.test(what)
    ? `a desk timer is slow: type ${RELOAD} in this session and send ~/.lean-agent/logs/mod-errors.jsonl with your feedback`
    : HEAVY.test(what)
      ? `run the worktree analysis as a job: ask the desk "show the worktrees" (it starts a job and answers at once), then "show job". If it still stalls, type ${RELOAD} in this session`
      : `type ${RELOAD} in this session`
const firstLine = s => flat(String(s ?? '').split('\n').find(l => l.trim()) ?? '', 160)
const shortId = s => String(s).slice(0, 8)
export function compareVersions(a, b) {
  const x = String(a).split('-')[0].split('.').map(Number)
  const y = String(b).split('-')[0].split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0) ? -1 : 1
  return 0
}
const highest = list => list.filter(v => typeof v === 'string' && SEMVER.test(v)).sort(compareVersions).pop() ?? ''
const isLean = id => String(id).split('@')[0] === 'lean-agent'
// a ms time from a number (ms or s) or a date string; 0 = none
const toMs = v => {
  if (typeof v === 'number' && v > 0) return v < 1e11 ? v * 1000 : v
  if (typeof v === 'string' && v.trim()) {
    const t = Date.parse(v)
    return Number.isFinite(t) ? t : 0
  }
  return 0
}

// ---- the facts ---------------------------------------------------------------------------------------------------------------------
// ctx: { io, home, cwd, env, root, sid (argument), platform, now }
export function collect(ctx) {
  const { io, home, cwd, env, root } = ctx
  const now = ctx.now ?? Date.now()
  const configDir = (env.CLAUDE_CONFIG_DIR || '').trim() || join(home, '.claude')
  const lean = join(home, '.lean-agent')
  const desk = join(home, 'lean-agent-desk')
  const deskReal = norm(io.real(desk))
  const cwdReal = norm(io.real(cwd))
  const f = { now, cwd, cwdReal, desk, deskReal }
  f.deskExists = io.exists(desk)
  f.inDesk = cwdReal === deskReal || cwdReal.startsWith(`${deskReal}/`)
  // the plugin folder this check lives in is the one the session loaded when it sits in the plugin cache (a dev copy or a repo checkout does not)
  f.rootInCache = norm(root).startsWith(`${norm(configDir)}/plugins/`)

  // this session's id: the skill's argument, then the environment, then (a guess) the newest session file of this folder
  const sid = { id: '', source: '' }
  const given = (ctx.sid || '').trim()
  const envSid = (env.CLAUDE_CODE_SESSION_ID || env.CLAUDE_SESSION_ID || '').trim()
  if (SID.test(given)) Object.assign(sid, { id: given, source: 'the argument the skill passed' })
  else if (SID.test(envSid)) Object.assign(sid, { id: envSid, source: 'the environment (CLAUDE_CODE_SESSION_ID)' })
  else {
    const guess = io.newestSession(join(configDir, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-')))
    if (guess && SID.test(guess)) Object.assign(sid, { id: guess, source: 'a guess: the newest session file of this folder', guess: true })
  }
  f.sid = sid

  // the desk records: the old desk (hooks/olddesk.ts), and the current desk (desk.json)
  const old = json(io.read(join(lean, 'desk', 'old-desk.json')))
  f.oldDesk = old && typeof old === 'object' && typeof old.sid === 'string' ? old : null
  const cur = json(io.read(join(lean, 'desk.json')))
  f.currentDesk = cur && typeof cur === 'object' && typeof cur.sid === 'string' && cur.sid ? cur : null
  // only the record Restart desk wrote makes a session the OLD desk. desk.json is written by the mod's hooks module alone: a NEW desk whose
  // module is not loaded leaves it naming the previous desk, so it is a fact (render), never a verdict
  f.isOldDesk = !!(sid.id && f.oldDesk && f.oldDesk.sid === sid.id)
  f.deskJsonOther = !!(sid.id && !sid.guess && f.inDesk && f.currentDesk && f.currentDesk.sid !== sid.id && !f.isOldDesk)
  f.replacedAtMs = f.oldDesk && f.oldDesk.sid === sid.id && typeof f.oldDesk.restartedAt === 'number' ? f.oldDesk.restartedAt : typeof f.currentDesk?.startedAt === 'number' ? f.currentDesk.startedAt : 0

  // the mod's own traces for this session: its heartbeat (hooks/heartbeat.ts) and its error log (hooks/modlog.ts)
  const hbRaw = sid.id && !sid.guess ? json(io.read(join(lean, 'heartbeat', `${sid.id}.json`))) : null
  const hb = hbRaw && typeof hbRaw === 'object' && typeof hbRaw.ts === 'number' ? hbRaw : null
  f.heartbeat = hb
    ? { ts: hb.ts, role: String(hb.role ?? ''), version: String(hb.version ?? ''), lastEvent: flat(hb.lastEvent, 40), errors: Number(hb.errors) || 0, lastError: flat(hb.lastError, 160), slow: { n: Number(hb.slow?.n) || 0, maxMs: Number(hb.slow?.maxMs) || 0, last: flat(hb.slow?.last, 60) } }
    : null
  const logRows = []
  if (sid.id && !sid.guess)
    for (const line of String(io.read(join(lean, 'logs', 'mod-errors.jsonl')) ?? '').split('\n')) {
      const r = line.trim() ? json(line) : null
      if (r && typeof r === 'object' && r.sid === sid.id) logRows.push(r)
    }
  const winStart = now - WINDOW_MS
  const recent = r => (Number(r.ts) || 0) >= winStart // (a record without a time is old)
  const errsAll = logRows.filter(r => r.kind === 'error')
  // (a DESK tool (lean_doctor, lean_thread, lean_config, lean_memory) counts when it held the desk for 10 s or more: since 1.0.41 none runs a heavy step itself, it starts a job; a thread's lean_run / lean_review may run long on purpose)
  const slowsAll = logRows.filter(r => r.kind === 'slow' && (r.tool ? DESK_TOOLS.includes(String(r.tool)) && (Number(r.ms) || 0) >= SLOW_VERDICT_MS : !/^(tool\.call|session\.compact|command\.run)/.test(String(r.event))))
  const errs = errsAll.filter(recent)
  const slows = slowsAll.filter(recent)
  const oldErrs = errsAll.filter(r => !recent(r))
  const oldSlows = slowsAll.filter(r => !recent(r))
  const lastErr = errs.at(-1)
  // the heartbeat's own counters (hooks/heartbeat.ts) are for the whole session and carry no time of any record: they never count for a verdict, they only say how many records the log does not show
  const hbSlow = f.heartbeat?.slow.n ?? 0
  const hbErrors = f.heartbeat?.errors ?? 0
  f.modLog = {
    errors: errs.length,
    last: lastErr ? { ts: Number(lastErr.ts) || 0, event: flat(lastErr.event, 60), message: flat(lastErr.message, 160) } : null,
    slow: slows.length,
    slowestMs: Math.max(0, ...slows.map(r => Number(r.ms) || 0)),
    culprits: culpritsOf(slows),
    slowLast: slows.at(-1) ? `${flat(slows.at(-1).event, 40)} ${Math.round((Number(slows.at(-1).ms) || 0) / 100) / 10} s` : '',
    window: { ms: WINDOW_MS, since: winStart },
    // what is not counted: this session's older records (with the last culprit), and the heartbeat's count beyond what the log shows (no time to judge it by)
    history: {
      slow: oldSlows.length,
      errors: oldErrs.length,
      lastSlow: oldSlows.at(-1) ? flat(oldSlows.at(-1).what || oldSlows.at(-1).event, 60) : '',
      lastError: oldErrs.at(-1) ? flat(oldErrs.at(-1).event, 60) : '',
      culprits: culpritsOf(oldSlows),
      undated: Math.max(0, hbSlow - logRows.filter(r => r.kind === 'slow').length) + Math.max(0, hbErrors - errsAll.length),
    },
  }
  // how long the mod's start took and the longest gap of its event loop (hooks/startup.ts: logs/startup.json, the last 20 sessions)
  const startupFile = json(io.read(join(lean, 'logs', 'startup.json')))
  const st = sid.id && !sid.guess && Array.isArray(startupFile?.sessions) ? startupFile.sessions.find(s => s && s.sid === sid.id) : null
  f.startup = null
  if (st && typeof st === 'object') {
    const phases = Object.entries(st.phases && typeof st.phases === 'object' ? st.phases : {}).filter(([, v]) => typeof v === 'number').sort((a, b) => b[1] - a[1])
    f.startup = { at: Number(st.at) || 0, phase: phases[0] ? { name: flat(phases[0][0], 80), ms: phases[0][1] } : null, loopGapMs: Number(st.maxLoopGapMs) || 0, loopGapAt: Number(st.maxLoopGapAt) || 0, worktrees: Number(st.worktrees) || 0 }
    // the window applies here too: a start step is as old as the session's start, a gap as old as its time (no time = the start's)
    f.startup.phaseRecent = f.startup.at >= winStart
    f.startup.gapRecent = (f.startup.loopGapAt || f.startup.at) >= winStart
  }
  // is the session in use now? this check runs inside it (the environment names it), or its transcript was written lately
  const transcript = sid.id && !sid.guess && io.mtime ? io.mtime(join(configDir, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'), `${sid.id}.jsonl`)) : 0
  f.inUse = !!(sid.id && !sid.guess && ((envSid && envSid === sid.id) || (transcript > 0 && now - transcript < 10 * 60_000)))
  f.inThreadFolder = f.cwdReal.includes('/.lean-agent/threads/')
  f.handover = io.exists(join(lean, 'desk', 'handover.md'))

  // login
  const login = { state: 'unknown', text: '' }
  const r = io.run(['claude', 'auth', 'status'])
  if (!r) {
    const cred = io.exists(join(configDir, '.credentials.json'))
    login.text = `the claude command was not found on PATH, so the login could not be asked${cred ? ' (a credentials file exists)' : ''}`
  } else {
    const j = json(r.stdout)
    if (j && typeof j === 'object' && typeof j.loggedIn === 'boolean') {
      const exp = toMs(j.loginExpiresAt)
      if (!j.loggedIn) Object.assign(login, { state: 'not-logged-in', text: 'claude auth status says: not logged in' })
      // (loggedIn true with a past loginExpiresAt is shown, not judged: a token usually refreshes on use, and an API key or cloud login has none)
      else Object.assign(login, { state: 'logged-in', text: `logged in${j.authMethod ? ` (${flat(j.authMethod, 30)})` : ''}${exp ? `, ${exp < now ? 'login time' : 'valid until'} ${new Date(exp).toISOString().slice(0, 16).replace('T', ' ')} UTC${exp < now ? ' (passed; claude auth status still says logged in)' : ''}` : ''}` })
    } else if (r.code !== 0 && /not logged in|expired/i.test(`${r.stdout} ${r.stderr}`)) {
      Object.assign(login, { state: /expired/i.test(`${r.stdout} ${r.stderr}`) ? 'expired' : 'not-logged-in', text: `claude auth status: ${firstLine(r.stderr || r.stdout)}` })
    } else login.text = `claude auth status gave no answer I could read (${r.code !== 0 ? `exit ${r.code}: ` : ''}${firstLine(r.stderr || r.stdout) || 'empty'})`
  }
  f.login = login

  // node: the `node` the background jobs (scripts/job.mjs) are started with needs type stripping: 22.6 or newer (22.18+ without a flag)
  const nr = io.run(['node', '--version'])
  const nm = nr && nr.code === 0 ? /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(nr.stdout).trim()) : null
  f.node = !nr ? { state: 'missing', text: '' } : nm ? { state: Number(nm[1]) > 22 || (Number(nm[1]) === 22 && Number(nm[2]) >= 6) ? 'ok' : 'old', text: `v${nm[1]}.${nm[2]}.${nm[3]}`, flag: Number(nm[1]) === 22 && Number(nm[2]) < 18 } : { state: 'unknown', text: firstLine(nr.stderr || nr.stdout) || `exit ${nr.code}` }

  // the plugin: installed version and enabled / disabled (claude plugin list --json; else the registry and settings files)
  const plugin = { source: 'none', installed: null, version: '', enabled: null, expected: '', disabledBy: [] }
  plugin.expected = (() => {
    const v = json(io.read(join(root, '.claude-plugin', 'plugin.json')))?.version
    return typeof v === 'string' && SEMVER.test(v) ? v : ''
  })()
  const pl = io.run(['claude', 'plugin', 'list', '--json'])
  const rows = pl && pl.code === 0 ? json(pl.stdout) : null
  if (Array.isArray(rows)) {
    const mine = rows.filter(x => x && isLean(x.id))
    plugin.source = 'claude plugin list'
    plugin.installed = mine.length > 0
    plugin.version = highest(mine.map(x => x.version))
    if (mine.length) plugin.enabled = mine.some(x => x.enabled !== false)
  } else {
    const reg = json(io.read(join(configDir, 'plugins', 'installed_plugins.json')))
    const plugins = reg && typeof reg.plugins === 'object' && reg.plugins ? reg.plugins : reg && typeof reg === 'object' ? reg : {}
    const versions = []
    let any = false
    for (const [k, list] of Object.entries(plugins)) {
      if (!isLean(k)) continue
      any = true
      for (const e of Array.isArray(list) ? list : [list]) if (typeof e?.version === 'string') versions.push(e.version)
    }
    if (reg) {
      plugin.source = 'the plugin registry file'
      plugin.installed = any
      plugin.version = highest(versions)
    }
  }
  // enabledPlugins in the settings files (a project or local file that switches it off beats the user's list)
  const settings = [
    [join(configDir, 'settings.json'), 'user'],
    [join(desk, '.claude', 'settings.json'), 'desk project'],
    [join(desk, '.claude', 'settings.local.json'), 'desk local'],
    [join(cwd, '.claude', 'settings.json'), 'this folder'],
    [join(cwd, '.claude', 'settings.local.json'), 'this folder local'],
  ]
  const seenFiles = new Set()
  for (const [file, label] of settings) {
    if (seenFiles.has(file)) continue // a session in the desk folder: its folder's file is the desk's
    seenFiles.add(file)
    const ep = json(io.read(file))?.enabledPlugins
    if (!ep || typeof ep !== 'object') continue
    for (const [k, v] of Object.entries(ep)) {
      if (!isLean(k)) continue
      if (v === false) {
        plugin.disabledBy.push(label)
        if (label !== 'user' || plugin.source !== 'claude plugin list') plugin.enabled = false
      } else if (v === true && plugin.enabled === null && !plugin.disabledBy.length) plugin.enabled = true
    }
  }
  f.plugin = plugin

  // what /lean-agent-setup checks: desk folder, trust by real path, opener script, launch agent (macOS)
  const claudeJson = json(io.read(join(home, '.claude.json')))
  const proj = claudeJson && typeof claudeJson.projects === 'object' && claudeJson.projects ? claudeJson.projects : {}
  const trusted = Object.entries(proj).some(([k, v]) => (norm(k) === deskReal || norm(k) === norm(desk)) && v?.hasTrustDialogAccepted === true)
  const installedSh = io.read(join(lean, 'bin', 'open-desk.sh'))
  const shipped = io.read(join(root, 'opener', 'open-desk.sh'))
  const mac = ctx.platform === 'darwin'
  f.setup = {
    trusted: f.deskExists ? trusted : null,
    opener: installedSh === null ? 'missing' : shipped !== null && installedSh !== shipped ? 'differs' : 'current',
    mac,
    launchAgent: mac ? io.exists(join(home, 'Library', 'LaunchAgents', `${DESK_LABEL}.plist`)) : null,
  }
  return f
}

// ---- the verdict -------------------------------------------------------------------------------------------------------------------
// One of VERDICTS with its exact next step. The order is the order of likelihood to make the tools vanish: a session that was replaced, a plugin
// that is off, a login that cannot answer the flag check, a plugin older than the one installed, then what the mod itself left behind (its errors,
// a hook that ran long, a heartbeat that stopped, no heartbeat at all), a folder that is not the desk, a setup that is missing.
export function decide(f) {
  const at = hhmm(f.replacedAtMs)
  if (f.isOldDesk)
    return {
      verdict: 'OLD-DESK',
      text: `this session is the OLD desk, replaced${at ? ` at ${at}` : ''} by a newer desk. Next: continue in the newest session of ~/lean-agent-desk (the app's session list); what you type here is not seen by the new desk.`,
    }
  if (f.plugin.installed && f.plugin.enabled === false)
    return {
      verdict: 'PLUGIN-DISABLED',
      text: `the lean-agent plugin is installed${f.plugin.version ? ` (${f.plugin.version})` : ''} but switched off${f.plugin.disabledBy.length ? ` (${f.plugin.disabledBy.join(', ')} settings)` : ''}. Next: run \`claude plugin enable lean-agent\` in a terminal, then type /reload-plugins here (or open the desk again).`,
    }
  if (f.login.state === 'expired' || f.login.state === 'not-logged-in')
    return {
      verdict: 'LOGIN',
      text: `${f.login.text}. The mod's flag check cannot answer without a login, so its hooks module is not loaded and the desk tools are missing. Next: run \`claude auth login\` in a terminal, then send one more message in this session (the module loads at the next turn start).`,
    }
  if (f.plugin.version && f.plugin.expected && f.rootInCache) {
    const c = compareVersions(f.plugin.version, f.plugin.expected)
    if (c > 0)
      return {
        verdict: 'PLUGIN-OLD',
        text: `this session loaded lean-agent ${f.plugin.expected}, but ${f.plugin.version} is installed. Next: close this session and open the desk again (press Open desk in /lean-agent, or the app's session list), so it loads ${f.plugin.version}.`,
      }
    if (c < 0)
      return {
        verdict: 'PLUGIN-OLD',
        text: `lean-agent ${f.plugin.version} is installed, older than this copy (${f.plugin.expected}). Next: run \`claude plugin update lean-agent\` in a terminal, then close this session and open the desk again.`,
      }
  }
  // the mod's own traces (desk and thread folders only: a plain session never writes a heartbeat). After the causes OUTSIDE the mod above, before the folder.
  if (f.inDesk || f.inThreadFolder) {
    const m = f.modLog
    const where = f.inDesk ? 'the desk' : 'this thread'
    if (m.errors > 0)
      return {
        verdict: 'MOD-CRASHED',
        text: `the mod threw ${m.errors} error${m.errors === 1 ? '' : 's'} in this session in the last ${windowMin(m)} min${m.last ? `; the last at ${hhmm(m.last.ts) || '?'} in ${m.last.event}: ${m.last.message}` : ''}. Next: type ${RELOAD} in this session; send ~/.lean-agent/logs/mod-errors.jsonl with your feedback (it holds no file contents).`,
      }
    if (m.slowestMs >= SLOW_VERDICT_MS || m.slow >= 5)
      return {
        verdict: 'MOD-SLOW',
        text: m.culprits?.length
          ? `a lean-agent step ran for ${sec(m.slowestMs)} s: ${nice(m.culprits[0].what)}. ${m.slow} slow step${m.slow === 1 ? '' : 's'} in this session (last ${windowMin(m)} min); the worst: ${m.culprits.map(culpritText).join('; ')}: a step that long can stall ${where}'s tools and pane. Next: ${slowNext(m.culprits[0].what)}; send ~/.lean-agent/logs/mod-errors.jsonl with your feedback (it holds no file contents).`
          : `a lean-agent step ran for ${sec(m.slowestMs)} s (${m.slow} slow step${m.slow === 1 ? '' : 's'} in this session (last ${windowMin(m)} min)${m.slowLast ? `, the last: ${m.slowLast}` : ''}): a step that long can stall ${where}'s tools and pane. Next: type ${RELOAD} in this session; send ~/.lean-agent/logs/mod-errors.jsonl with your feedback (it holds no file contents).`,
      }
    const b = f.startup
    const gapBusy = !!b && b.gapRecent !== false && b.loopGapMs > BUSY_MS // (older than the window: history, not a verdict)
    const phaseBusy = !!b && b.phaseRecent !== false && !!b.phase && b.phase.ms > BUSY_MS
    if (b && (gapBusy || phaseBusy)) {
      const gap = gapBusy && b.loopGapMs >= (phaseBusy ? b.phase.ms : 0)
      const ms = gap ? b.loopGapMs : b.phase.ms
      return {
        verdict: 'MOD-BUSY',
        text: `the mod was blocked for ${Math.round(ms / 100) / 10} s at ${hhmm(gap ? b.loopGapAt : b.at) || '?'}: ${gap ? 'its event loop did not answer (a 1 s tick came late)' : `its start step "${b.phase.name}" took that long`}${b.worktrees ? `; ${b.worktrees} worktrees are registered` : ''}. A mod that is busy cannot answer the app's own calls (it reconciles the tool servers when it warms a session), so the app may have dropped it. Next: type ${RELOAD} in this session; send ~/.lean-agent/logs/startup.json with your feedback (it holds no file contents); if worktrees are many, type 'show the worktrees'.`,
      }
    }
    if (f.heartbeat && f.inUse && f.now - f.heartbeat.ts > STALE_MS)
      return {
        verdict: 'MOD-UNLOADED',
        text: `the mod ran here until ${hhmm(f.heartbeat.ts)} and then stopped without the session ending: Claude Code turned the plugin's hooks module off in this process (its own flag check or login). Next: run \`claude auth status\` in a terminal; type ${RELOAD} in this session; if the tools do not come back, send one more message (the module loads again at a turn start); if they still do not, open a new session in ~/lean-agent-desk (${f.handover ? 'the handover is ready' : f.currentDesk ? `the desk record names session ${shortId(f.currentDesk.sid)}` : 'no handover is waiting'}).`,
      }
    if (!f.heartbeat && f.inUse && f.plugin.installed !== false && f.plugin.enabled !== false)
      return {
        verdict: 'MOD-NEVER-LOADED',
        text: `the mod never started in this session (no heartbeat file for it): look for the "${NOT_LOADED_LINE}" line at the top of the session. Next: type ${RELOAD} in this session; if the tools do not come back, send one more message, then open a new session in ~/lean-agent-desk.`,
      }
  }
  if (!f.inDesk)
    return {
      verdict: 'NOT-DESK-FOLDER',
      text: `this session runs in ${f.cwd}${f.cwdReal.includes('/.lean-agent/threads/') ? ' (a thread folder: a thread has the thread tools, never the desk\'s)' : ''}, not in the desk folder ~/lean-agent-desk, so it never gets the desk tools. Next: start a NEW session in ~/lean-agent-desk (the app's new session, or press Open desk in /lean-agent).`,
    }
  const missing = []
  if (!f.deskExists) missing.push('the desk folder ~/lean-agent-desk does not exist')
  else if (f.setup.trusted === false) missing.push('the desk folder is not trusted')
  if (f.setup.opener !== 'current') missing.push(`the login opener script is ${f.setup.opener}`)
  if (f.setup.mac && f.setup.launchAgent === false) missing.push('the login launch agent is not installed')
  if (missing.length)
    return {
      verdict: 'SETUP-MISSING',
      text: `${missing.join('; ')}. Next: type /lean-agent-setup in this session (check and fix, any session); if that command is unknown, the hooks module is not loaded (see the last line below).`,
    }
  // older records of this session are named, never judged: the culprits that ran before the window are told as such (a fixed handler's old records must not keep a verdict alive)
  const m = f.modLog
  const old = historyText(m)
  const oldNames = (m?.history?.culprits ?? []).map(culpritText).join('; ')
  return {
    verdict: 'NO-CAUSE-FOUND',
    text: `nothing wrong was found from outside${old ? ` (older records of this session do not count, only the last ${windowMin(m)} min: ${old}${oldNames ? `; the worst of them: ${oldNames}, all older than the window` : ''})` : ''}. Next: send one more message in this session (the hooks module loads at the next turn start); run \`claude auth status\` in a terminal; type /lean-agent-setup.`,
  }
}

// ---- the report --------------------------------------------------------------------------------------------------------------------
export function render(f, d) {
  const out = [`${d.verdict}: ${d.text}`]
  out.push(`folder: ${f.cwd} is ${f.inDesk ? 'inside' : 'NOT inside'} the desk folder ~/lean-agent-desk (${f.deskReal})${f.deskExists ? '' : '; that folder does not exist'}`)
  out.push(`session: ${f.sid.id ? `${f.sid.id} (from ${f.sid.source})` : 'its id is not known (no argument, no CLAUDE_CODE_SESSION_ID, no session file found)'}`)
  const o = f.oldDesk
  out.push(
    o
      ? `old desk record: session ${shortId(o.sid)}${o.title ? ` '${flat(o.title, 60)}'` : ''}, replaced at ${hhmm(o.restartedAt) || '?'}${o.closedAt ? `, closed at ${hhmm(o.closedAt)} (${o.how || 'stopped'})` : ', not closed'}${o.sid === f.sid.id ? '; THIS session' : '; another session'}`
      : 'old desk record: none (Restart desk never ran, or its record ended)',
  )
  out.push(
    `current desk (desk.json): ${f.currentDesk ? `${shortId(f.currentDesk.sid)}${f.currentDesk.sid === f.sid.id ? ' (this session)' : ''}` : 'not recorded'}${f.deskJsonOther ? '; it names another session than this one. Only the mod writes it, so a desk whose hooks module is not loaded leaves it as it was: that alone does not make this the old desk' : ''}`,
  )
  if (f.plugin.version && f.plugin.expected && !f.rootInCache && compareVersions(f.plugin.version, f.plugin.expected) !== 0) out.push(`note this copy of the check (${f.plugin.expected}) is not in the plugin cache (a dev copy?): its version is not compared with the installed ${f.plugin.version}`)
  out.push(`login: ${f.login.state === 'unknown' ? `unknown: ${f.login.text}` : f.login.text}`)
  const nd = f.node ?? { state: 'unknown', text: '' }
  out.push(
    nd.state === 'ok'
      ? `node: ${nd.text}${nd.flag ? ' (background jobs restart themselves with a flag; node 22.18 or newer needs none)' : ''}`
      : nd.state === 'old'
        ? `node: ${nd.text} is too old for the background jobs (worktrees, cleanup, selftest): install Node 22.18 or newer`
        : nd.state === 'missing'
          ? 'node: not found on the PATH: background jobs (worktrees, cleanup, selftest) need it: install Node 22.18 or newer'
          : `node: unknown (${nd.text}): background jobs need Node 22.6 or newer`,
  )
  const p = f.plugin
  out.push(
    `plugin: ${p.installed === null ? `could not be read (${p.source})` : p.installed ? `lean-agent ${p.version || '(version unknown)'} installed, ${p.enabled === false ? `DISABLED${p.disabledBy.length ? ` by ${p.disabledBy.join(', ')} settings` : ''}` : p.enabled ? 'enabled' : 'enabled state unknown'}` : 'lean-agent is not in the registry (a dev copy loaded by folder?)'} (from ${p.source}); this copy of the check is ${p.expected || 'of unknown version'}`,
  )
  const hb = f.heartbeat
  const m = f.modLog
  out.push(
    `mod: ${hb ? `${f.now - hb.ts <= STALE_MS ? 'ALIVE' : 'NOT ALIVE'}: heartbeat at ${hhmm(hb.ts)} (${Math.max(0, Math.round((f.now - hb.ts) / 60_000))} min ago; ${hb.role || 'role ?'}, version ${hb.version || '?'}, last hook ${hb.lastEvent || '?'})` : f.sid.id && !f.sid.guess ? 'no heartbeat file for this session' : 'heartbeat not looked at (the session id is not known for sure)'}; ${m.errors} error${m.errors === 1 ? '' : 's'} in the mod's log${m.last ? ` (last: ${m.last.event}: ${m.last.message})` : ''}; ${m.slow} slow hook${m.slow === 1 ? '' : 's'}${m.slow ? ` (slowest ${Math.round(m.slowestMs / 100) / 10} s)` : ''}; the session is ${f.inUse ? 'in use' : 'not shown to be in use'}`,
  )
  // 1.0.43: what the verdicts counted, and what they did not (the selftest's diagnose row repeats these two lines)
  out.push(`counted: this session's records since ${stamp(m.window.since)} (the last ${windowMin(m)} min): ${m.errors} error${m.errors === 1 ? '' : 's'}, ${m.slow} slow hook${m.slow === 1 ? '' : 's'}`)
  const hist = historyText(m)
  if (hist) out.push(`history: ${hist}`)
  const su = f.startup
  out.push(
    su
      ? `start: the slowest step ${su.phase ? `"${su.phase.name}" ${Math.round(su.phase.ms / 100) / 10} s` : 'was under 50 ms'}; longest event-loop gap ${Math.round(su.loopGapMs / 100) / 10} s${su.loopGapMs && su.loopGapAt ? ` at ${hhmm(su.loopGapAt)}` : ''}; ${su.worktrees} worktrees registered`
      : 'start: no record for this session in logs/startup.json',
  )
  const s = f.setup
  out.push(
    `setup: desk folder ${f.deskExists ? 'exists' : 'MISSING'}, ${s.trusted === null ? 'trust not checked' : s.trusted ? 'trusted' : 'NOT trusted'}; opener script ${s.opener}; launch agent ${s.mac ? (s.launchAgent ? 'installed' : 'MISSING') : 'not needed (not macOS)'}`,
  )
  out.push(
    `not visible from here: whether the engine loaded the hooks module in the live session. Look at the top of the session for the line "${NOT_LOADED_LINE}: ..." (for example "hooks modules are turned off for installed plugins in this process: this wake's flag fetch has not answered the rollout switch"): it means the login or the network blocks the flag check, and the module loads at a turn start once it answers.`,
  )
  return out
}

export function diagnose(ctx) {
  const f = collect(ctx)
  const d = decide(f)
  return { facts: f, decision: d, lines: render(f, d) }
}

