import type { Bar, PriceLimit } from '../contract.js'
import { tradeDateOf } from './calendar.js'
import { profileOf } from './instrument.js'
import { roundPriceTo } from './money.js'

/**
 * Price limit band from the instrument profile.
 *
 * The ratio lives in `core/instrument` so a fund is not forced through the
 * stock board table. Without a previous close the band is unknown, and the
 * caller treats that as "no limit" rather than guessing one.
 */
export function priceLimitFor(symbol: string, name: string | undefined, prevClose: number | undefined): PriceLimit | undefined {
  if (prevClose === undefined || !Number.isFinite(prevClose) || prevClose <= 0) return undefined
  const profile = profileOf(symbol, name)
  const ratio = profile.priceLimitRatio
  // The band follows the instrument's tick: a stock limit is a cent, a fund's
  // is a thousandth. Rounding every band to 0.001 would quietly widen a stock's
  // ceiling by up to half a cent.
  return {
    upper: roundPriceTo(prevClose * (1 + ratio), profile.priceDecimals),
    lower: roundPriceTo(prevClose * (1 - ratio), profile.priceDecimals),
    ratio,
    source: 'prev-close',
  }
}

export function isWithinLimit(price: number, limit: PriceLimit | undefined): boolean {
  if (limit === undefined) return true
  return price >= limit.lower && price <= limit.upper
}

/**
 * Previous close from a daily-bar series.
 *
 * FTShare keeps today's (possibly partial) bar in the series after the open, so
 * only bars before the current trade date qualify. A missing series leaves the
 * limit unknown, which the risk check treats as "no limit" rather than guessing.
 */
export function prevCloseFromBars(bars: readonly Bar[], today: string): number | undefined {
  let previous: number | undefined
  for (const bar of bars) {
    if (tradeDateOf(bar.time) >= today) continue
    if (Number.isFinite(bar.close) && bar.close > 0) previous = bar.close
  }
  return previous
}
