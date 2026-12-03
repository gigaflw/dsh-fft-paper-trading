/**
 * Money helpers.
 *
 * Amounts are integer cents. Prices are kept at **0.001** — the finest tick in
 * the market (ETF prices move in thousandths) — so one rounding rule serves
 * every instrument. Stocks only ever quote to 0.01, which is a subset; the UI
 * decides how many decimals to print from the instrument profile.
 */

export function roundPrice(price: number): number {
  if (!Number.isFinite(price)) return 0
  return Math.round(price * 1000) / 1000
}

/** Round to an instrument's tick: stocks trade in 0.01, funds in 0.001. */
export function roundPriceTo(price: number, decimals: 2 | 3): number {
  if (!Number.isFinite(price)) return 0
  const scale = decimals === 3 ? 1000 : 100
  return Math.round(price * scale) / scale
}

export function amountCents(price: number, qty: number): number {
  return Math.round(roundPrice(price) * qty * 100)
}
