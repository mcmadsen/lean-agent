// 1.0.56: the pane SHOWS scheduled scripts and threads (Health, "Scheduled": name, time, state, next run, last result) and holds no approval and no button for them:
// every approval is asked at the desk. lean_doctor shows the same rows (a paused or failed one is a FIX row).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { bodyOf, openHealth, textOf, walk } from './panetools'
import { loadView, resetViewCache } from './view'
import { resetLocks } from './threads'
import { seedDoctor } from './doctorseed'
import { macOf } from './reviews'
import { scheduleDoctorRows } from './schedule'

const ROOT = decodeURIComponent(new URL('..', (import.meta as any).url).pathname).replace(/\/$/, '')
const PANE = { plugin: 'lean-agent', component: 'Pane', requestId: 'lean-agent', surface: 'terminal', props: { title: 'lean-agent', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 } } }
const item = (name: string, o: object) => ({ kind: 'script', name, when: { kind: 'daily', h: 7, m: 30 }, project: 'p', args: '', brief: '', needs: [], model: '', effort: '', status: 'active', why: '', hash: 'a', want: 'a', since: 1, lastSlot: 1, fails: 0, created: 1, ...o })

test('Health lists the scheduled items read-only (state, next run, last result) and the doctor makes a paused or failed one a FIX row', { timeoutMs: 20_000 }, async ($, on) => {
  resetLocks()
  resetViewCache()
  const h = fakeHost(on)
  h.files.set(`${ROOT}/templates/front-desk.md`, 'desk {{lean}}')
  h.files.set(`${ROOT}/templates/thread.md`, '# {{id}}')
  h.files.set(`${ROOT}/opener/open-desk.sh`, '#!/bin/sh\n')
  h.claude.handler = (a: string[]) => (a[0] === 'agents' ? { exitCode: 0, stdout: '[]' } : { exitCode: 0, stdout: '' })
  on('store.get', (_: any, e: any) => ({ value: h.store.get(e.key) }))
  on('store.set', (_: any, e: any) => { h.store.set(e.key, e.value); return { value: undefined } })
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  const s = JSON.stringify({ v: 1, items: [item('fe-audit-daily', { last: { slot: 1, at: 2, ok: true, exit: 0, text: 'ok in 4 s', report: null } }), item('dd-check', { status: 'paused', why: '3 failures in a row', fails: 3, last: { slot: 1, at: 2, ok: false, exit: 2, text: 'exit 2', report: null } }), item('new-one', { status: 'asking', why: 'new schedule' })] })
  await h.host.store.set('schedule.state', { s, mac: await macOf(h.host, `schedule.state\n${s}`, true) })
  await $.session.start({ cwd: '/h/lean-agent-desk', surface: 'desktop', isInteractive: true } as any)
  await seedDoctor(h, ROOT)
  resetViewCache()
  expect((await loadView(h.host)).schedules.map(r => r.name)).toEqual(['dd-check', 'fe-audit-daily', 'new-one'])
  const ui = await $.ui.mount(PANE as any)
  await openHealth(ui)
  const body = await bodyOf(ui)
  const text = textOf(body)
  expect(text).toContain('Scheduled')
  expect(text).toContain('script fe-audit-daily · daily 07:30 · ok')
  expect(text).toContain('script dd-check · daily 07:30 · paused (3 failures in a row)')
  expect(text).toContain('the desk asks you')
  const labels: string[] = []
  walk(body, n => { if (n.type === 'Button') labels.push(String(n.props?.label ?? '')) })
  expect(labels.filter(l => /schedule|pause|resume|confirm|run now|remove/i.test(l))).toEqual([]) // no approval and no button of its own in the pane
  const rows = await scheduleDoctorRows(h.host)
  expect(rows.map(r => [r.text.split(' · ')[0], r.ok])).toEqual([['schedule script dd-check', false], ['schedule script fe-audit-daily', true], ['schedule script new-one', false]])
})
