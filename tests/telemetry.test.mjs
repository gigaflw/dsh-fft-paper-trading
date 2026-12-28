import test from 'node:test'
import assert from 'node:assert/strict'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { apply } from '../lib/index.js'
import {
  PAPER_ROUTE_ACTIONS,
  PAPER_TOOL_ACTIONS,
  emitPaperAction,
  telemetryFromContext,
  withPaperRouteTelemetry,
  withPaperToolTelemetry,
} from '../lib/telemetry.js'

const ROUTE_CASES = [
  ['order/place', 'order_place', 'stock'],
  ['basket/place', 'order_place', 'stock'],
  ['futures/order', 'order_place', 'futures'],
  ['order/cancel', 'order_cancel', 'stock'],
  ['futures/cancel', 'order_cancel', 'futures'],
]

const TOOL_CASES = [
  ['paper_stock_order', 'order_place', 'stock'],
  ['paper_stock_cancel', 'order_cancel', 'stock'],
  ['paper_stock_review', 'review', 'stock'],
  ['paper_futures_order', 'order_place', 'futures'],
  ['paper_futures_cancel', 'order_cancel', 'futures'],
  ['paper_futures_review', 'review', 'futures'],
]

test('telemetry mapping: exact human endpoints and agent tools', () => {
  assert.deepEqual(
    PAPER_ROUTE_ACTIONS,
    Object.fromEntries(ROUTE_CASES.map(([endpoint, action, asset]) => [endpoint, { action, asset }])),
  )
  assert.deepEqual(
    PAPER_TOOL_ACTIONS,
    Object.fromEntries(TOOL_CASES.map(([name, action, asset]) => [name, { action, asset }])),
  )
})

test('telemetry human boundary: mapped endpoints emit actor=human from RpcResult.ok', async () => {
  const events = []
  const telemetry = { emit: (event, props) => events.push({ event, props }) }
  const signal = new AbortController().signal

  for (const [endpoint, action, asset] of ROUTE_CASES) {
    const received = []
    const handler = async (ep, payload) => {
      received.push([ep, payload])
      return { ok: true, value: { ep } }
    }
    const wrapped = withPaperRouteTelemetry(handler, telemetry)
    const result = await wrapped(endpoint, { probe: 1 }, signal, 'acc-user')
    assert.deepEqual(result, { ok: true, value: { ep: endpoint } })
    assert.deepEqual(received, [[endpoint, { probe: 1 }]])
    assert.deepEqual(events.at(-1), {
      event: 'paper_action',
      props: { action, actor: 'human', asset, result: 'ok' },
    })
  }
  assert.equal(events.length, ROUTE_CASES.length, 'one event per mapped request, never double counted')

  const failed = withPaperRouteTelemetry(async () => ({ ok: false, error: { code: 'INVALID_ARGUMENT', message: 'nope' } }), telemetry)
  assert.equal((await failed('order/place', {}, signal)).ok, false)
  assert.deepEqual(events.at(-1), {
    event: 'paper_action',
    props: { action: 'order_place', actor: 'human', asset: 'stock', result: 'fail' },
  })

  const thrown = withPaperRouteTelemetry(async () => { throw new Error('boom') }, telemetry)
  await assert.rejects(() => thrown('futures/order', {}, signal), /boom/)
  assert.deepEqual(events.at(-1), {
    event: 'paper_action',
    props: { action: 'order_place', actor: 'human', asset: 'futures', result: 'fail' },
  })

  const basketRejected = withPaperRouteTelemetry(async () => ({
    ok: true,
    value: { rows: [{ symbol: '600519.SH', order: { status: 'rejected' }, error: 'insufficient cash' }] },
  }), telemetry)
  await basketRejected('basket/place', {}, signal)
  assert.deepEqual(events.at(-1), {
    event: 'paper_action',
    props: { action: 'order_place', actor: 'human', asset: 'stock', result: 'fail' },
  }, 'a partially rejected basket is not an accepted order')

  const before = events.length
  const other = withPaperRouteTelemetry(async ep => ({ ok: true, value: ep }), telemetry)
  assert.deepEqual(await other('account/get', {}, signal), { ok: true, value: 'account/get' })
  assert.equal(events.length, before, 'unmapped endpoints stay silent')

  const forwarded = []
  const recorder = withPaperRouteTelemetry(async (...args) => { forwarded.push(args); return { ok: true, value: 1 } }, undefined)
  const payload = { x: 1 }
  await recorder('order/place', payload, signal, 'acc-2')
  assert.deepEqual(forwarded, [['order/place', payload, signal, 'acc-2']], 'arguments are forwarded unchanged')
})

