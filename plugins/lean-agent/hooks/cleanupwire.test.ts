import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { doJob, resetJobFake } from './jobfake'
import { readJob } from '../scripts/bgjob-core.mjs'
import { check } from './doctor'
import { resetLocks } from './threads'
import { resetViewCache } from './view'
import { DAY, L, NOW } from './cleanworld'

const PLUGIN = '/p'
const every: number[] = []

// a desk session through the engine (as the doctor specs do), with the clock timers recorded
async function desk($: any, on: any) {
  resetLocks()
  resetViewCache()
  resetJobFake()
  every.length = 0
  const h = fakeHost(on)
  h.clock.t = NOW
  on('clock.after', () => new Promise(() => {}))
  on('clock.every', (_: any, e: any) => { every.push(Number(e.ms ?? e.intervalMs ?? e.interval)); return { value: { cancel() {} } } })
  h.files.set(`${PLUGIN}/templates/front-desk.md`, 'desk {{lean}}')
  h.files.set(`${PLUGIN}/templates/thread.md`, '# {{id}}')
  h.files.set(`${PLUGIN}/.claude-plugin/plugin.json`, JSON.stringify({ version: '1.0.4' }))
  h.claude.handler = (a: string[]) => ({ exitCode: 0, stdout: a[0] === '--version' ? '2.1.327' : a[0] === 'agents' ? '[]' : '' })
  on('tool.register', (_: any, e: any) => ({ value: { tool: `mcp__lean-agent__${e.name}` } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('command.run', () => ({}))
  on('prompt.submit', (_: any, e: any) => e)
  const kv = new Map<string, unknown>() // the mod's own key-value store (the recorded typed words live there)
  on('store.get', (_: any, e: any) => ({ value: kv.get(e.key) }))
  on('store.set', (_: any, e: any) => { kv.set(e.key, e.value); return { value: undefined } })
  await $.session.start({ cwd: '/h/lean-agent-desk', surface: 'desktop', isInteractive: true } as any)
  return h
}

test('the desk session registers the cleanup check as a 10 minute timer', { timeoutMs: 20_000 }, async ($, on) => {
  await desk($, on)
  expect(every).toContain(600_000)
})

test('lean_doctor cleanup is a read-only dry run; cleanup-run refuses without the user\'s typed "cleanup now" and removes nothing', { timeoutMs: 20_000 }, async ($, on) => {
  const h = await desk($, on)
  h.files.set(`${L}/work/r1/x`, 'x')
  h.mtimes.set(`${L}/work/r1`, NOW - 40 * DAY)
  h.mtimes.set(`${L}/work/r1/x`, NOW - 40 * DAY)
  const start: any = await $.tool.call({ tool: 'mcp__lean-agent__lean_doctor', action: 'cleanup' } as any)
  expect([start.isError, String(start.result).slice(0, 100)]).toEqual([undefined, expect.stringContaining('started j1: cleanup')]) // 1.0.41: the dry run walks the folders: a background job
  await doJob(h, 'cleanup', { mode: 'dry' }) // (what the script does)
  const dry: any = { isError: undefined, result: (await readJob(h.host, '/h', 'j1'))!.result!.text }
  expect([dry.isError, String(dry.result).slice(0, 300)]).toEqual([undefined, expect.stringContaining('cleanup, a DRY RUN')])
  expect(dry.result).toContain('cleanup, a DRY RUN: nothing was removed')
  expect(dry.result).toContain('GO   ~/.lean-agent/work/r1')
  expect(h.files.has(`${L}/work/r1/x`)).toBe(true)
  const no: any = await $.tool.call({ tool: 'mcp__lean-agent__lean_doctor', action: 'cleanup-run' } as any)
  expect(no.isError).toBe(true)
  expect(no.result).toContain('no message typed by you')
  expect(no.result).toContain('Nothing was removed')
  expect(h.files.has(`${L}/work/r1/x`)).toBe(true)
  await $.prompt.submit({ text: 'cleanup now', origin: { kind: 'composer' } } as any) // the desk records the user's typed words
  h.files.delete('/h/.lean-agent/jobs/j1.json')
  h.files.delete('/h/.lean-agent/jobs/current.json') // (the dry-run job is over: one job at a time)
  const go: any = await $.tool.call({ tool: 'mcp__lean-agent__lean_doctor', action: 'cleanup-run' } as any)
  expect([go.isError, String(go.result).slice(0, 100)]).toEqual([undefined, expect.stringContaining('started j')])
  await doJob(h, 'cleanup', { mode: 'run' }, { id: 'j9' })
  const yes: any = { isError: undefined, result: (await readJob(h.host, '/h', 'j9'))!.result!.text }
  expect([yes.isError, String(yes.result).slice(0, 400)]).toEqual([undefined, expect.stringMatching(/^cleaned /)])
  expect(h.files.has(`${L}/work/r1/x`)).toBe(false)
  expect(JSON.parse(h.files.get(`${L}/cleanup.json`)!)).toMatchObject({ last: { mode: 'now' } })
})

test('the doctor check carries ONE grey line about the cleanup: none yet, the first list, then the last pass', { timeoutMs: 20_000 }, async ($, on) => {
  const h = await desk($, on)
  const rows = async () => (await check(h.host, PLUGIN)).filter(r => /^note .*cleanup/.test(r))
  expect(await rows()).toEqual(['note automatic cleanup: no pass yet (the first one only lists what would go, after the desk has been idle a while)'])
  h.files.set(`${L}/cleanup.json`, JSON.stringify({ v: 1, firstAt: NOW, lastRun: NOW, last: { at: NOW, mode: 'list', summary: 'cleanup would free 70.0 GB: 28 worktrees (safe to prune, 7+ days idle)', freedKb: 0 } }))
  expect(await rows()).toEqual([`note cleanup 1971-02-05 00:00 UTC: cleanup would free 70.0 GB: 28 worktrees (safe to prune, 7+ days idle): deleting starts with the next pass; type 'cleanup now' to run it`])
  h.files.set(`${L}/cleanup.json`, JSON.stringify({ v: 1, firstAt: NOW, lastRun: NOW + DAY, last: { at: NOW + DAY, mode: 'auto', summary: 'cleaned 12.0 GB: 9 worktrees (safe to prune, 7+ days idle)', freedKb: 12_582_912 } }))
  expect(await rows()).toEqual(['note last cleanup pass 1971-02-06 00:00 UTC: cleaned 12.0 GB: 9 worktrees (safe to prune, 7+ days idle)'])
  h.files.set(`${L}/config.json`, JSON.stringify({ 'cleanup.auto': 'false' }))
  expect(await rows()).toEqual(['note automatic cleanup is off (cleanup.auto false); last pass 1971-02-06 00:00 UTC'])
})
