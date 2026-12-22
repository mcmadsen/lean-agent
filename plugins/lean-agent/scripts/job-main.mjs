// A lean-agent background job (docs/jobs.md), started by scripts/job.mjs (the Node version guard): the heavy steps the desk's mod must never run itself. The mod starts this script detached (low priority) and returns at
// once; the script writes ~/.lean-agent/jobs/<id>.json (progress, partial results, the result) and ends. It needs no mod: it loads the mod's own analysis modules
// (hooks/*.ts) through node's type stripping and a node host, and keeps working when the mod unloads or the session ends.
//   node job.mjs <kind> <id> --home <home> --args <args.json>     kinds: worktrees, prune, cleanup, cleanscan, cleanrun, selftest, export
// Needs node 22.18+ (type stripping on by default) or 22.6+ (this script restarts itself with --experimental-strip-types). It ends itself after config
// jobs.maxMinutes (default 15) and never runs beside a job that writes the same state (jobs/lock-<group>.json names the pid that does: GROUPS in bgjob-core.mjs).
import { spawnSync } from 'node:child_process'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { register } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { MAX_MINUTES, groupsOf, jobFile, lockFile, noteEnded, pointerFile, pointerOf, pruneJobs, runJob } from './bgjob-core.mjs'
import { nodeHost } from './jobhost.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const flag = name => {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}
const [kind, id] = argv
const home = flag('home') || process.env.HOME || ''

// older node: run again with the flag (once)
if (!process.features.typescript && !process.execArgv.includes('--experimental-strip-types') && process.env.LEAN_JOB_REEXEC !== '1') {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', join(here, 'job.mjs'), ...argv], { stdio: 'inherit', env: { ...process.env, LEAN_JOB_REEXEC: '1' } })
  process.exit(r.status ?? 1)
}
delete process.env.LEAN_JOB_REEXEC // (read once: never passed on to what the job runs)

const readJson = p => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'))
  } catch {
    return null
  }
}

async function main() {
  if (!kind || !/^j\d+$/.test(id ?? '') || !home) {
    console.error('usage: node job.mjs <kind> <id> --home <home> --args <args.json>')
    process.exit(2)
  }
  const args = readJson(flag('args') || '') ?? {}
  const cfg = readJson(join(home, '.lean-agent', 'config.json')) ?? {}
  const mins = Number(cfg?.jobs?.maxMinutes ?? cfg?.['jobs.maxMinutes'])
  const maxMinutes = Number.isFinite(mins) && mins >= 1 ? mins : MAX_MINUTES
  const h = nodeHost(home)
  let work
  try {
    register(pathToFileURL(join(here, 'job-loader.mjs')).href)
    const mod = await import(pathToFileURL(join(here, '..', 'hooks', 'jobwork.ts')).href)
    work = mod.WORK[kind]
  } catch (e) {
    const prev = readJson(jobFile(home, id)) ?? { id, kind, started: Date.now() }
    const msg = `the job could not load the analysis code (${String(e?.message ?? e).split('\n')[0].slice(0, 160)}); node ${process.version} needs type stripping: node 22.18 or newer`
    await h.fs.write(jobFile(home, id), JSON.stringify({ ...prev, state: 'error', error: msg, finished: Date.now() }) + '\n')
    console.error(msg)
    process.exit(1)
  }
  if (!work) {
    console.error(`unknown job kind ${kind}`)
    process.exit(2)
  }
  // 1.0.66: the work waits for nothing any more (no result, no error): node would end silently and leave the job "running"; it is marked failed here
  process.once('beforeExit', () => {
    const j = readJson(jobFile(home, id))
    if (!j || j.state !== 'running' || j.pid !== process.pid) return
    const put = (p, v) => (writeFileSync(`${p}.x${process.pid}`, JSON.stringify(v) + '\n'), renameSync(`${p}.x${process.pid}`, p))
    const f = { ...j, state: 'error', error: 'the job stopped without a result (its work waited for nothing that could finish)', finished: Date.now() }
    put(jobFile(home, id), f)
    if (readJson(pointerFile(home))?.id === id) put(pointerFile(home), pointerOf(f))
    for (const g of groupsOf(kind)) if (readJson(lockFile(home, g))?.id === id) rmSync(lockFile(home, g), { force: true })
    noteEnded(h, home, f).finally(() => process.exit(1))
  })
  const job = await runJob(h, { home, id, kind, pid: process.pid, maxMinutes, args, work: ctx => work(h, ctx, args) })
  await pruneJobs(h, home).catch(() => undefined)
  process.exit(job.state === 'done' ? 0 : 1)
}
main()
