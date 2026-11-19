# DSH 宿主作用域能力调查（一个进程 N 个 AI 各自一账）

调查范围：宿主源码只读核对，目标形态是「同一台机器、同一个 DSH 进程，N 个参赛 AI 各一个会话、各一个账本，主办方一个界面看榜单」。本文只给宿主侧事实与可行性判断，不写插件实现方案。

## 0. 版本与调查边界

- 源码 checkout：`thirdparty/deepseek-harness`，HEAD = `687f282e86`，tag `dsh-v0.2.1-rc.2`（`git describe`）。下文 `路径:行号` 全部出自该工作树。
- 本机真正在跑的桌面应用是 **0.2.2-rc.1**（`/Applications/DeepSeek Harness.app/Contents/Info.plist` 的 `CFBundleShortVersionString`）。两者差一个 minor 版本；已按 0.2.2-rc.1 的 tag 发起核对（`git ls-remote` 确认远端存在 `dsh-v0.2.2-rc.1`），但拉取源码对象在本次调查时限内未完成，因此 **0.2.2 的行号差异属未确认**。下文凡标「未确认」即此意；结论性语义（作用域继承、restrict 语义、子 agent 身份）来自 0.2.1-rc.2，未跨版本验证。
- 本机 profile：`~/.dsh/profiles/desktop`，bundles 含 `@deepseek-ai/dsh-web-app`（带 preset 机制）与 FT 产品线 bundles；profile 覆盖了 `agent-preset-registry` 的 `default: ft-finance` / `selectedDefault: standard`（`~/.dsh/profiles/desktop/cordis.patch.yml:589-593`）。
- 宿主侧没有「参赛者/比赛/账本」这类概念；本文只回答宿主能不能承载「按 AI 隔离工具与身份」。

## 1. 事实表

### 1.1 工具注册表天然是「全局层 + 作用域层」

| 事实 | 证据 |
|---|---|
| 工具注册表由 `ScopedLayers` 承载：一个全局层 + 按 scope key 的覆盖层；读时沿父链取层，越近越优先 | `packages/core/scope/src/store.ts:159-217` |
| 每个 scope 层聚合三样东西：`tools`（注册表）、`restrictions`（allow/deny 掩码）、`guards`（单调拒绝钩子） | `packages/core/tools/src/index.ts:734-750` |
| 注册归属由调用方 ctx 的 scope tag 决定；`agent.ctx` 就是按 Agent 实例 mint 的 scoped ctx | `packages/core/scope/src/index.ts:137-152`；`packages/core/agent-loop/src/agent.ts:128-133`；`packages/core/agent/src/runtime-types.ts:164-175` |
| 官方文档口径：「Register globally or in the calling agent scope. Scoped tools shadow globals」 | `packages/core/tools/src/index.ts:1065-1096` |
| 同一层内重名直接抛错（提示改用 `agent.ctx` 注册 per-agent 变体）；跨层同名合法，近层遮蔽远层 | `packages/core/tools/src/index.ts:746-750`、`:1193-1217` |
| 模型可见工具 schema 是**按 scope** 生成的 | `packages/core/tools/src/index.ts:1019-1037`、`:1268`；装配时 `scope: agent`（`packages/core/agent/src/dispatch.ts:174-176`、`packages/core/agent-loop/src/agent.ts:272`） |

结论：**按 agent 注册工具、并遮蔽同名全局工具，是宿主一级能力**，不是 hack。隐藏的工具对该 agent 不仅隐藏 schema，也查不到（`get(name, scope)` 返回 undefined → `UNKNOWN_TOOL`），见 `packages/core/tools/src/index.ts:1238-1241`、`:1266-1268`。

**仓内现成范例**（证明这条路已被产品使用）：Agent Team 的 9 个团队工具不是全局注册，而是 `install(agent, ctx, config)` 在**该 agent 的 scope** 里注册，靠 `agent/created` 事件安装、`agent/disposed` 卸载，且只对 Team 成员装（`packages/experimental/tool-agent-team/src/index.ts:168-176`、`:411-427`）。同一模式可直接用于「参赛者守卫」。

### 1.2 `tools.restrict({allow, deny})` 的真实语义

