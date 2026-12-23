import type { Bar, DataState, DistributionSignal, MarketListResult, Quote, SymbolHit } from '../contract.js'
import { todayTradeDate } from '../core/calendar.js'
import { profileOf } from '../core/instrument.js'
import { boardOf, tryParseSymbol } from '../core/symbol.js'
import type { BarsResult, DistributionResult, FundAccrualRequest, FundAccrualResult, FundAccrualSignal, MarketDataPort, MoneyMarketLookupResult, NameLookupResult, QuoteResult } from './market-data-port.js'

/** Structural slice of `ctx.ftshareData`; no runtime import across packages. */
export interface FtshareToolInfoLike {
  tool: string
  title: string
  description?: string
  inputSchema?: unknown
}

export interface FtshareDataLike {
  call(interfaceName: string, args?: Record<string, unknown>): Promise<{
    ok: boolean
    state: 'available' | 'empty' | 'denied' | 'failed'
    rows: Record<string, unknown>[]
    notice?: { code: string; message: string }
  }>
  listTools(): Promise<readonly FtshareToolInfoLike[]>
}

interface Mapping {
  quoteTools?: string[]
  klineTools?: string[]
}

/** Per-symbol realtime bars first, then the generic candlestick endpoint. */
const DEFAULT_QUOTE_TOOLS = ['ft_v4_stock_realtime_day_kline', 'ft_v1_stock_candlesticks']

const DEFAULT_KLINE_TOOLS = ['ft_v1_stock_candlesticks', 'ft_v2_stock_candlesticks_batch']
/**
 * Exchange-traded funds have their own K-line interface: the stock endpoints
 * answer `are not A-share stocks`, and the ETF one takes a time window instead
 * of a bar count. Routing by instrument class is the adapter's job.
 */
const ETF_KLINE_TOOL = 'ft_v1_etf_candlesticks'
/** Every bar interface the adapter knows; all of them end in `candlesticks`. */
const isBarsTool = (tool: string): boolean => tool.includes('candlesticks')
/**
 * The one rejection that means "this instrument has no such record".
 *
 * Parameter and type errors are deliberately *not* here: they mean this
 * adapter sent a bad request, and swallowing them would book a silent zero
 * payout while the day still reports `income: ok`. Losing a dividend quietly
 * is worse than reporting the day as skipped.
 */
const NO_DATA_CODES = new Set(['UPSTREAM_REJECTED'])

/** ISO date `days` before `date`; a negative count moves forward. */
function isoDaysBefore(date: string, days: number): string {
  const start = Date.parse(`${date}T00:00:00Z`)
  return Number.isNaN(start) ? date : new Date(start - days * 86_400_000).toISOString().slice(0, 10)
}
const INTERVAL_UNITS = ['day', 'Day']

/**
 * Source tag for a quote recovered from the daily candlestick series.
 *
 * The realtime interface is a paid-tier capability; without a key (or on any
 * realtime failure) the panel prices the ticket from the last daily close. That
 * is a different kind of number, so it must not be presented as a live tick.
 */
const DAILY_BAR_SOURCE = 'daily-bar'

/**
 * Quote-list boards. `ft_v2_stock_list_filter` (paid tier) has a `board`
 * parameter; the free A-share list does not, so the board is expressed as a
 * code-range filter and verified locally over the rows it returns.
 */
type ListBoard = 'all' | 'main' | 'star' | 'chi_next' | 'bjse' | 'xshg' | 'xshe'

/**
 * Board scope pushed upstream as a `filter` expression.
 *
 * `symbol_id` string ranges are the only way to name a board on this endpoint
 * (its `board` field is not filterable and the rows are code-sorted, so the
 * STAR range would sit a thousand rows deep in the SH page). Ranges follow the
 * exchange code plan in `core/symbol.ts`: SH main 600–605, SH STAR 688/689,
 * SZ main 000–003, SZ ChiNext 300–302.
 */
const LIST_BOARD_FILTER: Record<ListBoard, string | undefined> = {
  all: undefined,
  main: '(symbol_id >= "600000" AND symbol_id < "606000") OR (symbol_id >= "000000" AND symbol_id < "004000")',
  xshg: 'market_id = "XSHG"',
  xshe: 'market_id = "XSHE"',
  bjse: 'market_id = "BJSE"',
  star: 'symbol_id >= "688000" AND symbol_id < "690000"',
  chi_next: 'symbol_id >= "300000" AND symbol_id < "303000"',
}

