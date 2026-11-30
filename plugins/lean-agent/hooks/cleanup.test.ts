import { expect, test } from 'claude-code/testing'
import { buildPlan, cleanupReport, cleanupRows, cleanupRunFix, cleanupTick, doneText, executePlan, phrases, wouldText } from './cleanup'
import { recordHumanPrompt } from './humanprompts'
import { CLEAN_DEFAULTS } from './cleanuprules'
import { DAY, L, NOW, world } from './cleanworld'

const labels = (p: { cands: { cat: string; label: string }[] }, cat: string) => p.cands.filter(c => c.cat === cat).map(c => c.label.replace('~/.lean-agent/', ''))
const prot = (p: { prot: { cat: string; label: string; why: string }[] }, cat: string) => p.prot.filter(c => c.cat === cat).map(c => `${c.label.replace('~/.lean-agent/', '')}: ${c.why}`)
const say = (w: ReturnType<typeof world>, text: string, origin = 'composer') => recordHumanPrompt(w.h.host, { text, wait: false, origin: { kind: origin } })
const run = async (w: ReturnType<typeof world>, mode: 'auto' | 'now' = 'auto') => {
  const plan = await buildPlan(w.h.host)
  return { plan, res: await executePlan(w.h.host, plan, { mode }) }
}

// ---- the age rules ------------------------------------------------------------------------------------------------------------------------------
test('work, bench, tools, maps, runs, output, backups: an entry older than its rule goes, a younger one is only counted, a folder with a lately modified file inside is protected', async () => {
  const w = world()
  const { put, age } = w
  put(`${L}/work/r1/gaps.json`, 40); age(`${L}/work/r1`, 40)
  put(`${L}/work/r2/gaps.json`, 3); age(`${L}/work/r2`, 3)
  put(`${L}/work/r3/a`, 40); put(`${L}/work/r3/b`, 2); age(`${L}/work/r3`, 40)
  put(`${L}/bench/b1/x`, 31); age(`${L}/bench/b1`, 31)
  put(`${L}/tools/t1/x`, 70); age(`${L}/tools/t1`, 70)
  put(`${L}/tools/t2/x`, 40); age(`${L}/tools/t2`, 40) // tools: 60 days
  put(`${L}/maps/m1/x`, 31); age(`${L}/maps/m1`, 31)
  put(`${L}/runs/1.log`, 15)
  put(`${L}/runs/2.log`, 5)
  put(`${L}/output/1-squeeze-abc.txt`, 8)
  put(`${L}/output/2-squeeze-abd.txt`, 2)
  put(`${L}/cleanup-backup-2026-11-19/x`, 15); age(`${L}/cleanup-backup-2026-11-19`, 15)
  put(`${L}/memory/notes.jsonl`, 400) // never a candidate
  put(`${L}/ledger.jsonl`, 400)
  const plan = await buildPlan(w.h.host)
  expect(labels(plan, 'work')).toEqual(['work/r1'])
  expect(prot(plan, 'work')).toEqual([expect.stringContaining('work/r3: something in it was modified in the last 30 days')])
  expect(plan.recent.work).toBe(1)
  expect(labels(plan, 'bench')).toEqual(['bench/b1'])
  expect(labels(plan, 'tools')).toEqual(['tools/t1'])
  expect(labels(plan, 'maps')).toEqual(['maps/m1'])
  expect(labels(plan, 'runs')).toEqual(['runs/1.log'])
  expect(labels(plan, 'output')).toEqual(['output/1-squeeze-abc.txt'])
  expect(labels(plan, 'backup')).toEqual(['cleanup-backup-2026-11-19'])
  expect(plan.cands.filter(c => /memory|ledger\.jsonl/.test(c.path))).toEqual([])
  const c = plan.cands.find(x => x.cat === 'work')!
  expect(c.rule).toBe('an old 0.45 run folder (nothing writes work/ now) untouched for 30+ days (cleanup.workDays 30)')
  expect(c.undo).toBe('gone')
})

test('0 is never, and nothing modified in the last 24 hours is touched whatever the rule says (1 day = 24 hours)', async () => {
  const w = world({ config: { cleanup: { workDays: 0, runsDays: 1 } } })
  w.put(`${L}/work/r1/x`, 400); w.age(`${L}/work/r1`, 400)
  w.put(`${L}/runs/a.log`, 0.6)
  w.put(`${L}/runs/b.log`, 1.5)
  const plan = await buildPlan(w.h.host)
  expect(labels(plan, 'work')).toEqual([])
  expect(plan.prot.filter(p => p.cat === 'work')).toEqual([])
  expect(labels(plan, 'runs')).toEqual(['runs/b.log'])
  expect(plan.recent.runs).toBe(1)
})

test('protected, with the reason: a symbolic link, a folder an open thread names, a folder with a running session in it, another device', async () => {
  const w = world({ threads: { t1: { state: 'open', text: `keep ${L}/work/named` } }, sessions: [{ cwd: `${L}/work/busy/sub`, pid: 4, name: 't9' }] })
  const { put, age, h } = w
  for (const n of ['named', 'busy', 'plain', 'moved']) { put(`${L}/work/${n}/x`, 50); age(`${L}/work/${n}`, 50) }
  put(`${L}/work/lnk/x`, 50); age(`${L}/work/lnk`, 50)
  h.links.set(`${L}/work/lnk`, '/elsewhere/lnk')
  h.devices.set(`${L}/work/moved`, 9)
  const plan = await buildPlan(h.host)
  expect(labels(plan, 'work')).toEqual(['work/plain'])
  expect(prot(plan, 'work').sort()).toEqual(['work/busy: the cwd of a running session', 'work/lnk: a symbolic link', 'work/moved: it is on another device', 'work/named: an open or parked thread names it'])
})

