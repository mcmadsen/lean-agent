// Does this thread get the claude.ai connectors? (1.0.43, config threads.connectors, docs/mcp.md)
//
//   auto (default)  only a thread that REQUESTS one: a name in its project's profile.mcp, in its `needs`, or in an `allow-mcp:` line of its brief that is a
//                   claude.ai connector (claude_ai_*, or one the account has connected). Every other thread gets ENABLE_CLAUDEAI_MCP_SERVERS=false, exactly like the desk
//   on              every thread (what 1.0.39 to 1.0.42 did)
//   off             no thread
// The user's own refusal (~/.claude/settings.json) beats all three: lean-agent never forces connectors on against it (leantools.ts threadSpawn passes no flag).
// A resume carries no flag: a session keeps what its start gave it; a restart asks again with the thread's current needs.
import { leanDir, readJson } from './state'
import type { Host } from './state'
import { isOwn } from './profile'
import { connectorModeOf, connectorsAmong } from './connectorrec'
import type { ConnectorMode, ConnectorRec } from './connectorrec'
import { userDisablesConnectors } from './leantools'

export async function connectorMode(h: Host, home: string): Promise<ConnectorMode> {
  return connectorModeOf(await readJson<any>(h, `${leanDir(home)}/config.json`, {}).catch(() => ({})))
}

// which of the names a thread asked for are claude.ai connectors: the connector's own spelling (`claude_ai_Acme`, `claude.ai Acme`), or the display name of a connector the account has
// connected (~/.claude.json claudeAiMcpEverConnected: `Acme` names `claude.ai Acme`). A name that is neither (a user-scope or plugin server, a plugin, a typo) asks for no connector:
// the connectors stay off and the thread pays nothing for them.
export async function requestedConnectors(h: Host, home: string, asked: string[]): Promise<string[]> {
  return connectorsAmong(h, asked.filter(n => !isOwn(n)), home)
}

// the decision for one session start. `asked`: the project's profile.mcp, the thread's needs, the brief's allow-mcp names
export type Connectors = { on: boolean; names: string[]; mode: ConnectorMode; userOff: boolean }
export async function threadConnectors(h: Host, home: string, asked: string[]): Promise<Connectors> {
  const mode = await connectorMode(h, home)
  const userOff = await userDisablesConnectors(h, home).catch(() => false)
  const names = await requestedConnectors(h, home, asked)
  return { on: !userOff && (mode === 'on' || (mode === 'auto' && names.length > 0)), names, mode, userOff }
}
export const recordOf = (c: Connectors, at: number): ConnectorRec => ({ on: c.on, names: c.names, mode: c.mode, ...(c.on ? {} : { why: c.userOff ? ('user-off' as const) : c.mode === 'off' ? ('config-off' as const) : ('none-requested' as const) }), at })

// the value of ENABLE_CLAUDEAI_MCP_SERVERS a thread's start should carry
export const connectorValue = (c: Pick<Connectors, 'on'>): 'true' | 'false' => (c.on ? 'true' : 'false')
