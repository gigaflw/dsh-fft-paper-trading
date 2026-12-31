# Changelog

本文件记录 `@dsh-ft/dsh-fft-paper-trading` 的对外变更。格式参考
[Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循
[SemVer](https://semver.org/lang/zh-CN/)。

## [0.15.0] - 2026-12-31

股票与期货的「分析持仓」看板成为主要阅读入口：股票默认进入分析持仓，顶部改为总资产、可用现金、仓位；看板支持左右栏配置、显隐与排序，收益与交易日历、逐合约贡献瀑布等沿用股票画法。期货新增分析持仓看板与风险、持仓杠杆、交易节奏和行情扩展图库；同时统一全插件的次级按钮样式并修正审查发现的边界问题。

### Added

- 股票默认进入分析持仓，顶部改为总资产、可用现金、仓位
- 新增九图表可视化库，支持左右栏配置、显隐与排序
- 接入真实基准与持仓相关性，历史不足时显示积累进度
- 期货新增分析持仓看板，默认展示权益风险、多空敞口、贡献瀑布和收益交易日历
- 期货新增风险仪表、保证金树图、杠杆气泡、决策时间线与期限结构/量仓图

### Changed

- 统一全插件次级按钮的透明叠层、禁用与危险状态
- 持仓与图表支持悬浮明细、键盘聚焦和回撤口径说明
- 交易日历展示灰色无记录历史月份并支持按日成交明细
- 期货分析持仓默认进入且不轮询实时行情，交易与复盘页签保留
- 优化期货看板加载，不再阻塞交易与复盘刷新

### Fixed

- 修正期货看板在空账户或收盘后的收益与风险显示
- 修正股票基准日期与老账户基准走势对齐
- 修正风险度仪表在预警线附近的占用比例

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.14.2` → `0.15.0`
- `superkline`：`0.9.0`（不变）

## [0.14.2] - 2026-12-28

模拟盘的人工与 Agent 操作接入匿名使用统计：下单、撤单与复盘按执行入口归因；面板打开与 Key 引导也计入。复盘只在用户进入复盘页或切换周期时计数（面板轮询不计数），风控拒单按失败统计，同一次打开内切换股票/期货不重复计打开。未安装 faio 宿主时保持 no-op，不影响交易与面板行为。

### Added

- 模拟盘操作接入匿名使用统计（区分人工与 Agent）

### Changed

- 复盘进入与周期切换按用户操作计数，风控拒单按失败统计

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.14.1` → `0.14.2`
- `superkline`：`0.9.0`（不变）

## [0.14.1] - 2026-12-26

模拟盘无 Key 时改用与自选同款的蓝色引导卡：FT 品牌胶囊作为卡片第一按钮，悬停或聚焦时亮起蓝紫渐变并翻为「有智能的金融数据」；第二按钮可直接打开金融终端设置，跳转失败时才显示文字路径。页头不再常驻品牌胶囊，点 × 收起后只保留获取 Key 的小入口。共享底座依赖下界升至 settings 0.8.8 与 ftshare 0.4.13。

### Changed

- 模拟盘无 Key 时改用同宽蓝色引导卡，支持一键打开设置
- 模拟盘右上角不再常驻品牌胶囊，× 收起后才出现获取 Key 小入口

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.14.0` → `0.14.1`
- `superkline`：`0.9.0`（不变）

## [0.14.0] - 2026-12-24

期货模拟盘支持独立多账户与历史手续费重算，持仓展示中文合约名、市值与按交易所参数计收的手续费；股票持仓浮盈亏改为含息口径并新增市值列，持仓页补充除息提示并自动补记迟到的现金分红。

### Added

- 期货支持多账户：可新建、切换、独立记账与设置
- 期货行情按全部账户共享复用并冻结同轮同合约报价
- 模型可用账户参数操作不同期货账户并看到实际账户
- 期货可让 agent 预演并重算历史手续费
- 期货持仓显示中文合约名与合约市值
- 期货合约输入即搜，点击空白或按 Esc 收起

### Changed

- 持仓浮盈亏改为含息口径，并新增持仓市值列

### Fixed

- 持仓页为除息基金显示问号说明，并补记迟到发布的现金分红
- 期货模拟盘按交易所参数计收开平仓手续费
- 修正燃料油等小额费率合约的手续费计费
- 修正集运指数等合约的手续费计费
- 修复底座重载时期货账本可能提前写入
- 修复升级后旧版期货快照无法恢复
- 漏记的除息分红可在之后打开面板时自动补回
- 打开模拟交易不再等待分红探测，已查日期不重查

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.13.2` → `0.14.0`
- `superkline`：`0.9.0`（不变）

## [0.13.2] - 2026-12-22

接入底座安装身份与 FtShare Key 访问门禁：账本、备份恢复与行情缓存等待安装就绪，旧账户数据保持兼容；访问窗口到期后，模拟盘在行情不可用时明确提示配置 FtShare Key。对外介绍继续强调免费模拟练习。

### Changed

- 模拟交易到期后会提示配置 FtShare Key
- 模拟盘对外介绍继续强调免费模拟练习
- 依赖下界抬到 `@dsh-ft/dsh-fft-settings >=0.8.5`、`@dsh-ft/dsh-fft-ftshare >=0.4.11`。

### Fixed

- 老版本模拟账户升级后保持原有账户与设置
- 安装底座未就绪、迟到或重挂时不会抢先写入本地数据。

## [0.13.1] - 2026-12-20

模拟盘改用上游更名后的 `superkline`，修复 DSH 0.3 环境下 K 线无法加载的问题。

### Changed

- K 线依赖改为 `superkline >=0.9.0`，挂载配置与 npm 打包校验同步使用新包名。

### Fixed

- 修复在 DSH 0.3 上 K 线无法加载的问题。

## [0.13.0] - 2026-12-15

设置页可调整模拟交易费率与规则，货币基金收益按复权净值逐日计入现金，面板图表与下单票据可以各自保留标的。

### Added

- 支持在设置中调整模拟交易费率与规则
- 新建股票账户可继承默认设置
- 模拟交易：新增「取 K 线标的」按钮，图与票据可各自保留标的
- 模拟交易：空账户默认打开贵州茅台 K 线
- 旧账本无需迁移，新旧插件可互读

### Fixed

- 货币基金收益按复权净值逐日计入现金
- 宿主版本下限真正生效，兼容 DSH 0.3 的 React 19

## [0.12.3] - 2026-12-14

共享底座改为下界消费：安装时带上已迁到新网关的 settings 0.8.1 与 ftshare 0.4.9，不再被 `^0.7.3` 钉在仍然请求旧网关的旧版设置页上。

### Changed

- `@dsh-ft/dsh-fft-settings` 声明改为 `>=0.8.1`，`@dsh-ft/dsh-fft-ftshare` 改为 `>=0.4.9`。

## [0.12.2] - 2026-12-13

面板右上角的 FtShare 入口文案改为「获取 FtShare Key」，与设置页保持一致。

### Changed

- 右上角按钮文案改为「获取 FtShare Key」。

## [0.12.1] - 2026-12-09

面板右上角的 FtShare 入口与 README 里的申请地址改到新官网首页，渠道参数保持不变。

### Fixed

- 右上角的 FtShare 入口、README 的申请地址改到新官网首页。

## [0.12.0] - 2026-12-08

账户面板不再串账：顶栏选中的账户与持仓、资金显示的是同一本账；面板重启后停在上次看的账户；归档账户的恢复变成一次明确操作。下单卡的默认标的也只在选中账户的账本到手后才选。本版同时是 0.10.0 / 0.10.1 / 0.11.0 三个只在仓内推进的版本首次对外发布，它们的内容一并包含在这里。

### Added

- 面板记住上次看的账户：选择存进账户注册表（`accounts/select`），桌面宿主每次启动换端口、浏览器 localStorage 清空，面板仍停在同一本账。

### Changed

- 归档账户的恢复不再点行即生效：账户菜单里归档行只显示名称和一个「恢复」按钮，恢复后不改变当前选中的账户。

### Fixed

- 修复顶栏显示一个账户、持仓与资金却来自默认账户的问题：账户相关请求不会再因为一次重渲染而丢掉账户作用域。
- 切换账户后下单卡载入的是当前账户持仓市值最大的标的，不再是上一个账户的。
- 删掉持仓/挂单卡头多余的说明文字，把按钮还给那一行。

## [0.11.0] - 2026-12-07

持仓与挂单可以补全标的名称：名称改由宿主侧的标的目录统一解析并按需缓存，缺名时可一键补全；下单预览同时显示涨跌停区间，ST 股按真实带宽校验。

### Added

- 持仓与挂单的名称来自标的名称目录：按需向上游查询并缓存 30 天，持仓卡提供「补全名称」（单次最多 100 只，只在有缺名时出现）。
- 下单预览显示涨跌停区间与倍率（如 `5.20 – 5.75（±5%）`）。

### Changed

- 显示名称优先取标的目录（跟随上游改名），成交回执与导出保留成交时的快照；成交时若目录已知名称，会写进订单与持仓。
- ST 股的涨跌停按名称判定为 ±5%，缺名时仍按非 ST 处理。

## [0.10.1] - 2026-12-07

下单表与提示重做：数据异常不再撑开页面，错误提示会随修好消失；下单卡默认填持仓里最大的一只，点持仓即可换标的。

### Added

- 页头数据源状态灯可悬停、聚焦或点击展开卡片：当前失败原因、记录时间、清洗后的上游原文与去向说明，并附「重试」；卡片浮在内容之上，不改变布局。
- 下单卡打开时默认载入当前账户持仓市值最大的标的与 100 股（无持仓则留空），切换账户时跟着换。
- 持仓/挂单表整行可点：把该标的载入下单卡（方向与数量不变），K 线立即跟随；行尾「卖出」仍是卖出方向加数量预填。
- 预览区七行常驻，预估成交价、金额、成交后现金在数值变化时用单向数字卷轴滚动。

### Changed

- 数据异常不再弹横幅：横幅只保留三种配置态（未装服务、未配置 Key、Key 无效），行情失败改由页头状态灯与悬停卡片承载。
- 状态灯配色按「要不要你动手」重排：绿=正常，橙=降级可用或会自愈，红=凭据需修复，灰=无数据服务。
- 顶部错误横幅带来源：同一来源下一次成功即清，右侧可 `×` 关闭；K 线加载失败只留在 K 线区域，不再弹全局横幅。
- 证券代码被拒（格式错/查不到）改在常驻的行情条里显示，单行省略、悬停看全文，改对代码即换回行情。
- 错误横幅、纯文字提示与配置横幅换成更实的底（`bg-layer-2` + 色调 + 背景模糊），自定义壁纸下也能看清。
- 下单卡底部不再单独占一行「不可提交：…」：表单没填完时只禁用按钮，真正的阻断（停牌、涨跌停、资金/可卖不足等）并入「可用 / 最多可买」那行。
- 成交/行情提示、加载失败、行情与预览提示、资金与重置面板出现时走 160ms 高度动画；页面底部按最低那张卡留白，内容刚好一屏时也能把它滚到视口中央。

### Fixed

- 「已成交」回执把价格格式化函数遮蔽成局部变量，渲染时报 `price is not a function`。
- 控制行里的纯文字（行情筛选栏的「全市场」「第 N 页」）与旁侧按钮不在同一水平线。
- 打开交易页时，行情条从「未取到行情」换成报价会把下单卡撑高约 15px。
- 预览里的时段与资金提示丢掉橙色。

## [0.10.0] - 2026-12-07

场内基金与收益：模拟盘可以买卖场内基金，分红计入现金，空闲资金按年利率计息，账本升级到 v5。

### Added

- 模拟盘可以买卖场内基金（ETF / LOF / 封闭式 / REITs）。
- 持有分红时自动记入现金，复盘可看分红合计。
- 现金可配置年利率，日终自动计息，复盘可见。
- 仓库首页 README 默认显示中文；介绍强调内置免费数据源，README 增加微信群二维码。

### Fixed

- 修复换 Key 后行情仍然显示不可用的问题。
- 修正分红享益份额与利息计息基数。

## [0.9.0] - 2026-11-27

模拟交易面板换上 FtShare 品牌入口：数据源状态移到页头与入口同排，未配置 Key 时入口直接引导申请。

### Added

- 模拟交易页（股票与期货）右上角新增 FtShare 品牌入口：静止为中性描边胶囊，悬停或键盘聚焦时亮起渐变并切换口号，`prefers-reduced-motion` 下退化为淡入；两种文案共用同一网格单元，入口不会改变尺寸。
- 数据源状态与入口联动：未配置 Key 或 Key 失效时入口显示「申请 FtShare Key」，可用时显示「即刻体验 FtShare」。

### Changed

- 数据源状态徽章移到页头、与品牌入口同排，下方操作行只留动作；免费档命名统一为「免费档」，免费档提示改为指路「申请后 → 设置 → 金融终端」。
- 界面文案、README、市场条目与 npm 描述的品牌写法统一为 FtShare；运行时标识符（环境变量、`ctx` 字段、包名、URL）保持不变。
- 期货日历回落文案同步改为 FtShare，golden 快照随之更新。

## [0.8.1] - 2026-11-23

共享底座下限提升：FTShare 出站开始携带 dsh 渠道归因参数，网关访问日志可按渠道统计插件的取数流量。

### Changed

- 依赖下限提升到 `@dsh-ft/dsh-fft-settings ^0.7.3` 与 `@dsh-ft/dsh-fft-ftshare ^0.4.4`，安装时至少会取到带渠道归因的版本。

## [0.8.0] - 2026-11-23

一个插件实例内可以有多个股票账户：各自独立账本与复盘，面板顶栏切换，对比页按收益排名；「隐藏」升级为可恢复的「归档」。

### Added

- 股票账户支持多账户：顶栏下拉新建与切换，各账户独立记账、复盘与导出，「对比」页把净值曲线归一化叠加并按收益排名
- 每个账户有整页「笔记」：一整块自由改写的文本，自动保存，仅本人可读写，模型没有入口
- 模型工具可显式指定账户（名字或 id）下单、复盘与查询；不传仍是默认账户
- 账本恢复工具支持任意股票账户，不再只限于默认账户与期货账户
- 交易列与行情/K 线栏可拖动调宽、可折叠，K 线高度支持自动/高/满三档

### Changed

- 面板「隐藏」改名为「归档」：一键归档即从面板与对比页收起并冻结交易与资金操作，数据保留、可随时恢复，恢复后保留归档前的锁定状态
- 复盘周期切换只刷新复盘内容，不再重载账户或清空票据预览
- 同一 `requestId` 携带不同委托参数时明确报错，不再静默返回旧单
- 期货账户名称固定，不再允许改名

### Fixed

- 期货账户的「锁定」真正生效：锁定后拒绝下单、出入金与重置，已有挂单仍可成交或撤销
- 修复自定义主题（声明浅色、实际深色）下交易页选中按钮文字看不清
- 左侧栏入口跟随 DSH 界面语言，英文界面显示 Paper Trading

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.7.3` → `0.8.0`
- `DSH Kline`：未变

## [0.7.3] - 2026-11-16

README 的 API Key 申请入口改为 FTShare 落地页，并补齐 UTM 归因；运行代码不变。

### Changed

- README（中/英）的申请地址改为 `https://ftai.chat/ftshare?utm_source=dsh-fft&utm_medium=AI&utm_campaign=dsh`

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.7.2` → `0.7.3`
- `DSH Kline`：未变

## [0.7.2] - 2026-11-13

发布产物不再内联 K 线：K 线改为 npm 依赖，安装后的功能与外观不变，包体积从约 1 MB 降到约 120 KB。

### Changed

- `@ftshare-lab/dsh-kline` 改为 registry 依赖（下界 `>=0.6.11`），不再复制进产物、不再声明 `bundledDependencies`
- 发布流水线不再 clone 上游 K 线仓；`package.json` 的 `release.klineRef` 移除，K 线版本由依赖范围表达

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.7.1` → `0.7.2`
- `DSH Kline`：不再随包内联，改为依赖 `>=0.6.11`

## [0.7.1] - 2026-11-13

### Changed

- 面板 K 线槽位改由 K 线上游宿主契约填充：客户端向已安装的 K 线请求 `klinePanels.mount('paperTrading.kline')`，
  不再依赖 FT 定制的 K 线构建；没有该契约的旧版 K 线仍回落到内置简图
- 随包内联的 `DSH Kline` 由 `v0.6.7-ft.1` 升到上游 `v0.6.11`

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.7.0` → `0.7.1`
- `DSH Kline`：`v0.6.7-ft.1` → `v0.6.11`（上游 tag，不再有 `-ft` 构建）

## [0.7.0] - 2026-11-13

设置与 FTShare 两个底座都发布了新版本，本次跟随升级，用户可见的变化集中在设置页与取数目录。

### Added

- 设置页在首次启动时于左下角提示获取免费的 FTShare API Key：不盖遮罩、不抢焦点，12 秒后自动淡出
  （鼠标悬停暂停），设备级只出现一次
- 设置页「金融终端」分区显示 FT 徽标图标，不再落到宿主的通用齿轮；分区名跟随界面语言
  （中文「金融终端」、其它「FT Terminal」）

### Changed

- 「获取 API Key」与升级订阅入口带 `utm_source=dsh-fft`，站点点位据此区分来自插件的访问
- FTShare 随包接口目录 250 → 256 条：新增全市场公告与定期报告的文件下载、股指期货与指数深度、
  上金所现货品种主档；这六条此前只能被 `ftshare_status` 报告为「与随包不一致」，无法直调
- `ft:services` 提示词改为点名真正挂载的 dsh-kline 与 `ftshare_*`：原先点名的 `cockpit_*` 与
  `factor-intake-standard` 已从组合包下线，点名它们会让模型去找装不上的工具

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.6.3` → `0.7.0`
- `@dsh-ft/dsh-fft-settings`：`0.5.1` → `0.7.0`（registry 依赖）
- `@dsh-ft/dsh-fft-ftshare`：`0.4.0` → `0.4.2`（registry 依赖）
- `DSH Kline`：`v0.6.7-ft.1`（未变）

## [0.6.3] - 2026-11-06

### Changed

- 内联的 K 线构建前移到 fork 的 v0.6.7-ft.1：首次安装时依赖准备不再占用宿主重连次数，无 Key 时可查看港股与美股日 K
- 发布清单内 `@ftshare-lab/dsh-kline` 的声明由精确版本改为下界（`>=`）：本包只声明 `paperTrading.kline` 槽位、不调用其 API，此后升 K 线不必再等本包发版

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.6.2` → `0.6.3`
- `@dsh-ft/dsh-fft-settings`：`0.5.1`（registry 依赖）
- `@dsh-ft/dsh-fft-ftshare`：`0.4.0`（registry 依赖）
- `DSH Kline`：`v0.6.4-ft.1` → `v0.6.7-ft.1`

## [0.6.2] - 2026-11-05

### Added

- 股票模拟账户初始资金改为 100 万元，重置时可自行指定初始资金（面板「重置」、`account/reset` 的 `initialCash`、`paper_stock_account` 的 `initialCash`）

### Changed

- 盘后、午休与集合竞价时段的市价单不再被拒绝，改为排队到下一交易时段开盘成交；收盘竞价仍拒绝（当天没有后续窗口）。挂单状态显示为「待开盘」并说明顺延时点
- 资金不足的提示给出差额：工具结果写明需多少、可用多少，下单按钮写明还差多少
- 内联的 K 线构建前移到 fork 的 v0.6.4-ft.1：Windows 下不再需要手工指定 Python，启动与 Python 环境升级的修复随插件一起到位

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.6.1` → `0.6.2`
- `@dsh-ft/dsh-fft-settings`：`0.5.0`（registry 依赖）
- `@dsh-ft/dsh-fft-ftshare`：`0.4.0`（registry 依赖）
- `DSH Kline`：`v0.4.0-ft.2` → `v0.6.4-ft.1`

## [0.6.1] - 2026-11-03

### Changed

- 跟随 FTShare 底座 0.4.0：面板与交易日历读到的失败说明改为上游原文

### Fixed

- 交易日历不再把上游额度打满：改按自然年取一次并缓存（此前按 `from:to` 精确键缓存、失败不缓存），任意区间与 5 秒 tick 都读同一份内存数据，并发提问共享一次在途请求
- 交易日历失败改为指数退避（1→2→4…上限 10 分钟）并记住失败；配额文案与 401/403 这类重试无用的答案在当个自然日（Asia/Shanghai）内不再重试，之前是固定 60 秒重试，额度耗尽后继续加压
- 上游返回空年份不再被当成「全年无交易日」，按失败处理并回退工作日估算，状态里写明原因

## [0.6.0] - 2026-10-27

### Added

- 账本自动快照：载入成功且未锁定时，若最新自动快照超过 24 小时则备份一份，保留最近 10 份
- `paper_ledger` 工具与 `ledger/list` / `ledger/restore` / `ledger/backup` 路由：锁定的账户可从备份恢复，进程内生效，无需重启 DSH
- 恢复前自动保留当前账本（`events-pre-restore-*`），恢复本身可回退

### Changed

- v3 账本载入时自动迁移到 v4（迁移前备份、迁移后校验），不再直接锁户；不可迁移或更新的版本仍锁户，但提示改用对应版本插件或恢复快照
- 期货账本补上版本门禁，与股票账本一致
- 锁定提示从「请重置」改为「可从备份恢复」；重置确认框说明旧账本会先归档
- 破坏性：Agent 工具名统一为 `paper_<asset>_<action>`（`paper_stock_*` / `paper_futures_*`，跨账本的 `paper_ledger` 例外），工具面从 19 个收窄到 15 个：`paper_account`+`paper_status` 合并为 `paper_stock_account`，`futures_account`+`futures_positions` 合并为 `paper_futures_account`，删 `paper_tick`（宿主调度器已驱动）与 `paper_export`（账本信息见 `paper_ledger`），`paper_market` 去掉列表动作并补声明搜索 `limit`
- 每个工具只声明自己读取的参数并标必填项：工具 schema 从约 21.8k 字符降到约 5.4k（约 -75% 固定 token）

### Fixed

- 只安装未使用也不再持续请求 FTShare：空持仓/无挂单的期货 tick 不再拉合约索引；合约索引失败后 60 秒内走负缓存，不再每 5 秒重试

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.5.1` → `0.6.0`，依赖与内联版本不变
- `@dsh-ft/dsh-fft-settings`：`0.5.0`（registry 依赖）
- `@dsh-ft/dsh-fft-ftshare`：`0.3.0`（registry 依赖）
- `DSH Kline`：`0.4.0-ft.2`（仍内联）

## [0.5.1] - 2026-10-27

### Changed

- 插件市场条目补齐商店图标与截图清单，安装前可预览交易、复盘与期货界面
- 发布链路整理：发版说明改为共享渲染器生成，镜像推送只输出仍需推送的分支与 tag

### Fixed

- 修复发布作业以相对路径传入产物、以及在 registry 尚未出现新版本时判定失败的问题

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.5.0` → `0.5.1`，依赖与内联版本不变
- `@dsh-ft/dsh-fft-settings`：`0.5.0`（registry 依赖）
- `@dsh-ft/dsh-fft-ftshare`：`0.3.0`（registry 依赖）
- `DSH Kline`：`0.4.0-ft.2`（仍内联）

## [0.5.0] - 2026-10-26

### Added

- 面板顶栏新增「反馈」，带版本号一键去 GitHub 报问题

### Changed

- 模拟盘改从 npm 获取设置与 FTShare 底座

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.4.1` → `0.5.0`，发布包不再内联设置与 FTShare 底座
- `@dsh-ft/dsh-fft-settings`：`0.5.0`（registry 依赖，此前内联同版本）
- `@dsh-ft/dsh-fft-ftshare`：`0.2.1` → `0.3.0`（改为 registry 依赖）
- `DSH Kline`：`0.4.0-ft.2`（仍内联）

## [0.4.1] - 2026-10-26

### Changed

- K 线改挂原生右侧栏，撤掉浮动 K 入口与首次引导欢迎页

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.4.0` → `0.4.1`，重打发布包，修正 0.4.0 误带 K 线 ft.1
- `DSH Kline`：`0.4.0-ft.1` → `0.4.0-ft.2`

## [0.4.0] - 2026-10-26

### Added

- 模拟盘可独立安装，自带行情与完整 K 线
- 顶栏显示数据源状态：已配置 / 免费 / 无 / 无效
- 行情不可用时给出原因、获取 Key 与重试入口
- 交易日历降级时面板标出，恢复后自动切回
- 额度用尽或未配置 Key 时给出明确提示
- 顶栏数据源徽标在取数失败时标明原因

### Changed

- 包名迁移到 `@dsh-ft/dsh-fft-paper-trading`
- 免费行情来源标为「FTShare 免费版」，不再冒充实时价
- 只在连续竞价取行情，免费额度不再被 5 秒轮询烧光
- 行情页板块列表改走免费接口，无 Key 也能翻页
- 数据源正常、设置指引与免费档更新时间更清晰
- 期货行情提示与股票用同一套说明
- 插件列表显示「模拟交易」标题，图标与金融工作台一致
- 行情额度用尽提示改为「免费额度已用尽」，并指路 设置 → 金融终端
- 额度恢复口径改为滚动约 24 小时
- 行情提示不再外链注册页，改为指路 设置 → 金融终端
- README 重写为使用者文档，补充安装与行情说明

### Fixed

- 日K收盘报价标为「收盘」，不再冒充现价
- 行情列表翻页提示改为翻页上限
- 合约索引刷新失败不再透出上游接口名
- 上游真停机不再显示成「额度用尽」

### Components

- `@dsh-ft/dsh-fft-paper-trading`：`0.3.2` → `0.4.0`
- `@dsh-ft/dsh-fft-settings`：`0.4.5` → `0.5.0`，设置页更名为「金融终端」，访问凭据卡标注 FTShare 数据源
- `@dsh-ft/dsh-fft-ftshare`：`0.2.0` → `0.2.1`，额度用尽不再被误判成套餐未开通、不再吞掉配额提示
- `DSH Kline`：`0.4.0` → `0.4.0-ft.1`，随包内联完整 K 线（0.4.1 起前移到 ft.2）

## [0.3.2] - 2026-10-23

### Added

- 账户头新增「资金」，可注资/提款，盈亏不再把入金算成盈利
- 期货复盘补上资金流水，提款上限为可用资金

### Changed

- 交易页只保留一个实心橙的下单按钮，方向和数量并排

### Fixed

- 修正代码后，票面上旧的代码错误提示会自动消失
- 修复打开面板时 `600519.XSHG` 报错，统一显示 `600519.SH`

### Components

- `@ft/dsh-fft-paper-trading`：`0.3.1` → `0.3.2`

## [0.3.1] - 2026-10-23

### Changed

- 自选列表更名为「备选」，交易页与工具摘要同步
- 证券代码统一为「代码.交易所」形式，股票与期货共用同一套标的身份

### Components

- `@ft/dsh-fft-paper-trading`：`0.3.0` → `0.3.1`

## [0.3.0] - 2026-10-23

### Added

- 新增商品期货模拟盘：交易、持仓、订单、复盘四个页签与 8 个 `futures_*` 工具
- 期货按手交易、保证金占用、T+0 平仓，15:30 按收盘价结算并做强平与到期检查
- 交易面板补齐挂单回报、失败重试与陈旧数据提示

### Changed

- 一揽子支持 SH600519 形式与 Excel 引号单元格，预算输入规范化

### Components

- `@ft/dsh-fft-paper-trading`：`0.2.0` → `0.3.0`

## [0.2.0] - 2026-10-23

### Added

- 新增「一揽子」页签：按 CSV 权重一次配股，预览股数、费用与剩余现金后批量下单

### Fixed

- 同一批次重试不会重复下单

### Components

- `@ft/dsh-fft-paper-trading`：`0.1.0` → `0.2.0`

## [0.1.0] - 2026-10-22

### Added

- 模拟盘拆成独立仓库，可单独安装
- 模拟交易、持仓、订单、复盘四个页签与 8 个 `paper_*` 工具
- 行情与交易日历走宿主 `ftshareData`，缺失时降级为手填参考价 + 工作日日历

### Components

- `@ft/dsh-fft-paper-trading`：新增 `0.1.0`

[0.8.1]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.7.3...v0.8.0
[0.6.3]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.4.1...v0.5.0
[0.4.1]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/gigaflw/dsh-fft-paper-trading/releases/tag/v0.1.0
[0.12.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.10.1...v0.11.0
[0.10.1]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.8.1...v0.9.0
[0.12.1]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.12.0...v0.12.1
[0.13.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.12.3...v0.13.0
[0.13.1]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.13.0...v0.13.1
[0.13.2]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.13.1...v0.13.2
[0.14.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.13.2...v0.14.0
[0.14.1]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.14.0...v0.14.1
[0.14.2]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.14.1...v0.14.2
[0.15.0]: https://github.com/gigaflw/dsh-fft-paper-trading/compare/v0.14.2...v0.15.0