// ---- logs ---------------------------------------------------------------------------------------------------------------------------------------
test('logs: a file older than logDays goes, the audit trail cleanup.jsonl never goes by age, a big file idle for a day is cut to its newest half, a big file written lately is left', async () => {
  const w = world()
  const { put, h } = w
  const line = 'abcdefghi\n' // 10 bytes
  put(`${L}/logs/old.log`, 40, 'x\n')
  put(`${L}/logs/young.log`, 5, 'x\n')
  put(`${L}/logs/cleanup.jsonl`, 100, '{"a":1}\n')
  put(`${L}/logs/big.jsonl`, 3, line.repeat(2_700_000)) // 27 MB, idle 3 days
  put(`${L}/logs/hot.jsonl`, 0.2, line.repeat(2_700_000)) // 27 MB, written 5 hours ago
  const plan = await buildPlan(h.host)
  expect(labels(plan, 'logs').sort()).toEqual(['logs/big.jsonl', 'logs/old.log'])
  expect(plan.cands.find(c => c.label.endsWith('big.jsonl'))).toMatchObject({ kind: 'rotate', rule: expect.stringContaining('cut to its newest half (cleanup.logMaxMB)') })
  expect(plan.cands.find(c => c.label.endsWith('old.log'))).toMatchObject({ kind: 'file', rule: 'a log file untouched for 30+ days (cleanup.logDays 30)' })
  expect(prot(plan, 'logs')).toEqual([expect.stringContaining('logs/hot.jsonl: 26 MB is over the 20 MB cap but it was written in the last 24 h')])
  const res = await executePlan(h.host, plan, { mode: 'auto' })
  expect(res.done.map(d => d.c.kind).sort()).toEqual(['file', 'rotate'])
  expect(h.files.has(`${L}/logs/old.log`)).toBe(false)
  expect(h.files.has(`${L}/logs/cleanup.jsonl`)).toBe(true)
  const cut = h.files.get(`${L}/logs/big.jsonl`)!
  expect(cut.length).toBeGreaterThan(13_000_000)
  expect(cut.length).toBeLessThan(14_000_000) // the newest half, whole lines only
  expect(cut.split('\n').slice(0, -1).every(l => l === 'abcdefghi')).toBe(true)
  expect(h.files.get(`${L}/logs/hot.jsonl`)!.length).toBe(27_000_000)
})

test('a log that is written while it is being cut is left as it is', async () => {
  const w = world()
  w.put(`${L}/logs/big.jsonl`, 3, 'abcdefghi\n'.repeat(2_700_000))
  const plan = await buildPlan(w.h.host)
  w.h.files.set(`${L}/logs/big.jsonl`, w.h.files.get(`${L}/logs/big.jsonl`) + 'one more line\n') // somebody appended since the plan
  const res = await executePlan(w.h.host, plan, { mode: 'auto' })
  expect(res.done).toEqual([])
  expect(res.failed[0]!.why).toBe('it was written since the plan')
})

// ---- scratch and the temporary files of closed threads -------------------------------------------------------------------------------------------
test('scratch: only of a CLOSED thread, 30+ days after it closed; open, parked, unreadable, recently closed and "closed at an unknown time" are kept; a thread that names it protects it', async () => {
  const w = world({
    threads: {
      t1: { state: 'open', text: `look at ${L}/threads/t6/scratch/findings.md` },
      t2: { state: 'closed', closedAt: NOW - 40 * DAY },
      t3: { state: 'closed', closedAt: NOW - 10 * DAY },
      t4: { state: 'closed' }, // no closedAt
      t5: 'parked',
      t6: { state: 'closed', closedAt: NOW - 90 * DAY },
    },
  })
  const { put, age, h } = w
  for (const t of ['t1', 't2', 't3', 't4', 't5', 't6']) { put(`${L}/threads/${t}/scratch/a.md`, 80); age(`${L}/threads/${t}/scratch`, 80) }
  h.files.set(`${L}/threads/t7/thread.json`, '{ damaged')
  put(`${L}/threads/t7/scratch/a.md`, 80); age(`${L}/threads/t7/scratch`, 80)
  put(`${L}/scratch/ext-acme/HEAD`, 40); age(`${L}/scratch/ext-acme`, 40)
  put(`${L}/scratch/ext-new/HEAD`, 5); age(`${L}/scratch/ext-new`, 5)
  const plan = await buildPlan(h.host)
  expect(labels(plan, 'scratch').sort()).toEqual(['scratch/ext-acme', 'threads/t2/scratch'])
  expect(prot(plan, 'scratch').sort()).toEqual([
    '3 open, parked or unreadable threads: their scratch is never touched',
    'threads/t4/scratch: the thread closed at an unknown time',
    'threads/t6/scratch: an open or parked thread names it',
  ].sort())
  expect(plan.recent.scratch).toBe(2) // t3, ext-new
  expect(plan.cands.find(c => c.label.endsWith('ext-acme'))!.undo).toBe('the next external review fetches it again')
})

