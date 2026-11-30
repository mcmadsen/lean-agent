// A desk that LOST its lean-agent tools mid-session (docs/desk-tools-lost-in-the-app.md): the app's warm-up / server reconcile replaced the
// session's MCP server set and dropped the plugin's, and the engine then answers every lean_* call with
//   MCP server "lean-agent" was not called: it was removed from this session. Continue without it.
// The mod cannot bring the server back. What it can do, where a hook still runs (a failed tool call reaches classic.PostToolUseFailure and the generic
// tool.call hook): write down WHEN and HOW it noticed, so the next session's start notice says why the desk was without tools, and says what to do.
//   ~/.lean-agent/logs/tools-lost.json  { ts, session, how, count, said }   (one record: the last loss; `said` = the start notice was shown)
// If the engine refuses the call before any hook runs, or the hooks module is gone with the server, nothing is recorded: the pane's missing-tools
// diagnosis (docs/desk-tools-missing.md) is then the only sign. This file is NOT proof of a loss that happened without a failed call.
import { homeDir, leanDir, mkdirp, readJson, writeJson } from './state'
import type { Host } from './state'
import { leftText, leftUndone } from './deskleft'
import type { Left } from './deskleft'

// the engine's sentence for a call to a server that was removed from the session (the server name is lean-agent's own)
const LOST = /MCP server\s+["'`]?lean-agent["'`]?\s+was not called:?\s+it was removed from this session/i
export const isToolsLost = (text: string): boolean => LOST.test(text)

export type ToolsLost = { ts: number; session: string; how: string; count: number; said: boolean }
const file = (home: string) => `${leanDir(home)}/logs/tools-lost.json`

export async function readToolsLost(h: Host): Promise<ToolsLost | null> {
  const v = await readJson<Partial<ToolsLost> | null>(h, file(await homeDir(h)), null)
  return v && typeof v.ts === 'number' && v.ts > 0 ? { ts: v.ts, session: typeof v.session === 'string' ? v.session : '', how: typeof v.how === 'string' ? v.how : '', count: Number(v.count) > 0 ? Number(v.count) : 1, said: v.said === true } : null
}

// A loss seen in a failed call's text: recorded once per session (a second sighting of the same session only raises `count`; a new session
// is a new loss and the notice is due again). `how`: which hook saw it ("PostToolUseFailure", "tool.call result"). Never throws.
export async function noteToolsLost(h: Host, o: { text: string; session: string; how: string }): Promise<boolean> {
  if (!isToolsLost(o.text)) return false
  try {
    const home = await homeDir(h)
    const prev = await readToolsLost(h)
    const same = !!prev && prev.session === o.session
    await mkdirp(h, `${leanDir(home)}/logs`)
    await writeJson(h, file(home), { ts: same ? prev!.ts : await h.clock.now(), session: o.session, how: same ? prev!.how : o.how.slice(0, 60), count: same ? prev!.count + 1 : 1, said: same ? prev!.said : false })
    return true
  } catch {
    return false // a record that cannot be written never breaks the call
  }
}

const hhmm = (ts: number) => new Date(ts).toISOString().slice(11, 16)
export const toolsLostText = (t: ToolsLost): string => `the previous desk lost its lean-agent tools at ${hhmm(t.ts)} UTC: type . to continue; if it keeps happening: this is an app warm-up / server reconcile that removes the plugin's server (see docs/desk-tools-missing.md and docs/desk-tools-lost-in-the-app.md)`

// The start notice: the text once for a loss that happened in ANOTHER session than the one starting now; null when there is none, it was said already, or it is this very session.
// It also says what the lost desk left undone (deskleft.ts: a checkpointed thread nobody restarted, requests waiting, held replies).
export async function toolsLostNotice(h: Host, nowSession: string): Promise<string | null> {
  const none: Left = { threads: [], requests: 0, held: 0 }
  const t = await readToolsLost(h)
  if (t && !t.said && !(nowSession && t.session === nowSession)) {
    await markSaid(h, t)
    const left = leftText(await leftUndone(h).catch(() => none)) // what the lost desk left undone, by script from the records (deskleft.ts)
    return left ? `${toolsLostText(t)}. ${cap(left)}` : toolsLostText(t)
  }
  // The evidence of the field (1.0.38): after the app tore the mod down, NO hook ran again, so nothing was recorded above. The other sign is the previous desk's
  // heartbeat (heartbeat.ts): it stopped without a clean end. That alone is also what closing the app looks like, so it is said only when it left a thread
  // waiting for a restart nobody did (the checkpoint timer died with it), and then hedged: the cause is not known.
  const beat = await lastDeskBeat(h, nowSession)
  if (!beat || (t && (beat.session === t.session || (t.said && t.ts >= beat.ts)))) return null // (the desk the first branch already named is not said again)
  const left = await leftUndone(h).catch(() => none)
  if (!left.threads.length) return null
  await markSaid(h, { ts: beat.ts, session: beat.session, how: 'heartbeat stopped', count: 1, said: true })
  return `the previous desk stopped at ${hhmm(beat.ts)} UTC without ending (the app may have removed lean-agent's tools from it: docs/desk-tools-lost-in-the-app.md). ${cap(leftText(left))}`
}
const BEAT_SILENT_MS = 120_000 // a heartbeat this old is a desk that stopped (the beat is written every 30 s); the starting session's own beat is seconds old
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
async function markSaid(h: Host, t: ToolsLost): Promise<void> {
  try {
    await mkdirp(h, `${leanDir(await homeDir(h))}/logs`)
    await writeJson(h, file(await homeDir(h)), { ...t, said: true })
  } catch {
    /* said again at the next start: harmless */
  }
}
// the newest heartbeat of ANOTHER desk session (heartbeat/<sessionId>.json { ts, role }, written by the mod's heartbeat since 1.0.39; no folder = no sign)
async function lastDeskBeat(h: Host, nowSession: string): Promise<{ ts: number; session: string } | null> {
  const dir = `${leanDir(await homeDir(h))}/heartbeat`
  let best: { ts: number; session: string } | null = null
  const now = await h.clock.now()
  for (const f of await h.fs.list(dir).catch(() => [] as { name: string }[])) {
    if (!f.name.endsWith('.json')) continue
    const session = f.name.slice(0, -5)
    const b = await readJson<{ ts?: unknown; role?: unknown } | null>(h, `${dir}/${f.name}`, null)
    if (b && b.role === 'desk' && typeof b.ts === 'number' && session !== nowSession && now - b.ts > BEAT_SILENT_MS && (!best || b.ts > best.ts)) best = { ts: b.ts, session }
  }
  return best
}
