// A desk that lost its lean-agent tools: the failed call is recorded, the next desk says why once (toolslost.ts).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { isToolsLost, noteToolsLost, readToolsLost, toolsLostNotice } from './toolslost'

const FILE = '/h/.lean-agent/logs/tools-lost.json'
const SAYS = 'MCP server "lean-agent" was not called: it was removed from this session. Continue without it.'
const at = (h: any, iso: string) => { h.clock.t = Date.parse(iso) }

test('only the engine\'s "removed from this session" sentence for lean-agent counts', () => {
  expect(isToolsLost(SAYS)).toBe(true)
  expect(isToolsLost('Error: ' + SAYS)).toBe(true)
  expect(isToolsLost('MCP server "other" was not called: it was removed from this session.')).toBe(false)
  expect(isToolsLost('MCP server "lean-agent" is not connected')).toBe(false)
})

test('recorded with time, session and how it was seen; once per session (a second sighting only counts)', async () => {
  const h = fakeHost(null)
  at(h, '2026-11-18T13:32:05Z')
  expect(await noteToolsLost(h.host, { text: SAYS, session: 's-A', how: 'PostToolUseFailure' })).toBe(true)
  at(h, '2026-11-18T13:40:00Z')
  await noteToolsLost(h.host, { text: SAYS, session: 's-A', how: 'tool.call result' })
  const rec = JSON.parse(String(h.files.get(FILE)))
  expect(rec).toEqual({ ts: Date.parse('2026-11-18T13:32:05Z'), session: 's-A', how: 'PostToolUseFailure', count: 2, said: false })
  expect(await noteToolsLost(h.host, { text: 'some other failure', session: 's-A', how: 'x' })).toBe(false)
})

test('the next session\'s start notice names the time and what to do, once; the session that lost the tools is not told', async () => {
  const h = fakeHost(null)
  at(h, '2026-11-18T13:32:05Z')
  await noteToolsLost(h.host, { text: SAYS, session: 's-A', how: 'PostToolUseFailure' })
  expect(await toolsLostNotice(h.host, 's-A')).toBeNull() // the same session: it cannot read it anyway
  const t = await toolsLostNotice(h.host, 's-B')
  expect(t).toContain('the previous desk lost its lean-agent tools at 13:32')
  expect(t).toContain('type . to continue')
  expect(t).toContain('app warm-up / server reconcile that removes the plugin\'s server')
  expect(t).toContain('docs/desk-tools-missing.md')
  expect(await toolsLostNotice(h.host, 's-C')).toBeNull() // said once
  h.files.set(`${L}/heartbeat/s-A.json`, JSON.stringify({ ts: Date.parse('2026-11-18T13:35:00Z'), role: 'desk' })) // the lost desk kept beating a little after: not a second notice
  thread(h, 't5')
  checkpoint(h, 't5', Date.parse('2026-11-18T13:31:00Z'))
  expect(await toolsLostNotice(h.host, 's-C')).toBeNull()
  expect((await readToolsLost(h.host))?.said).toBe(true)
  await noteToolsLost(h.host, { text: SAYS, session: 's-B', how: 'PostToolUseFailure' }) // a new loss in a new session: due again
  expect(await toolsLostNotice(h.host, 's-D')).toContain('lost its lean-agent tools')
})

const L = '/h/.lean-agent'
const thread = (h: any, id: string, o: Record<string, unknown> = {}) => h.files.set(`${L}/threads/${id}/thread.json`, JSON.stringify({ id, title: 'x', project: 'acme', state: 'open', sid: `sid-${id}`, created: 1, lastWake: 0, delivered: 0, ...o }))
const checkpoint = (h: any, id: string, ts: number, sid = `sid-${id}`) => h.files.set(`${L}/threads/${id}/checkpoint.json`, JSON.stringify({ reason: 'checkpoint', ts, sid, tokens: 150_000, next: 'run the specs', source: 'call', notes: true }))

test('the notice also says what the lost desk left undone: a thread that checkpointed and was never restarted, a held reply', async () => {
  const h = fakeHost(null)
  at(h, '2026-11-30T13:32:05Z')
  const now = h.clock.t
  thread(h, 't5')
  checkpoint(h, 't5', now - 10 * 60_000) // 13:22: the desk's timer was to restart it ten seconds later
  thread(h, 't6')
  checkpoint(h, 't6', now - 60_000) // a minute ago: the timer may still do it
  thread(h, 't7', { state: 'closed' })
  checkpoint(h, 't7', now - 10 * 60_000) // closed: nothing waits
  thread(h, 't8')
  checkpoint(h, 't8', now - 10 * 60_000, 'another-session') // a newer session started since: nothing waits
  await h.store.set('action.holds', [{ id: 'a1-1', thread: 't5', kind: 'gh-pr-comment', headline: 'reply', text: 'ok', at: now - 120_000, until: now - 90_000 }])
  await noteToolsLost(h.host, { text: SAYS, session: 's-A', how: 'PostToolUseFailure' })
  const t = await toolsLostNotice(h.host, 's-B')
  expect(t).toContain('lost its lean-agent tools at 13:32')
  expect(t).toContain('Left undone: t5 is waiting for a restart nobody did')
  expect(t).toContain('say "restart t5"')
  expect(t).not.toMatch(/t6|t7|t8/)
  expect(t).toContain('1 held reply was never released')
})

test('the mod died with the app\'s teardown and recorded nothing: the previous desk\'s silent heartbeat plus a thread nobody restarted gives a hedged notice, once', async () => {
  const h = fakeHost(null)
  at(h, '2026-11-30T13:41:00Z')
  const now = h.clock.t
  h.files.set(`${L}/heartbeat/old-desk.json`, JSON.stringify({ ts: Date.parse('2026-11-30T13:31:56Z'), role: 'desk' }))
  h.files.set(`${L}/heartbeat/new-desk.json`, JSON.stringify({ ts: now - 2000, role: 'desk' })) // the starting session's own
  h.files.set(`${L}/heartbeat/t5.json`, JSON.stringify({ ts: 1, role: 'thread' }))
  expect(await toolsLostNotice(h.host, 'new-desk')).toBeNull() // nothing left undone: a closed app looks the same, so nothing is said
  thread(h, 't5')
  checkpoint(h, 't5', Date.parse('2026-11-30T13:31:24Z'))
  const t = await toolsLostNotice(h.host, 'new-desk')
  expect(t).toContain('the previous desk stopped at 13:31 UTC without ending')
  expect(t).toContain('may have removed')
  expect(t).toContain('t5 is waiting for a restart nobody did')
  expect(await toolsLostNotice(h.host, 'new-desk')).toBeNull() // once
})

test('no record, no notice; a damaged file is no notice either', async () => {
  const h = fakeHost(null)
  expect(await toolsLostNotice(h.host, 's-B')).toBeNull()
  h.files.set(FILE, 'garbage')
  expect(await toolsLostNotice(h.host, 's-B')).toBeNull()
})
