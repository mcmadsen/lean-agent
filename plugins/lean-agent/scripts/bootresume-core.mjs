// Auto-resume of threads a machine restart killed (docs/boot-resume.md). Plain functions, no I/O: hooks/bootresume.ts (the desk's tick) and
// scripts/resume-failed.mjs (the standalone check, `--dry-run`) both decide with THESE, so what the script prints is what the desk does.
//
// The picture: in a cloud / VM session the whole machine restarts now and then. Every background thread's process dies, `claude agents` lists it
// as state `failed` with no pid, and its worktree edits and session survive. A thread that failed for any other reason (it reported done or
// blocked, asked a question, crashed on its own error, the user stopped or parked it) must stay as it is. The marks of "a restart did this":
//   * the machine booted AFTER the thread's last sign of life (boot time = now - uptime, a recent one),
//   * `claude agents` lists it failed (never working), and it has no open question or final report of this session,
//   * nobody stopped it on purpose, and it was not resumed too often already (a crash loop cannot spin).
// Nothing here resumes anything: decideThread says what to do, planAll orders it under the running-thread cap.

export const BOOT_PROMPT = 'The machine restarted and stopped you. Check your worktree with git status/log, then continue where you left off and finish per your brief.'
// the limits are a backstop only: every resume needs a NEW boot after the thread's last sign of life (decideThread), so a crash loop cannot spin;
// restarts can come every 10-20 minutes in a cloud session, so they must not use the limits up
export const DEFAULTS = { perHour: 6, perDay: 24, cap: 6 }
export const HOUR_MS = 3_600_000
export const DAY_MS = 24 * HOUR_MS
// a restart older than this is history: the thread died with it long ago and the user left it (a desk that was off for days does not wake the lot)
export const MAX_BOOT_AGE_MS = 12 * HOUR_MS
// activity and boot time come from different clocks (the thread's file stamp, the kernel's uptime): a last event this close before the boot is not "after" it
export const SKEW_MS = 5_000

// boot time from the kernel's uptime in seconds (the first number of /proc/uptime); null = unknown (never guessed)
export function bootAtFromUptime(uptimeSec, now) {
  const s = Number(uptimeSec)
  return Number.isFinite(s) && s >= 0 && Number.isFinite(now) ? Math.round(now - s * 1000) : null
}
export const parseUptime = text => {
  const m = /^\s*(\d+(?:\.\d+)?)\b/.exec(String(text ?? ''))
  return m ? Number(m[1]) : null
}

// how many tries (a list of ms stamps) fall in the last `windowMs`
export const triesIn = (tries, now, windowMs) => (Array.isArray(tries) ? tries : []).filter(t => Number.isFinite(t) && t > now - windowMs && t <= now + 60_000).length

// The last sign of life: the later of the recorded activity and the last start / wake (threadstate.ts lastActivity says the same); null = unknown
export const lastEventOf = (activityAt, lastWake) => {
  const at = Math.max(Number(activityAt) || 0, Number(lastWake) || 0)
  return at > 0 ? at : null
}

// Did the session end with something that is NOT an interruption? `rec` = the thread's last record to the desk (inbox: kind report | ask, state, ts);
// only a record written since the session was last started or woken counts. A done / blocked / failed report is its own ending, a question waits
// for the user; a `working` report (or none) is what an interrupted thread leaves.
export function endedOnItsOwn(rec, lastWake) {
  if (!rec || !(Number(rec.ts) >= (Number(lastWake) || 0))) return null
  if (rec.kind === 'ask') return 'it asked a question and waits for the answer'
  if (rec.kind === 'report' && ['done', 'blocked', 'failed', 'waiting'].includes(String(rec.state))) return `its last report is ${rec.state}`
  return null
}

// A machine shutdown can leave a session listed `stopped` (not `failed`). It is a restart victim, not a user stop, when nobody marked it stopped
// BEFORE the boot (the desk's tick sees a user stop within a minute, so an unmarked one is new), the machine booted after its last sign of life and
// before now. Unknown times never count (a user stop is the safe reading).
export const stoppedByRestart = f => f.rowState === 'stopped' && !f.markedStopped && Number.isFinite(f.bootAt) && Number.isFinite(f.lastEventAt) && f.now >= f.bootAt && f.lastEventAt + SKEW_MS < f.bootAt

