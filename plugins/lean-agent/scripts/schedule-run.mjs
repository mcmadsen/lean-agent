#!/usr/bin/env node
// Runs ONE scheduled script (docs/schedule.md). Started detached by the desk's schedule tick; needs no mod and no model.
//   node schedule-run.mjs <spec.json>
// The spec (written by the mod): { id, name, cmd, cwd?, env, timeoutMs, args, out } . `env` is the WHOLE environment of the run (nothing is inherited).
// The result is written atomically to `out` (the run record: start / end, exit code, duration, args, capped tails of stdout and stderr, the report path
// the script printed, if it printed one). A killed run (timeout) has exit null and timedOut true.
import { spawn } from 'node:child_process'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { notFoundText, runCommand } from './schedule-core.mjs'

const specFile = process.argv[2]
if (!specFile) process.exit(2)
const spec = JSON.parse(readFileSync(specFile, 'utf8'))
const io = {
  now: () => Date.now(),
  setTimer: (f, ms) => setTimeout(f, ms),
  clearTimer: t => clearTimeout(t),
  // a process group of its own, so the timeout kills the script's children too
  spawn: (cmd, o) => {
    const c = spawn('/bin/sh', ['-c', cmd], { env: o.env, cwd: o.cwd || undefined, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const kill = c.kill.bind(c)
    c.kill = sig => { try { process.kill(-c.pid, sig) } catch { kill(sig) } }
    return c
  },
}
const rec = await runCommand(io, spec)
// a command the minimal PATH does not have, or a start that failed: named, with the PATH used and the fix (never a bare "exit 127" / "exit null")
const reason = rec.ok ? null : notFoundText({ ...rec, cmd: spec.cmd, cwd: spec.cwd }, spec.env?.PATH, spec.name)
if (reason) rec.reason = reason
const tmp = `${spec.out}.tmp${process.pid}`
writeFileSync(tmp, JSON.stringify({ id: spec.id, ...rec }, null, 2) + '\n')
renameSync(tmp, spec.out)
