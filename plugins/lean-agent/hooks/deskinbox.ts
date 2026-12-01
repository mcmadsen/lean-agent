// `lean_thread inbox [tN] [text]`: the desk's own look at its inbox and handoff notes WITHOUT a shell (1.0.45).
//   Field (1.0.44): a new desk session was told "the full report texts are in desk/inbox.jsonl, earlier handoff notes in notes.md", read them with
//   `tail -n 4 .../inbox.jsonl` and the app showed "Allow Claude to run this command?" (the desk baseline asks for every Bash, deskbaseline.ts). A read of
//   lean-agent's OWN state must never be a prompt: this step answers from the store by script (no model turn, no process, a few file reads), and the desk's
//   texts name it (DESK_INBOX_HOW) instead of a path to `tail`.
//   text: empty = the 6 newest rows | a number (1..30) = that many newest | "unread" = the rows the desk has not been handed | "#N" = row N in full
//         | "notes" = the end of the desk's handoff notes (notes.md, written at each compaction)
//   tN: only that thread's rows. Rows are listed newest first with their position (#N); a row the desk has not been handed yet carries a *.
import { readJson, readJsonl } from './state'
import type { Host } from './state'
import { deskState, reportFile } from './delivery'
import type { DeskRec } from './delivery'
import type { Out } from './threads'

export const INBOX_DEFAULT = 6
export const INBOX_MAX = 30
export const INBOX_EACH = 200 // characters of one row's text in the list
export const INBOX_ROW_MAX = 4_000 // one row in full (#N)
export const NOTES_MAX = 2_000 // the end of notes.md
// the one sentence the desk's texts use for "where are the reports and the notes" (the spec scans every desk-facing text for a shell read of these files)
export const DESK_INBOX_HOW = 'lean_thread inbox (newest report rows with a * on the unread ones; text "#N" = one row in full, "notes" = the handoff notes)'

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1) + '…')
const ago = (ms: number): string => {
  const m = Math.max(0, Math.round(ms / 60_000))
  return m < 90 ? `${m} min ago` : m < 2_880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1_440)} d ago`
}

export async function inboxText(h: Host, home: string, thread: string, arg: string): Promise<Out> {
  const t = thread.trim()
  if (t && !/^t\d+$/.test(t)) return { ok: false, text: `inbox: "${t.slice(0, 20)}" is not a thread id (tN); leave it out for every thread` }
  const a = String(arg ?? '').trim().toLowerCase()
  if (a === 'notes') {
    const file = `${deskState(home)}/notes.md`
    const body = String((await h.fs.read(file).catch(() => '')) ?? '').trim()
    if (!body) return { ok: true, text: 'desk notes: none yet (the mod writes them at each compaction)' }
    const cut = body.length > NOTES_MAX
    return { ok: true, text: `desk notes (${body.length} characters${cut ? `, the last ${NOTES_MAX}` : ''}):\n${cut ? '…' + body.slice(-NOTES_MAX) : body}` }
  }
  const all = await readJsonl<DeskRec>(h, `${deskState(home)}/inbox.jsonl`).catch(() => [] as DeskRec[])
  const read = Math.min(all.length, (await readJson<{ n?: number }>(h, `${deskState(home)}/inbox-read.json`, {}).catch(() => ({}) as { n?: number })).n || 0)
  const rows = all.map((r, i) => ({ r, n: i + 1 })).filter(x => x.r && typeof x.r === 'object' && (!t || x.r.from === t))
  const head = `desk inbox: ${all.length} row(s), ${all.length - read} unread (marked *)${t ? `; ${t}: ${rows.length} row(s)` : ''}`
  const one = /^#(\d{1,9})$/.exec(a)
  if (one) {
    const x = rows.find(y => y.n === Number(one[1]))
    if (!x) return { ok: false, text: `${head}; there is no row #${one[1]}${t ? ` of ${t}` : ''}` }
    const text = String(x.r.text ?? '').trim()
    return { ok: true, text: `${head}\n#${x.n}${x.n > read ? '*' : ''} ${x.r.from ?? '?'} ${x.r.kind ?? '?'}${x.r.state ? ` [${x.r.state}]` : ''}${typeof x.r.ts === 'number' ? `, ${ago((await h.clock.now()) - x.r.ts)}` : ''}:\n${clip(text, INBOX_ROW_MAX)}${text.length > INBOX_ROW_MAX ? `\n(cut at ${INBOX_ROW_MAX} characters: ${await fullPath(h, home, x.r)})` : ''}` }
  }
  const unread = a === 'unread'
  const num = /^\d{1,3}$/.test(a) ? Number(a) : 0
  if (a && !unread && !(num > 0)) return { ok: false, text: `inbox: text is a number, "unread", "#N" (one row in full) or "notes"; got "${arg.slice(0, 30)}"` }
  const want = Math.min(INBOX_MAX, Math.max(1, num || INBOX_DEFAULT))
  const pick = rows.filter(x => !unread || x.n > read).slice(-want).reverse() // newest first
  if (!pick.length) return { ok: true, text: `${head}${unread ? ': nothing unread' : ''}` }
  const now = await h.clock.now()
  const lines: string[] = []
  for (const x of pick) {
    const text = flat(String(x.r.text ?? ''))
    const cut = text.length > INBOX_EACH
    lines.push(`${x.n > read ? '*' : ' '}#${x.n} ${x.r.from ?? '?'} ${x.r.kind ?? '?'}${x.r.state ? ` [${x.r.state}]` : ''}${typeof x.r.ts === 'number' ? ` ${ago(now - x.r.ts)}` : ''}: ${clip(text, INBOX_EACH)}${cut ? ` (whole row: inbox text "#${x.n}")` : ''}`)
  }
  return { ok: true, text: `${head}; newest first, ${pick.length} shown${rows.length > pick.length && !unread ? ' (inbox text "<n>" shows more, up to 30)' : ''}\n${lines.join('\n')}`, data: { rows: all.length, unread: all.length - read, shown: pick.map(x => x.n) } }
}

// where the whole text of a row is when its own row was cut: the report file the mod wrote for a long report (read it with the Read tool)
async function fullPath(h: Host, home: string, r: DeskRec): Promise<string> {
  if (r.kind !== 'report' && r.kind !== 'ask') return 'no other copy'
  const f = reportFile(home, r)
  return (await h.fs.exists(f).catch(() => false)) ? `the whole text is in ${f}: Read it with offset / limit` : 'no other copy'
}
