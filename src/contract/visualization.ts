/**
 * Stock visualization-board data: one payload for the holdings rail and every
 * chart in the curated library. Rates are decimals; money is in cents.
 *
 * Everything here comes from the ledger (fills, income, daily snapshots) plus
 * the live account view. The only optional external input is the benchmark
 * series; when its market data is unavailable the chart simply omits it.
 * @module @dsh-ft/dsh-fft-paper-trading/contract/visualization
 */

import type { StockAnalysisView } from './analytics.js'

/** One point of the account's flow-adjusted growth curve. */
export interface NavPoint {
  date: string
  equityCents: number
  /** Time-weighted daily return; null when the previous equity is unknown. */
  dailyReturn: number | null
  /** Growth index, 1 at inception. */
  index: number
  totalReturn: number
  /** Underwater drawdown from the running peak of `index`; 0 at a high. */
  drawdown: number
}

/** A real market series aligned to the account's observation dates. */
export interface BenchmarkView {
  symbol: string
  name: string
  /** Growth index: normalized to the account's first observation when history covers it, otherwise cropped to the first common date and pinned to the portfolio index there. */
  points: Array<{ date: string; index: number }>
}

/** One symbol's total contribution to account P&L, including closed cycles and income. */
export interface SymbolAttribution {
  symbol: string
  name?: string
  pnlCents: number
  /** Current open market value; 0 once the symbol is flat. */
  marketValueCents: number
  /** True when the symbol has no open position. */
  closed: boolean
}

export interface AttributionView {
  items: SymbolAttribution[]
  /** Small residual such as receivable dividends or unallocated interest. */
  otherCents: number
}

/** One historical (or live) portfolio weight snapshot; weights sum to about 1. */
export interface WeightPoint {
  date: string
  /** Symbol → weight; `CASH` is cash / equity and `RECEIVABLE` is receivable dividends / equity. */
  weights: Record<string, number>
}

export interface TradeActionView {
  symbol: string
  name?: string
  side: 'buy' | 'sell'
  qty: number
  /** Share/contract unit from the instrument profile, e.g. 股/份. */
  unit: string
  price: number
  amountCents: number
  feesCents: number
  note?: string
}

/** All fills of one trade date, grouped into one decision batch. */
export interface TradeDayView {
  date: string
  buyCents: number
  sellCents: number
  count: number
  actions: TradeActionView[]
}

/** Pairwise return correlation of the current holdings from ledger closes. */
export interface CorrelationView {
  available: boolean
  symbols: string[]
  names: Record<string, string>
  /** Pearson coefficients (diagonal 1); null entries when the pair lacks history or has zero variance. */
  matrix: Array<Array<number | null>>
  /** Shortest pairwise return sample used by the matrix. */
  observations: number
  requiredObservations: number
  /** Why the matrix cannot be shown yet. */
  reason?: 'too_few_symbols' | 'insufficient_history' | 'no_prices'
}

/** Everything the stock visualization board needs in one RPC response. */
export interface StockBoardView extends StockAnalysisView {
  series: NavPoint[]
  benchmark: BenchmarkView | null
  benchmarkNotice?: string
  attribution: AttributionView
  weightHistory: WeightPoint[]
  /** Names learned from holdings, fills and income; used by historical charts. */
  symbolNames: Record<string, string>
  tradeDays: TradeDayView[]
  correlation: CorrelationView
}
