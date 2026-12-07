// 1.0.49: adopted scripts used through lean_run count; a script's rule line is never dropped silently (reserve, width, "dropped by the size cap");
// a thread hears of the adopted scripts once; an update whose only reasons the user already accepted is a refresh, not an adapt. Canned input only.
import { expect, test } from 'claude-code/testing'
import { fakeHost, withSha } from './fake'
import { readJsonl } from './state'
import { MAX_LINE_WIDTH, capLine, checkRules, droppedScriptRows, overCapGlobs, readDropped, ruleMetrics, ruleProblems } from './rules'
import { resetLocks } from './threads'
import { hashText } from './recipe'
import { PREFACE, RESERVE_CHARS, RESERVE_LINES, rebuildScriptRules, syncWithScripts } from './rulelines'
import { auditFromReply as audited0, briefBlock, markAuditStarted, noteBash, noteRunUse, noteUse, resetScripts, scriptCounts, scriptTool, scriptsLine, useCounts } from './scripts'
import type { Who } from './scripts'

const T: Who = { kind: 'thread', id: 't1' }
const D: Who = { kind: 'desk' }
const SRC = '/tmp/w/count.py'
const CODE = 'import sys\nprint(sum(1 for _ in open(sys.argv[1])))\n'
const DIR = '/h/.lean-agent/proj/scripts/count-lines'
const PDIR = '/h/.lean-agent/proj'

function setup() {
  resetScripts()
  const h = fakeHost(null)
  h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', project: 'proj' }))
  h.files.set(SRC, CODE)
  h.git.handler = a => (a[0] === 'rev-parse' ? { exitCode: 0, stdout: '/repo/.git\n' } : { exitCode: 1, stdout: '' })
  return h
}
const prop = (h: any, o: any = {}) =>
  scriptTool(h.host, T, { action: 'propose', name: 'count-lines', path: SRC, purpose: 'Count the lines of a file', run: 'python3 {script} <file>', inputs: ['a file path'], outputs: ['stdout'], ...o })
const line = (o: any = {}) =>
  `LEAN-AUDIT ${JSON.stringify({ name: 'count-lines', verdict: 'adopt', reads: [], writes: [], network: false, deletes: false, secrets: false, hardcoded: [], deterministic: true, errors_handled: true, generalises: true, changes: [], reason: '', ...o })}`
const brief = async (h: any) => {
  const r = await scriptTool(h.host, T, { action: 'audit', name: 'count-lines' })
  return r.ok ? briefBlock(r.text) : 'no brief'
}
const aud = async (h: any, text: string) => audited0(h.host, 't1', await withSha(h.host, text), await brief(h))
const meta = (h: any) => JSON.parse(h.files.get(`${DIR}/meta.json`))
const EDIT = [{ find: 'sum(1 for _ in open(sys.argv[1]))', replace: 'sum(1 for _ in open(sys.argv[1]) if _.strip())' }]

