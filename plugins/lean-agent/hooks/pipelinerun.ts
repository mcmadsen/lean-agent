// QUEUE A PIPELINE RUN (1.0.41): the two typed desk actions that start a CI run, so a thread never needs `az pipelines run` or `gh workflow run`
// (a forge write a thread may not make: forgecli.ts) and never has to ask the user to type it. Same machinery as every other kind (deskactions.ts):
// the thread asks with lean_report {action}, the user approves exactly what is shown, the desk-side mod sends it, the thread then watches it with
// lean_run {ci: {..., id: <the run id of the result>}}.
//
//   ado-pipeline-run  {org, project, pipeline (definition id or exact name), branch?, commit?, templateParameters?, variables?, stagesToSkip?}
//       POST https://dev.azure.com/{org}/{project}/_apis/pipelines/{id}/runs?api-version=7.1
//       body {resources: {repositories: {self: {refName, version}}}, templateParameters, variables: {name: {value, isSecret: false}}, stagesToSkip}
//       (the run endpoint takes the repository ref as resources.repositories.self: branch = refName, commit = version)
//       A NAME is resolved to its id by one bounded read (GET _apis/pipelines, the first PIPELINES_MAX) when the request is made: an unknown or
//       an ambiguous name is refused with the closest matches, before anything is shown to the user.
//   gh-workflow-run   {repo, workflow (file name or id), ref, inputs?}
//       POST https://api.github.com/repos/{repo}/actions/workflows/{workflow}/dispatches  (204: no run id)
//
// NO SECRETS through these: a variable, parameter or input named like a secret, or whose value looks like one, is refused (the preview shows every
// value exactly, and a request is stored and listed). A second identical request within five minutes is refused with the first run's id.
import { homeDir, readJsonl, threadsDir } from './state'
import type { Host } from './state'
import type { Params, Plan } from './deskactions'
import { looksSecret, secretValue } from './mcpenv'
import { recentPrompts } from './humanprompts'

export const RUN_KINDS: string[] = ['ado-pipeline-run', 'gh-workflow-run']
export const RERUN_MS = 5 * 60_000 // an identical request within this time is refused with the first run
export const PIPELINES_MAX = 500 // the bounded read of a project's pipelines (one page)
export const MAP_MAX = 40 // entries of templateParameters / variables / inputs
export const VALUE_MAX = 500
export const DISPATCHED = 'dispatched; find the run with lean_run ci'

const enc = encodeURIComponent
const CONTROL = /[\x00-\x1f\x7f]/
const NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,99}$/
const GH_REPO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/ // (the repo part is never . or ..)
const REF = /^[A-Za-z0-9_.][A-Za-z0-9._\/-]{0,199}$/
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i
const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/ // a template parameter is an identifier
const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_.]{0,99}$/
const INPUT_NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,99}$/
const STAGE = /^[A-Za-z0-9_]{1,100}$/
const WORKFLOW_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.ya?ml$/
const int = (v: unknown): number | null => {
  const n = typeof v === 'string' && /^\d{1,12}$/.test(v.trim()) ? Number(v.trim()) : v
  return typeof n === 'number' && Number.isInteger(n) && n > 0 && n < 1e12 ? n : null
}
const plainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

// the refusal of a value that cannot go through (a secret, a control character, too long); the value itself is never repeated
const COMMITISH = /commit|sha|revision|rev$|head|ref$/i // only a value NAMED like a commit may be a bare 40 / 64 hex sha (a legacy token looks the same)
function valueProblem(v: string, name: string): string | null {
  if (v.length > VALUE_MAX) return `is longer than ${VALUE_MAX} characters`
  if (CONTROL.test(v)) return 'has a line break or control character'
  if (!(SHA.test(v) && COMMITISH.test(name)) && secretValue(v)) return 'looks like a secret (a token, a key, a password, a credential URL or a long random string; not shown)'
  if (SHA.test(v) && !COMMITISH.test(name)) return 'looks like a secret (a bare hex string that is not named like a commit: not shown)'
  return null
}
const SECRET_NOTE = 'no secrets through this action: a secret belongs in the pipeline\'s own variable group or key vault'