test('temporary files of a thread closed 60+ days ago go; thread.json, the inbox, history, notes and the handover never', async () => {
  const w = world({ threads: { t7: { state: 'closed', closedAt: NOW - 70 * DAY }, t8: { state: 'closed', closedAt: NOW - 40 * DAY } } })
  const { put, age, h } = w
  for (const t of ['t7', 't8']) {
    for (const f of ['inbox.jsonl', 'history.jsonl', 'notes.md', 'state.json', 'brief.md', 'handover.md', `state.json.tmp-3-abc1`]) put(`${L}/threads/${t}/${f}`, 70)
    put(`${L}/threads/${t}/x.lock/at`, 70); age(`${L}/threads/${t}/x.lock`, 70)
    put(`${L}/threads/${t}/tmp/f`, 70); age(`${L}/threads/${t}/tmp`, 70)
  }
  const plan = await buildPlan(h.host)
  expect(labels(plan, 'threads').sort()).toEqual(['threads/t7/state.json.tmp-3-abc1', 'threads/t7/tmp', 'threads/t7/x.lock'])
  await executePlan(h.host, plan, { mode: 'auto' })
  for (const f of ['inbox.jsonl', 'history.jsonl', 'notes.md', 'state.json', 'brief.md', 'handover.md']) expect([f, h.files.has(`${L}/threads/t7/${f}`)]).toEqual([f, true])
  expect(h.files.has(`${L}/threads/t7/thread.json`)).toBe(true)
  expect([...h.files.keys()].filter(k => /t7\/(tmp|x\.lock|state\.json\.tmp)/.test(k))).toEqual([])
  expect([...h.files.keys()].filter(k => /t8\/(tmp|x\.lock)/.test(k)).length).toBe(2) // 40 days: not yet
})

// ---- the ledger ---------------------------------------------------------------------------------------------------------------------------------
test('ledger files are compressed, never deleted: only an old one that rollup.json has fully counted; the current ledger is never touched', async () => {
  const w = world()
  const { put, h } = w
  const rows = 'row\n'.repeat(100)
  put(`${L}/ledger.jsonl`, 400, rows)
  put(`${L}/ledger-legacy.jsonl`, 50, rows)
  put(`${L}/ledger-2026-09.jsonl`, 50, rows)
  put(`${L}/ledger-2026-08.jsonl`, 50, rows)
  put(`${L}/ledger-2026-07.jsonl`, 50, rows); put(`${L}/ledger-2026-07.jsonl.gz`, 50, 'GZ')
  put(`${L}/ledger-2026-11.jsonl`, 5, rows)
  put(`${L}/rollup.json`, 1, JSON.stringify({ v: 2, files: { 'ledger.jsonl': 400, 'ledger-legacy.jsonl': 400, 'ledger-2026-09.jsonl': 400, 'ledger-2026-08.jsonl': 100, 'ledger-2026-07.jsonl': 400, 'ledger-2026-11.jsonl': 400 }, ids: {}, days: {}, rows: 1 }))
  const plan = await buildPlan(h.host)
  expect(labels(plan, 'ledger').sort()).toEqual(['ledger-2026-09.jsonl', 'ledger-legacy.jsonl'])
  expect(prot(plan, 'ledger').sort()).toEqual(['ledger-2026-07.jsonl: ledger-2026-07.jsonl.gz exists already', 'ledger-2026-08.jsonl: rollup.json has not counted all of it yet (the cost history is never put at risk)'])
  expect(plan.recent.ledger).toBe(1)
  h.gzBad.add(`${L}/ledger-2026-09.jsonl.gz`) // this copy will not pass `gzip -t`
  const res = await executePlan(h.host, plan, { mode: 'auto' })
  expect(res.done.map(d => d.c.label)).toEqual(['~/.lean-agent/ledger-legacy.jsonl'])
  expect(h.files.has(`${L}/ledger-legacy.jsonl`)).toBe(false)
  expect(h.files.has(`${L}/ledger-legacy.jsonl.gz`)).toBe(true)
  expect(h.files.has(`${L}/ledger-2026-09.jsonl`)).toBe(true) // the copy failed its test: the original stays, the bad copy is gone
  expect(h.files.has(`${L}/ledger-2026-09.jsonl.gz`)).toBe(false)
  expect(res.failed.map(f => f.why)).toEqual(['the compressed copy did not pass gzip -t: the file stays'])
  expect(h.files.get(`${L}/ledger.jsonl`)).toBe(rows)
  const rmLedger = h.calls.filter(c => c.argv[0] === 'rm' && c.argv.some(a => /\/ledger[^/]*\.jsonl$/.test(a))).map(c => c.argv[c.argv.length - 1])
  expect(rmLedger).toEqual([`${L}/ledger-legacy.jsonl`]) // the one removal of a ledger file is the original that was compressed and tested
  expect(res.freedKb).toBe(0) // 400 bytes compress to 40: under one KB saved
})