// ---- a: lean_run counts -----------------------------------------------------------------------------------------------------------
test('lean_run of an adopted script counts one use; a non-zero exit is a failure and the second marks needs-update; another command counts nothing', async () => {
  const h = setup()
  await prop(h)
  expect(await aud(h, line())).toContain('adopted')
  expect(await noteRunUse(h.host, `python3 ${DIR}/run /tmp/x.log`, 't1', 0)).toBeNull() // a dry run or a build: one use
  expect(await useCounts(h.host)).toEqual({ 'count-lines': 1 })
  expect(await noteRunUse(h.host, `python3 ${DIR}/run /tmp/x.log && python3 ${DIR}/run /tmp/y.log`, 't1', 0)).toBeNull()
  expect(await useCounts(h.host)).toEqual({ 'count-lines': 2 }) // two segments naming the same script: one use per command
  // a probe SEGMENT never counts a failure (--help, --version, --dry-run, -h in the segment that runs the script): the use counts, no failure
  for (const [cmd, exit] of [[`python3 ${DIR}/run --help`, 2], [`python3 ${DIR}/run --dry-run /tmp/x`, 1], [`python3 ${DIR}/run -h`, 1], [`python3 ${DIR}/run --version`, 1]] as const) expect(await noteRunUse(h.host, cmd, 't1', exit)).toBeNull()
  expect(meta(h).failures ?? 0).toBe(0)
  expect(await useCounts(h.host)).toEqual({ 'count-lines': 6 })
  // in a CHAIN the exit code belongs to the whole chain: the use counts, no failure (gen ok + npm test fails; script | grep exits 1)
  expect(await noteRunUse(h.host, `python3 ${DIR}/run /tmp/x.log && npm test`, 't1', 1)).toBeNull()
  expect(await noteRunUse(h.host, `python3 ${DIR}/run /tmp/x.log | grep nothing`, 't1', 1)).toBeNull()
  expect(await noteRunUse(h.host, `cd /tmp && python3 ${DIR}/run /tmp/x.log`, 't1', 1)).toBeNull() // (a leading cd is a chain too: not accepted)
  expect(meta(h).failures ?? 0).toBe(0)
  expect(await useCounts(h.host)).toEqual({ 'count-lines': 9 })
  // the script's own run alone (env assignments before it are fine): -h with another argument is a host flag, not a probe; exit 2 is a failure
  const first = await noteRunUse(h.host, `FOO=1 python3 ${DIR}/run -h myhost`, 't1', 1)
  expect(first).toContain('failed (1 failure')
  expect(meta(h).failures).toBe(1)
  const second = await noteRunUse(h.host, `python3 ${DIR}/run /tmp/x.log`, 't1', 2)
  expect(second).toContain('marked needs-update')
  expect(meta(h).state).toBe('needs-update')
  const rows = await readJsonl<any>(h.host, '/h/.lean-agent/scripts/uses.jsonl')
  expect(rows.filter(r => r.failed).length).toBe(2)
  expect(rows.length).toBe(11)
  // another scripts/ path (a repo's own scripts/build.sh) is not an adopted script: nothing counts, no failure
  expect(await noteRunUse(h.host, 'bash /repo/scripts/build.sh', 't1', 1)).toBeNull()
  const before = rows.length
  expect(await noteRunUse(h.host, 'npm test', 't1', 0)).toBeNull()
  expect(await noteRunUse(h.host, 'ls /h/.lean-agent/proj/scripts/count-lines/', 't1', 0)).toBeNull()
  expect((await readJsonl<any>(h.host, '/h/.lean-agent/scripts/uses.jsonl')).length).toBe(before)
  expect(await scriptCounts(h.host)).toBeDefined()
})

test('a counting error never stops a lean_run (the helper answers null)', async () => {
  const h = setup()
  h.files.set('/h/.lean-agent/scripts/uses.jsonl', '') // (nothing adopted: no run, no error)
  expect(await noteRunUse(h.host, `python3 ${DIR}/run`, 't1', 0)).toBeNull()
  expect(await noteRunUse(h.host, '', 't1', 1)).toBeNull()
})

// ---- b: the rule lines ---------------------------------------------------------------------------------------------------------------
const LONG = 'Count the lines of every export file and sum them by customer and by month so the monthly report needs no model reading of the data at all, with totals'
const BASE8 = ['# project', ...Array.from({ length: 7 }, (_, i) => `- learned line ${i + 1}: ${'x'.repeat(i === 6 ? 70 : 78)}`)].join('\n') + '\n'

test('a learned _project rule of 8 lines / 626+ characters still gets the prefer-scripts line and the script line (the reserve), nothing silent', async () => {
  const h = setup()
  h.files.set(`${PDIR}/rules/_project.md`, BASE8)
  expect(ruleMetrics(BASE8).lines).toBe(8)
  expect(ruleMetrics(BASE8).chars).toBeGreaterThan(600) // already over the soft cap: before 1.0.49 the whole block was dropped
  await prop(h, { purpose: LONG, run: 'python3 {script} /srv/exports/customer-month-totals/2026/<file> --by customer --by month' })
  expect(await aud(h, line())).toContain('adopted')
  await rebuildScriptRules(h.host, 'proj')
  const text = h.files.get(`${PDIR}/rules/_project.md`)!
  expect(text).toContain(PREFACE)
  expect(text).toContain('count-lines/run')
  const m = ruleMetrics(text)
  expect(m.widest).toBeLessThanOrEqual(MAX_LINE_WIDTH) // the 280-wide line is shortened, not dropped
  expect(m.lines).toBeLessThanOrEqual(10 + RESERVE_LINES)
  expect(ruleProblems('_project.md', text, 3)).toEqual([]) // still under the hard cap: sync copies it
  expect(h.files.has(`${PDIR}/scripts-dropped.json`)).toBe(false)
  const s = await syncWithScripts(h.host, 'proj', '/repo')
  expect(s.dropped).toBeUndefined()
})

