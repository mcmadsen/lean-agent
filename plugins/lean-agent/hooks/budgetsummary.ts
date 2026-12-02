// 1.0.47 `lean_doctor summary` (= `stats` with name: summary): "what is using my budget?" in ONE view, at most 14 lines, computed here by script (no model):
//   line 1 is the ANSWER ("one thread uses 70%: t5 ..."), then the top 5 threads of the last N days (7 by default) with their share and the split into the thread's own session, workers,
//   readers and reviewers, its average context and tokens per request, the desk, the rest in one line (so the shares add to 100%), who triggered the reviewers, the PR / work item roll-up
//   when it changes the ranking, the 5 h window in one line, and one line of notes.
// Numbers: usage tokens (usage.ts usageTokens: the ONE weighting). N days come from the rollup's thread x kind dimension (ledger.ts `tk`); the 5 h window from the ledger rows of the window
// (usage.ts windowUsage: a tail read). The rollup is the snapshot: it is brought up to date by reading only the new bytes (ledger.ts syncRollup); a COLD rollup (never folded) is never folded
// on the desk's path: a job (jobwork.ts budgetWork) folds it and writes ~/.lean-agent/budget-summary.json, and the call answers with the last snapshot and its age.
import { atomicWrite, homeDir, leanDir, readJson, threadsDir } from './state'
import type { Host } from './state'
import { KINDS, addTo, dayOf, fileSize, kindOf, ledgerFiles, merge, syncRollup, zero } from './ledger'
import type { Agg, Dim, Kind, Norm, Rollup } from './ledger'
import { rawOfAgg, usageTokens, weightsOf, windowInfo, windowUsage } from './usage'
import type { Weights } from './usage'
import { fmtTokens } from './formatusage'
import { localHm, zoneName } from './budgetshort'
import { prNumber } from './workitems'

export const SUMMARY_DAYS = 7
export const MAX_SUMMARY_DAYS = 90
export const TOP_THREADS = 5
export const MAX_LINES = 14
export const META_CAP = 30 // thread.json is read for at most this many threads (the biggest): never a walk of every folder
export const DOMINATES_PCT = 50 // "one thread uses X%" when the biggest thread has at least this share
export const CTX_MIN_REQ = 3 // a start / end context needs this many requests of the thread's own session
export const GREW = 1.5 // "context grew" when the end is more than this times the start
export const SNAPSHOT = (home: string) => `${leanDir(home)}/budget-summary.json`

// ---- what a span of the ledger held ----------------------------------------------------------------------------------------------------------------
// tk: `tN|kind` -> Agg (the desk and plain sessions are '-'); plain: tN -> Agg of days folded before the split existed; early / late: tN -> Agg of the thread's own session at the start
// and at the end of the span (null when the span is too short to tell); days: tN -> the days it used anything
export type Span = { total: Agg; tk: Dim; plain: Dim; early: Dim; late: Dim; days: Record<string, string[]>; dayCount: number; unsplitDays: number; from: string; to: string }
const emptySpan = (from: string, to: string): Span => ({ total: zero(), tk: {}, plain: {}, early: {}, late: {}, days: {}, dayCount: 0, unsplitDays: 0, from, to })
const bumpDim = (d: Dim, k: string, a: Agg) => merge((d[k] ??= zero()), a)

export function spanDays(now: number, n: number): string[] {
  return Array.from({ length: n }, (_, i) => dayOf(now - (n - 1 - i) * 86_400_000))
}

// the last `n` days of the rollup
export function spanFromRollup(ro: Rollup, now: number, n: number): Span {
  const list = spanDays(now, n)
  const s = emptySpan(list[0]!, list[list.length - 1]!)
  const first: Record<string, { day: string; a: Agg }> = {}
  const last: Record<string, { day: string; a: Agg }> = {}
  for (const d of list) {
    const day = ro.days[d]
    if (!day) continue
    s.dayCount++
    merge(s.total, day.t)
    if (day.tk) {
      for (const [k, a] of Object.entries(day.tk)) {
        bumpDim(s.tk, k, a)
        const [id = '', kind = ''] = k.split('|')
        if (!(s.days[id] ??= []).includes(d)) s.days[id]!.push(d)
        if (kind === 'main' && (a[5] ?? 0) >= CTX_MIN_REQ) {
          first[id] ??= { day: d, a }
          last[id] = { day: d, a }
        }
      }
    } else {
      s.unsplitDays++
      for (const [id, a] of Object.entries(day.tN)) {
        bumpDim(s.plain, id, a)
        if (!(s.days[id] ??= []).includes(d)) s.days[id]!.push(d)
      }
    }
  }
  for (const id of Object.keys(first)) {
    if (first[id]!.day === last[id]!.day) continue
    s.early[id] = first[id]!.a
    s.late[id] = last[id]!.a
  }
  return s
}

