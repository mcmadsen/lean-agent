// 1.0.36: what `deliver` did, remembered by script. Field: "to the question 'Save <file> to Downloads?' the user typed 'overwrite'; deliver never overwrites and offers no such option, so a thread
// had to copy the file itself and later could not tell from the mtime whether the copy was its own; the save question also came back for the same file saved minutes earlier", and
// "finished work redone after a context restart: the new session treated an already finished file step as pending".
//   <thread>/deliveries.json: { items: [{ path, sha256, size, at, source, kind? }] }, the latest delivery per target path (30 kept)
//   * the same file already at the target (same sha256): "already delivered, identical", no question, no copy
//   * a different file at the target: the answer says whether it is the mod's own earlier delivery (its sha equals the ledger's) or was edited since / is not ours; the question offers Overwrite
//   * handover and restart prompts carry "already delivered, do not redo: <path> sha <8 chars> at 13:42" (stepLines), plus the other one-shot steps the mod knows by script
//     (a saved draft, the last pushed commit, a created PR), so a restarted session does not repeat them
// The hash is the system's `shasum -a 256` (then `sha256sum`) of the real file: a deliverable is often binary (a slide deck), which the mod's text reads cannot hash.
import { readJson, readJsonl, threadsDir, writeJson } from './state'
import type { Host } from './state'
import { cfgRaw } from './budgetcfg'

export type Delivery = { path: string; sha256: string; size: number; at: number; source: string; kind?: 'file' | 'draft' }
export const ledgerFile = (home: string, thread: string): string => `${threadsDir(home)}/${thread}/deliveries.json`
const KEEP = 30

export async function readLedger(h: Host, home: string, thread: string): Promise<Delivery[]> {
  const d = await readJson<{ items?: unknown } | null>(h, ledgerFile(home, thread), null).catch(() => null)
  return (Array.isArray(d?.items) ? d!.items : []).filter((x): x is Delivery => !!x && typeof (x as Delivery).path === 'string' && typeof (x as Delivery).sha256 === 'string' && Number.isFinite((x as Delivery).at))
}
export async function recordDelivery(h: Host, home: string, thread: string, d: Delivery): Promise<void> {
  if (!/^t\d+$/.test(thread)) return // the desk's own copies (no thread) have no ledger
  const have = await readLedger(h, home, thread)
  await writeJson(h, ledgerFile(home, thread), { items: [...have.filter(x => x.path !== d.path), d].slice(-KEEP) }).catch(() => undefined)
}

// the file's sha256 (64 hex) and size, or null when it could not be read
export async function fileSha(h: Host, path: string): Promise<{ sha: string; size: number } | null> {
  const st = await h.fs.stat(path).catch(() => null)
  if (!st || st.kind !== 'file') return null
  for (const argv of [['shasum', '-a', '256', '--', path], ['sha256sum', '--', path]]) {
    const r = await h.process.run(argv, { timeoutMs: 60_000 }).catch(() => null)
    const m = r && r.exitCode === 0 ? /^([0-9a-f]{64})\b/i.exec(String(r.stdout ?? '').trim()) : null
    if (m) return { sha: m[1]!.toLowerCase(), size: typeof st.size === 'number' ? st.size : 0 }
  }
  return null
}

// config deliver.keepBackup (default true): an overwrite keeps the old file next to it as <name>.bak
export async function keepBackup(h: Host): Promise<boolean> {
  const v = await cfgRaw(h, 'deliver.keepBackup').catch(() => undefined)
  return !(v === false || v === 'false')
}

export const hhmm = (at: number): string => {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
export const short = (sha: string): string => sha.slice(0, 8)
// "already delivered, do not redo: /h/Downloads/deck.pptx sha 1a2b3c4d at 13:42"
export const deliveredLine = (d: Delivery): string => `already ${d.kind === 'draft' ? 'saved' : 'delivered'}, do not redo: ${d.path} sha ${short(d.sha256)} at ${hhmm(d.at)}`
// the lines of a handover / restart prompt: the ledger's deliveries and saved drafts (the newest 8), then the other one-shot steps the mod knows by script from the thread's history:
// the last commit the desk pushed for it, and the PRs that push opened or found
type HistRow = { ts?: number; kind?: string; ok?: boolean; sha?: string; remote?: string; branch?: string; pr?: string | null }
export async function stepLines(h: Host, home: string, thread: string): Promise<string[]> {
  const items = (await readLedger(h, home, thread)).slice(-8).map(deliveredLine)
  const hist = await readJsonl<HistRow>(h, `${threadsDir(home)}/${thread}/history.jsonl`).catch(() => [] as HistRow[])
  const pushes = hist.filter(r => r && r.kind === 'push' && r.ok === true && typeof r.sha === 'string' && /^[0-9a-f]{7,64}$/i.test(r.sha))
  const last = pushes[pushes.length - 1]
  const prs = [...new Set(pushes.map(r => r.pr).filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 300))].slice(-3)
  return [
    ...items,
    ...(last ? [`already pushed, do not redo: commit ${last.sha!.slice(0, 10)} to ${last.remote ?? 'origin'}/${last.branch ?? '?'}${typeof last.ts === 'number' ? ` at ${hhmm(last.ts)}` : ''} (a new commit needs a new approval)`] : []),
    ...prs.map(p => `already created, do not redo: PR ${p} (never a second one)`),
  ]
}