test('the script line is cut to the width cap: purpose first, then the explanation; a short one stays as it was', async () => {
  const h = setup()
  await prop(h, { purpose: LONG, run: 'python3 {script} /srv/exports/customer-month-totals/2026/<file> --by customer --by month' })
  expect(await aud(h, line())).toContain('adopted')
  const t = h.files.get(`${PDIR}/rules/_project.md`)!
  const l = t.split('\n').find(x => x.includes('count-lines/run'))!
  expect(l.length).toBeLessThanOrEqual(MAX_LINE_WIDTH)
  expect(l).toContain('…')
  const h2 = setup()
  await prop(h2)
  await aud(h2, line())
  expect(h2.files.get(`${PDIR}/rules/_project.md`)).toContain(`- Count the lines of a file: run \`python3 ${DIR}/run <file>\` (script, do not compute this by reading files)`)
})

test('when a script line still cannot fit it is dropped LOUDLY: the sync answer, lean_rules check, doctor and the thread line all name it', async () => {
  const h = setup()
  const full = ['# project', ...Array.from({ length: 12 }, (_, i) => `- learned line ${i + 1}: ${'y'.repeat(150)}`)].join('\n') + '\n' // over the hard cap: no reserve helps
  h.files.set(`${PDIR}/rules/_project.md`, full)
  h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ proj: { path: '/repo' } }))
  await prop(h)
  await aud(h, line())
  const s = await syncWithScripts(h.host, 'proj', '/repo')
  expect(s.dropped).toEqual(['count-lines'])
  expect(s.lines.join('\n')).toContain('1 rule line(s) dropped by the size cap: count-lines')
  expect(capLine(s)).toContain('dropped by the size cap: count-lines')
  const chk = await checkRules(h.host, 'proj')
  expect(chk.lines.join('\n')).toContain('1 script rule line(s) dropped by the size cap: count-lines')
  expect(chk.lines.filter(l => l.startsWith('scripts:')).length).toBe(1) // its own line (the "over the cap" count in the header is the rule's own lines)
  expect((await overCapGlobs(h.host)).join('\n')).not.toContain('dropped') // not a glob-cap row
  expect((await droppedScriptRows(h.host)).join('\n')).toContain('1 script rule line(s) dropped by the size cap: count-lines') // doctor's own row
  // the rule was shortened afterwards: the next rebuild clears it
  h.files.set(`${PDIR}/rules/_project.md`, '# project\n- one short line\n')
  await rebuildScriptRules(h.host, 'proj')
  expect((await syncWithScripts(h.host, 'proj', '/repo')).dropped).toBeUndefined()
  expect(RESERVE_CHARS).toBeGreaterThan(0)
})

// ---- c: a thread hears of the adopted scripts once ---------------------------------------------------------------------------------
test('a thread gets ONE line naming the adopted scripts of its project (at most 6), once per session; none adopted: no line', async () => {
  const h = setup()
  expect(await scriptsLine(h.host, 't1')).toBeNull()
  resetScripts()
  await prop(h)
  await aud(h, line())
  const l = await scriptsLine(h.host, 't1')
  expect(l).toBe('[lean-agent] adopted scripts for this project: count-lines; run one with lean_run, do not do its work by hand')
  expect(await scriptsLine(h.host, 't1')).toBeNull() // once
  expect(l!.length).toBeLessThan(160)
  resetScripts()
  for (let i = 0; i < 8; i++) {
    h.files.set(`/h/.lean-agent/proj/scripts/s${i}/x.py`, 'print(3)\n')
    h.files.set(`/h/.lean-agent/proj/scripts/s${i}/meta.json`, JSON.stringify({ name: `s${i}`, status: 'adopted', file: 'x.py', sha256: hashText('print(3)\n') }))
  }
  expect(await scriptsLine(h.host, 't1')).toContain('(+3; lean_script list)')
})

