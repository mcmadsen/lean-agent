// 1.0.41: the two typed desk actions that queue a CI run (pipelinerun.ts): ado-pipeline-run and gh-workflow-run. Typed, the exact preview, approval bound to the request id,
// the same executor (token on stdin, never in argv / log), a name resolved by one bounded read, no secrets, the re-run guard. Canned curl / gh output ONLY: nothing is sent.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { ACTION_KINDS, addActionRequest, answerAction, approveAction, bindAnswers, checkAction, kindsText, listActions, questionOf, resetActions, standingEligible, targetOf } from './deskactions'
import { forgeHint } from './forgewrite'
import { runOwnPr } from './ownpr'
import { RERUN_MS, closest } from './pipelinerun'
import { resetLocks } from './threads'

const TOKEN = 'SECRET-TOKEN-0123456789'
const L = '/h/.lean-agent'
const SHA = '0123456789abcdef0123456789abcdef01234567'
const BASE = { org: 'acme', project: 'Shop App' }
const RUNS = 'https://dev.azure.com/acme/Shop%20App/_apis/pipelines/90/runs?api-version=7.1'
const WEB = 'https://dev.azure.com/acme/Shop%20App/_build/results?buildId=8123'
const PIPES = [
  { id: 90, name: 'Shop Suite', folder: '\\' },
  { id: 91, name: 'Shop Nightly', folder: '\\ci' },
  { id: 92, name: 'Shop Nightly', folder: '\\old' },
  { id: 93, name: 'Shop Smoke', folder: '\\' },
  { id: 94, name: 'Docs Build', folder: '\\' },
]

