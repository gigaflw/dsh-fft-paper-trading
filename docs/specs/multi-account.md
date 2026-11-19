# 模拟盘多账户：需求规格

> 状态：需求（2026-11-19）；决策背景见 [ai-trading-competition.md](../investigation/ai-trading-competition.md) §12。
> 一句话：把「一个进程一本股票账」升级成「一个进程 N 本股票账 + 会话绑定 + 对比页」，让用户能同场跑多个策略并对比，也让一次性 AI 比赛可以直接用它出榜。
> 不做独立赛事包、不做独立 profile、不要求用户安装任何新 npm 包。

## 1 背景与判断

- 现状：股票账户 id 硬编码 `default`（`src/index.ts:69`），期货 `futures`（`src/index.ts:111`）；工具在根 ctx 全局注册，同一 DSH 内所有会话共用一个账户（`src/index.ts:204-209`）。
- 但账户维度在存储与服务层已经参数化：`accountDir(home, accountId)`（`src/store/paths.ts:20-29`）、`AccountRepo` 构造即按 id 落目录（`src/store/repo.ts:41-43`）、`PaperService` 的 `accountId` 是构造参数（`src/service/paper-service.ts:49-58,98`）。**账本格式、迁移、快照、恢复都不用改。**
- 两个诉求都指向同一件事：
  - 个人：跑多个策略、对比净值 → 需要同一进程多本账 + 同一 tick 同一价；
  - 一次性 AI 比赛：6 个模型各一本账、出榜 → 同一件事，只是账户由提示词指定。
- 因此本规格只做「多账户」，**不为比赛写任何持久代码**（比赛用名册 + 提示词 + 赛后核验脚本，见 investigation §12.3）。

## 2 目标与非目标

**目标**

- 同一进程内 N 本股票账（v1 上限 20），各自初始资金、独立账本与复盘。
- 会话 ↔ 账户绑定：模型在对话里绑定一次，之后该会话所有 `paper_stock_*` 落到该账户；未绑定回落 `default`（旧行为不变）。
- 共享行情：N 个账户一次 tick 内对同一标的最多一次上游调用；同一 tick 内所有账户用同一报价。
- 面板：账户切换器（当前资产内）+「对比」页（净值曲线叠加 + 指标表 + 按收益排序）。
- 账户元数据：自定义中文名、创建/重命名/归档/锁定。
- 完全向后兼容：旧账本不改、旧会话行为不变、不迁移数据。

**非目标**

- 期货多账户（v1 期货仍单账户 `futures`；registry 用 `kind` 预留）。
- 跨账户转账、账户克隆/按日 fork、账户间比赛规则。
- 赛事专用守卫、封榜、排行榜徽标（比赛用对比页 + 赛后脚本）。
- 多机/远程访问、账户级自选（`shortlist` 仍为 home 级）。

## 3 用户故事

**个人**

1. 我在对话里说「新建一个账户叫价值组，100 万」→ 账户建好，面板出现。
2. 我在 A 会话说「用价值组账户」→ A 会话之后的下单都进价值组；B 会话说「用动量组」→ 各走各的。
3. 我打开「对比」页 → 两条净值曲线归一化叠加，表格按收益排序，能看回撤与成交笔数。
4. 我锁定价值组账户 → 它只能看不能交易（防我误操作）。

**一次性比赛**

1. 我建 6 个会话（不同模型），每个会话提示词里写「你的账户是 p3」。
2. AI 绑定后交易；我打开对比页就是榜单。
3. 赛后我跑一次性脚本核验账本、归档账户。

## 4 概念与数据模型

### 4.1 账户

| 字段 | 说明 |
| --- | --- |
| `id` | 内部稳定标识，即目录名。旧账户保留 `default` / `futures`；新建为 `acc-<6 位 base36>`（与显示名解耦，避免中文目录名的问题） |
| `kind` | `stock` / `futures`。v1 只有股票可新建 |
| `name` | 显示名，自定义中文，1–16 字符，同一 `kind` 内唯一；留空时用 `id` |
| `createdAt` | ISO 时间 |
| `archived` | 归档：从选择器隐藏、不可绑定、读写只允许只读查询 |
| `locked` | 锁定：拒绝下单/撤单以外的写操作（见 §6） |

