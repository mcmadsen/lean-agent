#!/usr/bin/env node
// The "must keep working" capability registry (plugins/lean-agent/capabilities.json) and the removals table (hooks/removals.ts), checked against the
// files they name. Plain Node, no model call, reads the real files (the mod's own specs run against fake hosts and cannot).
//   node scripts/capabilities.mjs            check (same as --check): exit 1 and the list of problems
//   node scripts/capabilities.mjs --write    regenerate hooks/capabilitydata.ts (the registry as code, for the specs), the generated tables of
//                                            docs/capabilities.md, and RAISE capabilities.floor.json to the current count (never lowers it)
//   node scripts/capabilities.mjs --summary  one line per area (used by docs/release.md's capability review)
// What --check fails on: a malformed entry, a duplicate id, an entry with no check, a "must" entry with no spec or selftest, a spec file or test
// name that does not exist (the name is a part of a test title, or of the file for a .sh spec), an owner file that does not exist, a selftest id the
// runtime selftest does not know (selftest-ids.json), a registry smaller than capabilities.floor.json, a stale hooks/capabilitydata.ts, a stale
// docs/capabilities.md. The floor only goes down by a deliberate edit of capabilities.floor.json that the CHANGELOG names ("Removed capability: <id>").
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')
const plug = join(root, 'plugins', 'lean-agent')
const hooks = join(plug, 'hooks')
const registryFile = join(plug, 'capabilities.json')
const floorFile = join(plug, 'capabilities.floor.json')
const idsFile = join(plug, 'selftest-ids.json')
const dataFile = join(hooks, 'capabilitydata.ts')
const docFile = join(root, 'docs', 'capabilities.md')

export const AREAS = ['desk', 'thread', 'review', 'pr', 'deliver', 'mcp', 'pane', 'memory', 'budget', 'worktrees', 'feedback', 'setup']
const SEVERITIES = ['must', 'should']
const ID = /^[a-z][a-z0-9-]*$/
const SELFTEST_ID = /^[a-z][a-z0-9-]*(:[A-Za-z0-9._-]+)?$/

const readJson = file => JSON.parse(readFileSync(file, 'utf8'))
const inside = (base, p) => { const n = normalize(p); return n === base || n.startsWith(base + sep) }

