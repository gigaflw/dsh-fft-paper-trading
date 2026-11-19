# 插件运行时代码事实：账户模型、隔离、并发、时钟与分账户改造面

> 证据附录：本文是事实与实验记录，**当前设计前提以 [../ai-trading-competition.md](../ai-trading-competition.md) 为准**（同一台机器、一个 DSH 进程、N 个 AI 各自一账）。

- 调查对象：`/Users/ben/workspace/dsh/dsh-fft-paper-trading`（@dsh-ft/dsh-fft-paper-trading，v0.7.3）
- 方法：只读源码 + 只读本机数据目录 + 1 个跨进程写入实验（跨进程实验脚本见同目录 `crossproc-*.mjs`）。未改产品代码、未建分支。
- 结论一律附 `路径:行号`；外部行为（进程数等）无法在本沙箱确认的已标注。

---

## 0. 结论速览

| # | 结论 | 关键证据 |
|---|------|----------|
| 1 | 恰好两个固定账户：股票 `default`、期货 `futures`；不存在任何"账户切换"能力，面板的"切换"只是资产类别切换 | `src/contract.ts:457`、`src/futures-contract.ts:15`、`src/index.ts:69,111`、`src/client/index.js:957-965` |
| 2 | 账户维度在存储/服务层**已经参数化**，只差宿主装配与路由：`AccountRepo`/`FuturesRepo`/两个 Service 都接收 `accountId`，目录也已按 id 分 | `src/store/paths.ts:20-29`、`src/store/repo.ts:41-43`、`src/store/futures-repo.ts:100-102`、`src/service/paper-service.ts:98`、`src/service/futures-service.ts:238` |
| 3 | 多账户改造的"中档"成本全部在路由/工具/面板：51 个 RPC endpoint、15 个固定名字的全局工具、3634 行客户端 | `src/service/rpc.ts`（31 个 case）、`src/service/futures-rpc.ts:73`（20 个 case）、`src/client/index.js` |
| 4 | 写入安全只在**单个 repo 实例**内串行；跨进程同 `$DSH_HOME` 同时写会写坏账本，下次加载直接**锁账户**（已实测） | `src/store/repo.ts:376-380`、`src/store/event-store.ts:67-78`、`src/core/replay.ts:50-74` |
| 5 | 时间只有一个来源：系统时钟 `new Date()`，宿主装配不注入时钟、无 NTP/漂移检测 → 改系统时间即可控制"能不能成交/何时结算" | `src/service/paper-service.ts:99`、`src/service/futures-service.ts:239`、`src/core/session.ts:34-55` |
| 6 | 成交价可被调用方"给价"：无有效行情时 `price` 参考价被当成行情 `last` 用于市价单成交 | `src/service/paper-service.ts:341-357`、`src/core/matching.ts:19-22` |
| 7 | 成绩可被抹掉/回滚：`reset`（可改初始资金）、`deposit/withdraw`、`paper_ledger restore` 都在运行期可达；账本明文无签名，`verify` 只查算术 | `src/service/paper-service.ts:985-1039,1105-1118`、`src/agent/ledger-tools.ts:88-95`、`src/core/ledger.ts:260-296` |
| 8 | 工具全局注册（根 ctx，非 per-agent）：同一 DSH 内所有会话/所有 AI 共享同一股票账户与同一期货账户，事件无 actor 字段 | `src/index.ts:204-209`、`thirdparty/deepseek-harness/packages/core/tools/src/index.ts:1066-1071`、`src/core/types.ts:126-155` |

---

## 1. 账户模型：两个固定账本，无切换面

### 1.1 代码事实

- 股票账户 id 硬编码 `'default'`：`src/contract.ts:457`；期货账户 id 硬编码 `'futures'`：`src/futures-contract.ts:15`（注释原文"Fixed account id; the futures account is single and separate"）。
- 宿主入口只建两个实例，accountId 写死：
  - `new AccountRepo({ home, accountId: DEFAULT_ACCOUNT_ID, logger })`：`src/index.ts:69`
  - `new FuturesRepo({ home, logger })`（内部回落 `FUTURES_ACCOUNT_ID`）：`src/index.ts:111`、`src/store/futures-repo.ts:101`
  - 两个 Service 各持一个 repo + 一个固定 settings：`src/index.ts:105`、`src/index.ts:112-123`
