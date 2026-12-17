import type { Register } from 'claude-code'

import { recordRunning, recordSid, resolveRole, roleReport } from './role'
import type { Role } from './role'
import { deskClaudeMd, leanThread, listAgentsCached, unusedField } from './threads'
import { bootTick } from './bootresume'
import { scheduleApply, scheduleTick, setScheduleRequester } from './schedule'
import { limitFromUsage, limitTick, readLimit, sameReset, writeLimit } from './limits'
import { ensureGitHooks, ensureGitHooksSoon } from './githooks'
import { atomicWrite, deskDir, homeDir } from './state'
import type { Host } from './state'
import { BUSY_MAX_MS, DEFERRED_THREAD_TOOLS, THREAD_TOOLS, markConsumed, markDelivered, wakeUpTo, recordDeskSid, relayReports, sweep, takeBatch, takeReports, threadTool, unreadReports } from './delivery'
import { decide, workerBrief, workerJob } from './guard'
import { requestSchedule, setScheduleApplier, bindAnswers, resetActions, runPrChanges, runStanding, setOutcomeTeller, sweepExpired, usedStrict, withdrawByWords } from './deskactions'
import { noteRun, runPrGuide } from './prchecks'
import { readyBranchNote, readyCheck } from './prready'
import { holdLines, holdsTick } from './sendhold'
import { isHumanPrompt, recordHumanPrompt } from './humanprompts'
import { auditStanding, bindOfferAnswers, revokeByWords, runGranted } from './deskwrites'
import { ownFromGrant, runOwnPr } from './ownpr'
import { bindConfigAnswers, configTool } from './configtool'
import { missingWhat, refusalsText, ruleOf, workerLines } from './refusals'
import { noteCall, resetApprovals } from './approvals'
import { clearPermission, notePermission } from './permwait'
import { VERSION, dropSetupCheck, makeDecisions, paneRole, registerPane, resetPaneState } from './pane'
import { lookStep } from './look'
import { caught, hooked, setBoundaryEnv, timed } from './boundary'
import type { BoundaryEnv } from './boundary'
import { recordMod, resetModLog } from './modlog'
import { TICK_MS, flushStartup, loopTick, phaseDone, resetStartup } from './startup'
import { readRegistry } from './worktreereg'
import { BEAT_TICK_MS, beat, lastBeatAt, pruneHeartbeats, resetHeartbeat } from './heartbeat'
import { record } from './budget'
import { applyFeedback, parseFeedback } from './feedback'
import { capLine, checkStale, logRuleLoad, rulesUpdateCheck } from './rules'
import { markNative, projectRule, resetContext, resetRuleLoader, ruleContext } from './ruleload'
import { leanDir, readJson, threadsDir } from './state'
import { chase } from './chaser'
import { autoMigrate, guardParents, guardTick, migrate } from './doctor'
import { doctorTick } from './doctorsnap'
import { BUDGET, fsCount, noteOps } from './slowphase'
import { afterStart, runStartTail } from './afterstart'
import { autoDue } from './selftest'
import { askJob, busyText, etaOf, jobAction, jobHealth, jobTick, lastJob } from './bgjob'
import { askLine, bindCleanAnswers, cleanAskTick, offerForThread } from './cleanask'
import { retireMany } from './memory'
import { deskCtx } from './memorytool'
import { indexDue, liveNames } from './threadidx'
import type { Env as SelftestEnv } from './selftest'
import { mcpRows, setSettingsEnv } from './mcpenv'
import { deskConnectorsOn, mcpScopeRows, mcpScopeText } from './mcpscope'
import { bounded, openDesk } from './setup'
import { checkDeskModel, decideSwitch, deskModelStatus, forgetUserChoice, newSwitchState, noteSdkSwitch, noteSwitched, noteUserChoice } from './deskmodel'
import { DESK_FAMILIES, deskChoice, modelFamily } from './models'
import { isExpensiveModel } from './expensive'
import type { Engine } from './deskmodel'
import { squeezeResult, trimTools } from './squeeze'
import { readConfig } from './budget'
import { hostOf } from './host'
import { seenNames, skillStat, resetSkillStat, isMcpInstructions, isSkillAttachment, noteAttachment, noteCarried, noteSection, offeredTo, skillsCarried, skillsSeen, trimListing } from './skilltrim'
import { deepReal, hasGrants, parseGrants, pathsOf, recordGrant, releaseAgent, releaseGrant, sweepGrants } from './guard'
import { jobOf, jobResult, retryCount, REVIEWER_STEPS, reviewerBudget } from './jobs'
import { noteReviewerEnd, notDeliveredLine } from './reviewdelivery'
import { limitStopNote, noteLimitStop, oversizeBrief, takeLimitNote } from './workerstop'
import { olderDeps, olderTick, restartOlderNow } from './olderrestart'
import { agentIdIn, recordWorkerCall } from './workerruns'
import { overheadReport } from './overhead'
import { readLiteSetup, threadSkillsLean } from './threadlean'
import { LITE_DEFERRED_TOOLS, liteHolds } from './firstrequest'
import { overheadProbe } from './probe'
import { memorySection, recordAnswer, runSchedule, writeCompactNotes } from './extras'
import { resetSkew, setRunning, skewNote } from './skew'
import { statsText } from './stats'
import { compare } from './compare'
import { announceRotation, rotateLedger } from './ledger'
import { takeNotice } from './notices'
import { ensureDeskBaseline } from './deskbaseline'
import { isToolsLost, noteToolsLost, toolsLostNotice } from './toolslost'
import { mayRender } from './rendersurface'
import { withReportRule } from './endnudge'
import { authTick } from './authwatch'
import { azTick, azThread } from './azlogin'
import { azureToken } from './prhost'
import { addTurnError, emptyFacts, factsOf, recordTurn, stopFailureText } from './turnreason'
import type { TurnFacts } from './turnreason'
import { noteSynthAtTurnEnd, noteToolResult } from './synthline'
import { AUDIT_ASYNC_NOTE, SCRIPT_SPEC, SCRIPT_TOOL, auditFromReply, bashFailed, isAuditorCall, isLeanCall, markAuditStarted, doneQuestion, noteBash, noteRunUse, noteUse, noteWrite, resetScripts, scriptTool, scriptsLine, takeNudges } from './scripts'
import { syncWithScripts } from './rulelines'
import { logMissingTool, logRefusal } from './feedback'
import { autoRestartDesk, contextSize, deskTick, noteWindow, deskTurnEnded, forgetContext, hasUsage, limitLineOnce, noteUsage, recentUser, resetDeskCompact, restartDesk, serveHandover, servedBody, sessionId } from './deskcompact'
import { deskStartLines, retiredInfo, retiredLine } from './deskauto'
import { askedList, forgetSeen, tableBlock } from './desktable'
import { armDot, dotStep } from './dotcontinue'
import { dismissOldDesk, oldDeskStep, resetOldDesk } from './olddesk'
import { reviewReport } from './reviewevidence'
import { saveReviewerBlock } from './reviewsave'
import { takeTip } from './tips'
import { finishedText, resetFinish, sweepFinished } from './finish'
import { capResult, capTo, resetCap } from './cap'
import { bindSelfEditAnswers, selfEditRoots, revokeSelfEditByWords } from './selfedit'
import { bindMcpAnswers, revokeMcpByWords } from './mcpwrite'
import { bindDeliverAnswers } from './deliver'
import { writeWorkers } from './oldworkers'
import { firstTurnTick, markFirstSeen } from './firstturn'
import { clearDenied, fallbackUsed, hitBudget, isBackgroundWorker, isSmall, takeTrail, launchOf, liveWorkers, loadOrch, noteDelegationDenied, noteReaderDenied, orchAgentEnd, orchEnd, orchRan, orchTurnStart, readerCategory, stepsOf, takeDeniedHint, takeOver, takeSliceNote, takeStepNote } from './orchestrate'
import { broadBrief, classifierDenial, denialKind, isLeanAgentType, noteDenialRec, worktreeRoots } from './denial'
import type { OCtx } from './orchestrate'
import { runCi, runSummary, runText } from './runjob'
import { GATES_RE, runGates } from './gates'
import { runGet } from './forgeget'
import { contextReport, sessionBreakdown } from './contextstat'
import { briefHint } from './briefsize'
import { pullText } from './pull'
import { MEMORY_SPEC, memoryTool } from './memorytool'
import { memoryOnPrompt } from './memoryprompt'
import { relevantOnPrompt, triggerOnTool } from './memoryindex'
import { memoryDoctor } from './memorydoctor'
import { pruneAuthorize } from './worktreeprune'
import { cleanupAuthorize, cleanupDue } from './cleanup'
import { deferOutside, noteToolUse, readLoaded } from './profile'
import type { Loaded } from './profile'
import { drawThreadPane, resetThreadPanes, threadOfPane } from './threadpane'
import { resetRequestCache, touchActivity } from './threadstate'
import { NEW_THREAD_PANE, drawNewThread, resetNewThread } from './newthread'
import { recordContext, threadLimits, threadLimitsFor } from './threadcontext'
import { stallLines, stallTick } from './stall'
import { autoRestartTick, hardStop, threadTurnEnd } from './autorestart'
import { bindModelAnswers, retryInput } from './modelanswer'
import { reviewOnSonnet } from './reviewkind'
import { approvalTick } from './approvaltick'
import { deliveryTick, directUnavailable, setThreadSender } from './deliver-to-thread'
import { announcedNext, continueTick, noteTurnEnd } from './continuepending'
import { STOP_RULE, notePending, stopGate } from './contextstop'
import { attachParts, noteBase } from './base'
import { partsOf, recordParts } from './ctxparts'
import { takeWarn, warnedAlready } from './scratchnotes'
import { threadToolsArgv } from './orchestrate'
import { answersEnd, countLongAnswer, loadAnswerChars, noteAgentCall, runnerEffortOf, startAgent, stopAnswer } from './answers'
import { agentEffort } from './expensive'
import { handoverReport, setPreflight } from './handover'
import { preflightFor } from './preflight'
import { currentTasks, noteEdited, noteTasks, resetEdited, takeEdited } from './snapshot'
import { asksRestart, checkpointTick, noteWarn, requestCheckpoint } from './checkpoint'
import { modelChangeTick } from './modelnext'
import { commitHint } from './adotext'
import { recordWindows, windowTick } from './windows'
import { windowShort } from './weeklycap'
import { budgetShort } from './budgetshort'
import { summaryText } from './budgetsummary'
import { weeklyTick } from './weeklytick'
import { shareWarnTick, softBudgetTick, softCheckpointTick, windowParkTick } from './budgettick'

setPreflight(preflightFor) // handover.ts includes the preflight pack (hooks/preflight.ts); a hooks module cannot import() lazily
setRunning(VERSION) // the code in this session; skew.ts compares it with what is installed

export { hostOf }

let notified = 0
let grantSeq = 0
let busySince = 0 // ms the desk's main turn started (0 = idle): the report relay never starts a turn over a running one
let lastRelay = 0
let deskModelTried = false // the desk's model / effort pin is applied at most once per session (deskmodel.ts)
let deskModelSeen = '' // the model last judged: a check runs again only when it changes
let switchState = newSwitchState() // this session's PreModelSwitch decisions (deskmodel.ts decideSwitch)
let promptSeen = false // the desk session's first user prompt has been checked: a model switch from then on can be the person's own
let modSession = String(Date.now()) // a session key when the engine gave no session id
const deskSession = () => lastSid || modSession
export const resetModState = () => {
  deskModelTried = false
  deskModelSeen = ''
  switchState = newSwitchState()
  promptSeen = false
  modSession = String(Date.now())
  facts = emptyFacts()
  stopError = ''
  notified = 0
  busySince = 0
  lastRelay = 0
  shown.clear()
  stopTimers()
  role = { kind: 'plain' }
  sessionSeen = false
  commandsDone = false
  lastEvent = 'session.start'
  resetModLog()
  resetHeartbeat()
  resetStartup()
  tickOn = false
  startDir = ''
  lastSid = ''
  applied = ''
  attempted = ''
  done.clear()
  noticed.clear()
  pending = []
  chain = Promise.resolve()
  seen = ''
  seenRoot = ''
  registered.clear()
  cwd = ''
  loaded = null
  started = {}
  projectOfThread = undefined
  rulesSection = null
  resetRuleLoader()
  resetPaneState()
  resetThreadPanes()
  resetNewThread()
  resetSkillStat()
  resetSkew()
  skew = null
  resetScripts()
  resetDeskCompact()
  resetOldDesk()
  resetFinish()
  resetCap()
  resetApprovals()
  resetActions()
  resetRequestCache()
}
let loaded: Loaded | null = null // a thread's profile (profile.ts): the MCP servers outside it are deferred; null = nothing held back
let started: { model?: string; effort?: string } = {} // a thread's model and effort as it was started (thread.json): written into its ledger rows
let facts: TurnFacts = emptyFacts() // what the main-loop turn that is running did so far (turnreason.ts): model requests, tool calls, refusals
let wakeAt: number | null = null // the inbox position the prompt of the running turn named (delivery.ts wakeUpTo): marked consumed when the model answered, not before
// the session's first sign of work (a model answer or a tool call of the main loop): written once per session for the desk's first-turn watch (firstturn.ts)
let firstSeenSid = ''
const seenFirst = async (host: Host, id: string): Promise<void> => {
  if (!lastSid || firstSeenSid === lastSid) return
  firstSeenSid = lastSid
  await markFirstSeen(host, id, lastSid)
}
// the model answered a request that started with `carried` pending: those lines were in it (a position that arrived while the request ran stays pending)
const takeWake = async (host: Host, id: string, carried: number | null): Promise<void> => {
  if (carried === null) return
  if (wakeAt !== null && wakeAt <= carried) wakeAt = null
  await markConsumed(host, await homeDir(host), id, carried).catch(() => undefined)
}
let stopError = '' // the last classic.StopFailure's error word and details, for the turn record
let humanTurn = false // the turn that is running (or just ended) was started or joined by the user's own typed words in this thread's pane
let rulesSection: string | null = null // the thread's `_project.md`, a session section of prompt.compose (set at the role's setup)
let projectOfThread: string | undefined // the thread's project (thread.json), read once per session; '' = none
async function threadProject(host: Host): Promise<string> {
  if (role.kind !== 'thread') return '' // not cached: the role may still be settling
  if (projectOfThread === undefined) projectOfThread = str((await readJson<{ project?: string }>(host, `${threadsDir(await homeDir(host))}/${role.id}/thread.json`, {})).project)
  return projectOfThread
}
let skew: string | null = null // the version-skew sentence of this session, or null
let role: Role = { kind: 'plain' }
let tries = 0
let attempted = '' // the role key whose steps `done` lists
const done = new Set<string>()
let applied = '' // the role applyRole last set up ('' = none yet, or a step failed and wants a retry)
let startDir = '' // the folder the session first resolved from, for refusal texts
let lastSid = ''
let seenRoot = '' // the root the role was last decided with
let seen = '' // the directories the role was last decided from
let timers: Array<() => void> = []
const registered = new Set<string>()
let chain: Promise<unknown> = Promise.resolve()
const noticed = new Set<string>() // threads whose stale-rules notice was given this session
let pending: string[] = [] // notices a later role change found, handed over at the next prompt
let lastEvent = 'register' // the hook that ran last (the heartbeat's lastEvent)
let sessionSeen = false // the session.start hook ran (a module the engine loaded late may never see it: the first hook starts it, see lateStart)
let commandsDone = false // the slash commands of the mod are registered
let tickOn = false // the 1 s event-loop tick (startup.ts) runs
let registerMs = 0 // how long register() itself took (the engine runs it once per load)
// the error boundary and hook timer (boundary.tsx): every handler registered through `on` is wrapped once, in register()
const boundaryEnv = (): BoundaryEnv => ({
  sid: () => lastSid || modSession,
  version: VERSION,
  seen: ev => {
    lastEvent = ev
  },
  timed: (ev, ms) => phaseDone(`hook:${ev}`, ms), // the slowest run of each hook kind this session (startup.json)
  veryslow: ({ event, ms }) => {
    pending.push(`[lean-agent] a lean-agent hook took ${Math.round(ms / 1000)} s: event ${event} (recorded in ~/.lean-agent/logs/mod-errors.jsonl; if the pane or the tools stop answering, type /reload-plugins --force)`)
  },
})
// every hook of the mod is written `on('x', async ($, e, next) => hooked('x', $, e, async () => { ... })).catch(($, e, next) => caught('x', $, e, next))`:
// an error is recorded in logs/mod-errors.jsonl and answered (by the engine's own .catch), a slow hook is timed (boundary.tsx). `onFail`: a guard that must fail CLOSED answers itself.
const roleKey = (r: Role) => (r.kind === 'thread' ? `thread:${r.id}` : r.kind)
const stopTimers = () => {
  tickOn = false // (the 1 s event-loop tick is one of the timers: the next role setup starts it again)
  for (const c of timers.splice(0)) {
    try {
      c()
    } catch {
      /* already stopped */
    }
  }
}
export const currentRole = () => role

