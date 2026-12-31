/* 47 · futures board — futures holdings rail + curated visualization feed. */
    const PaperFuturesBoard = (() => {
      const PF_PALETTE = ['#cf5623', '#2f6f8f', '#b8862f', '#2f8b6b', '#7a5bbf', '#c0557a', '#577f5a', '#8a6d3b']
      const PF_STORE_PREFIX = 'ft-paper-trading.futures-board.v1.'
      const PF_DEFAULT_LEFT = []
      const PF_DEFAULT_RIGHT = ['equity-risk', 'exposure', 'contribution-waterfall', 'return-calendar']
      const PF_DEFAULT_SPLIT = 0.6
      const PF_SPLIT_MIN = 0.40, PF_SPLIT_MAX = 0.68
      const pfEsc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
      const pfPct = (v, d = 2) => isFiniteNumber(v) ? `${(v * 100).toFixed(d)}%` : '—'
      const pfSignedPct = (v, d = 2) => isFiniteNumber(v) ? `${v > 0 ? '+' : ''}${(v * 100).toFixed(d)}%` : '—'
      const pfMoney = (v, d = 2) => isFiniteNumber(v) ? Number(v).toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d }) : '—'
      const pfCents = (c, d = 2) => isFiniteNumber(c) ? pfMoney(c / 100, d) : '—'
      const pfSignedCents = (c, d = 2) => !isFiniteNumber(c) ? '—' : `${c > 0 ? '+' : ''}${pfCents(c, d)}`
      const pfSignedYuan = (v, d = 2) => !isFiniteNumber(v) ? '—' : `${v > 0 ? '+' : ''}${pfMoney(v, d)}`
      const pfWan = c => Math.abs(c) >= 1000000 ? `${(c / 1000000).toFixed(2)}万` : pfCents(c, 0)
      const pfPrice = (v, d = 2) => isFiniteNumber(v) ? Number(v).toLocaleString('zh-CN', { maximumFractionDigits: d, minimumFractionDigits: 0 }) : '—'
      const pfToneColor = v => !isFiniteNumber(v) ? '#667085' : v > 0 ? '#b23b2e' : v < 0 ? '#2f6b47' : '#667085'
      const pfToneClass = v => !isFiniteNumber(v) ? '' : v > 0 ? 'pt-up' : v < 0 ? 'pt-down' : ''
      const pfTip = (titleHtml, rows, note = '') => `<div class="pb-tip-title">${titleHtml}</div>${rows.map(r => `<div class="pb-tip-row"><span>${r[0]}</span><b${r[2] ? ` class="${r[2]}"` : ''}>${r[1]}</b></div>`).join('')}${note ? `<div class="pb-tip-note">${note}</div>` : ''}`
      const pfTipRow = (label, value, tone = '') => [label, value, tone]
      const pfSep = '<div class="pb-tip-sep"></div>'
      const pfSub = text => `<div class="pb-tip-sub">${text}</div>`
      const pfChips = items => `<div class="pb-chips">${items.map(it => `<span class="pb-chip">${it[0]} <b${it[2] ? ` style="color:${it[2]}"` : ''}>${it[1]}</b></span>`).join('')}</div>`
      const pfLegend = items => `<div class="pb-legend">${items.map(it => `<span class="pb-legend-item"><i style="background:${it[1]}"></i>${it[0]}</span>`).join('')}</div>`
      const pfEmpty = text => `<div class="pb-chart-empty">${pfEsc(text)}</div>`

      function pfHoldingsHtml(b) {
        const hs = [...b.holdings].sort((a, c) => c.marginCents - a.marginCents)
        const rows = hs.map(h => {
          const name = h.name ?? h.symbol, dir = h.side === 'long' ? '多' : '空'
          let tip = pfTip(`${pfEsc(name)}<span class="pb-tip-code">${pfEsc(h.symbol)}</span>`, [
            pfTipRow('方向 / 手数', `${dir} · ${h.qty} 手（今开 ${h.todayQty}）`),
            pfTipRow('建仓均价', `¥${pfPrice(h.avgPrice, 2)}`),
            pfTipRow('最新价', h.lastPrice !== undefined ? `¥${pfPrice(h.lastPrice, 2)}` : '暂无估值'),
            pfTipRow('名义市值', `¥${pfWan(h.notionalCents)}`),
            pfTipRow('占用保证金', `¥${pfWan(h.marginCents)}（保证金率 ${h.marginRate !== undefined ? pfPct(h.marginRate, 0) : '—'}）`),
            pfTipRow('保证金 / 权益', pfPct(h.weightPct)),
            pfTipRow('价格变动收益率', pfSignedPct(h.priceReturnPct), pfToneClass(h.priceReturnPct)),
            pfTipRow('保证金收益率', pfSignedPct(h.marginReturnPct), pfToneClass(h.marginReturnPct)),
            pfTipRow('浮动盈亏', `¥${pfSignedCents(h.unrealizedPnlCents, 0)}`, pfToneClass(h.unrealizedPnlCents)),
            pfTipRow('持有自然日', h.openedAt ? `${h.holdingDays} 天` : '—'),
            ...(h.deListDate ? [pfTipRow('最后交易日', h.deListDate)] : []),
          ], '保证金收益率 = 浮动盈亏 ÷ 占用保证金（杠杆放大后的收益）；价格收益率已按多空方向调整。权重 = 占用保证金 ÷ 当前权益。')
          return `<tr tabindex="0" data-tip="${pfEsc(tip)}">
            <td class="pb-h-name"><div class="pb-hold-name"><span class="pf-dir ${h.side}">${dir}</span>${pfEsc(name)}</div><div class="pb-hold-code">${pfEsc(h.symbol)}</div></td>
            <td class="pb-num"><div class="pb-hold-val">${h.qty} <span class="pb-unit">手</span></div><div class="pb-hold-sub">今开 ${h.todayQty}</div></td>
            <td class="pb-num"><div class="pb-hold-val pb-hold-cost">${pfPrice(h.avgPrice)}</div><div class="pb-hold-val pb-hold-price">${pfPrice(h.lastPrice)}</div></td>
            <td class="pb-num"><div class="pb-hold-val">¥${pfCents(h.notionalCents)}</div></td>
            <td class="pb-num"><div class="pb-hold-val">¥${pfCents(h.marginCents)}</div></td>
            <td class="pb-num"><div class="pb-hold-val pb-hold-weight">${pfPct(h.weightPct)}</div></td>
            <td class="pb-num"><div class="pb-hold-val ${pfToneClass(h.unrealizedPnlCents)}">${pfSignedCents(h.unrealizedPnlCents)}</div><div class="pb-hold-sub ${pfToneClass(h.marginReturnPct)}">${pfSignedPct(h.marginReturnPct)}</div></td>
          </tr>`
        }).join('')
        const longs = hs.filter(h => h.side === 'long').length, shorts = hs.length - longs
        return `<div class="pt-card pb-hold-card">
          <div class="pb-hold-head"><div><div class="pb-hold-title">期货持仓列表</div><div class="pb-hold-sub">按占用保证金从高到低排序 · 多空分开显示</div></div><span class="pb-hold-count">${hs.length} 个方向</span></div>
          <div class="pt-table-wrap pb-hold-wrap"><table class="pt-table pb-hold-table pf-hold-table">
            <thead><tr><th>合约</th><th class="pb-num">手数 / 今开</th><th class="pb-num">均价 / 现价</th><th class="pb-num">名义市值</th><th class="pb-num">保证金</th><th class="pb-num">风险权重</th><th class="pb-num">浮动盈亏 / 保证金收益率</th></tr></thead>
            <tbody>${rows || `<tr><td colspan="7" class="pb-chart-empty">暂无持仓</td></tr>`}</tbody>
          </table></div>
          <div class="pb-hold-foot"><span>保证金占用 <b>${pfPct(b.marginPct)}</b></span><span>多头 <b>${longs}</b> · 空头 <b>${shorts}</b></span><span>名义杠杆 <b>${b.equityCents > 0 ? ((b.longNotionalCents + b.shortNotionalCents) / b.equityCents).toFixed(2) : '0.00'}×</b></span></div>
          <div class="pb-note pb-hold-note">风险权重 = 占用保证金 ÷ 权益 · 保证金收益率 = 浮动盈亏 ÷ 占用保证金 · 悬停或聚焦行看完整拆解。多空分开统计，不净额合并。</div>
        </div>`
      }

      function pfRenderEquityRisk(b, narrow) {
        const s = b.series || []
        if (!s.length) return pfEmpty('暂无权益数据')
        const W = narrow ? 520 : 620, H = 390, L = 46, R = 54, T = 26, mainH = 128, dTop = 190, dH = 48, riskTop = 264, riskH = 86, pw = W - L - R, n = s.length
        const x = i => n <= 1 ? L + pw / 2 : L + i / (n - 1) * pw
        let out = ''
        const rets = s.map(p => p.totalReturn); let lo = Math.min(...rets, 0), hi = Math.max(...rets, 0); const pad = Math.max(0.005, (hi - lo) * 0.14); lo -= pad; hi += pad; const y = v => T + (hi - v) / (hi - lo) * mainH
        out += `<text x="${L}" y="14" font-size="10.5" fill="#667085">累计收益 · 时间加权</text>`
        for (const v of [hi, 0, lo]) { const yy = y(v); out += `<line x1="${L}" y1="${yy.toFixed(1)}" x2="${W - R}" y2="${yy.toFixed(1)}" stroke="${v === 0 ? '#cfd8e3' : '#e4e8ef'}" ${v === 0 ? 'stroke-dasharray="4 4"' : ''}/><text x="${L - 8}" y="${(yy + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#8a95a6">${pfSignedPct(v, 1)}</text>` }
        const pts = s.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.totalReturn).toFixed(1)}`).join(' ')
        out += `<defs><linearGradient id="pfEq" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#cf5623" stop-opacity=".24"/><stop offset="1" stop-color="#cf5623" stop-opacity=".02"/></linearGradient></defs><path d="${pts} L${x(n - 1).toFixed(1)},${y(0).toFixed(1)} L${L},${y(0).toFixed(1)} Z" fill="url(#pfEq)"/><path d="${pts}" fill="none" stroke="#cf5623" stroke-width="2.1" stroke-linejoin="round"/>`
        const last = s[n - 1]; out += `<circle cx="${x(n - 1).toFixed(1)}" cy="${y(last.totalReturn).toFixed(1)}" r="3.5" fill="#cf5623" stroke="#fff" stroke-width="1.2"/><text x="${W - R + 8}" y="${(y(last.totalReturn) + 3.5).toFixed(1)}" font-size="10.5" font-weight="650" fill="#b23b2e">${pfSignedPct(last.totalReturn)}</text>`
        const ddMax = Math.max(...s.map(p => p.drawdown), 0.001), yd = d => dTop + d / ddMax * dH
        out += `<text x="${L}" y="176" font-size="10.5" fill="#667085">回撤水下图 · 最大回撤 ${pfPct(b.maxDrawdownPct)}</text><line x1="${L}" y1="${dTop}" x2="${W - R}" y2="${dTop}" stroke="#cfd8e3"/>`
        const dpts = s.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${yd(p.drawdown).toFixed(1)}`).join(' ')
        out += `<path d="${dpts} L${x(n - 1).toFixed(1)},${dTop} L${L},${dTop} Z" fill="rgba(47,107,71,.23)"/><path d="${dpts}" fill="none" stroke="#2f6b47" stroke-width="1.35"/><text x="${W - R + 8}" y="${dTop + dH / 2 + 3}" font-size="9.5" fill="#2f6b47">-${pfPct(b.maxDrawdownPct)}</text>`
        const riskMaxDomain = Math.max(1, Math.ceil(Math.max(...s.map(p => p.riskRatio)) * 5) / 5); const yr = v => riskTop + (riskMaxDomain - v) / riskMaxDomain * riskH
        out += `<text x="${L}" y="250" font-size="10.5" fill="#667085">风险度 = 占用保证金 ÷ 权益</text>`
        for (const v of [0, riskMaxDomain / 2, riskMaxDomain]) { const yy = yr(v); out += `<line x1="${L}" y1="${yy.toFixed(1)}" x2="${W - R}" y2="${yy.toFixed(1)}" stroke="#e4e8ef" ${v === 0 ? '' : 'stroke-dasharray="3 4"'}/><text x="${L - 8}" y="${(yy + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#8a95a6">${Math.round(v * 100)}%</text>` }
        const warn = b.riskThresholds?.warnRiskRatio ?? 0.8, liq = b.riskThresholds?.liquidateRiskRatio ?? 1
        for (const [v, label, col] of [[warn, `预警 ${pfPct(warn, 0)}`, '#b8862f'], [liq, `强平 ${pfPct(liq, 0)}`, '#b23b2e']]) { if (v <= riskMaxDomain) { const yy = yr(v); out += `<line x1="${L}" y1="${yy.toFixed(1)}" x2="${W - R}" y2="${yy.toFixed(1)}" stroke="${col}" stroke-width="1.2" stroke-dasharray="5 3" opacity=".75"/><text x="${L + 4}" y="${(yy - 4).toFixed(1)}" font-size="9" font-weight="600" fill="${col}">${label}</text>` } }
        const rpts = s.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${yr(p.riskRatio).toFixed(1)}`).join(' ')
        out += `<path d="${rpts} L${x(n - 1).toFixed(1)},${yr(0).toFixed(1)} L${L},${yr(0).toFixed(1)} Z" fill="rgba(47,111,143,.10)"/><path d="${rpts}" fill="none" stroke="#b8862f" stroke-width="1.9" stroke-linejoin="round"/>`
        const peakIdx = s.reduce((best, p, i) => p.riskRatio > s[best].riskRatio ? i : best, 0)
        out += `<circle cx="${x(peakIdx).toFixed(1)}" cy="${yr(s[peakIdx].riskRatio).toFixed(1)}" r="3" fill="#b8862f" stroke="#fff" stroke-width="1.1"/><text x="${x(peakIdx).toFixed(1)}" y="${(yr(s[peakIdx].riskRatio) - 7).toFixed(1)}" text-anchor="middle" font-size="9.2" font-weight="600" fill="#7a5a20">峰值 ${pfPct(s[peakIdx].riskRatio, 1)}</text>`
        out += `<circle cx="${x(n - 1).toFixed(1)}" cy="${yr(last.riskRatio).toFixed(1)}" r="3" fill="#b8862f" stroke="#fff" stroke-width="1.1"/><text x="${W - R + 8}" y="${(yr(last.riskRatio) + 3).toFixed(1)}" font-size="9.5" fill="#7a5a20">${pfPct(last.riskRatio, 1)}</text>`
        const mid = s[Math.floor((n - 1) / 2)]; out += `<text x="${L}" y="${H - 9}" font-size="9.5" fill="#8a95a6">${s[0].date.slice(5)}</text><text x="${x(Math.floor((n - 1) / 2)).toFixed(1)}" y="${H - 9}" text-anchor="middle" font-size="9.5" fill="#8a95a6">${mid.date.slice(5)}</text><text x="${W - R}" y="${H - 9}" text-anchor="end" font-size="9.5" fill="#8a95a6">${last.date.slice(5)}</text>`
        const hits = s.map((p, i) => {
          const left = i === 0 ? L : (x(i - 1) + x(i)) / 2, right = i === n - 1 ? W - R : (x(i) + x(i + 1)) / 2
          const tip = pfTip(`${p.date} · 组合`, [pfTipRow('累计收益', pfSignedPct(p.totalReturn), pfToneClass(p.totalReturn)), pfTipRow('当日收益', isFiniteNumber(p.dailyReturn) ? pfSignedPct(p.dailyReturn) : '—', pfToneClass(p.dailyReturn)), pfTipRow('当日回撤', pfPct(p.drawdown)), pfTipRow('风险度', pfPct(p.riskRatio)), pfTipRow('权益', `¥${pfCents(p.equityCents)}`)], '时间加权收益剔除出入金；风险度 = 占用保证金 ÷ 权益；回撤相对历史最高增长指数。')
          return `<rect class="pb-hit" x="${left.toFixed(1)}" y="${T}" width="${Math.max(1, right - left).toFixed(1)}" height="${riskTop + riskH - T}" fill="transparent" pointer-events="all" data-tip="${pfEsc(tip)}" data-cross-x="${x(i).toFixed(1)}"/>`
        }).join('')
        return `<div class="pb-hover-chart" data-pb-cross="pf-equity"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="权益回撤与风险度曲线">${out}<line class="pb-crosshair" x1="-10" y1="${T}" x2="-10" y2="${riskTop + riskH}"/>${hits}</svg></div>` + pfLegend([['组合权益', '#cf5623'], ['回撤水下', '#2f6b47'], ['风险度（同图独立刻度）', '#b8862f']]) + pfChips([['期末权益', `¥${pfCents(b.equityCents, 0)}`], ['成立以来', pfSignedPct(b.totalReturnPct), pfToneColor(b.totalReturnPct)], ['最大回撤', pfPct(b.maxDrawdownPct), '#2f6b47'], ['当前风险度', pfPct(b.riskRatio, 1), '#8a5a12'], ['峰值风险度', pfPct(Math.max(...s.map(p => p.riskRatio)), 1), '#8a5a12']]) + `<div class="pb-note">权益曲线为时间加权收益（剔除出入金）；回撤相对历史高点；风险度下方面板使用 0–${Math.round(riskMaxDomain * 100)}% 独立刻度，虚线为账户当前预警/强平阈值。悬停或聚焦可看逐日明细。</div>`
      }

      function pfRenderExposure(b, narrow) {
        const s = b.series || []
        if (!s.length) return pfEmpty('暂无敞口数据')
        const W = narrow ? 520 : 620, H = 270, L = 48, R = 50, T = 26, B = 38, pw = W - L - R, ph = H - T - B, n = s.length, x = i => n <= 1 ? L + pw / 2 : L + i / (n - 1) * pw
        const maxV = Math.max(...s.map(p => Math.max(p.longExposurePct, p.shortExposurePct, Math.abs(p.netExposurePct))), 0.5); const yMax = Math.ceil(maxV * 1.16 * 2) / 2; const y = v => T + (yMax - v) / (2 * yMax) * ph; const zero = y(0); let out = ''
        for (const v of [yMax, yMax / 2, 0, -yMax / 2, -yMax]) { const yy = y(v); out += `<line x1="${L}" y1="${yy.toFixed(1)}" x2="${W - R}" y2="${yy.toFixed(1)}" stroke="${v === 0 ? '#cfd8e3' : '#e4e8ef'}" ${v === 0 ? '' : 'stroke-dasharray="3 4"'}/><text x="${L - 8}" y="${(yy + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#8a95a6">${v === 0 ? '0' : `${v > 0 ? '+' : ''}${v.toFixed(1)}×`}</text>` }
        const pathFor = (getter, negate = false) => s.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(negate ? -getter(p) : getter(p)).toFixed(1)}`).join(' ')
        const longPts = pathFor(p => p.longExposurePct), shortPts = pathFor(p => p.shortExposurePct, true), netPts = pathFor(p => p.netExposurePct)
        out += `<path d="${longPts} L${x(n - 1).toFixed(1)},${zero.toFixed(1)} L${L},${zero.toFixed(1)} Z" fill="rgba(207,86,35,.20)"/><path d="${longPts}" fill="none" stroke="#cf5623" stroke-width="1.9"/>`
        out += `<path d="${shortPts} L${x(n - 1).toFixed(1)},${zero.toFixed(1)} L${L},${zero.toFixed(1)} Z" fill="rgba(47,111,143,.18)"/><path d="${shortPts}" fill="none" stroke="#2f6f8f" stroke-width="1.9"/>`
        out += `<path d="${netPts}" fill="none" stroke="#273449" stroke-width="2.3" stroke-linejoin="round"/>`
        const last = s[n - 1]; for (const [v, col] of [[last.longExposurePct, '#cf5623'], [-last.shortExposurePct, '#2f6f8f'], [last.netExposurePct, '#273449']]) out += `<circle cx="${x(n - 1).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3" fill="${col}" stroke="#fff" stroke-width="1.1"/>`
        out += `<text x="${W - R + 7}" y="${(y(last.longExposurePct) + 3).toFixed(1)}" font-size="9.5" fill="#a8491c">${last.longExposurePct.toFixed(2)}×</text><text x="${W - R + 7}" y="${(y(-last.shortExposurePct) + 3).toFixed(1)}" font-size="9.5" fill="#2f6f8f">${last.shortExposurePct.toFixed(2)}×</text><text x="${W - R + 7}" y="${(y(last.netExposurePct) + 3).toFixed(1)}" font-size="9.5" fill="#273449">${last.netExposurePct > 0 ? '+' : ''}${last.netExposurePct.toFixed(2)}×</text>`
        out += `<text x="${L}" y="14" font-size="10.5" fill="#667085">名义敞口 ÷ 账户权益（倍）</text><text x="${L}" y="${H - 1}" font-size="9.5" fill="#8a95a6">${s[0].date.slice(5)}</text><text x="${x(Math.floor((n - 1) / 2)).toFixed(1)}" y="${H - 1}" text-anchor="middle" font-size="9.5" fill="#8a95a6">${s[Math.floor((n - 1) / 2)].date.slice(5)}</text><text x="${W - R}" y="${H - 1}" text-anchor="end" font-size="9.5" fill="#8a95a6">${last.date.slice(5)}</text>`
        const hits = s.map((p, i) => { const left = i === 0 ? L : (x(i - 1) + x(i)) / 2, right = i === n - 1 ? W - R : (x(i) + x(i + 1)) / 2; const tip = pfTip(`${p.date} · 多空敞口`, [pfTipRow('多头敞口', `${p.longExposurePct.toFixed(2)}×`), pfTipRow('空头敞口', `${p.shortExposurePct.toFixed(2)}×`), pfTipRow('总敞口', `${(p.grossNotionalCents / p.equityCents).toFixed(2)}×`), pfTipRow('净敞口', `${p.netExposurePct > 0 ? '+' : ''}${p.netExposurePct.toFixed(2)}×`, p.netExposurePct > 0 ? 'pt-up' : p.netExposurePct < 0 ? 'pt-down' : ''), pfTipRow('权益', `¥${pfCents(p.equityCents)}`)], '空头画在零轴下方；总敞口 = 多头 + 空头；净敞口 = 多头 − 空头。名义市值按价格×乘数×手数计算，不等于保证金占用。'); return `<rect class="pb-hit" x="${left.toFixed(1)}" y="${T}" width="${Math.max(1, right - left).toFixed(1)}" height="${ph}" fill="transparent" pointer-events="all" data-tip="${pfEsc(tip)}" data-cross-x="${x(i).toFixed(1)}"/>` }).join('')
        const eq = b.equityCents || 1; const gross = (b.longNotionalCents + b.shortNotionalCents) / eq, net = (b.longNotionalCents - b.shortNotionalCents) / eq
        return `<div class="pb-hover-chart" data-pb-cross="pf-exposure"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="多空敞口与净敞口">${out}<line class="pb-crosshair" x1="-10" y1="${T}" x2="-10" y2="${T + ph}"/>${hits}</svg></div>` + pfLegend([['多头敞口（上方）', '#cf5623'], ['空头敞口（下方，向下画）', '#2f6f8f'], ['净敞口 = 多头 − 空头', '#273449']]) + pfChips([['总敞口', `${gross.toFixed(2)}×`], ['净敞口', `${net > 0 ? '+' : ''}${net.toFixed(2)}×`, net >= 0 ? '#b23b2e' : '#2f6b47'], ['多头', `${(b.longNotionalCents / eq).toFixed(2)}×`], ['空头', `${(b.shortNotionalCents / eq).toFixed(2)}×`]]) + `<div class="pb-note">空头刻意画在零轴下方。这里看的是名义市值相对权益的方向与规模，不是保证金占用率；即使净敞口接近 0，只要总敞口大，多空两腿的相对波动仍会放大盈亏。</div>`
      }

      function pfRenderWaterfall(b, narrow) {
        const attr = b.attribution || { items: [], otherCents: 0 }
        if (attr.items.length === 0 && Math.abs(attr.otherCents) < 0.5) return pfEmpty('暂无成交与持仓贡献')
        const maxBars = narrow ? 7 : 8
        let items = attr.items.map(it => ({ name: (it.name ?? it.symbol) + (it.side === 'long' ? ' · 多' : ' · 空'), symbol: it.symbol, value: it.pnlCents / 100, raw: it }))
        let residual = attr.otherCents / 100
        if (items.length > maxBars) { residual += items.slice(maxBars).reduce((sum, it) => sum + it.value, 0); items = items.slice(0, maxBars) }
        if (Math.abs(residual) >= 0.005) items.push({ name: '其他', symbol: '其他', value: residual, raw: null })
        let cum = 0; const bars = items.map(p => { const before = cum; cum += p.value; return { ...p, before, after: cum, delta: p.value } })
        const total = b.pnlCents / 100
        const W = narrow ? 520 : 620, H = narrow ? 264 : 280, L = 48, R = narrow ? 16 : 22, T = 30, B = narrow ? 54 : 60, pw = W - L - R, ph = H - T - B
        const vals = bars.flatMap(x => [x.before, x.after, 0]).concat([total, 0]); let lo = Math.min(...vals), hi = Math.max(...vals); const pad = Math.max(1, (hi - lo) * 0.16); lo -= pad; hi += pad; const y = v => T + (hi - v) / (hi - lo) * ph; const zeroY = y(0); const step = pw / (bars.length + 1); const bw = Math.min(42, step * 0.56); const axisFont = narrow ? 8.6 : 9.4
        let out = `<line x1="${L}" y1="${zeroY.toFixed(1)}" x2="${W - R}" y2="${zeroY.toFixed(1)}" stroke="#cfd8e3"/>`
        for (const t of [lo, 0, hi]) out += `<text x="${L - 8}" y="${(y(t) + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#8a95a6">${pfSignedYuan(t, 0)}</text>`
        let prevAfter = null
        bars.forEach((bar, i) => {
          const cx = L + step * (i + 0.5), x = cx - bw / 2, topVal = Math.max(bar.before, bar.after), bottomVal = Math.min(bar.before, bar.after), yTop = y(topVal), yBottom = y(bottomVal), h = Math.max(1.2, Math.abs(yBottom - yTop))
          if (prevAfter !== null) out += `<line x1="${(L + step * (i - 0.5) + bw / 2).toFixed(1)}" y1="${y(prevAfter).toFixed(1)}" x2="${x.toFixed(1)}" y2="${y(prevAfter).toFixed(1)}" stroke="#cfd8e3" stroke-dasharray="3 3"/>`
          const col = bar.delta > 0 ? '#cf5623' : bar.delta < 0 ? '#2f6b47' : '#8a95a6'; const raw = bar.raw
          const rows = raw ? [pfTipRow('平仓已实现（费用前）', `¥${pfSignedCents(raw.realizedPnlCents, 0)}`, pfToneClass(raw.realizedPnlCents)), pfTipRow('当前浮动盈亏', `¥${pfSignedCents(raw.unrealizedPnlCents, 0)}`, pfToneClass(raw.unrealizedPnlCents)), pfTipRow('交易费用', `¥${pfCents(raw.feesCents, 2)}`, 'pt-down'), pfSep, pfTipRow('净贡献', `¥${pfSignedYuan(bar.delta, 0)}`, pfToneClass(bar.delta)), pfTipRow('状态', raw.closed ? '已清仓（保留历史盈亏）' : '当前持有')] : [pfTipRow('净贡献', `¥${pfSignedYuan(bar.delta, 0)}`, pfToneClass(bar.delta)), pfTipRow('说明', '未展开的较小贡献与残差合并')]
          const tip = pfTip(`${pfEsc(raw?.name ?? bar.name)}${raw ? `<span class="pb-tip-code">${pfEsc(raw.symbol)}</span>` : ''}`, rows, raw ? '逐合约贡献 = 该合约该方向的平仓已实现 + 当前浮动盈亏 − 全部相关手续费；多空方向分开归因，不含其他合约。' : '')
          out += `<g data-tip="${pfEsc(tip)}"><rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="5" fill="${col}" fill-opacity=".86"/></g>`
          const labelY = bar.delta >= 0 ? yTop - 7 : yBottom + 15; out += `<text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" font-size="${narrow ? 9.3 : 10.1}" font-weight="650" fill="${col}">${pfSignedYuan(bar.delta, 0)}</text><text x="${cx.toFixed(1)}" y="${H - 12}" text-anchor="middle" font-size="${axisFont}" fill="#667085">${pfEsc(bar.name)}</text>`; prevAfter = bar.after
        })
        const totalBw = Math.min(bw * 1.18, step * 0.78), cx = L + step * (bars.length + 0.5), x = cx - totalBw / 2, totalColor = total > 0 ? '#b23b2e' : total < 0 ? '#2f6b47' : '#8a95a6', yTotal = y(total), hTotal = Math.max(1.2, Math.abs(yTotal - zeroY))
        out += `<line x1="${(L + step * (bars.length - 0.5) + bw / 2).toFixed(1)}" y1="${y(prevAfter ?? 0).toFixed(1)}" x2="${x.toFixed(1)}" y2="${y(prevAfter ?? 0).toFixed(1)}" stroke="#cfd8e3" stroke-dasharray="3 3"/><g data-tip="${pfEsc(pfTip('组合合计 · 净贡献', [pfTipRow('累计盈亏', `¥${pfSignedYuan(total, 0)}`, pfToneClass(total)), pfTipRow('构成', '逐合约浮动 + 已实现 − 手续费'), pfTipRow('正 / 负贡献', `${bars.filter(v => v.delta > 0).length} / ${bars.filter(v => v.delta < 0).length} 项`)], '合计柱按总盈亏正负着色；逐合约归因已包含多空方向与已清仓周期。'))}"><rect x="${x.toFixed(1)}" y="${Math.min(yTotal, zeroY).toFixed(1)}" width="${totalBw.toFixed(1)}" height="${hTotal.toFixed(1)}" rx="5" fill="${totalColor}" fill-opacity=".96"/></g>`
        out += `<text x="${cx.toFixed(1)}" y="${(total > 0 ? yTotal - 7 : total < 0 ? yTotal + 15 : yTotal - 7).toFixed(1)}" text-anchor="middle" font-size="${narrow ? 9.7 : 10.7}" font-weight="700" fill="${totalColor}">${pfSignedYuan(total, 0)}</text><text x="${cx.toFixed(1)}" y="${H - 12}" text-anchor="middle" font-size="${axisFont}" font-weight="700" fill="${totalColor}">合计</text>`
        return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="逐合约贡献瀑布">${out}</svg>` + pfChips([['正贡献', `${bars.filter(v => v.delta > 0).length} 项`], ['负贡献', `${bars.filter(v => v.delta < 0).length} 项`], ['合计', `¥${pfSignedYuan(total, 0)}`, total >= 0 ? '#b23b2e' : '#2f6b47']]) + `<div class="pb-note">逐合约贡献 = 平仓已实现盈亏 + 当前浮动盈亏 − 全部手续费；多空方向分开，已清仓合约也保留。按净贡献绝对值排列${attr.items.length > maxBars ? `，超过 ${maxBars} 项时其余合并为「其他」` : ''}；悬停或聚焦可看费用拆解。</div>`
      }

      function pfRenderCalendar(b) {
        const returns = new Map(), seriesByDate = new Map()
        for (const p of b.series || []) { seriesByDate.set(p.date, p); if (isFiniteNumber(p.dailyReturn)) returns.set(p.date, p.dailyReturn) }
        const dates = [...returns.keys()].sort(); if (!dates.length) return pfEmpty('暂无日收益数据')
        const first = dates[0], last = dates[dates.length - 1], firstDate = new Date(first + 'T00:00:00Z'), lastDate = new Date(last + 'T00:00:00Z'); const weekStart = d => { const x = new Date(d); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x }
        const endMonday = weekStart(lastDate); let cursor = new Date(endMonday); cursor.setUTCDate(cursor.getUTCDate() - 16 * 7)
        const eventsByDate = new Map((b.tradeDays || []).map(day => [day.date, day])); const displayReturns = []; const weeks = []
        while (cursor <= endMonday) {
          const days = []
          for (let k = 0; k < 5; k += 1) { const d = new Date(cursor); d.setUTCDate(cursor.getUTCDate() + k); const iso = d.toISOString().slice(0, 10); const kind = iso < first ? 'before' : iso > last ? 'future' : 'range'; const ret = kind === 'range' ? returns.get(iso) : undefined; const trade = kind === 'range' ? (eventsByDate.get(iso) || null) : null; days.push({ iso, kind, ret, trade }); if (isFiniteNumber(ret)) displayReturns.push(ret) }
          weeks.push(days); cursor = new Date(cursor); cursor.setUTCDate(cursor.getUTCDate() + 7)
        }
        const maxAbs = Math.max(...displayReturns.map(v => Math.abs(v)), 0.0005)
        const eventSide = day => { const buys = day.actions.filter(a => a.side === 'buy').length; const sells = day.actions.length - buys; return buys > 0 && sells > 0 ? 'mix' : buys > 0 ? 'buy' : 'sell' }
        const eventMark = day => { const side = eventSide(day); return side === 'mix' ? '调' : side === 'buy' ? '买' : '卖' }
        const rowHtml = (label, value, tone = '') => `<div class="pb-tip-row"><span>${label}</span><b${tone ? ` class="${tone}"` : ''}>${value}</b></div>`
        const actionHtml = trade => { let body = pfSep + pfSub(`成交批次 · ${trade.count} 笔`); for (const a of trade.actions.slice(0, 6)) { const name = a.name || a.symbol; const tag = `${a.offset === 'open' ? '开' : '平'}${a.positionSide === 'long' ? '多' : '空'}`; body += rowHtml(`<span class="pb-tip-side ${a.side}">${tag}</span>${pfEsc(name)} <span style="color:#667085">${a.qty} 手 @ ¥${pfPrice(a.price)}</span>`, `¥${pfMoney(a.amountCents / 100, 0)}`); if (a.realizedPnlCents) body += `<div class="pb-tip-note">已实现 ${pfSignedCents(a.realizedPnlCents, 0)} 元 · 费 ¥${pfCents(a.feesCents, 1)}</div>`; else if (a.note) body += `<div class="pb-tip-note">备注：${pfEsc(a.note)}</div>`; else body += `<div class="pb-tip-note">手续费 ¥${pfCents(a.feesCents, 1)}</div>` } if (trade.actions.length > 6) body += `<div class="pb-tip-note">另有 ${trade.actions.length - 6} 笔成交未展开</div>`; return body }
        let prevMonth = ''; const cols = weeks.map(days => {
          const monthAnchor = days.find(d => d.iso.endsWith('-01')) || days[0]; const month = Number(monthAnchor.iso.slice(5, 7)); const label = month !== prevMonth ? `${month}月` : ''; prevMonth = month
          const cells = days.map(({ iso, kind, ret, trade }) => {
            if (kind === 'future') return '<div class="cal2-cell empty"></div>'
            const dayNum = Number(iso.slice(8))
            if (kind === 'before') { const tip = `<div class="pb-tip-title">${iso}</div><div class="pb-tip-note">无记录（账本开始前）</div>`; return `<div class="cal2-cell no-record" data-tip="${pfEsc(tip)}"><span class="cal2-day">${dayNum}</span></div>` }
            if (!isFiniteNumber(ret)) { let body = rowHtml('记录状态', '当日无收益记录') + (trade ? actionHtml(trade) : ''); const tip = `<div class="pb-tip-title">${iso}</div>${body}<div class="pb-tip-note">没有日终收益快照；若当天有成交，角标仍会标出。</div>`; return `<div class="cal2-cell no-data" data-tip="${pfEsc(tip)}"><span class="cal2-day">${dayNum}</span>${trade ? `<span class="cal2-mark ${eventSide(trade)}">${eventMark(trade)}</span>` : ''}</div>` }
            const strength = Math.min(1, Math.abs(ret) / maxAbs), alpha = 0.10 + 0.72 * strength, bg = ret >= 0 ? `rgba(207,86,35,${alpha.toFixed(2)})` : `rgba(47,107,71,${alpha.toFixed(2)})`, ink = alpha > 0.46 ? '#fff' : 'var(--pb-ink)'; const point = seriesByDate.get(iso)
            let body = rowHtml('组合日收益', pfSignedPct(ret), pfToneClass(ret)); if (point) body += rowHtml('累计收益', pfSignedPct(point.totalReturn), pfToneClass(point.totalReturn)) + rowHtml('当日回撤', pfPct(point.drawdown)) + rowHtml('风险度', pfPct(point.riskRatio)); body += trade ? actionHtml(trade) : pfSep + rowHtml('成交批次', '无')
            const tip = `<div class="pb-tip-title">${iso}</div>${body}<div class="pb-tip-note">色块 = 当日时间加权组合收益（红涨绿跌）；角标：买 / 卖 / 调（调 = 同日既买又卖）。期货动作标签会写明开多、平多等方向。</div>`; const badge = trade ? `<span class="cal2-mark ${eventSide(trade)}">${eventMark(trade)}</span>` : ''
            return `<div class="cal2-cell${trade ? ' has-event' : ''}" style="background:${bg};color:${ink}" data-tip="${pfEsc(tip)}"><span class="cal2-day">${dayNum}</span>${badge}</div>`
          }).join(''); return `<div class="cal2-week"><div class="cal2-month">${label}</div>${cells}</div>`
        }).join('')
        const pos = displayReturns.filter(v => v > 0).length, mean = displayReturns.reduce((s, v) => s + v, 0) / displayReturns.length; const shownTrades = weeks.flat().filter(d => d.trade && d.kind === 'range').map(d => d.trade); const buys = shownTrades.reduce((s, d) => s + d.actions.filter(a => a.side === 'buy').length, 0), sells = shownTrades.reduce((s, d) => s + d.actions.filter(a => a.side === 'sell').length, 0)
        const sampleNote = displayReturns.length < 20 ? ` 当前仅有 ${displayReturns.length} 个交易日样本，随记账会继续填满。` : ''; const startNote = `账本自 ${first.slice(5)} 起，灰色日期为账本开始前、无记录；不参与统计。`; const weekdays = `<div class="cal2-week cal2-weekdays"><div class="cal2-month"></div>${['一', '二', '三', '四', '五'].map(d => `<div class="cal2-wd">${d}</div>`).join('')}</div>`
        return `<div class="cal2-wrap"><div class="cal2-weeks" style="--pb-weeks:${weeks.length}">${weekdays}${cols}</div></div><div class="cal2-legend"><span>亏损</span><span class="cal2-scale"><i style="background:rgba(47,107,71,.82)"></i><i style="background:rgba(47,107,71,.44)"></i><i style="background:var(--pb-line-soft)"></i><i style="background:rgba(207,86,35,.42)"></i><i style="background:rgba(207,86,35,.82)"></i></span><span>盈利</span><span class="cal2-key"><span class="cal2-mark buy">买</span>买入方向</span><span class="cal2-key"><span class="cal2-mark sell">卖</span>卖出方向</span><span class="cal2-key"><span class="cal2-mark mix">调</span>同日双向</span></div>` + pfChips([['上涨天数', `${pos}/${displayReturns.length}`], ['日均', pfSignedPct(mean, 3)], ['成交决策日', `${shownTrades.length} 天`], ['买 / 卖方向', `${buys} / ${sells} 笔`]]) + `<div class="pb-note">沿用股票持仓分析「收益与交易日历」的画法与口径：色块 = 当日时间加权组合收益（红涨绿跌，越深幅度越大）；角标 = 当天成交方向：买、卖、调（同日买+卖）。${startNote}${sampleNote}</div>`
      }

      function pfRenderGauge(b) {
        const eq = b.equityCents || 0, margin = b.marginCents || 0, risk = eq > 0 ? margin / eq : 0; const warn = b.riskThresholds?.warnRiskRatio ?? 0.8, liq = b.riskThresholds?.liquidateRiskRatio ?? 1
        const domain = Math.max(warn, liq, risk, 0.01); const usedPct = Math.min(100, Math.max(0, risk / domain * 100)); const warnPct = Math.min(100, Math.max(0, warn / domain * 100)); const liqPct = Math.min(100, Math.max(0, liq / domain * 100)); const safePct = Math.max(0, warnPct - usedPct); const dangerPct = Math.max(0, liqPct - Math.max(warnPct, usedPct)); const restPct = Math.max(0, 100 - usedPct - safePct - dangerPct); const buffer = Math.max(0, eq * warn - margin); const gross = eq > 0 ? (b.longNotionalCents + b.shortNotionalCents) / eq : 0
        return `<div class="pf-gauge"><div class="pf-gauge-top"><div><span class="pf-gauge-big">${eq > 0 ? pfPct(risk, 1) : '权益不足'}</span><span class="pf-gauge-label">当前风险度</span></div><div class="pf-gauge-side">预警线 ${pfPct(warn, 0)} · 强平线 ${pfPct(liq, 0)}<br>公式：占用保证金 ÷ 权益</div></div><div class="pf-gauge-track"><div class="pf-gauge-used" style="width:${usedPct.toFixed(1)}%"></div><div class="pf-gauge-safe" style="width:${safePct.toFixed(1)}%"></div><div class="pf-gauge-danger" style="width:${dangerPct.toFixed(1)}%"></div><div class="pf-gauge-rest" style="width:${restPct.toFixed(1)}%"></div><span class="pf-gauge-mark" style="left:calc(${warnPct.toFixed(1)}% - 1px)"></span></div><div class="pf-gauge-scale"><span>0%</span><span>${pfPct(domain / 2, 0)}</span><span>${pfPct(domain, 0)}</span></div><div class="pf-gauge-kpis"><div><span>占用保证金</span><b>¥${pfWan(margin)}</b></div><div><span>距预警线缓冲</span><b>¥${pfWan(buffer)}</b></div><div><span>名义杠杆（总敞口/权益）</span><b>${gross.toFixed(2)}×</b></div><div><span>账户权益</span><b>¥${pfWan(eq)}</b></div></div></div>` + pfChips([['当前风险度', pfPct(risk, 1), '#8a5a12'], ['状态', risk < warn ? '低于预警线' : '已触及预警线', risk < warn ? '' : '#b23b2e'], ['预警线', pfPct(warn, 0), '#8a5a12'], ['强平线', pfPct(liq, 0), '#b23b2e']]) + `<div class="pb-note">条形颜色：橙 = 已占用保证金；灰绿 = 到预警线前的安全缓冲；浅暖 = 预警线到强平线之间的缓冲。阈值取账户当前设置，不用当前阈值反推历史是否触发。</div>`
      }

      function pfTreemapRects(items, x, y, w, h, out) {
        const list = items.filter(it => it.weight > 0); if (!list.length) return; if (list.length === 1) { out.push({ ...list[0], x, y, w, h }); return }
        const total = list.reduce((s, it) => s + it.weight, 0); let acc = 0, idx = 0; while (idx < list.length - 1 && acc + list[idx].weight < total / 2) { acc += list[idx].weight; idx += 1 } if (idx === 0) idx = 1
        const first = list.slice(0, idx), second = list.slice(idx), fw = first.reduce((s, it) => s + it.weight, 0) / total, gap = 2
        if (w >= h) { const w1 = Math.max(1, w * fw); pfTreemapRects(first, x, y, w1 - gap, h, out); pfTreemapRects(second, x + w1, y, w - w1, h, out) } else { const h1 = Math.max(1, h * fw); pfTreemapRects(first, x, y, w, h1 - gap, out); pfTreemapRects(second, x, y + h1, w, h - h1, out) }
      }
      function pfRenderTreemap(b) {
        const hs = [...(b.holdings || [])].sort((a, c) => c.marginCents - a.marginCents); const totalMargin = b.marginCents || hs.reduce((s, h) => s + h.marginCents, 0); if (!totalMargin || !hs.length) return pfEmpty('暂无持仓保证金')
        const items = hs.map(h => ({ ...h, weight: h.marginCents / totalMargin })); const rects = []; pfTreemapRects(items, 0, 0, 620, 286, rects); const maxAbs = Math.max(...hs.map(h => Math.abs(h.marginReturnPct)), 0.01); let out = ''
        rects.forEach(r => {
          const pad = 1.5, x = r.x + pad, y = r.y + pad, w = Math.max(0, r.w - pad * 2), h = Math.max(0, r.h - pad * 2); const strength = Math.min(1, Math.abs(r.marginReturnPct) / maxAbs); const alpha = 0.14 + 0.62 * strength; const fill = r.unrealizedPnlCents >= 0 ? `rgba(207,86,35,${alpha.toFixed(2)})` : `rgba(47,107,71,${(0.12 + 0.60 * strength).toFixed(2)})`; const light = alpha > 0.48, ink = light ? '#fff' : '#223047', sub = light ? 'rgba(255,255,255,.9)' : 'rgba(34,48,71,.82)'; const name = r.name ?? r.symbol; const dir = r.side === 'long' ? '多' : '空'; let content = ''
          if (w > 105 && h > 62) content += `<text x="${x + 10}" y="${y + 21}" font-size="13" font-weight="650" fill="${ink}">${pfEsc(name)} <tspan font-size="10">${dir}</tspan></text><text x="${x + 10}" y="${y + 39}" font-size="10.5" fill="${sub}">保证金占比 ${pfPct(r.weight, 1)}</text><text x="${x + 10}" y="${y + 55}" font-size="10.2" fill="${sub}">浮盈 ${pfSignedCents(r.unrealizedPnlCents, 0)} · 保证金收益 ${pfSignedPct(r.marginReturnPct, 1)}</text>`
          else if (w > 66 && h > 38) content += `<text x="${x + 8}" y="${y + 18}" font-size="11.2" font-weight="650" fill="${ink}">${pfEsc(name)} <tspan font-size="9.4">${dir}</tspan></text><text x="${x + 8}" y="${y + 32}" font-size="9.5" fill="${sub}">${pfPct(r.weight, 1)} · ${pfSignedPct(r.marginReturnPct, 0)}</text>`
          else if (w > 48 && h > 28) content += `<text x="${x + 6}" y="${y + 17}" font-size="9.8" font-weight="600" fill="${ink}">${pfEsc(name)}</text>` + (h > 34 ? `<text x="${x + 6}" y="${y + 29}" font-size="8.8" fill="${sub}">${pfPct(r.weight, 1)}</text>` : '')
          const tip = pfTip(`${pfEsc(name)}<span class="pb-tip-code">${pfEsc(r.symbol)}</span>`, [pfTipRow('方向', dir), pfTipRow('占用保证金', `¥${pfWan(r.marginCents)}`), pfTipRow('占总保证金', pfPct(r.weight, 1)), pfTipRow('名义市值', `¥${pfWan(r.notionalCents)}`), pfTipRow('浮动盈亏', `¥${pfSignedCents(r.unrealizedPnlCents, 0)}`, pfToneClass(r.unrealizedPnlCents)), pfTipRow('保证金收益率', pfSignedPct(r.marginReturnPct, 1), pfToneClass(r.marginReturnPct))], '矩形面积 = 占用保证金占全部保证金的比例；颜色深浅 = 保证金收益率绝对值，红盈绿亏；多空方向分开显示。')
          out += `<g data-tip="${pfEsc(tip)}"><rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="6" fill="${fill}"/>${content}</g>`
        })
        const top = hs[0]; const top3 = hs.slice(0, 3).reduce((s, h) => s + h.marginCents, 0) / totalMargin
        return `<svg viewBox="0 0 620 286" role="img" aria-label="保证金占用矩形树图">${out}</svg>` + pfChips([['占用保证金', `¥${pfWan(totalMargin)}`], ['最大占用', `${top.name ?? top.symbol} ${pfPct(top.marginCents / totalMargin, 1)}`, '#8a5a12'], ['前三大集中度', pfPct(top3, 1), '#8a5a12'], ['多头 / 空头', `${hs.filter(h => h.side === 'long').length} / ${hs.filter(h => h.side === 'short').length} 个`]]) + `<div class="pb-note">矩形面积 = 占用保证金占全部保证金的比例；颜色深浅 = 保证金收益率绝对值，红盈绿亏；名称旁「多/空」为持仓方向。悬停或聚焦看完整金额与收益率。</div>`
      }

      function pfRenderBubbles(b) {
        const hs = b.holdings || []; if (!hs.length) return pfEmpty('暂无持仓')
        const W = 620, H = 302, L = 52, R = 22, T = 24, B = 48, pw = W - L - R, ph = H - T - B
        const valid = hs.filter(h => isFiniteNumber(h.priceReturnPct) && isFiniteNumber(h.marginReturnPct) && h.lastPrice !== undefined)
        if (!valid.length) return pfEmpty('暂无可用估值')
        const xMax = Math.max(...valid.map(h => Math.abs(h.priceReturnPct)), 0.02) * 1.25, yMax = Math.max(...valid.map(h => Math.abs(h.marginReturnPct)), 0.1) * 1.22
        const x = v => L + (v + xMax) / (2 * xMax) * pw, y = v => T + (yMax - v) / (2 * yMax) * ph, zeroX = x(0), zeroY = y(0), maxN = Math.max(...valid.map(h => h.notionalCents), 1)
        let out = `<rect x="${L}" y="${T}" width="${pw}" height="${ph}" rx="8" fill="#fafbfd" stroke="#e4e8ef"/>`
        for (const v of [-yMax, -yMax / 2, 0, yMax / 2, yMax]) { const yy = y(v); out += `<line x1="${L}" y1="${yy.toFixed(1)}" x2="${W - R}" y2="${yy.toFixed(1)}" stroke="${v === 0 ? '#cfd8e3' : '#e4e8ef'}" ${v === 0 ? '' : 'stroke-dasharray="3 4"'}/><text x="${L - 8}" y="${(yy + 3).toFixed(1)}" text-anchor="end" font-size="9.2" fill="#8a95a6">${pfSignedPct(v, 0)}</text>` }
        for (const v of [-xMax, -xMax / 2, 0, xMax / 2, xMax]) { const xx = x(v); if (v === 0) out += `<line x1="${xx.toFixed(1)}" y1="${T}" x2="${xx.toFixed(1)}" y2="${T + ph}" stroke="#cfd8e3"/>`; if (v !== 0) out += `<text x="${xx.toFixed(1)}" y="${T + ph + 15}" text-anchor="middle" font-size="9.2" fill="#8a95a6">${pfSignedPct(v, 1)}</text>` }
        out += `<text x="${W - R}" y="${T + ph + 33}" text-anchor="end" font-size="10" fill="#667085">价格变动收益率（方向调整）→</text><text x="${L}" y="14" font-size="10" fill="#667085">↑ 保证金收益率</text>`
        const labeled = new Set([...valid].sort((a, c) => Math.abs(c.marginReturnPct) - Math.abs(a.marginReturnPct)).slice(0, valid.length <= 14 ? valid.length : 5).map(h => h.symbol)); if (valid.length > 14) [...valid].sort((a, c) => c.notionalCents - a.notionalCents).slice(0, 3).forEach(h => labeled.add(h.symbol))
        valid.forEach((h, i) => {
          const cx = x(h.priceReturnPct), cy = y(h.marginReturnPct), r = 3.6 + 8 * Math.sqrt(h.notionalCents / maxN), col = h.side === 'long' ? '#cf5623' : '#2f6f8f'; const dir = h.side === 'long' ? '多' : '空'; const name = h.name ?? h.symbol
          const tip = pfTip(`${pfEsc(name)}<span class="pb-tip-code">${pfEsc(h.symbol)}</span>`, [pfTipRow('方向', dir), pfTipRow('价格变动收益率', pfSignedPct(h.priceReturnPct), pfToneClass(h.priceReturnPct)), pfTipRow('保证金收益率', pfSignedPct(h.marginReturnPct), pfToneClass(h.marginReturnPct)), pfTipRow('名义市值', `¥${pfWan(h.notionalCents)}`), pfTipRow('占用保证金', `¥${pfWan(h.marginCents)}`), pfTipRow('浮动盈亏', `¥${pfSignedCents(h.unrealizedPnlCents, 0)}`, pfToneClass(h.unrealizedPnlCents))], '横轴是方向调整后的价格变动收益率，纵轴是浮动盈亏 ÷ 占用保证金；气泡越大，名义市值越高。多空用颜色区分。')
          const lp = labeled.has(h.symbol) ? `<text x="${(cx + r + 4).toFixed(1)}" y="${(cy - r - 2).toFixed(1)}" font-size="9.6" font-weight="600" fill="#172033">${pfEsc(name)}</text>` : ''
          out += `<g data-tip="${pfEsc(tip)}"><circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" fill="${col}" fill-opacity=".24" stroke="${col}" stroke-width="1.7"/>${lp}</g>`
        })
        const best = [...valid].sort((a, c) => c.marginReturnPct - a.marginReturnPct)[0], worst = [...valid].sort((a, c) => a.marginReturnPct - c.marginReturnPct)[0]
        return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="持仓杠杆气泡散点">${out}</svg>` + pfLegend([['多头持仓', '#cf5623'], ['空头持仓', '#2f6f8f'], ['气泡大小 = 名义市值', '#b7c2d1']]) + pfChips([['最高保证金收益', `${best.name ?? best.symbol} ${pfSignedPct(best.marginReturnPct, 1)}`, '#b23b2e'], ['最低保证金收益', `${worst.name ?? worst.symbol} ${pfSignedPct(worst.marginReturnPct, 1)}`, '#2f6b47'], ['持仓数', `${valid.length} 个方向`]]) + `<div class="pb-note">右上区域 = 方向做对且被保证金放大收益；左下 = 方向做错且被放大亏损。横轴是方向调整后的价格收益率，纵轴是保证金收益率；持仓较多时仅标注关键少数，其余悬停或聚焦查看。</div>`
      }

      function pfRenderTimeline(b) {
        const days = [...(b.tradeDays || [])].reverse(); if (!days.length) return pfEmpty('暂无成交记录；下单成交后会在这里按日期归并成决策批次')
        const cards = days.slice(0, 12).map(day => {
          const hasClose = day.actions.some(a => a.offset === 'close'), hasOpen = day.actions.some(a => a.offset === 'open'); const mixedDir = new Set(day.actions.map(a => a.positionSide)).size > 1
          const title = hasClose && hasOpen ? '开平混合批次' : hasClose ? (day.actions[0].positionSide === 'long' ? '平多批次' : '平空批次') : mixedDir ? '多空双向建仓' : day.actions[0].positionSide === 'long' ? '开多建仓' : '开空建仓'
          const acts = day.actions.map(a => {
            const name = a.name ?? a.symbol; const tag = `${a.offset === 'open' ? '开' : '平'}${a.positionSide === 'long' ? '多' : '空'}`; const color = a.offset === 'open' ? (a.positionSide === 'long' ? '#a23f18' : '#255e78') : '#6f5a2a'; const bg = a.offset === 'open' ? (a.positionSide === 'long' ? '#fbe9df' : '#e5f0f5') : '#f5ecd8'
            const result = a.offset === 'close' ? `<span style="color:${pfToneColor(a.realizedPnlCents)};font-weight:600">已实现 ${pfSignedYuan(a.realizedPnlCents / 100, 0)}</span>` : `<span style="color:#667085">费 ¥${pfCents(a.feesCents, 1)}</span>`
            return `<div class="pf-tl-act"><span class="pf-tag" style="color:${color};background:${bg}">${pfEsc(name)}</span><span class="pf-tag" style="color:${color};background:${bg}">${tag}</span><span>${a.qty} 手 @ ${pfPrice(a.price)}</span><span class="pf-tl-amt">${result}</span>${a.note ? `<div class="pf-tl-note">“${pfEsc(a.note)}”</div>` : ''}</div>`
          }).join('')
          const side = day.actions[0].positionSide === 'long' ? 'buy' : 'sell'; const dot = hasClose ? (hasOpen ? 'mix' : 'sell') : 'buy'
          return `<div class="tl-item"><div class="tl-date"><b>${day.date.slice(5)}</b>${day.date.slice(0, 4)}</div><div class="tl-axis"><span class="tl-dot ${dot}"></span></div><div class="tl-card"><div class="tl-meta">${title} · ${day.count} 笔${day.realizedPnlCents !== 0 ? ` · 已实现 ${pfSignedYuan(day.realizedPnlCents / 100, 0)}` : ''} · 手续费 ¥${pfCents(day.feesCents, 1)}</div><div class="tl-actions">${acts}</div></div></div>`
        }).join('')
        const totalDays = days.length; const shown = Math.min(totalDays, 12)
        return `<div class="timeline">${cards}</div>` + pfChips([['决策日', `${totalDays} 天`], ['成交笔数', `${days.reduce((s, d) => s + d.count, 0)} 笔`], ['展示', `最近 ${shown} 批`]]) + `<div class="pb-note">按成交日期归并为决策批次，最多展示最近 ${shown} 批${totalDays > shown ? '（更早批次暂未展开）' : ''}。标签同时写明方向与开/平；平仓显示已实现盈亏，开仓显示手续费；备注来自下单记录。</div>`
      }

      function pfRenderTermStructure(b) {
        const terms = b.market?.termStructures || []; if (!b.market?.available || !terms.length) return pfEmpty(b.market?.notice || '期限结构行情暂不可用；当前展示占用保证金最高的两个品种，可能暂无足够月份合约历史日 K')
        const W = 620, H = 258, L = 48, R = 76, T = 28, B = 48, pw = W - L - R, ph = H - T - B; let out = ''
        const colors = ['#cf5623', '#2f6f8f', '#b8862f']; const norm = terms.map((t, ti) => ({ ...t, color: colors[ti % colors.length], values: t.points.map(p => p.close / t.points[0].close * 100) })); const all = norm.flatMap(t => t.values); const lo = Math.floor((Math.min(...all) - 0.7) * 2) / 2, hi = Math.ceil((Math.max(...all) + 0.7) * 2) / 2; const maxLen = Math.max(...norm.map(t => t.values.length)); const x = (i, n) => L + (n === 1 ? pw / 2 : i / (n - 1) * pw), y = v => T + (hi - v) / (hi - lo) * ph
        for (let v = Math.ceil(lo); v <= Math.floor(hi); v += 1) { const yy = y(v); out += `<line x1="${L}" y1="${yy.toFixed(1)}" x2="${W - R}" y2="${yy.toFixed(1)}" stroke="${v === 100 ? '#cfd8e3' : '#e4e8ef'}" ${v === 100 ? '' : 'stroke-dasharray="3 4"'}/><text x="${L - 8}" y="${(yy + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="#8a95a6">${v}</text>` }
        out += `<text x="${L}" y="14" font-size="10.5" fill="#667085">期限结构：近月 = 100 · 占用保证金最高品种</text>`
        norm.forEach(t => { const n = t.values.length; out += `<path d="${t.values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i, n).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}" fill="none" stroke="${t.color}" stroke-width="2.2" stroke-linejoin="round"/>`; t.values.forEach((v, i) => { const pt = t.points[i]; const tip = pfTip(`${pfEsc(pt.name ?? pt.symbol)}<span class="pb-tip-code">${pfEsc(pt.symbol)}</span>`, [pfTipRow('最新收盘', `¥${pfPrice(pt.close, 2)}`), pfTipRow('近月=100', v.toFixed(2)), ...(pt.volume !== undefined ? [pfTipRow('成交量', `${pt.volume.toLocaleString('zh-CN')} 手`)] : []), ...(pt.openInterest !== undefined ? [pfTipRow('持仓量', `${pt.openInterest.toLocaleString('zh-CN')} 手`)] : [])], `期限结构截面日 ${t.asOfDate}；近月归一为 100 仅比较同品种不同月份价格关系。`); out += `<circle cx="${x(i, n).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3.4" fill="${t.color}" stroke="#fff" stroke-width="1.1" data-tip="${pfEsc(tip)}"/>` }); out += `<text x="${W - R + 8}" y="${(y(t.values[n - 1]) + 3.5).toFixed(1)}" font-size="10" font-weight="650" fill="${t.color}">${pfEsc(t.name ?? t.product)} ${pfSignedPct(t.values[n - 1] / 100 - 1, 1)}</text>` })
        for (let i = 0; i < maxLen; i += 1) { const xx = L + (maxLen === 1 ? pw / 2 : i / (maxLen - 1) * pw); out += `<text x="${xx.toFixed(1)}" y="${H - 20}" text-anchor="middle" font-size="9.5" fill="#8a95a6">${i === 0 ? '近月' : i === maxLen - 1 ? '远月' : `+${i}`}</text>` }; out += `<text x="${W / 2}" y="${H - 4}" text-anchor="middle" font-size="9.5" fill="#667085">合约到期月份由近到远（归一化价格）</text>`
        const chips = norm.map(t => [t.name ?? t.product, pfSignedPct(t.values[t.values.length - 1] / 100 - 1, 1), t.values[t.values.length - 1] >= 100 ? '#b23b2e' : '#2f6b47'])
        return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="期限结构曲线">${out}</svg>` + pfLegend(norm.map(t => [`${t.name ?? t.product} · ${t.asOfDate}`, t.color])) + pfChips(chips) + `<div class="pb-note">数据来自 v1 期货历史日 K（最新可得的各月份收盘价），按占用保证金最高的两个品种自动选择；近月归一为 100，只比较同品种不同月份的升贴水结构。曲线向下为近高远低（backwardation），向上为近低远高（contango）。${b.market.notice ? ` ${pfEsc(b.market.notice)}。` : ''}</div>`
      }

      function pfRenderMarketChart(b) {
        const c = b.market?.contract; if (!b.market?.available || !c || !c.bars?.length) return pfEmpty(b.market?.notice || '历史日 K 暂不可用；行情类图表稍后再试')
        const rows = c.bars.filter(r => isFiniteNumber(r.close) && r.close > 0); if (!rows.length) return pfEmpty('历史日 K 暂不可用')
        const W = 620, H = 274, L = 50, R = 56, T = 24, B = 40, pw = W - L - R, ph = H - T - B, n = rows.length, x = i => n <= 1 ? L + pw / 2 : L + i / (n - 1) * pw
        const hasFlow = rows.some(r => isFiniteNumber(r.volume) || isFiniteNumber(r.openInterest)); const pMin = Math.min(...rows.map(r => r.close)), pMax = Math.max(...rows.map(r => r.close)); const pPad = Math.max(pMax * 0.01, (pMax - pMin) * 0.12); const yP = v => T + (pMax + pPad - v) / (pMax - pMin + pPad * 2) * ph
        const flows = rows.map(r => Math.max(isFiniteNumber(r.volume) ? r.volume : 0, isFiniteNumber(r.openInterest) ? r.openInterest : 0)); const maxFlow = Math.max(...flows, 1) * 1.12; const yF = v => T + (maxFlow - v) / maxFlow * ph; let out = ''
        if (hasFlow) rows.forEach((r, i) => { if (!isFiniteNumber(r.volume)) return; const h = r.volume / maxFlow * ph, bw = Math.max(2, pw / n * 0.62); out += `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${(T + ph - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="#b8c6d8" fill-opacity=".42"><title>${r.date} · 成交量 ${r.volume.toLocaleString('zh-CN')} 手</title></rect>` })
        for (const v of [pMin, (pMin + pMax) / 2, pMax]) { const yy = yP(v); out += `<line x1="${L}" y1="${yy.toFixed(1)}" x2="${W - R}" y2="${yy.toFixed(1)}" stroke="#e4e8ef" stroke-dasharray="3 4"/><text x="${L - 8}" y="${(yy + 3).toFixed(1)}" text-anchor="end" font-size="9.3" fill="#a8491c">${pfPrice(v, 1)}</text>` }
        if (hasFlow) for (const v of [0, maxFlow / 2, maxFlow]) out += `<text x="${W - R + 8}" y="${(yF(v) + 3).toFixed(1)}" font-size="9.3" fill="#2f6f8f">${v === 0 ? '0' : `${(v / 10000).toFixed(0)}万`}</text>`
        if (hasFlow && rows.some(r => isFiniteNumber(r.openInterest))) { const oi = rows.filter(r => isFiniteNumber(r.openInterest)); const pts = oi.map(r => `${x(rows.indexOf(r)).toFixed(1)},${yF(r.openInterest).toFixed(1)}`); out += `<path d="M${pts.join(' L')}" fill="none" stroke="#2f6f8f" stroke-width="1.9" stroke-linejoin="round"/>` }
        out += `<path d="${rows.map((r, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${yP(r.close).toFixed(1)}`).join(' ')}" fill="none" stroke="#cf5623" stroke-width="2.2" stroke-linejoin="round"/>`
        const last = rows[n - 1]; out += `<circle cx="${x(n - 1).toFixed(1)}" cy="${yP(last.close).toFixed(1)}" r="3.2" fill="#cf5623" stroke="#fff" stroke-width="1.1"/><text x="${L}" y="14" font-size="10.5" font-weight="600" fill="#a8491c">${pfEsc(c.name ?? c.symbol)} · 价格（左轴，元）</text><text x="${W - R}" y="14" font-size="10.5" font-weight="600" fill="#2f6f8f" text-anchor="end">成交量 / 持仓量（右轴，手）</text>`
        out += `<text x="${L}" y="${H - 10}" font-size="9.4" fill="#8a95a6">${rows[0].date.slice(5)}</text><text x="${L + pw / 2}" y="${H - 10}" text-anchor="middle" font-size="9.4" fill="#8a95a6">${rows[Math.floor(n / 2)].date.slice(5)}</text><text x="${W - R}" y="${H - 10}" text-anchor="end" font-size="9.4" fill="#8a95a6">${last.date.slice(5)}</text>`
        const first = rows[0], lastOi = [...rows].reverse().find(r => isFiniteNumber(r.openInterest)), firstOi = rows.find(r => isFiniteNumber(r.openInterest)); const priceChange = last.close / first.close - 1, oiChange = lastOi && firstOi && firstOi.openInterest > 0 ? lastOi.openInterest / firstOi.openInterest - 1 : null
        return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="价格成交量与持仓量">${out}</svg>` + pfLegend([[`${c.symbol} 收盘价（左轴）`, '#cf5623'], ['持仓量 OI（右轴）', '#2f6f8f'], ['成交量（右轴柱）', '#b8c6d8']]) + pfChips([['区间价格', `${pfPrice(first.close)} → ${pfPrice(last.close)}`], ['价格变动', pfSignedPct(priceChange, 1), pfToneColor(priceChange)], ...(isFiniteNumber(oiChange) ? [['持仓量变化', pfSignedPct(oiChange, 1), oiChange >= 0 ? '#2f6f8f' : '#b23b2e']] : []), ...(isFiniteNumber(last.volume) ? [['最新成交量', `${last.volume.toLocaleString('zh-CN')} 手`]] : [])]) + `<div class="pb-note">取自当前占用保证金最高持仓合约 ${pfEsc(c.symbol)} 的 v1 历史日 K（最多最近 60 根，来源 FtShare，按交易日缓存）。价格、成交量、持仓量共用时间轴；左轴价格、右轴量仓。${b.market.notice ? ` ${pfEsc(b.market.notice)}。` : ''}</div>`
      }

      const PF_CARDS = [
        { id: 'equity-risk', title: '权益、回撤与风险度', question: '账户整体是否赚钱？回撤多深？风险度有没有接近预警线？', render: pfRenderEquityRisk },
        { id: 'exposure', title: '多空敞口与净敞口', question: '当前偏多还是偏空？名义杠杆有多高？', render: pfRenderExposure },
        { id: 'contribution-waterfall', title: '逐合约贡献瀑布', question: '当前持仓和已平仓周期，各合约分别贡献了多少盈亏？', render: pfRenderWaterfall },
        { id: 'return-calendar', title: '收益与交易日历', question: '每天的组合收益节奏如何？哪些天发生了开平仓？', render: pfRenderCalendar },
        { id: 'risk-gauge', title: '风险度仪表与保证金缓冲', question: '现在离预警线、强平线还有多远？', render: pfRenderGauge },
        { id: 'margin-treemap', title: '保证金占用 Treemap', question: '保证金主要压在哪些合约上？集中度如何？', render: pfRenderTreemap },
        { id: 'leverage-bubbles', title: '持仓杠杆气泡散点', question: '哪些持仓是小价格变动、大保证金收益或亏损？', render: pfRenderBubbles },
        { id: 'decision-timeline', title: '决策批次时间线', question: '什么时候开了或平了什么方向？当时备注是什么？', render: pfRenderTimeline },
        { id: 'term-structure', title: '期限结构曲线', question: '占用保证金最高的品种，近远月是升水还是贴水？', render: pfRenderTermStructure },
        { id: 'contract-ohlc', title: '价格、成交量与持仓量', question: '最大持仓合约近期价格、成交量和持仓量如何变化？', render: pfRenderMarketChart },
      ]
      const PF_BY_ID = Object.fromEntries(PF_CARDS.map(c => [c.id, c]))
      const pfClean = list => [...new Set((Array.isArray(list) ? list : []).filter(id => PF_BY_ID[id]))]
      const pfClamp = value => Math.min(PF_SPLIT_MAX, Math.max(PF_SPLIT_MIN, isFiniteNumber(value) ? value : PF_DEFAULT_SPLIT))
      function pfReadPrefs(accountId) {
        try { const saved = JSON.parse(window.localStorage.getItem(`${PF_STORE_PREFIX}${accountId}`) || 'null'); if (saved && typeof saved === 'object') { const left = Array.isArray(saved.left) ? pfClean(saved.left) : [...PF_DEFAULT_LEFT]; const right = Array.isArray(saved.right) ? pfClean(saved.right).filter(id => !left.includes(id)) : [...PF_DEFAULT_RIGHT].filter(id => !left.includes(id)); return { left, right, split: pfClamp(saved.split) } } } catch (_) {}
        return { left: [...PF_DEFAULT_LEFT], right: [...PF_DEFAULT_RIGHT], split: PF_DEFAULT_SPLIT }
      }

      function pfCreateController(host, accountId) {
        let data = null, prefs = pfReadPrefs(accountId), drawerOpen = false, libFilter = 'all', libSearch = '', focusSearch = false, revealId = null, lastWidth = 0, resizeTimer = 0, tipEl = null, tipVisible = false, crossLine = null
        const columnOf = id => prefs.left.includes(id) ? 'left' : prefs.right.includes(id) ? 'right' : null
        const columnIds = col => col === 'left' ? prefs.left : prefs.right
        const enabledTotal = () => prefs.left.length + prefs.right.length
        const savePrefs = () => { try { window.localStorage.setItem(`${PF_STORE_PREFIX}${accountId}`, JSON.stringify({ left: prefs.left, right: prefs.right, split: prefs.split })) } catch (_) {} }
        const filteredCards = () => { const q = libSearch.trim().toLowerCase(); return PF_CARDS.filter(card => { const on = columnOf(card.id) !== null; if (libFilter === 'on' && !on) return false; if (libFilter === 'off' && on) return false; if (q && !`${card.title} ${card.question}`.toLowerCase().includes(q)) return false; return true }) }
        function cardControls(card, col) { const ids = columnIds(col), idx = ids.indexOf(card.id), prev = idx > 0 ? ids[idx - 1] : '', next = idx >= 0 && idx < ids.length - 1 ? ids[idx + 1] : ''; const target = col === 'left' ? 'right' : 'left', moveLabel = target === 'right' ? '移至右栏' : '移至左栏'; return `<div class="pb-card-actions"><button class="pb-btn" data-action="up" data-id="${card.id}" ${prev ? '' : 'disabled'} title="在本栏内上移一张">↑</button><button class="pb-btn" data-action="down" data-id="${card.id}" ${next ? '' : 'disabled'} title="在本栏内下移一张">↓</button><button class="pb-btn move" data-action="move" data-target="${target}" data-id="${card.id}" title="移到${target === 'left' ? '左' : '右'}栏末尾">${moveLabel}</button><button class="pb-btn hide" data-action="hide" data-id="${card.id}" title="隐藏（仍保留在图表库）">隐藏</button></div>` }
        function cardHtml(card, col, narrow) { let content; try { content = card.render(data, narrow) } catch (cause) { content = `<div class="pb-chart-error">渲染失败：${pfEsc(cause?.message ?? String(cause))}</div>` } return `<article class="pb-card" data-card-id="${card.id}" data-column="${col}"><div class="pb-card-head"><div class="pb-card-titles"><h3 class="pb-card-title" title="${pfEsc(card.question)}">${pfEsc(card.title)}</h3></div>${cardControls(card, col)}</div><div class="pb-card-chart">${content}</div></article>` }
        const leftHtml = narrow => pfHoldingsHtml(data) + (prefs.left.length ? `<div class="pb-left-feed">${prefs.left.map(id => cardHtml(PF_BY_ID[id], 'left', narrow)).join('')}</div>` : '')
        function rightHtml(narrow) { const cards = prefs.right.map(id => PF_BY_ID[id]); if (!cards.length) return `<div class="pb-empty-right"><h3>右栏还没有图表</h3><p>打开图表库，点每行的「右」即可把图表加到右栏；左栏的期货持仓列表始终保留。</p><button class="pt-btn pb-openlib" data-action="open-drawer">＋ 打开图表库</button></div>`; const remaining = PF_CARDS.length - enabledTotal(); const end = remaining > 0 ? `<div class="pb-feed-end"><span>还有 ${remaining} 张在图表库</span><button class="pt-btn" data-action="open-drawer">＋ 添加更多图表</button></div>` : `<div class="pb-feed-end"><span>全部 ${PF_CARDS.length} 张图表已显示</span></div>`; return `<div class="pb-feed">${cards.map(card => cardHtml(card, 'right', narrow)).join('')}${end}</div>` }
        const libItemHtml = card => { const col = columnOf(card.id), active = place => col === place || (place === 'none' && !col); const btn = (place, label) => `<button type="button" data-place="${place}" data-id="${card.id}" class="${active(place) ? 'active' : ''}" aria-pressed="${active(place)}">${label}</button>`; return `<div class="pb-lib-item"><div class="pb-lib-text"><div class="pb-lib-title">${pfEsc(card.title)}</div><div class="pb-lib-q">${pfEsc(card.question)}</div></div><div class="pb-place" role="group" aria-label="${pfEsc(card.title)} 放在哪一栏">${btn('left', '左')}${btn('right', '右')}${btn('none', '隐')}</div></div>` }
        function drawerHtml() { const shown = enabledTotal(), hidden = PF_CARDS.length - shown, filters = [['all', `全部 ${PF_CARDS.length}`], ['on', `已显示 ${shown}`], ['off', `已隐藏 ${hidden}`]], items = filteredCards(); return `<div class="pb-scrim"><aside class="pb-drawer" aria-label="期货可视化库"><div class="pb-lib-head"><div><h3>期货可视化库</h3><p>点每行的「左 / 右」选择放到哪一栏；「隐」不显示。默认左栏只放期货持仓列表，右栏开启 4 张，共 ${PF_CARDS.length} 张。</p></div><button class="pb-lib-close" data-action="close-drawer" aria-label="关闭图表库">×</button></div><div class="pb-lib-controls"><input class="pb-search" data-lib-search type="search" value="${pfEsc(libSearch)}" placeholder="搜索图表名称 / 问题" aria-label="搜索可视化"><div class="pb-filter">${filters.map(([key, label]) => `<button data-lib-filter="${key}" class="${libFilter === key ? 'active' : ''}">${label}</button>`).join('')}</div></div><div class="pb-lib-list">${items.length ? items.map(libItemHtml).join('') : '<div class="pb-lib-blank">没有匹配的图表</div>'}</div><div class="pb-lib-foot"><span class="count">左栏 ${prefs.left.length} 张 · 右栏 ${prefs.right.length} 张</span><button class="pb-link" data-action="hide-all" ${shown === 0 ? 'disabled' : ''}>全部隐藏</button></div></aside></div>` }
        const hideTip = () => { if (tipEl) tipEl.classList.remove('is-on'); tipVisible = false; if (crossLine) { crossLine.style.opacity = '0'; crossLine = null } }
        function positionTip(cx, cy) { if (!tipEl || !tipVisible) return; const pad = 10, offset = 14, rect = tipEl.getBoundingClientRect(), vw = window.innerWidth, vh = window.innerHeight; let left = cx + offset, top = cy + offset; if (left + rect.width > vw - pad) left = cx - rect.width - offset; if (top + rect.height > vh - pad) top = cy - rect.height - offset; tipEl.style.left = `${Math.round(Math.max(pad, Math.min(left, vw - rect.width - pad)))}px`; tipEl.style.top = `${Math.round(Math.max(pad, Math.min(top, vh - rect.height - pad)))}px` }
        function showTip(target, event, fromFocus = false) { if (!tipEl) return; const html = target.getAttribute('data-tip'); if (!html) return; tipEl.innerHTML = html; tipEl.classList.add('is-on'); tipVisible = true; let cx = event && Number.isFinite(event.clientX) ? event.clientX : null, cy = event && Number.isFinite(event.clientY) ? event.clientY : null; if (fromFocus || cx === null || cy === null) { const r = target.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2 } positionTip(cx, cy); if (crossLine) { crossLine.style.opacity = '0'; crossLine = null } const chart = target.closest('[data-pb-cross]'), crossX = target.getAttribute('data-cross-x'); if (chart && crossX !== null) { const line = chart.querySelector('.pb-crosshair'); if (line) { line.setAttribute('x1', crossX); line.setAttribute('x2', crossX); line.style.opacity = '1'; crossLine = line } } }
        function renderApp() {
          if (!data) return
          const active = host.contains(document.activeElement) && document.activeElement.matches?.('[data-lib-search]') ? document.activeElement : null, selStart = active ? active.selectionStart : null
          const prevLeft = host.querySelector('.pb-left'), prevFeed = host.querySelector('.pb-feed-scroll'), prevList = host.querySelector('.pb-lib-list'), scrollLeft = prevLeft ? prevLeft.scrollTop : 0, scrollFeed = prevFeed ? prevFeed.scrollTop : 0, scrollList = prevList ? prevList.scrollTop : 0
          const totalWidth = host.clientWidth || lastWidth || 1100; lastWidth = totalWidth; const narrowLeft = Math.max(0, totalWidth * prefs.split - 76) < 560, narrowRight = Math.max(0, totalWidth * (1 - prefs.split) - 58) < 560
          let html = `<div class="pb-body" style="--split:${(prefs.split * 100).toFixed(2)}%"><aside class="pb-left" aria-label="左栏：期货持仓列表与图表">${leftHtml(narrowLeft)}</aside><div class="pb-splitter" role="separator" aria-orientation="vertical" aria-label="调整左栏与右栏宽度" aria-valuemin="40" aria-valuemax="68" aria-valuenow="${Math.round(prefs.split * 100)}" tabindex="0" title="按住拖动调整左右比例 · 双击恢复 6:4"><span></span></div><section class="pb-right" aria-label="右栏：图表流"><div class="pb-right-inner"><div class="pb-toolbar"><button class="pt-btn pb-openlib" data-action="open-drawer">＋ 打开图表库</button></div><div class="pb-feed-scroll">${rightHtml(narrowRight)}</div></div></section></div>`; if (drawerOpen) html += drawerHtml()
          tipEl = null; tipVisible = false; crossLine = null; host.innerHTML = html; tipEl = document.createElement('div'); tipEl.className = 'pb-tooltip'; tipEl.setAttribute('role', 'tooltip'); host.appendChild(tipEl)
          const nl = host.querySelector('.pb-left'); if (nl) nl.scrollTop = scrollLeft; const nf = host.querySelector('.pb-feed-scroll'); if (nf) nf.scrollTop = scrollFeed; const nlist = host.querySelector('.pb-lib-list'); if (nlist) nlist.scrollTop = scrollList; bindSplitter()
          if (active || focusSearch) { const input = host.querySelector('[data-lib-search]'); if (input) { input.focus(); try { input.setSelectionRange(selStart ?? input.value.length, selStart ?? input.value.length) } catch (_) {} } focusSearch = false }
          if (revealId) { const target = host.querySelector(`[data-card-id="${revealId}"]`), pane = target ? target.closest('.pb-feed-scroll, .pb-left') : null; if (target && pane) pane.scrollTop += target.getBoundingClientRect().top - pane.getBoundingClientRect().top - 6; revealId = null }
        }
        function setPlacement(id, place) { if (!PF_BY_ID[id]) return; const prev = columnOf(id); prefs.left = prefs.left.filter(x => x !== id); prefs.right = prefs.right.filter(x => x !== id); if (place === 'left') prefs.left.push(id); else if (place === 'right') prefs.right.push(id); if (place !== 'none' && prev !== place) revealId = id; savePrefs(); renderApp() }
        function moveViz(id, dir) { const col = columnOf(id); if (!col) return; const ids = columnIds(col), idx = ids.indexOf(id); if (idx < 0 || ids[idx + dir] === undefined) return; [ids[idx], ids[idx + dir]] = [ids[idx + dir], ids[idx]]; savePrefs(); renderApp() }
        function bindSplitter() { const splitter = host.querySelector('.pb-splitter'), body = host.querySelector('.pb-body'); if (!splitter || !body) return; const apply = () => { body.style.setProperty('--split', `${(prefs.split * 100).toFixed(2)}%`); splitter.setAttribute('aria-valuenow', String(Math.round(prefs.split * 100))) }; splitter.addEventListener('pointerdown', ev => { if (ev.button !== undefined && ev.button !== 0) return; ev.preventDefault(); const rect = body.getBoundingClientRect(), startX = ev.clientX, startFrac = prefs.split; document.body.classList.add('pb-resizing'); const onMove = e => { prefs.split = pfClamp(startFrac + (e.clientX - startX) / rect.width); apply() }; const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp); document.body.classList.remove('pb-resizing'); savePrefs(); renderApp() }; window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onUp) }); splitter.addEventListener('dblclick', () => { prefs.split = PF_DEFAULT_SPLIT; savePrefs(); renderApp() }) }
        const onClick = e => { const filterBtn = e.target.closest('[data-lib-filter]'); if (filterBtn) { libFilter = filterBtn.dataset.libFilter; renderApp(); return } const placeBtn = e.target.closest('button[data-place]'); if (placeBtn) { const id = placeBtn.dataset.id, place = placeBtn.dataset.place; if (place === 'none') { if (columnOf(id) !== null) setPlacement(id, 'none') } else if (columnOf(id) !== place) setPlacement(id, place); return } const action = e.target.closest('[data-action]'); if (action) { const act = action.dataset.action, id = action.dataset.id; if (act === 'up') moveViz(id, -1); else if (act === 'down') moveViz(id, 1); else if (act === 'hide') setPlacement(id, 'none'); else if (act === 'move') setPlacement(id, action.dataset.target || (columnOf(id) === 'left' ? 'right' : 'left')); else if (act === 'hide-all') { prefs.left = []; prefs.right = []; savePrefs(); renderApp() } else if (act === 'open-drawer') { drawerOpen = true; renderApp() } else if (act === 'close-drawer') { drawerOpen = false; renderApp() } return } if (e.target.classList?.contains('pb-scrim')) { drawerOpen = false; renderApp() } }
        const onInput = e => { const input = e.target.closest('[data-lib-search]'); if (!input) return; libSearch = input.value; focusSearch = true; renderApp() }
        const onOver = e => { const target = e.target?.closest?.('[data-tip]'); if (target && host.contains(target)) showTip(target, e) }
        const onMove = e => { if (tipVisible) positionTip(e.clientX, e.clientY) }
        const onOut = e => { const from = e.target?.closest?.('[data-tip]'); if (!from) return; const to = e.relatedTarget?.closest?.('[data-tip]'); if (to === from) return; hideTip() }
        const onFocusIn = e => { const target = e.target?.closest?.('[data-tip]'); if (target?.matches('[tabindex]')) showTip(target, null, true) }
        const onResize = () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (host.clientWidth && host.clientWidth !== lastWidth) renderApp() }, 120) }
        host.addEventListener('click', onClick); host.addEventListener('input', onInput); host.addEventListener('mouseover', onOver); host.addEventListener('mousemove', onMove); host.addEventListener('mouseout', onOut); host.addEventListener('focusin', onFocusIn); host.addEventListener('focusout', hideTip); host.addEventListener('scroll', hideTip, true); window.addEventListener('scroll', hideTip, true); window.addEventListener('resize', onResize)
        return { setData(next) { if (!next) return; data = next; renderApp() }, destroy() { host.removeEventListener('click', onClick); host.removeEventListener('input', onInput); host.removeEventListener('mouseover', onOver); host.removeEventListener('mousemove', onMove); host.removeEventListener('mouseout', onOut); host.removeEventListener('focusin', onFocusIn); host.removeEventListener('focusout', hideTip); host.removeEventListener('scroll', hideTip, true); window.removeEventListener('scroll', hideTip, true); window.removeEventListener('resize', onResize); clearTimeout(resizeTimer); document.body.classList.remove('pb-resizing') } }
      }

      const PF_BOARD_CSS = `
        .pt-board .pf-dir { display:inline-flex; align-items:center; justify-content:center; width:16px; height:15px; border-radius:3px; font-size:9px; font-weight:650; margin-right:4px; vertical-align:1px; }
        .pt-board .pf-dir.long { color:#a23f18; background:#fbe9df; } .pt-board .pf-dir.short { color:#255e78; background:#e5f0f5; }
        .pt-board .pf-hold-table .pb-hold-name { display:flex; align-items:center; }
        .pt-board .pf-gauge { padding:4px 2px 2px; }
        .pt-board .pf-gauge-top { display:flex; align-items:flex-end; justify-content:space-between; gap:12px; margin-bottom:10px; }
        .pt-board .pf-gauge-big { font-size:34px; font-weight:700; letter-spacing:-.02em; color:var(--pb-ink); line-height:1.1; }
        .pt-board .pf-gauge-label { font-size:12px; color:var(--pb-muted); margin-left:6px; }
        .pt-board .pf-gauge-side { text-align:right; font-size:11.5px; color:var(--pb-muted); line-height:1.7; }
        .pt-board .pf-gauge-track { position:relative; height:20px; border-radius:7px; overflow:hidden; background:var(--pb-line); display:flex; }
        .pt-board .pf-gauge-track > div { flex:0 0 auto; }
        .pt-board .pf-gauge-used { height:100%; background:linear-gradient(90deg,#cf5623,#e07a48); }
        .pt-board .pf-gauge-safe { height:100%; background:#dce7df; }
        .pt-board .pf-gauge-danger { height:100%; background:#f4dfd1; }
        .pt-board .pf-gauge-rest { height:100%; background:var(--pb-line-soft); }
        .pt-board .pf-gauge-mark { position:absolute; top:-3px; bottom:-3px; width:2px; background:#b8862f; }
        .pt-board .pf-gauge-scale { display:flex; justify-content:space-between; margin-top:5px; font-size:10px; color:var(--pb-faint); font-variant-numeric:tabular-nums; }
        .pt-board .pf-gauge-kpis { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:8px; margin-top:12px; }
        .pt-board .pf-gauge-kpis > div { padding:7px 8px; border-radius:8px; background:var(--pb-surface); border:0.5px solid var(--pb-line-soft); min-width:0; }
        .pt-board .pf-gauge-kpis span { display:block; font-size:10px; color:var(--pb-faint); white-space:nowrap; }
        .pt-board .pf-gauge-kpis b { display:block; font-size:12px; margin-top:1px; color:var(--pb-ink); font-variant-numeric:tabular-nums; white-space:nowrap; }
        .pt-board .pf-tag { display:inline-flex; align-items:center; padding:0 4px; border-radius:3px; font-size:10px; font-weight:600; line-height:1.55; white-space:nowrap; }
        .pt-board .pf-tl-act { display:flex; flex-wrap:wrap; align-items:baseline; gap:4px 6px; font-size:10.5px; color:var(--pb-ink); padding:1px 0; }
        .pt-board .pf-tl-amt { margin-left:auto; white-space:nowrap; font-variant-numeric:tabular-nums; }
        .pt-board .pf-tl-note { flex:1 0 100%; font-size:10px; color:var(--pb-faint); line-height:1.5; }
        .pt-board .cal2-cell[data-tip] { cursor:default; }
        @media (max-width: 900px) { .pt-board .pf-gauge-kpis { grid-template-columns:repeat(2,minmax(0,1fr)); } }
      `

      function PFHost({ board, accountId }) {
        const hostRef = useRef(null), ctrlRef = useRef(null)
        useEffect(() => { const ctrl = pfCreateController(hostRef.current, accountId); ctrlRef.current = ctrl; if (board) ctrl.setData(board); return () => { ctrl.destroy(); ctrlRef.current = null } }, [])
        useEffect(() => { if (board) ctrlRef.current?.setData(board) }, [board])
        return h('div', { className: 'pt-board', ref: hostRef })
      }
      /** Futures analysis tab: positions rail + curated visualization feed. */
      function FuturesBoardTab({ board, accountId }) {
        if (!board) return h('div', { className: 'pt-empty', style: { padding: '24px 4px' } }, '加载期货持仓分析…')
        return h(React.Fragment, null, h('style', null, PaperBoard.CSS, PF_BOARD_CSS), h(PFHost, { key: accountId ?? 'futures', board, accountId: accountId ?? 'futures' }))
      }
      return { FuturesBoardTab }
    })()
