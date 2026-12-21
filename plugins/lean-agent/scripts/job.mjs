#!/usr/bin/env node
// A lean-agent background job (docs/jobs.md): the start of every job (worktrees, cleanup, selftest, export, doctor check and fix, PR check, ...).
//   node job.mjs <kind> <id> --home <home> --args <args.json>
// The Node version guard (1.0.63): ES2015 syntax (plus import()) and no static import, so an old node runs it and says why instead of a SyntaxError
// (Node 16 cannot load `import { register } from 'node:module'`). Its first log line names the node; below 22.6 it marks the job failed at once (job
// file, and the pointer when it names this job) with the fix; else it runs the job (scripts/job-main.mjs).
var v = process.versions.node
var n = v.split('.').map(Number)
var argv = process.argv.slice(2)
var kind = argv[0] || ''
var id = argv[1] || ''
if (process.env.LEAN_JOB_REEXEC !== '1') console.log('lean-agent job ' + kind + ' ' + id + ': node v' + v + ' at ' + process.execPath)
if (n[0] > 22 || (n[0] === 22 && n[1] >= 6)) import('./job-main.mjs')
else {
  var msg = 'lean-agent jobs need Node >= 22.6 (this is v' + v + ' at ' + process.execPath + '): lean_config set jobs.node <absolute path of a node 22.18+>, or put a newer Node first on the PATH'
  console.error(msg)
  var i = argv.indexOf('--home')
  var dir = (i >= 0 ? argv[i + 1] : process.env.HOME || '') + '/.lean-agent/jobs/'
  import('fs').then(function (fs) {
    if (!/^j\d{1,9}$/.test(id) || dir.charAt(0) !== '/') return
    var read = function (p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')) } catch (e) { return null } }
    var put = function (p, t) { fs.writeFileSync(p + '.tmp' + process.pid, JSON.stringify(t) + '\n'); fs.renameSync(p + '.tmp' + process.pid, p) }
    var j = Object.assign({ id: id, kind: kind, started: Date.now() }, read(dir + id + '.json'), { state: 'error', error: msg, finished: Date.now() })
    put(dir + id + '.json', j)
    var ptr = read(dir + 'current.json')
    if (ptr && ptr.id === id) put(dir + 'current.json', Object.assign(ptr, { state: 'error', error: msg.slice(0, 200), finished: j.finished, updated: j.finished }))
  }).catch(function (e) { console.error('could not mark job ' + id + ' failed: ' + (e && e.message)) }).then(function () { process.exit(1) })
}
