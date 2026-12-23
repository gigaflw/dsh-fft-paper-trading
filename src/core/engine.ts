import type { PaperSettings, Quote, SessionPhase } from '../contract.js'
import { PAPER_LEDGER_VERSION } from '../contract.js'
import type { AccountState, DayOpened, DayPoint, FillRecord, IncomeSource, LedgerEvent, Order, PositionSnapshot } from './types.js'
import { tradeDateOf } from './calendar.js'
import { amountCents } from './money.js'
import { computeFees } from './fees.js'
import { profileOf } from './instrument.js'
import { decideFill } from './matching.js'
import { checkOrder } from './risk.js'
import { applyEvent } from './ledger.js'
import { normalizeSettings } from './settings.js'
import { dividendCents, interestCents } from './income.js'

export interface EngineResult {
  events: LedgerEvent[]
  state: AccountState
  order?: Order
}

function clone(state: AccountState): AccountState {
  return structuredClone(state)
}

type EventSpec = { type: LedgerEvent['type']; payload: unknown }

/** Append one event with the next sequence number and fold it into `state`. */
function append(state: AccountState, events: LedgerEvent[], spec: EventSpec, ts: string): LedgerEvent {
  const seq = state.lastSeq + 1
  const event = { seq, id: `evt-${seq}`, ts, type: spec.type, payload: spec.payload } as LedgerEvent
  events.push(event)
  applyEvent(state, event)
  return event
}

export function openAccount(
  state: AccountState,
  settings: PaperSettings,
  tradeDate: string,
  ts: string,
  accountId: string,
): EngineResult {
  const working = clone(state)
  const events: LedgerEvent[] = []
  const normalized = normalizeSettings(settings)
  append(working, events, {
    type: 'account.opened',
    payload: { accountId, settings: normalized, initialCashCents: normalized.initialCashCents, tradeDate, ledgerVersion: PAPER_LEDGER_VERSION },
  }, ts)
  return { events, state: working }
}

export function resetAccount(
  state: AccountState,
  settings: PaperSettings,
  tradeDate: string,
  ts: string,
  reason: string,
): EngineResult {
  const working = clone(state)
  const events: LedgerEvent[] = []
  const normalized = normalizeSettings(settings)
  append(working, events, {
    type: 'account.reset',
    payload: { settings: normalized, initialCashCents: normalized.initialCashCents, tradeDate, reason },
  }, ts)
  return { events, state: working }
}

/**
 * Replace the account's fee and rule settings.
 *
 * The change is a ledger event, not a mutation of the persisted file: replay
 * must apply it in order so a later T+1 day or interest close uses the rules it
 * actually ran with.
 */
export function updateSettings(state: AccountState, settings: PaperSettings, ts: string): EngineResult {
  const working = clone(state)
  const events: LedgerEvent[] = []
  append(working, events, { type: 'account.settings', payload: { settings: normalizeSettings(settings) } }, ts)
  return { events, state: working }
}

/** One fill takes the whole remaining quantity: M2 never partially fills. */
export function fillQty(order: Order): number {
  const remaining = order.remainingQty
  return Number.isFinite(remaining) && remaining > 0 ? remaining : 0
}

/**
 * Move cash in (`deposit`) or out (`withdraw`) without touching positions.
 *
 * The amount is validated here rather than only in the service: it lands in the
 * ledger, where a zero, negative or fractional cent value would break replay.
 * A withdrawal larger than the free cash is a caller bug (the service checks it
 * inside the same transaction), so it throws instead of booking a negative cash.
 */
export function depositCash(state: AccountState, amountCents: number, ts: string): EngineResult {
  assertCashAmount(amountCents)
  const working = clone(state)
  const events: LedgerEvent[] = []
  append(working, events, { type: 'cash.deposit', payload: { amountCents, tradeDate: working.tradeDate } }, ts)
  return { events, state: working }
}

export function withdrawCash(state: AccountState, amountCents: number, ts: string): EngineResult {
  assertCashAmount(amountCents)
  if (amountCents > state.cashCents) throw new Error(`withdraw ${amountCents} exceeds cash ${state.cashCents}`)
  const working = clone(state)
  const events: LedgerEvent[] = []
  append(working, events, { type: 'cash.withdraw', payload: { amountCents, tradeDate: working.tradeDate } }, ts)
  return { events, state: working }
}

function assertCashAmount(amountCents: number): void {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new Error(`cash amount must be a positive integer of cents, got ${String(amountCents)}`)
  }
}

