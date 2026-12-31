/**
 * Pure builders for the stock visualization board.
 *
 * The board is a view over the same ledger used by `toStockAnalysis`; nothing
 * here invents demo values. Benchmark data is the only external input and is
 * optional, so a missing market-data source simply removes that one line.
 * @module @dsh-ft/dsh-fft-paper-trading/core/visualization
 */

import type { Bar } from '../contract/common.js'
import type { StockAnalysisView } from '../contract/analytics.js'
import type {
  AttributionView,
  BenchmarkView,
  CorrelationView,
  StockBoardView,
  SymbolAttribution,
  TradeActionView,
  TradeDayView,
  WeightPoint,
} from '../contract/visualization.js'
import type { AccountState } from './types.js'
import { tradeDateOf } from './calendar.js'
import { profileOf } from './instrument.js'
import {
  computePerformanceSeries,
  latestPointsByDate,
  liveEquitySeries,
  signedFlows,
} from './analytics.js'

/** Ledger closes are not a liquid market series for every strategy; require 20 overlapping returns. */
export const CORRELATION_MIN_OBSERVATIONS = 20

function collectNames(state: AccountState, analysis: StockAnalysisView): Record<string, string> {
  const names: Record<string, string> = {}
  for (const holding of analysis.holdings) if (holding.name) names[holding.symbol] = holding.name
  for (const [symbol, position] of Object.entries(state.positions)) if (position.name) names[symbol] = position.name
  for (const fill of state.fills) {
    const name = fill.name ?? state.orders[fill.orderId]?.name
    if (name && !names[fill.symbol]) names[fill.symbol] = name
  }
  return names
}

/**
 * Attribute total P&L back to symbols using cash-flow accounting.
 *
 * A symbol's contribution = open market value + net sell proceeds − buy outlay
 * (fees included) + booked income. Unlike a current-holdings-only sum this
 * keeps closed high-turnover cycles in the attribution. The small residual
 * (`otherCents`) absorbs receivables and unallocated cash interest.
 */
export function buildAttribution(state: AccountState, analysis: StockAnalysisView): AttributionView {
  const open = new Map(analysis.holdings.map(h => [h.symbol, h]))
  const books = new Map<string, { symbol: string; name?: string; buyCents: number; sellCents: number; incomeCents: number }>()
  const ensure = (symbol: string, name?: string) => {
    let book = books.get(symbol)
    if (!book) {
      book = { symbol, buyCents: 0, sellCents: 0, incomeCents: 0 }
      if (name) book.name = name
      books.set(symbol, book)
    } else if (name && !book.name) {
      book.name = name
    }
    return book
  }
  for (const fill of state.fills) {
    const book = ensure(fill.symbol, fill.name ?? state.orders[fill.orderId]?.name)
    if (fill.side === 'buy') book.buyCents += fill.amountCents + fill.fees.totalCents
    else book.sellCents += fill.amountCents - fill.fees.totalCents
  }
  for (const record of state.income) {
    if (!record.symbol) continue
    ensure(record.symbol).incomeCents += record.amountCents
  }
  const items: SymbolAttribution[] = []
  for (const book of books.values()) {
    const holding = open.get(book.symbol)
    const marketValueCents = holding?.marketValueCents ?? 0
    const pnlCents = marketValueCents + book.sellCents - book.buyCents + book.incomeCents
    if (Math.abs(pnlCents) < 0.5) continue
    items.push({
      symbol: book.symbol,
      ...(book.name ?? holding?.name ? { name: book.name ?? holding?.name } : {}),
      pnlCents,
      marketValueCents,
      closed: holding === undefined,
    })
  }
  items.sort((a, b) => Math.abs(b.pnlCents) - Math.abs(a.pnlCents) || a.symbol.localeCompare(b.symbol))
  const attributed = items.reduce((sum, item) => sum + item.pnlCents, 0)
  return { items, otherCents: analysis.pnlCents - attributed }
}

