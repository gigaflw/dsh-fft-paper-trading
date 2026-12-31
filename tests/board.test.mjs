import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { alignBenchmark, buildWeightHistory, toStockBoard } from '../lib/core/visualization.js'
import { PaperService } from '../lib/service/paper-service.js'
import { AccountRepo } from '../lib/store/repo.js'
import { WeekdayTradingCalendar } from '../lib/data/trading-calendar-port.js'

const DATE1 = '2026-10-19'
const DATE2 = '2026-10-20'

function bar(date, close) {
  return { time: `${date}T02:00:00.000Z`, open: close, high: close, low: close, close, volume: 1_000_000 }
}

function makeData() {
  const prices = new Map()
  let benchmarkBars = [bar(DATE1, 100), bar(DATE2, 102)]
  return {
    prices,
    setBenchmark(bars) { benchmarkBars = bars },
    async quotes(symbols) {
      const rows = symbols.map(symbol => prices.get(symbol)).filter(Boolean)
      return rows.length > 0 ? { state: 'ok', quotes: rows } : { state: 'failed', quotes: [], notice: 'no quote' }
    },
    async dailyBars(symbol) {
      if (symbol === '510300.SH') return { state: 'ok', bars: benchmarkBars }
      return { state: 'ok', bars: [] }
    },
    async minuteBars() { return { state: 'ok', bars: [] } },
    async search() { return [] },
    async marketList() { return { state: 'ok', quotes: [], page: 1 } },
    async distributions() { return { state: 'ok', signals: {} } },
    async fundAccruals() { return { state: 'ok', signals: {}, moneyMarket: [] } },
  }
}

function quote(data, symbol, price, ts, name) {
  data.prices.set(symbol, { symbol, name, last: price, marketTs: ts, fetchedAt: ts })
}

function stockState({ dates, closes, equities, cash = [], initialCashCents = 1_000_000_00 }) {
  const positions = {}
  for (const [symbol, series] of Object.entries(closes)) {
    positions[symbol] = { symbol, name: `${symbol} 名称`, qty: 100, available: 100, costCents: 100_00, lastPrice: series.at(-1) }
  }
  return {
    accountId: 'default', version: 1, ledgerVersion: 1, initialCashCents,
    cashCents: equities.at(-1) - Object.values(closes).reduce((sum, series) => sum + Math.round(100 * series.at(-1) * 100), 0),
    settings: {}, t1Enabled: false, positions: {}, orders: {}, fills: [], cashFlows: [], income: [],
    tradeDate: dates.at(-1), lastOpenedDate: dates.at(-1), blocked: false, lastSeq: 0, createdAt: `${dates[0]}T00:00:00Z`,
    dayEquity: dates.map((date, i) => ({
      date, equityCents: equities[i], cashCents: 100_00,
      closePrices: Object.fromEntries(Object.entries(closes).map(([symbol, series]) => [symbol, series[i]])),
      positions: Object.entries(closes).map(([symbol, series]) => ({ symbol, name: `${symbol} 名称`, qty: 100, available: 100, costCents: 100_00, lastPrice: series[i] })),
    })),
        ...{},
  }
}

test('board: correlation becomes available only with enough common history and is directionally correct', () => {
  const dates = Array.from({ length: 22 }, (_, i) => `2026-09-${String(i + 1).padStart(2, '0')}`)
  // Two symbols moving in opposite directions every day.
  const closesA = dates.map((_, i) => (i % 2 === 0 ? 100 : 101))
  const closesB = dates.map((_, i) => (i % 2 === 0 ? 100 : 99))
  const state = stockState({ dates, closes: { A: closesA, B: closesB }, equities: dates.map(() => 200_00) })
  state.cashCents = 100_00
  const analysis = {
    equityCents: 200_00, cashCents: 100_00, pnlCents: 0, positionPct: 0.5, cashPct: 0.5, holdingCount: 2,
    holdings: [
      { symbol: 'A', name: 'A 名称', qty: 100, priceDecimals: 2, costCents: 100_00, marketValueCents: 101_00, weightPct: 0.5, pnlCents: 0, priceReturnPct: 0, returnPct: 0, contributionPct: 0, holdingDays: 20, unit: '股', lastPrice: 101 },
      { symbol: 'B', name: 'B 名称', qty: 100, priceDecimals: 2, costCents: 100_00, marketValueCents: 99_00, weightPct: 0.5, pnlCents: 0, priceReturnPct: 0, returnPct: 0, contributionPct: 0, holdingDays: 20, unit: '股', lastPrice: 99 },
    ],
  }
  const board = toStockBoard(state, analysis)
  assert.equal(board.correlation.available, true)
  assert.equal(board.correlation.observations, 21)
  assert.equal(board.correlation.requiredObservations, 20)
  assert.ok(Math.abs(board.correlation.matrix[0][1] + 1) < 1e-12)
  assert.equal(board.correlation.matrix[1][0], board.correlation.matrix[0][1])

  // One day shorter: below the threshold, matrix stays unavailable.
  const shortState = stockState({ dates: dates.slice(0, 20), closes: { A: closesA.slice(0, 20), B: closesB.slice(0, 20) }, equities: new Array(20).fill(200_00) })
  shortState.cashCents = 100_00
  const shortBoard = toStockBoard(shortState, analysis)
  assert.equal(shortBoard.correlation.available, false)
  assert.equal(shortBoard.correlation.reason, 'insufficient_history')
  assert.equal(shortBoard.correlation.observations, 19)
})

