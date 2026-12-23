/**
 * Cross-plane contract, common stock-domain shapes.
 * @module @dsh-ft/dsh-fft-paper-trading/contract/common
 */

/**
 * Cross-plane contract for the paper-trading plugin.
 *
 * Browser half and host half compile against these shapes; this module must stay
 * free of runtime dependencies so both sides can import it as types.
 * @module @dsh-ft/dsh-fft-paper-trading/contract
 */

/** Exact Fetch route used by the browser half. */
export const PAPER_ROUTE = '/api/ft-paper-trading' as const
/** Request body cap; the route rejects anything larger before parsing. */
export const PAPER_MAX_BODY_BYTES = 256 * 1024
/**
 * Ledger schema version. v4 stores every security as its canonical
 * `code.exchange` id; v5 added income events; v6 adds `account.settings`.
 * Older ledgers migrate one adjacent version at a time; a newer one locks.
 */
export const PAPER_LEDGER_VERSION = 6

export type Side = 'buy' | 'sell'
/** Share unit printed next to a quantity: stocks are 股, exchange-traded funds are 份. */
export type ShareUnit = '股' | '份'
/** Display decimals for a price: stocks quote to 0.01, exchange-traded funds to 0.001. */
export type PriceDecimals = 2 | 3

/**
 * What the market data source reported about one symbol's distribution on one
 * trade date.
 *
 * A stock dividend arrives as a cash amount per share; an exchange-traded fund
 * arrives as its adjustment factor, because the ex-rights ratio is the only
 * exact statement of what it paid. `core/income` turns either into cash.
 */
export type DistributionSignal = { perShare: number } | { factor: number }
export type OrderType = 'market' | 'limit'
export type OrderStatus = 'queued' | 'pending' | 'partially_filled' | 'filled' | 'canceled' | 'rejected' | 'expired'
export type DataState = 'ok' | 'stale' | 'denied' | 'failed'
export type Period = '7d' | '30d' | 'all'

/** Trading phase in Asia/Shanghai; the session table lives in core/session.ts. */
export type SessionPhase =
  | 'pre_open'
  | 'continuous_am'
  | 'lunch'
  | 'continuous_pm'
  | 'auction_close'
  | 'closed'

export interface PaperSettings {
  /** Starting cash in cents. */
  initialCashCents: number
  commissionRate: number
  minCommissionCents: number
  stampDutyRate: number
  transferFeeRate: number
  enableT1: boolean
  maxOrderNotionalCents: number
  /** Annual interest paid on idle cash, as a decimal (0.017 = 1.7%). 0 turns it off. */
  cashAnnualRate: number
}

/** Editable settings: the starting cash is fixed by open/reset and never patched. */
export type PaperSettingsDefaults = Omit<PaperSettings, 'initialCashCents'>
export type PaperSettingsPatch = Partial<PaperSettingsDefaults>

export const DEFAULT_SETTINGS_DEFAULTS: PaperSettingsDefaults = {
  commissionRate: 0.00025,
  minCommissionCents: 500,
  stampDutyRate: 0.0005,
  transferFeeRate: 0.00001,
  enableT1: true,
  maxOrderNotionalCents: 0,
  // Off by default: a paper account that silently grows cash would make every
  // buy/sell comparison wrong for users who never asked for interest.
  cashAnnualRate: 0,
}

export const DEFAULT_SETTINGS: PaperSettings = {
  // 100 万，A 股模拟盘的常规默认值：1 手贵州茅台（约 14.5 万）也能买，
  // 10 万会让新账户连一手高价股都下不了单。
  initialCashCents: 100_000_000,
  ...DEFAULT_SETTINGS_DEFAULTS,
}

export interface Quote {
  /** Canonical id, e.g. `000001.SZ`. */
  symbol: string
  name?: string
  last: number
  prevClose?: number
  /** Market time of the quote/bar; null means it cannot fill. */
  marketTs?: string | null
  /** Fetch time, for latency display only. */
  fetchedAt?: string
  st?: boolean
  status?: string
  source?: string
  /** Display decimals for this instrument's price; absent means 2. */
  priceDecimals?: PriceDecimals
}

