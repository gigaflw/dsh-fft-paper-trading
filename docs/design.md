# 模拟盘子插件架构

> 状态：能力现状以 §3 能力表为准，版本变更见 [CHANGELOG.md](../CHANGELOG.md)；账本与并发语义见 §6、§9，宿主撮合调度见 §19.7，推迟项见 §19.11；K 线视图由 dsh_kline 的 slot 提供，未安装时回退内置简图，见 §19.12。
> 本文写架构、模块边界、账本与扩展方式；v0.1 的范围与验收见 [mvp.md](mvp.md)。
> 配图：图 1–3 见文内。
> 目标包：`@dsh-ft/dsh-fft-paper-trading`

## 1 目标与产品边界

**目标**

- 在 DSH 内提供 A 股模拟交易工作台：行情、预览、下单、撤单、持仓、复盘。
- 人和模型共用同一套账本：界面操作与 Agent 工具写入同一个 `PaperService`。
- 账本确定、可审计、可重放；重启不丢状态；异常时失败关闭。

**产品非目标（长期不做）**

- 实盘、券商接入、融资融券、期权、港股美股（期货模拟盘已按 MVP 纳入，见 §20）。
- 策略引擎、因子库、回测平台（本插件只做「模拟执行 + 复盘」，不抢投研舱的活）。
- 多币种、分红送转、除权除息（公司行为只记录假设，不自动处理）。
- 实时行情推送与盘口深度（按需拉取，不建推送通道）。

## 2 与竞品的关系

| 来源 | 借什么 | 落到哪里 |
| --- | --- | --- |
| TradingView | 交易页布局、K 线与交易标记 | 交易页；K 线由 dsh_kline slot 提供（§19.12），交易标记未做 |
| IG demo | 下单前预览、受理与成交分离 | `order/preview`、订单 `pending` + `tick` |
| openctp | 稳定契约、撮合模式可配、环境分层 | `contract.ts`、`matching.ts`、service 边界 |
| 璇玑 | 事件账本、对账、幂等、失败关闭 | `core/ledger`、`core/replay`、启动校验 |
| 牛牛1号 | 账户卡、收益曲线、交易日历、空态 | 账户头、复盘页、各表空态 |

## 3 已落地能力与后续阶段

| 能力 | 说明 | 已落地 | 后续 |
| --- | --- | --- | --- |
| 左侧栏面板 | `sidebar.panellist` 图标 + `main` 面板 | ● | |
| 交易 / 持仓 / 订单 / 复盘 | 四个核心页签 | ● | |
| 事件账本 + 重放 + 对账 | JSONL，失败关闭 | ● | |
| 按需 tick + 市价/限价 | 简化撮合，全量成交 | ● | |
| Agent 工具 | 15 个：股票 7 个 `paper_stock_*`、期货 7 个 `paper_futures_*`、账本 1 个 `paper_ledger`，见 §10.1 | ● | |
| 权益曲线 / 复盘统计 | 纯 SVG + 日终快照 | ● | |
| 交易时段 / 日切 / 收盘开盘快照 | 见 §19.2–19.3 | ● | |
| 行情时间语义 | `marketTs` + `fetchedAt`，见 §19.3 | ● | |
| 搜索 / 备选 / 列表 / 分时 / K 线 | FTShare 数据源，K 线走 dsh_kline slot，见 §19.4、§19.12 | ● | |
| 涨跌停 / 停牌 | 见 §19.5 | ● | |
| 日终 / 隔夜 / 回合 / 资金流水 | 从事件推导，见 §19.6 | ● | |
| 出入金 | `cash.deposit` / `cash.withdraw`，见 §6.4 | ● | |
| 商品期货 / 批量 | 独立账本与工具，见 §20 | ● | |
| 设置页 | 只读 `settings/get` | ○ | 未做，见 §14.3 |
| 工具卡 | 预览 / 委托 / 账户 / 复盘卡 | ○ | 未做，见 §14.2 |
| 止损 / 条件单 / 保证金 / 卖空 / 强平 | 现金账户；两融是产品范围变更 | ○ | 另议 |
| 多账户（股票多本账 + 账户下拉 + 对比页） | 见 §21 | ● | |
| 通知 / 导入导出 | 扩展能力 | ○ | 未做 |

## 4 总体架构

![图 1 · 模块分层与依赖](figures/fig-1.png)

两个 Cordis 实例、三个平面：

| 平面 | 位置 | 职责 |
| --- | --- | --- |
| 浏览器半 | 宿主 Web UI | 左侧栏面板、四个页签、RPC 调用；不 import 宿主模块、不读文件 |
| 宿主半 | Node 进程 | RPC 路由、应用服务、领域内核、事件账本、行情适配 |
| Agent 半 | 同进程 | 注册 `paper_stock_*` / `paper_futures_*` / `paper_ledger` 工具，调用同一个应用服务 |

**技术选择**

- 独立子包 `@dsh-ft/dsh-fft-paper-trading`，一行宿主入口 + 浏览器半。
- 宿主 `tsc` 到 `lib/`（构建产物，不入库）；浏览器半是手写单文件 JS，构建时原样复制为 `lib/client.js`，带 `window.__ModuleLoader__.load` banner。
- 依赖：`ftshareData`（可选行情）、`tools`（Agent 工具）、`connection`（RPC 路由）、`slots`（UI 位置）。
- 存储：`$DSH_HOME/paper-trading/` 的 JSONL 事件文件，不引数据库。
- 图表：自绘 SVG，不引图表库。

**依赖方向（硬约束）**

```
client(panel) ──HTTP──▶ route ──▶ service ──▶ core
                                    │  │
                                    │  └──▶ MarketDataPort ◀── FTShare adapter
                                    └─────▶ AccountStore   ◀── JSONL repo
agent(tools) ──────────────────────▶ service
core    不 import store / data / service / cordis / fs
store   只 import core 的类型、事件应用与账本校验（不 import service）
data    只 import contract 的类型
service 只 import core 与两个端口，不 import fs / cordis
entry   负责装配与适配器切换；route / tools / data 三条 attach 互不阻塞
client  不 import 宿主任何模块，只走自己的 RPC 路由
```

**装配方式**（`src/index.ts`）

1. 先建 `AccountRepo`（JSONL）与 `PaperService`；行情端口先指向 `UnavailableMarketData`。
2. `ctx.inject(['ftshareData'])` 出现时把端口换成 `FtshareMarketData`，消失时换回不可用实现。
3. `ctx.inject(['connection'])` 与 `ctx.inject(['tools'])` 各自挂路由与工具。
4. 因此没有行情服务时，账户、持仓、订单、复盘、重置仍可用；报价与 tick 以四态失败返回，不会拖垮整行。

## 5 模块拆分

### 5.1 目录（实际结构）

```
dsh-fft-paper-trading/       # 仓库根即包根
  package.json               # exports: . / ./client / ./contract
  cordis.patch.yml           # 一行业务行
  tsconfig.json
  src/
    index.ts                 # 宿主入口：装配 service、切换行情适配器、挂 route / tools
    contract.ts              # 跨平面类型、常量、错误码（无运行时依赖）
    core/                    # 纯领域，禁止 IO
      types.ts               # 状态与事件类型
      money.ts               # 金额（整数分）与价格取整
      fees.ts                # 佣金 / 印花税 / 过户费
      calendar.ts            # 交易日（Asia/Shanghai，工作日兜底）
      matching.ts            # 市价/限价成交判定（M2：last 价、全量）
      risk.ts                # 下单前硬校验与价格估计
      settings.ts            # 持久化配置的规范化（缺失字段回退默认）
      ledger.ts              # 事件应用与账本不变量
      replay.ts              # 事件 → 状态
      engine.ts              # 命令 → 事件（纯函数）
      views.ts               # 状态 → 视图、预览、复盘统计
    data/
      market-data-port.ts    # 行情端口 + 四态结果
      ftshare-market-data.ts # FTShare 适配（唯一知道接口名的地方）
      unavailable-market-data.ts # 没有行情服务时的兜底端口
    store/
      port.ts                # AccountStore 端口
      paths.ts               # $DSH_HOME 解析与目录
      event-store.ts         # JSONL 追加、fsync、原子替换、读取、坏行隔离、备份
      repo.ts                # 载入 → 去重/重放 → 状态；事务写入；对账；导出
    service/
      paper-service.ts       # 编排：预览/下单/撤单/tick/查询/重置/导出
      scheduler.ts           # 宿主撮合调度器（可注入时钟，随 fiber 释放）
      rpc.ts                 # endpoint 表与 payload 校验
      route.ts               # connection.fetch 路由注册
      errors.ts              # PaperError（错误码 + HTTP 状态）
    agent/
      tools.ts               # 7 个 paper_stock_* 工具定义
      format.ts              # 结果转模型可读摘要
    client/
      index.js               # ModuleLoader 入口 + 面板 + 页签 + 样式（单文件）
  scripts/                   # build-client / mirror-public / pack-npm / release-notes / sync-profile / upload
  tests/                     # 用例见 §15
```

### 5.2 模块职责与边界

| 模块 | 职责 | 输入 → 输出 | 禁止 | 主要测试 |
| --- | --- | --- | --- | --- |
| `core/money` | 金额用整数分；价格按 0.01 取整 | 数字 → 整数/价格 | 浮点累计、IO | 舍入边界 |
| `core/fees` | 佣金、印花税、过户费 | 金额、方向、配置 → 费用明细 | 读写账户 | 最低佣金、卖出税 |
| `core/calendar` | 交易日、T+1 解锁 | 时间戳 → 交易日 | 网络调用 | 周末 |
| `core/matching` | 市价/限价是否成交、成交价 | 订单、报价 → 成交判定 | 读账本、读文件 | last 价、穿越、无 TTL |
| `core/risk` | 现金、可卖、手数、金额上限、blocked | 状态 + 订单 → 通过/拒绝码 | 网络、日志 | 各类拒绝路径 |
| `core/settings` | 持久化配置合并 `DEFAULT_SETTINGS`，拒绝缺字段/非有限值 | 旧 payload → 完整配置 | 读写账本 | 账本版本升级 |
| `core/ledger` | 事件类型与不变量 | 状态、事件 → 校验结果 | 持久化 | 现金/数量不变量 |
| `core/replay` | 事件序列 → 状态 | 事件数组 → 状态 | IO、时间 | 幂等、坏序 |
| `core/engine` | 应用命令，产出事件 | 状态 + 命令 → `{events, state}` | IO、随机数 | 全场景 |
| `core/views` | 状态 → 账户/订单/预览/复盘视图 | 状态 → 视图 | 读写文件 | 预览、回撤 |
| `store/port` | 持久化端口的唯一声明 | — | 业务规则 | — |
| `store/repo` | 载入、去重/重放、版本迁移、事务写入、原子替换、对账、价格缓存、快照/恢复、导出 | 事件 / 构建函数 → 状态 | 业务规则、创建结算事件 | 坏尾行、并发、修复 |
| `data/port` | 行情端口的唯一声明与四态结果 | — | 账本 | — |
| `data/ftshare` | FTShare 接口映射、代码规范化、四态归一 | 代码列表 → 报价/日 K | 账本 | mock 端口 |
| `service` | 编排、校验、串行、错误映射、重置命令 | RPC/工具入参 → 视图 | 直接算撮合、直接读写文件 | 集成 |
| `service/scheduler` | 宿主侧周期 tick，非重叠、可注入定时器 | 间隔 + tick → 周期调用 | 业务规则、读写账本 | 假时钟周期调用 |
| `service/rpc` | endpoint 白名单、payload 校验 | HTTP → service | 业务逻辑 | 校验失败 |
| `agent/tools` | 工具 schema、摘要、错误转文字 | 模型入参 → service | 直接写文件 | 摘要格式 |
| `client` | 面板、页签、RPC 调用、纯 SVG 图 | RPC → UI | 直接算账、直接取行情 | 入口与样式 |

### 5.3 关键接口

