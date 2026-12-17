# 美国 CPI / ADP 等宏观数据「一致预期 · 实际公布 · 前值修正」可行性调研

> 调研时间：2026-12-17（北京时间）
> 代码基线：macro-news **3.15.2**（工作区 HEAD `37e06d9f7`）
> 范围：只做可行性评估与方案设计，**不改代码**。
> 口径：文中“实测”均为 2026-12-17 在本机 Node `fetch` 对源端发起的真实请求；付费源只核对了公开文档/定价页，未购买账号实测。

---

## 0. 结论摘要

**总体可行，但不能只改现有“指标序列”，需要新增一层“发布事件（event）”数据。**

1. **一致预期（consensus）可得，免费路径已实测可用。** 华尔街见闻宏观日历非官方端点（下称 **WSCN 日历**）返回 `actual / forecast / previous / revised / observation_date / public_date`，覆盖美国 CPI（同比/环比/核心）、ADP、非农、失业率、PPI、ISM，以及中国 CPI、PPI、PMI、城镇调查失业率；免费、无 key；历史实测回溯到 **2010-01**（2009-12 返回 0 条）。
2. **免费源有明确边界。** WSCN 单次最多约 **8 天**窗口；提前 2~3 周看未来事件时 `forecast/previous` 为空，临近发布才填充；中国指标的预期覆盖很弱（2025~2026 抽样 CPI/PPI 仅 2/19 有 forecast）；历史只到 2010-01，无法覆盖现有序列的 2008~2009。付费源可补稳定性/许可/更长前瞻，但需预算与法务确认。
3. **前值修正必须“版本化”。** 现有 `data/macro/<key>.json` 只有 `{t,v}`，`upsertSeries` 同月直接覆盖，`mergeLatestMonthly` 同月数值变化直接覆盖（只在日志写“修订”），**不保留初值/修订历史**，schema 不够。建议：**现有序列文件保持“当前最新修订值”不动；另建 `data/macro/events/<key>.json` 存事件与修订版本**，不破坏现有前端/AI 读取契约。
4. **发布时点与现有链路基本匹配，但要补事件采集挂点。** 中国指标在 17:00 前发布，现有 17:00 门禁可拿；美国指标在 20:15~23:00 发布，现有 23:30~02:00 的 `refresh-macro-late` 正好能拿。事件同步应挂在晚间补采（并保留次日 17:00 兜底），不要塞进 `MONTHLY_MACRO_KEYS` 或 `daily.json.items`。
5. **改动面：后端中等、前端小到中等、数据契约基本不动。** 现有 20 个指标序列、折线图、`VALID_RANGE` 护栏可全部保留；新增 event fetcher/parser/store/backfill + 质量门 + 前端“预期差/修正”展示。**不需要新增 npm 依赖。**
6. **主要风险不在技术，在授权与口径。** WSCN/百度均为非官方接口，公开站点再分发前需确认条款；若要求稳定 SLA/合规再分发，可切 Finance Calendar（Build $9.99/月，允许面向客户的网站）或 Helious（Ultimate $99/月，含商业使用与再分发另议）或 Trading Economics（$199/月起，再分发需 Enterprise）。另外 ADP 修订在 WSCN 的 `revised` 字段里实测为 0/19，需要靠“初值快照 vs 当前官方序列”自行算修订。

---

## 1. 现状基线

### 1.1 数据文件与契约

| 文件 | 结构 | 说明 |
|---|---|---|
| `data/macro/index.json` | `{ generatedAt, items:[{key,name,unit,freq,decimals,source,topic,section,latest:{t,v},prev,first,last,count,series}] }` | 只给列表卡用；`latest/prev` 是序列末两根 |
| `data/macro/<key>.json` | `{ key,name,unit,freq,decimals,source,topic,generatedAt,bars:[{t,v}] }` | 月频 `t='YYYY-MM'`（所属期）；**没有预期/初值/修订字段** |
| `data/macro/daily.json` | `[{ date, items:[{key,name,value,unit,source,note}] }]`，最多 400 天 | `note` 是所属期；只存采集当日快照，不是事件流 |

- `src/macro-series.mjs:25-47` 定义 20 个 `MACRO_SERIES`（8 个日频收益率 + 两融 + 11 个月频/社融）。
- `src/macro-series.mjs:89-113` 的 `VALID_RANGE` 是唯一的量级质量门；`pointsFromItems()`（`:124-135`）只接受 `{t,v}`，不合格值静默丢弃。
- `upsertSeries()`（`:141-156`）按 `t` 合并，**同键以新值覆盖旧值**；`syncMacroSeries()`（`:223-279`）把 `daily.json` 的全部 item 展开后逐指标同步。
- `buildMacroIndex()`（`:179-211`）自动从 bars 末两根算 `latest/prev`，前端不需要第二份名单。

### 1.2 更新链路与两个门禁

| 环节 | 代码 | 行为 |
|---|---|---|
| 17:00 日常门禁 | `scripts/collect-macro-if-due.mjs:46-65` | 周末跳过；北京时间 <17:00 跳过；`daily.json` 当天已有记录跳过；否则跑 `src/portfolio-collect.mjs` |
| 历史缺口回补 | `scripts/collect-macro-if-due.mjs:35-44` → `scripts/backfill-macro.mjs` | 每轮先补最近 14 天；`nearestMonthly()`（`:84-94`）只是把最近的月度 item 复制进缺失日记录 |
| 17:00 采集 | `src/portfolio-collect.mjs:103-106,197-214,220-230` | 采 20 个指标 → 写/覆盖当天 `daily.json` 记录 → `syncMacroSeries()` 同步序列 |
| 晚间补采 | `scripts/refresh-macro-late.mjs:36-43,66-98` | 只在 **23:30~02:00** 跑；取美国 4 项 + PPI + ADP；`mergeLatestMonthly()` 合并进**最新一条** `daily.json` 记录，再同步序列 |
| 月度合并规则 | `src/macro-refresh.mjs:23-27,67-89` | `MONTHLY_MACRO_KEYS` 共 11 个；只接受所属期变新或同月值变化；同月值变化直接覆盖，日志写“（修订）”，但**旧值不留存** |
| 事件触发 | `.github/workflows/snapshot.yml:91-108` | 每 30 分钟（Cloudflare :13/:43，GitHub :03/:33）跑上面两条；晚间步骤脚本自己判 23:30~02:00 窗口 |

质量门现状可归纳为四层：

1. **空值不写 0**：各 parser 对 `null` / `""` 直接跳过（`src/portfolio.mjs` 的 `parseUsMonthlyRows`、`parseNbsUnemployment`、`parseAdpCsv` 等，`tests/macro-indicators.test.mjs` 已覆盖）。
2. **量级护栏**：`validMacroValue()` 按 `VALID_RANGE` 拦明显异常值（例如非农/ADP 的“千人当万人”10 倍误差）。`tests/macro-indicators.test.mjs:108-111` 另有守护：`MONTHLY_MACRO_KEYS` 必须与 `MACRO_SERIES` 的 `freq=M` 完全一致。
3. **期间单调**：`mergeLatestMonthly()` 只允许所属期变新或同月修订；更旧期限不动。
4. **幂等写盘**：`writeJSONIfChanged()` / `syncMacroSeries()` 内容未变不写盘。

