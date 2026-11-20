# 模拟盘多账户：需求规格

> 状态：需求 v2（2026-11-19，按 ben 批注收敛）。v1 曾设计「会话 ↔ 账户绑定」，**已删除**：本插件只提供账本与工具，**对会话零知识**。
> 背景与取舍过程见 [ai-trading-competition.md](../investigation/ai-trading-competition.md)；本文是实现与验收依据。
> 一句话：把「一个进程一本股票账」升级成「一个进程 N 本股票账 + 账户笔记 + 对比页」，人和 AI 都用**账户名（或 id）显式指定**账户。

## 1 背景与判断

- 现状：股票账户 id 硬编码 `default`（`src/index.ts:69`），期货 `futures`（`src/index.ts:111`）；工具在根 ctx 全局注册，所有调用都落这一本账（`src/index.ts:204-209`）。
- 账户维度在存储与服务层已参数化：`accountDir(home, accountId)`（`src/store/paths.ts:20-29`）、`AccountRepo` 按 id 落目录（`src/store/repo.ts:41-43`）、`PaperService` 的 `accountId` 是构造参数（`src/service/paper-service.ts:49-58,98`）。**账本格式、迁移、快照、恢复都不用改。**
- 需求来源：①个人想同场跑多个策略并对比净值；②本机多个 AI 各记各的账（一次性用途，不要求插件懂会话）。两者都只需要「同一进程多本账 + 同一取价」。
- **会话是宿主的领域**：模型属于会话，不属于账户；同一会话今天用 A 账户、明天用 B 账户，插件不需要知道，也不需要记录。

## 2 目标与非目标

**目标**

- 同一进程内 N 本股票账（上限 20），各自初始资金、账本、复盘。
- 账户元数据：中文名（**允许重名**）、隐藏、锁定；另有**一整块可自由改写的账户笔记**（不是标签，见 §4.3）。
- 人：面板顶栏下拉选账户，交易/持仓/订单/复盘/对比全部作用于所选账户（可直接操作所有未隐藏账户）。
- 模型：工具调用带 `account` 参数指定账户名或 id，缺省为默认账户；**无需绑定、无需登录态、无会话概念**。
- 共享行情：N 个账户同一 tick 内对同一标的最多一次上游调用，且同一 tick 内报价一致。
- 面板：账户切换器 + 「对比」页（多条净值曲线叠加 + 指标表）。
- 完全向后兼容：旧账本不改、旧调用（不带 `account`）行为不变。

**非目标**

- 会话 ↔ 账户绑定、会话列表、会话内身份（本插件不碰会话）。
- 比赛模式：锁定绑定、封榜、综合分、名次徽标、基准指数、基准超额。
- 期货多账户（期货仍单账户 `futures`；registry 用 `kind` 预留）。
- 删除账户功能（只做隐藏；真删由人或 AI 直接操作本地文件）。
- 跨账户转账、账户克隆/按日 fork、账户级自选。
- 多机/远程访问、多实例共享同一 `$DSH_HOME`（见 §12 风险）。

## 3 用户故事

**人**

1. 我在面板顶栏下拉里点「新建账户」，起名「价值组」，可选填初始资金。
2. 我切到「价值组」，交易/持仓/订单/复盘都跟着它；切回「默认账户」也一样。
3. 我在「对比」页看到多条净值曲线和指标表，按收益排序。
4. 我在「笔记」页里随手写策略思路；过两天改名，笔记还在；切到另一个账户，笔记跟着换。
5. 我把跑完的实验账户「隐藏」，它从下拉里消失但数据还在；我锁定一个账户防误操作。

**AI**

1. 我对模型说「用价值组账户市价买 200 股 000001」→ 模型调 `paper_stock_order { account: "价值组", ... }`。
2. 我不知道账户名时，模型先调 `paper_account { action: "list" }`。
3. 不带 `account` 的调用落默认账户（旧会话、旧脚本不需要改）。

## 4 数据模型

### 4.1 账户

