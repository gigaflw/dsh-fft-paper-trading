/**
 * Futures account service.
 *
 * Owns the clock advance (day open / settlement / trade-date roll), the data
 * port plumbing and the ledger transactions. Core stays pure; the service is
 * the only place that knows about FTShare, the trading calendar and the wall
 * clock, exactly like the stock-side `PaperService`.
 *
 * @module @dsh-ft/dsh-fft-paper-trading/service/futures-service
 */

import { randomUUID } from 'node:crypto'
import type {
  FuturesContractQuery,
  FuturesAnalysisView,
  FuturesBoardView,
  FuturesMarketChartsView,
  FuturesTermStructureView,
  FuturesContractView,
  FuturesContractsResult,
  FuturesCashFlowEntry,
  FuturesDraft,
  FuturesFillView,
  FuturesLedgerExport,
  FuturesMarketStatus,
  FuturesOrderView,
  FuturesPeriod,
  FuturesPositionView,
  FuturesPreviewView,
  FuturesQuotesResult,
  FuturesReviewView,
  FuturesSettings,
  FuturesSettingsPatch,
  FuturesTickView,
} from '../futures-contract.js'
import { DEFAULT_FUTURES_SETTINGS, FUTURES_ACCOUNT_ID } from '../futures-contract.js'
import type {
  FuturesContractMeta,
  FuturesDataResult,
  FuturesMarketDataPort,
  FuturesRawQuote,
  FuturesRawSettle,
} from '../data/futures-market-data-port.js'
import type { TradingCalendarPort } from '../data/trading-calendar-port.js'
import { addDays, todayTradeDate } from '../core/calendar.js'
import { emptyState, normalizeFuturesSettings } from '../core/futures/ledger.js'
import { cancelOrder, closeDay, depositCash, openAccount, openDay, resetAccount, submit, tick as engineTick, updateSettings as engineUpdateSettings, withdrawCash } from '../core/futures/engine.js'
import { resolveSettleInput } from '../core/futures/fees.js'
import {
  isLegacyFeeSnapshot,
  restateFuturesFees,
  type FuturesFeeRestatementReport,
  type RestateSettleRow,
} from '../core/futures/restate.js'
import { quantizePrice } from '../core/futures/money.js'
import { toFuturesAnalysis } from '../core/futures/analytics.js'
import { toFuturesBoard } from '../core/futures/visualization.js'
import {
  daySessionsFor,
  isoAt,
  OPEN_MINUTES,
  parseDaySessions,
  phaseAt,
  SETTLEMENT_MINUTES,
  type DaySessions,
} from '../core/futures/session.js'
import {
  cashFlowViews,
  fillViews,
  marketStatusAt,
  orderViews,
  positionViews,
  previewOrder,
  quoteView,
  toAccountView,
  toOrderView,
  toReview,
} from '../core/futures/views.js'
import { LedgerAdmin } from './ledger-admin.js'
import { FuturesError, type FuturesServiceErrorCode } from './errors.js'
import { moveCash as runCashMove, openAccountOnce } from './account-moves.js'

export { FuturesError, type FuturesServiceErrorCode }
import { classifyDataProblem, friendlyDataNotice } from './data-source.js'
import type { DataProblem, LedgerSnapshotsView } from '../contract.js'
import type {
  ContractTerms,
  FuturesAccountState,
  FuturesLedgerEvent,
  FuturesOrder,
  LimitInput,
  QuoteInput,
  SettleInput,
} from '../core/futures/types.js'
import type { FuturesStore } from '../store/futures-repo.js'

/** Data calls are chunked to the adapter's documented 20-symbol batch cap. */
const SYMBOL_BATCH = 20
const MAX_CONTRACTS = 500

/** Internal retry signal: the ledger changed while historical fees were fetched. */
class RestatementStaleError extends Error {}

/**
 * Retry gap after a failed contract-index refresh.
 *
 * The index changes once a day, so retrying it on the host's 5 s tick only
 * burns the gateway quota — and a profile without a usable key would keep
 * failing forever. A manual refresh bypasses the window.
 */
export const CONTRACTS_RETRY_MS = 60_000

/** Table/CTP suffix aliases agents may send; the host stores market suffixes. */
const SYMBOL_SUFFIX: Record<string, string> = {
  SHFE: 'SHFE', SHF: 'SHFE', INE: 'INE', DCE: 'DCE',
  CZCE: 'CZCE', CZC: 'CZCE', ZCE: 'CZCE',
  CFFEX: 'CFFEX', CFE: 'CFFEX', CFX: 'CFFEX',
  GFEX: 'GFEX', GFE: 'GFEX',
}

/** Accept any published suffix (and lower case); store the market-data form. */
export function normalizeFuturesSymbol(raw: string): string {
  const text = String(raw ?? '').trim().toUpperCase()
  const dot = text.lastIndexOf('.')
  if (dot <= 0 || dot === text.length - 1) return text
  const suffix = SYMBOL_SUFFIX[text.slice(dot + 1)]
  return suffix === undefined ? text : `${text.slice(0, dot)}.${suffix}`
}

export interface FuturesServiceOptions {
  repo: FuturesStore
  data: FuturesMarketDataPort
  calendar: TradingCalendarPort
  settings?: FuturesSettings
  accountId?: string
  /** Display name shown by agent tools; defaults to the account id. */
  accountName?: string
  now?: () => Date
  logger?: { warn(message: string): void }
  /**
   * Human freeze from the account registry, read live so `accounts/lock`
   * applies immediately. Resting orders keep matching (they are already in the
   * book and can be cancelled); only new state changes are refused.
   */
  isLocked?: () => boolean
  /** Archived accounts are frozen as well; asked before `isLocked`. */
  isArchived?: () => boolean
}

export interface FuturesFeeRestatementView extends FuturesFeeRestatementReport {
  applied: boolean
  backupName?: string
}

interface ContractCache {
  tradeDate: string
  map: Map<string, ContractTerms>
  state: 'ok' | 'stale'
  notice?: string
}

interface AdvanceOutcome {
  state: FuturesAccountState
  notices: string[]
  expired: FuturesOrder[]
}

interface PlaceOutcome {
  orderId?: string
  duplicateId?: string
  blocked?: boolean
  stale?: boolean
}

type CancelOutcome = { missing?: boolean; notPending?: boolean; blocked?: boolean }

interface SettleParams {
  feePerLotCents?: number
  closeTodayFeePerLotCents?: number
  longMarginRate?: number
  /** Raw upstream ad-valorem fee, used only when the per-lot fee is missing or zero. */
  rawFeeRate?: number
  /** Raw close-today ad-valorem fee in the same upstream unit as `rawFeeRate`. */
  rawCloseTodayFeeRate?: number
}

interface SymbolData {
  contract?: ContractTerms
  quote?: QuoteInput
  limit?: LimitInput
  settle?: SettleInput
  sessions: DaySessions
  tradeDaysToDeList?: number
  warnings: string[]
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size))
  return out
}

function reasonText(reason: string | undefined, limit = 120): string {
  if (reason === undefined || reason === '') return ''
  const flat = reason.replace(/\s+/g, ' ').trim()
  return flat.length <= limit ? flat : `${flat.slice(0, limit)}…`
}

function toTerms(meta: FuturesContractMeta): ContractTerms {
  return {
    symbol: meta.symbol,
    name: meta.name,
    product: meta.product,
    exchange: meta.exchange,
    multiplier: meta.multiplier,
    tickSize: meta.tickSize,
    marginRate: meta.marginRate,
    tradeHours: meta.tradeHours,
    deListDate: meta.deListDate,
    volume: meta.volume,
  }
}

