# AI 炒股大赛：行情额度的技术约束与公平性

> 证据附录：本文是事实与实验记录，**当前设计前提以 [../ai-trading-competition.md](../ai-trading-competition.md) 为准**（同一台机器、一个 DSH 进程、N 个 AI 各自一账）。

调研范围：`dsh-fft-paper-trading`（本机模拟盘插件）+ `dsh-fft-base/packages/dsh-fft-ftshare`（行情底座）+ DSH 宿主源码（`thirdparty/deepseek-harness`，只读）。
额度纪律：只做了 1 次真实行情探测（1 个标的），其余结论全部来自代码与既有文档（`docs/design.md`）。
文中数字是量级估算，标注了假设；没有编造精度。

---

## 0. 结论速览

1. **没有报价缓存**：报价层（宿主 `ftshareData.call`、适配器、service）零缓存；一次 `paper_stock_quote` 查 N 只标的 = 串行 N 次上游调用（免费档每只 2 次），而上游其实支持批量接口。
2. **额度天花板是硬约束**：匿名 500 次/24h 按出口 IP，同一台机器上的 N 个实例共用一个池 → 人均 500/N；实时档（有 Key）每小时能烧掉一天额度。
3. **公平性最大风险不是"档位不同"，而是两档混赛 + 共用额度池**：免费档以昨收成交、限价单按昨收判穿越、盘中挂单几乎不成交；实时档按现价成交。混赛等于两套成交规则同场比拼。第二个风险是任一选手刷行情会把全体额度打光。
4. **外部程序直接驱动下单：现状不可行**。插件只提供了挂在 DSH web 端口上、仅 owner 可访问的 `/api/ft-paper-trading`；没有独立端口、没有 CLI。可行路径是 DSH SDK/ACP 拉起 agent（模型调工具），或新增一个 broker 插件（平台支持公开 HTTP 路由）。
5. **N 实例隔离只能"一实例一 `$DSH_HOME`"**：账本、凭据、profile 全在 HOME 下，accountId 硬编码；账本没有跨进程锁，同 HOME 双进程写会 seq 冲突并锁账户。代价是 N 个进程 + N 份 profile/凭据，额度依然共池。

---

## 1. 行情链路：缓存、扇出、调用量

### 1.1 各层缓存现状

| 层 | 缓存 | 证据 |
| --- | --- | --- |
| 宿主行情服务 `ctx.ftshareData.call` | **无结果缓存**，每次都出站；仅 `listTools` 缓存 5 分钟 | `dsh-fft-base/packages/dsh-fft-ftshare/src/index.ts:241,254-276` |
| 出站传输 | 每次调用新建一个 MCP StreamableHTTP 会话（initialize→callTool→close），单次上限 60s | 同上 `src/transport.ts:39,137-167` |
| 浏览器侧 `createFtshareClient` | 有 60s TTL 缓存 | 同上 `src/client.ts:55,114,154-156`；**本插件不走这条**（见下） |
| `FtshareMarketData` 适配器 | 工具清单（`known`）缓存；停牌列表按交易日缓存；**报价、日K无缓存** | `src/data/ftshare-market-data.ts:175-192,329-344` |
| `PaperService` | 只有 tick 用的 `QuoteRefreshGate` + 最近一次 tick 报价快照 | `src/service/paper-service.ts:92-93,671-697` |
| 交易日历 | 按自然年取一次，进程内缓存 + 失败退避 | `docs/design.md:664`；`src/data/ftshare-trading-calendar.ts` |

本插件的行情走宿主服务（`src/index.ts:163-181` 注入 `ftshareData`），面板行情经 `/api/ft-paper-trading` 回到宿主 service（`src/client/index.js:3173,3204`），所以 **浏览器侧的 60s 缓存对模拟盘报价不生效**。

### 1.2 一次多标的查询的扇出

`FtshareMarketData.quotes()` 对每个（去重后的）标的分列调用 `quoteFor()`，逐个 `await`：

- 循环：`src/data/ftshare-market-data.ts:295-313`（`for (const symbol of unique) { await this.quoteFor(symbol) }`，串行）
- 单标的：先 `ft_v4_stock_realtime_day_kline`，参数是 `{ symbols: [apiSymbol] }` —— **只放一个标的**（`:222-248`，尤其 `:241`）；无 Key 时该接口 401/权限失败，再回退 `ft_v1_stock_candlesticks`（`:224-239`，`INTERVAL_UNITS` 两个值，成功即止）。

上游能力（`dsh-fft-base/packages/dsh-fft-ftshare/catalog.json`）：

