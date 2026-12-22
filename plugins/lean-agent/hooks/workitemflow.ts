// The two flows around a work item that a thread must not get wrong (1.0.31):
//   createCheck      an `ado-workitem-create` request: (a) the requesting thread already has a work item -> REFUSED (link it instead); (b) else the task's other threads' references
import { homeDir, leanDir, readJson, threadsDir, writeJson } from './state'
import type { Host } from './state'
import { setNotice } from './notices'
import { addActionRequest, readerOf } from './deskactions'
import { isRelaxed, moveAllowed, onlyOwn } from './owntask'
import { isCreatedBy } from './wilimits'
import { overlap, words } from './memory'
import { recentPrompts } from './humanprompts'
import { knownItems, ownersOf, prNumber } from './workitems'
import { azItemReader, azStatesReader } from './prtextgate'
import type { ItemReader, StatesReader } from './prtextgate'
import { isBroadType, pickState } from './prmention'
import type { RefHolder } from './workitems'
import { rulesThread } from './rulesbranch'
import { defaultsFor, doneState, wiCfg } from './widefaults'

const enc = encodeURIComponent
// the own-PR default (ownpr.ts registers itself here: deskactions.ts imports this file, so this file cannot import ownpr.ts -> deskwrites.ts before deskactions.ts has run)
type OwnRunner = (h: Host, id: string) => Promise<{ sent: boolean; line: string; final?: boolean } | null>
let runOwn: OwnRunner | null = null
// the approve-all window (approveallrun.ts registers itself): asked before the own-PR default, and for the after-merge update
let runWindow: OwnRunner | null = null
export const setWindowRunner = (f: OwnRunner | null): void => {
  runWindow = f
}
export const setOwnRunner = (f: OwnRunner | null): void => {
  runOwn = f
}
const runBoth = async (h: Host, id: string) => {
  const w = runWindow ? await runWindow(h, id).catch(() => null) : null
  return w?.sent || w?.final ? w : ((runOwn ? await runOwn(h, id).catch(() => null) : null) ?? w)
}
const NEW_WI = /\b(new|another|second|fresh)\s+(work\s?item|bug|task|ticket|user story)\b/i
export const REVIEW_STATE = 'Reviewing'

export async function wiConfig(h: Host): Promise<{ afterPr: 'ask' | 'off'; reviewState: string; onlyOwn: boolean }> {
  const home = await homeDir(h)
  const cfg = await readJson<any>(h, `${leanDir(home)}/config.json`, null).catch(() => null)
  const w = cfg && typeof cfg === 'object' && cfg.workitems && typeof cfg.workitems === 'object' ? cfg.workitems : {}
  const pick = (k: string) => w[k] ?? cfg?.[`workitems.${k}`]
  const st = pick('reviewState')
  return { afterPr: pick('afterPr') === 'off' ? 'off' : 'ask', reviewState: typeof st === 'string' && st.trim() && st.length <= 40 ? st.trim() : REVIEW_STATE, onlyOwn: await onlyOwn(h, home) }
}

// config workitems.lookup false: a create request does not read the user's active work items from the forge
const lookupOff = async (h: Host): Promise<boolean> => {
  const cfg = await readJson<any>(h, `${leanDir(await homeDir(h))}/config.json`, null).catch(() => null)
  return (cfg?.workitems && typeof cfg.workitems === 'object' ? cfg.workitems.lookup : undefined) === false || cfg?.['workitems.lookup'] === false
}

const rowOf = async (h: Host, home: string, id: string): Promise<(RefHolder & Record<string, unknown>) | null> => readJson<(RefHolder & Record<string, unknown>) | null>(h, `${threadsDir(home)}/${id}/thread.json`, null).catch(() => null)

