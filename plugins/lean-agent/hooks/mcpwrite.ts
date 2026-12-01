// AN MCP WRITE GRANT THE USER GIVES (desk action allow-mcp-write): "let t5's workers use the write tools of acme-browser for 2 h".
//
// The guard (mcpgrant.ts) refuses a worker's MCP write tool: `allow-mcp-write` in a brief is a REQUEST, never an approval. Before 1.0.45 nothing could turn the
// request into an approval, so the user's yes had no place to land. Now it has, and it is model-proof like allow-ask (deskwrites.ts) and "let it edit itself"
// (selfedit.ts):
//   * `lean_thread allow-mcp-write` only stores a SIGNED OFFER (thread, server, tools, hours) and returns the canonical Allow / Not now question. Nothing is
//     granted by that call, by a thread's report, or by a text that says "the user said yes".
//   * the grant is made by bindMcpAnswers, which the desk's AskUserQuestion hook calls with the tool's own RESULT (`answers`): only the label Allow, for the
//     canonical question and options of one live offer, signs the grant. Free text, another label, a changed question: nothing.
//   * the grant is signed (the mod's key): ONE thread (its workers run under it), ONE server (never a prefix match), write tools only (all of them, or
//     exactly the tools named), 1-24 h (default 2), gone when the thread closes. The guard verifies the signature and the expiry at EVERY call.
//   * revoking only takes power away: revoke-writes, the pane's revoke all, revoke-all, the user's typed "stop writes" and the thread closing.
import { homeDir, readJson, threadsDir } from './state'
import type { Host } from './state'
import { macOf } from './reviews'
import { exclusive, hashOf, logHistory, threadOk } from './deskactions'
import { clearGuardRefusal, guardRefusalRec } from './guardrefusal'
import { isWriteTool, sameServer, toolPart, userWriteCovers } from './mcpgrant'
import type { UserMcpWrite } from './mcpgrant'
import { isOwn } from './profile'
import { revokeIn } from './writeinstr'

export const MCPW_DEFAULT_H = 2
export const MCPW_MAX_H = 24
export const MCPW_OFFER_TTL_MS = 2 * 60 * 60 * 1000
export const MCPW_LABELS = ['Allow', 'Not now'] as const
const GRANTS = 'mcpwrite.grants'
const OFFERS = 'mcpwrite.offers'
const HOUR = 3_600_000
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.:@ -]{0,63}$/
const TOOL_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/

type MGrant = { id: string; thread: string; server: string; tools: string[]; hours: number; quote: string; ts: number; exp: number; sig: string }
type MOffer = { id: string; thread: string; server: string; tools: string[]; tried: string[]; hours: number; ts: number; exp: number; sig: string }
type Asked = { question: string; options: { label: string; description: string }[] }
const gText = (g: Omit<MGrant, 'sig'>) => `mcp-write\n${g.id}\n${g.thread}\n${g.server}\n${g.tools.join(',')}\n${g.hours}\n${JSON.stringify(g.quote)}\n${g.ts}\n${g.exp}`
const oText = (o: Omit<MOffer, 'sig'>) => `mcp-offer\n${o.id}\n${o.thread}\n${o.server}\n${o.tools.join(',')}\n${o.tried.join(',')}\n${o.hours}\n${o.ts}\n${o.exp}`
let seq = 0
let oseq = 0
export const resetMcpWrite = () => {
  seq = 0
  oseq = 0
}
const utc = (ts: number): string => `${new Date(ts).toISOString().slice(0, 16).replace('T', ' ')} UTC`

