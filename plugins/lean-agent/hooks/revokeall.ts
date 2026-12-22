// REVOKE ALL APPROVALS (1.0.41, capability revoke-all-approvals): ONE place that lists everything that currently lets something happen without a question, and ONE order that takes it
// all back. Read-only list: `approvalEntries` / `approvalsText` (lean_thread action-list ends with it, the pane counts it). `revokeAllOrdered` is `lean_thread revoke-all`: it needs the
// user's OWN typed order (recorded by the desk, never a tool's or a thread's text; an imperative, at most 2 h old, no negation, no question; one order = one revoke-all, the gate
// of cleanup-run / prune-worktrees). The pane's "Revoke all approvals" press is the user's own click: `revokeAllNow` (no gate).
// What goes: written approvals, standing 24 h approvals (pane / dialog), thread status approvals, own-PR defaults, self-edit grants, the allow-mcp / allow-edit / allow-cmd grants
// threads hold for workers, and the user-typed standing delivery rules (memory items: retired, kept as retired items). What stays: requests already sent; the rules the user wrote in
// config.json (their file); a pending request is never dropped: one a revoked approval had approved or was holding goes back to "waiting for your Approve" and its thread is told once.
import { homeDir } from './state'
import { liveNames } from './threadidx'
import type { Host } from './state'
import { PLAIN_HINT, recentPrompts, seenSince, userOrigin } from './humanprompts'
import { STANDING_TTL_MS, backToWaiting, logHistory, revokeGrant, rows, standingCover, standingView } from './deskactions'
import { WRITES_TTL_MS, coverStillHolds, ownActive, ownRevoked, ownRows, revokeOwnThreads, revokeWrites, writesView } from './deskwrites'
import { readNoticeRows } from './notices'
import { SELF_EDIT_TTL_MS, revokeSelfEdit, selfEditView } from './selfedit'
import { mcpWriteView, revokeMcpWrite } from './mcpwrite'
import { sameServer } from './mcpgrant'
import { nameMatches } from './profile'
import { deliverRules, ruleLine } from './deliverrule'
import { readItems, retireItem } from './memory'
import { revokeWorkerGrants, workerGrantRows } from './guard'
import { cancelHeld, holdsView } from './sendhold'
import { ownConfig, ownCovers } from './ownpr'
import { revokeIn } from './writeinstr'
import { liveWindow, onLine, stopWindow } from './approveall'

export type Kind = 'approve-all window' | 'written approval' | 'standing 24 h approval' | 'status approval' | 'own-PR default' | 'self-edit' | 'user MCP grant' | 'worker grant' | 'delivery rule' | 'config rule'
export const KINDS: Kind[] = ['approve-all window', 'written approval', 'standing 24 h approval', 'status approval', 'own-PR default', 'self-edit', 'user MCP grant', 'worker grant', 'delivery rule', 'config rule']
export type Cat = 'pr' | 'workitem' | 'deliver' | 'edit' | 'mcp'
export type Entry = { id: string; kind: Kind; thread: string; covers: string; ts: number; source: string; exp: number | null; cats: Cat[]; revocable: boolean; row?: string /* 1.0.47: the pane's own-PR line (notice key) this entry stands for */ }
export type Scope = { thread?: string; cat?: Cat; label: string }
export const MAX_LINES = 40
const WORDS_MS = 2 * 60 * 60 * 1000
const USED = 'revokeall.used'
const utc = (ts: number): string => `${new Date(ts).toISOString().slice(0, 16).replace('T', ' ')} UTC`

