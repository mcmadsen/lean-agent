// Doctor and 0.45 -> 1.0 migration: the login opener install, the desk folder, trust by real path, and the one-time
// conversion of the old state. Every step is idempotent; `migrate` writes ~/.lean-agent/migrated-1.0.json last.
import { scheduleDoctorRows } from './schedule'
import { appendJsonl, atomicWrite, deskDir, homeDir, leanDir, mkdirp, readJson, readJsonl, realPath, threadsDir, writeJson } from './state'
import { liveNames } from './threadidx'
import { NODE_NEXT, nodeVersionOf } from '../scripts/selftest-core.mjs'
import type { Host } from './state'
import { trustFolder } from './threads'
import { withFolderLock } from './folderlock'
import { DESK_DEFAULT, DESK_EFFORT_CHANGED, DESK_EFFORT_RUNNING, OLD_DESK_EFFORT, deskChoice, deskEffortConfigured, deskModelConfigured, hasAdditionalDirectory, mergeAdditionalDirectory, mergeModelSettings, readModelSettings } from './models'
import { mergeDeskSettingsFile } from './leantools'
import { deskBaselineRow, fixDeskBaseline } from './deskbaseline'
import { refreshThreadAllow } from './threadallow'
import { setNotice } from './notices'
import { deskModelStatus } from './deskmodel'
import { worktreeProjects } from './projects'
import { seenNames, skillStat } from './skilltrim'
import { compareVersions, installedVersion, running, runsText, skewRow, skewText, skewedThreads } from './skew'
import { modeAdvice, restartOlderMode } from './olderrestart'
import { OPUS_SHARE_FIX, modelRows, opusShare } from './stats'
import { fmtTokens } from './formatusage'
import { pruneStale } from './worktreereg'
import { setupRows } from './wtsetupglue'
import { spaceRows } from './worktreespace'
import { jobHealth, lastJob } from './bgjob'
import { ageText } from '../scripts/bgjob-core.mjs'
import { cleanupRows } from './cleanup'
import { removeStaleSessions, threadSessionRows } from './threadsessions'
import { importMcpEnv, importNote, mcpRows } from './mcpenv'
import { deskConnectorsOn, mcpScopeProblems } from './mcpscope'
import { deskLimitText, kTokens, lastCompaction, manualNote } from './deskcompact'
import { oldDeskRows } from './olddesk'
import { lookRows } from './look'
import { reportFailures } from './delivery'
import { droppedScriptRows, overCapGlobs } from './rules'
import { importLegacyLessons, lessonLines } from './reviewlessons'
import { topRefusalsRow } from './refusals'
import { feedbackRow } from './feedbackdest'
import { configRow } from './configtool'
import { retireMemory, staleMemoryCount } from './forgewrite'
import { memoryRow } from './memorydoctor'
import { doctorRow as reportRuleRow } from './endnudge'
import { authRows } from './authwatch'
import { azRows } from './azlogin'
import { selftestRow } from './selftest'

export const OLD_LABEL = 'com.lean-agent.up'
export const DESK_LABEL = 'com.lean-agent.desk'
const LEGACY = 'legacy-0.45'
const ISO = (ms: number) => new Date(ms).toISOString().slice(0, 10)

export const plist = () => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${DESK_LABEL}</string>
  <key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string>
    <string>exec "$HOME/.lean-agent/bin/open-desk.sh"</string></array>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>/tmp/lean-agent-desk.log</string>
  <key>StandardErrorPath</key><string>/tmp/lean-agent-desk.log</string>
