// The built-in Azure DevOps helpers (docs/ado-helpers.md, skills/ado): a PR's review threads in full, wait for builds, wait for a PR to merge.
// GET only; io.get (az rest in scripts/ado.mjs: no token here), io.now, io.sleep are injected (specs: fake az + clock). A wait is bounded (ado.waitMaxMinutes).
// Compact on purpose: a spec imports it, so it counts toward the validator's type-check size limit.
export const WAIT_DEFAULT_MIN = 8
export const WAIT_HARD_MAX_MIN = 9
export const POLL_FIRST_MS = 15_000 // then x1.5 per pause, at most POLL_MAX_MS
export const POLL_MAX_MS = 30_000
export const AFTER_MERGE_MS = 120_000 // merged and no build of the merge commit after this: "none found"
export const OUT_MAX = 16_000
export const IDS_MAX = 20
export const ADO_RESOURCE = '499b84ac-1321-427f-aa17-267ca6975798' // az rest --resource
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const arr = v => (Array.isArray(v) ? v : [])
const str = v => (typeof v === 'string' ? v : '')
const lc = s => String(s ?? '').toLowerCase()
const enc = encodeURIComponent
const list = j => (Array.isArray(j) ? j : arr(obj(j).value))
const n_ = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
export const oneLine = (s, n = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n)
const dec = s => { try { return decodeURIComponent(s) } catch { return s } }
// nothing that looks like a token leaves (az prints none; errors are scrubbed all the same)
export const scrub = s => String(s ?? '').replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, '$1 ***').replace(/\beyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]{6,}/g, '***').replace(/\b(accessToken|access_token|token)(["']?\s*[:=]\s*["']?)[^\s"',}]{8,}/gi, '$1$2***')
const errText = e => scrub(oneLine(e?.message ?? e, 160))
const fatal = e => { if (e?.fatal) throw e } // no az / no login: no wait helps, exit 2 at once

