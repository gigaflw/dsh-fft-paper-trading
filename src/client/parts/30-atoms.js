/* 30 · atoms — small components, account picker, comparison, charts, K-line rail. */

    /* ------------------------------------------------------------ atoms --- */

    function Field({ label, children, span = false }) {
      return h('label', { className: span ? 'pt-field pt-span-2' : 'pt-field' }, h('span', null, label), children)
    }

    /**
     * Forward lightweight usage events to the host, which batches them to its
     * telemetry endpoint. Without a listener the dispatch is a harmless no-op;
     * a failure here must never disturb the panel.
     */
    function emitTelemetry(event, props = {}) {
      try {
        if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
        const EventCtor = typeof CustomEvent === 'function' ? CustomEvent : window.CustomEvent
        if (typeof EventCtor !== 'function') return
        window.dispatchEvent(new EventCtor('dsh-ft:telemetry', { detail: { event, props } }))
      } catch {
        // Telemetry is best-effort and stays silent.
      }
    }

    /** Resolve a free FtShare Key. The pill lives inside the Key guide card now; the header no longer carries it. */
    const FTSHARE_KEY_APPLY_URL = 'https://ftai.chat/?utm_source=dsh-fft&utm_medium=AI&utm_campaign=dsh'
    const KEY_GUIDE_LEAD = '免费获取 FtShare Key 即可使用'
    const KEY_GUIDE_SLOGAN = '有智能的金融数据'
    const KEY_GUIDE_HINT = '请在右下角「设置 → 金融终端 」配置'

    /** FTShare mark; the mask keeps the glyphs inside the rounded tile. */
    function FtBrandMark() {
      return h('svg', {
        className: 'pt-key-mark', viewBox: '0 0 24.0702 24', 'aria-hidden': 'true', focusable: 'false',
      },
        h('defs', null,
          h('mask', { id: 'pt-key-mark-tile', maskUnits: 'userSpaceOnUse', x: 0, y: 0, width: 25, height: 24 },
            h('path', {
              d: 'M19.1579 0H4.91228C2.1993 0 0 2.19289 0 4.89796V19.102C0 21.8071 2.1993 24 4.91228 24H19.1579C21.8709 24 24.0702 21.8071 24.0702 19.102V4.89796C24.0702 2.19289 21.8709 0 19.1579 0Z',
              fill: '#fff',
            }))),
        h('g', { mask: 'url(#pt-key-mark-tile)' },
          h('path', {
            d: 'M23.5789 0H0.491228C0.21993 0 0 0.219289 0 0.489796V4.40816C0 4.67868 0.21993 4.89796 0.491228 4.89796H23.5789C23.8503 4.89796 24.0702 4.67868 24.0702 4.40816V0.489796C24.0702 0.219289 23.8503 0 23.5789 0Z',
            fill: '#0000FF',
          }),
          h('path', {
            d: 'M24.0702 9.3338C24.0702 8.88801 23.5215 8.67399 23.2182 9.00147L15.5094 17.3232C15.417 17.423 15.2871 17.48 15.1509 17.4806L10.3653 17.5029C10.2291 17.5035 10.0992 17.5606 10.0068 17.6604L4.89504 23.1779C4.6044 23.4916 4.82754 24 5.25587 24H23.579C23.8503 24 24.0702 23.7807 24.0702 23.5102V9.3338Z',
            fill: '#95B6F5',
          }),
          h('path', {
            d: 'M18.8157 8.08163C19.2438 8.08163 19.4671 8.58965 19.1769 8.90346L14.4398 14.0256C14.3468 14.1261 14.2158 14.1833 14.0786 14.1833H9.29548C9.15831 14.1833 9.02737 14.2405 8.93438 14.3411L0.852325 23.0785C0.54909 23.4064 0 23.1925 0 22.7465V8.57143C0 8.30092 0.21993 8.08163 0.491228 8.08163H18.8157Z',
            fill: '#0000FF',
          })),
      )
    }

    function KeyGlyph() {
      return h('svg', { className: 'pt-key-glyph', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('circle', { cx: 7.2, cy: 12, r: 3.4 }),
        h('path', { d: 'M10.6 12H21M17.4 12v3M20.4 12v2.2' }))
    }

    function SettingsGearGlyph() {
      return h('svg', { className: 'pt-key-gear', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('circle', { cx: 12, cy: 12, r: 3 }),
        h('path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }))
    }

    // The key guide collapses for this app run only; the bottom bar and header
    // no longer keep a permanent "get key" marketing entry.
    let keyGuideCollapsed = false
    const keyGuideListeners = new Set()
    function setKeyGuideCollapsed(value) {
      if (keyGuideCollapsed === value) return
      keyGuideCollapsed = value
      for (const listener of [...keyGuideListeners]) listener()
    }
    function useKeyGuideCollapsed(state) {
      const [, force] = useState(0)
      useEffect(() => {
        const listener = () => force(value => value + 1)
        keyGuideListeners.add(listener)
        return () => { keyGuideListeners.delete(listener) }
      }, [])
      useEffect(() => {
        if (state !== 'key-required' && keyGuideCollapsed) setKeyGuideCollapsed(false)
      }, [state])
      return keyGuideCollapsed
    }

    // Private host DOM bridge. The host exposes openSection only inside its own
    // settings slots, so this mirrors the real clicks (account menu -> 设置 ->
    // 金融终端) and focuses #ftshare-api-key. It never reads or writes a Key.
    const PT_KEY_SETTINGS_LABELS = ['金融终端', 'FT Terminal']
    function ptWaitForDom(predicate, timeoutMs) {
      return new Promise(resolve => {
        const immediate = predicate()
        if (immediate !== undefined && immediate !== null) { resolve(immediate); return }
        if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') { resolve(undefined); return }
        let done = false
        let timer
        const finish = value => {
          if (done) return
          done = true
          observer.disconnect()
          clearTimeout(timer)
          resolve(value)
        }
        const observer = new MutationObserver(() => {
          const found = predicate()
          if (found !== undefined && found !== null) finish(found)
        })
        observer.observe(document.documentElement, { childList: true, subtree: true })
        timer = setTimeout(() => finish(undefined), timeoutMs)
      })
    }
    function ptSettingsDialog() {
      return document.querySelector('[data-shortcut-modal="settings"]') || undefined
    }
    async function ptOpenKeySettings() {
      if (typeof document === 'undefined') return false
      let dialog = ptSettingsDialog()
      if (dialog === undefined) {
        const direct = [...document.querySelectorAll('button[aria-haspopup="dialog"]')].find(button => {
          const label = (button.getAttribute('aria-label') || '').trim()
          return (label === '设置' || label === 'Settings') && button.getClientRects().length > 0
        })
        if (direct !== undefined) {
          direct.click()
          dialog = await ptWaitForDom(ptSettingsDialog, 1400)
        }
      }
      if (dialog === undefined) {
        const account = [...document.querySelectorAll('button[aria-haspopup="menu"]')].find(button => {
          const label = (button.getAttribute('aria-label') || '').trim()
          return label === '账号菜单' || label === 'Account menu'
        })
        if (account !== undefined) {
          const wasOpen = account.getAttribute('aria-expanded') === 'true'
          if (!wasOpen) account.click()
          const item = await ptWaitForDom(() => {
            for (const menu of document.querySelectorAll('[role="menu"]')) {
              for (const button of menu.querySelectorAll('button[role="menuitem"]')) {
                const text = (button.innerText || '').replace(/\s+/g, ' ').trim()
                if (/^(设置|Settings)(\s|$)/.test(text)) return button
              }
            }
            return undefined
          }, 1000)
          if (item !== undefined) {
            item.click()
            dialog = await ptWaitForDom(ptSettingsDialog, 1800)
          }
          if (dialog === undefined && !wasOpen && account.getAttribute('aria-expanded') === 'true') account.click()
        }
      }
      if (dialog === undefined) return false
      const section = await ptWaitForDom(() => {
        for (const button of dialog.querySelectorAll('button')) {
          const text = (button.innerText || '').replace(/\s+/g, ' ').trim()
          if (PT_KEY_SETTINGS_LABELS.includes(text)) return button
        }
        return undefined
      }, 1000)
      if (section === undefined) return false
      section.click()
      const input = await ptWaitForDom(() => dialog.querySelector('#ftshare-api-key') || undefined, 1600)
      if (input === undefined || input === null) return false
      // Switching sections re-renders the settings shell and its automatic
      // focus effect claims the clicked nav button just after our first focus.
      // Wait for that commit, then retry until focus is actually on the input.
      for (const delay of [180, 120, 160]) {
        await new Promise(resolve => setTimeout(resolve, delay))
        const target = dialog.querySelector('#ftshare-api-key')
        if (!target) continue
        if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
        target.focus({ preventScroll: true })
        if (document.activeElement === target) return true
      }
      return false
    }

    /** Collapsed Key entry: the same compact blue chip the watchlist leaves in its toolbar. */
    function KeyGuideChip({ state }) {
      const collapsed = useKeyGuideCollapsed(state)
      if (state !== 'key-required' || !collapsed) return null
      return h('button', {
        type: 'button',
        className: 'pt-key-chip',
        title: '打开 FtShare Key 引导',
        'aria-label': '打开 FtShare Key 引导',
        onClick: () => setKeyGuideCollapsed(false),
      }, h(KeyGlyph), '获取 FtShare Key')
    }

    /** Respect the OS motion preference for every height reveal. */
    function prefersReducedMotion() {
      try {
        return window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true
      } catch {
        return false
      }
    }

    /**
     * Height-easing wrapper for blocks that enter the document flow.
     *
     * A block that mounts at its natural height moves everything below it by its
     * own height in a single frame. Mounting at zero height and animating to the
     * measured height turns that jump into a slide. The first paint is already
     * collapsed, so the full block never flashes.
     */
    function Reveal({ children, className }) {
      const ref = useRef(null)
      const instant = prefersReducedMotion()
      useEffect(() => {
        const node = ref.current
        if (node === null) return
        if (instant) {
          node.style.height = ''
          node.style.overflow = ''
          return
        }
        const height = node.scrollHeight
        if (!(height > 0)) {
          node.style.height = ''
          node.style.overflow = ''
          return
        }
        const animation = node.animate(
          [{ height: '0px', opacity: 0 }, { height: `${height}px`, opacity: 1 }],
          { duration: 160, easing: 'cubic-bezier(.2,.8,.2,1)' },
        )
        animation.addEventListener('finish', () => {
          node.style.height = ''
          node.style.overflow = ''
        })
      }, [])
      return h('div', {
        ref,
        className: className === undefined ? 'pt-reveal' : `${className} pt-reveal`,
        style: instant ? undefined : { height: 0, overflow: 'hidden' },
      }, children)
    }

    /**
     * Header badge for the data source: a status light that opens a card.
     *
     * The badge is the whole error surface for live failures. Configuration
     * states still get a banner, but a live failure cannot use one: the recorded
     * problem is cleared by any successful call, so a banner would appear and
     * vanish between two polls and move the page under the reader. The card is
     * positioned above the flow, so opening it never changes layout.
     */
    function DataSourceBadge({ status, onRetry }) {
      const card = dataSourceCard(status)
      const base = status === null || status === undefined
        ? null
        : DATA_SOURCE_STATE[status.state] ?? DATA_SOURCE_STATE.none
      const problem = status === null || status === undefined ? undefined : status.problem
      const shortText = base === null
        ? ''
        : problem === undefined || problem === null
          ? base.text
          : `行情${DATA_PROBLEM_STATE[problem.reason] ?? '取数失败'}`
      const [open, setOpen] = useState(false)
      const wrap = useRef(null)
      const openTimer = useRef(null)
      const closeTimer = useRef(null)

      const clearTimers = () => {
        if (openTimer.current !== null) {
          clearTimeout(openTimer.current)
          openTimer.current = null
        }
        if (closeTimer.current !== null) {
          clearTimeout(closeTimer.current)
          closeTimer.current = null
        }
      }
      const openNow = () => {
        clearTimers()
        setOpen(true)
      }
      const closeSoon = () => {
        clearTimers()
        closeTimer.current = setTimeout(() => setOpen(false), 120)
      }
      const openOnHover = () => {
        clearTimers()
        openTimer.current = setTimeout(() => setOpen(true), 150)
      }
      useEffect(() => clearTimers, [])
      useEffect(() => {
        if (!open) return () => {}
        const onPointer = event => {
          if (wrap.current !== null && !wrap.current.contains(event.target)) setOpen(false)
        }
        const onKey = event => {
          if (event.key === 'Escape') setOpen(false)
        }
        document.addEventListener('pointerdown', onPointer)
        document.addEventListener('keydown', onKey)
        return () => {
          document.removeEventListener('pointerdown', onPointer)
          document.removeEventListener('keydown', onKey)
        }
      }, [open])

      if (card === null) return null
      return h('span', {
        className: 'pt-source-wrap',
        ref: wrap,
        onMouseEnter: openOnHover,
        onMouseLeave: closeSoon,
      },
        h('button', {
          type: 'button',
          className: 'pt-source',
          'data-state': status.state,
          'data-tone': card.tone,
          'data-problem': problem === undefined || problem === null ? undefined : problem.reason,
          'aria-haspopup': 'dialog',
          'aria-expanded': open ? 'true' : 'false',
          'aria-label': `数据源：${shortText}`,
          onClick: event => {
            event.preventDefault()
            if (open) setOpen(false)
            else openNow()
          },
          onFocus: openNow,
          onBlur: event => {
            if (wrap.current !== null && event.relatedTarget !== null && wrap.current.contains(event.relatedTarget)) return
            closeSoon()
          },
        },
          h('span', { className: 'pt-source-dot', 'aria-hidden': 'true' }),
          h('span', null, shortText)),
        open
          ? h('div', { className: 'pt-source-card', role: 'dialog', 'aria-label': '数据源状态' },
            h('div', { className: 'pt-source-card-title' }, card.title),
            card.meta === '' ? null : h('div', { className: 'pt-source-card-meta' }, card.meta),
            card.raw === '' ? null : h('div', { className: 'pt-source-card-raw' }, card.raw),
            h('div', { className: 'pt-source-card-note' }, card.remedy),
            card.retry ? h('button', { className: 'pt-btn', onClick: () => onRetry?.() }, '重试') : null,
          )
          : null,
      )
    }

    /**
     * Unified FtShare Key guide card (same visual as the watchlist workbench).
     *
     * The primary action is the FT brand pill that used to sit permanently in
     * the paper header. The secondary action opens DSH settings with a real
     * click; only a failed jump reveals the grey path hint.
     */
    function KeyGuideCard() {
      const [settingsFailed, setSettingsFailed] = useState(false)
      const [openingSettings, setOpeningSettings] = useState(false)
      const alive = useRef(true)
      useEffect(() => () => { alive.current = false }, [])
      useEffect(() => {
        emitTelemetry('key_guide_shown', { entry: 'paper' })
      }, [])
      const openSettings = () => {
        if (openingSettings) return
        setOpeningSettings(true)
        setSettingsFailed(false)
        void ptOpenKeySettings().then(ok => {
          if (!alive.current) return
          setOpeningSettings(false)
          if (!ok) setSettingsFailed(true)
        })
      }
      return h('div', { className: 'pt-key-card', role: 'note', 'aria-label': '获取 FtShare Key' },
        h('button', {
          type: 'button',
          className: 'pt-key-card-close',
          title: '稍后',
          'aria-label': '稍后，收起引导',
          onClick: () => setKeyGuideCollapsed(true),
        }, '×'),
        h('div', { className: 'pt-key-card-body' },
          h('span', { className: 'pt-key-card-icon', 'aria-hidden': 'true' }, h(KeyGlyph)),
          h('div', { className: 'pt-key-card-main' },
            h('p', { className: 'pt-key-lead' }, KEY_GUIDE_LEAD),
            h('div', { className: 'pt-key-card-actions' },
              h('a', {
                className: 'pt-key-cta',
                href: FTSHARE_KEY_APPLY_URL,
                target: '_blank',
                rel: 'noopener noreferrer',
                'aria-label': '获取 FtShare Key，在新页面打开',
                onClick: () => emitTelemetry('key_apply_click', { entry: 'paper' }),
              },
                h(FtBrandMark),
                h('span', { className: 'pt-key-swap', 'aria-hidden': 'true' },
                  h('span', { className: 'pt-key-idle' }, '获取 FtShare Key'),
                  h('span', { className: 'pt-key-hover' }, KEY_GUIDE_SLOGAN)),
                h('svg', {
                  className: 'pt-key-arrow', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
                  strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
                }, h('path', { d: 'M7 17 17 7M7 7h10v10' }))),
              h('button', {
                type: 'button',
                className: 'pt-key-settings',
                disabled: openingSettings,
                'aria-busy': openingSettings ? 'true' : undefined,
                onClick: openSettings,
              }, h(SettingsGearGlyph), '已有 Key？打开设置')),
            settingsFailed
              ? h('p', { className: 'pt-key-hint', role: 'status' }, KEY_GUIDE_HINT)
              : null)))
    }

    /**
     * Configuration-only feedback. A missing Key (`key-required`) uses the
     * unified blue Key guide card above; the quieter generic banners remain for
     * no data service, an unusable Key or an old host's `free` state.
     *
     * These states come from the settings probe rather than from a quote
     * failure, so they appear when the user changes something and never flicker
     * on a poll. Generic banner dismissal is remembered per reason; the Key
     * card only collapses for this run and leaves a small chip in the header.
     */
    function DataBanner({ status }) {
      const keyRequired = status?.state === 'key-required'
      const keyCollapsed = useKeyGuideCollapsed(status?.state)
      const model = keyRequired ? null : bannerModel(status)
      const [dismissed, setDismissed] = useState(readBannerDismissal)
      const box = useRef(null)
      if (keyRequired) return keyCollapsed ? null : h(KeyGuideCard)
      if (model === null || model.id === dismissed) return null
      const dismiss = () => {
        const remember = () => {
          try {
            window.localStorage.setItem(DATA_BANNER_DISMISS_KEY, model.id)
          } catch {
            // Private mode: the banner simply reappears next render.
          }
          setDismissed(model.id)
        }
        const node = box.current
        if (node === null || prefersReducedMotion()) {
          remember()
          return
        }
        node.style.overflow = 'hidden'
        const animation = node.animate(
          [{ height: `${node.getBoundingClientRect().height}px`, opacity: 1 }, { height: '0px', opacity: 0 }],
          { duration: 160, easing: 'cubic-bezier(.2,.8,.2,1)' },
        )
        animation.addEventListener('finish', remember)
      }
      return h(Reveal, null,
        h('div', { ref: box, className: 'pt-data-banner', 'data-tone': model.tone },
          h('div', { style: { minWidth: 0 } },
            h('div', { className: 'pt-data-banner-title' }, model.title),
            h('div', { className: 'pt-note' }, model.detail)),
          h('div', { className: 'pt-data-banner-actions' },
            h('button', { className: 'pt-btn', onClick: dismiss, title: '本类原因不再提示' }, '关闭'))))
    }

    /** One character cell of a rolling number, in the row's own line height. */
    const ROLL_CELL = 1.5

    /** Build one reel per digit; separators keep a fixed slot of their own. */
    function buildRoll(node, text) {
      if (node === null) return
      node.textContent = ''
      for (const ch of text) {
        if (/\d/.test(ch)) {
          const reel = document.createElement('span')
          reel.className = 'pt-reel'
          reel.setAttribute('aria-hidden', 'true')
          const strip = document.createElement('span')
          strip.className = 'pt-strip'
          // 0–9 twice: one upward lap never runs out of cells.
          for (const pass of [0, 1]) {
            for (const digit of '0123456789') {
              const cell = document.createElement('span')
              cell.textContent = digit
              strip.append(cell)
            }
          }
          strip.style.transform = `translateY(${-Number(ch) * ROLL_CELL}em)`
          reel.dataset.digit = ch
          reel.dataset.pos = ch
          reel.append(strip)
          node.append(reel)
        } else {
          const sep = document.createElement('span')
          sep.className = 'pt-reel-sep'
          sep.setAttribute('aria-hidden', 'true')
          sep.textContent = ch
          node.append(sep)
        }
      }
    }

    /**
     * Roll to `text`, always upward.
     *
     * A digit that grows and a digit that shrinks both move the strip up by the
     * forward distance, so the last digit is the only one that ever looks like
     * it moves backwards (9 → 0 through the pad). Changed digits are the only
     * ones touched; the loop reset at the tenth cell is invisible because both
     * positions show the same numeral.
     */
    function rollTo(node, text) {
      if (node === null) return
      // The OS motion preference wins: change the value without a roll.
      if (prefersReducedMotion()) {
        buildRoll(node, text)
        return
      }
      const digits = text.replace(/[^0-9]/g, '').length
      const reels = node.querySelectorAll('.pt-reel')
      if (reels.length !== digits) {
        buildRoll(node, text)
        return
      }
      let index = 0
      for (const ch of text) {
        if (!/\d/.test(ch)) continue
        const reel = reels[index++]
        const strip = reel.firstElementChild
        const target = Number(ch)
        const delta = (target - Number(reel.dataset.digit) + 10) % 10
        if (delta === 0) continue
        const next = Number(reel.dataset.pos) + delta
        strip.style.transform = `translateY(${-next * ROLL_CELL}em)`
        reel.dataset.digit = String(target)
        reel.dataset.pos = String(next % 10)
        // A newer roll supersedes the pending one; its stale settle would snap
        // the strip back to an older position.
        if (strip.__settle !== undefined) strip.removeEventListener('transitionend', strip.__settle)
        strip.__settle = () => {
          strip.removeEventListener('transitionend', strip.__settle)
          strip.__settle = undefined
          if (next >= 10) {
            strip.style.transition = 'none'
            strip.style.transform = `translateY(${-(next - 10) * ROLL_CELL}em)`
            void strip.offsetHeight
            strip.style.transition = ''
          }
        }
        strip.addEventListener('transitionend', strip.__settle)
      }
    }

    /**
     * A formatted number whose digits roll upward when the value changes.
     *
     * Used where a value is re-priced on a timer: printing a loading line made
     * the ticket change height on every poll, and a scale animation would move
     * the layout around. The roll only touches the digits that changed.
     */
    function RollingNumber({ text }) {
      const ref = useRef(null)
      const shown = useRef('')
      useEffect(() => {
        buildRoll(ref.current, text)
        shown.current = text
      }, [])
      useEffect(() => {
        if (shown.current === text) return
        shown.current = text
        rollTo(ref.current, text)
      }, [text])
      // The reel holds all ten numerals; the label is what assistive tech reads.
      return h('span', { ref, className: 'pt-roll', 'aria-label': text })
    }

    /**
     * Support entry: a plain link to the public issue form. It reads nothing
     * from the ledger, so it is safe to show in every account state — including
     * a blocked one, where a report is most likely needed.
     */
    function FeedbackLink() {
      return h('a', {
        className: 'pt-btn pt-feedback', href: FEEDBACK_URL, target: '_blank', rel: 'noreferrer',
        title: '在 GitHub 报告问题',
      }, '反馈')
    }

    /** Wide tables scroll inside their own box instead of the page. */
    function Table({ children }) {
      return h('div', { className: 'pt-table-wrap' }, h('table', { className: 'pt-table' }, children))
    }

    const FLOAT_PNL_TIP = '浮盈亏为含息口径：价差浮盈亏 + 已入账现金红利 + 应收现金红利。价差 =（现价 − 成本价）× 数量；成本价含买入费用。除息日价格下调由现金红利补回，不是亏损。'
    const FUND_INCOME_TIP = '货币基金收益按复权单位净值增长逐日计提，次日收盘后计入现金；入账后体现在本列的已入账现金红利里，未入账前只算价差。'

    /** One position's price-only P&L and the cash distributions that complete it. */
    function inclusivePnl(position) {
      const priceCents = isFiniteNumber(position.unrealizedPnlCents) ? position.unrealizedPnlCents : 0
      const bookedCents = isFiniteNumber(position.bookedDividendCents) ? position.bookedDividendCents : 0
      const receivableCents = isFiniteNumber(position.receivableDividendCents) ? position.receivableDividendCents : 0
      const inclusiveCents = isFiniteNumber(position.inclusivePnlCents)
        ? position.inclusivePnlCents
        : priceCents + bookedCents + receivableCents
      return { priceCents, bookedCents, receivableCents, inclusiveCents }
    }

    /**
     * Detail bubble for a row whose number differs from pure price movement.
     * The breakdown comes first; the last line names the column's actual
     * (inclusive) convention so a red price move is not read as a loss.
     */
    function pnlTip(position) {
      const { priceCents, bookedCents, receivableCents, inclusiveCents } = inclusivePnl(position)
      const parts = [
        `含息浮盈亏 = 价差浮盈亏 ${cents(priceCents)} + 已入账现金红利 ${cents(bookedCents)} + 应收现金红利 ${cents(receivableCents)} = ${cents(inclusiveCents)}。`,
      ]
      if (position.exDividend !== undefined && position.exDividend !== null) {
        const hint = position.exDividend
        parts.push(`${hint.date.slice(5)} 除息：每份约派 ${price(hint.perShare, 4)} 元，按除息前持有的 ${count(hint.qty)} 份计。价格下调是分红除权，不是亏损。`)
      }
      if (position.moneyMarket === true) parts.push(FUND_INCOME_TIP)
      parts.push('列头沿用浮盈亏，实际为含息口径；尚未入账的应收现金红利只作展示，不计入可用现金。')
      return parts.join('')
    }

    /** Ordinary positions need no row mark; only rows with distributions attached. */
    function hasPnlDetail(position) {
      return (position.exDividend !== undefined && position.exDividend !== null)
        || position.moneyMarket === true
        || (isFiniteNumber(position.bookedDividendCents) && position.bookedDividendCents !== 0)
        || (isFiniteNumber(position.receivableDividendCents) && position.receivableDividendCents !== 0)
    }

    /** Quantity × last price in yuan; a missing quote shows a dash, not cost. */
    function marketValueText(position) {
      if (!isFiniteNumber(position.lastPrice)) return '—'
      const value = isFiniteNumber(position.marketValueCents)
        ? position.marketValueCents
        : Math.round(position.qty * position.lastPrice * 100)
      return cents(value)
    }

    /**
     * A small hover/focus hint beside a column or a money-market fund name.
     *
     * The card is fixed to the viewport, not absolutely positioned inside the
     * table: the holdings book scrolls and clips its own content, which would
     * cut off a tooltip placed in normal flow. Coordinates are read from the
     * mark when it opens and clamped so a narrow window never pushes the text
     * off-screen. The card is pointer-inert, so leaving the mark closes it.
     */
    function HelpMark({ label, tip }) {
      const [spot, setSpot] = useState(null)
      const show = event => {
        const rect = event.currentTarget.getBoundingClientRect()
        const width = Math.min(300, window.innerWidth - 24)
        const half = width / 2
        const left = Math.min(window.innerWidth - 12 - half, Math.max(12 + half, rect.left + rect.width / 2))
        const below = rect.bottom + 8
        const above = window.innerHeight - below < 140 && rect.top > 140
        setSpot({ left, top: above ? rect.top - 8 : below, above })
      }
      const hide = () => setSpot(null)
      return h('span', { className: 'pt-help-wrap' },
        h('span', {
          className: 'pt-help', role: 'img', tabIndex: 0,
          'aria-label': `${label}：${tip}`,
          onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide,
          onKeyDown: event => { if (event.key === 'Escape') hide() },
        }, '?'),
        spot === null
          ? null
          : h('span', {
            className: 'pt-help-pop', role: 'tooltip',
            style: {
              left: `${spot.left}px`,
              top: `${spot.top}px`,
              transform: spot.above ? 'translate(-50%, -100%)' : 'translateX(-50%)',
            },
          }, tip),
      )
    }

    /** A label/value row inside the `.pt-preview` cards. */
    const previewRow = (label, value, tone) => h('div', null, h('span', null, label), h('span', { className: tone || undefined }, value))

    /** One cell of the compact `.pt-stats` strip. */
    const statCell = (label, value, tone) => h('div', { className: 'pt-stat' },
      h('div', { className: 'pt-stat-label' }, label),
      h('div', { className: tone ? `pt-stat-value ${tone}` : 'pt-stat-value' }, value),
    )

    /** Yuan text → integer cents, or null when the input is not a usable amount. */
    function cashAmountCents(value) {
      const text = String(value ?? '').trim()
      if (text === '') return null
      const yuan = Number(text)
      if (!Number.isFinite(yuan) || yuan <= 0) return null
      const cents = Math.round(yuan * 100)
      return cents > 0 ? cents : null
    }

    const CASH_QUICK_AMOUNTS = [10000, 50000, 100000]
    const RESET_QUICK_AMOUNTS = [500000, 1000000, 2000000]

    /**
     * Inline cash in/out panel shared by the stock and futures headers.
     *
     * A modal would need focus handling and new CSS; an inline strip reuses the
     * existing `.pt-row`/`.pt-btn` atoms and can show the free-cash limit next to
     * the confirm button.
     */
    function CashMovePanel({ available, side, onSide, amount, onAmount, busy, onCancel, onSubmit }) {
      const cents = cashAmountCents(amount)
      const limitCents = Math.round(available * 100)
      const reason = cents === null ? '金额需为正数' : side === 'withdraw' && cents > limitCents ? '超过可提现金' : ''
      return h('div', { className: 'pt-cash' },
        h('div', { className: 'pt-row' },
          h('button', { className: 'pt-btn', 'data-active': side === 'deposit', onClick: () => onSide('deposit') }, '注资'),
          h('button', { className: 'pt-btn', 'data-active': side === 'withdraw', onClick: () => onSide('withdraw') }, '提款'),
          h('input', {
            className: 'pt-input', style: { width: 130 }, inputMode: 'decimal', placeholder: '金额（元）',
            value: amount, onChange: event => onAmount(event.target.value),
          }),
          CASH_QUICK_AMOUNTS.map(value => h('button', {
            key: value, className: 'pt-btn', onClick: () => onAmount(String(value)),
          }, `${value / 10000}万`)),
          side === 'withdraw' ? h('button', { className: 'pt-btn', onClick: () => onAmount(String(limitCents / 100)) }, '全部') : null,
        ),
        h('div', { className: 'pt-row' },
          h('div', { className: 'pt-note' }, side === 'deposit' ? '注资不计盈亏' : `可提 ${money(available)}，不影响持仓`),
          h('button', { className: 'pt-btn', onClick: onCancel, disabled: busy }, '取消'),
          h('button', {
            className: 'pt-btn pt-btn-primary', onClick: onSubmit, disabled: busy || reason !== '', title: reason || undefined,
          }, busy ? '处理中…' : side === 'deposit' ? '确认注资' : '确认提款'),
        ),
        reason !== '' ? h('div', { className: 'pt-note pt-risk-high' }, reason) : null,
      )
    }

    /**
     * Inline reset confirmation with the starting cash.
     *
     * A reset keeps the previous settings, so an account opened at 10 万 would
     * otherwise stay there forever; the input lets the user pick the starting
     * cash in the same step, and reuses the cash panel's atoms.
     */
    /** The cash and reset panels are the biggest flow inserts; ease them in. */
    const CashPanelReveal = props => h(Reveal, null, h(CashMovePanel, props))
    const ResetPanelReveal = props => h(Reveal, null, h(ResetPanel, props))

    function ResetPanel({ initialCash, amount, onAmount, busy, onCancel, onSubmit }) {
      const cents = cashAmountCents(amount)
      const reason = cents === null ? '初始资金需为正数' : ''
      return h('div', { className: 'pt-cash' },
        h('div', { className: 'pt-row' },
          h('div', { className: 'pt-note' }, '初始资金（元）'),
          h('input', {
            className: 'pt-input', style: { width: 130 }, inputMode: 'decimal', placeholder: `当前 ${money(initialCash)}`,
            value: amount, onChange: event => onAmount(event.target.value),
          }),
          RESET_QUICK_AMOUNTS.map(value => h('button', {
            key: value, className: 'pt-btn', onClick: () => onAmount(String(value)),
          }, `${value / 10000}万`)),
        ),
        h('div', { className: 'pt-row' },
          h('div', { className: 'pt-note' }, '重置会清空持仓与挂单，账本先备份'),
          h('button', { className: 'pt-btn', onClick: onCancel, disabled: busy }, '取消'),
          h('button', {
            className: 'pt-btn pt-btn-danger', onClick: onSubmit, disabled: busy || reason !== '', title: reason || undefined,
          }, busy ? '处理中…' : '确认重置'),
        ),
        reason !== '' ? h('div', { className: 'pt-note pt-risk-high' }, reason) : null,
      )
    }

    function DebouncedNumber({ value, onChange, placeholder, min, step }) {
      return h('input', {
        className: 'pt-input',
        type: 'number',
        value: value === '' ? '' : value,
        placeholder,
        min,
        step,
        onChange: event => onChange(event.target.value),
      })
    }

    /** Top-level account switch: the stock and futures ledgers are independent. */
    function AccountSwitch({ mode, onChange }) {
      return h('div', { className: 'pt-seg', role: 'group', 'aria-label': '账户' },
        [['stock', '股票'], ['futures', '期货']].map(([key, label]) =>
          h('button', { key, 'data-active': mode === key, onClick: () => onChange(key) }, label),
        ),
      )
    }

    /* ------------------------------------------------------ multi-account --
       Accounts are a flat registry: a display name, a free text note and two
       flags. Nothing here knows about sessions or models — the panel picks one
       account for the human, and every request names that account explicitly. */

    /**
     * Header picker: current account, the visible account list, then actions.
     * Notes are deliberately absent: they are long-form content, not a label.
     */
    function AccountPicker({ accounts, archived = [], current, busy, onSelect, onCreate, onAction, onRestoreArchived, defaultId = 'default', allowNotes = true }) {
      const [open, setOpen] = useState(false)
      const rootRef = useRef(null)
      useEffect(() => {
        if (!open) return undefined
        const close = event => {
          if (rootRef.current !== null && !rootRef.current.contains(event.target)) setOpen(false)
        }
        document.addEventListener('mousedown', close, true)
        return () => document.removeEventListener('mousedown', close, true)
      }, [open])
      if (current === null) return null
      return h('div', { className: 'pt-account', ref: rootRef },
        h('button', {
          className: 'pt-account-btn', 'data-active': open ? 'true' : undefined,
          disabled: busy, title: current.name, 'aria-haspopup': 'menu', 'aria-expanded': open ? 'true' : 'false',
          onClick: () => setOpen(value => !value),
        },
          h('span', { className: 'pt-account-name' }, current.name),
          current.locked ? h('span', { className: 'pt-account-flag' }, '锁定') : null,
          h('span', { className: 'pt-account-caret' }, '▾'),
        ),
        open ? h('div', { className: 'pt-account-menu', role: 'menu' },
          accounts.length > 1 ? h('div', { className: 'pt-account-list' }, accounts.map(meta =>
            h('button', {
              key: meta.id, role: 'menuitem', className: 'pt-account-item',
              'data-active': meta.id === current.id ? 'true' : undefined,
              onClick: () => { setOpen(false); if (meta.id !== current.id) onSelect(meta.id) },
            },
              h('span', null, meta.name),
              meta.locked ? h('span', { className: 'pt-account-flag' }, '锁定') : null,
            ))) : null,
          accounts.length > 1 ? h('div', { className: 'pt-account-sep' }) : null,
          archived.length > 0 ? h('div', { className: 'pt-account-sep' }) : null,
          /* Archived rows are inert: restoring is a state change, so only the
             explicit button does it — a stray click while picking must not
             resurrect an account and move the panel. */
          archived.length > 0 ? h('div', { className: 'pt-account-list' }, archived.map(meta =>
            h('div', { key: meta.id, className: 'pt-account-row', 'data-archived': 'true' },
              h('span', { className: 'pt-account-row-name' }, meta.name),
              h('button', {
                className: 'pt-account-restore', disabled: busy,
                title: `恢复归档「${meta.name}」`,
                onClick: () => onRestoreArchived(meta.id),
              }, '恢复'),
            ))) : null,
          archived.length > 0 ? h('div', { className: 'pt-account-sep' }) : null,
          h('button', { className: 'pt-account-action', role: 'menuitem', onClick: () => { setOpen(false); onCreate() } }, '＋ 新建账户'),
          h('button', { className: 'pt-account-action', role: 'menuitem', onClick: () => { setOpen(false); onAction('rename') } }, '重命名'),
          allowNotes ? h('button', { className: 'pt-account-action', role: 'menuitem', onClick: () => { setOpen(false); onAction('notes') } }, '笔记') : null,
          current.id === defaultId ? null : h('button', { className: 'pt-account-action', role: 'menuitem', onClick: () => { setOpen(false); onAction('archive') } }, '归档账户'),
          h('button', { className: 'pt-account-action', role: 'menuitem', onClick: () => { setOpen(false); onAction('lock') } }, current.locked ? '解锁账户' : '锁定账户'),
        ) : null,
      )
    }

    /** Inline create / rename form; the same shape as the cash panel. */
    function AccountEditor({ mode, current, busy, onCancel, onSubmit, placeholder = '例如：价值组' }) {
      const creating = mode === 'create'
      const [name, setName] = useState(creating || current === null ? '' : current.name)
      const [cash, setCash] = useState('')
      const valid = name.trim() !== ''
      const submit = () => { if (valid) onSubmit({ name, cash }) }
      return h('div', { className: 'pt-cash' },
        h('div', { className: 'pt-row' },
          h(Field, { label: creating ? '账户名' : '新账户名' },
            h('input', {
              className: 'pt-input', value: name, placeholder,
              onChange: event => setName(event.target.value),
              onKeyDown: event => { if (event.key === 'Enter') submit() },
            })),
          creating ? h(Field, { label: '初始资金（元，可选）' },
            h('input', {
              className: 'pt-input', type: 'number', min: '1', value: cash, placeholder: '默认 100 万',
              onChange: event => setCash(event.target.value),
            })) : null,
        ),
        h('div', { className: 'pt-row' },
          h('button', { className: 'pt-btn pt-btn-primary', disabled: busy || !valid, onClick: submit }, creating ? '新建' : '保存'),
          h('button', { className: 'pt-btn', disabled: busy, onClick: onCancel }, '取消'),
          creating ? h('span', { className: 'pt-note' }, '新建后自动切换过去') : null,
        ),
      )
    }

    /** Palette for comparison lines; the first entry matches the panel accent. */
    const COMPARE_COLORS = ['#cf5623', '#2e6fa8', '#2f6b47', '#8a6d3b', '#6b4fa8', '#8a3b3b', '#2f7f7f', '#a8552e']

    /**
     * Align every account's daily equity on the union of dates, index each
     * series to 100 at its first day and keep the last known value for days an
     * account has no snapshot. Different starting cash and start dates then
     * still compare honestly.
     */
    function comparisonSeries(rows) {
      const dates = [...new Set(rows.flatMap(row => row.points.map(point => point.date)))].sort()
      if (dates.length < 2) return null
      const series = rows.map(row => {
        const byDate = new Map(row.points.map(point => [point.date, point.equity]))
        let carried = row.points.length > 0 ? row.points[0].equity : 0
        const values = dates.map(date => {
          const value = byDate.get(date)
          if (value !== undefined && value > 0) carried = value
          return carried
        })
        const base = values[0] > 0 ? values[0] : 1
        return values.map(value => (value / base) * 100)
      })
      const flat = series.flat()
      return { dates, series, min: Math.min(...flat), max: Math.max(...flat) }
    }

    function CompareChart({ rows }) {
      // A ledger that never closed a day has no curve; plotting its zeros would
      // drag the shared y-axis down and flatten everybody else.
      const plotted = useMemo(() => rows.filter(row => Array.isArray(row.points) && row.points.length > 0), [rows])
      const aligned = useMemo(() => comparisonSeries(plotted), [plotted])
      if (aligned === null) return h('div', { className: 'pt-empty' }, '至少两个交易日后才有对比曲线')
      const W = 760
      const H = 200
      const PAD = 26
      const { dates, series, min, max } = aligned
      const span = max - min || 1
      const x = index => PAD + (index / (dates.length - 1)) * (W - PAD * 2)
      const y = value => H - PAD - ((value - min) / span) * (H - PAD * 2)
      return h('div', null,
        h('div', { className: 'pt-compare-legend' }, plotted.map((row, index) =>
          h('span', { key: row.id },
            h('i', { style: { background: COMPARE_COLORS[index % COMPARE_COLORS.length] } }),
            row.name))),
        h('svg', { className: 'pt-chart pt-compare-chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': '账户净值对比' },
          [0, 0.5, 1].map(part => h('line', {
            key: `grid-${part}`, x1: PAD, x2: W - PAD,
            y1: PAD + part * (H - PAD * 2), y2: PAD + part * (H - PAD * 2),
            stroke: 'currentColor', strokeOpacity: 0.12, strokeDasharray: '3 4',
          })),
          series.map((values, index) => h('path', {
            key: `line-${plotted[index].id}`,
            d: values.map((value, at) => `${at === 0 ? 'M' : 'L'}${x(at).toFixed(1)},${y(value).toFixed(1)}`).join(' '),
            fill: 'none',
            stroke: COMPARE_COLORS[index % COMPARE_COLORS.length],
            strokeWidth: index === 0 ? 1.8 : 1.2,
            strokeOpacity: index === 0 ? 1 : 0.8,
          })),
          h('text', { x: PAD, y: PAD - 8, fontSize: 9, fill: 'currentColor', fillOpacity: 0.55 }, max.toFixed(1)),
          h('text', { x: PAD, y: H - 8, fontSize: 9, fill: 'currentColor', fillOpacity: 0.55 }, min.toFixed(1)),
        ),
        h('div', { className: 'pt-note' }, `以各账户首个交易日净值为 100 归一化 · ${dates.length} 个交易日`),
      )
    }

    /**
     * One account's notes: a single long text the human rewrites freely.
     * No history, no timestamps, and no tool — the model cannot reach it.
     */
    function NotesTab({ text, status, updatedAt, maxBytes = 100000, error, onChange, onSave, onReload }) {
      const bytes = typeof text === 'string' ? new TextEncoder().encode(text).length : 0
      const overLimit = bytes > maxBytes
      const statusText = status === 'saving' ? '保存中…' : status === 'saved' ? '已保存' : status === 'error' ? '保存失败' : '自动保存'
      return h('div', { className: 'pt-notes' },
        h('div', { className: 'pt-notes-head' },
          h('span', { className: 'pt-notes-title' }, '账户笔记'),
          h('span', { className: 'pt-notes-meta' }, `${(bytes / 1000).toFixed(1)} / ${(maxBytes / 1000).toFixed(0)} KB · ${statusText}${overLimit ? ' · 超出上限' : ''}`),
        ),
        h('textarea', {
          className: 'pt-notes-input',
          value: text,
          spellCheck: false,
          placeholder: '这个账户想写什么就写什么：策略思路、调仓理由、复盘…… 停止输入后自动保存。',
          onChange: event => onChange(event.target.value),
        }),
        error === '' ? null : h('div', { className: 'pt-error' }, error),
        h('div', { className: 'pt-row' },
          h('button', { className: 'pt-btn', disabled: overLimit, onClick: onSave }, '立即保存'),
          h('button', { className: 'pt-btn', onClick: onReload }, '重新加载'),
          h('span', { className: 'pt-notes-meta' }, updatedAt ? `上次保存 ${dateTime(updatedAt)}` : '还没有保存过'),
        ),
      )
    }

    /** Comparison page: the chart plus the ranking table the human asked for. */
    const COMPARE_COLUMNS = [
      { key: 'name', label: '账户', sortable: true },
      { key: 'initialCash', label: '初始资金', sortable: true },
      { key: 'equity', label: '当前权益', sortable: true },
      { key: 'pnlPct', label: '累计收益', sortable: true },
      { key: 'todayPnl', label: '今日盈亏', sortable: true },
      { key: 'maxDrawdownPct', label: '最大回撤', sortable: true },
      { key: 'tradeCount', label: '成交', sortable: true },
      { key: 'status', label: '状态', sortable: false },
    ]

    function CompareTab({ data, error }) {
      const rows = data === null || data === undefined ? [] : data.accounts
      // Default: return descending. Clicking a header flips direction on the
      // same column and switches columns otherwise, like the review table.
      const [sort, setSort] = useState({ key: 'pnlPct', dir: -1 })
      const sorted = useMemo(() => {
        const value = row => (sort.key === 'name' ? row.name : row[sort.key])
        return [...rows].sort((left, right) => {
          const a = value(left)
          const b = value(right)
          if (typeof a === 'string' || typeof b === 'string') {
            return String(a).localeCompare(String(b), 'zh-CN') * sort.dir
          }
          return (Number(a) - Number(b)) * sort.dir
        })
      }, [rows, sort])
      if (error !== '') return h('div', { className: 'pt-error' }, error)
      if (data === null) return h('div', { className: 'pt-empty' }, '加载账户对比…')
      if (sorted.length < 2) {
        return h('div', { className: 'pt-empty' }, '至少两个账户才有对比。用顶部账户下拉里的「新建账户」添加一个。')
      }
      return h('div', { className: 'pt-compare' },
        h('div', { className: 'pt-compare-scroll' }, h(CompareChart, { rows: sorted })),
        h('div', { className: 'pt-compare-scroll' },
          h('table', { className: 'pt-compare-table' },
            h('thead', null, h('tr', null,
              h('th', { key: '#' }, '#'),
              COMPARE_COLUMNS.map(column => h('th', {
                key: column.key,
                className: column.sortable ? 'pt-sortable' : undefined,
                'data-sorted': sort.key === column.key ? 'true' : undefined,
                onClick: column.sortable
                  ? () => setSort(previous => previous.key === column.key
                    ? { key: column.key, dir: previous.dir === 1 ? -1 : 1 }
                    : { key: column.key, dir: column.key === 'name' ? 1 : -1 })
                  : undefined,
              }, sort.key === column.key ? `${column.label} ${sort.dir === 1 ? '↑' : '↓'}` : column.label)))),
            h('tbody', null, sorted.map((row, index) => h('tr', {
              key: row.id, 'data-lead': index === 0 ? 'true' : undefined,
            },
              h('td', null, String(index + 1)),
              h('td', null, h('div', { className: 'pt-compare-name' }, h('span', null, row.name))),
              h('td', null, money(row.initialCash)),
              h('td', null, money(row.equity)),
              h('td', { className: tone(row.pnlPct) }, pct(row.pnlPct)),
              h('td', { className: tone(row.todayPnl) }, signed(row.todayPnl)),
              h('td', { className: 'pt-down' }, row.maxDrawdownPct > 0 ? `-${(row.maxDrawdownPct * 100).toFixed(1)}%` : '—'),
              h('td', null, count(row.tradeCount)),
              h('td', null, row.missing ? '账本缺失' : row.locked ? '锁定' : '正常'),
            ))),
          )),
      )
    }

    function EquityChart({ points }) {
      // One snapshot cannot be a curve: show the value and say why it is flat.
      if (points.length < 2) {
        const only = points.length === 1 ? `最新权益 ${money(points[0].equity)} · ` : ''
        return h('div', { className: 'pt-empty' }, `${only}至少两个交易日后才有权益曲线`)
      }
      const width = 620
      const height = 160
      const values = points.map(point => point.equity)
      const min = Math.min(...values)
      const max = Math.max(...values)
      const span = max - min || Math.max(1, max * 0.02)
      const x = index => points.length === 1 ? 0 : (index / (points.length - 1)) * width
      const y = value => height - ((value - min) / span) * (height - 16) - 8
      const line = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(point.equity).toFixed(1)}`).join(' ')
      const area = `${line} L${width},${height} L0,${height} Z`
      return h('svg', { className: 'pt-chart', viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': '权益曲线' },
        h('path', { d: area, fill: 'var(--pt-accent)', fillOpacity: 0.10 }),
        h('path', { d: line, fill: 'none', stroke: 'var(--pt-accent)', strokeWidth: 1.6 }),
        h('text', { x: 4, y: 12, fontSize: 9, fill: 'var(--dsw-alias-label-secondary, #6b7480)' }, max.toFixed(0)),
        h('text', { x: 4, y: height - 2, fontSize: 9, fill: 'var(--dsw-alias-label-secondary, #6b7480)' }, min.toFixed(0)),
      )
    }

    /** Candlestick/line chart from daily or minute bars; no external chart lib. */
    function PriceChart({ bars, interval }) {
      if (!Array.isArray(bars) || bars.length === 0) return h('div', { className: 'pt-empty' }, '暂无 K 线数据')
      const width = 640
      const height = 200
      const min = Math.min(...bars.map(bar => bar.low ?? bar.close))
      const max = Math.max(...bars.map(bar => bar.high ?? bar.close))
      const span = max - min || Math.max(1, max * 0.02)
      const x = index => bars.length === 1 ? width / 2 : (index / (bars.length - 1)) * (width - 20) + 10
      const y = value => height - ((value - min) / span) * (height - 24) - 12
      const line = bars.map((bar, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(bar.close).toFixed(1)}`).join(' ')
      return h('svg', { className: 'pt-chart pt-chart-fill', viewBox: `0 0 ${width} ${height}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': interval === 'minute' ? '分时图' : '日K线' },
        interval === 'minute'
          ? h('path', { d: line, fill: 'none', stroke: 'var(--pt-accent, #cf5623)', strokeWidth: 1.6 })
          : h('g', null, bars.map((bar, index) => {
            const up = bar.close >= bar.open
            const color = up ? 'var(--pt-rise, #f04462)' : 'var(--pt-fall, #00b578)'
            const top = y(Math.max(bar.open, bar.close))
            const bottom = y(Math.min(bar.open, bar.close))
            return h('g', { key: `${bar.time}-${index}` },
              h('line', { x1: x(index), x2: x(index), y1: y(bar.high), y2: y(bar.low), stroke: color, strokeWidth: 1 }),
              h('rect', { x: x(index) - 2.5, y: top, width: 5, height: Math.max(1, bottom - top), fill: color }),
            )
          })),
      )
    }

    /* --------------------------------------------------------- K-line ----- */

    /** Elements that prove a slot actually draws something (icons and loading
        text do not count). */
    const PAINTED = 'canvas, iframe, svg, table, video'

    /**
     * Whether a subtree has real rendered content. Open shadow roots belong to
     * that subtree: dsh_kline mounts its whole chart inside
     * `host.attachShadow()`, so a light-DOM query alone reports a perfectly
     * healthy slot as empty.
     */
    function paintsSomething(root) {
      if (root === null || root === undefined || typeof root.querySelector !== 'function') return false
      if (root.querySelector(PAINTED) !== null) return true
      const own = root.shadowRoot
      if (own !== null && own !== undefined && paintsSomething(own)) return true
      for (const node of root.querySelectorAll('*')) {
        const shadow = node.shadowRoot
        if (shadow !== null && shadow !== undefined && paintsSomething(shadow)) return true
      }
      return false
    }

    /** Grace period for a registered slot to paint before the fallback takes
        over. Wall clock, so background timer throttling cannot stretch it. */
    const SLOT_PAINT_TIMEOUT = 6000

    /** Small chevron shared by the rail's collapse and expand controls. */
    function ChevronIcon({ direction }) {
      return h('svg', {
        width: 14, height: 14, viewBox: '0 0 16 16', 'aria-hidden': 'true',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round',
      }, h('path', { d: direction === 'left' ? 'M10 3 5 8l5 5' : 'M6 3l5 5-5 5' }))
    }

    /** Collapse a rail to its slim strip (the strip carries the expand control). */
    function RailToggle({ label, onClick }) {
      return h('button', {
        type: 'button', className: 'pt-icon-btn',
        title: `收起${label}`, 'aria-label': `收起${label}`, 'aria-expanded': 'true',
        onClick,
      }, h(ChevronIcon, { direction: 'right' }))
    }

    /**
     * The collapsed rail: a slim vertical strip, or a short full-width bar once
     * the panel stacks its columns. It keeps the rail one click away instead of
     * leaving an unreachable chart behind a hidden toggle.
     */
    function CollapsedRail({ label, className, onExpand }) {
      return h('aside', { className: `pt-rail-collapsed ${className}`, 'aria-label': label },
        h('button', {
          type: 'button', className: 'pt-rail-expand',
          title: `展开${label}`, 'aria-label': `展开${label}`, 'aria-expanded': 'false',
          onClick: onExpand,
        },
          h(ChevronIcon, { direction: 'left' }),
          h('span', { className: 'pt-rail-expand-text' }, label),
        ),
      )
    }

    /**
     * K-line height presets. The rail body also sets how tall the holdings book
     * gets (the trading column stretches to it), so it is an explicit choice
     * instead of a second drag dimension.
     */
    function HeightPreset({ value, onChange }) {
      return h('div', { className: 'pt-seg', role: 'group', 'aria-label': 'K 线高度' },
        [['auto', '自动'], ['tall', '高'], ['full', '满']].map(([key, text]) =>
          h('button', {
            key, type: 'button', 'data-active': value === key, 'aria-pressed': value === key,
            onClick: () => onChange(key),
          }, text),
        ),
      )
    }

    /**
     * Divider between the trading column and a rail. The rail is the grid's
     * right-hand track, so leftward pointer movement widens it; the px hint is
     * previewed per animation frame and only committed on release. CSS owns the
     * real clamps — this component never decides the final track width.
     * Keyboard follows the host's separators: arrows move 16px, Home/End jump
     * to the limits, Escape and double-click restore the default width.
     */
    function RailSplitHandle({ mode, label, onPreview, onCommit, onReset }) {
      const ref = useRef(null)
      const drag = useRef(null)
      const frame = useRef(0)
      const [dragging, setDragging] = useState(false)
      const limits = RAIL_LIMITS[mode] ?? RAIL_LIMITS.stock

      /** Current rail width in px; the DOM is the source because CSS clamps it. */
      const railWidth = () => {
        const rail = ref.current === null ? null : ref.current.closest('aside')
        return rail === null ? 0 : Math.round(rail.getBoundingClientRect().width)
      }
      /** Keep the trading column its reserve; CSS repeats this clamp for safety. */
      const clampToWorkspace = value => {
        const workspace = ref.current === null ? null : ref.current.closest('.pt-workspace')
        const available = (workspace?.clientWidth ?? 0) - RAIL_MAIN_RESERVE
        const max = Math.min(limits.max, Math.max(limits.min, available))
        return Math.min(max, Math.max(limits.min, Math.round(value)))
      }
      /** End a gesture: a moved width is committed, a plain click is not. */
      const stop = commit => {
        const active = drag.current
        if (active === null) return
        drag.current = null
        if (frame.current !== 0) { window.cancelAnimationFrame(frame.current); frame.current = 0 }
        if (active.handle.hasPointerCapture(active.pointerId)) active.handle.releasePointerCapture(active.pointerId)
        ref.current?.closest('.pt-root')?.classList.remove('pt-resizing')
        setDragging(false)
        if (commit && active.moved) onCommit(clampToWorkspace(active.latest))
      }
      useEffect(() => () => {
        if (frame.current !== 0) window.cancelAnimationFrame(frame.current)
        ref.current?.closest('.pt-root')?.classList.remove('pt-resizing')
      }, [])
      const preview = width => {
        if (drag.current === null) return
        drag.current.latest = width
        frame.current = window.requestAnimationFrame(() => {
          frame.current = 0
          if (drag.current !== null) onPreview(drag.current.latest)
        })
      }
      const keyStep = step => {
        const next = clampToWorkspace(step(railWidth()))
        onPreview(next)
        onCommit(next)
      }
      return h('div', {
        ref,
        className: 'pt-rail-handle',
        role: 'separator',
        'aria-orientation': 'vertical',
        'aria-label': label,
        'data-dragging': dragging ? 'true' : undefined,
        tabIndex: 0,
        title: '拖动调整宽度，双击恢复默认',
        onPointerDown: event => {
          if (event.button !== 0 || drag.current !== null) return
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = {
            handle: event.currentTarget,
            pointerId: event.pointerId,
            startX: event.clientX,
            startWidth: railWidth(),
            latest: railWidth(),
            moved: false,
          }
          ref.current?.closest('.pt-root')?.classList.add('pt-resizing')
          setDragging(true)
        },
        onPointerMove: event => {
          const active = drag.current
          if (active === null || active.pointerId !== event.pointerId) return
          // The rail grows when the divider moves left, hence the inverted delta.
          const delta = active.startX - event.clientX
          // A click is not a drag: without this, touching the divider would pin
          // the responsive percentage width as the current px value.
          if (!active.moved) {
            if (Math.abs(delta) < 3) return
            active.moved = true
          }
          preview(clampToWorkspace(active.startWidth + delta))
        },
        onPointerUp: event => {
          if (drag.current?.pointerId !== event.pointerId) return
          stop(true)
        },
        onPointerCancel: event => {
          if (drag.current?.pointerId === event.pointerId) stop(false)
        },
        onLostPointerCapture: () => stop(true),
        onDoubleClick: onReset,
        onKeyDown: event => {
          if (event.key === 'ArrowLeft') keyStep(width => width + 16)
          else if (event.key === 'ArrowRight') keyStep(width => width - 16)
          else if (event.key === 'Home') keyStep(() => limits.min)
          else if (event.key === 'End') keyStep(() => limits.max)
          else if (event.key === 'Escape') { onReset(); event.preventDefault(); return }
          else return
          event.preventDefault()
        },
      })
    }

    /**
     * Always-visible K-line rail; dsh_kline fills the slot when installed.
     * The slot owns its own interval switch, so the built-in day/minute
     * buttons only exist for the fallback SVG (no dead controls).
     */
    function KlinePane({
      renderSlot, symbol, quote, bars, error, interval, onInterval, onRefresh, onIdentity,
      collapsed, onCollapse, onExpand, onRail, onRailCommit, onRailReset, height, onHeight,
    }) {
      const slot = typeof renderSlot === 'function'
        ? renderSlot('paperTrading.kline', { symbol, onIdentity })
        : null
      const hasSlot = slot !== null && slot !== undefined && slot !== false
        && !(Array.isArray(slot) && slot.length === 0)
      // A registered slot can still render an empty host (no data, failed
      // mount). Poll it briefly; if nothing shows up, fall back to the built-in
      // chart instead of leaving 35% of the panel blank. The timeout is wall
      // clock rather than a tick count: a hidden/occluded window throttles
      // timers to one per second (or per minute), which would otherwise keep
      // the rail on "加载中…" for minutes while a real chart is already drawn.
      const [slotFailed, setSlotFailed] = useState(false)
      const [slotChecking, setSlotChecking] = useState(hasSlot)
      const [slotNonce, setSlotNonce] = useState(0)
      const slotRef = useRef(null)
      useEffect(() => {
        // A collapsed rail unmounts the slot: polling it then would mark a live
        // chart as broken and greet the next expand with the fallback.
        if (!hasSlot || collapsed) return undefined
        setSlotFailed(false)
        setSlotChecking(true)
        const deadline = Date.now() + SLOT_PAINT_TIMEOUT
        const timer = setInterval(() => {
          if (paintsSomething(slotRef.current)) { setSlotChecking(false); clearInterval(timer) }
          else if (Date.now() >= deadline) { setSlotFailed(true); setSlotChecking(false); clearInterval(timer) }
        }, 300)
        return () => clearInterval(timer)
      }, [hasSlot, symbol, slotNonce, collapsed])
      const showFallback = !hasSlot || slotFailed
      if (collapsed) return h(CollapsedRail, { label: 'K 线栏', className: 'pt-kline-rail', onExpand })
      return h('aside', { className: 'pt-kline-rail', 'aria-label': 'K线' },
        h(RailSplitHandle, {
          mode: 'stock', label: '调整 K 线栏宽度',
          onPreview: onRail, onCommit: onRailCommit, onReset: onRailReset,
        }),
        h('div', { className: 'pt-card pt-kline-card' },
          h('div', { className: 'pt-kline-head' },
            h('div', { className: 'pt-kline-title' },
              // The slot draws its own instrument header; repeating the symbol
              // and quote here would be a second, differently formatted copy.
              h('div', { className: 'pt-card-title', style: { margin: 0 } }, showFallback ? `${symbol || '—'} K线` : 'K 线'),
              showFallback
                ? h('div', { className: 'pt-note' }, quote ? `${symbolText(quote)} · ${quote.source === 'daily-bar' ? '收盘' : '现价'} ${price(quote.last, quote.priceDecimals)}` : '等待行情')
                : null,
            ),
            h('div', { className: 'pt-rail-actions' },
              showFallback ? h('div', { className: 'pt-row', style: { flexWrap: 'nowrap', alignItems: 'center' } },
                h('div', { className: 'pt-seg' },
                  [['day', '日K'], ['minute', '分时']].map(([key, label]) =>
                    h('button', { key, 'data-active': interval === key, onClick: () => onInterval(key) }, label),
                  ),
                ),
                h('button', { className: 'pt-btn', onClick: onRefresh }, '刷新'),
              ) : null,
              h(HeightPreset, { value: height, onChange: onHeight }),
              h(RailToggle, { label: 'K 线栏', onClick: onCollapse }),
            ),
          ),
          h('div', { className: 'pt-kline-body' },
            showFallback
              ? h(PriceChart, { bars, interval })
              : h('div', { className: 'pt-kline-slot', ref: slotRef, key: slotNonce }, slot),
          ),
          showFallback ? h('div', { className: 'pt-note pt-kline-hint' },
            slotFailed
              ? 'K 线视图未加载，当前为内置简图。'
              : error !== '' ? error : '安装或升级 dsh_kline 后显示完整 K 线；当前为内置简图。',
            slotFailed ? h('button', {
              className: 'pt-btn', style: { marginLeft: 8 },
              onClick: () => { setSlotFailed(false); setSlotNonce(value => value + 1) },
            }, '重试 K 线') : null,
          ) : slotChecking ? h('div', { className: 'pt-note pt-kline-hint' }, 'K 线加载中…') : null,
        ),
      )
    }
