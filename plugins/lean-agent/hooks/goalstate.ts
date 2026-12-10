// Every thread has a goal and the mod checks whether it was reached (1.0.50), all by script, no model turn.
//  - at creation: no goal was set -> one is derived from the brief ("goal: ..." line, else the title, else the first sentence) and marked
//    `derived`; a 'done when: ...' line or a '## Done when' section is kept as `doneWhen`. A thread's own lean_goal / the desk's goal-set replaces it.
//  - at the end: a done report carries ONE final line "goal: reached|partly|not reached - evidence" (no new tool field, a line convention).
//    Missing -> the report's reply carries one plain reminder (the thread may report again); a second done report without it, or a finish
//    without it -> `unverified`. A working / blocked report after a done one is new work: verdict and reminder are cleared.
// goals.json stays {tN: {text, ts, chased?}} plus the optional keys below; an older reader ignores them.
import { leanDir, readJson, threadsDir, writeJson } from './state'
import type { Host } from './state'
import { goalsLocked } from './delivery'

export type Verdict = 'reached' | 'partly' | 'not reached'
export type GoalState = 'open' | Verdict | 'unverified'
export type GoalEntry = { text: string; ts: number; chased?: number; derived?: boolean; doneWhen?: string; verdict?: Verdict | 'unverified'; evidence?: string; vts?: number; reminded?: number }

export const GOAL_MAX = 160
export const DONE_WHEN_MAX = 240
const oneLine = (s: string, max: number): string => {
  const f = s.replace(/\s+/g, ' ').trim()
  return f.length > max ? `${f.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '')}…` : f
}