// the titles of a spec file: test('title', ...) / it('title', ...) with any quote; a .sh spec has no titles (its text is searched instead)
function titlesOf(file) {
  // comment lines never count (a commented-out test is no test); a skipped one (test.skip, test.todo) is not matched either
  const sh = /\.sh$/.test(file)
  const text = readFileSync(file, 'utf8').split('\n').filter(l => !(sh ? /^\s*#/ : /^\s*(\/\/|\/\*|\*)/).test(l)).join('\n')
  if (sh) return [text]
  const out = []
  const re = /(?:^|[^\w.])(?:test|it)(?:\.(?:only|concurrent|serial))?\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g
  for (let m; (m = re.exec(text)); ) out.push(m[2].replace(/\\(['"`\\])/g, '$1'))
  return out
}

// hooks/removals.ts has no import: Node strips the types itself
export function loadRemovals() {
  const url = 'file://' + join(hooks, 'removals.ts')
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '-e', `import(${JSON.stringify(url)}).then(m => process.stdout.write(JSON.stringify(m.REMOVALS)))`], { encoding: 'utf8' })
  if (r.status !== 0) throw new Error('cannot load hooks/removals.ts: ' + (r.stderr || '').trim().split('\n').slice(-3).join(' '))
  return JSON.parse(r.stdout)
}

export function validate() {
  const problems = []
  const bad = (id, msg) => problems.push(`${id}: ${msg}`)
  let reg
  try {
    reg = readJson(registryFile)
  } catch (e) {
    return { problems: [`plugins/lean-agent/capabilities.json does not parse: ${e.message}`], reg: null, stats: {} }
  }
  const list = Array.isArray(reg.capabilities) ? reg.capabilities : []
  if (!list.length) problems.push('capabilities.json has no capabilities array')
  const knownIds = existsSync(idsFile) ? new Set((readJson(idsFile).ids ?? []).map(String)) : null
  const titleCache = new Map()
  const stats = { spec: 0, selftest: 0, manual: 0, byArea: {} }
  const seen = new Set()
  for (const c of list) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) { bad('(entry)', `an entry of capabilities[] is not an object: ${JSON.stringify(c)}`); continue }
    const id = typeof c.id === 'string' ? c.id : '(no id)'
    if (!ID.test(id)) bad(id, 'id must be lower-case words joined by -')
    if (seen.has(id)) bad(id, 'duplicate id')
    seen.add(id)
    if (typeof c.title !== 'string' || c.title.trim().length < 8) bad(id, 'title missing or too short')
    if (!AREAS.includes(c.area)) bad(id, `area "${c.area}" is not one of ${AREAS.join(', ')}`)
    else stats.byArea[c.area] = (stats.byArea[c.area] ?? 0) + 1
    if (typeof c.why !== 'string' || c.why.trim().length < 20 || /\n/.test(c.why) || c.why.length > 240) bad(id, 'why must be one line of 20 to 240 characters')
    if (!SEVERITIES.includes(c.severity)) bad(id, `severity "${c.severity}" is not must or should`)
    if (!Array.isArray(c.owner) || !c.owner.length) bad(id, 'owner: the files that implement it (at least one)')
    else for (const o of c.owner) {
      const p = typeof o === 'string' ? join(plug, o) : ''
      const rel = typeof o === 'string' && (existsSync(p) && inside(plug, p) || existsSync(join(root, o)) && inside(root, join(root, o)))
      if (!rel) bad(id, `owner file "${o}" does not exist (relative to plugins/lean-agent or the repo root)`)
    }
    const checks = Array.isArray(c.checks) ? c.checks : []
    if (!checks.length) bad(id, 'no check: every capability needs a spec, a selftest or manual steps')
    if (c.severity === 'must' && !checks.some(k => k?.kind === 'spec' || k?.kind === 'selftest')) bad(id, 'a "must" capability needs at least one spec or selftest, manual steps alone are not enough')
    for (const k of checks) {
      if (k?.kind === 'spec') {
        stats.spec++
        if (typeof k.file !== 'string' || typeof k.name !== 'string' || k.name.trim().length < 12) { bad(id, `spec check needs file and a name of at least 12 characters: ${JSON.stringify(k)}`); continue }
        const p = join(hooks, k.file)
        if (!/^(\.\.\/opener\/)?[A-Za-z0-9-]+\.test\.(tsx?|sh)$/.test(k.file) || !inside(plug, p)) { bad(id, `spec file "${k.file}" is not a *.test.ts, *.test.tsx or *.test.sh under hooks/`); continue }
        if (!existsSync(p)) { bad(id, `spec file hooks/${k.file} does not exist`); continue }
        if (!titleCache.has(p)) titleCache.set(p, titlesOf(p))
        if (!titleCache.get(p).some(t => t.includes(k.name))) bad(id, `no test in hooks/${k.file} has "${k.name}" in its title`)
      } else if (k?.kind === 'selftest') {
        stats.selftest++
        if (typeof k.id !== 'string' || !SELFTEST_ID.test(k.id)) bad(id, `selftest id "${k.id}" is malformed`)
        else if (knownIds && !knownIds.has(k.id.split(':')[0])) bad(id, `selftest id "${k.id}" is not in selftest-ids.json`)
      } else if (k?.kind === 'manual') {
        stats.manual++
        if (typeof k.steps !== 'string' || k.steps.trim().length < 30) bad(id, 'manual check needs steps of at least 30 characters')
      } else bad(id, `unknown check kind "${k?.kind}"`)
    }
  }
  // the floor: a registry cannot shrink without a deliberate edit of capabilities.floor.json
  let floor = 0
  try { floor = Number(readJson(floorFile).count) } catch { problems.push('plugins/lean-agent/capabilities.floor.json is missing or does not parse ({ "count": N })') }
  if (!Number.isInteger(floor) || floor < 1) problems.push('capabilities.floor.json count must be a positive integer')
  else if (list.length < floor) problems.push(`the registry has ${list.length} capabilities, the floor is ${floor}: a capability was removed. Lower capabilities.floor.json on purpose and name each in the CHANGELOG ("Removed capability: <id>")`)
  stats.count = list.length
  stats.floor = floor
  return { problems, reg, list, stats }
}

const cell = s => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ')

export function generated(list, removals, floor) {
  const data =
    '// GENERATED by `node scripts/capabilities.mjs --write` from ../capabilities.json (a spec cannot read .json): do not edit; --check fails on a stale copy.\n' +
    "export type Check = { kind: 'spec'; file: string; name: string } | { kind: 'selftest'; id: string } | { kind: 'manual'; steps: string }\n" +
    'export type Capability = { id: string; title: string; area: string; why: string; owner: string[]; severity: string; checks: Check[] }\n' +
    `export const AREAS: string[] = ${JSON.stringify(AREAS)}\n` +
    // one capability per line, as a row (1.0.59: the indented form cost 29 KB of the type-check budget, the keyed objects 14 KB, repeated paths 3 KB more):
    // [id, title, area (index in AREAS), why, owners, must (1 / 0), checks]. Owners and spec files are indexes into S: a path without "/" is under hooks/
    // (and without "." a .ts); a spec file without "." is <file>.test.ts. A check is [file index, name] (spec), [id] (selftest) or ['', steps] (manual)
    (() => {
      const S = []
      const ix = x => (S.includes(x) ? S : S.push(x) && S).indexOf(x)
      const rows = list.map(c => JSON.stringify([c.id, c.title, AREAS.indexOf(c.area), c.why, c.owner.map(o => ix(o.replace(/^hooks\/(?=[^/]+$)/, '').replace(/^([^/.]+)\.ts$/, '$1'))), c.severity === 'must' ? 1 : 0, c.checks.map(k => (k.kind === 'spec' ? [ix(k.file.replace(/\.test\.ts$/, '')), k.name] : k.kind === 'selftest' ? [k.id] : ['', k.steps]))]))
      return `const S: string[] = ${JSON.stringify(S)}\ntype Row = [string, string, number, string, number[], number, (string | number)[][]]\nconst ROWS: Row[] = [\n${rows.join(',\n')}\n]\n`
    })() +
    "const path = (p: string) => (p.includes('/') ? p : `hooks/${p}${p.includes('.') ? '' : '.ts'}`)\n" +
    "const check = (k: (string | number)[]): Check => (typeof k[0] === 'number' ? { kind: 'spec', file: S[k[0]]!.includes('.') ? S[k[0]]! : `${S[k[0]]}.test.ts`, name: String(k[1]) } : k[0] ? { kind: 'selftest', id: k[0] } : { kind: 'manual', steps: String(k[1]) })\n" +
    "export const CAPABILITIES: Capability[] = ROWS.map(([id, title, area, why, owner, must, checks]) => ({ id, title, area: AREAS[area]!, why, owner: owner.map(o => path(S[o]!)), severity: must ? 'must' : 'should', checks: checks.map(check) }))\n" +
    `export const FLOOR = ${floor} // capabilities.floor.json: the registry may not hold fewer (hooks/capabilities.test.ts)\n`
  const counts = c => {
    const n = k => c.checks.filter(x => x.kind === k).length
    const st = c.checks.filter(x => x.kind === 'selftest').map(x => x.id)
    return [n('spec') ? `${n('spec')} spec${n('spec') > 1 ? 's' : ''}` : '', st.length ? `selftest ${st.join(', ')}` : '', n('manual') ? 'manual' : ''].filter(Boolean).join(' · ')
  }
  const reg = AREAS.map(a => {
    const rows = list.filter(c => c.area === a)
    if (!rows.length) return ''
    return `#### ${a} (${rows.length})\n\n| id | what | severity | checks |\n|---|---|---|---|\n${rows.map(c => `| \`${c.id}\` | ${cell(c.title)} | ${c.severity} | ${counts(c)} |`).join('\n')}\n`
  }).filter(Boolean).join('\n')
  const rem =
    '| id | for | what is removed | why | capability it costs | since | in a thread |\n|---|---|---|---|---|---|---|\n' +
    removals.map(r => `| \`${r.id}\` | ${r.for} | ${cell(r.what)} | ${cell(r.reason)} | \`${r.capability}\` | ${r.since} | ${r.threads ?? ''} |`).join('\n') + '\n'
  return { data, reg, rem }
}

const between = (text, name) => {
  const a = `<!-- ${name}:start -->`
  const b = `<!-- ${name}:end -->`
  const i = text.indexOf(a)
  const j = text.indexOf(b)
  return i < 0 || j < i ? null : { i: i + a.length, j }
}
const withBlock = (text, name, body) => {
  const r = between(text, name)
  return r ? text.slice(0, r.i) + '\n\n' + body + '\n' + text.slice(r.j) : null
}

function main() {
  const args = process.argv.slice(2)
  const { problems, reg, list, stats } = validate()
  if (!reg) { console.error(problems.join('\n')); process.exit(1) }
  if (args.includes('--summary')) {
    for (const a of AREAS) {
      const rows = list.filter(c => c.area === a)
      if (rows.length) console.log(`${a} (${rows.length}): ${rows.map(c => c.id).join(', ')}`)
    }
    return
  }
  let removals = []
  try { removals = loadRemovals() } catch (e) { problems.push(e.message) }
  let floorNow = 0
  try { floorNow = Number(readJson(floorFile).count) || 0 } catch {}
  if (args.includes('--write')) {
    // never write from broken data: a registry with a problem would raise the floor, an unloadable removals.ts would empty the table
    if (problems.length) {
      console.error(`capabilities --write refused: ${problems.length} problem(s) first\n` + problems.map(p => '  ' + p).join('\n'))
      process.exit(1)
    }
    if (list.length > floorNow) {
      floorNow = list.length // only ever raised here; lowering is a deliberate edit of the file
      writeFileSync(floorFile, JSON.stringify({ count: floorNow, _: 'The least number of capabilities capabilities.json may hold. A capability is removed only by lowering this by hand and naming it in the CHANGELOG as "Removed capability: <id>". Raised by node scripts/capabilities.mjs --write.' }, null, 2) + '\n')
    }
    const g = generated(list, removals, floorNow)
    writeFileSync(dataFile, g.data)
    if (existsSync(docFile)) {
      let t = readFileSync(docFile, 'utf8')
      t = withBlock(t, 'capabilities', g.reg) ?? t
      t = withBlock(t, 'removals', g.rem) ?? t
      writeFileSync(docFile, t)
    }
    console.log(`wrote hooks/capabilitydata.ts, docs/capabilities.md tables and the floor (${list.length})`)
    return
  }
  // stale generated files
  const g = generated(list, removals, floorNow)
  if (!existsSync(dataFile) || readFileSync(dataFile, 'utf8') !== g.data) problems.push('hooks/capabilitydata.ts is stale: run node scripts/capabilities.mjs --write')
  if (!existsSync(docFile)) problems.push('docs/capabilities.md is missing')
  else {
    const t = readFileSync(docFile, 'utf8')
    for (const [name, body] of [['capabilities', g.reg], ['removals', g.rem]]) {
      const r = between(t, name)
      if (!r) problems.push(`docs/capabilities.md has no <!-- ${name}:start --> ... <!-- ${name}:end --> block`)
      else if (t.slice(r.i, r.j) !== '\n\n' + body + '\n') problems.push(`docs/capabilities.md table "${name}" is stale: run node scripts/capabilities.mjs --write`)
    }
  }
  const areas = AREAS.map(a => `${a} ${stats.byArea[a] ?? 0}`).join(', ')
  if (problems.length) {
    console.error(`capabilities: ${problems.length} problem(s)\n` + problems.map(p => '  ' + p).join('\n'))
    process.exit(1)
  }
  console.log(`capabilities: ok. ${stats.count} entries (floor ${stats.floor}): ${areas}; ${stats.spec} spec, ${stats.selftest} selftest, ${stats.manual} manual checks; ${removals.length} declared removals`)
  if (stats.count > stats.floor) console.log(`note: the floor is ${stats.floor}, the registry has ${stats.count}: node scripts/capabilities.mjs --write raises it`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main()
