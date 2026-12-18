// 1.0.56 hooks.worktreeCreated: a per-project ADOPTED script (lean_script) that lean-agent itself runs after it creates or adopts a worktree (thread start,
// config: hooks.worktreeCreatedTimeoutMin (minutes, default 10), hooks.worktreeCreatedEnv ({"NAME": "value"}, the only variables besides PATH, HOME, LANG, TZ;
// 1.0.58: PATH may be set there too, and "$PATH" in its value stands for the default one (1.0.59: schedule-core.mjs basePath): {"PATH": "/opt/x/bin:$PATH"})
import { homeDir, leanDir, readJson } from './state'
import type { Host } from './state'
import { macOf } from './reviews'
import { setNotice } from './notices'
import { basePath, missingCommand, pathFrom } from '../scripts/schedule-core.mjs'

export type SetupState = 'ok' | 'failed' | 'pending'
export type SetupRec = { state: SetupState; script: string; sha: string; ts: number; event: string; why?: string; exit?: number; ms?: number; tail?: string }
export type Found = { ok: true; name: string; sha: string; argv: string[] } | { ok: false; why: string }
export type Deps = {
  lookup: (h: Host, project: string, name: string) => Promise<Found>
  ask: (h: Host, o: { project: string; script: string; sha: string }) => Promise<string | void> // the request id; a refused ask throws
  save: (h: Host, path: string, rec: SetupRec) => Promise<void>
  open?: (h: Host, id: string) => Promise<boolean> // that request still waits (pending / approved): not asked again
  last?: (h: Host, path: string) => Promise<SetupRec | null> // the worktree's recorded result
}

export const KEY = 'hooks.worktreeCreated'
export const DEFAULT_MIN = 10
export const TAIL_MAX = 1500
export const LOG_MAX = 20_000
export const BASE_ENV = ['PATH', 'HOME', 'LANG', 'TZ'] as const
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const pick = (cfg: any, dotted: string): unknown => {
  const flat = cfg?.[dotted]
  if (flat !== undefined) return flat
  return dotted.split('.').reduce<any>((o, k) => (o && typeof o === 'object' ? o[k] : undefined), cfg)
}

export type Cfg = { script: string; timeoutMs: number; env: Record<string, string> }
// the script set for `project` (its own entry, else "*"); '' = none
export function readCfg(cfg: unknown, project: string): Cfg {
  const map = obj(pick(cfg, KEY))
  const raw = map[project] ?? map['*']
  const script = typeof raw === 'string' ? raw.trim() : ''
  const m = Number(pick(cfg, `${KEY}TimeoutMin`))
  const min = Number.isFinite(m) && m >= 1 && m <= 120 ? m : DEFAULT_MIN
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(obj(pick(cfg, `${KEY}Env`)))) if (NAME.test(k) && typeof v === 'string' && (k === 'PATH' || !BASE_ENV.includes(k as never))) env[k] = v
  return { script, timeoutMs: Math.round(min * 60_000), env }
}

// `env -i`: nothing of the session's environment (tokens, API keys) reaches the script, whatever the host does with an `env` option. PATH (1.0.59): the default
// base (schedule-core.mjs basePath: Homebrew and system folders, then the inherited ones); a configured PATH replaces it, "$PATH" in it = that base
export async function envArgv(h: Host, extra: Record<string, string>): Promise<string[]> {
  const out: string[] = ['env', '-i']
  for (const k of BASE_ENV) {
    const v = await h.env.get(k).catch(() => undefined)
    if (k === 'PATH') out.push(`PATH=${pathFrom(extra.PATH, basePath(typeof v === 'string' ? v : ''))}`)
    else if (typeof v === 'string' && v && !/[\0\n]/.test(v)) out.push(`${k}=${v}`)
  }
  for (const [k, v] of Object.entries(extra)) if (k !== 'PATH') out.push(`${k}=${v.replace(/[\0\n]/g, ' ')}`)
  return out
}