function makeFill(
  state: AccountState,
  order: Order,
  price: number,
  qty: number,
  ts: string,
  settings: PaperSettings,
): FillRecord {
  const amount = amountCents(price, qty)
  const index = state.fills.filter(item => item.orderId === order.id).length + 1
  return {
    id: `fill-${order.id}-${index}`,
    orderId: order.id,
    symbol: order.symbol,
    name: order.name,
    side: order.side,
    price,
    qty,
    amountCents: amount,
    fees: computeFees(amount, order.side, settings, profileOf(order.symbol).feeClass),
    ts,
    tradeDate: tradeDateOf(ts),
  }
}

export interface SubmitOptions {
  /** Whether the current phase allows continuous matching. */
  matchable: boolean
  phase?: SessionPhase
}

/**
 * Submit one order. Risk runs before any event is written; a rejection is still
 * a ledger event. Orders accepted outside the matching phase are `queued` and
 * never fill until a later tick.
 */
export function submit(
  state: AccountState,
  draft: {
    symbol: string
    side: 'buy' | 'sell'
    type: 'market' | 'limit'
    qty: number
    limitPrice?: number
    price?: number
    name?: string
    note?: string
    tradeDate?: string
  },
  quote: Quote | null,
  requestId: string,
  ts: string,
  options: SubmitOptions = { matchable: true },
): EngineResult {
  const working = clone(state)
  const events: LedgerEvent[] = []
  const tradeDate = draft.tradeDate ?? tradeDateOf(ts)
  const order: Order = {
    id: `ord-${tradeDate}-${state.lastSeq + 1}`,
    requestId,
    symbol: draft.symbol.trim(),
    name: draft.name ?? quote?.name,
    side: draft.side,
    type: draft.type,
    qty: draft.qty,
    limitPrice: draft.limitPrice,
    status: options.matchable ? 'pending' : 'queued',
    note: draft.note,
    phase: options.phase,
    createdAt: ts,
    updatedAt: ts,
    filledQty: 0,
    remainingQty: draft.qty,
    tradeDate,
  }
  const risk = checkOrder(working, draft, quote, working.settings, tradeDate)
  if (!risk.ok) {
    const rejected: Order = { ...order, status: 'rejected', reason: `${risk.code}: ${risk.message}` }
    append(working, events, {
      type: 'order.rejected',
      payload: { order: rejected, reason: `${risk.code}: ${risk.message}` },
    }, ts)
    return { events, state: working, order: working.orders[rejected.id] }
  }
  append(working, events, { type: 'order.submitted', payload: { order, quote: quote ?? { ...emptyQuote(draft.symbol) }, phase: options.phase } }, ts)
  if (options.matchable && quote !== null) {
    const decision = decideFill(order, quote)
    if (decision.fill && decision.price !== undefined) {
      const qty = fillQty(order)
      if (qty > 0) {
        append(working, events, {
          type: 'order.filled',
          payload: { orderId: order.id, fill: makeFill(working, order, decision.price, qty, ts, working.settings) },
        }, ts)
      }
    }
  }
  return { events, state: working, order: working.orders[order.id] }
}

function emptyQuote(symbol: string): Quote {
  return { symbol, last: 0, marketTs: null }
}

export function cancelOrder(state: AccountState, orderId: string, ts: string): EngineResult {
  const order = state.orders[orderId]
  if (order === undefined) return { events: [], state, order: undefined }
  if (order.status !== 'pending' && order.status !== 'queued' && order.status !== 'partially_filled') {
    return { events: [], state, order }
  }
  const working = clone(state)
  const events: LedgerEvent[] = []
  append(working, events, { type: 'order.canceled', payload: { orderId, reason: 'user', at: ts } }, ts)
  return { events, state: working, order: working.orders[orderId] }
}

export interface TickResult extends EngineResult {
  filled: Order[]
  expired: Order[]
  notices: string[]
}

/** Match resting orders against a fresh quote. Day expiry is handled by closeDay. */
export function tick(
  state: AccountState,
  quotes: Quote[],
  ts: string,
): TickResult {
  const working = clone(state)
  const events: LedgerEvent[] = []
  const filled: Order[] = []
  const expired: Order[] = []
  const notices: string[] = []
  const quoteMap = new Map(quotes.map(quote => [quote.symbol, quote]))

  for (const quote of quotes) {
    const position = working.positions[quote.symbol]
    if (position !== undefined) {
      position.lastPrice = quote.last
      position.lastTs = quote.marketTs ?? ts
    }
  }

  for (const order of Object.values(working.orders)) {
    if (order.status !== 'pending' && order.status !== 'partially_filled') continue
    const quote = quoteMap.get(order.symbol)
    if (quote === undefined) continue
    const decision = decideFill(order, quote)
    if (!decision.fill || decision.price === undefined) continue
    if (order.side === 'buy') {
      const amount = amountCents(decision.price, order.remainingQty)
      const fees = computeFees(amount, 'buy', working.settings, profileOf(order.symbol).feeClass)
      if (working.cashCents < amount + fees.totalCents) {
        append(working, events, { type: 'order.canceled', payload: { orderId: order.id, reason: 'insufficient_cash', at: ts } }, ts)
        notices.push(`${order.symbol} 挂单因资金不足取消`)
        continue
      }
    } else {
      const position = working.positions[order.symbol]
      if (position === undefined || position.available < order.remainingQty) {
        append(working, events, { type: 'order.canceled', payload: { orderId: order.id, reason: 'insufficient_position', at: ts } }, ts)
        notices.push(`${order.symbol} 挂单因可卖不足取消`)
        continue
      }
    }
    const qty = fillQty(order)
    if (qty <= 0) continue
    append(working, events, {
      type: 'order.filled',
      payload: { orderId: order.id, fill: makeFill(working, order, decision.price, qty, ts, working.settings) },
    }, ts)
    filled.push(working.orders[order.id])
  }

  return { events, state: working, filled, expired, notices }
}

