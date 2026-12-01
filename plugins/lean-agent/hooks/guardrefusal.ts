// The lean-agent GUARD's own refusal of a worker's MCP write, kept per thread so the blocked report tells the truth about its source.
//
// A worker call can be refused by two different things: the Claude Code permission check (auto mode classifier, a rule: denial.ts, no prompt exists)
// and lean-agent's own guard (mcpgrant.ts: "allow-mcp-write is not honoured by a worker alone"). The second one has a fix of its own (the desk's
// allow-mcp-write action, mcpwrite.ts), and it is NOT fixed by "let the thread edit its worktree itself". The guard notes WHAT it refused (server, the
// tools tried, its own wording) when it refuses; the blocked-report builder (denial.ts blockedTruth) reads this record, or the guard's wording in the
// report text, and says what the guard said with the one matching offer. Store only: this file imports nothing of the desk's actions.
import type { Host } from './state'

export const GUARD_REFUSAL_TTL_MS = 6 * 60 * 60 * 1000
export type GuardRefusal = { ts: number; code: 'mcp-write'; server: string; tools: string[]; text: string }
const KEY = (t: string) => `guard.refusal.${t}`
const idOk = (t: unknown): t is string => typeof t === 'string' && /^t\d{1,9}$/.test(t)

// the tool's own name without `mcp__<server>__`
const toolOf = (tool: string): string => tool.replace(/^mcp__.+?__/, '')
const serverIn = (tool: string): string => /^mcp__(.+?)__.+$/.exec(tool)?.[1] ?? ''

export async function noteGuardRefusal(h: Host, thread: string, r: { code: 'mcp-write'; tool: string; text: string }): Promise<void> {
  if (!idOk(thread)) return
  const now = await h.clock.now()
  const prev = await guardRefusalRec(h, thread)
  const server = serverIn(r.tool)
  const tools = [...new Set([...(prev && prev.server === server ? prev.tools : []), toolOf(r.tool)])].slice(-6)
  await h.store.set(KEY(thread), { ts: now, code: r.code, server, tools, text: r.text.slice(0, 600) } satisfies GuardRefusal)
}
export async function guardRefusalRec(h: Host, thread: string): Promise<GuardRefusal | null> {
  if (!idOk(thread)) return null
  const v: any = await h.store.get(KEY(thread)).catch(() => null)
  const now = await h.clock.now()
  return v && v.code === 'mcp-write' && typeof v.server === 'string' && Array.isArray(v.tools) && typeof v.text === 'string' && Number.isFinite(v.ts) && now - v.ts <= GUARD_REFUSAL_TTL_MS && v.ts <= now + 60_000 ? (v as GuardRefusal) : null
}
export async function clearGuardRefusal(h: Host, thread: string): Promise<void> {
  if (idOk(thread)) await h.store.set(KEY(thread), null).catch(() => undefined)
}

// the guard's wording inside a report text (the worker and the thread quote it): the tool it names, so the server and tool can be read back
const IN_TEXT = /lean-agent: (mcp__[^\s:;,()]+?__[^\s:;,()]+) (?:writes, and allow-mcp-write is not honoured|looks like a write tool)/
export function guardRefusalIn(text: string): { server: string; tools: string[] } | null {
  const m = IN_TEXT.exec(text)
  return m ? { server: serverIn(m[1]!), tools: [toolOf(m[1]!)] } : null
}

// the blocked report for a guard refusal: the guard's own words, then the ONE matching offer (record the user's MCP write grant)
export function guardBlockedText(thread: string, g: { server: string; tools: string[]; text?: string }): string {
  const said = g.text ? g.text.replace(/\s*\(lean-agent \d[\w.-]*\)\s*$/, '').replace(/\s+/g, ' ').trim() : ''
  // (no "classifier" / "auto mode" / "permission check" words here: denial.ts reads those as Claude Code's own denial)
  return `${thread} was refused by lean-agent's own guard, not by Claude Code: no permission prompt exists, so nothing can be pressed in the session${said ? `. The guard said: ${said}` : ''}. The step that matches: record the user's MCP write grant: ask the user with the desk's allow-mcp-write action (lean_thread allow-mcp-write ${thread}, target {mcp: "${g.server}"}${g.tools.length ? `, kinds [${g.tools.join(', ')}]` : ''}: it returns the Allow / Not now question for AskUserQuestion); only their Allow answer signs the grant, a text relay of their yes does not count. Then tell ${thread} to run the worker again`
}
