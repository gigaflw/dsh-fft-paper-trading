import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type {
  AccountView,
  Bar,
  BasketOrderInput,
  BasketOrderResult,
  BasketOrderRowResult,
  BasketPreview,
  CashFlowEntry,
  DayReport,
  ErrorCode,
  ExDividendHint,
  FillView,
  LedgerExport,
  LedgerSnapshotsView,
  MarketStatus,
  OrderDraft,
  OrderView,
  PaperSettings,
  PaperSettingsPatch,
  PreviewView,
  Quote,
  ReviewView,
  RoundTrip,
  StockAnalysisView,
  StockBoardView,
  BenchmarkView,
  TickView,
  SessionPhase,
  DataProblem,
} from '../contract.js'
import { DEFAULT_ACCOUNT_ID, DEFAULT_SETTINGS } from '../contract.js'
import { accrueInterest, bookLateDividends, cancelOrder, closeDay, depositCash, equityCents, openAccount, openDay, payDividends, preOpenDay, releaseQueued, submit, tick as engineTick, updateSettings as engineUpdateSettings, withdrawCash, type DividendInput, type EngineResult } from '../core/engine.js'
import { addDays, daysBetween, todayTradeDate, tradeDateOf } from '../core/calendar.js'
import { canMatch, canSubmit, isoAtShanghai, sessionPhaseAt, shanghaiClock } from '../core/session.js'
import { normalizeSettings } from '../core/settings.js'
import { allocateBasket, parseBasketCsv } from '../core/basket.js'
import { requireTradable, tryParseSymbol, type ListedSymbol } from '../core/symbol.js'
import { profileOf } from '../core/instrument.js'
import { accrualPerShare, distributionPerShare, dividendCents } from '../core/income.js'
import { computeFees } from '../core/fees.js'
import { prevCloseFromBars } from '../core/price-limit.js'
import { roundPrice } from '../core/money.js'
import { checkOrder, estimatePrice } from '../core/risk.js'
import { toAccountView, toFillView, toOrderView, toReview, previewOrder } from '../core/views.js'
import { computePerformanceSeries, liveEquitySeries, signedFlows, toStockAnalysis } from '../core/analytics.js'
import { alignBenchmark, toStockBoard } from '../core/visualization.js'
import { INSTRUMENT_FILL_LIMIT, type FillNamesResult, type InstrumentDirectory } from './instrument-directory.js'
import type { AccountState, LedgerEvent, Order } from '../core/types.js'
import type { BarsResult, MarketDataPort, QuoteResult } from '../data/market-data-port.js'
import type { TradingCalendarPort } from '../data/trading-calendar-port.js'
import type { AccountStore } from '../store/port.js'
import type { ShortlistStore } from '../store/shortlist.js'
import { PaperError } from './errors.js'
import { LedgerAdmin, type LedgerStatusView } from './ledger-admin.js'
import { moveCash as runCashMove, openAccountOnce } from './account-moves.js'
import { QuoteRefreshGate } from './quote-gate.js'
import { classifyDataProblem, friendlyDataNotice } from './data-source.js'
import { writeFileAtomic } from '../store/atomic-file.js'

export interface PaperServiceOptions {
  repo: AccountStore
  data: MarketDataPort
  calendar: TradingCalendarPort
  shortlist?: ShortlistStore
  settings?: PaperSettings
  accountId?: string
  now?: () => Date
  logger?: { warn(message: string): void }
  /**
   * Registry lock, read live so `accounts/lock` takes effect immediately.
   * Checked inside the service because tools reach it without the RPC guard.
   */
  isLocked?: () => boolean
  /** Archived accounts are frozen as well; asked before `isLocked`. */
  isArchived?: () => boolean
  /** Names for instruments the ledger does not name; shared by every account. */
  directory?: InstrumentDirectory
}

/** Why the account is locked, flattened to one readable line. */
function reasonText(reason: string | undefined, limit = 120): string {
  if (reason === undefined || reason === '') return ''
  const flat = reason.replace(/\s+/g, ' ').trim()
  return flat.length <= limit ? flat : `${flat.slice(0, limit)}…`
}

/** How many already-closed trade dates a fresh service re-checks for missed fund payouts. */
const CLOSED_PAYOUT_LOOKBACK = 5

/** Whether this ETF payout was already booked for the trade date. */
function hasFundDividend(state: AccountState, date: string, symbol: string): boolean {
  return state.income.some(record =>
    record.kind === 'dividend' && record.source === 'etf-adj-factor' && record.date === date && record.symbol === symbol)
}

interface PlaceOutcome {
  orderId?: string
  duplicateId?: string
  blocked?: boolean
}

type CancelOutcome = { missing?: boolean; notPending?: boolean; blocked?: boolean }

interface BasketPlaceOutcome {
  rows: BasketOrderRowResult[]
  blocked?: boolean
}

/**
 * Orchestrates the ledger, the data port, the calendar and the clock.
 *
 * Reads only touch the ledger; optional dividend metadata is refreshed in the
 * background and writes through the repo, plus a small per-account check cache.
 */
export class PaperService {
  private readonly settings: PaperSettings
  private readonly accountId: string
  private readonly now: () => Date
  private readonly quoteGate = new QuoteRefreshGate()
  private tickQuotes: { key: string; quotes: Quote[] } | undefined
  private dataProblem: DataProblem | undefined
  /** Funds confirmed as money-market, for the position-row hint. */
  private readonly moneyMarketSymbols = new Set<string>()
  /** Funds confirmed as something else, so a poll does not re-ask metadata. */
  private readonly otherFundSymbols = new Set<string>()
  /** Failed metadata asks wait before another upstream try. */
  private fundKindRetryAt = 0
  private fundKindAttempts = 0
  /** Trade date the ex-dividend hints below belong to. */
  private exDividendDate = ''
  /** Fund symbol → what the row needs to explain today's ex-dividend drop. */
  private readonly exDividendHints = new Map<string, ExDividendHint>()
  /** `symbol` → when the next display-only probe may ask upstream again. */
  private readonly exDividendProbes = new Map<string, { nextTryAt: number; attempts: number }>()
  /** Payouts this date resolved, kept even if the close could not book them yet. */
  private readonly exDividendPayables = new Map<string, { symbol: string; qty: number; perShare: number; amountCents: number }>()
  /** Already-rolled closes whose recent payouts were checked for a late booking. */
  private readonly reconciledClosedDates = new Set<string>()
  /** Snapshot stamp each reconciled close was checked against, for cache reloads. */
  private readonly reconciledClosedStamps = new Map<string, string>()
  private dividendChecksLoaded = false
  private closedReconcileRetryAt = 0
  private closedReconcileFailures = 0
  /** Single-flight optional refresh; account reads never await it. */
  private dividendRefresh: Promise<void> | undefined
  /** Last benchmark fetch for the board; success is kept for the day, failure backs off briefly. */
  private benchmarkCache: { key: string; fetchedAt: number; ttlMs: number; value: BenchmarkView | null; notice?: string } | undefined

  private admin: LedgerAdmin<AccountState, AccountView> | undefined

  constructor(private readonly options: PaperServiceOptions) {
    this.settings = normalizeSettings(options.settings ?? DEFAULT_SETTINGS)
    this.accountId = options.accountId ?? DEFAULT_ACCOUNT_ID
    this.now = options.now ?? (() => new Date())
  }

  /** Export/snapshot/recovery plumbing shared with the futures plane. */
  private ledgerAdmin(): LedgerAdmin<AccountState, AccountView> {
    if (this.admin === undefined) {
      this.admin = new LedgerAdmin<AccountState, AccountView>({
        repo: this.options.repo,
        isBlocked: state => state.blocked,
        blockedReason: state => state.blockedReason,
        ledgerVersion: state => state.ledgerVersion,
        viewOf: state => this.viewOf(state),
        assertUnlocked: () => this.assertUnlocked(),
        ts: () => this.ts(),
        makeError: (code, message) => new PaperError(code as ConstructorParameters<typeof PaperError>[0], message),
        label: 'paper-trading',
        ...(this.options.logger === undefined ? {} : { logger: this.options.logger }),
      })
    }
    return this.admin
  }

  private ts(): string {
    return this.now().toISOString()
  }

  /** Attach the on-disk location so a locked account is repairable from a reply. */
  private viewOf(state: AccountState): AccountView {
    const named = this.options.directory?.applyTo(state) ?? state
    const exDividends = this.exDividendDate === state.tradeDate ? this.exDividendHints : undefined
    const view = toAccountView(named, this.moneyMarketSymbols, exDividends)
    const path = this.options.repo.ledgerPath
    return path === undefined ? view : { ...view, ledgerPath: path }
  }

  /**
   * Refuse a state change on a registry-locked account. RPC checks this too;
   * the service must as well, because the agent tools resolve services
   * directly and never pass through the RPC guard.
   */
  private assertUnlocked(): void {
    if (this.options.isArchived?.() === true) {
      throw new PaperError('ACCOUNT_ARCHIVED', `账户「${this.accountId}」已归档，恢复归档后才能交易`)
    }
    if (this.options.isLocked?.() === true) {
      throw new PaperError('ACCOUNT_LOCKED', `账户「${this.accountId}」已锁定，不能交易`)
    }
  }

  /** The single place that turns a blocked state into an error carrying its reason. */
  private blocked(state: AccountState): PaperError {
    const reason = reasonText(state.blockedReason)
    return new PaperError('ACCOUNT_BLOCKED', `账户已锁定，可用 paper_ledger 从备份恢复，或重置后继续${reason === '' ? '' : `（${reason}）`}`)
  }

  async account(): Promise<AccountView> {
    const state = await this.sync()
    // Fund labels, ex-dividend hints and late-payout repairs are display/repair
    // metadata. They may call upstream slowly, so opening the panel must not
    // wait for them; the next poll picks up whatever the refresh settled.
    this.startDividendRefresh(state)
    return this.viewOf(state)
  }

  /**
   * Wait until the current optional dividend refresh has finished. The RPC
   * path never calls this; tests and maintenance callers use it to observe the
   * settled state deterministically.
   */
  async whenDividendsSettled(): Promise<void> {
    while (this.dividendRefresh !== undefined) await this.dividendRefresh
  }

