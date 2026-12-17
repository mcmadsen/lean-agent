// An approval that stays open: after threads.approvalNoticeMinutes (default 2) the desk is told ONCE, naming it (the 15-minute reminder of an unanswered thread question
// stays; this one is for approvals). Covers the model requests (expensive.ts) and the remote-write requests (deskactions.ts). Time comes from the host clock.
import { listActions } from './deskactions'
import { listRequests } from './expensive'
import { askNotice, dueAsks } from './modelask'
import type { OpenAsk } from './modelask'
import { setNotice } from './notices'
import { homeDir, leanDir, readJson } from './state'
import type { Host } from './state'

export const APPROVAL_NOTICE_MINUTES = 2
const NOTICED = 'approval.noticed'

export async function noticeMinutes(h: Host): Promise<number> {
  const home = await homeDir(h)
  const v = (await readJson<{ threads?: { approvalNoticeMinutes?: unknown } } | null>(h, `${leanDir(home)}/config.json`, null).catch(() => null))?.threads?.approvalNoticeMinutes
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : APPROVAL_NOTICE_MINUTES
}

export async function openAsks(h: Host): Promise<OpenAsk[]> {
  const out: OpenAsk[] = []
  for (const r of await listRequests(h).catch(() => [])) if (r.state === 'pending') out.push({ id: r.id, thread: r.thread, what: `${r.family} for ${r.thread === 'desk' ? 'the desk' : r.thread} (${r.reason.slice(0, 100)})`, since: r.ts })
  for (const a of await listActions(h).catch(() => [])) if (a.state === 'pending') out.push({ id: a.id, thread: a.thread, what: a.headline.slice(0, 120), since: a.ts })
  return out
}

// the notices due now (each ask once); an ask that is gone (answered, expired, withdrawn) is forgotten and its notice cleared, so neither the store nor the notices grow
export async function approvalTick(h: Host): Promise<{ id: string; text: string }[]> {
  const now = await h.clock.now()
  const open = await openAsks(h)
  const prev = await h.store.get(NOTICED).catch(() => null)
  const noticed = new Set<string>(Array.isArray(prev) ? prev.filter((x): x is string => typeof x === 'string') : [])
  const due = dueAsks(open, now, (await noticeMinutes(h)) * 60_000, noticed)
  const keep = [...noticed].filter(id => open.some(o => o.id === id))
  for (const id of noticed) if (!keep.includes(id)) await setNotice(h, `approval-${id}`, null).catch(() => undefined)
  for (const o of due) keep.push(o.id)
  if (keep.length !== noticed.size || due.length) await h.store.set(NOTICED, keep.slice(-100)).catch(() => undefined)
  const out: { id: string; text: string }[] = []
  for (const o of due) {
    const text = askNotice(o, now)
    await setNotice(h, `approval-${o.id}`, text).catch(() => undefined)
    out.push({ id: o.id, text })
  }
  return out
}
