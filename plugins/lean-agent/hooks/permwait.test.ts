// 1.0.43: what a thread's permission prompt asks for. The thread's own mod records the tool and the first 200 characters of the command (classic.PermissionRequest, listen only);
// the desk's card for a thread that waits on a prompt names it ("t1 waits for your permission: rg -n ... (answered at the desk: ask it what it can do)") and, for a read-only class of the
// allow table, the one typed step that stops the same ask. One desk notice per wait, nothing scanned for a thread that does not wait.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { PERM_COMMAND_CHARS, PERM_WAIT_MAX_MS, classesOf, clearPermission, commandOf, notePermission, permFile, permissionText, readPermission, resetPermWait } from './permwait'
import { notifyTick } from './notify'
import { resetViewCache } from './view'
import { agentsSnapshot } from './agentsnap' // (the sweep / tick refresh of the sessions snapshot: the render only reads it, 1.0.48)

const H = '/h'
const L = `${H}/.lean-agent`
const SID = '11111111-2222-3333-4444-555555555555'
const SHOT = "rg -n -A14 -M 300 '^#+ .*(Still open|Before the PR|PR )|\\b6\\.1\\b' /h/.lean-agent/threads/t1/scratch/plan.md"

test('commandOf: Bash\'s command on one line, cut to 200 characters; a file tool\'s path; an MCP tool by name; nothing without a tool', () => {
  expect(commandOf({ tool_name: 'Bash', tool_input: { command: SHOT } })).toEqual({ tool: 'Bash', command: SHOT })
  const long = commandOf({ tool_name: 'Bash', tool_input: { command: `echo ${'x'.repeat(500)}\nsecond line` } })
  expect(long.command).toHaveLength(PERM_COMMAND_CHARS)
  expect(long.command).not.toContain('\n')
  expect(commandOf({ tool_name: 'Edit', tool_input: { file_path: '/h/a.txt', old_string: 'secret text' } })).toEqual({ tool: 'Edit', command: '/h/a.txt' }) // (never the file's text)
  expect(commandOf({ tool_name: 'mcp__acme__list', tool_input: { query: 'x' } })).toEqual({ tool: 'mcp__acme__list', command: '' })
  expect(commandOf({ tool_input: { command: 'ls' } }).tool).toBe('')
  expect(commandOf(null)).toEqual({ tool: '', command: '' })
})

test('the thread\'s mod records the ask, a completed tool call ends it, a record older than a day is ignored, a bad thread id writes nothing', async () => {
  resetPermWait()
  const h = fakeHost(null)
  h.files.set('/h/.lean-agent/threads/t1/thread.json', '{}')
  await notePermission(h.host, 't1', { tool_name: 'Bash', tool_input: { command: SHOT } })
  const w = await readPermission(h.host, H, 't1')
  expect(w?.tool).toBe('Bash')
  expect(w?.command).toBe(SHOT)
  expect(permissionText('t1', w!)).toContain('t1 waits for your permission: rg -n -A14 -M 300')
  await notePermission(h.host, 't1', { tool_name: 'Bash', tool_input: { command: 'ls' } }, 'a worker of t1')
  expect(permissionText('t1', (await readPermission(h.host, H, 't1'))!)).toContain('(a worker of t1)')
  await clearPermission(h.host, 't1')
  expect(await readPermission(h.host, H, 't1')).toBeNull()
  // nothing recorded in this process: a completed call reads no file at all
  resetPermWait()
  h.files.set(permFile(H, 't1'), JSON.stringify({ ts: 1, tool: 'Bash', command: 'x' }))
  await clearPermission(h.host, 't1')
  expect(h.files.get(permFile(H, 't1'))).toContain('"ts":1') // (not touched: an old record is the card's to ignore by its age)
  const now = await h.host.clock.now()
  h.files.set(permFile(H, 't1'), JSON.stringify({ ts: now - PERM_WAIT_MAX_MS - 1000, tool: 'Bash', command: 'x' }))
  expect(await readPermission(h.host, H, 't1')).toBeNull()
  await notePermission(h.host, 'x1', { tool_name: 'Bash', tool_input: { command: 'ls' } })
  expect(h.files.has(permFile(H, 'x1'))).toBe(false)
  await notePermission(h.host, 't1', {})
  expect(JSON.parse(h.files.get(permFile(H, 't1'))!).ts).toBeLessThan(now) // (no tool: nothing new written)
})