</dict></plist>
`

async function run(h: Host, argv: string[]): Promise<{ ok: boolean; out: string }> {
  try {
    const r = await h.process.run(argv)
    return { ok: r.exitCode === 0, out: (r.stdout || '').trim() }
  } catch {
    return { ok: false, out: '' }
  }
}
const text = async (h: Host, p: string) => {
  try {
    const t = await h.fs.read(p)
    return typeof t === 'string' ? t : null
  } catch {
    return null
  }
}
const asObj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as any) : {})

// ---- install: desk folder, opener script, launch agent, trust ---------------------------------------------------
export type FixOut = { lines: string[] }
// why a desk pin was replaced, said only as far as it is known: the user's own config.json desk.model, the old default (sonnet / high,
// what an older setup wrote), or neither (a hand-edited file: no cause is named)
async function pinCause(h: Host, home: string, before: { model?: string; effort?: string }): Promise<string> {
  if (await deskModelConfigured(h, home)) return ', config.json desk.model'
  if (before.model === 'opus' && before.effort === 'high') return `, 1.0.10 and 1.0.11 pinned opus; the desk is on ${DESK_DEFAULT.model} again (opus needs your approval: the desk asks)`
  return `, the desk default is ${DESK_DEFAULT.model}`
}
export async function fix(h: Host, root: string): Promise<FixOut> {
  const home = await homeDir(h)
  const lines: string[] = []
  await mkdirp(h, deskDir(home))
  lines.push('desk folder ready')
  const sh = await text(h, `${root}/opener/open-desk.sh`)
  if (sh === null) lines.push('opener script missing from the plugin: reinstall lean-agent')
  else {
    const dst = `${leanDir(home)}/bin/open-desk.sh`
    if ((await text(h, dst)) !== sh) await atomicWrite(h, dst, sh)
    await run(h, ['chmod', '755', dst])
    lines.push('opener script installed')
  }
  const mac = (await run(h, ['uname', '-s'])).out === 'Darwin'
  if (mac) {
    const file = `${home}/Library/LaunchAgents/${DESK_LABEL}.plist`
    if ((await text(h, file)) !== plist()) {
      await mkdirp(h, `${home}/Library/LaunchAgents`)
      await atomicWrite(h, file, plist())
      const uid = (await run(h, ['id', '-u'])).out
      if (uid) {
        await run(h, ['launchctl', 'bootout', `gui/${uid}/${DESK_LABEL}`])
        const b = await run(h, ['launchctl', 'bootstrap', `gui/${uid}`, file])
        lines.push(b.ok ? 'login opener loaded' : 'login opener written; it loads at next login')
      }
    } else lines.push('login opener already in place')
  } else lines.push('not macOS: no login opener (Claude Desktop is macOS/Windows only)')
  const want = await deskChoice(h, home)
  const before = await readModelSettings(h, `${deskDir(home)}/.claude/settings.json`)
  const pinned = await mergeModelSettings(h, `${deskDir(home)}/.claude/settings.json`, want)
  // when the pin was written (only when it changed): the doctor says "started before setup pinned the model" only when that is known
  if (pinned && (before?.model !== want.model || before?.effort !== want.effort)) {
    await mkdirp(h, `${leanDir(home)}/desk`)
    await writeJson(h, `${leanDir(home)}/desk/pinned.json`, { at: await h.clock.now(), model: want.model, effort: want.effort })
  }
  // an older setup's pin (the opus pin 1.0.10 and 1.0.11 wrote) is replaced by today's (sonnet / high, or the user's config.json `desk`): the row says so
  const was = pinned && typeof before?.model === 'string' && before.model && before.model !== want.model ? ` (was ${before.model} / ${typeof before.effort === 'string' ? before.effort : 'no effort'}: updated${await pinCause(h, home, before)})` : ''
  lines.push(pinned ? `desk pinned to ${want.model} / effort ${want.effort}${was}` : 'desk .claude/settings.json does not parse: model not pinned, fix the file by hand')
  const opened = await mergeAdditionalDirectory(h, `${deskDir(home)}/.claude/settings.json`, leanDir(home))
  lines.push(opened ? 'desk can open files in ~/.lean-agent' : 'desk .claude/settings.json does not parse: ~/.lean-agent not added to the desk\'s folders, fix the file by hand')
  const slim = await mergeDeskSettingsFile(h, `${deskDir(home)}/.claude/settings.json`, { connectors: await deskConnectorsOn(h, home) })
  lines.push(slim ? 'desk tools: the built-ins strict mode cannot allow are removed from its tool list' : 'desk .claude/settings.json does not parse: tool list not trimmed')
  lines.push(await fixDeskBaseline(h).catch(e => `desk static baseline not written (${String((e as Error)?.message ?? e).slice(0, 100)})`)) // deskbaseline.ts: holds when the plugin's server is gone
  const trusted = await trustFolder(h, deskDir(home))
  lines.push(trusted ? 'desk folder trusted (real path)' : '~/.claude.json does not parse: desk folder not trusted, accept the dialog once')
  lines.push(...(await guardParents(h).catch(() => [] as string[]))) // a stale 0.45 guide above the thread folders moves aside
  // 1.0.43 (threadallow.ts): the narrow read-only allow rules into the settings.json of every live thread folder (a thread started before this version has none): merged, a user's own
  // entries kept, never a thread restarted. Whether a RUNNING session rereads the file is the engine's (it has a settings change detector; not verified live): a restart reads it for sure.
  try {
    let wrote = 0
    let same = 0
    for (const d of await liveNames(h, home)) {
      if (d.kind !== 'dir' || !/^t\d{1,9}$/.test(d.name)) continue
      const r = await refreshThreadAllow(h, d.name).catch(() => null)
      if (r?.state === 'written') wrote++
      else if (r?.state === 'present') same++
    }
    lines.push(wrote ? `thread permission rules: ${wrote} thread folder(s) got the read-only allow rules (${same} already had them); a running thread reads them when the engine rereads its settings, a restarted one does for sure (docs/thread-permissions.md)` : same ? `thread permission rules: in place in ${same} thread folder(s)` : 'thread permission rules: no live thread folder to update (new threads get them at start)')
  } catch {
    lines.push('thread permission rules: not written (the thread folders could not be read)')
  }
  try {
    for (const d of await liveNames(h, home)) if (d.kind === 'dir') await trustFolder(h, `${threadsDir(home)}/${d.name}`) // (the live threads: a reopened one is trusted when it starts; 1.0.41: not a write of ~/.claude.json per closed folder)
  } catch {
    /* no threads yet */
  }
  // worktrees.json entries whose folder is gone or is no worktree any more (the registry's key then blocks a new one): dropped
  try {
    const dropped = await pruneStale(h)
    if (dropped.length) lines.push(`worktree registry: dropped ${dropped.length} stale entr${dropped.length === 1 ? 'y' : 'ies'} (${dropped.map(s => `${s.key}: ${s.why}`).join('; ')})`)
  } catch (e) {
    lines.push(`worktree registry: stale entries not pruned (${String((e as Error)?.message ?? e).slice(0, 100)})`)
  }
  lines.push(...(await removeStaleSessions(h).catch(() => [] as string[]))) // threadsessions.ts: claude rm of stale thread sessions, never forced
  lines.push(await retireMemory(h).catch(e => `remembered items: not retired (${String((e as Error)?.message ?? e).slice(0, 100)})`)) // forgewrite.ts: notes that say to curl / az / gh a forge write
  return { lines }
}

// ---- check ----------------------------------------------------------------------------------------------------
// the desk's reply to `lean_doctor check`: its conversation keeps every reply, so only the FIX rows and a count of the rest, unless verbose
export function checkReply(rows: string[], verbose: boolean): string {
  if (verbose) return rows.join('\n')
  const fix = rows.filter(r => /^FIX/.test(r))
  const rest = rows.length - fix.length
  return [...fix, `${rest} other row(s) ${fix.length ? 'not shown' : 'ok: nothing to fix'}; verbose: true lists them`].join('\n')
}

// The worktree rows of a check, from the LAST background worktree analysis (jobwork.ts keeps them in the job's result): the check never runs git or du over the worktrees
// itself (a check of 40 worktrees took minutes). No job yet: one note that says how to get the rows. Instant: a few small reads. Never throws.
async function worktreeRows(h: Host, heavy: boolean): Promise<string[]> {
  try {
    const j = await lastJob(h, 'worktrees')
    const rows = j?.result?.checkRows
    if (!j || !Array.isArray(rows)) return heavy ? ['note worktree rows: no worktree analysis yet; ask the desk "show the worktrees" (a background job: it answers at once, the rows follow)'] : []
    const age = Number(await h.clock.now()) - (j.finished ?? 0)
    return [...rows.map(String), ...(age > 5 * 60_000 ? [`note worktree rows are from job ${j.id}, ${ageText(age)} ago: ask "show the worktrees" for a fresh analysis`] : [])]
  } catch {
    return []
  }
}

// 1.0.43: a check runs as a background JOB (jobwork.ts checkWork; the desk's tool answers "started"), in a process that has none of the mod's in-memory facts: `session` carries them
// (the running code's version, the hooks seen, the skill listing, the job line); the mod's own callers (the pane's setup press, the fix) pass none and the live values are used
export type SessionFacts = { version?: string; seen?: string; skill?: string; jobLine?: string }
export async function check(h: Host, root: string, o: { heavy?: boolean; session?: SessionFacts } = {}): Promise<string[]> {
  const home = await homeDir(h)
  const sf = o.session
  const runningVersion = sf ? String(sf.version ?? '') : running.version
  const out: string[] = []
  const row = (ok: boolean, what: string) => out.push(`${ok ? 'ok  ' : 'FIX '} ${what}`)
  const v = await run(h, ['claude', '--version'])
  row(v.ok, v.ok ? `claude ${v.out}` : 'claude is not on PATH')
  // 1.0.41: the background jobs (worktrees, cleanup, selftest, export) run the mod's .ts through node's type stripping: node 22.6 or newer (selftest id node-version, the diagnose script's "node:" line)
  const nv = await run(h, ['node', '--version'])
  const nver = nv.ok ? nodeVersionOf(nv.out) : null
  if (nver && (nver.major > 22 || (nver.major === 22 && nver.minor >= 6))) out.push(`ok   node ${nver.text} (background jobs: worktrees, cleanup, selftest)${nver.major === 22 && nver.minor < 18 ? '; Node 22.18 or newer needs no flag' : ''}`)
  else row(false, nver ? `node ${nver.text} is too old (22.6 at least): ${NODE_NEXT}` : `node is not found on PATH: ${NODE_NEXT}`)
  if (runningVersion) {
    const inst = await installedVersion(h, root)
    if (inst && compareVersions(inst, runningVersion) > 0) row(false, skewText(runningVersion, inst))
    else out.push(`ok   lean-agent code ${runningVersion}${inst ? ' = installed' : ' (installed version could not be read)'}`)
  }
  // threads whose session runs another plugin version than the installed one (the thread's own mod reports it, thread.json `running`):
  // an older one is ONE FIX row holding the cause and what the user can do (never a pointer to another row); a newer one (a dev copy) only a note
  const skewed = await skewedThreads(h, root).catch(() => [])
  // (the cause and advice are in the row itself: `fix` prints FIX rows only, so a separate note row never reached the user; several threads share ONE row, skew.ts skewRow)
  const olderThreads = skewed.filter(s => compareVersions(s.run, s.installed) < 0)
  const olderRow = skewRow(olderThreads, modeAdvice(await restartOlderMode(h, home).catch(() => 'ask' as const), olderThreads.length)) // (threads.restartOlder: the one step that restarts them, olderrestart.ts)
  if (olderRow) row(false, olderRow)
  for (const s of skewed) if (compareVersions(s.run, s.installed) >= 0) out.push(`note thread ${s.id} ${runsText(s.run, s.installed)}: a newer copy than the installed plugin (a dev copy?)`)
  const fb = await feedbackRow(h).catch(() => null) // config.json feedback.destination / folder (feedbackdest.ts): shown once set or wrong
  if (fb) row(fb.ok, fb.text)
  const cf = await configRow(h).catch(() => null) // the settings differing from the defaults, and the invalid ones (configtool.ts, the registry in configkeys.ts)
  if (cf) row(cf.ok, cf.fix ? `${cf.text}; fix: ${cf.fix}` : cf.text)
  row(await h.fs.exists(deskDir(home)), 'desk folder ~/lean-agent-desk')
  const real = await realPath(h, deskDir(home))
  let doc: Record<string, any> = {}
  try {
    doc = asObj(JSON.parse((await text(h, `${home}/.claude.json`)) || '{}'))
  } catch {
    /* unreadable: reported as not trusted */
  }
  row(asObj(asObj(doc.projects)[real]).hasTrustDialogAccepted === true, 'desk folder trusted')
  const want = await deskChoice(h, home)
  const have = await readModelSettings(h, `${deskDir(home)}/.claude/settings.json`)
  const same = have?.model === want.model && have?.effort === want.effort
  const exists = await h.fs.exists(`${deskDir(home)}/.claude/settings.json`)
  row(same, same ? `desk model ${want.model} / effort ${want.effort}` : exists && have === null ? 'desk .claude/settings.json does not parse: fix the file by hand' : `desk model is ${have?.model ?? 'not set'} / effort ${have?.effort ?? 'not set'}, want ${want.model} / ${want.effort}${typeof have?.model === 'string' && have.model && have.model !== want.model ? ((await deskModelConfigured(h, home)) ? ' (config.json desk)' : have.model === 'opus' && have.effort === 'high' ? ' (1.0.10 and 1.0.11 pinned opus: doctor fix replaces it with sonnet)' : ' (doctor fix updates it)') : ''}${have?.effort === OLD_DESK_EFFORT && want.effort === DESK_DEFAULT.effort && !(await deskEffortConfigured(h, home)) ? `; ${DESK_EFFORT_CHANGED}; ${DESK_EFFORT_RUNNING}` : ''}`)
  // what the live desk session runs and why (the pin applied at start, the app's choice the pin could not replace, a by-hand choice kept for the session)
  const live = await deskModelStatus(h).catch(() => null)
  if (live) row(!live.bad, `desk session model: ${live.text}${live.bad ? '; lean_doctor fix tries the pin again' : ''}`)
  const access = await hasAdditionalDirectory(h, `${deskDir(home)}/.claude/settings.json`, leanDir(home))
  row(access, access ? 'desk can open files in ~/.lean-agent' : 'desk cannot open files in ~/.lean-agent (the app says "outside this session\'s folders"): ~/.lean-agent is missing from the desk settings permissions.additionalDirectories')
  const base = await deskBaselineRow(h).catch(() => null) // deskbaseline.ts: the static read-only limit that holds without the plugin
  if (base) row(base.ok, base.text)
  // the desk's restart limit (1.0.33): the configured one, and what the model's real window makes of it (never more than 90% of the window)
  row(true, await deskLimitText(h))
  // the desk's last compaction (deskcompact.ts): a veto or a failure is shown with its reason
  const cmp = await lastCompaction(h).catch(() => null)
  // (a headless session cannot compact: nothing is broken, so a `note` row with the advice, never FIX)
  if (cmp?.result === 'unavailable') out.push(`note last desk compaction at ${new Date(cmp.ts).toISOString().slice(0, 16).replace('T', ' ')} UTC: not possible in this session; ${manualNote(cmp.tokens)}`)
  else if (cmp) row(cmp.result === 'compacted',`last desk compaction at ${new Date(cmp.ts).toISOString().slice(0, 16).replace('T', ' ')} UTC: ${cmp.result} (desk context ${kTokens(cmp.tokens)})${cmp.reason ? `: ${cmp.reason}` : ''}${cmp.result === 'compacted' ? '' : '; it is tried again when the desk turn ends (or type /compact, or start a new desk session)'}`)
  // the desk that Restart desk left behind: named until it is archived (olddesk.ts; a note, the user archives it in the app)
  out.push(...(await oldDeskRows(h).catch(() => [] as string[])))
  out.push(...(await lookRows(h).catch(() => [] as string[]))) // the optional pane theme: off, or on with isDrawn and why not (look.ts)
  // a lean_report that could not be written (the thread was given the text and the error): shown until that thread reports again (or 24 h)
  for (const rf of await reportFailures(h).catch(() => [])) row(false,`a lean_report from ${rf.thread} could not be written at ${new Date(rf.ts).toISOString().slice(0, 16).replace('T', ' ')} UTC: ${rf.error} (the thread had to paste the text; cause: its session folder is usually gone, e.g. a removed worktree it had cd'ed into). Text: ${rf.text.replace(/\s+/g, ' ').slice(0, 120)}`)
  for (const d of await droppedScriptRows(h).catch(() => [] as string[])) row(false, d) // adopted scripts whose rule line the size cap dropped (not a glob row)
  for (const r of await scheduleDoctorRows(h).catch(() => [])) row(r.ok, r.text) // scheduled scripts and threads: name, next run, last result, paused / failed (schedule.ts)
  const bigGlobs = await overCapGlobs(h).catch(() => [] as string[])
  for (const g of bigGlobs.slice(0, 5)) row(false, g)
  if (bigGlobs.length > 5) row(false, `${bigGlobs.length - 5} more rule path pattern(s) over the glob caps (lean_rules check names them)`)
  const rows = await modelRows(h).catch(() => ({ fix: [] as string[], info: [] as string[] }))
  for (const m of rows.fix) row(false, m)
  for (const m of rows.info) out.push(`note ${m}`) // the desk was switched to the pin: spend on the app's model is history, not a fault
  if (!rows.fix.length) out.push('ok   no session on an unexpected model today')
  // opus is the expensive model: a share over OPUS_SHARE_FIX percent of the last 7 days' spend is a FIX row naming the threads on it
  const os = await opusShare(h).catch(() => null)
  // Only a thread that is ON opus now is something to fix: once none is, the share is history (a note, not a FIX that stays for 7 days)
  if (os && os.total > 0 && os.pct > OPUS_SHARE_FIX && os.now.length) row(false, `opus is ${Math.round(os.pct)}% of usage tokens: threads ${os.now.join(', ')} run on opus now (last 7 days, ${fmtTokens(os.tokens)} of ${fmtTokens(os.total)}; opus needs your approval at the desk, so start new work on sonnet)`)
  else if (os && os.total > 0 && os.pct > OPUS_SHARE_FIX) out.push(`note opus was ${Math.round(os.pct)}% of the last 7 days' usage tokens (${fmtTokens(os.tokens)} of ${fmtTokens(os.total)}); no thread runs on opus now (the desk or a worker used it, or a thread that is closed): nothing to fix`)
  else if (os && os.total > 0) out.push(`ok   opus is ${Math.round(os.pct)}% of the last 7 days' spend`)
  // stale worktree registry entries, worktrees safe to prune, worktrees of closed threads: git per worktree, so only when asked for (o.heavy: lean_doctor check,
  // /lean-agent-setup, the feedback export), capped and kept 5 minutes; the pane's refresh shows the kept rows and never computes them (heavy.ts)
  if (sf ? sf.jobLine : jobHealth()) out.push(`note ${sf ? sf.jobLine : jobHealth()}`) // bgjob.ts: the job that runs (or ended a moment ago), from the 15 s timer's last look
  out.push(...(await worktreeRows(h, o.heavy === true)), ...(await spaceRows(h))) // (spaceRows reads space.json only: the size warning is one grey line in the Health card too)
  out.push(...(await cleanupRows(h))) // cleanup.ts: the last automatic pass (or the first list), one grey line from cleanup.json; nothing is computed
  out.push(...(await threadSessionRows(h).catch(() => [] as string[]))) // threadsessions.ts: stale thread sessions, session names
  out.push((await topRefusalsRow(h).catch(() => null)) ?? 'ok   no guard refusal pattern repeats') // refusals.ts: the same refusal again and again is a missing grant or command
  const staleMem = await staleMemoryCount(h).catch(() => 0) // forgewrite.ts: remembered items that describe a forge write by script (a thread gets "(retired ...)" instead)
  row(staleMem === 0, `${staleMem} remembered items describe forge writes by script${staleMem ? ' (threads get a retired note instead; run fix to retire them in the store, a backup is kept)' : ''}`)
  out.push(await selftestRow(h, runningVersion).catch(() => 'note selftest: result not readable')) // selftest.ts: reads selftest.json only; "run the selftest" writes it
  const mem = await memoryRow(h, home).catch(() => null) // memorydoctor.ts: only when something is remembered
  if (mem) row(mem.ok, mem.text)
  const sh = await text(h, `${leanDir(home)}/bin/open-desk.sh`)
  row(sh !== null && sh === (await text(h, `${root}/opener/open-desk.sh`)), 'opener script current')
  const mac = (await run(h, ['uname', '-s'])).out === 'Darwin'
  if (mac) row(await h.fs.exists(`${home}/Library/LaunchAgents/${DESK_LABEL}.plist`), 'launch agent installed')
  if (!mac) out.push('FIX  lean-agent 1.0 needs Claude Desktop (macOS)')
  const log = ((await text(h, `${leanDir(home)}/logs/opener.log`)) || '').trim().split('\n').pop()
  out.push(`last opener run: ${log || 'never'}`)
  row(await h.fs.exists(`${leanDir(home)}/migrated-1.0.json`) || !(await legacyPresent(h, home)), 'state is 1.0 (no 0.45 leftovers)')
  const alien = await foreignGuides(h)
  row(!alien.length, alien.length ? `CLAUDE.md that mentions lean-agent and 1.0 did not write (a thread or the desk may load it as memory; run fix to move one above the threads, or move a per-thread one by hand): ${alien.join(', ')}` : 'no foreign CLAUDE.md under ~/.lean-agent')
  const wtp = await worktreeProjects(h).catch(() => [])
  if (wtp.length) for (const w of wtp) out.push(`FIX  project ${w.name} (${w.path}) is a git worktree${w.of ? ` of ${w.of}` : ''} (${w.why}), not a project: unregister it with lean_thread project-remove ${w.name} (no file is deleted)`)
  else out.push('ok   no project entry is a git worktree')
  // the learned review checklist: 0.45 lessons not imported (FIX), else the store's size, last import and dropped lines (projects that have any)
  for (const name of Object.keys(asObj(await readJson<unknown>(h, `${leanDir(home)}/projects.json`, {}))).sort()) {
    for (const l of await lessonLines(h, name).catch(() => [] as string[])) {
      if (l.startsWith('WARN: ')) row(false, l.slice(6))
      else if (!l.includes('none yet')) out.push(`ok   ${name}: ${l}`)
    }
  }
  // MCP servers that reference a variable the desk and threads do not have (names only; `MCP ` rows, not FIX: nothing here is broken)
  const mcp = await mcpRows(h, home).catch(() => [] as string[])
  if (mcp.length) out.push(...mcp)
  else out.push('ok   no MCP server config references an unset variable')
  out.push(...(await mcpScopeProblems(h, home).catch(() => [] as string[]))) // a server a project's profile lists that its threads cannot see, connectors switched off: lean_doctor mcp (mcpscope.ts)
  out.push(...(await authRows(h).catch(() => [] as string[]))) // threads that cannot run because the login does not work (authwatch.ts): the finding and its fix
  out.push(...(await azRows(h).catch(() => [] as string[]))) // the Azure DevOps login expired (azlogin.ts, 1.0.36): the finding, the threads waiting on it and the fix
  out.push(...(await reportRuleRow(h).catch(() => 'ok   report rule: injected (threads)')).split('\n')) // endnudge.ts: the counters of the end-nudge, + one FIX row per thread that ended its turns at once, with the reason (turnreason.ts)
  out.push(...(await setupRows(h).catch(() => [] as string[]))) // hooks.worktreeCreated: the setting and the last setup result per worktree (wtsetup.ts, 1.0.56)
  const imp = await importNote(h, home).catch(() => null)
  if (imp) out.push(`ok   ${imp}`)
  out.push(`desk skill listing: ${sf ? (sf.skill ?? 'unknown') : skillStat()}`)
  out.push(`seen this session - ${sf ? (sf.seen ?? '') : seenNames()}`)
  return out
}

