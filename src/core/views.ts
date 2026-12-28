import type {
  AccountView,
  EquityPoint,
  FillView,
  OrderDraft,
  OrderView,
  MarketStatus,
  PaperSettings,
  PreviewView,
  Quote,
  ReviewView,
} from '../contract.js'
import { amountCents, roundPrice, roundPriceTo } from './money.js'
import { computeFees } from './fees.js'
import { estimatePrice } from './risk.js'
import { equityCents } from './engine.js'
import { daysBetween } from './calendar.js'
import { profileOf } from './instrument.js'
import { priceLimitFor } from './price-limit.js'
import { latestPointsByDate } from './analytics.js'
import type { AccountState, FillRecord, Order, Position } from './types.js'

interface HoldingDividends {
  /** Cash dividends booked during the current holding cycle, in cents. */
  bookedCents: number
  /** Today's confirmed ex-dividend payout not booked yet, in cents. */
  receivableCents: number
}

/**
 * Cash dividends already booked for each symbol in its current holding cycle.
 *
 * The cycle opens on a fill that takes the position from flat to long and
 * closes when a sale returns it to flat. Old dividends from a previous cycle
 * must not make a freshly bought position look profitable, and interest on
 * idle cash is not tied to any symbol. This is display attribution only; the
 * ledger keeps dividends as cash income and never rewrites position cost.
 */
function bookedDividendsBySymbol(state: AccountState): Map<string, Map<string, number>> {
  const running = new Map<string, number>()
  const openedAt = new Map<string, { ts: string; tradeDate: string }>()
  for (const fill of state.fills) {
    const previous = running.get(fill.symbol) ?? 0
    if (fill.side === 'buy') {
      if (previous <= 0) openedAt.set(fill.symbol, { ts: fill.ts, tradeDate: fill.tradeDate })
      running.set(fill.symbol, previous + fill.qty)
    } else {
      const left = Math.max(0, previous - fill.qty)
      running.set(fill.symbol, left)
      if (left === 0) openedAt.delete(fill.symbol)
    }
  }
  const booked = new Map<string, Map<string, number>>()
  for (const record of state.income) {
    if (record.kind !== 'dividend' || record.symbol === undefined) continue
    const start = openedAt.get(record.symbol)
    if (start === undefined) continue
    if (record.date < start.tradeDate || record.ts < start.ts) continue
    // Keyed by (symbol, date) so the view can tell an unbooked receivable
    // from the same payout once close or the late-booking path has recorded it.
    let byDate = booked.get(record.symbol)
    if (byDate === undefined) {
      byDate = new Map()
      booked.set(record.symbol, byDate)
    }
    byDate.set(record.date, (byDate.get(record.date) ?? 0) + record.amountCents)
  }
  return booked
}

export function toPositionView(
  position: Position,
  moneyMarket = false,
  exDividend?: AccountView['positions'][number]['exDividend'],
  dividends: HoldingDividends = { bookedCents: 0, receivableCents: 0 },
): AccountView['positions'][number] {
  const profile = profileOf(position.symbol, position.name)
  const avgCost = position.qty > 0 ? position.costCents / position.qty / 100 : 0
  const marketValueCents = position.lastPrice === undefined ? position.costCents : amountCents(position.lastPrice, position.qty)
  const unrealized = marketValueCents - position.costCents
  const inclusive = unrealized + dividends.bookedCents + dividends.receivableCents
  return {
    symbol: position.symbol,
    name: position.name,
    qty: position.qty,
    available: position.available,
    avgCost: roundPriceTo(avgCost, profile.priceDecimals),
    lastPrice: position.lastPrice,
    marketValueCents,
    unrealizedPnlCents: unrealized,
    unrealizedPnlPct: position.costCents > 0 ? unrealized / position.costCents : 0,
    bookedDividendCents: dividends.bookedCents,
    receivableDividendCents: dividends.receivableCents,
    inclusivePnlCents: inclusive,
    inclusivePnlPct: position.costCents > 0 ? inclusive / position.costCents : 0,
    ...(moneyMarket ? { moneyMarket: true } : {}),
    ...(exDividend === undefined ? {} : { exDividend }),
    unit: profile.unit,
    priceDecimals: profile.priceDecimals,
  }
}

