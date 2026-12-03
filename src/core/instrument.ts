/**
 * Instrument profile: everything that differs between an A-share stock and an
 * exchange-traded fund, in one table.
 *
 * Modules that used to ask "is this a stock?" ask this module instead, so a new
 * tradable class changes one file and no caller can quietly fall back to the
 * stock rules. The function is pure: no IO, no quote, no clock.
 *
 * @module @dsh-ft/dsh-fft-paper-trading/core/instrument
 */

import type { ShareUnit } from '../contract.js'
import { boardOf, isTradable, tryParseSymbol, type Board, type ListedSymbol } from './symbol.js'

export type InstrumentClass = 'stock' | 'fund'

export interface InstrumentProfile {
  readonly class: InstrumentClass
  /** False for indices, B shares and anything the symbol parser rejects. */
  readonly tradable: boolean
  /** Display decimals. Prices are stored at 0.001 for every class. */
  readonly priceDecimals: 2 | 3
  /** Which fee schedule applies: funds pay neither stamp duty nor transfer fee. */
  readonly feeClass: 'stock' | 'fund'
  /** Price limit band as a ratio of the previous close. */
  readonly priceLimitRatio: number
  /** Bought today can be sold today (T+0). */
  readonly sameDaySellable: boolean
  readonly unit: ShareUnit
}

/**
 * Shanghai funds that settle T+0: bond, cross-border and gold ETFs.
 *
 * Shenzhen's `159` range mixes stock ETFs (T+1) with cross-border and commodity
 * ETFs (T+0), and the code alone cannot tell them apart. They stay T+1, which
 * only ever withholds a same-day sell; it cannot create one the market forbids.
 */
const SAME_DAY_SELLABLE_PREFIXES = ['511', '513', '518'] as const

const BOARD_RATIO: Record<Board, number> = {
  main: 0.10,
  star: 0.20,
  chi_next: 0.20,
  bjse: 0.30,
}

/**
 * Exchange-traded funds do not follow their board: only ETFs tracking the STAR
 * or ChiNext index with >80% constituent weight get 20%, the rest keep 10%.
 * That condition needs constituent data, so funds are checked against the
 * widest band. Real limits are always inside it, so a legal order is never
 * rejected — the cost is an unreachable resting limit between 10% and 20%.
 */
const FUND_RATIO = 0.20

const UNKNOWN: InstrumentProfile = {
  class: 'stock',
  tradable: false,
  priceDecimals: 2,
  feeClass: 'stock',
  priceLimitRatio: BOARD_RATIO.main,
  sameDaySellable: false,
  unit: '股',
}

function isSt(name: string | undefined): boolean {
  const label = String(name ?? '').trim().toUpperCase()
  return label.startsWith('ST') || label.startsWith('*ST') || label.startsWith('SST') || label.startsWith('S*ST')
}

function resolve(input: ListedSymbol | string): ListedSymbol | undefined {
  if (typeof input !== 'string') return input
  const parsed = tryParseSymbol(input)
  return parsed.ok ? parsed.symbol : undefined
}

/**
 * Profile of one instrument.
 *
 * `name` only matters for the ST flag on stocks; without it an ST stock is
 * treated as a normal one, which widens its band rather than narrowing it.
 */
export function profileOf(input: ListedSymbol | string, name?: string): InstrumentProfile {
  const symbol = resolve(input)
  if (symbol === undefined) return UNKNOWN
  if (symbol.kind === 'fund') {
    const sameDaySellable = symbol.exchange === 'SH'
      && (SAME_DAY_SELLABLE_PREFIXES as readonly string[]).includes(symbol.code.slice(0, 3))
    return {
      class: 'fund',
      tradable: true,
      priceDecimals: 3,
      feeClass: 'fund',
      priceLimitRatio: FUND_RATIO,
      sameDaySellable,
      unit: '份',
    }
  }
  return {
    class: 'stock',
    tradable: isTradable(symbol),
    priceDecimals: 2,
    feeClass: 'stock',
    priceLimitRatio: isSt(name) ? 0.05 : BOARD_RATIO[boardOf(symbol)],
    sameDaySellable: false,
    unit: '股',
  }
}
