import test from 'node:test'
import assert from 'node:assert/strict'
import { FtshareMarketData } from '../lib/data/ftshare-market-data.js'

function fakeService(calls) {
  return {
    async listTools() {
      return [
        { tool: 'ft_v4_stock_realtime_day_kline', title: '股票实时日K线' },
        { tool: 'ft_v1_stock_candlesticks', title: '股票K线' },
        { tool: 'ft_v1_search', title: '搜索' },
      ]
    },
    async call(tool, args) {
      calls.push({ tool, args })
      if (tool === 'ft_v4_stock_realtime_day_kline') {
        return {
          ok: true,
          state: 'available',
          rows: [{ symbol: args.symbols[0], items: [{ close: '10.5', ts_millis: 1_760_000_000_000 }] }],
        }
      }
      if (tool === 'ft_v1_search') {
        return {
          ok: true,
          state: 'available',
          rows: [
            { symbol: '000001.SZ', name: '平安银行' },
            { symbol: '000001.SH', name: '上证指数' },
            { symbol: 'BADCODE', name: '无效' },
          ],
        }
      }
      return {
        ok: true,
        state: 'available',
        rows: [
          { open: '10', high: '10.8', low: '9.9', close: '10.5', volume: '1000', ts_millis: 1_760_000_000_000 },
          { open: '10.5', high: '11', low: '10.4', close: '10.9', volume: '1200', ts_millis: 1_760_086_400_000 },
        ],
      }
    },
  }
}

test('ftshare adapter: one canonical id per input, grouped rows flattened', async () => {
  const calls = []
  const data = new FtshareMarketData(fakeService(calls))

  const quote = await data.quotes(['600519'])
  assert.equal(quote.state, 'ok')
  assert.equal(quote.quotes[0].symbol, '600519.SH')
  assert.equal(quote.quotes[0].last, 10.5)
  assert.equal(calls[0].args.symbols[0], '600519.SH')

  const bars = await data.dailyBars('000001', 60)
  assert.equal(bars.state, 'ok')
  assert.equal(bars.bars.length, 2)
  assert.equal(bars.bars[1].close, 10.9)
  assert.equal(calls.at(-1).tool, 'ft_v1_stock_candlesticks')
  assert.equal(calls.at(-1).args.symbol, '000001.SZ')
  assert.equal(calls.at(-1).args.interval_unit, 'day')
})

test('ftshare adapter: 000001 means 平安银行 unless the market is pinned', async () => {
  const calls = []
  const data = new FtshareMarketData(fakeService(calls))

  const quoteCalls = () => calls.filter(call => call.tool === 'ft_v4_stock_realtime_day_kline')
  const bare = await data.quotes(['000001'])
  assert.equal(bare.quotes[0].symbol, '000001.SZ')
  assert.equal(quoteCalls()[0].args.symbols[0], '000001.SZ')

  const index = await data.quotes(['000001.SH'])
  assert.equal(index.quotes[0].symbol, '000001.SH')
  assert.equal(quoteCalls()[1].args.symbols[0], '000001.SH')
})

test('ftshare adapter: search results are canonical and unknown codes are dropped', async () => {
  const calls = []
  const data = new FtshareMarketData(fakeService(calls))
  const hits = await data.search('000001', 5)
  assert.deepEqual(hits, [
    { symbol: '000001.SZ', name: '平安银行' },
    { symbol: '000001.SH', name: '上证指数' },
  ])
})

test('ftshare adapter: an unparseable code fails without calling the gateway', async () => {
  const calls = []
  const data = new FtshareMarketData(fakeService(calls))
  const quote = await data.quotes(['not-a-code'])
  assert.equal(quote.state, 'failed')
  assert.equal(quote.quotes.length, 0)
  assert.match(quote.notice, /代码格式/)
  assert.equal(calls.length, 0)
})