/** Rows per upstream page and the scan cap that keeps a free-tier page cheap. */
const LIST_RAW_PAGE_SIZE = 500
const LIST_MAX_RAW_PAGES = 5

function listBoardOf(board: string | undefined): ListBoard {
  switch (board) {
    case 'main':
    case 'star':
    case 'chi_next':
    case 'bjse':
    case 'xshg':
    case 'xshe':
      return board
    default:
      return 'all'
  }
}

/** Local board test over one list row; unparseable codes never match. */
function matchesListBoard(board: ListBoard, row: Record<string, unknown>): boolean {
  if (board === 'all') return true
  const parsed = tryParseSymbol(String(row.symbol ?? row.symbol_id ?? ''))
  if (!parsed.ok) return false
  switch (board) {
    case 'xshg':
      return parsed.symbol.exchange === 'SH'
    case 'xshe':
      return parsed.symbol.exchange === 'SZ'
    case 'bjse':
      return parsed.symbol.exchange === 'BJ'
    default:
      return boardOf(parsed.symbol) === board
  }
}

function pickNumber(row: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
    if (typeof value === 'string') {
      const parsed = Number(value.replace(/,/g, ''))
      if (Number.isFinite(parsed) && parsed > 0) return parsed
    }
  }
  return undefined
}

function pickString(row: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = row[key]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return undefined
}

function marketTimestampOf(row: Record<string, unknown>): string | undefined {
  const numeric = pickNumber(row, ['ts_millis', 'ts_ms', 'timestamp', 'ts'])
  if (numeric !== undefined) {
    const millis = numeric > 1e12 ? numeric : numeric * 1000
    return new Date(millis).toISOString()
  }
  const text = pickString(row, ['datetime', 'trade_date'])
  if (text !== undefined) {
    const parsed = Date.parse(text)
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString()
  }
  return undefined
}

function timestampOf(row: Record<string, unknown>): string {
  return marketTimestampOf(row) ?? new Date().toISOString()
}

/** Expand `{ symbol, items: [...] }` groups into flat rows. */
function flatten(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  const visit = (value: unknown, parent?: Record<string, unknown>): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, parent)
      return
    }
    if (typeof value !== 'object' || value === null) return
    const row = value as Record<string, unknown>
    const merged = parent === undefined ? row : { ...parent, ...row }
    const items = row.items
    if (Array.isArray(items)) {
      for (const item of items) visit(item, merged)
      return
    }
    out.push(merged)
  }
  visit(rows)
  return out
}

/**
 * FTShare adapter.
 *
 * The gateway exposes one interface per dataset and their parameter schemas
 * differ; the adapter pins a small preference list, normalises symbols to the
 * `.SH` / `.SZ` form the interfaces expect and flattens grouped rows.
 */
export class FtshareMarketData implements MarketDataPort {
  private readonly quoteTools: string[]
  private readonly klineTools: string[]
  private known: Set<string> | undefined
  private suspensionCache: { date: string; symbols: Set<string> } | undefined
  /** canonical id → whether the fund's metadata says `fund_type=货币型`. */
  private readonly moneyMarketCache = new Map<string, boolean>()

  constructor(private readonly service: FtshareDataLike, overrides: Mapping = {}) {
    this.quoteTools = overrides.quoteTools ?? DEFAULT_QUOTE_TOOLS
    this.klineTools = overrides.klineTools ?? DEFAULT_KLINE_TOOLS
  }

  private async available(): Promise<Set<string> | undefined> {
    if (this.known !== undefined) return this.known
    try {
      const tools = await this.service.listTools()
      // An empty list is not an empty catalogue: the upstream service answers
      // `[]` instead of throwing when the tool list cannot be read (expired
      // key, gateway down). Treating that as "no interface exists" filters
      // every quote and bar request locally, so the failure is invisible —
      // no upstream call, no notice, just "没有行情" until the process
      // restarts. Unknown is the honest reading, and it costs one retry.
      this.known = tools.length === 0 ? undefined : new Set(tools.map(tool => tool.tool))
    } catch {
      this.known = undefined
    }
    return this.known
  }

