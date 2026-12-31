/**
 * `futures/*` RPC endpoints, mounted on the same `/api/ft-paper-trading` route
 * as the stock endpoints. The endpoint list and payloads follow
 * `docs/specs/futures-mvp.md` §2 exactly.
 *
 * @module @dsh-ft/dsh-fft-paper-trading/service/futures-rpc
 */

import type { RpcResult } from '../contract.js'
import type { FuturesDraft, FuturesExchange, FuturesSettingsPatch } from '../futures-contract.js'
import type { FuturesService } from './futures-service.js'
import { FuturesError } from './futures-service.js'
import { argumentGuards, failure, ok } from './rpc-support.js'

export type FuturesRpcHandler = (
  endpoint: string,
  payload: unknown,
  signal: AbortSignal,
  /** Target futures account id or name; omitted means the default futures account. */
  account?: string,
) => Promise<RpcResult<unknown>>

/** Resolve an account reference to its futures service. */
export type FuturesServiceResolver = (account?: string) => Promise<FuturesService>

const EXCHANGES: readonly FuturesExchange[] = ['SHFE', 'INE', 'DCE', 'CZCE', 'GFEX']

const guard = argumentGuards(message => new FuturesError('INVALID_ARGUMENT', message))
const record = (value: unknown) => guard.record(value, { allowEmpty: true })
const text = guard.text
const num = guard.num

function draftOf(value: unknown): FuturesDraft {
  const input = record(value)
  const side = text(input.side, 'side')
  const offset = text(input.offset, 'offset')
  const type = text(input.type, 'type')
  if (side !== 'long' && side !== 'short') throw new FuturesError('INVALID_ARGUMENT', 'side 必须是 long 或 short')
  if (offset !== 'open' && offset !== 'close') throw new FuturesError('INVALID_ARGUMENT', 'offset 必须是 open 或 close')
  if (type !== 'market' && type !== 'limit') throw new FuturesError('INVALID_ARGUMENT', 'type 必须是 market 或 limit')
  return {
    symbol: text(input.symbol, 'symbol'),
    side,
    offset,
    type,
    qty: num(input.qty, 'qty'),
    limitPrice: typeof input.limitPrice === 'number' ? input.limitPrice : undefined,
    price: typeof input.price === 'number' ? input.price : undefined,
    note: typeof input.note === 'string' && input.note.trim() !== '' ? input.note.trim().slice(0, 120) : undefined,
  }
}

function integerField(value: unknown, field: string, min: number, max: number): number {
  const parsed = num(value, field)
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new FuturesError('INVALID_ARGUMENT', `${field} 必须是 ${min} 到 ${max} 的整数`)
  }
  return parsed
}

function nonNegativeIntegerField(value: unknown, field: string): number {
  const parsed = num(value, field)
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new FuturesError('INVALID_ARGUMENT', `${field} 必须是非负整数`)
  }
  return parsed
}

function rangeField(value: unknown, field: string, min: number, max: number): number {
  const parsed = num(value, field)
  if (!(parsed >= min && parsed <= max)) {
    throw new FuturesError('INVALID_ARGUMENT', `${field} 必须在 ${min} 到 ${max} 之间`)
  }
  return parsed
}

/** Validate the editable futures settings; the ordering check runs after merge. */
const FUTURES_SETTINGS_KEYS: ReadonlySet<string> = new Set([
  'marginUplift',
  'feeMultiplier',
  'warnRiskRatio',
  'liquidateRiskRatio',
  'closeBeforeDeListDays',
  'defaultFeePerLotCents',
])

function futuresSettingsPatch(value: unknown): FuturesSettingsPatch {
  const input = record(value)
  for (const key of Object.keys(input)) {
    if (!FUTURES_SETTINGS_KEYS.has(key)) throw new FuturesError('INVALID_ARGUMENT', `未知设置项 ${key}`)
  }
  const patch: FuturesSettingsPatch = {}
  if (input.marginUplift !== undefined) patch.marginUplift = rangeField(input.marginUplift, 'marginUplift', 0, 1)
  if (input.feeMultiplier !== undefined) patch.feeMultiplier = rangeField(input.feeMultiplier, 'feeMultiplier', 0, 10)
  if (input.warnRiskRatio !== undefined) patch.warnRiskRatio = rangeField(input.warnRiskRatio, 'warnRiskRatio', 0, 2)
  if (input.liquidateRiskRatio !== undefined) patch.liquidateRiskRatio = rangeField(input.liquidateRiskRatio, 'liquidateRiskRatio', 0, 2)
  if (input.closeBeforeDeListDays !== undefined) patch.closeBeforeDeListDays = integerField(input.closeBeforeDeListDays, 'closeBeforeDeListDays', 0, 30)
  if (input.defaultFeePerLotCents !== undefined) patch.defaultFeePerLotCents = nonNegativeIntegerField(input.defaultFeePerLotCents, 'defaultFeePerLotCents')
  return patch
}