| 字段 | 说明 |
| --- | --- |
| `id` | 内部稳定标识，也是目录名。旧账户保留 `default` / `futures`；新建为 `acc-<6 位 base36>` |
| `kind` | `stock` / `futures`。v1 只有股票可新建 |
| `name` | 显示名，自定义中文，1–16 字符，**允许重名** |
| `createdAt` | ISO 时间 |
| `hidden` | 隐藏：不出现在下拉与对比页；仍可按 id 解析、可解隐藏 |
| `locked` | 锁定：拒绝下单/重置/出入金/恢复账本；查询、撤单、导出照常；**已有挂单不撤销，仍按行情撮合** |
| `initialCashCents` | 首次开户的初始资金意图（开户事件写入账本后只作记录） |
| `missing` | 账本目录不存在（发现式同步时标记），只读提示 |

旧账户默认名：`default → 默认账户`、`futures → 期货账户`。

**解析规则**（RPC 与工具共用）：先按 `id` 精确匹配；再按 `name` 匹配，命中多个 → 报错「账户名不唯一，请用 id」；都不中 → `ACCOUNT_NOT_FOUND`；缺省 → 该 kind 的默认账户。

期货账户是固定伪账户：id 恒为 `futures`、不可新建、不可改名、不可隐藏，只有「锁定」对它生效（限制下单/出入金/重置）。多账户只扩展股票侧。

锁定语义对股票和期货一致：只拦“新的状态变更”，不接管已在账本里的挂单——挂单仍按行情撮合，也可以随时撤单。这样锁定是“防误操作”，而不是“暂停撮合”。

### 4.3 账户笔记（不是字段，也不是日志）

人写给自己看的长文：策略思路、调仓理由、复盘都可以。形态是**一整块文本**，每次写入整块覆盖，没有时间戳、没有历史、不能追加。

- 存储：`$DSH_HOME/paper-trading/<accountId>/note.md`（与账本同目录，纯文本，每账户串行、原子替换写）。**不进注册表**，避免长文把 `accounts.json` 撑大。
- 读写：RPC `note/get`、`note/set`（信封里带 `account`）；面板「笔记」页自动保存（停止输入约 0.7 秒后保存），也可手动「立即保存」。
- 容量：100 KB（UTF-8）以内，超出拒绝而不是截断。
- **模型没有入口**：`paper_account` 不含笔记动作，工具面里读写不到。这是人的私有空间。
- 与「委托备注」区分：下单时那 120 字的 note 记进成交事件、复盘可见，和账户笔记无关。

### 4.2 注册表文件

`$DSH_HOME/paper-trading/accounts.json`（原子写：临时文件 + rename，与 `EventStore` 同套路）：

```json
{
  "version": 3,
  "updatedAt": "2026-11-19T10:00:00.000Z",
  "tickMs": 5000,
  "accounts": [
    { "id": "default", "kind": "stock", "name": "默认账户", "createdAt": "…", "hidden": false, "locked": false },
    { "id": "futures", "kind": "futures", "name": "期货账户", "createdAt": "…", "hidden": false, "locked": false },
    { "id": "acc-3f9ka", "kind": "stock", "name": "价值组", "createdAt": "…", "hidden": false, "locked": false, "initialCashCents": 100000000 }
  ]
}
```

- 文件里**没有任何会话信息**：没有 sessionId、没有绑定表。
- 只有宿主进程写它；面板与工具都经注册表服务改，不直接落盘。
- 文件损坏/不可解析：退化为「只有 default + futures」并在面板 banner 提示，不阻塞交易。
- v1 文件（含 `bindings` / `lockBindings` / `archived`）读到后自动丢弃未知字段、`archived` 视为 `hidden`。

## 5 账户生命周期