  private async call(tool: string, args: Record<string, unknown>): Promise<{
    rows: Record<string, unknown>[]
    state: DataState
    notice?: string
    /** Upstream classification code (401/route_not_allowed/UPSTREAM_UNAVAILABLE…). */
    code?: string
  }> {
    try {
      const result = await this.service.call(tool, args)
      if (result.state === 'denied') {
        return { rows: [], state: 'denied', notice: result.notice?.message ?? '接口无权限', code: result.notice?.code }
      }
      if (result.state === 'failed') {
        return { rows: [], state: 'failed', notice: result.notice?.message ?? '接口调用失败', code: result.notice?.code }
      }
      return { rows: flatten(result.rows), state: 'ok' }
    } catch (error) {
      return { rows: [], state: 'failed', notice: String(error) }
    }
  }

  /** Bar interfaces for one instrument class; the stock list never names an ETF. */
  private klineToolsFor(kind: string): string[] {
    if (kind !== 'fund') return this.klineTools
    return [...new Set(this.klineTools.map(tool => isBarsTool(tool) ? ETF_KLINE_TOOL : tool))]
  }

  /** Quote candidates for one instrument class, with the bar fallback re-routed. */
  private quoteToolsFor(kind: string): string[] {
    if (kind !== 'fund') return this.quoteTools
    return [...new Set(this.quoteTools.map(tool => isBarsTool(tool) ? ETF_KLINE_TOOL : tool))]
  }

  /**
   * Arguments for one bar interface.
   *
   * The ETF endpoint wants `since_ts_millis` + `until_ts_millis` and caps the
   * window at 12 natural months, so a bar count is converted to a day span with
   * room for weekends; callers still slice to the requested `limit`.
   */
  private klineArgs(tool: string, apiSymbol: string, limit: number, interval: string): Record<string, unknown> {
    const until = Date.now()
    if (tool === ETF_KLINE_TOOL) {
      const spanDays = Math.min(Math.max(limit * 3, 14), 360)
      return {
        symbol: apiSymbol,
        interval_unit: interval,
        since_ts_millis: until - spanDays * 86_400_000,
        until_ts_millis: until,
      }
    }
    if (tool === 'ft_v2_stock_candlesticks_batch') {
      return { symbols: [apiSymbol], interval_unit: interval, limit, until_ts_millis: until }
    }
    return { symbol: apiSymbol, interval_unit: interval, limit, until_ts_millis: until }
  }

  private async quoteFor(symbol: string): Promise<QuoteResult> {
    const parsed = tryParseSymbol(symbol)
    if (!parsed.ok) return { state: 'failed', quotes: [], notice: parsed.message }
    const apiSymbol = parsed.symbol.id
    const known = await this.available()
    const notices: string[] = []
    const codes: string[] = []
    for (const tool of this.quoteToolsFor(parsed.symbol.kind)) {
      if (known !== undefined && !known.has(tool)) continue
      if (isBarsTool(tool)) {
        for (const interval of INTERVAL_UNITS) {
          const result = await this.call(tool, this.klineArgs(tool, apiSymbol, 2, interval))
          if (result.rows.length > 0) {
            const quote = this.toQuote(parsed.symbol.id, result.rows[result.rows.length - 1], DAILY_BAR_SOURCE)
            if (quote !== undefined) return { state: 'ok', quotes: [quote] }
          }
          if (result.notice !== undefined) notices.push(result.notice)
          if (result.code !== undefined) codes.push(result.code)
        }
        continue
      }
      const result = await this.call(tool, { symbols: [apiSymbol] })
      if (result.rows.length > 0) {
        const quote = this.toQuote(parsed.symbol.id, result.rows[result.rows.length - 1], tool)
        if (quote !== undefined) return { state: 'ok', quotes: [quote] }
      }
      if (result.notice !== undefined) notices.push(result.notice)
      if (result.code !== undefined) codes.push(result.code)
    }
    const denied = notices.some(notice => /权限|denied|route_not_allowed/i.test(notice))
    return {
      state: denied ? 'denied' : 'failed',
      quotes: [],
      notice: notices.join('；') || `没有 ${symbol} 的行情`,
      ...(codes.length === 0 ? {} : { noticeCode: codes[0] }),
    }
  }