// the ledger rows of a window [start, now]: the start and the end are the first and the last third of the time
export function spanFromRows(rows: Norm[], start: number, now: number): Span {
  const s = emptySpan(dayOf(start), dayOf(now))
  const third = Math.max(1, (now - start) / 3)
  const days = new Set<string>()
  for (const r of rows) {
    const id = r.role === 'desk' || r.role === 'plain' ? '-' : r.tN
    addTo(s.total, r)
    const k = `${id}|${kindOfRow(r)}`
    addTo((s.tk[k] ??= zero()), r)
    const d = dayOf(r.ts)
    days.add(d)
    if (!(s.days[id] ??= []).includes(d)) s.days[id]!.push(d)
    if (kindOfRow(r) === 'main') {
      if (r.ts < start + third) addTo((s.early[id] ??= zero()), r)
      else if (r.ts >= start + 2 * third) addTo((s.late[id] ??= zero()), r)
    }
  }
  s.dayCount = days.size
  for (const id of Object.keys(s.early)) {
    if ((s.early[id]![5] ?? 0) < CTX_MIN_REQ || (s.late[id]?.[5] ?? 0) < CTX_MIN_REQ) {
      delete s.early[id]
      delete s.late[id]
    }
  }
  return s
}
const kindOfRow = (r: Norm): Kind => kindOf(r.agent)

// ---- who used it -------------------------------------------------------------------------------------------------------------------------------------
export type Consumer = { id: string; tokens: number; req: number; kinds: Record<Kind, number>; unsplit: number; ctx: number | null; grew: { from: number; to: number } | null; days: number; dayList: string[] }
const ctxOf = (a: Agg | undefined): number | null => (a && (a[5] ?? 0) > 0 ? ((a[1] ?? 0) + (a[3] ?? 0) + (a[4] ?? 0)) / a[5]! : null) // input + cache read + cache write per request = the context of a request
export function consumersOf(s: Span, w: Weights): { total: number; req: number; rows: Consumer[] } {
  const ids = new Set<string>([...Object.keys(s.plain), ...Object.keys(s.tk).map(k => k.split('|')[0]!)])
  const rows: Consumer[] = []
  for (const id of ids) {
    const all = zero()
    const kinds = {} as Record<Kind, number>
    for (const k of KINDS) {
      const a = s.tk[`${id}|${k}`]
      kinds[k] = usageTokens(rawOfAgg(a), w)
      if (a) merge(all, a)
    }
    const un = s.plain[id]
    if (un) merge(all, un)
    const e = ctxOf(s.early[id])
    const l = ctxOf(s.late[id])
    rows.push({ id, tokens: usageTokens(rawOfAgg(all), w), req: all[5] ?? 0, kinds, unsplit: usageTokens(rawOfAgg(un), w), ctx: ctxOf(s.tk[`${id}|main`]), grew: e !== null && l !== null && e > 0 && l > GREW * e ? { from: e, to: l } : null, days: (s.days[id] ?? []).length, dayList: s.days[id] ?? [] })
  }
  rows.sort((a, b) => b.tokens - a.tokens || a.id.localeCompare(b.id))
  return { total: usageTokens(rawOfAgg(s.total), w), req: s.total[5] ?? 0, rows }
}

// whole percents that add up to exactly 100 (largest remainder)
export function shares(values: number[]): number[] {
  const sum = values.reduce((a, v) => a + v, 0)
  if (!(sum > 0)) return values.map(() => 0)
  const raw = values.map(v => (v / sum) * 100)
  const out = raw.map(Math.floor)
  let left = 100 - out.reduce((a, v) => a + v, 0)
  for (const i of raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(x => x[1])) {
    if (left <= 0) break
    out[i]!++
    left--
  }
  return out
}