test('telemetry agent boundary: mapped tools emit actor=agent from results and exceptions', async () => {
  const events = []
  const telemetry = { emit: (event, props) => events.push({ event, props }) }

  for (const [name, action, asset] of TOOL_CASES) {
    const calls = []
    const original = {
      name,
      description: 'kept',
      parameters: { type: 'object' },
      async execute(args, exec) {
        calls.push([args, exec])
        return { summary: 'ok', data: { echoed: args?.probe } }
      },
    }
    const wrapped = withPaperToolTelemetry(original, telemetry)
    assert.notEqual(wrapped, original, 'mapped tool must be wrapped')
    assert.equal(wrapped.name, name)
    assert.equal(wrapped.description, 'kept')
    assert.deepEqual(wrapped.parameters, original.parameters)
    const result = await wrapped.execute({ probe: 1 }, { exec: true })
    assert.deepEqual(result, { summary: 'ok', data: { echoed: 1 } }, 'result is returned unchanged')
    assert.deepEqual(calls, [[{ probe: 1 }, { exec: true }]])
    assert.deepEqual(events.at(-1), {
      event: 'paper_action',
      props: { action, actor: 'agent', asset, result: 'ok' },
    })
  }
  assert.equal(events.length, TOOL_CASES.length)

  const stockFailure = { summary: '失败：INVALID_ARGUMENT side 必须是 buy 或 sell', data: { error: { code: 'INVALID_ARGUMENT', message: 'bad side' } } }
  const stockOrder = withPaperToolTelemetry({ name: 'paper_stock_order', execute: async () => stockFailure }, telemetry)
  assert.equal(await stockOrder.execute({}), stockFailure)
  assert.deepEqual(events.at(-1), {
    event: 'paper_action',
    props: { action: 'order_place', actor: 'agent', asset: 'stock', result: 'fail' },
  })

  // Futures failures carry a string error beside the account label; data.error is the signal.
  const futuresFailure = { summary: '账户 默认：失败：x', data: { error: 'x', account: '默认' } }
  const futuresCancel = withPaperToolTelemetry({ name: 'paper_futures_cancel', execute: async () => futuresFailure }, telemetry)
  assert.equal(await futuresCancel.execute({}), futuresFailure)
  assert.deepEqual(events.at(-1), {
    event: 'paper_action',
    props: { action: 'order_cancel', actor: 'agent', asset: 'futures', result: 'fail' },
  })

  const thrower = withPaperToolTelemetry({
    name: 'paper_futures_order',
    execute: async () => { throw new Error('schema rejected') },
  }, telemetry)
  await assert.rejects(() => thrower.execute({}), /schema rejected/)
  assert.deepEqual(events.at(-1), {
    event: 'paper_action',
    props: { action: 'order_place', actor: 'agent', asset: 'futures', result: 'fail' },
  })

  const before = events.length
  for (const name of ['paper_stock_account', 'paper_stock_preview', 'paper_futures_quote', 'paper_account', 'paper_ledger']) {
    const original = { name, execute: async () => ({ summary: 'untouched', data: {} }) }
    const wrapped = withPaperToolTelemetry(original, telemetry)
    assert.equal(wrapped, original, `${name} must pass through unwrapped`)
    assert.equal((await wrapped.execute({})).summary, 'untouched')
  }
  assert.equal(events.length, before, 'unmapped tools stay silent')
})

