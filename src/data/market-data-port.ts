import type { Bar, DataState, DistributionSignal, MarketListResult, Quote, SymbolHit } from '../contract.js'

export interface QuoteResult {
  state: DataState
  quotes: Quote[]
  notice?: string
  /** Upstream error code, passed through for the banner reason. */
  noticeCode?: string
}

export interface BarsResult {
  state: DataState
  bars: Bar[]
  notice?: string
  /** Upstream error code, passed through for the banner reason. */
  noticeCode?: string
}

/** Names learned for symbols whose ledger record carries none. */
export interface NameLookupResult {
  state: 'ok' | 'failed'
  names: Record<string, string>
  notice?: string
  noticeCode?: string
}

export interface DistributionResult {
  state: DataState
  /** Canonical id → what that instrument paid per share; absent means nothing. */
  signals: Record<string, DistributionSignal>
  /**
   * Symbols for which upstream returned a matching row for this date, even
   * when the payout is zero (factor 1 / no cash dividend). A symbol absent from
   * both `signals` and `published` has no data yet and may still be published
   * later today; a symbol in `published` without a signal is a final "no payout".
   */
  published?: string[]
  notice?: string
  noticeCode?: string
}

export interface FundAccrualRequest {
  symbol: string
  /** Last date already accrued (exclusive); the adapter measures growth after it. */
  fromDate: string
}

export interface FundAccrualSignal {
  /** Decimal growth of the adjusted unit NAV over (fromDate, toDate], e.g. 0.00002778. */
  growth: number
  /** Last NAV date included in that growth, ISO date. */
  navDate: string
}

export interface FundAccrualResult {
  state: DataState
  signals: Record<string, FundAccrualSignal>
  /**
   * Symbols confirmed as money-market funds. Their accrual cursor advances even
   * when the NAV lookup for the day failed, so a missing day is not retried.
   */
  moneyMarket: string[]
  notice?: string
  noticeCode?: string
}

/** Fund metadata classification used only for display hints. */
export interface MoneyMarketLookupResult {
  state: DataState
  /** Symbols confirmed as money-market funds (`fund_type=货币型`). */
  moneyMarket: string[]
  notice?: string
  noticeCode?: string
}

/** The only market-data dependency of the service; tests provide a fake. */
export interface MarketDataPort {
  quotes(symbols: string[]): Promise<QuoteResult>
  /** Daily bars; the last bar may be the current day after the close. */
  dailyBars(symbol: string, limit: number): Promise<BarsResult>
  /** 1-minute bars for one day; defaults to the current trade date. */
  minuteBars(symbol: string, date?: string): Promise<BarsResult>
  search(query: string, limit: number): Promise<SymbolHit[]>
  marketList(input: { board?: string; page?: number; pageSize?: number }): Promise<MarketListResult>
  /** Cash distributions for one trade date; the adapter picks the source per class. */
  distributions(symbols: string[], date: string): Promise<DistributionResult>
  /**
   * Money-market fund growth for each request's (fromDate, toDate] window.
   * The adapter classifies funds; non-money-market symbols are absent from
   * both `signals` and `moneyMarket`.
   */
  fundAccruals(requests: FundAccrualRequest[], toDate: string): Promise<FundAccrualResult>
  /**
   * Optional: classify listed funds as money-market or not. Used for the
   * position hint, never for accrual; a failed lookup is not "not money-market".
   */
  moneyMarketFunds?(symbols: string[]): Promise<MoneyMarketLookupResult>
  /**
   * Optional: today's ex-dividend signals for held funds, for the position
   * hint only. It never feeds the ledger and may say "nothing yet" until the
   * venue publishes the day's factor. Adapters without it leave the hint off.
   */
  exDividendHints?(symbols: string[], date: string): Promise<DistributionResult>
  /**
   * Optional: resolve display names for instruments the ledger does not name.
   * Adapters that cannot answer leave it out rather than returning an error.
   */
  lookupNames?(symbols: readonly string[]): Promise<NameLookupResult>
}
