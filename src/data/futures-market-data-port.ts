import type { FuturesDataState, FuturesExchange } from '../futures-contract.js'

/** Static contract terms as returned by the index; no limits/settlement yet. */
export interface FuturesContractMeta {
  /** Market-data suffix form, e.g. `RB2611.SHFE`. */
  symbol: string
  name?: string
  /** Product code, e.g. `rb`. */
  product: string
  exchange: FuturesExchange
  multiplier: number
  tickSize: number
  marginRate?: number
  tradeHours?: string
  /** Last trading day, `YYYY-MM-DD`. */
  deListDate?: string
  volume?: number
  openInterest?: number
}

export interface FuturesRawQuote {
  symbol: string
  last: number
  preSettlement?: number
  volume?: number
  openInterest?: number
  /** Market time of the last minute bar. */
  marketTs?: string
  /** Trade date the quote belongs to, `YYYY-MM-DD`. */
  tradeDate?: string
}

export interface FuturesRawLimit {
  symbol: string
  upper: number
  lower: number
  marginRate?: number
  source: 'limit' | 'minutes'
}

export interface FuturesRawSettle {
  symbol: string
  settle?: number
  longMarginRate?: number
  /** Exchange fee per lot, in cents. */
  feePerLotCents?: number
  /** Close-today fee per lot, in cents. */
  closeTodayFeePerLotCents?: number
  /**
   * Ad-valorem exchange fee (`trading_fee_rate`). Published as a per-mille
   * number by some exchanges (RB `0.1` means 0.1‰). When the per-lot value is
   * missing or zero, the service normalizes it to a decimal fraction and the
   * engine applies it to the actual fill's turnover.
   */
  feeRate?: number
  /**
   * Close-today ad-valorem fee (`offset_today_fee` on an ad-valorem
   * exchange). Set instead of `closeTodayFeePerLotCents` so the service can
   * normalize it with the same unit as `feeRate`.
   */
  closeTodayFeeRate?: number
}

export interface FuturesRawClose {
  symbol: string
  close: number
  tradeDate: string
  source: 'daily' | 'minutes' | 'quote'
}

export interface FuturesDataResult<T> {
  state: FuturesDataState
  value?: T
  notice?: string
  /** Upstream error code, passed through for the banner reason. */
  noticeCode?: string
}

/** Historical daily bar used by optional research charts (M1/M2). */
export interface FuturesRawDailyBar {
  symbol: string
  date: string
  close: number
  volume?: number
  openInterest?: number
}

/**
 * The only futures-market dependency of the service. Tests provide a fake, the
 * host injects the FTShare adapter, and everything degrades to `failed` when
 * the optional `ftshareData` service is absent.
 */
export interface FuturesMarketDataPort {
  /** Full contract index (NIB/CFFEX already excluded), cached per trade date. */
  contracts(refresh?: boolean): Promise<FuturesDataResult<FuturesContractMeta[]>>
  /** Latest price and the attributes minutes carry (pre-settlement, OI). */
  quotes(symbols: readonly string[]): Promise<FuturesDataResult<FuturesRawQuote[]>>
  /** Up/down limits and the daily margin ratio. */
  limits(symbols: readonly string[]): Promise<FuturesDataResult<FuturesRawLimit[]>>
  /**
   * Settlement parameters: margins and per-lot fees. `tradeDate` is the
   * account's current trade date (`YYYY-MM-DD`); the latest session published
   * on or before it is used, because the current day's table only appears
   * after settlement.
   */
  settle(symbols: readonly string[], tradeDate?: string): Promise<FuturesDataResult<FuturesRawSettle[]>>
  /** Close price for the mark-to-market snapshot. */
  closes(symbols: readonly string[], date?: string): Promise<FuturesDataResult<FuturesRawClose[]>>
  /** Optional historical daily bars for research charts; omitted by simple test fakes. */
  dailyBars?(symbol: string, limit?: number): Promise<FuturesDataResult<FuturesRawDailyBar[]>>
  /**
   * Optional shared-market capabilities. The production hub implements all of
   * them; a bare transport fake may omit them and the service falls back to its
   * legacy single-account composition (used by isolated unit tests).
   */
  opens?(symbols: readonly string[], date: string): Promise<FuturesDataResult<FuturesRawQuote[]>>
  /** The hub owns close fallback and freezes final opening/closing prices. */
  readonly resolvesCloses?: boolean
  /** The hub owns the shared contract index and its failure backoff. */
  readonly ownsMarketState?: boolean
}
