// 1.0.48 overview-command (capability overview-command). `lean_thread overview` / /lean-agent:overview: what the desk pane displays, as plain markdown tables in chat.
// The text is BUILT BY THE MOD, never by a model turn: a pure function of the SAME view model the pane reads (view.ts loadViewCached) plus the two things the pane reads beside it
// (the doctor rows, the recent-threads table of desktable.ts). A field the pane gets later is one more cell here (THREAD_COLS, the row lists below), not a second data path.
// One table per section, in the pane's order, under a one-line heading; an empty section says "nothing". No prose.
import { OVER_PCT, stateOf } from './view'
import type { ClosedRow, NeedRow, NoticeRow, ThreadRow, View } from './view'
import { fmtTokens, headerText } from './formatusage'
import { approvalsShown, staleAreasLine } from './panehealth'
import { itemsOf, sortItems, ageText, modelChip, DEFAULT_DIR } from './panelist'
import type { SortDir, SortKey } from './panelist'
import { paneLine } from './selfedit'
import type { DoctorRows } from './doctorsnap'

// The sections of the text in the pane's order (header card: usage; Health card: health, standing approvals; Sessions card: sessions, closed), then the recent table
// (the desk's own table, desktable.ts). SECTION_IDS is what the spec compares with the pane's cards (PANE_CARDS): a card the pane gets without an entry there fails it.
export const SECTION_IDS = ['usage', 'health', 'standing', 'sessions', 'closed', 'recent'] as const
export type SectionId = (typeof SECTION_IDS)[number]
// the cards pane.tsx returns (the names of the `{xCard}` lines of its body) and the section(s) of this text that carry each; the notice of a press is a transient answer, not data
export const PANE_CARDS: Record<string, SectionId[] | 'transient'> = { headerCard: ['usage'], noticeCard: 'transient', healthCard: ['health', 'standing'], sessionsCard: ['sessions', 'closed'] }

export type OverviewIn = {
  view: View
  now: number
  version?: string
  doctor?: Pick<DoctorRows, 'problems' | 'notes' | 'info'> | null // the pane's doctor rows (doctorsnap.ts), when a check ran
  recent?: string // buildTable(...).text of desktable.ts ('' = nothing)
  sort?: { key: SortKey; dir?: SortDir | 'auto' } // pane.sort / pane.sortDir
}

const cell = (s: unknown, max = 120): string => {
  const t = String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|')
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}
// a session / closed row cuts each cell at CELL_MAX (a desk of 75 threads stays far under the tool result cap, cap.ts); the health and approval rows are few and say it all (TEXT_MAX)
const CELL_MAX = 48
const TEXT_MAX = 240
const table = (head: string[], rows: string[][], max = CELL_MAX, maxes: number[] = []): string => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map(r => `| ${r.map((c, i) => cell(c, maxes[i] ?? max) || '-').join(' | ')} |`)].join('\n')
const section = (title: string, body: string): string => `### ${title}\n${body || 'nothing'}`
const utc = (ms: number): string => `${new Date(ms).toISOString().slice(11, 16)} UTC`
const stripHost = (scope: string): string => scope.replace(/^(Azure DevOps|GitHub) /, '')

// a thread's row: every column is one function of the pane's ThreadRow, so a field added to the row (a PR link, a check) is one more entry here
export const THREAD_COLS: { head: string; max?: number; cell: (t: ThreadRow, needs: NeedRow[]) => string }[] = [
  { head: 'id', cell: t => t.id },
  { head: 'title', cell: t => t.title },
  { head: 'state', cell: t => stateOf(t).word },
  { head: 'running', cell: t => t.run },
  { head: 'queued', cell: t => String(t.unread ?? 0) },
  { head: 'needs you', cell: (t, needs) => needs.filter(n => n.thread === t.id).map(n => n.kind).join(', ') || (t.pending ? 'approve' : t.noReport ? 'no report' : '') },
  { head: 'branch / review', cell: t => [t.branch, t.sha ? `${t.sha} ${t.review}` : '', t.ready ? 'ready to push' : ''].filter(Boolean).join(' · ') },
  { head: 'usage', cell: t => (t.cost > 0 ? fmtTokens(t.cost) : '') },
  // 1.0.48: the PR link (never cut: a cut link is no link) and the first line of the last "Check PR" snapshot, as the pane's PR card shows them
  { head: 'PR', max: 200, cell: t => (t.pr ? [t.pr.url, t.pr.check?.lines[0]].filter(Boolean).join(' · ') : '') },
  { head: 'last', cell: t => t.lastReport || t.last },
]

function usageRows(v: View, version?: string): string[][] {
  const rows: string[][] = []
  if (v.spend) rows.push(['usage', headerText(v.spend)])
  if (v.window) rows.push(['window', v.window])
  const d = v.desk
  const chip = d.model ? `${modelChip(d.model, d.effort) || d.model}${v.deskModel ? ' (not the pin)' : ''}` : ''
  if (chip) rows.push(['desk model', chip])
  if (d.context > 0) rows.push(['desk context', d.limit > 0 ? `${fmtTokens(d.context)} of ${fmtTokens(d.limit)} (${Math.round((d.context / d.limit) * 100)}%)` : fmtTokens(d.context)])
  if (version) rows.push(['version', version])
  return rows
}

