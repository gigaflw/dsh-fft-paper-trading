import test from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  annualizedReturnPct,
  computePerformance,
  latestPointsByDate,
} from '../lib/core/analytics.js'
import { toStockAnalysis } from '../lib/core/analytics.js'
import { toFuturesAnalysis } from '../lib/core/futures/analytics.js'
import { PaperService } from '../lib/service/paper-service.js'
import { FuturesService } from '../lib/service/futures-service.js'
import { AccountRepo } from '../lib/store/repo.js'
import { FuturesRepo } from '../lib/store/futures-repo.js'
import { WeekdayTradingCalendar } from '../lib/data/trading-calendar-port.js'
import {
  DATE1, DATE2, AM, SETTLEMENT, clockAt, draft, makeFakeData, makeHome,
} from './futures-fixtures.mjs'

function stockData() {
  const prices = new Map()
  return {
    prices,
    async quotes(symbols) {
      const rows = symbols.map(symbol => prices.get(symbol)).filter(Boolean)
      return rows.length > 0 ? { state: 'ok', quotes: rows } : { state: 'failed', quotes: [], notice: 'no quote' }
    },
    async dailyBars() { return { state: 'ok', bars: [] } },
    async minuteBars() { return { state: 'ok', bars: [] } },
    async search() { return [] },
    async marketList() { return { state: 'ok', quotes: [], page: 1 } },
    async distributions() { return { state: 'ok', signals: {} } },
    async fundAccruals() { return { state: 'ok', signals: {}, moneyMarket: [] } },
  }
}

function quote(data, price, ts) {
  data.prices.set('600519.SH', { symbol: '600519.SH', name: '贵州茅台', last: price, marketTs: ts, fetchedAt: ts })
}

test('analytics: time-weighted return removes external flows from return and drawdown', () => {
  const series = [
    { date: '2026-01-05', equityCents: 100_000_00 },
    { date: '2026-01-06', equityCents: 151_000_00 },
    { date: '2026-01-07', equityCents: 131_000_00 },
    { date: '2026-01-08', equityCents: 129_000_00 },
  ]
  const flows = new Map([
    ['2026-01-06', 50_000_00],
    ['2026-01-07', -20_000_00],
  ])
  const result = computePerformance({
    series,
    flowsByDate: flows,
    initialCashCents: 100_000_00,
    asOf: '2026-01-08',
  })
  // Day 1: +1% on the original capital; day 2: flat after withdrawing 20k;
  // day 3: 129/131 - 1. The deposit itself never counts as return.
  const factor = 1.01 * 1 * (129_000_00 / 131_000_00)
  assert.ok(Math.abs(result.totalReturnPct - (factor - 1)) < 1e-12)
  assert.equal(result.days, 3)
  assert.equal(result.observations, 4)
  assert.ok(Math.abs(result.maxDrawdownPct - ((1.01 - factor) / 1.01)) < 1e-12)
  assert.ok(Math.abs(result.currentDrawdownPct - result.maxDrawdownPct) < 1e-12)
  assert.equal(result.todayPnlCents, 129_000_00 - 131_000_00)
  assert.ok(Math.abs(result.todayReturnPct - (129_000_00 / 131_000_00 - 1)) < 1e-12)
  assert.ok(Math.abs(result.annualizedReturnPct - ((1 + result.totalReturnPct) ** (365 / 3) - 1)) < 1e-12)
})

test('analytics: annualization waits for one full day and handles total loss', () => {
  assert.equal(annualizedReturnPct(0.01, 0), null)
  assert.ok(Math.abs(annualizedReturnPct(0.01, 1) - (1.01 ** 365 - 1)) < 1e-9)
  assert.equal(annualizedReturnPct(-1, 10), -1)
  assert.equal(annualizedReturnPct(0.05, 0.5), null)
})

test('analytics: duplicate dates keep the latest corrected snapshot', () => {
  const points = latestPointsByDate([
    { date: '2026-01-05', equityCents: 100 },
    { date: '2026-01-06', equityCents: 110 },
    { date: '2026-01-06', equityCents: 120 },
    { date: '2026-01-07', equityCents: 130 },
  ])
  assert.deepEqual(points.map(point => [point.date, point.equityCents]), [
    ['2026-01-05', 100], ['2026-01-06', 120], ['2026-01-07', 130],
  ])
})

