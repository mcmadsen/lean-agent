import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { threadTool } from './delivery'
import { buildChecks, buildProof, buildText, typeCheckOn } from './reviewbuild'
import { noteRun, runNotes } from './prchecks'
import { greenReview } from './reviews'

const L = '/h/.lean-agent'
const R = '/r/app'
const H2 = 'c'.repeat(40)
const MB = 'm'.repeat(40)
const diffOf = (path: string) => [`diff --git a/${path} b/${path}`, 'new file mode 100644', '--- /dev/null', `+++ b/${path}`, '@@ -0,0 +1,1 @@', '+export function plain1() {}'].join('\n') + '\n'

test('buildChecks: the nearest check above each changed code file, by script; docs ask for none', async () => {
  const h = fakeHost(null)
  h.files.set(`${R}/package.json`, JSON.stringify({ scripts: { test: 'vitest', build: 'tsc -b' } }))
  h.files.set(`${R}/pnpm-lock.yaml`, '')
  h.files.set(`${R}/packages/a/package.json`, JSON.stringify({ scripts: { typecheck: 'tsc --noEmit', build: 'x' } }))
  h.files.set(`${R}/packages/c/package.json`, JSON.stringify({ name: 'c' }))
  h.files.set(`${R}/packages/c/tsconfig.json`, '{}')
  h.files.set(`${R}/crates/b/Cargo.toml`, '[package]')
  h.files.set(`${R}/svc/go.mod`, 'module x')
  h.files.set(`${R}/net/App.csproj`, '<Project/>')
  h.files.set(`${R}/tools/Makefile`, 'VAR := 1\nbuild: all\n\tcc x.c\n')
  const c = await buildChecks(h.host, R, ['packages/a/src/x.ts', 'packages/a/src/y.ts', 'packages/c/i.ts', 'crates/b/src/lib.rs', 'svc/cmd/main.go', 'net/Program.cs', 'tools/gen.go', 'lib/z.js', 'docs/a.md', 'img/x.png'])
  expect(c.map(x => `${x.dir.slice(R.length) || '/'} ${x.cmd}`)).toEqual(['/packages/a pnpm run typecheck', '/packages/c npx tsc --noEmit', '/crates/b cargo check', '/svc go vet ./...', '/net dotnet build', '/tools make build', '/ pnpm run build'])
  expect(await buildChecks(h.host, R, ['docs/a.md', 'README.md'])).toEqual([])
})

test('buildText: the prepare line names each lean_run, or says none was found, or that config turned it off', () => {
  const t = buildText([{ dir: `${R}/pkg`, cmd: 'npm run typecheck', why: 'package.json script typecheck' }], H2, true)
  expect(t).toContain(`lean_run {command: "npm run typecheck", cwd: "${R}/pkg"}`)
  expect(t).toContain(`must pass on ${H2.slice(0, 12)} with a clean tree`)
  expect(buildText([], H2, true)).toContain('none found')
  expect(buildText([], H2, false)).toContain('not required (config review.typeCheck)')
})

test('config review.typeCheck turns the requirement off per project, or for every project with "*"', async () => {
  const h = fakeHost(null)
  expect(await typeCheckOn(h.host, 'app')).toBe(true)
  h.files.set(`${L}/config.json`, JSON.stringify({ review: { typeCheck: { app: false } } }))
  expect(await typeCheckOn(h.host, 'app')).toBe(false)
  expect(await typeCheckOn(h.host, 'web')).toBe(true)
  h.files.set(`${L}/config.json`, JSON.stringify({ review: { typeCheck: { '*': false, web: true } } }))
  expect(await typeCheckOn(h.host, 'app')).toBe(false)
  expect(await typeCheckOn(h.host, 'web')).toBe(true)
})

function world(status = '') {
  const h = fakeHost(null)
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: R } }))
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'app' }))
  h.files.set(`${R}/package.json`, JSON.stringify({ scripts: { typecheck: 'tsc --noEmit' } }))
  const st = { status }
  h.git.handler = (a: string[]) => {
    const s = a.join(' ')
    const ok = (stdout: string) => ({ exitCode: 0, stdout })
    if (s.includes('rev-parse --verify')) { const r = a[a.length - 1]!.replace('^{commit}', ''); return /^[0-9a-f]{40}$/.test(r) ? ok(r + '\n') : r === 'HEAD' ? ok(H2 + '\n') : ok('b'.repeat(40) + '\n') }
    if (s.endsWith('rev-parse HEAD')) return ok(H2 + '\n')
    if (s.includes('status --porcelain')) return ok(st.status)
    if (s.includes('show-ref')) return { exitCode: /refs\/heads\/main$/.test(s) ? 0 : 1, stdout: '' }
    if (s.includes('merge-base --is-ancestor')) return { exitCode: a[a.length - 2] === H2 ? 1 : 0, stdout: '' }
    if (s.includes('merge-base')) return ok(MB + '\n')
    if (s.includes('--name-status')) return ok('A\tsrc/plain.ts\n')
    if (s.includes(' diff ')) return ok(diffOf('src/plain.ts'))
    return { exitCode: 1, stdout: '' }
  }
  return { h, st }
}
const tool = (h: any, input: Record<string, unknown>) => threadTool(h.host, 't1', 'lean_review', input)
const green = { verdict: 'approve', findings: [], reuse: [{ symbol: 'plain1', candidate: '', verdict: 'justified-new', why: 'nothing else in this module does this job at all' }], searches: [{ for: 'plain', found: 'none' }] }
const CHECK = { dir: R, cmd: 'npm run typecheck', why: 'x' }

