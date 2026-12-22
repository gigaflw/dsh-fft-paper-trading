/**
 * The seven `paper_futures_*` tools (D10).
 *
 * Same shape as `paper_stock_*` — a one-paragraph Chinese summary plus the
 * structured view — but the vocabulary is futures (手, 开/平, 多/空) so the
 * model never confuses lots with shares. Naming follows the same
 * `paper_<asset>_<action>` rule, and each tool declares only the parameters it
 * reads. All of them go through {@link FuturesService}.
 *
 * @module @dsh-ft/dsh-fft-paper-trading/agent/futures-tools
 */

import type { ParameterSchemaSpec } from '@deepseek-ai/dsh-tools'
import { defineJsonTool as defineTool } from './json-tools.js'
import { accountOf, commonParam, required, toolBase, type ToolsLike } from './tool-shared.js'
import type {
  FuturesAccountView,
  FuturesContractView,
  FuturesDraft,
  FuturesExchange,
  FuturesOrderView,
  FuturesPreviewView,
  FuturesQuoteView,
  FuturesReviewView,
} from '../futures-contract.js'
import type { FuturesService } from '../service/futures-service.js'
import { FuturesError } from '../service/futures-service.js'
import type { FuturesServiceResolver } from '../service/futures-rpc.js'
import { toolFailure as fail } from './tool-result.js'

/** One definition per property; each tool composes only what it reads. */
const param = {
  account: commonParam.account,
  symbol: { type: 'string', description: '合约代码（行情口径），例如 RB2611.SHFE' },
  symbols: { type: 'array', items: { type: 'string' }, description: '合约代码列表' },
  side: { type: 'string', description: '方向：long（多）或 short（空）' },
  offset: { type: 'string', description: '开平：open 或 close' },
  type: { type: 'string', description: 'market 或 limit' },
  qty: { type: 'number', description: '手数（正整数）' },
  limitPrice: { type: 'number', description: '限价单价格' },
  price: { type: 'number', description: '无行情时的参考价（仅市价平仓）' },
  orderId: commonParam.orderId,
  requestId: commonParam.requestId,
  note: commonParam.note,
  period: commonParam.period,
  query: { type: 'string', description: '合约搜索关键词（代码/品种/中文名）' },
  exchange: { type: 'string', description: '交易所：SHFE / INE / DCE / CZCE / GFEX' },
  limit: { type: 'number', description: '返回合约数量上限' },
  refresh: { type: 'boolean', description: '强制刷新合约索引' },
  reset: { type: 'boolean', description: '是否重置期货账户' },
  confirm: { type: 'boolean', description: '重置时必须为 true' },
} as const satisfies ParameterSchemaSpec

const accountParameters = { account: param.account, reset: param.reset, confirm: param.confirm } satisfies ParameterSchemaSpec
const contractsParameters = {
  account: param.account,
  query: param.query,
  exchange: param.exchange,
  limit: param.limit,
  refresh: param.refresh,
} satisfies ParameterSchemaSpec
const quoteParameters = { account: param.account, symbol: param.symbol, symbols: param.symbols } satisfies ParameterSchemaSpec
const previewParameters = {
  account: param.account,
  symbol: required(param.symbol),
  side: required(param.side),
  offset: required(param.offset),
  type: required(param.type),
  qty: required(param.qty),
  limitPrice: param.limitPrice,
  price: param.price,
} satisfies ParameterSchemaSpec
const orderParameters = {
  ...previewParameters,
  requestId: param.requestId,
  note: param.note,
} satisfies ParameterSchemaSpec
const cancelParameters = { account: param.account, orderId: required(param.orderId) } satisfies ParameterSchemaSpec
const reviewParameters = { account: param.account, period: param.period } satisfies ParameterSchemaSpec

type ToolResult = { summary: string; data: any }

function money(cents: number | undefined): string {
  return cents === undefined ? '—' : (cents / 100).toFixed(2)
}

function pct(ratio: number | undefined): string {
  return ratio === undefined ? '—' : `${(ratio * 100).toFixed(2)}%`
}

function sideText(side: 'long' | 'short'): string {
  return side === 'long' ? '多' : '空'
}

function offsetText(offset: 'open' | 'close'): string {
  return offset === 'open' ? '开' : '平'
}