const n0 = (n: number) => Math.round(n).toLocaleString('en-US')
const kTok = (n: number) => `${Math.round(n / 1000)}k`
const perReq = (c: { tokens: number; req: number }) => (c.req > 0 ? `${fmtTokens(c.tokens / c.req)} tokens/request` : 'no request')
const label = (id: string) => (id === '-' ? 'desk (and plain sessions)' : id)
// a title is the user's free text: one line, no control characters (it lands in lines the desk quotes)
const clip = (raw: string, n = 40) => {
  const s = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return s.length > n ? `${s.slice(0, n - 1)}…` : s
}

// ---- thread facts (thread.json of the biggest threads only) ----------------------------------------------------------------------------------------
export type Meta = { title: string; project: string; pr?: number; wi?: number }
export async function metaOf(h: Host, ids: string[]): Promise<Record<string, Meta>> {
  const home = await homeDir(h)
  const out: Record<string, Meta> = {}
  for (const id of ids.filter(i => /^t\d+$/.test(i)).slice(0, META_CAP)) {
    const t = await readJson<Record<string, any> | null>(h, `${threadsDir(home)}/${id}/thread.json`, null).catch(() => null)
    if (!t) continue
    const wi = Number(t.workItem?.id)
    out[id] = { title: typeof t.title === 'string' ? t.title : '', project: typeof t.project === 'string' ? t.project : '', ...(prNumber(t) ? { pr: prNumber(t) } : {}), ...(wi > 0 ? { wi } : {}) }
  }
  return out
}

// threads that share a PR (same project) or a work item are one task: a thread that continues another inherits both (workitems.ts), so the chain is found by the references
export type Group = { label: string; ids: string[]; tokens: number; days: number }
export function groupsOf(rows: Consumer[], meta: Record<string, Meta>): Group[] {
  const parent = new Map<string, string>()
  const find = (x: string): string => {
    let r = x
    while (parent.get(r) !== r) r = parent.get(r)!
    return r
  }
  const union = (a: string, b: string) => {
    if (!parent.has(a)) parent.set(a, a)
    if (!parent.has(b)) parent.set(b, b)
    parent.set(find(a), find(b))
  }
  const byRow = new Map(rows.map(r => [r.id, r]))
  for (const [id, m] of Object.entries(meta)) {
    if (!byRow.has(id)) continue
    union(id, id)
    if (m.pr) union(id, `pr:${m.project}:${m.pr}`)
    if (m.wi) union(id, `wi:${m.wi}`)
  }
  const buckets = new Map<string, string[]>()
  for (const id of Object.keys(meta)) if (byRow.has(id) && parent.has(id)) buckets.set(find(id), [...(buckets.get(find(id)) ?? []), id])
  const out: Group[] = []
  for (const ids of buckets.values()) {
    const prs = [...new Set(ids.map(i => meta[i]!.pr).filter(Boolean))].sort((a, b) => a! - b!)
    const wis = [...new Set(ids.map(i => meta[i]!.wi).filter(Boolean))].sort((a, b) => a! - b!)
    const lab = [...prs.slice(0, 2).map(p => `PR ${p}`), ...wis.slice(0, 2).map(w => `WI ${w}`)].join(' · ')
    if (!lab) continue
    const days = new Set<string>()
    for (const i of ids) for (const d of byRow.get(i)!.dayList) days.add(d)
    out.push({ label: lab, ids: ids.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))), tokens: ids.reduce((s, i) => s + byRow.get(i)!.tokens, 0), days: days.size })
  }
  return out.sort((a, b) => b.tokens - a.tokens || a.label.localeCompare(b.label))
}
// a group is shown when it changes the ranking: its total passes a thread that was ahead of the group's biggest thread
export function movesRanking(g: Group, rows: Consumer[]): boolean {
  if (g.ids.length < 2) return false
  const own = new Set(g.ids)
  const best = Math.max(...g.ids.map(i => rows.find(r => r.id === i)?.tokens ?? 0))
  return rows.some(r => r.id !== '-' && !own.has(r.id) && r.tokens > best && r.tokens < g.tokens)
}

