/**
 * Income accrual: how much cash a holding paid out on one trade date.
 *
 * Dividends are discrete events, not "total return minus price return". Live
 * probing showed the ETF backward-adjusted series drifts against the raw series
 * by 0.05%-0.3% a day, so a daily difference would book data noise as income.
 * Instead the data source reports either a per-share cash amount or a
 * distribution factor whose step happens exactly on the ex-date.
 *
 * Pure: no IO, no clock, no instrument class. Stocks and funds reach this
 * module through the same shape because the adapter normalises them first.
 *
 * @module @dsh-ft/dsh-fft-paper-trading/core/income
 */

import type { DistributionSignal } from '../contract.js'

/**
 * Cash per share for one trade date.
 *
 * The factor is the exchange's ex-rights ratio: the ex-price is the previous
 * close minus the cash dividend, so `previous × (1 − 1/factor)` recovers the
 * dividend exactly. Anything at or below 1 is "no distribution", never a
 * negative payout.
 */
export function distributionPerShare(signal: DistributionSignal, previousClose: number): number {
  if ('perShare' in signal) {
    return Number.isFinite(signal.perShare) && signal.perShare > 0 ? signal.perShare : 0
  }
  const factor = signal.factor
  if (!Number.isFinite(factor) || factor <= 1) return 0
  if (!Number.isFinite(previousClose) || previousClose <= 0) return 0
  return previousClose * (1 - 1 / factor)
}

/**
 * Per-share income from a total-return growth rate over a period.
 *
 * Money-market funds accrue daily and convert the return into shares; the sim
 * keeps the share count fixed and credits the growth as cash. Growth is a
 * decimal fraction (0.00002778, not 0.002778).
 */
export function accrualPerShare(growth: number, previousClose: number): number {
  if (!Number.isFinite(growth) || growth <= 0) return 0
  if (!Number.isFinite(previousClose) || previousClose <= 0) return 0
  return previousClose * growth
}

/** Whole cents a holding received; never negative, never sub-cent. */
export function dividendCents(qty: number, perShare: number): number {
  if (!Number.isInteger(qty) || qty <= 0) return 0
  if (!Number.isFinite(perShare) || perShare <= 0) return 0
  return Math.max(0, Math.round(qty * perShare * 100))
}

/**
 * Interest on idle cash for `days` calendar days at an annual rate.
 *
 * Balance and rate are both non-negative by construction; a zero rate is the
 * default and yields no event at all.
 */
export function interestCents(cashCents: number, annualRate: number, days: number): number {
  if (!Number.isFinite(cashCents) || cashCents <= 0) return 0
  if (!Number.isFinite(annualRate) || annualRate <= 0) return 0
  if (!Number.isInteger(days) || days <= 0) return 0
  return Math.max(0, Math.round((cashCents * annualRate * days) / 365))
}
