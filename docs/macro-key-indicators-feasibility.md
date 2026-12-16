# 宏观关键指标接入可行性调研

> 调研时间：2026-12-16 16:00 初稿，16:30 复核；17:00 前后完成实现与回补（北京时间）
> 代码基线：调研时 macro-news **3.14.0**（本机 HEAD `5a5f3b8eb`）；实现与回补结果见 §0.2。
> 范围：数据源、历史长度、口径、发布时点、存储与时序；原调研结论保留，落地状态集中在 §0.2。
> 结论口径：所有“实测”均指 2026-12-16 在本机或 OpenCode webfetch 对源端发起的真实请求；未实测的格子明确写“待复测/未核实”，不臆造。
> 复核新增：东财美国序列的缺月、BLS 停摆对 CPI/失业率的影响、FRED `PPIFID`/`PPIFIS` 可达性、ADP CSV 路径变化与 license 限制。

---

## 0. 结论摘要

**总体可行，不需要改 schema。**

- 已有：中国 CPI 同比（`cpi`）、中国制造业 PMI（`pmi`），均为 2008-01 ~ 2026-11、227 个月、月频。
- 本次要补的 8 个指标中：
  - **5 个可直接复用东财数据中心现有通道**（中国 PPI、美国 CPI、美国 ISM、美国非农、美国失业率）；
  - **美国 PPI**走 FRED `PPIFID` 同比（东财只有环比/核心同比，BLS 直连 403）；
  - **中国城镇调查失业率**走国家统计局新版 `esData` 接口；
  - **ADP**走 ADP 官网 `ner_production.json` → `line_national.json` → `data.csvURL`（ZIP 可选，不必解压）。
- **两个原待决策项已拍板**：① 美国 PPI 用 FRED `PPIFID` 同比（final demand，非季调，2009-11 起）；② ADP 按「无商业化计划、内部使用」接入，若后续对外商业化需重新评估授权。
- **主要成本不在 schema，而在 8 个 fetcher/backfill + 美国数据晚于 17:00 落库的时序处理。**
- 存储影响很小：8 份新序列合计约 **85~90 KB**（未压缩文本），`index.json` 约 +3.6 KB；`daily.json` 最坏（400 天完整回补）约 +0.65 MB，gzip 后约 +20 KB 量级。
- 时序影响很大：美国数据在北京时间 **20:15~23:00** 发布，晚于现有 17:00 后的宏观日更；不改造时，美国指标会滞后到**下一个交易日 17:13**（周五发布则等到周一），建议增加“当晚 23:30 后补采一次”的轻量方案。

### 0.1 可行性分级

| 指标 | 主源 | 可行性 | 主要风险 |
|---|---|---|---|
| 中国 PPI 同比 | 东财 `RPT_ECONOMY_PPI` | ✅ 高 | 几乎没有；251 个月连续，与 CPI/PMI 同一套通道 |
| 中国城镇调查失业率 | 统计局新版 `esData` | ⚠️ 中 | 新版接口可用，但发布后入库有滞后；接口 ID/字段可能变 |
| 美国 CPI 同比 | 东财 `RPT_ECONOMICVALUE_USANEW` | ⚠️ 中 | 2025-10 缺月、2026-10 无同比（BLS 停摆后遗症）；发布晚于 17:00 |
| 美国 PPI | 东财（环比）或 FRED/BLS（同比） | ⚠️ 中 | **东财没有 headline 同比**；2008-09 缺月；BLS 本机 403，FRED 已实测 |
| 美国 ISM 制造业 PMI | 东财 `RPT_ECONOMICVALUE_USANEW` | ✅ 高 | 2026-06 源端空值；发布晚于 17:00 |
| 美国非农 | 东财 `RPT_ECONOMICVALUE_USANEW` | ✅ 高 | **单位陷阱**（千人 → 万）；修订值覆盖初值 |
| 美国失业率 | 东财 `RPT_ECONOMICVALUE_USANEW` | ⚠️ 中 | 2025-10 缺月（家庭调查未采集）；与非农同一报告，建议一起接 |
| ADP 小非农 | ADP 官网 JSON/CSV | ⚠️ 中（法务） | **license 禁止未经同意的商业使用**；JSON 字段结构会变 |

### 0.2 实施状态（2026-12-16 17:00 前后）

**已完成并落盘。**

- 代码：8 个 fetcher 与纯解析函数（`src/portfolio.mjs`）、`MACRO_SERIES`/`VALID_RANGE`（`src/macro-series.mjs`）、`MONTHLY_MACRO_KEYS`/`mergeLatestMonthly`（`src/macro-refresh.mjs`）、回补 loader（`scripts/backfill-macro-series.mjs`）、月度 key（`scripts/backfill-macro.mjs`）、P1 晚间补采（`scripts/refresh-macro-late.mjs` + `snapshot.yml`）、测试（`tests/macro-indicators.test.mjs`）。
- 本机实测：`fetchMacroIndicators()` **20/20 成功**；`collect-macro-if-due.mjs --force --dry-run` 20/20。
- 已实际回补（先 `--dry-run` 后落盘）：

| key | bars | 范围 | 最新 |
|---|---:|---|---|
| `cn_ppi` | 251 | 2006-01 ~ 2026-11 | 5.3% |
| `cn_unemployment` | 106 | 2018-01 ~ 2026-10 | 5.1% |
| `us_cpi` | 225 | 2008-01 ~ 2026-11 | 3.7% |
| `us_ppi` | 193 | 2010-11 ~ 2026-11 | 5.71% |
| `us_ism` | 226 | 2008-01 ~ 2026-11 | 55.4 |
| `us_nfp` | 227 | 2008-01 ~ 2026-11 | -0.6 万 |
| `us_unemployment` | 226 | 2008-01 ~ 2026-11 | 4.0% |
| `us_adp` | 202 | 2010-02 ~ 2026-11 | +7.6 万 |

- 口径提醒：`us_ppi` 是 FRED 同比（不是东财环比）；`us_adp` 是 CSV 水平值差分（2026-11 = 133,028,000 - 132,952,000 = +76,000）；`us_nfp` 已由千人换算为万。
- `daily.json` 最新记录已补入 8 个新 items（`cn_unemployment` 因 NBS 2026-11 未落值，所属期仍是 2026-10）。
- 未验证/上线后观察：FRED 在本机 Node 直连可成功但曾出现超时（Code Mode/curl），GitHub Actions 出口未复测；NBS/ADP 的 Actions 出口同样未复测（本机均可达）；NBS 2026-11 在 12-16 16:37 仍未落值；ADP 授权按内部使用口径处理。

---

## 1. 现状基线（3.14.0 实测）

### 1.1 已有指标与文件

| key | 指标 | 历史 | 频率 | 口径 | 文件大小 |
|---|---|---|---|---|---|
| `cpi` | 中国 CPI 同比 | 227 个月，2008-01 ~ 2026-11 | 月 | 全国居民消费价格同比，% | `data/macro/cpi.json` 11,732 B |
| `pmi` | 中国制造业 PMI | 227 个月，2008-01 ~ 2026-11 | 月 | 制造业采购经理指数，指数点 | `data/macro/pmi.json` 11,738 B |

- `data/macro/index.json`：12 项，5,395 B。
- `data/macro/daily.json`：42 条记录（2026-10-19 ~ 2026-12-15），225 个 item，46,138 B；平均约 205 B/item。
- 现有宏观卡片：12 个指标 + 1 张联邦基金利率 = **13 张**；补 8 个后为 **20 + 1 = 21 张**。
- 现有 `MACRO_SERIES` 的 schema（`key/name/unit/freq/decimals/source/topic` + `bars:[{t,v}]`）**不需要新增字段**；`daily.json` 的 item（`key/name/value/unit/source/note`）也不需要新增字段。