const DOCTOR = 'lean_doctor'
const DOCTOR_SCHEMA = { type: 'object', properties: { action: { type: 'string', enum: ['check', 'fix', 'restart-older', 'migrate', 'stats', 'compare', 'export', 'mcp-env', 'mcp', 'dismiss-old-desk', 'refusals', 'context', 'overhead', 'handover', 'memory', 'window', 'budget', 'summary', 'budget-reset', 'worktrees', 'prune-worktrees', 'cleanup', 'cleanup-run', 'selftest', 'job'] }, session: { type: 'string', description: 'overhead, context: a session id or thread id tN (its recorded context by part, largest first, with what shrinks each); context desk: what the desk\'s own conversation consists of (by source, the ten largest items, growth per turn); overhead: "probe" or "probe tN" runs a few one-word haiku calls (about 5 cents)' }, name: { type: 'string', description: 'mcp-env: the variable name, never a secret; handover: the thread id; selftest: all lists the passes too; job: a job id like j3 (none: the newest jobs)' }, value: { type: 'string', description: 'mcp-env: its NON-secret value; without name and value it lists the servers that need one' }, replace: { type: 'boolean', description: 'mcp-env: true ONLY when the user asked to change a value that is set' }, days: { type: 'number', description: 'stats, summary, refusals: days back (default 7)' }, project: { type: 'string', description: 'stats, compare, mcp: the registered project' }, mode: { type: 'string', enum: ['overhead', 'history'], description: 'compare: overhead (default) or history' }, notes: { type: 'string', description: 'export: free text for a Notes section' } }, required: ['action'] }
// settings (configtool.ts, the config skill): the desk's only way to change ~/.lean-agent/config.json; a thread or worker never has it
const CONFIG = 'lean_config'
const CONFIG_SPEC = { name: CONFIG, description: 'Settings (config skill): list [group], get, set, unset, validate. A safety-loosening key changes only on the user\'s typed words.', inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['list', 'get', 'set', 'unset', 'validate'] }, group: { type: 'string', description: 'list: one group' }, key: { type: 'string', description: 'get, set, unset: dotted key' }, value: { type: ['string', 'number', 'boolean', 'array'], description: 'set: the new value' } }, required: ['action'] } }
// execution model (orchestrate.ts): a test / build run whose output goes to a file; the thread gets exit code, failing tests, last 40 lines
const RUN = 'lean_run'
const RUN_SPEC = { name: RUN, description: 'Run a test or build command: the output goes to a file; you get the exit code, totals and failures (a clean run is one line). Use it instead of Bash for tests and builds.', inputSchema: { type: 'object', properties: { command: { type: 'string', description: 'the test / build command' }, context: { type: 'boolean', description: 'INSTEAD of command: what fills your context (sources by size, one fix)' }, pull: { type: 'string', enum: ['brief', 'reports', 'notes', 'snapshot', 'preflight', 'memory'], description: 'INSTEAD of command: read a part of your restart store; no section = a list or headings' }, section: { type: 'string', description: 'pull: reports "<n>" or a word; notes / brief a heading; snapshot "status,tasks"; preflight / memory words' }, checkpoint: { type: 'object', description: 'INSTEAD of command: restart at once (context near the cap) after writing scratch/notes.md: {next: "<next step, 1-3 sentences>"}; end your turn; a new session continues', properties: { next: { type: 'string' } }, required: ['next'] }, cwd: { type: 'string', description: 'absolute folder (default: the thread\'s folder)' }, ci: { type: 'object', description: 'INSTEAD of command: read-only CI check, waits waitMinutes (10; max 9) then the state: call again. {host: "ado", org, project, id | ids | branch} or {host: "github", repo, id | ids | pr | branch}; id: from a run action', properties: { host: { type: 'string', enum: ['ado', 'github'] }, org: { type: 'string' }, project: { type: 'string' }, repo: { type: 'string' }, id: { type: 'number' }, ids: { type: 'array', items: { type: 'number' } }, branch: { type: 'string' }, pr: { type: 'number' }, waitMinutes: { type: 'number' } }, required: ['host'] }, get: { type: 'object', description: 'INSTEAD of command: a forge READ by the mod (GET only). {host: "ado", org, project, path | repo, pr, threads: true} or {host: "github", path}; select = dotted field paths to keep', properties: { host: { type: 'string', enum: ['ado', 'github'] }, org: { type: 'string' }, project: { type: 'string' }, repo: { type: 'string' }, pr: { type: 'number' }, threads: { type: 'boolean' }, path: { type: 'string' }, query: { type: 'object' }, select: { type: 'array', items: { type: 'string' } } }, required: ['host'] }, 'pr-guide': { type: ['boolean', 'object'], description: 'INSTEAD of command: this repo\'s PR guidelines; {title, body} lints a PR text', properties: { title: { type: 'string' }, body: { type: 'string' } } }, 'pr-changes': { type: 'object', description: 'INSTEAD of command: a PR\'s changed files with line ranges, no checkout. {forge: "ado"|"github", org, project, repo, pr, iteration?}', properties: { forge: { type: 'string', enum: ['ado', 'github'] }, org: { type: 'string' }, project: { type: 'string' }, repo: { type: 'string' }, pr: { type: 'number' }, iteration: { type: 'number' } }, required: ['forge', 'pr'] } }, required: [] } }
const TOOL = 'lean_thread'
const MEMORY = 'lean_memory' // the desk's memory tool (memorytool.ts); a thread has lean_remember
const SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['new', 'send', 'wake', 'close', 'park', 'reopen', 'list', 'overview', 'resume', 'start', 'projects', 'project-add', 'project-remove', 'project-private', 'profile', 'goal-set', 'goal-clear', 'approve-push', 'push', 'action-list', 'approve-action', 'allow-writes', 'allow-ask', 'allow-mcp-write', 'revoke-writes', 'revoke-all', 'allow-self-edit', 'allow-rule', 'revoke-self-edit', 'deliver', 'save-draft', 'restart', 'keep', 'keep-going', 'action-cancel', 'withdraw-action', 'find', 'ask', 'report', 'inbox', 'messages', 'dismiss', 'rule', 'set', 'limit', 'budget', 'pr-check', 'schedule'] },
    priority: { type: 'string', enum: ['low', 'normal', 'urgent'], description: 'new: low waits and is parked while the 5h window is hot; urgent starts even above the block line' },
    tN: { type: 'string', description: 'thread id like t3 (every action except new, list, project-*)' },
    message: { type: 'string', description: 'alias of text' },
    text: { type: 'string', description: 'new: the brief; send: the message; restart / reopen / start / wake / resume: NEW instructions for the session it starts (last in its first prompt, wins over the handover; not a separate send); goal-set: the goal; list: closed | all; find: words; ask: the question; inbox: n | unread | #N | notes (newest report rows, never a shell; tN filters)' },
    title: { type: 'string', description: 'new: short title' },
    project: { type: 'string', description: 'new, project-*: a registered project' },
    id: { type: 'string', description: 'approve-action: the id from action-list, only after the USER chose Approve for exactly that request' },
    target: { type: 'object', description: 'allow-writes: the PR (number or URL) or work item (id) the USER named in their own words; the mod refuses without their recorded words. Never a target the user did not write. allow-mcp-write: {mcp: server, hours?: 1-24, default 2}', properties: { pr: { type: ['number', 'string'] }, workitem: { type: ['number', 'string'] }, mcp: { type: 'string' }, hours: { type: 'number' } } },
    file: { type: 'string', description: 'deliver: absolute path of a file in the thread\'s scratch folder, a worktree or the desk reports folder' },
    to: { type: 'string', description: 'deliver: Downloads | Desktop | Documents | a folder under the user\'s home (the mod copies only on the user\'s recorded words, else it returns the question to ask)' },
    name: { type: 'string', description: 'deliver: file name; approve-push, push: the REMOTE branch the user saw in the question (default: the PR\'s branch)' },
    kinds: { type: 'array', items: { type: 'string' }, description: 'allow-writes: narrower list (PR: reply, status, comment, link, update (own PR: title, description); work item: comment, update; {workitem: "new"}: create); allow-mcp-write: the write tool names (none = every write tool of the server)' },
    section: { type: 'string', description: 'report tN: one section of its last report (a heading or part of one), instead of the digest' },
    full: { type: 'boolean', description: 'report tN: the whole last report (reports reach you as a short digest)' },
    verbose: { type: 'boolean', description: 'list: long form (default: one line per open thread)' },
    sha: { type: 'string', description: 'approve-push, push: the full sha the user approved' },
    reason: { type: 'string', description: 'approve-push: why. An expensive model (opus): why sonnet is not enough (required; the request waits for the user\'s Approve)' },
    review: { type: 'object', description: 'new: start a review thread: exactly one of pr, branch, sha (+ base); needs project', properties: { pr: { type: ['number', 'string'] }, branch: { type: 'string' }, sha: { type: 'string' }, base: { type: 'string' } } },
    pr: { type: ['object', 'number', 'string'], description: 'new, set: the PR number or URL the thread is started FOR (new: it then owns it; set: "none" clears). push: open a pull request {title, body?, base?, draft?} after the push', properties: { title: { type: 'string' }, body: { type: 'string' }, base: { type: 'string' }, draft: { type: 'boolean' } } },
    model: { type: 'string', enum: ['haiku', 'sonnet', 'opus'], description: 'default sonnet. Never choose opus yourself: only when the user asked, with a reason' },
    effort: { type: 'string', enum: ['low', 'medium', 'high'], description: 'new/start: default high' },
    path: { type: 'string', description: 'project-add: folder (must exist)' },
    on: { type: 'boolean', description: 'project-private, keep, keep-going: true or false; profile: false removes it; approve-push: true = no green review, the user said so' },
    keep: { type: 'boolean', description: 'new/start: keep mode (follow-ups resume the session until its context passes the limit)' },
    keepGoing: { type: 'boolean', description: 'new/start: the standing order "keep going, no asks"' },
    rules: { type: 'array', items: { type: 'string' }, description: 'new: standing rules of THIS thread (200 characters each): in its first prompt and every restart; see action rule' },
    inherit: { type: ['string', 'boolean'], description: 'new: "tN" (or true with tN): carry that thread\'s rules over, ONLY when the user said so in their own words' },
    workitem: { type: ['number', 'string'], description: 'new, set: the task\'s work item (id or URL; set: "none" clears). The mod also takes WI / PR numbers from the brief and the user\'s prompt and says so' },
    continues: { type: 'string', description: 'new: "tN", the thread this one follows: it inherits its work item and PR (rules only with inherit)' },
    force: { type: 'boolean', description: 'new: a thread for a work item that has one; ONLY when the user said "new thread"' },
    trigger: { type: 'string', description: 'rule: after-commit | after-step | before-push | on-pr-open. schedule: --daily HH:MM | --every 6h | list | pause | resume | run-now | remove' },
    output: { type: 'string', description: 'rule: the path the thread updates at the trigger (~/...)' },
    allowEdit: { type: 'array', items: { type: 'string' }, description: 'ignored' },
    allowCmd: { type: 'array', items: { type: 'string' }, description: 'ignored' },
    needs: { type: 'array', items: { type: 'string' }, description: 'new/start/reopen: MCP servers or plugins this thread needs beyond its project profile' },
    mcp: { type: 'array', items: { type: 'string' }, description: 'profile: MCP servers the project loads' },
    plugins: { type: 'array', items: { type: 'string' }, description: 'profile: plugins the project loads' },
    fill: { type: 'boolean', description: 'profile: add what the threads used' },
    all: { type: 'boolean', description: 'projects: include private ones' },
    confirm: { type: 'boolean', description: 'project-private off: only after the user agreed' },
    kind: { type: 'string', description: 'dismiss tN: the Needs-you item (question | prompt | approval | blocked | stalled | restart | ready | model | action); only after the USER said to' },
    notice: { type: 'string', description: 'dismiss: a top-of-pane notice id, or all; only after the USER said to' },
  },
  required: ['action'],
}


let cwd = ''
// AgentInfo (`$.agent.list()`) names the spawned type `type` (`lean-agent:worker-sonnet`); the other spellings are tolerated,
// then the event's own agent_type. Nothing found = UNRESOLVED: the guard treats it as a reader with no grants (fail closed).
export const UNRESOLVED = 'unresolved'
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')
export const typeOfAgent = (list: any[], id: string, ev?: any): string => {
  const a = (Array.isArray(list) ? list : []).find(x => x?.id === id || x?.agentId === id)
  return str(a?.type) || str(a?.subagentType) || str(a?.agentType) || str(a?.agent_type) || str(ev?.agentType) || str(ev?.agent_type) || UNRESOLVED
}
// a runner's own effort for its ledger rows: the Agent call's (answers.ts), else its agent type's frontmatter; read once per runner
const frontEfforts = new Map<string, string>()
async function runnerEffort($: any, host: any, agentId: string, type?: string): Promise<string> {
  const own = runnerEffortOf(agentId)
  if (own) return own
  const t0 = String(type ?? '')
  const t = /^(worker|reader)-/.test(t0) ? `lean-agent:${t0}` : t0 // (both spellings of an agent type)
  if (!t || t === UNRESOLVED) return ''
  if (!frontEfforts.has(t)) {
    if (frontEfforts.size > 50) frontEfforts.clear()
    frontEfforts.set(t, await agentEffort(host, String($.plugin.root ?? ''), '', t).catch(() => ''))
  }
  return frontEfforts.get(t) ?? ''
}
const shown = new Set<string>()
async function agentType($: any, id?: string, ev?: any): Promise<string | undefined> {
  if (!id) return undefined
  let l: any[] = []
  try {
    l = (await $.agent.list()) as any[]
  } catch {
    /* an unreadable list leaves the type unresolved */
  }
  const t = typeOfAgent(l, id, ev)
  if (!shown.has(`${id}\0${t}`)) {
    shown.size > 500 && shown.clear()
    shown.add(`${id}\0${t}`) // once per agent: the fields the guard sees, names only (debug log, for a report)
    const a: any = (Array.isArray(l) ? l : []).find(x => x?.id === id || x?.agentId === id)
    try {
      $.ui.log(`lean-agent: agent fields ${JSON.stringify({ resolved: t, id, listed: !!a, type: a?.type, subagentType: a?.subagentType, agentType: a?.agentType, name: a?.name, keys: a ? Object.keys(a) : [], event: Object.keys(ev ?? {}), event_agent_type: ev?.agent_type ?? ev?.agentType })}`, { to: 'debug' })
    } catch {
      /* no debug log */
    }
  }
  return t
}

let paneRegistered = false // registerPane ran in this session (the selftest's pane row)
// what the runtime selftest (selftest.ts) needs from this session: the id, the version, the lean tools it registered and the ones a desk must have
// (the desk-only variables of leantools.ts DESK_ENV, read from the desk's own process by literal name: the Host reads only HOME)
const selftestEnv = async ($: any): Promise<SelftestEnv> => {
  const get = (v: Promise<unknown>) => Promise.resolve(v).then(x => (typeof x === 'string' ? x : undefined), () => undefined)
  const processEnv = {
    CLAUDE_CODE_DISABLE_EXPLORE_PLAN_AGENTS: await get($.env.get('CLAUDE_CODE_DISABLE_EXPLORE_PLAN_AGENTS')),
    CLAUDE_CODE_DISABLE_BUNDLED_SKILLS: await get($.env.get('CLAUDE_CODE_DISABLE_BUNDLED_SKILLS')),
    CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: await get($.env.get('CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS')),
    CLAUDE_CODE_DISABLE_ADVISOR_TOOL: await get($.env.get('CLAUDE_CODE_DISABLE_ADVISOR_TOOL')),
  }
  return { root: String($.plugin.root), version: VERSION, sid: lastSid, deskTools: [...seenSpecs.keys()], expectedTools: [TOOL, DOCTOR, SCRIPT_SPEC.name, CONFIG, MEMORY], pane: paneRegistered ? 'registered' : 'none', processEnv }
}
let inTurn = false // a main-thread turn is running: the snapshot and the restart checkpoint are written at its END only, never in the middle
let turnStartedAt = 0
let lastEnd = '' // the turn end last handled (tokens@time): session.measure and turn.complete both reach it, once is enough
let lastTokens: number | null = null // the context size of the last session.measure of this thread

// The hard stop at the context limit (contextstop.ts): set at a turn end over the limit or by the tool.call check; cleared when the size is
// under the limit again (compaction) or the limit was raised. `stopCheck` answers every tool call of the thread's own main loop.
let stopped: { sid: string; tokens: number; limit: number } | null = null
let mainCalls = 0
const STOP_EVERY = 10 // tool calls between two size checks of a running turn
const stopChecked = new WeakMap<object, { deny: string } | null>() // one call can pass two of the tool.call handlers: it is judged (and counted, logged) once
async function stopCheck($: any, e: any): Promise<{ deny: string } | null> {
  if (role.kind !== 'thread' || e?.agentId) return null
  if (e && typeof e === 'object' && stopChecked.has(e)) return stopChecked.get(e)!
  const r = await stopCheckOnce($, e)
  if (e && typeof e === 'object') stopChecked.set(e, r)
  return r
}
async function stopCheckOnce($: any, e: any): Promise<{ deny: string } | null> {
  const id = role.kind === 'thread' ? role.id : ''
  try {
    const host = hostOf($)
    if (!stopped && ++mainCalls % STOP_EVERY === 0) {
      const tokens = Number((await bounded($, Promise.resolve($.session.usage()), 'session.usage').catch(() => null))?.context?.tokens)
      const limit = (await threadLimitsFor(host, id)).limit
      if (Number.isFinite(tokens) && tokens >= limit) {
        const sid = lastSid || String(await bounded($, Promise.resolve($.session.id()), 'session.id').catch(() => ''))
        lastTokens = tokens
        stopped = { sid, tokens, limit }
        await hardStop(host, id, { sid, tokens, limit, since: turnStartedAt, tasks: currentTasks() })
      }
    }
    if (!stopped) return null
    const limit = (await threadLimitsFor(host, id)).limit
    if (stopped.tokens < limit) {
      stopped = null // the limit was raised above the size
      return null
    }
    const st = { ...stopped, tokens: lastTokens ?? stopped.tokens, limit }
    const r = await stopGate(host, id, st, e)
    if (r) await logRefusal(host, { role: 'thread', rule: STOP_RULE, text: r.deny, tool: String(e.tool ?? ''), thread: id, version: VERSION })
    return r
  } catch {
    return null // a failing check never blocks a tool
  }
}

// A thread's turn end, by script (no model turn): the context size record, the plan-window snapshot, the state snapshot and, over the
// context limit with work left, the checkpoint the desk's timer restarts from (autorestart.ts). Observes only; every failure is silent.
// No engine call of its own (session.measure hands it the figures it already read): turn.complete uses the last measured size.
// The context breakdown of a turn end (ctxparts.ts): `full` (the token-count API per tool and memory file) once per session at its first turn end,
// `summary` (local estimates, no request) at every later one; recorded in the thread's folder. A failed full count is tried once more.
// The warn line (scratchnotes.ts): the current size is the engine's own figure (`$.session.usage()` costs nothing), asked until the line was said.
async function warnNote($: any, host: Host, addedChars = 0): Promise<string | null> {
  try {
    if (role.kind !== 'thread' || stopped) return null
    const sid = lastSid || String(await bounded($, Promise.resolve($.session.id()), 'session.id').catch(() => ''))
    if (!sid || warnedAlready(sid)) return null
    const u = Number((await bounded($, Promise.resolve($.session.usage()), 'session.usage').catch(() => null))?.context?.tokens)
    const base = Number.isFinite(u) ? u : lastTokens
    // the engine's figure does not hold THIS result yet: one result that jumps over the warn level (two reviewer passes, a diff) says so in its own reply
    const tokens = typeof base === 'number' ? base + Math.ceil(Math.max(0, addedChars) / 4) : base
    const limits = await threadLimitsFor(host, role.id)
    const line = takeWarn(sid, tokens, limits) // at the warn level and again at 90% of the limit
    if (!line) return null
    if (role.kind === 'thread') await noteWarn(host, role.id, sid) // the time of the warn line: the checkpoint wants notes newer than it
    const what = await sessionBreakdown(host, await homeDir(host), sid, tokens, limits.limit) // what fills it, by script from the transcript (1.0.27)
    return what ? `${line}. What fills it: ${what}` : line
  } catch {
    return null
  }
}
const partsTries = new Map<string, number>()
const partsFull = new Set<string>()
async function noteParts($: any, host: Host, id: string, sid: string): Promise<void> {
  try {
    if (!sid) return
    const first = !partsFull.has(sid) && (partsTries.get(sid) ?? 0) < 2
    if (first) partsTries.set(sid, (partsTries.get(sid) ?? 0) + 1)
    const ask = async (d: 'full' | 'summary') => partsOf((await bounded($, Promise.resolve($.session.usage({ breakdown: d })), 'session.usage breakdown', 20_000).catch(() => null))?.context?.breakdown, d === 'full')
    let p = first ? await ask('full') : null
    if (p) { if (partsFull.size >= 200) partsFull.clear(); partsFull.add(sid) }
    p ??= await ask('summary')
    if (!p) return
    // the engine counts every skill it has; the model reads the listing the mod rewrote: the fixed part uses what was really carried
    // (the Messages row is the real total minus the estimates, so it grows by the same amount)
    const read = skillsCarried()
    if (read > 0 && p.skills > read) {
      const d = p.skills - read
      p = { ...p, skills: read, fixed: p.fixed - d, messages: p.messages + d, skillsEngine: p.skills }
    }
    await recordParts(host, id, sid, { parts: p })
    if (p.full) await attachParts(host, id, p) // the start reply's "fixed base" reads it from base.json
  } catch {
    /* no breakdown: the first request stays "first request" */
  }
}
// The last assistant text of the turn that just ended, when NOTHING came after it (no tool call): the final message of the transcript tail is an assistant text.
// null = unknown or a tool call came last (continuepending.ts then records no "next:" continue).
async function lastTextOf($: any): Promise<string | null> {
  try {
    const m: any = await bounded($, Promise.resolve($.session.messages({ last: 3 })), 'session.messages', 5_000)
    const last = Array.isArray(m) ? m[m.length - 1] : null
    return last && last.role === 'assistant' && typeof last.text === 'string' && last.text.trim() ? last.text : null
  } catch {
    return null
  }
}
async function threadEnd(host: Host, id: string, tokensIn: unknown, sid: string, after?: () => Promise<void>, text?: () => Promise<string | null>): Promise<void> {
  try {
    const tokens = typeof tokensIn === 'number' && Number.isFinite(tokensIn) ? tokensIn : null
    const key = `${sid}:${tokens}@${Math.floor((await host.clock.now()) / 5_000)}`
    if (lastEnd === key) return
    lastEnd = key
    const out = await threadTurnEnd(host, id, { sid, tokens, since: turnStartedAt, tasks: currentTasks() })
    if (out.stop !== undefined) stopped = out.stop ? { sid, ...out.stop } : null // at or over the limit: the hard stop applies from now on
    const lastText = text ? await text() : null
    await noteSynthAtTurnEnd(host, await homeDir(host), id, { lastText, since: turnStartedAt }) // no assistant text, a tool result came last: a short line for the list (synthline.ts, display only)
    const human = humanTurn
    humanTurn = false
    await noteTurnEnd(host, id, { sid, since: turnStartedAt, lastText, tasks: currentTasks(), human }) // an open task / "next:" at the end of a turn / keep-going: the desk's timer continues it by script
    if (after) await after() // (last: the breakdown may take a few seconds, the state and the stop must not wait for it)
  } catch {
    /* the next turn end tries again */
  }
}

// the desk's 10 s tick (exported for the specs): finished threads, queued messages, unread reports
export async function deskSweep($: any, host2: Host): Promise<void> {
  await ensureGitHooksSoon(host2).catch(() => undefined) // watch: projects.json may change behind the mod's back (at most once a minute: it spawns mkdir and chmod)
  // a thread whose last report is done and whose turn has ended is finished as a session (its process stopped; the next message
  // starts a new session with the handover); before the wake sweep, which would otherwise find it idle
  for (const id of await sweepFinished(host2, id => leanThread(host2, $.plugin.root, { action: 'finish', tN: id })).catch(() => [] as string[])) $.ui.notify(finishedText(id), { key: `lean-finished-${id}` })
  await sweep(host2, id => leanThread(host2, $.plugin.root, { action: 'wake', tN: id }))
  const n = (await unreadReports(host2)).recs.length
  if (n && n !== notified) $.ui.notify(`${n} unread report(s) from threads`, { key: 'lean-reports' })
  notified = n
  // an idle desk gets ONE turn for a question or a done/blocked report (config desk.autoRelay, default on)
  if (n && (await readConfig(host2, await homeDir(host2))).desk?.autoRelay !== false) {
    const now = await host2.clock.now()
    const busy = busySince > 0 && now - busySince < BUSY_MAX_MS
    const sent = await relayReports(host2, { busy, last: lastRelay, submit: text => $.prompt.submit({ text }) })
    if (sent) lastRelay = now
  }
}

// one desk compaction attempt (the 30 s timer, and the end of a desk turn after a veto or failure)
async function compactDesk($: any, host2: Host): Promise<string> {
  const now = await host2.clock.now()
  // the model's real window (the engine's own figure, free): the desk's limit is never more than 90% of it (deskcompact.ts effectiveLimit)
  noteWindow((await bounded($, Promise.resolve($.session.usage()), 'session.usage').catch(() => null))?.context?.window)
  const out = await deskTick(host2, {
    notify: text => $.ui.notify(text, { key: 'lean-desk-over-limit' }), // (warn mode: ONE toast when the context first crosses the limit)
    // (the engine's own figure only before this session's first request: right after a compaction it may still be the old one)
    tokens: async () => contextSize() || (hasUsage() ? 0 : Number((await $.session.usage())?.context?.tokens) || 0),
    busy: () => busySince > 0 && now - busySince < BUSY_MAX_MS,
    compact: async instructions => $.session.compact({ instructions }), // (an engine without it, or a turn that started, rejects: the handover file)
    // (the engine runs every session.compact hook but the calling plugin's own, checked live: the notes are written here)
    notes: async () => {
      const m: any = await $.session.messages({ last: 6 })
      await writeCompactNotes(host2, role, Array.isArray(m) ? m : [])
    },
    recent: () => recentUser($),
    sid: () => lastSid,
    status: text => $.ui.status(text),
    reset: forgetContext,
  })
  if (out !== 'quiet') $.ui.log(`lean-agent: desk context: ${out}`, { to: 'debug' })
  return out
}

