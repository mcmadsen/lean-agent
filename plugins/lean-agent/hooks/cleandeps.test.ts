import { expect, test } from 'claude-code/testing'
import { buildPlan, executePlan } from './cleanup'
import { DEP_DIRS } from './cleandeps'
import { DAY, L, NOW, world } from './cleanworld'
import type { W } from './cleanworld'

const WT = `${L}/worktrees/acme`
const JS = { 'package.json': '{}', 'package-lock.json': '{}', 'src/a.ts': 'a', 'node_modules/x/index.js': 'x' }
// a KEPT worktree: its owner thread t1 is open
const kept = (o: Partial<W> = {}): W => ({ name: 'kept', thread: 't1', ignored: ['node_modules/'], files: JS, ...o })
const go = async (wts: W[], extra: Record<string, unknown> = {}) => {
  const w = world({ wts, threads: { t1: 'open', t9: { state: 'closed', closedAt: NOW - 60 * DAY } }, ...extra })
  for (const x of wts) for (const f of Object.keys(x.files ?? {})) { // the dependency folders (and the python cache folders anywhere) are as old as the worktree
    const parts = f.split('/')
    for (let i = 0; i < parts.length - 1; i++) if (/^(node_modules|dist|build|\.next|target|\.venv|venv|\.gradle|__pycache__)$/.test(parts[i]!)) w.age(`${WT}/${x.name}/${parts.slice(0, i + 1).join('/')}`, x.ageDays ?? 30)
  }
  const plan = await buildPlan(w.h.host)
  return { w, plan, deps: plan.cands.filter(c => c.cat === 'deps'), skipped: plan.prot.filter(p => p.cat === 'deps').map(p => p.label) }
}

test('the allow-list is documented in code: names, and what must exist to recreate each', () => {
  expect(DEP_DIRS.map(d => d.name)).toEqual(['node_modules', '.next', 'dist', 'build', 'target', '.gradle', '.venv', 'venv', '__pycache__'])
  for (const d of DEP_DIRS) expect([d.name, d.needs.length > 0]).toEqual([d.name, true])
})

test('a kept worktree idle 14+ days loses node_modules only: the source, the manifest, the branch and the worktree stay; the owner thread\'s notes say to run the install', async () => {
  const { w, plan, deps } = await go([kept()])
  expect(deps.map(d => d.label)).toEqual(['~/.lean-agent/worktrees/acme/kept/node_modules'])
  expect(deps[0]!.rule).toBe('dependency / build folder of a kept worktree idle 14+ days (cleanup.depsDays 14)')
  expect(deps[0]!.undo).toBe('run the install (npm ci, yarn install or pnpm install)')
  expect(plan.prot.find(p => p.cat === 'worktrees')!.why).toContain('owner t1 open')
  w.h.du.set(`${WT}/kept/node_modules`, 900_000)
  const res = await executePlan(w.h.host, await buildPlan(w.h.host), { mode: 'auto' })
  expect(res.done.length).toBe(1)
  expect(res.counts).toEqual({ deps: 1 })
  expect(w.h.files.has(`${WT}/kept/node_modules/x/index.js`)).toBe(false)
  for (const f of ['package.json', 'package-lock.json', 'src/a.ts', '.git']) expect([f, w.h.files.has(`${WT}/kept/${f}`)]).toEqual([f, true])
  expect(w.removed).toEqual([]) // no git worktree remove
  const day = new Date(NOW).toISOString().slice(0, 10)
  const notes = w.h.files.get(`${L}/threads/t1/notes.md`)!
  expect(notes).toContain(`dependencies were removed on ${day} from the worktree ${WT}/kept (node_modules, 879 MB): run the install first (npm ci, yarn install or pnpm install)`)
  expect(notes).toContain('Source, branch and untracked files are untouched')
  expect(w.log().find(r => r.cat === 'deps')).toMatchObject({ kind: 'removed', undo: 'run the install (npm ci, yarn install or pnpm install)', note: 'noted in t1/notes.md', kb: 900_000 })
})

test('only what git lists as IGNORED and nothing tracked: an untracked non-ignored folder, a folder with a tracked file, one with a change are source and stay', async () => {
  const a = await go([kept({ ignored: [] })]) // node_modules is not ignored (untracked, not in .gitignore)
  expect(a.deps).toEqual([])
  const b = await go([kept({ tracked: ['node_modules'] })])
  expect(b.deps).toEqual([])
  expect(b.skipped).toEqual([expect.stringContaining('node_modules: holds tracked or changed files')])
  const c = await go([kept({ changed: ['node_modules'] })])
  expect(c.deps).toEqual([])
})

