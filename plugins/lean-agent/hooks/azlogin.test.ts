import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { azExpired, azHealth, azRows, azSuffix, azThread, azTick, azText, AZ_LINE, AZ_REPEAT, AZ_WAKE } from './azlogin'
import { azureToken } from './prhost'
import { check } from './doctor'

// 1.0.36 F: an expired Azure DevOps login is ONE fact for the desk: one alert, the waiting threads, a Health notice and a doctor row, one wake when it works again
const L = '/h/.lean-agent'
const EXPIRED = 'ERROR: AADSTS70043: The refresh token has expired or is invalid due to sign-in frequency checks by conditional access. Trace ID: 0000 Interactive authentication is needed. Please run: az login --scope https://management.core.windows.net//.default'

function world() {
  const h = fakeHost(null)
  const az = { mode: 'expired' as 'expired' | 'ok' | 'missing' | 'net' }
  h.exec.handler = argv => {
    if (argv[0] !== 'az') return { exitCode: 127, stdout: '', stderr: 'unknown' }
    if (az.mode === 'ok') return { exitCode: 0, stdout: 'tok-123\n' }
    if (az.mode === 'missing') return { exitCode: 127, stdout: '', stderr: 'az: command not found' }
    if (az.mode === 'net') return { exitCode: 1, stdout: '', stderr: 'ERROR: HTTPSConnectionPool: Max retries exceeded' }
    return { exitCode: 1, stdout: '', stderr: EXPIRED }
  }
  const th = (id: string, o: Record<string, unknown> = {}) => h.files.set(`${L}/threads/${id}/thread.json`, JSON.stringify({ id, title: 'x', project: 'app', state: 'open', sid: `s-${id}`, created: 1, lastWake: 0, delivered: 0, ...o }))
  const sent: { id: string; text: string }[] = []
  const deps = () => ({ send: async (id: string, text: string) => void sent.push({ id, text }), probe: () => azureToken(h.host) })
  return { h, az, th, sent, deps }
}

test('azExpired: the token errors that name the login, and not the ones that do not', () => {
  for (const t of [EXPIRED, 'ERROR: AADSTS50173: The provided grant has expired', 'AADSTS700082: The refresh token has expired due to inactivity', 'Interactive authentication is needed', "ERROR: Please run 'az login' to setup account.", 'az login required'])
    expect([t, azExpired(t)]).toEqual([t, true])
  for (const t of ['az: command not found', 'ERROR: HTTPSConnectionPool: Max retries exceeded', 'ERROR: AADSTS65001: consent', '', 'pushed 3 commits'])
    expect([t, azExpired(t)]).toEqual([t, false])
})

test('a token request that fails with an expired login starts ONE episode: the desk gets ONE alert with the waiting threads, a notice, a doctor row; a missing az or a network error is not it', async () => {
  const w = world()
  w.th('t3'); w.th('t7'); w.th('t8', { state: 'closed' })
  expect(await azHealth(w.h.host)).toBeNull()
  // az missing / a network error: nothing recorded
  w.az.mode = 'missing'
  await azureToken(w.h.host)
  w.az.mode = 'net'
  expect('error' in (await azureToken(w.h.host))).toBe(true)
  expect(await azHealth(w.h.host)).toBeNull()
  expect(await azTick(w.h.host, w.deps())).toEqual([])
  // the expired login
  w.az.mode = 'expired'
  const r = await azureToken(w.h.host)
  expect('error' in r && r.error).toContain('az could not give an access token for Azure DevOps')
  // two threads were shown the refusal: ONCE each, then the short line
  const first = await azThread(w.h.host, 't3', `lean_run refused: ${(r as any).error}`)
  expect(first).toContain('AADSTS70043')
  expect(await azThread(w.h.host, 't3', `lean_run refused: ${(r as any).error}`)).toBe(AZ_REPEAT)
  expect(await azThread(w.h.host, 't3', `lean_run refused: ${(r as any).error}`)).toBe(AZ_REPEAT)
  expect(await azThread(w.h.host, 't7', `lean_run refused: ${(r as any).error}`)).toContain('AADSTS70043')
  expect(await azThread(w.h.host, 't8', `lean_run refused: ${(r as any).error}`)).toContain('AADSTS70043')
  expect(await azThread(w.h.host, 't3', 'lean_run refused: no such file')).toBe('lean_run refused: no such file') // other refusals are never touched
  // the tick: the ONE alert names the open threads (the closed one is not listed)
  const a = await azTick(w.h.host, w.deps())
  expect(a).toEqual([{ id: 'az', text: `${AZ_LINE}. Waiting on it: t3, t7` }])
  expect(a[0]!.text).toBe(azText(['t3', 't7']))
  expect(w.h.files.get(`${L}/notices/az-login.txt`)).toContain('Azure DevOps login expired: run az login in a terminal (MFA)')
  // still expired a minute later (the desk probes az itself): no second alert, the notice stays
  w.h.clock.t += 61_000
  expect(await azTick(w.h.host, w.deps())).toEqual([])
  w.h.clock.t += 61_000
  expect(await azTick(w.h.host, w.deps())).toEqual([])
  expect(w.sent).toEqual([])
  // the doctor row and the check list
  const rows = await azRows(w.h.host)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatch(/^FIX {2}az login: Azure DevOps login expired: run az login in a terminal \(MFA\)\. Waiting on it: t3, t7\. Fix: run az login in a terminal \(MFA\)/)
  const all = await check(w.h.host, '/p').catch(() => [] as string[])
  expect(all.filter(l => /az login/.test(l)).length).toBeGreaterThanOrEqual(1)
  // the anchor check's "could not verify the anchor: not sent" says why
  expect(await azSuffix(w.h.host)).toContain('Azure DevOps login expired')
})

