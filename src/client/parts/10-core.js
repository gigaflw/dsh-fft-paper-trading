/* 10 · runtime — endpoint, formatting, vocabularies, storage keys, banner model. */

    const ROUTE = '/api/ft-paper-trading'
    /** Release number stamped into the Feedback link title at build time. */
    const PAPER_VERSION = '__PAPER_VERSION__'
    /** Public repository; the panel links out and collects nothing itself. */
    const ISSUE_NEW = 'https://github.com/gigaflw/dsh-fft-paper-trading/issues/new'
    /**
     * Feedback opens the Bug form with the release already in the title: a
     * report without a version costs triage a round trip. GitHub honours only
     * `title`/`labels` on a form URL — a `body` param is ignored (and a blank
     * issue can 400 on repos that disable it) — so the body stays user-written.
     */
    const FEEDBACK_URL = `${ISSUE_NEW}?template=bug_report.yml&title=${encodeURIComponent(`[Bug] v${PAPER_VERSION} `)}`
    const PERIODS = [
      ['7d', '7 天'],
      ['30d', '30 天'],
      ['all', '全部'],
    ]
    // The futures account has no market page and no K-line: search lives inside
    // the ticket, so the wallet pages match the stock ones one for one.
    const FUTURES_TABS = ['trade', 'positions', 'orders', 'review']
    const FUTURES_TAB_LABEL = { trade: '交易', positions: '持仓', orders: '订单', review: '复盘' }
    /**
     * The instrument a flat account opens on. It must be tradable (the ticket
     * takes it as well) and have a keyless daily series (BaoStock), so a new
     * user sees a real chart instead of an empty canvas.
     */
    const DEFAULT_SYMBOL = '600519.SH'

    /* ---------------------------------------------------------------- text --
       Pure formatting and vocabularies. Times are always zh-CN /
       Asia/Shanghai; numbers that are not finite render as `—` instead of a
       blank or `NaN`, and backend codes never leak into the main copy. */

    const TZ = 'Asia/Shanghai'
    // sv-SE formats as YYYY-MM-DD, which matches the trade-date column and the
    // header; zh-CN would print 2026/10/22 slashes instead.
    const dateTimeFormat = new Intl.DateTimeFormat('sv-SE', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    })
    const timeFormat = new Intl.DateTimeFormat('zh-CN', {
      timeZone: TZ, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    })

    const isFiniteNumber = value => typeof value === 'number' && Number.isFinite(value)
    // Amounts read as money: group thousands and always show two decimals.
    const amountFormat = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    const money = value => isFiniteNumber(value) ? amountFormat.format(value) : '—'
    // Prices carry the instrument's own precision: stocks quote to 0.01 and
    // exchange-traded funds to 0.001, so the server sends the decimals per row.
    const price = (value, decimals = 2) => isFiniteNumber(value)
      ? value.toLocaleString('zh-CN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
      : '—'
    const cents = value => isFiniteNumber(value) ? amountFormat.format(value / 100) : '—'
    const pct = value => isFiniteNumber(value) ? `${(value * 100).toFixed(2)}%` : '—'
    const signed = value => {
      if (!isFiniteNumber(value)) return '—'
      // Zero is neither a gain nor a loss: no misleading "+0.00".
      return `${value > 0 ? '+' : ''}${amountFormat.format(value)}`
    }
    const tone = value => !isFiniteNumber(value) ? '' : value > 0 ? 'pt-up' : value < 0 ? 'pt-down' : ''
    const count = value => isFiniteNumber(value) ? String(Math.round(value)) : '—'
    const toDate = value => {
      if (value === undefined || value === null || value === '') return null
      const time = Date.parse(value)
      return Number.isNaN(time) ? null : new Date(time)
    }
    const dateTime = value => {
      const date = toDate(value)
      return date === null ? '—' : dateTimeFormat.format(date)
    }
    const clockTime = value => {
      const date = toDate(value)
      return date === null ? '—' : timeFormat.format(date)
    }
    const dateFormat = new Intl.DateTimeFormat('sv-SE', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    })
    const shanghaiToday = () => dateFormat.format(new Date())
    /** After the close the ledger rolls to the next trading day; say so. */
    const tradeDateText = (value, estimated = false) => {
      if (!value) return '—'
      return value > shanghaiToday()
        ? `下一交易日${estimated ? '（按工作日估算）' : ''} ${value}`
        : value
    }
    /**
     * Trading-day source note for the header subtitle. Only rendered while the
     * weekday fallback is in use, so the normal state stays quiet.
     */
    const calendarNote = calendar => {
      if (calendar === null || calendar === undefined || calendar.source !== 'fallback') return null
      const detail = calendar.reason === undefined ? '' : `（${calendar.reason}）`
      return h('span', {
        className: 'pt-note',
        title: `交易日历降级：按周一至周五估算，节假日会被当作交易日，影响 T+1 可卖、挂单过期、期货结算与下一交易日${detail}`,
      }, ' · 交易日历降级（按工作日估算）')
    }
    /** Canonical ids arrive from the host; the raw input keeps whatever was typed. */
    const halfWidthDigits = value => String(value ?? '')
      .replace(/[０-９]/g, character => String.fromCharCode(character.charCodeAt(0) - 0xFEE0))
      .replace(/[Ａ-Ｚ]/g, character => String.fromCharCode(character.charCodeAt(0) - 0xFEE0))
    // dsh_kline hands over its own suffixes (`600519.XSHG`, `000001.XSHE`); the
    // ticket shows the canonical `.SH` / `.SZ` form and the host accepts both.
    const HOST_EXCHANGES = { XSHG: 'SH', XSHE: 'SZ', BJSE: 'BJ' }
    const foldHostSymbol = value => {
      const text = halfWidthDigits(value).toUpperCase().trim()
      const suffix = /^(\d{6})\.([A-Z]{2,4})$/.exec(text)
      if (suffix === null) return text
      const exchange = HOST_EXCHANGES[suffix[2]]
      return exchange === undefined ? text : `${suffix[1]}.${exchange}`
    }
    // The ticket accepts `600519`, `600519.SH`, `600519.XSHG` and `SH600519`;
    // the host folds them into one canonical id, so the panel keeps letters.
    const symbolInput = value => {
      const text = foldHostSymbol(value).replace(/[^0-9A-Z.]/g, '').slice(0, 12)
      const prefix = /^(SH|SZ|BJ)(\d{6})$/.exec(text)
      return prefix === null ? text : `${prefix[2]}.${prefix[1]}`
    }
    const budgetInput = value => halfWidthDigits(value).replace(/[,，\s]/g, '')
    const symbolText = quote => [quote?.symbol, quote?.name].filter(text => text).join(' ')
    /**
     * Quote origin in human terms; the raw interface name is too technical.
     * A daily-bar quote is the free-tier fallback (last close), never a live
     * tick, so the label has to say which one it is.
     */
    const quoteSourceText = quote => {
      if (!quote || !quote.source) return 'FtShare'
      if (quote.source === 'manual') return '参考价'
      // Provenance, not tier: a keyed account can also end up on the daily close.
      if (quote.source === 'daily-bar') return '日K收盘'
      return 'FtShare 实时'
    }
    /**
     * Quote line time. Same-day data shows the clock only; a daily-close quote
     * (free tier) or any older timestamp carries its date, so yesterday's
     * close cannot read as today's live price.
     */
    const quoteUpdateText = quote => {
      if (!quote) return ''
      if (quote.source === 'manual') return '手动价'
      const ts = quote.marketTs
      if (ts === undefined || ts === null) return '更新 —'
      const date = dateFormat.format(new Date(ts))
      return date === shanghaiToday() ? `更新 ${clockTime(ts)}` : `更新 ${date.slice(5)} ${clockTime(ts)}`
    }
    /**
     * How often the open ticket should re-price itself. A live quote deserves
     * the 5 s beat; a daily-bar (free tier) or missing one does not, and on the
     * anonymous quota the 5 s re-preview alone would spend the day's budget.
     */
    const ticketRefreshInterval = quote =>
      quote === null || quote === undefined || quote.source === 'daily-bar' ? 300_000 : 5_000
    /**
     * Header badge copy for the four data-source states. The badge answers
     * "is an FTShare key configured" without ever showing the key itself; the
     * title carries the consequence (realtime vs daily-close pricing).
     */
    const DATA_SOURCE_STATE = {
      configured: { text: '数据源正常', title: 'FtShare Key 已配置，可看实时行情' },
      free: {
        text: '日K参考价',
        title: '报价取日K收盘，可手填参考价交易；配置 FtShare Key 后可看实时行情',
      },
      'key-required': { text: '需要 FtShare Key', title: '请先配置 FtShare Key。' },
      none: { text: '无数据源', title: '未安装 FtShare 数据服务，行情不可用；可手填参考价交易' },
      invalid: { text: '数据源无效', title: 'FtShare Key 无法使用；请在「设置」中检查，可手填参考价交易' },
    }
    /** Badge suffix per recorded failure, so the header cannot read 正常 while quotes fail. */
    const DATA_PROBLEM_STATE = {
      'no-key': '未配置 Key',
      'key-required': '需要 Key',
      'invalid-key': 'Key 无效',
      'plan-denied': '套餐未开通',
      quota: '额度用尽',
      network: '上游超时',
      upstream: '上游异常',
    }
    /**
     * Where a missing or rejected key gets fixed.
     *
     * The banner does not link out: the settings section already carries the
     * signup link in its 访问凭据 card, and the host exposes no client API that
     * opens settings from here, so the copy names the section instead of sending
     * the user to a second, differently-worded URL.
     */
    const KEY_SETTINGS = '设置 → 金融终端'
    /**
     * Disable reasons that only mean "the form is not filled in yet". The greyed
     * button plus the empty field already say so; a written line would read like
     * an error before the user has done anything. Everything else is a real
     * blocker and is shown next to the cash line instead.
     */
    const SUBMIT_SOFT_REASONS = new Set([
      '加载账户中', '输入代码', '填写数量', '填写限价', '数量需为正整数', '买入需 100 股/份整数倍',
      '无行情，请填参考价', '选择合约', '填写手数', '手数需为正整数', '等待行情',
    ])
    /** One reason per stored value, so a new problem shows again after a dismissal. */
    const DATA_BANNER_DISMISS_KEY = 'paper-trading:data-banner-dismissed'

    /**
     * Model for the data banner.
     *
     * Only *configuration* reaches the banner: whether the data service is
     * installed, whether a key is configured, and whether the stored key passed
     * its last check. Those change when the user changes something, so the
     * banner cannot flicker between two five-second polls.
     *
     * Everything driven by a live quote failure (`status.problem`) stays out of
     * the document flow on purpose: a failure is cleared by any successful call,
     * so a banner for it would appear and vanish between polls and shove the
     * page up and down. Those reasons live on the header badge and its card.
     */
    function bannerModel(status) {
      if (status === null || status === undefined) return null
      if (status.state === 'none') {
        return {
          id: 'no-service', tone: 'info',
          title: '行情数据服务未安装',
          detail: '现在只能用参考价交易；安装 FtShare 数据服务后自动恢复。',
        }
      }
      if (status.state === 'invalid') {
        const reason = status.message === undefined || status.message === ''
          ? 'Key 未通过验证'
          : status.message
        return {
          id: 'invalid-key', tone: 'error',
          title: 'FtShare 数据源无法使用',
          detail: `${reason}。在 ${KEY_SETTINGS} 检查 FtShare Key。`,
        }
      }
      if (status.state === 'key-required') {
        return {
          id: 'key-required', tone: 'warn',
          title: '需要 FtShare Key',
          detail: `请先配置 FtShare Key，配置后即可继续；入口在 ${KEY_SETTINGS}。`,
        }
      }
      if (status.state === 'free') {
        return {
          id: 'no-key', tone: 'info',
          // Quotes still work from the last daily close, so the
          // banner cannot say 行情未启用; a key is what adds the realtime feed.
          title: '报价取日K收盘',
          detail: `实时行情需 FtShare Key，申请后 → ${KEY_SETTINGS} 填入。`,
        }
      }
      return null
    }

    /**
     * Badge tone per configuration state; `neutral` is the no-service grey.
     *
     * The colour answers "do I have to do anything?", not "is there data right
     * now": orange means the feed is degraded or heals by itself, red means a
     * credential has to be fixed. A spent allowance is orange on purpose — it
     * rolls back over in at most a day and needs no configuration change.
     */
    const DATA_SOURCE_TONE = {
      configured: 'success', free: 'warn', 'key-required': 'warn', none: 'neutral', invalid: 'error',
    }
    /** Badge tone per live failure; red stays reserved for a broken credential. */
    const DATA_PROBLEM_TONE = {
      quota: 'warn', 'plan-denied': 'warn', network: 'warn', upstream: 'warn',
      'invalid-key': 'error', 'no-key': 'warn', 'key-required': 'warn',
    }
    /** Card title per live failure; the short badge text lives in DATA_PROBLEM_STATE. */
    const DATA_PROBLEM_TITLE = {
      quota: '行情额度已用尽',
      'plan-denied': '当前套餐未开通实时行情',
      'invalid-key': 'FtShare 数据源无法使用',
      network: '行情服务暂时不可用',
      upstream: '行情服务上游异常',
      'no-key': '报价取日K收盘',
      'key-required': '需要 FtShare Key',
    }
    /** One sentence per live failure: what the reader can do about it. */
    function dataProblemRemedy(reason, state) {
      // The anonymous channel answers 401 for paid interfaces too, so a keyless
      // reader must not be told their key is broken.
      if (reason === 'key-required') {
        return `请先配置 FtShare Key，配置后即可继续；入口在 ${KEY_SETTINGS}。`
      }
      if (reason === 'invalid-key' && state === 'free') {
        return `获取 FtShare Key 后到 ${KEY_SETTINGS} 填入。`
      }
      switch (reason) {
        case 'quota':
          return '配置 FtShare Key 可立即恢复；否则等约 24 小时额度滚动恢复。额度用尽期间取不到报价，挂单不参与撮合。'
        case 'plan-denied':
          return '可用日K收盘价模拟；配置 Key 或开通套餐后刷新即可。'
        case 'invalid-key':
          return `在 ${KEY_SETTINGS} 检查 FtShare Key。`
        case 'network':
          return '网络或上游超时，稍后重试；账本不受影响。'
        default:
          return '稍后重试；账本不受影响。'
      }
    }
    /**
     * Upstream text is a log line, not panel copy: drop links (the panel names
     * the settings section instead), collapse whitespace and cap the length so
     * the card cannot grow without bound.
     */
    function maskUpstream(text) {
      const clean = String(text ?? '')
        .replace(/https?:\/\/\S+/g, '')
        .replace(/\s+/g, ' ')
        .replace(/[\s，,；;：:]+$/, '')
        .trim()
      return clean.length > 120 ? `${clean.slice(0, 120)}…` : clean
    }
    const shortStampFormat = new Intl.DateTimeFormat('sv-SE', {
      timeZone: TZ, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    const shortStamp = value => {
      const date = toDate(value)
      return date === null ? '' : shortStampFormat.format(date)
    }
    /**
     * The card behind the badge: one record, always the *current* observation.
     * A live failure wins over the configuration reading, because the badge
     * answers "can quotes be fetched right now".
     */
    function dataSourceCard(status) {
      if (status === null || status === undefined) return null
      const base = DATA_SOURCE_STATE[status.state] ?? DATA_SOURCE_STATE.none
      const problem = status.problem
      if (problem === undefined || problem === null) {
        return {
          id: 'steady',
          tone: DATA_SOURCE_TONE[status.state] ?? 'neutral',
          title: base.text,
          meta: '',
          raw: '',
          remedy: base.title,
          retry: false,
        }
      }
      const stamp = shortStamp(problem.at)
      return {
        id: problem.reason,
        tone: DATA_PROBLEM_TONE[problem.reason] ?? 'warn',
        title: DATA_PROBLEM_TITLE[problem.reason] ?? '行情取数失败',
        meta: stamp === '' ? '' : `最近一次取行情失败：${stamp}`,
        raw: maskUpstream(problem.message),
        remedy: dataProblemRemedy(problem.reason, status.state),
        retry: true,
      }
    }

    function readBannerDismissal() {
      try {
        return window.localStorage.getItem(DATA_BANNER_DISMISS_KEY) ?? ''
      } catch {
        return ''
      }
    }

    /* ------------------------------------------------------ rail layout --
       The rail's size is a user preference, never the layout authority: a drag
       stores a px hint, CSS clamps it against the workspace (the trading column
       keeps room for its ticket before the rail takes space), and the narrow
       container query drops to one column no matter what was stored. The hint
       is written on release only — a drag reports dozens of widths a second,
       and every write is synchronous local storage. */

    const LAYOUT_KEY = 'ft-paper-trading.layout.v1'
    const RAIL_LIMITS = {
      stock: { min: 320, max: 760 },
      futures: { min: 240, max: 400 },
    }
    // `pad`: how much of the workspace the trading column must keep for its
    // ticket before the rail may grow (560px form+preview + the 10px gap).
    const RAIL_MAIN_RESERVE = 570
    const KLINE_HEIGHTS = ['auto', 'tall', 'full']

    /** Defaults for both accounts; a missing or malformed entry falls back here. */
    function emptyLayout() {
      return {
        stock: { rail: null, collapsed: false, klineHeight: 'auto' },
        futures: { rail: null, collapsed: false },
      }
    }

    /** Clamp a rail width into its account's contract range. */
    function clampRail(value, mode) {
      const limits = RAIL_LIMITS[mode] ?? RAIL_LIMITS.stock
      return Math.min(limits.max, Math.max(limits.min, Math.round(value)))
    }

    /** Read the persisted layout; anything unreadable or malformed is ignored. */
    function readLayout() {
      const layout = emptyLayout()
      try {
        const raw = window.localStorage.getItem(LAYOUT_KEY)
        if (raw === null) return layout
        const saved = JSON.parse(raw)
        for (const mode of ['stock', 'futures']) {
          const slice = saved === null || typeof saved !== 'object' ? undefined : saved[mode]
          if (slice === null || slice === undefined || typeof slice !== 'object') continue
          if (typeof slice.rail === 'number' && Number.isFinite(slice.rail)) layout[mode].rail = clampRail(slice.rail, mode)
          layout[mode].collapsed = slice.collapsed === true
          if (mode === 'stock' && KLINE_HEIGHTS.includes(slice.klineHeight)) layout.stock.klineHeight = slice.klineHeight
        }
      } catch {
        // A private window or a truncated write: the panel starts at its defaults.
      }
      return layout
    }

    /** Persist one account's preference without clobbering the other's. */
    function writeLayout(mode, patch) {
      try {
        const next = readLayout()
        next[mode] = { ...next[mode], ...patch }
        window.localStorage.setItem(LAYOUT_KEY, JSON.stringify(next))
      } catch {
        // Losing a size preference is acceptable; losing the panel is not.
      }
    }

    /** Remember the account the human looked at last; the panel re-selects it. */
    const CURRENT_ACCOUNT_KEY = 'ft-paper-trading.current-account.v1'
    const CURRENT_FUTURES_ACCOUNT_KEY = 'ft-paper-trading.current-futures-account.v1'

    function currentAccountKey(kind) {
      return kind === 'futures' ? CURRENT_FUTURES_ACCOUNT_KEY : CURRENT_ACCOUNT_KEY
    }

    function readCurrentAccount(kind = 'stock') {
      try {
        return window.localStorage.getItem(currentAccountKey(kind)) ?? ''
      } catch {
        return ''
      }
    }

    function writeCurrentAccount(id, kind = 'stock') {
      try {
        window.localStorage.setItem(currentAccountKey(kind), id)
      } catch {
        // A private window loses the preference, not the panel.
      }
    }

    /** Both sides are canonical ids (`000001.SZ`), so compare them verbatim. */
    const shortlisted = (shortlist, symbol) => shortlist.some(item => item === symbol)

    /**
     * Why the ticket cannot be previewed yet. An incomplete draft would
     * otherwise come back priced at 0.00 — a card that looks like a real
     * order for nothing — so the panel asks for the missing field instead.
     */
    const previewBlockReason = draft => {
      if (String(draft.symbol ?? '').trim().length < 6) return '输入代码后自动计算'
      const qty = Number(draft.qty)
      if (!Number.isInteger(qty) || qty <= 0) return '填写数量后自动计算'
      if (draft.type === 'limit' && !(Number(draft.limitPrice) > 0)) return '填写限价后自动计算'
      return ''
    }

    const STATUS_TEXT = {
      queued: '待开盘',
      pending: '挂单',
      partially_filled: '部分成交',
      filled: '成交',
      canceled: '已撤',
      rejected: '拒绝',
      expired: '过期',
    }
    /** Why the ticket is limited outside continuous trading. */
    const sessionNote = session => {
      if (!session || session.canMatch) return ''
      if (session.phase === 'auction_close') return '（收盘竞价暂不支持下单）'
      if (session.phase === 'pre_open') return '（集合竞价，09:30 开盘撮合）'
      if (session.phase === 'lunch') return '（午休，13:00 开盘撮合）'
      return '（盘后委托顺延至下一交易时段开盘）'
    }
    const PHASE_TEXT = {
      pre_open: '集合竞价',
      continuous_am: '上午连续竞价',
      lunch: '午休',
      continuous_pm: '下午连续竞价',
      auction_close: '收盘竞价',
      closed: '已收盘',
    }
    const CASH_TYPE_TEXT = {
      open: '初始资金',
      reset: '重置',
      deposit: '注资',
      withdraw: '提款',
      buy: '买入',
      sell: '卖出',
      fee: '费用',
      dividend: '分红',
      interest: '利息',
    }
    const FUTURES_CASH_TYPE_TEXT = {
      open: '初始资金',
      deposit: '注资',
      withdraw: '提款',
      open_position: '开仓占用',
      close_position: '平仓释放',
    }
    const CANCEL_REASON_TEXT = {
      user: '手动撤单',
      expired: '当日有效期满',
      insufficient_cash: '资金不足',
      insufficient_position: '可卖不足',
      margin_unavailable: '可用资金不足',
      insufficient_margin: '保证金不足',
      risk: '强制平仓',
      expiry: '到期平仓',
    }
    /** Basket row states; the raw codes never reach the table. */
    const BASKET_STATUS_TEXT = {
      ok: '可买',
      zero_lot: '不足 1 手',
      no_quote: '无行情',
      suspended: '停牌',
    }
    const FUTURES_PHASE_TEXT = {
      pre_open: '待开盘',
      trading: '交易中',
      lunch: '休市',
      closed: '已收盘',
    }
    const FUTURES_STATUS_TEXT = {
      pending: '挂单',
      filled: '成交',
      canceled: '已撤',
      rejected: '拒绝',
      expired: '过期',
    }
    /** Position direction; orders use the open/close form below. */
    const FUTURES_SIDE_TEXT = { long: '多', short: '空' }
    const FUTURES_DIRECTION_TEXT = {
      long_open: '开多',
      short_open: '开空',
      long_close: '平多',
      short_close: '平空',
    }
    const directionText = (side, offset) => FUTURES_DIRECTION_TEXT[`${side}_${offset}`] ?? '—'
    const orderTypeText = type => type === 'limit' ? '限价' : '市价'
    const ERROR_TEXT = {
      ACCOUNT_BLOCKED: '账本校验失败，账户已冻结：可让 AI 助手从备份恢复，或重置/导出账本',
      ACCOUNT_LOCKED: '账户已被人工锁定：在账户菜单里解锁后才能下单',
      ACCOUNT_ARCHIVED: '账户已归档：在账户菜单里恢复归档后才能交易',
      INVALID_ARGUMENT: '参数不合法',
      INVALID_SYMBOL: '证券代码不合法',
      INVALID_QTY: '数量不合法',
      INVALID_LOT: '买入数量必须是 100 股/份的整数倍',
      INSUFFICIENT_CASH: '可用资金不足',
      INSUFFICIENT_POSITION: '持仓不足',
      T1_LOCKED: '当日买入的不可卖出（T+1）',
      MAX_NOTIONAL: '超过单笔金额上限',
      ORDER_NOT_FOUND: '订单不存在',
      ORDER_NOT_PENDING: '订单不是挂单状态',
      QUOTE_UNAVAILABLE: '没有可用行情',
      SESSION_CLOSED: '当前时段不接受委托',
      AUCTION_ONLY: '当前时段不接受市价单',
      PRICE_LIMIT: '价格超出涨跌停范围',
      SUSPENDED: '标的停牌',
      UNSUPPORTED_INSTRUMENT: '该标的不支持交易',
      INSUFFICIENT_MARGIN: '保证金不足',
      ACCOUNT_NOT_FOUND: '账户不存在',
      ACCOUNT_LIMIT: '账户数量已达上限',
      LEDGER_RESTORE_FAILED: '账本恢复失败',
      CONTRACT_NOT_FOUND: '合约不存在',
      CONTRACT_EXPIRED: '合约临近交割或已到期',
      NO_VOLUME: '当日无成交',
      LIMIT_UNAVAILABLE: '暂无涨跌停数据',
      MARGIN_UNAVAILABLE: '暂无保证金率数据',
      INTERNAL: '内部错误',
    }
    const CODE_PREFIX = /^([A-Z_]+):\s*(.*)$/
    /** `T1_LOCKED: 可卖数量不足（可卖 0 股）` → the Chinese detail only. */
    const reasonText = (reason, scope = 'stock') => {
      if (!reason) return ''
      const matched = CODE_PREFIX.exec(reason)
      if (matched) return matched[2] || ERROR_TEXT[matched[1]] || reason
      if (reason === 'insufficient_position') return scope === 'futures' ? '可平不足' : '可卖不足'
      return CANCEL_REASON_TEXT[reason] ?? reason
    }
    // The host message is already a readable Chinese sentence and carries
    // the specifics ("最多 20 只，本次 21 只"); the code label is only a fallback.
    const errorText = (code, message) => (typeof message === 'string' && message.trim() !== '')
      ? message
      : (ERROR_TEXT[code] ?? '操作失败')
    const errorOf = cause => ({
      text: cause && cause.message ? cause.message : '操作失败',
      detail: cause && cause.detail ? cause.detail : '',
      // The ticket routes INVALID_SYMBOL to its own line; the banner only
      // needs text, but the code lets every caller place the failure.
      code: cause && cause.code ? cause.code : '',
    })

    /**
     * Send one RPC. `account` names the ledger for account-scoped endpoints;
     * the caller decides it (each dashboard keeps its selection in a ref owned
     * by its mount). Registry endpoints and `market/data-source` are global and
     * never receive an account; the futures wrapper only stamps `futures/*`.
     */
    async function rpc(endpoint, payload, account) {
      const requestBody = { endpoint, payload: payload ?? {} }
      const global = endpoint.startsWith('accounts/') || endpoint === 'health'
        || endpoint === 'market/data-source' || endpoint === 'market/bars'
        || endpoint === 'market/search' || endpoint === 'market/list'
      if (account !== null && account !== undefined && !global) {
        requestBody.account = account
      }
      const response = await fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(requestBody),
      })
      let body = null
      try {
        body = await response.json()
      } catch {
        body = null
      }
      if (!response.ok || body === null || body.ok !== true) {
        const failureBody = body && body.error ? body.error : { code: 'INTERNAL', message: `HTTP ${response.status}` }
        const failure = new Error(errorText(failureBody.code, failureBody.message))
        failure.code = failureBody.code
        failure.detail = `${failureBody.code}: ${failureBody.message}`
        throw failure
      }
      return body.value
    }
