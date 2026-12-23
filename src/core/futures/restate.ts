/**
 * Historical futures fee restatement.
 *
 * Early builds booked zero fees when the settlement adapter missed upstream
 * rows. That understated historical costs and left open positions with a zero
 * fee snapshot. This module rebuilds those fees from the daily settlement
 * parameters in force at each order's submission date, using the same pure
 * fee rules as live matching, and folds the corrected fills back into the
 * stored event log:
 *
 * - order/fill fee snapshots and `feesCents` are rewritten;
 * - cash, fees and equity on every stored `day.closed` point are shifted by the
 *   cumulative fee delta from that point onward;
 * - price PnL, margin, positions and trading decisions are left untouched.
 *
 * The function is pure: the service supplies the historical parameter lookup
 * and persists the returned events atomically after replay validation.
 *
 * @module @dsh-ft/dsh-fft-paper-trading/core/futures/restate
 */

import type { FuturesExchange, FuturesSettings } from '../../futures-contract.js'
import {
  closeFeeSnapshot,
  computeSnapshotFees,
  feeSnapshotFor,
  feeSnapshotOf,
  resolveSettleInput,
  type FeeSnapshot,
  type RawSettleParams,
} from './fees.js'
import { applyEvent, emptyState } from './ledger.js'
import { markToMarket } from './margin.js'
import { replayFutures } from './replay.js'
import {
  positionKey,
  type FuturesAccountState,
  type FuturesFill,
  type FuturesLedgerEvent,
} from './types.js'

/** Raw daily settlement row as returned by the market-data port. */
export interface RestateSettleRow {
  feePerLotCents?: number
  closeTodayFeePerLotCents?: number
  longMarginRate?: number
  feeRate?: number
  closeTodayFeeRate?: number
}

/** Returns the published daily parameters for `symbol` on `tradeDate`. */
export type RestateSettleLookup = (symbol: string, tradeDate: string) => RestateSettleRow | undefined

export interface RestatedFill {
  fillId: string
  orderId: string
  symbol: string
  name?: string
  side: FuturesFill['side']
  offset: FuturesFill['offset']
  tradeDate: string
  qty: number
  price: number
  feesBeforeCents: number
  feesAfterCents: number
  deltaCents: number
}

export interface UnresolvedRestatement {
  fillId?: string
  orderId?: string
  symbol: string
  tradeDate: string
  reason: string
}

export interface RestatementBalance {
  cashCents: number
  marginCents: number
  unrealizedCents: number
  equityCents: number
}

export interface FuturesFeeRestatementReport {
  changed: boolean
  restatedCount: number
  feesBeforeCents: number
  feesAfterCents: number
  deltaCents: number
  fills: RestatedFill[]
  unresolved: UnresolvedRestatement[]
  before: RestatementBalance
  after: RestatementBalance
}

export interface RestatementOptions {
  /** Only events up to this sequence are candidates; newer ones stay untouched. */
  throughSeq?: number
  /** Appended `fees.restated` audit marker timestamp. */
  ts: string
}

export interface RestatementResult {
  events: FuturesLedgerEvent[]
  report: FuturesFeeRestatementReport
}

interface SnapshotCarrier {
  feeSource: FeeSnapshot['source']
  feePerLotCents: number
  closeTodayFeePerLotCents: number
  feeRate?: number
  closeTodayFeeRate?: number
}

export function isLegacyFeeSnapshot(value: Pick<SnapshotCarrier, 'feePerLotCents' | 'closeTodayFeePerLotCents' | 'feeRate' | 'closeTodayFeeRate'>): boolean {
  return value.feePerLotCents === 0
    && value.closeTodayFeePerLotCents === 0
    && value.feeRate === undefined
    && value.closeTodayFeeRate === undefined
}

/** A zero snapshot still attributed to the missing-data fallback is unresolved. */
function isFallbackZero(snapshot: FeeSnapshot): boolean {
  return snapshot.source === 'default'
    && snapshot.feePerLotCents === 0
    && snapshot.closeTodayFeePerLotCents === 0
    && snapshot.feeRate === undefined
    && snapshot.closeTodayFeeRate === undefined
}

function exchangeOfSymbol(symbol: string): FuturesExchange | undefined {
  const suffix = symbol.slice(symbol.lastIndexOf('.') + 1).toUpperCase()
  return suffix === 'SHFE' || suffix === 'INE' || suffix === 'DCE' || suffix === 'CZCE' || suffix === 'GFEX'
    ? suffix
    : undefined
}

function rawParams(row: RestateSettleRow): RawSettleParams {
  return {
    feePerLotCents: row.feePerLotCents,
    closeTodayFeePerLotCents: row.closeTodayFeePerLotCents,
    longMarginRate: row.longMarginRate,
    rawFeeRate: row.feeRate,
    rawCloseTodayFeeRate: row.closeTodayFeeRate,
  }
}