  private toQuote(symbol: string, row: Record<string, unknown>, source: string): Quote | undefined {
    const last = pickNumber(row, ['close', 'last', 'latest', 'price', '收盘', '最新价'])
    if (last === undefined) return undefined
    const prevClose = pickNumber(row, ['prev_close', 'pre_close', 'preclose', '昨收'])
    const marketTs = marketTimestampOf(row) ?? null
    return {
      symbol,
      name: pickString(row, ['name', 'symbol_name', '名称', 'sec_name']),
      last,
      prevClose,
      marketTs,
      fetchedAt: new Date().toISOString(),
      st: row.st === true,
      status: pickString(row, ['status']),
      source,
    }
  }

  /** List rows carry the exchange too; an unknown code is dropped, never guessed. */
  private toListQuote(row: Record<string, unknown>): Quote | undefined {
    const last = pickNumber(row, ['close', 'last'])
    if (last === undefined) return undefined
    const parsed = tryParseSymbol(String(row.symbol ?? row.symbol_id ?? ''))
    if (!parsed.ok) return undefined
    return {
      symbol: parsed.symbol.id,
      name: pickString(row, ['name', 'symbol_name']),
      last,
      prevClose: pickNumber(row, ['prev_close', 'pre_close']),
      marketTs: marketTimestampOf(row) ?? null,
      fetchedAt: new Date().toISOString(),
      st: row.st === true,
      status: pickString(row, ['status']),
      source: 'ft_v1_daec_stocks',
    }
  }

  async quotes(symbols: string[]): Promise<QuoteResult> {
    const unique: string[] = []
    for (const symbol of symbols) {
      const parsed = tryParseSymbol(symbol)
      if (!parsed.ok) return { state: 'failed', quotes: [], notice: parsed.message }
      if (!unique.includes(parsed.symbol.id)) unique.push(parsed.symbol.id)
    }
    if (unique.length === 0) return { state: 'ok', quotes: [] }
    const quotes: Quote[] = []
    const notices: string[] = []
    let denied = false
    let noticeCode: string | undefined
    for (const symbol of unique) {
      const result = await this.quoteFor(symbol)
      quotes.push(...result.quotes)
      if (result.state === 'denied') denied = true
      if (result.noticeCode !== undefined && noticeCode === undefined) noticeCode = result.noticeCode
      if (result.notice !== undefined && result.quotes.length === 0) notices.push(result.notice)
    }
    if (quotes.length === 0) {
      return {
        state: denied ? 'denied' : 'failed',
        quotes,
        notice: notices.join('；') || '行情不可用',
        ...(noticeCode === undefined ? {} : { noticeCode }),
      }
    }
    const suspended = await this.suspendedSymbols()
    for (const quote of quotes) {
      if (suspended.has(quote.symbol)) quote.status = 'suspended'
    }
    return { state: 'ok', quotes, notice: notices.length > 0 ? notices.join('；') : undefined }
  }

  private async suspendedSymbols(): Promise<Set<string>> {
    const date = todayTradeDate()
    if (this.suspensionCache?.date === date) return this.suspensionCache.symbols
    const symbols = new Set<string>()
    try {
      const result = await this.call('ft_v1_suspension_list', { page: 1, page_size: 200 })
      for (const row of result.rows) {
        const parsed = tryParseSymbol(String(row.symbol ?? ''))
        if (parsed.ok) symbols.add(parsed.symbol.id)
      }
    } catch {
      // The suspension list is best effort; an outage must not block quotes.
    }
    this.suspensionCache = { date, symbols }
    return symbols
  }