function toContractView(terms: ContractTerms): FuturesContractView {
  return {
    symbol: terms.symbol,
    name: terms.name,
    product: terms.product,
    exchange: terms.exchange,
    multiplier: terms.multiplier,
    tickSize: terms.tickSize,
    marginRate: terms.marginRate,
    tradeHours: terms.tradeHours,
    deListDate: terms.deListDate,
  }
}

/** Orchestrates the futures ledger, the market-data port, the calendar and the clock. */
export class FuturesService {
  private readonly settings: FuturesSettings
  private readonly accountId: string
  private accountName: string
  private readonly now: () => Date
  private contractsCache: ContractCache | undefined
  /** Last failed index refresh; gates the retry so ticks cannot hammer it. */
  private contractsFailedAt: number | undefined
  private contractsFailureNotice: string | undefined
  private dataProblem: DataProblem | undefined
  /** Board-only market charts (M1/M2); cached per trade date so opening the tab cannot hammer history APIs. */
  private boardMarketCache: { key: string; value: FuturesMarketChartsView } | undefined

  constructor(private readonly options: FuturesServiceOptions) {
    this.settings = normalizeFuturesSettings(options.settings ?? DEFAULT_FUTURES_SETTINGS)
    this.accountId = options.accountId ?? FUTURES_ACCOUNT_ID
    this.accountName = options.accountName ?? this.accountId
    this.now = options.now ?? (() => new Date())
  }

  /** Stable registry id of this ledger. */
  get id(): string {
    return this.accountId
  }

  /** Display name captured when the service was created. */
  get name(): string {
    return this.accountName
  }

  /** Keep tool-facing identity in step with a registry rename. */
  syncAccountName(name: string): void {
    this.accountName = name
  }

  private admin: LedgerAdmin<FuturesAccountState, ReturnType<typeof toAccountView>> | undefined

  /** Export/snapshot/recovery plumbing shared with the stock plane. */
  private ledgerAdmin(): LedgerAdmin<FuturesAccountState, ReturnType<typeof toAccountView>> {
    if (this.admin === undefined) {
      this.admin = new LedgerAdmin<FuturesAccountState, ReturnType<typeof toAccountView>>({
        repo: this.options.repo,
        isBlocked: state => state.blocked,
        blockedReason: state => state.blockedReason,
        ledgerVersion: state => state.ledgerVersion,
        viewOf: state => this.viewOf(state),
        assertUnlocked: () => this.assertUnlocked(),
        ts: () => this.ts(),
        makeError: (code, message) => new FuturesError(code as FuturesServiceErrorCode, message),
        label: 'paper-trading: futures',
        ...(this.options.logger === undefined ? {} : { logger: this.options.logger }),
      })
    }
    return this.admin
  }

  private ts(): string {
    return this.now().toISOString()
  }

  private viewOf(state: FuturesAccountState): ReturnType<typeof toAccountView> {
    return toAccountView(state, this.options.repo.ledgerPath)
  }

  /**
   * Refuse a state change from a registry-locked account. Mirrors the stock
   * service: the RPC guard is not enough because tools resolve services
   * directly and the futures route bypasses the paper guard.
   */
  private assertUnlocked(): void {
    if (this.options.isArchived?.() === true) {
      throw new FuturesError('ACCOUNT_ARCHIVED', `账户「${this.accountId}」已归档，恢复归档后才能交易`)
    }
    if (this.options.isLocked?.() === true) {
      throw new FuturesError('ACCOUNT_LOCKED', `账户「${this.accountId}」已锁定，不能交易`)
    }
  }

  private blocked(state: FuturesAccountState): FuturesError {
    const reason = reasonText(state.blockedReason)
    return new FuturesError('ACCOUNT_BLOCKED', `账户已锁定，可用 paper_ledger 从备份恢复，或重置后继续${reason === '' ? '' : `（${reason}）`}`)
  }

  // ---------------------------------------------------------------- account --

  async account(): Promise<ReturnType<typeof toAccountView>> {
    return this.viewOf(await this.sync())
  }

  /** Apply an editable settings patch; the starting cash and history stay put. */
  async updateSettings(patch: FuturesSettingsPatch): Promise<FuturesSettings> {
    return this.writeSettings(state => ({ ...state.settings, ...patch }))
  }

  /** Restore the shipped defaults, keeping the account's starting cash. */
  async resetSettings(): Promise<FuturesSettings> {
    return this.writeSettings(state => ({ ...DEFAULT_FUTURES_SETTINGS, initialCashCents: state.settings.initialCashCents }))
  }

  /**
   * One write path for patching and resetting. The transaction re-reads the
   * current state, so a settlement between sync and the write cannot resurrect
   * the old parameters.
   */
  private async writeSettings(build: (state: FuturesAccountState) => FuturesSettings): Promise<FuturesSettings> {
    this.assertUnlocked()
    const state = await this.sync()
    if (state.blocked) throw this.blocked(state)
    const outcome = await this.options.repo.transact<{ blocked: boolean; invalid?: boolean }>(current => {
      if (current.blocked) return { events: [], value: { blocked: true } }
      // Normalise before comparing: a raw 0 must not pass the check and then
      // become 0.8 inside the engine, leaving the stored pair inverted.
      const next = normalizeFuturesSettings(build(current))
      if (!(next.liquidateRiskRatio >= next.warnRiskRatio)) {
        return { events: [], value: { blocked: false, invalid: true } }
      }
      const result = engineUpdateSettings(current, next, this.ts())
      return { events: result.events, value: { blocked: false } }
    })
    if (outcome.value.blocked === true) throw this.blocked(outcome.state)
    if (outcome.value.invalid === true) {
      throw new FuturesError('INVALID_ARGUMENT', '强平风险度不能低于预警风险度')
    }
    return outcome.state.settings
  }

  private async ensureAccount(): Promise<FuturesAccountState> {
    return openAccountOnce<FuturesAccountState, FuturesLedgerEvent>({
      transact: build => this.options.repo.transact(build),
      hasAccount: state => state.tradeDate !== '',
      tradeDateForNow: () => this.tradeDateForNow(this.now()),
      open: (state, tradeDate, ts) => openAccount(state, this.settings, tradeDate, ts, this.accountId),
      now: () => this.now(),
    })
  }

  private async sync(): Promise<FuturesAccountState> {
    await this.ensureAccount()
    return (await this.advanceTo()).state
  }

  /** Trade date a fresh account starts on; after 15:30 it is already the next day. */
  private async tradeDateForNow(now: Date): Promise<string> {
    const today = todayTradeDate(now)
    const nowIso = now.toISOString()
    if (await this.options.calendar.isTradingDay(today)) {
      return nowIso >= isoAt(today, SETTLEMENT_MINUTES) ? this.options.calendar.nextTradingDay(today) : today
    }
    return this.options.calendar.nextTradingDay(today)
  }

  /**
   * Idempotent clock advance: settle every due trade date at 15:30 and open the
   * current one at 09:00.
   *
   * Two phases: the plan (calendar + close/open prices) is built against a clone
   * of the state outside the store's write queue, then the transaction re-checks
   * that nobody wrote meanwhile and appends the pre-built events. A slow data
   * call therefore cannot block reads and writes, and a lost race merely defers
   * the settlement to the next read — never duplicates it.
   */
  private async advanceTo(): Promise<AdvanceOutcome> {
    const snapshot = await this.options.repo.current()
    if (snapshot.tradeDate === '' || snapshot.blocked) {
      return { state: snapshot, notices: [], expired: [] }
    }
    const now = this.now()
    const nowIso = now.toISOString()
    const today = todayTradeDate(now)
    const base = structuredClone(snapshot)
    // Primitive fingerprint: the live state is mutated in place by any
    // concurrent write, so comparing its fields after an await is meaningless.
    const plannedFor = { seq: base.lastSeq, tradeDate: base.tradeDate }
    const plan = await this.planAdvance(base, nowIso, today)
    if (plan.events.length === 0) return { state: snapshot, notices: plan.notices, expired: plan.expired }
    const outcome = await this.options.repo.transact(current => {
      if (current.lastSeq !== plannedFor.seq || current.tradeDate !== plannedFor.tradeDate) {
        return { events: [], value: { applied: false } }
      }
      return { events: plan.events, value: { applied: true } }
    })
    if (outcome.value.applied !== true) return { state: outcome.state, notices: [], expired: [] }
    return { state: outcome.state, notices: plan.notices, expired: plan.expired }
  }

