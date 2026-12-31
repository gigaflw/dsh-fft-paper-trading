import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(here, '..', 'lib', 'client.js'), 'utf8')

/** Minimal React surface the browser bundle requires. */
function fakeReact() {
  return {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    useState: value => [typeof value === 'function' ? value() : value, () => {}],
    useEffect: () => {},
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useRef: value => ({ current: value }),
  }
}

/** Execute the browser bundle with a captured ModuleLoader call and a minimal React. */
function loadClient() {
  let captured
  const fakeWindow = { __ModuleLoader__: { load: spec => { captured = spec } } }
  new Function('window', 'require', source)(fakeWindow, id => {
    if (id === 'react') return fakeReact()
    throw new Error(`unexpected require: ${id}`)
  })
  assert.ok(captured, 'module loader was not called')
  return captured
}

/** A renderer ctx: required slots plus whatever optional host services the case names. */
function fakeContext(hostServices = {}) {
  const registrations = []
  const ctx = {
    slots: {
      inject: (_name, callback) => { callback(); return () => {} },
      register: (options, component) => {
        registrations.push({ options, component })
        return () => {}
      },
    },
    inject: (_deps, callback) => {
      callback({ get: name => hostServices[name] })
      return () => {}
    },
  }
  return { ctx, registrations }
}

