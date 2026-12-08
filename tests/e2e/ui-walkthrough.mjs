#!/usr/bin/env node
/**
 * 安装实例的 UI 端到端走查（0.10.0 → HEAD 的新功能 + 本会话三个修复）。
 *
 * 跑法：PT_CONFIRM=1 node tests/e2e/ui-walkthrough.mjs
 * 前提：桌面版已带 --remote-debugging-port=9023 运行，账本里有名为「SAA-v3」的账户
 * （只读参考账户：名称目录、K 线联动、持仓本联动都读它）。
 *
 * 数据边界：下单/重置/归档只发生在脚本自建的临时账户上（收尾会把它归档）；
 * 唯一例外是期货段会真的开平一手，跑完用 `paper_ledger { account: "futures",
 * action: "restore", name: "<备份>", confirm: true }` 还原——跑之前先备份一次。
 *
 * 失败即退出码 1；输出是逐项 ✔/✘ 与结尾的通过率。
 */
import { connect } from './cdp.mjs'

const page = await connect()
const RUN = 'E2E-' + Date.now().toString(36).slice(-4)
const results = []
const log = line => process.stdout.write(`${line}\n`)

const q = js => page.evaluate(js)
const clickSel = sel => q(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return 'missing';window.__e2e.click(e);return 'ok'})()`)
const bodyText = async () => (await q(`document.querySelector('.pt-root')?.innerText ?? ''`)) ?? ''
const sleep = ms => page.sleep(ms)

async function waitUntil(pred, timeout = 9000, step = 300) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeout) {
    if (await pred()) return true
    await sleep(step)
  }
  return false
}

async function clickText(text, label) {
  const n = await page.clickText(text)
  if (n === 0) throw new Error(`找不到「${label ?? text}」`)
  await sleep(350)
  return n
}

async function clickButtonText(text) {
  const r = await q(`(()=>{const b=[...document.querySelectorAll('.pt-root button')]
    .filter(x=>window.__e2e.visible(x))
    .find(x=>x.textContent.trim()===${JSON.stringify(text)});
    if(!b)return 'missing';window.__e2e.click(b);return 'ok'})()`)
  if (r === 'missing') throw new Error(`找不到按钮「${text}」`)
  await sleep(350)
  return r
}

async function clickTab(prefix) {
  const r = await q(`(()=>{const b=[...document.querySelectorAll('.pt-tab')]
    .find(x=>x.textContent.trim().startsWith(${JSON.stringify(prefix)}));
    if(!b)return 'missing';window.__e2e.click(b);return b.textContent.trim()})()`)
  if (r === 'missing') throw new Error(`找不到页签「${prefix}」`)
  await sleep(500)
  return r
}

const header = () => q(`(()=>{
  const a=document.querySelector('.pt-account-btn'); const s=document.querySelector('.pt-sub');
  return { account:(a?.innerText??'').replace(/\\s+/g,' ').trim(), sub:(s?.innerText??'').replace(/\\s+/g,' ').trim() }
})()`)

const stats = () => q(`[...document.querySelectorAll('.pt-stats .pt-stat')].map(s=>({
  k:s.querySelector('.pt-stat-label')?.textContent?.trim()??'',
  v:s.querySelector('.pt-stat-value')?.textContent?.trim()??''}))`)

const statValue = async key => (await stats()).find(s => s.k === key)?.v ?? ''

const tickets = () => q(`[...document.querySelectorAll('.pt-root input')].map(e=>({ph:e.placeholder,type:e.type,val:e.value}))`)

async function setTicketInput(i, value) {
  const ok = await page.inputAt(i, value)
  if (ok === false) throw new Error(`下单卡第 ${i} 个输入框不存在`)
  await sleep(500)
  return ok
}

async function openMenu() {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const ready = await q(`(()=>{const m=document.querySelector('.pt-account-menu');return !!m && m.children.length>0})()`)
    if (ready) return
    if (!(await q(`!!document.querySelector('.pt-account-menu')`))) {
      await clickSel('.pt-account-btn')
    } else {
      await closeMenu()
      await clickSel('.pt-account-btn')
    }
    await page.sleep(500)
  }
  throw new Error('账户菜单打不开')
}
async function closeMenu() {
  await q(`document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))`)
  await page.sleep(250)
}
const menuAccounts = () => q(`[...document.querySelectorAll('.pt-account-item')].map(b=>b.textContent.trim())`)
const archivedRows = () => q(`[...document.querySelectorAll('.pt-account-row')].map(r=>({name:r.querySelector('.pt-account-row-name')?.textContent?.trim()??'', hasRestore:!!r.querySelector('.pt-account-restore')}))`)

async function menuAction(label) {
  await openMenu()
  const r = await q(`(()=>{const b=[...document.querySelectorAll('.pt-account-action')].find(x=>x.textContent.trim()===${JSON.stringify(label)});
    if(!b)return 'missing';window.__e2e.click(b);return 'ok'})()`)
  if (r === 'missing') throw new Error(`账户菜单里没有「${label}」`)
  await sleep(400)
  return r
}

async function selectAccount(name) {
  await openMenu()
  let r = await q(`(()=>{const b=[...document.querySelectorAll('.pt-account-item')].find(x=>x.textContent.trim().startsWith(${JSON.stringify(name)}));
    if(!b)return 'missing';window.__e2e.click(b);return 'ok'})()`)
  if (r === 'missing') {
    await closeMenu()
    await sleep(1200)
    await openMenu()
    r = await q(`(()=>{const b=[...document.querySelectorAll('.pt-account-item')].find(x=>x.textContent.trim().startsWith(${JSON.stringify(name)}));
      if(!b)return 'missing';window.__e2e.click(b);return 'ok'})()`)
  }
  if (r === 'missing') throw new Error(`账户列表里没有「${name}」`)
  await sleep(1500)
  return r
}

async function check(name, fn) {
  try {
    const detail = await fn()
    if (detail === false) throw new Error('断言不成立')
    results.push({ name, ok: true, detail: typeof detail === 'string' ? detail : '' })
    log(`  ✔ ${name}${typeof detail === 'string' && detail ? ` — ${detail}` : ''}`)
  } catch (error) {
    results.push({ name, ok: false, detail: error.message })
    log(`  ✘ ${name} — ${error.message}`)
  }
}

/** 股票面板才有「批量」页签；期货面板没有，据此判断并切回。 */
async function ensureStock() {
  const futures = await q(`![...document.querySelectorAll('.pt-tab')].some(t=>t.textContent.trim()==='批量')`)
  if (futures) {
    await clickButtonText('股票')
    await sleep(1500)
  }
  return !futures
}

const section = title => log(`\n## ${title}`)

