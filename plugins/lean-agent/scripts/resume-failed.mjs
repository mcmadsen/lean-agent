#!/usr/bin/env node
// Resume the threads a machine restart killed (docs/boot-resume.md). Plain node, no mod, no model. The decision is bootresume-core.mjs, the same code the
// desk's tick uses, so `--dry-run` prints what the desk would do.
//   node <plugin root>/scripts/resume-failed.mjs [--dry-run] [--home <dir>]
// Without --dry-run it resumes what the plan says (full session id, no other flag, from the thread's folder; `claude stop` first when a process lingers;
// the "backgrounded" line is the confirmation) and appends one line per resume to ~/.lean-agent/bootresume-manual.jsonl (the desk counts it as a try).
// The desk's own marks (tries, "the user stopped it") are kept in the mod's store; this script reads their copy threads/tN/bootresume.json (information
// the desk wrote: it can only hold a thread back) and applies the same limits (config threads.bootResume*).
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { BOOT_PROMPT, DEFAULTS, bootAtFromUptime, backgrounded, endedOnItsOwn, lastEventOf, parseUptime, planAll, renderPlan } from './bootresume-core.mjs'

const json = (p, d) => { try { return JSON.parse(readFileSync(p, 'utf8')) } catch { return d } }
const jsonl = p => { try { return readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) } catch { return [] } }

export function collect(io) {
  const { home, now } = io
  const lean = join(home, '.lean-agent')
  const cfg = json(join(lean, 'config.json'), {})?.threads ?? {}
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : d)
  const c = { on: cfg.bootResume !== false, perHour: num(cfg.bootResumePerHour, DEFAULTS.perHour), perDay: num(cfg.bootResumePerDay, DEFAULTS.perDay), cap: num(cfg.bootResumeMax, DEFAULTS.cap) }
  const up = parseUptime(io.uptime())
  const bootAt = up === null ? null : bootAtFromUptime(up, now)
  const rows = io.agents()
  const inbox = jsonl(join(lean, 'desk', 'inbox.jsonl'))
  const manual = jsonl(join(lean, 'bootresume-manual.jsonl'))
  const threads = []
  let running = 0
  let ids = []
  try { ids = readdirSync(join(lean, 'threads')).filter(n => /^t\d+$/.test(n)) } catch { /* none */ }
  for (const id of ids) {
    const dir = join(lean, 'threads', id)
    const t = json(join(dir, 'thread.json'), null)
    if (!t || t.state !== 'open' || !t.sid) continue
    const row = rows?.find(r => r.sid === t.sid)
    if (row?.state === 'working') running++
    if (row?.state !== 'failed') continue
    const mark = json(join(dir, 'bootresume.json'), {})
    const act = json(join(dir, 'activity.json'), null)
    const lastEventAt = lastEventOf(act?.at, t.lastWake)
    const mine = inbox.filter(r => r && r.from === id && (r.kind === 'report' || r.kind === 'ask'))
    const stopped = mark.stopped && mark.stopped.sid === t.sid ? mark.stopped : null
    threads.push({ id, title: t.title ?? '', sid: t.sid, row, facts: {
      enabled: c.on, state: t.state, finished: !!t.finished, sid: t.sid, row: { state: row.state, pid: row.pid, waitingFor: row.waitingFor }, bootAt, lastEventAt, now,
      own: endedOnItsOwn(mine[mine.length - 1], t.lastWake), waiting: (Number(json(join(dir, 'waiting.json'), null)?.since) || 0) > (Number(t.lastWake) || 0),
      stopped: !!stopped && stopped.at >= (lastEventAt ?? 0),
      tries: [...(Array.isArray(mark.tries) ? mark.tries : []), ...manual.filter(m => m.id === id).map(m => m.at)], perHour: c.perHour, perDay: c.perDay } })
  }
  return { threads, running, cap: c.cap, lean }
}

export function run(io, dry) {
  if (!io.agents()) return { text: 'claude agents failed: nothing decided', code: 1 }
  const { threads, running, cap, lean } = collect(io)
  const plan = planAll(threads, running, cap)
  const out = []
  if (!dry) {
    for (const p of plan.filter(x => x.act === 'resume')) {
      const t = threads.find(x => x.id === p.id)
      try {
        if (t.row.pid > 0) io.exec(['stop', t.row.id || t.sid.slice(0, 8)], undefined)
        const o = io.exec(['--bg', '--resume', t.sid, '--', BOOT_PROMPT], join(lean, 'threads', t.id))
        p.why = backgrounded(o) ? 'resumed (backgrounded)' : `claude printed no "backgrounded" line: ${String(o).slice(0, 120)}`
        io.append(join(lean, 'bootresume-manual.jsonl'), JSON.stringify({ id: t.id, at: io.now }) + '\n')
      } catch (e) { p.why = `resume failed: ${String(e.message ?? e).slice(0, 160)}` }
    }
  }
  out.push(renderPlan(plan, dry))
  return { text: out.join('\n'), code: 0, plan }
}

export function nodeIo(home = homedir()) {
  const claude = (args, cwd) => execFileSync('claude', args, { encoding: 'utf8', cwd, timeout: 120_000 })
  return {
    home, now: Date.now(),
    uptime: () => { try { return readFileSync('/proc/uptime', 'utf8') } catch { return '' } },
    agents: () => {
      try {
        const v = JSON.parse(claude(['agents', '--json', '--all']))
        const l = Array.isArray(v) ? v : v?.agents ?? v?.sessions ?? v?.items ?? []
        return l.filter(r => r && typeof r === 'object').map(r => ({ sid: String(r.sessionId ?? r.session_id ?? r.sid ?? ''), id: String(r.id ?? ''), state: String(r.state ?? ''), pid: Number(r.pid) || 0, waitingFor: r.waitingFor ? String(r.waitingFor) : '' }))
      } catch { return null }
    },
    exec: claude,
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