// One thread. f = { enabled, state, finished, sid, row?: { state, pid, waitingFor }, bootAt, lastEventAt, now, own?: string (why it ended on its own),
//   waiting?: boolean, stopped?: boolean (the user stopped it), tries: number[], perHour, perDay }
// -> { act: 'resume' | 'skip', why }. Order matters: the cheapest "never" first; `working` is never resumed, whatever else is true.
export function decideThread(f) {
  const no = why => ({ act: 'skip', why })
  if (f.enabled === false) return no('auto-resume is off (config threads.bootResume)')
  if (f.state !== 'open') return no(`the thread is ${f.state}`)
  if (f.finished) return no('it finished (a message starts a new session)')
  if (!f.sid) return no('it has no session')
  const r = f.row
  if (!r) return no('its session is not listed')
  if (r.state === 'working') return no('it is working')
  if (r.state !== 'failed') return no(`its session is ${r.state || 'in an unknown state'}, not failed`)
  if (r.waitingFor) return no('it waits for something (a prompt for the user)')
  if (f.noStop) return no('its process still lives: the desk stops it first, this script leaves it alone')
  if (f.stopped) return no('the user stopped it')
  if (f.own) return no(`it ended on its own: ${f.own}`)
  if (f.waiting) return no('it waits for the user\'s answer')
  if (f.bootAt === null || f.bootAt === undefined) return no('the machine boot time is unknown')
  if (f.lastEventAt === null || f.lastEventAt === undefined) return no('its last sign of life is unknown')
  if (f.now - f.bootAt > MAX_BOOT_AGE_MS) return no('the last restart was more than 12 hours ago')
  if (f.lastEventAt + SKEW_MS >= f.bootAt) return no('it failed after the last restart (its own error), not because of it')
  if (triesIn(f.tries, f.now, HOUR_MS) >= f.perHour) return no(`already resumed ${triesIn(f.tries, f.now, HOUR_MS)} time(s) this hour (limit ${f.perHour})`)
  if (triesIn(f.tries, f.now, DAY_MS) >= f.perDay) return no(`already resumed ${triesIn(f.tries, f.now, DAY_MS)} time(s) in 24 hours (limit ${f.perDay})`)
  return { act: 'resume', why: `failed with no live process after the machine restarted (${new Date(f.bootAt).toISOString().slice(0, 16)}Z), last sign of life before that` }
}

// Many threads: the ones that may resume go in order until the running-thread cap is full; the rest are queued (said, tried again at the next check).
// `running` = how many thread sessions work now (a `working` row counts; a resume counts as running at once).
export function planAll(threads, running, cap) {
  let n = running
  return threads.map(x => {
    const d = decideThread(x.facts)
    if (d.act !== 'resume') return { id: x.id, act: 'skip', why: d.why }
    if (n >= cap) return { id: x.id, act: 'queue', why: `${n} of ${cap} threads already run: queued until one ends` }
    n++
    return { id: x.id, act: 'resume', why: d.why }
  })
}

// the one desk line: "resumed t3 (fix-x), t5 (feat-y) after a machine restart"
export const resumedLine = items => (items.length ? `resumed ${items.map(i => (i.title ? `${i.id} (${String(i.title).slice(0, 40)})` : i.id)).join(', ')} after a machine restart` : '')

// the standalone script's text; `dry`: nothing is resumed
export function renderPlan(rows, dry) {
  if (!rows.length) return 'no thread of this desk is failed with no process: nothing to resume'
  const verb = r => (r.act === 'resume' ? (dry ? 'WOULD RESUME' : 'RESUME') : r.act === 'queue' ? 'QUEUED' : 'SKIP')
  return rows.map(r => `${verb(r)} ${r.id}: ${r.why}`).join('\n')
}

// the "backgrounded" line `claude --bg --resume` prints when the session runs in the background again
export const backgrounded = out => /backgrounded/i.test(String(out ?? ''))
