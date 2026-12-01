// A THREAD NEVER SITS ON A PERMISSION PROMPT (1.0.43). A thread is a background session (`claude --bg --permission-mode auto`): a Bash command the engine
// asks about and nobody answers stalls it for good. Field: `rg -n -A14 -M 300 '<alternation>' <its own scratch note>` (the thread's own read, allowed by the thread
// guard) showed the app's "Allow Claude to run this command?" in the thread's session. Cause (read from the engine binary, 2.1.333): the engine auto-allows a
// read-only command only for the flags its own list knows (its `rg` list has no -M / --max-columns), and the bare `Bash` allow rule the thread's settings.json
// always carried is IGNORED in auto mode ("Ignoring dangerous permission Bash(*) ... (bypasses classifier)"). A mod's tool.call hook can only deny; allow belongs
// to the permission rules, so the fix is a narrow `permissions.allow` list in the thread folder's settings.json.
//
// ONE table, ALLOWS: a class of read-only command, the rule(s) that cover it, why it is safe, the role whose guard permits it and an example the spec runs through the
// REAL guard (threadallow.test.ts). The guard stays the gate: an allow rule only removes the PROMPT of a call the guard already vetted. Order in the engine
// (plugin reference, `tool.call`: "next(e) runs the hooks beneath, then core (the permission prompt, the tool itself)"): the hook's deny comes BEFORE the permission
// check, so no allow rule can run a command the guard refused. Not here, on purpose: rm, mv, cp, git writes (add, commit, push, switch, branch -D, remote add), curl, az,
// gh, package managers, sed (its script can write and execute: `w`, `e`), node / sh (an interpreter prefix is a classifier bypass the engine strips anyway; scripts go
// through lean_run / lean_script).
//
// Which rules are OURS is kept in <thread folder>/allow-ours.json { allow: [...] } (settings.json takes no comment): applyThreadAllow adds what is missing, removes
// only entries that were ours and left the table, and never touches a user's own allow or deny entry (the desk baseline does the same, deskbaseline.ts).
import { atomicWrite, dirOf, homeDir, mkdirp, readJson, threadsDir, writeJson } from './state'
import type { Host } from './state'

export type AllowRole = 'thread' | 'worker' // the guard that permits the example: a thread's own call, or a worker / reader subagent's
export type AllowEntry = {
  id: string // the class name: `lean_thread allow-rule tN <id>` adds exactly the rules of this class
  rules: string[]
  why: string
  role: AllowRole
  check: string[] // examples the spec runs through the guard for `role`: {f} a file in the thread's scratch, {dir} its scratch folder, {wt} a registered worktree
}

const B = (cmd: string) => `Bash(${cmd})`
// `git <sub>` and `git -C <dir> <sub>` (the form a thread uses for a worktree): both, so a `-C` command is not a prompt either
const git = (sub: string): string[] => [B(`git ${sub}:*`), B(`git -C * ${sub}:*`)]
const gitExact = (sub: string): string[] => [B(`git ${sub}`), B(`git -C * ${sub}`)]