// a worker's reply ends with LEAN-FEEDBACK: gaps and memory go to the files, the thread's own turn is unchanged
// a failed tool call that says the tool is not available to this session or worker (refusals.ts missingWhat): recorded as kind missing-tool
async function noteMissingTool(host: Host, gctx: any, rname: string, e: any, text: string): Promise<void> {
  if (role.kind === 'desk') await noteToolsLost(host, { text, session: lastSid, how: 'tool.call result' }) // (toolslost.ts: a no-op unless it is the "removed from this session" sentence)
  const what = missingWhat(String(e.tool ?? ''), text)
  if (!what) return
  const job = e.agentId ? await workerJob(host, gctx) : undefined
  await logMissingTool(host, { role: rname, what, job, thread: role.kind === 'thread' ? role.id : undefined, agent: gctx.agentType, version: VERSION })
}
// the answer lines of a worker that stopped at its limit: `split:`, `missing:`, `refused:` (the job type is the one in the brief)
async function noteWorkerLines(host: Host, thread: string, agent: string | undefined, e: any, text: string): Promise<void> {
  const job = jobOf(e.prompt) ?? undefined
  for (const l of workerLines(text)) await logMissingTool(host, { role: 'worker', what: l, job, thread, agent, version: VERSION })
}
const texts = (v: any): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(texts) : v && typeof v === 'object' ? Object.values(v).flatMap(texts) : [])
async function feedbackOf(host: Host, e: any, r: any): Promise<void> {
  if (e.agentId || (e.tool !== 'Agent' && e.tool !== 'Task') || r?.deny !== undefined) return
  const fb = parseFeedback(texts(r?.result).join('\n'))
  if (!fb) return
  let project: string | undefined
  if (role.kind === 'thread') project = (await readJson<{ project?: string }>(host, `${threadsDir(await homeDir(host))}/${role.id}/thread.json`, {})).project
  await applyFeedback(host, { thread: role.kind === 'thread' ? role.id : undefined, project, agent: String(e.subagent_type ?? e.agent ?? '') || undefined, version: VERSION }, fb)
}

// one failing step is reported (status line + debug log) and never stops the next one
// (a step that hangs is given up after 5 s and counts as failed; the queue goes on)
async function soft($: any, label: string, fn: () => Promise<unknown>): Promise<boolean> {
  const fs0 = fsCount()
  try {
    await bounded($, Promise.resolve().then(fn), label)
    noteOps(label, fsCount() - fs0)
    return true
  } catch (err) {
    noteOps(label, fsCount() - fs0)
    const msg = `lean-agent: ${label} failed: ${String((err as Error)?.message ?? err).slice(0, 120)}`
    try {
      $.ui.status(msg)
    } catch {
      /* no status line */
    }
    try {
      $.ui.log(msg, { to: 'debug' })
    } catch {
      /* no debug log */
    }
    return false
  }
}

// the engine replaces a tool registered again under the same name, so a repeat is harmless; `registered` only saves the call
// the specs this session registered (lean_doctor overhead measures them: what a request carries for lean-agent's own tools)
const seenSpecs = new Map<string, any>()
async function registerOnce($: any, spec: any): Promise<void> {
  if (registered.has(spec.name)) return
  await $.tool.register(spec as any)
  registered.add(spec.name)
  seenSpecs.set(spec.name, spec)
}

// thread side of the usage-limit resume: the exhausted rate-limit windows give the reset (limitFromUsage); the record is kept as it is
// when it is already there for the same reset (it may carry the "already resumed" mark)
async function noteLimit($: any, id: string): Promise<void> {
  const host = hostOf($)
  const now = await host.clock.now()
  const resetAt = limitFromUsage(await $.session.usage(), now)
  if (!resetAt || !lastSid) return
  const home = await homeDir(host)
  const old = await readLimit(host, home, id)
  if (old && sameReset(resetAt, old.resetAt)) {
    // the same reset, whatever the seconds: its "already resumed" mark stays (only a changed session id is followed)
    if (old.sid !== lastSid) await writeLimit(host, home, id, { ...old, sid: lastSid })
    return
  }
  await writeLimit(host, home, id, { resetAt, seenAt: now, source: 'mod', sid: lastSid })
}

// every timer asks the CURRENT role, so a stray tick after a role change does nothing
function every($: any, ms: number, want: Role['kind'] | Role['kind'][], what: string, fn: (host: Host) => Promise<void>): void {
  const label = `timer ${ms / 1000}s #${timers.length}` // (named in the mod's error log: which tick threw or ran long; `what` says what it does: docs/timers.md)
  const t = $.clock.every(ms, async () => {
    if (!([] as Role['kind'][]).concat(want).includes(role.kind)) return
    await timed(boundaryEnv(), $, label, async () => {
      try {
        if (role.kind === 'desk' && (await retiredInfo(hostOf($), lastSid))) return // a newer desk took over (desk.json names it): this one's relays, chaser, restarts, stall and budget alerts stop (deskauto.ts)
        await fn(hostOf($))
      } catch (err) {
        await recordMod(hostOf($), { kind: 'error', sid: lastSid || modSession, event: label, what: `${label} = ${what}`, err, version: VERSION }).catch(() => undefined) // the next tick tries again
      }
    }, what)
  })
  if (t?.cancel) timers.push(() => t.cancel())
}

// The work of a session start that is O(worktrees) or O(files) (the learned rules copied into every worktree of the project, the pruning of old heartbeat files) runs AFTER the hook has
// answered (1.0.43: the start's budget is 300 ms; the thread's rules sync was 284 directory listings, the heartbeat prune up to 200 file reads). Never awaited by the hook: the first prompt
// waits for it (3 s at most) because its notes go with that prompt; a spec awaits `settleStart()`.
// (afterstart.ts: the queue is drained by the first event after the hook answered: the 1 s loop tick, the first prompt)

// what only this process knows and the doctor check (a background job, 1.0.43) prints: the running code's version, the hooks seen, the skill listing, the job line of the pane
const sessionFacts = () => ({ version: VERSION, seen: seenNames(), skill: skillStat(), jobLine: jobHealth() })

// All role-dependent setup, idempotent: the same role again does nothing; a changed role stops the old role's
// timers and sets the new one up. Tools registered for an earlier role stay (their handlers refuse by role).
// Returns session context lines (stale learned rules).
export async function applyRole($: any, host: Host, newRole: Role): Promise<string[]> {
  const key = roleKey(newRole)
  role = newRole
  if (key === applied) return []
  if (key !== attempted) {
    stopTimers()
    notified = 0
    attempted = key
    tries = 0
    done.clear()
  }
  applied = key
  const ctx: string[] = []
  let ok = true
  // a step that succeeded for this role is never repeated; a failed one is retried at the next check
  const step = async (label: string, fn: () => Promise<unknown>) => {
    if (done.has(label)) return
    const t0 = Date.now()
    const good = await soft($, label, fn)
    phaseDone(`step:${label}`, Date.now() - t0) // (startup.ts: how long each step of the role setup took; under 50 ms is not kept)
    if (good) done.add(label)
    else ok = false
  }
  if (newRole.kind === 'thread') {
    const tid = newRole.id
    await step('thread tools', async () => {
      // (lean_profile, lean_rules, lean_compare and lean_worktree are used in one kind of run only: behind ToolSearch, so they add nothing to a thread's first turn)
      // a lite thread (haiku / low, one-step brief: firstrequest.ts, config threads.liteSetup) also finds lean_review, lean_script, lean_goal and lean_remember behind ToolSearch
      const small = await readJson<{ lite?: unknown; model?: unknown; effort?: unknown }>(host, `${threadsDir(await homeDir(host))}/${tid}/thread.json`, {}).then(async t => liteHolds(t, await readLiteSetup(host)), () => false)
      const lazy = (name: string) => small && LITE_DEFERRED_TOOLS.includes(name)
      for (const t of THREAD_TOOLS) await registerOnce($, { ...t, isDeferred: DEFERRED_THREAD_TOOLS.has(t.name) || lazy(t.name) })
      await registerOnce($, { ...SCRIPT_SPEC, isDeferred: lazy(SCRIPT_SPEC.name) })
      await registerOnce($, { ...RUN_SPEC, isDeferred: false } as any)
    })
    // what this thread was started with: its profile (tool.describe defers the MCP servers outside it), model and effort (ledger rows)
    await step('thread profile', async () => {
      const home = await homeDir(host)
      loaded = await readLoaded(host, home, tid)
      const t = await readJson<{ model?: unknown; effort?: unknown }>(host, `${threadsDir(home)}/${tid}/thread.json`, {})
      started = { ...(typeof t.model === 'string' ? { model: t.model } : {}), ...(typeof t.effort === 'string' ? { effort: t.effort } : {}) }
    })
  } else {
    loaded = null
    started = {}
  }
  await step('0.45 migration check', () => autoMigrate(host, $.plugin.root)) // leftover 0.45 service: unloaded at once, then the idempotent migrate
  // (1.0.43: after the hook answered, 30 reads and 3 processes of the 300 ms start; a thread is started by the desk, which makes the wrappers ready first: threads.ts startSession)
  if (newRole.kind === 'desk' || newRole.kind === 'thread') afterStart('git hooks', () => ensureGitHooks(host))
  if (newRole.kind === 'desk') {
    await step('desk tools', async () => {
      await registerOnce($, {
        name: TOOL,
        description:
          'Manage lean-agent threads (the thread skill has the flow): new, send, wake, close, park, reopen, list, overview (the pane as tables; show its answer as it is), resume, start, restart (only on the user\'s request), keep, keep-going (tN on|off: when the user says "keep going / no asks"); action-cancel (id: a reply held 30 s before sending); withdraw-action (id, text = the user\'s reason: a request still waiting leaves unsent and its thread is told; use it when the user rejected the idea in chat); projects (list), project-add, project-remove, project-private, profile; goal-set, goal-clear; approve-push (tN + full sha, only after the user said yes to that sha and branch) then push (the desk pushes, optional pr {title}; a thread never pushes); action-list then approve-action (id, after the user\'s Approve): the desk sends a thread\'s remote write; allow-writes / revoke-writes (approval in advance, only on the user\'s own recorded words), revoke-all (every approval, only on the user\'s typed "revoke all approvals"; action-list lists them), pr-check (tN: read-only check of its PR, runs as a job) and allow-ask (tN, target: returns the question to ask with AskUserQuestion: their Allow answer is the written yes); allow-mcp-write (tN, target {mcp: server}: the same question for a worker\'s MCP write: when the thread reports blocked with need: allow-mcp-write; only their Allow signs it); allow-self-edit / revoke-self-edit (tN: a thread whose worker call the classifier denied may edit its own worktree, only on the user\'s recorded words naming it); deliver (tN, file, to Downloads | Desktop | Documents | a folder, name?: a file for the user\'s folder); rule (tN, text, on? false = off, trigger?, output?: a standing rule of ONE thread, kept across restarts; `new` takes `rules`); find, ask, report, messages (tN: the last messages sent to it with state queued / delivered / consumed and age, no model), dismiss. A send answers with the message id and state ("m3: queued, not read yet"); a send to a running thread is only queued, read at its next tool call, and the mod wakes or restarts it by script when it stays unread (never send the same text again).',
        inputSchema: SCHEMA,
        isDeferred: false,
      } as any)
      await registerOnce($, {
        name: DOCTOR,
        description: 'lean-agent doctor (the doctor skill): check (read-only), fix, migrate, stats (computed here, never read the ledger yourself), summary ("what is using my budget": a ranked answer, first line then stop), compare, export (one anonymised feedback file; never posts), mcp-env (a NON-secret variable of an MCP server), mcp (read-only: every configured MCP server, where the desk and a thread see it, connectors, next steps), dismiss-old-desk, refusals, context, overhead, handover, memory (per scope: items, tokens, what the last sessions got, over budget), budget-reset (the all-time usage tokens start again now), worktrees (read-only: which worktrees are safe to prune), prune-worktrees (removes the safe ones; only when the user\'s own typed words ask for it), cleanup (read-only: what the automatic ~/.lean-agent cleanup would remove, what is protected), cleanup-run (one pass now; only when the user typed "cleanup now"), selftest (read-only runtime check of the features after an update; one small probe thread costs tokens; run it when the user says "run the selftest"). Heavy steps (worktrees, prune-worktrees, cleanup, cleanup-run, selftest, export) start a background job and answer at once; job [name: jXX] shows its progress and result.',
        inputSchema: DOCTOR_SCHEMA,
        isDeferred: false,
      } as any)
      await registerOnce($, { ...SCRIPT_SPEC, isDeferred: false })
      await registerOnce($, { ...CONFIG_SPEC, isDeferred: false })
      await registerOnce($, { ...MEMORY_SPEC, isDeferred: false } as any)
    })
    await step('desk timers', async () => {
      setThreadSender((sid, text) => $.session.send({ to: { sessionId: sid }, text })) // desk -> thread, direct (deliver-to-thread.ts)
      // (same 10 s timer: the sweep, then) a message sent straight to a thread's session that started no turn within threads.answerWaitSeconds: the thread is
      // restarted by script with the message (one notice); an open question unanswered for threads.waitReminderMinutes comes back once (deliver-to-thread.ts)
      every($, 10_000, 'desk', 'delivery sweep', async host2 => {
        await deskSweep($, host2).catch(() => undefined)
        const notes = await deliveryTick(host2, { agents: async () => (await listAgentsCached(host2)) as any, restart: (id, why, rewind) => leanThread(host2, $.plugin.root, { action: 'answer-restart', tN: id, reason: why, rewind }) })
        for (const n of notes) {
          if (n.toast) $.ui.notify(n.text, { key: `lean-delivery-${n.id}` })
          pending.push(`[lean-agent] ${n.text}`)
        }
        // an approval still open after threads.approvalNoticeMinutes (default 2): the desk is told once, naming it (approvaltick.ts)
        for (const text of await approvalTick(host2).catch(() => [] as string[])) {
          $.ui.notify(text, { key: `lean-approval-${text.slice(0, 20)}` })
          pending.push(`[lean-agent] ${text}`)
        }
      })
      // the runtime selftest (selftest.ts, docs/selftest.md): by itself once per version (2 minutes after the desk started, only when no turn runs); a probe thread it
      // runs as a BACKGROUND JOB (bgjob.ts, jobwork.ts): this timer only asks "is it due" (a few small reads, once per version) and starts the job; the checks and the wait for the probe
      // thread's answer (5 minutes at most) happen in the job process, never in the desk. A failure is ONE notice (the job's finish); nothing is blocked.
      const deskUpAt = (await $.clock.now()) || Date.now()
      every($, 10_000, 'desk', 'selftest start', async host2 => {
        const now = await host2.clock.now()
        if (!(await autoDue(host2, { version: VERSION, sinceStartMs: now - deskUpAt, idle: !inTurn && !(busySince > 0 && now - busySince < BUSY_MAX_MS) }))) return
        await askJob(host2, { root: String($.plugin.root), version: VERSION, kind: 'selftest', args: { root: String($.plugin.root), version: VERSION, env: await selftestEnv($), auto: true }, key: 'auto', reuse: false, backoffMs: 3_600_000 })
      })
      // a turn that ended with "next: ..." (or any turn end of a keep-going thread) is continued by script after threads.continueSeconds (continuepending.ts)
      every($, 10_000, 'desk', 'continue pending', async host2 => {
        const notes = await continueTick(host2, { agents: async () => (await listAgentsCached(host2)) as any, send: (id, text) => leanThread(host2, $.plugin.root, { action: 'send', tN: id, text, internal: true }) }) // (a send of the mod itself: never reopens a closed thread)
        for (const n of notes) {
          $.ui.notify(n.text, { key: `lean-continue-${n.id}` })
          pending.push(`[lean-agent] ${n.text}`)
        }
      })
      // a covered reply held for actions.holdSeconds (sendhold.ts): sent when its window ends or the user pressed Send now; a thread that is no longer open sends nothing
      every($, 5_000, 'desk', 'held replies', async host2 => {
        setOutcomeTeller((thread, text) => leanThread(host2, $.plugin.root, { action: 'send', tN: thread, text, internal: true }).then(() => undefined)) // (1.0.41) a released hold sends under a grant: the thread is told the outcome
        const notes = await holdsTick(host2, { run: async id => (await runStanding(host2, id)) ?? (await runGranted(host2, id)) ?? (await runOwnPr(host2, id)), sent: id => usedStrict(host2, id), tell: (thread, text) => leanThread(host2, $.plugin.root, { action: 'send', tN: thread, text, internal: true }).then(() => undefined) })
        for (const n of notes) {
          $.ui.notify(n.text, { key: `lean-hold-${n.id}` })
          pending.push(`[lean-agent] ${n.text}`)
        }
      })
      // the chaser: a goal untouched for an hour gets one status message to its open thread
      every($, 60_000, 'desk', 'goal chaser', async host2 => void (await chase(host2, (id, text) => leanThread(host2, $.plugin.root, { action: 'send', tN: id, text, internal: true }))))
      // usage limit: a thread blocked by it is resumed once, two minutes after the reset (docs/usage-limit-resume.md; config desk.autoResume)
      every($, 60_000, 'desk', 'usage-limit resume', async host2 => {
        const did = await limitTick(host2, {
          agents: async () => (await listAgentsCached(host2)) as any,
          logs: async row => {
            const r = await host2.process.run(['claude', 'logs', row.id || row.sid.slice(0, 8)], { timeoutMs: 20_000 })
            return r.exitCode === 0 ? r.stdout.slice(-20_000) : null
          },
          resume: id => leanThread(host2, $.plugin.root, { action: 'limit-resume', tN: id }),
        })
        for (const line of did) $.ui.log(`lean-agent: ${line}`, { to: 'debug' })
        // threads a machine restart killed (failed, no process, last sign of life before the boot) are resumed by script: one desk line (bootresume.ts, config threads.bootResume)
        for (const n of await bootTick(host2, { agents: async () => (await listAgentsCached(host2)) as any, resume: id => leanThread(host2, $.plugin.root, { action: 'boot-resume', tN: id }) })) {
          $.ui.notify(n.text, { key: `lean-bootresume-${n.id}` })
          pending.push(`[lean-agent] ${n.text}`)
        }
      })
      // the desk's own context: idle and over config desk.contextLimit (default 200000, at most 90% of the model window; the handover is written from 80%) it compacts itself (fixed instructions); a veto or a
      // failure is recorded with its reason and tried again when the turn ends; when it is not possible the mod writes desk/handover.md
      // and says so in the status line (deskcompact.ts)
      every($, 30_000, 'desk', 'desk compaction', async host2 => void (await compactDesk($, host2)))
      // a stale parent guide that reappears while the desk runs: stat only, guardParents runs when something changed
      every($, 30_000, 'desk', 'parent-guide guard', async host2 => {
        for (const line of await guardTick(host2)) $.ui.log(`lean-agent: ${line}`, { to: 'debug' })
      })
      // scheduled sends: due lines of scheduled.jsonl go to their thread while the desk runs
      every($, 30_000, 'desk', 'scheduled sends', async host2 => void (await runSchedule(host2, (id, text) => leanThread(host2, $.plugin.root, { action: 'send', tN: id, text, internal: true }))))
      // a thread over its context limit (checkpointed at its turn end, autorestart.ts) is restarted by script once its session has been idle
      // 20 s: a notice for the desk's next prompt and a toast, no desk model turn (config threads.autoRestart, default on)
      every($, 30_000, 'desk', 'thread auto-restart', async host2 => {
        const notes = await autoRestartTick(host2, { agents: async () => (await listAgentsCached(host2)) as any, restart: (id, why, force) => leanThread(host2, $.plugin.root, { action: 'auto-restart', tN: id, reason: why, force }) })
        for (const n of notes) {
          $.ui.notify(n.text, { key: `lean-autorestart-${n.id}` })
          pending.push(`[lean-agent] ${n.text}`)
        }
      })
      // a session a restart by script started that made no model request / tool call within threads.firstTurnSeconds (default 90): ONE internal kick with its instruction, then ONE desk
      // alert with the reason line (firstturn.ts; the kick counts in the shared nudge counter)
      every($, 10_000, 'desk', 'first-turn watch', async host2 => {
        const notes = await firstTurnTick(host2, { agents: async () => (await listAgentsCached(host2)) as any, send: (id, text) => leanThread(host2, $.plugin.root, { action: 'send', tN: id, text, internal: true }) })
        for (const n of notes) {
          $.ui.notify(n.text, { key: `lean-firstturn-${n.id}` })
          pending.push(`[lean-agent] ${n.text}`)
        }
      })
      // threads that run an older plugin than the installed one (threads.restartOlder = auto): the idle ones are restarted from their handover, once per thread
      // per installed version, never in the first 2 minutes after an update; ONE notice for the batch (olderrestart.ts)
      every($, 30_000, 'desk', 'older-version restart', async host2 => {
        const notes = await olderTick(host2, $.plugin.root, olderDeps(host2, $.plugin.root))
        for (const n of notes) {
          $.ui.notify(n.text, { key: 'lean-restart-older' })
          pending.push(`[lean-agent] ${n.text}`)
        }
      })
      // a thread that called lean_run {checkpoint} (or announced / asked for a restart) is restarted by script 10 s after its turn ended, with its `next` as the
      // last instruction of the fresh session (checkpoint.ts): one desk line, no desk model turn
      every($, 10_000, 'desk', 'checkpoint restart', async host2 => {
        const notes = await checkpointTick(host2, { agents: async () => (await listAgentsCached(host2)) as any, restart: (id, why, force, text) => leanThread(host2, $.plugin.root, { action: 'auto-restart', tN: id, reason: why, force, text }) })
        for (const n of notes) {
          $.ui.notify(n.text, { key: `lean-checkpoint-${n.id}` })
          pending.push(`[lean-agent] ${n.text}`)
        }
      })
      // a model / effort stored with `lean_thread set tN model|effort` is applied by ONE restart from the handover once the thread's session is idle (modelnext.ts)
      every($, 15_000, 'desk', 'model change', async host2 => {
        const notes = await modelChangeTick(host2, await homeDir(host2), { agents: async () => (await listAgentsCached(host2)) as any, restart: (id, why) => leanThread(host2, $.plugin.root, { action: 'auto-restart', tN: id, reason: why }) })
        for (const n of notes) {
          $.ui.notify(n.text, { key: `lean-modelnext-${n.id}` })
          pending.push(`[lean-agent] ${n.text}`)
        }
      })
      // a thread whose session is alive and working but made no tool call and no report for threads.stallMinutes (stall.ts): ONE notice + toast per
      // stall; threads.stallRestart restarts it by script
      // threads that cannot run because the login does not work (turnreason.ts, authwatch.ts): ONE alert, the notice stays until a model call works again; then they are restarted once
      every($, 15_000, 'desk', 'login watch', async host2 => {
        const notes = await authTick(host2, { restart: (id, why) => leanThread(host2, $.plugin.root, { action: 'auto-restart', tN: id, reason: why, force: true }) })
        for (const n of notes) {
          $.ui.notify(n.text, { key: 'lean-auth-login' })
          pending.push(`[lean-agent] ${n.text}`)
        }
      })
      // the Azure DevOps login (azlogin.ts, 1.0.36): ONE alert when a token request failed with an expired login, the threads waiting on it, ONE "az works again: continue" each when a token works
      every($, 30_000, 'desk', 'az login watch', async host2 => {
        const notes = await azTick(host2, { send: (id, text) => leanThread(host2, $.plugin.root, { action: 'send', tN: id, text, internal: true }), probe: () => azureToken(host2) })
        for (const n of notes) {
          $.ui.notify(n.text, { key: 'lean-az-login' })
          pending.push(`[lean-agent] ${n.text}`)
        }
      })
      every($, 30_000, 'desk', 'stall watch', async host2 => {
        const notes = await stallTick(host2, { agents: async () => (await listAgentsCached(host2)) as any, restart: (id, why) => leanThread(host2, $.plugin.root, { action: 'stall-restart', tN: id, reason: why, force: true }) })
        for (const n of notes) {
          $.ui.notify(n.text, { key: `lean-stall-${n.id}` })
          pending.push(`[lean-agent] ${n.text}`)
        }
      })
      // the plan windows (desk/windows.json, written by the sessions' mods): a notice at 80 % and at 90 %, once per window, naming the
      // threads working now (windows.ts)
      every($, 60_000, 'desk', 'plan windows', async host2 => {
        const lines = await windowTick(host2, {
          working: async () => {
            const home = await homeDir(host2)
            const rows = (await listAgentsCached(host2)) ?? []
            const ids = (await liveNames(host2, home)).map(x => x.name).filter(n => /^t\d+$/.test(n))
            const out: string[] = []
            for (const id of ids) {
              const t = await readJson<{ sid?: string } | null>(host2, `${threadsDir(home)}/${id}/thread.json`, null)
              const row = t?.sid ? rows.find(a => a.sid === t.sid) : undefined
              if (row && row.state === 'working') out.push(id)
            }
            return out
          },
        })
        for (const text of lines) {
          $.ui.notify(text, { key: `lean-window-${text.slice(0, 2)}` })
          pending.push(`[lean-agent] ${text}`)
        }
      })
      // the automatic cleanup of ~/.lean-agent (cleanup.ts, docs/cleanup.md): checked every 10 minutes (the first check 10 minutes after the desk started, never
      // at the session start), a pass at most once per 24 h; the first pass only lists. One notice per pass; config cleanup.auto false stops it at the next check
      // (this timer only asks cleanupDue, two small file reads, and STARTS the pass as a background job: the pass itself runs outside the mod; its notice comes from the job timer)
      every($, 10 * 60_000, 'desk', 'cleanup check', async host2 => {
        if (await cleanupDue(host2)) await askJob(host2, { root: String($.plugin.root), version: VERSION, kind: 'cleanup', args: { mode: 'auto', self: startDir }, key: 'auto', reuse: false, backoffMs: 3_600_000 })
      })
      // the once-a-day cleanup question (cleanask.ts, 1.0.52): at a quiet moment, when it is due and something is found, the desk is told to ask ONE question. The counting is a background
      // job (kind cleanscan, no model turn); this timer reads the gate (config, one store read) and, with today's scan, hands the desk the question to show
      every($, 60_000, 'desk', 'cleanup question', async host2 => {
        const now = await host2.clock.now()
        const line = await cleanAskTick(host2, {
          idle: !inTurn && !(busySince > 0 && now - busySince < BUSY_MAX_MS),
          lastScan: async () => { const j = await lastJob(host2, 'cleanscan'); return j?.finished && j.result?.data ? { finished: j.finished, data: j.result.data } : undefined },
          runJob: offered => askJob(host2, { root: String($.plugin.root), version: VERSION, kind: 'cleanrun', args: { offered, self: startDir }, key: 'answer', reuse: false }),
          start: () => askJob(host2, { root: String($.plugin.root), version: VERSION, kind: 'cleanscan', args: { self: startDir }, key: 'ask', reuse: false, backoffMs: 3_600_000 }),
        })
        if (line) {
          $.ui.notify('Cleanup: a question about what to clean up is ready', { key: 'lean-cleanup-ask' })
          if ((await readConfig(host2, await homeDir(host2))).desk?.autoRelay !== false) await $.prompt.submit({ text: `[lean-agent] ${line}` }).catch(() => pending.push(`[lean-agent] ${line}`)) // an idle desk shows it now (submitted only: pending would show it twice)
          else pending.push(`[lean-agent] ${line}`)
        }
      })
      // budget and window awareness (budgettick.ts): threads with priority low are parked while the 5h window is hot and resumed when it is not; one notice each way
      every($, 60_000, 'desk', 'budget parks', async host2 => {
        const run = { thread: (i: { action: string; tN: string; reason?: string; force?: boolean; text?: string }) => leanThread(host2, $.plugin.root, i) }
        const notes = [...(await windowParkTick(host2, run)), ...(await weeklyTick(host2, { ...run, agents: async () => (await listAgentsCached(host2)) as any })), ...(await softCheckpointTick(host2, { ...run, agents: async () => (await listAgentsCached(host2)) as any })), ...(await softBudgetTick(host2, run)), ...(await shareWarnTick(host2))]
        for (const text of notes) {
          $.ui.notify(text, { key: `lean-budget-${text.slice(0, 24)}` })
          pending.push(`[lean-agent] ${text}`)
        }
      })
      // the index of the live threads (threadidx.ts): the timers walk it instead of every thread folder; a missing or 6-hour-old one is rebuilt by a background job (one small read here)
      every($, 60_000, 'desk', 'thread index', async host2 => {
        if (await indexDue(host2)) await askJob(host2, { root: String($.plugin.root), version: VERSION, kind: 'index', args: {}, key: 'index', reuse: false, backoffMs: 600_000 })
      })
      // background jobs (bgjob.ts): one stat of the pointer file and, when it changed, a read of under 4 KB: the pane's "job j1: 18 of 44" and ONE notice when a job finished (last timer: the numbers of the others stay)
      every($, 15_000, 'desk', 'job progress', async host2 => {
        const r = await jobTick(host2)
        for (const text of r.notices) pending.push(text.startsWith('[lean-agent]') ? text : `[lean-agent] ${text}`)
        if (r.notices.length && r.toast) $.ui.notify(r.toast, { key: 'lean-job' })
      })
      // the pane's doctor rows (doctorsnap.ts, 1.0.43): the rows of the last check job are adopted; a check job is started when there are none, they were dropped or are 10 minutes old.
      // The pane's render reads them from memory and never runs the doctor itself
      every($, 15_000, 'desk', 'doctor rows', async host2 => {
        await doctorTick(host2, () => askJob(host2, { root: String($.plugin.root), version: VERSION, kind: 'check', args: { root: String($.plugin.root), version: VERSION, session: sessionFacts() }, key: 'pane', reuse: false, backoffMs: 300_000 }))
      })
      // scheduled scripts and threads (schedule.ts, docs/schedule.md): a due slot starts ONE run by script (a detached runner, no model) or a fresh thread; a finished run is ONE notice.
      // The mod's own clock only: a slot missed while the mod was not running is run ONCE by the first tick after the start (the start also asks once, below)
      setScheduleRequester((h2, params, why) => requestSchedule(h2, params, why))
      setScheduleApplier(scheduleApply)
      const scheduleRun = async (host2: Host) => {
        const notes = await scheduleTick(host2, { root: String($.plugin.root), startThread: (it, brief) => leanThread(host2, $.plugin.root, { action: 'new', text: brief, title: `scheduled: ${it.name}`, project: it.project, model: it.model, effort: it.effort, needs: it.needs, priority: 'low' }), endThread: (tid, how) => leanThread(host2, $.plugin.root, { action: how, tN: tid }) })
        for (const n of notes) {
          $.ui.notify(n, { key: `lean-schedule-${n.slice(0, 60)}` })
          pending.push(`[lean-agent] ${n}`)
        }
      }
      every($, 60_000, 'desk', 'schedules', scheduleRun)
      afterStart('schedules catch-up', () => scheduleRun(host))
    })
    // the desk folder's CLAUDE.md is generated: written only when it changed
    await step('desk CLAUDE.md', async () => {
      const want = await deskClaudeMd(host, $.plugin.root)
      const file = `${deskDir(await homeDir(host))}/CLAUDE.md`
      const have = await host.fs.read(file).catch(() => null)
      if (want && have !== want) await atomicWrite(host, file, want)
    })
    await step('desk baseline', () => ensureDeskBaseline(host)) // deny Edit / Write / NotebookEdit and ask for Bash in the desk folder's own settings: holds when the plugin's server is gone (deskbaseline.ts)
    await step('tools lost notice', async () => {
      const t = await toolsLostNotice(host, lastSid) // the previous desk lost its tools (toolslost.ts): said once, with what to do
      if (t) {
        $.ui.notify(t, { key: 'lean-tools-lost' })
        pending.push(`[lean-agent] ${t}`)
      }
    })
  }
  await step('pane', async () => {
    for (const c of await paneRole($, newRole)) timers.push(c)
  })
  // the heartbeat's own tick (heartbeat.ts): the file is written at most every 30 s, this keeps it fresh while no hook runs (an idle desk)
  if (newRole.kind === 'desk' || newRole.kind === 'thread') await step('heartbeat tick', async () => every($, BEAT_TICK_MS, ['desk', 'thread'], 'heartbeat', async () => heartbeat($, 'clock.every')))
  if (newRole.kind === 'desk' || newRole.kind === 'thread') await step('loop tick', async () => startTick($)) // the 1 s tick that measures the event loop (startup.ts); desk and thread only
  if (newRole.kind === 'thread') {
    // learned rules: copied into the project's checkout (registered in projects.json), and told when they went stale;
    // a thread's own worktree gets its copy from the worktree skill (lean_rules sync)
    let th: { project?: string } = {}
    try {
      th = await readJson<{ project?: string }>(host, `${threadsDir(await homeDir(host))}/${newRole.id}/thread.json`, {})
      // the engine loads a project's rules only beneath the session's root, which is the thread folder: the mod hands over `_project.md`
      // now (a prompt section, not the session.start event: that one has no `context` and the engine ignores what is put on it) and the
      // path rules on the first read of a matching file (ruleload.ts). It reads the store, so it needs neither the sync nor a git call.
      if (th.project) {
        const proj = await projectRule(host, { session: lastSid, agent: '', thread: newRole.id }, th.project, 'session.start')
        if (proj) rulesSection = proj
      }
    } catch {
      /* rules are optional */
    }
    // (1.0.43: after the hook answered: 44 worktrees were 284 directory listings, about 1 s of the thread's start; the notes go with its first prompt)
    const project = th.project
    afterStart('rules sync', async () => {
      try {
        const projs = await readJson<Record<string, { path?: string }>>(host, `${leanDir(await homeDir(host))}/projects.json`, {})
        const repo = project ? projs?.[project]?.path : undefined
        if (project && typeof repo === 'string' && repo.startsWith('/')) {
          // the learned rules, the adopted scripts' rule lines and recipe skills, into the checkout AND every worktree of the project (a plain
          // `git worktree add` one too); what the caps touched is told, not dropped silently
          const synced = await syncWithScripts(host, project, repo, true)
          const notes: string[] = []
          const cap = capLine(synced)
          if (cap) notes.push(cap)
          const stale = await checkStale(host, project, repo)
          notes.push(...stale)
          if (notes.length && !noticed.has(newRole.id)) {
            noticed.add(newRole.id)
            pending.push(`[lean-agent] ${notes.join('; ')}`)
          }
        }
      } catch {
        /* rules are optional */
      }
    })
  }
  // the tool pool depends on the role (the desk's is trimmed): ask the engine for it again
  await step('tool pool refresh', async () => void $.ui.invalidate('tool.list')) // once per role; retried if it failed
  // the engine caches the skill listing and sections: one built before the role was known (a pre-started spare session) is asked again
  await step('prompt refresh', async () => {
    for (const ev of ['prompt.attachment', 'prompt.section', 'tool.describe']) $.ui.invalidate(ev)
  })
  // a failed step is tried again at the next check, three times at most per role (then it waits for a role change)
  if (!ok && ++tries < 3) applied = ''
  return ctx
}

