import { expect, test } from 'claude-code/testing'
import { fakeHost } from './fake'
import { decide } from './guard'
import { plainPipeline } from './shell'

// 1.0.36 G: the auditor ("refused: cat (redirect, ;, &&, ||, substitution ...)" x10). It only reads, so the harmless shell forms go through:
// 2>&1 (stderr into stdout, no file), a leading ~/ written out and checked against the allowed folders, pipes between allowed commands, cat -n.
// Redirects to files, ;, &&, ||, substitution, backgrounding and a path outside the allowed folders stay refused.
const thread = { kind: 'thread', id: 't1' } as const
const setup = () => {
  const h = fakeHost(null)
  h.files.set('/h/.lean-agent/projects.json', JSON.stringify({ app: { path: '/r/app' } }))
  return h
}
const ask = (h: any, type: string, command: string) => decide(h.host, { role: thread, cwd: '/r/app', agentType: type, agentId: 'x1' }, { tool: 'Bash', command })

const TABLE: [string, boolean][] = [
  // allowed
  ['cat -n /r/app/a.ts', true],
  ['cat /r/app/a.ts 2>&1', true],
  ['cat /r/app/a.ts 2>&1 | head -40', true],
  ['cat -n /r/app/a.ts | head -80', true],
  ['cat /r/app/a.ts | tail -20', true],
  ['cat /r/app/a.ts | wc -l', true],
  ['cat /r/app/a.ts | grep -n foo', true],
  ['cat /r/app/a.ts /r/app/b.ts', true],
  ['cat "/r/app/dir with space/a b.ts"', true],
  ["cat '/r/app/dir with space/a b.ts' | head -5", true],
  ['cat /r/app/a.ts 2>/dev/null', true],
  ['cat ~/.lean-agent/threads/t1/scratch/x.py', true],
  ['cat -n ~/.lean-agent/threads/t1/scratch/x.py | head -50', true],
  ['head -50 /r/app/a.ts 2>&1', true],
  ['grep -n foo /r/app/a.ts 2>&1 | head', true],
  ['ls -la /r/app 2>&1', true],
  ['rg foo /r/app 2>&1 | head -20', true],
  ['wc -l /r/app/a.ts 2>&1', true],
  ['cat /r/app/*.ts', true],
  ['git log --oneline -5 2>&1', true],
  ['git diff --stat 2>&1 | tail -5', true],
  ['sed -n 1,20p /r/app/a.ts | cat -n', true],
  ['cat -n /r/app/a.ts 2>&1 | grep -n foo | head -3', true],
  // refused: a write, another command, an expansion, a path outside
  ['cat /r/app/a.ts > /r/app/out.txt', false],
  ['cat /r/app/a.ts >> /tmp/x', false],
  ['cat /r/app/a.ts 2>/tmp/err', false],
  ['cat /r/app/a.ts 2>&1 > out', false],
  ['cat /r/app/a.ts 2>&1 >/dev/null', false],
  ['cat /r/app/a.ts ; echo hi', false],
  ['cat /r/app/a.ts && cat /r/app/b.ts', false],
  ['cat /r/app/a.ts || true', false],
  ['cat /r/app/a.ts 2>&1;rm x', false],
  ['cat $(echo /r/app/a.ts)', false],
  ['cat `echo /r/app/a.ts`', false],
  ['cat /r/app/a.ts &', false],
  ['cat /r/app/a.ts |& head', false],
  ['cat /r/app/a.ts | sh', false],
  ['cat /r/app/a.ts | tee /r/app/x', false],
  ['cat /etc/passwd', false],
  ['cat ~/.ssh/id_rsa', false],
  ['cat ~root/x', false],
  ['cat ~', false],
  ['cat $HOME/x', false],
  ['cat < /r/app/a.ts', false],
  ['cat /r/app/a.ts 1>&2', false],
  ['cat /r/app/../../etc/passwd', false],
  ['cat -x /r/app/a.ts', false],
  ['tail -f /r/app/a.ts 2>&1', false],
  ['cat /r/app/a.ts 2>&1x', false],
  ['cat /r/app/a.ts a2>&1', false],
]

test(`auditor: ${TABLE.length} commands, the harmless read-only forms pass and every write or other shell form is refused`, async () => {
  expect(TABLE.length).toBeGreaterThanOrEqual(25)
  const h = setup()
  const bad: string[] = []
  for (const [c, ok] of TABLE) {
    const r = await ask(h, 'lean-agent:auditor', c)
    if (ok ? r !== null : r === null) bad.push(`${ok ? 'allowed' : 'refused'}: ${c} -> ${String(r).slice(0, 90)}`)
  }
  expect(bad).toEqual([])
})

test('the readers, the explorer and the reviewer (any shell command that writes nothing) are unchanged; a foreign or unknown type still gets nothing', async () => {
  const h = setup()
  for (const t of ['lean-agent:reader-haiku', 'lean-agent:reader-sonnet', 'lean-agent:reviewer', 'lean-agent:explorer']) {
    expect(await ask(h, t, 'cat -n /r/app/a.ts 2>&1 | head -40'), t).toBeNull()
    expect(await ask(h, t, 'cat /r/app/a.ts > /r/app/out.txt'), t).toContain('a reader')
  }
  expect(await ask(h, 'other:auditor', 'cat -n /r/app/a.ts 2>&1')).not.toBeNull() // only OUR auditor has the built-in list
  expect(await ask(h, 'lean-agent:auditor', 'cat /r/app/a.ts; id')).toContain('2>&1')
  // the refusal says what is allowed now
  expect(await ask(h, 'lean-agent:auditor', 'cat /r/app/a.ts > x')).toContain('a pipe between allowed commands')
})

test('plainPipeline: 2>&1 and ~/ only when asked for; the plain scanner is unchanged without the options', () => {
  expect(plainPipeline('cat a 2>&1')).toBeNull()
  expect(plainPipeline('cat ~/a')).toBeNull()
  expect(plainPipeline('cat a 2>&1 | head', { devnull: true })).toEqual([['cat', 'a'], ['head']])
  expect(plainPipeline('cat ~/a', { home: '/h' })).toEqual([['cat', '/h/a']])
  expect(plainPipeline('cat "~/a"', { home: '/h' })).toEqual([['cat', '~/a']])
  expect(plainPipeline('cat ~x/a', { home: '/h' })).toBeNull()
  expect(plainPipeline('cat a 2>&1 &', { devnull: true })).toBeNull()
})
