// What a thread's start did about the claude.ai connectors (1.0.43), and the cheap test "does this name ask for a connector".
//
// A connector's deferred tool list (a monitoring server with hundreds of tools) is listed in the context of EVERY request of a session that has the connectors
// switched on: tokens on every turn. Since 1.0.15 the desk has them off on purpose; 1.0.39 switched them on for EVERY thread (so a thread that asks for one can
// reach it) and every thread, the one-step lite thread and the selftest probe too, paid for the list again. From 1.0.43 a thread gets them only when it asks
// (connectors.ts decides; this file is what the start wrote down and what the guard can read without scanning the user's MCP files).
//
//   <thread folder>/connectors.json   { on, names, mode, value, at }   written by every session start; read by lean_thread list, lean_doctor mcp and the guard
//
// Imports only state.ts and profile.ts (guard.ts imports this file: no cycle through leantools / mcpscope).
import { homeDir, readJson, threadsDir, writeJson } from './state'
import type { Host } from './state'
import { nameMatches } from './profile'

export type ConnectorMode = 'auto' | 'on' | 'off'
// on: the session's start carried ENABLE_CLAUDEAI_MCP_SERVERS=true; names: the connectors that were asked for; mode: config threads.connectors; why: the one word of the reason it is off
export type ConnectorRec = { on: boolean; names: string[]; mode: ConnectorMode; why?: 'none-requested' | 'config-off' | 'user-off'; at: number }

export const connectorsFile = (home: string, id: string): string => `${threadsDir(home)}/${id}/connectors.json`
// config threads.connectors (nested or flat; anything else is auto)
export const connectorModeOf = (cfg: any): ConnectorMode => {
  const v = String(cfg?.threads?.connectors ?? cfg?.['threads.connectors'] ?? '').trim().toLowerCase()
  return v === 'on' || v === 'true' ? 'on' : v === 'off' || v === 'false' ? 'off' : 'auto'
}

// a claude.ai connector as a user or a tool prefix spells it: `claude_ai_Acme`, `claude.ai Acme`, `claude-ai-Acme`
export const isConnectorName = (n: string): boolean => /^claude[._ -]?ai([._ -]|$)/i.test(n.trim())
export const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '')

export async function writeConnectors(h: Host, home: string, id: string, r: ConnectorRec): Promise<void> {
  await writeJson(h, connectorsFile(home, id), r)
}
export async function readConnectors(h: Host, home: string, id: string): Promise<ConnectorRec | null> {
  const v = await readJson<Record<string, unknown> | null>(h, connectorsFile(home, id), null).catch(() => null)
  if (!v || typeof v !== 'object' || Array.isArray(v) || typeof v.on !== 'boolean') return null
  const mode = v.mode === 'on' || v.mode === 'off' ? v.mode : 'auto'
  const why = v.why === 'config-off' || v.why === 'user-off' || v.why === 'none-requested' ? v.why : undefined
  const names = Array.isArray(v.names) ? v.names.filter((x): x is string => typeof x === 'string' && x.length < 80).slice(0, 20) : []
  return { on: v.on, names, mode, ...(why ? { why } : {}), at: typeof v.at === 'number' ? v.at : 0 }
}

// the connectors the account has connected before (~/.claude.json claudeAiMcpEverConnected: display names such as "claude.ai Acme Metrics"); [] when the file does not say
export async function everConnected(h: Host, home?: string): Promise<string[]> {
  const doc = await readJson<Record<string, unknown> | null>(h, `${home ?? (await homeDir(h))}/.claude.json`, null).catch(() => null)
  const ever = doc?.claudeAiMcpEverConnected
  return Array.isArray(ever) ? ever.filter((x): x is string => typeof x === 'string' && x.length < 80) : []
}
export const isConnectedName = (name: string, connected: string[]): boolean => connected.some(c => nameMatches(name, c) || squash(c) === squash(name) || squash(c) === `claudeai${squash(name)}`)

// cheap (one file): which of these names ask for a claude.ai connector: its own spelling, or a connector the account has connected
export async function connectorsAmong(h: Host, names: string[], home?: string): Promise<string[]> {
  const connected = await everConnected(h, home)
  return [...new Set(names.map(n => n.trim()).filter(n => n && (isConnectorName(n) || isConnectedName(n, connected))))]
}

// "connectors: on (requested: Acme)" / "connectors: off (none requested)": the line of the start reply and of lean_thread list
export function connectorsText(r: Pick<ConnectorRec, 'on' | 'names' | 'mode' | 'why'>): string {
  const asked = r.names.length ? `requested: ${r.names.join(', ')}` : ''
  if (r.on) return `connectors: on (${asked || 'config threads.connectors on: every thread'})`
  if (r.why === 'user-off') return `connectors: off (your own ~/.claude/settings.json turns connectors off${asked ? `; ${asked}` : ''})`
  if (r.why === 'config-off' || r.mode === 'off') return `connectors: off (config threads.connectors off${asked ? `; ${asked}, not given` : ''})`
  return 'connectors: off (none requested)'
}

// what a thread (or a worker of it) is told when it asks for a connector it was not started with: the message, a worker's brief and the refusal all say this
export const connectorsOffText = (names: string[]): string =>
  `connectors are off for this thread: ask the desk to restart it with needs: ${names.length ? names.join(', ') : '<connector name>'} (a thread gets a claude.ai connector only when its start asked for one: the connector's tool list would cost tokens on every request of every thread)`
