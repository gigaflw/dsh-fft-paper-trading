import type { PaperSettings, Quote, SessionPhase } from '../contract.js'

export interface FeeBreakdown {
  commissionCents: number
  stampCents: number
  transferCents: number
  totalCents: number
}

export interface FillRecord {
  id: string
  orderId: string
  symbol: string
  name?: string
  side: 'buy' | 'sell'
  price: number
  qty: number
  amountCents: number
  fees: FeeBreakdown
  ts: string
  tradeDate: string
  /** Minute bar close time that supplied the volume, when known. */
  barTs?: string
}

export interface Order {
  id: string
  requestId: string
  symbol: string
  name?: string
  side: 'buy' | 'sell'
  type: 'market' | 'limit'
  qty: number
  limitPrice?: number
  status: 'queued' | 'pending' | 'partially_filled' | 'filled' | 'canceled' | 'rejected' | 'expired'
  reason?: string
  note?: string
  phase?: SessionPhase
  createdAt: string
  updatedAt: string
  filledAt?: string
  fillPrice?: number
  filledQty: number
  remainingQty: number
  avgFillPrice?: number
  fees?: FeeBreakdown
  tradeDate: string
}

export interface Position {
  symbol: string
  name?: string
  qty: number
  /** Shares sellable today. */
  available: number
  /** Total cost basis in cents, fees included. */
  costCents: number
  lastPrice?: number
  lastTs?: string
}

export interface PositionSnapshot {
  symbol: string
  name?: string
  qty: number
  available: number
  costCents: number
  lastPrice?: number
}

/** Where a booked distribution came from; kept for audit, never for pricing. */
export type IncomeSource = 'etf-adj-factor' | 'stock-dividend' | 'fund-nav-accrual' | 'cash-rate'

/** One cash income entry, derived from a ledger event. */
export interface IncomeRecord {
  kind: 'dividend' | 'interest'
  /** Event time, used by the cash-flow view to interleave income with fills. */
  ts: string
  date: string
  amountCents: number
  /** Present for dividends. */
  symbol?: string
  qty?: number
  perShare?: number
  source: IncomeSource
}

export interface DayPoint {
  date: string
  equityCents: number
  cashCents: number
  /** Trade date that becomes current after this close. */
  nextDate?: string
  feesCents?: number
  closePrices?: Record<string, number>
  positions?: PositionSnapshot[]
  gaps?: Record<string, number>
  closeSource?: 'daily' | 'last' | 'missing'
  /** Whether today's distributions were booked; `skipped` means the data was missing. */
  income?: 'ok' | 'skipped'
  /**
   * Money-market fund accrual cursor per symbol: the last fund NAV date that
   * has been accrued through. Optional so old ledgers replay unchanged.
   */
  fundIncomeCursor?: Record<string, string>
  recordedAt?: string
}

export interface DayOpened {
  date: string
  openPrices: Record<string, number>
  prevClose: Record<string, number>
  gaps: Record<string, number>
  /**
   * T+1 mode captured at this open (true = T+1 applies; the legacy field name
   * reads backwards). `AccountState.t1Enabled` copies it on replay.
   */
  t1Unlocked: boolean
  recordedAt: string
}

export interface CashFlowRecord {
  ts: string
  type: 'deposit' | 'withdraw'
  amountCents: number
  tradeDate: string
}

export interface AccountState {
  accountId: string
  version: number
  ledgerVersion: number
  initialCashCents: number
  cashCents: number
  settings: PaperSettings
  /**
   * T+1 mode in force for the current trading day. `settings.enableT1` is what
   * the user configured; this is the value captured at the last `day.opened`,
   * so a mid-day edit takes effect at the next open, not on the spot.
   */
  t1Enabled: boolean
  positions: Record<string, Position>
  orders: Record<string, Order>
  fills: FillRecord[]
  /** Deposits and withdrawals after the account opened, oldest first. */
  cashFlows: CashFlowRecord[]
  /** Dividends and interest, oldest first. Not part of `cashFlows`: these are P&L. */
  income: IncomeRecord[]
  tradeDate: string
  /** Last date whose day.opened event was applied. */
  lastOpenedDate: string
  blocked: boolean
  /** Reason recorded by the last `ledger.violation`; survives replay. */
  blockedReason?: string
  lastSeq: number
  createdAt: string
  dayEquity: DayPoint[]
  /** Gaps recorded at the latest open, carried into the close snapshot. */
  gaps: Record<string, number>
}

export type LedgerEvent =
  | {
      seq: number
      id: string
      ts: string
      type: 'account.opened'
      payload: { accountId: string; settings: PaperSettings; initialCashCents: number; tradeDate: string; ledgerVersion?: number }
    }
  | {
      seq: number
      id: string
      ts: string
      type: 'account.reset'
      payload: { settings: PaperSettings; initialCashCents: number; tradeDate: string; reason: string }
    }
  | {
      seq: number
      id: string
      ts: string
      type: 'account.settings'
      payload: { settings: PaperSettings }
    }
  | { seq: number; id: string; ts: string; type: 'order.submitted'; payload: { order: Order; quote: Quote; phase?: SessionPhase } }
  | { seq: number; id: string; ts: string; type: 'order.partially_filled'; payload: { orderId: string; fill: FillRecord } }
  | { seq: number; id: string; ts: string; type: 'order.filled'; payload: { orderId: string; fill: FillRecord } }
  | { seq: number; id: string; ts: string; type: 'order.rejected'; payload: { order: Order; reason: string } }
  | { seq: number; id: string; ts: string; type: 'order.canceled'; payload: { orderId: string; reason: string; at: string } }
  | { seq: number; id: string; ts: string; type: 'order.released'; payload: { orderId: string; at: string } }
  | { seq: number; id: string; ts: string; type: 'day.pre_opened'; payload: { date: string; at: string } }
  | { seq: number; id: string; ts: string; type: 'day.opened'; payload: DayOpened }
  | { seq: number; id: string; ts: string; type: 'day.closed'; payload: DayPoint }
  | { seq: number; id: string; ts: string; type: 'cash.deposit'; payload: { amountCents: number; tradeDate: string } }
  | { seq: number; id: string; ts: string; type: 'cash.withdraw'; payload: { amountCents: number; tradeDate: string } }
  | {
      seq: number
      id: string
      ts: string
      type: 'cash.dividend'
      payload: {
        date: string
        symbol: string
        qty: number
        /** Cash per share in yuan, as reported by the data source. */
        perShare: number
        amountCents: number
        source: IncomeSource
      }
    }
  | {
      seq: number
      id: string
      ts: string
      type: 'cash.interest'
      payload: { date: string; amountCents: number; annualRate: number; days: number }
    }
  | { seq: number; id: string; ts: string; type: 'ledger.violation'; payload: { check: string; expected: string; actual: string } }
  | { seq: number; id: string; ts: string; type: 'ledger.repaired'; payload: { dropped: number; issues?: string[] } }
  | { seq: number; id: string; ts: string; type: 'ledger.migrated'; payload: { from: number; to: number } }
