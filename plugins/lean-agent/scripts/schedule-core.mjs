// The scheduler's pure core (docs/schedule.md): parsing a time, the next / latest slot across DST, which slot is due (a missed run runs ONCE), the minimal
// environment of a scheduled script, the report path of a run's output, and the runner that executes one command with a timeout and capped tails.
// Plain functions, time and spawn injected: the mod (hooks/schedule.ts), scripts/schedule-run.mjs and the specs share them. No imports of the mod.

export const MIN_EVERY_MIN = 15
export const MAX_EVERY_MIN = 7 * 24 * 60
export const MAX_ARGS = 400
export const TAIL_BYTES = 4000 // what a run record keeps of each stream
export const KEEP_BYTES = 1_000_000 // what the runner holds of each stream while it runs (the report line is searched here)
export const DEFAULT_TIMEOUT_MIN = 10
export const FAILS_TO_PAUSE = 3

// ---- parsing ----------------------------------------------------------------------------------------------------------------------------------------
// `--daily HH:MM` | `--every 90m|6h` , and for a script `--args "text"`. Anything else is refused (no guessing).
export function parseSpec(text, { every = false, args = false } = {}) {
  const s = String(text ?? '').trim()
  if (!s) return { ok: false, why: 'no time given: --daily HH:MM' + (every ? ' or --every 6h' : '') }
  const toks = []
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g
  let m
  while ((m = re.exec(s))) toks.push({ v: m[1] ?? m[2] ?? m[3], q: m[3] === undefined })
  let when = null
  let argv = ''
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    const val = toks[i + 1]
    if (t.q) return { ok: false, why: `unexpected quoted text "${t.v}"` }
    if (t.v === '--daily') {
      const g = val && /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(val.v)
      if (!g || val.q) return { ok: false, why: `--daily needs HH:MM (00:00 to 23:59), got ${val ? val.v : 'nothing'}` }
      if (when) return { ok: false, why: 'give one time only' }
      when = { kind: 'daily', h: Number(g[1]), m: Number(g[2]) }
      i++
    } else if (t.v === '--every' && every) {
      const g = val && !val.q && /^(\d{1,4})([mh])$/.exec(val.v)
      const min = g ? Number(g[1]) * (g[2] === 'h' ? 60 : 1) : 0
      if (!g || min < MIN_EVERY_MIN || min > MAX_EVERY_MIN) return { ok: false, why: `--every needs 15m to 168h (like 90m or 6h), got ${val ? val.v : 'nothing'}` }
      if (when) return { ok: false, why: 'give one time only' }
      when = { kind: 'every', minutes: min }
      i++
    } else if (t.v === '--args' && args) {
      if (!val) return { ok: false, why: '--args needs its text in quotes' }
      if (/[\x00-\x1f\x7f]/.test(val.v)) return { ok: false, why: '--args must be one line' }
      if (val.v.length > MAX_ARGS) return { ok: false, why: `--args is longer than ${MAX_ARGS} characters` }
      argv = val.v.trim()
      i++
    } else return { ok: false, why: `unknown part "${t.v}" (use --daily HH:MM${every ? ' | --every 6h' : ''}${args ? ' [--args "..."]' : ''})` }
  }
  if (!when) return { ok: false, why: 'no time given: --daily HH:MM' + (every ? ' or --every 6h' : '') }
  return { ok: true, when, args: argv }
}
export const whenText = w => (w.kind === 'daily' ? `daily ${String(w.h).padStart(2, '0')}:${String(w.m).padStart(2, '0')}` : `every ${w.minutes % 60 === 0 ? `${w.minutes / 60}h` : `${w.minutes}m`}`)

// ---- time zones -------------------------------------------------------------------------------------------------------------------------------------
const fmts = new Map()
function parts(tz, t) {
  let f = fmts.get(tz)
  if (!f) fmts.set(tz, (f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })))
  const o = {}
  for (const p of f.formatToParts(new Date(t))) if (p.type !== 'literal') o[p.type] = Number(p.value)
  return o
}
// the zone's offset from UTC at instant t, in ms (the wall clock minus UTC); tz '' = the process's own zone
export function offsetAt(tz, t) {
  if (!tz) return -new Date(t).getTimezoneOffset() * 60_000
  const p = parts(tz, t)
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000
}
export const ymdAt = (tz, t) => {
  if (!tz) { const d = new Date(t); return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() } }
  const p = parts(tz, t)
  return { y: p.year, m: p.month, d: p.day }
}
// the instant of a wall-clock time in a zone. Ambiguous (the hour that repeats when the clocks go back): the FIRST one. Missing (the hour that
// is skipped when they go forward): the same wall time shifted by the gap, so it still happens once that day, right after the gap.
export function zonedTime(tz, y, mo, d, h, mi) {
  const wall = Date.UTC(y, mo - 1, d, h, mi)
  const before = offsetAt(tz, wall - 86_400_000)
  const after = offsetAt(tz, wall + 86_400_000)
  const ok = [...new Set([before, after])].map(o => wall - o).filter(t => offsetAt(tz, t) === wall - t).sort((a, b) => a - b)
  return ok.length ? ok[0] : wall - before
}
const slotOnDay = (tz, ymd, w) => zonedTime(tz, ymd.y, ymd.m, ymd.d, w.h, w.m)
const addDays = (ymd, n) => { const t = new Date(Date.UTC(ymd.y, ymd.m - 1, ymd.d + n)); return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() } }