test('ftshare adapter: a quote recovered from the daily series is tagged as such', async () => {
  const calls = []
  const service = {
    async listTools() {
      return [
        { tool: 'ft_v4_stock_realtime_day_kline', title: '股票实时日K线' },
        { tool: 'ft_v1_stock_candlesticks', title: '股票K线' },
      ]
    },
    async call(tool, args) {
      calls.push({ tool, args })
      if (tool === 'ft_v4_stock_realtime_day_kline') {
        // No paid-tier realtime interface without a key.
        return { ok: false, state: 'denied', rows: [], notice: { code: '401', message: 'API Key 缺失' } }
      }
      return {
        ok: true,
        state: 'available',
        rows: [{ close: '9.8', ts_millis: 1_760_000_000_000 }],
      }
    },
  }
  const data = new FtshareMarketData(service)
  const quote = await data.quotes(['600519'])
  assert.equal(quote.state, 'ok')
  assert.equal(quote.quotes[0].last, 9.8)
  assert.equal(quote.quotes[0].source, 'daily-bar', 'a daily close must not pass as a live tick')
  assert.ok(calls.some(call => call.tool === 'ft_v1_stock_candlesticks'))
})

test('ftshare adapter: the free quote list is filtered into boards locally', async () => {
  const calls = []
  const rows = [
    { symbol: '600000.SH', name: '浦发银行', close: '9.5', prev_close: '9.4', ts_millis: 1_760_000_000_000 },
    { symbol: '000001.SZ', name: '平安银行', close: '11.2', prev_close: '11.3', ts_millis: 1_760_000_000_000 },
    { symbol: '688001.SH', name: '华兴源创', close: '30.1', prev_close: '30.0', ts_millis: 1_760_000_000_000 },
    { symbol: '300750.SZ', name: '宁德时代', close: '250.5', prev_close: '249.0', ts_millis: 1_760_000_000_000 },
    { symbol: '920001.BJ', name: '北交样本', close: '8.8', prev_close: '8.7', ts_millis: 1_760_000_000_000 },
    { symbol: 'BADCODE', name: '无效', close: '1' },
  ]
  const service = {
    async listTools() { return [] },
    async call(tool, args) {
      calls.push({ tool, args })
      return { ok: true, state: 'available', rows }
    },
  }
  const data = new FtshareMarketData(service)

  const all = await data.marketList({ page: 1, pageSize: 50 })
  assert.equal(all.state, 'ok')
  assert.deepEqual(all.quotes.map(quote => quote.symbol), ['600000.SH', '000001.SZ', '688001.SH', '300750.SZ', '920001.BJ'])
  assert.equal(all.quotes[0].marketTs, new Date(1_760_000_000_000).toISOString(), 'the list timestamp reaches the panel')
  assert.equal(calls[0].tool, 'ft_v1_daec_stocks')
  assert.equal(calls[0].args.filter, undefined)

  calls.length = 0
  const star = await data.marketList({ board: 'star' })
  assert.deepEqual(star.quotes.map(quote => quote.symbol), ['688001.SH'])
  assert.match(calls[0].args.filter, /688000/)

  calls.length = 0
  const main = await data.marketList({ board: 'main' })
  assert.deepEqual(main.quotes.map(quote => quote.symbol), ['600000.SH', '000001.SZ'])
  assert.match(calls[0].args.filter, /600000/)

  calls.length = 0
  const bjse = await data.marketList({ board: 'bjse' })
  assert.deepEqual(bjse.quotes.map(quote => quote.symbol), ['920001.BJ'])
  assert.equal(calls[0].args.filter, 'market_id = "BJSE"')
})

test('ftshare adapter: a board beyond the scan cap says so instead of looking empty', async () => {
  const service = {
    async listTools() { return [] },
    async call() {
      // A full page of non-STAR rows, forever: the board never fills.
      return {
        ok: true,
        state: 'available',
        rows: Array.from({ length: 500 }, (_, index) => ({ symbol: `6000${String(index).padStart(2, '0')}.SH`, name: 'x', close: '1' })),
      }
    },
  }
  const data = new FtshareMarketData(service)
  const star = await data.marketList({ board: 'star', page: 1 })
  assert.equal(star.state, 'ok')
  assert.equal(star.quotes.length, 0)
  assert.match(star.notice ?? '', /翻页有上限/)
})

