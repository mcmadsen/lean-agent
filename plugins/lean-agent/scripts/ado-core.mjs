// The built-in Azure DevOps helpers (docs/ado-helpers.md, skills/ado): read a PR's review threads IN FULL, wait for pipeline runs (builds), wait for
// a PR to complete and follow its builds. READS only (GET), through the user's own Entra login (`az rest`, see scripts/ado.mjs): no PAT, no token
// ever reaches this code. Pure: the reads (`io.get`), the clock (`io.now`) and the pause (`io.sleep`) are injected, so the specs drive it with a
// fake az and a fake clock. Waiting is BOUNDED: one call waits at most `ado.waitMaxMinutes` (hard cap 9: lean_run stops a command at 10) and then
// answers "still pending" with what is done and what is not; the thread calls again. Also the pure parts of lean_run get (hooks/forgeget.ts):
// threadLines, selectFields. No imports of the mod.

export const WAIT_DEFAULT_MIN = 8
export const WAIT_HARD_MAX_MIN = 9
export const POLL_FIRST_MS = 15_000 // the first pause; each next one x1.5, at most POLL_MAX_MS
export const POLL_MAX_MS = 30_000
export const AFTER_MERGE_MS = 120_000 // after the merge: how long builds of the merge commit may take to show up before "none found"
export const OUT_MAX = 16_000
export const IDS_MAX = 20
export const ADO_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798' // Azure DevOps, for `az rest --resource`

