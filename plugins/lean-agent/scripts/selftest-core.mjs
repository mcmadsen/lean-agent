// lean-agent's runtime selftest, the part that needs no mod: plain functions over an injected `io`, so the SAME checks run in the mod
// (hooks/selftest.ts adapts its Host) and in a terminal (scripts/selftest.mjs adapts node:fs / node:child_process). The checks that
// need the mod (its tools, heartbeat, deliver, memory, the thread probe ...) live in hooks/selftest.ts.
//
// What a check returns: { status: 'PASS' | 'FAIL' | 'SKIP', reason: one line, next?: what to do, label?: the short name the summary line uses }.
// Every check is bounded (CHECK_MS) and so is the whole run (TOTAL_MS): a check that does not answer is a FAIL, never a hang.
// Read-only: the only program a check starts is a version / status query (claude, gh, az, git, node scripts/diagnose.mjs).
//
// io: { read(path) -> string | null, exists(path) -> boolean, run(argv, ms, cwd?) -> { code, stdout, stderr } | null (null = not installed) }
// (each may return a promise)

export const CHECK_MS = 10_000
export const TOTAL_MS = 60_000
export const PROBE_WAIT_MS = 5 * 60_000

// Every check id (docs/selftest.md; plugins/lean-agent/selftest-ids.json / capabilities.json name them). thread-mcp has one item per probed server: thread-mcp:<name>.
export const IDS = ['login', 'plugin', 'heartbeat', 'desk-tools', 'desk-baseline', 'desk-no-read-prompt', 'pane', 'thread-env', 'thread-probe', 'thread-permission', 'thread-mcp', 'deliver', 'worktree-registry', 'memory', 'config', 'forge', 'message-state', 'disk', 'diagnose', 'node-version']
// the ones a terminal run cannot do (they need the running mod): shown as SKIP there
export const MOD_ONLY = ['heartbeat', 'desk-tools', 'desk-baseline', 'desk-no-read-prompt', 'pane', 'thread-env', 'thread-probe', 'thread-permission', 'deliver', 'worktree-registry', 'memory', 'config', 'message-state']

export const pass = (reason, extra = {}) => ({ status: 'PASS', reason, ...extra })
export const fail = (reason, next, extra = {}) => ({ status: 'FAIL', reason, ...(next ? { next } : {}), ...extra })
export const skip = (reason, next, extra = {}) => ({ status: 'SKIP', reason, ...(next ? { next } : {}), ...extra })

const one = s => String(s ?? '').replace(/\s+/g, ' ').trim()
const cut = (s, n = 160) => (one(s).length > n ? `${one(s).slice(0, n - 1)}…` : one(s))
const json = t => {
  try {
    return JSON.parse(String(t))
  } catch {
    return null
  }
}
const SEMVER = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/

// one check with its time limit: a throw or a silence is a FAIL
export async function bounded(fn, ms = CHECK_MS) {
  let timer
  const t0 = Date.now()
  try {
    const out = await Promise.race([
      Promise.resolve().then(fn),
      new Promise(res => {
        timer = setTimeout(() => res(fail(`no answer within ${Math.round(ms / 1000)} s`, 'run the selftest again; if it repeats, run lean_doctor check', { timedOut: true })), ms)
      }),
    ])
    return { ...(out ?? skip('the check returned nothing')), ms: Date.now() - t0 }
  } catch (e) {
    return fail(`the check itself failed: ${cut(e?.message ?? e, 120)}`, 'run the selftest again; if it repeats, report it with lean_doctor export', { ms: Date.now() - t0 })
  } finally {
    clearTimeout(timer)
  }
}

// checks: [{ id, fn }] run one after the other; once totalMs is used the rest are SKIP. Returns items: { id, status, reason, next?, label?, ms }
export async function runChecks(checks, o = {}) {
  const perMs = o.perMs ?? CHECK_MS
  const totalMs = o.totalMs ?? TOTAL_MS
  const t0 = Date.now()
  const items = []
  for (const c of checks) {
    if (Date.now() - t0 >= totalMs) {
      items.push({ id: c.id, ...skip(`the ${Math.round(totalMs / 1000)} s of the whole selftest were used up`, 'run the selftest again'), ms: 0 })
      continue
    }
    items.push({ id: c.id, ...(await bounded(c.fn, Math.min(c.ms ?? perMs, Math.max(1, totalMs - (Date.now() - t0))))) }) // (c.ms: the one check that may take longer than the rest: the start of the probe thread)
  }
  return items
}

// ---- reading the result ---------------------------------------------------------------------------------------------------------------
export const counts = items => ({ ok: items.filter(i => i.status === 'PASS').length, fail: items.filter(i => i.status === 'FAIL').length, skip: items.filter(i => i.status === 'SKIP').length })