type Out<T> = { error: string } | T
// a flat map name -> value, every name and value checked; `kinds`: which value types are allowed
function flatMap(k: string, what: string, v: unknown, nameRe: RegExp, kinds: ('string' | 'number' | 'boolean')[]): Out<{ map: [string, string | number | boolean][] }> {
  if (!plainObject(v)) return { error: `action ${k}: ${what} is a flat map {name: value}` }
  const entries = Object.entries(v)
  if (!entries.length || entries.length > MAP_MAX) return { error: `action ${k}: ${what} holds 1 to ${MAP_MAX} entries` }
  const map: [string, string | number | boolean][] = []
  for (const [name, val] of entries) {
    if (!nameRe.test(name)) return { error: `action ${k}: ${what} name ${JSON.stringify(name.slice(0, 40))} is not a valid name (${nameRe === VAR_NAME ? 'letters, digits, _ and .' : nameRe === INPUT_NAME ? 'letters, digits, _ and -' : 'letters, digits and _'}, not starting with a digit)` }
    if (looksSecret(name)) return { error: `action ${k}: ${what} "${name}" is named like a secret: ${SECRET_NOTE}` }
    const t = typeof val === 'number' && !Number.isFinite(val) ? 'x' : typeof val
    if (!(kinds as string[]).includes(t)) return { error: `action ${k}: ${what} "${name}" must be ${kinds.join(', ')} (flat: no object or list)` }
    if (typeof val === 'string') {
      const bad = valueProblem(val, name)
      if (bad) return { error: `action ${k}: the value of ${what} "${name}" ${bad}${/secret/.test(bad) ? `: ${SECRET_NOTE}` : ''}` }
    }
    map.push([name, val as string | number | boolean])
  }
  return { map }
}
const show = (v: string | number | boolean): string => (typeof v === 'string' ? JSON.stringify(v) : String(v)) // exactly what is sent

// ---- ado-pipeline-run -------------------------------------------------------------------------------------------------------------------
// a ref as the pipeline run takes it: a short branch name becomes refs/heads/<name>; refs/heads, refs/tags and refs/pull/N/(merge|head) are kept
export function refOf(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s || !REF.test(s) || s.includes('..') || s.includes('//') || s.endsWith('/') || s.endsWith('.lock')) return null
  if (s.startsWith('refs/')) return /^refs\/(?:heads|tags)\/[^/]/.test(s) || /^refs\/pull\/\d+\/(?:merge|head)$/.test(s) ? s : null
  return `refs/heads/${s}`
}

export const PIPELINE_RUN_TEXT = 'org, project, pipeline (the definition id, or its exact name: the desk looks it up and refuses an unknown or ambiguous one), branch? (main or refs/heads/main), commit? (the full sha, a pinned run), templateParameters? {name: string | number | boolean}, variables? {name: string} (non-secret only: a secret-looking name or value is refused), stagesToSkip? [stage names]; the result is "run <id> <url>": then lean_run ci with id <id>'
export const PIPELINE_RUN_KEYS = ['org', 'project', 'pipeline', 'pipelineName', 'branch', 'commit', 'templateParameters', 'variables', 'stagesToSkip']