| 操作 | 语义 | 入口 |
| --- | --- | --- |
| 创建 | 生成 id + 目录；初始资金默认 100 万或指定 | `paper_account create`、面板「新建账户」 |
| 改名 | 只改显示名，不动账本与目录；允许与他人重名 | `paper_account rename`、面板 |
| 笔记 | 整块覆盖写（不可追加、无时间戳） | 面板「笔记」页的 `note/set`（不给模型工具） |
| 隐藏 | `hidden=true`；从下拉与对比页消失；仍可按 id 解析 | `paper_account hide`、面板 |
| 解隐藏 | `hidden=false` | `paper_account unhide`、面板 |
| 锁定 | 拒绝下单/重置/出入金/恢复；已有挂单仍撮合；允许撤单、查询、导出 | `paper_account lock/unlock`、面板 |
| 删除 | **不做**：人/AI 直接改 `accounts.json` 并删目录即可（见 §11） | — |

限制：股票账户 ≤ 20（隐藏的计入）；名字长度校验；笔记容量 100 KB；id 不可改；默认账户不可隐藏。

## 6 行情与 tick（按需，不按账户数）

先看 `tick` 到底做什么（`src/service/paper-service.ts:671-712`）：

| 职责 | 在哪 | 没有 tick 会怎样 |
| --- | --- | --- |
| 日界/开盘/收盘快照/期货结算 | **不在 tick**，在 `advanceTo`（`:294-333`），每次读取、下单前都会幂等补齐（`sync()`） | 不会漏；下次任何读取时补上 |
| 撮合挂单（限价单穿价成交） | `tick` 里 `engineTick`（`:698-709`） | 挂单不会成交，直到有人触发 tick |
| 刷新持仓的 `lastPrice` | `markPrices`（`src/store/repo.ts:237-248`），**只更新内存展示缓存，不写账本** | 面板关着时无人可见，无影响 |

结论：**宿主 tick 的唯一实质职责是「面板关着时挂单也要成交」**；持仓盯市只在有人看时才有意义，而结算本来就靠读取时补算。

因此多账户的 tick 改成两档：

- **宿主兜底 tick（每 5s）**：只对「有挂单」的账户取行情并撮合；**没有挂单的账户只推进时钟（`sync()`），一次行情都不取**。账户数不放大成本，成本 = 挂单涉及的去重标的数 × 频率。
- **面板可见时**：现有客户端轮询（`src/client/`）继续对当前选中账户 tick，额外带上持仓做盯市；共享缓存保证同一标的只出站一次。
- `PaperService.tick()` 增加一个选项（例如 `{ includePositions?: boolean }`）：宿主兜底传 `false`（只撮合，不盯市、无挂单直接返回），面板轮询用默认 `true`。
- 共享行情缓存不变（`CachedMarketData`：按 symbol 的 TTL=5s、单飞、失败负缓存），它把「多个账户持同一标的」折叠成一次出站。
- **取消**上一版「多账户自动把 tick 调到 30s」的设定：既然没挂单就不取行情，5s 的兜底成本只跟挂单数有关，与账户总数无关。

效果：10 个账户、其中 2 个各有 1 笔挂单 → 每 5s 最多 2 次上游调用，与单账户挂 2 笔单相同。

## 7 接口（RPC）

### 7.1 信封

`{ endpoint, payload, account? }`，`account` 可为 id 或名字，缺省 = 默认账户。所有现有股票端点在解析后作用于该账户的 `PaperService`；行情/搜索类端点忽略 `account`。

`createPaperRpcHandler(source)`：`source` 既可以是单个 `PaperService`（旧调用），也可以是 `resolve(account?) => Promise<{ service, meta }>`。

### 7.2 新增与调整端点

| endpoint | 入参 | 返回 |
| --- | --- | --- |
| `accounts/list` | `{ includeHidden?, kind? }` | `{ accounts: AccountMeta[], defaultIds, tickMs }`（默认只列未隐藏；`kind` 只取该资产族，股票面板用它避免客户端过滤） |
| `accounts/create` | `{ name, initialCash? }` | `AccountMeta` |
| `accounts/rename` | `{ id, name }` | `AccountMeta` |
| `accounts/hide` / `accounts/unhide` | `{ id }` | `AccountMeta` |
| `accounts/lock` / `accounts/unlock` | `{ id }` | `AccountMeta` |
| `compare/get` | — | `{ accounts: CompareRow[] }`（不含隐藏账户） |