export async function createCheck(h: Host, thread: string, p: Record<string, unknown>): Promise<{ refuse?: string; note?: string }> {
  const home = await homeDir(h)
  const t = await rowOf(h, home, thread)
  const title = typeof p.title === 'string' ? p.title : ''
  const typed = (await recentPrompts(h).catch(() => [])).some(x => NEW_WI.test(x.text))
  // (1.0.56: a work item the thread created itself became its work item, adoptCreated: that never makes a further create of its own a duplicate of a stored one)
  const own = t?.workItem?.id ? await isCreatedBy(h, thread, t.workItem.org ?? String(p.org ?? ''), t.workItem.project ?? String(p.project ?? ''), t.workItem.id) : false
  if (t?.workItem?.id && !own) {
    if (typed) return { note: `${thread} has WI ${t.workItem.id}; the user asked for a new work item` }
    return { refuse: `this task already has WI ${t.workItem.id}: link it with ado-pr-workitem-link instead (only the user's own words, like "create a new work item", lift this)` }
  }
  // (b) the store: threads that hold the same PR, or whose title says the same
  const cands = new Map<number, string>()
  const n = t ? prNumber(t) : undefined
  if (n) for (const o of await ownersOf(h, home, 'pr', n)) {
    const r = o.id !== thread ? await rowOf(h, home, o.id) : null
    if (r?.workItem?.id) cands.set(r.workItem.id, `${o.id} has the same PR ${n}`)
  }
  const mine = words(title)
  if (mine.size >= 2) for (const k of await knownItems(h, home)) if (k.thread !== thread && overlap(mine, words(k.title)) >= 0.5) cands.set(k.wi, `${k.thread} "${k.title.slice(0, 40)}"`)
  if (cands.size) return { note: `a work item may be known for this task: ${[...cands].slice(0, 3).map(([wi, why]) => `WI ${wi} (${why})`).join(', ')}: link it instead of creating one` }
  // (c) the user's own active assigned work items, read-only (Azure DevOps WIQL); GitHub: skipped
  const org = typeof p.org === 'string' ? p.org : ''
  const project = typeof p.project === 'string' ? p.project : ''
  if (!org || !project || isRelaxed() || (await lookupOff(h))) return {}
  const rd = readerOf(h)
  const base = `https://dev.azure.com/${enc(org)}/${enc(project)}/_apis/wit`
  const q = (await rd.az('POST', `${base}/wiql?$top=50&api-version=7.1`, { query: "SELECT [System.Id] FROM WorkItems WHERE [System.AssignedTo] = @Me AND [System.TeamProject] = @project AND [System.State] NOT IN ('Closed', 'Done', 'Removed') ORDER BY [System.ChangedDate] DESC" }).catch(() => null)) as { workItems?: { id?: unknown }[] } | null
  const ids = (q?.workItems ?? []).map(x => Number(x?.id)).filter(x => Number.isInteger(x) && x > 0).slice(0, 50)
  if (!q) return { note: 'no work item known for this task (your active work items could not be read)' }
  if (!ids.length) return { note: 'no work item known for this task; you have no active work item assigned in this project' }
  const g = (await rd.az('GET', `${base}/workitems?ids=${ids.join(',')}&fields=System.Title,System.State&api-version=7.1`).catch(() => null)) as { value?: { id?: number; fields?: Record<string, unknown> }[] } | null
  const want = words(`${title} ${typeof p.description === 'string' ? p.description.slice(0, 300) : ''}`)
  const best = (g?.value ?? [])
    .map(x => ({ id: x.id, title: String(x.fields?.['System.Title'] ?? ''), state: String(x.fields?.['System.State'] ?? ''), s: overlap(want, words(String(x.fields?.['System.Title'] ?? ''))) }))
    .filter(x => x.id && x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, 3)
  return { note: best.length ? `no work item known for this task; closest: ${best.map(b => `${b.id} '${b.title.slice(0, 50)}' (assigned to you, ${b.state})`).join(', ')}` : `no work item known for this task; none of your ${ids.length} active items looks like it` }
}