export interface Bar {
  time: string
  open: number
  high: number
  low: number
  close: number
  volume?: number
}

export interface OrderDraft {
  /** Canonical id, e.g. `000001.SZ`. */
  symbol: string
  side: Side
  type: OrderType
  qty: number
  limitPrice?: number
  /** Manual fallback when no quote is available (market orders only). */
  price?: number
  /** Optional journal note shown in the review view. */
  note?: string
}

export interface OrderView {
  id: string
  requestId: string
  /** Canonical id, e.g. `000001.SZ`. */
  symbol: string
  name?: string
  side: Side
  type: OrderType
  qty: number
  limitPrice?: number
  status: OrderStatus
  reason?: string
  note?: string
  createdAt: string
  updatedAt: string
  filledAt?: string
  fillPrice?: number
  filledQty?: number
  remainingQty?: number
  avgFillPrice?: number
  amountCents?: number
  feesCents?: number
  unit: ShareUnit
  priceDecimals: PriceDecimals
}

export interface FillView {
  id: string
  orderId: string
  /** Canonical id, e.g. `000001.SZ`. */
  symbol: string
  name?: string
  side: Side
  price: number
  qty: number
  amountCents: number
  feesCents: number
  ts: string
  tradeDate: string
  unit: ShareUnit
  priceDecimals: PriceDecimals
}

export interface PositionView {
  /** Canonical id, e.g. `000001.SZ`. */
  symbol: string
  name?: string
  qty: number
  available: number
  avgCost: number
  lastPrice?: number
  /** Market value in cents: quantity × last price (falls back to cost without a quote). */
  marketValueCents?: number
  /** Floating P&L of the price move alone, in cents; buy fees are in cost. */
  unrealizedPnlCents?: number
  unrealizedPnlPct?: number
  /** Cash dividends booked to cash during the current holding cycle, in cents. */
  bookedDividendCents?: number
  /** Confirmed cash dividends for today's ex-date that the ledger has not booked yet, in cents. */
  receivableDividendCents?: number
  /** Floating P&L including booked cash dividends and outstanding receivables, in cents. */
  inclusivePnlCents?: number
  inclusivePnlPct?: number
  /** Classified as a money-market fund; its yield accrues to cash, not cost. */
  moneyMarket?: boolean
  /** The fund went ex-dividend on this trade date; the price drop is the payout. */
  exDividend?: ExDividendHint
  unit: ShareUnit
  priceDecimals: PriceDecimals
}

/** Display-only facts for a fund that is trading ex-dividend today. */
export interface ExDividendHint {
  /** Trade date on which the fund trades without the distribution. */
  date: string
  /** Cash per share estimated from the adjustment factor, in yuan. */
  perShare: number
  /** Shares held at the previous close, which are the entitled ones. */
  qty: number
  /** Cash the position is owed, in cents. */
  amountCents: number
}

export interface AccountView {
  accountId: string
  currency: 'CNY'
  initialCash: number
  cash: number
  marketValue: number
  /** Confirmed cash dividends receivable but not yet booked, in yuan. Display asset only. */
  dividendReceivable: number
  /** Total assets in yuan: cash + market value + dividend receivable. */
  equity: number
  pnl: number
  pnlPct: number
  todayPnl: number
  /** Deposits minus withdrawals after the account opened, in yuan. */
  netCashFlow: number
  tradeDate: string
  blocked: boolean
  /** Why the account is locked, copied from the last `ledger.violation`. */
  blockedReason?: string
  /** Absolute path of `events.jsonl`, so a locked account can be repaired. */
  ledgerPath?: string
  positions: PositionView[]
  settings: PaperSettings
}

export const DEFAULT_ACCOUNT_ID = 'default'