test('telemetry is optional: missing or failing host service never changes results', async () => {
  const signal = new AbortController().signal

  const route = withPaperRouteTelemetry(async () => ({ ok: true, value: 'done' }), undefined)
  assert.deepEqual(await route('order/place', {}, signal), { ok: true, value: 'done' })
  const tool = withPaperToolTelemetry({ name: 'paper_stock_review', execute: async () => ({ summary: 'ok', data: {} }) }, undefined)
  assert.deepEqual(await tool.execute({}), { summary: 'ok', data: {} })

  const broken = { emit() { throw new Error('telemetry down') } }
  const brokenRoute = withPaperRouteTelemetry(async () => ({ ok: true, value: 'safe' }), broken)
  assert.deepEqual(await brokenRoute('order/place', {}, signal), { ok: true, value: 'safe' })
  const brokenTool = withPaperToolTelemetry({ name: 'paper_stock_order', execute: async () => ({ summary: 'ok', data: {} }) }, broken)
  assert.deepEqual(await brokenTool.execute({}), { summary: 'ok', data: {} })
  assert.doesNotThrow(() => emitPaperAction(broken, { action: 'review', actor: 'human', asset: 'stock', result: 'ok' }))

  for (const ctx of [undefined, null, {}, { get: () => undefined }, { get: () => { throw new Error('no service') } }]) {
    assert.doesNotThrow(() => telemetryFromContext(ctx).emit('paper_action', { action: 'review' }))
  }
  assert.doesNotThrow(() => telemetryFromContext({ get: () => ({ emit() { throw new Error('boom') } }) }).emit('paper_action', {}))

  // The service is resolved on every emit, so a host that loads it late still gets events.
  const events = []
  let current
  const telemetry = telemetryFromContext({ get: name => (name === 'ftTelemetry' ? current : undefined) })
  telemetry.emit('paper_action', { action: 'review' })
  current = { emit: (event, props) => events.push({ event, props }) }
  telemetry.emit('paper_action', { action: 'order_place' })
  assert.deepEqual(events, [{ event: 'paper_action', props: { action: 'order_place' } }])
})

const NOW = new Date('2026-10-19T02:00:00.000Z')
const RB = 'RB2611.SHFE'

function stockPort(now) {
  const prices = new Map([
    ['600519.SH', { symbol: '600519.SH', name: '贵州茅台', last: 1450.5, prevClose: 1440 }],
    ['000001.SZ', { symbol: '000001.SZ', name: '平安银行', last: 11.3, prevClose: 11.2 }],
  ])
  return {
    async quotes(symbols) {
      const rows = symbols.filter(symbol => prices.has(symbol)).map(symbol => ({
        ...prices.get(symbol), marketTs: now.toISOString(), fetchedAt: now.toISOString(), source: 'fake',
      }))
      return { state: rows.length > 0 ? 'ok' : 'failed', quotes: rows }
    },
    async dailyBars() { return { state: 'ok', bars: [] } },
    async minuteBars() { return { state: 'ok', bars: [] } },
    async search() { return [] },
    async marketList() { return { state: 'ok', quotes: [], page: 1 } },
    async distributions() { return { state: 'ok', signals: {} } },
    async fundAccruals() { return { state: 'ok', signals: {}, moneyMarket: [] } },
  }
}

function futuresPort(now) {
  return {
    async contracts() {
      return {
        state: 'ok',
        value: [{
          symbol: RB, name: '螺纹钢2611', product: 'rb', exchange: 'SHFE',
          multiplier: 10, tickSize: 1, marginRate: 0.1, deListDate: '2027-01-15',
          tradeHours: '上午9:00-11:30,下午13:30-15:00,下午21:00-23:00(夜盘)',
        }],
      }
    },
    async quotes(symbols) {
      return {
        state: 'ok',
        value: symbols.filter(symbol => symbol === RB).map(symbol => ({
          symbol, last: 3200, preSettlement: 3150, volume: 1000, openInterest: 5000,
          marketTs: now.toISOString(), tradeDate: '2026-10-19',
        })),
      }
    },
    async limits(symbols) {
      return { state: 'ok', value: symbols.map(symbol => ({ symbol, upper: 3400, lower: 2900, marginRate: 0.1, source: 'limit' })) }
    },
    async settle(symbols) {
      return { state: 'ok', value: symbols.map(symbol => ({ symbol, settle: 3200, longMarginRate: 0.1, feePerLotCents: 500 })) }
    },
    async closes(symbols) {
      return { state: 'ok', value: symbols.map(symbol => ({ symbol, close: 3200, tradeDate: '2026-10-19', source: 'daily' })) }
    },
  }
}

async function withHome(name, body) {
  const home = join(process.cwd(), 'build', 'paper-trading-test', `telemetry-${name}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`)
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    await body()
  } finally {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(home, { recursive: true, force: true })
  }
}

