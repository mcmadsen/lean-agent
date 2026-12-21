// Which node the background jobs and the schedule runner start (1.0.63, docs/jobs.md "Which node"). Field 1.0.62: an nvm Node 16 first on the PATH
// made every job die on a SyntaxError and the mod waited 30 s. Order: config jobs.node (absolute, checked, never replaced); the first node of the PATH
// when new enough; else the newest new-enough nvm / fnm / asdf / Homebrew / /usr/local / Volta node that is a regular executable only its owner can
// change, outside the projects and worktrees. Probes run in parallel (2 s each); the pick is kept a day per (jobs.node, PATH), a refusal 5 min, one
// that rests on a node that did not answer is not kept. No node the mod can see: plain `node`, as before (scripts/job.mjs then says it is too old).
import { nodeVersionOf } from '../scripts/selftest-core.mjs'
import { homeDir, leanDir, readJson } from './state'
import type { Host } from './state'

type V = { major: number; minor: number; patch: number; text: string }
export const nodeOk = (v: V | null | undefined): boolean => !!v && (v.major > 22 || (v.major === 22 && v.minor >= 6))
export const NODE_FIX = 'lean_config set jobs.node <absolute path of a node 22.18+>, or put a newer Node first on the PATH'
export const oldNodeText = (p: string, v: V | null | undefined): string => `lean-agent jobs need Node >= 22.6 (${v ? `this is v${v.text} at ${p}` : `${p} did not answer --version`}): ${NODE_FIX}`
export type NodePick = { ok: true; node: string; version: string } | { ok: false; text: string; quiet?: true } // quiet: a node did not answer (not kept)

const versionOf = async (h: Host, p: string, ms = 2_000): Promise<V | null> => {
  const r = await h.process.run([p, '--version'], { timeoutMs: ms }).catch(() => null)
  return r && r.exitCode === 0 ? nodeVersionOf(r.stdout) : null
}
// a regular executable file outside `no` that group and others cannot write (GNU stat, then BSD); its real path, or null
async function safe(h: Host, p: string, no: string[]): Promise<string | null> {
  const st = await h.fs.stat(p, { resolve: true }).catch(() => null)
  const real = st?.realPath ?? p
  if (st?.kind !== 'file' || !real.startsWith('/') || no.some(d => real === d || real.startsWith(`${d}/`))) return null
  for (const argv of [['stat', '-L', '-c', '%a', real], ['stat', '-L', '-f', '%Lp', real]]) {
    const r = await h.process.run(argv, { timeoutMs: 1_000 }).catch(() => null)
    const m = r?.exitCode === 0 ? parseInt(String(r.stdout).trim().split(/\s+/).pop() ?? '', 8) : NaN
    if (!Number.isNaN(m)) return m & 0o111 && !(m & 0o022) ? real : null
  }
  return null
}
async function managed(h: Host, home: string): Promise<string[]> {
  const out: string[] = []
  for (const [dir, tail] of [['.nvm/versions/node', '/bin/node'], ['.local/share/fnm/node-versions', '/installation/bin/node'], ['Library/Application Support/fnm/node-versions', '/installation/bin/node'], ['.asdf/installs/nodejs', '/bin/node']]) {
    if (await h.fs.exists(`${home}/${dir}`).catch(() => false)) for (const n of await h.fs.list(`${home}/${dir}`).catch(() => [])) out.push(`${home}/${dir}/${n.name}${tail}`)
  }
  for (const p of ['/opt/homebrew/bin/node', '/usr/local/bin/node', `${home}/.volta/bin/node`]) if (await h.fs.exists(p).catch(() => false)) out.push(p)
  return out
}
const newer = (a: { v: V }, b: { v: V }) => b.v.major - a.v.major || b.v.minor - a.v.minor || b.v.patch - a.v.patch