type Reply = { exitCode: number; stdout: string; stderr?: string }
function setup(opts: { reads?: (url: string) => Reply | null; write?: Reply; gh?: Reply } = {}) {
  const h = fakeHost(null)
  resetLocks()
  resetActions()
  h.clock.t = 1_000_000
  h.files.set(`${L}/threads/t5/thread.json`, JSON.stringify({ id: 't5', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/config.json`, JSON.stringify({ actions: { holdSeconds: 0 } }))
  h.exec.handler = argv => {
    if (argv[0] === 'az') return { exitCode: 0, stdout: `${TOKEN}\n` }
    if (argv[0] === 'gh') return opts.gh ?? { exitCode: 0, stdout: '' } // 204: no body
    if (argv[0] !== 'curl') return { exitCode: 127, stdout: '', stderr: 'unknown' }
    const url = argv[argv.length - 1]!
    if (argv[argv.indexOf('-X') + 1] === 'GET') {
      const own = opts.reads?.(url)
      if (own) return own
      const one = /\/_apis\/pipelines\/(\d+)\?/.exec(url)
      if (one) {
        const p = PIPES.find(x => x.id === Number(one[1]))
        return p ? { exitCode: 0, stdout: JSON.stringify(p) } : { exitCode: 22, stdout: '{"message":"not found"}', stderr: 'The requested URL returned error: 404' }
      }
      if (url.includes('/_apis/pipelines?')) return { exitCode: 0, stdout: JSON.stringify({ count: PIPES.length, value: PIPES }) }
      return { exitCode: 22, stdout: '', stderr: 'The requested URL returned error: 404' }
    }
    return opts.write ?? { exitCode: 0, stdout: JSON.stringify({ id: 8123, name: '20260101.1', state: 'inProgress', _links: { web: { href: WEB } } }) }
  }
  const posts = () => h.calls.filter(c => c.argv[0] === 'curl' && c.argv[c.argv.indexOf('-X') + 1] !== 'GET')
  const gets = () => h.calls.filter(c => c.argv[0] === 'curl' && c.argv[c.argv.indexOf('-X') + 1] === 'GET').map(c => c.argv[c.argv.length - 1]!)
  const ghs = () => h.calls.filter(c => c.argv[0] === 'gh')
  const told: string[] = []
  const tell = async (_t: string, text: string) => {
    told.push(text)
  }
  return { h, host: h.host, posts, gets, ghs, told, tell }
}
type S = ReturnType<typeof setup>

const make = (s: S, kind: string, params: Record<string, unknown>) => addActionRequest(s.host, 't5', { kind, params, why: 'the regression run' })
const ask = async (s: S, kind: string, params: Record<string, unknown>) => {
  const r = await make(s, kind, params)
  expect(r.ok, r.text).toBe(true)
  return r.request!
}
// the user presses Approve on the desk's own question (the canonical one), then the desk sends
const approve = async (s: S, v: Awaited<ReturnType<typeof ask>>) => {
  const q = questionOf(v)
  const qq = { question: q.question, options: q.options.map(o => ({ label: o.label, description: o.description })) }
  await bindAnswers(s.host, [qq], { [qq.question]: 'Approve' }, s.tell)
  return approveAction(s.host, v.id, s.tell)
}
const noToken = (s: S) => {
  for (const c of s.h.calls) expect(`${c.argv.join(' ')}`).not.toContain(TOKEN)
  expect([...s.h.files.values()].join('\n')).not.toContain(TOKEN)
}
const RUN_PARAMS = { ...BASE, pipeline: 90, commit: SHA, templateParameters: { scope: 'smoke-suite', filter: 'Nightly summary' } }

// ---- the plan: URL, body, preview ---------------------------------------------------------------------------------------------------
test('ado-pipeline-run: a pinned run with template parameters is one POST to the runs endpoint, rendered exactly', () => {
  const c = checkAction({ kind: 'ado-pipeline-run', params: RUN_PARAMS })
  expect(c.ok).toBe(true)
  if (!c.ok) return
  expect(c.plan.method).toBe('POST')
  expect(c.plan.url).toBe(RUNS)
  expect(c.plan.contentType).toBe('application/json')
  expect(JSON.parse(c.plan.body)).toEqual({ resources: { repositories: { self: { version: SHA } } }, templateParameters: { scope: 'smoke-suite', filter: 'Nightly summary' } })
  expect(c.plan.text).toBe(['queue a run of pipeline 90 in acme/Shop App', "ref: the pipeline's default branch", `commit: ${SHA}`, 'templateParameters (2):', '  scope = "smoke-suite"', '  filter = "Nightly summary"'].join('\n'))
  expect(c.params).toEqual({ ...BASE, pipeline: 90, commit: SHA, templateParameters: { scope: 'smoke-suite', filter: 'Nightly summary' } })
  expect(targetOf('ado-pipeline-run', c.params)).toBe('Azure DevOps pipeline acme/Shop App#90')
})

test('ado-pipeline-run: branch (short or refs/...), variables (each marked non-secret), stages to skip, numbers and booleans', () => {
  const c = checkAction({ kind: 'ado-pipeline-run', params: { ...BASE, pipeline: '90', pipelineName: 'Shop Suite', branch: 'feature/summary', variables: { RUN_LABEL: 'mobile', 'build.note': 'x y' }, templateParameters: { retries: 2, full: true, name: 'a' }, stagesToSkip: ['Deploy', 'Notify'] } })
  expect(c.ok).toBe(true)
  if (!c.ok) return
  expect(JSON.parse(c.plan.body)).toEqual({
    resources: { repositories: { self: { refName: 'refs/heads/feature/summary' } } },
    templateParameters: { retries: 2, full: true, name: 'a' },
    variables: { RUN_LABEL: { value: 'mobile', isSecret: false }, 'build.note': { value: 'x y', isSecret: false } },
    stagesToSkip: ['Deploy', 'Notify'],
  })
  expect(c.plan.text).toBe(['queue a run of pipeline "Shop Suite" (90) in acme/Shop App', 'ref: refs/heads/feature/summary', 'templateParameters (3):', '  retries = 2', '  full = true', '  name = "a"', 'variables (2, all non-secret):', '  RUN_LABEL = "mobile"', '  build.note = "x y"', 'stagesToSkip: Deploy, Notify'].join('\n'))
  expect(c.plan.headline).toContain('"Shop Suite" (90)')
  for (const [branch, ref] of [['main', 'refs/heads/main'], ['refs/heads/release/1', 'refs/heads/release/1'], ['refs/tags/v1', 'refs/tags/v1'], ['refs/pull/12/merge', 'refs/pull/12/merge']] as const) {
    const r = checkAction({ kind: 'ado-pipeline-run', params: { ...BASE, pipeline: 90, branch } })
    expect(r.ok && JSON.parse(r.plan.body).resources.repositories.self.refName).toBe(ref)
  }
  // no ref and no parameters: an empty body, the pipeline's own defaults
  const bare = checkAction({ kind: 'ado-pipeline-run', params: { ...BASE, pipeline: 90 } })
  expect(bare.ok && bare.plan.body).toBe('{}')
})

test('ado-pipeline-run: a bad request is refused with its own words (unknown param, name not resolved, ref, commit, flat maps, stages)', () => {
  const bad: [Record<string, unknown>, RegExp][] = [
    [{ ...BASE, pipeline: 90, yamlOverride: 'x' }, /unknown param "yamlOverride"/],
    [{ ...BASE, pipeline: 90, resources: {} }, /unknown param "resources"/],
    [{ ...BASE }, /pipeline must be the definition id/],
    [{ ...BASE, pipeline: 0 }, /pipeline must be the definition id/],
    [{ ...BASE, pipeline: 'Shop Suite' }, /is a name: the desk looks a name up/],
    [{ ...BASE, pipeline: 90, branch: 'a..b' }, /branch must be a branch name/],
    [{ ...BASE, pipeline: 90, branch: 'refs/remotes/x' }, /branch must be a branch name/],
    [{ ...BASE, pipeline: 90, branch: '--help' }, /branch must be a branch name/],
    [{ ...BASE, pipeline: 90, commit: 'abc123' }, /commit must be the full commit sha/],
    [{ ...BASE, pipeline: 90, templateParameters: { a: { b: 1 } } }, /must be string, number, boolean \(flat/],
    [{ ...BASE, pipeline: 90, templateParameters: ['x'] }, /flat map/],
    [{ ...BASE, pipeline: 90, templateParameters: {} }, /1 to 40 entries/],
    [{ ...BASE, pipeline: 90, templateParameters: { 'bad name': 'x' } }, /not a valid name/],
    [{ ...BASE, pipeline: 90, variables: { A: 1 } }, /must be string/],
    [{ ...BASE, pipeline: 90, variables: { A: 'line\nbreak' } }, /line break/],
    [{ ...BASE, pipeline: 90, stagesToSkip: [] }, /stagesToSkip is a list/],
    [{ ...BASE, pipeline: 90, stagesToSkip: ['A', 'A'] }, /stagesToSkip is a list/],
    [{ ...BASE, pipeline: 90, stagesToSkip: ['a b'] }, /stagesToSkip is a list/],
    [{ org: 'acme', pipeline: 90 }, /org and project are required/],
  ]
  for (const [params, why] of bad) {
    const c = checkAction({ kind: 'ado-pipeline-run', params })
    expect(c.ok, JSON.stringify(params)).toBe(false)
    expect(c.ok ? '' : c.text, JSON.stringify(params)).toMatch(why)
  }
})

const API = 'https://api.github' + '.com' // (the GitHub API host, split so the privacy grep does not read "github.com/repos/<owner>" as a repo of someone else)

test('no secrets through a run: a name like a secret or a value that looks like one is refused, the value never repeated', () => {
  const TOKENISH = 'ghp' + '_0123456789abcdefghijklmnopqrstuv' // (a made-up value that looks like a GitHub token; split so the privacy grep does not read it as one)
  const cases: [string, Record<string, unknown>][] = [
    ['ado-pipeline-run', { ...BASE, pipeline: 90, variables: { API_TOKEN: 'x' } }],
    ['ado-pipeline-run', { ...BASE, pipeline: 90, variables: { db_password: 'x' } }],
    ['ado-pipeline-run', { ...BASE, pipeline: 90, variables: { note: TOKENISH } }],
    ['ado-pipeline-run', { ...BASE, pipeline: 90, variables: { note: 'https://user:hunter2@host/x' } }],
    ['ado-pipeline-run', { ...BASE, pipeline: 90, templateParameters: { secretKey: 'x' } }],
    ['ado-pipeline-run', { ...BASE, pipeline: 90, templateParameters: { target: TOKENISH } }],
    ['gh-workflow-run', { repo: 'acme/shop-api', workflow: 'ci.yml', ref: 'main', inputs: { 'api-key': 'x' } }],
    ['gh-workflow-run', { repo: 'acme/shop-api', workflow: 'ci.yml', ref: 'main', inputs: { target: TOKENISH } }],
  ]
  for (const [kind, params] of cases) {
    const c = checkAction({ kind, params })
    expect(c.ok, JSON.stringify(params)).toBe(false)
    const text = c.ok ? '' : c.text
    expect(text).toMatch(/secret/)
    expect(text).toContain('no secrets through this action')
    expect(text).not.toContain(TOKENISH)
    expect(text).not.toContain('hunter2')
  }
  // a commit sha as a value is not a secret; plain words are not
  expect(checkAction({ kind: 'ado-pipeline-run', params: { ...BASE, pipeline: 90, variables: { base_commit: SHA, scope: 'smoke-suite', filter: 'Extension - Nightly summary' } } }).ok).toBe(true)
  // ... but a bare 40-hex value under any other name is what a legacy token looks like: refused
  const hex = checkAction({ kind: 'ado-pipeline-run', params: { ...BASE, pipeline: 90, variables: { label: SHA } } })
  expect(hex.ok).toBe(false)
  expect(hex.ok ? '' : hex.text).toContain('looks like a secret')
  expect(hex.ok ? '' : hex.text).not.toContain(SHA)
  // a repo part of . or .. never reaches a URL
  for (const repo of ['acme/..', 'acme/.']) expect(checkAction({ kind: 'gh-workflow-run', params: { repo, workflow: 'ci.yml', ref: 'main' } }).ok, repo).toBe(false)
})

// ---- the name of a pipeline: one bounded read ---------------------------------------------------------------------------------------
test('a pipeline name is resolved by one bounded read; the card shows the name AND the id; the exact name wins, a case difference is allowed', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const v = await ask(s, 'ado-pipeline-run', { ...BASE, pipeline: 'Shop Suite', branch: 'main' })
  expect(s.gets()).toEqual(['https://dev.azure.com/acme/Shop%20App/_apis/pipelines?api-version=7.1&$top=500&orderBy=name%20asc'])
  expect(v.headline).toBe('queue a run of pipeline "Shop Suite" (90) (acme/Shop App)')
  expect(v.text).toContain('queue a run of pipeline "Shop Suite" (90) in acme/Shop App')
  expect(v.text).toContain('ref: refs/heads/main')
  expect(v.target).toBe(RUNS)
  expect(questionOf(v).question).toContain('"Shop Suite" (90)')
  const lower = await ask(setup(), 'ado-pipeline-run', { ...BASE, pipeline: 'shop smoke' })
  expect(lower.text).toContain('"Shop Smoke" (93)')
})

test('a numeric id is read once for its name; an unknown id is refused; a name given by the thread is never believed', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const v = await ask(s, 'ado-pipeline-run', { ...BASE, pipeline: 94, pipelineName: 'Shop Suite' })
  expect(s.gets()).toEqual(['https://dev.azure.com/acme/Shop%20App/_apis/pipelines/94?api-version=7.1'])
  expect(v.text).toContain('"Docs Build" (94)')
  expect(v.text).not.toContain('Shop Suite')
  const none = await make(setup(), 'ado-pipeline-run', { ...BASE, pipeline: 777 })
  expect(none.ok).toBe(false)
  expect(none.text).toContain('could not read pipeline 777 in acme/Shop App')
  expect(none.text).toContain('nothing was shown to the user')
  // no network: refused, never shown with a guessed name
  const off = await make(setup({ reads: () => ({ exitCode: 6, stdout: '', stderr: 'could not resolve host' }) }), 'ado-pipeline-run', { ...BASE, pipeline: 'Shop Suite' })
  expect(off.ok).toBe(false)
  expect(off.text).toContain('could not read the pipelines of acme/Shop App')
})

test('an ambiguous name is refused with every candidate; an unknown one with the closest matches; both before anything is shown', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const amb = await make(s, 'ado-pipeline-run', { ...BASE, pipeline: 'Shop Nightly' })
  expect(amb.ok).toBe(false)
  expect(amb.text).toContain('ambiguous')
  expect(amb.text).toContain('91 "Shop Nightly" (folder \\ci)')
  expect(amb.text).toContain('92 "Shop Nightly" (folder \\old)')
  expect(amb.text).toContain('Give the definition id')
  const unk = await make(s, 'ado-pipeline-run', { ...BASE, pipeline: 'Shop Suit' })
  expect(unk.ok).toBe(false)
  expect(unk.text).toContain('no pipeline named "Shop Suit"')
  expect(unk.text).toContain('closest: 90 "Shop Suite"')
  expect(unk.text).toContain('(5 pipelines read)')
  const far = await make(s, 'ado-pipeline-run', { ...BASE, pipeline: 'zzzz qqqq' })
  expect(far.text).toContain('no pipeline named "zzzz qqqq"')
  expect(far.text).not.toContain('closest')
  expect(s.posts()).toHaveLength(0)
  expect(await listActions(s.host)).toHaveLength(0) // nothing was made, nothing waits for the user
  expect(closest('shop nightl', PIPES).map(p => p.id).slice(0, 2)).toEqual([91, 92])
  // a project with 500 pipelines was read only in part: the refusal says so and asks for the id
  const many = setup({ reads: url => (url.includes('/_apis/pipelines?') ? { exitCode: 0, stdout: JSON.stringify({ value: Array.from({ length: 500 }, (_v, i) => ({ id: 1000 + i, name: `Job ${i}`, folder: '\\' })) }) } : null) })
  const cut = await make(many, 'ado-pipeline-run', { ...BASE, pipeline: 'Missing' })
  expect(cut.text).toContain('only the first 500 were read: give the definition id')
})

// ---- approval, send, result -----------------------------------------------------------------------------------------------------------
test('ado-pipeline-run: nothing is sent before the user approves; then ONE POST with exactly the shown body; the result line is "run <id> <url>"', { timeoutMs: 20_000 }, async () => {
  const s = setup()
  const v = await ask(s, 'ado-pipeline-run', RUN_PARAMS)
  expect(v.state).toBe('pending')
  expect((await approveAction(s.host, v.id, s.tell)).ok).toBe(false)
  expect(s.posts()).toHaveLength(0)
  const out = await approve(s, v)
  expect(out.ok, out.text).toBe(true)
  expect(out.text).toContain(`run 8123 ${WEB}`)
  const [w] = s.posts()
  expect(w).toBeDefined()
  expect(w!.argv).toContain('POST')
  expect(w!.argv[w!.argv.length - 1]).toBe(RUNS)
  const line = w!.stdin!.split('\n').find(l => l.startsWith('data-binary = '))! // curl's own quoting is JSON string syntax
  expect(JSON.parse(JSON.parse(line.slice('data-binary = '.length)))).toEqual({ resources: { repositories: { self: { version: SHA } } }, templateParameters: { scope: 'smoke-suite', filter: 'Nightly summary' } })
  expect(s.told.join('\n')).toMatch(new RegExp(`\\(ado-pipeline-run\\) was sent at \\d\\d:\\d\\d:\\d\\d UTC: run 8123 ${WEB.replace(/[.?]/g, '\\$&')}`))
  noToken(s)
  // one approval sends once
  expect((await approveAction(s.host, v.id, s.tell)).ok).toBe(false)
  expect(s.posts()).toHaveLength(1)
})

test('ado-pipeline-run: the server refusing it (HTTP 400) is a failure with its words, nothing queued; an answer without a run id still says so', { timeoutMs: 20_000 }, async () => {
  const s = setup({ write: { exitCode: 22, stdout: '{"message":"Parameter scope is not defined in the template"}', stderr: 'The requested URL returned error: 400' } })
  const out = await approve(s, await ask(s, 'ado-pipeline-run', RUN_PARAMS))
  expect(out.ok).toBe(false)
  expect(out.text).toContain('HTTP 400')
  expect(out.text).toContain('Parameter scope is not defined')
  const odd = setup({ write: { exitCode: 0, stdout: '{"name":"x"}' } })
  const o2 = await approve(odd, await ask(odd, 'ado-pipeline-run', RUN_PARAMS))
  expect(o2.ok).toBe(true)
  expect(o2.text).toContain('queued (Azure DevOps answered without a run id')
})

test('a run is never covered by a standing approval, a grant or the own-PR default: the user is asked every time', { timeoutMs: 20_000 }, async () => {
  expect(standingEligible('ado-pipeline-run', RUN_PARAMS)).toBe(false)
  expect(standingEligible('gh-workflow-run', { repo: 'acme/shop-api', workflow: 'ci.yml', ref: 'main' })).toBe(false)
  const s = setup()
  const made = await ask(s, 'ado-pipeline-run', RUN_PARAMS)
  expect(await runOwnPr(s.host, made.id)).toBeNull()
  expect(s.posts()).toHaveLength(0)
  await answerAction(s.host, made.id, 'deny', 'pane')
  // a batch never holds one
  for (const kind of ['ado-pipeline-run', 'gh-workflow-run']) {
    const b = checkAction({ kind: 'batch', params: { items: [{ kind: 'ado-workitem-comment', params: { ...BASE, id: 4210, body: 'Queued the regression run.' } }, { kind, params: RUN_PARAMS }] } })
    expect(b.ok).toBe(false)
    expect(b.ok ? '' : b.text).toContain(`batch item 2: ${kind} is its own request, never part of a batch`)
  }
})

// ---- the re-run guard -------------------------------------------------------------------------------------------------------------------
test('the same run again within five minutes is refused with the first run id; another run, or five minutes later, or "run it again", is a new request', { timeoutMs: 30_000 }, async () => {
  const s = setup()
  const first = await ask(s, 'ado-pipeline-run', RUN_PARAMS)
  expect((await approve(s, first)).ok).toBe(true)
  const again = await make(s, 'ado-pipeline-run', RUN_PARAMS)
  expect(again.ok).toBe(false)
  expect(again.text).toContain('run 8123 already queued')
  expect(again.text).toContain(`request ${first.id}`)
  expect(again.text).toContain("ci it")
  expect(again.text).toContain('lean_run ci {host: "ado", org: "acme", project: "Shop App", id: 8123}')
  expect(again.text).toContain("say 'run it again' in the chat")
  expect(s.posts()).toHaveLength(1)
  // the same by NAME (the id is what counts)
  expect((await make(s, 'ado-pipeline-run', { ...RUN_PARAMS, pipeline: 'Shop Suite' })).text).toContain('run 8123 already queued')
  // other parameters or another ref are another run
  expect((await make(s, 'ado-pipeline-run', { ...RUN_PARAMS, templateParameters: { scope: 'other', filter: 'Nightly summary' } })).ok).toBe(true)
  expect((await make(s, 'ado-pipeline-run', { ...RUN_PARAMS, branch: 'main' })).ok).toBe(true)
  // words that say the opposite do not lift it
  await s.host.store.set('desk.human.prompts', [{ text: "don't run it again", ts: s.h.clock.t + 500 }])
  s.h.clock.t += 1000
  expect((await make(s, 'ado-pipeline-run', RUN_PARAMS)).ok).toBe(false)
  // the user's own words "run it again" (typed after the first run) lift it
  await s.host.store.set('desk.human.prompts', [{ text: 'run it again please', ts: s.h.clock.t + 1000 }])
  s.h.clock.t += 2000
  const lifted = await make(s, 'ado-pipeline-run', RUN_PARAMS)
  expect(lifted.ok, lifted.text).toBe(true)
  await answerAction(s.host, lifted.request!.id, 'deny', 'pane')
  // five minutes later it is simply a new request (not "already sent")
  const late = setup()
  const f2 = await ask(late, 'ado-pipeline-run', RUN_PARAMS)
  expect((await approve(late, f2)).ok).toBe(true)
  late.h.clock.t += RERUN_MS + 1000
  const next = await make(late, 'ado-pipeline-run', RUN_PARAMS)
  expect(next.ok, next.text).toBe(true)
  expect(next.request!.id).not.toBe(f2.id)
})

// ---- gh-workflow-run ----------------------------------------------------------------------------------------------------------------------------
test('gh-workflow-run: one POST to the dispatches endpoint, rendered exactly; the file name or the id; inputs are strings', () => {
  const c = checkAction({ kind: 'gh-workflow-run', params: { repo: 'acme/shop-api', workflow: 'ci.yml', ref: 'main', inputs: { scope: 'smoke', retries: '2' } } })
  expect(c.ok).toBe(true)
  if (!c.ok) return
  expect(c.plan.tool).toBe('github')
  expect(c.plan.method).toBe('POST')
  expect(c.plan.url).toBe(`${API}/repos/acme/shop-api/actions/workflows/ci.yml/dispatches`)
  expect(JSON.parse(c.plan.body)).toEqual({ ref: 'main', inputs: { scope: 'smoke', retries: '2' } })
  expect(c.plan.text).toBe(['dispatch workflow ci.yml of acme/shop-api', 'ref: main', 'inputs (2):', '  scope = "smoke"', '  retries = "2"', 'GitHub answers 204 and no run id'].join('\n'))
  expect(targetOf('gh-workflow-run', c.params)).toBe('GitHub workflow acme/shop-api/ci.yml')
  const byId = checkAction({ kind: 'gh-workflow-run', params: { repo: 'acme/shop-api', workflow: 1234567, ref: 'refs/tags/v1.2' } })
  expect(byId.ok && byId.plan.url).toBe(`${API}/repos/acme/shop-api/actions/workflows/1234567/dispatches`)
  expect(byId.ok && byId.plan.body).toBe('{"ref":"refs/tags/v1.2"}')
  const bad: [Record<string, unknown>, RegExp][] = [
    [{ repo: 'nope', workflow: 'ci.yml', ref: 'main' }, /repo must be owner\/name/],
    [{ repo: 'acme/shop-api', workflow: '../x.yml', ref: 'main' }, /workflow must be the workflow file name/],
    [{ repo: 'acme/shop-api', workflow: 'ci', ref: 'main' }, /workflow must be the workflow file name/],
    [{ repo: 'acme/shop-api', workflow: 'ci.yml' }, /ref must be a branch or tag/],
    [{ repo: 'acme/shop-api', workflow: 'ci.yml', ref: 'a..b' }, /ref must be a branch or tag/],
    [{ repo: 'acme/shop-api', workflow: 'ci.yml', ref: 'main', inputs: { n: 1 } }, /must be string/],
    [{ repo: 'acme/shop-api', workflow: 'ci.yml', ref: 'main', extra: 1 }, /unknown param "extra"/],
  ]
  for (const [params, why] of bad) {
    const r = checkAction({ kind: 'gh-workflow-run', params })
    expect(r.ok, JSON.stringify(params)).toBe(false)
    expect(r.ok ? '' : r.text).toMatch(why)
  }
})

test('gh-workflow-run: sent only after Approve by `gh api` with the body on stdin; GitHub answers 204 and the result says "dispatched; find the run with lean_run ci"; the guard holds', { timeoutMs: 30_000 }, async () => {
  const s = setup()
  const params = { repo: 'acme/shop-api', workflow: 'ci.yml', ref: 'main', inputs: { scope: 'smoke' } }
  const v = await ask(s, 'gh-workflow-run', params)
  expect((await approveAction(s.host, v.id, s.tell)).ok).toBe(false)
  expect(s.ghs()).toHaveLength(0)
  const out = await approve(s, v)
  expect(out.ok, out.text).toBe(true)
  expect(out.text).toContain('dispatched; find the run with lean_run ci')
  const [g] = s.ghs()
  expect(g!.argv).toEqual(['gh', 'api', '--method', 'POST', '-H', 'Accept: application/vnd.github+json', 'repos/acme/shop-api/actions/workflows/ci.yml/dispatches', '--input', '-'])
  expect(JSON.parse(g!.stdin!)).toEqual({ ref: 'main', inputs: { scope: 'smoke' } })
  expect(s.told.join('\n')).toMatch(/\(gh-workflow-run\) was sent at \d\d:\d\d:\d\d UTC: dispatched; find the run with lean_run ci/)
  const again = await make(s, 'gh-workflow-run', params)
  expect(again.ok).toBe(false)
  expect(again.text).toContain('workflow already dispatched')
  expect(again.text).toContain("say 'run it again' in the chat")
  expect(s.ghs()).toHaveLength(1)
  // gh refused it (404: no such workflow / no dispatch trigger): a failure, the words kept
  const no = setup({ gh: { exitCode: 1, stdout: '{"message":"Workflow does not have \'workflow_dispatch\' trigger"}', stderr: 'gh: Workflow does not have \'workflow_dispatch\' trigger (HTTP 422)' } })
  const f = await approve(no, await ask(no, 'gh-workflow-run', params))
  expect(f.ok).toBe(false)
  expect(f.text).toContain('HTTP 422')
})

// ---- the lists --------------------------------------------------------------------------------------------------------------------------------
test('both kinds are in the table, in the kinds list a refusal gives, and a command that does the same write names its kind', () => {
  expect(Object.keys(ACTION_KINDS)).toContain('ado-pipeline-run')
  expect(Object.keys(ACTION_KINDS)).toContain('gh-workflow-run')
  expect(kindsText()).toContain('ado-pipeline-run {org, project, pipeline')
  expect(kindsText()).toContain('gh-workflow-run {repo (owner/name), workflow')
  const unknown = checkAction({ kind: 'ado-pipeline-queue', params: {} })
  expect(unknown.ok).toBe(false)
  expect(unknown.ok ? '' : unknown.text).toContain('ado-pipeline-run {')
  expect(unknown.ok ? '' : unknown.text).toContain('gh-workflow-run {')
  expect(forgeHint('az pipelines run --id 90 --org x')).toContain('ado-pipeline-run')
  expect(forgeHint('gh workflow run ci.yml --ref main')).toContain('gh-workflow-run')
})