// ---- the limits of one pass ---------------------------------------------------------------------------------------------------------------------
test('one pass removes at most 20 other folders and 200 files, 10 worktrees; the rest is counted as deferred', async () => {
  const w = world({ wts: Array.from({ length: 12 }, (_, i) => ({ name: `w${i}`, thread: 't9' })), threads: { t9: { state: 'closed', closedAt: NOW - 60 * DAY } } })
  const { put, age, h } = w
  for (let i = 0; i < 25; i++) { put(`${L}/work/r${String(i).padStart(2, '0')}/x`, 50); age(`${L}/work/r${String(i).padStart(2, '0')}`, 50) }
  for (let i = 0; i < 230; i++) put(`${L}/output/${1000 + i}-squeeze-xyz.txt`, 20)
  const { plan, res } = await run(w)
  expect(plan.cands.filter(c => c.cat === 'worktrees').length).toBe(12)
  expect(res.done.filter(d => d.c.cat === 'worktrees').length).toBe(10)
  expect(res.done.filter(d => d.c.cat === 'work').length).toBe(20)
  expect(res.done.filter(d => d.c.cat === 'output').length).toBe(200)
  expect(res.deferred).toBe(2 + 5 + 30)
  expect(w.removed.length).toBe(10)
  expect([...h.files.keys()].filter(k => k.startsWith(`${L}/work/`)).length).toBe(5)
  expect(doneText(res, plan.cfg)).toContain('more next time (a pass removes at most 10 worktrees, 20 folders, 200 files)')
})

test('time: no operation starts after the deadline; the one that started is finished; the rest follows next time', async () => {
  const w = world({ wts: [{ name: 'a', thread: 't9' }, { name: 'b', thread: 't9' }, { name: 'c', thread: 't9' }], threads: { t9: { state: 'closed', closedAt: NOW - 60 * DAY } } })
  const plan = await buildPlan(w.h.host)
  expect(plan.cands.length).toBe(3)
  w.hooks.onRemove = () => { const t = Date.now(); while (Date.now() - t < 700); } // the first removal takes a while
  const res = await executePlan(w.h.host, plan, { mode: 'auto', deadlineMs: Date.now() + 400 })
  expect(res.done.length).toBe(1)
  expect(res.stopped).toBe('stopped after 60 s of work: the rest follows next time')
  expect(w.removed.length).toBe(1)
  // the deadline of the plan: it stops looking and says so
  const late = await buildPlan(w.h.host, { deadlineMs: Date.now() - 1 })
  expect(late.cands).toEqual([])
  expect(late.cut[0]).toContain('stopped planning before worktrees')
})

// ---- worktrees ----------------------------------------------------------------------------------------------------------------------------------
test('worktrees: only the SAFE ones go, by `git worktree remove` without --force; the branch, a dirty / unpushed / unmerged / open-owner / too recent one, a refusal and a running session keep it', async () => {
  const w = world({
    wts: [
      { name: 'safe', thread: 't9' },
      { name: 'dirty', thread: 't9', dirty: 2 },
      { name: 'unpushed', thread: 't9', unpushed: 1 },
      { name: 'unmerged', thread: 't9', merged: false },
      { name: 'open', thread: 't1' },
      { name: 'recent', thread: 't9', ctDays: 2 },
      { name: 'busy', thread: 't9' },
      { name: 'refused', thread: 't9', refuse: true },
      { name: 'named', thread: 't9' },
      { name: 'outside', thread: 't9', path: '/w/outside' },
    ],
    threads: { t9: { state: 'closed', closedAt: NOW - 60 * DAY }, t1: { state: 'open', text: `my worktree is ${L}/worktrees/acme/named` } },
    sessions: [{ cwd: `${L}/worktrees/acme/busy/src`, pid: 7, name: 't4' }],
  })
  w.h.du.set(`${L}/worktrees/acme/safe`, 3_000_000)
  const { plan, res } = await run(w)
  expect(labels(plan, 'worktrees')).toEqual(['worktrees/acme/safe (safe)', 'worktrees/acme/refused (refused)'])
  expect(plan.cands[0]!.rule).toContain('safe to prune (merged into origin/main), idle 7+ days (cleanup.worktreeDays 7)')
  expect(plan.cands[0]!.undo).toBe('the branch safe is kept: git worktree add <path> <branch>')
  expect(plan.cands[0]!.kb).toBe(3_000_000)
  const why = prot(plan, 'worktrees').join('\n')
  expect(why).toContain('dirty: 2 files')
  expect(why).toContain('unpushed: 1 commit')
  expect(why).toContain('owner t1 open')
  expect(why).toContain('too recent: 2.0 d (rule: 7 d)')
  expect(why).toContain('cwd of a running session')
  expect(why).toContain('an open or parked thread names it')
  expect(why).toContain('outside (outside)') // not under ~/.lean-agent: kept
  expect(res.done.map(d => d.c.label)).toEqual(['~/.lean-agent/worktrees/acme/safe (safe)'])
  expect(res.failed.map(f => f.why)).toEqual([expect.stringContaining('git refused (error: contains modified or untracked files')])
  expect(w.removed).toEqual([['worktree', 'remove', `${L}/worktrees/acme/safe`], ['worktree', 'remove', `${L}/worktrees/acme/refused`]])
  expect(w.gitCalls.flat().some(a => /^(--force|-f|-D|-d|branch)$/.test(a))).toBe(false) // never forced, no branch touched
  expect(Object.keys(w.regNow())).not.toContain('acme/safe') // the registry entry went
  expect(Object.keys(w.regNow())).toContain('acme/dirty')
  expect(w.log().filter(r => r.kind === 'kept').map(r => r.what)).toEqual(['~/.lean-agent/worktrees/acme/refused (refused)'])
})