- 存储层其实已按 accountId 分目录：
  - `accountDir(home, accountId) = paperRoot(home)/<accountId>`：`src/store/paths.ts:20-22`
  - `eventsPath`、`backupsDir` 都是 accountId 参数化：`src/store/paths.ts:24-29`
  - `AccountRepo` 构造即 `eventsPath(home, accountId)`：`src/store/repo.ts:41-43`
- 服务层也已参数化（只是入口不传）：
  - `PaperServiceOptions.accountId?`，默认 `DEFAULT_ACCOUNT_ID`：`src/service/paper-service.ts:49-58,98`
  - `FuturesServiceOptions.accountId?`，默认 `FUTURES_ACCOUNT_ID`：`src/service/futures-service.ts:135-143,238`
  - genesis 事件里写入 accountId：`src/core/engine.ts:33-47`、`src/core/futures/engine.ts:71-78`
  - replay 会强制把 state 的 accountId 对齐传入值：`src/core/replay.ts:10-17`、`src/core/futures/replay.ts:20-23`

### 1.2 没有任何账户切换 UI / RPC / 设置项

- RPC 层：handler 只接收一个 service 实例，endpoint 里没有 account 维度：
  - `createPaperRpcHandler(service, options)` 固定绑定：`src/service/rpc.ts:104`
  - 31 个 `case` 全部不带 accountId：`src/service/rpc.ts:108-214`（`account/reset` 带的是 `initialCash`，不是账号：`src/service/rpc.ts:116-119`）
  - 期货同理：`createFuturesRpcHandler(service)`：`src/service/futures-rpc.ts:73`，只有 `futures/...` 前缀区分
- 客户端：唯一"切换"是股票/期货两态：
  - `AccountSwitch` 只渲染 `[['stock','股票'],['futures','期货']]`：`src/client/index.js:957-965`
  - 顶层 `Dashboard` 用 `accountMode` 二选一挂载：`src/client/index.js:2831-2843`
  - 布局偏好也按 `stock`/`futures` 两类存 localStorage：`src/client/index.js:286-300,334-340`
- 设置项：插件没有配置 schema（`package.json` 无 config；`cordis.patch.yml` 只挂一行 `ft-paper-trading`），入口也不注册 settings，只 `ctx.inject(['ftshareSettings'])` 读密钥状态：`src/index.ts:185-194`。accountId 不来自任何设置。
- 文档自述："多账户、通知、导入导出 | v0.3 未做"：`docs/design.md:53`、`docs/mvp.md:43`；"面板是全局视图，不绑定会话"：`docs/mvp.md:53`。

### 1.3 本机运行态（只读观测）

`$DSH_HOME` 默认 `~/.dsh`（`src/store/paths.ts:8-14`），实际只有两个账户目录：

```
~/.dsh/paper-trading/default/events.jsonl      25630 B
~/.dsh/paper-trading/default/backups/          21 个文件
~/.dsh/paper-trading/futures/events.jsonl       9987 B
~/.dsh/paper-trading/futures/contracts.json   203832 B   ← 期货合约缓存
~/.dsh/paper-trading/futures/backups/          12 个文件
~/.dsh/paper-trading/shortlist.json               39 B   ← 自选，非账户级
```

注意两点：

- 数据根是 `$DSH_HOME/paper-trading`，**不是 profile 目录**。同机所有 DSH profile 共用同一模拟盘账户，除非进程环境给了不同的 `DSH_HOME`（`src/store/paths.ts:8-18`）。
- 文件权限只到 OS 用户级（`events.jsonl` 0o600、目录 0o700：`src/store/event-store.ts:63-78`），同一 macOS 用户下任何进程都能读写全部账户；`futures/` 目录还是默认 755（由 `src/data/futures-market-data.ts:857` 的 `mkdirSync` 创建，未带 mode）。
- `shortlist.json` 在 `paperRoot` 下而不是账户目录下：`src/store/shortlist.ts:11-14`。

---

## 2. 分账户改造面（N 个参赛者账本）