export const ALLOWS: readonly AllowEntry[] = [
  { id: 'search', rules: [B('rg:*'), B('grep:*')], role: 'thread', why: 'rg / grep (any flag, e.g. -M 300, which the engine\'s own read-only list lacks) over files the guard lets a thread read: lean-agent state and the thread\'s own scratch (the guard refuses rg --pre, which runs a program)', check: ["rg -n -A14 -M 300 '^#+ .*(Still open|Before the PR|PR )|\\b6\\.1\\b' {f}", 'grep -rn TODO {dir}', 'rg -c TODO {dir}'] },
  { id: 'list', rules: [B('ls:*'), B('cat:*'), B('head:*'), B('tail:*'), B('wc:*'), B('find:*')], role: 'thread', why: 'listing and reading the thread\'s own state; find without -exec / -execdir / -ok / -okdir / -delete / -fprint / -fls (the guard refuses those)', check: ['ls -la {dir}', 'cat {f}', 'head -n 20 {f}', 'tail -n 20 {f}', 'wc -l {f}', "find {dir} -name '*.md'"] },
  { id: 'filter', rules: [B('sort:*'), B('uniq:*'), B('cut:*'), B('tr:*'), B('nl:*'), B('jq:*')], role: 'thread', why: 'text filters at the end of a pipeline: they read stdin and write stdout (the guard allows them only after another command and only without a file operand)', check: ['rg -c TODO {f} | sort | uniq -c', 'cat {f} | cut -d, -f1', 'cat {f} | jq .a', 'cat {f} | tr a b', 'cat {f} | nl'] },
  { id: 'git-read', rules: ['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'merge-base'].flatMap(git), role: 'thread', why: 'git read forms, also as git -C <dir> (a -c config override can run a program: the guard refuses git -c)', check: ['git status', 'git -C {wt} log --oneline -5', 'git -C {wt} diff --stat', 'git -C {wt} show --stat', 'git -C {wt} rev-parse HEAD', 'git -C {wt} ls-files', 'git -C {wt} merge-base HEAD main'] },
  { id: 'git-branch', rules: ['--list', '--show-current', '-a', '-r', '-v', '-vv'].flatMap(f => gitExact(`branch ${f}`)).concat(gitExact('worktree list'), gitExact('remote -v')), role: 'thread', why: 'listing branches, worktrees and remotes; never branch -D / -m, worktree remove or remote add', check: ['git branch --list', 'git -C {wt} branch --show-current', 'git -C {wt} branch -a', 'git worktree list', 'git -C {wt} remote -v'] },
  { id: 'git-more', rules: ['cat-file', 'describe', 'show-ref', 'for-each-ref', 'ls-remote', 'config --get'].flatMap(git), role: 'worker', why: 'read-only git a worker or reader runs (the thread guard sends these to a worker)', check: ['git -C {wt} cat-file -p HEAD', 'git -C {wt} describe --tags', 'git -C {wt} show-ref', 'git -C {wt} for-each-ref', 'git -C {wt} ls-remote origin', 'git -C {wt} config --get remote.origin.url'] },
  { id: 'stat', rules: [B('stat:*'), B('du -sk:*'), B('test:*')], role: 'worker', why: 'file facts: size, kind, existence', check: ['stat {f}', 'du -sk {dir}', 'test -f {f}'] },
]

// The deny rules that go WITH the allow rules (deny is checked before allow: the Read tool's path in the engine binary tests deny, then ask, then allow; the docs say the same for
// every tool). They keep a prefix rule from reaching a form that runs a program or writes a file, so the table holds even where the guard is not there (the plugin lost): the
// thread guard refuses the same flags first (orchestrate.ts SEARCH_RUNS / FIND_WRITES, gitDir), these are the second wall. A flag F of command C is `C F*` and `C * F*`.
const flag = (cmd: string, ...fs: string[]): string[] => fs.flatMap(f => [B(`${cmd} ${f}*`), B(`${cmd} * ${f}*`)])
export const DENIES: readonly { id: string; rules: string[]; why: string }[] = [
  { id: 'rg', rules: flag('rg', '--pre', '--hostname-bin'), why: 'rg --pre <program> runs the program on every file it searches' },
  { id: 'find', rules: flag('find', '-exec', '-ok', '-delete', '-fprint', '-fls'), why: 'find runs programs (-exec, -execdir, -ok, -okdir), deletes (-delete) or writes files (-fprint, -fprint0, -fprintf, -fls)' },
  { id: 'sort', rules: flag('sort', '-o', '--o', '--com'), why: 'sort -o <file> writes a file, --output (and its abbreviations --o*, --out=) too, --compress-program runs a program (a clustered -uoFILE is the guard\'s: filterOk)' },
  { id: 'git', rules: [B('git -c *'), B('git * -c *'), ...flag('git', '--output', '--exec-path', '--upload-pack'), ...flag('git ls-remote', '-u', '--exec'), B('git -C * ls-remote -u*'), B('git -C * ls-remote --exec*')], why: 'git -c key=value (core.pager, core.fsmonitor ...) can run a program; --output writes a file; ls-remote -u / --upload-pack / --exec runs a program' },
]
export const ALLOW_CLASSES: string[] = ALLOWS.map(a => a.id)
export const ALLOW_RULES: string[] = [...new Set(ALLOWS.flatMap(a => a.rules))]
export const DENY_RULES: string[] = [...new Set(DENIES.flatMap(d => d.rules))]
export const rulesOf = (id: string): string[] | null => ALLOWS.find(a => a.id === id.trim().toLowerCase())?.rules ?? null
export type Rules = { allow: string[]; deny: string[] }
export const TABLE: Rules = { allow: ALLOW_RULES, deny: DENY_RULES }

// ---- how the engine reads a Bash rule (the spec's matcher and the card's class finder; the engine's own is the truth) ----------------------------------
// Read from the engine binary (2.1.333) and its documentation: a compound command (pipe, &&, ||, ;, &) is split and EVERY part must be covered; `Bash(cmd:*)` is the older
// spelling of `Bash(cmd *)`; a `*` stands for any text; a rule ending in ` *` also covers the bare command. Not verified live: a `*` in the MIDDLE of a rule (the git -C rules).
export function segmentsOf(command: string): string[] {
  const out: string[] = []
  let cur = ''
  let q = ''
  const s = String(command ?? '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (q) { cur += c; if (c === '\\' && q === '"') cur += s[++i] ?? ''; else if (c === q) q = ''; continue }
    if (c === "'" || c === '"') { q = c; cur += c; continue }
    if (c === '\\') { cur += c + (s[++i] ?? ''); continue }
    if (c === '|' || c === '&' || c === ';' || c === '\n') { if (cur.trim()) out.push(cur.trim()); cur = ''; if ((c === '|' || c === '&') && s[i + 1] === c) i++; continue }
    cur += c
  }
  if (cur.trim()) out.push(cur.trim())
  return out
}
export function ruleMatches(rule: string, segment: string): boolean {
  const m = /^Bash\((.*)\)$/.exec(rule)
  if (!m) return false
  const pat = m[1]!.replace(/:\*$/, ' *')
  const bare = pat.endsWith(' *')
  const body = (bare ? pat.slice(0, -2) : pat).split('*').map(p => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  return new RegExp(`^${body}${bare ? '(?: .*)?' : ''}$`, 's').test(segment.trim())
}
// every part of the command is covered by some rule; an output redirection or a substitution is never covered by a command rule (the engine judges the target / the inner command separately)
const unquoted = (s: string) => s.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '')
// (a part that a deny rule matches is never covered: deny comes first)
export const coveredBy = (command: string, rules: readonly string[] = ALLOW_RULES, deny: readonly string[] = DENY_RULES): boolean => {
  const segs = segmentsOf(command)
  return segs.length > 0 && segs.every(s => !/[>`]|\$\(|<\(/.test(unquoted(s)) && !deny.some(r => ruleMatches(r, s)) && rules.some(r => ruleMatches(r, s)))
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v)
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

// ---- the pure merge ------------------------------------------------------------------------------------------------------------------
// the settings object with `want` added to permissions.allow / permissions.deny, the entries of `ours` that left the `table` removed, and the entries that are ours afterwards.
// An entry that was already there is not ours (never recorded, never removed); a user's own allow or deny entry is never touched. Every other key, array entry and its order
// stay. null = not an object.
const none: Rules = { allow: [], deny: [] }
function applyList(have: unknown, want: readonly string[], ours: readonly string[], table: readonly string[]): { list: unknown[]; ours: string[] } {
  const had = strs(have)
  const inTable = new Set(table)
  const mine = new Set(ours.filter(r => inTable.has(r))) // ours and still in the table
  const kept = Array.isArray(have) ? have.filter((x: unknown) => !(typeof x === 'string' && ours.includes(x) && !inTable.has(x))) : [] // a rule that left the table goes
  for (const r of want) if (!had.includes(r)) { kept.push(r); mine.add(r) }
  return { list: kept, ours: [...mine] }
}
export function applyThreadRules(cur: unknown, want: Rules = TABLE, ours: Rules = none, table: Rules = TABLE): { next: Record<string, any>; ours: Rules } | null {
  if (!isObj(cur)) return null
  const perm = isObj(cur.permissions) ? cur.permissions : {}
  const a = applyList(perm.allow, want.allow, ours.allow, table.allow)
  const d = applyList(perm.deny, want.deny, ours.deny, table.deny)
  const permissions: Record<string, any> = { ...perm, allow: a.list }
  if (d.list.length || Array.isArray(perm.deny)) permissions.deny = d.list
  return { next: { ...cur, permissions }, ours: { allow: a.ours, deny: d.ours } }
}

// ---- the thread folder's records -----------------------------------------------------------------------------------------------------
export const ownsFile = (home: string, thread: string) => `${threadsDir(home)}/${thread}/allow-ours.json`
export const settingsFile = (home: string, thread: string) => `${threadsDir(home)}/${thread}/.claude/settings.json`
const threadOk = (t: unknown): t is string => typeof t === 'string' && /^t\d{1,9}$/.test(t)
export async function readOurs(h: Host, thread: string): Promise<Rules> {
  const v = await readJson<{ allow?: unknown; deny?: unknown } | null>(h, ownsFile(await homeDir(h), thread), null).catch(() => null)
  return { allow: strs(v?.allow), deny: strs(v?.deny) }
}
// settings.json was written whole from threadSettings (threads.ts): every rule of the table in it is ours (nothing was there before)
export async function recordAllowOurs(h: Host, thread: string): Promise<void> {
  const home = await homeDir(h)
  if (!threadOk(thread)) return
  await writeJson(h, ownsFile(home, thread), { allow: ALLOW_RULES, deny: DENY_RULES })
}

// true when group and others have no access to the file (mode 600 / 400): GNU `stat -c %a`, BSD `stat -f %Lp`; unknown reads as not private
async function userOnlyFile(h: Host, path: string): Promise<boolean> {
  for (const argv of [['stat', '-c', '%a', path], ['stat', '-f', '%Lp', path]]) {
    const r = await h.process.run(argv).catch(() => null)
    const m = r && r.exitCode === 0 ? /^\s*(\d{3,4})\s*$/.exec(r.stdout) : null
    if (m) return (parseInt(m[1]!, 8) & 0o077) === 0
  }
  return false
}

export type Refresh ={ state: 'written' | 'present' | 'missing' | 'unparsable'; added: number; removed: number }
// merge the table into an EXISTING thread folder's settings.json (a thread started before 1.0.43): the file is only changed when something is missing or left the table.
// Whether a running session rereads the file is the engine's: it has a settings change detector (a watcher), not verified live here; a restart reads it for sure.
export async function refreshThreadAllow(h: Host, thread: string, want: Rules = TABLE, table: Rules = TABLE): Promise<Refresh> {
  const home = await homeDir(h)
  if (!threadOk(thread)) return { state: 'missing', added: 0, removed: 0 }
  const path = settingsFile(home, thread)
  if (!(await h.fs.exists(path).catch(() => false))) return { state: 'missing', added: 0, removed: 0 }
  let cur: unknown
  try {
    const t = String(await h.fs.read(path))
    cur = t.trim() ? JSON.parse(t) : {}
  } catch {
    return { state: 'unparsable', added: 0, removed: 0 }
  }
  const before = await readOurs(h, thread)
  const a = applyThreadRules(cur, want, before, table)
  if (!a) return { state: 'unparsable', added: 0, removed: 0 }
  const had = [...strs((cur as any)?.permissions?.allow), ...strs((cur as any)?.permissions?.deny).map(r => `deny ${r}`)]
  const now = [...strs(a.next.permissions.allow), ...strs(a.next.permissions.deny).map((r: string) => `deny ${r}`)]
  const added = now.filter(r => !had.includes(r)).length
  const removed = had.filter(r => !now.includes(r)).length
  if (JSON.stringify(a.ours) !== JSON.stringify(before)) await writeJson(h, ownsFile(home, thread), a.ours)
  if (!added && !removed) return { state: 'present', added: 0, removed: 0 }
  await mkdirp(h, dirOf(path))
  const priv = await userOnlyFile(h, path) // a settings.json that holds MCP secrets was made user-only (mcpenv.ts): the replacing write must not loosen it
  await atomicWrite(h, path, JSON.stringify(a.next, null, 2) + '\n')
  if (priv) await h.process.run(['chmod', '600', path]).catch(() => undefined)
  return { state: 'written', added, removed }
}

// `lean_thread allow-rule tN <class>`: ONE class of the table, never a rule of the caller's own. The desk does it when the user says so (the card of a thread that waits
// for a permission names the class); nothing outside the table can be added.
export async function allowRule(h: Host, thread: string, cls: string): Promise<{ ok: boolean; text: string }> {
  const t = (thread ?? '').trim()
  if (!threadOk(t)) return { ok: false, text: 'allow-rule needs tN (the thread) and text = a command class: ' + ALLOW_CLASSES.join(', ') }
  const rules = rulesOf(String(cls ?? ''))
  if (!rules) return { ok: false, text: `allow-rule: "${String(cls ?? '').slice(0, 40)}" is not a command class of the table (${ALLOW_CLASSES.join(', ')}); nothing else can be allowed this way` }
  const home = await homeDir(h)
  const path = settingsFile(home, t)
  if (!(await h.fs.exists(path).catch(() => false))) return { ok: false, text: `${t} has no settings file (not a thread of this desk)` }
  const r = await refreshThreadAllow(h, t, { allow: rules, deny: DENY_RULES }).catch(() => null) // (only this class and the deny rules that go with it are added; what is ours from before stays: the table decides what leaves)
  return r && r.state !== 'unparsable' ? { ok: true, text: `${t}: ${rules.length} allow rule(s) for "${cls}" ${r.state === 'written' ? 'written to its settings.json' : 'already there'}; a running session reads them when the engine rereads its settings, a restart does for sure (rules: ${rules.slice(0, 3).join(', ')}${rules.length > 3 ? ', ...' : ''})` } : { ok: false, text: `${t}: its settings.json does not parse; nothing written` }
}