旧账户默认名：`default → 默认账户`、`futures → 期货账户`。

### 4.2 注册表文件

`$DSH_HOME/paper-trading/accounts.json`（原子写：临时文件 + rename，与 `EventStore` 同套路）：

```json
{
  "version": 1,
  "updatedAt": "2026-11-19T08:00:00.000Z",
  "tickMs": 5000,
  "lockBindings": false,
  "accounts": [
    { "id": "default", "kind": "stock", "name": "默认账户", "createdAt": "…", "archived": false, "locked": false },
    { "id": "futures", "kind": "futures", "name": "期货账户", "createdAt": "…", "archived": false, "locked": false },
    { "id": "acc-3f9ka", "kind": "stock", "name": "价值组", "createdAt": "…", "archived": false, "locked": false }
  ],
  "bindings": { "session-7f3a…": "acc-3f9ka" }
}
```

- 只有宿主进程写它；面板与工具都经注册表服务改，不直接落盘。
- `bindings` 以 sessionId 为键；会话不存在（重启/删除）时绑定自然失效，下次读时清理。
- 文件损坏/不可解析：退化为「只有 default + futures」并在面板 banner 提示，不阻塞交易。

### 4.3 账户视图

`AccountView` 增加 `name` 字段；其余字段不变（`src/contract.ts:146-166`）。对比页数据见 §8。

## 5 会话绑定

### 5.1 解析顺序（每次工具调用）

1. 取 `exec.agent?.id`（`ToolRunContext.agent`，`packages/core/tools/src/index.ts:339-340`）；
2. 有绑定 → 用该账户（`kind` 必须匹配，否则报错，不静默回落）；
3. 无绑定 → 该 `kind` 的默认账户（`default` / `futures`）；
4. 账户已归档 → 报 `ACCOUNT_ARCHIVED`；已锁定 → 交易类操作报 `ACCOUNT_LOCKED`，查询照常。

### 5.2 绑定语义

- 绑定由模型通过 `paper_account { action: "bind", name }` 触发，也可由面板对「当前选中账户」执行「解除全部会话绑定」。
- **重新绑定**：默认允许（个人便利：换个说法就换账户）；`lockBindings: true` 时只允许首次绑定，之后只能由人在面板改（比赛用，手改一行 JSON 或点面板按钮）。
- 绑定是会话级、跨进程重启有效；同一会话只能绑一个账户；同一账户可被多个会话绑定（个人场景允许，比赛场景靠规则避免）。
- 绑定记录变更写日志（`logger.info`），不写入账本事件（账本是交易事实，不是会话元数据）。

## 6 账户生命周期

| 操作 | 语义 | 入口 |
| --- | --- | --- |
| 创建 | 生成 id + 目录；沿用当前默认初始资金或指定金额；首次访问自动写 `account.opened` | `paper_account create`、面板「新建账户」 |
| 重命名 | 只改注册表显示名，不动账本 | `paper_account rename`、面板 |
| 归档 | `archived=true`；从选择器隐藏；不可绑定；已有绑定的会话调用报错 | `paper_account archive`、面板 |
| 锁定 | `locked=true`；拒绝 `order/place`、`account/reset`、`account/deposit`、`account/withdraw`；允许撤单、查询、导出 | `paper_account lock/unlock`、面板 |
| 解归档 | 允许（仅面板） | 面板 |

限制：股票账户 ≤ 20；名字冲突拒绝（`ACCOUNT_NAME_TAKEN`）；归档账户不计入上限。

## 7 行情与 tick

**目标**：N 个账户不放大上游调用；同一 tick 内同一标的同一报价。

- 新增 `CachedMarketData`（包装 `MarketDataPort`，`src/data/market-data-port.ts`）：
  - `quotes`：按 symbol 缓存，TTL = `tickMs`；单飞（同 symbol 并发只出站一次）；失败负缓存 `max(tickMs, 60s)`；
  - `dailyBars`：按 symbol 缓存，TTL = `max(tickMs, 60s)`；`marketTs`/`source`/`prevClose`/`state`/`noticeCode` 原样透传；
  - `minuteBars`/`search`/`marketList`：按 (symbol, date) / query 短 TTL 缓存（30s）。
