/* 65 · settings — the "设置 → 模拟交易" section: account fees/rules and new-account defaults. */

    /* ------------------------------------------------------- settings ----- */

    /** The section id; the host pairs the nav icon with this exact id. */
    const SETTINGS_SECTION_ID = 'paper-trading'

    const SETTINGS_SECTION_CSS = `
      ${PAPER_TOKEN_CSS}
      .pst-root { --pst-card:var(--dsw-alias-settings-card-fill, var(--paper-surface-raised));
        --pst-card-border:var(--dsw-alias-settings-card-stroke, var(--paper-control-border));
        --pst-control:var(--paper-control-border);
        --pst-input:var(--paper-input-surface);
        --pst-muted:var(--paper-muted);
        display:flex; flex-direction:column; gap:14px; box-sizing:border-box;
        color:var(--dsw-alias-label-primary, #171b22); font-size:12px; line-height:1.5;
        font-family:-apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif; }
      .pst-head { display:flex; flex-direction:column; gap:3px; }
      .pst-title { margin:0; font-size:16px; font-weight:650; }
      .pst-sub { margin:0; color:var(--pst-muted); font-size:11px; }
      .pst-scope { display:inline-flex; align-self:flex-start; padding:2px; gap:2px;
        border:1px solid var(--pst-control); border-radius:6px; background:transparent; }
      .pst-scope button { min-height:26px; padding:3px 12px; border:0; border-radius:4px; background:transparent;
        color:var(--pst-muted); font:inherit; cursor:pointer; transition:background-color .12s, color .12s; }
      .pst-scope button:hover:not([data-active="true"]):not(:disabled) { background:var(--paper-btn-hover); color:var(--paper-btn-ink); }
      .pst-scope button:active:not([data-active="true"]):not(:disabled) { background:var(--paper-btn-active); color:var(--paper-btn-ink); }
      .pst-scope button:disabled { opacity:.35; cursor:default; }
      .pst-scope button[data-active="true"] { background:var(--paper-btn-active); color:var(--paper-btn-ink); font-weight:600; }
      .pst-grid { display:grid; grid-template-columns:repeat(auto-fit, minmax(min(320px, 100%), 1fr)); gap:14px; align-items:start; }
      .pst-grid[data-single="true"] { grid-template-columns:minmax(0, 560px); }
      .pst-card { display:flex; flex-direction:column; gap:12px; box-sizing:border-box; padding:14px 16px;
        border:1px solid var(--pst-card-border); border-radius:8px; background:var(--pst-card); min-width:0; }
      .pst-card-head { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
      .pst-card-title { margin:0; font-size:13px; font-weight:650; }
      .pst-state { padding:1px 7px; border:1px solid var(--dsw-alias-border-l2, rgba(45,49,66,.18)); border-radius:999px; color:var(--pst-muted); font-size:10px; }
      .pst-state[data-tone="warn"] { color:var(--dsw-alias-state-warning-primary, #a06a12); }
      .pst-pick { display:flex; align-items:center; gap:8px; }
      .pst-pick select { flex:1 1 auto; min-width:0; height:28px; padding:2px 6px; border:1px solid var(--pst-control);
        border-radius:4px; background:var(--pst-input); color:inherit; font:inherit; }
      .pst-field { display:flex; flex-direction:column; gap:3px; min-width:0; }
      .pst-field > span { color:var(--pst-muted); font-size:11px; }
      .pst-row { display:grid; grid-template-columns:repeat(auto-fit, minmax(140px, 1fr)); gap:10px; }
      .pst-input { width:100%; min-width:0; box-sizing:border-box; height:28px; padding:4px 7px;
        border:1px solid var(--pst-control); border-radius:4px; background:var(--pst-input);
        color:inherit; font:inherit; font-variant-numeric:tabular-nums; }
      .pst-hint { color:var(--pst-muted); font-size:10px; }
      .pst-err { color:var(--dsw-alias-state-error-primary, #a33b2a); font-size:11px; }
      .pst-ok { color:var(--dsw-alias-state-success-primary, #2f6b47); font-size:11px; }
      .pst-seg { display:flex; flex-wrap:wrap; gap:6px; }
      .pst-chip { min-height:24px; padding:2px 8px; border:1px solid var(--paper-btn-line); border-radius:999px;
        background:transparent; color:var(--paper-btn-muted); font:inherit; font-size:11px; cursor:pointer;
        transition:background-color .12s, border-color .12s, color .12s; }
      .pst-chip:hover { border-color:var(--paper-action-fill); color:var(--paper-action-on-surface); background:color-mix(in srgb, var(--paper-action-fill) 8%, transparent); }
      .pst-chip:active:not(:disabled) { background:color-mix(in srgb, var(--paper-action-fill) 12%, transparent); }
      .pst-chip:disabled { opacity:.35; cursor:default; }
      details.pst-advanced { border-top:1px dashed var(--dsw-alias-border-l2, rgba(45,49,66,.18)); padding-top:8px; }
      details.pst-advanced > summary { cursor:pointer; color:var(--pst-muted); font-size:11px; }
      details.pst-advanced > div { margin-top:8px; }
      .pst-example { padding:8px 10px; border:1px solid var(--dsw-alias-border-l2, rgba(45,49,66,.18)); border-radius:6px;
        background:var(--paper-surface); color:var(--pst-muted); font-size:11px;
        font-variant-numeric:tabular-nums; }
      .pst-example b { color:inherit; font-weight:600; }
      .pst-actions { display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
      .pst-btn { min-height:28px; padding:3px 12px; border:1px solid var(--paper-btn-line); border-radius:5px;
        background:transparent; color:var(--paper-btn-muted); font:inherit; cursor:pointer;
        transition:background-color .12s, border-color .12s, color .12s; }
      .pst-btn:hover:not(:disabled) { border-color:var(--paper-btn-line-hover); background:var(--paper-btn-hover); color:var(--paper-btn-ink); }
      .pst-btn:active:not(:disabled) { border-color:var(--paper-btn-line-active); background:var(--paper-btn-active); color:var(--paper-btn-ink); }
      .pst-btn:disabled { opacity:.35; cursor:default; }
      .pst-btn-primary { border-color:var(--paper-action-fill); background:var(--paper-action-fill);
        color:var(--paper-action-ink); font-weight:600; }
      .pst-btn-primary:hover:not(:disabled) { background:var(--paper-action-hover); border-color:var(--paper-action-hover); color:var(--paper-action-ink); }
      .pst-btn-primary:active:not(:disabled) { background:var(--paper-action-hover); border-color:var(--paper-action-hover); color:var(--paper-action-ink); }
      .pst-btn-primary[disabled] { opacity:1; background:var(--dsw-alias-button-primary-dimmed, var(--paper-surface-raised));
        border-color:var(--pst-control); color:var(--dsw-alias-label-primary-dimmed, var(--pst-muted)); }
      .pst-btn-quiet { border-color:transparent; color:var(--pst-muted); }
      .pst-btn-quiet:hover:not(:disabled) { border-color:transparent; background:var(--paper-btn-hover); color:var(--paper-btn-ink); }
      .pst-btn-quiet:active:not(:disabled) { border-color:transparent; background:var(--paper-btn-active); color:var(--paper-btn-ink); }
    `

    /** Trim a fixed-decimal string without trailing zeros. */
    function settingsTrim(value) {
      const text = String(value)
      if (!text.includes('.')) return text
      return text.replace(/0+$/u, '').replace(/\.$/u, '') || '0'
    }

    /** 0.00025 → "0.025" (percent). */
    function settingsPercentText(rate) {
      return Number.isFinite(rate) ? settingsTrim((rate * 100).toFixed(6)) : '0'
    }

    /** A percent input as a decimal rate, rounded to 1e-8 to avoid float tails. */
    function settingsPercentRate(text) {
      const value = Number(String(text).trim())
      if (!Number.isFinite(value)) return null
      return Math.round((value / 100) * 1e10) / 1e10
    }

    /** 500 → "5" (yuan). */
    function settingsYuanText(cents) {
      return Number.isFinite(cents) ? settingsTrim((cents / 100).toFixed(2)) : '0'
    }

    function settingsYuanCents(text) {
      const value = Number(String(text).trim())
      if (!Number.isFinite(value)) return null
      return Math.round(value * 100)
    }

    function settingsDraft(settings) {
      return {
        commissionRate: settingsPercentText(settings.commissionRate),
        minCommission: settingsYuanText(settings.minCommissionCents),
        stampDutyRate: settingsPercentText(settings.stampDutyRate),
        transferFeeRate: settingsPercentText(settings.transferFeeRate),
        enableT1: settings.enableT1 !== false,
        maxOrderNotional: settingsYuanText(settings.maxOrderNotionalCents),
        cashAnnualRate: settingsPercentText(settings.cashAnnualRate),
      }
    }

    function settingsFuturesDraft(settings) {
      return {
        marginUplift: settingsPercentText(settings.marginUplift),
        feeMultiplier: settingsTrim(Number(settings.feeMultiplier).toFixed(4)),
        warnRiskRatio: settingsTrim(Number(settings.warnRiskRatio).toFixed(4)),
        liquidateRiskRatio: settingsTrim(Number(settings.liquidateRiskRatio).toFixed(4)),
        closeBeforeDeListDays: String(settings.closeBeforeDeListDays),
        defaultFeePerLot: settingsYuanText(settings.defaultFeePerLotCents),
      }
    }

    function settingsRateField(text, label, max) {
      const rate = settingsPercentRate(text)
      if (rate === null || rate < 0 || rate > max) return { error: `${label}需在 0 到 ${settingsPercentText(max)}% 之间` }
      return { value: rate }
    }

    function settingsAmountField(text, label, maxCents = Number.MAX_SAFE_INTEGER) {
      const cents = settingsYuanCents(text)
      if (cents === null || cents < 0) return { error: `${label}需为非负金额` }
      if (cents > maxCents) return { error: `${label}不能超过 ${settingsYuanText(maxCents)} 元` }
      return { value: cents }
    }

    /** Validate the stock draft; returns the patch plus the first error per field. */
    function settingsStockPatch(draft) {
      const errors = {}
      const commission = settingsRateField(draft.commissionRate, '佣金率', 0.01)
      if (commission.error !== undefined) errors.commissionRate = commission.error
      const minCommission = settingsAmountField(draft.minCommission, '最低佣金', 10_000)
      if (minCommission.error !== undefined) errors.minCommission = minCommission.error
      const stamp = settingsRateField(draft.stampDutyRate, '印花税', 0.01)
      if (stamp.error !== undefined) errors.stampDutyRate = stamp.error
      const transfer = settingsRateField(draft.transferFeeRate, '过户费', 0.01)
      if (transfer.error !== undefined) errors.transferFeeRate = transfer.error
      const maxNotional = settingsAmountField(draft.maxOrderNotional, '单笔金额上限')
      if (maxNotional.error !== undefined) errors.maxOrderNotional = maxNotional.error
      const cashRate = settingsRateField(draft.cashAnnualRate, '现金年利率', 1)
      if (cashRate.error !== undefined) errors.cashAnnualRate = cashRate.error
      if (Object.keys(errors).length > 0) return { errors }
      return {
        errors,
        patch: {
          commissionRate: commission.value,
          minCommissionCents: minCommission.value,
          stampDutyRate: stamp.value,
          transferFeeRate: transfer.value,
          enableT1: draft.enableT1,
          maxOrderNotionalCents: maxNotional.value,
          cashAnnualRate: cashRate.value,
        },
      }
    }

    function settingsFuturesPatch(draft) {
      const errors = {}
      const margin = settingsRateField(draft.marginUplift, '保证金上浮', 1)
      if (margin.error !== undefined) errors.marginUplift = margin.error
      const multiplier = Number(String(draft.feeMultiplier).trim())
      if (!Number.isFinite(multiplier) || multiplier < 0 || multiplier > 10) errors.feeMultiplier = '手续费倍率需在 0 到 10 之间'
      const warn = Number(String(draft.warnRiskRatio).trim())
      if (!Number.isFinite(warn) || warn < 0 || warn > 2) errors.warnRiskRatio = '预警风险度需在 0 到 2 之间'
      const liquidate = Number(String(draft.liquidateRiskRatio).trim())
      if (!Number.isFinite(liquidate) || liquidate < 0 || liquidate > 2) errors.liquidateRiskRatio = '强平风险度需在 0 到 2 之间'
      const days = Number(String(draft.closeBeforeDeListDays).trim())
      if (!Number.isInteger(days) || days < 0 || days > 30) errors.closeBeforeDeListDays = '禁开天数需为 0 到 30 的整数'
      const fee = settingsAmountField(draft.defaultFeePerLot, '默认每手费')
      if (fee.error !== undefined) errors.defaultFeePerLot = fee.error
      if (Object.keys(errors).length > 0) return { errors }
      if (liquidate < warn) return { errors: { liquidateRiskRatio: '强平风险度不能低于预警风险度' } }
      return {
        errors,
        patch: {
          marginUplift: margin.value,
          feeMultiplier: multiplier,
          warnRiskRatio: warn,
          liquidateRiskRatio: liquidate,
          closeBeforeDeListDays: days,
          defaultFeePerLotCents: fee.value,
        },
      }
    }

    /** A fee preview for 1 万元 of stock; mirrors core/fees for the example line. */
    function settingsFeeExample(patch) {
      const amount = 1_000_000
      const commission = Math.max(Math.round(amount * patch.commissionRate), patch.minCommissionCents)
      const stamp = Math.round(amount * patch.stampDutyRate)
      const transfer = Math.round(amount * patch.transferFeeRate)
      return {
        buy: commission + transfer,
        sell: commission + stamp + transfer,
        commission,
        stamp,
        transfer,
      }
    }

    function settingsYuan(cents) {
      return money(cents / 100)
    }

    function settingsRequest(endpoint, payload, account) {
      return rpc(endpoint, payload, account)
    }

    function settingsAccountOf() {
      try {
        return window.localStorage.getItem(CURRENT_ACCOUNT_KEY) ?? ''
      } catch {
        return ''
      }
    }

    let settingsFieldSeq = 0

    /** One labelled text field used by both cards. */
    function SettingsField({ label, value, onChange, hint, error, inputMode = 'decimal' }) {
      const fieldId = useRef(null)
      if (fieldId.current === null) fieldId.current = `pst-field-${++settingsFieldSeq}`
      const errorId = `${fieldId.current}-err`
      return h('label', { className: 'pst-field' },
        h('span', null, label),
        h('input', {
          className: 'pst-input', value, inputMode, spellCheck: false,
          'aria-invalid': error === undefined ? undefined : 'true',
          'aria-describedby': error === undefined ? undefined : errorId,
          onChange: event => onChange(event.target.value),
        }),
        error === undefined ? null : h('span', { className: 'pst-err', id: errorId, role: 'alert' }, error),
        hint === undefined ? null : h('span', { className: 'pst-hint' }, hint),
      )
    }

    function SettingsSelect({ label, value, options, onChange, disabled = false }) {
      return h('label', { className: 'pst-field' },
        h('span', null, label),
        h('select', {
          className: 'pst-input', value, disabled,
          onChange: event => onChange(event.target.value),
        }, options.map(option => h('option', { key: option.value, value: option.value }, option.label))),
      )
    }

    function SettingsStatus({ state }) {
      const text = state === 'locked' ? '已锁定' : state === 'blocked' ? '账本异常' : '正常'
      return h('span', { className: 'pst-state', 'data-tone': state === 'normal' ? undefined : 'warn' }, text)
    }

    /**
     * Stock settings for one account. The starting cash is deliberately absent:
     * it is fixed by open/reset and belongs to the ticket/header flows.
     */
    function SettingsStockCard({ accounts, accountId, view, meta, onAccount, onDirtyChange }) {
      const [draft, setDraft] = useState(null)
      const [saved, setSaved] = useState('')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [loadedFor, setLoadedFor] = useState(null)

      useEffect(() => {
        if (view === null) {
          setDraft(null)
          setLoadedFor(null)
          return
        }
        setDraft(settingsDraft(view.settings))
        setLoadedFor(view.settings)
        setSaved('')
        setError('')
      }, [view])

      const dirty = loadedFor !== null && draft !== null && (
        draft.commissionRate !== settingsPercentText(loadedFor.commissionRate)
        || draft.minCommission !== settingsYuanText(loadedFor.minCommissionCents)
        || draft.stampDutyRate !== settingsPercentText(loadedFor.stampDutyRate)
        || draft.transferFeeRate !== settingsPercentText(loadedFor.transferFeeRate)
        || draft.enableT1 !== loadedFor.enableT1
        || draft.maxOrderNotional !== settingsYuanText(loadedFor.maxOrderNotionalCents)
        || draft.cashAnnualRate !== settingsPercentText(loadedFor.cashAnnualRate)
      )
      useEffect(() => { onDirtyChange?.(dirty) }, [dirty])
      if (view === null || draft === null) return h('div', { className: 'pst-card' }, h('div', { className: 'pst-card-head' }, h('h3', { className: 'pst-card-title' }, '股票账户')), h('div', { className: 'pst-hint' }, '加载中…'))
      const validation = settingsStockPatch(draft)
      const valid = Object.keys(validation.errors).length === 0
      const locked = meta?.locked === true
      const blocked = view.blocked === true
      const disabled = busy || locked || blocked
      const patchFromDraft = validation.patch
      const example = valid ? settingsFeeExample(patchFromDraft) : null
      const set = (key, value) => { setSaved(''); setDraft(current => ({ ...current, [key]: value })) }
      const save = async () => {
        if (!valid || disabled) return
        setBusy(true)
        setError('')
        setSaved('')
        try {
          const next = await settingsRequest('settings/update', { settings: validation.patch }, accountId)
          setDraft(settingsDraft(next))
          setLoadedFor(next)
          setSaved('已保存')
        } catch (cause) {
          setError(cause?.message ?? '保存失败')
        } finally {
          setBusy(false)
        }
      }
      const reset = async () => {
        if (disabled) return
        if (!window.confirm('恢复为内置默认费率与规则？')) return
        setBusy(true)
        setError('')
        try {
          const next = await settingsRequest('settings/update', { reset: true }, accountId)
          setDraft(settingsDraft(next))
          setLoadedFor(next)
          setSaved('已恢复默认')
        } catch (cause) {
          setError(cause?.message ?? '恢复失败')
        } finally {
          setBusy(false)
        }
      }
      const canSave = valid && !disabled && dirty
      const options = accounts.map(item => ({ value: item.id, label: item.name }))
      const changeAccount = id => {
        if (id === accountId) return
        if (dirty && !window.confirm('当前修改尚未保存，切换账户会丢弃。继续？')) return
        onAccount(id)
      }
      return h('div', { className: 'pst-card' },
        h('div', { className: 'pst-card-head' },
          h('h3', { className: 'pst-card-title' }, '股票账户'),
          h(SettingsStatus, { state: locked ? 'locked' : blocked ? 'blocked' : 'normal' }),
        ),
        options.length > 1 ? h(SettingsSelect, {
          label: '账户', value: accountId, options,
          disabled: busy,
          onChange: changeAccount,
        }) : null,
        locked ? h('div', { className: 'pst-hint' }, '账户已锁定，设置只读。') : null,
        blocked ? h('div', { className: 'pst-hint' }, '账本异常，先恢复或重置后才能修改设置。') : null,
        h('div', { className: 'pst-row' },
          h(SettingsField, {
            label: '佣金率（%）', value: draft.commissionRate,
            hint: `万 ${settingsTrim((Number(draft.commissionRate) * 100).toFixed(2))}`,
            error: validation.errors.commissionRate,
            onChange: value => set('commissionRate', value),
          }),
          h(SettingsField, {
            label: '最低佣金（元）', value: draft.minCommission,
            error: validation.errors.minCommission,
            onChange: value => set('minCommission', value),
          }),
        ),
        h('div', { className: 'pst-seg' },
          [['万 2.5', '0.025'], ['万 1.5', '0.015'], ['万 1', '0.01'], ['免 5', null]].map(([label, value]) =>
            h('button', {
              key: label, type: 'button', className: 'pst-chip',
              onClick: () => {
                setDraft(current => value === null
                  ? { ...current, minCommission: '0' }
                  : { ...current, commissionRate: value })
              },
            }, label),
          ),
        ),
        h('details', { className: 'pst-advanced' },
          h('summary', null, '交易所规则'),
          h('div', { className: 'pst-row' },
            h(SettingsField, {
              label: '印花税（%，卖出）', value: draft.stampDutyRate,
              error: validation.errors.stampDutyRate,
              onChange: value => set('stampDutyRate', value),
            }),
            h(SettingsField, {
              label: '过户费（%）', value: draft.transferFeeRate,
              error: validation.errors.transferFeeRate,
              onChange: value => set('transferFeeRate', value),
            }),
          ),
        ),
        h('div', { className: 'pst-row' },
          h(SettingsField, {
            label: '单笔金额上限（元）', value: draft.maxOrderNotional,
            hint: '0 表示不限制',
            error: validation.errors.maxOrderNotional,
            onChange: value => set('maxOrderNotional', value),
          }),
          h(SettingsField, {
            label: '现金年利率（%）', value: draft.cashAnnualRate,
            hint: '0 表示不计息',
            error: validation.errors.cashAnnualRate,
            onChange: value => set('cashAnnualRate', value),
          }),
        ),
        h('div', { className: 'pst-field' },
          h('span', null, 'T+1'),
          h('label', { className: 'pst-hint' },
            h('input', {
              type: 'checkbox', checked: draft.enableT1,
              onChange: event => set('enableT1', event.target.checked),
            }),
            ' 开启（模拟假设，下一交易日开盘生效）',
          ),
        ),
        example === null ? null : h('div', { className: 'pst-example' },
          '1 万元股票：买入 ', h('b', null, settingsYuan(example.buy)),
          '（佣金 ', settingsYuan(example.commission), ' + 过户费 ', settingsYuan(example.transfer), '）',
          ' · 卖出 ', h('b', null, settingsYuan(example.sell)),
          '（含印花税 ', settingsYuan(example.stamp), '）',
        ),
        h('div', { className: 'pst-actions' },
          h('button', {
            type: 'button', className: 'pst-btn pst-btn-primary',
            disabled: !canSave, onClick: save,
          }, busy ? '保存中…' : '保存'),
          h('button', {
            type: 'button', className: 'pst-btn', disabled: disabled || busy, onClick: reset,
          }, '恢复默认'),
          saved !== '' ? h('span', { className: 'pst-ok', role: 'status', 'aria-live': 'polite' }, saved) : null,
          error !== '' ? h('span', { className: 'pst-err', role: 'alert' }, error) : null,
        ),
      )
    }

    /** Futures settings for one selected account; no starting cash here. */
    function SettingsFuturesCard({ accounts, accountId, view, meta, onAccount, onDirtyChange, onSaved }) {
      const [draft, setDraft] = useState(null)
      const [loadedFor, setLoadedFor] = useState(null)
      const [saved, setSaved] = useState('')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const alive = useRef(true)
      const requestSeq = useRef(0)
      const selected = useRef(accountId)
      selected.current = accountId
      useEffect(() => {
        alive.current = true
        requestSeq.current += 1
        setBusy(false)
        setSaved('')
        setError('')
        return () => { alive.current = false }
      }, [accountId])
      useEffect(() => {
        if (view === null) {
          setDraft(null)
          setLoadedFor(null)
          return
        }
        setDraft(settingsFuturesDraft(view.settings))
        setLoadedFor(view.settings)
        setSaved('')
        setError('')
      }, [view])
      const dirty = loadedFor !== null && draft !== null && (
        draft.marginUplift !== settingsPercentText(loadedFor.marginUplift)
        || draft.feeMultiplier !== settingsTrim(Number(loadedFor.feeMultiplier).toFixed(4))
        || draft.warnRiskRatio !== settingsTrim(Number(loadedFor.warnRiskRatio).toFixed(4))
        || draft.liquidateRiskRatio !== settingsTrim(Number(loadedFor.liquidateRiskRatio).toFixed(4))
        || draft.closeBeforeDeListDays !== String(loadedFor.closeBeforeDeListDays)
        || draft.defaultFeePerLot !== settingsYuanText(loadedFor.defaultFeePerLotCents)
      )
      useEffect(() => { onDirtyChange?.(dirty) }, [dirty])
      if (view === null || draft === null) return h('div', { className: 'pst-card' }, h('div', { className: 'pst-card-head' }, h('h3', { className: 'pst-card-title' }, '期货账户')), h('div', { className: 'pst-hint' }, '加载中…'))
      const validation = settingsFuturesPatch(draft)
      const valid = Object.keys(validation.errors).length === 0
      const locked = meta?.locked === true
      const blocked = view.blocked === true
      const disabled = busy || locked || blocked
      const set = (key, value) => { setSaved(''); setDraft(current => ({ ...current, [key]: value })) }
      const save = async () => {
        if (!valid || disabled || !dirty || accountId === '') return
        const target = accountId
        const run = ++requestSeq.current
        setBusy(true)
        setError('')
        setSaved('')
        try {
          const next = await settingsRequest('futures/settings/update', { settings: validation.patch }, target)
          if (!alive.current || run !== requestSeq.current || selected.current !== target) return
          setDraft(settingsFuturesDraft(next))
          setLoadedFor(next)
          setSaved('已保存')
          onSaved?.()
        } catch (cause) {
          if (alive.current && run === requestSeq.current && selected.current === target) {
            setError(cause?.message ?? '保存失败')
            if (cause?.code === 'ACCOUNT_ARCHIVED' || cause?.code === 'ACCOUNT_LOCKED') onSaved?.()
          }
        } finally {
          if (alive.current && run === requestSeq.current) setBusy(false)
        }
      }
      const reset = async () => {
        if (disabled || accountId === '') return
        if (!window.confirm('恢复为内置默认期货参数？')) return
        const target = accountId
        const run = ++requestSeq.current
        setBusy(true)
        setError('')
        try {
          const next = await settingsRequest('futures/settings/update', { reset: true }, target)
          if (!alive.current || run !== requestSeq.current || selected.current !== target) return
          setDraft(settingsFuturesDraft(next))
          setLoadedFor(next)
          setSaved('已恢复默认')
          onSaved?.()
        } catch (cause) {
          if (alive.current && run === requestSeq.current && selected.current === target) {
            setError(cause?.message ?? '恢复失败')
            if (cause?.code === 'ACCOUNT_ARCHIVED' || cause?.code === 'ACCOUNT_LOCKED') onSaved?.()
          }
        } finally {
          if (alive.current && run === requestSeq.current) setBusy(false)
        }
      }
      const options = (accounts ?? []).map(item => ({ value: item.id, label: item.name }))
      const changeAccount = id => {
        if (id === accountId) return
        if (dirty && !window.confirm('当前修改尚未保存，切换账户会丢弃。继续？')) return
        onAccount(id)
      }
      return h('div', { className: 'pst-card' },
        h('div', { className: 'pst-card-head' },
          h('h3', { className: 'pst-card-title' }, '期货账户'),
          h(SettingsStatus, { state: locked ? 'locked' : blocked ? 'blocked' : 'normal' }),
        ),
        options.length > 1 ? h(SettingsSelect, {
          label: '账户', value: accountId, options,
          disabled: busy,
          onChange: changeAccount,
        }) : null,
        locked ? h('div', { className: 'pst-hint' }, '账户已锁定，设置只读。') : null,
        blocked ? h('div', { className: 'pst-hint' }, '账本异常，先恢复或重置后才能修改设置。') : null,
        h('div', { className: 'pst-row' },
          h(SettingsField, {
            label: '保证金上浮（%）', value: draft.marginUplift,
            error: validation.errors.marginUplift,
            onChange: value => set('marginUplift', value),
          }),
          h(SettingsField, {
            label: '手续费倍率', value: draft.feeMultiplier,
            error: validation.errors.feeMultiplier,
            onChange: value => set('feeMultiplier', value),
          }),
        ),
        h('div', { className: 'pst-row' },
          h(SettingsField, {
            label: '预警风险度', value: draft.warnRiskRatio,
            error: validation.errors.warnRiskRatio,
            onChange: value => set('warnRiskRatio', value),
          }),
          h(SettingsField, {
            label: '强平风险度', value: draft.liquidateRiskRatio,
            error: validation.errors.liquidateRiskRatio,
            onChange: value => set('liquidateRiskRatio', value),
          }),
        ),
        h('div', { className: 'pst-row' },
          h(SettingsField, {
            label: '临近交割禁开（天）', value: draft.closeBeforeDeListDays,
            inputMode: 'numeric',
            error: validation.errors.closeBeforeDeListDays,
            onChange: value => set('closeBeforeDeListDays', value),
          }),
          h(SettingsField, {
            label: '默认每手费（元）', value: draft.defaultFeePerLot,
            hint: '交易所参数缺失时使用',
            error: validation.errors.defaultFeePerLot,
            onChange: value => set('defaultFeePerLot', value),
          }),
        ),
        h('div', { className: 'pst-actions' },
          h('button', {
            type: 'button', className: 'pst-btn pst-btn-primary',
            disabled: !valid || disabled || !dirty, onClick: save,
          }, busy ? '保存中…' : '保存'),
          h('button', {
            type: 'button', className: 'pst-btn', disabled: disabled || busy, onClick: reset,
          }, '恢复默认'),
          saved !== '' ? h('span', { className: 'pst-ok', role: 'status', 'aria-live': 'polite' }, saved) : null,
          error !== '' ? h('span', { className: 'pst-err', role: 'alert' }, error) : null,
        ),
      )
    }

    /** Defaults for new stock accounts; futures accounts use the shipped built-in defaults. */
    function SettingsDefaultsCard({ defaults, onDirtyChange }) {
      const [draft, setDraft] = useState(null)
      const [loadedFor, setLoadedFor] = useState(null)
      const [saved, setSaved] = useState('')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      useEffect(() => {
        if (defaults === null) {
          setDraft(null)
          setLoadedFor(null)
          return
        }
        setDraft(settingsDraft(defaults))
        setLoadedFor(defaults)
        setSaved('')
        setError('')
      }, [defaults])
      const dirty = loadedFor !== null && draft !== null && (
        draft.commissionRate !== settingsPercentText(loadedFor.commissionRate)
        || draft.minCommission !== settingsYuanText(loadedFor.minCommissionCents)
        || draft.stampDutyRate !== settingsPercentText(loadedFor.stampDutyRate)
        || draft.transferFeeRate !== settingsPercentText(loadedFor.transferFeeRate)
        || draft.enableT1 !== loadedFor.enableT1
        || draft.maxOrderNotional !== settingsYuanText(loadedFor.maxOrderNotionalCents)
        || draft.cashAnnualRate !== settingsPercentText(loadedFor.cashAnnualRate)
      )
      useEffect(() => { onDirtyChange?.(dirty) }, [dirty])
      if (defaults === null || draft === null) return h('div', { className: 'pst-card' }, h('div', { className: 'pst-hint' }, '加载中…'))
      const validation = settingsStockPatch(draft)
      const valid = Object.keys(validation.errors).length === 0
      const set = (key, value) => { setSaved(''); setDraft(current => ({ ...current, [key]: value })) }
      const save = async () => {
        if (!valid || busy || !dirty) return
        setBusy(true)
        setError('')
        setSaved('')
        try {
          const next = await settingsRequest('settings/defaults/update', { settings: validation.patch })
          setDraft(settingsDraft(next))
          setLoadedFor(next)
          setSaved('已保存')
        } catch (cause) {
          setError(cause?.message ?? '保存失败')
        } finally {
          setBusy(false)
        }
      }
      const reset = async () => {
        if (busy) return
        if (!window.confirm('恢复为内置默认值？')) return
        setBusy(true)
        setError('')
        try {
          const next = await settingsRequest('settings/defaults/update', { reset: true })
          setDraft(settingsDraft(next))
          setLoadedFor(next)
          setSaved('已恢复默认')
        } catch (cause) {
          setError(cause?.message ?? '恢复失败')
        } finally {
          setBusy(false)
        }
      }
      return h('div', { className: 'pst-card' },
        h('div', { className: 'pst-card-head' }, h('h3', { className: 'pst-card-title' }, '新账户默认')),
        h('div', { className: 'pst-hint' }, '只影响之后新建的股票账户；重置仍继承原账户。'),
        h('div', { className: 'pst-row' },
          h(SettingsField, {
            label: '佣金率（%）', value: draft.commissionRate,
            hint: `万 ${settingsTrim((Number(draft.commissionRate) * 100).toFixed(2))}`,
            error: validation.errors.commissionRate,
            onChange: value => set('commissionRate', value),
          }),
          h(SettingsField, {
            label: '最低佣金（元）', value: draft.minCommission,
            error: validation.errors.minCommission,
            onChange: value => set('minCommission', value),
          }),
        ),
        h('div', { className: 'pst-row' },
          h(SettingsField, {
            label: '单笔金额上限（元）', value: draft.maxOrderNotional,
            hint: '0 表示不限制',
            error: validation.errors.maxOrderNotional,
            onChange: value => set('maxOrderNotional', value),
          }),
          h(SettingsField, {
            label: '现金年利率（%）', value: draft.cashAnnualRate,
            hint: '0 表示不计息',
            error: validation.errors.cashAnnualRate,
            onChange: value => set('cashAnnualRate', value),
          }),
        ),
        h('div', { className: 'pst-field' },
          h('span', null, 'T+1'),
          h('label', { className: 'pst-hint' },
            h('input', {
              type: 'checkbox', checked: draft.enableT1,
              onChange: event => set('enableT1', event.target.checked),
            }),
            ' 新账户默认开启 T+1',
          ),
        ),
        h('details', { className: 'pst-advanced' },
          h('summary', null, '交易所规则'),
          h('div', { className: 'pst-row' },
            h(SettingsField, {
              label: '印花税（%，卖出）', value: draft.stampDutyRate,
              error: validation.errors.stampDutyRate,
              onChange: value => set('stampDutyRate', value),
            }),
            h(SettingsField, {
              label: '过户费（%）', value: draft.transferFeeRate,
              error: validation.errors.transferFeeRate,
              onChange: value => set('transferFeeRate', value),
            }),
          ),
        ),
        h('div', { className: 'pst-actions' },
          h('button', {
            type: 'button', className: 'pst-btn pst-btn-primary',
            disabled: !valid || busy || !dirty, onClick: save,
          }, busy ? '保存中…' : '保存'),
          h('button', {
            type: 'button', className: 'pst-btn', disabled: busy, onClick: reset,
          }, '恢复默认'),
          saved !== '' ? h('span', { className: 'pst-ok', role: 'status', 'aria-live': 'polite' }, saved) : null,
          error !== '' ? h('span', { className: 'pst-err', role: 'alert' }, error) : null,
        ),
      )
    }

    /**
     * The settings section: stock and futures cards side by side, plus the
     * profile-level defaults for newly created stock accounts.
     */
    function PaperSettingsSection() {
      const [scope, setScope] = useState('account')
      const [accounts, setAccounts] = useState([])
      const [accountId, setAccountId] = useState('')
      const [futuresAccounts, setFuturesAccounts] = useState([])
      const [futuresId, setFuturesId] = useState('')
      const [stockView, setStockView] = useState(null)
      const [stockMeta, setStockMeta] = useState(null)
      const [futuresView, setFuturesView] = useState(null)
      const [futuresMeta, setFuturesMeta] = useState(null)
      const [defaults, setDefaults] = useState(null)
      const [error, setError] = useState('')
      const [loading, setLoading] = useState(true)
      const [dirty, setDirty] = useState({ stock: false, futures: false, defaults: false })
      const alive = useRef(true)
      const seq = useRef(0)
      const stockSeq = useRef(0)
      const futuresSeq = useRef(0)
      const registrySeq = useRef(0)
      const selectedFutures = useRef('')
      selectedFutures.current = futuresId

      const loadDefaults = async () => {
        try {
          const next = await settingsRequest('settings/defaults/get')
          if (alive.current) setDefaults(next)
        } catch (cause) {
          if (alive.current) setError(cause?.message ?? '读取默认设置失败')
        }
      }
      const loadStock = async (id, known = accounts) => {
        if (!id) return
        const run = ++stockSeq.current
        try {
          const view = await settingsRequest('account/get', {}, id)
          // A rapid A→B→A switch can deliver B after A is selected; only the
          // newest request may set the card, or a save would target B's view.
          if (!alive.current || run !== stockSeq.current) return
          setStockView(view)
          setStockMeta(known.find(item => item.id === id) ?? null)
        } catch (cause) {
          if (alive.current && run === stockSeq.current) setError(cause?.message ?? '读取账户设置失败')
        }
      }
      const loadFutures = async (id, known = null) => {
        if (!id) return
        const run = ++futuresSeq.current
        try {
          const view = await settingsRequest('futures/account/get', {}, id)
          if (!alive.current || run !== futuresSeq.current) return
          setFuturesView(view)
          if (known !== null) setFuturesMeta(known.find(item => item.id === id) ?? null)
        } catch (cause) {
          if (alive.current && run === futuresSeq.current) setError(cause?.message ?? '读取期货设置失败')
        }
      }
      const load = async () => {
        const run = ++seq.current
        setLoading(true)
        setError('')
        try {
          const list = await settingsRequest('accounts/list', { includeArchived: false })
          if (!alive.current || run !== seq.current) return
          const all = list.accounts ?? []
          const visible = all.filter(item => item.kind === 'stock')
          const visibleFutures = all.filter(item => item.kind === 'futures')
          setAccounts(visible)
          setFuturesAccounts(visibleFutures)
          const stored = settingsAccountOf()
          const next = visible.some(item => item.id === stored) ? stored : (visible[0]?.id ?? '')
          setAccountId(next)
          setStockMeta(visible.find(item => item.id === next) ?? null)
          const storedFutures = list.currentIds?.futures ?? readCurrentAccount('futures')
          const nextFutures = visibleFutures.some(item => item.id === storedFutures) ? storedFutures : (visibleFutures[0]?.id ?? '')
          setFuturesId(nextFutures)
          setFuturesMeta(visibleFutures.find(item => item.id === nextFutures) ?? null)
          await Promise.all([loadDefaults(), loadStock(next, visible), loadFutures(nextFutures, visibleFutures)])
        } catch (cause) {
          if (alive.current) setError(cause?.message ?? '读取设置失败')
        } finally {
          if (alive.current && run === seq.current) setLoading(false)
        }
      }
      useEffect(() => {
        alive.current = true
        void load()
        return () => { alive.current = false }
      }, [])
      const switchScope = key => {
        if (key === scope) return
        if ((dirty.stock || dirty.futures || dirty.defaults) && !window.confirm('当前修改尚未保存，切换会丢弃。继续？')) return
        setDirty({ stock: false, futures: false, defaults: false })
        setScope(key)
        // Re-read the target scope so a just-saved card never remounts on the
        // view object captured before the save.
        if (key === 'defaults') void loadDefaults()
        else {
          if (accountId !== '') void loadStock(accountId, accounts)
          if (futuresId !== '') void loadFutures(futuresId, futuresAccounts)
        }
      }
      const switchAccount = async id => {
        setAccountId(id)
        setStockMeta(accounts.find(item => item.id === id) ?? null)
        setStockView(null)
        await loadStock(id)
      }
      const switchFuturesAccount = async id => {
        registrySeq.current += 1
        setFuturesId(id)
        setFuturesMeta(futuresAccounts.find(item => item.id === id) ?? null)
        setFuturesView(null)
        await loadFutures(id, futuresAccounts)
      }
      /** After a save/reset re-read the registry so archival or locks from elsewhere are reflected. */
      const refreshFuturesRegistry = async () => {
        const requestedFor = futuresId
        const run = ++registrySeq.current
        try {
          const list = await settingsRequest('accounts/list', { includeArchived: false })
          if (!alive.current || run !== registrySeq.current || selectedFutures.current !== requestedFor) return
          const visibleFutures = (list.accounts ?? []).filter(item => item.kind === 'futures')
          setFuturesAccounts(visibleFutures)
          const next = visibleFutures.some(item => item.id === requestedFor) ? requestedFor : (visibleFutures[0]?.id ?? '')
          if (next !== requestedFor) {
            setFuturesId(next)
            setFuturesView(null)
            await loadFutures(next, visibleFutures)
          } else {
            setFuturesMeta(visibleFutures.find(item => item.id === next) ?? null)
          }
        } catch {
          // A transient metadata failure leaves the card on its last known account.
        }
      }
      useEffect(() => {
        const refresh = () => {
          if (document.visibilityState === 'visible' && scope === 'account') void refreshFuturesRegistry()
        }
        window.addEventListener('focus', refresh)
        document.addEventListener('visibilitychange', refresh)
        return () => {
          window.removeEventListener('focus', refresh)
          document.removeEventListener('visibilitychange', refresh)
        }
      })
      return h('section', { className: 'pst-root', 'aria-label': '模拟交易设置' },
        h('style', null, SETTINGS_SECTION_CSS),
        h('div', { className: 'pst-head' },
          h('h2', { className: 'pst-title' }, '模拟交易设置'),
          h('p', { className: 'pst-sub' }, '费率与规则只影响之后的新委托与日终结算；历史成交费用不变。'),
        ),
        h('div', { className: 'pst-scope', role: 'tablist', 'aria-label': '设置作用域' },
          [['account', '账户设置'], ['defaults', '新账户默认']].map(([key, label]) =>
            h('button', {
              key, type: 'button', role: 'tab', id: `pst-tab-${key}`,
              'aria-controls': `pst-panel-${key}`,
              'data-active': scope === key ? 'true' : undefined,
              'aria-selected': scope === key ? 'true' : 'false',
              onClick: () => switchScope(key),
            }, label),
          ),
        ),
        error !== '' ? h('div', { className: 'pst-err', role: 'alert' }, error, h('button', { type: 'button', className: 'pst-btn pst-btn-quiet', onClick: () => void load() }, '重试')) : null,
        loading ? h('div', { className: 'pst-hint' }, '加载中…') : null,
        h('div', { id: `pst-panel-${scope}`, role: 'tabpanel', 'aria-labelledby': `pst-tab-${scope}` },
        scope === 'account'
          ? h('div', { className: 'pst-grid' },
            h(SettingsStockCard, {
              accounts, accountId, view: stockView, meta: stockMeta,
              onAccount: id => void switchAccount(id),
              onDirtyChange: value => setDirty(current => current.stock === value ? current : { ...current, stock: value }),
            }),
            h(SettingsFuturesCard, {
              accounts: futuresAccounts, accountId: futuresId, view: futuresView, meta: futuresMeta,
              onAccount: id => void switchFuturesAccount(id),
              onSaved: () => void refreshFuturesRegistry(),
              onDirtyChange: value => setDirty(current => current.futures === value ? current : { ...current, futures: value }),
            }),
          )
          : h('div', { className: 'pst-grid', 'data-single': 'true' },
            h(SettingsDefaultsCard, { defaults, onDirtyChange: value => setDirty(current => current.defaults === value ? current : { ...current, defaults: value }) }),
            h('div', { className: 'pst-hint' }, '新账户默认只作用于之后新建的股票账户；期货账户使用内置默认参数。'),
          ),
        ),
      )
    }
