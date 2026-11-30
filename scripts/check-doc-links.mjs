#!/usr/bin/env node
// Every relative link of README.md and docs/**/*.md must resolve: the target file exists and, when the link has an #anchor, a heading of
// that file has it (GitHub's slug). Run by plugins/lean-agent/hooks/skills-contract.test.sh; exit 1 lists the broken ones.
//   node scripts/check-doc-links.mjs [--quiet]
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function walk(dir) {
  return readdirSync(dir).flatMap(n => {
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.md') ? [p] : []
  })
}

// the text without fenced code blocks and inline code (links inside code are examples, not links)
const prose = (text, keepInline = false) => {
  let fence = false
  return text
    .split('\n')
    .map(l => {
      if (/^\s*(```|~~~)/.test(l)) { fence = !fence; return '' }
      return fence ? '' : keepInline ? l : l.replace(/`[^`]*`/g, m => ' '.repeat(m.length))
    })
    .join('\n')
}

const slugs = new Map()
function anchorsOf(file) {
  if (slugs.has(file)) return slugs.get(file)
  const seen = new Map()
  const set = new Set()
  for (const l of prose(readFileSync(file, 'utf8'), true).split('\n')) {
    const m = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(l)
    if (!m) continue
    // the heading text without link syntax and markup, as GitHub renders it
    const t = m[1].replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_]{1,2}([^*_]+)[*_]{1,2}/g, '$1')
    const base = t.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-')
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    set.add(n ? `${base}-${n}` : base)
  }
  slugs.set(file, set)
  return set
}

const files = [join(root, 'README.md'), ...walk(join(root, 'docs'))]
const broken = []
let links = 0
for (const file of files) {
  const text = prose(readFileSync(file, 'utf8'))
  const re = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
  for (const m of text.matchAll(re)) {
    const href = m[1]
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) continue // http(s), mailto, ...
    links++
    const line = text.slice(0, m.index).split('\n').length
    const [pathPart, anchor] = href.split('#')
    const target = pathPart ? resolve(dirname(file), decodeURIComponent(pathPart)) : file
    const at = `${relative(root, file)}:${line}: (${href})`
    if (!target.startsWith(root)) { broken.push(`${at} leaves the repository`); continue }
    if (!existsSync(target)) { broken.push(`${at} no such file`); continue }
    if (anchor && target.endsWith('.md') && statSync(target).isFile() && !anchorsOf(target).has(decodeURIComponent(anchor).toLowerCase())) broken.push(`${at} no heading "#${anchor}" in ${relative(root, target)}`)
  }
}
if (broken.length) {
  console.error(`doc links: ${broken.length} broken of ${links}\n- ${broken.join('\n- ')}`)
  process.exit(1)
}
if (!process.argv.includes('--quiet')) console.log(`doc links ok: ${links} relative links in ${files.length} files`)
