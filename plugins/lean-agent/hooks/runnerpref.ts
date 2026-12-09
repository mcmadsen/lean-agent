// 1.0.50: the user's preference for the model and effort of the runners (workers: worker-haiku / worker-sonnet, readers: reader-*), enforced on the Agent call.
// config.json: workers.model, workers.effort, readers.model, readers.effort (unset = today's behaviour: the desk and thread choose), and per job type (the brief's first line
// `job: lookup|run|edit|check`, no new tool field) workers.modelByJob.<job>, workers.effortByJob.<job>, readers.modelByJob.<job>, readers.effortByJob.<job>; the job's key wins.
// A value is the CEILING a runner may use without a stated reason: the guard refuses an Agent call that would run above it and names the call that is allowed. Escalation: a brief line
// `why-sonnet: <reason>` lets sonnet run over a haiku ceiling, `why-effort: <reason>` a higher effort over the effort ceiling; each allowed escalation is recorded (refusals.jsonl, rule
// runner-escalated) and counted in `lean_doctor stats`. The preference never raises anything and never chooses opus: opus stays the user's approval (expensive.ts), and the 5h throttle (throttle.ts) is judged first.
import { readConfig } from './budgetcfg'
import { appendJsonl, homeDir, leanDir, type Host } from './state'
import { WHY_SONNET } from './jobs'

export const RUNNER_JOBS = ['lookup', 'run', 'edit', 'check'] as const
export type RunnerKind = 'workers' | 'readers'
export type Pref = { model?: 'haiku' | 'sonnet'; effort?: 'low' | 'medium' | 'high' }
const MODEL_RANK: Record<string, number> = { haiku: 0, sonnet: 1 }
const EFFORT_RANK: Record<string, number> = { low: 0, medium: 1, high: 2 }
const CALL_EFFORT_RANK: Record<string, number> = { ...EFFORT_RANK, xhigh: 3, max: 4 } // what a call can carry: above any ceiling a preference can name
export const WHY_EFFORT = /^\s*why-effort:\s*\S/m

// the runner kind of a lean-agent subagent type (worker-opus is none: a preference never touches it); null = not a preference's business
export function runnerKind(type: unknown): RunnerKind | null {
  const t = String(type ?? '').trim().replace(/^lean-agent:/, '')
  if (/^worker-(haiku|sonnet)$/.test(t)) return 'workers'
  if (/^reader-(haiku|sonnet|mcp)$/.test(t)) return 'readers'
  return null
}
export const modelFamily = (m: unknown): 'haiku' | 'sonnet' | 'opus' | '' => {
  const s = String(m ?? '').toLowerCase()
  return s.includes('haiku') ? 'haiku' : s.includes('sonnet') ? 'sonnet' : s.includes('opus') ? 'opus' : ''
}
const pickModel = (v: unknown): Pref['model'] => (typeof v === 'string' && v.trim().toLowerCase() in MODEL_RANK ? (v.trim().toLowerCase() as 'haiku' | 'sonnet') : undefined)
const pickEffort = (v: unknown): Pref['effort'] => (typeof v === 'string' && v.trim().toLowerCase() in EFFORT_RANK ? (v.trim().toLowerCase() as Pref['effort']) : undefined)

// the preference for one runner kind and job: the job's key wins over the kind's; nested ("workers": {"modelByJob": {"lookup"}}) and flat spellings; a bad value is as unset
export function prefOf(cfg: Record<string, any>, kind: RunnerKind, job: string | null): Pref {
  const get = (name: string, jobKey?: string): unknown => {
    const flat = jobKey ? cfg?.[`${kind}.${name}.${jobKey}`] : cfg?.[`${kind}.${name}`]
    const sec = cfg?.[kind] && typeof cfg[kind] === 'object' ? cfg[kind] : null
    const nested = jobKey ? (sec?.[name] && typeof sec[name] === 'object' ? sec[name][jobKey] : undefined) : sec?.[name]
    return nested ?? flat
  }
  const j = job && (RUNNER_JOBS as readonly string[]).includes(job) ? job : undefined
  const model = (j ? pickModel(get('modelByJob', j)) : undefined) ?? pickModel(get('model'))
  const effort = (j ? pickEffort(get('effortByJob', j)) : undefined) ?? pickEffort(get('effort'))
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
}
export async function loadPref(h: Host, kind: RunnerKind, job: string | null): Promise<Pref> {
  const cfg = (await readConfig(h, await homeDir(h)).catch(() => ({}))) as Record<string, any>
  return prefOf(cfg, kind, job)
}

