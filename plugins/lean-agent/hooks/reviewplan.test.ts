// 1.0.50: ONE up-front review plan (reviewplan.ts) instead of three questions (cost, range, forge count / session cap), and the push gate's chain:
// whole-range green at A + gap-free green deltas A..B (reviews.ts pushReview). Canned input, made-up names.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { threadTool } from './delivery'
import { spendStop } from './reviewspend'
import { forgeCountStop } from './preflight-review'
import { planStop, restartsFor, REVIEW_PER_SESSION } from './reviewplan'
import { pushReview, writeReview } from './reviews'
import type { Reader } from './anchor'

const L = '/h/.lean-agent'
const row = (o: Record<string, unknown>) => JSON.stringify({ ts: 1, role: 'thread', tN: 't1', agent: 'lean-agent:reviewer', model: 'sonnet', usd: 0.5, ...o })
const AZ = 'https://dev.azure.com/acme/Shop/_apis/git/repositories/shop-api'
const azReader = (n: number): Reader => ({
  gh: async () => null,
  az: async (_m, url) => {
    if (url.startsWith(`${AZ}/pullRequests/42/iterations?`)) return { value: [{ id: 1, sourceRefCommit: { commitId: 's' }, commonRefCommit: { commitId: 'c' } }] }
    if (url.startsWith(`${AZ}/pullRequests/42/iterations/1/changes?`)) return { changeEntries: Array.from({ length: n }, (_, i) => ({ item: { path: `/src/f${i}.ts` }, changeType: 'edit' })) }
    return null
  },
})

// ---- the plan ----------------------------------------------------------------------------------------------------------------------
// the three stops the 1.0.49 sequence met, each its own question: cost (spendStop), "wrong range" (forgeCountStop; no confirm covered it), the session cap (never said)
test('the stops of one big review (cost, wrong range) still exist as limits; the plan states them once with areas, passes, tokens and restarts', async () => {
  const h = fakeHost(null)
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'shop', pr: { host: 'azure', org: 'acme', project: 'Shop', repo: 'shop-api', id: 42 } }))
  const q1 = (await spendStop(h.host, 'shop', 4_200_000, '24 areas x 2 passes ~ 4.2M usage tokens', false))!
  const q2 = (await forgeCountStop(h.host, 'shop', 't1', '', 400, azReader(40)))!
  expect(q1).toContain('above review.askAboveTokens 2M')
  expect(q2).toContain('prepared 400 files, the forge lists 40: wrong range')
  const plan = { project: 'shop', mb: 'a'.repeat(40), head: 'b'.repeat(40), files: 400, lines: 9000, commits: 12, areas: 24, passes: 46, tokens: 4_200_000, limits: [q1, q2] }
  const text = (await planStop(h.host, 't1', plan, false))!
  expect(text.match(/lean_ask/g)).toHaveLength(1) // ONE question
  expect(text).toContain('24 areas, 46 reviewer passes, ~4.2M usage tokens, 7 restarts')
  expect(text).toContain('range aaaaaaaa..bbbbbbbb (400 files / 9000 lines, 12 commits)')
  expect(text).toContain('askAboveTokens')
  expect(text).toContain('wrong range')
  expect(text).toContain('covers the cost, the range check, the forge file count')
  expect(restartsFor(REVIEW_PER_SESSION)).toBe(0)
  expect(restartsFor(REVIEW_PER_SESSION + 1)).toBe(1)
  // the user's yes (confirm) covers every limit of the same plan: no second question, no restart
  expect(await planStop(h.host, 't1', plan, true)).toBeNull()
  // ... unless the plan itself changed: a new base (other merge base) or another area count is asked again, once
  const moved = (await planStop(h.host, 't1', { ...plan, mb: 'c'.repeat(40) }, true))!
  expect(moved).toContain('the plan changed')
  expect(await planStop(h.host, 't1', { ...plan, mb: 'c'.repeat(40) }, true)).toBeNull() // and that answer covers the new plan
  // nothing to ask: no plan, no question
  expect(await planStop(h.host, 't1', { ...plan, limits: [] }, false)).toBeNull()
})