test('a worktree with a file modified in the last 24 h is kept even when git calls it safe', async () => {
  const w = world({ wts: [{ name: 'a', thread: 't9', files: { 'src/a.ts': 'x' } }], threads: { t9: { state: 'closed', closedAt: NOW - 60 * DAY } } })
  w.age(`${L}/worktrees/acme/a/src/a.ts`, 0.3)
  const { res } = await run(w)
  expect(res.done).toEqual([])
  expect(res.failed[0]!.why).toBe('modified in the last 24 h (or the check did not answer)')
  expect(w.removed).toEqual([])
})

test('orphan folders: a SAFE-ORPHAN of the fix801 analysis goes, a recently touched one stays', async () => {
  const w = world()
  const { put, age, h } = w
  put(`${L}/worktrees/acme/leftover/a.txt`, 30); age(`${L}/worktrees/acme/leftover`, 30)
  put(`${L}/worktrees/acme/fresh/a.txt`, 2); age(`${L}/worktrees/acme/fresh`, 2)
  h.du.set(`${L}/worktrees/acme/leftover`, 500_000)
  const { plan, res } = await run(w)
  expect(labels(plan, 'orphans')).toEqual(['worktrees/acme/leftover (orphan folder)'])
  expect(prot(plan, 'orphans')).toEqual([expect.stringContaining('fresh (orphan folder): no .git file; touched')])
  expect(res.done.map(d => d.c.cat)).toEqual(['orphans'])
  expect([...h.files.keys()].filter(k => k.includes('/leftover/'))).toEqual([])
  expect(h.files.has(`${L}/worktrees/acme/fresh/a.txt`)).toBe(true)
})

// ---- every deletion is logged -------------------------------------------------------------------------------------------------------------------
test('each removal is a row of logs/cleanup.jsonl with what, size, rule, undo and the time; a log that cannot be written stops the pass before anything is removed', async () => {
  const w = world({ wts: [{ name: 'a', thread: 't9' }], threads: { t9: { state: 'closed', closedAt: NOW - 60 * DAY } } })
  const { put, age, h } = w
  put(`${L}/work/r1/x`, 40); age(`${L}/work/r1`, 40)
  h.du.set(`${L}/work/r1`, 2048)
  const { res } = await run(w)
  expect(res.done.length).toBe(2)
  const rows = w.log()
  expect(rows[0]).toMatchObject({ kind: 'pass', mode: 'auto', planned: 2 })
  const r = rows.find(x => x.cat === 'work')!
  expect(r).toMatchObject({ ts: NOW, kind: 'removed', what: '~/.lean-agent/work/r1', path: 'work/r1', kb: 2048, undo: 'gone', mode: 'auto' })
  expect(r.rule).toContain('cleanup.workDays 30')
  expect(rows.find(x => x.cat === 'worktrees')).toMatchObject({ kind: 'removed', undo: expect.stringContaining('git worktree add') })

  const x = world()
  x.put(`${L}/work/r1/x`, 40); x.age(`${L}/work/r1`, 40)
  const plan = await buildPlan(x.h.host)
  const real = x.h.host.process.run
  x.h.host.process.run = async (argv: string[], init?: any) => (argv[0] === 'tee' ? { exitCode: 1, stdout: '', stderr: 'disk full' } : real(argv, init))
  const out = await executePlan(x.h.host, plan, { mode: 'auto' })
  expect(out.done).toEqual([])
  expect(out.stopped).toBe('logs/cleanup.jsonl cannot be written: nothing was removed')
  expect(x.h.files.has(`${L}/work/r1/x`)).toBe(true)
})

// ---- the kill switch ----------------------------------------------------------------------------------------------------------------------------
test('cleanup.auto false takes effect at the next check, also in the middle of a pass; the user\'s typed order is not stopped by it', async () => {
  const w = world({ wts: [{ name: 'a', thread: 't9' }, { name: 'b', thread: 't9' }], threads: { t9: { state: 'closed', closedAt: NOW - 60 * DAY } } })
  const plan = await buildPlan(w.h.host)
  w.hooks.onRemove = () => void w.h.files.set(`${L}/config.json`, JSON.stringify({ cleanup: { auto: false } })) // the user flips it while the first one is removed
  const res = await executePlan(w.h.host, plan, { mode: 'auto' })
  expect(res.done.length).toBe(1)
  expect(res.stopped).toBe('cleanup.auto is false now')
  expect(w.removed.length).toBe(1)
  // the same switch does not stop a pass the user ordered
  const again = await buildPlan(w.h.host)
  const manual = await executePlan(w.h.host, again, { mode: 'now' })
  expect(manual.done.length).toBe(1)
  expect(manual.stopped).toBeUndefined()
})