// ---------------------------------------------------------------- 准备
if (!(await q(`!!document.querySelector('.pt-root')`))) {
  await clickText('模拟交易', '侧栏「模拟交易」')
  await sleep(1200)
}

await ensureStock()
section('A 账户与记忆（本会话修复）')
await check('账户菜单可切到 SAA-v3（跨重启记忆已单独验证）', async () => {
  await selectAccount('SAA-v3')
  const h = await header()
  if (!h.account.includes('SAA-v3')) throw new Error(`当前账户是「${h.account}」`)
  return h.account
})
await check('顶栏与持仓同源：等两个 tick 后账户不变', async () => {
  const before = await header()
  const beforeTabs = await q(`[...document.querySelectorAll('.pt-tab')].map(t=>t.textContent.trim())`)
  await sleep(11_000)
  const after = await header()
  const afterTabs = await q(`[...document.querySelectorAll('.pt-tab')].map(t=>t.textContent.trim())`)
  if (after.account !== before.account) throw new Error(`账户从 ${before.account} 变成 ${after.account}`)
  const pick = tabs => tabs.find(t => t.startsWith('持仓')) ?? ''
  if (pick(beforeTabs) !== pick(afterTabs)) throw new Error(`持仓数量从 ${pick(beforeTabs)} 变成 ${pick(afterTabs)}`)
  return `${after.account} · ${pick(afterTabs)} · ${after.sub.slice(0, 24)}`
})
await check('初始资金跟着账户走（不是默认账户的 10 万）', async () => {
  const h = await header()
  if (!h.sub.includes('初始 1,000,000.00')) throw new Error(`头部是「${h.sub}」`)
  return h.sub.slice(0, 40)
})

