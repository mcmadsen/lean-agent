// What a desk that lost its tools LEFT UNDONE, found by script from the records (never from a model): the new desk's first notice names it.
// Field (1.0.38): a thread checkpointed and ended its turn; the desk's timer (checkpoint.ts checkpointTick) is what restarts it, the desk was gone, so
// nobody did, and the thread sat idle. Three things are listed, each only when it is there:
//   threads  an open thread whose last turn ended in a checkpoint (checkpoint.json) or a limit stop (autorestart.json `pending`) of ITS CURRENT session
//            more than STALE_MIN minutes ago and no new session since ("waiting for a restart nobody did": the same test the checkpoint tick makes)
//   requests remote-write requests of the threads still waiting for the user's answer (deskactions.ts listActions: pending or approved, unsent)
//   held     replies held in their send window (sendhold.ts) that the desk's timer never released
// The restart itself is the existing action: the desk's `lean_thread restart <tN>` (a fresh session from the handover), said once in the notice.
import { homeDir, readJson, threadsDir } from './state'
import type { Host } from './state'
import { checkpointFile } from './checkpoint'
import { markerFile } from './autorestart'
import { listActions } from './deskactions'
import { holdsView } from './sendhold'

export const STALE_MIN = 3 // a restart marker this old, with no new session after it, was not acted on (the checkpoint tick restarts one CHECKPOINT_IDLE_MS = 10 s after it)
export type Left = { threads: string[]; requests: number; held: number }

export async function leftUndone(h: Host): Promise<Left> {
  const home = await homeDir(h)
  const now = await h.clock.now()
  const threads: string[] = []
  const ids = (await h.fs.list(threadsDir(home)).catch(() => [] as { name: string }[])).map(e => e.name).filter(n => /^t\d+$/.test(n))
  for (const id of ids.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))) {
    const t = await readJson<{ state?: string; sid?: string; finished?: unknown } | null>(h, `${threadsDir(home)}/${id}/thread.json`, null)
    if (!t || t.state !== 'open' || t.finished || typeof t.sid !== 'string' || !t.sid) continue
    const cp = await readJson<{ reason?: string; sid?: string; ts?: number } | null>(h, checkpointFile(home, id), null)
    const mk = await readJson<{ pending?: { sid?: string; ts?: number } } | null>(h, markerFile(home, id), null)
    const stale = (m: { sid?: string; ts?: number } | null | undefined) => !!m && m.sid === t.sid && typeof m.ts === 'number' && now - m.ts > STALE_MIN * 60_000
    if ((cp?.reason === 'checkpoint' && stale(cp)) || stale(mk?.pending)) threads.push(id)
  }
  const requests = (await listActions(h).catch(() => [])).filter(v => v.state === 'pending' || v.state === 'approved').length
  const held = (await holdsView(h).catch(() => [])).filter(x => x.until <= now).length
  return { threads, requests, held }
}

// ONE line for the notice ('' when nothing is left)
export function leftText(l: Left): string {
  const parts: string[] = []
  if (l.threads.length) parts.push(`${l.threads.join(', ')} ${l.threads.length === 1 ? 'is' : 'are'} waiting for a restart nobody did (the checkpoint timer died with the desk): say "restart ${l.threads[0]}" and the desk starts a fresh session from its handover`)
  if (l.requests) parts.push(`${l.requests} remote-write request${l.requests === 1 ? '' : 's'} still wait${l.requests === 1 ? 's' : ''} for your answer (pane: Needs you)`)
  if (l.held) parts.push(`${l.held} held repl${l.held === 1 ? 'y was' : 'ies were'} never released (pane: Send now / Cancel)`)
  return parts.length ? `left undone: ${parts.join('; ')}` : ''
}
