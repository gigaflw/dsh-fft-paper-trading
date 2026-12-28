/* 35 · hooks — stateful behaviour shared by the stock and futures dashboards. */
    /**
     * Rail width/height preference for one plane.
     *
     * A drag previews in memory and only writes local storage on release, so
     * `applyLayout(patch, false)` stays cheap during a drag.
     */
    function useRailLayout(mode) {
      const [layout, setLayout] = useState(() => readLayout()[mode])
      const applyLayout = useCallback((patch, persist = true) => {
        setLayout(prev => ({ ...prev, ...patch }))
        if (persist) writeLayout(mode, patch)
      }, [mode])
      return [layout, applyLayout]
    }

    /**
     * Run `work` every interval while the document is visible.
     *
     * The host scheduler is the primary matcher; this is only the visible
     * panel's extra trigger, and a hidden panel must not poll.
     */
    function useVisiblePolling(work, intervalMs = 5000) {
      useEffect(() => {
        // Analysis is a reading surface: it refreshes on open/manual refresh,
        // not on a live quote cadence. A non-positive interval pauses polling.
        if (!(intervalMs > 0)) return undefined
        const timer = setInterval(() => {
          if (document.visibilityState === 'visible') void work()
        }, intervalMs)
        return () => clearInterval(timer)
      }, [work, intervalMs])
    }

    /**
     * Scroll room below the last card so it can be brought to the middle.
     *
     * A panel that only just fits its window cannot be scrolled at all, which is
     * exactly when a reader wants the lowest card (the order book, a table) in
     * the middle of the screen. The tail is therefore measured from that card
     * instead of from an overflow test: enough room is added for the card's
     * centre to reach the viewport centre. Cards inside the sticky K-line rail
     * are skipped — they do not travel with the scroll.
     *
     * The dashboard owning the root never re-renders when a child loads data or
     * switches tab, so the measurement is driven by the DOM: a ResizeObserver on
     * the scrolling box and on the content, plus a child-list observer that
     * re-targets when the other account replaces the content element.
     */
    function useTailSpace(rootRef) {
      const [tail, setTail] = useState(0)
      useEffect(() => {
        const root = rootRef.current
        if (root === null) return
        let observed = null
        const measure = () => {
          const inner = root.querySelector('.pt-inner')
          if (inner === null) {
            setTail(0)
            return
          }
          const style = window.getComputedStyle(inner)
          const padding = parseFloat(style.paddingBottom) || 0
          const contentBottom = inner.getBoundingClientRect().bottom - padding
          const cards = [...inner.querySelectorAll('.pt-card')].filter(node =>
            node.closest('.pt-kline-rail') === null && node.getBoundingClientRect().height > 0)
          const lowest = cards.reduce((best, node) => {
            const box = node.getBoundingClientRect()
            return best === null || box.bottom > best.bottom ? box : best
          }, null)
          const fallback = inner.lastElementChild === null ? null : inner.lastElementChild.getBoundingClientRect()
          const box = lowest ?? (fallback !== null && fallback.height > 0 ? fallback : null)
          if (box === null) {
            setTail(0)
            return
          }
          const needed = Math.round((root.clientHeight - box.height) / 2 - (contentBottom - box.bottom))
          setTail(Math.max(24, Math.min(needed, Math.round(root.clientHeight * 0.6))))
        }
        const resize = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : undefined
        const attach = () => {
          const inner = root.querySelector('.pt-inner')
          if (inner !== observed) {
            if (observed !== null) resize?.unobserve(observed)
            observed = inner
            if (inner !== null) resize?.observe(inner)
          }
          measure()
        }
        resize?.observe(root)
        attach()
        const mutations = typeof MutationObserver === 'function'
          ? new MutationObserver(attach)
          : undefined
        mutations?.observe(root, { childList: true, subtree: true })
        window.addEventListener('resize', attach)
        return () => {
          resize?.disconnect()
          mutations?.disconnect()
          window.removeEventListener('resize', attach)
        }
      }, [rootRef])
      return tail
    }

    /**
     * One account's free-form notes: load on account/tab switch, debounce the
     * edits, flush on the way out. The model has no tool for this text.
     *
     * The in-flight save is stamped with its account id: a response that lands
     * after the panel switched belongs to the old account and must not retarget
     * later flushes.
     */
    function useAccountNotes(request, accountId, tab) {
      const [text, setText] = useState('')
      const [meta, setMeta] = useState(null)
      const [status, setStatus] = useState('idle')
      const [error, setError] = useState('')
      const textRef = useRef('')
      const timer = useRef(null)
      const ref = useRef({ accountId: null, saved: '' })
      const alive = useRef(true)
      useEffect(() => {
        alive.current = true
        return () => { alive.current = false }
      }, [])

      const save = useCallback(async (value, id) => {
        if (id === null || id === undefined) return
        setStatus('saving')
        try {
          const view = await request('note/set', { text: value }, id)
          if (!alive.current || ref.current.accountId !== id) return
          ref.current = { accountId: id, saved: value }
          setMeta(view)
          setStatus('saved')
          setError('')
        } catch (cause) {
          if (!alive.current || ref.current.accountId !== id) return
          setStatus('error')
          setError(errorOf(cause).text)
        }
      }, [])

      /** Persist a pending edit now; a no-op when nothing changed. */
      const flush = useCallback(async () => {
        if (timer.current !== null) {
          clearTimeout(timer.current)
          timer.current = null
        }
        const { accountId: id, saved } = ref.current
        if (id === null || textRef.current === saved) return
        await save(textRef.current, id)
      }, [save])

      const load = useCallback(async (id, options = {}) => {
        if (id === null) return
        // Switching accounts must not drop the previous account's edit, but an
        // explicit "重新加载" must: discard is what that button promises.
        if (options.discard !== true) await flush()
        else if (timer.current !== null) {
          clearTimeout(timer.current)
          timer.current = null
        }
        ref.current = { accountId: id, saved: '' }
        // Blank the editor while loading: keeping the previous account's text
        // would let a keystroke save it into the new account.
        textRef.current = ''
        setText('')
        setStatus('idle')
        setError('')
        try {
          const view = await request('note/get', {}, id)
          if (!alive.current || ref.current.accountId !== id) return
          ref.current = { accountId: id, saved: view.text }
          textRef.current = view.text
          setText(view.text)
          setMeta(view)
        } catch (cause) {
          if (!alive.current) return
          setError(errorOf(cause).text)
        }
      }, [flush])

      const change = useCallback(value => {
        setText(value)
        textRef.current = value
        setStatus('idle')
        if (timer.current !== null) clearTimeout(timer.current)
        const id = ref.current.accountId
        timer.current = setTimeout(() => {
          timer.current = null
          void save(value, id)
        }, 700)
      }, [save])

      useEffect(() => {
        if (accountId !== null) void load(accountId)
      }, [accountId, load])

      useEffect(() => {
        if (tab === 'notes') void load(accountId)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [tab, accountId, load])

      // Leaving the tab (or the panel) within the debounce window still writes.
      useEffect(() => () => {
        if (timer.current !== null) clearTimeout(timer.current)
        void flush()
      }, [flush])

      return {
        text, meta, status, error,
        change, flush, load,
        reload: () => load(accountId, { discard: true }),
      }
    }

    /**
     * One account registry plane (stock or futures) and its selected account.
     *
     * One place applies the selection: the dashboard's scope ref stamps
     * account-scoped requests, so it is set before the reload; per-account view
     * state is cleared so nothing from the previous ledger (a preview, a
     * receipt) survives the switch.
     */
    function useAccountRegistry({ kind = 'stock', scope, request, tab, loadAll, loadReviewDetail, loadCompare, clearView, setBusy, onError, onClear, setNotice, onNotes }) {
      const [accounts, setAccounts] = useState(null)
      const [archived, setArchived] = useState([])
      const [tickMs, setTickMs] = useState(5000)
      const [currentAccountId, setCurrentAccountId] = useState(null)
      const [accountEditor, setAccountEditor] = useState(null)
      const alive = useRef(true)
      useEffect(() => {
        alive.current = true
        return () => { alive.current = false }
      }, [])

      // The caller's callbacks are inline arrows in the dashboard, so their
      // identity changes on every render. Reading them through a ref keeps
      // `loadAccounts` stable: an unstable one re-runs the mount effect, whose
      // cleanup clears `scope.current` — and every later request would then
      // fall back to the default account behind a header that still names the
      // selected one.
      const latest = useRef({ onClear })
      useEffect(() => { latest.current = { onClear } })

      // The registry remembers the selection; this mirror is only a fallback for
      // installs that upgraded from a localStorage-only panel.
      const rememberedId = useRef('')

      /** The registry is metadata only: a failure leaves the panel on default. */
      const loadAccounts = useCallback(async () => {
        try {
          // The panel asks for archived entries too: it renders them in the
          // "已归档" section and needs them out of the selectable list only.
          const view = await request('accounts/list', { kind, includeArchived: true })
          if (!alive.current) return
          const visible = view.accounts.filter(item => item.archived !== true)
          setAccounts(visible)
          setArchived(view.accounts.filter(item => item.archived === true))
          if (typeof view.tickMs === 'number' && view.tickMs > 0) setTickMs(view.tickMs)
          latest.current.onClear('account')
          const remembered = view.currentIds?.[kind] ?? readCurrentAccount(kind)
          rememberedId.current = remembered
          setCurrentAccountId(previous => {
            if (previous !== null && visible.some(item => item.id === previous)) return previous
            const hit = visible.find(item => item.id === remembered)
            return hit === undefined ? view.defaultIds[kind] : hit.id
          })
        } catch {
          // Keep whatever is selected; the default account still answers.
        }
      }, [])

      const stockAccounts = useMemo(() => accounts ?? [], [accounts])
      const currentAccount = useMemo(
        () => stockAccounts.find(item => item.id === currentAccountId) ?? null,
        [stockAccounts, currentAccountId],
      )

      useEffect(() => {
        if (currentAccountId === null) return
        scope.current = currentAccountId
        writeCurrentAccount(currentAccountId, kind)
        // Persist the pick beside the accounts: this panel's origin changes with
        // the host's port, so a browser-side memory would not survive a restart.
        if (currentAccountId !== rememberedId.current) {
          rememberedId.current = currentAccountId
          void request('accounts/select', { kind, id: currentAccountId }).catch(() => undefined)
        }
        clearView()
        void loadAll()
        if (tab === 'review' && loadReviewDetail) void loadReviewDetail()
        if (tab === 'compare' && loadCompare) void loadCompare()
        // `tab` and `clearView` are read but not dependencies: switching tabs
        // must not re-query, and the clear callback only touches setters.
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [currentAccountId, loadAll, loadReviewDetail, loadCompare])

      useEffect(() => {
        void loadAccounts()
      }, [loadAccounts])

      // The scope ref belongs to this mount: clear it when the panel goes away,
      // not whenever an effect is re-run, so a re-render cannot unaddress the
      // account-scoped requests that follow.
      useEffect(() => () => { scope.current = null }, [scope])

      /** Create/rename go through the registry, then re-read it. */
      const submitAccountEditor = useCallback(async values => {
        if (accountEditor === null) return
        const mode = accountEditor
        setBusy(true)
        try {
          if (mode === 'create') {
            const created = await request('accounts/create', {
              kind,
              name: values.name.trim(),
              ...(values.cash.trim() === '' ? {} : { initialCash: Number(values.cash) }),
            })
            await loadAccounts()
            setNotice(`已创建账户「${created.name}」`)
            scope.current = created.id
            setCurrentAccountId(created.id)
          } else {
            await request('accounts/rename', { id: currentAccountId, name: values.name.trim() })
            await loadAccounts()
            setNotice('账户已改名')
          }
          setAccountEditor(null)
        } catch (cause) {
          onError(cause)
        } finally {
          setBusy(false)
        }
      }, [accountEditor, currentAccountId, loadAccounts, setBusy, onError, setNotice])

      /** Picker actions: editor modes open a form, archive/lock apply immediately. */
      const runAccountAction = useCallback(async action => {
        if (currentAccount === null) return
        if (action === 'notes') {
          if (onNotes) onNotes()
          return
        }
        if (action === 'create' || action === 'rename') {
          setAccountEditor(action)
          return
        }
        setBusy(true)
        try {
          if (action === 'archive') {
            await request('accounts/archive', { id: currentAccount.id })
            setNotice(`已归档「${currentAccount.name}」：数据保留，可随时恢复归档`)
            // The reload drops it from the selectable list, so the selection
            // effect moves the panel to another account on its own.
          } else {
            await rpc(currentAccount.locked ? 'accounts/unlock' : 'accounts/lock', { id: currentAccount.id })
            setNotice(currentAccount.locked ? '已解锁账户' : '已锁定账户')
          }
          await loadAccounts()
        } catch (cause) {
          onError(cause)
        } finally {
          setBusy(false)
        }
      }, [currentAccount, loadAccounts, onNotes, setBusy, onError, setNotice])

      /** Bring one archived account back; the selection stays where the human is. */
      const restoreArchived = useCallback(async id => {
        setBusy(true)
        try {
          const meta = await request('accounts/unarchive', { id })
          await loadAccounts()
          setNotice(`已恢复归档「${meta.name}」：已回到账户列表`)
        } catch (cause) {
          onError(cause)
        } finally {
          setBusy(false)
        }
      }, [loadAccounts, setBusy, onError, setNotice])

      return {
        accounts, archived, tickMs, stockAccounts, kindAccounts: stockAccounts, currentAccountId, setCurrentAccountId, currentAccount,
        accountEditor, setAccountEditor, loadAccounts, restoreArchived,
        submitAccountEditor, runAccountAction,
      }
    }

    /**
     * The open ticket's quote and preview.
     *
     * One preview per input change, debounced; the response carries the quote,
     * so a complete draft costs a single request. While the draft is unfinished
     * the price line asks for the quote alone — a limit order whose limit is
     * still being typed must show what the stock costs. A nonce forces a
     * re-preview after a fill or a reset without touching the form.
     */
    function useTicketPreview(request, form) {
      const [preview, setPreview] = useState(null)
      const [previewState, setPreviewState] = useState('idle')
      const [previewError, setPreviewError] = useState('')
      const [previewNonce, setPreviewNonce] = useState(0)
      // Quote for an unfinished draft (symbol known, qty/limit still missing).
      // A complete draft gets its quote from the preview response instead.
      const [symbolQuote, setSymbolQuote] = useState(null)
      const [quoteError, setQuoteError] = useState('')
      /** The code of the last preview failure, so the ticket can place it. */
      const [previewErrorCode, setPreviewErrorCode] = useState('')
      const [quoteNotice, setQuoteNotice] = useState('')
      const previewSymbol = useRef('')
      const previewSeq = useRef(0)
      // Symbols whose quote the blocked-preview path already asked for.
      const quoteSymbol = useRef('')
      const quoteRef = useRef(null)
      const lastTicketRefresh = useRef(0)
      const alive = useRef(true)
      useEffect(() => {
        alive.current = true
        return () => { alive.current = false }
      }, [])

      const draft = useCallback(() => ({
        symbol: form.symbol.trim(),
        side: form.side,
        type: form.type,
        qty: Number(form.qty),
        limitPrice: form.type === 'limit' ? Number(form.limitPrice) : undefined,
        price: form.type === 'market' && form.price !== '' ? Number(form.price) : undefined,
        note: form.note.trim() === '' ? undefined : form.note.trim(),
      }), [form])

      // The note is not part of the preview: only the trading fields are.
      const previewDraft = useCallback(() => ({
        symbol: form.symbol.trim(),
        side: form.side,
        type: form.type,
        qty: Number(form.qty),
        limitPrice: form.type === 'limit' ? Number(form.limitPrice) : undefined,
        price: form.type === 'market' && form.price !== '' ? Number(form.price) : undefined,
      }), [form.symbol, form.side, form.type, form.qty, form.limitPrice, form.price])

      useEffect(() => {
        const current = previewDraft()
        previewSeq.current += 1
        const seq = previewSeq.current
        if (previewBlockReason(current) !== '') {
          previewSymbol.current = ''
          setPreview(null)
          setPreviewState('idle')
          setPreviewError('')
          setPreviewErrorCode('')
          if (current.symbol.length < 6) {
            quoteSymbol.current = ''
            setSymbolQuote(null)
            setQuoteError('')
            setQuoteNotice('')
            return
          }
          if (quoteSymbol.current === current.symbol) return
          const timer = setTimeout(() => {
            request('market/quote', { symbols: [current.symbol] })
              .then(result => {
                if (!alive.current || seq !== previewSeq.current) return
                const found = result.quotes[0] ?? null
                quoteSymbol.current = found === null ? '' : current.symbol
                setSymbolQuote(found)
                setQuoteError(found ? '' : (result.notice ?? '没有查到行情'))
                setQuoteNotice(found ? (result.notice ?? '') : '')
              })
              .catch(cause => {
                if (!alive.current || seq !== previewSeq.current) return
                quoteSymbol.current = ''
                setSymbolQuote(null)
                setQuoteError(errorOf(cause).text)
                setQuoteNotice('')
              })
          }, 300)
          return () => clearTimeout(timer)
        }
        quoteSymbol.current = current.symbol
        // A completed draft gets its quote from the preview; any error left
        // over from the earlier quote-only probe belongs to the old symbol and
        // must not stay on screen after the ticket has been corrected.
        setQuoteError('')
        setQuoteNotice('')
        if (previewSymbol.current !== current.symbol) {
          previewSymbol.current = current.symbol
          setPreview(null)
        }
        setPreviewState('loading')
        const timer = setTimeout(() => {
          request('order/preview', current)
            .then(result => {
              if (!alive.current || seq !== previewSeq.current) return
              setPreview(result)
              // Keep the quote for an unfinished draft: switching to 限价 must
              // not blank the price line while the limit is still being typed.
              if (result.quote) setSymbolQuote(result.quote)
              setPreviewError('')
              setPreviewErrorCode('')
              setPreviewState('ready')
            })
            .catch(cause => {
              if (!alive.current || seq !== previewSeq.current) return
              setPreviewError(errorOf(cause).text)
              setPreviewErrorCode(errorOf(cause).code)
              setPreviewState('error')
            })
        }, 300)
        return () => clearTimeout(timer)
      }, [previewDraft, previewNonce])

      const quote = preview ? preview.quote ?? null : symbolQuote
      quoteRef.current = quote

      /**
       * Re-price the open ticket on the polling beat. An unfinished draft only
       * fetches the quote, so clear its dedupe key too; a degraded quote
       * refreshes slowly, otherwise the 5 s beat is the biggest free-tier cost.
       */
      const maybeRefreshQuote = useCallback(() => {
        if (Date.now() - lastTicketRefresh.current < ticketRefreshInterval(quoteRef.current)) return
        lastTicketRefresh.current = Date.now()
        quoteSymbol.current = ''
        setPreviewNonce(value => value + 1)
      }, [])

      /** Retry the quote even when the symbol did not change. */
      const forceQuoteRefresh = useCallback(() => {
        quoteSymbol.current = ''
        setPreviewNonce(value => value + 1)
      }, [])

      /** Drop the preview after a reset or fill; the next edit rebuilds it. */
      const invalidate = useCallback(() => setPreview(null), [])
      const bump = useCallback(() => setPreviewNonce(value => value + 1), [])
      /** Clear everything that belonged to the previous account. */
      const clear = useCallback(() => {
        setPreview(null)
        setSymbolQuote(null)
        setQuoteError('')
        setQuoteNotice('')
        // A preview failure belongs to the account that saw it.
        setPreviewError('')
        setPreviewErrorCode('')
        setPreviewState('idle')
      }, [])

      return {
        preview, previewState, previewError, previewErrorCode, symbolQuote, quote, quoteError, quoteNotice,
        previewDraft, draft, maybeRefreshQuote, forceQuoteRefresh, invalidate, bump, clear,
      }
    }
