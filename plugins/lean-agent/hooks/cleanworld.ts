// @ts-nocheck
// A fake world for the cleanup specs (cleanup.test.ts, cleandeps.test.ts): ~/.lean-agent under /h, project acme at /r/acme (origin on GitHub), linked
// worktrees under /h/.lean-agent/worktrees/acme, a scripted git, `claude agents`, threads, a registry. Not used by the mod itself.
// Every worktree answers like a clean, merged one whose last commit is 30 days old unless its entry says otherwise.
import { fakeHost } from './fake'
import { clearHeavyCache } from './heavy'
import { resetGuard } from './cleanuprules'

export const DAY = 86_400_000
export const NOW = 400 * DAY
export const L = '/h/.lean-agent'
export const SHA = '1234567890abcdef1234567890abcdef12345678'
export const REG = `${L}/worktrees.json`

export type W = {
  name: string // the folder: <L>/worktrees/acme/<name>
  branch?: string
  thread?: string // owner thread (registry); its state comes from `threads`
  dirty?: number
  merged?: boolean // default true
  unpushed?: number
  ctDays?: number // days since the last commit (default 30)
  ignored?: string[] // what `git ls-files --others --ignored --directory` lists ("node_modules/", "src/__pycache__/")
  tracked?: string[] // names `git ls-files -- <name>` finds something under
  changed?: string[] // names `git status -- <name>` shows something under
  files?: Record<string, string> // files of the worktree (relative path -> text); .git is always there
  refuse?: boolean // `git worktree remove` refuses
  path?: string // another path than the default
  ageDays?: number // mtime of the folder and its files (default 30)
}
export type O = {
  wts?: W[]
  threads?: Record<string, string | { state: string; closedAt?: number; text?: string }>
  sessions?: unknown[] | 'fail'
  config?: Record<string, unknown>
}
export const wtPath = (w: W) => w.path ?? `${L}/worktrees/acme/${w.name}`

