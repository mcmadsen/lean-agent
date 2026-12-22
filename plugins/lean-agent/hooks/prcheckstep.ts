// 1.0.48: the typed desk step `lean_thread pr-check tN` and the card's "Check PR" button (docs/pr.md). Both do the same thing, and neither waits for the forge: the desk stays
// O(milliseconds) (docs/timers.md). The step shows the last snapshot (pr-check.json, with its age) and STARTS the detached job that reads the PR and writes the next one; a snapshot
// younger than FRESH_MS is shown again instead (a double press does not ask the forge twice). No timer calls this: the forge is read only on the button or this step.
import { homeDir, readJson, threadsDir } from './state'
import type { Host } from './state'
import { askJob } from './bgjob'
import { FRESH_MS, PR_LIST_MAX, blockText, prLabelOf, prUrlOf, readSnap, snapAge } from './prcheck'
import type { PrSnap } from './prcheck'
import { REVIEW_HOW } from './ownpr'
import { afterPrMerged } from './workitemflow'
import type { Press } from './prreport'

export type PrRow = { url: string; label: string; check?: { at: number; lines: string[]; ok: boolean; news?: string } & Pick<PrSnap, 'state' | 'unresolved' | 'comments' | 'conflict' | 'x' | 'card'> }

// the card's data of one thread: its PR link and its last snapshot
export async function prRowOf(h: Host, thread: string, pr: unknown): Promise<PrRow | null> {
  const url = prUrlOf(pr)
  if (!url) return null
  const s0: PrSnap | null = await readSnap(h, thread).catch(() => null)
  const snap = s0?.url === url ? s0 : null // (a snapshot of an earlier PR of the thread is not this PR's)
  return { url, label: prLabelOf(pr) || 'PR', ...(snap ? { check: { at: snap.at, lines: snap.lines, ok: snap.ok, ...(snap.news ? { news: snap.news } : {}), state: snap.state, unresolved: snap.unresolved, comments: snap.comments, conflict: snap.conflict, x: snap.x, ...(snap.card ? { card: true as const } : {}) } } : {}) }
}

// `card` (1.0.65): the press of a My open PRs row; `press` (1.0.67): a button, its check reports to the desk (prreport.ts); the typed step has none
export async function prCheckStep(h: Host, root: string, thread: string, card = false, press: Press | undefined = card ? 'Check' : undefined): Promise<{ ok: boolean; text: string }> {
  if (!/^t\d+$/.test(thread)) return { ok: false, text: 'pr-check: tN names a thread (t5)' }
  const home = await homeDir(h)
  const t = await readJson<{ pr?: unknown; state?: unknown } | null>(h, `${threadsDir(home)}/${thread}/thread.json`, null).catch(() => null)
  if (!t) return { ok: false, text: `no thread ${thread}` }
  if (!prUrlOf(t.pr)) return { ok: false, text: `${thread} has no PR to check (a PR is recorded when you pass pr to new, or when the thread's push opens one)` }
  const now = Number(await h.clock.now())
  const s1 = await readSnap(h, thread)
  const snap = s1?.url === prUrlOf(t.pr) ? s1 : null
  // 1.0.60: a snapshot that read the thread's Azure DevOps PR as completed (merged): the one work item update after the merge, asked at the desk (workitemflow.ts)
  const m = snap?.state === 'completed' && (t.pr as { host?: unknown } | undefined)?.host === 'azure' ? await afterPrMerged(h, thread, snap.pr, { mine: snap.x?.mine }).catch(() => null) : null
  const tail = m ? `\n${m}` : ''
  // ONE block of at most 10 lines: the status of this step rides on its first line (the age line)
  const withNote = (s: PrSnap, note: string): string => {
    const [age, ...rest] = blockText(s, now).split('\n')
    return [`${age} (${note})`, ...rest].join('\n')
  }
  // (a card press on a fresh closed snapshot reads again: the job marks it and takes it off the list; a press whose snapshot the desk was not told too)
  if (snap && snap.ok && now - snap.at >= 0 && now - snap.at < FRESH_MS && !(card && snap.state !== 'open' && !snap.card) && !(press && !snap.told)) return { ok: true, text: withNote(snap, 'the forge was not asked again') + tail }
  const job = await askJob(h, { root, version: '', kind: 'prcheck', args: { thread, ...(card ? { card } : {}), ...(press ? { report: press } : {}) }, key: thread, reuse: false, eta: 'a few seconds' })
  const note = job.started ? `started ${job.id}: new check, ask pr-check ${thread} again in a minute` : `${job.text.split('\n')[0]!.slice(0, 120)}${card ? '; press Check again once it is done' : ''}`
  return { ok: !press || !!job.started /* (the pane shows why a press started none) */, text: (snap ? withNote(snap, note) : `no check yet: ${note}`) + tail }
}

// 1.0.60: the pane's list of the user's OWN open PRs: a thread's PR (never a review thread's) that the last check read as created by the signed-in user, or that the
// thread's own push opened (not checked yet); a completed or abandoned one shows for a day (1.0.65: not once a check from the card read it closed). The LAST KNOWN state only: no timer reads a forge (docs/timers.md).
export function ownPrs(rows: { id: string; pr?: unknown; row?: PrRow | null }[], now: number): { id: string; row: PrRow }[] {
  return rows
    .filter((r): r is { id: string; pr?: unknown; row: PrRow } => {
      const how = (r.pr as { how?: unknown } | undefined)?.how
      const c = r.row?.check
      const mine = c?.x?.mine ?? (how === 'it opened the PR' ? true : undefined)
      return !!r.row && how !== REVIEW_HOW && mine === true && (!c?.state || c.state === 'open' || (!c.card && now - c.at < 86_400_000))
    })
}
export function ownPrLine(id: string, p: PrRow, now: number): string {
  const c = p.check
  if (!c) return `${p.label} · ${id} · not checked yet (status, conflicts and comments are known after a check)`
  const x = c.x
  return [`${p.label}${x?.title ? ` ${x.title.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').slice(0, 60)}` : ''}`, id, c.state === 'open' && x?.draft ? 'draft' : (c.state ?? 'unknown'), `conflicts: ${x?.merge ?? (c.conflict === undefined ? 'unknown' : c.conflict ? 'yes' : 'no')}`, `comments: ${c.unresolved ?? '?'} active / ${c.comments ?? '?'}`, ...(x?.pipe ? [`checks: ${x.pipe}`] : []), `${snapAge(c.at, now)}${c.ok ? '' : ' (not read: the last check failed)'}`].join(' · ')
}
// "Check PRs": ONE job that checks the listed PRs one after the other (at most PR_LIST_MAX), read-only
export async function prCheckAll(h: Host, root: string, threads: string[]): Promise<{ ok: boolean; text: string }> {
  if (!threads.length) return { ok: false, text: 'no own PR to check' }
  const job = await askJob(h, { root, version: '', kind: 'prcheck', args: { threads: threads.slice(0, PR_LIST_MAX), card: true, report: 'Check PRs' }, key: 'all', reuse: false, eta: 'a minute' })
  return { ok: !!job.started, text: job.started ? `started ${job.id}: checking ${Math.min(threads.length, PR_LIST_MAX)} PRs` : job.text.split('\n')[0]!.slice(0, 120) }
}
