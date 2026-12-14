// 1.0.52: the brief lint ("this brief asks for a forge write by script") fires on a real write ask only; a read-only brief (list PRs, read a build log, read a work item)
// that merely has words like change / update after the read command must NOT trigger it
import { expect, test } from 'claude-code/testing'
import { briefForgeWrite, isForgeWrite } from './forgewrite'

const READ_ONLY = [
  'List the open PRs of the repo with az repos pr list --status active and tell me which ones change the build files.',
  'Use az repos pr list to see the open PRs and then update the README by hand.',
  'Read the failed build log: az pipelines runs show --id 55, then az pipelines build list; do not change anything.',
  'Read work item 7001 with az boards work-item show and summarise it, then update the plan file.',
  'az boards work-item show --id 7001 and report whether its state needs an update',
  'Run gh pr view 3 and update the notes.',
  'gh pr list --state open --json number,title and change nothing; tell me which ones are stale',
  'gh run view 12 --log-failed, then explain what to change in the workflow',
  'Look at the work item, see if the area should change, update me when you know.',
  'We use az devops to track work; update the doc that says so.',
]
const WRITES = [
  'set the PR threads to fixed with curl -X PATCH https://dev.azure.com/org-a/proj-a/_apis/git/repositories/repo-a/pullRequests/42/threads/7 -d \'{"status":"fixed"}\'',
  'then run gh api -X POST repos/o/r/issues/3/comments -f body=hi',
  'run az repos pr update --id 42 --title "x" and report',
  'az boards work-item update --id 7 --state Closed',
  'create the work item: az boards work-item create --type Task --title x',
  'use gh pr comment 5 --body "done" when finished',
  'az repos pr set-vote --id 3 --vote approve',
  'use az repos pr create to open the PR',
  'run az repos pr create.',
  'az boards work-item create a task for it',
  'az --only-show-errors repos pr update --id 1 --title x',
  'az -o json boards work-item update --id 1 --state Closed',
  'az devops extension install --extension-id x',
]

test('a read-only brief does not trip the forge-write brief check', () => {
  for (const b of READ_ONLY) expect(briefForgeWrite(b), b).toBeNull()
})
test('a brief that really asks for a forge write by script still does', () => {
  for (const b of WRITES) expect(briefForgeWrite(b), b).not.toBeNull()
})
test('the brief check never lets through what the strict scan finds in a command-shaped text with a flag', () => {
  for (const b of WRITES) expect(isForgeWrite(b), b).toBe(true) // (the strict scan is still the one of guards and memory)
})