// ---- the typed order
const norm = (s: string): string => s.toLowerCase().replace(/[`'"“”‘’]/g, ' ').replace(/\s+/g, ' ').trim()
const NOT_AN_ORDER = /\b(don t|dont|do not|never|no need|not now|without|later|what would|what does|what is|how do|how does|show|list|which|why|whether|if you|when i)\b/
const EXCEPT = /\b(except|excluding|exclude|but|keep|besides|apart from|other than|aside from|leave|not t\d)\b/
const WHAT ='(?:(?:my|the|your|these|those|of my|of the|of your)\\s+)*(?:(?:standing|written|own pr|own-pr|remote|24 h|24h|pr|work item)\\s+)*'
const ORDER = new RegExp(`^(?:revoke|remove|cancel|clear|withdraw|take back|end|stop)\\s+(?:all|every|each)\\s+${WHAT}(?:approvals?|grants?|permissions?|allowances?|writes|write approvals?|standing approvals?)\\b|^(?:revoke|cancel|clear|withdraw)\\s+everything\\b|^(?:lean_thread\\s+)?revoke-all\\b|^/lean-agent:revoke\\s+all\\b`)
// 1.0.67: a revoke or stop the user typed ends an approve-all window, however long the prompt is (one over PROMPT_MAX is not recorded and gives nothing)
export async function stopByWords(h: Host, e: unknown, inApp: boolean): Promise<void> {
  if (!userOrigin(e, inApp)) return
  const t = (e as { text: string }).text
  if (asksRevokeAll(t) || revokeIn(t) || /\brevok|\bstop (?:all|editing|everything)\b/i.test(t)) await stopWindow(h, 'your typed words')
}
export function asksRevokeAll(text: string): boolean {
  const t = norm(text)
  if (EXCEPT.test(t)) return false // "revoke all approvals except t5" is a different order: the mod never guesses what it should keep
  if (/^\/lean-agent:revoke\s+all\b/.test(t)) return true
  if (NOT_AN_ORDER.test(t)) return false
  let rest = t
  let polite = false
  for (let i = 0; i < 4; i++) {
    const m = /^(?:please|pls|ok(?:ay)?|yes|yep|sure|now|and|then|go ahead(?: and)?|can you|could you|would you|will you)[\s,.:;-]+/.exec(rest)
    if (!m) break
    polite = polite || /(?:can|could|would|will) you/.test(m[0])
    rest = rest.slice(m[0].length)
  }
  if (/\?/.test(t) && !polite) return false
  return ORDER.test(rest)
}
// "of t5", "for work items", "for deliver": the same words narrow it
export function scopeOfOrder(text: string): Scope {
  const t = norm(text)
  const thread = /(?<![\w-])(t\d{1,9})(?![\w-])/.exec(t)?.[1]
  const cat: Cat | undefined = /\bwork ?items?\b/.test(t) ? 'workitem' : /\b(?:prs?|pull requests?)\b/.test(t) ? 'pr' : /\bdeliver\w*\b/.test(t) ? 'deliver' : /\bedit\w*\b/.test(t) ? 'edit' : /\bmcp\b/.test(t) ? 'mcp' : undefined
  const label = [thread ? `of ${thread}` : '', cat ? `for ${cat === 'workitem' ? 'work items' : cat === 'pr' ? 'PRs' : cat === 'deliver' ? 'deliver' : cat === 'edit' ? 'edits' : 'MCP'}` : ''].filter(Boolean).join(' ')
  return { ...(thread ? { thread } : {}), ...(cat ? { cat } : {}), label: label || 'everything' }
}
async function askedRevokeAll(h: Host): Promise<{ ts: number; text: string } | null> {
  const now = await h.clock.now()
  const used = Number(await h.store.get(USED).catch(() => 0)) || 0
  const hit = [...(await recentPrompts(h).catch(() => []))].reverse().find(p => p.ts > used && now - p.ts <= WORDS_MS && asksRevokeAll(p.text))
  return hit ? { ts: hit.ts, text: hit.text } : null
}

// ---- the list
function sourceOfQuote(q: string): string {
  if (/in the pane on request/.test(q)) return 'pane button'
  if (/^you typed .* in the desk's dialog/.test(q)) return "typed answer in the desk's question"
  if (/in the desk's dialog on request|in a dialog \(offer/.test(q)) return "answer to the desk's question"
  return `your typed words "${q.slice(0, 50)}"`
}
// 1.0.47: the pane lists a LINE per own PR / own work item / review (notice ownpr:tN:<pr> or ownpr:tN:wi<id>, ownpr.ts). A line outlives what it says: the thread closed, "stop writes" took
// the default back, the thread took a newer PR, or it is a work item line (no entry of its own until now). Each of those lines is an entry too, so the count behind "Revoke all approvals (N)"
// is never 0 while the pane shows the lines, and the press takes back what each line promises (the thread's default is marked revoked and the line goes).
const OWN_LINE = /^ownpr[_:](t\d{1,9})[_:](wi)?(\d{1,9})$/
export const MAX_LINE_ENTRIES = 500
export async function approvalEntries(h: Host, opts: { notices?: { key: string; text: string }[] } = {}): Promise<Entry[]> {
  const home = await homeDir(h)
  const out: Entry[] = []
  const win = await liveWindow(h)
  if (win) out.push({ id: win.id, kind: 'approve-all window', thread: '*', covers: `every routine remote write of every thread (${await onLine(h)})`, ts: win.start, source: 'your typed /lean-agent:approve-all', exp: win.until, cats: ['pr', 'workitem'], revocable: true })
  const ownPr = new Map<string, number>() // thread -> the PR its active default is for
  for (const g of (await writesView(h)).grants) {
    const human = /^you (pressed|chose|typed) /.test(g.quote) || /^you answered /.test(g.quote)
    const wi = /work item/.test(g.scope)
    out.push({ id: g.id, kind: /^you (pressed|chose|typed) /.test(g.quote) ? 'standing 24 h approval' : 'written approval', thread: g.thread, covers: `${g.scope.replace(/^(Azure DevOps|GitHub) /, '')} · ${g.kinds.join(', ')} · ${g.used}/${g.cap} writes`, ts: g.exp - WRITES_TTL_MS, source: human ? sourceOfQuote(g.quote) : `your typed words "${g.quote.slice(0, 50)}"`, exp: g.exp, cats: [wi ? 'workitem' : 'pr'], revocable: true })
  }
  const st = await standingView(h)
  for (const g of st.grants) out.push({ id: g.id, kind: 'status approval', thread: g.thread, covers: `${g.scope.replace(/^(Azure DevOps|GitHub) /, '')} · status changes (${g.statuses.join(', ') || 'resolve'})`, ts: g.exp - STANDING_TTL_MS, source: g.src ? sourceOfQuote(g.src) : 'pane button or answer to the desk\'s question', exp: g.exp, cats: ['pr'], revocable: true })
  const cfgOn = (await ownConfig(h).catch(() => ({ on: false }))).on
  if (cfgOn) {
    const rev = await ownRevoked(h)
    for (const r of await ownRows(h)) if (r.state !== 'closed' && ownActive(rev, r.id, r.since)) {
      ownPr.set(r.id, r.pr)
      out.push({ id: `own:${r.id}`, kind: 'own-PR default', thread: r.id, covers: `replies, comments and labels on PR ${r.pr}; PR links and work item moves only for a work item the thread created or its brief and branch name together (the work item a thread was only started for asks once)`, ts: r.since, source: 'the thread owns the PR (it opened it, or you passed it)', exp: null, cats: ['pr', 'workitem'], revocable: true, row: `ownpr_${r.id}_${r.pr}` })
    }
  }
  // the pane's own-PR lines (the view hands the notices it read)
  const lines = (opts.notices ?? (await readNoticeRows(h, { only: 'ownpr_', max: MAX_LINE_ENTRIES }).catch(() => []))).filter(n => OWN_LINE.test(n.key)) // (notices the view read are all counted: the pane shows every one)
  for (const n of lines) {
    const m = OWN_LINE.exec(n.key)!
    const thread = m[1]!
    const wi = !!m[2]
    if (!wi && ownPr.get(thread) === Number(m[3])) continue // (the line of the active default: the entry above)
    out.push({ id: `row:${n.key}`, kind: 'own-PR default', thread, covers: wi ? `work item ${m[3]}: its move to Reviewing when ${thread} owns a PR (a line in the pane)` : `PR ${m[3]}: its replies and comments (a line in the pane${ownPr.has(thread) ? ': an older PR of the thread' : '; no active default behind it now: the thread closed, or you took it back'})`, ts: 0, source: 'the own-PR line of the pane (ownpr.ts)', exp: null, cats: wi ? ['workitem'] : ['pr', 'workitem'], revocable: true, row: n.key })
  }
  for (const g of (await selfEditView(h)).grants) out.push({ id: g.id, kind: 'self-edit', thread: g.thread, covers: `its own edits in ${g.roots.join(', ')}`, ts: g.exp - SELF_EDIT_TTL_MS, source: g.by === 'words' ? `your typed words "${g.quote.slice(0, 50)}"` : g.by === 'pane' ? 'pane button' : "answer to the desk's question", exp: g.exp, cats: ['edit'], revocable: true })
  // 1.0.45: an MCP write the USER allowed through the desk's question (mcpwrite.ts): a grant of its own, signed, with its server, tools and expiry
  for (const g of (await mcpWriteView(h)).grants) out.push({ id: g.id, kind: 'user MCP grant', thread: g.thread, covers: `MCP writes of ${g.server} (${g.tools.length ? g.tools.join(', ') : 'every write tool'}) for ${g.thread} and its workers`, ts: g.ts, source: "answer to the desk's question", exp: g.exp, cats: ['mcp'], revocable: true })
  // the live threads only (threadidx.ts): a closed thread holds no grant, and the list must cost the same in a desk with 2000 thread folders (desknever.test.ts)
  const names = await liveNames(h, home).catch(() => [] as { name: string }[])
  for (const t of names.map(n => n.name).filter(n => /^t\d{1,9}$/.test(n))) {
    const rowsOf = await workerGrantRows(h, t).catch(() => [])
    // an `allow-mcp-write` line of a brief is a REQUEST: the guard does not honour it alone, so it is no active grant (requestedMcpWrites lists it apart)
    for (const g of rowsOf) {
      const active = g.list.filter(x => !x.startsWith('allow-mcp-write '))
      if (active.length) out.push({ id: `g:${t}:${g.at}`, kind: 'worker grant', thread: t, covers: active.join(', '), ts: g.at, source: "the thread's own Agent call (allow-* lines)", exp: g.at + g.ttl, cats: ['mcp'], revocable: true })
    }
  }
  const items = await readItems(h, home).catch(() => [])
  for (const r of await deliverRules(h, home)) out.push({ id: r.id, kind: 'delivery rule', thread: r.scope === 'desk' || r.scope === 'global' ? r.scope : r.scope.replace(/^thread:/, ''), covers: ruleLine(r), ts: items.find(i => i.id === r.id)?.created ?? 0, source: 'your /lean-agent:remember (typed)', exp: null, cats: ['deliver'], revocable: true })
  if (st.rules > 0) out.push({ id: 'config:actions.standing', kind: 'config rule', thread: '*', covers: `${st.rules} rule${st.rules === 1 ? '' : 's'} in config.json actions.standing`, ts: 0, source: 'your config.json', exp: null, cats: ['pr', 'workitem'], revocable: false })
  return out
}
const inScope = (e: Entry, s: Scope): boolean => (!s.thread || e.thread === s.thread) && (!s.cat || e.cats.includes(s.cat))

export function entryLine(e: Entry): string {
  return `  ${e.id} · ${e.thread} · ${e.covers} · ${e.ts ? `given ${utc(e.ts)}` : e.row ? 'given: when the line was written' : 'given: by your file'} · ${e.source} · ${e.exp ? `until ${utc(e.exp)}` : e.kind === 'config rule' ? 'until you edit the file' : e.kind === 'delivery rule' ? 'until retired' : 'until the thread closes'}`
}
// grouped by kind, newest first, at most 40 entry lines, then "N more"
export function approvalsText(all: Entry[], head = true): string {
  if (!all.length) return head ? 'no approval is active: every remote write, self-edit and overwrite is asked' : ''
  const lines: string[] = []
  let shown = 0
  for (const k of KINDS) {
    const es = all.filter(e => e.kind === k).sort((a, b) => b.ts - a.ts)
    if (!es.length) continue
    const keep = es.slice(0, Math.max(0, MAX_LINES - shown))
    if (!keep.length) continue
    lines.push(`${k} (${es.length}):`, ...keep.map(entryLine))
    shown += keep.length
  }
  if (all.length > shown) lines.push(`... ${all.length - shown} more`)
  return `${head ? `everything that lets something happen without a question (${all.length}; the user types "revoke all approvals", then lean_thread revoke-all takes it all back):\n` : ''}${lines.join('\n')}`
}
// the `allow-mcp-write: <server>` lines of the briefs a thread gave its workers (still inside their TTL): REQUESTS, not approvals (the guard does not honour them alone),
// unless the user has since allowed that server for that thread through the desk (then the user's grant above is the active one)
export async function requestedMcpWrites(h: Host): Promise<string[]> {
  const home = await homeDir(h)
  const user = (await mcpWriteView(h)).grants
  const out: string[] = []
  const names = await liveNames(h, home).catch(() => [] as { name: string }[])
  for (const t of names.map(n => n.name).filter(n => /^t\d{1,9}$/.test(n))) {
    const asked = new Set<string>()
    for (const g of await workerGrantRows(h, t).catch(() => [])) for (const x of g.list) if (x.startsWith('allow-mcp-write ')) asked.add(x.slice('allow-mcp-write '.length))
    for (const s of asked) {
      if (user.some(u => u.thread === t && (sameServer(u.server, s) || nameMatches(s, u.server)))) continue // (display only: the brief's tolerant name)
      out.push(`  ${t} · allow-mcp-write ${s} · requested by ${t}, not active: needs the user's approval (desk: allow-mcp-write ${t}, target {mcp: "${s}"}, asked with Allow / Not now)`)
    }
  }
  return out
}
export async function requestedMcpText(h: Host): Promise<string> {
  const l = await requestedMcpWrites(h)
  return l.length ? `\nMCP writes requested in worker briefs (no approval: the guard still refuses them until the user allows them):\n${l.join('\n')}` : ''
}
export async function approvalCount(h: Host): Promise<number> {
  return (await approvalEntries(h).catch(() => [])).filter(e => e.revocable).length
}
// the pane's number: what can be revoked, and by thread
export function countOf(all: Entry[]): { n: number; byThread: Record<string, number> } {
  const es = all.filter(e => e.revocable)
  const byThread: Record<string, number> = {}
  for (const e of es) byThread[e.thread] = (byThread[e.thread] ?? 0) + 1
  return { n: es.length, byThread }
}

