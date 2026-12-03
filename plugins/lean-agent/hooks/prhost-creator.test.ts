// lean_review prs: the PRs asked for are the signed-in user's own (creator filter BEFORE the limit), the result says which filter was applied,
// and learn's counts come from the PRs the model was actually given. Canned az / gh output only (no live call).
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { cutText } from './cap'
import { threadTool } from './delivery'
import { MAX_PAGES, fetchPrs, lastFetchCounts } from './prhost'

const OWNER = 'owner@example.org'
const OTHER = 'alex.doe@example.org'
const OWNER_ID = '11111111-aaaa-bbbb-cccc-000000000001'
type Pr = { pullRequestId: number; title: string; targetRefName: string; createdBy: { uniqueName: string; displayName: string; id: string } }
const mk = (id: number, mine: boolean): Pr => ({ pullRequestId: id, title: `change ${id}`, targetRefName: 'refs/heads/main', createdBy: mine ? { uniqueName: OWNER, displayName: 'Sam Roe', id: OWNER_ID } : { uniqueName: OTHER, displayName: 'Alex Doe', id: '22222222-aaaa-bbbb-cccc-000000000002' } })
// 30 completed PRs, newest first (30 ... 1); the owner made 6 of them (24, 18, 12, 9, 6, 3): none is among the newest 5 overall (30..26)
const OWNER_IDS = [24, 18, 12, 9, 6, 3]
const thirty = Array.from({ length: 30 }, (_, k) => mk(30 - k, OWNER_IDS.includes(30 - k)))

// one comment per PR, by a reviewer: the counts' "seen" is then the number of PRs the model was given
const threadsOf = (id: number) => [{ id: 1, status: 'active', properties: {}, comments: [{ id: 1, author: { uniqueName: 'rev@example.org' }, content: `Reuse helper number ${id} from src/lib/x.ts`, commentType: 'text' }] }]