test('the thread line is the same size with six adopted scripts of long names (the first-request ceiling holds), skips needs-update ones, and is "told" only once a line was given', async () => {
  const h = setup()
  expect(await scriptsLine(h.host, 't1')).toBeNull()
  for (let i = 0; i < 9; i++) {
    h.files.set(`/h/.lean-agent/proj/scripts/monthly-customer-export-totals-${i}/meta.json`, JSON.stringify({ name: `monthly-customer-export-totals-${i}`, status: 'adopted', file: 'x.py', sha256: 'abc', ...(i === 0 ? { state: 'needs-update' } : {}) }))
    h.files.set(`/h/.lean-agent/proj/scripts/monthly-customer-export-totals-${i}/x.py`, 'print(1)\n') // (the text does not hash to "abc": hand-edited, skipped)
  }
  expect(await scriptsLine(h.host, 't1')).toBeNull() // none is clean: no line
  resetScripts() // (nothing to say is remembered per session: a new one asks again)
  const code = 'print(2)\n'
  for (let i = 1; i < 9; i++) {
    const d = `/h/.lean-agent/proj/scripts/monthly-customer-export-totals-${i}`
    h.files.set(`${d}/x.py`, code)
    h.files.set(`${d}/meta.json`, JSON.stringify({ name: `monthly-customer-export-totals-${i}`, status: 'adopted', file: 'x.py', sha256: hashText(code) }))
  }
  const l = (await scriptsLine(h.host, 't1'))!
  expect(l).not.toContain('totals-0') // needs-update: not offered
  expect((l.match(/monthly-customer-export-totals-\d/g) ?? []).length).toBe(6)
  expect(l.length / 4).toBeLessThan(100) // tokens (chars / 4): the line a thread's first prompt gets stays small
})

// ---- d: an update whose only reasons were already accepted ---------------------------------------------------------------------------------
async function acceptedNetwork(h: any) {
  await prop(h)
  expect(await aud(h, line({ network: true }))).toContain('waits') // the user is asked ...
  const ok = await scriptTool(h.host, D, { action: 'decide', name: 'count-lines', verdict: 'adopt', reason: 'network is fine', confirm: true })
  expect(ok.ok).toBe(true) // ... and accepts the network use when adopting
  expect(meta(h).decision.overrode).toContain('uses the network')
}

test('adapt with no change asked and only a blocker the user accepted when adopting: a refresh that WAITS for the desk (never adopted by itself), the text shows the scope, decide adopt still needs confirm: true', async () => {
  const h = setup()
  await acceptedNetwork(h)
  expect((await scriptTool(h.host, T, { action: 'update', name: 'count-lines', edits: EDIT })).ok).toBe(true)
  const out = await aud(h, line({ verdict: 'adapt', network: true, reads: ['/srv/in.csv'], writes: ['stdout'] }))
  expect(out).not.toContain('is now v2')
  expect(out).toContain('refresh of v1')
  expect(out).toContain('waits for the desk')
  expect(out).toContain('network yes, deletes no, reads /srv/in.csv, writes stdout; accepted for v1: uses the network') // what the user approves, next to what was accepted
  expect(meta(h).current).toBe('v1')
  expect(meta(h).pending.audit.waits).toBe(true)
  const ask = await scriptTool(h.host, D, { action: 'decide', name: 'count-lines', verdict: 'adopt', reason: 'same as before' })
  expect(ask.ok).toBe(false) // a refresh still needs the explicit confirm, and the prompt shows the scope
  expect(ask.text).toContain('overrides the audit')
  expect(ask.text).toContain('network yes, deletes no, reads /srv/in.csv, writes stdout')
  expect(ask.text).toContain('confirm: true')
  expect(meta(h).current).toBe('v1')
  const dec = await scriptTool(h.host, D, { action: 'decide', name: 'count-lines', verdict: 'adopt', reason: 'same as before', confirm: true })
  expect(dec.ok).toBe(true)
  expect(meta(h).current).toBe('v2')
  expect(meta(h).decision.overrode).toContain('uses the network') // carried on: the next update can be a refresh too
})

test('adapt with a NEW reason (a delete the user never accepted) keeps the old flow: needs the concrete changes', async () => {
  const h = setup()
  await acceptedNetwork(h)
  await scriptTool(h.host, T, { action: 'update', name: 'count-lines', edits: EDIT })
  const out = await aud(h, line({ verdict: 'adapt', network: true, deletes: true }))
  expect(out).toContain('needs the concrete changes')
  expect(meta(h).current).toBe('v1')
})

test('a first adopt of a candidate with only "network" and no change is not a refresh (nothing was accepted yet); an update that moved the run line is not either', async () => {
  const h = setup()
  await prop(h)
  expect(await aud(h, line({ verdict: 'adapt', network: true }))).toContain('needs the concrete changes')
  const h2 = setup()
  await acceptedNetwork(h2)
  await scriptTool(h2.host, T, { action: 'update', name: 'count-lines', edits: EDIT, run: 'python3 -u {script} <file>' })
  const out = await aud(h2, line({ verdict: 'adapt', network: true }))
  expect(out).not.toContain('is now v2')
  expect(meta(h2).current).toBe('v1')
})

