/**
 * Portfolio analysis views: account-level performance and per-holding returns.
 *
 * Rates and weights are decimals (0.0123 = 1.23%); money is in cents.
 * Annualized figures extrapolate a short live history and are informative
 * only; they are `null` until the account is at least one calendar day old.
 * @module @dsh-ft/dsh-fft-paper-trading/contract/analytics
 */

/** One point of the account's equity series used for performance math. */
export interface EquityObservation {
  date: string
  equityCents: number
}

/**
 * Flow-neutral performance over a live equity series.
 *
 * Returns are time-weighted: external deposits/withdrawals are removed from
 * each day's result (treated as end-of-day flows, the granularity of the
 * ledger's daily snapshots). The same growth index is used for drawdown, so a
 * deposit cannot read as a gain or a withdrawal as a loss.
 */
export interface PortfolioPerformanceView {
  /** First trade date in the series. */
  startDate: string
  /** Current trade date (live mark, not the last close). */
  asOf: string
  /** Calendar days since `startDate`; 0 on the opening day. */
  days: number
  /** Number of daily observations including the live point. */
  observations: number
  /** Time-weighted cumulative return since inception. */
  totalReturnPct: number
  /** `(1 + totalReturnPct)^(365 / days) - 1`; null while days < 1. */
  annualizedReturnPct: number | null
  /** Today's equity change excluding today's external flows, over yesterday's equity. */
  todayReturnPct: number | null
  /** Today's P&L in cents, excluding external flows. */
  todayPnlCents: number
  /** Largest peak-to-trough decline of the time-weighted growth index. */
  maxDrawdownPct: number
  /** Decline from the peak to the current live value of the growth index. */
  currentDrawdownPct: number
}

/** One stock holding's contribution and return. */
export interface StockHoldingAnalysis {
  symbol: string
  name?: string
  qty: number
  available: number
  avgCost: number
  lastPrice?: number
  priceDecimals: number
  /** Cost basis in cents, buy fees included. */
  costCents: number
  marketValueCents: number
  /** Market value / total equity. */
  weightPct: number
  /** Price-only floating P&L in cents (dividends excluded). */
  pricePnlCents: number
  /** Floating P&L including booked and receivable dividends, in cents. */
  pnlCents: number
  /** Price-only floating return on cost. */
  priceReturnPct: number
  /** Inclusive floating return on cost: `pnlCents / costCents`. */
  returnPct: number
  /** Inclusive P&L / net invested capital; sums to the account's holding contribution. */
  contributionPct: number
  /** First fill of the current holding cycle (flat → long). */
  openedAt?: string
  /** Calendar days since `openedAt`'s trade date; 0 when unknown or opened today. */
  holdingDays: number
  unit: string
  moneyMarket?: boolean
}

/** Stock portfolio analysis: overall returns plus per-holding returns. */
export interface StockAnalysisView extends PortfolioPerformanceView {
  currency: 'CNY'
  equityCents: number
  cashCents: number
  /** Initial capital plus net external cash flow. */
  investedCents: number
  netCashFlowCents: number
  /** `equityCents - investedCents`. */
  pnlCents: number
  /** Sum of price-only floating P&L of current holdings. */
  pricePnlCents: number
  /** Sum of inclusive floating P&L of current holdings. */
  inclusivePnlCents: number
  /** Closed-lot realised P&L, net of fees. */
  realizedPnlCents: number
  /** Booked dividends and interest plus receivable dividends. */
  incomeCents: number
  /** Receivable cash dividends included in `incomeCents` and equity. */
  receivableCents: number
  /** Transaction fees paid (already embedded in cost and realised P&L). */
  feeCents: number
  positionValueCents: number
  cashPct: number
  positionPct: number
  holdingCount: number
  topHoldingWeightPct: number
  holdings: StockHoldingAnalysis[]
}
