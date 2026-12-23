// The standalone check's logic with no node imports (a spec runs it): facts from files through `io`, the plan from bootresume-core.mjs.
import { BOOT_PROMPT, DEFAULTS, bootAtFromUptime, backgrounded, endedOnItsOwn, lastEventOf, parseUptime, planAll, renderPlan, stoppedByRestart } from './bootresume-core.mjs'

export function collect(io) {
  const { home, now } = io
  const lean = `${home}/.lean-agent`
  const cfg = io.json(`${lean}/config.json`, {})?.threads ?? {}
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : d)
  const c = { on: cfg.bootResume !== false, perHour: num(cfg.bootResumePerHour, DEFAULTS.perHour), perDay: num(cfg.bootResumePerDay, DEFAULTS.perDay), cap: Math.max(1, num(cfg.bootResumeMax, DEFAULTS.cap)) }
  const up = parseUptime(io.uptime())
  const bootAt = up === null ? null : bootAtFromUptime(up, now)
  const rows = io.agents()
  const inbox = io.jsonl(`${lean}/desk/inbox.jsonl`)
  const manual = io.jsonl(`${lean}/bootresume-manual.jsonl`)
  const threads = []
  let running = 0
  let ids = []
  try { ids = io.list(`${lean}/threads`).filter(n => /^t\d+$/.test(n)) } catch { /* none */ }
  for (const id of ids) {
    const dir = `${lean}/threads/${id}`
    const t = io.json(`${dir}/thread.json`, null)
    if (!t || t.state !== 'open' || !t.sid) continue
    const row = rows?.find(r => r.sid === t.sid)
    if (row?.state === 'working') running++
    const mark = io.json(`${dir}/bootresume.json`, {})
    const act = io.json(`${dir}/activity.json`, null)
    const lastEventAt = lastEventOf(act?.at, t.lastWake)
    const victim = stoppedByRestart({ rowState: row?.state, markedStopped: !!mark.stopped && mark.stopped.sid === t.sid, bootAt, lastEventAt, now })
    if (row?.state !== 'failed' && !victim) continue
    const mine = inbox.filter(r => r && r.from === id && (r.kind === 'report' || r.kind === 'ask'))
    const stopped = mark.stopped && mark.stopped.sid === t.sid ? mark.stopped : null
    threads.push({ id, title: t.title ?? '', sid: t.sid, row, facts: {
      enabled: c.on, noStop: row.pid > 0, state: t.state, finished: !!t.finished, sid: t.sid, row: { state: 'failed', pid: row.pid, waitingFor: row.waitingFor }, bootAt, lastEventAt, now,
      own: endedOnItsOwn(mine[mine.length - 1], t.lastWake), waiting: (Number(io.json(`${dir}/waiting.json`, null)?.since) || 0) > (Number(t.lastWake) || 0),
      stopped: !!stopped && stopped.at >= (lastEventAt ?? 0),
      tries: [...(Array.isArray(mark.tries) ? mark.tries : []), ...manual.filter(m => m.id === id).map(m => m.at)], perHour: c.perHour, perDay: c.perDay } })
  }
  return { threads, running, cap: c.cap, lean }
}

// 1.0.68 (threads.ts remoteInFile): a resume takes no flag, so config threads.remoteControl goes into the thread's settings file
function remoteInFile(io, file, lean) {
  const cfg = io.json(`${lean}/config.json`, {})
  const s = io.json(file, null)
  const on = (cfg?.threads?.remoteControl ?? cfg?.['threads.remoteControl']) === 'on'
  if (!s || typeof s !== 'object' || s.remoteControlAtStartup === (on ? undefined : false)) return
  const { remoteControlAtStartup: _was, ...rest } = s
  try { io.write(file, JSON.stringify(on ? rest : { ...rest, remoteControlAtStartup: false }, null, 2) + '\n') } catch { /* the resume goes on */ }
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
        remoteInFile(io, `${lean}/threads/${t.id}/.claude/settings.json`, lean)
        const o = io.exec(['--bg', '--resume', t.sid, '--', BOOT_PROMPT], `${lean}/threads/${t.id}`)
        p.why = backgrounded(o) ? 'resumed (backgrounded)' : `claude printed no "backgrounded" line: ${String(o).slice(0, 120)}`
        io.append(`${lean}/bootresume-manual.jsonl`, JSON.stringify({ id: t.id, at: io.now }) + '\n')
      } catch (e) { p.why = `resume failed: ${String(e.message ?? e).slice(0, 160)}` }
    }
  }
  out.push(renderPlan(plan, dry))
  return { text: out.join('\n'), code: 0, plan }
}

