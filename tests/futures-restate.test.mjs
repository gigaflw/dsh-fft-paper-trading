import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, rm } from 'node:fs/promises'
import { FuturesService, FuturesRepo } from '../lib/index.js'
import { registerLedgerTools } from '../lib/agent/ledger-tools.js'
import { WeekdayTradingCalendar } from '../lib/data/trading-calendar-port.js'
import { replayFutures } from '../lib/core/futures/replay.js'
import { resolveSettleInput } from '../lib/core/futures/fees.js'
import { eventsPath } from '../lib/store/paths.js'
import { SYMBOL, CONTRACT, DATE1, DATE2, AM, PM, SETTLEMENT, clockAt, makeHome, makeFakeData, draft } from './futures-fixtures.mjs'

function setup(name, now = clockAt(DATE1, AM)) {
  const home = makeHome(name)
  const data = makeFakeData()
  const repo = new FuturesRepo({ home })
  let clock = now
  const service = new FuturesService({ repo, data, calendar: new WeekdayTradingCalendar(), now: () => clock })
  return { home, data, repo, service, setNow: value => { clock = value } }
}

async function close(subject) {
  await rm(subject.home, { recursive: true, force: true })
}

function parseEvents(text) {
  return text.trim().split('\n').map(line => JSON.parse(line))
}

function configureEB(data) {
  const eb1 = {
    ...CONTRACT, symbol: 'EB2701.DCE', name: '苯乙烯', product: 'eb', exchange: 'DCE',
    multiplier: 5, tickSize: 1, marginRate: 0.05, deListDate: '2027-01-26',
  }
  const eb2 = { ...eb1, symbol: 'EB2702.DCE', deListDate: '2027-02-12' }
  data.contractList = [eb1, eb2]
  for (const contract of [eb1, eb2]) {
    data.quoteMap.set(contract.symbol, { symbol: contract.symbol, last: 9000, preSettlement: 8950, openInterest: 1000, volume: 100 })
    data.limitMap.set(contract.symbol, { symbol: contract.symbol, upper: 9600, lower: 8400, marginRate: 0.05, source: 'limit' })
  }
  data.settleMap.clear()
  return { eb1, eb2 }
}

