#!/usr/bin/env node
// Print the byte size of each heading section of a Markdown file (default README.md), largest first with --sort.
//   node scripts/readme-sizes.mjs [file] [--sort] [--level N]   (N: only headings up to that level, default 6)
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const sort = args.includes('--sort')
const li = args.indexOf('--level')
const maxLevel = li >= 0 ? Number(args[li + 1]) : 6
const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--level') ?? join(root, 'README.md')
const text = readFileSync(file, 'utf8')
const lines = text.split('\n')
const sections = []
let cur = { title: '(top)', level: 0, line: 1, bytes: 0 }
let fence = false
lines.forEach((ln, i) => {
  if (/^\s*(```|~~~)/.test(ln)) fence = !fence
  const m = !fence && /^(#{1,6})\s+(.*)$/.exec(ln)
  if (m && m[1].length <= maxLevel) {
    sections.push(cur)
    cur = { title: m[2], level: m[1].length, line: i + 1, bytes: 0 }
  }
  cur.bytes += Buffer.byteLength(ln + '\n')
})
sections.push(cur)
const list = sort ? [...sections].sort((a, b) => b.bytes - a.bytes) : sections
for (const s of list) console.log(`${String(s.bytes).padStart(7)}  L${String(s.line).padEnd(5)} ${'#'.repeat(s.level || 1)} ${s.title}`)
console.log(`${String(Buffer.byteLength(text)).padStart(7)}  total`)