  /** Build the due settlement/open events; all network calls happen here, unlocked. */
  private async planAdvance(
    base: FuturesAccountState,
    nowIso: string,
    today: string,
  ): Promise<{ events: FuturesLedgerEvent[]; notices: string[]; expired: FuturesOrder[] }> {
    const events: FuturesLedgerEvent[] = []
    const notices: string[] = []
    const expired: FuturesOrder[] = []
    let current = base
    const apply = (result: {
      events: FuturesLedgerEvent[]
      state: FuturesAccountState
      notices?: string[]
      expired?: FuturesOrder[]
    }): void => {
      events.push(...result.events)
      current = result.state
      if (result.notices !== undefined) notices.push(...result.notices)
      if (result.expired !== undefined) expired.push(...result.expired)
    }
    for (let guard = 0; guard < 400; guard += 1) {
      const settlementAt = isoAt(current.tradeDate, SETTLEMENT_MINUTES)
      if (current.tradeDate < today || (current.tradeDate === today && nowIso >= settlementAt)) {
        const closes = await this.fetchCloses(current)
        const next = await this.options.calendar.nextTradingDay(current.tradeDate)
        apply(closeDay(current, {
          date: current.tradeDate,
          nextTradeDate: next,
          ts: settlementAt,
          recordedAt: nowIso,
          closes: closes.prices,
          closeSource: closes.source,
          warnings: closes.notice === undefined ? [] : [closes.notice],
        }))
        continue
      }
      if (current.tradeDate === today) {
        if (nowIso >= isoAt(today, OPEN_MINUTES) && current.lastOpenedDate !== today) {
          const opens = await this.fetchOpens(current)
          apply(openDay(current, {
            date: today,
            ts: isoAt(today, OPEN_MINUTES),
            recordedAt: nowIso,
            opens: opens.prices,
          }))
          if (opens.notice !== undefined) notices.push(opens.notice)
        }
        break
      }
      break
    }
    return { events, notices, expired }
  }

  /** Symbols whose price the account cares about: open orders and held positions. */
  private symbolsInPlay(state: FuturesAccountState): string[] {
    const symbols = new Set<string>()
    for (const position of Object.values(state.positions)) symbols.add(position.symbol)
    for (const order of Object.values(state.orders)) {
      if (order.status === 'pending') symbols.add(order.symbol)
    }
    return [...symbols]
  }

  // ------------------------------------------------------------------- data --

  private async callBatched<T>(
    symbols: readonly string[],
    call: (batch: string[]) => Promise<FuturesDataResult<T[]>>,
  ): Promise<FuturesDataResult<T[]>> {
    const unique = [...new Set(symbols)]
    if (unique.length === 0) return { state: 'ok', value: [] }
    const values: T[] = []
    const notices: string[] = []
    let failureState: FuturesDataResult<T[]>['state'] | undefined
    let noticeCode: string | undefined
    for (const batch of chunks(unique, SYMBOL_BATCH)) {
      try {
        const result = await call(batch)
        if (result.state !== 'ok') {
          failureState ??= result.state
          if (result.notice !== undefined) notices.push(result.notice)
          if (result.noticeCode !== undefined && noticeCode === undefined) noticeCode = result.noticeCode
          continue
        }
        if (result.notice !== undefined && result.notice !== '') notices.push(result.notice)
        values.push(...(result.value ?? []))
      } catch (error) {
        this.options.logger?.warn(`paper-trading: futures market data failed: ${String(error)}`)
        failureState ??= 'failed'
        notices.push(error instanceof Error ? error.message : String(error))
      }
    }
    const notice = notices.length === 0 ? undefined : [...new Set(notices)].join('；')
    if (values.length > 0) {
      return {
        state: 'ok',
        value: values,
        ...(notice === undefined ? {} : { notice }),
        ...(noticeCode === undefined ? {} : { noticeCode }),
      }
    }
    return {
      state: failureState ?? 'failed',
      value: [],
      ...(notice === undefined ? {} : { notice }),
      ...(noticeCode === undefined ? {} : { noticeCode }),
    }
  }

  /** Latest observed market-data failure; drives the panel banner. */
  problem(): DataProblem | undefined {
    return this.dataProblem
  }

  /** Forget an old data source's failure after the adapter is swapped. */
  clearDataProblem(): void {
    this.dataProblem = undefined
  }

  private noteDataProblem(result: { state: string; notice?: string; noticeCode?: string }): void {
    const problem = classifyDataProblem(result, this.ts())
    if (problem !== undefined) this.dataProblem = problem
    else if (result.state === 'ok') this.dataProblem = undefined
  }

  private async fetchQuoteMap(symbols: readonly string[], snapshot?: ReadonlyMap<string, FuturesRawQuote>, snapshotFailure?: { state: FuturesDataResult<FuturesRawQuote[]>['state']; notice?: string; noticeCode?: string }, snapshotFailures?: ReadonlyMap<string, { state: 'denied' | 'failed' | 'missing'; notice?: string; noticeCode?: string }>): Promise<{
    state: FuturesDataResult<QuoteInput[]>['state']
    quotes: Map<string, QuoteInput>
    notice?: string
    noticeCode?: string
  }> {
    let result: FuturesDataResult<FuturesRawQuote[]>
    if (snapshot !== undefined) {
      const rows = symbols.flatMap(symbol => {
        const quote = snapshot.get(symbol)
        return quote === undefined ? [] : [{ ...quote }]
      })
      const missing = symbols.filter(symbol => !snapshot.has(symbol))
      const perSymbol = missing.map(symbol => snapshotFailures?.get(symbol)).filter((item): item is NonNullable<typeof item> => item !== undefined)
      const notices = [...new Set(perSymbol.flatMap(item => item.notice === undefined ? [] : [item.notice]))]
      const noticeCode = perSymbol.find(item => item.noticeCode !== undefined)?.noticeCode
      if (rows.length > 0) {
        result = {
          state: 'ok',
          value: rows,
          ...(missing.length === 0 ? {} : { notice: notices.join('；') || '部分合约本轮无可用行情' }),
          ...(noticeCode === undefined ? {} : { noticeCode }),
        }
      } else {
        const hasFailed = perSymbol.some(item => item.state === 'failed')
        const state = perSymbol.length > 0
          ? (hasFailed ? 'failed' : perSymbol.every(item => item.state === 'denied') ? 'denied' : 'failed')
          : (snapshotFailure?.state === 'denied' ? 'denied' : snapshotFailure?.state ?? 'failed')
        result = {
          state,
          value: [],
          notice: notices.join('；') || snapshotFailure?.notice || '本轮行情不可用',
          ...(noticeCode === undefined && snapshotFailure?.noticeCode === undefined ? {} : { noticeCode: noticeCode ?? snapshotFailure?.noticeCode }),
        }
      }
    } else {
      result = await this.callBatched(symbols, batch => this.options.data.quotes(batch))
    }
    this.noteDataProblem(result)
    const quotes = new Map<string, QuoteInput>()
    for (const row of result.value ?? []) {
      if (row.symbol === undefined || !Number.isFinite(row.last) || row.last <= 0) continue
      quotes.set(row.symbol, {
        last: row.last,
        preSettlement: row.preSettlement,
        volume: row.volume,
        openInterest: row.openInterest,
        marketTs: row.marketTs,
      })
    }
    return { state: result.state, quotes, notice: result.notice, ...(result.noticeCode === undefined ? {} : { noticeCode: result.noticeCode }) }
  }

