/**
 * Pure builders for the futures visualization board.
 * All money fields are cents; ratios/returns are decimals. Only the optional
 * M1/M2 market section comes from outside the ledger (daily bars); when it is
 * missing the board still returns and the market cards show a notice.
 */
import type {
  FuturesAttributionItem,
  FuturesBoardPoint,
  FuturesBoardView,
  FuturesMarketChartsView,
  FuturesTradeDayView,
} from '../../futures-contract.js'
import { latestPointsByDate } from '../analytics.js'
import { computePerformanceSeries, liveEquitySeries } from '../analytics.js'
import { toFuturesAnalysis } from './analytics.js'
import type { FuturesAccountState, FuturesPositionSnapshot } from './types.js'

function signedFlows(state: FuturesAccountState): Map<string, number> {
  const byDate = new Map<string, number>()
  for (const flow of state.cashFlows) {
    const signed = flow.type === 'deposit' ? flow.amountCents : -flow.amountCents
    byDate.set(flow.tradeDate, (byDate.get(flow.tradeDate) ?? 0) + signed)
  }
  return byDate
}

function notionalCents(position: FuturesPositionSnapshot, closePrices: Record<string, number> | undefined): number {
  const price = position.lastPrice ?? closePrices?.[position.symbol] ?? position.avgPrice
  if (!Number.isFinite(price) || !(price > 0) || !(position.multiplier > 0) || !(position.qty > 0)) return 0
  return Math.round(price * position.multiplier * position.qty * 100)
}

export function buildFuturesAttributionItems(state: FuturesAccountState, analysis: ReturnType<typeof toFuturesAnalysis>): { items: FuturesAttributionItem[]; otherCents: number } {
  const keyOf = (symbol: string, side: 'long' | 'short') => `${symbol}|${side}`
  const map = new Map<string, FuturesAttributionItem>()
  const ensure = (symbol: string, side: 'long' | 'short', name?: string, product?: string) => {
    const key = keyOf(symbol, side)
    let item = map.get(key)
    if (!item) {
      item = { key, symbol, side, product: product ?? symbol.split('.')[0].replace(/\d+$/, '').toLowerCase(), pnlCents: 0, realizedPnlCents: 0, unrealizedPnlCents: 0, feesCents: 0, closed: false, marginCents: 0, notionalCents: 0 }
      map.set(key, item)
    }
    if (name && !item.name) item.name = name
    return item
  }
  for (const fill of state.fills) {
    const item = ensure(fill.symbol, fill.side, fill.name ?? state.orders[fill.orderId]?.name, fill.product)
    item.feesCents += fill.feesCents
    if (fill.offset === 'close') item.realizedPnlCents += fill.realizedPnlCents
  }
  for (const holding of analysis.holdings) {
    const item = ensure(holding.symbol, holding.side, holding.name, holding.product)
    item.unrealizedPnlCents = holding.unrealizedPnlCents
    item.marginCents = holding.marginCents
    item.notionalCents = holding.notionalCents
  }
  const items: FuturesAttributionItem[] = []
  for (const item of map.values()) {
    item.closed = !analysis.holdings.some(h => h.symbol === item.symbol && h.side === item.side)
    item.pnlCents = item.realizedPnlCents + item.unrealizedPnlCents - item.feesCents
    if (Math.abs(item.pnlCents) < 0.5) continue
    items.push(item)
  }
  items.sort((a, b) => Math.abs(b.pnlCents) - Math.abs(a.pnlCents) || a.key.localeCompare(b.key))
  const attributed = items.reduce((sum, item) => sum + item.pnlCents, 0)
  return { items, otherCents: analysis.pnlCents - attributed }
}

export function buildFuturesTradeDays(state: FuturesAccountState): FuturesTradeDayView[] {
  const byDate = new Map<string, FuturesTradeDayView>()
  for (const fill of state.fills) {
    let day = byDate.get(fill.tradeDate)
    if (!day) { day = { date: fill.tradeDate, buyCents: 0, sellCents: 0, count: 0, realizedPnlCents: 0, feesCents: 0, actions: [] }; byDate.set(fill.tradeDate, day) }
    const side: 'buy' | 'sell' = (fill.offset === 'open') === (fill.side === 'long') ? 'buy' : 'sell'
    const amountCents = fill.amountCents ?? Math.round(fill.price * fill.multiplier * fill.qty * 100)
    const note = state.orders[fill.orderId]?.note?.trim()
    day.actions.push({
      symbol: fill.symbol,
      ...(fill.name ?? state.orders[fill.orderId]?.name ? { name: fill.name ?? state.orders[fill.orderId]?.name } : {}),
      product: fill.product,
      side,
      positionSide: fill.side,
      offset: fill.offset,
      qty: fill.qty,
      unit: '手',
      price: fill.price,
      multiplier: fill.multiplier,
      amountCents,
      realizedPnlCents: fill.offset === 'close' ? fill.realizedPnlCents : 0,
      feesCents: fill.feesCents,
      ...(note ? { note } : {}),
    })
    day.count += 1
    day.realizedPnlCents += fill.offset === 'close' ? fill.realizedPnlCents : 0
    day.feesCents += fill.feesCents
    if (side === 'buy') day.buyCents += amountCents
    else day.sellCents += amountCents
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date))
}