test('each folder only when a lockfile or manifest can recreate it', async () => {
  const none = await go([kept({ files: { 'src/a.ts': 'a', 'node_modules/x': 'x' } })])
  expect(none.deps).toEqual([])
  expect(none.skipped).toEqual([expect.stringContaining('node_modules: no lockfile or manifest here that could recreate it')])
  const make = await go([kept({ ignored: ['dist/', 'build/', '.venv/'], files: { Makefile: 'all:', 'dist/a.js': 'x', 'build/b.js': 'x', '.venv/bin/python': 'x', 'src/a.ts': 'a' } })])
  expect(make.deps.map(d => d.label.split('/').pop()).sort()).toEqual(['build', 'dist']) // a Makefile can build them, it cannot create a virtual environment
  expect(make.skipped.join('\n')).toContain('.venv: no lockfile or manifest')
  const rust = await go([kept({ ignored: ['target/'], files: { 'Cargo.toml': '[package]', 'target/debug/x': 'x' } })])
  expect(rust.deps.map(d => d.label.split('/').pop())).toEqual(['target'])
  const py = await go([kept({ ignored: ['.venv/', 'venv/', 'node_modules/'], files: { 'pyproject.toml': '[x]', '.venv/bin/python': 'x', 'venv/bin/python': 'x', 'node_modules/x': 'x' } })])
  expect(py.deps.map(d => d.label.split('/').pop()).sort()).toEqual(['.venv', 'venv'])
  const nextjs = await go([kept({ ignored: ['.next/'], files: { 'package.json': '{}', '.next/cache/x': 'x' } })])
  expect(nextjs.deps.map(d => d.label.split('/').pop())).toEqual(['.next'])
  const gradle = await go([kept({ ignored: ['.gradle/'], files: { 'build.gradle.kts': '', '.gradle/x': 'x' } })])
  expect(gradle.deps.map(d => d.label.split('/').pop())).toEqual(['.gradle'])
})

test('only the root: a nested node_modules of a monorepo package and anything not on the list stay; __pycache__ trees of one worktree are ONE entry', async () => {
  const a = await go([kept({ ignored: ['node_modules/', 'packages/a/node_modules/', 'coverage/', '.env.d/'], files: { ...JS, 'packages/a/node_modules/y': 'y', 'coverage/c': 'c' } })])
  expect(a.deps.map(d => d.label.split('kept/')[1])).toEqual(['node_modules'])
  const b = await go([kept({ ignored: ['src/__pycache__/', 'tests/__pycache__/', 'tools/x/__pycache__/'], files: { 'pyproject.toml': '[x]', 'src/__pycache__/a.pyc': '1', 'tests/__pycache__/b.pyc': '2', 'tools/x/__pycache__/c.pyc': '3' } })])
  expect(b.deps.length).toBe(1)
  expect(b.deps[0]!.label).toBe('~/.lean-agent/worktrees/acme/kept/__pycache__ (3 folders)')
  expect(b.deps[0]!.undo).toBe('nothing to do: python writes the bytecode again')
  const res = await executePlan(b.w.h.host, b.plan, { mode: 'auto' })
  expect(res.counts).toEqual({ deps: 1 })
  expect([...b.w.h.files.keys()].filter(k => k.includes('__pycache__'))).toEqual([])
  expect(b.w.h.files.has(`${WT}/kept/pyproject.toml`)).toBe(true)
})

test('idle means idle: a file modified in the last 14 days, a recent commit, a running session, an unreadable git or depsDays 0 keep the worktree\'s dependencies', async () => {
  const idle = await go([kept()])
  expect(idle.deps.length).toBe(1) // (the control: the same worktree, nothing touched)
  // a file of the source modified 3 days ago
  const t = world({ wts: [kept()], threads: { t1: 'open' } })
  t.age(`${WT}/kept/src/a.ts`, 3)
  const plan = await buildPlan(t.h.host)
  expect(plan.cands.filter(c => c.cat === 'deps')).toEqual([])
  expect(plan.prot.filter(p => p.cat === 'deps').map(p => p.label)).toEqual([expect.stringContaining('modified in the last 14 d: src/a.ts')])
  const recent = await go([kept({ ctDays: 5 })])
  expect(recent.deps).toEqual([])
  expect(recent.skipped).toEqual([expect.stringContaining('a commit or checkout 5.0 d ago (rule: 14 d)')])
  const busy = await go([kept()], { sessions: [{ cwd: `${WT}/kept/src`, pid: 3, name: 't4' }] })
  expect(busy.deps).toEqual([])
  const off = await go([kept()], { config: { cleanup: { depsDays: 0 } } })
  expect(off.deps).toEqual([])
  const days = await go([kept({ ctDays: 20 })], { config: { cleanup: { depsDays: 30 } } })
  expect(days.deps).toEqual([])
})

