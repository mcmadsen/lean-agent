#!/usr/bin/env node
// How many of the thread reports that reached the desk carried no new fact ("still waiting for a worker", "nothing removed yet"), and what they cost the desk. Deterministic: reads the
// desk inbox (every report a thread forwarded: desk/inbox.jsonl) and the usage ledger (ledger*.jsonl, role "desk"), never calls a model, writes nothing.
//   node scripts/waiting-reports.mjs                       last 7 days of ~/.lean-agent
//   node scripts/waiting-reports.mjs --home <dir>          another lean-agent folder (the one that holds desk/ and ledger.jsonl)
//   node scripts/waiting-reports.mjs --days 3 --minutes 30 the period, and N: a report is "no news" when the same thread's previous report was at most N minutes earlier
//   node scripts/waiting-reports.mjs --json                the numbers as one JSON object
// A report is NO NEWS when it is a working / waiting report and the same thread's previous report has the same state, is at most N minutes older (default 30), and its text is the same
// modulo the clock and digits, or both are short waiting phrases that differ by no fact (hooks/waitwords.ts noNewFact: the rule the mod itself holds them back with since 1.0.44).
// Cost: the desk turn that a report starts = the desk ledger rows that follow it within 90 s, one turn while the gaps stay under 120 s; its usage tokens (input + 1.25 cache write + 0.1
// cache read + 5 output, the budget weights), cut at the next report of any thread (a turn is counted once). Without desk rows in the period only the report text (chars / 4) is counted, and the
// output says so. Since 1.0.44 the mod counts the reports it holds back itself (threads/tN/report-stats.json): printed as "held by the mod".
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
if (!process.env.WAITING_REPORTS_CHILD) {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, WAITING_REPORTS_CHILD: '1' } })
  process.exit(r.status ?? 1)
}
const { noNewFact } = await import(pathToFileURL(join(here, '..', 'plugins', 'lean-agent', 'hooks', 'waitwords.ts')).href)

const arg = (n, d) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : d)
const lean = arg('--home', join(homedir(), '.lean-agent'))
const days = Math.max(1, Number(arg('--days', '7')) || 7)
const minutes = Math.max(1, Number(arg('--minutes', '30')) || 30)
const asJson = process.argv.includes('--json')
const W = { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 }
const TURN_START_MS = 90_000
const TURN_GAP_MS = 120_000
const REPORT_CHARS = 400 // the desk reads at most this much of a report (config desk.reportChars)

const jsonl = file => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap(l => { try { return [JSON.parse(l)] } catch { return [] } }) : [])
const lastTs = Math.max(0, ...jsonl(join(lean, 'desk', 'inbox.jsonl')).map(r => Number(r.ts) || 0), ...jsonl(join(lean, 'ledger.jsonl')).slice(-1).map(r => Number(r.ts) || 0))
const now = process.env.WAITING_REPORTS_NOW ? Number(process.env.WAITING_REPORTS_NOW) : Date.now()
const from = now - days * 86_400_000
void lastTs

const reports = jsonl(join(lean, 'desk', 'inbox.jsonl')).filter(r => r && r.kind === 'report' && typeof r.text === 'string' && typeof r.from === 'string' && Number(r.ts) >= from).sort((a, b) => a.ts - b.ts)
const byThread = new Map()
for (const r of reports) byThread.set(r.from, [...(byThread.get(r.from) ?? []), r])

// no-news reports, per thread
const noNews = []
for (const [, rows] of byThread) {
  rows.forEach((r, i) => {
    const p = rows[i - 1]
    if (!p || !['working', 'waiting'].includes(r.state) || r.state !== p.state || r.action || r.approval || r.superseded || r.text.includes('?')) return
    if (r.ts - p.ts > minutes * 60_000) return
    if (noNewFact(p.text, r.text)) noNews.push(r)
  })
}

