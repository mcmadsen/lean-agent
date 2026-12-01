// The agents snapshot (1.0.43, desk-handlers-fast, docs/timers.md): the desk's timers, the pane's render and the doctor's rows read ~/.lean-agent/agents-live.json instead of
// running `claude agents --json --all` themselves. Field (1.0.42): that one command took 2 to 4 s on a desk with hundreds of sessions, and every timer that wanted the running
// sessions (checkpoint restart 4.3 and 6.0 s, delivery sweep 6.1 s, usage-limit resume 2.2 s) and every pane render (2.0 to 4.1 s) waited for it, or for the one listing already in flight.
// Now a detached `sh` (one spawn that returns at once, low priority, never more than one at a time) writes { at, rows } atomically; the handlers read the file (one stat, a read only
// when it changed) and ask for a fresh one when it is older than FRESH_MS. They never wait for it: a snapshot older than STALE_MS is "no listing" (null), which every caller already
// reads as "do not act on a guess". A caller that ACTS on the answer right away (a stop, a restart, a resume) still asks `listAgents` (threads.ts): always fresh, never from here.
import { homeDir, leanDir } from './state'
import type { Host } from './state'
import { parseAgents } from './threads'
import type { AgentRow } from './threads'

export const SNAPSHOT = (home: string) => `${leanDir(home)}/agents-live.json`
export const FRESH_MS = 10_000 // older than this: a refresh is asked for (at most one per FRESH_MS and one running at a time)
export const STALE_MS = 60_000 // older than this: no listing (the refresher is stuck or the CLI is down): callers do not act
export const REFRESH_TAG = 'lean-agents-refresh'

// One detached process: it returns at once; the listing runs on at low priority and replaces the file atomically (the file carries its own time: the clock of the writer).
// `$1` the snapshot, a run marker beside it keeps one refresh alive (a marker older than 2 minutes is a dead one).
export const refreshArgv = (file: string): string[] => [
  'sh',
  '-c',
  `# ${REFRESH_TAG}\nout=$1; run="$out.run"; tmp="$out.tmp"; raw="$out.raw"\nif ! ( set -C; : >"$run" ) 2>/dev/null; then\n  if find "$run" -mmin +2 2>/dev/null | grep -q .; then rm -f "$run"; ( set -C; : >"$run" ) 2>/dev/null || exit 0; else exit 0; fi\nfi\n( nice -n 10 claude agents --json --all </dev/null >"$raw" 2>/dev/null & p=$!; ( sleep 30; kill $p ) >/dev/null 2>&1 & w=$!; wait $p; rc=$?; kill $w >/dev/null 2>&1; if [ "$rc" -eq 0 ]; then { printf '{"at":%s000,"rows":' "$(date +%s)"; cat "$raw"; printf '}'; } >"$tmp"; else printf '{"at":%s000,"exit":%s}' "$(date +%s)" "$rc" >"$tmp"; fi; mv -f "$tmp" "$out"; rm -f "$raw" "$tmp" "$run" ) >/dev/null 2>&1 &`,
  'sh',
  file,
]

// state: fresh = rows; stale = older than STALE_MS; failed = the last listing exited with `exit` (the rows of an earlier one are gone: an unreadable listing is never "nothing runs"); none = no file yet
export type Snap = { rows: AgentRow[] | null; state: 'fresh' | 'stale' | 'failed' | 'none'; at: number; exit?: number }
const memo = { key: '', at: 0, rows: null as AgentRow[] | null, exit: 0, kicked: 0, forced: false }
// a pressed button (resetViewCache) and the specs: the next read asks for a fresh listing whatever the file's age (it still never waits for it)
export const resetSnapshotMemo = (): void => {
  Object.assign(memo, { key: '', at: 0, rows: null, exit: 0, kicked: 0, forced: true })
}

async function kick(h: Host, file: string, now: number): Promise<void> {
  if (memo.kicked > 0 && now >= memo.kicked && now - memo.kicked < FRESH_MS) return
  memo.kicked = now
  await h.process.run(refreshArgv(file), { timeoutMs: 5_000 }).catch(() => undefined) // (returns at once: the listing runs on detached)
}

// The latest listing, never waiting for one. `ask`: when it is older than FRESH_MS, start a refresh (a pressed button, a timer); the answer is then what the file holds now.
export async function agentsSnapshot(h: Host, ask = true): Promise<Snap> {
  const home = await homeDir(h)
  const file = SNAPSHOT(home)
  const now = Number(await h.clock.now())
  const read = async (force = false): Promise<void> => {
    const st: any = await h.fs.stat(file).catch(() => null)
    if (!st) return
    const key = `${st.mtimeMs}:${st.size}`
    if (key === memo.key && !force) return
    memo.key = key
    memo.rows = null
    memo.at = 0
    memo.exit = 0
    try {
      const doc = JSON.parse(String(await h.fs.read(file)))
      const rows = doc?.rows
      if (Array.isArray(rows) || (rows && typeof rows === 'object')) {
        memo.rows = parseAgents(JSON.stringify(rows))
        memo.at = Number(doc.at) || 0
      } else if (Number.isFinite(Number(doc?.exit))) {
        memo.exit = Number(doc.exit)
        memo.at = Number(doc.at) || 0
      }
    } catch {
      /* a damaged or unreadable file is no listing */
    }
  }
  await read()
  const age = memo.at > 0 && now >= memo.at ? now - memo.at : memo.at > 0 ? 0 : Infinity
  if (ask && (age > FRESH_MS || memo.forced)) {
    memo.forced = false
    await kick(h, file, now)
    await read(true) // (a host whose refresh finished at once, a spec's: the file is there now, with the same time and maybe the same size)
  }
  const age2 = memo.at > 0 && now >= memo.at ? now - memo.at : memo.at > 0 ? 0 : Infinity
  if (memo.exit && age2 <= STALE_MS) return { rows: null, state: 'failed', at: memo.at, exit: memo.exit }
  if (memo.rows === null || age2 === Infinity) return { rows: null, state: 'none', at: 0 }
  if (age2 > STALE_MS) return { rows: null, state: 'stale', at: memo.at }
  return { rows: memo.rows, state: 'fresh', at: memo.at }
}
