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
import { FtshareMarketData } from '../lib/data/ftshare-market-data.js'
import { replay } from '../lib/core/replay.js'

const at = (date, hhmm) => new Date(`${date}T${hhmm}:00+08:00`)
const FACTOR = 1.0078686511
const PREV_CLOSE = 141.922
const PER_SHARE = PREV_CLOSE * (1 - 1 / FACTOR)

const bar = (date, open, close) => ({
  time: new Date(`${date}T15:00:00+08:00`).toISOString(),
  open,
  high: Math.max(open, close),
  low: Math.min(open, close),
  close,
  volume: 10_000,
})

function makeHome(name) {
  return join(process.cwd(), 'build', 'paper-trading-test', `${name}-${process.pid}-${Date.now()}`)
}

function makeData({ bars = true } = {}) {
  const quotes = new Map()
  const daily = new Map()
  const data = {
    exDividendCalls: [],
    distributionCalls: 0,
    exDividendHints: async () => ({ state: 'ok', signals: {} }),
    async quotes(symbols) {
      const rows = symbols.map(symbol => quotes.get(symbol)).filter(Boolean)
      return rows.length > 0 ? { state: 'ok', quotes: rows } : { state: 'failed', quotes: [], notice: 'no quote' }
    },
    async dailyBars(symbol) {
      return { state: 'ok', bars: daily.get(symbol) ?? [] }
    },
    async minuteBars() { return { state: 'ok', bars: [] } },
    async search() { return [] },
    async marketList() { return { state: 'ok', quotes: [], page: 1 } },
    async distributions() {
      data.distributionCalls += 1
      return { state: 'ok', signals: {} }
    },
    async fundAccruals() { return { state: 'ok', signals: {}, moneyMarket: [] } },
    setQuote(symbol, price, ts, extra = {}) {
      quotes.set(symbol, { symbol, name: '国债ETF', last: price, marketTs: ts, fetchedAt: ts, ...extra })
    },
  }
  if (bars) {
    daily.set('511010.SH', [
      bar('2026-12-18', 141.8, 141.8),
      bar('2026-12-21', 141.85, PREV_CLOSE),
      bar('2026-12-22', 140.813, 140.799),
    ])
  }
  return data
}

function makeService(home, data, now) {
  const repo = new AccountRepo({ home, accountId: 'default' })
  const service = new PaperService({ repo, data, calendar: new WeekdayTradingCalendar(), now: () => now.current })
  return { repo, service }
}

/** Hold 3,100 shares of 511010 through the 2026-12-21 record-date close. */
async function holdBondEtfOverRecordDate(home, data, now) {
  const { service } = makeService(home, data, now)
  await service.account()
  await service.whenDividendsSettled()
  data.setQuote('511010.SH', PREV_CLOSE, now.current.toISOString(), { name: '国债ETF', prevClose: 141.8 })
  const buy = await service.place({ symbol: '511010.SH', side: 'buy', type: 'market', qty: 3100 })
  assert.equal(buy.status, 'filled')
  return service
}

