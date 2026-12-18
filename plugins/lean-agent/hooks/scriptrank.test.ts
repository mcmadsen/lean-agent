// 1.0.59: the script rule lines the size cap keeps are the most used (ties: most recently used, then the name), pinned ones first (config
// scripts.pinned); the cap is config scripts.ruleChars; a drop names the cap, its key, the size now and the maximum, and a retire suggestion
// (lean_rules check, doctor, the sync answer, lean_script list). Canned input only.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { checkRules, droppedScriptRows, readDropInfo, ruleMetrics } from './rules'
import { hashText } from './recipe'
import { RESERVE_CHARS, rankNames, rebuildScriptRules, scriptCap, syncWithScripts } from './rulelines'
import { resetScripts, scriptTool } from './scripts'

const L = '/h/.lean-agent'
const P = `${L}/proj-a`
const DAY = 86_400_000
const NAMES = Array.from({ length: 12 }, (_, i) => `script-${String.fromCharCode(97 + i)}`) // script-a .. script-l
// uses: the LAST names are the most used (the old cut fell on them); script-a and script-b none, script-c one run 40 days ago
const USES: Record<string, number> = { 'script-c': 1, 'script-d': 2, 'script-e': 3, 'script-f': 4, 'script-g': 5, 'script-h': 8, 'script-i': 8, 'script-j': 9, 'script-k': 17, 'script-l': 69 }

function setup(cfg: unknown = {}) {
  resetScripts()
  const h = fakeHost(null)
  h.clock.t = 100 * DAY
  h.files.set(`${L}/projects.json`, JSON.stringify({ 'proj-a': { path: '/r/proj-a' } }))
  h.files.set(`${L}/config.json`, JSON.stringify(cfg))
  const rows: string[] = []
  for (const name of NAMES) {
    const dir = `${P}/scripts/${name}`
    const code = `echo ${name}\n`
    h.files.set(`${dir}/run`, code)
    h.files.set(`${dir}/meta.json`, JSON.stringify({ name, purpose: `Do the ${name} job on a file`, run: 'bash {script} <file>', inputs: ['a file'], outputs: ['stdout'], project: 'proj-a', author: 't1', created: 1, sha256: hashText(code), file: 'run', status: 'adopted' }))
    // script-h ran last (a tie with script-i on 8 uses: the most recent wins); script-c 40 days ago
    for (let k = 0; k < (USES[name] ?? 0); k++) rows.push(JSON.stringify({ ts: name === 'script-c' ? 60 * DAY : name === 'script-h' ? 99 * DAY : 90 * DAY, name, project: 'proj-a' }))
  }
  h.files.set(`${L}/scripts/uses.jsonl`, rows.join('\n') + '\n')
  return h
}
const keptIn = (h: any) => NAMES.filter(n => h.files.get(`${P}/rules/_project.md`)!.includes(`${n}/run`))

test('rankNames: pinned first in their order, then uses, then the most recent use, then the name', () => {
  const st = { a: { n: 1, last: 5 }, b: { n: 3, last: 1 }, c: { n: 3, last: 9 }, d: { n: 0, last: 0 } }
  expect(rankNames(['a', 'b', 'c', 'd', 'e'], st, [])).toEqual(['c', 'b', 'a', 'd', 'e'])
  expect(rankNames(['a', 'b', 'c', 'd', 'e'], st, ['e', 'd'])).toEqual(['e', 'd', 'c', 'b', 'a'])
})

test('scriptCap: default 500 and 3 lines; a valid scripts.ruleChars (nested or flat) is taken, a bad one is the default; pins are names', async () => {
  expect(await scriptCap(setup().host)).toEqual({ chars: RESERVE_CHARS, lines: 3, pinned: [] })
  expect(await scriptCap(setup({ scripts: { ruleChars: 1200, pinned: ['script-a', '../x'] } }).host)).toEqual({ chars: 1200, lines: 7, pinned: ['script-a'] })
  expect((await scriptCap(setup({ 'scripts.ruleChars': 0 }).host)).chars).toBe(0)
  for (const bad of [-1, 1201, 2.5, 'lots']) expect((await scriptCap(setup({ scripts: { ruleChars: bad } }).host)).chars).toBe(RESERVE_CHARS)
})

