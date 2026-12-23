// The Remote Control sessions Claude Code registered for lean-agent's threads (1.0.68). `claude stop` / `claude rm` reach the local session only and no CLI
// command archives a remote one, so the ids are read from the transcripts (`bridge-session` lines) and named. Read-only
import { homeDir, leanDir, readJson, threadsDir } from './state'
import type { Host } from './state'

export type Remote = { sid: string; id: string; title: string } // the local session, its remote id (cse_...), the title the app shows
type Rec = { id: string; title?: string; state?: string; sid?: string; sids?: string[]; remotes?: Remote[] }
export const REMOTE_MAX = 40 // kept per thread, the newest
const SID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/
const key = (id: string) => id.replace(/^[a-z]+_/, '') // cse_x and session_x are one session

// $1 = home, then session ids. Prints "B <sid> <remote id>" and "T <sid> <custom-title line>"
const SCRIPT = [
  'cd "$1/.claude" 2>/dev/null || exit 0; shift',
  'ids() { grep -oE "\\"(cse|session)_[A-Za-z0-9_-]+\\"" | tr -d "\\"" | sort -u | sed "s/^/B $s /"; }',
  'for s do',
  '  for f in projects/*/"$s".jsonl; do',
  '    [ -f "$f" ] || continue',
  '    b=$(grep -F "\\"type\\":\\"bridge-session\\"" "$f"); [ $? -le 1 ] || exit 3; [ -n "$b" ] || continue',
  '    printf "%s\\n" "$b" | ids; grep -F "\\"type\\":\\"custom-title\\"" "$f" | tail -n 1 | sed "s/^/T $s /"',
  '  done',
  '  j="jobs/$(printf %.8s "$s")/state.json"; [ -f "$j" ] || continue',
  '  b=$(grep -oE "\\"bridgeSessionId\\": *\\"[^\\"]+\\"" "$j"); [ $? -le 1 ] || exit 3; printf "%s\\n" "$b" | ids',
  'done; :',
].join('\n')

// the remote sessions of these local sessions; throws when they could not be read
export async function remotesOf(h: Host, home: string, sids: string[], title = '', timeoutMs = 15_000): Promise<Remote[]> {
  const ask = [...new Set(sids)].filter(s => typeof s === 'string' && SID.test(s))
  if (!ask.length) return []
  const r = await h.process.run(['sh', '-c', SCRIPT, 'lean-agent-remotes', home, ...ask], { timeoutMs })
  if (r.exitCode !== 0) throw new Error(`the transcripts could not be read (exit ${r.exitCode})`)
  const out: Remote[] = []
  const names = new Map<string, string>()
  for (const l of r.stdout.split('\n')) {
    const m = /^([BT]) (\S+) (.+)$/.exec(l)
    if (!m) continue
    if (m[1] === 'B') out.push({ sid: m[2]!, id: m[3]!.slice(0, 100), title: '' })
    else try { names.set(m[2]!, String(JSON.parse(m[3]!).customTitle ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)) } catch { /* a damaged line */ }
  }
  return uniq(out).map(x => ({ ...x, title: names.get(x.sid) || title.slice(0, 80) }))
}
const uniq = (l: Remote[]): Remote[] => [...new Map([...l].reverse().map(x => [key(x.id), x])).values()].reverse()

// before a session is removed: the ids of all of the thread's sessions go onto its record (the caller saves it)
export async function keepRemotes(h: Host, home: string, t: Omit<Rec, 'state'>): Promise<void> {
  const found = await remotesOf(h, home, [...(t.sids ?? []), t.sid ?? ''], `${t.id} · ${t.title ?? ''}`).catch(() => [] as Remote[])
  const all = uniq([...(Array.isArray(t.remotes) ? t.remotes : []), ...found]).slice(-REMOTE_MAX)
  if (all.length) t.remotes = all
}

