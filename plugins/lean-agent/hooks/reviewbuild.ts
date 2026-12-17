// 1.0.57: tests transpile without type checking, so a green review could let a compile error through. By script (no model): the type check / build
// command of each changed package (package.json script, tsconfig, Cargo.toml, go.mod, .sln/.csproj, Makefile target); prepare names it, and a green
// record needs a passing lean_run of it on the reviewed sha with a clean tree (the mod's own run notes, prchecks.ts). Config review.typeCheck turns it off per project.
import { homeDir } from './state'
import type { Host } from './state'
import { readConfig } from './budget'
import { runNotes } from './prchecks'
import type { RunNote } from './prchecks'
import { gatesConfig } from './gates'

export type BuildCheck = { dir: string; cmd: string; why: string }
const SCRIPTS = ['typecheck', 'type-check', 'check-types', 'tsc', 'check', 'build']
const MAKE = /^(typecheck|check|build)\s*:(?!=)/m
// files whose change can break a compile (docs, images and data do not ask for one)
const CODE = /\.(m?[jt]sx?|c[jt]s|mts|rs|go|cs|fs|vb|csproj|fsproj|vbproj|sln|props|targets)$|(^|\/)(package\.json|tsconfig[^/]*\.json|Cargo\.(toml|lock)|go\.(mod|sum)|Makefile)$/
const MAX = 6

const text = async (h: Host, p: string): Promise<string | null> => {
  try {
    return (await h.fs.exists(p)) ? String(await h.fs.read(p)) : null
  } catch {
    return null
  }
}
async function pmOf(h: Host, root: string, rel: string): Promise<string> {
  for (let r = rel; ; r = r.includes('/') ? r.slice(0, r.lastIndexOf('/')) : '') {
    const d = r ? `${root}/${r}` : root
    if (await h.fs.exists(`${d}/pnpm-lock.yaml`)) return 'pnpm'
    if (await h.fs.exists(`${d}/yarn.lock`)) return 'yarn'
    if ((await h.fs.exists(`${d}/bun.lockb`)) || (await h.fs.exists(`${d}/bun.lock`))) return 'bun'
    if (!r) return 'npm'
  }
}
// the check of ONE folder (relative to the checkout), or null when it has none
async function checkIn(h: Host, root: string, rel: string): Promise<BuildCheck | null> {
  const d = rel ? `${root}/${rel}` : root
  const pj = await text(h, `${d}/package.json`)
  if (pj !== null) {
    let s: Record<string, unknown> = {}
    try { s = JSON.parse(pj)?.scripts ?? {} } catch { /* a broken package.json has no scripts */ }
    const name = SCRIPTS.find(n => typeof s[n] === 'string' && String(s[n]).trim())
    if (name) return { dir: d, cmd: `${await pmOf(h, root, rel)} run ${name}`, why: `package.json script ${name}` }
  }
  if (await h.fs.exists(`${d}/tsconfig.json`)) return { dir: d, cmd: 'npx tsc --noEmit', why: 'tsconfig.json' }
  if (await h.fs.exists(`${d}/Cargo.toml`)) return { dir: d, cmd: 'cargo check', why: 'Cargo.toml' }
  if (await h.fs.exists(`${d}/go.mod`)) return { dir: d, cmd: 'go vet ./...', why: 'go.mod' }
  const names = await h.fs.list(d).then(l => l.map(e => e.name), () => [] as string[])
  const net = names.find(n => /\.sln$/.test(n)) ?? names.find(n => /\.(cs|fs|vb)proj$/.test(n))
  if (net) return { dir: d, cmd: 'dotnet build', why: net }
  const mk = (await text(h, `${d}/Makefile`)) ?? ''
  const t = MAKE.exec(mk)?.[1]
  if (t) return { dir: d, cmd: `make ${t}`, why: `Makefile target ${t}` }
  return null
}