/** Portfolio weights from each close snapshot plus the live mark; starts at the first fill. */
export function buildWeightHistory(state: AccountState, analysis: StockAnalysisView): WeightPoint[] {
  const firstFill = state.fills[0]
  if (firstFill === undefined) return []
  const startDate = firstFill.tradeDate
  const points: WeightPoint[] = []
  for (const snapshot of latestPointsByDate(state.dayEquity)) {
    if (snapshot.date < startDate || snapshot.date >= state.tradeDate) continue
    if (!(snapshot.equityCents > 0)) continue
    const weights: Record<string, number> = {}
    for (const position of snapshot.positions ?? []) {
      // The close snapshot is written before the position's lastPrice is
      // updated, so closePrices holds today's close while lastPrice may still
      // be yesterday's mark. Prefer the explicit close price first.
      const price = snapshot.closePrices?.[position.symbol] ?? position.lastPrice
      if (price === undefined || !(price > 0) || !(position.qty > 0)) continue
      const marketValueCents = Math.round(position.qty * price * 100)
      const weight = marketValueCents / snapshot.equityCents
      if (weight > 0) weights[position.symbol] = weight
    }
    weights.CASH = Math.max(0, snapshot.cashCents) / snapshot.equityCents
    const residual = 1 - Object.values(weights).reduce((sum, value) => sum + value, 0)
    if (residual > 1e-6) weights.RECEIVABLE = residual
    points.push({ date: snapshot.date, weights })
  }
  const liveWeights: Record<string, number> = {}
  for (const holding of analysis.holdings) if (holding.weightPct > 0) liveWeights[holding.symbol] = holding.weightPct
  liveWeights.CASH = Math.max(0, analysis.cashPct)
  const receivableWeight = analysis.equityCents > 0 ? Math.max(0, analysis.receivableCents) / analysis.equityCents : 0
  if (receivableWeight > 1e-6) liveWeights.RECEIVABLE = receivableWeight
  points.push({ date: state.tradeDate, weights: liveWeights })
  return points
}

