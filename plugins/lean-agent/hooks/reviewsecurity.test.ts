import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { securityBlock, securityHits, securityMode } from './reviewsecurity'
import { threadTool } from './delivery'

// 1.0.57: the built-in security pass is chosen by script from the changed paths and the added lines (no model)
const add = (file: string, ...lines: string[]) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,0 +1,${lines.length} @@\n${lines.map(l => `+${l}`).join('\n')}\n`

test('securityHits: auth, routes, permissions, crypto and gateway paths; route, auth-rule, crypto, secret and rate-limit lines; docs and tests do not count', () => {
  const hits = securityHits(['src/auth/login.ts', 'src/api/routes/orders.ts', 'src/policies/rbac.ts', 'lib/crypto/hmac.ts', 'deploy/gateway/ingress.yaml'], '')
  expect(hits.join('\n')).toContain('auth (src/auth/login.ts)')
  expect(hits.join('\n')).toContain('routes (src/api/routes/orders.ts)')
  expect(hits.join('\n')).toContain('permissions (src/policies/rbac.ts)')
  expect(hits.join('\n')).toContain('crypto (lib/crypto/hmac.ts)')
  expect(hits.join('\n')).toContain('gateway config (deploy/gateway/ingress.yaml)')
  expect(securityHits(['docs/auth.md', 'src/auth/login.test.ts', 'src/lib/dates.ts'], '')).toEqual([])
  const diff = add('src/app.ts', "app.post('/codes/verify', handler)", 'const sum = createHmac("sha256", k)', "const apiKey = 'abcdef123456'", 'limiter.rateLimit({ max: 5 })') + add('src/web/Controller.cs', '[AllowAnonymous]')
  const lines = securityHits(['src/app.ts', 'src/web/Controller.cs'], diff).join('\n')
  for (const w of ['route declaration (src/app.ts)', 'crypto call (src/app.ts)', 'secret in code (src/app.ts)', 'rate limit (src/app.ts)', 'auth rule (src/web/Controller.cs)']) expect(lines).toContain(w)
  // a removed line, a docs file and a test file are not the change's own code
  expect(securityHits(['README.md', 'src/x.test.ts'], add('README.md', "app.get('/x', h)") + add('src/x.test.ts', "app.get('/x', h)"))).toEqual([])
  expect(securityHits(['src/a.ts'], `diff --git a/src/a.ts b/src/a.ts\n-app.get('/x', h)\n`)).toEqual([])
  // an added line that itself starts with ++ is code, not a file header
  expect(securityHits(['src/a.ts'], `diff --git a/src/a.ts b/src/a.ts\n+++ b/src/a.ts\n+++count; const k = createHmac('sha256', s)\n`)).toEqual(['crypto call (src/a.ts)'])
})

test('securityMode and securityBlock: auto only when detected, on always, off never; the checklist comes from the template, a short fallback without it', async () => {
  expect([securityMode(undefined), securityMode('on'), securityMode(true), securityMode('off'), securityMode(false), securityMode('weird')]).toEqual(['auto', 'on', 'on', 'off', 'off', 'auto'])
  const h = fakeHost(null)
  h.files.set('/plug/templates/security-checklist.md', '<!-- a comment -->\n- Authn/authz on every route.\n- Token revocation.\n')
  const plain = ['src/lib/dates.ts']
  expect((await securityBlock(h.host, '/plug', 'auto', plain, '')).text).toBe('')
  const on = await securityBlock(h.host, '/plug', 'on', plain, '')
  expect(on.text).toContain('SECURITY PASS (review.security on')
  expect(on.text).toContain('- Authn/authz on every route.')
  expect(on.text).not.toContain('a comment')
  const auto = await securityBlock(h.host, '/plug', 'auto', ['src/auth/login.ts'], '')
  expect(auto.why).toContain('auth (src/auth/login.ts)')
  expect(auto.text).toContain('category security')
  expect((await securityBlock(h.host, '/plug', 'off', ['src/auth/login.ts'], '')).text).toBe('')
  // no template (an older install, a spec): the fallback names every class
  const fb = (await securityBlock(h.host, '/nowhere', 'on', plain, '')).text
  for (const w of ['authn/authz', 'one-time-code', 'ownership of client-supplied ids', 'rate-limit', 'revocation', 'secret', 'audit logging', 'injection', 'crypto misuse']) expect(fb).toContain(w)
})

// ---- through prepare: the block is in the reviewer's prompt and the meta says why; review.security off leaves it out ------------------
const L = '/h/.lean-agent'
const HEAD = '7'.repeat(40), MB = '6'.repeat(40)
function rig(file: string) {
  const h = fakeHost(null)
  h.files.set(`${L}/projects.json`, JSON.stringify({ app: { path: '/r/app' } }))
  h.files.set(`${L}/threads/t1/thread.json`, JSON.stringify({ id: 't1', project: 'app' }))
  h.git.handler = (a: string[]) => {
    const s = a.join(' ')
    const ok = (stdout: string) => ({ exitCode: 0, stdout })
    if (s.includes('rev-parse --verify')) { const r = a[a.length - 1]!.replace('^{commit}', ''); return /^[0-9a-f]{40}$/.test(r) ? ok(r + '\n') : ok(HEAD + '\n') }
    if (s.includes('show-ref')) return { exitCode: /refs\/heads\/main$/.test(s) ? 0 : 1, stdout: '' }
    if (s.includes('merge-base --is-ancestor')) return { exitCode: 1, stdout: '' }
    if (s.includes('merge-base')) return ok(MB + '\n')
    if (s.includes('--name-status')) return ok(`M\t${file}\n`)
    if (s.includes(' diff ')) return ok(add(file, 'export const x = 1'))
    return { exitCode: 1, stdout: '' }
  }
  return h
}
test('prepare adds the security pass for an auth change (auto), not for a plain one, and not when review.security is off', { timeoutMs: 20_000 }, async () => {
  const prep = (h: any) => threadTool(h.host, 't1', 'lean_review', { project: 'app', action: 'prepare', base: 'main', level: 'full' })
  const auth = rig('src/auth/login.ts')
  const p = await prep(auth)
  expect(p.text).toContain('SECURITY PASS (review.security auto: auth (src/auth/login.ts))')
  expect(p.text).toContain('"security":"auth (src/auth/login.ts)"')
  expect((await prep(rig('src/lib/dates.ts'))).text).not.toContain('SECURITY PASS')
  const off = rig('src/auth/login.ts')
  off.files.set(`${L}/config.json`, JSON.stringify({ review: { security: 'off' } }))
  expect((await prep(off)).text).not.toContain('SECURITY PASS')
})
