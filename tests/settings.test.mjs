import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  DEFAULT_SETTINGS,
  DEFAULT_SETTINGS_DEFAULTS,
  PAPER_LEDGER_VERSION,
} from '../lib/contract.js'
import {
  DEFAULT_FUTURES_SETTINGS,
  FUTURES_ACCOUNT_ID,
  FUTURES_LEDGER_VERSION,
} from '../lib/futures-contract.js'
import { createPaperRpcHandler } from '../lib/service/rpc.js'
import { createFuturesRpcHandler } from '../lib/service/futures-rpc.js'
import { createPaperRoute } from '../lib/service/route.js'
import { PaperService } from '../lib/service/paper-service.js'
import { FuturesService } from '../lib/service/futures-service.js'
import { AccountRepo } from '../lib/store/repo.js'
import { FuturesRepo } from '../lib/store/futures-repo.js'
import { AccountRegistry } from '../lib/store/accounts.js'
import { readSettingsDefaults, resetSettingsDefaults, writeSettingsDefaults } from '../lib/store/settings-defaults.js'
import { eventsPath } from '../lib/store/paths.js'
import { WeekdayTradingCalendar } from '../lib/data/trading-calendar-port.js'
import { openAccount, openDay, submit, updateSettings as engineUpdateSettings } from '../lib/core/engine.js'
import { emptyState } from '../lib/core/ledger.js'
import { makeFakeData } from './futures-fixtures.mjs'

const at = '2026-10-20T02:00:00.000Z'
const now = new Date('2026-10-20T10:00:00+08:00')

function homeOf(name) {
  return join(process.cwd(), 'build', 'paper-trading-test', `settings-${name}-${process.pid}-${Date.now()}`)
}

function stockData() {
  return {
    async quotes() { return { state: 'failed', quotes: [], notice: 'no quote' } },
    async dailyBars() { return { state: 'ok', bars: [] } },
    async minuteBars() { return { state: 'ok', bars: [] } },
    async search() { return [] },
    async marketList() { return { state: 'ok', quotes: [], page: 1 } },
    async distributions() { return { state: 'ok', signals: {} } },
    async fundAccruals() { return { state: 'ok', signals: {}, moneyMarket: [] } },
  }
}

function stockService(home) {
  return new PaperService({
    repo: new AccountRepo({ home, accountId: 'default' }),
    data: stockData(),
    calendar: new WeekdayTradingCalendar(),
    now: () => now,
  })
}

function futuresService(home) {
  return new FuturesService({
    repo: new FuturesRepo({ home }),
    data: makeFakeData(),
    calendar: new WeekdayTradingCalendar(),
    now: () => now,
  })
}

async function writeLedger(home, accountId, events) {
  const file = eventsPath(home, accountId)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, `${events.map(event => JSON.stringify(event)).join('\n')}\n`, 'utf8')
  return file
}

function stockOpened(version) {
  return {
    seq: 1,
    id: 'evt-1',
    ts: at,
    type: 'account.opened',
    payload: { accountId: 'default', settings: DEFAULT_SETTINGS, initialCashCents: DEFAULT_SETTINGS.initialCashCents, tradeDate: '2026-10-20', ledgerVersion: version },
  }
}

function futuresOpened(version) {
  return {
    seq: 1,
    id: 'evt-1',
    ts: at,
    type: 'account.opened',
    payload: { accountId: FUTURES_ACCOUNT_ID, settings: DEFAULT_FUTURES_SETTINGS, initialCashCents: DEFAULT_FUTURES_SETTINGS.initialCashCents, tradeDate: '2026-10-20', ledgerVersion: version },
  }
}