### 2.1 不需要改的部分（已按 accountId 参数化）

| 层 | 证据 | 说明 |
|----|------|------|
| 路径 | `src/store/paths.ts:20-29` | 账本、备份目录都按 accountId 分 |
| 存储/重放 | `src/store/repo.ts:41-43`、`src/store/futures-repo.ts:100-102` | 构造时传 accountId 即可 |
| 账本 genesis/replay | `src/core/engine.ts:33-47`、`src/core/replay.ts:10-17`、`src/core/futures/replay.ts:20-23` | accountId 落在事件与 state 上 |
| 服务 | `src/service/paper-service.ts:49-58,98`、`src/service/futures-service.ts:135-143,238` | `accountId?` 已存在，settings 也可注入 |
| 迁移/备份/恢复 | `src/store/repo.ts:102-128,253-258,333-364`、`src/store/futures-repo.ts:307-325` | 按 repo 自己的 accountId 与 backups 目录工作 |

结论：**账本格式、迁移、快照、恢复不用重写**；改造成本集中在"谁能选账户、调用怎么带账户"。

### 2.2 必须改的部分（按层）

| 层 | 文件:行 | 改动性质 |
|----|---------|----------|
| 宿主装配 | `src/index.ts:66-161` | 单一 `repo/service/futuresRepo/futuresService` → 按 accountId 的 bundle 集合；`dataSource` 聚合逻辑要重新定义（`src/index.ts:127-133`）；两个调度器要扇出到 N 个（`src/index.ts:144-161`） |
| RPC 路由 | `src/service/rpc.ts:104-214`、`src/service/futures-rpc.ts:73-141` | 51 个 endpoint 全都要有 account 维度（payload 字段或路径前缀）；`index.ts` 的 `endpoint.startsWith('futures/')` 分派（`src/index.ts:137-140`）现在是二维的 |
| 工具 | `src/agent/tools.ts:108-248`（7 个）、`src/agent/futures-tools.ts:215-353`（7 个）、`src/agent/ledger-tools.ts:69-125`（1 个，`account` 只有 stock/futures 两值：`src/agent/ledger-tools.ts:29,84`） | 15 个工具名是固定全局名，per-account 注册会撞名（见 §2.3 第一条），只能加 `account` 参数或改名 |
| 面板 | `src/client/index.js:957-965,2831-2843`（账户切换）、`:286-300,334-340`（布局偏好）、`:2936-3008`（股票轮询）、`:1996-2090`（期货轮询） | 加参与者选择维度；约 40 处 `rpc()` 调用点（39 处字面 endpoint、37 个不同 endpoint，另有 2 处动态拼接）都要带 account；轮询、空态、blocked 横幅、K 线槽都要跟着账户走 |
| 自选 | `src/store/shortlist.ts:11-14` | 现状是 home 级共享文件，多账户会共享同一份自选 |
| 期货合约缓存 | `src/data/futures-market-data.ts:854-865` | 缓存路径写死 `$DSH_HOME/paper-trading/futures/contracts.json`，与账户 id 无关；把期货账户改成非 `futures` 的 id 时，缓存仍写在原 `futures/` 目录（可能正是另一个账户的账本目录） |
| 数据源状态 | `src/index.ts:127-133` | 面板头只有一个数据源状态，取两个 service 的最新失败；N 账户需重新聚合口径 |
| 测试 | `tests/wiring.test.mjs:5-12` 断言 15 个固定工具名；`grep -r accountId tests` 共 84 处引用；29 个测试文件 | 工具/RPC 签名一改，agent-tools / rpc / wiring / service 等测试都要动 |

### 2.3 改造坑

