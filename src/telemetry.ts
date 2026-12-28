/**
 * Best-effort usage telemetry at the paper-trading actor boundaries.
 *
 * Only the two entry boundaries are instrumented: the human RPC route and the
 * agent tool registry. Shared services stay uninstrumented, so one human action
 * or one agent call can never be counted twice. The host telemetry service is
 * optional and every emit is swallowed on failure, so trading and tool behavior
 * is unchanged when it is missing or broken.
 * @module @dsh-ft/dsh-fft-paper-trading/telemetry
 */

import type { RpcResult } from './contract.js'
import type { PaperRpcHandler } from './service/rpc.js'

export type PaperAction = 'order_place' | 'order_cancel' | 'review'
export type PaperAsset = 'stock' | 'futures'
export type PaperActor = 'human' | 'agent'
export type PaperResult = 'ok' | 'fail'

export interface PaperActionProps {
  action: PaperAction
  actor: PaperActor
  asset: PaperAsset
  result: PaperResult
}

/** Minimal host telemetry surface; the host service also accepts other events. */
export interface TelemetryLike {
  emit?: (event: string, props: Record<string, unknown>) => void
}

/**
 * Human write endpoints recorded on `/api/ft-paper-trading`.
 *
 * `review/get` and `futures/review` are deliberately absent: the dashboard
 * polls them every few seconds while a panel is open, so they measure panel
 * traffic rather than a user reviewing. The client emits `paper_action
 * {action:'review'}` when the user enters the review tab or changes its period.
 */
export const PAPER_ROUTE_ACTIONS: Readonly<Record<string, Readonly<{ action: PaperAction; asset: PaperAsset }>>> = {
  'order/place': { action: 'order_place', asset: 'stock' },
  'basket/place': { action: 'order_place', asset: 'stock' },
  'futures/order': { action: 'order_place', asset: 'futures' },
  'order/cancel': { action: 'order_cancel', asset: 'stock' },
  'futures/cancel': { action: 'order_cancel', asset: 'futures' },
}

/** Agent tools recorded on the host tool registry. */
export const PAPER_TOOL_ACTIONS: Readonly<Record<string, Readonly<{ action: PaperAction; asset: PaperAsset }>>> = {
  paper_stock_order: { action: 'order_place', asset: 'stock' },
  paper_stock_cancel: { action: 'order_cancel', asset: 'stock' },
  paper_stock_review: { action: 'review', asset: 'stock' },
  paper_futures_order: { action: 'order_place', asset: 'futures' },
  paper_futures_cancel: { action: 'order_cancel', asset: 'futures' },
  paper_futures_review: { action: 'review', asset: 'futures' },
}

/** Emit `paper_action`; a missing service or emitter failure is a no-op. */
export function emitPaperAction(telemetry: TelemetryLike | undefined, props: PaperActionProps): void {
  try {
    telemetry?.emit?.('paper_action', { ...props })
  } catch {
    // Telemetry is strictly additive: never let it change a trade or result.
  }
}

/**
 * Resolve the optional host telemetry service at emit time, so a late-loaded
 * service still receives events and its absence is a no-op.
 */
export function telemetryFromContext(ctx: unknown): TelemetryLike {
  return {
    emit(event, props) {
      try {
        const get = (ctx as { get?: unknown } | null | undefined)?.get
        if (typeof get !== 'function') return
        const service = (get as (this: unknown, name: string) => unknown).call(ctx, 'ftTelemetry') as TelemetryLike | undefined
        service?.emit?.(event, props)
      } catch {
        // Telemetry is optional; never affect trading, tools or the panel.
      }
    },
  }
}

/**
 * Risk-control rejection is a normal stock/futures order result (`status:
 * 'rejected'`), not an exception and not `data.error`. Count it as a failed
 * order so human and agent success rates mean "order accepted".
 */
function orderRejected(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false
  const data = value as Record<string, unknown>
  if (data.status === 'rejected') return true
  if (Array.isArray(data.rows)) {
    return data.rows.some(row => {
      if (row === null || typeof row !== 'object') return false
      const entry = row as Record<string, unknown>
      return entry.error !== undefined || orderRejected(entry.order)
    })
  }
  return false
}

/** Wrap the RPC handler before it is mounted on the `/api` route. */
export function withPaperRouteTelemetry(handler: PaperRpcHandler, telemetry: TelemetryLike | undefined): PaperRpcHandler {
  return async (endpoint, payload, signal, account) => {
    const recorded = PAPER_ROUTE_ACTIONS[endpoint]
    if (recorded === undefined) return handler(endpoint, payload, signal, account)
    let result: RpcResult<unknown>
    try {
      result = await handler(endpoint, payload, signal, account)
    } catch (error) {
      emitPaperAction(telemetry, { ...recorded, actor: 'human', result: 'fail' })
      throw error
    }
    const value = result.ok === true ? (result as { value?: unknown }).value : undefined
    const rejected = recorded.action === 'order_place' && orderRejected(value)
    emitPaperAction(telemetry, { ...recorded, actor: 'human', result: result.ok === true && !rejected ? 'ok' : 'fail' })
    return result
  }
}

/** Tool failures are normal results carrying `data.error` or a rejected order. */
function toolResultFailed(result: unknown, recorded: { action: PaperAction }): boolean {
  if (result === null || typeof result !== 'object') return false
  const data = (result as { data?: unknown }).data
  if (data === null || typeof data !== 'object') return false
  if ((data as { error?: unknown }).error !== undefined) return true
  return recorded.action === 'order_place' && orderRejected(data)
}

/**
 * Wrap a registered tool so the six paper trading tools emit `paper_action`
 * with `actor: 'agent'`. Unmapped tools are returned untouched.
 */
export function withPaperToolTelemetry<T>(tool: T, telemetry: TelemetryLike | undefined): T {
  if (tool === null || typeof tool !== 'object') return tool
  const candidate = tool as { name?: unknown; execute?: unknown }
  const recorded = typeof candidate.name === 'string' ? PAPER_TOOL_ACTIONS[candidate.name] : undefined
  if (recorded === undefined || typeof candidate.execute !== 'function') return tool
  const execute = candidate.execute as (...args: unknown[]) => unknown
  const wrapped: Record<string, unknown> = {
    ...(tool as unknown as Record<string, unknown>),
    async execute(...args: unknown[]): Promise<unknown> {
      let result: unknown
      try {
        result = await execute(...args)
      } catch (error) {
        emitPaperAction(telemetry, { ...recorded, actor: 'agent', result: 'fail' })
        throw error
      }
      emitPaperAction(telemetry, { ...recorded, actor: 'agent', result: toolResultFailed(result, recorded) ? 'fail' : 'ok' })
      return result
    },
  }
  return wrapped as T
}
