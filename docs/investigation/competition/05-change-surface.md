# 一个进程 N 本账：插件侧改动面评估

> 前提（用户澄清）：本机**一个 DSH 进程**、N 个参赛 AI 会话、各自独立账本、一个窗口看榜单。上一轮"每人一个 `DSH_HOME`"不是主方案。
> 只读评估：paper-trading v0.7.3 源码 + DSH 宿主源码（`thirdparty/deepseek-harness`，只读）+ 一个同进程 N 账本实验（[league-feasibility.mjs](league-feasibility.mjs)，结果见 §1.3）。
> 已定事实不重查：账本/并发/时钟/工具全局注册见 [01-runtime-facts.md](../../docs/investigation/competition/01-runtime-facts.md)，行情额度与档位见 [03-market-fairness.md](../../docs/investigation/competition/03-market-fairness.md)，赛制缺口见 [02-product-gaps.md](../../docs/investigation/competition/02-product-gaps.md)。

---

## 0. 结论速览

| # | 问题 | 结论 |
|---|------|------|
| 1 | 另一个插件包能否自己起 N 个账户的 service | **能**：交易内核（`PaperService`/`AccountRepo`/`PaperScheduler`/行情适配器/日历）都在包根导出；缺的是"装配辅助"（home 路径、shortlist、工具注册辅助、port 类型）与"安全工具面"（7 个工具含 reset 参数，不能原样搬） |
| 2 | 共享一个 MarketDataPort 能否把上游压到 1× | **能压到"每标的每 TTL 一次"**，但不是自动的：`QuoteRefreshGate` 每 service 一份、适配器逐 symbol 串行且零缓存（`src/data/ftshare-market-data.ts:295-320`），必须在 port 包装层加 **TTL + 单飞 + 按 symbol 去重**；实测 3 账户 2 标的：共享缓存 2 次上游、各自缓存 3 次（§1.3） |
| 3 | 在 agent scope 遮蔽 `paper_stock_*` + deny `paper_ledger` | **可行**（scoped 注册遮蔽全局、`tools.restrict` 需 `agent.ctx`）；但更简单的是**不挂 paper-trading 行**，由 league 注册全局工具并用 `exec.agent` 分发到各自账户；7 个工具实现**不能原样复用**（都绑死单个 service，且 account 工具内建 reset） |
| 4 | 榜单面板 | **新写小面板**；现有 3634 行客户端是 module-loader 工厂（组件不导出、路由常量写死），只能整文件复制，复用价值低。榜单/详情只需 3 个只读 RPC，数据全在 `AccountView`/`ReviewView`/`dayEquity` 里，不需要拉行情 |
| 5 | 赛期锁定残留入口 | 若**不挂** paper-trading 行：只剩（a）league 自己的路由/工具面（自控）、（b）参赛者会话的 fs/shell 类工具与沙箱、（c）系统时钟、（d）直接改文件。若**挂了** paper 行：还多出 15 个全局工具（含 `paper_ledger`、两个 `reset`）与 `/api/ft-paper-trading` 全部 51 个 endpoint —— 后者的 exact route 一旦挂载，插件层无法注销/拦截，只能不挂 |
| 6 | A vs B | **A 新包复用**：中偏大（约 6–10 人日，隔离干净、默认不挂危险面）；**B 改 paper-trading**：大（约 8–14 人日，复用面板/工具但 51 endpoint + 面板 + 比赛模式 + 公开包发布连坐） |

---

## 1. 可复用性：包根导出够不够

### 1.1 包根现在到底导出了什么

`src/index.ts:42-60`（编译产物一致：`lib/index.d.ts:15-35`），且 `package.json:30-45` 的 `exports` 只开放 `.`、`./client`、`./contract`、`./package.json`、`./cordis.patch.yml`、`./locale/*`：

**值导出（另一个包 `import { ... } from '@dsh-ft/dsh-fft-paper-trading'` 可直接用）**
`PaperService`（`:43`）、`createPaperRpcHandler`（`:44`）、`createPaperRoute`（`:45`）、`PaperScheduler`（`:46`）、`AccountRepo`（`:47`）、`FtshareMarketData`（`:48`）、`FtshareFuturesMarketData`（`:49`）、`FtshareTradingCalendar`（`:50`）、`WeekdayTradingCalendar`（`:51`）、`UnavailableMarketData`（`:52`）、`FuturesService`/`FuturesError`/`createFuturesRpcHandler`/`FuturesRepo`/`UnavailableFuturesMarketData`（`:54-58`）、`contract` 与 `futures-contract` 的全部常量与类型（`:42,53`，含 `DEFAULT_ACCOUNT_ID`、`DEFAULT_SETTINGS`、`PAPER_ROUTE`、`PAPER_LEDGER_VERSION`、`AccountView`、`ReviewView`）。

