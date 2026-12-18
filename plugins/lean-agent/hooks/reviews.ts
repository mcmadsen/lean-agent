// Review records (the push gate's input). A record carries an HMAC-SHA256 over project, sha and verdict, keyed with a
// secret that lives ONLY in the mod's own store ($.store, a file outside every project and outside what a session can
// read through the mod's tools): no file a session can read holds the key, so a forged or copied record fails
// verification and no path or glob guard is needed. The writers are the mod tool `lean_review` (delivery.ts) and, for a push the
// user approved in the desk chat, `approve-push` of the desk's lean_thread (threads.ts): a signed, single-use, expiring record.
import { homeDir, leanDir, readJson, writeJson } from './state'
import type { Host } from './state'
import { slugOk } from './rules'
import { sha256 } from './sha'
import { modelFamily } from './models'

// level / mode / verdicts / counts are display data for the evidence a review thread's report carries (reviewevidence.ts); only project, sha
// and green are signed. mode 'external': a review of someone else's branch or PR (reviewext.ts): never green, never counts for the push gate.
export type ReviewEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' // 1.0.52: a review the user asked for can run above high (reviewask.ts)
const efforts: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']
const AT_LEAST_HIGH: readonly string[] = ['high', 'xhigh', 'max']
export type Review = { green: boolean; sha: string; project: string; passes?: number; findings?: string[]; base?: string; branch?: string; model?: string; effort?: ReviewEffort /* 1.0.47: the effort the reviewer ran at, signed with the green flag (the push gate needs high) */; mb?: string /* 1.0.50: the merge base the review covered (signed) */; from?: string /* 1.0.50: a delta review: the last green sha it starts at (signed); the push gate chains back to a whole-range record */; level?: 'light' | 'full'; mode?: 'external'; verdicts?: string[]; counts?: Record<string, number>; areas?: Record<string, { verdict: string; open: number; counts?: Record<string, number>; ts?: number }> /* a PR reviewed by area (reviewarea.ts): one entry per area record */; scoped?: import('./reviewchange').Scoped /* 1.0.31: changed files and lines reviewed, findings dropped outside the change, the lean-agent version the thread ran */; superseded?: { at: number; prepare: string; areas: NonNullable<Review['areas']> }[] /* area records of an earlier prepare that a later prepare replaced: history only, never required (reviewprepared.ts) */; lessons?: string /* the lessons the prepare brief offered (ids), or "lessons: not offered" */; sync?: string /* 1.0.57: a merge-only sync, reviewed on its hand-resolved hunks (reviewsync.ts) */; followups?: string[] /* its findings on merged code: listed, never blocking */; ts?: number; sig?: string }
export const reviewFile = (home: string, project: string, sha: string) => `${leanDir(home)}/${project}/reviews/${sha}.json`
const KEY = 'review.key'
const LEGACY = (home: string) => `${leanDir(home)}/review.key`

const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b as ArrayBuffer), x => x.toString(16).padStart(2, '0')).join('')

async function secret(h: Host, create: boolean): Promise<string> {
  const k = await h.store.get(KEY).catch(() => undefined)
  if (typeof k === 'string' && k.length >= 32) return k
  if (!create) return ''
  const bytes = new Uint8Array(32)
  if (typeof crypto === 'undefined' || typeof crypto.getRandomValues !== 'function') throw new Error('lean-agent: no secure random source, cannot create the review key')
  crypto.getRandomValues(bytes)
  const fresh = hex(bytes)
  await h.store.set(KEY, fresh)
  return fresh
}

// a key file from an older version is readable by sessions: rotate (delete it; every record it signed is void)
async function dropLegacy(h: Host, home: string) {
  if (await h.fs.exists(LEGACY(home)).catch(() => false)) await h.process.run(['rm', '-f', LEGACY(home)]).catch(() => undefined)
}

