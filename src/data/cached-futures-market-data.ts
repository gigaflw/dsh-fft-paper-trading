/**
 * Shared futures market-data cache.
 *
 * Every futures account service receives the same instance. Quotes are cached
 * per contract for one scheduler beat, while failed requests back off for five
 * minutes; concurrent misses from several accounts are collected into one
 * upstream batch. Close prices are frozen per contract and trade date so two
 * accounts settling the same contract can never book different prices.
 *
 * @module @dsh-ft/dsh-fft-paper-trading/data/cached-futures-market-data
 */

import type {
  FuturesContractMeta,
  FuturesDataResult,
  FuturesMarketDataPort,
  FuturesRawClose,
  FuturesRawDailyBar,
  FuturesRawLimit,
  FuturesRawQuote,
  FuturesRawSettle,
} from './futures-market-data-port.js'

/** Live quote lifetime: one host beat, measured from the request start. */
export const FUTURES_QUOTE_TTL_MS = 5_000
/** Failed/denied quote backoff. */
export const FUTURES_QUOTE_DEGRADED_MS = 300_000
/** An upstream-ok batch that simply had no rows for a contract retries after one beat. */
export const FUTURES_QUOTE_MISSING_MS = 5_000
/** Other daily tables back off for a minute after failure. */
export const FUTURES_TABLE_FAILURE_MS = 60_000
/** Research-chart daily bars change at most once per session; reuse them briefly across accounts. */
export const FUTURES_DAILY_BARS_TTL_MS = 10 * 60_000
const BATCH_SIZE = 20

export interface CachedFuturesMarketDataOptions {
  now?: () => number
  liveMs?: number
  degradedMs?: number
  missingMs?: number
  tableFailureMs?: number
  /** Small coalescing window so concurrent account ticks share one batch. */
  batchWindowMs?: number
  /** Upper bound for one upstream request; timed-out waiters fail instead of hanging forever. */
  upstreamTimeoutMs?: number
}

type QuoteEntry =
  | { kind: 'ok'; quote: FuturesRawQuote; at: number }
  | { kind: 'denied' | 'failed'; at: number; notice?: string; noticeCode?: string; ttl: number }
  | { kind: 'missing'; at: number; notice?: string; noticeCode?: string }

type FinalClose =
  | { kind: 'ok'; close: FuturesRawClose }
  | { kind: 'missing'; state: 'denied' | 'failed'; notice?: string; noticeCode?: string }

type TableEntry<T> =
  | { kind: 'ok'; value: T }
  | { kind: 'missing' | 'denied' | 'failed'; at: number; notice?: string; noticeCode?: string }

interface PendingQuote {
  resolve: (entry: QuoteEntry) => void
}

function uniqueSymbols(symbols: readonly string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of symbols) {
    const symbol = String(raw ?? '').trim()
    if (symbol === '' || seen.has(symbol)) continue
    seen.add(symbol)
    out.push(symbol)
  }
  return out
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let index = 0; index < items.length; index += size) out.push(items.slice(index, index + size))
  return out
}

function joinNotices(items: readonly (string | undefined)[]): string | undefined {
  const unique = [...new Set(items.filter((item): item is string => typeof item === 'string' && item !== ''))]
  return unique.length === 0 ? undefined : unique.join('；')
}

/** A minute quote belongs to a trade date only when its own date/time says so. */
function quoteBelongsToDate(quote: FuturesRawQuote, date: string): boolean {
  if (quote.tradeDate !== undefined && quote.tradeDate !== '') return quote.tradeDate === date
  if (quote.marketTs === undefined) return false
  const parsed = Date.parse(quote.marketTs)
  if (!Number.isFinite(parsed)) return false
  return new Date(parsed + 8 * 3_600_000).toISOString().slice(0, 10) === date
}

export class CachedFuturesMarketData implements FuturesMarketDataPort {
  private readonly now: () => number
  private readonly liveMs: number
  private readonly degradedMs: number
  private readonly missingMs: number
  private readonly tableFailureMs: number
  private readonly batchWindowMs: number
  private readonly upstreamTimeoutMs: number
  private generation = 0
  private quotesBySymbol = new Map<string, QuoteEntry>()
  private pendingQuotes = new Map<string, { waiters: PendingQuote[]; requestedAt: number }>()
  private inflightQuotes = new Map<string, { waiters: PendingQuote[]; requestedAt: number }>()
  private quoteTimer: ReturnType<typeof setTimeout> | undefined
  private readonly inflight = new Map<string, Promise<unknown>>()
  /** Dated closes are settled facts: adapter swaps clear ordinary caches, not these. */
  private readonly finalCloses = new Map<string, FinalClose>()
  private readonly closeInflight = new Map<string, Promise<FinalClose>>()
  private readonly finalOpens = new Map<string, { kind: 'ok'; quote: FuturesRawQuote } | { kind: 'missing'; notice?: string }>()
  private readonly openInflight = new Map<string, Promise<{ kind: 'ok'; quote: FuturesRawQuote } | { kind: 'missing'; notice?: string }>>()
  private readonly limitsBySymbol = new Map<string, TableEntry<FuturesRawLimit>>()
  /** Settlement tables are keyed by the requested trade date so live and historical lookups never mix. */
  private readonly settleByDate = new Map<string, Map<string, TableEntry<FuturesRawSettle>>>()
  private tableDate = ''
  /** Marker: the shared hub owns close fallback and final settlement prices. */
  readonly resolvesCloses = true
  readonly ownsMarketState = true
  private readonly cancelHandlers = new Set<() => void>()
  private readonly dailyBarsCache = new Map<string, { at: number; value: FuturesRawDailyBar[] }>()
  private readonly dailyBarsInflight = new Map<string, Promise<FuturesDataResult<FuturesRawDailyBar[]>>>()
  private readonly dailyBarsFailures = new Map<string, { at: number; result: FuturesDataResult<FuturesRawDailyBar[]> }>()

