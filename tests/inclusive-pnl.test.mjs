import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SETTINGS } from '../lib/contract.js'
import { toAccountView } from '../lib/core/views.js'

const fill = (side, qty, ts, tradeDate) => ({ symbol: 'DEMO.SH', side, qty, ts, tradeDate })

function state(overrides = {}) {
  return {
    accountId: 'default',
    tradeDate: '2026-03-01',
    blocked: false,
    ledgerVersion: 6,
    initialCashCents: 500_000,
    cashCents: 399_900,
    cashFlows: [],
    positions: { 'DEMO.SH': { symbol: 'DEMO.SH', qty: 100, available: 100, costCents: 100_000, lastPrice: 10 } },
    fills: [fill('buy', 100, '2026-02-01T02:00:00.000Z', '2026-02-01')],
    income: [],
    dayEquity: [],
    settings: DEFAULT_SETTINGS,
    ...overrides,
  }
}

test('inclusive P&L: booked dividends count only inside the current holding cycle; idle-cash interest never counts', () => {
  const view = toAccountView(state({
    cashCents: 600_000,
    fills: [
      fill('buy', 100, '2026-01-02T02:00:00.000Z', '2026-01-02'),
      fill('sell', 100, '2026-01-10T02:00:00.000Z', '2026-01-10'),
      fill('buy', 100, '2026-02-01T02:00:00.000Z', '2026-02-01'),
    ],
    income: [
      // From the previous holding cycle: must not make the new position look richer.
      { kind: 'dividend', symbol: 'DEMO.SH', ts: '2026-01-05T07:00:00.000Z', date: '2026-01-05', amountCents: 5000, source: 'stock-dividend' },
      // Earned in the current cycle.
      { kind: 'dividend', symbol: 'DEMO.SH', ts: '2026-02-20T07:00:00.000Z', date: '2026-02-20', amountCents: 2000, source: 'stock-dividend' },
      // Not tied to a position.
      { kind: 'interest', ts: '2026-02-21T07:00:00.000Z', date: '2026-02-21', amountCents: 999, source: 'cash-rate' },
      { kind: 'dividend', symbol: 'OTHER.SH', ts: '2026-02-22T07:00:00.000Z', date: '2026-02-22', amountCents: 777, source: 'stock-dividend' },
    ],
  }))
  const position = view.positions[0]
  assert.equal(position.unrealizedPnlCents, 0, 'price-only P&L stays unchanged')
  assert.equal(position.bookedDividendCents, 2000)
  assert.equal(position.receivableDividendCents, 0)
  assert.equal(position.inclusivePnlCents, 2000)
  assert.equal(position.inclusivePnlPct, 2000 / 100_000)
  assert.equal(view.dividendReceivable, 0)
  // Total assets and P&L use the ledger cash only, since no receivable is open.
  assert.equal(view.equity, 7000, 'ledger cash plus market value; interest stays in cash, not in position income')
})

test('inclusive P&L: a receivable lifts the row and display assets once, then converts to booked cash without jumping', () => {
  const hint = { date: '2026-03-01', perShare: 34.3485, qty: 100, amountCents: 343_485 }
  const exDividends = new Map([['DEMO.SH', hint]])
  const before = toAccountView(state({ cashCents: 10_000 }), undefined, exDividends)
  const rowBefore = before.positions[0]
  assert.equal(rowBefore.unrealizedPnlCents, 0)
  assert.equal(rowBefore.bookedDividendCents, 0)
  assert.equal(rowBefore.receivableDividendCents, 343_485)
  assert.equal(rowBefore.inclusivePnlCents, 343_485)
  assert.equal(rowBefore.exDividend, hint)
  assert.equal(before.dividendReceivable, 3434.85)
  assert.equal(before.equity, (10_000 + 100_000 + 343_485) / 100)
  assert.equal(before.pnl, (10_000 + 100_000 + 343_485 - 500_000) / 100)

  // Once the ledger books that same symbol/date, cash rises by the payout. The
  // still-present daily hint must no longer be added a second time as receivable.
  const after = toAccountView(state({
    cashCents: 10_000 + 343_485,
    income: [{ kind: 'dividend', symbol: 'DEMO.SH', ts: '2026-03-01T07:00:00.000Z', date: '2026-03-01', amountCents: 343_485, source: 'etf-adj-factor' }],
  }), undefined, exDividends)
  const rowAfter = after.positions[0]
  assert.equal(rowAfter.bookedDividendCents, 343_485)
  assert.equal(rowAfter.receivableDividendCents, 0)
  assert.equal(rowAfter.inclusivePnlCents, rowBefore.inclusivePnlCents)
  assert.equal(after.dividendReceivable, 0)
  assert.equal(after.cash, before.cash + 3434.85)
  assert.equal(after.equity, before.equity)
  assert.equal(after.pnl, before.pnl)
})

test('inclusive P&L: a sold entitlement stays a receivable asset even without a row', () => {
  const hint = { date: '2026-03-01', perShare: 0.5, qty: 100, amountCents: 5000 }
  const view = toAccountView(state({
    cashCents: 10_000,
    positions: {},
    income: [],
  }), undefined, new Map([['SOLD.SH', hint]]))
  assert.equal(view.positions.length, 0)
  assert.equal(view.dividendReceivable, 50)
  assert.equal(view.equity, (10_000 + 5000) / 100)
})