test('ex-dividend hint: a bond ETF trading ex-date gets the payout explained, not booked from a read', async () => {
  const home = makeHome('ex-div-hint-intraday')
  const data = makeData()
  const now = { current: at('2026-12-21', '10:00') }
  let service
  try {
    service = await holdBondEtfOverRecordDate(home, data, now)
    const cashAfterBuy = (await service.account()).cash
    let calls = 0
    data.exDividendHints = async (symbols, date) => {
      calls += 1
      assert.deepEqual(symbols, ['511010.SH'])
      assert.equal(date, '2026-12-22')
      return { state: 'ok', signals: { '511010.SH': { factor: FACTOR } } }
    }

    now.current = at('2026-12-22', '10:00')
    data.setQuote('511010.SH', 140.799, now.current.toISOString(), { name: '国债ETF', prevClose: PREV_CLOSE })
    const firstRead = await service.account()
    assert.equal(firstRead.positions.find(item => item.symbol === '511010.SH').exDividend, undefined, 'opening returns before the optional hint lookup')
    await service.whenDividendsSettled()
    const account = await service.account()
    await service.whenDividendsSettled()
    const position = account.positions.find(item => item.symbol === '511010.SH')
    assert.ok(position.unrealizedPnlCents < 0, 'the price alone makes the row red on the ex-date')
    const hint = position.exDividend
    assert.ok(hint, 'the ex-dividend hint must be present')
    assert.equal(hint.date, '2026-12-22')
    assert.equal(hint.qty, 3100, 'entitlement is the record-date holding')
    assert.ok(Math.abs(hint.perShare - PER_SHARE) < 1e-9, `${hint.perShare} vs ${PER_SHARE}`)
    // 3,100 × 141.922 × (1 − 1/1.0078686511) = 3,434.85 yuan.
    assert.equal(hint.amountCents, 343_485)
    assert.equal(position.moneyMarket, undefined)
    assert.equal(account.cash, cashAfterBuy, 'the hint is display-only and never moves cash')

    // The main column is inclusive: the red price-only move is completed by the
    // payout the holder is owed, and the same receivable lifts display assets.
    assert.equal(position.bookedDividendCents, 0)
    assert.equal(position.receivableDividendCents, 343_485)
    assert.equal(position.inclusivePnlCents, position.unrealizedPnlCents + 343_485)
    assert.ok(position.inclusivePnlCents > position.unrealizedPnlCents, 'the payout must offset most of the price drop')
    const costCents = position.marketValueCents - position.unrealizedPnlCents
    assert.equal(position.inclusivePnlPct, position.inclusivePnlCents / costCents)
    assert.equal(account.dividendReceivable, 3434.85)
    assert.equal(Math.round(account.equity * 100), Math.round(cashAfterBuy * 100) + position.marketValueCents + 343_485)
    assert.equal(Math.round(account.pnl * 100), Math.round(account.equity * 100) - 100_000_000)

    // A positive signal is remembered for the trade date; another poll costs nothing.
    await service.account()
    await service.whenDividendsSettled()
    assert.equal(calls, 1)
    let { events } = await new EventStore(eventsPath(home, 'default')).readAll()
    assert.ok(!events.some(event => event.type === 'cash.dividend'), 'the read path wrote no dividend')

    // The hint was resolved in the morning, but this close misses the payout
    // (data.distributions below returns nothing). The cached positive hint must
    // not stop the evening poll from booking what it already knows is owed.
    now.current = at('2026-12-22', '16:00')
    data.setQuote('511010.SH', 138.0, now.current.toISOString(), { name: '国债ETF', prevClose: 140.799 })
    await service.account()
    await service.whenDividendsSettled()
    const afterClose = await service.account()
    await service.whenDividendsSettled()
    assert.equal(calls, 1, 'a resolved signal is not probed again')
    assert.equal(Math.round(afterClose.cash * 100), Math.round(cashAfterBuy * 100) + 343_485)
    const settledPosition = afterClose.positions.find(item => item.symbol === '511010.SH')
    assert.equal(settledPosition.bookedDividendCents, 343_485)
    assert.equal(settledPosition.receivableDividendCents, 0, 'booked cash must not stay receivable as well')
    assert.equal(settledPosition.inclusivePnlCents, position.inclusivePnlCents, 'the main number does not jump when cash arrives')
    assert.equal(afterClose.dividendReceivable, 0)
    assert.equal(Math.round(afterClose.equity * 100), Math.round(account.equity * 100), 'receivable converts to cash without changing total assets')
    ;({ events } = await new EventStore(eventsPath(home, 'default')).readAll())
    assert.equal(events.filter(event => event.type === 'cash.dividend').length, 1)
    assert.deepEqual(replay(events, 'default').issues, [])
    await service.account()
    ;({ events } = await new EventStore(eventsPath(home, 'default')).readAll())
    assert.equal(events.filter(event => event.type === 'cash.dividend').length, 1, 'paid once across repeated polls')
  } finally {
    await service.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('ex-dividend hint: after the close it still derives from the record-date snapshot', async () => {
  const home = makeHome('ex-div-hint-after-close')
  const data = makeData()
  const now = { current: at('2026-12-21', '10:00') }
  let service
  try {
    service = await holdBondEtfOverRecordDate(home, data, now)
    const before = await service.account()
    await service.whenDividendsSettled()
    data.exDividendHints = async () => ({ state: 'ok', signals: { '511010.SH': { factor: FACTOR } } })

    // Jump straight to the evening: today's closed snapshot now exists, but the
    // payout and previous close still come from 12-21, not from today's close.
    now.current = at('2026-12-22', '19:00')
    data.setQuote('511010.SH', 140.799, now.current.toISOString(), { name: '国债ETF', prevClose: PREV_CLOSE })
    const firstEvening = await service.account()
    assert.equal(firstEvening.positions.find(item => item.symbol === '511010.SH').exDividend, undefined, 'the evening read returns before the hint refresh')
    await service.whenDividendsSettled()
    const account = await service.account()
    await service.whenDividendsSettled()
    assert.ok(account.settings !== undefined)
    const hint = account.positions.find(item => item.symbol === '511010.SH').exDividend
    assert.ok(hint)
    assert.equal(hint.date, '2026-12-22')
    assert.equal(hint.qty, 3100)
    assert.ok(Math.abs(hint.perShare - PER_SHARE) < 1e-9, `must use 141.922 record-date close, got ${hint.perShare}`)
    assert.equal(hint.amountCents, 343_485)
    assert.equal(data.distributionCalls > 0, true, 'the close itself still ran')

    // The close had run before the factor was published. Once the factor is
    // resolved, the same read books the now-confirmed payout and repairs the
    // closed snapshot instead of only promising it in a tooltip.
    assert.equal(Math.round(account.cash * 100), Math.round(before.cash * 100) + 343_485)
    const { events } = await new EventStore(eventsPath(home, 'default')).readAll()
    const dividends = events.filter(event => event.type === 'cash.dividend')
    assert.equal(dividends.length, 1)
    assert.equal(dividends[0].payload.symbol, '511010.SH')
    assert.equal(dividends[0].payload.date, '2026-12-22')
    assert.equal(dividends[0].payload.qty, 3100)
    assert.equal(dividends[0].payload.amountCents, 343_485)
    assert.equal(dividends[0].payload.source, 'etf-adj-factor')
    const closes = events.filter(event => event.type === 'day.closed' && event.payload.date === '2026-12-22')
    assert.equal(closes.length, 2, 'the late correction replaces the already-recorded close')
    assert.equal(closes[1].payload.cashCents, closes[0].payload.cashCents + 343_485)
    assert.equal(closes[1].payload.equityCents, closes[0].payload.equityCents + 343_485)
    assert.equal(closes[1].payload.income, 'ok')
    const { state, issues } = replay(events, 'default')
    assert.deepEqual(issues, [])
    assert.equal(state.dayEquity.filter(point => point.date === '2026-12-22').length, 1)
    assert.equal(state.dayEquity.at(-1).equityCents, closes[1].payload.equityCents)
    const review = await service.review('all')
    assert.equal(review.income, 3434.85)
    assert.equal(review.equityCurve.at(-1).equity, closes[1].payload.equityCents / 100)

    // Polling again, or reopening the panel in a fresh service, must not pay twice.
    await service.account()
    await service.whenDividendsSettled()
    const restartedService = makeService(home, data, now).service
    const restarted = await restartedService.account()
    await restartedService.whenDividendsSettled()
    assert.equal(Math.round(restarted.cash * 100), Math.round(account.cash * 100))
    const after = await new EventStore(eventsPath(home, 'default')).readAll()
    assert.equal(after.events.filter(event => event.type === 'cash.dividend').length, 1)
  } finally {
    if (service !== undefined) await service.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('ex-dividend hint: a payout already booked by the close is never paid again', async () => {
  const home = makeHome('ex-div-hint-no-double')
  const data = makeData()
  const now = { current: at('2026-12-21', '10:00') }
  let service
  try {
    service = await holdBondEtfOverRecordDate(home, data, now)
    // The normal close sees the factor and books the payout before day.closed.
    data.distributions = async () => ({ state: 'ok', signals: { '511010.SH': { factor: FACTOR } } })
    data.exDividendHints = async () => ({ state: 'ok', signals: { '511010.SH': { factor: FACTOR } } })
    now.current = at('2026-12-22', '16:00')
    data.setQuote('511010.SH', 140.799, now.current.toISOString(), { name: '国债ETF', prevClose: PREV_CLOSE })
    await service.account()
    await service.whenDividendsSettled()
    const account = await service.account()
    await service.whenDividendsSettled()
    assert.ok(account.positions.find(item => item.symbol === '511010.SH').exDividend)
    const { events } = await new EventStore(eventsPath(home, 'default')).readAll()
    const dividends = events.filter(event => event.type === 'cash.dividend')
    assert.equal(dividends.length, 1)
    assert.deepEqual(dividends[0].payload, { date: '2026-12-22', symbol: '511010.SH', qty: 3100, perShare: PER_SHARE, amountCents: 343_485, source: 'etf-adj-factor' })
    assert.equal(events.filter(event => event.type === 'day.closed' && event.payload.date === '2026-12-22').length, 1)
    assert.deepEqual(replay(events, 'default').issues, [])
  } finally {
    if (service !== undefined) await service.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('ex-dividend hint: unpublished factors are probed sparingly, then retried after the close', async () => {
  const home = makeHome('ex-div-hint-retry')
  const data = makeData()
  const now = { current: at('2026-12-21', '10:00') }
  let service
  try {
    service = await holdBondEtfOverRecordDate(home, data, now)
    let published = false
    data.exDividendHints = async (symbols, date) => {
      data.exDividendCalls.push({ symbols: [...symbols], date })
      return { state: 'ok', signals: published && date === '2026-12-22' ? { '511010.SH': { factor: FACTOR } } : {} }
    }

    now.current = at('2026-12-22', '10:00')
    data.setQuote('511010.SH', 140.799, now.current.toISOString(), { name: '国债ETF', prevClose: PREV_CLOSE })
    let account = await service.account()
    await service.whenDividendsSettled()
    account = await service.account()
    await service.whenDividendsSettled()
    assert.equal(account.positions.find(item => item.symbol === '511010.SH').exDividend, undefined, 'no data yet means no hint, not a fake zero payout')
    assert.equal(data.exDividendCalls.length, 1)
    await service.account()
    await service.whenDividendsSettled()
    assert.equal(data.exDividendCalls.length, 1, 'one probe per held fund while trading, not one per poll')

    // The close ran with no published factor; the hint probe retries after it.
    now.current = at('2026-12-22', '16:00')
    await service.account()
    await service.whenDividendsSettled()
    assert.equal(data.exDividendCalls.length, 2)
    account = await service.account()
    await service.whenDividendsSettled()
    assert.equal(data.exDividendCalls.length, 2, 'backoff suppresses an immediate second ask')
    assert.equal(account.positions.find(item => item.symbol === '511010.SH').exDividend, undefined)

    // First backoff is one minute: once the factor appears the hint shows.
    published = true
    now.current = new Date('2026-12-22T16:01:01+08:00')
    account = await service.account()
    await service.whenDividendsSettled()
    account = await service.account()
    await service.whenDividendsSettled()
    assert.equal(data.exDividendCalls.length, 3)
    assert.equal(account.positions.find(item => item.symbol === '511010.SH').exDividend.amountCents, 343_485)
    await service.account()
    await service.whenDividendsSettled()
    assert.equal(data.exDividendCalls.length, 3, 'a found signal is not requested again')

    // The next trade date is no longer this fund's ex-date.
    published = false
    now.current = at('2026-12-23', '09:31')
    data.setQuote('511010.SH', 140.9, now.current.toISOString(), { name: '国债ETF', prevClose: 140.799 })
    account = await service.account()
    await service.whenDividendsSettled()
    account = await service.account()
    await service.whenDividendsSettled()
    assert.equal(account.positions.find(item => item.symbol === '511010.SH').exDividend, undefined)
  } finally {
    if (service !== undefined) await service.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('ex-dividend hint: a fresh service next morning still books the payout the rolled close missed', async () => {
  const home = makeHome('ex-div-hint-next-morning')
  const data = makeData()
  const now = { current: at('2026-12-21', '10:00') }
  let original
  let restarted
  let third
  try {
    original = await holdBondEtfOverRecordDate(home, data, now)
    const before = await original.account()
    await original.whenDividendsSettled()
    const cashAfterBuy = before.cash
    const asked = []
    data.exDividendHints = async (symbols, date) => {
      asked.push({ symbols: [...symbols], date })
      return { state: 'ok', signals: date === '2026-12-22' ? { '511010.SH': { factor: FACTOR } } : {} }
    }

    // No evening poll ever saw the factor; the next morning is a new service
    // instance, so only the already-closed snapshot and the published factor remain.
    now.current = at('2026-12-23', '09:31')
    data.setQuote('511010.SH', 140.9, now.current.toISOString(), { name: '国债ETF', prevClose: 140.799 })
    restarted = makeService(home, data, now).service
    const firstRead = await restarted.account()
    assert.equal(firstRead.positions.find(item => item.symbol === '511010.SH').bookedDividendCents, 0, 'the first read returns before the background repair')
    await restarted.whenDividendsSettled()
    const account = await restarted.account()
    await restarted.whenDividendsSettled()
    assert.equal(account.tradeDate, '2026-12-23')
    const position = account.positions.find(item => item.symbol === '511010.SH')
    assert.equal(position.exDividend, undefined, '12-23 is not this fund ex-date')
    assert.equal(Math.round(account.cash * 100), Math.round(cashAfterBuy * 100) + 343_485)
    assert.ok(asked.some(call => call.date === '2026-12-22'), 'the closed date is checked for a missed payout')
    const { events } = await new EventStore(eventsPath(home, 'default')).readAll()
    const dividends = events.filter(event => event.type === 'cash.dividend')
    assert.equal(dividends.length, 1)
    assert.equal(dividends[0].payload.date, '2026-12-22')
    assert.equal(dividends[0].payload.amountCents, 343_485)
    const rep = replay(events, 'default')
    assert.deepEqual(rep.issues, [])
    const closes = events.filter(event => event.type === 'day.closed' && event.payload.date === '2026-12-22')
    assert.equal(closes.length, 2)
    const point = rep.state.dayEquity.find(item => item.date === '2026-12-22')
    assert.equal(point.equityCents, closes[0].payload.equityCents + 343_485)
    assert.equal(point.cashCents, closes[0].payload.cashCents + 343_485)
    // Another poll or restart does not re-check a closed date that is already
    // settled, even though a new service does its one hint probe for today.
    const closedChecks = asked.filter(call => call.date === '2026-12-22').length
    assert.equal(closedChecks, 1)
    await restarted.account()
    await restarted.whenDividendsSettled()
    third = makeService(home, data, now).service
    await third.account()
    await third.whenDividendsSettled()
    assert.equal(asked.filter(call => call.date === '2026-12-22').length, closedChecks)
    const after = await new EventStore(eventsPath(home, 'default')).readAll()
    assert.equal(after.events.filter(event => event.type === 'cash.dividend').length, 1)
  } finally {
    if (original !== undefined) await original.whenDividendsSettled().catch(() => {})
    if (restarted !== undefined) await restarted.whenDividendsSettled().catch(() => {})
    if (third !== undefined) await third.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('ex-dividend hint: a missed payout is still found after a later close has become the newest snapshot', async () => {
  const home = makeHome('ex-div-hint-second-last-close')
  const data = makeData()
  const now = { current: at('2026-12-21', '10:00') }
  let original
  let restarted
  try {
    original = await holdBondEtfOverRecordDate(home, data, now)
    const before = await original.account()
    await original.whenDividendsSettled()
    const cashAfterBuy = before.cash
    const asked = []
    data.exDividendHints = async (symbols, date) => {
      asked.push({ symbols: [...symbols], date })
      return { state: 'ok', signals: date === '2026-12-22' ? { '511010.SH': { factor: FACTOR } } : {} }
    }

    // The panel was not opened at all on 12-23. The scheduler still closed
    // 12-23 (without the payout), so 12-22 is now the second-newest snapshot.
    now.current = at('2026-12-23', '19:00')
    data.setQuote('511010.SH', 140.9, now.current.toISOString(), { name: '国债ETF', prevClose: 140.799 })
    restarted = makeService(home, data, now).service
    const firstRead = await restarted.account()
    assert.equal(firstRead.positions.find(item => item.symbol === '511010.SH').bookedDividendCents, 0, 'the first read returns before the background repair')
    await restarted.whenDividendsSettled()
    const account = await restarted.account()
    await restarted.whenDividendsSettled()
    assert.equal(account.tradeDate, '2026-12-23')
    assert.equal(account.positions.find(item => item.symbol === '511010.SH').exDividend, undefined)
    assert.equal(Math.round(account.cash * 100), Math.round(cashAfterBuy * 100) + 343_485)
    assert.ok(asked.some(call => call.date === '2026-12-22'), 'older recent closes are re-checked too')
    const position = account.positions.find(item => item.symbol === '511010.SH')
    assert.equal(position.bookedDividendCents, 343_485)
    assert.equal(position.inclusivePnlCents, position.unrealizedPnlCents + 343_485)
    assert.equal(account.dividendReceivable, 0)
    const { events } = await new EventStore(eventsPath(home, 'default')).readAll()
    const dividends = events.filter(event => event.type === 'cash.dividend')
    assert.equal(dividends.length, 1)
    assert.equal(dividends[0].payload.date, '2026-12-22')
    const rep = replay(events, 'default')
    assert.deepEqual(rep.issues, [])
    const closes = events.filter(event => event.type === 'day.closed' && event.payload.date === '2026-12-22')
    assert.equal(closes.length, 2)
    assert.equal(rep.state.dayEquity.find(point => point.date === '2026-12-22').equityCents, closes[0].payload.equityCents + 343_485)
    // The later 12-23 close was recorded before the payout was booked; its
    // corrected snapshot must carry the same cash so review and live assets agree.
    const nextCloses = events.filter(event => event.type === 'day.closed' && event.payload.date === '2026-12-23')
    assert.equal(nextCloses.length, 2)
    assert.equal(nextCloses[1].payload.cashCents, nextCloses[0].payload.cashCents + 343_485)
    assert.equal(nextCloses[1].payload.equityCents, nextCloses[0].payload.equityCents + 343_485)
    const lastPoint = rep.state.dayEquity.at(-1)
    assert.equal(lastPoint.date, '2026-12-23')
    assert.equal(lastPoint.cashCents, nextCloses[1].payload.cashCents)
    assert.equal(lastPoint.equityCents, nextCloses[1].payload.equityCents)
    const review = await restarted.review('all')
    assert.equal(review.equityCurve.at(-1).equity, lastPoint.equityCents / 100)
    assert.equal(review.equityCurve.at(-1).cash, lastPoint.cashCents / 100)
    // A further poll does not re-query reconciled dates or pay twice.
    const checks = asked.length
    await restarted.account()
    await restarted.whenDividendsSettled()
    assert.equal(asked.length, checks)
    assert.equal((await new EventStore(eventsPath(home, 'default')).readAll()).events.filter(event => event.type === 'cash.dividend').length, 1)
  } finally {
    if (original !== undefined) await original.whenDividendsSettled().catch(() => {})
    if (restarted !== undefined) await restarted.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('ex-dividend hint: opening the account does not wait for a slow hint lookup', async () => {
  const home = makeHome('ex-div-hint-nonblocking')
  const data = makeData()
  const now = { current: at('2026-12-21', '10:00') }
  let service
  try {
    service = await holdBondEtfOverRecordDate(home, data, now)
    let release
    let started = false
    const gate = new Promise(resolve => { release = resolve })
    data.exDividendHints = async () => {
      started = true
      await gate
      return { state: 'ok', signals: { '511010.SH': { factor: FACTOR } } }
    }
    now.current = at('2026-12-22', '10:00')
    data.setQuote('511010.SH', 140.799, now.current.toISOString(), { name: '国债ETF', prevClose: PREV_CLOSE })
    const first = await service.account()
    assert.equal(first.positions.find(item => item.symbol === '511010.SH').exDividend, undefined)
    for (let attempt = 0; attempt < 100 && !started; attempt += 1) await new Promise(resolve => setTimeout(resolve, 1))
    assert.equal(started, true, 'the slow upstream lookup runs in the background')
    release()
    await service.whenDividendsSettled()
    const settled = await service.account()
    await service.whenDividendsSettled()
    assert.equal(settled.positions.find(item => item.symbol === '511010.SH').exDividend.amountCents, 343_485)
  } finally {
    if (service !== undefined) await service.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('ex-dividend hint: a published row with no payout is final for the day', async () => {
  const home = makeHome('ex-div-hint-published')
  const data = makeData()
  const now = { current: at('2026-12-21', '10:00') }
  let service
  try {
    service = await holdBondEtfOverRecordDate(home, data, now)
    let calls = 0
    data.exDividendHints = async (symbols, date) => {
      calls += 1
      assert.equal(date, '2026-12-22')
      return { state: 'ok', signals: {}, published: [...symbols] }
    }
    now.current = at('2026-12-22', '10:00')
    data.setQuote('511010.SH', 140.799, now.current.toISOString(), { name: '国债ETF', prevClose: PREV_CLOSE })
    await service.account()
    await service.whenDividendsSettled()
    let account = await service.account()
    await service.whenDividendsSettled()
    assert.equal(calls, 1, 'a dated row with factor 1 is not retried while trading')
    assert.equal(account.positions.find(item => item.symbol === '511010.SH').exDividend, undefined)

    now.current = at('2026-12-22', '16:00')
    data.setQuote('511010.SH', 140.799, now.current.toISOString(), { name: '国债ETF', prevClose: PREV_CLOSE })
    await service.account()
    await service.whenDividendsSettled()
    account = await service.account()
    await service.whenDividendsSettled()
    assert.equal(calls, 1, 'nor after the close: the published no-payout row is already the answer')
  } finally {
    if (service !== undefined) await service.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('closed-date checks: a successful no-payout check is remembered across a fresh service', async () => {
  const home = makeHome('ex-div-hint-cache')
  const data = makeData()
  const now = { current: at('2026-12-21', '10:00') }
  let original
  let first
  let second
  try {
    original = await holdBondEtfOverRecordDate(home, data, now)
    const asked = []
    data.exDividendHints = async (symbols, date) => {
      asked.push({ date, symbols: [...symbols] })
      return { state: 'ok', signals: {} }
    }
    now.current = at('2026-12-23', '09:31')
    data.setQuote('511010.SH', 140.9, now.current.toISOString(), { name: '国债ETF', prevClose: 140.799 })
    first = makeService(home, data, now).service
    await first.account()
    await first.whenDividendsSettled()
    const closedBefore = asked.filter(call => call.date < '2026-12-23').map(call => call.date)
    assert.ok(closedBefore.length > 0, 'the first fresh service checks recent closed dates')

    second = makeService(home, data, now).service
    await second.account()
    await second.whenDividendsSettled()
    const closedAfter = asked.filter(call => call.date < '2026-12-23').map(call => call.date)
    assert.deepEqual(closedAfter, closedBefore, 'a fresh service must not re-ask closed dates already answered')
  } finally {
    if (original !== undefined) await original.whenDividendsSettled().catch(() => {})
    if (first !== undefined) await first.whenDividendsSettled().catch(() => {})
    if (second !== undefined) await second.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('closed-date checks: failures back off instead of retrying every minute', async () => {
  const home = makeHome('ex-div-hint-failure-backoff')
  const data = makeData()
  const now = { current: at('2026-12-21', '10:00') }
  let original
  let restarted
  try {
    original = await holdBondEtfOverRecordDate(home, data, now)
    const asked = []
    data.exDividendHints = async (symbols, date) => {
      asked.push(date)
      if (date < '2026-12-23') return { state: 'failed', signals: {}, notice: 'down' }
      return { state: 'ok', signals: {}, published: [...symbols] }
    }
    now.current = at('2026-12-23', '09:31')
    data.setQuote('511010.SH', 140.9, now.current.toISOString(), { name: '国债ETF', prevClose: 140.799 })
    restarted = makeService(home, data, now).service
    const closedCalls = () => asked.filter(date => date < '2026-12-23').length
    await restarted.account()
    await restarted.whenDividendsSettled()
    const firstCount = closedCalls()
    assert.ok(firstCount > 0)

    now.current = new Date('2026-12-23T09:32:01+08:00')
    await restarted.account()
    await restarted.whenDividendsSettled()
    const secondCount = closedCalls()
    assert.ok(secondCount > firstCount, 'the first failure retries after one minute')

    now.current = new Date('2026-12-23T09:33:02+08:00')
    await restarted.account()
    await restarted.whenDividendsSettled()
    assert.equal(closedCalls(), secondCount, 'the second backoff is two minutes, not another immediate retry')

    now.current = new Date('2026-12-23T09:34:02+08:00')
    await restarted.account()
    await restarted.whenDividendsSettled()
    assert.ok(closedCalls() > secondCount, 'the retry resumes once the backoff expires')
  } finally {
    if (original !== undefined) await original.whenDividendsSettled().catch(() => {})
    if (restarted !== undefined) await restarted.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('ex-dividend hint: empty accounts, money-market funds and stocks are never probed', async () => {
  const home = makeHome('ex-div-hint-scope')
  const data = makeData()
  const now = { current: at('2026-10-20', '10:00') }
  let service
  try {
    service = makeService(home, data, now).service
    await service.account()
    await service.whenDividendsSettled()
    assert.equal(data.exDividendCalls.length, 0, 'an empty account asks nothing')

    data.moneyMarketFunds = async () => ({ state: 'ok', moneyMarket: ['511990.SH'] })
    data.exDividendHints = async (symbols, date) => {
      data.exDividendCalls.push([...symbols])
      return { state: 'ok', signals: {} }
    }
    data.setQuote('511990.SH', 100, now.current.toISOString(), { prevClose: 100 })
    await service.place({ symbol: '511990.SH', side: 'buy', type: 'market', qty: 4200 })
    await service.account()
    await service.whenDividendsSettled()
    now.current = at('2026-10-21', '10:00')
    data.setQuote('511990.SH', 100, now.current.toISOString(), { prevClose: 100 })
    await service.account()
    await service.whenDividendsSettled()
    const morning = await service.account()
    await service.whenDividendsSettled()
    assert.equal(morning.positions.find(item => item.symbol === '511990.SH').moneyMarket, true)
    assert.equal(data.exDividendCalls.length, 0, 'money-market yield has its own hint')
  } finally {
    if (service !== undefined) await service.whenDividendsSettled().catch(() => {})
    await rm(home, { recursive: true, force: true })
  }
})

test('ftshare adapter: ex-dividend hints read only fund factors and keep the normalized signal', async () => {
  const calls = []
  const service = {
    async listTools() { return [{ tool: 'ft_v1_etf_adjust_factor' }] },
    async call(tool, args) {
      calls.push({ tool, args })
      if (tool === 'ft_v1_etf_adjust_factor' && args.symbol === '511010.SH') {
        return { ok: true, state: 'available', rows: [{ symbol: '511010.SH', trade_date: '20261222', adj_factor: String(FACTOR) }] }
      }
      return { ok: true, state: 'available', rows: [{ symbol: args.symbol, trade_date: '20261222', adj_factor: '1' }] }
    },
  }
  const data = new FtshareMarketData(service)
  const result = await data.exDividendHints(['511010.SH', '511030.SH', '600519.SH'], '2026-12-22')
  assert.equal(result.state, 'ok')
  assert.deepEqual(result.signals, { '511010.SH': { factor: FACTOR } })
  assert.deepEqual(result.published, ['511010.SH', '511030.SH'], 'a factor-1 row still counts as published data')
  assert.deepEqual(calls.map(call => call.args.symbol).sort(), ['511010.SH', '511030.SH'], 'only held funds are asked')
  assert.equal(calls[0].args.trade_date, '20261222')
})

test('cache: an empty hint probe does not mask the same date at the close', async () => {
  let hintCalls = 0
  let distributionCalls = 0
  const inner = {
    async exDividendHints() {
      hintCalls += 1
      return { state: 'ok', signals: {} }
    },
    async distributions() {
      distributionCalls += 1
      return { state: 'ok', signals: { '511010.SH': { factor: FACTOR } } }
    },
  }
  const cached = new CachedMarketData(inner, { now: () => 1_000 })
  const hint = await cached.exDividendHints(['511010.SH'], '2026-12-22')
  assert.deepEqual(hint.signals, {})
  const close = await cached.distributions(['511010.SH'], '2026-12-22')
  assert.deepEqual(close.signals, { '511010.SH': { factor: FACTOR } })
  assert.equal(hintCalls, 1)
  assert.equal(distributionCalls, 1, 'the hint probe keeps its own unshared "not yet" state')
})