/** Promote queued orders once continuous matching is available again (e.g. 13:00). */
export function releaseQueued(state: AccountState, ts: string, tradeDate?: string): EngineResult {
  const working = clone(state)
  const events: LedgerEvent[] = []
  for (const order of Object.values(working.orders)) {
    if (order.status !== 'queued') continue
    if (tradeDate !== undefined && order.tradeDate !== tradeDate) continue
    append(working, events, { type: 'order.released', payload: { orderId: order.id, at: ts } }, ts)
  }
  return { events, state: working }
}

export interface DayCloseOptions {
  date: string
  nextTradeDate: string
  ts: string
  recordedAt: string
  quotes: Quote[]
  closeSource: 'daily' | 'last' | 'missing'
  /** Whether that day's distributions were booked before the snapshot. */
  income?: 'ok' | 'skipped'
  /** Money-market fund accrual cursor carried into the close snapshot. */
  fundIncomeCursor?: Record<string, string>
}

export interface DividendInput {
  symbol: string
  qty: number
  /** Cash per share in yuan, from the data source. */
  perShare: number
  source: IncomeSource
  /** Date the income belongs to; defaults to the close date. */
  date?: string
}

/**
 * Book one trade date's cash distributions.
 *
 * The amount is computed here, once, and stored in the event: replay must not
 * re-derive it from a price that has since moved. Sub-cent payouts produce no
 * event at all rather than a hundred 0.01 entries.
 */
export function payDividends(
  state: AccountState,
  date: string,
  dividends: readonly DividendInput[],
  ts: string,
): EngineResult {
  const working = clone(state)
  const events: LedgerEvent[] = []
  for (const item of dividends) {
    const amountCents = dividendCents(item.qty, item.perShare)
    if (amountCents <= 0) continue
    append(working, events, {
      type: 'cash.dividend',
      payload: { date: item.date ?? date, symbol: item.symbol, qty: item.qty, perShare: item.perShare, amountCents, source: item.source },
    }, ts)
  }
  return { events, state: working }
}

/**
 * Book cash distributions that became visible after the day was closed.
 *
 * Some venues publish the ex-date adjustment factor only in the evening. The
 * close then recorded the day without the payout; when the factor arrives the
 * dividend is still owed. Append the normal `cash.dividend` events and replace
 * every already-recorded snapshot from that date onward, lifting cash and
 * equity by the payout. The money belonged to the ex-date, and later closes
 * were written before it was booked, so they must carry the same cash too or
 * the review curve would end below the live account. Nothing is invented:
 * callers pass only signals the data source has now resolved, and a date with
 * no snapshot (or no payable amount) leaves the ledger untouched.
 */
export function bookLateDividends(
  state: AccountState,
  date: string,
  dividends: readonly DividendInput[],
  ts: string,
): EngineResult {
  const affected = state.dayEquity.filter(point => point.date >= date)
  if (affected.length === 0) return { events: [], state }
  const paid = payDividends(state, date, dividends, ts)
  if (paid.events.length === 0) return paid
  const working = paid.state
  const events = [...paid.events]
  const added = paid.events.reduce((sum, event) => sum + ((event.payload as { amountCents?: number }).amountCents ?? 0), 0)
  for (const previous of affected) {
    const corrected: DayPoint = {
      ...previous,
      cashCents: previous.cashCents + added,
      equityCents: previous.equityCents + added,
      recordedAt: ts,
    }
    append(working, events, { type: 'day.closed', payload: corrected }, ts)
  }
  return { events, state: working }
}