test('ftshare adapter: an unreadable tool list must not hide every quote', async () => {
  // Regression: the upstream service answers `[]` (not an error) when the tool
  // list cannot be read, e.g. an expired key. Treating that as "no interface
  // exists" filtered every request locally — no upstream call, no notice, just
  // "没有行情" until the process restarted.
  const calls = []
  const service = {
    async listTools() { return [] },
    async call(tool, args) {
      calls.push({ tool, args })
      return { ok: true, state: 'available', rows: [{ close: '10.5', ts_millis: 1_760_000_000_000 }] }
    },
  }
  const data = new FtshareMarketData(service)
  const quote = await data.quotes(['600519'])
  assert.equal(quote.state, 'ok')
  assert.equal(quote.quotes[0].last, 10.5)
  assert.ok(calls.some(call => call.tool === 'ft_v4_stock_realtime_day_kline'))
})

test('ftshare adapter: funds route to the ETF bar interface, stocks do not', async () => {
  const calls = []
  const service = {
    async listTools() {
      return [
        { tool: 'ft_v4_stock_realtime_day_kline' },
        { tool: 'ft_v1_stock_candlesticks' },
        { tool: 'ft_v1_etf_candlesticks' },
      ]
    },
    async call(tool, args) {
      calls.push({ tool, args })
      const close = tool === 'ft_v1_etf_candlesticks' ? '4.129' : '10.5'
      return { ok: true, state: 'available', rows: [{ close, ts_millis: 1_760_000_000_000 }] }
    },
  }
  const data = new FtshareMarketData(service)

  const fund = await data.dailyBars('510300.SH', 20)
  assert.equal(fund.state, 'ok')
  assert.equal(fund.bars[0].close, 4.129)
  const etfCall = calls.find(call => call.tool === 'ft_v1_etf_candlesticks')
  assert.ok(etfCall, 'the ETF interface must serve a fund')
  // The ETF interface has no bar-count argument: it takes a window.
  assert.equal(etfCall.args.symbol, '510300.SH')
  assert.ok(etfCall.args.since_ts_millis < etfCall.args.until_ts_millis)
  assert.ok(!calls.some(call => call.tool === 'ft_v1_stock_candlesticks'))

  calls.length = 0
  await data.dailyBars('600519.SH', 20)
  assert.ok(calls.some(call => call.tool === 'ft_v1_stock_candlesticks'))
  assert.ok(!calls.some(call => call.tool === 'ft_v1_etf_candlesticks'))
})

test('ftshare adapter: distributions read the factor for funds and a cash amount for stocks', async () => {
  const calls = []
  const service = {
    async listTools() {
      return [{ tool: 'ft_v1_etf_adjust_factor' }, { tool: 'ft_v2_stock_dividends_effective' }]
    },
    async call(tool, args) {
      calls.push({ tool, args })
      if (tool === 'ft_v1_etf_adjust_factor') {
        return { ok: true, state: 'available', rows: [{ symbol: '510880.SH', trade_date: '20260121', adj_factor: '1.0465204278' }] }
      }
      return { ok: true, state: 'available', rows: [{ symbol: '600519.SH', ex_dividend_date: '2026-06-26', cash_dividend_ratio: '28.02423' }] }
    },
  }
  const data = new FtshareMarketData(service)

  const fund = await data.distributions(['510880.SH'], '2026-01-21')
  assert.equal(fund.state, 'ok')
  assert.deepEqual(fund.signals['510880.SH'], { factor: 1.0465204278 })

  const stock = await data.distributions(['600519.SH'], '2026-06-26')
  assert.deepEqual(stock.signals['600519.SH'], { perShare: 2.802423 })

  // The dividend interface filters on the announcement / record date, so the
  // ex-date alone returns nothing: the query must bracket it.
  const query = calls.find(call => call.tool === 'ft_v2_stock_dividends_effective')
  assert.ok(query.args.since_date < '2026-06-26', `since_date ${query.args.since_date}`)
  assert.ok(query.args.until_date >= '2026-06-26', `until_date ${query.args.until_date}`)
})