test('board: attribution keeps closed high-turnover cycles, trade days group fills and carry order notes', () => {
  const state = stockState({
    dates: ['2026-10-19', '2026-10-20'], closes: { A: [10, 12] }, equities: [1_000_00, 1_200_00],
  })
  state.fills = [
    { id: 'f1', orderId: 'o1', symbol: 'A', name: '标的A', side: 'buy', price: 10, qty: 100, amountCents: 1_000_00, fees: { commissionCents: 10, stampCents: 0, transferCents: 0, totalCents: 10 }, ts: '2026-10-19T02:00:00Z', tradeDate: '2026-10-19' },
    { id: 'f2', orderId: 'o2', symbol: 'A', name: '标的A', side: 'sell', price: 12, qty: 100, amountCents: 1_200_00, fees: { commissionCents: 10, stampCents: 0, transferCents: 0, totalCents: 10 }, ts: '2026-10-20T02:00:00Z', tradeDate: '2026-10-20' },
  ]
  state.orders = { o1: { id: 'o1', note: '试探建仓' }, o2: { id: 'o2', note: '止盈离场' } }
  state.income = [{ kind: 'dividend', ts: '2026-10-20T03:00:00Z', date: '2026-10-20', amountCents: 5_00, symbol: 'A', source: 'stock-dividend' }]
  state.cashCents = 1_200_00 - 10 + 5_00
  state.positions = {}
  const analysis = {
    equityCents: 1_200_00 - 10 + 5_00, cashCents: state.cashCents, pnlCents: 1_200_00 - 10 + 5_00 - 1_000_00,
    positionPct: 0, cashPct: 1, holdingCount: 0, holdings: [],
  }
  const board = toStockBoard(state, analysis)
  // 100 shares: bought for 100000 + 10 fee, sold for 120000 - 10 fee, plus 500 income.
  const expected = 1_200_00 - 10 - (1_000_00 + 10) + 5_00
  assert.equal(board.attribution.items.length, 1)
  assert.equal(board.attribution.items[0].symbol, 'A')
  assert.equal(board.attribution.items[0].closed, true)
  assert.equal(board.attribution.items[0].pnlCents, expected)
  assert.equal(board.attribution.items[0].pnlCents + board.attribution.otherCents, analysis.pnlCents)
  assert.equal(board.tradeDays.length, 2)
  assert.equal(board.tradeDays[0].actions[0].note, '试探建仓')
  assert.equal(board.tradeDays[1].actions[0].side, 'sell')
  assert.equal(board.tradeDays[1].sellCents, 1_200_00)
  assert.equal(board.attribution.items[0].pnlCents, expected)
})