// Decide the role from the session's directories and apply it. A failed detection leaves the role as it is.
async function settle($: any, host: Host, dir: string, root: string, useRoot = true): Promise<string[]> {
  let r: Role | null = null
  const ok = await soft($, 'role detection', async () => {
    const sid = await bounded($, Promise.resolve($.session.id()), 'session.id').catch(() => '')
    lastSid = typeof sid === 'string' ? sid : ''
    if (!startDir) startDir = dir
    r = await resolveRole(host, { cwd: dir, root, sid: lastSid, current: role, useRoot })
    if (r.kind === 'thread') {
      await recordSid(host, r.id, lastSid).catch(() => false)
      await recordRunning(host, r.id, lastSid, VERSION).catch(() => false) // which code this session runs, for the desk (skew.ts runningOf)
    }
    if (r.kind === 'desk' && lastSid) await recordDeskSid(host, lastSid).catch(() => undefined) // threads send their reports straight to it
  })
  if (ok) {
    seen = `${dir}\n${root}`
    seenRoot = root // a failed detection is tried again at the next check
    cwd = dir
  }
  return applyRole($, host, r ?? role)
}

// Re-check the directory (CwdChanged, turn.start, prompt.submit): nothing happens unless it changed.
// All role changes run one after the other.
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn)
  chain = run.catch(() => undefined)
  return run
}

function redetect($: any, hint?: string, force = false): Promise<unknown> {
  return serial(async () => {
    const dir = hint ?? (await bounded($, Promise.resolve($.session.cwd()), 'session.cwd').catch(() => ''))
    const root = await bounded($, Promise.resolve($.session.root()), 'session.root').catch(() => '')
    if (!dir && !root) return
    const d = typeof dir === 'string' && dir ? dir : String(root)
    const rt = typeof root === 'string' ? root : ''
    if (!force && applied && seen === `${d}\n${rt}`) return
    pending.push(...(await settle($, hostOf($), d, rt, !hint && rt !== seenRoot))) // an event's own directory beats a root that may not have moved yet
  }).catch(() => undefined)
}

// The desk runs on `running`: the pin is applied once per session (session.start when the model is known, else the first request), and
// a later change of model is only noted (state for the pane's top row). Never throws; the text, when there is one, goes to the next prompt.
// (async: a call that throws before it returns a promise is a rejection too)
const engineOf = ($: any): Engine => ({
  configList: async () => bounded($, Promise.resolve($.config.list()), 'config.list'),
  configSet: async a => bounded($, Promise.resolve($.config.set(a)), 'config.set'),
  model: async () => bounded($, Promise.resolve($.session.model()), 'session.model'),
})
// The session's own model is what is judged (a request may be a side request on a small model, a title or a summary); the request's
// model only stands in when the session cannot say.
async function deskModelCheck($: any, fromRequest = '', again = false): Promise<void> {
  try {
    const sm = String((await engineOf($).model().catch(() => '')) ?? '')
    const running = DESK_FAMILIES.includes(modelFamily(sm)) ? sm : fromRequest
    if (!running) return
    // a later prompt whose session model is not the pin again (the app chose it once more) puts the pin back BEFORE the turn runs
    const host = hostOf($)
    const apply = !deskModelTried || (again && modelFamily(running) !== (await deskChoice(host, await homeDir(host))).model)
    if (!apply && running === deskModelSeen) return
    deskModelTried = true
    deskModelSeen = running
    const r = await checkDeskModel(host, engineOf($), running, apply, deskSession(), again ? 'prompt' : 'start')
    if (r.text && !r.repeat) pending.push(`[lean-agent] ${r.text}`) // said once per session; the pane notice carries the count
  } catch {
    /* a model check that fails changes nothing */
  }
}

// the tool pool for a role, the CURRENT one unless given (a test's `$` cannot raise tool.list)
export async function poolFor<T extends { name: string }>(host: Host, tools: T[], kind: Role['kind'] = role.kind): Promise<T[]> {
  const cfg: any = await readConfig(host, await homeDir(host))
  return trimTools(tools, kind, cfg.tools)
}

// Running code older (or newer) than the installed plugin: a status line now and at every turn (a pane tick may have replaced
// it), one prompt line in prompt.compose. A failed look changes nothing.
async function showSkew($: any): Promise<void> {
  try {
    skew = await skewNote(hostOf($), String($.plugin.root), VERSION)
    if (skew) $.ui.status(skew)
  } catch {
    /* no status line, or the manifest could not be read */
  }
}

// (see the hooks in register: classic.PermissionDenied and classic.PostToolUseFailure)
// (the matcher is denial.ts classifierDenial: the engine's real text "Permission for this action was denied by the Claude Code auto mode classifier.
// Reason: [<category>]. ...", any category, any lean-agent type; our own refusals never count. Three ways in: the PermissionDenied event, a failed Agent
// result, and the Agent call's own error RESULT in tool.call: the 1.0.18 fallback saw only the first two, only for worker-*, only with an absolute path
// in the brief, and then refused the thread's own worktree because lean state was "protected".)
async function noteDenied($: any, role: any, cwd: string, deniedSeen: Set<string>, e: any, via: string, text = ''): Promise<void> {
  if (role.kind !== 'thread' || e?.agent_id || e?.agentId) return
  const input = e?.tool_input
  if ((e?.tool_name !== 'Agent' && e?.tool_name !== 'Task') || !input || typeof input !== 'object' || !isLeanAgentType(input.subagent_type)) return
  const id = String(e?.tool_use_id ?? '')
  if (id && deniedSeen.has(id)) return
  if (id) { if (deniedSeen.size >= 200) deniedSeen.clear(); deniedSeen.add(id) }
  const host = hostOf($)
  const prompt = String(input.prompt ?? '')
  const category = [text, String(e?.reason ?? ''), String(e?.error ?? '')].map(t => classifierDenial(t)?.category).find(c => c && c !== 'unspecified') ?? 'unspecified' // the text of THIS event first
  const stype = String(input.subagent_type ?? '')
  const kind = /^(lean-agent:)?worker-/.test(stype) && jobOf(prompt) === 'lookup' ? 'reader' : denialKind(stype) // a lookup is read-only whoever does it
  if (kind === 'reader') {
    // a denied reader is no reason to read everything oneself (orchestrate.ts): the engine's reason category, ONE retry with a narrower brief, then slices
    noteReaderDenied(`${threadsDir(await homeDir(host))}/${role.id}`, category === 'unspecified' ? readerCategory(via === 'PermissionDenied' ? e?.reason : e?.error) : category)
  }
  const roots: string[] = []
  if (kind !== 'reader') {
    for (const r of pathsOf(prompt)) roots.push(await deepReal(host, r, cwd).catch(() => r), ...(r.startsWith('/') ? [r] : []))
    roots.push(...(await worktreeRoots(host, role.id, prompt).catch(() => [])))
  }
  const key = `${threadsDir(await homeDir(host))}/${role.id}`
  const broad = broadBrief(prompt)
  const recorded = noteDelegationDenied(key, roots, { category, kind, broad })
  await noteDenialRec(host, role.id, { category, kind, agent: String(input.subagent_type ?? ''), roots: roots.slice(0, 12), ...(broad ? { broad } : {}) }).catch(() => undefined)
  await logRefusal(host, { role: 'thread', rule: 'delegation-denied', text: `delegation-denied: the permission check denied the ${kind === 'reader' ? 'reader' : 'worker'} call (${via}; reason ${category})${kind === 'reader' ? '; the thread was told to retry once or read in slices' : recorded ? '; the thread\'s own edit in its worktrees and the paths its brief named is allowed now' : '; no worktree or path to allow'}${broad ? `; ${broad}` : ''}`, agent: String(input.subagent_type ?? ''), tool: String(e.tool_name), thread: role.id, version: VERSION })
}

// The mod's slash commands. Registered at session start; a module the engine loaded LATE in a running session (the flag check answered after the turn start)
// may never see session.start, so the first hook registers them too (lateStart). Once per session.
async function ensureCommands($: any): Promise<void> {
  if (commandsDone) return
  commandsDone = true
  // the command is role-free: registered once here
  await $.command.register({ name: 'lean-agent', description: 'Open the lean-agent pane (setup, desk, threads)' }).catch(() => undefined)
  await $.command.register({ name: 'lean-agent-feedback', description: 'Write ONE anonymised feedback export file and print its path; then copy it to the configured folder or ask the user to approve a GitHub issue (config.json feedback.destination); never posts without the Approve card; optional notes as the argument' }).catch(() => undefined)
  await $.command.register({ name: 'lean-agent-restart-desk', description: 'Desk only: write the desk handover and open a new desk session that reads it' }).catch(() => undefined)
  await $.command.register({ name: 'lean-agent-setup', description: 'Set up or repair lean-agent (desk folder, login opener, trust); no model turn needed' }).catch(() => undefined)
}