test('ftshare adapter: a factor of 1 is no distribution, and a rejected symbol is not an outage', async () => {
  const service = {
    async listTools() {
      return [{ tool: 'ft_v1_etf_adjust_factor' }, { tool: 'ft_v2_stock_dividends_effective' }]
    },
    async call(tool) {
      if (tool === 'ft_v1_etf_adjust_factor') {
        return { ok: true, state: 'available', rows: [{ symbol: '510880.SH', trade_date: '20260302', adj_factor: '1' }] }
      }
      // A LOF has no dividend record; the upstream rejects it per symbol.
      return { ok: false, state: 'failed', rows: [], notice: { code: 'UPSTREAM_REJECTED', message: 'not an A-share stock' } }
    },
  }
  const data = new FtshareMarketData(service)
  const result = await data.distributions(['510880.SH', '600519.SH'], '2026-03-02')
  assert.equal(result.state, 'ok', 'one unsupported symbol must not mark the day as unknown')
  assert.deepEqual(result.signals, {})
})

test('ftshare adapter: money-market funds accrue from adjusted NAV, not daily profit', async () => {
  const calls = []
  const service = {
    async listTools() {
      return [{ tool: 'ft_v1_fund_fund_list' }, { tool: 'ft_v1_fund_fund_net_value' }]
    },
    async call(tool, args) {
      calls.push({ tool, args })
      if (tool === 'ft_v1_fund_fund_list') {
        return { ok: true, state: 'available', rows: [{ fund_code: '511990', fund_type: '货币型' }] }
      }
      if (tool === 'ft_v1_fund_fund_net_value') {
        return {
          ok: true,
          state: 'available',
          rows: [
            { nav_date: 20261213, adjusted_unit_nav: '139.612774', daily_profit: '0' },
            { nav_date: 20261214, adjusted_unit_nav: '139.616653', daily_profit: '27.78' },
          ],
        }
      }
      throw new Error(`unexpected ${tool}`)
    },
  }
  const data = new FtshareMarketData(service)
  const result = await data.fundAccruals([{ symbol: '511990.SH', fromDate: '2026-12-13' }], '2026-12-14')
  assert.equal(result.state, 'ok')
  assert.deepEqual(result.moneyMarket, ['511990.SH'])
  const signal = result.signals['511990.SH']
  const expected = 139.616653 / 139.612774 - 1
  assert.ok(Math.abs(signal.growth - expected) < 1e-12)
  assert.equal(signal.navDate, '2026-12-14')
  const navCall = calls.find(call => call.tool === 'ft_v1_fund_fund_net_value')
  assert.equal(navCall.args.fund_code, '511990')
  assert.equal(navCall.args.end_date, 20261214)
})

test('ftshare adapter: a non-money-market fund is not queried for NAV accrual', async () => {
  const calls = []
  const service = {
    async listTools() {
      return [{ tool: 'ft_v1_fund_fund_list' }, { tool: 'ft_v1_fund_fund_net_value' }]
    },
    async call(tool, args) {
      calls.push({ tool, args })
      if (tool === 'ft_v1_fund_fund_list') {
        return { ok: true, state: 'available', rows: [{ fund_code: '511010', fund_type: '债券型' }] }
      }
      throw new Error(`unexpected ${tool}`)
    },
  }
  const data = new FtshareMarketData(service)
  const result = await data.fundAccruals([{ symbol: '511010.SH', fromDate: '2026-12-13' }], '2026-12-14')
  assert.equal(result.state, 'ok')
  assert.deepEqual(result.moneyMarket, [])
  assert.deepEqual(result.signals, {})
  assert.ok(!calls.some(call => call.tool === 'ft_v1_fund_fund_net_value'))
})

test('ftshare adapter: a failed fund NAV lookup keeps the symbol flagged and the state failed', async () => {
  const service = {
    async listTools() {
      return [{ tool: 'ft_v1_fund_fund_list' }, { tool: 'ft_v1_fund_fund_net_value' }]
    },
    async call(tool) {
      if (tool === 'ft_v1_fund_fund_list') {
        return { ok: true, state: 'available', rows: [{ fund_code: '511990', fund_type: '货币型' }] }
      }
      if (tool === 'ft_v1_fund_fund_net_value') {
        return { ok: false, state: 'failed', rows: [], notice: { code: 'UPSTREAM_UNAVAILABLE', message: 'down' } }
      }
      return { ok: true, state: 'available', rows: [] }
    },
  }
  const data = new FtshareMarketData(service)
  const result = await data.fundAccruals([{ symbol: '511990.SH', fromDate: '2026-12-13' }], '2026-12-14')
  assert.equal(result.state, 'failed')
  assert.deepEqual(result.moneyMarket, ['511990.SH'])
  assert.deepEqual(result.signals, {})
})

