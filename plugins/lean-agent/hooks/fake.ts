// @ts-nocheck
// A fake host for the specs: an in-memory file system and a scripted process table, answering the engine's
// ops beneath the plugin. Not used by the mod itself.
export type Call = { argv: string[]; cwd?: string; stdin?: string; env?: Record<string, string>; timeoutMs?: number }

export function fakeHost(on: any, opts: { home?: string; orchestrate?: boolean } = {}) {
  const home = opts.home ?? '/h'
  const files = new Map<string, string>()
  const links = new Map<string, string>()
  const calls: Call[] = []
  const writes: string[] = []
  const git = { handler: (_a: string[], _c: Call): { exitCode: number; stdout: string; stderr?: string } => ({ exitCode: 1, stdout: '' }) }
  const gh = { handler: (_a: string[], _c: Call): { exitCode: number; stdout: string; stderr?: string } => ({ exitCode: 127, stdout: '', stderr: 'gh: command not found' }) }
  const os = { name: 'Darwin' } // what `uname` answers
  const app = { running: true, pgrep: null as null | ((a: string[]) => any) } // is the Claude app running (pgrep)
  const opener = { handler: (_a: string[], _c: Call): { exitCode: number; stdout: string; stderr?: string } => ({ exitCode: 0, stdout: '' }) } // the system opener (open, xdg-open, rundll32): opens a URL
  const claude = { handler: (_a: string[], _c: Call): { exitCode: number; stdout: string; stderr?: string } => ({ exitCode: 0, stdout: '' }) }
  const res = (p: string): string => { for (const [k, v] of links) if (p === k || p.startsWith(k + '/')) return v + p.slice(k.length); return p } // a symlink anywhere in the path, as the OS follows it
  const mtimes = new Map<string, number>() // modified time (ms) per path, for stat and list (default 0)
  const devices = new Map<string, number>() // device number per path prefix (default 1), for `stat -c %d`
  const du = new Map<string, number>() // KB per path, for `du -sk` (default 0)
  const gzBad = new Set<string>() // .gz files that fail `gzip -t`
  const perms = new Map<string, { uid: number; mode: number }>() // owner and mode per file (default: uid 501 = what `id -u` answers, mode 600); chmod changes it
  const sleeper = { on: false, hook: null as null | ((argv: string[]) => Promise<void> | void) } // hook: runs while a `sleep` process "runs" (a spec's other session writing its file)
  const exec = { handler: null as null | ((argv: string[], c: Call) => { exitCode: number; stdout: string; stderr?: string }) } // any other command (a user's mcp-env command)
  const noWrite = new Set<string>() // folders a `cp` may not write into (read-only)
  const made = new Set<string>() // folders a `mkdir` made (a folder alone has no file in `files`)
  const dirs = () => {
    const d = new Set<string>(['/', ...made])
    for (const k of [...files.keys(), ...links.values()]) for (let i = k.indexOf('/', 1); i > 0; i = k.indexOf('/', i + 1)) d.add(k.slice(0, i))
    return d
  }

  const agentsOff = { on: false } // a spec's switch: the snapshot refresh never finishes (the real one may take seconds)
  const strict = { on: false, sessionGone: false }
  const store = new Map<string, unknown>()
  const clock = { t: 1_000_000 }
  const ok = (stdout = '') => ({ exitCode: 0, stdout, stderr: '' })
  const impl = {
    env: (name: string) => (name === 'HOME' ? home : name === 'LEAN_ORCHESTRATE' && !opts.orchestrate ? '0' : undefined), // the execution model (orchestrate.ts) is off in specs unless one opts in
    read: (path: string) => { const t = files.get(res(path)); if (t === undefined) throw new Error('ENOENT ' + path); return t },
    write: (path: string, text: string) => { writes.push(path); files.set(path, text) },
    exists: (path: string) => files.has(res(path)) || dirs().has(res(path)),
    stat: (path: string) => {
      const p = res(path)
      if (!files.has(p) && !dirs().has(p) && !links.has(path)) throw new Error('ENOENT ' + path)
      return { kind: files.has(p) ? 'file' : 'dir', size: files.has(p) ? new TextEncoder().encode(files.get(p)!).length : 0, mtimeMs: mtimes.get(p) ?? mtimes.get(path) ?? 0, isLink: links.has(path), realPath: p }
    },
    list: (path: string) => {
      const base = res(path).replace(/\/$/, '') + '/'
      const names = new Map<string, string>()
      for (const k of files.keys()) if (k.startsWith(base)) { const rest = k.slice(base.length); names.set(rest.split('/')[0], rest.includes('/') ? 'dir' : 'file') }
      return [...names].map(([name, kind]) => ({ name, kind, size: kind === 'file' ? files.get(base + name)!.length : 0, mtimeMs: mtimes.get(base + name) ?? 0, isLink: links.has(base + name) }))
    },
    run: (argv: readonly string[], init?: any) => {
      const call: Call = { argv: [...argv], cwd: init?.cwd, stdin: init?.stdin, env: init?.env, timeoutMs: init?.timeoutMs }
      calls.push(call)
      // opt-in (strict.on): a spawn whose cwd does not exist rejects with ENOENT naming the command, as Node does; with no cwd the
      // session's own folder is used, and strict.sessionGone says that folder vanished (a removed worktree the thread had cd'ed into)
      if (strict.on && (init?.cwd !== undefined ? !impl.exists(init.cwd) : strict.sessionGone)) throw new Error(`spawn failed: posix_spawn '${argv[0]}' ENOENT`)
      const [c, ...rest] = argv
      const a = c === 'mv' ? rest.filter(y => !y.startsWith('-')) : rest
      if (c === 'mv') { const s = files.get(a[0]); if (s === undefined) { const ks = [...files.keys()].filter(k => k.startsWith(a[0] + '/')); if (!ks.length) return { exitCode: 1, stdout: '', stderr: 'no such file' }; for (const k of ks) { files.set(a[1] + k.slice(a[0].length), files.get(k)!); files.delete(k) } return ok() } files.set(a[1], s); files.delete(a[0]); return ok() }
      // the detached refresh of the agents snapshot (agentsnap.ts): the real one lists in the background; here the listing "finishes" at once, from the same `claude agents` handler
      if (c === 'sh' && rest[0] === '-c' && String(rest[1]).includes('lean-agents-refresh') && rest[3]) {
        if (agentsOff.on) return ok()
        const lc: Call = { argv: ['claude', 'agents', '--json', '--all'] }
        calls.push(lc)
        const r = claude.handler(['agents', '--json', '--all'], lc)
        if (r.exitCode === 0) { files.set(rest[3], `{"at":${clock.t},"rows":${r.stdout || '[]'}}`); mtimes.set(rest[3], clock.t) }
        else { files.set(rest[3], `{"at":${clock.t},"exit":${r.exitCode}}`); mtimes.set(rest[3], clock.t) } // (a failed listing is recorded as such: the rows of an earlier one are gone)
        return ok()
      }
      if (c === 'sh' && rest[0] === '-c' && !exec.handler) return ok() // the detached start of a background job (bgjob-core.mjs startArgv): the call is recorded, nothing runs (a spec runs the job's work itself: jobfake.ts doJob)
      if (c === 'node' && a[0] === '--version' && !exec.handler) return ok('v22.23.4\n') // the node the background jobs use (the doctor row and the selftest check ask; a spec with its own exec handler answers it itself)
      if (c === 'rm') { for (const x of a.filter(y => !y.startsWith('-'))) for (const k of [...files.keys()]) if (k === x || k.startsWith(x + '/')) files.delete(k); return ok() }
      if (c === 'cp' && !exec.handler) { // (a spec with its own exec handler answers cp itself) cp -n SRC DEST: never overwrites (silently skips); a folder in noWrite answers EACCES like a read-only one
        const x = a.filter(y => !y.startsWith('-'))
        const s = files.get(x[0])
        const dir = x[1].slice(0, x[1].lastIndexOf('/'))
        if (s === undefined) return { exitCode: 1, stdout: '', stderr: 'no such file' }
        if (noWrite.has(dir)) return { exitCode: 1, stdout: '', stderr: `cp: cannot create regular file '${x[1]}': Permission denied` }
        if (!files.has(x[1]) || !rest.includes('-n')) files.set(x[1], s) // -n never overwrites (silently skips); without it the file is replaced, as cp does
        return ok()
      }
      if (c === 'mkdir') { for (const x of a.filter(y => !y.startsWith('-'))) made.add(x); return ok() }
      // `sleep` is how the mod waits (pause.ts): off = a host that cannot wait (exit 127, a caller stops waiting); on = it waits, the fake clock moves on by it
      if (c === 'sleep') { if (!sleeper.on) return { exitCode: 127, stdout: '', stderr: 'sleep: not available' }; clock.t += Math.round(Number(a[0]) * 1000); return ok() }
      if (c === 'chmod') { const m = parseInt(a[0], 8); for (const x of a.slice(1)) perms.set(x, { uid: perms.get(x)?.uid ?? 501, mode: Number.isNaN(m) ? 0o600 : m }); return ok() }
      if (c === 'stat' && a[0] === '-c' && a[1] === '%d') { // the device of a path (the cleanup's same-device check): `devices` maps a path (and what is under it) to a device number, default 1
        const p = res(a[2])
        if (!files.has(p) && !dirs().has(p)) return { exitCode: 1, stdout: '', stderr: 'no such file' }
        const hit = [...devices].filter(([k]) => p === k || p.startsWith(k + '/')).sort((x, y) => y[0].length - x[0].length)[0]
        return ok(`${hit ? hit[1] : 1}\n`)
      }
      if (c === 'du' && !exec.handler) { const ps = a.filter(y => !y.startsWith('-')); const kb = ps.map(p => du.get(p) ?? du.get(res(p)) ?? 0); return ok(ps.map((p, i) => `${kb[i]}\t${p}`).join('\n') + (a.includes('-c') ? `\n${kb.reduce((n, x) => n + x, 0)}\ttotal` : '') + '\n') }
      if (c === 'find' && !exec.handler) { // the cleanup's three uses: -delete, `-mtime -N -print -quit` (the first file modified within N days), and the same with a -prune of some names
        const p = res(a[0])
        const under = [...files.keys(), ...dirs()].filter(k => k === p || k.startsWith(p + '/')).sort()
        if (a.includes('-delete')) { for (const k of [...files.keys()]) if (k === p || k.startsWith(p + '/')) files.delete(k); for (const k of [...made]) if (k === p || k.startsWith(p + '/')) made.delete(k); return ok() }
        const pruned: string[] = []
        for (let i = 0; i < a.length; i++) if (a[i] === '-name') pruned.push(a[i + 1])
        const n = Number(/^-(\d+)$/.exec(a[a.indexOf('-mtime') + 1] ?? '')?.[1])
        const hit = under.find(k => !k.slice(p.length).split('/').some(seg => pruned.includes(seg)) && Number.isFinite(n) && clock.t - (mtimes.get(k) ?? 0) < n * 86_400_000)
        return ok(hit ? hit + '\n' : '')
      }
      if (c === 'gzip' && !exec.handler) { // gzip -k -- FILE (keeps FILE, makes FILE.gz) and gzip -t -- FILE.gz
        const f = a.filter(y => !y.startsWith('-')).pop()
        if (a.includes('-t')) return files.has(f) && !gzBad.has(f) ? ok() : { exitCode: 1, stdout: '', stderr: 'not in gzip format' }
        if (!files.has(f)) return { exitCode: 1, stdout: '', stderr: 'no such file' }
        if (files.has(f + '.gz')) return { exitCode: 2, stdout: '', stderr: 'already exists' }
        files.set(f + '.gz', 'GZ' + files.get(f)!.slice(0, Math.max(1, Math.floor(files.get(f)!.length / 10))))
        return ok()
      }
      if (c === 'tail' && a[0] === '-c' && /^\d+$/.test(a[1] ?? '') && !exec.handler) { const t = files.get(a[2]); return t === undefined ? { exitCode: 1, stdout: '', stderr: 'no such file' } : ok(t.slice(Math.max(0, t.length - Number(a[1])))) } // the last N bytes (ASCII in the specs)
      if (c === 'stat') { // GNU form only (a macOS `stat -f` is answered "illegal option", so the BSD try fails like it does on Linux)
        const b = a[0] === '-L' ? a.slice(1) : a // -L follows a symlink: the fake's perms are per real file
        if (b[0] !== '-c') return { exitCode: 1, stdout: '', stderr: 'illegal option' }
        if (!files.has(res(b[2]))) return { exitCode: 1, stdout: '', stderr: 'no such file' }
        const p = perms.get(res(b[2])) ?? perms.get(b[2]) ?? { uid: 501, mode: 0o600 }
        return ok(`${p.uid} ${p.mode.toString(8)}\n`)
      }
      if (c === 'systemctl' || c === 'launchctl') return ok()
      if (c === 'shasum' || c === 'sha256sum') { // of a file argument (its text), else of stdin: a stand-in hash, equal text = equal hash
        const f = a.filter(y => !y.startsWith('-') && y !== '256').pop()
        const body = f !== undefined ? files.get(res(f)) : call.stdin ?? ''
        if (body === undefined) return { exitCode: 1, stdout: '', stderr: 'no such file' }
        let x = 5381
        for (const ch of body) x = ((x * 33) ^ ch.charCodeAt(0)) >>> 0
        return ok(x.toString(16).padStart(8, '0').repeat(8) + `  ${f ?? '-'}`)
      }
      if (c === 'openssl') return ok('ab'.repeat(32))
      if (c === 'pgrep' || c === '/usr/bin/pgrep') { if (app.pgrep) return app.pgrep(a); return app.running ? ok('123') : { exitCode: 1, stdout: '', stderr: '' } }
      if (c === 'id') return ok('501')
      if (c === 'uname') return ok(os.name)
      if (c === 'wc') { const t = files.get(a[a.length - 1]); return t === undefined ? { exitCode: 1, stdout: '', stderr: 'no such file' } : ok(new TextEncoder().encode(t).length + ' ' + a[a.length - 1]) }
      if (c === 'tail' && a[0] === '-c' && /^\+\d+$/.test(a[1] ?? '')) { const t = files.get(a[2]); if (t === undefined) return { exitCode: 1, stdout: '', stderr: 'no such file' }; return ok(new TextDecoder().decode(new TextEncoder().encode(t).subarray(Number(a[1].slice(1)) - 1))) }
      if (c === 'head' && a[0] === '-n' && a[1] === '1') { const t = files.get(a[2]); return t === undefined ? { exitCode: 1, stdout: '', stderr: 'no such file' } : ok(t.split('\n')[0] + '\n') }
      if (c === 'head' && a[0] === '-c' && /^\d+$/.test(a[1] ?? '')) { const t = files.get(a[2]); return t === undefined ? { exitCode: 1, stdout: '', stderr: 'no such file' } : ok(new TextDecoder().decode(new TextEncoder().encode(t).subarray(0, Number(a[1])))) }
      if (c === 'tee') { const p = a[a.length - 1]; files.set(p, (files.get(p) ?? '') + (call.stdin ?? '')); return ok(call.stdin) }
      if (c === 'open' || c === 'xdg-open' || c === 'rundll32') { const r = opener.handler([...argv], call); return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr ?? '' } }
      if (c === 'claude') { const r = claude.handler(a, call); return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr ?? '' } }
      if (c === 'gh' && !exec.handler) { const r = gh.handler(a, call); return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr ?? '' } } // default: not installed (127)
      if (c === 'git') { const r = git.handler(a, call); return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr ?? '' } }
      if (exec.handler) { const r = exec.handler([...argv], call); return { exitCode: r.exitCode, stdout: r.stdout, stderr: r.stderr ?? '' } }
      return { exitCode: 127, stdout: '', stderr: 'unknown ' + c }
    },
  }
  // the mod's helpers take this directly (they never go through the engine)
  const host: any = {
    env: { get: async (n: string) => impl.env(n) },
    fs: { read: async (p: string) => impl.read(p), write: async (p: string, t: string) => impl.write(p, t), exists: async (p: string) => impl.exists(p), list: async (p: string) => impl.list(p), stat: async (p: string) => impl.stat(p) },
    process: { run: async (argv: string[], init?: any) => { const r = impl.run(argv, init); if (argv[0] === 'sleep' && sleeper.on) await sleeper.hook?.(argv); return r } },
    clock: { now: async () => clock.t },
    store: { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => { store.set(k, v) } },
  }
  // and the engine's ops, for specs that go through a registered tool
  // (the engine's host gives the mod only $HOME, so a session spec switches the execution model off through the config file)
  if (on && !opts.orchestrate) files.set(`${home}/.lean-agent/config.json`, '{"lean":{"orchestrate":false}}')
  if (on) {
    on('env.get', (_: any, e: any) => ({ value: impl.env(e.name) }))
    on('fs.read', (_: any, e: any) => ({ value: impl.read(e.path) }))
    on('fs.write', (_: any, e: any) => { impl.write(e.path, e.text); return { value: undefined } })
    on('fs.exists', (_: any, e: any) => ({ value: impl.exists(e.path) }))
    on('fs.stat', (_: any, e: any) => ({ value: impl.stat(e.path) }))
    on('fs.list', (_: any, e: any) => ({ value: impl.list(e.path) }))
    on('process.run', (_: any, e: any) => ({ value: impl.run(e.argv, e.init) }))
  }
  if (on) on('clock.now', () => ({ value: clock.t }))
  return { host, sleeper, store, files, links, mtimes, devices, du, gzBad, calls, writes, noWrite, made, gh, claude, opener, git, app, os, clock, home, perms, exec, strict, agentsOff, claudeCalls: () => calls.filter(c => c.argv[0] === 'claude').map(c => c.argv.slice(1)) }
}

