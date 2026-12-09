// 1.0.50: `lean_doctor stats` splits the runners' (workers, readers) usage by model AND effort: per agent type and in total, with each line's share of the window's weighted tokens, and says
// what share a runner setting (workers.model / readers.model ...) could move: the runners that ran on a stronger model than haiku. Pure over the rollup's `ame` dimension
// (ledger.ts: `agent|model family|effort`); a day folded before 1.0.50 has none and is counted, never guessed.
import { merge, zero } from './ledger'
import type { Agg, Day, Dim } from './ledger'
import { rawOfAgg, usageTokens } from './usage'
import type { Weights } from './usage'
import { fmtTokens } from './formatusage'
import { homeDir, readJsonl, type Host } from './state'
import { escalationFile, runnerKind } from './runnerpref'

const tokensOf = (a: Agg, w: Weights): number => usageTokens(rawOfAgg(a), w)
const pct = (x: number, total: number): string => (total > 0 ? `${Math.round((x / total) * 100)}%` : '0%')

export type RunnerSplit = { lines: string[]; moveable: number; total: number }
// days: the window's days; total: the window's weighted tokens (all roles); pref: the one line that says what is set; escalations: allowed escalations in the window
export function runnerLines(days: (Day | undefined)[], total: number, w: Weights, n: number, pref: string, escalations: number): RunnerSplit {
  const ame: Dim = {}
  let unsplit = 0
  for (const d of days) {
    if (!d) continue
    if (!d.ame) {
      if (d.t[5]) unsplit++
      continue
    }
    for (const [k, a] of Object.entries(d.ame)) merge((ame[k] ??= zero()), a)
  }
  const rows = Object.entries(ame).map(([k, a]) => {
    const [agent = '', model = '?', effort = '?'] = k.split('|')
    return { agent, model, effort, a, t: tokensOf(a, w) }
  })
  const sum = rows.reduce((s, r) => s + r.t, 0)
  const lines: string[] = []
  if (!rows.length) {
    lines.push(`runners by model x effort (${n}d): none recorded yet (${unsplit ? `${unsplit} day(s) were folded before 1.0.50 and are not split; ` : ''}runner rows carry their effort from 1.0.50 on); ${pref}`)
    return { lines, moveable: 0, total }
  }
  const row = (name: string, a: Agg, t: number) => `  ${name}  ${fmtTokens(t)} tokens  ${pct(t, total)} of the total  ${a[5]} req`
  const by = (key: (r: (typeof rows)[number]) => string): [string, Agg][] => {
    const m: Dim = {}
    for (const r of rows) merge((m[key(r)] ??= zero()), r.a)
    return Object.entries(m).sort((x, y) => tokensOf(y[1], w) - tokensOf(x[1], w) || x[0].localeCompare(y[0]))
  }
  lines.push(`runners by model x effort (${n}d; the runner's own, not the thread's): ${fmtTokens(sum)} tokens = ${pct(sum, total)} of ${fmtTokens(total)}; ${pref}`)
  lines.push('in total:')
  for (const [k, a] of by(r => `${r.model} / ${r.effort}`)) lines.push(row(k, a, tokensOf(a, w)))
  lines.push('per agent type:')
  for (const [k, a] of by(r => `${r.agent}  ${r.model} / ${r.effort}`)) lines.push(row(k, a, tokensOf(a, w)))
  const ruled = rows.filter(r => runnerKind(r.agent) !== null) // only the types a preference governs (not worker-opus, explorer, auditor)
  const strong = ruled.filter(r => r.model !== 'haiku').reduce((s, r) => s + r.t, 0)
  const high = ruled.filter(r => r.model !== 'haiku' && r.effort !== 'low' && r.effort !== '?').reduce((s, r) => s + r.t, 0)
  lines.push(`a runner setting could move: ${fmtTokens(strong)} tokens (${pct(strong, total)} of the total) ran on a stronger model than haiku (workers.model / readers.model haiku, or per job workers.modelByJob.<job>); ${fmtTokens(high)} of it above low effort (workers.effort / readers.effort low). No factor in budget.weights: its factors are per token kind, not per model, so these are the real tokens; what moving them saves is not a figure here`)
  if (unsplit) lines.push(`(${unsplit} day(s) of the window were folded before 1.0.50: their runners are not split by model and effort)`)
  if (escalations) lines.push(`runner escalations allowed over a preference (why-sonnet / why-effort): ${escalations} in ${n}d`)
  return { lines, moveable: strong, total }
}

// the allowed escalations of the last n days (runner-escalations.jsonl, runnerpref.ts)
export async function escalationCount(h: Host, now: number, n: number): Promise<number> {
  const rows = await readJsonl<{ ts?: number }>(h, escalationFile(await homeDir(h))).catch(() => [])
  const since = now - n * 86_400_000
  return rows.filter(r => typeof r?.ts === 'number' && r.ts >= since).length
}
