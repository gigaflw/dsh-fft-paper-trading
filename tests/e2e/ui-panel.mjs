#!/usr/bin/env node
/**
 * 浏览器端端到端：真 React DOM + 真客户端 bundle + 假 RPC。
 *
 *   node tests/e2e/ui-panel.mjs
 *
 * 不启动 DSH，也不碰 ~/.dsh：把 lib/client.js 里的面板挂到一个静态页，
 * window.fetch 指向本页内的假后端，然后按用户路径点按钮、断言 DOM。
 * 覆盖：股票面板、批量导入→预览→下单、期货账户切换→搜合约→预览→开仓。
 *
 * 验收截图（只挂设置分区，套自定义深青主题，输出禁用/启用两张股票卡）：
 *   SETTINGS_SHOT_DIR=/abs/dir SETTINGS_SHOT_PREFIX=after node tests/e2e/ui-panel.mjs
 *
 * 前置：`pnpm build`（本脚本直接读 lib/client.js）；react-dom UMD 需要可寻址。
 * 本机一次性准备：
 *   mkdir -p build/ui-deps && (cd build/ui-deps && npm i react@18.3.1 react-dom@18.3.1)
 * 或用 REACT_UMD_DIR 指向同时含 react.development.js / react-dom.development.js 的目录。
 */
import http from 'node:http'
import net from 'node:net'
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)))
const failures = []
const assert = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? `  ← ${detail}` : ''}`)
  if (!ok) failures.push(name)
}
const findUmd = () => {
  const explicit = process.env.REACT_UMD_DIR
  if (explicit) {
    // Accept either a node_modules-style root or a flat directory holding both
    // development bundles.
    const nested = { react: join(explicit, 'react', 'umd'), reactDom: join(explicit, 'react-dom', 'umd') }
    if (existsSync(join(nested.react, 'react.development.js'))) return nested
    return { react: explicit, reactDom: explicit }
  }
  const candidates = [
    join(root, 'build/ui-deps/node_modules'),
    join(root, 'node_modules'),
  ]
  for (const base of candidates) {
    const dir = join(base, 'react', 'umd')
    const reactDom = join(base, 'react-dom', 'umd')
    if (existsSync(join(dir, 'react.development.js')) && existsSync(join(reactDom, 'react-dom.development.js'))) {
      return { react: dir, reactDom }
    }
  }
  throw new Error('react/react-dom UMD 不可寻址：见文件头的一次性准备说明，或设置 REACT_UMD_DIR')
}
const umd = findUmd()
const chrome = process.env.CHROME ?? `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-mac-arm64/chrome-headless-shell`
if (!existsSync(chrome)) throw new Error('找不到 headless Chromium：设置 CHROME 指向 chrome-headless-shell')

const freePort = async () => {
  const server = net.createServer()
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const port = server.address().port
  await new Promise(done => server.close(done))
  return port
}
const pagePort = await freePort()
const cdpPort = await freePort()
const profile = mkdtempSync(join(root, 'build', 'e2e-ui-'))
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' }
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x')
  const path = url.pathname === '/' ? 'tests/e2e/ui-panel.html' : url.pathname.replace(/^\//, '')
  const file = path === 'tests/e2e/ui-panel.html'
    ? join(root, 'tests/e2e/ui-panel.html')
    : path.startsWith('__react/react-dom')
      ? join(umd.reactDom, path.slice('__react/'.length))
      : path.startsWith('__react/')
        ? join(umd.react, path.slice('__react/'.length))
        : join(root, path)
  if (!existsSync(file)) { res.writeHead(404); res.end('not found'); return }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' })
  createReadStream(file).pipe(res)
})
await new Promise(done => server.listen(pagePort, '127.0.0.1', done))

const viewportWidth = Number(process.env.UI_WIDTH ?? 1440)
const child = spawn(chrome, [
  '--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', `--window-size=${viewportWidth},1100`,
  `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`,
  `http://127.0.0.1:${pagePort}/`,
], { stdio: 'ignore' })

let socket
const cleanup = async () => {
  try { if (socket) { socket.close() } } catch {}
  child.kill('SIGKILL')
  server.close()
  rmSync(profile, { recursive: true, force: true })
}
const waitFor = async (probe, timeout = 15000) => {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    try { const value = await probe(); if (value) return value } catch {}
    await new Promise(done => setTimeout(done, 150))
  }
  throw new Error('timeout')
}