// "selftest: 14 ok, 1 fail (connector Acme in threads), 2 skipped"
export function summaryLine(items) {
  const c = counts(items)
  const bad = items.filter(i => i.status === 'FAIL').map(i => i.label || i.id)
  return `selftest: ${c.ok} ok${c.fail ? `, ${c.fail} fail (${bad.slice(0, 3).join('; ')}${bad.length > 3 ? `; ${bad.length - 3} more` : ''})` : ''}${c.skip ? `, ${c.skip} skipped` : ''}`
}
// the lines of a run: the summary first, then every FAIL and SKIP with its next step; the PASS lines only when `all`
export function renderItems(items, all = false) {
  const line = i => `${i.status} ${i.id}: ${i.reason}${i.next && i.status !== 'PASS' ? ` Next: ${i.next}` : ''}`
  const shown = items.filter(i => all || i.status !== 'PASS')
  const passed = items.filter(i => i.status === 'PASS').length
  return [summaryLine(items), ...shown.map(line), ...(!all && passed ? [`${passed} passed (verbose lists them)`] : [])]
}

// ---- the probe report -----------------------------------------------------------------------------------------------------------------
// The probe thread ends with ONE line: SELFTEST-PROBE {"env":"true","servers":{"<name>":["mcp__x__y", ...]}}. null = no such line / not JSON.
// 1.0.42: a server is {"n": 0-3 tools seen, "first": "<first tool name>", "q": 1 or 2 (the query that found it)} (the probe never lists a server's tools); an array of tool names (1.0.40) still parses.
// "refused": the exact text of a refusal the thread met and could not get around (cut to 160 characters).
export function parseProbeReport(text) {
  const m = /SELFTEST-PROBE\s+(\{[\s\S]*\})/.exec(String(text ?? ''))
  if (!m) return null
  const j = json(m[1].split('\n')[0]) ?? json(m[1])
  if (!j || typeof j !== 'object') return null
  const servers = {}
  const detail = {}
  if (j.servers && typeof j.servers === 'object' && !Array.isArray(j.servers)) {
    for (const [k, v] of Object.entries(j.servers)) {
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        const first = typeof v.first === 'string' ? v.first.trim() : ''
        const n = Number.isFinite(Number(v.n)) ? Math.max(0, Math.min(3, Math.floor(Number(v.n)))) : first ? 1 : 0
        servers[k] = first && n > 0 ? [first] : []
        detail[k] = { n: first ? Math.max(n, 1) : 0, first, q: Number(v.q) === 2 ? 2 : 1 }
      } else {
        servers[k] = Array.isArray(v) ? v.filter(x => typeof x === 'string') : []
        detail[k] = { n: servers[k].length, first: servers[k][0] ?? '', q: 1 }
      }
    }
  }
  const refused = typeof j.refused === 'string' ? one(j.refused).slice(0, 160) : ''
  // 1.0.43: "bash": "ok" = the plain read-only Bash call (rg -n -A1 PROBE <file>) ran with no prompt; anything else is what the thread saw (cut to 160 characters); '' = not reported
  const bash = typeof j.bash === 'string' ? one(j.bash).slice(0, 160) : ''
  return { env: typeof j.env === 'string' ? j.env.trim() : j.env === undefined || j.env === null ? '' : String(j.env), servers, detail, refused, bash }
}

// ---- the checks that need no mod ------------------------------------------------------------------------------------------------------
// ctx: { io, home, root, version (the running mod's, or this copy's), sid?, deskDir? }

export async function loginCheck(ctx) {
  const r = await ctx.io.run(['claude', 'auth', 'status'], 9_000)
  if (!r) return fail('claude is not installed or not on the PATH', 'install Claude Code, or fix the PATH of the app that runs the desk')
  const j = json(r.stdout)
  const text = one(r.stdout || r.stderr)
  if (r.code !== 0 || j?.loggedIn === false || /not logged in|please run .*login/i.test(text)) return fail(`not logged in: ${cut(text || `exit ${r.code}`, 100)}`, 'run claude auth login in a terminal, then restart the threads that stopped')
  return pass(`logged in${j?.authMethod ? ` (${j.authMethod})` : ''}`)
}

