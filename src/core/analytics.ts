/**
 * Pure portfolio analysis for the stock ledger.
 *
 * The ledger only stores daily closes, so returns are time-weighted at daily
 * granularity: an external deposit or withdrawal is removed from that day's
 * equity change (treated as an end-of-day flow). The live mark is appended as
 * today's observation, so the analysis includes intraday moves before the
 * close snapshot exists.
 * @module @dsh-ft/dsh-fft-paper-trading/core/analytics
 */

import type {
  AccountView,
  EquityObservation,
  PortfolioPerformanceView,
  StockAnalysisView,
  StockHoldingAnalysis,
} from '../contract.js'
import { daysBetween } from './calendar.js'
import type { AccountState, DayPoint } from './types.js'

/**
 * Compound a period return into a one-year rate over `days` calendar days.
 * Short histories give extreme values; callers show the elapsed days beside
 * the figure. Returns null until the period spans at least one full day.
 */
export function annualizedReturnPct(returnPct: number, days: number): number | null {
  if (!Number.isFinite(returnPct) || !Number.isFinite(days) || days < 1) return null
  const growth = 1 + returnPct
  if (growth <= 0) return -1
  return growth ** (365 / days) - 1
}

/**
 * Keep the latest value for every date, in ascending date order.
 *
 * A late dividend reconciliation can append a corrected `day.closed` for a
 * past date. The correction is the last event for that date, so it wins; the
 * earlier stale point must not create a duplicate date on the curve.
 */
