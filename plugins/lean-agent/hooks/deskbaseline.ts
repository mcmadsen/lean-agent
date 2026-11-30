// The desk's STATIC BASELINE (1.0.39): permissions in the desk FOLDER's own project settings (~/lean-agent-desk/.claude/settings.json) that the
// app enforces without any plugin. The desk's guard is the mod's; when the app drops the plugin's server mid-session (docs/desk-tools-lost-in-the-app.md)
// the guard goes with it and the desk used to accept a code edit, a plan call and a `cd ...; ...` shell command. This file does not go:
//   deny  Edit, Write, NotebookEdit   the desk never changes a file
//   ask   Bash                        a shell command needs the user's yes whenever the guard is not there to judge it
// MERGED, never replaced: every other key and entry the file has stays; written only when something is missing (idempotent); only the desk
// folder, never a project's settings. A file that does not parse is left alone (the row says so).
import { atomicWrite, deskDir, dirOf, homeDir, mkdirp } from './state'
import type { Host } from './state'

export const BASELINE_DENY: readonly string[] = ['Edit', 'Write', 'NotebookEdit']
export const BASELINE_ASK: readonly string[] = ['Bash']

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

// what of the baseline a parsed settings object lacks (a Bash that is denied outright is stricter than ask: nothing is added for it)
export function baselineMissing(cur: unknown): string[] {
  const perm = isObj(cur) && isObj(cur.permissions) ? cur.permissions : {}
  const deny = strs(perm.deny)
  const ask = strs(perm.ask)
  return [...BASELINE_DENY.filter(t => !deny.includes(t)).map(t => `deny ${t}`), ...BASELINE_ASK.filter(t => !ask.includes(t) && !deny.includes(t)).map(t => `ask ${t}`)]
}

// the settings object with the baseline merged in: every other key, array entry and order kept; null = not an object (nothing to merge into)
export function mergeBaseline(cur: unknown): Record<string, any> | null {
  if (!isObj(cur)) return null
  const perm = isObj(cur.permissions) ? cur.permissions : {}
  const deny = Array.isArray(perm.deny) ? [...perm.deny] : []
  const ask = Array.isArray(perm.ask) ? [...perm.ask] : []
  for (const t of BASELINE_DENY) if (!deny.includes(t)) deny.push(t)
  for (const t of BASELINE_ASK) if (!ask.includes(t) && !deny.includes(t)) ask.push(t)
  return { ...cur, permissions: { ...perm, deny, ask } }
}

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
  const path = deskSettingsPath(await homeDir(h))
  const r = await readSettings(h, path)
  if (r.state === 'bad') return 'unparsable'
  const cur = r.state === 'ok' ? r.cur : {}
  if (r.state === 'ok' && !baselineMissing(cur).length) return 'present'
  await mkdirp(h, dirOf(path))
  await atomicWrite(h, path, JSON.stringify(mergeBaseline(cur), null, 2) + '\n')
  return 'written'
}

// the `fix` line and the `check` row
export async function fixDeskBaseline(h: Host): Promise<string> {
  const o = await ensureDeskBaseline(h)
  return o === 'unparsable' ? 'desk .claude/settings.json does not parse: static baseline not written, fix the file by hand' : o === 'written' ? 'desk static baseline written (deny Edit / Write / NotebookEdit, ask for Bash: holds without the plugin)' : 'desk static baseline already in place'
}
export async function deskBaselineRow(h: Host): Promise<{ ok: boolean; text: string }> {
  const r = await readSettings(h, deskSettingsPath(await homeDir(h)))
  if (r.state === 'bad') return { ok: false, text: 'desk static baseline: missing (the desk .claude/settings.json does not parse: fix the file by hand, then lean_doctor fix)' }
  const miss = r.state === 'ok' ? baselineMissing(r.cur) : baselineMissing({})
  return miss.length ? { ok: false, text: `desk static baseline: missing (${miss.join(', ')}): without it a desk that lost its lean-agent tools has no read-only limit; lean_doctor fix writes it` } : { ok: true, text: 'desk static baseline: ok (Edit / Write / NotebookEdit denied, Bash asks: holds without the plugin)' }
}