export function toOrderView(order: Order): OrderView {
  const fill = order.fees === undefined ? undefined : order.fees.totalCents
  const profile = profileOf(order.symbol, order.name)
  return {
    id: order.id,
    requestId: order.requestId,
    symbol: order.symbol,
    name: order.name,
    side: order.side,
    type: order.type,
    qty: order.qty,
    limitPrice: order.limitPrice,
    status: order.status,
    reason: order.reason,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
    filledAt: order.filledAt,
    fillPrice: order.fillPrice,
    filledQty: order.filledQty,
    remainingQty: order.remainingQty,
    avgFillPrice: order.avgFillPrice,
    note: order.note,
    amountCents: order.avgFillPrice === undefined ? undefined : amountCents(order.avgFillPrice, order.filledQty),
    feesCents: fill,
    unit: profile.unit,
    priceDecimals: profile.priceDecimals,
  }
}

export function toFillView(fill: FillRecord): FillView {
  const profile = profileOf(fill.symbol, fill.name)
  return {
    id: fill.id,
    orderId: fill.orderId,
    symbol: fill.symbol,
    name: fill.name,
    side: fill.side,
    price: fill.price,
    qty: fill.qty,
    amountCents: fill.amountCents,
    feesCents: fill.fees.totalCents,
    ts: fill.ts,
    tradeDate: fill.tradeDate,
    unit: profile.unit,
    priceDecimals: profile.priceDecimals,
  }
}

/** Deposits minus withdrawals after the account opened, in cents. */
export function netCashFlowCents(state: AccountState): number {
  return state.cashFlows.reduce(
    (sum, flow) => sum + (flow.type === 'deposit' ? flow.amountCents : -flow.amountCents),
    0,
  )
}

/** Net cash moved on the current trade date, in cents. */
export function todayCashFlowCents(state: AccountState): number {
  return state.cashFlows
    .filter(flow => flow.tradeDate === state.tradeDate)
    .reduce((sum, flow) => sum + (flow.type === 'deposit' ? flow.amountCents : -flow.amountCents), 0)
}

export function toAccountView(
  state: AccountState,
  moneyMarketSymbols?: ReadonlySet<string>,
  exDividends?: ReadonlyMap<string, NonNullable<AccountView['positions'][number]['exDividend']>>,
): AccountView {
  const booked = bookedDividendsBySymbol(state)
  // A receivable is outstanding only until any path books that symbol/date.
  // Normal close and late booking both append an etf-adj-factor dividend, so
  // once that record exists the asset is cash and must not be counted twice.
  const receivableBySymbol = new Map<string, number>()
  let receivableCents = 0
  if (exDividends !== undefined) {
    for (const [symbol, hint] of exDividends) {
      if ((booked.get(symbol)?.get(hint.date) ?? 0) > 0) continue
      receivableBySymbol.set(symbol, hint.amountCents)
      receivableCents += hint.amountCents
    }
  }
  const positions = Object.values(state.positions)
    .map(position => toPositionView(
      position,
      moneyMarketSymbols?.has(position.symbol) === true,
      exDividends?.get(position.symbol),
      {
        bookedCents: [...(booked.get(position.symbol)?.values() ?? [])].reduce((sum, amount) => sum + amount, 0),
        receivableCents: receivableBySymbol.get(position.symbol) ?? 0,
      },
    ))
    .sort((a, b) => a.symbol.localeCompare(b.symbol))
  const marketValueCents = positions.reduce((sum, item) => sum + (item.marketValueCents ?? 0), 0)
  // Receivable dividends are display assets until the ledger books them as
  // cash. They lift total assets and P&L but never become spendable cash.
  const equity = state.cashCents + marketValueCents + receivableCents
  const lastPoint = state.dayEquity[state.dayEquity.length - 1]
  const baseline = lastPoint !== undefined && lastPoint.date < state.tradeDate ? lastPoint.equityCents : state.initialCashCents
  const netCashFlow = netCashFlowCents(state)
  const todayCashFlow = todayCashFlowCents(state)
  // Money moved in or out is not profit: subtract the net contribution from the
  // equity change and use the net invested capital as the return denominator.
  const invested = state.initialCashCents + netCashFlow
  const pnl = equity - invested
  return {
    accountId: state.accountId,
    currency: 'CNY',
    initialCash: state.initialCashCents / 100,
    cash: state.cashCents / 100,
    marketValue: marketValueCents / 100,
    dividendReceivable: receivableCents / 100,
    equity: equity / 100,
    pnl: pnl / 100,
    pnlPct: invested > 0 ? pnl / invested : 0,
    todayPnl: (equity - baseline - todayCashFlow) / 100,
    netCashFlow: netCashFlow / 100,
    tradeDate: state.tradeDate,
    blocked: state.blocked,
    blockedReason: state.blockedReason,
    positions,
    settings: state.settings,
  }
}