function resolveRow(row: RestateSettleRow, symbol: string, settings: FuturesSettings) {
  const exchange = exchangeOfSymbol(symbol)
  const resolved = resolveSettleInput(rawParams(row), {
    ...(exchange === undefined ? {} : { exchange }),
    fallbackFeePerLotCents: settings.defaultFeePerLotCents,
  })
  // An abnormal upstream unit falls back to the default fee for live safety,
  // but historical restatement must not present that guess as an exact fee.
  if (resolved.settle === undefined || resolved.warnings.some(text => text.includes('费率单位异常'))) return undefined
  return resolved.settle
}

function writeSnapshot(target: SnapshotCarrier, snapshot: FeeSnapshot): void {
  target.feeSource = snapshot.source
  target.feePerLotCents = snapshot.feePerLotCents
  target.closeTodayFeePerLotCents = snapshot.closeTodayFeePerLotCents
  if (snapshot.feeRate === undefined) delete target.feeRate
  else target.feeRate = snapshot.feeRate
  if (snapshot.closeTodayFeeRate === undefined) delete target.closeTodayFeeRate
  else target.closeTodayFeeRate = snapshot.closeTodayFeeRate
}

function balanceOf(state: FuturesAccountState): RestatementBalance {
  const marks = markToMarket(state)
  return {
    cashCents: state.cashCents,
    marginCents: marks.marginCents,
    unrealizedCents: marks.unrealizedCents,
    equityCents: marks.equityCents,
  }
}

/**
 * Recompute legacy zero-fee fills and return corrected ledger events.
 *
 * Only fills whose snapshot has no fee information at all are candidates:
 * a fill with any nonzero fee or rate is already authoritative and is never
 * touched. Re-running on rewritten events is a no-op.
 */
