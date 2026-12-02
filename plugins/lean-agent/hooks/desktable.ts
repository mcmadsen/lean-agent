// 1.0.46 desk-recent-table. Field (1.0.45): "the desk should always show a table of recent threads and their deliveries in chat". A file a thread produced was delivered to Downloads, the
// desk named the path inside a long reply, the thread was closed, and the user later asked "you never moved it?": the table covered open threads only and the model composed it from memory.
// The mechanism (chosen over a typed step output and an after-reply card): the MOD builds the table text, a pure function of the live-thread index (threadidx.ts, the same index the pane
// reads), the delivery ledger (deliverledger.ts), the desk's report records and the files themselves (a bounded fs.stat: the desk's own Read is refused under Downloads). prompt.submit
// of the desk (register.tsx) hands it to the desk as one context block, and the replies of deliver / close hand it over when the news arises inside a turn; the desk only copies it.
// The show-rule (script, so the table costs tokens only when there is news):
//   a table is handed over when it differs from the one handed over last AND (a thread finished, closed or delivered since then, or a thread waits for the user, or a delivered file is
//   NOT found), or when the user asked for the list. An unchanged table never repeats; a reply that adds no news adds no table.
// Cost: light (desknever.ts): at most 16 live + 10 closed thread folders are looked at (never a listing of the folders), the desk's report file when it is under 512 KB, at most 8 fs.stat.
import { homeDir, leanDir, readJson, readJsonl, threadsDir, writeJson } from './state'
import type { Host } from './state'
import { liveNames, readIndex } from './threadidx'
import { readLedger } from './deliverledger'
import type { Delivery } from './deliverledger'
import { cfgRaw } from './budgetcfg'
import { answerInfo } from './msgstate'

export const ROWS_DEFAULT = 5 // config threads.recentTable: the newest finished / closed threads kept in the table
export const MINUTES_DEFAULT = 60 // config threads.recentTableMinutes: how long a closed thread stays
export const MAX_ROWS = 8 // rows of the table, whatever the settings say
export const MAX_STATS = 8 // fs.stat calls for the delivered files
const LIVE_LOOK = 16 // live thread folders looked at
const CLOSED_LOOK = 10 // newest closed thread folders looked at
const NOINDEX_LOOK = 24
const RECORDS_MAX = 512 * 1024 // the desk's report file is read when it is at most this big (a bigger one: states from thread.json only)
const MIN = 60_000

type Rec = { ts?: number; from?: string; kind?: string; state?: string; text?: string }
type T = { id?: string; title?: string; state?: string; closedAt?: number; finished?: number; lastWake?: number }
export type Row = { id: string; title: string; state: string; rank: number; waiting: boolean; delivered: string; next: string; news: number; check: string }
export type Built = { rows: Row[]; more: number; text: string; sig: string; news: number; attention: boolean; stats: number }

const num = (id: string): number => Number(id.slice(1))
const one = (s: unknown, max: number): string => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

// a path in a table cell: never cut (it has to open), a pipe escaped, a control character a space
const pathCell = (p: string): string => p.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\|/g, '\\|')

