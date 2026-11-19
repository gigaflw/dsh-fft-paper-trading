// Drive the two-process same-ledger race and inspect the next load.
// Usage: node crossproc-run.mjs
import { spawn } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AccountRepo } from '../../../lib/store/repo.js'
import { DEFAULT_SETTINGS, PAPER_LEDGER_VERSION } from '../../../lib/contract.js'

const here = dirname(fileURLToPath(import.meta.url))
const home = join(here, 'tmp-home')
rmSync(home, { recursive: true, force: true })
mkdirSync(join(home, 'paper-trading', 'default'), { recursive: true })

// Genesis, exactly the shape PaperService writes on first use.
writeFileSync(
  join(home, 'paper-trading', 'default', 'events.jsonl'),
  JSON.stringify({
    seq: 1,
    id: 'evt-1',
    ts: '2026-11-19T01:30:00.000Z',
    type: 'account.opened',
    payload: {
      accountId: 'default',
      settings: DEFAULT_SETTINGS,
      initialCashCents: DEFAULT_SETTINGS.initialCashCents,
      tradeDate: '2026-11-19',
      ledgerVersion: PAPER_LEDGER_VERSION,
    },
  }) + '\n',
)

const child = join(here, 'crossproc-child.mjs')
const run = tag => new Promise(resolve => {
  const p = spawn(process.execPath, [child, home, tag], { stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  p.stdout.on('data', d => { out += d })
  p.stderr.on('data', d => { out += d })
  p.on('close', code => resolve({ tag, code, out: out.trim() }))
})

const [a, b] = await Promise.all([run('a'), run('b')])
console.log('child A:', JSON.stringify(a))
console.log('child B:', JSON.stringify(b))

const ledger = readFileSync(join(home, 'paper-trading', 'default', 'events.jsonl'), 'utf8')
console.log('ledger lines:')
for (const line of ledger.split('\n').filter(Boolean)) {
  const e = JSON.parse(line)
  console.log(` seq=${e.seq} type=${e.type} payload=${JSON.stringify(e.payload).slice(0, 90)}`)
}

// Next load: the fresh process sees both seq=2 events.
const repo = new AccountRepo({ home, accountId: 'default' })
const state = await repo.current()
console.log('next load -> blocked:', state.blocked, '| reason:', state.blockedReason)
console.log('backups:', readdirSync(join(home, 'paper-trading', 'default', 'backups')).length)
