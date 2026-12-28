import type { AccountMeta, BasketOrderInput, DataSourceStatus, NoteView, OrderDraft, PaperSettingsDefaults, PaperSettingsPatch, RpcResult, Side } from '../contract.js'
import type { PaperService } from './paper-service.js'
import { PaperError } from './errors.js'
import { argumentGuards, fail, failure, ok } from './rpc-support.js'

export type PaperRpcHandler = (
  endpoint: string,
  payload: unknown,
  signal: AbortSignal,
  /** Target account id or name; omitted means the kind's default account. */
  account?: string,
) => Promise<RpcResult<unknown>>

/** One resolved account: the service plus the registry entry that guards it. */
export interface PaperRpcTarget {
  service: PaperService
  meta?: AccountMeta
}

/** Resolve an account reference to its service. Omitted reference = default. */
export type PaperRpcResolver = (account?: string) => Promise<PaperRpcTarget>

/**
 * Endpoints that change account state. A locked account may still be read,
 * cancelled out of, and exported — that is how a frozen account stays
 * inspectable while it cannot trade.
 */
const MUTATING_ENDPOINTS: ReadonlySet<string> = new Set([
  'account/reset',
  'account/deposit',
  'account/withdraw',
  'ledger/restore',
  'order/place',
  'basket/place',
  'settings/update',
])

/** Refuse a state change on a locked account before the service sees it. */
function guardAccount(meta: AccountMeta | undefined, endpoint: string): void {
  if (meta === undefined || !MUTATING_ENDPOINTS.has(endpoint)) return
  if (meta.locked === true) throw new PaperError('ACCOUNT_LOCKED', `账户「${meta.name}」已锁定，不能交易`)
}

const guard = argumentGuards(message => new PaperError('INVALID_ARGUMENT', message))
const record = guard.record
const text = guard.text
const num = guard.num

function draft(value: unknown): OrderDraft {
  const input = record(value)
  const side = text(input.side, 'side')
  const type = text(input.type, 'type')
  if (side !== 'buy' && side !== 'sell') throw new PaperError('INVALID_ARGUMENT', 'side 必须是 buy 或 sell')
  if (type !== 'market' && type !== 'limit') throw new PaperError('INVALID_ARGUMENT', 'type 必须是 market 或 limit')
  return {
    symbol: text(input.symbol, 'symbol'),
    side: side as Side,
    type,
    qty: num(input.qty, 'qty'),
    limitPrice: typeof input.limitPrice === 'number' ? input.limitPrice : undefined,
    price: typeof input.price === 'number' ? input.price : undefined,
  }
}

/** 32 KiB: a 20-row CSV stays tiny, but a pasted file must not slip the body cap. */
const BASKET_CSV_MAX_BYTES = 32 * 1024
const BASKET_MAX_ROWS = 20
const BASKET_BATCH_ID_MAX = 100

function basketCsv(value: unknown): string {
  const csv = text(value, 'csv')
  if (new TextEncoder().encode(csv).length > BASKET_CSV_MAX_BYTES) {
    throw new PaperError('INVALID_ARGUMENT', 'csv 不能超过 32 KiB')
  }
  return csv
}

function basketBudget(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new PaperError('INVALID_ARGUMENT', 'budgetCents 必须是正整数（分）')
  }
  return value
}

/** Optional reset starting cash, entered in yuan like every other panel amount. */
function initialCashCents(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined
  const yuan = num(value, 'initialCash')
  const cents = Math.round(yuan * 100)
  if (!Number.isSafeInteger(cents) || cents <= 0) {
    throw new PaperError('INVALID_ARGUMENT', 'initialCash 必须是正数（元）')
  }
  return cents
}

function basketRows(value: unknown): BasketOrderInput[] {
  if (!Array.isArray(value)) throw new PaperError('INVALID_ARGUMENT', 'rows 必须是数组')
  if (value.length < 1 || value.length > BASKET_MAX_ROWS) {
    throw new PaperError('INVALID_ARGUMENT', `rows 需要 1 到 ${BASKET_MAX_ROWS} 行`)
  }
  return value.map(item => {
    const input = record(item)
    return { symbol: text(input.symbol, 'symbol'), qty: num(input.qty, 'qty') }
  })
}

function basketBatchId(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') throw new PaperError('INVALID_ARGUMENT', 'batchId 必须是字符串')
  const id = value.trim()
  if (id === '') return undefined
  if (id.length > BASKET_BATCH_ID_MAX) throw new PaperError('INVALID_ARGUMENT', `batchId 不能超过 ${BASKET_BATCH_ID_MAX} 字符`)
  return id
}

function period(value: unknown): '7d' | '30d' | 'all' {
  if (value === '7d' || value === '30d' || value === 'all') return value
  return '30d'
}

/** Every rate on the settings card is a decimal; 1% is the widest accepted. */
const SETTINGS_RATE_MAX = 0.01
/** 100 元: above this a "minimum commission" is a typo, not a broker plan. */
const SETTINGS_MIN_COMMISSION_MAX_CENTS = 10_000