test('a verdict relayed by record-audit is a refresh that waits for the desk, and decide needs confirm: true', async () => {
  const h = setup()
  await acceptedNetwork(h)
  await scriptTool(h.host, T, { action: 'update', name: 'count-lines', edits: EDIT })
  const b = await scriptTool(h.host, T, { action: 'audit', name: 'count-lines' })
  expect(b.ok).toBe(true)
  expect(await markAuditStarted(h.host, 't1', briefBlock(b.text))).toBe(true)
  const sha = meta(h).pending.sha256
  const rec = await scriptTool(h.host, T, { action: 'record-audit', name: 'count-lines', sha, verdict: 'adapt', network: true, deletes: false, secrets: false, generalises: true })
  expect(rec.text).toContain('refresh of v1')
  expect(rec.text).toContain('the adopt needs confirm: true')
  expect(meta(h).pending.audit.waits).toBe(true) // the pane's waiting list needs it
  expect(meta(h).current).toBe('v1')
  expect((await scriptTool(h.host, D, { action: 'decide', name: 'count-lines', verdict: 'adopt', reason: 'same as before' })).ok).toBe(false)
  const dec = await scriptTool(h.host, D, { action: 'decide', name: 'count-lines', verdict: 'adopt', reason: 'same as before', confirm: true })
  expect(dec.ok).toBe(true)
  expect(meta(h).current).toBe('v2')
})

test('worker Bash run of an adopted script still counts once (the Bash path is unchanged)', async () => {
  const h = setup()
  await prop(h)
  await aud(h, line())
  noteBash(`python3 ${DIR}/run /tmp/x`, '/h/.lean-agent', 't1')
  await noteUse(h.host, `python3 ${DIR}/run /tmp/x`, 't1', false)
  expect(await useCounts(h.host)).toEqual({ 'count-lines': 1 })
})

test('a stale scripts-dropped record is reset when nothing is left (no scripts, no rule files) and names no longer in the store are ignored', async () => {
  const h = setup()
  h.files.set(`${PDIR}/scripts-dropped.json`, JSON.stringify(['gone-script']))
  expect(await readDropped(h.host, 'proj')).toEqual([]) // not in the store
  await prop(h)
  await aud(h, line())
  h.files.set(`${PDIR}/scripts-dropped.json`, JSON.stringify(['count-lines']))
  expect(await readDropped(h.host, 'proj')).toEqual(['count-lines'])
  await scriptTool(h.host, D, { action: 'retire', name: 'count-lines', reason: 'x' })
  for (const k of [...h.files.keys()]) if (k.startsWith(`${PDIR}/rules/`)) h.files.delete(k) // no rule files, no scripts
  h.files.set(`${PDIR}/scripts-dropped.json`, JSON.stringify(['count-lines']))
  await rebuildScriptRules(h.host, 'proj')
  expect(h.files.get(`${PDIR}/scripts-dropped.json`)).toBe('[]')
  expect((await checkRules(h.host, 'proj')).lines.join('\n')).not.toContain('dropped by the size cap')
})

test('a long line keeps a short "(script)" tail and the purpose is cut first', async () => {
  const h = setup()
  await prop(h, { purpose: LONG, run: `python3 {script} /srv/data/${'a'.repeat(105)}/<file>` })
  expect(await aud(h, line())).toContain('adopted')
  const l = h.files.get(`${PDIR}/rules/_project.md`)!.split('\n').find(x => x.includes('count-lines/run'))!
  expect(l.length).toBeLessThanOrEqual(MAX_LINE_WIDTH)
  expect(l).toContain('…')
  expect(l.endsWith(' (script)')).toBe(true)
})