// HMAC-SHA256 (the sha256 itself is in sha.ts): the key never leaves the store
export { sha256 }
export function hmac(key: Uint8Array, msg: Uint8Array): Uint8Array {
  const k = new Uint8Array(64)
  k.set(key.length > 64 ? sha256(key) : key)
  const cat = (p: number, x: Uint8Array) => { const o = new Uint8Array(64 + x.length); for (let i = 0; i < 64; i++) o[i] = k[i]! ^ p; o.set(x, 64); return o }
  return sha256(cat(0x5c, sha256(cat(0x36, msg))))
}
// `effort` is part of the message only when the record says one (a record from before 1.0.47 is signed without it and still verifies, as a
// record of an unknown effort: the push gate counts it as not high; a record edited to claim an effort fails the check below)
// 1.0.50: `mb` (the merge base the review covered) and `from` (a delta review: the last green sha it starts at) are signed too, so a session cannot re-point a chain link
async function sign(key: string, project: string, sha: string, green: boolean, effort?: string, mb?: string, from?: string, base?: string): Promise<string> {
  const enc = new TextEncoder()
  return hex(hmac(enc.encode(key), enc.encode(`${project}\n${sha}\n${green}${effort ? `\neffort=${effort}` : ''}${mb ? `\nrange=${mb}:${from ?? ''}:${base ?? ''}` : ''}`))) // (the base branch name is signed too: the gate resolves the target from it)
}

// A MAC over a caller's own message with the same store key (the first line of the message names what it is for, so a signature of one
// kind is never valid for another): the model approvals (expensive.ts) are signed with it. '' = no key yet and none to be created.
export async function macOf(h: Host, message: string, create: boolean): Promise<string> {
  const key = await secret(h, create)
  if (!key) return ''
  const enc = new TextEncoder()
  return hex(hmac(enc.encode(key), enc.encode(message)))
}

export async function writeReview(h: Host, r: Review): Promise<string> {
  if (!/^[0-9a-f]{7,64}$/.test(r.sha)) throw new Error('review needs a full commit sha')
  if (!slugOk(r.project)) throw new Error('review needs a project name')
  const home = await homeDir(h)
  await dropLegacy(h, home)
  const key = await secret(h, true)
  const green = r.green === true
  const effort = efforts.includes(String(r.effort)) ? r.effort : undefined
  const mb = hexSha(r.mb)
  const from = mb ? hexSha(r.from) : undefined
  const base = mb && typeof r.base === 'string' ? r.base : undefined
  const sig = await sign(key, r.project, r.sha, green, effort, mb, from, base)
  const file = reviewFile(home, r.project, r.sha)
  await writeJson(h, file, { ...r, effort, green, mb, from, ts: await h.clock.now(), sig })
  return file
}

// the record of a sha when its HMAC matches its own green flag (a forged or hand-edited green/not-green flag is no record), else null
export async function readReview(h: Host, project: string, sha: string): Promise<Review | null> {
  if (!/^[0-9a-f]{7,64}$/.test(sha) || !slugOk(project)) return null
  const rec = await readJson<Partial<Review> | null>(h, reviewFile(await homeDir(h), project, sha), null)
  if (!rec || typeof rec.sig !== 'string' || !rec.sig || rec.sha !== sha || rec.project !== project) return null
  const key = await secret(h, false)
  if (!key) return null
  const sig = await signedEffort(key, project, sha, rec as Review & { sig: string })
  return sig.valid ? { ...(rec as Review), effort: sig.effort, mb: sig.mb, from: sig.from } : null // a claimed effort, range or start that the signature does not cover is dropped (= unknown)
}

const hexSha = (s: unknown): string | undefined => (typeof s === 'string' && /^[0-9a-f]{40,64}$/.test(s) ? s : undefined)
// the signature of a record holds when it matches the green flag alone (a record from before 1.0.47: effort unknown), or the green flag AND the
// effort it claims (then that effort is the one the mod wrote), and from 1.0.50 optionally the merge base and the delta start it claims
async function signedEffort(key: string, project: string, sha: string, rec: Partial<Review> & { sig: string }): Promise<{ valid: boolean; effort?: ReviewEffort; mb?: string; from?: string }> {
  const claimed = efforts.includes(String(rec.effort)) ? rec.effort : undefined
  const mb = hexSha(rec.mb)
  const from = mb ? hexSha(rec.from) : undefined
  const base = mb && typeof rec.base === 'string' ? rec.base : undefined
  if (claimed && mb && rec.sig === (await sign(key, project, sha, rec.green === true, claimed, mb, from, base))) return { valid: true, effort: claimed, mb, from }
  if (!claimed && mb && rec.sig === (await sign(key, project, sha, rec.green === true, undefined, mb, from, base))) return { valid: true, mb, from }
  if (claimed && rec.sig === (await sign(key, project, sha, rec.green === true, claimed))) return { valid: true, effort: claimed }
  return { valid: rec.sig === (await sign(key, project, sha, rec.green === true)) }
}