  private async fetchLimitMap(symbols: readonly string[]): Promise<{ state: string; limits: Map<string, LimitInput>; notice?: string; noticeCode?: string }> {
    const result = await this.callBatched(symbols, batch => this.options.data.limits(batch))
    const limits = new Map<string, LimitInput>()
    for (const row of result.value ?? []) {
      if (row.symbol === undefined || !Number.isFinite(row.upper) || !Number.isFinite(row.lower)) continue
      limits.set(row.symbol, { upper: row.upper, lower: row.lower, marginRate: row.marginRate, source: row.source })
    }
    return { state: result.state, limits, notice: result.notice, ...(result.noticeCode === undefined ? {} : { noticeCode: result.noticeCode }) }
  }

  private async fetchSettleMap(symbols: readonly string[], tradeDate: string): Promise<{ state: string; settles: Map<string, SettleParams>; notice?: string; noticeCode?: string }> {
    const result = await this.callBatched(symbols, batch => this.options.data.settle(batch, tradeDate))
    const settles = new Map<string, SettleParams>()
    for (const row of result.value ?? []) {
      if (row.symbol === undefined) continue
      settles.set(row.symbol, {
        feePerLotCents: row.feePerLotCents,
        closeTodayFeePerLotCents: row.closeTodayFeePerLotCents,
        longMarginRate: row.longMarginRate,
        rawFeeRate: row.feeRate,
        rawCloseTodayFeeRate: row.closeTodayFeeRate,
      })
    }
    return { state: result.state, settles, notice: result.notice, ...(result.noticeCode === undefined ? {} : { noticeCode: result.noticeCode }) }
  }

  private async fetchCloses(state: FuturesAccountState): Promise<{ prices: Record<string, number>; source: 'daily' | 'quote' | 'missing'; notice?: string }> {
    const symbols = this.symbolsInPlay(state)
    if (symbols.length === 0) return { prices: {}, source: 'daily' }
    const result = await this.callBatched(symbols, batch => this.options.data.closes(batch, state.tradeDate))
    // The shared hub resolves K-line → minutes → latest quote per contract and
    // freezes the final price. Its answer is authoritative; never fall back a
    // second time per account, which would break cross-account consistency.
    const sharedCloses = this.options.data.resolvesCloses === true
    if (sharedCloses) {
      const prices: Record<string, number> = {}
      for (const row of result.value ?? []) {
        if (row.symbol === undefined || !Number.isFinite(row.close) || row.close <= 0) continue
        prices[row.symbol] = row.close
      }
      const missing = symbols.filter(symbol => prices[symbol] === undefined)
      if (missing.length === 0) {
        const rows = result.value ?? []
        const daily = rows.length > 0 && rows.every(row => row.source === 'daily')
        return { prices, source: daily ? 'daily' : 'quote' }
      }
      const notice = result.notice ?? friendlyDataNotice(result, '部分收盘价缺失，使用最近一次盯市价', this.ts())
      // Any missing final close makes the day's risk liquidation conservative:
      // positions without a frozen close must not be force-liquidated at a stale mark.
      return { prices, source: 'missing', notice }
    }
    if (result.state !== 'ok') {
      const notice = friendlyDataNotice(result, '收盘价不可用，结算使用最近一次盯市价', this.ts())
      const quoteResult = await this.fetchQuoteMap(symbols)
      if (quoteResult.state === 'ok' && quoteResult.quotes.size > 0) {
        const prices = Object.fromEntries([...quoteResult.quotes].map(([symbol, quote]) => [symbol, quote.last]))
        return { prices, source: 'quote', notice }
      }
      return { prices: {}, source: 'missing', notice }
    }
    const prices: Record<string, number> = {}
    for (const row of result.value ?? []) {
      if (row.symbol === undefined || !Number.isFinite(row.close) || row.close <= 0) continue
      prices[row.symbol] = row.close
    }
    const missing = symbols.filter(symbol => prices[symbol] === undefined)
    if (missing.length === 0) return { prices, source: 'daily' }
    const quoteResult = await this.fetchQuoteMap(missing)
    if (quoteResult.state !== 'ok') {
      return { prices, source: 'missing', notice: friendlyDataNotice(quoteResult, '部分收盘价缺失，使用最近一次盯市价', this.ts()) }
    }
    for (const [symbol, quote] of quoteResult.quotes) prices[symbol] = quote.last
    return { prices, source: 'quote', notice: result.notice ?? '部分收盘价缺失，已用最新价替代' }
  }

  private async fetchOpens(state: FuturesAccountState): Promise<{ prices: Record<string, number>; notice?: string }> {
    const symbols = this.symbolsInPlay(state)
    if (symbols.length === 0) return { prices: {} }
    const sharedOpens = this.options.data.opens
    if (typeof sharedOpens === 'function') {
      const frozen = await sharedOpens.call(this.options.data, symbols, state.tradeDate)
      const prices: Record<string, number> = {}
      for (const row of frozen.value ?? []) {
        if (row.symbol !== undefined && Number.isFinite(row.last) && row.last > 0) prices[row.symbol] = row.last
      }
      const missing = symbols.filter(symbol => prices[symbol] === undefined)
      if (missing.length === 0) return { prices }
      return { prices, notice: frozen.notice ?? '部分开盘价缺失，沿用上一收盘价' }
    }
    const quoteResult = await this.fetchQuoteMap(symbols)
    if (quoteResult.state !== 'ok') {
      return { prices: {}, notice: friendlyDataNotice(quoteResult, '开盘价不可用，沿用上一收盘价', this.ts()) }
    }
    return { prices: Object.fromEntries([...quoteResult.quotes].map(([symbol, quote]) => [symbol, quote.last])) }
  }

  private async ensureContracts(tradeDate: string, refresh = false): Promise<ContractCache> {
    const cached = this.contractsCache
    const sharedIndex = this.options.data.ownsMarketState === true
    if (!sharedIndex && cached !== undefined && cached.tradeDate === tradeDate && !refresh) return cached
    const nowMs = this.now().getTime()
    // A failed index must not be retried on every tick: the table changes once
    // a day, so the 5 s beat only burns the gateway quota and logs. A manual
    // refresh still bypasses the window.
    if (!sharedIndex && !refresh && this.contractsFailedAt !== undefined && nowMs - this.contractsFailedAt < CONTRACTS_RETRY_MS) {
      return this.staleContracts(tradeDate, cached, `合约索引暂不可用：${this.contractsFailureNotice ?? '上游暂不可用'}`)
    }
    let result: FuturesDataResult<FuturesContractMeta[]>
    try {
      result = await this.options.data.contracts(refresh)
    } catch (error) {
      this.options.logger?.warn(`paper-trading: futures contract index failed: ${String(error)}`)
      result = { state: 'failed', notice: error instanceof Error ? error.message : String(error) }
    }
    if ((result.state === 'ok' || result.state === 'stale') && result.value !== undefined) {
      this.contractsFailedAt = undefined
      this.contractsFailureNotice = undefined
      const map = new Map<string, ContractTerms>()
      for (const meta of result.value) {
        if (meta.symbol === undefined || !(meta.multiplier > 0) || !(meta.tickSize > 0)) continue
        map.set(meta.symbol, toTerms(meta))
      }
      this.contractsCache = { tradeDate, map, state: result.state === 'ok' ? 'ok' : 'stale', ...(result.notice === undefined ? {} : { notice: result.notice }) }
      return this.contractsCache
    }
    if (result.noticeCode === 'ACCESS_NOT_READY') {
      // Local base not ready: do not enter the 60s upstream failure cooldown.
      const cause = friendlyDataNotice(result, '设置服务暂不可用', this.ts())
      if (cached !== undefined && cached.tradeDate === tradeDate) return { ...cached, state: 'stale', notice: `合约索引暂不可用：${cause}` }
      return { tradeDate, map: new Map(), state: 'stale', notice: `合约索引暂不可用：${cause}` }
    }
    const cause = friendlyDataNotice(result, '上游暂不可用', this.ts())
    if (!sharedIndex) {
      this.contractsFailedAt = nowMs
      this.contractsFailureNotice = cause
    }
    if (cached !== undefined && cached.tradeDate === tradeDate) {
      // The adapter composes this cause with the raw upstream text, which carries
      // interface names and codes; keep the cache date, run the cause through the
      // shared filter so the tool summary stays readable.
      return { ...cached, state: 'stale', notice: `合约索引刷新失败，沿用 ${cached.tradeDate} 缓存（${cause}）` }
    }
    return { tradeDate, map: new Map(), state: 'stale', notice: `合约索引不可用：${cause}` }
  }