**没有导出的（从包根拿不到，deep import 被 `exports` 挡住）**
`resolveDshHome/paperRoot/accountDir`（`src/store/paths.ts:8-29`）、`ShortlistStore`（`src/store/shortlist.ts:6`）、`registerPaperTools/registerFuturesTools/registerLedgerTools`（`src/agent/tools.ts:108`、`src/agent/futures-tools.ts:215`、`src/agent/ledger-tools.ts:69`）、`PaperError`（`src/service/errors.ts:3`）、`QuoteRefreshGate`（`src/service/quote-gate.ts:35`）、`probeDataSource`/`classifyDataProblem`/`friendlyDataNotice`/`FtshareSettingsLike`（`src/service/data-source.ts:20,56,131,161`）、port 类型 `MarketDataPort`（`src/data/market-data-port.ts:20`）、`TradingCalendarPort`（`src/data/trading-calendar-port.ts:5`）、`AccountStore`（`src/store/port.ts:12`）、`PaperServiceOptions`（`src/service/paper-service.ts:49`）、`FtshareDataLike`（`src/data/ftshare-market-data.ts:14`）、`SchedulerTimer`（`src/service/scheduler.ts:12`）。
（port/options 类型不导出也能用 `ConstructorParameters<typeof PaperService>[0]` 从导出类推导，**值**不行。）

### 1.2 三分类

| 类别 | 内容 | 依据 |
|------|------|------|
| **可直接复用** | `AccountRepo`（每个 accountId 一个，构造即 `eventsPath(home, accountId)`）、`PaperService`（构造参数 `repo/data/calendar/shortlist/settings/accountId/now/logger` 全是注入点）、`PaperScheduler`（`intervalMs` 可配）、`FtshareMarketData`/`FtshareTradingCalendar`（可全局单例）、`createPaperRpcHandler`（可作为"只读端点白名单"的现成实现）、`FuturesRepo`/`FuturesService`/`FtshareFuturesMarketData`、contract 全部类型/常量 | `src/store/repo.ts:41-43`、`src/service/paper-service.ts:49-58,96-100`、`src/service/scheduler.ts:26-55`、`src/data/ftshare-market-data.ts:172-180`、`src/service/rpc.ts:104-222`、`src/store/futures-repo.ts:100-102` |
| **需要新增导出（paper-trading 改 1 个文件、约 10–20 行）** | `resolveDshHome`（否则新包要复制 6 行 env 逻辑）；`ShortlistStore`（可选，不传则 `setShortlist` 抛 503：`src/service/paper-service.ts:808-810`）；port/options 类型别名（可选，能推导）；`probeDataSource`/`classifyDataProblem`（仅当新面板要复刻数据源徽标）；`PaperError`（仅当工具错误文案要一致） | 定义位置见 §1.1 |
| **只能复制/重写** | ① `apply()` 装配（`src/index.ts:66-210`）：service 构建、`ftshareData` 懒交换、route 注册、调度器启停、工具注册——没有导出，且必须按新包的安全面重写；② 7 个 `paper_stock_*` 工具定义（`src/agent/tools.ts:108-248`）+ 摘要渲染（`src/agent/format.ts:4-64`）+ `defineJsonTool` 包装（`src/agent/json-tools.ts:38-44`）——**account 工具内建 `reset/confirm/initialCash`**（`src/agent/tools.ts:48-50,117,121-124`），赛期不能原样暴露；③ 客户端面板（`src/client/index.js`，module-loader 工厂、组件不导出，见 §4.2）；④ 安全 RPC 白名单（`createPaperRpcHandler` 的 31 个 endpoint 里含 reset/deposit/withdraw/restore：`src/service/rpc.ts:116-133`，用它就必须在外层做 allowlist） | 同左 |
| **不能复用（语义写死）** | `createPaperRoute` 的路径写死为 `PAPER_ROUTE`（`src/service/route.ts:31-34`、`src/contract.ts:10`），新包要自己的 exact route（结构仅 66 行，照抄/自写均可）；`QuoteRefreshGate` 是每 service 实例的闸（`src/service/quote-gate.ts:11-12`），共享行情不需要它 | 同左 |

### 1.3 实测：一个进程起 3 本账 + 共享行情

脚本 `league-feasibility.mjs`（同目录），只用包根导出（`AccountRepo`/`PaperService`/`WeekdayTradingCalendar`），固定时钟 `now = 2026-11-19T10:00+08`，3 个 accountId（ai-1/2/3）各下一笔市价单（两只不同标的）：