test('restate-fees: previews then rewrites an old zero-fee roll with day points and backup', async () => {
  const subject = setup('restate-eb', clockAt('2026-12-21', PM))
  try {
    const { eb1, eb2 } = configureEB(subject.data)
    subject.data.quoteMap.get(eb1.symbol).last = 9020
    const open = await subject.service.place(draft({ symbol: eb1.symbol }), 'old-eb-open')
    assert.equal(open.status, 'filled')
    assert.equal(open.feesCents, 0, 'legacy fill was booked with the zero fallback')

    subject.setNow(clockAt('2026-12-22', AM))
    await subject.service.account()
    subject.data.quoteMap.set(eb1.symbol, { ...subject.data.quoteMap.get(eb1.symbol), last: 8897 })
    subject.data.quoteMap.set(eb2.symbol, { ...subject.data.quoteMap.get(eb2.symbol), last: 8881 })
    const oldLeg = await subject.service.place(draft({ symbol: eb1.symbol, offset: 'close' }), 'old-eb-close')
    const newLeg = await subject.service.place(draft({ symbol: eb2.symbol }), 'old-eb-roll-open')
    assert.equal(oldLeg.status, 'filled')
    assert.equal(oldLeg.feesCents, 0)
    assert.equal(newLeg.feesCents, 0)

    subject.setNow(clockAt('2026-12-22', SETTLEMENT + 5))
    await subject.service.account()
    const before = await subject.service.account()
    const oldReview = await subject.service.review('all')
    assert.equal(oldReview.totalFees, 0)
    assert.equal(oldReview.realizedPnl, -615)
    const rawBefore = await readFile(eventsPath(subject.home, 'futures'), 'utf8')
    const oldPoints = new Map(parseEvents(rawBefore).filter(event => event.type === 'day.closed').map(event => [event.payload.date, event.payload]))
    assert.deepEqual([...oldPoints.keys()], ['2026-12-21', '2026-12-22'])

    // Published exchange parameters: EB is 1 yuan/lot on both legs of a roll.
    subject.data.settleMap.set(eb1.symbol, { symbol: eb1.symbol, feePerLotCents: 100, closeTodayFeePerLotCents: 100, longMarginRate: 0.1 })
    subject.data.settleMap.set(eb2.symbol, { symbol: eb2.symbol, feePerLotCents: 100, closeTodayFeePerLotCents: 100, longMarginRate: 0.07 })

    subject.data.settleDates.length = 0
    const preview = await subject.service.restateFees()
    assert.equal(preview.applied, false)
    assert.equal(preview.changed, true)
    assert.equal(preview.restatedCount, 3)
    assert.equal(preview.feesBeforeCents, 0)
    assert.equal(preview.feesAfterCents, 300)
    assert.equal(preview.deltaCents, 300)
    assert.equal(preview.after.cashCents, preview.before.cashCents - 300)
    assert.equal(preview.after.equityCents, preview.before.equityCents - 300)
    assert.equal(preview.after.marginCents, preview.before.marginCents)
    assert.deepEqual(preview.fills.map(fill => [fill.symbol, fill.offset, fill.feesAfterCents, fill.deltaCents]), [
      [eb1.symbol, 'open', 100, 100],
      [eb1.symbol, 'close', 100, 100],
      [eb2.symbol, 'open', 100, 100],
    ])
    assert.deepEqual(preview.unresolved, [])
    assert.deepEqual(
      [...new Set(subject.data.settleDates)].sort(),
      ['2026-12-18', '2026-12-21'],
      'fills on Dec 21/22 use the last settlement published strictly before each trade date',
    )
    assert.equal(await readFile(eventsPath(subject.home, 'futures'), 'utf8'), rawBefore, 'preview must not write the ledger')

    const applied = await subject.service.restateFees(true)
    assert.equal(applied.applied, true)
    assert.equal(applied.deltaCents, 300)
    assert.ok(applied.backupName?.startsWith('events-pre-restate-'))
    assert.equal(applied.after.cashCents, preview.after.cashCents)
    assert.equal(applied.after.equityCents, preview.after.equityCents)
    const backup = await readFile(`${subject.home}/paper-trading/futures/backups/${applied.backupName}`, 'utf8')
    assert.equal(backup, rawBefore)

    const rawAfter = await readFile(eventsPath(subject.home, 'futures'), 'utf8')
    const events = parseEvents(rawAfter)
    assert.equal(events.at(-1).type, 'fees.restated')
    assert.deepEqual(
      { ...events.at(-1).payload, fillIds: events.at(-1).payload.fillIds.length },
      { fills: 3, fillIds: 3, feesBeforeCents: 0, feesAfterCents: 300, deltaCents: 300 },
    )
    assert.deepEqual(events.at(-1).payload.fillIds, preview.fills.map(fill => fill.fillId))
    assert.deepEqual(replayFutures(events, 'futures').issues, [])
    const points = new Map(events.filter(event => event.type === 'day.closed').map(event => [event.payload.date, event.payload]))
    const d1 = points.get('2026-12-21')
    const d2 = points.get('2026-12-22')
    assert.equal(d1.feesCents, oldPoints.get('2026-12-21').feesCents + 100)
    assert.equal(d1.cashCents, oldPoints.get('2026-12-21').cashCents - 100)
    assert.equal(d1.equityCents, oldPoints.get('2026-12-21').equityCents - 100)
    assert.equal(d2.feesCents, oldPoints.get('2026-12-22').feesCents + 200)
    assert.equal(d2.cashCents, oldPoints.get('2026-12-22').cashCents - 300)
    assert.equal(d2.equityCents, oldPoints.get('2026-12-22').equityCents - 300)

    const after = await subject.service.account()
    assert.equal(Math.round(after.cash * 100), applied.after.cashCents)
    assert.equal(Math.round(after.equity * 100), applied.after.equityCents)
    assert.equal(before.equity - after.equity, 3)
    const review = await subject.service.review('all')
    assert.equal(review.totalFees, 3)
    assert.equal(review.realizedPnl, -615, 'price PnL is unchanged; fees are reported separately')
    const state = await subject.repo.current()
    assert.equal(state.positions[`${eb2.symbol}|long`].feePerLotCents, 100, 'open snapshot is repaired for future closes')
    assert.equal(state.positions[`${eb2.symbol}|long`].closeTodayFeePerLotCents, 100)
    assert.equal(state.positions[`${eb2.symbol}|long`].feeSource, 'exchange')

    const again = await subject.service.restateFees()
    assert.equal(again.changed, false)
    assert.equal(again.restatedCount, 0)
    assert.equal(again.deltaCents, 0)
    assert.deepEqual(again.before, again.after)
    const backupsBefore = (await readdir(`${subject.home}/paper-trading/futures/backups`)).length
    const appliedAgain = await subject.service.restateFees(true)
    assert.equal(appliedAgain.applied, false)
    assert.equal((await readdir(`${subject.home}/paper-trading/futures/backups`)).length, backupsBefore, 'idempotent apply writes no backup')
    assert.equal((await readFile(eventsPath(subject.home, 'futures'), 'utf8')), rawAfter)
  } finally {
    await close(subject)
  }
})

