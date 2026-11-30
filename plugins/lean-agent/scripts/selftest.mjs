#!/usr/bin/env node
// lean-agent's runtime selftest from a terminal: the checks that need no mod (login, plugin installed / enabled / version, forge login, disk, the
// diagnose verdict). The rest need the running mod and show as SKIP here: type "run the selftest" in the desk (lean_doctor selftest) for the full list.
//   node <plugin root>/scripts/selftest.mjs [--json]
// The FIRST line is the summary; then every FAIL / SKIP with its next step. Exit code 1 when a check failed. Read-only: it changes nothing and
// writes no file (~/.lean-agent/selftest.json is the mod's: a partial run here must not stand in for the full one). No model is called.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { IDS, MOD_ONLY, plainChecks, renderItems, runChecks, skip } from './selftest-core.mjs'

export function nodeIo() {
  return {
    read: p => {
      try {
        return readFileSync(p, 'utf8')
      } catch {
        return null
      }
    },
    exists: p => existsSync(p),
    // { code, stdout, stderr }, or null when the program is not installed
    run: (argv, ms = 10_000, cwd) => {
      try {
        const stdout = execFileSync(argv[0], argv.slice(1), { encoding: 'utf8', timeout: ms, stdio: ['ignore', 'pipe', 'pipe'], ...(cwd && existsSync(cwd) ? { cwd } : {}) })
        return { code: 0, stdout, stderr: '' }
      } catch (e) {
        if (e && e.code === 'ENOENT') return null
        return { code: typeof e?.status === 'number' ? e.status : 1, stdout: String(e?.stdout ?? ''), stderr: String(e?.stderr ?? e?.message ?? '') }
      }
    },
  }
}

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

export async function selftest(o = {}) {
  const home = o.home ?? process.env.HOME ?? homedir()
  let version = ''
  try {
    version = JSON.parse(readFileSync(join(root, '.claude-plugin', 'plugin.json'), 'utf8')).version ?? ''
  } catch {
    /* a copy without a manifest: the version is not compared */
  }
  const ctx = { io: o.io ?? nodeIo(), home, root, version, deskDir: join(home, 'lean-agent-desk'), now: Date.now() }
  const ran = await runChecks(plainChecks(ctx))
  const items = [...ran, ...MOD_ONLY.map(id => ({ id, ...skip('needs the running mod', 'type "run the selftest" in the desk'), ms: 0 }))]
  return { version, items }
}

// --check-ids: selftest-ids.json (the ids the capabilities registry may name) is exactly the ids of the checks; run by hooks/skills-contract.test.sh
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href && process.argv.includes('--check-ids')) {
  const listed = JSON.parse(readFileSync(join(root, 'selftest-ids.json'), 'utf8')).ids ?? []
  const same = JSON.stringify([...listed].sort()) === JSON.stringify([...IDS].sort())
  if (!same) console.error(`selftest-ids.json differs from the check ids of scripts/selftest-core.mjs: file ${[...listed].sort().join(',')} | code ${[...IDS].sort().join(',')}`)
  process.exit(same ? 0 : 1)
}
if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const r = await selftest()
  console.log(process.argv.includes('--json') ? JSON.stringify(r, null, 2) : renderItems(r.items, process.argv.includes('--all')).join('\n'))
  process.exitCode = r.items.some(i => i.status === 'FAIL') ? 1 : 0
}
