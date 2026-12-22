// THE REGISTRY of every key of ~/.lean-agent/config.json that the code reads (1.0.31): ONE table. lean_config (configtool.ts) lists, gets, sets,
// unsets and validates by it; the table of docs/config.md is generated from it (scripts/config-table.mjs); `node scripts/config-table.mjs --check` (run by
// hooks/skills-contract.test.sh) FAILS when the hooks read a key that is not here, when an entry has no description, or when docs/config.md
// drifts: add the key HERE when you add a reader.
// No imports on purpose (the table script loads this file alone). Nested ("threads": { "autoRestart" }) and flat ("threads.autoRestart")
// spellings: the writer keeps the file's style; `flat: true` marks the keys whose reader also accepts the flat spelling.

export type KeyType = 'boolean' | 'number' | 'enum' | 'string' | 'path' | 'list' | 'json'
export type Group = 'desk' | 'threads' | 'workers' | 'review' | 'budget' | 'pane' | 'feedback' | 'memory' | 'safety' | 'other'
export type Applies = 'now' | 'next-session' | 'desk-restart'
export type Entry = {
  key: string // dotted path
  type: KeyType
  default: unknown // null: not set / no limit
  description: string // ONE line, the user's wording
  group: Group
  applies: Applies
  src: string | string[] // the hooks source(s) that read it (the scan checks the key's name is in them)
  min?: number
  max?: number
  int?: boolean // whole numbers only
  zero?: boolean // 0 is allowed although below min (it means off)
  values?: readonly string[] // enum
  valueAliases?: Record<string, string> // enum: an older value the reader still accepts, and the value it stands for
  special?: readonly string[] // list: a single word that stands for the whole (e.g. all)
  shape?: 'array' | 'object' // json
  aliases?: readonly string[] // other spellings the reader accepts
  flat?: true // the reader also accepts the flat spelling "a.b"
  sensitive?: true // loosens a safety rule: changed only on the user's own typed words or their Approve
}

export const MODELS = ['haiku', 'sonnet', 'opus'] as const
export const EFFORTS = ['low', 'medium', 'high'] as const
export const GROUPS: readonly Group[] = ['desk', 'threads', 'workers', 'review', 'budget', 'pane', 'feedback', 'memory', 'safety', 'other']
export const APPLIES_TEXT: Record<Applies, string> = { now: 'takes effect now', 'next-session': 'takes effect from the next session (threads already running keep the old value)', 'desk-restart': 'takes effect after the desk restarts' }

const n = (min: number, extra: Partial<Entry> = {}): Partial<Entry> => ({ min, ...extra })
const mk = (key: string, type: KeyType, dflt: unknown, group: Group, applies: Applies, src: string | string[], description: string, x: Partial<Entry> = {}): Entry => ({ key, type, default: dflt, group, applies, src, description, ...x })
const S = { sensitive: true } as const

// 1.0.50: the model and effort preference for workers and readers (runnerpref.ts), enforced on the Agent call; unset = the desk and thread choose, as before. Opus is never a value.
const RUNNER_MODELS = ['haiku', 'sonnet'] as const
const RUNNER_KEYS: Entry[] = (['workers', 'readers'] as const).flatMap(kind => {
  return [
    mk(`${kind}.model`, 'enum', null, 'workers', 'now', 'runnerpref.ts', `Strongest model ${kind} may run on: a call above it is refused (a brief line "why-sonnet: <reason>" lets one through, recorded). Never opus. Unset: the desk and thread choose.`, { values: RUNNER_MODELS }),
    mk(`${kind}.effort`, 'enum', null, 'workers', 'now', 'runnerpref.ts', `Highest effort ${kind} may run at: a call above it is refused (a brief line "why-effort: <reason>" lets one through, recorded). Unset: the agent's own effort.`, { values: EFFORTS }),
    ...(['lookup', 'run', 'edit', 'check'] as const).flatMap(job => [
      mk(`${kind}.modelByJob.${job}`, 'enum', null, 'workers', 'now', 'runnerpref.ts', `Like ${kind}.model, for briefs whose first line is "job: ${job}" (wins over ${kind}.model).`, { values: RUNNER_MODELS }),
      mk(`${kind}.effortByJob.${job}`, 'enum', null, 'workers', 'now', 'runnerpref.ts', `Like ${kind}.effort, for briefs whose first line is "job: ${job}" (wins over ${kind}.effort).`, { values: EFFORTS }),
    ]),
  ]
})