  private startDividendRefresh(state: AccountState): void {
    if (this.dividendRefresh !== undefined) return
    this.dividendRefresh = (async () => {
      try {
        await this.classifyHeldFunds(state)
        const hinted = await this.refreshExDividendHints(state)
        await this.reconcileClosedFundPayouts(hinted)
      } catch (error) {
        this.options.logger?.warn(`paper-trading: dividend refresh failed: ${String(error)}`)
      }
    })().finally(() => {
      this.dividendRefresh = undefined
    })
  }

  /** Open the account on first use, through the store transaction. */
  private async ensureAccount(): Promise<AccountState> {
    return openAccountOnce<AccountState, LedgerEvent>({
      transact: build => this.options.repo.transact(build),
      hasAccount: state => state.tradeDate !== '',
      tradeDateForNow: () => this.tradeDateForNow(),
      open: (state, tradeDate, ts) => openAccount(state, this.settings, tradeDate, ts, this.accountId),
      now: () => this.now(),
    })
  }

  /** Open if needed, then advance the clock; every public read uses this. */
  private async sync(): Promise<AccountState> {
    await this.ensureAccount()
    const state = await this.advanceTo()
    // The cache is read once; views resolve names synchronously afterwards.
    await this.options.directory?.prime()
    return state
  }

  /**
   * Learn which held funds are money-market so their row can explain why the
   * floating P&L excludes yield. This is display metadata only: looked up once
   * per symbol, never on the tick path, and never allowed to slow a zero-fund
   * account with an upstream call.
   */
  private async classifyHeldFunds(state: AccountState): Promise<void> {
    const lookup = this.options.data.moneyMarketFunds
    if (lookup === undefined) return
    const pending = Object.keys(state.positions).filter(symbol =>
      !this.moneyMarketSymbols.has(symbol) && !this.otherFundSymbols.has(symbol))
    if (pending.length === 0) return
    const now = this.now().getTime()
    if (now < this.fundKindRetryAt) return
    let result
    try {
      result = await lookup.call(this.options.data, pending)
    } catch (error) {
      this.fundKindAttempts += 1
      this.fundKindRetryAt = now + Math.min(15 * 60_000, 60_000 * 2 ** (this.fundKindAttempts - 1))
      this.options.logger?.warn(`paper-trading: fund classification failed: ${String(error)}`)
      return
    }
    if (result.state !== 'ok') {
      this.fundKindAttempts += 1
      this.fundKindRetryAt = now + Math.min(15 * 60_000, 60_000 * 2 ** (this.fundKindAttempts - 1))
      return
    }
    this.fundKindAttempts = 0
    this.fundKindRetryAt = 0
    for (const symbol of result.moneyMarket) {
      this.moneyMarketSymbols.add(symbol)
      this.otherFundSymbols.delete(symbol)
    }
    for (const symbol of pending) {
      if (!result.moneyMarket.includes(symbol)) this.otherFundSymbols.add(symbol)
    }
  }

  /**
   * Explain a fund's ex-dividend price drop beside its floating P&L.
   *
   * The price falls by the payout on the ex-date, while the cash arrives at
   * the close, so the row is red in between. The adjustment factor is only
   * published during or after that day: one probe per entitled fund is made
   * while trading, then a bounded backoff retries after the close only for
   * funds whose row is still missing. A row with factor 1 is already final
   * data ("no payout") and is not asked again today. A probe never invents a
   * payout; a missing or failed answer just leaves the hint off. If a signal
   * appears only after today's snapshot was written, the
   * same call books the now-confirmed payout as a late distribution so the
   * hint and the cash it describes cannot disagree.
   */
  private async refreshExDividendHints(state: AccountState): Promise<AccountState> {
    const lookup = this.options.data.exDividendHints
    if (lookup === undefined) return state
    const date = state.tradeDate
    if (this.exDividendDate !== date) {
      this.exDividendDate = date
      this.exDividendHints.clear()
      this.exDividendProbes.clear()
      this.exDividendPayables.clear()
    }
    const nowMs = this.now().getTime()
    // The latest snapshot strictly before today is the record-date close:
    // both the entitled shares and the previous close come from it. After
    // today's close has been recorded, that is the second-to-last snapshot.
    const previous = [...state.dayEquity].reverse().find(point => point.date < date)
    if (previous === undefined) return state
    const entitled = new Map<string, number>()
    for (const item of previous.positions ?? []) {
      if (item.qty <= 0) continue
      const parsed = tryParseSymbol(item.symbol)
      if (!parsed.ok || parsed.symbol.kind !== 'fund') continue
      // Money-market yield has its own hint and never steps the factor.
      if (this.moneyMarketSymbols.has(item.symbol)) continue
      entitled.set(item.symbol, item.qty)
    }
    const pending: string[] = []
    for (const symbol of entitled.keys()) {
      if (this.exDividendPayables.has(symbol)) continue
      const probe = this.exDividendProbes.get(symbol)
      if (probe !== undefined && nowMs < probe.nextTryAt) continue
      pending.push(symbol)
    }
    if (pending.length > 0) {
      let signals: Record<string, Parameters<typeof distributionPerShare>[0]> = {}
      let published = new Set<string>()
      try {
        const result = await lookup.call(this.options.data, pending, date)
        signals = result.signals
        if (result.state === 'ok' && result.published !== undefined) published = new Set(result.published)
      } catch (error) {
        this.options.logger?.warn(`paper-trading: ex-dividend hint failed for ${date}: ${String(error)}`)
      }
      const closeAt = Date.parse(isoAtShanghai(date, 15 * 60))
      const lastProbeAt = Date.parse(isoAtShanghai(date, 21 * 60))
      for (const symbol of pending) {
        const qty = entitled.get(symbol) ?? 0
        const signal = signals[symbol]
        const perShare = signal === undefined ? 0 : distributionPerShare(signal, previous.closePrices?.[symbol] ?? 0)
        const amountCents = dividendCents(qty, perShare)
        if (perShare > 0 && amountCents > 0) {
          // Keep the resolved payout even when all shares were sold today:
          // the receivable belongs in total assets until it is booked, though
          // only surviving positions render it on a row.
          this.exDividendHints.set(symbol, { date, perShare, qty, amountCents })
          this.exDividendProbes.delete(symbol)
          // A fund entitled at the record-date close still gets paid even if
          // the shares were sold today, so booking follows the entitlement,
          // not whether a row is still on screen.
          this.exDividendPayables.set(symbol, { symbol, qty, perShare, amountCents })
          continue
        }
        if (published.has(symbol)) {
          // Upstream returned a dated row with no payout (factor 1): the day's
          // answer for this fund is final, so do not probe it again today.
          this.exDividendProbes.set(symbol, { nextTryAt: Number.POSITIVE_INFINITY, attempts: 0 })
          continue
        }
        // Still unpublished (or the lookup failed). Retry right after the
        // close, then back off from one minute to fifteen until the evening.
        const known = this.exDividendProbes.get(symbol)
        let nextTryAt = Number.POSITIVE_INFINITY
        let attempts = known?.attempts ?? 0
        if (nowMs < closeAt) {
          nextTryAt = closeAt + 30_000
        } else if (todayTradeDate(new Date(nowMs)) === date && nowMs < lastProbeAt) {
          attempts += 1
          nextTryAt = nowMs + Math.min(15 * 60_000, 60_000 * 2 ** (attempts - 1))
        }
        this.exDividendProbes.set(symbol, { nextTryAt, attempts })
      }
    }
    // A payout resolved before the close is normally booked by buildClose.
    // If that close could not see it, or it arrived later, book it here. This
    // runs even when the hint was cached earlier in the day, so a missed close
    // never leaves a positive hint next to cash that never received the payout.
    const late: DividendInput[] = [...this.exDividendPayables.values()].map(item => ({
      symbol: item.symbol,
      qty: item.qty,
      perShare: item.perShare,
      source: 'etf-adj-factor' as const,
    }))
    if (late.length === 0) return state
    return await this.settleLateDividends(state, date, late)
  }

  /**
   * Catch payouts missed by recent closes when the panel opens on a later
   * trade date. The service may have been restarted, or the user may first
   * open it only after one more close has been recorded: checking only the
   * newest snapshot would then skip the older ex-date entirely. Re-check the
   * last few already-closed snapshots with no payout record yet, once each per
   * service. Already-published factors are read only for funds still owed; a
   * clean close has matching income records, so it costs no upstream call.
   */
  private async reconcileClosedFundPayouts(state: AccountState): Promise<AccountState> {
    const lookup = this.options.data.exDividendHints
    if (lookup === undefined) return state
    const nowMs = this.now().getTime()
    if (nowMs < this.closedReconcileRetryAt) return state
    await this.loadClosedChecks(state)
    const recent = state.dayEquity.filter(point => point.date < state.tradeDate).slice(-CLOSED_PAYOUT_LOOKBACK)
    if (recent.length === 0) return state
    let current = state
    let failed = false
    for (const closed of recent) {
      if (this.reconciledClosedDates.has(closed.date)) continue
      const previous = [...current.dayEquity].reverse().find(point => point.date < closed.date)
      if (previous === undefined) {
        // Nothing to ask upstream; only remember for this process.
        this.reconciledClosedDates.add(closed.date)
        continue
      }
      const entitled = new Map<string, number>()
      for (const item of previous.positions ?? []) {
        if (item.qty <= 0 || hasFundDividend(current, closed.date, item.symbol)) continue
        const parsed = tryParseSymbol(item.symbol)
        if (!parsed.ok || parsed.symbol.kind !== 'fund') continue
        if (this.moneyMarketSymbols.has(item.symbol)) continue
        entitled.set(item.symbol, item.qty)
      }
      if (entitled.size === 0) {
        // Every entitled fund is already booked or money-market: no call to cache.
        this.reconciledClosedDates.add(closed.date)
        continue
      }
      let result
      try {
        result = await lookup.call(this.options.data, [...entitled.keys()], closed.date)
      } catch (error) {
        failed = true
        this.options.logger?.warn(`paper-trading: closed-date distribution check failed for ${closed.date}: ${String(error)}`)
        continue
      }
      const late: DividendInput[] = []
      for (const [symbol, qty] of entitled) {
        const signal = result.signals[symbol]
        if (signal === undefined) continue
        const perShare = distributionPerShare(signal, previous.closePrices?.[symbol] ?? 0)
        if (perShare > 0 && dividendCents(qty, perShare) > 0) {
          late.push({ symbol, qty, perShare, source: 'etf-adj-factor' })
        }
      }
      if (late.length === 0) {
        if (result.state === 'ok') await this.rememberClosedDate(closed.date, closed.recordedAt ?? '')
        else failed = true
        continue
      }
      const settled = await this.settleLateDividends(current, closed.date, late)
      if (late.some(item => !hasFundDividend(settled, closed.date, item.symbol))) {
        // The write did not land (for example the ledger was busy); retry later
        // instead of remembering this date as complete.
        this.reconciledClosedDates.delete(closed.date)
        this.reconciledClosedStamps.delete(closed.date)
        failed = true
      } else if (result.state === 'ok') {
        // The late booking replaced the snapshot; remember the corrected stamp
        // so a reload does not mistake the old cache entry for a newer one.
        const corrected = settled.dayEquity.find(point => point.date === closed.date)?.recordedAt ?? closed.recordedAt ?? ''
        await this.rememberClosedDate(closed.date, corrected)
      } else {
        failed = true
      }
      current = settled
    }
    if (failed) {
      this.closedReconcileFailures += 1
      this.closedReconcileRetryAt = nowMs + Math.min(15 * 60_000, 60_000 * 2 ** (this.closedReconcileFailures - 1))
    } else {
      this.closedReconcileFailures = 0
      this.closedReconcileRetryAt = 0
    }
    return current
  }

