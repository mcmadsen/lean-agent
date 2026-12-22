// Background jobs (1.0.41, docs/jobs.md): the desk's mod does only O(milliseconds) of work per hook, tool call and timer. A heavy step (the worktree
// analysis, a prune, the cleanup, the selftest, the feedback export) runs OUTSIDE the mod as a detached node process (scripts/job.mjs) that
// writes ~/.lean-agent/jobs/<id>.json; the mod only starts it, reads its small progress file and tells the user when it finished.
// This file is plain functions over a `h` host object ({ fs: read / write / exists / list / stat, process: run, clock: now }): the mod passes its
// own host, scripts/job.mjs a node host (scripts/jobhost.mjs). No imports at all (the hooks import this file, and the engine bundles a hooks module
// from its own files). Files, all atomic (write a temp file, then `mv -f`):
//   jobs/<id>.json    the whole job: kind, args, started, pid, state, progress, partial lines, result, finished, error
//   jobs/current.json the pointer (always under 4 KB): the job that runs or ran last, with its progress: what the mod's cheap timer reads
//   jobs/lock-<g>.json { id, pid, at }: the job of group g that runs now (lock.json: up to 1.0.65, any job)
//   jobs/<id>.log     what the script printed (the reason when it did not start)
//   jobs/<id>.cancel  `lean_doctor job <id> cancel` asked it to stop (its runner reads it at each write and ends itself)
//   jobs/ended.json   the newest ends (id, kind, key, state, finished, error, headline): what the 15 s timer announces, whatever the pointer says now
const join = (...p) => p.join('/').replace(/\/{2,}/g, '/')

export const MAX_MINUTES = 15 // a job ends itself after this long (config jobs.maxMinutes)
export const FRESH_MS = 5 * 60_000 // a finished job's result is reused for this long
export const POINTER_MAX = 4096 // the pointer file the timer reads stays under this
export const START_GRACE_MS = 30_000 // a job that has no pid after this long did not start
export const PROGRESS_MS = 1_000 // the job writes its progress at most this often
export const BEAT_MS = 20_000 // a running job writes its file at least this often
export const STALE_MS = 120_000 // a running job silent this long shows "no sign of life" (never final by itself: a laptop that slept wakes it)
// 1.0.66: a job waits only for a running job of its own kind or of a group it shares, the state both write: wt (worktrees, branches, the registry, space.json), doctor (doctor-rows.json, setup files)
export const GROUPS = { worktrees: ['wt'], prune: ['wt'], cleanup: ['wt'], cleanrun: ['wt'], fix: ['wt', 'doctor'], check: ['doctor'] }
export const groupsOf = kind => [String(kind), ...(GROUPS[kind] ?? [])]
export const conflicts = (a, b) => groupsOf(a).some(g => groupsOf(b).includes(g))
export const KINDS = ['worktrees', 'prune', 'cleanup', 'selftest', 'export', 'index']
export const SILENT = ['index'] // jobs nobody needs to hear about (the live-thread index)
export const jobsDir = home => join(home, '.lean-agent', 'jobs')
export const jobFile = (home, id) => join(jobsDir(home), `${id}.json`)
export const jobLog = (home, id) => join(jobsDir(home), `${id}.log`)
export const pointerFile = home => join(jobsDir(home), 'current.json')
export const lockFile = (home, g) => join(jobsDir(home), g ? `lock-${g}.json` : 'lock.json')
export const ID_RE = /^j\d{1,9}$/
export const cancelFile = (home, id) => join(jobsDir(home), `${id}.cancel`)
export const endedFile = home => join(jobsDir(home), 'ended.json')