function orderStatusText(status: FuturesOrderView['status']): string {
  const map: Record<FuturesOrderView['status'], string> = {
    pending: '挂单中',
    filled: '已成交',
    canceled: '已撤单',
    rejected: '已拒绝',
    expired: '已过期',
  }
  return map[status]
}

function renderAccount(account: FuturesAccountView): string {
  const lines = [
    `期货账户 · 交易日 ${account.tradeDate}${account.blocked ? ' · 已锁定' : ''}`,
    `总权益 ${account.equity.toFixed(2)} · 可用资金 ${account.cash.toFixed(2)} · 保证金 ${account.margin.toFixed(2)} · 风险度 ${pct(account.riskRatio)}`,
    `累计盈亏 ${account.pnl >= 0 ? '+' : ''}${account.pnl.toFixed(2)} (${(account.pnlPct * 100).toFixed(2)}%) · 当日盈亏 ${account.todayPnl >= 0 ? '+' : ''}${account.todayPnl.toFixed(2)}`,
  ]
  if (account.blocked) {
    lines.push(`锁定原因：${account.blockedReason ?? '未记录'}`)
    if (account.ledgerPath !== undefined) lines.push(`账本：${account.ledgerPath}`)
    lines.push('可用 paper_ledger 从备份恢复；也可 paper_futures_account reset=true, confirm=true（会先备份）')
  }
  if (account.positions.length === 0) lines.push('无持仓')
  else {
    lines.push(`持仓 ${account.positions.length} 笔：`)
    for (const position of account.positions) {
      lines.push(`- ${position.symbol} ${sideText(position.side)} ${position.qty} 手（今仓 ${position.todayQty}）均价 ${position.avgPrice} 最新 ${position.lastPrice ?? '—'} 浮盈亏 ${money(position.unrealizedPnlCents)} 保证金 ${money(position.marginCents)}`)
    }
  }
  return lines.join('\n')
}

function renderOrder(order: FuturesOrderView): string {
  const parts = [`${orderStatusText(order.status)}：${sideText(order.side)}${offsetText(order.offset)} ${order.symbol} ${order.qty} 手`]
  if (order.type === 'limit' && order.limitPrice !== undefined) parts.push(`限价 ${order.limitPrice}`)
  if (order.fillPrice !== undefined) parts.push(`成交价 ${order.fillPrice}`)
  if (order.feesCents !== undefined) parts.push(`手续费 ${money(order.feesCents)}`)
  if (order.reason !== undefined) parts.push(`原因 ${order.reason}`)
  if (order.note !== undefined) parts.push(`备注 ${order.note}`)
  return parts.join(' · ')
}

function renderPreview(preview: FuturesPreviewView): string {
  const lines = [
    `预览：${sideText(preview.side)}${offsetText(preview.offset)} ${preview.symbol} ${preview.qty} 手 @ ${preview.price}`,
    `名义金额 ${money(preview.amountCents)} · 保证金 ${money(preview.marginCents)} · 手续费 ${money(preview.feesCents)} · 占用后可用 ${money(preview.cashAfterCents)}`,
    `最大可开 ${preview.maxOpenQty} 手 · 可平 ${preview.availableCloseQty} 手 · 风险度 ${pct(preview.riskRatioAfter)}`,
  ]
  if (preview.limit !== undefined) lines.push(`涨跌停 ${preview.limit.lower}–${preview.limit.upper}`)
  if (preview.session !== undefined) lines.push(`时段 ${preview.session.phase}${preview.session.canMatch ? ' · 可成交' : ' · 不可成交'}`)
  if (preview.warnings.length > 0) lines.push(`提示：${preview.warnings.join('；')}`)
  return lines.join('\n')
}

function renderContracts(contracts: FuturesContractView[]): string {
  if (contracts.length === 0) return '没有匹配的合约'
  return contracts.map(contract =>
    `${contract.symbol} ${contract.name ?? ''} 乘数 ${contract.multiplier} tick ${contract.tickSize}${contract.marginRate === undefined ? '' : ` 保证金率 ${pct(contract.marginRate)}`}${contract.deListDate === undefined ? '' : ` 到期 ${contract.deListDate}`}`,
  ).join('\n')
}

function renderQuotes(quotes: FuturesQuoteView[]): string {
  if (quotes.length === 0) return '行情不可用'
  return quotes.map(quote =>
    `${quote.symbol} ${quote.name ?? ''} 最新 ${quote.last}${quote.preSettlement === undefined ? '' : ` 昨结 ${quote.preSettlement}`}${quote.volume === undefined ? '' : ` 成交量 ${quote.volume}`}${quote.openInterest === undefined ? '' : ` 持仓量 ${quote.openInterest}`}`,
  ).join('\n')
}