/** Largest 100-share lot affordable at `price`, fees and minimum commission included. */
export function maxBuyQtyFor(cashCents: number, price: number, settings: PaperSettings, feeClass: 'stock' | 'fund' = 'stock'): number {
  if (!Number.isFinite(cashCents) || cashCents <= 0) return 0
  if (!Number.isFinite(price) || price <= 0) return 0
  const perShare = price * (1 + settings.commissionRate + settings.transferFeeRate)
  if (!Number.isFinite(perShare) || perShare <= 0) return 0
  let lots = Math.floor(cashCents / (perShare * 100))
  // The minimum commission can make one more lot unaffordable; walk down.
  while (lots > 0) {
    const amount = amountCents(price, lots * 100)
    if (amount + computeFees(amount, 'buy', settings, feeClass).totalCents <= cashCents) break
    lots -= 1
  }
  return Math.max(0, lots * 100)
}

export function previewOrder(
  state: AccountState,
  draft: OrderDraft,
  quote: Quote | null,
  settings: PaperSettings,
  session?: MarketStatus,
): PreviewView {
  const profile = profileOf(draft.symbol, quote?.name)
  const price = estimatePrice(draft, quote) ?? 0
  const amount = amountCents(price, draft.qty)
  const fees = computeFees(amount, draft.side, settings, profile.feeClass)
  const priceLimit = priceLimitFor(draft.symbol, quote?.name, quote?.prevClose)
  const warnings: string[] = []
  if (quote === null && draft.type === 'market' && draft.price === undefined) {
    warnings.push('没有可用行情，请填写参考价或改用限价单')
  }
  // A limit order is checked at its own limit; a market order at the price it
  // would trade at (last, or the manual reference).
  const checked = draft.type === 'limit' && draft.limitPrice !== undefined && draft.limitPrice > 0 ? draft.limitPrice : price
  if (priceLimit !== undefined && checked > 0 && (checked < priceLimit.lower || checked > priceLimit.upper)) {
    warnings.push(`价格超出涨跌停范围 ${priceLimit.lower.toFixed(profile.priceDecimals)}–${priceLimit.upper.toFixed(profile.priceDecimals)}`)
  }
  if (session !== undefined && !session.canMatch) {
    warnings.push(draft.type === 'limit'
      ? '当前时段不能连续成交，委托将排队到下一交易时段'
      : '当前时段不能立即成交，市价单将作为下一交易时段开盘委托排队')
  }
  if (quote !== null && quote.status === 'suspended') warnings.push('标的停牌，暂不能成交')
  // A limit that the last price has not reached cannot fill now: say so, and
  // note that the amount above is the order's worst case, not its fill.
  if (draft.type === 'limit' && quote !== null && draft.limitPrice !== undefined && draft.limitPrice > 0
    && Number.isFinite(quote.last) && quote.last > 0) {
    const crossed = draft.side === 'buy' ? quote.last <= draft.limitPrice : quote.last >= draft.limitPrice
    if (!crossed) {
      warnings.push(`现价 ${quote.last.toFixed(profile.priceDecimals)} 未到限价 ${draft.limitPrice.toFixed(profile.priceDecimals)}，委托将挂单等待，金额按限价计`)
    }
  }
  if (draft.side === 'sell') {
    const position = state.positions[draft.symbol]
    const available = position?.available ?? 0
    if (available < draft.qty) {
      // A holding whose shares were all bought today is not "missing": it is
      // T+1 locked. Naming the lock avoids reading "可卖 0" as a book error.
      const locked = position === undefined ? 0 : Math.max(0, position.qty - available)
      if (position !== undefined && locked > 0 && draft.qty <= position.qty) {
        warnings.push(`T+1：当日买入的 ${locked} ${profile.unit}下一交易日可卖（当前可卖 ${available} ${profile.unit}）`)
      } else {
        warnings.push(`可卖不足：可卖 ${available} ${profile.unit}`)
      }
    }
  }
  const maxBuyQty = draft.side === 'buy' ? maxBuyQtyFor(state.cashCents, price, settings, profile.feeClass) : 0
  const cashAfterCents = draft.side === 'buy' ? state.cashCents - amount - fees.totalCents : state.cashCents + amount - fees.totalCents
  if (draft.side === 'buy' && cashAfterCents < 0) {
    warnings.push(`可用资金不足：最多可买 ${maxBuyQty} ${profile.unit}`)
  }
  return {
    symbol: draft.symbol,
    side: draft.side,
    type: draft.type,
    qty: draft.qty,
    price,
    amountCents: amount,
    commissionCents: fees.commissionCents,
    stampCents: fees.stampCents,
    transferCents: fees.transferCents,
    totalFeesCents: fees.totalCents,
    cashAfterCents,
    availableQty: state.positions[draft.symbol]?.available ?? 0,
    maxBuyQty,
    unit: profile.unit,
    priceDecimals: profile.priceDecimals,
    // Rounding here keeps `preview.price === preview.quote.last` exact, which
    // is the same last price the fill will use.
    quote: quote === null ? undefined : { ...quote, last: roundPrice(quote.last), priceDecimals: profile.priceDecimals },
    priceLimit,
    session,
    warnings,
  }
}

