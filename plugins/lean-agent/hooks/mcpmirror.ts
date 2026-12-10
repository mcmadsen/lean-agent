// Make a project's own MCP server visible to its threads. `claude mcp add` stores a server in the LOCAL scope by default
// (~/.claude.json projects[<folder>].mcpServers) and a repo's .mcp.json belongs to that repo: a thread runs in ~/.lean-agent/threads/<id>, another
// folder, and sees neither (and a project .mcp.json would still wait for an approval nobody can give in a background session).
//
// What this does, by script (no model reads a config): for the servers a thread is ASKED for (the project's profile.mcp, the thread's `needs`, the
// start brief's `allow-mcp` lines) that exist only as a local definition of the project folder or in its .mcp.json, the definition is copied to
// <thread folder>/mcp-mirror.json and the session's `claude --bg` start gets `--mcp-config <that file>` (a resume carries no flag: the session keeps its
// saved options, and any flag would start a copy). (Checked live, 2.1.332: `enabledMcpjsonServers` in a
// folder's settings.json, shared or local, does NOT approve that folder's .mcp.json: the server stays "Pending approval"; `--mcp-config` loads it.)
//   - only servers asked for, never another one; a user-scope or plugin server and a claude.ai connector are visible anyway: never copied
//   - header / env / argument values are copied as written when they are `${VAR}` references or plain; a LITERAL secret (a token in a header, a key in the
//     query) is never copied: that server is skipped and named, with the way to fix it
//   - config threads.mirrorMcp false = nothing is mirrored (the file of an earlier start is removed)
import { atomicWrite, dirOf, mkdirp, threadsDir } from './state'
import type { Host } from './state'
import { isConnectorName, literalSecrets, mirrorOn, nameOrHost, scanMcp } from './mcpscope'
import { userDisablesConnectors } from './leantools'
import { isOwn } from './profile'

export { literalSecrets }
export const mirrorFile = (home: string, id: string) => `${threadsDir(home)}/${id}/mcp-mirror.json`

export type MirrorResult = { mirrored: string[]; skipped: { name: string; why: string }[]; unknown: string[]; connectorOff: string[] }
const NONE: MirrorResult = { mirrored: [], skipped: [], unknown: [], connectorOff: [] }