  /** Stale answer inside the retry window; yesterday's cache is reused in place. */
  private staleContracts(tradeDate: string, cached: ContractCache | undefined, notice: string): ContractCache {
    if (cached !== undefined && cached.tradeDate === tradeDate) return { ...cached, state: 'stale', notice }
    return { tradeDate, map: new Map(), state: 'stale', notice }
  }

  private async symbolData(state: FuturesAccountState, symbol: string, nowIso: string): Promise<SymbolData> {
    const contracts = await this.ensureContracts(state.tradeDate)
    const contract = contracts.map.get(symbol)
    const sessions = daySessionsFor(contract)
    const warnings: string[] = []
    if (contracts.state === 'stale' && contracts.notice !== undefined) warnings.push(contracts.notice)
    const fetchSymbols = symbol === '' ? [] : [symbol]
    const [quoteResult, limitResult, settleResult] = await Promise.all([
      this.fetchQuoteMap(fetchSymbols),
      this.fetchLimitMap(fetchSymbols),
      this.fetchSettleMap(fetchSymbols, state.tradeDate),
    ])
    const sources = [
      { result: quoteResult, fallback: '行情暂不可用' },
      { result: limitResult, fallback: '涨跌停数据暂不可用' },
      { result: settleResult, fallback: '结算参数暂不可用' },
    ]
    for (const { result, fallback } of sources) {
      if (result.state !== 'ok') warnings.push(friendlyDataNotice(result, fallback, nowIso))
    }
    const tradeDaysToDeList = await this.tradeDaysToDeList(state.tradeDate, contract)
    const quote = quoteResult.quotes.get(symbol)
    // Some exchanges (e.g. RB on SHFE) publish `trading_fee = 0` plus an
    // ad-valorem `trading_fee_rate`. The shared resolver normalizes the
    // upstream unit to a decimal fraction; the engine applies it to the actual
    // fill's turnover. The per-lot field is only a current-price estimate for
    // display and max-lot.
    const params = settleResult.settles.get(symbol)
    const resolved = resolveSettleInput(params, {
      ...(contract === undefined ? {} : { exchange: contract.exchange }),
      ...(contract === undefined || quote === undefined ? {} : { estimate: { price: quote.last, multiplier: contract.multiplier } }),
      fallbackFeePerLotCents: state.settings.defaultFeePerLotCents,
    })
    warnings.push(...resolved.warnings)
    const settle = resolved.settle
    return {
      contract,
      quote,
      limit: limitResult.limits.get(symbol),
      settle,
      sessions,
      tradeDaysToDeList,
      warnings: [...new Set(warnings)],
    }
  }

  private async tradeDaysToDeList(tradeDate: string, contract: ContractTerms | undefined): Promise<number | undefined> {
    const deListDate = contract?.deListDate
    if (deListDate === undefined || deListDate === '') return undefined
    if (deListDate <= tradeDate) return 0
    try {
      const days = await this.options.calendar.tradingDays(tradeDate, deListDate)
      if (days.length === 0) return undefined
      // Inclusive list; the distance is the number of trading days after today.
      return Math.max(0, days.length - 1)
    } catch {
      return undefined
    }
  }

  // ---------------------------------------------------------------- reading --

  async contracts(query: FuturesContractQuery = {}): Promise<FuturesContractsResult> {
    const state = await this.sync()
    const cache = await this.ensureContracts(state.tradeDate, query.refresh === true)
    const text = query.query?.trim().toLowerCase() ?? ''
    const limit = Math.min(Math.max(1, Math.trunc(query.limit ?? 50)), MAX_CONTRACTS)
    const rows = [...cache.map.values()].filter(terms => {
      if (query.exchange !== undefined && terms.exchange !== query.exchange) return false
      if (text === '') return true
      return terms.symbol.toLowerCase().includes(text)
        || (terms.name ?? '').toLowerCase().includes(text)
        || terms.product.toLowerCase().includes(text)
    })
    rows.sort((a, b) => a.symbol.localeCompare(b.symbol))
    return {
      state: cache.state,
      contracts: rows.slice(0, limit).map(toContractView),
      notice: cache.notice,
    }
  }

  async quote(symbols: readonly string[]): Promise<FuturesQuotesResult> {
    const cleaned = [...new Set(symbols.map(normalizeFuturesSymbol).filter(symbol => symbol !== ''))]
    const result = await this.fetchQuoteMap(cleaned)
    const cache = await this.ensureContracts(todayTradeDate(this.now()))
    const quotes = cleaned.flatMap(symbol => {
      const quote = result.quotes.get(symbol)
      if (quote === undefined) return []
      const terms = [...cache.map.values()].find(item => item.symbol === symbol)
      return [quoteView(symbol, quote, terms?.name)]
    })
    const notice = result.state === 'ok'
      ? result.notice
      : friendlyDataNotice(result, '行情暂不可用', this.ts())
    return { state: result.state, quotes, notice }
  }

  async status(): Promise<FuturesMarketStatus> {
    const state = await this.sync()
    return {
      ...marketStatusAt(state.tradeDate, parseDaySessions(undefined), this.ts()),
      calendar: this.options.calendar.status,
    }
  }

  async positions(): Promise<FuturesPositionView[]> {
    return positionViews(await this.sync())
  }

  async orders(): Promise<FuturesOrderView[]> {
    return orderViews(await this.sync())
  }

  async trades(): Promise<FuturesFillView[]> {
    return fillViews(await this.sync())
  }

  async review(period: FuturesPeriod = '30d'): Promise<FuturesReviewView> {
    const state = await this.sync()
    return toReview(state, period, todayTradeDate(this.now()))
  }

  /** Portfolio analysis: flow-neutral returns, annualized rate and per-position returns. */
  async analysis(): Promise<FuturesAnalysisView> {
    return toFuturesAnalysis(await this.sync())
  }

  /** Everything the futures visualization board needs: ledger aggregates + optional daily-bar market charts. */
  async board(): Promise<FuturesBoardView> {
    const state = await this.sync()
    const analysis = toFuturesAnalysis(state)
    const market = await this.boardMarketCharts(state, analysis)
    return toFuturesBoard(state, analysis, { market })
  }

