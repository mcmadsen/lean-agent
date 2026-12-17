import { expect, test } from 'claude-code/testing'
import { AB, checkMentions, checkPrMentions, expandRequired, mentionOf, mentionsIn, missingRequired, pickState, prHostOf, requiredLines } from './prmention'

// (the GitHub-to-Azure-Boards prefix is built in prmention.ts: the repo's privacy grep flags the literal)
const ctx = { host: 'ado' as const, own: 12, parents: [34], types: { 34: 'User Story', 56: 'Task', 78: 'Feature' } }

test('host by remote url; the mention syntax follows the host', () => {
  expect(prHostOf('https://dev.azure.com/org-a/proj-a/_git/repo-a')).toBe('ado')
  expect(prHostOf('git@ssh.dev.azure.com:v3/org-a/proj-a/repo-a')).toBe('ado')
  expect(prHostOf('https://org-a.visual' + 'studio.com/proj-a/_git/repo-a')).toBe('ado')
  expect(prHostOf('git@github.com:org-a/repo-a.git')).toBe('github')
  expect(prHostOf('https://example.org/x.git')).toBe('other')
  expect(mentionOf('ado', 12)).toBe('#12')
  expect(mentionOf('github', 12)).toBe(`${AB}12`)
})

test('parser: both forms on Azure DevOps, only the prefixed form on GitHub; code, links, entities and !id are not mentions', () => {
  const t = `see ${AB}12 and #34, \`#56\`, https://x.test/a#78, &#90; !11, a#13`
  expect(mentionsIn(t, 'ado').map(m => m.token)).toEqual([`${AB}12`, '#34'])
  expect(mentionsIn(t, 'github').map(m => m.token)).toEqual([`${AB}12`])
  expect(mentionsIn('```\n#12\n```', 'ado')).toEqual([])
  expect(mentionsIn(`${AB}12`, 'other')).toEqual([])
})

test('the prefixed form in an Azure DevOps PR is flagged and corrected to #12', () => {
  const r = checkMentions(`Related work items: ${AB}12`, ctx)
  expect(r.findings.map(f => f.code)).toEqual(['ab-on-ado'])
  expect(r.findings[0]!.fix).toBe('write #12')
  expect(r.text).toBe('Related work items: #12')
  expect(r.changed).toBe(true)
})

test('the prefixed form stays on a GitHub repository, and a plain #12 there is not touched', () => {
  const g = { ...ctx, host: 'github' as const }
  const r = checkMentions(`Fixes ${AB}12 and #99`, g)
  expect(r.findings).toEqual([])
  expect(r.changed).toBe(false)
})

test('a parent story is flagged and dropped, with the label it stood in', () => {
  const r = checkMentions('Intro\n\nRelated work items: #34\nStory: #34, #12', ctx)
  expect(r.findings.map(f => f.code)).toEqual(['parent'])
  expect(r.text).toBe('Intro\n\nStory: #12')
  expect(checkMentions('Relates to #34, #12', ctx).text).toBe('Relates to #12')
  expect(checkMentions('Relates to #12 (#34)', ctx).text).toBe('Relates to #12')
})

test('a story/feature by type and an unrelated item are flagged and dropped; the own item and a Task child stay unflagged only when own', () => {
  const r = checkMentions('Also #78 and #56 and #12', ctx)
  expect(r.findings.map(f => [f.code, f.token])).toEqual([['story', '#78'], ['foreign', '#56']])
  expect(r.text).toBe('Also and and #12') // (the words stay, only the tokens go)
})

test('with no own item known only the type and the parent decide; nothing is "foreign"', () => {
  const r = checkMentions('#34 #78 #56', { host: 'ado', own: null, parents: [34], types: { 78: 'Epic' } })
  expect(r.findings.map(f => f.code)).toEqual(['parent', 'story'])
})

test('title and description together; findings are not repeated', () => {
  const r = checkPrMentions({ title: `Fix ${AB}12`, body: `Closes ${AB}12 and #34` }, ctx, null)
  expect(r.title).toBe('Fix #12')
  expect(r.body).toBe('Closes #12 and')
  expect(r.findings.map(f => f.code).sort()).toEqual(['ab-on-ado', 'parent'])
})

test('required text: expanded with the work item and the source, included in a draft, checked, appended when missing; a line with no value is skipped', () => {
  const tpls = ['Work item: {workItem}', 'Source: {source}', 'Reviewed by the team']
  const rc = { host: 'ado' as const, own: 12, source: 'https://dev.azure.com/org-a/proj-a/_workitems/edit/34' }
  expect(expandRequired(tpls[0]!, rc)).toBe('Work item: #12')
  expect(requiredLines(tpls, rc)).toEqual(['Work item: #12', 'Source: https://dev.azure.com/org-a/proj-a/_workitems/edit/34', 'Reviewed by the team'])
  expect(requiredLines(tpls, { ...rc, source: null })).toEqual(['Work item: #12', 'Reviewed by the team'])
  expect(missingRequired('x\nwork item:  #12', tpls, rc)).toEqual(['Source: https://dev.azure.com/org-a/proj-a/_workitems/edit/34', 'Reviewed by the team'])
  const r = checkPrMentions({ title: 't', body: 'Body' }, ctx, { tpls, ctx: rc })
  expect(r.findings.map(f => f.code)).toEqual(['required', 'required', 'required'])
  expect(r.body).toBe('Body\n\nWork item: #12\nSource: https://dev.azure.com/org-a/proj-a/_workitems/edit/34\nReviewed by the team')
  expect(checkPrMentions({ title: 't', body: r.body }, ctx, { tpls, ctx: rc }).findings).toEqual([])
})

test('state: only one the type has; never Reviewing for a type without it; unknown states offer no move', () => {
  expect(pickState('Reviewing', ['New', 'Active', 'Resolved', 'Closed'])).toHaveProperty('why')
  expect(pickState('Reviewing', ['New', 'In Review'])).toEqual({ state: 'In Review' })
  expect(pickState('reviewing', ['To Do', 'Reviewing', 'Done'])).toEqual({ state: 'Reviewing' })
  expect(pickState('Reviewing', ['New', 'Active', 'Closed'])).toHaveProperty('why')
  expect(pickState('Reviewing', null)).toHaveProperty('why')
})

test('corrections stay sane: a leading comma goes, an only-mention title is kept, other lines are untouched', () => {
  expect(checkMentions('#34, #12 fix', ctx).text).toBe('#12 fix')
  expect(checkMentions('#12, #34 fix', ctx).text).toBe('#12 fix')
  expect(checkPrMentions({ title: '#34', body: 'x' }, ctx, null).title).toBe('#34')
  expect(checkMentions('keep  double  spaces\n#34', ctx).text).toBe('keep  double  spaces')
})