  async dailyBars(symbol: string, limit: number): Promise<BarsResult> {
    const parsed = tryParseSymbol(symbol)
    if (!parsed.ok) return { state: 'failed', bars: [], notice: parsed.message }
    const apiSymbol = parsed.symbol.id
    const known = await this.available()
    const notices: string[] = []
    const codes: string[] = []
    for (const tool of this.klineToolsFor(parsed.symbol.kind)) {
      if (known !== undefined && !known.has(tool)) continue
      for (const interval of INTERVAL_UNITS) {
        const result = await this.call(tool, this.klineArgs(tool, apiSymbol, limit, interval))
        if (result.rows.length > 0) {
          const bars = result.rows.map(row => this.toBar(row)).filter((bar): bar is Bar => bar !== undefined)
          if (bars.length > 0) {
            bars.sort((a, b) => a.time.localeCompare(b.time))
            return { state: 'ok', bars: bars.slice(-limit) }
          }
        }
        if (result.notice !== undefined) notices.push(result.notice)
        if (result.code !== undefined) codes.push(result.code)
      }
    }
    return {
      state: 'failed',
      bars: [],
      notice: notices.join('；') || `没有 ${symbol} 的日 K 数据`,
      ...(codes.length === 0 ? {} : { noticeCode: codes[0] }),
    }
  }

  /**
   * Cash distributions for one trade date, picked by instrument class.
   *
   * A stock dividend is published as a per-share cash amount; an ETF is
   * published as an adjustment factor whose step is exactly the ex-date (the
   * adjusted close series itself is too noisy to difference day by day). Both
   * are normalised into one signal so `core/income` never learns the class.
   */
  async distributions(symbols: string[], date: string): Promise<DistributionResult> {
    const signals: Record<string, DistributionSignal> = {}
    const published: string[] = []
    const notices: string[] = []
    let noticeCode: string | undefined
    let state: DataState = 'ok'
    const compact = date.replaceAll('-', '')
    for (const raw of symbols) {
      const parsed = tryParseSymbol(raw)
      if (!parsed.ok) continue
      const symbol = parsed.symbol
      if (symbol.kind === 'fund') {
        const result = await this.call('ft_v1_etf_adjust_factor', { symbol: symbol.id, trade_date: compact })
        if (result.state !== 'ok') {
          // A rejected request means "this fund has no factor", not that the
          // whole day is unknown; an outage or a denied key does.
          if (!NO_DATA_CODES.has(result.code ?? '')) state = result.state
          if (result.notice !== undefined) notices.push(result.notice)
          if (noticeCode === undefined && result.code !== undefined) noticeCode = result.code
          continue
        }
        // Exact row only: a row for another symbol or another date would
        // multiply this instrument's previous close by someone else's factor.
        const row = result.rows.find(item =>
          String(item.symbol ?? '') === symbol.id && String(item.trade_date ?? compact) === compact)
        if (row !== undefined) published.push(symbol.id)
        const factor = row === undefined ? 1 : Number(row.adj_factor)
        if (Number.isFinite(factor) && factor > 1) signals[symbol.id] = { factor }
        continue
      }
      if (symbol.kind !== 'stock') continue
      // The dividend interface filters on the announcement / record date, not
      // on the ex-date: asking for the ex-date alone returns nothing. Query a
      // wide window and match the ex-date locally.
      const result = await this.call('ft_v2_stock_dividends_effective', {
        symbol: symbol.id,
        since_date: isoDaysBefore(date, 240),
        until_date: isoDaysBefore(date, -1),
      })
      if (result.state !== 'ok') {
        if (!NO_DATA_CODES.has(result.code ?? '')) state = result.state
        if (result.notice !== undefined) notices.push(result.notice)
        if (noticeCode === undefined && result.code !== undefined) noticeCode = result.code
        continue
      }
      const row = result.rows.find(item =>
        String(item.ex_dividend_date ?? '') === date && String(item.symbol ?? '') === symbol.id)
      if (row !== undefined) published.push(symbol.id)
      const ratio = row === undefined ? 0 : Number(row.cash_dividend_ratio)
      const perShare = Number.isFinite(ratio) && ratio > 0 ? ratio / 10 : 0
      if (perShare > 0) signals[symbol.id] = { perShare }
    }
    return {
      state,
      signals,
      ...(published.length === 0 ? {} : { published }),
      ...(notices.length === 0 ? {} : { notice: notices.join('；') }),
      ...(noticeCode === undefined ? {} : { noticeCode }),
    }
  }

