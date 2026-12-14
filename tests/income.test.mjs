import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SETTINGS, PAPER_LEDGER_VERSION } from '../lib/contract.js'
import { dividendCents, distributionPerShare, interestCents } from '../lib/core/income.js'
import { migrateLedger } from '../lib/core/migrations.js'
import { replay } from '../lib/core/replay.js'

const settings = { ...DEFAULT_SETTINGS, initialCashCents: 10_000_000 }

function opened(seq, tradeDate) {
  return {
    seq,
    id: `evt-${seq}`,
    ts: `${tradeDate}T02:00:00.000Z`,
    type: 'account.opened',
    payload: { accountId: 'default', settings, initialCashCents: settings.initialCashCents, tradeDate, ledgerVersion: PAPER_LEDGER_VERSION },
  }
}

test('income: an ETF factor becomes a per-share payout on the ex-date only', () => {
  // 510880 on 2026-01-21: factor 1.046520, previous close 3.2170.
  const payout = distributionPerShare({ factor: 1.04652 }, 3.217)
  assert.ok(Math.abs(payout - 0.143) < 1e-4, `payout ${payout}`)

  // 1 means "nothing was paid"; below 1 is not a negative payout.
  assert.equal(distributionPerShare({ factor: 1 }, 3.217), 0)
  assert.equal(distributionPerShare({ factor: 0.99 }, 3.217), 0)
  assert.equal(distributionPerShare({ factor: 1.05 }, 0), 0)
})

test('income: a stock dividend record is already a per-share cash amount', () => {
  // 600519 2026: 每 10 股派 28.02423 元 → 2.802423 元/股.
  assert.equal(distributionPerShare({ perShare: 2.802423 }, 1400), 2.802423)
  assert.equal(distributionPerShare({ perShare: 0 }, 1400), 0)
  assert.equal(distributionPerShare({ perShare: -1 }, 1400), 0)
})

test('income: payout is whole cents and sub-cent amounts produce nothing', () => {
  assert.equal(dividendCents(1000, 0.142977), 14298)
  assert.equal(dividendCents(1, 0.0001), 0, 'a tenth of a cent is not a dividend event')
  assert.equal(dividendCents(0, 1), 0)
  assert.equal(dividendCents(-100, 1), 0)
})

test('income: cash interest accrues by calendar day and can be switched off', () => {
  // 10,000 元 at 1.7% for a year.
  assert.equal(interestCents(1_000_000, 0.017, 365), 17_000)
  assert.equal(interestCents(1_000_000, 0.017, 3), Math.round((1_000_000 * 0.017 * 3) / 365))
  assert.equal(interestCents(1_000_000, 0, 365), 0)
  assert.equal(interestCents(0, 0.017, 365), 0)
  assert.equal(interestCents(1_000_000, 0.017, 0), 0)
})

test('ledger: a dividend is income, not a cash flow, and the identity still holds', () => {
  const events = [
    opened(1, '2026-10-20'),
    {
      seq: 2,
      id: 'evt-2',
      ts: '2026-10-21T07:00:00.000Z',
      type: 'cash.dividend',
      payload: { date: '2026-10-21', symbol: '510300.SH', qty: 1000, perShare: 0.142977, amountCents: 14_298, source: 'etf-adj-factor' },
    },
    {
      seq: 3,
      id: 'evt-3',
      ts: '2026-10-21T07:00:00.000Z',
      type: 'cash.interest',
      payload: { date: '2026-10-21', amountCents: 170, annualRate: 0.017 },
    },
  ]
  const { state, issues } = replay(events, 'default')
  assert.deepEqual(issues, [])
  assert.equal(state.cashCents, settings.initialCashCents + 14_298 + 170)
  assert.deepEqual(state.cashFlows, [], 'income must not look like a deposit')
  assert.equal(state.income.length, 2)
  assert.equal(state.income[0].symbol, '510300.SH')
  assert.equal(state.income[0].source, 'etf-adj-factor')
  assert.equal(state.income[1].kind, 'interest')
})

test('migrations: v4 becomes the current version, events untouched', () => {
  const v4 = [
    {
      seq: 1,
      id: 'evt-1',
      ts: '2026-10-20T02:00:00.000Z',
      type: 'account.opened',
      payload: { accountId: 'default', settings, initialCashCents: settings.initialCashCents, tradeDate: '2026-10-20', ledgerVersion: 4 },
    },
    {
      seq: 2,
      id: 'evt-2',
      ts: '2026-10-20T02:01:00.000Z',
      type: 'cash.deposit',
      payload: { amountCents: 100, tradeDate: '2026-10-20' },
    },
  ]
  const result = migrateLedger(v4)
  assert.ok(result !== undefined)
  assert.equal(result.from, 4)
  assert.equal(result.to, PAPER_LEDGER_VERSION)
  assert.equal(result.events[0].payload.ledgerVersion, PAPER_LEDGER_VERSION)
  assert.deepEqual(result.events[1], v4[1])
  assert.equal(migrateLedger(result.events), undefined, 'a current ledger needs no migration')
})
