import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SETTINGS } from '../lib/contract.js'
import { computeFees } from '../lib/core/fees.js'
import { profileOf } from '../lib/core/instrument.js'
import { priceLimitFor } from '../lib/core/price-limit.js'

test('instrument: one table decides fee class, tick, band and T+0 per class', () => {
  const stock = profileOf('600519.SH', '贵州茅台')
  assert.deepEqual(
    { class: stock.class, fee: stock.feeClass, tick: stock.priceDecimals, band: stock.priceLimitRatio, t0: stock.sameDaySellable, unit: stock.unit, tradable: stock.tradable },
    { class: 'stock', fee: 'stock', tick: 2, band: 0.10, t0: false, unit: '股', tradable: true },
  )

  // Boards keep their own bands; ST is taken from the name, not the code.
  assert.equal(profileOf('688001.SH').priceLimitRatio, 0.20)
  assert.equal(profileOf('300750.SZ').priceLimitRatio, 0.20)
  assert.equal(profileOf('920001.BJ').priceLimitRatio, 0.30)
  assert.equal(profileOf('600519.SH', 'ST测试').priceLimitRatio, 0.05)

  // Funds: thousandth tick, no stamp duty, widest band, 份.
  const etf = profileOf('510300.SH', '沪深300ETF')
  assert.deepEqual(
    { class: etf.class, fee: etf.feeClass, tick: etf.priceDecimals, band: etf.priceLimitRatio, t0: etf.sameDaySellable, unit: etf.unit, tradable: etf.tradable },
    { class: 'fund', fee: 'fund', tick: 3, band: 0.20, t0: false, unit: '份', tradable: true },
  )

  // T+0 only where the Shanghai ranges say so; Shenzhen's mixed 159 range stays T+1.
  assert.equal(profileOf('511010.SH').sameDaySellable, true)
  assert.equal(profileOf('513500.SH').sameDaySellable, true)
  assert.equal(profileOf('518880.SH').sameDaySellable, true)
  assert.equal(profileOf('159915.SZ').sameDaySellable, false)

  // Indices, B shares and unparseable ids are not tradable.
  assert.equal(profileOf('000300.SH').tradable, false)
  assert.equal(profileOf('900901.SH').tradable, false)
  assert.equal(profileOf('not-a-symbol').tradable, false)
})

test('fees: funds pay commission only, stocks keep stamp duty and transfer fee', () => {
  const amount = 100_000_00
  const stockSell = computeFees(amount, 'sell', DEFAULT_SETTINGS, 'stock')
  assert.ok(stockSell.stampCents > 0)
  assert.ok(stockSell.transferCents > 0)

  const fundSell = computeFees(amount, 'sell', DEFAULT_SETTINGS, 'fund')
  assert.equal(fundSell.stampCents, 0)
  assert.equal(fundSell.transferCents, 0)
  assert.equal(fundSell.totalCents, fundSell.commissionCents)

  // The minimum commission still applies to a small fund trade.
  const small = computeFees(10_000, 'buy', DEFAULT_SETTINGS, 'fund')
  assert.equal(small.commissionCents, DEFAULT_SETTINGS.minCommissionCents)
})

test('price limit: the band follows the instrument tick', () => {
  const stock = priceLimitFor('600519.SH', '贵州茅台', 10)
  assert.equal(stock.upper, 11)
  assert.equal(stock.lower, 9)

  // A stock ceiling lands on a cent, not on a thousandth.
  const odd = priceLimitFor('600519.SH', '贵州茅台', 9.23)
  assert.equal(odd.upper, 10.15)

  const etf = priceLimitFor('510300.SH', '沪深300ETF', 4.129)
  assert.equal(etf.ratio, 0.20)
  assert.equal(etf.upper, 4.955)
  assert.equal(etf.lower, 3.303)
})