export async function pluginCheck(ctx) {
  const reg = json(await ctx.io.read(`${ctx.home}/.claude/plugins/installed_plugins.json`))
  const plugins = reg?.plugins && typeof reg.plugins === 'object' ? reg.plugins : reg
  const found = []
  for (const [key, list] of Object.entries(plugins ?? {})) {
    if (key.split('@')[0] !== 'lean-agent') continue
    for (const e of Array.isArray(list) ? list : [list]) if (typeof e?.version === 'string' && SEMVER.test(e.version)) found.push({ key, version: e.version })
  }
  if (!found.length) return skip('lean-agent is not in the plugin registry (a copy loaded by folder?), so install and enabled state cannot be read', 'claude plugin list shows what is installed')
  const settings = json(await ctx.io.read(`${ctx.home}/.claude/settings.json`))
  const off = found.find(f => settings?.enabledPlugins?.[f.key] === false)
  if (off) return fail(`${off.key} is installed but switched off in ~/.claude/settings.json`, `claude plugin enable ${off.key}, then start a new desk session`)
  const newest = found.map(f => f.version).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop()
  if (ctx.version && newest !== ctx.version) return fail(`installed ${newest}, but the running code is ${ctx.version}`, 'restart the desk (Restart desk in the pane) so the new version loads')
  return pass(`installed, enabled, version ${newest}${ctx.version ? ' = the running code' : ''}`)
}

const PROJECT_MAX = 3
const AZ_DEVOPS = '499b84ac-1321-427f-aa17-267ca6975798' // the resource id Azure DevOps tokens are asked for

// the forge of a project's origin: read-only status of its CLI, only for the forge a project really uses
export async function forgeCheck(ctx) {
  const projects = json(await ctx.io.read(`${ctx.home}/.lean-agent/projects.json`))
  const rows = Object.entries(projects && typeof projects === 'object' ? projects : {}).map(([name, v]) => ({ name, path: typeof v === 'string' ? v : v?.path })).filter(p => typeof p.path === 'string' && p.path.startsWith('/'))
  const seen = { gh: null, az: null }
  for (const p of rows.slice(0, PROJECT_MAX)) {
    const r = await ctx.io.run(['git', '-C', p.path, 'remote', 'get-url', 'origin'], 4_000)
    const url = one(r?.stdout)
    if (r?.code !== 0 || !url) continue
    if (/github\.com/i.test(url)) seen.gh ??= p.name
    else if (/dev\.azure\.com|\.visualstudio\.com/i.test(url)) seen.az ??= p.name
  }
  if (!seen.gh && !seen.az) return skip('no project has a GitHub or Azure DevOps origin to check')
  const out = []
  if (seen.gh) {
    const r = await ctx.io.run(['gh', 'auth', 'status'], 8_000)
    if (!r) return fail(`project ${seen.gh} has a GitHub origin but gh is not installed`, 'install gh (brew install gh), then gh auth login')
    if (r.code !== 0) return fail(`gh is not logged in (project ${seen.gh}): ${cut(r.stderr || r.stdout, 100)}`, 'run gh auth login in a terminal')
    out.push('gh logged in (its token has no expiry date to read)')
  }
  if (seen.az) {
    const r = await ctx.io.run(['az', 'account', 'get-access-token', '--resource', AZ_DEVOPS, '--query', 'expiresOn', '-o', 'tsv'], 9_000)
    if (!r) return fail(`project ${seen.az} has an Azure DevOps origin but az is not installed`, 'install the Azure CLI, then az login')
    if (r.code !== 0) return fail(`az has no valid Azure DevOps token (project ${seen.az}): ${cut(r.stderr || r.stdout, 100)}`, 'run az login in a terminal')
    out.push(`az token valid until ${one(r.stdout).slice(0, 19) || 'an unknown time'}`)
  }
  return pass(out.join('; '))
}

const GB = 1024 * 1024
// ~/.lean-agent size and the worktrees size against worktrees.warnGB, from the cache the doctor keeps (space.json): nothing is measured here
export async function diskCheck(ctx) {
  const space = json(await ctx.io.read(`${ctx.home}/.lean-agent/space.json`))
  if (!space || typeof space.worktreesKb !== 'number') return skip('the sizes are not measured yet (space.json)', 'lean_doctor check measures them')
  const cfg = json(await ctx.io.read(`${ctx.home}/.lean-agent/config.json`)) ?? {}
  const v = cfg['worktrees.warnGB'] ?? cfg.worktrees?.warnGB
  const warn = typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 20
  const wt = space.worktreesKb / GB
  const others = (Array.isArray(space.folders) ? space.folders : []).reduce((n, f) => n + (Number(f?.kb) || 0), 0) / GB
  const total = `${(wt + others).toFixed(1)} GB in ~/.lean-agent (worktrees ${wt.toFixed(1)} GB)`
  const age = typeof space.at === 'number' && ctx.now ? Math.round((ctx.now - space.at) / 86_400_000) : 0
  if (warn > 0 && wt > warn) return fail(`${total}: over worktrees.warnGB (${warn} GB)`, 'lean_doctor worktrees lists what is safe to prune; lean_doctor cleanup shows the automatic cleanup', { label: `disk ${wt.toFixed(0)} GB over ${warn}` })
  return pass(`${total}, limit ${warn > 0 ? `${warn} GB` : 'off'}${age >= 2 ? ` (measured ${age} days ago)` : ''}`)
}