test('buildProof: only a passing lean_run of the same command in the same folder on that sha with a clean tree counts; gates count when they hold it', async () => {
  const { h, st } = world()
  expect((await buildProof(h.host, 't1', H2, [CHECK])).reasons[0]).toContain(`run lean_run {command: "npm run typecheck", cwd: "${R}"}`)
  await noteRun(h.host, 't1', R, 2, 'error TS2345', 'npm run typecheck')
  expect((await buildProof(h.host, 't1', H2, [CHECK])).reasons[0]).toContain('failed (exit 2)')
  await noteRun(h.host, 't1', `${R}/sub`, 0, 'ok', 'npm run typecheck') // another folder
  await noteRun(h.host, 't1', R, 0, 'ok', 'npm test') // another command
  expect((await buildProof(h.host, 't1', H2, [CHECK])).reasons).toHaveLength(1)
  st.status = ' M src/plain.ts\n'
  await noteRun(h.host, 't1', R, 0, 'ok', 'npm run typecheck')
  expect((await buildProof(h.host, 't1', H2, [CHECK])).reasons[0]).toContain('uncommitted changes')
  st.status = ''
  await noteRun(h.host, 't1', R, 0, 'ok', 'npm  run typecheck')
  const ok = await buildProof(h.host, 't1', H2, [CHECK])
  expect(ok.reasons).toEqual([])
  expect(ok.ok[0]).toContain('npm run typecheck passed')
  expect((await buildProof(h.host, 't1', 'd'.repeat(40), [CHECK])).reasons).toHaveLength(1) // another sha
  // `lean_run gates` with the command among the configured gates
  const g = world()
  g.h.files.set(`${L}/config.json`, JSON.stringify({ gates: { commands: [{ name: 'types', cmd: 'npm run typecheck' }] } }))
  await noteRun(g.h.host, 't1', R, 0, 'gates: 1 of 1 pass', 'gates') // (no list of what it ran: proves nothing, whatever the config says now)
  expect((await buildProof(g.h.host, 't1', H2, [CHECK])).reasons).toHaveLength(1)
  await noteRun(g.h.host, 't1', R, 0, 'gates: 1 of 1 pass', 'gates', { gates: ['npm run lint'] })
  expect((await buildProof(g.h.host, 't1', H2, [CHECK])).reasons).toHaveLength(1)
  await noteRun(g.h.host, 't1', R, 0, 'gates: 2 of 2 pass', 'gates', { gates: ['npm run lint', 'npm run typecheck'] })
  expect((await buildProof(g.h.host, 't1', H2, [CHECK])).reasons).toEqual([])
})

test('run notes: the tree state before the run counts (a build that rewrites tracked files is no dirty run); a pass is kept past the ring of 20', async () => {
  const { h, st } = world()
  st.status = ' M dist/out.js\n' // what the build itself rewrote
  await noteRun(h.host, 't1', R, 0, 'ok', 'npm run typecheck', { before: { sha: H2, dirty: false } })
  expect((await buildProof(h.host, 't1', H2, [CHECK])).reasons).toEqual([])
  await noteRun(h.host, 't1', R, 0, 'ok', 'npm run lint', { before: { sha: H2, dirty: true } })
  expect((await runNotes(h.host, 't1')).find(n => n.cmd === 'npm run lint')?.dirty).toBe(true)
  st.status = ''
  for (let i = 0; i < 25; i++) await noteRun(h.host, 't1', R, 0, 'ok', `npm test -- ${i}`)
  expect((await buildProof(h.host, 't1', H2, [CHECK])).reasons).toEqual([])
})

test('buildText names every check past the sixth: record needs them all', () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ dir: `/r/p${i}`, cmd: 'npx tsc --noEmit', why: 'tsconfig.json' }))
  const t = buildText(many, H2, true)
  expect(t).toContain('(+2 more, all needed: npx tsc --noEmit in /r/p6; npx tsc --noEmit in /r/p7)')
})

test('lean_review: prepare names the type check; record refuses green until it passed on the sha; config off lets it through', async () => {
  const { h } = world()
  const p = await tool(h, { action: 'prepare', base: 'main', level: 'full' })
  expect(p.text).toContain(`type check / build (tests transpile without it): before record run lean_run {command: "npm run typecheck", cwd: "${R}"}`)
  const no = await tool(h, { sha: H2, base: 'main', green: true, review: green })
  expect(no.ok).toBe(false)
  expect(no.text).toContain(`the type check / build was not shown to pass on ${H2.slice(0, 12)}`)
  expect(await greenReview(h.host, 'app', H2)).toBe(false)
  await noteRun(h.host, 't1', R, 0, 'ok', 'npm run typecheck')
  const yes = await tool(h, { sha: H2, base: 'main', green: true, review: green })
  expect(yes.ok).toBe(true)
  expect(yes.text).toContain('type check: npm run typecheck passed')
  expect(await greenReview(h.host, 'app', H2)).toBe(true)
  const off = world()
  off.h.files.set(`${L}/config.json`, JSON.stringify({ review: { typeCheck: { app: false } } }))
  expect((await tool(off.h, { action: 'prepare', base: 'main', level: 'full' })).text).toContain('type check / build: not required')
  expect((await tool(off.h, { sha: H2, base: 'main', green: true, review: green })).ok).toBe(true)
  // a light prepare does not ask for it (it never records green)
  expect((await tool(world().h, { action: 'prepare', base: 'main' })).text).not.toContain('type check / build')
})