// ---- never ---------------------------------------------------------------------------------------------------------------------------------------
test('whatever is old, the current ledger, rollup, config, the registry, memory, desk, scripts and a thread\'s own files are never removed, and a pass reaches nothing outside ~/.lean-agent', async () => {
  const w = world({ threads: { t7: { state: 'closed', closedAt: NOW - 300 * DAY } } })
  const { put, age, h } = w
  const never = [`${L}/ledger.jsonl`, `${L}/rollup.json`, `${L}/config.json`, `${L}/worktrees.json`, `${L}/projects.json`, `${L}/threads.json`, `${L}/memory/notes.jsonl`, `${L}/desk/handover.md`, `${L}/scripts/a/script.sh`, `${L}/bin/open-desk.sh`, `${L}/legacy-0.45/index.md`, `${L}/notices/a.txt`, `${L}/threads/t7/thread.json`, `${L}/threads/t7/inbox.jsonl`, `${L}/githooks/pre-push`, '/h/other/precious.txt', '/h/.claude/settings.json']
  for (const p of never) put(p, 300, 'keep')
  put(`${L}/work/r1/x`, 300); age(`${L}/work/r1`, 300)
  const { res } = await run(w)
  expect(res.done.map(d => d.c.label)).toEqual(['~/.lean-agent/work/r1'])
  for (const p of never) expect([p, h.files.has(p)]).toEqual([p, true])
  const rm = w.removedCalls().map(c => c.argv.join(' '))
  expect(rm.every(a => a.includes(`${L}/work/r1`) || a.includes('.tmp-'))).toBe(true)
})

// ---- the daily pass -----------------------------------------------------------------------------------------------------------------------------
test('the FIRST pass only lists (one notice, nothing removed, no log); the next one a day later removes; a second one the same day does not run', async () => {
  const w = world({ wts: [{ name: 'a', thread: 't9' }], threads: { t9: { state: 'closed', closedAt: NOW - 60 * DAY } } })
  const { put, age, h } = w
  put(`${L}/work/r1/x`, 40); age(`${L}/work/r1`, 40)
  h.du.set(`${L}/worktrees/acme/a`, 70 * 1_048_576)
  const first = await cleanupTick(h.host)
  expect(first).toEqual([`cleanup would free 70.0 GB: 1 worktree (safe to prune, 7+ days idle), 1 old work entry: it starts deleting tomorrow; type 'cleanup now' to run it, or set cleanup.auto false`])
  expect(w.removedCalls()).toEqual([])
  expect(h.files.has(`${L}/logs/cleanup.jsonl`)).toBe(false)
  expect(w.state()).toMatchObject({ v: 1, firstAt: NOW, lastRun: NOW, last: { mode: 'list' } })
  expect(await cleanupTick(h.host)).toEqual([]) // the same day
  h.clock.t = NOW + 3_600_000
  expect(await cleanupTick(h.host)).toEqual([])
  expect(w.removedCalls()).toEqual([])
  h.clock.t = NOW + DAY + 60_000 // tomorrow
  const second = await cleanupTick(h.host)
  expect(second.length).toBe(1)
  expect(second[0]).toMatch(/^cleaned 70\.0 GB: 1 worktree \(safe to prune, 7\+ days idle\), 1 old work entry\. Log: ~\/\.lean-agent\/logs\/cleanup\.jsonl$/)
  expect(h.files.has(`${L}/work/r1/x`)).toBe(false)
  expect(w.removed.length).toBe(1)
  expect(w.state()).toMatchObject({ firstAt: NOW, lastRun: NOW + DAY + 60_000, last: { mode: 'auto', freedKb: 70 * 1_048_576 } })
  const n = w.removedCalls().length
  h.clock.t = NOW + DAY + 120_000
  expect(await cleanupTick(h.host)).toEqual([])
  expect(w.removedCalls().length).toBe(n) // once a day
})

test('a first pass with nothing to free still counts as the first: the next day deletes', async () => {
  const w = world()
  expect(await cleanupTick(w.h.host)).toEqual([])
  expect(w.state()).toMatchObject({ firstAt: NOW, last: { mode: 'list' } })
  w.put(`${L}/work/r1/x`, 40); w.age(`${L}/work/r1`, 40)
  w.h.clock.t = NOW + DAY + 1
  expect((await cleanupTick(w.h.host))[0]).toContain('cleaned')
})

test('cleanup.auto ask: a list every day, never a removal until the typed order; false: nothing at all, not even a plan', async () => {
  const w = world({ config: { 'cleanup.auto': 'ask' } })
  w.put(`${L}/work/r1/x`, 40); w.age(`${L}/work/r1`, 40)
  const a = await cleanupTick(w.h.host)
  expect(a[0]).toContain("cleanup.auto is ask, so nothing is removed until you type 'cleanup now'")
  w.h.clock.t = NOW + DAY + 5
  expect((await cleanupTick(w.h.host))[0]).toContain('cleanup.auto is ask')
  expect(w.removedCalls()).toEqual([])
  expect(await cleanupRows(w.h.host)).toEqual([expect.stringMatching(/^note cleanup .* UTC: cleanup would free .*waiting for your order \('cleanup now'\)$/)])
  w.h.files.set(`${L}/config.json`, JSON.stringify({ cleanup: { auto: false } }))
  w.h.calls.length = 0
  w.h.clock.t = NOW + 3 * DAY
  expect(await cleanupTick(w.h.host)).toEqual([])
  expect(w.h.calls).toEqual([])
  expect(await cleanupRows(w.h.host)).toEqual([expect.stringMatching(/^note automatic cleanup is off \(cleanup\.auto false\); last pass /)])
})