### 1.2 现有更新链路（与本次时序直接相关）

- `snapshot.yml` 每 30 分钟跑一次；Cloudflare Worker 在 `:13/:43` 触发，GitHub 兜底在 `:03/:33`。
- `scripts/collect-macro-if-due.mjs` 的门禁：
  1. 先跑 `backfill-macro.mjs --days 14` 补历史缺口；
  2. 周末跳过；
  3. 北京时间 < 17:00 跳过（中债曲线未发布）；
  4. 当天 `daily.json` 已有记录则跳过。
- 因此正常工作日会在 **17:00~17:43** 之间写入当天第一条宏观记录；之后每轮都是 no-op。
- `scripts/backfill-macro.mjs` 的“最新一条补新”只处理 `DAILY_MACRO_KEYS`：
  `cn1y/cn5y/cn10y/cn30y/us2y/us5y/us10y/us30y/margin`。
  **月度项（社融/CPI/PMI）明确不参与补新**（见 `src/macro-refresh.mjs` 注释）。
- 前端 `assets/macro.js` 缓存 10 分钟；`index.json` 与单序列文件分开加载。

### 1.3 为什么“不需要改 schema”

- `src/macro-series.mjs` 的 `MACRO_SERIES` 是加法式的：新增 8 个条目后，`buildMacroIndex()` 会自动生成 20 项；没有数据的项 `latest:null`，前端显示“暂无数据”。
- `assets/app.js` 的 `renderMacroList()` 直接遍历 `index.items`；`MACRO_CURVE_RE = /^(cn|us)\d+y$/` 不会把 `cn_ppi`、`us_cpi` 误分到国债专区。
- 月频指标自动显示“月”，不会出现日/周/月/年聚合按钮（`macroCanAggregate` 只对 `freq === 'D'` 开放）。
- 所以 schema、文件结构、前端数据契约都不变；只是 key 变多、`index.json` 变长。

---

## 2. 指标总表（截至 2026-12-16 实测）

> 说明：美国指标的“行数”是东财接口返回的行数，“有值月”是去掉缺行和 null 后的实际点数；两者不能混写。本轮已逐条核对连续性，缺月单列在 §2.2。

| 建议 key | 指标 | 主源 / 接口 | 历史（实测） | 频率 | 口径 / 单位 | 发布时点（北京时间） | 与 17:00 门禁 | 估算文件 |
|---|---|---|---|---|---|---|---|---|
| `cn_ppi` | 中国 PPI 同比 | 东财 `RPT_ECONOMY_PPI`，字段 `BASE_SAME` | 251 个月，2006-01 ~ 2026-11，连续；最新 5.3% | 月 | 工业生产者出厂价格同比，% | 次月 9~10 日约 09:30（2026-11 数据 12-09 发布） | 之前 | ~13.0 KB |
| `cn_unemployment` | 中国城镇调查失业率 | 统计局新版 `esData`，全国指标 ID `3888eac6...` | 2018-01 ~ 2026-12 共 108 行；106 个有值（2018-01 ~ 2026-10）；2026-11 已发布 5.1% 但接口仍为空 | 月 | 全国城镇调查失业率，%（不是城镇登记失业率） | 次月 15 日前后 10:00（2026-11 数据 12-15 发布） | 之前，但接口可能滞后 | ~5.5 KB |
| `us_cpi` | 美国 CPI 同比 | 东财 `RPT_ECONOMICVALUE_USANEW`，`EMG00000733` | 227 行，2008-01 ~ 2026-12；缺 2025-10；2026-10=null；225 个有值；最新 2026-11 = 3.7% | 月 | CPI-U 同比，非季调，% | BLS 08:30 ET = 21:30（冬）/ 20:30（夏） | 之后 | ~11.6 KB |
| `us_ppi` | 美国 PPI | 东财 `EMG00177897`（环比）；或 FRED `PPIFID`（同比） | 东财 227 行，2008-01 ~ 2026-12，缺 2008-09，226 个有值；FRED `PPIFID` 205 个月（2009-11 ~ 2026-11） | 月 | 东财：PPI 环比，季调，%；FRED：final demand 同比，非季调，% | BLS 08:30 ET = 21:30/20:30（2026-11 数据 12-15） | 之后 | ~11.7 KB（FRED ~10.6 KB） |
| `us_ism` | 美国 ISM 制造业 PMI | 东财 `RPT_ECONOMICVALUE_USANEW`，`EMG00002790` | 228 行，2008-01 ~ 2026-12；2026-06=null、2026-12 待发布；226 个有值；最新 2026-11 = 55.4 | 月 | ISM 制造业 PMI，季调，指数点（50 为荣枯线） | 每月第一个工作日 10:00 ET = 23:00（冬）/ 22:00（夏）；1 月例外 | 之后 | ~11.7 KB |
| `us_nfp` | 美国新增非农 | 东财 `RPT_ECONOMICVALUE_USANEW`，`EMG00152118` | 228 行，2008-01 ~ 2026-12，连续；2026-12 待发布；227 个有值；最新 2026-11 = -6（千人） | 月 | 非农就业人数月增，季调，**原始千人**；页面折“万” | 通常第一个周五 08:30 ET = 21:30/20:30（2026-11 数据 12-04） | 之后 | ~11.7 KB |
| `us_unemployment` | 美国失业率 | 东财 `RPT_ECONOMICVALUE_USANEW`，`EMG00001039` | 227 行，2008-01 ~ 2026-12；缺 2025-10；2026-12 待发布；226 个有值；最新 2026-11 = 4.0% | 月 | U-3 失业率，季调，% | 与非农同一份 Employment Situation，08:30 ET | 之后 | ~11.7 KB |
| `us_adp` | 美国 ADP 就业 | ADP `ner_production.json` → `line_national.json` → `data.csvURL` | 203 个月，2010-01 ~ 2026-11，连续；最新 +76,000（+7.6 万） | 月 | 私营部门就业月增，季调；由 `NER_SA` 月度差分 | 08:15 ET = 21:15（冬）/ 20:15（夏）；日期不固定（2026-11 数据 12-02） | 之后 | ~10.5 KB |

### 2.1 历史长度差异

- 中国 PPI 比现有 CPI/PMI 多两年（2006-01 起），251 个月连续，不是数据错误；图表默认“5 年”不受影响，切“全部”会看到更早的起点。
- 美国 CPI/PPI/ISM/非农/失业率统一从 2008-01 起（东财口径），但**不是每个月都有值**：CPI/失业率缺 2025-10，PPI 缺 2008-09，ISM 缺 2026-06；详见 §2.2。
- ADP 从 2010-01 起，203 个月连续；中国城镇调查失业率从 2018-01 起，106 个有值月。
- 若要做跨国“同窗口”对比，共同起点是 **2018-01**（中国失业率）或 **2010-01**（ADP）；不需要在存储上对齐。

### 2.2 源端缺口（已确认，不能靠插值解决）