// The heartbeat (heartbeat.ts): at session start, then at most once per 30 s from the hooks that run anyway
async function heartbeat($: any, event: string, force = false): Promise<void> {
  if (role.kind !== 'desk' && role.kind !== 'thread') return
  try {
    await beat(hostOf($), { sid: lastSid, role: role.kind, cwd, version: VERSION, event, force })
  } catch {
    /* a heartbeat never stops a hook (several run inside the tool guard, which fails closed) */
  }
}

// The 1 s tick of the event loop (startup.ts): it comes late when the process was busy; every minute at most it writes what changed to logs/startup.json.
// No `await` of anything slow here: the tick is the measurement.
function startTick($: any): void {
  if (tickOn) return
  tickOn = true
  const t = $.clock.every(TICK_MS, () => {
    void runStartTail() // (the first tick after the start hook answered: the start's O(worktrees) tail, never awaited here)
    loopTick()
    void flushStartup(hostOf($), { sid: lastSid || modSession, worktrees: () => worktreeCount(hostOf($)), heartbeat: lastBeatAt() })
  })
  if (t?.cancel) timers.push(() => t.cancel())
}
// how many worktrees the registry names: a file read, never git
async function worktreeCount(h: Host): Promise<number> {
  return Object.keys((await readRegistry(h, await homeDir(h)).catch(() => ({ reg: {} }))).reg).length
}

// The first hook of a session whose session.start the mod never saw (the engine loaded the module late): commands, the role (which opens the pane in the
// desk once, applyRole's 'pane' step) and the first heartbeat, then nothing more
async function lateStart($: any, event: string): Promise<void> {
  if (sessionSeen) return
  sessionSeen = true
  // never throws: the first tool call of a late-loaded session runs this inside the tool guard, whose `.catch` fails CLOSED (a failure here must not deny the call)
  try {
    await ensureCommands($)
    await redetect($, undefined, true)
    await heartbeat($, event, true)
  } catch {
    /* the next hook finds the role again (redetect) */
  }
}

