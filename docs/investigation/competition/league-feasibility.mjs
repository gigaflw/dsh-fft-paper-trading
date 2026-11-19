// 验证：同一进程内用包根导出的 PaperService/AccountRepo 起 N 本账，共享/不共享行情缓存的上游调用次数。
// 只用包根导出（import { ... } from '../../../lib/index.js'），不依赖产品代码改动。
// 用法：node league-feasibility.mjs
import { rmSync, mkdirSync, readdirSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { AccountRepo, PaperService, WeekdayTradingCalendar } from '../../../lib/index.js'

const here = dirname(fileURLToPath(import.meta.url))
const calendar = new WeekdayTradingCalendar()
// 固定时钟：2026-11-19 10:00 Asia/Shanghai = 02:00Z（连续竞价，市价单可即刻成交）
const now = () => new Date('2026-11-19T02:00:00.000Z')
const SYMBOLS = ['600519.SH', '000001.SZ']
const SETTINGS = {
  initialCashCents: 100_000_000, commissionRate: 0.00025, minCommissionCents: 500,
  stampDutyRate: 0.0005, transferFeeRate: 0.00001, enableT1: true, maxOrderNotionalCents: 0,
}

function makeUpstream() {
  const counter = { quotes: 0, bars: 0 }
  const port = {
    async quotes(symbols) {
      counter.quotes += 1
      return {
        state: 'ok',
        quotes: symbols.map(symbol => ({
          symbol, name: symbol, last: 10, prevClose: 9.9,
          marketTs: '2026-11-19T02:00:00.000Z', source: 'fake',
        })),
      }
    },
    async dailyBars() {
      counter.bars += 1
      return { state: 'ok', bars: [{ time: '2026-11-18T00:00:00.000Z', open: 9.8, high: 10, low: 9.7, close: 9.9 }] }
    },
    async minuteBars() { return { state: 'ok', bars: [] } },
    async search() { return [] },
    async marketList() { return { state: 'ok', quotes: [], page: 1 } },
  }
  return { port, counter }
}

/** 按 symbol 的 TTL 缓存包装：命中即不回上游。 */
function cachedPort(port, ttlMs) {
  const cache = new Map()
  return {
    async quotes(symbols) {
      const miss = symbols.filter(symbol => {
        const hit = cache.get(symbol)
        return hit === undefined || Date.now() - hit.asOf > ttlMs
      })
      if (miss.length > 0) {
        const result = await port.quotes(miss)
        for (const quote of result.quotes) cache.set(quote.symbol, { asOf: Date.now(), quote })
      }
      return { state: 'ok', quotes: symbols.map(symbol => cache.get(symbol)?.quote).filter(Boolean) }
    },
    dailyBars: (...args) => port.dailyBars(...args),
    minuteBars: (...args) => port.minuteBars(...args),
    search: (...args) => port.search(...args),
    marketList: (...args) => port.marketList(...args),
  }
}

async function scenario(name, { sharedCache }) {
  const home = join(here, `tmp-league-${name}`)
  rmSync(home, { recursive: true, force: true })
  mkdirSync(home, { recursive: true })
  const { port, counter } = makeUpstream()
  const accountIds = ['ai-1', 'ai-2', 'ai-3']
  const services = accountIds.map((accountId, index) => {
    // 共享缓存模式下所有 service 用同一个包装；否则每个 service 各自包装一次
    const data = sharedCache ? (index === 0 ? (servicesShared = cachedPort(port, 300_000)) : servicesShared) : cachedPort(port, 300_000)
    return new PaperService({
      repo: new AccountRepo({ home, accountId }),
      data,
      calendar,
      accountId,
      now,
      settings: SETTINGS,
    })
  })
  for (const [index, service] of services.entries()) {
    await service.account()
    await service.place({ symbol: SYMBOLS[index % SYMBOLS.length], side: 'buy', type: 'market', qty: 100 })
  }
  const after = []
  for (const service of services) {
    const account = await service.account()
    after.push({ accountId: account.accountId, cash: account.cash, positions: account.positions.length, blocked: account.blocked })
  }
  return {
    name,
    sharedCache,
    upstreamQuotes: counter.quotes,
    after,
    accountDirs: readdirSync(join(home, 'paper-trading')),
    ledgerExists: accountIds.map(id => existsSync(join(home, 'paper-trading', id, 'events.jsonl'))),
  }
}

// 共享缓存模式需要先创建包装再被各 service 复用
let servicesShared
console.log(JSON.stringify({
  shared: await scenario('shared', { sharedCache: true }),
  separate: await scenario('separate', { sharedCache: false }),
}, null, 2))
