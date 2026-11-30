import { expect, test } from 'claude-code/testing'
import { CLEAN_DEFAULTS, CLEAN_KEYS, asksCleanup, cleanupConfig, guard, liveCorpus, refers, touched } from './cleanuprules'
import { REGISTRY } from './configkeys'
import { DAY, L, NOW, world } from './cleanworld'

// ---- config -------------------------------------------------------------------------------------------------------------------------------------
test('the defaults: automatic, worktrees 7 days, dependencies 14, logs 30 (cap 20 MB), scratch 30, runs 14, output 7, backups 14, ledgers 30, closed threads 60', async () => {
  const w = world()
  const c = await cleanupConfig(w.h.host, '/h')
  expect(c).toEqual({ auto: 'on', worktreeDays: 7, depsDays: 14, logDays: 30, logMaxMB: 20, scratchDays: 30, workDays: 30, benchDays: 30, runsDays: 14, toolsDays: 60, outputDays: 7, backupDays: 14, ledgerArchiveDays: 30, mapsDays: 30, threadsClosedDays: 60 })
  expect(c).toEqual(CLEAN_DEFAULTS)
})

test('flat and nested spellings; 0 is never; a bad number keeps the default; auto: true, ask, false (boolean or text)', async () => {
  const w = world({ config: { 'cleanup.worktreeDays': 3, cleanup: { logDays: 0, depsDays: -4, runsDays: 'x', outputDays: 2.9 } } })
  const c = await cleanupConfig(w.h.host, '/h')
  expect([c.worktreeDays, c.logDays, c.depsDays, c.runsDays, c.outputDays]).toEqual([3, 0, 14, 14, 2])
  for (const [v, want] of [[true, 'on'], ['true', 'on'], ['ask', 'ask'], [false, 'off'], ['false', 'off'], ['off', 'off'], ['nonsense', 'on']] as const) {
    const x = world({ config: { 'cleanup.auto': v } })
    expect([v, (await cleanupConfig(x.h.host, '/h')).auto]).toEqual([v, want])
  }
  const n = world({ config: { cleanup: { auto: false } } })
  expect((await cleanupConfig(n.h.host, '/h')).auto).toBe('off')
})

test('every cleanup key is registered with the default the code uses (and cleanup.auto is one of true / ask / false)', () => {
  const reg = new Map(REGISTRY.map(e => [e.key, e]))
  for (const k of CLEAN_KEYS) expect([k, reg.get(`cleanup.${k}`)?.default]).toEqual([k, CLEAN_DEFAULTS[k]])
  expect(reg.get('cleanup.auto')).toMatchObject({ default: 'true', values: ['true', 'ask', 'false'] })
})

// ---- the path guard -----------------------------------------------------------------------------------------------------------------------------
test('guard: a plain path inside a folder the cleanup may touch is accepted; everything else is refused with its reason', async () => {
  const w = world()
  const { h, put } = w
  put(`${L}/work/r1/a.txt`, 40)
  put(`${L}/memory/notes.jsonl`, 40)
  put(`${L}/ledger.jsonl`, 40)
  put(`${L}/ledger-2026-09.jsonl`, 40)
  put('/other/x', 40)
  expect(await guard(h.host, '/h', `${L}/work/r1`)).toEqual({ ok: true, real: `${L}/work/r1` })
  expect(await guard(h.host, '/h', `${L}/ledger-2026-09.jsonl`)).toMatchObject({ ok: true })
  const why = async (p: string) => ((await guard(h.host, '/h', p)) as any).why
  expect(await why(`${L}/work/../memory/notes.jsonl`)).toContain('not a plain absolute path')
  expect(await why('work/r1')).toContain('not a plain absolute path')
  expect(await why(`${L}/work//r1`)).toContain('not a plain absolute path')
  expect(await why(`${L}/work/r1\n`)).toContain('not a plain absolute path')
  expect(await why('/other/x')).toBe('outside ~/.lean-agent')
  expect(await why(`${L}/memory/notes.jsonl`)).toBe('not a folder the cleanup may touch')
  expect(await why(`${L}/ledger.jsonl`)).toBe('not a folder the cleanup may touch') // the current ledger
  expect(await why(`${L}/work`)).not.toBe('outside ~/.lean-agent') // (the folder itself exists only as a name here)
  expect(await why(L)).toBe('outside ~/.lean-agent')
  expect(await why(`${L}/work/gone`)).toBe('it is gone already')
})

