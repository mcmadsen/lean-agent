#!/usr/bin/env node
// Resume the threads a machine restart killed (docs/boot-resume.md). Plain node, no mod, no model. The decision is bootresume-core.mjs, the same code the
// desk's tick uses, so `--dry-run` prints what the desk would do.
//   node <plugin root>/scripts/resume-failed.mjs [--dry-run] [--home <dir>]
// Without --dry-run it resumes what the plan says (full session id, no other flag, from the thread's folder; `claude stop` first when a process lingers;
// the "backgrounded" line is the confirmation) and appends one line per resume to ~/.lean-agent/bootresume-manual.jsonl (the desk counts it as a try).
// The desk's own marks (tries, "the user stopped it") are kept in the mod's store; this script reads their copy threads/tN/bootresume.json (information
// the desk wrote: it can only hold a thread back) and applies the same limits (config threads.bootResume*).
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { run } from './resume-failed-core.mjs'

export function nodeIo(home = homedir()) {
  const claude = (args, cwd) => execFileSync('claude', args, { encoding: 'utf8', cwd, timeout: 120_000 })
  return {
    home, now: Date.now(),
    json: (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return d } },
    jsonl: p => { try { return readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) } catch { return [] } },
    list: p => { try { return readdirSync(p) } catch { return [] } },
    uptime: () => { try { return readFileSync('/proc/uptime', 'utf8') } catch { return '' } },
    agents: () => {
      try {
        const v = JSON.parse(claude(['agents', '--json', '--all']))
        const l = Array.isArray(v) ? v : v?.agents ?? v?.sessions ?? v?.items ?? []
        return l.filter(r => r && typeof r === 'object').map(r => ({ sid: String(r.sessionId ?? r.session_id ?? r.sid ?? ''), id: String(r.id ?? ''), state: String(r.state ?? ''), pid: Number(r.pid) || 0, waitingFor: r.waitingFor ? String(r.waitingFor) : '' }))
      } catch { return null }
    },
    exec: claude,
    write: (p, t) => writeFileSync(p, t), // (in place: the file keeps its mode)
    append: (p, t) => appendFileSync(p, t),
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const a = process.argv.slice(2)
  const hi = a.indexOf('--home')
  const r = run(nodeIo(hi >= 0 ? a[hi + 1] : undefined), a.includes('--dry-run'))
  console.log(r.text)
  process.exit(r.code)
}
