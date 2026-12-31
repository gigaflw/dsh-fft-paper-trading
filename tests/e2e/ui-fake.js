/* Fake RPC backend + mount + scenarios for the UI harness. Runs in the page. */
(function () {
  const ts = () => new Date().toISOString()
  const DEFAULT_STOCK_SETTINGS = {
    commissionRate: 0.00025, minCommissionCents: 500, stampDutyRate: 0.0005,
    transferFeeRate: 0.00001, enableT1: true, maxOrderNotionalCents: 0, cashAnnualRate: 0,
  }
  const DEFAULT_FUTURES_SETTINGS = {
    marginUplift: 0, feeMultiplier: 1, warnRiskRatio: 0.8, liquidateRiskRatio: 1,
    closeBeforeDeListDays: 3, defaultFeePerLotCents: 0,
  }
  let profileDefaults = { ...DEFAULT_STOCK_SETTINGS }
  const stockSettings = new Map()
  const stockSettingsFor = ref => {
    const key = ref === undefined || ref === '' ? 'default' : ref
    if (!stockSettings.has(key)) stockSettings.set(key, { ...DEFAULT_STOCK_SETTINGS })
    return stockSettings.get(key)
  }
  const stockAccount = {
    accountId: 'default', currency: 'CNY', initialCash: 1000000, cash: 985000,
    marketValue: 15000, equity: 1000000, pnl: 0, pnlPct: 0, todayPnl: 0, netCashFlow: 0,
    tradeDate: '2026-10-22', blocked: false,
    positions: [
      { symbol: '600519.SH', name: '贵州茅台', qty: 100, available: 100, avgCost: 1400, lastPrice: 1450.5, marketValueCents: 14505000, unrealizedPnlCents: 505000, unrealizedPnlPct: 0.036 },
      { symbol: '000001.SZ', name: '平安银行', qty: 5000, available: 0, avgCost: 11.2, lastPrice: 11.3, marketValueCents: 5650000, unrealizedPnlCents: 50000, unrealizedPnlPct: 0.0089 },
    ],
    settings: { ...DEFAULT_STOCK_SETTINGS },
  }
  // Deterministic holdings-board payload for the analysis-tab scenarios. Its
  // names, dates and P&L identities are internally consistent so every chart
  // renders real shapes without touching the backend or network.
  const stockBoardFixture = (() => {
    const dates = []
    const cursor = new Date('2026-09-23T00:00:00Z')
    while (dates.length < 22) {
      const wd = cursor.getUTCDay()
      if (wd !== 0 && wd !== 6) dates.push(cursor.toISOString().slice(0, 10))
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    }
    const initial = 21_000_000
    const equityCents = 21_705_000
    const cashCents = 3_000_000
    const holdingA = {
      symbol: '600519.SH', name: '贵州茅台', qty: 100, available: 100, avgCost: 1400, priceDecimals: 2, lastPrice: 1450.5,
      costCents: 14_000_000, marketValueCents: 14_505_000, pnlCents: 505_000, pricePnlCents: 505_000,
      unit: '股', openedAt: '2026-09-23T01:35:00.000Z', holdingDays: 30,
    }
    const holdingB = {
      symbol: '510300.SH', name: '沪深300ETF', qty: 10000, available: 10000, avgCost: 4, priceDecimals: 3, lastPrice: 4.2,
      costCents: 4_000_000, marketValueCents: 4_200_000, pnlCents: 200_000, pricePnlCents: 200_000,
      unit: '份', openedAt: '2026-09-23T01:36:00.000Z', holdingDays: 30,
    }
    for (const h of [holdingA, holdingB]) {
      h.weightPct = h.marketValueCents / equityCents
      h.priceReturnPct = h.pricePnlCents / h.costCents
      h.returnPct = h.pnlCents / h.costCents
      h.contributionPct = h.pnlCents / initial
    }
    let peak = 0
    const series = dates.map((date, i) => {
      const eq = i === 21 ? equityCents : Math.round(initial + (equityCents - initial) * i / 21 + Math.sin(i * 1.1 - 1.58) * 45_000)
      const prev = i === 0 ? eq : null
      peak = Math.max(peak, eq)
      return { date, equityCents: eq, _prev: prev, _peak: peak }
    })
    let runningPeak = initial
    for (let i = 0; i < series.length; i += 1) {
      const point = series[i]
      const prevEq = i === 0 ? initial : series[i - 1].equityCents
      point.dailyReturn = i === 0 ? 0 : point.equityCents / prevEq - 1
      point.index = point.equityCents / initial
      point.totalReturn = point.index - 1
      runningPeak = Math.max(runningPeak, point.equityCents)
      point.drawdown = runningPeak > 0 ? 1 - point.equityCents / runningPeak : 0
      delete point._prev
      delete point._peak
    }
    const benchmark = {
      symbol: '510300.SH', name: '沪深300ETF',
      points: dates.map((date, i) => ({ date, index: i === 21 ? 1.015 : 1 + 0.015 * i / 21 + Math.sin(i * 0.8) * 0.0015 })),
    }
    const weights = dates.map((date, i) => {
      const a = 0.65 + (holdingA.weightPct - 0.65) * i / 21
      const b = 0.18 + (holdingB.weightPct - 0.18) * i / 21
      return { date, weights: { '600519.SH': a, '510300.SH': b, CASH: 1 - a - b } }
    })
    const buyCents = 14_000_000 + 4_000_000
    return {
      startDate: dates[0], asOf: dates[21], days: 22, observations: 22,
      totalReturnPct: equityCents / initial - 1, annualizedReturnPct: 0.012, todayReturnPct: series[21].dailyReturn, todayPnlCents: equityCents - series[20].equityCents,
      maxDrawdownPct: Math.max(...series.map(p => p.drawdown)), currentDrawdownPct: series[21].drawdown,
      currency: 'CNY', equityCents, cashCents, investedCents: 18_000_000, netCashFlowCents: 0,
      pnlCents: 705_000, pricePnlCents: 705_000, inclusivePnlCents: 705_000, realizedPnlCents: 0, incomeCents: 0,
      receivableCents: 0, feeCents: 0, positionValueCents: 18_705_000,
      cashPct: cashCents / equityCents, positionPct: 1 - cashCents / equityCents, holdingCount: 2, topHoldingWeightPct: holdingA.weightPct,
      holdings: [holdingA, holdingB],
      series, benchmark, attribution: { items: [holdingA, holdingB].map(h => ({ symbol: h.symbol, name: h.name, pnlCents: h.pnlCents, marketValueCents: h.marketValueCents, closed: false })), otherCents: 0 },
      weightHistory: weights, symbolNames: { '600519.SH': '贵州茅台', '510300.SH': '沪深300ETF' },
      tradeDays: [{
        date: dates[0], buyCents, sellCents: 0, count: 2,
        actions: [
          { symbol: '600519.SH', name: '贵州茅台', side: 'buy', qty: 100, unit: '股', price: 1400, amountCents: 14_000_000, feesCents: 0, note: '首日建仓：消费龙头' },
          { symbol: '510300.SH', name: '沪深300ETF', side: 'buy', qty: 10000, unit: '份', price: 4, amountCents: 4_000_000, feesCents: 0, note: '首日建仓：宽基打底' },
        ],
      }],
      correlation: { available: true, symbols: ['600519.SH', '510300.SH'], names: { '600519.SH': '贵州茅台', '510300.SH': '沪深300ETF' }, matrix: [[1, 0.35], [0.35, 1]], observations: 21, requiredObservations: 20 },
    }
  })()
  const quote = { symbol: '600519.SH', name: '贵州茅台', last: 1450.5, prevClose: 1440, marketTs: ts(), source: 'fake' }
  const preview = {
    symbol: '600519.SH', side: 'buy', type: 'market', qty: 100, price: 1450.5,
    amountCents: 14505000, commissionCents: 500, stampCents: 0, transferCents: 14,
    totalFeesCents: 514, cashAfterCents: 98500000 - 14505000 - 514, availableQty: 100, maxBuyQty: 600,
    quote, warnings: [],
  }
  // Multi-account fixtures: one visible account per strategy, one archived, one
  // locked. The panel must show the visible ones only and rank the comparison
  // page by return.
  const MULTI_ACCOUNTS = [
    { id: 'default', name: '默认账户', note: '', archived: false, locked: false, equity: 1000000, pnlPct: 0, todayPnl: 0, trades: 0 },
    { id: 'acc-value', name: '价值组', note: 'DeepSeek 日频', archived: false, locked: false, equity: 1124000, pnlPct: 0.124, todayPnl: 0.0082, trades: 42 },
    { id: 'acc-momentum', name: '动量组', note: 'Claude 周频', archived: false, locked: false, equity: 1081000, pnlPct: 0.081, todayPnl: -0.0031, trades: 31 },
    { id: 'acc-reversal', name: '反转组', note: '', archived: false, locked: true, equity: 988000, pnlPct: -0.012, todayPnl: 0, trades: 12 },
    { id: 'acc-archived', name: '归档账户', note: '', archived: true, locked: false, equity: 950000, pnlPct: -0.05, todayPnl: 0, trades: 4 },
  ]
  // Human-only notes: one long text per account, replaced wholesale.
  const MULTI_NOTES = {
    default: '',
    'acc-value': '价值组策略：长期持有 600519，单日回撤超过 10% 减半仓。',
    'acc-momentum': '动量组：每周调仓，只做 20 日新高。',
  }
  const multiRow = ref => MULTI_ACCOUNTS.find(row => row.id === ref || row.name === ref)
  const multiMeta = row => ({
    id: row.id, kind: 'stock', name: row.name,
    createdAt: ts(), archived: row.archived, locked: row.locked,
  })
  const multiPoints = row => {
    let seed = row.id.length * 977 + Math.abs(Math.round(row.pnlPct * 1000)) + 7
    const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    return Array.from({ length: 12 }, (_, i) => ({
      date: `2026-11-${String(i + 2).padStart(2, '0')}`,
      equity: Math.round(1000000 * (1 + (row.pnlPct * (i + 1)) / 12) + (random() - 0.5) * 6000),
    }))
  }
  /** Per-account answers for the endpoints the panel asks for by account. */
  function multiAccountView(endpoint, payload, accountRef) {
    if (endpoint === 'settings/get') return { ...stockSettingsFor(accountRef) }
    if (endpoint === 'settings/update') {
      const current = stockSettingsFor(accountRef)
      if (payload.reset === true) Object.assign(current, DEFAULT_STOCK_SETTINGS)
      else Object.assign(current, payload.settings ?? {})
      return { ...current }
    }
    if (endpoint === 'settings/defaults/get') return { ...profileDefaults }
    if (endpoint === 'settings/defaults/update') {
      if (payload.reset === true) profileDefaults = { ...DEFAULT_STOCK_SETTINGS }
      else Object.assign(profileDefaults, payload.settings ?? {})
      return { ...profileDefaults }
    }
    if (endpoint === 'futures/settings/update') {
      if (payload.reset === true) futuresState.account.settings = { ...DEFAULT_FUTURES_SETTINGS }
      else Object.assign(futuresState.account.settings, payload.settings ?? {})
      return { ...futuresState.account.settings }
    }
    if (endpoint === 'accounts/list') {
      const includeArchived = payload.includeArchived === true
      return {
        // The real registry lists the futures ledger too; the stock picker must
        // drop it instead of offering a target that rejects every request.
        accounts: [
          ...MULTI_ACCOUNTS.filter(row => includeArchived || !row.archived).map(multiMeta),
          { id: 'futures', kind: 'futures', name: '期货账户', createdAt: ts(), archived: false, locked: false },
        ],
        defaultIds: { stock: 'default', futures: 'futures' },
        tickMs: 5000,
      }
    }
    if (endpoint === 'compare/get') {
      return {
        accounts: MULTI_ACCOUNTS.filter(row => !row.archived).map(row => ({
          id: row.id, name: row.name, locked: row.locked,
          initialCash: 1000000, equity: row.equity, pnl: row.equity - 1000000,
          pnlPct: row.pnlPct, todayPnl: row.todayPnl * 1000000,
          maxDrawdownPct: 0.082, tradeCount: row.trades, points: multiPoints(row),
        })),
      }
    }
    if (endpoint === 'accounts/create') {
      const row = {
        id: `acc-${MULTI_ACCOUNTS.length}`, name: payload.name, note: payload.note ?? '',
        archived: false, locked: false, equity: 1000000, pnlPct: 0, todayPnl: 0, trades: 0,
      }
      MULTI_ACCOUNTS.push(row)
      return multiMeta(row)
    }
    if (endpoint === 'accounts/rename' || endpoint === 'accounts/note') {
      const row = multiRow(payload.id)
      if (row === undefined) return { __error: { code: 'ACCOUNT_NOT_FOUND', message: 'no such account' } }
      if (endpoint === 'accounts/rename') row.name = payload.name
      else row.note = payload.note ?? ''
      return multiMeta(row)
    }
    if (endpoint === 'accounts/archive' || endpoint === 'accounts/unarchive' || endpoint === 'accounts/lock' || endpoint === 'accounts/unlock') {
      const row = multiRow(payload.id)
      if (row === undefined) return { __error: { code: 'ACCOUNT_NOT_FOUND', message: 'no such account' } }
      if (endpoint === 'accounts/archive') row.archived = true
      if (endpoint === 'accounts/unarchive') row.archived = false
      if (endpoint === 'accounts/lock') row.locked = true
      if (endpoint === 'accounts/unlock') row.locked = false
      return multiMeta(row)
    }
    // The default account keeps the single-account fixtures: other scenarios
    // override `account/get` through __fake.on and must still win there.
    if (endpoint === 'note/get' || endpoint === 'note/set') {
      const row = multiRow(accountRef)
      if (row === undefined) return { __error: { code: 'ACCOUNT_NOT_FOUND', message: 'no such account' } }
      if (endpoint === 'note/set') {
        if (typeof payload.text !== 'string') return { __error: { code: 'INVALID_ARGUMENT', message: '笔记内容必须是文本' } }
        MULTI_NOTES[row.id] = payload.text
      }
      const text = MULTI_NOTES[row.id] ?? ''
      return { text, bytes: new TextEncoder().encode(text).length, maxBytes: 100000, updatedAt: ts() }
    }
    if (accountRef === undefined || accountRef === '' || accountRef === 'default') return undefined
    // The futures fixtures below are still single-account; the real client now
    // stamps `futures` on every futures/* call, so let those reach them.
    if (accountRef === 'futures' && endpoint.startsWith('futures/')) return undefined
    const row = multiRow(accountRef)
    if (row === undefined) return { __error: { code: 'ACCOUNT_NOT_FOUND', message: `没有名为「${accountRef}」的账户` } }
    if (endpoint === 'account/get' || endpoint === 'account/init') {
      return {
        ...stockAccount, accountId: row.id, equity: row.equity,
        pnl: row.equity - 1000000, pnlPct: row.pnlPct, todayPnl: row.todayPnl * 1000000,
        settings: { ...stockSettingsFor(row.id) },
      }
    }
    if (endpoint === 'review/get') {
      const points = multiPoints(row)
      return {
        equityCurve: points.map(point => ({ ...point, cash: point.equity })),
        maxDrawdownPct: 0.082, tradeCount: row.trades, buyCount: row.trades, sellCount: 0,
        totalFees: 0, realizedPnl: 0, days: points.length,
      }
    }
    return undefined
  }

  const stockOrders = []
  const stockTrades = []

  // --- futures fake state ---------------------------------------------------
  const futuresContract2 = {
    symbol: 'CU2611.SHFE', name: '沪铜2611', product: 'cu', exchange: 'SHFE',
    multiplier: 5, tickSize: 10, marginRate: 0.1, deListDate: '2026-11-15',
    tradeHours: '上午9:00-11:30,下午13:30-15:00,下午21:00-23:00(夜盘)',
  }
  const futuresContract = {
    symbol: 'RB2611.SHFE', name: '螺纹钢2611', product: 'rb', exchange: 'SHFE',
    multiplier: 10, tickSize: 1, marginRate: 0.1, deListDate: '2026-11-15',
    tradeHours: '上午9:00-11:30,下午13:30-15:00',
  }
  const futuresQuote = { symbol: 'RB2611.SHFE', name: '螺纹钢2611', last: 3200, preSettlement: 3150, openInterest: 120000, volume: 500000, marketTs: ts(), tradeDate: '2026-10-22' }
  const futuresStatus = { phase: 'trading', tradeDate: '2026-10-22', canSubmit: true, canMatch: true }
  const futuresState = {
    account: { accountId: 'futures', currency: 'CNY', initialCash: 1000000, cash: 1000000, margin: 0, equity: 1000000, pnl: 0, pnlPct: 0, todayPnl: 0, netCashFlow: 0, riskRatio: 0, tradeDate: '2026-10-22', blocked: false, positions: [], settings: { ...DEFAULT_FUTURES_SETTINGS } },
    orders: [],
    trades: [],
    positions: [],
  }
  const futuresPreview = (draft) => {
    const price = window.__futuresLast ?? 3200
    const multiplier = 10
    const amountCents = Math.round(price * multiplier * draft.qty * 100)
    const marginCents = Math.round(amountCents * 0.1)
    const feesCents = 500 * draft.qty
    return {
      symbol: draft.symbol, side: draft.side, offset: draft.offset, type: draft.type, qty: draft.qty,
      price, multiplier, amountCents, marginCents, feesCents,
      cashAfterCents: futuresState.account.cash * 100 - marginCents - feesCents,
      equityAfter: futuresState.account.equity * 100,
      riskRatioAfter: (futuresState.account.margin * 100 + marginCents) / (futuresState.account.equity * 100),
      maxOpenQty: 28,
      availableCloseQty: draft.offset === 'close' ? (futuresState.positions.find(item => item.symbol === draft.symbol && item.side === draft.side)?.qty ?? 0) : 0,
      limit: { symbol: draft.symbol, upper: 3400, lower: 2900, ratio: 0.1, source: 'limit' },
      quote: { ...futuresQuote, last: price, marketTs: ts() }, session: futuresStatus, warnings: [],
    }
  }

  const handlers = {
    // The panel header reads the data-source badge on every load; without it the
    // whole account read rejects and the panel stays on its loading branch.
    // Manual name backfill: the fake account already names its positions, so the
    // panel never shows the button; an explicit call still answers cleanly.
    'market/names/fill': () => ({ asked: 0, filled: 0, missing: 0 }),
    'market/data-source': () => ({
      state: 'free',
      // A live failure is injected by the badge test to prove it never reaches the
      // banner; it stays undefined for every other scenario.
      ...(window.__dataProblem === undefined || window.__dataProblem === null ? {} : { problem: window.__dataProblem }),
    }),
    'account/get': () => ({ ...stockAccount, settings: { ...stockSettingsFor('default') } }),
    'account/export': () => ({ path: '/tmp/paper-trading/events.jsonl', exists: true, content: '{"type":"account.opened"}\n' }),
    'account/reset': () => stockAccount,
    'account/deposit': (payload) => {
      stockAccount.cash += payload.amount
      stockAccount.equity += payload.amount
      stockAccount.netCashFlow += payload.amount
      return stockAccount
    },
    'account/withdraw': (payload) => {
      if (payload.amount > stockAccount.cash) return { __error: { code: 'INSUFFICIENT_CASH', message: '可提现金不足' } }
      stockAccount.cash -= payload.amount
      stockAccount.equity -= payload.amount
      stockAccount.netCashFlow -= payload.amount
      return stockAccount
    },
    'list/orders': () => window.__pendingOrders ?? stockOrders,
    'order/cancel': (payload) => {
      window.__pendingOrders = []
      return {
        id: payload.orderId, requestId: 'r-cancel', symbol: '600519.SH', side: 'buy', type: 'limit',
        qty: 100, limitPrice: 11.4, status: 'canceled', reason: '手动撤单',
        createdAt: ts(), updatedAt: ts(),
      }
    },
    'list/trades': () => stockTrades,
    'review/get': () => ({ equityCurve: [], maxDrawdownPct: 0, tradeCount: 0, buyCount: 0, sellCount: 0, totalFees: 0, realizedPnl: 0, days: 0 }),
    // The holdings board is mocked per-scenario through window.__boardFixture; legacy
    // ticket scenarios keep it null and never open the analysis tab.
    'board/get': () => window.__boardFixture ?? stockBoardFixture,
    'futures/board/get': () => window.__futuresBoardFixture ?? null,
    'market/status': () => ({ phase: 'continuous_am', tradeDate: '2026-10-22', canSubmit: true, canMatch: true }),
    'review/daily': () => [],
    'cash/flow': () => [],
    'review/roundtrips': () => [],
    'market/bars': () => ({ state: 'ok', bars: Array.from({ length: 30 }, (_, i) => ({ time: `2026-09-${String(i % 28 + 1).padStart(2, '0')}`, open: 1400 + i, high: 1420 + i, low: 1380 + i, close: 1410 + i })) }),
    'market/quote': () => ({ state: 'ok', quotes: [{ ...quote, last: window.__quoteLast ?? quote.last, marketTs: ts() }] }),
    'market/search': query => (query === 'zzzzzz' ? [] : [{ symbol: '600519.SH', name: '贵州茅台' }]),
    'order/preview': (payload) => {
      const last = window.__quoteLast ?? quote.last
      return {
        ...preview,
        price: last,
        side: payload?.side ?? preview.side,
        type: payload?.type ?? preview.type,
        qty: payload?.qty ?? preview.qty,
        quote: { ...quote, last, marketTs: ts() },
      }
    },
    'order/place': (payload) => {
      const draft = payload.draft ?? payload
      return {
        id: 'o-1', requestId: payload.requestId ?? 'r-1', symbol: draft.symbol, side: draft.side,
        type: draft.type, qty: draft.qty, status: 'filled', fillPrice: quote.last,
        createdAt: ts(), updatedAt: ts(), filledAt: ts(),
      }
    },
    'tick': () => ({ tradeDate: '2026-10-22', filled: [], expired: [], notices: [], quotes: [] }),
    'market/list': payload => ({
      state: 'ok',
      page: payload.page ?? 1,
      quotes: [
        { symbol: '600519.SH', name: '贵州茅台', last: 1450.5, prevClose: 1430, status: 'trading' },
        { symbol: '000001.SZ', name: '平安银行', last: 11.3, prevClose: 11.4, status: 'trading' },
      ],
    }),
    'shortlist/get': () => ({ symbols: window.__shortlistSymbols ?? [] }),
    'shortlist/set': payload => {
      window.__shortlistSymbols = payload.symbols
      window.__shortlistCalls = [...(window.__shortlistCalls ?? []), payload.symbols]
      return { symbols: payload.symbols }
    },

    // --- basket -------------------------------------------------------------
    'basket/preview': (payload) => {
      const rowsInFile = String(payload.csv ?? '').split('\n').map(line => line.trim())
        .filter(line => line !== '' && !line.startsWith('#'))
      const header = rowsInFile.length > 0 && !/\d/.test(rowsInFile[0].split(',')[1] ?? '') ? 1 : 0
      if (rowsInFile.length - header > 20) {
        return { __error: { code: 'INVALID_ARGUMENT', message: `批量最多 20 只，本次 ${rowsInFile.length - header} 只` } }
      }
      const budgetCents = typeof payload.budgetCents === 'number' ? payload.budgetCents : 100000000
      const rows = [
        { symbol: '600519.SH', name: '贵州茅台', weight: 0.3, targetCents: Math.floor(budgetCents * 0.3), price: 1450.5, qty: 100, amountCents: 14505000, feesCents: 3626, actualWeight: 0.145, status: 'ok' },
        { symbol: '000001.SZ', name: '平安银行', weight: 0.2, targetCents: Math.floor(budgetCents * 0.2), price: 11.3, qty: 8800, amountCents: 9944000, feesCents: 2983, actualWeight: 0.099, status: 'ok' },
        { symbol: '300750', name: '宁德时代', weight: 0.5, targetCents: Math.floor(budgetCents * 0.5), price: 240, qty: 0, amountCents: 0, feesCents: 0, actualWeight: 0, status: 'zero_lot', warning: '一手约 24000 元' },
      ]
      const totalAmountCents = rows.reduce((sum, row) => sum + row.amountCents, 0)
      const totalFeesCents = rows.reduce((sum, row) => sum + row.feesCents, 0)
      return {
        budgetCents, cashCents: stockAccount.cash * 100, rows, issues: [], warnings: [],
        totalAmountCents, totalFeesCents,
        residualCents: budgetCents - totalAmountCents - totalFeesCents,
        cashAfterCents: stockAccount.cash * 100 - totalAmountCents - totalFeesCents,
        session: { phase: 'continuous_am', tradeDate: '2026-10-22', canSubmit: true, canMatch: true },
      }
    },
    'basket/place': (payload) => {
      window.__basketBatchIds.push(payload.batchId)
      const rows = payload.rows.map((row, index) => ({
        symbol: row.symbol,
        order: { id: `b-${index}`, requestId: `${payload.batchId}:${row.symbol}`, symbol: row.symbol, side: 'buy', type: 'market', qty: row.qty, status: 'filled', fillPrice: index === 0 ? 1450.5 : 11.3, createdAt: ts(), updatedAt: ts() },
      }))
      return { batchId: payload.batchId, rows, cashAfterCents: 81000000 }
    },

    // --- futures ------------------------------------------------------------
    'futures/account/get': () => futuresState.account,
    'futures/account/reset': () => futuresState.account,
    'futures/account/export': () => ({ path: '/tmp/futures/events.jsonl', exists: true, content: '{}' }),
    'futures/account/deposit': (payload) => {
      futuresState.account = {
        ...futuresState.account,
        cash: futuresState.account.cash + payload.amount,
        equity: futuresState.account.equity + payload.amount,
        netCashFlow: (futuresState.account.netCashFlow ?? 0) + payload.amount,
      }
      return futuresState.account
    },
    'futures/account/withdraw': (payload) => {
      if (payload.amount > futuresState.account.cash) return { __error: { code: 'INSUFFICIENT_CASH', message: '可提现金不足' } }
      futuresState.account = {
        ...futuresState.account,
        cash: futuresState.account.cash - payload.amount,
        equity: futuresState.account.equity - payload.amount,
        netCashFlow: (futuresState.account.netCashFlow ?? 0) - payload.amount,
      }
      return futuresState.account
    },
    'futures/cash/flow': () => [],
    'futures/contracts': () => ({ state: 'ok', contracts: [futuresContract, futuresContract2] }),
    'futures/quote': () => ({ state: 'ok', quotes: [{ ...futuresQuote, last: window.__futuresLast ?? futuresQuote.last, marketTs: ts() }] }),
    'futures/status': () => futuresStatus,
    'futures/preview': draft => futuresPreview(draft),
    'futures/order': (payload) => {
      const draft = payload.draft
      const order = {
        id: 'f-1', requestId: payload.requestId, symbol: draft.symbol, name: futuresContract.name,
        side: draft.side, offset: draft.offset, type: draft.type, qty: draft.qty,
        status: 'filled', createdAt: ts(), updatedAt: ts(), filledAt: ts(), fillPrice: 3200,
        marginCents: 320000, feesCents: 500,
      }
      futuresState.orders = [order]
      futuresState.trades = [{ id: 't-1', orderId: order.id, symbol: draft.symbol, side: draft.side, offset: draft.offset, price: 3200, qty: draft.qty, multiplier: 10, amountCents: 3200000, feesCents: 500, ts: ts(), tradeDate: '2026-10-22' }]
      if (draft.offset === 'open') {
        futuresState.positions = [{ symbol: draft.symbol, name: futuresContract.name, side: draft.side, qty: draft.qty, todayQty: draft.qty, avgPrice: 3200, lastPrice: 3200, multiplier: 10, marketValueCents: 3200000, marginCents: 320000, marginRate: 0.1, unrealizedPnlCents: 0, unrealizedPnlPct: 0, deListDate: '2026-11-15' }]
        futuresState.account = { ...futuresState.account, cash: 996500, margin: 320000, equity: 1000000, riskRatio: 0.32, positions: futuresState.positions }
      } else {
        futuresState.positions = []
        futuresState.account = { ...futuresState.account, cash: 1000000, margin: 0, equity: 1000000, riskRatio: 0 }
      }
      return order
    },
    'futures/cancel': (payload) => ({ id: payload.orderId, requestId: 'r', symbol: 'RB2611.SHFE', side: 'long', offset: 'open', type: 'limit', qty: 1, status: 'canceled', createdAt: ts(), updatedAt: ts() }),
    'futures/positions': () => futuresState.positions,
    'futures/orders': () => futuresState.orders,
    'futures/trades': () => futuresState.trades,
    'futures/review': () => ({ equityCurve: [], maxDrawdownPct: 0, tradeCount: futuresState.trades.length, openCount: 0, closeCount: 0, winCount: 0, lossCount: 0, totalFees: 500, realizedPnl: 0, byProduct: [{ product: 'rb', tradeCount: 1, realizedPnl: 0 }] }),
    'futures/tick': () => ({ tradeDate: '2026-10-22', filled: [], expired: [], notices: [] }),
  }

  window.__baseStockAccount = stockAccount
  window.__calls = []
  window.__basketBatchIds = []
  window.__fake = {
    on(endpoint, fn) { handlers[endpoint] = fn },
    state: futuresState,
    counts: () => window.__calls.reduce((acc, key) => (acc[key] = (acc[key] || 0) + 1, acc), {}),
  }
  window.fetch = async (url, init) => {
    const body = JSON.parse(init && init.body ? init.body : '{}')
    const endpoint = body.endpoint
    window.__calls.push(endpoint)
    // Account fixtures answer before the single-account handler map: these
    // endpoints (registry, comparison, per-account snapshots) have no legacy
    // counterpart to fall back to.
    const override = multiAccountView(endpoint, body.payload ?? {}, body.account)
    if (override !== undefined) {
      if (override.__error) {
        return new Response(JSON.stringify({ ok: false, error: override.__error }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return new Response(JSON.stringify({ ok: true, value: override }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const handler = handlers[endpoint]
    if (!handler) {
      return new Response(JSON.stringify({ ok: false, error: { code: 'INVALID_ARGUMENT', message: 'fake: ' + endpoint } }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    const resolved = await handler(body.payload ?? {})
    if (resolved && resolved.__error) {
      return new Response(JSON.stringify({ ok: false, error: resolved.__error }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return new Response(JSON.stringify({ ok: true, value: resolved }), { status: 200, headers: { 'content-type': 'application/json' } })
  }

  // --- e2e helpers ----------------------------------------------------------
  window.__e2e = window.__e2e || {}
  window.__e2e.visible = el => {
    const rect = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none'
  }
  window.__e2e.byText = text => [...document.querySelectorAll('button,a,[role=tab],[role=button],td,th,label,span,div')]
    .filter(el => (el.children.length === 0 || ['BUTTON', 'A'].includes(el.tagName)))
    .filter(el => (el.textContent || '').trim() === text && window.__e2e.visible(el))
  window.__e2e.click = el => {
    const rect = el.getBoundingClientRect()
    const opts = { bubbles: true, cancelable: true, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2, view: window }
    el.dispatchEvent(new PointerEvent('pointerdown', opts))
    el.dispatchEvent(new MouseEvent('mousedown', opts))
    el.dispatchEvent(new PointerEvent('pointerup', opts))
    el.dispatchEvent(new MouseEvent('mouseup', opts))
    el.dispatchEvent(new MouseEvent('click', opts))
  }
  window.__e2e.setInput = (input, value) => {
    const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }
  window.__e2e.wait = async (fn, timeout = 4000) => {
    const started = Date.now()
    while (Date.now() - started < timeout) {
      const value = fn()
      if (value) return value
      await new Promise(done => setTimeout(done, 50))
    }
    return null
  }
  window.__e2e.text = selector => document.querySelector(selector)?.innerText ?? ''

  // --- scenarios ------------------------------------------------------------
  window.__scenario = async name => {
    const e2e = window.__e2e
    const result = { name }
    // Product default is the holdings board. Legacy ticket/review scenarios were
    // written against a trade-first shell, so they enter the trade tab explicitly.
    if (!name.startsWith('board') && !name.startsWith('multi') && name !== 'shortlist-concurrent') {
      await e2e.wait(() => document.querySelector('.pt-tabs'), 4000)
      const trade = [...document.querySelectorAll('.pt-tab')].find(el => el.textContent.trim() === '交易')
      if (trade && trade.getAttribute('data-active') !== 'true') e2e.click(trade)
      await new Promise(done => setTimeout(done, 120))
    }
    if (name === 'multi') {
      // 1) The picker shows the selected account and lists the visible ones.
      await e2e.wait(() => document.querySelector('.pt-account-btn'))
      result.label = e2e.text('.pt-account-btn').replace(/\n/g, ' ')
      e2e.click(document.querySelector('.pt-account-btn'))
      await e2e.wait(() => document.querySelector('.pt-account-menu'))
      result.menu = [...document.querySelectorAll('.pt-account-item')].map(el => el.innerText.replace(/\n/g, ' '))
      result.selectable = [...document.querySelectorAll('.pt-account-item:not([data-archived])')].map(el => el.innerText.replace(/\n/g, ' '))
      result.archivedNames = [...document.querySelectorAll('.pt-account-row[data-archived="true"]')].map(el => el.innerText.replace(/\n/g, ' '))
      result.showsArchived = result.archivedNames.some(text => text.includes('归档账户'))
      result.archivedSelectable = result.selectable.some(text => text.includes('归档账户'))
      // 2) Switching reloads the other ledger.
      const target = [...document.querySelectorAll('.pt-account-item')].find(el => el.innerText.includes('价值组'))
      e2e.click(target)
      await e2e.wait(() => e2e.text('.pt-account-btn').includes('价值组'))
      await e2e.wait(() => [...document.querySelectorAll('.pt-stat-value')].some(el => el.textContent.includes('1,124,000')))
      result.switched = e2e.text('.pt-account-btn').replace(/\n/g, ' ')
      result.switchedEquity = [...document.querySelectorAll('.pt-stat-value')].map(el => el.textContent.trim())
      // 3) The comparison tab ranks by return and draws the curves.
      const compareTab = [...document.querySelectorAll('.pt-tab')].find(el => el.textContent.trim() === '对比')
      e2e.click(compareTab)
      await e2e.wait(() => document.querySelector('.pt-compare-table') || e2e.text('.pt-tab-body').includes('至少两个账户'))
      result.rows = [...document.querySelectorAll('.pt-compare-table tbody tr')].map(el => el.innerText.replace(/\n/g, ' '))
      result.hasChart = Boolean(document.querySelector('.pt-compare svg.pt-chart'))
      result.legend = e2e.text('.pt-compare-legend').replace(/\n/g, ' ')
      // Clicking a header switches the ranking (default: return descending).
      const dealHeader = [...document.querySelectorAll('.pt-compare-table th')].find(el => el.textContent.includes('成交'))
      e2e.click(dealHeader)
      e2e.click(dealHeader)
      await e2e.wait(() => document.querySelectorAll('.pt-compare-table tbody tr')[0]?.innerText.includes('默认账户'))
      result.sortAsc = document.querySelectorAll('.pt-compare-table tbody tr')[0].innerText.replace(/\n/g, ' ')
      return result
    }
    if (name === 'multi-notes') {
      // Continues from the previous scenario: 价值组 is selected.
      const notesTab = [...document.querySelectorAll('.pt-tab')].find(el => el.textContent.trim() === '笔记')
      e2e.click(notesTab)
      await e2e.wait(() => document.querySelector('.pt-notes-input'))
      result.noteBefore = document.querySelector('.pt-notes-input').value
      e2e.setInput(document.querySelector('.pt-notes-input'), '编辑后的策略笔记：做多银行，半年不动。')
      await e2e.wait(() => e2e.text('.pt-notes').includes('已保存'), 8000)
      result.noteStatus = e2e.text('.pt-notes').replace(/\n/g, ' ')
      result.noteAfter = document.querySelector('.pt-notes-input').value
      return result
    }
    if (name === 'multi-create') {
      // The picker's create form is the only entry to multi-account: it used to
      // read a removed `note` field and throw before creating anything.
      e2e.click(document.querySelector('.pt-account-btn'))
      await e2e.wait(() => document.querySelector('.pt-account-menu'))
      e2e.click([...document.querySelectorAll('.pt-account-action')].find(el => el.textContent.includes('新建')))
      await e2e.wait(() => document.querySelector('.pt-cash input.pt-input'))
      const nameInput = document.querySelector('.pt-cash input.pt-input')
      e2e.setInput(nameInput, '新账户')
      e2e.click([...document.querySelectorAll('.pt-cash .pt-btn')].find(el => el.textContent.trim() === '新建'))
      await e2e.wait(() => e2e.text('.pt-account-btn').includes('新账户'), 8000)
      await e2e.wait(() => e2e.text('.pt-stat-value').includes('1,000,000'))
      result.created = e2e.text('.pt-account-btn').replace(/\n/g, ' ')
      // Back to the default account: it must offer no archive action (the
      // registry rejects archiving it, and the picker would otherwise strand the panel).
      e2e.click(document.querySelector('.pt-account-btn'))
      await e2e.wait(() => document.querySelector('.pt-account-menu'))
      e2e.click([...document.querySelectorAll('.pt-account-item')].find(el => el.innerText.includes('默认账户')))
      await e2e.wait(() => e2e.text('.pt-account-btn').includes('默认账户'))
      e2e.click(document.querySelector('.pt-account-btn'))
      await e2e.wait(() => document.querySelector('.pt-account-menu'))
      result.menu = [...document.querySelectorAll('.pt-account-item')].map(el => el.innerText.replace(/\n/g, ' '))
      result.hasArchive = [...document.querySelectorAll('.pt-account-action')].some(el => el.textContent.includes('归档账户'))
      e2e.click(document.querySelector('.pt-account-btn'))
      await e2e.wait(() => !document.querySelector('.pt-account-menu'))
      return result
    }
    if (name === 'multi-archive') {
      // Select 新账户 (created by the previous scenario) and archive it: it must
      // leave the selectable list, appear under 已归档, and restore on click.
      await e2e.wait(() => document.querySelector('.pt-account-btn'))
      e2e.click(document.querySelector('.pt-account-btn'))
      await e2e.wait(() => document.querySelector('.pt-account-menu'))
      e2e.click([...document.querySelectorAll('.pt-account-item:not([data-archived])')].find(el => el.innerText.includes('新账户')))
      await e2e.wait(() => e2e.text('.pt-account-btn').includes('新账户'))
      e2e.click(document.querySelector('.pt-account-btn'))
      await e2e.wait(() => document.querySelector('.pt-account-menu'))
      e2e.click([...document.querySelectorAll('.pt-account-action')].find(el => el.textContent.includes('归档账户')))
      // Archiving the selected account moves the panel to another one.
      await e2e.wait(() => !e2e.text('.pt-account-btn').includes('新账户'), 8000)
      result.movedTo = e2e.text('.pt-account-btn').replace(/\n/g, ' ')
      e2e.click(document.querySelector('.pt-account-btn'))
      await e2e.wait(() => document.querySelector('.pt-account-menu'))
      result.selectable = [...document.querySelectorAll('.pt-account-item:not([data-archived])')].map(el => el.innerText.replace(/\n/g, ' '))
      result.archivedNames = [...document.querySelectorAll('.pt-account-row[data-archived="true"]')].map(el => el.innerText.replace(/\n/g, ' '))
      const restoreRow = [...document.querySelectorAll('.pt-account-row[data-archived="true"]')].find(el => el.innerText.includes('新账户'))
      e2e.click(restoreRow?.querySelector('.pt-account-restore'))
      // Restoring returns the account to the list; it deliberately does not
      // switch the panel (the notice says "已回到账户列表").
      result.restoreNotice = await e2e.wait(() => {
        const text = document.querySelector('.pt-inner')?.innerText ?? ''
        return text.includes('已恢复归档') ? text : null
      }, 4000)
      if (document.querySelector('.pt-account-menu') === null) {
        e2e.click(document.querySelector('.pt-account-btn'))
      }
      await e2e.wait(() => document.querySelector('.pt-account-menu'))
      // The list re-renders after the restore; wait for the row instead of
      // reading it in the same frame as the menu.
      const restoredRow = await e2e.wait(
        () => [...document.querySelectorAll('.pt-account-item')].find(el => el.innerText.includes('新账户')),
        4000,
      )
      result.restoredVisible = restoredRow !== null
      const defaultItem = await e2e.wait(
        () => [...document.querySelectorAll('.pt-account-item')].find(el => el.innerText.includes('默认账户')),
        4000,
      )
      e2e.click(defaultItem)
      await e2e.wait(() => e2e.text('.pt-account-btn').includes('默认账户'))
      return result
    }
    if (name === 'multi-restore') {
      // The notes tab is open: switching accounts must swap the note text.
      e2e.click(document.querySelector('.pt-account-btn'))
      await e2e.wait(() => document.querySelector('.pt-account-menu'))
      const back = [...document.querySelectorAll('.pt-account-item')].find(el => el.innerText.includes('默认账户'))
      e2e.click(back)
      await e2e.wait(() => e2e.text('.pt-stat-value').includes('1,000,000'))
      await e2e.wait(() => document.querySelector('.pt-notes-input')?.value === '', 4000)
      result.noteAfterSwitch = document.querySelector('.pt-notes-input')?.value ?? null
      // Later scenarios assume the legacy single account and the trade tab.
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(el => el.textContent.trim() === '交易')
      e2e.click(tradeTab)
      await e2e.wait(() => document.querySelector('.pt-ticket-form input.pt-input'))
      result.restored = e2e.text('.pt-account-btn').replace(/\n/g, ' ')
      return result
    }
    if (name === 'board') {
      window.__autoTrade = false
      const sleep = ms => new Promise(done => setTimeout(done, ms))
      const cards = (selector) => [...document.querySelectorAll(selector)].map(card => card.dataset.cardId)
      const leftCards = () => cards('.pb-left .pb-card')
      const rightCards = () => cards('.pb-feed-scroll .pb-card')
      const click = async selector => { const el = document.querySelector(selector); if (!el) throw new Error('missing ' + selector); e2e.click(el); await sleep(160) }
      const place = async (id, place) => { await click(`.pb-drawer button[data-place="${place}"][data-id="${id}"]`) }
      await e2e.wait(() => document.querySelector('.pt-board .pb-card'), 6000)
      await sleep(250)
      result.activeTab = document.querySelector('.pt-tab[data-active="true"]')?.innerText.trim() ?? null
      result.headers = [...document.querySelectorAll('.pb-hold-table th')].map(th => th.innerText.replace(/\s+/g, ' ').trim())
      result.rows = [...document.querySelectorAll('.pb-hold-table tbody tr')].map(tr => [...tr.querySelectorAll('td')].map(td => td.innerText.replace(/\s+/g, ' ').trim()))
      result.footer = e2e.text('.pb-hold-foot').replace(/\s+/g, ' ').trim()
      result.note = e2e.text('.pb-hold-note')
      result.leftCards = leftCards()
      result.rightCards = rightCards()
      result.toolbarButtons = [...document.querySelectorAll('.pb-right-inner > .pb-toolbar button')].map(b => b.innerText.trim())
      result.rightText = e2e.text('.pb-right')
      result.leftHasAddHint = /给左栏|加图|加载/.test(document.querySelector('.pb-left')?.innerText ?? '')
      result.noChartErrors = document.querySelectorAll('.pb-chart-error').length === 0
      result.defaultText = e2e.text('.pt-board')
      result.openLibBackground = getComputedStyle(document.querySelector('.pb-toolbar .pb-openlib')).backgroundColor
      result.holdUpColors = [...document.querySelectorAll('.pb-hold-table .pb-hold-val.pt-up, .pb-hold-table .pb-hold-sub.pt-up')].map(el => ({ text: el.innerText.trim(), color: getComputedStyle(el).color }))
      result.holdInkColor = getComputedStyle(document.querySelector('.pb-hold-table .pb-hold-cost')).color
      result.calendarLegendMarks = [...document.querySelectorAll('[data-card-id="return-activity-calendar"] .cal2-legend .cal2-mark')].map(el => el.innerText.trim())
      result.calendarCellMarks = [...document.querySelectorAll('[data-card-id="return-activity-calendar"] .cal2-cell .cal2-mark')].map(el => el.innerText.trim())
      result.calendarNote = e2e.text('[data-card-id="return-activity-calendar"] .pb-note')
      const contributionRects = [...document.querySelectorAll('[data-card-id="holding-contribution-waterfall"] svg g > rect')]
      result.contributionTotalBar = contributionRects.length > 1 ? { fill: contributionRects.at(-1).getAttribute('fill'), width: Number(contributionRects.at(-1).getAttribute('width')), firstWidth: Number(contributionRects[0].getAttribute('width')), firstFill: contributionRects[0].getAttribute('fill') } : null
      // Calendar: weekday labels share the same square row slots as date cells; prior months stay grey and uncounted.
      const calRoot = document.querySelector('[data-card-id="return-activity-calendar"]')
      const firstWeek = calRoot.querySelector('.cal2-week:not(.cal2-weekdays)')
      const wds = [...calRoot.querySelectorAll('.cal2-weekdays .cal2-wd')]
      const firstCells = [...firstWeek.querySelectorAll('.cal2-cell')]
      result.calendarRowDeltas = wds.map((wd, i) => {
        const a = wd.getBoundingClientRect(), b = firstCells[i].getBoundingClientRect()
        return Math.abs((a.top + a.height / 2) - (b.top + b.height / 2))
      })
      result.calendarMonths = [...calRoot.querySelectorAll('.cal2-month')].map(el => el.innerText.trim()).filter(Boolean)
      result.calendarNoRecordCount = calRoot.querySelectorAll('.cal2-cell.no-record').length
      result.calendarFutureCount = calRoot.querySelectorAll('.cal2-cell.empty').length
      // Hover layer: custom tooltips replace native title; line charts also drive a crosshair.
      const tipState = () => { const tip = document.querySelector('.pb-tooltip'); return { on: tip?.classList.contains('is-on') ?? false, text: tip?.innerText ?? '' } }
      const hoverAt = async (selector, index = 0) => {
        const list = [...document.querySelectorAll(selector)]
        const el = index < 0 ? list.at(index) : list[index]
        if (!el) throw new Error('missing hover target ' + selector + ' #' + index)
        window.__lastHoverEl = el
        const rect = el.getBoundingClientRect()
        const opts = { bubbles: true, cancelable: true, view: window, clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }
        el.dispatchEvent(new MouseEvent('mouseover', opts))
        el.dispatchEvent(new MouseEvent('mousemove', opts))
        await sleep(70)
        return tipState()
      }
      const leaveLastHover = async () => {
        const el = window.__lastHoverEl
        if (el) el.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, cancelable: true, view: window, relatedTarget: document.body }))
        await sleep(50)
        return tipState()
      }
      result.rowTip = await hoverAt('.pb-hold-table tbody tr[data-tip]', 0)
      result.rowTipHidden = await leaveLastHover()
      result.currentDrawdownTip = await hoverAt('[data-card-id="performance-curve"] .pb-chips .pb-chip-info', 2)
      result.maxDrawdownTip = await hoverAt('[data-card-id="performance-curve"] .pb-chips .pb-chip-info', 1)
      result.perfHitTip = await hoverAt('[data-card-id="performance-curve"] .pb-hit', 4)
      const perfLine = document.querySelector('[data-card-id="performance-curve"] .pb-crosshair')
      result.perfCrosshair = { x: perfLine?.getAttribute('x1') ?? null, opacity: perfLine?.style.opacity ?? null }
      await leaveLastHover()
      result.perfCrosshairAfterLeave = perfLine?.style.opacity ?? null
      const focusHit = document.querySelector('[data-card-id="performance-curve"] .pb-hit')
      focusHit.focus()
      await sleep(80)
      result.perfFocusTip = tipState()
      result.perfFocusCrosshair = { x: perfLine?.getAttribute('x1') ?? null, opacity: perfLine?.style.opacity ?? null }
      focusHit.blur()
      await sleep(50)
      result.calendarTradeTip = await hoverAt('[data-card-id="return-activity-calendar"] .cal2-cell.has-event', 0)
      result.calendarGrayTip = await hoverAt('[data-card-id="return-activity-calendar"] .cal2-cell.no-record', 0)
      result.totalContributionTip = await hoverAt('[data-card-id="holding-contribution-waterfall"] g[data-tip]', -1)
      await leaveLastHover()
      // Open the library: exactly nine curated charts; each row has a drawn concept thumb and the tri-state segmented control.
      await click('[data-action="open-drawer"]')
      await sleep(180)
      result.libRows = [...document.querySelectorAll('.pb-lib-item')].map(item => ({
        title: item.querySelector('.pb-lib-title')?.innerText.trim(),
        thumb: Boolean(item.querySelector('.pb-lib-thumb svg')),
        description: item.querySelector('.pb-lib-desc')?.innerText.trim() ?? null,
        oldQuestion: Boolean(item.querySelector('.pb-lib-q')),
        buttons: [...item.querySelectorAll('.pb-place button')].map(b => ({ place: b.dataset.place, text: b.innerText.trim(), active: b.classList.contains('active') })),
      }))
      result.libFoot = e2e.text('.pb-lib-foot').replace(/\s+/g, ' ').trim()
      result.drawerText = e2e.text('.pb-drawer')
      // Add a hidden chart to the right: moves, no duplicate, right feed scrolls to it.
      await place('decision-nav', 'right')
      result.rightAfterAdd = rightCards()
      result.rightScrollAfterAdd = document.querySelector('.pb-feed-scroll')?.scrollTop ?? 0
      await place('decision-nav', 'right')
      result.rightAfterSameSide = rightCards()
      // Put one chart on the left, then move it to the right with the card control.
      // The left rail must return to holdings-only with no empty state or add hint.
      await place('treemap', 'left')
      result.leftBeforeMove = leftCards()
      result.rightBeforeMove = rightCards()
      await click('[data-action="close-drawer"]')
      await click('.pb-card[data-card-id="treemap"] [data-action="move"]')
      result.leftAfterMove = leftCards()
      result.rightAfterMove = rightCards()
      result.leftAfterMoveText = e2e.text('.pb-left')
      // Hide one via card control, then bring it back from the library to the left.
      await click('.pb-card[data-card-id="decision-nav"] [data-action="hide"]')
      result.rightAfterHideOne = rightCards()
      await click('[data-action="open-drawer"]')
      await place('decision-nav', 'left')
      result.leftAfterPlace = leftCards()
      result.rightAfterPlace = rightCards()
      // Search narrows rows; filters report enabled/hidden counts; clearing restores.
      const search = document.querySelector('[data-lib-search]')
      e2e.setInput(search, '相关性')
      await sleep(140)
      result.searchRows = [...document.querySelectorAll('.pb-lib-item')].map(item => item.querySelector('.pb-lib-title')?.innerText.trim())
      e2e.setInput(document.querySelector('[data-lib-search]'), '')
      await sleep(140)
      await click('[data-lib-filter="on"]')
      result.filterOnRows = document.querySelectorAll('.pb-lib-item').length
      await click('[data-lib-filter="off"]')
      result.filterOffRows = document.querySelectorAll('.pb-lib-item').length
      await click('[data-lib-filter="all"]')
      // Hide everything: left keeps only the holdings list, right keeps its single open-library empty state.
      await click('[data-action="hide-all"]')
      result.leftAfterHideAll = leftCards()
      result.rightAfterHideAll = rightCards()
      result.leftAfterHideAllText = e2e.text('.pb-left')
      result.rightAfterHideAllText = e2e.text('.pb-right')
      result.libFootAfterHideAll = e2e.text('.pb-lib-foot').replace(/\s+/g, ' ').trim()
      result.emptyStateStillHasHoldings = document.querySelectorAll('.pb-left .pb-hold-table tbody tr').length === 3
      // Build a persisted layout: histogram right, decision-point NAV right, treemap left.
      await place('daily-histogram', 'right')
      await place('decision-nav', 'right')
      await place('treemap', 'left')
      await click('[data-action="close-drawer"]')
      result.layoutBeforeSort = { left: leftCards(), right: rightCards() }
      // Explicit in-column reorder only: move histogram down, then back up.
      await click('.pb-card[data-card-id="daily-histogram"] [data-action="down"]')
      result.rightAfterDown = rightCards()
      await click('.pb-card[data-card-id="daily-histogram"] [data-action="up"]')
      result.rightAfterDownAgain = rightCards()
      // Splitter drag with real PointerEvents, then double-click back to 6:4.
      const body = document.querySelector('.pb-body')
      let splitter = document.querySelector('.pb-splitter')
      const rect = splitter.getBoundingClientRect()
      const startX = rect.left + rect.width / 2
      splitter.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: startX }))
      window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: startX - 120 }))
      window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: startX - 120 }))
      await sleep(220)
      result.draggedVar = document.querySelector('.pb-body').style.getPropertyValue('--split')
      result.draggedSaved = JSON.parse(localStorage.getItem('ft-paper-trading.board.v2.default') || '{}').split ?? null
      splitter = document.querySelector('.pb-splitter')
      splitter.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      await sleep(220)
      result.resetVar = document.querySelector('.pb-body').style.getPropertyValue('--split')
      result.resetSaved = JSON.parse(localStorage.getItem('ft-paper-trading.board.v2.default') || '{}').split ?? null
      // Keyboard arrow widens the rail toward the arrow direction: ArrowRight increases the left share.
      const keySplitter = document.querySelector('.pb-splitter')
      keySplitter.focus()
      keySplitter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      await sleep(160)
      result.keyboardVar = document.querySelector('.pb-body').style.getPropertyValue('--split')
      result.keyboardAria = document.querySelector('.pb-splitter')?.getAttribute('aria-valuenow') ?? null
      result.keyboardFocusRetained = document.activeElement === document.querySelector('.pb-splitter')
      document.querySelector('.pb-splitter').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      await sleep(160)
      // A remount (same account, same localStorage) restores placements and split.
      window.__remount('fresh')
      await e2e.wait(() => document.querySelector('.pt-board .pb-card'), 5000)
      await sleep(300)
      result.persistedLeft = leftCards()
      result.persistedRight = rightCards()
      result.persistedSplit = document.querySelector('.pb-body')?.style.getPropertyValue('--split') ?? null
      result.persistedTab = document.querySelector('.pt-tab[data-active="true"]')?.innerText.trim() ?? null
      localStorage.removeItem('ft-paper-trading.board.v2.default')
      window.__autoTrade = true
      return result
    }
    if (name === 'board-charts') {
      window.__autoTrade = false
      const sleep = ms => new Promise(done => setTimeout(done, ms))
      const click = async selector => { const el = document.querySelector(selector); if (!el) throw new Error('missing ' + selector); e2e.click(el); await sleep(140) }
      localStorage.removeItem('ft-paper-trading.board.v2.default')
      window.__remount('fresh')
      await e2e.wait(() => document.querySelector('.pt-board .pb-card'), 6000)
      await sleep(260)
      await click('[data-action="open-drawer"]')
      const plan = [['treemap', 'left'], ['daily-histogram', 'left'], ['decision-nav', 'right'], ['decision-timeline', 'right'], ['weight-drift', 'left'], ['correlation-matrix', 'left']]
      for (const [id, place] of plan) await click(`.pb-drawer button[data-place="${place}"][data-id="${id}"]`)
      await click('[data-action="close-drawer"]')
      await sleep(200)
      result.left = [...document.querySelectorAll('.pb-left .pb-card')].map(card => card.dataset.cardId)
      result.right = [...document.querySelectorAll('.pb-feed-scroll .pb-card')].map(card => card.dataset.cardId)
      result.chartCount = result.left.length + result.right.length
      result.errors = [...document.querySelectorAll('.pb-chart-error')].map(el => el.innerText)
      result.chartSvgCount = document.querySelectorAll('.pt-board .pb-card svg').length
      result.hasCorrelationCells = ['1.00', '0.35'].every(text => [...document.querySelectorAll('.pb-card[data-card-id="correlation-matrix"] svg text')].some(node => node.textContent.trim() === text))
      result.timelineText = e2e.text('.pb-feed-scroll [data-card-id="decision-timeline"]')
      result.weightLegend = e2e.text('.pb-left [data-card-id="weight-drift"] .pb-legend')
      const tipState2 = () => { const tip = document.querySelector('.pb-tooltip'); return { on: tip?.classList.contains('is-on') ?? false, text: tip?.innerText ?? '' } }
      const hoverAt2 = async (selector, index = 0) => {
        const list = [...document.querySelectorAll(selector)]
        const el = index < 0 ? list.at(index) : list[index]
        if (!el) throw new Error('missing hover target ' + selector + ' #' + index)
        const r = el.getBoundingClientRect()
        const opts = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }
        el.dispatchEvent(new MouseEvent('mouseover', opts))
        el.dispatchEvent(new MouseEvent('mousemove', opts))
        await sleep(70)
        return tipState2()
      }
      result.weightTip = await hoverAt2('.pb-left [data-card-id="weight-drift"] .pb-hit', 10)
      const weightLine = document.querySelector('.pb-left [data-card-id="weight-drift"] .pb-crosshair')
      result.weightCrosshair = { x: weightLine?.getAttribute('x1') ?? null, opacity: weightLine?.style.opacity ?? null }
      result.decisionTip = await hoverAt2('.pb-feed-scroll [data-card-id="decision-nav"] .pb-hit', 0)
      const decisionLine = document.querySelector('.pb-feed-scroll [data-card-id="decision-nav"] .pb-crosshair')
      result.decisionCrosshair = { x: decisionLine?.getAttribute('x1') ?? null, opacity: decisionLine?.style.opacity ?? null }
      result.treemapTip = await hoverAt2('.pb-left [data-card-id="treemap"] g[data-tip]', 0)
      result.histogramTip = await hoverAt2('.pb-left [data-card-id="daily-histogram"] rect[data-tip]', 0)
      result.correlationTip = await hoverAt2('.pb-left [data-card-id="correlation-matrix"] g[data-tip]', 1)
      result.timelineTip = await hoverAt2('.pb-feed-scroll [data-card-id="decision-timeline"] .tl-card', 0)
      result.emptyRightHasLibrary = Boolean(document.querySelector('.pb-empty-right [data-action="open-drawer"]'))
      localStorage.removeItem('ft-paper-trading.board.v2.default')
      window.__autoTrade = true
      return result
    }
    if (name === 'board-isolated') {
      window.__autoTrade = false
      const sleep = ms => new Promise(done => setTimeout(done, ms))
      const healthy = () => window.__boardFixture ?? stockBoardFixture
      let boardCalls = 0
      window.__fake.on('board/get', () => { boardCalls += 1; return { __error: { code: 'INTERNAL', message: '看板生成失败' } } })
      localStorage.removeItem('ft-paper-trading.board.v2.default')
      window.__remount('fresh')
      await e2e.wait(() => [...document.querySelectorAll('.pt-stat-value')].some(el => el.textContent.includes('1,000,000')), 5000)
      await e2e.wait(() => e2e.text('.pt-error').includes('看板生成失败'), 4000)
      result.coreLoadedWithBoardError = [...document.querySelectorAll('.pt-stat-value')].some(el => el.textContent.includes('1,000,000'))
      result.errorText = e2e.text('.pt-error')
      result.callsOnAnalysis = boardCalls
      const trade = [...document.querySelectorAll('.pt-tab')].find(el => el.textContent.trim() === '交易')
      e2e.click(trade)
      await e2e.wait(() => document.querySelector('.pt-ticket-form input.pt-input'), 5000)
      await sleep(200)
      const beforeRefresh = boardCalls
      const refresh = [...document.querySelectorAll('.pt-head button')].find(el => el.innerText.trim() === '刷新')
      e2e.click(refresh)
      await sleep(600)
      result.callsAfterTradeRefresh = boardCalls
      result.tradeRefreshDidNotFetchBoard = boardCalls === beforeRefresh
      const analysis = [...document.querySelectorAll('.pt-tab')].find(el => el.textContent.trim() === '分析持仓')
      e2e.click(analysis)
      await sleep(600)
      result.callsAfterReturn = boardCalls
      window.__fake.on('board/get', () => healthy())
      window.__autoTrade = true
      return result
    }
    if (name === 'board-edge') {
      window.__autoTrade = false
      const sleep = ms => new Promise(done => setTimeout(done, ms))
      const cashCents = stockBoardFixture.cashCents - 430_000
      const receivableWeight = 430_000 / stockBoardFixture.equityCents
      const withReceivableHistory = stockBoardFixture.weightHistory.map((point, i) => i === stockBoardFixture.weightHistory.length - 1
        ? { date: point.date, weights: { ...point.weights, CASH: point.weights.CASH - receivableWeight, RECEIVABLE: receivableWeight } }
        : point)
      const withReceivable = {
        ...stockBoardFixture, receivableCents: 430_000, cashCents,
        cashPct: cashCents / stockBoardFixture.equityCents,
        weightHistory: withReceivableHistory,
        correlation: { available: true, symbols: ['600519.SH', '510300.SH'], names: { '600519.SH': '贵州茅台', '510300.SH': '沪深300ETF' }, matrix: [[1, null], [null, 1]], observations: 21, requiredObservations: 20 },
      }
      window.__boardFixture = withReceivable
      window.__fake.on('board/get', () => withReceivable)
      localStorage.removeItem('ft-paper-trading.board.v2.default')
      window.__remount('fresh')
      await e2e.wait(() => document.querySelectorAll('.pb-hold-table tbody tr').length === 4, 5000)
      await sleep(220)
      result.rows = [...document.querySelectorAll('.pb-hold-table tbody tr')].map(tr => tr.innerText.replace(/\s+/g, ' ').trim())
      result.footer = e2e.text('.pb-hold-foot').replace(/\s+/g, ' ').trim()
      e2e.click(document.querySelector('.pb-right [data-action="open-drawer"]'))
      await sleep(160)
      e2e.click(document.querySelector('.pb-drawer button[data-place="left"][data-id="treemap"]'))
      await sleep(180)
      e2e.click(document.querySelector('.pb-drawer button[data-place="left"][data-id="correlation-matrix"]'))
      await sleep(180)
      e2e.click(document.querySelector('.pb-drawer button[data-place="left"][data-id="weight-drift"]'))
      await sleep(180)
      e2e.click(document.querySelector('[data-action="close-drawer"]'))
      await sleep(220)
      result.treemapHasReceivable = [...document.querySelectorAll('[data-card-id="treemap"] g[data-tip]')].some(g => (g.getAttribute('data-tip') || '').includes('应收红利'))
      const corrCard = document.querySelector('[data-card-id="correlation-matrix"]')
      result.corrHasDash = corrCard?.innerText.includes('—') ?? false
      result.corrHasFakeZero = corrCard?.innerText.includes('0.00') ?? false
      result.weightLegend = e2e.text('.pb-left [data-card-id="weight-drift"] .pb-legend')
      window.__fake.on('board/get', () => window.__boardFixture ?? stockBoardFixture)
      delete window.__boardFixture
      localStorage.removeItem('ft-paper-trading.board.v2.default')
      window.__autoTrade = true
      return result
    }
    if (name === 'stock') {
      // The panel is ready before the account RPC lands; wait for the ticket.
      await e2e.wait(() => document.querySelector('.pt-ticket-form input.pt-input'))
      // The ticket fills itself from the biggest holding; wait for its estimate
      // so the assertions read the settled state instead of the first paint.
      // The preview rows are always mounted now, so wait for the first estimate
      // itself (the cash line grows a 最多可买 tail only once it lands).
      await e2e.wait(() => (document.querySelector('.pt-ticket-meta')?.innerText ?? '').includes('最多可买'), 5000)
      const ticketInputs = [...document.querySelectorAll('.pt-ticket-form input')]
      result.defaultSymbol = ticketInputs[0]?.value ?? null
      result.defaultQty = ticketInputs[1]?.value ?? null
      result.tabs = [...document.querySelectorAll('.pt-tab')].map(el => el.textContent.trim())
      result.stats = [...document.querySelectorAll('.pt-stat')].map(el => el.innerText.replace(/\n/g, ' '))
      result.previewText = e2e.text('.pt-preview-pane')
      result.submitTitle = document.querySelector('.pt-ticket-submit')?.title ?? null
      result.meta = e2e.text('.pt-ticket-meta')
      result.ticketFields = [...document.querySelectorAll('.pt-ticket-form > *')].map(el => el.className)
      result.book = e2e.text('.pt-trade-book').replace(/\n/g, ' ')
      result.kline = Boolean(document.querySelector('.pt-kline-body'))
      // An unfinished draft triggers the quote-only path; a removed state setter
      // here used to throw and unmount the whole panel.
      const symbolInput = document.querySelector('.pt-ticket-form input.pt-input')
      e2e.setInput(symbolInput, '600')
      await new Promise(done => setTimeout(done, 500))
      result.shortSymbolAlive = Boolean(document.querySelector('.pt-root'))
      result.shortSymbolHint = e2e.text('.pt-ticket-form')
      result.shortKline = e2e.text('.pt-kline-body')
      e2e.setInput(symbolInput, '600519')
      await new Promise(done => setTimeout(done, 500))
      // A complete preview must leave the quote available for the 限价 draft.
      e2e.click(e2e.byText('限价')[0])
      await new Promise(done => setTimeout(done, 600))
      result.limitQuote = document.querySelector('.pt-quote')?.innerText ?? null
      result.limitSubmitDisabled = document.querySelector('.pt-ticket-submit')?.disabled ?? null
      e2e.click(e2e.byText('市价')[0])
      await new Promise(done => setTimeout(done, 300))
      return result
    }
    if (name === 'bars-fail') {
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(tab => tab.innerText === '交易')
      if (tradeTab) e2e.click(tradeTab)
      await new Promise(done => setTimeout(done, 400))
      window.__fake.on('market/bars', () => ({ state: 'failed', bars: [], notice: 'K 线数据暂不可用' }))
      const input = document.querySelector('.pt-ticket-form input')
      e2e.setInput(input, '600000')
      result.hint = await e2e.wait(() => {
        const text = document.querySelector('.pt-kline-hint')?.innerText ?? ''
        return text.includes('K 线数据暂不可用') ? text : null
      }, 5000)
      window.__fake.on('market/bars', () => ({ state: 'ok', bars: Array.from({ length: 30 }, (_, i) => ({ time: `2026-09-${String(i % 28 + 1).padStart(2, '0')}`, open: 1400 + i, high: 1420 + i, low: 1380 + i, close: 1410 + i })) }))
      return result
    }
    if (name === 'bars-race') {
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(tab => tab.innerText === '交易')
      if (tradeTab) e2e.click(tradeTab)
      await new Promise(done => setTimeout(done, 400))
      e2e.click(e2e.byText('分时')[0])
      await new Promise(done => setTimeout(done, 300))
      window.__fake.on('market/bars', async payload => {
        const minute = payload.interval === 'minute'
        await new Promise(done => setTimeout(done, minute ? 50 : 400))
        return {
          state: 'ok',
          bars: minute
            ? Array.from({ length: 30 }, (_, i) => ({ time: `2026-10-22T${String(9 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00.000Z`, open: 1400 + i, high: 1420 + i, low: 1380 + i, close: 1410 + i }))
            : [],
        }
      })
      e2e.click(e2e.byText('日K')[0])
      await new Promise(done => setTimeout(done, 60))
      e2e.click(e2e.byText('分时')[0])
      await new Promise(done => setTimeout(done, 800))
      result.chart = Boolean(document.querySelector('.pt-kline-body .pt-chart'))
      result.body = e2e.text('.pt-kline-body')
      window.__fake.on('market/bars', () => ({ state: 'ok', bars: Array.from({ length: 30 }, (_, i) => ({ time: `2026-09-${String(i % 28 + 1).padStart(2, '0')}`, open: 1400 + i, high: 1420 + i, low: 1380 + i, close: 1410 + i })) }))
      return result
    }
    if (name === 'bars-flat') {
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      window.__fake.on('market/bars', () => ({
        state: 'ok',
        bars: Array.from({ length: 30 }, (_, index) => ({
          time: `2026-09-${String(index % 28 + 1).padStart(2, '0')}`,
          open: 10, high: 10, low: 10, close: 10,
        })),
      }))
      const refresh = [...document.querySelectorAll('.pt-kline-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.chart = await e2e.wait(() => Boolean(document.querySelector('.pt-kline-body .pt-chart')), 5000)
      result.nan = (document.querySelector('.pt-kline-body')?.innerHTML ?? '').includes('NaN')
      return result
    }
    if (name === 'symbol-paste') {
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[0], 'SH600519')
      result.value = inputs[0].value
      e2e.setInput(inputs[0], '６００５１９')
      result.fullWidth = inputs[0].value
      return result
    }
    if (name === 'quote-retry') {
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(tab => tab.innerText === '交易')
      if (tradeTab) e2e.click(tradeTab)
      await new Promise(done => setTimeout(done, 400))
      window.__fake.on('market/quote', () => ({ state: 'failed', quotes: [], notice: '行情暂不可用' }))
      e2e.click(e2e.byText('限价')[0])
      const symbolInput = document.querySelector('.pt-ticket-form input')
      e2e.setInput(symbolInput, '600001')
      result.error = await e2e.wait(() => {
        const text = document.querySelector('.pt-ticket-form')?.innerText ?? ''
        return text.includes('行情暂不可用') || text.includes('未取到行情') ? text : null
      }, 5000)
      window.__fake.on('market/quote', () => ({ state: 'ok', quotes: [{ ...window.__fake.quote ?? {}, symbol: '600001.SH', name: '邯郸钢铁', last: 10.5, prevClose: 10.4, marketTs: ts(), source: 'fake' }] }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.quote = await e2e.wait(() => {
        const text = document.querySelector('.pt-quote')?.innerText ?? ''
        return text.includes('现价') ? text : null
      }, 5000)
      return result
    }
    if (name === 'quote-error-clears') {
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(tab => tab.innerText === '交易')
      if (tradeTab) e2e.click(tradeTab)
      await new Promise(done => setTimeout(done, 400))
      let failNext = true
      window.__fake.on('market/quote', () => {
        if (failNext) {
          failNext = false
          return { __error: { code: 'INVALID_SYMBOL', message: '代码格式应为 600519 或 600519.SH，收到 600519.XSH' } }
        }
        return { state: 'ok', quotes: [{ ...quote, last: window.__quoteLast ?? quote.last, marketTs: ts() }] }
      })
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[0], '600519.XSH')
      result.error = await e2e.wait(() => {
        const error = document.querySelector('.pt-quote-error')
        return error && error.innerText.includes('代码格式应为') ? error.innerText : null
      }, 5000)
      // Completing the draft hands the quote to the preview: the old symbol's
      // error must disappear instead of sticking to the corrected ticket. The
      // quantity has to change — the ticket already carries the default lot.
      e2e.setInput(inputs[1], '200')
      result.errorAfter = await e2e.wait(() => {
        const error = document.querySelector('.pt-quote-error')
        return error === null ? 'gone' : null
      }, 5000)
      e2e.setInput(inputs[1], '')
      window.__fake.on('market/quote', () => ({ state: 'ok', quotes: [{ ...quote, last: window.__quoteLast ?? quote.last, marketTs: ts() }] }))
      return result
    }
    if (name === 'live-stock') {
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(tab => tab.innerText === '交易')
      if (tradeTab) e2e.click(tradeTab)
      await new Promise(done => setTimeout(done, 400))
      window.__quoteLast = 1500
      result.quote = await e2e.wait(() => {
        const text = document.querySelector('.pt-quote')?.innerText ?? ''
        return text.includes('1,500.00') ? text : null
      }, 9000)
      return result
    }
    if (name === 'live-futures') {
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(tab => tab.innerText === '交易')
      if (tradeTab) e2e.click(tradeTab)
      await new Promise(done => setTimeout(done, 400))
      window.__futuresLast = 3300
      result.rail = await e2e.wait(() => {
        const text = document.querySelector('.pt-futures-rail')?.innerText ?? ''
        return text.includes('3,300.00') ? text : null
      }, 9000)
      return result
    }
    if (name === 'stock-close') {
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText.startsWith('持仓'))
      e2e.click(tab)
      await e2e.wait(() => [...document.querySelectorAll('.pt-main tbody tr')].length >= 2)
      const rows = [...document.querySelectorAll('.pt-main tbody tr')].map(row => ({
        text: row.innerText,
        button: row.querySelector('button'),
      }))
      const locked = rows.find(row => row.text.includes('000001'))
      result.t1Disabled = locked?.button?.disabled ?? null
      result.t1Title = locked?.button?.title ?? null
      const sellable = rows.find(row => row.text.includes('600519'))
      if (sellable?.button) e2e.click(sellable.button)
      await new Promise(done => setTimeout(done, 500))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      result.side = [...document.querySelectorAll('.pt-ticket-form .pt-seg button')]
        .find(button => button.getAttribute('data-active') === 'true')?.innerText ?? null
      result.qty = inputs[1]?.value ?? null
      const submit = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && !button.disabled ? button : null
      }, 5000)
      result.submitLabel = submit?.innerText ?? null
      if (submit) e2e.click(submit)
      result.receipt = await e2e.wait(() => {
        const text = document.querySelector('.pt-receipt')?.innerText ?? null
        return text !== null && text.includes('卖出') ? text : null
      }, 5000)
      return result
    }
    if (name === 'stock-limit') {
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      window.__fake.on('order/place', (payload) => {
        const draft = payload.draft ?? payload
        return {
          id: 'o-limit', requestId: payload.requestId ?? 'r-limit', symbol: draft.symbol,
          side: draft.side, type: draft.type, qty: draft.qty, limitPrice: draft.limitPrice,
          status: 'pending', createdAt: ts(), updatedAt: ts(),
        }
      })
      e2e.click(e2e.byText('限价')[0])
      await new Promise(done => setTimeout(done, 200))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[1], '100')
      e2e.setInput(inputs[2], '11.40')
      const submit = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && !button.disabled ? button : null
      }, 5000)
      if (!submit) throw new Error('place-retry: submit disabled; title=' + (document.querySelector('.pt-ticket-submit')?.title ?? 'none'))
      e2e.click(submit)
      result.receipt = await e2e.wait(() => {
        const text = document.querySelector('.pt-receipt')?.innerText ?? null
        return text !== null && text.includes('挂单') ? text : null
      }, 5000)
      return result
    }
    if (name === 'cancel-order') {
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText.startsWith('订单'))
      e2e.click(tab)
      window.__pendingOrders = [{
        id: 'o-cancel', requestId: 'r-pending', symbol: '600519.SH', side: 'buy', type: 'limit',
        qty: 100, limitPrice: 11.4, status: 'queued', createdAt: ts(), updatedAt: ts(),
      }]
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.note = await e2e.wait(() => {
        const node = [...document.querySelectorAll('.pt-note')].find(el => el.innerText.includes('下一交易时段'))
        return node ? node.innerText.trim() : null
      }, 3000)
      const cancel = await e2e.wait(() => e2e.byText('撤单')[0] ?? null, 4000)
      e2e.click(cancel)
      result.empty = await e2e.wait(() => {
        const text = document.querySelector('.pt-main')?.innerText ?? ''
        return text.includes('无挂单') ? text : null
      }, 4000)
      return result
    }
    if (name === 'cancel-stale') {
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText.startsWith('订单'))
      e2e.click(tab)
      window.__pendingOrders = [{
        id: 'o-stale-cancel', requestId: 'r-stale-cancel', symbol: '600519.SH', side: 'buy', type: 'limit',
        qty: 100, limitPrice: 11.4, status: 'queued', createdAt: ts(), updatedAt: ts(),
      }]
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      const cancel = await e2e.wait(() => e2e.byText('撤单')[0] ?? null, 4000)
      window.__fake.on('order/cancel', () => ({ __error: { code: 'ORDER_NOT_PENDING', message: '订单不是挂单状态' } }))
      e2e.click(cancel)
      result.note = await e2e.wait(() => {
        const node = [...document.querySelectorAll('.pt-note')].find(el => el.innerText.includes('订单已结束'))
        return node ? node.innerText.trim() : null
      }, 4000)
      result.error = document.querySelector('.pt-error')?.innerText ?? null
      window.__fake.on('order/cancel', () => ({ __error: { code: 'ORDER_NOT_FOUND', message: '订单不存在' } }))
      e2e.click(cancel)
      await new Promise(done => setTimeout(done, 400))
      result.error2 = document.querySelector('.pt-error')?.innerText ?? null
      window.__fake.on('list/orders', () => window.__pendingOrders ?? stockOrders)
      window.__fake.on('order/cancel', payload => ({
        id: payload.orderId, requestId: 'r', symbol: '600519.SH', side: 'buy', type: 'limit',
        qty: 100, limitPrice: 11.4, status: 'canceled', createdAt: ts(), updatedAt: ts(),
      }))
      return result
    }
    if (name === 'orders-truncation') {
      window.__fake.on('list/orders', () => Array.from({ length: 31 }, (_, index) => ({
        id: `hist-${index}`, requestId: `r-hist-${index}`, symbol: '600519.SH', side: 'buy', type: 'limit',
        qty: 100, limitPrice: 10, status: 'filled', fillPrice: 10, note: '历史备注'.repeat(20), createdAt: ts(), updatedAt: ts(),
      })))
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText.startsWith('订单'))
      e2e.click(tab)
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.note = await e2e.wait(() => {
        const node = [...document.querySelectorAll('.pt-note')].find(el => el.innerText.includes('共 31 条'))
        return node ? node.innerText.trim() : null
      }, 4000)
      result.hasNote = (document.querySelector('.pt-main')?.innerText ?? '').includes('历史备注')
      result.noteWidth = document.querySelector('.pt-main table .pt-note-cell')?.getBoundingClientRect().width ?? null
      window.__fake.on('list/orders', () => window.__pendingOrders ?? stockOrders)
      return result
    }
    if (name === 'stock-reasons') {
      window.__fake.on('list/orders', () => [{
        id: 's-reason', requestId: 'r-s-reason', symbol: '600519.SH', side: 'sell', type: 'market',
        qty: 100, status: 'canceled', reason: 'insufficient_position', createdAt: ts(), updatedAt: ts(),
      }])
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText.startsWith('订单'))
      e2e.click(tab)
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.text = await e2e.wait(() => {
        const text = document.querySelector('.pt-main')?.innerText ?? ''
        return text.includes('可卖不足') ? text : null
      }, 4000)
      window.__fake.on('list/orders', () => window.__pendingOrders ?? stockOrders)
      return result
    }
    if (name === 'reset-account') {
      const resetAccount = {
        accountId: 'default', currency: 'CNY', initialCash: 1000000, cash: 1000000,
        marketValue: 0, equity: 1000000, pnl: 0, pnlPct: 0, todayPnl: 0,
        tradeDate: '2026-10-22', blocked: false, positions: [], settings: { ...DEFAULT_FUTURES_SETTINGS },
      }
      window.__fake.on('account/get', () => resetAccount)
      window.__fake.on('account/reset', () => resetAccount)
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (tab) e2e.click(tab)
      const reset = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '重置')
      if (reset) e2e.click(reset)
      // The reset amount lives in an inline strip, not a browser confirm.
      const confirmReset = await e2e.wait(() => [...document.querySelectorAll('button')].find(button => button.innerText === '确认重置'), 4000)
      if (confirmReset) e2e.click(confirmReset)
      result.notice = await e2e.wait(() => {
        const text = document.querySelector('.pt-inner')?.innerText ?? ''
        return text.includes('账户已重置') ? text : null
      }, 4000)
      return result
    }
    if (name === 'next-trade-date') {
      const stockButton = e2e.byText('股票')[0]
      if (stockButton) e2e.click(stockButton)
      await new Promise(done => setTimeout(done, 500))
      const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
      const tomorrow = fmt.format(new Date(Date.now() + 86_400_000))
      window.__fake.on('account/get', () => ({
        accountId: 'default', currency: 'CNY', initialCash: 1000000, cash: 1000000,
        marketValue: 0, equity: 1000000, pnl: 0, pnlPct: 0, todayPnl: 0,
        tradeDate: tomorrow, blocked: false, positions: [], settings: { ...DEFAULT_FUTURES_SETTINGS },
      }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.sub = await e2e.wait(() => {
        const text = document.querySelector('.pt-sub')?.innerText ?? ''
        return text.includes('下一交易日') ? text : null
      }, 4000)
      window.__fake.on('account/get', () => window.__baseStockAccount)
      return result
    }
    if (name === 'basket' || name === 'basket-preview') {
      const tab = e2e.byText('批量')[0]
      if (!tab) throw new Error('basket tab missing')
      e2e.click(tab)
      const fileInput = await e2e.wait(() => document.querySelector('input[type=file]'))
      const csv = '代码,权重\n600519,30%\n000001,20%\n300750,50%\n'
      const transfer = new DataTransfer()
      transfer.items.add(new File([csv], 'basket.csv', { type: 'text/csv' }))
      fileInput.files = transfer.files
      fileInput.dispatchEvent(new Event('change', { bubbles: true }))
      result.fileName = await e2e.wait(() => e2e.text('.pt-card').includes('basket.csv') ? 'basket.csv' : null)
      const previewButton = await e2e.wait(() => {
        const button = e2e.byText('批量预览')[0]
        return button && !button.disabled ? button : null
      })
      if (!previewButton) throw new Error('preview button never enabled (csv not read)')
      e2e.click(previewButton)
      result.preview = await e2e.wait(() => {
        const table = [...document.querySelectorAll('.pt-table')].find(el => el.innerText.includes('目标权重'))
        return table ? table.innerText.replace(/\n/g, ' | ') : null
      }, 5000)
      const confirm = await e2e.wait(() => e2e.byText('确认下单')[0])
      result.confirmDisabled = confirm ? confirm.disabled : null
      if (name === 'basket-preview') return result
      // Two clicks in the same task must send one request (ref guard).
      if (confirm && !confirm.disabled) { e2e.click(confirm); e2e.click(confirm) }
      result.result = await e2e.wait(() => {
        const table = [...document.querySelectorAll('.pt-table')].find(el => el.innerText.includes('成交价'))
        return table ? table.innerText.replace(/\n/g, ' | ') : null
      }, 5000)
      result.cashLine = await e2e.wait(() => {
        const node = [...document.querySelectorAll('.pt-note')].find(el => el.innerText.includes('成交后现金'))
        return node ? node.innerText : null
      })
      result.firstBatchIds = window.__basketBatchIds.slice()
      // A retry after a lost response must reuse the preview's batchId. The
      // button may still be disabled while the post-place refresh runs.
      const retry = await e2e.wait(() => {
        const button = e2e.byText('确认下单')[0]
        return button && !button.disabled ? button : null
      }, 5000)
      if (retry) {
        e2e.click(retry)
        await e2e.wait(() => window.__basketBatchIds.length >= 2)
      }
      result.batchIds = window.__basketBatchIds.slice()
      return result
    }
    if (name === 'debug-switch') {
      const buttons = [...document.querySelectorAll('.pt-seg button')].map(el => ({ text: el.textContent.trim(), active: el.getAttribute('data-active') }))
      result.buttons = buttons
      const switchButton = e2e.byText('期货')[0]
      result.found = switchButton ? switchButton.outerHTML.slice(0, 120) : null
      if (switchButton) e2e.click(switchButton)
      await new Promise(done => setTimeout(done, 1200))
      result.head = e2e.text('.pt-head')
      result.root = e2e.text('.pt-root').slice(0, 300)
      result.tabs = [...document.querySelectorAll('.pt-tab')].map(el => el.textContent.trim())
      return result
    }
    if (name === 'review-data') {
      window.__fake.on('review/get', () => ({
        equityCurve: [
          { date: '2026-10-20', equity: 100000 },
          { date: '2026-10-21', equity: 98000 },
          { date: '2026-10-22', equity: 101000 },
        ],
        maxDrawdownPct: 0.02, tradeCount: 4, buyCount: 2, sellCount: 2,
        totalFees: 12.34, realizedPnl: -1234.56, days: 2,
      }))
      window.__fake.on('review/daily', () => [
        { date: '2026-10-21', equity: 98000, dayPnl: -2000, fees: 5.2, closeSource: 'daily' },
        { date: '2026-10-22', equity: 101000, dayPnl: 3000, fees: 7.1, closeSource: 'last' },
      ])
      window.__fake.on('cash/flow', () => [
        { ts: '2026-10-21T01:00:00.000Z', type: 'open', amount: 100000, balance: 100000 },
        { ts: '2026-10-21T02:00:00.000Z', type: 'buy', amount: -145050, balance: 0 },
      ])
      window.__fake.on('review/roundtrips', () => [
        { symbol: '600519.SH', qty: 100, cost: 1450.5, proceeds: 1400, pnl: -5050, holdingDays: 2 },
      ])
      window.__fake.on('list/trades', () => Array.from({ length: 31 }, (_, index) => ({
        id: `t${index}`, ts: '2026-10-21T03:00:00.000Z', symbol: '600519.SH', side: 'sell', qty: 100,
        price: 1400, amountCents: 14000000, feesCents: 500,
      })))
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '复盘')
      e2e.click(tab)
      await e2e.wait(() => document.querySelector('.pt-chart-wrap'))
      // The panel loaded review data on mount (empty); a period switch forces
      // a refetch against the overrides.
      const period = e2e.byText('7 天')[0]
      if (period) e2e.click(period)
      await e2e.wait(() => document.querySelector('.pt-chart-wrap svg'))
      result.stats = [...document.querySelectorAll('.pt-stat')].map(item => item.innerText)
      result.chart = Boolean(document.querySelector('.pt-chart-wrap svg'))
      result.tables = [...document.querySelectorAll('.pt-main table')].map(table => table.querySelectorAll('tbody tr').length)
      result.negative = [...document.querySelectorAll('.pt-main td, .pt-main .pt-stat-value')]
        .filter(node => node.className.includes('pt-down')).map(node => node.innerText).slice(0, 3)
      result.initial = e2e.text('.pt-main').includes('初始资金')
      result.turn = e2e.text('.pt-main').includes('按标的')
      result.truncation = [...document.querySelectorAll('.pt-main .pt-note')]
        .map(node => node.innerText).find(text => text.includes('仅显示最近 30 条')) ?? null
      return result
    }
    if (name === 'review-poll') {
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '复盘')
      e2e.click(tab)
      await new Promise(done => setTimeout(done, 400))
      let calls = 0
      window.__fake.on('review/daily', () => {
        calls += 1
        return [{ date: '2026-10-22', equity: 101000, dayPnl: 3000, fees: 7.1, closeSource: 'last' }]
      })
      await new Promise(done => setTimeout(done, 6500))
      result.calls = calls
      return result
    }
    if (name === 'market-retry') {
      let attempts = 0
      const rows = [
        { symbol: '600519.SH', name: '贵州茅台', last: 1450.5, prevClose: 1430, status: 'trading' },
        { symbol: '000001.SZ', name: '平安银行', last: 11.3, prevClose: 11.4, status: 'trading' },
      ]
      window.__fake.on('market/list', () => {
        attempts += 1
        return attempts === 1 ? { __error: { code: 'INTERNAL', message: '行情源暂时不可用' } } : { state: 'ok', page: 1, quotes: rows }
      })
      const tab = e2e.byText('行情')[0]
      e2e.click(tab)
      result.error = await e2e.wait(() => document.querySelector('.pt-error')?.innerText ?? null, 4000)
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.rows = await e2e.wait(() => {
        const found = document.querySelectorAll('.pt-main tbody tr').length
        return found === 2 ? found : null
      }, 4000)
      result.errorAfter = document.querySelector('.pt-error')?.innerText ?? null
      return result
    }
    if (name === 'market-stale-note') {
      window.__fake.on('market/list', () => ({
        state: 'stale', notice: '行情为缓存数据', page: 1,
        quotes: [
          { symbol: '600519.SH', name: '贵州茅台', last: 1450.5, prevClose: 1430, status: 'trading' },
          { symbol: '000001.SZ', name: '平安银行', last: 11.3, prevClose: 11.4, status: 'trading' },
        ],
      }))
      const tab = e2e.byText('行情')[0]
      e2e.click(tab)
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.note = await e2e.wait(() => {
        const node = [...document.querySelectorAll('.pt-note')].find(el => el.innerText.includes('缓存'))
        return node ? node.innerText.trim() : null
      }, 4000)
      window.__fake.on('market/list', payload => ({
        state: 'ok', page: payload.page ?? 1,
        quotes: [
          { symbol: '600519.SH', name: '贵州茅台', last: 1450.5, prevClose: 1430, status: 'trading' },
          { symbol: '000001.SZ', name: '平安银行', last: 11.3, prevClose: 11.4, status: 'trading' },
        ],
      }))
      return result
    }
    if (name === 'market-adopt') {
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText.startsWith('行情'))
      e2e.click(tab)
      await e2e.wait(() => document.querySelectorAll('.pt-main tbody tr').length > 0, 4000)
      e2e.click(document.querySelector('.pt-main tbody tr'))
      await new Promise(done => setTimeout(done, 300))
      result.tab = [...document.querySelectorAll('.pt-tab')].find(item => item.getAttribute('data-active') === 'true')?.innerText ?? null
      result.symbol = document.querySelector('.pt-ticket-form input')?.value ?? null
      return result
    }
    if (name === 'market-board') {
      window.__boardCalls = []
      window.__fake.on('market/list', payload => {
        window.__boardCalls.push({ board: payload.board, page: payload.page })
        return { state: 'ok', page: 1, quotes: [{ symbol: payload.board === 'star' ? '688001.SH' : '600519.SH', name: payload.board === 'star' ? '华兴源创' : '贵州茅台', last: 10, prevClose: 10, status: 'trading' }] }
      })
      const tab = e2e.byText('行情')[0]
      e2e.click(tab)
      await e2e.wait(() => (document.querySelector('.pt-main')?.innerText ?? '').includes('全市场'))
      e2e.click(e2e.byText('科创板')[0])
      result.text = await e2e.wait(() => {
        const text = document.querySelector('.pt-main')?.innerText ?? ''
        return text.includes('688001') && text.includes('科创板') ? text : null
      }, 4000)
      result.call = window.__boardCalls.at(-1)
      e2e.click(e2e.byText('主板')[0])
      await e2e.wait(() => (document.querySelector('.pt-main')?.innerText ?? '').includes('600519'))
      window.__fake.on('market/list', payload => ({
        state: 'ok',
        page: payload.page ?? 1,
        quotes: [
          { symbol: '600519.SH', name: '贵州茅台', last: 1450.5, prevClose: 1430, status: 'trading' },
          { symbol: '000001.SZ', name: '平安银行', last: 11.3, prevClose: 11.4, status: 'trading' },
        ],
      }))
      return result
    }
    if (name === 'market-shortlist') {
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (tradeTab) e2e.click(tradeTab)
      await new Promise(done => setTimeout(done, 100))
      const tab = e2e.byText('行情')[0]
      e2e.click(tab)
      await e2e.wait(() => document.querySelectorAll('.pt-main tbody tr').length >= 2, 5000)
      const shortlistOnlyButton = e2e.byText('只看备选')[0]
      if (shortlistOnlyButton && shortlistOnlyButton.getAttribute('data-active') === 'true') e2e.click(shortlistOnlyButton)
      await e2e.wait(() => document.querySelectorAll('.pt-main tbody tr').length === 2)
      result.rows = document.querySelectorAll('.pt-main tbody tr').length
      result.nextDisabled = e2e.byText('下一页')[0]?.disabled
      e2e.click(e2e.byText('☆')[0])
      await e2e.wait(() => window.__shortlistSymbols?.length === 1)
      result.added = window.__shortlistSymbols.slice()
      e2e.click(e2e.byText('只看备选')[0])
      await new Promise(done => setTimeout(done, 400))
      result.filteredRows = document.querySelectorAll('.pt-main tbody tr').length
      e2e.click(e2e.byText('★')[0])
      await e2e.wait(() => window.__shortlistSymbols?.length === 0)
      result.removed = window.__shortlistSymbols.slice()
      result.calls = (window.__shortlistCalls ?? []).map(list => list.join(','))
      result.empty = await e2e.wait(() => {
        const node = [...document.querySelectorAll('.pt-empty')].find(el => el.innerText.includes('还没有备选'))
        return node ? node.innerText.trim() : null
      }, 3000)
      return result
    }
    if (name === 'shortlist-concurrent') {
      const tab = e2e.byText('行情')[0]
      e2e.click(tab)
      const shortlistOnlyButton = e2e.byText('只看备选')[0]
      if (shortlistOnlyButton && shortlistOnlyButton.getAttribute('data-active') === 'true') e2e.click(shortlistOnlyButton)
      await e2e.wait(() => document.querySelectorAll('.pt-main tbody tr').length === 2)
      // Slow the write so the second click lands before the first response; a
      // state-only implementation loses the first shortlist entry.
      window.__fake.on('shortlist/set', async payload => {
        await new Promise(done => setTimeout(done, 300))
        window.__shortlistSymbols = payload.symbols
        return { symbols: payload.symbols }
      })
      const stars = e2e.byText('☆')
      if (stars.length < 2) throw new Error('need two unfollowed rows')
      e2e.click(stars[0])
      await new Promise(done => setTimeout(done, 50))
      const second = e2e.byText('☆')[0]
      if (second) e2e.click(second)
      await new Promise(done => setTimeout(done, 1200))
      result.symbols = window.__shortlistSymbols ? window.__shortlistSymbols.slice() : null
      result.rows = [...document.querySelectorAll('.pt-main tbody tr')].map(row => row.innerText)
      result.starCount = e2e.byText('☆').length
      result.shortlistedCount = e2e.byText('★').length
      return result
    }
    if (name === 'search-race') {
      const tab = e2e.byText('行情')[0]
      e2e.click(tab)
      const input = await e2e.wait(() => {
        const el = document.querySelector('.pt-main input[placeholder^="代码或名称"]')
        return el && el.type !== 'file' ? el : null
      })
      window.__fake.on('market/search', async payload => {
        const first = payload.query === 'aaa'
        await new Promise(done => setTimeout(done, first ? 300 : 50))
        return [{ symbol: first ? '600519.SH' : '000001.SZ', name: first ? '贵州茅台' : '平安银行' }]
      })
      e2e.setInput(input, 'aaa')
      await new Promise(done => setTimeout(done, 200))
      e2e.click(e2e.byText('搜索')[0])
      await new Promise(done => setTimeout(done, 60))
      e2e.setInput(input, 'bbb')
      e2e.click(e2e.byText('搜索')[0])
      await new Promise(done => setTimeout(done, 600))
      result.hits = e2e.text('.pt-main .pt-card')
      window.__fake.on('market/search', query => (query === '600519' ? [{ symbol: '600519.SH', name: '贵州茅台' }] : []))
      return result
    }
    if (name === 'market-pages') {
      const pageRows = page => Array.from({ length: 50 }, (_, index) => ({
        symbol: `600${String((page - 1) * 50 + index).padStart(3, '0')}.SH`,
        name: `分页股${(page - 1) * 50 + index}`, last: 10 + index / 100, prevClose: 10,
      }))
      window.__fake.on('market/list', payload => ({ state: 'ok', page: payload.page ?? 1, quotes: pageRows(payload.page ?? 1) }))
      const tab = e2e.byText('行情')[0]
      e2e.click(tab)
      await e2e.wait(() => (document.querySelector('.pt-main')?.innerText ?? '').includes('第 1 页'), 4000)
      e2e.click(e2e.byText('下一页')[0])
      result.page2 = await e2e.wait(() => {
        const text = document.querySelector('.pt-main')?.innerText ?? ''
        return text.includes('第 2 页') ? text : null
      }, 4000)
      result.prevEnabled = e2e.byText('上一页')[0]?.disabled ?? null
      e2e.click(e2e.byText('上一页')[0])
      result.page1 = await e2e.wait(() => {
        const text = document.querySelector('.pt-main')?.innerText ?? ''
        return text.includes('第 1 页') ? text : null
      }, 4000)
      return result
    }
    if (name === 'market-empty-search') {
      const tab = e2e.byText('行情')[0]
      if (!tab) throw new Error('market tab missing')
      e2e.click(tab)
      const input = await e2e.wait(() => {
        const el = document.querySelector('.pt-main input[placeholder^="代码或名称"]')
        return el && el.type !== 'file' ? el : null
      })
      if (!input) throw new Error('market search input missing')
      e2e.setInput(input, 'zzzzzz')
      await new Promise(done => setTimeout(done, 200))
      e2e.click(e2e.byText('搜索')[0])
      result.empty = await e2e.wait(() => {
        const node = [...document.querySelectorAll('.pt-empty')].find(el => el.innerText.includes('没有找到匹配标的'))
        return node ? node.innerText.trim() : null
      }, 4000)
      result.card = e2e.text('.pt-main .pt-card')
      result.value = document.querySelector('.pt-main input[placeholder^="代码或名称"]')?.value
      return result
    }
    if (name === 'basket-race') {
      const tab = e2e.byText('批量')[0]
      e2e.click(tab)
      const fileInput = await e2e.wait(() => document.querySelector('input[type=file]'))
      if (!fileInput) throw new Error('basket-race: no file input')
      const setFile = async (name, text) => {
        const transfer = new DataTransfer()
        transfer.items.add(new File([text], name, { type: 'text/csv' }))
        fileInput.files = transfer.files
        fileInput.dispatchEvent(new Event('change', { bubbles: true }))
        await e2e.wait(() => e2e.text('.pt-trade').includes(name))
      }
      const oneRow = {
        symbol: '600519.SH', name: '贵州茅台', weight: 1, targetCents: 10000000, price: 1450.5, qty: 100,
        amountCents: 14505000, feesCents: 3626, actualWeight: 0.145, status: 'ok',
      }
      window.__fake.on('basket/preview', async () => {
        await new Promise(done => setTimeout(done, 300))
        return {
          budgetCents: 100000000, cashCents: 100000000, rows: [oneRow], issues: [], warnings: [],
          totalAmountCents: 14505000, totalFeesCents: 3626, residualCents: 85495000, cashAfterCents: 85495000,
          session: { phase: 'continuous_am', tradeDate: '2026-10-22', canSubmit: true, canMatch: true },
        }
      })
      await setFile('a.csv', '代码,权重\n600519,50%\n000001,50%\n300750,0%')
      await new Promise(done => setTimeout(done, 500))
      const preview = e2e.byText('批量预览')[0]
      if (!preview) throw new Error('preview button missing')
      e2e.click(preview)
      await new Promise(done => setTimeout(done, 60))
      await setFile('b.csv', '代码,权重\n600519,100%')
      await new Promise(done => setTimeout(done, 700))
      result.rows = document.querySelectorAll('.pt-main table tbody tr').length
      result.filename = e2e.text('.pt-trade').includes('b.csv')
      result.confirmDisabled = e2e.byText('确认下单')[0]?.disabled ?? null
      return result
    }
    if (name === 'reset-basket') {
      const tab = e2e.byText('批量')[0]
      e2e.click(tab)
      const fileInput = await e2e.wait(() => document.querySelector('input[type=file]'))
      if (!fileInput) throw new Error('reset-basket: no file input')
      const lines = ['代码,权重', '600519,60%', '000001,40%']
      const transfer = new DataTransfer()
      transfer.items.add(new File([lines.join('\n')], 'reset.csv', { type: 'text/csv' }))
      fileInput.files = transfer.files
      fileInput.dispatchEvent(new Event('change', { bubbles: true }))
      await e2e.wait(() => e2e.text('.pt-trade').includes('reset.csv'))
      await new Promise(done => setTimeout(done, 600))
      e2e.click(e2e.byText('批量预览')[0])
      await e2e.wait(() => [...document.querySelectorAll('.pt-main table')].some(table => table.innerText.includes('目标权重')), 5000)
      result.rowsBefore = document.querySelectorAll('.pt-main table tbody tr').length
      const reset = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '重置')
      if (reset) e2e.click(reset)
      const confirmReset = await e2e.wait(() => [...document.querySelectorAll('button')].find(button => button.innerText === '确认重置'), 4000)
      if (confirmReset) e2e.click(confirmReset)
      await e2e.wait(() => (document.querySelector('.pt-inner')?.innerText ?? '').includes('账户已重置'), 4000)
      await new Promise(done => setTimeout(done, 500))
      result.rowsAfter = document.querySelectorAll('.pt-main table tbody tr').length
      result.confirmAfter = e2e.byText('确认下单').length
      return result
    }
    if (name === 'basket-oversize') {
      const tab = e2e.byText('批量')[0]
      e2e.click(tab)
      const fileInput = await e2e.wait(() => document.querySelector('input[type=file]'))
      if (!fileInput) throw new Error('basket-oversize: no file input')
      const transfer = new DataTransfer()
      transfer.items.add(new File(['x'.repeat(33 * 1024)], 'big.csv', { type: 'text/csv' }))
      fileInput.files = transfer.files
      fileInput.dispatchEvent(new Event('change', { bubbles: true }))
      result.error = await e2e.wait(() => {
        const node = [...document.querySelectorAll('.pt-error')].find(el => el.innerText.includes('32 KiB'))
        return node ? node.innerText.trim() : null
      }, 3000)
      return result
    }
    if (name === 'basket-budget') {
      const tab = e2e.byText('批量')[0]
      e2e.click(tab)
      const fileInput = await e2e.wait(() => document.querySelector('input[type=file]'))
      if (!fileInput) throw new Error('basket-budget: no file input')
      const transfer = new DataTransfer()
      transfer.items.add(new File(['代码,权重\n600519,50%\n000001,50%\n'], 'budget.csv', { type: 'text/csv' }))
      fileInput.files = transfer.files
      fileInput.dispatchEvent(new Event('change', { bubbles: true }))
      await e2e.wait(() => e2e.text('.pt-trade').includes('budget.csv'))
      const budget = [...document.querySelectorAll('.pt-trade input')].find(input => input.placeholder.includes('默认可用'))
      e2e.setInput(budget, 'abc')
      result.disabled = await e2e.wait(() => {
        const button = e2e.byText('批量预览')[0]
        return button && button.disabled ? button.title : null
      }, 3000)
      result.note = [...document.querySelectorAll('.pt-trade .pt-note')].some(node => node.innerText.includes('预算需为正数'))
      e2e.setInput(budget, '１００００')
      result.budget = budget.value
      e2e.setInput(budget, '')
      return result
    }
    if (name === 'basket-error') {
      const tab = e2e.byText('批量')[0]
      if (!tab) throw new Error('basket tab missing')
      e2e.click(tab)
      const fileInput = await e2e.wait(() => document.querySelector('input[type=file]'))
      const lines = ['代码,权重']
      for (let index = 0; index < 21; index += 1) lines.push(`60051${String(index).padStart(1, '0')},1%`)
      const transfer = new DataTransfer()
      transfer.items.add(new File([lines.join('\n')], 'too-many.csv', { type: 'text/csv' }))
      fileInput.files = transfer.files
      fileInput.dispatchEvent(new Event('change', { bubbles: true }))
      // The previous scenario left a 3-row preview; wait until the new file has
      // replaced it, otherwise the button is still enabled by the old CSV.
      // Let file.text() settle and React flush the new csv before clicking;
      // otherwise the handler still closes over the previous (3-row) csv.
      await new Promise(done => setTimeout(done, 600))
      const previewButton = await e2e.wait(() => {
        const button = e2e.byText('批量预览')[0]
        return button && !button.disabled ? button : null
      })
      if (!previewButton) throw new Error('preview button never enabled')
      e2e.click(previewButton)
      result.error = await e2e.wait(() => {
        const node = document.querySelector('.pt-error')
        return node ? node.innerText.trim() : null
      }, 5000)
      result.calls = window.__calls.slice(-6)
      result.card = e2e.text('.pt-trade')
      result.panelAlive = Boolean(document.querySelector('.pt-root'))
      return result
    }
    if (name === 'futures-quote-race') {
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(tab => tab.innerText === '交易')
      if (tradeTab) e2e.click(tradeTab)
      await new Promise(done => setTimeout(done, 300))
      window.__fake.on('futures/quote', async payload => {
        const symbol = payload.symbols[0]
        const copper = symbol.startsWith('CU')
        await new Promise(done => setTimeout(done, copper ? 100 : 500))
        return {
          state: 'ok',
          quotes: [{
            symbol, name: copper ? '沪铜2611' : '螺纹钢2611', last: copper ? 70000 : 3200,
            preSettlement: copper ? 69900 : 3150, marketTs: ts(),
          }],
        }
      })
      const search = document.querySelector('input[placeholder^="合约代码"]')
      e2e.setInput(search, 'rb')
      e2e.click(e2e.byText('搜索')[0])
      const rb = await e2e.wait(() => [...document.querySelectorAll('button')].find(el => el.textContent.includes('RB2611.SHFE')), 4000)
      e2e.click(rb)
      await new Promise(done => setTimeout(done, 60))
      e2e.setInput(search, 'cu')
      e2e.click(e2e.byText('搜索')[0])
      const cu = await e2e.wait(() => [...document.querySelectorAll('button')].find(el => el.textContent.includes('CU2611.SHFE')), 4000)
      e2e.click(cu)
      await new Promise(done => setTimeout(done, 800))
      result.rail = e2e.text('.pt-futures-rail')
      result.contract = document.querySelector('.pt-ticket-form')?.innerText.slice(0, 80) ?? null
      return result
    }
    if (name === 'stock-insufficient') {
      const stockButton = e2e.byText('股票')[0]
      if (stockButton) e2e.click(stockButton)
      await new Promise(done => setTimeout(done, 500))
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      window.__fake.on('order/preview', (payload) => ({
        ...preview,
        symbol: '600519.SH', side: 'buy', type: payload.type ?? 'market', qty: Number(payload.qty) || 1000,
        price: 1318, amountCents: 131800000, commissionCents: 397, stampCents: 0, transferCents: 1318,
        totalFeesCents: 1715, cashAfterCents: -100, availableQty: 0, maxBuyQty: 0,
        quote: { ...quote, last: 1318, marketTs: ts() }, warnings: ['可用资金不足，最多可买 0 股'],
      }))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[0], '600519.SH')
      e2e.setInput(inputs[1], '1000')
      result.title = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && button.disabled && button.title.includes('资金不足') ? button.title : null
      }, 4000)
      return result
    }
    if (name === 'stock-oversell') {
      window.__fake.on('order/preview', (payload) => ({
        ...preview,
        symbol: '600519.SH', side: 'sell', type: 'market', qty: Number(payload.qty) || 200,
        price: 1318, amountCents: 26360000, commissionCents: 79, stampCents: 13180, transferCents: 26,
        totalFeesCents: 13285, cashAfterCents: 100000000, availableQty: 100, maxBuyQty: 0,
        quote: { ...quote, last: 1318, marketTs: ts() }, warnings: ['可卖 100 股，超过部分不可卖'],
      }))
      e2e.click(e2e.byText('卖出')[0])
      await new Promise(done => setTimeout(done, 200))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[0], '600519.SH')
      e2e.setInput(inputs[1], '200')
      result.title = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && button.disabled && button.title.includes('可卖不足') ? button.title : null
      }, 4000)
      return result
    }
    if (name === 'stock-limit-band') {
      window.__fake.on('order/preview', (payload) => ({
        ...preview,
        symbol: '600519.SH', side: 'buy', type: 'limit', qty: 100,
        price: Number(payload.limitPrice) || 2000, amountCents: 20000000,
        commissionCents: 60, stampCents: 0, transferCents: 200, totalFeesCents: 260,
        cashAfterCents: 50000000, availableQty: 0, maxBuyQty: 0,
        quote: { ...quote, last: 1318, marketTs: ts() },
        priceLimit: { upper: 1600, lower: 1200, ratio: 0.1, source: 'prev-close' },
        warnings: ['价格超出涨跌停范围 1200.00–1600.00'],
      }))
      e2e.click(e2e.byText('买入')[0])
      e2e.click(e2e.byText('限价')[0])
      await new Promise(done => setTimeout(done, 200))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[0], '600519.SH')
      e2e.setInput(inputs[1], '100')
      e2e.setInput(inputs[2], '2000')
      result.title = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && button.disabled && button.title.includes('涨跌停') ? button.title : null
      }, 4000)
      return result
    }
    if (name === 'stock-no-quote') {
      const stockButton = e2e.byText('股票')[0]
      if (stockButton) e2e.click(stockButton)
      await new Promise(done => setTimeout(done, 500))
      e2e.click(e2e.byText('市价')[0])
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(tab => tab.innerText === '交易')
      if (tradeTab) e2e.click(tradeTab)
      await new Promise(done => setTimeout(done, 300))
      window.__fake.on('market/quote', () => ({ state: 'failed', quotes: [], notice: '行情暂不可用' }))
      window.__fake.on('order/preview', (payload) => ({
        symbol: payload.symbol ?? '600000.SH', side: payload.side ?? 'buy', type: 'market',
        qty: payload.qty ?? 100, price: 0, amountCents: 0, commissionCents: 0, stampCents: 0,
        transferCents: 0, totalFeesCents: 0, cashAfterCents: 100000000, availableQty: 0, maxBuyQty: 0,
        quote: null, warnings: ['没有可用行情，请填写参考价或改用限价单'],
      }))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[0], '600000')
      e2e.setInput(inputs[1], '100')
      result.title = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && button.disabled && button.title.includes('无行情') ? button.title : null
      }, 4000)
      result.preview = await e2e.wait(() => {
        const text = document.querySelector('.pt-preview-pane')?.innerText ?? ''
        return text.includes('没有可用行情') ? text : null
      }, 4000)
      return result
    }
    if (name === 'futures-no-quote') {
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(tab => tab.innerText === '交易')
      if (tradeTab) e2e.click(tradeTab)
      await new Promise(done => setTimeout(done, 300))
      window.__fake.on('futures/quote', () => ({ state: 'failed', quotes: [], notice: '行情暂不可用' }))
      window.__fake.on('futures/preview', (payload) => ({
        symbol: payload.symbol ?? 'CU2611.SHFE', side: 'long', offset: 'open', type: 'market', qty: 1,
        price: 0, multiplier: 5, amountCents: 0, marginCents: 0, feesCents: 0, cashAfterCents: 100000000,
        equityAfter: 100000000, riskRatioAfter: 0, maxOpenQty: 0, availableCloseQty: 0,
        quote: null, session: { phase: 'trading', tradeDate: '2026-10-22', canSubmit: true, canMatch: true },
        warnings: ['没有可用行情，暂不可开仓'],
      }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.title = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && button.disabled && button.title.includes('等待行情') ? button.title : null
      }, 4000)
      result.preview = await e2e.wait(() => {
        const text = document.querySelector('.pt-preview-pane')?.innerText ?? ''
        return text.includes('没有可用行情') ? text : null
      }, 4000)
      return result
    }
    if (name === 'stock-suspended') {
      window.__fake.on('order/preview', (payload) => ({
        ...preview,
        symbol: '600519.SH', side: 'buy', type: 'market', qty: 100,
        price: 1318, amountCents: 13180000, commissionCents: 39, stampCents: 0, transferCents: 13,
        totalFeesCents: 52, cashAfterCents: 80000000, availableQty: 0, maxBuyQty: 0,
        quote: { ...quote, status: 'suspended', last: 1318, marketTs: ts() },
        warnings: ['停牌，暂不可交易'],
      }))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[0], '600519')
      e2e.setInput(inputs[1], '100')
      result.title = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && button.disabled && button.title.includes('停牌') ? button.title : null
      }, 4000)
      return result
    }
    if (name === 'stock-auction-close') {
      window.__fake.on('market/status', () => ({ phase: 'auction_close', tradeDate: '2026-10-22', canSubmit: true, canMatch: false }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      await new Promise(done => setTimeout(done, 300))
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      e2e.click(e2e.byText('限价')[0])
      await new Promise(done => setTimeout(done, 200))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[1], '100')
      e2e.setInput(inputs[2], '10.5')
      result.title = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && button.disabled && button.title.includes('收盘竞价') ? button.title : null
      }, 4000)
      result.header = e2e.text('.pt-sub')
      window.__fake.on('market/status', () => ({ phase: 'continuous_am', tradeDate: '2026-10-22', canSubmit: true, canMatch: true }))
      return result
    }
    if (name === 'stock-preopen') {
      window.__fake.on('order/preview', (payload) => ({
        ...preview,
        symbol: '600519.SH', side: 'buy', type: 'limit', qty: 100, price: 10.5,
        amountCents: 105000, commissionCents: 5, stampCents: 0, transferCents: 1,
        totalFeesCents: 6, cashAfterCents: 90000000, availableQty: 0, maxBuyQty: 900,
        quote: { ...quote, status: 'trading', last: 10.5, marketTs: ts() },
        warnings: [],
      }))
      window.__fake.on('market/status', () => ({ phase: 'pre_open', tradeDate: '2026-10-23', canSubmit: true, canMatch: false }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      await new Promise(done => setTimeout(done, 300))
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      e2e.click(e2e.byText('限价')[0])
      await new Promise(done => setTimeout(done, 200))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[1], '100')
      e2e.setInput(inputs[2], '10.5')
      await new Promise(done => setTimeout(done, 500))
      const submit = document.querySelector('.pt-ticket-submit')
      result.enabled = submit ? !submit.disabled : null
      result.title = submit?.title ?? null
      result.header = e2e.text('.pt-sub')
      window.__fake.on('market/status', () => ({ phase: 'continuous_am', tradeDate: '2026-10-22', canSubmit: true, canMatch: true }))
      return result
    }
    if (name === 'review-race2') {
      window.__remount('none')
      await new Promise(done => setTimeout(done, 600))
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '复盘')
      e2e.click(tab)
      await e2e.wait(() => document.querySelector('.pt-chart-wrap'))
      window.__fake.on('review/get', async payload => {
        const fast = payload.period === '30d'
        await new Promise(done => setTimeout(done, fast ? 50 : 400))
        return {
          equityCurve: [{ date: '2026-10-22', equity: 100000 }],
          maxDrawdownPct: 0, tradeCount: fast ? 30 : 7, buyCount: 0, sellCount: 0,
          totalFees: 0, realizedPnl: 0, days: 0,
        }
      })
      e2e.click(e2e.byText('7 天')[0])
      await new Promise(done => setTimeout(done, 60))
      e2e.click(e2e.byText('30 天')[0])
      await new Promise(done => setTimeout(done, 700))
      result.stats = [...document.querySelectorAll('.pt-stat')].map(item => item.innerText)
      return result
    }
    if (name === 'flat-default-symbol') {
      window.__fake.on('account/get', () => ({ ...window.__baseStockAccount, positions: [] }))
      window.__remount('none')
      result.symbol = await e2e.wait(() => {
        const value = document.querySelector('.pt-ticket-form input')?.value ?? ''
        return value === '600519.SH' ? value : null
      }, 4000)
      result.takeButton = Boolean(document.querySelector('.pt-take-btn'))
      window.__fake.on('account/get', () => window.__baseStockAccount)
      return result
    }
    if (name === 'locked-account') {
      const stockButton = e2e.byText('股票')[0]
      if (stockButton) e2e.click(stockButton)
      await new Promise(done => setTimeout(done, 500))
      const stockTrade = [...document.querySelectorAll('.pt-tab')].find(tab => tab.innerText === '交易')
      if (stockTrade) e2e.click(stockTrade)
      window.__fake.on('account/get', () => ({
        accountId: 'default', currency: 'CNY', initialCash: 1000000, cash: 1000000,
        marketValue: 0, equity: 1000000, pnl: 0, pnlPct: 0, todayPnl: 0,
        tradeDate: '2026-10-22', blocked: true,
        blockedReason: 'events.jsonl 第 3 行校验失败：未知事件类型',
        ledgerPath: '/tmp/paper-trading/events.jsonl',
        positions: [], settings: { ...DEFAULT_FUTURES_SETTINGS },
      }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.blocked = await e2e.wait(() => {
        const text = document.querySelector('.pt-blocked')?.innerText ?? ''
        return text.length > 0 ? text : null
      }, 4000)
      const submit = document.querySelector('.pt-ticket-submit')
      result.submitDisabled = submit?.disabled ?? null
      result.submitTitle = submit?.title ?? null
      result.exportButton = e2e.byText('导出账本').length
      result.copyButton = e2e.byText('复制路径').length
      return result
    }
    if (name === 'futures-locked') {
      const futuresButton = e2e.byText('期货')[0]
      if (futuresButton) e2e.click(futuresButton)
      await new Promise(done => setTimeout(done, 500))
      const futuresTrade = [...document.querySelectorAll('.pt-tab')].find(tab => tab.innerText === '交易')
      if (futuresTrade) e2e.click(futuresTrade)
      window.__fake.on('futures/account/get', () => ({
        accountId: 'futures', currency: 'CNY', initialCash: 1000000, cash: 1000000,
        margin: 0, equity: 1000000, pnl: 0, pnlPct: 0, todayPnl: 0, riskRatio: 0,
        tradeDate: '2026-10-22', blocked: true,
        blockedReason: 'events.jsonl 第 5 行校验失败：未知事件类型',
        ledgerPath: '/tmp/paper-trading/futures/events.jsonl',
        positions: [], settings: { ...DEFAULT_FUTURES_SETTINGS },
      }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.blocked = await e2e.wait(() => {
        const text = document.querySelector('.pt-blocked')?.innerText ?? ''
        return text.length > 0 ? text : null
      }, 4000)
      result.exportButton = e2e.byText('导出账本').length
      result.copyButton = e2e.byText('复制路径').length
      const copy = e2e.byText('复制路径')[0]
      if (copy) e2e.click(copy)
      result.copyNotice = await e2e.wait(() => {
        const text = [...document.querySelectorAll('.pt-note')].map(node => node.innerText).find(item => item.includes('账本路径') || item.includes('已复制账本路径'))
        return text ?? null
      }, 3000)
      const submit = document.querySelector('.pt-ticket-submit')
      result.hasTicket = Boolean(submit)
      result.submitDisabled = submit?.disabled ?? null
      result.submitTitle = submit?.title ?? null
      return result
    }
    if (name === 'market-closed') {
      const stockButton = e2e.byText('股票')[0]
      if (stockButton) e2e.click(stockButton)
      await new Promise(done => setTimeout(done, 500))
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText.startsWith('行情'))
      e2e.click(tab)
      window.__fake.on('market/status', () => ({ phase: 'closed', tradeDate: '2026-10-22', canSubmit: true, canMatch: false }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.note = await e2e.wait(() => {
        const node = [...document.querySelectorAll('.pt-note')].find(el => el.innerText.includes('非交易时段'))
        return node ? node.innerText.trim() : null
      }, 4000)
      window.__fake.on('market/status', () => ({ phase: 'continuous_am', tradeDate: '2026-10-22', canSubmit: true, canMatch: true }))
      return result
    }
    if (name === 'market-auction') {
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText.startsWith('行情'))
      if (tab) e2e.click(tab)
      window.__fake.on('market/status', () => ({ phase: 'auction_close', tradeDate: '2026-10-22', canSubmit: false, canMatch: false }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.note = await e2e.wait(() => {
        const node = [...document.querySelectorAll('.pt-note')].find(el => el.innerText.includes('收盘竞价中'))
        return node ? node.innerText.trim() : null
      }, 4000)
      window.__fake.on('market/status', () => ({ phase: 'continuous_am', tradeDate: '2026-10-22', canSubmit: true, canMatch: true }))
      return result
    }
    if (name === 'market-preopen') {
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText.startsWith('行情'))
      if (tab) e2e.click(tab)
      window.__fake.on('market/status', () => ({ phase: 'pre_open', tradeDate: '2026-10-23', canSubmit: true, canMatch: false }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.note = await e2e.wait(() => {
        const node = [...document.querySelectorAll('.pt-note')].find(el => el.innerText.includes('集合竞价中'))
        return node ? node.innerText.trim() : null
      }, 4000)
      window.__fake.on('market/status', () => ({ phase: 'continuous_am', tradeDate: '2026-10-22', canSubmit: true, canMatch: true }))
      return result
    }
    if (name === 'place-retry') {
      window.__fake.on('account/get', () => window.__baseStockAccount)
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      await new Promise(done => setTimeout(done, 500))
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      const marketType = e2e.byText('市价')[0]
      if (!marketType) throw new Error('place-retry: no 市价; tabs=' + [...document.querySelectorAll('.pt-tab')].map(tab => tab.innerText).join(','))
      e2e.click(marketType)
      await new Promise(done => setTimeout(done, 200))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[0], '600519')
      e2e.setInput(inputs[1], '100')
      window.__placeIds = []
      let calls = 0
      window.__fake.on('order/place', (payload) => {
        window.__placeIds.push(payload.requestId)
        calls += 1
        if (calls === 1) return { __error: { code: 'INTERNAL', message: '网络中断' } }
        return {
          id: 'o-retry', requestId: payload.requestId, symbol: '600519.SH', side: 'buy', type: 'market',
          qty: 100, status: 'filled', fillPrice: 1318.49, feesCents: 514, createdAt: ts(), updatedAt: ts(),
        }
      })
      const submit = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && !button.disabled ? button : null
      }, 5000)
      if (!submit) throw new Error('place-retry: submit disabled; title=' + (document.querySelector('.pt-ticket-submit')?.title ?? 'none'))
      e2e.click(submit)
      result.failure = await e2e.wait(() => {
        const text = document.querySelector('.pt-receipt')?.innerText ?? null
        return text !== null && text.includes('网络中断') ? text : null
      }, 4000)
      e2e.click(submit)
      result.receipt = await e2e.wait(() => {
        const text = document.querySelector('.pt-receipt')?.innerText ?? null
        return text !== null && text.includes('成交') ? text : null
      }, 5000)
      result.ids = window.__placeIds.slice()
      return result
    }
    if (name === 'place-double') {
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 200))
      e2e.click(e2e.byText('市价')[0])
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[1], '100')
      window.__placeCalls = 0
      window.__fake.on('order/place', async (payload) => {
        window.__placeCalls += 1
        await new Promise(done => setTimeout(done, 200))
        return {
          id: 'o-double', requestId: payload.requestId, symbol: '600519.SH', side: 'buy', type: 'market',
          qty: 100, status: 'filled', fillPrice: 1318.49, feesCents: 514, createdAt: ts(), updatedAt: ts(),
        }
      })
      const submit = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && !button.disabled ? button : null
      }, 5000)
      e2e.click(submit)
      e2e.click(submit)
      result.receipt = await e2e.wait(() => {
        const text = document.querySelector('.pt-receipt')?.innerText ?? null
        return text !== null && text.includes('成交') ? text : null
      }, 5000)
      result.calls = window.__placeCalls
      return result
    }
    if (name === 'futures-contract-stale') {
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      window.__fake.on('futures/contracts', () => ({
        state: 'stale', notice: '合约索引为缓存', contracts: [futuresContract, futuresContract2],
      }))
      const search = e2e.byText('搜索')[0]
      if (search) e2e.click(search)
      result.note = await e2e.wait(() => {
        const node = [...document.querySelectorAll('.pt-note')].find(el => el.innerText.includes('合约索引为缓存'))
        return node ? node.innerText.trim() : null
      }, 4000)
      window.__fake.on('futures/contracts', () => ({ state: 'ok', contracts: [futuresContract, futuresContract2] }))
      return result
    }
    if (name === 'futures-search-race') {
      window.__fake.on('futures/contracts', async (payload) => {
        if (payload.query === 'RB') {
          await new Promise(done => setTimeout(done, 400))
          return { state: 'ok', contracts: [futuresContract] }
        }
        if (payload.query === 'CU') {
          await new Promise(done => setTimeout(done, 50))
          return { state: 'ok', contracts: [futuresContract2] }
        }
        return { state: 'ok', contracts: [] }
      })
      const input = document.querySelector('input[placeholder^="合约代码"]')
      const enter = element => element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      e2e.setInput(input, 'RB')
      await new Promise(done => setTimeout(done, 50))
      enter(input)
      await new Promise(done => setTimeout(done, 60))
      e2e.setInput(input, 'CU')
      await new Promise(done => setTimeout(done, 50))
      enter(input)
      await e2e.wait(() => (document.querySelector('.pt-main')?.innerText ?? '').includes('CU2611'), 4000)
      await new Promise(done => setTimeout(done, 600))
      result.results = [...document.querySelectorAll('.pt-contract-option')].map(button => button.innerText).join('|')
      window.__fake.on('futures/contracts', () => ({ state: 'ok', contracts: [futuresContract, futuresContract2] }))
      return result
    }
    if (name === 'futures-search-auto') {
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      const findInput = () => document.querySelector('input[placeholder^="合约代码"]')
      const input = findInput()
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(done => setTimeout(done, 60))
      // Clicking the empty field alone opens the menu and loads the contract index.
      e2e.click(input)
      result.openedOnClick = await e2e.wait(() => document.querySelector('.pt-contract-menu') && document.querySelectorAll('.pt-contract-option').length >= 2 ? true : null, 4000) === true
      const queries = []
      window.__fake.on('futures/contracts', (payload) => {
        queries.push(payload.query ?? '')
        if (payload.query === '螺纹') return { state: 'ok', contracts: [futuresContract] }
        return { state: 'ok', contracts: [futuresContract, futuresContract2] }
      })
      // Typing searches after the debounce; no Search click or Enter is sent.
      e2e.setInput(input, '螺纹')
      result.autoFiltered = await e2e.wait(() => {
        const options = [...document.querySelectorAll('.pt-contract-option')]
        return options.length === 1 && options[0].innerText.includes('螺纹钢2611') ? options[0].innerText : null
      }, 4000)
      result.autoQuerySent = queries.includes('螺纹')
      // Clicking outside closes the popup without clearing the selected contract.
      e2e.click(document.querySelector('.pt-title'))
      await new Promise(done => setTimeout(done, 150))
      result.closedOutside = document.querySelector('.pt-contract-menu') === null
      // Re-clicking the field reopens it; Escape closes it again.
      e2e.click(input)
      result.reopened = await e2e.wait(() => document.querySelector('.pt-contract-menu') && document.querySelectorAll('.pt-contract-option').length >= 1 ? true : null, 4000) === true
      // Escape still closes the menu when focus has left the input.
      input.blur()
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(done => setTimeout(done, 100))
      result.closedEscape = document.querySelector('.pt-contract-menu') === null
      // Reopen, clear the query, move highlight with arrows and pick RB with Enter.
      e2e.click(input)
      await new Promise(done => setTimeout(done, 120))
      e2e.setInput(input, '')
      await e2e.wait(() => document.querySelectorAll('.pt-contract-option').length >= 2 ? true : null, 4000)
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      await new Promise(done => setTimeout(done, 50))
      result.keyboardSecond = document.querySelector('.pt-contract-option[data-highlight="true"]')?.innerText ?? ''
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await new Promise(done => setTimeout(done, 200))
      result.selectedRail = e2e.text('.pt-futures-rail').replace(/\n/g, ' ')
      result.closedOnSelect = document.querySelector('.pt-contract-menu') === null
      result.queryCleared = findInput()?.value === ''
      result.focusAfterSelect = document.activeElement === findInput()
      // Restore RB as the selected contract for the following scenarios.
      e2e.click(findInput())
      await e2e.wait(() => document.querySelectorAll('.pt-contract-option').length >= 2 ? true : null, 4000)
      const rbOption = [...document.querySelectorAll('.pt-contract-option')].find(option => option.innerText.includes('RB2611.SHFE'))
      if (rbOption) e2e.click(rbOption)
      await new Promise(done => setTimeout(done, 150))
      window.__fake.on('futures/contracts', () => ({ state: 'ok', contracts: [futuresContract, futuresContract2] }))
      return result
    }
    if (name === 'futures-search-debounce-close') {
      const input = document.querySelector('input[placeholder^="合约代码"]')
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(done => setTimeout(done, 60))
      const calls = []
      window.__fake.on('futures/contracts', async (payload) => {
        calls.push(payload.query ?? '')
        await new Promise(done => setTimeout(done, 30))
        return { state: 'ok', contracts: [futuresContract, futuresContract2] }
      })
      e2e.click(input)
      await e2e.wait(() => document.querySelectorAll('.pt-contract-option').length >= 2 ? true : null, 4000)
      // Escape during the debounce window must cancel the timer, not let it reopen the menu.
      e2e.setInput(input, '螺纹')
      await new Promise(done => setTimeout(done, 40))
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(done => setTimeout(done, 450))
      result.closedAfterDebounceEsc = document.querySelector('.pt-contract-menu') === null
      result.escQueryCancelled = !calls.includes('螺纹') && document.querySelector('input[placeholder^="合约代码"]').value === '螺纹'
      // Clicking outside during the debounce window does the same.
      e2e.click(input)
      await e2e.wait(() => document.querySelectorAll('.pt-contract-option').length >= 1 ? true : null, 4000)
      e2e.setInput(input, 'CU')
      await new Promise(done => setTimeout(done, 40))
      e2e.click(document.querySelector('.pt-title'))
      await new Promise(done => setTimeout(done, 450))
      result.closedAfterDebounceOutside = document.querySelector('.pt-contract-menu') === null
      result.outsideQueryCancelled = !calls.includes('CU')
      // Leave the picker clean for the next scenario.
      e2e.setInput(input, '')
      await new Promise(done => setTimeout(done, 40))
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(done => setTimeout(done, 60))
      window.__fake.on('futures/contracts', () => ({ state: 'ok', contracts: [futuresContract, futuresContract2] }))
      return result
    }
    if (name === 'futures-search-debounce-race') {
      const input = document.querySelector('input[placeholder^="合约代码"]')
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(done => setTimeout(done, 60))
      const calls = []
      window.__fake.on('futures/contracts', async (payload) => {
        calls.push(payload.query ?? '')
        if ((payload.query ?? '') === '') {
          // Old full-list request returns during the debounce window with CU first.
          await new Promise(done => setTimeout(done, 120))
          return { state: 'ok', contracts: [futuresContract2, futuresContract] }
        }
        if (payload.query === '螺纹') {
          await new Promise(done => setTimeout(done, 20))
          return { state: 'ok', contracts: [futuresContract] }
        }
        return { state: 'ok', contracts: [] }
      })
      e2e.click(input)
      await new Promise(done => setTimeout(done, 30))
      e2e.setInput(input, '螺纹')
      await new Promise(done => setTimeout(done, 140))
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await e2e.wait(() => {
        const options = [...document.querySelectorAll('.pt-contract-option')]
        return options.length === 1 && options[0].innerText.includes('RB2611.SHFE') ? true : null
      }, 4000)
      await new Promise(done => setTimeout(done, 250))
      result.options = [...document.querySelectorAll('.pt-contract-option')].map(option => option.innerText).join('|')
      result.calls = calls.join(',')
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await new Promise(done => setTimeout(done, 150))
      result.selectedRail = e2e.text('.pt-futures-rail').replace(/\n/g, ' ')
      window.__fake.on('futures/contracts', () => ({ state: 'ok', contracts: [futuresContract, futuresContract2] }))
      return result
    }
    if (name === 'futures-search-retry') {
      const input = document.querySelector('input[placeholder^="合约代码"]')
      e2e.setInput(input, '')
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(done => setTimeout(done, 60))
      let attempts = 0
      window.__fake.on('futures/contracts', async () => {
        attempts += 1
        if (attempts === 1) return { __error: { code: 'INTERNAL', message: '模拟合约索引失败' } }
        return { state: 'ok', contracts: [futuresContract, futuresContract2] }
      })
      e2e.click(input)
      const errorNode = await e2e.wait(() => document.querySelector('.pt-contract-menu-error')?.innerText.includes('模拟合约索引失败') ? document.querySelector('.pt-contract-menu-error') : null, 4000)
      result.inlineError = errorNode !== null
      result.noFalseEmpty = !(document.querySelector('.pt-contract-menu')?.innerText ?? '').includes('没有匹配的合约')
      result.globalBanner = document.querySelector('.pt-inner .pt-error')?.innerText ?? null
      result.firstAttempts = attempts
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(done => setTimeout(done, 60))
      // Reopening after an error retries instead of staying failed.
      e2e.click(input)
      result.retried = await e2e.wait(() => document.querySelectorAll('.pt-contract-option').length >= 2 ? true : null, 4000) === true
      result.attempts = attempts
      result.errorCleared = document.querySelector('.pt-contract-menu-error') === null
      const rbOption = [...document.querySelectorAll('.pt-contract-option')].find(option => option.innerText.includes('RB2611.SHFE'))
      if (rbOption) e2e.click(rbOption)
      await new Promise(done => setTimeout(done, 150))
      window.__fake.on('futures/contracts', () => ({ state: 'ok', contracts: [futuresContract, futuresContract2] }))
      return result
    }
    if (name === 'futures-search-long') {
      const input = document.querySelector('input[placeholder^="合约代码"]')
      e2e.setInput(input, '长列表')
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(done => setTimeout(done, 60))
      const many = Array.from({ length: 20 }, (_, index) => ({
        symbol: `RB${2610 + index}.SHFE`, name: `螺纹钢${2610 + index}`, product: 'rb', exchange: 'SHFE', multiplier: 10, tickSize: 1,
      }))
      window.__fake.on('futures/contracts', () => ({ state: 'ok', contracts: many }))
      e2e.click(input)
      await e2e.wait(() => document.querySelectorAll('.pt-contract-option').length >= 20 ? true : null, 4000)
      for (let index = 0; index < 15; index += 1) {
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
        await new Promise(done => setTimeout(done, 20))
      }
      const menu = document.querySelector('.pt-contract-menu')
      const active = document.querySelector('.pt-contract-option[data-highlight="true"]')
      const menuRect = menu.getBoundingClientRect()
      const activeRect = active.getBoundingClientRect()
      result.scrollTop = menu.scrollTop
      result.activeText = active.innerText
      result.activeVisible = activeRect.top >= menuRect.top - 1 && activeRect.bottom <= menuRect.bottom + 1
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(done => setTimeout(done, 80))
      window.__fake.on('futures/contracts', () => ({ state: 'ok', contracts: [futuresContract, futuresContract2] }))
      return result
    }
    if (name === 'futures-search-empty-notice') {
      const input = document.querySelector('input[placeholder^="合约代码"]')
      e2e.setInput(input, '不可用')
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(done => setTimeout(done, 60))
      let attempts = 0
      window.__fake.on('futures/contracts', async () => {
        attempts += 1
        if (attempts === 1) return { state: 'stale', contracts: [], notice: '合约索引不可用：期货行情暂不可用' }
        return { state: 'ok', contracts: [futuresContract, futuresContract2] }
      })
      e2e.click(input)
      await e2e.wait(() => (document.querySelector('.pt-contract-menu')?.innerText ?? '').includes('合约索引不可用') ? true : null, 4000)
      const firstMenuText = document.querySelector('.pt-contract-menu')?.innerText ?? ''
      result.noticeShown = firstMenuText.includes('合约索引不可用')
      result.noContradiction = !firstMenuText.includes('没有匹配的合约')
      result.firstAttempts = attempts
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await new Promise(done => setTimeout(done, 60))
      // Reopening an unavailable index retries rather than sticking on an empty notice.
      e2e.click(input)
      result.retried = await e2e.wait(() => document.querySelectorAll('.pt-contract-option').length >= 2 ? true : null, 4000) === true
      result.attempts = attempts
      const rbOption = [...document.querySelectorAll('.pt-contract-option')].find(option => option.innerText.includes('RB2611.SHFE'))
      if (rbOption) e2e.click(rbOption)
      await new Promise(done => setTimeout(done, 150))
      window.__fake.on('futures/contracts', () => ({ state: 'ok', contracts: [futuresContract, futuresContract2] }))
      return result
    }
    if (name === 'stock-quote-stale') {
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[0], '600519')
      e2e.setInput(inputs[1], '')
      window.__fake.on('market/quote', () => ({
        state: 'stale', notice: '行情为缓存数据',
        quotes: [{ ...quote, last: 1320, marketTs: ts() }],
      }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.note = await e2e.wait(() => {
        const text = document.querySelector('.pt-quote')?.innerText ?? ''
        return text.includes('缓存') ? text : null
      }, 4000)
      window.__fake.on('market/quote', () => ({ state: 'ok', quotes: [{ ...quote, last: window.__quoteLast ?? quote.last, marketTs: ts() }] }))
      return result
    }
    if (name === 'futures-place-retry') {
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      e2e.click(e2e.byText('限价')[0])
      await new Promise(done => setTimeout(done, 200))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[0], '1')
      e2e.setInput(inputs[1], '3300')
      window.__futuresPlaceIds = []
      let calls = 0
      window.__fake.on('futures/order', (payload) => {
        window.__futuresPlaceIds.push(payload.requestId)
        calls += 1
        if (calls === 1) return { __error: { code: 'INTERNAL', message: '网络中断' } }
        return {
          id: 'f-retry', requestId: payload.requestId, symbol: payload.draft.symbol, name: '沪铜2611',
          side: 'long', offset: 'open', type: 'limit', qty: 1, limitPrice: 3300, status: 'filled',
          fillPrice: 3300, marginCents: 165000, feesCents: 500, createdAt: ts(), updatedAt: ts(),
        }
      })
      const submit = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && !button.disabled ? button : null
      }, 5000)
      if (!submit) throw new Error('futures-place-retry: submit disabled; title=' + (document.querySelector('.pt-ticket-submit')?.title ?? 'none'))
      e2e.click(submit)
      result.failure = await e2e.wait(() => {
        const text = document.querySelector('.pt-receipt')?.innerText ?? null
        return text !== null && text.includes('网络中断') ? text : null
      }, 4000)
      e2e.click(submit)
      result.receipt = await e2e.wait(() => {
        const text = document.querySelector('.pt-receipt')?.innerText ?? null
        return text !== null && text.includes('成交') ? text : null
      }, 5000)
      result.ids = window.__futuresPlaceIds.slice()
      return result
    }
    if (name === 'account-retry') {
      window.__fake.on('account/get', () => ({ __error: { code: 'INTERNAL', message: '账本读取失败' } }))
      window.__remount('fresh')
      result.error = await e2e.wait(() => {
        const text = document.querySelector('.pt-error')?.innerText ?? null
        return text !== null && text.includes('账本读取失败') ? text : null
      }, 4000)
      result.retry = e2e.byText('重试').length
      window.__fake.on('account/get', () => window.__baseStockAccount)
      e2e.click(e2e.byText('重试')[0])
      result.loaded = await e2e.wait(() => {
        const text = document.querySelector('.pt-root')?.innerText ?? ''
        return text.includes('运行中') && text.includes('总资产') ? text : null
      }, 4000)
      return result
    }
    if (name === 'futures-account-retry') {
      window.__fake.on('futures/account/get', () => ({ __error: { code: 'INTERNAL', message: '期货账本读取失败' } }))
      window.__remount('fresh')
      await new Promise(done => setTimeout(done, 800))
      const futuresButton = await e2e.wait(() => e2e.byText('期货')[0] ?? null, 4000)
      if (!futuresButton) throw new Error('futures-account-retry: no futures switch')
      e2e.click(futuresButton)
      result.error = await e2e.wait(() => {
        const text = document.querySelector('.pt-error')?.innerText ?? null
        return text !== null && text.includes('期货账本读取失败') ? text : null
      }, 5000)
      result.retry = e2e.byText('重试').length
      window.__fake.on('futures/account/get', () => futuresState.account)
      e2e.click(e2e.byText('重试')[0])
      result.loaded = await e2e.wait(() => {
        const text = document.querySelector('.pt-root')?.innerText ?? ''
        return text.includes('总权益') && text.includes('运行中') ? text : null
      }, 5000)
      return result
    }
    if (name === 'slot-identity') {
      const stockButton = e2e.byText('股票')[0]
      if (stockButton) e2e.click(stockButton)
      await new Promise(done => setTimeout(done, 500))
      window.__remount('identity')
      await new Promise(done => setTimeout(done, 700))
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      // A chart identity is a viewer state, not an order: the ticket keeps the
      // account default until the user asks for the chart's instrument.
      result.symbolBefore = document.querySelector('.pt-ticket-form input')?.value ?? null
      result.takeButton = Boolean(document.querySelector('.pt-take-btn'))
      result.takeLabel = e2e.text('.pt-take-btn .pt-take-label')
      result.railTitle = e2e.text('.pt-kline-title .pt-card-title')
      result.railSub = e2e.text('.pt-kline-title .pt-note')
      const take = document.querySelector('.pt-take-btn')
      if (take) take.click()
      await new Promise(done => setTimeout(done, 200))
      result.symbolAfter = document.querySelector('.pt-ticket-form input')?.value ?? null
      result.takeLabelAfter = e2e.text('.pt-take-btn .pt-take-label')
      // The second press is a no-op that says so, in place.
      if (take) take.click()
      await new Promise(done => setTimeout(done, 100))
      result.sameLabel = e2e.text('.pt-take-btn .pt-take-label')
      return result
    }
    if (name === 'slot-shadow') {
      // dsh_kline draws inside `host.attachShadow()`; a health check that only
      // reads the light DOM judges that slot empty and replaces a working chart.
      window.__remount('shadow')
      const stockButton = e2e.byText('股票')[0]
      if (stockButton) e2e.click(stockButton)
      await e2e.wait(() => document.querySelector('.pt-kline-rail'))
      await new Promise(done => setTimeout(done, 800))
      result.slotMounted = Boolean(document.querySelector('.pt-kline-slot'))
      result.shadowCanvas = Boolean(document.querySelector('.dsh-kline-native-host')?.shadowRoot?.querySelector('canvas'))
      // Stay mounted past the fallback deadline: the slot must survive it.
      await new Promise(done => setTimeout(done, 7000))
      result.slotAfterDeadline = Boolean(document.querySelector('.pt-kline-slot'))
      result.fallbackAfterDeadline = Boolean(document.querySelector('.pt-kline-body .pt-chart'))
      result.hintAfterDeadline = e2e.text('.pt-kline-hint')
      window.__remount('none')
      await new Promise(done => setTimeout(done, 500))
      return result
    }
    if (name === 'slot-fallback') {
      window.__remount('empty')
      const stockButton = e2e.byText('股票')[0]
      if (stockButton) e2e.click(stockButton)
      await e2e.wait(() => document.querySelector('.pt-kline-rail'))
      await new Promise(done => setTimeout(done, 500))
      result.loadingHint = e2e.text('.pt-kline-hint')
      // Simulate the real failure: a loading text that disappears, then an
      // empty host. Text must not stop the fallback timer.
      const host = document.querySelector('.dsh-kline-native-host')
      if (host) {
        host.textContent = '加载中…'
        setTimeout(() => { host.textContent = '' }, 900)
      }
      await new Promise(done => setTimeout(done, 7500))
      result.panelAlive = Boolean(document.querySelector('.pt-root'))
      result.chart = Boolean(document.querySelector('.pt-kline-body .pt-chart'))
      result.hint = e2e.text('.pt-kline-hint')
      result.retryButton = Boolean(e2e.byText('重试 K 线')[0])
      result.railTitle = e2e.text('.pt-kline-title .pt-card-title')
      result.railSub = e2e.text('.pt-kline-title .pt-note')
      window.__remount('none')
      await new Promise(done => setTimeout(done, 500))
      return result
    }
    if (name === 'futures-switch') {
      const switchButton = [...document.querySelectorAll('.pt-seg[aria-label="账户"] button')]
        .find(button => button.textContent.trim() === '期货')
      if (!switchButton) throw new Error('account switch missing')
      e2e.click(switchButton)
      result.head = await e2e.wait(() => e2e.text('.pt-head').includes('期货 ·') ? e2e.text('.pt-head').replace(/\n/g, ' ') : null)
      await e2e.wait(() => [...document.querySelectorAll('.pt-tab')].some(el => el.textContent.trim() === '分析持仓'), 4000)
      result.tabs = [...document.querySelectorAll('.pt-tab')].map(el => el.textContent.trim())
      // Product default is the futures holdings board; legacy ticket scenarios enter Trade explicitly.
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(el => el.textContent.trim() === '交易')
      if (tradeTab) e2e.click(tradeTab)
      await e2e.wait(() => document.querySelector('.pt-workspace-futures'))
      result.stats = [...document.querySelectorAll('.pt-stat')].map(el => el.innerText.replace(/\n/g, ' '))
      result.previewText = e2e.text('.pt-preview-pane')
      result.submitTitle = document.querySelector('.pt-ticket-submit')?.title ?? null
      result.meta = e2e.text('.pt-ticket-meta')
      return result
    }
    if (name === 'futures-quote-stale') {
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      window.__fake.on('futures/quote', () => ({
        state: 'stale', notice: '行情为缓存数据',
        quotes: [{ ...futuresQuote, last: 3300, marketTs: ts() }],
      }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.note = await e2e.wait(() => {
        const text = document.querySelector('.pt-quote')?.innerText ?? ''
        return text.includes('缓存') ? text : null
      }, 4000)
      window.__fake.on('futures/quote', () => ({ state: 'ok', quotes: [{ ...futuresQuote, last: window.__futuresLast ?? futuresQuote.last, marketTs: ts() }] }))
      return result
    }
    if (name === 'futures-search') {
      const search = e2e.byText('搜索')[0]
      if (!search) throw new Error('search button missing')
      e2e.click(search)
      const hit = await e2e.wait(() => [...document.querySelectorAll('button')].find(el => el.textContent.includes('RB2611.SHFE')))
      if (!hit) throw new Error('contract hit missing; calls=' + JSON.stringify(window.__calls.slice(-5)))
      e2e.click(hit)
      result.contract = await e2e.wait(() => e2e.text('.pt-futures-rail').includes('乘数') ? e2e.text('.pt-futures-rail').replace(/\n/g, ' ') : null)
      result.calls = window.__calls.slice(-8)
      return result
    }
    if (name === 'futures-preview') {
      result.quoteLine = e2e.text('.pt-quote')
      result.preview = await e2e.wait(() => {
        const pane = document.querySelector('.pt-preview-pane')
        return pane && pane.innerText.includes('保证金') ? pane.innerText.replace(/\n/g, ' ') : null
      }, 5000)
      result.calls = window.__calls.slice(-8)
      return result
    }
    if (name === 'futures-submit') {
      const submit = document.querySelector('.pt-ticket-submit')
      result.submitLabel = submit ? submit.textContent.trim() : null
      result.submitDisabled = submit ? submit.disabled : null
      if (submit && !submit.disabled) e2e.click(submit)
      result.receipt = await e2e.wait(() => {
        const receipt = document.querySelector('.pt-receipt')
        return receipt ? receipt.innerText : null
      }, 5000)
      result.book = await e2e.wait(() => {
        const book = e2e.text('.pt-trade-book')
        return book.includes('RB2611.SHFE') ? book.replace(/\n/g, ' ') : null
      }, 5000)
      result.bookName = e2e.text('.pt-trade-book').includes('螺纹钢2611')
      result.bookValue = e2e.text('.pt-trade-book').includes('32,000.00')
      result.calls = window.__calls.slice(-10)
      return result
    }
    if (name === 'futures-positions-close') {
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText.startsWith('持仓'))
      e2e.click(tab)
      await e2e.wait(() => (document.querySelector('.pt-main')?.innerText ?? '').includes('到期日'), 4000)
      result.positionText = e2e.text('.pt-main')
      const close = await e2e.wait(() => [...document.querySelectorAll('.pt-main button')].find(button => button.innerText === '平仓') ?? null, 4000)
      result.found = Boolean(close)
      if (close) close.click()
      await new Promise(done => setTimeout(done, 500))
      result.tab = [...document.querySelectorAll('.pt-tab')].find(item => item.getAttribute('data-active') === 'true')?.innerText ?? null
      result.direction = [...document.querySelectorAll('.pt-ticket-form .pt-seg button')]
        .find(button => button.getAttribute('data-active') === 'true')?.innerText ?? null
      result.qty = document.querySelector('.pt-ticket-form input')?.value ?? null
      return result
    }
    if (name === 'futures-limit') {
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      window.__fake.on('futures/order', (payload) => {
        const draft = payload.draft
        return {
          id: 'f-limit', requestId: payload.requestId, symbol: draft.symbol, name: '螺纹钢2611',
          side: draft.side, offset: draft.offset, type: draft.type, qty: draft.qty,
          limitPrice: draft.limitPrice, status: 'pending', createdAt: ts(), updatedAt: ts(),
        }
      })
      e2e.click(e2e.byText('限价')[0])
      await new Promise(done => setTimeout(done, 200))
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[1], '3300')
      const submit = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && !button.disabled ? button : null
      }, 5000)
      if (!submit) throw new Error('place-retry: submit disabled; title=' + (document.querySelector('.pt-ticket-submit')?.title ?? 'none'))
      e2e.click(submit)
      result.receipt = await e2e.wait(() => {
        const text = document.querySelector('.pt-receipt')?.innerText ?? null
        return text !== null && text.includes('挂单') ? text : null
      }, 5000)
      return result
    }
    if (name === 'futures-cancel') {
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText.startsWith('订单'))
      if (tab) e2e.click(tab)
      const pending = {
        id: 'f-pending', requestId: 'r-f-pending', symbol: 'RB2611.SHFE', name: '螺纹钢2611',
        side: 'long', offset: 'open', type: 'limit', qty: 1, limitPrice: 3000,
        status: 'pending', createdAt: ts(), updatedAt: ts(),
      }
      window.__fake.on('futures/orders', () => [pending])
      window.__fake.on('futures/cancel', (payload) => {
        window.__fake.on('futures/orders', () => [])
        return { ...pending, id: payload.orderId, status: 'canceled', reason: '手动撤单' }
      })
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      const cancel = await e2e.wait(() => e2e.byText('撤单')[0] ?? null, 4000)
      if (cancel) e2e.click(cancel)
      result.empty = await e2e.wait(() => {
        const text = document.querySelector('.pt-main')?.innerText ?? ''
        return text.includes('无挂单') ? text : null
      }, 4000)
      return result
    }
    if (name === 'futures-reset') {
      window.confirm = () => true
      const resetAccount = {
        accountId: 'futures', currency: 'CNY', initialCash: 1000000, cash: 1000000,
        margin: 0, equity: 1000000, pnl: 0, pnlPct: 0, todayPnl: 0, riskRatio: 0,
        tradeDate: '2026-10-22', blocked: false, positions: [],
        settings: { ...DEFAULT_FUTURES_SETTINGS },
      }
      window.__fake.on('futures/account/get', () => resetAccount)
      window.__fake.on('futures/account/reset', () => resetAccount)
      const reset = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '重置')
      if (reset) e2e.click(reset)
      result.notice = await e2e.wait(() => {
        const text = document.querySelector('.pt-inner')?.innerText ?? ''
        return text.includes('期货账户已重置') ? text : null
      }, 4000)
      return result
    }
    if (name === 'futures-limit-band') {
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      const payload = {
        symbol: 'CU2611.SHFE', side: 'long', offset: 'open', type: 'limit', qty: 1, price: 3500, multiplier: 5,
        amountCents: 1750000, marginCents: 175000, feesCents: 500, cashAfterCents: 99000000,
        equityAfter: 100000000, riskRatioAfter: 0.01, maxOpenQty: 10, availableCloseQty: 0,
        limit: { symbol: 'CU2611.SHFE', upper: 3400, lower: 3000, source: 'limit' },
        quote: { ...futuresQuote, symbol: 'CU2611.SHFE', last: 3300 },
        session: { phase: 'trading', tradeDate: '2026-10-22', canSubmit: true, canMatch: true },
        warnings: ['价格超出涨跌停区间 3000–3400'],
      }
      window.__fake.on('futures/preview', () => payload)
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      e2e.setInput(inputs[1], '3500')
      result.title = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && button.disabled && button.title.includes('涨跌停') ? button.title : null
      }, 4000)
      window.__fake.on('futures/preview', futuresPreview)
      return result
    }
    if (name === 'futures-preopen') {
      window.__fake.on('futures/status', () => ({ phase: 'pre_open', tradeDate: '2026-10-23', canSubmit: false, canMatch: false, nextBoundary: '2026-10-23T01:00:00.000Z' }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.header = await e2e.wait(() => {
        const text = document.querySelector('.pt-sub')?.innerText ?? ''
        return text.includes('待开盘') ? text : null
      }, 4000)
      window.__fake.on('futures/status', () => futuresStatus)
      return result
    }
    if (name === 'futures-lunch') {
      window.__fake.on('futures/status', () => ({ phase: 'lunch', tradeDate: '2026-10-23', canSubmit: false, canMatch: false, nextBoundary: '2026-10-23T05:30:00.000Z' }))
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      result.header = await e2e.wait(() => {
        const text = document.querySelector('.pt-sub')?.innerText ?? ''
        return text.includes('休市') ? text : null
      }, 4000)
      window.__fake.on('futures/status', () => futuresStatus)
      return result
    }
    if (name === 'futures-reasons') {
      await new Promise(done => setTimeout(done, 700))
      window.__fake.on('futures/orders', () => [
        {
          id: 'f-reason', requestId: 'r-f-reason', symbol: 'RB2611.SHFE', name: '螺纹钢2611',
          side: 'long', offset: 'open', type: 'limit', qty: 1, limitPrice: 3000,
          status: 'canceled', reason: 'margin_unavailable', note: '期货备注', createdAt: ts(), updatedAt: ts(),
        },
        {
          id: 'f-reason2', requestId: 'r-f-reason2', symbol: 'RB2611.SHFE', name: '螺纹钢2611',
          side: 'long', offset: 'close', type: 'market', qty: 1,
          status: 'canceled', reason: 'insufficient_position', createdAt: ts(), updatedAt: ts(),
        },
      ])
      const refresh = [...document.querySelectorAll('.pt-head button')].find(button => button.innerText === '刷新')
      if (refresh) e2e.click(refresh)
      await new Promise(done => setTimeout(done, 600))
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText.startsWith('订单'))
      e2e.click(tab)
      result.reason = await e2e.wait(() => {
        const text = document.querySelector('.pt-main')?.innerText ?? ''
        return text.includes('可用资金不足') && text.includes('可平不足') ? text : null
      }, 4000)
      window.__fake.on('futures/orders', () => futuresState.orders)
      return result
    }
    if (name === 'futures-product-label') {
      window.__fake.on('futures/review', () => ({
        equityCurve: [], maxDrawdownPct: 0, tradeCount: 1, openCount: 1, closeCount: 0,
        winCount: 0, lossCount: 0, totalFees: 5, realizedPnl: 0,
        byProduct: [{ product: 'rb', tradeCount: 1, realizedPnl: 0 }],
      }))
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '复盘')
      e2e.click(tab)
      result.text = await e2e.wait(() => {
        const text = document.querySelector('.pt-main')?.innerText ?? ''
        return text.includes('RB') ? text : null
      }, 4000)
      window.__fake.on('futures/review', () => ({ equityCurve: [], maxDrawdownPct: 0, tradeCount: 0, openCount: 0, closeCount: 0, winCount: 0, lossCount: 0, totalFees: 0, realizedPnl: 0, byProduct: [] }))
      return result
    }
    if (name === 'futures-review') {
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '复盘')
      if (tab) e2e.click(tab)
      result.body = await e2e.wait(() => {
        const text = document.querySelector('.pt-main')?.innerText ?? ''
        return text.includes('分品种统计') ? text : null
      }, 4000)
      window.__fake.on('futures/review', async payload => {
        const fast = payload.period === '30d'
        await new Promise(done => setTimeout(done, fast ? 50 : 400))
        return {
          equityCurve: [], maxDrawdownPct: 0, tradeCount: fast ? 30 : 7,
          openCount: 0, closeCount: 0, winCount: 0, lossCount: 0,
          totalFees: 0, realizedPnl: 0, byProduct: [],
        }
      })
      e2e.click(e2e.byText('7 天')[0])
      await new Promise(done => setTimeout(done, 60))
      e2e.click(e2e.byText('30 天')[0])
      await new Promise(done => setTimeout(done, 700))
      result.stats = [...document.querySelectorAll('.pt-stat')].map(item => item.innerText)
      return result
    }
    if (name === 'futures-review-poll') {
      const tab = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '复盘')
      if (tab) e2e.click(tab)
      await new Promise(done => setTimeout(done, 400))
      let calls = 0
      window.__fake.on('futures/review', () => {
        calls += 1
        return {
          equityCurve: [], maxDrawdownPct: 0, tradeCount: 0, openCount: 0, closeCount: 0,
          winCount: 0, lossCount: 0, totalFees: 0, realizedPnl: 0, byProduct: [],
        }
      })
      await new Promise(done => setTimeout(done, 6500))
      result.calls = calls
      const trade = [...document.querySelectorAll('.pt-tab')].find(item => item.innerText === '交易')
      if (trade) e2e.click(trade)
      await new Promise(done => setTimeout(done, 300))
      return result
    }
    if (name === 'futures-close') {
      const closeButton = [...document.querySelectorAll('.pt-trade-book button')].find(button => button.innerText === '平仓')
      result.hasClose = Boolean(closeButton)
      if (closeButton) e2e.click(closeButton)
      await new Promise(done => setTimeout(done, 600))
      result.ticket = e2e.text('.pt-ticket-form')
      result.qty = document.querySelector('.pt-ticket-form input')?.value ?? null
      const submit = await e2e.wait(() => {
        const button = document.querySelector('.pt-ticket-submit')
        return button && !button.disabled ? button : null
      }, 5000).catch(() => null)
      result.submitDisabled = submit === null
      if (submit) e2e.click(submit)
      result.receipt = await e2e.wait(() => {
        const text = document.querySelector('.pt-receipt')?.innerText ?? null
        return text !== null && text.includes('平') ? text : null
      }, 5000)
      return result
    }
    if (name === 'code-error-strip') {
      const tradeTab = [...document.querySelectorAll('.pt-tab')].find(tab => tab.innerText === '交易')
      if (tradeTab) e2e.click(tradeTab)
      await new Promise(done => setTimeout(done, 400))
      let failOnce = true
      // 600519.XSH is incomplete, so the ticket probes the quote line before it
      // previews; that is the call the host rejects.
      window.__fake.on('market/quote', () => {
        if (failOnce) {
          failOnce = false
          return { __error: { code: 'INVALID_SYMBOL', message: '代码格式应为 600519 或 600519.SH，收到 600519.XSH' } }
        }
        return { state: 'ok', quotes: [{ ...quote, last: window.__quoteLast ?? quote.last, marketTs: ts() }] }
      })
      const inputs = [...document.querySelectorAll('.pt-ticket-form input')]
      const height = () => Math.round(document.querySelector('.pt-ticket-card').getBoundingClientRect().height)
      result.beforeHeight = height()
      // An empty quantity keeps the draft unfinished, so the ticket probes the
      // quote line — the call that rejects a malformed code.
      e2e.setInput(inputs[1], '')
      e2e.setInput(inputs[0], '600519.XSH')
      result.strip = await e2e.wait(() => {
        const node = document.querySelector('.pt-quote-error')
        return node && node.innerText.includes('代码格式应为') ? node.innerText : null
      }, 5000)
      result.banner = document.querySelector('.pt-inner .pt-error')?.innerText ?? null
      result.errorHeight = height()
      e2e.setInput(inputs[0], '600519.SH')
      e2e.setInput(inputs[1], '100')
      result.afterStrip = await e2e.wait(() => {
        const hint = document.querySelector('.pt-quote')
        return document.querySelector('.pt-quote-error') === null && hint !== null && hint.innerText.includes('现价') ? 'gone' : null
      }, 5000)
      result.afterBanner = document.querySelector('.pt-inner .pt-error')?.innerText ?? null
      result.afterHeight = height()
      return result
    }
    if (name === 'banner-dismiss') {
      window.__fake.on('market/list', () => ({ __error: { code: 'INTERNAL', message: '行情源暂时不可用' } }))
      const tab = e2e.byText('行情')[0]
      if (tab) e2e.click(tab)
      result.banner = await e2e.wait(() => document.querySelector('.pt-inner .pt-error')?.innerText ?? null, 4000)
      const close = document.querySelector('.pt-error-close')
      result.hasClose = close !== null
      if (close !== null) e2e.click(close)
      await new Promise(done => setTimeout(done, 300))
      result.after = document.querySelector('.pt-inner .pt-error')?.innerText ?? null
      return result
    }
    throw new Error('unknown scenario: ' + name)
  }

  function boot() {
    const spec = window.__spec
    if (!spec) throw new Error('client bundle did not call the module loader')
    const exportsObject = spec.factory(id => {
      if (id === 'react') return React
      throw new Error('unexpected require: ' + id)
    })
    const registrations = []
    const ctx = {
      slots: {
        inject: (_name, callback) => { callback(); return () => {} },
        register: (options, component) => { registrations.push({ options, component }); return () => {} },
      },
      // Optional host services: the panel falls back to its own defaults when a
      // service is absent, which is exactly what this harness exercises.
      inject: (_deps, callback) => { callback({ get: () => undefined }); return () => {} },
    }
    exportsObject.apply(ctx)
    const main = registrations.find(item => item.options.name === 'main')
    if (!main) throw new Error('main registration missing')
    window.__mainComponent = main.component
    window.__root = ReactDOM.createRoot(document.getElementById('root'))
    window.__root.render(React.createElement(main.component, { renderSlot: () => null }))
    function IdentitySlot({ onIdentity }) {
      React.useEffect(() => { onIdentity?.('000001.XSHE', '平安银行') }, [])
      return React.createElement('div', { className: 'dsh-kline-native-host' })
    }
    function ShadowSlot() {
      const ref = React.useRef(null)
      React.useEffect(() => {
        const host = ref.current
        if (!host) return
        const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' })
        root.appendChild(document.createElement('canvas'))
      }, [])
      return React.createElement('div', { className: 'dsh-kline-native-host', ref })
    }
    window.__remount = slotMode => {
      const renderSlot = slotMode === 'empty'
        ? () => React.createElement('div', { className: 'dsh-kline-native-host' })
        : slotMode === 'identity'
          ? (name, props) => React.createElement(IdentitySlot, props)
          : slotMode === 'shadow'
            ? (name, props) => React.createElement(ShadowSlot, props)
            : () => null
      const key = slotMode === 'fresh' ? `fresh-${Date.now()}-${Math.random()}` : undefined
      window.__root.render(React.createElement(main.component, { key, renderSlot }))
      // A remount resets the product default to the holdings board; legacy
      // scenarios keep expecting the trade ticket after their remount.
      if (window.__autoTrade !== false) {
        setTimeout(() => {
          const trade = [...document.querySelectorAll('.pt-tab')].find(el => el.textContent.trim() === '交易')
          if (trade && trade.getAttribute('data-active') !== 'true') trade.click()
        }, 80)
      }
    }
    window.__registrations = registrations
  }

  window.__ready = false
  const wait = () => {
    if (!window.__spec) { setTimeout(wait, 10); return }
    boot()
    window.__ready = true
  }
  wait()
})()
