#!/usr/bin/env node
// The release checklist, run by a script instead of by hand (1.0.40). Plain Node, no model call, changes nothing. Exit 1 when any item FAILs.
//   node scripts/release-check.mjs [--base <tag>] [--skip <id,id>] [--quiet]
// Items (the id is what --skip takes):
//   versions        the version is equal in plugin.json, marketplace.json, hooks/pane.tsx VERSION and the version regex(es) of hooks/pane.test.tsx
//   changelog       CHANGELOG.md has a "## <version>" section with Added / Changed / Fixed content and no empty "###" part
//   readme-size     README.md is under the cap hooks/skills-contract.test.sh enforces
//   doc-links       node scripts/check-doc-links.mjs
//   config-table    node scripts/config-table.mjs --check
//   plugin-validate claude plugin validate: no warning of any kind except the known icon one (type warnings fail)
//   privacy         the lines this release adds (diff and commit messages since the previous tag) match no pattern of scripts/privacy-patterns.txt,
//                   nor of ~/.lean-agent/privacy-local.txt (your own, never committed: real names, ids)
//   identity        every commit since the previous tag has the allowed author and committer and no trailer (Co-Authored-By, Claude-Session, Generated with)
//   capabilities    node scripts/capabilities.mjs: the registry, its checks and the generated files
//   removed-caps    a capability gone from the registry since the previous tag is named in the CHANGELOG ("Removed capability: <id>")
// Then the change size (commits, files, new config keys: a warning, never a failure) and the capabilities the diff touches: the list of the
// capability review of docs/release.md.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const plug = 'plugins/lean-agent'
const ALLOWED = { name: 'McMadsen', email: 'mcmadsen@users.noreply.github.com' }
const MAX_COMMITS = 15
const MAX_NEW_KEYS = 5

const args = process.argv.slice(2)
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined }
const skip = new Set((opt('--skip') ?? '').split(',').filter(Boolean))
const quiet = args.includes('--quiet')

const run = (cmd, argv, o = {}) => {
  const r = spawnSync(cmd, argv, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...o })
  return { code: r.status ?? 1, out: r.stdout ?? '', err: r.stderr ?? '', missing: r.error?.code === 'ENOENT' }
}
const git = argv => run('git', argv)
const read = p => readFileSync(join(root, p), 'utf8')
const json = p => JSON.parse(read(p))

// ---- the version and the previous tag ----
const version = json(`${plug}/.claude-plugin/plugin.json`).version
const prevTag = (() => {
  if (opt('--base')) return opt('--base')
  // like the release workflow: the newest v* tag that is an ancestor of HEAD and is not this version's own
  const tags = git(['tag', '--list', 'v[0-9]*', '--sort=-v:refname']).out.split('\n').filter(t => t && t !== `v${version}`)
  return tags.find(t => git(['merge-base', '--is-ancestor', t, 'HEAD']).code === 0)
})()
// a pull request run checks out a merge commit the CI made: the range ends at the pull request's own head
const tip = process.env.GITHUB_EVENT_NAME === 'pull_request' && git(['rev-parse', '-q', '--verify', 'HEAD^2']).code === 0 ? 'HEAD^2' : 'HEAD'
const range = prevTag ? `${prevTag}..${tip}` : null

const results = []
const add = (id, name, status, detail = '') => results.push({ id, name, status, detail })
const item = (id, name, fn) => {
  if (skip.has(id)) return add(id, name, 'SKIP', 'skipped by --skip')
  try { const r = fn(); add(id, name, r.warn ? 'WARN' : r.ok ? 'PASS' : 'FAIL', r.detail ?? '') } catch (e) { add(id, name, 'FAIL', `the check itself failed: ${e.message}`) }
}

// ---- versions ----
item('versions', 'version equal in the four places', () => {
  const market = json('.claude-plugin/marketplace.json')
  const mv = (market.plugins ?? []).filter(p => p.name === 'lean-agent').map(p => p.version)
  const pane = /export const VERSION = '([^']+)'/.exec(read(`${plug}/hooks/pane.tsx`))?.[1]
  const paneTest = [...read(`${plug}/hooks/pane.test.tsx`).matchAll(/\/(\d+(?:\\\.\d+){2})\//g)].map(m => m[1].replace(/\\\./g, '.'))
  const seen = { 'plugin.json': version, 'marketplace.json': mv.join(',') || 'none', 'pane.tsx VERSION': pane ?? 'none', 'pane.test.tsx': [...new Set(paneTest)].join(',') || 'none' }
  const bad = Object.entries(seen).filter(([, v]) => v !== version)
  return { ok: !bad.length, detail: bad.length ? `plugin.json says ${version}; ` + bad.map(([k, v]) => `${k}: ${v}`).join('; ') : version }
})

