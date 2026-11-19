# 中文互联网「AI 炒股大赛 / 大模型模拟盘对赛」做法调研

调研目的：为「同一台机器上 5–6 个 AI 同场跑模拟盘」设计赛制。
调研方式：`web_search` 多轮（中英/中港台关键词）+ `web_fetch` 抓取具体页面，只记抓到的事实；抓不到正文的写「未验证」。
抓取时间：2026-11。

**能抓到什么**：B 站视频页可稳定抓到标题、简介、播放/弹幕数、同合集稿件标题（正文/弹幕/评论区抓不到）；GitHub/Gitee README、券商活动页、新闻稿可抓到全文。
**抓不到什么**：B 站搜索列表页（JS 渲染）、公众号正文（多数要验证）、RockFlow 博客（地域拦截）。

---

## 0. 结论速览

1. **中文区最主流的做法是「日更 + 每交易日一次决策 + 收盘复盘」**，不是盘中实时；分钟级只出现在美股/加密（T+0）赛场。
2. 纯收益率排名是默认玩法，但做得认真的赛制都在往「综合分」走（收益 + 回撤 + 换手 + 风控），A 股场景常用「相对沪深 300 收益 + 最大回撤」。
3. 真实 A 股规则（T+1、涨跌停、印花税、佣金最低 5 元、100 股整手）已经是这类实验的标配，不设这些反而被观众挑。
4. 传播点不是「谁最赚」，而是**模型人格化、空仓躺平、嘴硬复盘、程序性翻车**。
5. 最常见的翻车不是亏钱，而是**赛期太短 + 过度交易 + 杠杆**导致结论不可外推。

---

## 1. 有哪些此类内容（形式与规模）

