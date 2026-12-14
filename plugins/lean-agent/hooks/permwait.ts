// WHAT A THREAD'S PERMISSION PROMPT ASKS FOR (1.0.43). The desk already knows THAT a thread waits on a prompt (`claude agents --json` waitingFor: the card "tN waits on a prompt
// in its own session", view.ts); it never knew WHICH command. The thread's own mod hears the engine's classic.PermissionRequest event (the event a settings hook answers an
// ask with; here it only LISTENS: the hook passes the event on unchanged, nothing is allowed or denied by it) and records the tool and the first 200 characters of the
// command in <thread folder>/permission-wait.json. The card reads that file only for a thread that is waiting (no scan of every thread), says
//   "t85 waits for your permission: rg -n ... (answered at the desk: ask it what it can do)"
// and, when the command is a read-only class of the allow table (threadallow.ts), names the one typed step that stops the same ask: `lean_thread allow-rule t85 search`.
// The record is display state: it ends at the thread's next completed tool call (the ask was answered), and a record older than a day is ignored.
import { ALLOW_CLASSES, ALLOWS, segmentsOf } from './threadallow'
import { atomicWrite, homeDir, readJson, threadsDir } from './state'
import type { Host } from './state'

export type PermWait = { ts: number; tool: string; command: string; by?: string }
export const PERM_WAIT_MAX_MS = 24 * 3_600_000
export const PERM_COMMAND_CHARS = 200
const idOk = (t: unknown): t is string => typeof t === 'string' && /^t\d{1,9}$/.test(t)
export const permFile = (home: string, thread: string) => `${threadsDir(home)}/${thread}/permission-wait.json`

let open = false // this process wrote a record that no tool call ended yet: a session reads the store only then
export const resetPermWait = () => { open = false }

// what the event names: Bash's command, a file tool's path, an MCP tool's name; cut, one line, never more than PERM_COMMAND_CHARS
export function commandOf(e: unknown): { tool: string; command: string } {
  const x = (e && typeof e === 'object' ? e : {}) as { tool_name?: unknown; tool?: unknown; tool_input?: unknown; input?: unknown }
  const tool = String(x.tool_name ?? x.tool ?? '').slice(0, 80)
  const inp = (x.tool_input ?? x.input ?? {}) as Record<string, unknown>
  const raw = typeof inp?.command === 'string' ? inp.command : typeof inp?.file_path === 'string' ? inp.file_path : typeof inp?.url === 'string' ? inp.url : tool.startsWith('mcp__') || !tool ? '' : JSON.stringify(inp ?? {})
  return { tool, command: String(raw).replace(/\s+/g, ' ').trim().slice(0, PERM_COMMAND_CHARS) }
}

export async function notePermission(h: Host, thread: string, e: unknown, agent?: string): Promise<void> {
  if (!idOk(thread)) return
  const { tool, command } = commandOf(e)
  if (!tool) return
  const home = await homeDir(h)
  const rec: PermWait = { ts: await h.clock.now(), tool, command, ...(agent ? { by: String(agent).slice(0, 40) } : {}) }
  await atomicWrite(h, permFile(home, thread), JSON.stringify(rec) + '\n')
  open = true
}
// a tool call of the session completed: the ask is over (an in-memory check first: no file access per call)
export async function clearPermission(h: Host, thread: string): Promise<void> {
  if (!open || !idOk(thread)) return
  open = false
  const f = permFile(await homeDir(h), thread)
  if (await h.fs.exists(f).catch(() => false)) await h.fs.write(f, '{}\n').catch(() => undefined) // (no delete in the host's file API: an empty record reads as none)
}
export async function readPermission(h: Host, home: string, thread: string): Promise<PermWait | null> {
  if (!idOk(thread)) return null
  const v = await readJson<PermWait | null>(h, permFile(home, thread), null).catch(() => null)
  if (!v || typeof v !== 'object' || typeof v.tool !== 'string' || !(Number(v.ts) > 0)) return null
  return (await h.clock.now()) - Number(v.ts) < PERM_WAIT_MAX_MS ? { ts: Number(v.ts), tool: v.tool, command: String(v.command ?? '').slice(0, PERM_COMMAND_CHARS), ...(v.by ? { by: String(v.by) } : {}) } : null
}

// the classes of the allow table that cover EVERY segment of a Bash command (by the head word, `git <sub>` for git); [] when one segment is outside the table
const HEADS: Record<string, string> = {}
for (const a of ALLOWS)
  for (const r of a.rules) {
    const m = /^Bash\((git -C \* )?([^:*()]+?)(?::\*)?\)$/.exec(r)
    if (m && !m[1]) HEADS[m[2]!.trim()] = a.id // `git status`, `rg`, `du -sk` ... (the -C form names the same class)
  }
export function classesOf(command: string): string[] {
  const segs = segmentsOf(command)
  if (!segs.length) return []
  const out = new Set<string>()
  for (const s of segs) {
    const w = s.trim().split(/\s+/)
    const g = w[0] === 'git' ? w.slice(w[1] === '-C' ? 3 : 1) : w // `git -C dir sub` -> sub
    const key = w[0] === 'git' ? ['git', ...g.slice(0, 2)].join(' ') : w.slice(0, 2).join(' ')
    const hit = HEADS[key] ?? HEADS[['git', g[0]].join(' ')] ?? HEADS[w[0]!]
    if (!hit || !ALLOW_CLASSES.includes(hit)) return []
    out.add(hit)
  }
  return [...out]
}

// the card text (one line); `thread` is the id of the waiting thread
export function permissionText(thread: string, w: PermWait): string {
  const what = w.tool === 'Bash' ? w.command : `${w.tool}${w.command ? ` ${w.command}` : ''}`
  const classes = w.tool === 'Bash' ? classesOf(w.command) : []
  const hint = classes.length ? `; to stop it asking for this kind of read: ${classes.map(c => `lean_thread allow-rule ${thread} ${c}`).join(' and ')} (a read-only class, then it needs no yes)` : ''
  return `${thread} waits for your permission${w.by ? ` (${w.by})` : ''}: ${what || w.tool} (answered at the desk: ask it what it can do${hint})`
}