`CompareRow`：`{ id, name, locked, initialCash, equity, pnl, pnlPct, todayPnl, maxDrawdownPct, tradeCount, points: [{ date, equity }] }`。`points` 取自 `state.dayEquity`；**不含名次**（客户端按收益排序即榜单）。`compare/get` 除日界取价外不触发行情。

## 8 工具

| 工具 | 变化 |
| --- | --- |
| `paper_stock_account` | 增加可选 `account` |
| `paper_stock_preview` / `_order` / `_cancel` / `_review` | 增加可选 `account` |
| `paper_stock_market` / `_quote` | 不变（与账户无关：时段、搜索、报价是全局的） |
| **`paper_account`（新增，第 16 个）** | `action`: `list` / `create` / `rename` / `hide` / `unhide` / `lock` / `unlock`；参数 `name`、`newName`、`initialCash`、`includeHidden`。**没有笔记动作**（人专属，模型不可读写） |
| `paper_ledger` | 不变（仍只操作默认/期货账本；多账户的恢复入口本轮不做，列入后续） |
| `paper_futures_*` | 不变 |

工具总数 15 → 16；`tests/wiring.test.mjs` 同步。**工具描述里明确写：不传 account 就是默认账户**，避免模型以为有「当前账户」状态。

## 9 UI（V1 版式）

### 9.1 顶栏

`[股票 | 期货]` 之后加账户控件（仅股票页签显示；期货只有 `futures` 一个账户，隐藏控件）：

- 下拉：显示当前账户名；列出未隐藏账户（只显示名字，**不显示笔记**），当前项高亮；菜单里含「笔记」入口，跳到「笔记」页；
- 下拉底部：`＋ 新建账户`；其余动作：重命名 / 笔记 / 隐藏 / 锁定；
- 切换账户 → 重新拉 `account/get`、`list/orders`、`list/trades`、`review/get`；交易表单与预览跟着换；
- 选择记忆：`localStorage: ft-paper-trading.current-account.v1`（只存股票账户 id），失效回落默认账户。

### 9.1b 「笔记」页

新增页签「笔记」：整页一块多行输入框（高度可拖），头部显示容量与保存状态（自动保存 / 保存中 / 已保存 / 保存失败），底部「立即保存」「重新加载」与上次保存时间。切账户即切笔记；离开页面前的未保存改动会在切账户时先落盘。

### 9.2 对比页

新增页签「对比」（与交易/持仓/订单/复盘并列）：

- 图：多条**归一化到 100** 的净值曲线（SVG，复用 `EquityChart` 画法），图例为账户名；
- 表：账户名、初始资金、当前权益、累计收益、今日收益、最大回撤、成交笔数、状态（隐藏账户不显示）；
- 排序：默认累计收益降序，可点列切换；
- 空态：未隐藏账户 < 2 时提示「至少两个账户才有对比」。

### 9.3 降级

- 窄窗（< 900px）：「对比」表隐藏「成交」列，表格容器横滚，曲线高度降；
- 隐藏账户不出现在下拉与对比页；锁定账户在下拉里带灰色「锁定」标记；
- 账本缺失（`missing`）在下拉里标红，点击只提示路径。

## 10 兼容与迁移

- **不改账本格式**；旧目录 `default/`、`futures/` 原样使用。
- 启动时 `syncRegistry()`：注册表缺失 → 用 `default`/`futures` 初始化；发现 `paper-trading/*/events.jsonl` 但注册表没有 → 按目录名补登记（`futures` 为期货，其余为股票）；注册表有条目但目录消失 → 标 `missing`，不自动删除。
- v1 注册表字段兼容：`archived`→`hidden`，`bindings`/`lockBindings` 丢弃。
- RPC 与工具新增参数都是可选，旧调用行为不变；`AccountView` 不新增必填字段。

