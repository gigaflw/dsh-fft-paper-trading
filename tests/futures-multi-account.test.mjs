import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { apply, CachedFuturesMarketData, FuturesService, FuturesRepo, AccountRegistry, WeekdayTradingCalendar } from '../lib/index.js'

async function withHome(name, body) {
  const home = join(process.cwd(), 'build', 'paper-trading-test', `fm-${name}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await body(home)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  }
}

const RB = 'RB2611.SHFE'
const CU = 'CU2611.SHFE'
const DATE = '2026-10-19'

function contract(symbol, name) {
  return {
    symbol, name, product: symbol.slice(0, 2).toLowerCase(), exchange: 'SHFE', multiplier: 10, tickSize: 1,
    marginRate: 0.1, tradeHours: '上午9:00-11:30,下午13:30-15:00', deListDate: '2026-11-30',
  }
}

function makeMarket() {
  const market = {
    quoteCalls: [],
    contractCalls: 0,
    limitCalls: 0,
    settleCalls: 0,
    settleDates: [],
    closeCalls: 0,
    failQuotes: false,
    missing: new Set(),
    contracts: [contract(RB, '螺纹钢2611'), contract(CU, '沪铜2611')],
    quoteMap: new Map([
      [RB, { symbol: RB, last: 3200, tradeDate: DATE }],
      [CU, { symbol: CU, last: 70000, tradeDate: DATE }],
    ]),
    closeMap: new Map([[RB, 3210], [CU, 70100]]),
    gate: null,
    async contractsFn() { market.contractCalls += 1; return { state: 'ok', value: market.contracts } },
    async quotes(symbols) {
      market.quoteCalls.push([...symbols])
      if (market.gate !== null) await market.gate
      if (market.failQuotes) return { state: 'failed', notice: '额度用尽', noticeCode: 'quota' }
      const rows = symbols
        .filter(symbol => market.quoteMap.has(symbol) && !market.missing.has(symbol))
        .map(symbol => ({ ...market.quoteMap.get(symbol) }))
      return { state: 'ok', value: rows, ...(rows.length < symbols.length ? { notice: '部分合约未取得分钟行情' } : {}) }
    },
    async limits(symbols) {
      market.limitCalls += 1
      return { state: 'ok', value: symbols.map(symbol => ({ symbol, upper: 999999, lower: 1, marginRate: 0.1, source: 'limit' })) }
    },
    async settle(symbols, tradeDate) {
      market.settleCalls += 1
      market.settleDates.push(tradeDate)
      return { state: 'ok', value: symbols.map(symbol => ({ symbol, feePerLotCents: 300, longMarginRate: 0.09 })) }
    },
    async closes(symbols, date) {
      market.closeCalls += 1
      return { state: 'ok', value: symbols.flatMap(symbol => market.closeMap.has(symbol) ? [{ symbol, close: market.closeMap.get(symbol), tradeDate: date ?? DATE, source: 'daily' }] : []) }
    },
  }
  const port = {
    contracts: refresh => market.contractsFn(refresh),
    quotes: symbols => market.quotes(symbols),
    limits: symbols => market.limits(symbols),
    settle: (symbols, tradeDate) => market.settle(symbols, tradeDate),
    closes: (symbols, date) => market.closes(symbols, date),
  }
  return { market, port }
}

function signAt(date, minutes) {
  return new Date(Date.parse(`${date}T00:00:00+08:00`) + minutes * 60_000)
}

test('registry: futures creation, initial cash, reserved names, archive/lock and discovery', async () => {
  await withHome('registry', async home => {
    const registry = new AccountRegistry({ home })
    const trend = await registry.create({ name: '趋势组', kind: 'futures', initialCashCents: 50_000_000 })
    assert.match(trend.id, /^fut-/)
    assert.equal(trend.kind, 'futures')
    assert.equal(trend.initialCashCents, 50_000_000)
    assert.equal(trend.settings, undefined)
    const other = await registry.create({ name: '套利组', kind: 'futures' })
    assert.equal(other.initialCashCents, 100_000_000, 'omitted cash still stores the default intent')
    assert.equal((await registry.resolve('趋势组', 'futures')).id, trend.id)
    assert.equal((await registry.resolveAny('套利组')).id, other.id)
    assert.equal((await registry.resolve(undefined, 'futures')).id, 'futures')
    // Reserved names and ids cannot be shadowed by a futures display name.
    for (const bad of ['futures', 'stock', 'default', trend.id, 'fut-abc', 'acc-abc']) {
      await assert.rejects(() => registry.create({ name: bad, kind: 'futures' }), /保留名|id 相同|账户名/, bad)
    }
    await assert.rejects(() => registry.create({ name: '带息', kind: 'futures', cashAnnualRate: 0.02 }), /不支持现金年利率/)
    // Both default accounts can be renamed; neither can be archived.
    const renamedDefault = await registry.rename('futures', '默认期货')
    assert.equal(renamedDefault.id, 'futures')
    assert.equal(renamedDefault.name, '默认期货')
    await assert.rejects(() => registry.rename('futures', 'stock'), /保留名/)
    await assert.rejects(() => registry.archive('futures'), /默认账户不能归档/)
    // Non-default futures accounts archive and restore, keeping their lock flag.
    await registry.lock(other.id)
    await registry.archive(other.id)
    assert.equal((await registry.view()).accounts.some(item => item.id === other.id), false)
    const back = await registry.unarchive(other.id)
    assert.equal(back.archived, false)
    assert.equal(back.locked, true)
    // Manual fut- directory without a registry entry is still discovered as futures.
    const manual = join(home, 'paper-trading', 'fut-manual')
    await mkdir(manual, { recursive: true })
    await writeFile(join(manual, 'events.jsonl'), '')
    const again = new AccountRegistry({ home })
    const discovered = (await again.view({ includeArchived: true })).accounts.find(item => item.id === 'fut-manual')
    assert.equal(discovered.kind, 'futures')
  })
})

test('shared futures cache: concurrent misses batch into one upstream request and expire by TTL', async () => {
  const { market, port } = makeMarket()
  let now = 1000
  const cache = new CachedFuturesMarketData(port, { now: () => now, batchWindowMs: 2 })
  const [rb, cu] = await Promise.all([cache.quotes([RB]), cache.quotes([CU])])
  assert.equal(rb.state, 'ok')
  assert.equal(cu.state, 'ok')
  assert.equal(rb.value.length, 1)
  assert.equal(rb.value[0].symbol, RB, 'each caller gets only the contracts it asked for')
  assert.equal(market.quoteCalls.length, 1, 'two accounts asking different contracts share one batch')
  assert.deepEqual(market.quoteCalls[0].slice().sort(), [CU, RB].sort())
  // Cache hit inside the window.
  await cache.quotes([RB, CU])
  assert.equal(market.quoteCalls.length, 1)
  // TTL is measured from request start: exactly five seconds later may refresh.
  now += 5000
  await Promise.all([cache.quotes([RB]), cache.quotes([CU])])
  assert.equal(market.quoteCalls.length, 2)
})

test('shared futures cache: an in-flight contract joins the existing request and TTL starts at enqueue time', async () => {
  const { market, port } = makeMarket()
  let now = 1000
  const cache = new CachedFuturesMarketData(port, { now: () => now, batchWindowMs: 2 })
  let release
  market.gate = new Promise(resolve => { release = resolve })
  const first = cache.quotes([RB])
  // Let the batch timer fire and the upstream request become in-flight.
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(market.quoteCalls.length, 1)
  const second = cache.quotes([RB])
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(market.quoteCalls.length, 1, 'a caller arriving during the in-flight request waits instead of re-fetching')
  release()
  market.gate = null
  const [a, b] = await Promise.all([first, second])
  assert.equal(a.state, 'ok')
  assert.equal(b.state, 'ok')
  assert.equal(a.value[0].last, 3200)
  assert.equal(b.value[0].last, 3200)
  // Entry age is measured from the first enqueue (now was still 1000 there).
  now = 6000
  const third = await cache.quotes([RB])
  assert.equal(third.state, 'ok')
  assert.equal(market.quoteCalls.length, 2, 'the next beat five seconds after enqueue refreshes, not the beat after that')
})

test('shared futures cache: opening prices bypass pre-open caches and freeze the first result', async () => {
  const { market, port } = makeMarket()
  let now = 0
  const cache = new CachedFuturesMarketData(port, { now: () => now, batchWindowMs: 1 })
  assert.equal((await cache.quotes([RB])).value[0].last, 3200)
  market.quoteMap.set(RB, { symbol: RB, last: 3210, tradeDate: DATE })
  const opened = await cache.opens([RB], DATE)
  assert.equal(opened.state, 'ok')
  assert.equal(opened.value[0].last, 3210, 'opening price must not reuse the pre-open 3200 quote')
  assert.equal(market.quoteCalls.length, 2)
  market.quoteMap.set(RB, { symbol: RB, last: 3999, tradeDate: DATE })
  assert.equal((await cache.opens([RB], DATE)).value[0].last, 3210, 'first frozen open is shared by every account')
  assert.equal(market.quoteCalls.length, 2)
  // Missing open is frozen too: another account/request that day gets the same missing result.
  market.missing.add(CU)
  assert.equal((await cache.opens([CU], DATE)).state, 'failed')
  const calls = market.quoteCalls.length
  market.missing.delete(CU)
  assert.equal((await cache.opens([CU], DATE)).state, 'failed')
  assert.equal(market.quoteCalls.length, calls, 'missing open is not retried separately per account')
})

test('shared futures cache: close fallback to latest quote is frozen per contract and date', async () => {
  const { market, port } = makeMarket()
  let now = 0
  const cache = new CachedFuturesMarketData(port, { now: () => now, batchWindowMs: 1 })
  market.closeMap.delete(CU)
  const first = await cache.closes([CU], DATE)
  assert.equal(first.state, 'ok')
  assert.equal(first.value[0].close, 70000)
  assert.equal(first.value[0].source, 'quote')
  market.quoteMap.set(CU, { symbol: CU, last: 71000, tradeDate: DATE })
  now += 6000
  const second = await cache.closes([CU], DATE)
  assert.equal(second.value[0].close, 70000, 'the quote-filled close is frozen for all accounts that day')
})

test('shared futures cache: an explicit host round snapshot stays frozen across TTL and never hijacks normal callers', async () => {
  const { market, port } = makeMarket()
  let now = 1000
  const cache = new CachedFuturesMarketData(port, { now: () => now, batchWindowMs: 1 })
  const frozen = await cache.refreshRound([RB])
  assert.equal(frozen.get(RB).last, 3200)
  market.quoteMap.set(RB, { symbol: RB, last: 3300, tradeDate: DATE })
  // Even after the ordinary TTL expires inside a long round, participants
  // holding the returned Map still see the frozen price.
  now += 6000
  assert.equal(frozen.get(RB).last, 3200)
  assert.equal(market.quoteCalls.length, 1, 'reading the round snapshot never triggers an upstream request')
  // A later non-participating caller is not served the old round Map: it uses
  // the ordinary cache path and refreshes normally.
  const next = await cache.quotes([RB])
  assert.equal(next.value[0].last, 3300)
})

test('shared futures cache: a slow contract batch does not block a different contract', async () => {
  const { market, port } = makeMarket()
  let release
  const gate = new Promise(resolve => { release = resolve })
  const slowPort = {
    ...port,
    async quotes(symbols) {
      if (symbols.includes(RB)) await gate
      return port.quotes(symbols)
    },
  }
  const cache = new CachedFuturesMarketData(slowPort, { batchWindowMs: 1 })
  const slow = cache.quotes([RB])
  await new Promise(resolve => setTimeout(resolve, 10))
  const fast = await Promise.race([
    cache.quotes([CU]),
    new Promise(resolve => setTimeout(() => resolve({ state: 'timeout' }), 150)),
  ])
  assert.equal(fast.state, 'ok', 'a pending batch for one contract must not block another contract')
  release()
  assert.equal((await slow).state, 'ok')
  assert.equal(market.quoteCalls.length, 2)
})

test('shared futures cache: an opening quote from another trade date is rejected as missing', async () => {
  const { market, port } = makeMarket()
  market.quoteMap.set(RB, { symbol: RB, last: 999, tradeDate: '2026-10-16' })
  const cache = new CachedFuturesMarketData(port, { batchWindowMs: 1 })
  const opened = await cache.opens([RB], DATE)
  assert.equal(opened.state, 'failed')
  assert.match(opened.notice ?? '', /开盘价缺失/)
})

test('shared futures cache: stale contract index keeps its value but shares one 60s failure backoff', async () => {
  const { market, port } = makeMarket()
  let calls = 0
  const stalePort = {
    ...port,
    async contracts() {
      calls += 1
      return calls === 1
        ? { state: 'ok', value: market.contracts }
        : { state: 'stale', value: market.contracts, notice: '沿用上一交易日索引' }
    },
  }
  let now = 0
  const cache = new CachedFuturesMarketData(stalePort, { now: () => now, batchWindowMs: 1 })
  assert.equal((await cache.contracts()).state, 'ok')
  now += 10_000
  const stale = await cache.contracts()
  assert.equal(stale.state, 'stale')
  assert.equal(stale.value.length, 2)
  assert.equal(calls, 2)
  now += 1_000
  const cached = await cache.contracts()
  assert.equal(cached.state, 'stale')
  assert.equal(cached.value.length, 2, 'cached failure still carries the usable stale index')
  assert.equal(calls, 2, 'another account/beat does not refetch inside the failure window')
  now += 59_000
  assert.equal((await cache.contracts()).state, 'stale')
  assert.equal(calls, 3, 'after the window the upstream may retry')
})

test('shared futures cache: round failures are kept per contract alongside successful quotes', async () => {
  const { port } = makeMarket()
  let failCu = false
  const customPort = {
    ...port,
    async quotes(symbols) {
      if (failCu && symbols.includes(CU)) return { state: 'failed', notice: '额度用尽', noticeCode: 'quota' }
      return port.quotes(symbols)
    },
  }
  const cache = new CachedFuturesMarketData(customPort, { now: () => 0, batchWindowMs: 1 })
  assert.equal((await cache.quotes([RB])).state, 'ok')
  failCu = true
  const round = await cache.prefetchRound([RB, CU])
  assert.equal(round.snapshot.get(RB).last, 3200)
  assert.equal(round.snapshot.has(CU), false)
  assert.equal(round.failures.get(CU).state, 'failed')
  assert.equal(round.failures.get(CU).noticeCode, 'quota')
  assert.equal(round.failures.has(RB), false)
})

test('shared futures cache: opening and settlement prefetch use one shared batch per date', async () => {
  const { market, port } = makeMarket()
  const cache = new CachedFuturesMarketData(port, { now: () => 0, batchWindowMs: 1 })
  const opened = await cache.opens([RB, CU], DATE)
  assert.equal(opened.state, 'ok')
  assert.equal(market.quoteCalls.length, 1, 'two opening contracts are fetched in one shared batch')
  assert.deepEqual(market.quoteCalls[0].slice().sort(), [CU, RB].sort())
  await cache.prefetchCloses([RB, CU], DATE)
  assert.equal(market.closeCalls, 1, 'settlement prefetch asks for the union in one adapter call')
  const closed = await cache.closes([RB, CU], DATE)
  assert.equal(closed.state, 'ok')
  assert.equal(closed.value.length, 2)
  assert.equal(market.closeCalls, 1, 'frozen closes need no second upstream call')
})

test('shared futures cache: settlement lookup forwards and separates trade dates', async () => {
  const { market, port } = makeMarket()
  let now = Date.parse('2026-12-23T06:00:00+08:00')
  const cache = new CachedFuturesMarketData(port, { now: () => now, batchWindowMs: 1 })
  assert.equal((await cache.settle([RB], '2026-12-23')).state, 'ok')
  assert.equal((await cache.settle([RB], '2026-12-23')).state, 'ok')
  assert.equal(market.settleCalls, 1, 'the same account trade date reuses the cached snapshot')
  assert.deepEqual(market.settleDates, ['2026-12-23'])

  // A new account trade date (night session / next day) must not inherit the old snapshot.
  await cache.settle([RB], '2026-12-24')
  assert.equal(market.settleCalls, 2)
  assert.deepEqual(market.settleDates, ['2026-12-23', '2026-12-24'])
})

test('shared futures cache: concurrent settlement lookups for different dates never share in-flight work or entries', async () => {
  const { port } = makeMarket()
  const calls = []
  let release
  const gate = new Promise(resolve => { release = resolve })
  const datedPort = {
    ...port,
    async settle(symbols, tradeDate) {
      calls.push(tradeDate)
      if (tradeDate === '2026-12-23') await gate
      const feePerLotCents = tradeDate === '2026-12-23' ? 100 : 300
      return { state: 'ok', value: symbols.map(symbol => ({ symbol, feePerLotCents, longMarginRate: 0.09 })) }
    },
  }
  const now = Date.parse('2026-12-23T10:00:00+08:00')
  const cache = new CachedFuturesMarketData(datedPort, { now: () => now, batchWindowMs: 1 })
  const oldDay = cache.settle([RB], '2026-12-23')
  const nextDay = cache.settle([RB], '2026-12-24')
  release()
  const [a, b] = await Promise.all([oldDay, nextDay])
  assert.equal(a.state, 'ok')
  assert.equal(b.state, 'ok')
  assert.equal(a.value[0].feePerLotCents, 100)
  assert.equal(b.value[0].feePerLotCents, 300, 'a different date must not reuse the in-flight promise')
  assert.deepEqual(calls.slice().sort(), ['2026-12-23', '2026-12-24'])
  // The late-finishing older lookup must not overwrite the newer date's cache.
  const againNew = await cache.settle([RB], '2026-12-24')
  const againOld = await cache.settle([RB], '2026-12-23')
  assert.equal(againNew.value[0].feePerLotCents, 300)
  assert.equal(againOld.value[0].feePerLotCents, 100)
  assert.equal(calls.length, 2, 'both per-date caches are reused')
})

test('shared futures cache: failure backoff, missing retry window and expired success not tradable', async () => {
  const { market, port } = makeMarket()
  let now = 0
  const cache = new CachedFuturesMarketData(port, { now: () => now, batchWindowMs: 1 })
  market.missing.add(CU)
  const first = await cache.quotes([CU])
  assert.equal(first.state, 'failed')
  assert.equal(market.quoteCalls.length, 1)
  now += 4999
  assert.equal((await cache.quotes([CU])).state, 'failed')
  assert.equal(market.quoteCalls.length, 1, 'missing contract is not hammered inside its window')
  now += 1
  market.missing.delete(CU)
  assert.equal((await cache.quotes([CU])).state, 'ok')
  assert.equal(market.quoteCalls.length, 2, 'missing retries after one beat once data exists')
  // Success expires after five seconds; a failed refresh must not serve the old price.
  now += 5000
  market.failQuotes = true
  const failed = await cache.quotes([CU])
  assert.equal(failed.state, 'failed')
  assert.equal(failed.value.length, 0)
  assert.equal(market.quoteCalls.length, 3)
  now += 1000
  assert.equal((await cache.quotes([CU])).state, 'failed')
  assert.equal(market.quoteCalls.length, 3, 'failure backs off for five minutes')
  market.failQuotes = false
  now += 300_000
  assert.equal((await cache.quotes([CU])).state, 'ok')
  assert.equal(market.quoteCalls.length, 4)
})

test('shared futures cache: partial batch keeps valid contracts, closes freeze across clear, old generation discarded', async () => {
  const { market, port } = makeMarket()
  let now = 0
  const cache = new CachedFuturesMarketData(port, { now: () => now, batchWindowMs: 1 })
  market.missing.add(CU)
  const mixed = await cache.quotes([RB, CU])
  assert.equal(mixed.state, 'ok')
  assert.deepEqual(mixed.value.map(item => item.symbol), [RB])
  assert.match(mixed.notice ?? '', /部分合约/)
  // Closes freeze per contract+date even after an adapter switch clears ordinary caches.
  assert.equal((await cache.closes([RB], DATE)).value[0].close, 3210)
  assert.equal((await cache.closes([RB], DATE)).value[0].close, 3210)
  assert.equal(market.closeCalls, 1)
  cache.clear()
  assert.equal((await cache.closes([RB], DATE)).value[0].close, 3210)
  assert.equal(market.closeCalls, 1, 'frozen settlement price survives adapter generation change')
  // A request from the old generation resolves unavailable and writes nothing.
  let release
  market.gate = new Promise(resolve => { release = resolve })
  const stale = cache.quotes([RB, CU])
  cache.clear()
  release()
  market.gate = null
  assert.equal((await stale).state, 'failed')
  const fresh = await cache.quotes([RB])
  assert.equal(fresh.state, 'ok')
  assert.equal(fresh.value[0].symbol, RB)
})

test('shared services: concurrent ticks from two futures accounts use one union quote batch', async () => {
  await withHome('union', async home => {
    const { market, port } = makeMarket()
    const clock = { now: signAt(DATE, 9 * 60 + 30) }
    const cache = new CachedFuturesMarketData(port, { now: () => clock.now.getTime(), batchWindowMs: 10 })
    const make = accountId => new FuturesService({
      repo: new FuturesRepo({ home, accountId }),
      data: cache,
      calendar: new WeekdayTradingCalendar(),
      accountId,
      now: () => clock.now,
    })
    const first = make('fut-one')
    const second = make('fut-two')
    await first.place({ symbol: RB, side: 'long', offset: 'open', type: 'market', qty: 1 }, 'a')
    await second.place({ symbol: CU, side: 'long', offset: 'open', type: 'market', qty: 1 }, 'b')
    // Let the quotes from placing expire.
    clock.now = new Date(clock.now.getTime() + 5000)
    market.quoteCalls.length = 0
    await Promise.all([first.tick(), second.tick()])
    const tickCalls = market.quoteCalls.filter(call => call.length > 0)
    assert.equal(tickCalls.length, 1, `expected one union batch, got ${JSON.stringify(tickCalls)}`)
    assert.deepEqual(tickCalls[0].slice().sort(), [CU, RB].sort())
    assert.equal((await first.positions())[0].lastPrice, 3200)
    assert.equal((await second.positions())[0].lastPrice, 70000)
  })
})

function createHost() {
  const tools = []
  const routes = []
  const effects = []
  const ctx = {
    logger: () => ({ info() {}, warn() {} }),
    effect(callback) {
      const dispose = callback()
      effects.push(dispose)
      return dispose
    },
    inject(dependencies, callback) {
      if (dependencies.includes('ftshareSettings')) {
        callback({ get: () => ({ installation: { apiVersion: 1, recordStore() {} } }), effect: fn => { fn(); return () => {} } })
      } else if (dependencies.includes('connection')) {
        callback({
          get: () => ({ fetch: { register: route => { routes.push(route); return async () => {} } } }),
          effect: fn => { fn(); return () => {} },
        })
      } else if (dependencies.includes('tools')) {
        callback({ get: () => ({ register: tool => tools.push(tool) }) })
      }
      return undefined
    },
  }
  const call = async (endpoint, payload = {}, account) => {
    const response = await routes[0].fetch(new Request('http://127.0.0.1/api/ft-paper-trading', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint, payload, ...(account === undefined ? {} : { account }) }),
    }))
    assert.equal(response.status, 200)
    return response.json()
  }
  const dispose = async () => {
    for (const fn of effects) await fn()
  }
  return { ctx, tools, routes, call, dispose }
}

test('host: futures accounts route by name and id, keep cash/settings/ledgers isolated, and tools echo identity', async () => {
  await withHome('host', async () => {
    const { port } = makeMarket()
    const { ctx, tools, call, dispose } = createHost()
    apply(ctx, { futuresMarketData: port, now: () => signAt(DATE, 9 * 60 + 30) })
    try {
      const trend = await call('accounts/create', { name: '趋势组', kind: 'futures', initialCash: 500_000 })
      assert.equal(trend.ok, true, JSON.stringify(trend))
      const trendId = trend.value.id
      const arb = await call('accounts/create', { name: '套利组', kind: 'futures' })
      assert.equal(arb.ok, true)
      const arbId = arb.value.id
      // Default futures account and each new account have independent ledgers and initial cash.
      const base = await call('futures/account/get')
      const byName = await call('futures/account/get', {}, '趋势组')
      const byId = await call('futures/account/get', {}, trendId)
      assert.equal(base.ok, true)
      assert.equal(base.value.accountId, 'futures')
      assert.equal(base.value.initialCash, 1_000_000)
      assert.equal(byName.value.accountId, trendId)
      assert.equal(byName.value.initialCash, 500_000)
      assert.equal(byId.value.accountId, trendId)
      assert.notEqual(byId.value.ledgerPath, base.value.ledgerPath)
      // Funding and settings only move the selected account.
      assert.equal((await call('futures/account/deposit', { amount: 1000 }, '趋势组')).value.cash, 501_000)
      assert.equal((await call('futures/account/get')).value.cash, 1_000_000)
      const updated = await call('futures/settings/update', { settings: { feeMultiplier: 2 } }, '套利组')
      assert.equal(updated.ok, true)
      assert.equal(updated.value.feeMultiplier, 2)
      assert.equal((await call('futures/account/get', {}, '趋势组')).value.settings.feeMultiplier, 1)
      // Wrong-kind and unknown references are typed errors.
      assert.equal((await call('futures/account/get', {}, 'default')).error.code, 'INVALID_ARGUMENT')
      assert.equal((await call('futures/account/get', {}, '默认账户')).ok, false)
      assert.equal((await call('futures/account/get', {}, '不存在')).error.code, 'ACCOUNT_NOT_FOUND')
      // Archived non-default futures account refuses new mutations but stays queryable.
      await call('accounts/archive', { id: arbId })
      const blockedDeposit = await call('futures/account/deposit', { amount: 1 }, arbId)
      assert.equal(blockedDeposit.error.code, 'ACCOUNT_ARCHIVED')
      assert.equal((await call('futures/account/get', {}, arbId)).ok, true)
      // Tools resolve the same accounts and show which ledger answered.
      const accountTool = tools.find(tool => tool.name === 'paper_futures_account')
      const shown = await accountTool.execute({ account: '趋势组' })
      assert.match(shown.summary, new RegExp(`期货账户：趋势组（${trendId}）`))
      assert.equal(shown.data.accountId, trendId)
      assert.equal(shown.data.accountName, '趋势组')
      const defaultShown = await accountTool.execute({})
      assert.match(defaultShown.summary, /期货账户：期货账户（futures）/)
      const accountAdmin = tools.find(tool => tool.name === 'paper_account')
      const createdByTool = await accountAdmin.execute({ action: 'create', kind: 'futures', name: '程序组', initialCash: 300_000 })
      assert.equal(createdByTool.data.kind, 'futures')
      assert.match(createdByTool.summary, /已创建期货账户「程序组」/)
      const badRate = await accountAdmin.execute({ action: 'create', kind: 'futures', name: '带息组', cashAnnualRate: 0.02 })
      assert.match(badRate.summary, /失败|不支持现金年利率/)
      const ledger = tools.find(tool => tool.name === 'paper_ledger')
      const listed = await ledger.execute({ action: 'list', account: '趋势组' })
      assert.match(listed.summary, new RegExp(`趋势组.*${trendId}`))
      assert.equal(listed.data.accountId, trendId)
      assert.equal(listed.data.account, 'futures')
      // Rename is reflected in tool identity because the service reads the live registry name.
      await call('accounts/rename', { id: trendId, name: '趋势二号' })
      const renamedShown = await accountTool.execute({ account: trendId })
      assert.match(renamedShown.summary, new RegExp(`期货账户：趋势二号（${trendId}）`))
    } finally {
      await dispose()
    }
  })
})