export function latestPointsByDate<T extends { date: string }>(points: readonly T[]): T[] {
  const byDate = new Map<string, T>()
  for (const point of points) byDate.set(point.date, point)
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

/** Closed snapshots with the live mark replacing (or adding to) today's point. */
export function liveEquitySeries(
  points: readonly EquityObservation[],
  liveDate: string,
  liveEquityCents: number,
): EquityObservation[] {
  const byDate = new Map<string, number>()
  for (const point of points) byDate.set(point.date, point.equityCents)
  byDate.set(liveDate, liveEquityCents)
  return [...byDate.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([date, equityCents]) => ({ date, equityCents }))
}

export interface PerformanceInput {
  series: readonly EquityObservation[]
  /** Signed external flows (deposit positive, withdrawal negative) keyed by trade date. */
  flowsByDate: ReadonlyMap<string, number>
  initialCashCents: number
  asOf: string
}

/** One flow-adjusted point on the account's growth curve. */
export interface PerformancePoint {
  date: string
  equityCents: number
  dailyReturn: number | null
  /** Growth index, 1 at inception, flow-neutral. */
  index: number
  totalReturn: number
  /** Drawdown from the running peak of `index`, 0 at a high. */
  drawdown: number
}

export interface PerformanceSeriesResult {
  points: PerformancePoint[]
  summary: PortfolioPerformanceView
}

/**
 * Flow-neutral performance series and summary from a daily equity series.
 *
 * `factor` starts at 1 (before the first snapshot). Each day earns
 * `(equity − externalFlow) / previousEquity − 1`; the factor is the account's
 * growth index, and drawdown is measured on that index rather than on raw
 * equity so deposits cannot hide or create a drawdown.
 */
export function computePerformanceSeries(input: PerformanceInput): PerformanceSeriesResult {
  const series = input.series
  const first = series[0]
  const last = series[series.length - 1]
  const startDate = first?.date ?? input.asOf
  const asOf = last?.date ?? input.asOf
  const days = daysBetween(startDate, asOf)

  let previousEquity = input.initialCashCents
  let factor = 1
  let peak = 1
  let maxDrawdownPct = 0
  let todayReturnPct: number | null = null
  let todayPnlCents = 0
  const points: PerformancePoint[] = []

  for (const point of series) {
    const flow = input.flowsByDate.get(point.date) ?? 0
    const pnlCents = point.equityCents - previousEquity - flow
    const dailyReturn = previousEquity > 0 ? pnlCents / previousEquity : null
    todayReturnPct = dailyReturn
    todayPnlCents = pnlCents
    if (dailyReturn !== null) {
      factor *= 1 + dailyReturn
      peak = Math.max(peak, factor)
      if (peak > 0) maxDrawdownPct = Math.max(maxDrawdownPct, (peak - factor) / peak)
    }
    points.push({
      date: point.date,
      equityCents: point.equityCents,
      dailyReturn,
      index: factor,
      totalReturn: factor - 1,
      drawdown: peak > 0 ? Math.max(0, (peak - factor) / peak) : 0,
    })
    previousEquity = point.equityCents
  }

  const totalReturnPct = factor - 1
  const currentDrawdownPct = peak > 0 ? Math.max(0, (peak - factor) / peak) : 0
  return {
    points,
    summary: {
      startDate,
      asOf: input.asOf,
      days,
      observations: series.length,
      totalReturnPct,
      annualizedReturnPct: annualizedReturnPct(totalReturnPct, days),
      todayReturnPct,
      todayPnlCents,
      maxDrawdownPct,
      currentDrawdownPct,
    },
  }
}

/** Flow-neutral performance summary; see `computePerformanceSeries` for the curve. */
export function computePerformance(input: PerformanceInput): PortfolioPerformanceView {
  return computePerformanceSeries(input).summary
}

export function signedFlows(state: AccountState): Map<string, number> {
  const byDate = new Map<string, number>()
  for (const flow of state.cashFlows) {
    const signed = flow.type === 'deposit' ? flow.amountCents : -flow.amountCents
    byDate.set(flow.tradeDate, (byDate.get(flow.tradeDate) ?? 0) + signed)
  }
  return byDate
}

function netCashFlowCents(state: AccountState): number {
  return state.cashFlows.reduce(
    (sum, flow) => sum + (flow.type === 'deposit' ? flow.amountCents : -flow.amountCents),
    0,
  )
}

/** Closed-lot P&L using average cost, with buy fees in cost and sell fees netted. */
function realizedPnlOf(state: AccountState): number {
  const lots = new Map<string, { qty: number; cost: number }>()
  let realized = 0
  for (const fill of state.fills) {
    const lot = lots.get(fill.symbol) ?? { qty: 0, cost: 0 }
    if (fill.side === 'buy') {
      lot.qty += fill.qty
      lot.cost += fill.amountCents + fill.fees.totalCents
    } else if (lot.qty > 0) {
      const costSold = Math.round((lot.cost / lot.qty) * fill.qty)
      realized += fill.amountCents - fill.fees.totalCents - costSold
      lot.qty -= fill.qty
      lot.cost -= costSold
    }
    lots.set(fill.symbol, lot)
  }
  return realized
}

/** The fill that opened each symbol's current holding cycle, once it is flat again. */
function openCycles(state: AccountState): Map<string, { openedAt: string; tradeDate: string }> {
  const qty = new Map<string, number>()
  const opened = new Map<string, { openedAt: string; tradeDate: string }>()
  for (const fill of state.fills) {
    const before = qty.get(fill.symbol) ?? 0
    if (fill.side === 'buy') {
      if (before <= 0) opened.set(fill.symbol, { openedAt: fill.ts, tradeDate: fill.tradeDate })
      qty.set(fill.symbol, before + fill.qty)
    } else {
      const after = Math.max(0, before - fill.qty)
      qty.set(fill.symbol, after)
      if (after === 0) opened.delete(fill.symbol)
    }
  }
  return opened
}

function holdingAnalysis(
  state: AccountState,
  account: AccountView,
  investedCents: number,
  equityCents: number,
): StockHoldingAnalysis[] {
  const opened = openCycles(state)
  return account.positions.map(position => {
    const marketValueCents = position.marketValueCents ?? 0
    const pricePnlCents = position.unrealizedPnlCents ?? 0
    const pnlCents = position.inclusivePnlCents ?? pricePnlCents
    const costCents = marketValueCents - pricePnlCents
    const priceReturnPct = position.unrealizedPnlPct ?? (costCents > 0 ? pricePnlCents / costCents : 0)
    const returnPct = position.inclusivePnlPct ?? (costCents > 0 ? pnlCents / costCents : 0)
    const cycle = opened.get(position.symbol)
    const holdingDays = cycle === undefined ? 0 : daysBetween(cycle.tradeDate, state.tradeDate)
    return {
      symbol: position.symbol,
      ...(position.name === undefined ? {} : { name: position.name }),
      qty: position.qty,
      available: position.available,
      avgCost: position.avgCost,
      ...(position.lastPrice === undefined ? {} : { lastPrice: position.lastPrice }),
      priceDecimals: position.priceDecimals,
      costCents,
      marketValueCents,
      weightPct: equityCents > 0 ? marketValueCents / equityCents : 0,
      pricePnlCents,
      pnlCents,
      priceReturnPct,
      returnPct,
      contributionPct: investedCents > 0 ? pnlCents / investedCents : 0,
      ...(cycle === undefined ? {} : { openedAt: cycle.openedAt }),
      holdingDays,
      unit: position.unit,
      ...(position.moneyMarket === true ? { moneyMarket: true } : {}),
    }
  })
}

/**
 * Stock portfolio analysis from the replayed state plus its display view.
 * The view supplies dividend-inclusive P&L and the receivable asset; the raw
 * state supplies fills, income events, snapshots and external flows.
 */
export function toStockAnalysis(state: AccountState, account: AccountView): StockAnalysisView {
  const equityCents = Math.round(account.equity * 100)
  const cashCents = state.cashCents
  const investedCents = state.initialCashCents + netCashFlowCents(state)
  const pnlCents = equityCents - investedCents
  const receivableCents = Math.round(account.dividendReceivable * 100)
  const bookedIncomeCents = state.income.reduce((sum, record) => sum + record.amountCents, 0)
  const incomeCents = bookedIncomeCents + receivableCents
  const realizedPnlCents = realizedPnlOf(state)
  const feeCents = state.fills.reduce((sum, fill) => sum + fill.fees.totalCents, 0)
  const holdings = holdingAnalysis(state, account, investedCents, equityCents)
  const pricePnlCents = holdings.reduce((sum, item) => sum + item.pricePnlCents, 0)
  const inclusivePnlCents = holdings.reduce((sum, item) => sum + item.pnlCents, 0)
  const positionValueCents = holdings.reduce((sum, item) => sum + item.marketValueCents, 0)
  const dayPoints: DayPoint[] = state.dayEquity
  const performance = computePerformance({
    series: liveEquitySeries(dayPoints, state.tradeDate, equityCents),
    flowsByDate: signedFlows(state),
    initialCashCents: state.initialCashCents,
    asOf: state.tradeDate,
  })
  return {
    ...performance,
    currency: 'CNY',
    equityCents,
    cashCents,
    investedCents,
    netCashFlowCents: netCashFlowCents(state),
    pnlCents,
    pricePnlCents,
    inclusivePnlCents,
    realizedPnlCents,
    incomeCents,
    receivableCents,
    feeCents,
    positionValueCents,
    cashPct: equityCents > 0 ? cashCents / equityCents : 0,
    positionPct: equityCents > 0 ? positionValueCents / equityCents : 0,
    holdingCount: holdings.length,
    topHoldingWeightPct: holdings.reduce((max, item) => Math.max(max, item.weightPct), 0),
    holdings,
  }
}