| 指标 | 缺口 | 证据 / 原因 | 处理建议 |
|---|---|---|---|
| `us_cpi` | 2025-10 缺行 | BLS 因 2025 年联邦政府停摆未采集 10 月价格数据，未发布该月 CPI | 跳过；不要补 |
| `us_cpi` | 2026-10 `VALUE=null` | BLS 明确不发布 2026-10 的 12 个月同比（2025-10 基期缺失） | 跳过；不要用 `PRE_VALUE` 代替 |
| `us_unemployment` | 2025-10 缺行 | 家庭调查（CPS）10 月未采集，BLS 没有失业率估计 | 跳过；不要补 |
| `us_ppi` | 2008-09 缺行 | 东财该月没有返回；原因未核实 | 若必须连续，用 FRED/BLS 补 2008-09；否则接受 |
| `us_ism` | 2026-06 `VALUE=null` | 东财该月为空；原因未核实 | 先跳过；如需连续，向 ISM 官方/另一源核对 |
| `cn_unemployment` | 2026-11 空 | NBS 发布会已公布 5.1%，但 `esData` 未落值 | 等待后续轮次；不要写 0 |

- 这些缺口在 `bars` 里表现为“少一个点”；现有折线会跨缺口直连，视觉上像连续。若不能接受，需要前端断点或标注，属于前端改动，不是 schema 改动。
- **不要把 `PRE_VALUE` 当作缺月值**：它可能是更早一个月的值（例如 2026-10 CPI 的 `PRE_VALUE=3.7` 实际是 2026-09 的值）。BLS 已明确 2025-10/2026-10 不可得。
- 非农是机构调查，2025-10 仍有值（-140 千人）；失业率是家庭调查，2025-10 没有值。两者不对称是正常的，不要互相补。
- 参考：BLS 2025 停摆 CPI FAQ、Employment Situation 2025-11 新闻稿（见附录 B.5）。

---

## 3. 数据源明细

### 3.1 中国 PPI 同比（东财，低风险）

**接口**：

```
https://datacenter-web.eastmoney.com/api/data/v1/get
  ?reportName=RPT_ECONOMY_PPI
  &columns=REPORT_DATE,TIME,BASE,BASE_SAME,BASE_ACCUMULATE
  &pageNumber=1&pageSize=500
  &sortColumns=REPORT_DATE&sortTypes=-1
  &source=WEB&client=WEB
```

**实测**：

- `count=251`，`2006-01 ~ 2026-11`；`pageSize=500` 一页拉完。
- 2026-11：`BASE=105.3`、`BASE_SAME=5.3`、`BASE_ACCUMULATE=102.9`；与 NBS 公布的“PPI 同比 +5.3%”一致。
- `BASE_SAME` 是同比百分比；`BASE` 是上年同月=100 的指数；`BASE_ACCUMULATE` 是累计同比指数。**取 `BASE_SAME`**。
- `TIME` 形如 `2026年11月份`，可直接用现有 `monthKey()` 归一成 `2026-11`。

**发布时点**：

- 与 CPI 同一场 NBS 月度发布，通常在次月 9~10 日 09:30 左右；2026-11 数据于 2026-12-09 上午发布。
- 早于 17:00，现有当天 17:13 的日更可以拿到；不需要额外时序处理。

**风险**：

- 东财可能修订历史值；`upsertSeries` 同月覆盖即可。
- 没有发现明显缺口；若源端字段改名，`BASE_SAME` 取不到会被 `VALID_RANGE`/空值逻辑挡掉，不会写 0。

**改动**：在 `src/portfolio.mjs` 加一个 `fetchPpi()`（与 `fetchPmi()` 同型），`MACRO_INDICATORS` 加 `{ key:'cn_ppi', ..., freq:'M' }`；`scripts/backfill-macro-series.mjs` 加一个 `loadMonthly('RPT_ECONOMY_PPI','BASE_SAME')` 即可。

---

### 3.2 中国城镇调查失业率（NBS 新版接口，中等风险）

**不要用旧接口**：`https://data.stats.gov.cn/easyquery.htm?...` 在本机返回 **403 WAF**（`reason:UrlACL`）。新版接口可用：

```
POST https://data.stats.gov.cn/dg/website/publicrelease/web/external/stream/esData
Content-Type: application/json;charset=UTF-8
Origin: https://data.stats.gov.cn
Referer: https://data.stats.gov.cn/dg/website/page.html#/pc/national/monthData
```

请求体（只取“全国城镇调查失业率”，不要照抄 9 个指标的全量请求）：

```json
{
  "cid": "ee3b7046b390415b9b7745e3d16f6052",
  "indicatorIds": ["3888eac6062945a79c8a27e5f13d4953"],
  "daCatalogId": "",
  "das": [{ "text": "全国", "value": "000000000000" }],
  "dts": ["201801MM-202612MM"],
  "showType": "1",
  "rootId": "fc982599aa684be7969d7b90b1bd0e84"
}
```

**实测**：

- HTTP 200；`dts=201801MM-202612MM` 时响应 **64,123 B**，`data` 108 个月，其中有值 **106 个月（2018-01 ~ 2026-10）**。
- 2026-11、2026-12 的 `value` 是空字符串；2026-10 为 `5.1`。2026-12-16 16:30 复核仍为空。
- 2026-11 数据已在 2026-12-15 10:00 的 NBS 发布会上公布为 **5.1%**，但接口入库滞后至少 1 天 → **发布当天不能假设 17:13 一定拿得到**。
- 日常建议拉最近 **24 个月**：`dts=["202501MM-202612MM"]`，响应 **14,290 B**，22 个有值月；只拉 12 个月（`202601MM-202612MM`）约 **7,171 B**。不要每次拉 2018 起的全量。

**解析**：

- `data[].name` 形如 `2026年10月`；
- `data[].values[]._name` 为 `城镇调查失业率`；
- `value` 是字符串；空字符串表示未发布/未入库，**必须跳过，不能 `Number('')` 写成 0**。
- 只取 `indicatorId=3888eac6062945a79c8a27e5f13d4953`（全国城镇调查失业率）。Akshare 的 payload 里还有 31 个大城市、户籍分组等 8 个 ID；本需求不需要，拉全量会到 2.5 MB。

**口径**：

- NBS 全国城镇调查失业率，月度；基于劳动力调查，不是“城镇登记失业率”。
- 接口没有给出季调标识；是否季调以 NBS 说明为准（当前按原始发布值展示）。

**发布时点**：

- 通常在次月 15 日前后 10:00（北京时间），遇周末/节假日顺延；2026-11 数据于 2026-12-15 10:00 发布。
- 早于 17:00，但**接口可能当天还没更新**；因此不能假设“17:13 一定能拿到”，要允许后续 30 分钟轮次/次日再补。

**风险**：

- 新版接口不是正式公开 API，`cid/rootId/indicatorId` 可能随页面改版变化；需要 fail-soft，并在连续失败时告警。
- 本机旧接口 403、新接口 200，说明 WAF 对路径敏感；GitHub Actions 出口需用 `macro_dry_run` 复测。
- 如果新接口不可用，备选是 NBS 发布页 HTML/新闻稿，但解析脆弱，不建议作为主源。

**改动**：新增约 40 行 fetcher/parser（POST + JSON 解析 + 空值过滤）；backfill 加一个 loader（2018 起全量）。不需要 HTML 解析依赖。

---

### 3.3 美国 CPI 同比（东财，中风险：有结构性缺月）

**接口**：

```
https://datacenter-web.eastmoney.com/api/data/v1/get
  ?reportName=RPT_ECONOMICVALUE_USANEW
  &columns=INDICATOR_ID,REPORT_DATE,PUBLISH_DATE,VALUE,PRE_VALUE
  &filter=(INDICATOR_ID="EMG00000733")
  &pageNumber=1&pageSize=500
  &sortColumns=REPORT_DATE&sortTypes=-1
  &source=WEB&client=WEB
```

**实测**：