function rig(opts: { all?: Pr[]; serverFilters?: boolean; loggedIn?: boolean; failSkip?: number } = {}) {
  const all = opts.all ?? thirty
  const h = fakeHost(null)
  h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ widgets: { path: '/r/widgets' } }))
  h.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: 'https://dev.azure.com/acme/Big%20Project/_git/widgets\n' } : { exitCode: 1, stdout: '' })
  const lists: string[][] = []
  h.exec.handler = argv => {
    if (argv[0] === 'az' && argv[2] === 'show') return opts.loggedIn === false ? { exitCode: 1, stdout: '', stderr: 'Please run az login' } : { exitCode: 0, stdout: `${OWNER}\n` }
    if (argv[0] === 'az' && argv[2] === 'get-access-token') return { exitCode: 0, stdout: 'tok-canned\n' }
    if (argv[0] === 'az' && argv[3] === 'list') {
      lists.push(argv)
      const at = (f: string) => argv[argv.indexOf(f) + 1]
      const creator = argv.includes('--creator') ? at('--creator') : ''
      let rows = all
      if (creator && opts.serverFilters !== false) rows = rows.filter(r => [r.createdBy.uniqueName, r.createdBy.id].includes(creator!))
      const skip = argv.includes('--skip') ? Number(at('--skip')) : 0
      if (opts.failSkip !== undefined && skip === opts.failSkip) return { exitCode: 1, stdout: '', stderr: 'ERROR: the request timed out' }
      return { exitCode: 0, stdout: JSON.stringify(rows.slice(skip, skip + Number(at('--top')))) }
    }
    if (argv[0] === 'az' && argv[3] === 'show') return { exitCode: 0, stdout: JSON.stringify(all.find(r => r.pullRequestId === Number(argv[argv.indexOf('--id') + 1]))) }
    if (argv[0] === 'curl') return { exitCode: 0, stdout: JSON.stringify(threadsOf(Number(/pullRequests\/(\d+)\//.exec(argv[argv.length - 1]!)![1]))) }
    return { exitCode: 127, stdout: '', stderr: 'unknown ' + argv[0] }
  }
  return { h, lists }
}
const nums = (r: { fetched?: { prs: { n: number }[] } }) => r.fetched!.prs.map(p => p.n)

test('CAUSE: the old call (no creator, top N) is the newest 5 overall, none of them the owner\'s; the fix asks az for the owner\'s PRs before the limit', async () => {
  // what 1.0.47 sent: az repos pr list --status completed --top 5 (no --creator): by the canned data, that is 30..26, all by someone else
  const { h: old } = rig()
  const asked = await old.host.process.run(['az', 'repos', 'pr', 'list', '--status', 'completed', '--top', '5', '--output', 'json'])
  const wrong = JSON.parse(asked.stdout).map((p: Pr) => `${p.pullRequestId}:${p.createdBy.uniqueName}`)
  expect(wrong).toEqual(['30', '29', '28', '27', '26'].map(n => `${n}:${OTHER}`))
  // the fix
  const { h, lists } = rig()
  const r = await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', last: 5 })
  expect(r.ok).toBe(true)
  expect(nums(r)).toEqual([24, 18, 12, 9, 6]) // the owner's 5 newest completed PRs, not the newest 5 overall
  expect(lists[0]).toContain('--creator')
  expect(lists[0]![lists[0]!.indexOf('--creator') + 1]).toBe(OWNER)
  expect(r.fetched!.filter).toBe(`creator: ${OWNER} (signed-in az user), id ${OWNER_ID}, status: completed, 5 of 5`)
  expect(r.text).toContain(`filter: creator: ${OWNER} (signed-in az user), id ${OWNER_ID}, status: completed, 5 of 5`)
  expect(r.text).not.toContain('tok-canned')
  expect(lists).toHaveLength(1) // the server filtered: one page was enough
})

test('az ignoring --creator (or matching nothing by name): every row is checked, more pages are read until N matches, and the others are said to be dropped', async () => {
  const { h, lists } = rig({ serverFilters: false })
  const r = await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', last: 5 })
  expect(nums(r)).toEqual([24, 18, 12, 9, 6])
  expect(lists.some(a => a.includes('--skip'))).toBe(true)
  expect(r.fetched!.notes.join(' ')).toMatch(/\d+ PR\(s\) by other creators came back from az and were dropped/)
})

test('fewer than N by the creator: it says "found 3 of 5 within K pages", and within the page cap', async () => {
  const few = thirty.map(p => ({ ...p, createdBy: [24, 12, 3].includes(p.pullRequestId) ? mk(1, true).createdBy : mk(1, false).createdBy }))
  const { h } = rig({ all: few })
  const r = await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', last: 5 })
  expect(nums(r)).toEqual([24, 12, 3])
  expect(r.fetched!.filter).toContain('3 of 5')
  expect(r.text).toContain('note: found 3 of 5 completed PR(s) for creator owner@example.org within 1 page') // (the server filtered, the first page held all 3)
  // the server does not filter and the owner has 1 PR in 120: the scan stops at MAX_PAGES
  const many = Array.from({ length: 120 }, (_, k) => mk(120 - k, k === 119))
  const big = rig({ all: many, serverFilters: false })
  const b = await fetchPrs(big.h.host, 'widgets', { repo: '/r/widgets', last: 5 })
  expect(nums(b)).toEqual([]) // the owner's only PR is on page 24: beyond the cap
  expect(big.lists).toHaveLength(MAX_PAGES)
  expect(b.text).toContain(`found 0 of 5 completed PR(s) for creator ${OWNER} within ${MAX_PAGES} pages`)
})

test('a failed az page after the first (page 3) is said, with its number; it is not a silent "found N of M"', async () => {
  const many = Array.from({ length: 120 }, (_, k) => mk(120 - k, k === 119))
  const { h } = rig({ all: many, serverFilters: false, failSkip: 10 }) // (--top 5: page 3 starts at --skip 10)
  const r = await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', last: 5 })
  expect(r.text).toContain('az repos pr list failed on page 3')
  expect(r.text).toContain('the scan stopped there')
  expect(r.text).toContain('found 0 of 5')
  expect(r.text).not.toContain(`within ${MAX_PAGES} pages`) // (the scan was cut by the failure, not by the page cap)
})

test('creator: another id or login is passed through, "any" is no filter and says so', async () => {
  const given = rig()
  const g = await fetchPrs(given.h.host, 'widgets', { repo: '/r/widgets', last: 3, creator: OTHER })
  expect(given.lists[0]![given.lists[0]!.indexOf('--creator') + 1]).toBe(OTHER)
  expect(g.fetched!.filter).toContain(`creator: ${OTHER} (given)`)
  expect(nums(g)).toEqual([30, 29, 28])
  const any = rig()
  const a = await fetchPrs(any.h.host, 'widgets', { repo: '/r/widgets', last: 3, creator: 'ANY' })
  expect(any.lists[0]).not.toContain('--creator')
  expect(a.fetched!.filter).toBe('creator: any (no creator filter), status: completed, 3 of 3')
  expect(nums(a)).toEqual([30, 29, 28])
  const bad = await fetchPrs(rig().h.host, 'widgets', { repo: '/r/widgets', creator: '--top' })
  expect(bad.ok).toBe(false)
})

test('the signed-in user cannot be resolved: one line, nothing fetched, never "any author" silently', async () => {
  const { h, lists } = rig({ loggedIn: false })
  const r = await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', last: 5 })
  expect(r.ok).toBe(false)
  expect(r.text.split('\n')).toHaveLength(1)
  expect(r.text).toContain('az cannot tell who the signed-in user is')
  expect(r.text).toContain('no PRs fetched')
  expect(lists).toHaveLength(0)
  const g = fakeHost(null)
  g.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: 'git@github.com:acme/widgets.git\n' } : { exitCode: 1, stdout: '' })
  g.exec.handler = argv => (argv[0] === 'gh' && argv[1] === 'api' ? { exitCode: 1, stdout: '', stderr: 'gh auth login' } : { exitCode: 0, stdout: '[]' })
  const gr = await fetchPrs(g.host, 'widgets', { repo: '/r/widgets' })
  expect(gr.ok).toBe(false)
  expect(gr.text).toContain('gh cannot tell who the signed-in user is')
  expect(gr.text.split('\n')).toHaveLength(1)
})

test('counts follow the PRs learned from: a wrong first fetch, then the right fetch; and PRs re-fetched one by one', async () => {
  const { h } = rig()
  h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ widgets: { path: '/r/widgets' } }))
  // the wrong first fetch (everyone's newest 5): 5 comments seen
  await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', last: 5, creator: 'any' })
  expect((await lastFetchCounts(h.host, 'widgets'))!.prs).toEqual([30, 29, 28, 27, 26])
  // the right fetch replaces it: the owner's 3 newest, 3 comments seen
  await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', last: 3 })
  const right = (await lastFetchCounts(h.host, 'widgets'))!
  expect(right.prs).toEqual([24, 18, 12])
  expect(right.counts.seen).toBe(3)
  expect(right.filter).toContain(`creator: ${OWNER}`)
  // a look at one PR of that set leaves the record alone
  await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', pr: 18 })
  expect((await lastFetchCounts(h.host, 'widgets'))!.prs).toEqual([24, 18, 12])
  // a wrong first fetch, then PR by PR (outside the set): the record is the PRs fetched by number, counts summed
  await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', last: 5, creator: 'any' })
  await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', pr: 9 })
  await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', pr: 6 })
  await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', pr: 9 }) // again: counted once
  const by = (await lastFetchCounts(h.host, 'widgets'))!
  expect(by.prs).toEqual([9, 6])
  expect(by.counts.seen).toBe(2)
})

