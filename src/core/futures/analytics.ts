/**
 * Pure portfolio analysis for the futures ledger.
 *
 * Futures returns are leveraged: each position reports both the raw price
 * move (direction-adjusted) and the return on its occupied margin. The
 * account-level performance uses the same time-weighted daily method as the
 * stock side, with the live mark appended as today's observation.
 * @module @dsh-ft/dsh-fft-paper-trading/core/futures/analytics
 */

import type { FuturesAnalysisView, FuturesHoldingAnalysis } from '../../futures-contract.js'
import type { EquityObservation } from '../../contract/analytics.js'
import {
  computePerformance,
  liveEquitySeries,
} from '../analytics.js'
import { daysBetween, tradeDateOf } from '../calendar.js'
import { amountCents } from './money.js'
import { markToMarket, riskRatioView, unrealizedPnlCents as unrealizedPnlFor } from './margin.js'
import type { FuturesAccountState, FuturesPosition } from './types.js'

export function signedFlows(state: FuturesAccountState): Map<string, number> {
  const byDate = new Map<string, number>()
  const liveDate = futuresEffectiveLiveDate(state)
  for (const flow of state.cashFlows) {
    const signed = flow.type === 'deposit' ? flow.amountCents : -flow.amountCents
    // After settlement the live point replaces the last closed snapshot; flows
    // booked to the next trade date belong to that same live observation.
    const date = flow.tradeDate > liveDate ? liveDate : flow.tradeDate
    byDate.set(date, (byDate.get(date) ?? 0) + signed)
  }
  return byDate
}

function netCashFlowCents(state: FuturesAccountState): number {
  return state.cashFlows.reduce(
    (sum, flow) => sum + (flow.type === 'deposit' ? flow.amountCents : -flow.amountCents),
    0,
  )
}

function positionNotionalCents(position: FuturesPosition): number {
  const mark = position.lastPrice !== undefined && position.lastPrice > 0 ? position.lastPrice : position.avgPrice
  if (!Number.isFinite(mark) || mark <= 0 || !(position.multiplier > 0) || !(position.qty > 0)) return 0
  return amountCents(mark, position.multiplier, position.qty)
}

function priceReturnPct(position: FuturesPosition): number | null {
  if (position.lastPrice === undefined || !Number.isFinite(position.lastPrice)) return null
  if (!(position.avgPrice > 0) || !(position.lastPrice > 0)) return null
  const move = (position.lastPrice - position.avgPrice) / position.avgPrice
  return position.side === 'long' ? move : -move
}

/** The date the live mark belongs to. After settlement it replaces the last closed snapshot instead of inventing a future zero-return day. */
export function futuresEffectiveLiveDate(state: FuturesAccountState): string {
  const lastSnapshot = state.dayEquity[state.dayEquity.length - 1]
  const openedEarlier = typeof state.lastOpenedDate === 'string' && state.lastOpenedDate !== '' && state.lastOpenedDate !== state.tradeDate
  if (!openedEarlier) return state.tradeDate
  return lastSnapshot?.date ?? state.lastOpenedDate
}

export function futuresLiveEquitySeries(state: FuturesAccountState, equityCents: number): EquityObservation[] {
  return liveEquitySeries(state.dayEquity, futuresEffectiveLiveDate(state), equityCents)
}

function toHoldingAnalysis(
  position: FuturesPosition,
  state: FuturesAccountState,
  equityCents: number,
  investedCents: number,
): FuturesHoldingAnalysis {
  const unrealizedPnlCents = unrealizedPnlFor(position)
  const marginReturnPct = position.marginCents > 0 ? unrealizedPnlCents / position.marginCents : 0
  const openedDate = tradeDateOf(position.openedAt)
  const holdingDays = daysBetween(openedDate, state.tradeDate)
  return {
    symbol: position.symbol,
    ...(position.name === undefined ? {} : { name: position.name }),
    product: position.product,
    side: position.side,
    qty: position.qty,
    todayQty: position.todayQty,
    avgPrice: position.avgPrice,
    ...(position.lastPrice === undefined ? {} : { lastPrice: position.lastPrice }),
    multiplier: position.multiplier,
    ...(position.marginRate === undefined ? {} : { marginRate: position.marginRate }),
    notionalCents: positionNotionalCents(position),
    marginCents: position.marginCents,
    unrealizedPnlCents,
    weightPct: equityCents > 0 ? position.marginCents / equityCents : 0,
    contributionPct: investedCents > 0 ? unrealizedPnlCents / investedCents : 0,
    priceReturnPct: priceReturnPct(position),
    marginReturnPct,
    ...(Number.isFinite(Date.parse(position.openedAt)) ? { openedAt: position.openedAt } : {}),
    holdingDays,
    ...(position.deListDate === undefined ? {} : { deListDate: position.deListDate }),
  }
}

/** Futures portfolio analysis from the replayed state at the live mark. */
export function toFuturesAnalysis(state: FuturesAccountState): FuturesAnalysisView {
  const marks = markToMarket(state)
  const equityCents = marks.equityCents
  const investedCents = state.initialCashCents + netCashFlowCents(state)
  const pnlCents = equityCents - investedCents
  const realizedPnlCents = state.fills.reduce((sum, fill) => sum + fill.realizedPnlCents, 0)
  const feesCents = state.fills.reduce((sum, fill) => sum + fill.feesCents, 0)
  const holdings = Object.values(state.positions).map(position =>
    toHoldingAnalysis(position, state, equityCents, investedCents),
  ).sort((a, b) => a.symbol.localeCompare(b.symbol)
    || (a.side === b.side ? 0 : a.side === 'long' ? -1 : 1))
  let longNotionalCents = 0
  let shortNotionalCents = 0
  for (const holding of holdings) {
    if (holding.side === 'long') longNotionalCents += holding.notionalCents
    else shortNotionalCents += holding.notionalCents
  }
  const grossNotionalCents = longNotionalCents + shortNotionalCents
  const performance = computePerformance({
    series: futuresLiveEquitySeries(state, equityCents),
    flowsByDate: signedFlows(state),
    initialCashCents: state.initialCashCents,
    asOf: state.tradeDate,
  })
  return {
    ...performance,
    currency: 'CNY',
    equityCents,
    cashCents: state.cashCents,
    marginCents: marks.marginCents,
    investedCents,
    netCashFlowCents: netCashFlowCents(state),
    pnlCents,
    realizedPnlCents,
    unrealizedPnlCents: marks.unrealizedCents,
    feesCents,
    riskRatio: riskRatioView(marks.marginCents, equityCents),
    cashPct: equityCents > 0 ? state.cashCents / equityCents : 0,
    marginPct: equityCents > 0 ? marks.marginCents / equityCents : 0,
    grossNotionalCents,
    longNotionalCents,
    shortNotionalCents,
    grossExposurePct: equityCents > 0 ? grossNotionalCents / equityCents : 0,
    netExposurePct: equityCents > 0 ? (longNotionalCents - shortNotionalCents) / equityCents : 0,
    holdingCount: holdings.length,
    topHoldingWeightPct: holdings.reduce((max, item) => Math.max(max, item.weightPct), 0),
    holdings,
  }
}