// the desk's turns from the ledger rows of role desk
const files = existsSync(lean) ? readdirSync(lean).filter(f => /^ledger(-\d{4}-\d{2})?\.jsonl$/.test(f)) : []
const deskRows = files.flatMap(f => jsonl(join(lean, f))).filter(r => r.role === 'desk' && Number(r.ts) >= from - 3_600_000).sort((a, b) => a.ts - b.ts)
const weigh = r => (r.in || 0) * W.input + (r.cache_write || 0) * W.cacheWrite + (r.cache_read || 0) * W.cacheRead + (r.out || 0) * W.output
// the turn a report starts: the first desk row within TURN_START_MS after it, then every row that follows within TURN_GAP_MS of the one before, up to the next report (of any thread)
const turnOf = r => {
  const next = reports.find(x => x.ts > r.ts)?.ts ?? Infinity
  let i = deskRows.findIndex(d => d.ts >= r.ts && d.ts - r.ts <= TURN_START_MS && d.ts < next)
  if (i < 0) return null
  let tokens = weigh(deskRows[i])
  while (i + 1 < deskRows.length && deskRows[i + 1].ts - deskRows[i].ts <= TURN_GAP_MS && deskRows[i + 1].ts < next) tokens += weigh(deskRows[++i])
  return { tokens }
}
const cost = r => {
  const text = Math.ceil(Math.min(r.text.length, REPORT_CHARS) / 4)
  const t = turnOf(r)
  return { text, turn: t ? Math.round(t.tokens) : 0, measured: !!t }
}

const per = {}
for (const r of noNews) {
  const c = cost(r)
  const s = (per[r.from] ??= { thread: r.from, reports: (byThread.get(r.from) ?? []).length, noNews: 0, text: 0, turn: 0, unmeasured: 0 })
  s.noNews++
  s.text += c.text
  s.turn += c.turn
  if (!c.measured) s.unmeasured++
}
const rows = Object.values(per).sort((a, b) => b.text + b.turn - (a.text + a.turn))
const sum = k => rows.reduce((n, r) => n + r[k], 0)
const deskTotal = Math.round(deskRows.filter(r => r.ts >= from).reduce((n, r) => n + weigh(r), 0))
const held = { forwarded: 0, held: 0, heldChars: 0, threads: 0 }
const tdir = join(lean, 'threads')
if (existsSync(tdir)) for (const d of readdirSync(tdir)) {
  const f = join(tdir, d, 'report-stats.json')
  if (!existsSync(f)) continue
  try { const s = JSON.parse(readFileSync(f, 'utf8')); held.forwarded += s.forwarded || 0; held.held += s.held || 0; held.heldChars += s.heldChars || 0; held.threads++ } catch { /* unreadable: skipped */ }
}
const out = {
  home: lean, days, minutes, reports: reports.length, noNews: noNews.length, threads: rows.length,
  tokensText: sum('text'), tokensTurn: sum('turn'), tokens: sum('text') + sum('turn'), turnsMeasured: noNews.length - sum('unmeasured'), deskRowsInPeriod: deskRows.filter(r => r.ts >= from).length, deskTokens: deskTotal,
  sharePct: deskTotal ? Math.round(((sum('text') + sum('turn')) / deskTotal) * 1000) / 10 : null, heldByMod: held, perThread: rows,
}
if (asJson) { console.log(JSON.stringify(out, null, 2)); process.exit(0) }
const k = n => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(Math.round(n)))
console.log(`waiting reports, last ${days} d, ${lean}: ${reports.length} reports reached the desk, ${noNews.length} with no new fact (same state as the thread's previous report within ${minutes} min, same text or a waiting phrase with no fact)`)
if (!reports.length) console.log('no report in the period (desk/inbox.jsonl empty or older)')
for (const r of rows.slice(0, 10)) console.log(`  ${r.thread}: ${r.noNews} of ${r.reports} reports, ~${k(r.text + r.turn)} tokens${r.unmeasured ? ` (${r.unmeasured} without a desk turn in the ledger: text only)` : ''}`)
if (rows.length > 10) console.log(`  (+${rows.length - 10} more threads)`)
if (noNews.length) {
  console.log(`tokens: ~${k(out.tokens)} usage tokens = report text ~${k(out.tokensText)} (chars / 4, at most ${REPORT_CHARS} chars read) + the desk turns they started ~${k(out.tokensTurn)} (${out.turnsMeasured} of ${noNews.length} turns found in the ledger)`)
  console.log(out.deskRowsInPeriod ? `desk usage in the period: ~${k(deskTotal)} usage tokens: the no-news reports are ~${out.sharePct}% of it` : 'the ledger has no desk rows in the period: only the report text is counted (an estimate of the desk turns is not possible)')
}
console.log(held.threads ? `held by the mod (report-stats.json, since 1.0.44): ${held.held} reports not forwarded (${k(Math.ceil(held.heldChars / 4))} tokens of text), ${held.forwarded} forwarded, in ${held.threads} thread(s)` : 'held by the mod: no counters yet (they are written by 1.0.44 and later: threads/tN/report-stats.json)')