```ts
// data/market-data-port.ts —— 行情只暴露这两件事，失败也走返回值
interface MarketDataPort {
  quotes(symbols: string[]): Promise<QuoteResult>   // { state, quotes, notice? }
  dailyBars(symbol: string, limit: number): Promise<BarsResult>
}

// store/port.ts —— service 只见端口，不见 JSONL
interface AccountStore {
  current(): Promise<AccountState>
  /** 在写队列内用最新状态构建事件并原子追加；并发读不会重复生成日界事件。 */
  transact<T>(build: (state: AccountState) => Transaction<T> | Promise<Transaction<T>>): Promise<TransactionOutcome<T>>
  append(events: readonly LedgerEvent[]): Promise<AccountState>   // 仍强制 seq 连续
  replace(events: readonly LedgerEvent[]): Promise<AccountState>  // 原子替换（重置/压缩）
  markPrices(quotes: readonly Quote[]): Promise<AccountState>     // 非账本事件
  backup(label: string): Promise<boolean>                         // 破坏性操作前备份
  readLedger(): Promise<{ path: string; content: string | null }> // 只读导出
}

// service/paper-service.ts —— 两个传输层共用这一组方法
interface PaperService {
  account(): Promise<AccountView>
  preview(draft: OrderDraft): Promise<PreviewView>
  place(draft: OrderDraft, requestId?: string): Promise<OrderView>
  cancel(orderId: string): Promise<OrderView>
  tick(): Promise<TickView>
  orders(): Promise<OrderView[]>
  trades(): Promise<FillView[]>
  review(period?: '7d' | '30d' | 'all'): Promise<ReviewView>
  quote(symbols: string[]): Promise<QuoteResult>
  bars(symbol: string, limit?: number): Promise<BarsResult>
  settingsView(): Promise<PaperSettings>
  reset(confirm: boolean): Promise<AccountView>
  deposit(amount: number): Promise<AccountView>      // amount 为元，落账转分
  withdraw(amount: number): Promise<AccountView>
  cashFlow(): Promise<CashFlowEntry[]>
  exportLedger(): Promise<LedgerExport>
}
```

RPC：`account/deposit`、`account/withdraw`；期货对应 `futures/account/deposit`、`futures/account/withdraw`、`futures/cash/flow`。

不变量：`core` 不知道端口；`service` 不知道 JSONL；`route` / `agent` 不知道业务规则；`client` 不知道文件与行情接口。

## 6 领域模型与事件账本

### 6.1 状态

```ts
interface AccountState {
  accountId: string
  version: number
  initialCashCents: number      // 分
  cashCents: number             // 分
  settings: PaperSettings       // 开户/重置时写入事件
  positions: Record<string, Position>
  orders: Record<string, Order>
  fills: FillRecord[]
  cashFlows: CashFlowRecord[]   // 注资/提款，按时间追加；重放即现金变动
  tradeDate: string             // Asia/Shanghai
  blocked: boolean              // 对账失败后置真
  lastSeq: number
  createdAt: string
  dayEquity: DayPoint[]         // 每个交易日一条收盘快照
}
```

`Position.available` 是「今日可卖」：买入当日为 0，`day.closed` 事件把持仓全部解锁；`enableT1=false` 时买入即可卖。

### 6.2 事件

追加到 `events.jsonl`，一行一个 JSON。所有事件带 `seq / id / ts / type / payload`。

| 事件 | 何时写 | 关键字段 |
| --- | --- | --- |
| `account.opened` | 首次初始化 | 初始资金、配置快照、交易日 |
| `account.reset` | 用户确认重置，或作为压缩后账本的单条 genesis | 配置（默认值合并后）、初始资金、交易日、原因 |
| `cash.deposit` | 用户注资（股票或期货） | 金额（分）、交易日；只加现金，不动持仓 |
| `cash.withdraw` | 用户提款 | 金额（分）、交易日；不超过当时可用现金/可用资金 |
| `order.submitted` | 提交通过风控 | 订单、报价快照 |
| `order.rejected` | 风控或校验拒绝 | 订单、拒绝码 |
| `order.canceled` | 撤单、过期、资金/持仓不足 | 订单 ID、原因、时间 |
| `order.filled` | 撮合成功 | 成交价、数量、费用明细 |
| `day.closed` | 首次跨交易日 tick | 日期、权益、现金、下一交易日 |
| `ledger.violation` | 启动或写入对账失败 | 失败项；账户随即 `blocked`，此后不再追加事件 |
| `ledger.repaired` | 载入时丢弃了重复 seq 事件 | 丢弃条数；随后原子压缩账本 |
| `ledger.migrated` | 载入/恢复时把旧版本账本迁移到当前版本 | 源版本、目标版本；迁移前已备份原文件 |

未落地的事件（`account.settings`、`risk.blocked`）在 §14.3 里说明，当前不写。

**幂等**：`requestId` 随 `order.submitted` 落账；下单前按 `requestId` 查已有订单，重复请求返回同一订单。同一 `requestId` 若换了草稿参数（方向/数量/限价），拒绝为 `INVALID_ARGUMENT`，避免把“改单”静默吞成旧单。
**确定性**：成交价、报价时间、交易日写进事件；重放不依赖当前行情。
**失败关闭**：不变量失败 → 写 `ledger.violation`，`blocked = true`，下单/撤单直接拒绝。

### 6.3 恢复与对账

1. 读 `events.jsonl`，末尾坏行（进程被杀）丢弃并记录 warning。
2. 校验 `seq` 严格递增：同一 seq 且内容相同（忽略易变的 `recordedAt`）视为重复写入，丢弃后补一条 `ledger.repaired` 并把压缩结果原子写回；同一 seq 内容不同则是真损坏，保留原文件并失败关闭。
3. 重放并校验：现金恒等式（`初始资金 + 净入金 + 成交现金变化`）、持仓数量、可卖 ≤ 持仓、成交数量/价格/金额/费用必须是有限值、已成交订单必须有成交记录。
4. 版本：`account.opened` 的 `ledgerVersion` 等于当前版本时直接重放；等于可迁移版本（目前 v3）时，先备份原文件（`events-pre-migrate-<ts>.jsonl`），迁移事件里的标的为 canonical id，重放校验通过后才原子替换并补一条 `ledger.migrated`；不可迁移或比当前新则保持原文件并锁户。
5. 自动快照：账本成功载入且未锁定时，若 `backups/` 里最新自动快照超过 24 小时，复制一份 `events-auto-<ts>.jsonl`（保留最近 10 份）。这保证「账本被写坏之前」至少有一份可恢复副本。
6. 失败：追加一条 `ledger.violation`，置 `blocked`；原因写进 `AccountState.blockedReason`，界面红条显示「原因 + 账本绝对路径」，并提示用 `paper_ledger` 从备份恢复、或导出/重置。已锁定的账户不再追加任何事件，避免每 5 秒刷一条。
7. 写入：`transact` 在写队列内用最新状态重建事件，落盘前强制 `event.seq === state.lastSeq + 1`；不连续直接抛错，绝不写坏账本。
8. 恢复：`ledger/list` 列出快照（版本、seq、交易日、现金、是否可恢复、是否需迁移）；`ledger/restore` 校验目标快照能重放且不锁户，先把当前账本备份为 `events-pre-restore-<ts>.jsonl`，再原子替换并热替换内存状态——不需要退出 DSH。锁定状态下同样可用。
9. 重置：先原样备份，再用合并默认值后的配置把账本原子替换为单条 `account.reset`（seq 从 1 开始），内存状态直接替换，不依赖旧账本重放成功。

![图 2 · 事件账本与恢复](figures/fig-2.png)

### 6.4 出入金与盈亏口径

- 注资/提款是追加式账本事件（`cash.deposit` / `cash.withdraw`），只改现金；总资产与权益曲线随现金变化，但盈亏剔除净入金。
- 公式：`净入金 = Σ注资 − Σ提款`；`累计盈亏 = 总资产 − (初始资金 + 净入金)`；`累计收益率 = 累计盈亏 / (初始资金 + 净入金)`；`今日盈亏 = 总资产 − 上一交易日收盘权益 − 当日净入金`；日终报告的当日盈亏同样扣当日净入金。
- 提款上限 = 当时可用现金（股票 `cash`；期货为可用资金，保证金已被持仓占用，提款只会推高风险度）。检查在写事务内复查，避免与并发买入/开仓竞争。
- 权益曲线保留真实总资产（含入金台阶），出入金逐笔进复盘「资金流水」；`AccountView.netCashFlow` 给界面显示净入金。
- 账本版本保持 4：新事件是追加式的，旧账本重放结果不变，升级无需迁移。旧版插件不认识这两个事件，会漏算出入金，所以此功能要求插件同步升级（尚未发布，无在线旧版本）。
- 入口：账户头的「资金」按钮在头部下方展开内联面板（注资/提款、金额、快捷金额、提款上限），不做模态框、不新增页签；股票与期货共用同一个面板组件，提款上限分别取「可用现金」与「可用资金」。

## 7 撮合、费用与 T+1

| 项 | 规则 |
| --- | --- |
| 报价 | `last` 是唯一可成交价；`bid/ask` 不依赖 |
| 成交价 | 判定所用报价的 `last`（0.01 取整），无滑点 |
| 市价单 | 连续竞价立即全量成交，永远不会挂单 |
| 限价买 | `last ≤ limit` 立即全成，否则挂单，每次 tick 用新报价重判 |
| 限价卖 | `last ≥ limit` 立即全成，否则挂单 |
| 成交量 | 不限量，一次吃满剩余；`fillModel` 默认 `unlimited` |
| 行情门槛 | 只要 `last > 0` 就能成交，没有 TTL |
| 有效期 | 当日有效；15:00 未成交过期 |
| 手数 | 买入 100 的整数倍；卖出不超过可卖，可零股 |
| 费用 | 佣金 `max(金额 × 0.025%, 5 元)`；印花税卖出 0.05%；过户费双向 0.001% |
| T+1 | 买入当日 `available = 0`；下一交易日 `day.closed` 解锁 |
| 涨跌停 | 未做；`risk` 已留 `maxOrderNotionalCents` 单笔上限 |

> 完整的 M2 规则与「什么时候会有挂单」见 §19.5。账本 v4 起以 `代码.市场` 记账；v3 账本载入时自动迁移（迁移前备份、迁移后校验），更早的版本锁户并提示改用旧版插件或恢复快照。

`tick` 的顺序：跨日 → 写 `day.closed` 并过期挂单 → 刷新持仓最新价 → 逐笔判断限价单 → 资金/持仓不足则撤单并给 notice。

## 8 数据层：FTShare 协议

FTShare 是 MCP 服务，走 StreamableHTTP（JSON-RPC 2.0）；本插件不直接发 MCP，统一走宿主 `ctx.ftshareData.call(interfaceName, args)`。

| 项 | 值 |
| --- | --- |
| 网关 | `https://market.ft.tech/gateway/mcp` |
| 鉴权 | 宿主 FTShare 服务解析 API Key；本插件不读、不展示 |
| 调用 | `callTool({ name, arguments })`，宿主归一成 `{ ok, state, rows, notice? }` |
| 归一 | `available / empty / denied / failed` 四态；`denied ≠ 没有数据` |

默认候选接口（`data/ftshare-market-data.ts`，按顺序探测，`listTools` 缓存可用集合）：

| 用途 | 接口 | 关键入参 |
| --- | --- | --- |
| 实时报价 | `ft_v4_stock_realtime_day_kline` | `symbols[]` |
| 报价/日 K 兜底 | `ft_v1_stock_candlesticks` | `symbol`, `interval_unit=day|Day`, `limit`, `until_ts_millis` |
| 批量日 K | `ft_v2_stock_candlesticks_batch` | `symbols[]`, `interval_unit`, `limit` |

- **标的身份是 `代码.市场`**（`000001.SZ` 平安银行 / `000001.SH` 上证指数），账本、行情、UI 只认这一种写法；解析规则集中在 `core/symbol.ts`。输入别名（dsh_kline 的 `600519.XSHG` / `000001.XSHE` / `920001.BJSE`）在解析层折叠，不构成第二套身份。
- 裸 6 位按股票命名空间解析（`0/3` → SZ、`6` → SH、`43/83/87/88/920` → BJ）；指数/基金必须显式写市场（`000001.SH`、`510300.SH`），且只有股票可以下单，其余返回 `UNSUPPORTED_INSTRUMENT`。
- 适配器只把 canonical id 发给 FTShare；搜索/列表返回的代码也先归一，无法解析的行直接丢弃，不猜市场。
- 字段按候选名归一（`close/last/latest/price/收盘/最新价` 等）；分组 `items` 自动摊平。
- `quote.ts` 是**取数时间**不是行情时间：模拟盘允许收盘后用最后收盘价，不把旧数据判成过期。
- 交易日历接口尚未接入；`core/calendar` 用工作日兜底，节假日会多算一个交易日。
- 行情不可用：禁止开新仓；挂单保持；界面显示四态原因。`UnavailableMarketData` 让「没装行情服务」与「接口失败」同形。

## 9 服务与 RPC

**路由**：`POST /api/ft-paper-trading`，envelope `{ endpoint, payload }` → `{ ok, value | error }`。
**限制**：只接受 POST；请求体 256 KiB 上限；非对象 body 直接 400。
**并发**：同一账户的写命令（transact / append / replace / restore / markPrices / backup）进单一 Promise 队列串行；读接口的时钟推进也走 `transact`，因此并发读只会落一份日界事件。
**错误码**：`ACCOUNT_BLOCKED`、`INVALID_ARGUMENT`、`INVALID_SYMBOL`、`INVALID_QTY`、`INVALID_LOT`、`INSUFFICIENT_CASH`、`INSUFFICIENT_POSITION`、`T1_LOCKED`、`MAX_NOTIONAL`、`ORDER_NOT_FOUND`、`ORDER_NOT_PENDING`、`QUOTE_UNAVAILABLE`、`UNSUPPORTED_INSTRUMENT`、`LEDGER_RESTORE_FAILED`。