// what a tool can do, in the words the user reads (a script table by the tool's name; the tool itself is always named too)
const GLOSS: [RegExp, string][] = [
  [/^tabs?_create|^new_tab|^open_tab/, 'opens a tab in your browser'],
  [/^tabs?_close|^close_tab/, 'closes a tab in your browser'],
  [/^(form_input|fill|type|input)/, 'types into a page'],
  [/^(click|computer|key|press)/, 'clicks and types on a page'],
  [/^(delete|remove|drop|destroy|purge|clear|truncate)/, 'deletes something'],
  [/^(send|post|reply|comment|notify|publish|upload)/, 'sends or publishes something'],
  [/^(run|execute|trigger|start|deploy|restart|kill|stop)/, 'runs or stops something'],
  [/^(create|add|insert|import)/, 'creates something'],
  [/^(update|edit|set|put|patch|replace|rename|move|write|upsert)/, 'changes something'],
]
export const glossOf = (tool: string): string => GLOSS.find(([re]) => re.test(toolPart(`mcp__s__${tool}`)))?.[1] ?? 'can change things in the server'
const andList = (l: string[]): string => (l.length <= 1 ? (l[0] ?? '') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`)

// ---- the verified rows ----------------------------------------------------------------------------------------------------------------------------
async function grantRows(h: Host, now: number): Promise<MGrant[]> {
  const v = await h.store.get(GRANTS).catch(() => null)
  const out: MGrant[] = []
  for (const g of Array.isArray(v) ? v : []) {
    if (!g || typeof g.id !== 'string' || !threadOk(g.thread) || typeof g.server !== 'string' || typeof g.quote !== 'string' || !Array.isArray(g.tools) || !g.tools.every((k: unknown) => typeof k === 'string')) continue
    if (![g.hours, g.ts, g.exp].every(Number.isFinite) || typeof g.sig !== 'string' || now > g.exp) continue
    const want = await macOf(h, gText(g), false)
    if (want && want.length === g.sig.length && want === g.sig) out.push(g)
  }
  return out
}
async function offerRows(h: Host, now: number): Promise<MOffer[]> {
  const v = await h.store.get(OFFERS).catch(() => null)
  const out: MOffer[] = []
  for (const o of Array.isArray(v) ? v : []) {
    if (!o || typeof o.id !== 'string' || !threadOk(o.thread) || typeof o.server !== 'string' || !Array.isArray(o.tools) || !o.tools.every((k: unknown) => typeof k === 'string') || !Array.isArray(o.tried) || !o.tried.every((k: unknown) => typeof k === 'string')) continue
    if (![o.hours, o.ts, o.exp].every(Number.isFinite) || typeof o.sig !== 'string' || now > o.exp) continue
    const want = await macOf(h, oText(o), false)
    if (want && want.length === o.sig.length && want === o.sig) out.push(o)
  }
  return out
}
const openThread = async (h: Host, thread: string): Promise<boolean> => {
  const t = await readJson<{ state?: unknown } | null>(h, `${threadsDir(await homeDir(h))}/${thread}/thread.json`, null).catch(() => null)
  return !!t && t.state !== 'closed'
}

// ---- what the GUARD reads -------------------------------------------------------------------------------------------------------------------------
// The user's signed grant that covers this MCP write tool for this thread, else null. Verified (signature, expiry, thread still open) at every call.
export async function mcpUserWrite(h: Host, thread: string, tool: string): Promise<UserMcpWrite | null> {
  if (!threadOk(thread) || !isWriteTool(tool)) return null
  const raw = await h.store.get(GRANTS).catch(() => null)
  if (!Array.isArray(raw) || !raw.some(g => g && g.thread === thread)) return null // (no store walk and no signature for a thread without a grant)
  const hit = (await grantRows(h, await h.clock.now())).find(g => g.thread === thread && userWriteCovers(g, tool))
  if (!hit || !(await openThread(h, thread))) return null
  return { server: hit.server, tools: hit.tools }
}

// ---- the offer: `lean_thread allow-mcp-write` -----------------------------------------------------------------------------------------------------
const offerCode = (o: Omit<MOffer, 'sig'>): string => hashOf(oText(o)).slice(0, 12)
export function mcpOfferQuestion(o: MOffer): Asked {
  const what = o.tools.length ? andList(o.tools.map(t => `${t} (${glossOf(t)})`)) : `every tool of it that writes${o.tried.length ? ` (${andList(o.tried.map(t => `${t}: ${glossOf(t)}`))} is what ${o.thread} tried)` : ''}`
  return {
    question: `Allow ${o.thread} and its workers to use ${what} of the MCP server ${o.server} for ${o.hours} h? Only ${o.thread}, only this server; you can revoke it at any time. [mcp-offer ${o.id}, check ${offerCode(o)}]`,
    options: [
      { label: 'Allow', description: `the mod signs an approval for exactly this: ${o.server}, ${o.tools.length ? o.tools.join(', ') : 'its write tools'}, ${o.thread} only, ${o.hours} h or until ${o.thread} closes; Revoke: /lean-agent:revoke ${o.thread}, "revoke all approvals", or the pane` },
      { label: 'Not now', description: `nothing is allowed; the MCP writes of ${o.thread}'s workers stay refused` },
    ],
  }
}
async function makeOffer(h: Host, base0: { thread: string; server: string; tools: string[]; tried: string[]; hours: number }): Promise<MOffer | null> {
  return exclusive(async () => {
    const now = await h.clock.now()
    const all = await offerRows(h, now)
    const same = all.find(o => o.thread === base0.thread && o.server === base0.server && o.tools.join() === base0.tools.join() && o.hours === base0.hours && o.tried.join() === base0.tried.join())
    if (same) return same
    const base = { id: `q${now}-${++oseq}`, ...base0, ts: now, exp: now + MCPW_OFFER_TTL_MS }
    const sig = await macOf(h, oText(base), true)
    if (!sig) return null
    const rec = { ...base, sig }
    await h.store.set(OFFERS, [...all, rec].slice(-5))
    return rec
  })
}
const FORM = 'allow-mcp-write needs tN and target: {mcp: "<server>", hours?: 1-24 (default 2)}, kinds? (the write tool names; none = every write tool of the server)'
export async function askMcpWrite(h: Host, thread: string, target: unknown, kinds?: unknown): Promise<{ ok: boolean; text: string; ask?: Asked }> {
  if (!threadOk(thread)) return { ok: false, text: FORM }
  if (!(await openThread(h, thread))) return { ok: false, text: `no open thread ${thread}` }
  const x = target && typeof target === 'object' && !Array.isArray(target) ? (target as Record<string, unknown>) : null
  const keys = x ? Object.keys(x).filter(k => x[k] !== undefined && x[k] !== null && x[k] !== '') : []
  if (!x || !keys.includes('mcp') || keys.some(k => k !== 'mcp' && k !== 'hours')) return { ok: false, text: FORM }
  const raw = typeof x.mcp === 'string' ? x.mcp.trim().replace(/^mcp__/, '').replace(/__.*$/, '') : ''
  if (!NAME.test(raw)) return { ok: false, text: `target.mcp must be one MCP server name (like acme-browser), not ${JSON.stringify(String(x.mcp ?? '')).slice(0, 60)}` }
  if (isOwn(raw)) return { ok: false, text: 'lean-agent\'s own server is not judged by the guard: nothing to allow' }
  const hours = x.hours === undefined || x.hours === null || x.hours === '' ? MCPW_DEFAULT_H : Number(x.hours)
  if (!Number.isInteger(hours) || hours < 1 || hours > MCPW_MAX_H) return { ok: false, text: `target.hours is a whole number from 1 to ${MCPW_MAX_H} (default ${MCPW_DEFAULT_H}); a grant never lasts longer than ${MCPW_MAX_H} h` }
  let tools: string[] = []
  if (kinds !== undefined) {
    const k = Array.isArray(kinds) ? kinds.map(t => (typeof t === 'string' ? t.trim().replace(/^mcp__.+?__/, '') : '')) : []
    if (!k.length || k.length > 12 || k.some(t => !TOOL_NAME.test(t))) return { ok: false, text: `kinds: one to twelve write tool names of ${raw} (like tabs_create_mcp), or leave kinds out for every write tool of the server` }
    const read = k.filter(t => !isWriteTool(`mcp__s__${t}`))
    if (read.length) return { ok: false, text: `${read.join(', ').slice(0, 80)} is not a write tool by its name: a worker already reads with allow-mcp, so it needs no grant. Leave it out` }
    tools = [...new Set(k)]
  }
  // the guard's own record of what the thread's worker tried: the exact spelling of the server and the tools it names to the user
  const rec = await guardRefusalRec(h, thread)
  const seen = rec && sameServer(rec.server, raw) ? rec : null
  const server = seen && NAME.test(seen.server) ? seen.server : raw // (the record's spelling comes from a tool name: it must pass the same name check)
  const offer = await makeOffer(h, { thread, server, tools, tried: seen ? seen.tools.slice(-4) : [], hours })
  if (!offer) return { ok: false, text: 'no key to sign the offer with' }
  const q = mcpOfferQuestion(offer)
  return { ok: true, ask: q, text: `ask the USER with AskUserQuestion, pasting this question exactly, with exactly the options Allow, Not now (${q.options.map(o => `${o.label}: ${o.description}`).join(' | ')}): ${JSON.stringify(q.question)}. The mod reads their answer itself: only an Allow they give signs the grant; a text relay of their yes does not count, never answer for them. ${thread} is told by the mod when it is granted. Offer valid 2 h` }
}