let seq = 0
async function atomic(h, path, text) {
  const tmp = `${path}.tmp-${++seq}-${Math.floor(Math.random() * 1e9).toString(36)}`
  await h.fs.write(tmp, text) // creates the folder
  const r = await h.process.run(['mv', '-f', tmp, path])
  if (r.exitCode !== 0) {
    await h.process.run(['rm', '-f', tmp])
    throw new Error(`atomic write to ${path} failed`)
  }
}
async function readJson(h, path) {
  try {
    const t = await h.fs.read(path)
    return typeof t === 'string' && t.trim() ? JSON.parse(t) : null
  } catch {
    return null
  }
}
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
// true / false, or null when this runtime has no way to ask (then a job counts as alive until it is older than its own deadline)
export const isAlive = (pid, h) => {
  if (!(pid > 0)) return false
  if (typeof h?.alive === 'function') return !!h.alive(pid)
  const kill = globalThis.process?.kill
  if (typeof kill !== 'function') return null
  try {
    kill.call(globalThis.process, pid, 0)
    return true
  } catch (e) {
    return e?.code === 'EPERM' // a process of another user is alive
  }
}

export const readJob = (h, home, id) => (ID_RE.test(id) ? readJson(h, jobFile(home, id)) : Promise.resolve(null))
export const readPointer = (h, home) => readJson(h, pointerFile(home))

// the ids that exist, newest first
export async function jobIds(h, home) {
  const rows = await h.fs.list(jobsDir(home)).catch(() => [])
  return rows
    .map(r => /^j(\d{1,9})\.json$/.exec(r.name))
    .filter(Boolean)
    .map(m => Number(m[1]))
    .sort((a, b) => b - a)
    .map(n => `j${n}`)
}

// what the job IS now: a job whose process is gone and that never finished is "interrupted" (a new session reads a file as it is, never "running" for good);
// a job that has no pid long after it was started did not start (node missing? see its log)
export function effective(job, now, h) {
  if (!job || typeof job !== 'object') return null
  const state = String(job.state ?? '')
  if (state === 'done' || state === 'error' || state === 'interrupted') return { ...job, state }
  if (!job.pid) {
    if (now - num(job.started) > START_GRACE_MS) return { ...job, state: 'error', error: job.error || `the job did not start within ${START_GRACE_MS / 1000} s (its log names the node: ~/.lean-agent/jobs/${job.id}.log)`, finished: job.finished ?? now }
    return { ...job, state: 'starting' }
  }
  const alive = isAlive(job.pid, h)
  // past its own deadline (plus a grace) a job is over whatever its pid says: after a reboot the pid may belong to an unrelated process
  const overdue = now - num(job.started) > (num(job.maxMinutes) || MAX_MINUTES) * 60_000 + 120_000
  if (alive === false || overdue) return { ...job, state: 'interrupted', error: job.error || 'the job process ended before it finished (killed, or the machine slept / restarted)', finished: job.finished ?? now }
  const quiet = job.beat ? now - num(job.updated || job.started) : 0
  return { ...job, state: 'running', ...(quiet > STALE_MS ? { silent: quiet } : {}) }
}

