// @ts-nocheck
// desk-never-slow (1.0.41, docs/timers.md, capabilities.json): the table of what the desk's mod does per timer, with a declared COST CLASS, and the big desk the budget spec runs them in.
// The principle (the user's): "the desk has no slow downs - it needs to run agents instead". The mod does only O(milliseconds) of work per hook, tool call and timer; everything heavier
// (the worktree analysis, size measuring, cleanup passes, the selftest's probe wait, the feedback export, orphan analysis, anything that spawns more than one process or reads more than
// about 1 MB) runs OUTSIDE the mod as a detached job (bgjob.ts, scripts/job.mjs) or in an agent. Specs only: not imported by the mod.
//   instant  no process of work (the mod's own file helpers mv / rm / tee / mkdir do not count), no directory scan, no file over 1 MB read, a few file reads
//   light    at most ONE process (a timeout of at most 15 s, shared by every timer: `claude agents` is listed once per 10 s in all), a few file reads, no scan
//   job      starts a background job and returns at once: exactly one detached `sh`, a few file reads, no git, no du
//   report   an explicit, user-asked report or setup step (lean_doctor check / fix / stats, lean_thread list): O(live threads), never O(every folder); each row has its own ceiling
import { buildIndex, indexDue } from './threadidx'
import { listAgentsCached, resetAgentsMemo } from './threads'
import { askJob, jobTick, resetJobTick } from './bgjob'
import { doctorTick, resetDoctorRows } from './doctorsnap'
import { autoDue, resetSelftest } from './selftest'
import { cleanupDue } from './cleanup'
import { cleanAskTick } from './cleanask'
import { deliveryTick } from './deliver-to-thread'
import { continueTick } from './continuepending'
import { holdsTick } from './sendhold'
import { chase } from './chaser'
import { limitTick } from './limits'
import { bootTick } from './bootresume'
import { deskTick } from './deskcompact'
import { guardTick } from './doctor'
import { runSchedule } from './extras'
import { scheduleTick } from './schedule'
import { autoRestartTick } from './autorestart'
import { firstTurnTick } from './firstturn'
import { olderDeps, olderTick } from './olderrestart'
import { checkpointTick } from './checkpoint'
import { modelChangeTick } from './modelnext'
import { authTick } from './authwatch'
import { azTick } from './azlogin'
import { stallTick } from './stall'
import { windowTick } from './windows'
import { weeklyTick } from './weeklytick'
import { shareWarnTick, softBudgetTick, softCheckpointTick, windowParkTick } from './budgettick'
import { notifyTick } from './notify'
import { loadView, loadViewCached, resetViewCache } from './view'
import { warmUsage } from './stats'
import { deskSweep } from './register'
import { resetGitHooksSoon } from './githooks'
import { approvalCount } from './revokeall'
import { leanThread } from './threads'
import { tableBlock } from './desktable'
import { prRowOf } from './prcheckstep'

export type Cls = 'instant' | 'light' | 'job' | 'report'
export const LIMITS: Record<Cls, { processes: number; fsOps: number; scans: number; lists: number; readBytes: number; timeoutMs: number }> = {
  instant: { processes: 0, fsOps: 60, scans: 0, lists: 2, readBytes: 1_000_000, timeoutMs: 0 },
  light: { processes: 1, fsOps: 150, scans: 0, lists: 3, readBytes: 1_000_000, timeoutMs: 15_000 },
  job: { processes: 1, fsOps: 60, scans: 0, lists: 3, readBytes: 1_000_000, timeoutMs: 2_000 },
  // an explicit, user-asked report or setup (check, fix, stats, a full thread list): bounded by the LIVE threads, never by every folder; each row pins its own measured ceiling (a ratchet: it may not grow)
  report: { processes: 60, fsOps: 3000, scans: 1, lists: 30, readBytes: 1_000_000, timeoutMs: 60_000 },
}

export const NOW = 1_800_000_000_000
export const L = '/h/.lean-agent'
export const BIG_PR = i => ({ host: 'github', org: 'acme', project: '', repo: 'app', id: 4000 + i, number: 4000 + i, url: `https://github.com/acme/app/pull/${4000 + i}` }) // (no `since` / `how`: a record of the task's PR, not an own-PR default, so the approvals rows do not count it)