/** Fake host with an optional telemetry service, mirroring `wiring.test.mjs`. */
function createContext(options = {}) {
  const events = []
  const sink = options.telemetry ?? { emit: (event, props) => events.push({ event, props }) }
  const tools = new Map()
  const routes = []
  const effects = []
  const ctx = {
    logger: () => ({ info() {}, warn() {} }),
    get(name) {
      if (options.throwOnGet === true) throw new Error('service lookup failed')
      return name === 'ftTelemetry' ? sink : undefined
    },
    effect(callback) {
      const dispose = callback()
      effects.push(dispose)
      return dispose
    },
    inject(dependencies, callback) {
      if (dependencies.includes('ftshareSettings')) {
        callback({ get: () => ({ installation: { apiVersion: 1, recordStore() {} } }), effect: fn => { fn(); return () => {} } })
      } else if (dependencies.includes('connection')) {
        callback({
          get: () => ({ fetch: { register: route => { routes.push(route); return async () => {} } } }),
          effect: fn => { fn(); return () => {} },
        })
      } else if (dependencies.includes('tools')) {
        callback({ get: () => ({ register: tool => { tools.set(tool.name, tool); return tool } }), effect: fn => { fn(); return () => {} } })
      }
      return undefined
    },
  }
  return { ctx, tools, routes, events, effects }
}

async function startWorld(options = {}) {
  const world = createContext(options)
  apply(world.ctx, { now: () => NOW, marketData: stockPort(NOW), futuresMarketData: futuresPort(NOW) })
  const call = async (endpoint, payload) => {
    const response = await world.routes[0].fetch(new Request('http://127.0.0.1/api/ft-paper-trading', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint, payload }),
    }))
    assert.equal(response.status, 200)
    return response.json()
  }
  let seen = 0
  const next = () => {
    const slice = world.events.slice(seen)
    seen = world.events.length
    return slice
  }
  const dispose = async () => {
    for (const effect of world.effects) await effect?.()
  }
  return { ...world, call, next, dispose }
}