// ---- revoke
export type Told = (thread: string, text: string) => Promise<void>
const plural = (n: number, w: string): string => `${n} ${w}${n === 1 ? '' : 's'}`
export type Revoked = { ok: boolean; text: string; n: number; line: string /* 1.0.47: the short outcome the pane shows: how many, which kinds, how many requests went back to waiting, how many threads were told */; told: number }
export async function revokeAllNow(h: Host, scope: Scope, who: string, tell?: Told): Promise<Revoked> {
  const all = (await approvalEntries(h)).filter(e => e.kind === 'approve-all window' || inScope(e, scope)) // (any revoke, of one thread too, ends that window)
  const todo = all.filter(e => e.revocable)
  const left = all.filter(e => !e.revocable)
  const done: Entry[] = []
  const home = await homeDir(h)
  // 1.0.47: the own-PR default of every thread in the list (its active default and each line of the pane) goes in ONE write: the threads are marked revoked from now on and their lines go
  const ownOk = await revokeOwnThreads(h, [...new Set(todo.filter(e => e.kind === 'own-PR default').map(e => e.thread))]).then(() => true, () => false)
  for (const e of todo) {
    let ok = false
    if (e.kind === 'approve-all window') ok = await stopWindow(h, who)
    else if (e.kind === 'written approval' || e.kind === 'standing 24 h approval') ok = e.id.startsWith('w') ? (await revokeWrites(h, { id: e.id }, who)).ok : false
    else if (e.kind === 'status approval') ok = (await revokeGrant(h, e.id, who)).ok
    else if (e.kind === 'own-PR default') ok = ownOk
    else if (e.kind === 'self-edit') ok = (await revokeSelfEdit(h, { id: e.id }, who)).ok
    else if (e.kind === 'user MCP grant') ok = (await revokeMcpWrite(h, { id: e.id }, who)).ok
    else if (e.kind === 'worker grant') ok = (await revokeWorkerGrants(h, e.thread)) > 0
    else if (e.kind === 'delivery rule') ok = (await retireItem(h, home, e.id, { role: 'desk' }).catch(() => ({ ok: false }))).ok
    if (ok) done.push(e)
  }
  // what depended on them goes back to waiting; a pending request is never dropped
  // (only the threads that lost an entry that can SEND a write: a revoked self-edit or worker grant moves no request)
  const WRITERS: Kind[] = ['written approval', 'standing 24 h approval', 'status approval', 'own-PR default']
  const threads = [...new Set(done.filter(e => WRITERS.includes(e.kind)).map(e => e.thread).filter(t => /^t\d{1,9}$/.test(t)))]
  const back = new Map<string, string[]>()
  const note = (thread: string, id: string) => back.set(thread, [...(back.get(thread) ?? []), id])
  // is the request still covered by something that stays (another grant, a config.json rule, the own-PR default of a thread that was not revoked)?
  const covered = async (r: { id: string; thread: string; kind: string; params: Record<string, unknown> }): Promise<boolean> =>
    (await coverStillHolds(h, r.id).catch(() => false)) || !!(await standingCover(h, r.thread, r.kind as never, r.params as never).catch(() => null)) || !!(await ownCovers(h, r.thread, r.kind as never, r.params as never).catch(() => ({ ok: false }))).ok
  for (const x of await holdsView(h).catch(() => [])) {
    if (!threads.includes(x.thread)) continue
    const r = (await rows(h)).find(q => q.id === x.id)
    if (r && (await covered(r))) continue
    await cancelHeld(h, x.id).catch(() => undefined) // (the hold ends; the request stays pending for the user's own Approve)
    note(x.thread, x.id)
  }
  for (const x of await backToWaiting(h, threads, covered).catch(() => [])) note(x.thread, x.id)
  let told = 0
  if (tell) {
    for (const [thread, ids] of back) {
      const mine = done.filter(e => e.thread === thread).map(e => e.id)
      await tell(thread, `The user revoked your standing approval${mine.length === 1 ? '' : 's'} ${mine.join(', ')}; your request${ids.length === 1 ? '' : 's'} ${ids.join(', ')} ${ids.length === 1 ? 'is' : 'are'} waiting for the user's Approve at the desk. Nothing was sent. Do not send ${ids.length === 1 ? 'it' : 'them'} again; carry on with other steps.`).then(() => told++, () => undefined)
    }
  }
  const counts = KINDS.map(k => ({ k, n: done.filter(e => e.kind === k).length })).filter(c => c.n)
  const notDone = todo.length - done.length
  const text = !todo.length
    ? `nothing to revoke ${scope.label === 'everything' ? '' : `${scope.label}: `}no approval the mod can revoke is active${scope.label === 'everything' ? '' : ' for that'}${left.length ? `. Left: ${left.map(e => `${e.covers} (written by you in your own file; edit config.json or lean_config to change it)`).join('; ')}` : ''}. Requests already sent stay sent`
    : `revoked ${done.length} (${scope.label}): ${counts.map(c => `${c.n} ${c.k}${c.n === 1 ? '' : 's'}`).join(', ') || 'none'}${notDone ? `; ${plural(notDone, 'entry')} could not be revoked (already gone, or the store refused)` : ''}. ${back.size ? `${[...back.values()].flat().length} request${[...back.values()].flat().length === 1 ? '' : 's'} (${[...back.values()].flat().join(', ')}) went back to "waiting for your Approve" (never dropped); ${told} thread${told === 1 ? '' : 's'} told once. ` : ''}Left: ${left.length ? `${left.map(e => `${e.covers} (${e.id}: written by you in your own file; edit config.json or lean_config to change it)`).join('; ')}; ` : ''}requests already sent stay sent (a send cannot be taken back). Nothing was sent now. Written words you typed earlier ("stop writes") may already have ended some before this call`
  for (const t of threads) await logHistory(h, t, { kind: 'revoke-all', by: who, count: done.filter(e => e.thread === t).length }).catch(() => undefined)
  const waiting = [...back.values()].flat().length
  const line = !todo.length
    ? `nothing to revoke${scope.label === 'everything' ? '' : ` (${scope.label})`}: no approval the mod can revoke is active. 0 threads told`
    : `revoked ${done.length} of ${todo.length} approval${todo.length === 1 ? '' : 's'} (${scope.label}): ${counts.map(c => `${c.n} ${c.k}${c.n === 1 ? '' : 's'}`).join(', ') || 'none'}; ${plural(told, 'thread')} told${waiting ? ` (${plural(waiting, 'request')} went back to "waiting for your Approve", never dropped)` : ' (no request of theirs was waiting on an approval)'}. Nothing was sent now`
  return { ok: true, text, n: done.length, line, told }
}

// `lean_thread revoke-all`: only on the user's own typed order
export async function revokeAllOrdered(h: Host, tell?: Told): Promise<{ ok: boolean; text: string; n: number }> {
  const ask = await askedRevokeAll(h)
  if (!ask) {
    const list = approvalsText(await approvalEntries(h))
    return { ok: false, n: 0, text: `not done: no message typed by you ${await seenSince(h)} (last 2 h) orders it. Nothing was revoked. Ask the user, then they type it (for example "revoke all approvals", "revoke all approvals of t5", "stop all writes"; a question or a negation is no order). ${PLAIN_HINT}.\n${list}` }
  }
  await h.store.set(USED, ask.ts).catch(() => undefined) // spent: one typed order = one revoke-all
  return revokeAllNow(h, scopeOfOrder(ask.text), 'user, typed order', tell)
}
