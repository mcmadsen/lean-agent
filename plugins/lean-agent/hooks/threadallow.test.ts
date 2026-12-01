// 1.0.43: a thread never sits on a permission prompt. The allow table of threadallow.ts against the REAL guard (guard.ts decide) and a small matcher that mimics the engine's rule
// reading (a compound command is split on | && || ; & and EVERY part must be covered; deny is checked first): every allow entry is a class the guard permits (for the role it
// names), every command the guard refuses is covered by no rule, and the merge into a thread folder's settings keeps what is the user's.
import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { decide } from './guard'
import type { Call } from './guard'
import { BUILTIN_TOOLS, THREAD_NEVER, deskSettings, mergeSettings, threadSettings } from './leantools'
import { ALLOWS, ALLOW_CLASSES, ALLOW_RULES, DENIES, DENY_RULES, TABLE, allowRule, applyThreadRules, coveredBy, ownsFile, readOurs, recordAllowOurs, refreshThreadAllow, ruleMatches, rulesOf, segmentsOf, settingsFile } from './threadallow'

const H = '/h'
const T = `${H}/.lean-agent/threads/t7`
const thread = { kind: 'thread', id: 't7' } as const
const own = { role: thread, cwd: T }
const worker = { role: thread, cwd: T, agentType: 'lean-agent:reader-haiku', agentId: 'a1' }
const fill = (c: string) => c.replaceAll('{f}', `${T}/scratch/plan.md`).replaceAll('{dir}', `${T}/scratch`).replaceAll('{wt}', `${H}/.lean-agent/worktrees/acme-1`)
const setup = () => fakeHost(null, { orchestrate: true }) // (the execution model is on in a real thread; the fake host has it off unless a spec opts in)
const call = (command: string): Call => ({ tool: 'Bash', command })

test('every allow entry is a class the guard permits for the role it names: each example goes through the real guard, and the entry\'s own rules cover it', async () => {
  const h = setup()
  expect(ALLOWS.length).toBeGreaterThanOrEqual(7)
  for (const a of ALLOWS) {
    expect(a.check.length).toBeGreaterThan(0)
    for (const ex of a.check) {
      const command = fill(ex)
      const why = await decide(h.host, a.role === 'thread' ? own : worker, call(command))
      expect([a.id, command, why]).toEqual([a.id, command, null]) // the guard lets it through ...
      expect([a.id, command, coveredBy(command)]).toEqual([a.id, command, true]) // ... and the table removes the engine's prompt for it (a pipeline: every part covered) ...
      expect([a.id, command, segmentsOf(command).some(s => a.rules.some(r => ruleMatches(r, s)))]).toEqual([a.id, command, true]) // ... by a rule of THIS entry in at least one part
    }
  }
  // a class a thread's own guard sends to a worker is not claimed for the thread: the thread guard refuses these examples
  for (const a of ALLOWS.filter(x => x.role === 'worker')) for (const ex of a.check) expect([ex, (await decide(h.host, own, call(fill(ex)))) !== null]).toEqual([ex, true])
})

test('the command of the field report: rg -n -A14 -M 300 with an alternation regex over a note in the thread\'s own scratch is allowed by the guard and covered by one rule (no prompt)', async () => {
  const h = setup()
  const t85 = { role: { kind: 'thread', id: 't85' } as const, cwd: `${H}/.lean-agent/threads/t85` }
  const command = "rg -n -A14 -M 300 '^#+ .*(Still open|6\\.1 |6\\.8 |Before the PR|PR )|\\b6\\.1\\b' /h/.lean-agent/threads/t85/scratch/form-finder-revisit.md"
  expect(await decide(h.host, t85, call(command))).toBeNull()
  expect(segmentsOf(command)).toEqual([command]) // (the | inside the quotes is not a pipe)
  expect(coveredBy(command)).toBe(true)
  expect(ALLOW_RULES.filter(r => ruleMatches(r, command))).toEqual(['Bash(rg:*)'])
  // and a pipeline of covered parts is covered; one part outside the table is not
  expect(coveredBy(`${command} | sort | uniq -c | head -5`)).toBe(true)
  expect(coveredBy(`${command} | tee out.txt`)).toBe(false)
  expect(coveredBy(`${command} && rm -rf /x`)).toBe(false)
})