```
shared   （3 个 service 共用 1 个带 TTL 的 port 包装）: 上游 quotes 调用 2 次
separate （每个 service 各包一层缓存）                : 上游 quotes 调用 3 次
两边结果一致：3 本账分别在 paper-trading/ai-1|ai-2|ai-3/events.jsonl，cash 各自 998994.99，互不干扰
```

结论：
- `PaperService` 的 `data`/`repo`/`accountId`/`now`/`settings` 都是注入点，**同进程 N 本账不需要改 paper-trading 的交易内核**；
- 上游调用从"N 个 service 各拉一次"变成"每个不同 symbol 每个 TTL 一次"（本例 2 个标的、2 次调用）；
- `now` 可注入（`src/service/paper-service.ts:56,99`），宿主现在的单账户装配没传（`src/index.ts:105,112-123`），新包可以统一时钟。

### 1.4 复用时的硬约束

- **装配层不能复用**：paper-trading 的 `apply()` 只服务"单账户双账本"，新包必须重写（约 200–300 行）。
- **跨包运行时值依赖属于规则边缘**：工作区插件规则是"运行时值不跨 feature 插件 import（只 `import type`），行为跨包走 Cordis 服务"（`.agents/skills/dsh-plugin-development/references/package-skeleton.md:17`）；`@deepseek-ai/*` 必须走 peerDependencies、不要进 dependencies（`dsh-fft-bundle/AGENTS.md:63-69`）。A 方案要 import `PaperService` 类，属于这条规则的灰区，需要 Lead 拍板；更规整的形态是 paper-trading 额外 `provide` 一个 `paperTrading` 服务（account registry）供 league 消费——那会变成"paper-trading 也要改"，A/B 的差距因此缩小。
- **挂载语义**：`dsh.bundle.patch` 只在 profile 已启用的 bundle 层生效（`thirdparty/deepseek-harness/packages/boot/app-boot/src/profile-context.ts:57-76`）；因此"league 依赖 paper-trading 包但不启用它的 bundle"时，paper-trading 的 `apply()`/路由/工具/面板都不会出现，只作为库被 import。注意"新 bundle 依赖会自动激活"（`packages/boot/app-boot/src/profile-plugins.ts:97,108-117`）只作用于 **profile 顶层的依赖**；嵌套在 league 的 `dependencies` 里的 paper-trading 不会被列进 profile bundle 列表——这一点需要在装包时实测确认，不能只靠推断。
- 一个包只能托管一个"有浏览器半"的插件行，行名必须是包根（`packages/client/modules/src/index.ts:844-868`）；league 的浏览器半只能挂在 `@dsh-ft/dsh-fft-league` 自己的全局行上，**不能塞进 preset**（`dsh-fft-bundle/packages/dsh-fft-bundle/cordis.patch.yml:16-20,38-41`）。

---

## 2. 共享行情：能不能压到 1×

### 2.1 现状的放大源（即使共用同一个 port）

| 层 | 事实 | 后果 |
|----|------|------|
| `QuoteRefreshGate` | 每 `PaperService` 一份（`src/service/paper-service.ts:92`；`src/service/quote-gate.ts:11-12,35-58`） | N 个 service 各自按 5s/300s 放行，互不知情；闸门只约束"自己多久调一次"，不合并 |
| 适配器 | `quotes()` 对 unique 后的**每个 symbol 串行**调用 `quoteFor`（`src/data/ftshare-market-data.ts:295-320`），免费档每个 symbol 1–2 次上游（实时接口尝试 + 日K回退，`:222-261`） | N 账户持相同标的时，每个账户都各拉一次；不同标的按并集线性增长 |
| 服务层 | 只有 tick 级的最近报价快照（`src/service/paper-service.ts:92-93,671-697`），**没有跨调用缓存** | 预览/下单/日界/面板各自再拉 |
| 适配器元数据 | `known`（工具清单）与停牌列表缓存是**每适配器实例**（`src/data/ftshare-market-data.ts:175-177,183-195,329-344`） | 共享一个适配器 → 工具清单 1 次、停牌列表 1 次/日；每服务各建一个适配器 → ×N |
| 交易日历 | 按自然年缓存 + 失败退避 + 同键单飞（`src/data/ftshare-trading-calendar.ts:90-103,112-114`） | 共享一个实例即 1 次/年，可放心共用 |

### 2.2 缓存加在哪、必须保留哪些语义

