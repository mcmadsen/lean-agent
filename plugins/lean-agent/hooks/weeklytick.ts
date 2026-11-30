// 1.0.36: the desk's minute tick for the 7-day window (weeklycap.ts), by script, no model turn. Each event is ONE line for the desk:
//   * config window.capWeeklyPct reached: the desk is told ONCE per window; every OPEN thread that is working now (priority urgent excepted) gets ONE checkpoint message. The gates
//     (throttle.ts) already refuse new threads, agents and reviewers until the window resets.
//   * a thread's own `weekly N` (thread.json weeklyUntil, `lean_thread budget tN weekly 97`): at N% it is told ONCE to checkpoint and report; once it is idle (or 15 minutes later) it is
//     PARKED by script (threads.ts weekly-park: the wish is spent, nothing resumes it by itself: the user continues it after the reset).
// What was sent is recorded per thread and per window (<thread>/weekly.json, keyed by the window's reset time), so a restart of the desk repeats nothing and a new window starts clean.
import { homeDir, readJson, threadsDir, writeJson } from './state'
import type { Host } from './state'
import { cfgNum } from './budgetcfg'
import { priorityOf } from './throttle'
import { isWorking } from './threads'
import type { AgentRow, Out, Thread } from './threads'
import { reading, shortReset } from './weeklycap'

export const GRACE_MS = 15 * 60_000 // a wrapped-up thread that is still working is parked after this long anyway
type WRec = { period?: string; capTold?: number; untilTold?: number; parked?: number }
export type WeeklyDeps = { thread: (i: { action: string; tN: string; reason?: string; force?: boolean; text?: string; internal?: boolean }) => Promise<Out>; agents: () => Promise<AgentRow[] | null> }

export const capNudge = (pct: number, cap: number): string => `[lean-agent] The 7-day plan window is at ${Math.round(pct)}% (the user's cap is ${cap}%, window.capWeeklyPct): no new agent or reviewer starts now. Checkpoint at your next boundary (commit or save your work and notes), then report with lean_report: done, or blocked with what is left and the next step.`
export const untilNudge = (pct: number, until: number): string => `[lean-agent] The 7-day plan window is at ${Math.round(pct)}%: the stop the user set for you (${until}%) is reached. Wrap up now: commit or save your work and notes, start no new agent, and report with lean_report (done, or blocked with what is left and the next step). The mod parks you after your report; the user continues you after the window resets.`

const idsOf = async (h: Host, home: string): Promise<string[]> => (await h.fs.list(threadsDir(home)).catch(() => [] as { name: string }[])).map(e => e.name).filter(n => /^t\d+$/.test(n)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))

export async function weeklyTick(h: Host, deps: WeeklyDeps): Promise<string[]> {
  const out: string[] = []
  try {
    const r = await reading(h, 'seven_day')
    if (!r || r.stale) return [] // nothing measured, or the window has reset: the next window starts clean
    const home = await homeDir(h)
    const now = await h.clock.now()
    const period = String(r.resetsAt)
    const cap = await cfgNum(h, 'window.capWeeklyPct')
    const capped = cap !== null && r.pct >= cap
    let rows: AgentRow[] | null | undefined
    const told: string[] = []
    for (const id of await idsOf(h, home)) {
      const dir = `${threadsDir(home)}/${id}`
      const t = await readJson<Thread | null>(h, `${dir}/thread.json`, null).catch(() => null)
      if (!t || t.state !== 'open') continue // a closed, parked or closing thread is never touched or reopened
      const until = typeof t.weeklyUntil === 'number' ? t.weeklyUntil : null
      const stops = until !== null && r.pct >= until
      const capsIt = capped && priorityOf(t.priority) !== 'urgent'
      if (!stops && !capsIt) continue
      const have = await readJson<WRec | null>(h, `${dir}/weekly.json`, null).catch(() => null)
      const rec: WRec = have && have.period === period ? { ...have } : { period }
      const save = () => writeJson(h, `${dir}/weekly.json`, rec)
      const row = async (): Promise<AgentRow | null | undefined> => {
        rows ??= await deps.agents().catch(() => null)
        return rows ? rows.find(a => !!t.sid && a.sid === t.sid) : null
      }
      if (stops) {
        if (!rec.untilTold) {
          rec.untilTold = now
          await save() // (before the message: a failed send is not repeated every minute)
          await deps.thread({ action: 'send', tN: id, text: untilNudge(r.pct, until!), internal: true }).catch(() => null)
          out.push(`${id}: 7d window at ${Math.round(r.pct)}% (its stop at ${until}%): told to checkpoint and report; parked after its report`)
        } else if (!rec.parked) {
          const a = await row()
          if (a === null) continue // the agent list could not be read: tried again next minute
          if (!isWorking(a ?? undefined) || now - rec.untilTold >= GRACE_MS) {
            rec.parked = now
            await save()
            const p = await deps.thread({ action: 'weekly-park', tN: id }).catch(() => null)
            if (p?.ok) out.push(`${id}: parked at the 7d window ${Math.round(r.pct)}% (its stop at ${until}%); continue it after the window resets${r.resetsAt ? ` (${shortReset(r.resetsAt, now)})` : ''}`)
          }
        }
        continue
      }
      if (capsIt && !rec.capTold) {
        const a = await row()
        if (!a || !isWorking(a)) continue // idle: nothing to checkpoint, and the gates keep it from starting new work
        rec.capTold = now
        await save()
        await deps.thread({ action: 'send', tN: id, text: capNudge(r.pct, cap!), internal: true }).catch(() => null)
        told.push(id)
      }
    }
    // the desk hears of the cap ONCE per window, with the threads that were told
    if (capped) {
      const key = 'weekly.cap.told'
      const seen = await h.store.get(key).catch(() => null)
      if (seen !== period) {
        await h.store.set(key, period).catch(() => undefined)
        out.unshift(`7d window at ${Math.round(r.pct)}% (your cap ${cap}%, window.capWeeklyPct): no new thread, agent or reviewer starts until it resets${r.resetsAt ? ` (${shortReset(r.resetsAt, now)})` : ''}; priority urgent excepted. ${told.length ? `Told to checkpoint: ${told.join(', ')}` : 'No thread is working now'}`)
      } else if (told.length) out.push(`7d cap: ${told.join(', ')} told to checkpoint`)
    }
  } catch {
    /* a timer never throws */
  }
  return out
}
