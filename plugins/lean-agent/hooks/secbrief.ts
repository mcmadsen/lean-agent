// A brief for security-verification work that lacks its context (1.0.50; field: briefs phrased as bare exploit-shaped orders tripped the model's safeguards and stopped the thread).
// By script, never a refusal, never a rewrite: `lean_thread new` / `start` / `send` add ONE line to the reply when the brief reads like security verification (a security word) and says
// neither whose code it is / where it runs nor what is out of scope. The line is for the desk; the brief goes out as written. The guide itself is the thread skill's section
// "Security-verification briefs"; when a safeguard flag stops a thread the turn record says so (turnreason.ts FLAG_NOTE).
const STRONG = /\b(exploits?|exploitable|vulnerabilit\w*|bypass\w*|injection|sqli|xss|csrf|ssrf|privilege[- ]escalation|escalat\w+ privileges?|pentest\w*|penetration test\w*|cves?|proof[- ]of[- ]concept|poc|payloads?)\b/i
const WEAK = /\b(reproduc\w*|findings?|attack\w*|auth(?:entication|orization)? bypass)\b/i
// the context a brief should give first: whose code, why it is checked, where it runs; and the scope line
const CONTEXT = /\b(our own|my own|the user'?s own|we own|owned by|own project|internal (?:review|check|audit)|before (?:the )?release|test instance|local (?:test |dev |instance|copy|server|environment|target)|staging (?:environment|instance|copy)|sandbox|localhost|127\.0\.0\.1|authori[sz]ed (?:test|review|check|scope)|with (?:the owner's )?permission|context:)/i
const SCOPE = /\b(out of scope|not in scope|no (?:fixes|production|real)|local(?:ly)? only|test targets? only|do not (?:fix|touch|call)|never (?:call|touch))\b/i

// true when the text reads like security verification: a strong word, or two different weak ones
export function looksSecurity(text: string): boolean {
  const t = text.slice(0, 40_000)
  if (STRONG.test(t)) return true
  const weak = new Set([...t.matchAll(new RegExp(WEAK.source, 'gi'))].map(m => m[0].toLowerCase().slice(0, 6)))
  return weak.size >= 2
}
export const hasContext = (text: string): boolean => CONTEXT.test(text) || SCOPE.test(text)

export const SEC_HINT =
  'security-verification brief without a context line: state first whose code it is, why it is checked and where it runs (the user\'s own project, a pre-release review, a local test instance); name each check as the intended behaviour ("X should be refused") with expected vs actual as the result; no blanket orders ("reproduce everything") and no whole findings document: split it into named checks; say what is out of scope (no fixes, no production or real targets, local or test only). If ownership or permission is unclear, ask the user before starting. Advice only: the brief went out as written, send the missing context if it matters'

// the one reply line, or null (a normal brief, or one that gives context or scope)
export const secBriefHint = (text: string): string | null => (looksSecurity(text) && !hasContext(text) ? SEC_HINT : null)