- `EMG00000733` = `美国:CPI:非季调:当月同比`；227 行，2008-01 ~ 2026-12；**缺 2025-10**；2026-10 为 `null`；225 个有值月；最新有值 2026-11 = **3.7%**。
- `PUBLISH_DATE=2026-12-10`（US 当地日期）；BLS 发布时间 08:30 ET。
- **缺口不是东财丢数**：BLS 因 2025 年联邦政府停摆未采集 2025-10 价格数据；又因 2025-10 基期缺失，BLS 明确不发布 2026-10 的 12 个月同比。因此 2025-10 缺行、2026-10 `null` 都是预期，**不能用 `PRE_VALUE=3.7` 或插值补**。
- `VALUE` 是同比百分比，不是指数；`REPORT_DATE` 是月份首日，`slice(0,7)` 即可作为 `YYYY-MM`。
- 来源：BLS 2025 停摆 CPI FAQ（附录 B.5）。

**口径**：CPI-U 所有项目，同比，非季调。

**发布时点**：BLS 08:30 ET = 北京时间 21:30（冬令时）/ 20:30（夏令时）；晚于 17:00。2026-11 数据 2026-12-10 发布，下一次 2027-01-13。

---

### 3.4 美国 PPI（唯一需要口径决策的指标）

#### 方案 A：复用东财，接受“环比”

- `EMG00177897` = `美国:PPI:季调:环比`；227 行，2008-01 ~ 2026-12；**缺 2008-09**；226 个有值；最新 2026-11 = **-0.1%**；`PUBLISH_DATE=2026-12-15`。
- `EMG00177799` = `美国:核心PPI:非季调:同比`；228 行；最新 2026-11 = **4.9%**。
- **东财没有 headline PPI 同比**：本轮把 `RPT_ECONOMICVALUE_USANEW` / `RPT_ECONOMICVALUE_USA` 全量分页枚举，各 **24 个唯一指标**，PPI 只有“环比”（`EMG00177897`）、“核心同比”（`EMG00177799`）、“核心环比”（`EMG00177909`），没有 headline 同比。这不是取数失败，是源端没有该序列。
- 优点：零新源、历史从 2008-01 起（比 FRED 多约 22 个月）、与现有东财通道一致。
- 缺点：与现有中国 PPI（同比）口径不一致；卡片必须明确写“环比”，否则会误读；2008-09 缺一个月。

#### 方案 B：接 BLS/FRED，做“同比”

- BLS 序列 `WPUFD4`（PPI final demand，非季调，指数，基期 2009-11=100）；同比需自己算：
  `yoy = (index[t] / index[t-12] - 1) * 100`。
- BLS Public Data API：`POST https://api.bls.gov/publicAPI/v2/timeseries/data/`，body 形如：
  `{"seriesid":["WPUFD4"],"startyear":"2009","endyear":"2026"}`。
- **FRED 已实测可用（OpenCode webfetch）**：
  - `PPIFID` = final demand，**非季调**，基期 2009-11=100；2009-11 ~ 2026-11，**205 个月**；2026-11=159.184，2025-11=150.580，同比 **5.71%**。
  - `PPIFIS` = 同口径**季调**指数；2026-11=159.731，2025-11=151.054，同比 **5.74%**。
  - 两者只差 0.03 个百分点；要贴近 BLS headline，用 `PPIFID`（NSA），不要用季调版。
- **BLS 直连仍 403**：`api.bls.gov`、`download.bls.gov` 在本机与 OpenCode webfetch 都返回 403；FRED 本机 Node 直连超时，但 webfetch 可达。GitHub Actions 出口仍未复测，不能把“本机 webfetch 可达”当成“Actions 一定可达”。
- 历史起点：FRED `PPIFID`/`PPIFIS` 均 **2009-11** 起（205 个月），比东财的 2008-01 少约 22 个月。
- 若必须覆盖 2008-01，只能用更老的全商品 PPI（如 FRED `PPIACO`，1913 起），但口径不是 final demand，不建议混用。
- FRED 更新时间：`PPIFID` 页面显示 2026-12-15 9:10 AM CST = 北京时间 23:10；23:30 的 P1 补采可以拿到，但仍要允许 FRED 延迟时次日兜底。

**建议**：

- 如果产品目标是“中美通胀对比”，默认选 **FRED `PPIFID` 同比**（BLS 直连 403，FRED 已实测可达），并在实现前用 GitHub Actions 复测出口；
- 如果目标是“最低成本补齐”，选 **东财环比**，但卡片名/单位必须写清“环比”，且不要把它和中国 PPI 同比放在同一张“同比”图里。
- **不要把东财环比按月复利滚动成同比**：源值只保留 0.1%，滚动 12 个月会累积明显误差。

---

### 3.5 美国 ISM 制造业 PMI（东财，低风险）

- `EMG00002790` = `美国:供应管理协会(ISM):PMI:季调`；228 行，2008-01 ~ 2026-12；**2026-06=null**、2026-12 待发布；226 个有值；最新 2026-11 = **55.4**。
- `PUBLISH_DATE=2026-12-01`；ISM 官方：每月第一个工作日 10:00 ET 发布，1 月例外（第二个工作日）。
- 口径：ISM 制造业 PMI，季调，扩散指数；50 为荣枯线。
- 发布时点 = 北京时间 23:00（冬令时）/ 22:00（夏令时），晚于 17:00。
- 风险：这是 ISM 调查指数，不是官方 PMI；源端通常不修订，但仍按“同月覆盖”处理。2026-06 空值原因未核实，**不要用相邻 `PRE_VALUE` 补**；若必须连续，向 ISM 官方核对。

---

### 3.6 美国非农 + 失业率（同一份报告，建议一起接）

**非农**：

- `EMG00152118` = `美国:新增非农就业人数:当月值:季调`；228 行，2008-01 ~ 2026-12，连续；2026-12 待发布；227 个有值；最新 2026-11 = **-6**。
- **单位陷阱**：东财 `VALUE` 原始值是**千人**；页面配置是 `zoom:-1` + `fix:"万"`，即显示时除以 10。`VALUE=144` 对应页面 **14.4 万**，不是 144 万。
  - 若入库单位定为“万人”：`value = VALUE / 10`；
  - 若入库单位定为“千人”：保留 `VALUE`，但卡片单位必须写“千人”。
  - 两者都行，**但绝不能直接拿 `VALUE` 当“万”用**，否则会放大 10 倍。
- `PUBLISH_DATE=2026-12-04`；BLS Employment Situation 通常第一个周五 08:30 ET。

**失业率**：

- `EMG00001039` = `美国:失业率:季调`；227 行，2008-01 ~ 2026-12；**缺 2025-10**；2026-12 待发布；226 个有值；最新 2026-11 = **4.0%**。
- 与非农同一份 BLS 报告、同一发布时间；但 2025-10 家庭调查未采集，所以当月只有非农、没有失业率。建议在同一个 fetcher 里用一次 `INDICATOR_ID in (...)` 请求取回，或至少共用缓存/重试。

**口径与修订**：

- 非农 = 机构调查（Establishment Survey）的 total nonfarm payrolls 月增，季调；失业率 = 家庭调查（Household Survey）的 U-3，季调。两者口径不同，不能互相推导。
- 2025-10 失业率缺失是 BLS 家庭调查（CPS）未采集，不是东财问题；不要用非农或相邻月推算。
- 非农每月有修订，2 月还有年度基准修订；东财返回的是**当前修订后的值**，不是初值。现有 schema 没有 vintage 字段；如果产品要“初值 vs 修订”，需要另存，属于 schema 变更，不在本次范围。
- `upsertSeries` 同月覆盖，适合“展示最新修订值”；历史图会随修订变化，这是预期行为。