test('the cap keeps the MOST USED lines, not the first ones; a drop names the cap, its key, the sizes and retire candidates everywhere', async () => {
  const h = setup()
  await rebuildScriptRules(h.host, 'proj-a')
  const kept = keptIn(h)
  expect(kept.length).toBeGreaterThan(0)
  expect(kept.length).toBeLessThan(12)
  const order = ['script-l', 'script-k', 'script-j', 'script-h', 'script-i', 'script-g', 'script-f', 'script-e', 'script-d', 'script-c', 'script-a', 'script-b']
  expect(order.slice(0, kept.length).sort()).toEqual(kept) // the top of the ranking, script-h before script-i (more recent)
  const d = await readDropInfo(h.host, 'proj-a')
  expect(d.names).toEqual(order.slice(kept.length))
  const text = h.files.get(`${P}/rules/_project.md`)!
  expect(d.info).toMatchObject({ chars: ruleMetrics(text).chars, max: 1100, maxLines: 13, reserve: 500 })
  expect(d.info!.retire!.map(r => r.name)).toEqual(['script-b', 'script-a', 'script-c']) // 0 uses, or idle 30+ days (script-c: 40)
  const chk = (await checkRules(h.host, 'proj-a')).lines.join('\n')
  for (const s of [`dropped by the size cap: ${d.names.join(', ')}`, `holds ${d.info!.chars} of at most 1100 characters`, 'config scripts.ruleChars (500', 'lean_config set scripts.ruleChars <n>', 'scripts.pinned', 'retire candidates (a suggestion', 'script-b (0 uses)', 'script-c (1 use(s), idle 40 days)', 'the desk asks you first']) expect(chk).toContain(s)
  expect((await droppedScriptRows(h.host)).join('\n')).toContain('lean_config set scripts.ruleChars')
  expect((await syncWithScripts(h.host, 'proj-a', '/r/proj-a')).lines.join('\n')).toContain('config scripts.ruleChars')
  // lean_script list (no new parameter): the drop line with the suggestion, and the row of a dropped script says so
  const list = (await scriptTool(h.host, { kind: 'desk' }, { action: 'list' })).text
  expect(list).toContain('rule lines of proj-a: ')
  expect(list).toContain('retire candidates')
  expect(list.split('\n').find(l => l.startsWith('script-a '))).toContain('no rule line (size cap)')
  expect(list.split('\n').find(l => l.startsWith('script-l '))).not.toContain('no rule line')
  expect(h.files.has(`${P}/scripts/script-a/meta.json`)).toBe(true) // nothing is retired
})

test('a retire candidate is a dropped script adopted 30+ days ago', async () => {
  const h = setup()
  const f = `${P}/scripts/script-b/meta.json`
  h.files.set(f, JSON.stringify({ ...JSON.parse(h.files.get(f)!), adopted: 99 * DAY }))
  await rebuildScriptRules(h.host, 'proj-a')
  expect((await readDropInfo(h.host, 'proj-a')).info!.retire!.map(r => r.name)).toEqual(['script-a', 'script-c'])
})

test('a pinned script is kept first whatever its uses; a larger scripts.ruleChars keeps more lines; nothing dropped: no record', async () => {
  const h = setup({ scripts: { pinned: ['script-a'] } })
  await rebuildScriptRules(h.host, 'proj-a')
  expect(keptIn(h)).toContain('script-a')
  expect(keptIn(h)).toContain('script-l')
  const d = await readDropInfo(h.host, 'proj-a')
  expect(d.names).not.toContain('script-a')
  expect(d.info!.retire!.map(r => r.name)).not.toContain('script-a') // a pinned one is never a retire candidate
  expect((await scriptTool(h.host, { kind: 'desk' }, { action: 'list' })).text.split('\n').find(l => l.startsWith('script-a '))).toContain('· pinned')
  const before = keptIn(h).length
  h.files.set(`${L}/config.json`, JSON.stringify({ scripts: { ruleChars: 1200 } }))
  await rebuildScriptRules(h.host, 'proj-a')
  expect(keptIn(h).length).toBeGreaterThan(before)
  expect(ruleMetrics(h.files.get(`${P}/rules/_project.md`)!).chars).toBeLessThanOrEqual(1800) // never past the hard cap
  for (const n of NAMES.slice(0, 11)) h.files.delete(`${P}/scripts/${n}/meta.json`)
  await rebuildScriptRules(h.host, 'proj-a')
  expect(await readDropInfo(h.host, 'proj-a')).toEqual({ names: [], info: null })
})