| 事实 | 证据 |
|---|---|
| 只能在 scoped ctx 调用；从全局 ctx 调用直接抛错（"a context-global restriction would mask every agent"） | `packages/core/tools/src/index.ts:1105-1109` |
| 空 filter 抛错；`run_code`（PTC 传输）不可被 restrict | `packages/core/tools/src/index.ts:1112-1121` |
| 名字必须命中「当前继承面」（global 层 + 祖先 scope 层）的 `restrictableNames`，否则抛 `names unknown global tool ...`；报错文案叫 "global"，实际集合是**继承面** | `packages/core/tools/src/index.ts:1122-1125`、`:1202-1208` |
| 掩码只过滤**继承面**（global + 祖先层），**永不过滤本层注册**；注释明确这是为了让子 agent 的 structured-output 机制不被过滤器削掉 | `packages/core/tools/src/index.ts:1170-1182`、`:1200-1217` |
| 沿作用域链**交集**：任一祖先的 restriction 对全部后代生效 | `packages/core/tools/src/index.ts:1206-1208` |
| 能 deny 全局工具（如本机 host plane 里的 `paper_*`、`terminal_*`、`session_*`），也能 deny 祖先（preset）贡献的工具（如标准 preset 里的 `bash`） | 同上两条；preset 贡献属于祖先层，见 1.3 |

要点：
- 「能不能 deny 掉全局注册的 `paper_*` 与 `bash`」→ **能**，前提是该名字在调用 restrict 的那个 scope 的继承面上，且调用时机在目标工具注册之后（否则直接抛 unknown）。全局工具在 host boot 后即为继承面一部分；preset 行在 preset 激活时调用 restrict 则要与全局行顺序配合，**顺序依赖是未确认的部署细节**。
- 「unknown global tool 是否要求名字必须是已注册的全局工具」→ 语义上要求必须是**当前可继承的名字**；错误文案只说 global（README `packages/core/tools/README.md:85` 也写作 "global tools one agent inherits"），与代码实现（含 preset 祖先贡献）存在措辞落差，以代码 `:1202-1208` 与 `:1178-1182` 的注释为准。
- restrict 是**代码调用**，宿主没有 YAML 级「工具白名单」字段；要把参赛者限制到 `paper_*`，必须有插件在 agent scope（或 preset scope）里调用它。

### 1.3 preset 机制：它是「按会话选择的子插件行列表」，作用域比 agent 大一号

| 事实 | 证据 |
|---|---|
| preset = 一行 `@deepseek-ai/dsh-agent-preset`，config 为 `{id,name?,description?,order?,plugins[]}`，`plugins` 是任意 Cordis 插件行（可带 config、`!!js`、group、isolate） | `packages/preset/agent-preset/src/index.ts:16-26`；`packages/preset/agent-preset-registry/src/definition.ts:5-13` |
| registry 在 host plane 声明，config 有 `default` 与用户可选 `selectedDefault`；默认 preset 由此决定 | `packages/bundle/web-app/cordis.patch.yml:586-590`；`packages/preset/agent-preset-registry/src/index.ts:56-75` |
| 每个 preset 声明编译成一个 **generation scope**，行都挂在这个 scope 下；同一 preset 的多个会话通过 `retain()` 复用同一个 generation（`users++` 引用计数），**共享同一份插件实例** | `packages/preset/agent-preset-registry/src/index.ts:103-135`、`:232-247`、`:281-292` |
| 会话加入 preset 的方式是把 agent scope 的**父链**指到该 generation scope（`bindScopeParent`） | `packages/preset/agent-preset-registry/src/index.ts:250-274`；`packages/core/scope/src/index.ts:72-96` |
| preset 行运行在 preset scope，**不是**单个 agent 的 scope；`mountPreset` 只要求上下文有 scope tag | `packages/preset/agent-preset-registry/src/mount.ts:204-216` |
| preset 行可带自己的插件（含我们自己的「守卫」插件）：`plugins` 行经 Loader 正常挂载，名称/配置不受限 | `packages/preset/agent-preset-registry/src/mount.ts:204-216`；`packages/preset/agent-preset/src/index.ts:16-26` |
| preset 能带提示词/人格：`dsh-persona` 行注释明确它是 **scope-only**，挂在 preset 里就覆盖该组合的人格（prefix/suffix） | `packages/preset/persona/src/index.ts:1-12`；示例 `packages/bundle/web-app/presets/standard.patch.yml`（persona + tool-bash 等行）、FT 自己的 `dsh-fft-bundle/packages/dsh-fft-bundle/cordis.patch.yml:50-60`（`id: ft-finance` 的自定义 preset，persona 前缀 + bash + fs + job 等行） |
| 行内工具可带子能力开关（例如只读 fs），说明「同一工具、不同配置」也是 preset 的职责 | `packages/bundle/web-app/presets/minimal.patch.yml`（`tool-fs` 的 `read:false / write:false`） |
| 会话选择 preset：桌面/Web 有「新会话 chip」选择、会话头只读标签、设置页设默认；**首轮开始后锁定** | `packages/client/ui-agent-preset/src/client/index.ts:1-14`；`packages/preset/agent-preset-registry/src/index.ts:349-370`（`agent-preset/locked`） |
| 子 agent 可以独立选 preset：`tool-subagent` 的 `agentPreset` / `allowedAgentPresets` 配置，仅对声明的 spawn 类 provider 有效；`persona`/`toolFilter` 已从该工具配置中移除，官方口径是「去 Agent Preset 里配、用 agentPreset 选」 | `packages/subagent/tool-subagent/src/preset-selection.ts:4-20`、`:78-82`；`packages/subagent/tool-subagent/src/index.ts:147-152` |

