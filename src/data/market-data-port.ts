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
   * Optional: resolve display names for instruments the ledger does not name.
   * Adapters that cannot answer leave it out rather than returning an error.
   */
  lookupNames?(symbols: readonly string[]): Promise<NameLookupResult>
}