test('GitHub: --author is the signed-in login and filters before --limit; rows by another author are dropped and the shortfall is said', async () => {
  const g = fakeHost(null)
  g.files.set('/h/.lean-agent/projects.json', JSON.stringify({ widgets: { path: '/r/widgets' } }))
  g.git.handler = a => (a.includes('get-url') ? { exitCode: 0, stdout: 'git@github.com:acme/widgets.git\n' } : { exitCode: 1, stdout: '' })
  const lists: string[][] = []
  g.exec.handler = argv => {
    const j = argv.join(' ')
    if (j === 'gh api user --jq .login') return { exitCode: 0, stdout: 'sam-roe\n' }
    if (j.startsWith('gh pr list')) {
      lists.push(argv)
      // a gh that ignored --author: two of its rows are the owner's
      return { exitCode: 0, stdout: JSON.stringify([{ number: 9, title: 't9', baseRefName: 'main', url: 'u9', author: { login: 'alex-doe' } }, { number: 8, title: 't8', baseRefName: 'main', url: 'u8', author: { login: 'Sam-Roe' } }, { number: 7, title: 't7', baseRefName: 'main', url: 'u7', author: { login: 'sam-roe' } }]) }
    }
    if (j.startsWith('gh pr view')) return { exitCode: 0, stdout: '{"reviews":[],"comments":[]}' }
    return { exitCode: 0, stdout: '[]' }
  }
  const r = await fetchPrs(g.host, 'widgets', { repo: '/r/widgets', last: 5 })
  expect(lists[0]!.slice(0, 8)).toEqual(['gh', 'pr', 'list', '--state', 'merged', '--author', 'sam-roe', '--limit'])
  expect(nums(r)).toEqual([8, 7])
  expect(r.fetched!.filter).toBe('creator: sam-roe (signed-in gh user), status: merged, 2 of 5')
  expect(r.text).toContain('note: found 2 of 5 merged PR(s) for creator sam-roe')
  const any = await fetchPrs(g.host, 'widgets', { repo: '/r/widgets', last: 5, creator: 'any' })
  expect(lists[1]).not.toContain('--author')
  expect(nums(any)).toEqual([9, 8, 7])
})

