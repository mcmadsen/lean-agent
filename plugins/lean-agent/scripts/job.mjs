#!/usr/bin/env node
// A lean-agent background job (docs/jobs.md): the start of every job (worktrees, cleanup, selftest, export, doctor check and fix, PR check, ...).
//   node job.mjs <kind> <id> --home <home> --args <args.json>
// This file is the Node version guard (1.0.63): plain syntax and no static import, so an old node runs it and says why instead of a SyntaxError
// (Node 16 cannot even load `import { register } from 'node:module'`). Its first line in the job log names the node; on Node older than 22.6 it
// marks the job failed at once (job file and pointer) with the fix; else it runs the job (scripts/job-main.mjs).
const v = process.versions.node
const [a, b] = v.split('.').map(Number)
const argv = process.argv.slice(2)
const at = n => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined }
if (process.env.LEAN_JOB_REEXEC !== '1') console.log(`lean-agent job ${argv[0] ?? ''} ${argv[1] ?? ''}: node v${v} at ${process.execPath}`)
if (a > 22 || (a === 22 && b >= 6)) await import('./job-main.mjs')
else {
  const msg = `lean-agent jobs need Node >= 22.6 (this is v${v} at ${process.execPath}): lean_config set jobs.node <absolute path of a node 22.18+>, or put a newer Node first on the PATH`
  console.error(msg)
  const home = at('home') || process.env.HOME || ''
  try {
    const fs = await import('node:fs')
    const c = await import('./bgjob-core.mjs')
    if (home && c.ID_RE.test(argv[1] ?? '')) {
      const f = c.jobFile(home, argv[1])
      let j = {}
      try { j = JSON.parse(fs.readFileSync(f, 'utf8')) } catch {}
      j = { id: argv[1], kind: argv[0], started: Date.now(), ...j, state: 'error', error: msg, finished: Date.now() }
      let ptr = null
      try { ptr = JSON.parse(fs.readFileSync(c.pointerFile(home), 'utf8')) } catch {}
      for (const [p, t] of ptr?.id === argv[1] ? [[f, j], [c.pointerFile(home), c.pointerOf(j)]] : [[f, j]]) { fs.writeFileSync(`${p}.tmp${process.pid}`, JSON.stringify(t) + '\n'); fs.renameSync(`${p}.tmp${process.pid}`, p) }
    }
  } catch {}
  process.exit(1)
}
