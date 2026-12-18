// 1.0.57: what the reviewers got and ran on, seen by the mod: prepare keeps the brief's parts (hash in the store); each reviewer Agent call is
// checked against them (whitespace aside) with its model and effort; record refuses green on a cut brief and marks a weaker green DEGRADED (push.ts).
import { homeDir, leanDir } from './state'
import type { Host } from './state'
import { atomicWrite } from './state'
import { sha256 } from './sha'
import { readConfig } from './budget'
import { effortRank, modelRank } from './reviewask'
import { ledgerTail, reviewerPasses } from './reviewcost'

type Part = { k: string; t: string }
type BriefNote = { head: string; level: string; scope: string; runs: number; model: string; effort: string; hash: string; ts: number; file?: string; fhash?: string /* 1.0.61: a brief over the result cap is a file */ }
type Call = { ts: number; prepTs: number; head: string; level: string; scope: string; model: string; effort: string; missing: string[]; runs: number; plan: string; planEffort: string; brief?: string; why?: string[]; fileWhy?: string; unread?: string }
const briefKey = (t: string) => `review.briefs.${t}`
const callsKey = (t: string) => `review.calls.${t}`
const dgKey = (p: string) => `review.degraded.${p}`
export const slotOf = (n: Pick<BriefNote, 'head' | 'level' | 'scope'>) => `${n.head}.${n.level}${n.scope ? `.${n.scope.replace(/[^\w-]/g, '_')}` : ''}`
export const briefFile = (home: string, t: string, slot: string) => `${leanDir(home)}/review-briefs/${t}.${slot}.json`
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
const hashOf = (s: string) => hex(sha256(new TextEncoder().encode(s)))
const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
const isThread = (t: string) => /^t\d+$/.test(t)
const GONE = 'the whole prepare text (its stored copy is gone or changed: run prepare again)'
export const BRIEF_FILE = 'REVIEWER BRIEF FILE'
// 1.0.61: a brief over the thread's result cap is a file; its last line asks for a token in the reviewer's reply (it read to the end)
export const fileBrief = (body: string) => `${body}\n\nEND OF BRIEF: end your final reply with the line "brief read ${hashOf(body).slice(0, 12)}"`
// 1.0.61: where a part differs from the prompt: its longest prefix the prompt holds
const where = (k: string, want: string, p: string): string => {
  let lo = 0
  for (let hi = want.length; lo < hi; ) { const m = (lo + hi + 1) >> 1; if (p.includes(want.slice(0, m))) lo = m; else hi = m - 1 }
  const i = lo ? p.indexOf(want.slice(0, lo)) : -1
  const seen = i < 0 ? '' : p.slice(i, i + want.length)
  return `${k}: expected ${want.length} chars #${hashOf(want).slice(0, 8)}, seen ${seen.length} chars #${hashOf(seen).slice(0, 8)}; first difference at char ${lo}, seen there ${i < 0 ? '(not in the prompt)' : seen.length > lo ? JSON.stringify(seen.slice(lo, lo + 40)) : '(end of prompt)'}`
}
// one writer at a time per thread: two reviewer calls that end together must not drop each other's note
const chains = new Map<string, Promise<unknown>>()
const serial = (k: string, f: () => Promise<void>): Promise<void> => {
  const r = (chains.get(k) ?? Promise.resolve()).then(f, f)
  chains.set(k, r.catch(() => undefined))
  return r
}
const notesOf = async (h: Host, t: string): Promise<Record<string, BriefNote>> => {
  const v = await h.store.get(briefKey(t)).catch(() => undefined)
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, BriefNote>) : {}
}

// prepare: the brief's parts as given to the reviewer
export async function noteBrief(h: Host, thread: string, n: Omit<BriefNote, 'hash' | 'ts'>, parts: Part[]): Promise<void> {
  if (!isThread(thread)) return
  try {
    const text = JSON.stringify(parts.filter(p => norm(p.t)))
    const slot = slotOf(n)
    await atomicWrite(h, briefFile(await homeDir(h), thread, slot), text)
    await serial(thread, async () => {
      const all = { ...(await notesOf(h, thread)), [slot]: { ...n, hash: hashOf(text), ...(n.file ? { fhash: hashOf(fileBrief(parts.map(p => p.t).join('\n\n'))) } : {}), ts: await h.clock.now() } }
      await h.store.set(briefKey(thread), Object.fromEntries(Object.entries(all).sort((a, b) => b[1].ts - a[1].ts).slice(0, 8)))
    })
  } catch { /* no note: the record then sees no checked pass */ }
}