// `wanted`: the profile's list plus `needs` (servers or plugins: a name that is no server of this project is simply not mirrored);
// `granted`: the brief's allow-mcp / allow-mcp-write names (a name that matches no server anywhere is reported as unknown)
export async function mirrorFor(h: Host, home: string, id: string, project: string, wanted: string[], granted: string[] = []): Promise<MirrorResult> {
  try {
    return await mirrorForInner(h, home, id, project, wanted, granted)
  } catch {
    // a failure never leaves an older file for a server nobody asked for now, and never skips the connector refusal
    await h.process.run(['rm', '-f', mirrorFile(home, id)]).catch(() => undefined)
    const own = await userDisablesConnectors(h, home).catch(() => false)
    return { ...NONE, connectorOff: own ? [...wanted, ...granted].filter(isConnectorName) : [] }
  }
}
async function mirrorForInner(h: Host, home: string, id: string, project: string, wanted: string[], granted: string[]): Promise<MirrorResult> {
  const file = mirrorFile(home, id)
  const names = [...new Set([...wanted, ...granted])].filter(n => n && !isOwn(n))
  const known = await scanMcp(h, home)
  const own = await userDisablesConnectors(h, home)
  const out: MirrorResult = { mirrored: [], skipped: [], unknown: [], connectorOff: own ? names.filter(n => isConnectorName(n) || known.connectors.some(c => c.toLowerCase().replace(/[^a-z0-9]/g, '') === n.toLowerCase().replace(/[^a-z0-9]/g, ''))) : [] }
  const drop = async () => {
    if (await h.fs.exists(file).catch(() => false)) await h.process.run(['rm', '-f', file]).catch(() => undefined)
  }
  const proj = known.projects.find(p => p.name === project)
  const visible = known.defs.filter(d => d.scope === 'user' || d.scope === 'plugin')
  for (const g of granted) if (!isOwn(g) && !isConnectorName(g) && !known.defs.some(d => nameOrHost(g, d)) && !known.connectors.some(c => nameOrHost(g, { name: c }))) out.unknown.push(g)
  // a requested server that only a folder's local scope or .mcp.json defines is dropped by `--setting-sources user` (worktree mode) and is invisible to the thread
  // folder: when it is not mirrored, say so by name (never silently missing)
  const elsewhere = (n: string) => known.defs.find(d => (d.scope === 'local' || d.scope === 'project') && nameOrHost(n, d) && !visible.some(v => nameOrHost(n, v)))
  if (!names.length || !proj || !(await mirrorOn(h, home))) {
    await drop()
    const why = !proj ? `project ${project} has no folder in the MCP scan, so nothing is mirrored` : 'config threads.mirrorMcp is false'
    if (names.length) for (const n of names) { const d = isConnectorName(n) ? undefined : elsewhere(n); if (d && !out.skipped.some(s => s.name === d.name)) out.skipped.push({ name: d.name, why: `${why}; ${d.name} is defined only for ${d.at}` }) }
    return out.unknown.length || out.connectorOff.length || out.skipped.length ? out : NONE
  }
  const mine = known.defs.filter(d => (d.scope === 'local' || d.scope === 'project') && (d.at === proj.real || d.at === proj.path))
  const servers: Record<string, any> = {}
  for (const n of names) {
    if (isConnectorName(n) || visible.some(d => nameOrHost(n, d))) continue // already there
    const d = mine.find(x => nameOrHost(n, x) && !(x.name in servers))
    if (!d) {
      const o = elsewhere(n)
      if (o && !out.skipped.some(s => s.name === o.name)) out.skipped.push({ name: o.name, why: `it is defined only for ${o.at}, which is not project ${project}'s folder (${proj.path}); add it with: claude mcp add --scope user ${o.name} ...` })
      continue
    }
    const bad = literalSecrets(d.cfg)
    if (bad.length) {
      out.skipped.push({ name: d.name, why: `${bad.join(', ')} holds a literal secret: not copied into the thread (use a \${VAR} reference in the definition, or: claude mcp add --scope user ${d.name} ...)` })
      continue
    }
    servers[d.name] = d.cfg
    out.mirrored.push(d.name)
  }
  if (!out.mirrored.length) {
    await drop()
    return out
  }
  await mkdirp(h, dirOf(file))
  await atomicWrite(h, file, JSON.stringify({ mcpServers: servers }, null, 2) + '\n')
  return out
}

// `--mcp-config <file>` for the start of a session, when this thread has a mirror file
export async function mirrorArgv(h: Host, home: string, id: string): Promise<string[]> {
  return (await h.fs.exists(mirrorFile(home, id)).catch(() => false)) ? ['--mcp-config', mirrorFile(home, id)] : []
}

// the start reply's note: what was mirrored, skipped, unknown (names only)
export function mirrorNote(m: MirrorResult): string {
  const parts: string[] = []
  if (m.mirrored.length) parts.push(`mirrored from the project's config: ${m.mirrored.join(', ')}`)
  for (const s of m.skipped) parts.push(`${s.name} NOT mirrored: ${s.why}`)
  if (m.unknown.length) parts.push(`allow-mcp ${m.unknown.join(', ')} matches no configured server (lean_doctor mcp lists them)`)
  return parts.join(' · ')
}

// a request for a claude.ai connector while the user's own settings disable connectors: the refusal text (before any session starts), else null
export function connectorRefusal(m: MirrorResult): string | null {
  return m.connectorOff.length
    ? `not started: ${m.connectorOff.join(', ')} ${m.connectorOff.length === 1 ? 'is a claude.ai connector' : 'are claude.ai connectors'}, and your own ~/.claude/settings.json turns connectors off for every session (disableClaudeAiConnectors, or ENABLE_CLAUDEAI_MCP_SERVERS=false in its env); lean-agent does not override that. Remove that setting (the connector must also be connected and enabled in the Claude app, Settings > Connectors), then start the thread again`
    : null
}