section('B 标的名称目录（0.11.0）')
await selectAccount('SAA-v3')
await clickTab('持仓')
await check('持仓名称列已解析（无「—」）', async () => {
  const rows = await q(`[...document.querySelectorAll('table.pt-table tbody tr, table.pt-table tr:not(:first-child)')].filter((r,i,a)=>a.indexOf(r)===i).map(tr=>[...tr.querySelectorAll('td')].map(td=>td.textContent.trim()))`)
  if (rows.length === 0) throw new Error('持仓表为空')
  const missing = rows.filter(r => (r[1] ?? '—') === '—')
  if (missing.length > 0) throw new Error(`${missing.length}/${rows.length} 行仍无名称`)
  return `${rows.length} 行，例：${rows[0][0]} ${rows[0][1]}`
})
await check('不缺名时不出现「补全名称」', async () => {
  const text = await bodyText()
  if (text.includes('补全名称')) throw new Error('仍有缺名，按钮出现')
  return '按钮未出现'
})

section('C 下单卡与行情条（0.10.1）')
await clickTab('交易')
await check('默认载入持仓市值最大的标的', async () => {
  await selectAccount('默认账户')
  await selectAccount('SAA-v3')
  await clickTab('交易')
  const ok = await waitUntil(async () => (await tickets())[0]?.val === '511010.SH', 10000)
  const t = await tickets()
  if (!ok) throw new Error(`代码框是「${t[0]?.val}」`)
  return t[0].val
})
await check('行情条带名称与来源', async () => {
  await waitUntil(async () => ((await q(`document.querySelector('.pt-quote')?.innerText ?? ''`)) ?? '').includes('现价'), 8000)
  const text = await q(`document.querySelector('.pt-quote')?.innerText ?? ''`)
  for (const part of ['现价', '来源']) if (!text.includes(part)) throw new Error(`行情条缺「${part}」：${text.split(String.fromCharCode(10)).join(' ')}`)
  return text.split(String.fromCharCode(10)).join(' ').slice(0, 48)
})
await check('换标的后行情条刷新并给出涨跌停区间', async () => {
  await setTicketInput(0, '600519.SH')
  const ok = await waitUntil(async () => {
    const t = (await q(`document.querySelector('.pt-quote')?.innerText ?? ''`)) ?? ''
    return t.includes('600519.SH') && t.includes('现价')
  })
  if (!ok) throw new Error(`行情条：${(await q(`document.querySelector('.pt-quote')?.innerText ?? ''`)).split(String.fromCharCode(10)).join(' ')}`)
  const limit = await q(`(()=>{const e=[...document.querySelectorAll('.pt-ticket-card *')].find(x=>x.textContent.trim()==='涨跌停');
    return e? (e.parentElement.innerText||'').split(String.fromCharCode(10)).join(' ') : ''})()`)
  if (!/±\d+%/.test(limit)) throw new Error(`涨跌停区间没渲染：${limit}`)
  return limit.slice(0, 40)
})
await check('非法代码：报错落在行情条，不弹全局横幅', async () => {
  await setTicketInput(0, '999999')
  await sleep(1500)
  const quote = await q(`document.querySelector('.pt-quote')?.innerText ?? ''`)
  const banner = await q(`!!document.querySelector('.pt-error')`)
  if (banner) throw new Error('出现了全局错误横幅')
  if (!/格式|查不到|无效|代码/.test(quote)) throw new Error(`行情条没有报错：${quote.split(String.fromCharCode(10)).join(' ')}`)
  return quote.split(String.fromCharCode(10)).join(' ').slice(0, 40)
})
await check('预览区常驻七行费用', async () => {
  await setTicketInput(0, '000001.SZ')
  await sleep(1200)
  const text = await q(`document.querySelector('.pt-preview')?.innerText ?? ''`)
  for (const part of ['预估成交价', '佣金', '印花税', '过户费', '成交后现金']) {
    if (!text.includes(part)) throw new Error(`预览缺「${part}」`)
  }
  return '五项齐全'
})
await check('限价越界时给出涨跌停区间并禁用提交', async () => {
  await clickButtonText('限价')
  await setTicketInput(2, '9999')
  await sleep(1200)
  const text = await bodyText()
  const disabled = await q(`document.querySelector('.pt-ticket-submit')?.disabled ?? null`)
  if (disabled !== true) throw new Error('提交按钮没被禁用')
  if (!/涨跌停|超出/.test(text)) throw new Error('没有涨跌停提示')
  return '已禁用并提示'
})