export function checkPipelineRun(p: Params, az: { org: string; project: string; base: string }, params: Params): Out<{ plan: Plan }> {
  const k = 'ado-pipeline-run'
  const id = typeof p.pipeline === 'number' || typeof p.pipeline === 'string' ? int(p.pipeline) : null
  if (id === null) {
    if (typeof p.pipeline === 'string' && p.pipeline.trim()) return { error: `action ${k}: the pipeline "${p.pipeline.trim().slice(0, 60)}" is a name: the desk looks a name up when the request is made, so it has not been resolved here; give the definition id, or the exact name` }
    return { error: `action ${k}: pipeline must be the definition id (a number) or its exact name` }
  }
  const name = p.pipelineName === undefined ? undefined : typeof p.pipelineName === 'string' && p.pipelineName.trim() && p.pipelineName.length <= 200 && !CONTROL.test(p.pipelineName) ? p.pipelineName.trim() : null
  if (name === null) return { error: `action ${k}: pipelineName is the pipeline's name as the desk read it` }
  const ref = p.branch === undefined ? undefined : refOf(p.branch)
  if (ref === null) return { error: `action ${k}: branch must be a branch name (main, feature/x, refs/heads/x, refs/tags/x or refs/pull/N/merge; no .. or //)` }
  const commit = p.commit === undefined ? undefined : typeof p.commit === 'string' && SHA.test(p.commit.trim()) ? p.commit.trim().toLowerCase() : null
  if (commit === null) return { error: `action ${k}: commit must be the full commit sha (40 hex characters)` }
  let tp: [string, string | number | boolean][] | undefined
  if (p.templateParameters !== undefined) {
    const m = flatMap(k, 'templateParameters', p.templateParameters, PARAM_NAME, ['string', 'number', 'boolean'])
    if ('error' in m) return m
    tp = m.map
  }
  let vars: [string, string][] | undefined
  if (p.variables !== undefined) {
    const m = flatMap(k, 'variables', p.variables, VAR_NAME, ['string'])
    if ('error' in m) return m
    vars = m.map as [string, string][]
  }
  let stages: string[] | undefined
  if (p.stagesToSkip !== undefined) {
    const l = p.stagesToSkip
    if (!Array.isArray(l) || !l.length || l.length > 20 || l.some(s => typeof s !== 'string' || !STAGE.test(s)) || new Set(l).size !== l.length) return { error: `action ${k}: stagesToSkip is a list of 1 to 20 different stage names (letters, digits, _)` }
    stages = l as string[]
  }
  Object.assign(params, { pipeline: id, ...(name ? { pipelineName: name } : {}), ...(ref ? { branch: typeof p.branch === 'string' ? p.branch.trim() : ref } : {}), ...(commit ? { commit } : {}) })
  if (tp) params.templateParameters = Object.fromEntries(tp)
  if (vars) params.variables = Object.fromEntries(vars)
  if (stages) params.stagesToSkip = stages
  const body: Record<string, unknown> = {}
  if (ref || commit) body.resources = { repositories: { self: { ...(ref ? { refName: ref } : {}), ...(commit ? { version: commit } : {}) } } }
  if (tp) body.templateParameters = Object.fromEntries(tp)
  if (vars) body.variables = Object.fromEntries(vars.map(([n, v]) => [n, { value: v, isSecret: false }]))
  if (stages) body.stagesToSkip = stages
  const label = name ? `"${name}" (${id})` : String(id)
  const where = `${az.org}/${az.project}`
  const text = [
    `queue a run of pipeline ${label} in ${where}`,
    `ref: ${ref ?? "the pipeline's default branch"}`,
    ...(commit ? [`commit: ${commit}`] : []),
    ...(tp ? [`templateParameters (${tp.length}):`, ...tp.map(([n, v]) => `  ${n} = ${show(v)}`)] : []),
    ...(vars ? [`variables (${vars.length}, all non-secret):`, ...vars.map(([n, v]) => `  ${n} = ${show(v)}`)] : []),
    ...(stages ? [`stagesToSkip: ${stages.join(', ')}`] : []),
  ].join('\n')
  return { plan: { tool: 'azure', method: 'POST', url: `${az.base}/_apis/pipelines/${id}/runs?api-version=7.1`, contentType: 'application/json', body: JSON.stringify(body), headline: `queue a run of pipeline ${label} (${where})`, text } }
}