test('restate-fees: ad-valorem fees use rates from each fill date and the multiplier then in force', async () => {
  const subject = setup('restate-advalorem', clockAt(DATE1, AM))
  try {
    subject.data.settleMap.clear()
    const opened = await subject.service.place(draft(), 'old-rb-open')
    assert.equal(opened.feesCents, 0)
    await subject.service.updateSettings({ feeMultiplier: 2 })
    subject.setNow(clockAt(DATE2, AM))
    subject.data.setQuote(3210)
    const closed = await subject.service.place(draft({ offset: 'close' }), 'old-rb-close')
    assert.equal(closed.feesCents, 0)

    subject.data.settleMap.set(SYMBOL, {
      symbol: SYMBOL, feePerLotCents: 0, closeTodayFeePerLotCents: undefined, longMarginRate: 0.09,
      feeRate: 0.1, closeTodayFeeRate: 0.05,
    })
    const preview = await subject.service.restateFees()
    assert.equal(preview.applied, false)
    assert.equal(preview.restatedCount, 2)
    // Open: 3200 × 10 × 0.1‰ = 3.20 yuan, ×1. Close-yesterday: frozen opening
    // rate at 3210 × 10 × 0.1‰ = 3.21 yuan, ×2 = 6.42 yuan.
    assert.deepEqual(preview.fills.map(fill => [fill.offset, fill.feesAfterCents, fill.deltaCents]), [
      ['open', 320, 320],
      ['close', 642, 642],
    ])
    assert.equal(preview.deltaCents, 962)
    assert.deepEqual(preview.unresolved, [])
    const applied = await subject.service.restateFees(true)
    assert.equal(applied.applied, true)
    assert.equal(applied.deltaCents, 962)
    const state = await subject.repo.current()
    assert.deepEqual(state.positions, {}, 'position fully closed; corrected snapshots live in fills/orders')
    const events = parseEvents(await readFile(eventsPath(subject.home, 'futures'), 'utf8'))
    const fills = events.filter(event => event.type === 'order.filled').map(event => event.payload.fill)
    assert.equal(fills[0].feeRate, 0.0001)
    assert.equal(fills[1].feeRate, 0.0001)
    assert.equal(fills[1].closedTodayQty, 0)
  } finally {
    await close(subject)
  }
})

test('restate-fees: missing historical parameters are reported and never guessed', async () => {
  const subject = setup('restate-missing', clockAt(DATE1, AM))
  try {
    subject.data.settleMap.clear()
    const opened = await subject.service.place(draft(), 'old-rb-no-rates')
    assert.equal(opened.feesCents, 0)
    const rawBefore = await readFile(eventsPath(subject.home, 'futures'), 'utf8')
    const preview = await subject.service.restateFees()
    assert.equal(preview.changed, false)
    assert.equal(preview.restatedCount, 0)
    assert.equal(preview.deltaCents, 0)
    assert.equal(preview.unresolved.length, 1)
    assert.equal(preview.unresolved[0].symbol, SYMBOL)
    assert.match(preview.unresolved[0].reason, /结算手续费参数/)
    const applied = await subject.service.restateFees(true)
    assert.equal(applied.applied, false)
    assert.equal(applied.unresolved.length, 1)
    assert.equal(await readFile(eventsPath(subject.home, 'futures'), 'utf8'), rawBefore)
  } finally {
    await close(subject)
  }
})