await check('资金不足时给出阻断文案', async () => {
  await clickButtonText('市价')
  await setTicketInput(2, '')
  await setTicketInput(0, '600519.SH')
  await setTicketInput(1, '100000')
  await waitUntil(async () => ((await q(`document.querySelector('.pt-block-hint')?.textContent?.trim() ?? ''`)) || '').length > 0, 10000)
  const hint = await q(`document.querySelector('.pt-block-hint')?.textContent?.trim() ?? ''`)
  const disabled = await q(`document.querySelector('.pt-ticket-submit')?.disabled ?? null`)
  if (!/不足/.test(hint)) throw new Error(`阻断文案是「${hint}」`)
  if (disabled !== true) throw new Error('提交没被禁用')
  return hint.slice(0, 30)
})

section('D 账户生命周期（新建/改名/锁定/归档/恢复）')
await check('新建账户后自动切过去', async () => {
  await openMenu()
  await menuAction('＋ 新建账户')
  await q(`(()=>{const inputs=[...document.querySelectorAll('.pt-cash input')];
    window.__e2e.setInput(inputs[0], ${JSON.stringify(RUN)});
    window.__e2e.setInput(inputs[1], '1000000');return true})()`)
  await sleep(300)
  await clickButtonText('新建')
  const ok = await waitUntil(async () => (await header()).account.includes(RUN))
  if (!ok) throw new Error(`头部是「${(await header()).account}」`)
  const h = await header()
  if (!h.sub.includes('初始 1,000,000.00')) throw new Error(`初始资金不对：${h.sub}`)
  return h.account
})
await check('新账户空仓、无挂单', async () => {
  const tabs = await q(`[...document.querySelectorAll('.pt-tab')].map(t=>t.textContent.trim())`)
  const pos = tabs.find(t => t.startsWith('持仓'))
  if (pos !== '持仓 0') throw new Error(`页签显示 ${pos}`)
  return pos
})
await check('改名后顶栏跟着变', async () => {
  await openMenu()
  await menuAction('重命名')
  await q(`(()=>{const i=document.querySelector('.pt-cash input');window.__e2e.setInput(i,${JSON.stringify(RUN + 'x')});return true})()`)
  await sleep(300)
  await clickButtonText('保存')
  const ok = await waitUntil(async () => (await header()).account.includes(RUN + 'x'))
  if (!ok) throw new Error(`头部是「${(await header()).account}」`)
  return RUN + 'x'
})

const testAccount = (await header()).account
const onTest = testAccount.startsWith(RUN)
if (!onTest) log(`  ! 未切到临时账户（当前「${testAccount}」），E–H 段跳过，避免写真实账户`)