export function restateFuturesFees(
  events: readonly FuturesLedgerEvent[],
  accountId: string,
  lookup: RestateSettleLookup,
  options: RestatementOptions,
): RestatementResult {
  const next = events.map(event => structuredClone(event))
  const originalState = replayFutures(events, accountId).state
  const working = emptyState(accountId)
  const changes: RestatedFill[] = []
  const unresolved: UnresolvedRestatement[] = []
  const unresolvedKeys = new Set<string>()
  const cutoff = options.throughSeq ?? Number.POSITIVE_INFINITY

  let base = 0
  for (let index = 0; index < next.length; index += 1) {
    if (next[index].type === 'account.reset') base = index
  }
  const filledOrderIds = new Set<string>()
  const restatedFillIds = new Set<string>()
  for (const event of events) {
    if (event.type === 'order.filled') filledOrderIds.add(event.payload.orderId)
    if (event.type === 'position.forced_liquidation') {
      for (const order of event.payload.orders) filledOrderIds.add(order.id)
    }
    if (event.type === 'fees.restated') {
      for (const fillId of event.payload.fillIds ?? []) restatedFillIds.add(fillId)
    }
  }
  // Earlier epochs were discarded by a reset; leave them as historical raw data.
  for (let index = 0; index < base; index += 1) applyEvent(working, next[index])

  let cumulativeDelta = 0
  let dayDelta = 0

  const noteUnresolved = (item: UnresolvedRestatement): void => {
    const key = item.fillId ?? item.orderId ?? `${item.symbol}|${item.tradeDate}`
    if (unresolvedKeys.has(key)) return
    unresolvedKeys.add(key)
    unresolved.push(item)
  }

  const recordFill = (fill: FuturesFill, snapshot: FeeSnapshot, feesCents: number, originalFees: number): void => {
    writeSnapshot(fill, snapshot)
    fill.feesCents = feesCents
    const delta = feesCents - originalFees
    cumulativeDelta += delta
    dayDelta += delta
    changes.push({
      fillId: fill.id,
      orderId: fill.orderId,
      symbol: fill.symbol,
      ...(fill.name === undefined ? {} : { name: fill.name }),
      side: fill.side,
      offset: fill.offset,
      tradeDate: fill.tradeDate,
      qty: fill.qty,
      price: fill.price,
      feesBeforeCents: originalFees,
      feesAfterCents: feesCents,
      deltaCents: delta,
    })
  }

  for (let index = base; index < next.length; index += 1) {
    const source = events[index]
    const target = next[index]
    const eligible = source.seq <= cutoff
    switch (target.type) {
      case 'order.submitted': {
        const order = target.payload.order
        if (eligible && isLegacyFeeSnapshot(order) && filledOrderIds.has(order.id)) {
          const settings = working.settings
          const raw = lookup(order.symbol, order.tradeDate)
          if (order.offset === 'open') {
            if (raw !== undefined) {
              const settle = resolveRow(raw, order.symbol, settings)
              if (settle !== undefined) writeSnapshot(order, feeSnapshotFor(settle, settings))
            }
          } else {
            const position = working.positions[positionKey(order.symbol, order.side)]
            if (position !== undefined) {
              const settle = raw === undefined ? undefined : resolveRow(raw, order.symbol, settings)
              writeSnapshot(order, closeFeeSnapshot(settle, feeSnapshotOf(position), settings))
            }
          }
        }
        applyEvent(working, target)
        continue
      }
      case 'order.filled': {
        const fill = target.payload.fill
        if (eligible && isLegacyFeeSnapshot(fill) && !restatedFillIds.has(fill.id)) {
          const order = working.orders[fill.orderId]
          const snapshot = order === undefined ? undefined : feeSnapshotOf(order)
          if (order === undefined || snapshot === undefined || isFallbackZero(snapshot)) {
            noteUnresolved({
              fillId: fill.id,
              orderId: fill.orderId,
              symbol: fill.symbol,
              tradeDate: fill.tradeDate,
              reason: '缺少成交日可用的交易所结算手续费参数',
            })
          } else {
            const position = working.positions[positionKey(fill.symbol, fill.side)]
            const feesCents = computeSnapshotFees(snapshot, {
              offset: fill.offset,
              qty: fill.qty,
              todayQty: fill.offset === 'close' ? position?.todayQty ?? 0 : 0,
              price: fill.price,
              multiplier: fill.multiplier,
              settings: working.settings,
            }).feesCents
            recordFill(fill, snapshot, feesCents, source.type === 'order.filled' ? source.payload.fill.feesCents : fill.feesCents)
          }
        }
        applyEvent(working, target)
        continue
      }
      case 'position.forced_liquidation': {
        if (eligible) {
          const originalFills = source.type === 'position.forced_liquidation' ? source.payload.fills : []
          for (let fillIndex = 0; fillIndex < target.payload.fills.length; fillIndex += 1) {
            const fill = target.payload.fills[fillIndex]
            if (!isLegacyFeeSnapshot(fill) || restatedFillIds.has(fill.id)) continue
            const position = working.positions[positionKey(fill.symbol, fill.side)]
            const snapshot = position === undefined ? undefined : feeSnapshotOf(position)
            if (position === undefined || snapshot === undefined || isFallbackZero(snapshot)) {
              noteUnresolved({
                fillId: fill.id,
                orderId: fill.orderId,
                symbol: fill.symbol,
                tradeDate: fill.tradeDate,
                reason: '缺少可用持仓费率快照（多为开仓手续费未修正）',
              })
              continue
            }
            const feesCents = computeSnapshotFees(snapshot, {
              offset: 'close',
              qty: fill.qty,
              todayQty: position.todayQty,
              price: fill.price,
              multiplier: fill.multiplier,
              settings: working.settings,
            }).feesCents
            recordFill(fill, snapshot, feesCents, originalFills[fillIndex]?.feesCents ?? fill.feesCents)
            const order = target.payload.orders.find(item => item.id === fill.orderId)
            if (order !== undefined) {
              writeSnapshot(order as SnapshotCarrier, snapshot)
              order.feesCents = feesCents
            }
          }
        }
        applyEvent(working, target)
        continue
      }
      case 'day.closed': {
        if (cumulativeDelta !== 0) {
          target.payload.feesCents += dayDelta
          target.payload.cashCents -= cumulativeDelta
          target.payload.equityCents -= cumulativeDelta
        }
        dayDelta = 0
        applyEvent(working, target)
        continue
      }
      default:
        applyEvent(working, target)
    }
  }

  const changed = changes.length > 0
  if (changed) {
    const seq = (next[next.length - 1]?.seq ?? 0) + 1
    const feesBeforeCents = changes.reduce((sum, item) => sum + item.feesBeforeCents, 0)
    const feesAfterCents = changes.reduce((sum, item) => sum + item.feesAfterCents, 0)
    next.push({
      seq,
      id: `evt-${seq}`,
      ts: options.ts,
      type: 'fees.restated',
      payload: {
        fills: changes.length,
        fillIds: changes.map(item => item.fillId),
        feesBeforeCents,
        feesAfterCents,
        deltaCents: feesAfterCents - feesBeforeCents,
      },
    })
  }
  const feesBeforeCents = changes.reduce((sum, item) => sum + item.feesBeforeCents, 0)
  const feesAfterCents = changes.reduce((sum, item) => sum + item.feesAfterCents, 0)
  return {
    events: next,
    report: {
      changed,
      restatedCount: changes.length,
      feesBeforeCents,
      feesAfterCents,
      deltaCents: feesAfterCents - feesBeforeCents,
      fills: changes,
      unresolved,
      before: balanceOf(originalState),
      after: balanceOf(working),
    },
  }
}