test('restate-fees: forced liquidation uses the corrected position snapshot', async () => {
  const subject = setup('restate-liquidation', clockAt(DATE1, AM))
  try {
    subject.data.settleMap.clear()
    const opened = await subject.service.place(draft({ qty: 300 }), 'old-liq-open')
    assert.equal(opened.feesCents, 0)
    subject.data.closeMap.set(SYMBOL, 3170)
    subject.setNow(clockAt(DATE1, SETTLEMENT + 5))
    const tick = await subject.service.tick()
    assert.ok(tick.notices.some(notice => notice.includes('强平')))
    const raw = parseEvents(await readFile(eventsPath(subject.home, 'futures'), 'utf8'))
    const forced = raw.find(event => event.type === 'position.forced_liquidation')
    assert.equal(forced.payload.fills[0].feesCents, 0)

    subject.data.settleMap.set(SYMBOL, { symbol: SYMBOL, feePerLotCents: 300, closeTodayFeePerLotCents: 600, longMarginRate: 0.09 })
    const preview = await subject.service.restateFees()
    assert.equal(preview.restatedCount, 2)
    const openFill = preview.fills.find(fill => fill.offset === 'open')
    const closeFill = preview.fills.find(fill => fill.offset === 'close')
    // Open: 300 yuan/lot. Forced close is a close-today fill: 600 yuan/lot.
    assert.equal(openFill.feesAfterCents, 300 * 300)
    assert.equal(closeFill.feesAfterCents, 600 * 300)
    assert.equal(preview.deltaCents, 270_000)
    const applied = await subject.service.restateFees(true)
    assert.equal(applied.applied, true)
    const events = parseEvents(await readFile(eventsPath(subject.home, 'futures'), 'utf8'))
    const rewritten = events.find(event => event.type === 'position.forced_liquidation')
    assert.equal(rewritten.payload.fills[0].feesCents, 180_000)
    assert.equal(rewritten.payload.orders[0].feesCents, 180_000)
    assert.equal(rewritten.payload.orders[0].feePerLotCents, 300)
    assert.equal(rewritten.payload.orders[0].closeTodayFeePerLotCents, 600)
    assert.equal(rewritten.payload.orders[0].feeSource, 'exchange')
    const day = events.find(event => event.type === 'day.closed').payload
    assert.equal(day.feesCents, 270_000)
    assert.equal(day.cashCents, applied.after.cashCents)
    assert.equal(day.equityCents, applied.after.equityCents)
    assert.deepEqual(replayFutures(events, 'futures').issues, [])
  } finally {
    await close(subject)
  }
})

test('restate-fees: a resting order keeps its submit-time snapshot for the later fill', async () => {
  const subject = setup('restate-resting', clockAt(DATE1, AM))
  try {
    subject.data.settleMap.clear()
    const placed = await subject.service.place(draft({ type: 'limit', limitPrice: 3100 }), 'old-resting')
    assert.equal(placed.status, 'pending')
    subject.data.setQuote(3100)
    const tick = await subject.service.tick()
    assert.equal(tick.filled.length, 1)
    assert.equal((await subject.service.trades())[0].feesCents, 0)

    subject.data.settleMap.set(SYMBOL, { symbol: SYMBOL, feePerLotCents: 300, closeTodayFeePerLotCents: 600, longMarginRate: 0.09 })
    const preview = await subject.service.restateFees()
    assert.equal(preview.restatedCount, 1)
    assert.equal(preview.fills[0].feesAfterCents, 300)
    assert.equal(preview.fills[0].price, 3100)
    assert.deepEqual(preview.unresolved, [])
    const applied = await subject.service.restateFees(true)
    assert.equal(applied.applied, true)
    const events = parseEvents(await readFile(eventsPath(subject.home, 'futures'), 'utf8'))
    const submitted = events.find(event => event.type === 'order.submitted')
    assert.equal(submitted.payload.order.feePerLotCents, 300)
    assert.equal(submitted.payload.order.feeSource, 'exchange')
    assert.deepEqual(replayFutures(events, 'futures').issues, [])
  } finally {
    await close(subject)
  }
})