// what the guard refuses, or what no read-only rule may cover, one per kind (the brief of this fix lists rm, mv, cp, git writes, curl, az, gh writes, package managers)
const REFUSED = [
  'rm -rf /h/x', 'mv {f} {dir}/b.md', 'cp {f} {dir}/b.md', 'mkdir {dir}/x', 'touch {dir}/x', 'tee {dir}/x',
  'git push origin main', 'git -C {wt} push', 'git -C {wt} reset --hard', 'git -C {wt} clean -fd', 'git -C {wt} branch -D old', 'git -C {wt} remote add o https://x/y', 'git -C {wt} worktree remove {wt}', 'git -C {wt} config user.name x',
  'git -C {wt} -c core.pager=sh log', 'git -c core.fsmonitor=x status', 'git -C {wt} log --output={dir}/o.txt',
  'curl https://example.com/x', 'wget https://example.com/x', 'az repos pr create', 'az boards work-item update --id 1', 'gh pr merge 5', 'gh pr comment 5 --body x', 'gh api -X POST /repos/a/b/issues',
  'npm install', 'pnpm add left-pad', 'yarn install', 'pip install x', 'bun add x',
  'node x.js', 'sh x.sh', 'bash -c ls', 'python3 x.py', 'npx tsc',
  'sed -n 1,5p {f}', 'sed -i s/a/b/ {f}', 'awk 1 {f}',
  'find {dir} -delete', 'find {dir} -exec rm {} ;', 'find {dir} -fprint {dir}/o.txt', 'find {dir} -execdir cat {} +',
  'rg --pre=sh x {f}', 'rg --pre sh x {f}', 'sort -o {f} {f}',
  'cat {f} > {dir}/o.txt', 'rg x {f} && rm -rf /h/x', 'ls {dir}; curl https://example.com/x', 'echo $(rm x)', 'cat {f} | sh', 'rg x {f} | tee {dir}/o.txt',
]
test('every command the guard refuses, and every write, is covered by no allow rule (deny first, every part of a compound command must be covered)', async () => {
  const h = setup()
  const guardPermits: string[] = []
  for (const ex of REFUSED) {
    const command = fill(ex)
    expect([command, coveredBy(command)]).toEqual([command, false])
    expect(ALLOW_RULES.filter(r => ruleMatches(r, command) && !DENY_RULES.some(d => ruleMatches(d, command)) && !/[>`]|\$\(/.test(command) && segmentsOf(command).length === 1)).toEqual([]) // (no rule covers the whole command)
    if ((await decide(h.host, own, call(command))) === null) guardPermits.push(command)
  }
  // the few of them the thread guard itself lets through (a thread's own git writes and a mkdir / rm inside its scratch) are writes: not read-only, so no allow rule, and the engine decides
  expect(guardPermits.filter(c => !/^(git -C \S+ (config|worktree|branch|reset|clean|remote|push)|git push|mkdir|git -C \S+ log --output)/.test(c))).toEqual([])
  // the guard-refused ones the table names by flag are refused by the guard AND by a deny rule
  for (const c of ['find {dir} -delete', 'find {dir} -exec rm {} ;', 'find {dir} -fprint {dir}/o.txt', 'rg --pre=sh x {f}', 'sort -o {f} {f}', 'git -C {wt} -c core.pager=sh log']) {
    const command = fill(c)
    expect([c, DENY_RULES.some(d => ruleMatches(d, command))]).toEqual([c, true])
  }
  for (const c of ['find {dir} -delete', 'find {dir} -exec rm {} ;', 'find {dir} -fprint {dir}/o.txt', 'rg --pre=sh x {f}']) expect([c, (await decide(h.host, own, call(fill(c)))) !== null]).toEqual([c, true]) // 1.0.43: the guard refuses them too
})

test('the table: every rule is a Bash rule, no class allows a writer, every deny rule belongs to a command the table allows, the class names are unique', () => {
  expect(new Set(ALLOW_CLASSES).size).toBe(ALLOW_CLASSES.length)
  for (const r of [...ALLOW_RULES, ...DENY_RULES]) expect(r).toMatch(/^Bash\([^()]+\)$/)
  const WRITERS = /^Bash\((rm|mv|cp|mkdir|touch|tee|chmod|chown|curl|wget|az|gh|npm|pnpm|yarn|bun|pip|node|sh|bash|python3?|npx|sed|awk|xargs|env|sudo|eval|exec|dd|ln)\b/
  for (const r of ALLOW_RULES) expect([r, WRITERS.test(r)]).toEqual([r, false])
  for (const r of ALLOW_RULES.filter(x => x.includes('git'))) expect(r).toMatch(/^Bash\(git (-C \* )?(status|log|diff|show|rev-parse|ls-files|merge-base|cat-file|describe|show-ref|for-each-ref|ls-remote|config --get|worktree list|remote -v|branch (--list|--show-current|-a|-r|-v|-vv))(:\*)?\)$/)
  for (const r of ALLOW_RULES) expect([r, /^Bash\(\*|:\*\)$/.test('Bash(*)') && r === 'Bash(*)']).toEqual([r, false]) // never the bare Bash(*) the engine strips in auto mode
  for (const d of DENIES) expect(ALLOW_RULES.some(r => r.startsWith(`Bash(${d.id}`))).toBe(true)
  expect(rulesOf('SEARCH')).toEqual(rulesOf('search'))
  expect(rulesOf('rm')).toBeNull()
})

test('the engine matcher of the spec: :* is the old spelling of a trailing *, the bare command is covered, a longer word is not, * in the middle stands for any text', () => {
  expect(ruleMatches('Bash(rg:*)', 'rg')).toBe(true)
  expect(ruleMatches('Bash(rg:*)', 'rg -n x f')).toBe(true)
  expect(ruleMatches('Bash(rg:*)', 'rgrep x')).toBe(false)
  expect(ruleMatches('Bash(git -C * log:*)', 'git -C /h/wt log --oneline')).toBe(true)
  expect(ruleMatches('Bash(git -C * log:*)', 'git -C /h/wt push')).toBe(false)
  expect(ruleMatches('Bash(git branch --list:*)', 'git branch --list')).toBe(true)
  expect(ruleMatches('Bash(git branch -a)', 'git branch -a')).toBe(true)
  expect(ruleMatches('Bash(git branch -a)', 'git branch -a -D x')).toBe(false)
  expect(ruleMatches('Bash(find * -exec*)', 'find /x -name a -exec rm {} ;')).toBe(true)
  expect(segmentsOf("a | b && c || d ; e & f")).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  expect(segmentsOf("rg 'a|b && c;d' f | wc -l")).toEqual(["rg 'a|b && c;d' f", 'wc -l'])
  expect(coveredBy('')).toBe(false)
})

test('the thread settings fragment carries the allow list next to the deny list; the merge unites the allow lists and keeps what the user has; the desk fragment has none', () => {
  const s = threadSettings()
  expect(s.permissions.allow).toEqual(ALLOW_RULES)
  expect(s.permissions.deny).toEqual([...THREAD_NEVER]) // (the deny rules that go with the allow rules are added where the file is written, threads.ts)
  expect(deskSettings().permissions.allow).toBeUndefined()
  const base = { permissions: { allow: ['Bash(make test)', 'Bash(rg:*)'], deny: ['Read(./secret)'] }, env: { A: '1' } }
  const m = mergeSettings(base, s)
  expect(m.permissions.allow.slice(0, 2)).toEqual(['Bash(make test)', 'Bash(rg:*)']) // the user's entries first, kept, once
  expect(m.permissions.allow.filter((r: string) => r === 'Bash(rg:*)')).toHaveLength(1)
  for (const r of ALLOW_RULES) expect(m.permissions.allow).toContain(r)
  expect(m.permissions.deny).toContain('Read(./secret)')
  expect(mergeSettings(m, s)).toEqual(m) // idempotent
  expect(mergeSettings({ permissions: { allow: 'x' } }, s).permissions.allow).toEqual(ALLOW_RULES)
  for (const t of BUILTIN_TOOLS) expect(s.permissions.allow!.includes(t)).toBe(false) // (never a whole tool: the bare Bash rule is the one the engine strips in auto mode)
})

test('applyThreadRules: adds what is missing, records what is ours, removes only ours that left the table, never a user\'s own allow or deny entry', () => {
  const user = { model: 'sonnet', permissions: { allow: ['Bash', 'Bash(make test)', 'Bash(rg:*)'], deny: ['Read(./secret)'], additionalDirectories: ['/x'] }, env: { A: '1' } }
  const a = applyThreadRules(user)!
  expect(a.next.model).toBe('sonnet')
  expect(a.next.permissions.additionalDirectories).toEqual(['/x'])
  expect(a.next.permissions.allow.slice(0, 3)).toEqual(['Bash', 'Bash(make test)', 'Bash(rg:*)']) // order kept, the user's `Bash(rg:*)` is NOT added twice
  expect(a.ours.allow).not.toContain('Bash(rg:*)') // already there: not ours, so never removed
  expect(a.ours.allow).toContain('Bash(grep:*)')
  expect(a.next.permissions.deny[0]).toBe('Read(./secret)')
  for (const r of DENY_RULES) expect(a.next.permissions.deny).toContain(r)
  // idempotent: the second pass changes nothing
  const b = applyThreadRules(a.next, TABLE, a.ours)!
  expect(b.next).toEqual(a.next)
  expect(b.ours).toEqual(a.ours)
  // the table shrinks (find and git-read leave): their rules go, a user's own entry stays, `Bash(rg:*)` (the user's) stays
  const small = { allow: ALLOW_RULES.filter(r => !r.includes('find') && !r.includes('git')), deny: DENY_RULES.filter(r => !r.startsWith('Bash(find')) }
  const c = applyThreadRules(b.next, small, b.ours, small)!
  expect(c.next.permissions.allow).toContain('Bash(make test)')
  expect(c.next.permissions.allow).toContain('Bash(rg:*)')
  expect(c.next.permissions.allow.some((r: string) => r.startsWith('Bash(find') || r.startsWith('Bash(git'))).toBe(false)
  expect(c.next.permissions.deny).toContain('Read(./secret)')
  expect(c.next.permissions.deny.some((r: string) => r.startsWith('Bash(find'))).toBe(false)
  expect(c.ours.allow.some(r => r.includes('find'))).toBe(false)
  // a rule the user wrote that happens to equal one that left the table is not removed (it was never ours)
  const own2 = applyThreadRules({ permissions: { allow: ['Bash(find:*)'] } }, small, none(), small)!
  expect(own2.next.permissions.allow).toContain('Bash(find:*)')
  // not an object, nothing to merge into
  expect(applyThreadRules('garbage')).toBeNull()
  expect(applyThreadRules([])).toBeNull()
  // a settings object with no permissions at all gets the lists
  expect(applyThreadRules({})!.next.permissions.allow).toEqual(ALLOW_RULES)
})
const none = () => ({ allow: [] as string[], deny: [] as string[] })

test('a thread folder\'s settings: refresh merges the table (a thread started before 1.0.43), an unparsable file is left alone, a missing one is none, a second run changes nothing, ours is recorded', async () => {
  const h = setup()
  const f = settingsFile(H, 't7')
  expect((await refreshThreadAllow(h.host, 't7')).state).toBe('missing')
  h.files.set(f, JSON.stringify({ permissions: { allow: ['Bash', 'Bash(make test)'], deny: ['NotebookEdit'] }, env: { A: '1' } }))
  const r = await refreshThreadAllow(h.host, 't7')
  expect(r.state).toBe('written')
  expect(r.added).toBe(ALLOW_RULES.length + DENY_RULES.length)
  const s = JSON.parse(h.files.get(f)!)
  expect(s.permissions.allow.slice(0, 2)).toEqual(['Bash', 'Bash(make test)'])
  expect(s.permissions.deny[0]).toBe('NotebookEdit')
  expect(s.env).toEqual({ A: '1' })
  expect(await readOurs(h.host, 't7')).toEqual({ allow: ALLOW_RULES, deny: DENY_RULES })
  const text = h.files.get(f)
  expect((await refreshThreadAllow(h.host, 't7')).state).toBe('present')
  expect(h.files.get(f)).toBe(text)
  h.files.set(f, '{ not json')
  expect((await refreshThreadAllow(h.host, 't7')).state).toBe('unparsable')
  expect(h.files.get(f)).toBe('{ not json')
  expect((await refreshThreadAllow(h.host, 'x7')).state).toBe('missing') // (not a thread id)
  // a record written at the thread's start
  await recordAllowOurs(h.host, 't9')
  expect(JSON.parse(h.files.get(ownsFile(H, 't9'))!)).toEqual({ allow: ALLOW_RULES, deny: DENY_RULES })
})

test('lean_thread allow-rule adds ONE class of the table (and the deny rules that go with it), never a rule of the caller\'s own; the others stay as they were', async () => {
  const h = setup()
  const f = settingsFile(H, 't7')
  h.files.set(f, JSON.stringify({ permissions: { allow: ['Bash', 'Edit(//h/.lean-agent/**)'], deny: [] } }))
  const bad = await allowRule(h.host, 't7', 'Bash(*)')
  expect(bad.ok).toBe(false)
  expect(bad.text).toContain('not a command class of the table')
  expect((await allowRule(h.host, 't7', 'rm')).ok).toBe(false)
  expect((await allowRule(h.host, 'nope', 'search')).ok).toBe(false)
  expect((await allowRule(h.host, 't8', 'search')).text).toContain('no settings file')
  const ok = await allowRule(h.host, 't7', 'Search')
  expect(ok.ok).toBe(true)
  expect(ok.text).toContain('a restart does for sure')
  const s = JSON.parse(h.files.get(f)!)
  expect(s.permissions.allow).toEqual(['Bash', 'Edit(//h/.lean-agent/**)', ...rulesOf('search')!])
  expect(s.permissions.deny).toEqual(DENY_RULES)
  expect((await allowRule(h.host, 't7', 'search')).text).toContain('already there')
  h.files.set(f, 'garbage')
  expect((await allowRule(h.host, 't7', 'search')).ok).toBe(false)
})

test('1.0.43 guard: a value flag is no operand (rg -M 300, head -n 20, find ... -name), and a read that runs a program or writes a file is refused (rg --pre, find -delete, git -c, git --output)', async () => {
  const h = setup()
  const ok = [`rg -n -A14 -M 300 TODO ${T}/scratch/plan.md`, `rg -e TODO -n ${T}/scratch/plan.md`, `rg --max-columns 300 --glob '*.md' TODO ${T}/scratch`, `grep -rn -m 3 TODO ${T}/scratch`, `head -n 20 ${T}/scratch/plan.md`, `tail -c 100 ${T}/scratch/plan.md`, `find ${T}/scratch -name '*.md' -newer ${T}/scratch/plan.md`, `find -L ${T}/scratch -type f`]
  for (const c of ok) expect([c, await decide(h.host, own, call(c))]).toEqual([c, null])
  const no = [`rg TODO`, `rg -n -M 300 TODO`, `rg -f /etc/passwd x ${T}/scratch`, `rg --pre=sh x ${T}/scratch`, `rg -e x`, `rg -n TODO /etc/passwd`, `head -n 20 /etc/passwd`, `find / -name x`, `find ${T}/scratch -delete`, `find ${T}/scratch -exec rm {} ;`, `find ${T}/scratch -fprint /h/o`, `wc --files0-from=/etc/passwd`, `git -c core.pager=sh log`, `git -C ${H}/.lean-agent/worktrees/a -c core.fsmonitor=x status`, `git log --output=/h/o`]
  for (const c of no) expect([c, (await decide(h.host, own, call(c))) !== null]).toEqual([c, true])
})

test('1.0.43 review: grep and rg have their own value flags (grep -E is a switch), sort never writes through a cluster or an abbreviation, ls-remote never runs a program, a rewrite keeps a 0600 file private, the hint is one step per class', async () => {
  const h = setup()
  // grep -E / -T / --color are switches: the pattern is the pattern, and a path outside lean next to a lean one is still refused
  for (const c of [`grep -E 'a|b' ${T}/scratch/plan.md`, `grep -T x ${T}/scratch/plan.md`, `grep --color x ${T}/scratch/plan.md`, `rg -E utf8 x ${T}/scratch/plan.md`]) expect([c, await decide(h.host, own, call(c))]).toEqual([c, null])
  for (const c of [`grep -E x /etc/passwd ${T}/scratch/plan.md ${T}/scratch/plan.md`, `grep --color x /etc/passwd ${T}/scratch/plan.md`, `grep -T x /etc/passwd ${T}/scratch/plan.md`]) expect([c, (await decide(h.host, own, call(c))) !== null]).toEqual([c, true])
  // sort: a clustered -o, an abbreviated --output, --compress-program (the guard), and the deny rules for the plain forms
  for (const c of [`cat ${T}/scratch/plan.md | sort -uoout`, `cat ${T}/scratch/plan.md | sort --out=x`, `cat ${T}/scratch/plan.md | sort -o x`, `cat ${T}/scratch/plan.md | sort --compress-program=sh`]) expect([c, (await decide(h.host, own, call(c))) !== null]).toEqual([c, true])
  for (const c of [`cat ${T}/scratch/plan.md | sort -rn | uniq -c`, `cat ${T}/scratch/plan.md | sort -k2,2 -t,`]) expect([c, await decide(h.host, own, call(c))]).toEqual([c, null])
  for (const c of ['sort -o x f', 'sort --out=x f', 'sort --output=x f', 'sort -k1 --compress-program=sh f']) expect([c, coveredBy(c)]).toEqual([c, false])
  // ls-remote with a program
  for (const c of ['git ls-remote --upload-pack=sh origin', 'git -C /h/wt ls-remote --upload-pack=sh origin', 'git ls-remote -u sh origin', 'git -C /h/wt ls-remote -u sh origin', 'git -C /h/wt ls-remote --exec=sh origin']) expect([c, coveredBy(c)]).toEqual([c, false])
  expect(coveredBy('git -C /h/wt ls-remote origin')).toBe(true)
  // a user-only settings.json (MCP secrets) stays user-only after the merge
  const f = settingsFile(H, 't7')
  h.files.set(f, JSON.stringify({ permissions: { allow: ['Bash'] }, env: { K: 'v' } }))
  const base = h.host.process.run
  const ran: string[][] = []
  h.host.process.run = async (argv: readonly string[], init?: any) => {
    ran.push([...argv])
    if (argv[0] === 'stat') return { exitCode: 0, stdout: '600\n', stderr: '' }
    return base(argv, init)
  }
  expect((await refreshThreadAllow(h.host, 't7')).state).toBe('written')
  expect(ran.some(a => a[0] === 'chmod' && a[1] === '600' && a[2] === f)).toBe(true)
  h.host.process.run = base
})