function healthRows(v: View, doctor: OverviewIn['doctor']): string[][] {
  const rows: string[][] = []
  for (const m of v.errors) rows.push(['error', m])
  for (const n of v.notices.filter((x: NoticeRow) => !x.info)) rows.push([n.budget ? 'budget' : n.warn ? 'fix' : 'error', n.text])
  if (v.deskModel && !v.deskModelRed) rows.push(['desk model', v.deskModel])
  const withCard = new Set(v.threads.map(t => t.id))
  for (const n of v.needs.filter(x => !x.thread || !withCard.has(x.thread))) rows.push([n.kind, n.text])
  const d = v.desk
  if (d.limit > 0 && d.context > 0 && Math.round((d.context / d.limit) * 100) >= OVER_PCT) rows.push([d.restarting ? 'info' : 'fix', d.restarting ? `restarting the desk (context ${fmtTokens(d.context)} of ${fmtTokens(d.limit)}): a new session opens by itself` : `desk context ${fmtTokens(d.context)} of ${fmtTokens(d.limit)}: press Restart desk when it suits you`])
  const carded = new Set([...v.threads, ...v.closed].map(t => t.id))
  for (const g of v.inbox.filter(x => !carded.has(x.from) && x.unread.length > 0)) rows.push(['fix', `${g.from}: ${g.unread.length} unread message(s) (the pane's Health card shows them)`]) // senders without a thread card
  for (const m of doctor?.problems ?? []) rows.push(['fix', m])
  for (const m of doctor?.notes ?? []) rows.push(['fix', m])
  for (const n of v.notices.filter(x => x.info && /^wipr/.test(x.key))) rows.push(['info', n.text])
  for (const m of doctor?.info ?? []) rows.push(['info', m])
  if (v.deskModelStatus && !v.deskModel) rows.push(['info', v.deskModelStatus])
  const stale = staleAreasLine(v.projects)
  if (stale) rows.push(['info', stale])
  if (!doctor) rows.push(['info', 'no setup check has run yet (the pane shows its findings after the first one); mcp findings are shown by the pane only'])
  if (v.archived) rows.push(['info', `${v.archived} read message(s) older than 7 days are archived`])
  return rows
}

// the pane's "Standing approvals" group: what went out under a standing approval, the grants still live, the written ones, self-edit, delivery rules, own-PR lines
function standingRows(v: View): string[][] {
  const rows: string[][] = []
  const st = v.standing
  const sent = new Set((st?.sent ?? []).map(s => s.grant).filter(Boolean))
  for (const s of st?.sent ?? []) rows.push([s.thread, s.text])
  for (const g of (st?.grants ?? []).filter(x => !sent.has(x.id))) rows.push([g.thread, `standing approval for status changes on ${stripHost(g.scope)} until ${utc(g.exp)}`])
  const ws = new Set((v.writes?.sent ?? []).map(s => s.grant).filter(Boolean))
  for (const s of v.writes?.sent ?? []) rows.push([s.thread, s.text])
  for (const g of (v.writes?.grants ?? []).filter(x => !ws.has(x.id))) rows.push([g.thread, `your instruction '${g.quote.slice(0, 80)}' allows ${g.kinds.join(', ')} on ${stripHost(g.scope)} (${g.used}/${g.cap} writes) until ${utc(g.exp)}`])
  for (const g of v.selfEdit?.grants ?? []) rows.push([g.thread, `${paneLine(g)} until ${utc(g.exp)}`])
  for (const r of v.deliverRules ?? []) rows.push(['desk', r.line])
  for (const n of v.notices.filter(x => x.info && !/^wipr/.test(x.key))) rows.push([n.thread ?? 'desk', n.text])
  return rows
}

export function overviewText(i: OverviewIn): string {
  const v = i.view
  const key = i.sort?.key ?? 'thread'
  const dir = !i.sort?.dir || i.sort.dir === 'auto' ? DEFAULT_DIR[key] : i.sort.dir
  const sorted = sortItems(itemsOf(v.threads, v.closed, v.needs), key, dir) // the pane's own order (panelist.ts)
  const live = sorted.filter(x => x.t).map(x => x.t!)
  const closed = sorted.filter(x => x.c).map(x => x.c as ClosedRow)
  const stand = standingRows(v)
  const apN = approvalsShown(v.approvals?.n, stand.length)
  const needN = sorted.filter(x => x.needs).length
  const bits = [needN ? `${needN} need${needN === 1 ? 's' : ''} you` : '', v.unread ? `${v.unread} unread` : ''].filter(Boolean)
  const out: Record<SectionId, string> = {
    usage: section('Usage', usageRows(v, i.version).length ? table(['what', 'value'], usageRows(v, i.version), TEXT_MAX) : ''),
    health: section('Health', healthRows(v, i.doctor).length ? table(['kind', 'text'], healthRows(v, i.doctor), TEXT_MAX) : ''),
    standing: section(`Standing approvals${apN > 0 ? ` (${apN} active)` : ''}`, stand.length ? table(['thread', 'approval'], stand, TEXT_MAX) : ''),
    sessions: section(`Sessions (${live.length}${bits.length ? ` · ${bits.join(' · ')}` : ''})`, live.length ? table(THREAD_COLS.map(c => c.head), live.map(t => THREAD_COLS.map(c => c.cell(t, v.needs))), CELL_MAX, THREAD_COLS.map(c => c.max ?? CELL_MAX)) : ''),
    closed: section(`Closed (${closed.length})`, closed.length ? table(['id', 'title', 'closed', 'usage', 'last'], closed.map(c => [c.id, c.title, ageText(c.activity, i.now), c.cost > 0 ? fmtTokens(c.cost) : '', c.last])) : ''),
    recent: section('Recent threads and deliveries', i.recent ?? ''),
  }
  const head = `lean-agent overview${i.version ? ` ${i.version}` : ''} · the pane as tables`
  return [head, ...SECTION_IDS.map(id => out[id])].join('\n\n')
}
