import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { InstrumentDirectory, INSTRUMENT_FILL_LIMIT, INSTRUMENT_MISS_TTL_MS, INSTRUMENT_NAME_TTL_MS } from '../lib/service/instrument-directory.js'

const DAY = 24 * 60 * 60 * 1000

function makeFile(name) {
  return join(process.cwd(), 'build', 'paper-trading-test', `${name}-${process.pid}-${Date.now()}`, 'instruments.json')
}

test('instrument directory: merges names and fills only the gaps in a view state', async () => {
  const file = makeFile('names')
  const directory = new InstrumentDirectory({ file })
  try {
    await directory.merge({ '600519.SH': '贵州茅台' }, 'search')
    assert.equal(directory.peek('600519.SH'), '贵州茅台')

    const state = {
      positions: {
        '600519.SH': { symbol: '600519.SH', qty: 100 },
        '510300.SH': { symbol: '510300.SH', name: '沪深300ETF', qty: 100 },
      },
      orders: { o1: { id: 'o1', symbol: '600519.SH', status: 'pending' } },
    }
    const named = directory.applyTo(state)
    assert.equal(named.positions['600519.SH'].name, '贵州茅台')
    // A name recorded in the ledger wins over the directory.
    assert.equal(named.positions['510300.SH'].name, '沪深300ETF')
    assert.equal(named.orders.o1.name, '贵州茅台')
    // The input state is never mutated.
    assert.equal(state.positions['600519.SH'].name, undefined)
  } finally {
    await rm(dirname(file), { recursive: true, force: true })
  }
})

test('instrument directory: one fill asks once, caps the batch and remembers misses', async () => {
  const file = makeFile('fill')
  let now = Date.now()
  const asked = []
  const directory = new InstrumentDirectory({
    file,
    now: () => new Date(now),
    lookup: async symbols => {
      asked.push(symbols.length)
      const names = {}
      for (const symbol of symbols) if (symbol.startsWith('600')) names[symbol] = `名称${symbol.slice(3, 6)}`
      return { state: 'ok', names }
    },
  })
  try {
    const many = Array.from({ length: 150 }, (_, index) => `600${String(index).padStart(3, '0')}.SH`)
    const first = await directory.fill(many, { force: true })
    assert.equal(first.asked, INSTRUMENT_FILL_LIMIT)
    assert.equal(asked.length, 1, 'the batch is one lookup call')

    const again = await directory.fill(many)
    assert.equal(again.asked, 50, 'only the untouched tail is asked')

    // A miss is cached for a day: the same click asks nothing.
    const repeated = await directory.fill(['999999.SH'])
    assert.equal(repeated.asked, 1)
    assert.equal(repeated.missing, 1)
    assert.equal((await directory.fill(['999999.SH'])).asked, 0)

    // After the miss window it is retried; a manual fill ignores the window.
    now += INSTRUMENT_MISS_TTL_MS + 1
    assert.equal((await directory.fill(['999999.SH'])).asked, 1)
    now += 1
    assert.equal((await directory.fill(['999999.SH'])).asked, 0)
    assert.equal((await directory.fill(['999999.SH'], { force: true })).asked, 1)

    // A resolved name expires after its own window.
    assert.equal(directory.peek('600000.SH'), '名称000')
    now += INSTRUMENT_NAME_TTL_MS + 1
    assert.equal(directory.peek('600000.SH'), undefined)
  } finally {
    await rm(dirname(file), { recursive: true, force: true })
  }
})

test('instrument directory: the cache survives a restart', async () => {
  const file = makeFile('restart')
  try {
    const first = new InstrumentDirectory({ file })
    await first.merge({ '000001.SZ': '平安银行' }, 'list')

    const second = new InstrumentDirectory({ file })
    await second.prime()
    assert.equal(second.peek('000001.SZ'), '平安银行')

    const payload = JSON.parse(await readFile(file, 'utf8'))
    assert.equal(payload.version, 1)
    assert.equal(payload.entries['000001.SZ'].name, '平安银行')
  } finally {
    await rm(dirname(file), { recursive: true, force: true })
  }
})