function realizedPnl(state: AccountState): number {
  // Average-cost realized PnL for the sold quantity only.
  const lots = new Map<string, { qty: number; cost: number }>()
  let realized = 0
  for (const fill of state.fills) {
    const lot = lots.get(fill.symbol) ?? { qty: 0, cost: 0 }
    if (fill.side === 'buy') {
      lot.qty += fill.qty
      lot.cost += fill.amountCents + fill.fees.totalCents
    } else if (lot.qty > 0) {
      const avg = lot.cost / lot.qty
      const costSold = Math.round(avg * fill.qty)
      realized += fill.amountCents - fill.fees.totalCents - costSold
      lot.qty -= fill.qty
      lot.cost -= costSold
    }
    lots.set(fill.symbol, lot)
  }
  return realized
}

export function toReview(state: AccountState, period: '7d' | '30d' | 'all', nowDate: string): ReviewView {
  // A late dividend reconciliation may append a corrected snapshot for a past
  // date; the correction replaces the stale point instead of duplicating it.
  const points: EquityPoint[] = latestPointsByDate(state.dayEquity).map(point => ({
    date: point.date,
    equity: point.equityCents / 100,
    cash: point.cashCents / 100,
  }))
  if (points.length === 0) {
    points.push({ date: state.tradeDate, equity: equityCents(state) / 100, cash: state.cashCents / 100 })
  }
  const filtered = period === 'all'
    ? points
    : points.filter(point => daysBetween(point.date, nowDate) <= (period === '7d' ? 7 : 30))
  let peak = 0
  let maxDrawdown = 0
  for (const point of filtered) {
    peak = Math.max(peak, point.equity)
    if (peak > 0) maxDrawdown = Math.max(maxDrawdown, (peak - point.equity) / peak)
  }
  const buys = state.fills.filter(fill => fill.side === 'buy').length
  const sells = state.fills.length - buys
  // Dividends are income, not a trade result, so they stay out of realizedPnl
  // and get their own line. Same window as the equity curve.
  const dates = new Set(filtered.map(point => point.date))
  const income = state.income
    .filter(record => dates.has(record.date))
    .reduce((sum, record) => sum + record.amountCents, 0) / 100
  return {
    equityCurve: filtered,
    maxDrawdownPct: maxDrawdown,
    tradeCount: state.fills.length,
    buyCount: buys,
    sellCount: sells,
    totalFees: state.fills.reduce((sum, fill) => sum + fill.fees.totalCents, 0) / 100,
    realizedPnl: realizedPnl(state) / 100,
    income,
    days: filtered.length,
  }
}