| endpoint | 作用 | 状态 |
| --- | --- | --- |
| `health` | 路由存活探针 | ● |
| `account/get` / `account/init` | 查账户（首次自动开户） | ● |
| `account/reset` | 重置（必须 `confirm=true`；备份后原子重写为单条 genesis） | ● |
| `ledger/list` | 列快照：版本、seq、交易日、现金、可恢复性（只读） | ● |
| `ledger/restore` | 从快照恢复（必须 `confirm=true`；先备份当前账本，锁定时可用） | ● |
| `ledger/backup` | 立即备份当前账本 | ● |
| `account/export` | 只读返回账本原文 + 绝对路径（锁定横幅的「导出账本」） | ● |
| `market/quote` / `market/bars` | 行情与日 K | ● |
| `order/preview` / `order/place` / `order/cancel` | 交易 | ● |
| `tick` | 刷新行情并撮合挂单 | ● |
| `list/orders` / `list/trades` | 列表 | ● |
| `review/get` | 复盘 | ● |
| `settings/get` | 读设置 | ● |
| `settings/update` | 写设置 | ○ v0.2 |

## 10 Agent 工具与工具卡

### 10.1 工具（15 个：股票 7 + 期货 7 + 账本 1）

命名规则 `paper_<asset>_<action>`：股票 `paper_stock_*`、期货 `paper_futures_*`，两边动作一一对应；跨账本的 `paper_ledger` 是唯一例外（带 `account` 参数，不拆资产段）。每个工具只声明自己读取的参数，必填项在 schema 上标 `required`（缺失在 DSH 层就被拒，不进 service）。

| 工具 | 入参 | 返回 | 卡片 |
| --- | --- | --- | --- |
| `paper_stock_account` | `{ reset?, confirm? }` | 账户、持仓、挂单与最近成交（锁定时带原因与账本路径） | 待做 |
| `paper_stock_market` | `{ action?, query?, limit? }` | 时段摘要 / 搜索命中（`action` 取 status 或 search） | 无 |
| `paper_stock_quote` | `{ symbol?, symbols? }` | 报价表 | 无 |
| `paper_stock_preview` | `{ symbol, side, type, qty, limitPrice?, price? }` | 金额、费用、占用资金、可卖 | 待做 |
| `paper_stock_order` | `{ symbol, side, type, qty, limitPrice?, price?, requestId?, note? }` | 订单状态 | 待做 |
| `paper_stock_cancel` | `{ orderId }` | 订单状态 | 待做 |
| `paper_stock_review` | `{ period? }` | 曲线与统计 | 待做 |
| `paper_futures_account` | `{ reset?, confirm? }` | 期货权益、风险度、持仓与挂单 | 无 |
| `paper_futures_contracts` | `{ query?, exchange?, limit?, refresh? }` | 合约要素（乘数/tick/保证金率/到期） | 无 |
| `paper_futures_quote` | `{ symbol?, symbols? }` | 最新价、昨结、成交量、持仓量 | 无 |
| `paper_futures_preview` | `{ symbol, side, offset, type, qty, limitPrice?, price? }` | 保证金、手续费、可开/可平、风险度 | 无 |
| `paper_futures_order` | `{ symbol, side, offset, type, qty, limitPrice?, price?, requestId?, note? }` | 委托状态 | 无 |
| `paper_futures_cancel` | `{ orderId }` | 委托状态 | 无 |
| `paper_futures_review` | `{ period? }` | 曲线与统计 | 无 |
| `paper_ledger` | `{ account?, action?, name?, confirm? }` | 快照列表 / 恢复结果 / 备份结果（股票与期货共用） | 无 |

规则：股票工具只调 `PaperService`、期货工具只调 `FuturesService`、`paper_ledger` 同时调两者；`output.render` 产出中文摘要；`presentationMeta` 尚未添加（工具卡的前置条件）。

没有 `tick` 工具：撮合与日切由宿主调度器每 5 秒驱动（§19.7），面板另有 `tick` RPC 作可见期补充。没有独立的 `export` 工具：账本路径、版本、锁定原因与快照摘要都在 `paper_ledger` 的 `action=list` 里，账本导出走面板/RPC。`paper_stock_market` 不含全市场列表（`market/list` 只在面板用），搜索的 `limit` 已声明，默认 10。

工具当前注册在全局行，标准模式也能看到 `paper_stock_*` / `paper_futures_*` / `paper_ledger`。若要把它们收进金融模式，按 §14.8 的做法拆 `/agent` 子路径，不要直接搬走整行（浏览器半会丢）。

### 10.2 工具卡（v0.2）

| 卡 | key | 内容 | 动作 |
| --- | --- | --- | --- |
| 预览卡 | `paper_stock_preview` | 代码、方向、数量、限价、金额、费用、现金影响 | 「确认下单」→ `order/place` |
| 委托卡 | `paper_stock_order` / `paper_stock_cancel` | 状态、成交价、费用、时间 | 挂单「撤单」 |
| 账户卡 | `paper_stock_account` | 总资产、现金、持仓摘要、挂单数 | 「打开模拟盘」→ 切到 `main` |
| 复盘卡 | `paper_stock_review` | 权益曲线、回撤、统计 | 「查看复盘」 |

卡片只能渲染与转发 RPC，不能复制业务规则。注册方式见 §14.2。

## 11 客户端

### 11.1 入口

当前用左侧栏图标 + 主面板，不用右侧栏 tab：

| 项 | 做法 |
| --- | --- |
| 注册 | `sidebar.panellist` 放图标（`id: ft-paper-trading`，`order: 30`），`main` 放面板体 |
| 打开 | 用户点左侧栏「模拟盘」图标 |
| 作用域 | 面板是全局视图；账户数据在宿主，与会话无关 |
| 隐藏 | 切走面板即卸载，轮询随组件清理停止 |

右侧栏 tab 方案（`sidebarRightTabs` + `sidebar.right.pane.tab`）保留为候选：它是会话级的，没有会话时打不开，v0.1 不采用。

### 11.2 页面

| 页签 | 内容 |
| --- | --- |
| 交易 | 代码、查行情、方向/类型/数量/限价、参考价、预览面板、买入/卖出 |
| 持仓 | 代码、名称、数量、可卖、成本、现价、浮盈亏；行内「卖出」回填交易页 |
| 订单 | 挂单表（可撤单）、历史表 |
| 复盘 | 7/30/全部区间、成交统计、最大回撤、权益曲线、成交记录 |

账户头：总资产、可用现金、累计盈亏、今日盈亏、刷新、资金（注资/提款内联面板）、重置（`window.confirm` 二次确认）。净入金非零时在副标题追加「净入金 ±X」。
账户头右列第一行是**数据源状态 + 品牌入口**：状态徽章（`数据源正常` / `免费档` / `无数据源` / `数据源无效`，圆点区分绿/橙/灰/红）与品牌胶囊同排右对齐，操作行因此只放操作。徽章：宿主只读 `ctx.ftshareSettings.apiKey.describe()` 的「是否配置 + 最近验证结果」，不读明文、不写设置、不联网、不耗额度；没有 `ftshareData` 时为「无数据源」，无 Key 为「免费数据源」（提示里写明日K收盘与额度限制，不写具体次数）。状态随 `account/get` 那批轮询一起刷新；本轮不做点击跳设置页（客户端没有公开的设置页跳转 API）。
账户头右列顶部是 **FTShare 品牌入口**（`.pt-brand-pill`）：默认中性描边，默认文案随数据源状态切换——未配置或 Key 失效时为「申请 FtShare Key」，可用时为「即刻体验 FtShare」；鼠标悬停或键盘聚焦才亮起蓝紫渐变、并把文案翻成 slogan「有智能的金融数据」（向上翻牌，`.pt-brand-swap` 用同一格裁切保证胶囊不跳宽）；点击带 `utm_source=dsh-fft` 归因打开 FTShare 落地页。`aria-label` 固定为行动文案，`prefers-reduced-motion` 下退化为纯淡入。它是面板里唯一的外链营销入口，默认态与普通按钮同档重量、不占实心强调色，所以不会稀释「买入」与交易区。
锁定横幅显示失败原因（最后一条 `ledger.violation` 的 `actual`）与账本绝对路径，带「导出账本」（调 `account/export` 下载 JSONL 并复制路径）和「复制路径」；`AccountView` 带 `blockedReason` / `ledgerPath`，所以工具与横幅不必各自猜文件位置。
`data-active="true"` 在 `.pt-tab` / `.pt-seg button` / `.pt-btn` 三处统一有选中态：**选中态只表示状态**，用浅底 + 橙描边 + 正文色（`.pt-seg` 也归到这套），实心橙只属于提交动作（`.pt-btn-primary`），一屏只有一个实心橙按钮；dsh_kline slot 存在时不渲染内置「日K/分时」假按钮。

**刷新**：页面挂载即拉取 `account/get`、`list/orders`、`list/trades`、`review/get`；每 5 秒在 `document.visibilityState === 'visible'` 时调 `tick` 并静默重载（宿主调度器才是主驱动，见 §19.7）；提交、撤单、重置、手动刷新立即重载，重置后同时刷新日终/流水/回合。
**文案与格式**：时间统一 `Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai' })`；状态、流水类型、撤单原因、错误码都有中文映射，错误码只留在 `title`/详情；非有限数值显示 `—`；代码一律展示 `000001.SZ 平安银行`（代码 + 市场 + 名称），表格的「代码」列不再省略市场后缀。
**主题**：只用宿主 CSS token；交易橙读共享 `--ft-accent-warm*`，`--pt-accent*` 只是本地别名。
**图表**：`EquityChart` 是纯函数式 SVG（等宽视口、min/max 归一），没有图表库。

### 11.3 UI 基线（B 紧凑版）

已按主仓 `docs/specs/ui/design.md` 接入宿主 UI 基线：

| 项 | 落地 |
| --- | --- |
| 颜色 | 表面/文字/边框/涨跌走 `--dsw-alias-*`；主色读共享品牌层 `--ft-accent-warm*`（亮 `#cf5623` / 暗 `#ff8352`），不回退到 `state-business-primary` |
| 圆角 | `--dsw-radius-xs/sm`，不写 4/6px |
| 字号 | 正文 `--dsh-content-font-size-secondary`；标题 16、说明 12、eyebrow 11 |
| 明暗 | follow：不写主题选择器；品牌层按调色板取值，fallback 用 `light-dark()` |
| 焦点 | 按钮、输入、页签、分段的 `:focus-visible` 统一 2px `--pt-accent` 环 |
| 密度 | 16/18 padding、统计指标带、30px 表格行、120px 图表、下单卡（表单网格 + 同卡预览）+ 底部持仓/挂单卡 |
| 响应 | 容器查询 `paper-panel` 1100/760/520px 与 `paper-main` 640/460px，跟随容器宽度而非窗口 |

验收：本仓不跑主仓的 `ui-audit`，按 `plugin-ui-review` 的隔离渲染流程自检。
视觉对照：[UI 预览（A 舒适 / B 紧凑）](ui-preview.html)。结论取 B。

## 12 设置

v0.1 只读：`settings/get` 返回开户/重置时写进账本的配置；没有设置页，也没有写接口。

| 字段 | 默认 |
| --- | --- |
| `initialCashCents` | 100,000,000（100 万元） |
| `commissionRate` | 0.00025 |
| `minCommissionCents` | 500（5 元） |
| `stampDutyRate` | 0.0005 |
| `transferFeeRate` | 0.00001 |
| `slippageBps` | 0（保留字段，不再生效） |
| `enableT1` | true |
| `quoteTtlSec` | 30（保留字段，不再参与判定） |
| `maxOrderNotionalCents` | 0（关闭） |
| `maxParticipationRate` | 0.10（保留字段，不再参与判定） |
| `fillModel` | `unlimited` |

`account.opened` / `account.reset` 重放时，payload 里的 settings 先经 `core/settings.ts` 的 `normalizeSettings` 与 `DEFAULT_SETTINGS` 合并：缺失字段回退默认值，非有限值也被拒绝。`ledgerVersion` 不是当前版本时先尝试相邻版本迁移（v3 → v4），迁移不可用或账本比当前新才锁户，文案指向「改回对应版本插件 / `paper_ledger` 恢复快照」，不提示重置；不再猜测旧字段语义。

重置会继承上一份 settings，所以改 `DEFAULT_SETTINGS` 只对新账户生效；老账户的初始资金要用 `account/reset` 的 `initialCash`（元）参数改，面板「重置」旁的输入框和 `paper_stock_account` 的 `initialCash` 都是它的入口。默认 100 万是照 A 股模拟盘惯例选的：10 万连 1 手贵州茅台（约 14.5 万）都买不起。

