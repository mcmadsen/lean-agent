// The automatic cleanup of ~/.lean-agent (docs/cleanup.md): deterministic, no model call, bounded, one pass a day. Three layers:
//   buildPlan()     READ-ONLY. Walks the folders in cleanuprules.ts FOLDERS and the worktrees (the prune analysis of worktreeprune.ts), applies the retention
//                   rules, and lists per category what would go (size, rule, undo) and what is protected and why. `lean_doctor cleanup` prints it.
//   executePlan()   removes what the plan lists, within the limits of ONE pass: PASS_MS of work, MAX_WORKTREES worktrees, MAX_FOLDERS other folders, MAX_FILES
//                   files. Before EVERY deletion it asks again: kill switch (cleanup.auto false), the path guard (inside ~/.lean-agent, no link, same device),
//                   nothing modified in the last 24 h, no open / parked thread names it, no running session's cwd in it. Each deletion is one row of
//                   logs/cleanup.jsonl (what, size, rule, undo, ts) BEFORE the next one starts; a log that cannot be written stops the pass.
//   cleanupTick()   the desk's timer: at most one pass per 24 h (cleanup.json), and the FIRST pass only lists (a notice) and deletes nothing.
// Worktrees go only through `git worktree remove` (never --force: a refusal = KEEP), orphan folders only through worktreespace.removeOrphan; a branch is never deleted.
import { analyseWorktrees, fmtKb } from './worktreeprune'
import { gb, removeOrphan, scanFolder } from './worktreespace'
import type { Orphan } from './worktreespace'
import { recentPrompts, seenSince, PLAIN_HINT } from './humanprompts'
import { dropEntriesAt } from './worktreereg'
import { DU_MS, clearHeavyCache } from './heavy'
import { planDeps, noteDepsRemoved } from './cleandeps'
import { DAY, MAX_FILES, MAX_FOLDERS, MAX_WORKTREES, NAME_OK, PASS_MS, PLAN_MS, asksCleanup, cleanupConfig, cleanupOff, cwdIn, guard, liveCorpus, quietDays, refers, resetGuard, runningSessions, touched } from './cleanuprules'
import type { Cand, Cat, CleanCfg, Corpus, Prot, Sess } from './cleanuprules'
import { LEDGER_RE } from './ledger'
import { appendJsonl, atomicWrite, homeDir, leanDir, readJson, realPath, threadsDir } from './state'
import type { Host } from './state'

export const STATE_FILE = (home: string) => `${leanDir(home)}/cleanup.json`
export const LOG_FILE = (home: string) => `${leanDir(home)}/logs/cleanup.jsonl`
export const TRY_AGAIN_MS = 3_600_000 // a pass that could not start (running sessions unknown ...) is tried again after an hour
const WORKTREE_MS = 40_000 // `find` over a whole worktree before it is removed
const REMOVE_MS = 120_000 // one removal that has started is finished (the 60 s limit decides what STARTS)
const MB = 1024 * 1024
const mdhm = (ts: number) => new Date(ts).toISOString().slice(0, 16).replace('T', ' ')

export type Plan = { cands: Cand[]; prot: Prot[]; recent: Partial<Record<Cat, number>>; cut: string[]; blocked?: string; cfg: CleanCfg; at: number; listed?: ReadonlySet<string>; registered?: ReadonlySet<string> }
type Ctx = { h: Host; home: string; lean: string; leanReal: string; cfg: CleanCfg; now: number; corpus: Corpus; sessions: Sess[] | null; deadline: number; plan: Plan; self?: string }
const late = (c: { deadline: number }) => Date.now() > c.deadline
const skip = (c: Ctx, cat: Cat, label: string, why: string) => void c.plan.prot.push({ cat, label, why })
const recent = (c: Ctx, cat: Cat) => void (c.plan.recent[cat] = (c.plan.recent[cat] ?? 0) + 1)
const short = (c: Ctx, p: string) => (p.startsWith(`${c.lean}/`) ? `~/.lean-agent/${p.slice(c.lean.length + 1)}` : p)

async function sizeKb(h: Host, path: string): Promise<number | undefined> {
  const r = await h.process.run(['du', '-sk', path], { timeoutMs: DU_MS * 2 }).catch(() => null)
  const n = r && r.exitCode === 0 ? Number(/^\s*(\d+)/.exec(r.stdout ?? '')?.[1]) : NaN
  return Number.isFinite(n) ? n : undefined
}

// ---- the plan -------------------------------------------------------------------------------------------------------------------------------
export async function buildPlan(h: Host, o: { self?: string; deadlineMs?: number; forge?: boolean } = {}): Promise<Plan> {
  resetGuard()
  const home = await homeDir(h)
  const cfg = await cleanupConfig(h, home)
  const now = await h.clock.now()
  const plan: Plan = { cands: [], prot: [], recent: {}, cut: [], cfg, at: now }
  const lean = leanDir(home)
  const c: Ctx = { h, home, lean, leanReal: await realPath(h, lean), cfg, now, corpus: await liveCorpus(h, home), sessions: await runningSessions(h), deadline: o.deadlineMs ?? Date.now() + PASS_MS, plan, self: o.self }
  if (!c.sessions) plan.blocked = 'the running sessions are unknown (claude agents did not answer): nothing is removed, because nothing can say which folder a session is in'
  else if (c.corpus.incomplete) plan.blocked = `what the open threads name cannot be read completely (${c.corpus.incomplete}): nothing is removed, because a path an open thread names could be missed`
  const steps: [string, () => Promise<void>][] = [
    ['worktrees', () => planWorktrees(c, o.forge !== false)],
    ['logs', () => planLogs(c)],
    ['scratch', () => planScratch(c)],
    ['threads', () => planThreadTemp(c)],
    ['runs', () => planAge(c, 'runs', 'runs', cfg.runsDays, 'a saved test or build log', 'gone')],
    ['output', () => planAge(c, 'output', 'output', cfg.outputDays, 'a saved full tool output', 'gone')],
    ['work', () => planAge(c, 'work', 'work', cfg.workDays, 'an old 0.45 run folder (nothing writes work/ now)', 'gone')],
    ['bench', () => planAge(c, 'bench', 'bench', cfg.benchDays, 'an old benchmark folder (nothing writes bench/ now)', 'gone')],
    ['tools', () => planAge(c, 'tools', 'tools', cfg.toolsDays, 'an old helper folder (nothing writes tools/ now)', 'gone (install it again if you need it)')],
    ['maps', () => planAge(c, 'maps', 'maps', cfg.mapsDays, 'a regenerable map cache entry (nothing writes maps/ now)', 'regenerated on demand')],
    ['backup', () => planAge(c, 'backup', '', cfg.backupDays, 'the backup of an earlier manual cleanup', 'gone', /^cleanup-backup-/)],
    ['ledger', () => planLedger(c)],
  ]
  for (const [name, f] of steps) {
    if (late(c)) { plan.cut.push(`stopped planning before ${name}: ${PASS_MS / 1000} s are used (the rest is looked at next time)`); break }
    await f().catch(e => void plan.cut.push(`${name}: not looked at (${String((e as Error)?.message ?? e).slice(0, 80)})`))
  }
  return plan
}