function renderReview(review: FuturesReviewView): string {
  return [
    `期货复盘 · 成交 ${review.tradeCount} 笔（开 ${review.openCount} / 平 ${review.closeCount}，盈 ${review.winCount} / 亏 ${review.lossCount}）`,
    `已实现盈亏 ${review.realizedPnl.toFixed(2)} · 手续费合计 ${review.totalFees.toFixed(2)} · 最大回撤 ${(review.maxDrawdownPct * 100).toFixed(2)}%`,
    review.byProduct.length === 0 ? '' : `分品种：${review.byProduct.map(item => `${item.product} ${item.tradeCount} 笔 ${item.realizedPnl.toFixed(2)}`).join('；')}`,
  ].filter(Boolean).join('\n')
}

function draftOf(args: Record<string, unknown>): FuturesDraft {
  // Coercing a bad side to long would open the opposite position; reject it.
  if (args.side !== 'long' && args.side !== 'short') {
    throw new FuturesError('INVALID_ARGUMENT', 'side 必须是 long 或 short')
  }
  if (args.offset !== 'open' && args.offset !== 'close') {
    throw new FuturesError('INVALID_ARGUMENT', 'offset 必须是 open 或 close')
  }
  if (args.type !== 'market' && args.type !== 'limit') {
    throw new FuturesError('INVALID_ARGUMENT', 'type 必须是 market 或 limit')
  }
  return {
    symbol: String(args.symbol ?? ''),
    side: args.side,
    offset: args.offset,
    type: args.type,
    qty: Number(args.qty ?? 0),
    limitPrice: typeof args.limitPrice === 'number' ? args.limitPrice : undefined,
    price: typeof args.price === 'number' ? args.price : undefined,
    note: typeof args.note === 'string' && args.note.trim() !== '' ? args.note.trim().slice(0, 120) : undefined,
  }
}


function accountHeading(service: FuturesService): string {
  return `期货账户：${service.name}（${service.id}）`
}

function identified(service: FuturesService, summary: string): string {
  return `${accountHeading(service)}\n${summary}`
}

function failWithAccount(error: unknown, input: Record<string, unknown>): ToolResult {
  const reference = typeof input.account === 'string' && input.account.trim() !== '' ? input.account.trim() : '默认期货账户'
  const result = fail(error)
  return { summary: `账户 ${reference}：${result.summary}`, data: { ...result.data, account: reference } }
}

