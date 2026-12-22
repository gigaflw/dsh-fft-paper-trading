/**
 * Tool scaffolding shared by the stock and futures tool families.
 *
 * Only domain-free pieces live here: output schema, common parameter
 * descriptions, account argument extraction and the text renderer. The two
 * families stay separate tools because their order vocabularies differ.
 */

import type { ParameterSchemaSpec, ValueSchemaSpec } from '@deepseek-ai/dsh-tools'

export interface ToolsLike {
  register(tool: unknown): unknown
}

export const outputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    summary: { type: 'string' },
    data: { type: 'json' },
  },
} as const satisfies ValueSchemaSpec

/** Mark one property required so DSH rejects a bad call before it reaches the service. */
export function required<T extends ValueSchemaSpec>(property: T): T & { required: true } {
  return { ...property, required: true }
}

/** Shared parameter descriptions used by both families. */
export const commonParam = {
  account: { type: 'string', description: '账户名或 id；不传用默认账户。账户重名时必须用 id（先 paper_account list 查）' },
  orderId: { type: 'string', description: '订单 ID' },
  requestId: { type: 'string', description: '幂等请求 ID；重复调用返回同一订单' },
  note: { type: 'string', description: '备注，最多 120 字' },
  period: { type: 'string', description: '复盘区间：7d、30d、all' },
} as const satisfies ParameterSchemaSpec

/** The optional account argument as sent by the model; anything non-string means default. */
export function accountOf(input: Record<string, unknown>): string | undefined {
  return typeof input.account === 'string' && input.account.trim() !== '' ? input.account.trim() : undefined
}

/** Text output shape shared by every paper tool. */
export const toolBase = {
  output: {
    schema: outputSchema,
    render: (_args: unknown, value: unknown) => [{ type: 'text' as const, text: String((value as { summary?: string })?.summary ?? '') }],
  },
}