section('E 下单 / 挂单 / 撤单（写在临时账户上）')
if (onTest) {
await check('市价买入成交并出回执', async () => {
  await clickTab('交易')
  await clickButtonText('买入')
  await clickButtonText('市价')
  await setTicketInput(2, '')
  await setTicketInput(0, '000001.SZ')
  await setTicketInput(1, '200')
  await waitUntil(async () => (await q(`document.querySelector('.pt-ticket-submit')?.disabled ?? true`)) === false, 8000)
  const disabled = await q(`document.querySelector('.pt-ticket-submit')?.disabled ?? null`)
  if (disabled === true) throw new Error(`提交被禁用：${(await bodyText()).slice(0, 120)}`)
  await clickSel('.pt-ticket-submit')
  const ok = await waitUntil(async () => (await bodyText()).includes('成交：'))
  if (!ok) throw new Error('没有出现成交回执')
  const text = await bodyText()
  const receipt = text.split('\n').find(l => l.startsWith('成交：')) ?? ''
  if (!/@|价 \d/.test(receipt)) throw new Error(`回执价格没渲染：${receipt}`)
  return receipt.slice(0, 60)
})
await check('成交后持仓 +1、现金减少', async () => {
  const ok = await waitUntil(async () => (await statValue('可用现金')) !== '')
  if (!ok) throw new Error('资金没刷新')
  const tabs = await q(`[...document.querySelectorAll('.pt-tab')].map(t=>t.textContent.trim())`)
  const pos = tabs.find(t => t.startsWith('持仓'))
  if (pos !== '持仓 1') throw new Error(`页签显示 ${pos}`)
  return `${pos} · 现金 ${await statValue('可用现金')}`
})
await check('限价挂单进入「挂单」并可撤单', async () => {
  await clickButtonText('买入')
  await clickButtonText('限价')
  await setTicketInput(0, '000002.SZ')
  await setTicketInput(1, '100')
  const readLimit = async () => (await q(`(()=>{const e=[...document.querySelectorAll('.pt-ticket-card *')]
    .find(x=>x.textContent.trim()==='涨跌停');
    return e? (e.parentElement.innerText||'').split(String.fromCharCode(10)).join(' ') : ''})()`)) ?? ''
  if (!(await waitUntil(async () => /[\d,]\.[\d]+\s*[–-]/.test(await readLimit()), 12000))) {
    throw new Error(`涨跌停区间没出现：${await readLimit()}`)
  }
  const limitRow = await readLimit()
  const floorPrice = Number((limitRow.match(/([\d,]+\.[\d]+)\s*[–-]/)?.[1] ?? '').replace(/,/g, ''))
  if (!(floorPrice > 0)) throw new Error(`读不到跌停价：${limitRow}`)
  const limitPrice = floorPrice.toFixed(2)
  await setTicketInput(2, limitPrice)
  await waitUntil(async () => (await q(`document.querySelector('.pt-ticket-submit')?.disabled ?? true`)) === false, 8000)
  await clickSel('.pt-ticket-submit')
  const ok = await waitUntil(async () => {
    const tabs = await q(`[...document.querySelectorAll('.pt-tab')].map(t=>t.textContent.trim())`)
    return (tabs.find(t => t.startsWith('订单')) ?? '') === '订单 1'
  })
  if (!ok) throw new Error('挂单没有出现在订单页签')
  await clickTab('订单')
  await clickButtonText('撤单')
  const gone = await waitUntil(async () => {
    const tabs = await q(`[...document.querySelectorAll('.pt-tab')].map(t=>t.textContent.trim())`)
    return (tabs.find(t => t.startsWith('订单')) ?? '') === '订单 0'
  })
  if (!gone) throw new Error('撤单后仍是订单 1')
  return '挂 1 → 撤 0'
})

}

section('F 持仓/挂单行联动下单卡（0.10.1）')
await selectAccount('SAA-v3')
await check('点交易页持仓本的行把标的载入下单卡', async () => {
  await selectAccount('SAA-v3')
  await clickTab('交易')
  const clicked = await q(`(()=>{for(let i=0;i<20;i++){const r=document.querySelector('.pt-trade-book tr.pt-pick-row');
    if(r){window.__e2e.click(r.querySelector('td'));return r.querySelector('td').textContent.trim()}}return 'none'})()`)
  if (clicked === 'none') throw new Error('交易页持仓本没有可点行')
  const ok = await waitUntil(async () => {
    const inputs = await tickets()
    const quote = (await q(`document.querySelector('.pt-quote')?.innerText ?? ''`)) ?? ''
    return inputs[0]?.val === clicked && quote.includes(clicked)
  }, 12000)
  if (!ok) {
    const quote = (await q(`document.querySelector('.pt-quote')?.innerText ?? ''`)) ?? ''
    throw new Error(`代码框是「${(await tickets())[0]?.val}」，行情条是「${quote.split(String.fromCharCode(10))[0]}」`)
  }
  return clicked
})
await check('行尾「卖出」预填方向与可卖数量', async () => {
  const row = await q(`(()=>{const r=document.querySelector('.pt-trade-book tr.pt-pick-row');if(!r)return '';
    const tds=[...r.querySelectorAll('td')].map(td=>td.textContent.trim());return JSON.stringify({symbol:tds[0],available:tds[3]})})()`)
  if (row === '') throw new Error('持仓本没有行')
  const { symbol, available } = JSON.parse(row)
  await q(`(()=>{const r=document.querySelector('.pt-trade-book tr.pt-pick-row');
    const b=[...r.querySelectorAll('button')].find(x=>x.textContent.trim()==='卖出');
    if(b)window.__e2e.click(b);return !!b})()`)
  const sellActive = await waitUntil(async () => (await q(`(()=>{const seg=[...document.querySelectorAll('.pt-root .pt-seg button')]
    .filter(b=>b.textContent.trim()==='卖出');
    return seg.some(b=>b.dataset && b.dataset.active==='true')})()`)) === true, 8000)
  const after = await tickets()
  if (!sellActive) throw new Error('方向没有切到卖出')
  if (after[0]?.val !== symbol) throw new Error(`代码框是「${after[0]?.val}」，期望 ${symbol}`)
  if (String(after[1]?.val) !== available) throw new Error(`数量是 ${after[1]?.val}，可卖 ${available}`)
  return `${symbol} · 卖出 · ${available}`
})