// ---- worktrees, orphan folders, dependency folders ----
async function planWorktrees(c: Ctx, forge: boolean): Promise<void> {
  const { cfg, h, home } = c
  if (cfg.worktreeDays <= 0 && cfg.depsDays <= 0) return
  const a = await analyseWorktrees(h, { fresh: true, forge, minDays: quietDays(cfg.worktreeDays > 0 ? cfg.worktreeDays : cfg.depsDays), deadlineMs: c.deadline, cap: 60, self: c.self })
  c.plan.listed = a.listed
  c.plan.registered = a.registered
  if (a.more || a.orphanMore) c.plan.cut.push(`${a.more + a.orphanMore} worktrees / orphan folders were not analysed this time (the 60 s or the per-call cap): the next pass continues`)
  const wtRule = (why: string) => `safe to prune (${why}), idle ${quietDays(cfg.worktreeDays)}+ days (cleanup.worktreeDays ${cfg.worktreeDays})`
  const safe = [...a.safe].sort((x, y) => (y.kb ?? 0) - (x.kb ?? 0))
  const depRows: typeof a.rows = []
  for (const r of a.rows) {
    if (r.verdict === 'safe' && cfg.worktreeDays > 0) continue // (below)
    if (r.verdict === 'review') { skip(c, 'worktrees', short(c, r.path), `REVIEW: ${r.why}`); continue }
    skip(c, 'worktrees', `${short(c, r.path)} (${r.branch || 'detached'})`, `${r.verdict === 'safe' ? 'cleanup.worktreeDays is 0' : r.why}`)
    if (cfg.depsDays > 0 && !/running session|this session|project's own folder/.test(r.why)) depRows.push(r)
  }
  for (const r of safe) {
    if (cfg.worktreeDays <= 0 || late(c)) break
    const label = `${short(c, r.path)} (${r.branch || 'detached'})`
    const g = await guard(h, home, r.path)
    if (!g.ok) { skip(c, 'worktrees', label, g.why); continue }
    if (!g.real.startsWith(`${c.leanReal}/worktrees/`)) { skip(c, 'worktrees', label, 'not under ~/.lean-agent/worktrees'); continue }
    if (refers(c.corpus, home, r.path)) { skip(c, 'worktrees', label, 'an open or parked thread names it'); continue }
    if (c.sessions && cwdIn(c.sessions, r.path, g.real)) { skip(c, 'worktrees', label, 'the cwd of a running session'); continue }
    c.plan.cands.push({ cat: 'worktrees', kind: 'worktree', path: r.path, label, rule: wtRule(r.why), undo: `the branch ${r.branch || '(detached)'} is kept: git worktree add <path> <branch>`, ...(r.kb !== undefined ? { kb: r.kb } : {}), extra: { repo: r.repo, branch: r.branch, keys: r.keys } })
  }
  for (const x of a.orphans) {
    const label = `${short(c, x.path)} (orphan folder)`
    if (cfg.worktreeDays <= 0) { skip(c, 'orphans', label, 'cleanup.worktreeDays is 0'); continue }
    if (x.verdict !== 'safe-orphan') { skip(c, 'orphans', label, x.why); continue }
    const g = await guard(h, home, x.path)
    if (!g.ok) { skip(c, 'orphans', label, g.why); continue }
    if (refers(c.corpus, home, x.path)) { skip(c, 'orphans', label, 'an open or parked thread names it'); continue }
    if (c.sessions && cwdIn(c.sessions, x.path, g.real)) { skip(c, 'orphans', label, 'the cwd of a running session'); continue }
    c.plan.cands.push({ cat: 'orphans', kind: 'orphan', path: x.path, label, rule: `orphan folder (${x.why}), idle ${quietDays(cfg.worktreeDays)}+ days (cleanup.worktreeDays ${cfg.worktreeDays})`, undo: 'gone', ...(x.kb !== undefined ? { kb: x.kb } : {}), extra: { orphan: x } })
  }
  // the kept ones: only their dependency folders
  if (cfg.depsDays > 0) {
    const rule = `dependency / build folder of a kept worktree idle ${quietDays(cfg.depsDays)}+ days (cleanup.depsDays ${cfg.depsDays})`
    for (const r of depRows.slice(0, 40)) {
      if (late(c)) { c.plan.cut.push('dependency folders: stopped at the time limit (the rest next time)'); break }
      if (c.sessions && cwdIn(c.sessions, r.path)) continue
      const d = await planDeps(h, home, r, cfg.depsDays, rule)
      c.plan.cands.push(...d.cands)
      for (const s of d.skipped) skip(c, 'deps', s.slice(0, 160), 'kept')
    }
  }
}

// ---- generic: an entry of a folder (or of ~/.lean-agent itself) untouched for N days ----
async function planAge(c: Ctx, cat: Cat, dir: string, days: number, what: string, undo: string, match?: RegExp): Promise<void> {
  if (days <= 0) return
  const base = dir ? `${c.lean}/${dir}` : c.lean
  const list: any[] = (await c.h.fs.list(base).catch(() => [])).filter((e: any) => (match ? match.test(e.name) : true))
  const d = quietDays(days)
  for (const en of list.slice(0, 2000)) {
    if (late(c)) { c.plan.cut.push(`${cat}: stopped at the time limit`); return }
    const path = `${base}/${en.name}`
    const label = short(c, path)
    const isDir = en.kind === 'dir'
    const own = Number(en.mtimeMs) || 0
    if (!NAME_OK(en.name)) { skip(c, cat, label, 'an odd name: not touched'); continue }
    if (en.isLink) { skip(c, cat, label, 'a symbolic link'); continue }
    if (!own) { skip(c, cat, label, 'no modification time'); continue }
    if (c.now - own < d * DAY) { recent(c, cat); continue }
    const cand = await entryCand(c, cat, path, label, isDir, days, `${what} untouched for ${d}+ days (cleanup.${KEY[cat]} ${days})`, undo, own, Number(en.size))
    if (cand) c.plan.cands.push(cand)
  }
}
const KEY: Partial<Record<Cat, string>> = { runs: 'runsDays', output: 'outputDays', work: 'workDays', bench: 'benchDays', tools: 'toolsDays', maps: 'mapsDays', backup: 'backupDays', scratch: 'scratchDays', logs: 'logDays', threads: 'threadsClosedDays', ledger: 'ledgerArchiveDays' }

// the common checks of one entry; the candidate, or null (and the reason is in the plan's protected list)
async function entryCand(c: Ctx, cat: Cat, path: string, label: string, isDir: boolean, quiet: number, rule: string, undo: string, mtimeMs: number, size?: number): Promise<Cand | null> {
  const g = await guard(c.h, c.home, path)
  if (!g.ok) { skip(c, cat, label, g.why); return null }
  if (refers(c.corpus, c.home, path)) { skip(c, cat, label, 'an open or parked thread names it'); return null }
  if (c.sessions && cwdIn(c.sessions, path, g.real)) { skip(c, cat, label, 'the cwd of a running session'); return null }
  if (await touched(c.h, path, isDir, quiet)) { skip(c, cat, label, `something in it was modified in the last ${quietDays(quiet)} days (or the check did not answer)`); return null }
  const kb = isDir ? await sizeKb(c.h, path) : Number.isFinite(size) ? Math.ceil((size as number) / 1024) : undefined
  return { cat, kind: isDir ? 'dir' : 'file', path, label, rule, undo, ...(kb !== undefined ? { kb } : {}), extra: { mtimeMs } }
}

// ---- logs/: old files, and a big idle file cut to its newest half ----
async function planLogs(c: Ctx): Promise<void> {
  const { cfg } = c
  if (cfg.logDays <= 0 && cfg.logMaxMB <= 0) return
  const base = `${c.lean}/logs`
  const d = quietDays(cfg.logDays)
  for (const en of ((await c.h.fs.list(base).catch(() => [])) as any[]).slice(0, 2000)) {
    if (late(c)) { c.plan.cut.push('logs: stopped at the time limit'); return }
    const path = `${base}/${en.name}`
    const label = short(c, path)
    const isDir = en.kind === 'dir'
    const own = Number(en.mtimeMs) || 0
    if (!NAME_OK(en.name)) { skip(c, 'logs', label, 'an odd name: not touched'); continue }
    if (en.isLink) { skip(c, 'logs', label, 'a symbolic link'); continue }
    if (!own) { skip(c, 'logs', label, 'no modification time'); continue }
    let bytes = Number(en.size) || 0
    if (!isDir && !bytes && cfg.logMaxMB > 0 && c.now - own >= DAY) bytes = Number(((await c.h.fs.stat(path).catch(() => null)) as { size?: number } | null)?.size) || 0 // (a listing without sizes)
    const audit = en.name === 'cleanup.jsonl' // the audit trail of the deletions: never removed by age, only cut when it is huge
    if (cfg.logDays > 0 && !audit && c.now - own >= d * DAY) {
      const cand = await entryCand(c, 'logs', path, label, isDir, cfg.logDays, `a log ${isDir ? 'folder' : 'file'} untouched for ${d}+ days (cleanup.logDays ${cfg.logDays})`, 'gone', own, bytes)
      if (cand) c.plan.cands.push(cand)
    } else if (!isDir && !audit && cfg.logMaxMB > 0 && bytes > cfg.logMaxMB * MB) { // (the audit trail is never cut: the pass writes to it, and it is one short row per deletion)
      if (c.now - own < DAY) { skip(c, 'logs', label, `${gb(bytes / 1024)} is over the ${cfg.logMaxMB} MB cap but it was written in the last 24 h: cut when it has been quiet for a day`); continue }
      const g = await guard(c.h, c.home, path)
      if (!g.ok) { skip(c, 'logs', label, g.why); continue }
      c.plan.cands.push({ cat: 'logs', kind: 'rotate', path, label, rule: `a log file over ${cfg.logMaxMB} MB (${gb(bytes / 1024)}) cut to its newest half (cleanup.logMaxMB)`, undo: 'gone (the oldest half)', kb: Math.ceil(bytes / 2 / 1024), extra: { bytes, mtimeMs: own } })
    } else recent(c, 'logs')
  }
}

// ---- scratch of CLOSED threads, and ~/.lean-agent/scratch (the review scratch repositories) ----
async function planScratch(c: Ctx): Promise<void> {
  const { cfg, h, home } = c
  if (cfg.scratchDays <= 0) return
  const live = c.corpus.live.size + c.corpus.unknown.size
  if (live) skip(c, 'scratch', `${live} open, parked or unreadable thread${live === 1 ? '' : 's'}`, 'their scratch is never touched')
  for (const [id, closedAt] of c.corpus.closed) {
    if (late(c)) { c.plan.cut.push('scratch: stopped at the time limit'); return }
    const path = `${threadsDir(home)}/${id}/scratch`
    if (!(await h.fs.exists(path).catch(() => false))) continue
    const label = short(c, path)
    if (!(closedAt > 0)) { skip(c, 'scratch', label, 'the thread closed at an unknown time'); continue }
    if (c.now - closedAt < quietDays(cfg.scratchDays) * DAY) { recent(c, 'scratch'); continue }
    const cand = await entryCand(c, 'scratch', path, label, true, 1, `scratch of ${id}, closed ${Math.floor((c.now - closedAt) / DAY)} days ago (cleanup.scratchDays ${cfg.scratchDays})`, 'gone', closedAt)
    if (cand) c.plan.cands.push(cand)
  }
  await planAge(c, 'scratch', 'scratch', cfg.scratchDays, 'a review scratch repository (reviewext.ts)', 'the next external review fetches it again')
}

// ---- the temporary files of a thread that closed long ago ----
const TEMP = /(?:\.tmp-\d+-[a-z0-9]+|\.lock|^tmp|^temp)$/
async function planThreadTemp(c: Ctx): Promise<void> {
  const { cfg, h, home } = c
  if (cfg.threadsClosedDays <= 0) return
  for (const [id, closedAt] of c.corpus.closed) {
    if (late(c)) { c.plan.cut.push('threads: stopped at the time limit'); return }
    if (!(closedAt > 0) || c.now - closedAt < quietDays(cfg.threadsClosedDays) * DAY) continue
    for (const en of ((await h.fs.list(`${threadsDir(home)}/${id}`).catch(() => [])) as any[]).filter(e => TEMP.test(e.name) && e.name !== 'thread.json').slice(0, 50)) {
      if (en.isLink) continue
      const path = `${threadsDir(home)}/${id}/${en.name}`
      const cand = await entryCand(c, 'threads', path, short(c, path), en.kind === 'dir', 1, `a temporary file of ${id}, closed ${Math.floor((c.now - closedAt) / DAY)} days ago (cleanup.threadsClosedDays ${cfg.threadsClosedDays})`, 'gone', Number(en.mtimeMs) || closedAt, Number(en.size))
      if (cand) c.plan.cands.push(cand)
    }
  }
}

// ---- the ledger files: compressed, never deleted ----
async function planLedger(c: Ctx): Promise<void> {
  const { cfg, h } = c
  if (cfg.ledgerArchiveDays <= 0) return
  const ro = await readJson<any>(h, `${c.lean}/rollup.json`, null)
  const folded: Record<string, number> = ro && ro.v === 2 && ro.files && typeof ro.files === 'object' ? ro.files : {}
  const d = quietDays(cfg.ledgerArchiveDays)
  for (const en of ((await h.fs.list(c.lean).catch(() => [])) as any[]).filter(e => e.kind !== 'dir' && LEDGER_RE.test(e.name) && e.name !== 'ledger.jsonl')) {
    const path = `${c.lean}/${en.name}`
    const label = short(c, path)
    const st: any = await h.fs.stat(path).catch(() => null)
    const own = Number(st?.mtimeMs) || 0
    const bytes = Number(st?.size) || 0
    if (!own) { skip(c, 'ledger', label, 'no modification time'); continue }
    if (c.now - own < d * DAY) { recent(c, 'ledger'); continue }
    if (await h.fs.exists(`${path}.gz`).catch(() => false)) { skip(c, 'ledger', label, `${en.name}.gz exists already`); continue }
    if (!(Number(folded[en.name]) >= bytes) || !bytes) { skip(c, 'ledger', label, 'rollup.json has not counted all of it yet (the cost history is never put at risk)'); continue }
    const g = await guard(h, c.home, path)
    if (!g.ok) { skip(c, 'ledger', label, g.why); continue }
    if (await touched(h, path, false, cfg.ledgerArchiveDays)) { skip(c, 'ledger', label, 'modified lately'); continue }
    c.plan.cands.push({ cat: 'ledger', kind: 'gzip', path, label, rule: `an old ledger file untouched for ${d}+ days and fully counted in rollup.json (cleanup.ledgerArchiveDays ${cfg.ledgerArchiveDays}): compressed, never deleted`, undo: `gzip -d ${en.name}.gz`, kb: Math.ceil(bytes / 1024), extra: { bytes, mtimeMs: own } })
  }
}

// ---- the execution --------------------------------------------------------------------------------------------------------------------------
export type Done = { c: Cand; kb: number; extra?: string }
export type Result = { done: Done[]; failed: { c: Cand; why: string }[]; freedKb: number; counts: Partial<Record<Cat, number>>; stopped?: string; deferred: number }

async function logRow(h: Host, home: string, row: Record<string, unknown>): Promise<boolean> {
  try { await appendJsonl(h, LOG_FILE(home), { ts: await h.clock.now(), ...row }); return true } catch { return false }
}
const rmTree = async (h: Host, real: string) => (await h.process.run(['find', real, '-xdev', '-delete'], { timeoutMs: REMOVE_MS }).catch(() => ({ exitCode: 1, stdout: '', stderr: 'find did not finish' })))

export async function executePlan(h: Host, plan: Plan, o: { mode: 'auto' | 'now'; self?: string; deadlineMs?: number }): Promise<Result> {
  const res: Result = { done: [], failed: [], freedKb: 0, counts: {}, deferred: 0 }
  const home = await homeDir(h)
  const deadline = o.deadlineMs ?? Date.now() + PASS_MS
  const manual = o.mode === 'now' // the user's own typed order: the kill switch of the AUTOMATIC pass does not stop it
  if (plan.blocked) { res.stopped = plan.blocked; return res }
  const ss = await runningSessions(h) // asked again: the plan may be a minute old
  if (!ss) { res.stopped = 'the running sessions are unknown'; return res }
  const corpus = await liveCorpus(h, home)
  if (corpus.incomplete) { res.stopped = `what the open threads name cannot be read completely (${corpus.incomplete})`; return res }
  if (!(await logRow(h, home, { kind: 'pass', mode: o.mode, planned: plan.cands.length }))) { res.stopped = 'logs/cleanup.jsonl cannot be written: nothing was removed'; return res }
  let worktrees = 0
  let folders = 0
  let files = 0
  const depsOf = new Set<string>()
  const lean = leanDir(home)
  for (const c of plan.cands) {
    if (!manual && (await cleanupOff(h))) { res.stopped = 'cleanup.auto is false now'; break }
    if (Date.now() > deadline) { res.stopped = `stopped after ${Math.round(PASS_MS / 1000)} s of work: the rest follows next time`; break }
    const isWt = c.kind === 'worktree'
    const isFile = c.kind === 'file' || c.kind === 'rotate' || c.kind === 'gzip'
    if ((isWt && worktrees >= MAX_WORKTREES) || (isFile && files >= MAX_FILES) || (!isWt && !isFile && folders >= MAX_FOLDERS)) { res.deferred++; continue }
    const fail = (why: string) => void res.failed.push({ c, why })
    const paths = c.kind === 'deps' ? (((c.extra as any)?.paths as string[] | undefined) ?? [c.path]) : [c.path]
    // the guard, again, for every path of the candidate
    const reals: string[] = []
    let bad = ''
    for (const p of paths) {
      const g = await guard(h, home, p)
      if (!g.ok) { bad = g.why; break }
      reals.push(g.real)
    }
    if (bad) { fail(bad); continue }
    if (cwdIn(ss, ...reals, ...(c.kind === 'deps' ? [String((c.extra as any)?.worktree ?? '')] : []).filter(Boolean))) { fail('the cwd of a running session'); continue }
    if (c.kind !== 'deps' && refers(corpus, home, c.path)) { fail('an open or parked thread names it'); continue }
    // nothing modified in the last 24 h, asked again right before the removal (every path of a dependency candidate too: a build that ran an hour ago keeps its output)
    let lately = false
    for (const r of reals) if (!lately) lately = await touched(h, r, !isFile, 1, isWt || c.kind === 'orphan' ? WORKTREE_MS : undefined)
    if (lately) { fail('modified in the last 24 h (or the check did not answer)'); continue }
    let ok = false
    let why = ''
    let extra: string | undefined
    let saved: number | undefined
    if (c.kind === 'worktree') {
      const repo = String((c.extra as any)?.repo ?? '')
      const x = await h.process.run(['git', '-C', repo, 'worktree', 'remove', c.path], { timeoutMs: REMOVE_MS }).catch(() => ({ exitCode: 127, stdout: '', stderr: 'git did not finish' })) // never --force
      ok = x.exitCode === 0
      why = ok ? '' : `git refused (${String(x.stderr ?? '').replace(/\s+/g, ' ').slice(0, 120) || `exit ${x.exitCode}`}): kept`
      if (ok) { await dropEntriesAt(h, [c.path]).catch(() => undefined); clearHeavyCache() }
    } else if (c.kind === 'orphan') {
      const orphan = (c.extra as any).orphan as Orphan
      const r = await removeOrphan(h, orphan, {
        listed: plan.listed ?? new Set(),
        registered: plan.registered ?? new Set(),
        recheck: async (folder, real) => {
          const sc = await scanFolder(h, folder)
          if (sc.newestMs > 0 && (await h.clock.now()) - sc.newestMs < quietDays(plan.cfg.worktreeDays) * DAY) return 'touched since the plan'
          return cwdIn(ss, folder, real) ? 'a running session is in it now' : null
        },
      })
      ok = r.ok
      why = r.ok ? '' : r.text
      if (ok) clearHeavyCache()
    } else if (c.kind === 'deps') {
      let all = true
      for (const r of reals) {
        const x = await rmTree(h, r)
        if (x.exitCode !== 0 || (await h.fs.exists(r).catch(() => false))) { all = false; why = `find -delete did not finish (${String(x.stderr ?? '').replace(/\s+/g, ' ').slice(0, 100) || `exit ${x.exitCode}`}): it may be partly removed, the next pass continues` }
      }
      ok = all
      if (ok) extra = await noteDepsRemoved(h, home, c, new Date(await h.clock.now()).toISOString().slice(0, 10))
    } else if (c.kind === 'dir') {
      const x = await rmTree(h, reals[0]!)
      ok = x.exitCode === 0 && !(await h.fs.exists(reals[0]!).catch(() => false))
      why = ok ? '' : `find -delete did not finish (${String(x.stderr ?? '').replace(/\s+/g, ' ').slice(0, 100) || `exit ${x.exitCode}`}): it may be partly removed, the next pass continues`
    } else if (c.kind === 'file') {
      const x = await h.process.run(['rm', '-f', '--', reals[0]!], { timeoutMs: 30_000 }).catch(() => ({ exitCode: 1, stdout: '', stderr: 'rm did not finish' }))
      ok = x.exitCode === 0 && !(await h.fs.exists(reals[0]!).catch(() => false))
      why = ok ? '' : 'rm failed'
    } else if (c.kind === 'rotate') {
      const r = await rotateLog(h, reals[0]!, c)
      ok = r.ok
      why = r.why
    } else if (c.kind === 'gzip') {
      const r = await gzipLedger(h, home, reals[0]!, c)
      ok = r.ok
      why = r.why
      saved = r.savedKb
    }
    if (!ok) { fail(why || 'not done'); await logRow(h, home, { kind: 'kept', cat: c.cat, what: c.label, rule: c.rule, why }); continue }
    const kb = c.kind === 'gzip' ? saved ?? 0 : c.kb ?? 0 // (a compressed ledger frees what the .gz saves, not its whole size)
    const logged = await logRow(h, home, { kind: c.kind === 'rotate' ? 'rotated' : c.kind === 'gzip' ? 'compressed' : 'removed', cat: c.cat, what: c.label, path: c.path.startsWith(`${lean}/`) ? c.path.slice(lean.length + 1) : c.path, ...(c.kind === 'gzip' || c.kb !== undefined ? { kb } : { size: 'unknown' }), rule: c.rule, undo: c.undo, ...(extra ? { note: extra } : {}), mode: o.mode })
    if (isWt) worktrees++
    else if (isFile) files++
    else folders++
    res.done.push({ c, kb, extra })
    res.freedKb += kb
    const key = c.kind === 'deps' ? String((c.extra as any)?.worktree) : ''
    if (c.cat === 'deps') { if (!depsOf.has(key)) { depsOf.add(key); res.counts.deps = (res.counts.deps ?? 0) + 1 } } else res.counts[c.cat] = (res.counts[c.cat] ?? 0) + 1
    if (!logged) { res.stopped = 'logs/cleanup.jsonl cannot be written any more: the pass stops'; break }
  }
  return res
}

// a log cut to its newest half (whole lines); the file must not have been written since the plan
async function rotateLog(h: Host, real: string, c: Cand): Promise<{ ok: boolean; why: string }> {
  const st: any = await h.fs.stat(real).catch(() => null)
  const x = c.extra as { bytes: number; mtimeMs: number }
  if (!st || Number(st.mtimeMs) !== x.mtimeMs || Number(st.size) !== x.bytes) return { ok: false, why: 'it was written since the plan' }
  const keep = Math.floor(x.bytes / 2)
  const r = await h.process.run(['tail', '-c', String(keep), real], { timeoutMs: 60_000 }).catch(() => null)
  if (!r || r.exitCode !== 0 || !r.stdout) return { ok: false, why: 'tail did not answer' }
  const text = String(r.stdout)
  // a host that caps or re-decodes the output would give a shorter or damaged text: then the log is left alone (never overwritten with less than the newest half)
  if (text.length < keep * 0.95 || text.includes('�')) return { ok: false, why: 'the output of tail is not the whole newest half (capped or not plain text)' }
  const cut = text.indexOf('\n')
  const body = cut >= 0 ? text.slice(cut + 1) : ''
  if (!body) return { ok: false, why: 'no whole line in the newest half' }
  const again: any = await h.fs.stat(real).catch(() => null)
  if (!again || Number(again.mtimeMs) !== x.mtimeMs) return { ok: false, why: 'it was written while it was cut' }
  try { await atomicWrite(h, real, body) } catch { return { ok: false, why: 'the shorter file could not be written' } }
  return { ok: true, why: '' }
}

// gzip -k, test the copy, then remove the original: the rows are in the .gz (and the totals in rollup.json); never a delete without a tested copy
async function gzipLedger(h: Host, home: string, real: string, c: Cand): Promise<{ ok: boolean; why: string; savedKb?: number }> {
  const x = c.extra as { bytes: number }
  const name = real.slice(real.lastIndexOf('/') + 1)
  const ro = await readJson<any>(h, `${leanDir(home)}/rollup.json`, null)
  const st: any = await h.fs.stat(real).catch(() => null)
  if (!st || Number(st.size) !== x.bytes || !(Number(ro?.files?.[name]) >= x.bytes)) return { ok: false, why: 'the file changed or rollup.json no longer covers it' }
  const z = await h.process.run(['gzip', '-k', '--', real], { timeoutMs: REMOVE_MS }).catch(() => null)
  if (!z || z.exitCode !== 0) { await h.process.run(['rm', '-f', '--', `${real}.gz`]).catch(() => undefined); return { ok: false, why: 'gzip -k failed: the file stays' } }
  const t = await h.process.run(['gzip', '-t', '--', `${real}.gz`], { timeoutMs: REMOVE_MS }).catch(() => null)
  if (!t || t.exitCode !== 0) { await h.process.run(['rm', '-f', '--', `${real}.gz`]).catch(() => undefined); return { ok: false, why: 'the compressed copy did not pass gzip -t: the file stays' } }
  const gz: any = await h.fs.stat(`${real}.gz`).catch(() => null)
  const rm = await h.process.run(['rm', '-f', '--', real], { timeoutMs: 30_000 }).catch(() => null)
  return rm && rm.exitCode === 0 ? { ok: true, why: '', savedKb: Math.max(0, Math.floor((x.bytes - (Number(gz?.size) || 0)) / 1024)) } : { ok: false, why: 'the original could not be removed (the .gz is complete)' }
}

// ---- the words -------------------------------------------------------------------------------------------------------------------------------
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
// "9 worktrees (safe to prune, 7+ days idle), 3 orphan folders, logs older than 30 days, dependencies of 4 idle worktrees"
export function phrases(counts: Partial<Record<Cat, number>>, cfg: CleanCfg): string[] {
  const n = (k: Cat) => counts[k] ?? 0
  const out: string[] = []
  if (n('worktrees')) out.push(`${plural(n('worktrees'), 'worktree')} (safe to prune, ${quietDays(cfg.worktreeDays)}+ days idle)`)
  if (n('orphans')) out.push(plural(n('orphans'), 'orphan folder'))
  if (n('deps')) out.push(`dependencies of ${plural(n('deps'), 'idle worktree')}`)
  if (n('logs')) out.push(cfg.logDays > 0 ? `logs older than ${cfg.logDays} days` : `big logs cut to their newest half`)
  if (n('scratch')) out.push(`${plural(n('scratch'), 'scratch folder')} (closed ${cfg.scratchDays}+ days ago, or review scratch)`)
  if (n('threads')) out.push(`${plural(n('threads'), 'temporary file')} of closed threads`)
  if (n('runs')) out.push(`${plural(n('runs'), 'old run log')}`)
  if (n('output')) out.push(`${plural(n('output'), 'saved tool output')} older than ${cfg.outputDays} days`)
  for (const k of ['work', 'bench', 'tools', 'maps'] as const) if (n(k)) out.push(`${plural(n(k), `old ${k} entry`, `old ${k} entries`)}`)
  if (n('backup')) out.push(plural(n('backup'), 'old cleanup backup'))
  if (n('ledger')) out.push(`${plural(n('ledger'), 'old ledger file')} compressed`)
  return out
}
const countsOf = (cands: Cand[]): Partial<Record<Cat, number>> => {
  const out: Partial<Record<Cat, number>> = {}
  const dw = new Set<string>()
  for (const c of cands) {
    if (c.cat === 'deps') { const k = String((c.extra as any)?.worktree); if (!dw.has(k)) { dw.add(k); out.deps = (out.deps ?? 0) + 1 } } else out[c.cat] = (out[c.cat] ?? 0) + 1
  }
  return out
}
const sumKb = (cands: Cand[]) => cands.reduce((n, c) => n + (c.kb ?? 0), 0)
export const wouldText = (plan: Plan): string => `cleanup would free ${fmtKb(sumKb(plan.cands))}: ${phrases(countsOf(plan.cands), plan.cfg).join(', ') || 'nothing'}`
export const doneText = (r: Result, cfg: CleanCfg): string => `cleaned ${fmtKb(r.freedKb)}: ${phrases(r.counts, cfg).join(', ') || 'nothing'}${r.failed.length ? `; ${plural(r.failed.length, 'item')} kept (a check or git said no)` : ''}${r.stopped ? `; ${r.stopped}` : r.deferred ? `; ${r.deferred} more next time (a pass removes at most ${MAX_WORKTREES} worktrees, ${MAX_FOLDERS} folders, ${MAX_FILES} files)` : ''}. Log: ~/.lean-agent/logs/cleanup.jsonl`

// ---- the state file and the timer ------------------------------------------------------------------------------------------------------------
export type Last = { at: number; mode: 'auto' | 'now' | 'list' | 'ask'; summary: string; freedKb: number; wouldKb?: number }
export type State = { v: 1; firstAt?: number; lastRun?: number; lastTry?: number; last?: Last }
export const readState = async (h: Host): Promise<State> => {
  const s = await readJson<any>(h, STATE_FILE(await homeDir(h)), null)
  return s && typeof s === 'object' && s.v === 1 ? s : { v: 1 }
}
// false = the file could not be written: nothing is removed then (the once-a-day rule rests on this file)
const writeState = async (h: Host, s: State): Promise<boolean> => atomicWrite(h, STATE_FILE(await homeDir(h)), JSON.stringify(s) + '\n').then(() => true, () => false)
let busy = false

// Is a pass due now? Two small file reads (config.json, cleanup.json), no process, no scan: the desk's 10-minute timer asks this and, when it is true, only STARTS the
// background job that runs cleanupTick (jobwork.ts): the pass itself never runs inside the mod.
export async function cleanupDue(h: Host): Promise<boolean> {
  try {
    const home = await homeDir(h)
    const cfg = await cleanupConfig(h, home)
    if (cfg.auto === 'off') return false
    const st = await readState(h)
    const now = await h.clock.now()
    const due = !st.lastRun || now - st.lastRun >= DAY || st.lastRun - now > DAY // (a clock set far back does not freeze the cleanup)
    if (!due) return false
    return !(st.lastTry && st.lastTry > (st.lastRun ?? 0) && now - st.lastTry < TRY_AGAIN_MS && now >= st.lastTry)
  } catch {
    return false
  }
}

// The pass (the background job's work; a spec calls it directly). Returns the notices of this pass (none when nothing is due, nothing to say, or the switch is off). Never throws.
export async function cleanupTick(h: Host, o: { self?: string } = {}): Promise<string[]> {
  if (busy) return []
  busy = true
  try {
    const home = await homeDir(h)
    const cfg = await cleanupConfig(h, home)
    if (cfg.auto === 'off') return []
    const st = await readState(h)
    const now = await h.clock.now()
    if (!(await cleanupDue(h))) return []
    if (!(await writeState(h, { ...st, lastTry: now }))) return [] // cleanup.json cannot be written: no pass (it could not be counted as the day's)
    const t0 = Date.now() // ONE clock for the whole pass: looking gets PLAN_MS of the PASS_MS, removing the rest
    const plan = await buildPlan(h, { self: o.self, deadlineMs: t0 + PLAN_MS })
    if (plan.blocked) return [] // tried again in an hour
    const first = !st.firstAt
    if (first || cfg.auto === 'ask') {
      const would = sumKb(plan.cands)
      const ask = cfg.auto === 'ask'
      const last: Last = { at: now, mode: ask ? 'ask' : 'list', summary: wouldText(plan), freedKb: 0, wouldKb: would }
      await writeState(h, { v: 1, firstAt: st.firstAt ?? now, lastRun: now, lastTry: now, last })
      if (!plan.cands.length) return []
      return [ask ? `${wouldText(plan)}: cleanup.auto is ask, so nothing is removed until you type 'cleanup now' (or set cleanup.auto true)` : `${wouldText(plan)}: it starts deleting tomorrow; type 'cleanup now' to run it, or set cleanup.auto false`]
    }
    // the day is spent BEFORE anything is removed (a crash or an exception in the middle must not give the pass a second go the same day)
    if (!(await writeState(h, { v: 1, firstAt: st.firstAt, lastRun: now, lastTry: now, last: st.last }))) return []
    const r = await executePlan(h, plan, { mode: 'auto', self: o.self, deadlineMs: t0 + PASS_MS })
    const text = doneText(r, cfg)
    await writeState(h, { v: 1, firstAt: st.firstAt, lastRun: now, lastTry: now, last: { at: now, mode: 'auto', summary: text, freedKb: r.freedKb } })
    await logRow(h, home, { kind: 'summary', mode: 'auto', freedKb: r.freedKb, counts: r.counts, kept: r.failed.length, stopped: r.stopped ?? null })
    return r.done.length || r.stopped ? [text] : []
  } catch {
    return []
  } finally {
    busy = false
  }
}

// ---- lean_doctor cleanup (read-only) and cleanup-run (the typed order) -----------------------------------------------------------------------
const CAT_NAME: Record<Cat, string> = { worktrees: 'worktrees', orphans: 'orphan folders', deps: 'dependency folders of kept worktrees', logs: 'logs', scratch: 'scratch', threads: 'closed threads: temporary files', runs: 'runs', output: 'output', work: 'work', bench: 'bench', tools: 'tools', maps: 'maps', backup: 'cleanup backups', ledger: 'ledger files' }
export async function cleanupReport(h: Host, o: { self?: string } = {}): Promise<string> {
  const plan = await buildPlan(h, { self: o.self })
  const st = await readState(h)
  const cfg = plan.cfg
  const lines = [`cleanup, a DRY RUN: nothing was removed. cleanup.auto ${cfg.auto === 'on' ? 'true' : cfg.auto === 'off' ? 'false' : 'ask'}; ${st.last ? `last pass ${mdhm(st.last.at)} UTC (${st.last.mode}): ${st.last.summary}` : 'no pass has run yet'}`]
  if (plan.blocked) lines.push(`BLOCKED: ${plan.blocked}`)
  const cats = [...new Set([...plan.cands.map(c => c.cat), ...plan.prot.map(p => p.cat)])] as Cat[]
  for (const cat of cats) {
    const cs = plan.cands.filter(c => c.cat === cat)
    const ps = plan.prot.filter(p => p.cat === cat)
    lines.push(`${CAT_NAME[cat]}: ${cs.length} would go${cs.length ? ` (${fmtKb(sumKb(cs))})` : ''}${ps.length ? `, ${ps.length} protected` : ''}${plan.recent[cat] ? `, ${plan.recent[cat]} too recent for the rule` : ''}`)
    for (const c of cs.slice(0, 8)) lines.push(`  GO   ${c.label}${c.kb !== undefined ? `, ${fmtKb(c.kb)}` : ''}: ${c.rule}; undo: ${c.undo}`)
    if (cs.length > 8) lines.push(`  ... ${cs.length - 8} more`)
    for (const p of ps.slice(0, 6)) lines.push(`  KEEP ${p.label}: ${p.why}`)
    if (ps.length > 6) lines.push(`  ... ${ps.length - 6} more protected`)
  }
  lines.push(...plan.cut)
  lines.push('Right before each removal the 24 h, "named by an open thread" and "running session" checks run again (a worktree is searched for a file modified in the last 24 h only then): an item listed GO can still be kept.')
  lines.push(`${wouldText(plan)}. One pass removes at most ${MAX_WORKTREES} worktrees, ${MAX_FOLDERS} other folders and ${MAX_FILES} files in ${PASS_MS / 1000} s; the rest follows on the next days. The user types 'cleanup now' to run it (lean_doctor cleanup-run); the rules are the cleanup.* keys of lean_config`)
  return lines.join('\n')
}

const WORDS_MS = 2 * 60 * 60 * 1000
const USED = 'cleanup.run.used'
async function askedCleanup(h: Host): Promise<{ ts: number } | null> {
  const now = await h.clock.now()
  const used = Number(await h.store.get(USED).catch(() => 0)) || 0
  const hit = [...(await recentPrompts(h).catch(() => []))].reverse().find(p => p.ts > used && now - p.ts <= WORDS_MS && asksCleanup(p.text))
  return hit ? { ts: hit.ts } : null
}
export const userAskedCleanup = async (h: Host): Promise<boolean> => !!(await askedCleanup(h))
// The gate of the typed order (mod store). The desk calls it, then starts the pass as a background job (jobwork.ts); ok = ordered, and the order is spent unless the pass finds
// nothing could be looked at (cleanupRunFix gives it back; a job cannot: the user types the order again)
export async function cleanupAuthorize(h: Host): Promise<{ ok: true; ts: number; before: number } | { ok: false; text: string }> {
  const ask = await askedCleanup(h)
  if (!ask) return { ok: false, text: `not done: no message typed by you ${await seenSince(h)} (last 2 h) orders the cleanup. Nothing was removed. Ask the user, then they type it (for example "cleanup now"). ${PLAIN_HINT}. lean_doctor cleanup shows what would go` }
  const before = Number(await h.store.get(USED).catch(() => 0)) || 0
  await h.store.set(USED, ask.ts).catch(() => undefined) // spent: one typed order = one pass
  return { ok: true, ts: ask.ts, before }
}
export async function cleanupRunFix(h: Host, o: { self?: string } = {}): Promise<{ ok: boolean; text: string }> {
  const g = await cleanupAuthorize(h)
  if (!g.ok) return { ok: false, text: g.text }
  return cleanupPass(h, o, g.before)
}
// the pass of an ordered cleanup (the background job's work after the gate)
export async function cleanupPass(h: Host, o: { self?: string } = {}, before?: number): Promise<{ ok: boolean; text: string }> {
  const give = async (): Promise<void> => {
    if (before !== undefined) await h.store.set(USED, before).catch(() => undefined)
  }
  if (busy) return { ok: false, text: 'a cleanup pass is running now: wait for its notice' }
  busy = true
  try {
    const home = await homeDir(h)
    const t0 = Date.now()
    const plan = await buildPlan(h, { self: o.self, deadlineMs: t0 + PLAN_MS })
    if (plan.blocked) { // nothing could be looked at: the order is not spent, the day's pass is not used
      await give()
      return { ok: false, text: `not done: ${plan.blocked}. Nothing was removed; the order stays valid, try again in a moment` }
    }
    const now = await h.clock.now()
    const st = await readState(h)
    if (!(await writeState(h, { v: 1, firstAt: st.firstAt ?? now, lastRun: now, lastTry: now, last: st.last }))) { // the day is spent before anything is removed
      await give()
      return { ok: false, text: 'not done: ~/.lean-agent/cleanup.json cannot be written, so a pass could not be counted. Nothing was removed' }
    }
    const r = await executePlan(h, plan, { mode: 'now', self: o.self, deadlineMs: t0 + PASS_MS })
    const text = doneText(r, plan.cfg)
    await writeState(h, { v: 1, firstAt: st.firstAt ?? now, lastRun: now, lastTry: now, last: { at: now, mode: 'now', summary: text, freedKb: r.freedKb } })
    await logRow(h, home, { kind: 'summary', mode: 'now', freedKb: r.freedKb, counts: r.counts, kept: r.failed.length, stopped: r.stopped ?? null })
    const kept = r.failed.slice(0, 6).map(f => `${f.c.label}: ${f.why}`)
    return { ok: !r.stopped || r.done.length > 0, text: [text, ...(kept.length ? [`kept: ${kept.join('; ')}`] : []), ...plan.cut].join('\n') }
  } finally {
    busy = false
  }
}

// one grey line for the Health card and the doctor: the state file only, nothing is computed
export async function cleanupRows(h: Host): Promise<string[]> {
  try {
    const home = await homeDir(h)
    const cfg = await cleanupConfig(h, home)
    const st = await readState(h)
    if (cfg.auto === 'off') return [`note automatic cleanup is off (cleanup.auto false)${st.last ? `; last pass ${mdhm(st.last.at)} UTC` : ''}`]
    if (!st.last) return ['note automatic cleanup: no pass yet (the first one only lists what would go, after the desk has been idle a while)']
    const l = st.last
    if (l.mode === 'list') return [`note cleanup ${mdhm(l.at)} UTC: ${l.summary}: deleting starts with the next pass; type 'cleanup now' to run it`]
    if (l.mode === 'ask') return [`note cleanup ${mdhm(l.at)} UTC: ${l.summary}: waiting for your order ('cleanup now')`]
    return [`note last cleanup pass ${mdhm(l.at)} UTC: ${l.summary}`]
  } catch {
    return []
  }
}
