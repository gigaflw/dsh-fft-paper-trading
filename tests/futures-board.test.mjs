import test from 'node:test'
import assert from 'node:assert/strict'
import { CachedFuturesMarketData, FUTURES_DAILY_BARS_TTL_MS } from '../lib/data/cached-futures-market-data.js'

test('shared futures cache coalesces and TTL-caches daily bars, and backs off failures briefly', async () => {
  let now = 1_000_000
  let calls = 0
  let fail = false
  const inner = {
    async dailyBars(symbol, limit) {
      calls += 1
      if (fail) return { state: 'failed', value: [], notice: 'upstream down' }
      return { state: 'ok', value: [{ symbol, date: '2026-12-28', close: 3400, volume: 100, openInterest: 200 }] }
    },
  }
  const cached = new CachedFuturesMarketData(inner, { now: () => now })
  const [a, b] = await Promise.all([cached.dailyBars('RB2705.SHFE', 60), cached.dailyBars('RB2705.SHFE', 60)])
  assert.equal(calls, 1)
  assert.deepEqual(a, b)
  assert.equal(a.value?.[0].close, 3400)
  now += FUTURES_DAILY_BARS_TTL_MS - 1
  await cached.dailyBars('RB2705.SHFE', 60)
  assert.equal(calls, 1)
  now += 2
  await cached.dailyBars('RB2705.SHFE', 60)
  assert.equal(calls, 2)
  fail = true
  now += FUTURES_DAILY_BARS_TTL_MS + 1
  const failed = await cached.dailyBars('RB2705.SHFE', 30)
  assert.equal(failed.state, 'failed')
  assert.equal(calls, 3)
  await cached.dailyBars('RB2705.SHFE', 30)
  assert.equal(calls, 3, 'failure uses a short backoff instead of hitting upstream every call')
})