// a prepare of a PR whose range is wrong AND whose cost is above 2M (canned git): ONE refusal that lists both, then one confirm goes through
const [S, M, P1] = ['5', 'a', '1'].map(c => c.repeat(40))
function bigPr(n: number) {
  const h = fakeHost(null)
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'app' }))
  h.files.set(`${L}/ledger.jsonl`, [['a1', 900_000], ['a2', 900_000], ['a3', 900_000]].map(([agentId, inp]) => row({ agentId, in: inp, tN: 't1' })).join('\n') + '\n')
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'app' }))
  const diff = Array.from({ length: n }, (_, i) => [`diff --git a/d${i % 20}/f${i}.ts b/d${i % 20}/f${i}.ts`, 'new file mode 100644', '--- /dev/null', `+++ b/d${i % 20}/f${i}.ts`, '@@ -0,0 +1 @@', '+x']).flat().join('\n') + '\n'
  const refs = new Map<string, string>()
  h.git.handler = (a: string[]) => {
    const s = a.join(' ')
    const ok = (stdout = '') => ({ exitCode: 0, stdout })
    if (s.includes('remote get-url')) return ok('https://github.com/org/app.git\n')
    if (s.includes(' init ')) return ok()
    if (s.includes(' fetch ')) { const [src, dst] = a[a.length - 1]!.split(':'); const v = ({ 'refs/pull/7/head': S, 'refs/heads/main': '7'.repeat(40), 'refs/pull/7/merge': M } as Record<string, string>)[src!]; if (!v) return { exitCode: 1, stdout: '' }; refs.set(dst!, v); return ok() }
    if (s.includes('rev-list --parents')) return ok(a[a.length - 1] === M ? `${M} ${P1} ${S}\n` : `${a[a.length - 1]} ${P1}\n`)
    if (s.includes('rev-list --count')) return ok('3\n')
    if (s.includes(' log ')) return ok('d0/f0.ts\nd1/f1.ts\n')
    if (s.includes('merge-base --is-ancestor')) return { exitCode: 1, stdout: '' }
    if (s.includes('merge-base')) return ok(`${P1}\n`)
    if (s.includes('--name-status')) return ok(Array.from({ length: n }, (_, i) => `A\td${i % 20}/f${i}.ts`).join('\n') + '\n')
    if (s.includes(' diff ')) return ok(diff)
    if (s.includes('rev-parse')) { const r = a[a.length - 1]!.replace('^{commit}', ''); const v = refs.get(r) ?? ([S, M, P1, '7'.repeat(40)].includes(r) ? r : ''); return v ? ok(v + '\n') : { exitCode: 1, stdout: '' } }
    return { exitCode: 1, stdout: '' }
  }
  return h
}
const prep = (h: any, extra: Record<string, unknown> = {}) => threadTool(h.host, 't1', 'lean_review', { action: 'prepare', ref: '7', level: 'full', ...extra })

test('one prepare of a big PR with a wrong range and a cost above 2M asks ONE question; the one yes starts it, no second prepare question', { timeoutMs: 20_000 }, async () => {
  const h = bigPr(400)
  const first = await prep(h)
  expect(first.ok).toBe(false)
  expect(first.text).toContain('ONE PLAN, ONE QUESTION')
  expect(first.text).toContain('range looks wrong')
  expect(first.text).toContain('askAboveTokens')
  expect(first.text).toMatch(/\d+ areas?, \d+ reviewer passes?, ~[\d.]+M usage tokens, \d+ restarts?/)
  expect(first.text.match(/lean_ask/g)).toHaveLength(1)
  const yes = await prep(h, { confirm: true })
  expect(yes.ok, yes.text).toBe(true)
  expect(yes.text).toContain('LEAN-REVIEW-PREP')
  expect(yes.text).not.toContain('NOT started')
})