async function legacyPresent(h: Host, home: string): Promise<boolean> {
  const lean = leanDir(home)
  for (const f of ['threads.json', 'service.json', 'my-questions.json']) if (await h.fs.exists(`${lean}/${f}`)) return true
  return false
}

// ---- versioned tidy: runs once per TIDY_VERSION for everyone (0.45 or already on 1.0.x), and again on `migrate` ------------------
// 0.45 left guide files that a thread or the desk loads as a PARENT-folder memory file and that tell it to use the removed
// `lean-agent` CLI, and current-thread.json (written by the 0.45 CLI; nothing in 1.0 reads it). They move to legacy-0.45/ (an
// earlier backup of the same name is kept: the new one gets a timestamp). Only a CLAUDE.md that 1.0 did not write (no GENERATED
// first lines) AND that mentions lean-agent is touched: a user's own notes stay. The version done lives in the mod's store.
export const TIDY_VERSION = 5 // 2: legacy-0.45/index.md; 3: parent guide re-check (guardParents); 4: 0.45 mcp-env.json import (mcpenv.ts); 5: 0.45 review lessons (library/<p>/cards.json, review-learned.json) copied and imported (reviewlessons.ts)
const GENERATED = /generated by (the )?lean-agent/
// a CLAUDE.md 1.0 did not write that mentions lean-agent
const isForeign = (body: string | null): body is string => body !== null && !GENERATED.test(body.split('\n').slice(0, 3).join('\n')) && /lean-agent/i.test(body)
// What the 0.45 guide says of itself (its title, or the commands of the removed CLI). guardParents, which runs at every start, moves
// only such a file: a user's own memory file that merely mentions lean-agent stays where it is.
const OLD_GUIDE = /orchestrator guide|(?:^|[`$] ?|\n)\s*lean-agent (?:run|new|update|sync|doctor|worktree|todo|schedule|service|logs)\b|`lean-agent [a-z]+/i
const isOldGuide = (body: string | null): body is string => isForeign(body) && OLD_GUIDE.test(body)
// The one short file 1.0 keeps at the top of the thread folders: a stale guide that comes back is then noticed (it replaces nothing of
// the thread's own CLAUDE.md, which is generated per thread). About 40 tokens, loaded by every thread as parent memory.
export const GUARD_TEXT = '<!-- generated by lean-agent: thread folders take their instructions from their own CLAUDE.md; edits are overwritten -->\nOnly the CLAUDE.md in your own folder is your guide; any other lean-agent guide above it is stale: ignore it.\n'
// CLAUDE.md files above a thread's or a worktree's folder (loaded as parent memory), at the top of ~/.lean-agent, under each
// project folder, and each thread's own; the ones 1.0 did not write and that mention lean-agent
export async function foreignGuides(h: Host): Promise<string[]> {
  const home = await homeDir(h)
  const lean = leanDir(home)
  const cand = [`${lean}/CLAUDE.md`, `${threadsDir(home)}/CLAUDE.md`, `${lean}/worktrees/CLAUDE.md`]
  const dirs = (p: string) => h.fs.list(p).catch(() => [] as { name: string; kind: string }[])
  for (const t of await liveNames(h, home)) if (t.kind === 'dir') cand.push(`${threadsDir(home)}/${t.name}/CLAUDE.md`) // (the live threads' own guides: a closed thread's folder is not a session's folder; 1.0.41: not every folder)
  for (const p of await dirs(`${lean}/worktrees`)) if (p.kind === 'dir') cand.push(`${lean}/worktrees/${p.name}/CLAUDE.md`)
  for (const p of await dirs(lean)) if (p.kind === 'dir' && !['threads', 'worktrees', 'desk', 'legacy-0.45', 'memory', 'logs', 'githooks', 'bin'].includes(p.name)) cand.push(`${lean}/${p.name}/CLAUDE.md`)
  const out: string[] = []
  for (const f of cand) {
    if (isForeign(await text(h, f))) out.push(f)
  }
  return out
}

// `mv` to legacy-0.45/ (an earlier backup of the same name is kept: the new one gets a timestamp); the name moved, or null
async function moveAside(h: Host, f: string): Promise<string | null> {
  const lean = leanDir(await homeDir(h))
  const leg = `${lean}/${LEGACY}`
  await mkdirp(h, leg)
  let name = f.slice(lean.length + 1).replace(/\//g, '__')
  if (await h.fs.exists(`${leg}/${name}`)) name += `.${await h.clock.now()}`
  return (await run(h, ['mv', f, `${leg}/${name}`])).ok ? name : null
}

// NOT version gated, cheap, run at every session start of any role, before a thread is started by the desk and by `fix`: the parent
// CLAUDE.md files a thread folder inherits (a session reads them BEFORE the mod's session.start, so this must also run before the start)
// that 1.0 did not write move to legacy-0.45/, and the tiny guard file takes the threads folder's place. A user's own file that does
// not mention lean-agent is never touched.
export async function guardParents(h: Host): Promise<string[]> {
  const home = await homeDir(h)
  const lean = leanDir(home)
  const lines: string[] = []
  const moved: string[] = []
  for (const f of [`${lean}/CLAUDE.md`, `${threadsDir(home)}/CLAUDE.md`, `${lean}/worktrees/CLAUDE.md`]) {
    if (!isOldGuide(await text(h, f))) continue // (one read: a missing file is null)
    // two sessions starting together: the move is made under a lock and the file looked at again inside it
    const name = await withFolderLock(h, `${lean}/.guard-lock`, async () => (isOldGuide(await text(h, f)) ? moveAside(h, f) : null)).catch(() => null)
    if (name) { moved.push(name); lines.push(`stale 0.45 guide moved to ${LEGACY}: ${name}`) }
  }
  if (moved.length) {
    const done = await readJson<{ v?: number; moved?: string[] }>(h, `${lean}/tidy.json`, {})
    await writeJson(h, `${lean}/tidy.json`, { v: TIDY_VERSION, moved: [...(Array.isArray(done.moved) ? done.moved : []), ...moved] })
  }
  const guard = `${threadsDir(home)}/CLAUDE.md`
  const have = await text(h, guard)
  // written when absent (and the threads folder exists, or a stale file just left it), or when it is 1.0's own older text; a user's own file stays
  if (have === null ? moved.length > 0 || (await h.fs.exists(threadsDir(home)).catch(() => false)) : have !== GUARD_TEXT && GENERATED.test(have.split('\n').slice(0, 3).join('\n'))) await atomicWrite(h, guard, GUARD_TEXT)
  return lines
}
// The desk's 30 s tick: a parent guide that reappears mid-session (an old install, a restored backup) is caught without waiting for the
// next lean_thread call. Four stats (the size, and the mtime when the host gives one, or "absent"); guardParents runs only when that
// signature changed since the last look, and the signature is taken again after it ran (its own moves and writes are not a change). A
// stale guide that is still there afterwards (a move that failed, the lock held by a starting session) is looked at again at the next tick.
let guardSeen = ''
export const resetGuardTick = () => { guardSeen = '' }
async function guardSignature(h: Host): Promise<string> {
  const home = await homeDir(h)
  const lean = leanDir(home)
  const out: string[] = []
  for (const f of [`${lean}/CLAUDE.md`, `${threadsDir(home)}/CLAUDE.md`, `${lean}/worktrees/CLAUDE.md`, threadsDir(home)]) {
    try {
      const s = await h.fs.stat(f)
      out.push(`${s.size}:${(s as { mtimeMs?: number }).mtimeMs ?? ''}`) // (the typed stat has no mtime; a host that returns one gets it counted)
    } catch {
      out.push('-')
    }
  }
  return out.join('|')
}
export async function guardTick(h: Host): Promise<string[]> {
  const sig = await guardSignature(h)
  if (sig === guardSeen) return []
  const lines = await guardParents(h).catch(() => [] as string[])
  const home = await homeDir(h)
  const lean = leanDir(home)
  let stuck = false
  for (const f of [`${lean}/CLAUDE.md`, `${threadsDir(home)}/CLAUDE.md`, `${lean}/worktrees/CLAUDE.md`]) if (isOldGuide(await text(h, f))) stuck = true
  guardSeen = stuck ? '' : await guardSignature(h)
  return lines
}
// ---- legacy-0.45/index.md: one line per old card (title, size, area guess) so `learn` can pick candidate facts ----------------
const MAX_CARDS = 400
const MAX_CARD_BYTES = 65_536
const wordsOf = (t: string) => t.replace(/[|\n\r]/g, ' ').replace(/\s+/g, ' ').trim()
// the card's own title: a JSON `title`/`name`, else the first Markdown heading or first line; the file name when nothing reads
function cardTitle(file: string, body: string): { title: string; area: string } {
  let title = ''
  let area = ''
  try {
    const j = JSON.parse(body)
    if (j && typeof j === 'object' && !Array.isArray(j)) {
      title = String(j.title ?? j.name ?? j.topic ?? '')
      area = String(j.area ?? j.scope ?? (Array.isArray(j.paths) ? j.paths[0] : j.paths ?? j.path ?? '') ?? '')
    }
  } catch {
    /* not JSON: Markdown */
  }
  if (!title) title = /^#+\s*(.+)$/m.exec(body)?.[1] ?? body.split('\n').find(l => l.trim()) ?? ''
  if (!area) area = /(?:^|[\s`(])((?:[\w.@-]+\/)+[\w.@-]+\.\w+|(?:[\w.@-]+\/){2,})/.exec(body)?.[1] ?? '' // the first file path (or a deep folder) the card names; prose like and/or is no area
  const first = area.replace(/^\.?\//, '').split('/')[0] ?? ''
  return { title: wordsOf(title).slice(0, 80) || file.replace(/\.[^.]+$/, ''), area: first && !first.includes('*') ? first : '?' }
}
// Writes legacy-0.45/index.md from the cards-<project>/ folders there; returns a line for the migration/tidy report ('' = no cards).
export async function legacyIndex(h: Host): Promise<string> {
  const home = await homeDir(h)
  const leg = `${leanDir(home)}/${LEGACY}`
  const rows: string[] = []
  let n = 0
  for (const d of (await h.fs.list(leg).catch(() => [])).filter(x => x.kind === 'dir' && x.name.startsWith('cards-')).sort((a, b) => a.name.localeCompare(b.name))) {
    const project = d.name.slice(6)
    const cards: string[] = []
    for (const f of (await h.fs.list(`${leg}/${d.name}`).catch(() => [])).filter(x => x.kind === 'file').sort((a, b) => a.name.localeCompare(b.name))) {
      if (++n > MAX_CARDS) break
      const size = Number((await h.fs.stat(`${leg}/${d.name}/${f.name}`).catch(() => null))?.size) || 0
      const body = size > MAX_CARD_BYTES ? '' : ((await text(h, `${leg}/${d.name}/${f.name}`)) ?? '') // a huge card is listed by name, not read
      const c = cardTitle(f.name, body)
      cards.push(`- ${f.name} | ${c.title} | ${size || new TextEncoder().encode(body).length} bytes | area? ${c.area}`)
    }
    if (cards.length) rows.push(`## ${project}`, `Folder: ~/.lean-agent/${LEGACY}/${d.name}/`, ...cards, '')
  }
  // 0.45's library/<project>/cards.json (copied to lessons-<project>/): its note cards are candidate facts too; the review-checklist and
  // shared-helpers cards are not listed, their lines are in the project's lesson store (reviewlessons.ts)
  for (const d of (await h.fs.list(leg).catch(() => [])).filter(x => x.kind === 'dir' && x.name.startsWith('lessons-')).sort((a, b) => a.name.localeCompare(b.name))) {
    const doc = await readJson<unknown>(h, `${leg}/${d.name}/cards.json`, [])
    const list: any[] = Array.isArray(doc) ? doc : Array.isArray(asObj(doc).cards) ? asObj(doc).cards : []
    const cards: string[] = []
    for (const c of list) {
      const id = String(asObj(c).id ?? '')
      if (!id || c.archived || /^(review-checklist|shared-helpers)(-|$)/.test(id)) continue
      if (++n > MAX_CARDS) break
      const t = cardTitle(id, JSON.stringify({ title: c.title ?? c.name ?? id, area: Array.isArray(c.globs) ? c.globs[0] : c.area ?? '' }))
      const body = String(c.text ?? '')
      cards.push(`- ${id} | ${t.title} | ${new TextEncoder().encode(body).length} bytes | area? ${t.area === '?' ? cardTitle(id, body).area : t.area}`)
    }
    if (cards.length) rows.push(`## ${d.name.slice(8)} (0.45 library cards)`, `File: ~/.lean-agent/${LEGACY}/${d.name}/cards.json (a JSON list; the card text is in each entry's "text")`, ...cards, '')
  }
  if (!rows.length) return ''
  const head = ['# 0.45 cards (read-only archive)', '', 'Candidate facts for the learn skill, not rules: read the ones for the area you are learning, check every claim against the code,', 'drop hashes, PR/branch status, sizes, counts, dates, diaries and file:line cites. One line per card: file | title | size | area guess.', '']
  const md = [...head, ...rows].join('\n')
  if ((await text(h, `${leg}/index.md`)) !== md) await atomicWrite(h, `${leg}/index.md`, md)
  return `legacy cards indexed in ${LEGACY}/index.md (${Math.min(n, MAX_CARDS)} card(s))`
}

export async function tidyLegacy(h: Host, force = false): Promise<string[]> {
  const home = await homeDir(h)
  const lean = leanDir(home)
  if (!force && (await h.store.get('tidy.v').catch(() => undefined)) === TIDY_VERSION) return []
  const lines: string[] = []
  const leg = `${lean}/${LEGACY}`
  const done = await readJson<{ v?: number; moved?: string[] }>(h, `${lean}/tidy.json`, {})
  const moved: string[] = []
  const targets = [...(await foreignGuides(h)).filter(f => !/\/threads\/t\d+\/CLAUDE\.md$/.test(f)), ...((await h.fs.exists(`${lean}/current-thread.json`)) ? [`${lean}/current-thread.json`] : [])]
  for (const f of targets) {
    const name = await moveAside(h, f)
    if (name) moved.push(name)
  }
  if (moved.length) {
    lines.push(`0.45 leftovers moved to ${LEGACY}: ${moved.join(', ')}`)
    await writeJson(h, `${lean}/tidy.json`, { v: TIDY_VERSION, moved: [...(Array.isArray(done.moved) ? done.moved : []), ...moved] })
  }
  // 0.45's review lessons (library/<project>/cards.json, review-learned.json): copied to legacy-0.45/lessons-<project>/ (originals stay) and
  // their live lines imported into the per-project lesson store; before the index, which lists the copied note cards
  const les = await importLegacyLessons(h).catch(() => ({ lines: [] as string[], retry: true }))
  lines.push(...les.lines)
  const idx = await legacyIndex(h).catch(() => '') // for everyone, also for people migrated before 1.0.6
  if (idx) lines.push(idx)
  // 0.45's mcp-env.json: plain non-secret values into the settings env block (names told), commands and secrets stay in the file
  const imp = await importMcpEnv(h, home).catch(() => ({ lines: [] as string[], retry: false }))
  lines.push(...imp.lines)
  if (moved.length === targets.length && !imp.retry && !les.retry) await h.store.set('tidy.v', TIDY_VERSION).catch(() => undefined) // a failed move or import is tried again at the next start
  return lines
}

// ---- migrate --------------------------------------------------------------------------------------------------
export type Migrated = { done: boolean; already?: boolean; lines: string[] }
export async function migrate(h: Host, root: string): Promise<Migrated> {
  const home = await homeDir(h)
  const lean = leanDir(home)
  const flag = `${lean}/migrated-1.0.json`
  if (await h.fs.exists(flag)) {
    await setNotice(h, 'migrate', null)
    return { done: true, already: true, lines: ['already migrated', ...(await tidyLegacy(h, true).catch(() => [] as string[]))] }
  }
  const lines: string[] = []
  const leg = `${lean}/${LEGACY}`
  await mkdirp(h, leg)
  const now = await h.clock.now()
  const move = async (from: string, name: string) => {
    if (!(await h.fs.exists(from))) return false
    const r = await run(h, ['mv', '-f', from, `${leg}/${name}`])
    return r.ok
  }
  const names = await h.fs.list(lean).catch(() => [] as { name: string; kind: string }[])

  // goals: open, thread-less ones only (a goal belongs to its thread, and every 0.45 thread is closed below)
  const g0 = asObj(await readJson<unknown>(h, `${lean}/goals.json`, {}))
  if (Array.isArray(g0.items)) {
    await writeJson(h, `${leg}/goals.json`, g0)
    const goals: Record<string, { text: string; ts: number }> = {}
    const OPEN = ['active', 'waiting-user', 'stuck', 'blocked']
    for (const g of g0.items as any[]) {
      if (!g || !OPEN.includes(g.state) || g.thread) continue
      const text0 = String(g.next || g.ref || '').trim()
      if (text0) goals[`g${String(g.id ?? Object.keys(goals).length + 1).replace(/^\D+/, '')}`] = { text: text0, ts: now }
    }
    await writeJson(h, `${lean}/goals.json`, goals)
    lines.push(`goals: ${Object.keys(goals).length} open kept, old file archived`)
  }

  // questions to the user: open ones addressed to the desk
  const q0 = asObj(await readJson<unknown>(h, `${lean}/my-questions.json`, {}))
  if (Array.isArray(q0.items)) {
    const have = (await readJsonl<{ question?: string }>(h, `${lean}/questions.jsonl`)).map(r => r.question)
    let n = 0
    for (const q of q0.items as any[]) {
      if (!q || q.status !== 'open' || q.target !== 'main' || !String(q.text || '').trim() || have.includes(String(q.text))) continue
      await appendJsonl(h, `${lean}/questions.jsonl`, { ts: Math.round(Number(q.ts) * (Number(q.ts) < 1e12 ? 1000 : 1)) || now, from: 'main', question: String(q.text), options: [], answered: false })
      // 0.45 questions to 'main' have no thread to answer them: they are closed here, in answers.jsonl, at migration
      const id = (await readJsonl(h, `${lean}/questions.jsonl`)).length
      await appendJsonl(h, `${lean}/answers.jsonl`, { ts: now, q: id, thread: 'main', text: 'closed at migration from 0.45' })
      n++
    }
    await move(`${lean}/my-questions.json`, 'my-questions.json')
    lines.push(`questions: ${n} migrated (closed: no thread to answer)`)
  }
  await move(`${lean}/waiting.json`, 'waiting.json')

  // threads: all closed (user decision). Nothing is converted; a readable summary stays in the legacy folder.
  const t0 = asObj(await readJson<unknown>(h, `${lean}/threads.json`, {}))
  const ts = Object.values(asObj(t0.threads)).filter((t: any) => t && t.id && t.id !== 'main')
  if (ts.length) {
    const md = ['# 0.45 threads closed by the 1.0 migration', '', ...ts.map((t: any) => `- ${t.id} ${String(t.title || '')} (created ${String(t.created || '').slice(0, 10)})${(t.notes || []).length ? ': ' + String((t.notes as string[]).slice(-1)[0]).slice(0, 200) : ''}`)]
    await atomicWrite(h, `${leg}/closed-threads.md`, md.join('\n') + '\n')
  }
  await move(`${lean}/threads.json`, 'threads.json')
  lines.push(`threads: ${ts.length} old thread(s) closed, none carried over`)

  // recipes -> <project>/skills/<name>/SKILL.md ; cards -> legacy (learn <project> rebuilds them as rules)
  let skills = 0
  const learn: string[] = []
  for (const f of await h.fs.list(`${lean}/recipes`).catch(() => [])) {
    const m = /^([A-Za-z0-9._-]+)\.json$/.exec(f.name)
    if (!m) continue
    const store = asObj(await readJson<unknown>(h, `${lean}/recipes/${f.name}`, {}))
    for (const [name, r0] of Object.entries(store)) {
      const r = asObj(r0)
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) || !String(r.task || '').trim()) continue
      const tools = r.read_only ? '\nallowed-tools: Read, Grep, Glob' : ''
      const body = `---\nname: ${name}\ndescription: ${String(r.why || name).replace(/\s+/g, ' ').slice(0, 200)}\nmodel: ${String(r.model || 'sonnet')}${tools}\n---\n\n${String(r.task).trim()}\n`
      await atomicWrite(h, `${lean}/${m[1]}/skills/${name}/SKILL.md`, body)
      skills++
    }
  }
  if (await h.fs.exists(`${lean}/recipes`)) await move(`${lean}/recipes`, 'recipes')
  for (const d of names) {
    if (d.kind !== 'dir' || [LEGACY, 'threads', 'desk', 'bin', 'logs', 'memory', 'recipes'].includes(d.name)) continue
    if (await h.fs.exists(`${lean}/${d.name}/cards`)) {
      await move(`${lean}/${d.name}/cards`, `cards-${d.name}`)
      learn.push(d.name)
    }
  }
  lines.push(`recipes: ${skills} converted to skills`)
  if (learn.length) lines.push(`cards moved to ${LEGACY}; run the learn skill for: ${learn.join(', ')}`)
  const idx = await legacyIndex(h).catch(() => '')
  if (idx) lines.push(idx)

  // legacy files and the old service
  const old = ['service.json', 'up.json', 'desk.json', 'windows.json', 'session-cap.json', 'current-thread.json']
  for (const d of names) if (d.kind === 'file' && (old.includes(d.name) || d.name.endsWith('.lock') || /^(self-)?update/.test(d.name))) await move(`${lean}/${d.name}`, d.name)
  const plistOld = `${home}/Library/LaunchAgents/${OLD_LABEL}.plist`
  if (await h.fs.exists(plistOld)) {
    const uid = (await run(h, ['id', '-u'])).out
    if (uid) await run(h, ['launchctl', 'bootout', `gui/${uid}/${OLD_LABEL}`])
    await move(plistOld, `${OLD_LABEL}.plist`)
    lines.push('old com.lean-agent.up service unloaded and its plist archived')
  }
  // Linux: the 0.45 systemd user unit is switched off and archived (1.0 is macOS-only); tolerant when systemctl is absent
  const unit = `${home}/.config/systemd/user/lean-agent.service`
  if (await h.fs.exists(unit)) {
    const off = await run(h, ['systemctl', '--user', 'disable', '--now', 'lean-agent.service'])
    await move(unit, 'lean-agent.service')
    lines.push(off.ok ? 'old lean-agent.service (systemd user unit) disabled and archived' : 'old lean-agent.service archived; systemctl --user disable --now failed or is missing: stop it by hand if it still runs')
  }
  for (const p of [`${home}/.local/bin/lean-agent`, '/opt/homebrew/bin/lean-agent', '/usr/local/bin/lean-agent']) {
    if (!(await h.fs.exists(p))) continue
    const real = await realPath(h, p)
    const body = (await text(h, p)) || ''
    if (/\/lean-agent\//.test(real) || /lean_agent|lean-agent/.test(body)) {
      if ((await run(h, ['rm', '-f', p])).ok) lines.push(`removed the old lean-agent command shim (${p.replace(home, '~')}); 1.0 has no CLI`)
    }
  }

  lines.push(...(await tidyLegacy(h, true).catch(() => [] as string[])))
  const f = await fix(h, root)
  lines.push(...f.lines)
  await writeJson(h, flag, { at: now, date: ISO(now), threadsClosed: ts.length, learn })
  await setNotice(h, 'migrate', null)
  return { done: true, lines }
}

// ---- automatic cleanup of leftover 0.45 state (first session.start of the 1.0 mod, any local session) --------------
// `claude plugin update` removes the 0.45 files, but the KeepAlive launch agent / Restart=always unit stays registered and would
// crash-loop against the removed shim. So the old service is unloaded FIRST (tolerant), then the idempotent migrate runs;
// if that fails the user gets a notice (pane + status line). Everything is logged to ~/.lean-agent/logs/migrate.jsonl.
export const MIGRATE_NOTICE = 'lean-agent 1.0: run migrate in the desk'
export async function leftover45(h: Host): Promise<string[]> {
  const home = await homeDir(h)
  const found: string[] = []
  if (await h.fs.exists(`${home}/Library/LaunchAgents/${OLD_LABEL}.plist`)) found.push('launch agent')
  if (await h.fs.exists(`${home}/.config/systemd/user/lean-agent.service`)) found.push('systemd unit')
  if (await h.fs.exists(`${leanDir(home)}/up.json`)) found.push('up.json')
  for (const p of [`${home}/.local/bin/lean-agent`, '/opt/homebrew/bin/lean-agent', '/usr/local/bin/lean-agent'])
    if (await h.fs.exists(p)) {
      const body = (await text(h, p)) || ''
      if (/lean_agent|lean-agent/.test(body) || /\/lean-agent\//.test(await realPath(h, p))) found.push('command shim')
    }
  return found
}

export async function autoMigrate(h: Host, root: string): Promise<{ found: string[]; lines: string[] }> {
  const home = await homeDir(h)
  const lean = leanDir(home)
  const found = await leftover45(h)
  const migrated = await h.fs.exists(`${lean}/migrated-1.0.json`)
  const guard = () => guardParents(h).catch(() => [] as string[]) // every start, outside the tidy.v gate
  if (!found.length && (migrated || !(await legacyPresent(h, home)))) {
    await setNotice(h, 'migrate', null)
    const t = await tidyLegacy(h).catch(() => [] as string[]) // for everyone, also on 1.0.x
    return { found, lines: [...t, ...(await guard())] }
  }
  const lines: string[] = []
  if (found.includes('launch agent')) {
    const uid = (await run(h, ['id', '-u'])).out
    const r = uid ? await run(h, ['launchctl', 'bootout', `gui/${uid}/${OLD_LABEL}`]) : { ok: false }
    lines.push(r.ok ? 'old launch agent unloaded' : 'old launch agent: launchctl bootout failed or it was not loaded')
  }
  if (found.includes('systemd unit')) {
    const r = await run(h, ['systemctl', '--user', 'disable', '--now', 'lean-agent.service'])
    lines.push(r.ok ? 'old systemd unit disabled' : 'old systemd unit: systemctl --user disable --now failed')
  }
  lines.push(...(await tidyLegacy(h).catch(() => [] as string[]))) // after the old service is unloaded
  lines.push(...(await guard()))
  let error = ''
  try {
    const m = await migrate(h, root)
    lines.push(...m.lines)
    await setNotice(h, 'migrate', null)
  } catch (e) {
    error = String((e as Error)?.message ?? e).slice(0, 200)
    await setNotice(h, 'migrate', MIGRATE_NOTICE)
  }
  await appendJsonl(h, `${lean}/logs/migrate.jsonl`, { ts: await h.clock.now(), found, lines, error }).catch(() => undefined)
  return { found, lines }
}