// the big desk of the incident: 44 worktrees registered (33 of them listed by git), 2000 thread folders (15 live), projects, a 27 MB ledger
export async function bigWorld(fakeHost, folders = 2000, on: any = null) {
  const h = fakeHost(on)
  h.clock.t = NOW
  h.exec.handler = argv => (argv[0] === 'sh' ? { exitCode: 0, stdout: '' } : { exitCode: 127, stdout: '', stderr: 'unexpected' })
  h.git.handler = () => {
    throw new Error('git ran inside the desk')
  }
  h.claude.handler = a => (a[0] === 'agents' ? { exitCode: 0, stdout: '[]' } : { exitCode: 0, stdout: '2.1.333' })
  const reg = {}
  for (let i = 0; i < 44; i++) {
    h.files.set(`/w/t${i}/.git`, 'gitdir: x')
    reg[`acme/b${i}`] = { path: `/w/t${i}`, repo: '/r/acme', branch: `b${i}`, thread: `t${i + 1}` }
  }
  h.files.set(`${L}/worktrees.json`, JSON.stringify(reg))
  h.files.set(`${L}/projects.json`, JSON.stringify({ acme: { path: '/r/acme' }, beta: { path: '/r/beta' }, gamma: { path: '/r/gamma' } }))
  h.files.set(`${L}/config.json`, '{}')
  h.files.set(`${L}/goals.json`, '{}')
  for (let i = 1; i <= folders; i++) {
    const state = i <= 12 ? 'open' : i <= 15 ? 'parked' : 'closed' // 15 live threads: a busy desk
    h.files.set(`${L}/threads/t${i}/thread.json`, JSON.stringify({ id: `t${i}`, title: `thread ${i}`, project: 'acme', state, sid: state === 'closed' ? '' : `sid-${i}`, created: NOW - 9e8, lastWake: NOW - 9e7, delivered: 0, ...(i <= 12 ? { pr: BIG_PR(i) } : {}) })) // (1.0.48: every open thread has a PR and a "Check PR" snapshot: the pane's PR rows are part of the view)
    if (i <= 12) h.files.set(`${L}/threads/t${i}/pr-check.json`, JSON.stringify({ v: 1, at: NOW - 240_000, ok: true, pr: 4000 + i, url: BIG_PR(i).url, hash: 'h', lines: ['no change since the last check', `PR ${4000 + i}: open`, 'comments: 3', 'pipeline: passed'] }))
  }
  h.files.set(`${L}/ledger.jsonl`, '{"ts":1,"model":"haiku","in":1,"out":1}\n'.repeat(700_000)) // 27 MB
  for (let i = 1; i <= 12; i++) h.files.set(`${L}/threads/t${i}/grants.json`, JSON.stringify({ pending: [{ call: 'c1', at: NOW - 60_000, mcp: ['tracker'] }], agents: {}, ended: {} })) // every open thread holds a worker grant (fix921: the approvals list reads them, the live threads only)
  await buildIndex(h.host) // (the live-thread index: threadidx.ts)
  return { h, now: NOW, root: '/plug', $: { plugin: { root: '/plug' }, ui: { notify() {}, toast() {}, status() {}, log() {} }, prompt: { submit: async () => undefined } } }
}

const ag = host => () => listAgentsCached(host)
const noop = async () => ({ ok: true, text: '' })
const run = { thread: noop }
const deskDeps = {
  notify() {},
  tokens: async () => 0,
  busy: () => false,
  compact: async () => undefined,
  notes: async () => undefined,
  recent: async () => [],
  sid: () => 'sid',
  status() {},
  reset() {},
}

