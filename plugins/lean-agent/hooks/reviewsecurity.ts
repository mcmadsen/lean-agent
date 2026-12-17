// 1.0.57: the built-in security pass of a review. By script (no model): a change whose paths or added lines touch auth, routes, permissions,
// crypto or gateway config gets the security checklist (templates/security-checklist.md) in the reviewer's prompt. config review.security:
// auto (default: on when detected), on (every review), off.
import type { Host } from './state'
import { isTestPath } from './reviewprep'

export type SecurityMode = 'auto' | 'on' | 'off'
export const securityMode = (v: unknown): SecurityMode => (v === true || v === 'on' ? 'on' : v === false || v === 'off' ? 'off' : 'auto')

const WORDS: [string, Set<string>][] = [
  ['auth', new Set('auth authn authz authentication authorization authorize oauth oauth2 oidc saml sso login logout signin signup session sessions jwt token tokens mfa otp totp 2fa password passwords credential credentials identity apikey'.split(' '))],
  ['routes', new Set('route routes router routing controller controllers endpoint endpoints urls'.split(' '))],
  ['permissions', new Set('permission permissions rbac acl acls policy policies role roles guard guards middleware claims'.split(' '))],
  ['crypto', new Set('crypto cryptography cipher encrypt encryption decrypt hmac signing signature keystore kms secret secrets vault cert certs certificate certificates tls ssl pki'.split(' '))],
  ['gateway config', new Set('gateway ingress nginx envoy kong traefik haproxy apigw ocelot yarp caddy cors csp ratelimit throttle throttling waf firewall'.split(' '))],
]
// added lines that declare a route, an auth rule, crypto or a secret, in the common frameworks
const CONTENT: [string, RegExp][] = [
  ['route declaration', /\b(?:app|router|server|api)\.(?:get|post|put|patch|delete|all|route)\s*\(\s*['"`/]|@(?:Get|Post|Put|Patch|Delete|Request)Mapping\b|@(?:Get|Post|Put|Patch|Delete|Route|Controller)\(|\[(?:Http(?:Get|Post|Put|Patch|Delete)|Route)\b|@(?:app|router|bp|blueprint)\.(?:route|get|post|put|patch|delete)\(|\bMap(?:Get|Post|Put|Patch|Delete)\(/],
  ['auth rule', /\[(?:Authorize|AllowAnonymous)\b|@(?:PreAuthorize|Secured|RolesAllowed|PermitAll|UseGuards|login_required|permission_required)\b|\b(?:requireAuth|isAuthenticated|verifyToken|RequireAuthorization|AllowAnonymous)\b|\bjwt\.(?:sign|verify|decode)\b/],
  ['crypto call', /\b(?:createHash|createHmac|createCipheriv|createDecipheriv|randomBytes|bcrypt|scrypt|argon2|pbkdf2|crypto\.subtle|hashlib|Cipher\.getInstance|MessageDigest)\b/],
  ['secret in code', /\b(?:api[_-]?key|secret|password|passwd|private[_-]?key|client[_-]?secret)\b\s*[:=]\s*['"`][^'"`\s]{6,}/i],
  ['rate limit', /\brate[_-]?limit|\bRateLimit|\bthrottle\(/i],
]
const wordsOf = (p: string) => p.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
const isDoc = (p: string) => /\.(md|rst|txt|adoc)$/i.test(p) || /(^|\/)docs?\//i.test(p)

// why the change is security-relevant ([] = it is not): path words of the changed code files, then patterns of the added lines
export function securityHits(changed: string[], diff: string): string[] {
  const out: string[] = []
  const code = changed.filter(p => !isDoc(p) && !isTestPath(p))
  for (const [what, set] of WORDS) {
    const f = code.find(p => wordsOf(p).some(w => set.has(w)))
    if (f) out.push(`${what} (${f})`)
  }
  let file = ''
  const seen = new Set<string>()
  for (const l of diff.slice(0, 2_000_000).split('\n')) {
    if (l.startsWith('diff --git ')) { file = / b\/(.+)$/.exec(l)?.[1] ?? ''; continue }
    if (l[0] !== '+' || /^\+\+\+ (b\/|\/dev\/null)/.test(l) || isDoc(file) || isTestPath(file)) continue // (only the file header: an added line may start with ++)
    for (const [what, re] of CONTENT) if (!seen.has(what) && re.test(l)) { seen.add(what); out.push(`${what} (${file})`) }
  }
  return out
}

const FALLBACK = '- Check authn/authz on every route, one-time-code and token reuse and expiry, ownership of client-supplied ids, rate-limit rules against the real routes, token revocation, secret handling, audit logging, input validation and injection, and crypto misuse.'
// the block for the reviewer's prompt ('' = no security pass), and the meta flag
export async function securityBlock(h: Host, root: string, mode: SecurityMode, changed: string[], diff: string): Promise<{ text: string; why: string }> {
  if (mode === 'off') return { text: '', why: '' }
  const hits = securityHits(changed, diff)
  if (mode === 'auto' && !hits.length) return { text: '', why: '' }
  const tpl = root ? await h.fs.read(`${root}/templates/security-checklist.md`).then(t => (typeof t === 'string' ? t : '')).catch(() => '') : ''
  const body = tpl.replace(/<!--[\s\S]*?-->/g, '').trim() || FALLBACK
  const why = hits.length ? hits.slice(0, 4).join(', ') : 'review.security on'
  return { why, text: `SECURITY PASS (review.security ${mode}: ${why}). Check each changed route, handler, rule and config line against this list. A gap is a finding (category security) on the changed line that opens it (the route, the handler, the limiter rule), never a finding about a file the change does not touch:\n${body}` }
}