export async function chooseNode(h: Host, home: string, want: string, path: string, no: string[] = []): Promise<NodePick> {
  const ok = (p: string, v: V): NodePick => ({ ok: true, node: p, version: v.text })
  const fix = 'lean_config set jobs.node <absolute path of a node 22.18+>, or unset it'
  if (want) {
    if (!want.startsWith('/')) return { ok: false, text: `config jobs.node must be an absolute path (/... or ~/...), not ${want.slice(0, 80)}: ${fix}` }
    if (!(await safe(h, want, no))) return { ok: false, text: `config jobs.node names ${want}: not a regular executable file outside your projects that only its owner can change: ${fix}` }
    const v = (await versionOf(h, want)) ?? (await versionOf(h, want, 5_000))
    return nodeOk(v) ? ok(want, v!) : { ok: false, text: `config jobs.node names ${want} (${v ? `v${v.text}` : 'it did not answer --version'}): lean-agent jobs need Node >= 22.6; ${fix}`, ...(v ? {} : { quiet: true as const }) }
  }
  let first = ''
  for (const d of path.split(':')) if (d.startsWith('/') && (await h.fs.exists(`${d.replace(/\/+$/, '')}/node`).catch(() => false))) { first = `${d.replace(/\/+$/, '')}/node`; break }
  const others = (await managed(h, home)).filter(p => p !== first).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).slice(0, 8)
  if (!first && !others.length) return { ok: true, node: 'node', version: '' }
  const [fv, seen] = await Promise.all([first ? versionOf(h, first) : null, Promise.all(others.map(async p => ((await safe(h, p, no)) ? { p, v: await versionOf(h, p) } : null)))])
  if (first && nodeOk(fv)) return ok(first, fv!)
  const best = seen.filter((x): x is { p: string; v: V } => !!x && nodeOk(x.v)).sort(newer)[0]
  if (best) return ok(best.p, best.v)
  if (first && !fv) { const again = await versionOf(h, first, 5_000); if (nodeOk(again)) return ok(first, again!); if (!again) return { ok: false, text: oldNodeText(first, null), quiet: true } }
  const shown = first ? { p: first, v: fv } : seen.find(x => x?.v) ?? { p: others[0]!, v: null }
  return { ok: false, text: oldNodeText(shown.p, shown.v), ...(shown.v ? {} : { quiet: true as const }) }
}

// the node to start: the kept pick while (jobs.node, PATH) and the binary's real path are the same; after a day the same node is asked again first
export async function pickNode(h: Host): Promise<NodePick> {
  const home = await homeDir(h)
  const cfg = await readJson<any>(h, `${leanDir(home)}/config.json`, {})
  const want = String(cfg?.jobs?.node ?? cfg?.['jobs.node'] ?? '').trim().replace(/^~(?=\/)/, home)
  const path = String((await h.env.get('PATH')) ?? '')
  const key = `${want}|${path}`
  const now = Number(await h.clock.now())
  const c: any = await h.store.get('nodePick').catch(() => null)
  const real = async (p: string) => (await h.fs.stat(p, { resolve: true }).catch(() => null))?.realPath ?? ''
  const same = c?.key === key && (!c.pick?.ok || (c.real && (await real(c.pick.node)) === c.real))
  if (same && now - c.at < (c.pick.ok ? 86_400_000 : 300_000)) return c.pick
  if (same && c.pick.ok && nodeOk(await versionOf(h, c.pick.node))) { await h.store.set('nodePick', { ...c, at: now }).catch(() => undefined); return c.pick }
  const projects = await readJson<Record<string, { path?: string }>>(h, `${leanDir(home)}/projects.json`, {})
  const no = [`${leanDir(home)}/worktrees`, ...Object.values(projects ?? {}).map(p => String(p?.path ?? '')).filter(p => p.startsWith('/'))]
  const pick = await chooseNode(h, home, want, path, no)
  const keep = pick.ok ? pick.node !== 'node' : !pick.quiet // (no node seen: a few exists; no answer: asked again next time)
  if (keep) await h.store.set('nodePick', { key, at: now, pick, ...(pick.ok ? { real: await real(pick.node) } : {}) }).catch(() => undefined)
  return pick
}
export const dropNodePick = (h: Host): Promise<void> => h.store.set('nodePick', null).catch(() => undefined) // a job ended with the guard's old-node error