test('board service: benchmark, curve, weights, notes and live attribution come from one payload', async () => {
  const home = join(process.cwd(), 'build', 'paper-trading-test', `board-service-${process.pid}-${Date.now()}`)
  const data = makeData()
  let now = new Date('2026-10-19T02:00:00.000Z')
  const service = new PaperService({
    repo: new AccountRepo({ home, accountId: 'default' }),
    data,
    calendar: new WeekdayTradingCalendar(),
    now: () => now,
  })
  try {
    quote(data, '600519.SH', 10, now.toISOString(), '贵州茅台')
    const order = await service.place({ symbol: '600519.SH', side: 'buy', type: 'market', qty: 100, note: '首日建仓' })
    assert.equal(order.status, 'filled')
    let board = await service.board()
    assert.equal(board.benchmark, null, 'no benchmark on opening day before a second observation')
    assert.equal(board.benchmarkNotice, undefined)
    assert.equal(board.tradeDays.length, 1)
    assert.equal(board.tradeDays[0].actions[0].note, '首日建仓')
    assert.equal(board.series.length, 1)
    assert.equal(board.series[0].totalReturn, board.totalReturnPct)
    assert.equal(board.attribution.items.length, 1)
    assert.equal(board.attribution.items[0].pnlCents + board.attribution.otherCents, board.pnlCents)

    now = new Date('2026-10-20T02:00:00.000Z')
    quote(data, '600519.SH', 10, now.toISOString(), '贵州茅台')
    await service.account()
    quote(data, '600519.SH', 10.2, now.toISOString(), '贵州茅台')
    await service.tick()
    board = await service.board()
    assert.equal(board.series.length, 2)
    assert.equal(board.series[0].date, DATE1)
    assert.equal(board.series[1].date, DATE2)
    assert.ok(board.series[1].index > 1)
    assert.ok(board.series[1].drawdown >= 0)
    const benchmarkPoints = board.benchmark?.points ?? []
    assert.deepEqual(benchmarkPoints.map(p => p.date), [DATE1, DATE2])
    assert.equal(benchmarkPoints[0].index, board.series[0].index, 'first-day benchmark is normalized to the portfolio first factor when no earlier bar exists')
    assert.ok(Math.abs(benchmarkPoints[1].index / benchmarkPoints[0].index - 1.02) < 1e-12)
    assert.equal(board.benchmark?.symbol, '510300.SH')
    assert.equal(board.weightHistory.at(-1).date, DATE2)
    const weights = board.weightHistory.at(-1).weights
    assert.ok(Math.abs(weights['600519.SH'] + weights.CASH - 1) < 1e-9)
    assert.equal(board.weightHistory[0].date, DATE1)
    assert.equal(board.correlation.available, false)
    assert.equal(board.correlation.reason, 'too_few_symbols')
    // A second board call reuses the benchmark cache and still returns the same series.
    const again = await service.board()
    assert.deepEqual(again.benchmark, board.benchmark)
    assert.equal(again.attribution.items[0].pnlCents + again.attribution.otherCents, again.pnlCents)
  } finally {
    await import('node:fs/promises').then(fs => fs.rm(home, { recursive: true, force: true }))
  }
})

test('board service: a fresh account requests no benchmark data and still returns the cash-only board', async () => {
  const home = join(process.cwd(), 'build', 'paper-trading-test', `board-empty-${process.pid}-${Date.now()}`)
  const data = makeData()
  let calls = 0
  const dailyBars = data.dailyBars
  data.dailyBars = async (...args) => { calls += 1; return dailyBars(...args) }
  const now = new Date(`${DATE1}T02:00:00.000Z`)
  const service = new PaperService({ repo: new AccountRepo({ home, accountId: 'default' }), data, calendar: new WeekdayTradingCalendar(), now: () => now })
  try {
    const board = await service.board()
    assert.equal(calls, 0, 'empty account must not spend a daily-bar request')
    assert.equal(board.benchmark, null)
    assert.equal(board.benchmarkNotice, undefined)
    assert.equal(board.tradeDays.length, 0)
    assert.equal(board.attribution.items.length, 0)
    assert.equal(board.holdingCount, 0)
    assert.equal(board.cashPct, 1)
    assert.equal(board.weightHistory.length, 0, 'no trades means no weight snapshots yet')
    assert.equal(board.correlation.available, false)
    assert.equal(board.correlation.reason, 'too_few_symbols')
  } finally {
    await import('node:fs/promises').then(fs => fs.rm(home, { recursive: true, force: true }))
  }
})

test('board service: benchmark outage degrades to the portfolio-only curve and never throws', async () => {
  const home = join(process.cwd(), 'build', 'paper-trading-test', `board-degrade-${process.pid}-${Date.now()}`)
  const data = makeData()
  let now = new Date(`${DATE1}T02:00:00.000Z`)
  const service = new PaperService({ repo: new AccountRepo({ home, accountId: 'default' }), data, calendar: new WeekdayTradingCalendar(), now: () => now })
  try {
    quote(data, '600519.SH', 10, now.toISOString(), '贵州茅台')
    await service.place({ symbol: '600519.SH', side: 'buy', type: 'market', qty: 100 })
    now = new Date(`${DATE2}T02:00:00.000Z`)
    quote(data, '600519.SH', 10, now.toISOString(), '贵州茅台')
    await service.account()
    quote(data, '600519.SH', 10.2, now.toISOString(), '贵州茅台')
    await service.tick()
    data.dailyBars = async () => { throw new Error('upstream unavailable') }
    const board = await service.board()
    assert.equal(board.benchmark, null)
    assert.equal(board.benchmarkNotice, '基准行情暂不可用')
    assert.equal(board.series.length, 2)
    assert.equal(board.series.at(-1).totalReturn, board.totalReturnPct)
    // The failure is cached briefly; the next call does not hit upstream again.
    let calls = 0
    data.dailyBars = async () => { calls += 1; return { state: 'ok', bars: [bar(DATE1, 100), bar(DATE2, 102)] } }
    const again = await service.board()
    assert.equal(calls, 0)
    assert.equal(again.benchmark, null)
    assert.equal(again.benchmarkNotice, '基准行情暂不可用')
    // After the backoff window the next call retries and recovers.
    now = new Date(now.getTime() + 6 * 60_000)
    const recovered = await service.board()
    assert.equal(calls, 1)
    assert.equal(recovered.benchmark?.symbol, '510300.SH')
    assert.equal(recovered.benchmarkNotice, undefined)
  } finally {
    await import('node:fs/promises').then(fs => fs.rm(home, { recursive: true, force: true }))
  }
})

