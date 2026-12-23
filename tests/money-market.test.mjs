import test from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { PaperService } from '../lib/service/paper-service.js'
import { AccountRepo } from '../lib/store/repo.js'
import { EventStore } from '../lib/store/event-store.js'
import { eventsPath } from '../lib/store/paths.js'
import { WeekdayTradingCalendar } from '../lib/data/trading-calendar-port.js'
import { CachedMarketData } from '../lib/data/cached-market-data.js'

const at = (date, hhmm) => new Date(`${date}T${hhmm}:00+08:00`)

const bar = (date, close) => ({
  time: new Date(`${date}T15:00:00+08:00`).toISOString(),
  open: close,
  high: close,
  low: close,
  close,
  volume: 10_000,
})

function makeHome(name) {
  return join(process.cwd(), 'build', 'paper-trading-test', `${name}-${process.pid}-${Date.now()}`)
}

function makeData() {
  const quotes = new Map()
  const bars = new Map()
  return {
    setQuote(symbol, price, ts, extra = {}) {
      quotes.set(symbol, { symbol, name: '华宝添益A', last: price, marketTs: ts, fetchedAt: ts, ...extra })
    },
    setBars(symbol, list) {
      bars.set(symbol, list)
    },
    async quotes(symbols) {
      const rows = symbols.map(symbol => quotes.get(symbol)).filter(Boolean)
      return rows.length > 0 ? { state: 'ok', quotes: rows } : { state: 'failed', quotes: [], notice: 'no quote' }
    },
    async dailyBars(symbol) {
      return { state: 'ok', bars: bars.get(symbol) ?? [] }
    },
    async minuteBars() {
      return { state: 'ok', bars: [] }
    },
    async search() {
      return []
    },
    async marketList() {
      return { state: 'ok', quotes: [], page: 1 }
    },
    async distributions() {
      return { state: 'ok', signals: {} }
    },
    async fundAccruals() {
      return { state: 'ok', signals: {}, moneyMarket: [] }
    },
  }
}

function makeService(home, data, now) {
  const repo = new AccountRepo({ home, accountId: 'default' })
  const service = new PaperService({
    repo,
    data,
    calendar: new WeekdayTradingCalendar(),
    now: () => now.current,
  })
  return { repo, service }
}

function setFundBars(data) {
  data.setBars('511990.SH', [
    bar('2026-10-19', 100),
    bar('2026-10-20', 100),
    bar('2026-10-21', 100),
    bar('2026-10-22', 100),
  ])
}