// the forge's file-count stop: a bare confirm on a first prepare and a scope argument never lift it; only a yes to a plan that listed it for the same range does, and then its area passes go
const forgeLimit = 'prepare: prepared 400 files, the forge lists 40: wrong range; not starting reviewers (PR 7)'
test('planStop: a bare confirm with no stored plan does not lift the forge file-count stop; the plan that listed it, confirmed for the same range, does; a new range asks again', async () => {
  const h = fakeHost(null)
  const plan = { project: 'shop', mb: 'a'.repeat(40), head: 'b'.repeat(40), files: 400, lines: 9000, areas: 1, passes: 2, tokens: 900_000, limits: [forgeLimit], forge: true }
  const first = (await planStop(h.host, 't1', plan, true))!
  expect(first).toContain('wrong range')
  expect(first).not.toContain('the plan changed') // a first question, not a changed one
  expect(await planStop(h.host, 't1', plan, true)).toBeNull() // the plan was asked with the limit: now the yes covers it
  expect((await planStop(h.host, 't1', { ...plan, head: 'c'.repeat(40) }, true))!).toContain('wrong range') // another head: asked again
  // a limit other than the forge count keeps the 1.0.49 meaning of a first confirm
  expect(await planStop(fakeHost(null).host, 't1', { ...plan, forge: false, limits: ['prepare: above review.askAboveTokens 2M'] }, true)).toBeNull()
  // a scoped pass is covered only by a confirmed plan of ITS range
  const s = fakeHost(null)
  const scoped = { ...plan, areas: 1, passes: 2, tokens: 100_000, scoped: true }
  expect(await planStop(s.host, 't1', scoped, false)).toContain('wrong range') // never confirmed: asked
  expect(await planStop(s.host, 't1', plan, true)).toBeNull() // the plan is confirmed
  expect(await planStop(s.host, 't1', scoped, false)).toBeNull() // its area pass is not asked again
  expect((await planStop(s.host, 't1', { ...scoped, mb: 'd'.repeat(40) }, false))!).toContain('wrong range') // another range: not covered
})

test('prepare: a first confirm: true with a forge mismatch is refused; the asked plan then confirmed starts it, and a scoped area pass of it is accepted without a new question', { timeoutMs: 30_000 }, async () => {
  const mk = () => {
    const h = bigPr(400)
    h.gh.handler = (a: string[]) => {
      const s = a.join(' ')
      if (s.includes('--jq')) return { exitCode: 1, stdout: '' } // (the range correction's own list: not read, the range stays)
      if (s.includes('pulls/7/files')) return { exitCode: 0, stdout: JSON.stringify(Array.from({ length: 40 }, (_, i) => ({ filename: `d${i % 20}/f${i}.ts`, status: 'added', patch: '@@ -0,0 +1 @@\n+x' }))) }
      if (s.endsWith('pulls/7')) return { exitCode: 0, stdout: JSON.stringify({ head: { sha: 'a'.repeat(40) } }) }
      return { exitCode: 1, stdout: '' }
    }
    return h
  }
  const h = mk()
  const bare = await prep(h, { confirm: true })
  expect(bare.ok).toBe(false)
  expect(bare.text).toContain('wrong range')
  // a scope argument does not skip it either
  const sc = await prep(mk(), { scope: 'area-1' })
  expect(sc.ok).toBe(false)
  expect(sc.text).toContain('wrong range')
  // the plan was asked (by the refusal above); the yes to it goes through
  const yes = await prep(h, { confirm: true })
  expect(yes.ok, yes.text).toBe(true)
  expect(yes.text).toContain('LEAN-REVIEW-PREP')
  // an area pass of the confirmed review: accepted, not asked again
  const area = await prep(h, { scope: 'area-1' })
  expect(area.ok, area.text).toBe(true)
  expect(area.text).not.toContain('NOT started')
})