function settingsRate(value: unknown, field: string, max: number): number {
  const parsed = num(value, field)
  if (!(parsed >= 0 && parsed <= max)) {
    throw new PaperError('INVALID_ARGUMENT', `${field} 必须在 0 到 ${max} 之间`)
  }
  return parsed
}

function settingsInteger(value: unknown, field: string, max: number): number {
  const parsed = num(value, field)
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > max) {
    throw new PaperError('INVALID_ARGUMENT', `${field} 必须是 0 到 ${max} 的整数`)
  }
  return parsed
}

function settingsNonNegativeInteger(value: unknown, field: string): number {
  const parsed = num(value, field)
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new PaperError('INVALID_ARGUMENT', `${field} 必须是非负整数`)
  }
  return parsed
}

/**
 * Validate an editable settings patch.
 *
 * The starting cash is deliberately absent: it is fixed by the genesis/reset
 * event, and letting it change here would rewrite what "initial" means.
 */
const SETTINGS_KEYS: ReadonlySet<string> = new Set([
  'commissionRate',
  'minCommissionCents',
  'stampDutyRate',
  'transferFeeRate',
  'enableT1',
  'maxOrderNotionalCents',
  'cashAnnualRate',
])

function settingsPatch(value: unknown): PaperSettingsPatch {
  const input = record(value)
  for (const key of Object.keys(input)) {
    // `initialCashCents` is deliberately not patchable; a typo must fail loudly
    // instead of silently updating nothing.
    if (!SETTINGS_KEYS.has(key)) throw new PaperError('INVALID_ARGUMENT', `未知设置项 ${key}`)
  }
  const patch: PaperSettingsPatch = {}
  if (input.commissionRate !== undefined) patch.commissionRate = settingsRate(input.commissionRate, 'commissionRate', SETTINGS_RATE_MAX)
  if (input.minCommissionCents !== undefined) patch.minCommissionCents = settingsInteger(input.minCommissionCents, 'minCommissionCents', SETTINGS_MIN_COMMISSION_MAX_CENTS)
  if (input.stampDutyRate !== undefined) patch.stampDutyRate = settingsRate(input.stampDutyRate, 'stampDutyRate', SETTINGS_RATE_MAX)
  if (input.transferFeeRate !== undefined) patch.transferFeeRate = settingsRate(input.transferFeeRate, 'transferFeeRate', SETTINGS_RATE_MAX)
  if (input.maxOrderNotionalCents !== undefined) patch.maxOrderNotionalCents = settingsNonNegativeInteger(input.maxOrderNotionalCents, 'maxOrderNotionalCents')
  if (input.cashAnnualRate !== undefined) patch.cashAnnualRate = settingsRate(input.cashAnnualRate, 'cashAnnualRate', 1)
  if (input.enableT1 !== undefined) {
    if (typeof input.enableT1 !== 'boolean') throw new PaperError('INVALID_ARGUMENT', 'enableT1 必须是布尔值')
    patch.enableT1 = input.enableT1
  }
  return patch
}

export interface PaperRpcOptions {
  /** Read-only data-source state for the panel header; absent means no service. */
  dataSource?: () => Promise<DataSourceStatus>
  /**
   * Per-account free-form notes. The handler only proxies them: no tool reaches
   * this, it is the human's own space.
   */
  notes?: {
    read: (accountId: string) => Promise<NoteView>
    write: (accountId: string, text: unknown) => Promise<NoteView>
  }
  /**
   * Profile-level defaults for new accounts. Optional so a bare service (tests,
   * tools) keeps working without a filesystem.
   */
  defaults?: {
    read: () => Promise<PaperSettingsDefaults>
    write: (patch: PaperSettingsPatch) => Promise<PaperSettingsDefaults>
    reset: () => Promise<PaperSettingsDefaults>
  }
}