- **落点：新包的 port 包装层**（`PaperService` 的 `data` 是构造参数，`src/service/paper-service.ts:50`）。paper-trading 的装配层不可复用，也不该改产品去加缓存（那会影响单账户用户）。
- 需要按函数缓存：`quotes`（key=symbol，批量入参拆成 per-symbol；TTL 最短）、`dailyBars`（key=symbol+limit；TTL 要兼顾 15:00 收盘取当日 bar——`buildClose` 会 `fetchBars(symbols,12)` 再用当日 bar 做收盘价：`src/service/paper-service.ts:199-210,212-247,258-271`）、`minuteBars`（key=symbol+date）、`search`/`marketList`（短 TTL，可选）。
- 必须 **单飞（in-flight 去重）**：调度器 tick 与参赛者的 `paper_stock_*` 工具会并发打同一个 symbol；只做 TTL 不做单飞仍会重复出站。建议全场**一个** `PaperScheduler`（`intervalMs` 可配，`src/service/scheduler.ts:26-55`）顺序 tick N 个 service：tick 内第一个 miss 拉取、其余账户命中缓存，天然把一轮刷新压成 `S` 次出站。
- 必须原样透传 `QuoteResult{state,notice,noticeCode}` 与 `Quote{source,marketTs,prevClose,status}`：`source` 决定 tick 闸门的 live 判定（`src/service/paper-service.ts:692-695`，`'daily-bar'`/`'manual'` 会降级到 300s），`prevClose` 决定涨跌停检查（`src/core/risk.ts:64-70`），`marketTs` 决定能否成交（`src/core/matching.ts:19-22`）。
- **失败也要负缓存**：paper-trading 没有失败缓存（03 文档 §1.3）；N 账户共享同一个失败 symbol 时，每次 miss 都会重试 → 额度耗尽后仍持续出站。建议失败 TTL 60–300s（与降级档同量级）。
- `dailyBars` 不宜长 TTL：日界要用当日 bar；可做 60–300s 的短 TTL，让"预览→下单→日界"共享一两次调用，同时不把收盘价钉死在上午的缓存上。

### 2.3 额度算式（免费档 500 次/24h/出口 IP）

记：
- `T` = 报价缓存 TTL（秒）；交易时段 237 分钟 = 14,220 秒（09:30–11:30 + 13:00–14:57）
- `S` = 全部参赛者在场标的的**去重并集**（持仓或挂单中的 symbol；无仓无单的账户 tick 不发请求，`src/service/paper-service.ts:185-186,679-681`）
- `c` = 每标的每次刷新上游调用数：**1**（只走日K回退）~ **2**（先试实时接口 401 再回退，03 文档口径）
- 额外固定成本 ≈ `4S`/交易日（开盘/收盘边界各 1 次/标的、昨收回填 1 次/标的；另加工具清单 1 次/进程、停牌列表 1 次/日；预览/下单命中缓存时不再增加）

```
每交易日上游调用 ≈ S × (14220 / T) × c + 4S
```

| 场景 | S | T | c=2 | c=1 | 占 500 额度 |
|------|---|---|-----|-----|------|
| 10 AI，各持 2 只 | 20 | 1800s（30min） | 20×(7.9×2+4) ≈ **396** | ≈ 238 | 79% / 48% |
| 10 AI，各持 2 只 | 20 | 2400s（40min） | ≈ 316 | ≈ 198 | 63% / 40% |
| 10 AI，各持 1 只 | 10 | 1200s（20min） | 10×(11.85×2+4) ≈ 277 | ≈ 159 | 55% / 32% |
| 10 AI，各持 3 只 | 30 | 1800s | 30×(15.8+4) ≈ 594 | ≈ 357 | **超** / 71% |
| 20 AI，各持 1 只 | 20 | 2400s | ≈ 316 | ≈ 198 | 63% / 40% |
| 20 AI，各持 2 只 | 40 | 3600s（60min） | 40×(7.9+4) ≈ 476 | ≈ 318 | 贴线 / 64% |

（对照 03 文档的 1,350/10 人：那是"无跨账户去重 + 每人各自满场刷新"的口径；共享缓存的设计目标就是把它变成上表。数字是量级估算，`c` 的取值取决于匿名清单里是否列实时接口，赛前需按 03 文档 §1.2/§1.4 实测。）

### 2.4 要压进 500 的参数建议（10 个 AI、免费档）