// ---- the lines ------------------------------------------------------------------------------------------------------------------------------------------
const kindsText = (c: { kinds: Record<Kind, number> }) => `main ${fmtTokens(c.kinds.main)}, workers ${fmtTokens(c.kinds.workers)}, readers ${fmtTokens(c.kinds.readers)}, reviewers ${fmtTokens(c.kinds.reviewers)}${c.kinds.other > 0 ? `, other ${fmtTokens(c.kinds.other)}` : ''}`
export function consumerLine(c: Consumer, pct: number, meta?: Meta): string {
  const head = c.id === '-' ? 'desk (and plain sessions)' : `${c.id}${meta?.title ? ` ${clip(meta.title)}` : ''}`
  const grew = c.grew ? `; context grew ${(c.grew.to / c.grew.from).toFixed(1)}x (${kTok(c.grew.from)} to ${kTok(c.grew.to)})` : ''
  return `  ${head}: ${fmtTokens(c.tokens)} (${pct}%) = ${kindsText(c)}${c.unsplit > 0 ? ` (+${fmtTokens(c.unsplit)} not split)` : ''}; ${c.ctx === null ? 'no own session' : `avg context ${kTok(c.ctx)}`}; ${n0(c.req)} requests; ${perReq(c)}${grew}`
}

// "t5 18M, t9 6M, other 2.7M, unattributed 0.4M": the reviewers' tokens by the thread whose session spawned them (their ledger rows carry that thread's id; the desk's have none)
export function reviewerLine(s: Span, w: Weights, total: number): string {
  const unsplit = s.unsplitDays > 0 ? ` (at least: ${s.unsplitDays} day(s) were recorded before the split by kind)` : ''
  const by: [string, number][] = []
  let all = 0
  let desk = 0
  for (const [k, a] of Object.entries(s.tk)) {
    const [id = '', kind = ''] = k.split('|')
    if (kind !== 'reviewers') continue
    const t = usageTokens(rawOfAgg(a), w)
    all += t
    if (id === '-') desk += t
    else by.push([id, t])
  }
  if (all <= 0) return `reviewers in total: none recorded${unsplit}`
  by.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const top = by.slice(0, 3)
  const rest = by.slice(3).reduce((x, [, t]) => x + t, 0)
  const parts = [...top.map(([id, t]) => `${id} ${fmtTokens(t)}`), ...(rest > 0 ? [`other ${fmtTokens(rest)}`] : []), ...(desk > 0 ? [`unattributed ${fmtTokens(desk)}`] : [])]
  return `reviewers in total: ${fmtTokens(all)} (${total > 0 ? Math.round((all / total) * 100) : 0}%), triggered by: ${parts.join(', ')}${unsplit}`
}

export type WindowFacts = { start: number; resetsAt: number; pct: number | null; weekPct: number | null; rolling: boolean; now: number }
export function windowLine(s: Span, w: Weights, f: WindowFacts, meta: Record<string, Meta>): string {
  const c = consumersOf(s, w)
  const head = f.rolling ? `5 h (rolling; the engine reports no window now)` : `5 h window since ${localHm(f.start)}, resets ${localHm(f.resetsAt)} (${zoneName(f.now)})`
  const pct = f.pct !== null ? `, ${Math.round(f.pct)}% of the plan window` : ''
  if (!(c.total > 0)) return `${head}: nothing used${pct}`
  const threads = c.rows.filter(r => r.id !== '-')
  const top = threads.slice(0, 3)
  const desk = c.rows.find(r => r.id === '-')
  const used = top.reduce((a, r) => a + r.tokens, 0) + (desk?.tokens ?? 0)
  const restN = threads.length - top.length
  const other = Math.max(0, c.total - used)
  const sh = shares([...top.map(r => r.tokens), desk?.tokens ?? 0, other])
  const parts = top.map((r, i) => `${r.id}${meta[r.id]?.title ? ` ${clip(meta[r.id]!.title, 24)}` : ''} ${fmtTokens(r.tokens)} (${sh[i]}%) = ${kindsText(r)}`)
  if (desk) parts.push(`desk ${fmtTokens(desk.tokens)} (${sh[top.length]}%)`)
  if (other > 0) parts.push(`other${restN > 0 ? ` (${restN} thread${restN === 1 ? '' : 's'})` : ''} ${fmtTokens(other)} (${sh[top.length + 1]}%)`)
  return `${head}: ${fmtTokens(c.total)} tokens${pct}: ${parts.join(' · ')}`
}

