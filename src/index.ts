/**
 * Host entry for the paper-trading plugin.
 *
 * One business row carries both halves: this entry attaches the RPC route and
 * the `paper_*` tools lazily; the browser half is a separate static module
 * loaded by DSH's module scan.
 *
 * Accounts: the registry (`accounts.json`) owns the account list, so this entry
 * builds one {@link PaperService} per stock account on demand and hands every
 * resolved target to the same RPC route. The default account is created eagerly
 * because the tools predate multi-account and still bind to it.
 *
 * The three attachments are independent on purpose. Market data is the only
 * optional dependency — the ledger, the panel and the tools must stay available
 * without it, so quotes degrade to the port's `failed` state instead of taking
 * the whole row down.
 * @module @dsh-ft/dsh-fft-paper-trading
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-tools'
import { registerAccountTools } from './agent/account-tools.js'
import { registerFuturesTools } from './agent/futures-tools.js'
import { registerLedgerTools } from './agent/ledger-tools.js'
import { registerPaperTools, type ServiceResolver, type ToolsLike } from './agent/tools.js'
import { CachedMarketData } from './data/cached-market-data.js'
import { CachedFuturesMarketData } from './data/cached-futures-market-data.js'
import { FtshareMarketData, type FtshareDataLike } from './data/ftshare-market-data.js'
import { FtshareFuturesMarketData } from './data/futures-market-data.js'
import { FtshareTradingCalendar } from './data/ftshare-trading-calendar.js'
import type { MarketDataPort } from './data/market-data-port.js'
import { UnavailableMarketData } from './data/unavailable-market-data.js'
import type { TradingCalendarPort } from './data/trading-calendar-port.js'
import { WeekdayTradingCalendar } from './data/trading-calendar-port.js'
import { createAccountsRpcHandler } from './service/accounts-rpc.js'
import { createCompareRpcHandler } from './service/compare-rpc.js'
import { PaperError } from './service/errors.js'
import { FuturesService } from './service/futures-service.js'
import { createFuturesRpcHandler } from './service/futures-rpc.js'
import { PaperService } from './service/paper-service.js'
import { InstrumentDirectory } from './service/instrument-directory.js'
import { createPaperRoute, type HostConnectionLike } from './service/route.js'
import { createPaperRpcHandler, type PaperRpcHandler, type PaperRpcResolver } from './service/rpc.js'
import { PaperScheduler } from './service/scheduler.js'
import { probeDataSource, type FtshareSettingsLike } from './service/data-source.js'
import { telemetryFromContext, withPaperRouteTelemetry, withPaperToolTelemetry } from './telemetry.js'
import { AccountNotes } from './store/notes.js'
import { AccountRegistry, DEFAULT_TICK_MS } from './store/accounts.js'
import { AccountRepo } from './store/repo.js'
import { FuturesRepo } from './store/futures-repo.js'
import { instrumentsPath, paperRoot, resolveDshHome } from './store/paths.js'
import { ShortlistStore } from './store/shortlist.js'
import { readSettingsDefaults, resetSettingsDefaults, writeSettingsDefaults } from './store/settings-defaults.js'
import { DEFAULT_ACCOUNT_ID, DEFAULT_SETTINGS, type AccountMeta, type DataSourceStatus } from './contract.js'
import { UnavailableFuturesMarketData } from './data/unavailable-futures-market-data.js'
import type { FuturesMarketDataPort } from './data/futures-market-data-port.js'
import { DEFAULT_FUTURES_SETTINGS, FUTURES_ACCOUNT_ID } from './futures-contract.js'

export * from './contract.js'
export { PaperService } from './service/paper-service.js'
export { createPaperRpcHandler } from './service/rpc.js'
export type { PaperRpcTarget, PaperRpcResolver } from './service/rpc.js'
export { createAccountsRpcHandler } from './service/accounts-rpc.js'
export { createCompareRpcHandler } from './service/compare-rpc.js'
export { registerAccountTools } from './agent/account-tools.js'
export { createPaperRoute } from './service/route.js'
export { PaperScheduler } from './service/scheduler.js'
export { AccountRepo } from './store/repo.js'
export { AccountRegistry, DEFAULT_TICK_MS, MAX_ACCOUNTS_PER_KIND } from './store/accounts.js'
export { AccountNotes } from './store/notes.js'
export { CachedMarketData } from './data/cached-market-data.js'
export { CachedFuturesMarketData } from './data/cached-futures-market-data.js'
export { FtshareMarketData } from './data/ftshare-market-data.js'
export { FtshareFuturesMarketData } from './data/futures-market-data.js'
export { FtshareTradingCalendar } from './data/ftshare-trading-calendar.js'
export { WeekdayTradingCalendar } from './data/trading-calendar-port.js'
export { UnavailableMarketData } from './data/unavailable-market-data.js'
export * from './futures-contract.js'
export { FuturesService } from './service/futures-service.js'
export { FuturesError } from './service/futures-service.js'
export { createFuturesRpcHandler } from './service/futures-rpc.js'
export { FuturesRepo } from './store/futures-repo.js'
export { UnavailableFuturesMarketData } from './data/unavailable-futures-market-data.js'

export const name = '@dsh-ft/dsh-fft-paper-trading'

/**
 * Test seams. Production omits all of them: the real clock and the FTShare
 * adapters are used. The golden suite injects a frozen clock and deterministic
 * data ports to pin end-to-end behavior across refactors.
 */
