// Sends what the approve-all window covers (approveall.ts), through the SAME executor as a user's Approve (deskactions.ts claimAndSend -> approveAction). No model turn.
import { homeDir, leanDir, readJsonl } from './state'
import type { Host } from './state'
import { DESK_THREAD, claimAndSend, logHistory, rows, sound } from './deskactions'
import { BY, askedWhy, liveWindow, noteSent, takeWrites, textsOf } from './approveall'
import { lintText } from './ownpr'
import { setWindowRunner } from './workitemflow'

const TEXT_LIMIT = 10_000 // (a PR description or a story text is longer than a reply; the kind's own size limit was checked before)
// a request that was just made. null = the window does not reach it (the other approvals are looked at, then the user is asked);
// {sent: false} = reached, but a guard rail stops it: the user is asked and the line says why
export async function runApproveAll(h: Host, id: string, inline = false): Promise<{ sent: boolean; line: string; outcome?: string } | null> {
  const w = await liveWindow(h)
  if (!w) return null
  const r = (await rows(h)).find(x => x.id === id)
  if (!r || r.thread === DESK_THREAD || r.ts < w.start) return null
  const plan = await sound(h, r)
  if (!plan || askedWhy(r.kind, r.params)) return null
  const ask = async (why: string) => {
    await logHistory(h, r.thread, { kind: 'approve-all-asked', id, why })
    return { sent: false, line: `not sent under approve-all: ${why}; the user is asked` }
  }
  for (const t of textsOf(r.kind, r.params)) {
    const bad = lintText(t, TEXT_LIMIT)
    if (bad) return ask(bad)
  }
  const writes = plan.steps?.length ?? 1
  if (w.used + writes > w.cap) return ask(`the window's limit of ${w.cap} writes is reached (${w.used} used)`)
  const out = await claimAndSend(h, id, BY, () => takeWrites(h, r.ts, writes), inline, { by: 'approve-all', since: w.start })
  if (!out) return null
  if (out.held) return out.held // its hold window (sendhold.ts), or a newer instruction of the user: asked
  const what = `${r.kind}: ${out.plan.headline}`
  await noteSent(h, { thread: r.thread, id, what, ok: out.sent, result: out.result ?? out.text }).catch(() => undefined)
  await logHistory(h, r.thread, { kind: 'approve-all-sent', id, action: r.kind, by: BY, window: w.id, ok: out.sent, result: what.slice(0, 300) })
  return { sent: out.sent, line: out.sent ? `sent under approve-all: ${out.plan.headline}: ${out.plan.text}` : `sent under approve-all FAILED: ${out.text}`, ...(out.outcome ? { outcome: out.outcome } : {}) }
}
setWindowRunner(runApproveAll) // the requests the mod itself builds (workitemflow.ts)

// ---- the desk's push of a sha with no approval on record (push.ts asks here after the review gate, and only for a full green, not degraded review)
// The request is the thread's report that names the sha: its FIRST one must be inside the window.
export async function pushAllowed(h: Host, thread: string, sha: string): Promise<{ ts: number } | { why: string }> {
  const w = await liveWindow(h)
  if (!w) return { why: '' }
  const recs = await readJsonl<{ ts?: number; from?: string; kind?: string; text?: string }>(h, `${leanDir(await homeDir(h))}/desk/inbox.jsonl`).catch(() => [])
  const hit = recs.filter(r => r && r.from === thread && Number.isFinite(r.ts) && typeof r.text === 'string' && (r.text.toLowerCase().match(/(?<![0-9a-z])[0-9a-f]{7,64}(?![0-9a-z])/g) ?? []).some(x => sha.startsWith(x)))
  if (!hit.length) return { why: `approve-all is on, but ${thread} has not reported this sha` }
  const ts = Math.min(...hit.map(r => r.ts!))
  if (ts < w.start) return { why: `approve-all is on, but ${thread} reported this sha before it started: ask the user` }
  return w.used + 1 > w.cap ? { why: `approve-all is on, but its limit of ${w.cap} writes is reached: ask the user` } : { ts }
}
export const takePush = (h: Host, ts: number): Promise<boolean> => takeWrites(h, ts, 1)
export const pushSent = (h: Host, thread: string, sha: string, ok: boolean, text: string): Promise<void> => noteSent(h, { thread, id: sha.slice(0, 8), what: `push ${sha.slice(0, 8)}`, ok, result: text }).catch(() => undefined)