- **一个** `PaperScheduler` 驱动全部账户：按 `tickMs` 顺序 tick 每个 service，先 tick 的账户负责冷缓存，其余命中；同一 tick 内共享同一个 `now`。
- `tickMs` 默认 5000（保持现状语义），可调 1000–300000。降级档（免费行情）仍由各 service 的 `QuoteRefreshGate` 拉长到 300s，缓存不干预。
- 端到端效果：N 个账户、每账户持 2 只、同一集合 = 每标的每 `tickMs` 一次上游，与单账户相同。

## 8 接口（RPC）

### 8.1 信封

`{ endpoint, payload, account? }`，`account` 可为 id 或显示名，缺省 = 默认账户。所有现有股票端点在解析后作用于该账户的 `PaperService`；行情/搜索类端点忽略 `account`。

`createPaperRpcHandler(service)` 改为 `createPaperRpcHandler(resolve, options)`，`resolve(account?) → PaperService`；`PaperRpcHandler` 增加可选第四参 `account?: string`（旧调用方式保持兼容）。

### 8.2 新增端点

| endpoint | 入参 | 返回 |
| --- | --- | --- |
| `accounts/list` | — | `{ accounts: AccountMeta[], defaultId, lockBindings, tickMs }` |
| `accounts/create` | `{ name, initialCash? }` | `AccountMeta` |
| `accounts/rename` | `{ id, name }` | `AccountMeta` |
| `accounts/archive` / `accounts/unarchive` | `{ id }` | `AccountMeta` |
| `accounts/lock` / `accounts/unlock` | `{ id }` | `AccountMeta` |
| `accounts/unbind` | `{ id }` | `{ cleared: number }`（扫本进程内的绑定表） |
| `compare/get` | — | `{ accounts: CompareRow[] }`（见下） |

`CompareRow`：`{ id, name, kind, archived, locked, initialCash, equity, pnl, pnlPct, todayPnl, maxDrawdownPct, tradeCount, points: [{ date, equity }] }`。
`points` 取自 `state.dayEquity`（`AccountView` 已有同源数据，不额外拉行情）；客户端把每条曲线**按首个有效点归一化为 100** 再做叠加，避免不同初始资金不可比。

`accounts/*` 只读写注册表，不触碰账本；`compare/get` 只读 `account()`/`review()` 级数据（`ReviewView` 由 `dayEquity` 推导），**除日界取价外不触发行情**——面板轮询不会烧行情额度。

## 9 工具

| 工具 | 变化 |
| --- | --- |
| `paper_stock_account` / `_market` / `_quote` / `_preview` / `_order` / `_cancel` / `_review` | **签名不变**；按 §5.1 路由到绑定账户 |
| **`paper_account`（新增，第 16 个）** | `action`: `list` / `current` / `bind` / `create` / `rename` / `archive` / `lock` / `unlock`；参数 `name`、`newName`、`initialCash`。`list` 只返回元数据（不拉行情）；`bind` 支持名字或 id |
| `paper_ledger` | `account` 参数从 `stock/futures` 枚举扩展为「id 或显示名」，保留两个旧别名 |
| `paper_futures_*` | 不变（期货仍单账户） |

工具总数 15 → 16；`tests/wiring.test.mjs` 的工具清单同步更新。

## 10 UI

### 10.1 顶栏

`[股票 | 期货]` 之后加账户控件（仅股票页签显示；期货只有一个账户，隐藏）：

- 下拉：列出当前 `kind` 未归档账户（名称 + 当前权益），带「新建账户」「重命名」「归档」「锁定」入口；
- 切换账户 → 重新拉 `account/get`、`list/orders`、`list/trades`、`review/get`，交易表单与预览跟着换；
- 选择记忆：`localStorage: paper-trading:current-account`（按 kind 分开存），失效则回落默认账户。

### 10.2 对比页

新增页签「对比」（与交易/持仓/订单/复盘并列）：

- 图：多条归一化净值曲线（SVG，复用现有 `EquityChart` 的绘制方式），悬停显示账户名与当日净值；
- 表：名次、账户名、初始资金、当前权益、累计收益、今日收益、最大回撤、成交笔数、状态（锁定/归档）；
- 排序：默认累计收益降序（= 比赛榜单），可点列切换；
- 空态：0 账户（不可能）或只有 1 个账户时提示「至少两个账户才有对比」；`dayEquity` 不足两点时画点不画线。