test('when the running sessions are unknown nothing is removed and the pass is tried again after an hour, not sooner', async () => {
  const w = world({ sessions: 'fail' })
  w.put(`${L}/work/r1/x`, 40); w.age(`${L}/work/r1`, 40)
  expect(await cleanupTick(w.h.host)).toEqual([])
  expect(w.state()).toMatchObject({ lastTry: NOW })
  expect(w.state().lastRun).toBeUndefined()
  const asked = () => w.h.claudeCalls().filter(c => c[0] === 'agents').length
  const n = asked()
  w.h.clock.t = NOW + 600_000
  await cleanupTick(w.h.host)
  expect(asked()).toBe(n)
  w.h.clock.t = NOW + 3_700_000
  await cleanupTick(w.h.host)
  expect(asked()).toBeGreaterThan(n) // an hour later it asks again
  expect(w.removedCalls()).toEqual([])
  const plan = await buildPlan(w.h.host)
  expect(plan.blocked).toContain('the running sessions are unknown')
  expect((await executePlan(w.h.host, plan, { mode: 'now' })).done).toEqual([])
})

// ---- the dry run and the typed order ------------------------------------------------------------------------------------------------------------
test('lean_doctor cleanup is read-only: per category what would go (size, rule, undo) and what is protected and why', async () => {
  const w = world({ wts: [{ name: 'a', thread: 't9' }, { name: 'd', thread: 't9', dirty: 1 }], threads: { t9: { state: 'closed', closedAt: NOW - 60 * DAY } } })
  const { put, age, h } = w
  put(`${L}/work/r1/x`, 40); age(`${L}/work/r1`, 40)
  put(`${L}/work/r2/x`, 40); put(`${L}/work/r2/y`, 1); age(`${L}/work/r2`, 40)
  h.du.set(`${L}/work/r1`, 4096)
  const text = await cleanupReport(h.host)
  expect(text).toContain('cleanup, a DRY RUN: nothing was removed. cleanup.auto true; no pass has run yet')
  expect(text).toContain('worktrees: 1 would go')
  expect(text).toContain('  GO   ~/.lean-agent/worktrees/acme/a (a)')
  expect(text).toContain('undo: the branch a is kept: git worktree add <path> <branch>')
  expect(text).toContain('  KEEP ~/.lean-agent/worktrees/acme/d (d): dirty: 1 files')
  expect(text).toContain('work: 1 would go (4 MB), 1 protected')
  expect(text).toContain('  KEEP ~/.lean-agent/work/r2: something in it was modified in the last 30 days')
  expect(text).toContain('cleanup would free')
  expect(text).toContain('One pass removes at most 10 worktrees, 20 other folders and 200 files in 60 s')
  expect(w.removedCalls()).toEqual([])
  expect(h.files.has(`${L}/logs/cleanup.jsonl`)).toBe(false)
  expect(h.files.has(`${L}/cleanup.json`)).toBe(false)
})

test('lean_doctor cleanup-run: only on a message the user typed ("cleanup now"); one order is one pass; it runs when cleanup.auto is false too, and a day\'s pass is then spent', async () => {
  const w = world({ config: { 'cleanup.auto': 'false' } })
  const { put, age, h } = w
  put(`${L}/work/r1/x`, 40); age(`${L}/work/r1`, 40)
  let r = await cleanupRunFix(h.host)
  expect(r.ok).toBe(false)
  expect(r.text).toContain('no message typed by you')
  expect(r.text).toContain('Nothing was removed')
  await say(w, 'what would cleanup now remove?')
  await say(w, "don't cleanup now")
  await say(w, 'cleanup now', 'plugin') // not typed by a human
  r = await cleanupRunFix(h.host)
  expect(r.ok).toBe(false)
  expect(w.removedCalls()).toEqual([])
  await say(w, 'cleanup now')
  r = await cleanupRunFix(h.host)
  expect(r.ok).toBe(true)
  expect(r.text).toMatch(/^cleaned .*1 old work entry/)
  expect(h.files.has(`${L}/work/r1/x`)).toBe(false)
  expect(w.log().find(x => x.cat === 'work')).toMatchObject({ mode: 'now' })
  expect(w.state()).toMatchObject({ firstAt: NOW, lastRun: NOW, last: { mode: 'now' } })
  put(`${L}/work/r5/x`, 40); age(`${L}/work/r5`, 40)
  expect((await cleanupRunFix(h.host)).ok).toBe(false) // the same words are spent
  expect(h.files.has(`${L}/work/r5/x`)).toBe(true)
})

test('a typed order is not spent while the running sessions are unknown: nothing is removed, the same words work a moment later', async () => {
  const w = world({ sessions: 'fail' })
  w.put(`${L}/work/r1/x`, 40); w.age(`${L}/work/r1`, 40)
  await say(w, 'cleanup now')
  let r = await cleanupRunFix(w.h.host)
  expect(r.ok).toBe(false)
  expect(r.text).toContain('the running sessions are unknown')
  expect(w.h.files.has(`${L}/work/r1/x`)).toBe(true)
  expect(w.state()).toBeNull()
  w.h.claude.handler = () => ({ exitCode: 0, stdout: '[]' })
  r = await cleanupRunFix(w.h.host)
  expect(r.ok).toBe(true)
  expect(w.h.files.has(`${L}/work/r1/x`)).toBe(false)
})