test('browser bundle: factory loads and registers the sidebar panel', () => {
  const spec = loadClient()
  assert.equal(spec.id, '@dsh-ft/dsh-fft-paper-trading')

  const exportsObject = spec.factory(id => {
    if (id === 'react') return fakeReact()
    throw new Error(`unexpected require: ${id}`)
  })
  assert.equal(typeof exportsObject.apply, 'function')

  const mountedSeats = []
  const { ctx, registrations } = fakeContext({
    klinePanels: { mount: seat => { mountedSeats.push(seat); return () => {} } },
  })
  exportsObject.apply(ctx)

  const panellist = registrations.find(item => item.options.name === 'sidebar.panellist')
  const main = registrations.find(item => item.options.name === 'main')
  assert.ok(panellist, 'sidebar entry missing')
  assert.equal(panellist.options.id, 'ft-paper-trading')
  assert.ok(main, 'main panel missing')
  assert.equal(main.options.key, 'ft-paper-trading')
  assert.deepEqual(main.options.children, {
    'paperTrading.kline': { kind: 'single', scope: 'root' },
  })
  // The slot is filled through the chart's optional host contract; a host
  // without the chart (or an older one) keeps the built-in fallback instead.
  assert.deepEqual(mountedSeats, ['paperTrading.kline'])
  assert.doesNotThrow(() => exportsObject.apply(fakeContext().ctx))
  assert.match(source, /market\/status/)
  assert.match(source, /review\/daily/)
  assert.match(source, /paperTrading\.kline/)
  assert.match(source, /account\/export/, 'the locked banner needs an export entry point')
  // The locked banner must name the failure and the file, not just "locked".
  assert.match(source, /account\.blockedReason/)
  assert.match(source, /account\.ledgerPath/)
  assert.match(source, /复制路径/)
  // Times are pinned to zh-CN / Asia/Shanghai, never the host locale.
  assert.match(source, /Intl\.DateTimeFormat\('zh-CN'/)
  assert.match(source, /Asia\/Shanghai/)
  assert.match(source, /CANCEL_REASON_TEXT/)
  assert.match(source, /ERROR_TEXT/)
  // The fake day/minute buttons only exist when the K-line slot is absent.
  assert.match(source, /showFallback \? h\('div', \{ className: 'pt-row'/)
  // A live slot draws its own instrument header; the paper rail must not repeat
  // the symbol or quote beside it.
  assert.match(source, /showFallback \? `\$\{symbol \|\| '—'\} K线` : 'K 线'/)
  // Viewing the chart no longer rewrites the ticket: only the explicit action
  // copies the chart symbol across, and its target is the chart's own report.
  assert.ok(!source.includes('已从 K 线选择'), 'the chart must not fill the ticket by itself')
  assert.ok(!source.includes('programmatic.current'), 'the echo guard left with the write-back')
  assert.match(source, /const chartSymbol = useRef\(''\)/)
  assert.match(source, /取 K 线标的/)
  assert.match(source, /const DEFAULT_SYMBOL = '600519\.SH'/)
  assert.match(source, /biggestHolding\(account\.positions \?\? \[\]\) \|\| DEFAULT_SYMBOL/)
  // Every code the panel shows is the host's canonical `code.exchange` id.
  assert.match(source, /const symbolText = quote => \[quote\?\.symbol, quote\?\.name\]/)
  // dsh_kline's own suffixes are folded to canonical ids before they reach the ticket.
  assert.match(source, /XSHG: 'SH'/)
  assert.match(source, /foldHostSymbol/)
  assert.ok(!source.includes('bareSymbol('), 'display must not strip the exchange suffix')
  // The stock preview effect must use the standalone quote state, not a
  // removed `setQuote` (which threw a ReferenceError on an unfinished draft).
  // The browser e2e renders a short symbol to cover the runtime path.
  assert.match(source, /const \[symbolQuote, setSymbolQuote\] = useState\(null\)/)
  // A limit order without a limit price is blocked before hitting the host.
  assert.ok(source.match(/if \(form\.type === 'limit' && !\(Number\(form\.limitPrice\) > 0\)\) return '填写限价'/g).length >= 2, 'stock and futures tickets both block an empty limit price')
  // The ticket has no manual quote/preview buttons any more.
  assert.ok(!source.includes('查行情'), 'the quote button must be gone')
  // An unfinished draft (limit with no price) still shows the price: the
  // ticket falls back to a quote-only request instead of a 0.00 preview.
  assert.ok(source.includes("request('market/quote'"), 'an unfinished draft asks for the price alone')
  assert.match(source, /previewBlockReason/)
  assert.match(source, /searchHits, searchAttempted/)
  assert.ok(!source.includes("'状态', ''"), 'tables must label the action column')
  assert.match(source, /K 线视图未加载/)
  assert.match(source, /amountFormat/)
  assert.match(source, /order\/preview/, 'preview runs automatically')
  assert.match(source, /\}, 300\)/, 'preview is debounced by 300 ms')
  assert.match(source, /输入代码后自动计算/)
  assert.match(source, /计算中…/)
  // The post-submit receipt is rendered from the fill record.
  assert.match(source, /function ReceiptLine/)
  assert.match(source, /receipt\.failure/)
  assert.match(source, /成交后现金/)
  // The rails are user-sized: the divider previews a px hint and persists it on
  // release only, the collapsed strip keeps the rail one click away, and the
  // height presets ride the same workspace attributes as the stored width.
  assert.match(source, /LAYOUT_KEY = 'ft-paper-trading\.layout\.v1'/)
  assert.match(source, /RAIL_MAIN_RESERVE = 570/)
  assert.match(source, /data-rail-width/)
  assert.match(source, /data-rail-collapsed/)
  assert.match(source, /data-kline-height/)
  assert.match(source, /role: 'separator'/)
  assert.match(source, /'aria-orientation': 'vertical'/)
  assert.match(source, /className: 'pt-rail-handle'/)
  assert.match(source, /onDoubleClick: onReset/)
  assert.match(source, /requestAnimationFrame/, 'a drag previews at most one update per frame')
  // A collapsed rail unmounts the chart slot; its paint deadline must not keep
  // running, or the next expand would show the "chart failed" fallback.
  assert.match(source, /\[hasSlot, symbol, slotNonce, collapsed\]/)
  const glyph = panellist.component({ size: 16 })
  assert.ok(glyph, 'glyph did not render')
})

test('browser bundle: the sidebar row follows the host interface language', () => {
  const spec = loadClient()
  const exportsObject = spec.factory(id => {
    if (id === 'react') return fakeReact()
    throw new Error(`unexpected require: ${id}`)
  })
  // The package meta carries the same two product names into the plugin list;
  // the sidebar row must not drift from it.
  const meta = locale => JSON.parse(readFileSync(join(here, '..', 'locale', `${locale}.json`), 'utf8')).meta.title
  const rowLabel = active => {
    const { ctx, registrations } = fakeContext({ locale: { getLocale: () => ({ active }) } })
    exportsObject.apply(ctx)
    const panellist = registrations.find(item => item.options.name === 'sidebar.panellist')
    assert.equal(typeof panellist.options.label, 'function', 'a plain string would freeze the row language')
    return panellist.options.label()
  }
  assert.equal(rowLabel('zh'), meta('zh'))
  assert.equal(rowLabel('zh-CN'), meta('zh'))
  assert.equal(rowLabel('en'), meta('en'))
  // An unshipped language falls back to English, as the host's own chains do.
  assert.equal(rowLabel('ja'), meta('en'))
})

test('browser bundle: the settings section registers as paper-trading with the paper icon', () => {
  const spec = loadClient()
  const exportsObject = spec.factory(id => {
    if (id === 'react') return fakeReact()
    throw new Error(`unexpected require: ${id}`)
  })
  const { ctx, registrations } = fakeContext({ locale: { getLocale: () => ({ active: 'zh' }) } })
  exportsObject.apply(ctx)
  const section = registrations.find(item => item.options.name === 'settings.section')
  assert.ok(section, 'the settings section is registered')
  assert.equal(section.options.id, 'paper-trading')
  assert.equal(section.options.order, 130)
  assert.equal(typeof section.options.label, 'function')
  assert.equal(section.options.label(), '模拟交易')
  const icon = registrations.find(item => item.options.name === 'settings.section.icon')
  const panellist = registrations.find(item => item.options.name === 'sidebar.panellist')
  assert.ok(icon, 'the settings icon is registered')
  assert.equal(icon.options.id, 'paper-trading')
  assert.equal(icon.component, panellist.component, 'the settings row reuses the sidebar glyph')
  // The section talks to the paper route itself; a settings proxy namespace
  // would split ownership of the data.
  assert.match(source, /settings\/defaults\/get/)
  assert.match(source, /settings\/defaults\/update/)
  assert.match(source, /futures\/settings\/update/)
  assert.match(source, /settingsPercentRate/)
  assert.match(source, /settingsFeeExample/)
  assert.match(source, /新账户默认/)
})

test('browser bundle: primary actions pair their fill with the on-accent ink', () => {
  const tokenStart = source.indexOf('const PAPER_TOKEN_CSS = `')
  const tokenCss = source.slice(tokenStart, source.indexOf('\n    `', tokenStart))
  assert.match(tokenCss, /--paper-action-fill:var\(--ft-accent-warm/)
  assert.match(tokenCss, /--paper-action-hover:var\(--ft-accent-warm-hover/)
  assert.match(tokenCss, /--paper-action-ink:var\(--ft-accent-warm-ink/)
  assert.match(tokenCss, /--pt-accent-ink:var\(--paper-action-ink\)/)
  assert.match(tokenCss, /--pt-accent-soft:var\(--paper-accent-soft\)/)
  assert.match(tokenCss, /:focus-visible \{[^}]*outline:2px solid var\(--paper-action-on-surface\)/)

  const settingsStart = source.indexOf('const SETTINGS_SECTION_CSS = `')
  const settingsCss = source.slice(settingsStart, source.indexOf('\n    `', settingsStart))
  assert.match(settingsCss, /\$\{PAPER_TOKEN_CSS\}/, 'the settings section shares the panel token block')
  assert.match(settingsCss, /\.pst-btn-primary \{[^}]*background:var\(--paper-action-fill\)/)
  assert.match(settingsCss, /\.pst-btn-primary \{[^}]*color:var\(--paper-action-ink\)/)
  assert.ok(!/\.pst-btn-primary \{[^}]*color:var\(--dsw-alias-bg-base/.test(settingsCss), 'a background token must never be the button ink')
  assert.match(settingsCss, /\.pst-btn-primary\[disabled\] \{[^}]*button-primary-dimmed/)
  assert.match(settingsCss, /\.pst-btn-primary:hover:not\(:disabled\)/)
  assert.match(settingsCss, /\.pst-chip:hover \{[^}]*color:var\(--paper-action-on-surface\)/)
})

test('browser bundle: the page surface fills the column, only the content is capped', () => {
  const start = source.indexOf('const CSS = `')
  const css = source.slice(start, source.indexOf('\n    `', start))
  const tokenStart = source.indexOf('const PAPER_TOKEN_CSS = `')
  const tokenCss = source.slice(tokenStart, source.indexOf('\n    `', tokenStart))
  const root = /\.pt-root \{[^}]*\}/.exec(css)
  assert.ok(root, 'page surface rule missing')
  assert.ok(!root[0].includes('max-width'), 'the surface must not cap its own width')
  const inner = /\.pt-inner \{[^}]*\}/.exec(css)
  assert.ok(inner, 'inner layout rule missing')
  assert.ok(!inner[0].includes('max-width'), 'the inner column must use the full width')
  assert.match(css, /\.pt-workspace \{[^}]*grid-template-columns/)
  // The K-line rail sets the row height, so the left column fills the same
  // bottom edge instead of leaving an empty bottom-left corner.
  assert.match(css, /\.pt-workspace \{[^}]*align-items:stretch/)
  assert.match(css, /\.pt-tab-body \{[^}]*flex:1 1 auto/)
  assert.match(css, /\.pt-trade-book \{[^}]*flex:1 1 auto/)
  // One ticket card: an aligned two-column form grid plus an in-card preview.
  assert.match(css, /\.pt-ticket \{[^}]*grid-template-columns:minmax\(0, 1fr\) minmax\(230px, 300px\)/)
  assert.match(css, /\.pt-ticket-form \{[^}]*grid-template-columns:repeat\(2, minmax\(0, 1fr\)\)/)
  assert.match(source, /function TradeBook/)
  assert.ok(!source.includes('pt-trade-grid'), 'the loose two-card trade grid must be gone')
  assert.match(css, /\.pt-kline-rail \{[^}]*position:sticky/)
  assert.match(css, /\.pt-kline-body \{[^}]*clamp\(420px/)
  // The rail width is a variable so a drag can pin a px hint while the CSS
  // clamps stay authoritative; the divider costs no layout width (it rides the
  // 10px gap), and a collapse shrinks the track without dropping the stored px.
  assert.match(css, /\.pt-workspace \{ --pt-rail: clamp\(380px, 38%, 760px\)/)
  assert.match(css, /grid-template-columns:minmax\(0, 1fr\) var\(--pt-rail\)/)
  assert.match(css, /\.pt-workspace\[data-rail-width\] \{ --pt-rail: clamp\(320px, var\(--pt-rail-width\), min\(760px, calc\(100% - 570px\)\)\)/)
  assert.match(css, /\.pt-workspace\[data-rail-collapsed\]/)
  assert.match(css, /\.pt-workspace-futures\[data-rail-width\] \{ --pt-rail: clamp\(240px/)
  assert.match(css, /\.pt-rail-handle \{ position:absolute/)
  assert.match(css, /\.pt-rail-collapsed \{/)
  // Height presets are attrs on the workspace, so the narrow breakpoint can
  // choose its own sizes without losing the stored preference.
  assert.match(css, /\.pt-workspace\[data-kline-height="tall"\] \.pt-kline-body/)
  assert.match(css, /\.pt-workspace\[data-kline-height="full"\] \.pt-kline-body/)
  const stacked = /@container paper-panel \(max-width: 1100px\) \{[\s\S]*?\n      \}/.exec(css)
  assert.ok(stacked, 'stacked breakpoint missing')
  assert.match(stacked[0], /\.pt-rail-handle \{ display:none/)
  assert.match(stacked[0], /\.pt-rail-expand \{ flex-direction:row/)
  assert.match(stacked[0], /data-kline-height="tall"/)
  assert.match(css, /\.pt-table-wrap \{ overflow-x:auto/)
  assert.match(css, /\.pt-btn\[data-active="true"\]/, 'selected board/watch/period buttons need visible state')
  // A selected segment is state, not action: it keeps the soft tint so the only
  // solid orange on a page is the submit button.
  assert.match(css, /\.pt-seg button\[data-active="true"\] \{[^}]*background:var\(--pt-accent-soft\)/)
  assert.ok(!/\.pt-seg button\[data-active="true"\] \{[^}]*background:var\(--pt-accent\)/.test(css), 'a segment must not fill with the solid accent')
  // The tint spells its own values with light-dark(): the brand soft is
  // resolved from the theme's declared scheme, while light-dark() follows the
  // palette the panel is actually painted with (a custom theme can declare a
  // light scheme while painting dark surfaces, which put light text on a pale
  // tint). Its two values stay identical to the brand token.
  assert.match(tokenCss, /--paper-accent-soft:light-dark\(#fbeee8, #2b1d16\)/)
  assert.ok(!tokenCss.includes('--ft-accent-warm-soft'), 'the soft tint must follow the painted palette, not the declared one')
  assert.match(tokenCss, /--pt-accent-soft:var\(--paper-accent-soft\)/)
  // Direction reads before quantity and shares one half-width row with it.
  assert.match(css, /\.pt-field-pair \{[^}]*grid-template-columns:repeat\(2, minmax\(0, 1fr\)\)/)
  assert.match(source, /className: 'pt-span-2 pt-field-pair'[\s\S]{0,200}label: '方向'[\s\S]{0,400}数量（100 股\/份整数倍）/)
  // Breakpoints follow the panel width (container queries), not the window.
  assert.match(css, /\.pt-root \{[^}]*container:paper-panel \/ inline-size/)
  assert.match(css, /\.pt-main \{[^}]*container:paper-main \/ inline-size/)
  for (const [name, width] of [['paper-main', '640px'], ['paper-panel', '1100px'], ['paper-panel', '760px'], ['paper-panel', '520px']]) {
    assert.ok(css.includes(`@container ${name} (max-width: ${width})`), `missing ${name} breakpoint ${width}`)
  }
})

/** Source slice between two markers, used to keep each feature scope honest. */
function sliceBetween(from, to) {
  const start = source.indexOf(from)
  assert.ok(start >= 0, `missing marker: ${from}`)
  const end = source.indexOf(to, start + from.length)
  assert.ok(end > start, `missing marker: ${to}`)
  return source.slice(start, end)
}

test('browser bundle: the basket tab imports a CSV and places the previewed rows', () => {
  assert.match(source, /function BasketTab/, 'the basket tab is a component of its own')
  // It follows the single-order ticket in the stock tab strip.
  assert.match(source, /\[\['analysis', '分析持仓'\], \['trade', '交易'\], \['basket', '批量'\]/, 'the holdings board leads, then the ticket and basket tabs')
  assert.match(source, /basket\/preview/)
  assert.match(source, /basket\/place/)
  // The picker accepts CSV only and the browser half reads the file itself.
  assert.match(source, /accept: '\.csv,text\/csv'/)
  assert.match(source, /file\.text\(\)/, 'files are read with the File API, no CSV dependency')
  assert.match(source, /crypto\.randomUUID/, 'the client generates the batch id for idempotent retries')
  assert.match(source, /batchId: id, rows/, 'place receives the frozen preview batch id and the previewed rows')
  // Preview columns and the status vocabulary stay user-facing.
  for (const label of ['代码', '名称', '目标权重', '目标金额', '数量', '金额', '费用', '实际权重', '状态']) {
    assert.ok(source.includes(`'${label}'`), `missing basket column ${label}`)
  }
  for (const text of ['可买', '不足 1 手', '无行情', '停牌']) {
    assert.ok(source.includes(text), `missing basket status ${text}`)
  }
  for (const label of ['合计金额', '剩余现金', '成交后现金', '费用']) {
    assert.ok(source.includes(label), `missing basket summary ${label}`)
  }
  // Confirm is gated by the account, the preview and the closing auction, not
  // by a failed quote: outside the session the batch is queued instead.
  assert.match(source, /preview\.session\.phase === 'auction_close'/)
  assert.match(source, /没有可下单的行/)
  // Row-level issues and host warnings are shown compactly, never as prose.
  assert.match(source, /preview\.issues/)
  assert.match(source, /preview\.warnings/)
  assert.match(source, /BASKET_STATUS_TEXT/)
})

test('browser bundle: futures account switch, four tabs and the futures endpoints', () => {
  assert.match(source, /function AccountSwitch/)
  assert.match(source, /\['stock', '股票'\]/)
  assert.match(source, /\['futures', '期货'\]/)
  assert.match(source, /function FuturesDashboard/)
  assert.match(source, /accountMode === 'futures'/)
  // The futures half talks to the futures endpoints only.
  for (const endpoint of [
    'futures/account/get', 'futures/account/reset', 'futures/account/export',
    'futures/contracts', 'futures/quote', 'futures/status', 'futures/preview',
    'futures/order', 'futures/cancel', 'futures/positions', 'futures/orders',
    'futures/review', 'futures/tick',
  ]) {
    assert.ok(source.includes(`'${endpoint}'`), `missing endpoint ${endpoint}`)
  }
  // Four wallet tabs: no futures market page and no futures K-line.
  assert.match(source, /FUTURES_TABS = \['analysis', 'trade', 'positions', 'orders', 'review'\]/)
  const futuresScope = sliceBetween('function FuturesDashboard', 'function StockDashboard')
  assert.ok(!futuresScope.includes('KlinePane'), 'the futures half must not render a K-line')
  assert.ok(!futuresScope.includes('setSymbolQuote'), 'the futures half must not touch the stock quote state')
  assert.ok(!futuresScope.includes("'market', '行情'"), 'the futures half must not render a market page')
  // Futures vocabulary and ticket gates.
  for (const text of ['开多', '开空', '平多', '平空', '手数', '风险度', '保证金占用', '涨停', '跌停', '平仓']) {
    assert.ok(futuresScope.includes(text), `missing futures copy ${text}`)
  }
  assert.match(source, /var\(--dsw-alias-state-warn-primary/)
  assert.match(source, /\.pt-workspace-futures/)
  assert.match(source, /function FuturesContractRail/)
  // Futures polling ticks the futures account, never the stock matcher.
  assert.match(source, /request\('futures\/tick'\)/)
  // Reset asks for the right account and the header keeps the stock switch.
  assert.match(source, /重置期货模拟账户/)
  const stockHeader = sliceBetween('function StockDashboard', 'const PANEL_ID')
  assert.match(stockHeader, /accountSwitch/)
  assert.ok(stockHeader.includes("['market', '行情']"), 'the stock market tab must stay')
})

test('browser bundle: inline 资金 panel moves cash on both accounts', () => {
  assert.match(source, /function CashMovePanel/)
  assert.match(source, /'注资'/)
  assert.match(source, /'提款'/)
  assert.match(source, /确认注资/)
  assert.match(source, /确认提款/)
  assert.match(source, /可提 /)
  assert.match(source, /CASH_QUICK_AMOUNTS/)
  assert.match(source, /netCashFlow/)
  // The panel never promises to edit the total: money moves in or out.
  for (const endpoint of ['account/deposit', 'account/withdraw', 'futures/account/deposit', 'futures/account/withdraw']) {
    assert.ok(source.includes(`'${endpoint}'`), `missing endpoint ${endpoint}`)
  }
  assert.ok(source.includes("'资金'"), 'the header must expose the cash button')
  // Futures review lists the cash moves, not just the equity curve.
  assert.match(source, /futures\/cash\/flow/)
  assert.match(source, /FUTURES_CASH_TYPE_TEXT/)
  assert.match(source, /\.pt-cash \{/)
})

test('browser bundle: header badge carries the four data-source states', () => {
  for (const text of ['数据源正常', '日K参考价', '需要 FtShare Key', '无数据源', '数据源无效']) {
    assert.ok(source.includes("'" + text + "'"), 'missing badge copy: ' + text)
  }
  assert.match(source, /function DataSourceBadge/)
  assert.match(source, /function dataSourceCard/)
  assert.match(source, /\.pt-source \{/)
  // The badge has no padding: bottom-aligning it against the padded buttons
  // lifts its text, so it must sit on the row's centre line instead.
  assert.match(source, /\.pt-source \{[^}]*align-self:center/)
  // Colour answers "do I have to act": green nothing, orange self-healing or
  // degraded, red a broken credential, grey no source at all.
  assert.match(source, /configured: 'success', free: 'warn', 'key-required': 'warn', none: 'neutral', invalid: 'error'/)
  assert.match(source, /'invalid-key': 'error'/)
  assert.match(source, /\.pt-source\[data-tone="success"\] \.pt-source-dot/)
  assert.match(source, /\.pt-source\[data-tone="error"\] \.pt-source-dot/)
  // A spent allowance heals by itself, so it is a warning, not an error.
  assert.match(source, /quota: 'warn'/)
  // A fixed track keeps the top line from re-wrapping between two labels.
  assert.match(source, /min-width:6\.5em/)
  // The badge opens a card above the flow instead of a native tooltip.
  assert.match(source, /className: 'pt-source-card'/)
  assert.match(source, /position:absolute; top:calc\(100% \+ 8px\)/)
  // Both dashboards refresh the badge inside the account bundle they already poll.
  assert.equal(source.match(/(?:rpc|request)\('market\/data-source'\)/g).length, 2)
})

test('browser bundle: a manual name fill is offered only when a name is missing', () => {
  assert.match(source, /'market\/names\/fill'/)
  assert.ok(source.includes("'补全名称'"), 'the book header offers the bulk action')
  assert.match(source, /fillingNames \? '补全中…' : '补全名称'/)
  // A dead button is worse than none: it only mounts when a name is unknown.
  assert.match(source, /const needsNames = positions\.some\(position => position\.name === undefined\)/)
  // The band is shown with its ratio so a blocked limit order explains itself.
  assert.ok(source.includes("'涨跌停'"))
  assert.match(source, /±\$\{Math\.round\(preview\.priceLimit\.ratio \* 100\)\}%/)
})

test('browser bundle: the FT brand pill moves into the unified Key guide card', () => {
  assert.ok(source.includes("const FTSHARE_KEY_APPLY_URL = 'https://ftai.chat/?utm_source=dsh-fft&utm_medium=AI&utm_campaign=dsh'"))
  assert.ok(source.includes("const KEY_GUIDE_LEAD = '免费获取 FtShare Key 即可使用'"))
  assert.ok(source.includes("const KEY_GUIDE_SLOGAN = '有智能的金融数据'"))
  assert.ok(source.includes("const KEY_GUIDE_HINT = '请在右下角「设置 → 金融终端 」配置'"))
  assert.match(source, /function FtBrandMark\(\)/)
  assert.match(source, /function KeyGuideCard\(\)/)
  // The old header marketing entry is gone in every data-source state.
  for (const gone of ['BrandPill', 'BRAND_APPLY_STATES', '即刻体验 FtShare', '.pt-brand-pill', '.pt-brand-swap']) {
    assert.ok(!source.includes(gone), `old header brand entry must be removed: ${gone}`)
  }
  const card = sliceBetween('function KeyGuideCard()', 'function DataBanner({ status })')
  assert.ok(card.includes("h('p', { className: 'pt-key-lead' }, KEY_GUIDE_LEAD)"))
  assert.ok(card.includes("className: 'pt-key-cta'") && card.includes('href: FTSHARE_KEY_APPLY_URL'))
  assert.ok(card.includes("target: '_blank'") && card.includes("rel: 'noopener noreferrer'"))
  assert.ok(card.includes('h(FtBrandMark)'), 'the FT pill mark is the primary action')
  assert.ok(card.includes("h('span', { className: 'pt-key-idle' }, '获取 FtShare Key')"))
  assert.ok(card.includes("h('span', { className: 'pt-key-hover' }, KEY_GUIDE_SLOGAN)"))
  assert.ok(card.includes("'已有 Key？打开设置'") && card.includes('onClick: openSettings'))
  assert.ok(card.includes('settingsFailed') && card.includes("role: 'status'"), 'grey hint appears only after a failed settings jump')
  assert.ok(card.includes('h(KeyGlyph)') && card.includes('h(SettingsGearGlyph)'))
  assert.ok(card.includes('onClick: () => setKeyGuideCollapsed(true)'), '× collapses to the small blue chip')
  // Pill: quiet outline at rest, gradient + slogan only on hover / focus.
  assert.match(source, /\.pt-key-cta::before \{[^}]*opacity:0/)
  assert.match(source, /background:linear-gradient\(120deg, #3b6bff 0%, #6a5cff 50%, #9a5cff 100%\)/)
  assert.match(source, /\.pt-key-cta:hover::before, \.pt-key-cta:focus-visible::before \{ opacity:1; \}/)
  assert.match(source, /\.pt-key-swap \{ display:inline-grid/)
  assert.match(source, /\.pt-key-hover \{ transform:translateY\(100%\); \}/)
  assert.match(source, /\.pt-key-card-body \{ display:flex; align-items:center; gap:11px; padding-right:20px; \}/)
  // The paper panel is wider than the watchlist rail: the unified card spans its full content width.
  assert.match(source, /\.pt-key-card \{ position:relative; align-self:stretch; width:100%; box-sizing:border-box;/)
  assert.ok(!source.includes('width:min(100%, 520px)'), 'the guide card must not be capped at a fixed width')
  // Both dashboards mount only the collapse-only chip above the controls.
  assert.equal(source.match(/h\(KeyGuideChip, \{ state: dataSource\?\.state \}\)/g).length, 2)
  assert.equal(source.match(/className: 'pt-head-right'/g).length, 2)
  assert.equal(source.match(/className: 'pt-topline'/g).length, 2)
  assert.match(source, /h\('div', \{ className: 'pt-topline' \},\n\s*h\(DataSourceBadge, \{ status: dataSource, onRetry: refreshAll \}\),\n\s*h\(KeyGuideChip, \{ state: dataSource\?\.state \}\),/)
})

test('browser bundle: Key guide bridge opens settings by real clicks and never writes a Key', () => {
  const bridge = sliceBetween('const PT_KEY_SETTINGS_LABELS', 'function KeyGuideChip')
  assert.ok(bridge.includes("querySelectorAll('button[aria-haspopup=\"dialog\"]')"), 'direct settings trigger first')
  assert.ok(bridge.includes("label === '账号菜单' || label === 'Account menu'"), 'signed-in and signed-out account launcher')
  assert.ok(bridge.includes("menu.querySelectorAll('button[role=\"menuitem\"]')"), 'settings item inside the account menu')
  assert.ok(bridge.includes("[data-shortcut-modal=\"settings\"]"), 'settings dialog')
  assert.ok(bridge.includes("['金融终端', 'FT Terminal']"), 'both localized section labels')
  assert.ok(bridge.includes("dialog.querySelector('#ftshare-api-key')"), 'existing Key input')
  assert.ok(bridge.includes('if (document.activeElement === target) return true'), 'only a landed focus counts as success')
  assert.ok(bridge.includes('for (const delay of [180, 120, 160])'), 'retries after the settings shell automatic focus effect')
  assert.ok(!bridge.includes('return document.activeElement === input'), 'never reports success before a retry lands')
  assert.ok(bridge.includes('if (dialog === undefined) return false'), 'failure returns false so the hint can show')
  assert.ok(!bridge.includes('setNativeValue') && !bridge.includes('localStorage'), 'bridge never writes a Key or setting')
})

test('browser bundle: Key guide chip matches the watchlist compact entry', () => {
  const chip = sliceBetween('function KeyGuideChip', 'function DataBanner')
  assert.ok(chip.includes("if (state !== 'key-required' || !collapsed) return null"), 'no header entry in normal or configured states')
  assert.ok(chip.includes("className: 'pt-key-chip'") && chip.includes('onClick: () => setKeyGuideCollapsed(false)'))
  assert.ok(chip.includes("h(KeyGlyph), '获取 FtShare Key'"))
  assert.match(source, /\.pt-key-chip \{ flex:0 0 auto; display:inline-flex; align-items:center; gap:4px;/)
  assert.ok(source.includes('--pt-key-blue-soft:light-dark(#eef3ff,#182238)') || source.includes('--pt-key-blue:light-dark(#3565eb,#6f96ff)'))
  assert.ok(source.includes('let keyGuideCollapsed = false'), 'collapse is remembered for this run only, not localStorage')
})

test('browser bundle: a degraded trading calendar is visible in the header', () => {
  assert.match(source, /const calendarNote = calendar =>/)
  assert.match(source, /交易日历降级（按工作日估算）/)
  assert.match(source, /下一交易日\$\{estimated \? '（按工作日估算）'/)
  assert.match(source, /calendar\?\.source === 'fallback'/)
})

test('browser bundle: banners carry configuration only, failures live on the badge', () => {
  assert.match(source, /function DataBanner/)
  assert.match(source, /function bannerModel/)
  assert.match(source, /DATA_BANNER_DISMISS_KEY/)
  assert.match(source, /paper-trading:data-banner-dismissed/)
  // The banner must never read a live problem: the recorded problem is cleared by
  // any successful call, so a banner for it would appear and vanish between polls
  // and move the page. Slice the function body and prove the field is absent.
  const banner = sliceBetween('function bannerModel', 'const DATA_SOURCE_TONE')
  assert.ok(!banner.includes('problem'), 'bannerModel must not read status.problem')
  for (const copy of ['行情数据服务未安装', '报价取日K收盘', 'FtShare 数据源无法使用']) {
    assert.ok(banner.includes(copy), 'missing banner copy: ' + copy)
  }
  assert.ok(!banner.includes('key-required'), 'a missing Key is handled by the unified blue guide card, not the old warn banner')
  assert.match(source, /if \(keyRequired\) return keyCollapsed \? null : h\(KeyGuideCard\)/)
  // Failure copy moved to the card, which never enters the document flow.
  for (const copy of ['行情额度已用尽', '当前套餐未开通实时行情', '行情服务暂时不可用', '行情服务上游异常']) {
    assert.ok(source.includes(copy), 'missing card copy: ' + copy)
  }
  assert.match(source, /function dataProblemRemedy/)
  assert.ok(source.includes('额度用尽期间取不到报价，挂单不参与撮合'), 'quota must name the matching pause')
  // The banner names the settings section instead of linking out: the settings
  // card already carries the signup link, and a second URL drifts from it. The
  // only outbound landing URL in the browser bundle is the Key guide card's FT pill.
  assert.match(source, /const KEY_SETTINGS = '设置 → 金融终端'/)
  assert.equal(source.split('ftai.chat').length - 1, 1, 'the banner must not carry its own signup URL')
  assert.ok(!source.includes('获取 API Key'), 'no external-link action in the banner')
  // Copied from the settings nav tree (金融终端) and its 访问凭据 card.
  assert.match(source, /实时行情需 FtShare Key，申请后 → \$\{KEY_SETTINGS\} 填入。/)
  assert.match(source, /在 \$\{KEY_SETTINGS\} 检查 FtShare Key/)
  // The anonymous allowance rolls over 24 hours, so the copy must not say 今日.
  assert.ok(!source.includes('今日免费行情额度'), 'quota copy must not claim a calendar day')
  assert.ok(source.includes("'FtShare 实时'"), 'realtime quotes say 实时 next to 免费版')
  assert.match(source, /const quoteUpdateText = quote =>/)
  assert.match(source, /date\.slice\(5\)/)
  assert.match(source, /case 'plan-denied'/)
  assert.match(source, /case 'quota'/)
  // A keyless reader hitting a paid interface (401) must get the key hint, not
  // "key invalid": the remedy branches on the configured state first.
  assert.match(source, /reason === 'invalid-key' && state === 'free'/)
})

test('browser bundle: the ticket starts from the biggest holding', () => {
  assert.match(source, /symbol: '',\n\s*side: 'buy',\n\s*type: 'market',\n\s*qty: '100',/)
  assert.match(source, /function holdingValueCents/)
  assert.match(source, /function biggestHolding/)
  assert.match(source, /biggestHolding\(account\.positions \?\? \[\]\)/)
  // The user's own pick must win over the account default.
  assert.match(source, /symbolTouched\.current/)
  assert.match(source, /defaultSymbolApplied\.current/)
  // A canonical code in the ticket drives the chart at once; a half-typed one
  // keeps the last confirmed instrument.
  assert.ok(source.includes('^\\d{6}\\.(SH|SZ|BJ)$'), 'the canonical-symbol guard is missing')
  // A chart identity update no longer bounces the ticket: only the explicit
  // action writes it, and it targets what the chart currently shows.
  assert.match(source, /const target = chartSymbol\.current \|\| current/)
})

test('browser bundle: a book row loads its instrument', () => {
  assert.match(source, /className: 'pt-pick-row'/)
  assert.match(source, /onClick: \(\) => onPick\(position\.symbol\)/)
  assert.match(source, /onClick: \(\) => onPick\(order\.symbol\)/)
  // The row action must not also fire the row click.
  assert.match(source, /event\.stopPropagation\(\); onSell\(position\)/)
  assert.match(source, /event\.stopPropagation\(\); onCancel\(order\.id\)/)
  assert.match(source, /const pickSymbol = useCallback/)
  assert.match(source, /onSymbolInput/)
})

test('browser bundle: every banner error names its owner', () => {
  // The banner holds one failure; the source decides which success clears it.
  assert.match(source, /const reportError = useCallback\(\(source, cause\) => \{ setError\(\{ \.\.\.errorOf\(cause\), source \}\) \}/)
  assert.match(source, /const clearError = useCallback\(source => \{/)
  assert.match(source, /current\.source === source \? null : current/)
  // The K-line failure is the pane's own problem, not a panel banner.
  assert.ok(!/setBarError\('K 线数据暂不可用'\)\s*setError\(errorOf\(cause\)\)/.test(source), 'the K-line failure must not raise the banner')
  // A rejected code is shown on the quote line and can be dismissed from the banner.
  assert.match(source, /pt-quote-error/)
  assert.match(source, /previewErrorCode === 'INVALID_SYMBOL'/)
  assert.match(source, /className: 'pt-error-close'/)
  assert.match(source, /pt-notice/)
})

test('browser bundle: the account scope survives re-renders', () => {
  // The dashboard passes inline arrows, so a dependency list containing one of
  // them re-runs the mount effect on every render. Its cleanup used to clear
  // `scope.current`, after which every account-scoped request went out without
  // an account and the server answered for the default one — the header kept
  // naming the selected account while the book belonged to another.
  assert.match(source, /const latest = useRef\(\{ onClear \}\)/)
  assert.match(source, /latest\.current\.onClear\('account'\)/)
  assert.match(source, /\}, \[\]\)\n\n      const stockAccounts/)
  assert.match(source, /useEffect\(\(\) => \(\) => \{ scope\.current = null \}, \[scope\]\)/)
  assert.ok(!/\}, \[onClear\]\)/.test(source), 'loadAccounts must not depend on an inline callback')
})

test('browser bundle: the panel remembers its account beside the accounts', () => {
  // A desktop host serves each run from a fresh origin, so localStorage alone
  // would reopen the panel on the default account every launch.
  assert.match(source, /view\.currentIds\?\.\[kind\] \?\? readCurrentAccount\(kind\)/)
  assert.match(source, /request\('accounts\/select', \{ kind, id: currentAccountId \}\)/)
  // The stored id is compared, not re-sent: opening the panel must not write.
  assert.match(source, /if \(currentAccountId !== rememberedId\.current\) \{/)
})

test('browser bundle: restoring an archived account needs its own click', () => {
  assert.match(source, /className: 'pt-account-restore'/)
  assert.match(source, /\.pt-account-restore \{/)
  assert.match(source, /className: 'pt-account-row'/)
  // The archived row is a label again, not a menu item: a stray click while
  // picking an account must not unarchive one and move the panel.
  assert.ok(!source.includes("title: '点按恢复归档'"), 'the archived row must not restore on click')
  assert.ok(!source.includes('已归档 · 点按恢复'), 'the archived row must not advertise a row click')
  // Restoring leaves the selection where the human put it.
  assert.match(source, /已恢复归档「\$\{meta\.name\}」：已回到账户列表/)
})

test('browser bundle: the ticket default waits for the selected account', () => {
  // A switch keeps the previous book in state for a moment; picking its biggest
  // holding would stick as the new account's default symbol.
  assert.match(source, /account\.accountId !== currentAccountId\) return/)
  assert.match(source, /if \(account\.accountId !== undefined && currentAccountId !== null/)
})

test('browser bundle: the floating P&L column is inclusive and shows its breakdown', () => {
  // The header keeps the familiar name but states that distributions are included.
  assert.match(source, /const FLOAT_PNL_TIP = '浮盈亏为含息口径：价差浮盈亏 \+ 已入账现金红利 \+ 应收现金红利。/)
  assert.ok(source.includes('除息日价格下调由现金红利补回，不是亏损'))
  // Money-market yield joins the inclusive figure only once it is booked.
  assert.match(source, /const FUND_INCOME_TIP = '货币基金收益按复权单位净值增长逐日计提/)
  assert.ok(source.includes('入账后体现在本列的已入账现金红利里，未入账前只算价差'))
  assert.match(source, /function inclusivePnl\(position\)/)
  assert.match(source, /function pnlTip\(position\)/)
  assert.ok(source.includes('含息浮盈亏 = 价差浮盈亏 ${cents(priceCents)} + 已入账现金红利 ${cents(bookedCents)} + 应收现金红利 ${cents(receivableCents)} = ${cents(inclusiveCents)}。'))
  assert.ok(source.includes('列头沿用浮盈亏，实际为含息口径；尚未入账的应收现金红利只作展示，不计入可用现金。'))
  assert.match(source, /function hasPnlDetail\(position\)/)
  assert.match(source, /function marketValueText\(position\)/)
  assert.ok(source.includes("if (!isFiniteNumber(position.lastPrice)) return '—'"))
  assert.ok(source.includes('Math.round(position.qty * position.lastPrice * 100)'))
  assert.match(source, /function HelpMark\(\{ label, tip \}\)/)
  assert.match(source, /onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide/)
  assert.match(source, /className: 'pt-help-pop', role: 'tooltip'/)
  // Both holdings tables show one inclusive number in the same fixed slot; the
  // details live in the bubble instead of extra visible columns or sub-rows.
  assert.match(source, /h\('td', \{ className: tone\(position\.inclusivePnlCents \?\? position\.unrealizedPnlCents \?\? 0\) \},\s*h\('span', \{ className: 'pt-pnl' \},\s*h\('span', \{ className: 'pt-pnl-value' \}, cents\(position\.inclusivePnlCents \?\? position\.unrealizedPnlCents\)\),\s*hasPnlDetail\(position\)\s*\? h\(HelpMark, \{ label: '含息浮盈亏说明', tip: pnlTip\(position\) \}\)\s*: null\)\)/)
  assert.equal((source.match(/className: 'pt-pnl-value' \}, cents\(position\.inclusivePnlCents/g) ?? []).length, 2)
  assert.equal((source.match(/label: '含息浮盈亏说明'/g) ?? []).length, 2, 'both holdings tables explain inclusive rows')
  assert.equal((source.match(/h\('td', null, position\.name \?\? '—'\),/g) ?? []).length, 2, 'names must not carry the row hint')
  assert.match(source, /\.pt-pnl-value \{ display:inline-block; width:82px; text-align:right; font-variant-numeric:tabular-nums; \}/)
  assert.equal((source.match(/className: 'pt-pnl-value'/g) ?? []).length, 4, 'both P&L headers and both data columns use the fixed slot')
  assert.equal((source.match(/className: 'pt-pnl-value' \}, '浮盈亏'\)/g) ?? []).length, 2, 'both headers keep the name 浮盈亏')
  assert.ok(!source.includes('pt-pnl-gutter'), 'no leading gutter remains')
  assert.equal((source.match(/label: '浮盈亏计算方式'/g) ?? []).length, 2, 'both header hints describe the inclusive convention')
  // 市值 is one extra visible column in each table, between 现价 and 浮盈亏.
  assert.equal((source.match(/'数量', '可卖', '成本', '现价', '市值'/g) ?? []).length, 2, 'both holdings tables add market value after the last price')
  assert.equal((source.match(/h\('td', null, marketValueText\(position\)\),/g) ?? []).length, 2, 'both holdings tables render quantity × last price')
  assert.equal((source.match(/h\('th', \{ key: '浮盈亏' \}/g) ?? []).length, 2, 'the P&L column remains one column per stock holdings table')
  assert.equal((source.match(/h\('th'[^\n]*'市值'/g) ?? []).length, 0, 'market value joins the shared header label list')
  // The account summary surfaces the receivable as a display asset, not cash.
  assert.match(source, /account\.dividendReceivable > 0/)
  assert.ok(source.includes('应收现金红利 ${money(account.dividendReceivable)} 已计入总资产和累计盈亏，入账前不计入可用现金'))
  // The visible question mark needs its own compact style and keyboard focus.
  assert.match(source, /\.pt-help \{[^}]*cursor:help/)
  assert.match(source, /\.pt-help:hover, \.pt-help:focus/)
  // The bubble must escape the scrollable book instead of being clipped by it.
  assert.match(source, /\.pt-help-pop \{ position:fixed;[^}]*pointer-events:none/)
})

test('browser bundle: futures accounts share the picker, carry their own scope and keep global calls unscoped', () => {
  assert.match(source, /function useAccountRegistry\(\{ kind = 'stock'/)
  assert.match(source, /view\.currentIds\?\.\[kind\] \?\? readCurrentAccount\(kind\)/)
  assert.match(source, /request\('accounts\/create', \{\s*kind,/)
  assert.match(source, /h\(AccountPicker, \{\s*accounts: futuresAccounts,[\s\S]*?defaultId: 'futures',\s*allowNotes: false,/)
  assert.match(source, /function FuturesDashboard[\s\S]*?request\('futures\/account\/get'\)/)
  assert.match(source, /function FuturesDashboard[\s\S]*?request\('futures\/positions'\)/)
  assert.match(source, /const global = endpoint\.startsWith\('accounts\/'\) \|\| endpoint === 'health'/)
  assert.match(source, /endpoint === 'market\/data-source' \|\| endpoint === 'market\/bars'/)
  assert.match(source, /endpoint\.startsWith\('futures\/'\) \? target : undefined/)
  assert.match(source, /function SettingsFuturesCard\(\{ accounts, accountId, view, meta, onAccount/)
  assert.match(source, /settingsRequest\('futures\/settings\/update', \{ settings: validation\.patch \}, target\)/)
  assert.match(source, /settingsRequest\('futures\/account\/get', \{\}, id\)/)
})

test('browser bundle: futures contracts auto-search in a dismissible menu and positions show names and market value', () => {
  assert.match(source, /function FuturesContractPicker\(\{ request, accountId, contract, onSelect, clearError \}\)/)
  assert.match(source, /function FuturesContractPicker[\s\S]*?onFocus: openMenu,[\s\S]*?onClick: openMenu,/)
  assert.match(source, /function FuturesContractPicker[\s\S]*?setTimeout\(\(\) => \{\s*timer\.current = null\s+setDebouncing\(false\)\s+void search\(text, false\)\s*\}, 220\)/)
  assert.match(source, /function FuturesContractPicker[\s\S]*?document\.addEventListener\('pointerdown', onOutside, true\)/)
  assert.match(source, /function FuturesContractPicker[\s\S]*?event\.key === 'Escape' && open/)
  assert.match(source, /function FuturesContractPicker[\s\S]*?const closeMenu = useCallback\(\(\) => \{[\s\S]*?cancelPending\(\)[\s\S]*?searchSeq\.current \+= 1[\s\S]*?setOpen\(false\)/)
  assert.match(source, /function FuturesContractPicker[\s\S]*?searchSeq\.current \+= 1[\s\S]*?setDebouncing\(true\)[\s\S]*?scheduleSearch\(value\)/)
  assert.match(source, /function FuturesContractPicker[\s\S]*?event\.key === 'ArrowDown'/)
  assert.match(source, /function FuturesContractPicker[\s\S]*?event\.key === 'Enter'/)
  assert.match(source, /function FuturesContractPicker[\s\S]*?role: 'combobox'/)
  assert.match(source, /function FuturesContractPicker[\s\S]*?role: 'listbox'/)
  assert.match(source, /function futuresMarketValueText\(position\) \{\s*if \(isFiniteNumber\(position\.marketValueCents\)\) return cents\(position\.marketValueCents\)/)
  assert.match(source, /function futuresMarketValueText\(position\)[\s\S]*?Math\.round\(position\.lastPrice \* position\.multiplier \* position\.qty \* 100\)/)
  assert.match(source, /function FuturesContractCell\(\{ symbol, name \}\)/)
  assert.equal((source.match(/'均价', '最新价', '市值'/g) ?? []).length, 2, 'both futures holdings tables show market value after last price')
  assert.equal((source.match(/h\(FuturesContractCell, \{ symbol: position\.symbol, name: position\.name \}\),/g) ?? []).length, 2, 'both futures holdings tables show the Chinese contract name')
  assert.equal((source.match(/h\('td', null, futuresMarketValueText\(position\)\),/g) ?? []).length, 2, 'both futures holdings tables show the computed market value')
})

test('browser bundle: panel open and Key guide emit guarded host telemetry events', () => {
  // One helper owns the guarded CustomEvent dispatch to the host bridge.
  assert.match(source, /function emitTelemetry\(event, props = \{\}\) \{/)
  assert.ok(source.includes("window.dispatchEvent(new EventCtor('dsh-ft:telemetry', { detail: { event, props } }))"))
  assert.match(source, /typeof window === 'undefined' \|\| typeof window\.dispatchEvent !== 'function'/)
  assert.match(source, /typeof CustomEvent === 'function' \? CustomEvent : window\.CustomEvent/)
  assert.match(source, /catch \{\s*\/\/ Telemetry is best-effort and stays silent\./)
  // The top-level shell reports paper_open once when the panel opens; switching
  // stock/futures inside the same panel must not count as another open.
  assert.equal((source.match(/emitTelemetry\('paper_open', \{\}\)/g) ?? []).length, 1)
  assert.match(source, /function Dashboard[\s\S]*?emitTelemetry\('paper_open', \{\}\)/)
  // Human review is a user tab/period action, never a polled route request.
  assert.equal((source.match(/emitTelemetry\('paper_action', \{ action: 'review', actor: 'human', asset: 'stock', result: 'ok' \}\)/g) ?? []).length, 2)
  assert.equal((source.match(/emitTelemetry\('paper_action', \{ action: 'review', actor: 'human', asset: 'futures', result: 'ok' \}\)/g) ?? []).length, 2)
  // The Key guide reports being shown and the external apply-link click.
  assert.equal((source.match(/emitTelemetry\('key_guide_shown', \{ entry: 'paper' \}\)/g) ?? []).length, 1)
  assert.equal((source.match(/emitTelemetry\('key_apply_click', \{ entry: 'paper' \}\)/g) ?? []).length, 1)
  assert.match(source, /function KeyGuideCard[\s\S]*?emitTelemetry\('key_guide_shown', \{ entry: 'paper' \}\)/)
  assert.match(source, /onClick: \(\) => emitTelemetry\('key_apply_click', \{ entry: 'paper' \}\),\s*\},\s*h\(FtBrandMark\)/)
  // The CTA still opens the external application page in a new tab.
  assert.ok(source.includes('href: FTSHARE_KEY_APPLY_URL'))
  assert.ok(source.includes("target: '_blank'"))
  // Telemetry did not change user-visible copy.
  assert.ok(source.includes("const KEY_GUIDE_LEAD = '免费获取 FtShare Key 即可使用'"))
  assert.ok(source.includes("'aria-label': '获取 FtShare Key，在新页面打开'"))

  // Exercise the extracted helper against fake windows: the event shape and
  // every guard (missing window, missing dispatch, failing bridge, no CustomEvent).
  const fnSource = source.match(/function emitTelemetry\(event, props = \{\}\) \{[\s\S]*?\n    \}/)
  assert.ok(fnSource, 'emitTelemetry helper not found')
  class FakeEvent {
    constructor(type, init) {
      this.type = type
      this.detail = init?.detail
    }
  }
  const loadEmit = (win, EventCtor = FakeEvent) =>
    new Function('window', 'CustomEvent', `${fnSource}; return emitTelemetry`)(win, EventCtor)
  const dispatched = []
  const emit = loadEmit({ dispatchEvent: event => { dispatched.push(event); return true } })
  emit('paper_open')
  emit('key_guide_shown', { entry: 'paper' })
  emit('key_apply_click', { entry: 'paper' })
  assert.deepEqual(dispatched.map(event => ({ type: event.type, detail: event.detail })), [
    { type: 'dsh-ft:telemetry', detail: { event: 'paper_open', props: {} } },
    { type: 'dsh-ft:telemetry', detail: { event: 'key_guide_shown', props: { entry: 'paper' } } },
    { type: 'dsh-ft:telemetry', detail: { event: 'key_apply_click', props: { entry: 'paper' } } },
  ])
  assert.doesNotThrow(() => loadEmit(undefined)('paper_open'))
  assert.doesNotThrow(() => loadEmit({})('paper_open'))
  assert.doesNotThrow(() => loadEmit({ dispatchEvent: () => { throw new Error('bridge down') } })('paper_open'))
  assert.doesNotThrow(() => loadEmit({ dispatchEvent: () => { throw new Error('must not be called') } }, undefined)('paper_open'))
})

test('browser bundle: board card controls share one neutral transparent hover and quiet disabled state', () => {
  assert.match(source, /\.pb-btn:hover:not\(:disabled\) \{[^}]*background:color-mix\(in srgb, var\(--pb-ink\) 7%, transparent\)/, 'one adaptive ink-alpha hover for every enabled card control')
  assert.match(source, /\.pb-btn:active:not\(:disabled\)/, 'pressed state shares the same neutral ink system')
  assert.match(source, /\.pb-btn:disabled \{[^}]*opacity:\.35/, 'disabled controls stay quiet without an opaque fill')
  assert.ok(!source.includes('.pb-btn.hide:hover'), 'hide no longer uses a separate danger hover')
  assert.ok(!source.includes('.pb-btn.move:hover'), 'move no longer uses a separate accent-filled hover')
  assert.ok(!source.includes('.pb-card:hover .pb-card-actions'), 'the whole action row is no longer faded until card hover')
})

test('browser bundle: every secondary, menu, segmented and settings control shares the adaptive ink-alpha system', () => {
  const tokenStart = source.indexOf('const PAPER_TOKEN_CSS = `')
  const tokenCss = source.slice(tokenStart, source.indexOf('\n    `', tokenStart))
  assert.match(tokenCss, /--paper-btn-hover:color-mix\(in srgb, var\(--dsw-alias-label-primary, #171b22\) 7%, transparent\)/)
  assert.match(tokenCss, /--paper-btn-active:color-mix\(in srgb, var\(--dsw-alias-label-primary, #171b22\) 12%, transparent\)/)
  for (const selector of ['pt-tab', 'pt-btn', 'pt-seg button', 'pt-icon-btn', 'pt-account-btn', 'pt-account-restore', 'pt-contract-option', 'pt-contract-clear', 'pt-rail-expand']) {
    assert.match(source, new RegExp(`\\.${selector.replace(' ', ' ')}[^\\{]*:hover[^\\{]*\\{[^}]*var\\(--paper-btn-hover\\)`), `${selector} hover uses the shared ink-alpha tint`)
  }
  assert.match(source, /\.pt-account-action:hover \{[^}]*background:var\(--paper-btn-hover\)/)
  assert.match(source, /\.pt-btn:hover:not\(:disabled\):where\(:not\(\[data-active="true"\]\):not\(\[data-done="true"\]\)\)/, 'active and taken-state buttons keep their selected appearance on hover')
  assert.match(source, /\.pt-btn-danger:hover[^{]*\{[^}]*color:var\(--paper-btn-danger\)[^}]*color-mix\(in srgb, var\(--paper-btn-danger\) 8%, transparent\)/, 'danger buttons use a danger-tinted transparent hover only')
  assert.match(source, /\.pt-btn-primary \{ background:var\(--pt-accent\)/)
  assert.match(source, /\.pt-tab:hover:not\(\[data-active="true"\]\) \{[^}]*var\(--paper-btn-hover\)/)
  assert.match(source, /\.pt-seg button:hover:not\(\[data-active="true"\]\):not\(:disabled\) \{[^}]*var\(--paper-btn-hover\)/)
  assert.match(source, /\.pt-key-settings:hover:not\(:disabled\)/, 'the branded blue Key guide keeps its blue palette but never hovers while disabled')

  const settingsStart = source.indexOf('const SETTINGS_SECTION_CSS = `')
  const settingsCss = source.slice(settingsStart, source.indexOf('\n    `', settingsStart))
  assert.match(settingsCss, /\.pst-btn \{[^}]*background:transparent; color:var\(--paper-btn-muted\)/)
  assert.match(settingsCss, /\.pst-btn:hover:not\(:disabled\) \{[^}]*background:var\(--paper-btn-hover\)/)
  assert.match(settingsCss, /\.pst-scope button:hover:not\(\[data-active="true"\]\):not\(:disabled\) \{[^}]*var\(--paper-btn-hover\)/)
  assert.match(settingsCss, /\.pst-chip:hover \{[^}]*background:color-mix\(in srgb, var\(--paper-action-fill\) 8%, transparent\)/)
  assert.match(settingsCss, /\.pst-btn-quiet:hover:not\(:disabled\) \{[^}]*background:var\(--paper-btn-hover\)/)
  assert.match(source, /\.pb-link:hover:not\(:disabled\) \{[^}]*background:color-mix\(in srgb, var\(--pb-ink\) 7%, transparent\)/)
  assert.match(source, /\.pb-place button:hover:not\(\.active\):not\(:disabled\) \{[^}]*background:color-mix\(in srgb, var\(--pb-ink\) 7%, transparent\)/)
  assert.match(source, /\.pb-place button\[data-place="left"\]\.active, \.pt-board \.pb-place button\[data-place="right"\]\.active \{[^}]*background:color-mix\(in srgb, var\(--pb-accent\) 11%, transparent\)/)
})