1. **全局工具名唯一**：`tools.register()` 在根 ctx 是全局注册，重名直接抛错——"tool \"x\" is already registered (for a per-agent variant, register through that agent's `agent.ctx` instead)"：`thirdparty/deepseek-harness/packages/core/tools/src/index.ts:748-749`。所以"同一 profile 再挂一份插件行来代表第二个参赛者"这条路走不通（除非每个插件实例的 15 个工具都改名，等于改模型可见工具面）。当前工具名清单被测试固化：`tests/wiring.test.mjs:5-12`。
2. **面板状态远多于两个开关**：股票/期货各有独立轮询（5s，仅在窗口可见时）、独立表单/预览/回执、独立 blocked 横幅；布局按 `stock/futures` 存 localStorage（`src/client/index.js:286-300`）。加账户维度会同时改"状态机的键"和"持久化的键"。
3. **调度器会 ×N**：每个账本一个 `PaperScheduler`，5s 一跳（`src/service/scheduler.ts:43-55`、`src/index.ts:144-161`），作用于 `service.tick()`；N 个账户 = N×2 个 tick 循环，且每个 tick 在有持仓/挂单时会拉行情（`src/service/paper-service.ts:671-697`，期货类似）。
4. **行情配额跟着账户数走**：`QuoteRefreshGate` 是**每 service 实例**一份（`src/service/quote-gate.ts:11-12,17-26`），实盘行情 5s/次、降级行情 300s/次。免费档匿名额度 500 次/24h 按出口 IP 计（工作区规则）。粗算：降级态每账户每交易日约 48 次（300s 间隔），10 个账户就把 500 次/天级额度吃掉大半；实盘密钥下每账户 4 小时约 2880 次。这是多账户方案绕不开的共享资源约束。
5. **共享态清单**：shortlist（home 级）、期货合约缓存（写死路径）、面板 localStorage 布局（stock/futures 两键）、面板头数据源状态（两 service 聚合）。这些都不是账户级，会串。
6. **`paper_ledger` 的账户枚举**：只有 `stock | futures` 两个字符串（`src/agent/ledger-tools.ts:29,84`），恢复/备份路由要扩成任意 accountId。
7. **迁移/备份本身没问题**：路径都按 accountId 分（`src/store/paths.ts:24-29`），auto 快照每日一次、保留 10 份（`src/store/snapshots.ts:30-33,107-141`），reset/restore 前都会先写快照（`src/store/repo.ts:358`、`src/service/paper-service.ts:991`）。

### 2.4 工作量分档：**中**（粗估 2–5 人日，视面板完成度）

判断理由：

- 之所以**不是"大"**：账户维度在 paths / repo / service / ledger / migration / snapshot 全链路已经参数化（§2.1），账本核心与存储格式不需要重写；把 `index.ts` 改成"按 accountId 建 bundle"后，service 层几乎零改动。
- 之所以**不是"小"**：剩下的每一层都要动，而且是"横切"——51 个 RPC endpoint、15 个固定名全局工具（撞名硬约束）、约 40 处客户端 rpc 调用、3634 行面板（选择器/轮询/布局/空态/blocked）、N 个调度器、行情配额、共享态（shortlist/合约缓存/数据源状态）、84 处测试 accountId 引用。
- 一个"能存能切、面板只做最小选择器"的同进程多账本版本可压到 ~2 人日；要做到与现在双账户同等完整度（每账户独立轮询/恢复/复盘/空态）按 3–5 人日估。
- 若把"比赛级隔离 + 防作弊"也算进改造面，则是另一档（**大**）：那不是加 accountId，而是改账本信任模型（§4）。

另有一条**零代码**的事实路径（只列事实，不评价）：`resolveDshHome()` 读进程环境 `DSH_HOME`（`src/store/paths.ts:8-14`），每个参赛者起一个独立 DSH 进程 + 独立 `DSH_HOME` 就天然隔离账本、面板、工具与自选；代价是 N 份安装/进程与"同机同一 OS 用户仍可互相读写目录"（§1.3）。这与"同一进程多账户"是两条不同的事实路径。

---

## 3. 并发与写入安全

### 3.1 进程内：只有一个串行队列，作用域是**单个 repo 实例**

- `AccountRepo.queue` 是实例字段，`enqueue()` 把任务串到同一个 Promise 链：`src/store/repo.ts:39,376-380`；`transact` 全部走它：`src/store/repo.ts:190-208`。
- `FuturesRepo` 同构：`src/store/futures-repo.ts:98,337-341`。
- 每个 plugin apply 只建一份 repo（`src/index.ts:69,111`），所以**同一 host 进程内**的所有调用者（面板 RPC、15 个工具、调度器）共享同一条队列——单进程内并发是安全的、顺序一致的。
- 但队列不是"按文件"而是"按实例"：同一进程内若对**同一个 accountId** 建了两个 repo，两个队列互不知情，同样会撞 seq（§3.2 的机理）。