// ---- the answer ---------------------------------------------------------------------------------------------------------------------------------
type Q = { question?: unknown; options?: unknown; multiSelect?: unknown }
// The desk's AskUserQuestion after the user answered it (the tool's own RESULT): an Allow for the CANONICAL question of one live offer signs the grant.
export async function bindMcpAnswers(h: Host, questions: unknown, answers: unknown, tell?: (thread: string, text: string) => Promise<void>): Promise<string[]> {
  const qs: Q[] = Array.isArray(questions) ? (questions as Q[]) : []
  const given = answers && typeof answers === 'object' && !Array.isArray(answers) ? (answers as Record<string, unknown>) : null
  const notes: string[] = []
  for (const q of qs) {
    const text = typeof q?.question === 'string' ? q.question : ''
    const m = /\[mcp-offer (q\d+-\d+), check ([0-9a-f]{12})\]/.exec(text)
    if (!m || !given) continue
    const o = (await offerRows(h, await h.clock.now())).find(x => x.id === m[1])
    if (!o) {
      notes.push(`the answer to the question about MCP offer ${m[1]} was NOT recorded: no such offer, or it expired (2 h): call lean_thread allow-mcp-write again`)
      continue
    }
    const canon = mcpOfferQuestion(o)
    const opts = Array.isArray(q.options) ? (q.options as { label?: unknown; description?: unknown }[]) : []
    if (text !== canon.question || opts.length !== canon.options.length || !canon.options.every((c, i) => opts[i]?.label === c.label && opts[i]?.description === c.description) || q.multiSelect === true) {
      notes.push(`the answer to the question about MCP offer ${o.id} was NOT recorded: the question the user saw was not the canonical one (its text and the options Allow / Not now exactly). Ask again with the question from lean_thread allow-mcp-write`)
      continue
    }
    const a = typeof given[text] === 'string' ? (given[text] as string).trim() : ''
    if (a === 'Not now') {
      await dropOffer(h, o.id)
      await clearGuardRefusal(h, o.thread) // (answered: a later report is not about it)
      notes.push(`the user chose Not now for MCP offer ${o.id}: nothing was allowed; the MCP writes of ${o.thread}'s workers stay refused`)
    } else if (a !== 'Allow') {
      notes.push(a ? `the user typed '${a.replace(/\s+/g, ' ').slice(0, 80)}': free text is not an Allow for MCP offer ${o.id}; ask again with the choices Allow / Not now` : `no answer to MCP offer ${o.id}`)
    } else {
      const g = await grantOfOffer(h, o)
      notes.push(g.text)
      if (g.ok && tell) await tell(o.thread, g.told).catch(() => undefined)
    }
  }
  return notes
}
async function dropOffer(h: Host, id: string): Promise<void> {
  await exclusive(async () => {
    await h.store.set(OFFERS, (await offerRows(h, await h.clock.now())).filter(o => o.id !== id))
  })
}
async function grantOfOffer(h: Host, o: MOffer): Promise<{ ok: boolean; text: string; told: string }> {
  if (!(await openThread(h, o.thread))) return { ok: false, text: `${o.thread} is closed or gone: nothing was allowed`, told: '' }
  const g = await exclusive(async () => {
    const now = await h.clock.now()
    const base = { id: `m${now}-${++seq}`, thread: o.thread, server: o.server, tools: o.tools, hours: o.hours, quote: `you answered Allow in the desk's question (MCP offer ${o.id})`, ts: now, exp: now + o.hours * HOUR }
    const sig = await macOf(h, gText(base), true)
    if (!sig) return null
    const keep = (await grantRows(h, now)).filter(x => !(x.thread === o.thread && sameServer(x.server, o.server))) // (the newer answer replaces the older one)
    await h.store.set(GRANTS, [...keep, { ...base, sig }].slice(-200)) // (expired rows are already gone: the cap never evicts a live grant in practice)
    await h.store.set(OFFERS, (await offerRows(h, now)).filter(x => x.id !== o.id))
    return { ...base, sig }
  })
  if (!g) return { ok: false, text: 'no key to sign the grant with', told: '' }
  await clearGuardRefusal(h, o.thread) // (the refusal it answers is history now: a later blocked report must not quote it)
  await logHistory(h, o.thread, { kind: 'mcp-write-granted', id: g.id, server: g.server, tools: g.tools, hours: g.hours, by: 'the user in a dialog' })
  const tools = g.tools.length ? g.tools.join(', ') : 'every write tool of it'
  return {
    ok: true,
    text: `the user allowed MCP writes of ${g.server} for ${g.thread} until ${utc(g.exp)} (${tools}) by their answer in the dialog; only ${g.thread} and its workers, nothing else. Revoke: lean_thread revoke-writes ${g.thread}, the user's "stop writes", or revoke all approvals. ${g.thread} is told by the mod; tell the user in one line`,
    told: `the user allowed MCP writes of ${g.server} for ${g.thread} until ${utc(g.exp)} (${tools}); only you and your workers, nothing else. Start the worker again now (its brief names allow-mcp: ${g.server}); a worker still cannot reach another server or write elsewhere`,
  }
}