**发布时点**：08:30 ET = 北京时间 21:30/20:30；晚于 17:00。2026-11 数据 2026-12-04 发布，下一次 2027-01-08。

---

### 3.7 ADP 小非农（ADP 官网，技术上可行；授权待确认）

**入口**：

```
GET https://adpemploymentreport.com/ner_production.json
```

实测返回 200，约 7.7 KB；关键字段：

- `reportMonth` / `reportYear`：当前报告月份（本次为 `November` / `2026`，是两个字段，不是一个字符串）；
- `reportDownloadLink`：当前历史 ZIP（`.../20261202/ADP_NER_history.zip`，251,190 B）；
- `chartSections[0].chartSubsections[0].jsonFile`：当前全国序列的图表 JSON（`.../line_national.json`，1,235 B）；
- `chartSections[0].chartSubsections[0].downloadLink`：ZIP（同上）；
- `futureReports`：未来发布日列表（不固定为第一个周三）。

**推荐取数（2026-12-16 复核后的路径）**：

1. 先取 `ner_production.json`；
2. 取 `chartSections[0].chartSubsections[0].jsonFile`（`line_national.json`）；
3. 从该 JSON 的 `data.csvURL` 取 `line_national.csv`（**不必解压 ZIP**）；
4. CSV 表头 `date,Private Employment`，203 行，2010-01 ~ 2026-11；
5. 用 `Private Employment` 的月环比差分算新增就业：`jobs_t = level_t - level_{t-1}`；2026-11 = **76,000**，与 ADP 新闻稿“+76,000”一致；
6. 已用 ZIP 全量 CSV 核对：`line_national.csv` 的 `Private Employment` 等于 `timestep=M, agg_RIS=National, category=U.S.` 的 `NER_SA`（2026-11 = 133,028,000）。

**注意字段结构会变**：本次 `ner_production.json` 的 `chartSubsections[]` 已经没有 `csvURL`，只有 `jsonFile`/`downloadLink`；旧写法 `chartSubsections[0].csvURL` 会拿到 `undefined`。建议按顺序 fallback：

1. `jsonFile` → `data.csvURL`；
2. 若 `jsonFile` 缺失，从 `reportDownloadLink` 的目录拼 `line_national.csv`（当前为 `.../20261202/line_national.csv`）；
3. 最后才用 ZIP（需要解压；不建议作为主路径）。

**ZIP 备选**：

- `ADP_NER_history.zip` 251,190 B，内含 `ADP_NER_history.csv` 1,788,003 B + `license.txt` 486 B。
- ZIP 含行业/地区/规模分组，若以后要扩展才需要；当前全国序列用 CSV 即可，**避免引入解压依赖**。

**口径**：

- ADP National Employment Report：私营部门就业月增，季调；不是 BLS 非农，覆盖范围不含政府。
- 历史 CSV 会修订；`upsertSeries` 同月覆盖，展示最新修订值。
- 2025-10 起 ADP 还有周度 NER Pulse；本需求只取月度，不要误用周度数据。

**发布时点**：

- 08:15 ET = 北京时间 21:15（冬令时）/ 20:15（夏令时）；晚于 17:00。
- 日期不固定：2026-11 数据 2026-12-02；`futureReports` 给出 2027-01-06、02-03、03-03、03-31、05-05……所以**不要硬编码“第一个周三”**，轮询 JSON 或读 `futureReports` 更稳。
- 注意 `futureReports` 数组后半段混有**周度 NER Pulse** 日期（中间用 `Upcoming reports (weekly NER pulse):` 分隔），不能把整个数组都当作月度发布日历。
- 2026-12-16 查到的 `reportMonth=November`、`reportYear=2026`，最新值 +76k；下一次报告日 2027-01-06。

**授权（重要）**：

- ZIP 内 `license.txt` 原文：数据是 ADP, Inc. 的财产/版权，仅供一般信息参考；**“No commercial reproduction, use or re-use of any kind may be made of the Information without the prior written consent of ADP”**（未经 ADP 事先书面同意，不得对信息做任何商业复制、使用或再利用）。
- 这不是“署名即可”的许可；如果站点对外公开、尤其有商业化计划，应先让法务确认或取得 ADP 书面同意。技术上能取数，不等于可以公开再分发。
- 若无法取得授权，ADP 这项应降级为“不接”或“仅内部研究、不对外展示”。

**风险**：

- 发布日/方法可能调整；轮询比日历可靠。
- JSON 字段结构可能变（本次已从 `csvURL` 变成 `jsonFile` → `data.csvURL`）；需要 fallback 和单测。

---

## 4. 发布时点与更新时序

### 4.1 一天里的时间线（北京时间）

```
09:30  中国 CPI / PPI（次月 9~10 日）
09:30  中国 PMI（月末）
10:00  中国城镇调查失业率（次月 15 日前后；接口可能滞后）
17:00~17:43  现有宏观日更落库（当天记录）
20:15/21:15  ADP（冬/夏）
20:30/21:30  美国 CPI / PPI / 非农 / 失业率（冬/夏）
22:00/23:00  美国 ISM（夏/冬）
```

### 4.2 关键结论

- **中国指标**（CPI/PPI/PMI）都在 17:00 前发布，现有 17:13 落库能当天拿到。
- **中国城镇调查失业率**也在 17:00 前发布，但 NBS `esData` 接口可能当天不更新（2026-11 实测：发布会 12-15，接口 12-16 仍为空），所以**不能保证当天落库**。
- **所有美国指标**都在 17:00 后发布（最早 ADP 20:15，最晚 ISM 23:00），当天 17:13 的记录一定拿不到。
- 现有 `collect-macro-if-due` 看到“今天已有记录”就跳过；`backfill-macro` 的 `mergeLatestDaily` 又只补日频 key，不补月度。因此：
  - 不改造时，美国指标要等**下一个交易日 17:13** 的新记录；
  - 周五发布 → 等到周一 17:13（约 2.8 天）；
  - 美国假日/长周末 → 可能更久。

### 4.3 三种时序方案

| 方案 | 做法 | 美国指标可见延迟 | 成本 | 评价 |
|---|---|---|---|---|
| **P0 不改造** | 只加 fetcher/backfill；依赖次日 17:13 新记录 | 约 18~22 小时；周五发布约 2.8 天 | 0 额外脚本 | 最简单；发布当晚看不到，卡片会“晚一天” |
| **P1 当晚补采（推荐）** | 23:30 后只刷新美国月度项 + ADP，合并进 `daily.json` 最新记录并同步 series | 约 0.5~4 小时 | 1 个脚本/步骤，约 80~120 行；无 schema | 成本低、收益明显；保留次日 17:13 兜底 |
| **P2 发布日历驱动** | 读 BLS/ISM/ADP 日历，在发布后 5 分钟精确触发 | 分钟级 | 日历解析 + 假日/停摆处理，维护高 | 当前不需要；GitHub cron 本身也不保证准点 |

**推荐 P1**，理由：

- 23:30 在北京时间上晚于冬季最晚的 ISM（23:00），也晚于 ADP/CPI/PPI/非农；夏季更早。
- 只刷新美国月度项 + ADP，不碰中国月度项、不重取日频收益率；请求量小。
- 幂等：同一 `period` 值未变就不写盘；源端未更新就 no-op，下一轮/次日再试。
- 跨零点也可：月度项按 `note`/`REPORT_DATE` 的所属期入库，不依赖 `daily.json` 的记录日期；更新前一天的最新记录也合法。
- GitHub/Cloudflare 触发延迟时，次日 17:13 的 P0 仍然兜底。