const consoleLines = []
try {
  const page = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json()
    return list.find(target => target.type === 'page' && target.url.startsWith(`http://127.0.0.1:${pagePort}`))
  })
  socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((done, fail) => { socket.addEventListener('open', done); socket.addEventListener('error', fail) })
  let seq = 0
  const pending = new Map()
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); return }
    if (message.method === 'Runtime.consoleAPICalled') consoleLines.push(message.params.args.map(arg => arg.value ?? arg.description ?? '').join(' '))
    if (message.method === 'Runtime.exceptionThrown') consoleLines.push('EXCEPTION ' + (message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text))
  })
  const send = (method, params = {}) => new Promise(done => {
    const id = ++seq
    pending.set(id, done)
    socket.send(JSON.stringify({ id, method, params }))
  })
  await send('Runtime.enable')
  await send('Page.enable')
  const shotsDir = process.env.UI_SHOTS ?? ''
  if (shotsDir !== '') mkdirSync(shotsDir, { recursive: true })
  const shot = async name => {
    if (shotsDir === '') return
    await evaluate("document.querySelector('.pt-root')?.scrollTo(0, 0)")
    const result = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(shotsDir, name), Buffer.from(result.result.data, 'base64'))
    console.log(`SHOT  ${join(shotsDir, name)}`)
  }
  const evaluate = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.result?.exceptionDetails) throw new Error(result.result.exceptionDetails.exception?.description ?? result.result.exceptionDetails.text)
    return result.result?.result?.value
  }
  const scenario = async name => {
    const value = await Promise.race([
      evaluate(`window.__scenario(${JSON.stringify(name)})`),
      new Promise(resolve => setTimeout(() => resolve({ timeout: true }), 20000)),
    ])
    assert(`scenario ${name} does not hang`, !(value && value.timeout))
    return value ?? {}
  }

  await waitFor(() => evaluate('window.__ready === true'))
  if (process.env.SETTINGS_SHOT_DIR) {
    // Acceptance screenshots for the settings section under a custom dark
    // theme. The page still uses the real client bundle and the fake RPC.
    const dir = process.env.SETTINGS_SHOT_DIR
    const prefix = process.env.SETTINGS_SHOT_PREFIX ?? 'before'
    mkdirSync(dir, { recursive: true })
    await evaluate(`(async () => {
      document.getElementById('root').style.display = 'none'
      document.body.style.margin = '0'
      document.body.style.background = '#214f4a'
      const wrap = document.createElement('div')
      wrap.id = 'settings-shot'
      wrap.style.cssText = 'box-sizing:border-box;padding:22px;width:780px;background:#214f4a;'
      const tokens = {
        '--dsw-alias-bg-base': '#214f4a',
        '--dsw-alias-bg-layer-1': '#255752',
        '--dsw-alias-bg-layer-2': '#2b615c',
        '--dsw-alias-bg-layer-3': '#326a65',
        '--dsw-alias-label-primary': '#e6f1ee',
        '--dsw-alias-label-secondary': '#b2c8c4',
        '--dsw-alias-label-tertiary': '#8aa5a1',
        '--dsw-alias-border-l2': 'rgba(230,241,238,.16)',
        '--dsw-alias-border-l4': 'rgba(230,241,238,.28)',
        '--dsw-alias-settings-card-fill': '#2b615c',
        '--dsw-alias-settings-card-stroke': 'rgba(230,241,238,.28)',
        '--dsw-alias-state-error-primary': '#ffb4a6',
        '--dsw-alias-state-success-primary': '#9fe0bd',
        '--dsw-alias-state-warning-primary': '#ffd28a',
        '--dsw-alias-state-business-primary': '#ffd28a',
        '--dsw-alias-button-primary-dimmed': '#2f6763',
        '--dsw-alias-label-primary-dimmed': '#cfe3df',
        '--ft-accent-warm': '#cf5623',
        '--ft-accent-warm-hover': '#b8481b',
        '--ft-accent-warm-ink': '#ffffff',
        '--ft-accent-warm-soft': '#fbeee8',
      }
      for (const [name, value] of Object.entries(tokens)) wrap.style.setProperty(name, value)
      wrap.style.colorScheme = 'dark'
      const host = document.createElement('div')
      host.style.width = '736px'
      wrap.appendChild(host)
      document.body.appendChild(wrap)
      const registration = window.__registrations.find(item => item.options.name === 'settings.section')
      if (!registration) throw new Error('settings.section registration missing')
      window.__settingsShotRoot = ReactDOM.createRoot(host)
      window.__settingsShotRoot.render(React.createElement(registration.component, {}))
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
      for (let i = 0; i < 120; i += 1) {
        if (document.querySelectorAll('.pst-card').length >= 2 && document.querySelector('.pst-card input.pst-input')) break
        await wait(25)
      }
      return true
    })()`)
    const clipOfStockCard = async () => evaluate(`(() => {
      const card = [...document.querySelectorAll('.pst-card')].find(item => item.textContent.includes('股票账户'))
      if (!card) return null
      const rect = card.getBoundingClientRect()
      return { x: Math.floor(rect.x), y: Math.floor(rect.y), width: Math.ceil(rect.width), height: Math.ceil(rect.height) }
    })()`)
    const capture = async (name, clip) => {
      const result = await send('Page.captureScreenshot', { format: 'png', clip: { ...clip, scale: 1 } })
      writeFileSync(join(dir, name), Buffer.from(result.result.data, 'base64'))
    }
    let clip = await clipOfStockCard()
    if (!clip) throw new Error('stock settings card did not render')
    await capture(`${prefix}-disabled.png`, clip)
    await evaluate(`(async () => {
      const card = [...document.querySelectorAll('.pst-card')].find(item => item.textContent.includes('股票账户'))
      const input = card.querySelector('input.pst-input')
      window.__e2e.setInput(input, '0.015')
      await new Promise(resolve => setTimeout(resolve, 120))
      return true
    })()`)
    clip = await clipOfStockCard()
    await capture(`${prefix}-enabled.png`, clip)
    console.log(`SETTINGS SHOTS ${dir} (${prefix})`)
    try { await cleanup() } catch { /* the temp profile under build/ is disposable */ }
    process.exit(0)
  }
  assert('panel mounts', await evaluate("Boolean(document.querySelector('.pt-root'))"))

  // 0. 分析持仓（股票默认页）：持仓列表 + 左右栏图表 + 图库三态
  const board = await scenario('board')
  assert('board is the default stock tab', board.activeTab === '分析持仓', JSON.stringify(board.activeTab))
  const holdHeaders = ['标的', '数量 / 可卖', '成本 / 现价', '市值', '比例', '持有天数', '浮盈亏 / 收益率']
  assert('holdings list keeps the approved seven columns', Array.isArray(board.headers) && board.headers.length === 7 && holdHeaders.every((label, i) => board.headers[i]?.includes(label)), JSON.stringify(board.headers))
  assert('holdings sort by weight with the cash row last', Array.isArray(board.rows) && board.rows.length === 3 && board.rows[0].join(' ').includes('贵州茅台') && board.rows[1].join(' ').includes('沪深300ETF') && board.rows[2].join(' ').includes('现金') && board.rows[2].join(' ').includes('可用资金'), JSON.stringify(board.rows))
  assert('holdings show both number lines and right-aligned percentage', board.rows[0].join(' ').includes('100 股') && board.rows[0].join(' ').includes('可卖 100') && /66\.8\d%/.test(board.rows[0].join(' ')) && board.rows[0].join(' ').includes('+5,050.00') && board.rows[0].join(' ').includes('+3.61%'), JSON.stringify(board.rows[0]))
  assert('holdings footer and inclusive P&L note are present', board.footer.includes('持仓 86.18%') && board.footer.includes('现金 13.82%') && board.footer.includes('合计 100.00%') && board.note.includes('含息口径') && board.note.includes('自然日'), JSON.stringify({ footer: board.footer, note: board.note }))
  assert('default board keeps only holdings on the left and all three starter charts on the right', JSON.stringify(board.leftCards) === JSON.stringify([]) && JSON.stringify(board.rightCards) === JSON.stringify(['performance-curve', 'holding-contribution-waterfall', 'return-activity-calendar']), JSON.stringify({ left: board.leftCards, right: board.rightCards }))
  assert('library button is a neutral transparent outline, not a dark filled block', board.openLibBackground === 'rgba(0, 0, 0, 0)', JSON.stringify(board.openLibBackground))
  assert('holdings gain/loss values and returns use the up/down tone instead of body ink', Array.isArray(board.holdUpColors) && board.holdUpColors.length >= 4 && board.holdUpColors.every(item => item.color === 'rgb(178, 59, 46)' && item.color !== board.holdInkColor), JSON.stringify({ colors: board.holdUpColors, ink: board.holdInkColor }))
  assert('calendar badges use 买/卖/调 Chinese marks, not B/S/M', JSON.stringify(board.calendarLegendMarks) === JSON.stringify(['买', '卖', '调']) && board.calendarCellMarks.length > 0 && board.calendarCellMarks.every(mark => ['买', '卖', '调'].includes(mark)) && board.calendarNote.includes('账本自 09-23 起') && board.calendarNote.includes('买（买入）'), JSON.stringify({ legend: board.calendarLegendMarks, cells: board.calendarCellMarks, note: board.calendarNote }))
  assert('contribution total bar follows P&L direction and is wider than a single contributor bar', board.contributionTotalBar?.fill === 'var(--pb-up)' && board.contributionTotalBar?.firstFill === 'var(--pb-accent)' && board.contributionTotalBar.width > board.contributionTotalBar.firstWidth, JSON.stringify(board.contributionTotalBar))
  assert('calendar weekday labels align with every date row and earlier months are grey no-record cells', Array.isArray(board.calendarRowDeltas) && board.calendarRowDeltas.length === 5 && board.calendarRowDeltas.every(d => d < 1) && ['7月', '8月', '9月', '10月'].every(m => board.calendarMonths.includes(m)) && board.calendarNoRecordCount > 0 && board.calendarFutureCount > 0, JSON.stringify({ deltas: board.calendarRowDeltas, months: board.calendarMonths, grey: board.calendarNoRecordCount, future: board.calendarFutureCount }))
  assert('holding row hover shows the P&L decomposition and hides on leave', board.rowTip.on === true && board.rowTip.text.includes('贵州茅台') && board.rowTip.text.includes('2026-09-23') && board.rowTip.text.includes('含息浮盈亏') && board.rowTip.text.includes('价差浮盈亏') && board.rowTip.text.includes('分红 / 利息等') && board.rowTip.text.includes('收益贡献') && board.rowTip.text.includes('全部可卖') && board.rowTip.text.includes('净投入资本') && board.rowTipHidden.on === false, JSON.stringify({ tip: board.rowTip.text.slice(0, 260), hidden: board.rowTipHidden.on }))
  assert('current and max drawdown chips explain their reference and peak-to-trough history', board.currentDrawdownTip.on === true && board.currentDrawdownTip.text.includes('距前高回落') && board.currentDrawdownTip.text.includes('最高增长指数') && board.currentDrawdownTip.text.includes('即使累计仍盈利') && board.maxDrawdownTip.on === true && board.maxDrawdownTip.text.includes('阶段高点') && board.maxDrawdownTip.text.includes('阶段低点'), JSON.stringify({ current: board.currentDrawdownTip.text.slice(0, 240), max: board.maxDrawdownTip.text.slice(0, 180) }))
  assert('performance curve hover shows daily and benchmark detail and drives a crosshair', board.perfHitTip.on === true && ['累计收益', '当日收益', '当日回撤', '基准同期', '相对基准'].every(text => board.perfHitTip.text.includes(text)) && board.perfCrosshair.x !== null && board.perfCrosshair.x !== '-10' && board.perfCrosshair.opacity === '1' && board.perfCrosshairAfterLeave === '0', JSON.stringify({ tip: board.perfHitTip.text.slice(0, 200), cross: board.perfCrosshair, after: board.perfCrosshairAfterLeave }))
  assert('chart hit areas are keyboard-focusable and show the same tooltip and crosshair', board.perfFocusTip.on === true && board.perfFocusTip.text.includes('累计收益') && board.perfFocusCrosshair.opacity === '1' && board.perfFocusCrosshair.x !== '-10', JSON.stringify({ tip: board.perfFocusTip.text.slice(0, 120), cross: board.perfFocusCrosshair }))
  assert('calendar hover exposes trade actions and notes; grey dates explicitly mean no record', board.calendarTradeTip.on === true && ['成交批次', '贵州茅台', '首日建仓：消费龙头', '日收益'].every(text => board.calendarTradeTip.text.includes(text)) && board.calendarGrayTip.on === true && board.calendarGrayTip.text.includes('无记录（账本开始前）') && board.calendarGrayTip.text.includes('不代表收益为 0%'), JSON.stringify({ trade: board.calendarTradeTip.text.slice(0, 220), gray: board.calendarGrayTip.text.slice(0, 160) }))
  assert('contribution total hover explains the aggregate and why it is emphasized', board.totalContributionTip.on === true && ['组合合计', '累计盈亏', '正贡献', '负贡献', '加宽、实色'].every(text => board.totalContributionTip.text.includes(text)), board.totalContributionTip.text.slice(0, 220))
  assert('right rail only offers the one library button', board.toolbarButtons.length === 1 && board.toolbarButtons[0].includes('打开图表库'), JSON.stringify(board.toolbarButtons))
  assert('removed right-rail chrome stays removed', !/我的看板|已显示 \d|右侧向下滚动|恢复默认/.test(board.rightText), board.rightText.slice(0, 200))
  assert('left rail never shows an add-chart hint and no chart crashes', board.leftHasAddHint === false && board.noChartErrors === true && !/给左栏|加载/.test(board.leftText ?? ''), JSON.stringify({ leftHasAddHint: board.leftHasAddHint, noChartErrors: board.noChartErrors }))
  assert('default charts render their real titles', ['净值曲线', '贡献瀑布', '交易日历'].every(title => board.defaultText.includes(title)), board.defaultText.slice(0, 260))
  const libraryTitles = ['净值曲线', '贡献瀑布', '交易日历', '持仓矩形树图', '日收益分布直方图', '决策点净值图', '决策批次时间线', '持仓权重漂移图', '持仓相关性热力图']
  const libraryDescriptions = ['组合累计净值、回撤与基准同期走势。', '按标的拆解盈亏贡献，并汇总总盈亏。', '按日呈现收益强弱与买卖调仓记录。', '以面积表示仓位权重，颜色表示收益率。', '统计各日收益区间出现的天数与占比。', '在净值曲线上标出成交日期与批次规模。', '按日期列出成交明细、金额与下单备注。', '展示各标的与现金权重随时间的演变。', '用相关系数矩阵展示持仓日收益的联动。']
  assert('library has nine charts with concept thumbs and objective factual captions instead of questions', Array.isArray(board.libRows) && board.libRows.length === 9 && board.libRows.every((row, i) => row.title === libraryTitles[i] && row.thumb === true && row.description === libraryDescriptions[i] && !/[?？]/.test(row.description) && row.oldQuestion === false && row.buttons.length === 3 && row.buttons.map(b => b.text).join('') === '左右隐') && !board.drawerText.includes('收益来源瀑布') && !board.defaultText.includes('收益来源瀑布'), JSON.stringify(board.libRows.map(row => [row.title, row.thumb, row.description, row.oldQuestion, row.buttons.map(b => b.text + (b.active ? '*' : ''))])))
  assert('library marks the default placements and reports both counts', /左栏 0 张 · 右栏 3 张/.test(board.libFoot) && [0, 1, 2].every(i => board.libRows[i].buttons[1].active && !board.libRows[i].buttons[0].active && !board.libRows[i].buttons[2].active) && board.libRows[3].buttons[2].active && board.libRows[3].buttons.slice(0, 2).every(b => !b.active), JSON.stringify({ foot: board.libFoot, rows: board.libRows.map(row => row.buttons.map(b => b.active)) }))
  assert('library has hide-all but no show-all or reset', board.drawerText.includes('全部隐藏') && !/全部显示|恢复默认|我的看板/.test(board.drawerText), board.drawerText.slice(0, 180))
  assert('adding from library appends to the right and auto-scrolls to it', JSON.stringify(board.rightAfterAdd) === JSON.stringify(['performance-curve', 'holding-contribution-waterfall', 'return-activity-calendar', 'decision-nav']) && board.rightScrollAfterAdd > 0, JSON.stringify({ cards: board.rightAfterAdd, scroll: board.rightScrollAfterAdd }))
  assert('clicking the active side is a no-op without duplicates', JSON.stringify(board.rightAfterSameSide) === JSON.stringify(board.rightAfterAdd), JSON.stringify(board.rightAfterSameSide))
  assert('moving the last left chart leaves no left empty state or add hint', JSON.stringify(board.leftBeforeMove) === JSON.stringify(['treemap']) && board.leftAfterMove.length === 0 && JSON.stringify(board.rightAfterMove) === JSON.stringify(['performance-curve', 'holding-contribution-waterfall', 'return-activity-calendar', 'decision-nav', 'treemap']) && !/给左栏|打开图表库|加图|加载/.test(board.leftAfterMoveText), JSON.stringify({ before: board.leftBeforeMove, left: board.leftAfterMove, right: board.rightAfterMove, text: board.leftAfterMoveText.slice(0, 180) }))
  assert('card hide and re-place from the library update both rails', JSON.stringify(board.rightAfterHideOne) === JSON.stringify(['performance-curve', 'holding-contribution-waterfall', 'return-activity-calendar', 'treemap']) && JSON.stringify(board.leftAfterPlace) === JSON.stringify(['decision-nav']) && !board.rightAfterPlace.includes('decision-nav') && JSON.stringify(board.rightAfterPlace) === JSON.stringify(['performance-curve', 'holding-contribution-waterfall', 'return-activity-calendar', 'treemap']), JSON.stringify({ rightAfterHideOne: board.rightAfterHideOne, leftAfterPlace: board.leftAfterPlace, rightAfterPlace: board.rightAfterPlace }))
  assert('library search and shown/hidden filters match the current layout', JSON.stringify(board.searchRows) === JSON.stringify(['持仓相关性热力图']) && board.filterOnRows === 5 && board.filterOffRows === 4, JSON.stringify({ search: board.searchRows, on: board.filterOnRows, off: board.filterOffRows }))
  assert('hide-all leaves only holdings on the left and one open-library empty state on the right', board.leftAfterHideAll.length === 0 && board.rightAfterHideAll.length === 0 && board.emptyStateStillHasHoldings && /右栏还没有图表/.test(board.rightAfterHideAllText) && /左栏 0 张 · 右栏 0 张/.test(board.libFootAfterHideAll) && !/给左栏|打开图表库|加图|加载/.test(board.leftAfterHideAllText), JSON.stringify({ left: board.leftAfterHideAll, right: board.rightAfterHideAll, foot: board.libFootAfterHideAll, rightText: board.rightAfterHideAllText.slice(0, 120) }))
  assert('card controls reorder only inside their own rail', JSON.stringify(board.layoutBeforeSort) === JSON.stringify({ left: ['treemap'], right: ['daily-histogram', 'decision-nav'] }) && JSON.stringify(board.rightAfterDown) === JSON.stringify(['decision-nav', 'daily-histogram']) && JSON.stringify(board.rightAfterDownAgain) === JSON.stringify(['daily-histogram', 'decision-nav']), JSON.stringify({ before: board.layoutBeforeSort, down: board.rightAfterDown, up: board.rightAfterDownAgain }))
  assert('splitter drag clamps to the allowed range and double-click restores 6:4', Number.parseFloat(board.draggedVar) < 60 && Number.parseFloat(board.draggedVar) >= 40 && board.draggedSaved !== null && board.draggedSaved < 0.6 && board.draggedSaved >= 0.4 && board.resetVar === '60.00%' && board.resetSaved === 0.6, JSON.stringify({ draggedVar: board.draggedVar, draggedSaved: board.draggedSaved, resetVar: board.resetVar, resetSaved: board.resetSaved }))
  assert('splitter arrow keys follow direction, update aria and keep focus through the re-render', board.keyboardVar === '62.00%' && board.keyboardAria === '62' && board.keyboardFocusRetained === true, JSON.stringify({ split: board.keyboardVar, aria: board.keyboardAria, focused: board.keyboardFocusRetained }))
  assert('per-account board layout survives a remount', JSON.stringify(board.persistedLeft) === JSON.stringify(['treemap']) && JSON.stringify(board.persistedRight) === JSON.stringify(['daily-histogram', 'decision-nav']) && board.persistedSplit === '60.00%' && board.persistedTab === '分析持仓', JSON.stringify({ left: board.persistedLeft, right: board.persistedRight, split: board.persistedSplit, tab: board.persistedTab }))

  const boardCharts = await scenario('board-charts')
  assert('all nine board charts render from real-shaped data without crashes', boardCharts.chartCount === 9 && boardCharts.errors.length === 0 && boardCharts.chartSvgCount === 7, JSON.stringify({ count: boardCharts.chartCount, errors: boardCharts.errors, svg: boardCharts.chartSvgCount }))
  assert('correlation heatmap draws its real matrix values when enough history exists', boardCharts.hasCorrelationCells === true, JSON.stringify(boardCharts.left))
  assert('decision timeline surfaces grouped actions and order notes', boardCharts.timelineText.includes('买入批次') && boardCharts.timelineText.includes('贵州茅台') && boardCharts.timelineText.includes('首日建仓：消费龙头'), boardCharts.timelineText.slice(0, 220))
  assert('weight drift legend names holdings and cash', boardCharts.weightLegend.includes('贵州茅台') && boardCharts.weightLegend.includes('沪深300ETF') && boardCharts.weightLegend.includes('现金'), boardCharts.weightLegend)
  assert('weight drift hover breaks weights down by date, names the biggest mover and drives a crosshair', boardCharts.weightTip.on === true && ['持仓结构', '贵州茅台', '现金', '较前一观察日变化最大'].every(text => boardCharts.weightTip.text.includes(text)) && boardCharts.weightCrosshair.x !== null && boardCharts.weightCrosshair.x !== '-10' && boardCharts.weightCrosshair.opacity === '1', JSON.stringify({ tip: boardCharts.weightTip.text.slice(0, 300), cross: boardCharts.weightCrosshair }))
  assert('decision NAV hover exposes the trade batch and note, with a crosshair', boardCharts.decisionTip.on === true && ['决策点', '成交批次', '贵州茅台', '备注：首日建仓：消费龙头'].every(text => boardCharts.decisionTip.text.includes(text)) && boardCharts.decisionCrosshair.x !== null && boardCharts.decisionCrosshair.x !== '-10' && boardCharts.decisionCrosshair.opacity === '1', JSON.stringify({ tip: boardCharts.decisionTip.text.slice(0, 260), cross: boardCharts.decisionCrosshair }))
  assert('treemap and histogram hover explain their numbers', boardCharts.treemapTip.on === true && ['贵州茅台', '市值', '占总资产', '含息浮盈亏', '含息收益率'].every(text => boardCharts.treemapTip.text.includes(text)) && boardCharts.histogramTip.on === true && ['日收益分布', '收益区间', '落入天数', '占观察日'].every(text => boardCharts.histogramTip.text.includes(text)), JSON.stringify({ tree: boardCharts.treemapTip.text.slice(0, 160), hist: boardCharts.histogramTip.text.slice(0, 160) }))
  assert('correlation and timeline hover add interpretation and fees', boardCharts.correlationTip.on === true && ['相关系数', '关系解读', '中等正相关', '共同交易日', 'Pearson'].every(text => boardCharts.correlationTip.text.includes(text)) && boardCharts.timelineTip.on === true && ['交易费用', '成交笔数', '买入金额'].every(text => boardCharts.timelineTip.text.includes(text)), JSON.stringify({ corr: boardCharts.correlationTip.text.slice(0, 200), timeline: boardCharts.timelineTip.text.slice(0, 160) }))

  const boardIsolated = await scenario('board-isolated')
  assert('a board failure leaves the account and ticket usable and names its own error', boardIsolated.coreLoadedWithBoardError === true && boardIsolated.errorText.includes('看板生成失败'), JSON.stringify(boardIsolated))
  assert('board/get runs only while the analysis tab is open and refetches on return', boardIsolated.callsOnAnalysis === 1 && boardIsolated.tradeRefreshDidNotFetchBoard === true && boardIsolated.callsAfterReturn === 2, JSON.stringify(boardIsolated))

  const boardEdge = await scenario('board-edge')
  assert('receivable dividends appear as an explicit asset row and keep the footer total at 100%', boardEdge.rows.length === 4 && boardEdge.rows.some(row => row.includes('应收红利') && row.includes('尚未到账') && row.includes('4,300.00')) && boardEdge.footer.includes('应收红利 1.98%') && boardEdge.footer.includes('合计 100.00%'), JSON.stringify({ rows: boardEdge.rows, footer: boardEdge.footer }))
  assert('treemap accounts for receivable dividends instead of silently redistributing their weight', boardEdge.treemapHasReceivable === true, JSON.stringify(boardEdge.treemapHasReceivable))
  assert('zero-variance correlation cells render a dash, never a fabricated 0.00', boardEdge.corrHasDash === true && boardEdge.corrHasFakeZero === false, JSON.stringify(boardEdge))
  assert('weight drift legend names receivable dividends instead of a truncated token', boardEdge.weightLegend.includes('应收红利') && !boardEdge.weightLegend.includes('RECEIVABLE') && !boardEdge.weightLegend.includes('RECEIVAB'), boardEdge.weightLegend)

  // 1. 股票面板
  const stock = await scenario('stock')
  assert('stock tabs include basket', Array.isArray(stock.tabs) && ['交易', '批量', '行情', '复盘'].every(label => stock.tabs.some(tab => tab.startsWith(label))), JSON.stringify(stock.tabs))
  assert('stock stats are the calm three: equity, cash and position ratio', Array.isArray(stock.stats) && stock.stats.length === 3 && ['总资产', '可用现金', '仓位'].every(label => stock.stats.some(text => text.includes(label))), JSON.stringify(stock.stats))
  assert('stock header no longer pins cumulative or daily PnL', !stock.stats.some(text => text.includes('累计盈亏') || text.includes('今日盈亏')), JSON.stringify(stock.stats))
  assert('zero PnL is neutral, not +0.00', !stock.stats.some(text => text.includes('+0.00')), JSON.stringify(stock.stats))
  assert('stock ticket keeps the aligned form grid', stock.ticketFields?.length === 6, JSON.stringify(stock.ticketFields))
  assert('direction and quantity share one half-width row', stock.ticketFields?.[1]?.includes('pt-field-pair'), JSON.stringify(stock.ticketFields))
  assert('the ticket defaults to the biggest holding', stock.defaultSymbol === '600519.SH', JSON.stringify(stock.defaultSymbol))
  assert('the ticket defaults to one lot', stock.defaultQty === '100', JSON.stringify(stock.defaultQty))
  assert('a settled default draft shows its estimate', typeof stock.previewText === 'string' && stock.previewText.includes('预估成交价'), JSON.stringify(stock.previewText))
  assert('the cash line pairs with the max-buy figure', typeof stock.meta === 'string' && stock.meta.includes('最多可买'), JSON.stringify(stock.meta))
  assert('a settled default draft is not blocked as incomplete', stock.submitTitle !== '填写数量' && stock.submitTitle !== '输入代码', JSON.stringify(stock.submitTitle))
  assert('stock K-line rail renders', stock.kline === true)
  assert('stock book renders', typeof stock.book === 'string' && stock.book.includes('持仓'))
  assert('short symbol keeps the panel mounted', stock.shortSymbolAlive === true, stock.shortSymbolHint ?? '')
  assert('short symbol clears the previous candles', typeof stock.shortKline === 'string' && stock.shortKline.includes('暂无 K 线数据'), stock.shortKline ?? '')
  assert('limit draft keeps the quote', typeof stock.limitQuote === 'string' && stock.limitQuote.includes('现价'), stock.limitQuote ?? '')
  assert('limit draft blocks an empty price', stock.limitSubmitDisabled === true)
  await shot('stock-trade.png')

  // 1a. 横幅只承载配置态；行情失败只改灯与浮层卡片，且不移动版面
  const badgeSnapshot = async () => evaluate(`(() => {
    const badge = document.querySelector('.pt-source')
    const banner = document.querySelector('.pt-data-banner')
    const workspace = document.querySelector('.pt-workspace')
    const dot = document.querySelector('.pt-source-dot')
    const card = document.querySelector('.pt-source-card')
    const root = document.querySelector('.pt-root')
    const inner = document.querySelector('.pt-inner')
    return {
      text: badge === null ? '' : badge.textContent,
      tone: badge === null ? '' : badge.getAttribute('data-tone'),
      problem: badge === null || badge.getAttribute('data-problem') === null ? '' : badge.getAttribute('data-problem'),
      banner: banner === null ? null : banner.textContent,
      offsetTop: workspace === null ? -1 : workspace.offsetTop,
      dot: dot === null ? '' : getComputedStyle(dot).backgroundColor,
      card: card === null ? '' : card.textContent,
      cardPosition: card === null ? '' : getComputedStyle(card).position,
      padBottom: inner === null ? '' : getComputedStyle(inner).paddingBottom,
      maxScroll: root === null ? -1 : root.scrollHeight - root.clientHeight,
    }
  })()`)
  const clickHeaderButton = label => evaluate(`(() => {
    const button = [...document.querySelectorAll('.pt-btn')].find(item => item.textContent === ${JSON.stringify(label)})
    if (button === undefined) return false
    button.click()
    return true
  })()`)

  const badgeFree = await badgeSnapshot()
  assert('config state still gets a banner', typeof badgeFree.banner === 'string' && badgeFree.banner.includes('报价取日K收盘'), JSON.stringify(badgeFree.banner))
  assert('free tier shows the warning tone', badgeFree.tone === 'warn', badgeFree.tone)
  assert('free tier has no data problem attached', badgeFree.problem === '', badgeFree.problem)

  // 关闭横幅：记忆到 localStorage，且内容随之收起
  await evaluate(`(() => { const banner = document.querySelector('.pt-data-banner'); const button = banner === null ? undefined : [...banner.querySelectorAll('.pt-btn')].find(item => item.textContent === '关闭'); button?.click(); return button !== undefined })()`)
  await new Promise(done => setTimeout(done, 400))
  const badgeDismissed = await badgeSnapshot()
  // Everything after this point compares against the collapsed page: the banner
  // itself legitimately leaves the flow, and that is the one allowed shift.
  const baselineTop = badgeDismissed.offsetTop
  assert('dismissing the banner remembers the reason', await evaluate("localStorage.getItem('paper-trading:data-banner-dismissed')") === 'no-key')
  assert('dismissed banner leaves no block behind', badgeDismissed.banner === null, JSON.stringify(badgeDismissed.banner))

  // 注入一次额度用尽：只允许出现在灯和卡片里
  await evaluate(`(() => { window.__dataProblem = { reason: 'quota', message: '［用户通知］最近 1 天最多访问 500 次 https://ftai.chat/ftshare', at: new Date().toISOString() }; return true })()`)
  await clickHeaderButton('刷新')
  await new Promise(done => setTimeout(done, 500))
  const badgeProblem = await badgeSnapshot()
  assert('a live failure never becomes a banner', badgeProblem.banner === null, JSON.stringify(badgeProblem.banner))
  assert('the badge names the live failure', badgeProblem.text.includes('行情额度用尽'), badgeProblem.text)
  assert('a spent allowance is a warning, not an error', badgeProblem.tone === 'warn', badgeProblem.tone)
  assert('the badge carries the problem reason', badgeProblem.problem === 'quota', badgeProblem.problem)
  assert('warn dot uses the warning colour', badgeProblem.dot === 'rgb(138, 100, 16)', badgeProblem.dot)
  assert('a live failure does not move the workspace', badgeProblem.offsetTop === baselineTop, badgeProblem.offsetTop + ' vs ' + baselineTop)

  // 悬停展开卡片：内容带原因、时间、清洗后的原文与去向
  await evaluate("document.querySelector('.pt-source-wrap')?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))")
  await new Promise(done => setTimeout(done, 400))
  const hovered = await badgeSnapshot()
  assert('hovering the badge opens the card', hovered.card.includes('行情额度已用尽'), hovered.card)
  assert('the card says when the failure was recorded', hovered.card.includes('最近一次取行情失败：'), hovered.card)
  assert('the card explains what to do', hovered.card.includes('额度滚动恢复'), hovered.card)
  assert('the card drops upstream links', !hovered.card.includes('http'), hovered.card)
  assert('the card floats above the flow', hovered.cardPosition === 'absolute', hovered.cardPosition)
  assert('opening the card does not move the workspace', hovered.offsetTop === baselineTop, hovered.offsetTop + ' vs ' + baselineTop)

  await evaluate("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))")
  await new Promise(done => setTimeout(done, 200))
  assert('Escape closes the card', (await badgeSnapshot()).card === '')

  // 恢复：灯回到配置态，失败不留痕
  await evaluate('window.__dataProblem = null')
  await clickHeaderButton('刷新')
  await new Promise(done => setTimeout(done, 500))
  const badgeRestored = await badgeSnapshot()
  assert('recovering clears the badge problem', badgeRestored.problem === '' && badgeRestored.text === '日K参考价', JSON.stringify(badgeRestored))
  assert('the dismissed banner stays dismissed', badgeRestored.banner === null)
  assert('the recovered page is still not shifted', badgeRestored.offsetTop === baselineTop, badgeRestored.offsetTop + ' vs ' + baselineTop)

  // 尾部留白：滚到底时最低那张卡应能落到视口中央（内容刚好一屏也要能滚）
  const centered = await evaluate(`(() => {
    const root = document.querySelector('.pt-root')
    const inner = root.querySelector('.pt-inner')
    root.scrollTop = 1e6
    const cards = [...inner.querySelectorAll('.pt-card')].filter(node => node.closest('.pt-kline-rail') === null && node.getBoundingClientRect().height > 0)
    const lowest = cards.reduce((best, node) => best === null || node.getBoundingClientRect().bottom > best.getBoundingClientRect().bottom ? node : best, null)
    const box = lowest.getBoundingClientRect()
    const view = root.getBoundingClientRect()
    return {
      card: lowest.className,
      maxScroll: Math.round(root.scrollTop),
      pad: Math.round(parseFloat(getComputedStyle(inner).paddingBottom)),
      centerDelta: Math.round((box.top + box.height / 2) - (view.top + root.clientHeight / 2)),
    }
  })()`)
  assert('the lowest card can be brought to the middle', centered.maxScroll > 0 && Math.abs(centered.centerDelta) <= 40, JSON.stringify(centered))

  // 1b. 分栏尺寸：K 线栏拖宽、双击复位、键盘、折叠展开、高度预设
  const measureWidth = selector => evaluate(`Math.round(document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect().width ?? 0)`)
  const handlePoint = selector => evaluate(`(() => {
    const handle = document.querySelector(${JSON.stringify(selector)})
    if (handle === null) return null
    const rect = handle.getBoundingClientRect()
    return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + Math.min(rect.height / 2, 200)) }
  })()`)
  const dragMouse = async (from, toX) => {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 })
    for (const ratio of [0.25, 0.5, 0.75, 1]) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(from.x + (toX - from.x) * ratio), y: from.y, button: 'left', buttons: 1 })
    }
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: Math.round(toX), y: from.y, button: 'left', buttons: 1, clickCount: 1 })
    await new Promise(done => setTimeout(done, 250))
  }
  const doubleClickMouse = async point => {
    for (const clickCount of [1, 2]) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount })
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount })
      await new Promise(done => setTimeout(done, 40))
    }
    await new Promise(done => setTimeout(done, 250))
  }
  const storedLayout = () => evaluate("JSON.parse(localStorage.getItem('ft-paper-trading.layout.v1') ?? 'null')")
  const stockDefaultRail = await measureWidth('.pt-kline-rail')
  const stockHandle = await handlePoint('.pt-kline-rail .pt-rail-handle')
  assert('the K-line rail renders a width divider', stockHandle !== null && stockDefaultRail > 300, JSON.stringify(stockHandle))
  await dragMouse(stockHandle, stockHandle.x - 90)
  const stockWideRail = await measureWidth('.pt-kline-rail')
  assert('dragging the divider widens the K-line rail', stockWideRail >= stockDefaultRail + 60, `${stockDefaultRail} -> ${stockWideRail}`)
  const storedWide = (await storedLayout())?.stock?.rail
  assert('the dragged width is persisted on release only', storedWide === stockWideRail, `${storedWide} vs ${stockWideRail}`)
  await evaluate("document.querySelector('.pt-kline-rail .pt-rail-handle')?.focus()")
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 })
  }
  await new Promise(done => setTimeout(done, 250))
  const stockKeyboardRail = await measureWidth('.pt-kline-rail')
  assert('the divider responds to the keyboard', stockKeyboardRail <= stockWideRail - 10, `${stockWideRail} -> ${stockKeyboardRail}`)
  await doubleClickMouse(await handlePoint('.pt-kline-rail .pt-rail-handle'))
  const stockResetRail = await measureWidth('.pt-kline-rail')
  assert('double-click restores the default rail width', Math.abs(stockResetRail - stockDefaultRail) <= 2, `${stockDefaultRail} -> ${stockResetRail}`)
  assert('the reset clears the stored width', (await storedLayout())?.stock?.rail === null, JSON.stringify((await storedLayout())?.stock))
  await evaluate("document.querySelector('.pt-kline-rail .pt-icon-btn')?.click()")
  await new Promise(done => setTimeout(done, 250))
  const collapsedRail = await measureWidth('.pt-kline-rail')
  assert('collapsing the rail leaves a slim expandable strip', (await evaluate("document.querySelector('.pt-kline-rail .pt-kline-card') === null")) && collapsedRail > 0 && collapsedRail < 48, `${collapsedRail}`)
  assert('the collapsed state is persisted', (await storedLayout())?.stock?.collapsed === true, JSON.stringify((await storedLayout())?.stock))
  await evaluate("document.querySelector('.pt-kline-rail .pt-rail-expand')?.click()")
  await new Promise(done => setTimeout(done, 250))
  assert('expanding brings the chart back', await evaluate("document.querySelector('.pt-kline-rail .pt-kline-body') !== null"))
  const measureChartHeight = () => evaluate("Math.round(document.querySelector('.pt-kline-body')?.getBoundingClientRect().height ?? 0)")
  const autoHeight = await measureChartHeight()
  await evaluate("[...document.querySelectorAll('.pt-rail-actions .pt-seg button')].find(button => button.textContent.trim() === '高')?.click()")
  await new Promise(done => setTimeout(done, 250))
  const tallHeight = await measureChartHeight()
  assert('the height preset grows the chart body', tallHeight > autoHeight + 40, `${autoHeight} -> ${tallHeight}`)
  assert('the height preset is persisted', (await storedLayout())?.stock?.klineHeight === 'tall', JSON.stringify((await storedLayout())?.stock))
  await evaluate("[...document.querySelectorAll('.pt-rail-actions .pt-seg button')].find(button => button.textContent.trim() === '自动')?.click()")
  await new Promise(done => setTimeout(done, 250))
  assert('the auto preset returns to the viewport-following height', Math.abs((await measureChartHeight()) - autoHeight) <= 2)

  // 1c. 窄容器下沉：把手收起，折叠条转成横排
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 900, deviceScaleFactor: 1, mobile: false })
  await new Promise(done => setTimeout(done, 400))
  assert('a narrow panel stacks the rail above the ticket', await evaluate("(document.querySelector('.pt-workspace')?.clientWidth ?? 0) <= 1100"))
  assert('the divider hides once the columns stack', await evaluate("getComputedStyle(document.querySelector('.pt-rail-handle')).display === 'none'"))
  await evaluate("document.querySelector('.pt-kline-rail .pt-icon-btn')?.click()")
  await new Promise(done => setTimeout(done, 300))
  assert('a collapsed stacked rail becomes a horizontal bar', await evaluate("(() => { const rail = document.querySelector('.pt-rail-collapsed'); if (rail === null) return false; return getComputedStyle(rail.querySelector('.pt-rail-expand')).flexDirection === 'row' })()"))
  await evaluate("document.querySelector('.pt-rail-collapsed .pt-rail-expand')?.click()")
  await new Promise(done => setTimeout(done, 300))
  await send('Emulation.clearDeviceMetricsOverride')
  await new Promise(done => setTimeout(done, 400))
  assert('the wide layout comes back after the narrow check', await evaluate("(document.querySelector('.pt-workspace')?.clientWidth ?? 0) > 1100"))

  // 2. 批量
  const nextTradeDate = await scenario('next-trade-date')
  assert('a rolled ledger date is labeled as the next trading day', typeof nextTradeDate.sub === 'string' && nextTradeDate.sub.includes('下一交易日'), JSON.stringify(nextTradeDate))
  const basketPreview = await scenario('basket-preview')
  assert('basket preview is shown before confirmation', typeof basketPreview.preview === 'string' && basketPreview.preview.includes('目标权重'), basketPreview.preview ?? '')
  assert('basket codes keep the exchange suffix', typeof basketPreview.preview === 'string' && basketPreview.preview.includes('600519.SH') && basketPreview.preview.includes('000001.SZ'), basketPreview.preview ?? '')
  await shot('basket-preview.png')
  const reviewData = await scenario('review-data')
  assert('review renders stats, chart and all four tables', Array.isArray(reviewData.stats) && reviewData.stats.some(text => text.includes('成交笔数')) && reviewData.chart === true && Array.isArray(reviewData.tables) && reviewData.tables.filter(count => count > 0).length >= 4, JSON.stringify(reviewData))
  assert('a long trade list says it is truncated', typeof reviewData.truncation === 'string' && reviewData.truncation.includes('31'), JSON.stringify(reviewData.truncation))
  assert('the roundtrip table says it is aggregated per symbol', reviewData.turn === true, JSON.stringify(reviewData.turn))
  assert('the cash-flow genesis reads as initial cash, not 开户', reviewData.initial === true, JSON.stringify(reviewData.initial))
  assert('review marks losses with the down tone', Array.isArray(reviewData.negative) && reviewData.negative.some(text => text.includes('-1,234.56')), JSON.stringify(reviewData.negative))
  const reviewPoll = await scenario('review-poll')
  assert('the review tab refreshes its detail on the poll', reviewPoll.calls >= 1, JSON.stringify(reviewPoll))
  const marketRetry = await scenario('market-retry')
  assert('market failure is visible and 刷新 retries it', typeof marketRetry.error === 'string' && marketRetry.rows === 2 && marketRetry.errorAfter === null, JSON.stringify(marketRetry))
  const marketBoard = await scenario('market-board')
  assert('switching the board reloads page 1 for it', marketBoard.call?.board === 'star' && marketBoard.call?.page === 1 && typeof marketBoard.text === 'string', JSON.stringify(marketBoard))
  const marketStale = await scenario('market-stale-note')
  assert('a stale market list shows its notice', typeof marketStale.note === 'string' && marketStale.note.includes('缓存'), JSON.stringify(marketStale))
  const marketAdopt = await scenario('market-adopt')
  assert('clicking a market row fills the ticket', marketAdopt.tab === '交易' && marketAdopt.symbol === '600519.SH', JSON.stringify(marketAdopt))
  const marketShortlist = await scenario('market-shortlist')
  assert('market list renders and next is disabled on a short page', marketShortlist.rows === 2 && marketShortlist.nextDisabled === true, JSON.stringify(marketShortlist))
  assert('shortlist adds and filters the market list', Array.isArray(marketShortlist.added) && marketShortlist.added.length === 1 && marketShortlist.filteredRows === 1, JSON.stringify(marketShortlist))
  assert('shortlist removes again', Array.isArray(marketShortlist.removed) && marketShortlist.removed.length === 0, JSON.stringify(marketShortlist))
  assert('an empty shortlist filter shows guidance', typeof marketShortlist.empty === 'string' && marketShortlist.empty.includes('还没有备选'), JSON.stringify(marketShortlist))
  const shortlistConcurrent = await scenario('shortlist-concurrent')
  assert('two quick star clicks keep both shortlist entries', Array.isArray(shortlistConcurrent.symbols) && shortlistConcurrent.symbols.length === 2, JSON.stringify(shortlistConcurrent))
  const searchRace = await scenario('search-race')
  assert('a slower search cannot overwrite the newer results', typeof searchRace.hits === 'string' && searchRace.hits.includes('平安银行') && !searchRace.hits.includes('贵州茅台'), JSON.stringify(searchRace))
  const marketEmpty = await scenario('market-empty-search')
  assert('empty market search says so', marketEmpty.empty === '没有找到匹配标的', JSON.stringify(marketEmpty))
  const liveStock = await scenario('live-stock')
  assert('open ticket re-prices on the polling tick', typeof liveStock.quote === 'string' && liveStock.quote.includes('1,500.00'), JSON.stringify(liveStock))
  const barsFail = await scenario('bars-fail')
  assert('K-line data failure is shown in the card', typeof barsFail.hint === 'string', JSON.stringify(barsFail))
  const barsRace = await scenario('bars-race')
  assert('a stale daily-bar response cannot blank the minute chart', barsRace.chart === true, JSON.stringify(barsRace))
  const barsFlat = await scenario('bars-flat')
  assert('a flat K-line series renders without NaN', barsFlat.chart === true && barsFlat.nan === false, JSON.stringify(barsFlat))
  const symbolPaste = await scenario('symbol-paste')
  assert('a pasted SH600519 becomes 600519.SH', symbolPaste.value === '600519.SH', JSON.stringify(symbolPaste))
  assert('full-width digits become a stock code', symbolPaste.fullWidth === '600519', JSON.stringify(symbolPaste))
  const quoteRetry = await scenario('quote-retry')
  assert('failed quote is visible and refresh recovers it', typeof quoteRetry.error === 'string' && typeof quoteRetry.quote === 'string' && quoteRetry.quote.includes('现价'), JSON.stringify(quoteRetry))
  const quoteErrorClears = await scenario('quote-error-clears')
  assert('correcting the symbol clears the stale quote error', quoteErrorClears.errorAfter === 'gone', JSON.stringify(quoteErrorClears))
  const stockClose = await scenario('stock-close')
  assert('T+1-locked position explains the disabled sell', stockClose.t1Disabled === true && typeof stockClose.t1Title === 'string' && stockClose.t1Title.includes('T+1'), JSON.stringify(stockClose))
  assert('selling a position fills and submits the ticket', stockClose.side === '卖出' && stockClose.qty === '100' && stockClose.submitLabel === '卖出' && typeof stockClose.receipt === 'string' && stockClose.receipt.includes('卖出'), JSON.stringify(stockClose))
  const stockLimit = await scenario('stock-limit')
  assert('a resting limit order shows the pending receipt', typeof stockLimit.receipt === 'string' && stockLimit.receipt.includes('挂单') && stockLimit.receipt.includes('11.40'), JSON.stringify(stockLimit))
  const cancelOrder = await scenario('cancel-order')
  const cancelStale = await scenario('cancel-stale')
  assert('cancelling an already-ended order resyncs without an error', typeof cancelStale.note === 'string' && cancelStale.note.includes('订单已结束') && cancelStale.error === null && cancelStale.error2 === null, JSON.stringify(cancelStale))
  assert('cancelling a pending order clears the table', typeof cancelOrder.empty === 'string' && cancelOrder.empty.includes('无挂单'), JSON.stringify(cancelOrder))
  assert('a queued order explains that it waits for the next session', typeof cancelOrder.note === 'string' && cancelOrder.note.includes('下一交易时段'), JSON.stringify(cancelOrder.note))
  const ordersTruncation = await scenario('orders-truncation')
  assert('a long order history says it is truncated', typeof ordersTruncation.note === 'string' && ordersTruncation.note.includes('共 31 条'), JSON.stringify(ordersTruncation))
  assert('a stock order note is visible in history', ordersTruncation.hasNote === true, JSON.stringify(ordersTruncation))
  assert('a long order note is ellipsized', typeof ordersTruncation.noteWidth === 'number' && ordersTruncation.noteWidth <= 190, JSON.stringify(ordersTruncation.noteWidth))
  const stockReasons = await scenario('stock-reasons')
  assert('stock keeps its 可卖不足 wording', typeof stockReasons.text === 'string' && stockReasons.text.includes('可卖不足') && !stockReasons.text.includes('可平不足'), JSON.stringify(stockReasons))
  const resetAccount = await scenario('reset-account')
  assert('resetting the stock account reports success', typeof resetAccount.notice === 'string' && resetAccount.notice.includes('账户已重置'), JSON.stringify(resetAccount))
  const basket = await scenario('basket')
  assert('basket preview has three rows', typeof basket.preview === 'string' && ['600519', '000001', '300750'].every(code => basket.preview.includes(code)), basket.preview ?? '')
  assert('basket preview shows statuses', typeof basket.preview === 'string' && basket.preview.includes('可买') && basket.preview.includes('不足 1 手'))
  assert('basket confirm is enabled', basket.confirmDisabled === false)
  assert('basket result has two fills', typeof basket.result === 'string' && basket.result.split('|').filter(part => part.includes('\t成交\t')).length === 2, basket.result ?? '')
  assert('basket cash line renders', typeof basket.cashLine === 'string' && basket.cashLine.includes('成交后现金'), basket.cashLine ?? '')
  assert('a double confirm click sends one request', Array.isArray(basket.firstBatchIds) && basket.firstBatchIds.length === 1, JSON.stringify(basket.firstBatchIds))
  assert('basket retry reuses the same batch id', Array.isArray(basket.batchIds) && basket.batchIds.length === 2 && basket.batchIds[0] === basket.batchIds[1], JSON.stringify(basket.batchIds))
  const basketCalls = await evaluate('window.__calls.filter(item => item.startsWith("basket/"))')
  assert('basket RPCs were called', basketCalls.includes('basket/preview') && basketCalls.includes('basket/place'), JSON.stringify(basketCalls))
  await shot('basket-result.png')
  const resetBasket = await scenario('reset-basket')
  assert('resetting the account drops the basket preview', resetBasket.rowsBefore > 0 && resetBasket.rowsAfter === 0 && resetBasket.confirmAfter === 0, JSON.stringify(resetBasket))
  const basketOversize = await scenario('basket-oversize')
  assert('an oversize CSV is rejected before upload', typeof basketOversize.error === 'string' && basketOversize.error.includes('32 KiB'), JSON.stringify(basketOversize))
  const basketBudget = await scenario('basket-budget')
  assert('an invalid basket budget is caught immediately', basketBudget.disabled === '预算需为正数' && basketBudget.note === true, JSON.stringify(basketBudget))
  assert('full-width budget digits are normalised', basketBudget.budget === '10000', JSON.stringify(basketBudget))
  const basketError = await scenario('basket-error')
  assert('basket structural errors show the host reason', typeof basketError.error === 'string' && basketError.error.includes('最多 20 只'), JSON.stringify(basketError))
  assert('basket error keeps the panel mounted', basketError.panelAlive === true)

  // 2c. 多账户：切换与对比
  const multi = await scenario('multi')
  assert('the account picker names the current account', /默认账户/.test(multi.label ?? ''), JSON.stringify(multi.label))
  assert('the picker lists selectable accounts and a separate 已归档 section',
    Array.isArray(multi.selectable) && multi.selectable.some(text => text.includes('价值组'))
      && multi.showsArchived === true && multi.archivedSelectable === false,
    JSON.stringify({ selectable: multi.selectable, archived: multi.archivedNames }))
  assert('switching accounts reloads that ledger', /价值组/.test(multi.switched ?? '') && (multi.switchedEquity ?? []).some(text => text.includes('1,124,000')), JSON.stringify(multi.switchedEquity))
  assert('the comparison tab renders a chart and a ranked table', multi.hasChart === true && (multi.rows ?? []).length >= 3 && /价值组/.test(multi.rows?.[0] ?? ''), JSON.stringify(multi.rows))
  assert('clicking a column header re-sorts the comparison', /默认账户/.test(multi.sortAsc ?? ''), JSON.stringify(multi.sortAsc))
  await shot('multi-compare.png')
  const multiNotes = await scenario('multi-notes')
  assert('the notes tab carries the account text', /价值组策略/.test(multiNotes.noteBefore ?? ''), JSON.stringify(multiNotes.noteBefore))
  assert('an edited note autosaves', /已保存/.test(multiNotes.noteStatus ?? '') && String(multiNotes.noteAfter ?? '').includes('编辑后的策略笔记'), JSON.stringify(multiNotes.noteStatus))
  await shot('multi-notes.png')
  const multiCreate = await scenario('multi-create')
  assert('creating an account from the picker works', /新账户/.test(multiCreate.created ?? ''), JSON.stringify(multiCreate))
  assert('the new account joins the picker', Array.isArray(multiCreate.menu) && multiCreate.menu.some(text => text.includes('新账户')), JSON.stringify(multiCreate.menu))
  assert('the default account offers no archive action', multiCreate.hasArchive === false, JSON.stringify(multiCreate.hasArchive))
  await shot('multi-create.png')
  const multiArchive = await scenario('multi-archive')
  assert('archiving the selected account moves the panel elsewhere', /默认账户/.test(multiArchive.movedTo ?? ''), JSON.stringify(multiArchive.movedTo))
  assert('an archived account leaves the selectable list', Array.isArray(multiArchive.selectable)
    && !multiArchive.selectable.some(text => text.includes('新账户'))
    && (multiArchive.archivedNames ?? []).some(text => text.includes('新账户')), JSON.stringify(multiArchive))
  assert('restoring an archived account returns it to the picker', multiArchive.restoredVisible === true && typeof multiArchive.restoreNotice === 'string' && multiArchive.restoreNotice.includes('已恢复归档'), JSON.stringify(multiArchive))
  await shot('multi-archive.png')
  const multiRestore = await scenario('multi-restore')
  assert('switching accounts swaps the note', multiRestore.noteAfterSwitch === '', JSON.stringify(multiRestore.noteAfterSwitch))
  assert('the panel returns to the default account for later scenarios', /默认账户/.test(multiRestore.restored ?? ''), JSON.stringify(multiRestore.restored))

  // 3. 期货
  const basketRace = await scenario('basket-race')
  assert('a stale basket preview is discarded after a new file', basketRace.rows === 0 && basketRace.filename === true, JSON.stringify(basketRace))
  const switched = await scenario('futures-switch')
  assert('futures switch renders the account', typeof switched.head === 'string' && switched.head.includes('期货 ·'), switched.head ?? '')
  assert('futures stats labels', Array.isArray(switched.stats) && switched.stats.some(text => text.includes('总权益')) && switched.stats.some(text => text.includes('风险度')), JSON.stringify(switched.stats))
  assert('futures starts on holdings analysis and keeps its legacy tabs without a market tab', switched.tabs.length === 5 && switched.tabs[0] === '分析持仓' && !switched.tabs.some(text => text.includes('行情')), JSON.stringify(switched.tabs))
  await shot('futures-trade.png')

  // 3b. 期货合约要素栏复用同一套把手与折叠
  const futuresDefaultRail = await measureWidth('.pt-futures-rail')
  const futuresHandle = await handlePoint('.pt-futures-rail .pt-rail-handle')
  assert('the futures rail reuses the divider', futuresHandle !== null && futuresDefaultRail >= 240, JSON.stringify(futuresHandle))
  // The default sits at the 400px ceiling, so the drag has to shrink it.
  await dragMouse(futuresHandle, futuresHandle.x + 60)
  const futuresNarrow = await measureWidth('.pt-futures-rail')
  assert('the futures rail width follows the same drag', futuresNarrow <= futuresDefaultRail - 40, `${futuresDefaultRail} -> ${futuresNarrow}`)
  const storedFutures = (await storedLayout())?.futures?.rail
  assert('the futures width persists under its own key', storedFutures === futuresNarrow, `${storedFutures} vs ${futuresNarrow}`)
  await evaluate("document.querySelector('.pt-futures-rail .pt-icon-btn')?.click()")
  await new Promise(done => setTimeout(done, 250))
  assert('the futures rail collapses to a strip too', (await evaluate("document.querySelector('.pt-futures-rail .pt-card') === null")) && (await evaluate("document.querySelector('.pt-futures-rail .pt-rail-expand') !== null")))
  await evaluate("document.querySelector('.pt-futures-rail .pt-rail-expand')?.click()")
  await new Promise(done => setTimeout(done, 250))
  assert('expanding the futures rail restores its card', await evaluate("document.querySelector('.pt-futures-rail .pt-card') !== null"))
  await doubleClickMouse(await handlePoint('.pt-futures-rail .pt-rail-handle'))
  assert('double-click restores the futures default width', Math.abs((await measureWidth('.pt-futures-rail')) - futuresDefaultRail) <= 2)

  const searched = await scenario('futures-search')
  assert('futures contract rail filled', typeof searched.contract === 'string' && searched.contract.includes('乘数') && searched.contract.includes('保证金率'), searched.contract ?? '')
  const autoSearch = await scenario('futures-search-auto')
  assert('clicking the empty futures field opens the contract menu', autoSearch.openedOnClick === true, JSON.stringify(autoSearch))
  assert('typing searches futures contracts without clicking Search', autoSearch.autoQuerySent === true && typeof autoSearch.autoFiltered === 'string' && autoSearch.autoFiltered.includes('螺纹钢2611'), JSON.stringify(autoSearch))
  assert('clicking outside closes the futures contract menu', autoSearch.closedOutside === true, JSON.stringify(autoSearch))
  assert('reopening works and Escape closes the futures contract menu', autoSearch.reopened === true && autoSearch.closedEscape === true, JSON.stringify(autoSearch))
  assert('arrow keys move the futures highlight', typeof autoSearch.keyboardSecond === 'string' && autoSearch.keyboardSecond.includes('CU2611.SHFE'), JSON.stringify(autoSearch))
  assert('Enter selects the highlighted non-first futures contract and closes the menu', typeof autoSearch.selectedRail === 'string' && autoSearch.selectedRail.includes('CU2611.SHFE') && autoSearch.closedOnSelect === true && autoSearch.queryCleared === true, JSON.stringify(autoSearch))
  assert('selecting a futures contract returns focus to the search input', autoSearch.focusAfterSelect === true, JSON.stringify(autoSearch))
  const debounceClose = await scenario('futures-search-debounce-close')
  assert('Escape during debounce cancels the search and does not reopen the menu', debounceClose.closedAfterDebounceEsc === true && debounceClose.escQueryCancelled === true, JSON.stringify(debounceClose))
  assert('clicking outside during debounce cancels the search and does not reopen the menu', debounceClose.closedAfterDebounceOutside === true && debounceClose.outsideQueryCancelled === true, JSON.stringify(debounceClose))
  const debounceRace = await scenario('futures-search-debounce-race')
  assert('an old response during debounce cannot overwrite the new query or be selected by Enter', typeof debounceRace.options === 'string' && debounceRace.options.includes('RB2611.SHFE') && !debounceRace.options.includes('CU2611.SHFE') && debounceRace.calls.includes('螺纹') && typeof debounceRace.selectedRail === 'string' && debounceRace.selectedRail.includes('RB2611.SHFE'), JSON.stringify(debounceRace))
  const searchRetry = await scenario('futures-search-retry')
  assert('a failed first search shows an inline error without a false empty state or global banner', searchRetry.inlineError === true && searchRetry.noFalseEmpty === true && searchRetry.globalBanner === null && searchRetry.firstAttempts === 1, JSON.stringify(searchRetry))
  assert('reopening after a failed search retries and recovers', searchRetry.retried === true && searchRetry.attempts === 2 && searchRetry.errorCleared === true, JSON.stringify(searchRetry))
  const longSearch = await scenario('futures-search-long')
  assert('keyboard highlight scrolls into view in a long futures result list', longSearch.scrollTop > 0 && longSearch.activeVisible === true && typeof longSearch.activeText === 'string' && longSearch.activeText.includes('RB2625.SHFE'), JSON.stringify(longSearch))
  const emptyNotice = await scenario('futures-search-empty-notice')
  assert('an unavailable contract index explains itself without a false no-match message', emptyNotice.noticeShown === true && emptyNotice.noContradiction === true && emptyNotice.firstAttempts === 1, JSON.stringify(emptyNotice))
  assert('reopening an unavailable index retries and recovers', emptyNotice.retried === true && emptyNotice.attempts === 2, JSON.stringify(emptyNotice))
  const futuresQuoteStale = await scenario('futures-quote-stale')
  assert('a stale futures quote shows its notice', typeof futuresQuoteStale.note === 'string' && futuresQuoteStale.note.includes('缓存'), JSON.stringify(futuresQuoteStale))
  const previewed = await scenario('futures-preview')
  assert('futures ticket shows the quote update time', typeof previewed.quoteLine === 'string' && previewed.quoteLine.includes('更新'), JSON.stringify(previewed.quoteLine))
  assert('futures preview shows margin and risk', typeof previewed.preview === 'string' && previewed.preview.includes('保证金') && previewed.preview.includes('风险度'), previewed.preview ?? '')
  await shot('futures-preview.png')
  const submitted = await scenario('futures-submit')
  assert('futures order fills', typeof submitted.receipt === 'string' && submitted.receipt.includes('成交'), submitted.receipt ?? '')
  assert('futures position book updates', typeof submitted.book === 'string' && submitted.book.includes('RB2611.SHFE'), submitted.book ?? '')
  assert('futures book shows the Chinese contract name', submitted.bookName === true, submitted.book ?? '')
  assert('futures book shows the market value', submitted.bookValue === true, submitted.book ?? '')
  await shot('futures-position.png')
  const futuresCalls = await evaluate('window.__calls.filter(item => item.startsWith("futures/"))')
  assert('futures RPCs were called', ['futures/account/get', 'futures/contracts', 'futures/preview', 'futures/order'].every(item => futuresCalls.includes(item)), JSON.stringify(futuresCalls))

  const futuresPositionsClose = await scenario('futures-positions-close')
  assert('closing from the positions tab fills a close ticket', futuresPositionsClose.tab === '交易' && futuresPositionsClose.direction === '平多' && futuresPositionsClose.qty === '1', JSON.stringify(futuresPositionsClose))
  assert('futures positions tab shows the Chinese name and market value', typeof futuresPositionsClose.positionText === 'string' && futuresPositionsClose.positionText.includes('螺纹钢2611') && futuresPositionsClose.positionText.includes('32,000.00'), futuresPositionsClose.positionText ?? '')
  const futuresContractStale = await scenario('futures-contract-stale')
  assert('a stale contract index shows its notice', typeof futuresContractStale.note === 'string' && futuresContractStale.note.includes('缓存'), JSON.stringify(futuresContractStale))
  const futuresSearchRace = await scenario('futures-search-race')
  assert('a stale contract search cannot overwrite the latest', typeof futuresSearchRace.results === 'string' && futuresSearchRace.results.includes('CU2611') && !futuresSearchRace.results.includes('RB2611'), JSON.stringify(futuresSearchRace))
  const futuresPlaceRetry = await scenario('futures-place-retry')
  assert('a retried futures order reuses the request id', Array.isArray(futuresPlaceRetry.ids) && futuresPlaceRetry.ids.length === 2 && futuresPlaceRetry.ids[0] === futuresPlaceRetry.ids[1], JSON.stringify(futuresPlaceRetry))
  const futuresLimit = await scenario('futures-limit')
  assert('a resting futures limit shows the pending receipt', typeof futuresLimit.receipt === 'string' && futuresLimit.receipt.includes('挂单') && futuresLimit.receipt.includes('3,300.00'), JSON.stringify(futuresLimit))
  const futuresCancel = await scenario('futures-cancel')
  assert('cancelling a futures pending order clears the table', typeof futuresCancel.empty === 'string' && futuresCancel.empty.includes('无挂单'), JSON.stringify(futuresCancel))
  const futuresReset = await scenario('futures-reset')
  assert('resetting the futures account reports success', typeof futuresReset.notice === 'string' && futuresReset.notice.includes('期货账户已重置'), JSON.stringify(futuresReset))
  const futuresLimitBand = await scenario('futures-limit-band')
  assert('a limit outside the futures band is disabled', futuresLimitBand.title === '价格超出涨跌停', JSON.stringify(futuresLimitBand))
  const futuresPreopen = await scenario('futures-preopen')
  assert('the pre-open futures label reads 待开盘', typeof futuresPreopen.header === 'string' && futuresPreopen.header.includes('待开盘'), JSON.stringify(futuresPreopen))
  const futuresLunch = await scenario('futures-lunch')
  assert('a futures break reads 休市, not 午休', typeof futuresLunch.header === 'string' && futuresLunch.header.includes('休市'), JSON.stringify(futuresLunch))
  const futuresReasons = await scenario('futures-reasons')
  assert('futures cancel reasons are localized', typeof futuresReasons.reason === 'string' && futuresReasons.reason.includes('可用资金不足') && futuresReasons.reason.includes('可平不足') && !futuresReasons.reason.includes('margin_unavailable'), JSON.stringify(futuresReasons))
  assert('a futures order note is visible in history', typeof futuresReasons.reason === 'string' && futuresReasons.reason.includes('期货备注'), JSON.stringify(futuresReasons))
  const futuresProduct = await scenario('futures-product-label')
  assert('futures product codes are uppercase', typeof futuresProduct.text === 'string' && futuresProduct.text.includes('RB'), JSON.stringify(futuresProduct))
  const futuresReview = await scenario('futures-review')
  assert('futures review renders without a stale variable', typeof futuresReview.body === 'string' && futuresReview.body.includes('已实现盈亏'), JSON.stringify(futuresReview))
  assert('a slow review period cannot overwrite the newer one', Array.isArray(futuresReview.stats) && futuresReview.stats.some(text => text.includes('成交笔数') && text.trim().endsWith('30')), JSON.stringify(futuresReview.stats))
  const liveFutures = await scenario('live-futures')
  assert('futures rail re-prices on the polling tick', typeof liveFutures.rail === 'string' && liveFutures.rail.includes('3,300.00'), JSON.stringify(liveFutures))
  const futuresReviewPoll = await scenario('futures-review-poll')
  assert('the futures review refreshes on the poll', futuresReviewPoll.calls >= 1, JSON.stringify(futuresReviewPoll))
  const futuresClose = await scenario('futures-close')
  assert('closing from the book fills a close ticket', futuresClose.hasClose === true && typeof futuresClose.ticket === 'string' && futuresClose.ticket.includes('平多') && futuresClose.qty === '1', JSON.stringify(futuresClose))
  assert('close ticket submits and reports the fill', typeof futuresClose.receipt === 'string' && futuresClose.receipt.includes('平') && futuresClose.receipt.includes('成交'), JSON.stringify(futuresClose))
  const quoteRace = await scenario('futures-quote-race')
  assert('a stale futures quote cannot paint over the new contract', typeof quoteRace.rail === 'string' && quoteRace.rail.includes('70,000.00') && !quoteRace.rail.includes('3,200.00'), JSON.stringify(quoteRace))
  const futuresNoQuote = await scenario('futures-no-quote')
  assert('a futures market order without a quote is blocked', typeof futuresNoQuote.title === 'string' && typeof futuresNoQuote.preview === 'string' && futuresNoQuote.preview.includes('没有可用行情'), JSON.stringify(futuresNoQuote))
  const stockInsufficient = await scenario('stock-insufficient')
  assert('an unaffordable buy is disabled with a reason', typeof stockInsufficient.title === 'string' && stockInsufficient.title.includes('资金不足'), JSON.stringify(stockInsufficient))
  const stockOversell = await scenario('stock-oversell')
  assert('an oversell is disabled with a reason', stockOversell.title === '可卖不足', JSON.stringify(stockOversell))
  // 不可卖原因现在贴在资金行右侧，并被包在带 title 的容器里：
  // 禁用按钮会吞掉指针事件，只有外层容器能把悬停提示交给用户。
  const oversellHint = await evaluate(`(() => {
    const hint = document.querySelector('.pt-block-hint')
    const wrap = document.querySelector('.pt-ticket-submit-wrap')
    const button = document.querySelector('.pt-ticket-submit')
    return {
      hint: hint === null ? null : hint.textContent,
      wrapTitle: wrap === null ? null : wrap.getAttribute('title'),
      buttonTitle: button === null ? null : button.getAttribute('title'),
      legacy: document.body.innerText.includes('不可提交'),
    }
  })()`)
  assert('an oversell reason sits on the cash line', oversellHint.hint === '可卖不足', JSON.stringify(oversellHint))
  assert('a disabled button explains itself on hover', oversellHint.wrapTitle === '可卖不足' && oversellHint.buttonTitle === '可卖不足', JSON.stringify(oversellHint))
  assert('the standalone reason line is gone', oversellHint.legacy === false, JSON.stringify(oversellHint))
  const stockLimitBand = await scenario('stock-limit-band')
  assert('a limit outside the stock band is disabled', stockLimitBand.title === '价格超出涨跌停', JSON.stringify(stockLimitBand))
  const stockNoQuote = await scenario('stock-no-quote')
  assert('a market order without a quote is blocked with a reason', typeof stockNoQuote.title === 'string' && typeof stockNoQuote.preview === 'string' && stockNoQuote.preview.includes('没有可用行情'), JSON.stringify(stockNoQuote))
  const stockSuspended = await scenario('stock-suspended')
  assert('a suspended stock is disabled with a reason', stockSuspended.title === '停牌', JSON.stringify(stockSuspended))
  const stockPreopen = await scenario('stock-preopen')
  assert('pre-open still allows a limit order to be planted', stockPreopen.enabled === true && typeof stockPreopen.header === 'string' && stockPreopen.header.includes('集合竞价，09:30 开盘撮合'), JSON.stringify(stockPreopen))
  const stockAuctionClose = await scenario('stock-auction-close')
  assert('auction-close limit orders are blocked with an explanation', stockAuctionClose.title === '收盘竞价暂不支持模拟撮合' && typeof stockAuctionClose.header === 'string' && stockAuctionClose.header.includes('收盘竞价暂不支持下单'), JSON.stringify(stockAuctionClose))
  const reviewRace2 = await scenario('review-race2')
  assert('a slow stock review period cannot overwrite the newer one (isolated)', Array.isArray(reviewRace2.stats) && reviewRace2.stats.some(text => text.includes('成交笔数') && text.trim().endsWith('30')), JSON.stringify(reviewRace2))
  const lockedAccount = await scenario('locked-account')
  assert('a locked account explains the file and disables the ticket', typeof lockedAccount.blocked === 'string' && lockedAccount.blocked.includes('events.jsonl') && lockedAccount.submitDisabled === true && lockedAccount.submitTitle === '账本异常，需恢复或重置', JSON.stringify(lockedAccount))
  assert('a locked account offers export and copy', lockedAccount.exportButton === 1 && lockedAccount.copyButton === 1, JSON.stringify(lockedAccount))
  const futuresLocked = await scenario('futures-locked')
  assert('a locked futures account has the same recovery affordances', typeof futuresLocked.blocked === 'string' && futuresLocked.blocked.includes('期货账本校验失败') && futuresLocked.exportButton === 1 && futuresLocked.copyButton === 1 && typeof futuresLocked.copyNotice === 'string' && futuresLocked.copyNotice.includes('账本路径') && futuresLocked.submitDisabled === true && futuresLocked.submitTitle === '账本异常，需恢复或重置', JSON.stringify(futuresLocked))
  const marketClosed = await scenario('market-closed')
  assert('a closed market labels its prices as the latest snapshot', typeof marketClosed.note === 'string' && marketClosed.note.includes('非交易时段'), JSON.stringify(marketClosed))
  const marketAuction = await scenario('market-auction')
  assert('auction-close market note names the closing auction', typeof marketAuction.note === 'string' && marketAuction.note.includes('收盘竞价中'), JSON.stringify(marketAuction))
  const marketPreopen = await scenario('market-preopen')
  assert('pre-open market note names the opening auction', typeof marketPreopen.note === 'string' && marketPreopen.note.includes('集合竞价中'), JSON.stringify(marketPreopen))
  const placeRetry = await scenario('place-retry')
  assert('a retried order reuses the request id', Array.isArray(placeRetry.ids) && placeRetry.ids.length === 2 && placeRetry.ids[0] === placeRetry.ids[1], JSON.stringify(placeRetry))
  const placeDouble = await scenario('place-double')
  assert('a double submit places one order', placeDouble.calls === 1 && typeof placeDouble.receipt === 'string', JSON.stringify(placeDouble))
  const stockQuoteStale = await scenario('stock-quote-stale')
  assert('a stale stock quote shows its notice', typeof stockQuoteStale.note === 'string' && stockQuoteStale.note.includes('缓存'), JSON.stringify(stockQuoteStale))
  const accountRetry = await scenario('account-retry')
  assert('a failed account load can be retried', typeof accountRetry.error === 'string' && accountRetry.retry === 1 && typeof accountRetry.loaded === 'string', JSON.stringify(accountRetry))
  const futuresAccountRetry = await scenario('futures-account-retry')
  assert('a failed futures account load can be retried', typeof futuresAccountRetry.error === 'string' && futuresAccountRetry.retry === 1 && typeof futuresAccountRetry.loaded === 'string', JSON.stringify(futuresAccountRetry))
  const slotIdentity = await scenario('slot-identity')
  assert('a chart identity does not fill the ticket by itself', slotIdentity.symbolBefore === '600519.SH' && slotIdentity.takeButton === true && slotIdentity.takeLabel === '取 K 线标的', JSON.stringify(slotIdentity))
  assert('a live chart drops the duplicated rail header', slotIdentity.railTitle === 'K 线' && slotIdentity.railSub === '', JSON.stringify(slotIdentity))
  assert('取 K 线标的 writes the chart symbol into the ticket', slotIdentity.symbolAfter === '000001.SZ' && slotIdentity.takeLabelAfter === '已取', JSON.stringify(slotIdentity))
  assert('a second press reports the ticket already matches the chart', slotIdentity.sameLabel === '已是图中标的', JSON.stringify(slotIdentity))
  const slotShadow = await scenario('slot-shadow')
  assert('a shadow-root slot paints once (the real dsh_kline mount)', slotShadow.slotMounted === true && slotShadow.shadowCanvas === true, JSON.stringify(slotShadow))
  assert('a shadow-root slot survives the fallback deadline', slotShadow.slotAfterDeadline === true && slotShadow.fallbackAfterDeadline === false && slotShadow.hintAfterDeadline === '', JSON.stringify(slotShadow))
  const slotFallback = await scenario('slot-fallback')
  assert('empty K-line slot shows a loading hint first', typeof slotFallback.loadingHint === 'string' && slotFallback.loadingHint.includes('K 线加载中'), slotFallback.loadingHint ?? '')
  assert('empty K-line slot falls back to the built-in chart', slotFallback.chart === true && slotFallback.panelAlive === true, JSON.stringify(slotFallback))
  assert('empty K-line slot explains and offers a retry', typeof slotFallback.hint === 'string' && slotFallback.hint.includes('K 线视图未加载') && slotFallback.retryButton === true, JSON.stringify(slotFallback))
  assert('the built-in chart keeps the symbol and quote header', typeof slotFallback.railTitle === 'string' && slotFallback.railTitle !== 'K 线' && typeof slotFallback.railSub === 'string' && slotFallback.railSub.length > 0, JSON.stringify(slotFallback))

  const codeErrorStrip = await scenario('code-error-strip')
  assert('a code error sits on the quote line, not in the banner', typeof codeErrorStrip.strip === 'string' && codeErrorStrip.strip.includes('代码格式应为') && codeErrorStrip.banner === null, JSON.stringify(codeErrorStrip))
  assert('correcting the code clears it without moving the card', codeErrorStrip.afterStrip === 'gone' && codeErrorStrip.afterBanner === null && codeErrorStrip.beforeHeight === codeErrorStrip.errorHeight && codeErrorStrip.errorHeight === codeErrorStrip.afterHeight, JSON.stringify(codeErrorStrip))
  const flatDefault = await scenario('flat-default-symbol')
  assert('a flat account opens on the sample instrument', flatDefault.symbol === '600519.SH' && flatDefault.takeButton === true, JSON.stringify(flatDefault))
  const bannerDismiss = await scenario('banner-dismiss')
  assert('the error banner offers a close button that clears it', bannerDismiss.hasClose === true && typeof bannerDismiss.banner === 'string' && bannerDismiss.banner.includes('行情源') && bannerDismiss.after === null, JSON.stringify(bannerDismiss))

  // Settings section: mounted outside the panel, on the same fake backend.
  const settingsMounted = await evaluate(`(async () => {
    window.localStorage.setItem('ft-paper-trading.current-account.v1', 'default')
    const registration = window.__registrations.find(item => item.options.name === 'settings.section')
    const icon = window.__registrations.find(item => item.options.name === 'settings.section.icon')
    if (!registration) return { error: 'no settings.section registration' }
    const host = document.createElement('div')
    host.id = 'settings-root'
    host.style.width = '720px'
    document.body.appendChild(host)
    window.__settingsRoot = ReactDOM.createRoot(host)
    window.__settingsRoot.render(React.createElement(registration.component, {}))
    await new Promise(resolve => setTimeout(resolve, 80))
    return { id: registration.options.id, order: registration.options.order, icon: icon?.options.id ?? null, iconSame: icon?.component === window.__registrations.find(item => item.options.name === 'sidebar.panellist').component }
  })()`)
  assert('the settings section registers as paper-trading with the paper icon', settingsMounted.id === 'paper-trading' && settingsMounted.order === 130 && settingsMounted.icon === 'paper-trading' && settingsMounted.iconSame === true, JSON.stringify(settingsMounted))
  await waitFor(() => evaluate("document.querySelectorAll('.pst-card').length >= 2 && document.querySelectorAll('.pst-card input.pst-input').length >= 7"))
  const settingsInitial = await evaluate(`(() => {
    const cards = [...document.querySelectorAll('.pst-card')]
    const stock = cards.find(card => card.textContent.includes('股票账户'))
    const futures = cards.find(card => card.textContent.includes('期货账户'))
    const values = el => [...el.querySelectorAll('input.pst-input')].map(input => input.value)
    return {
      title: document.querySelector('.pst-title')?.textContent ?? '',
      cards: cards.length,
      stock: values(stock),
      futures: values(futures),
      example: document.querySelector('.pst-example')?.textContent ?? '',
      scope: [...document.querySelectorAll('.pst-scope button')].map(button => button.textContent),
    }
  })()`)
  assert('the settings section shows both account cards', settingsInitial.title === '模拟交易设置' && settingsInitial.cards === 2, JSON.stringify(settingsInitial))
  assert('the stock card starts from the shipped defaults', settingsInitial.stock[0] === '0.025' && settingsInitial.stock[1] === '5', JSON.stringify(settingsInitial.stock))
  assert('the fee example uses 1 万元 and both directions', settingsInitial.example.includes('1 万元') && settingsInitial.example.includes('买入') && settingsInitial.example.includes('卖出'), settingsInitial.example)
  assert('the futures card shows its own six fields', settingsInitial.futures.length === 6, JSON.stringify(settingsInitial.futures))
  const settingsSaved = await evaluate(`(async () => {
    const card = [...document.querySelectorAll('.pst-card')].find(c => c.textContent.includes('股票账户'))
    const input = card.querySelector('input.pst-input')
    window.__e2e.setInput(input, '0.015')
    await new Promise(resolve => setTimeout(resolve, 60))
    const save = [...card.querySelectorAll('button')].find(button => button.textContent.trim() === '保存')
    const before = window.__calls.filter(call => call === 'settings/update').length
    window.__e2e.click(save)
    await new Promise(resolve => setTimeout(resolve, 150))
    return {
      calls: window.__calls.filter(call => call === 'settings/update').length - before,
      saved: card.textContent.includes('已保存'),
      value: input.value,
    }
  })()`)
  assert('saving the stock card posts settings/update once', settingsSaved.calls === 1 && settingsSaved.saved === true && settingsSaved.value === '0.015', JSON.stringify(settingsSaved))
  const settingsValidation = await evaluate(`(async () => {
    const card = [...document.querySelectorAll('.pst-card')].find(c => c.textContent.includes('股票账户'))
    const input = card.querySelector('input.pst-input')
    window.__e2e.setInput(input, '5')
    await new Promise(resolve => setTimeout(resolve, 50))
    const save = [...card.querySelectorAll('button')].find(button => button.textContent.trim() === '保存')
    const rejected = { err: card.querySelector('.pst-err')?.textContent ?? '', disabled: save.disabled }
    window.__e2e.setInput(input, '0.015')
    await new Promise(resolve => setTimeout(resolve, 50))
    return { ...rejected, cleared: card.querySelector('.pst-err') === null, restored: input.value }
  })()`)
  assert('an out-of-range commission is rejected inline', settingsValidation.err.includes('佣金率') && settingsValidation.disabled === true, JSON.stringify(settingsValidation))
  assert('correcting the value clears the inline error', settingsValidation.cleared === true && settingsValidation.restored === '0.015', JSON.stringify(settingsValidation))
  const settingsDefaults = await evaluate(`(async () => {
    const tab = [...document.querySelectorAll('.pst-scope button')].find(button => button.textContent === '新账户默认')
    window.__e2e.click(tab)
    await new Promise(resolve => setTimeout(resolve, 60))
    await new Promise(resolve => {
      const wait = () => {
        if (document.querySelectorAll('.pst-card').length === 1 && document.querySelector('.pst-card input.pst-input')) resolve()
        else setTimeout(wait, 20)
      }
      wait()
    })
    const cards = [...document.querySelectorAll('.pst-card')]
    const card = cards[0]
    const input = card?.querySelector('input.pst-input')
    if (input) window.__e2e.setInput(input, '0.01')
    await new Promise(resolve => setTimeout(resolve, 40))
    const save = card ? [...card.querySelectorAll('button')].find(button => button.textContent.trim() === '保存') : null
    const before = window.__calls.filter(call => call === 'settings/defaults/update').length
    if (save) window.__e2e.click(save)
    await new Promise(resolve => setTimeout(resolve, 100))
    return {
      cards: cards.length,
      futuresCard: document.querySelectorAll('.pst-card').length > 1,
      title: card?.querySelector('.pst-card-title')?.textContent ?? '',
      calls: window.__calls.filter(call => call === 'settings/defaults/update').length - before,
    }
  })()`)
  assert('the defaults scope has one card and no futures card', settingsDefaults.cards === 1 && settingsDefaults.futuresCard === false && settingsDefaults.title === '新账户默认', JSON.stringify(settingsDefaults))
  assert('saving the defaults card posts settings/defaults/update', settingsDefaults.calls === 1, JSON.stringify(settingsDefaults))
  const settingsFutures = await evaluate(`(async () => {
    const tab = [...document.querySelectorAll('.pst-scope button')].find(button => button.textContent === '账户设置')
    window.__e2e.click(tab)
    await new Promise(resolve => setTimeout(resolve, 60))
    const card = [...document.querySelectorAll('.pst-card')].find(c => c.textContent.includes('期货账户'))
    const input = card.querySelector('input.pst-input')
    window.__e2e.setInput(input, '10')
    await new Promise(resolve => setTimeout(resolve, 40))
    const save = [...card.querySelectorAll('button')].find(button => button.textContent.trim() === '保存')
    const before = window.__calls.filter(call => call === 'futures/settings/update').length
    window.__e2e.click(save)
    await new Promise(resolve => setTimeout(resolve, 120))
    return { calls: window.__calls.filter(call => call === 'futures/settings/update').length - before, saved: card.textContent.includes('已保存') }
  })()`)
  assert('saving the futures card posts futures/settings/update', settingsFutures.calls === 1 && settingsFutures.saved === true, JSON.stringify(settingsFutures))
  await evaluate(`(() => { window.__settingsRoot.unmount(); document.getElementById('settings-root').remove() })()`)

  const layout = await evaluate('({ inner: window.innerWidth, doc: document.documentElement.scrollWidth, body: document.body.scrollWidth })')
  assert('the page has no horizontal overflow', layout.doc <= layout.inner + 1, JSON.stringify(layout))
  const exceptions = consoleLines.filter(line => line.startsWith('EXCEPTION'))
  assert('no page exceptions', exceptions.length === 0, exceptions.join(' | '))
} catch (error) {
  console.error('FAIL  harness:', error.message)
  if (consoleLines.length > 0) console.error(consoleLines.slice(-12).join('\n'))
  failures.push('harness')
} finally {
  await cleanup()
}

if (failures.length > 0) {
  console.error(`\n${failures.length} failure(s)`)
  process.exit(1)
}
console.log('\nUI e2e: all checks passed')