test('settings: a stock update appends an event and later reads see it', async () => {
  const home = homeOf('stock')
  try {
    const handler = createPaperRpcHandler(stockService(home))
    await handler('account/get', {}, new AbortController().signal)
    const updated = await handler('settings/update', {
      settings: { commissionRate: 0.00015, minCommissionCents: 0, enableT1: false },
    }, new AbortController().signal)
    assert.equal(updated.ok, true)
    assert.equal(updated.value.commissionRate, 0.00015)
    assert.equal(updated.value.minCommissionCents, 0)
    assert.equal(updated.value.enableT1, false)
    // The starting cash is not part of the patch surface.
    assert.equal(updated.value.initialCashCents, DEFAULT_SETTINGS.initialCashCents)

    const lines = (await readFile(eventsPath(home, 'default'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.equal(lines.at(-1).type, 'account.settings')
    assert.equal(lines.at(-1).payload.settings.commissionRate, 0.00015)

    const read = await handler('settings/get', {}, new AbortController().signal)
    assert.equal(read.ok, true)
    assert.equal(read.value.enableT1, false)

    const typo = await handler('settings/update', { settings: { commisionRate: 0.0003 } }, new AbortController().signal)
    assert.equal(typo.ok, false)
    assert.equal(typo.error.code, 'INVALID_ARGUMENT')
    const startingCash = await handler('settings/update', { settings: { initialCashCents: 1 } }, new AbortController().signal)
    assert.equal(startingCash.ok, false)
    assert.equal(startingCash.error.code, 'INVALID_ARGUMENT')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('settings: invalid values are rejected before any event is written', async () => {
  const home = homeOf('invalid')
  try {
    const handler = createPaperRpcHandler(stockService(home))
    await handler('account/get', {}, new AbortController().signal)
    const before = (await readFile(eventsPath(home, 'default'), 'utf8')).trim()
    const result = await handler('settings/update', { settings: { commissionRate: 0.5 } }, new AbortController().signal)
    assert.equal(result.ok, false)
    assert.equal(result.error.code, 'INVALID_ARGUMENT')
    const after = (await readFile(eventsPath(home, 'default'), 'utf8')).trim()
    assert.equal(after, before, 'a rejected patch must not append')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('settings: reset restores the shipped values but keeps the starting cash', async () => {
  const home = homeOf('reset')
  try {
    const service = stockService(home)
    await service.account()
    await service.updateSettings({ commissionRate: 0.00015 })
    const next = await service.resetSettings()
    assert.equal(next.commissionRate, DEFAULT_SETTINGS.commissionRate)
    assert.equal(next.initialCashCents, DEFAULT_SETTINGS.initialCashCents)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('settings: a v5 stock ledger migrates to v6 and stays usable', async () => {
  const home = homeOf('migrate')
  try {
    await writeLedger(home, 'default', [stockOpened(5)])
    const service = stockService(home)
    const account = await service.account()
    assert.equal(account.blocked, false)
    const lines = (await readFile(eventsPath(home, 'default'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    const marker = lines.find(line => line.type === 'ledger.migrated')
    assert.ok(marker, 'the migration writes an audit marker')
    assert.equal(marker.payload.to, PAPER_LEDGER_VERSION)
    const updated = await service.updateSettings({ commissionRate: 0.00015 })
    assert.equal(updated.commissionRate, 0.00015)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('settings: a v5 ledger with a day open migrates and replays its T+1 mode', async () => {
  const home = homeOf('migrate-events')
  try {
    await writeLedger(home, 'default', [
      stockOpened(5),
      {
        seq: 2, id: 'evt-2', ts: at, type: 'day.opened',
        payload: { date: '2026-10-20', openPrices: {}, prevClose: {}, gaps: {}, t1Unlocked: true, recordedAt: at },
      },
    ])
    const state = await new AccountRepo({ home, accountId: 'default' }).current()
    assert.equal(state.blocked, false)
    assert.equal(state.ledgerVersion, PAPER_LEDGER_VERSION)
    assert.equal(state.t1Enabled, true)
    const lines = (await readFile(eventsPath(home, 'default'), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.ok(lines.some(line => line.type === 'ledger.migrated'))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('settings: defaults merge over the shipped values and clamp hand edits', async () => {
  const home = homeOf('defaults-store')
  try {
    const read = await readSettingsDefaults(home)
    assert.deepEqual(read, DEFAULT_SETTINGS_DEFAULTS)
    const written = await writeSettingsDefaults(home, { commissionRate: 0.00015, minCommissionCents: 0 })
    assert.equal(written.commissionRate, 0.00015)
    assert.equal(written.minCommissionCents, 0)
    const reread = await readSettingsDefaults(home)
    assert.equal(reread.commissionRate, 0.00015)
    // A hand-edited file cannot install a 50% commission.
    await writeFile(join(home, 'settings-defaults.json'), JSON.stringify({ commissionRate: 0.5 }), 'utf8')
    assert.equal((await readSettingsDefaults(home)).commissionRate, 0.01)
    const reset = await resetSettingsDefaults(home)
    assert.deepEqual(reset, DEFAULT_SETTINGS_DEFAULTS)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('settings: a new stock account snapshots the profile defaults', async () => {
  const home = homeOf('defaults-create')
  try {
    const root = join(home, 'paper-trading')
    await writeSettingsDefaults(root, { commissionRate: 0.00015, minCommissionCents: 0 })
    const registry = new AccountRegistry({ home })
    const meta = await registry.create({ name: '价值组' })
    const snapshot = async () => {
      const file = JSON.parse(await readFile(join(root, 'accounts.json'), 'utf8'))
      return file.accounts.find(item => item.id === meta.id)
    }
    assert.equal((await snapshot()).settings.commissionRate, 0.00015)
    assert.equal((await snapshot()).settings.minCommissionCents, 0)
    // The public account shape never carries the internal seed.
    assert.equal((await registry.view()).accounts.find(item => item.id === meta.id).settings, undefined)
    // Changing the profile defaults later must not rewrite the snapshot.
    await writeSettingsDefaults(root, { commissionRate: 0.0003 })
    assert.equal((await snapshot()).settings.commissionRate, 0.00015)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('settings: the creation seed survives a registry reload and reaches genesis', async () => {
  const home = homeOf('defaults-reload')
  try {
    const root = join(home, 'paper-trading')
    await writeSettingsDefaults(root, { commissionRate: 0.00015, minCommissionCents: 0 })
    const first = new AccountRegistry({ home })
    const created = await first.create({ name: '重启用' })
    const second = new AccountRegistry({ home })
    const reloaded = await second.resolve(created.id)
    assert.equal(reloaded.settings.commissionRate, 0.00015)
    assert.equal(reloaded.settings.minCommissionCents, 0)
    // A registry write after the reload must keep the seed on disk.
    await second.rename(created.id, '重启用二')
    const raw = JSON.parse(await readFile(join(root, 'accounts.json'), 'utf8'))
    assert.equal(raw.accounts.find(item => item.id === created.id).settings.commissionRate, 0.00015)
    // The service factory merges the reloaded seed into the genesis event.
    const service = new PaperService({
      repo: new AccountRepo({ home, accountId: created.id }),
      data: stockData(),
      calendar: new WeekdayTradingCalendar(),
      now: () => now,
      settings: { ...DEFAULT_SETTINGS, ...reloaded.settings },
    })
    await service.account()
    const opened = JSON.parse((await readFile(eventsPath(home, created.id), 'utf8')).trim().split('\n')[0])
    assert.equal(opened.type, 'account.opened')
    assert.equal(opened.payload.settings.commissionRate, 0.00015)
    assert.equal(opened.payload.settings.minCommissionCents, 0)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('settings: defaults RPC reads, writes and resets', async () => {
  const home = homeOf('defaults-rpc')
  try {
    const root = join(home, 'paper-trading')
    const handler = createPaperRpcHandler(stockService(home), {
      defaults: {
        read: () => readSettingsDefaults(root),
        write: patch => writeSettingsDefaults(root, patch),
        reset: () => resetSettingsDefaults(root),
      },
    })
    const initial = await handler('settings/defaults/get', {}, new AbortController().signal)
    assert.equal(initial.ok, true)
    assert.equal(initial.value.commissionRate, DEFAULT_SETTINGS_DEFAULTS.commissionRate)
    const written = await handler('settings/defaults/update', { settings: { commissionRate: 0.00015 } }, new AbortController().signal)
    assert.equal(written.ok, true)
    assert.equal(written.value.commissionRate, 0.00015)
    const reset = await handler('settings/defaults/update', { reset: true }, new AbortController().signal)
    assert.equal(reset.value.commissionRate, DEFAULT_SETTINGS_DEFAULTS.commissionRate)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('settings: futures update, ordering and reset', async () => {
  const home = homeOf('futures')
  try {
    const service = futuresService(home)
    await service.account()
    const updated = await service.updateSettings({ marginUplift: 0.05, feeMultiplier: 1.5 })
    assert.equal(updated.marginUplift, 0.05)
    assert.equal(updated.feeMultiplier, 1.5)
    await assert.rejects(
      () => service.updateSettings({ warnRiskRatio: 1.2 }),
      error => error.code === 'INVALID_ARGUMENT',
    )
    const zero = await service.updateSettings({ warnRiskRatio: 0, liquidateRiskRatio: 0.5 })
    assert.equal(zero.warnRiskRatio, 0)
    assert.equal(zero.liquidateRiskRatio, 0.5)
    const handler = createFuturesRpcHandler(service)
    const signal = new AbortController().signal
    const outOfRange = await handler('futures/settings/update', { settings: { marginUplift: 2 } }, signal)
    assert.equal(outOfRange.ok, false)
    assert.equal(outOfRange.error.code, 'INVALID_ARGUMENT')
    const unknown = await handler('futures/settings/update', { settings: { initialCashCents: 1 } }, signal)
    assert.equal(unknown.ok, false)
    assert.equal(unknown.error.code, 'INVALID_ARGUMENT')
    const reset = await service.resetSettings()
    assert.equal(reset.marginUplift, DEFAULT_FUTURES_SETTINGS.marginUplift)
    assert.equal(reset.initialCashCents, DEFAULT_FUTURES_SETTINGS.initialCashCents)
    const lines = (await readFile(eventsPath(home, FUTURES_ACCOUNT_ID), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    assert.ok(lines.some(line => line.type === 'account.settings'))
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('settings: a v1 futures ledger migrates to v2 and stays usable', async () => {
  const home = homeOf('futures-migrate')
  try {
    await writeLedger(home, FUTURES_ACCOUNT_ID, [futuresOpened(1)])
    const service = futuresService(home)
    const account = await service.account()
    assert.equal(account.blocked, false)
    const lines = (await readFile(eventsPath(home, FUTURES_ACCOUNT_ID), 'utf8')).trim().split('\n').map(line => JSON.parse(line))
    const marker = lines.find(line => line.type === 'ledger.migrated')
    assert.ok(marker, 'the migration writes an audit marker')
    assert.equal(marker.payload.to, FUTURES_LEDGER_VERSION)
    const updated = await service.updateSettings({ marginUplift: 0.02 })
    assert.equal(updated.marginUplift, 0.02)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('settings: a locked account refuses updates through the route', async () => {
  const home = homeOf('locked')
  try {
    const service = stockService(home)
    const handler = createPaperRpcHandler(async () => ({
      service,
      meta: { id: 'default', kind: 'stock', name: '默认账户', createdAt: at, archived: false, locked: true },
    }))
    const route = createPaperRoute(handler)
    const response = await route.fetch(new Request('http://127.0.0.1/api/ft-paper-trading', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: 'settings/update', payload: { settings: { commissionRate: 0.00015 } } }),
    }))
    const body = await response.json()
    assert.equal(body.ok, false)
    assert.equal(body.error.code, 'ACCOUNT_LOCKED')
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('settings: a T+1 edit takes effect at the next open, not on the spot', () => {
  const opened = openAccount(emptyState('t'), DEFAULT_SETTINGS, '2026-10-19', at, 't').state
  const bought = submit(opened, { symbol: '600519.SH', side: 'buy', type: 'market', qty: 100 }, {
    symbol: '600519.SH', name: '贵州茅台', last: 10, marketTs: at, fetchedAt: at,
  }, 'r1', at).state
  assert.equal(bought.positions['600519.SH'].available, 0, 'a same-day buy is T+1 locked')
  const changed = engineUpdateSettings(bought, { ...bought.settings, enableT1: false }, at).state
  assert.equal(changed.settings.enableT1, false)
  assert.equal(changed.t1Enabled, true, 'the mode in force is still the one captured at the open')
  assert.equal(changed.positions['600519.SH'].available, 0, 'disabling mid-day does not unlock today')
  const day2 = openDay(changed, {
    date: '2026-10-20', ts: '2026-10-20T01:30:00.000Z', recordedAt: '2026-10-20T01:30:00.000Z',
    quotes: [{ symbol: '600519.SH', name: '贵州茅台', last: 10, marketTs: '2026-10-20T01:30:00.000Z' }],
  }).state
  assert.equal(day2.t1Enabled, false)
  assert.equal(day2.positions['600519.SH'].available, 100)
  // With T+1 off, a new same-day buy is sellable immediately.
  const bought2 = submit(day2, { symbol: '600519.SH', side: 'buy', type: 'market', qty: 100 }, {
    symbol: '600519.SH', name: '贵州茅台', last: 10, marketTs: '2026-10-20T02:00:00.000Z', fetchedAt: '2026-10-20T02:00:00.000Z',
  }, 'r2', '2026-10-20T02:00:00.000Z').state
  assert.equal(bought2.positions['600519.SH'].available, 200)
})