/** Fill batches grouped by trade date, keeping each action's journal note when present. */
export function buildTradeDays(state: AccountState, analysis: StockAnalysisView): TradeDayView[] {
  const names = collectNames(state, analysis)
  const byDate = new Map<string, TradeDayView>()
  for (const fill of state.fills) {
    let day = byDate.get(fill.tradeDate)
    if (!day) {
      day = { date: fill.tradeDate, buyCents: 0, sellCents: 0, count: 0, actions: [] }
      byDate.set(fill.tradeDate, day)
    }
    const order = state.orders[fill.orderId]
    const action: TradeActionView = {
      symbol: fill.symbol,
      ...(names[fill.symbol] ? { name: names[fill.symbol] } : {}),
      side: fill.side,
      qty: fill.qty,
      unit: profileOf(fill.symbol).unit,
      price: fill.price,
      amountCents: fill.amountCents,
      feesCents: fill.fees.totalCents,
      ...(order?.note?.trim() ? { note: order.note.trim() } : {}),
    }
    day.actions.push(action)
    day.count += 1
    if (fill.side === 'buy') day.buyCents += fill.amountCents
    else day.sellCents += fill.amountCents
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

function closePriceMap(snapshot: AccountState['dayEquity'][number]): Map<string, number> {
  const prices = new Map<string, number>()
  for (const [symbol, price] of Object.entries(snapshot.closePrices ?? {})) {
    if (Number.isFinite(price) && price > 0) prices.set(symbol, price)
  }
  for (const position of snapshot.positions ?? []) {
    if (!prices.has(position.symbol) && position.lastPrice !== undefined && Number.isFinite(position.lastPrice) && position.lastPrice > 0) {
      prices.set(position.symbol, position.lastPrice)
    }
  }
  return prices
}

function pearson(xs: number[], ys: number[]): number | null {
  const n = xs.length
  if (n < 2) return null
  let meanX = 0, meanY = 0
  for (let i = 0; i < n; i += 1) { meanX += xs[i]; meanY += ys[i] }
  meanX /= n; meanY /= n
  let cov = 0, varX = 0, varY = 0
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX, dy = ys[i] - meanY
    cov += dx * dy; varX += dx * dx; varY += dy * dy
  }
  if (!(varX > 0) || !(varY > 0)) return null
  return Math.max(-1, Math.min(1, cov / Math.sqrt(varX * varY)))
}

/**
 * Correlation of current holdings from ledger close prices. It stays
 * unavailable until every pair has at least `CORRELATION_MIN_OBSERVATIONS`
 * overlapping returns, so a new account is not shown a misleading matrix.
 */
export function buildCorrelation(state: AccountState, analysis: StockAnalysisView, names: Record<string, string>): CorrelationView {
  const symbols = analysis.holdings.slice().sort((a, b) => b.weightPct - a.weightPct).map(h => h.symbol)
  const requiredObservations = CORRELATION_MIN_OBSERVATIONS
  const holdingNames: Record<string, string> = {}
  for (const symbol of symbols) holdingNames[symbol] = names[symbol] ?? symbol
  const unavailable = (reason: CorrelationView['reason'], observations = 0): CorrelationView => ({
    available: false, symbols, names: holdingNames,
    matrix: symbols.map((_, i) => symbols.map((__, j) => (i === j ? 1 : null))),
    observations, requiredObservations, reason,
  })
  if (symbols.length < 2) return unavailable('too_few_symbols')
  const pricesBySymbol = new Map<string, Map<string, number>>(symbols.map(symbol => [symbol, new Map()]))
  const heldDates = new Map<string, Set<string>>(symbols.map(symbol => [symbol, new Set()]))
  const snapshotDates: string[] = []
  for (const snapshot of latestPointsByDate(state.dayEquity)) {
    snapshotDates.push(snapshot.date)
    const prices = closePriceMap(snapshot)
    const positions = Array.isArray(snapshot.positions) ? snapshot.positions : null
    for (const symbol of symbols) {
      // A snapshot only owns this symbol while the position is actually held.
      // A sold-and-rebought symbol therefore has a real gap: do not carry its
      // old close across the flat period or book the whole rebound as one
      // daily return on the repurchase day. Legacy snapshots without a
      // positions list fall back to the presence of a recorded close.
      const held = positions === null ? prices.has(symbol) : positions.some(position => position.symbol === symbol)
      if (!held) continue
      heldDates.get(symbol)!.add(snapshot.date)
      const price = prices.get(symbol)
      if (price !== undefined) pricesBySymbol.get(symbol)!.set(snapshot.date, price)
    }
  }
  // Include the live mark when it is newer than the last close snapshot.
  for (const holding of analysis.holdings) {
    heldDates.get(holding.symbol)!.add(state.tradeDate)
    if (holding.lastPrice !== undefined && Number.isFinite(holding.lastPrice) && holding.lastPrice > 0) {
      const map = pricesBySymbol.get(holding.symbol)!
      if (!map.has(state.tradeDate)) map.set(state.tradeDate, holding.lastPrice)
    }
  }
  // Compute returns on one shared trading-day grid. A missing quote within a
  // symbol's observed life is carried at its previous price (zero return for
  // that interval), so a suspension or sparse snapshot cannot turn a multi-day
  // move into a one-day return paired against another symbol's one-day move.
  const grid = new Set(snapshotDates)
  for (const map of pricesBySymbol.values()) for (const date of map.keys()) grid.add(date)
  const gridDates = [...grid].sort()
  const returnsBySymbol = new Map<string, Map<string, number>>()
  for (const symbol of symbols) {
    const prices = pricesBySymbol.get(symbol)!
    const returns = new Map<string, number>()
    let lastPrice: number | undefined
    let lastDate = ''
    for (const date of gridDates) {
      if (!heldDates.get(symbol)!.has(date)) {
        // Flat/not held: reset the price history. No return is produced across
        // the empty period; the first close after repurchase only starts a new
        // holding cycle.
        lastPrice = undefined
        lastDate = ''
        continue
      }
      const price = prices.get(date)
      if (price !== undefined) {
        if (lastPrice !== undefined && date > lastDate) returns.set(date, price / lastPrice - 1)
        lastPrice = price
        lastDate = date
      } else if (lastPrice !== undefined && date > lastDate) {
        // Held but temporarily unpriced (suspension/sparse quote): carry the
        // previous price and keep the grid interval to one day.
        returns.set(date, 0)
        lastDate = date
      }
    }
    returnsBySymbol.set(symbol, returns)
  }
  let minPairObservations = Number.POSITIVE_INFINITY
  for (let i = 0; i < symbols.length; i += 1) {
    for (let j = i + 1; j < symbols.length; j += 1) {
      const left = returnsBySymbol.get(symbols[i])!
      const right = returnsBySymbol.get(symbols[j])!
      let overlap = 0
      for (const date of left.keys()) if (right.has(date)) overlap += 1
      minPairObservations = Math.min(minPairObservations, overlap)
    }
  }
  if (!Number.isFinite(minPairObservations) || minPairObservations === 0) return unavailable('no_prices')
  if (minPairObservations < requiredObservations) return unavailable('insufficient_history', minPairObservations)
  const matrix: Array<Array<number | null>> = symbols.map(() => symbols.map(() => null))
  for (let i = 0; i < symbols.length; i += 1) {
    matrix[i][i] = 1
    for (let j = i + 1; j < symbols.length; j += 1) {
      const left = returnsBySymbol.get(symbols[i])!
      const right = returnsBySymbol.get(symbols[j])!
      const dates = [...left.keys()].filter(date => right.has(date)).sort()
      const value = pearson(dates.map(d => left.get(d)!), dates.map(d => right.get(d)!))
      // A flat/zero-variance holding has no defined pairwise coefficient. Keep
      // that entry null (the UI renders a dash) instead of hiding every other
      // valid pair behind a global "no prices" state.
      matrix[i][j] = value
      matrix[j][i] = value
    }
  }
  return { available: true, symbols, names: holdingNames, matrix, observations: minPairObservations, requiredObservations }
}

/** Align a benchmark close series to the account's observation dates, rebased to 1 on the first one. */
export function alignBenchmark(
  accountDates: readonly string[],
  bars: readonly Bar[],
  symbol: string,
  name: string,
  firstNavIndex = 1,
  accountIndices?: readonly number[],
): BenchmarkView | null {
  if (accountDates.length === 0 || bars.length === 0) return null
  const closes = new Map<string, number>()
  for (const bar of bars) {
    const date = tradeDateOf(bar.time)
    if (bar.close > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date)) closes.set(date, bar.close)
  }
  const sortedDates = [...closes.keys()].sort()
  if (sortedDates.length === 0) return null
  const closeOnOrBefore = (date: string): number | undefined => {
    let chosen: number | undefined
    for (const candidate of sortedDates) {
      if (candidate > date) break
      chosen = closes.get(candidate)
    }
    return chosen
  }
  // Use the close strictly before the first account observation when the bar
  // history reaches back that far: the benchmark's first point then includes
  // the same first-day move as the portfolio factor. If the series starts on
  // the account's first date, normalize that first close to the portfolio's
  // first index so the comparison starts from a common base instead of
  // booking the portfolio's first-day move as permanent alpha.
  const first = accountDates[0]
  const hasEarlier = sortedDates.some(date => date < first)
  let effectiveDates = accountDates
  let base = hasEarlier ? closeOnOrBefore(sortedDates.filter(date => date < first).at(-1)!) : closes.get(first)
  let scale = hasEarlier ? 1 : firstNavIndex
  if (base === undefined || !(base > 0)) {
    // A long-lived account can start before the provider's ETF window. Keep the
    // overlap: start the benchmark at the first covered account observation and
    // pin its index to the portfolio's index on that day.
    const startIndex = accountDates.findIndex(date => closeOnOrBefore(date) !== undefined)
    if (startIndex < 0) return null
    effectiveDates = accountDates.slice(startIndex)
    const firstCovered = effectiveDates[0]
    base = closeOnOrBefore(firstCovered)
    scale = accountIndices?.[startIndex] ?? firstNavIndex
  }
  if (base === undefined || !(base > 0)) return null
  const points: Array<{ date: string; index: number }> = []
  for (const date of effectiveDates) {
    const close = closeOnOrBefore(date)
    if (close === undefined) return null
    points.push({ date, index: close / base * scale })
  }
  return { symbol, name, points }
}

export interface StockBoardOptions {
  benchmark?: BenchmarkView | null
  benchmarkNotice?: string
}

/**
 * Assemble the whole stock board payload. `analysis` is passed in so callers
 * that already computed it (or customized the live view) do not recompute.
 */
export function toStockBoard(
  state: AccountState,
  analysis: StockAnalysisView,
  options: StockBoardOptions = {},
): StockBoardView {
  const series = computePerformanceSeries({
    series: liveEquitySeries(state.dayEquity, state.tradeDate, analysis.equityCents),
    flowsByDate: signedFlows(state),
    initialCashCents: state.initialCashCents,
    asOf: state.tradeDate,
  }).points
  const symbolNames = collectNames(state, analysis)
  return {
    ...analysis,
    series,
    benchmark: options.benchmark ?? null,
    ...(options.benchmarkNotice ? { benchmarkNotice: options.benchmarkNotice } : {}),
    attribution: buildAttribution(state, analysis),
    weightHistory: buildWeightHistory(state, analysis),
    symbolNames,
    tradeDays: buildTradeDays(state, analysis),
    correlation: buildCorrelation(state, analysis, symbolNames),
  }
}