  constructor(private readonly inner: FuturesMarketDataPort, options: CachedFuturesMarketDataOptions = {}) {
    this.now = options.now ?? (() => Date.now())
    this.liveMs = options.liveMs ?? FUTURES_QUOTE_TTL_MS
    this.degradedMs = options.degradedMs ?? FUTURES_QUOTE_DEGRADED_MS
    this.missingMs = options.missingMs ?? FUTURES_QUOTE_MISSING_MS
    this.tableFailureMs = options.tableFailureMs ?? FUTURES_TABLE_FAILURE_MS
    this.batchWindowMs = options.batchWindowMs ?? 20
    this.upstreamTimeoutMs = options.upstreamTimeoutMs ?? 15_000
  }

  private withTimeout<T>(work: Promise<T>, fallback: T): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    return Promise.race([
      work,
      new Promise<T>(resolve => {
        timer = setTimeout(() => resolve(fallback), this.upstreamTimeoutMs)
        timer.unref?.()
      }),
    ]).finally(() => {
      if (timer !== undefined) clearTimeout(timer)
    })
  }

  /** Reject callers immediately when the data source is swapped or unloaded. */
  private cancellable<T>(work: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false
      const finish = (fn: () => void): void => {
        if (settled) return
        settled = true
        this.cancelHandlers.delete(cancel)
        fn()
      }
      const cancel = (): void => finish(() => reject(new Error('数据源已切换，请重试')))
      this.cancelHandlers.add(cancel)
      work.then(
        value => finish(() => resolve(value)),
        error => finish(() => reject(error)),
      )
    })
  }

  /** Ordinary caches belong to the attached data source; bump the generation on swap. */
  clear(): void {
    this.generation += 1
    this.quotesBySymbol.clear()
    this.inflight.clear()
    this.closeInflight.clear()
    this.openInflight.clear()
    this.limitsBySymbol.clear()
    this.settleByDate.clear()
    this.failureCache.clear()
    this.dailyBarsCache.clear()
    this.dailyBarsInflight.clear()
    this.dailyBarsFailures.clear()
    if (this.quoteTimer !== undefined) {
      clearTimeout(this.quoteTimer)
      this.quoteTimer = undefined
    }
    for (const entry of [...this.pendingQuotes.values(), ...this.inflightQuotes.values()]) {
      for (const waiter of entry.waiters) {
        waiter.resolve({ kind: 'failed', at: this.now(), notice: '数据源已切换，请重试', ttl: 0 })
      }
    }
    this.pendingQuotes.clear()
    this.inflightQuotes.clear()
    for (const cancel of [...this.cancelHandlers]) cancel()
    this.cancelHandlers.clear()
  }

  async quotes(symbols: readonly string[]): Promise<FuturesDataResult<FuturesRawQuote[]>> {
    const unique = uniqueSymbols(symbols)
    if (unique.length === 0) return { state: 'ok', value: [] }
    const entries = await Promise.all(unique.map(symbol => this.quoteEntry(symbol)))
    const quotes: FuturesRawQuote[] = []
    const notices: string[] = []
    let failed: Extract<QuoteEntry, { kind: 'failed' | 'denied' }> | undefined
    let noticeCode: string | undefined
    for (const entry of entries) {
      if (entry.kind === 'ok') {
        quotes.push({ ...entry.quote })
        continue
      }
      if (entry.notice !== undefined) notices.push(entry.notice)
      if (entry.noticeCode !== undefined && noticeCode === undefined) noticeCode = entry.noticeCode
      if (entry.kind !== 'missing' && failed === undefined) failed = entry
    }
    const notice = joinNotices(notices) ?? (quotes.length === unique.length ? undefined : '部分合约未取得分钟行情')
    if (quotes.length > 0) {
      return { state: 'ok', value: quotes, ...(notice === undefined ? {} : { notice }), ...(noticeCode === undefined ? {} : { noticeCode }) }
    }
    const allDenied = entries.every(entry => entry.kind === 'denied')
    const hasFailure = entries.some(entry => entry.kind === 'failed' || entry.kind === 'denied')
    const state = hasFailure ? (allDenied ? 'denied' : 'failed') : 'failed'
    return {
      state,
      value: [],
      notice: notice ?? '行情暂不可用',
      ...(noticeCode === undefined ? {} : { noticeCode }),
    }
  }

  /**
   * Host round: fetch the union once and return an explicit value snapshot.
   * It is a returned Map, never hidden state on the port, so panel calls keep
   * using the ordinary cache and cannot be hijacked by a host round.
   */
  async refreshRound(symbols: readonly string[]): Promise<Map<string, FuturesRawQuote>> {
    return (await this.prefetchRound(symbols)).snapshot
  }

  /** Detailed round prefetch: keep aggregate state/notice so quota/auth reasons survive. */
  async prefetchRound(symbols: readonly string[]): Promise<{
    snapshot: Map<string, FuturesRawQuote>
    state: FuturesDataResult<FuturesRawQuote[]>['state']
    notice?: string
    noticeCode?: string
    failures: Map<string, { state: 'denied' | 'failed' | 'missing'; notice?: string; noticeCode?: string }>
  }> {
    const unique = uniqueSymbols(symbols)
    const snapshot = new Map<string, FuturesRawQuote>()
    const failures = new Map<string, { state: 'denied' | 'failed' | 'missing'; notice?: string; noticeCode?: string }>()
    if (unique.length === 0) return { snapshot, state: 'ok', failures }
    const result = await this.quotes(unique)
    for (const quote of result.value ?? []) snapshot.set(quote.symbol, { ...quote })
    for (const symbol of unique) {
      if (snapshot.has(symbol)) continue
      const entry = this.quotesBySymbol.get(symbol)
      if (entry !== undefined && (entry.kind === 'denied' || entry.kind === 'failed' || entry.kind === 'missing')) {
        failures.set(symbol, {
          state: entry.kind,
          ...(entry.notice === undefined ? {} : { notice: entry.notice }),
          ...(entry.noticeCode === undefined ? {} : { noticeCode: entry.noticeCode }),
        })
      } else {
        failures.set(symbol, { state: 'failed', notice: '本轮行情不可用' })
      }
    }
    return {
      snapshot,
      state: result.state,
      ...(result.notice === undefined ? {} : { notice: result.notice }),
      ...(result.noticeCode === undefined ? {} : { noticeCode: result.noticeCode }),
      failures,
    }
  }

  private quoteEntry(symbol: string): Promise<QuoteEntry> {
    const cached = this.readQuote(symbol)
    if (cached !== undefined) return Promise.resolve(cached)
    const active = this.inflightQuotes.get(symbol) ?? this.pendingQuotes.get(symbol)
    if (active !== undefined) return new Promise(resolve => active.waiters.push({ resolve }))
    const entry = { waiters: [] as PendingQuote[], requestedAt: this.now() }
    this.pendingQuotes.set(symbol, entry)
    const promise = new Promise<QuoteEntry>(resolve => entry.waiters.push({ resolve }))
    this.scheduleQuoteFlush()
    return promise
  }

  private readQuote(symbol: string): QuoteEntry | undefined {
    const entry = this.quotesBySymbol.get(symbol)
    if (entry === undefined) return undefined
    const age = this.now() - entry.at
    if (entry.kind === 'ok') return age < this.liveMs ? entry : undefined
    if (entry.kind === 'missing') return age < this.missingMs ? entry : undefined
    return age < entry.ttl ? entry : undefined
  }

  private scheduleQuoteFlush(): void {
    if (this.quoteTimer !== undefined) return
    this.quoteTimer = setTimeout(() => {
      this.quoteTimer = undefined
      this.flushQuotes()
    }, this.batchWindowMs)
    this.quoteTimer.unref?.()
  }

  private flushQuotes(): void {
    const generation = this.generation
    if (this.generation !== generation || this.pendingQuotes.size === 0) return
    const batch = new Map<string, { waiters: PendingQuote[]; requestedAt: number }>()
    for (const [symbol, entry] of this.pendingQuotes) {
      batch.set(symbol, entry)
      this.inflightQuotes.set(symbol, entry)
    }
    this.pendingQuotes = new Map()
    for (const group of chunks([...batch.keys()], BATCH_SIZE)) {
      void this.runQuoteBatch(group, batch, generation)
    }
  }

  private async runQuoteBatch(group: string[], batch: Map<string, { waiters: PendingQuote[]; requestedAt: number }>, generation: number): Promise<void> {
    let result: FuturesDataResult<FuturesRawQuote[]>
    try {
      result = await this.withTimeout(
        Promise.resolve().then(() => this.inner.quotes(group)),
        { state: 'failed', notice: '行情请求超时' },
      )
    } catch (error) {
      result = { state: 'failed', notice: error instanceof Error ? error.message : String(error) }
    }
    const current = (symbol: string) => this.inflightQuotes.get(symbol) === batch.get(symbol)
    if (this.generation !== generation) {
      for (const symbol of group) {
        if (!current(symbol)) continue
        for (const waiter of batch.get(symbol)?.waiters ?? []) {
          waiter.resolve({ kind: 'failed', at: this.now(), notice: '数据源已切换，请重试', ttl: 0 })
        }
        this.inflightQuotes.delete(symbol)
      }
      return
    }
    if (result.state === 'ok') {
      const bySymbol = new Map((result.value ?? []).map(quote => [quote.symbol, quote]))
      for (const symbol of group) {
        if (!current(symbol)) continue
        const requestedAt = batch.get(symbol)?.requestedAt ?? this.now()
        const quote = bySymbol.get(symbol)
        const entry: QuoteEntry = quote !== undefined
          ? { kind: 'ok', quote, at: requestedAt }
          : { kind: 'missing', at: requestedAt, ...(result.notice === undefined ? {} : { notice: result.notice }), ...(result.noticeCode === undefined ? {} : { noticeCode: result.noticeCode }) }
        this.quotesBySymbol.set(symbol, entry)
        for (const waiter of batch.get(symbol)?.waiters ?? []) waiter.resolve(entry)
        this.inflightQuotes.delete(symbol)
      }
      return
    }
    await Promise.resolve()
    for (const symbol of group) {
      if (!current(symbol)) continue
      const requestedAt = batch.get(symbol)?.requestedAt ?? this.now()
      const stored: QuoteEntry = {
        kind: result.state === 'denied' ? 'denied' : 'failed',
        at: requestedAt,
        ttl: this.degradedMs,
        ...(result.notice === undefined ? {} : { notice: result.notice }),
        ...(result.noticeCode === undefined ? {} : { noticeCode: result.noticeCode }),
      }
      this.quotesBySymbol.set(symbol, stored)
      for (const waiter of batch.get(symbol)?.waiters ?? []) waiter.resolve(stored)
      this.inflightQuotes.delete(symbol)
    }
  }

  async contracts(refresh = false): Promise<FuturesDataResult<FuturesContractMeta[]>> {
    if (refresh) {
      const normal = this.inflight.get('contracts:normal')
      if (normal !== undefined) await normal.catch(() => undefined)
      const result = await this.singleFlight('contracts:refresh', () => this.inner.contracts(true), this.tableFailureMs, true)
      if (result.state === 'ok') {
        this.failureCache.delete('contracts:normal')
        this.failureCache.delete('contracts:refresh')
      }
      return result
    }
    const refreshing = this.inflight.get('contracts:refresh')
    if (refreshing !== undefined) return refreshing as Promise<FuturesDataResult<FuturesContractMeta[]>>
    return this.singleFlight('contracts:normal', () => this.inner.contracts(false))
  }

  async limits(symbols: readonly string[]): Promise<FuturesDataResult<FuturesRawLimit[]>> {
    const unique = uniqueSymbols(symbols)
    if (unique.length === 0) return { state: 'ok', value: [] }
    return this.cachedTable('limits', unique, this.limitsBySymbol, list => this.inner.limits(list))
  }

  async settle(symbols: readonly string[], tradeDate?: string): Promise<FuturesDataResult<FuturesRawSettle[]>> {
    const unique = uniqueSymbols(symbols)
    if (unique.length === 0) return { state: 'ok', value: [] }
    const date = tradeDate ?? this.tradeDate()
    let entries = this.settleByDate.get(date)
    if (entries === undefined) {
      entries = new Map()
      this.settleByDate.set(date, entries)
    }
    return this.cachedSettleTable(date, unique, entries)
  }

  /** Per-date settlement cache; concurrent lookups for different dates stay independent. */
  private async cachedSettleTable(
    date: string,
    symbols: readonly string[],
    entries: Map<string, TableEntry<FuturesRawSettle>>,
  ): Promise<FuturesDataResult<FuturesRawSettle[]>> {
    const now = this.now()
    const generation = this.generation
    const needed: string[] = []
    for (const symbol of symbols) {
      const hit = entries.get(symbol)
      if (hit === undefined) { needed.push(symbol); continue }
      if (hit.kind === 'ok') continue
      if (now - hit.at >= this.tableFailureMs) { entries.delete(symbol); needed.push(symbol) }
    }
    if (needed.length > 0) {
      let result: FuturesDataResult<FuturesRawSettle[]>
      try {
        result = await this.singleFlight(`settle:${date}:${needed.join(',')}`, () => this.inner.settle(needed, date), this.tableFailureMs, true)
      } catch (error) {
        return { state: 'failed', notice: error instanceof Error ? error.message : String(error) }
      }
      if (this.generation !== generation) {
        return { state: 'failed', notice: '数据源已切换，请重试' }
      }
      if (result.state === 'ok') {
        const got = new Map((result.value ?? []).map(row => [row.symbol, row]))
        for (const symbol of needed) {
          const row = got.get(symbol)
          if (row !== undefined) entries.set(symbol, { kind: 'ok', value: row })
          else entries.set(symbol, { kind: 'missing', at: this.now(), ...(result.notice === undefined ? {} : { notice: result.notice }), ...(result.noticeCode === undefined ? {} : { noticeCode: result.noticeCode }) })
        }
      } else {
        for (const symbol of needed) {
          entries.set(symbol, { kind: result.state === 'denied' ? 'denied' : 'failed', at: this.now(), ...(result.notice === undefined ? {} : { notice: result.notice }), ...(result.noticeCode === undefined ? {} : { noticeCode: result.noticeCode }) })
        }
      }
    }
    const values: FuturesRawSettle[] = []
    const notices: string[] = []
    let failure: 'denied' | 'failed' | undefined
    let noticeCode: string | undefined
    for (const symbol of symbols) {
      const hit = entries.get(symbol)
      if (hit === undefined) continue
      if (hit.kind === 'ok') values.push(hit.value)
      else {
        if (hit.notice !== undefined) notices.push(hit.notice)
        if (hit.noticeCode !== undefined && noticeCode === undefined) noticeCode = hit.noticeCode
        if (hit.kind === 'denied' || hit.kind === 'failed') failure = hit.kind === 'denied' && failure !== 'failed' ? 'denied' : 'failed'
      }
    }
    const notice = joinNotices(notices)
    if (values.length > 0) return { state: 'ok', value: values, ...(notice === undefined ? {} : { notice }), ...(noticeCode === undefined ? {} : { noticeCode }) }
    if (failure !== undefined) return { state: failure, ...(notice === undefined ? {} : { notice }), ...(noticeCode === undefined ? {} : { noticeCode }) }
    return { state: 'ok', value: [], ...(notice === undefined ? {} : { notice }), ...(noticeCode === undefined ? {} : { noticeCode }) }
  }

  /** Per-contract daily cache shared by every account; missing/failure backs off for a minute. */
  private async cachedTable<T extends { symbol: string }>(
    keyPrefix: string,
    symbols: readonly string[],
    entries: Map<string, TableEntry<T>>,
    load: (symbols: string[]) => Promise<FuturesDataResult<T[]>>,
  ): Promise<FuturesDataResult<T[]>> {
    const date = this.tradeDate()
    if (date !== this.tableDate) {
      this.tableDate = date
      this.limitsBySymbol.clear()
    }
    const now = this.now()
    const generation = this.generation
    const needed: string[] = []
    for (const symbol of symbols) {
      const hit = entries.get(symbol)
      if (hit === undefined) { needed.push(symbol); continue }
      if (hit.kind === 'ok') continue
      if (now - hit.at >= this.tableFailureMs) { entries.delete(symbol); needed.push(symbol) }
    }
    if (needed.length > 0) {
      let result: FuturesDataResult<T[]>
      try {
        result = await this.singleFlight(`${keyPrefix}:${needed.join(',')}`, () => load(needed), this.tableFailureMs, true)
      } catch (error) {
        return { state: 'failed', notice: error instanceof Error ? error.message : String(error) }
      }
      if (this.generation !== generation || this.tableDate !== date) {
        return { state: 'failed', notice: '数据源已切换，请重试' }
      }
      if (result.state === 'ok') {
        const got = new Map((result.value ?? []).map(row => [row.symbol, row]))
        for (const symbol of needed) {
          const row = got.get(symbol)
          if (row !== undefined) entries.set(symbol, { kind: 'ok', value: row })
          else entries.set(symbol, { kind: 'missing', at: this.now(), ...(result.notice === undefined ? {} : { notice: result.notice }), ...(result.noticeCode === undefined ? {} : { noticeCode: result.noticeCode }) })
        }
      } else {
        for (const symbol of needed) {
          entries.set(symbol, { kind: result.state === 'denied' ? 'denied' : 'failed', at: this.now(), ...(result.notice === undefined ? {} : { notice: result.notice }), ...(result.noticeCode === undefined ? {} : { noticeCode: result.noticeCode }) })
        }
      }
    }
    const values: T[] = []
    const notices: string[] = []
    let failure: 'denied' | 'failed' | undefined
    let noticeCode: string | undefined
    for (const symbol of symbols) {
      const hit = entries.get(symbol)
      if (hit === undefined) continue
      if (hit.kind === 'ok') values.push(hit.value)
      else {
        if (hit.notice !== undefined) notices.push(hit.notice)
        if (hit.noticeCode !== undefined && noticeCode === undefined) noticeCode = hit.noticeCode
        if (hit.kind === 'denied' || hit.kind === 'failed') failure = hit.kind === 'denied' && failure !== 'failed' ? 'denied' : 'failed'
      }
    }
    const notice = joinNotices(notices)
    if (values.length > 0) return { state: 'ok', value: values, ...(notice === undefined ? {} : { notice }), ...(noticeCode === undefined ? {} : { noticeCode }) }
    if (failure !== undefined) return { state: failure, ...(notice === undefined ? {} : { notice }), ...(noticeCode === undefined ? {} : { noticeCode }) }
    return { state: 'ok', value: [], ...(notice === undefined ? {} : { notice }), ...(noticeCode === undefined ? {} : { noticeCode }) }
  }

  async closes(symbols: readonly string[], date?: string): Promise<FuturesDataResult<FuturesRawClose[]>> {
    const unique = uniqueSymbols(symbols)
    if (unique.length === 0) return { state: 'ok', value: [] }
    if (date === undefined) return this.inner.closes(unique)
    // One frozen result per contract and trade date; overlapping account
    // requests wait on the same per-contract lookup and never overwrite it.
    const settled = await Promise.all(unique.map(symbol => this.finalCloseFor(symbol, date)))
    const rows: FuturesRawClose[] = []
    const notices: string[] = []
    let failedState: 'denied' | 'failed' | undefined
    let noticeCode: string | undefined
    for (const hit of settled) {
      if (hit.kind === 'ok') rows.push({ ...hit.close })
      else {
        if (failedState === undefined || failedState === 'failed') failedState = hit.state
        if (hit.notice !== undefined) notices.push(hit.notice)
        if (hit.noticeCode !== undefined && noticeCode === undefined) noticeCode = hit.noticeCode
      }
    }
    const notice = joinNotices(notices)
    if (rows.length > 0) {
      return { state: 'ok', value: rows, ...(notice === undefined ? {} : { notice }), ...(noticeCode === undefined ? {} : { noticeCode }) }
    }
    return {
      state: failedState ?? 'failed',
      value: [],
      notice: notice ?? '无收盘价',
      ...(noticeCode === undefined ? {} : { noticeCode }),
    }
  }

  /** Host-round batch prefetch: one daily/minutes call plus one quote fallback batch, frozen per contract. */
  /** Shared historical daily bars for research charts; short TTL, failure backoff and single-flight. */
  async dailyBars(symbol: string, limit = 60): Promise<FuturesDataResult<FuturesRawDailyBar[]>> {
    const inner = this.inner.dailyBars
    if (inner === undefined) return { state: 'failed', value: [], notice: '当前行情源不支持历史日 K' }
    const normalized = Math.max(1, Math.min(500, Math.floor(limit)))
    const key = `${symbol}:${normalized}`
    const now = this.now()
    const cached = this.dailyBarsCache.get(key)
    if (cached !== undefined && now - cached.at < FUTURES_DAILY_BARS_TTL_MS) return { state: 'ok', value: cached.value.map(bar => ({ ...bar })) }
    const failure = this.dailyBarsFailures.get(key)
    if (failure !== undefined && now - failure.at < this.tableFailureMs) return failure.result
    const pending = this.dailyBarsInflight.get(key)
    if (pending !== undefined) return this.cancellable(pending)
    const generation = this.generation
    const promise = (async (): Promise<FuturesDataResult<FuturesRawDailyBar[]>> => {
      let result: FuturesDataResult<FuturesRawDailyBar[]>
      try {
        result = await this.cancellable(this.withTimeout(
          Promise.resolve().then(() => inner.call(this.inner, symbol, normalized)),
          { state: 'failed', value: [], notice: '历史日 K 请求超时' },
        ))
      } catch (error) {
        result = { state: 'failed', value: [], notice: error instanceof Error ? error.message : String(error) }
      }
      if (this.generation !== generation) return { state: 'failed', value: [], notice: '数据源已切换，请重试' }
      if (result.state === 'ok' && result.value !== undefined && result.value.length > 0) {
        this.dailyBarsCache.set(key, { at: this.now(), value: result.value.map(bar => ({ ...bar })) })
        this.dailyBarsFailures.delete(key)
        return result
      }
      const failed: FuturesDataResult<FuturesRawDailyBar[]> = result.state === 'denied'
        ? { state: 'denied', value: [], ...(result.notice === undefined ? {} : { notice: result.notice }), ...(result.noticeCode === undefined ? {} : { noticeCode: result.noticeCode }) }
        : { state: 'failed', value: [], notice: result.notice ?? '历史日 K 暂不可用', ...(result.noticeCode === undefined ? {} : { noticeCode: result.noticeCode }) }
      this.dailyBarsFailures.set(key, { at: this.now(), result: failed })
      return failed
    })().finally(() => {
      if (this.dailyBarsInflight.get(key) === promise) this.dailyBarsInflight.delete(key)
    })
    this.dailyBarsInflight.set(key, promise)
    return promise
  }

  async prefetchCloses(symbols: readonly string[], date: string): Promise<void> {
    const generation = this.generation
    const missing = uniqueSymbols(symbols).filter(symbol => !this.finalCloses.has(`${date}|${symbol}`))
    if (missing.length === 0) return
    let fetched: FuturesDataResult<FuturesRawClose[]>
    try {
      fetched = await this.cancellable(this.withTimeout(
        Promise.resolve().then(() => this.inner.closes(missing, date)),
        { state: 'failed', notice: '收盘价请求超时' },
      ))
    } catch (error) {
      throw error
    }
    if (this.generation !== generation) return
    const got = new Map<string, FuturesRawClose>()
    for (const row of fetched.value ?? []) {
      if (row.symbol !== undefined && Number.isFinite(row.close) && row.close > 0
        && (row.tradeDate === undefined || row.tradeDate === '' || row.tradeDate === date)) got.set(row.symbol, row)
    }
    const fallback = missing.filter(symbol => !got.has(symbol))
    if (fallback.length > 0) {
      const quoteResult = await this.quotes(fallback)
      if (this.generation !== generation) return
      for (const quote of quoteResult.value ?? []) {
        if (got.has(quote.symbol) || !quoteBelongsToDate(quote, date)) continue
        got.set(quote.symbol, { symbol: quote.symbol, close: quote.last, tradeDate: date, source: 'quote' })
      }
    }
    const notice = fetched.notice
    for (const symbol of missing) {
      const key = `${date}|${symbol}`
      if (this.finalCloses.has(key)) continue
      const row = got.get(symbol)
      this.finalCloses.set(key, row !== undefined
        ? { kind: 'ok', close: { ...row, tradeDate: row.tradeDate ?? date } }
        : { kind: 'missing', state: fetched.state === 'denied' ? 'denied' : 'failed', ...(notice === undefined ? {} : { notice }) })
    }
  }

  private finalCloseFor(symbol: string, date: string): Promise<FinalClose> {
    const key = `${date}|${symbol}`
    const frozen = this.finalCloses.get(key)
    if (frozen !== undefined) return Promise.resolve(frozen)
    const pending = this.closeInflight.get(key)
    if (pending !== undefined) return this.cancellable(pending)
    const generation = this.generation
    const promise = (async (): Promise<FinalClose> => {
      let fetched: FuturesDataResult<FuturesRawClose[]>
      try {
        fetched = await this.withTimeout(
          Promise.resolve().then(() => this.inner.closes([symbol], date)),
          { state: 'failed', notice: '收盘价请求超时' },
        )
      } catch (error) {
        fetched = { state: 'failed', notice: error instanceof Error ? error.message : String(error) }
      }
      if (this.generation !== generation) return { kind: 'missing', state: 'failed', notice: '数据源已切换，请重试' }
      const row = (fetched.value ?? []).find(item => item.symbol === symbol
        && Number.isFinite(item.close) && item.close > 0
        && (item.tradeDate === undefined || item.tradeDate === '' || item.tradeDate === date))
      let outcome: FinalClose
      if (row !== undefined) {
        outcome = { kind: 'ok', close: { ...row, tradeDate: row.tradeDate ?? date } }
      } else {
        // Final fallback is shared too: a quote-filled close is frozen like a daily one.
        const quoteResult = await this.quotes([symbol])
        if (this.generation !== generation) return { kind: 'missing', state: 'failed', notice: '数据源已切换，请重试' }
        const quote = quoteResult.value?.find(item => item.symbol === symbol && quoteBelongsToDate(item, date))
        if (quoteResult.state === 'ok' && quote !== undefined) {
          outcome = { kind: 'ok', close: { symbol, close: quote.last, tradeDate: date, source: 'quote' } }
        } else {
          const notice = joinNotices([fetched.notice, quoteResult.notice])
          outcome = {
            kind: 'missing',
            state: fetched.state === 'denied' ? 'denied' : 'failed',
            ...(notice === undefined ? {} : { notice }),
            ...((fetched.noticeCode ?? quoteResult.noticeCode) === undefined ? {} : { noticeCode: fetched.noticeCode ?? quoteResult.noticeCode }),
          }
        }
      }
      if (this.generation !== generation) {
        return { kind: 'missing', state: 'failed', notice: '数据源已切换，请重试' }
      }
      // First frozen result wins; a later overlapping response never replaces it.
      const existing = this.finalCloses.get(key)
      if (existing !== undefined) return existing
      this.finalCloses.set(key, outcome)
      return outcome
    })().finally(() => {
      if (this.closeInflight.get(key) === promise) this.closeInflight.delete(key)
    })
    this.closeInflight.set(key, promise)
    return this.cancellable(promise)
  }

  /**
   * Opening prices are forced fresh and frozen per contract + trade date. A
   * pre-open cached quote or failure backoff is never reused as the open.
   */
  async opens(symbols: readonly string[], date: string): Promise<FuturesDataResult<FuturesRawQuote[]>> {
    const unique = uniqueSymbols(symbols)
    if (unique.length === 0) return { state: 'ok', value: [] }
    type OpenOutcome = { kind: 'ok'; quote: FuturesRawQuote } | { kind: 'missing'; notice?: string }
    const settled: OpenOutcome[] = []
    const pending: Array<{ symbol: string; key: string; promise: Promise<OpenOutcome> }> = []
    const deferred: Array<{ symbol: string; key: string; resolve: (value: OpenOutcome) => void; reject: (error: unknown) => void }> = []
    const waiting: Promise<OpenOutcome>[] = []
    for (const symbol of unique) {
      const key = `${date}|${symbol}`
      const frozen = this.finalOpens.get(key)
      if (frozen !== undefined) {
        settled.push(frozen)
        continue
      }
      let promise = this.openInflight.get(key)
      if (promise === undefined) {
        let resolve!: (value: OpenOutcome) => void
        let reject!: (error: unknown) => void
        promise = new Promise<OpenOutcome>((res, rej) => { resolve = res; reject = rej })
        this.openInflight.set(key, promise)
        pending.push({ symbol, key, promise })
        deferred.push({ symbol, key, resolve, reject })
      }
      waiting.push(promise)
    }
    const generation = this.generation
    const tasks = chunks(pending.map(item => item.symbol), BATCH_SIZE).map(async group => {
      let result: FuturesDataResult<FuturesRawQuote[]>
      try {
        result = await this.cancellable(this.withTimeout(
          Promise.resolve().then(() => this.inner.quotes(group)),
          { state: 'failed', notice: '开盘价请求超时' },
        ))
      } catch (error) {
        for (const item of deferred.filter(entry => group.includes(entry.symbol))) {
          if (this.openInflight.get(item.key) === pending.find(entry => entry.key === item.key)?.promise) this.openInflight.delete(item.key)
          item.reject(error)
        }
        return
      }
      for (const symbol of group) {
        const item = deferred.find(entry => entry.symbol === symbol)
        if (item === undefined) continue
        const candidates = result.state === 'ok' ? (result.value ?? []).filter(quote => quote.symbol === symbol) : []
        const quote = candidates.find(quote => quoteBelongsToDate(quote, date))
        const outcome: OpenOutcome = quote !== undefined
          ? { kind: 'ok', quote: { ...quote } }
          : { kind: 'missing', ...(((result.notice ?? '') === '') ? {} : { notice: result.notice }) }
        if (this.generation === generation) {
          const existing = this.finalOpens.get(item.key)
          if (existing === undefined) this.finalOpens.set(item.key, outcome)
        }
        const raw = pending.find(entry => entry.key === item.key)?.promise
        if (raw !== undefined && this.openInflight.get(item.key) === raw) this.openInflight.delete(item.key)
        item.resolve(this.finalOpens.get(item.key) ?? outcome)
      }
    })
    if (tasks.length > 0) await Promise.all(tasks)
    const remaining = await Promise.all(waiting)
    settled.push(...remaining)
    const quotes: FuturesRawQuote[] = []
    const notices: string[] = []
    for (const hit of settled) {
      if (hit.kind === 'ok') quotes.push({ ...hit.quote })
      else if (hit.notice !== undefined) notices.push(hit.notice)
    }
    const notice = joinNotices(notices) ?? (quotes.length === unique.length ? undefined : '开盘价缺失')
    if (quotes.length > 0) return { state: 'ok', value: quotes, ...(notice === undefined ? {} : { notice }) }
    return { state: 'failed', value: [], notice: notice ?? '开盘价缺失' }
  }

  /**
   * Single-flight around one-request methods. Failures are cached briefly so a
   * bad table or index does not get refetched by every account's next call.
   */
  private singleFlight<T extends FuturesDataResult<unknown>>(key: string, load: () => Promise<T>, failureMs = this.tableFailureMs, bypassFailure = false): Promise<T> {
    const cached = this.failureCache.get(key)
    if (!bypassFailure && cached !== undefined && this.now() - cached.at < failureMs) {
      return Promise.resolve({ ...(cached.result as T) })
    }
    const pending = this.inflight.get(key)
    if (pending !== undefined) return this.cancellable(pending as Promise<T>)
    const generation = this.generation
    const promise = (async () => {
      let result: T
      try {
        result = await this.withTimeout(load(), { state: 'failed', notice: '行情请求超时' } as T)
      } catch (error) {
        result = { state: 'failed', notice: error instanceof Error ? error.message : String(error) } as T
      }
      if (this.generation !== generation) {
        return { state: 'failed', notice: '数据源已切换，请重试' } as T
      }
      // stale still carries usable data, but it is also a failed upstream
      // refresh: cache it for the normal failure window instead of hammering
      // the index on every account beat. Manual refresh bypasses this read.
      if (result.state !== 'ok') this.failureCache.set(key, { at: this.now(), result })
      else this.failureCache.delete(key)
      return result
    })().finally(() => {
      if (this.inflight.get(key) === promise) this.inflight.delete(key)
    })
    this.inflight.set(key, promise)
    return this.cancellable(promise)
  }

  private readonly failureCache = new Map<string, { at: number; result: FuturesDataResult<unknown> }>()

  private tradeDate(): string {
    return new Date(this.now() + 8 * 3_600_000).toISOString().slice(0, 10)
  }
}