const titles = (l: Remote[], max: number): string => {
  const by = new Map<string, number>()
  for (const r of l) by.set(r.title, (by.get(r.title) ?? 0) + 1)
  const s = [...by].map(([n, c]) => `"${n}"${c > 1 ? ` (${c})` : ''}`)
  return s.slice(0, max).join(', ') + (s.length > max ? `, ${s.length - max} more` : '')
}
// '' when no remote session is recorded: nothing to say about claude.ai/code
export const remoteNote = (l: Remote[] = []): string => l.length ? `Remote Control registered ${l.length} session${l.length > 1 ? 's' : ''} of this thread (${titles(l, 5)}), which claude rm does not end: if claude.ai/code still lists ${l.length > 1 ? 'them, archive them' : 'it, archive it'} there by hand` : ''

const LINES = 100
export const listedFile = (home: string) => `${leanDir(home)}/remote-listed.json` // { at }: the last listing; the doctor counts only threads closed after it
// `lean_doctor remote-sessions` (a job: every thread folder is read): closed threads only
export async function remoteList(h: Host, self = ''): Promise<{ headline: string; text: string; remotes: Remote[] }> {
  const home = await homeDir(h)
  const closed: Rec[] = []
  const live: string[] = [self]
  const skip = new Set<string>()
  const old = await readJson<{ sid?: string } | null>(h, `${leanDir(home)}/desk/old-desk.json`, null)
  if (old?.sid) live.push(old.sid)
  for (const e of await h.fs.list(threadsDir(home)).catch(() => [] as { name: string }[])) {
    if (!/^t\d+$/.test(e.name)) continue
    const t = await readJson<Rec | null>(h, `${threadsDir(home)}/${e.name}/thread.json`, null)
    if (t?.id !== e.name) continue
    if (t.state === 'closed') closed.push(t)
    else {
      live.push(t.sid ?? '', ...(t.sids ?? []))
      for (const r of t.remotes ?? []) skip.add(key(r.id))
    }
  }
  let failed = 0
  const read = async (sids: string[], title = ''): Promise<Remote[]> => {
    const out: Remote[] = []
    for (let i = 0; i < sids.length; i += 100) out.push(...(await remotesOf(h, home, sids.slice(i, i + 100), title, 120_000)))
    return out
  }
  for (const r of await read(live)) skip.add(key(r.id)) // (a failure here ends the job: an open session must never be listed)
  closed.sort((a, b) => Number(b.id.slice(1)) - Number(a.id.slice(1)))
  const remotes: Remote[] = []
  const rows: string[] = []
  for (const t of closed) {
    const found = await read([...(t.sids ?? []), t.sid ?? ''], `${t.id} · ${t.title ?? ''}`).catch(() => (failed++, [] as Remote[]))
    const mine = uniq([...(t.remotes ?? []), ...found]).filter(r => !skip.has(key(r.id)) && !live.includes(r.sid))
    for (const n of new Set(mine.map(r => r.title))) rows.push(`${t.id} "${n}": ${mine.filter(r => r.title === n).map(r => r.id).join(', ')}`)
    for (const r of mine) skip.add(key(r.id))
    remotes.push(...mine)
  }
  const n = new Set(rows.map(r => r.split(' ')[0])).size
  const headline = remotes.length ? `${remotes.length} remote session(s) of ${n} closed thread(s)` : 'no remote session of a closed thread found'
  return { headline, remotes, text: [
    headline + (failed ? `; the transcripts of ${failed} thread(s) could not be read` : ''),
    ...(remotes.length ? ['Registered by Remote Control; whether one was archived since is not known here. The desk and open threads are left out; nothing was changed. lean-agent cannot archive them (Claude Code has no command for it): archive by hand those claude.ai/code still lists. A row of a closed thread in the desktop app\'s own list is most likely a local terminal session, not one of these: the reported way to hide those is to untick Terminal sessions (the list\'s filter or Group and sort icon, Show).'] : []),
    ...rows.slice(0, LINES), ...(rows.length > LINES ? [`${rows.length - LINES} more line(s): the job's file has all`] : []),
  ].join('\n') }
}