// true only for a green record whose HMAC matches
export async function greenReview(h: Host, project: string, sha: string): Promise<boolean> {
  const home = await homeDir(h)
  const rec = await readJson<Partial<Review> | null>(h, reviewFile(home, project, sha), null)
  if (!rec || rec.green !== true || typeof rec.sig !== 'string' || !rec.sig) return false
  const key = await secret(h, false)
  if (!key) return false
  return (await signedEffort(key, project, sha, rec as Review & { sig: string })).valid
}

// 1.0.58: a GREEN record the push gate refuses for its effort (no SIGNED effort of high or more, or haiku: linkOk's rule) never reads as a full
// review: every summary of it says LIGHT_TEXT. '' = not such a record; else the effort ('unknown' when the record names none)
export const LIGHT_TEXT = 'light, not green for push'
export const belowHigh = (effort: string | undefined, model?: string): boolean => !effort || !AT_LEAST_HIGH.includes(effort) || modelFamily(String(model ?? '').toLowerCase()) === 'haiku'
export async function lightEffort(h: Host, project: string, sha: string): Promise<string> {
  const rec = await readReview(h, project, sha).catch(() => null) // (readReview keeps only the effort the signature covers)
  return rec?.green === true && belowHigh(rec.effort, rec.model) ? rec.effort ?? 'unknown' : ''
}
export const lightText = (effort: string): string => `${LIGHT_TEXT} (reviewed at ${effort} effort)`

