// For the specs of the built-in Azure DevOps helpers (hooks/ado.test.ts): made-up PR threads and builds, and a fake az + clock (plain JS: no type-check size).
import { run } from '../scripts/ado-core.mjs'

export const T = { org: 'org-a', project: 'proj-a', repo: 'repo-a' }
const C = (id, text, o = {}) => ({ id, content: text, author: { displayName: o.by ?? 'user-a' }, publishedDate: '2026-01-02T10:00:00Z', commentType: o.type ?? 'text', ...(o.parent ? { parentCommentId: o.parent } : {}), ...(o.del ? { isDeleted: true } : {}) })
export const THREADS = {
  value: [
    { id: 11, status: 'active', threadContext: { filePath: '/src/a.ts', rightFileStart: { line: 14 } }, comments: [C(1, 'Rename this\nplease'), C(2, 'Done', { by: 'user-b', parent: 1 }), C(3, '', { del: true }), C(4, 'user-b voted', { type: 'system' })] },
    { id: 12, status: 'fixed', comments: [C(1, 'A general note')] },
    { id: 13, status: 'closed', threadContext: { filePath: '/old.ts', leftFileStart: { line: 3 } }, comments: [C(1, 'Old side')] },
    { id: 14, status: 'wontFix', comments: [C(1, 'Not now')] },
    { id: 15, properties: { CodeReviewThreadType: { $value: 'VoteUpdate' } }, comments: [C(1, 'user-b voted 10', { type: 'system' })] },
    { id: 16, isDeleted: true, status: 'active', comments: [C(1, 'gone')] },
  ],
}
export const B = (id, status, result = '', o = {}) => ({ id, status, result, buildNumber: `2026.${id}`, definition: { id: o.def ?? id, name: o.name ?? `ci-${id}` }, sourceVersion: o.sha ?? '', _links: { web: { href: `https://x/b${id}` } } })
export const PR = o => ({ pullRequestId: 7, status: 'active', mergeStatus: 'succeeded', targetRefName: 'refs/heads/main', ...o })
// build 1 ends at 30 s (succeeded), 2 has failed, 3 runs on
export const BUILDS = (u, now) => (u.includes('/builds/1?') ? B(1, now >= 30_000 ? 'completed' : 'inProgress', now >= 30_000 ? 'succeeded' : '') : u.includes('/builds/2?') ? B(2, 'completed', 'failed') : B(3, 'inProgress'))
// PR 7 merges at 20 s as abcdef1234; that commit's build on main ends at 60 s; a build of another commit (failed) is not followed
export const MERGE = (u, now) =>
  u.includes('/pullRequests/7?')
    ? PR(now >= 20_000 ? { status: 'completed', lastMergeCommit: { commitId: 'abcdef1234' }, autoCompleteSetBy: { id: 'x' } } : { autoCompleteSetBy: { id: 'x' } })
    : u.includes('refs%2Fpull%2F7%2Fmerge')
      ? { value: [B(8, 'completed', 'succeeded')] }
      : { value: [B(9, now >= 60_000 ? 'completed' : 'inProgress', now >= 60_000 ? 'succeeded' : '', { sha: 'abcdef1234' }), B(10, 'completed', 'failed', { sha: 'other' })] }
// answer(url, now): the JSON az would print, or an Error (az failed). The pauses move the clock.
export function fake(answer) {
  const clock = { t: 0, urls: [] }
  const io = { now: () => clock.t, sleep: async ms => { clock.t += ms }, get: async u => { clock.urls.push(u); const a = answer(u, clock.t); if (a instanceof Error) throw a; return a } }
  return { io, clock, go: (argv, allowed = T, cfg = {}) => run(io, argv, { allowed, cfg }) }
}
