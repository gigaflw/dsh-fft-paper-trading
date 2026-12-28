/* 20 · styles — the one CSS block injected into the host shadow root. */

    /*
     * Shared action colors for the panel and its settings section.
     *
     * Fill/ink/hover are one brand pair from fft-settings; the fallbacks keep
     * the same pair when that plugin is absent. On-surface mixes the accent
     * toward the current host label so accent text and focus rings follow a
     * custom theme. The soft tint spells both values instead of reading the
     * brand soft token: the brand layer follows the declared colorScheme,
     * while light-dark() follows the scheme the panel is actually painted
     * with, so a custom theme that declares light but paints dark still gets
     * the dark tint under its light label text.
     */
    const PAPER_TOKEN_CSS = `
      .pt-root, .pst-root { --paper-action-fill:var(--ft-accent-warm,light-dark(#cf5623, #ff8352));
        --paper-action-hover:var(--ft-accent-warm-hover,light-dark(#b8481b, #ff9a72));
        --paper-action-ink:var(--ft-accent-warm-ink,light-dark(#ffffff, #1a120e));
        --paper-action-on-surface:color-mix(in srgb, var(--paper-action-fill) 50%, var(--dsw-alias-label-primary, #171b22));
        --paper-accent-soft:light-dark(#fbeee8, #2b1d16);
        --paper-surface:var(--dsw-alias-bg-layer-1, #ffffff);
        --paper-surface-raised:var(--dsw-alias-bg-layer-2, #f7f8fa);
        --paper-input-surface:var(--dsw-alias-bg-layer-1, #ffffff);
        --paper-control-border:var(--dsw-alias-border-l4, rgba(45,49,66,.16));
        --paper-muted:var(--dsw-alias-label-secondary, #49525f);
        /* One adaptive button system for both the panel and settings. Secondary
           and utility buttons stay transparent and layer an ink-alpha tint over
           whatever surface the host theme paints; solid accent is reserved for
           primary actions, soft accent for selected state, danger for reset. */
        --paper-btn-line:var(--paper-control-border);
        --paper-btn-line-hover:color-mix(in srgb, var(--dsw-alias-label-primary, #171b22) 32%, var(--paper-control-border));
        --paper-btn-line-active:color-mix(in srgb, var(--dsw-alias-label-primary, #171b22) 40%, var(--paper-control-border));
        --paper-btn-hover:color-mix(in srgb, var(--dsw-alias-label-primary, #171b22) 7%, transparent);
        --paper-btn-active:color-mix(in srgb, var(--dsw-alias-label-primary, #171b22) 12%, transparent);
        --paper-btn-ink:var(--dsw-alias-label-primary, #171b22);
        --paper-btn-muted:var(--dsw-alias-label-secondary, #49525f);
        --paper-btn-danger:var(--dsw-alias-state-error-primary, #a33b2a); }
      .pt-root { --pt-accent:var(--paper-action-fill);
        --pt-accent-hover:var(--paper-action-hover);
        --pt-accent-ink:var(--paper-action-ink);
        --pt-accent-soft:var(--paper-accent-soft); }
      .pt-root :is(button, input, select, textarea, a, summary):focus-visible,
      .pst-root :is(button, input, select, textarea, a, summary):focus-visible {
        outline:2px solid var(--paper-action-on-surface); outline-offset:3px; }
    `
    const CSS = `
      ${PAPER_TOKEN_CSS}
      /* The page surface and its content use the whole centre column; the
         K-line rail takes a fixed share on wide screens instead of a
         centred reader column. */
      .pt-root {
        flex:1 1 auto; min-width:0; min-height:0; height:100%; box-sizing:border-box;
        overflow:auto; scrollbar-gutter:stable; width:100%; align-self:stretch;
        background:var(--dsw-alias-bg-base, #ffffff); color:var(--dsw-alias-label-primary, #171b22);
        font-size:var(--dsh-content-font-size-secondary, 13px); line-height:1.5; container:paper-panel / inline-size; }
      .pt-inner { display:flex; flex-direction:column; gap:10px; box-sizing:border-box;
        width:100%; margin:0 auto;
        padding:calc(28px + var(--dsh-frame-top-clearance, 0px)) clamp(16px, 2.2vw, 40px) max(24px, var(--pt-tail, 0px)); }
      .pt-head { display:flex; align-items:flex-start; justify-content:space-between; gap:12px; flex-wrap:wrap;
        padding-bottom:8px; border-bottom:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.12)); }
      .pt-title { font-size:16px; font-weight:500; letter-spacing:-.01em; margin:0; }
      .pt-sub { color:var(--dsw-alias-label-secondary, #49525f); font-size:12px; margin-top:2px; }
      /* The header's right column stacks the data-source context above the
         account controls. There is no permanent brand pill here anymore: the
         FT pill now lives inside the Key guide card as its primary action. */
      .pt-head-right { display:flex; flex-direction:column; align-items:flex-end; gap:6px; }
      .pt-topline { display:flex; align-items:center; gap:12px; flex-wrap:wrap; justify-content:flex-end; }
      /* FtShare Key guidance: identical blue card to the watchlist workbench.
         Blue is reserved for Key guidance; trading controls keep their orange. */
      .pt-key-card, .pt-key-chip {
        --pt-key-blue:light-dark(#3565eb,#6f96ff); --pt-key-blue-soft:light-dark(#eef3ff,#182238);
        --pt-key-blue-soft-deep:light-dark(#dce7ff,#213050); --pt-key-blue-border:light-dark(#c3d3ff,#344a78);
        --pt-key-blue-ink:light-dark(#ffffff,#0d1730); }
      .pt-key-card { position:relative; align-self:stretch; width:100%; box-sizing:border-box;
        isolation:isolate; overflow:hidden; margin:4px 0 3px; padding:16px 18px 14px;
        border:1px solid var(--pt-key-blue-border); border-radius:12px;
        background:radial-gradient(120% 150% at 100% 0%, color-mix(in srgb, var(--pt-key-blue) 17%, transparent) 0%, transparent 58%),
          linear-gradient(148deg, var(--pt-key-blue-soft) 0%, color-mix(in srgb, var(--pt-key-blue-soft) 52%, var(--dsw-alias-bg-layer-1, #ffffff)) 100%);
        box-shadow:inset 0 1px 0 color-mix(in srgb, #ffffff 55%, transparent), 0 10px 24px -20px color-mix(in srgb, var(--pt-key-blue) 68%, transparent);
        animation:pt-key-rise .22s ease both; }
      .pt-key-card::after { content:""; position:absolute; z-index:-1; right:-46px; top:-52px; width:148px; height:148px;
        border-radius:50%; border:1px solid color-mix(in srgb, var(--pt-key-blue) 24%, transparent);
        box-shadow:0 0 0 18px color-mix(in srgb, var(--pt-key-blue) 5%, transparent), 0 0 0 37px color-mix(in srgb, var(--pt-key-blue) 3.5%, transparent);
        pointer-events:none; }
      .pt-key-card-body { display:flex; align-items:center; gap:11px; padding-right:20px; }
      .pt-key-card-icon { flex:0 0 auto; display:inline-flex; align-items:center; justify-content:center; width:36px; height:36px;
        border-radius:10px; background:linear-gradient(145deg, color-mix(in srgb, var(--pt-key-blue) 82%, #9bb8ff) 0%, var(--pt-key-blue) 100%);
        color:var(--pt-key-blue-ink); box-shadow:0 6px 16px -6px color-mix(in srgb, var(--pt-key-blue) 72%, transparent); }
      .pt-key-glyph { width:19px; height:19px; display:block; }
      .pt-key-card-main { flex:1 1 auto; min-width:0; }
      .pt-key-lead { margin:0; color:var(--dsw-alias-label-primary, #1f2329); font-size:15.5px; font-weight:600; line-height:1.5;
        letter-spacing:-.005em; word-break:keep-all; overflow-wrap:anywhere; }
      .pt-key-card-actions { display:flex; flex-wrap:wrap; align-items:center; gap:8px 9px; margin-top:12px; }
      /* The FT brand pill moved out of the header and into this card. Its idle
         outline, blue-violet hover gradient and sliding slogan are unchanged. */
      .pt-key-cta { position:relative; display:inline-flex; align-items:center; gap:7px; flex:0 0 auto;
        max-width:100%; padding:4px 12px 4px 9px; border-radius:999px; overflow:hidden;
        border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.18));
        background:transparent; color:var(--dsw-alias-label-secondary, #49525f);
        font:inherit; font-size:12px; font-weight:500; line-height:normal; text-decoration:none; white-space:nowrap; cursor:pointer;
        transition:color .24s ease, border-color .24s ease, box-shadow .24s ease; }
      .pt-key-cta::before { content:""; position:absolute; inset:0; z-index:0; opacity:0;
        background:linear-gradient(120deg, #3b6bff 0%, #6a5cff 50%, #9a5cff 100%);
        transition:opacity .24s ease; }
      .pt-key-cta:hover, .pt-key-cta:focus-visible { color:#ffffff; border-color:transparent;
        box-shadow:0 2px 14px -4px rgba(88,92,255,.55); outline:none; }
      .pt-key-cta:hover::before, .pt-key-cta:focus-visible::before { opacity:1; }
      .pt-key-mark { width:16px; height:16px; flex:0 0 auto; position:relative; z-index:1;
        opacity:.78; transition:filter .24s ease, opacity .24s ease; }
      .pt-key-cta:hover .pt-key-mark, .pt-key-cta:focus-visible .pt-key-mark {
        filter:brightness(0) invert(1); opacity:.95; }
      /* One grid cell for both labels keeps the pill from resizing as the copy
         flips; the taller line is 18px, which also clips the sliding label. */
      .pt-key-swap { display:inline-grid; position:relative; z-index:1; overflow:hidden;
        height:18px; align-items:center; }
      .pt-key-swap > span { grid-area:1/1; white-space:nowrap;
        transition:transform .34s cubic-bezier(.22,.61,.36,1), opacity .18s ease; }
      .pt-key-idle { transform:translateY(0); }
      .pt-key-hover { transform:translateY(100%); }
      .pt-key-cta:hover .pt-key-idle, .pt-key-cta:focus-visible .pt-key-idle {
        transform:translateY(-100%); opacity:0; }
      .pt-key-cta:hover .pt-key-hover, .pt-key-cta:focus-visible .pt-key-hover {
        transform:translateY(0); }
      .pt-key-arrow { width:11px; height:11px; flex:0 0 auto; position:relative; z-index:1; display:block;
        transition:transform .24s ease; }
      .pt-key-cta:hover .pt-key-arrow, .pt-key-cta:focus-visible .pt-key-arrow {
        transform:translate(1px, -1px); }
      .pt-key-settings { display:inline-flex; align-items:center; justify-content:center; gap:5px; padding:5px 9px;
        border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.18)); border-radius:4px; background:transparent;
        color:var(--dsw-alias-label-primary, #1f2329); font:inherit; font-size:12px; line-height:1.5; white-space:nowrap; cursor:pointer;
        transition:border-color .16s ease, color .16s ease, background-color .16s ease; }
      .pt-key-settings:hover:not(:disabled) { border-color:var(--pt-key-blue); background:color-mix(in srgb, var(--pt-key-blue) 7%, transparent); }
      .pt-key-settings:disabled { opacity:.6; cursor:default; }
      .pt-key-gear { width:12px; height:12px; flex:0 0 auto; display:block; }
      .pt-key-hint { flex:1 1 100%; margin:0; color:var(--dsw-alias-label-tertiary, #8b93a1); font-size:11px; line-height:1.55; }
      .pt-key-card-close { position:absolute; top:8px; right:8px; z-index:2; display:inline-flex; align-items:center; justify-content:center;
        width:22px; height:22px; padding:0; border:0; border-radius:5px; background:transparent;
        color:var(--dsw-alias-label-tertiary, #8b93a1); font:inherit; font-size:15px; line-height:1; cursor:pointer;
        transition:background-color .16s ease, color .16s ease; }
      .pt-key-card-close:hover { background:color-mix(in srgb, var(--pt-key-blue) 9%, transparent); color:var(--dsw-alias-label-primary, #1f2329); }
      /* Collapsed state: the same compact blue entry as the watchlist toolbar. */
      .pt-key-chip { flex:0 0 auto; display:inline-flex; align-items:center; gap:4px; padding:3px 8px 3px 6px;
        border:0.5px solid var(--pt-key-blue-border); border-radius:4px; background:var(--pt-key-blue-soft);
        color:var(--pt-key-blue); font:inherit; font-size:11.5px; font-weight:500; line-height:1.5; white-space:nowrap; cursor:pointer;
        transition:border-color .16s ease, background-color .16s ease; }
      .pt-key-chip:hover { border-color:var(--pt-key-blue); background:var(--pt-key-blue-soft-deep); }
      .pt-key-chip .pt-key-glyph { width:13px; height:13px; flex:0 0 auto; }
      .pt-key-settings:focus-visible, .pt-key-card-close:focus-visible, .pt-key-chip:focus-visible {
        outline:2px solid color-mix(in srgb, var(--pt-key-blue) 62%, var(--dsw-alias-label-primary, #1f2329)); outline-offset:2px; }
      @keyframes pt-key-rise { from { opacity:0; transform:translateY(-3px); } to { opacity:1; transform:none; } }
      @media (prefers-reduced-motion: reduce) {
        .pt-key-card { animation:none; }
        .pt-key-swap > span { transform:none !important; transition:opacity .01ms linear; }
        .pt-key-idle { opacity:1; }
        .pt-key-hover { opacity:0; }
        .pt-key-cta:hover .pt-key-idle, .pt-key-cta:focus-visible .pt-key-idle { opacity:0; }
        .pt-key-cta:hover .pt-key-hover, .pt-key-cta:focus-visible .pt-key-hover { opacity:1; }
        .pt-key-arrow, .pt-key-mark, .pt-key-cta, .pt-key-cta::before { transition-duration:.01ms; }
      }
      .pt-source-wrap { position:relative; display:inline-flex; align-items:center; }
      .pt-source { display:inline-flex; align-items:center; gap:5px; font-size:12px;
        align-self:center; color:var(--dsw-alias-label-secondary, #49525f); white-space:nowrap;
        appearance:none; border:0; padding:0; background:none; font-family:inherit;
        /* A fixed track keeps the top line from re-wrapping when the text flips
           between 免费档 and 行情套餐未开通. */
        min-width:6.5em; text-align:left; cursor:pointer; }
      .pt-source:hover, .pt-source[aria-expanded="true"] { color:var(--dsw-alias-label-primary, #171b22); }
      .pt-source-dot { width:7px; height:7px; border-radius:50%; flex:0 0 auto;
        background:var(--dsw-alias-label-tertiary, #8b93a1); }
      /* The dot answers "do I have to do anything": grey = no source, orange =
         degraded or self-healing, red = a credential has to be fixed. */
      .pt-source[data-tone="success"] .pt-source-dot { background:var(--dsw-alias-state-success-primary, #2f6b47); }
      .pt-source[data-tone="warn"] .pt-source-dot { background:var(--dsw-alias-state-warn-primary, #8a6410); }
      .pt-source[data-tone="error"] .pt-source-dot { background:var(--dsw-alias-state-error-primary, #a33b2a); }
      .pt-source-card { position:absolute; top:calc(100% + 8px); right:0; z-index:30;
        width:340px; max-width:calc(100vw - 56px); box-sizing:border-box;
        display:flex; flex-direction:column; gap:6px; text-align:left;
        padding:10px 12px; border-radius:var(--dsw-radius-sm, 8px);
        border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.14));
        background:var(--dsw-alias-bg-layer-2, #f7f8fa);
        box-shadow:0 10px 28px rgba(16, 20, 32, .14); }
      .pt-source-card-title { font-size:12px; font-weight:500; color:var(--dsw-alias-label-primary, #171b22); }
      .pt-source-card-meta { font-size:11px; color:var(--dsw-alias-label-secondary, #49525f);
        font-variant-numeric:tabular-nums; }
      .pt-source-card-raw { font-size:11px; line-height:1.5; color:var(--dsw-alias-label-tertiary, #8b93a1);
        word-break:break-word; }
      .pt-source-card-note { font-size:12px; line-height:1.5; color:var(--dsw-alias-label-primary, #171b22); }
      .pt-source-card .pt-btn { align-self:flex-start; margin-top:2px; }
      .pt-data-banner { display:flex; gap:10px; justify-content:space-between; align-items:flex-start;
        padding:8px 10px; border-radius:var(--dsw-radius-sm, 8px);
        border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.14));
        border-left:3px solid var(--dsw-alias-label-tertiary, #8b93a1);
        background:var(--dsw-alias-bg-layer-2, #f7f8fa); backdrop-filter:blur(10px); }
      .pt-data-banner[data-tone="warn"] { border-left-color:var(--dsw-alias-state-warn-primary, #8a6410);
        background:color-mix(in srgb, var(--dsw-alias-state-warn-primary, #8a6410) 8%, var(--dsw-alias-bg-layer-2, #f7f8fa)); }
      .pt-data-banner[data-tone="error"] { border-left-color:var(--dsw-alias-state-error-primary, #a33b2a);
        background:color-mix(in srgb, var(--dsw-alias-state-error-primary, #a33b2a) 8%, var(--dsw-alias-bg-layer-2, #f7f8fa)); }
      .pt-data-banner-title { font-size:12px; font-weight:500; }
      .pt-data-banner-actions { display:flex; gap:6px; flex:0 0 auto; }
      .pt-stats { display:flex; border:0.5px solid var(--dsw-alias-border-l4, rgba(45,49,66,.12));
        border-radius:var(--dsw-radius-sm, 8px); background:var(--dsw-alias-bg-layer-2, #f7f8fa); overflow:hidden; }
      .pt-stat { flex:1 1 0; min-width:0; padding:7px 10px;
        border-right:0.5px solid var(--dsw-alias-border-l4, rgba(45,49,66,.10)); }
      .pt-stat:last-child { border-right:0; }
      .pt-stat-label { font-size:11px; letter-spacing:.04em; color:var(--dsw-alias-label-secondary, #49525f); }
      .pt-stat-value { font-size:16px; font-weight:500; margin-top:1px; font-variant-numeric:tabular-nums;
        font-family:"SF Mono", "JetBrains Mono", Menlo, monospace; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .pt-cash { display:flex; flex-direction:column; gap:8px; padding:8px 10px;
        border:0.5px solid var(--dsw-alias-border-l4, rgba(45,49,66,.12));
        border-radius:var(--dsw-radius-sm, 8px); background:var(--dsw-alias-bg-layer-2, #f7f8fa); }
      .pt-cash .pt-row { align-items:center; }
      .pt-up { color:var(--dsw-alias-state-error-primary, #b23b2e); }
      .pt-down { color:var(--dsw-alias-state-success-primary, #2f6b47); }
      .pt-tabs { display:flex; gap:4px; border:0; padding:0; margin-top:1px; }
      .pt-tab { border:0.5px solid var(--paper-btn-line);
        background:transparent; padding:4px 10px; cursor:pointer;
        color:var(--paper-btn-muted); border-radius:var(--dsw-radius-xs, 4px);
        font-size:12px; font-family:inherit; transition:background-color .12s, border-color .12s, color .12s; }
      .pt-tab:hover:not([data-active="true"]) { border-color:var(--paper-btn-line-hover); background:var(--paper-btn-hover); color:var(--paper-btn-ink); }
      .pt-tab[data-active="true"] { color:var(--dsw-alias-label-primary, #171b22);
        border-color:var(--pt-accent);
        background:var(--pt-accent-soft); font-weight:500; }
      .pt-btn { border:0.5px solid var(--paper-btn-line);
        background:transparent; color:var(--paper-btn-muted); border-radius:var(--dsw-radius-xs, 4px);
        padding:5px 9px; cursor:pointer; font-size:12px; font-family:inherit;
        transition:background-color .12s, border-color .12s, color .12s; }
      .pt-btn:hover:not(:disabled):where(:not([data-active="true"]):not([data-done="true"])) { border-color:var(--paper-btn-line-hover);
        background:var(--paper-btn-hover); color:var(--paper-btn-ink); }
      .pt-btn:active:not(:disabled):where(:not([data-active="true"]):not([data-done="true"])) { border-color:var(--paper-btn-line-active);
        background:var(--paper-btn-active); color:var(--paper-btn-ink); }
      .pt-btn[data-active="true"] { border-color:var(--pt-accent); background:var(--pt-accent-soft);
        color:var(--dsw-alias-label-primary, #171b22); font-weight:500; }
      .pt-btn[disabled] { opacity:.35; cursor:default; border-color:var(--paper-btn-line); background:transparent; color:var(--paper-btn-muted); }
      .pt-btn-primary { background:var(--pt-accent);
        border-color:var(--pt-accent);
        color:var(--pt-accent-ink); font-weight:500; }
      .pt-btn-primary:hover:not(:disabled) { background:var(--pt-accent-hover); border-color:var(--pt-accent-hover); color:var(--pt-accent-ink); }
      .pt-btn-primary:active:not(:disabled) { background:var(--pt-accent-hover); border-color:var(--pt-accent-hover); color:var(--pt-accent-ink); }
      .pt-btn-primary[disabled] { opacity:1; background:var(--dsw-alias-button-primary-dimmed, var(--paper-surface-raised));
        border-color:var(--paper-control-border); color:var(--dsw-alias-label-primary-dimmed, var(--paper-muted)); }
      .pt-btn-danger { color:var(--paper-btn-danger); }
      .pt-btn-danger:hover:not(:disabled):not([data-active="true"]) { color:var(--paper-btn-danger);
        border-color:color-mix(in srgb, var(--paper-btn-danger) 45%, var(--paper-btn-line));
        background:color-mix(in srgb, var(--paper-btn-danger) 8%, transparent); }
      .pt-btn-danger[data-active="true"] { color:var(--paper-btn-danger);
        border-color:color-mix(in srgb, var(--paper-btn-danger) 48%, var(--paper-btn-line));
        background:color-mix(in srgb, var(--paper-btn-danger) 10%, transparent); }
      /* The only anchor styled as a button: a secondary utility, never an
         action, so it sits last in the header row. A normal line-height matches
         the UA default on button, keeping the two the same height. */
      .pt-feedback { text-decoration:none; display:inline-flex; align-items:center; line-height:normal; }
      .pt-row { display:flex; gap:8px; flex-wrap:wrap; align-items:flex-end; }
      /* A control row aligns its boxes by the bottom edge, which leaves a plain
         label sitting a few px lower than the button captions beside it. Text
         children join the buttons on their centre line instead. */
      .pt-row > .pt-note, .pt-row > .pt-card-title, .pt-row > .pt-empty {
        align-self:center; margin-bottom:0; }
      .pt-field { display:flex; flex-direction:column; gap:3px; min-width:0; }
      .pt-field > span { font-size:11px; color:var(--dsw-alias-label-secondary, #49525f); }
      .pt-input { width:100%; min-width:0; box-sizing:border-box; padding:5px 7px; font-size:12px;
        border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.18)); border-radius:var(--dsw-radius-xs, 4px);
        background:var(--dsw-alias-bg-base, #fff); color:inherit; font-family:inherit; }
      /* Code field: the input and the chart-to-ticket action share one row; the
         button keeps a fixed width so its in-place feedback never shifts it. */
      .pt-code-line { display:flex; gap:6px; align-items:center; min-width:0; }
      .pt-code-line .pt-input { flex:1 1 auto; min-width:0; }
      .pt-take-btn { flex:0 0 auto; box-sizing:border-box; height:30px; min-width:132px;
        display:inline-flex; align-items:center; justify-content:center; gap:3px; white-space:nowrap; }
      .pt-take-arrow { color:var(--pt-accent); font-size:13px; line-height:1; }
      .pt-take-btn[data-done="true"] { border-color:var(--pt-accent); background:var(--pt-accent-soft); color:var(--paper-action-on-surface); }
      .pt-visually-hidden { position:absolute; width:1px; height:1px; padding:0; margin:-1px;
        overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; border:0; }
      .pt-seg { display:flex; box-sizing:border-box; border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.18));
        border-radius:var(--dsw-radius-xs, 4px); overflow:hidden; }
      .pt-seg button { border:0; background:none; padding:5px 9px; cursor:pointer; font-size:12px;
        color:inherit; font-family:inherit; transition:background-color .12s, color .12s; }
      .pt-seg button:hover:not([data-active="true"]):not(:disabled) { background:var(--paper-btn-hover); color:var(--paper-btn-ink); }
      .pt-seg button:active:not([data-active="true"]):not(:disabled) { background:var(--paper-btn-active); color:var(--paper-btn-ink); }
      .pt-seg button:disabled { opacity:.35; cursor:default; }
      /* A selection is state, not action: the active segment takes the soft
         accent tint plus a thin accent edge, so the only solid orange left on a
         page is the submit button. Same language as .pt-tab / .pt-btn. */
      .pt-seg button[data-active="true"] { background:var(--pt-accent-soft);
        color:var(--dsw-alias-label-primary, #171b22); font-weight:500;
        box-shadow:inset 0 0 0 1px var(--pt-accent); }
      .pt-quote { display:flex; gap:12px; flex-wrap:wrap; padding:7px 9px; border-radius:var(--dsw-radius-sm, 8px);
        background:var(--dsw-alias-bg-layer-2, #f7f8fa); font-variant-numeric:tabular-nums;
        border:0.5px solid var(--dsw-alias-border-l4, rgba(45,49,66,.08)); }
      .pt-preview { display:flex; flex-direction:column; gap:1px; }
      /* The hint shares the quote line's metrics, so the strip keeps one height
         while the quote is still loading. */
      .pt-quote-hint { color:var(--dsw-alias-label-secondary, #49525f); }
      .pt-preview div { display:flex; justify-content:space-between; gap:12px; padding:2px 0; }
      /* Rolling digits: one fixed cell per character, one upward roll per change. */
      .pt-roll { display:inline-flex; align-items:center; height:1.5em; font-variant-numeric:tabular-nums; }
      .pt-reel { display:inline-block; height:1.5em; overflow:hidden; width:.62em; }
      .pt-strip { display:flex; flex-direction:column; transition:transform .24s cubic-bezier(.2,.8,.2,1); }
      .pt-strip > span { height:1.5em; line-height:1.5em; text-align:center; }
      .pt-reel-sep { display:inline-block; width:.42em; height:1.5em; line-height:1.5em; text-align:center; }
      .pt-preview-pane .pt-warn { color:var(--dsw-alias-state-warn-primary, #8a6410); display:block; }
      .pt-receipt { margin-top:8px; padding:7px 9px; font-size:12px; border-radius:var(--dsw-radius-xs, 4px);
        border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.16));
        background:var(--dsw-alias-bg-layer-2, #f7f8fa); font-variant-numeric:tabular-nums; }
      .pt-receipt[data-state="filled"] { border-color:var(--dsw-alias-state-success-primary, #2f6b47); }
      .pt-receipt[data-state="rejected"] { color:var(--dsw-alias-state-error-primary, #a33b2a);
        border-color:var(--dsw-alias-state-error-primary, #a33b2a); }
      .pt-card { border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.12));
        border-radius:var(--dsw-radius-sm, 8px); background:var(--dsw-alias-bg-layer-1, #fff); padding:10px; min-width:0; }
      .pt-card-title { font-size:11px; font-weight:500; letter-spacing:.04em;
        color:var(--dsw-alias-label-secondary, #49525f); margin-bottom:8px; }
      /* Main workspace: the K-line rail sets the row height, so the left column
         stretches to the same bottom edge instead of ending mid-air. The rail
         track is a variable so a drag can pin a px width while the container's
         own clamps stay in charge; the divider rides in the 10px gap. */
      .pt-workspace { --pt-rail: clamp(380px, 38%, 760px);
        display:grid; grid-template-columns:minmax(0, 1fr) var(--pt-rail);
        gap:10px; align-items:stretch; min-width:0; }
      /* 100% is the workspace, so the trading column is guaranteed its 570px
         reserve before the stored rail width is honoured. */
      .pt-workspace[data-rail-width] { --pt-rail: clamp(320px, var(--pt-rail-width), min(760px, calc(100% - 570px))); }
      /* The holdings board owns the full width; the K-line rail is not mounted on that tab. */
      .pt-workspace[data-board="true"] { display:flex; flex-direction:column; gap:8px; }
      .pt-workspace[data-board="true"] .pt-main { flex:1 1 auto; }
      .pt-main { display:flex; flex-direction:column; gap:10px; min-width:0; min-height:0;
        container:paper-main / inline-size; }
      .pt-tab-body { display:flex; flex-direction:column; gap:10px; flex:1 1 auto; min-height:0; }
      .pt-kline-rail { position:sticky; top:calc(12px + var(--dsh-frame-top-clearance, 0px)); align-self:start; min-width:0; }
      /* The divider sits in the grid gap, so it costs no layout width. The rail
         is positioned (sticky), which anchors the absolutely placed handle. */
      .pt-rail-handle { position:absolute; z-index:3; top:0; bottom:0; left:-10px; width:10px;
        cursor:col-resize; touch-action:none; }
      .pt-rail-handle::before { content:""; position:absolute; left:4px; top:0; bottom:0; width:1px;
        background:transparent; transition:background .12s; }
      .pt-rail-handle:hover::before, .pt-rail-handle[data-dragging="true"]::before { background:var(--pt-accent); }
      .pt-rail-handle:focus-visible { outline:2px solid var(--pt-accent); outline-offset:2px; }
      .pt-resizing, .pt-resizing * { cursor:col-resize !important; user-select:none !important; }
      .pt-rail-actions { display:flex; align-items:center; justify-content:flex-end; gap:6px; flex-wrap:wrap; }
      .pt-icon-btn { display:inline-flex; align-items:center; justify-content:center; width:26px; height:26px;
        padding:0; border:0.5px solid var(--paper-btn-line);
        border-radius:var(--dsw-radius-xs, 4px); background:transparent;
        color:var(--paper-btn-muted); cursor:pointer; transition:background-color .12s, border-color .12s, color .12s; }
      .pt-icon-btn:hover:not(:disabled) { border-color:var(--paper-btn-line-hover); background:var(--paper-btn-hover); color:var(--paper-btn-ink); }
      .pt-icon-btn:active:not(:disabled) { border-color:var(--paper-btn-line-active); background:var(--paper-btn-active); color:var(--paper-btn-ink); }
      .pt-icon-btn:disabled { opacity:.35; cursor:default; }
      /* Collapsed rail: a slim strip in wide layouts, a short bar once the panel
         stacks them; either way the rail stays one click away. */
      .pt-rail-collapsed { display:flex; align-items:flex-start; justify-content:center;
        min-height:32px; padding-top:8px; }
      .pt-rail-expand { display:flex; flex-direction:column; align-items:center; gap:6px; padding:4px 0;
        border:0; background:transparent; color:var(--paper-btn-muted); cursor:pointer; border-radius:var(--dsw-radius-xs, 4px);
        transition:background-color .12s, color .12s; }
      .pt-rail-expand:hover:not(:disabled) { color:var(--paper-btn-ink); background:var(--paper-btn-hover); }
      .pt-rail-expand-text { writing-mode:vertical-rl; font-size:11px; letter-spacing:.08em; }
      .pt-kline-card { display:flex; flex-direction:column; min-width:0; }
      .pt-kline-head { display:flex; align-items:flex-start; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:8px; }
      .pt-kline-title { min-width:0; }
      .pt-kline-body { height:clamp(420px, calc(100vh - 250px), 720px); min-height:0; overflow:hidden;
        border:0.5px solid var(--dsw-alias-border-l4, rgba(45,49,66,.08)); border-radius:var(--dsw-radius-sm, 8px);
        background:var(--dsw-alias-bg-layer-2, #f7f8fa); }
      /* Height presets: the rail body is the only vertical knob that also sizes
         the holdings book (the left column stretches to the rail), so it gets
         two explicit sizes next to the viewport-following default. */
      .pt-workspace[data-kline-height="tall"] .pt-kline-body { height:clamp(520px, calc(100vh - 170px), 820px); }
      .pt-workspace[data-kline-height="full"] .pt-kline-body { height:clamp(420px, calc(100vh - 120px), 1200px); }
      .pt-kline-slot, .pt-kline-body > div { width:100%; height:100%; min-height:0; }
      .pt-kline-body .pt-chart { height:100%; }
      .pt-kline-hint { margin-top:6px; font-size:11px; }
      /* Trade ticket: one form grid keeps every field and control on the same
         columns; the fee preview sits in the same card, not in a loose sibling. */
      .pt-trade { display:flex; flex-direction:column; gap:10px; flex:1 1 auto; min-height:0; }
      .pt-ticket-card { display:flex; flex-direction:column; gap:12px; flex:0 0 auto; }
      .pt-ticket { display:grid; grid-template-columns:minmax(0, 1fr) minmax(230px, 300px); gap:18px; align-items:start; }
      .pt-ticket-form { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr));
        gap:10px 12px; align-items:start; min-width:0; }
      .pt-span-2 { grid-column:1 / -1; }
      /* Direction and quantity read as one row of two halves at every
         breakpoint, so they never split into rows of their own. */
      .pt-field-pair { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr));
        gap:10px 12px; }
      .pt-field .pt-seg { width:100%; }
      .pt-field .pt-seg button { flex:1 1 0; }
      .pt-ticket-form .pt-input { height:30px; }
      .pt-contract-picker { position:relative; min-width:0; }
      .pt-contract-search-row { display:flex; gap:6px; align-items:center; min-width:0; }
      .pt-contract-search-row .pt-btn { flex:0 0 auto; white-space:nowrap; padding-left:8px; padding-right:8px; }
      .pt-contract-search-box { position:relative; flex:1 1 auto; min-width:0; display:flex; align-items:center; }
      .pt-contract-search-box .pt-input { width:100%; min-width:0; padding-right:28px; }
      .pt-contract-clear { position:absolute; right:5px; top:50%; transform:translateY(-50%);
        width:20px; height:20px; display:inline-flex; align-items:center; justify-content:center;
        border:0; background:none; color:var(--dsw-alias-label-secondary,#49525f); cursor:pointer;
        font-size:15px; line-height:1; border-radius:50%; padding:0; }
      .pt-contract-clear:hover:not(:disabled) { background:var(--paper-btn-hover); color:var(--paper-btn-ink); }
      .pt-contract-menu { position:absolute; z-index:35; top:calc(100% + 6px); left:0; right:0; max-height:300px; overflow:auto;
        padding:5px; border-radius:var(--dsw-radius-sm,8px);
        border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.18));
        background:var(--dsw-alias-bg-layer-1,#fff);
        box-shadow:0 10px 28px rgba(0,0,0,.14); }
      .pt-contract-menu-note, .pt-contract-menu-error { padding:5px 7px; font-size:11px; line-height:1.35; }
      .pt-contract-menu-error { color:var(--dsw-alias-state-error-primary,#c43838); }
      .pt-contract-menu-empty { padding:14px 7px; text-align:center; font-size:12px; color:var(--dsw-alias-label-secondary,#49525f); }
      .pt-contract-option { display:grid; grid-template-columns:minmax(0,1fr) auto; grid-template-areas:"name meta" "code meta";
        column-gap:10px; align-items:center; width:100%; box-sizing:border-box;
        border:0; background:none; color:inherit; font-family:inherit; text-align:left;
        padding:6px 8px; border-radius:var(--dsw-radius-xs,4px); cursor:pointer; }
      .pt-contract-option:hover:not([data-active="true"]), .pt-contract-option[data-highlight="true"]:not([data-active="true"]) { background:var(--paper-btn-hover); color:var(--paper-btn-ink); }
      .pt-contract-option[data-active="true"] { box-shadow:inset 0 0 0 1px var(--pt-accent); background:color-mix(in srgb, var(--pt-accent) 8%, transparent); }
      .pt-contract-option-name { grid-area:name; font-size:12px; font-weight:500; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .pt-contract-option-code { grid-area:code; font-size:11px; color:var(--dsw-alias-label-secondary,#49525f); font-variant-numeric:tabular-nums; white-space:nowrap; }
      .pt-contract-option-meta { grid-area:meta; font-size:11px; color:var(--dsw-alias-label-secondary,#49525f); white-space:nowrap; }
      .pt-contract-name { font-weight:500; white-space:nowrap; }
      .pt-contract-code { font-size:11px; color:var(--dsw-alias-label-secondary,#49525f); white-space:nowrap; font-variant-numeric:tabular-nums; }
      .pt-preview-pane { min-width:0; border-left:0.5px solid var(--dsw-alias-border-l4, rgba(45,49,66,.10));
        padding-left:18px; }
      .pt-ticket-foot { display:flex; flex-direction:column; gap:8px;
        border-top:0.5px solid var(--dsw-alias-border-l4, rgba(45,49,66,.10)); padding-top:10px; }
      .pt-ticket-submit { width:100%; justify-content:center; padding:8px 12px; font-size:13px; }
      .pt-ticket-submit-wrap { display:block; }
      /* A real blocker sits next to the cash line, not on a row of its own. */
      .pt-block-hint { font-size:12px; color:var(--dsw-alias-state-warn-primary, #8a6410); }
      .pt-ticket-meta { display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; }
      /* Always-present book under the ticket: holdings or pending orders, so the
         left column always closes at the K-line's bottom edge. */
      .pt-trade-book { display:flex; flex-direction:column; gap:8px; flex:1 1 auto; min-height:150px; }
      .pt-book-head { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
      .pt-book-scroll { flex:1 1 auto; min-height:0; overflow:auto; }
      .pt-book-empty { display:flex; align-items:center; justify-content:center; min-height:84px; }
      .pt-table-wrap { overflow-x:auto; min-width:0; }
      /* A book row loads its instrument into the ticket. */
      .pt-pick-row { cursor:pointer; }
      .pt-pick-row:hover { background:var(--dsw-alias-interactive-bg-hover, #eef1f5); }
      .pt-note-cell { display:inline-block; max-width:180px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; vertical-align:bottom; }
      .pt-table { width:100%; border-collapse:collapse; font-size:12px; min-width:0; }
      .pt-table th { text-align:left; font-weight:500; color:var(--dsw-alias-label-secondary, #49525f);
        font-size:11px; letter-spacing:.04em; padding:6px 7px;
        border-bottom:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.12)); white-space:nowrap; }
      .pt-table td { padding:6px 7px; border-bottom:0.5px solid var(--dsw-alias-border-l4, rgba(45,49,66,.08));
        font-variant-numeric:tabular-nums; white-space:nowrap; height:30px; }
      .pt-help-wrap { display:inline-flex; align-items:center; vertical-align:middle; }
      .pt-help { display:inline-flex; align-items:center; justify-content:center; width:13px; height:13px;
        margin-left:4px; border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.22)); border-radius:50%;
        color:var(--dsw-alias-label-tertiary, #8b93a1); font-size:10px; line-height:1; vertical-align:middle;
        cursor:help; user-select:none; }
      .pt-help:hover, .pt-help:focus { color:var(--pt-accent); border-color:var(--pt-accent); outline:none; }
      .pt-help-pop { position:fixed; z-index:2147483000; box-sizing:border-box;
        width:max-content; max-width:min(300px, calc(100vw - 24px)); padding:7px 9px;
        border-radius:6px; background:#1f2430; color:#fff;
        box-shadow:0 6px 20px rgba(0,0,0,.24); font-size:11px; font-weight:400;
        line-height:1.6; letter-spacing:0; white-space:normal; text-align:left;
        pointer-events:none; }
      /* Right-aligned numbers in a fixed slot keep both the decimal edge and
         the trailing hint mark still while digits grow, shrink or change sign.
         The header uses the same slot, so its mark lines up with the row mark. */
      .pt-pnl { display:inline-flex; align-items:center; white-space:nowrap; }
      .pt-pnl-value { display:inline-block; width:82px; text-align:right; font-variant-numeric:tabular-nums; }
      .pt-empty { color:var(--dsw-alias-label-secondary, #49525f); padding:12px 4px; }
      /* The panel can be translucent (a custom wallpaper shows through), so a
         10% tint alone left the text on the wallpaper. Give the banner its own
         surface and blur what is behind it. */
      .pt-error { display:flex; gap:10px; align-items:flex-start; justify-content:space-between;
        color:var(--dsw-alias-state-error-primary, #a33b2a);
        background:color-mix(in srgb, var(--dsw-alias-state-error-primary, #a33b2a) 12%, var(--dsw-alias-bg-layer-2, #f7f8fa));
        backdrop-filter:blur(10px);
        border-radius:var(--dsw-radius-xs, 4px); padding:7px 9px; }
      .pt-error-text { flex:1 1 auto; min-width:0; }
      .pt-error-close { flex:0 0 auto; border:0; background:none; padding:0 2px; cursor:pointer;
        color:inherit; font:inherit; font-size:14px; line-height:1.2; opacity:.7; }
      .pt-error-close:hover, .pt-error-close:focus-visible { opacity:1; background:var(--paper-btn-hover); border-radius:var(--dsw-radius-xs, 4px); }
      /* A notice floats over the same wallpaper; it gets the same surface. */
      .pt-notice { padding:6px 9px; border-radius:var(--dsw-radius-xs, 4px);
        background:var(--dsw-alias-bg-layer-2, #f7f8fa); backdrop-filter:blur(10px); }
      .pt-quote-error { flex:1 1 auto; min-width:0; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
        color:var(--dsw-alias-state-error-primary, #a33b2a); }
      .pt-note { color:var(--dsw-alias-label-secondary, #49525f); font-size:12px; }
      .pt-blocked { color:var(--dsw-alias-state-error-primary, #a33b2a);
        border:0.5px solid var(--dsw-alias-state-error-primary, #a33b2a);
        border-radius:var(--dsw-radius-xs, 4px); padding:7px 9px;
        display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
      .pt-blocked-text { display:flex; flex-direction:column; gap:2px; min-width:0; flex:1 1 320px; }
      .pt-blocked-detail { font-size:11px; line-height:1.4; font-variant-numeric:tabular-nums;
        overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
      .pt-blocked-hint { font-size:11px; line-height:1.4; color:var(--dsw-alias-label-secondary, #49525f); }
      .pt-chart { width:100%; height:120px; display:block; }
      .pt-chart-wrap { border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.12));
        border-radius:var(--dsw-radius-sm, 8px); padding:8px; }
      /* Futures: the element rail is narrower than the K-line rail, and the
         risk figure turns amber before the account reaches the liquidation line. */
      .pt-workspace-futures { --pt-rail: clamp(260px, 30%, 400px); }
      .pt-workspace-futures[data-rail-width] { --pt-rail: clamp(240px, var(--pt-rail-width), min(400px, calc(100% - 570px))); }
      /* A stored width survives a collapse (it comes back on expand), so the
         collapsed track has to win the cascade regardless of the drag rule. */
      .pt-workspace[data-rail-collapsed], .pt-workspace-futures[data-rail-collapsed] { --pt-rail: 32px; }
      .pt-futures-rail { position:sticky; top:calc(12px + var(--dsh-frame-top-clearance, 0px)); align-self:start; min-width:0; }
      .pt-card-head { display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px; }
      .pt-risk-high { color:var(--dsw-alias-state-warn-primary, #8a6410); }
      /* Breakpoints follow the panel's own width, not the window's: the centre
         column also yields to the sidebar and the right pane, so a wide screen
         can still leave a narrow trading surface. */
      @container paper-main (max-width: 640px) {
        .pt-ticket { grid-template-columns:minmax(0, 1fr); }
        .pt-preview-pane { border-left:0; border-top:0.5px solid var(--dsw-alias-border-l4, rgba(45,49,66,.10));
          padding-left:0; padding-top:12px; }
      }
      @container paper-main (max-width: 460px) { .pt-ticket-form { grid-template-columns:minmax(0, 1fr); } }
      @container paper-panel (max-width: 1100px) {
        .pt-workspace, .pt-workspace-futures { grid-template-columns:minmax(0, 1fr); }
        .pt-kline-rail { position:static; order:-1; }
        .pt-futures-rail { position:static; order:-1; }
        /* Stacked rows own the full width, so a width drag has nothing to do. */
        .pt-rail-handle { display:none; }
        .pt-rail-collapsed { align-items:center; padding:6px 10px; }
        .pt-rail-expand { flex-direction:row; width:100%; justify-content:center; }
        .pt-rail-expand-text { writing-mode:horizontal-tb; }
        .pt-kline-body { height:360px; }
        .pt-workspace[data-kline-height="tall"] .pt-kline-body { height:520px; }
        .pt-workspace[data-kline-height="full"] .pt-kline-body { height:clamp(360px, calc(100vh - 160px), 900px); }
      }
      @container paper-panel (max-width: 760px) {
        .pt-stats { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); }
        .pt-stat:nth-child(2n) { border-right:0; }
        .pt-stat:nth-child(-n+2) { border-bottom:0.5px solid var(--dsw-alias-border-l4, rgba(45,49,66,.10)); }
        .pt-chart { height:96px; }
      }
      @container paper-panel (max-width: 520px) {
        .pt-inner { padding-left:12px; padding-right:12px; padding-bottom:max(20px, var(--pt-tail, 0px)); }
        .pt-source-card { width:280px; max-width:calc(100vw - 40px); }
        .pt-stat-value { font-size:15px; }
        .pt-tabs { overflow-x:auto; }
        .pt-tab { flex:0 0 auto; }
      }
      /* ---- multi-account picker ---- */
      .pt-account { position:relative; display:inline-flex; }
      .pt-account-btn { display:inline-flex; align-items:baseline; gap:6px; max-width:280px;
        border:0.5px solid var(--paper-btn-line);
        background:transparent; color:var(--paper-btn-ink);
        border-radius:var(--dsw-radius-xs,4px); padding:5px 9px; cursor:pointer;
        font-size:12px; font-family:inherit; transition:background-color .12s, border-color .12s, color .12s; }
      .pt-account-btn:hover:not([disabled]):not([data-active="true"]) { border-color:var(--paper-btn-line-hover); background:var(--paper-btn-hover); }
      .pt-account-btn:active:not([disabled]):not([data-active="true"]) { border-color:var(--paper-btn-line-active); background:var(--paper-btn-active); }
      .pt-account-btn:disabled { opacity:.35; cursor:default; }
      .pt-account-btn[data-active="true"] { border-color:var(--pt-accent); background:var(--pt-accent-soft); }
      .pt-account-name { font-weight:500; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .pt-account-note { color:var(--dsw-alias-label-secondary,#49525f); font-size:11px;
        white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:130px; }
      .pt-account-caret { color:var(--dsw-alias-label-secondary,#49525f); font-size:10px; }
      .pt-account-flag { font-size:10px; color:var(--dsw-alias-state-warn-primary,#8a6410); }
      .pt-account-menu { position:absolute; z-index:40; top:calc(100% + 4px); left:0; min-width:232px;
        padding:5px; border-radius:var(--dsw-radius-sm,8px);
        border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.18));
        background:var(--dsw-alias-bg-layer-1,#fff);
        box-shadow:0 10px 28px rgba(0,0,0,.14); }
      .pt-account-list { max-height:280px; overflow:auto; }
      .pt-account-item { display:flex; flex-direction:column; align-items:flex-start; gap:1px; width:100%;
        border:0; background:none; color:inherit; font-family:inherit; text-align:left;
        padding:5px 7px; border-radius:var(--dsw-radius-xs,4px); cursor:pointer; font-size:12px; }
      .pt-account-item:hover:not([data-active="true"]) { background:var(--paper-btn-hover); color:var(--paper-btn-ink); }
      .pt-account-item[data-active="true"] { background:var(--pt-accent-soft); }
      /* Archived rows are read-only labels plus one explicit restore button. */
      .pt-account-row { display:flex; align-items:center; justify-content:space-between; gap:8px;
        padding:4px 7px; border-radius:var(--dsw-radius-xs,4px); font-size:12px;
        color:var(--dsw-alias-label-secondary,#49525f); }
      .pt-account-row-name { max-width:158px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
      .pt-account-restore { flex:0 0 auto; border:0.5px solid var(--paper-btn-line);
        background:transparent; color:var(--paper-btn-muted); font-family:inherit; font-size:11px; padding:1px 7px;
        border-radius:var(--dsw-radius-xs,4px); cursor:pointer; transition:background-color .12s, border-color .12s, color .12s; }
      .pt-account-restore:hover:not(:disabled) { border-color:var(--paper-btn-line-hover); background:var(--paper-btn-hover); color:var(--paper-btn-ink); }
      .pt-account-restore:disabled { opacity:.35; cursor:default; }
      .pt-account-sep { height:0.5px; margin:5px 4px; background:var(--dsw-alias-border-l4, rgba(45,49,66,.12)); }
      .pt-account-action { display:block; width:100%; text-align:left; border:0; background:none; color:inherit;
        font-family:inherit; font-size:12px; padding:5px 7px; border-radius:var(--dsw-radius-xs,4px); cursor:pointer; }
      .pt-account-action:hover { background:var(--paper-btn-hover); color:var(--paper-btn-ink); }
      /* ---- account notes ---- */
      .pt-notes { display:flex; flex-direction:column; gap:8px; min-width:0; }
      .pt-notes-head { display:flex; gap:10px; align-items:baseline; justify-content:space-between; flex-wrap:wrap; }
      .pt-notes-title { font-size:12px; font-weight:500; }
      .pt-notes-meta { font-size:11px; color:var(--dsw-alias-label-secondary,#49525f); }
      .pt-notes-input { width:100%; min-height:440px; resize:vertical; box-sizing:border-box;
        padding:10px 12px; font-family:inherit; font-size:13px; line-height:1.7; color:inherit;
        background:var(--dsw-alias-bg-layer-2,#f7f8fa);
        border:0.5px solid var(--dsw-alias-border-l2, rgba(45,49,66,.18));
        border-radius:var(--dsw-radius-sm,8px); }
      .pt-notes-input:focus { outline:none; border-color:var(--pt-accent); }
      /* ---- comparison page ---- */
      .pt-compare { display:flex; flex-direction:column; gap:10px; min-width:0; }
      .pt-compare-scroll { overflow-x:auto; min-width:0; }
      .pt-compare-legend { display:flex; flex-wrap:wrap; gap:10px; font-size:11px;
        color:var(--dsw-alias-label-secondary,#49525f); }
      .pt-compare-legend i { display:inline-block; width:8px; height:8px; border-radius:2px; margin-right:5px; }
      .pt-compare-table { width:100%; border-collapse:collapse; font-variant-numeric:tabular-nums; }
      .pt-compare-table th { font-size:11px; font-weight:400; color:var(--dsw-alias-label-secondary,#49525f);
        text-align:right; padding:0 8px 6px; white-space:nowrap; }
      .pt-compare-table th:first-child, .pt-compare-table td:first-child { text-align:left; }
      .pt-compare-table td { padding:6px 8px; border-top:0.5px solid var(--dsw-alias-border-l4, rgba(45,49,66,.10));
        text-align:right; white-space:nowrap; font-size:12px; }
      .pt-compare-table tr[data-lead="true"] td { background:var(--pt-accent-soft); }
      .pt-compare-table th.pt-sortable { cursor:pointer; user-select:none; }
      .pt-compare-table th.pt-sortable:hover { color:var(--paper-action-on-surface); }
      .pt-compare-table th[data-sorted="true"] { color:var(--paper-action-on-surface); }
      .pt-compare .pt-chart { height:200px; }
      @container paper-panel (max-width: 760px) { .pt-compare .pt-chart { height:150px; } }
      .pt-compare-name { display:flex; flex-direction:column; gap:1px; text-align:left; }
      .pt-compare-note { font-size:11px; color:var(--dsw-alias-label-secondary,#49525f); }
      @container paper-panel (max-width: 760px) {
        .pt-compare-table th:nth-child(8), .pt-compare-table td:nth-child(8) { display:none; }
      }
      .pt-root button:focus-visible, .pt-root input:focus-visible,
      .pt-root .pt-seg button:focus-visible, .pt-root .pt-tab:focus-visible {
        outline:2px solid var(--paper-action-on-surface); outline-offset:2px; }
    `