test('guard: a symbolic link, a link inside the path, another device and an unknown device are refused', async () => {
  const w = world()
  const { h, put } = w
  put(`${L}/work/r1/a.txt`, 40)
  put('/elsewhere/data/a.txt', 40)
  h.links.set(`${L}/work/lnk`, '/elsewhere/data') // work/lnk -> /elsewhere/data
  h.links.set(`${L}/bench`, '/elsewhere') // the folder itself is a link
  expect(((await guard(h.host, '/h', `${L}/work/lnk`)) as any).why).toBe('it is a symbolic link')
  expect(((await guard(h.host, '/h', `${L}/bench/data`)) as any).why).toContain('a link inside the path')
  h.devices.set(`${L}/work/r1`, 7)
  expect(((await guard(h.host, '/h', `${L}/work/r1`)) as any).why).toBe('it is on another device')
  // no answer from `stat` at all (neither the GNU nor the BSD form): refused, never guessed
  const y = world()
  y.put(`${L}/work/r3/a.txt`, 40)
  const real = y.h.host.process.run
  y.h.host.process.run = async (argv: string[], init?: any) => (argv[0] === 'stat' ? { exitCode: 1, stdout: '', stderr: 'no' } : real(argv, init))
  expect(((await guard(y.h.host, '/h', `${L}/work/r3`)) as any).why).toBe('its device is unknown')
})

// ---- nothing modified lately --------------------------------------------------------------------------------------------------------------------
test('touched: a file by its mtime, a folder by its own mtime and by what is inside; an unknown mtime counts as touched; the floor is one day', async () => {
  const w = world()
  const { h, put, age } = w
  put(`${L}/work/old/a.txt`, 40)
  age(`${L}/work/old`, 40)
  put(`${L}/work/mixed/a.txt`, 40)
  put(`${L}/work/mixed/b.txt`, 2) // modified two days ago, inside an old folder
  age(`${L}/work/mixed`, 40)
  put(`${L}/work/fresh.txt`, 0.5)
  put(`${L}/work/nomtime.txt`, 0)
  h.mtimes.delete(`${L}/work/nomtime.txt`)
  expect(await touched(h.host, `${L}/work/old`, true, 30)).toBe(false)
  expect(await touched(h.host, `${L}/work/mixed`, true, 30)).toBe(true) // b.txt is within 30 days
  expect(await touched(h.host, `${L}/work/mixed`, true, 1)).toBe(false) // ... but not within one
  expect(await touched(h.host, `${L}/work/fresh.txt`, false, 0)).toBe(true) // days 0 still means 24 hours
  expect(await touched(h.host, `${L}/work/nomtime.txt`, false, 30)).toBe(true)
  expect(await touched(h.host, `${L}/work/missing`, true, 30)).toBe(true)
  // a `find` that does not answer: touched
  const real = h.host.process.run
  h.host.process.run = async (argv: string[], init?: any) => (argv[0] === 'find' ? { exitCode: 1, stdout: '', stderr: 'timeout' } : real(argv, init))
  expect(await touched(h.host, `${L}/work/old`, true, 30)).toBe(true)
})

// ---- what an open thread names ------------------------------------------------------------------------------------------------------------------
test('an open, parked, closing or unreadable thread protects the paths its files name; a closed thread does not', async () => {
  const w = world({ threads: { t1: { state: 'open', text: `see ${L}/work/r1 and the ~/.lean-agent/bench/b2 folder` }, t2: { state: 'closed', closedAt: NOW - 90 * DAY, text: `${L}/work/r9` }, t3: 'parked', t4: 'closing' } })
  w.h.files.set(`${L}/threads/t5/thread.json`, '{ not json')
  w.h.files.set(`${L}/threads/t5/notes.md`, `the handover keeps ${L}/maps/m5`)
  w.h.files.set(`${L}/desk/handover.md`, `read ${L}/tools/t7 first`)
  const c = await liveCorpus(w.h.host, '/h')
  expect([...c.live].sort()).toEqual(['t1', 't3', 't4'])
  expect([...c.unknown]).toEqual(['t5'])
  expect(c.closed.get('t2')).toBe(NOW - 90 * DAY)
  for (const p of [`${L}/work/r1`, `${L}/bench/b2`, `${L}/maps/m5`, `${L}/tools/t7`]) expect([p, refers(c, '/h', p)]).toEqual([p, true])
  expect(refers(c, '/h', `${L}/work/r9`)).toBe(false) // only a closed thread says it
  expect(refers(c, '/h', `${L}/work/r2`)).toBe(false)
})

// ---- the typed order ----------------------------------------------------------------------------------------------------------------------------
test('asksCleanup: an order is "cleanup now" and its plain variants; a question, a negation, a "later" or another topic is none', () => {
  for (const t of ['cleanup now', 'Cleanup now.', "'cleanup now'", 'please clean up now', 'run the cleanup', 'Run the cleanup now', 'do the lean-agent cleanup', 'ok, go ahead and cleanup now', 'can you run the cleanup?', 'lean_doctor cleanup-run', 'please run lean_doctor cleanup-run']) expect([t, asksCleanup(t)]).toEqual([t, true])
  for (const t of ['what would the cleanup now free?', "don't cleanup now", 'do not run the cleanup', 'cleanup later', 'not now, cleanup', 'show me what the cleanup would remove', 'is the cleanup now running?', 'the cleanup now is on', 'prune the worktrees', 'never lean_doctor cleanup-run', 'cleanup', 'what does lean_doctor cleanup-run do?', 'first show what lean_doctor cleanup-run would remove', 'is lean_doctor cleanup-run safe?', 'how does lean_doctor cleanup-run decide']) expect([t, asksCleanup(t)]).toEqual([t, false])
})
