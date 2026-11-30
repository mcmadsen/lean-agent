// 1.0.36: the 7-day plan window as a control, next to the 5 h one (throttle.ts). Field: "continue tN until 97% weekly limit": only the 5 h window had controls.
//   config window.capWeeklyPct (none by default, 1-100): AT it no new thread, agent or reviewer starts (priority urgent excepted), running threads get ONE checkpoint notice, the desk is
//     told ONCE per window (weeklytick.ts). The same gates as the 5 h cap (throttle.ts agentWindowDenial, newWorkGate, reviewWindowGate) read weeklyHeld.
//   per thread: `lean_thread budget tN weekly 97` (or `limit tN weekly 97`; "weekly off" removes it): thread.json weeklyUntil. When the window reaches that percent the thread is told once to
//     checkpoint and report, and parked by script after its report (weeklytick.ts).
//   the short read: `lean_doctor window` (and the first line of `lean_doctor stats`): "5h 94% (resets 13:20) | 7d 65% (resets Mon 09:00)".
// The reading is the snapshot every session's mod keeps in desk/windows.json (windows.ts, read directly here: windows.ts imports delivery.ts and the guard must not reach that). A window whose
// reset time has passed counts as nothing measured. No model decides any of this.
import { leanDir, readJson } from './state'
import type { Host } from './state'
import { cfgNum } from './budgetcfg'

type Raw = { kind?: unknown; percentUsed?: unknown; resetsAt?: unknown }
export type Reading = { kind: 'five_hour' | 'seven_day'; pct: number; resetsAt: number; stale: boolean }

async function snapshot(h: Host): Promise<{ at: number; windows: Raw[] } | null> {
  const home = (await h.env.get('HOME'))?.replace(/\/+$/, '')
  if (!home) return null
  const snap = await readJson<{ at?: unknown; windows?: Raw[] } | null>(h, `${leanDir(home)}/desk/windows.json`, null).catch(() => null)
  return snap && Array.isArray(snap.windows) ? { at: Number(snap.at) || 0, windows: snap.windows } : null
}
// one window's reading: null when it is not in the snapshot; `stale` when its reset time has passed (what it said no longer holds)
export async function reading(h: Host, kind: Reading['kind']): Promise<Reading | null> {
  const snap = await snapshot(h).catch(() => null)
  const w = snap?.windows.find(x => x?.kind === kind)
  const pct = Number(w?.percentUsed)
  if (!w || !Number.isFinite(pct)) return null
  const resetsAt = typeof w.resetsAt === 'number' ? w.resetsAt : Date.parse(String(w.resetsAt ?? '')) || 0
  const now = await h.clock.now()
  return { kind, pct: Math.max(0, Math.min(100, pct)), resetsAt, stale: !!resetsAt && resetsAt <= now }
}

export type Held = { pct: number; cap: number; resetsAt: number }
// the weekly cap when it is reached now, else null (no cap set, nothing measured, or the window has reset)
export async function weeklyHeld(h: Host): Promise<Held | null> {
  const cap = await cfgNum(h, 'window.capWeeklyPct')
  if (cap === null) return null
  const r = await reading(h, 'seven_day')
  return r && !r.stale && r.pct >= cap ? { pct: r.pct, cap, resetsAt: r.resetsAt } : null
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
// "13:20" today, "Mon 09:00" within the next six days, else "Dec 4 09:00" (the desk machine's clock)
export function shortReset(at: number, now: number): string {
  const d = new Date(at)
  const p = (n: number) => String(n).padStart(2, '0')
  const t = `${p(d.getHours())}:${p(d.getMinutes())}`
  const n = new Date(now)
  if (d.toDateString() === n.toDateString()) return t
  if (at > now && at - now < 6 * 86_400_000) return `${DAYS[d.getDay()]} ${t}`
  return `${MONTHS[d.getMonth()]} ${d.getDate()} ${t}`
}
// "5h 94% (resets 13:20) | 7d 65% (resets Mon 09:00)": ONE line from the snapshot
export async function windowShort(h: Host, quiet = false): Promise<string> { // quiet: '' when nothing is measured (the stats report has the long line for that)
  try {
    const now = await h.clock.now()
    const parts: string[] = []
    for (const [kind, label] of [['five_hour', '5h'], ['seven_day', '7d']] as const) {
      const r = await reading(h, kind)
      if (!r) continue
      parts.push(r.stale ? `${label} reset at ${shortReset(r.resetsAt, now)} passed (measured again at the next turn end)` : `${label} ${Math.round(r.pct)}%${r.resetsAt ? ` (resets ${shortReset(r.resetsAt, now)})` : ''}`)
    }
    return parts.length ? parts.join(' | ') : quiet ? '' : 'window: not measured yet (every session writes it at the end of a turn)'
  } catch {
    return quiet ? '' : 'window: unreadable (desk/windows.json); it is written again at the next turn end'
  }
}

export const weeklyHeldText = (w: Held, now: number): string => `7d window at ${Math.round(w.pct)}%: your weekly cap of ${w.cap}% (window.capWeeklyPct) is reached${w.resetsAt ? ` (resets ${shortReset(w.resetsAt, now)})` : ''}`

// `budget tN weekly 97` / `limit tN weekly 97%` / `weekly off` / `until 97% weekly`: { weekly: 97 | null (off) }, or null when the text is not a weekly form
export function parseWeekly(text: unknown): { weekly: number | null } | { error: string } | null {
  const s = String(text ?? '').trim().toLowerCase()
  const m = /^(?:until\s+)?weekly\s+(?:(\d{1,3})\s*%?|(off|none))$/.exec(s) ?? /^(?:until\s+)?(\d{1,3})\s*%\s*weekly(?:\s+limit)?$/.exec(s)
  if (!m) return /\bweekly\b/.test(s) ? { error: 'weekly needs a percent of the 7-day window (1-100), e.g. "weekly 97", or "weekly off" to remove it' } : null
  if (m[2]) return { weekly: null }
  const n = Number(m[1])
  return n >= 1 && n <= 100 ? { weekly: n } : { error: `weekly: ${n}% is outside 1-100` }
}