// The push gate's own question (1.0.47): a green record is not enough, the review must have run at HIGH effort (1.0.52: or xhigh / max) on sonnet or better (fable and opus count). null = no
// green record (the gate says what it said before); ok = opens the gate; else the refusal text. A record without an effort (made before 1.0.47,
// or by a prepare the mod has no note of) counts as NOT high.
export type PushReview = { ok: true; covers?: string; chain?: string[] /* a delta chain's shas, oldest first (push.ts checks each for a degraded mark) */ } | { ok: false; text: string }
export const pushGateText = (ran: string, why = ''): string => `the push gate needs a review at high effort (sonnet or better); this one ran at ${ran}: run lean_review again with effort high${why}`
// 1.0.50, the chain: a green record that starts at a sha (`from`, signed) is a DELTA review. The gate takes it only when the sha it starts at is itself covered, walking back
// to a green WHOLE-range record (no `from`) of the same merge base, with no gap: every link's `from` is an ancestor of its sha, the merge base is an ancestor of every link,
// and the merge base of the base branch and the pushed sha is still that merge base (a rebase or a merge of the target changes one of them). `dir` = a checkout to ask git in;
// without it a chain cannot be verified and is refused. Never weaker for an unreviewed commit: every link needs its own signed green record at high effort.
const MAX_CHAIN = 12
async function linkOk(h: Host, project: string, sha: string): Promise<{ rec?: Review & { sig: string }; text?: string }> {
  if (!(await greenReview(h, project, sha))) return { text: `${sha.slice(0, 8)} has no green review record` }
  const raw = await readJson<Partial<Review> | null>(h, reviewFile(await homeDir(h), project, sha), null)
  const key = await secret(h, false)
  if (!raw || !key) return { text: `${sha.slice(0, 8)} has no readable review record` }
  const sig = await signedEffort(key, project, sha, raw as Review & { sig: string })
  // the signature covers the sha it was checked for, not the record's own `sha` field: the walk uses the argument, and a record that names another sha is no link
  if (raw.sha !== undefined && raw.sha !== sha) return { text: `${sha.slice(0, 8)} has a review record that names another commit (${String(raw.sha).slice(0, 8)})` }
  const rec = { ...raw, sha, effort: sig.effort, mb: sig.mb, from: sig.from } as Review & { sig: string } // an effort, range or start the signature does not cover is dropped (= unknown)
  const model = String(rec.model ?? '').toLowerCase()
  if (!rec.effort) return { text: pushGateText('unknown', ' (this record does not say its effort: records from before 1.0.47 count as not high)') }
  if (!AT_LEAST_HIGH.includes(rec.effort)) return { text: pushGateText(rec.effort) }
  if (modelFamily(model) === 'haiku') return { text: pushGateText(`${rec.effort} on haiku`) } // sonnet, opus and fable (any id of them) are "sonnet or better"; only haiku is below
  return { rec }
}
export async function pushReview(h: Host, project: string, sha: string, dir?: string): Promise<PushReview | null> {
  if (!(await greenReview(h, project, sha))) return null
  const first = await linkOk(h, project, sha)
  if (!first.rec) return first.text?.includes('no green') || first.text?.includes('no readable') ? null : { ok: false, text: first.text ?? 'no review' }
  if (!first.rec.from) return { ok: true }
  const git = async (...a: string[]) => (dir ? await h.process.run(['git', '-C', dir, ...a], { timeoutMs: 15_000 }).catch(() => null) : null)
  const no = (why: string): PushReview => ({ ok: false, text: `${why}: the push gate takes a delta review only as a gap-free chain from a whole-range green review of the same merge base; run lean_review prepare with level "full" for the whole range` })
  const mb = first.rec.mb
  if (!dir) return no(`${sha.slice(0, 8)} is a delta review (from ${first.rec.from.slice(0, 8)}) and no checkout was given to verify its chain`)
  if (!mb) return no(`${sha.slice(0, 8)} is a delta review that does not say its merge base`)
  const names = first.rec.base ? [first.rec.base, `origin/${first.rec.base}`] : []
  const found = (await Promise.all(names.map(n => git('merge-base', '--end-of-options', n, sha)))).map(r => (r && r.exitCode === 0 ? r.stdout.trim() : '')).filter(Boolean)
  const cur = found.includes(mb) ? mb : found[0] // (a stale local branch or a missing remote one: either may be the one the review used)
  if (!cur) return no(`cannot read the merge base of ${first.rec.base ?? 'the base branch'} and ${sha.slice(0, 8)}`)
  if (cur !== mb) return no(`the merge base of ${first.rec.base} and ${sha.slice(0, 8)} is now ${cur.slice(0, 8)}, the review covered ${mb.slice(0, 8)} (a rebase or a merge of the target)`)
  const covered: string[] = [sha]
  let link = first.rec
  for (let n = 0; link.from; n++) {
    if (n >= MAX_CHAIN) return no(`the chain is longer than ${MAX_CHAIN} delta reviews`)
    const from = link.from
    if ((await git('merge-base', '--is-ancestor', from, link.sha))?.exitCode !== 0) return no(`${from.slice(0, 8)} is not an ancestor of ${link.sha.slice(0, 8)} any more (the branch was rebased or rewritten)`)
    if ((await git('merge-base', '--is-ancestor', mb, from))?.exitCode !== 0) return no(`the merge base ${mb.slice(0, 8)} is not an ancestor of ${from.slice(0, 8)}`)
    const prev = await linkOk(h, project, from)
    if (!prev.rec) return no(`the delta of ${link.sha.slice(0, 8)} starts at ${from.slice(0, 8)}, which has no usable green review (${prev.text})`)
    if (prev.rec.mb !== mb) return no(`${from.slice(0, 8)} was reviewed against ${prev.rec.mb ? prev.rec.mb.slice(0, 8) : 'an unknown merge base'}, not ${mb.slice(0, 8)}`)
    covered.unshift(from)
    link = prev.rec
  }
  return { ok: true, chain: covered, covers: `whole range ${mb.slice(0, 8)}..${covered[0]!.slice(0, 8)}${covered.slice(1).map((s, i) => `, delta ${covered[i]!.slice(0, 8)}..${s.slice(0, 8)}`).join('')}` }
}