**实现注意**：

- 不要简单把月度 key 塞进 `DAILY_MACRO_KEYS`：`backfill-macro` 每 30 分钟跑一次，会把“每 30 分钟打一遍源”变成常态；应加时间窗（如 21:00~02:00）或只在 23:30 后跑。
- `collect-macro-if-due` 的 17:00/已存在门禁不适合“当晚补采”；补采脚本应直接合并到最新记录，不复用该门禁。
- 若新增 `scripts/refresh-macro-late.mjs`，把 `snapshot.yml` 的 path filter 加上它；数据提交仍走现有 `data/macro`，`push-data.sh` 已覆盖。
- `mergeLatestDaily` 目前只接受 `DAILY_MACRO_KEYS`；需要新增 `mergeLatestMonthly`（或显式传入月度 key 集合），只允许“所属期更新”才覆盖，避免源抖动把 2026-11 改回 2026-10。

### 4.4 冬令时/夏令时换算

| 美东时间 | 冬令时 EST（北京） | 夏令时 EDT（北京） |
|---|---|---|
| 08:15（ADP） | 21:15 | 20:15 |
| 08:30（CPI/PPI/非农） | 21:30 | 20:30 |
| 10:00（ISM） | 23:00 | 22:00 |

- 美国东部 3 月第二个周日 ~ 11 月第一个周日为 EDT；其余为 EST。
- 北京无夏令时。
- 发布日可能因美国联邦假日、BLS 停摆/日程调整而变化；不要只靠“第一个周五/第一个工作日”硬编码，轮询 `PUBLISH_DATE` 或官方日历更稳。

### 4.5 2026-11 数据实际发布日（用于校验）

| 指标 | 实际发布日期 | 当地时点 | 备注 |
|---|---|---|---|
| 中国 CPI / PPI | 2026-12-09 | 约 09:30 北京 | 当天 17:13 可拿到 |
| 中国城镇调查失业率 | 2026-12-15 | 10:00 北京 | 发布 5.1%；12-16 接口仍为空 |
| 美国 CPI | 2026-12-10 | 08:30 ET | BLS |
| 美国 PPI | 2026-12-15 | 08:30 ET | BLS；东财 PUBLISH_DATE 同日 |
| 美国 ISM | 2026-12-01 | 10:00 ET | 第一个工作日 |
| 美国非农 / 失业率 | 2026-12-04 | 08:30 ET | 同一份报告 |
| ADP | 2026-12-02 | 08:15 ET | 日期不固定 |

---

## 5. 存储体积与请求量影响

### 5.1 序列文件

按现有 `cpi.json`（227 行 / 11,732 B，约 51.7 B/行）估算：

| 新序列 | 行数 | 估算大小 |
|---|---:|---:|
| `cn_ppi` | 251 | ~13.0 KB |
| `cn_unemployment` | 106 | ~5.5 KB |
| `us_cpi` | 227 | ~11.7 KB |
| `us_ppi` | 227（FRED 约 205） | ~11.7 KB（FRED ~10.6 KB） |
| `us_ism` | 227 | ~11.7 KB |
| `us_nfp` | 227 | ~11.7 KB |
| `us_unemployment` | 227 | ~11.7 KB |
| `us_adp` | 203 | ~10.5 KB |
| **合计** | | **~85~90 KB** |

- `index.json`：8 个新条目 × 约 450 B ≈ **+3.6 KB**（5.4 KB → 约 9 KB）。
- 单序列 gzip 后约 **1.3 KB**（`cpi.json` 实测 11,732 B → 1,338 B）；8 份合计约 **10 KB**。
- 前端首屏只加载 `index.json`；单序列点开才加载，新增 8 张卡不会让首屏多下 90 KB。

### 5.2 `daily.json`

- 当前：42 条记录、225 个 item、46,138 B，平均约 205 B/item。
- 每增加 1 个月频 item，每天约 +205 B；8 个约 **+1.64 KB/天**。
- 若 `nearestMonthly` 把 8 个新指标回补进全部 400 天记录：`8 × 205 × 400 ≈ 656 KB`（未压缩文本，最坏情况）。
- 若只在新增记录起写入、不回补旧日快照：增长为 1.64 KB/天，400 天约 **+0.66 MB** 的同一量级，只是不会立刻发生。
- `daily.json` 现有 gzip 比约 29:1（46 KB → 1.6 KB）；按此估算，+656 KB 文本 gzip 后约 **+20 KB**。Git 的 delta 压缩通常还会更低。
- 相对现有仓库（`docs/capacity-metrics.md` 2026-11-22 实测 API 体积约 186.9 MiB），**+0.7 MB 文本可忽略**。

### 5.3 请求量

| 场景 | 现有 | 新增 | 合计 |
|---|---|---|---|
| 17:13 日常采集 | 约 6 个请求（中债 1、美债 1、两融 1、社融 1、CPI 1、PMI 1） | PPI 1 + NBS 1 + 美国 5 指标 1 + ADP 2（JSON+CSV） | **约 11 个/天** |
| series 全量回补 | — | PPI 1 页 + 美国 3 页（500/页，共 1,137 行）+ NBS 1 + ADP 1~2 | **约 6~7 个请求** |
| P1 当晚补采 | — | 只取美国 5 指标 + ADP，约 4~5 个/轮 | 2 轮/晚约 10 个 |

- 东财美国 5 指标可用一个 `filter=(INDICATOR_ID in ("...","..."))` 请求取回，实测 `count=1137`；不要按 5 个指标各打一次。
- NBS 不要拉 9 个指标 × 1990~2036（实测 2,556,596 B）；只取全国 1 个 ID + 最近 24 个月（约 14.3 KB），只拉 12 个月约 7.2 KB。
- ADP 用 `line_national.csv` 约 4.7 KB，不用 251 KB ZIP。
- 这些请求量相对现有 15 分钟新闻/行情链路可以忽略；主要成本是代码和时序，不是带宽。

---

## 6. 改动量估算

> 下面是按现有代码风格估算的“行数/工作量”，不是精确 diff；实施时以实际为准。

| 文件 | 改动 | 估算 |
|---|---|---|
| `src/macro-series.mjs` | `MACRO_SERIES` +8 项；`VALID_RANGE` +8 项；`topic` 用 `cn`/`us` | ~20 行 |
| `src/portfolio.mjs` | 8 个 fetcher：中国 PPI、NBS 失业率、美国 5 指标（共享 1 次请求）、ADP；加 `MACRO_INDICATORS` 条目 | ~180~250 行 |
| `src/macro-refresh.mjs` | 可选：新增 `MONTHLY_MACRO_KEYS` / `mergeLatestMonthly`，只允许所属期变新才覆盖 | ~20~40 行 |
| `scripts/backfill-macro-series.mjs` | PPI loader、NBS loader、美国 5 指标分页 loader、ADP CSV loader | ~120~180 行 |
| `scripts/backfill-macro.mjs` | `MONTHLY_KEYS` +8；可选调用 late refresh | ~5~20 行 |
| `scripts/refresh-macro-late.mjs`（新增，P1） | 23:30 后补采美国月度 + ADP；合并最新记录；同步 series | ~80~120 行 |
| `.github/workflows/snapshot.yml` | 可选 late step；path filter 加新脚本 | ~5~15 行 |
| `assets/app.js` / `index.html` | 无逻辑改动；更新宏观副标题文案 | ~1~3 行 |
| `tests/*.test.mjs` | PPI/NBS/美国/ADP 解析、单位换算、月度覆盖、`VALID_RANGE` 完整性 | ~120~200 行 |
| `README.md` | 不手改；跑 `node scripts/doc-numbers.mjs` 更新 21/20 等数字 | 脚本生成 |