### 1.3 前端现状

- `index.html:262-285`：宏观页只有两个来源——`data/macro/index.json`（列表）与单指标序列（点卡后加载）。
- `assets/macro.js:9-56`：`loadIndex()` / `loadSeries(key)` 两级缓存，10 分钟 TTL。
- `assets/app.js:3953-3986`：`macroCard()` 只渲染“最新值 + 较上期变化 + 所属期 + 来源”；没有预期/修正位。
- `assets/app.js:4020-4072`：列表按 `section`（物价/就业/景气/信用与流动性）+ 两个国债专区分段。
- `assets/app.js:4218-4270`、`assets/macro-chart.js`：点卡片打开全屏折线弹窗（区间 1y/3y/5y/all、日频可切周/月/年、十字线浮窗）；**图本身没有事件标记**。

### 1.4 现有数据里能直接用的修订线索

- `mergeLatestMonthly()` 在同月值变化时会覆盖并打日志 `（修订）`——说明现有链路 **已经能感知“同月修订”**，只是没有把旧值保存下来。
- 现行序列全部是“最新修订值”：例如 `us_adp.json` 2026-10 当前为 6.7 万；WSCN 2026-11-04 发布 2026-10 初值时为 8.6 万。历史图会随修订变化，这是现状已接受的行为。

---

## 2. 一致预期数据源评估

### 2.1 候选源总表

| 源 | 费用 | 一致预期覆盖 | 历史回溯 | 修订字段 | 实测/备注 |
|---|---|---|---|---|---|
| **华尔街见闻 WSCN 日历**（非官方 JSON） | 免费、无 key | 美国 CPI（同比/环比/核心）、ADP、非农、失业率、PPI、ISM；中国 CPI/PPI/PMI/失业率（中国 forecast 很稀疏） | **2010-01 ~ 至今**（2009-12 实测 0 条） | 有 `previous` + `revised` 两个独立字段 | 本机实测：HTTP 200，单日 20~50 条；单次窗口最多约 8 天；无 SLA；需确认再分发条款 |
| **百度股市通财经日历**（非官方接口） | 免费、无 key（akshare 用了 cookie 流程，本次直连无 cookie 也返回 200） | 美国 CPI 多个口径、ADP、非农、失业率、PPI 等；指标名称很细且存在噪音 | 实测 **2023-06 起**有数据，2022-06 返回 0 条 | 只有 `formerVal`，无独立 revised；前值可能已是修正后值 | 2024-09-06 非农：公布 14.2 / 预期 16 / 前值 8.9（已把 7 月修正后的 8.9 直接当前值）；2026-12-10 还出现“美国10月核心CPI年率”这类月份标注错位。适合做第二源核对，不适合作为主源 |
| **Trading Economics API** | $49 一周试用；Standard $199/月、Professional $399/月（年付有折扣）；Enterprise 另议 | 官方文档明确：日历有 `Actual, Previous, Forecast, TEForecast, Revised`，共识是调查均值 | 提供按日期查历史（文档示例）；具体可回溯年限需按套餐/联系确认 | 有 `Revised` | 付费、需 key；guest 账号已停（实测 410）；白标/再分发需 Enterprise |
| **Finance Calendar API** | Starter $4.99/月（个人/内部）、Build $9.99/月（可面向客户网站/付费产品）、Scale $29/月（全量下载） | 明确列出美国 CPI m/m、y/y、核心 CPI、PPI、核心 PPI、非农、失业率、ADP、ISM 等；共 60 个指标/10 个经济体 | Starter 1 年、Build 10 年、Scale 20 年官方观测；每条记录带 source evidence | 每条含 consensus / actual / prior 及来源证据 | 定价/授权最清晰；**Build 档明确允许 customer-facing apps/websites**；适合作为公开站点的合规备选 |
| **Helious API** | 无 key：50 credits/月、1 天历史、延迟 1 小时；Starter $14.99（12 个月）、Pro $39.99（24 个月）、Ultimate $99（10 年、含商业使用，再分发另签） | 美国为主 + 欧/英/日；CPI、非农、PMI、央行等 | 1 天 / 12 / 24 / 120 个月 | `/v1/calendar/history` 明确返回每次发布的 consensus、first actual、previous、revised prior | 无 key 实测 HTTP 200；当前站点是公开页，若要合规展示，至少 Ultimate 档且再分发需单独书面协议 |
| **Financial Modeling Prep** | Basic 免费；Starter $19/月（年付价）；Premium $49/月；Ultimate $99/月 | 有 Economic Calendar 产品，但字段/历史范围需登录后核对 | 套餐页面写 Starter 5 年、Premium/Ultimate 30+ 年（是通用历史范围，经济日历口径需另核） | 需核对 | 公开文档页未抓到字段表；再分发需另签 Data Display License；本次未实测 |
| **Finnhub** | 免费档不含 Economic Calendar；All-In-One $3500/月 | 付费档才有 Economic Calendar / Historical Economic Data | 未见明确年限 | 未见明确字段 | 成本对本站不现实，排除 |
| **Forex Factory 周历 JSON** | 免费 | 当前周有 forecast/previous/actual（`ff_calendar_thisweek.json`） | **只有本周/下周**，无历史接口 | 无独立 revised | 实测 200；可用于“发布当日实时兜底”，不能做历史回补 |
| **东方财富 `RPT_ECONOMICVALUE_USANEW`** | 免费 | **无预期字段**：`columns=ALL` 全部字段只有 `COUNTRY/INDICATOR_ID/INDICATOR_NAME/REPORT_DATE_CH/REPORT_DATE/PUBLISH_DATE/VALUE/PRE_VALUE`；猜 `PREDICT_VALUE/EXPECT_VALUE/FORECAST_VALUE` 返回“字段不存在” | — | 无 | 现有实际值主源，继续保留；不承担预期/修订 |
| **FRED / ALFRED** | FRED API 免费但需注册 key；ALFRED 网页可查 vintage | **FRED 没有一致预期** | ALFRED 保留官方序列各 vintage（如 `PAYEMS` 1955 起） | 有完整 vintage（`realtime_start/realtime_end`） | 本机实测：`fredgraph.csv` 不带 vintage 过滤（仍返回全历史）；`alfred.stlouisfed.org/series/downloaddata?seid=PAYEMS` HTML 含 vintage 日期选择；FRED 官方 API 文档确认支持 `realtime_start/realtime_end/vintage_dates`。适合做**官方实际值的权威修订核对**，不是预期源 |
| **BLS API** | 免费 | 无一致预期 | 官方发布历史 | 可看发布稿，但本机与上轮均 403 | 仅作备选，不作为主路径 |

### 2.2 WSCN 实测细节（推荐原型源）

**端点**：

```text
GET https://api-one-wscn.awtmt.com/apiv1/finance/macrodatas?start=<unix秒>&end=<unix秒>
```