test('paper_ledger: restate-fees previews, confirms and refuses stock accounts', async () => {
  const subject = setup('restate-tool', clockAt(DATE1, AM))
  try {
    subject.data.settleMap.clear()
    await subject.service.place(draft(), 'old-tool-open')
    subject.data.settleMap.set(SYMBOL, { symbol: SYMBOL, feePerLotCents: 300, closeTodayFeePerLotCents: 600, longMarginRate: 0.09 })
    const registered = new Map()
    registerLedgerTools(
      { register: tool => registered.set(tool.name, tool) },
      {
        resolve: async reference => reference === 'futures'
          ? { kind: 'futures', service: subject.service, accountId: 'futures', accountName: '期货账户' }
          : { kind: 'stock', service: {}, accountId: 'default', accountName: '默认账户' },
      },
    )
    const tool = registered.get('paper_ledger')
    assert.ok(tool)
    const preview = await tool.execute({ account: 'futures', action: 'restate-fees' })
    assert.match(preview.summary, /历史手续费重算预演（未写入）/)
    assert.match(preview.summary, /重算成交 1 笔 · 手续费合计 0\.00 → 3\.00 元（\+3\.00 元）/)
    assert.match(preview.summary, /确认写入：paper_ledger \{ account: "futures", action: "restate-fees", confirm: true \}/)
    assert.equal(preview.data.report.applied, false)
    assert.equal(preview.data.report.restatedCount, 1)

    const applied = await tool.execute({ account: 'futures', action: 'restate-fees', confirm: true })
    assert.match(applied.summary, /已重写账本；原账本备份：events-pre-restate-/)
    assert.equal(applied.data.report.applied, true)
    assert.equal(applied.data.report.deltaCents, 300)

    const again = await tool.execute({ account: 'futures', action: 'restate-fees' })
    assert.match(again.summary, /没有需要重算的历史成交/)
    const refused = await tool.execute({ account: 'stock', action: 'restate-fees' })
    assert.match(refused.summary, /失败：仅期货账户支持历史手续费重算/)
    assert.ok(refused.data.error)
  } finally {
    await close(subject)
  }
})

test('settle resolver: small published per-mille rates are not mistaken for fractions', () => {
  // FU/LU publish 0.01 per-mille (0.001%), not a 1% fraction.
  const fu = resolveSettleInput({ feePerLotCents: 0, rawFeeRate: 0.01, rawCloseTodayFeeRate: 0.005 }, { exchange: 'SHFE', fallbackFeePerLotCents: 0 })
  assert.equal(fu.settle.feeRate, 0.00001)
  assert.equal(fu.settle.closeTodayFeeRate, 0.000005)
  assert.match(fu.warnings.join(''), /按成交额计费/)
  assert.doesNotMatch(fu.warnings.join(''), /单位异常/)
  const lu = resolveSettleInput({ feePerLotCents: 0, rawFeeRate: 0.01 }, { exchange: 'INE', fallbackFeePerLotCents: 0 })
  assert.equal(lu.settle.feeRate, 0.00001)
  // Per-10,000 exchanges still divide by their own unit.
  const iron = resolveSettleInput({ feePerLotCents: 0, rawFeeRate: 1 }, { exchange: 'DCE', fallbackFeePerLotCents: 0 })
  assert.equal(iron.settle.feeRate, 0.0001)
  // EC publishes 0.6 per-mille = 0.06% of notional, above the old 0.05% cap.
  const ec = resolveSettleInput({ feePerLotCents: 0, rawFeeRate: 0.6 }, { exchange: 'SHFE', fallbackFeePerLotCents: 0 })
  assert.equal(ec.settle.feeRate, 0.0006)
  assert.doesNotMatch(ec.warnings.join(''), /单位异常/)
  // Implausibly large values remain refused rather than silently overcharging.
  const abnormal = resolveSettleInput({ feePerLotCents: 0, rawFeeRate: 10 }, { exchange: 'INE', fallbackFeePerLotCents: 0 })
  assert.equal(abnormal.settle.feeRate, undefined)
  assert.equal(abnormal.settle.feePerLotCents, 0)
  assert.match(abnormal.warnings.join(''), /费率单位异常/)
})

