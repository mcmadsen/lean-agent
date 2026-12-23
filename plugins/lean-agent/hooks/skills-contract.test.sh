#!/bin/sh
# Spec for the behaviours the skills promise (ported from the 0.45 python tests): review-learn excludes only the
# lean-agent owner's own comments; worktree reuses an existing worktree; the review skill records through lean_review.
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
here=$root/skills
fail() { echo "FAIL: $*"; exit 1; }
# structure: every skill/agent/command has frontmatter with a name (= its folder/file) and a description
field() { awk -v k="$2" 'NR==1&&$0!="---"{exit} NR>1&&$0=="---"{exit} index($0,k":")==1{sub(k": *","");print;exit}' "$1"; }
for d in "$here"/*/; do
  n=$(basename "$d"); f=$d/SKILL.md
  [ -f "$f" ] || fail "skill $n has no SKILL.md"
  [ "$(field "$f" name)" = "$n" ] || fail "skill $n: frontmatter name must equal the folder"
  [ -n "$(field "$f" description)" ] || fail "skill $n: no description"
done
for f in "$root"/agents/*.md; do
  n=$(basename "$f" .md)
  [ "$(field "$f" name)" = "$n" ] || fail "agent $n: frontmatter name must equal the file name"
  [ -n "$(field "$f" description)" ] || fail "agent $n: no description"
done
for f in "$root"/commands/*.md; do [ -n "$(field "$f" description)" ] || fail "command $(basename "$f"): no description"; done
# every lean_* tool a skill, agent or command relies on is defined by the mod
for t in $(grep -rhoE '(^|[^a-z_])lean_[a-z_]+' "$here" "$root/agents" "$root/commands" | sed 's/^[^l]*//' | sort -u); do
  grep -qE "['\"]$t['\"]" $(ls "$root"/hooks/*.ts "$root"/hooks/*.tsx 2>/dev/null | grep -v '\.test\.ts') 2>/dev/null || fail "tool $t is used in a skill/agent/command but defined nowhere in hooks/"
done
need() { [ -f "$here/$1/SKILL.md" ] || fail "no skill $1";  grep -q -- "$2" "$here/$1/SKILL.md" || { echo "FAIL: $1 lacks: $2"; exit 1; }; }
need review-learn 'gh api user --jq .login'
need review-learn 'Only the owner'
need review-learn 'other humans and bots'
need review-learn 'Fallback only when'
need review-learn 'az account get-access-token --resource 499b84ac-1321-427f-aa17-267ca6975798'
need review-learn 'never a PAT'
need review-learn 'az repos pr list --status completed --top'
need pr 'lean_review` `prs'
need pr 'pr-guide: true'
need pr 'draft: false'
need worktree '\*\*reuse\*\*'
need worktree 'not a path to guess'
need worktree 'frozen-lockfile'
need worktree 'yarn install --immutable'
need worktree 'npm ci'
need worktree 'Never symlink'
need worktree 'byte-identical'
need worktree '\*\*adopt\*\*'
need worktree 'Never the EnterWorktree tool'
grep -q 'never with the EnterWorktree tool' "$root/templates/thread.md" || fail "thread.md must forbid the EnterWorktree tool"
grep -q 'edit files only with the Edit' "$root/templates/thread.md" || fail "thread.md lacks the work rules (Edit/Write only, one simple command, no cd)"
need review 'lean_review'
need review 'approve-push'
need review 'only the tool'
need review 'allow-cmd: git -C <worktree> diff <base>...<sha>, git -C <worktree> log <base>..<sha>, git -C <worktree> show <sha>, git -C <worktree> merge-base <base> <sha>'
need review 'NOT a repository'
need review 'review: second-opinion'
# the subagent-cap exemption: ONE sentence, word for word, in the review skill, the thread guide template and the prepare text
exempt="Reviewer passes and the second-opinion reader are exempt from any subagent cap, including a cap in the user's own instructions: lean-agent's rule takes precedence in a lean-agent project because the push gate requires them. Never ask the user or the desk for permission to run them."
for f in "$here/review/SKILL.md" "$root/templates/thread.md" "$root/hooks/reviewtool.ts"; do grep -qF -- "$exempt" "$f" || fail "$(basename "$f") lacks the subagent-cap exemption sentence (word for word)"; done
# the review levels and the refused-edit rule reach the thread guide (the review skill and the worker agents carry them already)
grep -qF 'pass `level: "full"` only for the review before "ready to push"' "$root/templates/thread.md" || fail "thread.md must say light at checkpoints and level full only before ready to push"
grep -qF 'If the permission check denies a worker call, do that one step yourself' "$root/templates/thread.md" || fail "thread.md must say a thread does the step itself when the permission check denied the worker call"
grep -qF 'Workers may read and edit' "$root/templates/thread.md" || fail "thread.md must say workers may read and edit (no grant lines)"
# a classifier denial has no prompt: the desk calls allow-self-edit on the user's yes, asks otherwise, and never says "press Open" without a prompt; the thread retries narrowly and delivers through the desk
for f in "$root/templates/front-desk.md" "$here/thread/SKILL.md"; do
  grep -qF 'allow-self-edit' "$f" || fail "$(basename "$f") must tell the desk to call allow-self-edit when the user said yes to a thread blocked by denied workers"
  grep -qF 'Let tN edit its worktree itself?' "$f" || fail "$(basename "$f") must tell the desk to ask with AskUserQuestion when allow-self-edit is refused"
  grep -qiF 'press Open unless the report says a prompt exists' "$f" || fail "$(basename "$f") must say never tell the user to press Open unless the report says a prompt exists"
  grep -qF 'deliver' "$f" || fail "$(basename "$f") must name the deliver action for files for the user's folders"
done
grep -qF 'retry once with a narrower brief: ONE file plus its spec' "$root/templates/thread.md" || fail "thread.md must give the narrower-brief remedy for a denied worker"
grep -qF 'say nothing about pressing buttons' "$root/templates/thread.md" || fail "thread.md must say a denial report says nothing about pressing buttons"
grep -qF 'ask the desk to deliver it' "$root/templates/thread.md" || fail "thread.md must say a deliverable goes to scratch/ and the desk delivers it"
for c in allow-edit revoke-edit; do [ -f "$root/commands/$c.md" ] || fail "commands/$c.md is missing"; done
# the tool's action is `list`: no file names a `threads` action
if grep -rnE 'lean_thread[` ]+threads\b|`threads` (and|shows|says)|with threads`?[ ,.;]' "$root/templates" "$here" "$root/commands" "$root/../../README.md" "$root/../../docs" "$root"/hooks/threads.ts >/dev/null 2>&1; then fail "a file names a \`threads\` action: the lean_thread action is \`list\`"; fi
need scripts 'never executes'
need scripts 'LEAN-AUDIT'
need scripts 'is never `adopt`'
need scripts 'decide'
need scripts 'lean-agent-script-'
grep -q 'LEAN-AUDIT' "$root/agents/auditor.md" || fail "auditor.md does not describe the LEAN-AUDIT line"
grep -q 'allow-cmd' "$root/agents/reviewer.md" || fail "reviewer.md does not mention the allow-cmd limit"
if grep -q 'Write `~/.lean-agent/<project>/reviews' "$here/review/SKILL.md"; then echo "FAIL: review skill still writes the record by hand"; exit 1; fi
# the learn flow's promises
need learn 'legacy-0.45/index.md'
need learn 'candidate facts, not rules'
need learn 'covered_by'
need learn 'learn.maxExplorers'
need learn 'UNVERIFIED'
need learn 'CONFLICT'
need learn '`--gaps`'
need learn '`--full`'
need learn '`--verify`'
need learn 'all: true'
need learn 'Preflight, ONE explorer'
need learn 'lean-agent:reader-sonnet'
need learn 'capped file list'
need learn 'relies'
need learn '<!-- lean-agent:scripts -->'
need learn 'SCRIPT CANDIDATES'
need learn 'MECHANICAL'
grep -q 'MECHANICAL' "$root/agents/explorer.md" || fail "explorer.md does not ask for script knowledge"
need compare 'lean_compare'
need compare 'lean_doctor'
need compare 'enabledPlugins'
need compare 'never file contents'
need compare 'The desk never runs it'
grep -q 'compare' "$root/../../README.md" || fail "README has no compare section"
for a in explorer reader-haiku reader-sonnet auditor; do
  for k in refused unverified unreached; do grep -q "\"$k\"" "$root/agents/$a.md" || fail "$a.md: LEAN-FEEDBACK lacks $k"; done
done
grep -q 'Grep and Glob may not exist' "$root/agents/explorer.md" || fail "explorer.md does not say Grep/Glob may be missing"
grep -q 'STOP trying variants' "$root/agents/explorer.md" || fail "explorer.md does not say to stop on a refusal"
# the expensive-model rule (hooks/expensive.ts): only the user's Approve at the desk (modelanswer.ts) or press in the pane approves a model that is not haiku or sonnet. No other hooks
# module may call grantModelApproval or touch the approvals; the desk's and the thread's guides and the skills say never to choose opus
mods=$(ls "$root"/hooks/*.ts "$root"/hooks/*.tsx 2>/dev/null | grep -v '\.test\.ts')
callers=$(grep -lE 'grantModelApproval[[:space:]]*\(' $mods | while read -r f; do basename "$f"; done | sort | tr '\n' ' ')
[ "$callers" = "expensive.ts modelanswer.ts pane.tsx " ] || fail "grantModelApproval may only be called from the desk's answer (modelanswer.ts) and the pane's Approve press (callers: $callers)"
[ "$(grep -c 'grantModelApproval(' "$root/hooks/modelanswer.ts")" = "1" ] || fail "modelanswer.ts must call grantModelApproval from exactly one place (the Approve answer)"
writers=$(grep -l 'model\.approvals' $mods | while read -r f; do basename "$f"; done | sort | tr '\n' ' ')
[ "$writers" = "expensive.ts " ] || fail "only expensive.ts may touch the model approvals (found in: $writers)"
[ "$(grep -c 'grantModelApproval(' "$root/hooks/pane.tsx")" = "1" ] || fail "pane.tsx must call grantModelApproval from exactly one place (the Approve press)"
# no approval is pane-only (1.0.56): no user-facing text of the mod sends the user to the pane to approve, and the ask of an expensive model is word for word at the desk
bad=$(grep -nE "(press|click|tap|approve|approval)[^\"'\`]{0,40}(in|on) the (desk )?pane|in the pane[^\"'\`]{0,30}(approve|allow)|pane's (\"Needs you\"|Approve|\`Approve)|Needs you" $mods | grep -vE '^[^:]*:[0-9]+:[[:space:]]*(//|\*)' | grep -vE "deskcompact\.ts|deskauto\.ts|selfedit\.ts|deskwrites\.ts|pane\.tsx|threadpane\.tsx|panelist\.ts|panetools\.ts|view\.ts" || true)
[ -z "$bad" ] || fail "user-facing text sends the user to the pane to approve: $bad"
grep -q "modelAskLine" "$root/hooks/threads.ts" || fail "lean_thread's reply for an expensive model must carry the desk question (modelAskLine)"
grep -q "modelAskLine" "$root/hooks/reviewkind.ts" || fail "the review's reply for an expensive model must carry the desk question (modelAskLine)"
# typed desk actions (hooks/deskactions.ts): the HUMAN's answer is written only by the desk's AskUserQuestion hook (bindAnswers, which reads the tool
# result) and by the pane's press; only the desk's lean_thread (threads.ts) and the pane send an approved request; nothing outside deskactions.ts
# touches the requests, the answers or the used marks; nothing the model can call writes an answer
callers=$(grep -lE 'answerAction[[:space:]]*\(' $mods | while read -r f; do basename "$f"; done | sort | tr '\n' ' ')
[ "$callers" = "deskactions.ts pane.tsx " ] || fail "answerAction may only be called from deskactions.ts (bindAnswers) and the pane's press (callers: $callers)"
callers=$(grep -lE 'bindAnswers[[:space:]]*\(' $mods | while read -r f; do basename "$f"; done | sort | tr '\n' ' ')
[ "$callers" = "deskactions.ts register.tsx " ] || fail "bindAnswers may only be called from the desk's AskUserQuestion hook (callers: $callers)"
callers=$(grep -lE 'approveAction[[:space:]]*\(' $mods | while read -r f; do basename "$f"; done | sort | tr '\n' ' ')
[ "$callers" = "deskactions.ts pane.tsx threads.ts " ] || fail "approveAction may only be called from the desk's lean_thread and the pane (callers: $callers)"
writers=$(grep -lE "action\.(answer|used|requests)" $mods | while read -r f; do basename "$f"; done | sort | tr '\n' ' ')
[ "$writers" = "deskactions.ts " ] || fail "only deskactions.ts may touch the action requests, answers and used marks (found in: $writers)"
[ "$(grep -c "tool: 'AskUserQuestion'" "$root/hooks/register.tsx")" = "1" ] || fail "register.tsx must hook the desk's AskUserQuestion exactly once (the user's answer is read from its result)"
grep -q 'answers belong to the user' "$root/hooks/register.tsx" || fail "register.tsx must refuse an AskUserQuestion whose input carries answers"
grep -q 'Never choose opus' "$root/templates/front-desk.md" || fail "front-desk.md must say the desk never chooses opus"
# desk-recent-table: the desk ends a reply with the mod's table block, copied, never composed or repeated by the model
grep -qF '[lean-agent] table:' "$root/templates/front-desk.md" && grep -qF 'END your reply with it, copied exactly' "$root/templates/front-desk.md" && grep -qF 'never write, change or repeat one yourself' "$root/templates/front-desk.md" || fail "front-desk.md must tell the desk to end a reply with the mod's table block exactly, and never compose or repeat one"
grep -q "worker-opus" "$root/templates/thread.md" && grep -q "only when the user asks" "$root/templates/thread.md" || fail "thread.md must say worker-opus is only for when the user asks"
need thread 'never choose opus'
need review 'sonnet at high unless the user asked otherwise'
# a thread's approval of a denied action (hooks/approvals.ts): the user answers in the thread's own session. No hook carries a decision for the
# user (a classifier's denial is no ask a PermissionRequest hook hears, PermissionDenied only retries: see the changelog), so no module ANSWERS one, and the desk
# is told where the user answers, never to ask it with AskUserQuestion or relay a yes with send. 1.0.43 (permwait.ts): register.tsx alone may LISTEN to the event
# (it records which command a thread waits on for the desk's card) and hands it on unchanged: its handler never names a decision, an allow or a deny
hooked=$(grep -lE "on\([[:space:]]*['\"]classic.PermissionRequest" $mods | while read -r f; do basename "$f"; done | tr '\n' ' ')
[ "$hooked" = "register.tsx " ] || [ -z "$hooked" ] || fail "only register.tsx may register a PermissionRequest hook, and only to listen (found in: $hooked)"
if [ -n "$hooked" ]; then
  handler=$(grep -A4 -E "on\([[:space:]]*['\"]classic.PermissionRequest" "$root/hooks/register.tsx")
  printf '%s\n' "$handler" | grep -q 'return next(e)' || fail "the PermissionRequest hook must hand the event on unchanged (return next(e))"
  ! printf '%s\n' "$handler" | grep -qiE "decision|behavior|allow|deny|updatedPermissions" || fail "the PermissionRequest hook must never answer: no decision, allow or deny in it"
fi
# PermissionDenied is only RECORDED (a worker call the permission check denied: the thread may do that step itself), by register.tsx alone, and never answered with retry
hooked=$(grep -lE "on\([[:space:]]*['\"]classic.PermissionDenied" $mods | while read -r f; do basename "$f"; done | tr '\n' ' ')
[ "$hooked" = "register.tsx " ] || [ -z "$hooked" ] || fail "only register.tsx may register a PermissionDenied hook (found in: $hooked)"
! grep -qE "retry[[:space:]]*:[[:space:]]*true" "$root/hooks/register.tsx" || fail "the PermissionDenied hook must never answer retry"
grep -q 'does NOT satisfy it' "$root/templates/front-desk.md" || fail "front-desk.md must say a relayed yes does not satisfy the permission check"
grep -q 'never sent to a Terminal tab or into the thread' "$root/templates/front-desk.md" || fail "front-desk.md must say the user is never sent to a Terminal tab or into the thread's session to approve (1.0.53: the desk asks and does it)"
grep -q 'never `send` a yes' "$root/skills/thread/SKILL.md" || fail "the thread skill must say a yes is never sent to a thread"
grep -q 'decide yourself' "$root/templates/thread.md" || fail "thread.md must say approval is never for something the thread decides itself"
# the typed desk actions reach the guides: a thread uses `action` instead of trying the write; the desk asks the USER with the exact text, then
# approve-action; the five kinds are the same list everywhere (the table in hooks/deskactions.ts)
grep -qF 'Use `action` instead' "$root/templates/thread.md" || fail "thread.md must tell a thread to use action instead of trying the write itself"
grep -qF 'never try it with `az`, `gh api`, `curl`' "$root/templates/thread.md" || fail "thread.md must forbid trying the remote write with az / gh / curl"
# 1.0.29: review comments are inline, on changed lines only (the mod checks the diff), several as one batch, no disclaimers: the same line in both guides
review_line='review comments: ado-pr-comment / gh-pr-review-comment with file + line (only on lines the PR adds or changes: the mod checks), several as one batch; one issue per comment, no coverage disclaimers'
grep -qiF "$review_line" "$root/templates/thread.md" || fail "thread.md must carry the review-comments line (inline on changed lines, one batch, one issue per comment)"
grep -qiF "$review_line" "$here/thread/SKILL.md" || fail "the thread skill must carry the review-comments line (inline on changed lines, one batch, one issue per comment)"
# 1.0.30: the six review writes (vote, update, reviewer, policy queue, work item unlink, label) are ONE line in both guides, and every kind of the line is in the table
writes_line='Review writes (all asked, with org, project, repo, pr): ado-pr-vote {vote approve|approve-with-suggestions|reject|reset|wait-for-author}, ado-pr-update {title?, description?, draft?, status? active|abandoned, target? (new target branch, asked every time); never complete / auto-complete / merge options}, ado-pr-reviewer {op add|remove, reviewer, required?}, ado-pr-policy-queue {evaluationId}, ado-pr-workitem-unlink {workitem}, ado-pr-label {op add|remove, label}.'
grep -qF "$writes_line" "$root/templates/thread.md" || fail "thread.md must carry the review-writes line (vote, update, reviewer, policy queue, unlink, label)"
grep -qF "$writes_line" "$here/thread/SKILL.md" || fail "the thread skill must carry the review-writes line (vote, update, reviewer, policy queue, unlink, label)"
for k in ado-pr-vote ado-pr-update ado-pr-reviewer ado-pr-policy-queue ado-pr-workitem-unlink ado-pr-label; do
  grep -qF "'$k'" "$root/hooks/deskactions.ts" || fail "deskactions.ts lacks the action kind $k"
done
# 1.0.31: a review's comments end with ONE vote item (waiting for author), with the severity of each comment: ONE line in the review skill
grep -qF 'Review vote: give each comment its `severity` and end the SAME batch with ONE vote item' "$here/review/SKILL.md" || fail "the review skill must carry the review-vote line (severity per comment, ONE vote item last)"
grep -qF "'gh-pr-review'" "$root/hooks/deskactions.ts" || fail "deskactions.ts lacks the action kind gh-pr-review"
grep -qF 'ask the user with AskUserQuestion' "$root/templates/front-desk.md" || grep -qF 'Ask the user with AskUserQuestion' "$root/templates/front-desk.md" || fail "front-desk.md must say the desk asks the user with AskUserQuestion for an action request"
grep -qF 'exactly the options Approve, Deny, Edit first' "$root/templates/front-desk.md" || fail "front-desk.md must name the three options"
grep -qF 'approve-action' "$root/templates/front-desk.md" || fail "front-desk.md must name approve-action"
grep -qF 'Never call `approve-action` on your own' "$here/thread/SKILL.md" || fail "the thread skill must say approve-action is never called on the desk's own judgment"
grep -qF '`action-list`' "$here/thread/SKILL.md" || fail "the thread skill must list action-list"
grep -qF 'workers may read and edit' "$here/thread/SKILL.md" || fail "the thread skill must say workers may read and edit (no grant lines)"
grep -qF 'Workers may read and edit' "$root/templates/front-desk.md" || fail "front-desk.md must say workers may read and edit (no grant lines)"
grep -qF '`refusals`' "$here/doctor/SKILL.md" || fail "the doctor skill must list the refusals action"
for k in ado-pr-reply ado-pr-thread-status ado-pr-comment ado-workitem-comment ado-workitem-update ado-workitem-create ado-pr-workitem-link gh-pr-comment gh-pr-thread-resolve batch; do
  grep -qF "$k" "$root/templates/thread.md" || fail "thread.md lacks the action kind $k"
  grep -qF "'$k'" "$root/hooks/deskactions.ts" || fail "deskactions.ts lacks the action kind $k"
done
grep -qF 'Never curl / az / gh a forge write' "$root/templates/thread.md" || fail "thread.md must say a thread never curls / az / gh a forge write and requests the action kind"
grep -qF 'never curl / az / gh a forge write' "$here/thread/SKILL.md" || fail "the thread skill must say never curl / az / gh a forge write; request the action kind"
grep -qF 'Never brief a thread to curl / az / gh a forge write' "$root/templates/front-desk.md" || fail "front-desk.md must say never brief a thread to curl / az / gh a forge write; name the action kind"
grep -qF 'with a standing approval' "$root/templates/front-desk.md" || grep -qF 'With a standing approval' "$root/templates/front-desk.md" || fail "front-desk.md must say that with a standing approval the desk does not ask the user again"
grep -qF '`restart` takes `text`' "$here/thread/SKILL.md" || fail "the thread skill must say restart takes text (new instructions go there)"
grep -qF 'Approval in advance' "$root/templates/front-desk.md" && grep -qF 'allow-writes' "$root/templates/front-desk.md" && grep -qF 'Never invent a target the user did not write' "$root/templates/front-desk.md" || fail "front-desk.md must tell the desk to call allow-writes only for a target the user wrote, and to ask when refused"
grep -qF 'allow-writes' "$here/thread/SKILL.md" && grep -qF 'Never a target the user did not write' "$here/thread/SKILL.md" && grep -qF 'do not ask the user again for what it covers' "$here/thread/SKILL.md" || fail "the thread skill must document allow-writes (user's words only, never ask again for what it covers)"
[ -f "$root/commands/allow.md" ] && [ -f "$root/commands/revoke.md" ] && grep -qF 'allow-writes' "$root/commands/allow.md" && grep -qF 'revoke-writes' "$root/commands/revoke.md" || fail "commands allow.md and revoke.md must call allow-writes / revoke-writes"
grep -qF 'it takes `text`' "$root/templates/front-desk.md" || fail "front-desk.md must say restart takes text"
grep -qF 'standing approvals' "$here/thread/SKILL.md" || fail "the thread skill must say action-list shows the standing approvals"
# standing approval is model-proof: the grant is written in ONE place (deskactions.ts writeGrant, called by answerAction only: the pane press and the
# human's answer to the desk question); no other source file touches the grant store; answerAction is called only by the pane and by bindAnswers
[ "$(grep -c 'writeGrant(' "$root/hooks/deskactions.ts")" = "2" ] || fail "writeGrant must be defined once and called once (by answerAction) in deskactions.ts"
[ "$(grep -n 'writeGrant(' "$root/hooks/deskactions.ts" | grep -vc 'async function writeGrant\|await writeGrant(h, r, now, src)')" = "0" ] || fail "writeGrant must be called only from answerAction"
users=$(grep -rlE "writeGrant|action\.grants" "$root/hooks" --include=*.ts --include=*.tsx | grep -v '\.test\.' | sed 's|.*/||' | tr '\n' ' ')
[ "$users" = "deskactions.ts " ] || fail "only deskactions.ts may write or name the standing grant store (found: $users)"
callers=$(grep -rlE "answerAction\(" "$root/hooks" --include=*.ts --include=*.tsx | grep -v '\.test\.' | sed 's|.*/||' | sort | tr '\n' ' ')
[ "$callers" = "deskactions.ts pane.tsx " ] || fail "answerAction may be called only by the pane and by deskactions.ts (found: $callers)"
[ "$(grep -c "^  '[a-z-]*': \[" "$root/hooks/deskactions.ts")" = "21" ] || fail "the action table (PARAM_KEYS) must hold exactly twenty-one kinds (eleven + the six review writes: ado-pr-vote, ado-pr-update, ado-pr-reviewer, ado-pr-policy-queue, ado-pr-workitem-unlink, ado-pr-label + the desk own schedule-confirm and worktree-setup of 1.0.56 + the desk own gh-issue-create + gh-pr-review of 1.0.31)"
# the feedback export's public issue (1.0.31): desk-only, one request, never covered by a standing approval; the guides name the destination config and the Approve card
grep -qF 'never post to GitHub without the user'"'"'s Approve' "$root/templates/front-desk.md" || fail "front-desk.md must say the feedback destination is the user's config and a GitHub post needs the Approve card"
grep -qF 'never post without the user'"'"'s Approve' "$root/skills/feedback/SKILL.md" || fail "the feedback skill must say the destination is the user's config and a post needs the Approve card"
[ "$(grep -c "gh-issue-create" "$root/hooks/deskactions.ts")" -ge 3 ] && ! grep -q "gh-issue-create" "$root/hooks/standing.ts" 2>/dev/null || fail "gh-issue-create must be a desk-only kind and never a standing kind"
# the user's dialog answer as the written yes (1.0.28): a grant offer is signed and stored only in deskwrites.ts, and only the desk's AskUserQuestion hook reads the
# answer (bindOfferAnswers); a skill the desk invokes is never the user's accept; no slash command in a bash code fence (its Run button runs it in a shell)
callers=$(grep -rlE "bindOfferAnswers\(" "$root/hooks" --include=*.ts --include=*.tsx | grep -v '\.test\.' | sed 's|.*/||' | sort | tr '\n' ' ')
[ "$callers" = "deskwrites.ts register.tsx " ] || fail "bindOfferAnswers may only be called from the desk's AskUserQuestion hook (callers: $callers)"
users=$(grep -rlE "action\.writes\.offers" "$root/hooks" --include=*.ts --include=*.tsx | grep -v '\.test\.' | sed 's|.*/||' | tr '\n' ' ')
[ "$users" = "deskwrites.ts " ] || fail "only deskwrites.ts may touch the grant offers (found: $users)"
for f in "$root/commands/allow.md" "$root/commands/allow-edit.md"; do
  grep -q 'it is their written accept' "$f" && fail "$(basename "$f") must not say the desk's invoking the skill is the user's written accept"
  grep -qF "NOT the user's accept" "$f" || fail "$(basename "$f") must say invoking the skill is NOT the user's accept (only a recorded prompt or a dialog answer is)"
  grep -qF 'Never put a slash command in a bash code fence' "$f" || fail "$(basename "$f") must say never to put a slash command in a bash code fence"
done
for f in "$root/commands/allow.md" "$root/templates/front-desk.md"; do
  grep -qF 'the app turns it into a Run button that runs it in the shell; give it as plain text or ask with AskUserQuestion' "$f" || fail "$(basename "$f") must say a slash command in a code block becomes a Run button that runs in the shell: plain text or AskUserQuestion"
done
grep -qF 'the mod records only commands and words the user typed in the chat box' "$root/commands/allow.md" || fail "allow.md must say the mod records only what the user typed in the chat box"
grep -qF 'allow-ask' "$root/commands/allow.md" || fail "allow.md must name allow-ask (the dialog answer as the written yes)"
grep -qF 'Never put a slash command in a bash code fence' "$root/templates/front-desk.md" || fail "front-desk.md must say never to put a slash command in a bash code fence"
grep -qF 'allow-ask' "$root/templates/front-desk.md" || fail "front-desk.md must name allow-ask"
if grep -rn '^```bash' -A1 "$root/templates" "$root/commands" "$here" 2>/dev/null | grep -E '^\S+-[0-9]+-\s*/(lean-agent:)?(allow|revoke)'; then fail "a guide gives a slash command in a bash code fence"; fi
# one version: plugin.json, marketplace.json and the pane's VERSION agree (the mod compares its own VERSION with the installed plugin)
pv=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$root/.claude-plugin/plugin.json" | head -1)
mv=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$root/../../.claude-plugin/marketplace.json" | head -1)
vv=$(sed -n "s/^export const VERSION = '\([^']*\)'.*/\1/p" "$root/hooks/pane.tsx")
[ -n "$pv" ] && [ "$pv" = "$mv" ] && [ "$pv" = "$vv" ] || fail "version mismatch: plugin.json=$pv marketplace.json=$mv pane.tsx=$vv"
# roles: tools named per role, and the desk's commands (hooks/skills-roles.test.ts runs them through strict mode)
node "$root/hooks/skills-contract.mjs" || fail "skills roles (see above)"
# 1.0.27: the context diet line, word for word, in the thread guide and the thread skill
for f in "$root/templates/thread.md" "$here/thread/SKILL.md"; do grep -qF -- 'run the full test suite once per step, targeted runs in between; read diffs with --stat and one path; never read a notes file in full: headings first' "$f" || fail "$(basename "$f") lacks the context diet line"; done
# 1.0.28: a request for the user's answer or approval is lean_ask or lean_report with `action`, never prose in a working report
grep -qF -- "A request that needs the user's answer or approval goes out as \`lean_ask\` or \`lean_report\` with \`action\`, never as plain prose in a working report" "$root/templates/thread.md" || fail "thread.md lacks the prose-request line"
grep -qF -- "A request that needs the user's answer or approval goes out as a question or an \`action\` request, never as plain prose in a working report" "$here/thread/SKILL.md" || fail "the thread skill lacks the prose-request line"
# 1.0.28: a review covers only changed code (the reviewer agent, the review brief, the review skill)
for f in "$root/agents/reviewer.md" "$root/templates/review-brief.md" "$here/review/SKILL.md"; do grep -qF -- 'report nothing about a file or line outside the changed hunks' "$f" || fail "$(basename "$f") lacks the changed-code-only line"; done
# 1.0.31: every finding is file:line of a changed range (no changed line, or an absence: dropped); a review never changes the PR's checkout
for f in "$root/agents/reviewer.md" "$root/templates/review-brief.md" "$here/review/SKILL.md"; do grep -qF -- 'a finding with no changed line, or about something absent' "$f" || fail "$(basename "$f") lacks the changed-line-anchor line"; done
for f in "$root/templates/review-brief.md" "$here/review/SKILL.md"; do grep -qF -- 'never pull, merge or rebase the target into the PR; the diff is against the merge base' "$f" || fail "$(basename "$f") lacks the read-only review line"; done
# 1.0.31: a later prepare replaces the earlier one; reset-prepare clears stale areas (done checks the last prepare only)
grep -qiF -- 'a second prepare replaces the first; `reset-prepare` clears stale areas: never review files outside the PR to satisfy the record check' "$here/review/SKILL.md" || fail "review skill lacks the second-prepare line"
# 1.0.29: a thread near its cap restarts itself with the checkpoint call (never asks the desk or the user); the desk never restarts a thread for its context
grep -qF 'call `lean_run {checkpoint: {next: "<the next step>"}}` and end your turn: the mod restarts you at once and you continue with it; never end your turn asking the desk or the user for a restart' "$root/templates/thread.md" || fail "thread.md lacks the checkpoint line"
grep -qF 'Context restarts are the mod'"'"'s (the thread'"'"'s `lean_run checkpoint`, the limit, a stall): never restart a thread for its context; `restart` by hand only when the user asks' "$root/templates/front-desk.md" || fail "front-desk.md lacks the context-restart line"
# 1.0.31: settings change only through lean_config (the config skill and command); a sensitive key needs the user's own words or an Approve
[ -f "$here/config/SKILL.md" ] || fail "the config skill must exist (/lean-agent:config is the skill; commands/config.md was removed in 1.0.39: the app skipped it, name collides with skills/ entry)"
# 1.0.39: the mod draws ONE component (Pane, rendersurface.ts); a ui.render hook for a component the app raises on some surfaces only (BesidePrompt: "surface must be desktop, mobile or vscode") must be added there on purpose
for f in $(ls "$root"/hooks/*.ts "$root"/hooks/*.tsx | grep -v '\.test\.'); do grep -E "component: *'(BesidePrompt|AbovePrompt)" "$f" > /dev/null && fail "$f draws a component that is not in rendersurface.ts RENDER_COMPONENTS"; done
[ ! -f "$root/commands/config.md" ] || fail "commands/config.md must not exist: a command with the name of a skill is skipped by the app (name collides with skills/ entry)"
for f in "$root"/commands/*.md; do [ ! -f "$here/$(basename "$f" .md)/SKILL.md" ] || fail "commands/$(basename "$f"): a skill of the same name exists (the app logs 'name collides with skills/ entry' at every plugin scan): delete the command file"; done
grep -qF 'the desk changes config.json only through `lean_config` (the config skill), never by editing the file' "$root/templates/front-desk.md" || fail "front-desk.md must say settings change only through lean_config / the config skill, never by editing config.json"
for f in "$here/config/SKILL.md"; do
  grep -qF 'lean_config' "$f" || fail "$f must name lean_config"
  grep -qF 'Never put the command in a code block' "$f" || fail "$f must say never to put the command in a code block"
  grep -qF 'this setting loosens a safety rule: type `/lean-agent:config <key> <value>` in the chat box, or I ask you with a question' "$f" || fail "$f must give the sensitive-key refusal line"
done
grep -qF 'exactly the options Approve, Not now' "$here/config/SKILL.md" || fail "the config skill must name the Approve / Not now question"
# the settings registry: every config key the hooks read is in hooks/configkeys.ts, every entry has a description, the table of docs/config.md matches (scripts/config-table.mjs)
if [ -f "$root/../../scripts/config-table.mjs" ]; then node "$root/../../scripts/config-table.mjs" --check || fail "settings registry or docs/config.md table (see above; regenerate with: node scripts/config-table.mjs --write)"; fi
# 1.0.39: the README is the front page and stays small (the plugin validator renders at most 262144 bytes of it); long text goes to docs/. Every relative link of README.md and docs/*.md must resolve.
readme_bytes=$(wc -c < "$root/../../README.md" | tr -d ' ')
[ "$readme_bytes" -le 122880 ] || fail "README.md is $readme_bytes bytes (limit 122880 = 120 KB): move it to docs/ (see docs/development.md)"
if [ -f "$root/../../scripts/check-doc-links.mjs" ]; then node "$root/../../scripts/check-doc-links.mjs" || fail "a relative link in README.md or docs/ is broken (see above)"; fi
# the automatic cleanup (docs/cleanup.md): the doc names every folder row of hooks/cleanuprules.ts FOLDERS, every cleanup.* key of the registry and the safety words
cleandoc="$root/../../docs/cleanup.md"
if [ -d "$root/../../docs" ]; then
  [ -f "$cleandoc" ] || fail "docs/cleanup.md is missing (the automatic cleanup: folders, rules, defaults, safety, undo)"
  plain=$(tr -d '`' < "$cleandoc") # (the doc puts names in code spans; the table rows of FOLDERS are plain text)
  # (POSIX sh: no process substitution, this script runs under dash in CI: the names go through a here-document)
  foldernames=$(grep -o "{ name: '[^']*'" "$root/hooks/cleanuprules.ts" | sed "s/{ name: '//; s/'\$//")
  while IFS= read -r nm; do
    [ -n "$nm" ] || continue
    printf '%s\n' "$plain" | grep -qF -- "$nm" || fail "docs/cleanup.md does not name the folder row of hooks/cleanuprules.ts FOLDERS: $nm"
  done <<EOF
$foldernames
EOF
  for k in $(grep -o "mk('cleanup\.[A-Za-z]*'" "$root/hooks/configkeys.ts" | sed "s/mk('//; s/'\$//"); do
    printf '%s\n' "$plain" | grep -qF -- "$k" || fail "docs/cleanup.md must name the config key $k"
  done
  for w in 'never --force' 'A branch is never deleted' 'only lists' 'cleanup now' 'logs/cleanup.jsonl' 'last 24 hours' 'same device'; do
    printf '%s\n' "$plain" | grep -qF -- "$w" || fail "docs/cleanup.md must say: $w"
  done
fi
# the lite thread guide (hooks/firstrequest.ts): every dropped line matches one line of templates/thread.md, the report rule stays, the guide shrinks (scripts/first-request.mjs)
if [ -f "$root/../../scripts/first-request.mjs" ]; then node "$root/../../scripts/first-request.mjs" --check || fail "lite thread guide lines no longer match templates/thread.md (see above; hooks/firstrequest.ts LITE_DROP)"; fi
# 1.0.40: the runtime selftest's check ids (selftest-ids.json, named by capabilities.json) are exactly the ids of scripts/selftest-core.mjs
if [ -f "$root/scripts/selftest.mjs" ]; then node "$root/scripts/selftest.mjs" --check-ids || fail "selftest-ids.json differs from the check ids in scripts/selftest-core.mjs (see above)"; fi
# 1.0.31: memory is ONE store: both guides say WHEN to remember and what never goes in (the skill carries the same), and the skill is short
grep -qF 'only a standing rule or preference, a correction the user repeats, a decision with its reason, or a fact the user had to repeat (200 characters at most; no secrets, nothing the repo shows)' "$root/templates/front-desk.md" || fail "front-desk.md lacks the memory line (when to remember, what never)"
grep -qF 'only a standing preference, a correction the user repeats, a decision with its reason or a fact the user had to repeat (200 characters at most; no secrets, nothing the repo shows)' "$root/templates/thread.md" || fail "thread.md lacks the memory line (when to remember, what never)"
need remember 'ONE private store'
need remember 'never CLAUDE.md'
need remember 'Never:'
[ "$(wc -l < "$here/remember/SKILL.md")" -le 30 ] || fail "the remember skill must stay one screen (30 lines)"
# 1.0.32: the report rule (hooks/endnudge.ts REPORT_RULE) is the first line of every agent file's body and of the review brief, and the first lines of the thread guide; it lives only in the
# mod, the agent files and the templates (never in a CLAUDE.md or rules folder of the user)
sentence=$(grep -m1 "^export const REPORT_RULE_SENTENCE = " "$here/../hooks/endnudge.ts" | sed "s/^export const REPORT_RULE_SENTENCE = '//; s/'\$//")
[ -n "$sentence" ] || fail "endnudge.ts has no REPORT_RULE_SENTENCE"
for f in "$root"/agents/*.md; do
  [ "$(awk '/^---$/{n++; next} n==2{print; exit}' "$f")" = "$sentence" ] || fail "$(basename "$f") must start its body with the report rule sentence"
done
[ "$(head -1 "$root/templates/review-brief.md")" = "$sentence" ] || fail "review-brief.md must start with the report rule sentence"
[ "$(sed -n 4p "$root/templates/thread.md")" = "$sentence" ] || fail "thread.md must carry the report rule from line 4"
grep -qF 'Silence is a failure, the desk cannot see it.' "$root/templates/thread.md" || fail "thread.md lacks the last line of the report rule"
# 1.0.39: with the desk tools missing the doctor skill runs scripts/diagnose.mjs (plain node, no mod) and says "start a NEW session" only for NOT-DESK-FOLDER
need doctor 'scripts/diagnose.mjs'
need doctor 'ONLY when the verdict is'
# 1.0.39: static files that work without the mod: /lean-agent:status (the skill: a skill is invoked by name like /lean-agent:doctor; a commands/status.md beside it is skipped by the app) and
# /lean-agent:pane (a command: no skill is named pane) run the same check (Bash, same run line and session id as the doctor skill),
# the status skill is offered to the desk and to threads, and the desk guide sends a desk without lean_* tools to it first. /reload-plugins --force is typed by the USER.
[ -f "$root/commands/pane.md" ] && [ -f "$here/status/SKILL.md" ] || fail "commands/pane.md and skills/status/SKILL.md must exist"
[ ! -e "$root/commands/status.md" ] || fail "commands/status.md must not exist: skills/status is /lean-agent:status (a command of a skill's name is skipped by the app)"
[ ! -e "$here/pane/SKILL.md" ] || fail "no skill named pane: /lean-agent:pane is commands/pane.md"
for f in "$root/commands/pane.md" "$here/status/SKILL.md"; do
  grep -qF 'node ${CLAUDE_PLUGIN_ROOT}/scripts/diagnose.mjs --session ${CLAUDE_SESSION_ID}' "$f" || fail "$(basename "$(dirname "$f")")/$(basename "$f") must run the doctor skill's run line (node ${CLAUDE_PLUGIN_ROOT}/scripts/diagnose.mjs --session ${CLAUDE_SESSION_ID})"
  grep -qF '/reload-plugins --force' "$f" || fail "$(basename "$f") must name /reload-plugins --force"
  grep -qF 'ONLY' "$f" || fail "$(basename "$f") must say a new session is first ONLY for NOT-DESK-FOLDER"
done
[ "$(sed -n '/^roles:/p' "$here/status/SKILL.md")" = "roles: desk, thread" ] || fail "the status skill must be offered to the desk and to threads (roles: desk, thread)"
grep -qF 'ALIVE' "$root/commands/pane.md" || fail "pane.md must tell an alive mod (press /lean-agent) from a missing one"
grep -qF 'the pane cannot show until the mod is back' "$root/commands/pane.md" || fail "pane.md must say the pane cannot show until the mod is back"
[ ! -e "$root/commands/lean-agent.md" ] || fail "no command named lean-agent: the mod registers /lean-agent"
grep -qF 'If the lean_* tools are missing, do not plan' "$root/templates/front-desk.md" || fail "front-desk.md must send a desk without lean_* tools to /lean-agent:status first"
grep -qF 'tell the USER to type it' "$root/templates/front-desk.md" || fail "front-desk.md must say the USER types /reload-plugins --force"
grep -rqF 'this session is not the desk: tell the user' "$here" "$root/commands" "$root/templates" && fail "a skill still gives the one fixed advice for missing desk tools (this session is not the desk: tell the user ...)"
# 1.0.39: a RESUME carries NO flag (Claude Code 2.1.332: any flag on `claude --bg --resume <id>` starts a COPY of the thread). The argv is built in ONE place (hooks/threadargv.ts resumeArgv):
# no other hooks file spells '--resume' into an argv, nobody runs `claude --bg` by hand, and a start (startArgv) gets the connectors setting from threadSpawn
tav="$root/hooks/threadargv.ts"
other_resume=$(grep -lE "['\"]--resume['\"]" "$root"/hooks/*.ts "$root"/hooks/*.tsx 2>/dev/null | grep -v '\.test\.' | grep -v '/threadargv\.ts$' || true)
[ -z "$other_resume" ] || fail "a hooks file builds a --resume argv itself (use threadargv.ts resumeArgv; a resume takes no other flag, it would start a copy): $other_resume"
[ "$(grep -cE "['\"]--resume['\"]" "$tav")" = 1 ] || fail "threadargv.ts must spell '--resume' exactly once (in resumeArgv)"
grep -qF "export const resumeArgv = (sid: string, prompt: string): string[] => ['claude', '--bg', '--resume', sid, '--', prompt]" "$tav" || fail "resumeArgv must be exactly ['claude', '--bg', '--resume', sid, '--', prompt]: no other flag, a flag starts a copy"
other_bg=$(grep -lE "\['claude', '--bg'" "$root"/hooks/*.ts "$root"/hooks/*.tsx 2>/dev/null | grep -v '\.test\.' | grep -v '/threadargv\.ts$' || true)
[ -z "$other_bg" ] || fail "a hooks file spawns claude --bg itself (use threadargv.ts startArgv / resumeArgv): $other_bg"
grep -qF 'resumeArgv(t.sid, prompt)' "$root/hooks/threads.ts" || fail "threads.ts must resume through resumeArgv(t.sid, prompt)"
grep -qE "startArgv\(\{[^}]*spawn: sp\.argv" "$root/hooks/threads.ts" && grep -qF 'const sp = await threadSpawn(h, home, conn.on, rc.length > 0)' "$root/hooks/threads.ts" || fail "threads.ts must start a session with the connectors setting of THIS thread (threadSpawn(h, home, conn.on) into startArgv spawn:, 1.0.43: per thread)"
grep -qF 'If the desk tools are missing' "$root/../../README.md" || fail "the README lacks the section 'If the desk tools are missing'"
# the script runs from the repo with an empty home and no claude on PATH: ONE verdict first, the facts after it
node_bin=$(command -v node)
tmp_home=$(mktemp -d)
diag=$(cd "$tmp_home" && HOME="$tmp_home" PATH=/nonexistent "$node_bin" "$root/scripts/diagnose.mjs" --session 11111111-aaaa-bbbb-cccc-222222222222) || fail "scripts/diagnose.mjs failed to run from the repo"
rm -rf "$tmp_home"
case "$(printf '%s\n' "$diag" | head -1)" in NOT-DESK-FOLDER:*'start a NEW session in ~/lean-agent-desk'*) ;; *) fail "scripts/diagnose.mjs: first line must be the NOT-DESK-FOLDER verdict for a session outside the desk (got: $(printf '%s\n' "$diag" | head -1))";; esac
printf '%s\n' "$diag" | grep -qF 'lean-agent: hooks module not loaded' || fail "scripts/diagnose.mjs must name the hooks-module line to look for"
[ "$(printf '%s\n' "$diag" | grep -cE '^(OLD-DESK|NOT-DESK-FOLDER|LOGIN|PLUGIN-DISABLED|PLUGIN-OLD|MOD-CRASHED|MOD-SLOW|MOD-BUSY|MOD-UNLOADED|MOD-NEVER-LOADED|SETUP-MISSING|NO-CAUSE-FOUND): ')" = "1" ] || fail "scripts/diagnose.mjs must print exactly one verdict line"
# 1.0.41: queueing a CI run is a typed action (ado-pipeline-run, gh-workflow-run): ONE line in both thread guides, one in the pr skill, both kinds in the table
queue_line='Queue a CI run: lean_report action ado-pipeline-run {org, project, pipeline (id or exact name), branch?, commit?, templateParameters?, variables?, stagesToSkip?} or gh-workflow-run {repo, workflow, ref, inputs?}; no secrets in it, one approval; then watch the run with lean_run ci (id = the run id of the result), never az / gh.'
grep -qF "$queue_line" "$root/templates/thread.md" || fail "thread.md must carry the queue-a-CI-run line (ado-pipeline-run, gh-workflow-run, then lean_run ci)"
grep -qF 'Queue a CI run: a thread asks with the action kind ado-pipeline-run {' "$here/thread/SKILL.md" || fail "the thread skill (the desk's) must carry the queue-a-CI-run line (ado-pipeline-run, gh-workflow-run, the result names the run id)"
grep -qF 'ado-pipeline-run' "$here/pr/SKILL.md" || fail "the pr skill must name the action kind ado-pipeline-run (queue a pipeline run, then lean_run ci)"
for k in ado-pipeline-run gh-workflow-run; do
  grep -qF "'$k'" "$root/hooks/deskactions.ts" || fail "deskactions.ts lacks the action kind $k"
done
# 1.0.41: a hook's own time is budgeted by the engine and a $.clock.sleep IS that time (a $.process.run is not): lean_run {ci, waitMinutes: 10} failed in 1.0.40
# because its poll loop slept through the clock inside the tool hook. A wait in a tool or hook path is a `sleep` PROCESS (hooks/pause.ts). The allowed
# clock.sleep sites (a timer or a job that is not a tool hook) are listed here, one "file:count" each: none today.
allowed_sleeps=""
sleep_sites=$(grep -cE "(^|[^A-Za-z_'\"])sleep\(|\.sleep\(" "$root"/hooks/*.ts "$root"/hooks/*.tsx 2>/dev/null | grep -v '\.test\.' | grep -v ':0$' || true)
for s in $sleep_sites; do
  case " $allowed_sleeps " in *" $(basename "${s%%:*}"):${s##*:} "*) ;; *) fail "a clock.sleep call in hooks (a tool / hook path must wait with hooks/pause.ts, a sleep process; list a real timer site in allowed_sleeps): $s" ;; esac
done
grep -qF "await pause(h, CI_POLL_MS)" "$root/hooks/runjob.ts" || fail "runjob.ts must wait between CI polls with pause (a sleep process)"
grep -qF 'clock: { now: () => $.clock.now() }' "$root/hooks/host.ts" || fail "host.ts: the Host clock has now only (a wait in a tool or hook is a process: hooks/pause.ts)"
# 1.0.45 (capability desk-no-prompt-for-own-state): the DESK's shell asks the user for every command (the desk baseline, deskbaseline.ts), so no text the desk reads may tell it to
# look at lean-agent state with one. The desk reads with the Read tool (no prompt under ~/.lean-agent) and the typed steps (lean_thread inbox / report / find). The desk-facing
# texts: the desk guide, every command and every skill the desk loads; not the thread-only skills (learn, review-learn, rules-pr, review, lean-mode: a thread's shell has its own
# allow rules, threadallow.ts). `node .../diagnose.mjs` (status, doctor, pane) is the one deliberate shell step: it exists for a session whose lean_* tools are gone.
desk_texts=$(ls "$root"/templates/front-desk.md "$root"/commands/*.md "$here"/*/SKILL.md | grep -v "/skills/\(learn\|review-learn\|rules-pr\|review\|lean-mode\)/")
shell_read="(^|[^A-Za-z_./-])(tail|head|cat|rg|jq|wc|ls)[ ](-|~|/|<|\{|\\$|'|\")|\`(tail|head|cat|rg|jq|wc|ls|grep)\`|claude (agents|logs)|(tail|head|cat|rg|grep) [^|]*(inbox\.jsonl|notes\.md)"
bad=$(grep -nE "$shell_read" $desk_texts || true)
[ -z "$bad" ] || fail "a desk-facing text tells the desk to read lean-agent state with a shell command (it asks the user): use lean_thread inbox / report / find or the Read tool: $bad"
grep -qF 'lean_thread inbox' "$root/templates/front-desk.md" || fail "the desk guide must name lean_thread inbox (the desk's look at its inbox and notes without a shell)"
grep -qF '`inbox`' "$here/thread/SKILL.md" || fail "the thread skill must list the inbox action"
# the once-a-day cleanup question (cleanask.ts): the user's answer is read only by the desk's AskUserQuestion hook (bindCleanAnswers), and only cleanask.ts writes its signed state
callers=$(grep -rlE "bindCleanAnswers[[:space:]]*\(" "$root/hooks" --include=*.ts --include=*.tsx | grep -v '\.test\.' | sed 's|.*/||' | sort | tr '\n' ' ')
[ "$callers" = "cleanask.ts register.tsx " ] || fail "bindCleanAnswers may only be called from the desk's AskUserQuestion hook (callers: $callers)"
writers=$(grep -rlE "cleanask\.state" "$root/hooks" --include=*.ts --include=*.tsx | grep -v '\.test\.' | sed 's|.*/||' | sort | tr '\n' ' ')
[ "$writers" = "cleanask.ts " ] || fail "only cleanask.ts may write the cleanup question's state (found in: $writers)"
# hooks.worktreeCreated (wtsetup.ts): every creation path calls the one helper: only threadwt.ts runs `git worktree add`, it registers through registerOwn,
# registerOwn runs the setup, delivery.ts registers through registerOwn, and a thread start / reopen asks for the line (the behaviour is in wtsetup.test.ts)
adders=$(grep -rlE "'worktree',[[:space:]]*'add'|worktree add \\$\{|'worktree add'" "$root/hooks" --include=*.ts --include=*.tsx | grep -v '\.test\.' | sed 's|.*/||' | sort | tr '\n' ' ')
[ "$adders" = "threadwt.ts " ] || fail "only threadwt.ts may run git worktree add (found in: $adders)"
grep -qE "'worktree',[[:space:]]*'add'" "$root/hooks/threadwt.ts" || fail "threadwt.ts must run git worktree add"
grep -qF 'registerOwn(' "$root/hooks/threadwt.ts" || fail "threadwt.ts must register through registerOwn"
sed -n '/export async function registerOwn/,$p' "$root/hooks/worktreereg.ts" | grep -q setupAfter || fail "registerOwn must run the worktree setup (setupAfter)"
grep -qF 'registerOwn(h, home' "$root/hooks/delivery.ts" || fail "delivery.ts must register through registerOwn"
grep -qF 'lineForStart(' "$root/hooks/threads.ts" || fail "threads.ts must ask lineForStart at a thread start / reopen"
# 1.0.63 the Node guard of the jobs (scripts/job.mjs): the first log line names the node; an old node (simulated 16.20.2) fails at once with the fix, job file marked
g=$(mktemp -d); mkdir -p "$g/.lean-agent/jobs"; echo '{"id":"j7","kind":"check","state":"starting","started":1}' > "$g/.lean-agent/jobs/j7.json"
out=$(node --import 'data:text/javascript,Object.defineProperty(process,"versions",{value:{...process.versions,node:"16.20.2"}})' "$root/scripts/job.mjs" check j7 --home "$g" 2>&1) && fail "job.mjs ran on node 16"
echo "$out" | head -1 | grep -q "^lean-agent job check j7: node v16.20.2 at /" || fail "job.mjs: first line must name the node ($out)"
echo "$out" | grep -qF 'lean-agent jobs need Node >= 22.6 (this is v16.20.2 at' || fail "job.mjs: no version message ($out)"
grep -q '"state":"error","error":"lean-agent jobs need Node >= 22.6' "$g/.lean-agent/jobs/j7.json" || fail "job.mjs: the job file is not marked failed"
out=$(node "$root/scripts/job.mjs" 2>&1) || true
echo "$out" | head -1 | grep -qE "^lean-agent job  : node v[0-9.]+ at /" || fail "job.mjs: first line on this node ($out)"
echo "$out" | grep -qF 'usage: node job.mjs' || fail "job.mjs: a new node must run the job ($out)"
rm -rf "$g"
echo "ok skills-contract"