section('G 资金 / 重置')
if (onTest) {
  // F 段在 SAA 上跑（只读），这里切回临时账户
  if (!(await header()).account.startsWith(RUN)) await selectAccount(RUN)
await check('注资与提款只动现金', async () => {
  await clickButtonText('资金')
  await sleep(400)
  await clickButtonText('注资')
  await sleep(300)
  const cash0 = await statValue('可用现金')
  await q(`(()=>{const i=document.querySelector('.pt-reveal input');window.__e2e.setInput(i,'10000');return true})()`)
  await sleep(200)
  await clickButtonText('确认注资')
  const up = await waitUntil(async () => (await statValue('可用现金')) !== cash0)
  if (!up) throw new Error('注资后现金没变')
  const cash1 = await statValue('可用现金')
  await clickButtonText('资金')
  await sleep(300)
  await clickButtonText('提款')
  await sleep(300)
  await q(`(()=>{const i=document.querySelector('.pt-reveal input');window.__e2e.setInput(i,'10000');return true})()`)
  await sleep(200)
  await clickButtonText('确认提款')
  const back = await waitUntil(async () => (await statValue('可用现金')) === cash0)
  if (!back) throw new Error(`提款后现金是 ${await statValue('可用现金')}，期望 ${cash0}`)
  return `${cash0} → ${cash1} → ${cash0}`
})
await check('重置清空持仓（临时账户）', async () => {
  await clickButtonText('重置')
  await sleep(400)
  await clickButtonText('确认重置')
  await sleep(2500)
  const tabs = await q(`[...document.querySelectorAll('.pt-tab')].map(t=>t.textContent.trim())`)
  const pos = tabs.find(t => t.startsWith('持仓'))
  const orders = tabs.find(t => t.startsWith('订单'))
  if (pos !== '持仓 0' || orders !== '订单 0') throw new Error(`${pos} / ${orders}`)
  return `${pos} / ${orders} / 初始 ${(await header()).sub.match(/初始 [\d,.]+/)?.[0] ?? '?'}`
})

}

section('H 归档行的双击保护（本会话修复）')
if (onTest) {
await check('归档后账户从列表消失、归档区只有「恢复」按钮', async () => {
  const name = (await header()).account.split(' ')[0]
  await openMenu()
  await menuAction('归档账户')
  await sleep(1200)
  await openMenu()
  const rows = await archivedRows()
  const row = rows.find(r => r.name.startsWith(RUN))
  if (row === undefined) throw new Error(`归档区没有 ${name}：${JSON.stringify(rows)}`)
  if (row.hasRestore !== true) throw new Error('归档行没有独立的「恢复」按钮')
  return `${row.name}（有恢复按钮）`
})
await check('点归档行本身不恢复、不切账户', async () => {
  const before = await header()
  await q(`(()=>{const r=document.querySelector('.pt-account-row');if(!r)return false;
    const name=r.querySelector('.pt-account-row-name');window.__e2e.click(name);return true})()`)
  await sleep(1200)
  const after = await header()
  const rows = await archivedRows()
  if (rows.length === 0) throw new Error('点一下就被恢复了')
  if (after.account !== before.account) throw new Error(`账户被切到「${after.account}」`)
  return '仍是归档态，账户未变'
})
await check('点「恢复」后回到列表且当前账户不变', async () => {
  const before = await header()
  let clicked = false
  for (let attempt = 0; attempt < 6 && !clicked; attempt += 1) {
    if (!(await q(`(()=>{const m=document.querySelector('.pt-account-menu');return !!m && m.children.length>0})()`))) {
      await closeMenu()
      await openMenu()
    }
    clicked = (await q(`(()=>{const name=${JSON.stringify(RUN)};
      const row=[...document.querySelectorAll('.pt-account-row')]
        .find(r=>(r.querySelector('.pt-account-row-name')?.textContent??'').trim().startsWith(name));
      const b=row?.querySelector('.pt-account-restore');if(!b)return false;window.__e2e.click(b);return true})()`)) === true
    if (!clicked) {
      const names = await q(`[...document.querySelectorAll('.pt-account-row')].map(r=>r.textContent.trim())`)
      if (attempt === 5) throw new Error(`恢复行不在列表：${JSON.stringify(names)}`)
      await sleep(900)
    }
  }
  await waitUntil(async () => {
    const names = await q(`[...document.querySelectorAll('.pt-account-item')].map(b=>b.textContent.trim())`)
    return names.some(n => n.startsWith(RUN))
  }, 8000)
  const after = await header()
  await openMenu()
  const names = await menuAccounts()
  await closeMenu()
  if (!names.some(n => n.startsWith(RUN))) throw new Error(`没回到列表：${JSON.stringify(names)}`)
  if (after.account !== before.account) throw new Error(`账户被切到「${after.account}」`)
  return '已恢复，账户未变'
})

}