  /** Sidecar file beside the ledger, holding only closed-date check stamps. */
  private dividendChecksFile(): string | undefined {
    const ledger = this.options.repo.ledgerPath
    return ledger === undefined ? undefined : join(dirname(ledger), 'dividend-checks.json')
  }

  /**
   * Load completed closed-date checks once per service. A cached date is only
   * trusted while the same closed snapshot (by recordedAt) is still present,
   * so restoring an older ledger or resetting the account re-checks it.
   */
  private async loadClosedChecks(state: AccountState): Promise<void> {
    if (this.dividendChecksLoaded) return
    this.dividendChecksLoaded = true
    const file = this.dividendChecksFile()
    if (file === undefined) return
    let raw: unknown
    try {
      raw = JSON.parse(await readFile(file, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.options.logger?.warn(`paper-trading: ignoring unreadable dividend check cache: ${String(error)}`)
      }
      return
    }
    if (typeof raw !== 'object' || raw === null || (raw as { version?: unknown }).version !== 1) return
    const stamps = (raw as { stamps?: unknown }).stamps
    if (typeof stamps !== 'object' || stamps === null) return
    for (const point of state.dayEquity) {
      if (point.date >= state.tradeDate) continue
      const stamp = (stamps as Record<string, unknown>)[point.date]
      if (typeof stamp === 'string' && stamp === (point.recordedAt ?? '')) {
        this.reconciledClosedDates.add(point.date)
        this.reconciledClosedStamps.set(point.date, stamp)
      }
    }
  }

  /** Persist a completed historical check (best effort; memory still works). */
  private async rememberClosedDate(date: string, stamp: string): Promise<void> {
    if (this.reconciledClosedStamps.get(date) === stamp) return
    this.reconciledClosedDates.add(date)
    this.reconciledClosedStamps.set(date, stamp)
    const file = this.dividendChecksFile()
    if (file === undefined) return
    try {
      const stamps = Object.fromEntries([...this.reconciledClosedStamps].sort(([left], [right]) => left.localeCompare(right)))
      await writeFileAtomic(file, `${JSON.stringify({ version: 1, stamps }, null, 2)}\n`)
    } catch (error) {
      this.options.logger?.warn(`paper-trading: could not save dividend check cache: ${String(error)}`)
    }
  }

  /**
   * Append payouts the close could not see yet, exactly once per symbol and
   * trade date. The write re-reads the ledger inside the store transaction:
   * two concurrent polls may both observe the factor, but only the first adds
   * the cash.dividend and corrected snapshot.
   */
  private async settleLateDividends(state: AccountState, date: string, dividends: DividendInput[]): Promise<AccountState> {
    if (!state.dayEquity.some(point => point.date === date)) return state
    const missing = dividends.filter(item => !hasFundDividend(state, date, item.symbol))
    if (missing.length === 0) return state
    const ts = this.ts()
    try {
      const outcome = await this.options.repo.transact(current => {
        if (current.blocked || !current.dayEquity.some(point => point.date === date)) return { events: [], value: undefined }
        const due = missing.filter(item => !hasFundDividend(current, date, item.symbol))
        if (due.length === 0) return { events: [], value: undefined }
        const result = bookLateDividends(current, date, due, ts)
        return { events: result.events, value: undefined }
      })
      return outcome.state
    } catch (error) {
      this.options.logger?.warn(`paper-trading: late distributions for ${date} could not be booked: ${String(error)}`)
      return state
    }
  }

  private async tradeDateForNow(): Promise<string> {
    const today = todayTradeDate(this.now())
    return (await this.options.calendar.isTradingDay(today)) ? today : this.options.calendar.nextTradingDay(today)
  }

  /** Parse a symbol that may be any instrument (quote, chart, search result). */
  private identify(symbol: string): ListedSymbol {
    const parsed = tryParseSymbol(symbol)
    if (!parsed.ok) throw new PaperError(parsed.code, parsed.message)
    return parsed.symbol
  }

  /** Parse a symbol that must be tradable; indices and B shares cannot trade. */
  private identifyTradable(symbol: string): ListedSymbol {
    const parsed = requireTradable(symbol)
    if (!parsed.ok) throw new PaperError(parsed.code, parsed.message)
    return parsed.symbol
  }

  /** Symbols whose price the account cares about: open orders and held positions. */
  /**
   * Symbols a tick has to touch.
   *
   * Resting orders are the only reason a background tick needs quotes. Positions
   * are display state (`markPrices` never writes the ledger), so the host
   * scheduler ticks with `includePositions: false` and an account that merely
   * holds shares costs zero upstream calls until the panel polls.
   */
  private symbolsInPlay(state: AccountState, includePositions = true): string[] {
    const symbols = new Set<string>()
    for (const order of Object.values(state.orders)) {
      if (order.status === 'pending' || order.status === 'queued' || order.status === 'partially_filled') symbols.add(order.symbol)
    }
    if (includePositions) {
      for (const position of Object.values(state.positions)) symbols.add(position.symbol)
    }
    return [...symbols]
  }

  /**
   * Fetch quotes once and normalise failures into the port's four-state result,
   * so every caller (preview, place, tick, day boundaries) reports the same shape.
   */
  /** Latest observed market-data failure; drives the panel banner. */
  problem(): DataProblem | undefined {
    return this.dataProblem
  }

  private noteDataProblem(result: { state: string; notice?: string; noticeCode?: string }): void {
    const problem = classifyDataProblem(result, this.ts())
    if (problem !== undefined) this.dataProblem = problem
    else if (result.state === 'ok') this.dataProblem = undefined
  }

  private async fetchQuotes(symbols: readonly string[]): Promise<QuoteResult> {
    if (symbols.length === 0) return { state: 'ok', quotes: [] }
    try {
      const result = await this.options.data.quotes([...symbols])
      this.noteDataProblem(result)
      return result
    } catch (error) {
      this.options.logger?.warn(`paper-trading: quote refresh failed: ${String(error)}`)
      const result: QuoteResult = { state: 'failed', quotes: [], notice: String(error) }
      this.noteDataProblem(result)
      return result
    }
  }

  private async fetchBars(symbols: readonly string[], limit = 10): Promise<Map<string, Bar[]>> {
    const result = new Map<string, Bar[]>()
    for (const symbol of symbols) {
      try {
        const bars = await this.options.data.dailyBars(symbol, limit)
        if (bars.state === 'ok' && bars.bars.length > 0) result.set(symbol, bars.bars)
      } catch {
        // best effort: boundary snapshots fall back to the live quote
      }
    }
    return result
  }

  private async boundaryQuotes(
    state: AccountState,
    date: string,
    mode: 'open' | 'close',
    fallback: Quote[],
  ): Promise<{ quotes: Quote[]; source: 'daily' | 'last' | 'missing' }> {
    const symbols = this.symbolsInPlay(state)
    if (symbols.length === 0) return { quotes: [], source: 'daily' }
    const bars = await this.fetchBars(symbols, 12)
    const live = new Map(fallback.map(quote => [quote.symbol, quote]))
    let usedDaily = 0
    const quotes: Quote[] = []
    for (const symbol of symbols) {
      const list = bars.get(symbol) ?? []
      const bar = list.find(item => tradeDateOf(item.time) === date)
      const liveQuote = live.get(symbol)
      if (bar !== undefined) {
        const index = list.indexOf(bar)
        const previous = index > 0 ? list[index - 1] : undefined
        quotes.push({
          symbol,
          name: liveQuote?.name,
          last: mode === 'open' ? bar.open : bar.close,
          prevClose: previous?.close ?? liveQuote?.prevClose,
          marketTs: bar.time,
          fetchedAt: this.ts(),
          source: 'daily-bar',
        })
        usedDaily += 1
      } else if (liveQuote !== undefined) {
        quotes.push(liveQuote)
      }
    }
    const source = usedDaily === symbols.length ? 'daily' : quotes.length > 0 ? 'last' : 'missing'
    return { quotes, source }
  }

  private hasClosed(state: AccountState, date: string): boolean {
    return state.dayEquity.some(point => point.date === date)
  }

  /**
   * Build the close events for one trade date. Data is fetched here; the
   * enclosing store transaction owns the append, so a concurrent read cannot
   * build the same snapshot twice.
   */
  private async buildClose(state: AccountState, date: string, next: string, nowIso: string): Promise<EngineResult> {
    if (this.hasClosed(state, date)) return { events: [], state }
    const at = isoAtShanghai(date, 15 * 60)
    const live = await this.fetchQuotes(this.symbolsInPlay(state))
    const boundary = await this.boundaryQuotes(state, date, 'close', live.quotes)
    // Income is booked before the snapshot so the day's equity already holds it.
    // Interest runs first: the day's dividend was not on deposit during the
    // period the interest covers.
    const interested = this.accrueDailyInterest(state, date, at)
    const accrued = await this.accrueFundIncome(interested.state, date, at)
    const paid = await this.accrueIncome(accrued.state, date, at)
    const income = accrued.status === 'skipped' || paid.status === 'skipped' ? 'skipped' : 'ok'
    const closed = closeDay(paid.state, {
      date,
      nextTradeDate: next,
      ts: at,
      recordedAt: nowIso,
      quotes: boundary.quotes,
      closeSource: boundary.source,
      income,
      ...(Object.keys(accrued.cursor).length === 0 ? {} : { fundIncomeCursor: accrued.cursor }),
    })
    return { events: [...interested.events, ...accrued.events, ...paid.events, ...closed.events], state: closed.state }
  }

  /**
   * Book money-market fund growth for the period since the last accrual.
   *
   * The shares and price come from the previous close: NAV rows up to D-1 only
   * accrue to a position held at that close, so buying on D earns nothing and
   * selling on D still earns. The cursor is carried in day.closed because a
   * skipped day (or a sub-cent payout) leaves no income event to infer it from.
   */
  private async accrueFundIncome(
    state: AccountState,
    date: string,
    ts: string,
  ): Promise<EngineResult & { status: 'ok' | 'skipped'; cursor: Record<string, string> }> {
    const previous = state.dayEquity.at(-1)
    if (previous === undefined) return { events: [], state, status: 'ok', cursor: {} }
    const entitled = (previous.positions ?? []).filter(position => position.qty > 0)
    if (entitled.length === 0) return { events: [], state, status: 'ok', cursor: {} }
    const toDate = addDays(date, -1)
    const previousCursor = previous.fundIncomeCursor ?? {}
    const requests = entitled.map(position => ({
      symbol: position.symbol,
      // Backfill from the previous close's own date: income for that date was
      // not yet published when the old snapshot was written.
      fromDate: previousCursor[position.symbol] ?? addDays(previous.date, -1),
    }))
    const result = await this.options.data.fundAccruals(requests, toDate)
    for (const symbol of result.moneyMarket) {
      this.moneyMarketSymbols.add(symbol)
      this.otherFundSymbols.delete(symbol)
    }
    let status: 'ok' | 'skipped' = result.state === 'ok' ? 'ok' : 'skipped'
    if (result.state !== 'ok') {
      this.options.logger?.warn(`paper-trading: fund accruals incomplete for ${date}: ${result.notice ?? result.noticeCode ?? result.state}`)
    }
    const closePrices = previous.closePrices ?? {}
    const dividends: DividendInput[] = []
    const cursor: Record<string, string> = {}
    for (const position of entitled) {
      const symbol = position.symbol
      if (!result.moneyMarket.includes(symbol)) continue
      // A confirmed money-market fund's cursor advances even when its NAV
      // failed: the missing day is recorded as skipped rather than retried.
      cursor[symbol] = toDate
      const signal = result.signals[symbol]
      if (signal === undefined) {
        status = 'skipped'
        continue
      }
      if (signal.growth <= 0) continue
      const prevClose = closePrices[symbol]
      if (prevClose === undefined || !Number.isFinite(prevClose) || prevClose <= 0) {
        status = 'skipped'
        continue
      }
      const perShare = accrualPerShare(signal.growth, prevClose)
      if (perShare <= 0) continue
      dividends.push({
        symbol,
        qty: position.qty,
        perShare,
        source: 'fund-nav-accrual',
        date: signal.navDate,
      })
    }
    if (dividends.length === 0) return { events: [], state, status, cursor }
    const paid = payDividends(state, toDate, dividends, ts)
    return { ...paid, status, cursor }
  }

  /**
   * Idle cash earns interest between two closes, weekends included.
   *
   * The first close of an account has no previous snapshot and therefore
   * accrues nothing: an account opened today has not held cash for a day yet,
   * and inventing a partial day would be a rounding guess.
   */
  private accrueDailyInterest(state: AccountState, date: string, ts: string): EngineResult {
    if (!(state.settings.cashAnnualRate > 0)) return { events: [], state }
    const previous = state.dayEquity.at(-1)?.date
    if (previous === undefined) return { events: [], state }
    const days = daysBetween(previous, date)
    if (days <= 0) return { events: [], state }
    return accrueInterest(state, date, days, ts)
  }

  /**
   * Book one trade date's distributions.
   *
   * Both the shares and the price come from the *previous* close, because that
   * is the entitlement: the record date is the day before the ex-date, so
   * shares bought on the ex-date earn nothing and shares sold on it still earn.
   * Using today's position would both over-pay a buyer and drop a seller.
   *
   * A missing signal means "this instrument paid nothing". A day whose
   * entitlement or previous close cannot be established is marked `skipped`
   * rather than guessed, so the snapshot records a data gap instead of a zero.
   * A partial data failure still books the payouts it did resolve: discarding
   * them because one symbol failed would turn one instrument's gap into a
   * portfolio-wide zero.
   */
  private async accrueIncome(
    state: AccountState,
    date: string,
    ts: string,
  ): Promise<EngineResult & { status: 'ok' | 'skipped' }> {
    const previous = state.dayEquity.at(-1)
    // The first close of an account cannot owe a distribution: nothing was held
    // before the account existed, so there is nothing to ask the data source.
    if (previous === undefined) return { events: [], state, status: 'ok' }
    const entitled = (previous.positions ?? []).filter(position => position.qty > 0)
    if (entitled.length === 0) return { events: [], state, status: 'ok' }
    const result = await this.options.data.distributions(entitled.map(position => position.symbol), date)
    let status: 'ok' | 'skipped' = result.state === 'ok' ? 'ok' : 'skipped'
    if (result.state !== 'ok') {
      // Quotes can be healthy while the distribution interfaces are not; keep
      // the panel's data banner for the quote path and just record the skip.
      this.options.logger?.warn(`paper-trading: distributions incomplete for ${date}: ${result.notice ?? result.noticeCode ?? result.state}`)
    }
    const closePrices = previous.closePrices ?? {}
    const dividends: DividendInput[] = []
    for (const position of entitled) {
      const signal = result.signals[position.symbol]
      if (signal === undefined) continue
      // A factor is a ratio of the previous close; a per-share amount is already
      // money and must not be dropped just because the price is missing.
      const prevClose = closePrices[position.symbol]
      if ('factor' in signal) {
        if (prevClose === undefined || !Number.isFinite(prevClose) || prevClose <= 0) {
          status = 'skipped'
          continue
        }
      }
      const perShare = distributionPerShare(signal, prevClose ?? 0)
      if (perShare <= 0) continue
      dividends.push({
        symbol: position.symbol,
        qty: position.qty,
        perShare,
        source: 'factor' in signal ? 'etf-adj-factor' : 'stock-dividend',
      })
    }
    if (dividends.length === 0) return { events: [], state, status }
    const paid = payDividends(state, date, dividends, ts)
    return { ...paid, status }
  }

  private buildPreOpen(state: AccountState, date: string): EngineResult {
    if (state.tradeDate === date) return { events: [], state }
    return preOpenDay(state, date, isoAtShanghai(date, 9 * 60 + 15))
  }

  private async buildOpen(state: AccountState, date: string, nowIso: string): Promise<EngineResult> {
    if (state.lastOpenedDate === date) return { events: [], state }
    const at = isoAtShanghai(date, 9 * 60 + 30)
    const live = await this.fetchQuotes(this.symbolsInPlay(state))
    const boundary = await this.boundaryQuotes(state, date, 'open', live.quotes)
    return openDay(state, { date, ts: at, recordedAt: nowIso, quotes: boundary.quotes })
  }

  /**
   * Idempotent clock advance: close every due trade date and open the next one.
   *
   * Two phases. The plan (calendar queries + boundary quotes) is built against a
   * clone of the current state *outside* the store's single-writer queue, so a
   * slow market-data call can never block reads and writes of this account.
   * The transaction then re-checks that nobody wrote in the meantime and appends
   * the pre-built events, so the day-boundary events still land exactly once and
   * the `seq` values stay contiguous. A lost race only defers the advance to the
   * next read; it never duplicates or drops a boundary. Missed sessions produce
   * snapshots only, never fills.
   */
  private async advanceTo(): Promise<AccountState> {
    const snapshot = await this.options.repo.current()
    if (snapshot.tradeDate === '' || snapshot.blocked) return snapshot
    const now = this.now()
    const nowIso = now.toISOString()
    const today = todayTradeDate(now)
    // The clone is the planning input: a concurrent writer may mutate the live
    // state object while boundary quotes are in flight, and the plan must see
    // one consistent version of it.
    const base = structuredClone(snapshot)
    // Primitive fingerprint: the live state object is mutated in place by any
    // concurrent write, so comparing object fields later would always match.
    const plannedFor = { seq: base.lastSeq, tradeDate: base.tradeDate }
    const planned = await this.planAdvance(base, nowIso, today)
    if (planned.length === 0) return snapshot
    const outcome = await this.options.repo.transact(current => {
      if (current.lastSeq !== plannedFor.seq || current.tradeDate !== plannedFor.tradeDate) {
        return { events: [], value: undefined }
      }
      return { events: planned, value: undefined }
    })
    return outcome.state
  }

  /** Build the due day-boundary events; all network calls happen here, unlocked. */
  private async planAdvance(base: AccountState, nowIso: string, today: string): Promise<LedgerEvent[]> {
    let current = base
    const events: LedgerEvent[] = []
    const apply = (result: EngineResult): void => {
      events.push(...result.events)
      current = result.state
    }
    for (let guard = 0; guard < 400; guard += 1) {
      if (current.tradeDate < today) {
        const next = await this.options.calendar.nextTradingDay(current.tradeDate)
        if (nowIso >= isoAtShanghai(current.tradeDate, 15 * 60)) {
          if (!this.hasClosed(current, current.tradeDate)) apply(await this.buildClose(current, current.tradeDate, next, nowIso))
        }
        if (nowIso >= isoAtShanghai(next, 9 * 60 + 15)) apply(this.buildPreOpen(current, next))
        if (nowIso < isoAtShanghai(next, 9 * 60 + 30)) break
        apply(await this.buildOpen(current, next, nowIso))
        continue
      }
      if (current.tradeDate === today) {
        if (await this.options.calendar.isTradingDay(today)) {
          if (nowIso >= isoAtShanghai(today, 9 * 60 + 30) && current.lastOpenedDate !== today) {
            apply(await this.buildOpen(current, today, nowIso))
          }
          if (nowIso >= isoAtShanghai(today, 15 * 60) && !this.hasClosed(current, today)) {
            const next = await this.options.calendar.nextTradingDay(today)
            apply(await this.buildClose(current, today, next, nowIso))
          }
        }
      }
      break
    }
    return events
  }

  /**
   * Quote for a draft, with `prevClose` recovered from the daily bars.
   *
   * FTShare's single-symbol quote has no `prevClose`, so without this the price
   * limit is unknown and an order far outside the band would pass risk.
   */
  private async quoteFor(draft: OrderDraft): Promise<Quote | null> {
    const result = await this.fetchQuotes([draft.symbol])
    const live = result.quotes[0]
    // A zero last price is unusable under M2; treat it as "no quote" so a market
    // order is rejected or falls back to the manual reference, never left resting.
    if (live !== undefined && Number.isFinite(live.last) && live.last > 0) return this.withName(await this.withPrevClose(live))
    if (draft.price !== undefined && draft.price > 0) {
      const fetchedAt = this.ts()
      return this.withName(await this.withPrevClose({
        symbol: draft.symbol,
        last: roundPrice(draft.price),
        marketTs: fetchedAt,
        fetchedAt,
        source: 'manual',
      }))
    }
    return null
  }

  /**
   * A quote carries the instrument's name only when the upstream row had one
   * (the quote endpoints are K-line rows). The directory is the fallback, so an
   * order placed from a hand-typed code still records a name and the ST band can
   * be derived from it.
   */
  private async withName(quote: Quote): Promise<Quote> {
    if (quote.name !== undefined && quote.name !== '') return quote
    const name = await this.options.directory?.name(quote.symbol)
    return name === undefined ? quote : { ...quote, name }
  }

  private async withPrevClose(quote: Quote): Promise<Quote> {
    if (quote.prevClose !== undefined && Number.isFinite(quote.prevClose) && quote.prevClose > 0) return quote
    const prevClose = await this.prevCloseFor(quote.symbol)
    return prevClose === undefined ? quote : { ...quote, prevClose }
  }

  private async prevCloseFor(symbol: string): Promise<number | undefined> {
    try {
      const bars = await this.options.data.dailyBars(symbol, 8)
      if (bars.state !== 'ok' || bars.bars.length === 0) return undefined
      return prevCloseFromBars(bars.bars, todayTradeDate(this.now()))
    } catch {
      return undefined
    }
  }

  /**
   * Session clock that also respects the calendar. `sessionPhaseAt` only knows
   * wall time, so a weekend/holiday would otherwise look like continuous
   * trading and match orders against Friday's prices.
   */
  private phaseFor(state: AccountState, nowIso: string): SessionPhase {
    const today = todayTradeDate(this.now())
    return today === state.tradeDate ? sessionPhaseAt(nowIso) : 'closed'
  }

  private async orderDateFor(state: AccountState, nowIso: string, phase = sessionPhaseAt(nowIso)): Promise<string> {
    const today = todayTradeDate(this.now())
    if (state.tradeDate > today) return state.tradeDate
    if (state.tradeDate < today) return this.options.calendar.nextTradingDay(state.tradeDate)
    // After the close, a new order is pre-planted for the next trade date.
    if (phase === 'closed' && nowIso >= isoAtShanghai(today, 15 * 60)) {
      return this.options.calendar.nextTradingDay(state.tradeDate)
    }
    return state.tradeDate
  }

  async preview(input: OrderDraft): Promise<PreviewView> {
    const draft = { ...input, symbol: this.identifyTradable(input.symbol).id }
    const state = await this.sync()
    const quote = await this.quoteFor(draft)
    // A limit order without a usable price is an unfinished draft, not a
    // 0.00 order; the ticket shows the field it is still missing instead.
    // (A market order without any quote keeps its warning, so the tool and the
    // panel can still explain what the user must fill in.)
    if (draft.type === 'limit' && estimatePrice(draft, quote) === null) {
      throw new PaperError('INVALID_ARGUMENT', '限价单必须给出正的限价')
    }
    return previewOrder(state, draft, quote, state.settings, await this.marketStatusAt(state, this.ts()))
  }

  async place(input: OrderDraft, requestId: string = randomUUID()): Promise<OrderView> {
    this.assertUnlocked()
    const draft = { ...input, symbol: this.identifyTradable(input.symbol).id }
    const state = await this.sync()
    // A locked account must answer with the lock (and its reason) even when the
    // order would also fail the session gate; the repair path comes first.
    if (state.blocked) throw this.blocked(state)
    const now = this.ts()
    const phase = this.phaseFor(state, now)
    const matchable = canMatch(phase)
    // A market order outside continuous trading cannot fill now, but a real
    // broker still accepts it as an order for the next matching window, so it
    // is taken as a queued order instead of a rejection. The closing auction
    // has no window left today, so it stays rejected.
    if (phase === 'auction_close') {
      throw new PaperError('AUCTION_ONLY', '收盘竞价暂不支持模拟撮合')
    }
    const quote = await this.quoteFor(draft)
    const tradeDate = await this.orderDateFor(state, now, phase)
    const outcome = await this.options.repo.transact<PlaceOutcome>(current => {
      const duplicate = Object.values(current.orders).find(order => order.requestId === requestId)
      if (duplicate !== undefined) return { events: [], value: { duplicateId: duplicate.id } }
      if (current.blocked) return { events: [], value: { blocked: true } }
      const result = submit(current, { ...draft, name: quote?.name, tradeDate }, quote, requestId, now, {
        matchable,
        phase,
      })
      return { events: result.events, value: { orderId: result.order?.id } }
    })
    if (outcome.value.duplicateId !== undefined) {
      const duplicate = outcome.state.orders[outcome.value.duplicateId]
      if (duplicate === undefined) throw new PaperError('ORDER_NOT_FOUND', '订单不存在')
      // Same requestId must describe the same order, like the futures plane:
      // silently returning the old order for a different draft made a retry
      // look successful while the new order was never placed.
      const limitPrice = draft.limitPrice
      if (duplicate.symbol !== draft.symbol || duplicate.side !== draft.side
        || duplicate.type !== draft.type || duplicate.qty !== draft.qty
        || duplicate.limitPrice !== limitPrice || (duplicate.note ?? '') !== (draft.note ?? '')) {
        throw new PaperError('INVALID_ARGUMENT', 'requestId 已被另一笔不同的委托占用')
      }
      return toOrderView(duplicate)
    }
    if (outcome.value.blocked === true || outcome.state.blocked) {
      throw this.blocked(outcome.state)
    }
    const order = outcome.value.orderId === undefined ? undefined : outcome.state.orders[outcome.value.orderId]
    if (order === undefined) throw new PaperError('INTERNAL', '订单未写入账本')
    return toOrderView(order)
  }

  /**
   * Read-only basket preview: parse the CSV, fetch every quote in one call and
   * split the budget into lots. Parse problems ride back in `issues`; only a
   * structurally invalid explicit budget throws.
   */
  async basketPreview(csv: string, budgetCents?: number): Promise<BasketPreview> {
    if (budgetCents !== undefined && (!Number.isSafeInteger(budgetCents) || budgetCents <= 0)) {
      throw new PaperError('INVALID_ARGUMENT', '预算必须是正整数（分）')
    }
    const state = await this.sync()
    const parsed = parseBasketCsv(csv)
    const quotes = await this.fetchQuotes(parsed.rows.map(row => row.symbol))
    const cashCents = state.cashCents
    // The entered number is a cap, never a claim on cash the account lacks.
    const budget = budgetCents === undefined ? Math.max(0, cashCents) : Math.min(budgetCents, Math.max(0, cashCents))
    const allocation = allocateBasket({
      rows: parsed.rows,
      quotes: quotes.quotes,
      budgetCents: budget,
      cashCents,
      settings: state.settings,
    })
    const session = await this.marketStatusAt(state, this.ts())
    const warnings = [...parsed.warnings, ...allocation.warnings]
    // The plan is still readable after the close: the rows stay visible, and a
    // confirmed batch is simply planted for the next matching window.
    if (session.phase === 'auction_close') warnings.push('收盘竞价暂不支持模拟撮合，请等收盘后再下单')
    else if (!session.canMatch) warnings.push('当前时段不能立即成交，确认后委托将在下一交易时段撮合')
    return {
      budgetCents: budget,
      cashCents,
      rows: allocation.rows,
      issues: parsed.issues,
      warnings,
      totalAmountCents: allocation.totalAmountCents,
      totalFeesCents: allocation.totalFeesCents,
      residualCents: allocation.residualCents,
      cashAfterCents: allocation.cashAfterCents,
      session,
    }
  }

  /**
   * Place a confirmed basket.
   *
   * Everything that can reject the whole batch is checked before the store
   * transaction, so a failed pre-check writes nothing. Inside the transaction
   * rows are submitted in input order with `${batchId}:${symbol}` as the
   * request id: a retried batch reuses its orders, and a row that still fails
   * (e.g. a concurrent change) is written as `order.rejected` while the rest of
   * the batch continues.
   */
  async basketPlace(rows: readonly BasketOrderInput[], batchId?: string): Promise<BasketOrderResult> {
    this.assertUnlocked()
    const inputs = this.basketRows(rows)
    const batch = batchId === undefined || batchId.trim() === '' ? randomUUID() : batchId.trim()
    const state = await this.sync()
    if (state.blocked) throw this.blocked(state)
    const now = this.ts()
    const phase = this.phaseFor(state, now)
    // Outside continuous trading the batch is queued like a single market
    // order; only the closing auction is rejected because no window follows.
    if (phase === 'auction_close') {
      throw new PaperError('AUCTION_ONLY', '收盘竞价暂不支持模拟撮合')
    }
    const matchable = canMatch(phase)

    // Orders of an earlier attempt of the same batch are reused and skipped in
    // the pre-checks: re-running the cash checks would reject the retry for the
    // cash that first attempt already spent.
    const byRequestId = new Map<string, Order>()
    for (const order of Object.values(state.orders)) byRequestId.set(order.requestId, order)
    const requestIds = new Map<string, string>()
    const reused = new Map<string, Order>()
    const pending: BasketOrderInput[] = []
    for (const row of inputs) {
      const requestId = `${batch}:${row.symbol}`
      requestIds.set(row.symbol, requestId)
      const existing = byRequestId.get(requestId)
      if (existing === undefined) {
        pending.push(row)
        continue
      }
      if (existing.qty !== row.qty) {
        throw new PaperError('INVALID_ARGUMENT', `${row.symbol} 与同批次已提交的数量不一致（原 ${existing.qty} 股）`)
      }
      reused.set(row.symbol, existing)
    }
    if (pending.length === 0) {
      return {
        batchId: batch,
        rows: inputs.map(row => this.basketResultRow(row.symbol, reused.get(row.symbol))),
        cashAfterCents: state.cashCents,
      }
    }

    // One quotes call for the whole batch, then prevClose backfill so the price
    // limit check is the same one a single order gets.
    const fetched = await this.fetchQuotes(pending.map(row => row.symbol))
    const live = new Map(fetched.quotes.map(quote => [quote.symbol, quote]))
    const quotes = new Map<string, Quote>()
    await Promise.all(pending.map(async row => {
      const quote = live.get(row.symbol)
      if (quote !== undefined) quotes.set(row.symbol, await this.withPrevClose(quote))
    }))
    const tradeDate = await this.orderDateFor(state, now, phase)

    let totalCostCents = 0
    for (const row of pending) {
      const quote = quotes.get(row.symbol) ?? null
      const check = checkOrder(
        state,
        { symbol: row.symbol, side: 'buy', type: 'market', qty: row.qty },
        quote,
        state.settings,
        tradeDate,
      )
      if (!check.ok) throw this.basketRejection(row.symbol, check.code, check.message)
      totalCostCents += check.amountCents + computeFees(check.amountCents, 'buy', state.settings, profileOf(row.symbol).feeClass).totalCents
    }
    if (totalCostCents > state.cashCents) {
      throw new PaperError(
        'INSUFFICIENT_CASH',
        `整批需要 ${(totalCostCents / 100).toFixed(2)} 元，可用现金 ${(state.cashCents / 100).toFixed(2)} 元`,
      )
    }

    const outcome = await this.options.repo.transact<BasketPlaceOutcome>(current => {
      if (current.blocked) return { events: [], value: { rows: [], blocked: true } }
      const events: LedgerEvent[] = []
      const results: BasketOrderRowResult[] = []
      let working = current
      for (const row of inputs) {
        const requestId = requestIds.get(row.symbol) ?? `${batch}:${row.symbol}`
        const duplicate = Object.values(working.orders).find(order => order.requestId === requestId)
        if (duplicate !== undefined) {
          if (duplicate.qty !== row.qty) {
            throw new PaperError('INVALID_ARGUMENT', `${row.symbol} 与同批次已提交的数量不一致（原 ${duplicate.qty} 股）`)
          }
          results.push(this.basketResultRow(row.symbol, duplicate))
          continue
        }
        const quote = quotes.get(row.symbol)
        // Pending rows passed the quote pre-check; a gap here is a logic error,
        // so refuse instead of submitting half a batch.
        if (quote === undefined) throw new PaperError('QUOTE_UNAVAILABLE', `${row.symbol} 没有可用行情`)
        const result = submit(
          working,
          { symbol: row.symbol, side: 'buy', type: 'market', qty: row.qty, name: quote.name, tradeDate },
          quote,
          requestId,
          now,
          { matchable, phase },
        )
        events.push(...result.events)
        working = result.state
        results.push(this.basketResultRow(row.symbol, result.order))
      }
      return { events, value: { rows: results } }
    })
    if (outcome.value.blocked === true || outcome.state.blocked) throw this.blocked(outcome.state)
    return { batchId: batch, rows: outcome.value.rows, cashAfterCents: outcome.state.cashCents }
  }

  /** Shape-level basket checks that must run before any pre-check touches IO. */
  private basketRows(rows: readonly BasketOrderInput[]): BasketOrderInput[] {
    if (!Array.isArray(rows) || rows.length < 1 || rows.length > 20) {
      throw new PaperError('INVALID_ARGUMENT', 'rows 需要 1 到 20 行')
    }
    const seen = new Set<string>()
    const checked: BasketOrderInput[] = []
    for (const row of rows) {
      const raw = typeof row.symbol === 'string' ? row.symbol.trim() : ''
      if (raw === '') throw new PaperError('INVALID_ARGUMENT', '证券代码不能为空')
      const symbol = this.identifyTradable(raw).id
      if (seen.has(symbol)) throw new PaperError('INVALID_ARGUMENT', `证券代码重复：${symbol}`)
      seen.add(symbol)
      if (!Number.isInteger(row.qty) || row.qty <= 0) {
        throw new PaperError('INVALID_ARGUMENT', `${symbol} 数量必须是正整数`)
      }
      if (row.qty % 100 !== 0) throw new PaperError('INVALID_ARGUMENT', `${symbol} 数量必须是 100 股的整数倍`)
      checked.push({ symbol, qty: row.qty })
    }
    return checked
  }

  private basketResultRow(symbol: string, order: Order | undefined): BasketOrderRowResult {
    if (order === undefined) return { symbol, error: '订单未写入账本' }
    return {
      symbol,
      order: toOrderView(order),
      error: order.status === 'rejected' ? order.reason : undefined,
    }
  }

  /** A row failed pre-check: the batch is refused with that row's code. */
  private basketRejection(symbol: string, code: ErrorCode, message: string): PaperError {
    return new PaperError(code, `${symbol}: ${message}`)
  }

  async cancel(orderId: string): Promise<OrderView> {
    const state = await this.sync()
    if (state.blocked) throw this.blocked(state)
    const outcome = await this.options.repo.transact<CancelOutcome>(current => {
      if (current.blocked) return { events: [], value: { blocked: true } }
      if (current.orders[orderId] === undefined) return { events: [], value: { missing: true } }
      const result = cancelOrder(current, orderId, this.ts())
      if (result.events.length === 0) return { events: [], value: { notPending: true } }
      return { events: result.events, value: {} }
    })
    if (outcome.value.blocked === true) throw this.blocked(outcome.state)
    if (outcome.value.missing === true) throw new PaperError('ORDER_NOT_FOUND', '订单不存在')
    if (outcome.value.notPending === true) throw new PaperError('ORDER_NOT_PENDING', '订单不是挂单状态')
    const order = outcome.state.orders[orderId]
    if (order === undefined) throw new PaperError('ORDER_NOT_FOUND', '订单不存在')
    return toOrderView(order)
  }

  async tick(options: { includePositions?: boolean } = {}): Promise<TickView> {
    const state = await this.sync()
    const now = this.ts()
    const phase = this.phaseFor(state, now)
    // Outside continuous trading nothing can fill and the display does not need
    // a fresh tick either, so the upstream quote call is skipped altogether:
    // a host scheduler beating every 5 s would otherwise drain the anonymous
    // free-tier budget through the night and the weekend.
    if (!canMatch(phase)) {
      return { tradeDate: state.tradeDate, filled: [], expired: [], quotes: [], notices: [] }
    }
    const symbols = this.symbolsInPlay(state, options.includePositions !== false)
    // Nothing to match and no display to refresh: skip the quote call entirely.
    if (symbols.length === 0) {
      return { tradeDate: state.tradeDate, filled: [], expired: [], quotes: [], notices: [] }
    }
    const key = symbols.join(',')
    const nowMs = this.now().getTime()
    // The panel and the host scheduler beat on the same service instance; the
    // gate keeps them on one cadence and backs off once quotes are degraded.
    if (symbols.length > 0 && !this.quoteGate.allow(key, nowMs)) {
      const cached = this.tickQuotes?.key === key ? this.tickQuotes.quotes : []
      return { tradeDate: state.tradeDate, filled: [], expired: [], quotes: cached, notices: [] }
    }
    const quotes = await this.fetchQuotes(symbols)
    if (symbols.length > 0) {
      const live = quotes.state === 'ok' && quotes.quotes.length === symbols.length
        && quotes.quotes.every(quote => quote.source !== 'daily-bar' && quote.source !== 'manual')
      this.quoteGate.record(key, nowMs, live)
      this.tickQuotes = { key, quotes: quotes.quotes }
    }
    const outcome = await this.options.repo.transact(current => {
      if (current.blocked) {
        const reason = reasonText(current.blockedReason)
        return { events: [], value: { filled: [] as Order[], expired: [] as Order[], notices: [`账户已锁定，已跳过撮合${reason === '' ? '' : `（${reason}）`}`] } }
      }
      const released = releaseQueued(current, now, current.tradeDate)
      const ticked = engineTick(released.state, quotes.quotes, now)
      return {
        events: [...released.events, ...ticked.events],
        value: { filled: ticked.filled, expired: ticked.expired, notices: ticked.notices },
      }
    })
    const marked = await this.options.repo.markPrices(quotes.quotes)
    return {
      tradeDate: marked.tradeDate,
      filled: outcome.value.filled.map(order => toOrderView(marked.orders[order.id] ?? order)),
      expired: outcome.value.expired.map(order => toOrderView(marked.orders[order.id] ?? order)),
      quotes: quotes.quotes,
      notices: [...outcome.value.notices, ...(quotes.state === 'ok' ? [] : [this.friendlyNotice(quotes.state, quotes.notice, '行情暂不可用', quotes.noticeCode)])],
    }
  }

  /**
   * Manual "fill in the names" action: ask upstream for every current position
   * and resting order whose name is still unknown. Bounded, and it bypasses the
   * cached miss so a repeated click after the network returns actually retries.
   */
  async fillInstrumentNames(limit: number = INSTRUMENT_FILL_LIMIT): Promise<FillNamesResult> {
    const directory = this.options.directory
    if (directory === undefined) return { asked: 0, filled: 0, missing: 0 }
    const state = await this.sync()
    const symbols = new Set<string>()
    for (const position of Object.values(state.positions)) symbols.add(position.symbol)
    for (const order of Object.values(state.orders)) {
      if (order.status === 'pending' || order.status === 'queued' || order.status === 'partially_filled') symbols.add(order.symbol)
    }
    const missing = [...symbols].filter(symbol => directory.peek(symbol) === undefined)
    const capped = Math.max(1, Math.min(limit, INSTRUMENT_FILL_LIMIT))
    return directory.fill(missing.slice(0, capped), { force: true })
  }

  async orders(): Promise<OrderView[]> {
    const synced = await this.sync()
    const state = this.options.directory?.applyTo(synced) ?? synced
    return Object.values(state.orders)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(toOrderView)
  }

  async trades(): Promise<FillView[]> {
    const state = await this.sync()
    return [...state.fills].reverse().map(toFillView)
  }

  async review(period: '7d' | '30d' | 'all' = '30d'): Promise<ReviewView> {
    const state = await this.sync()
    return toReview(state, period, todayTradeDate(this.now()))
  }

  /** Portfolio analysis: flow-neutral returns, annualized rate and per-holding returns. */
  async analysis(): Promise<StockAnalysisView> {
    const state = await this.sync()
    return toStockAnalysis(state, this.viewOf(state))
  }

  /**
   * Everything the visualization board needs: analysis plus curve, attribution,
   * weight history, trade batches and correlation. The benchmark is a real
   * ETF series fetched best-effort; when market data is unavailable the board
   * still returns and simply omits that line.
   */
  async board(): Promise<StockBoardView> {
    const state = await this.sync()
    const analysis = toStockAnalysis(state, this.viewOf(state))
    const { benchmark, notice } = await this.benchmarkFor(state, analysis)
    return toStockBoard(state, analysis, { benchmark, ...(notice === undefined ? {} : { benchmarkNotice: notice }) })
  }

  private async benchmarkFor(state: AccountState, analysis: StockAnalysisView): Promise<{ benchmark: BenchmarkView | null; notice?: string }> {
    // No trades means no meaningful curve yet; avoid any upstream request.
    if (state.fills.length === 0 || analysis.observations < 2) return { benchmark: null }
    const key = `${state.accountId}:${analysis.asOf}`
    const nowMs = this.now().getTime()
    const cached = this.benchmarkCache
    if (cached?.key === key && nowMs - cached.fetchedAt < cached.ttlMs) {
      return { benchmark: cached.value, ...(cached.notice === undefined ? {} : { notice: cached.notice }) }
    }
    let value: BenchmarkView | null = null
    let notice: string | undefined
    let resultBarsCoverAsOf = false
    try {
      // 510300.SH is the liquid CSI 300 ETF and is supported by the existing ETF daily-bar tool.
      const result = await this.options.data.dailyBars('510300.SH', 250)
      if (result.state === 'ok' && result.bars.length > 0) {
        const equityPoints = liveEquitySeries(state.dayEquity, state.tradeDate, analysis.equityCents)
        const dates = equityPoints.map(point => point.date)
        const firstNavIndex = computePerformanceSeries({
          series: equityPoints,
          flowsByDate: signedFlows(state),
          initialCashCents: state.initialCashCents,
          asOf: state.tradeDate,
        }).points[0]?.index ?? 1
        const perfPoints = computePerformanceSeries({
          series: equityPoints,
          flowsByDate: signedFlows(state),
          initialCashCents: state.initialCashCents,
          asOf: state.tradeDate,
        }).points
        value = alignBenchmark(dates, result.bars, '510300.SH', '沪深300ETF', firstNavIndex, perfPoints.map(point => point.index))
        resultBarsCoverAsOf = result.bars.some(bar => tradeDateOf(bar.time) >= analysis.asOf)
        if (value === null) notice = '基准行情未覆盖账户区间'
      } else {
        notice = '基准行情暂不可用'
      }
    } catch (error) {
      this.options.logger?.warn(`paper-trading: benchmark failed: ${String(error)}`)
      notice = '基准行情暂不可用'
    }
    // Keep a full day only when the fetched bars cover the latest account
    // observation. Around a close roll the upstream daily bar can lag the live
    // trade date; retry that stale-tail case after 15 minutes instead of
    // reusing it for the entire next trading day. Failures back off briefly.
    let coversAsOf = false
    if (value !== null && resultBarsCoverAsOf) coversAsOf = true
    const ttlMs = value === null ? 5 * 60_000 : coversAsOf ? 24 * 60 * 60_000 : 15 * 60_000
    this.benchmarkCache = { key, fetchedAt: nowMs, ttlMs, value, ...(notice === undefined ? {} : { notice }) }
    return { benchmark: value, ...(notice === undefined ? {} : { notice }) }
  }

  async quote(symbols: string[]): Promise<QuoteResult> {
    const ids = symbols.map(symbol => this.identify(symbol).id)
    const result = await this.fetchQuotes(ids)
    // The panel prints the price with the instrument's own precision, so the
    // quote carries it instead of the client re-deriving the class.
    const withDecimals: QuoteResult = {
      ...result,
      quotes: result.quotes.map(quote => ({ ...quote, priceDecimals: profileOf(quote.symbol, quote.name).priceDecimals })),
    }
    return this.sanitiseDataNotice(withDecimals, '行情暂不可用') as QuoteResult
  }

  async dailyBars(symbol: string, limit = 60): Promise<BarsResult> {
    const id = this.identify(symbol).id
    try {
      const result = await this.options.data.dailyBars(id, Math.min(Math.max(1, limit), 250))
      this.noteDataProblem(result)
      return this.sanitiseDataNotice(result, 'K 线数据暂不可用') as BarsResult
    } catch (error) {
      this.options.logger?.warn(`paper-trading: bars failed: ${String(error)}`)
      return { state: 'failed', bars: [], notice: 'K 线数据暂不可用' }
    }
  }

  async minuteBars(symbol: string, date?: string): Promise<BarsResult> {
    const id = this.identify(symbol).id
    try {
      const result = await this.options.data.minuteBars(id, date ?? todayTradeDate(this.now()))
      this.noteDataProblem(result)
      return this.sanitiseDataNotice(result, 'K 线数据暂不可用') as BarsResult
    } catch (error) {
      this.options.logger?.warn(`paper-trading: minute bars failed: ${String(error)}`)
      return { state: 'failed', bars: [], notice: 'K 线数据暂不可用' }
    }
  }

  /**
   * Upstream adapters include FTShare function names and parameter errors in
   * their notices. Those are useful in logs, not in the panel (or to the model
   * reading a tool result), so the user-facing notice stays short.
   */
  private sanitiseDataNotice<T extends { state: string; notice?: string; noticeCode?: string }>(result: T, fallback: string): T {
    if (result.state === 'ok') return result
    return { ...result, notice: this.friendlyNotice(result.state, result.notice, fallback, result.noticeCode) }
  }

  /**
   * Turn an upstream failure into one actionable sentence.
   *
   * The wording lives in `friendlyDataNotice`, shared with the futures service
   * so both accounts explain the same failure the same way.
   */
  private friendlyNotice(state: string, notice: string | undefined, fallback: string, noticeCode?: string): string {
    return friendlyDataNotice({ state, notice, noticeCode }, fallback, this.ts())
  }

  async search(query: string, limit = 10): Promise<Awaited<ReturnType<MarketDataPort['search']>>> {
    return this.options.data.search(query, Math.min(Math.max(1, limit), 50))
  }

  async marketList(input: { board?: string; page?: number; pageSize?: number } = {}) {
    const result = await this.options.data.marketList(input)
    this.noteDataProblem(result)
    // The list is stock-only today, but the quote shape is shared: carry the
    // same precision fact here instead of letting the panel guess the class.
    const withDecimals = {
      ...result,
      quotes: result.quotes.map(quote => ({ ...quote, priceDecimals: profileOf(quote.symbol, quote.name).priceDecimals })),
    }
    return this.sanitiseDataNotice(withDecimals, '行情暂不可用')
  }

  async shortlist(): Promise<string[]> {
    const stored = await this.options.shortlist?.read() ?? []
    // Stored preferences predate the canonical id: keep the entries that still
    // resolve, drop the rest, and never echo a bare code back to the panel.
    const ids: string[] = []
    for (const symbol of stored) {
      const parsed = tryParseSymbol(symbol)
      if (parsed.ok && !ids.includes(parsed.symbol.id)) ids.push(parsed.symbol.id)
    }
    return ids
  }

  async setShortlist(symbols: string[]): Promise<string[]> {
    if (this.options.shortlist === undefined) throw new PaperError('INVALID_ARGUMENT', '备选存储不可用')
    const ids: string[] = []
    for (const symbol of symbols) {
      const id = this.identify(symbol).id
      if (!ids.includes(id)) ids.push(id)
    }
    return this.options.shortlist.write(ids)
  }

  async settingsView(): Promise<PaperSettings> {
    const state = await this.sync()
    return state.settings
  }

  /** Apply an editable settings patch; the starting cash and history stay put. */
  async updateSettings(patch: PaperSettingsPatch): Promise<PaperSettings> {
    return this.writeSettings(state => ({ ...state.settings, ...patch }))
  }

  /** Restore the shipped defaults, keeping the account's starting cash. */
  async resetSettings(): Promise<PaperSettings> {
    return this.writeSettings(state => ({ ...DEFAULT_SETTINGS, initialCashCents: state.settings.initialCashCents }))
  }

  /**
   * One write path for both patching and resetting.
   *
   * The account may be mid-tick: the transaction re-reads the current state, so
   * a settlement between `sync()` and the write cannot resurrect old settings.
   */
  private async writeSettings(build: (state: AccountState) => PaperSettings): Promise<PaperSettings> {
    this.assertUnlocked()
    const state = await this.sync()
    if (state.blocked) throw this.blocked(state)
    const outcome = await this.options.repo.transact(current => {
      if (current.blocked) return { events: [], value: { blocked: true } }
      const result = engineUpdateSettings(current, build(current), this.ts())
      return { events: result.events, value: { blocked: false } }
    })
    if (outcome.value.blocked === true) throw this.blocked(outcome.state)
    return outcome.state.settings
  }

  private async marketStatusAt(state: AccountState, nowIso: string): Promise<MarketStatus> {
    const phase = this.phaseFor(state, nowIso)
    return {
      phase,
      tradeDate: state.tradeDate,
      canSubmit: canSubmit(phase, 'limit'),
      canMatch: canMatch(phase),
      nextBoundary: await this.nextBoundaryFor(nowIso, phase),
      calendar: this.options.calendar.status,
    }
  }

  /**
   * The next wall-clock session start. Closed covers both "before the open"
   * (today 09:15 is still ahead) and "after the close" (next trading day);
   * weekends and holidays are skipped through the calendar port.
   */
  private async nextBoundaryFor(nowIso: string, phase: SessionPhase): Promise<string> {
    const today = todayTradeDate(this.now())
    const at = (date: string, minutes: number) => isoAtShanghai(date, minutes)
    switch (phase) {
      case 'pre_open': return at(today, 9 * 60 + 30)
      case 'continuous_am': return at(today, 11 * 60 + 30)
      case 'lunch': return at(today, 13 * 60)
      case 'continuous_pm': return at(today, 14 * 60 + 57)
      case 'auction_close': return at(today, 15 * 60)
      default: {
        const open = 9 * 60 + 15
        const beforeOpen = shanghaiClock(nowIso).minutes < open
        const tradingToday = await this.options.calendar.isTradingDay(today)
        const date = beforeOpen && tradingToday ? today : await this.options.calendar.nextTradingDay(today)
        return at(date, open)
      }
    }
  }

  async marketStatus(): Promise<MarketStatus> {
    const state = await this.sync()
    return await this.marketStatusAt(state, this.ts())
  }

  async cashFlow(): Promise<CashFlowEntry[]> {
    const state = await this.sync()
    const moves: { ts: string; type: CashFlowEntry['type']; amountCents: number; ref?: string }[] = []
    for (const flow of state.cashFlows) {
      moves.push({
        ts: flow.ts,
        type: flow.type,
        amountCents: flow.type === 'deposit' ? flow.amountCents : -flow.amountCents,
      })
    }
    for (const fill of state.fills) {
      const gross = fill.side === 'buy' ? -(fill.amountCents + fill.fees.totalCents) : fill.amountCents - fill.fees.totalCents
      moves.push({ ts: fill.ts, type: fill.side === 'buy' ? 'buy' : 'sell', amountCents: gross, ref: fill.orderId })
    }
    // Dividends and interest move cash too; without them the last balance row
    // would disagree with the account's cash and read as "money disappeared".
    for (const record of state.income) {
      moves.push({
        ts: record.ts,
        type: record.kind === 'dividend' ? 'dividend' : 'interest',
        amountCents: record.amountCents,
        ...(record.symbol === undefined ? {} : { ref: record.symbol }),
      })
    }
    // Fills and cash moves share the ledger clock; sort so the running balance
    // matches the order the events were actually applied.
    moves.sort((a, b) => a.ts.localeCompare(b.ts))
    let balance = state.initialCashCents
    const rows: CashFlowEntry[] = [
      { ts: state.createdAt, type: 'open', amount: state.initialCashCents / 100, balance: state.initialCashCents / 100 },
    ]
    for (const move of moves) {
      balance += move.amountCents
      rows.push({ ts: move.ts, type: move.type, amount: move.amountCents / 100, balance: balance / 100, ref: move.ref })
    }
    return rows
  }

  async dailyReport(date?: string): Promise<DayReport[]> {
    const state = await this.sync()
    const points = date === undefined ? state.dayEquity : state.dayEquity.filter(point => point.date === date)
    // A deposit or withdrawal is not a day's profit: subtract the net cash move
    // booked on that trade date from the equity change.
    const flowByDate = new Map<string, number>()
    for (const flow of state.cashFlows) {
      const signed = flow.type === 'deposit' ? flow.amountCents : -flow.amountCents
      flowByDate.set(flow.tradeDate, (flowByDate.get(flow.tradeDate) ?? 0) + signed)
    }
    let previous = state.initialCashCents
    const reports: DayReport[] = []
    for (const point of state.dayEquity) {
      if (!points.includes(point)) {
        previous = point.equityCents
        continue
      }
      reports.push({
        date: point.date,
        equity: point.equityCents / 100,
        cash: point.cashCents / 100,
        dayPnl: (point.equityCents - previous - (flowByDate.get(point.date) ?? 0)) / 100,
        fees: (point.feesCents ?? 0) / 100,
        available: point.positions?.reduce((sum, position) => sum + position.available, 0) ?? 0,
        positions: (point.positions ?? []).map(position => {
          const profile = profileOf(position.symbol, position.name)
          return {
            symbol: position.symbol,
            name: position.name,
            qty: position.qty,
            available: position.available,
            avgCost: position.qty > 0 ? position.costCents / position.qty / 100 : 0,
            lastPrice: position.lastPrice,
            unit: profile.unit,
            priceDecimals: profile.priceDecimals,
          }
        }),
        gaps: point.gaps ?? {},
        closeSource: point.closeSource ?? 'missing',
      })
      previous = point.equityCents
    }
    return reports
  }

  async roundtrips(): Promise<RoundTrip[]> {
    const state = await this.sync()
    const lots = new Map<string, { qty: number; cost: number; openedAt?: string }>()
    const trips = new Map<string, RoundTrip>()
    for (const fill of state.fills) {
      const lot = lots.get(fill.symbol) ?? { qty: 0, cost: 0 }
      if (fill.side === 'buy') {
        lot.qty += fill.qty
        lot.cost += fill.amountCents + fill.fees.totalCents
        lot.openedAt ??= fill.ts
        lots.set(fill.symbol, lot)
        continue
      }
      const avg = lot.qty > 0 ? lot.cost / lot.qty : 0
      const cost = Math.round(avg * fill.qty)
      lot.qty -= fill.qty
      lot.cost -= cost
      lots.set(fill.symbol, lot)
      const trip = trips.get(fill.symbol) ?? {
        symbol: fill.symbol,
        name: fill.name,
        qty: 0,
        cost: 0,
        proceeds: 0,
        pnl: 0,
        holdingDays: 0,
      }
      trip.qty += fill.qty
      trip.cost += cost
      trip.proceeds += fill.amountCents - fill.fees.totalCents
      trip.pnl += fill.amountCents - fill.fees.totalCents - cost
      if (lot.openedAt !== undefined) {
        trip.holdingDays = Math.max(trip.holdingDays, Math.round((Date.parse(fill.ts) - Date.parse(lot.openedAt)) / 86_400_000))
      }
      trips.set(fill.symbol, trip)
    }
    return [...trips.values()].map(trip => ({
      ...trip,
      cost: trip.cost / 100,
      proceeds: trip.proceeds / 100,
      pnl: trip.pnl / 100,
    }))
  }

  /**
   * Wipe the account by replacing the ledger with one genesis event.
   *
   * The old file is copied aside first, *before* replay is trusted: a ledger
   * that currently blocks the account (duplicate seq, NaN fill) must still be
   * resettable/exportable. Settings come from the persisted account merged over
   * the current defaults, so a legacy account does not inherit its missing
   * fields. The write is an atomic temp-file rename.
   */
  async reset(confirm: boolean, initialCashCents?: number, cashAnnualRate?: number): Promise<AccountView> {
    this.assertUnlocked()
    if (confirm !== true) throw new PaperError('INVALID_ARGUMENT', '重置需要 confirm=true')
    if (initialCashCents !== undefined && (!Number.isSafeInteger(initialCashCents) || initialCashCents <= 0)) {
      throw new PaperError('INVALID_ARGUMENT', '初始资金必须是正整数（分）')
    }
    if (cashAnnualRate !== undefined && (!Number.isFinite(cashAnnualRate) || cashAnnualRate < 0 || cashAnnualRate > 1)) {
      throw new PaperError('INVALID_ARGUMENT', '现金年利率必须在 0 到 1 之间（0.017 = 1.7%）')
    }
    const ts = this.ts()
    await this.options.repo.backup(ts)
    const previous = await this.options.repo.current().catch(error => {
      this.options.logger?.warn(`paper-trading: reset could not replay the old ledger: ${String(error)}`)
      return undefined
    })
    const merged = normalizeSettings(previous !== undefined && previous.tradeDate !== '' ? previous.settings : this.settings)
    // A reset keeps the previous settings, so an existing 10 万 account would
    // never pick up a new default; the caller may pass the starting cash.
    const settings = {
      ...merged,
      ...(initialCashCents === undefined ? {} : { initialCashCents }),
      ...(cashAnnualRate === undefined ? {} : { cashAnnualRate }),
    }
    const tradeDate = previous !== undefined && previous.tradeDate !== '' ? previous.tradeDate : await this.tradeDateForNow()
    const genesis: LedgerEvent = {
      seq: 1,
      id: 'evt-1',
      ts,
      type: 'account.reset',
      payload: { settings, initialCashCents: settings.initialCashCents, tradeDate, reason: 'user' },
    }
    const next = await this.options.repo.replace([genesis])
    return this.viewOf(next)
  }

  /** Add cash to the account; the amount is yuan from the UI, stored as cents. */
  async deposit(amount: number): Promise<AccountView> {
    this.assertUnlocked()
    return this.moveCash('deposit', amount)
  }

  /** Take cash out, never more than the free cash at the moment of the write. */
  async withdraw(amount: number): Promise<AccountView> {
    this.assertUnlocked()
    return this.moveCash('withdraw', amount)
  }

  private async moveCash(kind: 'deposit' | 'withdraw', amount: number): Promise<AccountView> {
    return runCashMove<AccountState, AccountView, LedgerEvent>({
      sync: () => this.sync(),
      transact: build => this.options.repo.transact(build),
      isBlocked: state => state.blocked,
      blocked: state => this.blocked(state),
      cashCents: state => state.cashCents,
      deposit: depositCash,
      withdraw: withdrawCash,
      viewOf: state => this.viewOf(state),
      ts: () => this.ts(),
    }, kind, this.cashAmountCents(amount))
  }

  /** `amount` is yuan from the UI; the ledger stores integer cents. */
  private cashAmountCents(amount: number): number {
    return this.ledgerAdmin().cashAmountCents(amount)
  }

  /** Read-only export of the raw ledger, for a locked account's banner. */
  async exportLedger(): Promise<LedgerExport> {
    return this.ledgerAdmin().exportLedger()
  }

  /**
   * Where the ledger is and why it is locked — without the raw text.
   *
   * `exportLedger` exists for downloading; this is the answer a human or an
   * agent needs to locate the file and name the failing invariant.
   */
  async ledgerStatus(): Promise<LedgerStatusView> {
    return this.ledgerAdmin().ledgerStatus()
  }

  /**
   * Snapshots that can be restored, newest first, plus the live ledger's state.
   *
   * This is the one call an agent needs before recovery: which backups exist,
   * which replay cleanly, and whether one needs migration first.
   */
  async ledgerSnapshots(): Promise<LedgerSnapshotsView> {
    return this.ledgerAdmin().ledgerSnapshots()
  }

  /**
   * Replace the live ledger with one snapshot.
   *
   * Deliberately reachable while blocked and without `sync()`: recovery must not
   * depend on the current ledger replaying, and the store validates the target
   * before touching the file.
   */
  async restoreLedger(name: string, confirm: boolean): Promise<AccountView> {
    return this.ledgerAdmin().restoreLedger(name, confirm)
  }

  /** Take one manual snapshot (the automatic one runs at most daily). */
  async backupLedger(): Promise<boolean> {
    return this.ledgerAdmin().backupLedger()
  }

  /** Exposed for tests/scenarios: current equity in cents after advancing the clock. */
  async equityCents(): Promise<number> {
    const state = await this.sync()
    return equityCents(state)
  }
}