test('analytics: stock service reports cumulative, annualized and per-holding returns', async () => {
  const home = join(process.cwd(), 'build', 'paper-trading-test', `analytics-stock-${process.pid}-${Date.now()}`)
  const data = stockData()
  let now = new Date('2026-10-19T02:00:00.000Z')
  const service = new PaperService({
    repo: new AccountRepo({ home, accountId: 'default' }),
    data,
    calendar: new WeekdayTradingCalendar(),
    now: () => now,
  })
  try {
    quote(data, 10, now.toISOString())
    const buy = await service.place({ symbol: '600519.SH', side: 'buy', type: 'market', qty: 100 })
    assert.equal(buy.status, 'filled')
    const sameDay = await service.analysis()
    assert.equal(sameDay.days, 0)
    assert.equal(sameDay.annualizedReturnPct, null)
    assert.equal(sameDay.holdings.length, 1)
    assert.equal(sameDay.holdings[0].holdingDays, 0)
    assert.ok(sameDay.holdings[0].returnPct < 0, 'buy fees make the opening-day return slightly negative')
    assert.equal(sameDay.pricePnlCents + sameDay.realizedPnlCents + sameDay.incomeCents, sameDay.pnlCents)

    now = new Date('2026-10-20T02:00:00.000Z')
    // Roll into day 2 at yesterday's price first: the close snapshot uses it.
    quote(data, 10, now.toISOString())
    await service.account()
    quote(data, 10.2, now.toISOString())
    await service.tick()
    const account = await service.account()
    const analysis = await service.analysis()
    assert.equal(analysis.startDate, '2026-10-19')
    assert.equal(analysis.asOf, '2026-10-20')
    assert.equal(analysis.days, 1)
    assert.ok(analysis.annualizedReturnPct !== null)
    assert.ok(analysis.totalReturnPct > 0)
    assert.equal(analysis.todayPnlCents, 2000, '100 shares × 0.20 yuan')
    assert.equal(analysis.pricePnlCents + analysis.realizedPnlCents + analysis.incomeCents, analysis.pnlCents)
    assert.equal(analysis.pnlCents, Math.round(account.pnl * 100))
    assert.equal(analysis.realizedPnlCents, 0)
    assert.equal(analysis.positionPct + analysis.cashPct, 1)
    const holding = analysis.holdings[0]
    assert.equal(holding.symbol, '600519.SH')
    assert.equal(holding.holdingDays, 1)
    assert.ok(holding.pnlCents > 0)
    assert.ok(holding.returnPct > 0)
    assert.equal(holding.priceReturnPct, holding.returnPct)
    assert.ok(holding.weightPct > 0 && holding.weightPct < 1)
    assert.ok(holding.contributionPct > 0)
    assert.equal(holding.costCents, holding.marketValueCents - holding.pricePnlCents)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('analytics: stock view counts dividends in the holding return and keeps price return separate', () => {
  const state = {
    accountId: 'default',
    initialCashCents: 10_000_00,
    cashCents: 100_00,
    positions: {
      '510300.SH': { symbol: '510300.SH', name: 'ETF', qty: 1000, available: 1000, costCents: 9000_00, lastPrice: 9.5 },
    },
    orders: {},
    fills: [
      { id: 'f1', orderId: 'o1', symbol: '510300.SH', side: 'buy', price: 9, qty: 1000, amountCents: 9000_00, fees: { commissionCents: 0, stampCents: 0, transferCents: 0, totalCents: 0 }, ts: '2026-01-05T02:00:00.000Z', tradeDate: '2026-01-05' },
    ],
    cashFlows: [],
    income: [{ kind: 'dividend', ts: '2026-01-06T07:00:00.000Z', date: '2026-01-06', amountCents: 400_00, symbol: '510300.SH', source: 'etf-adj-factor' }],
    tradeDate: '2026-01-07',
    blocked: false,
    lastSeq: 1,
    createdAt: '2026-01-05T02:00:00.000Z',
    dayEquity: [
      { date: '2026-01-05', equityCents: 10_000_00, cashCents: 1000_00 },
      { date: '2026-01-06', equityCents: 10_400_00, cashCents: 1400_00 },
    ],
    gaps: {},
    settings: {},
  }
  const account = {
    accountId: 'default', currency: 'CNY', initialCash: 10_000, cash: 1400, marketValue: 9500, dividendReceivable: 0,
    equity: 10_900, pnl: 900, pnlPct: 0.09, todayPnl: 500, netCashFlow: 0, tradeDate: '2026-01-07', blocked: false,
    positions: [{
      symbol: '510300.SH', name: 'ETF', qty: 1000, available: 1000, avgCost: 9, lastPrice: 9.5,
      marketValueCents: 9500_00, unrealizedPnlCents: 500_00, unrealizedPnlPct: 500_00 / 9000_00,
      bookedDividendCents: 400_00, receivableDividendCents: 0, inclusivePnlCents: 900_00,
      inclusivePnlPct: 900_00 / 9000_00, unit: '份', priceDecimals: 3,
    }],
    settings: {},
  }
  const analysis = toStockAnalysis(state, account)
  assert.equal(analysis.holdingCount, 1)
  const holding = analysis.holdings[0]
  assert.equal(holding.pricePnlCents, 500_00)
  assert.equal(holding.pnlCents, 900_00)
  assert.ok(Math.abs(holding.priceReturnPct - 500_00 / 9000_00) < 1e-12)
  assert.ok(Math.abs(holding.returnPct - 900_00 / 9000_00) < 1e-12)
  assert.equal(holding.holdingDays, 2)
  assert.equal(analysis.incomeCents, 400_00)
  assert.equal(analysis.pricePnlCents + analysis.realizedPnlCents + analysis.incomeCents, analysis.pnlCents)
  assert.equal(analysis.currentDrawdownPct, 0)
})

test('analytics: futures service reports margin return, price move and P&L identity', async () => {
  const home = makeHome('analytics-futures')
  const data = makeFakeData()
  let now = clockAt(DATE1, AM)
  const service = new FuturesService({
    repo: new FuturesRepo({ home }),
    data,
    calendar: new WeekdayTradingCalendar(),
    now: () => now,
  })
  try {
    const opened = await service.place(draft(), 'analysis-open')
    assert.equal(opened.status, 'filled')
    now = clockAt(DATE1, SETTLEMENT + 5)
    await service.account()
    now = clockAt(DATE2, AM)
    data.setQuote(3210, now.toISOString())
    await service.tick()
    const account = await service.account()
    const analysis = await service.analysis()
    assert.equal(analysis.startDate, DATE1)
    assert.equal(analysis.asOf, DATE2)
    assert.equal(analysis.days, 1)
    assert.ok(analysis.annualizedReturnPct !== null)
    assert.equal(analysis.holdingCount, 1)
    assert.equal(analysis.realizedPnlCents + analysis.unrealizedPnlCents - analysis.feesCents, analysis.pnlCents)
    assert.equal(analysis.pnlCents, Math.round(account.pnl * 100))
    assert.equal(analysis.todayPnlCents, 10000, '10 yuan move × 10 multiplier × 1 lot = 100 yuan')
    assert.equal(analysis.unrealizedPnlCents, 10000)
    assert.equal(analysis.realizedPnlCents, 0)
    assert.equal(analysis.grossNotionalCents, 3210 * 10 * 1 * 100)
    assert.equal(analysis.cashCents + analysis.marginCents + analysis.unrealizedPnlCents, analysis.equityCents)
    const holding = analysis.holdings[0]
    assert.equal(holding.side, 'long')
    assert.equal(holding.holdingDays, 1)
    assert.ok(holding.marginReturnPct > 0)
    assert.ok(Math.abs(holding.priceReturnPct - 10 / 3200) < 1e-12)
    assert.ok(Math.abs(holding.marginReturnPct - 10000 / holding.marginCents) < 1e-12)
    assert.equal(holding.unrealizedPnlCents, 10000)
    assert.ok(holding.weightPct > 0 && holding.weightPct < 1)
    assert.ok(holding.contributionPct > 0)
    assert.ok(Math.abs(analysis.netExposurePct - holding.notionalCents / analysis.equityCents) < 1e-12)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('analytics: futures short price move is signed by direction', () => {
  const state = {
    accountId: 'futures', initialCashCents: 1_000_000_00, cashCents: 997_000_00,
    positions: {
      'RB2705.SHFE-short': {
        symbol: 'RB2705.SHFE', name: '螺纹钢', product: 'rb', side: 'short', qty: 1, todayQty: 0,
        avgPrice: 3000, lastPrice: 2900, multiplier: 10, marginCents: 3000_00, marginRate: 0.1,
        openedAt: '2026-01-05T02:00:00.000Z',
      },
    },
    orders: {}, fills: [], cashFlows: [], tradeDate: '2026-01-06', blocked: false, lastSeq: 1,
    createdAt: '2026-01-05T02:00:00.000Z',
    dayEquity: [{ date: '2026-01-05', equityCents: 1_000_000_00, cashCents: 997_000_00, marginCents: 3000_00 }],
  }
  const analysis = toFuturesAnalysis(state)
  const holding = analysis.holdings[0]
  assert.ok(Math.abs(holding.priceReturnPct - 100 / 3000) < 1e-12, 'short gains when price falls')
  assert.equal(holding.unrealizedPnlCents, 1000_00)
  assert.equal(holding.notionalCents, 2900 * 10 * 100)
  assert.equal(holding.marginReturnPct, 1000_00 / 3000_00)
  assert.ok(analysis.netExposurePct < 0, 'net short exposure is negative')
  assert.ok(analysis.grossExposurePct > 0)
  assert.ok(analysis.annualizedReturnPct !== null)
  assert.equal(analysis.pnlCents, 1000_00, 'short gains 1,000 yuan with no fees')
})