写设置的做法见 §14.3：新增 `account.settings` 事件，随账本重放；`contract.ts` 的 `DEFAULT_SETTINGS` 只给新账户默认值。
FTShare API Key 由全局设置服务解析，本插件不读、不展示、不修改。

## 13 存储

```
$DSH_HOME/paper-trading/
  default/
    events.jsonl              # 追加写，一行一事件，0600
    backups/
      events-auto-<ts>.jsonl        # 载入时若最新自动快照超过 24h，保留最近 10 份
      events-pre-migrate-<ts>.jsonl # 版本迁移前的原文件
      events-pre-restore-<ts>.jsonl # 恢复前的当前账本
      events-<ts>.jsonl             # 每次重置前原样复制一份
      events-repair-<ts>.jsonl      # 载入时修复重复 seq 前的原文件
```

- `DSH_HOME` 优先，`~/.dsh` 兜底；目录 700、文件 600。
- 每次 append 后 `fsync`；写失败直接报错，不吞。
- 坏尾行读取时丢弃并 warn；重复 seq 先按内容去重修复，冲突或非有限成交才触发 `ledger.violation`。
- 重置与压缩都用「同目录临时文件 + fsync + rename」原子替换，失败不留半截文件。
- 自动快照按 24 小时节流、保留最近 10 份；`reset / repair / pre-migrate / pre-restore` 快照不自动清理。
- `meta.json`、按年轮转都还没做（§17）。

## 14 扩展点（按改动落点）

### 14.1 新页签 / 新图

都在 `src/client/index.js` 的 `Dashboard` 里加一个页签 + 一个渲染函数；数据走已有 RPC：

- 日 K：`rpc('market/bars', { symbol, limit })`，返回 `{ state, bars, notice }`；图表按 `EquityChart` 的纯 SVG 写法，数据 → path 的纯函数单独抽出来便于测试。
- 复盘已有，加字段只动 `core/views.ts` 的 `toReview` 与客户端展示。

单文件客户端是 v0.1 的取舍（与投研舱一致）：文件超过约 1000 行或需要多文件复用再引打包器（tsdown/esbuild），不要手写拼接。客户端改完必须跑 `pnpm build` 自查；`lib/` 是构建产物、不入库，由 `pnpm install` 的 `prepare`、`pack:npm` 与发布 CI 现场生成。

### 14.2 工具卡

1. 客户端注册 `ctx.slots.inject('tool.call.toolview', ...)`，`key` 用工具名。
2. 工具补 `output.presentationMeta(args, value)`，返回 `{ kind: 'paper.order', orderId }` 之类的展示元数据。
3. 卡片动作只调 RPC（`order/place`、`order/cancel`、切 `main` 面板），不复制业务规则。

### 14.3 设置写入

1. `contract.ts` 加 `account.settings` 事件与视图字段（如需）。
2. `core/types.ts` 加事件类型，`core/ledger.ts` 的 `applyEvent` 处理它。
3. `core/engine.ts` 加纯函数命令（如 `updateSettings`）返回事件；`service` 暴露方法并走 `repo.append`。
4. `rpc.ts` 加 `settings/update` 与 payload 校验。
5. 客户端加设置页签或设置卡；保存后重新拉 `account/get`。

### 14.4 新行情源

实现 `MarketDataPort`（两类方法，四态结果），在 `src/index.ts` 替换 `FtshareMarketData`。代码规范化、字段归一、超时都在适配器里，`service` 不动。缺数据时返回 `failed` 而不是抛错。

### 14.5 新存储 / 多账户

实现 `AccountStore`（`current / append / markPrices / backup`）。多账户时每个 `accountId` 一个 repo + 一个 service，路由按 `accountId` 选择；注意同一账户只能有一个写者（repo 的 Promise 队列保证进程内串行，跨进程没有锁）。多账户已按此落地，见 §21。

### 14.6 撮合 / 风控规则

先改 `core/matching.ts` 或 `core/risk.ts` 的纯函数，补 `tests/core.test.mjs`，再让 `engine` 产出对应事件。成交价必须写进事件，保证重放确定性。

### 14.7 涨跌停

`risk` 加价格上下限校验（用 `prevClose` + 板块规则），`matching` 加「涨跌停价不成交」判定；两者都不读文件、不联网，用现有报价字段即可。

### 14.8 把工具收进金融模式（preset）

当前 `paper_stock_*` / `paper_futures_*` / `paper_ledger` 是全局行。要做成「只在金融模式出现」：

1. 全局行继续提供浏览器半与 RPC 路由，并把 service `ctx.provide('paperTrading', service)`。
2. 新增 `./agent` 子路径导出，只注册工具，`inject: ['paperTrading']`。
3. 在 bundle 仓库（主仓）的 `cordis.patch.yml` 的 `preset-ft-finance.plugins` 里加一行 `@dsh-ft/dsh-fft-paper-trading/agent`。
4. 不要给 preset 行加裸包名，否则浏览器半会挂到 preset 的 detached 子树、在模块扫描里消失（主仓 `tests/patch.test.mjs` 挡住）。

## 15 测试策略

测试入口：`pnpm test`（构建后跑 `node --test tests/*.test.mjs` 全量）；下表只列关键文件与覆盖面：

| 文件 | 覆盖 |
| --- | --- |
| `core.test.mjs` | 费用（最低佣金/印花税）、撮合（last 价/穿越/无 TTL）、风控（手数/现金/T+1）、引擎成交与重放、限价挂单与 tick 成交、收盘过期、旧版本账本锁户、fillQty 满额 |
| `service.test.mjs` | 买入 → 隔日解锁 → 卖出 → 复盘 → 重置（含备份）、幂等、无行情时的降级、预览价=行情价=成交价、并发 tick 不重复成交、市价单永不挂单 |
| `rpc.test.mjs` | envelope、preview/place、未知 endpoint |
| `store.test.mjs` | JSONL 追加、坏尾行隔离 |
| `adapter.test.mjs` | 代码规范化、分组摊平、日 K 排序 |
| `client.test.mjs` | ModuleLoader 入口、面板/图标注册、整页宽度与容器断点、无「查行情」按钮、防抖预览与成交回报 |
| `wiring.test.mjs` | 没有 `ftshareData` 时路由与 15 个工具仍挂载，账户可读、行情四态失败，宿主调度器随行启动 |
| `ledger.test.mjs` | 并发读只写一份日界事件、seq 不变量、重复 seq 修复/冲突、无迁移路径的旧版本锁户、重置健壮性、日 K 补 `prevClose` |
| `ledger-recovery.test.mjs` | 自动快照节流、v3→v4 迁移、锁户后从快照恢复、坏快照拒绝、更高版本拒绝、期货同路径、`paper_ledger` 工具 |
| `scheduler.test.mjs` | 假时钟周期调用、非重叠、start/stop 幂等、异常转 warning |
| `brand.test.mjs` | 浏览器半读的 `--ft-*` 兜底值与品牌契约一致（本仓不依赖 settings 包） |

尚未覆盖：路由 405/413、工具卡（待做）；P2 挂单冻结资金未实现（见 §19.11）。

## 16 演进路线

| 版本 | 内容 |
| --- | --- |
| v0.1 | 独立仓库：四页签 + 8 个 `paper_*` 工具 + 事件账本 + 权益曲线 |
| v0.2 | 一揽子：CSV 权重批量买入 |
| v0.3 | 商品期货模拟盘（8 个 `futures_*` 工具）、出入金、标的身份统一 |
| v0.4 | 自带行情与 K 线、数据源状态与降级提示 |
| v0.5 | 设置与 FTShare 底座改从 registry 获取、反馈入口 |

> 能力现状只看 §3，逐版变更与修复见 [CHANGELOG.md](../CHANGELOG.md)。

> 批量买入 v1（CSV 代码 + 权重、仅买入）的规格见 [basket.md](specs/basket.md)，已实现（§20）。

## 17 风险与待验证

| 风险 | 影响 | 处理 |
| --- | --- | --- |
| FTShare 不返回 bid/ask（已实测） | 成交价只能用 last，不能模拟 spread | 适配器不填买卖价；撮合固定用 last（§19.5） |
| 每次 MCP 调用新建会话 | 首包延迟偏高 | 报价缓存（v0.2）；tick 合并请求 |
| 无 L1/L2 盘口（已实测） | 只能做「最新价全量」撮合 | 不显示盘口、不伪造深度；M2 不设成交量上限（§19.5） |
| 列表排序不可靠（已实测） | 无法直接做全市场涨幅榜 | `order_by` 只验证到升序；P1 不做涨幅榜，不依赖未确认的 `filter` 语法 |
| 收盘后探针看不到盘中效果 | 分钟 bar 在盘中是部分完成还是含当前分钟未知 | 交易时段内复验一次；`marketTs` 只展示，不设 TTL（§19.5） |
| 宿主休眠/退出错过收盘 | 快照延迟、T+1 解锁晚 | 宿主 `PaperScheduler` 周期 `advanceTo(now)` 幂等补算；离线不补成交（§19.2、§19.7） |
| 涨跌停/ST 比例随规则变化 | 拒单错误 | 板块比例集中配置，实现前按交易所现行规则复核 |
| 撮合过于简化 | 与真实成交有差距 | 产品明确选 M2：last 价全量成交，不为真实感额外请求分钟量（§19.5） |
| 开源许可 | 复制 LGPL/GPL 代码会污染许可 | 只借架构与规则，不复制代码（§19.10） |
| 公司行为不处理 | 长期成本失真 | README 写明；v0.3 另议 |
| 账本版本升级/插件降级 | 旧账本被锁，用户以为只能重置 | 相邻版本自动迁移；升级前自动快照；`paper_ledger` 可选快照恢复，锁定态可用 |
| 客户端单文件 | 页面增多后难维护 | 先按页签拆函数；过 1000 行再引打包器 |
| 工具在全局模式可见 | 标准模式出现模拟盘工具 | 按 §14.8 收进 preset |

## 18 关键决策

| # | 决策 | 理由 |
| --- | --- | --- |
| D1 | 事件账本用 JSONL | 数据量小、可 diff、确定性重放 |
| D2 | 宿主定时器驱动 tick，前端轮询只作补充 | 面板关掉也要撮合与结算；`advanceTo` 幂等，漏拍可补算 |
| D3 | 不做部分成交与止损单 | 规则简单可验证；M2 一次吃满剩余 |
| D4 | 单账户、单币种 | 范围控制 |
| D5 | 自绘 SVG 图表 | 避免引图表库与跨插件耦合 |
| D6 | 独立子包 | 边界清楚，可独立发版 |
| D7 | 浏览器只走自己的 RPC 路由 | 两平面隔离 |
| D8 | 设置属于模拟盘 | 不挤进全局设置卡 |
| D9 | 数据只走 `ctx.ftshareData` | 凭据与四态归一一条路径 |
| D10 | 术语定 `paper trading`：工具前缀 `paper_`、包名、路由、数据目录四处同名 | 业界标准词，特指「真实行情 + 虚拟资金」；`sim` 会把回测/仿真撮合也算进来 |
| D11 | v0.1 用左侧栏面板，不用右侧栏 tab | tab 是会话级，没有会话打不开；面板全局可用 |
| D12 | 行情端口可缺省（`UnavailableMarketData`） | 行情服务是可选依赖，账本与面板不能因它缺失而消失 |
| D13 | 存储与行情都以端口注入 service | 换后端/换数据源不动业务；测试用假端口即可 |
| D14 | 重置也走 `append` 与对账 | 破坏性操作同样受不变量保护；备份先于写入 |
| D15 | 交易日历来自 FTShare，时段表内置，集合竞价单独建模 | 节假日会变、时段是规则；日历库都不建模竞价（§19.2） |
| D16 | 行情用 `marketTs` + `fetchedAt` 两个时间戳 | 展示用行情时间；成交由时段门禁把关，M2 不设 TTL（§19.5） |
| D17 | 收盘 15:00 写快照，交易日次日 09:30 切换 | 自然日 00:00 切日会半夜解锁 T+1、写错快照（§19.2） |
| D18 | 离线期间不补成交，只补收盘快照 | 补成交会造出用户没看见的成交；保守假设可解释（§19.2） |
| D19 | 只做最新价全量成交（M2） | 没有买卖价与深度数据，不伪造盘口；产品明确不为真实感加戏（§19.5） |
| D20 | 日终/隔夜/回合/流水全部从事件推导 | 避免第二套账本，报表与持仓现金天然一致（§19.6） |
| D21 | 不引入 Nautilus/Lean 运行时 | LGPL/Apache 之外还有语言与数据适配成本；只借模型边界（§19.10） |

## 19 v0.2：P0/P1 改造设计

