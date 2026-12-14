// 1.0.52 "always ask through the desk": the user's memory rule is honoured by the desk's OWN texts. Every desk-facing text that handles a thread blocked by a permission check
// (the hint for an `approval` report, the ask text of a typed action, the card of a waiting prompt, the failed-twice fallback) must not tell the user to run a command in a
// Terminal or to open a thread session to approve. The one explicit alternative (the last option "I run it myself", the optional command after a failed request) is allowlisted.
import { expect, test } from 'claude-code/testing'
import { readFileSync } from 'node:fs'
import { fakeHost } from './fake'
import { fallbackText } from './actionfallback'
import { approvalGuidance, approvalOffer } from './gitlocal'
import { permissionText } from './permwait'
import { approvalHint } from './delivery'
import { checkAction, questionOf, resetActions, addActionRequest } from './deskactions'
import { deliverToThread } from './deliver-to-thread'
import { resetLocks } from './threads'

const SENDS_AWAY = /press "?Open t|"Open t[N\d]|open t\d+\b|open the thread|open the session|in (the|its|that|this) (own )?(thread'?s? )?session[^.]{0,40}(approve|answer|allow|yes)|(approve|answer|allow)[^.]{0,40}in (the|its|that|this) (own )?(thread'?s? )?session|in a terminal|terminal tab|run (it|this|the command) yourself|in your own shell|in a terminal tab/i
// the explicit alternatives, taken out before the scan: the last option of the not-supported question, and the optional command after a failed request
const ALLOWED = [/I run it myself/g, /Only if you would rather do it by hand \(optional, never required\): run this in YOUR OWN shell/g]
const scrub = (t: string) => ALLOWED.reduce((s, re) => s.replace(re, ''), t)
const clean = (what: string, text: string) => expect(scrub(text), what).not.toMatch(SENDS_AWAY)

const GOOD = { dir: '/h/.lean-agent/worktrees/app/t5-x', branch: 'fix/probe', at: '0123456789abcdef0123456789abcdef01234567' }

test('the hint for a blocked `approval` report never sends the user to a terminal or into the thread, for a covered and for any other command', () => {
  const cmds = [
    `git -C ${GOOD.dir} switch -c ${GOOD.branch} ${GOOD.at}`,
    `git checkout -b ${GOOD.branch} ${GOOD.at}`,
    'git push origin fix/probe',
    'git reset --hard HEAD~3',
    'rm -rf build',
    'npm run migrate',
    'work-item update --id 4821 --state Done',
  ]
  for (const c of cmds) {
    clean(`guidance for ${c}`, approvalGuidance('t5', c))
    clean(`hint for ${c}`, approvalHint({ ts: 1, from: 't5', kind: 'report', state: 'blocked', text: 'x', approval: c }))
  }
})

test('a covered command goes through git-branch-at; everything else is "not supported as a desk action: why" with the alternatives in ONE question, the user\'s own command last', () => {
  const o = approvalOffer(`git -C ${GOOD.dir} switch -c ${GOOD.branch} ${GOOD.at}`)
  expect(o).toEqual({ covered: true, params: { dir: GOOD.dir, branch: GOOD.branch, at: GOOD.at } })
  expect(approvalOffer(`git branch --no-track ${GOOD.branch} ${GOOD.at.slice(0, 9)}`).covered).toBe(true)
  for (const c of ['git push origin x', 'git switch -c a b', 'git switch -c x main', 'git switch -c a 0123456 --force', 'git branch -D x', 'git fetch origin pull/5/head', 'git reset --hard 0123456', 'curl -X POST x']) expect(approvalOffer(c).covered, c).toBe(false)
  const text = approvalGuidance('t5', 'git push origin fix/probe')
  expect(text).toMatch(/Not supported as a desk action: it reaches a remote/)
  expect(text.indexOf('Add this action to lean-agent')).toBeGreaterThan(-1)
  expect(text.indexOf('Add this action to lean-agent')).toBeLessThan(text.indexOf('Skip it'))
  expect(text.indexOf('Skip it')).toBeLessThan(text.indexOf('I run it myself'))
  expect(approvalGuidance('t5', `git switch -c ${GOOD.branch} ${GOOD.at}`)).toMatch(/git-branch-at/)
  expect(approvalGuidance('t5', `git switch -c ${GOOD.branch} ${GOOD.at}`)).toMatch(/A yes given at the desk is enough/)
})

test('the ask text of the typed action, the failed-twice fallback, the waiting-prompt card and the queued-message refusal send nobody away', async () => {
  const h = fakeHost(null)
  resetLocks()
  resetActions()
  h.files.set('/h/.lean-agent/threads/t5/thread.json', JSON.stringify({ id: 't5', title: 'x', project: 'app', state: 'open', sid: '', created: 1, lastWake: 0, delivered: 0 }))
  const c = checkAction({ kind: 'git-branch-at', params: GOOD })
  expect(c.ok).toBe(true)
  if (c.ok) clean('ask text', questionOf({ id: 'a1', thread: 't5', headline: c.plan.headline, text: c.plan.text, target: c.plan.url, hash: 'h'.repeat(64) }).question)
  clean('fallback', fallbackText('gh-issue-create', { repo: 'acme/x', title: 't', body: 'b' }, 2)!)
  clean('card: push', permissionText('t5', { ts: 1, tool: 'Bash', command: 'git push origin x' }))
  clean('card: branch', permissionText('t5', { ts: 1, tool: 'Bash', command: `git switch -c ${GOOD.branch} ${GOOD.at}` }))
  const d = await deliverToThread(h.host, '/h', { id: 't5' } as never, { alive: true, waitingFor: 'permission: Bash(git push)' } as never, { body: 'x', from: 0, upTo: 1, kind: 'user' } as never).catch(() => null)
  if (d?.text) clean('queued refusal', d.text)
  void addActionRequest
})

test('the guides the model reads do not tell the desk to send the user into the thread\'s session or a terminal', () => {
  const root = new URL('..', import.meta.url).pathname
  for (const f of ['templates/front-desk.md', 'templates/thread.md', 'skills/thread/SKILL.md']) {
    const t = readFileSync(`${root}${f}`, 'utf8')
    expect(t, f).not.toMatch(/press "Open t[N\d]" in the pane/)
    expect(t, f).not.toMatch(/the user answers in this session/)
    expect(t, f).not.toMatch(/needs the user's yes in the thread's own session/)
  }
  const thread = readFileSync(`${root}templates/thread.md`, 'utf8')
  expect(thread).toMatch(/`git-branch-at` \{dir/)
  expect(readFileSync(`${root}templates/front-desk.md`, 'utf8')).toMatch(/not supported as a desk action/)
})