test('the digest stays within the thread result cap: the filter line is in the head the cap keeps', async () => {
  const { h } = rig({ all: Array.from({ length: 30 }, (_, k) => mk(30 - k, true)) })
  const r = await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', last: 30 })
  expect(r.text.length).toBeLessThanOrEqual(30_000 + 200)
  const capped = cutText(r.text, 8000, '/h/.lean-agent/output/x.txt', 'prs')
  expect(capped).toContain('filter: creator: owner@example.org (signed-in az user)')
  expect(r.text.indexOf('filter: ')).toBeLessThan(900)
})

test('lean_review prs reads the creator from the existing text field (default: the owner\'s own; "any" = everyone), through the real tool', async () => {
  const { h, lists } = rig()
  const own = await threadTool(h.host, 't1', 'lean_review', { action: 'prs', project: 'widgets', last: 2 })
  expect(own.text).toContain(`filter: creator: ${OWNER} (signed-in az user)`)
  expect(lists[0]).toContain('--creator')
  const any = await threadTool(h.host, 't1', 'lean_review', { action: 'prs', project: 'widgets', last: 2, text: 'any' })
  expect(any.text).toContain('filter: creator: any (no creator filter)')
  expect(lists[1]).not.toContain('--creator')
})

test('a look at a PR outside a correctly filtered last-N round leaves its counts alone; a creator with a space is refused', async () => {
  const { h } = rig()
  await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', last: 3 })
  await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', pr: 28 }) // not the owner's, not in the set
  const kept = (await lastFetchCounts(h.host, 'widgets'))!
  expect(kept.prs).toEqual([24, 18, 12])
  expect(kept.counts.seen).toBe(3)
  const bad = await fetchPrs(h.host, 'widgets', { repo: '/r/widgets', creator: 'recent PRs please' })
  expect(bad.ok).toBe(false)
})