  /**
   * Classify a fund as money-market or not from its metadata.
   *
   * A missing row or a failed lookup is an error, not a silent "no accrual":
   * treating an unknown fund as non-money-market would recreate the silent
   * zero this accrual path exists to remove.
   */
  private async isMoneyMarket(symbol: { id: string; code: string }): Promise<{
    state: DataState
    value?: boolean
    notice?: string
    code?: string
  }> {
    const cached = this.moneyMarketCache.get(symbol.id)
    if (cached !== undefined) return { state: 'ok', value: cached }
    const result = await this.call('ft_v1_fund_fund_list', { fund_code: symbol.code, page: 1, page_size: 5 })
    if (result.state !== 'ok') {
      return { state: result.state, ...(result.notice === undefined ? {} : { notice: result.notice }), ...(result.code === undefined ? {} : { code: result.code }) }
    }
    const row = result.rows.find(item => String(item.fund_code ?? '') === symbol.code)
    if (row === undefined) return { state: 'failed', notice: `未找到基金 ${symbol.code} 的基础信息` }
    const value = String(row.fund_type ?? '') === '货币型'
    this.moneyMarketCache.set(symbol.id, value)
    return { state: 'ok', value }
  }

  /**
   * Classify held funds for the position hint. Only metadata is read: no NAV
   * request, no accrual, and an unknown answer stays an error rather than a
   * silent "not a money-market fund".
   */
  async moneyMarketFunds(symbols: string[]): Promise<MoneyMarketLookupResult> {
    const moneyMarket: string[] = []
    const notices: string[] = []
    let state: DataState = 'ok'
    let noticeCode: string | undefined
    for (const raw of symbols) {
      const parsed = tryParseSymbol(raw)
      if (!parsed.ok || parsed.symbol.kind !== 'fund') continue
      const symbol = parsed.symbol
      if (moneyMarket.includes(symbol.id)) continue
      const classification = await this.isMoneyMarket(symbol)
      if (classification.state !== 'ok') {
        state = classification.state === 'denied' ? 'denied' : 'failed'
        if (classification.notice !== undefined) notices.push(classification.notice)
        if (noticeCode === undefined) noticeCode = classification.code
        continue
      }
      if (classification.value === true) moneyMarket.push(symbol.id)
    }
    return {
      state,
      moneyMarket,
      ...(notices.length === 0 ? {} : { notice: notices.join('；') }),
      ...(noticeCode === undefined ? {} : { noticeCode }),
    }
  }

  /**
   * Funds that pay out on `date`, for the position hint.
   *
   * It reads the same per-date adjustment factor as the accrual, restricted to
   * listed funds, but is kept as a separate port method: the hint is display
   * only and a "not published yet" answer here must never stop the close from
   * booking the payout later.
   */
  async exDividendHints(symbols: string[], date: string): Promise<DistributionResult> {
    const funds: string[] = []
    for (const raw of symbols) {
      const parsed = tryParseSymbol(raw)
      if (parsed.ok && parsed.symbol.kind === 'fund' && !funds.includes(parsed.symbol.id)) funds.push(parsed.symbol.id)
    }
    if (funds.length === 0) return { state: 'ok', signals: {} }
    return this.distributions(funds, date)
  }