/** Build the full board payload from a replayed state plus optional market charts. */
export function toFuturesBoard(state: FuturesAccountState, analysisInput?: ReturnType<typeof toFuturesAnalysis>, options: { market?: FuturesMarketChartsView } = {}): FuturesBoardView {
  const analysis = analysisInput ?? toFuturesAnalysis(state)
  const flows = signedFlows(state)
  const perf = computePerformanceSeries({
    series: liveEquitySeries(state.dayEquity, state.tradeDate, analysis.equityCents),
    flowsByDate: flows,
    initialCashCents: state.initialCashCents,
    asOf: state.tradeDate,
  })
  const snapshots = new Map(latestPointsByDate(state.dayEquity).map(p => [p.date, p]))
  const realizedByDate = new Map<string, number>(); const feesByDate = new Map<string, number>()
  for (const fill of state.fills) {
    if (fill.offset === 'close') realizedByDate.set(fill.tradeDate, (realizedByDate.get(fill.tradeDate) ?? 0) + fill.realizedPnlCents)
    feesByDate.set(fill.tradeDate, (feesByDate.get(fill.tradeDate) ?? 0) + fill.feesCents)
  }
  const series: FuturesBoardPoint[] = []
  let cumulativeRealized = 0, cumulativeFees = 0, previousEquity = state.initialCashCents
  const fillDates = [...new Set(state.fills.map(f => f.tradeDate))].sort()
  let fillCursor = 0
  for (const point of perf.points) {
    while (fillCursor < fillDates.length && fillDates[fillCursor] <= point.date) {
      cumulativeRealized += realizedByDate.get(fillDates[fillCursor]) ?? 0
      cumulativeFees += feesByDate.get(fillDates[fillCursor]) ?? 0
      fillCursor += 1
    }
    const snapshot = snapshots.get(point.date)
    let marginCents: number
    let longNotional = 0, shortNotional = 0
    if (point.date === state.tradeDate && !snapshot) {
      marginCents = analysis.marginCents
      longNotional = analysis.longNotionalCents; shortNotional = analysis.shortNotionalCents
    } else if (snapshot) {
      marginCents = snapshot.marginCents
      for (const position of snapshot.positions) {
        const value = notionalCents(position, snapshot.closePrices)
        if (position.side === 'long') longNotional += value; else shortNotional += value
      }
    } else {
      marginCents = analysis.marginCents; longNotional = analysis.longNotionalCents; shortNotional = analysis.shortNotionalCents
    }
    // The live observation carries the live mark (including positions opened today).
    const isLive = point.date === state.tradeDate
    if (isLive) { marginCents = analysis.marginCents; longNotional = analysis.longNotionalCents; shortNotional = analysis.shortNotionalCents }
    const flowToday = flows.get(point.date) ?? 0
    const totalPnlDay = point.equityCents - previousEquity - flowToday
    const realizedDay = realizedByDate.get(point.date) ?? 0
    const feesDay = feesByDate.get(point.date) ?? 0
    series.push({
      date: point.date, equityCents: point.equityCents, index: point.index, totalReturn: point.totalReturn,
      dailyReturn: point.dailyReturn, drawdown: point.drawdown, marginCents,
      riskRatio: point.equityCents > 0 ? marginCents / point.equityCents : 0,
      longNotionalCents: longNotional, shortNotionalCents: shortNotional,
      grossNotionalCents: longNotional + shortNotional, netNotionalCents: longNotional - shortNotional,
      longExposurePct: point.equityCents > 0 ? longNotional / point.equityCents : 0,
      shortExposurePct: point.equityCents > 0 ? shortNotional / point.equityCents : 0,
      netExposurePct: point.equityCents > 0 ? (longNotional - shortNotional) / point.equityCents : 0,
      realizedPnlCents: cumulativeRealized, feesCents: cumulativeFees,
      floatingDeltaCents: totalPnlDay - realizedDay + feesDay,
    })
    previousEquity = point.equityCents
  }
  return {
    ...analysis,
    series,
    attribution: buildFuturesAttributionItems(state, analysis),
    tradeDays: buildFuturesTradeDays(state),
    riskThresholds: { warnRiskRatio: state.settings.warnRiskRatio, liquidateRiskRatio: state.settings.liquidateRiskRatio },
    market: options.market ?? { available: false, notice: '行情类图表暂不可用', termStructures: [], contract: null },
  }
}