## 11 兼容与迁移

- **不改账本格式**；旧目录 `default/`、`futures/` 原样使用。
- 启动时 `syncRegistry()`：注册表缺失 → 用 `default`（默认账户）+ `futures`（期货账户）初始化；发现 `paper-trading/*/events.jsonl` 但注册表没有 → 按目录名补登记（`futures` 为期货，其余为股票），并在日志提示；注册表有条目但目录消失 → 标 `missing`，保留条目（不自动删除）。
- 旧会话无绑定 → 走 `default`，行为与今天完全一致。
- RPC 信封多一个可选字段，旧客户端不传 `account` 时行为不变。
- `AccountView` 新增 `name` 是加法变更，旧客户端忽略即可。

## 12 验收标准

1. 建 3 个账户 → 3 个独立目录、独立初始资金、互不影响；重启后仍在。
2. 会话 A 绑「价值组」下单、会话 B 绑「动量组」下单 → 各自账本只有自己的成交（测试用固定 `exec.agent.id` 模拟）。
3. 未绑定会话 → 落 `default`；升级前后的旧账本内容与视图一致。
4. 中文名：创建、重命名、同名拒绝、超长拒绝；目录名不受影响。
5. 面板切换账户后，四个页签数据全部跟随；刷新页面保持上次选择；归档账户不出现在下拉里。
6. 对比页：3 个账户曲线归一化叠加、表格按收益排序；`dayEquity` 只有 1 点时显示点与空态文案。
7. 锁定账户：`order/place`、`reset`、`deposit`、`withdraw` 被拒（明确错误码）；查询、复盘、导出正常；撤单正常。
8. **行情不随账户数放大**：6 个账户、共持 10 只标的，一个 tick 内 fake port 的 `quotes` 调用 ≤ 10 次（每标的 1 次），且各账户成交价相同。
9. 重启 DSH：注册表、账户、绑定全部恢复；已失效会话的绑定被清理。
10. `pnpm test` 全绿；`pnpm run verify:translation` 通过（README 双语同步）。

## 13 分期与估算

| PR | 内容 | 人日 |
| --- | --- | --- |
| 1 | 注册表 + 多 service 装配 + RPC `account` 维度 + `syncRegistry` 迁移 | 1.5 |
| 2 | 会话绑定 + `paper_account` 工具 + `paper_ledger` 扩展 | 1 |
| 3 | `CachedMarketData` + 单调度器 + `tickMs` | 1.5 |
| 4 | 面板账户切换器 + 各页签跟随 + 选择记忆 | 1 |
| 5 | 对比页（图 + 表 + 排序） | 1.5 |
| 6 | 测试补齐、README 双语、design.md 更新、UI 走查 | 0.5 |
| **合计** | | **7** |

依赖顺序：1 → 2/3（可并行）→ 4 → 5 → 6。PR1 单独合入即可让旧用户无感升级。

## 14 风险与待确认

1. **面板回归面**：客户端 3634 行单文件，加维度会触碰轮询、表单、空态、blocked 横幅；需按 `ft-ui-review` 走查三种主题与窄窗。
2. **`tickMs` 与挂单成交时效**：现在 5s tick 是为了让限价单尽快成交；调到 60s 会变慢。默认保持 5s，个人/比赛按需调，文档写明。
3. **共享缓存与「报价新鲜度」语义**：缓存 TTL = tickMs 意味着同一 tick 内所有账户共用一次取价——这正是公平性来源，但也会让「刚下的单」用到最多一个 tick 前的价；需在 README 说明。
4. **绑定持久化与安全**：绑定以 sessionId 为键；同一账户多会话绑定在个人场景允许（会共账），比赛场景靠 `lockBindings` 与规则规避。
5. **期货侧的 UI 表现**：期货只有一个账户，选择器隐藏；若未来做期货多账户，registry 的 `kind` 已预留。
6. **待确认**：默认新账户初始资金是否沿用当前默认（100 万）还是要求必填；对比页是否要给「日更战报」式文字摘要（暂不做）。