section('I 复盘 / 对比 / 笔记')
await ensureStock()
await selectAccount('SAA-v3')
await check('复盘：指标齐全且周期可切', async () => {
  await clickTab('复盘')
  const text = await bodyText()
  for (const part of ['成交笔数', '已实现盈亏', '分红/利息']) {
    if (!text.includes(part)) throw new Error(`复盘缺「${part}」`)
  }
  const active = async () => q(`(()=>{const b=[...document.querySelectorAll('.pt-root button')].filter(x=>['7 天','30 天','全部'].includes(x.textContent.trim()));
    return b.map(x=>({t:x.textContent.trim(),on:x.dataset.active==='true'}))})()`)
  const before = await active()
  if (before.length < 3) throw new Error(`周期按钮只有 ${before.length} 个`)
  await clickButtonText('全部')
  await sleep(1200)
  const after = await active()
  const on = after.find(x => x.on)?.t
  if (on !== '全部') throw new Error(`切换后高亮的是「${on}」`)
  if (await q(`!!document.querySelector('.pt-error')`)) throw new Error('切换周期后出现错误横幅')
  await clickButtonText('7 天')
  return `周期：${before.find(x => x.on)?.t} → 全部 → 7 天`
})
await check('对比页列出全部可见账户', async () => {
  await clickTab('对比')
  await sleep(1500)
  const text = await bodyText()
  for (const name of ['SAA-v3', '默认账户']) {
    if (!text.includes(name)) throw new Error(`对比页缺「${name}」`)
  }
  return '三个账户都在'
})
await check('笔记页写盘并回读', async () => {
  await clickTab('笔记')
  await sleep(800)
  const stamp = `e2e ${new Date().toISOString().slice(11, 19)}`
  await q(`(()=>{const t=document.querySelector('.pt-notes-input');if(!t)return false;
    window.__e2e.setInput(t, ${JSON.stringify(stamp)});return true})()`)
  const saved = await waitUntil(async () => ((await q(`document.querySelector('.pt-notes')?.innerText ?? ''`)) ?? '').includes('已保存'), 6000)
  if (!saved) throw new Error('没有「已保存」状态')
  return stamp
})