export type SummaryIn = { seven: Span; win: Span | null; winFacts: WindowFacts | null; w: Weights; meta: Record<string, Meta>; n: number; weekPct: number | null; extra?: string[] }
export function summaryLines(i: SummaryIn): string[] {
  const c = consumersOf(i.seven, i.w)
  const scope = `${i.n} d`
  const out: string[] = []
  if (!(c.total > 0)) {
    out.push(`ANSWER (${scope}): no usage recorded in the last ${i.n} day(s)`)
  } else {
    const threads = c.rows.filter(r => r.id !== '-')
    const top5 = threads.slice(0, TOP_THREADS)
    const deskRow = c.rows.find(r => r.id === '-')
    const rest = threads.slice(TOP_THREADS)
    const listed = top5.reduce((a, r) => a + r.tokens, 0) + (deskRow?.tokens ?? 0)
    const otherTokens = Math.max(0, c.total - listed)
    const sh = shares([...top5.map(r => r.tokens), deskRow?.tokens ?? 0, otherTokens])
    const deskPct = sh[top5.length]!
    const rev = usageTokens(rawOfAgg(Object.entries(i.seven.tk).filter(([k]) => k.endsWith('|reviewers')).reduce((a, [, x]) => (merge(a, x), a), zero())), i.w)
    const revPct = Math.round((rev / c.total) * 100)
    // days folded before the split by kind have no reviewer figure: say "at least", never a wrong 0%
    const revText = i.seven.unsplitDays > 0 ? `reviewers at least ${revPct}% (${i.seven.unsplitDays} day(s) not split by kind)` : `reviewers ${revPct}% (inside the threads)`
    const best = c.rows[0]!
    const bestPct = best.id === '-' ? deskPct : sh[0]! // (the same whole percents as the rows: they add up to 100)
    const tail = `desk ${deskPct}%, ${revText}`
    if (best.id === '-') out.push(`ANSWER (${scope}): the desk uses ${bestPct}% (${fmtTokens(best.tokens)} of ${fmtTokens(c.total)} tokens); ${revText}`)
    else if (bestPct >= DOMINATES_PCT) out.push(`ANSWER (${scope}): one thread uses ${bestPct}%: ${best.id}${i.meta[best.id]?.title ? ` "${clip(i.meta[best.id]!.title)}"` : ''} (${fmtTokens(best.tokens)} of ${fmtTokens(c.total)} tokens); ${tail}`)
    else out.push(`ANSWER (${scope}): no single thread dominates; the biggest is ${best.id}${i.meta[best.id]?.title ? ` "${clip(i.meta[best.id]!.title)}"` : ''} with ${bestPct}% (${fmtTokens(best.tokens)} of ${fmtTokens(c.total)} tokens); ${tail}`)
    top5.forEach((r, k) => out.push(consumerLine(r, sh[k]!, i.meta[r.id])))
    if (deskRow) out.push(consumerLine(deskRow, deskPct))
    if (rest.length || otherTokens > 0) {
      const req = rest.reduce((a, r) => a + r.req, 0)
      out.push(`  other${rest.length ? ` (${rest.length} thread${rest.length === 1 ? '' : 's'})` : ''}: ${fmtTokens(otherTokens)} (${sh[top5.length + 1]}%); ${n0(req)} requests`)
    }
    out.push(reviewerLine(i.seven, i.w, c.total))
    for (const g of groupsOf(c.rows, i.meta).filter(g => movesRanking(g, c.rows)).slice(0, 3)) out.push(`${g.label}: ${g.ids.length} threads over ${g.days} day${g.days === 1 ? '' : 's'}, ${fmtTokens(g.tokens)} (${Math.round((g.tokens / c.total) * 100)}%): ${g.ids.slice(0, 6).join(', ')}${g.ids.length > 6 ? ', ...' : ''}`)
  }
  if (i.win && i.winFacts) out.push(windowLine(i.win, i.w, i.winFacts, i.meta))
  const notes = [`${scope} = the last ${i.n} UTC days to ${i.seven.to}: ${fmtTokens(c.total)} tokens, ${n0(c.req)} requests${i.weekPct !== null ? `, ${Math.round(i.weekPct)}% of the plan's 7 d window` : ''}`, ...(i.seven.unsplitDays ? [`${i.seven.unsplitDays} day(s) were recorded before the split by kind (their threads show a total only)`] : []), ...(i.extra ?? [])]
  out.push(notes.join(' · '))
  return out.slice(0, MAX_LINES)
}

// ---- the reads -----------------------------------------------------------------------------------------------------------------------------------------
// the rollup, brought up to date (only the new bytes are read); null when it was never folded: that fold is the job's, never the desk's
// "Cold" is also a rollup that is far behind its ledger (more than MAX_GAP_BYTES not folded), or whose files moved (a rotation: a recorded file is gone or shorter than its offset): the desk's
// minute timer and a tool call never fold more than that, a job does.
export const MAX_GAP_BYTES = 1_000_000
export async function warmRollup(h: Host, now: number): Promise<Rollup | null> {
  const home = await homeDir(h)
  const stored = await readJson<{ v?: number; files?: Record<string, number> } | null>(h, `${leanDir(home)}/rollup.json`, null)
  if (!stored || stored.v !== 2 || !stored.files || typeof stored.files !== 'object') return null
  let gap = 0
  const names = await ledgerFiles(h, home)
  for (const n of Object.keys(stored.files)) if (!names.includes(n)) return null // a recorded file was renamed or removed
  for (const n of names) {
    const size = await fileSize(h, `${leanDir(home)}/${n}`)
    if (size === null) continue
    const off = stored.files[n] ?? 0
    if (size < off) return null // shorter than folded: the fold starts again
    gap += size - off
    if (gap > MAX_GAP_BYTES) return null
  }
  return syncRollup(h, now)
}
const daysOf = (v: unknown): number => {
  const asked = Math.floor(Number(v))
  return asked >= 1 ? Math.min(MAX_SUMMARY_DAYS, asked) : SUMMARY_DAYS
}

export async function buildSummary(h: Host, ro: Rollup, o: { days?: number } = {}): Promise<string> {
  const now = await h.clock.now()
  const n = daysOf(o.days)
  const w = await weightsOf(h)
  const seven = spanFromRollup(ro, now, n)
  const info = await windowInfo(h)
  const u = await windowUsage(h).catch(() => null)
  const win = u ? spanFromRows(u.rows, info.start, now) : null
  // thread.json of the biggest threads of either scope (the rest is "other")
  const rows7 = consumersOf(seven, w).rows
  const ids = [...(win ? consumersOf(win, w).rows.slice(0, TOP_THREADS) : []), ...rows7].map(r => r.id)
  const meta = await metaOf(h, [...new Set(ids)])
  const known = new Set(rows7.filter(r => r.id !== '-').map(r => r.id))
  const extra = known.size > META_CAP ? [`work item / PR roll-up covers the ${META_CAP} biggest of ${known.size} threads`] : []
  return summaryLines({ seven, win, winFacts: win ? { ...info } : null, w, meta, n, weekPct: info.weekPct, extra }).join('\n')
}

// what the desk answers: the summary now (a warm rollup), or the last snapshot with its age and a started job (a cold one)
export async function summaryText(h: Host, o: { days?: number; ask?: () => Promise<string> } = {}): Promise<string> {
  const now = await h.clock.now()
  const ro = await warmRollup(h, now)
  if (ro) return buildSummary(h, ro, o)
  const home = await homeDir(h)
  const snap0 = await readJson<{ at?: number; days?: number; text?: string } | null>(h, SNAPSHOT(home), null)
  const snap = snap0 && snap0.days === daysOf(o.days) ? snap0 : null // (a snapshot of other days answers another question)
  const job = o.ask ? await o.ask().catch(() => '') : ''
  const age = (ms: number) => (ms >= 3_600_000 ? `${Math.round(ms / 3_600_000)} h` : ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.max(0, Math.round(ms / 1000))} s`)
  if (snap?.text && typeof snap.at === 'number') return `${snap.text}\n(last snapshot, ${age(Math.max(0, now - snap.at))} old: the ledger has not been folded into the rollup yet, a job does it${job ? `: ${job}` : ''})`
  return `no summary yet: the usage ledger has not been folded into the rollup, a job does that outside the desk${job ? `: ${job}` : ''}; ask again in a minute`
}

// the job's side (jobwork.ts budgetWork): fold the ledger (allowed here: a detached process), build the summary and keep it as the snapshot
export async function refreshSummary(h: Host, o: { days?: number } = {}): Promise<string> {
  const now = await h.clock.now()
  const ro = await syncRollup(h, now)
  const text = await buildSummary(h, ro, o)
  await atomicWrite(h, SNAPSHOT(await homeDir(h)), JSON.stringify({ at: now, days: daysOf(o.days), text }) + '\n').catch(() => undefined)
  return text
}