test('it clears itself when a token works: the notice goes, each OPEN thread that waited is woken ONCE ("az works again: continue"), a closed, parked or finished one never', async () => {
  const w = world()
  w.th('t3'); w.th('t4', { state: 'parked' }); w.th('t5', { state: 'closed' }); w.th('t6', { finished: true }); w.th('t7')
  await azureToken(w.h.host)
  for (const id of ['t3', 't4', 't5', 't6', 't7']) await azThread(w.h.host, id, EXPIRED)
  expect((await azTick(w.h.host, w.deps()))[0]!.text).toBe(`${AZ_LINE}. Waiting on it: t3, t7`)
  // the user ran az login: the desk's own probe (a minute later) finds a token
  w.az.mode = 'ok'
  w.h.clock.t += 61_000
  const done = await azTick(w.h.host, w.deps())
  expect(done).toEqual([{ id: 'az', text: 'Azure DevOps login works again: told t3, t7 to continue' }])
  expect(w.sent).toEqual([{ id: 't3', text: AZ_WAKE }, { id: 't7', text: AZ_WAKE }])
  expect(AZ_WAKE).toContain('az works again: continue')
  expect(w.h.files.has(`${L}/notices/az-login.txt`)).toBe(false)
  // nothing again, no row, no suffix; the closed thread is as it was
  w.h.clock.t += 61_000
  expect(await azTick(w.h.host, w.deps())).toEqual([])
  expect(w.sent).toHaveLength(2)
  expect(await azRows(w.h.host)).toEqual([])
  expect(await azSuffix(w.h.host)).toBe('')
  expect(JSON.parse(w.h.files.get(`${L}/threads/t5/thread.json`)!).state).toBe('closed')
  // a later success of any token request (a forge read) ends an episode too, without the probe; a new failure is a NEW episode with its own alert and its own "shown once"
  w.az.mode = 'expired'
  await azureToken(w.h.host)
  expect(await azThread(w.h.host, 't3', EXPIRED)).toContain('AADSTS70043')
  expect((await azTick(w.h.host, w.deps()))[0]!.text).toContain('Waiting on it: t3')
  w.az.mode = 'ok'
  await azureToken(w.h.host) // a thread's forge read worked
  const again = await azTick(w.h.host, w.deps())
  expect(again[0]!.text).toContain('told t3 to continue')
  expect(w.sent.filter(s => s.id === 't3')).toHaveLength(2)
})

test('an episode that ends before the alert is quiet; a failure nobody waits on still alerts once', async () => {
  const w = world()
  await azureToken(w.h.host) // expired
  w.az.mode = 'ok'
  await azureToken(w.h.host) // works again at once
  expect(await azTick(w.h.host, w.deps())).toEqual([])
  expect(w.sent).toEqual([])
  const x = world()
  await azureToken(x.h.host)
  const a = await azTick(x.h.host, x.deps())
  expect(a).toEqual([{ id: 'az', text: AZ_LINE }])
  x.az.mode = 'ok'
  x.h.clock.t += 61_000
  expect((await azTick(x.h.host, x.deps()))[0]!.text).toBe('Azure DevOps login works again: no thread was waiting')
})