test('a dependency folder written lately (an install or a build an hour ago) is kept, at plan time and again right before the removal', async () => {
  const w = world({ wts: [kept()], threads: { t1: 'open' } })
  w.age(`${WT}/kept/node_modules`, 30)
  w.age(`${WT}/kept/node_modules/x/index.js`, 0.05) // an hour ago
  const plan = await buildPlan(w.h.host)
  expect(plan.cands.filter(c => c.cat === 'deps')).toEqual([])
  expect(plan.prot.filter(p => p.cat === 'deps').map(p => p.label)).toEqual([expect.stringContaining('node_modules: something in it was modified in the last 14 d')])
  // quiet at plan time, written meanwhile: the execution asks again
  const q = await go([kept()])
  expect(q.deps.length).toBe(1)
  q.w.age(`${WT}/kept/node_modules/x/index.js`, 0.05)
  const res = await executePlan(q.w.h.host, q.plan, { mode: 'auto' })
  expect(res.done).toEqual([])
  expect(res.failed[0]!.why).toBe('modified in the last 24 h (or the check did not answer)')
  expect(q.w.h.files.has(`${WT}/kept/node_modules/x/index.js`)).toBe(true)
})

test('a link, or another device, or a folder outside the worktree is not removed', async () => {
  const link = await go([kept()])
  link.w.h.links.set(`${WT}/kept/node_modules`, '/elsewhere/nm')
  const p1 = await buildPlan(link.w.h.host)
  expect(p1.cands.filter(c => c.cat === 'deps')).toEqual([])
  expect(p1.prot.filter(p => p.cat === 'deps').map(p => p.label)).toEqual([expect.stringContaining('node_modules: it is a symbolic link')])
  const dev = await go([kept()])
  dev.w.h.devices.set(`${WT}/kept/node_modules`, 4)
  expect((await buildPlan(dev.w.h.host)).cands.filter(c => c.cat === 'deps')).toEqual([])
  // a registered worktree that lies OUTSIDE ~/.lean-agent is not looked at at all
  const out = await go([kept({ path: '/w/outside' })])
  expect(out.deps).toEqual([])
})

test('a SAFE worktree is removed whole (its dependencies go with it); with worktreeDays 0 it counts as kept and only its dependencies go', async () => {
  const whole = await go([kept({ thread: 't9' })])
  expect(whole.plan.cands.map(c => c.cat)).toEqual(['worktrees'])
  expect(whole.deps).toEqual([])
  const never = await go([kept({ thread: 't9' })], { config: { cleanup: { worktreeDays: 0 } } })
  expect(never.plan.cands.map(c => c.cat)).toEqual(['deps'])
  const res = await executePlan(never.w.h.host, never.plan, { mode: 'auto' })
  expect(res.counts).toEqual({ deps: 1 })
  expect(never.w.removed).toEqual([])
  expect(never.w.h.files.has(`${WT}/kept/src/a.ts`)).toBe(true)
  // an owner that is closed has a folder with no notes of ours: the note goes to the log only when there is no thread folder
  expect(never.w.h.files.get(`${L}/threads/t9/notes.md`)).toContain('dependencies were removed on')
})

test('a worktree with no owner thread: the cleanup log carries the note', async () => {
  const w = world({ wts: [{ name: 'free', ignored: ['node_modules/'], files: JS, merged: false }] })
  w.age(`${WT}/free/node_modules`, 30)
  const plan = await buildPlan(w.h.host)
  expect(plan.cands.filter(c => c.cat === 'deps')).toEqual([]) // (no registry entry: not a candidate at all)
  const w2 = world({ wts: [{ name: 'free', thread: 't5', dirty: 1, ignored: ['node_modules/'], files: JS }] }) // dirty: kept; its owner t5 has no folder at all
  w2.age(`${WT}/free/node_modules`, 30)
  const plan2 = await buildPlan(w2.h.host)
  const res = await executePlan(w2.h.host, plan2, { mode: 'auto' })
  expect(res.done.map(d => d.extra)).toEqual(['the owner thread folder is gone: the note is in logs/cleanup.jsonl only'])
  expect(w2.log().find(r => r.cat === 'deps')!.note).toContain('the note is in logs/cleanup.jsonl only')
})
