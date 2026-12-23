// The doctor's rows for thread sessions: superseded sessions still in the app's list ("stale thread sessions", removed by `doctor fix` and the
// pane's Clean old sessions: threadstate.ts cleanOld) and sessions listed under another name than "tN · title".
import { homeDir, readJson, threadsDir } from './state'
import type { Host } from './state'
import { viewNames } from './threadidx'
import { listAgents, saveThread } from './threads'
import type { AgentRow, Thread } from './threads'
import { listedFile } from './remotesessions'
import { RENAME_NOTE, SIDEBARS, cleanOld, nameProblem, rmBlock, sessionName, threadsConfig, wtsOf } from './threadstate'

type Found = { threads: Thread[]; rows: AgentRow[] | null; stale: { id: string; sid: string; row: AgentRow }[]; kept: string[]; current: Set<string> }

// a session id in a thread's `sids`, not its current one, listed and removable (rmBlock, as removeSession decides)
async function find(h: Host, home: string): Promise<Found> {
  const threads: Thread[] = []
  try {
    for (const e of await viewNames(h, home)) { // (live and the newest closed threads: 1.0.41, not every folder)
      if (!/^t\d+$/.test(e.name)) continue
      const t = await readJson<Thread | null>(h, `${threadsDir(home)}/${e.name}/thread.json`, null)
      if (t && t.id === e.name) threads.push(t)
    }
  } catch {
    /* no threads yet */
  }
  const rows = await listAgents(h).catch(() => null)
  const stale: Found['stale'] = []
  const kept: string[] = []
  const current = new Set(threads.map(t => t.sid).filter(Boolean)) // never a session some thread runs now
  if (!rows) return { threads, rows, stale, kept, current }
  for (const t of threads) {
    if (!t.sid) continue // no newer session: nothing replaced anything
    for (const sid of new Set(t.sids ?? [])) {
      if (typeof sid !== 'string' || sid === t.sid || current.has(sid)) continue
      const row = rows.find(a => a.sid === sid)
      const why = row ? await rmBlock(h, home, { id: t.id, sid, row, wts: wtsOf(t) }) : 'gone'
      if (!why) stale.push({ id: t.id, sid, row: row! })
      else if (row) kept.push(`${t.id} ${row.name.slice(0, 30) || sid.slice(0, 8)}: ${why}`)
    }
  }
  return { threads, rows, stale, kept, current }
}

export async function threadSessionRows(h: Host): Promise<string[]> {
  const home = await homeDir(h)
  const { threads, rows, stale, kept } = await find(h, home)
  const out: string[] = []
  if (!rows) return ['note stale thread sessions: not checked (claude agents could not be listed)']
  const keep = !(await threadsConfig(h, home)).removeOld
  if (stale.length) {
    const by = new Map<string, number>()
    for (const s of stale) by.set(s.id, (by.get(s.id) ?? 0) + 1)
    const why = threads.filter(t => by.has(t.id) && t.oldLeft?.length).map(t => `${t.id}: ${t.oldLeft![0]}`)
    out.push(`${keep ? 'note' : 'FIX '} stale thread sessions: ${stale.length} stopped session(s) of threads that have a newer session stay in the app's list (${[...by].map(([id, n]) => `${id}: ${n}`).join(', ')})${why.length ? `; ${why.slice(0, 3).join('; ')}` : ''}${keep ? '; threads.removeOld is false, so they are kept (lean_config unset threads.removeOld removes them next time)' : '; doctor fix removes them with claude rm (their conversations are kept, nothing is forced; a refusal is left as it is)'}`)
  } else out.push('ok   no stale thread sessions')
  if (kept.length) out.push(`note ${kept.length} old thread session(s) stay in the app's list, not removed by lean-agent (${kept.slice(0, 3).join('; ')})`)
  const listed = Number((await readJson<{ at?: number } | null>(h, listedFile(home), null))?.at) || 0
  const far = threads.filter(t => t.state === 'closed' && t.remotes?.length && (t.closedAt ?? 0) >= listed)
  if (far.length) out.push(`note ${far.reduce((n, t) => n + t.remotes!.length, 0)} remote session(s) of ${far.length} closed thread(s) may still show in the Claude app's sidebar (Remote Control registered them): lean_doctor remote-sessions lists them, archive them by hand`)
  // the app lists a session under the name it was started with
  const odd = threads.filter(t => t.state === 'open' && t.sid).flatMap(t => {
    const bad = nameProblem(rows.find(a => a.sid === t.sid), sessionName(t.id, t.title, t.gen ?? 1))
    return bad ? [`${t.id}: "${bad.slice(0, 40)}"`] : []
  })
  if (odd.length) out.push(`note ${odd.length} thread session(s) are listed in the app under another name than "tN · title" (${odd.slice(0, 5).join(', ')}${odd.length > 5 ? `, ${odd.length - 5} more` : ''}): ${RENAME_NOTE}`)
  return out
}

// `doctor fix` and the pane's Clean old sessions (one thread or all)
export async function removeStaleSessions(h: Host, only?: string, asked = false): Promise<string[]> {
  const home = await homeDir(h)
  if (!asked && !(await threadsConfig(h, home)).removeOld) return []
  const { stale, rows, current } = await find(h, home)
  const lines: string[] = []
  let plain = false
  for (const id of new Set(stale.map(s => s.id))) {
    if (only && id !== only) continue
    const t = await readJson<Thread | null>(h, `${threadsDir(home)}/${id}/thread.json`, null)
    if (!t || !rows) continue
    const c = await cleanOld(h, home, t, rows, current)
    const now = await readJson<Thread | null>(h, `${threadsDir(home)}/${id}/thread.json`, null) // (fresh: a restart may have saved meanwhile)
    if (now?.id !== id) continue
    if (c.left.length) now.oldLeft = c.left
    else delete now.oldLeft
    if (t.remotes) now.remotes = t.remotes
    await saveThread(h, home, now)
    if (c.removed) lines.push(`stale thread sessions of ${id}: ${c.removed} removed from the background session list (\`claude agents\`; conversations kept)${c.side ? `. ${c.side}` : ''}`)
    if (c.removed && !c.side) plain = true
    for (const l of c.left) lines.push(`${id}: old session ${l}`)
  }
  if (plain) lines.push(SIDEBARS)
  return lines
}
