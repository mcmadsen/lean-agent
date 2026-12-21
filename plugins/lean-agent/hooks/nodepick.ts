// Which node the background jobs and the schedule runner start (1.0.63, docs/jobs.md "Which node"). Field 1.0.62: an nvm Node 16 first on the PATH
// made every job die on a SyntaxError and the mod waited 30 s. Order: config jobs.node (checked, never replaced); the first node on the PATH when new
// enough; else the newest new-enough one of the PATH, nvm, fnm, asdf, Homebrew, /usr/local, Volta. A `--version` is bounded (2 s); the pick is kept in
// the store a day per (jobs.node, PATH), a refusal 5 min. No node the mod can see: plain `node`, as before (scripts/job.mjs then says it is too old).
import { nodeVersionOf } from '../scripts/selftest-core.mjs'
import { homeDir, leanDir, readJson } from './state'
import type { Host } from './state'

type V = { major: number; minor: number; patch: number; text: string }
export const nodeOk = (v: V | null | undefined): boolean => !!v && (v.major > 22 || (v.major === 22 && v.minor >= 6))
export const NODE_FIX = 'lean_config set jobs.node <absolute path of a node 22.18+>, or put a newer Node first on the PATH'
export const oldNodeText = (p: string, v: V | null | undefined): string => `lean-agent jobs need Node >= 22.6 (this is ${v ? `v${v.text}` : 'no version'} at ${p}): ${NODE_FIX}`
export type NodePick = { ok: true; node: string; version: string } | { ok: false; text: string }
type Seen = { p: string; v?: V | null; onPath?: boolean; checked?: boolean }

const versionOf = async (h: Host, p: string): Promise<V | null> => {
  const r = await h.process.run([p, '--version'], { timeoutMs: 2_000 }).catch(() => null)
  return r && r.exitCode === 0 ? nodeVersionOf(r.stdout) : null
}
// the node binaries the mod can see (an exists per place; a version folder's name is its version until checked)
async function seen(h: Host, home: string, path: string): Promise<Seen[]> {
  const out: Seen[] = []
  const add = async (p: string, x: Partial<Seen> = {}) => { if (!out.some(s => s.p === p) && (await h.fs.exists(p).catch(() => false))) out.push({ p, ...x }) }
  for (const d of path.split(':')) if (d.startsWith('/')) await add(`${d.replace(/\/+$/, '')}/node`, { onPath: true })
  for (const [dir, tail] of [['.nvm/versions/node', '/bin/node'], ['.local/share/fnm/node-versions', '/installation/bin/node'], ['Library/Application Support/fnm/node-versions', '/installation/bin/node'], ['.asdf/installs/nodejs', '/bin/node']]) {
    if (!(await h.fs.exists(`${home}/${dir}`).catch(() => false))) continue
    for (const n of await h.fs.list(`${home}/${dir}`).catch(() => [])) await add(`${home}/${dir}/${n.name}${tail}`, { v: nodeVersionOf(n.name) })
  }
  for (const p of ['/opt/homebrew/bin/node', '/usr/local/bin/node', `${home}/.volta/bin/node`]) await add(p)
  return out
}
const newer = (a: Seen, b: Seen) => b.v!.major - a.v!.major || b.v!.minor - a.v!.minor || b.v!.patch - a.v!.patch

export async function chooseNode(h: Host, home: string, want: string, path: string): Promise<NodePick> {
  const ok = (p: string, v: V): NodePick => ({ ok: true, node: p, version: v.text })
  if (want) {
    const v = await versionOf(h, want)
    return nodeOk(v) ? ok(want, v!) : { ok: false, text: `config jobs.node names ${want} (${v ? `v${v.text}` : 'not a node that runs'}): lean-agent jobs need Node >= 22.6; lean_config set jobs.node <absolute path of a node 22.18+>, or unset it` }
  }
  const all = await seen(h, home, path)
  if (!all.length) return { ok: true, node: 'node', version: '' }
  const first = all.find(s => s.onPath)
  if (first) { first.v = await versionOf(h, first.p); first.checked = true; if (nodeOk(first.v)) return ok(first.p, first.v!) }
  let spawns = 0
  for (const s of all) if (s.v === undefined && spawns++ < 6) { s.v = await versionOf(h, s.p); s.checked = true }
  for (const s of all.filter(x => x !== first && nodeOk(x.v)).sort(newer).slice(0, 3)) {
    const v = s.checked ? s.v : await versionOf(h, s.p)
    if (nodeOk(v)) return ok(s.p, v!)
  }
  const shown = first ?? all[0]!
  return { ok: false, text: oldNodeText(shown.p, shown.v) }
}

// the node to start, from the store when (jobs.node, PATH) did not change and the binary is still there
export async function pickNode(h: Host): Promise<NodePick> {
  const home = await homeDir(h)
  const cfg = await readJson<any>(h, `${leanDir(home)}/config.json`, {})
  const want = String(cfg?.jobs?.node ?? cfg?.['jobs.node'] ?? '').trim().replace(/^~(?=\/)/, home)
  const path = String((await h.env.get('PATH')) ?? '')
  const key = `${want}|${path}`
  const now = Number(await h.clock.now())
  const c: any = await h.store.get('nodePick').catch(() => null)
  if (c?.key === key && now - c.at < (c.pick?.ok ? 86_400_000 : 300_000) && (!c.pick.ok || c.pick.node === 'node' || (await h.fs.exists(c.pick.node).catch(() => false)))) return c.pick
  const pick = await chooseNode(h, home, want, path)
  if (!pick.ok || pick.node !== 'node') await h.store.set('nodePick', { key, at: now, pick }).catch(() => undefined) // (no node seen: a few exists, not kept)
  return pick
}