  private async boardMarketCharts(state: FuturesAccountState, analysis: FuturesAnalysisView): Promise<FuturesMarketChartsView> {
    const empty: FuturesMarketChartsView = { available: false, notice: '暂无持仓品种，暂不展示行情类图表', termStructures: [], contract: null }
    if (analysis.holdings.length === 0) return empty
    const dailyBars = this.options.data.dailyBars
    if (dailyBars === undefined) return { available: false, notice: '当前行情源不支持历史日 K，行情类图表暂不可用', termStructures: [], contract: null }
    // M1: the two products occupying the most margin. M2: the single largest held contract.
    const marginByProduct = new Map<string, number>()
    for (const holding of analysis.holdings) marginByProduct.set(holding.product, (marginByProduct.get(holding.product) ?? 0) + holding.marginCents)
    const topProducts = [...marginByProduct.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2).map(([product]) => product)
    const topHolding = [...analysis.holdings].sort((a, b) => b.marginCents - a.marginCents)[0]
    const key = `${this.accountId}:${state.tradeDate}:${topProducts.join(',')}:${topHolding.symbol}`
    if (this.boardMarketCache?.key === key) return this.boardMarketCache.value
    const notices: string[] = []
    const termStructures: FuturesTermStructureView[] = []
    const contractsResult = await this.options.data.contracts()
    const metas = contractsResult.state === 'ok' ? (contractsResult.value ?? []) : []
    if (contractsResult.state !== 'ok') notices.push(contractsResult.notice ?? '合约索引暂不可用')
    for (const product of topProducts) {
      const candidates = metas.filter(meta => meta.product === product && (meta.deListDate === undefined || meta.deListDate >= state.tradeDate)).sort((a, b) => (a.deListDate ?? '').localeCompare(b.deListDate ?? '') || a.symbol.localeCompare(b.symbol)).slice(0, 6)
      if (candidates.length === 0) continue
      const points: FuturesTermStructureView['points'] = []
      let asOfDate = ''
      for (const meta of candidates) {
        try {
          const result = await dailyBars.call(this.options.data, meta.symbol, 5)
          if (result.state !== 'ok' || !result.value || result.value.length === 0) continue
          const bar = [...result.value].reverse().find(item => item.date <= state.tradeDate)
          if (bar === undefined || !(bar.close > 0)) continue
          points.push({ symbol: meta.symbol, ...(meta.name === undefined ? {} : { name: meta.name }), label: meta.symbol.split('.')[0], close: bar.close, ...(bar.volume === undefined ? {} : { volume: bar.volume }), ...(bar.openInterest === undefined ? {} : { openInterest: bar.openInterest }) })
          if (bar.date > asOfDate) asOfDate = bar.date
        } catch { /* optional market chart: skip this contract */ }
      }
      if (points.length >= 2) {
        const first = analysis.holdings.find(h => h.product === product)
        termStructures.push({ product, name: first?.name ?? product.toUpperCase(), asOfDate: asOfDate || state.tradeDate, points })
      }
    }
    let contract: FuturesMarketChartsView['contract'] = null
    try {
      const result = await dailyBars.call(this.options.data, topHolding.symbol, 60)
      if (result.state === 'ok' && result.value && result.value.length > 0) {
        const bars = result.value.filter(bar => bar.close > 0 && bar.date <= state.tradeDate).map(bar => ({ date: bar.date, close: bar.close, ...(bar.volume === undefined ? {} : { volume: bar.volume }), ...(bar.openInterest === undefined ? {} : { openInterest: bar.openInterest }) }))
        if (bars.length > 0) contract = { symbol: topHolding.symbol, ...(topHolding.name === undefined ? {} : { name: topHolding.name }), product: topHolding.product, bars }
      }
    } catch { /* optional */ }
    if (termStructures.length === 0 && contract === null) notices.push('历史日 K 暂不可用，行情类图表稍后再试')
    const value: FuturesMarketChartsView = { available: termStructures.length > 0 || contract !== null, ...(notices.length > 0 ? { notice: [...new Set(notices)].join('；') } : {}), termStructures, contract }
    // Only cache complete, clean results. Partial failures retry on the next open/refresh; shared dailyBars has its own short backoff.
    if (value.available && value.notice === undefined) this.boardMarketCache = { key, value }
    return value
  }

  async exportLedger(): Promise<FuturesLedgerExport> {
    return this.ledgerAdmin().exportLedger()
  }

  /** Snapshots that can be restored, newest first, plus the live ledger's state. */
  async ledgerSnapshots(): Promise<LedgerSnapshotsView> {
    return this.ledgerAdmin().ledgerSnapshots()
  }

  /** Replace the live futures ledger with one snapshot; allowed while blocked. */
  async restoreLedger(name: string, confirm: boolean): Promise<ReturnType<typeof toAccountView>> {
    return this.ledgerAdmin().restoreLedger(name, confirm)
  }

  /** Take one manual snapshot (the automatic one runs at most daily). */
  async backupLedger(): Promise<boolean> {
    return this.ledgerAdmin().backupLedger()
  }

  /**
   * Recompute legacy zero-fee fills from the daily exchange parameters in
   * force at each order's trade date.
   *
   * Without `confirm` this is a read-only preview. With it, the corrected
   * event log replaces the live one under the repository write queue, after
   * replay validation and a pre-restatement backup.
   */
  async restateFees(confirm = false): Promise<FuturesFeeRestatementView> {
    if (confirm) this.assertUnlocked()
    const state = await this.options.repo.current()
    if (state.blocked) throw this.blocked(state)
    if (!confirm) {
      const events = await this.options.repo.readEvents()
      const planned = await this.planFeeRestatement(events, state.lastSeq)
      return { ...planned.report, applied: false }
    }
    type Outcome = { state: FuturesAccountState; value: FuturesFeeRestatementReport; backedUp: boolean; backupName?: string }
    let outcome: Outcome | undefined
    // Fetch history outside the write queue, then swap the pure result in only
    // if no event landed meanwhile. A racing write retries from a fresh read;
    // after a few attempts fall back to holding the queue during the fetch.
    for (let attempt = 0; attempt < 3 && outcome === undefined; attempt += 1) {
      const snapshot = await this.options.repo.readEvents()
      const throughSeq = snapshot[snapshot.length - 1]?.seq ?? 0
      const rows = await this.fetchFeeRestatementRows(snapshot, throughSeq)
      try {
        outcome = await this.options.repo.rewriteEvents((events) => {
          const currentSeq = events[events.length - 1]?.seq ?? 0
          if (events.length !== snapshot.length || currentSeq !== throughSeq) throw new RestatementStaleError()
          const planned = this.applyFeeRestatement(events, throughSeq, rows)
          return { events: planned.events, value: planned.report, changed: planned.report.changed }
        })
      } catch (error) {
        if (!(error instanceof RestatementStaleError) || attempt === 2) throw error
      }
    }
    if (outcome === undefined) {
      outcome = await this.options.repo.rewriteEvents(async (events) => {
        const planned = await this.planFeeRestatement(events, events[events.length - 1]?.seq ?? 0)
        return { events: planned.events, value: planned.report, changed: planned.report.changed }
      })
    }
    return {
      ...outcome.value,
      applied: outcome.backedUp,
      ...(outcome.backupName === undefined ? {} : { backupName: outcome.backupName }),
    }
  }

  private async planFeeRestatement(events: readonly FuturesLedgerEvent[], throughSeq: number) {
    const rows = await this.fetchFeeRestatementRows(events, throughSeq)
    return this.applyFeeRestatement(events, throughSeq, rows)
  }

  private applyFeeRestatement(
    events: readonly FuturesLedgerEvent[],
    throughSeq: number,
    rows: ReadonlyMap<string, RestateSettleRow>,
  ) {
    return restateFuturesFees(events, this.accountId, (symbol, tradeDate) => rows.get(`${tradeDate}|${symbol}`), {
      ts: this.ts(),
      throughSeq,
    })
  }

