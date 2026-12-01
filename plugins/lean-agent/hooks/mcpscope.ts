// Where is each MCP server the user configured visible? `lean_doctor mcp` (read-only, names and scopes, never a token or a header value).
//
// Claude Code keeps a server in one of these places, and a session sees only the ones that apply to ITS folder:
//   user      ~/.claude.json mcpServers                    every folder (`claude mcp add --scope user`)
//   local     ~/.claude.json projects[<folder>].mcpServers the folder `claude mcp add` was run in (the DEFAULT scope): no other folder sees it
//   project   <folder>/.mcp.json                           that folder, and only after the user approved it there
//   plugin    an enabled plugin's own config               every folder
//   connector the account's claude.ai connectors           every folder, unless ENABLE_CLAUDEAI_MCP_SERVERS is false for the session
// The desk (~/lean-agent-desk) routes: its tool pool is lean-agent's own tools (squeeze.ts) and the guard refuses an MCP call (guard.ts). A thread
// runs in ~/.lean-agent/threads/<id>: a user / plugin server and the connectors are there, a LOCAL or project server of the user's repo is not,
// unless the project's profile (or the thread's `needs` / its brief's `allow-mcp`) names it and lean-agent mirrors it (mcpmirror.ts).
import { deskDir, leanDir, readJson, realPath, threadsDir } from './state'
import type { Host } from './state'
import { enabledPlugins, looksSecret, pluginServers, readObj, secretValue } from './mcpenv'
import { nameMatches, readProfile } from './profile'
import { CONNECTORS_ENV, deskSettings, threadSettings, userDisablesConnectors } from './leantools'
import { connectorModeOf, connectorsText, isConnectorName, readConnectors } from './connectorrec'
import { liveNames } from './threadidx'

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)

// config.json booleans (nested `"threads": {"mirrorMcp": false}` or flat `"threads.mirrorMcp": false`; a damaged value = the default)
async function cfgBool(h: Host, home: string, group: string, key: string, dflt: boolean): Promise<boolean> {
  const cfg = await readJson<Record<string, any>>(h, `${leanDir(home)}/config.json`, {})
  const v = isObj(cfg) ? (isObj(cfg[group]) && key in cfg[group] ? cfg[group][key] : cfg[`${group}.${key}`]) : undefined
  return v === true || v === 'true' ? true : v === false || v === 'false' ? false : dflt
}
export const mirrorOn = (h: Host, home: string) => cfgBool(h, home, 'threads', 'mirrorMcp', true) // config threads.mirrorMcp (default true)
export const deskConnectorsOn = (h: Host, home: string) => cfgBool(h, home, 'desk', 'connectors', false) // config desk.connectors (default false)

export type Scope = 'user' | 'local' | 'project' | 'plugin'
export type Def = { name: string; scope: Scope; at: string; url: string; type: string; cfg: Record<string, any> }

// the tool prefix of a server: Claude Code turns every character outside [A-Za-z0-9_-] into `_`
export const toolPrefix = (name: string) => `mcp__${name.replace(/[^A-Za-z0-9_-]/g, '_')}__`
export { isConnectorName } // (connectorrec.ts: one spelling of what names a claude.ai connector)