/**
 * Book interest on idle cash for `days` calendar days at the account's rate.
 *
 * The base is the cash at the *previous* close, not the cash left after today's
 * trades: that is the balance that was actually on deposit for the period. Using
 * the closing balance would pay three weekend days on cash that was spent at
 * Monday's open, and would pay nothing when the cash was deposited on Monday.
 */
export function accrueInterest(state: AccountState, date: string, days: number, ts: string): EngineResult {
  const annualRate = state.settings.cashAnnualRate
  const openingCashCents = state.dayEquity.at(-1)?.cashCents ?? state.cashCents
  const amountCents = interestCents(openingCashCents, annualRate, days)
  if (amountCents <= 0) return { events: [], state }
  const working = clone(state)
  const events: LedgerEvent[] = []
  append(working, events, { type: 'cash.interest', payload: { date, amountCents, annualRate, days } }, ts)
  return { events, state: working }
}

/** Close one trade date: snapshot, day-order expiry. T+1 stays for the next open. */
export function closeDay(state: AccountState, options: DayCloseOptions): EngineResult {
  const working = clone(state)
  const events: LedgerEvent[] = []
  const closePrices: Record<string, number> = {}
  for (const quote of options.quotes) closePrices[quote.symbol] = quote.last
  const positions: PositionSnapshot[] = Object.values(working.positions).map(position => ({
    symbol: position.symbol,
    name: position.name,
    qty: position.qty,
    available: position.available,
    costCents: position.costCents,
    lastPrice: position.lastPrice,
  }))
  for (const position of Object.values(working.positions)) {
    const close = closePrices[position.symbol]
    if (close !== undefined) {
      position.lastPrice = close
      position.lastTs = options.ts
    }
  }
  const feesCents = working.fills
    .filter(fill => fill.tradeDate === options.date)
    .reduce((sum, fill) => sum + fill.fees.totalCents, 0)
  const point: DayPoint = {
    date: options.date,
    equityCents: equityCents(working),
    cashCents: working.cashCents,
    nextDate: options.nextTradeDate,
    feesCents,
    closePrices,
    positions,
    gaps: working.gaps,
    closeSource: options.closeSource,
    income: options.income ?? 'ok',
    ...(options.fundIncomeCursor === undefined ? {} : { fundIncomeCursor: options.fundIncomeCursor }),
    recordedAt: options.recordedAt,
  }
  append(working, events, { type: 'day.closed', payload: point }, options.ts)
  for (const order of Object.values(working.orders)) {
    if (order.tradeDate !== options.date) continue
    if (order.status !== 'pending' && order.status !== 'queued' && order.status !== 'partially_filled') continue
    append(working, events, { type: 'order.canceled', payload: { orderId: order.id, reason: 'expired', at: options.ts } }, options.ts)
  }
  return { events, state: working }
}

/** Switch to the new trade date at 09:15 without unlocking T+1. */
export function preOpenDay(state: AccountState, date: string, ts: string): EngineResult {
  const working = clone(state)
  const events: LedgerEvent[] = []
  append(working, events, { type: 'day.pre_opened', payload: { date, at: ts } }, ts)
  return { events, state: working }
}

export interface DayOpenOptions {
  date: string
  ts: string
  recordedAt: string
  quotes: Quote[]
}

/** Open a trade date: advance tradeDate, snapshot opens/gaps, unlock T+1. */
export function openDay(state: AccountState, options: DayOpenOptions): EngineResult {
  const working = clone(state)
  const events: LedgerEvent[] = []
  const openPrices: Record<string, number> = {}
  const prevClose: Record<string, number> = {}
  const gaps: Record<string, number> = {}
  for (const quote of options.quotes) {
    openPrices[quote.symbol] = quote.last
    if (quote.prevClose !== undefined) {
      prevClose[quote.symbol] = quote.prevClose
      gaps[quote.symbol] = quote.prevClose > 0 ? (quote.last - quote.prevClose) / quote.prevClose : 0
    }
  }
  const payload: DayOpened = {
    date: options.date,
    openPrices,
    prevClose,
    gaps,
    t1Unlocked: working.settings.enableT1,
    recordedAt: options.recordedAt,
  }
  append(working, events, { type: 'day.opened', payload }, options.ts)
  for (const order of Object.values(working.orders)) {
    if (order.status === 'queued' && order.tradeDate === options.date) {
      append(working, events, { type: 'order.released', payload: { orderId: order.id, at: options.ts } }, options.ts)
    }
  }
  return { events, state: working }
}

/** Mark-to-market equity in cents; falls back to cost basis when no price is known. */
export function equityCents(state: AccountState): number {
  let market = 0
  for (const position of Object.values(state.positions)) {
    market += position.lastPrice === undefined
      ? position.costCents
      : amountCents(position.lastPrice, position.qty)
  }
  return state.cashCents + market
}
