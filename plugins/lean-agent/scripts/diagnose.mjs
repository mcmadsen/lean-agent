#!/usr/bin/env node
// lean-agent's own "why are the desk tools missing" check. Plain node, no dependencies, no mod, no lean_* tool and no model call: it reads
// files and runs `claude auth status` / `claude plugin list --json`, so it works in the very session that has no desk tools.
//   node <plugin root>/scripts/diagnose.mjs [--session <id>]
// The FIRST line of the output is one verdict (OLD-DESK, PLUGIN-DISABLED, LOGIN, PLUGIN-OLD, MOD-CRASHED, MOD-SLOW, MOD-UNLOADED, MOD-NEVER-LOADED,
// NOT-DESK-FOLDER, SETUP-MISSING or NO-CAUSE-FOUND) with the exact next step; the facts it rests on follow, in plain words. Read-only: it changes nothing.
// The MOD-* verdicts read what the mod left behind: ~/.lean-agent/heartbeat/<session>.json and ~/.lean-agent/logs/mod-errors.jsonl.
// Only records of THIS session written in the last 60 minutes count (1.0.43); older ones are one "history:" line, never a verdict.
// The doctor skill (skills/doctor/SKILL.md) runs it when `lean_doctor` is missing. This file is only the machine: the logic (collect, decide,
// render) is in diagnose-core.mjs, which hooks/diagnose.test.ts runs against an in-memory home.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { diagnose } from './diagnose-core.mjs'

export function nodeIo() {
  return {
    read: p => {
      try {
        return readFileSync(p, 'utf8')
      } catch {
        return null
      }
    },
    exists: p => existsSync(p),
    real: p => {
      try {
        return realpathSync(p)
      } catch {
        return p
      }
    },
    // the last-modified time (ms) of a file, 0 when it cannot be read
    mtime: p => {
      try {
        return statSync(p).mtimeMs
      } catch {
        return 0
      }
    },
    // the id of the newest session file (*.jsonl) of a project folder, or null
    newestSession: dir => {
      try {
        const rows = readdirSync(dir).filter(n => n.endsWith('.jsonl')).map(n => ({ n, t: statSync(join(dir, n)).mtimeMs }))
        rows.sort((a, b) => b.t - a.t)
        return rows[0] ? rows[0].n.replace(/\.jsonl$/, '') : null
      } catch {
        return null
      }
    },
    // { code, stdout, stderr }, or null when the program is not installed
    run: (argv, ms = 15_000) => {
      try {
        const stdout = execFileSync(argv[0], argv.slice(1), { encoding: 'utf8', timeout: ms, stdio: ['ignore', 'pipe', 'pipe'] })
        return { code: 0, stdout, stderr: '' }
      } catch (e) {
        if (e && e.code === 'ENOENT') return null
        return { code: typeof e?.status === 'number' ? e.status : 1, stdout: String(e?.stdout ?? ''), stderr: String(e?.stderr ?? e?.message ?? '') }
      }
    },
  }
}

function argOf(argv, name) {
  const i = argv.findIndex(a => a === name || a.startsWith(`${name}=`))
  if (i < 0) return ''
  return argv[i].includes('=') ? argv[i].slice(name.length + 1) : (argv[i + 1] ?? '')
}

const here = dirname(fileURLToPath(import.meta.url))
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const argv = process.argv.slice(2)
  const { lines } = diagnose({ io: nodeIo(), home: process.env.HOME || homedir(), cwd: process.cwd(), env: process.env, root: join(here, '..'), sid: argOf(argv, '--session'), platform: process.platform })
  console.log(lines.join('\n'))
}
