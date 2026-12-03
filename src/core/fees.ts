import type { PaperSettings } from '../contract.js'
import type { FeeBreakdown } from './types.js'

/**
 * Exchange fee model used by both preview and fill.
 *
 * Commission has a minimum and applies to every instrument. Stamp duty is
 * sell-only and levied on stock transfers; the transfer fee likewise follows
 * the shares, so exchange-traded funds pay commission and nothing else.
 * Every amount is rounded to one cent independently.
 */
export function computeFees(
  amountCents: number,
  side: 'buy' | 'sell',
  settings: PaperSettings,
  feeClass: 'stock' | 'fund' = 'stock',
): FeeBreakdown {
  const gross = Math.max(0, Math.round(amountCents))
  const commissionCents = Math.max(
    Math.round(gross * settings.commissionRate),
    settings.minCommissionCents,
  )
  const taxable = feeClass === 'stock'
  const stampCents = taxable && side === 'sell' ? Math.round(gross * settings.stampDutyRate) : 0
  const transferCents = taxable ? Math.round(gross * settings.transferFeeRate) : 0
  return {
    commissionCents,
    stampCents,
    transferCents,
    totalCents: commissionCents + stampCents + transferCents,
  }
}