// ---- the chain at the push gate ----------------------------------------------------------------------------------------------------
const [MB, A, B, C, OTHER] = ['1', 'a', 'b', 'c', '9'].map(c => c.repeat(40))
type Link = { sha: string; mb?: string; from?: string }
async function gate(links: Link[], opts: { ancestors?: [string, string][]; mbNow?: string; dir?: string | null } = {}, push = B!) {
  const h = fakeHost(null)
  for (const l of links) await writeReview(h.host, { project: 'app', sha: l.sha, green: true, effort: 'high', model: 'sonnet', base: 'main', level: 'full', ...(l.mb ? { mb: l.mb } : {}), ...(l.from ? { from: l.from } : {}) })
  const anc = opts.ancestors ?? [[MB!, A!], [MB!, B!], [A!, B!], [B!, C!], [A!, C!]]
  h.git.handler = (a: string[]) => {
    const s = a.join(' ')
    if (s.includes('merge-base --is-ancestor')) { const [x, y] = a.slice(-2); return { exitCode: anc.some(p => p[0] === x && p[1] === y) ? 0 : 1, stdout: '' } }
    if (s.includes('merge-base --end-of-options main')) return { exitCode: 0, stdout: `${opts.mbNow ?? MB}\n` }
    return { exitCode: 1, stdout: '' }
  }
  return pushReview(h.host, 'app', push, opts.dir === null ? undefined : opts.dir ?? '/r/app')
}

test('chain: a whole-range green at A and a green delta A..B open the gate for B, and say which shas are covered', async () => {
  const r = await gate([{ sha: A!, mb: MB }, { sha: B!, mb: MB, from: A }])
  expect(r).toMatchObject({ ok: true })
  expect((r as { covers: string }).covers).toBe(`whole range ${MB!.slice(0, 8)}..${A!.slice(0, 8)}, delta ${A!.slice(0, 8)}..${B!.slice(0, 8)}`)
  const two = await gate([{ sha: A!, mb: MB }, { sha: B!, mb: MB, from: A }, { sha: C!, mb: MB, from: B }], {}, C)
  expect((two as { covers: string }).covers).toContain(`delta ${B!.slice(0, 8)}..${C!.slice(0, 8)}`)
  expect(await gate([{ sha: A!, mb: MB }], {}, A)).toMatchObject({ ok: true }) // a plain whole-range record: as before (no covers)
})

test('chain: a gap is refused (the delta starts at a sha with no green record), a delta alone is refused, an unreviewed commit has no record', async () => {
  const gap = await gate([{ sha: A!, mb: MB }, { sha: C!, mb: MB, from: B }], {}, C) // B was never reviewed: A..B is a gap
  expect(gap).toMatchObject({ ok: false })
  expect((gap as { text: string }).text).toContain('has no usable green review')
  const alone = await gate([{ sha: B!, mb: MB, from: A }])
  expect(alone).toMatchObject({ ok: false })
  expect((alone as { text: string }).text).toContain(`starts at ${A!.slice(0, 8)}`)
  expect(await gate([{ sha: A!, mb: MB }], {}, C)).toBeNull() // C itself: no record, the gate says what it said before
  const noDir = await gate([{ sha: A!, mb: MB }, { sha: B!, mb: MB, from: A }], { dir: null })
  expect((noDir as { text: string }).text).toContain('no checkout was given')
})

test('chain: a rebased A (not an ancestor of B), another merge base, a start that is another range and a forged start are refused', async () => {
  const links = [{ sha: A!, mb: MB }, { sha: B!, mb: MB, from: A }]
  const rebased = await gate(links, { ancestors: [[MB!, A!], [MB!, B!]] }) // A is no longer in B's history
  expect((rebased as { text: string }).text).toContain('is not an ancestor')
  const moved = await gate(links, { mbNow: OTHER }) // the target was merged into the branch: the merge base moved
  expect((moved as { text: string }).text).toContain('a rebase or a merge of the target')
  const other = await gate([{ sha: A!, mb: OTHER }, { sha: B!, mb: MB, from: A }])
  expect((other as { text: string }).text).toContain('not ' + MB!.slice(0, 8))
  const oldA = await gate([{ sha: A! }, { sha: B!, mb: MB, from: A }]) // A's record is from before 1.0.50: no merge base on it, no chain
  expect((oldA as { text: string }).text).toContain('unknown merge base')
  // a record edited by the session to point at another start no longer verifies (the start is signed): read as a record that names none
  const h = fakeHost(null)
  await writeReview(h.host, { project: 'app', sha: B!, green: true, effort: 'high', model: 'sonnet', base: 'main', mb: MB, from: A })
  const f = `${L}/app/reviews/${B}.json`
  h.files.set(f, String(h.files.get(f)).replace(A!, C!))
  expect(await pushReview(h.host, 'app', B!, '/r/app')).toBeNull()
  // the base branch the gate resolves the target from is signed too: edited to another ref, the record no longer verifies
  const h2 = fakeHost(null)
  await writeReview(h2.host, { project: 'app', sha: B!, green: true, effort: 'high', model: 'sonnet', base: 'main', mb: MB, from: A })
  h2.files.set(f, String(h2.files.get(f)).replace('"base":"main"', '"base":"feature-x"').replace('"base": "main"', '"base": "feature-x"'))
  expect(await pushReview(h2.host, 'app', B!, '/r/app')).toBeNull()
  // a delta that starts at itself never reaches a whole-range record
  const self = await gate([{ sha: B!, mb: MB, from: B }])
  expect(self).toMatchObject({ ok: false })
})