  /**
   * Money-market growth for each request's (fromDate, toDate] window.
   *
   * The ETF adjustment factor is identically 1 for money-market funds, so this
   * path reads the fund's total-return NAV series instead. `daily_profit` is
   * not universal (511880 reports 0 while its adjusted NAV still grows), which
   * is why the interval ratio of `adjusted_unit_nav` is the primary signal.
   */
  async fundAccruals(requests: FundAccrualRequest[], toDate: string): Promise<FundAccrualResult> {
    const signals: Record<string, FundAccrualSignal> = {}
    const moneyMarket: string[] = []
    const notices: string[] = []
    let noticeCode: string | undefined
    let state: DataState = 'ok'
    const toCompact = Number(toDate.replaceAll('-', ''))
    for (const request of requests) {
      const parsed = tryParseSymbol(request.symbol)
      if (!parsed.ok || parsed.symbol.kind !== 'fund') continue
      const symbol = parsed.symbol
      if (moneyMarket.includes(symbol.id)) continue
      const classification = await this.isMoneyMarket(symbol)
      if (classification.state !== 'ok') {
        state = classification.state === 'denied' ? 'denied' : 'failed'
        if (classification.notice !== undefined) notices.push(classification.notice)
        if (noticeCode === undefined) noticeCode = classification.code
        continue
      }
      if (classification.value !== true) continue
      moneyMarket.push(symbol.id)
      const fromCompact = Number(request.fromDate.replaceAll('-', ''))
      const start = isoDaysBefore(request.fromDate, 30)
      const result = await this.call('ft_v1_fund_fund_net_value', {
        fund_code: symbol.code,
        start_date: Number(start.replaceAll('-', '')),
        end_date: toCompact,
        page: 1,
        page_size: 200,
      })
      if (result.state !== 'ok') {
        state = result.state === 'denied' ? 'denied' : 'failed'
        if (result.notice !== undefined) notices.push(result.notice)
        if (noticeCode === undefined) noticeCode = result.code
        continue
      }
      const rows = result.rows
        .map(row => ({
          date: Number(String(row.nav_date ?? '').replaceAll('-', '')),
          adj: Number(row.adjusted_unit_nav),
        }))
        .filter(row => Number.isFinite(row.date) && Number.isFinite(row.adj) && row.adj > 0)
        .sort((a, b) => a.date - b.date)
      const base = rows.filter(row => row.date <= fromCompact).at(-1)
      const end = rows.filter(row => row.date <= toCompact).at(-1)
      if (base === undefined || end === undefined) {
        state = 'failed'
        notices.push(`缺少 ${symbol.id} 的基金净值`)
        continue
      }
      const growth = toCompact <= fromCompact ? 0 : end.adj / base.adj - 1
      if (!Number.isFinite(growth)) {
        state = 'failed'
        notices.push(`${symbol.id} 的基金净值无法换算`)
        continue
      }
      const endDate = String(end.date)
      signals[symbol.id] = {
        growth: Math.max(0, growth),
        navDate: `${endDate.slice(0, 4)}-${endDate.slice(4, 6)}-${endDate.slice(6, 8)}`,
      }
    }
    return {
      state,
      signals,
      moneyMarket,
      ...(notices.length === 0 ? {} : { notice: notices.join('；') }),
      ...(noticeCode === undefined ? {} : { noticeCode }),
    }
  }

  async minuteBars(symbol: string, date?: string): Promise<BarsResult> {
    const parsed = tryParseSymbol(symbol)
    if (!parsed.ok) return { state: 'failed', bars: [], notice: parsed.message }
    const apiSymbol = parsed.symbol.id
    const target = date ?? todayTradeDate()
    if (target === todayTradeDate()) {
      const result = await this.call('ft_v4_stock_realtime_minute_kline', { symbols: [apiSymbol] })
      if (result.rows.length > 0) {
        const bars = result.rows.map(row => this.toBar(row)).filter((bar): bar is Bar => bar !== undefined)
        bars.sort((a, b) => a.time.localeCompare(b.time))
        return { state: 'ok', bars }
      }
      if (result.notice !== undefined) {
        return { state: result.state, bars: [], notice: result.notice, ...(result.code === undefined ? {} : { noticeCode: result.code }) }
      }
    }
    const start = Date.parse(`${target}T00:00:00+08:00`)
    const result = await this.call('ft_v2_stock_minutes', {
      symbol: apiSymbol,
      since_ts_millis: start,
      until_ts_millis: start + 86_400_000 - 1,
      interval_value: 1,
    })
    if (result.rows.length > 0) {
      const bars = result.rows.map(row => this.toBar(row)).filter((bar): bar is Bar => bar !== undefined)
      bars.sort((a, b) => a.time.localeCompare(b.time))
      return { state: 'ok', bars }
    }
    return {
      state: result.state,
      bars: [],
      notice: result.notice ?? `没有 ${symbol} 的分钟数据`,
      ...(result.code === undefined ? {} : { noticeCode: result.code }),
    }
  }

  async search(query: string, limit: number): Promise<SymbolHit[]> {
    const result = await this.call('ft_v1_search', { query, limit })
    const hits: SymbolHit[] = []
    for (const row of result.rows) {
      const parsed = tryParseSymbol(String(row.symbol ?? ''))
      if (!parsed.ok) continue
      const name = String(row.name ?? '')
      if (name === '') continue
      hits.push({ symbol: parsed.symbol.id, name })
    }
    return hits
  }