> 本节是增量设计，§1–18 仍是 v0.1 现状。目标：把「账本正确」升级为「市场节奏正确」——时间不加速、非交易时段不成交、收盘用收盘价、次日开盘才解锁 T+1。
> 外部事实：[开源模拟交易实现](thirdparty/sim-trading-open-source.md)；选型分析：[P0/P1 选型](investigation/sim-trading-p0-p1.md)。

### 19.1 目标与范围

**P0（先做，故事的前提）**

- 交易时段、午休、节假日、集合竞价、收盘/开盘时点；
- 行情时间语义（`marketTs` vs `fetchedAt`）；
- 15:00 收盘快照、次日 09:30 开盘快照与 T+1 解锁；
- 盘后只预埋：市价与限价都顺延为下一交易时段的委托，盘后不成交；离线跨日不补成交。

**P1（随后，故事的体验）**

- 搜索/备选/全市场列表/分时/K 线；
- 涨跌停、停牌；
- 日终/隔夜/跳空/回合统计/资金流水；
- 委托备注，用于复盘「为什么选这个标的」。

**明确不做**：保证金/卖空/强平、L2 深度、止损/条件单、工具卡、设置写入、多账户；时间加速永远不做。

### 19.2 交易时段与日切（P0）

**日历与时段分离**

```ts
interface TradingCalendarPort {
  isTradingDay(date: string): Promise<boolean>
  nextTradingDay(date: string): Promise<string>
  tradingDays(from: string, to: string): Promise<string[]>
  /** 数据来源，用于界面提示与排障。 */
  readonly source: 'ftshare' | 'fallback'
}
```

- 适配器 `FtshareTradingCalendar` 只调 `ft_v1_time_trading_calendar`，**按自然年取一次、进程内缓存**：日历一年一变，首次提问拉整年（`YYYY0101`～`YYYY1231`，上游实测可回全年）存内存，之后任意区间、任意调用方（含 5 秒 tick）都读缓存，并发提问共享同一次在途请求；旧实现按 `from:to` 精确键缓存、失败不缓存，两个 5 秒调度器叠起来约 120 次/小时，会把匿名额度打满；
- FTShare 日历的入参与返回都是 **YYYYMMDD 整数**（实测 `trade_dates` 为整数数组）；适配器在边界转换，内部统一 `YYYY-MM-DD`；
- 取不到时回退「周一至周五」并标 `source: 'fallback'`，**失败同样记进缓存**并指数退避重试（1→2→4…上限 10 分钟）；配额文案、401/403 这类重试无用的答案在本自然日（Asia/Shanghai）内不再重试，恢复后自动切回；来源经 `market/status` 的 `calendar` 字段暴露，面板副标题显示「交易日历降级（按工作日估算）」，降级期间「下一交易日」写作「下一交易日（按工作日估算）」，`paper_stock_market` 的时段摘要同步带一句；
- 时段表是交易所规则，集中在 `core/session.ts`，不散落在 service/UI：

| 阶段 | 时间（Asia/Shanghai） | 可提交 | 可连续撮合 | 说明 |
| --- | --- | --- | --- | --- |
| `pre_open` | 09:15–09:30 | 市价/限价（排队） | 否 | 集合竞价；09:30 开盘后按当时价格撮合，09:20/09:25 的撤单差异先按可撤简化 |
| `continuous_am` | 09:30–11:30 | 市价/限价 | 是 | |
| `lunch` | 11:30–13:00 | 市价/限价（排队） | 否 | 排队到 13:00 |
| `continuous_pm` | 13:00–14:57 | 市价/限价 | 是 | |
| `auction_close` | 14:57–15:00 | 不接受 | 否 | MVP 不模拟收盘竞价撮合；当天没有后续窗口可顺延，所以拒绝 |
| `closed` | 15:00–次日 09:15 | 市价/限价（预埋） | 否 | 为下一交易日预埋（`tradeDate = nextTradingDay`）；当日未成交单已在 15:00 过期 |

**订单门禁**

- `place` 先调 `advanceTo(now)`，再取 `sessionAt(now)`：
  - 市价与限价在任意阶段可接受（`auction_close` 除外，返回 `AUCTION_ONLY`）：撮合阶段进 `pending`，非撮合阶段进 `queued`，都写 `order.submitted`；
  - 非撮合阶段的委托是**顺延委托**，不成交只排队：集合竞价、午休、盘后都等下一个连续竞价窗口，按当时的行情判定；盘后（15:00 之后）的新单记 `tradeDate = nextTradingDay`，与限价预埋同口径；
  - 竞价阶段不连续撮合，开盘按开盘价判定是否成交；
  - 当日有效：15:00 对 `tradeDate == 当日` 的未成交单写 `order.canceled(reason=expired)`，不再等次日首次 tick；
  - 收盘后（`closed`）的委托是**为下一交易日预埋**：订单记 `tradeDate = nextTradingDay`、状态 `queued`，不参与当日 15:00 过期，次日 09:15 起归入新交易日。
- 撤单任意阶段可用；已成交/已过期返回 `ORDER_NOT_PENDING`。
- 新错误码：`AUCTION_ONLY`、`PRICE_LIMIT`、`SUSPENDED`（`SESSION_CLOSED` 仅期货残余）；代码无法解析返回 `INVALID_SYMBOL`，指数/基金下单返回 `UNSUPPORTED_INSTRUMENT`。

**日切与补算**

- `tradeDate` 在 **09:15 进入 pre_open** 时切换（集合竞价订单属于新交易日），不在自然日 00:00；
- 15:00 写 `day.closed`（收盘价、权益、费用、持仓、下一交易日）；09:15 写 `day.pre_opened`（只切交易日、不解锁）；09:30 写 `day.opened`（开盘价、昨收、跳空、T+1 解锁）；
- 所有 service 方法入口统一 `advanceTo(now)`：按交易日顺序补齐遗漏的收盘快照；宿主定时器只负责及时触发，不承担唯一职责；
- **离线期间不补成交**：宿主不在线时挂单保持原状态，恢复后从当前时段继续；只补收盘快照与 T+1。理由见选型文档 §5；
- 定时器由 `service/scheduler.ts` 的 `PaperScheduler` 承担：默认 5 秒一轮、不重叠、`start/stop` 幂等，`index.ts` 用 `ctx.effect` 随 fiber 释放；定时器与间隔可注入，测试用假时钟驱动。前端 5 秒轮询保留为面板可见时的补充触发，不再是唯一驱动。
- 行情取数受 `service/quote-gate.ts` 的预算闸门约束：**只在连续竞价阶段**取行情（其余时段没有可撮合的单，价格也不会变）；实时报价最快 5 秒一次，回退到日K（免费档）或取数失败后拉长到 **5 分钟**一次。宿主调度与面板轮询共用同一闸门，避免 5 秒轮询把匿名额度（500 次/天）整晚烧光。

### 19.3 行情时间与收盘/开盘（P0）

**两个时间戳**

```ts
interface Quote {
  symbol: string
  name?: string
  last: number
  /** 实测 FTShare 不返回买一/卖一；字段保留兼容，适配器不填，撮合不得依赖。 */
  bid?: number
  ask?: number
  prevClose?: number
  /** 行情时间：bar/trade 的时间；M2 只用于展示，不参与成交判定。 */
  marketTs: string | null
  /** 取数时间：只用于展示延迟与排障。 */
  fetchedAt: string
  source?: string
}
```

- 适配器从分钟/日 K 的 bar 时间取 `marketTs`；`ft_v4_stock_realtime_day_kline` 用当日 bar 的结束时间；
- `ft_v4_stock_realtime_minute_kline` 的 `ts_millis` 是 bar 的**收盘时间**，`ts_millis_open` 是开盘时间；实测最后一根为 15:00，首根 09:30，没有 09:15–09:25 竞价 bar；
- M2 没有行情 TTL：`last > 0` 即可成交，时段仍由 `sessionPhaseAt` 把关；`marketTs` 只用于展示；
- 收盘后估值可以用最后收盘价，但成交判定必须 `canMatch=false`。

**收盘价与开盘价**

- 收盘价：优先当日日 K 的 `close`（16:00 后通常可取）；取不到时用最后连续竞价报价并标 `closeSource: 'last'`；
- 开盘价：当日第一根分钟 K 的开盘价（或 09:30 后第一条报价）；取不到时标 `openSource: 'missing'`，不猜测；
- 快照事件：

```ts
type DayOpened = {
  date: string
  openPrices: Record<string, number>
  prevClose: Record<string, number>
  gaps: Record<string, number>       // (open - prevClose) / prevClose
  t1Unlocked: boolean
  recordedAt: string
}
type DayClosed = {
  date: string
  closePrices: Record<string, number>
  equityCents: number
  cashCents: number
  feesCents: number
  positions: PositionSnapshot[]
  nextTradeDate: string
  closeSource: 'daily' | 'last'
  recordedAt: string
}
```

- 事件 `ts` 写边界时间（09:30 / 15:00），`payload.recordedAt` 写实际补算时间；两者分开，重放与展示都不混淆；
- 账本版本 `PAPER_LEDGER_VERSION` = 4：v4 把标的身份统一成 canonical `代码.市场`，账本 / 行情 / UI 一致；
- v3 用裸代码或原始输入当 key，载入时自动迁移为 canonical id（先备份、后校验）；v1/v2 无法还原语义，锁户并提示改用旧版插件或恢复快照；新账户在 `account.opened` 的 payload 写当前版本。

### 19.4 行情面（P1）

FTShare 目录里已有的数据源（见主仓 `packages/dsh-fft-ftshare/catalog.json`）：

| 能力 | 接口 | 实测/用途 |
| --- | --- | --- |
| 搜索 | `ft_v1_search` | 返回 `symbol/name/board/close/change/change_rate`；无买卖价 |
| 全市场 A 股实时 | `ft_v1_daec_stocks` | 5909 只，`page_size` 实测 500 可用；含 `st/status/prev_close/board/volume` |
| 代码与名称全集 | `ft_v1_stock_list` | 5575 条，代码 + 名称 |
| 板块筛选 | `ft_v2_stock_list_filter` | `board` 枚举 `star/chi_next/bjse/xshg/xshe/main`；`page_size` 500 |
| 停牌 | `ft_v1_suspension_list` | 当日全量停牌，含类型/原因/复牌时间 |
| 涨跌停池 | `ft_v1_limit_list` | `up/down/up_break`，含首次封板时间、封单金额、开板次数、涨跌停价 |
| 实时 1 分钟 K | `ft_v4_stock_realtime_minute_kline` | 实测 241 根（09:30–11:30、13:00–15:00），无竞价 bar；volume 为股数 |
| 历史分钟 | `ft_v2_stock_minutes` / `_batch` | 多日分时 |
| 分时价格/均价 | `ft_v4_daec_history_prices` | 分时图；返回 price/avg_price/volume/turnover |
| 日/周/月 K | `ft_v1_stock_candlesticks` | 收盘后含当日 bar；volume 为股数 |
| 封单金额 | `ft_v2_stock_minute_seal` | 判断封死涨停（可选；当日 600519 无封单返回空） |

**档位与降级**

- 免费档（无 key 可用）：`ft_v1_stock_candlesticks`（历史日K）、`ft_v1_daec_stocks`、交易日历、停牌列表、期货基础数据/涨跌停/结算参数/历史K线；
- 专业档：`ft_v4_stock_realtime_day_kline`、`ft_v4_stock_realtime_minute_kline`、`ft_v4_futures_minutes_realtime`；基础档：`ft_v2_stock_list_filter`、`ft_v2_stock_candlesticks_batch`、`ft_v2_stock_minutes`。
- 无 key 时实时日K 返回 401，报价回退到历史日K：`Quote.source = 'daily-bar'`，面板显示「来源 日K收盘」（实时档显示「来源 FTShare 实时」）；报价行同理用「收盘」而不是「现价」，避免把上一交易日收盘当成现价读数，更新时间带日期避免误读。**盘中该价是上一交易日收盘**，15:30 后才是当日收盘；撮合、预览、涨跌停（昨收来自日K）都按这个价算，所以功能可用但成交价不是实时价。
- 匿名通道另有 500 次/天额度（滚动 1 天），额度耗尽时上游返回 429。
- **失败原因结构化**：适配器保留上游 `notice.code`，`classifyDataProblem` 按 `state + code` 归成 `invalid-key / plan-denied / quota / network / upstream`。配额没有专属码：`UPSTREAM_UNAVAILABLE` 与真实故障同码，额度只写在文案里（「最近 1 天最多访问 500 次」），bundle 还会后缀「免费配额用尽」，所以 `reason = quota` 认的是**耗尽措辞**而不是「额度」二字（后者在套餐提示里也会出现）。bundle 侧（`dsh-fft-ftshare/errors`）的顺序是：显式权限码 → 配额 → 权限文案 → 普通失败。配额本身分两档：独占码（`insufficient_quota` / `quota_exceeded` / `quota_exhausted`）与信封 HTTP 429 可单独定案；共用码 `upstream_unavailable` 与未知码还要「用尽 / 耗尽 / 最多访问」的文案佐证——否则真停机也会被说成额度用尽。`paper-service` 的提示文案与面板 banner 共用这套原因。
- **面板 banner**：交易/行情页顶部一条可关闭横幅，按原因给动作：无 Key / 额度耗尽 / Key 无效 → 文案指路 `设置 → 金融终端`（额度耗尽另给「重试」，配好 Key 后靠它立刻刷新）；套餐未开通 → 只说明可用日K；网络/上游 → 重试；无数据服务 → 提示装底座。关闭按「原因」记忆（`localStorage: paper-trading:data-banner-dismissed`），原因变化后重新出现。横幅**不再放注册外链**：外链只在设置页「访问凭据」卡里维护（`获取 API Key ↗`），横幅再放一个只会和它漂成两个 URL；宿主 0.2.1-rc.2 也没有让客户端插件打开设置页的 API（`ui-settings` 的 `openSettings` / `openSection` 只是设置槽实现方的 owner props，`pluginNavigation.openBundle` 打开的是插件管理面板），所以只能点名栏目。
- 期货侧同一条 banner；期货行情、tick、预览警告与开收盘回退都走 `friendlyDataNotice` 的同一套文案（不再透出上游接口名）。`paper_stock_quote` 的摘要对日K回退报价标「收盘（日K）」，对实时报价才写「现价」，`paper_stock_market` 的时段摘要带日历降级说明。