export const ageText = ms => {
  const s = Math.max(0, Math.round(ms / 1000))
  return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`
}
export const progressText = p => (p && num(p.total) > 0 ? `${num(p.done)} of ${num(p.total)}` : p && num(p.done) > 0 ? `${num(p.done)} done` : 'starting')
export const stepText = j => (j?.silent ? `no sign of life for ${ageText(j.silent)}` : j?.state === 'running' && progressText(j.progress) === 'starting' ? 'running' : progressText(j?.progress))
export const cancelHint = id => `to stop it: lean_doctor job ${id} cancel`

// ONE line for the pane's Health and the notice: "job j1 worktrees: 18 of 44 (2 min)"
export function jobLine(job, now) {
  if (!job) return ''
  const age = ageText((num(job.finished) || now) - num(job.started))
  if (job.state === 'done') return `job ${job.id} ${job.kind}: finished in ${age}${job.result?.headline || job.headline ? ` (${job.result?.headline || job.headline})` : ''}`
  if (job.state === 'error') return `job ${job.id} ${job.kind}: failed after ${age}: ${String(job.error ?? '').slice(0, 120)}`
  if (job.state === 'interrupted') return `job ${job.id} ${job.kind}: interrupted after ${age}${job.progress ? ` at ${progressText(job.progress)}` : ''}`
  return `job ${job.id} ${job.kind}: ${job.state === 'starting' ? 'starting' : stepText(job)} (${age})`
}

// the whole job as text for `lean_doctor job [id]`
export function jobText(job, now) {
  if (!job) return 'no such job'
  const head = jobLine(job, now)
  const rest = []
  if (job.state === 'done' && job.result?.text) rest.push(String(job.result.text))
  else {
    if (Array.isArray(job.partial) && job.partial.length) rest.push(`partial results (${job.partial.length}):`, ...job.partial.slice(-40))
    if (job.state === 'running' || job.state === 'starting') rest.push(`still running: ask again with: show job ${job.id}; ${cancelHint(job.id)}`)
    if (job.state === 'interrupted' || job.state === 'error') rest.push(`ask again for the whole analysis to run it from the start (what it found so far is above)`)
  }
  return [head, ...rest].join('\n')
}

// the list for `lean_doctor job` without an id
export async function jobListText(h, home, now, n = 8) {
  const ids = (await jobIds(h, home)).slice(0, n)
  if (!ids.length) return 'no jobs yet (a heavy step, such as the worktree analysis, starts one; ask: show the worktrees)'
  const lines = []
  for (const id of ids) lines.push(jobLine(effective(await readJob(h, home, id), now, h), now))
  return lines.join('\n')
}

// the newest finished job of a kind that is still fresh (and, with `key`, was started with the same arguments); undefined = none
export async function freshJob(h, home, kind, now, key) {
  let destructive = false // a prune or a cleanup pass (not a dry run) newer than the candidate: what it found may be gone
  for (const id of (await jobIds(h, home)).slice(0, 20)) {
    const j = await readJob(h, home, id)
    if (!j) continue
    if (j.kind === 'prune' || (j.kind === 'cleanup' && j.key !== 'dry')) {
      if (j.kind !== kind || j.key !== key) destructive = true
      continue
    }
    if (j.kind !== kind) continue
    if (j.state !== 'done') continue
    if (key !== undefined && j.key !== key) continue
    if (destructive) return undefined
    const age = now - num(j.finished)
    return age >= 0 && age < FRESH_MS ? j : undefined // (the newest of the kind decides: an older one is never fresher)
  }
  return undefined
}
// the newest finished job of a kind, however old (for a row that says "from j3, 2 h ago")
export async function lastDone(h, home, kind) {
  for (const id of (await jobIds(h, home)).slice(0, 30)) {
    const j = await readJob(h, home, id)
    if (j && j.kind === kind && j.state === 'done') return j
  }
  return undefined
}

// a job that runs now and that a job of `kind` must wait for (conflicts), or null: the jobs named by its groups' locks (any age), and the newest 8 (a start has no lock yet)
export async function running(h, home, now, kind) {
  const locked = []
  for (const g of ['', ...groupsOf(kind)]) locked.push((await readJson(h, lockFile(home, g)))?.id)
  for (const id of new Set([...locked.filter(x => ID_RE.test(String(x))), ...(await jobIds(h, home)).slice(0, 8)])) {
    const j = effective(await readJob(h, home, id), now, h)
    if (j && (j.state === 'running' || j.state === 'starting') && conflicts(kind, j.kind)) return j
  }
  return null
}

// `lean_doctor job j1 cancel`: writes the cancel mark (the runner ends itself at its next write, within BEAT_MS), stops the runner's children and the runner when `ps` shows
// that pid still runs this job's script, and marks the job failed and frees its locks only when no runner can be left (gone, or never started); else it says so
export async function cancelJob(h, home, id, now) {
  const raw = await readJob(h, home, id)
  const j = effective(raw, now, h)
  if (!j) return `no job ${id} (no name lists the newest jobs)`
  if (j.state !== 'running' && j.state !== 'starting') return `job ${id} is not running (${j.state}): nothing to cancel`
  const run = a => h.process.run(a, { timeoutMs: 2_000 }).catch(() => null)
  await atomic(h, cancelFile(home, id), `${now}\n`)
  const mine = async () => {
    const ps = await run(['ps', '-ww', '-o', 'command=', '-p', String(j.pid)])
    return ps?.exitCode === 0 ? /job\.mjs/.test(ps.stdout) && ps.stdout.includes(` ${id} `) : ps?.exitCode === 1 && !ps.stdout.trim() ? false : null // (null: cannot tell)
  }
  let left = j.pid > 0 ? await mine() : false
  if (left) {
    await run(['pkill', '-TERM', '-P', String(j.pid)]) // (its git / rm children first: TERM to node alone leaves them)
    await run(['kill', '-TERM', String(j.pid)])
    await run(['sleep', '1'])
    left = await mine()
  }
  if (left !== false) return `job ${id}: asked to stop, ${left ? `its process ${j.pid} still runs` : `its process ${j.pid} could not be checked`}: it ends itself at its next write (within ${BEAT_MS / 1000} s) and frees its locks then; ask: show job ${id}`
  const failed = { ...raw, state: 'error', error: `cancelled by you (lean_doctor job ${id} cancel)${j.pid ? `; its process ${j.pid} is gone` : ''}`, finished: now }
  await atomic(h, jobFile(home, id), JSON.stringify(failed) + '\n')
  if ((await readPointer(h, home))?.id === id) await atomic(h, pointerFile(home), JSON.stringify(pointerOf(failed)) + '\n')
  for (const g of ['', ...groupsOf(j.kind)]) if ((await readJson(h, lockFile(home, g)))?.id === id) await run(['rm', '-f', lockFile(home, g)])
  await noteEnded(h, home, failed)
  return jobLine(failed, now)
}

// one row of jobs/ended.json (the newest 12); read again once, so two jobs that end together both stay
export async function noteEnded(h, home, job) {
  const row = { id: job.id, kind: job.kind, key: job.key ?? '', state: job.state, started: job.started, finished: job.finished, ...(job.error ? { error: String(job.error).slice(0, 200) } : {}), ...(job.result?.headline ? { headline: String(job.result.headline).slice(0, 120) } : {}) }
  for (let i = 0; i < 2; i++) {
    const rows = await readJson(h, endedFile(home))
    const list = Array.isArray(rows) ? rows : []
    if (i && list.some(r => r?.id === job.id)) return
    await atomic(h, endedFile(home), JSON.stringify([...list.filter(r => r?.id !== job.id), row].slice(-12)) + '\n').catch(() => undefined)
  }
}

// the argv that starts the script detached and returns at once: `sh -c 'log=$1; shift; nice -n 10 "$@" >"$log" 2>&1 </dev/null &' sh <log> node <script> <args>`
export const startArgv = (o) => ['sh', '-c', 'log=$1; shift; nice -n 10 "$@" >"$log" 2>&1 </dev/null &', 'sh', o.log, o.node || 'node', o.script, ...o.args]

// Starts a job for the mod: one at a time. Returns { id, started: true } or { id, started: false, why, job } for the job that already runs.
let startChain = Promise.resolve()
// one start at a time in this process (two asks in flight must not both see 'nothing runs' and take the same id)
export function startJob(h, o) {
  const run = startChain.then(() => startOne(h, o))
  startChain = run.catch(() => undefined)
  return run
}
async function startOne(h, o) {
  const now = num(await h.clock.now())
  const cur = await running(h, o.home, now, o.kind)
  if (cur) return { id: cur.id, started: false, same: cur.kind === o.kind && cur.key === (o.key ?? ''), job: cur, why: `job ${cur.id} (${cur.kind}) is still running: ${stepText(cur)}` }
  const next = Number((await jobIds(h, o.home))[0]?.slice(1) || 0) + 1
  const id = `j${next}`
  const job = { id, kind: o.kind, key: o.key ?? '', args: o.args ?? {}, started: now, state: 'starting', progress: { done: 0, total: 0 }, version: o.version ?? '', maxMinutes: o.maxMinutes ?? MAX_MINUTES }
  await atomic(h, jobFile(o.home, id), JSON.stringify(job) + '\n')
  await atomic(h, pointerFile(o.home), JSON.stringify(pointerOf(job)) + '\n')
  const argsFile = join(jobsDir(o.home), `${id}.args.json`)
  await atomic(h, argsFile, JSON.stringify({ ...(o.args ?? {}), root: o.root, version: o.version ?? '' }) + '\n')
  // o.refuse (1.0.63, no node new enough): a failed job, so the timers' backoff, the notice and the Health card see it
  const r = o.refuse ? { exitCode: 1 } : await h.process.run(startArgv({ log: jobLog(o.home, id), node: o.node, script: join(o.root, 'scripts', 'job.mjs'), args: [o.kind, id, '--home', o.home, '--args', argsFile] }), { timeoutMs: 2_000 })
  if (r.exitCode !== 0) {
    const failed = { ...job, state: 'error', error: o.refuse || `could not start the job script (${String(r.stderr ?? '').slice(0, 100)})`, finished: now }
    await atomic(h, jobFile(o.home, id), JSON.stringify(failed) + '\n')
    await atomic(h, pointerFile(o.home), JSON.stringify(pointerOf(failed)) + '\n')
    await noteEnded(h, o.home, failed)
    return { id, started: false, why: failed.error, job: failed }
  }
  return { id, started: true, job }
}

// the pointer: small, whatever the job holds (never the partial lines or the result)
export function pointerOf(job) {
  const p = { id: job.id, kind: job.kind, state: job.state, started: job.started, pid: job.pid ?? 0, maxMinutes: job.maxMinutes ?? MAX_MINUTES, progress: job.progress ?? { done: 0, total: 0 }, updated: job.updated ?? job.started }
  if (job.beat) p.beat = job.beat
  if (job.key) p.key = String(job.key).slice(0, 40) // (a job the pane's own timer started is silent: bgjob.ts quiet)
  if (job.finished) p.finished = job.finished
  if (job.error) p.error = String(job.error).slice(0, 200)
  if (job.result?.headline) p.headline = String(job.result.headline).slice(0, 200)
  return p
}

// ---- the job side (scripts/job.mjs) ----------------------------------------------------------------------------------------------------------
// Runs `work(ctx)` as job `id`: takes the lock (a live pid of another job: refuses), records pid and progress (at most once per PROGRESS_MS), ends itself after
// maxMinutes, and always leaves the file finished: done with the result, or error. ctx: { progress(done, total, label?), partial(line), home, args, now() }.
// Returns the final job object. Never throws.
export async function runJob(h, o) {
  const clock = async () => num(await h.clock.now())
  const started = await clock()
  const prev = (await readJob(h, o.home, o.id)) ?? { id: o.id, kind: o.kind, args: o.args ?? {}, started, key: o.key ?? '' }
  if (prev.state === 'error' || (await h.fs.exists(cancelFile(o.home, o.id)).catch(() => false))) return prev // (cancelled before it started)
  let job = { ...prev, state: 'running', pid: o.pid, beat: BEAT_MS, started: prev.started ?? started, updated: started, progress: prev.progress ?? { done: 0, total: 0 }, partial: [] }
  let lastWrite = 0
  let stop
  const stopped = new Promise(r => (stop = r))
  let chain = Promise.resolve() // (one write at a time: a heartbeat never lands after the end)
  const save = force => (chain = chain.then(() => saveNow(force)).catch(() => undefined))
  const saveNow = async force => {
    const now = await clock()
    if (!force && now - lastWrite < PROGRESS_MS) return
    lastWrite = now
    job.updated = now
    if (job.state === 'running' && (await h.fs.exists(cancelFile(o.home, o.id)).catch(() => false))) return stop({ cancel: true }) // (never written over: the end below writes the cancel)
    await atomic(h, jobFile(o.home, o.id), JSON.stringify(job) + '\n').catch(() => undefined)
    await atomic(h, pointerFile(o.home), JSON.stringify(pointerOf(job)) + '\n').catch(() => undefined)
  }
  const locks = ['', ...groupsOf(o.kind)].map(g => lockFile(o.home, g))
  for (const f of locks) {
    const lock = await readJson(h, f)
    const lockLive = lock && lock.pid !== o.pid && lock.id !== o.id && isAlive(lock.pid, h) !== false && num(started) - num(lock.at) < ((num(o.maxMinutes) || MAX_MINUTES) * 60_000 + 120_000) // (an old lock is a pid that was reused)
    if (lockLive) {
      job = { ...job, state: 'error', error: `another job runs (${lock.id}, pid ${lock.pid}): not started`, finished: await clock() }
      await save(true)
      return job
    }
  }
  for (const f of locks.slice(1)) await atomic(h, f, JSON.stringify({ id: o.id, pid: o.pid, at: started }) + '\n').catch(() => undefined)
  await save(true)
  const beat = typeof setInterval === 'function' ? setInterval(() => save(true), BEAT_MS) : undefined
  beat?.unref?.()
  const ctx = {
    home: o.home,
    args: o.args ?? {},
    now: clock,
    progress: async (done, total, label) => {
      const first = !num(job.progress.total) && num(total) > 0 // (written at once: a job whose first step is long never reads "starting")
      job.progress = { done, total, ...(label ? { label: String(label).slice(0, 80) } : {}) }
      await save(first)
    },
    partial: async line => {
      job.partial = [...job.partial, String(line).slice(0, 300)].slice(-200)
      await save(false)
    },
  }
  const limit = num(o.limitMs) > 0 ? num(o.limitMs) : Math.max(0.05, num(o.maxMinutes) || MAX_MINUTES) * 60_000 // (limitMs: a spec)
  let timer
  const deadline = new Promise(res => {
    timer = setTimeout(() => res({ deadline: true }), limit)
    timer?.unref?.()
  })
  try {
    const out = await Promise.race([Promise.resolve().then(() => o.work(ctx)), deadline, stopped])
    if (out?.cancel) job = { ...job, state: 'error', error: `cancelled by you (lean_doctor job ${o.id} cancel)`, finished: await clock() }
    else if (out && out.deadline === true) job = { ...job, state: 'error', error: `stopped by its own deadline after ${Math.round(limit / 60_000)} min (config jobs.maxMinutes); what it found is in the partial results`, finished: await clock() }
    else job = { ...job, state: 'done', result: out ?? {}, finished: await clock() }
  } catch (e) {
    job = { ...job, state: 'error', error: String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 300), finished: await clock() }
  } finally {
    clearTimeout(timer)
    if (beat) clearInterval(beat)
  }
  await save(true)
  for (const f of locks.slice(1)) if ((await readJson(h, f))?.id === o.id) await h.process.run(['rm', '-f', f]).catch(() => undefined)
  await noteEnded(h, o.home, job)
  return job
}

// removes the finished jobs' files beyond the newest `keep` (the job script calls it when it ends; no scan in the mod)
export async function pruneJobs(h, home, keep = 30) {
  const ids = (await jobIds(h, home)).slice(keep)
  for (const id of ids) await h.process.run(['rm', '-f', jobFile(home, id), jobLog(home, id), join(jobsDir(home), `${id}.args.json`), cancelFile(home, id)]).catch(() => undefined)
  return ids.length
}

// the newest job of a kind when it ended badly (error or interrupted) less than `withinMs` ago: a timer does not start the same kind again and again (backoff)
export async function recentFailure(h, home, kind, now, withinMs) {
  for (const id of (await jobIds(h, home)).slice(0, 10)) {
    const j = effective(await readJob(h, home, id), now, h)
    if (!j || j.kind !== kind) continue
    if ((j.state === 'error' || j.state === 'interrupted') && now - num(j.finished) < withinMs) return j
    return undefined // the newest of the kind decides
  }
  return undefined
}