test('restate-fees: a genuine zero fee is restated once and then stays idempotent', async () => {
  const subject = setup('restate-zero', clockAt(DATE1, AM))
  try {
    subject.data.settleMap.clear()
    await subject.service.place(draft(), 'old-zero-open')
    // Exchange genuinely publishes zero fees (no rate fields at all).
    subject.data.settleMap.set(SYMBOL, { symbol: SYMBOL, feePerLotCents: 0, closeTodayFeePerLotCents: 0, longMarginRate: 0.09 })
    const first = await subject.service.restateFees(true)
    assert.equal(first.applied, true)
    assert.equal(first.changed, true)
    assert.equal(first.restatedCount, 1)
    assert.equal(first.deltaCents, 0)
    const rawAfterFirst = await readFile(eventsPath(subject.home, 'futures'), 'utf8')
    const events = parseEvents(rawAfterFirst)
    assert.equal(events.at(-1).type, 'fees.restated')
    assert.equal(events.at(-1).payload.fillIds.length, 1)
    assert.equal(events.filter(event => event.type === 'fees.restated').length, 1)

    const second = await subject.service.restateFees()
    assert.equal(second.changed, false)
    assert.equal(second.restatedCount, 0)
    assert.deepEqual(second.unresolved, [])
    const backups = (await readdir(`${subject.home}/paper-trading/futures/backups`)).length
    const again = await subject.service.restateFees(true)
    assert.equal(again.applied, false)
    assert.equal(again.changed, false)
    assert.equal(await readFile(eventsPath(subject.home, 'futures'), 'utf8'), rawAfterFirst)
    assert.equal((await readdir(`${subject.home}/paper-trading/futures/backups`)).length, backups)
  } finally {
    await close(subject)
  }
})

test('restate-fees: an abnormal upstream rate unit is reported unresolved instead of booked as zero', async () => {
  const subject = setup('restate-abnormal', clockAt(DATE1, AM))
  try {
    subject.data.settleMap.clear()
    await subject.service.place(draft(), 'old-abnormal-open')
    // A per-mille value of 10 would be 1% of notional: the resolver refuses it.
    subject.data.settleMap.set(SYMBOL, {
      symbol: SYMBOL, feePerLotCents: 0, closeTodayFeePerLotCents: undefined, longMarginRate: 0.09, feeRate: 10,
    })
    const preview = await subject.service.restateFees()
    assert.equal(preview.changed, false)
    assert.equal(preview.restatedCount, 0)
    assert.equal(preview.unresolved.length, 1)
    assert.match(preview.unresolved[0].reason, /缺少成交日可用的交易所结算手续费参数/)
    const applied = await subject.service.restateFees(true)
    assert.equal(applied.applied, false)
    assert.equal(applied.changed, false)
  } finally {
    await close(subject)
  }
})

test('restate-fees: slow history fetch does not hold the write queue and retries after a new event', async () => {
  const subject = setup('restate-concurrent', clockAt(DATE1, AM))
  try {
    subject.data.settleMap.clear()
    await subject.service.place(draft(), 'old-concurrent-open')
    subject.data.settleMap.set(SYMBOL, { symbol: SYMBOL, feePerLotCents: 300, closeTodayFeePerLotCents: 600, longMarginRate: 0.09 })
    const original = subject.data.settle.bind(subject.data)
    let release
    let enteredResolve
    const entered = new Promise(resolve => { enteredResolve = resolve })
    const gate = new Promise(resolve => { release = resolve })
    let first = true
    subject.data.settle = async (symbols, tradeDate) => {
      if (first) {
        first = false
        enteredResolve()
        await gate
      }
      return original(symbols, tradeDate)
    }
    const pending = subject.service.restateFees(true)
    await entered
    // While the network fetch is pending, an ordinary ledger write must finish.
    const write = await Promise.race([
      subject.service.updateSettings({ feeMultiplier: 1 }).then(() => 'written'),
      new Promise(resolve => setTimeout(() => resolve('blocked'), 500)),
    ])
    assert.equal(write, 'written', 'history fetch must happen outside the ledger write queue')
    release()
    const applied = await pending
    assert.equal(applied.applied, true)
    assert.equal(applied.deltaCents, 300)
    const events = parseEvents(await readFile(eventsPath(subject.home, 'futures'), 'utf8'))
    const settingsIndex = events.findIndex(event => event.type === 'account.settings')
    const markerIndex = events.findIndex(event => event.type === 'fees.restated')
    assert.ok(settingsIndex >= 0 && markerIndex > settingsIndex, 'restatement lands after the racing event it retried around')
    assert.deepEqual(replayFutures(events, 'futures').issues, [])
  } finally {
    await close(subject)
  }
})