export const REGISTRY: readonly Entry[] = [
  ...RUNNER_KEYS,
  // ---- desk ----
  mk('desk.model', 'enum', 'sonnet', 'desk', 'desk-restart', 'models.ts', 'Which model the desk session runs on.', { values: MODELS }),
  mk('desk.effort', 'enum', 'medium', 'desk', 'desk-restart', 'models.ts', 'How much effort the desk session puts in (medium since 1.0.47; it was high).', { values: EFFORTS }),
  mk('desk.blockAppModel', 'boolean', false, 'desk', 'now', 'register.tsx', 'Refuse the app switching the desk to another model (default: it asks you first).'),
  mk('desk.autoRelay', 'boolean', true, 'desk', 'now', 'register.tsx', 'Hand a thread\'s report to the desk at once, without waiting for your next message.'),
  mk('desk.autoResume', 'boolean', true, 'desk', 'now', 'limits.ts', 'Resume a thread blocked by the usage limit two minutes after the limit resets.'),
  mk('desk.autoRestart', 'boolean', false, 'desk', 'now', 'deskcompact.ts', 'Opt in to the old automatic desk restart (past the limit, after an update). Off (default): nothing restarts the desk by itself, however far over its limit; press Restart desk.'),
  mk('desk.baselineAsk', 'boolean', true, 'desk', 'now', 'deskbaseline.ts', 'The desk folder\'s settings ask before any shell command, even without the plugin. Off: only Edit / Write / NotebookEdit stay denied; an ask the baseline added is removed, yours stays.'),
  mk('desk.dotContinue', 'boolean', true, 'desk', 'now', 'dotcontinue.ts', 'After a desk restart, a first message of just "." makes the new desk continue from the handover (read it, resume the open work, say in 3 lines what is open).', { flat: true }),
  mk('desk.reportChars', 'number', 400, 'desk', 'now', 'reportdigest.ts', 'Characters of a thread report the desk gets (0 = the whole report).', n(0, { int: true })),
  mk('desk.contextLimit', 'number', 200000, 'desk', 'now', 'deskcompact.ts', 'Warning level of the desk: past this many context tokens the pane says so; the desk goes on until Restart desk. At most 90% of the model window (the older deskTokens counts when unset).', n(10000, { int: true, flat: true, aliases: ['deskTokens', 'checkpoint.deskTokens'] })),
  mk('desk.autoRestartPerDay', 'number', 12, 'desk', 'now', 'deskauto.ts', 'Only used with desk.autoRestart true: automatic desk restarts allowed per 24 hours (and at most one every 30 minutes); past it only the Restart desk button.', { min: 1, max: 100, int: true, flat: true }),
  mk('desk.connectors', 'boolean', false, 'desk', 'desk-restart', 'mcpscope.ts', 'false: the desk keeps the claude.ai connectors switched off (their tool lists cost tokens on every request; threads use them). true: the desk settings do not switch them off.', { flat: true }),
  mk('desk.closeOld', 'enum', 'stop', 'desk', 'now', 'olddesk.ts', 'After a desk restart, stop the old desk session (stop) or also remove it from the list (remove), when it is a claude --bg one; off leaves it. A desktop desk is archived by you.', { values: ['stop', 'remove', 'off'], flat: true }),
  mk('deskToolResultChars', 'number', 6000, 'desk', 'now', 'orchestrate.ts', 'Largest tool result the desk keeps whole, in characters (longer ones are cut).', n(1, { int: true, flat: true })),
  mk('notify.toast', 'boolean', true, 'desk', 'now', 'notify.ts', 'Show a toast for desk notices.'),
  mk('notify.sound', 'boolean', false, 'desk', 'now', 'notify.ts', 'Play a sound with a toast (accepted; no sound clip is bundled yet).'),
  mk('tips', 'boolean', true, 'desk', 'now', 'tips.ts', 'Show an occasional tip about a lean-agent feature.'),
  mk('tools.desk.drop', 'list', [], 'desk', 'desk-restart', ['register.tsx', 'squeeze.ts'], 'Tool names (globs allowed) taken away from the desk.'),
  mk('tools.thread.drop', 'list', [], 'threads', 'next-session', ['register.tsx', 'squeeze.ts'], 'Tool names (globs allowed) taken away from threads.'),
  mk('tools.plain.drop', 'list', [], 'other', 'next-session', ['register.tsx', 'squeeze.ts'], 'Tool names (globs allowed) taken away from plain sessions that are not the desk or a thread.'),
  mk('handover.mode', 'enum', 'core', 'desk', 'now', 'handover.ts', 'What a restarted thread gets first: core (only what changes behaviour, rest on request) or full.', { values: ['core', 'full'] }),
  mk('handoverTokens', 'number', 6000, 'desk', 'now', 'handover.ts', 'In full handover mode: the handover is cut to about this many tokens.', n(500, { int: true })),
  // ---- threads ----
  mk('threads.model', 'enum', 'sonnet', 'threads', 'next-session', 'models.ts', 'Which model new threads run on.', { values: MODELS }),
  mk('threads.remoteControl', 'enum', 'auto', 'threads', 'next-session', 'threads.ts', 'auto: your own Claude Code setting decides. on: new threads start with --remote-control (documented for interactive sessions; unconfirmed for background ones, and nothing reports it).', { values: ['auto', 'on'], flat: true }),
  mk('threads.effort', 'enum', 'medium', 'threads', 'next-session', 'models.ts', 'How much effort new threads put in (medium; high when lean.orchestrate is off).', { values: EFFORTS }),
  mk('threads.bootResume', 'boolean', true, 'threads', 'now', 'bootresume.ts', 'Resume a thread a machine restart killed (failed, no process, last seen before the boot) by itself. Never one that reported, asked, errored on its own or was stopped.'),
  mk('threads.bootResumePerHour', 'number', 6, 'threads', 'now', 'bootresume.ts', 'Most automatic restart-resumes of one thread per hour (a crash loop cannot spin).', n(0, { int: true })),
  mk('threads.bootResumePerDay', 'number', 24, 'threads', 'now', 'bootresume.ts', 'Most automatic restart-resumes of one thread per 24 hours.', n(0, { int: true })),
  mk('threads.bootResumeMax', 'number', 6, 'threads', 'now', 'bootresume.ts', 'Running-thread cap for restart-resumes: a resume counts as running; over the cap the rest is queued.', n(1, { int: true })),
  mk('threads.autoRestart', 'boolean', true, 'threads', 'now', 'autorestart.ts', 'Restart a thread by itself when its context is full (off: it stops and asks).'),
  mk('threads.stopGraceMinutes', 'number', 3, 'threads', 'now', 'autorestart.ts', 'Minutes after the stop record before a still-working thread is restarted anyway.', n(0)),
  mk('threads.autoContinue', 'boolean', true, 'threads', 'now', 'continuepending.ts', 'Continue a thread that ends its turn with "next: ..." (off: no automatic continue).'),
  mk('threads.continueSeconds', 'number', 20, 'threads', 'now', 'continuepending.ts', 'Seconds a "next: ..." turn waits before the continue message is sent.', n(1)),
  mk('threads.keepGoing', 'boolean', true, 'threads', 'now', 'continuepending.ts', 'Keep going is the standing order of every work thread (review threads excluded); a thread\'s own keep-going on / off wins.'),
  mk('threads.endNudge', 'boolean', true, 'threads', 'now', ['endnudge.ts', 'continuepending.ts'], 'A turn that ends without lean_report (done, blocked, question) is nudged by script (once per ended turn, at most twice an hour) and, still unreported after idleAlertMinutes, raised to the desk.'),
  mk('threads.requireReport', 'boolean', true, 'threads', 'now', ['endnudge.ts', 'continuepending.ts'], 'A thread whose brief asks for ONE action that ends its turn without lean_report is nudged at once with the whole report rule (a mod cannot refuse a Stop).'),
  mk('threads.idleAlertMinutes', 'number', 10, 'threads', 'now', ['threadstate.ts', 'stall.ts'], 'Minutes a thread may be idle without a report before the desk gets one notice (0 = off).', n(0)),
  mk('threads.softCheckpointTokens', 'number', null, 'threads', 'next-session', ['threadcontext.ts', 'budgetcfg.ts'], 'A work thread this big is told once to checkpoint at its next boundary (an idle one is checkpointed by script). Default: 80% of the effective thread limit (160000 of 200000).', { min: 20000, max: 400000, int: true, flat: true }),
  mk('threads.softTokens', 'number', null, 'budget', 'now', ['budgetthread.ts', 'budgetcfg.ts'], 'Optional per-thread budget in usage tokens (its own sessions only): a nudge at 80%, a desk notice at 100%, the thread goes on (none by default; 0 = none; lean_thread budget tN overrides).', { min: 0, max: 1e12, flat: true }),
  mk('tasks.splitHintTokens', 'number', 60000, 'threads', 'now', ['briefsize.ts', 'budgetcfg.ts'], 'The "split this task" hint appears only when the files a brief names add up to at least this many tokens (bytes / 4; logs, lock and build files not counted, 64 KB per file at most); 0 = no floor.', { min: 0, max: 10000000, int: true, flat: true }),
  mk('threads.hardTokens', 'number', null, 'budget', 'now', ['budgetthread.ts', 'budgetcfg.ts', 'budgettick.ts', 'guard.ts'], 'Optional per-thread hard cap in usage tokens (its own sessions only): the thread is told to report and stop, its new Agent calls are refused (none by default; 0 = none).', { min: 0, max: 1e12, flat: true }),
  mk('branches.check', 'enum', 'off', 'safety', 'now', 'branchname.ts', 'Branch-name rule (default off): off; warn (a ready-to-push report and the push say so); ask (the push also waits for one question: rename first / push as is / stop). An open PR only warns.', { values: ['off', 'warn', 'ask'], flat: true }),
  mk('branches.pattern', 'string', '<type>/<id>-<slug>', 'safety', 'now', 'branchname.ts', 'Branch name shape with <type> (branches.types), <id> (work item id) and <slug>: create the work item first, then name the branch from it.', { flat: true }),
  mk('branches.types', 'list', ['feature', 'bugfix', 'hotfix'], 'safety', 'now', 'branchname.ts', 'The type prefixes a branch name may start with.', { flat: true }),
  mk('branches.requireId', 'boolean', true, 'safety', 'now', 'branchname.ts', 'The branch name must carry a work item id (off: the id part is optional).', { flat: true }),
  mk('workitems.afterPr', 'enum', 'ask', 'threads', 'now', 'workitemflow.ts', 'After a PR is opened the mod asks for one Approve to link it to the thread\'s work item and set it to Reviewing (off: never).', { values: ['ask', 'off'], flat: true }),
  mk('workitems.reviewState', 'string', 'Reviewing', 'threads', 'now', 'workitemflow.ts', 'The state set on the thread\'s own Task or Bug after a PR opens, only when its type has it (else the closest review state of the type, or no state move).', { flat: true }),
  mk('workitems.onlyOwn', 'boolean', true, 'safety', 'now', ['owntask.ts', 'workitemflow.ts'], 'Link and move only a work item assigned to you for a PR you created (off: any work item the thread has).', { flat: true, ...S }),
  mk('workitems.defaults', 'json', null, 'threads', 'now', ['widefaults.ts', 'deskactions.ts'], 'Per ADO project, fields added to a create: {"proj-a": {"area": "proj-a\\\\Team-A", "assignedTo": "me", "rules": [{"type": "Bug|Task", "iteration": "proj-a\\\\Current"}]}}. See docs/actions.md.', { shape: 'object', flat: true, ...S }),
  mk('workitems.mergedState', 'json', null, 'threads', 'now', ['widefaults.ts', 'workitemflow.ts'], 'State asked for after the thread\'s PR merged: "Closed" or {"Bug": "Resolved", "*": "Done"}; else the first of Merged, Done, Closed, Resolved its type has.', { flat: true }),
  mk('workitems.afterMerge', 'enum', 'ask', 'threads', 'now', 'workitemflow.ts', 'After the thread\'s PR merged (its PR check reads it completed) the mod asks once to move its own Task or Bug to the merged state (off: never).', { values: ['ask', 'off'], flat: true }),
  mk('workitems.lookup', 'boolean', true, 'threads', 'now', 'workitemflow.ts', 'A request to create a work item reads your active assigned work items (read-only) to show the closest ones.', { flat: true }),
  mk('threads.escalate', 'boolean', true, 'threads', 'now', 'deliver-to-thread.ts', 'Restart a thread that ignored a message from the desk (off: ask you first).'),
  mk('threads.recentTable', 'number', 5, 'threads', 'now', 'desktable.ts', 'Rows of the desk\'s table of recently closed threads and their deliveries (at most 8 rows in all; 0 = open threads only).', n(0, { max: 8, int: true })),
  mk('threads.recentTableMinutes', 'number', 60, 'threads', 'now', 'desktable.ts', 'Minutes a closed thread stays in the desk\'s table of recent threads and deliveries.', n(0, { max: 10080, int: true })),
  mk('threads.answerWaitSeconds', 'number', 45, 'threads', 'now', 'deliver-to-thread.ts', 'Seconds a thread has to react to a message before it counts as ignored.', n(1)),
  mk('threads.waitReminderMinutes', 'number', 15, 'threads', 'now', 'deliver-to-thread.ts', 'Minutes an unanswered thread question waits before it comes back once.', n(1)),
  mk('threads.approvalNoticeMinutes', 'number', 2, 'threads', 'now', 'approvaltick.ts', 'Minutes an approval (a model ask, a remote write) may stay open before the desk gets a notice that names it.', n(1)),
  mk('threads.stuckMinutes', 'number', 10, 'threads', 'now', 'threadstate.ts', 'Minutes an unread message may wait before the thread counts as stuck.', n(1)),
  mk('threads.removeOld', 'boolean', true, 'threads', 'now', ['threadstate.ts', 'threadsessions.ts'], 'Remove the superseded sessions of a thread (folder or worktree) from the app list after a restart (claude rm, no flag).'),
  mk('threads.stallMinutes', 'number', 10, 'threads', 'now', 'threadstate.ts', 'Minutes without a tool call or report before a working thread counts as stalled.', n(1)),
  mk('threads.stallRestart', 'boolean', false, 'threads', 'now', 'threadstate.ts', 'Restart a stalled thread automatically (default: only flag it).'),
  mk('threads.restartOlder', 'enum', 'ask', 'threads', 'now', 'olderrestart.ts', 'Threads on an older plugin than installed: ask = one "Restart N older threads" step (Health card, lean_doctor); auto = idle ones restart by themselves, once per version; off = only the row.', { values: ['ask', 'auto', 'off'] }),
  mk('worktrees.pruneMinDays', 'number', 3, 'threads', 'now', 'worktreeprune.ts', 'Days a worktree must have been idle before the prune cleanup counts it as safe to remove (0 = no age rule).', n(0, { int: true, flat: true })),
  mk('worktrees.pruneUnregistered', 'boolean', false, 'threads', 'now', 'worktreeprune.ts', 'The prune cleanup also looks at linked worktrees of the repository that worktrees.json does not know (default: only registered ones).', { flat: true }),
  mk('worktrees.warnGB', 'number', 20, 'threads', 'now', 'worktreespace.ts', 'Size in GB of ~/.lean-agent/worktrees above which the doctor and the Health card show one info line (0 = never).', n(0, { flat: true })),
  // ---- the runtime selftest (selftest.ts, docs/selftest.md) ----
  mk('selftest.auto', 'boolean', true, 'other', 'now', 'selftest.ts', 'Run the runtime selftest once by itself after an update (2 minutes after the first desk start of a new version, desk idle). A failure is one notice. Off: type "run the selftest".', { flat: true }),
  mk('schedule.timeoutMinutes', 'number', 10, 'other', 'now', 'schedule.ts', 'Minutes a scheduled script may run before it is killed (docs/schedule.md); a run that was killed counts as failed.', n(1, { max: 600, int: true })),
  mk('schedule.threadMinutes', 'number', 60, 'other', 'now', 'schedule.ts', 'Minutes a scheduled thread may take before it is stopped (parked) and the run counts as failed.', n(1, { max: 1440, int: true })),
  mk('schedule.threadTokens', 'number', 300000, 'budget', 'now', 'schedule.ts', 'Usage tokens one run of a scheduled thread may spend before it is stopped (parked); the desk notice says the cap was hit.', n(20000, { max: 20000000, int: true })),
  mk('schedule.env', 'json', null, 'safety', 'now', 'schedule.ts', 'Variables of a scheduled script, per schedule: {"<name>": {"VAR": "value"}}; PATH replaces the default ("$PATH" keeps it), HOME, LANG, TZ stay; nothing of the session is passed.', { shape: 'object', ...S }),
  mk('jobs.maxMinutes', 'number', 15, 'other', 'now', 'bgjob.ts', 'Minutes a background job (worktree analysis, prune, cleanup, selftest, export) may run before it stops itself; what it found stays in its partial results (docs/jobs.md).', n(1, { flat: true })),
  mk('jobs.node', 'path', null, 'safety', 'now', 'nodepick.ts', 'Absolute path of the node binary the background jobs and the schedule runner start (22.6 or newer). Unset: the first new-enough node of the PATH, nvm, Homebrew (docs/jobs.md).', { flat: true, ...S }),
  mk('heavy.deadlineSeconds', 'number', 20, 'other', 'now', 'heavy.ts', 'Seconds a step that still runs in a desk tool call (the stale-entry look of fix, lean_worktree list) may ask git before it reports "partial: N of M".', n(1, { flat: true })),
  mk('selftest.threadProbe', 'boolean', true, 'other', 'now', 'selftest.ts', 'The selftest starts ONE throw-away thread (haiku, low) once per version to prove threads see their MCP servers and connectors. Off: skipped (the only part that costs tokens).', { flat: true }),
  mk('selftest.probeMaxTokens', 'number', 40000, 'other', 'now', 'selftest.ts', 'Usage tokens the selftest probe thread may use before it is stopped (FAIL-COST); at least 1000. Not set: 40000, or 80000 when the probe probes a connector (docs/selftest.md).', n(1000, { flat: true })),
  mk('selftest.mcp', 'list', [], 'other', 'now', 'selftest.ts', 'MCP server / connector names the selftest probe checks in a thread besides the ones in the projects\' profiles.', { flat: true }),
  // ---- the automatic cleanup of ~/.lean-agent (cleanup.ts, docs/cleanup.md): days a thing must have been idle before it goes; 0 = never ----
  mk('cleanup.auto', 'enum', 'true', 'other', 'now', 'cleanuprules.ts', 'The automatic cleanup of ~/.lean-agent, one pass a day: true = removes what the cleanup.* rules say (the first pass only lists); ask = lists and waits for "cleanup now"; false = off.', { values: ['true', 'ask', 'false'], flat: true, ...S }),
  mk('cleanup.ask', 'boolean', true, 'other', 'now', 'cleanask.ts', 'Ask once a day, when the desk is quiet and something is found, whether to clean up memory, worktrees, branches, finished threads (false = never asks).', { flat: true }),
  mk('cleanup.askDays', 'number', 1, 'other', 'now', 'cleanask.ts', 'Days between two cleanup questions (1 = daily; "Not today" is respected until tomorrow either way).', n(1, { int: true, max: 30, flat: true })),
  mk('cleanup.worktreeDays', 'number', 7, 'other', 'now', 'cleanuprules.ts', 'Days a worktree (or an orphan folder) that the prune analysis finds safe must have been idle before the cleanup removes it (branches are never deleted; 0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.depsDays', 'number', 14, 'other', 'now', 'cleanuprules.ts', 'Days a kept worktree (open thread, unmerged branch) must have been idle before the cleanup removes only its node_modules, build output and virtual environments (0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.logDays', 'number', 30, 'other', 'now', 'cleanuprules.ts', 'Days after which a file in ~/.lean-agent/logs is removed (0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.logMaxMB', 'number', 20, 'other', 'now', 'cleanuprules.ts', 'A log file over this many MB that was not written for a day is cut to its newest half (0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.scratchDays', 'number', 30, 'other', 'now', 'cleanuprules.ts', 'Days after its thread closed that a thread\'s scratch folder goes, and the age of the review scratch repositories in ~/.lean-agent/scratch (0 = never; open threads\' scratch is never touched).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.workDays', 'number', 30, 'other', 'now', 'cleanuprules.ts', 'Days after which an entry of the old ~/.lean-agent/work folder (0.45 per-run folders, nothing writes it now) is removed (0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.benchDays', 'number', 30, 'other', 'now', 'cleanuprules.ts', 'Days after which an entry of ~/.lean-agent/bench (nothing writes it now) is removed (0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.runsDays', 'number', 14, 'other', 'now', 'cleanuprules.ts', 'Days after which a saved test / build log in ~/.lean-agent/runs (lean_run) is removed (0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.toolsDays', 'number', 60, 'other', 'now', 'cleanuprules.ts', 'Days after which an entry of ~/.lean-agent/tools (nothing writes it now) that nobody touched is removed (0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.outputDays', 'number', 7, 'other', 'now', 'cleanuprules.ts', 'Days after which a saved full tool output in ~/.lean-agent/output is removed (the writer prunes at 7 days only when it saves; 0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.backupDays', 'number', 14, 'other', 'now', 'cleanuprules.ts', 'Days after which a ~/.lean-agent/cleanup-backup-* folder (left by an earlier manual cleanup) is removed (0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.ledgerArchiveDays', 'number', 30, 'other', 'now', 'cleanuprules.ts', 'Days after which an old ledger file (ledger-legacy.jsonl, a past month) that the rollup has fully counted is compressed to .gz; the cost history is never deleted (0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.mapsDays', 'number', 30, 'other', 'now', 'cleanuprules.ts', 'Days after which an entry of the regenerable ~/.lean-agent/maps cache is removed (0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('cleanup.threadsClosedDays', 'number', 60, 'other', 'now', 'cleanuprules.ts', 'Days after a thread closed that its temporary files (.tmp-*, .lock, tmp/) are removed; thread.json, the inbox with the reports, notes and the handover are always kept (0 = never).', n(0, { int: true, flat: true, ...S })),
  mk('threads.firstTurnSeconds', 'number', 90, 'threads', 'now', 'firstturn.ts', 'Seconds a restarted thread has to make its first model request or tool call before the mod kicks it once and then tells the desk.', n(10)),
  mk('threads.plugins', 'list', [], 'safety', 'next-session', 'threadlean.ts', 'Plugins a thread loads besides lean-agent (all = every plugin you have).', { special: ['all'], flat: true, ...S }),
  mk('threads.cwd', 'enum', 'folder', 'threads', 'next-session', 'threadwt.ts', 'Where a new thread starts: folder (its thread folder) or worktree (inside its own git worktree, so Claude Desktop shows its files; the repo\'s CLAUDE.md, skills, hooks, MCP and settings stay unloaded).', { values: ['folder', 'worktree'], flat: true }),
  mk('threads.worktreeBase', 'enum', 'home', 'threads', 'next-session', 'threadwt.ts', 'Where a threads.cwd worktree is made: home (~/.lean-agent/worktrees/<project>/<branch>) or repo (<project folder>/.claude/worktrees/<branch>, where Claude Desktop\'s own worktrees live).', { values: ['home', 'repo'], flat: true }),
  mk('hooks.worktreeCreated', 'json', null, 'threads', 'now', ['wtsetup.ts', 'wtsetupglue.ts'], 'Per project, an ADOPTED lean_script run after a worktree is made: {"proj-a": "wt-setup"}. Gets --worktree <dir>; last line SUMMARY: OK|FAILED. Asked at the desk once per version.', { shape: 'object', flat: true, ...S }),
  mk('hooks.worktreeCreatedTimeoutMin', 'number', 10, 'threads', 'now', ['wtsetup.ts', 'wtsetupglue.ts'], 'Minutes the worktree setup script (hooks.worktreeCreated) may run before it is killed and counted as FAILED (1 to 120).', { min: 1, max: 120, int: true, flat: true }),
  mk('hooks.worktreeCreatedEnv', 'json', null, 'threads', 'now', ['wtsetup.ts', 'wtsetupglue.ts'], 'Variables the setup script gets besides HOME, LANG, TZ: {"NAME": "value"}; PATH replaces the default one ("$PATH" in it keeps that). The session environment is never passed.', { shape: 'object', flat: true, ...S }),
  mk('threads.skills', 'enum', 'lean', 'threads', 'next-session', 'threadlean.ts', 'Skills a thread lists: lean (lean-agent\'s only) or all.', { values: ['lean', 'all'], flat: true }),
  mk('threads.liteSetup', 'boolean', true, 'threads', 'next-session', 'threadlean.ts', 'A thread started as haiku / low with a one-step brief gets a lite first request: no review, PR, work item or memory guide lines, rarely used tools behind ToolSearch.', { flat: true }),
  mk('threads.connectors', 'enum', 'auto', 'threads', 'next-session', ['connectorrec.ts', 'connectors.ts'], 'claude.ai connectors in threads. auto: only a thread that asks for one (profile mcp, needs, allow-mcp) has them; on: every thread; off: none. Their tool lists cost tokens on every request.', { values: ['auto', 'on', 'off'], flat: true }),
  mk('threads.mirrorMcp', 'boolean', true, 'threads', 'next-session', 'mcpscope.ts', 'Show a thread the MCP server a project configured only for its own folder (local scope, .mcp.json) when its profile, needs or allow-mcp ask for it. Literal secrets are never copied.', { flat: true }),
  mk('threads.mcp', 'enum', 'all', 'safety', 'next-session', 'threadlean.ts', 'MCP servers a thread may use: all, project (the project\'s only) or none.', { values: ['all', 'project', 'none'], flat: true, ...S }),
  mk('threads.tools', 'list', null, 'safety', 'next-session', 'orchestrate.ts', 'Built-in tools of a thread session (all = the full set; default is a short list).', { special: ['all'], flat: true, ...S }),
  mk('threads.directReads', 'number', 3, 'safety', 'now', 'orchestrate.ts', 'Direct file reads a thread may do per turn before it must use a worker.', n(0, { int: true, flat: true, ...S })),
  mk('threads.workers', 'number', 4, 'safety', 'now', 'orchestrate.ts', 'Workers one thread may run at once.', n(1, { int: true, flat: true, ...S })),
  mk('threadTokens', 'number', 200000, 'threads', 'now', 'threadcontext.ts', 'A thread restarts itself when its context passes this many tokens (at most 90% of the model window once known: 180000 on 200k). Higher = a bigger cached context re-read each turn.', n(10000, { int: true })),
  mk('threadWarnTokens', 'number', null, 'threads', 'now', 'threadcontext.ts', 'A thread is told to wrap up when its context passes this many tokens (default: the soft checkpoint size, 80% of the effective limit, at most 83%).', n(10000, { int: true })),
  mk('threadToolResultChars', 'number', 8000, 'threads', 'now', 'cap.ts', 'Largest tool result a thread keeps whole, in characters (0 = no cut).', n(2000, { int: true, zero: true })),
  mk('attribution', 'boolean', false, 'threads', 'next-session', 'threads.ts', 'Let threads add Claude attribution lines to commits and pull requests.'),
  // ---- workers ----
  mk('workers.briefChars', 'number', 3000, 'workers', 'now', 'orchestrate.ts', 'Longest brief a worker accepts, in characters.', n(1, { int: true, flat: true, ...S })),
  mk('workers.steps', 'number', 24, 'workers', 'now', 'orchestrate.ts', 'Most tool calls one worker may make before it must return what it has.', n(1, { int: true, flat: true, ...S })),
  mk('workers.stepsByJob.lookup', 'number', 12, 'workers', 'now', 'orchestrate.ts', 'Tool calls for a lookup job.', n(1, { int: true, ...S })),
  mk('workers.stepsByJob.edit', 'number', 20, 'workers', 'now', 'orchestrate.ts', 'Tool calls for an edit job.', n(1, { int: true, ...S })),
  mk('workers.stepsByJob.run', 'number', 6, 'workers', 'now', 'orchestrate.ts', 'Tool calls for a run job.', n(1, { int: true, ...S })),
  mk('workers.stepsByJob.check', 'number', 12, 'workers', 'now', 'orchestrate.ts', 'Tool calls for a check job.', n(1, { int: true, ...S })),
  mk('workers.requireJob', 'boolean', false, 'workers', 'now', 'orchestrate.ts', 'Refuse a worker brief whose first line does not name the job.', { flat: true }),
  mk('workers.commit', 'boolean', true, 'safety', 'now', 'orchestrate.ts', 'A worker may commit its own change when the brief says commit.', { flat: true, ...S }),
  mk('gates.commands', 'json', [], 'safety', 'now', 'gates.ts', 'Project gates lean_run "gates" runs: [{"name": "types", "cmd": "pnpm run typecheck"}] (at most 8).', { shape: 'array', flat: true, ...S }),
  mk('gates.auto', 'boolean', true, 'safety', 'now', 'gates.ts', 'With no gates.commands, run the typecheck, lint and test scripts of package.json as gates.', { flat: true, ...S }),
  mk('gates.commitOnGreen', 'boolean', false, 'safety', 'now', 'gates.ts', 'lean_run "gates commit <message>" commits the worker\'s own files when every gate is green.', { flat: true, ...S }),
  mk('workers.answerChars', 'number', 1200, 'workers', 'now', 'answers.ts', 'Characters of a subagent answer that come back into the conversation.', n(100, { int: true, flat: true })),
  mk('agentResultChars', 'number', 6000, 'workers', 'now', 'orchestrate.ts', 'Largest result a subagent keeps whole, in characters.', n(1, { int: true, flat: true })),
  mk('agents.cap', 'number', null, 'safety', 'now', 'guard.ts', 'Most subagents a thread session may start (no cap by default; small workers do not count).', n(1, { int: true, ...S })),
  mk('grants.ttlMinutes', 'number', 120, 'safety', 'now', 'orchestrate.ts', 'Minutes a worker slot is held before it counts as ended.', n(1, { int: true, flat: true, ...S })),
  mk('scripts.ruleChars', 'number', 500, 'other', 'now', 'rulelines.ts', 'Characters adopted scripts\' rule lines may add to the project rule (_project) above its 600; past it the least used lines are dropped (lean_rules check names them). 0 to 1200.', { min: 0, max: 1200, int: true, flat: true }),
  mk('scripts.pinned', 'list', [], 'other', 'now', 'rulelines.ts', 'Adopted script names (a project\'s or global) whose rule line is kept first, before the most used ones; the size cap (scripts.ruleChars) still holds.', { flat: true }),
  mk('learn.maxExplorers', 'number', 4, 'workers', 'now', 'delivery.ts', 'Explorers the learn skill may run at once.', n(1, { int: true })),
  mk('ask.model', 'enum', 'haiku', 'workers', 'now', 'threadask.ts', 'Model that answers a thread question put to the desk.', { values: MODELS }),
  mk('ask.effort', 'enum', 'low', 'workers', 'now', 'threadask.ts', 'Effort of the model that answers a thread question put to the desk.', { values: EFFORTS }),
  mk('lean.orchestrate', 'boolean', true, 'safety', 'next-session', ['orchestrate.ts', 'fake.ts'], 'The desk only routes and threads only brief workers (off: threads edit and run things themselves).', { flat: true, ...S }),
  // ---- review ----
  mk('review.model', 'string', 'auto', 'review', 'now', ['reviewtool.ts', 'reviewrisk.ts', 'reviewask.ts', 'reviewkind.ts'], 'Model of the reviewer (auto picks by the risk of the change; opus or fable need your approval at the desk). A review you ask for ("on fable at xhigh") beats it for that one review.'),
  mk('review.effort', 'enum', 'auto', 'review', 'now', ['reviewtool.ts', 'reviewrisk.ts', 'reviews.ts', 'reviewask.ts'], 'Effort of the reviewer (auto: medium for a small light-risk change, else high; a push-bound review is high at least; xhigh/max count as high). An asked review beats it once.', { values: [...EFFORTS, 'xhigh', 'max', 'auto'] }),
  mk('review.perMilestone', 'boolean', true, 'review', 'now', 'reviewtool.ts', 'Review again at every milestone (off: skip the pass between milestones).', S),
  mk('review.minLines', 'number', 60, 'review', 'now', 'reviewtool.ts', 'Changed lines since the last pass below which a milestone review is skipped.', n(0, { int: true, ...S })),
  mk('review.exclude', 'list', [], 'review', 'now', ['reviewtool.ts', 'reviewexclude.ts'], 'Globs of files left out of a review (generated files are always left out).', S),
  mk('review.lessonTokens', 'number', 3200, 'review', 'now', 'reviewlessons.ts', 'Tokens of review lessons a new review is given.', n(1, { int: true })),
  mk('review.lessonMax', 'number', 1500, 'review', 'now', 'reviewlessons.ts', 'Most review lessons kept per project.', n(1, { int: true })),
  mk('review.contextLines', 'number', 0, 'review', 'now', 'reviewtool.ts', 'Lines of context around a changed hunk that still count as part of the change (0 to 20).', { min: 0, max: 20, int: true }),
  mk('review.maxFiles', 'number', 150, 'review', 'now', 'reviewtool.ts', 'Most files a review range may hold before prepare asks you to confirm it (a wrong range is the usual cause).', n(1, { int: true, ...S })),
  mk('review.askAboveTokens', 'number', 2000000, 'review', 'now', 'budgetcfg.ts', 'A review expected to use more than this many usage tokens (areas x passes x the average of your earlier reviewer runs) is not started until you said yes (0 = never ask).', { min: 0, max: 1e12, flat: true, ...S }),
  mk('review.maxTokens', 'number', 10000000, 'review', 'now', 'budgetcfg.ts', 'A review expected to use more than this many usage tokens is refused unless you say yes anyway (0 = no limit).', { min: 0, max: 1e12, flat: true, ...S }),
  mk('review.preflight', 'boolean', true, 'review', 'now', ['budgetcfg.ts', 'preflight-review.ts'], 'Before any reviewer starts, compare the prepared file count with the forge\'s own count for the PR.', { flat: true, ...S }),
  mk('review.holdWhenThrottled', 'boolean', true, 'review', 'now', 'throttle.ts', 'While the 5 h window is above window.throttleAbove, a full review whose diff one haiku pass cannot read is held (nothing runs, no record attempt is spent) until sonnet is available or you say go.', { flat: true, ...S }),
  mk('review.preflightMinFiles', 'number', 20, 'review', 'now', ['budgetcfg.ts', 'preflight-review.ts'], 'The forge count check never stops a review of at most this many prepared files.', { min: 1, max: 100000, int: true, flat: true }),
  mk('review.preflightRatio', 'number', 3, 'review', 'now', ['budgetcfg.ts', 'preflight-review.ts'], 'Prepared files above this many times the forge\'s count stop the review as a wrong range.', { min: 1, max: 100, flat: true }),
  mk('review.security', 'enum', 'auto', 'review', 'now', ['reviewtool.ts', 'reviewsecurity.ts'], 'Security pass of a review (a checklist for the reviewer): auto = when the change touches auth, routes, permissions, crypto or gateway config; on = every review; off = never.', { values: ['auto', 'on', 'off'], ...S }),
  mk('review.lessonsFallback', 'number', 2, 'review', 'now', 'reviewlessons.ts', 'General review lessons offered per topic when nothing else matches it (at most 6 in all; 0 = off).', { min: 0, max: 6, int: true, flat: true }),
  mk('review.typeCheck', 'json', null, 'review', 'now', 'reviewbuild.ts', 'A green review needs the type check / build prepare names passing on the reviewed sha; {"proj-a": false} turns that off for proj-a ("*": every project).', { shape: 'object', ...S }),
  mk('review.degraded', 'enum', 'ask', 'review', 'now', ['reviewbrief.ts', 'push.ts'], 'A green review that ran weaker than planned (model, effort, fewer passes): ask = the push question says so and needs your extra choice; rereview = never pushed, review again.', { values: ['ask', 'rereview'], ...S }),
  mk('review.prChecks', 'json', null, 'review', 'now', ['reviewtool.ts', 'deskactions.ts', 'prvote.ts'], 'Review-side PR checks: false turns all off, or {"severity": false, "size": false} single ones.', { shape: 'object' }),
  mk('rulesPr.minSessions', 'number', 3, 'review', 'now', 'rulespr.ts', 'Sessions a learned rule must have loaded in before it is proposed upstream.', n(1, { int: true })),
  mk('rulesPr.minDays', 'number', 7, 'review', 'now', 'rulespr.ts', 'Days a learned rule must have been in use before it is proposed upstream.', n(1, { int: true })),
  mk('rulesPr.minGaps', 'number', 2, 'review', 'now', 'rulespr.ts', 'Reports of a missing piece of context before it is proposed as a rule.', n(1, { int: true })),
  mk('rulesPr.windowDays', 'number', 90, 'review', 'now', 'rulespr.ts', 'Days back that rule loads and reports are counted.', n(1, { int: true })),
  // ---- budget ----
  // Usage tokens (usage.ts): input + 1.25 cache write + 0.1 cache read + 5 output. The window.* percentages below are the main control; these caps are optional extras.
  mk('budget.windowTokens', 'number', null, 'budget', 'now', ['budgetcfg.ts', 'usage.ts'], 'Optional cap in usage tokens per current 5 h window: at it all new work is held until the window resets (none by default; the window.* percentages are the main control).', { min: 1, max: 1e12 }),
  mk('budget.allTimeTokens', 'number', null, 'budget', 'now', ['budgetcfg.ts', 'usage.ts'], 'Optional cap in usage tokens since budget.since: at it all new work is held until you raise it or start again (none by default).', { min: 1, max: 1e12 }),
  mk('budget.since', 'string', null, 'budget', 'now', 'usage.ts', 'Where the all-time usage starts: a day (2026-11-25) or a moment; "today" starts again now (default: the first usage lean-agent has).'),
  mk('budget.threadShareWarnPct', 'number', 25, 'budget', 'now', ['budgetcfg.ts', 'budgettick.ts'], 'One desk notice a day per thread when it used this percent of the last 7 days\' usage tokens (with its average context); no automatic action (0 = off).', { min: 0, max: 100, flat: true }),
  mk('budget.weights', 'json', null, 'budget', 'now', 'usage.ts', 'The factors of a usage token: {"input": 1, "cacheWrite": 1.25, "cacheRead": 0.1, "output": 5} (a missing factor keeps its default).', { shape: 'object' }),
  mk('stats.showUsd', 'boolean', false, 'other', 'now', 'stats.ts', 'Add one line to lean_doctor stats with the estimated cost at API list prices (off: tokens only).'),
  mk('window.throttleAbove', 'number', 70, 'budget', 'now', ['budgetcfg.ts', 'throttle.ts'], 'Percent of the 5 h window above which new agents run on haiku and low-priority threads wait (100 = off).', { min: 1, max: 100, flat: true }),
  mk('window.blockAbove', 'number', 92, 'budget', 'now', ['budgetcfg.ts', 'throttle.ts'], 'Percent of the 5 h window above which no new thread or reviewer starts (priority urgent excepted).', { min: 1, max: 100, flat: true }),
  mk('window.capFiveHourPct', 'number', null, 'budget', 'now', ['budgetcfg.ts', 'throttle.ts'], 'Your own cap in percent of the 5 h window: at it all new work is held until the window resets (none by default).', { min: 1, max: 100, flat: true }),
  mk('window.capWeeklyPct', 'number', null, 'budget', 'now', ['budgetcfg.ts', 'weeklycap.ts'], 'Your own cap in percent of the 7 day window: at it no new thread, agent or reviewer starts (priority urgent excepted) and running threads checkpoint once (none by default).', { min: 1, max: 100, flat: true }),
  mk('deliver.keepBackup', 'boolean', true, 'other', 'now', 'deliverledger.ts', 'When deliver overwrites a file at your word, keep the old one next to it as <name>.bak (false: no copy).'),
  mk('window.holdAbove', 'number', 85, 'budget', 'now', 'windows.ts', 'Percent of the usage window above which starting a thread warns and holds.', { min: 1, max: 100 }),
  mk('toolResultChars', 'number', 20000, 'other', 'now', 'cap.ts', 'Largest tool result kept whole, in characters (0 = no cut).', n(2000, { int: true, zero: true })),
  mk('refusals.repeat', 'number', 3, 'other', 'now', 'refusals.ts', 'How often one refusal pattern repeats before the doctor names it.', n(2, { int: true })),
  // ---- pane ----
  mk('pane.theme', 'enum', 'off', 'pane', 'desk-restart', 'look.ts', 'Give the app lean-agent\'s own look (on) or leave it alone (off).', { values: ['on', 'off'] }),
  mk('pane.sort', 'enum', 'thread', 'pane', 'now', 'panelist.ts', 'How the desk pane orders its sessions: thread (number, t90 before t89), active (last activity), needs (waiting first), usage (most tokens; "cost" is the old name) or name. The sort chips set it.', { values: ['thread', 'active', 'needs', 'usage', 'name'], valueAliases: { cost: 'usage' }, flat: true }),
  mk('pane.sortDir', 'enum', 'auto', 'pane', 'now', 'panelist.ts', 'The direction of that order: auto (thread, active, needs and usage newest / highest first, name A to Z), asc or desc. The direction chip sets it.', { values: ['auto', 'asc', 'desc'], flat: true }),
  mk('pane.maxSessions', 'number', 30, 'pane', 'now', 'panelist.ts', 'Sessions the desk pane lists before one "show more" row (a session with an unread message or something waiting for you is always listed).', { min: 5, max: 500, int: true, flat: true }),
  mk('pane.foldAll', 'boolean', true, 'pane', 'now', 'panelist.ts', 'Every card of the desk pane starts folded, a session that is waiting too (true); false unfolds a session card with a decision to take (Approve / Deny, a held send) by itself.', { flat: true }),
  mk('pane.healthOpen', 'boolean', false, 'pane', 'now', 'panelist.ts', 'Start the pane\'s Health card (findings, fixes, standing approvals) unfolded (true); by default it starts folded and is highlighted when something needs a fix.', { flat: true }),
  mk('pane.myPrs', 'boolean', true, 'pane', 'now', 'panelist.ts', 'My open PRs lists your own open PRs from the forge, read only when you press Check PRs (true); false lists only the PRs of your threads.', { flat: true }),
  mk('pane.myPrsMax', 'number', 20, 'pane', 'now', 'myprs.ts', 'At most this many of your open PRs are read by one Check PRs (the rest are counted as more).', { min: 1, max: 50, int: true, flat: true }),
  // ---- feedback ----
  mk('feedback.destination', 'enum', 'local', 'feedback', 'now', 'feedbackdest.ts', 'Where the feedback export goes: local, folder, github or folder+github.', { values: ['local', 'folder', 'github', 'folder+github'], flat: true }),
  mk('feedback.folder', 'path', null, 'feedback', 'now', 'feedbackdest.ts', 'Folder the feedback export is copied to (for folder and folder+github), e.g. ~/Downloads.', { flat: true }),
  // ---- memory (memory.ts) ----
  mk('memory.maxPerScope', 'number', 40, 'memory', 'now', 'memory.ts', 'Items a desk, always or project memory scope may hold (40). Set here, it applies to every scope; a full scope asks you: retire one, raise this, or do not save.', n(1, { int: true })),
  mk('memory.maxPerThread', 'number', 12, 'memory', 'now', 'memory.ts', 'Items a thread or task memory scope may hold (12); overrides memory.maxPerScope for those. A full scope asks you: retire one, raise this, or do not save.', n(1, { int: true })),
  mk('memory.indexTokens', 'number', 800, 'memory', 'now', 'memory.ts', 'Token budget of the standing-orders list every session starts with (the lowest-ranked lines are dropped); 800 holds about 40 typical orders.', n(50, { int: true })),
  mk('memory.relevantTokens', 'number', 300, 'memory', 'now', 'memory.ts', 'Token budget of the one memory reminder line (at most 3 items) a session gets when it matters.', n(50, { int: true })),
  mk('memory.autoCapture', 'boolean', true, 'memory', 'now', 'memory.ts', 'Store typed "remember / always / never / from now on" and repeated corrections by script (off: only /lean-agent:remember and the tools).'),
  // ---- safety ----
  mk('actions.pendingHours', 'number', 24, 'safety', 'now', 'deskactions.ts', 'Hours a request for a remote write waits for your decision before it expires (0.05 to 720).', { min: 0.05, max: 720, flat: true, ...S }),
  mk('actions.approvalFullText', 'boolean', false, 'safety', 'now', ['deskactions.ts', 'approvalview.ts'], 'Show the whole text of a PR update in the approval question. Off: a header and the changed sections only; the full text is in a file the question names. The whole text is signed and sent either way.', { flat: true, ...S }),
  mk('actions.maxPending', 'number', 10, 'safety', 'now', 'deskactions.ts', 'Requests one thread may have waiting for your decision at a time (1 to 30; was 5 before 1.0.38). The refusal says how many wait and suggests one batch.', { min: 1, max: 30, int: true, flat: true, ...S }),
  mk('actions.batchWorkItems', 'number', 30, 'safety', 'now', 'deskactions.ts', 'Work item writes (update, comment, create) one batch may hold, for several work items of ONE organisation and project: one approval for the list (1 to 60). A batch of PR comments keeps 60.', { min: 1, max: 60, int: true, flat: true, ...S }),
  mk('prs.checkText', 'enum', 'warn', 'safety', 'now', 'prtextgate.ts', 'PR text check before a push or a description update: work item mention syntax, no parent story, required lines. off | warn (default) | ask (also holds the push for one desk question).', { values: ['off', 'warn', 'ask'], flat: true }),
  mk('prs.requiredText', 'list', [], 'safety', 'now', 'prtextgate.ts', 'Lines every PR description must hold, with {workItem} and {source} placeholders (e.g. "Report: {source}"). Drafted into the PR text and checked before push; a missing one is a warning.', { flat: true }),
  mk('pr.checks', 'json', null, 'safety', 'now', ['prchecks.ts', 'forcepr.ts', 'prvote.ts', 'prready.ts'], 'PR checks when a thread opens or pushes a PR: false turns all off, or {"guide": false, "size": false, "draft": false, "secrets": false, "force": false} single ones.', { shape: 'object', ...S }),
  mk('actions.holdSeconds', 'number', 30, 'safety', 'now', 'sendhold.ts', 'Seconds a covered reply or comment is held before it is sent (5 to 600): the desk can cancel it with a reason or extend it once. A hand-written 0 still means no window.', { min: 5, max: 600, int: true, ...S }),
  mk('ado.extraFields', 'list', [], 'safety', 'now', ['deskactions.ts', 'wifields.ts'], 'Custom field reference names (Custom.ProductArea) a work item create/update may set; Custom.* prefix = your explicit choice. Empty: refused. System and read-only fields never.', { ...S }),
  mk('ado.waitMinutes', 'number', 8, 'threads', 'now', '../scripts/ado.mjs', 'Minutes one wait of the Azure DevOps helpers (skill ado) lasts before it answers still pending with what is done and not.', n(1, { max: 9, int: true })),
  mk('ado.waitMaxMinutes', 'number', 9, 'threads', 'now', '../scripts/ado.mjs', 'Hard cap in minutes of one wait of the Azure DevOps helpers, --minutes included (at most 9: lean_run stops a command at 10).', n(1, { max: 9, int: true })),
  mk('ado.textRules', 'enum', 'warn', 'safety', 'now', 'adotext.ts', 'Azure DevOps text check: warn lists #id, !id, @name findings and links bare hashes in PR comments and descriptions; convert also fixes a known PR #id and links other hashes; off. Not GitHub.', { values: ['warn', 'convert', 'off'], ...S }),
  mk('actions.ownPrDefault', 'boolean', true, 'safety', 'now', 'ownpr.ts', 'A thread owns the pull request it opens: its replies go out without a question.', { flat: true, ...S }),
  mk('actions.ownPrMaxPerDay', 'number', 20, 'safety', 'now', 'ownpr.ts', 'Pull requests a thread may take as its own per day.', { min: 1, max: 1000, int: true, flat: true, ...S }),
  mk('actions.ownWorkItemStates', 'list', ['Reviewing', 'Active', 'In Progress', 'Resolved'], 'safety', 'now', 'ownpr.ts', 'Work item states a thread may move its own work item to.', { flat: true, ...S }),
  mk('actions.maxWritesPerGrant', 'number', 40, 'safety', 'now', 'deskwrites.ts', 'Writes one approval in advance (allow) covers.', { min: 1, max: 1000, int: true, flat: true, ...S }),
  mk('actions.approveAllMax', 'number', 100, 'safety', 'now', 'approveall.ts', 'Writes one approve-all window (/lean-agent:approve-all <minutes>) sends without a question; after that the desk asks again. Read when the window starts.', { min: 1, max: 1000, int: true, flat: true, ...S }),
  mk('actions.standing', 'json', [], 'safety', 'now', 'deskactions.ts', 'Standing approvals: a list of {project, kinds, statuses} that need no question.', { shape: 'array', flat: true, ...S }),
  mk('private', 'enum', 'on', 'safety', 'now', 'projects.ts', 'Private projects: on keeps them hidden from lists, off shows them.', { values: ['on', 'off'], ...S }),
]

// ---- keys that are no longer read (1.0.33: every budget is in usage tokens, not USD) ----
// lean_config validate says "no longer used: ..." (never "unknown"), they enforce nothing, `lean_config unset <key>` removes them. Nothing is converted.
const TOKENS = 'replaced by budget.windowTokens, budget.allTimeTokens, threads.softTokens, threads.hardTokens, review.askAboveTokens, review.maxTokens (usage tokens; the window.* percentages are the main control)'
export const DEPRECATED: Record<string, string> = {
  'budget.daily': TOKENS,
  'budget.threadDaily': TOKENS,
  dailyCapUsd: TOKENS, // the object form; the flat spellings are below
  'dailyCapUsd.desk': TOKENS,
  'dailyCapUsd.thread': TOKENS,
  'dailyCapUsd.plain': TOKENS,
  workerCapUsd: TOKENS,
  workerCaps: TOKENS,
  'threads.softUsd': 'replaced by threads.softTokens (usage tokens; no USD is converted)',
  'threads.hardUsd': 'replaced by threads.hardTokens (usage tokens; no USD is converted)',
  'review.askAboveUsd': 'replaced by review.askAboveTokens (usage tokens; no USD is converted)',
  'review.maxUsd': 'replaced by review.maxTokens (usage tokens; no USD is converted)',
}
// the deprecated key a spelling is (an exact key, or a part of one: {"dailyCapUsd": {"desk": 5}} is dailyCapUsd.desk)
export const deprecatedKey = (k: string): string | null => {
  const key = norm(k)
  return key in DEPRECATED ? key : null
}
export const deprecatedText = (k: string): string => `${k} is no longer used: ${DEPRECATED[k]}`

// ---- lookup, in the spellings the readers accept ----
function norm(k: string): string {
  return k.trim()
}
export const findEntry = (k: string): Entry | undefined => {
  const key = norm(k)
  return REGISTRY.find(e => e.key === key) ?? REGISTRY.find(e => e.aliases?.includes(key))
}
export const entriesOf = (group?: string): Entry[] => (group ? REGISTRY.filter(e => e.group === group) : [...REGISTRY])
export const allSpellings = (e: Entry): string[] => [e.key, ...(e.aliases ?? [])]

function lev(a: string, b: string): number {
  const d: number[] = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]!
    d[0] = i
    for (let j = 1; j <= b.length; j++) {
      const cur = d[j]!
      d[j] = Math.min(d[j]! + 1, d[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = cur
    }
  }
  return d[b.length]!
}
// the nearest known key for an unknown one (a typo, the wrong nesting, the last word alone); null when nothing is close
export function nearestKey(k: string): string | null {
  const q = norm(k).toLowerCase()
  if (!q) return null
  let best: { key: string; d: number } | null = null
  for (const e of REGISTRY) {
    for (const s of allSpellings(e)) {
      const full = s.toLowerCase()
      const leaf = full.split('.').pop()!
      const d = Math.min(lev(q, full), q.includes('.') ? 99 : lev(q, leaf) + 1, full.endsWith(`.${q}`) ? 1 : 99)
      if (!best || d < best.d) best = { key: e.key, d }
    }
  }
  return best && best.d <= Math.max(3, Math.floor(q.length / 3)) ? best.key : null
}

// ---- the file, read in either spelling ----
export type Cfg = Record<string, unknown>
const isObj = (v: unknown): v is Cfg => !!v && typeof v === 'object' && !Array.isArray(v)
// where a spelling sits in the file: 'flat' (a top-level "a.b" key), 'nested' (a: { b }), or null
export function locate(cfg: Cfg, spelling: string): { style: 'flat' | 'nested'; value: unknown } | null {
  if (spelling in cfg) return { style: 'flat', value: cfg[spelling] }
  let v: unknown = cfg
  for (const p of spelling.split('.')) {
    if (!isObj(v) || !(p in v)) return null
    v = v[p]
  }
  return { style: 'nested', value: v }
}
// the current raw value of an entry (any of its spellings) and the spelling the file uses
export function currentOf(cfg: Cfg, e: Entry): { value: unknown; spelling: string; style: 'flat' | 'nested' } | null {
  for (const s of allSpellings(e)) {
    const l = locate(cfg, s)
    if (l && l.value !== undefined) return { value: l.value, spelling: s, style: l.style }
  }
  return null
}

// ---- values ----
// budget.since: a day or a moment (usage.ts parseSince says the same; no imports here, so the shapes are repeated)
const parseSinceText = (s: string): number | null => {
  const t = s.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return Number.isFinite(Date.parse(`${t}T00:00:00Z`)) && new Date(`${t}T00:00:00Z`).toISOString().slice(0, 10) === t ? 0 : null
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(t) && Number.isFinite(Date.parse(t)) ? 0 : null
}
const SECRET = /\b(ghp_|gho_|ghs_|github_pat_|sk-[A-Za-z0-9_-]{16,}|xox[abp]-|AKIA[0-9A-Z]{12,}|eyJ[A-Za-z0-9_-]{20,})|-----BEGIN [A-Z ]*PRIVATE KEY|(password|secret|token)\s*[=:]\s*\S{6,}/i
const CTRL = /[\u0000-\u001f]/
export type Checked = { ok: true; value: unknown } | { ok: false; why: string }
const bad = (why: string): Checked => ({ ok: false, why })

// validate an already-typed value (what the file holds, or what parseValue made of text)
export function checkValue(e: Entry, v: unknown): Checked {
  switch (e.type) {
    case 'boolean':
      return typeof v === 'boolean' ? { ok: true, value: v } : bad('must be true or false')
    case 'number': {
      if (typeof v !== 'number' || !Number.isFinite(v)) return bad('must be a number')
      if (e.int && !Number.isInteger(v)) return bad('must be a whole number')
      if (e.zero && v === 0) return { ok: true, value: v }
      if (e.min !== undefined && v < e.min) return bad(`must be at least ${e.min}${e.zero ? ' (or 0 for off)' : ''}`)
      if (e.max !== undefined && v > e.max) return bad(`must be at most ${e.max}`)
      return { ok: true, value: v }
    }
    case 'enum':
      if (typeof v === 'string' && e.valueAliases && Object.prototype.hasOwnProperty.call(e.valueAliases, v)) return { ok: true, value: e.valueAliases[v] } // the old name: stored as the new one
      return typeof v === 'string' && e.values!.includes(v) ? { ok: true, value: v } : bad(`must be one of ${e.values!.join(', ')}`)
    case 'string':
    case 'path': {
      if (e.key === 'budget.since') return typeof v === 'string' && parseSinceText(v) !== null ? { ok: true, value: v.trim() } : bad('must be a day like 2026-11-25, a moment like 2026-11-25T09:14:00Z, or today')
      if (typeof v !== 'string' || !v.trim() || CTRL.test(v) || v.length > 300) return bad(e.type === 'path' ? 'must be a folder path like ~/Downloads' : 'must be a short text')
      if (SECRET.test(v)) return bad('looks like a secret: lean_config never stores secrets')
      if (e.type === 'path' && !/^(~|\/)/.test(v.trim())) return bad('must be an absolute path or start with ~ (e.g. ~/Downloads)')
      if (e.key === 'jobs.node' && !/^(\/|~\/).*\/node[\w.-]*$/.test(v.trim())) return bad('must be the path of a node binary, e.g. ~/.nvm/versions/node/v22.20.0/bin/node')
      return { ok: true, value: v.trim() }
    }
    case 'list': {
      if (typeof v === 'string' && e.special?.includes(v)) return { ok: true, value: v }
      if (!Array.isArray(v) || !v.every(x => typeof x === 'string' && x.trim() && !CTRL.test(x) && x.length <= 200)) return bad(`must be a list of names${e.special ? ` (or ${e.special.join(' / ')})` : ''}`)
      if (v.some(x => SECRET.test(x))) return bad('looks like a secret: lean_config never stores secrets')
      return { ok: true, value: v.map(x => x.trim()) }
    }
    case 'json': {
      if (v === false && (e.key === 'pr.checks' || e.key === 'review.prChecks')) return { ok: true, value: v } // false = every check of that side off
      if (e.shape === 'array' ? !Array.isArray(v) : !isObj(v)) return bad(`must be a JSON ${e.shape ?? 'value'}`)
      if (SECRET.test(JSON.stringify(v))) return bad('looks like a secret: lean_config never stores secrets')
      if (e.key === 'budget.weights' && !Object.entries(v as Cfg).every(([k, x]) => ['input', 'cacheWrite', 'cacheRead', 'output'].includes(k) && typeof x === 'number' && Number.isFinite(x) && x >= 0)) return bad('must be {"input": n, "cacheWrite": n, "cacheRead": n, "output": n} with numbers of at least 0 (any of them)')
      if (e.key === 'actions.standing' && !(v as unknown[]).every(x => isObj(x) && typeof x.project === 'string' && Array.isArray(x.kinds))) return bad('every entry needs a project (text) and kinds (a list)')
      return { ok: true, value: v }
    }
  }
}

// text the user typed -> a typed value, then checked
export function parseValue(e: Entry, raw: string): Checked {
  const t = String(raw).trim()
  if (e.type === 'boolean') {
    if (/^(true|on|yes)$/i.test(t)) return checkValue(e, true)
    if (/^(false|off|no)$/i.test(t)) return checkValue(e, false)
    return bad('must be true or false (on / off)')
  }
  if (e.type === 'number') {
    if (e.zero && /^(off|none)$/i.test(t)) return checkValue(e, 0)
    if (t === '' || !Number.isFinite(Number(t))) return bad('must be a number')
    return checkValue(e, Number(t))
  }
  if (e.type === 'enum') return checkValue(e, t.toLowerCase())
  if (e.type === 'list') {
    if (e.special?.includes(t.toLowerCase())) return checkValue(e, t.toLowerCase())
    if (t.startsWith('[')) {
      try {
        return checkValue(e, JSON.parse(t))
      } catch {
        return bad('not valid JSON: use a comma separated list or ["a", "b"]')
      }
    }
    return checkValue(e, t === '' ? [] : t.split(',').map(x => x.trim()))
  }
  if (e.type === 'json') {
    try {
      return checkValue(e, JSON.parse(t))
    } catch {
      return bad('not valid JSON')
    }
  }
  return checkValue(e, t)
}

// a value for display (the `~` stays as typed: it is expanded only where a path is used)
export function show(v: unknown): string {
  if (v === undefined || v === null) return 'not set'
  if (typeof v === 'string') return v
  return JSON.stringify(v)
}
export const defaultText = (e: Entry): string => (e.default === null ? 'none' : show(e.default))
export const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