  private async fetchFeeRestatementRows(events: readonly FuturesLedgerEvent[], throughSeq: number): Promise<Map<string, RestateSettleRow>> {
    const filledOrderIds = new Set<string>()
    for (const event of events) {
      if (event.seq > throughSeq) continue
      if (event.type === 'order.filled') filledOrderIds.add(event.payload.orderId)
      if (event.type === 'position.forced_liquidation') {
        for (const order of event.payload.orders) filledOrderIds.add(order.id)
      }
    }
    const needed = new Map<string, Set<string>>()
    for (const event of events) {
      if (event.seq > throughSeq || event.type !== 'order.submitted') continue
      const order = event.payload.order
      if (!filledOrderIds.has(order.id) || !isLegacyFeeSnapshot(order)) continue
      const symbols = needed.get(order.tradeDate) ?? new Set<string>()
      symbols.add(order.symbol)
      needed.set(order.tradeDate, symbols)
    }
    const rows = new Map<string, RestateSettleRow>()
    for (const [tradeDate, symbols] of [...needed].sort(([a], [b]) => a.localeCompare(b))) {
      // Daily settlement parameters are published after the close and govern
      // the next session. A fill on trade date D was therefore charged under
      // the latest table strictly before D (the same table live matching used
      // intraday), never D's own closing snapshot.
      const tableDate = await this.previousTradingDay(tradeDate)
      let result: FuturesDataResult<FuturesRawSettle[]>
      try {
        result = await this.options.data.settle([...symbols], tableDate)
      } catch {
        continue
      }
      for (const row of result.value ?? []) {
        rows.set(`${tradeDate}|${row.symbol}`, row)
      }
    }
    return rows
  }

  /** Last trading day strictly before `date`; weekday fallback still lets the adapter walk back over holidays. */
  private async previousTradingDay(date: string): Promise<string> {
    try {
      const days = await this.options.calendar.tradingDays(addDays(date, -30), addDays(date, -1))
      const previous = days[days.length - 1]
      if (previous !== undefined) return previous
    } catch {
      // Fall through to the previous calendar day; the adapter skips empty tables.
    }
    return addDays(date, -1)
  }

  // ---------------------------------------------------------------- writing --

  private assertLotQty(qty: number): void {
    if (!Number.isInteger(qty) || qty <= 0) {
      throw new FuturesError('INVALID_ARGUMENT', '手数必须是正整数')
    }
  }

  async preview(input: FuturesDraft): Promise<FuturesPreviewView> {
    this.assertLotQty(input.qty)
    const draft = { ...input, symbol: normalizeFuturesSymbol(input.symbol) }
    const state = await this.sync()
    const symbol = draft.symbol
    const data = await this.symbolData(state, symbol, this.ts())
    return previewOrder({
      state,
      draft,
      contract: data.contract,
      quote: data.quote,
      limit: data.limit,
      settle: data.settle,
      sessions: data.sessions,
      nowIso: this.ts(),
      tradeDaysToDeList: data.tradeDaysToDeList,
      warnings: data.warnings,
    })
  }

  async place(input: FuturesDraft, requestId: string = randomUUID()): Promise<FuturesOrderView> {
    this.assertUnlocked()
    const state = await this.sync()
    if (state.blocked) throw this.blocked(state)
    const plannedSeq = state.lastSeq
    const plannedDate = state.tradeDate
    // Reject a bad lot before it reaches the ledger: a rejected order with
    // qty <= 0 used to trip the replay invariant and lock the whole account.
    this.assertLotQty(input.qty)
    const draft = { ...input, symbol: normalizeFuturesSymbol(input.symbol) }
    const symbol = draft.symbol
    const data = await this.symbolData(state, symbol, this.ts())
    const nowIso = this.ts()
    const phase = phaseAt(nowIso, state.tradeDate, data.sessions)
    if (phase !== 'trading') {
      throw new FuturesError('SESSION_CLOSED', '当前非期货日盘连续交易时段，不接受委托')
    }
    const outcome = await this.options.repo.transact<PlaceOutcome>(current => {
      const duplicate = Object.values(current.orders).find(order => order.requestId === requestId)
      if (duplicate !== undefined) return { events: [], value: { duplicateId: duplicate.id } }
      if (current.blocked) return { events: [], value: { blocked: true } }
      if (current.lastSeq !== plannedSeq || current.tradeDate !== plannedDate) return { events: [], value: { stale: true } }
      const result = submit(current, draft, {
        tradeDate: current.tradeDate,
        phase,
        contract: data.contract,
        quote: data.quote,
        limit: data.limit,
        settle: data.settle,
        tradeDaysToDeList: data.tradeDaysToDeList,
      }, requestId, nowIso)
      return { events: result.events, value: { orderId: result.order?.id } }
    })
    if (outcome.value.stale === true) throw new FuturesError('INVALID_ARGUMENT', '账户状态已变化，请重试下单')
    if (outcome.value.duplicateId !== undefined) {
      const duplicate = outcome.state.orders[outcome.value.duplicateId]
      if (duplicate === undefined) throw new FuturesError('ORDER_NOT_FOUND', '订单不存在')
      const limitPrice = typeof draft.limitPrice === 'number' ? draft.limitPrice : undefined
      const price = typeof draft.price === 'number' ? draft.price : undefined
      if (duplicate.symbol !== draft.symbol || duplicate.side !== draft.side
        || duplicate.offset !== draft.offset || duplicate.type !== draft.type || duplicate.qty !== draft.qty
        || duplicate.limitPrice !== limitPrice || duplicate.price !== price) {
        throw new FuturesError('INVALID_ARGUMENT', 'requestId 已被另一笔不同的委托占用')
      }
      return toOrderView(duplicate)
    }
    if (outcome.value.blocked === true || outcome.state.blocked) throw this.blocked(outcome.state)
    const order = outcome.value.orderId === undefined ? undefined : outcome.state.orders[outcome.value.orderId]
    if (order === undefined) throw new FuturesError('INTERNAL', '订单未写入账本')
    return toOrderView(order)
  }

  async cancel(orderId: string): Promise<FuturesOrderView> {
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
    if (outcome.value.missing === true) throw new FuturesError('ORDER_NOT_FOUND', '订单不存在')
    if (outcome.value.notPending === true) throw new FuturesError('ORDER_NOT_PENDING', '订单不是挂单状态')
    const order = outcome.state.orders[orderId]
    if (order === undefined) throw new FuturesError('ORDER_NOT_FOUND', '订单不存在')
    return toOrderView(order)
  }

  /**
   * Read-only demand query for the host round. No upstream request is made
   * here: the coordinator unions these contracts and refreshes them once
   * before every account's tick consumes the shared entries.
   */
  async quoteDemand(): Promise<string[]> {
    const state = await this.options.repo.current()
    if (state.tradeDate === '' || state.blocked || state.lastOpenedDate !== state.tradeDate) return []
    const symbols = this.symbolsInPlay(state)
    if (symbols.length === 0) return []
    const contracts = await this.ensureContracts(state.tradeDate)
    const nowIso = this.ts()
    return symbols.filter(symbol => phaseAt(nowIso, state.tradeDate, daySessionsFor(contracts.map.get(symbol))) === 'trading')
  }

  /**
   * Read-only opening demand for the host round: accounts that have not opened
   * today yet, only after the 09:00 day open on that trade date.
   */
  async openDemand(): Promise<{ date: string; symbols: string[] } | undefined> {
    const state = await this.options.repo.current()
    if (state.tradeDate === '' || state.blocked || state.lastOpenedDate === state.tradeDate) return undefined
    const now = this.now()
    if (todayTradeDate(now) !== state.tradeDate) return undefined
    const shanghai = new Date(now.getTime() + 8 * 3_600_000)
    if (shanghai.getUTCHours() * 60 + shanghai.getUTCMinutes() < 9 * 60) return undefined
    const symbols = this.symbolsInPlay(state)
    return symbols.length === 0 ? undefined : { date: state.tradeDate, symbols }
  }