// the newest slot at or before `now` (null for an interval: its slots start at `since`)
export function latestSlot(w, now, tz = '', since = 0) {
  if (w.kind === 'every') {
    const step = w.minutes * 60_000
    return now < since ? null : since + Math.floor((now - since) / step) * step
  }
  const today = ymdAt(tz, now)
  for (let back = 0; back < 3; back++) {
    const t = slotOnDay(tz, addDays(today, -back), w)
    if (t <= now) return t
  }
  return null
}
// the first slot after `now`
export function nextRun(w, now, tz = '', since = 0) {
  if (w.kind === 'every') {
    const step = w.minutes * 60_000
    return now < since + step ? since + step : since + (Math.floor((now - since) / step) + 1) * step
  }
  const today = ymdAt(tz, now)
  for (let ahead = 0; ahead < 3; ahead++) {
    const t = slotOnDay(tz, addDays(today, ahead), w)
    if (t > now) return t
  }
  return slotOnDay(tz, addDays(today, 3), w)
}
// The slot that is due: the newest slot that has passed and is newer than the last one handled (run, skipped or failed) and than the moment the
// schedule was confirmed. Several missed slots are ONE due slot: a missed run runs once at the next wake, never once per missed day.
export function dueSlot(w, now, last, since, tz = '') {
  const s = latestSlot(w, now, tz, since)
  return s !== null && s > Math.max(last || 0, since || 0) ? s : null
}

// ---- the environment ----------------------------------------------------------------------------------------------------------------------------------
// The default PATH of a scheduled script and of the worktree setup step (1.0.59): the Homebrew folders (macOS; on other systems they simply do not
// exist), then the system ones, then the absolute folders of the inherited PATH that are not in it yet. Only absolute folders, no empty entry.
export const DEFAULT_PATH = '/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin'
export const cleanPath = s => [...new Set(String(s ?? '').split(':').filter(d => d.startsWith('/') && !/[\0\n]/.test(d)))].join(':')
export const basePath = inherited => cleanPath(`${DEFAULT_PATH}:${inherited ?? ''}`)
// a configured PATH (schedule.env, hooks.worktreeCreatedEnv) replaces the base; "$PATH" / "${PATH}" in it stands for the base; nothing usable left: the base
export const pathFrom = (configured, base) => (typeof configured !== 'string' ? base : cleanPath(configured.replace(/\$\{PATH\}|\$PATH\b/g, () => base)) || base)

// PATH, HOME, LANG, TZ and the variables the user set for this schedule in config: nothing else. `parent` is read only for those four names.
// PATH: the base above, or the schedule's own PATH (pathFrom); HOME, LANG and TZ are never taken from the config.
export function minimalEnv(parent, extra = {}, tz = '') {
  const env = { PATH: pathFrom(extra?.PATH, basePath(parent?.PATH)), HOME: parent?.HOME || '', LANG: parent?.LANG || 'C.UTF-8' }
  const zone = parent?.TZ || tz
  if (zone) env.TZ = zone
  // (never a variable that makes a program load code: LD_*, DYLD_*, BASH_ENV, ENV, IFS, and not PATH / HOME / LANG / TZ again)
  for (const [k, v] of Object.entries(extra || {})) if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(k) && typeof v === 'string' && !/^(?:LD_|DYLD_)/.test(k) && !['BASH_ENV', 'ENV', 'IFS', 'PATH', 'HOME', 'LANG', 'TZ', 'SHELL'].includes(k)) env[k] = v
  return env
}
// The command a run could not find, from its own words: `sh: 1: python3: not found`, `bash: yarn: command not found`, `env: node: No such file or directory`,
// `spawn python3 ENOENT`; else the first word of the command line when the shell said 127 or the start failed. null: not a lookup failure.
export function missingCommand(o) {
  const t = `${o.error ?? ''}\n${o.stderr ?? ''}`
  const m = /(?:^|\n)\S*sh: (?:\d+: |line \d+: )?([^\s:]+): (?:command )?not found/.exec(t) ?? /(?:^|\n)env: ‘?'?([^\s:'’]+)'?’?: No such file or directory/.exec(t) ?? /command not found: (\S+)/.exec(t) ?? /spawn (\S+) ENOENT/.exec(t)
  if (m) return m[1]
  return o.exit === 127 || (o.exit === null && !o.timedOut && o.error) ? (/^\s*(?:\S+=\S*\s+)*(\S+)/.exec(o.cmd ?? '')?.[1] ?? null) : null
}
// the reason a scheduled run names instead of "exit 127" / "exit null"
export function notFoundText(o, path, name = '<name>') {
  const c = missingCommand(o)
  if (c === '/bin/sh') return `the run could not start (${String(o.error).slice(0, 120)}): is the folder ${o.cwd || '(none)'} there?` // (node says "spawn /bin/sh ENOENT" for a missing cwd too)
  return c ? `command not found: ${c} (PATH=${path || '(none)'}): set schedule.env {"${name}": {"PATH": "<dirs>:$PATH"}}` : null
}