function periodOf(value: unknown): '7d' | '30d' | 'all' {
  return value === '7d' || value === 'all' ? value : '30d'
}

function symbolsOf(value: unknown): string[] {
  if (!Array.isArray(value)) throw new FuturesError('INVALID_ARGUMENT', '缺少 symbols')
  const symbols = value.filter((item): item is string => typeof item === 'string' && item.trim() !== '').map(item => item.trim())
  if (symbols.length === 0) throw new FuturesError('INVALID_ARGUMENT', 'symbols 不能为空')
  return symbols
}

export function createFuturesRpcHandler(target: FuturesService | FuturesServiceResolver): FuturesRpcHandler {
  const resolve: FuturesServiceResolver = typeof target === 'function' ? target : async () => target
  return async (endpoint, payload, signal, account) => {
    try {
      if (signal.aborted) throw new FuturesError('INVALID_ARGUMENT', '请求已取消')
      const service = await resolve(account)
      switch (endpoint) {
        case 'futures/account/get':
          return ok(await service.account())
        case 'futures/settings/update': {
          const input = record(payload ?? {})
          if (input.reset === true) return ok(await service.resetSettings())
          const patch = futuresSettingsPatch(input.settings)
          if (Object.keys(patch).length === 0) throw new FuturesError('INVALID_ARGUMENT', '没有可更新的设置')
          return ok(await service.updateSettings(patch))
        }
        case 'futures/account/reset': {
          const input = record(payload)
          return ok(await service.reset(input.confirm === true))
        }
        case 'futures/account/export':
          return ok(await service.exportLedger())
        case 'futures/ledger/list':
          return ok(await service.ledgerSnapshots())
        case 'futures/ledger/restore': {
          const input = record(payload)
          return ok(await service.restoreLedger(text(input.name, 'name'), input.confirm === true))
        }
        case 'futures/ledger/backup':
          return ok({ backedUp: await service.backupLedger() })
        case 'futures/account/deposit':
          return ok(await service.deposit(num(record(payload).amount, 'amount')))
        case 'futures/account/withdraw':
          return ok(await service.withdraw(num(record(payload).amount, 'amount')))
        case 'futures/cash/flow':
          return ok(await service.cashFlow())
        case 'futures/contracts': {
          const input = record(payload)
          const exchange = typeof input.exchange === 'string' ? input.exchange : undefined
          if (exchange !== undefined && !EXCHANGES.includes(exchange as FuturesExchange)) {
            throw new FuturesError('INVALID_ARGUMENT', 'exchange 必须是 SHFE/INE/DCE/CZCE/GFEX')
          }
          return ok(await service.contracts({
            query: typeof input.query === 'string' ? input.query : undefined,
            exchange: exchange as FuturesExchange | undefined,
            limit: typeof input.limit === 'number' ? input.limit : undefined,
            refresh: input.refresh === true,
          }))
        }
        case 'futures/quote':
          return ok(await service.quote(symbolsOf(record(payload).symbols)))
        case 'futures/status':
          return ok(await service.status())
        case 'futures/preview':
          return ok(await service.preview(draftOf(payload)))
        case 'futures/order': {
          const input = record(payload)
          const requestId = typeof input.requestId === 'string' && input.requestId !== '' ? input.requestId : undefined
          return ok(await service.place(draftOf(input.draft ?? input), requestId))
        }
        case 'futures/cancel':
          return ok(await service.cancel(text(record(payload).orderId, 'orderId')))
        case 'futures/positions':
          return ok(await service.positions())
        case 'futures/orders':
          return ok(await service.orders())
        case 'futures/trades':
          return ok(await service.trades())
        case 'futures/review':
          return ok(await service.review(periodOf(record(payload).period)))
        case 'futures/analytics/get':
          return ok(await service.analysis())
        case 'futures/board/get':
          return ok(await service.board())
        case 'futures/tick':
          return ok(await service.tick())
        default:
          throw new FuturesError('INVALID_ARGUMENT', `未知 endpoint: ${endpoint}`)
      }
    } catch (error) {
      return failure(error, item => item instanceof FuturesError)
    }
  }
}