// pure: what a brief says about its goal. goal: the 'goal:' line, else the title, else the first sentence; doneWhen: the 'done when:' line or section
export function parseBrief(brief: string, title: string): { goal: string; doneWhen?: string } {
  const lines = brief.split('\n')
  const line = (re: RegExp): string => {
    for (const l of lines) {
      const m = re.exec(l.replace(/^[\s>*_-]+/, ''))
      if (m && m[1]!.trim()) return m[1]!.trim()
    }
    return ''
  }
  const goalLine = line(/^goal\s*:\s*(.+)$/i)
  const first = (): string => {
    const body = lines.filter(l => !/^\s*(#|done when\s*:)/i.test(l)).join(' ').replace(/\s+/g, ' ').trim()
    const m = /^(.+?[.!?])(\s|$)/.exec(body)
    return m ? m[1]! : body
  }
  const goal = oneLine(goalLine || title.trim() || first(), GOAL_MAX)
  let doneWhen = line(/^done when\s*:\s*(.+)$/i)
  if (!doneWhen) {
    const at = lines.findIndex(l => /^#{1,6}\s*done when\s*:?\s*$/i.test(l.trim()))
    if (at >= 0) {
      const got: string[] = []
      for (const l of lines.slice(at + 1)) {
        if (/^#{1,6}\s/.test(l.trim())) break
        if (l.trim()) got.push(l.replace(/^\s*[-*+]\s+/, '').trim())
        else if (got.length) break
      }
      doneWhen = got.join('; ')
    }
  }
  return { goal, ...(doneWhen ? { doneWhen: oneLine(doneWhen, DONE_WHEN_MAX) } : {}) }
}

// pure: the verdict line of a done report, the LAST "goal: reached|partly|not reached [- evidence]" line (markdown marks around it are ignored)
export function parseVerdict(text: string): { verdict: Verdict; evidence: string } | null {
  const lines = text.split('\n')
  for (let n = lines.length - 1; n >= 0; n--) {
    const m = /^goal\s*:\s*(reached|partly|not[\s_-]+reached)\b(.*)$/i.exec(lines[n]!.replace(/^[\s>*_`#-]+/, '').replace(/[\s*_`]+$/, '').replace(/\*\*|__/g, ''))
    if (m) return { verdict: m[1]!.toLowerCase().startsWith('not') ? 'not reached' : (m[1]!.toLowerCase() as Verdict), evidence: oneLine((m[2] ?? '').replace(/^[\s*_`.,;:()\-–—]+/, '').replace(/[)\s]+$/, ''), 200) }
  }
  return null
}

// the state of one goal entry; `ended`: the thread's session ended (finished), so a reminder that was not answered counts as unverified
export function goalState(g: Partial<GoalEntry> | null | undefined, ended = false): GoalState {
  if (!g) return 'open'
  if (g.verdict) return g.verdict
  return ended && g.reminded ? 'unverified' : 'open'
}
export const NEEDS_LOOK = (s: GoalState): boolean => s === 'partly' || s === 'not reached' || s === 'unverified'

export const REMINDER = (g: Partial<GoalEntry>): string =>
  `Goal reminder (once, nothing is blocked): the desk records whether your goal was reached. Your goal: "${g.text ?? ''}"${g.doneWhen ? `; done when: ${g.doneWhen}` : ''}. Check it against what was delivered and end the report with one line "goal: reached|partly|not reached - one line of evidence" (say partly or not reached plainly, not done). Report done again with that line; or end your turn and the desk shows the goal as unverified.`

// the goal of the thread as the brief and the title say it (an old thread without an entry too)
async function briefOf(h: Host, home: string, id: string): Promise<{ title: string; brief: string }> {
  const t = await readJson<{ title?: unknown } | null>(h, `${threadsDir(home)}/${id}/thread.json`, null)
  let brief = ''
  try {
    brief = String(await h.fs.read(`${threadsDir(home)}/${id}/brief.md`))
  } catch {
    /* none */
  }
  return { title: typeof t?.title === 'string' ? t.title : '', brief }
}

const file = (home: string) => `${leanDir(home)}/goals.json`
const entries = async (h: Host, home: string): Promise<Record<string, GoalEntry>> => {
  const g = await readJson<Record<string, GoalEntry> | null>(h, file(home), {})
  return g && typeof g === 'object' && !Array.isArray(g) ? g : {}
}

// a thread has a goal: when it has none (or only a blank one), derive it from the brief and mark it derived. Returns the entry.
export async function ensureGoal(h: Host, home: string, id: string, given?: { title: string; brief: string }): Promise<GoalEntry | null> {
  const have = (await entries(h, home))[id]
  if (have && typeof have.text === 'string' && have.text.trim()) return have
  const src = given ?? (await briefOf(h, home, id))
  const p = parseBrief(src.brief, src.title)
  if (!p.goal) return null
  return goalsLocked(async () => {
    const goals = await entries(h, home)
    const cur = goals[id]
    if (cur && typeof cur.text === 'string' && cur.text.trim()) return cur // set meanwhile (lean_goal)
    const e: GoalEntry = { text: p.goal, ts: await h.clock.now(), derived: true, ...(p.doneWhen ? { doneWhen: p.doneWhen } : {}) }
    goals[id] = e
    await writeJson(h, file(home), goals)
    return e
  })
}

// a thread's or the desk's OWN goal replaces the derived one (derived flag, verdict and reminder go; the 'done when' stays)
export const ownGoal = (prev: Partial<GoalEntry> | undefined, text: string, ts: number): GoalEntry => ({ text, ts, ...(prev?.doneWhen ? { doneWhen: prev.doneWhen } : {}) })

// the lean_report path. done: the verdict line is parsed and stored; without it ONE reminder (returned, the caller puts it in the reply), a
// second done report without it records unverified. A report that is not done after a verdict / reminder is new work: both are cleared.
export async function noteGoalReport(h: Host, home: string, id: string, state: string, text: string, ts: number): Promise<string> {
  if (state === 'done') await ensureGoal(h, home, id)
  else {
    const g0 = (await entries(h, home))[id]
    if (!g0 || (!g0.verdict && !g0.reminded)) return ''
  }
  return goalsLocked(async () => {
    const goals = await entries(h, home)
    const g = goals[id]
    if (!g || typeof g.text !== 'string') return ''
    let note = ''
    if (state !== 'done') {
      delete g.verdict
      delete g.evidence
      delete g.vts
      delete g.reminded
    } else {
      const v = parseVerdict(text)
      delete g.verdict
      delete g.evidence
      if (v) {
        g.verdict = v.verdict
        if (v.evidence) g.evidence = v.evidence
        g.vts = ts
        if (v.verdict === 'reached') delete g.chased // a reached goal clears the chase
      } else if (g.reminded) {
        g.verdict = 'unverified'
        g.vts = ts
      } else {
        g.reminded = ts
        note = REMINDER(g)
      }
    }
    await writeJson(h, file(home), goals)
    return note
  })
}

// a new session is new work: the verdict, its evidence and the reminder of the last one are cleared
export async function resetGoalRun(h: Host, home: string, id: string): Promise<void> {
  const g0 = (await entries(h, home))[id]
  if (!g0 || (!g0.verdict && !g0.reminded)) return
  await goalsLocked(async () => {
    const goals = await entries(h, home)
    const g = goals[id]
    if (!g) return
    delete g.verdict
    delete g.evidence
    delete g.vts
    delete g.reminded
    await writeJson(h, file(home), goals)
  })
}

// the thread ended (finish): a reminder nobody answered is recorded as unverified
export async function settleGoal(h: Host, home: string, id: string): Promise<void> {
  const g0 = (await entries(h, home))[id]
  if (!g0 || g0.verdict || !g0.reminded) return
  await goalsLocked(async () => {
    const goals = await entries(h, home)
    const g = goals[id]
    if (!g || g.verdict || !g.reminded) return
    g.verdict = 'unverified'
    g.vts = await h.clock.now()
    await writeJson(h, file(home), goals)
  })
}

// one line for a handover or a close: "goal reached - evidence"
export const goalLine = (g: Partial<GoalEntry> | null | undefined, ended = false): string => {
  const s = goalState(g, ended)
  return `goal ${s}${g?.evidence && s !== 'open' ? ` - ${g.evidence}` : ''}`
}
export const peekGoal = async (h: Host, home: string, id: string): Promise<GoalEntry | null> => (await entries(h, home))[id] ?? null