- 无需 key/referer，本机 Node 直连 HTTP 200，响应 `application/json; charset=UTF-8`。
- 返回 `data.items[]`，字段至少包含：
  - `public_date`：发布时间（Unix 秒，UTC），换算北京时间 = +8；
  - `observation_date`：所属期首日（如 `2026-11-01`）；
  - `wscn_ticker`：稳定指标码（如 `US111017` = 美国 CPI 同比）；
  - `country_id` / `country` / `title` / `event` / `unit` / `period` / `importance`；
  - `actual` / `forecast` / `previous` / `revised`：值都是字符串，空字符串表示缺失；
  - `mark`（如 `BB`）、`calendar_type`（`FD` = 数据）、`foresight`（前瞻文案）、`uri`。
- **单次窗口限制**：实测 7 天/8 天均可（2026-12-01~09 返回 193/234 条）；超过一周（如 2026 全年）返回 `{"message":"只能筛选一周内的财经日历数据"}`、`items=0`。回补时要按 7~8 天切片。
- **未来事件**：可查到 2~4 周后的日程（如 2027-01-13 美国 CPI），但 `actual/forecast/previous` 为空；2026-12-17 实测 2027-01-06 ADP、2027-01-13 CPI 均为空。**预期不是提前很久就存在的，必须临近发布/发布日轮询。**

### 2.3 目标指标映射与样本值（2026-11 数据，实测）

| 现有 key | WSCN ticker | WSCN 标题 | 事件所属期 | 发布北京时间 | WSCN actual / forecast / previous / revised | 现有序列最新值 |
|---|---|---|---|---|---|---|
| `us_cpi` | `US111017` | 11月CPI同比 | `2026-11-01` | 2026-12-10 21:30 | `3.7 / 3.7 / "" / ""` | 3.7% |
| `us_ppi` | `US111042` | 11月PPI同比 | `2026-11-01` | 2026-12-15 21:30 | `5.7 / 5.9 / 6.5 / ""` | 5.71%（FRED，2 位） |
| `us_ism` | `US151132` | 11月ISM制造业指数 | `2026-11-01` | 2026-12-01 23:00 | `55.4 / 55 / "" / ""` | 55.4 |
| `us_nfp` | `US121058` | 11月非农就业人口变动(万人) | `2026-11-01` | 2026-12-04 21:30 | `-0.6 / 9 / 16.5 / ""` | -0.6 万 |
| `us_unemployment` | `US121050` | 11月失业率 | `2026-11-01` | 2026-12-04 21:30 | `4 / 4.1 / 4.1 / ""` | 4.0% |
| `us_adp` | `US121065` | 11月ADP就业人数变动(万人) | `2026-11-01` | 2026-12-02 21:15 | `7.6 / 8 / 8.6 / ""` | 7.6 万 |
| `cn_cpi` | `CN111275` | 11月CPI同比 | `2026-11-01` | 2026-12-09 09:30 | `0.6 / 0.6 / 0.7 / ""` | 0.6% |
| `cn_ppi` | `CN111291` | 11月PPI同比 | `2026-11-01` | 2026-12-09 09:30 | `5.3 / 5.2 / 5.7 / ""` | 5.3% |
| `cn_unemployment` | `CN121479` | 11月城镇调查失业率 | `2026-11-01` | 2026-12-15 10:00 | `5.1 / "" / 5.1 / ""` | 5.1% |
| `cn_pmi` | `CN151359` | 11月官方制造业PMI | `2026-11-01` | 2026-11-30 09:30 | `49.4 / 49.4 / —` | 49.4 |

补充：

- `us_cpi` 的 2026-11 事件 `previous=""` 是因为 2026-10 本来就没有 CPI（BLS 停摆后遗症，见上一份可行性文档 §2.2）；不能把空值当 0，也不能用其他月份补。
- 美国还将 CPI 拆成 `US111018`（核心 CPI 同比）、`US111044`（CPI 环比）、`US111045`（核心 CPI 环比）、`US111042/43/48/49`（PPI/核心 PPI 同比/环比）。如果只做 headline 同比，映射 `US111017` 即可；核心指标可后续扩展。
- 中国社融在本次抽样的 2026-12-15 等日期未在 WSCN 找到对应条目，需单独确认 ticker/标题；本次不把它列为已覆盖。
- 单位：WSCN ADP/非农是“万人”，与现有 `us_adp` / `us_nfp` 的“万”一致；CPI/PPI/失业率是 `%`；ISM 是指数点。PPI 的 WSCN 值是 1 位小数（5.7），现有 FRED 序列是 2 位（5.71），**不要直接拿 WSCN actual 覆盖现有序列**。

### 2.4 覆盖统计（2025-01-01 ~ 2026-12-17，90 次 8 天窗口请求）

| ticker | 指标 | 事件数 | actual 非空 | forecast 非空 | previous 非空 | revised 非空 |
|---|---|---:|---:|---:|---:|---:|
| `US111017` | 美国 CPI 同比 | 20 | 19 | 19 | 19 | **0** |
| `US111018` | 美国核心 CPI 同比 | 20 | 19 | 19 | 19 | **0** |
| `US111042` | 美国 PPI 同比 | 24 | 22 | 23 | 23 | **9** |
| `US111043` | 美国核心 PPI 同比 | 24 | 22 | 23 | 23 | **13** |
| `US121058` | 美国非农 | 22 | 19 | 21 | 19 | **10** |
| `US121050` | 美国失业率 | 21 | 19 | 21 | 19 | **1** |
| `US121065` | 美国 ADP | 19 | 18 | 18 | 19 | **0** |
| `CN111275` | 中国 CPI 同比 | 19 | 18 | **2** | 19 | 0 |
| `CN111291` | 中国 PPI 同比 | 19 | 18 | **2** | 19 | 0 |
| `CN121479` | 中国城镇调查失业率 | 20 | 20 | **1** | 20 | 0 |

结论：

- **美国核心指标的一致预期覆盖稳定**：CPI 19/20、ADP 18/19、非农 21/22、失业率 21/21、PPI 23/24。
- **中国指标只能当补充**：forecast 覆盖率极低（CPI/PPI 2/19、失业率 1/20）；如果要上中国“预期差”，需另找源（Finance Calendar 只列了 China CPI y/y；Trading Economics 需验证历史；百度日历可做核对但同样有噪音）。
- **revised 字段并非所有指标都有**：PPI、非农、失业率较常见；CPI/ADP 为 0。ADP 的实际修订要靠“发布初值 vs 当前 ADP CSV”自行计算（见 §3）。
- 90 次请求的 `items` JSON 合计约 **9.7 MB**（含所有国家所有事件）；回补 2010 年至今约需 765 次请求（按 8 天切片），需在脚本里过滤目标 ticker 后再落盘，避免把无关事件写入仓库。

### 2.5 修订语义实测（重点）

WSCN 的历史事件里 `actual` 看起来是**首次发布值**，`previous` 是上一期首次发布值，`revised` 是上一期被修正后的值：