/** Register the seven `paper_futures_*` tools; each call names its account. */
export function registerFuturesTools(tools: ToolsLike, target: FuturesService | FuturesServiceResolver): void {
  const resolve: FuturesServiceResolver = typeof target === 'function' ? target : async () => target
  const base = toolBase

  tools.register(defineTool({
    ...base,
    name: 'paper_futures_account',
    parameters: accountParameters,
    description: '查看期货账户、持仓与挂单（权益/可用/保证金/风险度）；reset=true 且 confirm=true 时重置。',
    async execute(args: unknown): Promise<ToolResult> {
      const input = (args ?? {}) as Record<string, unknown>
      try {
        const service = await resolve(accountOf(input))
        const account = input.reset === true
          ? await service.reset(input.confirm === true)
          : await service.account()
        const orders = await service.orders()
        const pending = orders.filter(order => order.status === 'pending')
        const lines = [
          renderAccount(account),
          pending.length > 0 ? `挂单 ${pending.length} 笔：\n${pending.map(renderOrder).join('\n')}` : '无挂单',
        ]
        return {
          summary: identified(service, lines.join('\n\n')),
          data: { account, orders, positions: account.positions, accountId: service.id, accountName: service.name },
        }
      } catch (error) {
        return failWithAccount(error, input)
      }
    },
  }))

  tools.register(defineTool({
    ...base,
    name: 'paper_futures_contracts',
    parameters: contractsParameters,
    description: '搜索期货合约（代码/品种/中文名），返回乘数、tick、保证金率与到期日。',
    async execute(args: unknown): Promise<ToolResult> {
      const input = (args ?? {}) as Record<string, unknown>
      try {
        const service = await resolve(accountOf(input))
        const result = await service.contracts({
          query: typeof input.query === 'string' ? input.query : undefined,
          exchange: typeof input.exchange === 'string' ? input.exchange as FuturesExchange : undefined,
          limit: typeof input.limit === 'number' ? input.limit : undefined,
          refresh: input.refresh === true,
        })
        // A stale cache is still "available": printing 合约索引不可用 in front of
        // "…沿用 X 缓存" contradicted the notice and repeated the wording.
        const summary = result.state === 'ok' || result.contracts.length > 0
          ? renderContracts(result.contracts)
          : (result.notice ?? '合约索引不可用')
        return { summary: identified(service, summary), data: { ...result, accountId: service.id, accountName: service.name } }
      } catch (error) {
        return failWithAccount(error, input)
      }
    },
  }))

  tools.register(defineTool({
    ...base,
    name: 'paper_futures_quote',
    parameters: quoteParameters,
    description: '查询期货合约最新行情（最新价、昨结、成交量、持仓量）。',
    async execute(args: unknown): Promise<ToolResult> {
      const input = (args ?? {}) as Record<string, unknown>
      try {
        const service = await resolve(accountOf(input))
        const symbols = Array.isArray(input.symbols) ? input.symbols.map(String) : [String(input.symbol ?? '')]
        const result = await service.quote(symbols.filter(Boolean))
        // `notice` is already a whole sentence; prefixing would only repeat 行情不可用.
        const summary = result.quotes.length > 0 ? renderQuotes(result.quotes) : (result.notice ?? '行情不可用')
        return { summary: identified(service, summary), data: { ...result, accountId: service.id, accountName: service.name } }
      } catch (error) {
        return failWithAccount(error, input)
      }
    },
  }))

  tools.register(defineTool({
    ...base,
    name: 'paper_futures_preview',
    parameters: previewParameters,
    description: '开平仓前预览：保证金、手续费、占用后可用、最大可开手数、涨跌停与风险度。',
    async execute(args: unknown): Promise<ToolResult> {
      const input = (args ?? {}) as Record<string, unknown>
      try {
        const service = await resolve(accountOf(input))
        const preview = await service.preview(draftOf(input))
        return { summary: identified(service, renderPreview(preview)), data: { ...preview, accountId: service.id, accountName: service.name } }
      } catch (error) {
        return failWithAccount(error, input)
      }
    },
  }))

  tools.register(defineTool({
    ...base,
    name: 'paper_futures_order',
    parameters: orderParameters,
    description: '提交期货委托：开多/开空/平多/平空 × 市价/限价，qty 单位手，requestId 幂等。',
    async execute(args: unknown): Promise<ToolResult> {
      const input = (args ?? {}) as Record<string, unknown>
      try {
        const service = await resolve(accountOf(input))
        const requestId = typeof input.requestId === 'string' && input.requestId !== '' ? input.requestId : undefined
        const order = await service.place(draftOf(input), requestId)
        return { summary: identified(service, renderOrder(order)), data: { ...order, accountId: service.id, accountName: service.name } }
      } catch (error) {
        return failWithAccount(error, input)
      }
    },
  }))

  tools.register(defineTool({
    ...base,
    name: 'paper_futures_cancel',
    parameters: cancelParameters,
    description: '撤销一笔期货挂单。',
    async execute(args: unknown): Promise<ToolResult> {
      const input = (args ?? {}) as Record<string, unknown>
      try {
        const service = await resolve(accountOf(input))
        const order = await service.cancel(String(input.orderId ?? ''))
        return { summary: identified(service, renderOrder(order)), data: { ...order, accountId: service.id, accountName: service.name } }
      } catch (error) {
        return failWithAccount(error, input)
      }
    },
  }))

  tools.register(defineTool({
    ...base,
    name: 'paper_futures_review',
    parameters: reviewParameters,
    description: '查看期货复盘：权益曲线、最大回撤、开平仓统计、已实现盈亏与分品种统计。',
    async execute(args: unknown): Promise<ToolResult> {
      const input = (args ?? {}) as Record<string, unknown>
      try {
        const service = await resolve(accountOf(input))
        const period = input.period === '7d' || input.period === 'all' ? input.period : '30d'
        const review = await service.review(period)
        return { summary: identified(service, renderReview(review)), data: { ...review, accountId: service.id, accountName: service.name } }
      } catch (error) {
        return failWithAccount(error, input)
      }
    },
  }))
}

export { renderAccount, renderPreview, renderReview, renderOrder }
