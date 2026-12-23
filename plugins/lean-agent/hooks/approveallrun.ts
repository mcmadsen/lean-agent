// Sends what the approve-all window covers (approveall.ts), through the SAME executor as a user's Approve
import { homeDir, leanDir, readJson, readJsonl, threadsDir } from './state'
import type { Host } from './state'
import { DESK_THREAD, claimAndSend, logHistory, rows, runStanding, sound } from './deskactions'
import { BY, askedWhy, claimWrites, finishClaim, liveWindow } from './approveall'
import { pushWhy, targetWhy, textWhy } from './approvealltargets'
import { runGranted } from './deskwrites'
import { runOwnPr } from './ownpr'
import { newerPrompt } from './sendhold'
import { setWindowRunner } from './workitemflow'

// a review-learn thread reads other people's comments all day: nothing it asks for goes out without the user's own answer. Unreadable = asked
const learns = async (h: Host, thread: string): Promise<string | null> => {
  const t = await readJson<{ learn?: unknown } | null>(h, `${threadsDir(await homeDir(h))}/${thread}/thread.json`, null).catch(() => null)
  return !t ? 'the thread cannot be read' : t.learn ? `${thread} learns from review comments (text of others): always asked` : null
}

type Ran = { sent: boolean; line: string; outcome?: string; final?: boolean /* tried or held: no other approval is looked at */ }
// a request that was just made. null = the window does not reach it; {sent: false} = reached
export async function runApproveAll(h: Host, id: string, inline = false): Promise<Ran | null> {
  const w = await liveWindow(h)
  if (!w) return null
  const r = (await rows(h)).find(x => x.id === id)
  if (!r || r.thread === DESK_THREAD || r.ts < w.start) return null
  const plan = await sound(h, r)
  if (!plan || askedWhy(r.kind, r.params)) return null
  const ask = async (why: string): Promise<Ran> => {
    await logHistory(h, r.thread, { kind: 'approve-all-asked', id, why })
    return { sent: false, line: `not sent under approve-all: ${why}; the user is asked` }
  }
  const bad = (await learns(h, r.thread)) ?? await targetWhy(h, r.thread, r.kind, r.params, w.pins).catch(() => 'its target could not be checked')
  if (bad) return ask(bad)
  const what = `${r.kind}: ${plan.headline}`
  let claim: { n: number } | { why: string } | null = null
  const out = await claimAndSend(h, id, BY, async () => 'n' in (claim = await claimWrites(h, w.id, r.ts, { id, thread: r.thread, what, writes: plan.steps?.length ?? 1 })), inline, { by: 'approve-all', since: w.start }).catch(async err => {
    if (claim && 'n' in claim) await finishClaim(h, w.id, claim.n, false, `its outcome is not known (${String((err as Error)?.message ?? err)})`)
    throw err
  })
  const c = claim as { n: number } | { why: string } | null
  if (!out && c && 'n' in c) await finishClaim(h, w.id, c.n, false, 'not sent: the request was no longer waiting')
  if (!out) return c && 'why' in c ? ask(c.why) : null
  if (out.held) return { ...out.held, final: true } // its hold window (sendhold.ts), or a newer instruction of the user: asked
  if (c && 'n' in c) await finishClaim(h, w.id, c.n, out.sent, out.result ?? out.text)
  await logHistory(h, r.thread, { kind: 'approve-all-sent', id, action: r.kind, by: BY, window: w.id, ok: out.sent, result: what.slice(0, 300) })
  return { sent: out.sent, final: true, line: out.sent ? `sent under approve-all: ${out.plan.headline}: ${out.plan.text}` : `sent under approve-all FAILED: ${out.text}`, ...(out.outcome ? { outcome: out.outcome } : {}) }
}
setWindowRunner(runApproveAll) // the requests the mod itself builds (workitemflow.ts)

// every approval that may send a request without a question, in order. A refusal of the window ends nothing
export async function runCovered(h: Host, id: string, inline = false): Promise<Ran | null> {
  const win = await runApproveAll(h, id, inline).catch(() => null)
  if (win?.sent || win?.final) return win
  const o = (await runStanding(h, id, inline).catch(() => null)) ?? (await runGranted(h, id, inline).catch(() => null)) ?? (await runOwnPr(h, id, inline).catch(() => null))
  return !win || o?.sent ? o : o ? { ...o, line: `${o.line}; ${win.line}` } : win
}

// ---- the desk's push of a sha with no approval on record (push.ts asks here after the review gate, and only for a full green, not degraded review)
// The request is the thread's report that names the sha: a working or done report, no question
export async function pushAllowed(h: Host, thread: string, sha: string, texts: string[], at: { dir: string; branch: string; remote: string }): Promise<{ win: string; ts: number } | { why: string }> {
  const w = await liveWindow(h)
  if (!w) return { why: '' }
  const no = (why: string) => ({ why: `approve-all is on, but ${why}: ask the user` })
  const home = await homeDir(h)
  const recs = await readJsonl<{ ts?: number; from?: string; kind?: string; state?: string; text?: string }>(h, `${leanDir(home)}/desk/inbox.jsonl`).catch(() => [])
  const hit = recs.filter(r => r && r.from === thread && Number.isFinite(r.ts) && typeof r.text === 'string' && (r.text.toLowerCase().match(/(?<![0-9a-z])[0-9a-f]{7,64}(?![0-9a-z])/g) ?? []).some(x => sha.startsWith(x)))
  const last = hit[hit.length - 1]
  if (!last) return no(`${thread} has not reported this sha`)
  if (hit.some(r => r.ts! < w.start)) return no(`${thread} reported this sha before it started`)
  if (last.kind !== 'report' || !['working', 'done'].includes(String(last.state)) || last.text!.includes('?')) return no(`the last word of ${thread} about this sha is no plain working or done report`)
  const learn = await learns(h, thread)
  if (learn) return no(learn)
  for (const t of texts) { const bad = textWhy(t); if (bad) return no(`${bad} (the PR title or body)`) }
  const t = await readJson<{ id: string } | null>(h, `${threadsDir(home)}/${thread}/thread.json`, null).catch(() => null)
  const newer = t ? await newerPrompt(h, home, thread, w.start) : 'the thread cannot be read'
  const bad = newer ? '' : await pushWhy(h, thread, w.pins, at).catch(() => 'its target could not be checked')
  if (bad) return no(bad)
  return newer ? no(`a newer instruction from you may not have reached ${thread}: ${newer.slice(0, 80)}`) : { win: w.id, ts: last.ts! }
}
export const claimPush = (h: Host, a: { win: string; ts: number }, thread: string, sha: string, pr: boolean) => claimWrites(h, a.win, a.ts, { id: sha.slice(0, 8), thread, what: `push ${sha.slice(0, 8)}${pr ? ' and its PR' : ''}`, writes: pr ? 2 : 1 })