test('money-market fund: growth is accrued before the close and the cursor advances', async () => {
  const home = makeHome('money-fund-accrual')
  const data = makeData()
  const now = { current: at('2026-10-20', '10:00') }
  const { service } = makeService(home, data, now)
  try {
    setFundBars(data)
    data.setQuote('511990.SH', 100, now.current.toISOString(), { prevClose: 100 })
    const calls = []
    data.fundAccruals = async (requests, toDate) => {
      calls.push({ requests, toDate })
      return {
        state: 'ok',
        signals: { '511990.SH': { growth: 0.00002778, navDate: toDate } },
        moneyMarket: ['511990.SH'],
      }
    }

    await service.account()
    await service.place({ symbol: '511990.SH', side: 'buy', type: 'market', qty: 4200 })
    const cashAfterBuy = (await service.account()).cash

    now.current = at('2026-10-21', '09:31')
    await service.account() // closes 10-20: no prior close, no accrual yet
    now.current = at('2026-10-22', '09:31')
    data.setQuote('511990.SH', 100, now.current.toISOString(), { prevClose: 100 })
    const account = await service.account() // closes 10-21, accrues 10-20

    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0], {
      requests: [{ symbol: '511990.SH', fromDate: '2026-10-19' }],
      toDate: '2026-10-20',
    })
    // 4200 shares × 100 × 0.00002778 = 11.6676 yuan → 1167 cents.
    assert.ok(Math.abs(account.cash - (cashAfterBuy + 11.67)) < 0.01, `${account.cash} vs ${cashAfterBuy}`)
    const moneyMarketPosition = account.positions.find(item => item.symbol === '511990.SH')
    assert.equal(moneyMarketPosition.qty, 4200)
    // Accrued yield is a booked cash dividend, so it joins the inclusive figure
    // once accrued; before booking it does not create a receivable asset.
    assert.equal(moneyMarketPosition.bookedDividendCents, 1167)
    assert.equal(moneyMarketPosition.receivableDividendCents, 0)
    assert.equal(moneyMarketPosition.inclusivePnlCents, moneyMarketPosition.unrealizedPnlCents + 1167)
    assert.equal(account.dividendReceivable, 0)

    const store = new EventStore(eventsPath(home, 'default'))
    const { events } = await store.readAll()
    const dividend = events.find(event => event.type === 'cash.dividend')
    assert.ok(dividend !== undefined)
    assert.equal(dividend.payload.source, 'fund-nav-accrual')
    assert.equal(dividend.payload.date, '2026-10-20')
    assert.equal(dividend.payload.symbol, '511990.SH')
    assert.equal(dividend.payload.qty, 4200)
    assert.equal(dividend.payload.amountCents, 1167)
    const closed = events.find(event => event.type === 'day.closed' && event.payload.date === '2026-10-21')
    assert.ok(dividend.seq < closed.seq)
    assert.equal(closed.payload.income, 'ok')
    assert.deepEqual(closed.payload.fundIncomeCursor, { '511990.SH': '2026-10-20' })
    // No ledger version bump or migration marker: the new source rides on the
    // existing cash.dividend event so old and new builds still interoperate.
    const genesis = events.find(event => event.type === 'account.opened' || event.type === 'account.reset')
    assert.equal(genesis.payload.ledgerVersion ?? 6, 6)
    assert.ok(!events.some(event => event.type === 'ledger.migrated'))

    now.current = at('2026-10-23', '09:31')
    data.setQuote('511990.SH', 100, now.current.toISOString(), { prevClose: 100 })
    const next = await service.account() // closes 10-22, accrues 10-21
    assert.equal(calls.length, 2)
    assert.deepEqual(calls[1], {
      requests: [{ symbol: '511990.SH', fromDate: '2026-10-20' }],
      toDate: '2026-10-21',
    })
    assert.ok(Math.abs(next.cash - (cashAfterBuy + 23.34)) < 0.01, `${next.cash} vs ${cashAfterBuy + 23.34}`)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('money-market fund: a failed NAV lookup is skipped but the cursor still advances', async () => {
  const home = makeHome('money-fund-skipped')
  const data = makeData()
  const now = { current: at('2026-10-20', '10:00') }
  const { service } = makeService(home, data, now)
  try {
    setFundBars(data)
    data.setQuote('511990.SH', 100, now.current.toISOString(), { prevClose: 100 })
    let fail = true
    const calls = []
    data.fundAccruals = async (requests, toDate) => {
      calls.push({ requests, toDate })
      if (fail) return { state: 'failed', signals: {}, moneyMarket: ['511990.SH'], notice: 'nav down' }
      return {
        state: 'ok',
        signals: { '511990.SH': { growth: 0.00002778, navDate: toDate } },
        moneyMarket: ['511990.SH'],
      }
    }

    await service.account()
    await service.place({ symbol: '511990.SH', side: 'buy', type: 'market', qty: 4200 })
    const cashAfterBuy = (await service.account()).cash

    now.current = at('2026-10-21', '09:31')
    await service.account()
    now.current = at('2026-10-22', '09:31')
    const skippedAccount = await service.account()

    assert.ok(Math.abs(skippedAccount.cash - cashAfterBuy) < 0.01, 'no payout may be invented')
    const store = new EventStore(eventsPath(home, 'default'))
    let { events } = await store.readAll()
    const skippedClose = events.find(event => event.type === 'day.closed' && event.payload.date === '2026-10-21')
    assert.equal(skippedClose.payload.income, 'skipped')
    assert.deepEqual(skippedClose.payload.fundIncomeCursor, { '511990.SH': '2026-10-20' })
    assert.ok(!events.some(event => event.type === 'cash.dividend'))

    fail = false
    now.current = at('2026-10-23', '09:31')
    data.setQuote('511990.SH', 100, now.current.toISOString(), { prevClose: 100 })
    const recovered = await service.account()
    assert.equal(calls.length, 2)
    assert.equal(calls[1].requests[0].fromDate, '2026-10-20', 'the skipped day is not retried')
    assert.equal(calls[1].toDate, '2026-10-21')
    assert.ok(Math.abs(recovered.cash - (cashAfterBuy + 11.67)) < 0.01)
    ;({ events } = await store.readAll())
    const recoveredClose = events.find(event => event.type === 'day.closed' && event.payload.date === '2026-10-22')
    assert.equal(recoveredClose.payload.income, 'ok')
    assert.deepEqual(recoveredClose.payload.fundIncomeCursor, { '511990.SH': '2026-10-21' })
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('money-market hint: positions are labelled once from fund metadata without touching the ledger', async () => {
  const home = makeHome('money-fund-hint')
  const data = makeData()
  const now = { current: at('2026-10-20', '10:00') }
  const { service } = makeService(home, data, now)
  let otherService
  try {
    setFundBars(data)
    data.setQuote('511990.SH', 100, now.current.toISOString(), { prevClose: 100 })
    const asked = []
    let state = 'ok'
    data.moneyMarketFunds = async symbols => {
      asked.push([...symbols])
      return state === 'ok'
        ? { state: 'ok', moneyMarket: ['511990.SH'] }
        : { state: 'failed', moneyMarket: [], notice: 'down' }
    }
    const empty = await service.account()
    await service.whenDividendsSettled()
    assert.equal(empty.positions.length, 0)
    assert.equal(asked.length, 0, 'an empty account asks for no fund metadata')

    await service.place({ symbol: '511990.SH', side: 'buy', type: 'market', qty: 4200 })
    await service.account()
    await service.whenDividendsSettled()
    const bought = await service.account()
    await service.whenDividendsSettled()
    assert.equal(bought.positions.find(item => item.symbol === '511990.SH').moneyMarket, true)
    await service.account()
    await service.whenDividendsSettled()
    assert.equal(asked.length, 1, 'a revealed classification is not requested again')

    // A failed lookup must not label the holding as a non-money-market fund;
    // the retry is delayed rather than fired on every panel poll.
    now.current = at('2026-10-20', '10:01')
    const otherHome = makeHome('money-fund-hint-failed')
    const other = makeService(otherHome, data, now)
    otherService = other.service
    state = 'failed'
    try {
      await other.service.account()
      await other.service.whenDividendsSettled()
      await other.service.place({ symbol: '511990.SH', side: 'buy', type: 'market', qty: 100 })
      const before = asked.length
      await other.service.account()
      await other.service.whenDividendsSettled()
      const view = await other.service.account()
      await other.service.whenDividendsSettled()
      assert.equal(view.positions.find(item => item.symbol === '511990.SH').moneyMarket, undefined)
      assert.equal(asked.length, before + 1)
      await other.service.account()
      await other.service.whenDividendsSettled()
      assert.equal(asked.length, before + 1, 'a failed lookup waits before retrying')
    } finally {
      if (otherService !== undefined) await otherService.whenDividendsSettled().catch(() => {})
      await rm(otherHome, { recursive: true, force: true })
    }
  } finally {
    await service.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('money-market hint: opening the account does not wait for slow fund metadata', async () => {
  const home = makeHome('money-fund-hint-nonblocking')
  const data = makeData()
  const now = { current: at('2026-10-20', '10:00') }
  const { service } = makeService(home, data, now)
  try {
    setFundBars(data)
    data.setQuote('511990.SH', 100, now.current.toISOString(), { prevClose: 100 })
    let release
    let started = false
    const gate = new Promise(resolve => { release = resolve })
    data.moneyMarketFunds = async () => {
      started = true
      await gate
      return { state: 'ok', moneyMarket: ['511990.SH'] }
    }
    await service.place({ symbol: '511990.SH', side: 'buy', type: 'market', qty: 4200 })
    const first = await service.account()
    assert.equal(first.positions.find(item => item.symbol === '511990.SH').moneyMarket, undefined)
    for (let attempt = 0; attempt < 100 && !started; attempt += 1) await new Promise(resolve => setTimeout(resolve, 1))
    assert.equal(started, true, 'fund metadata lookup runs in the background')
    release()
    await service.whenDividendsSettled()
    const after = await service.account()
    await service.whenDividendsSettled()
    assert.equal(after.positions.find(item => item.symbol === '511990.SH').moneyMarket, true)
  } finally {
    await service.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('cache: fund accruals are memoised per window and symbol', async () => {
  const clock = 1_000_000
  const asked = []
  const upstream = {
    async quotes() { return { state: 'ok', quotes: [] } },
    async dailyBars() { return { state: 'ok', bars: [] } },
    async minuteBars() { return { state: 'ok', bars: [] } },
    async search() { return [] },
    async marketList() { return { state: 'ok', quotes: [], page: 1 } },
    async distributions() { return { state: 'ok', signals: {} } },
    async fundAccruals(requests, toDate) {
      asked.push({ requests, toDate })
      return {
        state: 'ok',
        signals: Object.fromEntries(requests.map(request => [request.symbol, { growth: 0.00002778, navDate: toDate }])),
        moneyMarket: requests.map(request => request.symbol),
      }
    },
  }
  const cached = new CachedMarketData(upstream, { ttlMs: 5_000, now: () => clock })

  const request = [{ symbol: '511990.SH', fromDate: '2026-10-19' }]
  await cached.fundAccruals(request, '2026-10-20')
  await cached.fundAccruals(request, '2026-10-20')
  assert.equal(asked.length, 1, 'a second close on the same window costs nothing')

  await cached.fundAccruals([{ symbol: '511990.SH', fromDate: '2026-10-20' }], '2026-10-21')
  assert.equal(asked.length, 2, 'a different cursor is a different window')
})