// ---- the name of a pipeline -> its id: one bounded read, never a guess --------------------------------------------------------------------
export type AzRead = (url: string) => Promise<unknown | null> // a GET of Azure DevOps (readerOf(h).az): the parsed JSON, or null
type Pipe = { id: number; name: string; folder: string }
const pipesOf = (o: unknown): Pipe[] =>
  ((plainObject(o) && Array.isArray(o.value) ? o.value : []) as unknown[])
    .filter((x): x is Record<string, unknown> => plainObject(x) && typeof x.id === 'number' && typeof x.name === 'string')
    .map(x => ({ id: x.id as number, name: x.name as string, folder: typeof x.folder === 'string' ? x.folder : '' }))
const pipeText = (p: Pipe): string => `${p.id} ${JSON.stringify(p.name)}${p.folder && p.folder !== '\\' ? ` (folder ${p.folder})` : ''}`
const grams = (s: string): Set<string> => {
  const t = ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `
  const out = new Set<string>()
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2))
  return out
}
// the closest names: the Dice coefficient of the letter pairs (a name that contains the wanted words counts more)
export function closest(want: string, pipes: Pipe[], n = 5): Pipe[] {
  const a = grams(want)
  const w = want.toLowerCase().trim()
  return pipes
    .map(p => {
      const b = grams(p.name)
      let both = 0
      for (const g of a) if (b.has(g)) both++
      const dice = a.size + b.size ? (2 * both) / (a.size + b.size) : 0
      const n2 = p.name.toLowerCase()
      return { p, score: dice + (w && (n2.includes(w) || w.includes(n2)) ? 0.5 : 0) }
    })
    .filter(x => x.score >= 0.3)
    .sort((x, y) => y.score - x.score || x.p.name.localeCompare(y.p.name))
    .slice(0, n)
    .map(x => x.p)
}

// Before the request is made: the pipeline (an id or a name) as the project knows it. Returns the params with `pipeline` = the id and `pipelineName` = its name as read
// (a thread's own pipelineName is never believed), or the refusal. A param that is not valid is left to checkPipelineRun (its own words).
export async function resolvePipeline(read: AzRead, p: Params): Promise<Out<{ params: Params }>> {
  const org = typeof p.org === 'string' ? p.org.trim() : ''
  const project = typeof p.project === 'string' ? p.project.trim() : ''
  if (!NAME.test(org) || !NAME.test(project) || (typeof p.pipeline !== 'number' && typeof p.pipeline !== 'string')) return { params: p }
  const base = `https://dev.azure.com/${enc(org)}/${enc(project)}/_apis/pipelines`
  const where = `${org}/${project}`
  const id = int(p.pipeline)
  if (id !== null) {
    const o = await read(`${base}/${id}?api-version=7.1`).catch(() => null)
    if (!plainObject(o) || o.id !== id || typeof o.name !== 'string' || !o.name.trim()) return { error: `action ado-pipeline-run: could not read pipeline ${id} in ${where} (no such pipeline, no Azure DevOps login or no network): nothing was shown to the user` }
    return { params: { ...p, pipeline: id, pipelineName: o.name.trim().slice(0, 200) } }
  }
  const want = typeof p.pipeline === 'string' ? p.pipeline.trim() : ''
  if (!want || want.length > 200 || CONTROL.test(want)) return { params: p }
  const list = await read(`${base}?api-version=7.1&$top=${PIPELINES_MAX}&orderBy=name%20asc`).catch(() => null)
  if (!plainObject(list) || !Array.isArray(list.value)) return { error: `action ado-pipeline-run: could not read the pipelines of ${where} (no Azure DevOps login or no network): nothing was shown to the user; give the definition id, or try again` }
  const pipes = pipesOf(list)
  const cut = pipes.length >= PIPELINES_MAX ? ` (only the first ${PIPELINES_MAX} were read: give the definition id)` : ''
  let hits = pipes.filter(x => x.name === want)
  if (!hits.length) hits = pipes.filter(x => x.name.toLowerCase() === want.toLowerCase())
  if (hits.length === 1) return { params: { ...p, pipeline: hits[0]!.id, pipelineName: hits[0]!.name.slice(0, 200) } }
  if (hits.length > 1) return { error: `action ado-pipeline-run: the name ${JSON.stringify(want)} is ambiguous in ${where}: ${hits.slice(0, 8).map(pipeText).join('; ')}. Give the definition id; nothing was shown to the user` }
  const near = closest(want, pipes)
  return { error: `action ado-pipeline-run: no pipeline named ${JSON.stringify(want)} in ${where} (${pipes.length} pipelines${cut ? '' : ' read'})${cut}${near.length ? `; closest: ${near.map(pipeText).join('; ')}` : ''}. Give the definition id or the exact name; nothing was shown to the user` }
}