| 发布日期 | 事件 | actual | forecast | previous | revised | 解读 |
|---|---|---:|---:|---:|---:|---|
| 2024-09-06 | 2024-08 非农 | 14.2 | 16.5 | 11.4 | 8.9 | 8 月初值 14.2；7 月由 11.4 修正为 8.9 |
| 2024-10-04 | 2024-09 非农 | 25.4 | 15 | 14.2 | 15.9 | 9 月初值 25.4；8 月由 14.2 修正为 15.9（9 月事件本身仍保留 14.2 初值） |
| 2025-02-07 | 2025-01 非农 | 14.3 | 17.5 | 25.6 | 30.7 | 1 月初值 14.3；12 月由 25.6 修正为 30.7 |

- 对“上期修正”展示：一次事件记录就够用（`previous` 原值 + `revised` 修正后值 + 差值）。
- 对“某期自己的历次修订”：WSCN 只保留一个修订对（通常对应上一期），且非农一次发布常修订前两个月；**要完整保留每期 revisions 列表，必须靠我们自己按期次快照或官方 vintage（ALFRED/FRED API）**。

**ADP 的特殊性**：WSCN 19 次事件 `revised` 全为空，`previous` 也停留在上期初值（例如 2026-11-04 发布 2026-10 初值 8.6、previous=9.0；2026-12-02 发布 2026-11 数据时 previous=8.6，而当前 `data/macro/us_adp.json` 的 2026-10 已是 6.7）。对照表：

| 期次 | WSCN 初值 | 当前 `us_adp.json`（修订后） | 差值 |
|---|---:|---:|---:|
| 2025-12 | 4.1 | 3.7 | -0.4 |
| 2026-01 | 2.2 | 1.1 | -1.1 |
| 2026-02 | 6.3 | 6.6 | +0.3 |
| 2026-03 | 6.2 | 6.1 | -0.1 |
| 2026-06 | 9.8 | 9.5 | -0.3 |
| 2026-08 | 3.8 | 3.6 | -0.2 |
| 2026-09 | 9.0 | 8.6 | -0.4 |
| 2026-10 | 8.6 | 6.7 | **-1.9** |

- 2026-04 的 ADP 在 WSCN 当天 `actual` 为空，但当前序列有 10.5；说明单日抓取会漏，必须有“当天重试 + 次日 17:00 兜底 + 后续回填”。
- ADP 官方 FAQ 也确认会用后续收到的客户薪资数据修订上月（来源：ADP 官网 FAQ），所以**ADP 的“初值 vs 修订值”是真实且会显著影响预期差判断的**，必须版本化。

### 2.6 历史与更新时点

- **WSCN 历史起点**：实测 `2010-01-01` 起有数据（当天 1 条，2010-01 整月 395 条），`2009-12` 返回 0 条，`2008-01` 返回 0 条。现有序列起点：`us_cpi` 2008-01、`us_nfp` 2008-01、`us_adp` 2010-02。因此 **2010-01 之前无一致预期可回补**（保持空即可，不要造数）。
- **发布时间**：`public_date` 精确到秒，与官方发布时间一致（美东 08:15/08:30/10:00 换算冬令时 21:15/21:30/23:00，夏令时提前 1 小时）。可直接作为事件的 `releaseAt`，不依赖硬编码日历。
- **未来事件**：日程可提前查到，但 consensus/previous 在 2026-12-17 查 2027-01-06/13 均为空；因此：
  - 做“已发布事件的预期差”不需要提前很久；
  - 做“发布前预告（即将公布，预期 X）”需要发布日当天轮询（或使用付费 FE 日历的 forward consensus）。
- **时区**：WSCN 返回 UTC epoch，直接 `new Date(sec*1000).toISOString()` 存储；前端显示按北京时间换算，避免 runner 本地时区影响。

---

## 3. 前值修正怎么处理

### 3.1 两类修订要分开

1. **日历口径的“上期修正”**：本次发布时，上一期原值被修正。WSCN 用 `previous`（原发布值）+ `revised`（修正后值）；Trading Economics 用 `Previous` + `Revised`；Helious history 返回 `previous` + `revised prior`。
2. **统计口径的历史值修订**：非农每月修订前两个月、每年 2 月年度基准修订；ADP 每月修订上月、年度按 QCEW 重算并改历史文件；CPI/PPI 的季节因子年度调整等。这类修订会改变**已经发布过的期次**，且可能超出“上一期”范围。

### 3.2 现有 schema 够不够

**不够。** 现有 `{t,v}` 只有一个值，无法表达：

- 同一期次的“初值 / 第 2 次修订 / 最新值”；
- 发布时的 consensus；
- 发布时的 prior（原值）和 prior revised（修正值）；
- 发布时间、来源、是否第一次发布/修订。

`upsertSeries()` 和 `mergeLatestMonthly()` 都会直接覆盖旧值；日志里的“（修订）”不是可查询的数据。需要新增事件层。

### 3.3 推荐模型：序列与事件分离

**保留现有序列语义不变**：`data/macro/<key>.json` 继续表示“当前官方最新修订值序列”，供折线图与现有全部消费者使用。

新增事件层（建议一指标一文件，路径 `data/macro/events/<key>.json`）：

```json
{
  "key": "us_cpi",
  "name": "美国CPI同比",
  "unit": "%",
  "decimals": 1,
  "source": "华尔街见闻财经日历（WSCN）",
  "generatedAt": "2026-12-17T02:00:00.000Z",
  "events": [
    {
      "period": "2026-11",
      "releaseAt": "2026-12-10T13:30:00.000Z",
      "actual": 3.7,
      "consensus": 3.7,
      "prior": null,
      "priorRevised": null,
      "surprise": 0,
      "actualLatest": 3.7,
      "revisions": [],
      "source": "wscn",
      "ticker": "US111017",
      "fetchedAt": "2026-12-10T15:35:00.000Z"
    }
  ]
}
```

字段语义：

| 字段 | 含义 | 来源 |
|---|---|---|
| `period` | 所属期 `YYYY-MM` | `observation_date` 取前 7 位 |
| `releaseAt` | 发布时间（UTC ISO） | `public_date` |
| `actual` | **首次发布值**（不可被后续修订覆盖） | 首次抓到的 `actual` |
| `consensus` | 发布时的一致预期 | `forecast` |
| `prior` | 发布时公布的上一期原值（原发布值） | `previous` |
| `priorRevised` | 上一期修正后值 | `revised`（空则不存/`null`） |
| `surprise` | `actual - consensus`（前端也可现算，存一份便于排序/筛选） | 计算 |
| `actualLatest` | 该期当前官方最新值 | 由现有序列同 period 值同步，或后续事件修订 |
| `revisions` | 该期 `actual` 的历次变化 `[{at, from, to, source}]` | 自建快照 diff / ALFRED |
| `ticker` | 源端指标码，用于排查与稳定映射 | WSCN |

补充说明：

- **“前值修正”在前端有两种呈现**：
  1. 本期发布行上：`prior` → `priorRevised`（例如“前值 14.2 → 修正 15.9”），数据直接来自事件字段；
  2. 某期自己的初值 vs 最新：`actual` vs `actualLatest`（例如 ADP 2026-10 初值 8.6 → 修正 6.7），由事件层 stored `actualLatest` 计算。