关键推论（对隔离方案影响最大）：
1. **同一 preset 的所有会话共享一份插件状态**。preset 行里注册的工具/提示词/限制对所有用该 preset 的参赛者完全一致；要「每个 AI 自己的守卫/人格」，只能 (a) 每个参赛者一个 preset（N 份行列表，无继承机制，得复制），或 (b) 插件按 `exec.agent`/`agent.id` 在运行期做区分。
2. **preset scope 的限制与守卫对后代生效**（含该 preset 下派生的子 agent，因为子 agent 也 join 同一 preset generation），而 **agent scope 上的限制/注册不会传给子 agent**（见 1.4）。
3. preset 是**会话级**的，不是会话内可切换的：首轮后被锁，所以「比赛中途换 preset」不可行，没有隐藏工具/换人格的口子（也是好事）。

### 1.4 Agent 身份与子 agent/teammate（串账风险的核心）

| 事实 | 证据 |
|---|---|
| `Agent.id` 就是 `SessionId`（`readonly id: SessionId`）；`agents.enter` 还断言 `agent.id === agent.session.id` | `packages/core/agent/src/types.ts:14-17`；`packages/core/agent/src/index.ts:463-464` |
| 模型直调工具：每个 Agent 的驱动在自己的 `withInitiator(this)` 里跑，`executeToolCalls` 用 `requireInitiator()` 把**当前 agent** 写进 `exec.agent` | `packages/core/agent-loop/src/agent.ts:234`；`packages/core/agent-loop/src/tool-calls.ts:68-81` |
| `ToolExecution.agent` 文档：「The agent on whose behalf the call runs (set by the agent loop)」，类型可选 | `packages/core/tools/src/index.ts:339-340` |
| PTC 模式：`run_code` 内部子调用**继承外层 exec.agent**（工具面也按该 agent 的 scope 解析） | `packages/core/tools/src/ptc.ts:553`、`:691`、`:751-752` |
| 子 agent / teammate 一律是**新 Agent、新 SessionId**：子会话 meta 记 `parentSession` + `origin:'subagent'`，sessionId 由调用方指定 | `packages/subagent/subagent/src/child-agent.ts:135-157`、`:282-291`；`packages/subagent/subagent/src/manager.ts:913-925`；teammate 的 childId 是 `randomUUID()`（`packages/experimental/agent-team/src/roster.ts:242`） |
| 子 agent 的驱动同样在自己的 `withInitiator(child)` 里跑 ⇒ 子 agent 内的工具调用 `exec.agent` = **子 agent**，不是父 | 同前两条；`packages/core/agent-loop/src/agent.ts:234` |
| 子 agent 默认**继承父的 preset generation**（`composeFrom(parent.ctx)`），而不是 join 父 agent 的 scope | `packages/subagent/subagent/src/child-agent.ts:186-215`；`packages/preset/agent-preset-registry/src/index.ts:297-315` |
| 因此父 agent scope 上注册的工具/限制**不向下继承**；作用域链只从 agent scope 走到 preset scope | `packages/core/scope/src/index.ts:98-102`；`packages/core/tools/src/index.ts:1186-1217` |
| 子 agent 的策略：approval 固定 `'never'`（无法中途批准），沙箱模式继承父会话显式 override，preset 身份继承 Auto/Full access | `packages/subagent/subagent/src/child-agent.ts:228-275` |