// a URL as a report may show it: no user info, no query or fragment (their content is never printed), a path part that looks like a secret cut
export function redactUrl(u: unknown): string {
  if (typeof u !== 'string') return ''
  const m = /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)([^?#]*)([?#].*)?$/i.exec(u.trim())
  if (!m) return ''
  const host = m[2]!.replace(/^.*@/, '')
  const path = m[3]!.split('/').map(s => (s && secretValue(s) ? '…' : s)).join('/')
  return `${m[1]}${host}${path}${m[4] ? '?…' : ''}`
}
export const hostOf = (u: unknown): string => (typeof u === 'string' ? (/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(u.trim())?.[1] ?? '').replace(/^.*@/, '').replace(/:\d+$/, '').toLowerCase() : '')

// does a name a user wrote (profile entry, `needs`, `allow-mcp`) name this server: by its name, its tool prefix, or its URL's host
export const nameOrHost = (entry: string, d: { name: string; url?: string }) => nameMatches(entry, d.name) || nameMatches(entry, hostOf(d.url).replace(/^(mcp|api|www)\./, '')) || (!!hostOf(d.url) && entry.trim().toLowerCase() === hostOf(d.url))

function defs(map: unknown, scope: Scope, at: string, out: Def[]) {
  if (!isObj(map)) return
  for (const [name, cfg] of Object.entries(map)) if (isObj(cfg)) out.push({ name, scope, at, url: typeof cfg.url === 'string' ? cfg.url : '', type: typeof cfg.type === 'string' ? cfg.type : cfg.command ? 'stdio' : cfg.url ? 'http' : '?', cfg })
}

export type Known = { defs: Def[]; projects: { name: string; path: string; real: string }[]; connectors: string[]; unreadable: string[] }
// everything the user configured that the mod can read; a file that cannot be read is named in `unreadable`, never guessed
export async function scanMcp(h: Host, home: string): Promise<Known> {
  const out: Def[] = []
  const unreadable: string[] = []
  const doc = await readObj(h, `${home}/.claude.json`)
  if (!doc) unreadable.push('~/.claude.json')
  defs(doc?.mcpServers, 'user', '', out)
  for (const [path, e] of Object.entries(isObj(doc?.projects) ? doc!.projects : {})) if (isObj(e)) defs(e.mcpServers, 'local', path, out)
  const pj = await readJson<Record<string, any>>(h, `${leanDir(home)}/projects.json`, {})
  const projects: Known['projects'] = []
  for (const [name, v] of Object.entries(isObj(pj) ? pj : {})) {
    if (!isObj(v) || typeof v.path !== 'string' || !v.path.startsWith('/')) continue
    projects.push({ name, path: v.path, real: await realPath(h, v.path).catch(() => v.path) })
  }
  for (const p of projects) {
    const mj = await readObj(h, `${p.path}/.mcp.json`)
    defs(mj?.mcpServers, 'project', p.real, out)
  }
  for (const pl of await enabledPlugins(h, home).catch(() => [])) {
    const map = await pluginServers(h, pl).catch(() => ({}))
    for (const [name, cfg] of Object.entries(map)) if (isObj(cfg)) defs({ [`plugin_${pl.name}_${name}`]: cfg }, 'plugin', pl.name, out)
  }
  const ever = doc?.claudeAiMcpEverConnected
  const connectors = Array.isArray(ever) ? ever.filter((x): x is string => typeof x === 'string' && x.length < 80) : []
  return { defs: out, projects, connectors, unreadable }
}

// the folder a definition belongs to as one of the user's projects ('' = none known)
const projectOf = (k: Known, d: Def) => (d.scope === 'local' || d.scope === 'project' ? (k.projects.find(p => p.real === d.at || p.path === d.at)?.name ?? '') : '')

// the profile lists of the projects (names only)
async function profiles(h: Host, home: string, k: Known): Promise<Record<string, string[] | undefined>> {
  const out: Record<string, string[] | undefined> = {}
  for (const p of k.projects) out[p.name] = (await readProfile(h, home, p.name).catch(() => null))?.mcp
  return out
}

// `desk:` and `threads:` lines: the value of ENABLE_CLAUDEAI_MCP_SERVERS each will really get (from the fragments the mod writes), so a mismatch is visible
export async function envLines(h: Host, home: string, connectorsOnDesk: boolean): Promise<string[]> {
  const deskV = deskSettings({ connectors: connectorsOnDesk }).env[CONNECTORS_ENV] ?? '(not set: the engine default, on)'
  const own = await userDisablesConnectors(h, home)
  const mode = connectorModeOf(await readJson<any>(h, `${leanDir(home)}/config.json`, {}).catch(() => ({})))
  const dflt = threadSettings().env[CONNECTORS_ENV] ?? '?'
  const threadV = own ? 'false (your own ~/.claude/settings.json disables the connectors: lean-agent does not force them on)' : mode === 'on' ? 'true (config threads.connectors on: every thread)' : mode === 'off' ? 'false (config threads.connectors off: no thread)' : `${dflt} unless a thread asks for a connector (profile.mcp, needs, allow-mcp): then true (config threads.connectors auto)`
  const rows = await threadRows(h, home)
  const file = await readObj(h, `${deskDir(home)}/.claude/settings.json`)
  const fileV = isObj(file?.env) && file!.env[CONNECTORS_ENV] !== undefined ? String(file!.env[CONNECTORS_ENV]) : undefined
  const want = deskSettings({ connectors: connectorsOnDesk }).env[CONNECTORS_ENV]
  const drift = file && fileV !== want ? `FIX  desk: the desk's settings.json has ${CONNECTORS_ENV}=${fileV ?? '(not set)'}, config says ${want ?? '(not set)'}: lean_doctor fix writes it` : ''
  return [
    ...(drift ? [drift] : []),
    `ok   desk: ${CONNECTORS_ENV}=${deskV}${connectorsOnDesk ? ' (config desk.connectors true)' : ' (connectors off by design, desk.connectors false: the desk routes, its tool pool is lean-agent\'s tools; MCP lookups go to a thread)'}; project servers are not approved (enableAllProjectMcpServers false)`,
    `${own ? 'note' : 'ok  '} threads: ${CONNECTORS_ENV}=${threadV}, set in the thread's settings and on the claude --bg spawn (the desk's own value is never inherited)${own ? '; to use a connector in threads, remove that setting' : ''}`,
    ...(rows.length ? [`     threads got: ${rows.join('; ')}`] : []),
  ]
}
// what the newest LIVE sessions' starts carried (connectors.json of each thread folder): "t7 true (requested: Acme), t8 false (none requested)"; at most ROWS_MAX, newest first
// (one small read each: lean_doctor mcp has a budget of 30 file operations in a big desk, desknever.ts). lean_thread list says it for every thread.
// Through the live-thread index (threadidx.ts), never a listing of every folder: lean_doctor check runs this on the desk's path (desknever.test.ts).
const ROWS_MAX = 5
async function threadRows(h: Host, home: string): Promise<string[]> {
  const ids = (await liveNames(h, home)).map(e => e.name).filter(n => /^t\d+$/.test(n)).sort((a, b) => Number(b.slice(1)) - Number(a.slice(1))).slice(0, ROWS_MAX)
  const out: string[] = []
  for (const id of ids) {
    const r = await readConnectors(h, home, id)
    if (r) out.push(`${id} ${r.on ? 'true' : 'false'} (${connectorsText(r).replace(/^connectors: (on|off) \(/, '').replace(/\)$/, '')})`)
  }
  return out
}

// The WHOLE definition is walked (any key: headers, env, url, args, oauth.clientSecret, headersHelper ...). A `${VAR}` reference is taken out of a value
// first and what is left is judged, so `Bearer ${TOKEN}` passes and `Bearer sk-live... ${X}` does not; a field whose NAME looks secret must be a
// reference (it holds one) or empty. Names of fields only, never a value. (The mirror refuses to copy such a definition: mcpmirror.ts.)
const REF = /\$\{[A-Za-z_][A-Za-z0-9_]*(?::-[^}]*)?\}/
export function literalSecrets(cfg: Record<string, any>): string[] {
  const bad = new Set<string>()
  const walk = (v: unknown, path: string[], depth: number) => {
    if (depth > 6) return
    if (typeof v === 'string') {
      if (v === '') return
      const rest = v.replace(new RegExp(REF.source, 'g'), '')
      const key = path[path.length - 1] ?? ''
      const named = /^\d+$/.test(key) ? (path[path.length - 2] ?? '') : key // (an array element is judged under its field's name)
      if (secretValue(rest) || (rest === v && looksSecret(named) && !/^(args|command|url|type|transport)$/i.test(named))) bad.add(path.filter(p => !/^\d+$/.test(p)).join('.'))
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, String(i)], depth + 1))
    else if (isObj(v)) for (const [k, x] of Object.entries(v)) walk(x, [...path, k], depth + 1)
  }
  walk(cfg, [], 0)
  return [...bad]
}