- `ft_v4_stock_realtime_day_kline`：**批量，不限制标的数量**；
- `ft_v2_stock_candlesticks_batch`：批量，单次最多 20 只。

结论：**N 只标的 = N 次上游调用**（免费档 N×2：实时接口 401 一次 + 日K一次；若上游匿名清单里干脆不列实时接口则 N×1），而适配器完全可以一次批量调用拿全。这是额度浪费的第一大结构性原因（不是"缓存没命中"，是根本没批量）。

附带成本：每次调用新开 MCP 会话（`transport.ts:152-167`），单次往返 0.2–1s 量级、上限 60s。10 只标的串行 ≈ 2–10s；20 行篮子（免费档约 40 次串行调用，外加至多 20 个并发的昨收回填）≈ 10–40s。

### 1.3 哪些路径会周期性拉行情

宿主调度器 5s 一轮（`src/service/scheduler.ts:45,63-73`；`src/index.ts:144-151` 随 fiber 启停），但 `tick` 有两道闸：

- **时段闸**：非连续竞价直接返回、不发请求（`src/service/paper-service.ts:679-681`）；
- **节奏闸 `QuoteRefreshGate`**：实时档最快 5s，一旦报价降级为日K（免费档）或失败 → **300s**（`src/service/quote-gate.ts:17,26,48-58`；`paper-service.ts:687-697`）。

连续竞价窗口 09:30–11:30 + 13:00–14:57 = 237 分钟 ≈ 14,220 秒：

| 场景 | 每标的每日 tick 刷新次数 | 每标的每日上游调用（免费档） |
| --- | --- | --- |
| 实时档（有 Key），5s | ≈ 2,844 | 2,844 |
| 免费档/降级，300s | ≈ 47 | ≈ 95（每次 2 调用） |

其他会额外放大调用的路径：

- **面板可见时 5s 轮询** tick（`src/client/index.js:3008-3012`），与宿主调度器共用同一个 gate，不会叠加，但会重置其节奏；
- **开单框每 5s 重新 preview**（`src/client/index.js:151,3204`，免费档/无报价时降为 300s）——**这条不走 gate**，实时档一天约 2,800 次 preview ≈ 5,700 次上游调用；
- **预览、下单各取一次行情**：`service.preview`/`service.place` 都调 `quoteFor`（`paper-service.ts:397-409,411-450`），`quoteFor` 内部还做 `withPrevClose` → `prevCloseFor` → 日K一次（`:341-374`）；
- **开/收盘边界**：`buildOpen`/`buildClose` 先取一次行情再逐标的取日K（`:278-284,258-271,212-247`），每标的约 2–3 次；
- **额度耗尽后仍在打**：失败不设负缓存，每次刷新仍会各试一次实时接口与日K，等于继续消耗（失败请求是否计入额度以服务端为准）。

单笔交易的上游成本（1 标的，量级）：

| 档位 | preview | place | 合计/单 |
| --- | --- | --- | --- |
| 免费档 | 2 报价 + 1 日K ≈ 3 | ≈ 3 | ≈ 6 |
| 实时档 | 1 报价 + 1 日K ≈ 2 | ≈ 2 | ≈ 4 |

（若实时日K行自带昨收，实时档可降到 2 次/单；免费档回退报价行没有昨收，必须回填。）

### 1.4 免费档与实时档的价格语义

- 无 Key 时实时接口返回 401，报价回退历史日K：`Quote.source = 'daily-bar'`，面板显示"收盘（日K）"，**盘中该价是上一交易日收盘，15:30 后才变成当日收盘**；撮合、预览、涨跌停全部按这个价（`docs/design.md:776-779`；`src/data/ftshare-market-data.ts:35-42,224-239`；`src/agent/tools.ts:162-176`）。
- **一处记载冲突**：`src/core/price-limit.ts:39-45` 的注释按"日K序列在开盘后就含当日（可能未完成的）bar"处理（用"bar 日期 < 今日"过滤），而 `design.md:778` 说盘中报价是上一交易日收盘。二者只有一个是当前事实，**免费档实测（无 Key 环境）时需一并确认**；它决定免费档是"昨收成交"还是"当日盘中价成交"，影响下面第 2 节的一半结论。
- 收盘快照的取价顺序：优先"当日日K"，拿不到就用当时行情（`paper-service.ts:212-247`）；免费档 15:00 写 `day.closed` 时若日K还没更新到当日（15:30 才更新），当日权益会按 T-1 收盘记 → **免费档日收益被抹平/错位**。
- **实测（唯一一次）**：`paper_stock_quote 600519.SH` 返回"现价 1453.95"（未按日K收盘标注），说明**本机当前 profile 已配置 Key、走实时档**。因此免费档路径本次无法直接复现，上述免费档结论均为代码 + 文档推导，冲突点留待免费档环境实测。