对「各自一账」的直接含义（重点）：
- 宿主**没有任何机制**把子 agent 的工具调用记到父账上。`exec.agent` 就是子 agent。
- 若账本按 `exec.agent.id` 分片：**参赛 AI 只要合法派生子 agent（`subagent`/`subagent_fork`/`workflow`/teammate 都是新 agent），那笔交易就会落到一个新的、没人认领的账本**（串账/多账，不是覆盖别人账）。防法只有：参赛 preset 不含任何派生类工具行，或守卫插件在 `exec.agent` 层拒绝非「参赛者主会话」的调用。
- 若账本按「参赛者主会话」分片：插件必须自己从子会话向上溯源（`session.header.parentSession` 链，`child-agent.ts:147`）。宿主没有现成的「root participant」聚合，**溯源的可用 API 属未确认**（Session header 里有 parentSession，但链的上溯、跨进程 teammate 的 parent 是否存在需实测）。
- teammate 与子 agent 的区别只是多了一层 Team roster；`spawn_teammate` 请求**没有 preset 字段**（`packages/experimental/agent-team/src/types.ts:165-172`），所以 teammate 一定跑 Lead 的 preset；想让「主办方」和「参赛者」用不同 preset，**不能靠 Agent Team 的 Lead/teammate 结构**，只能各自开普通会话。

### 1.5 拉起方式对照

| 方式 | 指定 preset | 给 prompt 自动跑 | 身份映射 | 证据 |
|---|---|---|---|---|
| 桌面/Web GUI 新会话 | 能（新会话 chip；锁定后不可改） | 人工输入 | 会话 id 由客户端生成；会话头显示 preset | `packages/client/ui-agent-preset/src/client/index.ts:1-14` |
| Host 业务 API（`ctx.sessionController`） | **能**（`SessionCreateRequest.agentPreset`） | **能**（`prompt`） | 调用方可**自定 `sessionId`**，天然可编码「p1/p2…」；返回 created `sessionId` + 实际 preset | `packages/api/session-controller/src/types.ts:288-306`；`packages/api/session-controller/src/agent.ts:383-400`；`packages/api/session-controller/src/commands.ts:109-154`、`:319` |
| `dsh headless` | 不能选（无 preset 参数） | 能（一个任务一次） | 支持 `--session-id` 续跑；若该会话记录的 preset 本 profile 未组合则拒绝 | `packages/bundle/headless/README.md:12`、`:33`、`:74` |
| SDK（JSON-RPC，`packages/sdk/server`） | 不能（代码注释 "No preset composition"，agent 不 join 任何 preset，读 host plane） | 能 | 调用方给 sessionId | `packages/sdk/server/src/server.ts:398-416` |
| ACP（`packages/acp`） | 不能（`newSession` 不接 preset；同上注释） | 能 | 调用方拉起 session，其 `setup(agentCtx)` 就是 per-agent 注册的现成范本 | `packages/acp/acp/src/index.ts:203-214`；`packages/acp/acp/src/session.ts:120-140` |
| Agent Team `spawn_teammate` | 不能（请求无 preset 字段） | 能（初始 prompt） | 能：roster 有 name + child session id，journal 落在 Lead 会话日志 | `packages/experimental/agent-team/src/roster.ts:229-300`；`.../types.ts:165-172` |
| `subagent` 工具 | 能（`agentPreset` / `allowedAgentPresets`，spawn 类 provider） | 能 | 子会话 id 由运行期分配，父会话日志有 descriptor | `packages/subagent/tool-subagent/src/preset-selection.ts:4-20`；`.../subagent/src/manager.ts:913-925` |
| 会话标题 | — | — | 标题可从首条人类消息生成或显式 rename，可作展示名，**不能当主键**（可改、重名） | `packages/session/session-title/README.md:12` |