// ---- output -------------------------------------------------------------------------------------------------------------------------------------------
export const tail = (s, n = TAIL_BYTES) => (s.length > n ? s.slice(-n) : s)
// The report a script says it wrote: the LAST line "report: <path>" (also "report written to", "report saved to", "wrote report to"), the path absolute or ~/...
// Nothing else is guessed: a script that reports no path has none.
export function reportPath(out) {
  let found = null
  for (const line of String(out || '').split('\n')) {
    const m = /^\s*(?:report(?:\s+(?:written|saved))?(?:\s+to)?|wrote\s+report(?:\s+to)?)\s*[:=]?\s*(\S+)\s*$/i.exec(line)
    const p = m && m[1]
    // one word of safe characters: a path a script printed is shown to the user and the desk as data, never as free text
    if (p && /^(\/|~\/)[A-Za-z0-9._~\/@+,=-]*$/.test(p) && p.length <= 300) found = p
  }
  return found
}

// ---- the runner ---------------------------------------------------------------------------------------------------------------------------------------
// runCommand({spawn, setTimer, clearTimer, now}, spec) -> record. `spec` = {cmd, cwd?, env, timeoutMs, args}. `spawn(cmd, {env, cwd})` returns
// {pid, stdout:{on, destroy?}, stderr:{on, destroy?}, on(event, fn), kill(sig)}. The timeout kills the whole process group (SIGTERM, then SIGKILL after 5 s); the run settles on 'close', else 2 s after 'exit' or 5 s after the SIGKILL.
export function runCommand(io, spec) {
  const started = io.now()
  return new Promise(resolve => {
    let out = ''
    let errText = ''
    let timedOut = false
    let done = false
    const child = io.spawn(spec.cmd, { env: spec.env, cwd: spec.cwd })
    const keep = (cur, d) => { const s = cur + String(d); return s.length > KEEP_BYTES ? s.slice(-KEEP_BYTES) : s }
    child.stdout?.on('data', d => { out = keep(out, d) })
    child.stderr?.on('data', d => { errText = keep(errText, d) })
    const kill = sig => { try { child.kill(sig) } catch { /* gone */ } }
    // a child (or a grandchild that kept the pipes) that never closes them: settled after the kill, or shortly after 'exit', with the pipes destroyed
    const drop = () => { for (const p of [child.stdout, child.stderr]) try { p?.destroy?.() } catch { /* gone */ } }
    const later = (ms, code, signal) => { if (!t3) t3 = io.setTimer(() => { drop(); finish(code, signal) }, ms) }
    const t1 = io.setTimer(() => { timedOut = true; kill('SIGTERM'); t2 = io.setTimer(() => { kill('SIGKILL'); later(5000, null, 'SIGKILL') }, 5000) }, spec.timeoutMs)
    let t2 = null
    let t3 = null
    const finish = (code, signal, error) => {
      if (done) return
      done = true
      io.clearTimer(t1)
      if (t2) io.clearTimer(t2)
      if (t3) io.clearTimer(t3)
      const ended = io.now()
      resolve({
        started, ended, durationMs: ended - started,
        exit: timedOut ? null : typeof code === 'number' ? code : null,
        signal: signal || null, timedOut, ok: !timedOut && code === 0 && !error,
        ...(error ? { error: String(error).slice(0, 200) } : {}),
        args: spec.args || '', report: reportPath(out),
        stdout: tail(out), stderr: tail(errText),
      })
    }
    child.on('error', e => finish(null, null, e?.message || e))
    child.on('exit', (code, signal) => later(2000, code, signal))
    child.on('close', (code, signal) => finish(code, signal))
  })
}