### 3.2 跨进程：无锁、无租约、无单实例检测 → 写坏账本并锁账户（已实测）

- 追加写入：每次 `open(file,'a')` + `writeFile` + `fsync`，没有任何锁：`src/store/event-store.ts:67-78`。
- 序号来自**内存中的 state.lastSeq**：`src/store/repo.ts:200`（`assertSequence` 367-374）；写入前不重读文件。
- 两个进程都从同一文件加载到 `lastSeq=N` 后，各自生成并追加 `N+1`：
  - 一个进程的写入不会让另一个进程的内存状态前进（加载后不再重读：`src/store/repo.ts:60-93`）。
  - 下次加载时 `prepareLedger` 发现"同 seq 不同内容"：`src/core/replay.ts:50-74`（第 71 行 `事件序号重复且内容不同`）。
  - 该 issue 触发 `recordViolation`（`src/store/repo.ts:79-83,167-184`）→ 写入 `ledger.violation` → replay 时 `blocked = true`：`src/core/ledger.ts:240-241`；账户进入"锁定，需恢复或重置"状态（`src/service/paper-service.ts:114-117`）。
- **本次实测**（`crossproc-run.mjs`，两个真实子进程 + 同一临时 home）：

```
child A: {"tag":"a","loadedSeq":1,"wroteSeq":2,"reachedFile":true}
child B: {"tag":"b","loadedSeq":1,"wroteSeq":2,"reachedFile":true}
ledger lines: seq=1 account.opened / seq=2 ledger.repaired{dropped:101} / seq=2 ledger.repaired{dropped:202}
next load -> blocked: true | reason: 事件序号重复且内容不同: 2
```

要点：**两个进程都以为写成功了**，没有任何报错；坏账本要到下一次加载（重启/新进程）才暴露，然后整个账户锁死，只能 `paper_ledger restore` 或 reset。

- `replace` 型写入更凶：reset / restore / repair / migrate 都是"写临时文件 + rename 覆盖"（`src/store/event-store.ts:99-116`、`src/store/repo.ts:221-235,333-364`），会整体覆盖另一进程在期间追加的事件——**丢写且完全静默**。
- 多窗口/多会话：只要插件在同一个宿主进程里只 `apply` 一次（本仓无法验证窗口↔进程拓扑），多个浏览器窗口/会话就共用同一 repo 实例（`src/index.ts:69`），写入串行、**不会坏账**；但它们操作的是同一个账户与同一份内存状态（§5）。不同 host 进程（例如用户开了两个 DSH 实例）若 `$DSH_HOME` 相同，即落入上面的跨进程场景。

---

## 4. 系统时钟与防作弊面

### 4.1 时间只有一个来源：系统时钟，无任何校验

- `PaperService` 的时钟默认 `() => new Date()`（`src/service/paper-service.ts:99`），`FuturesService` 同（`src/service/futures-service.ts:239`）。
- 宿主入口构造这两个 service 时**没有**传 `now`（`src/index.ts:105,112-123`），即生产环境就是系统时钟。
- 会话相位由 ISO 时间解析出 Asia/Shanghai 分钟数：`src/core/session.ts:34-55`；交易日由同一时刻格式化：`src/core/calendar.ts:12-20`。
- 日界/结算全部由该系统时钟与硬编码 Shanghai 时间比较触发：15:00 收盘/开盘 09:30（`src/service/paper-service.ts:294-333`）、期货 09:00/15:30 结算（`src/service/futures-service.ts:277-285,292-349`、`src/core/futures/session.ts:31-32`）。
- 全仓 grep 无 NTP、单调时钟、漂移检测、服务端对时（只有 `Date.now()` 用于缓存/临时文件名与客户端轮询节流）。
- 影响判断：**改系统时间 = 直接控制"是否处于可成交时段"和"是否跨日"**。把时钟拨进交易时段，就能在非交易时间让挂单成交；往前拨会生成 `day.closed`/`day.opened` 事件改变权益曲线的时间结构。插件没有任何检测或告警。