export function world(o: O = {}) {
  clearHeavyCache()
  resetGuard()
  const h = fakeHost(null)
  h.clock.t = NOW
  const wts = o.wts ?? []
  const by = new Map(wts.map(w => [wtPath(w), w]))
  const removed: string[][] = []
  const gitCalls: string[][] = []
  const gone = new Set<string>()
  const moved = new Map<string, string>() // `git worktree move` (worktreeremove.ts): original path -> new place
  const origOf = (p: string): string => [...moved].find(([, to]) => to === p)?.[0] ?? p
  const hooks: { onRemove?: (path: string) => void } = {} // a spec sets what happens when git removes a worktree
  const no = { exitCode: 128, stdout: '', stderr: 'fatal: no' }
  const ct = (w: W) => Math.floor((NOW - (w.ctDays ?? 30) * DAY) / 1000)
  h.git.handler = a => {
    const dir = a[1]
    const s = a.slice(2).join(' ')
    gitCalls.push(a)
    if (s === 'rev-parse --show-toplevel') return { exitCode: 0, stdout: dir + '\n' }
    if (dir === '/r/acme') {
      if (s === 'worktree list --porcelain') return { exitCode: 0, stdout: `worktree /r/acme\nHEAD ${SHA}\nbranch refs/heads/main\n\n` + wts.filter(w => !gone.has(wtPath(w))).map(w => `worktree ${moved.get(wtPath(w)) ?? wtPath(w)}\nHEAD ${SHA}\nbranch refs/heads/${w.branch ?? w.name}\n`).join('\n') + '\n' }
      if (a[2] === 'worktree' && a[3] === 'move') {
        moved.set(a[4]!, a[5]!)
        for (const k of [...h.files.keys()]) if (k.startsWith(a[4]! + '/')) { h.files.set(a[5]! + k.slice(a[4]!.length), h.files.get(k)!); h.files.delete(k) }
        return { exitCode: 0, stdout: '' }
      }
      if (a[2] === 'worktree' && a[3] === 'remove') {
        const p = origOf(a[a.length - 1]!)
        removed.push([...a.slice(2, -1), p])
        if (by.get(p)?.refuse) return { exitCode: 1, stdout: '', stderr: 'error: contains modified or untracked files, use --force to delete it' }
        hooks.onRemove?.(p)
        gone.add(p)
        for (const k of [...h.files.keys()]) if (k.startsWith(p + '/') || k.startsWith(a[a.length - 1]! + '/')) h.files.delete(k)
        return { exitCode: 0, stdout: '' }
      }
      if (s === 'symbolic-ref --quiet --short refs/remotes/origin/HEAD') return { exitCode: 0, stdout: 'origin/main\n' }
      if (s.startsWith('rev-parse --verify --quiet')) return { exitCode: 0, stdout: SHA + '\n' }
      if (s === 'remote get-url origin') return { exitCode: 0, stdout: 'https://github.com/acme/app.git\n' }
      return no
    }
    const w = by.get(origOf(dir))
    if (!w) return no
    if (s === 'status --porcelain --untracked-files=all') return { exitCode: 0, stdout: Array.from({ length: w.dirty ?? 0 }, (_, i) => ` M f${i}.ts`).join('\n') }
    if (s.startsWith('status --porcelain --untracked-files=all -- ')) return { exitCode: 0, stdout: (w.changed ?? []).includes(a[a.length - 1]) ? '?? x\n' : '' }
    if (s.startsWith('ls-files -- ')) return { exitCode: 0, stdout: (w.tracked ?? []).includes(a[a.length - 1]) ? a[a.length - 1] + '/x.js\n' : '' }
    if (s === 'merge-base --is-ancestor HEAD origin/main') return { exitCode: w.merged === false ? 1 : 0, stdout: '' }
    if (s.startsWith('merge-base --is-ancestor origin/')) return { exitCode: 1, stdout: '' }
    if (s === 'rev-list --count HEAD --not --remotes origin/main') return { exitCode: 0, stdout: String(w.unpushed ?? 0) + '\n' }
    if (s.startsWith('ls-files --others --ignored')) return { exitCode: 0, stdout: (w.ignored ?? []).join('\n') }
    if (s.startsWith('for-each-ref')) return { exitCode: 0, stdout: `origin/${w.branch ?? w.name}|\n` }
    if (s === 'log -1 --format=%ct') return { exitCode: 0, stdout: ct(w) + '\n' }
    if (s.startsWith('reflog -1')) return { exitCode: 0, stdout: `HEAD@{${ct(w)}}\n` }
    return no
  }
  h.claude.handler = a => (a[0] === 'agents' ? (o.sessions === 'fail' ? { exitCode: 1, stdout: '' } : { exitCode: 0, stdout: JSON.stringify(o.sessions ?? []) }) : { exitCode: 0, stdout: '' })
  const age = (path: string, days: number) => void h.mtimes.set(path, NOW - days * DAY)
  // a file (with its mtime)
  const put = (path: string, days: number, text = 'x') => {
    h.files.set(path, text)
    age(path, days)
  }
  h.files.set(`${L}/projects.json`, JSON.stringify({ acme: { path: '/r/acme' } }))
  h.files.set('/r/acme/.git', 'x')
  const reg: Record<string, unknown> = {}
  for (const w of wts) {
    const p = wtPath(w)
    put(`${p}/.git`, w.ageDays ?? 30, 'gitdir: x')
    for (const [f, t] of Object.entries(w.files ?? {})) put(`${p}/${f}`, w.ageDays ?? 30, t)
    age(p, w.ageDays ?? 30)
    if (w.thread) reg[`acme/${w.branch ?? w.name}`] = { path: p, repo: '/r/acme', branch: w.branch ?? w.name, thread: w.thread }
  }
  if (Object.keys(reg).length) h.files.set(REG, JSON.stringify(reg))
  for (const [id, v] of Object.entries(o.threads ?? {})) {
    const t = typeof v === 'string' ? { state: v } : v
    h.files.set(`${L}/threads/${id}/thread.json`, JSON.stringify({ id, title: 'x', project: 'acme', state: t.state, sid: '', created: 1, lastWake: 0, delivered: 0, ...(t.closedAt !== undefined ? { closedAt: t.closedAt } : {}) }))
    if (t.text) h.files.set(`${L}/threads/${id}/notes.md`, t.text)
  }
  if (o.config) h.files.set(`${L}/config.json`, JSON.stringify(o.config))
  const log = () => (h.files.get(`${L}/logs/cleanup.jsonl`) ?? '').split('\n').filter(Boolean).map(l => JSON.parse(l))
  const state = () => JSON.parse(h.files.get(`${L}/cleanup.json`) ?? 'null')
  const regNow = () => JSON.parse(h.files.get(REG) ?? '{}')
  const removedCalls = () => h.calls.filter(c => (c.argv[0] === 'rm' && !/\.tmp-/.test(c.argv.join(' '))) || (c.argv[0] === 'find' && c.argv.includes('-delete')) || (c.argv[0] === 'git' && c.argv.includes('remove')) || c.argv[0] === 'gzip')
  return { h, hooks, age, put, removed, gitCalls, gone, log, state, regNow, removedCalls }
}