  /** Read-only settlement demand for the host round: accounts whose current trade date is due for close. */
  async closeDemand(): Promise<{ date: string; symbols: string[] } | undefined> {
    const state = await this.options.repo.current()
    if (state.tradeDate === '' || state.blocked) return undefined
    const now = this.now()
    const today = todayTradeDate(now)
    const shanghai = new Date(now.getTime() + 8 * 3_600_000)
    const minutes = shanghai.getUTCHours() * 60 + shanghai.getUTCMinutes()
    const due = today > state.tradeDate || (today === state.tradeDate && minutes >= 15 * 60 + 30)
    if (!due) return undefined
    const symbols = this.symbolsInPlay(state)
    return symbols.length === 0 ? undefined : { date: state.tradeDate, symbols }
  }

  async tick(options: {
    quoteSnapshot?: ReadonlyMap<string, FuturesRawQuote>
    quoteFailure?: { state: FuturesDataResult<FuturesRawQuote[]>['state']; notice?: string; noticeCode?: string }
    quoteFailures?: ReadonlyMap<string, { state: 'denied' | 'failed' | 'missing'; notice?: string; noticeCode?: string }>
  } = {}): Promise<FuturesTickView> {
    const advanced = await this.advanceTo()
    const state = advanced.state
    const notices = [...advanced.notices]
    const expired = advanced.expired.map(toOrderView)
    const nowIso = this.ts()
    const symbols = this.symbolsInPlay(state)
    if (state.blocked) {
      return { tradeDate: state.tradeDate, filled: [], expired, notices: [...notices, '账户已锁定，已跳过撮合'] }
    }
    // No position and no pending order: nothing can fill and no contract needs
    // pricing. Return before the contract index so an installed-but-unused
    // account never calls the data gateway on the host's 5 s beat.
    if (symbols.length === 0) {
      return { tradeDate: state.tradeDate, filled: [], expired, notices }
    }
    const contracts = await this.ensureContracts(state.tradeDate)
    const tradable = symbols.filter(symbol => {
      const sessions = daySessionsFor(contracts.map.get(symbol))
      return phaseAt(nowIso, state.tradeDate, sessions) === 'trading'
    })
    // Outside the day session (including right after the 15:30 settlement)
    // keep the close marks; a stale minute tick must not overwrite them.
    if (tradable.length === 0) {
      return { tradeDate: state.tradeDate, filled: [], expired, notices }
    }
    const fingerprint = (candidate: FuturesAccountState): string => [
      candidate.tradeDate,
      candidate.lastSeq,
      candidate.lastOpenedDate,
      candidate.blocked ? '1' : '0',
      Object.keys(candidate.orders).length,
      Object.keys(candidate.positions).length,
      candidate.positions[Object.keys(candidate.positions)[0] ?? '']?.symbol ?? '',
    ].join('|')
    const plannedFor = fingerprint(state)
    const quoteResult = await this.fetchQuoteMap(tradable, options.quoteSnapshot, options.quoteFailure, options.quoteFailures)
    if (quoteResult.state !== 'ok') {
      notices.push(friendlyDataNotice(quoteResult, '行情暂不可用', nowIso))
      return { tradeDate: state.tradeDate, filled: [], expired, notices }
    }
    if (quoteResult.notice !== undefined && quoteResult.notice !== '') notices.push(quoteResult.notice)
    // The fetch may have crossed a settlement boundary or a panel reset.
    // Re-check the state fingerprint and trading phase before touching marks or
    // the ledger; a stale round is dropped and recomputed on the next beat.
    const executionIso = this.ts()
    const current = await this.options.repo.current()
    if (fingerprint(current) !== plannedFor) {
      return { tradeDate: current.tradeDate, filled: [], expired, notices: [...notices, '账户状态已变化，本轮行情已丢弃'] }
    }
    const stillTradable = new Set(symbols.filter(symbol => {
      const sessions = daySessionsFor(contracts.map.get(symbol))
      return phaseAt(executionIso, current.tradeDate, sessions) === 'trading'
    }))
    const ticks = [...quoteResult.quotes]
      .filter(([symbol]) => stillTradable.has(symbol))
      .map(([symbol, quote]) => ({ symbol, last: quote.last, tradable: true }))
    if (ticks.length === 0) {
      return { tradeDate: state.tradeDate, filled: [], expired, notices }
    }
    const outcome = await this.options.repo.transact<{ filled: FuturesOrder[]; notices: string[]; stale?: boolean }>(base => {
      if (fingerprint(base) !== plannedFor) return { events: [], value: { filled: [], notices: ['账户状态已变化，本轮行情已丢弃'], stale: true } }
      const current = base
      if (current.blocked) return { events: [], value: { filled: [], notices: ['账户已锁定，已跳过撮合'] } }
      // Mark positions inside the same serialized transaction as matching so a
      // concurrent settlement/reset can never be overwritten by older quotes.
      for (const position of Object.values(current.positions)) {
        const quote = ticks.find(item => item.symbol === position.symbol)
        if (quote !== undefined && Number.isFinite(quote.last) && quote.last > 0) {
          position.lastPrice = quantizePrice(quote.last, position.tickSize)
        }
      }
      const result = engineTick(current, ticks, executionIso)
      return { events: result.events, value: { filled: result.filled, notices: result.notices } }
    })
    if (outcome.value.stale === true) {
      return { tradeDate: outcome.state.tradeDate, filled: [], expired, notices: [...notices, ...outcome.value.notices] }
    }
    return {
      tradeDate: outcome.state.tradeDate,
      filled: outcome.value.filled.map(order => toOrderView(outcome.state.orders[order.id] ?? order)),
      expired,
      notices: [...notices, ...outcome.value.notices],
    }
  }

  /** Wipe the account by replacing the ledger with one genesis event. */
  async reset(confirm: boolean): Promise<ReturnType<typeof toAccountView>> {
    this.assertUnlocked()
    if (confirm !== true) throw new FuturesError('INVALID_ARGUMENT', '重置需要 confirm=true')
    const ts = this.ts()
    await this.options.repo.backup(ts)
    const previous = await this.options.repo.current().catch(error => {
      this.options.logger?.warn(`paper-trading: futures reset could not replay the old ledger: ${String(error)}`)
      return undefined
    })
    const settings = previous !== undefined && previous.tradeDate !== ''
      ? normalizeFuturesSettings(previous.settings)
      : this.settings
    // A reset restarts the glass on the current trade date: reusing a stale
    // trade date would force a chain of empty settlements after the reset.
    const tradeDate = await this.tradeDateForNow(this.now())
    const genesis = resetAccount(emptyState(this.accountId), settings, tradeDate, ts, 'user')
    return this.viewOf(await this.options.repo.replace(genesis.events))
  }

  /** Exposed for tests: current equity in cents after advancing the clock. */
  async equityCents(): Promise<number> {
    const state = await this.sync()
    const view = toAccountView(state)
    return Math.round(view.equity * 100)
  }

  /** Free cash in the ledger plus the cash effect of fills, oldest first. */
  async cashFlow(): Promise<FuturesCashFlowEntry[]> {
    return cashFlowViews(await this.sync())
  }

  /** Add free cash; the amount is yuan from the UI, stored as integer cents. */
  async deposit(amount: number): Promise<ReturnType<typeof toAccountView>> {
    this.assertUnlocked()
    return this.moveCash('deposit', amount)
  }

  /** Take free cash out; margin already reserved by positions cannot leave. */
  async withdraw(amount: number): Promise<ReturnType<typeof toAccountView>> {
    this.assertUnlocked()
    return this.moveCash('withdraw', amount)
  }

  private async moveCash(kind: 'deposit' | 'withdraw', amount: number): Promise<ReturnType<typeof toAccountView>> {
    return runCashMove<FuturesAccountState, ReturnType<typeof toAccountView>, FuturesLedgerEvent>({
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
}