- **修订记录产生方式**：
  - 日历字段（WSCN/TE/Helious）能覆盖第 1 种；
  - 第 2 种建议在每次抓取/每日同步时，用现有序列的当前值对比事件里的 `actualLatest`：若变化，追加 `revisions.push({at: now, from, to})`，并更新 `actualLatest`；首次回补时，把当前序列值直接作为 `actualLatest`（用 `actual` 与 `actualLatest` 的差得到历史修订差）。
  - 若要求 NFP 两个月修订/年度基准修订的完整权威历史，再接 FRED/ALFRED API（免费 key）按 `realtime_start/realtime_end` 拉 vintages；不建议本阶段做，因为 WSCN 已能支撑“上期修正”展示。
- **ADP 的特别处理**：WSCN 的 `revised` 为空，所以 `priorRevised` 对 ADP 可能长期为 null；用“初值 `actual` vs 当前 `us_adp` 序列值”计算 `actualLatest`/`revisions` 即可展示“10 月初值 8.6，当前修订为 6.7”。注意 ADP 数据源每年重算历史时，`actualLatest` 可能整体变化，这些都是合法修订，不应触发质量告警。

### 3.4 `daily.json` 要不要改

**建议第一阶段不改。** 原因：

- `daily.json` 是给 AI/月度分析用的每日快照契约，400 天 × items 已经 ~46 KB；再塞事件和修订会膨胀，且 `mergeLatestMonthly` / `nearestMonthly` / 测试都以 `items` 为核心。
- 现有测试 `tests/macro-indicators.test.mjs:108-111` 明确守护 `MONTHLY_MACRO_KEYS` 与 `MACRO_SERIES` 的 `freq=M` 一一对应；把事件 key 塞进 `daily.json.items` 会破坏契约。
- 若以后 AI 需要事件，可直接读 `data/macro/events/`（或生成一份 `data/macro/events/index.json` 小索引），不必写进 400 天的 daily 快照。

---

## 4. 发布时点与 17:00 落库、质量门的关系

### 4.1 一天时间线（北京时间）

```text
09:30  中国 CPI / PPI（次月 9~10 日）、中国 PMI（月末）
10:00  中国城镇调查失业率（次月 15 日前后）
17:00~17:43  现有宏观日更（collect-macro-if-due）
20:15/21:15  ADP（夏/冬）
20:30/21:30  美国 CPI / PPI / 非农 / 失业率（夏/冬）
22:00/23:00  美国 ISM（夏/冬）
23:30~02:00  现有晚间补采（refresh-macro-late），可挂事件同步
次日 17:00   兜底
```

- 中国指标发布在 17:00 前，`collect-macro-if-due` 能拿；但 NBS `esData` 有入库延迟（上一份文档已记录 2026-11 数据 12-15 发布、12-16 接口仍为空），所以事件层仍要空值跳过 + 次日回补。
- 美国指标全部在 17:00 后发布，**当天 17:13 的日更一定拿不到**；现有 `refresh-macro-late` 的 23:30~02:00 窗口正好覆盖最晚的 ISM 23:00。
- 建议：**事件同步挂在 `refresh-macro-late.mjs` 末尾**（或新增同窗口的 `collect-macro-events.mjs`），每次跑：
  1. 拉最近 8 天窗口的 WSCN 事件（包含当天/刚发布的事件）；
  2. 过滤目标 ticker，upsert 到 `data/macro/events/<key>.json`；
  3. 用现有序列最新值更新 `actualLatest` 并记录 revisions；
  4. 内容无变化不写盘。
- 若想在前一晚看到“今晚将公布，预期 X”，需要在发布当天更早的轮次（例如 17:00 后或 20:30 前）也跑事件同步；WSCN 在 2026-12-17 查询 2~4 周后的未来事件预期为空，**发布当天是否已填充需上线前用真实发布日复测**。可用现有的 30 分钟触发，但建议给事件同步单独的时间门（避免全天打源）。

### 4.2 与现有质量门的关系

现有质量门面向“序列值”，事件层要新增独立的门，不能直接复用 `pointsFromItems` / `VALID_RANGE`：

| 门 | 现有 | 事件层建议 |
|---|---|---|
| 空值 | parser 跳过 `null/""` | `actual/consensus/previous/revised` 空字符串统一转 `null`，不写 0 |
| 单位 | 每个 fetcher 显式换算（非农千人→万、ADP 差分/10000） | WSCN 单位需按 ticker 白名单声明（ADP/NFP 已是万人；CPI/PPI/失业率 %；ISM 指数）；如遇单位变化直接跳过并告警 |
| 量级 | `VALID_RANGE`（序列值） | 事件值单独做范围校验；同时校验 `consensus`（不能拿序列护栏直接套，但仍要挡明显异常，例如 NFP consensus 9 万 vs 离谱值 9999 万） |
| 期间 | 所属期单调、同月可修订 | `observation_date` 必须是 `YYYY-MM-01`；所属期不得晚于发布月；允许比现有最新期次多 1 个月；不允许因为源抖动把已存在的期次改到更早/更晚 |
| 发布时间 | — | `releaseAt` 必须晚于 `period` 最后一天；存储 UTC，展示按北京时间 |
| 实际值一致性 | — | 事件 `actual` 只做事件字段，不覆盖官方序列；用官方序列同 period 值做交叉校验（允许按小数位容差，例如 PPI 5.7 vs 5.71），不一致只告警 |
| 初值不可变 | — | 首次写入的 `actual` 不可被后续抓取覆盖；后续变化只能追加到 `revisions` / 更新 `actualLatest` |
| 幂等 | 内容未变不写盘 | 按 `(key, period)` upsert；事件 JSON 相同则跳过写盘；不要写 `fetchedAt` 这类每次变化的字段导致 git churn（或写盘前剔除） |
| 失败重试 | 单条失败跳过、次日兜底 | 源失败不影响现有宏观采集；事件失败只记日志，不污染序列；下一轮/次日补 |

另外两个与 17:00 门禁直接相关的坑：

1. `collect-macro-if-due.mjs` 看到“今天已有记录”就退出（`:55-63`），所以**不能把事件采集只放在这个脚本里**，否则 17:13 写入后，晚上发布事件再也没有机会取。必须放在 `refresh-macro-late.mjs`，或让事件脚本有独立门禁。
2. 现有晚间补采只处理 `MONTHLY_MACRO_KEYS`（`src/macro-refresh.mjs:23-27`）；事件同步不要试图走 `mergeLatestMonthly()`，否则会把事件当普通月度值写进 `daily.json`，破坏现有契约和测试。可以复用它的“所属期比较”思路，但写入独立文件。

### 4.3 原有序列是否保留

- **保留**：现有序列继续由官方源（东财/FRED/NBS/ADP CSV）驱动，事件层只是补充“发布时的共识与修订”。
- 事件 `actual` 与序列值的小数位/口径可能不同（如 PPI 5.7 vs 5.71），因此前端“实际”应优先展示现有序列最新值，事件表里的“公布值”可标注源口径或统一到与序列相同的小数位后再比较。
- 对 ADP 修订：事件层记录初值，序列记录当前修订值，正好形成“初值 → 最新值”的修正展示，不会影响现有折线图。