### 4.2 `price` 参考价：可在无行情时自定成交价

- `quoteFor()`：行情有效（last > 0）时用行情；否则若 draft 给了 `price > 0`，就把它当成报价 `last`（`source: 'manual'`、`marketTs = 现在`）：`src/service/paper-service.ts:341-357`。
- 市价单成交价 = `quote.last`：`src/core/matching.ts:19-22`；即手工参考价直接成为成交价。
- 参考价是工具/面板公开参数：`src/agent/tools.ts:43,64-71`、`src/contract.ts:81-92`。
- 涨跌停校验只依赖 `prevClose`（`src/core/risk.ts:64-70`）；拿不到 prevClose 时 `priceLimitFor` 返回 undefined，价格带检查不生效。
- 影响判断：行情不可用/额度耗尽时是明确的作弊面（自己给一个低价成交，行情恢复后按市价重估即产生浮盈）；行情正常时 `price` 被忽略，影响有限。

### 4.3 reset + initialCash：成绩清零 + 起始资金任意

- `reset(confirm, initialCashCents?)`：先 `repo.backup(ts)`，再 `repo.replace([单条 account.reset])`——成交、权益曲线、已实现盈亏全部从活动账本消失：`src/service/paper-service.ts:985-1010`。
- 起始资金可任意指定（正数分即可）：工具侧 `initialCash` 参数，`src/agent/tools.ts:50,121-124`；RPC 侧 `src/service/rpc.ts:63-72,116-119`。
- reset 不需要处于交易时段、无频率限制、无权限校验、事件里也没有操作者；旧账本只以快照形式留在 `backups/`（`src/store/repo.ts:252-258`，快照清理只剪 auto 前缀：`src/store/snapshots.ts:30-33,129-141`）。
- 期货 `reset(confirm)` 没有 initialCash 参数（`src/service/futures-service.ts:870-885`），但可以注资（见 4.4）。

### 4.4 出入金：无上限，注资会抬高权益曲线

- 股票/期货都有 deposit / withdraw：`src/service/paper-service.ts:1012-1039`、`src/service/futures-service.ts:910-934`、RPC `src/service/rpc.ts:120-123`、`src/service/futures-rpc.ts:94-96`。
- `AccountView.pnl` 已剔除净入金（`src/core/views.ts:95-123`：`invested = initialCash + netCashFlow`），但 `equity` 与复盘权益曲线是**绝对值**（`day.closed` 直接存 `equityCents`：`src/core/engine.ts:326-338`、`src/core/ledger.ts:213-217`；复盘曲线直接取 dayEquity：`src/core/views.ts:243-249`）。
- 影响判断：按 equity / 权益曲线排名时，注资即可刷高；按 flow-adjusted 的 `pnl` 排名则被抵消。工具层没有 deposit/withdraw 参数（`src/agent/tools.ts:61`），但任何能调 `/api/ft-paper-trading` 的本地客户端都可以发（`src/service/route.ts:31-65`，无认证/身份）。

### 4.5 `paper_ledger restore`：任意快照换回，可回滚亏损

- 工具即可列出并恢复快照，允许在锁定状态下操作：`src/agent/ledger-tools.ts:78-124`；服务侧 `src/service/paper-service.ts:1086-1118`；repo 侧校验后整文件替换：`src/store/repo.ts:333-364`。
- 恢复前会写一份 `pre-restore` 快照（`src/store/repo.ts:358`），但没有任何东西阻止恢复到一个更早的、成绩更好的状态，也没有"只允许前滚"的约束。
- 快照来源包含：每日 auto（保留 10 份）、manual、reset 前、repair、pre-migrate、pre-restore（`src/store/snapshots.ts:25-33`）。
- 影响判断：这是内置的"成绩穿越"通道；比赛场景下等于人人可回档。

### 4.6 账本本身的信任模型：明文、无签名、只做算术校验