## 11 「删除」的边界（为什么不提供）

人（或 AI 用文件工具）可以自己做到：删 `paper-trading/<id>/` 目录，并从 `accounts.json` 里去掉该条目。插件不提供删除入口，原因：账本是一次性资产，误删不可恢复；隐藏已能满足「不想看见」的需求。

副作用提醒（写进 README）：只删目录不删条目 → 启动时标 `missing`，可恢复；只删条目不删目录 → 启动时按目录自动补登记（相当于删不掉）。**要真删必须两处一起删**，且 `backups/` 会一起消失。

## 12 验收标准

1. 建 3 个账户 → 3 个独立目录、独立初始资金、互不影响；重启后仍在。
2. 工具带 `account: "价值组"` → 落该账户；不带 → 落 `default`；带不存在的名字 → `ACCOUNT_NOT_FOUND`，不静默落默认。
3. 重名账户：`paper_account list` 正常列出；按名字调用 → `INVALID_ARGUMENT` 提示用 id；按 id 调用正常。
4. 中文名：创建、改名、重名允许、超长拒绝；目录名不受影响；改名后笔记与历史不受影响。
5. 隐藏账户：不出现在下拉与对比页；按 id 仍可查询；可解隐藏。
6. 面板切换账户后四个页签跟随；刷新保持上次选择；锁定账户带标记。
7. 对比页：3 个账户曲线归一化叠加、按收益排序；不足两个账户显示空态。
8. 锁定账户：`order/place`、`reset`、`deposit`、`withdraw`、`ledger/restore` 被拒；查询/复盘/导出/撤单正常；期货账户同样受锁限制；锁定不撤销已有挂单，它们仍可成交。
9. **行情不随账户数放大**：6 个账户各持 2 只、其中 2 个账户各有 1 笔挂单，一个宿主体内 fake port 的 `quotes` 调用只覆盖这 2 个标的（≤2 次），持仓账户不产生调用；面板轮询时才带上持仓标的。
10. 重启：注册表、账户、隐藏/锁定状态与笔记恢复；v1/v2 文件升级后不丢账户。
11. `pnpm test` 全绿；`pnpm run verify:translation` 通过。

## 13 分期与估算

| PR | 内容 | 人日 |
| --- | --- | --- |
| 1 | 注册表（含 hidden）+ 多 service 装配 + RPC `account` 维度 + 迁移 | 1.5 |
| 2 | 工具 `account` 参数 + `paper_account`（无绑定） | 1 |
| 3 | `CachedMarketData` + 单调度器 + 有效 tick | 1.5 |
| 4 | 面板账户下拉 + 各页签跟随 + 选择记忆 | 1.5 |
| 5 | 对比页（曲线 + 表 + 排序） | 1.5 |
| 6 | 测试补齐、README 双语、design.md 更新、UI 走查 | 0.5 |
| **合计** | | **7.5** |

## 14 风险与待确认

1. **面板回归面**：客户端 3634 行单文件，加维度会触碰轮询、表单、空态、blocked 横幅；按 `ft-ui-review` 走查明暗 × 多种宽度。
2. **挂单兜底频率**：宿主兜底 tick 保持 5s；若挂单很多（例如 20 笔分散在 20 个标的），仍可能超出免费档额度，届时把兜底频率调到 30s（一个常量）。
3. **共享缓存语义**：同一 tick 内所有账户同价（对齐），但刚下的单可能用到最多一个 tick 前的价；README 说明。
4. **多实例共享 `$DSH_HOME`**：`accounts.json` 无跨进程锁，双进程会互相覆盖。约定单实例；文档声明。
5. **重名账户的解析**：按名字调用会报错要求 id；模型需要先 `list` 拿到 id（工具描述里写清）。
6. **已定**：账户笔记不进下拉（下拉只显示名字，笔记在「笔记」页）；宿主兜底 tick 保持 5s，只对挂单账户取行情（隐藏账户也会被撮合）。