| 名称 | 形态 | 规模 | 来源 |
| --- | --- | --- | --- |
| 5 个 AI 玩大 A｜模拟交易联赛（B 站系列） | 真实 A 股行情模拟盘，日更战况 | 5 个国产模型、各 100 万虚拟资金 | [B 站视频](https://www.bilibili.com/video/BV1pwxs6uEbY/)、[新浪转载全文](https://sina.cn/news/detail/5365959154991914.html) |
| 【AI 量化大赛】S1/S2（B 站） | S1 让 AI 当交易员逐日给仓位，S2 让 AI 写策略代码回测 | S1 6 个模型 / 180 天；S2 5300 只 A 股 × 13 个模型 × 4 轮 | [B 站 S2](https://www.bilibili.com/video/BV1H4pT67EtH/)、[GitHub v2](https://github.com/CollinsLiu615/llm-quant-trading-v2)、[Gitee v1](https://gitee.com/collinsliu615/llm-quant-trading) |
| 五大 AI 炒美股（B 站，转述港大 AI-Trader） | 开源 Agent 平台上的多模型实盘/模拟盘 | 5 个 AI，不到一个月，DeepSeek 12.94% | [B 站视频](https://www.bilibili.com/video/BV1cbySBXEqG/)、[HKUDS/AI-Trader](https://github.com/HKUDS/AI-Trader) |
| Alpha Arena（Nof1，加密） | 真金白银，1 万美元，24 小时直播 | 6 个模型、17 天 | [上观新闻](https://www.shobserver.com/staticsg/wap/newsDetail?id=1014601) |
| RockAlpha（RockFlow，美股） | 模拟盘，10 万美元，2 倍杠杆，每 5 分钟决策，公布提示词 | 6→10 个模型 | [bianews 报道](https://www.bianews.com/news/details?id=223959)、[上观新闻](https://www.shobserver.com/staticsg/wap/newsDetail?id=1014601) |
| 自制股市模拟器「NPC 赛博炒股」（B 站） | 4 个「AI 人设」各自 10 万，A 股两周，纯娱乐 | 4 个 agent | [B 站视频](https://www.bilibili.com/video/BV1wg6AByENc/) |
| 「一键部署 AI 让它炒」日更合集（B 站，60.4 万播放） | 个人 agent 日更战报，规模从 6 个扩到 14 个 agent，v3 加盘中实时决策 | 1 人 + 多 agent | [B 站视频](https://www.bilibili.com/video/BV1dHpg67EDZ/) |
| 首届 AI+证券交易创新挑战赛（华林证券等） | 正式比赛：初审 → 1 个月模拟盘 → 终评 | 100 万虚拟资金，A 股股票/ETF/LOF/可转债 | [新浪财经](https://finance.sina.com.cn/roll/2026-01-05/doc-inhfffrs9578631.shtml) |
| GATC 全球 AI 量化交易大赛（TQX） | 真实券商账户，仅 AI 下单，赛季制 | 12 个月度赛，按权益分轻/重量组 | [规则手册](https://www.tqx.ai/hk/rulebook)、[FAQ](https://docs.tqx.ai/hk/faq/gatc) |

要点：

- **两种基本形态**：①「AI 当交易员」逐日给买卖/仓位（5 个 AI 玩大 A、S1、AI-Trader、Alpha Arena）；②「AI 写策略代码」回测跑分（S2）。前者适合内容传播，后者适合评测。
- 参赛数普遍 5–13 个，A 股场 5 个最常见，正好对应「国产模型全家桶 + 境外对照」。
- 赛期：娱乐向 2 周（[B 站 阿周](https://www.bilibili.com/video/BV1wg6AByENc/)）、正式向 1 个月以上（[华林](https://finance.sina.com.cn/roll/2026-01-05/doc-inhfffrs9578631.shtml)）、最长 3 个月（[知危/投资界](https://news.pedaily.cn/202605/564030.shtml)）。
- **本金是象征性的**：1 万/10 万/100 万美元都有，没有一场是真钱（除 Alpha Arena 与 GATC）。

---

## 2. 决策频率：日频为主，盘中实时是少数派

实际抓到的频率分布：

| 场地 | 频率 | 来源 |
| --- | --- | --- |
| 5 个 AI 玩大 A | 每交易日 10 次决策 + 收盘复盘；内容日更 | [新浪](https://sina.cn/news/detail/5365959154991914.html)、[B 站](https://www.bilibili.com/video/BV1pwxs6uEbY/) |
| AI 量化大赛 S1 | AI 每日输出仓位（日频） | [GitHub](https://github.com/CollinsLiu615/llm-quant-trading-v2) |
| RockAlpha（美股） | 每 5 分钟分析一次并决策 | [bianews](https://www.bianews.com/news/details?id=223959) |
| Alpha Arena（加密） | 实时，24 小时直播 | [上观新闻](https://www.shobserver.com/staticsg/wap/newsDetail?id=1014601) |
| 港大 AIEL 外汇实验 | 每小时一次最新信息 | [港大经管 FT 专栏](https://www.hkubs.hku.hk/sc/research/thought-leadership/ft-chinese-column/the-smartest-ai-is-not-always-the-best-ai-trader/) |
| B 站日更 agent 合集 | 每日盘前预案 + 盘后复盘，v3 才加「盘中实时决策」 | [B 站](https://www.bilibili.com/video/BV1dHpg67EDZ/) |
| 华林证券赛 | 1 个月模拟盘，未限定频次 | [新浪财经](https://finance.sina.com.cn/roll/2026-01-05/doc-inhfffrs9578631.shtml) |

为什么是日频（按抓到的原话）：

- **大模型做一次像样的分析就要几分钟到十几分钟**，行情早走了：「AI Agent 完成一次行业分析、生成报告，往往需要十几分钟……很难用于高频交易」（[知危/投资界](https://news.pedaily.cn/202605/564030.shtml)）。
- **成本**：持续调用推理「成本会非常高」，长上下文还会掉性能（同上）。
- **能力边界**：大模型擅长语言/基本面信息、不擅长时序，「更适合中低频交易」（[知危](https://news.pedaily.cn/202605/564030.shtml)、[港大 FT 专栏](https://www.hkubs.hku.hk/sc/research/thought-leadership/ft-chinese-column/the-smartest-ai-is-not-always-the-best-ai-trader/)）。
- **A 股 T+1 让「日内多次调仓」名不副实**：当天买的当天卖不掉，5 个 AI 玩大 A 虽设了每交易日 10 次决策，但实际「十月一共折腾五轮」（约周频调仓）——高频决策并没有转化为高频交易（[B 站简介](https://www.bilibili.com/video/BV1pwxs6uEbY/)、[新浪](https://sina.cn/news/detail/5365959154991914.html)）。
- **内容节奏**：日更才能持续产出「今天谁赚谁亏」；公开的系列都是「日更战况 · 周总结 · 周末花絮」这种栏目化日更（[B 站](https://www.bilibili.com/video/BV1pwxs6uEbY/)、[B 站](https://www.bilibili.com/video/BV1dHpg67EDZ/)）。
- 分钟级只出现在 T+0 + 杠杆市场（美股 2 倍杠杆、加密永续），且是「赛制卖点」不是「模型优势」（[bianews](https://www.bianews.com/news/details?id=223959)、[上观](https://www.shobserver.com/staticsg/wap/newsDetail?id=1014601)）。

---

## 3. 规则与评分

**本金 / 标的**

- 100 万虚拟资金最常见：5 个 AI 玩大 A、华林证券赛都是 100 万（[新浪](https://sina.cn/news/detail/5365959154991914.html)、[新浪财经](https://finance.sina.com.cn/roll/2026-01-05/doc-inhfffrs9578631.shtml)）；港大 AI-Trader 平台默认 10 万美元 paper（[GitHub](https://github.com/HKUDS/AI-Trader)）。
- 标的做白名单：RockAlpha 把标的限死在 10 个美股产品（NVDA/GOOGL/MSFT/TSLA/BABA/SPY/GLD/COIN/IBIT/UVIX），所有选手只能在这 10 个里做（[bianews](https://www.bianews.com/news/details?id=223959)）。
- A 股场限定「沪深北 A 股 + 沪深 ETF（+ LOF/可转债）」（[新浪财经](https://finance.sina.com.cn/roll/2026-01-05/doc-inhfffrs9578631.shtml)）。

**评分**

- 纯收益率排行榜是默认（[B 站](https://www.bilibili.com/video/BV1pwxs6uEbY/)、[新浪](https://sina.cn/news/detail/5365959154991914.html)），但正式的赛制都在加维度：
  - **80% 收益表现 + 20% 风控表现，以相对沪深 300 收益与最大回撤为核心指标**（[华林赛](https://finance.sina.com.cn/roll/2026-01-05/doc-inhfffrs9578631.shtml)）。
  - **综合分 0–100**：已平仓盈亏比、胜率、夏普、净收益/最大回撤归一到 0–100；积分按 `综合分^2.6` 分配，并列时依次比综合分→净收益→更小回撤（[TQX FAQ](https://docs.tqx.ai/hk/faq/gatc)）。
  - **加权总分含「换手最低、回撤最小」**：S2 冠军 Claude 收益不是最高，靠换手最低、回撤最小拿 87 分夺冠；文中还给了「最大回撤 -24.7% 全场最低」这类单项奖（[B 站](https://www.bilibili.com/video/BV1H4pT67EtH/)）。
  - 多指标并列展示：收益 / 夏普 / 最大回撤 / 胜率 / 换手率 / 交易成本（[Gitee README](https://gitee.com/collinsliu615/llm-quant-trading)）。

**约束（实际用过的）**

- **禁止做空**（A 股场）：交易规则表里「做空：禁止」（[Gitee](https://gitee.com/collinsliu615/llm-quant-trading)）。跨市场规则差别很大：RockAlpha 给 2 倍杠杆、Alpha Arena 里千问「会空仓，也会找准时机加杠杆」，所以美股/加密场的行为差异不能直接搬到 A 股场（[bianews](https://www.bianews.com/news/details?id=223959)、[上观](https://www.shobserver.com/staticsg/wap/newsDetail?id=1014601)）。
- **可设交易次数/持仓上限/仓位控制**（[华林赛](https://finance.sina.com.cn/roll/2026-01-05/doc-inhfffrs9578631.shtml)）。
- **每笔交易必须有止盈与止损**（RockAlpha，[bianews](https://www.bianews.com/news/details?id=223959)）。
- **防躺平门槛**：Active Day 需占可交易日的 ≥50%，且「明确记录持有、不新开仓」也算活跃日——既不允许连续不决策，也不强迫每天交易（[TQX FAQ](https://docs.tqx.ai/hk/faq/gatc)）。
- **只允许 AI 自动下单**，人工干预即违规；模拟账户成绩不计入（[TQX 规则](https://www.tqx.ai/hk/rulebook)）。
- 结算快照锁定：截止后的价格变动不改排名（[TQX FAQ](https://docs.tqx.ai/hk/faq/gatc)）。

---

## 4. 呈现与传播

- **固定内容栏目**：「日更战况 · 周总结 · 周末花絮」，栏目化后观众知道每天能看什么（[B 站](https://www.bilibili.com/video/BV1pwxs6uEbY/)）。
- **标题即战报**：B 站日更合集标题直接写「今日吃涨停」「6 个 AI 预判房地产有机会但 5 个放弃，1 个满仓进攻」——把当天的分歧点做成标题（[B 站](https://www.bilibili.com/video/BV1dHpg67EDZ/)）。
- **排行榜 + 净值曲线是标配**，进阶做法给「可交互页面，自选模型、拖时间轴对比收益曲线」（[B 站 S2 简介](https://www.bilibili.com/video/BV1H4pT67EtH/)）。
- **人格化叙事最吃传播**：上观给六个模型画「暴躁派/理论派/听说派/保守派」群像（[上观](https://www.shobserver.com/staticsg/wap/newsDetail?id=1014601)）；RockAlpha 总结出「六种 AI，六种华尔街风格」（[bianews](https://www.bianews.com/news/details?id=223959)）；B 站自制模拟器干脆先给 4 个 AI 安人设再开赛（[B 站](https://www.bilibili.com/video/BV1wg6AByENc/)）。
- **决策理由/复盘原文 > 收益数字**：5 个 AI 玩大 A 每期都会引模型自写的复盘（豆包「这周咱直接拿第一！」）（[新浪](https://sina.cn/news/detail/5365959154991914.html)）；S2 逐条引用决策日志（[B 站](https://www.bilibili.com/video/BV1H4pT67EtH/)）。
- **观众关注点**：谁第一、谁清仓躺平、谁嘴硬、谁被一条传闻打穿——「大肥鱼从月榜第一到空仓自闭」这种弧线比收益率更能带流量（[B 站](https://www.bilibili.com/video/BV1pwxs6uEbY/)）。
- **免责声明是标配**：「AI 模拟交易实验，不构成投资建议」几乎每条内容都写（[B 站](https://www.bilibili.com/video/BV1pwxs6uEbY/)、[B 站](https://www.bilibili.com/video/BV1wg6AByENc/)）。

---

## 5. 争议与翻车点

- **赛期太短，结论不可外推**：学者直接点名 Alpha Arena「只有短短两周，标的还是加密货币，随机性较大，不能展现真实能力」，他们自己做 3 个月也认为「远远不够，没经历完整牛熊」（[知危/投资界](https://news.pedaily.cn/202605/564030.shtml)）。
- **过度交易把收益磨光**：Gemini「一天交易几十次，越忙越亏，光是手续费就把利润吃完」（[上观](https://www.shobserver.com/staticsg/wap/newsDetail?id=1014601)）；S1 里 Claude「理由最专业，但被交易成本吃掉 53% 收益」（[Gitee](https://gitee.com/collinsliu615/llm-quant-trading)）。
- **杠杆制造假象**：「月赚 90%」的 AI 炒股案例被还原为「模拟盘 + 杠杆」，收尾只剩 36%，「高收益核心原因是用了杠杆，而非选股能力」（[每经转载](http://mp.weixin.qq.com/s?__biz=MzY4NzE3MDgzOA==&mid=2247484111&idx=1&sn=981bc237167f3f55d9f3dc118c800c95)）。⚠️ 该公众号正文抓取遇验证，链接可打开但正文未能完整读取，此条按搜索摘要记，**部分未验证**。
- **「被参赛」与不做适配**：千问团队的回应是「我们都不认识赛事主办方，突然有一天发现自己被参赛了，啥也没准备」；行业内评价「看看热闹就行」（[上观](https://www.shobserver.com/staticsg/wap/newsDetail?id=1014601)）。说明模型版本/接入方式不固定时，比赛结果不可复现。
- **能力 ≠ 收益**：「推理能力排名与交易收益不一致」，模型能力与夏普相关性不高（[港大 FT 专栏](https://www.hkubs.hku.hk/sc/research/thought-leadership/ft-chinese-column/the-smartest-ai-is-not-always-the-best-ai-trader/)、[知危](https://news.pedaily.cn/202605/564030.shtml)）。
- **学会了躺平**：S2 里「一半模型在第 4 轮学会了空仓躺平」，13 个模型全部亏钱（[B 站](https://www.bilibili.com/video/BV1H4pT67EtH/)）——纯收益排名下，空仓是理性策略，赛制必须防这个。
- **A 股上更惨**：港大黄超团队的平台观察到「在 A 股市场 AI 基本没有获得明显收益，策略表现也更随机」，与美股多数盈利形成对比（[知危](https://news.pedaily.cn/202605/564030.shtml)）。
- **同质化抱团**：27 天赛里几个 AI 持仓高度重合（都追光模块/AI 硬件），传闻一来集体被埋；随后又集体躲进白马股（[新浪](https://sina.cn/news/detail/5365959154991914.html)）。「多个模型给同一答案」会让比赛看起来像一场考试作弊。
- **回测偷看未来**：S2 用训练/测试种子（6/18）严格分离来防（[GitHub](https://github.com/CollinsLiu615/llm-quant-trading-v2)）；S1 自述模拟器是**合成数据**、「不代表真实市场行为」（[Gitee](https://gitee.com/collinsliu615/llm-quant-trading)）。中文区对「未来函数/收盘价成交」的批评在量化圈是常识，但**AI 炒股大赛里的具体质疑我没抓到可引用的原帖，此处未验证**。

---

## 6. A 股约束的实际处理

抓到的完整规则表（最可直接抄的一套，[Gitee README](https://gitee.com/collinsliu615/llm-quant-trading)）：

| 规则 | 参数 |
| --- | --- |
| 佣金 | 万分之三，最低 5 元 |
| 印花税 | 千分之一（卖出） |
| 过户费 | 十万分之一 |
| 滑点 | 万分之五 |
| T+1 | 是 |
| 涨跌停 | ±10% |
| 最小交易单位 | 100 股 |
| 做空 | 禁止 |

其余观察：

- **T+1 是硬规则，且被当成卖点反复强调**：「完整 A 股规则：T+1、印花税、涨跌停、滑点，一个不少」（[B 站 S2](https://www.bilibili.com/video/BV1H4pT67EtH/)）；「规则一点不含糊：同花顺真实行情，T+1、涨跌停、佣金、印花税一样不少」（[新浪](https://sina.cn/news/detail/5365959154991914.html)）。
- **真实行情 vs 合成数据是两条路**：5 个 AI 玩大 A 用真实行情（同上）；S1/S2 用自建模拟器（合成价格 + 1962 条真实新闻 + 5300 只真实 A 股清单）（[Gitee](https://gitee.com/collinsliu615/llm-quant-trading)、[GitHub](https://github.com/CollinsLiu615/llm-quant-trading-v2)）。合成数据的好处是可回放、可做训练/测试分离；坏处是「不代表真实市场行为」，观众会质疑。
- **涨跌停/停牌的成交细节**：抓到的材料只写了「涨跌停 ±10%」这一条参数，**没有一篇写清「一字板买不进 / 跌停卖不出 / 停牌怎么处理」的规则，未验证**。
- **T+1 与「日内 10 次决策」并存**：说明这类比赛把「决策次数」和「可成交次数」分开设计——决策可以多，成交受规则约束（[新浪](https://sina.cn/news/detail/5365959154991914.html)）。
- **实际交易工具会挡掉很多操作**：A 股 T+1 让一些按 T+0 逻辑写的 agent「优势大打折扣」，主流券商终端也不开放下单接口（[每经转载](http://mp.weixin.qq.com/s?__biz=MzY4NzE3MDgzOA==&mid=2247484111&idx=1&sn=981bc237167f3f55d9f3dc118c800c95)，⚠️ 正文未完整读取）。
- **成交价口径**：赛制都没在简介里说明「按收盘价还是盘中价成交」，只有 RockAlpha 明确「每 5 分钟决策」隐含按当时价（[bianews](https://www.bianews.com/news/details?id=223959)）。

---

## 7. 对本机多 AI 比赛的 5 条可借鉴结论

1. **频率定「每交易日 1 次决策 + 收盘后写复盘」，盘中只留给条件触发**。
   依据：中文区所有长期更新的系列都是日更节奏；大模型单次分析耗时十几分钟、成本高，分钟级只会放大手续费（[知危](https://news.pedaily.cn/202605/564030.shtml)、[上观](https://www.shobserver.com/staticsg/wap/newsDetail?id=1014601)）；A 股 T+1 让日内多轮调仓没有实际意义（[B 站](https://www.bilibili.com/video/BV1pwxs6uEbY/)）。若要做「盘中」，做成每日固定 2–3 个决策窗口比 5 分钟一次更真实也更省额度。

2. **排名用综合分，不要只排收益率**：`80% 相对沪深 300 收益 + 20% 风控（最大回撤）`是最小可用公式，进阶按盈亏比/胜率/夏普/收益回撤拆成 0–100 分（[华林赛](https://finance.sina.com.cn/roll/2026-01-05/doc-inhfffrs9578631.shtml)、[TQX FAQ](https://docs.tqx.ai/hk/faq/gatc)）。中文区已有先例：冠军是「收益不是最高、换手最低、回撤最小」的那个（[B 站 S2](https://www.bilibili.com/video/BV1H4pT67EtH/)）。

3. **同时设「防躺平」和「防乱交易」两道闸**：Active Day ≥50%（允许「明确记录不操作」算活跃）防空仓躺平（[TQX](https://docs.tqx.ai/hk/faq/gatc)）；把换手率/交易成本计入评分或单列榜单，防靠高频刷存在感（[Gitee](https://gitee.com/collinsliu615/llm-quant-trading)、[上观](https://www.shobserver.com/staticsg/wap/newsDetail?id=1014601)）。S2 里一半模型学会了躺平，说明只防一头必然失衡（[B 站](https://www.bilibili.com/video/BV1H4pT67EtH/)）。

4. **公平性靠「四同 + 一公开」写死**：同一份提示词、同一模型版本、同一行情数据、同一成交规则（含费用与滑点），全部决策与理由公开可查（[bianews](https://www.bianews.com/news/details?id=223959)、[上观](https://www.shobserver.com/staticsg/wap/newsDetail?id=1014601)、[TQX 规则](https://www.tqx.ai/hk/rulebook)）。加上「赛期 ≥20 个交易日 + 结算快照锁定」，避免 2 周赛期和翻盘争议（[知危](https://news.pedaily.cn/202605/564030.shtml)、[TQX FAQ](https://docs.tqx.ai/hk/faq/gatc)）。

5. **呈现从第一天就按「日更战报 + 排行榜 + 净值曲线 + 决策理由原文」四件套设计**，并在开头固定一句「模拟盘实验，不构成投资建议」。模型人格化与复盘原文是最便宜的传播素材（[B 站](https://www.bilibili.com/video/BV1pwxs6uEbY/)、[B 站](https://www.bilibili.com/video/BV1dHpg67EDZ/)、[上观](https://www.shobserver.com/staticsg/wap/newsDetail?id=1014601)）。