// ---- gh-workflow-run ------------------------------------------------------------------------------------------------------------------------
export const WORKFLOW_RUN_TEXT = 'repo (owner/name), workflow (the file name like ci.yml, or the workflow id), ref (a branch or tag), inputs? {name: string} (non-secret only); GitHub answers 204 with no run id: find the run with lean_run ci {host: "github", repo, branch}'
export const WORKFLOW_RUN_KEYS = ['repo', 'workflow', 'ref', 'inputs']

export function checkWorkflowRun(p: Params, params: Params): Out<{ plan: Plan }> {
  const k = 'gh-workflow-run'
  const repo = typeof p.repo === 'string' ? p.repo.trim() : ''
  if (!GH_REPO.test(repo)) return { error: `action ${k}: repo must be owner/name` }
  const wfId = typeof p.workflow === 'number' ? int(p.workflow) : null
  const wfName = typeof p.workflow === 'string' ? p.workflow.trim() : ''
  const workflow = wfId !== null ? String(wfId) : WORKFLOW_FILE.test(wfName) ? wfName : /^\d{1,12}$/.test(wfName) ? String(Number(wfName)) : null
  if (workflow === null) return { error: `action ${k}: workflow must be the workflow file name (like ci.yml) or its id` }
  const ref = typeof p.ref === 'string' ? p.ref.trim() : ''
  if (!ref || !REF.test(ref) || ref.includes('..') || ref.includes('//') || ref.endsWith('/') || ref.endsWith('.lock') || (ref.startsWith('refs/') && !/^refs\/(?:heads|tags)\/[^/]/.test(ref))) return { error: `action ${k}: ref must be a branch or tag name (main, v1.2, refs/heads/x; no .. or //)` }
  let inputs: [string, string][] | undefined
  if (p.inputs !== undefined) {
    const m = flatMap(k, 'inputs', p.inputs, INPUT_NAME, ['string'])
    if ('error' in m) return m
    inputs = m.map as [string, string][]
  }
  Object.assign(params, { repo, workflow: wfId !== null || /^\d+$/.test(workflow) ? Number(workflow) : workflow, ref })
  if (inputs) params.inputs = Object.fromEntries(inputs)
  const text = [`dispatch workflow ${workflow} of ${repo}`, `ref: ${ref}`, ...(inputs ? [`inputs (${inputs.length}):`, ...inputs.map(([n, v]) => `  ${n} = ${show(v)}`)] : []), 'GitHub answers 204 and no run id'].join('\n')
  return { plan: { tool: 'github', method: 'POST', url: `https://api.github.com/repos/${repo}/actions/workflows/${enc(workflow)}/dispatches`, contentType: 'application/json', body: JSON.stringify({ ref, ...(inputs ? { inputs: Object.fromEntries(inputs) } : {}) }), headline: `dispatch workflow ${workflow} of ${repo} on ${ref}`, text } }
}