- 核心（fetcher + backfill）约 **300~450 行**；含测试/时序脚本约 **450~650 行**。
- 粗略工作量：核心取数/回补 **1.5~2.5 人日**；P1 时序 **0.5~1 人日**；测试/文档/云端验证 **0.5~1 人日**。不含源端联调排队和 BLS 复测。
- 不新增 npm 依赖：东财/NBS/ADP 都是 JSON/CSV；ADP 用 `line_national.csv` 避免 ZIP 解压。

### 6.1 实施顺序（建议）

1. **先加 series 元数据 + `VALID_RANGE` + 测试**：此时 `index.json` 会多出 8 个 `latest:null` 的空卡，属预期。
2. **加 backfill loader**，先 `--dry-run`，再实际跑：
   `node scripts/backfill-macro-series.mjs --only=cn_ppi,cn_unemployment,us_cpi,us_ppi,us_ism,us_nfp,us_unemployment,us_adp`
   核对每份文件的 `bars.length`、首尾月份、最新值。
3. **加日常 fetcher + `MACRO_INDICATORS`**，用 `node scripts/collect-macro-if-due.mjs --force --dry-run` 验证。
4. **加 P1 late refresh**（如果接受当晚补采），在 23:30 后 dry-run，再开正式。
5. **跑 `node scripts/doc-numbers.mjs`**，更新 README 数字；跑全量测试。
6. **云端 smoke test**：`snapshot.yml` 的 `macro_now=true` + `macro_dry_run=true`，确认 Actions 出口能访问东财/NBS/ADP（以及 BLS，如果选方案 B）。
7. **合并/部署**：最好代码和回补数据同一个 PR，避免线上出现 8 张空卡。

### 6.2 护栏（已按实际实现取值）

| key | 实际 `VALID_RANGE` | 说明 |
|---|---|---|
| `cn_ppi` | `[-30, 30]` | 同比可为负；历史极值约 -8.2 ~ 13.5 |
| `cn_unemployment` | `[1, 30]` | 百分比 |
| `us_cpi` | `[-10, 30]` | 同比可为负 |
| `us_ppi` | `[-20, 50]` | FRED 同比；历史极值约 -6.6 ~ 11.7 |
| `us_ism` | `[10, 90]` | 指数点；保留 2008/2020 极值余量 |
| `us_nfp` | `[-3000, 3000]` | 单位万人；容纳 2020-04 的 -2046.9 万 |
| `us_unemployment` | `[0.01, 30]` | 百分比；2020-04 为 14.7% |
| `us_adp` | `[-500, 500]` | 单位万人；容纳 2020-04/05 的 ±180 万级差分 |

> 取值比原建议更宽，是为了**容纳 COVID 极值**，同时仍能挡住「千人当万人」的 10 倍误差（见 `tests/macro-indicators.test.mjs`）。

> 现有 `VALID_RANGE` 的作用是“挡住明显不是这个指标的值”，不是业务判断；新增 key 必须同时加进 `VALID_RANGE`，否则会被 `validMacroValue` 静默丢弃（`tests/macro-series.test.mjs` 已有守护）。

---

## 7. 风险与未决项

| # | 风险/未决项 | 证据 | 影响 | 缓解 | 状态 |
|---|---|---|---|---|---|
| 1 | 美国 PPI 同比口径 | 东财 24 个美国指标里没有 headline PPI 同比；只有环比和核心同比 | 若产品要同比，需加 FRED/BLS | 已选 FRED `PPIFID` 同比（BLS 403，仅备选） | **已决策并实现** |
| 2 | BLS/FRED 可达性 | BLS `api.bls.gov`/`download.bls.gov` 本机与 webfetch 均 403；FRED `PPIFID`/`PPIFIS` 已通过 webfetch 实测可达（205 个月）；本机 Node 回补时成功，Code Mode/curl 曾超时 | 若用 BLS 直连，云端可能不可达；FRED 可用，但 Actions 出口未复测 | 已实现 FRED graph API → CSV 双路径；用 Actions `macro_dry_run` 复测出口；BLS 仅作备选 | **FRED 已接入；Actions 待复测** |
| 3 | NBS 接口滞后 | 2026-11 数据 12-15 发布，12-16 16:37 接口仍为空 | 发布当天 17:13 可能拿不到 | 后续 30 分钟轮次/次日补；不要写 0 | **已确认存在；已按跳过空值处理** |
| 4 | NBS 接口稳定性 | 旧 `easyquery` 403；新 `esData` 200 | 接口改版/ID 变化会断 | fail-soft、日志、连续失败告警；保留人工兜底 | **需监控** |
| 5 | 美国发布晚于 17:00 | 所有美国指标 20:15~23:00 北京 | 当天记录拿不到；默认滞后 1 天 | 已加 `refresh-macro-late.mjs`（23:30~02:00）+ 次日兜底 | **已实施** |
| 6 | 非农单位 | 东财 `VALUE` 千人，页面 `zoom:-1` 折万 | 不做换算会放大 10 倍 | fetcher 显式 `/10`；单测覆盖 -6 千人 → -0.6 万 | **已处理** |
| 7 | 源端空值 | 东财美国 CPI 2026-10 `VALUE=null`；NBS 未来月 `value=""` | `Number('')`/`Number(null)` 会写 0，折线扎 0 | 跳过空值；`VALID_RANGE` 兜底；不写 0 | **已处理并有单测** |
| 8 | 修订/vintage | 非农/ADP 月度修订；CPI/PPI 季节因子修订 | 历史图会变；无初值 | 接受“最新修订值”；同月数值变化允许覆盖 | **已知限制** |
| 9 | 云端出口差异 | 本机东财/NBS/ADP 可达；Actions 未复测 | 可能像两融接口一样云端不可达 | `snapshot.yml` 的 `macro_now` + `macro_dry_run` 先验证 | **本机已复测 20/20；Actions 待复测** |
| 10 | ADP 授权 | ZIP 内 `license.txt` 原文禁止未经 ADP 书面同意的商业复制、使用或再利用 | **不只是署名问题**；公开站点展示可能直接不合规 | 用户已确认「无商业化计划」，按内部使用接入；若对外商业化需重新评估 | **已按内部使用决策** |
| 11 | `daily.json` 体积 | 8 个月度项 × 400 天 ≈ +656 KB 文本 | 仓库/传输略增 | 可只在新增记录起写入；或接受（gzip ~+20 KB） | **可接受** |

---

## 8. 验收清单

- [x] `data/macro/index.json` 有 20 个指标项；8 个新 key 都有 `latest`。
- [x] 序列长度/首尾符合实际回补：`cn_ppi` 251、`cn_unemployment` 106（2018-01 ~ 2026-10）、`us_cpi` 225、`us_ppi` 193（FRED 同比，2010-11 ~ 2026-11）、`us_ism` 226、`us_nfp` 227、`us_unemployment` 226、`us_adp` 202（2010-02 ~ 2026-11）。
- [x] 最新值抽查：
  - 中国 PPI 2026-11 = 5.3%；
  - 中国城镇调查失业率 2026-10 = 5.1%（2026-11 已发布 5.1% 但接口未落值，落值前不强行补）；
  - 美国 CPI 2026-11 = 3.7%（2026-10 无值，不得补 0）；
  - 美国 PPI（FRED 同比）2026-11 = 5.71%；
  - 美国 ISM 2026-11 = 55.4；
  - 美国非农 2026-11 = -6 千人（存万人为 -0.6 万，不是 -6 万）；
  - 美国失业率 2026-11 = 4.0%；
  - ADP 2026-11 = +76,000（+7.6 万）。