// the target: the thread's project remote; whatever the caller names must be it
const nameOk = s => s === s.trim() && /^[^\x00-\x1f\x7f\\/?#:*"<>|%@]{1,128}$/.test(s) && !s.startsWith('-')
// origin URL (https, *.visualstudio.com, ssh v3) -> {org, project, repo} | null
export function parseOrigin(url) {
  const u = String(url ?? '').trim()
  const m = /^https?:\/\/(?:[^@/\s]+@)?dev\.azure\.com\/([^/\s]+)\/([^/\s]+)\/_git\/([^/?#\s]+?)\/?$/i.exec(u) ?? /^https?:\/\/(?:[^@/\s]+@)?([^./\s]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/\s]+)\/_git\/([^/?#\s]+?)\/?$/i.exec(u) ?? /^(?:ssh:\/\/)?[^@/\s]+@(?:ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)(?::\d+)?[:/]v3\/([^/\s]+)\/([^/\s]+)\/([^/\s]+?)\/?$/i.exec(u)
  const [org, project, repo] = m ? [dec(m[1]), dec(m[2]), dec(m[3]).replace(/\.git$/, '')] : []
  return m && /^[A-Za-z0-9][A-Za-z0-9-]{0,49}$/.test(org) && nameOk(project) && nameOk(repo) ? { org, project, repo } : null
}
export function parsePrUrl(s) {
  const m = /^https?:\/\/(?:[^@/\s]+@)?(?:dev\.azure\.com\/([^/\s]+)|([^./\s]+)\.visualstudio\.com(?:\/DefaultCollection)?)\/([^/\s]+)\/_git\/([^/\s]+)\/pullrequest\/(\d{1,9})(?:[/?#]\S*)?$/i.exec(String(s ?? '').trim())
  return m ? { org: dec(m[1] ?? m[2]), project: dec(m[3]), repo: dec(m[4]), pr: Number(m[5]) } : null
}
export function checkTarget(allowed, want = {}, needRepo = true) {
  if (!allowed) return { ok: false, why: 'no Azure DevOps project to read: run it from your thread (lean_run) or a worktree whose origin is on dev.azure.com' }
  const keys = needRepo ? ['org', 'project', 'repo'] : ['org', 'project']
  const bad = keys.find(k => want[k] !== undefined && (typeof want[k] !== 'string' || lc(want[k]) !== lc(allowed[k])))
  if (bad) return { ok: false, why: `${bad} ${oneLine(want[bad], 60)} is not your project's (${keys.map(k => allowed[k]).join('/')}): these helpers read only the thread's own project` }
  return { ok: true, target: { org: allowed.org, project: allowed.project, repo: allowed.repo } }
}
const api = t => `https://dev.azure.com/${enc(t.org)}/${enc(t.project)}/_apis`
const prApi = (t, pr) => `${api(t)}/git/repositories/${enc(t.repo)}/pullRequests/${pr}`
const V = 'api-version=7.1'
const buildsUrl = (t, branch) => `${api(t)}/build/builds?branchName=${enc(branch)}&queryOrder=queueTimeDescending&$top=30&${V}`

// one thread -> {id, status, file, line, side, system, deleted, comments}
export function parseThreads(json) {
  return list(json).map(t => {
    const th = obj(t)
    const ctx = obj(th.threadContext)
    const right = obj(ctx.rightFileStart).line
    const line = typeof right === 'number' ? right : obj(ctx.leftFileStart).line
    const comments = arr(th.comments).map(c => {
      const cm = obj(c)
      return { id: cm.id, parent: cm.parentCommentId > 0 ? cm.parentCommentId : 0, author: str(obj(cm.author).displayName) || str(obj(cm.author).uniqueName) || 'unknown', date: str(cm.publishedDate).slice(0, 10), text: str(cm.content).trim(), system: !!str(cm.commentType) && cm.commentType !== 'text', deleted: cm.isDeleted === true }
    })
    const system = 'CodeReviewThreadType' in obj(th.properties) || (comments.length > 0 && comments.every(c => c.system))
    return { id: th.id, status: str(th.status) || (system ? 'system' : 'none'), file: str(ctx.filePath), line: typeof line === 'number' ? line : null, side: typeof right === 'number' ? 'right' : typeof line === 'number' ? 'left' : '', system, deleted: th.isDeleted === true, comments }
  })
}
// o: {all: system and deleted too, status: [names], thread: id}
export function threadsText(json, o = {}, label = '') {
  const want = (o.status ?? []).map(lc)
  const hid = { sys: 0, del: 0, com: 0 }
  const shown = parseThreads(json).filter(t => (o.thread === undefined || String(t.id) === String(o.thread)) && (!want.length || want.includes(lc(t.status))) && (o.all || (t.deleted ? !++hid.del : t.system ? !++hid.sys : true)))
  const counts = {}
  const blocks = shown.map(t => {
    counts[t.status] = (counts[t.status] ?? 0) + 1
    const cs = t.comments.filter(c => o.all || (!c.deleted && !c.system))
    hid.com += t.comments.length - cs.length
    const where = t.file ? `${t.file}${t.line !== null ? `:${t.line}` : ''}${t.side === 'left' ? ' (old side)' : ''}` : 'general'
    const rows = cs.map(c => `  ${[c.id, c.author, c.date, c.parent ? `reply to ${c.parent}` : '', c.system ? 'system' : '', c.deleted ? 'deleted' : ''].filter(x => x !== '' && x !== undefined).join(' · ')}: ${(c.deleted && !c.text ? '(deleted)' : c.text || '(empty)').replace(/\r/g, '').split('\n').join('\n    ')}`)
    return [`#${t.id} ${t.status}${t.deleted ? ' (deleted thread)' : ''} · ${where} · ${n_(cs.length, 'comment')}`, ...rows].join('\n')
  })
  const sum = Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')
  const h = [hid.sys ? `${hid.sys} system` : '', hid.del ? `${hid.del} deleted` : '', hid.com ? n_(hid.com, 'system or deleted comment') : ''].filter(Boolean)
  const s = [`${label}${n_(shown.length, 'thread')}${sum ? ` (${sum})` : ''}${h.length ? `; hidden: ${h.join(', ')} (--all shows them)` : ''}`, ...blocks].join('\n')
  return s.length > OUT_MAX ? `${s.slice(0, OUT_MAX)}\n…(cut at ${OUT_MAX} characters: narrow it with --status active or --thread <id>)` : s
}

export function buildState(b, id) {
  const o = obj(b)
  const status = str(o.status) || 'unknown'
  const result = str(o.result)
  const done = status === 'completed'
  const url = [obj(obj(o._links).web).href, o.url].find(u => typeof u === 'string' && /^https?:\/\//.test(u)) ?? ''
  return { id: String(o.id ?? id ?? '?'), name: [str(obj(o.definition).name), str(o.buildNumber)].filter(Boolean).join(' #'), status, result, url, done, failed: done && (!result || /^(failed|canceled|cancelled|partiallysucceeded)$/i.test(result)), errors: 0, note: '' }
}
const line = b => `  ${[b.id, b.name, b.errors ? `could not read it (${b.note})` : `${b.status}${b.result ? ` / ${b.result}` : ''}`, b.url].filter(Boolean).join(' · ')}`
const part = (name, bs) => (bs.length ? [`${name}:`, ...bs.map(line)] : [])
const pending = (ms, what) => `still pending after ${Math.round(ms / 60_000)} min (this call's limit): ${what}; call again to keep waiting`
// step() reads once -> {done, ...}; a growing pause between reads, never past the deadline
async function loop(io, maxMs, step) {
  const start = await io.now()
  for (let pause = POLL_FIRST_MS; ; pause = Math.min(POLL_MAX_MS, pause * 1.5)) {
    const s = await step()
    const now = await io.now()
    if (s.done || now + pause > start + maxMs) return { ...s, waited: now - start }
    await io.sleep(pause)
  }
}
// the latest build per pipeline (of one commit); the list is newest first
const latest = (json, commit = '') => [...new Map(list(json).filter(b => !commit || lc(obj(b).sourceVersion) === lc(commit)).reverse().map(b => [String(obj(obj(b).definition).id ?? obj(b).id), buildState(b)])).values()].reverse()

// -> {code: 0 all good | 1 one failed | 3 still pending, text}
export async function waitBuilds(io, t, ids, maxMs) {
  const runs = new Map(ids.map(id => [id, { ...buildState({}, id), status: 'not read yet' }]))
  const r = await loop(io, maxMs, async () => {
    for (const [id, cur] of runs) {
      if (cur.done) continue
      try {
        const b = await io.get(`${api(t)}/build/builds/${id}?${V}`)
        if (!obj(b).id && !obj(b).status) throw new Error('no build in the answer')
        runs.set(id, buildState(b, id))
      } catch (e) {
        fatal(e)
        const errors = cur.errors + 1
        runs.set(id, { ...cur, errors, note: errText(e), done: errors >= 3, failed: errors >= 3 })
      }
    }
    return { done: [...runs.values()].every(b => b.done) }
  })
  const bs = [...runs.values()]
  const bad = bs.filter(b => b.failed).length
  if (!r.done) return { code: 3, text: [pending(r.waited, `${bs.filter(b => !b.done).length} of ${bs.length} not finished`), ...part('done', bs.filter(b => b.done)), ...part('pending', bs.filter(b => !b.done))].join('\n') }
  return { code: bad ? 1 : 0, text: [`all ${bs.length} finished${r.waited >= 60_000 ? ` after ${Math.round(r.waited / 60_000)} min` : ''}: ${bs.length - bad} succeeded, ${bad} failed or could not be read`, ...bs.map(line)].join('\n') }
}

// until the PR completes: its validation builds, then the merge commit's builds. code 0 | 1 (abandoned, conflict, policy, build) | 3
export async function waitPr(io, t, pr, maxMs) {
  let mergedAt = 0
  const last = { state: 'not read yet', builds: [], errors: 0, fails: 0, note: '' }
  // a branch's builds; null: the read failed (never "none")
  const read = async (branch, commit) => {
    try {
      const bs = latest(await io.get(buildsUrl(t, branch)), commit)
      last.fails = 0
      return (last.builds = bs)
    } catch (e) {
      fatal(e)
      last.note = errText(e)
      return ++last.fails, null
    }
  }
  const end = (code, head, builds = []) => ({ done: true, code, head, builds })
  const names = bs => bs.map(b => b.name || b.id).join(', ')
  const r = await loop(io, maxMs, async () => {
    let p
    try {
      p = obj(await io.get(`${prApi(t, pr)}?${V}`))
      if (!p.status) throw new Error('no pull request in the answer')
      last.errors = 0
    } catch (e) {
      fatal(e)
      last.note = errText(e)
      return ++last.errors >= 3 ? end(1, `PR ${pr} could not be read (${last.note})`) : {}
    }
    const ms = str(p.mergeStatus)
    if (p.status === 'abandoned') return end(1, `PR ${pr} was abandoned`)
    if (p.status === 'active') {
      const bs = (await read(`refs/pull/${pr}/merge`)) ?? last.builds
      last.state = `active, merge ${ms || 'not checked'}, auto-complete ${p.autoCompleteSetBy ? 'on' : 'off'}${p.isDraft ? ', draft' : ''}`
      if (ms === 'conflicts') return end(1, `PR ${pr} has a merge conflict: it cannot complete until the conflict is resolved`, bs)
      if (ms === 'rejectedByPolicy' || ms === 'failure') return end(1, `PR ${pr} cannot merge (merge status ${ms})`, bs)
      const bad = bs.filter(b => b.failed)
      return bad.length ? end(1, `PR ${pr} is blocked: validation build ${names(bad)} failed`, bs) : {}
    }
    if (p.status !== 'completed') return (last.state = str(p.status)), {}
    const commit = str(obj(p.lastMergeCommit).commitId)
    const target = str(p.targetRefName)
    mergedAt ||= await io.now()
    const bs = commit && target ? await read(target, commit) : []
    const merged = `PR ${pr} completed (merged into ${target.replace(/^refs\/heads\//, '') || '?'}${commit ? ` as ${commit.slice(0, 8)}` : ''})`
    last.state = `completed${commit ? `, merge commit ${commit.slice(0, 8)}` : ''}`
    if (!bs) return last.fails >= 3 ? end(1, `${merged}; its builds could not be read (${last.note})`) : {}
    if (!bs.length) return !commit || (await io.now()) - mergedAt >= AFTER_MERGE_MS ? end(0, `${merged}; no build of the merge commit was found`) : {}
    if (!bs.every(b => b.done)) return {}
    const bad = bs.filter(b => b.failed)
    return end(bad.length ? 1 : 0, `${merged}; ${bad.length ? `build ${names(bad)} of the merge commit failed` : `${n_(bs.length, 'build')} of the merge commit succeeded`}`, bs)
  })
  if (r.done) return { code: r.code, text: [r.head, ...part('builds', r.builds)].join('\n') }
  return { code: 3, text: [pending(r.waited, `PR ${pr} is ${last.state}${last.note ? ` (last read: ${last.note})` : ''}`), ...part('builds done', last.builds.filter(b => b.done)), ...part('builds pending', last.builds.filter(b => !b.done))].join('\n') }
}

// the command line (scripts/ado.mjs: the real io)
export const USAGE = 'usage: ado.mjs threads --pr <n|link> [--all] [--status s,s] [--thread id] | builds --ids id,id | pr --pr <n|link> [--minutes n] [--org|--project|--repo x]'
const FLAGS = { '--pr': 'pr', '--ids': 'ids', '--id': 'ids', '--minutes': 'minutes', '--status': 'status', '--thread': 'thread', '--org': 'org', '--project': 'project', '--repo': 'repo' }
export function parseArgs([cmd, ...rest]) {
  const o = { cmd, all: false, status: '' }
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (a === '--all') o.all = true
    else if (!FLAGS[a]) throw new Error(`unknown argument ${oneLine(a, 40)}`)
    else if (!rest[i + 1]) throw new Error(`${a} needs a value`)
    else o[FLAGS[a]] = rest[++i]
  }
  return { ...o, status: o.status.split(',').map(s => s.trim()).filter(Boolean) }
}
const whole = v => (/^\d{1,12}$/.test(String(v ?? '').trim()) ? Number(String(v).trim()) : null)
// --minutes (0 = look once), else ado.waitMinutes; capped by ado.waitMaxMinutes and the hard cap
export function waitMs(asked, cfg = {}) {
  const num = (v, d) => (typeof v === 'number' && v >= 0 && v < Infinity ? v : d)
  const want = asked === undefined ? num(cfg.waitMinutes, WAIT_DEFAULT_MIN) : Number(asked)
  if (!(want >= 0 && want < Infinity)) throw new Error('--minutes is a number of minutes (0 = look once)')
  return Math.round(Math.min(want, WAIT_HARD_MAX_MIN, Math.max(1, num(cfg.waitMaxMinutes, WAIT_HARD_MAX_MIN))) * 60_000)
}
// code 2: refused or a usage error, nothing read
export async function run(io, argv, ctx) {
  let o, ms
  const no = text => ({ code: 2, text })
  try {
    o = parseArgs(argv)
    if (!['threads', 'builds', 'pr'].includes(o.cmd)) throw new Error(o.cmd ? `unknown command ${oneLine(o.cmd, 30)}` : 'no command')
  } catch (e) {
    return no(`${e.message}\n${USAGE}`)
  }
  const link = o.cmd === 'builds' ? null : parsePrUrl(o.pr)
  const pr = link ? link.pr : whole(o.pr)
  if (o.cmd !== 'builds' && !pr) return no(`--pr is the PR number or its link\n${USAGE}`)
  // flags and link checked each on its own
  const chk = [link ?? {}, o].map(w => checkTarget(ctx.allowed, { org: w.org, project: w.project, repo: w.repo }, o.cmd !== 'builds')).find(c => !c.ok) ?? checkTarget(ctx.allowed)
  if (!chk.ok) return no(chk.why)
  const t = chk.target
  try {
    ms = waitMs(o.minutes, ctx.cfg)
  } catch (e) {
    return no(e.message)
  }
  const ids = [...new Set(String(o.ids ?? '').split(/[,\s]+/).filter(Boolean).map(whole))]
  if (o.cmd === 'builds' && (!ids.length || ids.length > IDS_MAX || ids.includes(null))) return no(`--ids is a comma list of 1 to ${IDS_MAX} build (run) ids\n${USAGE}`)
  try {
    if (o.cmd === 'threads') return { code: 0, text: threadsText(await io.get(`${prApi(t, pr)}/threads?${V}`), o, `PR ${pr} (${t.org}/${t.project}/${t.repo}): `) }
    return await (o.cmd === 'pr' ? waitPr(io, t, pr, ms) : waitBuilds(io, t, ids, ms))
  } catch (e) {
    return no(`could not read from Azure DevOps: ${errText(e)}`)
  }
}
