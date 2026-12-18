// Adopted scripts in the learned rules (scripts.ts adopts, this keeps the rules in step). The source of truth is the script store:
// between the markers <!-- lean-agent:scripts --> ... <!-- /lean-agent:scripts --> of a project's rule files the mod writes ONE line
// per adopted script, regenerated from the store at every sync, so adopt, retire, update, rollback and "needs update" never need a
// hand edit and a learn / trim rewrite of the rule loses nothing. A script goes to the rule of the area its declared inputs/outputs
// paths fall in (learn.json globs), else to `_project`; a global script goes to `_project`. The caps of the rules hold: what does not
// fit an area rule (lines, characters and line width: rules.ts ruleProblems) goes to `_project`, what does not fit there becomes one
// "N more scripts" pointer. `_project` also carries, once,
// the line that says to prefer scripts over model work.
// 1.0.59: the lines are RANKED before the caps cut: pinned (config scripts.pinned) first, then the most used, the most recently used, the
// name; the reserve above _project's soft cap is config scripts.ruleChars; what is dropped is recorded with the cap and a retire suggestion.
import { atomicWrite, homeDir, leanDir, readJson, readJsonl } from './state'
import type { Host } from './state'
import { cfgRaw } from './budgetcfg'
import { HARD_FACTOR, MAX_LINE_WIDTH, MAX_PROJECT_CHARS, capsOf, droppedFile, droppedText, matches, pathsIn, projectDir, readDropInfo, ruleMetrics, ruleProblems, slugOk, syncAll, syncRules, withRulesLock } from './rules'
export const RESERVE_LINES = 3 // what the scripts block may add above a soft cap (or above what the rule already has), under the hard cap
export const RESERVE_CHARS = 500 // the default of config scripts.ruleChars
export const IDLE_DAYS = 30 // a script unused this long is named as a retire candidate when lines are dropped
import type { DropInfo, Learn, SyncAll } from './rules'
import { expandRun, hashText } from './recipe'
import type { Meta } from './recipe'

export const MARK_OPEN = '<!-- lean-agent:scripts -->'
export const MARK_CLOSE = '<!-- /lean-agent:scripts -->'
export const PREFACE = '- Prefer scripts over model work for counting, summing, listing, transforming; known scripts are listed in the area rules; propose new ones with lean_script propose.'
const BLOCK = /\n*<!-- lean-agent:scripts -->[\s\S]*?<!-- \/lean-agent:scripts -->\n*/
const withBlock = (base: string, lines: string[]) => `${base.replace(/\n*$/, '\n')}${MARK_OPEN}\n${lines.join('\n')}\n${MARK_CLOSE}\n`

// the reserve (config scripts.ruleChars, 0 to 2x the soft cap; the lines follow it: one per 160 characters, at least RESERVE_LINES) and the pins
export async function scriptCap(h: Host): Promise<{ chars: number; lines: number; pinned: string[] }> {
  const v = await cfgRaw(h, 'scripts.ruleChars').catch(() => undefined)
  const n = typeof v === 'string' && v.trim() ? Number(v) : v
  const chars = typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= MAX_PROJECT_CHARS * (HARD_FACTOR - 1) ? n : RESERVE_CHARS
  const p = await cfgRaw(h, 'scripts.pinned').catch(() => undefined)
  const pinned = (Array.isArray(p) ? p : typeof p === 'string' ? p.split(',') : []).map(x => String(x).trim()).filter(slugOk)
  return { chars, lines: Math.max(RESERVE_LINES, Math.floor(chars / 160)), pinned }
}
// uses per adopted script from the global uses log (scripts.ts appends it): the count and the newest run
export async function useStats(h: Host): Promise<Record<string, { n: number; last: number }>> {
  const out: Record<string, { n: number; last: number }> = {}
  for (const r of await readJsonl<{ name?: unknown; ts?: unknown }>(h, `${leanDir(await homeDir(h))}/scripts/uses.jsonl`).catch(() => [])) {
    if (typeof r?.name !== 'string') continue
    const o = (out[r.name] ??= { n: 0, last: 0 })
    o.n++
    if (typeof r.ts === 'number' && r.ts > o.last) o.last = r.ts
  }
  return out
}
// the order the caps keep lines in: pinned (in the order given), then most used, most recently used, name
export function rankNames(names: string[], stats: Record<string, { n: number; last: number }>, pinned: string[]): string[] {
  const pin = (x: string) => (pinned.includes(x) ? pinned.indexOf(x) : Infinity)
  const st = (x: string) => stats[x] ?? { n: 0, last: 0 }
  return [...names].sort((a, b) => pin(a) - pin(b) || st(b).n - st(a).n || st(b).last - st(a).last || a.localeCompare(b))
}