export type PrRefFull = { org: string; project: string; repo: string; number: number }
// -> the one line that was written (notice), or null when nothing applies
export async function afterPrOpened(h: Host, thread: string, pr: PrRefFull, rd: { item?: ItemReader; states?: StatesReader } = {}): Promise<string | null> {
  const cfg = await wiConfig(h)
  if (cfg.afterPr === 'off') return null
  const home = await homeDir(h)
  const t = await rowOf(h, home, thread)
  const wi = t?.workItem
  if (!t || !wi?.id || t.state === 'closed') return null
  if (await rulesThread(h, thread).catch(() => false)) return null
  if (t.afterPr === pr.number) return null // once per PR
  await writeJson(h, `${threadsDir(home)}/${thread}/thread.json`, { ...t, afterPr: pr.number })
  const org = wi.org ?? pr.org
  const project = wi.project ?? pr.project
  const say = async (line: string): Promise<string> => {
    await setNotice(h, `wipr:${thread}:${pr.number}`, line).catch(() => undefined)
    return line
  }
  // a "try again" path: the once-per-PR mark is taken back, so the next call asks again
  const retry = async (line: string): Promise<string> => {
    const cur = await rowOf(h, home, thread)
    if (cur && cur.afterPr === pr.number) {
      const { afterPr: _, ...rest } = cur
      await writeJson(h, `${threadsDir(home)}/${thread}/thread.json`, rest).catch(() => undefined)
    }
    return say(line)
  }
  const mv = await moveAllowed(h, home, { workItem: { org, project, id: wi.id }, pr })
  if (!mv.ok) return say(`${thread}: ${mv.why}`)
  // 1.0.56: only the thread's OWN Task or Bug is linked to the PR (never a User Story, Feature or Epic), and it is moved only to a state its own TYPE has (never "Reviewing" for a type without it)
  const info = (await (rd.item ?? azItemReader(h))(org, project, wi.id).catch(() => null)) ?? {}
  const type = wi.type ?? info.type
  if (isBroadType(type)) return say(`${thread}: WI ${wi.id} is a ${type}: a PR is linked only to its own Task or Bug, so PR ${pr.number} is not linked to it and no state move is offered (have ${thread} create its Task or Bug first)`)
  if (!type) return retry(`${thread}: WI ${wi.id}: its type could not be read, so PR ${pr.number} is not linked to it (it may be a User Story); try again when Azure DevOps can be read`)
  const st = type ? pickState(cfg.reviewState, await (rd.states ?? azStatesReader(h))(org, project, type).catch(() => null)) : { why: 'its type is not known, so no state move is offered' }
  const items = [
    { kind: 'ado-pr-workitem-link', params: { org, project, repo: pr.repo, pr: pr.number, workitem: wi.id } },
    ...('state' in st ? [{ kind: 'ado-workitem-update', params: { org, project, id: wi.id, fields: { state: st.state } } }] : []),
  ]
  const move = 'state' in st ? ` and move the work item to ${st.state}` : ''
  const made = await addActionRequest(h, thread, { kind: 'batch', items, why: `PR ${pr.number} was opened: link it to WI ${wi.id}${move} (the mod builds this itself)${'why' in st ? `; no state move: ${st.why}` : ''}` })
  if (!made.ok || !made.request) return retry(`${thread}: WI ${wi.id} not linked to PR ${pr.number}: ${made.text}`)
  const sent = await runBoth(h, made.request.id)
  const noMove = 'why' in st ? ` (no state move: ${st.why})` : ''
  return say(sent?.sent ? `${thread}: PR ${pr.number} linked to WI ${wi.id}${move.replace(' and move the work item to ', ' and moved to ')} (${sent.line})${noMove}` : `${thread}: PR ${pr.number} was opened: the desk asks you to approve linking it to WI ${wi.id}${move.replace(' and move the work item to ', ' and move it to ')}${noMove}`)
}