test('what the open threads name must be readable whole: a file that cannot be read, or more than 3000 thread folders, blocks the pass (nothing removed)', { timeoutMs: 20_000 }, async () => {
  const w = world({ threads: { t1: { state: 'open', text: 'x' } } })
  w.put(`${L}/work/r1/x`, 40); w.age(`${L}/work/r1`, 40)
  const real = w.h.host.fs.read
  w.h.host.fs.read = async (p: string) => { if (p.endsWith('/t1/notes.md')) throw new Error('EIO'); return real(p) }
  const plan = await buildPlan(w.h.host)
  expect(plan.blocked).toContain('cannot be read completely (t1/notes.md could not be read)')
  expect((await executePlan(w.h.host, plan, { mode: 'now' })).done).toEqual([])
  expect(w.h.files.has(`${L}/work/r1/x`)).toBe(true)
  w.h.host.fs.read = real
  for (let i = 0; i < 3001; i++) w.h.files.set(`${L}/threads/x${i}/thread.json`, JSON.stringify({ state: 'closed', closedAt: NOW - DAY }))
  expect((await buildPlan(w.h.host)).blocked).toContain('3002 thread folders (more than 3000)')
})

test('the day is spent before anything is removed: when cleanup.json cannot be written no pass runs; a typed order refuses and stays valid', async () => {
  const w = world()
  w.put(`${L}/work/r1/x`, 40); w.age(`${L}/work/r1`, 40)
  w.h.files.set(`${L}/cleanup.json`, JSON.stringify({ v: 1, firstAt: NOW - 5 * DAY, lastRun: NOW - 2 * DAY }))
  const real = w.h.host.fs.write
  w.h.host.fs.write = async (p: string, t: string) => { if (p.includes('cleanup.json')) throw new Error('read-only'); return real(p, t) }
  expect(await cleanupTick(w.h.host)).toEqual([])
  await say(w, 'cleanup now')
  const r = await cleanupRunFix(w.h.host)
  expect(r.ok).toBe(false)
  expect(r.text).toContain('cleanup.json cannot be written')
  expect(w.h.files.has(`${L}/work/r1/x`)).toBe(true)
  w.h.host.fs.write = real
  expect((await cleanupRunFix(w.h.host)).ok).toBe(true) // the same words still work
  expect(w.h.files.has(`${L}/work/r1/x`)).toBe(false)
})

test('the path guard fails closed: a file system that gives no real path for an entry removes nothing', async () => {
  const w = world()
  w.put(`${L}/work/r1/x`, 40); w.age(`${L}/work/r1`, 40)
  const real = w.h.host.fs.stat
  w.h.host.fs.stat = async (p: string, o?: any) => { const s = await real(p, o); return o?.resolve ? { ...s, realPath: undefined } : s }
  const plan = await buildPlan(w.h.host)
  expect(plan.cands).toEqual([])
  expect(prot(plan, 'work')).toEqual(['work/r1: the file system gave no real path for it'])
})

test('a big log is cut only when tail gives the whole newest half; cleanup.jsonl, the audit trail, is never cut', async () => {
  const w = world()
  w.put(`${L}/logs/big.jsonl`, 3, 'abcdefghi\n'.repeat(2_700_000))
  w.put(`${L}/logs/cleanup.jsonl`, 3, 'abcdefghi\n'.repeat(2_700_000))
  const plan = await buildPlan(w.h.host)
  expect(labels(plan, 'logs')).toEqual(['logs/big.jsonl'])
  const real = w.h.host.process.run
  w.h.host.process.run = async (argv: string[], init?: any) => { const r = await real(argv, init); return argv[0] === 'tail' ? { ...r, stdout: r.stdout.slice(0, 1_000_000) } : r } // a host that caps the output
  const res = await executePlan(w.h.host, plan, { mode: 'auto' })
  expect(res.done).toEqual([])
  expect(res.failed[0]!.why).toContain('not the whole newest half')
  expect(w.h.files.get(`${L}/logs/big.jsonl`)!.length).toBe(27_000_000)
})

// ---- the words ----------------------------------------------------------------------------------------------------------------------------------
test('the notice names what was cleaned in the user\'s words', () => {
  const cfg = CLEAN_DEFAULTS
  expect(phrases({ worktrees: 9, orphans: 3, logs: 4, deps: 4 }, cfg).join(', ')).toBe('9 worktrees (safe to prune, 7+ days idle), 3 orphan folders, dependencies of 4 idle worktrees, logs older than 30 days')
  expect(phrases({ worktrees: 1, deps: 1, scratch: 2, ledger: 1 }, cfg)).toEqual(['1 worktree (safe to prune, 7+ days idle)', 'dependencies of 1 idle worktree', '2 scratch folders (closed 30+ days ago, or review scratch)', '1 old ledger file compressed'])
  expect(phrases({}, cfg)).toEqual([])
  expect(wouldText({ cands: [{ cat: 'work', path: '', kind: 'dir', label: '', rule: '', undo: '', kb: 2_097_152 }], prot: [], recent: {}, cut: [], cfg, at: 0 })).toBe('cleanup would free 2.0 GB: 1 old work entry')
})