// An auditor's LEAN-AUDIT line carries the sha256 of the text it was given. The specs' lines are written without it: this adds the
// sha of what is stored now for the script the line names (a pending update first, else the candidate, else the adopted one).
export async function withSha(host: any, text: string, home = '/h'): Promise<string> {
  if (/"sha"\s*:/.test(text)) return text
  const name = /"name"\s*:\s*"([^"]+)"/.exec(text)?.[1]
  if (!name) return text
  for (const dir of [`${home}/.lean-agent/proj/scripts/${name}`, `${home}/.lean-agent/scripts/${name}`, `${home}/.lean-agent/scripts/candidates/${name}`]) {
    const m = await host.fs.read(`${dir}/meta.json`).catch(() => null)
    if (!m) continue
    const meta = JSON.parse(m)
    const sha = meta.pending?.sha256 ?? meta.sha256
    return text.replace('LEAN-AUDIT {', `LEAN-AUDIT {"sha":"${sha}",`)
  }
  return text
}


// shared spec fixtures (1.0.59: one copy instead of one per spec file): the plugin's own folder, the pane mount request, the templates the setup copies
export const ROOT = decodeURIComponent(new URL('..', (import.meta as any).url).pathname).replace(/\/$/, '')
export const pane = <S extends string = 'desktop'>(surface: S = 'desktop' as S, bodyRows = 40) => ({ plugin: 'lean-agent', component: 'Pane', requestId: 'lean-agent', surface, props: { title: 'lean-agent', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows }, view: {} } }) as const
export function templates(h: any, root: string, thread = '# {{id}} {{title}}', opener = false) {
  if (opener) h.files.set(`${root}/opener/open-desk.sh`, '#!/bin/sh\necho open\n')
  h.files.set(`${root}/templates/front-desk.md`, 'desk {{lean}}')
  h.files.set(`${root}/templates/thread.md`, thread)
}