// ---- push approval: the user's yes for ONE sha, given in the desk (a thread has no tool that writes it) ----------------
export const APPROVAL_TTL_MS = 2 * 60 * 60 * 1000
// `branch`: the remote branch the user saw in the question; `override`: the user also said yes to a push without a green review; `asis` (1.0.54): the user chose "push as is" for a branch name that breaks the project's rule; `textAsis`: the same for the PR text (all signed)
export type Approval = { project: string; sha: string; thread: string; reason?: string; branch?: string; override?: boolean; asis?: boolean; textAsis?: boolean; degraded?: boolean /* 1.0.57: the user chose push in spite of a degraded review (reviewbrief.ts) */; ts: number; exp: number; sig: string }
export const approvalFile = (home: string, project: string, sha: string) => `${leanDir(home)}/${project}/approvals/${sha}.json`
const signApproval = async (key: string, project: string, sha: string, thread: string, exp: number, branch?: string, override?: boolean, asis?: boolean, textAsis?: boolean, degraded?: boolean): Promise<string> => {
  const enc = new TextEncoder()
  return hex(hmac(enc.encode(key), enc.encode(`approve-push\n${project}\n${sha}\n${thread}\n${exp}${branch || override || asis || textAsis || degraded ? `\n${branch ?? ''}\n${override ? 'override' : ''}${asis ? '\nasis' : ''}${textAsis ? '\ntextasis' : ''}${degraded ? '\ndegraded' : ''}` : ''}`)))
}
export async function writeApproval(h: Host, a: { project: string; sha: string; thread: string; reason?: string; branch?: string; override?: boolean; asis?: boolean; textAsis?: boolean; degraded?: boolean }): Promise<string> {
  if (!/^[0-9a-f]{40,64}$/.test(a.sha)) throw new Error('approve-push needs the full commit sha (git rev-parse <ref>)')
  if (!slugOk(a.project)) throw new Error('approve-push needs a project name')
  if (!/^t\d+$/.test(a.thread)) throw new Error('approve-push needs a thread id')
  const home = await homeDir(h)
  const key = await secret(h, true)
  const ts = await h.clock.now()
  const exp = ts + APPROVAL_TTL_MS
  const file = approvalFile(home, a.project, a.sha)
  await writeJson(h, file, { ...a, ts, exp, sig: await signApproval(key, a.project, a.sha, a.thread, exp, a.branch, a.override, a.asis, a.textAsis, a.degraded) } satisfies Approval)
  await h.store.set(`approval.used.${exp}.${a.project}.${a.sha}.${a.thread}`, false) // a re-approval starts unused (a failure surfaces: no approval is reported that could never be used)
  return file
}
// Consumption lives in the mod's own store (outside what a session can edit), never in the record: a thread that rewrites the file
// cannot make a used approval valid again. One approval per (project, sha, thread, exp); a re-approval has a new exp.
const usedKey = (r: { project: string; sha: string; thread: string; exp: number }) => `approval.used.${r.exp}.${r.project}.${r.sha}.${r.thread}`
// (in one process: each session has its own mod, so two sessions could both read `unused`; an approval is bound to one thread, which keeps that window narrow)
let gate: Promise<unknown> = Promise.resolve()
const exclusive = <T>(f: () => Promise<T>): Promise<T> => { const r = gate.then(f, f); gate = r.catch(() => undefined); return r }
async function validApproval(h: Host, project: string, sha: string, thread: string): Promise<Approval | null> {
  const home = await homeDir(h)
  const rec = await readJson<Partial<Approval> | null>(h, approvalFile(home, project, sha), null)
  if (!rec || typeof rec.sig !== 'string' || typeof rec.exp !== 'number' || rec.project !== project || rec.sha !== sha || rec.thread !== thread || !thread) return null
  if ((await h.clock.now()) > rec.exp) return null
  const key = await secret(h, false)
  if (!key || rec.sig !== (await signApproval(key, project, sha, thread, rec.exp, rec.branch, rec.override, rec.asis, rec.textAsis, rec.degraded))) return null
  if ((await h.store.get(usedKey(rec as Approval)).catch(() => true)) !== false) return null // used, unknown or unreadable: not valid
  return rec as Approval
}
// the signed facts of an unused, valid approval (push.ts): the remote branch the user saw, and whether they also approved the missing green review
export const approvalFacts = (h: Host, project: string, sha: string, thread: string): Promise<{ branch?: string; override: boolean; asis: boolean; textAsis: boolean; degraded: boolean } | null> =>
  validApproval(h, project, sha, thread).then(r => (r ? { ...(r.branch ? { branch: r.branch } : {}), override: r.override === true, asis: r.asis === true, textAsis: r.textAsis === true, degraded: r.degraded === true } : null))
// peek: is there an unused, valid approval (nothing is consumed)
export const hasApproval = (h: Host, project: string, sha: string, thread: string): Promise<boolean> => validApproval(h, project, sha, thread).then(r => !!r)
// take: consume it, once, atomically
export const takeApproval = (h: Host, project: string, sha: string, thread: string): Promise<boolean> =>
  exclusive(async () => {
    const rec = await validApproval(h, project, sha, thread)
    if (!rec) return false
    await h.store.set(usedKey(rec), true)
    return true
  })