const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const arr = v => (Array.isArray(v) ? v : [])
const str = v => (typeof v === 'string' ? v : '')
const lc = s => String(s ?? '').toLowerCase()
const enc = encodeURIComponent
export const oneLine = (s, n = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const dec = s => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

// ---- secrets: nothing that looks like a token ever leaves (az prints none; an error text is scrubbed all the same) ----
export const scrub = s => String(s ?? '').replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***').replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/g, '***').replace(/\b(accessToken|access_token|token)(["']?\s*[:=]\s*["']?)[^\s"',}]{8,}/gi, '$1$2***')

// ---- the target: the thread's own project remote; anything the caller names must be that ----
const ORG = /^[A-Za-z0-9][A-Za-z0-9-]{0,49}$/
const nameOk = s => typeof s === 'string' && s === s.trim() && /^[^\x00-\x1f\x7f\\/?#:*"<>|%@]{1,128}$/.test(s) && !s.startsWith('-')
// origin URL -> {org, project, repo} (https dev.azure.com, *.visualstudio.com, ssh v3), else null
export function parseOrigin(url) {
  const u = String(url ?? '').trim()
  const m =
    /^https?:\/\/(?:[^@/\s]+@)?dev\.azure\.com\/([^/\s]+)\/([^/\s]+)\/_git\/([^/?#\s]+?)\/?$/i.exec(u) ??
    /^https?:\/\/(?:[^@/\s]+@)?([^./\s]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/\s]+)\/_git\/([^/?#\s]+?)\/?$/i.exec(u) ??
    /^(?:ssh:\/\/)?[^@/\s]+@(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)(?::\d+)?[:/]v3\/([^/\s]+)\/([^/\s]+)\/([^/\s]+?)\/?$/i.exec(u)
  if (!m) return null
  const [org, project, repo] = [dec(m[1]), dec(m[2]), dec(m[3]).replace(/\.git$/, '')]
  return ORG.test(org) && nameOk(project) && nameOk(repo) ? { org, project, repo } : null
}
// a PR link -> {org, project, repo, pr}
export function parsePrUrl(s) {
  const m = /^https?:\/\/(?:[^@/\s]+@)?(?:dev\.azure\.com\/([^/\s]+)|([^./\s]+)\.visualstudio\.com(?:\/DefaultCollection)?)\/([^/\s]+)\/_git\/([^/\s]+)\/pullrequest\/(\d{1,9})(?:[/?#]\S*)?$/i.exec(String(s ?? '').trim())
  return m ? { org: dec(m[1] ?? m[2]), project: dec(m[3]), repo: dec(m[4]), pr: Number(m[5]) } : null
}
// `allowed`: the thread's project remote (null: none). `want`: what the caller named (each part optional). Returns the target or why not.
export function checkTarget(allowed, want = {}, needRepo = true) {
  if (!allowed) return { ok: false, why: 'no Azure DevOps project to read: run it from your thread (lean_run) or a worktree whose origin is on dev.azure.com' }
  const mine = `${allowed.org}/${allowed.project}${needRepo ? `/${allowed.repo}` : ''}`
  for (const k of needRepo ? ['org', 'project', 'repo'] : ['org', 'project']) {
    const v = want[k]
    if (v === undefined || v === '') continue
    if (typeof v !== 'string' || lc(v) !== lc(allowed[k])) return { ok: false, why: `${k} ${oneLine(v, 60)} is not your project's (${mine}): these helpers read only the thread's own project` }
  }
  return { ok: true, target: { org: allowed.org, project: allowed.project, repo: allowed.repo } }
}
const base = t => `https://dev.azure.com/${enc(t.org)}/${enc(t.project)}/_apis`
export const prUrl = (t, pr) => `${base(t)}/git/repositories/${enc(t.repo)}/pullRequests/${pr}?api-version=7.1`
export const threadsUrl = (t, pr) => `${base(t)}/git/repositories/${enc(t.repo)}/pullRequests/${pr}/threads?api-version=7.1`
export const buildUrl = (t, id) => `${base(t)}/build/builds/${id}?api-version=7.1`
export const buildsUrl = (t, branch) => `${base(t)}/build/builds?branchName=${enc(branch)}&queryOrder=queueTimeDescending&$top=30&api-version=7.1`

// ---- PR threads ----
const isSystemComment = c => !!str(c.commentType) && c.commentType !== 'text'
// one thread -> {id, status, file, line, system, deleted, comments[{id, parent, author, date, text, system, deleted}]}
export function parseThreads(json) {
  const list = Array.isArray(json) ? json : arr(obj(json).value)
  return list.map(t => {
    const th = obj(t)
    const ctx = obj(th.threadContext)
    const line = [ctx.rightFileStart, ctx.leftFileStart].map(x => obj(x).line).find(x => typeof x === 'number')
    const comments = arr(th.comments).map(c => {
      const cm = obj(c)
      return { id: cm.id, parent: typeof cm.parentCommentId === 'number' && cm.parentCommentId > 0 ? cm.parentCommentId : 0, author: str(obj(cm.author).displayName) || str(obj(cm.author).uniqueName) || 'unknown', date: str(cm.publishedDate).slice(0, 10), text: str(cm.content).trim(), system: isSystemComment(cm), deleted: cm.isDeleted === true }
    })
    const system = 'CodeReviewThreadType' in obj(th.properties) || (comments.length > 0 && comments.every(c => c.system))
    return { id: th.id, status: str(th.status) || (system ? 'system' : 'none'), file: str(ctx.filePath), line: line ?? null, side: typeof obj(ctx.rightFileStart).line === 'number' ? 'right' : line !== undefined ? 'left' : '', system, deleted: th.isDeleted === true, comments }
  })
}
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
// the threads in full. o: {all: system and deleted too, status: [names], thread: id}
export function threadsText(json, o = {}, label = '') {
  const all = parseThreads(json)
  const want = (o.status ?? []).map(lc)
  let hiddenSys = 0
  let hiddenDel = 0
  let hiddenComments = 0
  const shown = all.filter(t => {
    if (o.thread !== undefined && String(t.id) !== String(o.thread)) return false
    if (want.length && !want.includes(lc(t.status))) return false
    if (!o.all && t.deleted) return hiddenDel++, false
    if (!o.all && t.system) return hiddenSys++, false
    return true
  })
  const counts = {}
  for (const t of shown) counts[t.status] = (counts[t.status] ?? 0) + 1
  const blocks = shown.map(t => {
    const where = t.file ? `${t.file}${t.line !== null ? `:${t.line}` : ''}${t.side === 'left' ? ' (old side)' : ''}` : 'general'
    const cs = t.comments.filter(c => o.all || (!c.deleted && !c.system))
    hiddenComments += t.comments.length - cs.length
    const rows = cs.map(c => {
      const tag = [c.id, c.author, c.date, c.parent ? `reply to ${c.parent}` : '', c.system ? 'system' : '', c.deleted ? 'deleted' : ''].filter(x => x !== '' && x !== undefined).join(' · ')
      const text = c.deleted && !c.text ? '(deleted)' : c.text || '(empty)'
      return `  ${tag}: ${text.replace(/\r/g, '').split('\n').join('\n    ')}`
    })
    return [`#${t.id} ${t.status}${t.deleted ? ' (deleted thread)' : ''} · ${where} · ${plural(cs.length, 'comment')}`, ...rows].join('\n')
  })
  const sum = Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')
  const hid = [hiddenSys ? `${hiddenSys} system` : '', hiddenDel ? `${hiddenDel} deleted` : '', hiddenComments ? plural(hiddenComments, 'system or deleted comment') : ''].filter(Boolean)
  const head = `${label}${plural(shown.length, 'thread')}${sum ? ` (${sum})` : ''}${hid.length ? `; hidden: ${hid.join(', ')} (--all shows them)` : ''}`
  return cutText([head, ...blocks].join('\n'))
}
export const cutText = s => (s.length > OUT_MAX ? `${s.slice(0, OUT_MAX)}\n…(cut at ${OUT_MAX} characters: narrow it with --status active or --thread <id>)` : s)
// one line per thread (lean_run get threads: true, hooks/forgeget.ts): id, status, the first comment's first 80 characters
export function threadLines(json) {
  const list = Array.isArray(json) ? json : arr(obj(json).value)
  if (!list.length) return 'no threads'
  return list
    .map(t => {
      const th = obj(t)
      const first = obj(arr(th.comments)[0])
      const status = str(th.status) || (th.isDeleted === true ? 'deleted' : 'none')
      return `${typeof th.id === 'number' || typeof th.id === 'string' ? th.id : '?'} · ${status} · ${oneLine(str(first.content), 80)}`
    })
    .join('\n')
}

// lean_run get `select` (hooks/forgeget.ts): the JSON cut down to the dotted paths, through arrays element by element; an absent path leaves nothing
function pickPath(v, segs) {
  if (!segs.length) return v
  if (Array.isArray(v)) return v.map(x => pickPath(x, segs))
  if (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, segs[0])) {
    const r = pickPath(v[segs[0]], segs.slice(1))
    return r === undefined ? undefined : { [segs[0]]: r }
  }
  return undefined
}
function merge(a, b) {
  if (a === undefined) return b
  if (b === undefined) return a
  if (Array.isArray(a) && Array.isArray(b)) return a.map((x, i) => merge(x, b[i]))
  if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const out = { ...a }
    for (const [k, v] of Object.entries(b)) out[k] = merge(out[k], v)
    return out
  }
  return a
}
const tidy = v => (Array.isArray(v) ? v.filter(x => x !== undefined).map(tidy) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, tidy(x)])) : v)
export function selectFields(json, paths) {
  let out
  for (const p of paths) out = merge(out, pickPath(json, p.split('.')))
  return tidy(out ?? null)
}

// ---- builds ----
const BAD = /^(failed|canceled|cancelled|partiallysucceeded)$/i
export function buildState(b, id) {
  const o = obj(b)
  const status = str(o.status) || 'unknown'
  const result = str(o.result)
  const name = [str(obj(o.definition).name), str(o.buildNumber)].filter(Boolean).join(' #')
  const url = [obj(obj(o._links).web).href, o.url].find(u => typeof u === 'string' && /^https?:\/\//.test(u)) ?? ''
  const done = status === 'completed'
  return { id: String(o.id ?? id ?? '?'), name, status, result, url, done, failed: done && (BAD.test(result) || result === ''), errors: 0, note: '' }
}
const buildLine = b => [b.id, b.name, b.errors ? `could not read it (${b.note})` : `${b.status}${b.result ? ` / ${b.result}` : ''}`, b.url].filter(Boolean).join(' · ')
const mins = ms => `${Math.max(0, Math.round(ms / 60_000))} min`

// the wait loop shared by both waits: `step()` reads once and says {done, ...}; between reads a growing pause; never past the deadline
async function loop(io, maxMs, step) {
  const start = await io.now()
  const deadline = start + maxMs
  let pause = POLL_FIRST_MS
  for (;;) {
    const s = await step(start)
    if (s.done) return { ...s, waited: (await io.now()) - start }
    const now = await io.now()
    if (maxMs <= 0 || now + pause > deadline) return { ...s, done: false, waited: now - start }
    await io.sleep(pause)
    pause = Math.min(POLL_MAX_MS, Math.round(pause * 1.5))
  }
}
const errText = e => scrub(oneLine(e?.message ?? e, 160))
// no az, no login: no wait helps, the call ends at once (exit 2) instead of polling to its limit
const fatal = e => {
  if (e?.fatal) throw e
}

// wait until every build of `ids` has completed. -> {code: 0 all good | 1 one failed | 3 still pending, text}
export async function waitBuilds(io, t, ids, maxMs) {
  const runs = new Map(ids.map(id => [String(id), { ...buildState({}, id), status: 'not read yet' }]))
  const r = await loop(io, maxMs, async () => {
    for (const id of ids) {
      const cur = runs.get(String(id))
      if (cur.done) continue
      try {
        const b = await io.get(buildUrl(t, id))
        if (!obj(b).id && !obj(b).status) throw new Error('no build in the answer')
        runs.set(String(id), buildState(b, id))
      } catch (e) {
        fatal(e)
        const errors = cur.errors + 1
        runs.set(String(id), { ...cur, errors, note: errText(e), done: errors >= 3, failed: errors >= 3 })
      }
    }
    return { done: [...runs.values()].every(b => b.done) }
  })
  const list = [...runs.values()]
  const pending = list.filter(b => !b.done)
  const failed = list.filter(b => b.done && b.failed)
  if (!r.done) return { code: 3, text: [`still pending after ${mins(r.waited)} (this call's limit): ${pending.length} of ${list.length} not finished; call again to keep waiting`, ...section('done', list.filter(b => b.done)), ...section('pending', pending)].join('\n') }
  return { code: failed.length ? 1 : 0, text: [`all ${list.length} finished${r.waited >= 60_000 ? ` after ${mins(r.waited)}` : ''}: ${list.length - failed.length} succeeded, ${failed.length} failed or could not be read`, ...list.map(b => `  ${buildLine(b)}`)].join('\n') }
}
const section = (name, list) => (list.length ? [`${name}:`, ...list.map(b => `  ${buildLine(b)}`)] : [])

// the latest build of each pipeline (definition) on a branch, optionally only those of one commit
export function latestPerPipeline(json, commit = '') {
  const seen = new Map()
  for (const b of arr(obj(json).value ?? json)) {
    const o = obj(b)
    if (commit && lc(o.sourceVersion) !== lc(commit)) continue
    const key = String(obj(o.definition).id ?? obj(o.definition).name ?? o.id)
    if (!seen.has(key)) seen.set(key, buildState(o))
  }
  return [...seen.values()]
}

// wait until PR `pr` completes (merges), following its validation builds, then the builds of the merge commit.
// -> {code: 0 merged and its builds good | 1 abandoned, a conflict, a policy or build failure | 3 still pending, text}
export async function waitPr(io, t, pr, maxMs) {
  let mergedAt = 0
  let last = { state: 'not read yet', builds: [], lines: [] }
  const r = await loop(io, maxMs, async () => {
    let p
    try {
      p = obj(await io.get(prUrl(t, pr)))
      if (!p.status) throw new Error('no pull request in the answer')
    } catch (e) {
      fatal(e)
      last = { ...last, errors: (last.errors ?? 0) + 1, note: errText(e) }
      return last.errors >= 3 ? { done: true, code: 1, head: `PR ${pr} could not be read (${last.note})` } : { done: false }
    }
    last.errors = 0
    const status = str(p.status)
    const ms = str(p.mergeStatus)
    const auto = p.autoCompleteSetBy ? 'auto-complete on' : 'auto-complete off'
    if (status === 'abandoned') return { done: true, code: 1, head: `PR ${pr} was abandoned` }
    if (status === 'active') {
      let builds = []
      try {
        builds = latestPerPipeline(await io.get(buildsUrl(t, `refs/pull/${pr}/merge`)))
      } catch (e) {
        fatal(e)
        last.note = errText(e)
      }
      last = { ...last, state: `active, merge ${ms || 'not checked'}, ${auto}${p.isDraft ? ', draft' : ''}`, builds }
      if (ms === 'conflicts') return { done: true, code: 1, head: `PR ${pr} has a merge conflict: it cannot complete until the conflict is resolved`, builds }
      if (ms === 'rejectedByPolicy' || ms === 'failure') return { done: true, code: 1, head: `PR ${pr} cannot merge (merge status ${ms})`, builds }
      const bad = builds.filter(b => b.failed)
      if (bad.length) return { done: true, code: 1, head: `PR ${pr} is blocked: validation build ${bad.map(b => b.name || b.id).join(', ')} failed`, builds }
      return { done: false }
    }
    if (status !== 'completed') {
      last = { ...last, state: status }
      return { done: false }
    }
    // completed: the builds of the merge commit on the target branch
    const commit = str(obj(p.lastMergeCommit).commitId)
    const target = str(p.targetRefName)
    if (!mergedAt) mergedAt = await io.now()
    let builds = []
    try {
      builds = commit && target ? latestPerPipeline(await io.get(buildsUrl(t, target)), commit) : []
    } catch (e) {
      fatal(e)
      last.note = errText(e)
    }
    const merged = `PR ${pr} completed (merged into ${target.replace(/^refs\/heads\//, '') || '?'}${commit ? ` as ${commit.slice(0, 8)}` : ''})`
    last = { ...last, state: `completed${commit ? `, merge commit ${commit.slice(0, 8)}` : ''}`, builds }
    if (!builds.length) return (await io.now()) - mergedAt >= AFTER_MERGE_MS || !commit ? { done: true, code: 0, head: `${merged}; no build of the merge commit was found` } : { done: false }
    if (!builds.every(b => b.done)) return { done: false }
    const bad = builds.filter(b => b.failed)
    return { done: true, code: bad.length ? 1 : 0, head: `${merged}; ${bad.length ? `build ${bad.map(b => b.name || b.id).join(', ')} of the merge commit failed` : `${plural(builds.length, 'build')} of the merge commit succeeded`}`, builds }
  })
  const builds = r.builds ?? last.builds
  const rows = builds.map(b => `  ${buildLine(b)}`)
  if (!r.done) {
    const done = builds.filter(b => b.done)
    const open = builds.filter(b => !b.done)
    return { code: 3, text: [`still pending after ${mins(r.waited)} (this call's limit): PR ${pr} is ${last.state}${last.note ? ` (last read: ${last.note})` : ''}; call again to keep waiting`, ...section('builds done', done), ...section('builds pending', open)].join('\n') }
  }
  return { code: r.code, text: [r.head, ...(rows.length ? ['builds:', ...rows] : [])].join('\n') }
}

// ---- the command line (scripts/ado.mjs passes the real io; the specs a fake one) ----
export const USAGE = 'usage: ado.mjs threads --pr <n|url> [--all] [--status active,fixed] [--thread <id>] | builds --ids <id,id> [--minutes n] | pr --pr <n|url> [--minutes n]   (also --org --project --repo: checked against your project)'
export function parseArgs(argv) {
  const [cmd, ...rest] = argv
  const o = { cmd, all: false, status: [] }
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    const val = () => {
      const v = rest[++i]
      if (v === undefined) throw new Error(`${a} needs a value`)
      return v
    }
    if (a === '--all') o.all = true
    else if (a === '--pr') o.pr = val()
    else if (a === '--ids' || a === '--id') o.ids = val()
    else if (a === '--minutes') o.minutes = val()
    else if (a === '--status') o.status = val().split(',').map(s => s.trim()).filter(Boolean)
    else if (a === '--thread') o.thread = val()
    else if (a === '--org' || a === '--project' || a === '--repo') o[a.slice(2)] = val()
    else throw new Error(`unknown argument ${oneLine(a, 40)}`)
  }
  return o
}
const whole = v => (/^\d{1,12}$/.test(String(v ?? '').trim()) ? Number(String(v).trim()) : null)
// the minutes one call waits: --minutes (0 = one look), else ado.waitMinutes; never above ado.waitMaxMinutes, never above the hard cap
export function waitMs(asked, cfg = {}) {
  const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d)
  const max = Math.min(WAIT_HARD_MAX_MIN, Math.max(1, num(cfg.waitMaxMinutes, WAIT_HARD_MAX_MIN)))
  const want = asked === undefined ? num(cfg.waitMinutes, WAIT_DEFAULT_MIN) : Number(asked)
  if (!Number.isFinite(want) || want < 0) throw new Error('--minutes is a number of minutes (0 = look once)')
  return Math.round(Math.min(want, max) * 60_000)
}
// -> {code, text}; code 2 = a refusal or a usage error (nothing was read)
export async function run(io, argv, ctx) {
  let o
  try {
    o = parseArgs(argv)
    if (!['threads', 'builds', 'pr'].includes(o.cmd)) throw new Error(o.cmd ? `unknown command ${oneLine(o.cmd, 30)}` : 'no command')
  } catch (e) {
    return { code: 2, text: `${e.message}\n${USAGE}` }
  }
  const want = { org: o.org, project: o.project, repo: o.repo }
  let pr = null
  if (o.cmd !== 'builds') {
    const link = parsePrUrl(o.pr)
    if (link) {
      for (const k of ['org', 'project', 'repo']) if (want[k] === undefined) want[k] = link[k]
      pr = link.pr
    } else pr = whole(o.pr)
    if (!pr) return { code: 2, text: `--pr is the PR number or its link\n${USAGE}` }
  }
  const chk = checkTarget(ctx.allowed, want, o.cmd !== 'builds')
  if (!chk.ok) return { code: 2, text: chk.why }
  const t = chk.target
  let ms = 0
  try {
    ms = waitMs(o.minutes, ctx.cfg)
  } catch (e) {
    return { code: 2, text: e.message }
  }
  const ids = String(o.ids ?? '').split(/[,\s]+/).filter(Boolean).map(whole)
  if (o.cmd === 'builds' && (!ids.length || ids.length > IDS_MAX || ids.some(x => !x))) return { code: 2, text: `--ids is a comma list of 1 to ${IDS_MAX} build (run) ids\n${USAGE}` }
  try {
    if (o.cmd === 'threads') return { code: 0, text: threadsText(await io.get(threadsUrl(t, pr)), { all: o.all, status: o.status, thread: o.thread }, `PR ${pr} (${t.org}/${t.project}/${t.repo}): `) }
    if (o.cmd === 'pr') return await waitPr(io, t, pr, ms)
    return await waitBuilds(io, t, [...new Set(ids)], ms)
  } catch (e) {
    return { code: 2, text: `could not read from Azure DevOps: ${errText(e)}` }
  }
}