**已实测的数据缺口**

- **没有买一/卖一，也没有 L2/L3 盘口**：搜索、全市场列表、实时日 K、实时分钟 K 都只给最新价/OHLC；界面不显示盘口，撮合不能用 spread。
- `ft_v1_daec_stocks` 的 `order_by=change_rate` 只验证到升序（跌幅方向）；`DESC` 会把退市/空值排在最前，不能直接当「涨幅榜」。
- `ft_v1_daec_stocks` 的 `filter` 实测支持 `market_id = "XSHG"` / `"XSHE"` / `"BJSE"`，以及 `symbol_id` 范围比较（如 `symbol_id >= "688000" AND symbol_id < "690000"`）；`st = false`、`status=Normal` 这类筛选返回 0 行，不要依赖。板块筛选接口 `ft_v2_stock_list_filter` 属基础档，免费档下 `market/list` 改用 `ft_v1_daec_stocks`：按 `symbol_id` 代码段过滤板块（主板 600–605/000–003、科创 688–689、创业 300–302，沪深/北交按 `market_id`），本地 board 判定作兜底，最多扫描 5 页 × 500 行。
- `ft_v1_daec_stocks.ts_millis` 是快照更新时间（实测 16:29），不是收盘时间；不能当 `marketTs`。

**端口增量**

```ts
interface MarketDataPort {
  quotes(symbols: string[]): Promise<QuoteResult>
  dailyBars(symbol: string, limit: number): Promise<BarsResult>
  minuteBars(symbol: string, date?: string): Promise<BarsResult>
  search(query: string, limit?: number): Promise<SymbolHit[]>
  marketList(filter?: { board?: string; page?: number; pageSize?: number }): Promise<MarketListResult>
}

interface MarketListResult {
  state: DataState
  /** 当前页行情；字段与 Quote 一致。 */
  quotes: Quote[]
  page: number
  total?: number
  notice?: string
}
```

- `SymbolHit { symbol, name }`，`symbol` 是 canonical id；
- 搜索/列表/分钟都要按 `DataState` 四态归一，缺数据不抛错；
- **没有 L1/L2**：界面只展示最新价、涨跌幅、成交量额，不展示盘口；撮合只用最新价，不伪造 spread；
- 备选不是账本：`$DSH_HOME/paper-trading/shortlist.json`，0600 权限、原子写；交易账户重置不影响备选。

**客户端**

- 新增「行情」页签：搜索框、备选标记（☆ 与「只看备选」）、涨停/跌停/停牌池、全市场分页列表；
- 不做全市场「涨幅榜」：上游 `order_by` 不能可靠降序；要做得本地全量拉取（约 12 次 500 条）并缓存，P1 先不做，避免用错误排序误导用户；
- 点击标的同时刷新报价并回填交易页；
- 分时与日 K 复用纯 SVG；分时用 `ft_v4_stock_realtime_minute_kline`，日 K 用 `ft_v1_stock_candlesticks`；
- 报价只随交易页输入变化（300ms 防抖）由 `order/preview` 带回，页面不单独轮询报价；
- 客户端文件预计超过 1000 行：按 settings 的 tsdown 方案拆 `src/client/` 多文件，不手写拼接。

### 19.5 撮合模型 M2（不做更真实）

**规则顺序（固定，便于测试与解释）**

1. 时段门禁（§19.2）→ 2. 停牌 → 3. 涨跌停 → 4. 手数/资金/持仓 → 5. 成交价与数量 → 6. 费用与 T+1。

**成交价**

- 成交价 = 本次判定所用报价的 `last`，按 0.01 取整，**无滑点**；
- `slippageBps` 字段保留兼容，读取与撮合都忽略，默认 0；
- FTShare 没有买卖价，不能用 spread 定价；`bid/ask` 不参与任何判定。

**数量**

- 一次成交吃满剩余数量，**永不产生 `partially_filled`**（类型保留，当前撮合不产生）；
- `fillModel` 默认 `unlimited`；不再按分钟成交量设上限，place/tick 都不请求分钟接口；
- `maxParticipationRate` 保留兼容，不再参与计算；
- 成交 ID 确定性：`fill-<orderId>-<n>`，同一订单顺序固定，重放一致。

**行情门槛**

- 没有 TTL：只要 `last > 0` 就能成交；时段仍由 `sessionPhaseAt` 把关，非交易时段不撮合；
- `quoteTtlSec` 保留兼容，不再参与判定；
- 预览、行情行、成交价必须是同一次判定里的同一次报价：`order/preview` 把本次抓到的 `quote` 一起返回，面板直接用它渲染行情行。
- 预览的「预估成交价」= 这张单在本次报价下能成交的价：市价单取 `last`；限价单取 `min(限价, last)`（买）/ `max(限价, last)`（卖）。穿越时它就等于 `last`（与成交价一致），未穿越时它等于限价（买入的上限成本 / 卖出的下限收入），并给出「现价 X 未到限价 Y，委托将挂单等待」的提示；资金校验与「最多可买」也按这个价算，挂着的 10.00 买单不会被按 11.29 收费。

**什么时候会有挂单（就这两种）**

| 时段 | 市价单 | 限价单 |
| --- | --- | --- |
| 连续竞价（09:30–11:30、13:00–14:57） | 立即全成 | 已穿越（买 `last ≤ limit`、卖 `last ≥ limit`）立即全成；未穿越挂单，每次 tick 用新报价重判，穿越即全成（实时档最快 5s 一次，降级/免费档 5 分钟一次） |
| 非连续竞价（09:15–09:30、午休、14:57–15:00、收盘后） | 拒绝（市价不可提交） | 委托进 `queued`，进入连续竞价后的第一次判定按上一条处理 |
| 收盘时仍未成交 | — | 当日过期（`expired`） |

因此只有「限价单价格没到」和「非连续竞价时段」会产生挂单；**市价单在任何时段都不会挂单**。

**账本版本**

- `PAPER_LEDGER_VERSION` = 4：账本身份 = canonical `代码.市场`；
- 重放 `ledgerVersion` 不是当前版本的 `account.opened` 时先走迁移入口；只有无迁移路径或版本更新才锁户，且给出「对应版本插件 / 恢复快照」两条出路；
- `account.reset` 不带版本号，重放时同样钉住；
- 新账本默认就是 0 / unlimited。

**涨跌停**

| 板块 | 比例（相对昨收） | 备注 |
| --- | --- | --- |
| 主板 | ±10% | |
| ST / *ST | ±5% | 按名称/标记识别，落地前复核 |
| 创业板 / 科创板 | ±20% | 注册制 |
| 北交所 | ±30% | |
| 新股/无昨收 | 不设限 | 标记 `unknown` |

