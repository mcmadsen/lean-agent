// 1.0.52: the short approval question of a PR update: the header and the changed sections are computed by script from the PR as the desk read it; the full text stays whole.
// Synthetic names only.
import { expect, test } from 'claude-code/testing'
import { AB } from './prmention'
import { changesOf, diffSections, sectionsOf, sizeLine, updateView, workItemsOf } from './approvalview'
import type { Cur } from './approvalview'

const OLD = ['Intro line', '', '## Change', 'adds the cache', 'removes the shim', '', '## E2E', 'ran the suite', '', '## Review', 'looked fine', '', '## Follow-ups', 'none', '', 'Related work items: #100'].join('\n')
const cur = (over: Partial<Cur> = {}): Cur => ({ title: 'Add cache', description: OLD, draft: false, target: 'develop', status: 'active', at: Date.UTC(2026, 11, 1, 9, 30), ...over })

test('sectionsOf splits at headings outside code fences, keeps an intro, numbers repeated headings, and falls back to paragraphs', () => {
  const s = sectionsOf(OLD)
  expect(s.map(x => x.key)).toEqual(['(intro)', '## Change', '## E2E', '## Review', '## Follow-ups'])
  expect(sectionsOf('## A\nx\n```\n## not a heading\n```\n## A\ny').map(x => x.key)).toEqual(['## A', '## A (2)'])
  expect(sectionsOf('one\n\ntwo\n\nthree').map(x => x.key)).toEqual(['paragraph 1', 'paragraph 2', 'paragraph 3'])
  expect(sectionsOf('   ')).toEqual([])
})

test('diffSections: changed (with a line count), added, removed and unchanged sections', () => {
  const next = OLD.replace('ran the suite', 'ran the suite\nran it twice\nand a third time').replace('looked fine', 'looked fine') + '\n\n## Notes\nnew'
  const d = diffSections(OLD, next.replace('\n\n## Follow-ups\nnone\n\nRelated work items: #100', ''))
  expect(d.changed).toEqual([{ key: '## E2E', plus: 2, minus: 0 }])
  expect(d.added).toEqual(['## Notes'])
  expect(d.removed).toEqual(['## Follow-ups'])
  expect(d.unchanged).toBe(3)
  expect(diffSections(OLD, OLD).same).toBe(true)
  expect(diffSections(OLD, OLD + '   \n').same).toBe(true) // trailing space is no change
})

test('workItemsOf finds work items as #id (the GitHub spelling is the same item), not !id', () => {
  expect(workItemsOf(`see ${AB}4471, #12 and !77, ${AB}4471 again, &#38;`)).toEqual(['#4471', '#12'])
})

test('changesOf: title, description sections, work items added, draft flip, target and status against the current PR', () => {
  const next = OLD.replace('ran the suite', 'ran the suite and e2e').replace('#100', '#100, #200')
  const c = changesOf({ title: 'Add cache layer', description: next, draft: true, target: 'main', targetFrom: 'develop' }, cur()).parts
  expect(c).toContain('title: "Add cache" -> "Add cache layer"')
  expect(c.find(x => x.startsWith('description:'))).toContain('## E2E +1 -1')
  expect(c).toContain('work items added: #200')
  expect(c).toContain('draft: false -> true')
  expect(c).toContain('target: develop -> main')
  expect(changesOf({ title: 'Add cache' }, cur()).parts).toEqual(['title unchanged'])
  expect(changesOf({ description: OLD }, cur()).parts).toEqual(['description unchanged'])
  expect(changesOf({ draft: false }, cur()).parts).toEqual(['draft stays false'])
})

test('sizeLine keeps the limit warning: over 90% warns, over the limit says so', () => {
  expect(sizeLine(3622)).toBe('size: description 3622 of 4000 characters (91%), over 90%: warned')
  expect(sizeLine(100)).toBe('size: description 100 of 4000 characters (3%)')
  expect(sizeLine(4100)).toContain('OVER the limit')
})

test('updateView shows only changed and added sections, whole, with an unchanged marker; the full text is the fallback and the option', () => {
  const next = OLD.replace('ran the suite', 'ran the suite\n' + 'long line '.repeat(300)) + '\n\n## Notes\nnew section'
  const full = `description: ${next}`
  const v = updateView({ description: next }, cur(), full, false)
  expect(v.partial).toBe(true)
  expect(v.shown).toContain('long line '.repeat(300)) // a changed section is never cut
  expect(v.shown).toContain('[added] ## Notes\nnew section')
  expect(v.shown).toContain('4 sections unchanged')
  expect(v.shown).not.toContain('looked fine')
  expect(v.lead.join('\n')).toContain('as read at 2026-12-01 09:30 UTC')
  // truncation never hides a changed section: every changed or added key's whole text is in the shown text
  const d = diffSections(OLD, next)
  for (const s of sectionsOf(next)) if (d.changed.some(c => c.key === s.key) || d.added.includes(s.key)) expect(v.shown).toContain(s.text)
  // the whole text: the config option, or the PR could not be read
  expect(updateView({ description: next }, cur(), full, true)).toMatchObject({ shown: full, partial: false })
  const blind = updateView({ description: next }, null, full, false)
  expect(blind.shown).toBe(full)
  expect(blind.lead[0]).toContain('could not be read')
})

test('updateView of a description that did not change says so and shows no body', () => {
  const v = updateView({ description: OLD, draft: true }, cur(), `description: ${OLD}\ndraft: true`, false)
  expect(v.shown).toBe('description: (unchanged)\ndraft: true')
  expect(v.lead[0]).toContain('draft: false -> true')
})

test('sections that match as a set but are reordered or spaced differently are NOT "unchanged": the whole text is shown', () => {
  const swapped = ['Intro line', '', '## E2E', 'ran the suite', '', '## Change', 'adds the cache', 'removes the shim', '', '## Review', 'looked fine', '', '## Follow-ups', 'none', '', 'Related work items: #100'].join('\n')
  const d = diffSections(OLD, swapped)
  expect(d.same).toBe(false)
  expect(d.reorder).toBe(true)
  const v = updateView({ description: swapped }, cur(), `description: ${swapped}`, false)
  expect(v.partial).toBe(false)
  expect(v.shown).toContain('## E2E')
  expect(v.lead[0]).toContain('order or spacing changed')
  expect(diffSections(OLD, OLD.replace('\n\n## Review', '\n\n\n## Review')).same).toBe(false)
})