- 账本是本地明文 JSONL（`src/store/event-store.ts:67-78,99-116`），没有签名、哈希链、外部锚定。
- `verify()` 只检查结构/算术一致性（现金与成交一致、数量/费用/状态自洽），**不**校验成交价是否等于当时真实行情、**不**校验 ts 单调或与外部时间一致：`src/core/ledger.ts:260-296`、`src/core/futures/ledger.ts:260-330`（futures 版还查成交重复/保证金）。
- 事件无 actor/user/session 字段（`src/core/types.ts:126-155`），无法归因到会话或参赛者。
- 账本原文与绝对路径会暴露给任何会话：`account/export` 返回原文（`src/service/paper-service.ts:1054-1058`），账户视图带 `ledgerPath`（`src/contract.ts:163`），`paper_stock_account` 会打印（`src/agent/format.ts:15`）。
- 影响判断：手工写一条自洽的成交（比如 0.01 元买入 100 股）能通过 replay 与 verify；插件不提供"账本 vs 行情"审计。native 工具不能写文件，但同机仍有文件系统权限（§1.3）。

---

## 5. 工具作用域：全局注册，所有会话共享同一账户

- 注册发生在插件 `apply()` 的根 ctx：`ctx.inject(['tools'], scope => { ... })`，`registerPaperTools / registerFuturesTools / registerLedgerTools`：`src/index.ts:204-209`。
- DSH 工具注册语义："Register globally or in the calling agent scope"；per-agent 必须通过 `agent.ctx`（本插件没有用）：`thirdparty/deepseek-harness/packages/core/tools/src/index.ts:1066-1071`。
  - 因此根 ctx 注册 = **全局工具**，同一 host 内每个会话/每个 agent 都能看到并调用这 15 个 `paper_*` 工具。
- 这些工具闭包的是**同一份 service 实例**（`src/index.ts:105,112-123,206-208`），所以调用最终落到同一股票账户 + 同一期货账户；没有 per-session 绑定、没有会话身份。
- RPC 面同理：`/api/ft-paper-trading` 只注册一次（`src/index.ts:196-202`、`src/service/route.ts:31-65`、`src/contract.ts:10`），请求体只有 `endpoint/payload`（`src/service/route.ts:51`），没有账户或会话维度；面板本身是全局视图（`docs/mvp.md:53`）。
- 工具清单固定 15 个（`tests/wiring.test.mjs:5-12`）；`paper_ledger` 的 `account` 只有 stock/futures（`src/agent/ledger-tools.ts:29`）。
- 影响判断：同一 DSH 里并行多个 AI，会同时买卖进同一个账户、抢同一份现金与持仓；复盘/成交无法区分是哪个 AI 做的（事件无 actor）。这对"一个 AI 一个参赛者"的比赛形态是硬约束，而不是配置问题。

---

## 6. 对"能否直接支撑 AI 炒股大赛"的事实性判断

| 需求 | 现状 | 证据 |
|------|------|------|
| 单机双账本（股票+期货）演示、单 AI 或单用户操作 | 直接可支撑 | §1、§5 |
| N 个参赛者同机、每人独立账本 | 代码需要改造（中档，§2.4）；现状只有 2 个固定账本 | §1.1、§2.2 |
| 多 AI 各自交易且互不干扰 | 不支持：工具/RPC/账户都是全局单例 | §5 |
| 成绩不可被抹掉 | 不支持：reset（含改初始资金）与 ledger restore 均运行期可达 | §4.3、§4.5 |
| 成交价不可由调用方指定 | 部分不支持：无行情时 `price` 即成交价 | §4.2 |
| 交易时间不可伪造 | 不支持：唯一时间源是系统时钟，无检测 | §4.1 |
| 跨进程安全（同机多实例同 home） | 不支持：无锁，会撞 seq 锁账户（已实测） | §3.2 |
| 本地篡改可发现 | 不支持：明文账本、无签名，verify 只做算术 | §4.6 |

---

## 附：本次调查的临时产物

- `crossproc-run.mjs`、`crossproc-child.mjs`：跨进程同账本写入实验（在 `docs/investigation/competition/` 下复跑 `node crossproc-run.mjs`，会生成 `tmp-home/`）。
- 未做的验证：本沙箱禁止 `ps`，无法确认当前机器上正在跑的 DSH 进程数/是否共享 `DSH_HOME`；以上跨进程结论来自代码与两个独立 node 进程的实测，不依赖运行时观测。