// ---- what the lists show ------------------------------------------------------------------------------------------------------------------------
export type McpWriteView = { grants: { id: string; thread: string; server: string; tools: string[]; hours: number; quote: string; ts: number; exp: number }[] }
export async function mcpWriteView(h: Host): Promise<McpWriteView> {
  return { grants: (await grantRows(h, await h.clock.now())).map(g => ({ id: g.id, thread: g.thread, server: g.server, tools: g.tools, hours: g.hours, quote: g.quote, ts: g.ts, exp: g.exp })) }
}

// ---- revoking only takes power away -----------------------------------------------------------------------------------------------------------
export async function revokeMcpWrite(h: Host, by: { id?: string; thread?: string; all?: boolean }, who = 'user, by the desk'): Promise<{ ok: boolean; text: string; n: number }> {
  const hit = await exclusive(async () => {
    const all = await grantRows(h, await h.clock.now())
    const gone = all.filter(g => (by.id && g.id === by.id) || (by.thread && g.thread === by.thread) || by.all)
    if (gone.length) await h.store.set(GRANTS, all.filter(g => !gone.includes(g)))
    return gone
  })
  for (const g of hit) await logHistory(h, g.thread, { kind: 'mcp-write-revoked', id: g.id, server: g.server, by: who })
  return hit.length ? { ok: true, n: hit.length, text: `revoked the MCP write approval${hit.length === 1 ? '' : 's'}: ${hit.map(g => `${g.id} (${g.thread}, ${g.server})`).join('; ')}: the workers of ${[...new Set(hit.map(g => g.thread))].join(', ')} are refused MCP writes again` } : { ok: false, n: 0, text: by.id ? `no active MCP write approval ${by.id}` : 'no active MCP write approval for that' }
}
export const dropMcpWriteGrants = async (h: Host, thread: string): Promise<unknown> => {
  await clearGuardRefusal(h, thread)
  return revokeMcpWrite(h, { thread }, 'thread closed').catch(() => undefined)
}
// the user typed "stop writes" / "revoke" (or /lean-agent:revoke): a thread named (tN) loses its MCP grants, else all of them (a PR number only names a PR: not these). Recorded HUMAN prompts only.
export async function revokeMcpByWords(h: Host, text: string): Promise<number> {
  if (!revokeIn(text)) return 0
  const threads = [...new Set([...text.matchAll(/(?<![\w-])t\d{1,9}(?![\w-])/gi)].map(m => m[0].toLowerCase()))]
  const nums = /(?<!\d)(?<!\d[.,])\d{1,9}(?!\d)(?![.,]\d)/.test(text.replace(/(?<![\w-])t\d{1,9}(?![\w-])/gi, ''))
  if (!threads.length) return nums ? 0 : (await revokeMcpWrite(h, { all: true }, 'user, typed words')).n
  let n = 0
  for (const t of threads) n += (await revokeMcpWrite(h, { thread: t }, 'user, typed words')).n
  return n
}
