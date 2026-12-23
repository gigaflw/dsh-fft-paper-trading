import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { apply } from '../lib/index.js'

const SYMBOL = 'RB2611.SHFE'
const DATE = '2026-10-19'

function at(minutes) {
  return new Date(Date.parse(`${DATE}T00:00:00+08:00`) + minutes * 60_000)
}

const CONTRACT = {
  symbol: SYMBOL,
  name: '螺纹钢2611',
  product: 'rb',
  exchange: 'SHFE',
  multiplier: 10,
  tickSize: 1,
  marginRate: 0.1,
  tradeHours: '上午9:00-11:30,下午13:30-15:00',
  deListDate: '2026-11-30',
}

/** Futures market port whose next quote batch can be held open by a test. */
function makeMarket() {
  const market = {
    last: 3200,
    held: null,
    async contracts() { return { state: 'ok', value: [{ ...CONTRACT }] } },
    async quotes(symbols) {
      const held = market.held
      if (held !== null) {
        held.markSeen()
        await held.released
      }
      return { state: 'ok', value: symbols.map(symbol => ({ symbol, last: market.last, tradeDate: DATE })) }
    },
    async limits(symbols) {
      return { state: 'ok', value: symbols.map(symbol => ({ symbol, upper: 999_999, lower: 1, marginRate: 0.1, source: 'limit' })) }
    },
    async settle(symbols) {
      return { state: 'ok', value: symbols.map(symbol => ({ symbol, feePerLotCents: 0, closeTodayFeePerLotCents: 0, longMarginRate: 0.09 })) }
    },
    async closes(symbols, date) {
      return { state: 'ok', value: symbols.map(symbol => ({ symbol, close: market.last, tradeDate: date ?? DATE, source: 'daily' })) }
    },
    /** Hold the next upstream quote request until `release()` is called. */
    holdNextQuotes() {
      let markSeen
      let release
      const seen = new Promise(resolve => { markSeen = resolve })
      const released = new Promise(resolve => { release = resolve })
      market.held = { markSeen, released }
      return {
        seen,
        release: () => {
          market.held = null
          release()
        },
      }
    },
  }
  return market
}

/**
 * Host stub with a mountable/unmountable settings base. `apply` captures the
 * inject callbacks; each `mountBase()` mimics a fresh Cordis scope and
 * `unmountBase()` runs the plugin's registered scope cleanups.
 */
function createHost(market, clock) {
  const routes = []
  const effects = []
  const settingsInjections = []
  let mounted = false
  let scopeDisposers = []
  const installation = { apiVersion: 1, recordStore() {}, storeVersion() { return undefined } }
  const ctx = {
    logger: () => ({ info() {}, warn() {} }),
    effect(callback) {
      const dispose = callback()
      effects.push(dispose)
      return dispose
    },
    inject(dependencies, callback) {
      if (dependencies.includes('ftshareSettings')) {
        settingsInjections.push(callback)
      } else if (dependencies.includes('connection')) {
        callback({
          get: () => ({ fetch: { register: route => { routes.push(route); return async () => {} } } }),
          effect: fn => { fn(); return () => {} },
        })
      }
    },
  }
  const mountBase = () => {
    mounted = true
    const disposers = []
    const scope = {
      get: name => name === 'ftshareSettings' && mounted ? { installation } : undefined,
      effect: fn => {
        const dispose = fn()
        if (typeof dispose === 'function') disposers.push(dispose)
        return () => {}
      },
    }
    scopeDisposers = disposers
    for (const callback of settingsInjections) callback(scope)
  }
  const unmountBase = () => {
    mounted = false
    const disposers = scopeDisposers
    scopeDisposers = []
    for (const dispose of disposers) dispose()
  }
  const call = async (endpoint, payload = {}, account) => {
    const response = await routes[0].fetch(new Request('http://127.0.0.1/api/ft-paper-trading', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint, payload, ...(account === undefined ? {} : { account }) }),
    }))
    assert.equal(response.status, 200)
    return response.json()
  }
  const dispose = async () => {
    for (const fn of effects) await fn()
  }
  apply(ctx, { futuresMarketData: market, now: () => clock.now, installationTimeoutMs: 25 })
  mountBase()
  return { call, mountBase, unmountBase, dispose }
}

async function eventTypes(home, accountId) {
  const text = await readFile(join(home, 'paper-trading', accountId, 'events.jsonl'), 'utf8')
  return text.trim().split('\n').map(line => JSON.parse(line).type)
}

test('installation: in-flight futures ticks stay gated across base hot-unload and recover on remount', async () => {
  const home = join(process.cwd(), 'build', 'paper-trading-test', `installation-futures-${process.pid}-${Date.now()}`)
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  const market = makeMarket()
  const clock = { now: at(9 * 60 + 31) }
  const host = createHost(market, clock)
  try {
    const created = await host.call('accounts/create', { name: '门禁验证组', kind: 'futures' })
    assert.equal(created.ok, true)
    for (const [account, ledgerId] of [[undefined, 'futures'], [created.value.id, created.value.id]]) {
      market.last = 3200
      clock.now = new Date(clock.now.getTime() + 10_000)
      const placed = await host.call('futures/order', {
        draft: { symbol: SYMBOL, side: 'long', offset: 'open', type: 'limit', qty: 1, limitPrice: 3100 },
        requestId: `resting-${ledgerId}`,
      }, account)
      assert.equal(placed.ok, true)
      assert.equal(placed.value.status, 'pending')

      // The tick passes the registry gate, then waits on upstream quotes.
      clock.now = new Date(clock.now.getTime() + 10_000)
      market.last = 3100
      const held = market.holdNextQuotes()
      const ticking = host.call('futures/tick', {}, account)
      await held.seen

      // The base goes away mid-flight; releasing the quote must not let the
      // already-resolved service write a fill through its own repository.
      host.unmountBase()
      held.release()
      const blocked = await ticking
      assert.equal(blocked.ok, false, `${ledgerId}: in-flight tick must fail while the base is absent`)
      assert.equal(blocked.error.code, 'INTERNAL')
      assert.match(blocked.error.message, /设置服务不可用|FtShare/)
      const whileUnmounted = await eventTypes(home, ledgerId)
      assert.equal(whileUnmounted.at(-1), 'order.submitted', `${ledgerId}: no event may be appended while the base is absent`)
      assert.equal(whileUnmounted.includes('order.filled'), false)

      // A fresh request is gated too; a remounted base releases the same
      // cached service and its repository for the next beat.
      const fresh = await host.call('futures/account/get', {}, account)
      assert.equal(fresh.ok, false)
      host.mountBase()
      clock.now = new Date(clock.now.getTime() + 10_000)
      market.last = 3100
      const recovered = await host.call('futures/tick', {}, account)
      assert.equal(recovered.ok, true, `${ledgerId}: tick must resume after the base remounts`)
      assert.deepEqual(recovered.value.filled.map(order => order.status), ['filled'])
      assert.ok((await eventTypes(home, ledgerId)).includes('order.filled'))
    }
  } finally {
    await host.dispose()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(home, { recursive: true, force: true })
  }
})