// the nearest check above each changed code file (walking up to the checkout root), one per folder and command
export async function buildChecks(h: Host, root: string, changed: readonly string[]): Promise<BuildCheck[]> {
  const memo = new Map<string, BuildCheck | null>()
  const out: BuildCheck[] = []
  for (const f of changed) {
    if (!CODE.test(f) || f.includes('..')) continue
    let found: BuildCheck | null = null
    for (let r = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''; ; r = r.includes('/') ? r.slice(0, r.lastIndexOf('/')) : '') {
      if (!memo.has(r)) memo.set(r, await checkIn(h, root, r))
      found = memo.get(r) ?? null
      if (found || !r) break
    }
    if (found && !out.some(c => c.dir === found!.dir && c.cmd === found!.cmd)) out.push(found)
  }
  return out
}

// config review.typeCheck: {"<project>": false} (or "*": false) turns the requirement off
export async function typeCheckOn(h: Host, project: string): Promise<boolean> {
  const cfg = (await readConfig(h, await homeDir(h)).catch(() => ({}))) as { review?: { typeCheck?: unknown } }
  const tc = cfg?.review?.typeCheck as Record<string, unknown> | undefined
  if (!tc || typeof tc !== 'object' || Array.isArray(tc)) return true
  const v = project in tc ? tc[project] : tc['*']
  return v !== false && v !== 'false'
}

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
const runLine = (c: BuildCheck) => `lean_run {command: "${c.cmd}", cwd: "${c.dir}"}`
// the prepare line (for the thread, not the reviewer)
export function buildText(checks: BuildCheck[], head: string, on: boolean): string {
  if (!on) return 'type check / build: not required (config review.typeCheck)'
  if (!checks.length) return 'type check / build: none found for the changed code (no typecheck/tsc/check/build script, tsconfig, Cargo.toml, go.mod, .sln/.csproj or Makefile target)'
  const shown = checks.slice(0, MAX)
  return `type check / build (tests transpile without it): before record run ${shown.map(c => `${runLine(c)} (${c.why})`).join('; ')}${checks.length > MAX ? ` (+${checks.length - MAX} more)` : ''}. It must pass on ${head.slice(0, 12)} with a clean tree; record refuses green until it has (config review.typeCheck turns it off).`
}

// does a run note prove this check on `sha`? the same command in the same folder, or "gates" there with the command among its gates
async function proves(h: Host, n: RunNote, c: BuildCheck): Promise<boolean> {
  if ((n.cwd ?? '').replace(/\/+$/, '') !== c.dir.replace(/\/+$/, '')) return false
  const cmd = flat(n.cmd ?? '')
  if (cmd === c.cmd) return true
  if (!/^gates(\s|$)/.test(cmd)) return false
  const g = await gatesConfig(h, await homeDir(h), c.dir).catch(() => ({ gates: [] as { cmd: string }[] }))
  return g.gates.some(x => flat(x.cmd) === c.cmd)
}
// the reasons a green record is refused for (none = every check passed on sha), and the evidence lines
export async function buildProof(h: Host, thread: string, sha: string, checks: BuildCheck[]): Promise<{ reasons: string[]; ok: string[] }> {
  const notes = (await runNotes(h, thread)).filter(n => n.sha === sha)
  const reasons: string[] = []
  const ok: string[] = []
  for (const c of checks) {
    const mine: RunNote[] = []
    for (const n of notes) if (await proves(h, n, c)) mine.push(n)
    const last = mine[mine.length - 1]
    if (last && last.exit === 0 && !last.dirty) ok.push(`type check: ${c.cmd} passed on ${sha.slice(0, 12)} (${c.dir})`)
    else reasons.push(`the type check / build was not shown to pass on ${sha.slice(0, 12)}: ${last ? (last.exit !== 0 ? `${c.cmd} failed (exit ${last.exit}): fix it, commit, ` : `${c.cmd} ran with uncommitted changes: commit or stash them, `) : ''}run ${runLine(c)} on this commit, then record again (tests do not type check; config review.typeCheck turns this off for the project)`)
  }
  return { reasons, ok }
}
