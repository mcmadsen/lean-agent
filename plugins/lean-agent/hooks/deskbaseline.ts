// The desk's STATIC BASELINE (1.0.39): permissions in the desk FOLDER's own project settings (~/lean-agent-desk/.claude/settings.json) that the
// app enforces without any plugin. The desk's guard is the mod's; when the app drops the plugin's server mid-session (docs/desk-tools-lost-in-the-app.md)
// the guard goes with it and the desk used to accept a code edit, a plan call and a `cd ...; ...` shell command. This file does not go:
//   deny  Edit, Write, NotebookEdit   the desk never changes a file
//   ask   Bash                        a shell command needs the user's yes whenever the guard is not there to judge it
//                                     (config desk.baselineAsk, default true; false = no ask is written, and one the baseline wrote earlier is removed)
// MERGED, never replaced: every other key and entry the file has stays; written only when something is missing (idempotent); only the desk
// folder, never a project's settings. A file that does not parse is left alone (the row says so).
// Which `ask` entries are OURS is kept in ~/.lean-agent/desk/baseline.json { ask: [...] } (settings.json takes no comment): switching the key off removes only
// those, never an ask entry the user wrote (one that was already there when the baseline ran is never recorded as ours).
import { atomicWrite, deskDir, dirOf, homeDir, leanDir, mkdirp, readJson, writeJson } from './state'
import type { Host } from './state'

export const BASELINE_DENY: readonly string[] = ['Edit', 'Write', 'NotebookEdit']
export const BASELINE_ASK: readonly string[] = ['Bash']

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
export const baselineFile = (home: string) => `${leanDir(home)}/desk/baseline.json`

// config.json desk.baselineAsk (default true)
export async function baselineAskOn(h: Host): Promise<boolean> {
  const cfg = await readJson<{ desk?: { baselineAsk?: unknown } } | null>(h, `${leanDir(await homeDir(h))}/config.json`, null)
  return cfg?.desk?.baselineAsk !== false
}
// the ask entries the baseline added itself
export async function readOurs(h: Host): Promise<string[]> {
  const v = await readJson<{ ask?: unknown } | null>(h, baselineFile(await homeDir(h)), null)
  return strs(v?.ask).filter(t => BASELINE_ASK.includes(t))
}

// what of the baseline a parsed settings object lacks (a Bash that is denied outright is stricter than ask: nothing is added for it)
export function baselineMissing(cur: unknown, withAsk = true): string[] {
  const perm = isObj(cur) && isObj(cur.permissions) ? cur.permissions : {}
  const deny = strs(perm.deny)
  const ask = strs(perm.ask)
  return [...BASELINE_DENY.filter(t => !deny.includes(t)).map(t => `deny ${t}`), ...(withAsk ? BASELINE_ASK.filter(t => !ask.includes(t) && !deny.includes(t)).map(t => `ask ${t}`) : [])]
}

// the settings object with the baseline merged in, and the ask entries that are ours afterwards: every other key, array entry and order kept; null = not an object
export function applyBaseline(cur: unknown, withAsk: boolean, ours: readonly string[] = []): { next: Record<string, any>; ours: string[] } | null {
  if (!isObj(cur)) return null
  const perm = isObj(cur.permissions) ? cur.permissions : {}
  const deny = Array.isArray(perm.deny) ? [...perm.deny] : []
  let ask: unknown[] | undefined = Array.isArray(perm.ask) ? [...perm.ask] : undefined
  const mine = new Set(ours)
  for (const t of BASELINE_DENY) if (!deny.includes(t)) deny.push(t)
  if (withAsk) {
    for (const t of BASELINE_ASK) if (!(ask ?? []).includes(t) && !deny.includes(t)) { ask = [...(ask ?? []), t]; mine.add(t) } // an entry that was already there is not ours
  } else if (ask) {
    const left = ask.filter(x => !(typeof x === 'string' && mine.has(x))) // only what the baseline wrote
    ask = left.length === 0 && left.length < ask.length ? undefined : left // (an ask list that held only our entry goes with them)
    mine.clear()
  }
  const permissions: Record<string, any> = { ...perm, deny }
  if (ask) permissions.ask = ask
  else delete permissions.ask // (only reached when the entries that were ours were all there was)
  return { next: { ...cur, permissions }, ours: [...mine] }
}
// (the pure merge with ask on, for a caller that only needs the file text)
export const mergeBaseline = (cur: unknown): Record<string, any> | null => applyBaseline(cur, true)?.next ?? null

export const deskSettingsPath = (home: string) => `${deskDir(home)}/.claude/settings.json`

async function readSettings(h: Host, path: string): Promise<{ state: 'missing' } | { state: 'bad' } | { state: 'ok'; cur: Record<string, any> }> {
  if (!(await h.fs.exists(path))) return { state: 'missing' }
  try {
    const t = String(await h.fs.read(path))
    const cur = t.trim() ? JSON.parse(t) : {}
    return isObj(cur) ? { state: 'ok', cur } : { state: 'bad' }
  } catch {
    return { state: 'bad' }
  }
}

// write the baseline into the desk folder's settings.json: 'written' (changed), 'present' (nothing to do), 'unparsable' (left alone)
export async function ensureDeskBaseline(h: Host): Promise<'written' | 'present' | 'unparsable'> {
  const home = await homeDir(h)
  const path = deskSettingsPath(home)
  const r = await readSettings(h, path)
  if (r.state === 'bad') return 'unparsable'
  const cur = r.state === 'ok' ? r.cur : {}
  const before = await readOurs(h)
  const a = applyBaseline(cur, await baselineAskOn(h), before)!
  if (a.ours.join() !== before.join()) {
    await mkdirp(h, dirOf(baselineFile(home)))
    await writeJson(h, baselineFile(home), { ask: a.ours })
  }
  if (r.state === 'ok' && JSON.stringify(a.next) === JSON.stringify(cur)) return 'present'
  await mkdirp(h, dirOf(path))
  await atomicWrite(h, path, JSON.stringify(a.next, null, 2) + '\n')
  return 'written'
}

// the `fix` line and the `check` row
export async function fixDeskBaseline(h: Host): Promise<string> {
  const o = await ensureDeskBaseline(h)
  const ask = await baselineAskOn(h)
  const what = ask ? 'deny Edit / Write / NotebookEdit, ask for Bash' : 'deny Edit / Write / NotebookEdit; no ask for Bash (config desk.baselineAsk false)'
  return o === 'unparsable' ? 'desk .claude/settings.json does not parse: static baseline not written, fix the file by hand' : o === 'written' ? `desk static baseline written (${what}: holds without the plugin)` : 'desk static baseline already in place'
}
export async function deskBaselineRow(h: Host): Promise<{ ok: boolean; text: string }> {
  const r = await readSettings(h, deskSettingsPath(await homeDir(h)))
  if (r.state === 'bad') return { ok: false, text: 'desk static baseline: missing (the desk .claude/settings.json does not parse: fix the file by hand, then lean_doctor fix)' }
  const ask = await baselineAskOn(h)
  const miss = r.state === 'ok' ? baselineMissing(r.cur, ask) : baselineMissing({}, ask)
  return miss.length ? { ok: false, text: `desk static baseline: missing (${miss.join(', ')}): without it a desk that lost its lean-agent tools has no read-only limit; lean_doctor fix writes it` } : { ok: true, text: `desk static baseline: ok (Edit / Write / NotebookEdit denied${ask ? ', Bash asks' : ''}: holds without the plugin)` }
}