test('board: weight history uses the day close before stale position marks and exposes receivable weight', () => {
  const d1 = '2026-09-01', d2 = '2026-09-02'
  const state = stockState({ dates: [d1, d2], closes: { A: [10, 20] }, equities: [300_000, 300_000] })
  state.fills = [{ tradeDate: d1 }]
  state.dayEquity[0].positions[0].lastPrice = 10 // stale previous mark
  state.dayEquity[0].closePrices.A = 20 // today's close recorded for the snapshot
  state.dayEquity[0].cashCents = 100_000
  const analysis = { holdings: [{ symbol: 'A', weightPct: 0.6 }], cashPct: 0.3, receivableCents: 100_000, equityCents: 1_000_000 }
  const history = buildWeightHistory(state, analysis)
  assert.equal(history.length, 2)
  assert.ok(Math.abs(history[0].weights.A - 200_000 / 300_000) < 1e-12, 'snapshot weight uses closePrices, not the stale lastPrice')
  assert.ok(Math.abs(history[0].weights.CASH - 100_000 / 300_000) < 1e-12)
  const live = history.at(-1).weights
  assert.equal(live.A, 0.6)
  assert.equal(live.CASH, 0.3)
  assert.ok(Math.abs(live.RECEIVABLE - 0.1) < 1e-12)
  assert.ok(Math.abs(live.A + live.CASH + live.RECEIVABLE - 1) < 1e-12)
})

test('board: benchmark includes the prior close when available and rebases unknown first day to the NAV start', () => {
  const d0 = '2026-10-16'
  const withPrior = alignBenchmark([DATE1, DATE2], [bar(d0, 90), bar(DATE1, 99), bar(DATE2, 108)], 'X', '基准')
  assert.ok(withPrior)
  assert.ok(Math.abs(withPrior.points[0].index - 1.1) < 1e-12)
  assert.ok(Math.abs(withPrior.points[1].index - 1.2) < 1e-12)
  const fallback = alignBenchmark([DATE1, DATE2], [bar(DATE1, 100), bar(DATE2, 110)], 'X', '基准', 1.05)
  assert.ok(fallback)
  assert.ok(Math.abs(fallback.points[0].index - 1.05) < 1e-12)
  assert.ok(Math.abs(fallback.points[1].index - 1.155) < 1e-12)
})