// the rows of `lean_doctor mcp`
export async function mcpScopeRows(h: Host, home: string, opts: { connectorsOnDesk?: boolean; project?: string } = {}): Promise<string[]> {
  const k = await scanMcp(h, home)
  const prof = await profiles(h, home, k)
  const mirror = await mirrorOn(h, home)
  const rows: string[] = ['MCP servers the user configured, and where a session sees them (names, scopes and redacted URLs only; never a token or a header):', ...(await envLines(h, home, opts.connectorsOnDesk === true))]
  const desk = deskDir(home)
  const deskReal = await realPath(h, desk).catch(() => desk)
  const listed = (d: Def) => Object.entries(prof).filter(([, l]) => (l ?? []).some(e => nameOrHost(e, d))).map(([p]) => p)
  const shown = k.defs.filter(d => !opts.project || d.scope === 'user' || d.scope === 'plugin' || projectOf(k, d) === opts.project)
  if (!shown.length) rows.push(k.unreadable.length ? `note could not read ${k.unreadable.join(', ')}: no server list` : 'note no MCP server found in ~/.claude.json, the projects\' .mcp.json files or the enabled plugins')
  for (const d of shown) {
    const proj = projectOf(k, d)
    const inProfile = listed(d)
    const ownListed = !!proj && inProfile.includes(proj) // (the owning project's profile decides; another project listing the name mirrors nothing for this folder)
    const reached = d.scope === 'user' || d.scope === 'plugin' || (mirror && ownListed)
    const inDesk = d.scope === 'local' && (d.at === desk || d.at === deskReal)
    const where = d.scope === 'user' ? 'user scope' : d.scope === 'plugin' ? `plugin ${d.at}` : d.scope === 'local' ? `local scope of ${d.at}` : `project .mcp.json of ${d.at}`
    const thread = reached ? (d.scope === 'user' || d.scope === 'plugin' ? 'yes' : 'yes (mirrored at thread start: the profile lists it)') : d.scope === 'local' ? 'no (local scope of another folder)' : 'no (a project .mcp.json needs approval per folder)'
    const prefix = toolPrefix(d.name)
    // FIX only for a server a profile names and a thread still cannot see; one nothing names is a note (most local servers belong to other folders)
    rows.push(`${reached ? 'ok  ' : ownListed ? 'FIX ' : 'note'} ${d.name}  ${where}${d.url ? ` · ${redactUrl(d.url)}` : ''} · desk: ${inDesk ? 'configured but strict mode routes' : 'no (by design)'} · thread: ${thread} · tools ${prefix} · allow-mcp: ${d.name}${proj ? ` · profile of ${proj}: ${prof[proj] ? (inProfile.includes(proj) ? 'lists it' : 'does not list it (deferred)') : 'not restricted'}` : ''}`)
    if (!reached) {
      const p = proj || '<project>'
      const list = [...(prof[proj] ?? []), d.name].filter((x, i, a) => a.indexOf(x) === i)
      if (!proj) rows.push(`     next: ${d.name} is configured only for the folder ${d.at}, which is not a lean-agent project: lean_thread project-add (project <name>, path ${d.at}), then list it; or make it visible in every folder with: claude mcp add --scope user ${d.name} --transport ${d.type === 'sse' ? 'sse' : 'http'} <its url> (claude mcp get ${d.name}, run in that folder, shows it)`)
      else if (!mirror) rows.push(`     next: ${d.name} is configured only for the folder ${d.at}: mirroring is off (config threads.mirrorMcp false); turn it on, or add it for every folder with: claude mcp add --scope user ${d.name} --transport ${d.type === 'sse' ? 'sse' : 'http'} <its url>`)
      else rows.push(`     next: ${d.name} is configured only for the folder ${d.at}: list it in the profile so threads of ${p} get it mirrored (a project with no profile mirrors nothing${prof[proj] ? '' : '; a profile also defers every server it does not list, so list the others you use too'}): lean_thread profile, project ${p}, mcp: ${JSON.stringify(list)}; or add it for every folder: claude mcp add --scope user ${d.name} --transport ${d.type === 'sse' ? 'sse' : 'http'} <its url>`)
    } else if (d.scope === 'user' || d.scope === 'plugin') {
      const restricted = Object.entries(prof).filter(([, l]) => l && !l.some(e => nameOrHost(e, d))).map(([p]) => p)
      if (restricted.length) rows.push(`     note the profile of ${restricted.join(', ')} does not list ${d.name}: its tools are deferred there (still found by ToolSearch); to load it: lean_thread profile, project ${restricted[0]}, mcp: ${JSON.stringify([...(prof[restricted[0]!] ?? []), d.name])}`)
    }
    const sec = literalSecrets(d.cfg)
    if (sec.length) rows.push(`     note ${sec.join(', ')} holds a literal secret in its config (field names only shown): lean-agent does not copy it into a thread; use a \${VAR} reference or add the server with --scope user`)
  }
  // connectors: the account's, not a file the mod can read
  const seen = k.connectors.length ? ` Connected before (from ~/.claude.json): ${k.connectors.slice(0, 8).join(', ')}.` : ''
  rows.push(`note claude.ai connectors (e.g. a monitoring tool): installed / connected / enabledInChat are the ACCOUNT's state; the mod cannot read it (it is the ListConnectors tool of a session, or Settings > Connectors in the Claude app).${seen} A connector's tools are mcp__claude_ai_<Name>__*, allow-mcp: <Name>. In a thread they appear when the account has it connected AND ${CONNECTORS_ENV} is true for the session (checked above); ToolSearch "<name>" in the thread shows whether they are really there`)
  const cfgd = k.defs.filter(d => d.scope === 'user' && d.name).length
  rows.push(`note ${cfgd} user-scope, ${k.defs.filter(d => d.scope === 'local').length} local-scope, ${k.defs.filter(d => d.scope === 'project').length} project and ${k.defs.filter(d => d.scope === 'plugin').length} plugin server(s) found; thread folders live under ${threadsDir(home)}`)
  return rows
}

export const mcpScopeText = (rows: string[]) => rows.join('\n')

// the doctor check's rows: only what is wrong (a server a profile lists that a thread still cannot see, a thread env that disables the connectors),
// each with its `next:` line; nothing at all when there is nothing to say
export async function mcpScopeProblems(h: Host, home: string): Promise<string[]> {
  const rows = await mcpScopeRows(h, home, { connectorsOnDesk: await deskConnectorsOn(h, home) }).catch(() => [] as string[])
  const out: string[] = []
  rows.forEach((r, i) => {
    if (!r.startsWith('FIX ')) return
    out.push(r.replace(/^FIX\s+/, 'FIX MCP '))
    for (let j = i + 1; j < rows.length && /^\s+(next|note):/.test(rows[j]!); j++) out.push(rows[j]!)
  })
  return out
}