结论：**organizer 最可控的拉起路径是 Host 业务 API**（`create({ sessionId, cwd, agentPreset })` + `prompt`）：一次调用就把「参赛者标识 → 会话 → preset → 首条指令」钉死，并且能拿到稳定映射；headless 只能续跑已存在的参赛会话（且 preset 必须已被 profile 组合）。

### 1.6 沙箱、权限与其它限制手段

| 手段 | 能做到什么 | 不能做什么 | 证据 |
|---|---|---|---|
| preset 行裁剪 | 参与者 preset 里不写 `tool-bash`/`tool-fs`/`tool-subagent` 等行 → 这些工具**根本不存在**（模型看不到 schema） | 不能删掉 host plane 全局注册的工具（`paper_*`、`terminal_*`、`session_*` 等） | `packages/bundle/web-app/cordis.patch.yml:475-500`（host plane 的模型工具行被 `disabled: true`，工具行移入 preset） |
| `tools.restrict({deny})` | 按 agent/preset scope 掩掉继承面上的任意工具名（可全局工具） | 不能掩本层注册；名字必须已存在；不能 restrict `run_code` | `packages/core/tools/src/index.ts:1105-1132`、`:1170-1217` |
| `tools.guard(fn)` | 单调 deny（可全局 / 可 agent scope），拿到完整 `execution`（含 agent、参数）→ 可做「只允许 paper_*」「只允许主会话」等 policy | 是代码 API，无 YAML 配置；返回字符串即拒绝，无「放行」能力 | `packages/core/tools/src/index.ts:1134-1162` |
| Permission preset | 把「沙箱模式 + 审批策略」捆绑成命名 preset；`permissionPresets.set(session, name)` 可**逐会话**钉住；新会话发布前 pin 一次；子 agent 自动 pin `never` | 不改变工具可见性；子 agent 不能中途获得审批，需要审批的操作会直接失败 | `packages/interaction/permission-presets/README.md:12-16`、`:398-402`、`:428-436`；`packages/subagent/subagent/src/child-agent.ts:228-275` |
| Sandbox | 约束 **子进程** 的文件效果（read-only / workspace-write / danger-full-access）与文件写入工具的目标 | 不会移除工具本身；`terminal_*`/`bash` 存在就仍可执行 | `packages/sandbox/README.md:12-16`；`packages/fs/fs-sandbox/README.md:12`；`packages/fs/fs-sandbox/src/index.ts:56-64` |
| guard 包（`repeat-tool-reminder`、`timeout-policy`） | 循环卫生/超时 | 不是能力白名单 | `packages/guard/README.md:9-13` |

**限制手段清单（按实际可用来排序）**：参与者 preset 行裁剪（最硬）→ `tools.restrict`（按会话/按 preset 遮全局工具）→ `tools.guard`（运行期 deny，可做「主会话/子会话」区分）→ permission preset（沙箱+审批）→ sandbox（兜底文件效果）。缺口：**没有声明式「工具 allowlist」字段；没有「只能调某前缀工具集」的宿主能力**；preset 不能继承（N 个参赛者要 N 份行列表）。

### 1.7 本机现状：全局工具面比想象的宽（直接决定风险等级）