// 1.0.60 (widefaults.ts): the thread's own PR merged (its PR check read it completed): ONE ado-workitem-update of its own Task or Bug, asked at the desk like any request
// (never sent without the user's Approve or their approve-all window; workitems.afterMerge off: never). Only for a PR the signed-in user created, an open thread, a work item the user may move (workitems.onlyOwn).
// The item is read first: the state (workitems.mergedState) only when it differs; area / iteration (workitems.defaults) only where the item still has the project root;
// the assignee only when it has none. Once per PR (thread.json afterMerge); every refusal that may pass later takes the mark back (only a wrong type, no state, nothing to do keep it).
const merging = new Set<string>()
export async function afterPrMerged(h: Host, thread: string, pr: number, rd: { item?: ItemReader; states?: StatesReader; mine?: boolean } = {}): Promise<string | null> {
  const key = `${thread}:${pr}`
  if (merging.has(key)) return null
  merging.add(key)
  let home = ''
  let file = ''
  let keep = false
  const say = async (line: string, final = false): Promise<string> => {
    keep = final
    await setNotice(h, `wimerge:${thread}:${pr}`, line).catch(() => undefined)
    return line
  }
  try {
    home = await homeDir(h)
    file = `${threadsDir(home)}/${thread}/thread.json`
    const cfg = await readJson<any>(h, `${leanDir(home)}/config.json`, null).catch(() => null)
    const t = await rowOf(h, home, thread)
    const wi = t?.workItem
    const p = (t?.pr ?? {}) as Record<string, unknown>
    const org = String(wi?.org ?? p.org ?? '')
    const project = String(wi?.project ?? p.project ?? '')
    if (wiCfg(cfg, 'afterMerge') === 'off' || !t || !wi?.id || t.afterMerge === pr || t.state === 'closed' || p.how === 'you started a review for it' /* (ownpr.ts REVIEW_HOW: that file imports this one) */ || !org || !project || (await rulesThread(h, thread).catch(() => false))) return (keep = true) && null
    await writeJson(h, file, { ...t, afterMerge: pr })
    // (who created the PR: the PR check read it, prcheck.ts x.mine)
    if (rd.mine !== true) return say(`${thread}: PR ${pr} merged; WI ${wi.id} is not moved: ${rd.mine === false ? 'the PR was not created by you' : 'who created the PR is not known yet (asked again on the next PR check)'}`, rd.mine === false)
    const mv = await moveAllowed(h, home, { workItem: { org, project, id: wi.id }, pr: { org, project, repo: String(p.repo ?? ''), number: pr } })
    if (!mv.ok) return say(`${thread}: ${mv.why}`, !/could not/.test(mv.why))
    const info = await (rd.item ?? azItemReader(h))(org, project, wi.id).catch(() => null)
    const f = info?.f
    const type = info?.type ?? wi.type
    if (!f || !type) return say(`${thread}: PR ${pr} merged; WI ${wi.id} could not be read, so no state move is asked yet (asked again on the next PR check)`)
    if (!/^(task|bug)$/i.test(type)) return say(`${thread}: PR ${pr} merged; WI ${wi.id} is a ${type}: only the thread's own Task or Bug is moved after a merge`, true)
    const st = doneState(cfg, type, await (rd.states ?? azStatesReader(h))(org, project, type).catch(() => null))
    if ('why' in st) return say(`${thread}: PR ${pr} merged; WI ${wi.id} is not moved: ${st.why}`, !/could not/.test(st.why))
    const d = defaultsFor(cfg, project, { type })
    const root = (k: string) => !f[k] || String(f[k]).toLowerCase() === project.toLowerCase()
    const add = Object.fromEntries(([['area', 'System.AreaPath'], ['iteration', 'System.IterationPath'], ['assignedTo', 'System.AssignedTo']] as const).filter(([k, r]) => d[k] !== undefined && (k === 'assignedTo' ? !f[r] : root(r))).map(([k]) => [k, d[k]]))
    if (String(f['System.State']).toLowerCase() === st.state.toLowerCase() && !Object.keys(add).length) return say(`${thread}: PR ${pr} merged; WI ${wi.id} is already ${st.state}`, true)
    const fields = { ...(String(f['System.State']).toLowerCase() === st.state.toLowerCase() ? {} : { state: st.state }), ...add }
    const params = { org, project, id: wi.id, fields, defaulted: [...(st.set && fields.state ? ['state'] : []), ...Object.keys(add)] }
    const made = await addActionRequest(h, thread, { kind: 'ado-workitem-update', params, why: `PR ${pr} merged: move WI ${wi.id} to ${st.state}${st.note ? ` (${st.note})` : ''} (the mod builds this itself)` }, true)
    const sent = made.ok && made.request && runWindow ? await runWindow(h, made.request.id).catch(() => null) : null
    if (sent?.sent) return say(`${thread}: PR ${pr} merged: WI ${wi.id} -> ${st.state} (${sent.line})`, true)
    return made.ok ? say(`${thread}: PR ${pr} merged: the desk asks you to approve moving WI ${wi.id} to ${st.state}`, true) : say(`${thread}: PR ${pr} merged; WI ${wi.id} not moved: ${made.text}`)
  } catch {
    return null
  } finally {
    merging.delete(key)
    if (!keep && file) {
      const cur = await rowOf(h, home, thread).catch(() => null)
      if (cur?.afterMerge === pr) await writeJson(h, file, { ...cur, afterMerge: undefined }).catch(() => undefined)
    }
  }
}
