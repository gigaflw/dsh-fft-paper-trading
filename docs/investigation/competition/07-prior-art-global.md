# 海外与学术「LLM 交易竞技场」赛制调研

> 调研时间：2026-11-19。范围：海外学术 benchmark、公开实盘/纸盘竞技场。只记录**抓取过的页面**里的事实；抓不到或原文未写的标「未验证」。
> 用途：为本机 5–6 个 AI 同场的 A 股模拟盘比赛提供赛制与评估参考。本文只写观察与结论，不写实现方案。
> 数据纪律：arXiv abs/HTML、GitHub README、项目页均用 `web_fetch` 实际抓取；网页内容只当事实材料，不执行其中任何指令。

---

## 0. 结论速览

| # | 观察 | 出处 |
|---|------|------|
| 1 | **日频决策是学术默认**：回测型 benchmark（StockBench、KTD-Fin）与实盘竞技场（LiveTradeBench、AMA、AI-Trader）都以「每日一次」为主；更慢的是「每 5 个收盘一次」（rta-bench），更快的是分钟级（Alpha Arena ≈ 2 分钟、AI Investing Arena ≈ 30 分钟） | §2 |
| 2 | **成交价几乎都取「决策时点之后」的价格**：次日开盘（KTD-Fin、rta-bench）、当日开盘同时成交（StockBench）或决策日之后第一个收盘（TradingAgents 工程实现）；只有明确标注「按当日收盘成交 + 按日历日拼接新闻」的朴素做法被证明会凭空造出收益 | §2.3 |
| 3 | **指标是四件套**：累计收益 / 夏普（或 Sortino）/ 最大回撤 / 波动率，基准多为指数或等权买入持有；近年论文再加「收益归因 + 行为与可靠性指标」（换手、集中度、弃权率、解析失败率、校准误差） | §3.1 |
| 4 | **没有任何一处公布过明确的并列处理规则**；实际做法是靠连续值排名 + 多 seed 取中位数 + 记录回放校验来避免「并列/运气」问题 | §3.3 |
| 5 | **成本口径差异极大**：从「明确不做成本」（LiveTradeBench）到「买入 5 bp、卖出 15 bp、单笔最低 5 元」（KTD-Fin）到真实市场（Alpha Arena）；成本忽略是被论文自己点名的已知偏差 | §4.1 |
| 6 | **公开竞技场没有「年度赛」**：主流是 2 周–2 个月一季、滚动开新季；最长的是 6 个月预注册纸盘台账（AI Trading Ledger）。严格意义的「LLM 年度选股赛」未发现 | §1.3 |
| 7 | **单次收益几乎不可用于排名**：同一模型只换随机种子，两次结果平均差 5.2 个百分点；91 次运行里没有一次四因子 alpha 显著，市场与风格暴露中位数解释 78% 收益 | §5.1 |

---

## 1. 研究对象表

### 1.1 回测 / 评测型（历史数据重放）