---

## 2. 公平性：混档会毁掉比赛

成交规则很简单：**所有成交都按 `quote.last` 全量成交，无滑点**（`src/core/matching.ts:19-27`）。于是"quote.last 是什么"直接决定比赛结果。

### 2.1 混档的具体不公平

| 维度 | 免费档（昨收） | 实时档（有 Key） | 后果 |
| --- | --- | --- | --- |
| 市价成交价 | 上一个收盘价 | 当前价 | 隔夜跳空成为白送收益：跳空高开的票按昨收买入、跳空低开的票按昨收卖出 |
| 限价单判定 | 用不出声的昨收判穿越 | 按现价判穿越 + 逐 tick 重判 | 免费档任何"激进限价"都以昨收立即成交；实时档要等价格真穿越 |
| 挂单撮合 | 盘中 `last` 不动 → 要么立刻成、要么全天不成 | 每次刷新按新价重判，可能盘中成交 | 同一条挂单策略，两档结果不同 |
| 涨跌停 | `prevClose` 来自日K，且 `last == prevClose`，几乎永远在带内 | 按实时价判，可能触发 `PRICE_LIMIT` 被拒 | 风控口径不一致 |
| 当日权益/收盘快照 | 15:00 可能取到 T-1 收盘 | 取当时实时价 | 名次在收盘瞬间被系统性改写 |
| T+1 | 按交易日，不受档位影响 | 同左 | 不是差异点（`src/core/risk.ts:89-104`） |

### 2.2 比混档更隐蔽的风险：额度共池

匿名额度按出口 IP 计，N 个实例同机 → 一个池。任一选手频繁 `paper_stock_quote` / 开面板填单，都能把别人的行情打到"额度已用尽"（`src/service/data-source.ts:99-116,161-177`；`docs/design.md:779-780`）。这不是"慢一点"，而是**报价失败 → 市价单因无行情被拒（`QUOTE_UNAVAILABLE`）、tick 不再成交、日终权益缺失**。引擎里没有按参赛者隔离额度的手段。

### 2.3 赛时应统一到哪一档、怎么强制

现状**没有档位开关**：`PaperSettings` 只有资金与费率字段，没有数据档位（`src/contract.ts:34-55`；`src/core/settings.ts:20-30`）；档位完全由"该实例的 `$DSH_HOME` 里有没有配 Key / 有没有 `FTSHARE_API_KEY` 环境变量回退"决定（`dsh-fft-base/packages/dsh-fft-settings/src/features/api-key/contract.ts:10`、`service.ts:96-117`）。

可选方案，按推荐度排序：

1. **全场统一免费档（推荐）**：成本可控、规则一致。强制手段：每个参赛实例的 `DSH_HOME` 不配置 Key、不设 `FTSHARE_API_KEY`；赛前逐个核验面板 `market/data-source` 的 "free" 状态（`src/service/data-source.ts:56-85`）。代价是所有人按同一个陈旧价成交——比赛退化成"猜隔夜跳空 + 选股"，但至少同规则。
2. **全场统一实时档**：语义最接近真实，但在 500/24h 匿名额度下单人单票就能超 6 倍（见第 3 节），必须有付费额度或集中行情代理，成本最高。
3. **集中撮合（最公平，但要改架构）**：赛事服务端统一取价、统一撮合，插件只做下单入口与展示；参与者本机的行情档位不再影响成交价。这条同时解决额度共池与"选手本机可改文件"的作弊面。
4. 禁用 `price`（手动参考价）**不解决问题**：它只影响风控估值，成交仍按 `quote.last`（`src/core/risk.ts:22-32`；`matching.ts:19-27`）。

额外作弊面：参赛 AI 若有 bash 权限，可以改 `~/.dsh/.env`、凭据、甚至直接改账本 JSONL（账本是明文 append-only 文件，`$DSH_HOME/paper-trading/default/events.jsonl`）。统一档位/额度必须配进程或文件级沙箱，不能只靠"约定不配 Key"。

---

## 3. N 个 AI 同机：成本估算

### 3.1 假设

- 交易时段按 237 分钟算；免费档 tick 300s，实时档 5s（第 1.3 节）。
- "轻" = 每天 10 次行情查询 + 3 笔交易；"中" = 另持有 1 只标的整个时段（面板关闭，只有调度器）；"重" = 面板常开且填单框有草稿（每 5s/300s 一次 preview）。
- 额度池：匿名 500 次/24h 按出口 IP，同机实例共池。