// the timers in the order the desk registers them (register.tsx `every`, then the pane's and the heartbeat's): the spec checks the periods against the engine's own list
export const ROWS = [
  { kind: 'timer', ms: 10_000, name: 'delivery sweep', cls: 'light', what: 'wake sweep, finish sweep, unread reports, the direct-send / unanswered-question watch', run: async (host, w) => { await deskSweep(w.$, host); await deliveryTick(host, { agents: ag(host), restart: noop }) } },
  { kind: 'timer', ms: 10_000, name: 'selftest start', cls: 'job', startsJob: true, what: 'is a selftest due (once per version)? then START the selftest job', run: async (host, w) => { resetSelftest(); if (await autoDue(host, { version: '1.0.41', sinceStartMs: 60 * 60_000, idle: true })) await askJob(host, { root: w.root, version: '1.0.41', kind: 'selftest', args: {}, key: 'auto', reuse: false }) } },
  { kind: 'timer', ms: 10_000, name: 'continue pending', cls: 'instant', what: 'a turn that ended with "next:" is continued by script', run: (host) => continueTick(host, { agents: ag(host), send: noop }) },
  { kind: 'timer', ms: 5_000, name: 'held replies', cls: 'instant', what: 'a covered reply held for its window is sent; each tick also hands the desk\'s outcome teller to deskactions (setOutcomeTeller: one assignment, no work: the thread is told the outcome of a released hold by its path row below)', run: (host) => holdsTick(host, { run: async () => null, tell: async () => undefined }) },
  { kind: 'timer', ms: 60_000, name: 'goal chaser', cls: 'instant', what: 'a goal untouched for an hour gets one status message', run: (host) => chase(host, noop) },
  { kind: 'timer', ms: 60_000, name: 'usage-limit resume', cls: 'light', what: 'a thread blocked by the usage limit is resumed after the reset; a thread a machine restart killed is resumed (bootresume.ts)', run: async (host) => { await limitTick(host, { agents: ag(host), logs: async () => null, resume: noop }); await bootTick(host, { agents: ag(host), resume: noop }) } },
  { kind: 'timer', ms: 30_000, name: 'desk compaction', cls: 'instant', what: 'the desk compacts itself over its context limit', run: (host) => deskTick(host, deskDeps) },
  { kind: 'timer', ms: 30_000, name: 'parent-guide guard', cls: 'instant', what: 'a stale parent guide that reappears (stat only)', run: (host) => guardTick(host) },
  { kind: 'timer', ms: 30_000, name: 'scheduled sends', cls: 'instant', what: 'due lines of scheduled.jsonl go to their thread', run: (host) => runSchedule(host, noop) },
  { kind: 'timer', ms: 30_000, name: 'thread auto-restart', cls: 'light', what: 'a thread over its context limit is restarted once idle', run: (host) => autoRestartTick(host, { agents: ag(host), restart: noop }) },
  { kind: 'timer', ms: 10_000, name: 'first-turn watch', cls: 'instant', what: 'a restarted session that shows no sign of work: one kick, one alert (reads its own index file only)', run: (host) => firstTurnTick(host, { agents: ag(host), send: noop }) },
  { kind: 'timer', ms: 30_000, name: 'older-version restart', cls: 'light', what: 'idle threads on an older plugin version are restarted from their handover', run: (host, w) => olderTick(host, w.root, olderDeps(host, w.root)) },
  { kind: 'timer', ms: 10_000, name: 'checkpoint restart', cls: 'light', what: 'a thread that called lean_run checkpoint is restarted by script', run: (host) => checkpointTick(host, { agents: ag(host), restart: noop }) },
  { kind: 'timer', ms: 15_000, name: 'model change', cls: 'light', what: 'a stored model / effort is applied by one restart once idle', run: (host) => modelChangeTick(host, '/h', { agents: ag(host), restart: noop }) },
  { kind: 'timer', ms: 15_000, name: 'login watch', cls: 'instant', what: 'threads that cannot run because the login failed: one alert', run: (host) => authTick(host, { restart: noop }) },
  { kind: 'timer', ms: 30_000, name: 'az login watch', cls: 'instant', what: 'the Azure DevOps login: one alert, one "works again"', run: (host) => azTick(host, { send: noop, probe: async () => null }) },
  { kind: 'timer', ms: 30_000, name: 'stall watch', cls: 'light', what: 'a working session with no tool call for threads.stallMinutes: one notice', run: (host) => stallTick(host, { agents: ag(host), restart: noop }) },
  { kind: 'timer', ms: 60_000, name: 'plan windows', cls: 'instant', what: 'a notice at 80 % and 90 % of a plan window', run: (host) => windowTick(host, { working: async () => [] }) },
  { kind: 'timer', ms: 600_000, name: 'cleanup check', cls: 'job', startsJob: true, what: 'is the daily cleanup due? then START the cleanup job (two small reads)', run: async (host, w) => { if (await cleanupDue(host)) await askJob(host, { root: w.root, version: '1.0.41', kind: 'cleanup', args: { mode: 'auto' }, key: 'auto', reuse: false }) } },
  { kind: 'timer', ms: 60_000, name: 'cleanup question', cls: 'job', startsJob: true, what: 'is the once-a-day cleanup question due (config, one store read)? then START the scan job; with today\'s scan, hand the desk the question (1.0.52)', run: async (host, w) => { await cleanAskTick(host, { idle: true, lastScan: async () => undefined, start: () => askJob(host, { root: w.root, version: '1.0.52', kind: 'cleanscan', args: {}, key: 'ask', reuse: false }) }) } },
  { kind: 'timer', ms: 60_000, name: 'budget parks', cls: 'light', what: 'low-priority threads parked while the 5 h window is hot; weekly stop; soft checkpoint / budget', run: async (host) => { await windowParkTick(host, run); await weeklyTick(host, { ...run, agents: ag(host) }); await softCheckpointTick(host, { ...run, agents: ag(host) }); await softBudgetTick(host, run); await shareWarnTick(host) } },
  { kind: 'timer', ms: 60_000, name: 'thread index', cls: 'job', startsJob: true, prep: w => w.h.files.delete(L + '/threads-live.json'), what: 'is the live-thread index missing or 6 h old? then START the index job', run: async (host, w) => { if (await indexDue(host)) await askJob(host, { root: w.root, version: '1.0.41', kind: 'index', args: {}, key: 'index', reuse: false }) } },
  { kind: 'timer', ms: 15_000, name: 'job progress', cls: 'instant', what: 'one stat of the job pointer, a read of under 4 KB when it changed; the Health row and ONE notice when a job finished', run: (host) => jobTick(host) },
  { kind: 'timer', ms: 15_000, name: 'doctor rows', cls: 'job', startsJob: true, prep: w => resetDoctorRows(), what: 'the pane\'s doctor rows: adopt the rows of a finished check or fix job (one stat, one read), START a check job when there are none, they were dropped or are 10 minutes old (1.0.42 ran the whole check inside the pane\'s render)', run: async (host, w) => { await doctorTick(host, () => askJob(host, { root: w.root, version: '1.0.43', kind: 'check', args: {}, key: 'pane', reuse: false })) } },
  { kind: 'timer', ms: 60_000, name: 'schedules', cls: 'instant', what: 'scheduled scripts and threads (schedule.ts): one signed-store read; with a due slot it starts ONE detached runner (one sh, like a job) or a fresh thread, and tells the desk once per finished run', run: (host) => scheduleTick(host, { root: '/p', startThread: async () => ({ ok: false, text: '' }), endThread: async () => ({ ok: true, text: '' }) }).then(() => undefined) },
  { kind: 'timer', ms: 5_000, name: 'pane refresh', cls: 'instant', what: 'ui.invalidate: the pane renders again (its own cost is the ui.render hook)', run: async () => undefined },
  { kind: 'timer', ms: 15_000, name: 'toasts', cls: 'light', what: 'toasts for what needs the user and for done reports (notify.ts)', run: (host) => notifyTick(host, () => undefined) },
  // 1.0.48 (docs/timers.md "The render path"): the pane's render pinned to the canned desk's measured numbers: no process, never a listing of the thread folders
  { kind: 'view', ms: 0, name: 'pane render, cached', cls: 'light', max: { processes: 0, fsOps: 10, lists: 0 }, what: 'the 5 s timer\'s render inside the 8 s view cache: memory only', run: async host => { await loadViewCached(host) } },
  { kind: 'view', ms: 0, name: 'pane render, timer refresh', cls: 'light', max: { processes: 0, fsOps: 110, lists: 6 }, what: 'the 5 s timer\'s refresh once the view is 8 s old: the closed rows (20 s) and the slow files of a live card (30 s) are kept, the usage ledger is read from the snapshot', run: async (host, w) => { if (!w.warm) { w.warm = true; resetViewCache(); await warmUsage(host); await loadViewCached(host, true); w.h.clock.t += 9_000; return } w.h.clock.t += 9_000; await loadView(host, { snapshot: true, reuse: true }) } },
  { kind: 'view', ms: 0, name: 'toast tick usage read', cls: 'light', max: { processes: 1, fsOps: 60, lists: 3 }, what: 'the 15 s toast tick reads the usage ledger (the ONE process: a tail of the new bytes) so the render never does', run: async host => { await warmUsage(host) } },
  { kind: 'view', ms: 0, name: 'pane view, cold build', cls: 'light', max: { processes: 0, fsOps: 330, lists: 6 }, what: 'the pane render (every 5 s) builds the view of the LIVE threads only, at most every 8 s; this is the cold build (O(live threads), never O(all folders))', run: async (host) => { resetViewCache(); await loadViewCached(host) } },
  { kind: 'view', ms: 0, name: 'pane approvals count', cls: 'light', max: { fsOps: 150, lists: 3 }, what: 'the count behind "Revoke all approvals (N)" and a thread card\'s button: one cached read of the live threads (threadidx.ts) and their grants, once per cold view build (revokeall.ts approvalCount); never a scan of the thread folders', run: async host => { await approvalCount(host) } },
  // 1.0.48 (prcheck.ts): the PR link and the last "Check PR" snapshot of each open thread's card: ONE file read per thread that has a PR, never a process and never the forge. The check itself is a job
  // (a detached sh started by the button or `lean_thread pr-check`); no timer calls it: the forge is not polled.
  { kind: 'view', ms: 0, name: 'pane PR rows', cls: 'instant', max: { fsOps: 14, lists: 0 }, what: 'the card of each live thread with a PR: its link and the snapshot pr-check.json (12 threads here: 12 reads), no process, no forge call', run: async (host) => { for (let i = 1; i <= 12; i++) await prRowOf(host, `t${i}`, BIG_PR(i)) } },
  { kind: 'path', ms: 0, name: 'outcome message', cls: 'light', what: 'the thread is told the outcome of a request a grant or a released hold sent (setOutcomeTeller): one internal message into its inbox, never a wake (the one process is the once-a-minute refresh of the git hooks every lean_thread call makes)', run: async (host, w) => { await leanThread(host, w.root, { action: 'send', tN: 't5', text: 'Request a1-1 (ado-pr-reply) was sent at 10:00:00 UTC: id 9', internal: true } as any) } },
  { kind: 'path', ms: 0, name: 'desk table', cls: 'light', max: { fsOps: 100, lists: 0 }, what: 'the desk\'s prompt (and the reply of deliver / close) asks for the table of recent threads and their deliveries (desktable.ts): the live index (never a listing), at most 16 live + 10 closed thread.json, their ledgers, the report file once, at most 8 fs.stat; here with the list asked, the dearest case', run: async host => { await tableBlock(host, { asked: true }) } },
  { kind: 'path', ms: 0, name: 'overview command', cls: 'light', max: { processes: 2, fsOps: 700, lists: 13 }, what: '/lean-agent:overview (lean_thread overview, overviewtext.ts): the text of the pane\'s sections, built by script from the pane\'s own cached view (view.ts loadViewCached), the in-memory doctor rows and the desk table (desktable.ts); here the dearest case, no view cached yet (the cold build of the "pane view" row plus the table); with a cached view only the table is read', run: async (host, w) => { resetViewCache(); await leanThread(host, w.root, { action: 'overview' } as any) } },
  { kind: 'timer', ms: 60_000, name: 'heartbeat', cls: 'instant', what: 'the heartbeat file (one small atomic write at most every 30 s) so an idle desk shows as alive', unmeasured: 'needs the engine: heartbeat.test.ts' },
  { kind: 'timer', ms: 1_000, name: 'loop tick', cls: 'instant', what: 'measures the event loop (an arithmetic gap, no file, no process)', unmeasured: 'no host call at all: startup.test.ts' },
]
export const PERIODS = ROWS.filter(r => r.kind === 'timer').map(r => r.ms)
export { resetAgentsMemo, resetJobTick, resetGitHooksSoon }