test('_project at 7 of 10 lines and about 220 of 600 characters, two scripts: one fits under the soft cap, the reserve holds the other (both kept, none dropped)', async () => {
  const h = setup()
  const base = ['# project', ...Array.from({ length: 6 }, (_, i) => `- learned line ${i + 1} ${'x'.repeat(17)}`)].join('\n') + '\n'
  h.files.set(`${PDIR}/rules/_project.md`, base)
  expect(ruleMetrics(base).chars).toBeLessThan(260)
  await prop(h)
  expect(await aud(h, line())).toContain('adopted')
  const code = 'print(4)\n'
  h.files.set(`${PDIR}/scripts/sum-lines/run`, code)
  h.files.set(`${PDIR}/scripts/sum-lines/meta.json`, JSON.stringify({ name: 'sum-lines', status: 'adopted', purpose: 'Sum the lines of a file', run: 'python3 {script} <file>', inputs: ['a file'], outputs: ['stdout'], file: 'run', sha256: hashText(code), project: 'proj' }))
  await rebuildScriptRules(h.host, 'proj')
  const p = h.files.get(`${PDIR}/rules/_project.md`)!
  expect(p).toContain('count-lines/run')
  expect(p).toContain('sum-lines/run')
  expect(p).not.toContain('more scripts')
  expect(ruleMetrics(p).chars).toBeGreaterThan(600) // the second one is in the reserve
  expect(ruleProblems('_project.md', p, 3)).toEqual([])
  expect(h.files.has(`${PDIR}/scripts-dropped.json`)).toBe(false)
})

test('scriptsLine remembers "nothing to say" per thread and session: no re-listing; a script adopted later is not announced to that thread', async () => {
  const h = setup()
  expect(await scriptsLine(h.host, 't1')).toBeNull()
  await prop(h)
  await aud(h, line())
  expect(await scriptsLine(h.host, 't1')).toBeNull() // (a comment in scripts.ts says so: lean_script list shows it)
  resetScripts()
  expect(await scriptsLine(h.host, 't1')).toContain('count-lines') // a new session asks again
})

test('scriptsLine caches "nothing to say" only after a complete look: an unreadable meta leaves it uncached, the next prompt retries', async () => {
  const h = setup()
  h.files.set(`${PDIR}/scripts/broken/meta.json`, '{not json')
  expect(await scriptsLine(h.host, 't1')).toBeNull()
  h.files.delete(`${PDIR}/scripts/broken/meta.json`)
  await prop(h)
  await aud(h, line())
  expect(await scriptsLine(h.host, 't1')).toContain('count-lines') // looked again
})

// ---- through the registered tool.call hook of lean_run -----------------------------------------------------------------------------
test('through the engine: lean_run of an adopted script counts in uses.jsonl and a failing run adds the failure line to the result', { timeoutMs: 20_000 }, async ($, on) => {
  const h = fakeHost(on)
  resetScripts()
  resetLocks()
  on('clock.after', () => new Promise(() => {}))
  on('clock.every', (() => ({ value: { cancel() {} } })) as any)
  h.files.set('/p/templates/thread.md', '# {{id}}')
  h.files.set('/p/templates/front-desk.md', 'desk {{lean}}')
  h.files.set('/h/.lean-agent/threads/t1/thread.json', JSON.stringify({ id: 't1', title: 'x', project: 'proj', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  h.files.set(SRC, CODE)
  h.git.handler = a => (a[0] === 'rev-parse' ? { exitCode: 0, stdout: '/repo/.git\n' } : { exitCode: 1, stdout: '' })
  h.claude.handler = () => ({ exitCode: 0, stdout: '[]' })
  let exit = 0
  h.exec.handler = argv => (argv[0] === 'bash' ? { exitCode: exit, stdout: '' } : { exitCode: 127, stdout: '', stderr: 'unknown' })
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__lean-agent__${e.name}` } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/h/.lean-agent/threads/t1', surface: 'desktop', isInteractive: true } as any)
  await prop(h)
  expect(await aud(h, line())).toContain('adopted')
  const ok: any = await $.tool.call({ tool: 'mcp__lean-agent__lean_run', command: `python3 ${DIR}/run /tmp/x.log` } as any)
  expect(String(ok.result)).toContain('exit 0')
  expect(await useCounts(h.host)).toEqual({ 'count-lines': 1 })
  exit = 3
  const bad: any = await $.tool.call({ tool: 'mcp__lean-agent__lean_run', command: `python3 ${DIR}/run /tmp/x.log` } as any)
  expect(bad.isError).toBe(true)
  expect(String(bad.result)).toContain('count-lines failed (1 failure')
  const rows = await readJsonl<any>(h.host, '/h/.lean-agent/scripts/uses.jsonl')
  expect(rows.map(r => !!r.failed)).toEqual([false, true])
  const other: any = await $.tool.call({ tool: 'mcp__lean-agent__lean_run', command: 'echo hi' } as any)
  expect(String(other.result)).not.toContain('count-lines')
  expect((await readJsonl<any>(h.host, '/h/.lean-agent/scripts/uses.jsonl')).length).toBe(2)
})