// the verdict: the LAST non-empty output line must be exactly `SUMMARY: OK`
export function verdictOf(o: { exit: number; timedOut?: boolean; stdout: string; stderr?: string }): { state: 'ok' | 'failed'; why: string } {
  if (o.timedOut) return { state: 'failed', why: 'timed out' }
  if (o.exit !== 0) return { state: 'failed', why: `exit ${o.exit}` }
  const last = o.stdout.split('\n').map(l => l.trim()).filter(Boolean).pop() ?? ''
  if (last === 'SUMMARY: OK') return { state: 'ok', why: '' }
  return { state: 'failed', why: last === 'SUMMARY: FAILED' ? 'the script said SUMMARY: FAILED' : 'the last output line is not `SUMMARY: OK`' }
}

// 1.0.58: a command the script could not find (the minimal PATH): the fix is named, not guessed at
export const NOT_FOUND = /command not found|^env: [^\n:]+: No such file or directory$|^\S*sh: \d+: [^\n:]+: not found$/m // (a command lookup, never any missing file)
export const pathHint = (path: string, cmd?: string | null): string => `${cmd ? `command not found: ${cmd}` : 'a command was not found'} with PATH=${path || '(none)'}: set ${KEY}Env {"PATH": "<dirs>:$PATH"} (lean_config; "$PATH" keeps the default)`
export const tailOf = (s: string, max = TAIL_MAX): string => {
  const t = s.replace(/\r/g, '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim()
  return t.length > max ? '…' + t.slice(-max) : t
}

// ---- the desk's yes for one adopted version
const okKey = (project: string, script: string, sha: string) => `wtsetup.ok:${project}:${script}:${sha}`
const okText = (project: string, script: string, sha: string) => `wtsetup.ok\n${project}\n${script}\n${sha}`
export async function recordApproval(h: Host, project: string, script: string, sha: string): Promise<boolean> {
  const sig = await macOf(h, okText(project, script, sha), true)
  if (!sig) return false
  await h.store.set(okKey(project, script, sha), { ts: await h.clock.now(), sig })
  return true
}
export async function isApproved(h: Host, project: string, script: string, sha: string): Promise<boolean> {
  const v = (await h.store.get(okKey(project, script, sha)).catch(() => null)) as { sig?: unknown } | null
  if (!v || typeof v.sig !== 'string' || !v.sig) return false
  return (await macOf(h, okText(project, script, sha), false).catch(() => '')) === v.sig
}
const askedKey = (project: string, script: string, sha: string) => `wtsetup.asked:${project}:${script}:${sha}`

// ---- the line the thread is told
export function lineOf(r: SetupRec): string {
  if (r.state === 'ok') return 'worktree setup: OK'
  if (r.state === 'pending') return `worktree setup: pending (${r.why ?? 'waiting for the user\'s yes at the desk'}). Until it is OK do not run specs, lint or build as proof, and do not report them as passed.`
  return `worktree setup: FAILED (${r.why ?? 'failed'}).${r.tail ? `\n${r.tail}` : ''}\nThe worktree is NOT set up: do not report lint, test or build as passed (unresolved packages make a run partial); say so in your report.`
}

// ---- THE shared helper
// okAs (a start): the worktree's last OK result (its script and version): the same version is not run again
export async function afterWorktree(h: Host, deps: Deps, o: { project: string; path: string; thread: string; event: 'create' | 'register' | 'open' | 'approved'; okAs?: { script: string; sha: string } }): Promise<{ state: SetupState | 'none'; line: string }> {
  const home = await homeDir(h)
  const cfg = readCfg(await readJson<any>(h, `${leanDir(home)}/config.json`, {}).catch(() => ({})), o.project)
  if (!cfg.script) return { state: 'none', line: '' }
  const base = { script: cfg.script, ts: await h.clock.now(), event: o.event }
  const done = async (rec: SetupRec) => {
    await deps.save(h, o.path, rec).catch(() => undefined)
    if (rec.state === 'failed') await setNotice(h, `wtsetup-${o.thread || o.project}`, `worktree setup of ${o.project} FAILED (${rec.why}): ${o.path}`)
    else await setNotice(h, `wtsetup-${o.thread || o.project}`, null)
    return { state: rec.state, line: lineOf(rec) }
  }
  const found = await deps.lookup(h, o.project, cfg.script).catch((e: unknown) => ({ ok: false as const, why: String((e as Error)?.message ?? e).slice(0, 160) }))
  if (!found.ok) return done({ ...base, state: 'failed', sha: '', why: found.why })
  if (!(await isApproved(h, o.project, found.name, found.sha))) {
    // asked once per version while that request is open; a failed ask, or a request denied / expired / withdrawn since, is asked again
    const k = askedKey(o.project, found.name, found.sha)
    const prev = (await h.store.get(k).catch(() => null)) as { id?: unknown } | number | null
    const waits = !prev ? false : !deps.open ? true : typeof prev === 'object' && typeof prev.id === 'string' && prev.id ? await deps.open(h, prev.id).catch(() => false) : false
    if (!waits) {
      const id = await deps.ask(h, { project: o.project, script: found.name, sha: found.sha }).then(x => (typeof x === 'string' ? x : ''), () => null)
      if (id !== null) await h.store.set(k, { id, ts: await h.clock.now() }).catch(() => undefined)
    }
    return done({ ...base, state: 'pending', sha: found.sha, why: `${found.name} (${found.sha.slice(0, 8)}) runs after the user's yes: the desk asks it` })
  }
  if (o.okAs && o.okAs.script === cfg.script && o.okAs.sha === found.sha) return { state: 'ok', line: lineOf({ ...base, state: 'ok', sha: found.sha }) }
  const env = await envArgv(h, cfg.env)
  const t0 = await h.clock.now()
  let r: { exitCode: number; stdout: string; stderr: string; timedOut?: boolean }
  try {
    r = (await h.process.run([...env, ...found.argv, '--worktree', o.path], { cwd: o.path, timeoutMs: cfg.timeoutMs, stdin: '' })) as typeof r
  } catch (e) {
    const msg = String((e as Error)?.message ?? e)
    r = { exitCode: -1, stdout: '', stderr: msg, timedOut: /time/i.test(msg) }
  }
  const ms = (await h.clock.now()) - t0
  const all = `${r.stdout ?? ''}${r.stderr ? `\n${r.stderr}` : ''}`
  const v = verdictOf({ exit: r.exitCode, timedOut: r.timedOut === true || (r.exitCode === -1 && /time/i.test(r.stderr ?? '')), stdout: r.stdout ?? '' })
  await h.fs.write(`${leanDir(home)}/logs/worktree-setup-${o.thread || o.project}.log`, tailOf(all, LOG_MAX) + '\n').catch(() => undefined)
  const hint = v.state === 'failed' && (r.exitCode === 127 || NOT_FOUND.test(tailOf(all))) ? `; ${pathHint((env.find(a => a.startsWith('PATH=')) ?? '').slice(5), missingCommand({ stderr: all, exit: 127 }))}` : ''
  return done({ ...base, state: v.state, sha: found.sha, exit: r.exitCode, ms, ...(v.why ? { why: `${v.why}${hint}` } : {}), ...(v.state === 'failed' ? { tail: tailOf(all) } : {}) })
}

// lean_doctor rows: the setting and the last result of each recorded worktree
export function doctorRows(cfg: unknown, projects: string[], recs: { path: string; project: string; rec: SetupRec }[]): string[] {
  const rows: string[] = []
  for (const p of projects) {
    const c = readCfg(cfg, p)
    if (c.script) rows.push(`ok   ${KEY} ${p}: ${c.script} (timeout ${Math.round(c.timeoutMs / 60_000)} min)`)
  }
  for (const { path, rec } of recs) rows.push(`${rec.state === 'ok' ? 'ok  ' : 'FIX '} worktree setup ${rec.state}: ${path} (${rec.script}${rec.why ? `, ${rec.why}` : ''})`)
  return rows
}