  /**
   * Paged A-share quote list from the free-tier endpoint.
   *
   * The paid filter interface is not available without a key, so the board is
   * resolved from the canonical symbol instead: a code range (or exchange) goes
   * upstream as a `filter` expression and the board split is checked again
   * locally on the rows we keep. A page may still need a few upstream pages when
   * the local check drops rows, which is acceptable for a list the user opens
   * on demand.
   */
  /**
   * Display names, one request per symbol.
   *
   * The quote endpoints are K-line endpoints and carry no name, so a fund asks
   * the fund basic-info interface and a stock reuses the search index with the
   * code as the query. A miss is not an error: the caller caches it and the
   * panel keeps its placeholder.
   */
  async lookupNames(symbols: readonly string[]): Promise<NameLookupResult> {
    const names: Record<string, string> = {}
    for (const symbol of symbols) {
      const parsed = tryParseSymbol(symbol)
      if (!parsed.ok) continue
      const id = parsed.symbol.id
      const code = id.slice(0, 6)
      try {
        if (profileOf(id).class === 'fund') {
          const result = await this.call('ft_v1_fund_fund_basicinfo', { fund_code: code, page: 1, page_size: 5 })
          const name = result.rows
            .map(row => pickString(row, ['name', 'fund_name', 'short_name', 'fund_short_name', '基金简称', '基金名称']))
            .find(item => item !== undefined && item.trim() !== '')
          if (name !== undefined) names[id] = name.trim()
        } else {
          const hit = (await this.search(id, 10)).find(item => item.symbol === id)
          if (hit !== undefined && hit.name.trim() !== '') names[id] = hit.name.trim()
        }
      } catch {
        // A name is optional; the caller records the miss and moves on.
      }
    }
    return { state: Object.keys(names).length > 0 ? 'ok' : 'failed', names }
  }

  async marketList(input: { board?: string; page?: number; pageSize?: number } = {}): Promise<MarketListResult> {
    const page = Math.max(1, input.page ?? 1)
    const pageSize = Math.min(Math.max(1, input.pageSize ?? 50), 500)
    const board = listBoardOf(input.board)
    const filter = LIST_BOARD_FILTER[board]
    const wanted = page * pageSize
    const rows: Record<string, unknown>[] = []
    let state: DataState = 'ok'
    let notice: string | undefined
    let noticeCode: string | undefined
    let rawPage = 1
    while (rows.length < wanted && rawPage <= LIST_MAX_RAW_PAGES) {
      const result = await this.call('ft_v1_daec_stocks', {
        page: rawPage,
        page_size: LIST_RAW_PAGE_SIZE,
        ...(filter === undefined ? {} : { filter }),
      })
      if (result.state !== 'ok') {
        state = result.state
        notice = result.notice
        noticeCode = result.code
        break
      }
      for (const row of result.rows) {
        if (matchesListBoard(board, row)) rows.push(row)
      }
      if (result.rows.length < LIST_RAW_PAGE_SIZE) break
      rawPage += 1
    }
    if (state === 'ok' && rows.length < wanted && notice === undefined) {
      // Not a tier limit: this adapter stops scanning after LIST_MAX_RAW_PAGES,
      // so say what the reader can do rather than naming a plan they may not have.
      notice = '列表翻页有上限，可用搜索或换板块继续找'
    }
    return {
      state,
      quotes: rows.slice((page - 1) * pageSize, wanted)
        .map(row => this.toListQuote(row))
        .filter((quote): quote is Quote => quote !== undefined),
      page,
      notice,
      ...(noticeCode === undefined ? {} : { noticeCode }),
    }
  }

  private toBar(row: Record<string, unknown>): Bar | undefined {
    const close = pickNumber(row, ['close', '收盘', 'close_price'])
    if (close === undefined) return undefined
    return {
      time: timestampOf(row),
      open: pickNumber(row, ['open', '开盘']) ?? close,
      high: pickNumber(row, ['high', '最高']) ?? close,
      low: pickNumber(row, ['low', '最低']) ?? close,
      close,
      volume: pickNumber(row, ['volume', 'vol', '成交量']),
    }
  }
}