// ---- the CHANGELOG section ----
const changelogSection = () => {
  const lines = read('CHANGELOG.md').split('\n')
  const at = lines.findIndex(l => new RegExp(`^##\\s+v?${version.replace(/\./g, '\\.')}(\\s|$)`).test(l))
  if (at < 0) return null
  const end = lines.findIndex((l, i) => i > at && /^##\s/.test(l))
  return lines.slice(at + 1, end < 0 ? undefined : end)
}
item('changelog', 'CHANGELOG section with Added / Changed / Fixed content', () => {
  const sec = changelogSection()
  if (!sec) return { ok: false, detail: `no "## ${version}" section` }
  const parts = []
  for (const l of sec) {
    if (/^###\s/.test(l)) parts.push({ head: l.replace(/^###\s+/, ''), body: [] })
    else if (parts.length && l.trim()) parts[parts.length - 1].body.push(l)
  }
  if (!parts.length) return { ok: false, detail: `"## ${version}" has no "### ..." part` }
  const empty = parts.filter(p => !p.body.length).map(p => p.head)
  if (empty.length) return { ok: false, detail: `empty part(s): ${empty.join('; ')}` }
  if (!parts.some(p => /\b(added|changed|fixed|fix|removed)\b/i.test(p.head))) return { ok: false, detail: 'no part is named Added, Changed, Fixed or Removed (e.g. "### Fixed: ...")' }
  return { ok: true, detail: `${parts.length} part(s): ${parts.map(p => p.head.split(':')[0]).join(', ')}` }
})

// ---- README size ----
item('readme-size', 'README.md under its size cap', () => {
  const cap = Number(/readme_bytes"\s+-le\s+(\d+)/.exec(read(`${plug}/hooks/skills-contract.test.sh`))?.[1] ?? 122880)
  const size = Buffer.byteLength(read('README.md'))
  return { ok: size <= cap, detail: `${size} of ${cap} bytes` }
})

// ---- scripts that already exist ----
const script = (id, name, file, argv = []) => item(id, name, () => {
  const r = run(process.execPath, [join(root, file), ...argv])
  const tail = (r.out + r.err).trim().split('\n').slice(-6).join(' | ').slice(0, 400)
  return { ok: r.code === 0, detail: r.code === 0 ? tail.split(' | ').pop() : tail }
})
script('doc-links', 'docs links resolve', 'scripts/check-doc-links.mjs', ['--quiet'])
script('config-table', 'config registry matches the hooks and docs/config.md', 'scripts/config-table.mjs', ['--check'])

// ---- claude plugin validate: no warning except the icon one ----
item('plugin-validate', 'claude plugin validate: zero warnings but the icon one', () => {
  const r = run('claude', ['plugin', 'validate', plug])
  if (r.missing) return { ok: false, detail: 'the claude command is not installed (npm i -g @anthropic-ai/claude-code); --skip plugin-validate to leave it out' }
  const lines = (r.out + '\n' + r.err).split('\n')
  const warnings = []
  let kind = null
  for (const l of lines) {
    if (/^\S*\s*Found \d+ (plugin directory )?warning/.test(l)) kind = /plugin directory/.test(l) ? 'directory' : 'plugin'
    else if (/^(About these checks|Provides|Hosts |Plugin directory checks|Validating|These plugin|The directory|[√✔]|[✖✘×])/.test(l)) kind = null
    else if (kind && /^ {2}> /.test(l)) { if (kind === 'plugin' || !/\(ICON_MISSING\)/.test(l)) warnings.push(l.trim().replace(/^> /, '')) }
    if (/error TS\d+/.test(l) && !warnings.some(w => l.includes(w.slice(0, 60)))) warnings.push(l.trim().replace(/^> /, ''))
  }
  const passed = /Validation passed/.test(r.out) && !/Validation failed/.test(r.out)
  if (r.code !== 0 || !passed) return { ok: false, detail: `validation failed (exit ${r.code}): ${(r.out + r.err).trim().split('\n').slice(-3).join(' | ').slice(0, 300)}` }
  if (warnings.length) return { ok: false, detail: `${warnings.length} warning(s): ${warnings.slice(0, 3).join(' | ').slice(0, 400)}` }
  return { ok: true, detail: 'passed, only the known icon warning' }
})

// ---- the privacy grep ----
const readPatterns = () => {
  const out = []
  for (const raw of read('scripts/privacy-patterns.txt').split('\n')) {
    const l = raw.trim()
    if (!l || l.startsWith('#')) continue
    const m = /^(.+?)\s+::\s+(.+)$/.exec(l)
    if (!m) throw new Error(`scripts/privacy-patterns.txt: not "label :: regex": ${l.slice(0, 60)}`)
    out.push({ label: m[1], re: new RegExp(m[2], 'i'), local: false })
  }
  const localFile = join(homedir(), '.lean-agent', 'privacy-local.txt')
  let n = 0
  if (existsSync(localFile)) {
    for (const raw of readFileSync(localFile, 'utf8').split('\n')) {
      const l = raw.trim()
      if (!l || l.startsWith('#')) continue
      n++
      const src = l.startsWith('re:') ? l.slice(3) : l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      out.push({ label: `local rule ${n}`, re: new RegExp(src, 'i'), local: true })
    }
  }
  return { patterns: out, local: n, localFile: existsSync(localFile) }
}
// the lines a range adds: file, line number, text (a commit message line has file "commit <sha>")
const addedLines = () => {
  const found = []
  // the same end as the commit range (a pull request run: the pull request's head); on a branch also what is not committed yet
  const d = git(['-c', 'core.quotepath=false', 'diff', '-U0', '--no-color', '--no-ext-diff', prevTag, ...(tip === 'HEAD' ? [] : [tip]), '--', '.', ':(exclude)scripts/privacy-patterns.txt'])
  let file = ''
  let ln = 0
  let header = false // between "diff --git" and the first "@@": the only place a "+++ " line is a file name, not an added line
  for (const l of d.out.split('\n')) {
    if (l.startsWith('diff --git ')) header = true
    else if (header && l.startsWith('+++ ')) file = l.slice(4).replace(/^"?b\//, '').replace(/"$/, '')
    else if (l.startsWith('@@')) { header = false; ln = Number(/\+(\d+)/.exec(l)?.[1] ?? 0) - 1 }
    else if (!header && l.startsWith('+')) { ln++; found.push({ file, line: ln, text: l.slice(1) }) }
  }
  // a new file not added to git yet is part of what the release adds too (text files up to 1 MB)
  for (const f of tip === 'HEAD' ? git(['ls-files', '--others', '--exclude-standard']).out.split('\n').filter(f => f && f !== 'scripts/privacy-patterns.txt') : []) {
    try { const t = read(f); if (t.length < 1_000_000 && !t.includes('\0')) t.split('\n').forEach((text, i) => found.push({ file: f, line: i + 1, text })) } catch {}
  }
  const log = git(['log', '--format=@@%h%n%B', range])
  let sha = ''
  for (const l of log.out.split('\n')) { if (l.startsWith('@@')) sha = l.slice(2); else if (l.trim()) found.push({ file: `commit ${sha}`, line: 0, text: l }) }
  return found
}
item('privacy', 'privacy grep over the diff and commit messages', () => {
  if (!prevTag) return { ok: true, warn: true, detail: 'no previous tag reachable from HEAD: NOT compared (fetch the tags: git fetch --tags --unshallow)' }
  const { patterns, local, localFile } = readPatterns()
  const hits = []
  for (const a of addedLines()) {
    for (const p of patterns) {
      const m = p.re.exec(a.text)
      if (m) hits.push(`${a.file}${a.line ? ':' + a.line : ''} [${p.label}]${p.local ? '' : ' ' + JSON.stringify(m[0].slice(0, 60))}`) // a local rule's match is never printed
    }
  }
  const scope = `${patterns.length - local} pattern(s)${localFile ? `, ${local} local` : ', no ~/.lean-agent/privacy-local.txt'}`
  if (hits.length) return { ok: false, detail: `${hits.length} hit(s) (${scope}): ${hits.slice(0, 5).join('; ')}${hits.length > 5 ? '; ...' : ''}` }
  return { ok: true, detail: `since ${prevTag}, ${scope}` }
})

// ---- identity and trailers ----
item('identity', 'commit author, committer and no trailers', () => {
  if (!prevTag) return { ok: true, warn: true, detail: 'no previous tag reachable from HEAD: NOT compared (fetch the tags: git fetch --tags --unshallow)' }
  const log = git(['log', '--no-merges', '--format=%h%x1f%an%x1f%ae%x1f%cn%x1f%ce%x1f%B%x1e', range])
  const bad = []
  let n = 0
  for (const rec of log.out.split('\x1e')) {
    if (!rec.trim()) continue
    n++
    const [sha, an, ae, cn, ce, body] = rec.trim().split('\x1f')
    const who = (nm, em) => nm === ALLOWED.name && em === ALLOWED.email
    if (!who(an, ae)) bad.push(`${sha}: author is not ${ALLOWED.name}`)
    if (!who(cn, ce) && !(cn === 'GitHub' && ce === 'noreply@github.com')) bad.push(`${sha}: committer is not ${ALLOWED.name}`)
    if (/^\s*(co-authored-by|claude-session)\s*:/im.test(body) || /generated with .*claude|claude\.ai\/code\/session/i.test(body)) bad.push(`${sha}: trailer (Co-Authored-By / Claude-Session / Generated with)`)
  }
  return { ok: !bad.length, detail: bad.length ? `${bad.length}: ${bad.slice(0, 4).join('; ')}` : `${n} commit(s) since ${prevTag}` }
})

// ---- the capability registry ----
script('capabilities', 'capability registry: checks exist, files current', 'scripts/capabilities.mjs')
item('removed-caps', 'a removed capability is named in the CHANGELOG', () => {
  if (!prevTag) return { ok: true, warn: true, detail: 'no previous tag reachable from HEAD: NOT compared' }
  const was = git(['show', `${prevTag}:${plug}/capabilities.json`])
  if (was.code !== 0) return { ok: true, detail: `${prevTag} has no registry yet` }
  const before = JSON.parse(was.out).capabilities.map(c => c.id)
  const now = new Set(json(`${plug}/capabilities.json`).capabilities.map(c => c.id))
  const gone = before.filter(id => !now.has(id))
  const text = (changelogSection() ?? []).join('\n')
  const unnamed = gone.filter(id => !new RegExp(`(Removed|Renamed) capability:\\s*\`?${id}\`?(\\s|$|,|\\.)`).test(text))
  return { ok: !unnamed.length, detail: unnamed.length ? `gone and not named ("Removed capability: <id>"): ${unnamed.join(', ')}` : gone.length ? `${gone.length} removed, all named` : 'none removed' }
})

// ---- print ----
const order = ['versions', 'changelog', 'readme-size', 'doc-links', 'config-table', 'plugin-validate', 'privacy', 'identity', 'capabilities', 'removed-caps']
results.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
const w = Math.max(...results.map(r => r.name.length))
console.log(`release-check ${version}${prevTag ? ` (since ${prevTag})` : ' (no previous tag reachable: diff-based items are not compared)'}\n`)
for (const r of results) console.log(`${r.status.padEnd(5)} ${r.name.padEnd(w)}  ${quiet && r.status === 'PASS' ? '' : r.detail}`.trimEnd())

// change size and the capability review list
if (prevTag) {
  const commits = Number(git(['rev-list', '--count', range]).out.trim()) || 0
  const files = git(['diff', '--name-only', prevTag, tip]).out.split('\n').filter(Boolean)
  const keys = txt => new Set([...txt.matchAll(/\bmk\('([^']+)'/g)].map(m => m[1]))
  const oldKeys = keys(git(['show', `${prevTag}:${plug}/hooks/configkeys.ts`]).out)
  const newKeys = [...keys(read(`${plug}/hooks/configkeys.ts`))].filter(k => !oldKeys.has(k))
  console.log(`\nchange size since ${prevTag}: ${commits} commit(s), ${files.length} changed file(s), ${newKeys.length} new config key(s)${newKeys.length ? ': ' + newKeys.join(', ') : ''}`)
  if (commits > MAX_COMMITS || newKeys.length > MAX_NEW_KEYS) console.log(`WARN  big release (more than ${MAX_COMMITS} commits or ${MAX_NEW_KEYS} new keys): split it or list the capability checks you ran by hand`)
  try {
    const caps = json(`${plug}/capabilities.json`).capabilities
    const repoPath = o => (existsSync(join(root, plug, o)) ? `${plug}/${o}` : o) // an owner is relative to the plugin folder or to the repo root
    const touched = caps.filter(c => c.owner.some(o => files.includes(repoPath(o))))
    console.log(`\ncapability review: ${touched.length} of ${caps.length} capabilities have an owner file in this diff (docs/release.md: name each with its checks)`)
    for (const c of touched) console.log(`  ${c.severity === 'must' ? 'MUST  ' : 'should'} ${c.id} [${c.area}]: ${c.checks.map(k => (k.kind === 'spec' ? k.file : k.kind === 'selftest' ? `selftest ${k.id}` : 'manual')).filter((v, i, a) => a.indexOf(v) === i).join(', ')}`)
    const manual = touched.filter(c => c.checks.some(k => k.kind === 'manual'))
    for (const c of manual) console.log(`  by hand (${c.id}): ${c.checks.find(k => k.kind === 'manual').steps}`)
  } catch {}
}

const failed = results.filter(r => r.status === 'FAIL')
console.log(`\n${failed.length ? `FAIL: ${failed.length} item(s): ${failed.map(r => r.id).join(', ')}` : 'PASS: every item'}`)
process.exit(failed.length ? 1 : 0)
