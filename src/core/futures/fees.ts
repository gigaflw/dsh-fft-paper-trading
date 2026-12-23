/**
 * Futures fees (D5, D8).
 *
 * The exchange charges either a fixed amount per lot (`trading_fee` for open
 * and close-yesterday, `offset_today_fee` for close-today) or ad valorem as a
 * decimal fraction of turnover (`trading_fee_rate`). The adapter/service owns
 * the upstream unit normalization; this module only consumes fixed cents or
 * decimal fractions. A missing parameter falls back to
 * `settings.defaultFeePerLotCents` (0 by default) and surfaces a warning
 * instead of inventing a rate.
 *
 * Ad-valorem fractions stay fractions in the order/position snapshot and are
 * applied to the actual fill's price × multiplier × lots, never frozen into a
 * per-lot amount at order time.
 *
 * @module @dsh-ft/dsh-fft-paper-trading/core/futures/fees
 */

import type { FuturesExchange, FuturesOffset, FuturesSettings } from '../../futures-contract.js'
import type { FeeSource, SettleInput } from './types.js'

/** Raw settlement parameters as the market-data port exposes them. */
export interface RawSettleParams {
  feePerLotCents?: number
  closeTodayFeePerLotCents?: number
  longMarginRate?: number
  /** Upstream ad-valorem rate in its published exchange-specific unit. */
  rawFeeRate?: number
  /** Upstream close-today ad-valorem rate in the same unit as `rawFeeRate`. */
  rawCloseTodayFeeRate?: number
}

export interface SettleResolutionOptions {
  exchange?: FuturesExchange
  /** Reference price used only for per-lot display estimates of ad-valorem fees. */
  estimate?: { price: number; multiplier: number }
  fallbackFeePerLotCents: number
}

/**
 * Turn a raw daily settlement row into the engine's fee inputs.
 *
 * Fixed per-lot fees are already cents in the adapter. Ad-valorem values keep
 * their raw upstream unit until here, where the exchange-specific unit is
 * normalized to a decimal fraction. The same resolver serves live matching
 * and historical restatement so both charge identical fees.
 */
export function resolveSettleInput(
  params: RawSettleParams | undefined,
  options: SettleResolutionOptions,
): { settle?: SettleInput; warnings: string[] } {
  if (params === undefined) return { warnings: [] }
  let settle: SettleInput = {
    feePerLotCents: params.feePerLotCents,
    closeTodayFeePerLotCents: params.closeTodayFeePerLotCents,
    longMarginRate: params.longMarginRate,
  }
  const warnings: string[] = []
  if (settle.feePerLotCents !== undefined && settle.feePerLotCents !== 0) return { settle, warnings }
  const toFraction = (rate: number | undefined): number | undefined => {
    if (options.exchange === undefined) return undefined
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return undefined
    // The upstream rate unit differs by exchange: SHFE/INE publish per-mille
    // (RB 0.1 = 0.1‰, FU 0.01 = 0.01‰), DCE/GFEX per-10,000 (iron ore 1 = 1‱).
    // Always divide by the published unit: small raw values such as 0.01 are
    // still per-mille rates, not fractions.
    const per = options.exchange === 'SHFE' || options.exchange === 'INE' ? 1000 : 10000
    const fraction = rate / per
    // Real ad-valorem fees stay well below 0.5% of notional (EC publishes
    // 0.6 per-mille = 0.06%; BC/LU publish 10, which would be 1% if read as a
    // rate, and INE offset_today_fee can be yuan/lot). Refuse implausible
    // values instead of inventing a fee.
    if (fraction > 0.005) return undefined
    return fraction
  }
  const toEstimate = (fraction: number | undefined): number | undefined => {
    if (fraction === undefined || options.estimate === undefined) return undefined
    return Math.max(1, Math.round(options.estimate.price * options.estimate.multiplier * 100 * fraction))
  }
  const rate = params.rawFeeRate
  const fraction = toFraction(rate)
  if (fraction !== undefined) {
    const closeFraction = toFraction(params.rawCloseTodayFeeRate)
    const perLotCents = toEstimate(fraction)
    const closePerLot = toEstimate(closeFraction)
    settle = {
      ...settle,
      feePerLotCents: perLotCents ?? 0,
      // For an ad-valorem contract the raw close-today column carries a rate,
      // not a per-lot amount, so never let a stale per-lot number override it.
      closeTodayFeePerLotCents: closePerLot,
      feeRate: fraction,
      ...(closeFraction === undefined ? {} : { closeTodayFeeRate: closeFraction }),
    }
    if (perLotCents === undefined) {
      warnings.push('该合约按成交额计费，手续费按成交额 × 费率计算')
    } else {
      warnings.push(closePerLot === undefined
        ? `该合约按成交额计费，按 ${(perLotCents / 100).toFixed(2)} 元/手估算`
        : `该合约按成交额计费，开仓约 ${(perLotCents / 100).toFixed(2)} 元/手、平今约 ${(closePerLot / 100).toFixed(2)} 元/手`)
    }
  } else if (typeof rate === 'number' && rate > 0) {
    // The upstream value is not a usable rate (unit mismatch). Stay honest:
    // use the configured fallback (0 by default) and explain why.
    const fallback = options.fallbackFeePerLotCents
    settle = { ...settle, feePerLotCents: fallback }
    warnings.push(`该合约费率单位异常（上游 ${rate}），手续费${fallback > 0 ? `按 ${(fallback / 100).toFixed(2)} 元/手` : '暂按 0'}估算`)
  }
  return { settle, warnings }
}