- **tick/报价 TTL**：调度器 300s 一跳（与降级档一致，`src/service/quote-gate.ts:26`），报价缓存 TTL **1800s（30min）**；即同一标的的成交/估值价最多 30 分钟一换，且**同 symbol 对所有账户是同一个价**（顺带缓解"不同时点取价"的公平性问题）。
- **持仓上限**：每人 ≤2 只（S≤20）；想每人 3 只要么把 TTL 拉到 40–60min，要么批量化改造（见下）。
- **下单频率**：≤10 笔/人/交易日；`dailyBars` 缓存 60–300s 可把"预览+下单"的昨收回填从 2 次压到约 1 次/标的/窗口。
- **面板**：榜单/详情**不得**调用 `market/quote` 之类取价端点（每查一次冷缓存 = 1–2 次上游）；榜单轮询 10–30s 只读账户视图即可（`account()` 不拉行情：`src/service/paper-service.ts:119-121,136-139`，只有日界才取价 `:294-333`）。
- 预期：20 标的 × 半小时一换 ≈ 396 次/日（c=2）或 238 次/日（c=1），留出额度给盘中偶发查询。
- 若要进一步降：适配器批量化（`ft_v2_stock_candlesticks_batch` 单次 20 只，见 03 文档 §1.2）能把每次刷新的上游从 S 次变成 ceil(S/20) 次；但适配器在 paper-trading 内（`src/data/ftshare-market-data.ts:295-320`），要么改 paper-trading、要么新包自带一份（约 600 行，含符号/字段归一化）——这是 A/B 方案对比里的一个隐藏成本。
- 期货若也开赛：合约索引按交易日缓存（`src/data/futures-market-data.ts:341-360`，落盘路径写死 `$DSH_HOME/paper-trading/futures/contracts.json`：`:854-865`），多账户共享一个适配器时约 1 次/交易日/交易所。

---

## 3. 参赛者工具面与身份绑定

### 3.1 两种可行机制（都已在宿主源码里被现成插件使用）

**机制 1（推荐给 A 方案）：全局工具 + `exec.agent` 分发**
- 工具执行上下文带调用方 Agent：`ToolExecutionInput.agent?: Agent`（`thirdparty/deepseek-harness/packages/core/tools/src/index.ts:339-340`，由 agent loop 设置），工具体 `execute(args, exec)` 可读 `exec.agent`；现成插件就是这么取调用者的（`packages/experimental/tool-agent-team/src/index.ts:207`）。
- Agent 的公开身份只有 `id: SessionId`（`packages/core/agent/src/types.ts:15-18`），所以 **league 自己维护 `agent.id → accountId` 映射**：首次调用 `league_join`（或第一条 `paper_stock_*`）时分配/认领账户，之后 7 个工具按 `exec.agent.id` 取对应的 `PaperService`。
- 这条路**不需要** scoped 注册、不需要遮蔽全局工具、不受 `paper_trading` 工具重名影响（前提：paper-trading 行不挂）。
- league 也可以**自己创建参赛会话**：`ctx.agents.create({ sessionId, ... })`（`packages/core/agent/src/index.ts:393`），创建时即持有 `agent.id ↔ 参赛者名` 的确定映射；`ctx.agents.list()`（`:588`）可枚举现有会话。代价是参赛会话的输入/提示词由 league 管理。

**机制 2（若 paper-trading 行已挂，或想按 agent 收窄）：agent scope 注册 + 遮蔽 + deny**
- 根插件可以监听 `agent/created`（串行、creation 解析前完成，`packages/core/agent/src/runtime-types.ts:250-261`），并通过 `agent.ctx.tools.register(...)` 注册**同名 scoped 工具**；scoped 注册遮蔽同名全局（`packages/core/tools/src/index.ts:1066-1067,1210`），现有插件就这么做（`packages/experimental/tool-agent-team/src/index.ts:169-180`、`packages/context/file-reference-local/src/index.ts:92-93`）。
- `agent.ctx.tools.restrict({ deny: ['paper_ledger'] })` 可对单个 agent 掩掉全局工具；**必须** `agent.ctx`（`packages/core/tools/src/index.ts:1105-1112`），空 filter 会抛、名字必须存在于继承面（`:1114`），所以先取 `ctx.tools.schemas(scopeOf(agent.ctx))` 的交集再 deny；`agent/created` 是串行监听，监听器抛错会让 agent 创建失败（`runtime-types.ts:250-258`），必须自己 try/catch；工具晚到（MCP 重连）要监听 `tools/change`（声明 `core/tools/src/index.ts:209`，发射 `:836`）。
- 同名 scoped 工具与全局 paper 工具**并存**时，模型看到的是 scoped 版本；`paper_ledger` 这类只能 deny（没有替代实现）。

### 3.2 需要哪些 service 方法/导出

7 个 `paper_stock_*` 工具实际用到的 `PaperService` 公共方法（全部已 public，随类一起导出）：
`account()`、`orders()`、`trades()`、`reset()`（赛期必须去掉）、`marketStatus()`、`search()`、`quote()`、`preview()`、`place()`、`cancel()`、`review()`（`src/agent/tools.ts:113-248` 的实现逐条对应 `src/service/paper-service.ts`）。这些方法本来就是 public，随 `PaperService` 一起从包根导出，**不需要额外导出方法**；真正缺的导出只有工具注册函数本身（`registerPaperTools`）与 §1.2 列出的辅助项。