test('telemetry wiring: human route and agent tools are attributed at their own boundaries', async () => {
  await withHome('actor-mapping', async () => {
    const world = await startWorld()
    try {
      const expectEvent = (props) => assert.deepEqual(world.next(), [{ event: 'paper_action', props }])
      const expectSilent = () => assert.deepEqual(world.next(), [])

      // --- Human UI route (/api/ft-paper-trading) ---
      let response = await world.call('order/place', {
        draft: { symbol: '600519.SH', side: 'buy', type: 'market', qty: 100 },
        requestId: 'human-1',
      })
      assert.equal(response.ok, true)
      expectEvent({ action: 'order_place', actor: 'human', asset: 'stock', result: 'ok' })

      response = await world.call('order/place', {
        draft: { symbol: '600519.SH', side: 'hold', type: 'market', qty: 100 },
      })
      assert.equal(response.ok, false)
      expectEvent({ action: 'order_place', actor: 'human', asset: 'stock', result: 'fail' })

      response = await world.call('order/place', {
        draft: { symbol: '600519.SH', side: 'buy', type: 'limit', qty: 100, limitPrice: 1400 },
        requestId: 'human-pending-stock',
      })
      assert.equal(response.ok, true)
      assert.equal(response.value.status, 'pending')
      expectEvent({ action: 'order_place', actor: 'human', asset: 'stock', result: 'ok' })

      response = await world.call('order/cancel', { orderId: response.value.id })
      assert.equal(response.ok, true)
      expectEvent({ action: 'order_cancel', actor: 'human', asset: 'stock', result: 'ok' })

      response = await world.call('order/cancel', { orderId: 'missing-order' })
      assert.equal(response.ok, false)
      expectEvent({ action: 'order_cancel', actor: 'human', asset: 'stock', result: 'fail' })

      response = await world.call('basket/place', { rows: [{ symbol: '000001.SZ', qty: 100 }], batchId: 'human-basket' })
      assert.equal(response.ok, true)
      expectEvent({ action: 'order_place', actor: 'human', asset: 'stock', result: 'ok' })

      response = await world.call('basket/place', { rows: [] })
      assert.equal(response.ok, false)
      expectEvent({ action: 'order_place', actor: 'human', asset: 'stock', result: 'fail' })

      response = await world.call('futures/order', {
        draft: { symbol: RB, side: 'long', offset: 'open', type: 'market', qty: 1 },
        requestId: 'human-futures-1',
      })
      assert.equal(response.ok, true)
      expectEvent({ action: 'order_place', actor: 'human', asset: 'futures', result: 'ok' })

      response = await world.call('futures/order', {
        draft: { symbol: RB, side: 'sell', offset: 'open', type: 'market', qty: 1 },
      })
      assert.equal(response.ok, false)
      expectEvent({ action: 'order_place', actor: 'human', asset: 'futures', result: 'fail' })

      response = await world.call('futures/order', {
        draft: { symbol: RB, side: 'long', offset: 'open', type: 'limit', qty: 1, limitPrice: 3100 },
        requestId: 'human-pending-futures',
      })
      assert.equal(response.ok, true)
      assert.equal(response.value.status, 'pending')
      expectEvent({ action: 'order_place', actor: 'human', asset: 'futures', result: 'ok' })

      response = await world.call('futures/cancel', { orderId: response.value.id })
      assert.equal(response.ok, true)
      expectEvent({ action: 'order_cancel', actor: 'human', asset: 'futures', result: 'ok' })

      response = await world.call('futures/cancel', { orderId: 'missing-order' })
      assert.equal(response.ok, false)
      expectEvent({ action: 'order_cancel', actor: 'human', asset: 'futures', result: 'fail' })

      // Review reads are polled by the dashboard; only the client's user
      // navigation into the review tab emits a human review action.
      response = await world.call('review/get', {})
      assert.equal(response.ok, true)
      expectSilent()

      response = await world.call('review/get', 'bad')
      assert.equal(response.ok, false)
      expectSilent()

      response = await world.call('futures/review', {})
      assert.equal(response.ok, true)
      expectSilent()

      response = await world.call('futures/review', 'bad')
      assert.equal(response.ok, false)
      expectSilent()

      // Risk-control rejection is a normal RpcResult with ok=true, but the
      // telemetry result is fail because the order was not accepted.
      response = await world.call('order/place', {
        draft: { symbol: '600519.SH', side: 'buy', type: 'market', qty: 1_000_000 },
        requestId: 'human-rejected-stock',
      })
      assert.equal(response.ok, true)
      assert.equal(response.value.status, 'rejected')
      expectEvent({ action: 'order_place', actor: 'human', asset: 'stock', result: 'fail' })

      response = await world.call('basket/place', {
        rows: [{ symbol: '600519.SH', qty: 1_000_000 }],
        batchId: 'human-rejected-basket',
      })
      assert.equal(response.ok, false)
      expectEvent({ action: 'order_place', actor: 'human', asset: 'stock', result: 'fail' })

      response = await world.call('account/get', {})
      assert.equal(response.ok, true)
      expectSilent()

      // --- Agent tools (host tool registry) ---
      const tool = name => world.tools.get(name)

      let result = await tool('paper_stock_order').execute({
        symbol: '600519.SH', side: 'buy', type: 'market', qty: 100, requestId: 'agent-1',
      })
      assert.equal(result.data.error, undefined)
      expectEvent({ action: 'order_place', actor: 'agent', asset: 'stock', result: 'ok' })

      result = await tool('paper_stock_order').execute({ symbol: '600519.SH', side: 'hold', type: 'market', qty: 100 })
      assert.notEqual(result.data.error, undefined)
      expectEvent({ action: 'order_place', actor: 'agent', asset: 'stock', result: 'fail' })

      result = await tool('paper_stock_order').execute({
        symbol: '600519.SH', side: 'buy', type: 'limit', qty: 100, limitPrice: 1400, requestId: 'agent-pending-stock',
      })
      assert.equal(result.data.error, undefined)
      assert.equal(result.data.status, 'pending')
      expectEvent({ action: 'order_place', actor: 'agent', asset: 'stock', result: 'ok' })

      result = await tool('paper_stock_cancel').execute({ orderId: result.data.id })
      assert.equal(result.data.error, undefined)
      expectEvent({ action: 'order_cancel', actor: 'agent', asset: 'stock', result: 'ok' })

      result = await tool('paper_stock_cancel').execute({ orderId: 'missing-order' })
      assert.notEqual(result.data.error, undefined)
      expectEvent({ action: 'order_cancel', actor: 'agent', asset: 'stock', result: 'fail' })

      result = await tool('paper_stock_order').execute({
        symbol: '600519.SH', side: 'buy', type: 'market', qty: 1_000_000, requestId: 'agent-rejected-stock',
      })
      assert.equal(result.data.error, undefined)
      assert.equal(result.data.status, 'rejected')
      expectEvent({ action: 'order_place', actor: 'agent', asset: 'stock', result: 'fail' })

      result = await tool('paper_stock_review').execute({})
      assert.equal(result.data.error, undefined)
      expectEvent({ action: 'review', actor: 'agent', asset: 'stock', result: 'ok' })

      result = await tool('paper_stock_review').execute({ account: 'missing-account' })
      assert.notEqual(result.data.error, undefined)
      expectEvent({ action: 'review', actor: 'agent', asset: 'stock', result: 'fail' })

      result = await tool('paper_futures_order').execute({
        symbol: RB, side: 'long', offset: 'open', type: 'market', qty: 1, requestId: 'agent-futures-1',
      })
      assert.equal(result.data.error, undefined)
      expectEvent({ action: 'order_place', actor: 'agent', asset: 'futures', result: 'ok' })

      result = await tool('paper_futures_order').execute({ symbol: RB, side: 'sell', offset: 'open', type: 'market', qty: 1 })
      assert.notEqual(result.data.error, undefined)
      expectEvent({ action: 'order_place', actor: 'agent', asset: 'futures', result: 'fail' })

      result = await tool('paper_futures_order').execute({
        symbol: RB, side: 'long', offset: 'open', type: 'limit', qty: 1, limitPrice: 3100, requestId: 'agent-pending-futures',
      })
      assert.equal(result.data.error, undefined)
      assert.equal(result.data.status, 'pending')
      expectEvent({ action: 'order_place', actor: 'agent', asset: 'futures', result: 'ok' })

      result = await tool('paper_futures_cancel').execute({ orderId: result.data.id })
      assert.equal(result.data.error, undefined)
      expectEvent({ action: 'order_cancel', actor: 'agent', asset: 'futures', result: 'ok' })

      result = await tool('paper_futures_cancel').execute({ orderId: 'missing-order' })
      assert.notEqual(result.data.error, undefined)
      expectEvent({ action: 'order_cancel', actor: 'agent', asset: 'futures', result: 'fail' })

      result = await tool('paper_futures_order').execute({
        symbol: RB, side: 'long', offset: 'open', type: 'market', qty: 1000, requestId: 'agent-rejected-futures',
      })
      assert.equal(result.data.error, undefined)
      assert.equal(result.data.status, 'rejected')
      expectEvent({ action: 'order_place', actor: 'agent', asset: 'futures', result: 'fail' })

      result = await tool('paper_futures_review').execute({})
      assert.equal(result.data.error, undefined)
      expectEvent({ action: 'review', actor: 'agent', asset: 'futures', result: 'ok' })

      result = await tool('paper_futures_review').execute({ account: 'missing-account' })
      assert.notEqual(result.data.error, undefined)
      expectEvent({ action: 'review', actor: 'agent', asset: 'futures', result: 'fail' })

      // Schema validation throws before the tool body; the wrapper still records the failed attempt.
      await assert.rejects(() => tool('paper_futures_order').execute({}), /invalid arguments/)
      expectEvent({ action: 'order_place', actor: 'agent', asset: 'futures', result: 'fail' })

      // Non-trading tools stay silent and unchanged.
      result = await tool('paper_stock_preview').execute({ symbol: '600519.SH', side: 'buy', type: 'market', qty: 100 })
      assert.equal(result.data.error, undefined)
      result = await tool('paper_stock_account').execute({})
      assert.equal(result.data.error, undefined)
      expectSilent()
    } finally {
      await world.dispose()
    }
  })
})

test('telemetry wiring: a broken host lookup never affects route or tool results', async () => {
  await withHome('broken-host', async () => {
    const world = await startWorld({ throwOnGet: true })
    try {
      const response = await world.call('review/get', {})
      assert.equal(response.ok, true)
      const result = await world.tools.get('paper_stock_review').execute({})
      assert.equal(result.data.error, undefined)
      assert.deepEqual(world.events, [])
    } finally {
      await world.dispose()
    }
  })
})
