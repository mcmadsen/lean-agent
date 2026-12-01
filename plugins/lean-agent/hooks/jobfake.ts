// @ts-nocheck
// For the specs: runs a background job's work in-process with the fake host and leaves the job's files (jobs/<id>.json, current.json) exactly as scripts/job.mjs would,
// so a spec of a desk step that now READS a job's result can make one. Not used by the mod itself.
import { runJob } from '../scripts/bgjob-core.mjs'
import { WORK } from './jobwork'

let n = 0
export async function doJob(h: any, kind: string, args: Record<string, unknown> = {}, o: { id?: string; home?: string; key?: string } = {}) {
  const home = o.home ?? h.home
  const id = o.id ?? `j${++n}`
  const host = { ...h.host, alive: () => true }
  const work = WORK[kind]
  return runJob(host, { home, id, kind, pid: 4242, key: o.key ?? '', args, work: ctx => work(h.host, ctx, args) })
}
export const resetJobFake = () => {
  n = 0
}

// The desk-budget spec's meter: wraps a host so every fs call and every process the code under test makes is counted. Lists that return more than 50 entries are 'scans'.
export type Ops = { read: number; write: number; stat: number; exists: number; list: number; scans: number; runs: string[][]; timeouts: number[]; scanned: string[] }
export function counting(host: any): { host: any; ops: Ops; reset: () => void } {
  const ops: Ops = { read: 0, write: 0, stat: 0, exists: 0, list: 0, scans: 0, runs: [], timeouts: [], scanned: [] }
  const reset = () => {
    Object.assign(ops, { read: 0, write: 0, stat: 0, exists: 0, list: 0, scans: 0, runs: [], timeouts: [], scanned: [] })
  }
  const wrapped = {
    ...host,
    fs: {
      read: (p: string) => (ops.read++, host.fs.read(p)),
      write: (p: string, t: string) => (ops.write++, host.fs.write(p, t)),
      exists: (p: string) => (ops.exists++, host.fs.exists(p)),
      stat: (p: string, o?: any) => (ops.stat++, host.fs.stat(p, o)),
      list: async (p?: string) => {
        ops.list++
        const r = await host.fs.list(p)
        if (r.length > 50) {
          ops.scans++
          ops.scanned.push(`${p} (${r.length}) ${String(new Error().stack).split("\n").slice(2, 7).map(l => l.trim().replace(/^at /, "").slice(0, 70)).join(" < ")}`)
        }
        return r
      },
    },
    process: {
      run: (argv: string[], init?: any) => {
        ops.runs.push([...argv])
        if (init?.timeoutMs !== undefined) ops.timeouts.push(init.timeoutMs)
        return host.process.run(argv, init)
      },
    },
  }
  return { host: wrapped, ops, reset }
}