test('chain: a record whose own sha field was edited to another commit is no link (the signature covers the sha asked for, not the field)', async () => {
  const h = fakeHost(null)
  h.git.handler = (a: string[]) => {
    const s = a.join(' ')
    if (s.includes('merge-base --is-ancestor')) return { exitCode: 0, stdout: '' }
    if (s.includes('merge-base --end-of-options main')) return { exitCode: 0, stdout: `${MB}\n` }
    return { exitCode: 1, stdout: '' }
  }
  await writeReview(h.host, { project: 'app', sha: A!, green: true, effort: 'high', model: 'sonnet', base: 'main', level: 'full', mb: MB })
  await writeReview(h.host, { project: 'app', sha: B!, green: true, effort: 'high', model: 'sonnet', base: 'main', level: 'full', mb: MB, from: A })
  expect(await pushReview(h.host, 'app', B!, '/r/app')).toMatchObject({ ok: true })
  const f = `${L}/app/reviews/${B}.json`
  h.files.set(f, String(h.files.get(f)).replace(`"sha":"${B}"`, `"sha":"${C}"`).replace(`"sha": "${B}"`, `"sha": "${C}"`))
  const r = await pushReview(h.host, 'app', B!, '/r/app')
  expect(r).toMatchObject({ ok: false })
  expect((r as { text: string }).text).toContain('names another commit')
  // the same edit on the start link: the chain stops there
  const h2 = fakeHost(null)
  h2.git.handler = h.git.handler
  await writeReview(h2.host, { project: 'app', sha: A!, green: true, effort: 'high', model: 'sonnet', base: 'main', level: 'full', mb: MB })
  await writeReview(h2.host, { project: 'app', sha: B!, green: true, effort: 'high', model: 'sonnet', base: 'main', level: 'full', mb: MB, from: A })
  const fa = `${L}/app/reviews/${A}.json`
  h2.files.set(fa, String(h2.files.get(fa)).replace(`"sha":"${A}"`, `"sha":"${C}"`).replace(`"sha": "${A}"`, `"sha": "${C}"`))
  const r2 = await pushReview(h2.host, 'app', B!, '/r/app')
  expect((r2 as { text: string }).text).toContain('no usable green review')
})

test('a confirm made before any plan was asked keeps its 1.0.49 meaning (the call is the user\'s word); a plan that was asked and then changed is asked again', async () => {
  const h = fakeHost(null)
  const plan = { project: 'shop', mb: 'a'.repeat(40), head: 'b'.repeat(40), files: 400, lines: 9000, areas: 6, passes: 6, tokens: 4_200_000, limits: ['prepare: NOT started: above review.askAboveTokens 2M. Ask the user now: lean_ask x'] }
  expect(await planStop(h.host, 't1', plan, true)).toBeNull()
  await planStop(h.host, 't2', plan, false) // asked
  expect(await planStop(h.host, 't2', { ...plan, areas: 7 }, true)).toContain('the plan changed')
})