---

## 5. 数据结构影响与改动面

### 5.1 是否要扩出“事件维度”

**是。** 建议新增以下文件（都不改现有主数据契约）：

```text
data/macro/events/us_cpi.json
data/macro/events/us_ppi.json
data/macro/events/us_ism.json
data/macro/events/us_nfp.json
data/macro/events/us_unemployment.json
data/macro/events/us_adp.json
data/macro/events/cn_cpi.json
data/macro/events/cn_ppi.json
data/macro/events/cn_pmi.json
data/macro/events/cn_unemployment.json
data/macro/events/index.json       （可选：最近一次事件的摘要，供列表卡快速读取）
```

（`cn_*` 是否本期一起做取决于是否接受中国 forecast 覆盖不足；可以先只做美国 6 项，再补中国。）

`data/macro/events/index.json` 示例（可选，体积很小）：

```json
{
  "generatedAt": "2026-12-17T02:00:00.000Z",
  "items": [
    {
      "key": "us_cpi",
      "latestEvent": {
        "period": "2026-11",
        "releaseAt": "2026-12-10T13:30:00.000Z",
        "actual": 3.7,
        "consensus": 3.7,
        "prior": null,
        "priorRevised": null,
        "surprise": 0,
        "actualLatest": 3.7,
        "revised": false
      }
    }
  ]
}
```

### 5.2 改动面清单

| 文件 | 改动 | 量级 |
|---|---|---|
| `src/macro-events.mjs`（新增，纯函数） | ticker 映射、解析 WSCN item、单位/空值/期间校验、事件 upsert、修订 diff、生成 events index、写盘/幂等 | 中，约 200~300 行 |
| `src/portfolio.mjs` | 新增 WSCN 周窗口 fetch + 目标 ticker 过滤；或放到独立模块；复用现有 `num`/`monthKey` 风格但**不要改动现有 20 项 fetcher** | 小~中，约 80~150 行 |
| `scripts/backfill-macro-events.mjs`（新增） | 2010-01 起按 7~8 天窗口回补；`--only`、`--dry-run`、`--from/--to`；支持失败重试与过滤 | 中，约 100~180 行 |
| `scripts/refresh-macro-late.mjs` | 晚间补采末尾调用事件同步（拉最近窗口、upsert、更新 `actualLatest`/revisions），失败不影响现有月度同步 | 小，约 30~60 行 |
| `src/macro-refresh.mjs`（可选） | 不改合并规则；如需把现有“同月修订”也记入事件层，可在同月值变化时吐出 `{key, period, from, to}` | 小，约 10~20 行 |
| `.github/workflows/snapshot.yml` | path filter 加新脚本（若事件同步独立脚本）；无需新增 cron | 极小，1~2 行 |
| `data/macro/events/*.json` | 10 个指标的事件文件 + 可选 index | 数据新增，约 0.3~0.6 MB 文本（gzip 后几十 KB） |
| `assets/macro.js` | 新增加载 events index / 单指标事件文件（与 series 同样的懒加载） | 小，约 30~60 行 |
| `assets/app.js` | 卡片加“预期/预期差/修正”行；弹窗加事件表（最近 N 期）；不改现有折线绘制逻辑 | 中，约 100~180 行 |
| `assets/style.css` | 卡片新增行、事件表、超预期/不及预期/修正徽标样式 | 小，约 30~60 行 |
| `tests/macro-events.test.mjs`（新增） | 解析（空值/单位/期间）、初值不可变、修订 diff、幂等/护栏、ticker 映射完整性 | 中，约 120~200 行 |
| 现有测试 | 若事件层独立文件，现有 `macro-series` / `macro-indicators` / `macro-refresh` 测试无需改动；可加一条“事件 key 必须是 MACRO_SERIES 子集” | 极小 |

**结论：不需要改 `MACRO_SERIES`、不需要新增 `bars` 字段、不需要改 `daily.json`、不需要改 `macro-chart.js` 的绘图内核。** 新事件层与现有序列是并行的第二层数据；改动的核心是新增 fetcher/存储/前端展示。

### 5.3 体积与请求量

- 按每个指标每年约 12 条事件、2010~2026 共 ~200 条 × 10 个指标 ≈ 2,000 条事件；每条 ~200~300 B，合计约 **0.4~0.6 MB 文本**，压缩后约几十 KB，远小于现有 `data/macro` 的 1.26 MB 量级。
- 回补：2010-01 ~ 2026-12 约 17 年 ≈ 775 个 8 天窗口请求；按本次实测速度（单次 0.1~1.0s）和 60ms 节流，可在一轮脚本内完成；不要每个指标单独请求（会放大 10 倍）。
- 日常：晚间补采在窗口内每 30 分钟一次，每次 1 个 WSCN 请求（8 天窗口），几乎可忽略；注意过滤后再写盘，避免把无关国家的几千条事件存入仓库。

---

## 6. 前端展示改动量

### 6.1 推荐展示

**列表卡**（`assets/app.js` 的 `macroCard`）：

- 在“最新值 + 较上期变化”下方增加一行紧凑的“事件行”，仅当 `events/index.json` 中有该指标且存在最近事件时显示：
  - `预期 3.7% · 预期差 0.0`（或 `预期 3.7 · 实际 3.7 · 符合预期`）；
  - `高于预期 +0.2` / `低于预期 -0.4`；
  - 若 `priorRevised != null && priorRevised != prior`：显示 `前值 8.6 → 修正 6.7`（或 `前值修正 +0.3`）；
  - 若 `actual != actualLatest`：显示 `初值 8.6 → 现值 6.7`（ADP 适用）。
- 卡片本身是 `<button class="macro-card">`，现有高度由 5 行构成；加 1 行即可，不需要重排网格；移动端 CSS 允许换行即可。
- 颜色：沿用唯一样式令牌 `--up`（红）/`--down`（绿）/`--ink-faint`；注意“超预期”是“实际 > 预期”，对增长/通胀指标的经济含义不同，**不要在文案里写“利好/利空”**，只写“高于预期/低于预期/符合预期”。

**详情弹窗**（点卡片后）：

- 现有弹窗已有 `#mmName / #mmValue / #mmAsOf / #mmNote / 区间 chips / 图`；在 `#mmNote` 上方或下方加一个“近期发布”小表：
  - 列：所属期、发布时间、公布值、预期、预期差、前值（修正后）；
  - 最近 6~12 期即可，历史完整表可折叠或后续再加；
  - 修订用 `revisions`/`priorRevised` 标记（例如 `14.2 → 15.9`）。
- 不改 `assets/macro-chart.js` 的十字线/缩放逻辑；事件表是 DOM，不是 Canvas，避免影响现有交互测试。

**可选**：

- 未来发布日程（`data/macro/calendar.json`）可在宏观页顶部显示“下一次美国 CPI：2027-01-13 21:30（北京）”，但 WSCN 未来事件的 forecast 目前为空；需要发布日当天轮询或选择带 forward consensus 的付费源后再做。

### 6.2 前端改动量评估