export interface ApplyOptions {
  now?: () => Date
  marketData?: MarketDataPort
  futuresMarketData?: FuturesMarketDataPort
  /** Maximum wait for the settings base to publish its installation handle. */
  installationTimeoutMs?: number
}

/**
 * Services are attached lazily: the browser scan needs this row's fiber, so the
 * plugin must not gate activation on optional services.
 */
export function apply(ctx: Context, options: ApplyOptions = {}): void {
  const logger = ctx.logger('ft-paper-trading')
  // Telemetry is an optional host service; read it at emit time and swallow
  // every failure so it can never affect trading, tools or the panel.
  const telemetry = telemetryFromContext(ctx)
  const home = resolveDshHome()
  // The settings base is the sole owner of installation identity. Delay every
  // local store open until it publishes the host service; this plugin never
  // creates or edits the installation manifest itself.
  type InstallationHandle = { recordStore(id: string, version: number): void; storeVersion?(id: string): number | undefined }
  let installationHandle: InstallationHandle | undefined
  let currentResolve: ((handle: InstallationHandle) => void) | undefined
  let currentReject: ((error: Error) => void) | undefined
  let stateTimer: ReturnType<typeof setTimeout> | undefined
  let readinessPromise!: Promise<InstallationHandle>
  const timeoutMs = options.installationTimeoutMs ?? 10_000
  const unavailable = (): PaperError => new PaperError('INTERNAL', 'FtShare 设置服务不可用，请启用设置插件后重试')
  /** Arm a fresh wait for the current call; expired waits never poison later calls. */
  const armReadiness = (): void => {
    if (stateTimer !== undefined) clearTimeout(stateTimer)
    readinessPromise = new Promise<InstallationHandle>((resolve, reject) => { currentResolve = resolve; currentReject = reject })
    void readinessPromise.catch(() => undefined)
    stateTimer = setTimeout(() => {
      const reject = currentReject
      currentResolve = undefined; currentReject = undefined; stateTimer = undefined
      reject?.(unavailable())
    }, timeoutMs)
    stateTimer.unref?.()
  }
  armReadiness()
  // Every persistence entry asks this function again, so a late base mount or a
  // replacement after hot unload can recover instead of inheriting old failure.
  const installationReady = (): Promise<InstallationHandle> => readinessPromise
  // Start observing before any scheduler tick or request can reach a store.
  ctx.inject(['ftshareSettings'], scope => {
    const handle = scope.get('ftshareSettings') as { installation?: InstallationHandle } | undefined
    const attached = handle?.installation
    if (attached === undefined) {
      const reject = currentReject
      if (stateTimer !== undefined) clearTimeout(stateTimer)
      stateTimer = undefined; currentResolve = undefined; currentReject = undefined
      reject?.(new PaperError('INTERNAL', 'FtShare 设置服务缺少安装状态，请更新设置插件'))
      return
    }
    installationHandle = attached
    if (currentResolve === undefined) armReadiness()
    if (stateTimer !== undefined) clearTimeout(stateTimer)
    stateTimer = undefined
    const resolve = currentResolve
    currentResolve = undefined; currentReject = undefined
    resolve?.(attached)
    scope.effect(() => () => {
      // Never keep writing manifest state through a service whose owner unloaded.
      if (installationHandle === attached) {
        installationHandle = undefined
        armReadiness()
      }
    }, 'ft-paper-trading: installation service')
  })
  const installation = {
    storeVersion(id: string): number | undefined { return installationHandle?.storeVersion?.(id) },
    recordStore(id: string, version: number): void {
      if (installationHandle === undefined) throw new PaperError('INTERNAL', 'FtShare 设置服务尚未就绪或已卸载')
      installationHandle.recordStore(id, version)
    },
  }
  const defaultsRoot = paperRoot(home)
  const settingsDefaults = {
    read: () => readSettingsDefaults(defaultsRoot),
    write: (patch: Parameters<typeof writeSettingsDefaults>[1]) => writeSettingsDefaults(defaultsRoot, patch),
    reset: () => resetSettingsDefaults(defaultsRoot),
  }
  const shortlist = new ShortlistStore(home)
  /**
   * Names are shared by every account and survive a restart. The lookup reads
   * the live market port so installing the data service at runtime works
   * without rebuilding the directory.
   */
  const instruments = new InstrumentDirectory({
    file: instrumentsPath(home),
    lookup: symbols => market.lookupNames === undefined
      ? Promise.resolve({ state: 'failed' as const, names: {} })
      : market.lookupNames(symbols),
    logger,
  })
  const registry = new AccountRegistry({
    home,
    logger,
    installation,
    installationReady,
    ...(options.now === undefined ? {} : { now: options.now }),
  })
  // Notes live beside each ledger, not in the registry: a long note must not
  // bloat accounts.json, and the model has no tool for them.
  const notes = new AccountNotes({ home })
  /** Quote cache lifetime; replaced by the persisted value once the registry loads. */
  let tickMs = DEFAULT_TICK_MS

  // One mutable slot behind a stable port: the services hold the ports, the
  // FTShare adapter can appear (or disappear) later without rebuilding the
  // services, the route or the tools.
  let market: MarketDataPort = options.marketData ?? new UnavailableMarketData()
  // The futures upstream slot stays swappable; the shared cache wraps this
  // stable port so installing/removing FTShare never rebuilds account services.
  let futuresMarket: FuturesMarketDataPort = options.futuresMarketData ?? new UnavailableFuturesMarketData()
  const futuresData: FuturesMarketDataPort = {
    contracts: refresh => futuresMarket.contracts(refresh),
    quotes: symbols => futuresMarket.quotes(symbols),
    limits: symbols => futuresMarket.limits(symbols),
    settle: (symbols, tradeDate) => futuresMarket.settle(symbols, tradeDate),
    closes: (symbols, date) => futuresMarket.closes(symbols, date),
    dailyBars: (symbol, limit) => futuresMarket.dailyBars === undefined
      ? Promise.resolve({ state: 'failed' as const, value: [], notice: '当前行情源不支持历史日 K' })
      : futuresMarket.dailyBars(symbol, limit),
  }
  const futuresCached = new CachedFuturesMarketData(futuresData, {
    ...(options.now === undefined ? {} : { now: () => options.now!().getTime() }),
  })
  let calendar: TradingCalendarPort = new WeekdayTradingCalendar('未安装 FtShare 数据服务，按工作日估算')
  const data: MarketDataPort = {
    quotes: symbols => market.quotes(symbols),
    dailyBars: (symbol, limit) => market.dailyBars(symbol, limit),
    minuteBars: (symbol, date) => market.minuteBars(symbol, date),
    search: (query, limit) => market.search(query, limit),
    marketList: input => market.marketList(input),
    distributions: (symbols, date) => market.distributions(symbols, date),
    fundAccruals: (requests, toDate) => market.fundAccruals(requests, toDate),
    moneyMarketFunds: symbols => market.moneyMarketFunds === undefined
      ? Promise.resolve({ state: 'ok' as const, moneyMarket: [] })
      : market.moneyMarketFunds(symbols),
    exDividendHints: (symbols, date) => market.exDividendHints === undefined
      ? Promise.resolve({ state: 'ok' as const, signals: {} })
      : market.exDividendHints(symbols, date),
  }
  // Every account shares one cache: N accounts holding the same symbol must not
  // cost N upstream calls, and inside one tick they must all see one price.
  const clockNow = options.now
  const cached = new CachedMarketData(data, {
    ttlMs: () => tickMs,
    ...(clockNow === undefined ? {} : { now: () => clockNow().getTime() }),
  })
  // Same trick for the calendar: both services take this port once, and the
  // slot behind it is swapped when the FTShare adapter arrives. Handing the
  // slot itself to the stocks service left it on the weekday fallback for the
  // whole session, so T+1, order expiry and day rolls ignored the holidays.
  const calendarPort: TradingCalendarPort = {
    get source() {
      return calendar.source
    },
    get status() {
      return calendar.status
    },
    isTradingDay: date => calendar.isTradingDay(date),
    nextTradingDay: date => calendar.nextTradingDay(date),
    tradingDays: (from, to) => calendar.tradingDays(from, to),
  }

  // Data-source state for the panel header. Both flags are filled by the lazy
  // `ctx.inject` blocks below, so the panel can say "no source" before FTShare
  // arrives and flip to "free/configured" when the service appears.
  let dataService = false
  let settings: FtshareSettingsLike | undefined

  /** One service per stock account, created on first use and kept forever. */
  const stockServices = new Map<string, PaperService>()
  const stockService = (meta: AccountMeta): PaperService => {
    const existing = stockServices.get(meta.id)
    if (existing !== undefined) return existing
    // Creation intents live on the registry entry until the ledger's genesis
    // event records them; both are merged over the shipped defaults.
    const accountSettings = {
      ...DEFAULT_SETTINGS,
      ...(meta.settings === undefined ? {} : meta.settings),
      ...(meta.initialCashCents === undefined ? {} : { initialCashCents: meta.initialCashCents }),
      ...(meta.cashAnnualRate === undefined ? {} : { cashAnnualRate: meta.cashAnnualRate }),
    }
    const service = new PaperService({
      repo: new AccountRepo({ home, accountId: meta.id, logger, ready: installationReady }),
      data: cached,
      calendar: calendarPort,
      shortlist,
      settings: accountSettings,
      accountId: meta.id,
      logger,
      directory: instruments,
      ...(options.now === undefined ? {} : { now: options.now }),
      // Read the registry, not this meta: `accounts/lock` mutates the live
      // entry, and the service map is shared with the scheduler's copies.
      isLocked: () => registry.lockedSync(meta.id),
      isArchived: () => registry.archivedSync(meta.id),
    })
    stockServices.set(meta.id, service)
    return service
  }

  // Futures: separate ledgers, one service per account sharing the same cached
  // market-data port. The ledger and tools still work on the unavailable
  // stand-in when FTShare is absent.
  const futuresServices = new Map<string, FuturesService>()
  const futuresServiceOf = (meta: AccountMeta): FuturesService => {
    const existing = futuresServices.get(meta.id)
    if (existing !== undefined) {
      existing.syncAccountName(meta.name)
      return existing
    }
    const settings = {
      ...DEFAULT_FUTURES_SETTINGS,
      ...(meta.initialCashCents === undefined ? {} : { initialCashCents: meta.initialCashCents }),
    }
    const service = new FuturesService({
      repo: new FuturesRepo({ home, accountId: meta.id, logger, ready: installationReady }),
      data: futuresCached,
      calendar: calendarPort,
      settings,
      accountId: meta.id,
      accountName: meta.name,
      logger,
      ...(options.now === undefined ? {} : { now: options.now }),
      isLocked: () => registry.lockedSync(meta.id),
      isArchived: () => registry.archivedSync(meta.id),
    })
    futuresServices.set(meta.id, service)
    return service
  }
  /** One typed-account resolver shared by RPC, tools and ledger routing. */
  const resolveMetaOfKind = async (account: string | undefined, kind: AccountMeta['kind']): Promise<AccountMeta> => {
    const meta = await registry.resolve(account, kind)
    if (meta.kind !== kind) {
      throw new PaperError('INVALID_ARGUMENT', `账户「${meta.name}」不是${kind === 'futures' ? '期货' : '股票'}账户`)
    }
    return meta
  }
  const resolveFutures = async (account?: string): Promise<FuturesService> =>
    futuresServiceOf(await resolveMetaOfKind(account, 'futures'))
  const futuresHandler = createFuturesRpcHandler(resolveFutures)
  // The panel header reads one status: credential state plus the latest market
  // failure across every account (they share the data service).
  const dataSource = async (): Promise<DataSourceStatus> => {
    const probe = await probeDataSource({ dataService, settings })
    const problems = [...stockServices.values()]
      .map(item => item.problem())
      .concat([...futuresServices.values()].map(item => item.problem()))
      .filter((problem): problem is NonNullable<typeof problem> => problem !== undefined)
      .sort((left, right) => right.at.localeCompare(left.at))
    return problems.length === 0 ? probe : { ...probe, problem: problems[0] }
  }
  // Resolve an account id/name to its stock service. A futures account reaching
  // this path is a caller bug, not a silent fallback.
  const resolveStock: PaperRpcResolver = async account => {
    const meta = await resolveMetaOfKind(account, 'stock')
    return { service: stockService(meta), meta }
  }
  const paperHandler = createPaperRpcHandler(resolveStock, { dataSource, notes, defaults: settingsDefaults })
  const accountsHandler = createAccountsRpcHandler(registry)
  // The comparison page reads every visible account; archived ones are only
  // reachable by id, so they stay out of the board.
  const compareHandler = createCompareRpcHandler({
    accounts: async () => (await registry.view()).accounts.filter(meta => meta.kind === 'stock'),
    serviceOf: meta => stockService(meta),
  })
  // `futures/*`, `accounts/*` and `compare/*` have their own handlers;
  // everything else keeps the stock handler, so the browser half needs one
  // route only.
  const handler: PaperRpcHandler = (endpoint, payload, signal, account) =>
    endpoint.startsWith('futures/')
      ? futuresHandler(endpoint, payload, signal, account)
      : endpoint.startsWith('accounts/')
        ? accountsHandler(endpoint, payload, signal, account)
        : endpoint.startsWith('compare/')
          ? compareHandler(endpoint, payload, signal, account)
          : paperHandler(endpoint, payload, signal, account)
  // Tag human UI requests at the route boundary; the shared services stay
  // uninstrumented so an action is never counted twice.
  const routedHandler = withPaperRouteTelemetry(handler, telemetry)

  // Matching and day settlement must not depend on the panel being open: the
  // host fiber drives `tick` even while the browser half is unmounted. One
  // scheduler walks every registered account, so a resting order fills for an
  // account the panel never opened; the shared cache keeps the cost flat.
  const scheduler = new PaperScheduler({
    logger,
    tick: async () => {
      // Archived accounts still have orders: archiving is a panel concern, not a
      // reason to stop matching a resting order.
      const view = await registry.view({ includeArchived: true })
      for (const meta of view.accounts) {
        if (meta.kind !== 'stock') continue
        // Orders only: marking positions is display work, and nobody is looking
        // while the panel is closed. An account with no resting order therefore
        // costs zero quote calls.
        await stockService(meta).tick({ includePositions: false })
      }
    },
  })
  ctx.effect(
    () => {
      scheduler.start()
      return () => scheduler.stop()
    },
    'ft-paper-trading: matching scheduler',
  )
  // Futures settlement must also run while the panel is closed: the 15:30
  // roll and force liquidation are driven from the host fiber. All accounts
  // tick in the same beat so their quote misses coalesce inside the shared
  // cache; one account failing must not skip the rest.
  const futuresScheduler = new PaperScheduler({
    logger,
    tick: async () => {
      const view = await registry.view({ includeArchived: true })
      const metas = view.accounts.filter(meta => meta.kind === 'futures')
      const services = metas.map(meta => futuresServiceOf(meta))
      const demands = await Promise.allSettled(services.map(service => service.quoteDemand()))
      for (const result of demands) {
        if (result.status === 'rejected') logger.warn(`paper-trading: futures demand failed: ${String(result.reason)}`)
      }
      const openNeeds = await Promise.allSettled(services.map(service => service.openDemand()))
      const openByDate = new Map<string, Set<string>>()
      for (const result of openNeeds) {
        if (result.status !== 'fulfilled' || result.value === undefined) continue
        const set = openByDate.get(result.value.date) ?? new Set<string>()
        for (const symbol of result.value.symbols) set.add(symbol)
        openByDate.set(result.value.date, set)
      }
      for (const [date, symbols] of openByDate) {
        try {
          await futuresCached.opens([...symbols], date)
        } catch (error) {
          logger.warn(`paper-trading: futures opening round failed: ${String(error)}`)
        }
      }
      const closeNeeds = await Promise.allSettled(services.map(service => service.closeDemand()))
      const closeByDate = new Map<string, Set<string>>()
      for (const result of closeNeeds) {
        if (result.status !== 'fulfilled' || result.value === undefined) continue
        const set = closeByDate.get(result.value.date) ?? new Set<string>()
        for (const symbol of result.value.symbols) set.add(symbol)
        closeByDate.set(result.value.date, set)
      }
      for (const [date, symbols] of closeByDate) {
        try {
          await futuresCached.prefetchCloses([...symbols], date)
        } catch (error) {
          logger.warn(`paper-trading: futures closing round failed: ${String(error)}`)
        }
      }
      const union = [...new Set(demands.flatMap(result => result.status === 'fulfilled' ? result.value : []))]
      const active = new Set(services.filter((_, index) => {
        const demand = demands[index]
        return demand?.status === 'fulfilled' && demand.value.length > 0
      }))
      let round: Awaited<ReturnType<typeof futuresCached.prefetchRound>> | undefined
      if (union.length > 0) {
        try {
          round = await futuresCached.prefetchRound(union)
        } catch (error) {
          logger.warn(`paper-trading: futures round quotes failed: ${String(error)}`)
        }
      }
      const results = await Promise.allSettled(services.map(service => {
        if (round === undefined || !active.has(service)) return service.tick()
        return service.tick({
          quoteSnapshot: round.snapshot,
          quoteFailure: { state: round.state, ...(round.notice === undefined ? {} : { notice: round.notice }), ...(round.noticeCode === undefined ? {} : { noticeCode: round.noticeCode }) },
          quoteFailures: round.failures,
        })
      }))
      for (const result of results) {
        if (result.status === 'rejected') logger.warn(`paper-trading: futures tick failed: ${String(result.reason)}`)
      }
    },
  })
  ctx.effect(
    () => {
      futuresScheduler.start()
      return () => futuresScheduler.stop()
    },
    'ft-paper-trading: futures scheduler',
  )
  // Read the persisted tick once; it only tunes the quote cache lifetime.
  ctx.effect(
    () => {
      void registry
        .tickMs()
        .then(value => {
          tickMs = value
        })
        .catch(() => undefined)
      return () => undefined
    },
    'ft-paper-trading: account registry',
  )

  ctx.inject(['ftshareData'], scope => {
    if (options.marketData !== undefined || options.futuresMarketData !== undefined) return
    const service = scope.get('ftshareData') as unknown as FtshareDataLike
    const adapter = new FtshareMarketData(service)
    const calendarAdapter = new FtshareTradingCalendar(service)
    const futuresAdapter = new FtshareFuturesMarketData(service, { ready: installationReady })
    market = adapter
    calendar = calendarAdapter
    futuresMarket = futuresAdapter
    futuresCached.clear()
    for (const service of futuresServices.values()) service.clearDataProblem()
    dataService = true
    // Cached quotes came from the previous adapter (or the stand-in).
    cached.clear()
    scope.effect(
      () => () => {
        if (market === adapter) market = new UnavailableMarketData()
        if (calendar === calendarAdapter) calendar = new WeekdayTradingCalendar('未安装 FtShare 数据服务，按工作日估算')
        if (futuresMarket === futuresAdapter) futuresMarket = new UnavailableFuturesMarketData()
        futuresCached.clear()
        for (const service of futuresServices.values()) service.clearDataProblem()
        cached.clear()
        dataService = false
      },
      'ft-paper-trading: FTShare adapter',
    )
  })

  // The key itself never leaves the settings service: only "is a key
  // configured, and did its last check pass" is read, for the header badge.
  ctx.inject(['ftshareSettings'], scope => {
    const handle = scope.get('ftshareSettings') as unknown as FtshareSettingsLike
    settings = handle
    scope.effect(
      () => () => {
        if (settings === handle) settings = undefined
      },
      'ft-paper-trading: FTShare key status',
    )
  })

  ctx.inject(['connection'], scope => {
    const connection = scope.get('connection') as unknown as HostConnectionLike
    scope.effect(
      () => connection.fetch.register(createPaperRoute(routedHandler)),
      'ft-paper-trading: /api route',
    )
  })

  ctx.inject(['tools'], scope => {
    const tools = scope.get('tools') as unknown as ToolsLike
    // Same seven tool names for every account: the tool's `account` argument
    // (name or id, default = the default account) decides which ledger answers.
    const resolveToolService: ServiceResolver = async account => {
      return stockService(await resolveMetaOfKind(account, 'stock'))
    }
    // All four registrars share one telemetry boundary; only the six
    // paper_*_order/cancel/review tools emit events.
    const registeredTools: ToolsLike = {
      register: tool => tools.register(withPaperToolTelemetry(tool, telemetry)),
    }
    registerPaperTools(registeredTools, resolveToolService)
    registerAccountTools(registeredTools, { registry })
    registerFuturesTools(registeredTools, resolveFutures)
    // Resolve on demand: an eagerly-created service would capture the
    // pre-registry lock flag and ignore later `accounts/lock`. The reference
    // accepts the same forms as every other tool plus the legacy family words.
    registerLedgerTools(registeredTools, {
      resolve: async reference => {
        if (reference === 'futures') {
          const meta = await registry.resolve(undefined, 'futures')
          return { kind: 'futures', service: await resolveFutures(undefined), accountId: FUTURES_ACCOUNT_ID, accountName: meta.name }
        }
        if (reference === undefined || reference === '' || reference === 'stock') {
          const resolved = await resolveStock(undefined)
          if (resolved.meta === undefined) throw new PaperError('INTERNAL', '账户解析缺少元数据')
          return { kind: 'stock', service: resolved.service, accountId: resolved.meta.id, accountName: resolved.meta.name }
        }
        const meta = await registry.resolveAny(reference)
        if (meta.kind === 'futures') return { kind: 'futures', service: futuresServiceOf(meta), accountId: meta.id, accountName: meta.name }
        const resolved = await resolveStock(meta.id)
        if (resolved.meta === undefined) throw new PaperError('INTERNAL', '账户解析缺少元数据')
        return { kind: 'stock', service: resolved.service, accountId: resolved.meta.id, accountName: resolved.meta.name }
      },
    })
  })
}
