# Paper Trading: dsh-fft-paper-trading

[中文](https://github.com/gigaflw/dsh-fft-paper-trading/blob/main/README.md) | English

[![npm](https://img.shields.io/npm/v/@dsh-ft/dsh-fft-paper-trading)](https://www.npmjs.com/package/@dsh-ft/dsh-fft-paper-trading)
[![license](https://img.shields.io/npm/l/@dsh-ft/dsh-fft-paper-trading)](LICENSE)

Open an A-share, exchange-traded fund or commodity futures account in DeepSeek Harness without opening a brokerage account, with a built-in free data source

![Trade page: fill in symbol, side and quantity, and the cost and post-trade cash are computed as you type; the K-line chart stays on the right](assets/screenshots/trade.jpg)

> DSH ≥ 0.2.0-rc.2 · quotes, trading calendar and K-line built in · ledger stored locally

## What it looks like

*Review page: period statistics, equity curve, fills, end-of-day report and cash flows.*

![Review page](assets/screenshots/review.jpg)

*Futures page: open long / open short / close long / close short, with contract terms, margin and risk ratio on one screen.*

![Futures page](assets/screenshots/futures.jpg)

Questions, feature requests, or just want to hear about new releases? Scan the WeChat group QR code (the code is refreshed whenever the group changes):

<img src="https://raw.githubusercontent.com/FTShare-Lab/dsh-plugin-fft-bundle/dev/assets/community-wechat-20261228.png" width="200" alt="Scan to join the WeChat group">

## Features

- **Everything is priced before you place the order**: type a symbol, side and quantity, and the estimated fill price, commission, stamp duty, transfer fee, post-trade cash and maximum affordable quantity all refresh together — there is no separate quote lookup or preview step.
- **Read the portfolio first, then trade**: stock accounts open on the **Holdings Analysis** tab, whose header keeps only three neutral figures — total assets, available cash and invested ratio. The left rail keeps only the holdings list plus a cash row and, when present, a separate receivable-dividend row, ordered by current weight, with quantity / sellable, cost / last price, market value, weight, holding days and dividend-inclusive P&L / return. All three starter charts live on the right rail: NAV curve, contribution waterfall, and trading calendar.
- **Nine charts, each placed left, right or hidden**: the right-rail **Open chart library** shows a drawn concept thumbnail and a short factual caption for NAV curve, contribution waterfall, trading calendar, holdings treemap, daily-return histogram, decision-point NAV, decision-batch timeline, holdings weight drift and holdings correlation heatmap, and assigns each to either rail or hidden. Cards move with explicit ↑ ↓ / move / hide buttons (no drag-and-drop). The divider can be dragged and double-clicked back to 6:4; placements and ratio are remembered per account. Hover or keyboard-focus popovers break down dividend-inclusive P&L, daily returns and drawdown context, trade batches and notes, and day-by-day weights. The trading calendar covers the latest 17 weeks, with dates before the ledger starts shown as grey no-record cells.
- **Multiple accounts for both stocks and futures**: the first time you open the panel, a default account is created for each; add as many independent stock or futures accounts as you need (each with its own ledger, starting cash and review), while futures additionally trade in lots, reserve margin, allow same-day (T+0) closing and settle at end of day.
- **One ledger shared with the AI**: say “buy 200 shares of 000001 at market” or “review my trades this week” in the conversation and the model calls the ordering and review tools directly; with several accounts the model names one through the `account` argument, and an omitted argument means the default account.
- **Order straight from the K-line (stocks)**: the trade, basket and market tabs keep the full K-line chart on the right; pick a symbol on the chart and its code is carried over to the trade page. The holdings-analysis tab instead uses the full width for the board. The quotes page lets you page through sectors and add the symbols you follow to the shortlist.
- **Build stock positions in bulk by weight**: import a `code,weight` CSV, set a budget, and buy up to 20 symbols in one batch; check shares, fees and remaining cash before submitting the whole batch.
- **Stock reviews that reconcile**: equity curve, maximum drawdown, fill statistics, end-of-day report and cash flows, with returns already excluding deposits and withdrawals. Futures review provides the equity curve, maximum drawdown, realized P&L, per-product statistics and cash flows; fill details and end-of-day reports are still to come.
- **Run stock strategies apart and compare them together**: create accounts from the header picker, rename or archive them at will (an archived account stops trading but keeps its ledger, and can be restored), and keep a free-form notes page per stock account (auto-saved, out of reach of the model); the comparison tab overlays every stock account’s equity curve normalised to 100, ranked by return, with drawdown and fill counts. Futures accounts also support multiple independent ledgers, but the notes and comparison tabs are currently stock-only.
- **Practice without an API key**: the free tier quotes at the latest daily close; configure an FtShare key to switch to real-time quotes.
- **The ledger stays local**: the event ledger is a file on this machine and is restored automatically after a DSH restart; the account is backed up before a reset.

## Install

```sh
dsh plugin add @dsh-ft/dsh-fft-paper-trading
```

Requires DSH `>= 0.2.0-rc.2`. The plugin ships FtShare quotes, the trading calendar and the K-line view, so no separate data plugin is needed.

- The full K-line view needs Python 3.10+ on this machine and prepares its runtime over the network on first launch; a failed preparation does not affect ordering, positions or review.
- **Do not** install it alongside `@dsh-ft/dsh-fft-bundle` or any other entry package that ships the FtShare data service: the data service row would be duplicated, and the related entries in the plugin manager could no longer be toggled separately.

## Get started in three steps

1. Open “Paper Trading” in the sidebar and the accounts are created automatically: 1,000,000 CNY of simulated cash for stocks and 1,000,000 CNY for futures. Use “Funds” in the account header to deposit or withdraw at any time.
2. Start on the default **Holdings Analysis** tab to check positions, dividend-inclusive P&L and the portfolio curve; use **Open chart library** on the right rail to add or remove charts.
3. To trade, open **Trade**, enter a symbol (such as `000001`), choose side, quantity and market or limit, then confirm the preview and submit. A limit order that does not cross rests as a pending order and can be canceled under “Orders”. The **Positions** tab keeps its sell-from-book shortcut, and **Review** shows equity, drawdown and fills. You can reset the account at any time and pick the starting cash (a backup is taken first).

In the conversation, you can simply say:

- “What is 600519 trading at right now?”
- “Buy 200 shares of 000001 at market, with the note: testing T+1”
- “Review my stock trades this week”

## Market data and API keys

Market data comes from FtShare in two tiers:

- **API key configured**: real-time quotes.
- **No API key**: the free tier. Quotes use the latest close — during the session that is the previous trading day's close — and minute bars and the real-time endpoints are unavailable. The anonymous quota is limited: once it runs out, quotes pause. You can keep trading with a hand-entered reference price, and quotes resume automatically when the quota recovers (about 24 hours, rolling).

Configure the API key in DSH under “Settings → Financial Terminal”; request one at [the FtShare website](https://ftai.chat/?utm_source=dsh-fft&utm_medium=AI&utm_campaign=dsh).

The panel header shows the data-source state (live / free / unavailable / invalid); when quotes are unavailable it says why and offers “Get API key” or “Retry”. When the trading calendar degrades to “Monday to Friday”, the panel flags it (holidays then count as trading days, and T+1, pending-order expiry and settlement are estimated on business days).

## Simulation rules and scope

- **Stocks**: a market order fills once at the latest price, with no partial fills; a limit order rests only if it does not cross and is valid for the day. Price limits, trading halts, T+1 sellable quantity and commission / stamp duty / transfer fee are simulated per A-share rules; when quotes are missing you can order with a reference price. Orders placed outside continuous trading are accepted and queued: they fill at the next session's price.
- **Cash interest**: idle cash can carry an annual rate (0 by default, i.e. off); for now it can only be set when creating or resetting an account through `paper_stock_account` in chat, as the panel has no field for it. It accrues per calendar day at the close, so Friday to Monday counts three days, and shows up in the review line for income.
- **Exchange-traded funds**: ETFs, LOFs and closed-end funds (including REITs) trade by share in 100-share lots like stocks; no stamp duty and no transfer fee; bond / money-market / cross-border / gold ETFs are T+0, stock ETFs stay T+1. Cash distributions are booked to cash; money-market funds accrue daily income from their adjusted NAV growth.
- **Futures**: commodity futures only (SHFE / INE / DCE / CZCE / GFEX), and orders are accepted only during the day session (09:00–11:30, 13:30–15:00). Positions settle at the closing price at 15:30 and go through the risk check. Night sessions, index and treasury futures, delivery and rollover are out of scope for this release.
- **Futures panel limits**: there are currently five tabs — holdings analysis / trade / positions / orders / review. The contract picker opens when clicked and searches as you type by code, product or Chinese name (about 220ms debounce); click outside, press Escape or pick a contract to close it, and use the arrow keys plus Enter to select. It needs the contract index to be available. There is no separate market page, contract browser, shortlist, recent list, K-line, batch import, notes or account comparison for futures yet. Futures positions and the bottom positions book show the Chinese contract name, symbol and market value (last price × multiplier × lots), with a dash when no last price is available.
- **Holdings board scope**: the holdings list and charts refresh only when the analysis tab opens or is returned to, or on manual refresh inside that tab — trades and polls on other tabs never request the board, and a board failure does not block trading or review. Daily returns, drawdown and attribution use ledger closes plus current valuation. The benchmark is the real daily close of the CSI 300 ETF (510300.SH); when unavailable the portfolio curve is shown alone with a notice. Correlation needs at least two current holdings and 20 common trading days per pair; insufficient history shows progress instead of invented values. The daily-return histogram and weight drift likewise draw only recorded snapshots. Futures accounts have their own **Holdings Analysis** board. By default the right rail shows equity / drawdown / risk ratio, long-short and net exposure, per-contract contribution waterfall, and the return & trading calendar (the last two share the stock board's drawing style). The library also contains a risk gauge, margin treemap, leverage bubbles, decision-batch timeline, term structure, and price / volume / open-interest charts. Term structure and flow charts use v1 futures daily K history; when unavailable they show a notice without affecting ledger charts.
- **Scope**: no live trading, no margin trading or securities lending, no options, no Hong Kong / US stocks, and no strategy backtesting.

## Data and privacy

- The ledgers live under `paper-trading/` in the local DSH data directory (default `~/.dsh`), one ledger per stock or futures account; nothing is uploaded to any server.
- Resetting an account backs it up to `backups/` in the same directory first; when the account is locked by a fault, the panel shows the ledger path so you can export it and investigate.
- For simulation and research only, with no live trading; this is not investment advice.

## Feedback

To report a bug or request a feature, use GitHub Issues (the “Feedback” button in the panel header is the same entry point):

- [Report a bug](https://github.com/gigaflw/dsh-fft-paper-trading/issues/new?template=bug_report.yml)
- [Request a feature](https://github.com/gigaflw/dsh-fft-paper-trading/issues/new?template=feature_request.yml)

Before pasting logs, remove the API key, account data and ledger path. For usage questions about quote quota, keys and the trading calendar, see “Market data and API keys” above.

This project is open source under the [MIT](LICENSE) license. See [CHANGELOG.md](CHANGELOG.md) for changes.