test('classesOf: the classes of the allow table that cover EVERY part of a command; one part outside the table says none', () => {
  expect(classesOf(SHOT)).toEqual(['search'])
  expect(classesOf(`${SHOT} | sort | uniq -c`)).toEqual(['search', 'filter'])
  expect(classesOf('git -C /h/.lean-agent/worktrees/acme-1 log --oneline')).toEqual(['git-read'])
  expect(classesOf('git status && git branch --list')).toEqual(['git-read', 'git-branch'])
  expect(classesOf('git -C /x config --get remote.origin.url')).toEqual(['git-more'])
  expect(classesOf('du -sk /x | cut -f1')).toEqual(['stat', 'filter'])
  expect(classesOf('git push origin main')).toEqual([])
  expect(classesOf('rg x f && rm -rf /x')).toEqual([])
  expect(classesOf('git branch -D x')).toEqual([])
  expect(classesOf('')).toEqual([])
})

test('the card text: names the command, how to answer, and the one typed step for a read-only class; no hint for a write, a file tool or an MCP tool', () => {
  const t = permissionText('t85', { ts: 1, tool: 'Bash', command: SHOT })
  expect(t).toBe(`t85 waits for your permission: ${SHOT} (answered at the desk: ask it what it can do; to stop it asking for this kind of read: lean_thread allow-rule t85 search (a read-only class, then it needs no yes))`)
  expect(permissionText('t85', { ts: 1, tool: 'Bash', command: 'git push origin main' })).toBe('t85 waits for your permission: git push origin main (answered at the desk: ask it what it can do)')
  expect(permissionText('t85', { ts: 1, tool: 'Edit', command: '/h/a.txt' })).toBe('t85 waits for your permission: Edit /h/a.txt (answered at the desk: ask it what it can do)')
  expect(permissionText('t85', { ts: 1, tool: 'mcp__acme__list', command: '' })).toBe('t85 waits for your permission: mcp__acme__list (answered at the desk: ask it what it can do)')
})

test('the desk: a thread that waits on a prompt shows the command on its card and notifies ONCE; without a record the old text stays; a thread that does not wait is never read', async () => {
  resetPermWait()
  resetViewCache()
  const h = fakeHost(null)
  const agents: unknown[] = []
  h.claude.handler = (a: string[]) => (a[0] === 'agents' ? { exitCode: 0, stdout: JSON.stringify(agents) } : { exitCode: 0, stdout: '' })
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', title: 'synthetic t1', project: 'proj', state: 'open', sid: SID, created: 1, lastWake: 0, delivered: 0 }))
  const toasts: string[] = []
  const tick = async () => { resetViewCache(); await agentsSnapshot(h.host); return notifyTick(h.host, t => toasts.push(t)) }
  const row = (waiting: boolean) => ({ sessionId: SID, name: 'x', cwd: '/x', status: 'busy', state: 'working', startedAt: 1, ...(waiting ? { waitingFor: 'permission prompt' } : {}) })
  await tick() // first pass
  agents.push(row(false))
  h.files.set(permFile(H, 't1'), JSON.stringify({ ts: await h.host.clock.now(), tool: 'Bash', command: SHOT })) // (a record is there, the thread does not wait: not shown)
  expect(await tick()).toEqual([])
  agents[0] = row(true)
  const seen = await tick()
  expect(seen).toHaveLength(1)
  expect(seen[0]!.startsWith('blocked: t1 waits for your permission: rg -n -A14 -M 300')).toBe(true) // (the notice is cut to one line; the card holds the whole text)
  expect(await tick()).toEqual([]) // the same wait: one notice
  expect(toasts).toHaveLength(1)
  // a wait with no record (the classifier, a tool the event did not name): the card says what it always said
  agents[0] = row(false)
  await tick()
  h.files.set(permFile(H, 't1'), '{}\n')
  agents[0] = row(true)
  expect(await tick()).toEqual(['blocked: t1 waits on a prompt in its own session'])
})