### 3.2 单个 AI 每日上游调用量（免费档，量级）

| 场景 | 估算 |
| --- | --- |
| 轻（10 查询 + 3 单） | 10×2 + 3×6 ≈ 40 |
| 中（轻 + 持 1 只满场） | ≈ 40 + 95 ≈ 135 |
| 重（中 + 面板常开填单） | ≈ 135 + 140 ≈ 275 |

实时档：持仓 1 只满场 ≈ 2,844；面板常开再叠 ≈ 2,800–5,700 → 单人单日 5,600–8,500，**是 500 额度的 11–17 倍**。

### 3.3 N 人同机（免费档，按上表区间）

| N | 只轻量查询/交易 | 各持 1 只（中） | 面板常开（重） | 相对 500 额度 |
| --- | --- | --- | --- | --- |
| 10 | 400 | 1,350 | 2,750 | 轻 0.8×；中/重 2.7–5.5× |
| 50 | 2,000 | 6,750 | 13,750 | 4–27× |
| 100 | 4,000 | 13,500 | 27,500 | 8–55× |

实时档：单人即 6–17×，N=10 就是 100× 以上，直接不考虑。

**首个瓶颈**：共享匿名额度，而不是"串行队列"——插件没有全局并发上限或重试预算，每个 RPC 请求独立出站；只有账本写入在进程内排队、scheduler 不重叠触发（`src/store/repo.ts:190-208`；`src/service/scheduler.ts:63-73`）。所以在额度打光前，先看到的是**限流后的失败**和**逐标的串行的慢**（每调用一个新 MCP 会话，N 只 N 个往返）。第二个瓶颈是 MCP 会话建立开销；第三个是面板 5s 预览（不走 gate）；scheduler 本身反而有闸门保护。

**可承载规模判断**：
- 免费档 + 每人都持仓看盘：约 2–5 人；10 人要压到"每日刷新 15–30 分钟一次 + 每人最多 1–2 只票"，并明确禁用高频 `paper_stock_quote`；
- 50–100 人：必须有集中行情服务（一次取价、全实例共享缓存，成本从 N× 降到 1×）+ 付费额度 + 服务端速率限制，靠本机插件直连不可行。

### 3.4 名额之外的成本（进程/面板）

- 每个实例 = 一个 DSH 进程（桌面端还有 Electron 外壳）。粗估单实例常驻 0.2–0.8 GB（web profile 与桌面端差异大），N=10 已是数 GB，100 个不现实；
- 端口由 webServer 以 `port: 0` 由 OS 分配（`packages/host/webserver/src/index.ts:76-86`），**不会端口冲突**，但每个实例一个 URL/窗口；
- 模型调用并发与 DSH 实例数无关（走远端 API），不是本插件的瓶颈。

---

## 4. 外部程序能否直接驱动下单

### 4.1 插件侧只有一条同源路由

- 路由：`/api/ft-paper-trading`，POST，缓冲体 256 KiB（`src/contract.ts:10-12`；`src/service/route.ts:31-65`）；仅限 `connection.fetch.register` 的 exact Fetch 路由，挂在 DSH web 服务器上（`src/index.ts:196-202`）。
- **没有**独立 HTTP 端口、**没有** CLI；endpoint 列表见 `src/service/rpc.ts:104-222`（`order/place`、`basket/place`、`tick` 等）。
- 鉴权不在插件里，而在 DSH connection：
  - exact 路由只对 **owner** peer 开放，其它 peer 直接 403（`packages/client/connection/src/rpc-host.ts:215-222`）；
  - 入口还要过 Host/Origin 栅栏 + 浏览器 cookie / API cookie（`rpc-host.ts:122-137`；`browser-auth.ts:240-390`）；
  - cookie 来自每次进程启动随机的 **launch token**：`GET /connect?token=<launch token>` 换 Set-Cookie（`browser-auth.ts:180-201,315-355`），token 只出现在启动 URL 里。
- 所以：**第三方程序要下单，必须拿到某个实例的 launch token（或浏览器 cookie），POST 该实例的 web 端口**。技术路径存在（`/connect` → cookie → `/api/ft-paper-trading`），但这是内部机制、不是公开 API；每个实例每次启动都要重新抓 token，cookie 还绑定 Host。作为赛事生产链路不可靠，也不该依赖。

### 4.2 DSH 提供的正规外部路径