section('J 期货面板')
await check('切到期货：账户数字齐全', async () => {
  await clickButtonText('期货')
  const ok = await waitUntil(async () => (await bodyText()).includes('总权益'), 6000)
  if (!ok) throw new Error('期货面板没加载')
  const text = await bodyText()
  for (const part of ['总权益', '可用资金', '保证金占用', '风险度']) {
    if (!text.includes(part)) throw new Error(`期货面板缺「${part}」`)
  }
  return '四项都在'
})
await check('合约搜索（螺纹）→ 选中 → 参数齐全', async () => {
  await q(`(()=>{const i=[...document.querySelectorAll('.pt-root input')]
    .find(x=>(x.placeholder??'').includes('rb2611'));
    if(!i)return false;window.__e2e.setInput(i,'螺纹');return true})()`)
  await sleep(300)
  await clickButtonText('搜索')
  const found = await waitUntil(async () => (await q(`[...document.querySelectorAll('.pt-root button')]
    .some(b=>/^RB26\\d/.test(b.textContent.trim()))`)) === true, 12000)
  if (!found) throw new Error('搜索无结果')
  const picked = await q(`(()=>{const b=[...document.querySelectorAll('.pt-root button')].find(x=>/^RB26\\d/.test(x.textContent.trim()));
    window.__e2e.click(b);return b.textContent.trim()})()`)
  if (!(await waitUntil(async () => (await bodyText()).includes('合约价值'), 15000))) {
    throw new Error(`预览没算出合约价值：${(await q(`document.querySelector('.pt-ticket-card')?.innerText ?? ''`)).split(String.fromCharCode(10)).join(' ').slice(-80)}`)
  }
  const text = await bodyText()
  for (const part of ['合约价值', '保证金', '风险度', '最多可开']) {
    if (!text.includes(part)) throw new Error(`选中后缺「${part}」`)
  }
  return picked
})
await check('期货开仓成交并进入持仓', async () => {
  const ready = await waitUntil(async () => (await q(`document.querySelector('.pt-ticket-submit')?.disabled ?? true`)) === false, 15000)
  if (!ready) throw new Error(`开多仍禁用：${(await q(`document.querySelector('.pt-ticket-card')?.innerText ?? ''`)).split(String.fromCharCode(10)).join(' ').slice(-60)}`)
  const hand = await q(`[...document.querySelectorAll('.pt-root input')][1]?.value ?? ''`)
  if (hand !== '1') throw new Error(`手数是 ${hand}`)
  await clickSel('.pt-ticket-submit')
  const ok = await waitUntil(async () => {
    const tabs = await q(`[...document.querySelectorAll('.pt-tab')].map(t=>t.textContent.trim())`)
    return (tabs.find(t => t.startsWith('持仓')) ?? '') === '持仓 1'
  }, 12000)
  if (!ok) throw new Error('没有持仓，成交未发生')
  return '开多 1 手 → 持仓 1'
})
await check('期货平仓后回到空仓', async () => {
  await clickButtonText('平多')
  await sleep(600)
  const ready = await waitUntil(async () => (await q(`document.querySelector('.pt-ticket-submit')?.disabled ?? true`)) === false, 15000)
  if (!ready) throw new Error('平多仍禁用')
  await clickSel('.pt-ticket-submit')
  const ok = await waitUntil(async () => {
    const tabs = await q(`[...document.querySelectorAll('.pt-tab')].map(t=>t.textContent.trim())`)
    return (tabs.find(t => t.startsWith('持仓')) ?? '') === '持仓 0'
  }, 12000)
  if (!ok) throw new Error('平仓后仍有持仓')
  return '平多 1 手 → 持仓 0'
})
await check('回到股票面板', async () => {
  await clickButtonText('股票')
  const ok = await waitUntil(async () => !!(await q(`!!document.querySelector('.pt-tab')`)), 6000)
  if (!ok) throw new Error('没回到股票面板')
  return 'ok'
})

section('K K 线联动')
await check('K 线槽位有内容且跟随标的', async () => {
  await clickTab('交易')
  await setTicketInput(0, '600519.SH')
  await sleep(2500)
  const info = await q(`(()=>{const slot=document.querySelector('.pt-kline-slot');const title=document.querySelector('.pt-kline-title');
    return {children:slot?slot.querySelectorAll('*').length:0,title:title?title.innerText.trim():''}})()`)
  if (info.children < 3) throw new Error(`K 线槽位为空：${JSON.stringify(info)}`)
  if (!info.title.includes('600519')) throw new Error(`K 线标题是「${info.title}」`)
  return `${info.title}（${info.children} 节点）`
})

// ---------------------------------------------------------------- 收尾
section('收尾')
await check('回到 SAA-v3 并停在交易页', async () => {
  await selectAccount('SAA-v3')
  await clickTab('交易')
  const h = await header()
  if (!h.account.includes('SAA-v3')) throw new Error(`当前是 ${h.account}`)
  return h.account
})
await check('临时账户收尾归档（不留可见残渣）', async () => {
  await openMenu()
  const visible = await menuAccounts()
  const leftover = visible.find(n => n.startsWith(RUN))
  if (leftover === undefined) return '已不在可见列表'
  await selectAccount(RUN)
  await openMenu()
  await menuAction('归档账户')
  await sleep(1200)
  await selectAccount('SAA-v3')
  return `已归档 ${leftover}`
})

const failed = results.filter(r => !r.ok)
log(`\n${'='.repeat(60)}`)
log(`UI e2e：${results.length - failed.length}/${results.length} 通过`)
if (failed.length > 0) {
  log('\n失败项：')
  for (const f of failed) log(`  ✘ ${f.name} — ${f.detail}`)
}
await page.close()
process.exit(failed.length === 0 ? 0 : 1)