// a reviewer Agent call of the thread (register.tsx), after it ran: checked against the note of the head, AREA REVIEW and LIGHT REVIEW its prompt names
export async function noteReviewerCall(h: Host, thread: string, e: { prompt?: unknown; model?: unknown; effort?: unknown }, reply?: string): Promise<void> {
  if (!isThread(thread)) return
  try {
    const p0 = String(e.prompt ?? '')
    const notes = Object.entries(await notesOf(h, thread)).sort((a, b) => b[1].ts - a[1].ts)
    const head = /\bhead ([0-9a-f]{40,64})\b/.exec(p0)?.[1]
    const want = head ? slotOf({ head, level: /\bLIGHT REVIEW\b/.test(p0) ? 'light' : 'full', scope: /\bAREA REVIEW (\S+)/.exec(p0)?.[1] ?? '' }) : ''
    const hit = head ? notes.find(([k]) => k === want) ?? notes.find(([, v]) => v.head === head) : notes[0]
    if (!hit || typeof hit[1].head !== 'string') return
    const [slot, n] = hit
    let missing: string[] = []
    const why: string[] = []
    let fileWhy = ''
    let unread = ''
    const text = await h.fs.read(briefFile(await homeDir(h), thread, slot)).then(String, () => '')
    if (n.file && new RegExp(`(?:^|\\s)${BRIEF_FILE} ${n.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=[\\s(]|$)`).test(p0)) {
      const f = await h.fs.read(n.file).then(String, () => '')
      const tok = /brief read [0-9a-f]{12}"$/.exec(f)?.[0].slice(0, -1)
      if (hashOf(f) !== n.fhash) fileWhy = `the brief file ${n.file} changed since prepare: run prepare again, then every pass`
      else if (reply !== undefined && !reply.includes(tok!)) {
        // a token of another brief is proof of a wrong file; no token at all is only unconfirmed: DEGRADED (a background launch: its reply is not seen)
        if (/brief read [0-9a-f]{12}/.test(reply)) fileWhy = `the reply names another brief, not "${tok}": run that pass again with this brief file, then record`
        else unread = tok!
      }
      if (fileWhy) missing = ['the brief file']
    } else if (!text || hashOf(text) !== n.hash) missing = [GONE]
    else {
      const p = norm(p0)
      for (const part of JSON.parse(text) as Part[]) if (!p.includes(norm(part.t)) && !missing.includes(part.k)) { missing.push(part.k); why.push(where(part.k, norm(part.t), p)) }
    }
    const str = (v: unknown) => (typeof v === 'string' ? v.trim().toLowerCase() : '')
    const call: Call = { ts: await h.clock.now(), prepTs: n.ts, head: n.head, level: n.level, scope: n.scope, model: str(e.model) || 'sonnet', effort: str(e.effort) || 'high', missing, runs: n.runs, plan: n.model, planEffort: n.effort, brief: n.hash.slice(0, 12), ...(why.length ? { why } : {}), ...(fileWhy ? { fileWhy } : {}), ...(unread ? { unread } : {}) } // (no model / effort field: the agent file's sonnet at high)
    await serial(thread, async () => {
      const old = (await h.store.get(callsKey(thread)).catch(() => null)) as Call[] | null
      await h.store.set(callsKey(thread), [...(Array.isArray(old) ? old : []).slice(-11), call])
    })
  } catch { /* a note that cannot be made never fails the call */ }
}