- `@deepseek-ai/dsh-web-app` 已把模型可见工具行从 host plane 移入 preset（`packages/bundle/web-app/cordis.patch.yml:475-500` → `presets/standard.patch.yml:21-22` 等）。所以**新建会话只看得见 preset 里的工具**，这是隔离的基础。
- 但本机 profile 还挂了若干 host plane 的 bundle，它们注册的模型工具对**所有** agent 可见（global 层）：
  - `@deepseek-ai/dsh-experimental-session-search` → `session_search` 等 5 个工具（`packages/experimental/session-search/cordis.patch.yml:13-14`；`packages/experimental/tool-session-query/src/index.ts:65-115`）；
  - `@deepseek-ai/dsh-experimental-terminal-bundle` → `terminal_open/terminal_send/...`（`packages/experimental/terminal-bundle/cordis.patch.yml:18`；`packages/experimental/tool-terminal/src/index.ts:165-203`）——**即使参赛 preset 不含 bash，参赛 AI 仍能开终端敲 shell**；
  - FT bundle 的 `paper_*` 工具（host plane 行，`dsh-fft-paper-trading/cordis.patch.yml:24-25`：`- id: ft-paper-trading / name: '@dsh-ft/dsh-fft-paper-trading'`；工具在 `dsh-fft-paper-trading/src/agent/tools.ts:113-233` 等 `tools.register`）。
  - `tool-agent-team` 是例外：它**不是**全局注册，而是按 Team 成员在 `agent.ctx` 里注册（`packages/experimental/tool-agent-team/src/index.ts:168-176`、`:411-427`），非 Team 会话看不到 `spawn_teammate`。
- 由此：**「只能调 paper_*」不能在预设层完成**——必须再叠加 `restrict`/`guard` 把 `terminal_*`、`session_*` 及其它全局工具遮掉；而这份名单随 profile 组合变化，不是稳定契约。
- **跨会话读别人账的风险**：`session_*` 工具的跨会话授权标准是「目标会话 cwd 与调用方 cwd 完全相同」（`packages/experimental/tool-session-query/src/workspace-access.ts:82-98`；README 亦如此声明 `packages/experimental/tool-session-query/README.md:12`）。同一工作区里创建的参赛会话 cwd 相同（GUI 从工作区建会；`cwd` 缺省取宿主进程 cwd，见 `packages/api/session-controller/src/index.ts:163`）→ **同 cwd 的参赛者可以 `session_search` 读到别人的会话（含其交易与提示词）**，除非 deny 掉这批工具。
- **账本现状**：paper-trading 插件是单账户实现——`src/index.ts:69` 用 `DEFAULT_ACCOUNT_ID` 建唯一 repo，futures 同理（`src/index.ts:111`、`src/store/futures-repo.ts:101`），路径固定为 `$DSH_HOME/paper-trading/<accountId>/events.jsonl`（`src/store/paths.ts:24-30`、`:17-21`）。也就是说**一个进程目前只有一套股票账 + 一套期货账，所有会话共用**；宿主不提供账户隔离，这是插件侧事实（改不改属另一任务）。

## 2. 可行性结论：「一个进程 N 个 AI 各自一账」

**宿主能力：可行。** 逐条对照用户目标：

1. N 个 AI 各一会话：可行。一个进程内多 Agent 并存是基本盘（`ctx.agents.list()/get()`），每个会话创建可指定 preset（`packages/api/session-controller/src/types.ts:288-306`），Web GUI 天然多会话。
2. 每个 AI 一套工具面：可行且是宿主设计目标。preset 决定「有哪些工具」，`restrict`/`guard` 决定「剩下的工具里还能调哪些」，两者都在 agent/会话维度生效。
3. 每个 AI 独立账本：**宿主不提供**，但宿主提供了「识别调用者」的全部要素（`exec.agent: Agent`，`id = sessionId`，`parentSession` 链）→ 账本分片是插件侧能做的事。**当前插件是单账本，必须先改造，才谈得上各自一账。**
4. 主办方一个界面：会话与数据都在同一进程；榜单属于客户端插件/页面的事，不在宿主能力范围（未调查）。

**要成立必须配合的四件事**（宿主侧都有落点，全部需要插件或 profile 改动）：
- 参赛者 preset：只含比赛必需的行（省掉 bash/fs/subagent/workflow/plan 等），并把 persona 写成「参赛规则」；每个参赛者若需要不同人格/守卫，就得**一人一个 preset**（无继承，复制行）。
- 守卫：一个 host plane 插件听 `agent/created`（serial、发布前完成，`packages/core/agent/src/runtime-types.ts:250-262`），按 sessionId/标题判定「谁在参赛」，往该 `agent.ctx` 注册/限制工具；或在 preset 行里用 `restrict`+`guard` 做统一收口（这对所有该 preset 会话 + 其子 agent 生效）。
- 拉起与映射：用 `ctx.sessionController.create({ sessionId: 'p1', cwd, agentPreset })` + `prompt`；sessionId 自定即映射表；需要「第几号参赛者」这种强约束就靠这个。
- 权限：permission preset 逐会话 `set` 到 read-only + never（无审批弹窗），避免比赛被审批卡住；文件写与 shell 由沙箱兜底，但**不要依赖沙箱代替工具限制**。

