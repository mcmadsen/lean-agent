// A node host for the job scripts (scripts/job.mjs): the same shape the mod hands its helpers (hooks/state.ts Host), over node's own fs and child_process, so
// the analysis code of the mod runs in a detached process without the mod. Store: a small JSON file under ~/.lean-agent/jobs/store.json (the mod's own
// store is not reachable from here; the job only reads and writes keys of its own).
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync, lstatSync, realpathSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'

export function nodeHost(home) {
  const storeFile = `${home}/.lean-agent/jobs/store.json`
  const loadStore = () => {
    try {
      return JSON.parse(readFileSync(storeFile, 'utf8'))
    } catch {
      return {}
    }
  }
  return {
    fs: {
      read: async p => readFileSync(p, 'utf8'),
      write: async (p, t) => {
        mkdirSync(dirname(p), { recursive: true })
        writeFileSync(p, t)
      },
      exists: async p => existsSync(p),
      list: async p => readdirSync(p ?? '.', { withFileTypes: true }).map(d => ({ name: d.name, kind: d.isDirectory() ? 'dir' : d.isSymbolicLink() ? 'link' : 'file' })),
      stat: async (p, o) => {
        const s = statSync(p)
        let real = p
        if (o?.resolve) real = realpathSync(p)
        return { kind: s.isDirectory() ? 'dir' : 'file', size: s.size, mtimeMs: s.mtimeMs, isLink: lstatSync(p).isSymbolicLink(), realPath: real }
      },
    },
    process: {
      // never throws on a non-zero exit; a spawn error (command missing, folder gone) rejects, as the mod's runner does
      run: (argv, init = {}) =>
        new Promise((resolve, reject) => {
          const [cmd, ...args] = argv
          const child = spawn(cmd, args, { cwd: init.cwd || home, env: { ...process.env, ...(init.env || {}) }, stdio: ['pipe', 'pipe', 'pipe'] })
          let out = ''
          let err = ''
          let done = false
          const end = (fn, v) => {
            if (done) return
            done = true
            clearTimeout(timer)
            fn(v)
          }
          const timer = init.timeoutMs ? setTimeout(() => { child.kill('SIGKILL'); end(resolve, { exitCode: 124, stdout: out, stderr: `${err}timed out after ${init.timeoutMs} ms` }) }, init.timeoutMs) : undefined
          child.stdout.on('data', d => { if (out.length < 8_000_000) out += d })
          child.stderr.on('data', d => { if (err.length < 1_000_000) err += d })
          child.on('error', e => end(reject, e))
          child.on('close', code => end(resolve, { exitCode: code ?? 1, stdout: out, stderr: err }))
          child.stdin.on('error', () => undefined)
          child.stdin.end(typeof init.stdin === 'string' ? init.stdin : undefined)
        }),
    },
    env: { get: async n => (n === 'HOME' ? home : process.env[n]) },
    clock: { now: async () => Date.now(), sleep: ms => new Promise(r => setTimeout(r, ms)) },
    store: {
      get: async k => loadStore()[k],
      set: async (k, v) => {
        mkdirSync(dirname(storeFile), { recursive: true })
        const tmp = `${storeFile}.${process.pid}.tmp` // (1.0.66: jobs run side by side: read again, write a temp file, rename)
        writeFileSync(tmp, JSON.stringify({ ...loadStore(), [k]: v }))
        renameSync(tmp, storeFile)
      },
    },
  }
}