export interface FeeOptions {
  offset: FuturesOffset
  qty: number
  /** Lots of the position opened on the current trade date (close only). */
  todayQty?: number
  settle?: SettleInput
  /** Actual or expected fill price; required for ad-valorem fees. */
  price?: number
  /** Contract multiplier; required for ad-valorem fees. */
  multiplier?: number
  settings: FuturesSettings
}

export interface FeeBreakdown {
  feesCents: number
  todayLots: number
  yesterdayLots: number
  source: FeeSource
  warnings: string[]
}

function feeMultiplier(settings: FuturesSettings): number {
  const value = settings.feeMultiplier
  return Number.isFinite(value) && value >= 0 ? value : 1
}

function defaultFee(settings: FuturesSettings): number {
  const value = settings.defaultFeePerLotCents
  return Number.isFinite(value) && value >= 0 ? Math.round(value) : 0
}

function isRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function isFixed(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/** Exchange per-lot fee in cents, with the default fallback and its warning. */
export function openFeePerLot(settle: SettleInput | undefined, settings: FuturesSettings): { feePerLotCents: number; feeRate?: number; source: FeeSource; warning?: string } {
  const exchange = settle?.feePerLotCents
  const rate = settle?.feeRate
  if (isRate(rate)) {
    // Keep the per-lot field as a display/legacy estimate; the rate wins.
    return { feePerLotCents: isFixed(exchange) ? Math.round(exchange) : 0, feeRate: rate, source: 'exchange' }
  }
  if (isFixed(exchange)) {
    return { feePerLotCents: Math.round(exchange), source: 'exchange' }
  }
  const fallback = defaultFee(settings)
  return {
    feePerLotCents: fallback,
    source: 'default',
    warning: `交易所手续费参数缺失，按每手 ${(fallback / 100).toFixed(2)} 元计`,
  }
}

/**
 * Resolve the open and close-today fee modes from live exchange parameters.
 *
 * A close-today leg without its own fee falls back to the open fee: as a rate
 * when the contract is ad valorem, otherwise as the per-lot amount.
 */
export function feeSnapshotFor(settle: SettleInput | undefined, settings: FuturesSettings): FeeSnapshot {
  const open = openFeePerLot(settle, settings)
  const closeRate = isRate(settle?.closeTodayFeeRate) ? settle?.closeTodayFeeRate : undefined
  const closeFixed = isFixed(settle?.closeTodayFeePerLotCents) ? Math.round(settle?.closeTodayFeePerLotCents ?? 0) : undefined
  let closeTodayFeePerLotCents: number
  let closeTodayFeeRate: number | undefined
  if (closeRate !== undefined) {
    closeTodayFeeRate = closeRate
    closeTodayFeePerLotCents = closeFixed ?? open.feePerLotCents
  } else if (closeFixed !== undefined) {
    closeTodayFeePerLotCents = closeFixed
  } else {
    closeTodayFeePerLotCents = open.feePerLotCents
    closeTodayFeeRate = open.feeRate
  }
  return {
    feePerLotCents: open.feePerLotCents,
    closeTodayFeePerLotCents,
    source: open.source,
    ...(open.feeRate === undefined ? {} : { feeRate: open.feeRate }),
    ...(closeTodayFeeRate === undefined ? {} : { closeTodayFeeRate }),
  }
}

/** Snapshot carried by a position; tolerant of legacy records without rates. */
export function feeSnapshotOf(source: {
  feePerLotCents: number
  closeTodayFeePerLotCents: number
  feeSource: FeeSource
  feeRate?: number
  closeTodayFeeRate?: number
}): FeeSnapshot {
  return {
    feePerLotCents: source.feePerLotCents,
    closeTodayFeePerLotCents: source.closeTodayFeePerLotCents,
    source: source.feeSource,
    ...(isRate(source.feeRate) ? { feeRate: source.feeRate } : {}),
    ...(isRate(source.closeTodayFeeRate) ? { closeTodayFeeRate: source.closeTodayFeeRate } : {}),
  }
}

/**
 * Fee snapshot for closing an existing position.
 *
 * Yesterday's lots always use the position's stored snapshot, so live data
 * loss (or a fee change) cannot erase what was captured at open. Today's lots
 * take the live close-today fee when the exchange publishes one; otherwise
 * they keep the position's stored close-today fee.
 */
export function closeFeeSnapshot(
  live: SettleInput | undefined,
  position: FeeSnapshot,
  _settings: FuturesSettings,
): FeeSnapshot {
  const snapshot: FeeSnapshot = {
    feePerLotCents: position.feePerLotCents,
    closeTodayFeePerLotCents: position.closeTodayFeePerLotCents,
    source: position.source,
    ...(position.feeRate === undefined ? {} : { feeRate: position.feeRate }),
    ...(position.closeTodayFeeRate === undefined ? {} : { closeTodayFeeRate: position.closeTodayFeeRate }),
  }
  if (live === undefined) return snapshot
  if (isRate(live.closeTodayFeeRate)) {
    snapshot.closeTodayFeeRate = live.closeTodayFeeRate
    if (isFixed(live.closeTodayFeePerLotCents)) snapshot.closeTodayFeePerLotCents = Math.round(live.closeTodayFeePerLotCents)
    return snapshot
  }
  if (isFixed(live.closeTodayFeePerLotCents)) {
    snapshot.closeTodayFeePerLotCents = Math.round(live.closeTodayFeePerLotCents)
    delete snapshot.closeTodayFeeRate
  }
  return snapshot
}

/**
 * Fee for one fill.
 *
 * A close splits lots between the close-today bucket and yesterday's lots, so
 * a partial close of a position opened today is charged the close-today rate
 * for the today portion and the normal rate for the rest.
 */
export function computeFuturesFees(options: FeeOptions): FeeBreakdown {
  const qty = Math.max(0, Math.round(options.qty))
  const warnings: string[] = []
  const multiplier = feeMultiplier(options.settings)
  const open = openFeePerLot(options.settle, options.settings)
  if (options.offset === 'open') {
    if (open.warning !== undefined) warnings.push(open.warning)
    return {
      feesCents: Math.round(legFeeCents(qty, open.feePerLotCents, open.feeRate, options.price, options.multiplier) * multiplier),
      todayLots: 0,
      yesterdayLots: qty,
      source: open.source,
      warnings,
    }
  }
  if (open.warning !== undefined) warnings.push(open.warning)
  return computeSnapshotFees(
    feeSnapshotFor(options.settle, options.settings),
    options,
    warnings,
  )
}

export interface SnapshotFeeOptions {
  offset: FuturesOffset
  qty: number
  todayQty?: number
  price?: number
  multiplier?: number
  settings: FuturesSettings
}

function legFeeCents(lots: number, perLotCents: number, rate: number | undefined, price: number | undefined, multiplier: number | undefined): number {
  if (lots <= 0) return 0
  if (rate !== undefined && price !== undefined && Number.isFinite(price) && price > 0
    && multiplier !== undefined && Number.isFinite(multiplier) && multiplier > 0) {
    return lots * price * multiplier * 100 * rate
  }
  return lots * perLotCents
}

/** Fee from a stored snapshot, applying ad-valorem rates to the fill's turnover. */
export function computeSnapshotFees(
  snapshot: FeeSnapshot,
  options: SnapshotFeeOptions,
  warnings: string[] = [],
): FeeBreakdown {
  const qty = Math.max(0, Math.round(options.qty))
  const multiplier = feeMultiplier(options.settings)
  if (options.offset === 'open') {
    return {
      feesCents: Math.round(legFeeCents(qty, snapshot.feePerLotCents, snapshot.feeRate, options.price, options.multiplier) * multiplier),
      todayLots: 0,
      yesterdayLots: qty,
      source: snapshot.source,
      warnings,
    }
  }
  const todayQty = Math.max(0, Math.round(options.todayQty ?? 0))
  const todayLots = Math.min(qty, todayQty)
  const yesterdayLots = qty - todayLots
  const raw = legFeeCents(todayLots, snapshot.closeTodayFeePerLotCents, snapshot.closeTodayFeeRate, options.price, options.multiplier)
    + legFeeCents(yesterdayLots, snapshot.feePerLotCents, snapshot.feeRate, options.price, options.multiplier)
  return {
    feesCents: Math.round(raw * multiplier),
    todayLots,
    yesterdayLots,
    source: snapshot.source,
    warnings,
  }
}

/** Fee snapshot stored on a position/order so later data loss cannot change it. */
export interface FeeSnapshot {
  feePerLotCents: number
  closeTodayFeePerLotCents: number
  source: FeeSource
  /** Decimal notional rates when the exchange charges ad valorem. */
  feeRate?: number
  closeTodayFeeRate?: number
}

/** Fee from a stored snapshot; used by tick matching and settlement. */
export function feesFromSnapshot(
  snapshot: FeeSnapshot,
  offset: FuturesOffset,
  qty: number,
  todayQty: number,
  settings: FuturesSettings,
  price?: number,
  multiplier?: number,
): number {
  return computeSnapshotFees(snapshot, { offset, qty, todayQty, price, multiplier, settings }).feesCents
}