export function createPaperRpcHandler(source: PaperService | PaperRpcResolver, options: PaperRpcOptions = {}): PaperRpcHandler {
  // A bare service keeps every pre-multi-account caller (and test) working.
  const resolve: PaperRpcResolver = typeof source === 'function' ? source : async () => ({ service: source })
  return async (endpoint, payload, signal, account) => {
    try {
      if (signal.aborted) throw new PaperError('INVALID_ARGUMENT', '请求已取消')
      const { service, meta } = await resolve(account)
      guardAccount(meta, endpoint)
      switch (endpoint) {
        case 'health':
          return ok({ ok: true, version: 1 })
        case 'market/data-source':
          return ok(await (options.dataSource?.() ?? { state: 'none' }))
        case 'account/get':
        case 'account/init':
          return ok(await service.account())
        case 'account/reset': {
          const input = record(payload ?? {})
          return ok(await service.reset(input.confirm === true, initialCashCents(input.initialCash)))
        }
        case 'account/deposit':
          return ok(await service.deposit(num(record(payload).amount, 'amount')))
        case 'account/withdraw':
          return ok(await service.withdraw(num(record(payload).amount, 'amount')))
        case 'account/export':
          return ok(await service.exportLedger())
        case 'ledger/list':
          return ok(await service.ledgerSnapshots())
        case 'ledger/restore': {
          const input = record(payload)
          return ok(await service.restoreLedger(text(input.name, 'name'), input.confirm === true))
        }
        case 'ledger/backup':
          return ok({ backedUp: await service.backupLedger() })
        case 'note/get': {
          if (options.notes === undefined || meta === undefined) throw new PaperError('INTERNAL', '笔记存储不可用')
          return ok(await options.notes.read(meta.id))
        }
        case 'note/set': {
          if (options.notes === undefined || meta === undefined) throw new PaperError('INTERNAL', '笔记存储不可用')
          const input = record(payload ?? {})
          return ok(await options.notes.write(meta.id, input.text))
        }
        case 'settings/get':
          return ok(await service.settingsView())
        case 'settings/defaults/get': {
          if (options.defaults === undefined) throw new PaperError('INTERNAL', '默认设置存储不可用')
          return ok(await options.defaults.read())
        }
        case 'settings/defaults/update': {
          if (options.defaults === undefined) throw new PaperError('INTERNAL', '默认设置存储不可用')
          const input = record(payload ?? {})
          if (input.reset === true) return ok(await options.defaults.reset())
          const patch = settingsPatch(input.settings)
          if (Object.keys(patch).length === 0) throw new PaperError('INVALID_ARGUMENT', '没有可更新的设置')
          return ok(await options.defaults.write(patch))
        }
        case 'settings/update': {
          const input = record(payload ?? {})
          if (input.reset === true) return ok(await service.resetSettings())
          const patch = settingsPatch(input.settings)
          if (Object.keys(patch).length === 0) throw new PaperError('INVALID_ARGUMENT', '没有可更新的设置')
          return ok(await service.updateSettings(patch))
        }
        case 'market/quote': {
          const input = record(payload)
          const symbols = Array.isArray(input.symbols) ? input.symbols.filter((item): item is string => typeof item === 'string') : []
          if (symbols.length === 0) throw new PaperError('INVALID_ARGUMENT', 'symbols 不能为空')
          return ok(await service.quote(symbols))
        }
        case 'market/bars': {
          const input = record(payload)
          const symbol = text(input.symbol, 'symbol')
          const limit = typeof input.limit === 'number' ? input.limit : 60
          if (input.interval === 'minute') {
            return ok(await service.minuteBars(symbol, typeof input.date === 'string' ? input.date : undefined))
          }
          return ok(await service.dailyBars(symbol, limit))
        }
        case 'market/status':
          return ok(await service.marketStatus())
        case 'market/names/fill': {
          const input = record(payload ?? {})
          return ok(await service.fillInstrumentNames(typeof input.limit === 'number' ? input.limit : undefined))
        }
        case 'market/search': {
          const input = record(payload)
          return ok(await service.search(text(input.query, 'query'), typeof input.limit === 'number' ? input.limit : 10))
        }
        case 'market/list': {
          const input = record(payload ?? {})
          return ok(await service.marketList({
            board: typeof input.board === 'string' ? input.board : undefined,
            page: typeof input.page === 'number' ? input.page : undefined,
            pageSize: typeof input.pageSize === 'number' ? input.pageSize : undefined,
          }))
        }
        case 'review/daily': {
          const input = record(payload ?? {})
          return ok(await service.dailyReport(typeof input.date === 'string' ? input.date : undefined))
        }
        case 'review/roundtrips':
          return ok(await service.roundtrips())
        case 'cash/flow':
          return ok(await service.cashFlow())
        case 'shortlist/get':
          return ok({ symbols: await service.shortlist() })
        case 'shortlist/set': {
          const input = record(payload ?? {})
          const symbols = Array.isArray(input.symbols)
            ? input.symbols.filter((item): item is string => typeof item === 'string')
            : []
          return ok({ symbols: await service.setShortlist(symbols) })
        }
        case 'basket/preview': {
          const input = record(payload)
          return ok(await service.basketPreview(basketCsv(input.csv), basketBudget(input.budgetCents)))
        }
        case 'basket/place': {
          const input = record(payload)
          return ok(await service.basketPlace(basketRows(input.rows), basketBatchId(input.batchId)))
        }
        case 'order/preview':
          return ok(await service.preview(draft(payload)))
        case 'order/place': {
          const input = record(payload)
          const orderDraft = draft(input.draft ?? input)
          const requestId = typeof input.requestId === 'string' && input.requestId !== '' ? input.requestId : undefined
          return ok(await service.place(orderDraft, requestId))
        }
        case 'order/cancel': {
          const input = record(payload)
          return ok(await service.cancel(text(input.orderId, 'orderId')))
        }
        case 'tick':
          return ok(await service.tick())
        case 'list/orders':
          return ok(await service.orders())
        case 'list/trades':
          return ok(await service.trades())
        case 'review/get': {
          const input = record(payload ?? {})
          return ok(await service.review(period(input.period)))
        }
        case 'analytics/get':
          return ok(await service.analysis())
        case 'board/get':
          return ok(await service.board())
        default:
          throw new PaperError('INVALID_ARGUMENT', `未知 endpoint: ${endpoint}`)
      }
    } catch (error) {
      return failure(error, item => item instanceof PaperError)
    }
  }
}