**但 7 个工具实现不能原样复用**：
- 它们 `registerPaperTools(tools, service)` 绑死一个 service 实例（`src/agent/tools.ts:108`），函数本身没导出；
- `paper_stock_account` 的参数里内建 `reset/confirm/initialCash`（`src/agent/tools.ts:48-50,61,117,121-124`），赛期必须删；`paper_futures_account` 同（`src/agent/futures-tools.ts:56-57,220-241`）；
- 工具输出依赖摘要渲染（`src/agent/format.ts:4-64`）与 JSON 归一化（`src/agent/json-tools.ts:38-44`），两者都没导出。

所以 A 方案有两条子路：
- **A1**：paper-trading 新增导出（并可选加 `allowReset` 之类的参数化工厂），league 直接调用 → 复制量最小，但 paper 要改（公开包，见 §6）；
- **A2**：league 复制 `tools.ts`/`format.ts`/`json-tools.ts` 约 350 行并改造成"按 `exec.agent` 分发 + 无 reset + 无 price"，同时保持工具名 `paper_stock_*` 不变。这是 A 方案的主要复制成本，但一次完成后与 paper 发布解耦。

另外：`exec.agent` 只保证"哪个 agent"，不提供参赛者名字。`AgentOptions` 只有 provider/model 等（`runtime-types.ts:26-35`），`SessionStartSource` 只有 startup/resume/clear/compact（`:125`）——**league 需要自己的报名/取名环节**（join 工具参数、或面板里由操作者把会话映射到名字），不能指望 DSH 会话标题。

### 3.3 参赛者身份与账本的衔接

- 每个 accountId 的账本天然独立（`src/store/paths.ts:20-29`），这是"每人一本账"的现成基础；
- 账本事件无 actor 字段（`src/core/types.ts:126-155`），所以"谁下的单"由 **accountId = 参赛者** 承担；同一 accountId 同时只应绑定一个 agent（双绑 = 回到共账，只是缩小到两人）。
- 新包应在自己的路由里记录"agent.id ↔ accountId ↔ 参赛者名"的映射（内存 + 落盘），并在 JOIN 时拒绝已占用账户。

---

## 4. 榜单面板：新 RPC 与复用取舍

### 4.1 需要的只读 RPC（新包里自建一条 exact route）

| endpoint | 返回 | 数据来源（全部现成） |
|----------|------|----------------------|
| `league/board` | 每个参赛者：accountId/名字、equity、cash、marketValue、pnl、pnlPct、todayPnl、netCashFlow、持仓数、tradeDate、blocked、是否已连接 agent | `PaperService.account()` → `AccountView`（`src/contract.ts:146-166`、`src/core/views.ts:95-123`） |
| `league/member` | 单人名下：account、orders、trades、review（权益曲线/回撤/成交统计）、逐日报告 | `account()/orders()/trades()/review()/dailyReport()`；`dailyReport` 只读 `dayEquity`，不打行情（`src/service/paper-service.ts:892-930`） |
| `league/status` | 比赛时段/状态、数据源档位（free/configured）、最近失败、榜单更新时间 | 时段用 `marketStatus()`；数据源可用 `probeDataSource`（未导出，需新增导出或新包照抄 40 行，`src/service/data-source.ts:56-118`） |

- 这 3 个端点都**只读**，不提供 reset/deposit/withdraw/restore，也不提供 `market/quote`；与 paper-trading 的 51 个 endpoint（`src/service/rpc.ts:104-222`、`src/service/futures-rpc.ts:73-141`）形成最小安全面。
- 如果想少写：`createPaperRpcHandler(service)`（已导出）可以按账户实例化，再由 league 的 dispatcher 做 **allowlist**（只放 `account/get`、`list/orders`、`list/trades`、`review/get`、`review/daily`、`market/status`）；但注意 handler 本身含危险 endpoint（`src/service/rpc.ts:116-133`），白名单必须写成"允许清单"而不是"拦截清单"。
- 路由壳必须自写：`createPaperRoute` 的 path 写死（`src/service/route.ts:31-34`），照它 66 行改一个 path 即可；鉴权由 DSH connection 负责（exact route 仅 owner 可达，`packages/client/connection/src/rpc-host.ts:219-221`），同源浏览器窗口可访问。

### 4.2 复用 3634 行客户端 vs 新写小面板

**不能复用组件**：
- `src/client/index.js` 整个文件是 `window.__ModuleLoader__.load({ id: '@dsh-ft/dsh-fft-paper-trading', factory })`（`:1-4`），`factory` 内部定义一切，只导出 `apply`/`inject`（`:3629-3631`）；没有导出任何 React 组件、表格或数据层。
- 它把路由写死为 `ROUTE = '/api/ft-paper-trading'`（`:10`），面板注册 id 为 `'ft-paper-trading'`（`:3567`），且它的浏览器半**只有 paper-trading 行被挂载时才会被模块扫描加载**（扫描的是宿主 Loader 的行，`packages/client/modules/src/index.ts:2-16,652-655`）。
- 如果 paper-trading 行不挂，该面板根本不会加载；如果挂了，它是"单账户全局面板 + 交易表单 + reset/资金按钮"，正好是赛期要避开的东西。