test('ftshare adapter: money-market classification is cached and never reads NAV', async () => {
  const calls = []
  const service = {
    async listTools() {
      return [{ tool: 'ft_v1_fund_fund_list' }, { tool: 'ft_v1_fund_fund_net_value' }]
    },
    async call(tool, args) {
      calls.push({ tool, args })
      if (tool !== 'ft_v1_fund_fund_list') throw new Error(`unexpected ${tool}`)
      if (args.fund_code === '511990') {
        return { ok: true, state: 'available', rows: [{ fund_code: '511990', fund_type: '货币型' }] }
      }
      if (args.fund_code === '511010') {
        return { ok: true, state: 'available', rows: [{ fund_code: '511010', fund_type: '债券型' }] }
      }
      throw new Error(`unexpected fund ${args.fund_code}`)
    },
  }
  const data = new FtshareMarketData(service)
  const first = await data.moneyMarketFunds(['511990.SH', '511010.SH', '600519.SH'])
  assert.equal(first.state, 'ok')
  assert.deepEqual(first.moneyMarket, ['511990.SH'])
  assert.equal(calls.length, 2, 'stocks are not fund metadata lookups')
  assert.ok(!calls.some(call => call.tool === 'ft_v1_fund_fund_net_value'))

  const again = await data.moneyMarketFunds(['511990.SH', '511010.SH'])
  assert.deepEqual(again.moneyMarket, ['511990.SH'])
  assert.equal(calls.length, 2, 'successful classification is remembered for the process')
})

test('ftshare adapter: a fund quote falls back to the ETF bar interface', async () => {
  const calls = []
  const service = {
    async listTools() {
      return [
        { tool: 'ft_v4_stock_realtime_day_kline' },
        { tool: 'ft_v1_stock_candlesticks' },
        { tool: 'ft_v1_etf_candlesticks' },
      ]
    },
    async call(tool, args) {
      calls.push({ tool, args })
      // The realtime endpoint is stock-only for funds, so it returns nothing.
      if (tool !== 'ft_v1_etf_candlesticks') return { ok: true, state: 'available', rows: [] }
      return { ok: true, state: 'available', rows: [{ close: '4.129', ts_millis: 1_760_000_000_000 }] }
    },
  }
  const data = new FtshareMarketData(service)
  const result = await data.quotes(['510300.SH'])
  assert.equal(result.state, 'ok')
  assert.equal(result.quotes[0].last, 4.129)
  assert.ok(calls.some(call => call.tool === 'ft_v1_etf_candlesticks'))
  assert.ok(!calls.some(call => call.tool === 'ft_v1_stock_candlesticks'), 'the stock K-line interface rejects funds')
})

test('adapter: lookupNames asks search for stocks and fund info for funds', async () => {
  const calls = []
  const service = {
    async listTools() {
      return [
        { tool: 'ft_v4_stock_realtime_day_kline', title: '股票实时日K线' },
        { tool: 'ft_v1_stock_candlesticks', title: '股票K线' },
        { tool: 'ft_v1_search', title: '搜索' },
      ]
    },
    async call(tool, args) {
      calls.push({ tool, args })
      if (tool === 'ft_v1_search') {
        return { ok: true, state: 'available', rows: [{ symbol: '600519.SH', name: '贵州茅台' }] }
      }
      if (tool === 'ft_v1_fund_fund_basicinfo') {
        return { ok: true, state: 'available', rows: [{ fund_code: '510300', fund_name: '沪深300ETF' }] }
      }
      return { ok: true, state: 'available', rows: [] }
    },
  }
  const data = new FtshareMarketData(service)
  const result = await data.lookupNames(['600519.SH', '510300.SH'])
  assert.equal(result.names['600519.SH'], '贵州茅台')
  assert.equal(result.names['510300.SH'], '沪深300ETF')
  assert.ok(calls.some(item => item.tool === 'ft_v1_search' && item.args.query === '600519.SH'))
  assert.ok(calls.some(item => item.tool === 'ft_v1_fund_fund_basicinfo' && item.args.fund_code === '510300'))
})