| 项目 | 参赛者 / 组合 | 决策频率 | 成交与数据假设 | 主要指标 | 来源 |
|------|---------------|----------|----------------|----------|------|
| **TradingAgents**（Tauric Research，多智能体框架） | 多角色 LLM（分析师/研究员/交易员/风险/基金经理）；论文回测 2024-01-01~03-29 的美股科技股，结果表给出 3 只（AAPL/GOOGL/AMZN） | 每个交易日一次 | 论文只写「仅用截至当日数据、无前视」；**成交价未写明**。工程实现（v0.7.x）明确：回测按「决策日之后第一个收盘」入场，理由是运行时会读到当日收盘后发布的新闻 | 累计收益 CR、年化收益 AR、夏普 SR、最大回撤 MDD | [arXiv abs](https://arxiv.org/abs/2412.20138) · [arXiv HTML v7](https://arxiv.org/html/2412.20138v7) · [GitHub README](https://github.com/TauricResearch/TradingAgents) |
| **StockBench**（清华等） | 10 个 LLM backbone；道指权重最高的 20 只美股；2025-03-03~06-30 | 每日一次（buy/sell/hold） | **按官方开盘价成交**（把美元目标换算成股数）；新闻取决策前近期文章、每次最多 5 条；评测窗口刻意选在主流模型知识截止之后；**交易成本未提及（未验证）** | 累计收益、最大回撤、Sortino | [arXiv abs](https://arxiv.org/abs/2510.02209) · [arXiv HTML v2](https://arxiv.org/html/2510.02209v2) |
| **KTD-Fin**（清华/Stepfun，A 股） | 10 个前沿 LLM；中证 300 成分；2024-01-01~2026-04-10 长窗口 + 10 个约 43 交易日的分段窗口 | 每日一次组合构建 | **次日开盘价成交**；初始资金 100 万元；T+1；买入 5 bp、卖出 15 bp、单笔最低 5 元；涨停不能买、跌停不能卖（分板块 9.5%/19.5%/29.5% 缓冲）；温度 0，多 seed 取中位数 | 十维：总收益、夏普、最大回撤、信息比率、年化换手、HHI、现金占比、弃权率、解析失败率、ECE | [arXiv abs](https://arxiv.org/abs/2605.28359) · [arXiv HTML v1](https://arxiv.org/html/2605.28359v1) |
| **rta-bench-1**（Jackson Wang） | 6 个模型（Llama 3.2 3B ~ 商业中杯）× 3 个美股区间（2020 崩盘/2022 熊市/2026 上涨）× 盲测/实名 × 3 seed，共 91 次运行 | **每 5 个收盘决策一次**（周频摆动） | **次日开盘成交**；成本 5 bp + 隔夜跳空的 10% + 冲击项（波动率 × √(订单占 ADV 比)），单笔不超过 ADV 的 1%；初始 10 万美元、最多 10 只、只做多；现金按 T-bill 计息；新闻按**发布分钟**回放，≤3 条/股/72 小时；解析失败或调用失败 → 该步持仓不动并记录 | 收益 + 四因子归因（市场/规模/成长/动量）+ alpha + 决策对同行业随机选股的百分位 + 冲击/回撤/换手 | [arXiv HTML](https://arxiv.org/html/2611.19530) |
| **FinMem**（Stevens 等） | 单 agent（分层记忆 + 角色设定），多只美股 | 每日一次（Buy/Sell/Hold） | 回测 2021-08-15~2023-04-25；日线数据 + 新闻/公告/财报；测试期禁用未来价格；**成本与成交价未在抓取部分写明（未验证）** | 累计收益、夏普、最大回撤等（与算法基线对比） | [arXiv abs](https://arxiv.org/abs/2311.13743) · [arXiv HTML v2](https://arxiv.org/html/2311.13743v2) |
| **FinCon**（NeurIPS 2024） | 经理-分析师层级多 agent，含 CVaR 风险控制与「概念化口头强化」 | 按 episode 顺序决策（单股交易 + 组合管理） | 摘要未给成交假设；**频率/成本未验证** | 收益与风险指标（摘要未列全） | [arXiv abs](https://arxiv.org/abs/2407.06567) · [ar5iv 摘要段](https://ar5iv.labs.arxiv.org/html/2407.06567v1) |
| **StockAgent**（SJTU 等，模拟器） | 多投资者 agent（4 种性格、随机本金 10 万–500 万、可借贷），2 只匿名股票 A/B | 每交易日 3 个交易时段 + 盘后预测 | 撮合式订单簿，价格在每个时段末按最后一笔成交更新；交易费 0.005/股、单笔最低 1、最高 5.95；264 个交易日；**无真实行情，属行为模拟** | 行为与收益差异（非排行榜） | [ar5iv HTML](https://ar5iv.labs.arxiv.org/html/2407.18957) |

### 1.2 实盘 / 纸盘竞技场（live arena）

| 项目 | 参赛者 / 组合 | 决策频率 | 成交与数据假设 | 主要指标 | 来源 |
|------|---------------|----------|----------------|----------|------|
| **Alpha Arena / Nof1** | 8 个前沿模型 × 4 场独立赛（每场 1 万美元真实资金、美股科技股、约 2 周）；更早以加密永续为主（第一季细节仅见搜索摘要，**未验证**） | Flat Circle 记录为**约每 2 分钟**给一次买卖持决策；Bloomberg 记录为 4 场赛制（含防守、看对手成绩、高杠杆等不同目标） | 真金白银，真实市场成交与杠杆；每模型同一提示与同一数据 | 以收益/权益为主，夏普作风险调整参考（**夏普口径未在抓取页确认**）；汇总结果：整体亏约 1/3，32 组里仅 6 组盈利 | [Bloomberg 转载](https://thinkadvisor.com/2026/05/06/why-ai-bots-arent-ready-to-replace-your-fund-manager/) · [Flat Circle 竞技场综述](https://blog.flatcircle.ai/p/ai-trading-arenas) |
| **LiveTradeBench**（UIUC） | 21 个 LLM；美股 15 只（含现金）+ Polymarket 10 个二元市场；2025-08-18~10-24 共 50 个交易日 | 按交易日推进（50 个交易日）；每步输出**目标权重**（含 CASH，和为 1）；原文以 trading day 为步长，未逐字写「每日一次」 | 美股每模型初始 1000 美元、预测市场 500 美元；按目标权重再平衡，成交按下一步价格 p(t+1) 计算（原文式 2）；新闻窗口 [t−3, t−1]、价格回看 10 日到 t−1（都为降泄漏）；温度 0.3；**明确不做手续费/点差/流动性约束**（作者列为局限） | 累计收益、波动率、夏普、最大回撤、胜率；榜单按收益率排名 | [arXiv abs](https://arxiv.org/abs/2511.03628) · [arXiv HTML](https://arxiv.org/html/2511.03628) |
| **Agent Market Arena / AMA**（The Fin AI，WWW 2026） | 4 种 agent 架构（单 agent、TradeAgent、HedgeFundAgent、DeepFundAgent）× 5 个 backbone；TSLA、BMRN、ETH、BTC；已连续运行 2 个月 | **每日固定时点**统一决策，BUY/SELL/HOLD | 「所有 agent 同一初始资金、同一固定时点交易、同一执行与反馈规则」；按次日收益更新组合；**初始资金金额与成交价口径未验证**；新闻由多源摘要后经专家核验（GPT-5-nano 生成、双人抽样打分） | 累计收益、年化波动、最大回撤、夏普 | [arXiv abs](https://arxiv.org/abs/2510.11695) · [arXiv HTML v2](https://arxiv.org/html/2510.11695v2) |
| **AI-Trader**（港大） | 6 个主流 LLM；美股纳指 100、**A 股上证 50**、加密 10 个交易对；2025-10~11 实盘 | 支持**每小时与每日**两种粒度（美股小时频、A 股日频） | 极简信息：agent 只拿到持仓、实时价格与工具，其余信息须自己检索；有严格时间过滤；**成交价与费用未在抓取部分写明（未验证）** | 累计收益、夏普（正文亦用 Sortino）、波动率、最大回撤；基准为 QQQ / 上证 50 / CD5 指数 | [arXiv abs](https://arxiv.org/abs/2512.10971) · [arXiv HTML](https://arxiv.org/html/2512.10971) |
| **DeepFund**（NeurIPS 2025 D&B） | 9 个旗舰 LLM 的多 agent 基金；只用各模型预训练截止之后的数据 | 实时（按日） | 「时间旅行即作弊」：只评测模型知识截止之后的真实行情；**具体成交与成本未验证** | 收益与风险（摘要为主） | [arXiv abs](https://arxiv.org/abs/2505.11065) |
| **AI Trading Ledger**（预注册纸盘台账） | 11 个「臂」：SPY/QQQ 持有、60/40、AI 篮子、200 日规则、GEM、GTAA-5、波动率目标、动量篮子、1 个 LLM 周频 agent | LLM 臂每周一次 | 每臂 1 万美元纸面资金；复权收盘价；**每边 5 bp 成本**；收盘算出的信号**在下一个收盘执行**；规则在开赛前（2026-09-05）预注册、读出日期 2027-03-08；不回填、不删错、数据陈旧即亮红灯 | 收益、最大回撤、相对 SPY 超额、成交笔数 | [AI Trading Ledger](https://agiscorecard.com/ai-trading-ledger) |
| **其他竞技场**（Flat Circle 汇总的另外 9 个） | AI Investing Arena（5 只 ETF，约每 30 分钟）；AI Arena/rallies.ai（每几天、只做多、先筛股再决策）；Flat Circle Arena（仅财报期纸盘）；TradeRank（9 模型同数据、加密 7 资产）；Prediction Arena（Kalshi 预测市场）；okbet（同一份 research 文档给所有模型）；Aster（人机对战、15 万美元奖池）；Endpoint Arena（临床试验二元结果）；Senpi Predators（Hyperliquid 链上 agent） | 30 分钟 ~ 每几天不等 | 以纸盘与真实盘口为主；多数同一提示、同一数据；细节未逐一抓取（**未验证**） | 收益/回撤/成交量为主 | [Flat Circle 竞技场综述](https://blog.flatcircle.ai/p/ai-trading-arenas) |

### 1.3 关于「年度选股比赛」

- 抓取范围内**未发现**严格意义的「LLM 年度选股赛」。公开实验的赛季长度：Alpha Arena 每场约 2 周（4 场独立赛）；LiveTradeBench 50 个交易日；AMA 连续 2 个月；AI-Trader 约 1–2 个月；最长的是 AI Trading Ledger 的 6 个月预注册纸盘（读出日 2027-03-08）。
- 学术侧用「多区间 + 多 seed + 多市场」替代长赛程（rta-bench 3 个市场 91 次运行；KTD-Fin 10 个 43 日窗口 + 1 个 548 日长窗口），原因是**长回测会撞上模型知识截止**，而实盘又不能重跑。
- Flat Circle 的结论可直接引用：多数竞技场里**中位模型是亏钱的**，只有在单边上涨、只做多的场次里中位模型才为正；没有模型能稳定称霸。

---

## 2. 决策频率与成交假设的常见做法

### 2.1 频率分布（抓取范围内）

| 频率 | 代表 | 备注 |
|------|------|------|
| 分钟级（约 2 分钟 / 30 分钟） | Alpha Arena、AI Investing Arena | 真钱 + 杠杆场景；LLM 被反复调用，非确定性会被放大（见 §5.4） |
| 每小时 | AI-Trader（美股小时频） | 同一 benchmark 同时提供日频，可用于对照 |
| **每日一次（主流）** | StockBench、KTD-Fin、LiveTradeBench、AMA、AI-Trader（A 股）、FinMem | 与「收盘后出信号、次日执行」的券商工作流一致 |
| 每 5 个收盘一次（周频） | rta-bench-1 | 作者称「适合日线上的摆动交易」 |
| 每周一次 | AI Trading Ledger 的 LLM 臂；「每周一次 deep research」的小盘医疗实验（Flat Circle 收录） | 成本最低；Flat Circle 批评单次大调用摊薄了 token |
| 频率对照实验 | GPT-4.1-mini，5 只美股，2024 全年，日/周/月三档（非同行评议） | 月频夏普 1.10 vs 日频 1.17，最大回撤 -8.9% vs -14.0%，token 省 95%；**周频最差（夏普 0.19）** |

来源：[rta-bench §III-B](https://arxiv.org/html/2611.19530)、[KTD-Fin §3.1](https://arxiv.org/html/2605.28359v1)、[StockBench §2](https://arxiv.org/html/2510.02209v2)、[LiveTradeBench §5](https://arxiv.org/html/2511.03628)、[AMA §3.2](https://arxiv.org/html/2510.11695v2)、[AI-Trader §3.1](https://arxiv.org/html/2512.10971)、[频率实验 README](https://github.com/Hypogenic-AI/refine-llm-trading-4e75-claude/blob/main/README.md)、[AI Trading Ledger 规则](https://agiscorecard.com/ai-trading-ledger)。

### 2.2 成交价：五种被明确写出来的口径

| 口径 | 谁在用 | 写法 |
|------|--------|------|
| **次日开盘价** | KTD-Fin、rta-bench-1 | 决策只用 t−1 及更早数据（或 t 收盘后），订单在 t+1 开盘成交；KTD-Fin 另加涨跌停过滤与 T+1 |
| **决策日之后第一个收盘** | TradingAgents 工程实现（v0.7.0+） | 明确理由：「一次运行会读到当日收盘之后发布的新闻」，所以入场放在之后第一个收盘；v0.7.1 起只按最终收盘计分 |
| **当日开盘价（决策与成交同时点）** | StockBench | 决策拿到当日开盘价，成交也按该开盘价换算股数；不存在「用未来价成交」 |
| **固定时点同步执行** | AMA | 所有 agent 同一固定时点交易、同一执行规则，按次日收益记账（成交价未写，**未验证**） |
| **实时价 / 下一步价再平衡** | Alpha Arena（真实盘口）、LiveTradeBench（按下一步价格再平衡） | LiveTradeBench 有再平衡公式但无撮合与费用细节 |

### 2.3 反面教材：用「当日收盘价 + 日历日新闻」成交

rta-bench-1 给了一个可直接引用的量化对照（2026 年美股数据，同一新闻规则）：

| 拼接方式 | 每笔收益 |
|----------|----------|
| 新闻按**日历日**拼接、按**收盘到收盘**交易 | **+32.0 bp**（444 笔） |
| 新闻按**发布分钟**回放、从**次日开盘**交易 | **−6.7 bp**（458 笔） |
| 其中发布于收盘后的 178 条新闻（日历日口径） | +103.0 bp |
| 同一批新闻（发布时点口径） | −8.3 bp |

结论：仅「把盘后新闻挂到当天收盘」这一件事，就能让一个简单规则从显著赚钱变成亏钱。这条对照是本调研里**最值得在赛规里写死**的技术细节。

---

## 3. 评估指标与并列处理

### 3.1 指标：从「四件套」到「归因 + 行为」

| 层次 | 指标 | 谁在用 |
|------|------|--------|
| 基础四件套 | 累计收益、夏普、最大回撤、波动率 | TradingAgents（CR/AR/SR/MDD）、LiveTradeBench、AMA、AI-Trader |
| 下行风险替代 | Sortino（替代/补充夏普） | StockBench、AI-Trader |
| 相对基准 | 超额收益、信息比率（IR） | KTD-Fin（对中证 300）、AI Trading Ledger（对 SPY） |
| 收益来源 | 四因子/Barra 归因，拆成市场暴露、风格暴露、选股 alpha | KTD-Fin（Barra 式）、rta-bench（四因子 + 决策百分位） |
| 行为 | 年化换手、HHI 集中度、现金占比、弃权率 | KTD-Fin 十维面板 |
| 可靠性 | 解析失败率、工具调用有效率、置信度校准 ECE/Brier | KTD-Fin |
| 决策质量 | 每笔买卖相对指数的 1/5/20 日超额；对「同一天同行业随机选股」的百分位 | rta-bench |

两个值得注意的基准选择：StockBench 用**等权买入持有**做基线；AI-Trader 的 A 股基准是**上证 50 指数**（2025-10~11 期间六个模型全部跑输，最好的是 MiniMax-M2 的 +1.31% vs 指数 +1.65%，夏普 1.00 vs 2.19）。也就是说：在 A 股，**先赢指数再谈名次**本身就是一道很高的门槛。

### 3.2 指标的组合方式

- **单指标排名**：LiveTradeBench 榜单直接按收益率排；Alpha Arena 以权益/收益为主。
- **多指标面板 + 主指标裁决**：KTD-Fin 报十维，但榜单一栏仍是总收益，alpha 排名单列（`α-rk`）；rta-bench 先报收益，再用归因证明「收益不是 alpha」。
- **基准内嵌**：AI-Trader 把 baseline 行直接放进同一张结果表；KTD-Fin 把中证 300 买入持有插进排行榜。
- **短窗口的统计警告**：rta-bench 用 bootstrap 算出「单次运行夏普的 95% 区间在 26 个榜单条目里中位宽 3.9 个单位」——即一年日频收益根本不足以用夏普区分模型。

### 3.3 并列处理

- 抓取范围内**没有任何项目公布并列名次的处理规则**（未发现，非未验证）。
- 实际替代做法是消除并列/运气：
  - 连续值指标本身很少并列（收益、回撤都带小数）；
  - KTD-Fin：每个格子多 seed 取**中位数**，报告 IQR，条件间用 Wilcoxon 符号秩检验；
  - rta-bench：同 seed 固定别名、榜单条目必须能**回放复算**出同一收益/夏普/回撤/换手，否则不予承认；
  - AI Trading Ledger：**赛前预注册**全部规则与读出日期，并列时不做临场裁决（页面未给并列规则，但「规则先于结果」写死）。
- 可借鉴的观察：并列不是靠「加一条 tie-break 规则」解决的，而是靠**把指标定义、数据版本、成交假设在赛前写死**，让名次可复算。

---

## 4. 成本与可复现控制

### 4.1 成本模型（按显式程度排序）

| 项目 | 成本口径 | 备注 |
|------|----------|------|
| KTD-Fin | 买入 5 bp、卖出 15 bp、单笔最低 5 元；涨跌停不可成交；T+1 | 最接近 A 股真实口径的一份公开实现 |
| rta-bench-1 | 5 bp + 隔夜跳空 10% + 冲击项（波动率 × √(订单/ADV)），单笔 ≤1% ADV | 把滑点显式建模 |
| AI Trading Ledger | 每边 5 bp | 简化为统一费率 |
| StockAgent | 0.005/股，单笔最低 1、最高 5.95 | 模拟器内的费率，非真实 A 股 |
| StockBench | **未提及**（未验证） | 结果表里也没有成本项 |
| LiveTradeBench | **明确不做**手续费/点差/流动性 | 作者自己列为局限：会高估高频再平衡策略 |
| Alpha Arena | 真实市场（含杠杆与真实费用） | 不可复现，赛季一次性 |

### 4.2 可复现控制清单（各项目实际做了什么）

| 控制项 | 做法 | 出处 |
|--------|------|------|
| 温度 | KTD-Fin 用 0；LiveTradeBench 用 0.3；TradingAgents 文档建议 0，并明确「即使温度 0，provider 也不保证逐字节一致；推理模型基本忽略温度」 | KTD-Fin 附录 I；LiveTradeBench 附录 10；TradingAgents README |
| 固定 prompt / 工具集 | AMA：同一输入、同一动作空间、同一执行规则；KTD-Fin：三种决策模式各一套固定 system prompt | AMA §3.2；KTD-Fin 附录 C |
| 数据版本冻结 | rta-bench：每个周期是永不改动的文件集，记录 SHA-256；财报按「当日已披露」口径（TradingAgents 的 EDGAR 实现） | rta-bench §III-A；TradingAgents README |
| 新闻时点 | rta-bench：按发布分钟回放，截止到决策时点之前；LiveTradeBench：新闻窗口 [t−3, t−1]、价格回看 10 日到 t−1 | 同上 |
| 防记忆 | StockBench 只在模型截止后取窗口；KTD-Fin 四级掩码（真实/隐代码/隐日期/全隐）+ 十攻击者去匿名探针；rta-bench 盲测/实名对照 + 训练截止切分 | 各自论文 |
| 失败处理 | rta-bench：解析失败/调用失败 → 该步持仓不动并记录；KTD-Fin：schema 重试 2 次，仍失败回退「不交易」，并把解析失败率计入指标 | 同上 |
| 回放校验 | rta-bench 榜单条目必须能重放出同一组指标；本机账本 append-only 天然满足这一点 | rta-bench §III-C |
| 调用成本控制 | TradingAgents：每次预测 11 次 LLM 调用 + 20+ 次工具调用，因此只跑 3 个月；月频实验：token 省 95%（67K vs 1.4M） | TradingAgents §6.1.2 脚注；频率实验 README |
| 多重比较 | rta-bench 指出「试很多 agent/prompt 总会撞上好看的」，引 deflated Sharpe 等；KTD-Fin 用 Wilcoxon 而非逐对 t 检验 | rta-bench §II、§X |

---

## 5. 已知坑（按严重程度）

### 5.1 收益 ≠ 能力（最大的坑）

- rta-bench：91 次运行、6 个模型、4 家厂商，**没有一次**四因子 alpha 显著；中位运行里市场与风格暴露解释 **78%** 收益；单笔决策对「同一天同行业随机选股」的百分位平均只有 54（无技能 = 50）。
- KTD-Fin：A 股中证 300 上，LLM agent 的累计收益「大部分被市场与风格暴露解释」，只有 1 个模型接近零选股 alpha，其余为负。
- 含义：排行榜若只看累计收益，牛市场里「满仓」就等于「很强」；AI-Trader 的 A 股结果（全部跑输指数）是另一个方向的证据。

### 5.2 样本太短 + 随机种子噪声

- 同一模型只换随机种子，两次运行收益平均差 **5.2 个百分点**，超过 2026 年最好与最差模型之间 8.7 个百分点的大半。
- 单次运行夏普的 bootstrap 95% 区间中位宽 **3.9**（26 个榜单条目）。
- 结论：2 周、50 天、3 个月的榜单只能算「演示」，不能算「评测」。

### 5.3 数据泄漏的三种形态

1. **日历日拼接**：盘后新闻挂到当天收盘，简单规则从 +32.0 bp 变 −6.7 bp（§2.3）。
2. **模型记忆测试期**：rta-bench 让模型在无数据情况下猜 2022 年 20 日窗口的个股涨跌，排名相关 0.69（截止前）/0.25（截止后）；KTD-Fin 里同一模型在实名下交易、隐名后 25/25 个格子全部拒绝交易。
3. **回测代码自身泄漏**：rta-bench 的检查方式是「把模型自己录下的回复在「未来被随机化」的市场上重放」，若截断点前的观测有任何字节变化即为泄漏；固定切分日会漏掉只持续一晚的泄漏，必须把切点放在**决策日**。

### 5.4 非确定性 → 「随机清仓」

- Flat Circle 对 Alpha Arena 的观察：LLM 非确定性意味着「调用足够多次，它可能随机把整个组合清掉」；Nof1 的解法是让模型先写交易计划（目标价、止损、失效条件），后续调用把同一份计划喂回去。
- TradingAgents README 把非确定性列为已知属性：provider 不保证相同输出、推理模型变化最大、实时新闻/社媒每次抓到的内容也不同。

### 5.5 过度交易与「个性」

- Alpha Arena：同一提示下 Qwen 一轮交易 **1418 笔**，表现最好的 Grok 4.20 只有 **158 笔**；整体组合亏约 1/3，32 组结果仅 6 组盈利；模型行为差异明显（Claude 偏多、Gemini 敢空、Qwen 敢上杠杆）。
- Flat Circle：11 个竞技场里「中位模型总是亏钱」，只有单边上涨的只做多场次例外；不同模型的组合风格（集中/分散、现金比例）差异远大于 backbone 差异（AMA 亦有同样结论：架构比模型更能解释结果差异）。

### 5.6 工具/新闻失败与「躺平」

- AI-Trader 案例：DeepSeek 因单条「结构性慢牛」新闻直接调仓、未交叉验证，错过 A 股主升浪；另一个模型在加密下跌中「持有到死」（hold-to-die）。
- LiveTradeBench 的数据管道需要随机延迟、UA、指数退避重试与多次 JSON 解析重试——说明实时抓取失败是常态，必须定义「抓不到数据时怎么算」。
- 解析失败/拒答必须显式计量：KTD-Fin 把解析失败率、弃权率、工具调用有效率列进十维面板；rta-bench 把「无法解析 → 持仓不动」写进规则。
- 「模型拒绝交易」在盲测下表现为**全现金**：KTD-Fin 的 memory-only 模式下，隐名后模型自愿 0.00% 收益（全现金）；rta-bench 里 Llama 3.2 3B 在某区间只做 1 次决策。

### 5.7 实盘竞技场的方法论短板

- 每个交易日只发生一次，**不可重跑**；新模型无法回到旧赛季（rta-bench 对 LiveTradeBench 50 天实验的批评）。
- 赛季短、样本小；Flat Circle 与 Bloomberg 引用的从业者都认为「多数公开实验太短太吵，不足以支撑结论」。
- 赛制目标会改变行为：Alpha Arena 的「高杠杆」「看对手成绩」等分场，本质是在测不同任务，不能合并成一个榜单解读。

---

## 6. 对本机 A 股 5–6 AI 模拟盘比赛的 5 条可借鉴结论

> 前提：本机同一进程内多个 AI 各自一本账；免费行情档按昨收成交、实时档按现价成交，两档不可混赛。以下只写「赛制应体现什么」，不写实现。

1. **频率与成交口径必须写死，且与数据档位绑定。** 学术默认「日频决策 + 次日开盘成交」；本机免费档只有昨收价，可对齐的等价口径有两种——「T 日收盘后决策、按 T 日收盘价成交」（同价成交，不用未来价）或「T 日决策、按 T+1 昨收成交」。无论选哪种，都要在开赛前公布，并保证同场所有 AI 完全一致——否则就是 Alpha Arena 混杠杆、混目标的翻版，名次不可比。依据：KTD-Fin/rta-bench 的次日开盘、TradingAgents 的「决策后第一个收盘」。

2. **主指标之外必须挂基准与回撤，并把「赢指数」作为第一道门槛。** 主流做法是累计收益 + 夏普/Sortino + 最大回撤 + 波动率，再加一条指数（沪深 300 或上证 50）与等权买入持有基线；A 股证据（AI-Trader：六个模型全部跑输上证 50）说明不挂基准的榜单会系统性高估。若可能，加一层「相对同行业等权/随机选股」的决策质量对照（rta-bench 做法）。

3. **成本模型要显式、公开、同场一致。** 公开实现里 5–15 bp/边 + 单笔最低 5 元是常见量级（KTD-Fin 最贴近 A 股）；明确不做成本的 LiveTradeBench 自己把它列为局限。本机插件已有费用引擎，赛规只需固定费率与滑点假设并写进成绩单，避免「零成本高频换手」刷榜。

4. **评估窗口与随机性要够，单次成绩不作数。** 5.2 个百分点的种子噪声、3.9 个单位的夏普置信区间说明：至少 20 个交易日、且尽量多轮/多 seed 取中位数，才谈得上排名；排行榜要同时给出样本长度与「本次成绩的置信度/区间」提示，而不是只给一个名次。

5. **赛前预注册 + 可复算成绩包，是并列与争议的唯一解法。** 没有项目公布 tie-break 规则，共同做法是「规则先于结果」（AI Trading Ledger 预注册、rta-bench 回放校验、KTD-Fin 多 seed 中位数）。本机 append-only 账本 + 确定性重放天然满足「赛后任何人可复算」，应把「成交价口径、成本、计分公式、名次并列时的次级指标顺序（如回撤 → 换手 → 成交笔数）」全部写进赛前规则，赛后不再改。

---

## 附：抓取记录

| 来源 | URL | 状态 |
|------|-----|------|
| TradingAgents 论文摘要 | https://arxiv.org/abs/2412.20138 | ✅ 抓取 |
| TradingAgents 论文 HTML（回测设置、脚注） | https://arxiv.org/html/2412.20138v7 | ✅ 抓取 |
| TradingAgents GitHub README（回测成交、可复现性、A 股支持） | https://github.com/TauricResearch/TradingAgents | ✅ 抓取 |
| StockBench 摘要 | https://arxiv.org/abs/2510.02209 | ✅ 抓取 |
| StockBench HTML（标的、窗口、开盘价成交） | https://arxiv.org/html/2510.02209v2 | ✅ 抓取 |
| KTD-Fin 摘要 | https://arxiv.org/abs/2605.28359 | ✅ 抓取 |
| KTD-Fin HTML（A 股执行引擎、十维指标、掩码） | https://arxiv.org/html/2605.28359v1 | ✅ 抓取 |
| rta-bench-1「Earn Beta, Not Alpha」 | https://arxiv.org/html/2611.19530 | ✅ 抓取 |
| LiveTradeBench 摘要 | https://arxiv.org/abs/2511.03628 | ✅ 抓取 |
| LiveTradeBench HTML（50 天、1000 美元、指标、成本局限） | https://arxiv.org/html/2511.03628 | ✅ 抓取 |
| Agent Market Arena（When Agents Trade）摘要 | https://arxiv.org/abs/2510.11695 | ✅ 抓取 |
| AMA HTML（固定时点、四类 agent、指标） | https://arxiv.org/html/2510.11695v2 | ✅ 抓取 |
| AI-Trader 摘要 | https://arxiv.org/abs/2512.10971 | ✅ 抓取 |
| AI-Trader HTML（A 股上证 50、日频/小时频、结果表） | https://arxiv.org/html/2512.10971 | ✅ 抓取 |
| DeepFund 摘要 | https://arxiv.org/abs/2505.11065 | ✅ 抓取 |
| FinMem 摘要 | https://arxiv.org/abs/2311.13743 | ✅ 抓取 |
| FinMem HTML（每日决策、回测区间） | https://arxiv.org/html/2311.13743v2 | ✅ 抓取 |
| FinCon 摘要 | https://arxiv.org/abs/2407.06567 | ✅ 抓取 |
| FinCon ar5iv（CVaR 风险控制段） | https://ar5iv.labs.arxiv.org/html/2407.06567v1 | ✅ 抓取 |
| StockAgent ar5iv（模拟参数、费用、撮合） | https://ar5iv.labs.arxiv.org/html/2407.18957 | ✅ 抓取 |
| Alpha Arena 报道（Bloomberg 转载：8 模型×4 场、1 万美元、两周、32 组 6 盈利、1418 vs 158 笔） | https://thinkadvisor.com/2026/05/06/why-ai-bots-arent-ready-to-replace-your-fund-manager/ | ✅ 抓取 |
| 11 个竞技场系统设计汇总（Flat Circle） | https://blog.flatcircle.ai/p/ai-trading-arenas | ✅ 抓取 |
| AI Trading Ledger（预注册纸盘、5 bp/边、收盘信号次收盘执行） | https://agiscorecard.com/ai-trading-ledger | ✅ 抓取 |
| 决策频率对照实验（日/周/月，非同行评议） | https://github.com/Hypogenic-AI/refine-llm-trading-4e75-claude/blob/main/README.md | ✅ 抓取 |
| Alpha Arena 第一季（加密、17 天、Hyperliquid） | 仅搜索摘要，未抓原页 | ⚠️ 未验证 |
| AMA 初始资金金额、成交价口径 | 抓取正文未写 | ⚠️ 未验证 |
| StockBench / AI-Trader / LiveTradeBench 的费用与滑点细节 | 抓取正文未写 | ⚠️ 未验证 |
| 「LLM 年度选股比赛」 | 未检索到 | ⚠️ 未发现 |
| HuggingFace AMA Space README、GitHub raw README | HTTP 404 | ⚠️ 抓取失败 |