**取舍**：
- 新写小面板：注册两个槽 `sidebar.panellist` + `main`（与现有面板同一契约，现有实现见 `src/client/index.js:3606-3615`；宿主契约 `packages/client/ui-sidebar/src/client/contract/slots.ts:35`、`packages/client/ui-layout/src/client/index.ts:73`），申报自己的 id；挂载时拉一次 `league/board`、轮询刷新，点开某人再拉 `league/member`。没有交易表单、K 线、资金按钮，估算 400–700 行（含样式）。
- 复制现有面板改造：3634 行里 95% 是股票/期货交易 UI 与 K 线槽，删改成本高于新写；唯一可借鉴的是格式化/表格样式（`src/client/index.js:37-90` 等）。
- 数据桥只有自建 HTTP route + 轮询这一条低成本路（不能新增 `ctx.remote` 命名空间/转发事件；推送要自建 WS：DSH 插件 skill `references/client-panels.md:29,38-39`）。榜单 10–30s 轮询足够。

---

## 5. 赛期锁定的残留入口清单

### 5.1 A 方案（arena profile 只挂 `dsh-fft-league` 行，不挂 `dsh-fft-paper-trading` 行）

| 入口 | 是否可达 | 最小封法 |
|------|----------|----------|
| league 自己的 route | 可达（owner 浏览器） | 只读 allowlist，绝不注册 reset/deposit/withdraw/restore/ledger 类 endpoint（§4.1） |
| league 自己的工具 | 可达（参赛 agent） | 7 个交易工具不含 reset/initialCash/price；不注册 `paper_ledger`；`account` 只读 |
| `paper_ledger` 全局工具 / `paper_stock_*` 全局工具 / 面板 | **不可达**（行未挂载 → apply 不运行；客户端扫描不到，`packages/client/modules/src/index.ts:2-16`） | 不挂即封；paper-trading 包只作为库被 import |
| `/api/ft-paper-trading` 路由 | **不存在**（`apply` 未运行，`src/index.ts:196-202` 不执行） | 同上 |
| 参赛会话的 fs/shell/terminal/MCP 工具（改 `$DSH_HOME/paper-trading/*`、`~/.dsh/.env`、改凭据） | 取决于会话 preset 与沙箱策略：本机当前会话是 `workspace-write`，`$DSH_HOME` 在 workspace 之外会被拒绝；但策略随 profile/preset 可变，`danger-full-access`/放开的 preset 不拒绝 | 赛事 preset 去掉 fs/shell 写工具，或 per-agent `tools.restrict({deny:[...]})`（§3.1 机制 2）；沙箱策略与会话级，不是插件级 |
| 直接改账本 JSONL（明文、无签名，01 §4.6） | 只要进程/会话能写文件就可写 | 插件层只能赛后审计：账本哈希 + 离线重放 + 与行情比对；OS/容器层可把 `$DSH_HOME/paper-trading` 设只读或独立用户 |
| 系统时钟（改时间伪造成交/结算，01 §4.1） | 可达 | 插件层无解；需 OS/VM 层限制或统一外部时间源（服务现在不接外部时钟，`src/service/paper-service.ts:99`） |
| 行情档位/Key（免费档 vs 实时档混赛） | 可达（`$DSH_HOME` 配置） | 赛前统一配置 + `probeDataSource` 检查；插件不提供档位开关（`src/contract.ts:34-55` 无档位字段） |
| 另一个 DSH 进程共用同一个 `$DSH_HOME` | 可达 | 跨进程会撞 seq 锁账户（01 §3.2）；赛事只许单实例，或用不同 HOME |

### 5.2 若 paper-trading 行也被挂载（bundle 已启用/用户已装）