// a deliver the thread's report asks the desk for that has not happened: the report names a file in scratch/ and a deliver (or a user folder), says nothing like "nothing to deliver",
// and the ledger holds no delivery of a file of that name (or any delivery after the report)
export function pendingDeliver(text: string, at: number, ledger: Delivery[]): boolean {
  const m = /\bscratch\/([^\s,;:)'"`]+)/i.exec(text)
  if (!m) return false
  if (!/\bdeliver\w*\b|\bto (~\/)?(Downloads|Desktop|Documents)\b/i.test(text)) return false
  if (/\b(nothing|no|not|never|n't)\b[^.\n]{0,24}\bdeliver/i.test(text)) return false
  const name = (m[1] ?? '').split('/').pop()!.toLowerCase()
  return !ledger.some(d => d.at >= at || d.path.toLowerCase().endsWith(`/${name}`) || String(d.source ?? '').toLowerCase().endsWith(`/${name}`))
}

// a path under the user's folder is written with ~ (complete enough to open); a path outside it shows only the file name, so another user's folders never appear
export function shortPath(p: string, home: string): string {
  if (p === home) return '~'
  if (p.startsWith(`${home}/`)) return `~${p.slice(home.length)}`
  return `…/${p.split('/').pop() || ''}`
}
export const sizeText = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`)
const age = (ms: number): string => (ms < 90 * MIN ? `${Math.max(1, Math.round(ms / MIN))}m` : `${Math.round(ms / (60 * MIN))}h`)

async function setting(h: Host, key: string, dflt: number, max: number): Promise<number> {
  const v = await cfgRaw(h, key).catch(() => undefined)
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max ? n : dflt
}

// the user's words that ask for the list: "list", "threads", "list threads", "show the threads", with or without the slash command
export const askedList = (text: unknown): boolean => typeof text === 'string' && /^\s*(\/(lean-agent:)?(list|threads)|(show( me)?( the)? |list( the)? )?(open |recent )?threads|list|show( me)? the list)(\s+closed)?\s*[?.!]*\s*$/i.test(text)

// the table of the desk's threads: pure of what the files say; nothing is written
export async function buildTable(h: Host, home?: string): Promise<Built> {
  home ??= await homeDir(h)
  const now = Number(await h.clock.now())
  const keepRows = await setting(h, 'threads.recentTable', ROWS_DEFAULT, MAX_ROWS)
  const keepMs = (await setting(h, 'threads.recentTableMinutes', MINUTES_DEFAULT, 7 * 24 * 60)) * MIN
  const tdir = threadsDir(home)
  // the candidates: the live index (open and parked) and the newest closed threads; without an index the newest folders of liveNames (a small desk), never a scan
  const idx = await readIndex(h, home)
  const byNewest = (a: string, b: string): number => num(b) - num(a)
  let live: string[]
  let closed: string[]
  if (idx) {
    live = Object.keys(idx.ids).filter(n => /^t\d+$/.test(n)).sort(byNewest).slice(0, LIVE_LOOK)
    closed = (idx.closed ?? []).filter(n => /^t\d+$/.test(n)).sort(byNewest).slice(0, CLOSED_LOOK)
  } else {
    live = (await liveNames(h, home)).map(e => e.name).filter(n => /^t\d+$/.test(n)).sort(byNewest).slice(0, NOINDEX_LOOK)
    closed = []
  }
  // the newest report of each thread: one read of the desk's report file
  const last = new Map<string, Rec>()
  const rf = `${leanDir(home)}/desk/inbox.jsonl`
  const st = await h.fs.stat(rf).catch(() => null)
  const needs = new Map<string, Rec>() // the newest question / blocked / waiting record of each thread (a later progress report does not answer it)
  if (st && st.kind === 'file' && Number(st.size) <= RECORDS_MAX)
    for (const r of await readJsonl<Rec>(h, rf).catch(() => [] as Rec[])) {
      if (!r || typeof r.from !== 'string') continue
      last.set(r.from, r)
      if (r.kind === 'ask' || (r.kind === 'report' && (r.state === 'blocked' || r.state === 'waiting'))) needs.set(r.from, r)
    }

  const rows: Row[] = []
  const paths = new Map<string, { d: Delivery; n: number }>()
  for (const id of [...live, ...closed]) {
    const t = await readJson<T | null>(h, `${tdir}/${id}/thread.json`, null).catch(() => null)
    if (!t || !t.state) continue
    const isClosed = t.state === 'closed'
    if (isClosed && !(Number(t.closedAt) > 0 && now - Number(t.closedAt) <= keepMs)) continue // closed long ago (or never stamped): not shown
    if (!isClosed && t.state !== 'open' && t.state !== 'parked' && t.state !== 'closing') continue
    const title = one(t.title, 24)
    const rec = last.get(id)
    const recTs = Number(rec?.ts) || 0
    const ledger = ((await readLedger(h, home, id).catch(() => [] as Delivery[])) as Delivery[]).filter(d => d.kind !== 'draft')
    const d = [...ledger].sort((a, b) => a.at - b.at).pop()
    // a thread that answered a question / blocked report: waiting for the user until the desk answered it
    let waiting = false
    let word = 'working'
    if (isClosed) word = `closed ${age(now - Number(t.closedAt))} ago`
    else if (t.state === 'parked') word = 'parked'
    else if (t.state === 'closing') word = 'closing'
    else if (needs.has(id) && !(rec?.state === 'done' && recTs > Number(needs.get(id)!.ts))) {
      // unanswered: no message of the desk after it, and the thread did not report done since
      const nd = needs.get(id)!
      const a = await answerInfo(h, home, id).catch(() => ({ lastAt: 0 }))
      if (!(Number(a.lastAt) > Number(nd.ts))) {
        waiting = true
        word = nd.kind === 'ask' ? 'asking' : nd.state === 'waiting' ? 'waiting' : 'blocked'
      }
    }
    if (!isClosed && !waiting && t.state === 'open') {
      if (Number(t.finished) > 0 || (rec?.state === 'done' && recTs > (Number(t.lastWake) || 0))) word = 'done'
    }
    // a deliver the brief asked for that has not happened: only when the report says a file waits in scratch/ for the desk's deliver (the ledger has none after it)
    const pending = word === 'done' && !isClosed && pendingDeliver(String(rec?.text ?? ''), recTs, ledger)
    const news = Math.max(d?.at ?? 0, isClosed ? Number(t.closedAt) : 0, word === 'done' ? recTs || Number(t.finished) || 0 : 0, waiting ? Number(needs.get(id)?.ts) || 0 : 0)
    const rank = waiting ? 0 : isClosed ? 4 : word === 'done' ? 1 : t.state === 'parked' ? 5 : 2
    const row: Row = { id, title, state: word, rank, waiting, delivered: pending ? 'not delivered yet' : '-', next: waiting ? (word === 'asking' ? `answer ${id}` : `report ${id}`) : pending ? `deliver ${id}` : isClosed ? '-' : word === 'done' ? `close ${id}` : t.state === 'parked' ? `wake ${id}` : word === 'closing' ? '-' : 'wait', news, check: pending ? 'pending' : '' }
    if (d) paths.set(id, { d, n: ledger.length })
    rows.push(row)
  }
  // the rows: the user's turn first, then done, working, the recently closed (at most keepRows of them), parked; at most MAX_ROWS in all
  rows.sort((a, b) => a.rank - b.rank || num(b.id) - num(a.id))
  const shown: Row[] = []
  let nClosed = 0
  let cut = 0 // threads left out by the row cap (the closed ones the setting keeps out are not "more")
  for (const r of rows) {
    if (r.rank === 4 && nClosed >= keepRows) continue
    if (shown.length >= MAX_ROWS) {
      cut++
      continue
    }
    if (r.rank === 4) nClosed++
    shown.push(r)
  }
  if (idx) cut += Math.max(0, Object.keys(idx.ids).length - LIVE_LOOK) // live threads past the look cap
  // the delivered files of the shown rows: ONE fs.stat each (the newest delivery), at most MAX_STATS: the desk cannot Read under Downloads, so the mod looks
  let stats = 0
  let attention = false
  for (const r of shown) {
    const p = paths.get(r.id)
    if (!p) continue
    const more = p.n - 1
    let verified = ''
    if (stats < MAX_STATS) {
      stats++
      const s = await h.fs.stat(p.d.path).catch(() => null)
      verified = s && s.kind === 'file' ? `verified: exists, ${sizeText(Number(s.size) || 0)}` : 'NOT found'
    }
    if (verified === 'NOT found') {
      attention = true
      r.next = r.rank === 4 ? '-' : `redeliver ${r.id}`
    }
    r.check = verified
    r.delivered = `${pathCell(shortPath(p.d.path, home))}${verified ? ` ${verified}` : ''}${more > 0 ? ` (+${more})` : ''}`
  }
  const hidden = cut
  const sig = shown.map(r => `${r.id}|${r.state.replace(/ \d+[mh] ago$/, '')}|${r.delivered}`).join('\n')
  const text = shown.length
    ? ['| thread | state | delivered | next |', '| --- | --- | --- | --- |', ...shown.map(r => `| ${r.id} ${r.title} | ${r.state} | ${r.delivered} | ${r.next} |`), ...(hidden > 0 ? [`(+${hidden} more: lean_thread list)`] : [])].join('\n')
    : ''
  return { rows: shown, more: Math.max(0, hidden), text, sig, news: Math.max(0, ...shown.map(r => r.news)), attention: attention || shown.some(r => r.waiting), stats }
}

type Seen = { at: number; sig: string; sid?: string }
export const seenFile = (home: string): string => `${leanDir(home)}/desk/table-seen.json`

// the model that was handed a table lost it with its context: a compaction forgets what was handed over (register.tsx session.compact)
export async function forgetSeen(h: Host): Promise<void> {
  await writeJson(h, seenFile(await homeDir(h)), { at: 0, sig: '' }).catch(() => undefined)
}

// the show-rule. Returns the block for the desk (null: no news, no block) and remembers what it handed over, for THIS desk session (`sid`): a new session starts without a table seen.
export async function tableBlock(h: Host, o: { asked?: boolean; sid?: string } = {}): Promise<string | null> {
  const home = await homeDir(h)
  const t0 = Number(await h.clock.now()) // (the time of the look, not of the write: news that lands while the files are read is news at the next look)
  const b = await buildTable(h, home)
  let seen = await readJson<Seen | null>(h, seenFile(home), null).catch(() => null)
  if (seen && o.sid && seen.sid !== o.sid) seen = null
  const prevAt = seen && Number.isFinite(seen.at) ? seen.at : 0
  const changed = !seen || seen.sig !== b.sig
  const show = o.asked ? true : changed && (b.news > prevAt || b.attention)
  if (!show) return null
  await writeJson(h, seenFile(home), { at: t0, sig: b.sig, ...(o.sid ? { sid: o.sid } : {}) } satisfies Seen).catch(() => undefined)
  return `[lean-agent] table: END your reply with this block exactly as it is (copy it, change nothing, add nothing):\n${b.text || 'no open or recent threads'}`
}