- [x] 单位检查：非农/ADP 没有 10 倍误差；美国 PPI 卡片明确写“同比”；失业率/CPI/PPI 是 `%`，ISM 是指数点。
- [x] 空值检查：源端 `null` / `""` 不写 0；`daily.json` 没有重复 key。
- [x] `daily.json` 最新记录包含 8 个新 items；`note` 是所属期（`YYYY-MM`），不是采集日。
- [x] P1 晚间补采已用 `--force` 实测：美国 6 项合并进最新记录，series 无重复写入；时间窗与 `--force` 行为由脚本守护。
- [x] `node scripts/doc-numbers.mjs` 已把 README 从 13/12 更新为 21/20；`node --test "tests/*.test.mjs"` 742/742 通过。
- [x] 没有 schema diff；旧版前端/旧数据文件仍能加载。

---

## 9. 一句话总结

**8 个指标已全部接入并完成历史回补，schema 没有变化；美国数据“17:00 之后才发布”由 P1（23:30 后补采）解决，次日 17:13 仍兜底。美国 PPI 已选定 FRED `PPIFID` 同比，ADP 按「无商业化计划、内部使用」接入。剩余风险只有云端出口复测（FRED 在 Actions 的可达性）和 NBS 发布后入库滞后，均已有跳过空值/次日兜底。**

---

## 附录 A：本轮实测记录（2026-12-16 16:00 初测，16:30 复核）

| 探测 | 结果 |
|---|---|
| 东财 `RPT_ECONOMY_PPI` | 200；`count=251`；2006-01 ~ 2026-11；2026-11 `BASE_SAME=5.3` |
| 东财 `RPT_ECONOMICVALUE_USANEW`（5 个美国 ID） | 200；`count=1137`；单指标 227~228 行；最新有值均为 2026-11；CPI/失业率缺 2025-10，PPI 缺 2008-09，ISM 2026-06 为空 |
| 东财美国指标枚举 | `USANEW` / `USA` 各 24 个唯一指标；无 headline PPI 同比 |
| NBS 旧 `easyquery.htm` | 403 WAF（`reason:UrlACL`），不可用 |
| NBS 新 `esData`（全国失业率，2018~2026） | 200；64,123 B；108 行；106 个有值月（2018-01 ~ 2026-10）；2026-11/12 为空 |
| NBS 新 `esData`（最近 24 个月） | 200；14,290 B；22 个有值月；日常推荐 |
| NBS 新 `esData`（最近 12 个月） | 200；7,171 B；10 个有值月 |
| ADP `ner_production.json` | 200；7.7 KB；`reportMonth=November`、`reportYear=2026`；`chartSubsections[0]` 只有 `jsonFile`，无 `csvURL` |
| ADP `line_national.json` | 200；1,235 B；`data.csvURL` 指向 `line_national.csv` |
| ADP `line_national.csv` | 200；4,693 B；203 行；2010-01 ~ 2026-11；2026-11 `Private Employment` 差分 = 76,000 |
| ADP ZIP | 251,190 B；内含 1,788,003 B CSV + 486 B `license.txt`（含禁止商业使用条款） |
| BLS API `WPUFD4` | **403**（HTML，非 JSON），本机与 webfetch 均不可用 |
| FRED `PPIFID` / `PPIFIS` | 200；各 205 个月（2009-11 ~ 2026-11）；`PPIFID` 2026-11 同比 ≈ 5.71% |
| 现有 `cpi.json` / `pmi.json` | 227 行 / 11,732 B、11,738 B；2008-01 ~ 2026-11 |
| 现有 `daily.json` | 42 条 / 225 items / 46,138 B；平均 205 B/item |

---

## 附录 B：复现用端点/参数

### B.1 东财中国 PPI

```text
https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_PPI
  &columns=REPORT_DATE,TIME,BASE,BASE_SAME,BASE_ACCUMULATE
  &pageNumber=1&pageSize=500&sortColumns=REPORT_DATE&sortTypes=-1
  &source=WEB&client=WEB
```

### B.2 东财美国 5 指标（一次请求）

```text
https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMICVALUE_USANEW
  &columns=INDICATOR_ID,REPORT_DATE,PUBLISH_DATE,VALUE,PRE_VALUE
  &filter=(INDICATOR_ID in ("EMG00000733","EMG00177897","EMG00002790","EMG00152118","EMG00001039"))
  &pageNumber=1&pageSize=500&sortColumns=REPORT_DATE&sortTypes=-1
  &source=WEB&client=WEB
```

- `EMG00000733` 美国 CPI 同比
- `EMG00177897` 美国 PPI 环比
- `EMG00002790` 美国 ISM 制造业 PMI
- `EMG00152118` 美国新增非农（原始千人）
- `EMG00001039` 美国失业率

### B.3 NBS 新版失业率

- 端点：`POST https://data.stats.gov.cn/dg/website/publicrelease/web/external/stream/esData`
- Headers 至少：`Content-Type: application/json;charset=UTF-8`、`Origin: https://data.stats.gov.cn`、`Referer: https://data.stats.gov.cn/dg/website/page.html#/pc/national/monthData`
- 日常 body 用 `indicatorIds:["3888eac6062945a79c8a27e5f13d4953"]`、`dts:["202501MM-202612MM"]`；回补用 `201801MM-202612MM`。
- 只认 `data[].values[].value` 非空；空字符串跳过。

### B.4 ADP

```text
GET https://adpemploymentreport.com/ner_production.json
→ chartSections[0].chartSubsections[0].jsonFile   // 当前为 line_national.json
→ data.csvURL                                      // 当前为 line_national.csv
```

- 注意：`chartSubsections[0]` 当前**没有** `csvURL` 字段；直接读会得到 `undefined`。
- CSV 两列：`date,Private Employment`；`Private Employment` 是 `NER_SA` 水平值（人）。
- 新增就业 = 本月 `NER_SA` - 上月 `NER_SA`；当前最新 +76,000。
- ZIP 备选：`reportDownloadLink`；当前 251,190 B，内含全量分组 CSV 与 `license.txt`。

### B.5 BLS / FRED（仅方案 B）

BLS 直连（本机与 webfetch 均 403，仅作备选）：

```text
POST https://api.bls.gov/publicAPI/v2/timeseries/data/
Content-Type: application/json

{"seriesid":["WPUFD4"],"startyear":"2009","endyear":"2026"}
```

- `WPUFD4`：PPI final demand，非季调，指数；同比自行计算。
- 本机与 webfetch 均返回 403；需在 GitHub Actions 复测，或改用其他可达源。

FRED（已通过 webfetch 实测）：

```text
GET https://fred.stlouisfed.org/graph/fredgraph.csv?id=PPIFID
GET https://fred.stlouisfed.org/graph/fredgraph.csv?id=PPIFIS
```

- `PPIFID`：final demand，非季调，指数，2009-11 起；`PPIFIS`：同口径季调。
- 同比：`(index[t] / index[t-12] - 1) * 100`；`PPIFID` 2026-11 ≈ 5.71%。
- 本机 Node/curl 直连 FRED 曾超时，webfetch 可达；GitHub Actions 出口仍需 `macro_dry_run` 复测。