实测板块值：`ft_v2_stock_list_filter` 返回 `board=sh/sz/sh_star/sz_chi_next/bj`；`ft_v1_daec_stocks` 返回 `XsheMain/XshgMain` 等。映射：`sh`/`sz` 且非 ST → 10%，`sh_star`/`sz_chi_next` → 20%，`bj` → 30%，ST/*ST → 5%。`st` 字段在退市股上可能为 false，必须同时看 `status=Normal` 与名称前缀。

- 价格按 0.01 取整；买单高于涨停价、卖单低于跌停价 → `PRICE_LIMIT`；
- 涨停价买入、跌停价卖出默认不成交（封死假设）；可选接 `ft_v2_stock_minute_seal` 判断封单，未接时按 `high == low == 涨停/跌停` 判一字板；
- 跌停价买入、涨停价卖出允许（对手方有流动性）；
- `prevClose` 缺失时用上一交易日日 K 收盘；两者都没有则不设涨跌停，标 `priceLimitSource: 'unknown'`；
- 当日已触板的股票可直接用 `ft_v1_limit_list` 的 `limit_up_price/limit_down_price`（实测字段）校准；封死判断用 `limit_up_seal_value`、开板次数用 `limit_up_break_count`，比 `high == low` 更可靠。

**停牌**

- 优先用 `ft_v1_suspension_list`（实测当日返回全量停牌，含全天/临停/原因）；拿不到列表时才看日 K 成交量 0 或 `ft_v1_daec_stocks.status == 'Suspended'`；完全取不到数据是 `QUOTE_UNAVAILABLE`，不能混同；
- 停牌期间拒单；持仓按最后收盘价估值，不产生成交。

**状态机**

```
提交 ──时段/风控拒绝──▶ rejected
  ├─连续竞价 市价 / 已穿越限价──▶ filled
  ├─连续竞价 未穿越限价──▶ pending ──tick 穿越──▶ filled
  │                          └──撤单/收盘──▶ canceled / expired
  └─非连续时段限价──▶ queued ──进入连续竞价──▶ pending
```

### 19.6 复盘、流水与报告（P1）

- **资金流水**：从 `account.opened/reset` + `order.filled` 推导逐笔余额（时间、类型、金额、余额、关联订单），不新增第二套账本；
- **日终报告**：日期、收盘权益、当日盈亏、费用、T+1 可卖、持仓、跳空；端点 `review/daily`；
- **隔夜/跳空**：开盘价 vs 昨收，逐持仓计算隔夜盈亏；
- **回合统计**：平均成本法（与账本一致），按标的聚合已平仓数量、成本、收入、盈亏、持仓天数；胜率、盈亏比、平均持仓时长；端点 `review/roundtrips`；
- **备注**：`OrderDraft.note?: string`（≤120 字），随 `order.submitted` 落账，复盘页可见；
- **导出**：`review/export { dataset: 'daily'|'cash'|'roundtrips', format: 'csv' }`，P1 可后置；
- UI：复盘页加「日终 / 隔夜 / 回合 / 流水」分区；交易 ticket 加备注。

### 19.7 模块、端口与调度增量

```
src/core/session.ts          # 阶段、门禁、下一边界（纯函数）
src/core/price-limit.ts      # 板块比例、涨跌停价
src/core/fills.ts            # 成交序列与费用（M2 全量，无部分成交）
src/core/reports.ts          # 日终、隔夜、回合
src/data/trading-calendar-port.ts
src/data/ftshare-trading-calendar.ts
src/store/shortlist.ts       # UI 偏好，不入账本
src/service/scheduler.ts     # 宿主定时器，周期调用 service.tick（advanceTo 幂等补算）
```

- `PaperService` 只新增 `advanceTo`/`marketStatus`/`search`/`marketList`/`minuteBars`/`dailyReport`/`roundtrips`/`cashFlow` 等编排方法；成交规则仍留在 `core`；
- `MarketClock` 依赖 `TradingCalendarPort` + 定时器，不依赖行情；行情缺失时仍能推进日切；
- 所有时间来自注入的 `now()`；测试用假时钟覆盖午休、收盘、跨节假日。

### 19.8 契约、RPC、工具、UI 增量

**契约**

- `SessionPhase`、`MarketStatus { phase, tradeDate, canSubmit, canMatch, nextBoundary, reason }`；
- `Quote.marketTs/fetchedAt`；`OrderStatus` 增加 `queued` / `partially_filled`；
- `OrderView` 增加 `filledQty/remainingQty/avgFillPrice/note`；
- `PriceLimit { upper, lower, ratio, source }`；
- `DayReport`、`CashFlowEntry`、`RoundTrip`、`SymbolHit`；
- 事件：新增 `day.opened`；`order.partially_filled` 当前撮合不再写；扩展 `day.closed`、`order.submitted`（阶段、备注）、`order.filled`；
- 账本版本 4（canonical 标的身份），v3 自动迁移；更早版本锁户并提示换回旧版插件或恢复快照。

**RPC**

| endpoint | 作用 |
| --- | --- |
| `market/status` | 当前阶段、下一开/收盘、是否可交易 |
| `market/search` | 代码/名称搜索 |
| `market/list` | 全市场分页列表（代码/涨跌幅，按页加载） |
| `market/bars`（`interval`） | 日 K / 当日/历史分钟 K |
| `shortlist/get` / `shortlist/set` | 备选读写 |
| `review/daily` | 日终报告 |
| `review/roundtrips` | 回合统计 |
| `cash/flow` | 资金流水 |

`market/bars` 增加 `interval: 'day' | 'minute'` 与可选 `date`，默认 `day`，保持旧调用兼容；不再单列分钟 K 端点。

**工具**

- 新增 `paper_stock_market`：`{ action: 'status'|'search', query?, limit? }`；
- `paper_stock_quote` 输出阶段与行情时间；盘后明确「不可成交」；
- `paper_stock_account` 加日终摘要；`paper_stock_review` 加 `daily` / `roundtrips`；
- 下单工具透传 `note`。

**客户端**

- 全宽工作台：移除 1080px 阅读上限；桌面为「左工作区 + 右 K 线栏」，右栏默认 `clamp(380px, 38%, 760px)`；
- 两列 `align-items:stretch`：K 线栏决定行高，左列拉伸到同一条底边；页签内容区 `flex:1`，交易页底部常驻「持仓 / 挂单」卡（`flex:1`，表内滚动），左下角不再留白；
- 两栏宽度可调：分隔条在两列间的 10px 间隙里（不占布局宽度），拖动写入 px 偏好、**松手才持久化**；CSS 再兜一层 `clamp(320px, var(--pt-rail-width), min(760px, 100% - 570px))`（期货栏 240–400），左列始终保 570px；窄于 1100px 时把手隐藏、按单列渲染；双击、`←/→`（16px）、Home/End、Esc 复位；
- 右栏可折叠成 32px 细条（展开按钮常驻），窄容器下细条转横排；折叠保留已拖宽度，展开即恢复；股票 K 线栏与期货合约要素栏共用同一套把手与折叠；
- 布局偏好存 `localStorage` 的 `ft-paper-trading.layout.v1`，按股票/期货分片，坏值回落默认；K 线高度有「自动/高/满」三档（窄容器另有对应三档），高度同时决定左列持仓区高度；
- K 线**常驻**所有 tab，`position:sticky` 跟随页面滚动；窄于 1100px 时右栏折到 tabs 上方、不再 sticky；
- K 线高度默认 `clamp(420px, 100vh - 250px, 720px)`；未安装 dsh_kline 时回退内置 SVG；
- 交易页只有一张下单卡：表单按两列网格排（代码/数量、方向/类型、价格、备注），费用预览是同卡右列；提交按钮整宽，禁用原因与可用/最多可买在卡底；左工作区窄于 760px 时预览折到表单下方、再窄则表单改单列；
- 行情页只保留搜索/列表；K 线不再属于某个 tab；会话状态徽标、下单按钮禁用原因、ticket 备注；
- 复盘页日终/隔夜/回合/流水；
- 文件拆分方案见 §19.4。

### 19.9 测试与验收

**已核对（2026-10-21 FTShare 实调）**

| 项 | 实测结果 | 对设计的影响 |
| --- | --- | --- |
| 交易日历 | `market/start_date/end_date` 必须是 **YYYYMMDD 整数**；返回 `trade_dates` 整数数组；2026-10-01～07 被正确跳过 | 适配器做整数 ↔ ISO 日期转换，内部仍用 `YYYY-MM-DD` |
| 搜索 | `ft_v1_search` 返回 `symbol/name/board/close/change/change_rate`，**无买卖价** | 搜索只做选择，不提供盘口 |
| 全市场列表 | 5909 只；`page_size=500` 可用；含 `st/status/prev_close/board/volume`；`ts_millis` 是快照时间（16:29） | 列表分页加载；`marketTs` 不能取它 |
| 列表排序 | `order_by=change_rate` 为升序；`DESC` 把退市/空值排在最前；`filter` 未确认 | 不做全市场涨幅榜，不依赖 `filter` |
| 代码全集 | `ft_v1_stock_list` 5575 条 | 代码校验/离线搜索兜底 |
| 板块筛选 | `ft_v2_stock_list_filter` 的 `board`：`star/chi_next/bjse/xshg/xshe/main`；返回 `board=sh/sz/sh_star/sz_chi_next/bj` | 涨跌停比例按 board 映射 |
| 停牌 | `ft_v1_suspension_list` 当日返回全量停牌（全天/临停/原因） | 停牌判定优先用它，不看成交量猜 |
| 涨跌停池 | `ft_v1_limit_list` 支持 `up/down/up_break`，含涨跌停价、封单金额、开板时间 | 触板/封死判定用它校准 |
| 实时分钟 K | 241 根（09:30–11:30、13:00–15:00）；`ts_millis` 是 bar 收盘时间；无 09:15–09:25 竞价 bar；volume 为股数；收盘后返回全日 | 首根 09:30 可用；`marketTs` 取 `ts_millis`；成交量只用于展示 |
| 日 K | 收盘后含当日 bar（close 1309.69） | 收盘快照取日 K close |
| 分时 | `ft_v4_daec_history_prices` 241 条，含 `price/avg_price/volume/turnover` | 分时图直接用 |
| 市场快照 | `ft_v1_daec_market_snapshot` 返回 `status=closed` 与涨跌分布 | 可作辅助展示，不作为时段依据 |
| 定时器 | DSH 有 cordis timer：`ctx.timeout/ctx.interval` 随 fiber 回收 | 用 `ctx.timeout` 排边界，不用原生轮询 |
| 盘口 | 搜索/列表/实时 K 均无买一/卖一，无 L1/L2 | 界面与撮合都只基于最新价/OHLC |

**仍未验证**：交易时段内分钟 bar 是否含当前未完成分钟、MCP 速率限制、涨跌停/ST 比例的交易所现行文本、DSH 休眠/唤醒时 timer 的实际行为。前两项在 P1 开工前补测，后两项按规则复核与 `advanceTo` 兜底。

**单元**

- 时段：节假日、午休、集合竞价、收盘边界、下一交易日；
- 行情：`marketTs` 只展示；`last ≤ 0` 不可成交；盘后受时段门禁不可成交；
- 涨跌停：主板/ST/创业板/北交所、舍入、越界拒单、一字板；
- M2：市价 `last` 全成、限价穿越即全成、未穿越挂单、收盘过期、无 TTL、无迁移路径的旧账本锁户并提示恢复；
- 日切：15:00 快照、09:30 T+1、跳空、跨多日补算、离线不补成交；
- 报表：日终/隔夜/回合/流水与持仓现金对账。

**集成**

- 用假时钟 + 假日历 + 固定行情重放用户故事 8 步；
- 重启续跑；无行情降级；断网/服务缺失；无迁移路径的旧账本锁户 → 从快照恢复或重置。

**验收（对应用户故事）**

1. 15:30 市价单拒绝，限价单 `queued`；次日 09:30 按开盘价判定；
2. 15:00 快照用收盘价；T+1 次日 09:30 才解锁；
3. 离线跨日不产生成交，只补快照；
4. 限价未穿越才挂单，收盘过期；市价单从不挂单；
5. 涨停买入/跌停卖出/停牌有明确拒绝码；
6. 搜索、备选、分时、日 K 可用；界面不显示盘口（数据源没有），只显示最新价；
7. 日终、隔夜、回合、流水与账本一致，可导出。

### 19.10 参考与取舍

**产品层**（五产品调研：[`docs/investigation/sim-trading-competitors.html`](investigation/sim-trading-competitors.html)）：

| 能力 | 借谁 | 说明 |
| --- | --- | --- |
| 交易日历 / 账户总览 / 复盘空态 | 牛牛1号（Apache-2.0） | 交易日历、收益曲线、操作日志、空态/加载态 |
| 账本纪律 / 对账 / 幂等 / 失败关闭 | 璇玑（无 License） | 只学设计，不复制代码 |
| 图表 / 交易标记 / 下单 ticket | TradingView | K 线、指标、画线、盘口、交易标记 |
| 预览 / 受理与成交分离 | IG demo | v0.1 已落地 |
| 撮合契约 / 仿真环境分层 | openctp（BSD-3） | 接口契约与双模式；A 股现货规则自己实现 |

**实现机制层**（补充参考，事实见 [`docs/thirdparty/sim-trading-open-source.md`](thirdparty/sim-trading-open-source.md)）：

| 参考 | 借什么 | 不借 / 注意 | 许可 |
| --- | --- | --- | --- |
| QuantConnect Lean | 数据驱动的交易时段/节假日/提前收盘、下一开收盘；成交前先判交易所开关门；限价只在穿越时成交、跳空按开盘价；行情过旧等待 | 不引入 .NET 运行时；其股票 fill model 的深度部分成交仍是 TODO | Apache-2.0 |
| NautilusTrader | 沙盒 = 实时数据 + 模拟执行；撮合引擎与成交模型分层；L1 剩余差一档；事件溯源 seq + 快照；现金账户全额结算 | 不复制源码（LGPL）；不引入 Rust/Python 内核 | LGPL-3.0 |
| freqtrade dry-run | 真实行情 + 模拟钱包、订单不下发；市价按订单簿量 + 滑点上限；限价超时；离线不补成交 | 不复制代码（GPL）；不照搬加密现货规则 | GPL-3.0 |
| exchange_calendars | XSHG 09:30–11:30 / 13:00–15:00 与预计算节假日，可作为对照测试 | 不引入 Python；它不建模集合竞价 | Apache-2.0 |
| openctp | 接口契约分层、仿真/实盘环境切换 | CTP 期货规则不适用 A 股现货 | 见原调研 |

**本仓自己实现**：时段门禁、日终/开盘快照、涨跌停、M2 全量成交、日终/隔夜/回合/流水。理由是产品参考已经给了目标，实现机制再借开源项目的模型边界；不引运行时、数据源已固定、账本必须可重放。

### 19.12 K 线视图接入（dsh_kline slot）

paper-trading **不自己画完整 K 线**，只声明一个子槽位；dsh_kline 安装时把可嵌入视图注册进来：

```text
paper-trading main 注册
  children: { 'paperTrading.kline': { kind: 'single', scope: 'root' } }
        │
        ├─ dsh_kline 未安装：paper-trading 渲染内置 SVG 简图（日 K / 分时）
        └─ dsh_kline 安装：ctx.slots.inject('paperTrading.kline', register(PaperKlinePanel))
```

- 槽位名 `paperTrading.kline`，props `{ symbol, onIdentity(symbol, name) }`；
- `PaperKlinePanel` 复用 `StandaloneKlineApp`，数据、指标、画线仍由 dsh_kline 负责；
- 在 K 线内选标的会通过 `onIdentity` 回填交易 ticket 并刷新简图；paper-trading 不直接 import dsh_kline 的运行时值（DSH 禁止跨特性包值导入）；
- dsh_kline 的 symbol 用自家后缀（`600519.XSHG` / `000001.XSHE` / `920001.BJSE`）；回填时折叠成 canonical `600519.SH`，服务端也通过 `core/symbol.ts` 的别名表接受这些写法，同一标的不会出现第二套身份；
- dsh_kline 侧改动随其新版本发布，发版后把 bundle 的 `@ftshare-lab/dsh-kline` pin 前移即可；未发布时功能自动降级为内置简图。
- 槽位健康检查必须穿透 open shadow root：dsh_kline 把整块图表挂在 `host.attachShadow()` 内，只查轻 DOM 会把正常图表误判为未加载并替换成简图。

### 19.11 不做 / 推迟

- 保证金、卖空、强平（现金账户；两融是产品范围变更）；
- L2/L3 盘口与逐档撮合（无数据源）；
- 止损/条件单/算法单（P2）；
- 工具卡、设置写入（v0.3，与「真实节奏」无关）；
- **挂单冻结资金（原 P2）**：现状是「可用现金不减、多笔委托可叠加，成交时才因资金不足静默撤单」。要修干净需要在订单上引入每笔委托的资金/持仓预留，并在 submit / 撤单 / 过期 / 重放上对称维护，再把「可用/冻结」暴露到 `AccountView` 与持仓表；这属于账本字段变更，不适合混进本轮修复批次。结论：**本轮不做**，列为下一批独立改造，届时同时补不变量与重放用例。
- 多账户、分红送转、通知（v0.3）；
- 时间加速/快进（永远不做）。

## 20 期货 MVP 与批量（已实现）

> 需求与取舍：[futures-spec.md](specs/futures-spec.md)、[futures-mvp.md](specs/futures-mvp.md)、[basket.md](specs/basket.md)。
> 本节只写落地后的模块边界、账本语义与集成点，不重复需求。

### 20.1 边界

- **期货独立账户**：账本 `$DSH_HOME/paper-trading/futures/events.jsonl`，版本 `futures-v1`，与股票账本互不读取；账户头切换 `股票 | 期货`。
- 只做商品期货（SHFE/INE/DCE/CZCE/GFEX）、日盘（09:00–11:30，含 10:15–10:30 小节休息；13:30–15:00）、T+0；无夜盘、无 CFFEX/NIB、无交割/移仓/组合保证金。
- 批量只做买入、市价、连续竞价，CSV 两列（代码 + 权重），一次事务批量下单。

### 20.2 模块

```
src/futures-contract.ts          # 跨平面类型/设置/RPC 形状（无运行时依赖）
src/core/futures/                # 纯领域：session / money / fees / margin / engine / ledger / replay / views
src/core/basket.ts               # CSV 解析 + 权重分配纯函数
src/store/futures-repo.ts        # JSONL 事务账本（EventStore 已泛型化，股票共用）
src/data/futures-market-data-port.ts
src/data/futures-market-data.ts  # FTShare 适配器（三套后缀归一、按日缓存、≤20 分批）
src/service/futures-service.ts   # 编排：账本/行情/日历/时钟；无 IO
src/service/futures-rpc.ts       # futures/* 端点与 payload 校验
src/agent/futures-tools.ts       # 7 个 paper_futures_* 工具
src/client/index.js              # 账户切换 + StockDashboard / FuturesDashboard + BasketTab
```

依赖方向沿用 §4：`core` 不 import 任何外层；`service` 只依赖 core 与端口；`client` 只走 RPC。

### 20.3 账本与资金

- 事件：`account.opened / account.reset / order.submitted / order.filled / order.rejected / order.canceled / position.forced_liquidation / day.opened / day.closed / ledger.violation / ledger.repaired`；重放逐字段一致，任一对账不变量失败即锁户。
- **保证金按开仓价冻结**并从现金扣除；权益 = 现金 + 保证金 + 按最新价（收盘后按收盘价）的浮盈亏。现金只由成交、费用、保证金冻结/释放改变，不随行情波动，重放天然一致。
- 多空持仓分行、不互冲；平今按持仓 `todayQty` 用 `offset_today_fee` 拆费，其余用 `trading_fee`；手续费/保证金率快照冻结在持仓上。
- 结算单点 **15:30**：一次事务里按收盘价盯市 → 风险度 ≥ 100% 强平 → 距到期 ≤3 交易日禁开/到期强平 → 挂单过期 → 写 `day.closed` → 推进交易日。无收盘价时跳过按陈旧价的强平（警告），到期强平仍执行。
- 限价单不预占保证金；撮合前复核，资金不足则撤单；收盘未成交过期。
- 业务拒单（保证金不足/临近交割/无成交/涨跌停/缺参数）写 `order.rejected` 并返回 ok 包络；时段关闭、锁户、参数非法返回 error 包络。开仓失败关闭（行情/涨跌停/保证金率缺一不可），平仓允许手填参考价。

### 20.4 行情适配

- `FuturesMarketDataPort` 五组数据：contracts / quotes / limits / settle / closes；四态 `ok|stale|denied|failed`，失败整批不返回半份。
- 三套后缀（行情 `.SHFE`、基础数据 `.SHF/.CZC`、涨跌停/结算 `.SHF/.ZCE/.CFX`）只在适配器归一；合约索引排除 NIB/CFFEX/缺乘数或 tick，按交易日缓存（内存 + `contracts.json`）；失败后 60 秒内走负缓存，空持仓/无挂单的 tick 不触达合约索引。
- 涨跌停优先 `ft_limit`；分钟回退时 `source='minutes'`，风控允许 ±1 tick 容差。`m_ratio`/`long_margin_rate`/`margin_info` 统一成小数。
- 无 `ftshareData` 时装配 `UnavailableFuturesMarketData`，账本、持仓、历史、重置仍可用；首页明确「期货行情不可用」。

### 20.5 集成

- `src/index.ts` 装配 futures repo/service/scheduler/route/tools；RPC 按前缀分发：`futures/*` → futures handler，其余回落股票 handler，浏览器半只用一条 `/api/ft-paper-trading`。
- `PaperScheduler` 同时驱动股票与期货 `tick`，面板关闭也照常结算；`ctx.inject(['ftshareData'])` 出现时同时替换股票与期货适配器，dispose 时各自复位。
- 期货 7 个 `paper_futures_*` 工具与股票 7 个 `paper_stock_*` 平行、不复用；`paper_ledger` 是两账本共用的恢复入口：资金/手数/开平语义不混。

### 20.6 客户端

- 壳 `Dashboard` 只管账户切换；`StockDashboard` 原样保留（等高两列、单张下单卡、底部 book、K 线右栏），`FuturesDashboard` 独立状态、RPC 与 5s 轮询。
- 期货：交易/持仓/订单/复盘四页签（无行情页、无 K 线）；搜索选合约，右栏合约要素卡；方向 `开多/开空/平多/平空`；预览显示保证金、手续费、风险度、最多可开、平仓可平、涨跌停；底部常驻「持仓/挂单」复用 `.pt-trade-book`。
- 批量：交易页签之后的独立页签，CSV `file.text()` → 宿主解析/分配 → 预览表 9 列 + 合计/剩余现金 → 生成 `batchId` 一次提交；切走即清空。

### 20.7 测试

- 单元/服务/RPC/wiring：`pnpm test`（全量，股票与期货一起跑）。
- 离线端到端（真服务 + 真账本 + 假行情）：`tests/e2e/offline-basket.mjs`、`tests/e2e/futures-offline.mjs`。
- 浏览器端到端（真 React DOM + 真 bundle + 假 RPC，不启 DSH）：`tests/e2e/ui-panel.mjs`，设置 `UI_SHOTS=<dir>` 可截图；方法见 [tests/e2e/README.md](../tests/e2e/README.md)。
- 应用内验收：同步 profile → ⌘Q 重开后按 [futures-mvp.md](specs/futures-mvp.md) §4 走查。

### 20.8 已知取舍

- D9「当日 volume>0」缺数据源：分钟行的 volume 是分钟量，不能当日成交量，适配器不映射；volume 未知时按 `last>0` 视为有成交（不加 warning，避免每次预览都刷），未来合约索引补日成交量即可收紧。
- 实盘分钟行只给裸小写代码 + `exchange`，适配器按 `<code>.<EXCHANGE>` 归组并保留裸码兜底；`ft_v1_futures_ft_limit` 的 SHFE 整表分页会报 "missing pre-settlement price"，失败时按 `ts_code` 逐合约精确查、再退分钟（±1 tick 容差）。
- 按成交额计费的品种：SHFE 按千分比、DCE/GFEX 按万分比折算（RB 0.1‰、铁矿 1‱ 实测合理）；折算后超过 0.05% 的异常上游值不猜（INE 会把平今元/手填进费率字段），回退默认手续费并提示「费率单位异常」。有每手费时永远优先每手费；DCE/GFEX 仍待首个交易日用单手成交额复核。
- 日结算不把浮盈亏划入现金、不重写持仓成本；权益按收盘价重算。要更贴近实盘结算需单独一批改动账本语义。
- 重启后 `account()` 不取行情，marks 用上次落盘价，首个 5s tick 前显示的浮盈可能滞后；账本与重放不受影响。
- 涨跌停表失败仍没有负缓存：掉线期间每次预览会重试上游；合约索引已加 60 秒负缓存（掉线时不随 5 秒 tick 重试）。
- 期货 `closes` 逐合约串行；持仓很多时结算会变慢，后续可换批量 K 线接口。
- 批量不做卖出/再平衡/限价/盘后预埋/Agent 工具，逐步扩；客户端在预览成功时冻结 `batchId`，重试复用同一批。
- 股票/期货账户切换会卸载另一半仪表盘，表单、搜索和选中合约按设计重置；需要保留草稿时再单独做持久化。
- 预览请求本身失败（error 包络）不阻止提交，交由下单时的服务端校验兜底；业务拒单与 RPC 错误信息优先显示宿主给的完整中文原因。
- 窄屏（≤1100px）K 线/合约要素栏移到页签上方，交易表单会落在首屏下方；这是响应式取舍，宽屏保持左右分栏。

## 21 多账户（已实现）

> 需求与验收见 [specs/multi-account.md](specs/multi-account.md)；本节只写落地后的边界与取舍。

### 21.1 边界

- **账户 = 一本股票账**；期货仍是独立单账户（`futures`）。默认股票账户 id 仍是 `default`，旧账本零迁移。
- **插件对会话零知识**：没有 sessionId、没有绑定、没有「当前账户」服务端状态。调用方（面板或模型）显式指定账户名或 id；不指定即默认账户。
- 账户名允许重复（中文、1–16 字），`id` 是唯一可靠的句柄；重名时按名字解析会报错并要求 id。
- 账户元数据：`name`、`archived`（归档：从面板与对比页消失，并等同冻结——下单/重置/出入金/恢复账本被拒，错误码 `ACCOUNT_ARCHIVED`；已有挂单不撤销、仍撮合；可恢复归档，且不改写 `locked`）、`locked`（拒写：下单/重置/出入金/恢复账本；查询、撤单、导出照常；已有挂单不撤销、继续撮合，股票与期货一致）。账户笔记是另一回事：一整块自由改写的长文，存 `paper-trading/<id>/note.md`，整块覆盖、无时间戳、只读给「笔记」页，**模型没有工具入口**。
- 不提供删除：人/AI 直接删目录并从 `accounts.json` 去掉条目；两处必须一起删，否则启动时会被自动补登记或标记 `missing`。

### 21.2 组成

| 层 | 落点 |
| --- | --- |
| 注册表 | `$DSH_HOME/paper-trading/accounts.json`（v3；原子写；v1 的 `archived`/`bindings` 自动兼容，v2 的 `note` 已废弃） |
| 账户装配 | `AccountRegistry` + 每账户一个 `PaperService`；默认账户在 `apply` 时即建，其余按需 |
| RPC | 信封多一个可选 `account`；`accounts/*`（列表/新建/改名/归档/锁定）、`note/get`／`note/set`（账户笔记）、`compare/get` |
| 工具 | 账户/预览/下单/撤单/复盘 5 个加可选 `account`；新增 `paper_account`（15→16 个） |
| 行情 | `CachedMarketData` 统一挡在 port 前：按 symbol 的 TTL、microtask 单飞、失败负缓存；一个 scheduler tick 全部账户 |
| 面板 | 顶栏账户下拉 +「对比」页（归一化净值叠加 + 按收益排序的指标表）+「笔记」页（整页长文，自动保存） |

### 21.3 按需 tick（多账户不放大行情成本）

`tick` 只有两件事：撮合挂单、刷新持仓的展示价格（`markPrices` 不写账本）。日界与结算在 `advanceTo` 里按读取幂等补齐，不依赖 tick。因此：

- 宿主兜底 tick 传 `includePositions: false`：**没有挂单的账户一次行情都不取**（只推进时钟）；
- 面板轮询的 `tick` 仍带持仓，用于盯市展示；
- 成本 = 挂单涉及的去重标的数 × 频率，与账户总数无关。

### 21.4 明确不做

- 会话绑定、会话列表、按模型分账（模型属于会话，不属于账本）。
- 比赛模式：封榜、综合分、名次、基准指数。
- 期货多账户、跨账户转账、账户克隆、账户级自选。
- 多实例共享同一 `$DSH_HOME`（注册表无跨进程锁，约定单实例）。

## 附录 A：错误码与状态机

> M2 状态机见 §19.5；`partially_filled` 类型保留，当前撮合不产生。

订单状态：`queued → pending → filled`，以及 `canceled / rejected / expired`；只有 `pending` 能被 `tick` 改变，`queued` 在进入连续竞价后释放。

```
提交 ──风控/时段拒绝──▶ rejected
  ├─连续竞价 市价 / 已穿越限价──▶ filled
  ├─连续竞价 未穿越限价──▶ pending ──tick 穿越──▶ filled
  │                          └──撤单/收盘──▶ canceled / expired
  └─非连续时段限价──▶ queued ──进入连续竞价──▶ pending
```

![图 3 · 报单生命周期](figures/fig-3.png)

## 附录 B：与宿主既有能力的复用

| 能力 | 复用方式 |
| --- | --- |
| 行情与日 K | `ctx.ftshareData.call()`（MCP StreamableHTTP） |
| 面板位置 | 原生 `sidebar.panellist` + `main` 槽位 |
| 工具卡（待做） | `tool.call.toolview` 槽位 |
| 主题 | 宿主 CSS token + `--ft-*` 品牌层 |
| 数据目录 | `$DSH_HOME`（`DSH_HOME` 优先，`~/.dsh` 兜底） |