- **SDK**：新行分隔 JSON-RPC（stdio）驱动完整 runtime，`session/prompt` 是唯一入口，**没有"直接执行工具/RPC"的方法**（`packages/sdk/protocol/README.md:41`）。
- **ACP**：stdio JSON-RPC 的自动化 agent 服务，同样是"创建会话 + 发 prompt"（`packages/acp/README.md`）。
- 两者都是**拉子进程**，不是连到已运行的实例。

### 4.3 平台层还能怎么补

插件/新插件可以用 `ctx.webServer.register()` 注册**公开 HTTP 路由**（不限 owner，`webhook-github` 就是这么暴露 GitHub webhook 的：`packages/experimental/webhook-github/src/index.ts:52-66`；`packages/host/webserver/src/index.ts:366-376`）。所以"赛事中心服务 → 本机插件"可以做成一个 broker 插件：对外 HTTP（带自己的签名/鉴权）→ 内部调 `PaperService`；或做成 MCP server 让每个参赛 agent 挂载。

**结论**：现状下"中心化赛事服务远程驱动 N 个本机插件"**不可行**；可行的两条路是 ①每个参赛者一个由 SDK/ACP 驱动的 agent，赛事中心只通过提示词/成绩单交互（下单不可确定、不可审计）；②新增 broker 插件/集中交易服务（推荐，顺带解决额度与公平性）。

---

## 5. DSH 侧多实例隔离

### 5.1 事实

- 插件数据路径 = `$DSH_HOME/paper-trading/<accountId>/`，`accountId` 在入口硬编码为 `'default'`（`src/store/paths.ts:8-29`；`src/index.ts:68-70`；`src/contract.ts:457`）。
- `$DSH_HOME` 由进程环境变量决定，未设则 `~/.dsh`（`src/store/paths.ts:8-14`；宿主同义：`packages/util/home-paths/src/index.ts:135`）。
- **profile 与账本无关**：profile 只是 `$DSH_HOME/profiles/<name>` 下的配置层（`packages/boot/app-boot/src/profile.ts:5-20`）。会话数据、凭据也都在同一个 HOME 下。
- **账本没有跨进程锁**：写入是 `open(file,'a')` + append，只有进程内 `enqueue` 串行（`src/store/event-store.ts:56-76`；`src/store/repo.ts:190-208`）。两个进程共用同一个 HOME 并发写 → 相同 seq 的不同事件 → 下次重放判定违规 → 账户锁定（`repo.ts:167-184`）。

### 5.2 结论与代价

- **要 N 个互不干扰的参赛实例，必须一实例一 `DSH_HOME`**（例如 `DSH_HOME=~/.dsh-arena/a1 dsh web`）。同一个 HOME 下多 profile 不行（账本同路径、accountId 同值）。
- 代价：
  1. N 份 profile 依赖安装（bundle/插件要各装一遍，可用复制 profile 目录 + pnpm 复用加速）；
  2. N 份设置与凭据：统一免费档时都不配 Key；统一实时档时每份都要配 Key（并各自消耗额度）；
  3. N 个 DSH 进程 + N 个浏览器窗口/URL（端口 OS 自动分配，不冲突），内存/CPU 按实例叠加；
  4. **额度仍共池**（匿名按出口 IP；配 Key 则按 Key）——隔离的是账本，不是行情预算；
  5. 单实例内多个 agent/会话**不能**各用一个账户：一个插件实例只开 `default` 一个账户。
- 轻量替代：改插件使账户 id / 数据目录可由配置或环境变量注入（当前没有），就能在同一 HOME 下多账户；或把"账本 + 行情"整体上移到赛事服务，本机只保留 UI。

---

## 6. 给赛事策划的最小建议

1. **统一档位**：优先全场免费档（不配 Key，赛前用 `market/data-source` 逐个核验），并在规则里声明"成交价=最近日收盘"，避免选手以为是实时价。
2. **先量额度再定人数**：免费档现实容量 2–5 个"持仓看盘"的 AI；10 人需限制持仓数 + 行情降到 15–30 分钟级；50+ 必须集中行情代理/付费额度。
3. **改掉 3 个额度黑洞**（不改代码也可用规则规避）：多标的批量取价（上游支持批量，适配器却逐只调）、面板 5s preview（不走 gate）、免费档每次刷新先撞一次 401 的实时接口。
4. **外部接入走 broker**：不要试图遥控 DSH 端口；要么 SDK/ACP 驱动 agent，要么新写一个公开 HTTP/MCP 的赛事交易服务，集中撮合、集中取价、集中审计。
5. **防作弊**：参赛者若能用 shell，统一档位与额度都能被本地改文件绕过；至少要把 `$DSH_HOME` 做成只读挂载或独立沙箱，并在赛前/赛后核验账本一致性。