// record: `reasons` refuse green, `degraded` marks it weaker. Passes of the sha's latest prepare count, whole briefs first
export async function briefProof(h: Host, project: string, thread: string, sha: string): Promise<{ reasons: string[]; degraded: string[] }> {
  const all = ((await h.store.get(callsKey(thread)).catch(() => null)) as Call[] | null) ?? []
  const ofSha = (Array.isArray(all) ? all : []).filter(c => c && c.head === sha && !c.scope && c.level === 'full')
  if (!ofSha.length) return { reasons: [], degraded: [`no reviewer pass with the prepare brief of ${sha.slice(0, 12)} was seen by the mod`] }
  const prepTs = Math.max(...ofSha.map(c => c.prepTs))
  const mine = ofSha.filter(c => c.prepTs === prepTs)
  const last = mine[mine.length - 1]!
  const runs = Math.max(1, Number(last.runs) || 1)
  const good = mine.filter(c => !c.missing.length)
  const cut = mine.filter(c => c.missing.length).slice(-(runs - good.length))
  const use = good.length >= runs ? good.slice(-runs) : mine.filter(c => good.includes(c) || cut.includes(c))
  const reasons: string[] = []
  const degraded: string[] = []
  use.forEach((c, i) => {
    if (c.unread) degraded.push(`pass ${i + 1}: the reviewer did not confirm reading the brief file to its end (${c.unread} missing)`)
    if (c.fileWhy) reasons.push(`reviewer pass ${i + 1} of ${runs}: ${c.fileWhy}`)
    else if (c.missing.length) reasons.push(`reviewer pass ${i + 1} of ${runs} got a cut brief: ${c.missing.join(', ')} of the prepare text left out${c.why ? ` (brief #${c.brief}: ${c.why.join('; ')})` : ''}. Give each reviewer everything below "Put everything below this line" (or its REVIEWER BRIEF FILE line) unchanged, run that pass again, then record`)
    if (modelRank(c.model) < modelRank(c.plan)) degraded.push(`pass ${i + 1} ran on ${c.model}, planned ${c.plan}`)
    if (effortRank(c.effort) >= 0 && effortRank(c.effort) < effortRank(c.planEffort)) degraded.push(`pass ${i + 1} ran at ${c.effort} effort, planned ${c.planEffort}`)
  })
  if (use.length < runs) degraded.push(`${use.length} of ${runs} planned reviewer passes ran`)
  // the model that really served the reviewer requests (the usage ledger; a pass near the usage limit can fall back to a smaller model)
  const ps = (await reviewerPasses(h, project, await ledgerTail(h)).catch(() => [])).filter(p => p.tN === thread && p.ts0 >= prepTs)
  const weak = [...new Set(ps.flatMap(p => p.models ?? []).filter(m => modelRank(m) < modelRank(last.plan)))]
  if (weak.length) degraded.push(`the usage ledger shows reviewer requests served by ${weak.join(', ')}, planned ${last.plan}`)
  return { reasons, degraded }
}

// ---- the degraded mark of a green record (the mod's store: a session cannot write it)
export async function setDegraded(h: Host, project: string, sha: string, why: string[]): Promise<void> {
  const v = await h.store.get(dgKey(project)).catch(() => undefined)
  const all: Record<string, { why: string; ts: number }> = v && typeof v === 'object' && !Array.isArray(v) ? { ...(v as any) } : {}
  if (why.length) all[sha] = { why: why.join('; '), ts: await h.clock.now() }
  else if (sha in all) delete all[sha]
  else return
  await h.store.set(dgKey(project), Object.fromEntries(Object.entries(all).sort((a, b) => b[1].ts - a[1].ts).slice(0, 40))).catch(() => undefined)
}
export async function degradedOf(h: Host, project: string, sha: string): Promise<string | null> {
  const v = (await h.store.get(dgKey(project)).catch(() => undefined)) as Record<string, { why?: unknown }> | undefined
  const w = v && typeof v === 'object' ? v[sha]?.why : undefined
  return typeof w === 'string' && w ? w : null
}
// config review.degraded: ask (default: the push question says so and needs an extra choice) | rereview (a degraded review never opens the push)
export async function degradedMode(h: Host): Promise<'ask' | 'rereview'> {
  const cfg = (await readConfig(h, await homeDir(h)).catch(() => ({}))) as { review?: { degraded?: unknown } }
  return cfg?.review?.degraded === 'rereview' ? 'rereview' : 'ask'
}