// ---- what a send answers ------------------------------------------------------------------------------------------------------------------
// the result line of an Azure DevOps run: "run 47690 https://dev.azure.com/acme/Shop%20App/_build/results?buildId=47690" and the run id; null for any other write
export function runResult(planUrl: string, stdout: string): { text: string; id?: string } | null {
  const m = /^https:\/\/dev\.azure\.com\/([^/]+)\/([^/]+)\/_apis\/pipelines\/\d+\/runs\?/.exec(planUrl)
  if (!m) return null
  try {
    const o = JSON.parse(stdout) as { id?: unknown; _links?: { web?: { href?: unknown } } }
    if (typeof o.id !== 'number' || !Number.isInteger(o.id)) return { text: 'queued (Azure DevOps answered without a run id: find it with lean_run ci {host: "ado", org, project, branch})' }
    const href = o._links?.web?.href
    const url = typeof href === 'string' && /^https:\/\//.test(href) ? href.slice(0, 300) : `https://dev.azure.com/${m[1]}/${m[2]}/_build/results?buildId=${o.id}`
    return { text: `run ${o.id} ${url}`, id: String(o.id) }
  } catch {
    return { text: 'queued (Azure DevOps answered without a readable run: find it with lean_run ci {host: "ado", org, project, branch})' }
  }
}
export const isDispatch = (planUrl: string): boolean => /^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+\/actions\/workflows\/[^/]+\/dispatches$/.test(planUrl)

// ---- the re-run guard: the same request again within five minutes is the first run ----------------------------------------------------------------
type Prior = { id: string; thread: string; kind: string; hash: string; params: Params; exit?: { kind: string; ts: number } }
const NEGATED = /\b(?:not|never|no|stop|don'?t|dont|without|cancel)\b/i // "don't run it again" is not "run it again"
const AGAIN =/\b(?:run|queue|start|trigger|dispatch|kick)\b[^.\n]{0,40}\bagain\b|\bagain\b[^.\n]{0,20}\b(?:run|queue|pipeline|workflow)\b/i
// the refusal text when an identical request of this thread went out less than RERUN_MS ago and the user did not say "run it again" since, else null
export async function rerunRefusal(h: Host, a: { thread: string; kind: string; hash: string; params: Params; rows: Prior[] }): Promise<string | null> {
  if (!RUN_KINDS.includes(a.kind)) return null
  const now = await h.clock.now()
  const prior = a.rows
    .filter(r => r.thread === a.thread && r.kind === a.kind && r.hash === a.hash && r.exit?.kind === 'executed' && now - r.exit.ts <= RERUN_MS && r.exit.ts <= now)
    .sort((x, y) => y.exit!.ts - x.exit!.ts)[0]
  if (!prior) return null
  const at = prior.exit!.ts
  if ((await recentPrompts(h).catch(() => [])).some(p => p.ts > at && AGAIN.test(p.text) && !NEGATED.test(p.text))) return null
  const hist = await readJsonl<{ kind?: string; id?: string; result?: string }>(h, `${threadsDir(await homeDir(h))}/${a.thread}/history.jsonl`).catch(() => [])
  const sent = hist.find(e => e.kind === 'action-sent' && e.id === prior.id)
  const run = /^run (\d{1,12})\b/.exec(String(sent?.result ?? ''))
  const mins = Math.max(0, Math.round((now - at) / 60_000))
  if (a.kind === 'ado-pipeline-run') return `${run ? `run ${run[1]} already queued` : 'an identical run was already queued'} (request ${prior.id}, ${mins} min ago): ci it${run ? ` (lean_run ci {host: "ado", org: ${JSON.stringify(a.params.org)}, project: ${JSON.stringify(a.params.project)}, id: ${run[1]}})` : ''}, or say 'run it again' in the chat`
  return `workflow already dispatched (request ${prior.id}, ${mins} min ago): find the run with lean_run ci, or say 'run it again' in the chat`
}
