#!/usr/bin/env node
// The built-in Azure DevOps helpers (docs/ado-helpers.md, skills/ado). A thread runs it through lean_run:
//   node <plugin>/scripts/ado.mjs threads --pr <n|url> [--all] [--status active] [--thread <id>]
//   node <plugin>/scripts/ado.mjs builds --ids <id,id> [--minutes n]
//   node <plugin>/scripts/ado.mjs pr --pr <n|url> [--minutes n]
// Exit 0 done and good, 1 done with a failure (a build failed, the PR was abandoned or is blocked), 2 refused / not read, 3 still pending.
// READS only: every call is `az rest --method get` with the Azure DevOps resource, the user's own Entra login (no PAT; az holds the token, it is never
// seen, printed, logged or stored here). The project is the thread's own: LEAN_AGENT_THREAD (set by lean_run) -> its project -> that folder's origin;
// without it, the origin of the working folder. Anything named with --org/--project/--repo or a PR link must be that project (ado-core.mjs checkTarget).
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { ADO_RESOURCE, parseOrigin, run, scrub } from './ado-core.mjs'

const home = process.env.HOME || homedir()
const lean = `${home}/.lean-agent`
const readJson = f => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'))
  } catch {
    return null
  }
}
const exec = (argv, timeout = 60_000) =>
  new Promise(resolve => execFile(argv[0], argv.slice(1), { timeout, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, AZURE_CORE_NO_COLOR: 'true', AZURE_CORE_ONLY_SHOW_ERRORS: 'true' } }, (err, stdout, stderr) => resolve({ ok: !err, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') || String(err?.message ?? '') })))

async function origin(dir) {
  const r = await exec(['git', '-C', dir, 'remote', 'get-url', 'origin'], 15_000)
  return r.ok ? parseOrigin(r.stdout.trim()) : null
}
async function allowed() {
  const thread = process.env.LEAN_AGENT_THREAD ?? ''
  if (/^t\d{1,6}$/.test(thread)) {
    const project = readJson(`${lean}/threads/${thread}/thread.json`)?.project
    const path = typeof project === 'string' ? readJson(`${lean}/projects.json`)?.[project]?.path : undefined
    return typeof path === 'string' && path.startsWith('/') ? origin(path) : null // a thread with no registered project folder reads nothing
  }
  return origin(process.cwd())
}
const cfgOf = () => {
  const c = readJson(`${lean}/config.json`) ?? {}
  const pick = k => (c?.ado && typeof c.ado === 'object' && c.ado[k] !== undefined ? c.ado[k] : c?.[`ado.${k}`])
  return { waitMinutes: pick('waitMinutes'), waitMaxMinutes: pick('waitMaxMinutes') }
}
const io = {
  now: () => Date.now(),
  sleep: ms => new Promise(r => setTimeout(r, ms)),
  get: async url => {
    const r = await exec(['az', 'rest', '--method', 'get', '--url', url, '--resource', ADO_RESOURCE, '--output', 'json'])
    if (!r.ok) {
      const login = /az login|AADSTS|expired|credentials|\b40[13]\b|TF400813|Unauthorized|Forbidden/i.test(r.stderr)
      const noAz = /ENOENT/.test(r.stderr)
      throw Object.assign(new Error(login ? `no Azure DevOps login (${scrub(r.stderr).trim().slice(0, 120)}): az login` : noAz ? 'az is not installed or not on PATH' : scrub(r.stderr).trim().slice(0, 200)), { fatal: login || noAz })
    }
    try {
      return JSON.parse(r.stdout)
    } catch {
      // a 203 with the sign-in page (HTML) is what a missing or expired login looks like: no wait helps
      throw Object.assign(new Error('the answer was not JSON (a sign-in page?): no Azure DevOps login: az login'), { fatal: true })
    }
  },
}
const out = await run(io, process.argv.slice(2), { allowed: await allowed(), cfg: cfgOf() })
process.stdout.write(`${scrub(out.text)}\n`)
process.exit(out.code)