type Row = { meta: Meta; dir: string }
async function adopted(h: Host, base: string): Promise<Row[]> {
  const out: Row[] = []
  for (const d of (await h.fs.list(base).catch(() => [])).filter(f => f.kind === 'dir' && f.name !== 'candidates' && f.name !== 'retired')) {
    const meta = await readJson<Meta | null>(h, `${base}/${d.name}/meta.json`, null)
    if (meta && meta.status === 'adopted' && meta.name === d.name) out.push({ meta, dir: `${base}/${d.name}` })
  }
  return out
}

// the rule line for one adopted script; the suffix says when it should not be trusted blindly
async function lineOf(h: Host, r: Row): Promise<string> {
  const code = await h.fs.read(`${r.dir}/${r.meta.file}`).catch(() => null)
  const edited = typeof code !== 'string' || hashText(code) !== r.meta.sha256
  const suffix = edited ? ' (edited, unaudited)' : r.meta.state === 'needs-update' ? ' (needs update)' : ''
  const purpose = r.meta.purpose.replace(/[<>`]/g, '').replace(/\s+/g, ' ').slice(0, 140) // no angle bracket or backtick at all: nothing can open or close a comment or a code span
  const run = expandRun(r.meta, r.dir)
  const build = (p: string, tail: string) => `- ${p}: run \`${run}\`${tail}${suffix}`
  // the line must fit the width cap (a line over it makes the whole rule skipped or the line dropped): the purpose is cut to fit, then
  // the explanation after the run line goes; only a run line that is itself too long leaves the line over (and the caller says so)
  const TAIL = ' (script, do not compute this by reading files)'
  const SHORT = ' (script)' // the fixed short tail: the purpose is cut first, the marker that says "script" stays
  for (const tail of [TAIL, SHORT]) {
    const room = MAX_LINE_WIDTH - build('', tail).length
    if (build(purpose, tail).length <= MAX_LINE_WIDTH) return build(purpose, tail)
    if (room >= 24) return build(cut(purpose, room), tail)
  }
  return build(cut(purpose, 12), SHORT)
}
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

// (under the project's rules lock: a learn thread's `record` rewrites the same files)
export async function rebuildScriptRules(h: Host, project: string): Promise<string[]> {
  if (!slugOk(project)) return []
  return withRulesLock(h, project, () => rebuildLocked(h, project))
}
async function rebuildLocked(h: Host, project: string): Promise<string[]> {
  const home = await homeDir(h)
  const pdir = projectDir(home, project)
  const own = await adopted(h, `${pdir}/scripts`)
  const global = await adopted(h, `${leanDir(home)}/scripts`)
  const files = (await h.fs.list(`${pdir}/rules`).catch(() => [])).filter(f => f.kind === 'file' && f.name.endsWith('.md')).map(f => f.name)
  if (!own.length && !global.length && !files.length) {
    if (await h.fs.exists(droppedFile(home, project)).catch(() => false)) await atomicWrite(h, droppedFile(home, project), '[]') // (a stale record must not outlive its scripts)
    return []
  }
  const learn = await readJson<Learn>(h, `${pdir}/learn.json`, { sha: '', areas: {} })
  const cap = await scriptCap(h)
  const stats = await useStats(h)
  const order = rankNames([...own, ...global].map(r => r.meta.name), stats, cap.pinned)
  const byRank = (a: Row, b: Row) => order.indexOf(a.meta.name) - order.indexOf(b.meta.name)
  own.sort(byRank)
  global.sort(byRank)
  const lines = new Map<string, string[]>()
  const nameOf = new Map<string, string>() // rule line -> script name (what a dropped line is called)
  const put = async (file: string, r: Row) => {
    const line = await lineOf(h, r)
    nameOf.set(line, r.meta.name)
    lines.set(file, [...(lines.get(file) ?? []), line])
  }
  for (const r of own) {
    const paths = pathsIn([...r.meta.inputs, ...r.meta.outputs].join(' '))
    const area = Object.entries(learn.areas ?? {}).find(([n, a]) => files.includes(`${n}.md`) && paths.some(p => matches(a.globs ?? [], p)))?.[0]
    await put(area ? `${area}.md` : '_project.md', r)
  }
  for (const r of global) await put('_project.md', r)
  const written: string[] = []
  const save = async (file: string, have: string | null, next: string) => {
    if (have === next) return
    await atomicWrite(h, `${pdir}/rules/${file}`, next)
    written.push(file)
  }
  // Every cap of the rule holds (lines, characters, line width: rules.ts ruleProblems), because sync skips a rule over any of them
  // and the learned rule would stop loading: a script line that does not fit goes to _project, and there to one pointer line.
  // A script line is never dropped for a rule that is ALREADY at or over a soft cap (a learned _project of 8 lines / 626 characters has no
  // room under 600): the block may take cap.lines lines and cap.chars (config scripts.ruleChars) characters above the soft cap (or above what the rule already
  // has), as long as the rule stays under the hard cap (HARD_FACTOR x, which sync still copies, with a warning) and every script line stays
  // within the width cap. The width is never stretched: a line is shortened (lineOf) instead.
  const fits = (file: string, base: string, ls: string[], reserve = false) => {
    const text = withBlock(base, ls)
    if (ruleProblems(file, text).length === 0) return true
    if (!reserve || file !== '_project.md') return false // the reserve is only for _project and only when no script line fits under the soft cap (below); an area rule is path-scoped: what does not fit goes to _project
    const m = ruleMetrics(text)
    const b = ruleMetrics(base)
    const soft = capsOf(file)
    return ls.every(l => l.length <= MAX_LINE_WIDTH) && ruleProblems(file, text, HARD_FACTOR).length === 0 && m.lines <= Math.max(soft.lines, b.lines) + cap.lines && m.chars <= Math.max(soft.chars, b.chars) + cap.chars
  }
  const overflow: string[] = []
  const dropped: string[] = []
  for (const f of files.filter(n => n !== '_project.md')) {
    const text = String(await h.fs.read(`${pdir}/rules/${f}`).catch(() => ''))
    const base = BLOCK.test(text) ? text.replace(BLOCK, '\n') : text
    const keep: string[] = []
    for (const l of lines.get(f) ?? []) (fits(f, base, [...keep, l]) ? keep : overflow).push(l)
    await save(f, text, keep.length ? withBlock(base, keep) : base)
  }
  const ptext = files.includes('_project.md') ? String(await h.fs.read(`${pdir}/rules/_project.md`).catch(() => '')) : null
  const pbase = ptext === null ? '# project\n' : BLOCK.test(ptext) ? ptext.replace(BLOCK, '\n') : ptext
  const rankOf = (l: string) => order.indexOf(nameOf.get(l) ?? '')
  const scripts = [...(lines.get('_project.md') ?? []), ...overflow].sort((a, b) => rankOf(a) - rankOf(b)) // (an area's overflow keeps its rank)
  const pointer = (n: number) => `- ${n} more scripts: see the lean-agent-script-* skills`
  const fill = (pre: string[], reserve: boolean) => {
    const kept: string[] = []
    for (const s of scripts) {
      if (!fits('_project.md', pbase, [...pre, ...kept, s], reserve)) break
      kept.push(s)
    }
    while (kept.length < scripts.length && kept.length && !fits('_project.md', pbase, [...pre, ...kept, pointer(scripts.length - kept.length)], reserve)) kept.pop()
    return kept
  }
  let pre = fits('_project.md', pbase, [PREFACE]) ? [PREFACE] : []
  let res = false
  let kept = pre.length ? fill(pre, false) : []
  // no script line fits under the soft cap: the reserve (above) makes room. The prefer-scripts line stays when it fits too; if not, a
  // script line comes before it (a generic line never takes a script's room)
  // (also when some lines fit and others do not: the remainder is retried with the reserve, so it holds them)
  if (scripts.length && kept.length < scripts.length) {
    const prefOk = fits('_project.md', pbase, [PREFACE], true)
    let more = prefOk ? fill([PREFACE], true) : []
    if (!more.length) more = fill([], true)
    const morePre = more.length ? (fits('_project.md', pbase, [PREFACE, ...more], true) ? [PREFACE] : []) : prefOk ? [PREFACE] : []
    if (more.length > kept.length || !kept.length) {
      kept = more
      pre = morePre
      res = true
    }
  }
  let final = ptext ?? pbase
  if (pre.length || kept.length) {
    const rest = scripts.length - kept.length
    const shown = [...pre, ...kept, ...(rest && fits('_project.md', pbase, [...pre, ...kept, pointer(rest)], res) ? [pointer(rest)] : [])]
    final = withBlock(pbase, shown)
    await save('_project.md', ptext, final)
    dropped.push(...scripts.slice(kept.length).map(l => nameOf.get(l) ?? '?')) // (the pointer, when it fits, only counts them: the lines are gone)
  } else {
    if (ptext !== null && BLOCK.test(ptext)) await save('_project.md', ptext, (final = pbase)) // not even the one line fits: the old block (a retired script's line) must not stay
    dropped.push(...scripts.map(l => nameOf.get(l) ?? '?'))
  }
  // never silent: what the caps dropped is kept for the answer of the sync, lean_rules check and lean_doctor (rules.ts readDropped)
  const dropFile = droppedFile(home, project)
  const names = [...new Set(dropped)]
  if (names.length) {
    // the cap as the user can change it: the size now, the maximum the reserve allows (never past the hard cap), and the least used
    // scripts as retire candidates (0 uses, or idle IDLE_DAYS; pinned ones never; a suggestion only: nothing is retired here)
    const m = ruleMetrics(final)
    const b = ruleMetrics(pbase)
    const soft = capsOf('_project.md')
    const now = await h.clock.now()
    // (only dropped scripts, and none adopted less than IDLE_DAYS ago)
    const since = new Map([...own, ...global].map(r => [r.meta.name, r.meta.adopted ?? r.meta.created]))
    const retire = order.filter(x => !cap.pinned.includes(x) && names.includes(x) && now - since.get(x)! >= IDLE_DAYS * 86_400_000).reverse().map(x => ({ name: x, uses: stats[x]?.n ?? 0, idleDays: stats[x]?.last ? Math.floor((now - stats[x]!.last) / 86_400_000) : null }))
      .filter(r => !r.uses || (r.idleDays ?? 0) >= IDLE_DAYS).slice(0, 6)
    const info: DropInfo = { chars: m.chars, max: Math.min(Math.max(soft.chars, b.chars) + cap.chars, soft.chars * HARD_FACTOR), lines: m.lines, maxLines: Math.min(Math.max(soft.lines, b.lines) + cap.lines, soft.lines * HARD_FACTOR), reserve: cap.chars, retire }
    await atomicWrite(h, dropFile, JSON.stringify({ names, ...info }))
  }
  else if (await h.fs.exists(dropFile).catch(() => false)) await atomicWrite(h, dropFile, '[]')
  return written
}

// lean_rules sync for a project: the script lines first, then the copy into the checkout (`all`: every checkout of the project, one
// summary line each: rules.ts syncAll)
export async function syncWithScripts(h: Host, project: string, repo: string, all = false): Promise<SyncAll> {
  await rebuildScriptRules(h, project).catch(() => [])
  const r = await syncAll(h, project, repo, all)
  const d = await readDropInfo(h, project).catch(() => ({ names: [] as string[], info: null }))
  if (!d.names.length) return r
  return { ...r, lines: [...r.lines, droppedText(d.names, d.info)], dropped: d.names }
}

// after a script changed (adopted, retired, updated, rolled back, flagged): the rule lines of its project (a global script: of every
// registered project) are rebuilt and copied into the registered checkout
export async function refreshScriptRules(h: Host, project: string): Promise<void> {
  const home = await homeDir(h)
  const projs = await readJson<Record<string, { path?: string }>>(h, `${leanDir(home)}/projects.json`, {})
  for (const n of project === 'global' ? Object.keys(projs ?? {}) : [project]) {
    if (!slugOk(n)) continue
    await rebuildScriptRules(h, n).catch(() => [])
    const repo = projs?.[n]?.path
    if (typeof repo === 'string' && repo.startsWith('/')) await syncRules(h, n, repo).catch(() => undefined)
  }
}