// one line for `lean_doctor stats`: what is set ("workers haiku / low (lookup: sonnet); readers: not set")
export async function prefLine(h: Host): Promise<string> {
  const cfg = (await readConfig(h, await homeDir(h)).catch(() => ({}))) as Record<string, any>
  const one = (kind: RunnerKind): string => {
    const base = prefOf(cfg, kind, null)
    const jobs = RUNNER_JOBS.flatMap(j => { const p = prefOf(cfg, kind, j); return p.model !== base.model || p.effort !== base.effort ? [`${j}: ${p.model ?? 'any'} / ${p.effort ?? 'any'}`] : [] })
    return base.model || base.effort || jobs.length ? `${kind} ${base.model ?? 'any'} / ${base.effort ?? 'any'}${jobs.length ? ` (${jobs.join(', ')})` : ''}` : `${kind}: not set`
  }
  return `preference: ${one('workers')}; ${one('readers')}`
}

export type RunnerCall = { type: string; model: string; effort: string; prompt: string }
export type Verdict = { deny?: string; escalated?: string }
// the verdict on one call. `model` / `effort`: what the call would run on (its override, else its type's frontmatter; '' = unknown, never judged). Pure.
export function judge(pref: Pref, c: RunnerCall): Verdict {
  const bare = c.type.replace(/^lean-agent:/, '')
  const fam = modelFamily(c.model)
  const over: string[] = []
  const escalated: string[] = []
  if (pref.model && fam && fam !== 'opus' && (MODEL_RANK[fam] ?? 0) > MODEL_RANK[pref.model]!) {
    if (WHY_SONNET.test(c.prompt)) escalated.push(`model ${fam} over ${pref.model} (why-sonnet)`)
    else over.push(`model ${fam} is above your preference ${pref.model}`)
  }
  const ef = c.effort.toLowerCase()
  if (pref.effort) {
    if (!(ef in CALL_EFFORT_RANK)) over.push(`its effort is not stated (the call and the agent file name ${ef ? `none the guard can rank: "${ef.slice(0, 20)}"` : 'none'}, so the runner would inherit the session's effort), above or not your preference ${pref.effort} is unknown: pass an explicit effort`)
    else if (CALL_EFFORT_RANK[ef]! > EFFORT_RANK[pref.effort]!) {
      if (WHY_EFFORT.test(c.prompt)) escalated.push(`effort ${ef} over ${pref.effort} (why-effort)`)
      else over.push(`effort ${ef} is above your preference ${pref.effort}`)
    }
  }
  if (over.length) {
    const kind = runnerKind(c.type) ?? 'workers'
    const m = pref.model ?? (fam === 'haiku' || fam === 'sonnet' ? fam : 'haiku')
    const fix = `start it as ${pref.model === 'haiku' && bare.endsWith('sonnet') ? `lean-agent:${bare.replace('sonnet', 'haiku')}` : `lean-agent:${bare}`} with model "${m}"${pref.effort ? ` and effort "${pref.effort}"` : ''} on the Agent call (its \`effort\` field; or switch to the lower agent type)`
    return { deny: `lean-agent: ${over.join(' and ')} (config ${kind}.model / ${kind}.effort, per job ${kind}.modelByJob.<job> / ${kind}.effortByJob.<job>): ${fix}. If the step really needs more, add a brief line \`why-sonnet: <reason>\` (a stronger model) or \`why-effort: <reason>\` (more effort); it is allowed and recorded. Nothing was started. The user changes the preference with lean_config; opus is never chosen by a preference` }
  }
  return escalated.length ? { escalated: escalated.join(', ') } : {}
}

export const escalationFile = (home: string) => `${leanDir(home)}/runner-escalations.jsonl`
export const logEscalation = (h: Host, row: { thread?: string; type: string; job: string | null; what: string }): Promise<void> =>
  homeDir(h).then(async home => appendJsonl(h, escalationFile(home), { ts: await h.clock.now(), ...row })).catch(() => undefined)

// `effort:` of an agent file's frontmatter ('' = none)
export function frontEffort(text: string): string {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  const line = m ? /^effort:\s*['"]?([^\s'"#]+)/im.exec(m[1]!) : null
  return line?.[1]?.toLowerCase() ?? ''
}