## 3. 风险清单（按严重度）

1. **子 agent 串账（最高）**：子 agent/teammate/workflow 子任务都是新 Agent、新 SessionId，工具调用 `exec.agent` = 子 agent（1.4）。账本按 agent 分 → 交易落进「无主新账」；账本按主会话分 → 插件必须沿 `parentSession` 上溯，且 teammate 的 parent 链是否总有对应参赛者主会话**未确认**。参赛 preset 必须无任何派生工具，守卫插件还要在 `exec.agent` 层拦「非参赛主会话」。
2. **全局工具面泄漏**：本机 profile 里 `terminal_*`、`session_*`、`paper_*` 全是 global；terminal 等于绕开 preset 的 shell，session_search 等于偷看别人会话（同 cwd 即授权）。仅靠 preset 不做 restrict 是**不安全**的，且这份名单随 profile 漂移，必须每次 profile 变更后重算（1.7）。
3. **preset 共享作用域**：同一 preset 的多会话共享一份插件实例与提示词（1.3），所以「每 AI 独立守卫状态/独立人格」不能靠 preset 内部自然隔离；要么 N 个 preset，要么守卫按 `exec.agent` 自行区分。若守卫把状态挂在 preset 层变量上，A 的拦截会影响 B。
4. **父 agent 限制不向下继承**：在 Lead 会话 scope 上做的 restrict/注册不会作用于它派生的子 agent（1.4）；只有 preset scope 的才向下传。任何「限制参赛者」的实现必须放在 preset scope 或每个 agent scope，放错层就是空的。
5. **restrict 的时机与名单约束**：名字必须已存在（否则抛 unknown，1.2），部署顺序会影响启动；帮派名单随 profile 变化 → 建议用 guard 做「默认拒绝、白名单放行」而不是穷举 deny。
6. **审批被子 agent 固定为 never**：派生出去的子 agent 无法中途批准（1.4）；如果参赛策略被写成需要审批的操作，子 agent 会直接失败而非卡住。
7. **版本错位**：源码 checkout 0.2.1-rc.2，实跑应用 0.2.2-rc.1（§0）。1.3 中还看到 FT bundle 的注释提到「Host default since 0.2.2」（`dsh-fft-bundle/packages/dsh-fft-bundle/cordis.patch.yml:87-91` 的 `tool-fs applyPatch` 注释）——说明 0.2.2 有行为差异；本轮未能在 0.2.2-rc.1 上逐行复核，行号与个别默认值可能变化。
8. **账本改造的真实缺口**：当前单账户（1.7），「各自一账」不是打开开关，而是插件要新增「账户路由 + 按参赛者分片 + 榜单聚合」；且历史账本/快照/恢复路径都要带 account 维度（`src/store/paths.ts:17-30` 已有 accountId 形参，但 `src/index.ts:69/111` 写死 `DEFAULT_ACCOUNT_ID`/`FUTURES_ACCOUNT_ID`）。
9. **客户端可见性**：一个界面看多个会话可以，但「榜单」若要跨会话聚合实时数据，需要客户端插件/服务；宿主未提供通用榜单/记分板能力（未调查）。另外 `session_title` 可被改名，不能当参赛者主键。

## 4. 未确认项

- 0.2.2-rc.1 与 0.2.1-rc.2 在上述文件上的逐行差异（已确认远端 tag 存在、本地 checkout 落后；对象拉取未在时限内完成）。
- 从子会话沿 `parentSession` 溯到「参赛者主会话」的现成 API 与跨进程（teammate/SDK 子进程）情况下链的完整性。
- 在 preset 行激活期调用 `restrict` 点名「稍后挂载的全局工具」是否可靠（顺序依赖）。
- Web/桌面 remote 的 `create`/`prompt` 是否要求 principal/授权，从而决定「参赛 AI 能否通过 HTTP 绕过工具限制创建会话」。
- 客户端榜单/多会话布局的实现位置（属于前端插件面，本次未查）。
