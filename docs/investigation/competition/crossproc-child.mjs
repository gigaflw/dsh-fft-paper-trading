// Reproduce two processes writing the same ledger at the same seq.
// Usage: node crossproc-child.mjs <home> <tag>
import { writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { AccountRepo } from '../../../lib/store/repo.js'

const [home, tag] = process.argv.slice(2)
const repo = new AccountRepo({ home, accountId: 'default' })

// 1) Both processes load the ledger before either writes.
const state = await repo.current()
const lastSeq = state.lastSeq

// 2) Barrier: each announces it has loaded, then waits for the other.
const ready = join(home, `ready-${tag}`)
writeFileSync(ready, String(lastSeq))
const other = join(home, tag === 'a' ? 'ready-b' : 'ready-a')
while (!existsSync(other)) await new Promise(r => setTimeout(r, 5))

// 3) Both append the same next seq with different payloads.
const outcome = await repo.transact(s => ({
  events: [{
    seq: s.lastSeq + 1,
    id: `evt-${s.lastSeq + 1}`,
    ts: new Date().toISOString(),
    type: 'ledger.repaired',
    payload: { dropped: tag === 'a' ? 101 : 202 },
  }],
  value: null,
}))
console.log(JSON.stringify({ tag, loadedSeq: lastSeq, wroteSeq: outcome.events[0]?.seq, reachedFile: outcome.events.length > 0 }))