- 新增：`loadEventsIndex()` / `loadEvents(key)`（可放在 `assets/macro.js`，与 series 相同的 10 分钟缓存）约 30~60 行。
- 卡片事件行：`macroCard()` 中加 1 个 DOM 节点 + 格式化函数（`fmtSurprise`/`fmtRevision`），约 30~50 行。
- 弹窗事件表：`openMacro`/`loadMacroSeries` 后渲染，约 60~100 行 HTML/JS；`style.css` 约 30~60 行。
- 现有 `tests/macro-chart-interaction.test.mjs` 若只测 Canvas/交互，不受影响；若断言卡片 DOM 文本，需要同步更新。建议新增前端纯函数单测（如 `tests/macro-events.test.mjs` 或在现有测试补）。
- **总体前端改动属“小到中等”**：不改架构、不引图表库、不改变首屏请求数（`events/index.json` 仅几 KB，单指标事件文件点开才取）。

---

## 7. 主要风险与待决策项

| # | 风险/决策 | 证据 | 影响 | 建议 |
|---|---|---|---|---|
| 1 | **WSCN 非官方接口与再分发授权** | 本机可直连、无 key；但无公开 SLA/授权声明；站点是公开 GitHub Pages | 若被限制/改字段，或条款不允许公开再分发，功能会断或不合规 | 原型阶段可用 WSCN；上线前确认条款，或改用 Finance Calendar Build（$9.99/月，明确 customer-facing） / Helious Ultimate（$99/月，商业使用、再分发另签） / TE Enterprise |
| 2 | **中国指标预期覆盖不足** | 2025~2026 抽样：中国 CPI/PPI forecast 2/19、失业率 1/20 | 中国卡片可能经常展示不了“预期” | 本期先做美国 6 项；中国另找源或只展示“无预期” |
| 3 | **历史只到 2010-01** | WSCN 2009-12/2008 返回 0 条；现有 `us_cpi` / `us_nfp` 从 2008-01 起 | 2008~2009 无预期/修订数据 | 事件层从 2010-01 起，早于该日期留空；不要插值 |
| 4 | **ADP `revised` 恒为空** | 19 次事件 revised=0/19；但初值与当前序列差值最多 -1.9 万 | 无法只靠 `revised` 字段显示 ADP 前值修正 | 用 `actual`（初值）vs 当前 `us_adp` 序列值计算 `actualLatest`/`revisions`；每日/每次补采更新 |
| 5 | **未来事件预期为空** | 2026-12-17 查 2027-01-06 ADP、2027-01-13 CPI，`forecast/previous` 均空 | 不能提前几周做“预期预告”；发布前卡片可能暂时没有预期 | 发布日当天多轮询（17:00 后 + 23:30 后）；或使用付费 forward consensus；上线前用真实发布日复测 |
| 6 | **WSCN 2026-04 ADP actual 为空** | 2026-04 事件 actual=""，当前序列 10.5 | 单日抓取会漏事件 | 当晚多轮重试 + 次日 17:00 兜底 + 回补最近 7~14 天窗口 |
| 7 | **单位/小数位不一致** | WSCN PPI 5.7 vs 现有 FRED 5.71；WSCN 非农/ADP 已是万人 | 预期差精度或“实际值”口径不一致 | 事件层按指标配置 decimals；展示以官方序列值为主、事件表标明源口径；不要用 WSCN actual 覆盖序列 |
| 8 | **非农两个月修订/年度基准修订** | WSCN 每次只给一个 previous/revised 对；ALFRED 有完整 vintage | 完整 revision 历史缺失 | 基础展示够用；如需完整修订链，接 FRED API（免费 key）的 `realtime_*`/`vintage_dates` 做核对/补全 |
| 9 | **幂等/体积/churn** | 事件文件若写 `fetchedAt` 每次都变，会让 git 反复提交 | 仓库 churn | 写盘前剔除时间戳或内容比对（沿用 `writeJSONIfChanged` 思路）；`fetchedAt` 仅在新增/修订时更新 |
| 10 | **17:00 门禁跳过** | `collect-macro-if-due` 当天已有记录即退出 | 事件若只挂在 17:13 就永远拿不到晚间发布 | 事件同步挂 `refresh-macro-late.mjs` 或独立门禁；不要塞进 `MONTHLY_MACRO_KEYS` / `daily.json.items` |

### 待确认问题

1. **站点定位/授权**：本站是否对外公开、是否有商业化计划？这决定能否用 WSCN/百度免费源，还是必须购买 Finance Calendar/Helious/TE 的再分发/商业授权。上一份文档已确认 ADP 按“无商业化计划、内部使用”接入；一致预期来源需要同样确认。
2. **范围**：只做美国 CPI + ADP，还是覆盖美国 6 项（CPI/PPI/ISM/非农/失业率/ADP）？中国 4 项是否要做（WSCN 预期覆盖弱，需另评估）？
3. **历史起点**：接受事件层 2010-01 起（2008~2009 留空），还是要用付费源补到 2008？
4. **修订完整度**：只需“上期修正 + 当前初值/最新值”，还是需要每期完整 revisions 时间线（后者需 ALFRED 或自建快照）？
5. **前端呈现**：列表卡只显示一行“预期/预期差”，还是同时显示“前值修正”徽标？弹窗是否要完整事件表？

---

## 8. 建议实施顺序（供后续排期）

1. **先确认源与授权**（WSCN 试用 vs Finance Calendar/Helious 采购）。
2. **先落事件层纯函数 + 测试**：`src/macro-events.mjs` + `tests/macro-events.test.mjs`；用 2026-11 样本和 2024-09~10 非农修订样本锁住解析、单位、空值、初值不可变、修订 diff、期间校验。
3. **接 WSCN fetcher + backfill 脚本**：先 `--dry-run`，再回补 2010-01 至今的目标 ticker；核对每份 `events/<key>.json` 的期次、条数、首尾、修订样例（非农 2024-09/10、ADP 2026-10）。
4. **挂到晚间补采**：`refresh-macro-late.mjs` 末尾做事件 upsert + `actualLatest`/revisions 更新；核验 23:30 窗口内的一轮 dry-run；确认不写 `daily.json`、不改变现有测试。
5. **前端展示**：先做 `events/index.json` + 卡片“预期差”行，再做弹窗事件表与修订标记；补 CSS 与前端单测。
6. **上线前实测**：选一个真实美国 CPI/ADP 发布日，验证 17:00/21:30/23:30 各轮次的 `forecast/actual/revised` 到达时间、以及次日 17:00 兜底。
7. **文档与数字**：若新增文件影响首页/README 统计，跑现有 `scripts/doc-numbers.mjs`；本调研阶段不改任何代码与数字。

---

## 9. 一句话总结

**一致预期和前值修正在技术上可行：用免费 WSCN 日历即可覆盖美国 CPI/ADP/非农/失业率/PPI/ISM 的 `actual/forecast/previous/revised`（历史 2010-01 起），但现有 `{t,v}` 序列无法存版本，需要新增独立的 `data/macro/events/` 事件层；发布时点由现有 23:30 晚间补采覆盖，17:00 日常采集保持不变；前端改动集中在卡片一行预期差和弹窗事件表，折线图内核与现有 20 项序列契约都不动。上线前必须先确认免费源的公开再分发授权，并为 ADP 单独用“初值 vs 当前序列”补修订记录。**