| 入口 | 事实 | 最小封法 |
|------|------|----------|
| 15 个全局工具 | `paper_ledger` 可 restore（`src/agent/ledger-tools.ts:78-124`）；`paper_stock_account` 可 reset+改初始资金（`src/agent/tools.ts:48-50,121-124`）；`paper_futures_account` 可 reset（`src/agent/futures-tools.ts:56-57,220-241`） | 在 `agent.ctx` 上 `restrict({deny:['paper_ledger','paper_futures_*']})`；`paper_stock_*` 用 scoped 同名安全工具遮蔽（§3.1 机制 2） |
| `/api/ft-paper-trading`（51 endpoint，含 reset/deposit/withdraw/restore） | `createPaperRpcHandler` 全量暴露（`src/service/rpc.ts:116-133`、`src/service/futures-rpc.ts:80-97`）；exact route 挂上后 owner 可用，其他插件无法注销/拦截（connection 只有 `register`，重复 path 注册直接抛错：`packages/client/connection/src/rpc-host.ts:115-119,219-221,245-247`） | 插件层**没有**最小封法；要么不挂该行，要么改 paper-trading 加"比赛模式"开关（= B 方案） |
| paper-trading 面板 | reset/资金按钮对能打开该窗口的人可见（`src/client/index.js:3310,3335,3448`） | 不挂该行或改造面板 |
| 已有账本数据 | `default` 账户的旧账与快照会被新面板显示/可恢复（若行挂载） | 不挂行；league 用自己的 accountId 命名空间 |

**一句话**：A 方案最大的结构优势是"危险面根本不挂载"；B 方案把危险面留在同一插件里，赛期锁定必须逐个 endpoint/工具加开关，成本与回归面都更大。

---

## 6. A vs B：对比与工作量分档

| 维度 | A. 新包 `dsh-fft-league` 复用 paper-trading | B. 直接改 paper-trading 加比赛模式 |
|------|------------------------------------------|------------------------------------|
| 交易内核（账本/撮合/费用/T+1/日历） | 全部复用，零改动 | 全部复用，内部改动 |
| 危险面（reset/restore/出入金/paper 路由/面板） | 默认**不挂载**；天然最小 | 必须保留（产品面），靠开关与 endpoint/工具门禁收敛 |
| 需要改 paper-trading 的量 | 视子路：A1 加导出/服务（约 20–60 行，但触发公开包发布）；A2 零改动，但要复制 tools/format/json-tools 约 350 行 | 分账户（51 endpoint + 15 工具 + 3634 行面板）≈ 2–5 人日（01 文档 §2.4）+ 比赛模式（锁定/榜单/actor）+ 共享行情缓存 |
| 新包自身代码量（粗估） | 装配 ~250 行、共享行情缓存 ~200 行、工具 ~350 行、RPC ~150 行、身份/榜单 ~200 行、客户端面板 ~500 行、测试 ~400 行 → **约 1.5–2k 行** | 增量改动 ~1–2k 行（分散在 10+ 个既有文件） |
| 发布风险 | 新包独立版本；paper-trading 若走 A2 零改动 | paper-trading 是 npm 公开包（发版不可撤回、README 双语/测试矩阵/`publish.yml` 连坐：`dsh-fft-bundle/AGENTS.md:89-95`） |
| 依赖/规则风险 | 跨包运行时值依赖属灰区（§1.4）；与 paper-trading 演进要手动同步 7 工具 schema | 无跨包问题；但改变单账户产品的默认行为/维护面 |
| 赛事锁定 | 天然干净 | 需要把"只读/禁 reset/禁出入金/禁 restore"广播到所有 endpoint 与工具，漏一个就是一条作弊路径 |
| 与既有 bundle/用户共存 | arena profile 用独立组合；普通用户不受影响 | 普通用户与赛事变体在同一包，回归风险外溢 |
| 行情 1× | 新包 port 包装（§2.2），与 B 无差别 | 同样需要包装层 |
| **工作量分档** | **中偏大：约 6–10 人日**（含共享缓存与面板；不含签名/赛期审计/外部时间源） | **大：约 8–14 人日**（01 的 2–5 人日分账户 + 3–5 比赛模式 + 1–2 共享缓存 + 1–2 面板，另加公开包回归与发布） |

**判断依据**：
- A 不"小"，因为 N 账本只是起点，真正的工作量在共享行情缓存、7 个安全工具的复制/改造、身份绑定、榜单面板；这些 B 也全部要做。
- B 比 A 更大，主要差在"把单账户产品改成双形态"的兼容与发布成本，以及 51 个 endpoint / 15 个工具逐个加门禁的回归面。
- 两者都**不解决**系统时钟、本地改文件、行情混档这三类问题（01 §4、03 §2）——那是插件之外或账本信任模型层面的改动，不计入上表。

---

## 附：本轮临时产物

- `league-feasibility.mjs`：同进程 3 本账 + 共享/不共享行情缓存实验（结果 §1.3；复跑会在同目录生成 `tmp-league-*` 实验账本）。
- 未实测、只在源码层确认的点：① "嵌套依赖的 bundle 不会自动激活"需装包实测；② `agent.ctx` 在 `agent/created` 里注册 scoped 工具/restrict 的行为按宿主源码与现成插件推断（`tool-agent-team`、`file-reference-local`），本仓无对应 e2e；③ 免费档 `c=1` 还是 `c=2` 取决于匿名工具清单，需按 03 文档 §1.2/§1.4 实测。