test('board: correlation uses a shared grid across a missing quote and keeps zero-variance pairs as null', () => {
  const dates = Array.from({ length: 22 }, (_, i) => `2026-09-${String(i + 1).padStart(2, '0')}`)
  const closesA = dates.map((_, i) => (i % 2 === 0 ? 100 : 101))
  const closesB = dates.map((_, i) => (i % 2 === 0 ? 100 : 99))
  const closesC = dates.map(() => 100)
  const makeAnalysis = symbols => ({
    equityCents: 300_00, cashCents: 0, pnlCents: 0, positionPct: 1, cashPct: 0, holdingCount: symbols.length,
    holdings: symbols.map(symbol => ({
      symbol, name: `${symbol} 名称`, qty: 100, priceDecimals: 2, costCents: 100_00, marketValueCents: 100_00, weightPct: 1 / symbols.length,
      pnlCents: 0, priceReturnPct: 0, returnPct: 0, contributionPct: 0, holdingDays: 20, unit: '股', lastPrice: 100,
    })),
  })
  const flatState = stockState({ dates, closes: { A: closesA, B: closesB, C: closesC }, equities: dates.map(() => 300_00) })
  flatState.cashCents = 0
  const corr = toStockBoard(flatState, makeAnalysis(['A', 'B', 'C'])).correlation
  assert.equal(corr.available, true)
  assert.ok(Math.abs(corr.matrix[0][1] + 1) < 1e-12, 'the two moving symbols still correlate')
  assert.equal(corr.matrix[0][2], null, 'flat symbol has no defined pairwise coefficient')
  assert.equal(corr.matrix[2][0], null)
  assert.equal(corr.matrix[2][2], 1)

  const gapState = stockState({ dates, closes: { A: closesA, B: closesB }, equities: dates.map(() => 200_00) })
  gapState.cashCents = 0
  const gapDay = gapState.dayEquity[5]
  delete gapDay.closePrices.B
  delete gapDay.positions.find(position => position.symbol === 'B').lastPrice
  const gapCorr = toStockBoard(gapState, makeAnalysis(['A', 'B'])).correlation
  assert.equal(gapCorr.available, true)
  assert.equal(gapCorr.observations, 21, 'a held-but-unpriced day is carried on the shared grid, not dropped from overlap')
  assert.ok(typeof gapCorr.matrix[0][1] === 'number' && Number.isFinite(gapCorr.matrix[0][1]))

  // Sell then rebuy: the flat day must reset B's price history, so the
  // cross-gap move is not a single-day return paired with A's one-day returns.
  const rebuyState = stockState({ dates, closes: { A: closesA, B: closesB }, equities: dates.map(() => 200_00) })
  rebuyState.cashCents = 0
  const flatDay = rebuyState.dayEquity[11]
  delete flatDay.closePrices.B
  flatDay.positions = flatDay.positions.filter(position => position.symbol !== 'B')
  const rebuyCorr = toStockBoard(rebuyState, makeAnalysis(['A', 'B'])).correlation
  assert.equal(rebuyCorr.available, false)
  assert.equal(rebuyCorr.reason, 'insufficient_history')
  assert.equal(rebuyCorr.observations, 19, 'the flat day and the first repurchase close do not contribute a return')
})

test('board service: a stale-tail benchmark success expires after 15 minutes instead of sticking for the day', async () => {
  const home = join(process.cwd(), 'build', 'paper-trading-test', `board-stale-bench-${process.pid}-${Date.now()}`)
  const data = makeData()
  let now = new Date(`${DATE1}T02:00:00.000Z`)
  const service = new PaperService({ repo: new AccountRepo({ home, accountId: 'default' }), data, calendar: new WeekdayTradingCalendar(), now: () => now })
  try {
    quote(data, '600519.SH', 10, now.toISOString(), '贵州茅台')
    await service.place({ symbol: '600519.SH', side: 'buy', type: 'market', qty: 100 })
    now = new Date(`${DATE2}T02:00:00.000Z`)
    quote(data, '600519.SH', 10, now.toISOString(), '贵州茅台')
    await service.account()
    quote(data, '600519.SH', 10.2, now.toISOString(), '贵州茅台')
    await service.tick()
    let calls = 0
    data.dailyBars = async () => { calls += 1; return { state: 'ok', bars: [bar(DATE1, 100)] } } // does not cover DATE2
    const first = await service.board()
    assert.ok(first.benchmark)
    assert.equal(calls, 1)
    await service.board()
    assert.equal(calls, 1, 'within the stale-tail TTL the cache is reused')
    now = new Date(now.getTime() + 16 * 60_000)
    await service.board()
    assert.equal(calls, 2, 'after 15 minutes the stale-tail benchmark is retried')
  } finally {
    await import('node:fs/promises').then(fs => fs.rm(home, { recursive: true, force: true }))
  }
})


test('benchmark dates use Shanghai trade dates even when bars serialize at the previous UTC day', () => {
  const bars = [
    { ...bar('2026-10-18', 1), time: '2026-10-18T16:00:00.000Z', close: 1.1 },
    { ...bar('2026-10-19', 1), time: '2026-10-19T16:00:00.000Z', close: 1.2 },
  ]
  const aligned = alignBenchmark([DATE1, DATE2], bars, '510300.SH', '沪深300ETF')
  assert.deepEqual(aligned?.points, [{ date: DATE1, index: 1 }, { date: DATE2, index: 1.2 / 1.1 }])
})

test('benchmark crops to the covered overlap for accounts older than the provider window', () => {
  const bars = [bar('2026-10-19', 10), bar('2026-10-20', 11)]
  const aligned = alignBenchmark(['2025-01-02', '2025-01-03', DATE1, DATE2], bars, '510300.SH', '沪深300ETF', 1, [1, 1.05, 1.1, 1.2])
  assert.deepEqual(aligned?.points.map(p => p.date), [DATE1, DATE2])
  assert.ok(Math.abs(aligned.points[0].index - 1.1) < 1e-12)
  assert.ok(Math.abs(aligned.points[1].index - 1.21) < 1e-12)
})
