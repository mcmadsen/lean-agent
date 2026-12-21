// The doctor's rows for thread sessions: superseded sessions of threads that have a newer session still in the app's list ("stale thread
// sessions", removed by `doctor fix` and the pane's Clean old sessions with threadstate.ts cleanOld, never forced) and sessions the app lists
// under another name than the thread's "tN · title" / "tN(2) · title".
import { homeDir, readJson, threadsDir } from './state'
import type { Host } from './state'
import { viewNames } from './threadidx'
import { listAgents, saveThread } from './threads'
import type { AgentRow, Thread } from './threads'
import { RENAME_NOTE, cleanOld, nameProblem, sessionName, threadsConfig, works } from './threadstate'

type Found = { threads: Thread[]; rows: AgentRow[] | null; stale: { id: string; sid: string; row: AgentRow }[] }

// a session id in a thread's `sids` that is not its current one, listed by `claude agents --all` and not working (in the thread folder or its worktree alike)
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
  if (!rows) return { threads, rows, stale }
  const current = new Set(threads.map(t => t.sid).filter(Boolean)) // never a session some thread runs now
  for (const t of threads) {
    if (!t.sid) continue // no newer session: nothing replaced anything
    for (const sid of new Set(t.sids ?? [])) {
      if (typeof sid !== 'string' || sid === t.sid || current.has(sid)) continue
      const row = rows.find(a => a.sid === sid)
      if (row && !works(row)) stale.push({ id: t.id, sid, row })
    }
  }
  return { threads, rows, stale }
}

export async function threadSessionRows(h: Host): Promise<string[]> {
  const home = await homeDir(h)
  const { threads, rows, stale } = await find(h, home)
  const out: string[] = []
  if (!rows) return ['note stale thread sessions: not checked (claude agents could not be listed)']
  const keep = !(await threadsConfig(h, home)).removeOld
  if (stale.length) {
    const by = new Map<string, number>()
    for (const s of stale) by.set(s.id, (by.get(s.id) ?? 0) + 1)
    const why = threads.filter(t => by.has(t.id) && t.oldLeft?.length).map(t => `${t.id}: ${t.oldLeft![0]}`)
    out.push(`${keep ? 'note' : 'FIX '} stale thread sessions: ${stale.length} stopped session(s) of threads that have a newer session stay in the app's list (${[...by].map(([id, n]) => `${id}: ${n}`).join(', ')})${why.length ? `; ${why.slice(0, 3).join('; ')}` : ''}${keep ? '; threads.removeOld is false, so they are kept (lean_config unset threads.removeOld removes them next time)' : '; doctor fix removes them with claude rm (their conversations are kept, nothing is forced; a refusal is left as it is)'}`)
  } else out.push('ok   no stale thread sessions')
  // the app lists a session under the name it was started with; a resume cannot give it another (no command renames a background session)
  const odd = threads.filter(t => t.state === 'open' && t.sid).flatMap(t => {
    const bad = nameProblem(rows.find(a => a.sid === t.sid), sessionName(t.id, t.title, t.gen ?? 1))
    return bad ? [`${t.id}: "${bad.slice(0, 40)}"`] : []
  })
  if (odd.length) out.push(`note ${odd.length} thread session(s) are listed in the app under another name than "tN · title" (${odd.slice(0, 5).join(', ')}${odd.length > 5 ? `, ${odd.length - 5} more` : ''}): ${RENAME_NOTE}`)
  return out
}

// `doctor fix` (all threads) and the pane's Clean old sessions (one thread, or all; `asked`: the user's press works even with threads.removeOld false):
// cleanOld for each thread with a stale session, without --discard-unpushed and --force-remove-worktree; what is left is kept on the thread (oldLeft)
export async function removeStaleSessions(h: Host, only?: string, asked = false): Promise<string[]> {
  const home = await homeDir(h)
  if (!asked && !(await threadsConfig(h, home)).removeOld) return []
  const { stale, rows } = await find(h, home)
  const lines: string[] = []
  for (const id of new Set(stale.map(s => s.id))) {
    if (only && id !== only) continue
    const t = await readJson<Thread | null>(h, `${threadsDir(home)}/${id}/thread.json`, null)
    if (!t || !rows) continue
    const c = await cleanOld(h, home, t, rows)
    if (c.left.length) t.oldLeft = c.left
    else delete t.oldLeft
    await saveThread(h, home, t)
    if (c.removed) lines.push(`stale thread sessions of ${id}: ${c.removed} removed from the app's list (their conversations are kept)`)
    for (const l of c.left) lines.push(`${id}: old session ${l}`)
  }
  return lines
}