// the `node` background jobs run (scripts/job.mjs: worktrees, cleanup, selftest, export) loads the mod's .ts files through node's type stripping: node 22.6 or newer (22.18+ needs no flag;
// job.mjs adds the flag itself on 22.6 to 22.17). ctx.node: the node the jobs start (hooks/nodepick.ts), else `node` of the PATH.
export const NODE_NEXT = 'install Node 22.18 or newer: background jobs (worktrees, cleanup, selftest) need it'
export const nodeVersionOf = text => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(one(text))
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), text: `${m[1]}.${m[2]}.${m[3]}` } : null
}
export async function nodeVersionCheck(ctx) {
  if (ctx.nodeFail) return fail(ctx.nodeFail, NODE_NEXT, { label: 'node too old' })
  const r = await ctx.io.run([ctx.node || 'node', '--version'], 5_000)
  if (!r) return skip('node is not on the PATH, so the background jobs cannot start', NODE_NEXT, { label: 'node not found' })
  const v = nodeVersionOf(r.stdout)
  if (r.code !== 0 || !v) return fail(`node --version printed no version (exit ${r.code}): ${cut(r.stderr || r.stdout, 80)}`, NODE_NEXT, { label: 'node version unknown' })
  if (v.major > 22 || (v.major === 22 && v.minor >= 18)) return pass(`node ${v.text}: background jobs run the mod's TypeScript without a flag`)
  if (v.major === 22 && v.minor >= 6) return pass(`node ${v.text}: background jobs work (they restart themselves with a flag); 22.18 or newer needs none`)
  return fail(`node ${v.text} is too old for the background jobs (they need 22.6 at least)`, NODE_NEXT, { label: `node ${v.text} too old` })
}

// scripts/diagnose.mjs: the first line is its verdict; NO-CAUSE-FOUND = healthy
export async function diagnoseCheck(ctx) {
  const script = `${ctx.root}/scripts/diagnose.mjs`
  if (!(await ctx.io.exists(script))) return skip('scripts/diagnose.mjs is not in this copy of the plugin')
  const r = await ctx.io.run([ctx.node || 'node', script, ...(ctx.sid ? ['--session', ctx.sid] : [])], 9_000, ctx.deskDir)
  if (!r) return skip('node is not on the PATH')
  const lines = String(r.stdout).split('\n').map(one)
  const first = lines[0] ?? ''
  const verdict = /^([A-Z][A-Z-]+)/.exec(first)?.[1] ?? ''
  // 1.0.43: the script counts only this session's records of the last 60 minutes (diagnose-core.mjs WINDOW_MS); the row says what it counted and what it did not
  const counted = lines.find(l => l.startsWith('counted: '))?.slice('counted: '.length) ?? ''
  const history = lines.find(l => l.startsWith('history: '))?.slice('history: '.length) ?? ''
  const what = `${counted ? ` [counted: ${counted}${history ? `; history: ${history}` : ''}]` : ''}`
  if (verdict === 'NO-CAUSE-FOUND') return pass(`the diagnose script finds no cause of trouble (NO-CAUSE-FOUND)${what}`)
  if (verdict === 'MOD-BUSY') return skip(`the diagnose script saw the session busy (MOD-BUSY)${what}`, 'run the selftest again when the desk is idle')
  if (!verdict) return fail(`the diagnose script printed no verdict (exit ${r.code}): ${cut(r.stderr || r.stdout, 100)}`, 'node scripts/diagnose.mjs in a terminal')
  return fail(`${cut(first, 200)}${what}`, 'follow the next step named in that verdict (node scripts/diagnose.mjs prints the facts)', { label: `diagnose ${verdict}` })
}

// the checks of this file, in the order they run
export const plainChecks = ctx => [
  { id: 'login', fn: () => loginCheck(ctx) },
  { id: 'plugin', fn: () => pluginCheck(ctx) },
  { id: 'node-version', fn: () => nodeVersionCheck(ctx) },
  { id: 'forge', fn: () => forgeCheck(ctx) },
  { id: 'disk', fn: () => diskCheck(ctx) },
  { id: 'diagnose', fn: () => diagnoseCheck(ctx) },
]