export const register: Register = on => {
  const tReg = Date.now()
  setBoundaryEnv(boundaryEnv())
  on('session.start', async ($, e, next) => hooked('session.start', $, e, async () => {
    // $ is only ever spelled $.noun.event(...): the helpers get this thin host instead of $ itself
    const host = hostOf($)
    resetModState()
    sessionSeen = true
    const tStart = Date.now()
    phaseDone('register', registerMs)
    clearDenied() // a denied worker call allows the thread's own edits for the rest of THIS session only
    const root = await bounded($, Promise.resolve($.session.root()), 'session.root').catch(() => '')
    const tRole = Date.now()
    const ctx = await serial(() => settle($, host, e.cwd, typeof root === 'string' ? root : ''))
    phaseDone('role setup (tools, timers, pane)', Date.now() - tRole)
    await showSkew($)
    // the optional look (config pane.theme: on; off by default and then nothing is touched): sent once per session start (look.ts)
    await soft($, 'look', async () => { await lookStep($, host) })
    // the ledger grows with every model request: a past month (or a file that starts with a 0.45 row) is renamed away, never rewritten
    let rotated: string[] = []
    await soft($, 'ledger rotation', async () => { rotated = await rotateLedger(host) })
    if (role.kind === 'thread') await sweepGrants(host, role, { sid: lastSid || undefined, ttlMin: (await loadOrch(host).catch(() => undefined))?.grantTtlMin }).catch(() => undefined) // stale grants (older than grants.ttlMinutes, other session) go
    if (rotated.length) await announceRotation(host, rotated) // any session may rotate: the notice is what the desk reads
    if (role.kind === 'desk') {
      // a standing approval that rests on no press of yours is revoked and flagged (FIX row); a request nobody decided in time leaves unsent and says so (deskactions.ts)
      await soft($, 'standing audit', async () => { await auditStanding(host) })
      setOutcomeTeller((thread, text) => leanThread(host, $.plugin.root, { action: 'send', tN: thread, text, internal: true }).then(() => undefined)) // (1.0.41) the outcome of a send the desk made itself (a grant after its hold, an own-PR send) goes to the thread as an internal message
      await soft($, 'request expiry', async () => { await sweepExpired(host, (thread, text) => leanThread(host, $.plugin.root, { action: 'send', tN: thread, text, internal: true }).then(() => undefined)) })
      // the desk's next prompt says so once, whichever session did it (the pane lists the notice until then)
      const said = await takeNotice(host, 'ledger-rotation')
      if (said) pending.push(`[lean-agent] ${said}`)
      // a handover left by the previous desk session is served now: renamed (a later desk must not find it as a fresh one), and named in the first prompt
      // (the button's new desk and the script's new desk start the same way: deskauto.ts deskStartLines adds only "started automatically at <time> because <reason>")
      // a desk left behind by a restart: the new desk's first notice names it once (olddesk.ts); the pane's one line and the doctor row stay until it is archived
      await soft($, 'desk handover', async () => {
        const served = await serveHandover(host, lastSid)
        await armDot(host, lastSid, served) // the user's first message of this desk may be just "." (dotcontinue.ts)
        const old =await oldDeskStep(host, lastSid, 'start').catch(() => null)
        pending.push(...(await deskStartLines(host, lastSid, { served, body: servedBody(), oldDesk: old })).map(l => `[lean-agent] ${l}`))
      })
    }
    // the desk's model and effort pin, when the session's model is already known (else the first request does it)
    if (role.kind === 'desk') {
      promptSeen = false
      await forgetUserChoice(host, deskSession()).catch(() => undefined) // a by-hand choice is kept for one session, never across a restart
      await deskModelCheck($)
    }
    // once per plugin version (desk): learned rules past a size cap, and the 0.45 `rules: off` key nothing reads
    if (role.kind === 'desk') {
      await soft($, 'rules check', async () => {
        const said = await rulesUpdateCheck(host, VERSION)
        if (said.length) pending.push(`[lean-agent] ${said.join('; ')}`)
      })
    }
    await ensureCommands($)
    await soft($, 'heartbeat', async () => {
      await heartbeat($, 'session.start', true)
    })
    afterStart('heartbeat prune', () => pruneHeartbeats(host)) // (up to 200 file reads: after the hook answered)
    // what the role setup has to say (stale or over-cap rules): `session.start` carries no context, so it goes with the first prompt
    if (ctx.length) pending.push(...ctx)
    // how long the start took and a 1 s tick that measures the event loop (startup.ts: logs/startup.json)
    phaseDone('session.start', Date.now() - tStart)
    await soft($, 'startup record', async () => {
      if (role.kind === 'desk' || role.kind === 'thread') await flushStartup(host, { sid: lastSid || modSession, worktrees: () => worktreeCount(host), heartbeat: lastBeatAt(), force: true })
    })
    return next(e)
  }))

  // a subagent ended (also a background one, long after its Agent call returned): its grant and worker slot are released
  on('classic.SubagentStop', async ($, e: any, next) => hooked('classic.SubagentStop', $, e, async () => {
    const id = typeof e?.agent_id === 'string' ? e.agent_id : typeof e?.agentId === 'string' ? e.agentId : ''
    if (id && role.kind === 'thread') {
      const host = hostOf($)
      // a long final answer: sent back ONCE to write its findings to the file and answer with the path (answers.ts); the subagent goes on,
      // so nothing is released yet. A second long answer is let through and counted.
      try {
        const type = String(e?.agent_type ?? e?.agentType ?? '')
        const dir = `${threadsDir(await homeDir(host))}/${role.id}`
        const v = stopAnswer(dir, id, type, e?.last_assistant_message ?? e?.result, await loadAnswerChars(host), hitBudget(id))
        if (v?.block) return { ...(await next(e)), block: v.block } as any
        if (v?.tooLong) await countLongAnswer(host, { agent: type, chars: v.tooLong.chars, thread: role.id }) // let through: a counter in `lean_doctor stats`, not a refusal row
        // a reviewer's end: how big its run was, for "review not delivered" when its Agent result has no report (reviewdelivery.ts)
        if (/(^|:)reviewer$/.test(type)) noteReviewerEnd(role.id, { calls: stepsOf(id), budget: reviewerBudget((await loadOrch(host).catch(() => undefined))?.steps ?? REVIEWER_STEPS), hit: hitBudget(id), last: String(e?.last_assistant_message ?? e?.result ?? '') })
      } catch {
        /* the stop goes through as before */
      }
      // a worker that ended on its turn limit: the changed files and its last command, by script (workerstop.ts); a background worker's note goes with the next prompt
      try {
        const type = String(e?.agent_type ?? e?.agentType ?? '')
        const note = await limitStopNote(host, e, { type, hit: hitBudget(id), trail: takeTrail(id) })
        if (note) isBackgroundWorker(id) ? pending.push(note) : noteLimitStop(id, note)
      } catch {
        /* the stop goes through without the note */
      }
      answersEnd(id)
      orchAgentEnd(id)
      if (lastSid) await writeWorkers(host, role.id, lastSid, liveWorkers(`${threadsDir(await homeDir(host))}/${role.id}`)).catch(() => undefined) // the list of running background workers, without the one that ended
      // a worker that ended after the context limit stopped the thread: its result goes into the snapshot's pending list (by script, never acted on)
      if (stopped && typeof (e?.last_assistant_message ?? e?.result) === 'string') await notePending(host, role.id, stopped.sid, { agent: String(e?.agent_type ?? id), text: String(e.last_assistant_message ?? e.result) }).catch(() => false)
      await releaseAgent(host, role, id, { sid: lastSid || undefined, ttlMin: (await loadOrch(host).catch(() => undefined))?.grantTtlMin }).catch(() => undefined)
    }
    return next(e)
  })).catch(($, e: any, next) => caught('classic.SubagentStop', $, e, next))

  // a subagent started: the thread's folder names the file its findings go to (answers.ts). The Agent call's input is never changed; the
  // engine's SubagentStart answer carries the line as context for the subagent.
  on('classic.SubagentStart', async ($, e: any, next) => hooked('classic.SubagentStart', $, e, async () => {
    const r: any = await next(e)
    if (role.kind !== 'thread') return r
    try {
      const host = hostOf($)
      const line = startAgent(`${threadsDir(await homeDir(host))}/${role.id}`, String(e?.agent_id ?? e?.agentId ?? ''), String(e?.agent_type ?? e?.agentType ?? ''))
      if (line) return { ...r, additionalContext: [...(r?.additionalContext ?? []), line] }
    } catch {
      /* the subagent starts without the line; its agent definition says the same */
    }
    return r
  })).catch(($, e: any, next) => caught('classic.SubagentStart', $, e, next))

  // the permission check (the auto mode classifier, a rule) denied a thread's worker Agent call: our guard is a token policy, not a safety
  // boundary, so it must not become a dead end. Recorded on the engine's own evidence only: the PermissionDenied event, or a failed Agent
  // result whose text says the permission check / auto mode classifier denied it. From then on the thread's own edit of the paths that call
  // named in its brief is allowed (orchestrate.ts; the engine's permission check still judges each edit). Never `retry`, no permission changed.
  const deniedSeen = new Set<string>()
  // The desk's model pin against the app choosing again (deskmodel.ts decideSwitch): the app's choice of an expensive model is asked about once per
  // session and then refused, a switch the person made by hand (/model, the picker) is never touched. The decision is the engine's documented
  // PreModelSwitch answer; the engine's `source` cannot tell the app's default from its model menu (both "sdk"), hence the one question.
  on('classic.PreModelSwitch', async ($, e: any, next) => hooked('classic.PreModelSwitch', $, e, async () => {
    const r: any = await next(e)
    if (role.kind !== 'desk') return r
    const host = hostOf($)
    const d = decideSwitch(e, await deskChoice(host, await homeDir(host)), switchState, isExpensiveModel, promptSeen)
    if (d.user) await noteUserChoice(host, d.user, deskSession())
    if (d.user) switchState.user = d.user
    if (!d.decision) return r
    // The engine cannot tell the app's own choice from the person's click in the app's model menu (both "sdk"), so a switch is only asked about
    // or refused when the user opted in (config desk.blockAppModel: true). Default: let it pass; the pin is put back before the next turn runs.
    const block = ((await readConfig(host, await homeDir(host))) as any)?.desk?.blockAppModel === true
    await noteSdkSwitch(host, String(e?.to_model ?? ''), deskSession(), block && d.decision === 'deny')
    if (!block) return r
    return { ...r, permissionDecision: d.decision, permissionDecisionReason: d.reason }
  })).catch(($, e: any, next) => caught('classic.PreModelSwitch', $, e, next))
  on('classic.PostModelSwitch', async ($, e: any, next) => hooked('classic.PostModelSwitch', $, e, async () => {
    if (role.kind === 'desk') noteSwitched(e, switchState)
    return next(e)
  })).catch(($, e: any, next) => caught('classic.PostModelSwitch', $, e, next))
  on('classic.PermissionDenied', async ($, e: any, next) => hooked('classic.PermissionDenied', $, e, async () => {
    await noteDenied($, role, cwd, deniedSeen, e, 'PermissionDenied', String(e?.reason ?? e?.message ?? '')).catch(() => undefined)
    return next(e) // never `retry`
  })).catch(($, e: any, next) => caught('classic.PermissionDenied', $, e, next))
  // a thread's permission prompt: which tool and command the engine asks about, for the desk's card (permwait.ts). It only LISTENS: the event goes on unchanged,
  // nothing is allowed or denied here (a background session nobody answers is what the allow rules of threadallow.ts prevent; this says so when one still happens)
  on('classic.PermissionRequest', async ($, e: any, next) => hooked('classic.PermissionRequest', $, e, async () => {
    if (role.kind === 'thread') await notePermission(hostOf($), role.id, e, typeof e?.agentId === 'string' ? `a worker of ${role.id}` : undefined).catch(() => undefined)
    return next(e)
  })).catch(($, e: any, next) => caught('classic.PermissionRequest', $, e, next))
  // the API error that ended a turn (its word and details): the turn record's "error: ..." (turnreason.ts); it may arrive before or after turn.complete
  on('classic.StopFailure', async ($, e: any, next) => hooked('classic.StopFailure', $, e, async () => {
    if (role.kind === 'thread' && !e?.agentId) {
      stopError = stopFailureText(e)
      if (stopError && lastSid) await addTurnError(hostOf($), role.id, { sid: lastSid, error: stopError }).catch(() => undefined)
    }
    return next(e)
  })).catch(($, e: any, next) => caught('classic.StopFailure', $, e, next))
  on('classic.PostToolUseFailure', async ($, e: any, next) => hooked('classic.PostToolUseFailure', $, e, async () => {
    const msg = String(e?.error ?? '')
    if (role.kind === 'desk' && isToolsLost(msg)) await noteToolsLost(hostOf($), { text: msg, session: lastSid, how: 'PostToolUseFailure' }) // the app removed lean-agent's server from this session (toolslost.ts)
    if (!e?.is_interrupt && classifierDenial(msg)) await noteDenied($, role, cwd, deniedSeen, e, 'failed Agent result', msg).catch(() => undefined) // our own refusals are never evidence (denial.ts)
    return next(e)
  })).catch(($, e: any, next) => caught('classic.PostToolUseFailure', $, e, next))

  // the app moves a pre-started session from a spare folder into the user's folder: the role is decided again
  on('classic.CwdChanged', async ($, e: any, next) => hooked('classic.CwdChanged', $, e, async () => {
    await redetect($, typeof e?.new_cwd === 'string' ? e.new_cwd : undefined)
    return next(e)
  }))
  // a lean-agent rule was loaded into context: counted for `stats` (the shell hook in hooks.json logs the same event;
  // rulesStats counts a load seen by both once)
  on('classic.InstructionsLoaded', async ($, e: any, next) => hooked('classic.InstructionsLoaded', $, e, async () => {
    await logRuleLoad(hostOf($), e).catch(() => false)
    if (typeof e?.file_path === 'string') await markNative(hostOf($), e.file_path).catch(() => undefined) // the engine did it: the mod loader will not repeat it
    return next(e)
  }))
  // fallback when the hook is not delivered: a cheap compare of the session's directory
  on('turn.start', async ($, e: any, next) => hooked('turn.start', $, e, async () => {
    await lateStart($, 'turn.start')
    if (!e.agentId) busySince = (await $.clock.now()) || 1
    if (!e.agentId && role.kind === 'thread') orchTurnStart(`${threadsDir(await homeDir(hostOf($)))}/${role.id}`) // the direct reads of a turn (threads.directReads) start at 0
    if (!e.agentId) {
      inTurn = true
      turnStartedAt = busySince
      facts = emptyFacts()
      stopError = ''
      resetEdited()
    }
    await redetect($)
    await showSkew($)
    if (!e.agentId && role.kind === 'desk') {
      // the old desk's state is kept up (settled when archived); its reminder is the pane's one line, not a line in every turn (olddesk.ts)
      if (!(await retiredInfo(hostOf($), lastSid))) await oldDeskStep(hostOf($), lastSid, 'turn').catch(() => null)
    }
    return next(e)
  }))
  on('turn.complete', async ($, e: any, next) => hooked('turn.complete', $, e, async () => {
    await lateStart($, 'turn.complete')
    await heartbeat($, 'turn.complete')
    if (!e.agentId) busySince = 0
    if (!e.agentId) inTurn = false
    if (role.kind === 'thread' && !e.agentId && lastSid) {
      const tid = role.id
      // why this turn ended, as one line (turnreason.ts): the engine's reason, the error text, model requests, tool calls, seconds; written BEFORE the end is judged
      await recordTurn(hostOf($), tid, { sid: lastSid, facts: factsOf(facts, e, stopError) })
      await threadEnd(hostOf($), tid, lastTokens, lastSid, () => noteParts($, hostOf($), tid, lastSid), () => lastTextOf($))
    }
    // a thread's turn that died on an API error: if a rate-limit window is spent, keep its reset for the desk's resume
    if (role.kind === 'thread' && !e.agentId && e.reason === 'error') await noteLimit($, role.id).catch(() => undefined)
    // the desk's turn ended: a compaction that was vetoed or failed is tried again at the next desk tick (within 30 s), not 10 minutes
    // later (deskcompact.ts)
    if (role.kind === 'desk' && !e.agentId) {
      deskTurnEnded()
      // config desk.autoRestart (default true): the mod opens the new desk itself, without taking the focus, when the context is over its limit, lean-agent
      // was updated, the model pin failed twice or the desk lost its tools, and nothing blocks it (deskcompact.ts autoRestartDesk)
      const host = hostOf($)
      void (async () => {
        const inApp = await $.session.surfaces().then((ss: readonly string[]) => ss.some(x => x !== 'terminal')).catch(() => false)
        const out = await autoRestartDesk(host, {
          tokens: contextSize(),
          sid: lastSid,
          busy: inTurn,
          inApp,
          skew: await skewNote(host, String($.plugin.root), VERSION).catch(() => null),
          toolsLost: directUnavailable(),
          restart: () => restartDesk(host, { recent: () => recentUser($), sid: () => sessionId($), open: () => openDesk(host, 'desktop', true) }),
          status: text => $.ui.status(text),
          notify: text => $.ui.notify(text, { key: 'lean-desk-autorestart' }),
        })
        if (out !== 'none' && out !== 'off') $.ui.log(`lean-agent: desk auto restart: ${out}`, { to: 'debug' })
      })().catch(() => undefined)
    }
    return next(e)
  }))

  // a thread's context size at the end of each main-thread turn (the engine raises session.measure after every turn in which a figure moved,
  // `e.context` is `$.session.usage()`'s context): written to the thread's folder for the desk's restart-at-next-message rule
  // (threadcontext.ts). Observes only; a failed write is no failure (a session with no record is treated as under the limit).
  on('session.measure', async ($, e: any, next) => hooked('session.measure', $, e, async () => {
    // the plan windows (rateLimits) are part of the same reading: any session snapshots them to desk/windows.json (windows.ts), also
    // mid-turn. The event carries `$.session.usage()`'s figures; only a thread without a context figure on the event asks usage() itself.
    let usage: any = e
    if (role.kind === 'thread' && typeof e?.context?.tokens !== 'number') usage = await bounded($, Promise.resolve($.session.usage()), 'session.usage').catch(() => null)
    try {
      await recordWindows(hostOf($), usage)
    } catch {
      /* the next reading writes it */
    }
    if (role.kind === 'thread') {
      const id = role.id
      try {
        const host = hostOf($)
        const tokens = usage?.context?.tokens
        const sid = lastSid || String(await bounded($, Promise.resolve($.session.id()), 'session.id').catch(() => ''))
        await recordContext(host, id, sid, tokens, { window: usage?.context?.window }) // (the model's real window: the effective limit never passes 90% of it, threadcontext.ts)
        lastTokens = typeof tokens === 'number' ? tokens : null
        // the state snapshot and the restart checkpoint belong to a turn END: a measure in the middle of a turn only records the size
        if (!inTurn) await threadEnd(host, id, tokens, sid, () => noteParts($, host, id, sid), () => lastTextOf($))
      } catch {
        /* the size stays unknown */
      }
    }
    return next(e)
  }))

  // every model request: its usage goes into ledger.jsonl (no request is refused for a budget here: the optional token caps hold NEW work, throttle.ts)
  on('turn.step', async function* ($, e: any, next) {
    const host = hostOf($)
    const type = e.agentId ? await agentType($, e.agentId, e) : undefined
    if (!e.agentId && role.kind === 'desk' && typeof e.model === 'string') await deskModelCheck($, e.model) // the pin: once per session, then only a change is noted
    const carried = !e.agentId && role.kind === 'thread' ? wakeAt : null // the inbox lines this request carries (a wake prompt, a direct send): read once the model answered it
    const r: any = yield* next(e)
    if (!e.agentId && role.kind === 'thread') {
      facts.steps++ // a request the engine sent (a refusal above never gets here): "no model call" in the turn record means none did
      if (r?.usage) {
        facts.usage = true
        await takeWake(host, role.id, carried)
        await seenFirst(host, role.id) // the session's first model answer: the desk's first-turn watch (firstturn.ts) is satisfied
      }
    }
    if (!e.agentId && role.kind === 'desk') noteUsage(r?.usage) // the desk's context size, for its compaction (deskcompact.ts)
    try {
      const fresh = role.kind === 'thread' && !e.agentId && !!lastSid && (await noteBase(host, role.id, lastSid, r?.usage, (await threadToolsArgv(host))[1] ?? '')) // the first request of the session: its real base, and its cost is the session's start (a restart's price)
      const reffort = e.agentId ? await runnerEffort($, host, e.agentId, type) : '' // 1.0.50: a runner's own effort (its call's, else its type's), never the thread's
      await record(host, { role: role.kind, tN: role.kind === 'thread' ? role.id : undefined, agentId: e.agentId, agent: type, ...(reffort ? { reffort } : {}), ...(role.kind === 'thread' ? { effort: started.effort, tmodel: started.model } : {}), ...(fresh ? { fresh: true as const } : {}) }, r?.usage?.model ?? e.model, r?.usage)
    } catch {
      /* a ledger write that fails never stops the turn */
    }
    return r
  })

  registerPane(on, () => role)
  paneRegistered = true

  // the desk pane's two companions, opened by its buttons (threadpane.tsx, newthread.tsx): one pane per thread and the new-thread form;
  // any other pane id goes on to the hook that draws it
  on('ui.render', { component: 'Pane' }, async ($, e: any, next) => hooked('ui.render', $, e, async () => {
    if (!mayRender(e)) return next(e) // no known surface (a warm-up session): no tree (rendersurface.ts)
    const tid = threadOfPane(e?.requestId)
    if (tid) return drawThreadPane($, e, tid, () => role, makeDecisions) // (the decision buttons of a thread's own pane run the desk pane's presses: pane.tsx makeDecisions)
    if (e?.requestId === NEW_THREAD_PANE) return drawNewThread($, e, () => role)
    return next(e)
  })).catch(($, e: any, next) => caught('ui.render', $, e, next))

  // the tool pool per role: the desk's is cut to what strict mode can allow; config.json `tools.<role>.drop` (globs) on top;
  // lean-agent's own tools stay. Reads the CURRENT role, so a session that becomes the desk later is trimmed from then on.
  on('tool.list', async ($, e: any, next) => hooked('tool.list', $, e, async () => {
    const listed: any = await next(e)
    if (Array.isArray(listed)) return await poolFor(hostOf($), listed) // an engine that answers a bare list
    if (!Array.isArray(listed?.value)) return listed
    return { ...listed, value: await poolFor(hostOf($), listed.value) }
  })).catch(($, e: any, next) => caught('tool.list', $, e, next))

  // the desk reads only lean-agent's skills: another plugin's skill listing is dead weight there. Every attachment type is
  // noted by name (never its text); a skill listing is trimmed on the desk, whatever it is called, and what happened is recorded.
  on('prompt.attachment', async ($, e: any, next) => hooked('prompt.attachment', $, e, async () => {
    const r: any = await next(e)
    const type = String(e?.type ?? '')
    noteAttachment(type)
    if (typeof r?.text !== 'string') return r
    if (role.kind === 'desk' && isMcpInstructions(type)) {
      return { ...r, text: null } // (not the skill stat: that one is the listing's alone)
    }
    if (!isSkillAttachment(type)) return r
    if (role.kind !== 'desk' && !(await threadSkillsLean(hostOf($), role.kind))) {
      skillsSeen(type, `not the desk (role ${role.kind}): untouched`)
      noteCarried(r.text)
      return r
    }
    const t = trimListing(r.text, n => offeredTo(role.kind === 'thread' ? 'thread' : 'desk', n))
    skillsSeen(type, t.reason)
    noteCarried(t.text ?? r.text) // what the model reads: the context breakdown's skills figure is corrected to it (noteParts)
    return t.text === null ? r : { ...r, text: t.text }
  })).catch(($, e: any, next) => caught('prompt.attachment', $, e, next))

  // a build may list skills in the Skill tool's description instead: same filter, same safety rule
  on('tool.describe', { tool: 'Skill' }, async ($, e: any, next) => hooked('tool.describe:Skill', $, e, async () => {
    const r: any = await next(e)
    if ((role.kind !== 'desk' && !(await threadSkillsLean(hostOf($), role.kind))) || typeof r?.description !== 'string') return r
    const t = trimListing(r.description, n => offeredTo(role.kind === 'thread' ? 'thread' : 'desk', n))
    if (t.text === null) return r
    skillsSeen('Skill tool description', t.reason)
    return { ...r, description: t.text, breakPromptCache: true }
  })).catch(($, e: any, next) => caught('tool.describe:Skill', $, e, next))

  // a thread's profile (profile.ts): an MCP server outside it is DEFERRED, never removed: its tools stay findable through ToolSearch
  // (a thread that unexpectedly needs one still gets it). lean-agent's own server and every other tool are untouched.
  on('tool.describe', async ($, e: any, next) => hooked('tool.describe', $, e, async () => {
    const r: any = await next(e)
    if (role.kind !== 'thread' || !r || typeof r !== 'object' || !deferOutside(loaded, String(e?.tool ?? ''))) return r
    return { ...r, isDeferred: true }
  })).catch(($, e: any, next) => caught('tool.describe', $, e, next))

  // system-prompt sections: noted by id; an MCP-instructions section is left out on the desk
  on('prompt.section', async ($, e: any, next) => hooked('prompt.section', $, e, async () => {
    const r: any = await next(e)
    const name = String(e?.name ?? '')
    noteSection(name)
    if (role.kind === 'desk' && isMcpInstructions(name) && typeof r?.text === 'string') return { ...r, text: null, breakPromptCache: true }
    return r
  })).catch(($, e: any, next) => caught('prompt.section', $, e, next))

  // the desk never spawns subagents (no Agent tool in its pool): the agent listing is dead weight there
  on('agent.offer', async ($, e: any, next) => hooked('agent.offer', $, e, async () => {
    if (role.kind === 'desk') return { isOffered: false }
    return next(e)
  })).catch(($, e: any, next) => caught('agent.offer', $, e, next))

  // a long Bash result is squeezed after the call; the full text is saved under ~/.lean-agent/output/
  on('tool.call', { tool: 'Bash' }, async ($, e: any, next) => hooked('tool.call:Bash', $, e, async () => squeezeResult(hostOf($), await next(e))))

  // The desk asks the USER about a thread's remote write (deskactions.ts). The user's answer is read here, from the tool's own RESULT (the
  // engine's AskUserQuestion output: `answers`, question text -> the label chosen): nothing a model writes can stand in for it. Answers
  // in the INPUT are the model's, so a call that carries any is refused. An answer is recorded only for a question that names one pending
  // request with its id, check code and exact text (bindAnswers). Everything else about the call is untouched.
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e: any, next) => hooked('tool.call:AskUserQuestion', $, e, async () => {
    if (role.kind !== 'desk' || e.agentId) return next(e)
    const given = (v: unknown) => !!v && typeof v === 'object' && Object.keys(v as object).length > 0
    if (given(e.answers) || given(e.annotations)) return { deny: 'lean-agent: answers belong to the user: a desk never fills them in' } as any
    const r: any = await next(e)
    if (r?.deny !== undefined || r?.isError) return r
    const host = hostOf($)
    setThreadSender((sid, text) => $.session.send({ to: { sessionId: sid }, text }))
    try {
      const notes = await bindAnswers(host, e.questions, r?.result?.answers, (thread, text) => leanThread(host, $.plugin.root, { action: 'send', tN: thread, text, internal: true }).then(() => undefined))
      // the same for the other two human answers: "Let tN edit its worktree itself" (selfedit.ts) and "Save <file> to <folder>?" (deliver.ts)
      notes.push(...(await bindSelfEditAnswers(host, e.questions, r?.result?.answers, (thread, text) => leanThread(host, $.plugin.root, { action: 'send', tN: thread, text, internal: true }).then(() => undefined)).catch(() => [])), ...(await bindDeliverAnswers(host, e.questions, r?.result?.answers).catch(() => [])))
      // the once-a-day cleanup question (cleanask.ts): the user's answer, as the tool's own RESULT carries it, is the only thing that removes anything
      notes.push(...(await bindCleanAnswers(host, e.questions, r?.result?.answers, {
        retire: async ids => retireMany(host, await homeDir(host), ids, await deskCtx(host, await homeDir(host))),
        close: async id => { const o = await leanThread(host, $.plugin.root, { action: 'close', tN: id } as any); return { ok: !!o.ok, text: o.text } },
        job: async (kind, args) => askJob(host, { root: String($.plugin.root), version: VERSION, kind, args: { ...args, self: startDir }, key: 'answer', reuse: false }),
      }).catch(() => [])))
      // the user's answer to the question about an expensive model (opus / fable): Approve is the written yes the mod records, Use sonnet instead restarts on sonnet (modelanswer.ts)
      notes.push(...(await bindModelAnswers(host, e.questions, r?.result?.answers, {
        tell: (thread, text) => leanThread(host, $.plugin.root, { action: 'send', tN: thread, text, internal: true }),
        retry: (req, model) => leanThread(host, $.plugin.root, retryInput(req, model) as any),
        sonnetReview: thread => reviewOnSonnet(host, thread),
      }).catch(() => [])))
      notes.push(...(await bindConfigAnswers(host, e.questions, r?.result?.answers).catch(() => []))) // an Approve of lean_config's own question for a safety-loosening setting (configtool.ts)
      // an Allow to the question of a worker's MCP write (mcpwrite.ts): the user's answer signs the grant the guard reads; the thread is told by script
      notes.push(...(await bindMcpAnswers(host, e.questions, r?.result?.answers, (thread, text) => leanThread(host, $.plugin.root, { action: 'send', tN: thread, text, internal: true }).then(() => undefined)).catch(() => [])))
      // and an Allow to a grant offer (deskwrites.ts bindOfferAnswers): the user's dialog answer is the written yes; the PR or work item it names becomes the thread's own
      const offer = await bindOfferAnswers(host, e.questions, r?.result?.answers).catch(() => ({ notes: [] as string[], granted: [] as { thread: string; target: undefined }[] }))
      notes.push(...offer.notes)
      for (const g of offer.granted) {
        const line = await ownFromGrant(host, g.thread, g.target).catch(() => null)
        if (line) notes.push(line)
      }
      if (notes.length) return { ...r, context: [...(r.context ?? []), ...notes.map(n => `[lean-agent] ${n}`)] }
    } catch {
      /* the answer is simply not recorded: the desk asks again with the question from the reply or lean_thread action-list */
    }
    return r
  }))

  on('tool.call', { tool: `mcp__lean-agent__${TOOL}` as const }, async ($, e: any) => hooked('tool.call:lean_thread', $, e, async () => {
    if (role.kind !== 'desk') await redetect($, undefined, true)
    if (role.kind !== 'desk') return { result: await roleReport(hostOf($), { tool: e.tool.replace('mcp__lean-agent__', ''), need: 'desk', role, startDir, sid: lastSid }), isError: true } as any
    const host = hostOf($)
    setThreadSender((sid, text) => $.session.send({ to: { sessionId: sid }, text }))
    // a session reads its parent folders' CLAUDE.md BEFORE the mod runs: a stale guide above the threads is cleared before a start
    if (['new', 'start', 'reopen', 'resume', 'wake', 'send', 'restart'].includes(String(e.action))) await guardParents(host).catch(() => [])
    const unused = unusedField(e) // a field the action does not use is refused by name, never dropped silently
    if (unused) return { result: unused, isError: true } as any
    const out = await leanThread(host, $.plugin.root, e)
    await ensureGitHooks(host).catch(() => undefined)
    const sentText = typeof e.text === 'string' ? e.text : typeof e.message === 'string' ? e.message : ''
    if (out.ok && e.action === 'send' && typeof e.tN === 'string' && sentText) await recordAnswer(host, e.tN, sentText).catch(() => undefined)
    // a deliver or a close is news inside this turn: the reply carries the table block, so the desk ends THIS reply with it (desktable.ts; null when nothing changed)
    const table = out.ok && (e.action === 'deliver' || e.action === 'close') ? await tableBlock(host, { sid: lastSid }).catch(() => null) : null
    // closing a thread: its rules can be retired straight away (the same question, memory group only; nothing is removed without the answer)
    const offerClosed = out.ok && e.action === 'close' && typeof e.tN === 'string' ? await offerForThread(host, e.tN).catch(() => null) : null
    if (offerClosed) out.text = `${out.text}\n${askLine(offerClosed)}`
    return { result: table ? `${out.text}\n${table}` : out.text, ...(out.ok ? {} : { isError: true as const }) } as any
  })).catch(($, e: any, next) => caught('tool.call:lean_thread', $, e, next))

  // the user's memory (memory.ts): the desk's tool; scripts decide the scope, refuse secrets and long texts, merge duplicates, cap each scope
  on('tool.call', { tool: `mcp__lean-agent__${MEMORY}` as const }, async ($, e: any) => hooked('tool.call:lean_memory', $, e, async () => {
    if (role.kind !== 'desk') await redetect($, undefined, true)
    if (role.kind !== 'desk') return { result: await roleReport(hostOf($), { tool: MEMORY, need: 'desk', role, startDir, sid: lastSid }), isError: true } as any
    const host = hostOf($)
    const out = await memoryTool(host, await homeDir(host), e).catch(err => ({ ok: false, text: `lean_memory failed: ${String((err as Error)?.message ?? err)}` }))
    return { result: out.text, ...(out.ok ? {} : { isError: true as const }) } as any
  })).catch(($, e: any, next) => caught('tool.call:lean_memory', $, e, next))

  // scripts over models: thread and desk (propose is a thread's, decide the desk's; scripts.ts checks per action)
  on('tool.call', { tool: `mcp__lean-agent__${SCRIPT_TOOL}` as const }, async ($, e: any) => hooked('tool.call:lean_script', $, e, async () => {
    const halted = await stopCheck($, e)
    if (halted) return { result: halted.deny, isError: true } as any
    if (role.kind !== 'thread' && role.kind !== 'desk') await redetect($, undefined, true)
    const r = role
    if (r.kind !== 'thread' && r.kind !== 'desk') return { result: await roleReport(hostOf($), { tool: SCRIPT_TOOL, need: 'thread', role: r, startDir, sid: lastSid }), isError: true } as any
    const host = hostOf($)
    const out = await scriptTool(host, r.kind === 'thread' ? { kind: 'thread', id: r.id } : { kind: 'desk' }, e, { startThread: (title, text, project) => leanThread(host, $.plugin.root, { action: 'new', title, text, project }) })
    return { result: out.text, ...(out.ok ? {} : { isError: true as const }) } as any
  })).catch(($, e: any, next) => caught('tool.call:lean_script', $, e, next))

  // what a thread writes and runs: a scratch script that ran without a proposal is nudged once (prompt.submit); a run of an adopted script counts
  on('tool.call', { tool: 'Write' }, async ($, e: any, next) => hooked('tool.call:Write', $, e, async () => {
    const r: any = await next(e)
    if (role.kind === 'thread' && r?.deny === undefined) {
      noteWrite(e.file_path)
      noteEdited(e.file_path) // the snapshot lists the files edited this turn
    }
    return r
  }))
  on('tool.call', { tool: 'Edit' }, async ($, e: any, next) => hooked('tool.call:Edit', $, e, async () => {
    const r: any = await next(e)
    if (role.kind === 'thread' && r?.deny === undefined) noteEdited(e.file_path)
    return r
  }))
  // the task list for the state snapshot (snapshot.ts): what the thread wrote with its task tools
  on('tool.call', { tool: 'TodoWrite' }, async ($, e: any, next) => hooked('tool.call:TodoWrite', $, e, async () => {
    const r: any = await next(e)
    if (role.kind === 'thread' && r?.deny === undefined) noteTasks('TodoWrite', e)
    return r
  }))
  on('tool.call', { tool: 'TaskCreate' }, async ($, e: any, next) => hooked('tool.call:TaskCreate', $, e, async () => {
    const r: any = await next(e)
    if (role.kind === 'thread' && r?.deny === undefined) noteTasks('TaskCreate', e)
    return r
  }))
  on('tool.call', { tool: 'TaskUpdate' }, async ($, e: any, next) => hooked('tool.call:TaskUpdate', $, e, async () => {
    const r: any = await next(e)
    if (role.kind === 'thread' && r?.deny === undefined) noteTasks('TaskUpdate', e)
    return r
  }))
  on('tool.call', { tool: 'Bash' }, async ($, e: any, next) => hooked('tool.call:Bash', $, e, async () => {
    let r: any = await next(e)
    const rl = role
    if (rl.kind === 'thread' && r?.deny === undefined && typeof e.command === 'string') {
      try {
        const host = hostOf($)
        noteBash(e.command, leanDir(await homeDir(host)), rl.id)
        // an adopted script ran: counted; a failed run is counted toward needs-update, an edited copy is warned about
        const said = await noteUse(host, e.command, rl.id, bashFailed(r))
        if (said) r = { ...r, context: [...(r.context ?? []), said] }
      } catch {
        /* tracking never stops a command */
      }
    }
    return r
  }))

  on('tool.call', { tool: `mcp__lean-agent__${CONFIG}` as const }, async ($, e: any) => hooked('tool.call:lean_config', $, e, async () => {
    if (role.kind !== 'desk') await redetect($, undefined, true)
    if (role.kind !== 'desk') return { result: await roleReport(hostOf($), { tool: CONFIG, need: 'desk', role, startDir, sid: lastSid }), isError: true } as any // a thread or worker never changes settings
    try {
      const o = await configTool(hostOf($), e)
      return { result: o.text, ...(o.ok ? {} : { isError: true as const }) } as any
    } catch (err) {
      return { result: `lean_config: ${String((err as Error)?.message ?? err).slice(0, 200)}`, isError: true } as any
    }
  })).catch(($, e: any, next) => caught('tool.call:lean_config', $, e, next))

  on('tool.call', { tool: `mcp__lean-agent__${DOCTOR}` as const }, async ($, e: any) => hooked('tool.call:lean_doctor', $, e, async () => {
    const halted = await stopCheck($, e)
    if (halted) return { result: halted.deny, isError: true } as any
    if (role.kind !== 'desk') await redetect($, undefined, true)
    if (role.kind !== 'desk') return { result: await roleReport(hostOf($), { tool: 'lean_doctor', need: 'desk', role, startDir, sid: lastSid }), isError: true } as any
    const host = hostOf($)
    try {
      await ensureGitHooksSoon(host).catch(() => undefined) // (at most once a minute: it spawns mkdir and chmod; a thread start and the doctor's fix apply it themselves)
      // 1.0.43: the doctor's check and fix run as background JOBS (jobwork.ts checkWork / fixWork: four processes and 900 file operations were 2.1 to 3.4 s in the desk); the call answers
      // at once with "started jN" (the rows follow: show job jN, and one notice when it finished)
      if (e.action === 'check') return { result: (await askJob(host, { root: String($.plugin.root), version: VERSION, kind: 'check', args: { root: String($.plugin.root), version: VERSION, verbose: e.verbose === true, session: sessionFacts() }, key: e.verbose === true ? 'verbose' : 'tool', reuse: false, eta: 'a few seconds' })).text } as any
      if (e.action === 'fix') {
        const o = await askJob(host, { root: String($.plugin.root), version: VERSION, kind: 'fix', args: { root: String($.plugin.root), version: VERSION, session: sessionFacts() }, reuse: false, eta: 'a few seconds' })
        dropSetupCheck()
        // the session's own model too: the pin goes back when it runs another and no by-hand choice is on record for this session (engine calls, no process)
        await deskModelCheck($, '', true)
        const live = await deskModelStatus(host).catch(() => null)
        return { result: o.text + (live ? `\ndesk session model: ${live.text}` : '') } as any
      }
      if (e.action === 'restart-older') { // threads that run an older plugin than the installed one: ONE step (olderrestart.ts; config threads.restartOlder)
        const o = await restartOlderNow(host, $.plugin.root, olderDeps(host, $.plugin.root))
        return { result: o.text, ...(o.ok ? {} : { isError: true as const }) } as any
      }
      if (e.action === 'migrate') return { result: (await migrate(host, $.plugin.root)).lines.join('\n') } as any
      if (e.action === 'summary' || (e.action === 'stats' && e.name === 'summary')) return { result: await summaryText(host, { days: e.days, ask: async () => (await askJob(host, { root: String($.plugin.root), version: VERSION, kind: 'budget', args: { days: e.days }, reuse: false, eta: 'a few seconds' })).text }) } as any // "what is using my budget": ONE view, 14 lines at most (budgetsummary.ts)
      if (e.action === 'stats') return { result: await statsText(host, { days: e.days, project: typeof e.project === 'string' && e.project ? e.project : undefined }) } as any
      if (e.action === 'handover') {
        const id = typeof e.name === 'string' ? e.name.trim() : ''
        if (!/^t\d+$/.test(id)) return { result: 'handover needs name: a thread id like t3', isError: true } as any
        return { result: await handoverReport(host, await homeDir(host), id) } as any
      }
      if (e.action === 'budget') return { result: await budgetShort(host) } as any // the SHORT budget read, 12 lines, one time zone (budgetshort.ts); the full dump is `stats`
      if (e.action === 'window') return { result: await windowShort(host) } as any // ONE line: "5h 94% (resets 13:20) | 7d 65% (resets Mon 09:00)" (weeklycap.ts)
      if (e.action === 'memory') return { result: await memoryDoctor(host, await homeDir(host)) } as any // per scope: items, tokens, what the last sessions got, over budget (memorydoctor.ts)
      if (e.action === 'compare') {
        const out = await compare(host, $.plugin.root, { project: typeof e.project === 'string' ? e.project : undefined, mode: typeof e.mode === 'string' ? e.mode : undefined }, 'desk')
        return { result: out.text, ...(out.ok ? {} : { isError: true as const }) } as any
      }
      if (e.action === 'export') { // building the file reads ledgers and transcripts: a background job (jobwork.ts), the call answers at once
        const o = await askJob(host, { root: String($.plugin.root), version: VERSION, kind: 'export', args: { root: String($.plugin.root), version: VERSION, notes: typeof e.notes === 'string' ? e.notes : undefined }, reuse: false })
        return { result: o.text } as any
      }
      if (e.action === 'mcp-env') {
        const home = await homeDir(host)
        if (e.name === undefined && e.value === undefined) {
          const rows = await mcpRows(host, home)
          return { result: rows.length ? rows.join('\n') : 'no MCP server config references an unset variable' } as any
        }
        const o = await setSettingsEnv(host, home, e.name, e.value, e.replace === true)
        if (o.ok) dropSetupCheck()
        return { result: o.text, ...(o.ok ? {} : { isError: true as const }) } as any // the reply never contains the value
      }
      if (e.action === 'mcp') return { result: mcpScopeText(await mcpScopeRows(host, await homeDir(host), { connectorsOnDesk: await deskConnectorsOn(host, await homeDir(host)), project: typeof e.project === 'string' && e.project ? e.project : undefined })) } as any // read-only (mcpscope.ts)
      if (e.action === 'overhead' && /^probe\b/.test(String(e.session ?? ''))) return { result: await overheadProbe(host, String($.plugin.root), String(e.session)) } as any
      if (e.action === 'overhead') return { result: await overheadReport(host, String($.plugin.root), { session: typeof e.session === 'string' && e.session ? e.session : undefined, home: await homeDir(host), tools: { desk: [...seenSpecs.values()], thread: [...THREAD_TOOLS, SCRIPT_SPEC, RUN_SPEC] } }) } as any
      if (e.action === 'context') return { result: await contextReport(host, await homeDir(host), typeof e.session === 'string' && e.session ? e.session : undefined) } as any
      if (e.action === 'dismiss-old-desk') {
        const o = await dismissOldDesk(host)
        return { result: o.text, ...(o.ok ? {} : { isError: true as const }) } as any
      }
      if (e.action === 'refusals') return { result: await refusalsText(host, typeof e.days === 'number' ? e.days : undefined) } as any
      if (e.action === 'budget-reset') { // the all-time usage tokens start again from now (config budget.since; usage.ts): the same as lean_config set budget.since today
        const o = await configTool(host, { action: 'set', key: 'budget.since', value: 'today' })
        return { result: o.text, ...(o.ok ? {} : { isError: true as const }) } as any
      }
      if (e.action === 'job') return { result: await jobAction(host, typeof e.name === 'string' ? e.name : undefined) } as any // progress, partial results, the result of a background job (bgjob.ts)
      // read-only analysis of the worktrees (worktreeprune.ts): a BACKGROUND JOB (git and du over every worktree take minutes on a big tree); this call answers at once with the
      // fresh result of an earlier job, the progress of the one that runs, or "started jN"
      if (e.action === 'worktrees') return { result: (await askJob(host, { root: String($.plugin.root), version: VERSION, kind: 'worktrees', args: { self: startDir }, key: startDir, eta: await etaOf(host) })).text } as any
      if (e.action === 'prune-worktrees') { // removes the SAFE worktrees (git worktree remove, never --force, branches stay): only on the user's own recorded words; the removal is a background job
        const busy = await busyText(host)
        if (busy) return { result: busy, isError: true } as any
        const g = await pruneAuthorize(host)
        if (!g.ok) return { result: g.text, isError: true } as any
        return { result: (await askJob(host, { root: String($.plugin.root), version: VERSION, kind: 'prune', args: { self: startDir }, reuse: false })).text } as any
      }
      if (e.action === 'selftest') { // the runtime selftest (selftest.ts): bounded 10 s per check, 60 s in all; the result is also written to ~/.lean-agent/selftest.json
        const o = await askJob(host, { root: String($.plugin.root), version: VERSION, kind: 'selftest', args: { root: String($.plugin.root), version: VERSION, env: await selftestEnv($), force: true, verbose: String(e.name ?? '') === 'all' }, key: String(e.name ?? '') === 'all' ? 'all' : '', reuse: false })
        return { result: o.text } as any
      }
      if (e.action === 'cleanup') return { result: (await askJob(host, { root: String($.plugin.root), version: VERSION, kind: 'cleanup', args: { mode: 'dry', self: startDir }, key: 'dry' })).text } as any // read-only dry run per category (cleanup.ts): a background job
      if (e.action === 'cleanup-run') { // ONE pass now (the same limits as the daily one): only on the user's own recorded words "cleanup now"
        const busy = await busyText(host)
        if (busy) return { result: busy, isError: true } as any
        const g = await cleanupAuthorize(host)
        if (!g.ok) return { result: g.text, isError: true } as any
        return { result: (await askJob(host, { root: String($.plugin.root), version: VERSION, kind: 'cleanup', args: { mode: 'run', self: startDir }, key: 'run', reuse: false })).text } as any
      }
      return { result: 'doctor: action must be check, fix, migrate, stats, summary, compare, export, mcp-env, mcp, dismiss-old-desk, refusals, memory, window, budget-reset, worktrees, prune-worktrees, cleanup, cleanup-run, selftest or job', isError: true } as any
    } catch (err) {
      return { result: `doctor failed: ${String((err as Error)?.message ?? err)}`, isError: true } as any
    }
  })).catch(($, e: any, next) => caught('tool.call:lean_doctor', $, e, next))

  on('tool.call', { tool: `mcp__lean-agent__${RUN}` as const }, async ($, e: any) => hooked('tool.call:lean_run', $, e, async () => {
    const halted = await stopCheck($, e)
    if (halted) return { result: halted.deny, isError: true } as any
    if (role.kind !== 'thread') await redetect($, undefined, true)
    if (role.kind !== 'thread') return { result: await roleReport(hostOf($), { tool: RUN, need: 'thread', role, startDir, sid: lastSid }), isError: true } as any
    if (e.context === true && !e.agentId) {
      // what fills this thread's context (the same line as the warn line, contextstat.ts), by script from its own transcript
      const u = Number((await bounded($, Promise.resolve($.session.usage()), 'session.usage').catch(() => null))?.context?.tokens)
      const sid = lastSid || String(await bounded($, Promise.resolve($.session.id()), 'session.id').catch(() => ''))
      const text = await sessionBreakdown(hostOf($), await homeDir(hostOf($)), sid, Number.isFinite(u) ? u : lastTokens, (await threadLimits(hostOf($))).limit)
      return { result: text || 'no transcript found for this session yet' } as any
    }
    if (e.checkpoint !== undefined && !e.agentId) {
      // the thread restarts itself (checkpoint.ts): snapshot, notes check, marker; the desk's timer starts the fresh session with `next` as its last instruction
      const c = e.checkpoint && typeof e.checkpoint === 'object' && !Array.isArray(e.checkpoint) ? e.checkpoint : {}
      const sid = lastSid || String(await bounded($, Promise.resolve($.session.id()), 'session.id').catch(() => ''))
      const u = Number((await bounded($, Promise.resolve($.session.usage()), 'session.usage').catch(() => null))?.context?.tokens)
      const r = await requestCheckpoint(hostOf($), role.id, { sid, next: String(c.next ?? ''), source: 'call', tokens: Number.isFinite(u) ? u : lastTokens ?? undefined, snapshot: { edited: takeEdited(), tasks: currentTasks() } })
      return { result: r.text, ...(r.ok ? {} : { isError: true as const }) } as any
    }
    if (e.pull !== undefined && !e.agentId) {
      // the pull list of a core restart prompt (pull.ts): a section of the reports / notes / brief / snapshot / preflight, never the whole store
      return { result: await pullText(hostOf($), await homeDir(hostOf($)), role.id, String(e.pull), typeof e.section === 'string' ? e.section : '') } as any
    }
    if (e.ci !== undefined) {
      // the read-only CI check (a thread and its workers): argv-only az / gh reads, waits inside the tool
      try {
        if (String(e.command ?? '').trim()) throw new Error('give either command or ci, not both')
        if (!e.ci || typeof e.ci !== 'object' || Array.isArray(e.ci)) throw new Error('ci is an object {host, ...}')
        const r = await runCi(hostOf($), e.ci)
        return { result: r.failed ? await azThread(hostOf($), role.id, r.text) : r.text, ...(r.failed ? { isError: true as const } : {}) } as any
      } catch (err) {
        const why = await azThread(hostOf($), role.id, `lean_run refused: ${String((err as Error)?.message ?? err)}`)
        await logRefusal(hostOf($), { role: 'thread', rule: 'run-refused', text: why, tool: RUN, thread: role.id, version: VERSION })
        return { result: why, isError: true } as any
      }
    }
    if (e.get !== undefined) {
      // a forge READ by the mod (a thread and its workers): GET only, the Azure token on curl's stdin, never in a shell
      try {
        if (String(e.command ?? '').trim() || e.ci !== undefined) throw new Error('give one of command, ci or get')
        if (!e.get || typeof e.get !== 'object' || Array.isArray(e.get)) throw new Error('get is an object {host, ...}')
        const r = await runGet(hostOf($), e.get)
        return { result: r.text } as any
      } catch (err) {
        const why = await azThread(hostOf($), role.id, `lean_run refused: ${String((err as Error)?.message ?? err)}`)
        await logRefusal(hostOf($), { role: 'thread', rule: 'run-refused', text: why, tool: RUN, thread: role.id, version: VERSION })
        return { result: why, isError: true } as any
      }
    }
    if (e['pr-guide'] !== undefined && e['pr-guide'] !== false) {
      // the repo's PR guidelines (template, title pattern, owners) by script, and the lint of a PR text: read-only (prguide.ts, prchecks.ts)
      try {
        if (String(e.command ?? '').trim() || e.ci !== undefined || e.get !== undefined) throw new Error('give one of command, ci, get, pr-guide or pr-changes')
        return { result: await runPrGuide(hostOf($), role.id, e['pr-guide'], e.cwd) } as any
      } catch (err) {
        const why = await azThread(hostOf($), role.id, `lean_run refused: ${String((err as Error)?.message ?? err)}`)
        await logRefusal(hostOf($), { role: 'thread', rule: 'run-refused', text: why, tool: RUN, thread: role.id, version: VERSION })
        return { result: why, isError: true } as any
      }
    }
    if (e['pr-changes'] !== undefined) {
      // the changed files of a PR with their added / removed line ranges, by script from the forge's own diff (no checkout, no git ref)
      try {
        if (String(e.command ?? '').trim() || e.ci !== undefined || e.get !== undefined) throw new Error('give one of command, ci, get or pr-changes')
        return { result: await runPrChanges(hostOf($), role.id, e['pr-changes']) } as any
      } catch (err) {
        const why = await azThread(hostOf($), role.id, `lean_run refused: ${String((err as Error)?.message ?? err)}`)
        await logRefusal(hostOf($), { role: 'thread', rule: 'run-refused', text: why, tool: RUN, thread: role.id, version: VERSION })
        return { result: why, isError: true } as any
      }
    }
    if (e.agentId) return { result: "lean_run is the thread's own tool: a worker runs its one step with its own tools", isError: true } as any
    try {
      const home = await homeDir(hostOf($))
      if (GATES_RE.test(String(e.command ?? '').trim())) { // the project's gates by the mod, no model call (gates.ts)
        const g = await runGates(hostOf($), { command: String(e.command), cwd: typeof e.cwd === 'string' && e.cwd ? e.cwd : undefined, home })
        await noteRun(hostOf($), role.id, typeof e.cwd === 'string' ? e.cwd : '', g.ok ? 0 : 1, g.text.split('\n')[0] ?? '')
        return { result: g.text, ...(g.ok ? {} : { isError: true as const }) } as any
      }
      const r = await runSummary(hostOf($), { command: String(e.command ?? ''), cwd: typeof e.cwd === 'string' && e.cwd ? e.cwd : undefined, home })
      await noteRun(hostOf($), role.id, typeof e.cwd === 'string' ? e.cwd : '', r.exit, r.body.split('\n')[0] ?? '') // the commit this run was on (a PR without a green run opens as a draft)
      const said = await noteRunUse(hostOf($), String(e.command ?? ''), role.id, r.exit) // an adopted script run here counts as one run through Bash does (it never stops the command)
      return { result: said ? `${runText(r)}\n${said}` : runText(r), ...(r.exit === 0 ? {} : { isError: true as const }) } as any
    } catch (err) {
      const why = await azThread(hostOf($), role.id, `lean_run refused: ${String((err as Error)?.message ?? err)}`)
      await logRefusal(hostOf($), { role: 'thread', rule: 'run-refused', text: why, tool: RUN, thread: role.id, version: VERSION })
      return { result: why, isError: true } as any
    }
  })).catch(($, e: any, next) => caught('tool.call:lean_run', $, e, next))

  for (const t of THREAD_TOOLS) {
    on('tool.call', { tool: `mcp__lean-agent__${t.name}` as const }, async ($, e: any) => hooked(`tool.call:${t.name}`, $, e, async () => {
      if (role.kind === 'thread') await touchActivity(hostOf($), await homeDir(hostOf($)), role.id, t.name === 'lean_report' ? 'report' : 'tool', t.name === 'lean_report')
      const halted = await stopCheck($, e)
      if (halted) return { result: halted.deny, isError: true } as any
      if (role.kind !== 'thread') await redetect($, undefined, true) // a stale role never refuses: look once more (session id, folder)
      if (role.kind !== 'thread') return { result: await roleReport(hostOf($), { tool: t.name, need: 'thread', role, startDir, sid: lastSid }), isError: true } as any
      // a review thread's done report needs a lean_review record of the sha it reviewed; the evidence is appended from the store (reviewevidence.ts)
      const gate = t.name === 'lean_report' && typeof e.text === 'string' && !e.agentId ? await reviewReport(hostOf($), role.id, String(e.state ?? ''), e.text).catch(() => null) : null
      if (gate && !gate.ok) {
        await logRefusal(hostOf($), { role: 'thread', rule: 'review-report-gate', text: gate.text.split('\n')[0]!.slice(0, 200), tool: t.name, thread: role.id, version: VERSION })
        return { result: gate.text, isError: true } as any
      }
      const gated = gate ? { ...e, text: gate.text } : e
      // lean_compare needs the plugin root (the thread-shaped folder's CLAUDE.md, --plugin-dir for a dev copy): answered here
      const out = t.name === 'lean_compare'
        ? await compare(hostOf($), $.plugin.root, { project: str(e.project) || str((await readJson<{ project?: string }>(hostOf($), `${threadsDir(await homeDir(hostOf($)))}/${role.id}/thread.json`, {})).project), mode: str(e.mode) || 'task', task: typeof e.task === 'string' ? e.task : '', model: str(e.model) || undefined, maxUsd: typeof e.maxUsd === 'number' ? e.maxUsd : undefined }, 'thread', role.id)
        // every other tool: a done / blocked report and every question also goes straight to the desk's session (the inbox keeps it either way)
        : await threadTool(hostOf($), role.id, t.name, gated, (sid, text) => $.session.send({ to: { sessionId: sid }, text }), String($.plugin.root))
      await ensureGitHooks(hostOf($)).catch(() => undefined) // lean_* tools may change projects.json
      // a thread that reports done is asked once per session whether a step could have been a script (never a worker's call)
      const ask = t.name === 'lean_report' && out.ok && e.state === 'done' && !e.agentId ? doneQuestion(role.id) : null
      // a report that asks the desk for a restart is one: the mod makes the checkpoint restart itself (checkpoint.ts; the desk gets one line when it is done)
      let cp = ''
      if (t.name === 'lean_report' && out.ok && !e.agentId && e.state !== 'done' && e.state !== 'blocked' && asksRestart(e.text) && !String(e.text).trim().endsWith('?')) {
        const sid = lastSid || String(await bounded($, Promise.resolve($.session.id()), 'session.id').catch(() => ''))
        const r = await requestCheckpoint(hostOf($), role.id, { sid, next: announcedNext(String(e.text)) ?? 'continue your task from scratch/notes.md and your last report', source: 'report', tokens: lastTokens ?? undefined, snapshot: { edited: takeEdited(), tasks: currentTasks() } })
        cp = r.text
      }
      // a report that says the work is ready to push gets the PR guide check of the intended text and, when it fails, the template skeleton (prready.ts): fixed before the push is refused
      const ready = t.name === 'lean_report' && out.ok && !e.agentId ? await readyCheck(hostOf($), role.id, { state: String(e.state ?? ''), text: String(e.text ?? ''), cwd: e.cwd }).catch(() => null) : null
      // the branch-name rule (branchname.ts): a name that breaks it is warned about at the TOP of the answer, before the push is asked for
      const branchWarn = t.name === 'lean_report' && out.ok && !e.agentId ? await readyBranchNote(hostOf($), role.id, { state: String(e.state ?? ''), text: String(e.text ?? ''), cwd: e.cwd }).catch(() => null) : null
      return { result: [branchWarn, out.text, ask, cp, ready].filter(Boolean).join('\n'), ...(out.ok ? {} : { isError: true as const }) } as any
    })).catch(($, e: any, next) => caught(`tool.call:${t.name}`, $, e, next))
  }

  // desk: a thread's direct message (this plugin's own `$.session.send`) arrived, so its inbox row is delivered and the next prompt
  // does not hand it over again. Everything is passed on unchanged.
  on('session.receive', async ($, e: any, next) => hooked('session.receive', $, e, async () => {
    if (role.kind === 'desk' && e?.origin?.plugin === 'lean-agent' && typeof e.text === 'string') await markDelivered(hostOf($), e.text).catch(() => false)
    // thread: the desk's direct message arrived (deliver-to-thread.ts): its inbox lines are handed over (the mark in the text), and the arrival is activity
    // (the desk's check "did it start a turn?" reads activity.json)
    if (role.kind === 'thread' && typeof e?.text === 'string' && e.text.startsWith('[lean-agent] message from the desk')) {
      const host = hostOf($)
      // (1.0.33: it arrived, the model has not read it yet: it counts as consumed when a model request that STARTED after this answered, register.tsx turn.step)
      const n = wakeUpTo(e.text)
      if (n !== null) wakeAt = Math.max(wakeAt ?? 0, n)
      await touchActivity(host, await homeDir(host), role.id, 'prompt', true)
    }
    return next(e)
  })).catch(($, e: any, next) => caught('session.receive', $, e, next))

  // every tool: guards first (fail closed), then delivery of queued messages to a busy session
  on('tool.call', async ($, e: any, next) => hooked('tool.call', $, e, async () => {
    const host = hostOf($)
    await lateStart($, 'tool.call')
    await heartbeat($, 'tool.call')
    if (role.kind === 'thread') await touchActivity(host, await homeDir(host), role.id, e.agentId ? 'worker' : 'tool') // the stall watchdog's clock (stall.ts): the thread's or a worker's tool call
    if (role.kind === 'thread' && !e.agentId) facts.calls++ // the turn record's tool-call count (turnreason.ts)
    if (role.kind === 'thread' && !e.agentId) await seenFirst(host, role.id) // a tool call is the session at work too (firstturn.ts)
    const halted = await stopCheck($, e)
    if (halted) {
      if (role.kind === 'thread' && !e.agentId) {
        facts.denied++
        facts.deniedText = String(halted.deny ?? '')
      }
      return { deny: halted.deny } as any
    }
    const atype = await agentType($, e.agentId, e)
    const gctx = { role, cwd, agentType: atype, agentId: e.agentId, version: VERSION, root: String($.plugin.root ?? '') }
    const rname = atype || e.agentId ? 'worker' : role.kind // the role field of every refusal / missing-tool record
    const why = await decide(host, gctx, e)
    if (why) {
      if (role.kind === 'thread' && !e.agentId) {
        facts.denied++
        facts.deniedText = why
      }
      const rule = ruleOf(why, atype ?? '')
      // a step-budget refusal names the job, the run's tool-call count and budget and the brief's size, so an export can tell a budget that is too small for the job from a brief that is too big
      const over = rule === 'worker-step-budget' && e.agentId ? takeOver(String(e.agentId)) : null
      const brief = over ? await workerBrief(host, gctx).catch(() => ({}) as { job?: string; chars?: number }) : {}
      await logRefusal(host, { role: rname, rule, text: why, agent: atype, tool: e.tool, thread: role.kind === 'thread' ? role.id : undefined, version: VERSION, ...(over ? { ...brief, calls: over.calls, budget: over.budget, run: String(e.agentId).replace(/[^A-Za-z0-9]/g, '').slice(-6) } : {}) }) // for the feedback export (feedback.ts: the one writer)
      return { deny: why } as any
    }
    const octx: OCtx | null = role.kind === 'plain' ? null : { kind: role.kind, agentType: atype, agentId: e.agentId, home: await homeDir(host), threadDir: role.kind === 'thread' ? `${threadsDir(await homeDir(host))}/${role.id}` : undefined, cwd }
    // the thread's own work let through by a fallback: after a denied worker call (`delegation-denied`) or under the user's grant (`self-edit-grant`): counted
    if (octx && role.kind === 'thread' && !e.agentId && ['Edit', 'Write', 'NotebookEdit', 'Read', 'Grep', 'Glob'].includes(String(e.tool))) {
      const via = fallbackUsed({ ...octx, selfEdit: await selfEditRoots(host, role.id).catch(() => []) }, e)
      if (via === 'self-edit-grant') await logRefusal(host, { role: 'thread', rule: via, text: `${via}: the thread's own ${e.tool} inside a worktree the user let it edit itself; the permission check still judges it`, tool: e.tool, thread: role.id, version: VERSION }).catch(() => undefined) // (the denied fallback is one row per denial, written when it was denied)
    }
    // the thread's grants for the worker it spawns: recorded when the Agent call starts, bound to the subagent, released when the SUBAGENT ends
    // (a background launch returns at once; a foreground call is released at return)
    const g = role.kind === 'thread' && !e.agentId && (e.tool === 'Agent' || e.tool === 'Task') ? parseGrants(e.prompt) : null
    const gcall = g && hasGrants(g) ? String(e.toolUseId ?? `g${++grantSeq}`) : ''
    if (role.kind === 'thread' && !e.agentId && (e.tool === 'Agent' || e.tool === 'Task') && typeof e.subagent_type === 'string') noteAgentCall(`${threadsDir(await homeDir(host))}/${role.id}`, e.subagent_type, jobOf(e.prompt), typeof e.effort === 'string' ? e.effort.trim().toLowerCase() : undefined) // pairs with the SubagentStart that follows (answers.ts)
    const gopts = { sid: lastSid || undefined, ttlMin: (await loadOrch(host).catch(() => undefined))?.grantTtlMin }
    if (gcall) {
      try {
        await recordGrant(host, role, gcall, typeof e.subagent_type === 'string' ? e.subagent_type : undefined, { ...g!, chars: String(e.prompt ?? '').length }, gopts)
      } catch (err) {
        if (octx) orchEnd(octx, e) // the slot the guard counted is free again: the call never ran
        throw err
      }
    }
    // a call's input is NEVER changed here (auto mode rejects a call whose input a hook changed after it reviewed it): the foreground is
    // asked for in the agent descriptions and the briefs (run_in_background: false); a background worker's result is cut when it arrives
    const audited = role.kind === 'thread' && !e.agentId && isAuditorCall(e)
    let r: any
    let launch: { async: boolean; agentId?: string } | undefined
    try {
      r = await next(e)
      launch = e.tool === 'Agent' || e.tool === 'Task' ? launchOf(r, texts(r?.result).join('\n')) : undefined
    } catch (err) {
      await noteMissingTool(host, gctx, rname, e, String((err as Error)?.message ?? err)) // a tool the session or worker does not have
      if (role.kind === 'thread' && !e.agentId && (e.tool === 'Agent' || e.tool === 'Task') && classifierDenial(String((err as Error)?.message ?? err))) await noteDenied($, role, cwd, deniedSeen, { tool_name: e.tool, tool_use_id: e.toolUseId, tool_input: { subagent_type: e.subagent_type, prompt: e.prompt } }, 'Agent call error', String((err as Error)?.message ?? err)).catch(() => undefined)
      throw err
    } finally {
      if (gcall) await releaseGrant(host, role, gcall, { ...gopts, async: launch?.async, agentId: launch?.agentId }).catch(() => undefined)
      if (octx) orchEnd(octx, e, launch) // a worker's slot (threads.workers) is free again, a background worker's when it ends
    }
    // a background worker was launched by this thread's session: the list of running ones is kept for the handover and a checkpoint restart (a new session must not wait for it, oldworkers.ts)
    if (octx?.threadDir && role.kind === 'thread' && !e.agentId && launch?.async && lastSid) await writeWorkers(host, role.id, lastSid, liveWorkers(octx.threadDir)).catch(() => undefined)
    // the worker RAN (a real result, or a background launch accepted): one try of this brief is used; a denied, rejected or errored call uses none
    if (octx && !e.agentId && r?.deny === undefined && !r?.isError && !r?.result?.isError) {
      // the run record (workerruns.ts: stats by tier and job, the haiku record of a project); written before orchRan counts this try
      if (role.kind === 'thread' && isSmall(typeof e.subagent_type === 'string' ? e.subagent_type : '') && !launch?.async) await recordWorkerCall(host, { thread: role.id, project: await threadProject(host).catch(() => ''), agent: String(e.subagent_type), job: jobOf(e.prompt), text: texts(r?.result).join('\n'), retried: retryCount(role.id, e.prompt) >= 1 }).catch(() => undefined)
      orchRan(octx, e)
    }
    if (r?.isError || r?.result?.isError) await noteMissingTool(host, gctx, rname, e, texts(r?.result).join(' ')) // the tool failure: not available / not connected
    // the classifier's denial arrives as the Agent call's own error result: the thread's own work in its worktrees is allowed from now on (denial.ts)
    if (role.kind === 'thread' && !e.agentId && (e.tool === 'Agent' || e.tool === 'Task') && (r?.isError || r?.result?.isError)) {
      const said = texts(r?.result).join('\n')
      if (classifierDenial(said)) await noteDenied($, role, cwd, deniedSeen, { tool_name: e.tool, tool_use_id: e.toolUseId, tool_input: { subagent_type: e.subagent_type, prompt: e.prompt } }, 'Agent call result', said).catch(() => undefined)
    }
    if (role.kind === 'thread' && !e.agentId && (e.tool === 'Agent' || e.tool === 'Task') && r?.deny === undefined) await noteWorkerLines(host, role.id, atype, e, texts(r?.result).join('\n')) // `split:` / `missing:` / `refused:` answers
    // the reviewer's JSON block is saved to scratch/review-<area>-<pass>.json before anything cuts the result: a restart of the thread keeps it (reviewsave.ts)
    if (role.kind === 'thread' && !e.agentId && (e.tool === 'Agent' || e.tool === 'Task') && /(^|:)reviewer$/.test(String(e.subagent_type ?? '')) && r?.deny === undefined && !launch?.async) await saveReviewerBlock(host, role.id, String(e.prompt ?? ''), texts(r?.result).join('\n')).catch(() => undefined)
    // a reviewer that ended with no report: the thread is told by script, never left with an empty result (reviewdelivery.ts, synthesised line)
    if (role.kind === 'thread' && !e.agentId && (e.tool === 'Agent' || e.tool === 'Task') && /(^|:)reviewer$/.test(String(e.subagent_type ?? '')) && r?.deny === undefined && !launch?.async) {
      const line = notDeliveredLine(role.id, texts(r?.result).join('\n'))
      if (line) r = { ...r, context: [...(r?.context ?? []), line] }
    }
    await feedbackOf(host, e, r).catch(() => undefined)
    // a worker brief over 1500 characters while the thread has notes / scratch files: one soft hint, point at the file (briefsize.ts)
    if (role.kind === 'thread' && !e.agentId && (e.tool === 'Agent' || e.tool === 'Task') && r?.deny === undefined && octx?.threadDir && isSmall(typeof e.subagent_type === 'string' ? e.subagent_type : '')) {
      const hint = await briefHint(host, String(e.prompt ?? ''), octx.threadDir).catch(() => null)
      if (hint) r = { ...r, context: [...(r?.context ?? []), hint] }
      // a worker that ended on its turn limit (note made at its stop) and an oversize edit brief (workerstop.ts): lines for the thread, never a refusal
      const lines = [takeLimitNote(agentIdIn(texts(r?.result).join('\n'))), launch?.async || !/(^|:)worker-/.test(String(e.subagent_type)) ? '' : oversizeBrief(String(e.prompt ?? ''), jobOf(e.prompt))].filter(Boolean) as string[]
      if (lines.length) r = { ...r, context: [...(r?.context ?? []), ...lines] }
    }
    // a `git commit -m "... #<id> ..."` on an Azure DevOps origin: "#<id>" is a WORK ITEM there, a PR is "!<id>" (adotext.ts): one hint line, never a refusal
    if (role.kind === 'thread' && e.tool === 'Bash' && r?.deny === undefined && !r?.isError && typeof e.command === 'string' && /\bcommit\b/.test(e.command)) {
      const line = await commitHint(host, role.id, e.command, typeof cwd === 'string' ? cwd : '').catch(() => '')
      if (line) r = { ...r, context: [...(r?.context ?? []), line] }
    }
    // execution model: the desk's results and a worker's Agent result are cut (head + tail, the full text a file), config deskToolResultChars / agentResultChars
    if (octx && r?.deny === undefined && !e.agentId && !launch?.async) { // (an async launch has no report to cut yet)
      const oc = await loadOrch(host).catch(() => ({ on: false, deskChars: 0, agentChars: 0 }))
      if (oc.on && role.kind === 'desk') r = await capTo(host, 'desk', r, oc.deskChars).catch(() => r)
      else if (oc.on && role.kind === 'thread' && (e.tool === 'Agent' || e.tool === 'Task') && isSmall(typeof e.subagent_type === 'string' ? e.subagent_type : '')) {
        const untrimmed = r
        r = jobResult(r, jobOf(e.prompt)) // the result is cut to its job's schema (jobs.ts), then to agentChars
        if (r !== untrimmed) await logRefusal(host, { role: 'worker', rule: 'result-trimmed', text: `worker result outside the ${jobOf(e.prompt)} schema, trimmed`, agent: atype ?? String(e.subagent_type ?? ''), tool: e.tool, thread: role.id, version: VERSION }) // counted in the feedback export
        r = await capTo(host, role.id, r, oc.agentChars).catch(() => r)
      }
    }
    // an oversized Bash or MCP result of a thread's main loop is cut before it enters the conversation (cap.ts); the full text is a file
    // (a worker's MCP result too: it is the worker's context that it would fill)
    if (role.kind === 'thread' && (!e.agentId || String(e.tool ?? '').startsWith('mcp__')) && r?.deny === undefined) r = await capResult(host, role.id, String(e.tool ?? ''), r, { worker: !!e.agentId, command: typeof e.command === 'string' ? e.command : undefined }).catch(() => r)
    // a script auditor's LEAN-AUDIT line: the mod records the verdict (and tells the thread what the rules made of it)
    if (audited && role.kind === 'thread' && r?.deny === undefined) {
      const reply = texts(r?.result).join('\n')
      await markAuditStarted(host, role.id, String(e.prompt ?? '')).catch(() => false) // the call went through (not denied): an audit of this text is under way (record-audit needs it)
      const said = await auditFromReply(host, role.id, reply, String(e.prompt ?? '')).catch(() => null)
      // (a call that came back as "Async agent launched": say that no verdict was recorded yet)
      const lost = !said && /async agent launched/i.test(reply) ? AUDIT_ASYNC_NOTE : ''
      const notes = [...(said ? [said] : []), ...(lost ? [lost] : [])]
      if (notes.length) r = { ...r, context: [...(r.context ?? []), ...notes] }
    }
    // the thread's usage counter: which MCP servers and skills it really called (names and counts, never arguments); a worker's
    // call counts for the thread. This is what a project profile is learned from.
    if (role.kind === 'thread' && r?.deny === undefined) await noteToolUse(host, role.id, String(e.tool ?? ''), e).catch(() => false)
    if (role.kind === 'thread' && !e.agentId && r?.deny === undefined) noteToolResult(String(e.tool ?? ''), texts((r as any)?.result).join(' '), await host.clock.now()) // the last tool result, in memory (synthline.ts)
    // a thread that reported blocked with an approval and now calls a tool has carried on: its "needs your yes" card ends (approvals.ts)
    if (role.kind === 'thread' && !e.agentId) await noteCall(host, role.id, String(e.tool ?? '')).catch(() => false)
    if (role.kind === 'thread' && r?.deny === undefined) await clearPermission(host, role.id).catch(() => undefined) // a call completed: the permission it asked for was answered (permwait.ts)
    // learned rules for a thread and its subagents: the engine loads them only beneath the session root, so the mod appends the rules
    // whose `paths:` match the files this call touches, once per context (ruleload.ts)
    if (role.kind === 'thread' && r?.deny === undefined) {
      try {
        const text = await ruleContext(host, { session: lastSid, agent: typeof e.agentId === 'string' ? e.agentId : '', thread: role.id }, String(e.tool ?? ''), e, { threadProject: await threadProject(host), engineRoot: seenRoot, cwd: typeof e.cwd === 'string' && e.cwd ? e.cwd : cwd, repoCounts: /^(lean-agent:)?reviewer$/.test(atype ?? '') })
        if (text) r = { ...r, context: [...(r?.context ?? []), text] }
      } catch {
        /* rules are optional: the tool result goes through unchanged */
      }
    }
    // a small worker at 75% of its step budget: its next tool result says how many calls are left (orchestrate.ts takeStepNote)
    if (e.agentId && r?.deny === undefined && isSmall(atype)) {
      const left = takeStepNote(e.agentId)
      if (left) r = { ...r, context: [...(r?.context ?? []), left] }
    }
    // (below, for the main loop only: the queued messages / reports)
    if (e.agentId || r?.deny !== undefined) return r
    const lines: string[] = []
    try {
      const batch = role.kind === 'thread' ? await takeBatch(host, role.id, { defer: n => void (wakeAt = Math.max(wakeAt ?? 0, n)) }) : role.kind === 'desk' ? await takeReports(host) : null
      if (batch) lines.push(batch)
      const hint = octx?.threadDir ? takeDeniedHint(octx.threadDir) : null // a worker call was denied by the permission check: said once
      if (hint) lines.push(hint)
      const slices = octx?.threadDir ? takeSliceNote(octx.threadDir) : null // the 11th fallback slice of a denied reader: "you are reading a long source yourself"
      if (slices) lines.push(slices)
      const warn = await warnNote($, host, texts(r?.result).join('').length) // the context is at the warn level: ONE line per session, "write what you have learned to scratch/notes.md" (scratchnotes.ts)
      if (warn) lines.push(warn)
      // a rule with a trigger (a commit, a finished step, a push, a PR opened): one line with its output path, at most one per turn (memoryindex.ts)
      const trig = (r as any)?.isError === true ? null : await triggerOnTool(host, role, String(e.tool ?? ''), e).catch(() => null)
      if (trig) lines.push(trig)
    } catch {
      /* delivery is retried at the next call */
    }
    return lines.length ? { ...r, context: [...(r.context ?? []), ...lines] } : r
  })).catch(($, e: any, next) => (next.called ? next(e) : { deny: 'lean-agent guard failed' })) // (the guards fail CLOSED: a deny, unless the call already went on; written literally: the engine reads a guard's .catch for its deny. runHooked already recorded the error)

  // memory: the project's saved facts as a short session section for a thread and its workers
  on('prompt.compose', async ($, e: any, next) => hooked('prompt.compose', $, e, async () => {
    const r0: any = await next(e)
    let r: any = r0
    try {
      const text = await memorySection(hostOf($), role)
      const sections = [...(text ? [{ id: 'lean-agent:memory', text, scope: 'session' }] : []), ...(role.kind === 'thread' && rulesSection ? [{ id: 'lean-agent:rules', text: rulesSection, scope: 'session' }] : []), ...(skew ? [{ id: 'lean-agent:skew', text: `[lean-agent] ${skew}`, scope: 'session' }] : [])]
      if (sections.length && r?.sections) r = { ...r, sections: [...r.sections, ...sections] }
    } catch {
      /* the prompt goes out without it */
    }
    return withReportRule(r, role.kind) // the report rule (endnudge.ts) is the FIRST section of every thread session, no size cap touches it
  }))

  // handoff notes before a compaction (threads and desk), so Resume/Start can rebuild from notes.md
  on('session.compact', async ($, e: any, next) => hooked('session.compact', $, e, async () => {
    try {
      if (!e.agentId) await writeCompactNotes(hostOf($), role, e.messages ?? [])
    } catch {
      /* compaction goes on without notes */
    }
    const res: any = await next(e)
    const went = !(res && res.skip !== undefined) // the compaction went ahead (a veto or skip says so on the result)
    if (!e.agentId && went) forgetContext() // compacted: the context size is read again at the next request
    // the rule text a thread was given is summarised away: it may be given again (its `_project.md` is a prompt section and stays);
    // only when the compaction really went ahead (a skipped one keeps the text in context: giving it again would be a duplicate)
    if (role.kind === 'desk' && !e.agentId && went) await forgetSeen(hostOf($)).catch(() => undefined) // the table the desk was handed is summarised away: the next news hands it again
    if (role.kind === 'thread' && went) await resetContext(hostOf($), typeof e.agentId === 'string' ? e.agentId : '', await threadProject(hostOf($)).catch(() => '')).catch(() => undefined)
    return res
  }))

  on('prompt.submit', async ($, e: any, next) => hooked('prompt.submit', $, e, async () => {
    const host = hostOf($)
    await lateStart($, 'prompt.submit')
    await redetect($)
    await heartbeat($, 'prompt.submit')
    // a desk that a newer one replaced (desk.json names the other session) answers with one line and acts on nothing: no pin, no reports taken (deskauto.ts)
    if (role.kind === 'desk' && !e.agentId) {
      const gone = await retiredInfo(host, lastSid)
      if (gone) return next({ ...e, context: [...(e.context ?? []), retiredLine(gone)] })
    }
    // the user's own typed words in a thread's pane: a chat turn, not a work turn: the end-nudge leaves its end alone (endnudge.ts, noteTurnEnd `human`)
    if (role.kind === 'thread' && !e.agentId && isHumanPrompt(e, await $.session.surfaces().then((ss: readonly string[]) => ss.some(x => x !== 'terminal')).catch(() => false))) humanTurn = true
    if (role.kind === 'desk') {
      await deskModelCheck($, '', true) // the pin holds before the turn runs (deskmodel.ts)
      promptSeen = true // a switch after this point (command / picker) is the person's own and is kept for the session
      // the user's own typed words (the engine's origin 'composer' / 'bridge', never an injected prompt): what an advance accept rests on (humanprompts.ts)
      // (and the user's own "stop writes" / "revoke" takes the written approvals back, deskwrites.ts)
      const inApp = await $.session.surfaces().then((ss: readonly string[]) => ss.some(x => x !== 'terminal')).catch(() => false) // the desktop app's typed turn is origin 'sdk'
      if (!e.agentId && (await recordHumanPrompt(host, e, inApp).catch(() => false))) { await revokeByWords(host, e.text).catch(() => undefined); await withdrawByWords(host, e.text, (thread, text) => leanThread(host, $.plugin.root, { action: 'send', tN: thread, text, internal: true }).then(() => undefined)).catch(() => undefined); await revokeMcpByWords(host, e.text).catch(() => undefined); await revokeSelfEditByWords(host, e.text).catch(() => undefined) }
      // the first typed message of a freshly restarted desk: a lone "." means "continue from the handover" (dotcontinue.ts; the words above saw the typed text)
      const dot = await dotStep(host, e, lastSid, inApp)
      if (dot) e = { ...e, text: dot }
    }
    // the user's own typed words that are a standing order (memorycapture.ts): remembered by script, one notice line; a candidate is shown once
    if ((role.kind === 'desk' || role.kind === 'thread') && !e.agentId) {
      const inApp = await $.session.surfaces().then((ss: readonly string[]) => ss.some(x => x !== 'terminal')).catch(() => false)
      pending.push(...(await memoryOnPrompt(host, e, role, inApp).catch(() => [] as string[])))
    }
    await bounded($, runStartTail(), 'start tail', BUDGET.sessionStartMs).catch(() => undefined) // (the start's own O(worktrees) work, run after the hook answered: its notes go with this prompt when it is done within the start's budget, else with the next)
    let extra: string | null = pending.length ? pending.splice(0).join('\n') : null
    try {
      let more: string | null = null
      if (role.kind === 'thread') await touchActivity(host, await homeDir(host), role.id, 'prompt', true)
      if (role.kind === 'thread') {
        // a wake / direct-send prompt carries its lines: they count as read once the model answered this turn (below), never at arrival (delivery.ts wakeUpTo)
        const upTo = e.agentId ? null : wakeUpTo(e.text)
        if (upTo !== null) {
          wakeAt = upTo
          more = null
        } else more = await takeBatch(host, role.id, { defer: n => void (wakeAt = Math.max(wakeAt ?? 0, n)) }) // (consumed when the model answered the request that carries it)
      }
      else if (role.kind === 'desk') {
        more = await takeReports(host)
        const stalled = await stallLines(host).catch(() => null) // a thread that stalled: one reminder line per desk turn while it lasts
        if (stalled) more = more ? `${more}\n${stalled}` : stalled
        const held = await holdLines(host).catch(() => null) // a covered reply waiting in its hold window (the exact text), a send held by a newer instruction (sendhold.ts)
        if (held) more = more ? `${more}\n${held}` : held
        const lim = limitLineOnce() // the desk reached its limit: its reply starts with one line saying so, once (deskcompact.ts)
        if (lim) more = more ? `${more}\n${lim}` : lim
        const tip = await takeTip(host, e.text).catch(() => null) // a coaching tip: the table in intents.ts decides, at most one line, never blocks
        if (tip) more = more ? `${more}\n${tip}` : tip
        // the table of recent threads and their deliveries (desktable.ts): built by the mod, only when there is news or the user asked for the list; the desk copies it
        const table = e.agentId ? null : await tableBlock(host, { asked: askedList(e.text), sid: lastSid }).catch(() => null)
        if (table) more = more ? `${more}\n${table}` : table
      }
      if (more) extra = extra ? `${extra}\n${more}` : more
      // memory by script (memoryindex.ts): a keyword trigger, and at most 3 items that match this prompt or brief and are not in the standing orders
      if ((role.kind === 'desk' || role.kind === 'thread') && !e.agentId) {
        const rel = await relevantOnPrompt(host, role, `${e.text ?? ''}\n${more ?? ''}`).catch(() => null)
        if (rel) extra = extra ? `${extra}\n${rel}` : rel
      }
      const nudge = role.kind === 'thread' ? await takeNudges(host) : null
      if (nudge) extra = extra ? `${extra}\n${nudge}` : nudge
      const known = role.kind === 'thread' && !e.agentId ? await scriptsLine(host, role.id) : null // the adopted scripts of its project, once (scripts.ts)
      if (known) extra = extra ? `${extra}\n${known}` : known
    } catch {
      /* the prompt goes through without it */
    }
    return next(extra ? { ...e, context: [...(e.context ?? []), extra] } : e)
  }))
  registerMs = Date.now() - tReg // (startup.ts: how long registering the hooks took)
}