---

## 附录 A：本轮实测记录（2026-12-17）

| 探测 | 结果 |
|---|---|
| WSCN `macrodatas` 2026-12-10（美国 CPI） | HTTP 200；36,426 B；`US111017` actual=3.7 forecast=3.7 previous="" revised=""，`public_date`=2026-12-10T13:30Z |
| WSCN 2026-12-02（ADP） | HTTP 200；`US121065` actual=7.6 forecast=8 previous=8.6 revised=""，`public_date`=2026-12-02T13:15Z |
| WSCN 2026-12-04（非农/失业率） | HTTP 200；`US121058` -0.6/9/16.5/""；`US121050` 4/4.1/4.1/"" |
| WSCN 2026-12-15（PPI） | HTTP 200；`US111042` 5.7/5.9/6.5/"" |
| WSCN 2026-12-01（ISM） | HTTP 200；`US151132` 55.4/55 |
| WSCN 2026-12-09（中国 CPI/PPI） | HTTP 200；`CN111275` 0.6/0.6/0.7；`CN111291` 5.3/5.2/5.7 |
| WSCN 2026-12-15（中国失业率） | HTTP 200；`CN121479` 5.1/""/5.1 |
| WSCN 2024-09-06 / 2024-10-04 / 2025-02-07 非农 | `previous/revised` 分别 11.4/8.9、14.2/15.9、25.6/30.7；旧事件 actual 保留初值 |
| WSCN 历史边界 | 2010-01-01 起有数据（1 条；2010-01 共 395 条）；2009-12/2008-01/2005-01 均 0 条 |
| WSCN 窗口限制 | 7 天（2026-12-01~08）193 条、8 天（~09）234 条均 OK；整年范围返回“只能筛选一周内的财经日历数据” |
| WSCN 覆盖扫描 | 2025-01-01~2026-12-17，90 个 8 天窗口，items JSON 合计 9,737,415 B；覆盖/修订统计见 §2.4 |
| WSCN 未来事件 | 2027-01-06 ADP、2027-01-13 CPI 可查到日程，但 forecast/previous/actual 为空 |
| 百度日历 | 2026-12-10 CPI/2026-12-02 ADP 可查；2024-09-06 可查；2023-06 可查；2022-06/2021-06 返回 0 条；只有 `formerVal`，无独立 revised；存在月份标注错位 |
| 东财 USANEW `columns=ALL` | 字段只有 COUNTRY/INDICATOR_ID/INDICATOR_NAME/REPORT_DATE_CH/REPORT_DATE/PUBLISH_DATE/VALUE/PRE_VALUE；无预期字段；猜 PREDICT/EXPECT/FORECAST 报字段不存在 |
| Trading Economics | guest key 返回 410（guest 已停用）；定价页 Standard $199/月、Professional $399/月，试用 $49/一周；文档确认有 Forecast/TEForecast/Revised |
| Finance Calendar | 公开定价：Starter $4.99/月（1 年、个人/内部）、Build $9.99/月（10 年、允许 customer-facing）、Scale $29/月（20 年、全量下载） |
| Helious | keyless `/v1/calendar` HTTP 200；history 无 key 仅 1 天；Starter $14.99（12 个月）、Pro $39.99（24 个月）、Ultimate $99（10 年、商业使用） |
| Forex Factory | `ff_calendar_thisweek.json` HTTP 200，17,769 B，仅本周 |
| FRED / ALFRED | FRED CSV 200（`CPIAUCSL`、`PAYEMS` 均可直取）；`fredgraph.csv` 的 `vintage_date` 参数未生效（返回全历史）；ALFRED `downloaddata` 页面含 vintage 日期选择；FRED API 文档确认 `realtime_start/realtime_end/vintage_dates`；FRED 有 ADP 周度水平值 `ADPWNUSNERSA`（2010-01 起，周频） |

## 附录 B：复现用端点/参数

### B.1 WSCN 宏观日历

```text
GET https://api-one-wscn.awtmt.com/apiv1/finance/macrodatas?start=<unix>&end=<unix>

# 例：北京时间 2026-12-10 全天（UTC+8）
start = Date.parse('2026-12-10T00:00:00+08:00') / 1000
end   = start + 86400
```

- 窗口最多约 8 天；回补按 7 天切片。
- 目标 ticker 映射见 §2.3；`observation_date` 取 `YYYY-MM` 作为 `period`；`public_date` 转 ISO 作为 `releaseAt`。
- 空字符串必须转 `null`，不能当 0。

### B.2 百度股市通日历（仅备选）

```text
GET https://finance.pae.baidu.com/sapi/v1/financecalendar
  ?start_date=2026-12-10&end_date=2026-12-10&pn=0&rn=100&cate=economic_data&finClientType=pc
Headers:
  accept: application/vnd.finance-web.v1+json
  origin: https://finance.baidu.com
  referer: https://finance.baidu.com/
```

- 字段：`pubVal` / `indicateVal` / `formerVal`；无独立 revised；历史约 2023-06 起；存在指标名/月份噪音。

### B.3 东财美国指标（现有实际值主源，无预期）

```text
https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMICVALUE_USANEW
  &columns=ALL&filter=(INDICATOR_ID="EMG00000733")&pageNumber=1&pageSize=2
  &sortColumns=REPORT_DATE&sortTypes=-1&source=WEB&client=WEB
```

- `ALL` 返回字段已核对，无 consensus/forecast/revised 字段；不要在这条线上找预期。

### B.4 FRED / ALFRED（修订核对）

```text
# FRED API（需免费注册的 api_key）
https://api.stlouisfed.org/fred/series/observations?series_id=PAYEMS
  &api_key=<key>&file_type=json&realtime_start=2026-12-05&realtime_end=2026-12-05

# ALFRED 网页（本次实测 200，页面含 vintage 日期选择）
https://alfred.stlouisfed.org/series/downloaddata?seid=PAYEMS
```

- 现阶段不是必需；若后续要非农两个月修订/ADP 完整修订链，再用 ALFRED/FRED API 补全。

## 附录 C：参考链接

- Trading Economics API 定价：<https://tradingeconomics.com/api/pricing.aspx>
- Trading Economics 日历文档：<https://docs.tradingeconomics.com/economic_calendar/snapshot/>
- Finance Calendar 定价：<https://www.financecalendar.com/pricing/>
- Finance Calendar 覆盖与历史：<https://www.financecalendar.com/api/coverage/>
- Helious Economic Calendar API：<https://helious.io/developers/economic-calendar-api/>
- Financial Modeling Prep 定价：<https://site.financialmodelingprep.com/pricing-plans>
- Finnhub 定价：<https://finnhub.io/pricing>
- FRED Series Observations API 文档：<https://fred.stlouisfed.org/docs/api/fred/series_observations.html>
- ADP National Employment Report FAQ（修订口径）：<https://www.adpemploymentreport.com/>
- 上一份宏观指标可行性文档：`docs/macro-key-indicators-feasibility.md`
