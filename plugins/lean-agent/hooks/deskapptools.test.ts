// The desktop app's OWN harness tools are not the desk's business (1.0.39): the desk guard let `mcp__ccd_turn__update_plan` through only after it had
// refused it ("the desk routes: start or ask a thread"), although the app's instructions require it every turn. guard.ts DESK_APP_TOOLS is the one list.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { DESK_APP_TOOLS, DESK_TOOLS, decide, deskAppTool, deskToolPossible } from './guard'
import { trimTools } from './squeeze'

const desk = { kind: 'desk' } as const
const thread = { kind: 'thread', id: 't1' } as const
const run = (h: any, role: any, e: any, cwd = '/h/lean-agent-desk') => decide(h.host, { role, cwd }, e)

for (const orchestrate of [false, true]) {
  test(`desk (orchestrate ${orchestrate}): the app's turn, window and read-only session tools pass; a code edit and a session write are still refused`, async () => {
    const h = fakeHost(null, { orchestrate })
    for (const tool of ['mcp__ccd_turn__update_plan', 'mcp__ccd_turn__anything_else', 'mcp__ccd_window__open_session_in', 'mcp__ccd_session__list_sessions', 'mcp__ccd_session__get_session', 'mcp__ccd_session_mgmt__list', 'mcp__ccd_session_mgmt__get_details', 'TodoWrite', 'EnterPlanMode', 'ExitPlanMode'])
      expect([tool, await run(h, desk, { tool, plan: 'x' })]).toEqual([tool, null])
    for (const tool of ['Edit', 'Write', 'NotebookEdit', 'mcp__ccd_session__delete_session', 'mcp__ccd_session_mgmt__archive_session', 'mcp__ccd_session_mgmt__rename', 'mcp__ccd_session__read_transcript','mcp__ccd_sessions__list', 'mcp__other__list', 'WebFetch'])
      expect([tool, typeof (await run(h, desk, { tool, file_path: '/r/app/x.ts' }))]).toEqual([tool, 'string'])
    expect(await run(h, desk, { tool: 'Edit', file_path: '/r/app/x.ts' })).toContain(orchestrate ? 'the desk routes' : 'route this to a thread')
    expect(await run(h, desk, { tool: 'Read', file_path: '/r/app/x.ts' })).toEqual(expect.any(String)) // reading code is still not the desk's
  })
}

test('a thread session is unaffected: its own rules decide, the desk list is not consulted', async () => {
  const h = fakeHost(null, { orchestrate: true })
  expect(await run(h, thread, { tool: 'mcp__ccd_turn__update_plan' }, '/h/.lean-agent/threads/t1')).toBeNull() // (a thread never refused an unknown tool; unchanged)
  expect(await run(h, thread, { tool: 'Edit', file_path: '/r/app/x.ts' }, '/h/.lean-agent/threads/t1')).toEqual(expect.any(String)) // the thread's own step rule, as before
})

test('the desk tool pool keeps the app tools and the plan tools, and drops the rest', () => {
  const pool = ['mcp__ccd_turn__update_plan', 'mcp__ccd_window__open_session_in', 'mcp__ccd_session__list_sessions', 'mcp__ccd_session_mgmt__archive_session', 'ExitPlanMode', 'Edit', 'mcp__x__y', 'mcp__lean-agent__lean_thread'].map(name => ({ name }))
  expect(trimTools(pool, 'desk', undefined).map(t => t.name)).toEqual(['mcp__ccd_turn__update_plan', 'mcp__ccd_window__open_session_in', 'mcp__ccd_session__list_sessions', 'ExitPlanMode', 'mcp__lean-agent__lean_thread'])
  expect(deskToolPossible('mcp__ccd_turn__update_plan')).toBe(true)
  expect(deskToolPossible('mcp__ccd_session_mgmt__archive_session')).toBe(false)
})

test('the allow-list is ONE named constant; every name in it is a prefix of an app server and none reads code or changes a file', () => {
  expect([...DESK_APP_TOOLS.all, ...DESK_APP_TOOLS.read].every(p => /^mcp__ccd_[a-z_]+__$/.test(p))).toBe(true)
  expect(deskAppTool('mcp__ccd_session__list_x')).toBe(true)
  expect(deskAppTool('mcp__ccd_session__listx')).toBe(false)
  expect(DESK_TOOLS).toContain('ExitPlanMode')
  expect(DESK_TOOLS).not.toContain('Edit')
})
