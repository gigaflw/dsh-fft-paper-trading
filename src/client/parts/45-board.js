/* 45 · board — stock holdings rail + customizable visualization feed. */
    const PaperBoard = (() => {
      const PALETTE = ['#cf5623', '#2f6f8f', '#2f8f6b', '#b8862f', '#7a5bbf', '#c0557a', '#577f5a', '#8a6d3b', '#3f8f9a']
      const CASH_COLOR = '#b8c1ce'
      const RECEIVABLE_COLOR = '#b89a6a'
      const BOARD_STORE_PREFIX = 'ft-paper-trading.board.v2.'
      const PB_SHORT = {
        '510300.SH': '沪深300ETF', '511010.SH': '国债ETF', '511030.SH': '公司债ETF', '511360.SH': '短融ETF', '511990.SH': '货币ETF', '513500.SH': '标普500ETF', '515080.SH': '红利ETF',
        '159766.SZ': '旅游ETF', '159865.SZ': '畜牧养殖ETF', '512170.SH': '医疗ETF', '513970.SH': '恒生消费ETF', '600519.SH': '贵州茅台',
      }
      const PB_PREFIXES = ['国泰', '华宝', '博时', '招商', '平安', '富国', '景顺长城', '华泰柏瑞', '易方达', '华夏', '南方', '嘉实', '广发', '汇添富', '银华', '天弘', '鹏华', '工银瑞信', '兴全', '中欧', '永赢', '华安', '国投瑞银', '交银施罗德', '浦银安盛', '建信', '民生加银', '西部利得', '国联安', '融通', '大成', '长盛', '宝盈', '万家']
      const PB_BOARD_TIP = '含息口径：浮盈亏 = 价差浮盈亏 + 已入账及应收现金红利，成本价含买入费用；收益率 = 含息浮盈亏 ÷ 持仓成本。'
      const PB_CORR_REQUIRED = 20

      const pbEsc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
      const pbPct = (v, d = 2) => isFiniteNumber(v) ? `${(v * 100).toFixed(d)}%` : '—'
      const pbSignedPct = (v, d = 2) => isFiniteNumber(v) ? `${v > 0 ? '+' : ''}${(v * 100).toFixed(d)}%` : '—'
      const pbSignedCents = c => {
        if (!isFiniteNumber(c)) return '—'
        const v = c / 100
        return `${v > 0 ? '+' : ''}${money(v)}`
      }
      const pbCode = s => String(s ?? '').replace(/\.[A-Z]+$/, '')
      const pbShortName = (name, symbol) => {
        if (PB_SHORT[symbol]) return PB_SHORT[symbol]
        let n = String(name || symbol || '')
        for (const prefix of PB_PREFIXES) {
          if (n.startsWith(prefix) && n.length > prefix.length + 3) { n = n.slice(prefix.length); break }
        }
        return n.length > 9 ? `${n.slice(0, 8)}…` : n
      }
      const pbToneClass = v => !isFiniteNumber(v) ? '' : v > 0 ? 'pt-up' : v < 0 ? 'pt-down' : ''
      const pbToneColor = v => !isFiniteNumber(v) ? 'var(--pb-muted)' : v > 0 ? 'var(--pb-up)' : v < 0 ? 'var(--pb-down)' : 'var(--pb-muted)'

      /** Symbol → colour: current holdings by weight, then any historical symbols, cash always grey. */
      function pbColorMap(board) {
        const map = { CASH: CASH_COLOR, RECEIVABLE: RECEIVABLE_COLOR }
        let i = 0
        const holdings = [...board.holdings].sort((a, b) => b.weightPct - a.weightPct)
        for (const h of holdings) { map[h.symbol] = PALETTE[i % PALETTE.length]; i += 1 }
        for (const symbol of Object.keys(board.symbolNames || {})) {
          if (symbol in map) continue
          map[symbol] = PALETTE[i % PALETTE.length]; i += 1
        }
        return map
      }
      const pbEmpty = (text) => `<div class="pb-chart-empty">${pbEsc(text)}</div>`

      /** Display-order cards for the curated 9-chart library: a drawn concept thumbnail plus one factual caption. */
      const PB_CARDS = [
        { id: 'performance-curve', title: '净值曲线', description: '组合累计净值、回撤与基准同期走势。' },
        { id: 'holding-contribution-waterfall', title: '贡献瀑布', description: '按标的拆解盈亏贡献，并汇总总盈亏。' },
        { id: 'return-activity-calendar', title: '交易日历', description: '按日呈现收益强弱与买卖调仓记录。' },
        { id: 'treemap', title: '持仓矩形树图', description: '以面积表示仓位权重，颜色表示收益率。' },
        { id: 'daily-histogram', title: '日收益分布直方图', description: '统计各日收益区间出现的天数与占比。' },
        { id: 'decision-nav', title: '决策点净值图', description: '在净值曲线上标出成交日期与批次规模。' },
        { id: 'decision-timeline', title: '决策批次时间线', description: '按日期列出成交明细、金额与下单备注。' },
        { id: 'weight-drift', title: '持仓权重漂移图', description: '展示各标的与现金权重随时间的演变。' },
        { id: 'correlation-matrix', title: '持仓相关性热力图', description: '用相关系数矩阵展示持仓日收益的联动。' },
      ]
      /** One tiny drawn concept per library entry. These are schematic glyphs, never data. */
      const PB_THUMBS = {
        'performance-curve': `<svg viewBox="0 0 80 46" fill="none" aria-hidden="true"><line x1="8" y1="37" x2="74" y2="37" stroke="var(--pb-line)" stroke-dasharray="2 3"/><path d="M8 34 L18 30 L27 32 L36 22 L46 25 L56 16 L66 19 L74 11" stroke="var(--pb-accent)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 35 L18 33 L27 34 L38 30 L48 31 L60 28 L74 26" stroke="var(--pb-teal)" stroke-width="1.3" stroke-dasharray="3 2" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 40 L18 39 L27 40 L36 37 L46 39 L56 36 L66 38 L74 35 L74 44 L8 44 Z" fill="var(--pb-down)" fill-opacity=".22"/><line x1="8" y1="44" x2="74" y2="44" stroke="var(--pb-line-soft)"/></svg>`,
        'holding-contribution-waterfall': `<svg viewBox="0 0 80 46" fill="none" aria-hidden="true"><line x1="8" y1="40" x2="73" y2="40" stroke="var(--pb-line)"/><rect x="10" y="27" width="10" height="13" rx="2" fill="var(--pb-accent)" fill-opacity=".9"/><rect x="25" y="19" width="10" height="13" rx="2" fill="var(--pb-accent)" fill-opacity=".75"/><rect x="40" y="23" width="10" height="11" rx="2" fill="var(--pb-down)" fill-opacity=".8"/><rect x="58" y="12" width="12" height="28" rx="2" fill="var(--pb-up)"/><path d="M20 27 H25 M35 23 H40 M50 31 H58" stroke="var(--pb-line)" stroke-dasharray="2 2"/><path d="M12 22 L17 18 M42 18 L47 20" stroke="var(--pb-card)" stroke-width="1" opacity=".55"/></svg>`,
        'return-activity-calendar': `<svg viewBox="0 0 80 46" fill="none" aria-hidden="true"><g><rect x="14" y="9" width="9" height="8" rx="2" fill="var(--pb-down)" fill-opacity=".38"/><rect x="25" y="9" width="9" height="8" rx="2" fill="var(--pb-line-soft)"/><rect x="36" y="9" width="9" height="8" rx="2" fill="var(--pb-accent)" fill-opacity=".88"/><rect x="47" y="9" width="9" height="8" rx="2" fill="var(--pb-accent)" fill-opacity=".26"/><rect x="58" y="9" width="9" height="8" rx="2" fill="var(--pb-down)" fill-opacity=".8"/><rect x="14" y="19" width="9" height="8" rx="2" fill="var(--pb-down)" fill-opacity=".65"/><rect x="25" y="19" width="9" height="8" rx="2" fill="var(--pb-accent)" fill-opacity=".5"/><rect x="36" y="19" width="9" height="8" rx="2" fill="var(--pb-accent)" fill-opacity=".72"/><rect x="47" y="19" width="9" height="8" rx="2" fill="var(--pb-down)" fill-opacity=".5"/><rect x="58" y="19" width="9" height="8" rx="2" fill="var(--pb-accent)" fill-opacity=".36"/><rect x="14" y="29" width="9" height="8" rx="2" fill="var(--pb-line-soft)"/><rect x="25" y="29" width="9" height="8" rx="2" fill="var(--pb-down)" fill-opacity=".7"/><rect x="36" y="29" width="9" height="8" rx="2" fill="var(--pb-accent)" fill-opacity=".3"/><rect x="47" y="29" width="9" height="8" rx="2" fill="var(--pb-accent)" fill-opacity=".82"/><rect x="58" y="29" width="9" height="8" rx="2" fill="var(--pb-down)" fill-opacity=".24"/><circle cx="62.5" cy="33" r="3.2" fill="var(--pb-accent)" stroke="var(--pb-card)" stroke-width="1"/></g></svg>`,
        'treemap': `<svg viewBox="0 0 80 46" fill="none" aria-hidden="true"><rect x="9" y="8" width="30" height="30" rx="3" fill="var(--pb-accent)" fill-opacity=".28"/><rect x="41" y="8" width="30" height="13" rx="3" fill="var(--pb-teal)" fill-opacity=".3"/><rect x="41" y="23" width="17" height="15" rx="3" fill="var(--pb-down)" fill-opacity=".52"/><rect x="60" y="23" width="11" height="15" rx="3" fill="var(--pb-accent)" fill-opacity=".55"/><path d="M14 15 H33 M14 20 H27" stroke="var(--pb-card)" stroke-width="1.4" opacity=".7"/><path d="M45 14 H62 M45 29 H52" stroke="var(--pb-card)" stroke-width="1.2" opacity=".55"/></svg>`,
        'daily-histogram': `<svg viewBox="0 0 80 46" fill="none" aria-hidden="true"><line x1="9" y1="39" x2="72" y2="39" stroke="var(--pb-line)"/><rect x="11" y="32" width="7" height="7" rx="1.5" fill="var(--pb-down)" fill-opacity=".55"/><rect x="20" y="27" width="7" height="12" rx="1.5" fill="var(--pb-down)" fill-opacity=".7"/><rect x="30" y="20" width="7" height="19" rx="1.5" fill="var(--pb-accent)" fill-opacity=".45"/><rect x="40" y="11" width="7" height="28" rx="1.5" fill="var(--pb-accent)" fill-opacity=".8"/><rect x="50" y="18" width="7" height="21" rx="1.5" fill="var(--pb-accent)" fill-opacity=".5"/><rect x="60" y="26" width="7" height="13" rx="1.5" fill="var(--pb-accent)" fill-opacity=".32"/><line x1="44" y1="8" x2="44" y2="39" stroke="var(--pb-ink)" stroke-width=".9" stroke-dasharray="2 2" opacity=".6"/></svg>`,
        'decision-nav': `<svg viewBox="0 0 80 46" fill="none" aria-hidden="true"><line x1="8" y1="37" x2="73" y2="37" stroke="var(--pb-line-soft)" stroke-dasharray="2 3"/><path d="M8 35 L17 31 L25 33 L34 24 L43 27 L51 18 L60 22 L69 17 L74 14" stroke="var(--pb-accent)" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><circle cx="25" cy="33" r="4.2" fill="var(--pb-accent)" fill-opacity=".2" stroke="var(--pb-accent)" stroke-width="1.4"/><circle cx="51" cy="18" r="3.6" fill="var(--pb-teal)" fill-opacity=".2" stroke="var(--pb-teal)" stroke-width="1.4"/><line x1="25" y1="27" x2="25" y2="13" stroke="var(--pb-accent)" stroke-dasharray="1 2"/><line x1="51" y1="13" x2="51" y2="7" stroke="var(--pb-teal)" stroke-dasharray="1 2"/></svg>`,
        'decision-timeline': `<svg viewBox="0 0 80 46" fill="none" aria-hidden="true"><line x1="21" y1="8" x2="21" y2="39" stroke="var(--pb-line)"/><circle cx="21" cy="13" r="3.4" fill="var(--pb-accent)" stroke="var(--pb-card)" stroke-width="1.2"/><circle cx="21" cy="25" r="3.4" fill="var(--pb-teal)" stroke="var(--pb-card)" stroke-width="1.2"/><circle cx="21" cy="36" r="3.4" fill="#7a5bbf" stroke="var(--pb-card)" stroke-width="1.2"/><rect x="29" y="7" width="38" height="12" rx="3" fill="var(--pb-surface)" stroke="var(--pb-line-soft)"/><rect x="29" y="21" width="33" height="10" rx="3" fill="var(--pb-surface)" stroke="var(--pb-line-soft)"/><rect x="29" y="33" width="38" height="9" rx="3" fill="var(--pb-surface)" stroke="var(--pb-line-soft)"/><path d="M34 13 H55 M34 26 H49 M34 37 H54" stroke="var(--pb-line)" stroke-width="1.5" stroke-linecap="round"/></svg>`,
        'weight-drift': `<svg viewBox="0 0 80 46" fill="none" aria-hidden="true"><path d="M8 40 L20 36 L32 32 L44 27 L56 21 L74 14 L74 40 Z" fill="var(--pb-accent)" fill-opacity=".82"/><path d="M8 21 L20 22 L32 21 L44 18 L56 17 L74 15 L74 14 L56 21 L44 27 L32 32 L20 36 L8 40 Z" fill="var(--pb-teal)" fill-opacity=".74"/><path d="M8 9 L20 10 L32 11 L44 12 L56 12 L74 13 L74 15 L56 17 L44 18 L32 21 L20 22 L8 21 Z" fill="var(--pb-accent)" fill-opacity=".3"/><line x1="8" y1="8" x2="8" y2="40" stroke="var(--pb-line-soft)"/><line x1="8" y1="40" x2="74" y2="40" stroke="var(--pb-line-soft)"/></svg>`,
        'correlation-matrix': `<svg viewBox="0 0 80 46" fill="none" aria-hidden="true"><rect x="18" y="6" width="13" height="11" rx="2.5" fill="var(--pb-accent)" fill-opacity=".9"/><rect x="33" y="6" width="13" height="11" rx="2.5" fill="var(--pb-accent)" fill-opacity=".3"/><rect x="48" y="6" width="13" height="11" rx="2.5" fill="var(--pb-teal)" fill-opacity=".5"/><rect x="18" y="19" width="13" height="11" rx="2.5" fill="var(--pb-accent)" fill-opacity=".3"/><rect x="33" y="19" width="13" height="11" rx="2.5" fill="var(--pb-accent)" fill-opacity=".9"/><rect x="48" y="19" width="13" height="11" rx="2.5" fill="var(--pb-accent)" fill-opacity=".55"/><rect x="18" y="32" width="13" height="9" rx="2.5" fill="var(--pb-teal)" fill-opacity=".5"/><rect x="33" y="32" width="13" height="9" rx="2.5" fill="var(--pb-accent)" fill-opacity=".55"/><rect x="48" y="32" width="13" height="9" rx="2.5" fill="var(--pb-accent)" fill-opacity=".9"/><path d="M6 11 H12 M6 24 H12 M6 36 H12" stroke="var(--pb-line)" stroke-width="1.5" stroke-linecap="round"/><path d="M24 43 H30 M39 43 H45 M54 43 H60" stroke="var(--pb-line)" stroke-width="1.5" stroke-linecap="round"/></svg>`,
      }
      const PB_BY_ID = Object.fromEntries(PB_CARDS.map(card => [card.id, card]))
      const PB_DEFAULT_LEFT = []
      const PB_DEFAULT_RIGHT = ['performance-curve', 'holding-contribution-waterfall', 'return-activity-calendar']
      const PB_DEFAULT_SPLIT = 0.6
      const PB_SPLIT_MIN = 0.40
      const PB_SPLIT_MAX = 0.68

      /* ---------------------------------------------------------------- charts */

      function pbTipBox(titleHtml, bodyHtml, noteHtml = '') {
        return `<div class="pb-tip-title">${titleHtml}</div>${bodyHtml}${noteHtml ? `<div class="pb-tip-note">${noteHtml}</div>` : ''}`
      }
      const pbTipRowHtml = (labelHtml, valueHtml, tone = '') => `<div class="pb-tip-row"><span>${labelHtml}</span><b${tone ? ` class="${tone}"` : ''}>${valueHtml}</b></div>`
      const pbTipNoteHtml = html => `<div class="pb-tip-note">${html}</div>`
      const pbTipSepHtml = '<div class="pb-tip-sep"></div>'
      const pbTipSubHtml = text => `<div class="pb-tip-sub">${text}</div>`

      function pbRenderPerformance(b, compact) {
        const s = b.series || []
        if (s.length === 0) return pbEmpty('暂无净值数据')
        const bench = b.benchmark && Array.isArray(b.benchmark.points) && b.benchmark.points.length ? b.benchmark : null
        const n = s.length
        const retP = s.map(p => p.totalReturn)
        const benchMap = new Map(bench ? bench.points.map(p => [p.date, p.index - 1]) : [])
        const benchPts = bench ? s.map((p, i) => ({ i, ret: benchMap.get(p.date) })).filter(pt => Number.isFinite(pt.ret)) : []
        const hasBench = bench !== null && benchPts.length > 0
        const firstBenchIndex = hasBench ? benchPts[0].i : 0
        const lastBenchIndex = hasBench ? benchPts[benchPts.length - 1].i : n - 1
        const W = compact ? 520 : 620
        const H = compact ? 296 : 322
        const L = 48, R = compact ? 54 : 58, T = 26, mainH = compact ? 150 : 170, gap = compact ? 32 : 36, ddH = compact ? 43 : 46
        const pw = W - L - R
        const x = i => n <= 1 ? L + pw / 2 : L + i / (n - 1) * pw
        const retB = hasBench ? benchPts.map(pt => pt.ret) : []
        const benchLastRet = hasBench ? retB[retB.length - 1] : null
        const fullCoverage = hasBench && firstBenchIndex === 0
        const benchPeriodRet = hasBench ? (fullCoverage ? benchLastRet : (1 + benchLastRet) / (1 + retB[0]) - 1) : null
        const portfolioPeriodRet = hasBench ? (fullCoverage ? retP[n - 1] : (1 + retP[lastBenchIndex]) / (1 + retP[firstBenchIndex]) - 1) : null
        let lo = Math.min(...retP, ...(hasBench ? retB : []), 0)
        let hi = Math.max(...retP, ...(hasBench ? retB : []), 0)
        const pad = Math.max(0.0012, (hi - lo) * 0.14)
        lo -= pad; hi += pad
        const y = v => T + (hi - v) / (hi - lo) * mainH
        const zero = y(0)
        // Peak/trough metadata for the drawdown explanation popovers.
        let runPeak = 0
        let maxSeen = 0, maxPeak = 0, maxTrough = 0
        for (let i = 1; i < n; i += 1) {
          if (s[i].index >= s[runPeak].index) runPeak = i
          if (s[i].drawdown > maxSeen) { maxSeen = s[i].drawdown; maxPeak = runPeak; maxTrough = i }
        }
        const latestPeak = s[runPeak]
        const lastPoint = s[n - 1]
        let out = ''
        out += `<g><line x1="${L}" y1="12" x2="${L + 16}" y2="12" stroke="var(--pb-accent)" stroke-width="2.1"/><text x="${L + 21}" y="16" font-size="10.5" fill="var(--pb-muted)">我的组合</text>`
        if (hasBench) out += `<line x1="${L + 92}" y1="12" x2="${L + 108}" y2="12" stroke="var(--pb-teal)" stroke-width="1.7" stroke-dasharray="6 3"/><text x="${L + 113}" y="16" font-size="10.5" fill="var(--pb-muted)">基准 ${pbEsc(bench.name)}</text>`
        out += '</g>'
        for (const t of [hi, 0, lo]) {
          out += `<line x1="${L}" y1="${y(t).toFixed(1)}" x2="${W - R}" y2="${y(t).toFixed(1)}" stroke="${t === 0 ? 'var(--pb-line)' : 'var(--pb-line-soft)'}" stroke-dasharray="${t === 0 ? '4 4' : ''}"/><text x="${L - 8}" y="${(y(t) + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--pb-faint)">${pbSignedPct(t, 2)}</text>`
        }
        const pathP = s.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(retP[i]).toFixed(1)}`).join(' ')
        const areaP = `${pathP} L${x(n - 1).toFixed(1)},${zero.toFixed(1)} L${x(0).toFixed(1)},${zero.toFixed(1)} Z`
        out += `<path d="${areaP}" fill="rgba(207,86,35,.07)"/>`
        if (hasBench) {
          const pathB = benchPts.map((pt, j) => `${j === 0 ? 'M' : 'L'}${x(pt.i).toFixed(1)},${y(pt.ret).toFixed(1)}`).join(' ')
          out += `<path d="${pathB}" fill="none" stroke="var(--pb-teal)" stroke-width="1.6" stroke-dasharray="6 3" stroke-linejoin="round"/>`
        }
        out += `<path d="${pathP}" fill="none" stroke="var(--pb-accent)" stroke-width="2.1" stroke-linejoin="round"/>`
        const yP = y(retP[n - 1])
        out += `<circle cx="${x(n - 1).toFixed(1)}" cy="${yP.toFixed(1)}" r="3.6" fill="var(--pb-accent)" stroke="var(--pb-card)" stroke-width="1.3"/>`
        let labelPY = yP + 3
        let labelBY = null
        if (hasBench) {
          const yB = y(benchLastRet)
          labelBY = yB + 3
          if (lastBenchIndex === n - 1 && Math.abs(labelPY - labelBY) < 12) {
            if (yP <= yB) { labelPY = yP - 2; labelBY = yB + 11 } else { labelBY = yB - 2; labelPY = yP + 11 }
          }
          out += `<circle cx="${x(lastBenchIndex).toFixed(1)}" cy="${yB.toFixed(1)}" r="3.4" fill="var(--pb-teal)" stroke="var(--pb-card)" stroke-width="1.3"/><text x="${x(lastBenchIndex) + (lastBenchIndex === n - 1 ? 12 : -8)}" y="${(lastBenchIndex === n - 1 ? labelBY : yB - 8).toFixed(1)}" text-anchor="${lastBenchIndex === n - 1 ? 'start' : 'end'}" font-size="10.5" font-weight="650" fill="var(--pb-teal)">${pbSignedPct(benchLastRet)}</text>`
        }
        out += `<text x="${W - R + 8}" y="${labelPY.toFixed(1)}" font-size="10.5" font-weight="650" fill="var(--pb-accent)">${pbSignedPct(retP[n - 1])}</text>`
        const ddTop = T + mainH + gap
        const ddMax = Math.max(...s.map(p => p.drawdown), 0.0001)
        const ddY = d => ddTop + d / ddMax * ddH
        const ddPts = s.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${ddY(p.drawdown).toFixed(1)}`).join(' ')
        const ddArea = `${ddPts} L${x(n - 1).toFixed(1)},${ddTop} L${x(0).toFixed(1)},${ddTop} Z`
        out += `<text x="${L}" y="${(ddTop - 7).toFixed(1)}" font-size="9.8" fill="var(--pb-muted)">回撤水下图 · 最大回撤 ${pbPct(b.maxDrawdownPct)}</text>`
        out += `<line x1="${L}" y1="${ddTop}" x2="${W - R}" y2="${ddTop}" stroke="var(--pb-line)"/><path d="${ddArea}" fill="rgba(47,107,71,.22)"/><path d="${ddPts}" fill="none" stroke="var(--pb-down)" stroke-width="1.3"/>`
        const mid = s[Math.floor((n - 1) / 2)]
        out += `<text x="${L}" y="${H - 9}" font-size="9.5" fill="var(--pb-faint)">${s[0].date.slice(5)}</text>`
        if (n > 2) out += `<text x="${x(Math.floor((n - 1) / 2)).toFixed(1)}" y="${H - 9}" text-anchor="middle" font-size="9.5" fill="var(--pb-faint)">${mid.date.slice(5)}</text>`
        out += `<text x="${W - R}" y="${H - 9}" text-anchor="end" font-size="9.5" fill="var(--pb-faint)">${s[n - 1].date.slice(5)}</text>`
        const tipSince = pbTipBox('成立以来',
          pbTipRowHtml('区间', `${pbEsc(s[0].date)} → ${pbEsc(s[n - 1].date)}`) +
          pbTipRowHtml('观察点', `${n} 个`) +
          pbTipRowHtml('累计收益', pbSignedPct(lastPoint.totalReturn), pbToneClass(lastPoint.totalReturn)),
          '累计收益以初始资金为基准，按时间加权剔除出入金；“当前回撤”则以历史高点为基准，两者不是同一参照。')
        const tipMax = pbTipBox(`最大回撤 ${pbPct(b.maxDrawdownPct)}`,
          maxSeen > 0
            ? pbTipRowHtml('阶段高点', `${pbEsc(s[maxPeak].date)} · ${pbSignedPct(s[maxPeak].totalReturn)}`) +
              pbTipRowHtml('阶段低点', `${pbEsc(s[maxTrough].date)} · ${pbSignedPct(s[maxTrough].totalReturn)}`) +
              pbTipRowHtml('高点 → 低点', pbPct(maxSeen))
            : pbTipRowHtml('阶段表现', '尚未从高点回落'),
          '最大回撤 = 从阶段高点到其后低点的最大跌幅；即使最终累计盈利，中途有过回落也会显示。')
        const tipCurrent = pbTipBox(`当前回撤 ${pbPct(b.currentDrawdownPct)}`,
          b.currentDrawdownPct > 0
            ? pbTipRowHtml('距前高回落', pbPct(b.currentDrawdownPct)) +
              pbTipRowHtml('前高日期', `${pbEsc(latestPeak.date)} · ${pbSignedPct(latestPeak.totalReturn)}`) +
              pbTipRowHtml('当前累计', pbSignedPct(lastPoint.totalReturn), pbToneClass(lastPoint.totalReturn))
            : pbTipRowHtml('当前状态', '正处历史高点'),
          '当前回撤 = 1 − 当前增长指数 ÷ 此前最高增长指数。即使累计仍盈利，只要没有创新高，就会有当前回撤；创新高时才归零。')
        const chips = [
          `<span class="pb-chip pb-chip-info" tabindex="0" data-tip="${pbEsc(tipSince)}">成立以来 <b style="color:${pbToneColor(retP[n - 1])}">${pbSignedPct(retP[n - 1])}</b></span>`,
          `<span class="pb-chip pb-chip-info" tabindex="0" data-tip="${pbEsc(tipMax)}">最大回撤 <b>${pbPct(b.maxDrawdownPct)}</b></span>`,
          `<span class="pb-chip pb-chip-info" tabindex="0" data-tip="${pbEsc(tipCurrent)}">当前回撤 <b>${pbPct(b.currentDrawdownPct)}</b></span>`,
        ]
        if (hasBench) {
          const tipBench = pbTipBox(`基准同期 · ${pbEsc(bench.name)}`,
            pbTipRowHtml('基准代码', pbEsc(bench.symbol)) +
            pbTipRowHtml('基准同期', pbSignedPct(benchPeriodRet), pbToneClass(benchPeriodRet)) +
            pbTipRowHtml('组合同期', pbSignedPct(portfolioPeriodRet), pbToneClass(portfolioPeriodRet)),
            fullCoverage ? '基准与组合同期累计收益直接比较；取真实收盘行情。' : '基准仅覆盖后段共同区间：此处显示共同区间内的基准收益，不与账户此前累计收益混算。')
          const tipEdge = pbTipBox('相对基准',
            pbTipRowHtml('相对基准', pbSignedPct(portfolioPeriodRet - benchPeriodRet), pbToneClass(portfolioPeriodRet - benchPeriodRet)),
            '相对基准 = 共同区间内组合收益 − 基准收益；正值表示跑赢基准。')
          chips.push(`<span class="pb-chip pb-chip-info" tabindex="0" data-tip="${pbEsc(tipBench)}">基准同期 <b style="color:${pbToneColor(benchPeriodRet)}">${pbSignedPct(benchPeriodRet)}</b></span>`)
          chips.push(`<span class="pb-chip pb-chip-info" tabindex="0" data-tip="${pbEsc(tipEdge)}">相对基准 <b>${pbSignedPct(portfolioPeriodRet - benchPeriodRet)}</b></span>`)
        }
        const note = hasBench
          ? `上：组合净值与基准 ${pbEsc(bench.name)}（${pbEsc(bench.symbol)}）同轴对比；下：组合自身回撤水下图。组合为账本日终快照 + 当前估值；基准为真实收盘行情。${benchPts.length < n ? `基准行情仅覆盖 ${pbEsc(bench.points[0].date)} 起的共同区间。` : ''}悬停或聚焦曲线可查看逐日明细。`
          : `上：组合净值；下：回撤水下图。组合为账本日终快照 + 当前估值${b.benchmarkNotice ? `；${pbEsc(b.benchmarkNotice)}，暂不展示基准线` : '；基准行情暂不可用，暂不展示基准线'}。悬停或聚焦曲线可查看逐日明细。`
        const hits = s.map((p, i) => {
          const left = i === 0 ? L : (x(i - 1) + x(i)) / 2
          const right = i === n - 1 ? W - R : (x(i) + x(i + 1)) / 2
          let body = pbTipRowHtml('累计收益', pbSignedPct(p.totalReturn), pbToneClass(p.totalReturn)) +
            pbTipRowHtml('当日收益', isFiniteNumber(p.dailyReturn) ? pbSignedPct(p.dailyReturn) : '—', pbToneClass(p.dailyReturn)) +
            pbTipRowHtml('当日回撤', pbPct(p.drawdown)) +
            pbTipRowHtml('组合市值', `¥${cents(p.equityCents)}`)
          if (hasBench) {
            const br = benchMap.get(p.date)
            if (Number.isFinite(br)) body += pbTipSepHtml + pbTipRowHtml('基准同期', pbSignedPct(br), pbToneClass(br)) + pbTipRowHtml('相对基准', pbSignedPct(p.totalReturn - br), pbToneClass(p.totalReturn - br))
          }
          const tip = pbTipBox(`${pbEsc(p.date)} · 组合`, body, '累计收益为时间加权净值；回撤相对此前最高增长指数。')
          return `<rect class="pb-hit" tabindex="0" role="img" aria-label="${pbEsc(p.date)} 净值明细" x="${left.toFixed(1)}" y="${T}" width="${Math.max(1, right - left).toFixed(1)}" height="${(ddTop + ddH - T).toFixed(1)}" fill="transparent" pointer-events="all" data-tip="${pbEsc(tip)}" data-cross-x="${x(i).toFixed(1)}"/>`
        }).join('')
        const cross = `<line class="pb-crosshair" x1="-10" y1="${T}" x2="-10" y2="${ddTop + ddH}"/>`
        return `<div class="pb-hover-chart" data-pb-cross="performance"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="净值、基准对比与回撤水下图">${out}${cross}${hits}</svg></div><div class="pb-chips">${chips.join('')}</div><div class="pb-note">${note}</div>`
      }

      function pbRenderContribution(b, compact) {
        const attr = b.attribution || { items: [], otherCents: 0 }
        if (attr.items.length === 0 && Math.abs(attr.otherCents) < 0.5) return pbEmpty('暂无成交与持仓贡献')
        const maxBars = compact ? 7 : 8
        let items = attr.items.map(it => ({ name: pbShortName(it.name, it.symbol), symbol: it.symbol, value: it.pnlCents / 100, closed: it.closed === true, marketValueCents: it.marketValueCents }))
        let residual = attr.otherCents / 100
        if (items.length > maxBars) {
          residual += items.slice(maxBars).reduce((sum, it) => sum + it.value, 0)
          items = items.slice(0, maxBars)
        }
        if (Math.abs(residual) >= 0.005) items.push({ name: '其他', symbol: '其他', value: residual })
        let cum = 0
        const bars = items.map(p => { const before = cum; cum += p.value; return { ...p, before, after: cum, delta: p.value } })
        const total = b.pnlCents / 100
        const W = compact ? 520 : 620, H = compact ? 262 : 280
        const L = 48, R = compact ? 16 : 22, T = 30, B = compact ? 50 : 56
        const pw = W - L - R, ph = H - T - B
        const vals = bars.flatMap(x => [x.before, x.after, 0]).concat([total, 0])
        let lo = Math.min(...vals), hi = Math.max(...vals)
        const pad = Math.max(1, (hi - lo) * 0.16); lo -= pad; hi += pad
        const y = v => T + (hi - v) / (hi - lo) * ph
        const zeroY = y(0)
        const step = pw / (bars.length + 1)
        const bw = Math.min(42, step * 0.56)
        const axisFont = compact ? 8.8 : 9.6
        let out = `<line x1="${L}" y1="${zeroY.toFixed(1)}" x2="${W - R}" y2="${zeroY.toFixed(1)}" stroke="var(--pb-line)"/>`
        for (const t of [lo, 0, hi]) out += `<text x="${L - 8}" y="${(y(t) + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--pb-faint)">${signed(t)}</text>`
        let prevAfter = null
        bars.forEach((bar, i) => {
          const cx = L + step * (i + 0.5), x = cx - bw / 2
          const topVal = Math.max(bar.before, bar.after), bottomVal = Math.min(bar.before, bar.after)
          const yTop = y(topVal), yBottom = y(bottomVal)
          const h = Math.max(1.2, Math.abs(yBottom - yTop))
          if (prevAfter !== null) {
            const py = y(prevAfter)
            out += `<line x1="${(L + step * (i - 0.5) + bw / 2).toFixed(1)}" y1="${py.toFixed(1)}" x2="${x.toFixed(1)}" y2="${py.toFixed(1)}" stroke="var(--pb-line)" stroke-dasharray="3 3"/>`
          }
          const col = bar.delta > 0 ? 'var(--pb-accent)' : bar.delta < 0 ? 'var(--pb-down)' : 'var(--pb-faint)'
          let barBody = pbTipRowHtml('贡献金额', `${signed(bar.delta)} 元`, pbToneClass(bar.delta)) + pbTipRowHtml('累计贡献至此', `${signed(bar.after)} 元`, pbToneClass(bar.after))
          if (bar.symbol !== '其他') {
            barBody += pbTipRowHtml('持仓状态', bar.closed ? '已清仓（保留已实现盈亏与分红）' : '当前持有')
            if (!bar.closed) barBody += pbTipRowHtml('当前市值', `¥${cents(bar.marketValueCents)}`)
          } else {
            barBody += pbTipRowHtml('说明', '未展开的较小贡献与残差合并')
          }
          const barTip = pbTipBox(`${pbEsc(bar.name)}${bar.symbol === '其他' ? '' : `<span class="pb-tip-code">${pbEsc(bar.symbol)}</span>`}`, barBody, '含息口径；已清仓标的仍保留其已实现盈亏与已入账分红。')
          out += `<g data-tip="${pbEsc(barTip)}"><rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="5" fill="${col}" fill-opacity=".86"/></g>`
          const labelY = bar.delta >= 0 ? yTop - 7 : yBottom + 15
          out += `<text x="${cx.toFixed(1)}" y="${labelY.toFixed(1)}" text-anchor="middle" font-size="${compact ? 9.4 : 10.2}" font-weight="650" fill="${col}" style="font-variant-numeric:tabular-nums">${signed(bar.delta)}</text>`
          out += `<text x="${cx.toFixed(1)}" y="${H - 11}" text-anchor="middle" font-size="${axisFont}" fill="var(--pb-muted)">${pbEsc(bar.name)}</text>`
          prevAfter = bar.after
        })
        const totalBw = Math.min(bw * 1.18, step * 0.76)
        const cx = L + step * (bars.length + 0.5), x = cx - totalBw / 2
        const totalColor = total > 0 ? 'var(--pb-up)' : total < 0 ? 'var(--pb-down)' : 'var(--pb-faint)'
        const yTotal = y(total), hTotal = Math.max(1.2, Math.abs(yTotal - zeroY))
        out += `<line x1="${(L + step * (bars.length - 0.5) + bw / 2).toFixed(1)}" y1="${y(prevAfter ?? 0).toFixed(1)}" x2="${x.toFixed(1)}" y2="${y(prevAfter ?? 0).toFixed(1)}" stroke="var(--pb-line)" stroke-dasharray="3 3"/>`
        const totalPos = bars.filter(bar => bar.delta > 0).length, totalNeg = bars.filter(bar => bar.delta < 0).length
        const totalTip = pbTipBox('组合合计 · 含息',
          pbTipRowHtml('累计盈亏', `${signed(total)} 元`, pbToneClass(total)) +
          pbTipRowHtml('正贡献 / 负贡献', `${totalPos} 只 / ${totalNeg} 只`) +
          pbTipRowHtml('构成', '当前持仓 + 已清仓盈亏 + 分红/利息 + 残差'),
          '合计柱本身也按总盈亏正负着色；加宽、实色与加粗标签表示汇总，不改变前述逐标的贡献。')
        out += `<g data-tip="${pbEsc(totalTip)}"><rect x="${x.toFixed(1)}" y="${Math.min(yTotal, zeroY).toFixed(1)}" width="${totalBw.toFixed(1)}" height="${hTotal.toFixed(1)}" rx="5" fill="${totalColor}" stroke="${totalColor}" stroke-width="1.2" stroke-opacity=".35"/></g>`
        out += `<text x="${cx.toFixed(1)}" y="${(total > 0 ? yTotal - 7 : total < 0 ? yTotal + 15 : yTotal - 7).toFixed(1)}" text-anchor="middle" font-size="${compact ? 9.8 : 10.8}" font-weight="700" fill="${totalColor}">${signed(total)}</text>`
        out += `<text x="${cx.toFixed(1)}" y="${H - 11}" text-anchor="middle" font-size="${compact ? 9.4 : 10.5}" font-weight="700" fill="${totalColor}">合计</text>`
        const pos = items.filter(it => it.value > 0).length, neg = items.filter(it => it.value < 0).length
        const truncated = attr.items.length > maxBars
        const note = `按贡献绝对值从大到小排列 · 含息口径；已清仓标的的已实现盈亏与分红已计入对应标的。${truncated ? `仅展开前 ${maxBars} 大贡献，其余合并为「其他」。` : ''}`
        return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="贡献瀑布图">${out}</svg><div class="pb-chips"><span class="pb-chip">正贡献 <b>${pos}</b></span><span class="pb-chip">负贡献 <b>${neg}</b></span><span class="pb-chip">合计 <b>${signed(total)} 元</b></span></div><div class="pb-note">${note}</div>`
      }

      function pbRenderCalendar(b) {
        const returns = new Map()
        const seriesByDate = new Map()
        for (const p of b.series || []) {
          seriesByDate.set(p.date, p)
          if (isFiniteNumber(p.dailyReturn)) returns.set(p.date, p.dailyReturn)
        }
        const dates = [...returns.keys()].sort()
        if (dates.length === 0) return pbEmpty('暂无日收益数据')
        const first = dates[0], last = dates[dates.length - 1]
        const firstDate = new Date(`${first}T00:00:00Z`), lastDate = new Date(`${last}T00:00:00Z`)
        const weekStart = d => { const x = new Date(d); x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); return x }
        const endMonday = weekStart(lastDate)
        // Show a stable rolling window of 17 weeks ending with the latest observation.
        // Dates before the ledger begins are deliberately neutral grey ("no record"),
        // not coloured as 0% return and not counted in any statistics.
        let cursor = new Date(endMonday); cursor.setUTCDate(cursor.getUTCDate() - 16 * 7)
        const eventsByDate = new Map((b.tradeDays || []).map(day => [day.date, day]))
        const displayReturns = []
        const weeks = []
        while (cursor <= endMonday) {
          const days = []
          for (let k = 0; k < 5; k += 1) {
            const d = new Date(cursor); d.setUTCDate(cursor.getUTCDate() + k)
            const iso = d.toISOString().slice(0, 10)
            const kind = iso < first ? 'before' : iso > last ? 'future' : 'range'
            const ret = kind === 'range' ? returns.get(iso) : undefined
            const trade = kind === 'range' ? (eventsByDate.get(iso) || null) : null
            days.push({ iso, kind, ret, trade })
            if (isFiniteNumber(ret)) displayReturns.push(ret)
          }
          weeks.push(days)
          cursor = new Date(cursor); cursor.setUTCDate(cursor.getUTCDate() + 7)
        }
        const maxAbs = Math.max(...displayReturns.map(v => Math.abs(v)), 0.0005)
        const eventSide = day => {
          const buys = day.actions.filter(a => a.side === 'buy').length
          const sells = day.actions.length - buys
          return buys > 0 && sells > 0 ? 'mix' : buys > 0 ? 'buy' : 'sell'
        }
        const eventMark = day => {
          const side = eventSide(day)
          return side === 'mix' ? '调' : side === 'buy' ? '买' : '卖'
        }
        const actionHtml = trade => {
          let body = pbTipSepHtml + pbTipSubHtml(`成交批次 · ${trade.count} 笔`)
          for (const a of trade.actions.slice(0, 6)) {
            const name = a.name || pbCode(a.symbol)
            body += pbTipRowHtml(`<span class="pb-tip-side ${a.side}">${a.side === 'buy' ? '买' : '卖'}</span>${pbEsc(name)} <span class="pb-tip-mono">${a.qty.toLocaleString('zh-CN')}${pbEsc(a.unit || '')} @ ¥${price(a.price, a.price < 1 ? 3 : 2)}</span>`, `¥${money(a.amountCents / 100)}`)
            if (a.note) body += pbTipNoteHtml(`备注：${pbEsc(a.note)}`)
          }
          if (trade.actions.length > 6) body += pbTipNoteHtml(`另有 ${trade.actions.length - 6} 笔成交未展开`)
          return body
        }
        let prevMonth = ''
        const cols = weeks.map(days => {
          const monthAnchor = days.find(d => d.iso.endsWith('-01')) || days[0]
          const month = Number(monthAnchor.iso.slice(5, 7))
          const label = month !== prevMonth ? `${month}月` : ''
          prevMonth = month
          const cells = days.map(({ iso, kind, ret, trade }) => {
            if (kind === 'future') return '<div class="cal2-cell empty"></div>'
            const dayNum = Number(iso.slice(8))
            if (kind === 'before') {
              const tip = pbTipBox(pbEsc(iso), pbTipRowHtml('记录状态', '无记录（账本开始前）'), '灰色只表示这一天还没有账本观察记录，不代表收益为 0%。')
              return `<div class="cal2-cell no-record" data-tip="${pbEsc(tip)}"><span class="cal2-day">${dayNum}</span></div>`
            }
            if (!isFiniteNumber(ret)) {
              let body = pbTipRowHtml('记录状态', '当日无收益记录')
              if (trade) body += actionHtml(trade)
              const tip = pbTipBox(pbEsc(iso), body, '没有日终收益快照；若当天有成交，角标仍会标出。')
              return `<div class="cal2-cell no-data" data-tip="${pbEsc(tip)}"><span class="cal2-day">${dayNum}</span>${trade ? `<span class="cal2-mark ${eventSide(trade)}">${eventMark(trade)}</span>` : ''}</div>`
            }
            const strength = Math.min(1, Math.abs(ret) / maxAbs)
            const alpha = 0.10 + 0.72 * strength
            const bg = ret >= 0 ? `rgba(207,86,35,${alpha.toFixed(2)})` : `rgba(47,107,71,${alpha.toFixed(2)})`
            const ink = alpha > 0.46 ? '#fff' : 'var(--pb-ink)'
            const point = seriesByDate.get(iso)
            let body = pbTipRowHtml('日收益', pbSignedPct(ret), pbToneClass(ret))
            if (point) {
              body += pbTipRowHtml('累计收益', pbSignedPct(point.totalReturn), pbToneClass(point.totalReturn)) + pbTipRowHtml('当日回撤', pbPct(point.drawdown))
            }
            if (trade) {
              body += actionHtml(trade)
            } else {
              body += pbTipSepHtml + pbTipRowHtml('成交批次', '无')
            }
            const tip = pbTipBox(pbEsc(iso), body, '色块 = 当日时间加权收益（红涨绿跌）；角标：买（买入）、卖（卖出）、调（同日有买有卖）。')
            const badge = trade ? `<span class="cal2-mark ${eventSide(trade)}">${eventMark(trade)}</span>` : ''
            return `<div class="cal2-cell${trade ? ' has-event' : ''}" style="background:${bg};color:${ink}" data-tip="${pbEsc(tip)}"><span class="cal2-day">${dayNum}</span>${badge}</div>`
          }).join('')
          return `<div class="cal2-week"><div class="cal2-month">${label}</div>${cells}</div>`
        }).join('')
        const pos = displayReturns.filter(v => v > 0).length
        const mean = displayReturns.reduce((sum, v) => sum + v, 0) / displayReturns.length
        const shownTradeDays = weeks.flat().filter(d => d.trade && d.kind === 'range').map(d => d.trade)
        const buys = shownTradeDays.reduce((sum, d) => sum + d.actions.filter(a => a.side === 'buy').length, 0)
        const sells = shownTradeDays.reduce((sum, d) => sum + d.actions.filter(a => a.side === 'sell').length, 0)
        const sampleNote = displayReturns.length < 20 ? ` 当前仅有 ${displayReturns.length} 个交易日样本，随记账会继续填满。` : ''
        const startNote = `账本自 ${first.slice(5)} 起，灰色日期为账本开始前、无记录；不参与统计。`
        const weekdays = `<div class="cal2-week cal2-weekdays"><div class="cal2-month"></div>${['一', '二', '三', '四', '五'].map(d => `<div class="cal2-wd">${d}</div>`).join('')}</div>`
        return `<div class="cal2-wrap"><div class="cal2-weeks" style="--pb-weeks:${weeks.length}">${weekdays}${cols}</div></div>
          <div class="cal2-legend"><span>亏损</span><span class="cal2-scale"><i style="background:rgba(47,107,71,.82)"></i><i style="background:rgba(47,107,71,.44)"></i><i style="background:var(--pb-line-soft)"></i><i style="background:rgba(207,86,35,.42)"></i><i style="background:rgba(207,86,35,.82)"></i></span><span>盈利</span><span class="cal2-key"><span class="cal2-mark buy">买</span>买入</span><span class="cal2-key"><span class="cal2-mark sell">卖</span>卖出</span><span class="cal2-key"><span class="cal2-mark mix">调</span>同日调仓</span></div>
          <div class="pb-chips"><span class="pb-chip">上涨天数 <b>${pos}/${displayReturns.length}</b></span><span class="pb-chip">日均 <b>${pbSignedPct(mean, 3)}</b></span><span class="pb-chip">成交决策日 <b>${shownTradeDays.length} 天</b></span><span class="pb-chip">买入 <b class="pt-up">${buys} 笔</b> · 卖出 <b class="pt-down">${sells} 笔</b></span></div>
          <div class="pb-note">色块 = 当日时间加权收益（红涨绿跌，颜色越深幅度越大）；角标 = 当天成交：买（买入）、卖（卖出）、调（同日有买有卖）。${startNote}${sampleNote}</div>`
      }

      function pbTreemapRects(items, x, y, w, h, out) {
        const list = items.filter(it => it.weight > 0)
        if (list.length === 0) return
        if (list.length === 1) { out.push({ ...list[0], x, y, w, h }); return }
        const total = list.reduce((sum, it) => sum + it.weight, 0)
        let acc = 0, idx = 0
        while (idx < list.length - 1 && acc + list[idx].weight < total / 2) { acc += list[idx].weight; idx += 1 }
        if (idx === 0) idx = 1
        const first = list.slice(0, idx), second = list.slice(idx)
        const fw = first.reduce((sum, it) => sum + it.weight, 0) / total
        const gap = 2
        if (w >= h) { const w1 = Math.max(1, w * fw); pbTreemapRects(first, x, y, w1 - gap, h, out); pbTreemapRects(second, x + w1, y, w - w1, h, out) }
        else { const h1 = Math.max(1, h * fw); pbTreemapRects(first, x, y, w, h1 - gap, out); pbTreemapRects(second, x, y + h1, w, h - h1, out) }
      }

      function pbRenderTreemap(b) {
        const colors = pbColorMap(b)
        const holdings = [...b.holdings].sort((a, c) => c.weightPct - a.weightPct)
        const items = holdings.map(h => ({ symbol: h.symbol, name: pbShortName(h.name, h.symbol), weight: h.weightPct, ret: h.returnPct, color: colors[h.symbol] }))
        if (b.cashPct > 0) items.push({ symbol: 'CASH', name: '现金', weight: b.cashPct, ret: null, color: CASH_COLOR, cash: true })
        const receivablePct = b.equityCents > 0 ? Math.max(0, b.receivableCents || 0) / b.equityCents : 0
        if (receivablePct > 0) items.push({ symbol: 'RECEIVABLE', name: '应收红利', weight: receivablePct, ret: null, color: RECEIVABLE_COLOR, receivable: true })
        if (items.length === 0) return pbEmpty('暂无持仓')
        const outRects = []
        pbTreemapRects(items, 0, 0, 620, 252, outRects)
        const maxRet = Math.max(...b.holdings.map(h => Math.abs(h.returnPct)), 0.01)
        const shapes = outRects.map(r => {
          const pad = 1.2, x = r.x + pad, y = r.y + pad, w = Math.max(0, r.w - 2 * pad), h = Math.max(0, r.h - 2 * pad)
          let fill = 'var(--pb-line-soft)', text = 'var(--pb-ink)'
          if (r.receivable) { fill = RECEIVABLE_COLOR; text = '#2b2115' }
          else if (!r.cash) {
            const strength = Math.min(1, Math.abs(r.ret) / maxRet)
            const alpha = 0.12 + 0.58 * strength
            fill = r.ret >= 0 ? `rgba(207,86,35,${alpha.toFixed(2)})` : `rgba(47,107,71,${alpha.toFixed(2)})`
            text = alpha > 0.47 ? '#fff' : 'var(--pb-ink)'
          }
          const neutral = r.cash || r.receivable
          const showName = w > 112 && h > 46
          const showCode = w > 56 && h > 28
          const displayCode = r.cash ? '现金' : r.receivable ? '应收' : pbCode(r.symbol)
          let content = ''
          if (showName) content += `<text x="${x + 10}" y="${y + 20}" font-size="12.5" font-weight="650" fill="${text}">${pbEsc(r.name)}</text>`
          if (showCode && !showName) content += `<text x="${x + 7}" y="${y + 17}" font-size="10.5" font-weight="650" fill="${text}">${pbEsc(displayCode)}</text>`
          if (h >= 32) {
            const line2 = neutral ? pbPct(r.weight) : (h > 54 ? `${pbPct(r.weight)} · ${pbSignedPct(r.ret)}` : pbPct(r.weight))
            const yy = showName ? y + 37 : (showCode ? y + 30 : y + 16)
            if (showCode || showName) content += `<text x="${x + (showName ? 10 : 7)}" y="${yy}" font-size="10.5" fill="${text}" fill-opacity=".9">${line2}</text>`
          }
          if (neutral && w > 90 && h > 26 && !showName) content += `<text x="${x + 7}" y="${y + 17}" font-size="10.5" fill="${text}">${r.cash ? '现金' : '应收'} ${pbPct(r.weight)}</text>`
          const holding = neutral ? null : b.holdings.find(h => h.symbol === r.symbol)
          const fullName = r.cash ? '现金' : r.receivable ? '应收红利' : (holding?.name || b.symbolNames?.[r.symbol] || r.symbol)
          let treeBody = pbTipRowHtml('市值', r.cash ? `¥${cents(b.cashCents)}` : r.receivable ? `¥${cents(b.receivableCents)}` : `¥${cents(holding?.marketValueCents ?? Math.round(r.weight * b.equityCents))}`) + pbTipRowHtml('占总资产', pbPct(r.weight))
          if (holding) {
            treeBody += pbTipRowHtml('含息浮盈亏', pbSignedCents(holding.pnlCents), pbToneClass(holding.pnlCents)) +
              pbTipRowHtml('含息收益率', pbSignedPct(holding.returnPct), pbToneClass(holding.returnPct)) +
              pbTipRowHtml('价格变动收益率', pbSignedPct(holding.priceReturnPct), pbToneClass(holding.priceReturnPct))
          } else {
            treeBody += pbTipRowHtml('说明', r.receivable ? '应收现金红利，入账前不计入可用现金' : '可用现金，不参与持仓盈亏')
          }
          const treeTip = pbTipBox(`${pbEsc(fullName)}<span class="pb-tip-code">${r.cash ? '现金' : r.receivable ? '应收' : pbEsc(r.symbol)}</span>`, treeBody, r.cash ? '现金按总资产占比占据矩形面积。' : r.receivable ? '应收红利按总资产占比占据矩形面积，尚未到账。' : '矩形面积 = 市值占比；颜色深浅 = 含息收益率方向与幅度（红涨绿跌）。')
          return `<g data-tip="${pbEsc(treeTip)}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${fill}"/>${content}</g>`
        }).join('')
        return `<svg viewBox="0 0 620 252" role="img" aria-label="持仓矩形树图">${shapes}</svg><div class="pb-note">面积 = 市值占比，颜色 = 含息收益率方向与幅度（红涨绿跌）；小方块只写代码，悬停可看全名。现金占比 ${pbPct(b.cashPct)}${receivablePct > 0 ? `，应收红利占比 ${pbPct(receivablePct)}` : ''}。</div>`
      }

      function pbRenderHistogram(b) {
        const days = (b.series || []).map(p => p.dailyReturn).filter(isFiniteNumber)
        if (days.length < 2) return pbEmpty('交易日不足，暂时无法形成收益分布')
        const min = Math.min(...days), max = Math.max(...days)
        let span = max - min
        if (!(span > 0)) span = 0.002
        const raw = span / 12
        const pow = 10 ** Math.floor(Math.log10(raw))
        const nice = [1, 2, 5, 10].map(n => n * pow).find(n => n >= raw) || 10 * pow
        const step = nice
        const lo = Math.floor(min / step) * step
        const hi = Math.ceil(max / step) * step || lo + step
        const safeHi = hi > lo ? hi : lo + step
        const nb = Math.max(1, Math.round((safeHi - lo) / step))
        const counts = new Array(nb).fill(0)
        for (const r of days) { const idx = Math.min(nb - 1, Math.max(0, Math.floor((r - lo) / step))); counts[idx] += 1 }
        const W = 620, H = 238, L = 40, R = 16, T = 20, B = 42
        const pw = W - L - R, ph = H - T - B
        const maxC = Math.max(...counts, 1), bw = pw / nb
        const mean = days.reduce((sum, v) => sum + v, 0) / days.length
        let out = ''
        for (let i = 0; i < nb; i += 1) {
          const center = lo + (i + 0.5) * step
          const h = counts[i] / maxC * ph
          if (counts[i] > 0) {
            const x = L + i * bw + Math.min(1.2, bw * 0.08)
            const w = Math.max(1, bw - Math.min(2.4, bw * 0.16))
            const col = center >= 0 ? 'var(--pb-accent)' : 'var(--pb-down)'
            const rangeTip = pbTipBox('日收益分布',
              pbTipRowHtml('收益区间', `${pbSignedPct(lo + i * step)} ~ ${pbSignedPct(lo + (i + 1) * step)}`) +
              pbTipRowHtml('落入天数', `${counts[i]} 天`) +
              pbTipRowHtml('占观察日', `${(counts[i] / days.length * 100).toFixed(1)}%`),
              `按账本时间加权日收益统计；本图共有 ${days.length} 个交易日样本，分箱宽度 ${pbPct(step, 2)}。`)
            out += `<rect x="${x.toFixed(1)}" y="${(T + ph - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${col}" fill-opacity=".76" data-tip="${pbEsc(rangeTip)}"/>`
          }
        }
        out += `<line x1="${L}" y1="${T + ph}" x2="${W - R}" y2="${T + ph}" stroke="var(--pb-line)"/><line x1="${L}" y1="${T}" x2="${L}" y2="${T + ph}" stroke="var(--pb-line-soft)"/>`
        for (const t of [lo, 0, safeHi]) {
          const xx = L + (t - lo) / (safeHi - lo) * pw
          out += `<line x1="${xx.toFixed(1)}" y1="${T}" x2="${xx.toFixed(1)}" y2="${T + ph}" stroke="${t === 0 ? 'var(--pb-faint)' : 'var(--pb-line-soft)'}" stroke-dasharray="${t === 0 ? '3 3' : ''}"/><text x="${xx.toFixed(1)}" y="${H - 15}" text-anchor="middle" font-size="9.5" fill="var(--pb-faint)">${pbSignedPct(t, 2)}</text>`
        }
        const mx = L + (mean - lo) / (safeHi - lo) * pw
        out += `<line x1="${mx.toFixed(1)}" y1="${T - 3}" x2="${mx.toFixed(1)}" y2="${T + ph}" stroke="var(--pb-ink)" stroke-dasharray="4 3"/><text x="${mx.toFixed(1)}" y="${T - 7}" text-anchor="middle" font-size="9.5" fill="var(--pb-ink)">日均 ${pbSignedPct(mean, 3)}</text>`
        const pos = days.filter(d => d > 0).length
        const extra = days.length < 20 ? ` 样本仅 ${days.length} 个交易日，分布形态仅供参考。` : ''
        return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="日收益分布直方图">${out}</svg><div class="pb-chips"><span class="pb-chip">上涨 <b>${pos}/${days.length}</b></span><span class="pb-chip">日均 <b>${pbSignedPct(mean, 3)}</b></span><span class="pb-chip">最好 <b class="pt-up">${pbSignedPct(max)}</b></span><span class="pb-chip">最差 <b class="pt-down">${pbSignedPct(min)}</b></span></div><div class="pb-note">看波动是否对称、赚钱靠少数大赚日还是多数小赚日。数据来自账本时间加权日收益。${extra}</div>`
      }

      function pbWan(cents) {
        const v = cents / 100 / 10000
        return `${v >= 100 ? v.toFixed(1) : v.toFixed(2)}万`
      }

      function pbRenderDecisionNav(b, compact) {
        const s = b.series || []
        if (s.length === 0) return pbEmpty('暂无净值数据')
        const trades = (b.tradeDays || []).filter(day => s.some(p => p.date === day.date))
        const W = compact ? 520 : 620, H = compact ? 284 : 300
        const L = 50, R = compact ? 46 : 54, T = 32, B = compact ? 42 : 46
        const pw = W - L - R, ph = H - T - B
        const n = s.length
        const x = i => n <= 1 ? L + pw / 2 : L + i / (n - 1) * pw
        const vals = s.map(p => p.totalReturn)
        let lo = Math.min(...vals, 0), hi = Math.max(...vals, 0)
        const pad = Math.max(0.0012, (hi - lo) * 0.20); lo -= pad; hi += pad
        const y = v => T + (hi - v) / (hi - lo) * ph
        const zero = y(0)
        let out = `<line x1="${L}" y1="${zero.toFixed(1)}" x2="${W - R}" y2="${zero.toFixed(1)}" stroke="var(--pb-line)" stroke-dasharray="4 4"/>`
        for (const t of [hi, 0, lo]) out += `<text x="${L - 8}" y="${(y(t) + 3).toFixed(1)}" text-anchor="end" font-size="9.5" fill="var(--pb-faint)">${pbSignedPct(t, 2)}</text>`
        const pts = s.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.totalReturn).toFixed(1)}`).join(' ')
        const area = `${pts} L${x(n - 1).toFixed(1)},${zero.toFixed(1)} L${x(0).toFixed(1)},${zero.toFixed(1)} Z`
        out += `<path d="${area}" fill="rgba(207,86,35,.07)"/><path d="${pts}" fill="none" stroke="var(--pb-accent)" stroke-width="2.1" stroke-linejoin="round"/>`
        const last = s[n - 1]
        out += `<circle cx="${x(n - 1).toFixed(1)}" cy="${y(last.totalReturn).toFixed(1)}" r="3.6" fill="var(--pb-accent)" stroke="var(--pb-card)" stroke-width="1.3"/>`
        const endY = y(last.totalReturn)
        out += `<text x="${W - R}" y="${(endY + (last.totalReturn >= 0 ? -8 : 16)).toFixed(1)}" text-anchor="end" font-size="10.5" font-weight="650" fill="var(--pb-accent)">${pbSignedPct(last.totalReturn)}</text>`
        const maxTrade = Math.max(1, ...trades.map(d => d.buyCents + d.sellCents))
        const showLabel = trades.length <= 6
        for (const day of trades) {
          const idx = s.findIndex(p => p.date === day.date)
          const px = x(idx), py = y(s[idx].totalReturn)
          const total = day.buyCents + day.sellCents
          const r = 5 + 7 * Math.sqrt(total / maxTrade)
          const buyOnly = day.sellCents === 0, sellOnly = day.buyCents === 0
          const col = buyOnly ? 'var(--pb-accent)' : sellOnly ? 'var(--pb-teal)' : '#7a5bbf'
          const topY = Math.max(T - 4, py - 46)
          out += `<line x1="${px.toFixed(1)}" y1="${(py - r - 2).toFixed(1)}" x2="${px.toFixed(1)}" y2="${topY.toFixed(1)}" stroke="${col}" stroke-opacity=".55" stroke-dasharray="2 2"/>`
          out += `<circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${r.toFixed(1)}" fill="${col}" fill-opacity=".20" stroke="${col}" stroke-width="2"/>`
          if (showLabel) {
            const label = buyOnly ? `买入 ${pbWan(day.buyCents)}` : sellOnly ? `卖出 ${pbWan(day.sellCents)}` : `买卖 ${pbWan(total)}`
            const anchor = px < L + 80 ? 'start' : px > W - R - 70 ? 'end' : 'middle'
            out += `<text x="${px.toFixed(1)}" y="${(topY - 5).toFixed(1)}" text-anchor="${anchor}" font-size="10.2" font-weight="600" fill="${col}">${label}</text>`
          }
          out += `<text x="${px.toFixed(1)}" y="${Math.min(H - 8, py + r + 13).toFixed(1)}" text-anchor="middle" font-size="9.3" fill="var(--pb-faint)">${day.date.slice(5)}</text>`
        }
        const mid = s[Math.floor((n - 1) / 2)]
        out += `<text x="${L}" y="${H - 8}" font-size="9.5" fill="var(--pb-faint)">${s[0].date.slice(5)}</text>`
        if (n > 2) out += `<text x="${x(Math.floor((n - 1) / 2)).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9.5" fill="var(--pb-faint)">${mid.date.slice(5)}</text>`
        out += `<text x="${W - R}" y="${H - 8}" text-anchor="end" font-size="9.5" fill="var(--pb-faint)">${s[n - 1].date.slice(5)}</text>`
        const totalBought = trades.reduce((sum, d) => sum + d.buyCents, 0)
        const totalSold = trades.reduce((sum, d) => sum + d.sellCents, 0)
        const hits = s.map((p, i) => {
          const left = i === 0 ? L : (x(i - 1) + x(i)) / 2
          const right = i === n - 1 ? W - R : (x(i) + x(i + 1)) / 2
          let body = pbTipRowHtml('累计收益', pbSignedPct(p.totalReturn), pbToneClass(p.totalReturn)) +
            pbTipRowHtml('当日收益', isFiniteNumber(p.dailyReturn) ? pbSignedPct(p.dailyReturn) : '—', pbToneClass(p.dailyReturn)) +
            pbTipRowHtml('当日回撤', pbPct(p.drawdown)) +
            pbTipRowHtml('组合市值', `¥${cents(p.equityCents)}`)
          const day = trades.find(d => d.date === p.date)
          if (day) {
            body += pbTipSepHtml + pbTipSubHtml(`成交批次 · ${day.count} 笔 · 买 ¥${money(day.buyCents / 100)} / 卖 ¥${money(day.sellCents / 100)}`)
            for (const a of day.actions.slice(0, 4)) {
              body += pbTipRowHtml(`<span class="pb-tip-side ${a.side}">${a.side === 'buy' ? '买' : '卖'}</span>${pbEsc(a.name || pbCode(a.symbol))} <span class="pb-tip-mono">${a.qty.toLocaleString('zh-CN')}${pbEsc(a.unit || '')} @ ¥${price(a.price, a.price < 1 ? 3 : 2)}</span>`, `¥${money(a.amountCents / 100)}`)
              if (a.note) body += pbTipNoteHtml(`备注：${pbEsc(a.note)}`)
            }
            if (day.actions.length > 4) body += pbTipNoteHtml(`另有 ${day.actions.length - 4} 笔未展开`)
          }
          const tip = pbTipBox(`${pbEsc(p.date)} · 决策点`, body, day ? '圆点表示当天有成交，面积随批次金额变化；只能观察事后路径，不能证明因果。' : '当天没有成交；可查看组合当日的净值与回撤。')
          return `<rect class="pb-hit" tabindex="0" role="img" aria-label="${pbEsc(p.date)} 决策点明细" x="${left.toFixed(1)}" y="${T}" width="${Math.max(1, right - left).toFixed(1)}" height="${ph}" fill="transparent" pointer-events="all" data-tip="${pbEsc(tip)}" data-cross-x="${x(i).toFixed(1)}"/>`
        }).join('')
        const cross = `<line class="pb-crosshair" x1="-10" y1="${T}" x2="-10" y2="${T + ph}"/>`
        const note = trades.length === 0
          ? '暂无成交记录；后续成交后，买卖批次会标在净值曲线上。只能观察事后路径，不能证明因果。'
          : `${trades.length <= 6 ? '' : '决策日较多，仅显示圆点。'}圆点 = 当天成交批次，圆越大金额越大；虚线指回当时的净值位置。悬停或聚焦曲线可查看当日明细与成交备注；只能观察事后路径，不能证明因果。`
        return `<div class="pb-hover-chart" data-pb-cross="decision-nav"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="决策点净值图">${out}${cross}${hits}</svg></div><div class="pb-chips"><span class="pb-chip">区间收益 <b style="color:${pbToneColor(last.totalReturn)}">${pbSignedPct(last.totalReturn)}</b></span><span class="pb-chip">决策日 <b>${trades.length}</b></span><span class="pb-chip">累计买入 <b>${money(totalBought / 100)}</b></span>${totalSold > 0 ? `<span class="pb-chip">累计卖出 <b>${money(totalSold / 100)}</b></span>` : ''}</div><div class="pb-note">${pbEsc(note)}</div>`
      }

      function pbRenderTimeline(b) {
        const days = [...(b.tradeDays || [])].reverse()
        if (days.length === 0) return pbEmpty('暂无成交记录；下单成交后会在这里按日期归并成决策批次')
        const cards = days.map(day => {
          const buys = day.actions.filter(a => a.side === 'buy').length
          const sells = day.actions.length - buys
          const side = buys > 0 && sells > 0 ? 'mix' : buys > 0 ? 'buy' : 'sell'
          const acts = day.actions.map(a => {
            const name = a.name ? (pbShortName(a.name, a.symbol) || a.name) : pbCode(a.symbol)
            return `<div class="act-row"><div class="act"><span class="side ${a.side}">${a.side === 'buy' ? '买入' : '卖出'}</span><span class="what">${pbEsc(name)} <span class="mono">${a.qty.toLocaleString('zh-CN')}${pbEsc(a.unit || '')} @ ¥${price(a.price, a.price < 1 ? 3 : 2)}</span></span><span class="amt">¥${money(a.amountCents / 100)}</span></div>${a.note ? `<div class="act-note">“${pbEsc(a.note)}”</div>` : ''}</div>`
          }).join('')
          const feeCents = day.actions.reduce((sum, a) => sum + (a.feesCents || 0), 0)
          const tip = pbTipBox(`${pbEsc(day.date)} · ${side === 'mix' ? '调仓批次' : side === 'buy' ? '买入批次' : '卖出批次'}`,
            pbTipRowHtml('成交笔数', `${day.count} 笔`) +
            pbTipRowHtml('买入金额', `¥${money(day.buyCents / 100)}`) +
            pbTipRowHtml('卖出金额', `¥${money(day.sellCents / 100)}`) +
            pbTipRowHtml('交易费用', `¥${money(feeCents / 100)}`) +
            pbTipRowHtml('备注条数', `${day.actions.filter(a => a.note).length} 条`),
            '金额为成交金额，不含交易费用；费用为当日各笔成交费用合计。备注来自下单记录。')
          return `<div class="tl-item"><div class="tl-date"><b>${day.date.slice(5)}</b>${day.date.slice(0, 4)}</div><div class="tl-axis"><span class="tl-dot ${side}"></span></div><div class="tl-card" tabindex="0" data-tip="${pbEsc(tip)}"><div class="tl-meta">${side === 'mix' ? '调仓批次' : side === 'buy' ? '买入批次' : '卖出批次'} · ${day.actions.length} 个标的${buys > 0 ? ` · 买入 ${money(day.buyCents / 100)} 元` : ''}${sells > 0 ? ` · 卖出 ${money(day.sellCents / 100)} 元` : ''}</div><div class="tl-actions">${acts}</div></div></div>`
        }).join('')
        return `<div class="timeline">${cards}</div><div class="pb-note">按成交日期归并，同一天的多笔成交算一个决策批次；备注来自下单记录。当前共 ${days.length} 个决策日、${days.reduce((sum, d) => sum + d.count, 0)} 笔成交。</div>`
      }

      function pbRenderWeightDrift(b) {
        const wh = b.weightHistory || []
        const colors = pbColorMap(b)
        if (wh.length === 0) return pbEmpty('暂无持仓历史')
        if (wh.length === 1) return pbEmpty(`目前只有 ${wh[0].date} 一个快照，至少需要两个交易日才能看结构演变`)
        const holdings = [...b.holdings].sort((a, c) => c.weightPct - a.weightPct)
        const currentSym = holdings.map(h => h.symbol)
        const seen = new Set()
        const keys = []
        for (const sym of currentSym) { if (!seen.has(sym)) { seen.add(sym); keys.push(sym) } }
        for (const point of wh) for (const sym of Object.keys(point.weights)) { if (sym !== 'CASH' && sym !== 'RECEIVABLE' && !seen.has(sym)) { seen.add(sym); keys.push(sym) } }
        const present = keys.filter(sym => wh.some(p => (p.weights[sym] ?? 0) > 0.00005))
        present.push('CASH')
        if (wh.some(p => (p.weights.RECEIVABLE ?? 0) > 0.00005)) present.push('RECEIVABLE')
        const labelOf = sym => sym === 'CASH' ? '现金' : sym === 'RECEIVABLE' ? '应收红利' : (b.symbolNames?.[sym] || holdings.find(h => h.symbol === sym)?.name || sym)
        const colorOf = sym => sym === 'CASH' ? CASH_COLOR : sym === 'RECEIVABLE' ? RECEIVABLE_COLOR : (colors[sym] || PALETTE[0])
        const valAt = (point, sym) => sym === 'CASH' ? (point.weights.CASH ?? 0) : (point.weights[sym] ?? 0)
        const W = 620, H = 232, L = 34, R = 14, T = 14, B = 36
        const pw = W - L - R, ph = H - T - B
        const n = wh.length
        const x = i => n <= 1 ? L + pw / 2 : L + i / (n - 1) * pw
        let cum = new Array(n).fill(0)
        const layers = []
        const legend = []
        for (const sym of present) {
          const vals = wh.map(p => valAt(p, sym))
          const lower = [...cum]
          const upper = cum.map((c, i) => c + vals[i])
          const top = upper.map((v, i) => `${x(i).toFixed(1)},${(T + ph - v * ph).toFixed(1)}`)
          const bottom = lower.slice().reverse().map((v, j) => { const i = n - 1 - j; return `${x(i).toFixed(1)},${(T + ph - v * ph).toFixed(1)}` })
          const name = sym === 'CASH' ? '现金' : sym === 'RECEIVABLE' ? '应收红利' : pbShortName(b.symbolNames?.[sym], sym)
          const held = holdings.find(h => h.symbol === sym)
          const latest = sym === 'CASH' ? b.cashPct : sym === 'RECEIVABLE' ? (b.equityCents > 0 ? Math.max(0, b.receivableCents || 0) / b.equityCents : 0) : (held?.weightPct ?? 0)
          const latestText = sym === 'CASH' || sym === 'RECEIVABLE' ? pbPct(latest) : held ? pbPct(latest) : '已清仓'
          const color = colorOf(sym)
          if (vals.some(v => v > 0.00005)) {
            layers.push(`<path d="M${top.join(' L')} L${bottom.join(' L')} Z" fill="${color}" fill-opacity=".8"/>`)
            legend.push(`<span class="pb-legend-item"><i style="background:${color}"></i>${pbEsc(name)} <b>${latestText}</b></span>`)
          }
          cum = upper
        }
        let grid = ''
        for (const v of [0, 0.5, 1]) {
          const yy = T + ph - v * ph
          grid += `<line x1="${L}" y1="${yy}" x2="${W - R}" y2="${yy}" stroke="var(--pb-line-soft)" stroke-dasharray="${v === 0 ? '' : '3 4'}"/><text x="${L - 6}" y="${yy + 3}" text-anchor="end" font-size="9" fill="var(--pb-faint)">${v * 100}%</text>`
        }
        let xlabs = ''
        for (const i of new Set([0, Math.floor((n - 1) / 2), n - 1])) {
          xlabs += `<text x="${x(i).toFixed(1)}" y="${H - 12}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}" font-size="9.5" fill="var(--pb-faint)">${wh[i].date.slice(5)}</text>`
        }
        const hits = wh.map((point, i) => {
          const left = i === 0 ? L : (x(i - 1) + x(i)) / 2
          const right = i === n - 1 ? W - R : (x(i) + x(i + 1)) / 2
          let body = ''
          const shown = present.filter(sym => valAt(point, sym) > 0.00005).sort((a, c) => valAt(point, c) - valAt(point, a))
          for (const sym of shown) {
            const val = valAt(point, sym)
            body += pbTipRowHtml(`<i class="pb-tip-dot" style="background:${colorOf(sym)}"></i>${pbEsc(labelOf(sym))}`, pbPct(val))
          }
          if (i > 0) {
            let mover = null
            for (const sym of present) {
              const delta = valAt(point, sym) - valAt(wh[i - 1], sym)
              if (mover === null || Math.abs(delta) > Math.abs(mover.delta)) mover = { sym, delta }
            }
            if (mover && Math.abs(mover.delta) > 0.00005) {
              const sign = mover.delta > 0 ? '+' : ''
              body += pbTipSepHtml + pbTipRowHtml('较前一观察日变化最大', `${pbEsc(labelOf(mover.sym))} ${sign}${(mover.delta * 100).toFixed(2)} 个百分点`, mover.delta > 0 ? 'pt-up' : 'pt-down')
            }
          }
          const tip = pbTipBox(`${pbEsc(point.date)} · 持仓结构`, body, i === wh.length - 1 ? '末点为当前估值；权重 = 各标的市值或现金 ÷ 总资产。' : '权重 = 各标的市值或现金 ÷ 总资产；来自账本日终快照。')
          return `<rect class="pb-hit" tabindex="0" role="img" aria-label="${pbEsc(point.date)} 权重明细" x="${left.toFixed(1)}" y="${T}" width="${Math.max(1, right - left).toFixed(1)}" height="${ph}" fill="transparent" pointer-events="all" data-tip="${pbEsc(tip)}" data-cross-x="${x(i).toFixed(1)}"/>`
        }).join('')
        const flat = wh.length <= 2
        const cross = `<line class="pb-crosshair" x1="-10" y1="${T}" x2="-10" y2="${T + ph}"/>`
        return `<div class="pb-hover-chart" data-pb-cross="weight-drift"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="持仓权重随时间变化">${grid}${layers.join('')}${xlabs}${cross}${hits}</svg></div><div class="pb-legend">${legend.join('')}</div><div class="pb-note">面积 = 各标的与现金占净资产比例；按日终快照 + 当前估值。${flat ? '快照还很少，等有更多交易日后再看趋势。' : '色带变宽代表权重上升，变窄代表下降。悬停或聚焦曲线可查看当日权重拆解。'}</div>`
      }

      function pbRenderCorrelation(b) {
        const corr = b.correlation
        if (!corr || !corr.available) {
          const reason = corr?.reason
          let title = '相关性数据积累中'
          let detail = ''
          if (reason === 'too_few_symbols') {
            title = '至少需要 2 只持仓'
            detail = '当前持仓不足 2 只，无法计算标的之间的相关性。'
          } else if (reason === 'insufficient_history') {
            title = `已积累 ${corr.observations} / ${corr.requiredObservations} 个共同交易日`
            detail = '相关性需要同一段时间内多只标的的日收益；账本历史还不够长，暂时不展示数字，避免造成误导。'
          } else if (reason === 'no_prices') {
            title = '日终价格不足'
            detail = '账本里的日终收盘价记录还不够计算相关性，继续记账后再看。'
          } else {
            detail = '继续记账积累历史后再查看。'
          }
          const pct = corr && corr.requiredObservations > 0 ? Math.min(100, Math.round(corr.observations / corr.requiredObservations * 100)) : 0
          return `<div class="pb-accum"><div class="pb-accum-title">${pbEsc(title)}</div>${reason === 'insufficient_history' ? `<div class="pb-accum-bar"><i style="width:${pct}%"></i></div>` : ''}<div class="pb-accum-detail">${pbEsc(detail)}</div><div class="pb-note" style="margin-top:2px">所需历史：至少 ${corr?.requiredObservations ?? PB_CORR_REQUIRED} 个共同交易日的日收益（按当前持仓与账本日终收盘价计算）。</div></div>`
        }
        const syms = corr.symbols
        const n = syms.length
        const cell = Math.min(42, Math.max(24, Math.floor(320 / n)))
        const gap = 3, left = 108, top = 66
        const W = 620
        const matrixW = n * (cell + gap)
        const legendX = left + matrixW + 22
        const legendFits = legendX + 130 <= W
        const H = top + n * (cell + gap) + (legendFits ? 20 : 64)
        let out = ''
        syms.forEach((sym, i) => {
          const short = pbShortName(corr.names[sym], sym)
          const lx = left + i * (cell + gap) + cell / 2
          out += `<text x="${lx.toFixed(1)}" y="${top - 10}" transform="rotate(-42 ${lx.toFixed(1)} ${top - 10})" text-anchor="start" font-size="9.8" fill="var(--pb-muted)">${pbEsc(pbCode(sym))}</text>`
          out += `<text x="${left - 8}" y="${top + i * (cell + gap) + cell / 2 + 3.5}" text-anchor="end" font-size="10" fill="var(--pb-muted)">${pbEsc(pbCode(sym))} <tspan fill="var(--pb-faint)">${pbEsc(short)}</tspan></text>`
        })
        syms.forEach((a, i) => syms.forEach((c, j) => {
          const raw = corr.matrix?.[i]?.[j]
          const hasValue = isFiniteNumber(raw)
          const v = hasValue ? raw : 0
          const mag = Math.min(1, Math.abs(v))
          const fill = !hasValue ? 'color-mix(in srgb, var(--pb-muted) 10%, transparent)' : v >= 0 ? `rgba(207,86,35,${(0.08 + 0.7 * mag).toFixed(2)})` : `rgba(47,111,143,${(0.08 + 0.7 * mag).toFixed(2)})`
          const txt = !hasValue ? 'var(--pb-faint)' : mag > 0.55 ? '#fff' : 'var(--pb-ink)'
          const x = left + i * (cell + gap), y = top + j * (cell + gap)
          const strength = Math.abs(v)
          const direction = v > 0 ? '正相关' : v < 0 ? '负相关' : ''
          const relationship = !hasValue ? '无法计算（收益无波动）' : strength >= 0.7 ? `强${direction}` : strength >= 0.3 ? `中等${direction}` : strength >= 0.1 ? `弱${direction}` : '几乎不相关'
          const nameA = corr.names[a] || a, nameC = corr.names[c] || c
          const corrTip = pbTipBox(`${pbEsc(pbCode(a))} × ${pbEsc(pbCode(c))}`,
            pbTipRowHtml('标的', `${pbEsc(pbShortName(nameA, a))} / ${pbEsc(pbShortName(nameC, c))}`) +
            pbTipRowHtml('相关系数', hasValue ? v.toFixed(2) : '—') +
            pbTipRowHtml('关系解读', relationship) +
            pbTipRowHtml('共同交易日', `${corr.observations} 天`),
            'Pearson 相关系数基于账本日终收盘价计算的日收益；仅反映历史，不代表未来，也不构成因果。')
          out += `<g data-tip="${pbEsc(corrTip)}"><rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="5" fill="${fill}"/><text x="${(x + cell / 2).toFixed(1)}" y="${(y + cell / 2 + 3.5).toFixed(1)}" text-anchor="middle" font-size="${cell < 30 ? 8.5 : 10}" font-weight="${mag > 0.55 ? '650' : '500'}" fill="${txt}">${hasValue ? v.toFixed(2) : '—'}</text></g>`
        }))
        const ly = legendFits ? top : top + matrixW + 22
        const lx = legendFits ? legendX : left
        out += `<text x="${lx}" y="${ly + 2}" font-size="10.5" font-weight="650" fill="var(--pb-muted)">相关系数</text><defs><linearGradient id="pbCorrGrad" x1="0" x2="1"><stop offset="0" stop-color="var(--pb-teal)"/><stop offset=".5" stop-color="var(--pb-line-soft)"/><stop offset="1" stop-color="var(--pb-accent)"/></linearGradient></defs><rect x="${lx}" y="${ly + 14}" width="112" height="10" rx="3" fill="url(#pbCorrGrad)"/><text x="${lx}" y="${ly + 38}" font-size="9.5" fill="var(--pb-faint)">-1 负相关</text><text x="${lx + 112}" y="${ly + 38}" text-anchor="end" font-size="9.5" fill="var(--pb-faint)">+1 正相关</text>`
        return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="持仓相关性热力图" style="max-width:${W}px">${out}</svg><div class="pb-note">基于当前持仓在账本日终收盘价上的日收益，两两取共同交易日计算 Pearson 相关系数；共同样本 ${corr.observations} 个交易日（至少 ${corr.requiredObservations} 个）。历史相关不代表未来。</div>`
      }

      const PB_RENDERERS = {
        'performance-curve': (b, narrow) => pbRenderPerformance(b, narrow),
        'holding-contribution-waterfall': (b, narrow) => pbRenderContribution(b, narrow),
        'return-activity-calendar': (b) => pbRenderCalendar(b),
        'treemap': (b) => pbRenderTreemap(b),
        'daily-histogram': (b) => pbRenderHistogram(b),
        'decision-nav': (b, narrow) => pbRenderDecisionNav(b, narrow),
        'decision-timeline': (b) => pbRenderTimeline(b),
        'weight-drift': (b) => pbRenderWeightDrift(b),
        'correlation-matrix': (b) => pbRenderCorrelation(b),
      }

      const PB_BOARD_CSS = `
        .pt-board { position:relative; display:flex; flex-direction:column; box-sizing:border-box; width:100%;
          height:clamp(540px, calc(100vh - 285px), 980px); min-height:520px; overflow:hidden;
          background:var(--paper-surface,#fff); color:var(--dsw-alias-label-primary,#171b22);
          border:0.5px solid var(--dsw-alias-border-l2,rgba(45,49,66,.14)); border-radius:8px;
          --pb-ink:var(--dsw-alias-label-primary,#171b22); --pb-muted:var(--dsw-alias-label-secondary,#49525f);
          --pb-faint:var(--dsw-alias-label-tertiary,#8a95a6); --pb-line:var(--dsw-alias-border-l2,rgba(45,49,66,.16));
          --pb-line-soft:var(--dsw-alias-border-l4,rgba(45,49,66,.09)); --pb-card:var(--paper-surface,#fff);
          --pb-surface:var(--paper-surface-raised,#f7f8fa); --pb-accent:var(--pt-accent,#cf5623); --pb-soft:var(--pt-accent-soft,#fbeee8);
          --pb-teal:#2f6f8f; --pb-up:var(--dsw-alias-state-error-primary,#b23b2e); --pb-down:var(--dsw-alias-state-success-primary,#2f6b47);
          font-size:var(--dsh-content-font-size-secondary,13px); line-height:1.5; }
        .pt-board .pb-body { --split:60%; flex:1 1 auto; min-height:0; display:flex; align-items:stretch; background:var(--pb-card); }
        .pt-board .pb-left { flex:0 0 var(--split); width:var(--split); min-width:0; min-height:0; overflow-y:auto; padding:12px 16px 18px 4px; background:var(--pb-card); scrollbar-width:thin; scrollbar-color:#cfd8e3 transparent; }
        .pt-board .pb-left::-webkit-scrollbar { width:7px; }
        .pt-board .pb-left::-webkit-scrollbar-thumb { background:#d5dde7; border-radius:4px; border:1px solid var(--pb-card); }
        .pt-board .pb-right { flex:1 1 auto; min-width:0; min-height:0; display:flex; flex-direction:column; background:var(--pb-card); }
        .pt-board .pb-right-inner { flex:1 1 auto; min-height:0; display:flex; flex-direction:column; }
        .pt-board .pb-toolbar { flex:0 0 auto; display:flex; justify-content:flex-end; padding:2px 4px 6px 10px; }
        .pt-board .pb-feed-scroll { flex:1 1 auto; min-height:0; overflow-y:auto; padding:2px 6px 24px 10px; scrollbar-gutter:stable; scrollbar-width:thin; scrollbar-color:#cfd8e3 transparent; }
        .pt-board .pb-feed-scroll::-webkit-scrollbar { width:7px; }
        .pt-board .pb-feed-scroll::-webkit-scrollbar-thumb { background:#d5dde7; border-radius:4px; border:1px solid var(--pb-card); }
        .pt-board .pb-left-feed { display:flex; flex-direction:column; gap:12px; margin-top:12px; }
        .pt-board .pb-feed { display:flex; flex-direction:column; gap:12px; }
        .pt-board .pb-openlib { flex:0 0 auto; color:var(--paper-action-on-surface, var(--pb-accent)) !important; border-color:var(--pb-line) !important; background:transparent !important; font-weight:500; }
        .pt-board .pb-openlib:hover:not(:disabled) { color:var(--paper-action-on-surface, var(--pb-accent)) !important; border-color:var(--pb-accent) !important; background:color-mix(in srgb, var(--pb-accent) 8%, transparent) !important; }
        .pt-board .pb-openlib:active:not(:disabled) { background:color-mix(in srgb, var(--pb-accent) 13%, transparent) !important; }

        /* splitter */
        .pt-board .pb-splitter { flex:0 0 9px; width:9px; cursor:col-resize; position:relative; z-index:8; display:flex; align-items:center; justify-content:center; touch-action:none; user-select:none; background:var(--pb-card); outline:none; }
        .pt-board .pb-splitter::before { content:""; position:absolute; top:0; bottom:0; left:50%; width:1px; transform:translateX(-50%); background:var(--pb-line); transition:background .12s,width .12s; }
        .pt-board .pb-splitter > span { position:relative; z-index:1; width:4px; height:42px; border-radius:2px; background:#cfd7e2; box-shadow:0 0 0 1px var(--pb-card); transition:background .12s,height .12s; }
        .pt-board .pb-splitter:hover::before, .pt-board .pb-splitter:focus-visible::before, body.pb-resizing .pt-board .pb-splitter::before { background:var(--pb-accent); width:2px; }
        .pt-board .pb-splitter:hover > span, .pt-board .pb-splitter:focus-visible > span, body.pb-resizing .pt-board .pb-splitter > span { background:var(--pb-accent); height:54px; }
        body.pb-resizing, body.pb-resizing * { cursor:col-resize !important; user-select:none !important; }

        /* holdings list */
        .pt-board .pb-hold-card { padding:12px 12px 11px; background:var(--pb-card); }
        .pt-board .pb-hold-head { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; margin-bottom:7px; }
        .pt-board .pb-hold-title { font-size:12px; font-weight:600; letter-spacing:.01em; color:var(--pb-ink); }
        .pt-board .pb-hold-sub { font-size:10.5px; color:var(--pb-faint); margin-top:1px; }
        .pt-board .pb-hold-count { font-size:10.5px; color:var(--pb-muted); background:var(--pb-surface); border:0.5px solid var(--pb-line-soft); border-radius:999px; padding:1px 8px; white-space:nowrap; line-height:1.6; }
        .pt-board .pb-hold-table { width:100%; font-size:11.5px; border-collapse:collapse; }
        .pt-board .pb-hold-table th { padding:5px 2px; font-size:10.5px; font-weight:500; letter-spacing:.01em; color:var(--pb-faint); border-bottom:0.5px solid var(--pb-line); white-space:nowrap; text-align:left; }
        .pt-board .pb-hold-table td { padding:7px 2px; height:auto; line-height:1.32; border-bottom:0.5px solid var(--pb-line-soft); vertical-align:middle; white-space:nowrap; text-align:left; font-size:11.5px; }
        .pt-board .pb-hold-table th.pb-num, .pt-board .pb-hold-table td.pb-num { text-align:right; }
        .pt-board .pb-hold-table th:first-child, .pt-board .pb-hold-table td:first-child { padding-left:6px; padding-right:6px; }
        .pt-board .pb-hold-table th:last-child, .pt-board .pb-hold-table td:last-child { padding-right:4px; }
        .pt-board .pb-hold-table tbody tr:hover { background:color-mix(in srgb, var(--pb-surface) 70%, transparent); }
        .pt-board .pb-h-name { max-width:190px; }
        .pt-board .pb-hold-name { font-size:12px; font-weight:500; color:var(--pb-ink); line-height:1.35; max-width:190px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
        .pt-board .pb-hold-code { font-size:9.8px; color:var(--pb-faint); font-family:"SF Mono","JetBrains Mono",Menlo,monospace; line-height:1.35; margin-top:1px; }
        .pt-board .pb-hold-val { font-size:11.5px; color:var(--pb-ink); font-variant-numeric:tabular-nums; white-space:nowrap; line-height:1.45; }
        .pt-board .pb-hold-cost { color:var(--pb-faint); }
        .pt-board .pb-hold-price { font-weight:500; }
        .pt-board .pb-hold-sub { font-size:10px; color:var(--pb-faint); line-height:1.4; font-variant-numeric:tabular-nums; white-space:nowrap; }
        /* Up/down tones must win over the neutral value/subtext colours above. */
        .pt-board .pb-hold-table .pb-hold-val.pt-up, .pt-board .pb-hold-table .pb-hold-sub.pt-up { color:var(--pb-up); }
        .pt-board .pb-hold-table .pb-hold-val.pt-down, .pt-board .pb-hold-table .pb-hold-sub.pt-down { color:var(--pb-down); }
        .pt-board .pb-unit { font-size:9.8px; color:var(--pb-faint); }
        .pt-board .pb-hold-weight { font-weight:500; }
        .pt-board .pb-dash { color:var(--pb-faint); opacity:.55; }
        .pt-board .pb-cash-row td { background:color-mix(in srgb, var(--pb-surface) 70%, transparent); border-top:0.5px solid var(--pb-line); }
        .pt-board .pb-cash-row .pb-hold-name { font-weight:400; color:var(--pb-muted); }
        .pt-board .pb-hold-foot { display:flex; align-items:center; gap:14px; flex-wrap:wrap; padding-top:8px; margin-top:2px; font-size:10.5px; color:var(--pb-muted); }
        .pt-board .pb-hold-foot b { color:var(--pb-ink); font-weight:500; font-variant-numeric:tabular-nums; margin-left:2px; }
        .pt-board .pb-help { display:inline-flex; align-items:center; justify-content:center; width:13px; height:13px; margin-left:2px; border:0.5px solid var(--pb-line); border-radius:50%; color:var(--pb-faint); font-size:8.5px; line-height:1; vertical-align:middle; cursor:help; background:var(--pb-card); }
        .pt-board .pb-help:hover { border-color:var(--pb-accent); color:var(--pb-accent); }

        /* chart cards */
        .pt-board .pb-card { display:block; width:100%; margin:0; background:var(--pb-card); border:0.5px solid var(--pb-line); border-radius:8px; padding:11px 12px 11px; box-sizing:border-box; }
        .pt-board .pb-left-feed .pb-card { padding:12px 14px 12px; }
        .pt-board .pb-card-head { display:flex; align-items:flex-start; gap:8px; }
        .pt-board .pb-card-titles { flex:1; min-width:0; }
        .pt-board .pb-card-title-row { display:flex; align-items:center; gap:5px; flex-wrap:wrap; }
        .pt-board .pb-card-title { margin:0; font-size:12.5px; font-weight:600; color:var(--pb-ink); letter-spacing:.005em; line-height:1.45; }
        .pt-board .pb-left-feed .pb-card-title { font-size:13px; }
        /* Card controls are one neutral secondary system: transparent at rest,
           an adaptive ink-alpha overlay on hover, and no hover on disabled items.
           Accent is reserved for the focus ring, never for a filled block here. */
        .pt-board .pb-card-actions { display:flex; align-items:center; gap:3px; flex:0 0 auto; }
        .pt-board .pb-btn { box-sizing:border-box; min-width:22px; min-height:22px; text-align:center; border:0.5px solid var(--pb-line); background:transparent; color:var(--pb-muted); font-family:inherit; font-size:10px; padding:2px 6px; border-radius:4px; cursor:pointer; white-space:nowrap; line-height:1.5; transition:background-color .12s, border-color .12s, color .12s; }
        .pt-board .pb-btn:hover:not(:disabled) { border-color:color-mix(in srgb, var(--pb-ink) 32%, var(--pb-line)); background:color-mix(in srgb, var(--pb-ink) 7%, transparent); color:var(--pb-ink); }
        .pt-board .pb-btn:active:not(:disabled) { border-color:color-mix(in srgb, var(--pb-ink) 40%, var(--pb-line)); background:color-mix(in srgb, var(--pb-ink) 12%, transparent); color:var(--pb-ink); }
        .pt-board .pb-btn:focus-visible { outline:2px solid var(--paper-action-on-surface, var(--pb-accent)); outline-offset:2px; }
        .pt-board .pb-btn:disabled { opacity:.35; cursor:default; border-color:var(--pb-line-soft); background:transparent; color:var(--pb-muted); }
        .pt-board .pb-left-feed .pb-btn { font-size:10.5px; padding:2px 7px; }
        .pt-board .pb-card-chart { margin-top:8px; min-width:0; }
        .pt-board .pb-card-chart svg { display:block; width:100%; height:auto; max-width:100%; overflow:visible; }
        .pt-board .pb-chart-error { padding:12px; border-radius:6px; background:var(--pb-soft); color:var(--pb-up); font-size:11.5px; }
        .pt-board .pb-chart-empty { padding:22px 10px; text-align:center; color:var(--pb-faint); font-size:11.5px; line-height:1.6; }
        .pt-board .pb-note { margin-top:8px; font-size:10.5px; line-height:1.55; color:var(--pb-faint); }
        .pt-board .pb-chips { display:flex; gap:5px; flex-wrap:wrap; margin-top:8px; }
        .pt-board .pb-chip { display:inline-flex; align-items:center; gap:5px; padding:2px 7px; border-radius:5px; background:var(--pb-surface); border:0.5px solid var(--pb-line-soft); color:var(--pb-muted); font-size:10.5px; white-space:nowrap; }
        .pt-board .pb-chip b { color:var(--pb-ink); font-weight:600; font-variant-numeric:tabular-nums; }
        .pt-board .pb-chip b.pt-up { color:var(--pb-up); }
        .pt-board .pb-chip b.pt-down { color:var(--pb-down); }
        .pt-board .pb-legend { display:flex; flex-wrap:wrap; gap:5px 12px; margin-top:8px; font-size:10.5px; color:var(--pb-muted); }
        .pt-board .pb-legend-item { display:inline-flex; align-items:center; gap:5px; white-space:nowrap; }
        .pt-board .pb-legend-item i { width:8px; height:8px; border-radius:2px; display:inline-block; flex:0 0 auto; }
        .pt-board .pb-legend-item b { color:var(--pb-ink); font-weight:600; font-variant-numeric:tabular-nums; }

        /* right feed empty / end */
        .pt-board .pb-empty-right { margin:14px 4px 0 10px; border:0.5px dashed var(--pb-line); border-radius:8px; padding:34px 20px; text-align:center; color:var(--pb-muted); background:var(--pb-surface); }
        .pt-board .pb-empty-right h3 { margin:0 0 5px; font-size:13px; font-weight:600; color:var(--pb-ink); }
        .pt-board .pb-empty-right p { margin:0 0 12px; font-size:11.5px; line-height:1.6; }
        .pt-board .pb-feed-end { display:flex; align-items:center; justify-content:center; gap:10px; flex-wrap:wrap; padding:6px 0 4px; color:var(--pb-faint); font-size:11px; }
        .pt-board .pb-feed-end .pt-btn { font-size:11px; padding:4px 9px; }

        /* library drawer */
        .pt-board .pb-scrim { position:absolute; inset:0; z-index:60; background:rgba(18,27,43,.28); display:flex; justify-content:flex-end; }
        .pt-board .pb-drawer { width:380px; max-width:92%; height:100%; background:var(--pb-card); box-shadow:-14px 0 38px rgba(15,23,38,.22); display:flex; flex-direction:column; border-left:0.5px solid var(--pb-line); }
        .pt-board .pb-lib-head { flex:0 0 auto; padding:14px 16px 10px; display:flex; align-items:flex-start; justify-content:space-between; gap:10px; }
        .pt-board .pb-lib-head h3 { margin:0; font-size:14px; font-weight:600; color:var(--pb-ink); }
        .pt-board .pb-lib-head p { margin:3px 0 0; font-size:11px; line-height:1.55; color:var(--pb-muted); }
        .pt-board .pb-lib-close { border:0.5px solid var(--pb-line-soft); background:transparent; width:26px; height:26px; border-radius:5px; cursor:pointer; color:var(--pb-muted); font-size:15px; line-height:1; flex:0 0 auto; transition:background-color .12s, border-color .12s, color .12s; }
        .pt-board .pb-lib-close:hover { border-color:var(--pb-line); background:color-mix(in srgb, var(--pb-ink) 7%, transparent); color:var(--pb-ink); }
        .pt-board .pb-lib-close:active { background:color-mix(in srgb, var(--pb-ink) 12%, transparent); }
        .pt-board .pb-lib-controls { flex:0 0 auto; padding:0 16px 10px; display:flex; gap:7px; align-items:center; flex-wrap:wrap; }
        .pt-board .pb-search { flex:1; min-width:100px; height:28px; border:0.5px solid var(--pb-line); border-radius:5px; padding:0 9px; font-size:11.5px; outline:none; background:var(--pb-surface); color:var(--pb-ink); font-family:inherit; }
        .pt-board .pb-search:focus { border-color:var(--pb-accent); background:var(--pb-card); }
        .pt-board .pb-filter { display:inline-flex; padding:2px; gap:1px; border-radius:5px; background:var(--pb-surface); flex:0 0 auto; }
        .pt-board .pb-filter button { border:0; background:transparent; padding:3px 7px; font-size:10px; border-radius:4px; color:var(--pb-muted); cursor:pointer; font-family:inherit; white-space:nowrap; transition:background-color .12s, color .12s; }
        .pt-board .pb-filter button:hover:not(.active) { background:color-mix(in srgb, var(--pb-ink) 6%, transparent); color:var(--pb-ink); }
        .pt-board .pb-filter button:active:not(.active) { background:color-mix(in srgb, var(--pb-ink) 10%, transparent); }
        .pt-board .pb-filter button.active { background:var(--pb-card); color:var(--pb-ink); font-weight:600; box-shadow:0 1px 2px rgba(20,30,50,.1); }
        .pt-board .pb-lib-list { flex:1 1 auto; min-height:0; overflow-y:auto; padding:0 9px 10px; }
        .pt-board .pb-lib-item { display:flex; align-items:center; gap:9px; padding:6px 7px; border-radius:6px; }
        .pt-board .pb-lib-item:hover { background:var(--pb-surface); }
        .pt-board .pb-lib-thumb { flex:0 0 auto; width:72px; height:42px; display:flex; align-items:center; justify-content:center; box-sizing:border-box; overflow:hidden; border-radius:6px; border:0.5px solid var(--pb-line-soft); background:var(--pb-surface); }
        .pt-board .pb-lib-item:hover .pb-lib-thumb { border-color:var(--pb-line); }
        .pt-board .pb-lib-thumb svg { width:68px; height:40px; display:block; }
        .pt-board .pb-lib-text { flex:1; min-width:0; }
        .pt-board .pb-lib-title { font-size:11.5px; font-weight:600; color:var(--pb-ink); line-height:1.45; }
        .pt-board .pb-lib-desc { margin-top:2px; font-size:10px; line-height:1.45; color:var(--pb-muted); display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
        .pt-board .pb-place { display:inline-flex; align-items:center; gap:1px; padding:2px; border-radius:6px; background:var(--pb-surface); flex:0 0 auto; }
        .pt-board .pb-place button { border:0; background:transparent; color:var(--pb-faint); font-size:10px; line-height:1.5; padding:2px 6px; border-radius:4px; cursor:pointer; font-family:inherit; min-width:23px; text-align:center; transition:background-color .12s, color .12s; }
        .pt-board .pb-place button:hover:not(.active):not(:disabled) { color:var(--pb-ink); background:color-mix(in srgb, var(--pb-ink) 7%, transparent); }
        .pt-board .pb-place button:active:not(.active):not(:disabled) { background:color-mix(in srgb, var(--pb-ink) 12%, transparent); }
        .pt-board .pb-place button:disabled { opacity:.35; cursor:default; }
        .pt-board .pb-place button.active { background:var(--pb-card); color:var(--pb-ink); font-weight:650; box-shadow:0 1px 2px rgba(20,30,50,.1); }
        .pt-board .pb-place button[data-place="left"].active, .pt-board .pb-place button[data-place="right"].active { background:color-mix(in srgb, var(--pb-accent) 11%, transparent); color:var(--paper-action-on-surface, var(--pb-accent)); box-shadow:inset 0 0 0 0.5px color-mix(in srgb, var(--pb-accent) 45%, transparent); }
        .pt-board .pb-lib-blank { padding:28px 10px; text-align:center; color:var(--pb-faint); font-size:11.5px; }
        .pt-board .pb-lib-foot { flex:0 0 auto; padding:9px 14px 12px; border-top:0.5px solid var(--pb-line-soft); display:flex; align-items:center; justify-content:space-between; gap:8px; background:var(--pb-surface); }
        .pt-board .pb-lib-foot .count { font-size:10.5px; color:var(--pb-muted); white-space:nowrap; }
        .pt-board .pb-link { border:0; background:none; color:var(--pb-muted); font-size:11px; cursor:pointer; padding:3px 5px; border-radius:4px; font-family:inherit; transition:background-color .12s, color .12s; }
        .pt-board .pb-link:hover:not(:disabled) { color:var(--pb-ink); background:color-mix(in srgb, var(--pb-ink) 7%, transparent); }
        .pt-board .pb-link:active:not(:disabled) { background:color-mix(in srgb, var(--pb-ink) 12%, transparent); }
        .pt-board .pb-link:disabled { opacity:.35; cursor:default; pointer-events:none; }

        /* ---- chart internals ---- */
        .pt-board .mono { font-family:"SF Mono","JetBrains Mono",Menlo,monospace; font-variant-numeric:tabular-nums; }
        .pt-board svg text { font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif; }
        /* calendar heatmap */
        .pt-board .cal2-wrap { width:100%; padding-top:4px; }
        .pt-board .cal2-weeks { display:flex; align-items:flex-start; gap:4px; width:100%; max-width:calc(var(--pb-weeks, 17) * 35px + 35px); min-width:0; }
        .pt-board .cal2-week { min-width:0; flex:1 1 0; display:flex; flex-direction:column; gap:4px; }
        .pt-board .cal2-weekdays { align-items:center; }
        .pt-board .cal2-wd { width:100%; aspect-ratio:1 / 1; display:flex; align-items:center; justify-content:center; font-size:9px; color:var(--pb-faint); line-height:1; }
        .pt-board .cal2-month { height:15px; line-height:15px; font-size:9.5px; color:var(--pb-muted); font-weight:500; white-space:nowrap; padding-left:1px; margin-bottom:0; }
        .pt-board .cal2-cell { position:relative; width:100%; height:auto; aspect-ratio:1 / 1; min-width:0; border-radius:4px; display:flex; align-items:center; justify-content:center; font-size:9.2px; font-variant-numeric:tabular-nums; cursor:default; transition:transform .1s; }
        .pt-board .cal2-cell:not(.empty):hover { transform:scale(1.1); z-index:2; box-shadow:0 1px 5px rgba(23,32,51,.18); }
        .pt-board .cal2-cell.empty { background:transparent; }
        .pt-board .cal2-cell.no-data { background:var(--pb-surface); color:var(--pb-faint); }
        .pt-board .cal2-cell.no-record { background:color-mix(in srgb, var(--pb-muted) 9%, transparent); color:var(--pb-faint); opacity:.75; }
        .pt-board .cal2-cell.no-record:hover { opacity:1; }
        .pt-board .cal2-day { line-height:1; opacity:.9; }
        .pt-board .cal2-mark { display:inline-flex; align-items:center; justify-content:center; width:14px; height:14px; border-radius:50%; color:#fff; font-size:8.5px; font-weight:600; line-height:1; border:1.2px solid var(--pb-card); box-shadow:0 1px 2px rgba(20,30,50,.18); }
        .pt-board .cal2-cell > .cal2-mark { position:absolute; right:-5px; bottom:-5px; }
        .pt-board .cal2-mark.buy { background:var(--pb-accent); }
        .pt-board .cal2-mark.sell { background:var(--pb-teal); }
        .pt-board .cal2-mark.mix { background:#7a5bbf; }
        .pt-board .cal2-legend { display:flex; align-items:center; gap:6px; flex-wrap:wrap; row-gap:4px; margin-top:9px; font-size:10px; color:var(--pb-muted); }
        .pt-board .cal2-scale { display:inline-flex; height:9px; border-radius:2px; overflow:hidden; gap:1px; margin:0 2px; }
        .pt-board .cal2-scale i { width:14px; height:9px; display:inline-block; }
        .pt-board .cal2-key { display:inline-flex; align-items:center; gap:3px; margin-left:6px; color:var(--pb-muted); }
        .pt-board .cal2-key .cal2-mark { border-color:transparent; box-shadow:none; width:14px; height:14px; font-size:8.5px; }
        /* decision timeline */
        .pt-board .timeline { position:relative; display:flex; flex-direction:column; gap:0; margin-top:2px; }
        .pt-board .tl-item { display:grid; grid-template-columns:42px 16px minmax(0,1fr); gap:0 8px; padding-bottom:12px; position:relative; }
        .pt-board .tl-item:last-child { padding-bottom:0; }
        .pt-board .tl-date { text-align:right; font-size:10px; color:var(--pb-faint); font-variant-numeric:tabular-nums; padding-top:2px; line-height:1.35; }
        .pt-board .tl-date b { display:block; color:var(--pb-muted); font-weight:600; font-size:11px; }
        .pt-board .tl-axis { position:relative; }
        .pt-board .tl-axis::before { content:""; position:absolute; left:50%; top:10px; bottom:-3px; width:1px; background:var(--pb-line); transform:translateX(-50%); }
        .pt-board .tl-item:last-child .tl-axis::before { display:none; }
        .pt-board .tl-dot { width:10px; height:10px; border-radius:50%; position:relative; z-index:1; margin:3px auto 0; border:2px solid var(--pb-card); box-shadow:0 0 0 1.5px currentColor; background:currentColor; }
        .pt-board .tl-dot.buy { color:var(--pb-accent); } .pt-board .tl-dot.sell { color:var(--pb-teal); } .pt-board .tl-dot.mix { color:#7a5bbf; }
        .pt-board .tl-card { background:var(--pb-surface); border:0.5px solid var(--pb-line-soft); border-radius:7px; padding:6px 8px 7px; min-width:0; }
        .pt-board .tl-card[data-tip]:hover, .pt-board .tl-card[data-tip]:focus-visible { border-color:var(--pb-accent); outline:none; background:color-mix(in srgb, var(--pb-accent) 5%, var(--pb-surface)); }
        .pt-board .tl-meta { font-size:10px; color:var(--pb-muted); margin-bottom:4px; }
        .pt-board .tl-actions { display:flex; flex-direction:column; gap:4px; }
        .pt-board .act-row { display:flex; flex-direction:column; gap:1px; }
        .pt-board .act { display:flex; align-items:baseline; gap:6px; flex-wrap:wrap; font-size:11px; }
        .pt-board .act .side { flex:0 0 auto; font-size:9.5px; font-weight:600; padding:0 4px; border-radius:3px; line-height:1.6; }
        .pt-board .act .side.buy { color:var(--pb-accent); background:var(--pb-soft); }
        .pt-board .act .side.sell { color:var(--pb-teal); background:color-mix(in srgb, var(--pb-teal) 12%, var(--pb-card)); }
        .pt-board .act .what { flex:1; min-width:0; color:var(--pb-ink); }
        .pt-board .act .amt { font-variant-numeric:tabular-nums; color:var(--pb-muted); white-space:nowrap; }
        .pt-board .act-note { font-size:10px; color:var(--pb-faint); line-height:1.5; padding-left:2px; }
        /* correlation accumulating state */
        .pt-board .pb-accum { padding:18px 14px 14px; border:0.5px dashed var(--pb-line); border-radius:7px; background:var(--pb-surface); }
        .pt-board .pb-accum-title { font-size:12px; font-weight:600; color:var(--pb-ink); }
        .pt-board .pb-accum-detail { font-size:11px; color:var(--pb-muted); line-height:1.6; margin-top:3px; }
        .pt-board .pb-accum-bar { height:5px; border-radius:3px; background:var(--pb-line-soft); overflow:hidden; margin:7px 0 7px; }
        .pt-board .pb-accum-bar i { display:block; height:100%; border-radius:3px; background:var(--pb-accent); opacity:.8; }

        /* ---- hover layer, crosshair and tooltips ---- */
        .pt-board .pb-chip-info { cursor:help; }
        .pt-board .pb-chip-info:focus-visible { outline:2px solid var(--paper-action-on-surface, var(--pb-accent)); outline-offset:2px; }
        .pt-board .pb-chip-info:hover { border-color:var(--pb-accent); color:var(--pb-ink); }
        .pt-board .pb-hover-chart { position:relative; }
        .pt-board .pb-hover-chart svg { touch-action:pan-y; }
        .pt-board .pb-hit { cursor:crosshair; }
        .pt-board .pb-crosshair { stroke:var(--pb-accent); stroke-width:1; stroke-dasharray:3 3; opacity:0; pointer-events:none; transition:opacity .08s; }
        .pt-board .pb-card [data-tip]:not(.cal2-cell):not(.pb-hit) { cursor:default; }
        .pt-board .pb-hit[data-tip] { cursor:crosshair; }
        .pt-board .pb-hold-table tbody tr[data-tip]:hover { background:color-mix(in srgb, var(--pb-surface) 90%, transparent); }
        .pt-board .pb-hold-table tbody tr[data-tip]:focus-visible { outline:2px solid var(--pb-accent); outline-offset:-2px; }
        .pt-board .pb-tooltip { position:fixed; left:-9999px; top:-9999px; z-index:2147483000; box-sizing:border-box; width:max-content; max-width:min(320px, calc(100vw - 24px)); padding:8px 10px; border-radius:7px; background:var(--pb-card); color:var(--pb-ink); border:0.5px solid var(--pb-line); box-shadow:0 8px 24px rgba(15,23,38,.22); font-size:11px; line-height:1.55; opacity:0; pointer-events:none; transition:opacity .08s; }
        .pt-board .pb-tooltip.is-on { opacity:1; }
        .pt-board .pb-tip-title { font-size:11.5px; font-weight:650; color:var(--pb-ink); margin-bottom:4px; word-break:break-word; }
        .pt-board .pb-tip-code { font-size:10px; font-weight:400; color:var(--pb-faint); font-family:"SF Mono","JetBrains Mono",Menlo,monospace; margin-left:3px; }
        .pt-board .pb-tip-sub { font-size:10.5px; font-weight:600; color:var(--pb-muted); margin:4px 0 3px; }
        .pt-board .pb-tip-row { display:flex; align-items:baseline; justify-content:space-between; gap:12px; font-size:10.5px; color:var(--pb-muted); min-height:17px; }
        .pt-board .pb-tip-row > span { min-width:0; overflow-wrap:anywhere; }
        .pt-board .pb-tip-row > b { flex:0 0 auto; font-weight:600; color:var(--pb-ink); font-variant-numeric:tabular-nums; white-space:nowrap; }
        .pt-board .pb-tooltip .pt-up { color:var(--pb-up); }
        .pt-board .pb-tooltip .pt-down { color:var(--pb-down); }
        .pt-board .pb-tip-sep { height:0.5px; background:var(--pb-line-soft); margin:5px 0; }
        .pt-board .pb-tip-note { margin-top:4px; font-size:10px; line-height:1.5; color:var(--pb-faint); overflow-wrap:anywhere; }
        .pt-board .pb-tip-mono { font-family:"SF Mono","JetBrains Mono",Menlo,monospace; font-variant-numeric:tabular-nums; color:var(--pb-muted); }
        .pt-board .pb-tip-dot { display:inline-block; width:7px; height:7px; border-radius:2px; margin-right:4px; vertical-align:1px; }
        .pt-board .pb-tip-side { display:inline-block; font-size:9px; font-weight:600; padding:0 3px; border-radius:3px; margin-right:4px; line-height:1.55; color:#fff; }
        .pt-board .pb-tip-side.buy { background:var(--pb-accent); }
        .pt-board .pb-tip-side.sell { background:var(--pb-teal); }

        @media (max-width: 900px) {
          .pt-board { height:auto; min-height:0; }
          .pt-board .pb-body { flex-direction:column; }
          .pt-board .pb-splitter { display:none; }
          .pt-board .pb-left { flex:0 0 auto; width:100%; overflow:visible; padding:10px 10px 12px; border-bottom:0.5px solid var(--pb-line); }
          .pt-board .pb-feed-scroll { overflow:visible; padding:2px 10px 18px; }
          .pt-board .pb-right { min-height:240px; }
        }
      `

      /* ------------------------------------------------------------ controller */

      function pbCleanIds(list) {
        return [...new Set((Array.isArray(list) ? list : []).filter(id => PB_BY_ID[id]))]
      }
      function pbClampSplit(value) {
        return Math.min(PB_SPLIT_MAX, Math.max(PB_SPLIT_MIN, isFiniteNumber(value) ? value : PB_DEFAULT_SPLIT))
      }
      function pbReadPrefs(accountId) {
        try {
          const saved = JSON.parse(window.localStorage.getItem(`${BOARD_STORE_PREFIX}${accountId}`) || 'null')
          if (saved && typeof saved === 'object') {
            const left = Array.isArray(saved.left) ? pbCleanIds(saved.left) : [...PB_DEFAULT_LEFT]
            const right = Array.isArray(saved.right) ? pbCleanIds(saved.right).filter(id => !left.includes(id)) : [...PB_DEFAULT_RIGHT].filter(id => !left.includes(id))
            return { left, right, split: pbClampSplit(saved.split) }
          }
        } catch (_) {}
        return { left: [...PB_DEFAULT_LEFT], right: [...PB_DEFAULT_RIGHT], split: PB_DEFAULT_SPLIT }
      }

      function pbHoldingsHtml(b) {
        const holdings = [...b.holdings].sort((a, c) => c.weightPct - a.weightPct)
        const receivableCents = Math.max(0, b.receivableCents || 0)
        const receivablePct = b.equityCents > 0 ? receivableCents / b.equityCents : 0
        const rows = holdings.map(h => {
          const name = h.name ?? h.symbol
          const locked = Math.max(0, (h.qty ?? 0) - (h.available ?? 0))
          const dividendPart = (h.pnlCents ?? 0) - (h.pricePnlCents ?? 0)
          const openedDate = h.openedAt ? dateFormat.format(new Date(h.openedAt)) : null
          const holdingText = openedDate
            ? `自 ${pbEsc(openedDate)} · ${h.holdingDays > 0 ? `${h.holdingDays} 天` : '今日建仓'}`
            : (h.holdingDays > 0 ? `${h.holdingDays} 个自然日` : '—')
          let body = pbTipRowHtml('数量', `${count(h.qty)} ${pbEsc(h.unit || '股')}`)
          body += pbTipRowHtml('可卖', `${count(h.available)} ${pbEsc(h.unit || '股')}${locked > 0 ? `（锁定 ${count(locked)}，T+1 或当日买入不可卖）` : ' · 全部可卖'}`)
          body += pbTipRowHtml('持有天数', holdingText)
          body += pbTipRowHtml('成本价', `¥${price(h.avgCost, h.priceDecimals)} · 含买入费用`)
          body += pbTipRowHtml('现价', h.lastPrice !== undefined ? `¥${price(h.lastPrice, h.priceDecimals)}` : '暂无估值')
          body += pbTipRowHtml('市值', `¥${cents(h.marketValueCents)}`)
          body += pbTipRowHtml('占总资产', pct(h.weightPct))
          body += pbTipSepHtml
          body += pbTipRowHtml('含息浮盈亏', pbSignedCents(h.pnlCents), pbToneClass(h.pnlCents))
          body += pbTipRowHtml('其中：价差浮盈亏', pbSignedCents(h.pricePnlCents), pbToneClass(h.pricePnlCents))
          body += pbTipRowHtml('其中：分红 / 利息等', pbSignedCents(dividendPart), pbToneClass(dividendPart))
          body += pbTipRowHtml('含息收益率', pbSignedPct(h.returnPct), pbToneClass(h.returnPct))
          body += pbTipRowHtml('价格变动收益率', pbSignedPct(h.priceReturnPct), pbToneClass(h.priceReturnPct))
          body += pbTipRowHtml('收益贡献', pbSignedPct(h.contributionPct), pbToneClass(h.contributionPct))
          const note = '口径：含息浮盈亏 = 价差浮盈亏 + 已入账及应收分红；含息收益率 = 含息浮盈亏 ÷ 持仓成本（成本含买入费用）；收益贡献 = 含息浮盈亏 ÷ 净投入资本。市值 = 数量 × 现价；比例 = 市值 ÷ 总资产（含现金）。' + (h.moneyMarket ? ' 货币基金收益按日计提，计入含息浮盈亏。' : '')
          const tip = pbTipBox(`${pbEsc(name)}<span class="pb-tip-code">${pbEsc(h.symbol)}</span>`, body, note)
          return `<tr tabindex="0" data-tip="${pbEsc(tip)}">
            <td class="pb-h-name"><div class="pb-hold-name">${pbEsc(name)}</div><div class="pb-hold-code">${pbEsc(h.symbol)}</div></td>
            <td class="pb-num"><div class="pb-hold-val">${count(h.qty)} <span class="pb-unit">${pbEsc(h.unit || '股')}</span></div><div class="pb-hold-sub">可卖 ${count(h.available)}</div></td>
            <td class="pb-num"><div class="pb-hold-val pb-hold-cost">${price(h.avgCost, h.priceDecimals)}</div><div class="pb-hold-val pb-hold-price">${price(h.lastPrice, h.priceDecimals)}</div></td>
            <td class="pb-num"><div class="pb-hold-val">¥${cents(h.marketValueCents)}</div></td>
            <td class="pb-num"><div class="pb-hold-val pb-hold-weight">${pct(h.weightPct)}</div></td>
            <td class="pb-num"><div class="pb-hold-val">${h.holdingDays > 0 ? `${h.holdingDays} 天` : '—'}</div></td>
            <td class="pb-num"><div class="pb-hold-val ${pbToneClass(h.pnlCents)}">${pbSignedCents(h.pnlCents)}</div><div class="pb-hold-sub ${pbToneClass(h.returnPct)}">${pbSignedPct(h.returnPct)}</div></td>
          </tr>`
        }).join('')
        const cashTip = pbTipBox('现金 <span class="pb-tip-code">可用资金</span>',
          pbTipRowHtml('可用现金', `¥${cents(b.cashCents)}`) +
          pbTipRowHtml('现金比例', pct(b.cashPct)) +
          pbTipRowHtml('持仓市值', `¥${cents(b.positionValueCents)}`) +
          pbTipRowHtml('总资产', `¥${cents(b.equityCents)}`),
          '现金比例 = 可用现金 ÷ 总资产（含现金）；现金不参与持仓浮盈亏计算，可用于买入或提款。')
        const cashRow = `<tr class="pb-cash-row" tabindex="0" data-tip="${pbEsc(cashTip)}"><td class="pb-h-name"><div class="pb-hold-name">现金</div><div class="pb-hold-code">可用资金</div></td><td class="pb-num"><div class="pb-hold-val pb-dash">—</div></td><td class="pb-num"><div class="pb-hold-val pb-dash">—</div></td><td class="pb-num"><div class="pb-hold-val">¥${cents(b.cashCents)}</div></td><td class="pb-num"><div class="pb-hold-val pb-hold-weight">${pct(b.cashPct)}</div></td><td class="pb-num"><div class="pb-hold-val pb-dash">—</div></td><td class="pb-num"><div class="pb-hold-val pb-dash">—</div></td></tr>`
        const receivableTip = pbTipBox('应收红利 <span class="pb-tip-code">尚未到账</span>',
          pbTipRowHtml('应收金额', `¥${cents(receivableCents)}`) +
          pbTipRowHtml('占总资产', pct(receivablePct)) +
          pbTipRowHtml('总资产', `¥${cents(b.equityCents)}`),
          '应收现金红利已计入总资产与含息浮盈亏，但在入账前不计入可用现金，也不属于持仓市值。')
        const receivableRow = receivableCents > 0
          ? `<tr class="pb-cash-row pb-receivable-row" tabindex="0" data-tip="${pbEsc(receivableTip)}"><td class="pb-h-name"><div class="pb-hold-name">应收红利</div><div class="pb-hold-code">尚未到账</div></td><td class="pb-num"><div class="pb-hold-val pb-dash">—</div></td><td class="pb-num"><div class="pb-hold-val pb-dash">—</div></td><td class="pb-num"><div class="pb-hold-val">¥${cents(receivableCents)}</div></td><td class="pb-num"><div class="pb-hold-val pb-hold-weight">${pct(receivablePct)}</div></td><td class="pb-num"><div class="pb-hold-val pb-dash">—</div></td><td class="pb-num"><div class="pb-hold-val pb-dash">—</div></td></tr>`
          : ''
        const totalWeightPct = b.positionPct + b.cashPct + receivablePct
        return `<div class="pt-card pb-hold-card">
          <div class="pb-hold-head">
            <div><div class="pb-hold-title">持仓列表</div><div class="pb-hold-sub">按当前市值占比从高到低排序</div></div>
            <span class="pb-hold-count">${b.holdingCount} 只</span>
          </div>
          <div class="pt-table-wrap pb-hold-wrap"><table class="pt-table pb-hold-table">
            <thead><tr><th>标的</th><th class="pb-num">数量 / 可卖</th><th class="pb-num">成本 / 现价</th><th class="pb-num">市值</th><th class="pb-num">比例</th><th class="pb-num">持有天数</th><th class="pb-num">浮盈亏 / 收益率 <span class="pb-help" role="img" tabindex="0" title="${PB_BOARD_TIP}" aria-label="含息口径说明：${PB_BOARD_TIP}">?</span></th></tr></thead>
            <tbody>${rows}${cashRow}${receivableRow}</tbody>
          </table></div>
          <div class="pb-hold-foot"><span>持仓 <b>${pct(b.positionPct)}</b></span><span>现金 <b>${pct(b.cashPct)}</b></span>${receivableCents > 0 ? `<span>应收红利 <b>${pct(receivablePct)}</b></span>` : ''}<span>合计 <b>${pct(totalWeightPct)}</b></span></div>
          <div class="pb-note pb-hold-note">比例 = 当前市值 ÷ 总资产（含现金） · 持有天数为自然日 · 浮盈亏 / 收益率为含息口径，收益率 = 含息浮盈亏 ÷ 持仓成本；悬停或聚焦行看完整拆解。</div>
        </div>`
      }

      function pbCreateBoardController(host, accountId) {
        let data = null
        let prefs = pbReadPrefs(accountId)
        let drawerOpen = false
        let libFilter = 'all'
        let libSearch = ''
        let focusSearch = false
        let revealId = null
        let lastWidth = 0
        let resizeTimer = 0
        let tipEl = null
        let tipVisible = false
        let tipTarget = null
        let crossLine = null

        const columnOf = id => prefs.left.includes(id) ? 'left' : prefs.right.includes(id) ? 'right' : null
        const columnIds = col => col === 'left' ? prefs.left : prefs.right
        const enabledTotal = () => prefs.left.length + prefs.right.length
        function savePrefs() {
          try { window.localStorage.setItem(`${BOARD_STORE_PREFIX}${accountId}`, JSON.stringify({ left: prefs.left, right: prefs.right, split: prefs.split })) } catch (_) {}
        }
        function filteredCards() {
          const q = libSearch.trim().toLowerCase()
          return PB_CARDS.filter(card => {
            const on = columnOf(card.id) !== null
            if (libFilter === 'on' && !on) return false
            if (libFilter === 'off' && on) return false
            if (q && !`${card.title} ${card.description} ${card.id}`.toLowerCase().includes(q)) return false
            return true
          })
        }
        function cardControls(card, col) {
          const ids = columnIds(col), idx = ids.indexOf(card.id)
          const prev = idx > 0 ? ids[idx - 1] : '', next = idx >= 0 && idx < ids.length - 1 ? ids[idx + 1] : ''
          const target = col === 'left' ? 'right' : 'left'
          const moveLabel = target === 'right' ? '移至右栏' : '移至左栏'
          return `<div class="pb-card-actions">
            <button class="pb-btn" data-action="up" data-id="${card.id}" ${prev ? '' : 'disabled'} title="在本栏内上移一张">↑</button>
            <button class="pb-btn" data-action="down" data-id="${card.id}" ${next ? '' : 'disabled'} title="在本栏内下移一张">↓</button>
            <button class="pb-btn move" data-action="move" data-target="${target}" data-id="${card.id}" title="把这张图${moveLabel.slice(0, 2)}，排到${target === 'left' ? '左' : '右'}栏末尾">${moveLabel}</button>
            <button class="pb-btn hide" data-action="hide" data-id="${card.id}" title="从看板隐藏（仍保留在图表库，可随时加回）">隐藏</button>
          </div>`
        }
        function cardHtml(card, col, narrow) {
          let content
          try { content = PB_RENDERERS[card.id](data, narrow) }
          catch (cause) { content = `<div class="pb-chart-error">渲染失败：${pbEsc(cause && cause.message ? cause.message : String(cause))}</div>` }
          return `<article class="pb-card" data-card-id="${card.id}" data-column="${col}">
            <div class="pb-card-head"><div class="pb-card-titles"><h3 class="pb-card-title">${pbEsc(card.title)}</h3></div>${cardControls(card, col)}</div>
            <div class="pb-card-chart">${content}</div>
          </article>`
        }
        function leftHtml(narrow) {
          const cards = prefs.left.map(id => PB_BY_ID[id])
          return pbHoldingsHtml(data) + (cards.length === 0 ? '' : `<div class="pb-left-feed">${cards.map(card => cardHtml(card, 'left', narrow)).join('')}</div>`)
        }
        function rightHtml(narrow) {
          const cards = prefs.right.map(id => PB_BY_ID[id])
          if (cards.length === 0) {
            return `<div class="pb-empty-right"><h3>右栏还没有图表</h3><p>打开图表库，点每行的「右」即可把图表加到右栏；左栏的持仓列表始终保留。</p><button class="pt-btn pb-openlib" data-action="open-drawer">＋ 打开图表库</button></div>`
          }
          const remaining = PB_CARDS.length - enabledTotal()
          const end = remaining > 0
            ? `<div class="pb-feed-end"><span>还有 ${remaining} 张在图表库</span><button class="pt-btn" data-action="open-drawer">＋ 添加更多图表</button></div>`
            : `<div class="pb-feed-end"><span>全部 ${PB_CARDS.length} 张图表已显示</span></div>`
          return `<div class="pb-feed">${cards.map(card => cardHtml(card, 'right', narrow)).join('')}${end}</div>`
        }
        function libItemHtml(card) {
          const col = columnOf(card.id)
          const active = place => col === place || (place === 'none' && !col)
          const btn = (place, label, title) => `<button type="button" data-place="${place}" data-id="${card.id}" class="${active(place) ? 'active' : ''}" title="${title}" aria-pressed="${active(place)}">${label}</button>`
          return `<div class="pb-lib-item">
            <div class="pb-lib-thumb" aria-hidden="true">${PB_THUMBS[card.id] || ''}</div>
            <div class="pb-lib-text"><div class="pb-lib-title">${pbEsc(card.title)}</div><div class="pb-lib-desc">${pbEsc(card.description)}</div></div>
            <div class="pb-place" role="group" aria-label="${pbEsc(card.title)} 放在哪一栏">${btn('left', '左', '显示在左栏（持仓列表下方）')}${btn('right', '右', '显示在右栏')}${btn('none', '隐', '隐藏，不显示')}</div>
          </div>`
        }
        function drawerHtml() {
          const shown = enabledTotal(), hidden = PB_CARDS.length - shown
          const filters = [['all', `全部 ${PB_CARDS.length}`], ['on', `已显示 ${shown}`], ['off', `已隐藏 ${hidden}`]]
          const items = filteredCards()
          return `<div class="pb-scrim"><aside class="pb-drawer" aria-label="可视化库">
            <div class="pb-lib-head"><div><h3>可视化库</h3><p>点每行的「左 / 右」选择展示在哪一栏；「隐」不显示。默认左栏只放持仓列表，右栏开启 3 张，共 ${PB_CARDS.length} 张。</p></div><button class="pb-lib-close" data-action="close-drawer" aria-label="关闭图表库">×</button></div>
            <div class="pb-lib-controls"><input class="pb-search" data-lib-search type="search" value="${pbEsc(libSearch)}" placeholder="搜索图表名称或说明" aria-label="搜索可视化"><div class="pb-filter">${filters.map(([key, label]) => `<button data-lib-filter="${key}" class="${libFilter === key ? 'active' : ''}">${label}</button>`).join('')}</div></div>
            <div class="pb-lib-list">${items.length === 0 ? '<div class="pb-lib-blank">没有匹配的图表</div>' : items.map(libItemHtml).join('')}</div>
            <div class="pb-lib-foot"><span class="count">左栏 ${prefs.left.length} 张 · 右栏 ${prefs.right.length} 张</span><button class="pb-link" data-action="hide-all" ${shown === 0 ? 'disabled' : ''}>全部隐藏</button></div>
          </aside></div>`
        }

        function hideTip() {
          if (tipEl) tipEl.classList.remove('is-on')
          tipVisible = false
          tipTarget = null
          if (crossLine) { crossLine.style.opacity = '0'; crossLine = null }
        }
        function positionTip(clientX, clientY) {
          if (!tipEl || !tipVisible) return
          const pad = 10, offset = 14
          const rect = tipEl.getBoundingClientRect()
          const vw = window.innerWidth, vh = window.innerHeight
          let left = clientX + offset
          let top = clientY + offset
          if (left + rect.width > vw - pad) left = clientX - rect.width - offset
          if (top + rect.height > vh - pad) top = clientY - rect.height - offset
          left = Math.max(pad, Math.min(left, vw - rect.width - pad))
          top = Math.max(pad, Math.min(top, vh - rect.height - pad))
          tipEl.style.left = `${Math.round(left)}px`
          tipEl.style.top = `${Math.round(top)}px`
        }
        function showTip(target, event, fromFocus = false) {
          if (!tipEl) return
          const html = target.getAttribute('data-tip')
          if (!html) return
          tipTarget = target
          tipEl.innerHTML = html
          tipEl.classList.add('is-on')
          tipVisible = true
          let cx = event && Number.isFinite(event.clientX) ? event.clientX : null
          let cy = event && Number.isFinite(event.clientY) ? event.clientY : null
          if (fromFocus || cx === null || cy === null) {
            const rect = target.getBoundingClientRect()
            cx = rect.left + rect.width / 2
            cy = rect.top + rect.height / 2
          }
          positionTip(cx, cy)
          if (crossLine) { crossLine.style.opacity = '0'; crossLine = null }
          const chart = target.closest('[data-pb-cross]')
          const crossX = target.getAttribute('data-cross-x')
          if (chart && crossX !== null) {
            const line = chart.querySelector('.pb-crosshair')
            if (line) {
              line.setAttribute('x1', crossX); line.setAttribute('x2', crossX)
              line.style.opacity = '1'; crossLine = line
            }
          }
        }
        const onHoverOver = e => {
          const target = e.target && e.target.closest ? e.target.closest('[data-tip]') : null
          if (!target || !host.contains(target)) return
          showTip(target, e)
        }
        const onHoverMove = e => {
          if (tipVisible) positionTip(e.clientX, e.clientY)
        }
        const onHoverOut = e => {
          const from = e.target && e.target.closest ? e.target.closest('[data-tip]') : null
          if (!from) return
          const to = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('[data-tip]') : null
          if (to === from) return
          hideTip()
        }
        const onHoverFocus = e => {
          const target = e.target && e.target.closest ? e.target.closest('[data-tip]') : null
          if (!target || !target.matches('[tabindex]')) return
          showTip(target, null, true)
        }
        const onHoverBlur = e => {
          if (tipTarget && (tipTarget === e.target || tipTarget.contains?.(e.target))) hideTip()
        }

        function renderApp() {
          if (!data) return
          const focused = host.contains(document.activeElement) ? document.activeElement : null
          const active = focused && focused.matches?.('[data-lib-search]') ? focused : null
          const selStart = active ? active.selectionStart : null
          let focusSelector = null
          if (focused && focused !== active && focused !== host) {
            const act = focused.getAttribute?.('data-action'), id = focused.getAttribute?.('data-id')
            const place = focused.getAttribute?.('data-place'), filter = focused.getAttribute?.('data-lib-filter')
            if (act) focusSelector = id ? `[data-action="${act}"][data-id="${id}"]` : `[data-action="${act}"]`
            else if (place && id) focusSelector = `button[data-place="${place}"][data-id="${id}"]`
            else if (filter) focusSelector = `[data-lib-filter="${filter}"]`
            else if (focused.matches?.('.pb-splitter')) focusSelector = '.pb-splitter'
            else if (focused.matches?.('.pb-hit[data-cross-x]')) {
              const xVal = focused.getAttribute('data-cross-x')
              const card = focused.closest('[data-card-id]')?.getAttribute('data-card-id')
              if (card && xVal !== null) focusSelector = `[data-card-id="${card}"] .pb-hit[data-cross-x="${xVal}"]`
            }
          }
          const prevLeft = host.querySelector('.pb-left'), prevFeed = host.querySelector('.pb-feed-scroll'), prevList = host.querySelector('.pb-lib-list')
          const scrollLeft = prevLeft ? prevLeft.scrollTop : 0
          const scrollFeed = prevFeed ? prevFeed.scrollTop : 0
          const scrollList = prevList ? prevList.scrollTop : 0
          const totalWidth = host.clientWidth || lastWidth || 1100
          lastWidth = totalWidth
          const narrowLeft = Math.max(0, totalWidth * prefs.split - 76) < 560
          const narrowRight = Math.max(0, totalWidth * (1 - prefs.split) - 58) < 560
          let html = `<div class="pb-body" style="--split:${(prefs.split * 100).toFixed(2)}%">
            <aside class="pb-left" aria-label="左栏：持仓列表与图表">${leftHtml(narrowLeft)}</aside>
            <div class="pb-splitter" role="separator" aria-orientation="vertical" aria-label="调整左栏与右栏宽度" aria-valuemin="${Math.round(PB_SPLIT_MIN * 100)}" aria-valuemax="${Math.round(PB_SPLIT_MAX * 100)}" aria-valuenow="${Math.round(prefs.split * 100)}" tabindex="0" title="按住拖动调整左右比例 · 双击恢复 6:4"><span></span></div>
            <section class="pb-right" aria-label="右栏：图表流"><div class="pb-right-inner"><div class="pb-toolbar"><button class="pt-btn pb-openlib" data-action="open-drawer">＋ 打开图表库</button></div><div class="pb-feed-scroll">${rightHtml(narrowRight)}</div></div></section>
          </div>`
          if (drawerOpen) html += drawerHtml()
          tipEl = null; tipVisible = false; tipTarget = null; crossLine = null
          host.innerHTML = html
          tipEl = document.createElement('div')
          tipEl.className = 'pb-tooltip'
          tipEl.setAttribute('role', 'tooltip')
          host.appendChild(tipEl)
          const nl = host.querySelector('.pb-left'); if (nl) nl.scrollTop = scrollLeft
          const nf = host.querySelector('.pb-feed-scroll'); if (nf) nf.scrollTop = scrollFeed
          const nlist = host.querySelector('.pb-lib-list'); if (nlist) nlist.scrollTop = scrollList
          bindSplitter()
          if (active || focusSearch) {
            const input = host.querySelector('[data-lib-search]')
            if (input) {
              input.focus()
              try { input.setSelectionRange(selStart ?? input.value.length, selStart ?? input.value.length) } catch (_) {}
            }
            focusSearch = false
          } else if (focusSelector) {
            const nextFocus = host.querySelector(focusSelector)
            if (nextFocus) nextFocus.focus({ preventScroll: true })
          }
          if (revealId) {
            const target = host.querySelector(`[data-card-id="${revealId}"]`)
            const pane = target ? target.closest('.pb-feed-scroll, .pb-left') : null
            if (target && pane) pane.scrollTop += target.getBoundingClientRect().top - pane.getBoundingClientRect().top - 6
            revealId = null
          }
        }

        function setPlacement(id, place) {
          if (!PB_BY_ID[id]) return
          const prev = columnOf(id)
          prefs.left = prefs.left.filter(x => x !== id)
          prefs.right = prefs.right.filter(x => x !== id)
          if (place === 'left') prefs.left.push(id)
          else if (place === 'right') prefs.right.push(id)
          if (place !== 'none' && prev !== place) revealId = id
          savePrefs(); renderApp()
        }
        function moveViz(id, dir) {
          const col = columnOf(id); if (!col) return
          const ids = columnIds(col); const idx = ids.indexOf(id), other = ids[idx + dir]
          if (idx < 0 || other === undefined) return
          ;[ids[idx], ids[idx + dir]] = [ids[idx + dir], ids[idx]]
          savePrefs(); renderApp()
        }

        function bindSplitter() {
          const splitter = host.querySelector('.pb-splitter'); const body = host.querySelector('.pb-body')
          if (!splitter || !body) return
          const apply = () => { body.style.setProperty('--split', `${(prefs.split * 100).toFixed(2)}%`); splitter.setAttribute('aria-valuenow', String(Math.round(prefs.split * 100))) }
          splitter.addEventListener('pointerdown', ev => {
            if (ev.button !== undefined && ev.button !== 0) return
            ev.preventDefault()
            const rect = body.getBoundingClientRect(); const startX = ev.clientX, startFrac = prefs.split
            document.body.classList.add('pb-resizing')
            const onMove = e => { prefs.split = pbClampSplit(startFrac + (e.clientX - startX) / rect.width); apply() }
            const onUp = () => {
              window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp)
              document.body.classList.remove('pb-resizing')
              savePrefs(); renderApp()
            }
            window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onUp)
          })
          splitter.addEventListener('dblclick', () => { prefs.split = PB_DEFAULT_SPLIT; savePrefs(); renderApp() })
          splitter.addEventListener('keydown', ev => {
            if (ev.key === 'ArrowLeft') { prefs.split = pbClampSplit(prefs.split - 0.02); apply(); savePrefs(); ev.preventDefault() }
            else if (ev.key === 'ArrowRight') { prefs.split = pbClampSplit(prefs.split + 0.02); apply(); savePrefs(); ev.preventDefault() }
            else if (ev.key === 'Home') { prefs.split = PB_DEFAULT_SPLIT; apply(); savePrefs(); ev.preventDefault() }
          })
        }

        const onClick = e => {
          const filterBtn = e.target.closest('[data-lib-filter]')
          if (filterBtn) { libFilter = filterBtn.dataset.libFilter; renderApp(); return }
          const placeBtn = e.target.closest('button[data-place]')
          if (placeBtn) {
            const id = placeBtn.dataset.id, place = placeBtn.dataset.place
            if (place === 'none') { if (columnOf(id) !== null) setPlacement(id, 'none') }
            else if (columnOf(id) !== place) setPlacement(id, place)
            return
          }
          const action = e.target.closest('[data-action]')
          if (action) {
            const act = action.dataset.action, id = action.dataset.id
            if (act === 'up') moveViz(id, -1)
            else if (act === 'down') moveViz(id, 1)
            else if (act === 'hide') setPlacement(id, 'none')
            else if (act === 'move') setPlacement(id, action.dataset.target || (columnOf(id) === 'left' ? 'right' : 'left'))
            else if (act === 'hide-all') { prefs.left = []; prefs.right = []; savePrefs(); renderApp() }
            else if (act === 'open-drawer') { drawerOpen = true; renderApp() }
            else if (act === 'close-drawer') { drawerOpen = false; renderApp() }
            return
          }
          if (e.target.classList?.contains('pb-scrim')) { drawerOpen = false; renderApp() }
        }
        const onInput = e => {
          const input = e.target.closest('[data-lib-search]')
          if (!input) return
          libSearch = input.value; focusSearch = true; renderApp()
        }
        const onResize = () => {
          clearTimeout(resizeTimer)
          resizeTimer = setTimeout(() => { if (host.clientWidth && host.clientWidth !== lastWidth) renderApp() }, 120)
        }
        host.addEventListener('click', onClick)
        host.addEventListener('input', onInput)
        host.addEventListener('mouseover', onHoverOver)
        host.addEventListener('mousemove', onHoverMove)
        host.addEventListener('mouseout', onHoverOut)
        host.addEventListener('focusin', onHoverFocus)
        host.addEventListener('focusout', onHoverBlur)
        host.addEventListener('scroll', hideTip, true)
        window.addEventListener('scroll', hideTip, true)
        window.addEventListener('resize', onResize)

        return {
          setData(next) { if (!next) return; data = next; renderApp() },
          destroy() {
            host.removeEventListener('click', onClick); host.removeEventListener('input', onInput)
            host.removeEventListener('mouseover', onHoverOver); host.removeEventListener('mousemove', onHoverMove); host.removeEventListener('mouseout', onHoverOut)
            host.removeEventListener('focusin', onHoverFocus); host.removeEventListener('focusout', onHoverBlur)
            host.removeEventListener('scroll', hideTip, true); window.removeEventListener('scroll', hideTip, true)
            window.removeEventListener('resize', onResize)
            clearTimeout(resizeTimer); document.body.classList.remove('pb-resizing')
          },
        }
      }

      function PBHost({ board, accountId }) {
        const hostRef = useRef(null)
        const ctrlRef = useRef(null)
        useEffect(() => {
          const ctrl = pbCreateBoardController(hostRef.current, accountId)
          ctrlRef.current = ctrl
          if (board) ctrl.setData(board)
          return () => { ctrl.destroy(); ctrlRef.current = null }
        }, [])
        useEffect(() => { if (board) ctrlRef.current?.setData(board) }, [board])
        return h('div', { className: 'pt-board', ref: hostRef })
      }

      /** Stock analysis tab: holdings rail + customizable chart feed. */
      function StockBoardTab({ board, accountId }) {
        if (!board) return h('div', { className: 'pt-empty', style: { padding: '24px 4px' } }, '加载持仓分析…')
        return h(React.Fragment, null,
          h('style', null, PB_BOARD_CSS),
          h(PBHost, { key: accountId ?? 'default', board, accountId: accountId ?? 'default' }),
        )
      }

      return { StockBoardTab, CSS: PB_BOARD_CSS }
    })()
