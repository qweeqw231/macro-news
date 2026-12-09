# 纳斯达克官网接口作为美股行情源的可行性评估

> 调研时间：2026-12-08（北京时间 23:00–24:00，美东 10:00–11:00 盘中）
> 探测脚本：[scripts/probe-nasdaq.mjs](../scripts/probe-nasdaq.mjs)
> 原始输出：[docs/nasdaq-probe/run.log](nasdaq-probe/run.log)、[summary.json](nasdaq-probe/summary.json)、`docs/nasdaq-probe/raw/`（52 个原始响应）
> 本次只做调研，没有改动任何业务代码。

---

## 一、结论

**「用纳斯达克官网接口替代东财」——不可行。「用纳斯达克官网接口补长历史日 K」——可行且明显优于现状。**

分档结论：

| 需求 | 纳斯达克官网 | 判定 |
|---|---|---|
| 日 / 周 / 月 K | `historical` 端点给开高低收，历史 1988 起 | ✅ 可用，且比东财长得多 |
| 实时报价 | `watchlist` 批量端点，一次多只 | ✅ 可用，但指数缺「当日开盘价」 |
| 5m / 15m / 30m / 60m | 只有**当日** 1 分钟序列，没有历史分钟 | ❌ 不可用，撑不起分钟 K 文件 |
| 盘前盘后 / 隔夜（23/5） | 个股有，**指数没有** | ❌ 解决不了本仓的核心痛点 |
| 道指 / 标普 | 无此符号 | ❌ 不可得 |
| 浏览器直连 | 响应头无 CORS | ❌ 必须经代理 |

一句话：**它解决的是「历史长度」和「费半历史」，不是「23/5 盘后与隔夜」**。原判断里「东财 16:00 ET 后没有数据」这个缺口，换成纳斯达克官网**依然没有数据**——因为纳斯达克官方对指数本身就不发布延长时段值（见第四节证据）。

---

## 二、覆盖矩阵

`assetclass=index` 下逐个 `/api/quote/{symbol}/info` 实测：

| 本仓标的 | 现网 secid | 纳斯达克符号 | 结果 | 源端名称 |
|---|---|---|---|---|
| 纳斯达克（综合） | `100.NDX` | **COMP** | ✅ 23,846.67 | NASDAQ Composite Index |
| 纳指100 | `100.NDX100` | **NDX** | ✅ 26,498.92 | NASDAQ-100 |
| 费城半导体 | `251.SOX` | **SOX** | ✅ 8,918.65 | PHLX Semiconductor Sector |
| 道琼斯 | `100.DJIA` | `DJI` | ❌ Symbol not exists | — |
| 标普500 | `100.SPX` | `SPX` | ❌ Symbol not exists | — |
| — | — | `IXIC` | ❌ Symbol not exists | 官网内部就叫 COMP |
| — | — | `NDX100` | ❌ Symbol not exists | — |

**代码对照要点**：本仓 `ixic` 这个 key 现在挂的是东财 `100.NDX`，在纳斯达克侧对应符号是 **COMP**（不是 IXIC，也不是 NDX）。`ixic` 与 `ndx` 是两个不同标的，别混。

道指/标普在 `api.nasdaq.com` 上拿不到（`assetclass=index` 与 `assetclass=stocks` 都试过），这部分只能继续走东财/腾讯。

---

## 三、接口清单与实测返回

### 3.1 实时报价 —— `watchlist`（批量，本次最有价值的发现）

```
GET https://api.nasdaq.com/api/quote/watchlist?symbol=COMP|index&symbol=NDX|index&symbol=SOX|index
```

- 符号格式必须是 `代码|资产类别`（`COMP|index`、`AAPL|stocks`），不写 `|` 直接 400。
- 4 只一次请求：**618 ms / 1,584 B**。9 只：4.6 s / 2.9 KB（单次请求延迟随 Akamai 边缘节点波动 0.3–4.6 s）。
- 返回字段：`lastSalePrice` / `netChange` / `percentageChange` / `lastTradeTimestamp` / `lastTradeTimestampDateTime` / `volume` / `previousClosePrice` / `openingPrice` / `marketStatus`。

**涨跌幅基准 = 上一交易日收盘，不是滚动 24 小时**。证据：COMP 价 23,846.33、`previousClosePrice` 23,826.04、`netChange` +20.29、`percentageChange` +0.09%，四者自洽；且 23,826.04 正是 12/07 的官方收盘。

⚠ **`openingPrice` 在指数上返回 `null`，在个股上返回错值**（AAPL 返回 341.99，而当日实际是 351 一线；MSFT 返回 544.11 vs 现价 467）——这个字段不能用于「今开」。

### 3.2 日 K —— `historical`

```
GET https://api.nasdaq.com/api/quote/COMP/historical?assetclass=index&fromdate=1980-01-01&todate=2026-12-08&limit=9999
```

| 符号 | 返回根数 | totalRecords | 最旧 | 第一根有效 OHLC | open=0 占位行 | 体积 / 耗时 |
|---|---|---|---|---|---|---|
| COMP | 9,999 | 10,894 | 1988-03-17 | 1988-03-17 | 151 | 1,044 KB / 3.36 s |
| NDX | 7,854 | 7,854 | 1996-06-06 | 1996-06-06 | 269 | 829 KB / 2.18 s |
| SOX | 9,999 | 12,141 | 1988-03-17 | **1994-05-04** | 1,923 | 998 KB / 1.77 s |

- 字段：`date` / `close` / `volume` / `open` / `high` / `low`。日期是 `MM/DD/YYYY`。
- **必须是 `fromdate` + `todate` 一起给**，缺 `fromdate` 直接 400（`The fromdate field is required`）。
- `limit=9999` 是硬上限：COMP 的 `totalRecords` 是 10,894，只回 9,999 条 → 要更早的历史必须**按 `fromdate/todate` 分窗拉**（实测 1988–1995 窗口正常返回 2,086 根）。
- **当日 bar 不返回**：盘中查最新一根是 12/07（上一交易日）。
- 有 `--compressed` 时全量 1.0 MB → **190 KB**（5.4 倍压缩）。

### 3.3 分钟 —— 只有「当日 1 分钟」

```
GET https://api.nasdaq.com/api/quote/COMP/chart?assetclass=index          # 当日
GET https://api.nasdaq.com/api/quote/COMP/chart?assetclass=index&fromdate=...
```

| 场景 | 结果 |
|---|---|
| 指数当日（无日期） | 75 点，**09:30 ET 起**，1 分钟粒度 |
| 个股当日（无日期） | 768 点，**前一日 21:00 ET 起**（含 04:00–09:30 盘前） |
| 带 `fromdate=2026-12-04&todate=2026-12-04` | **1 个点**，字段只有 `lastSalePrice/percentageChange/netChange/dateTime` |
| 带 `fromdate=2025-01-01` 一年 | 485 个点，**只有每日收盘价，没有 OHLC** |

即：**没有历史分钟数据**。5m/15m/30m/60m 只能自己在服务端把当天的 1 分钟序列聚合，且只能拿到「今天」这一根，历史分钟 K 一根都补不回来。

⚠ 另一个坑：`x` 字段是「把美东墙上时间当 UTC 编码的毫秒」，不是真实 UTC 时间戳。`9:30 AM ET` 的 `x` 折算出来是 `09:30Z`，要还原成真实时间必须再 +5 小时（冬令时）。写适配器时若直接 `new Date(x)` 会整体偏 5 小时。

### 3.4 延长时段 —— 个股有、指数没有

| 请求 | 结果 |
|---|---|
| `extended-trading?assetclass=stocks&markettype=pre` | ✅ 盘前汇总 + 逐笔明细 |
| `extended-trading?assetclass=stocks&markettype=post` | ✅ 盘后汇总（含 19:59 ET 的成交） |
| `extended-trading?assetclass=index&markettype=pre` | ❌ HTTP 200 + `Unsupported Asset Class` |
| `extended-trading?assetclass=index&markettype=post` | ❌ 同上 |
| `quote/COMP/after-hours?assetclass=index` | ❌ HTTP 404 |

配合 3.3 的观察（**指数 1 分钟序列从 09:30 ET 起，个股从前一日 21:00 起**），两条独立证据都指向同一结论：**纳斯达克官网不给指数的延长时段数值**。

> 未实测项：本次探测在美东 10:00–11:00（盘中）完成，没有在 16:00–20:00 ET 或隔夜时段实测过 index `chart` 尾部是否延展。要闭环请在美东 17:30 与次日 01:00 各跑一次 `node scripts/probe-nasdaq.mjs`，看 `summary.json` 里 `steps.intraday.COMP.firstLabel` 是否仍是 `9:30 AM ET`。

---

## 四、与本仓现有源对表（同一天 OHLC 差）

用 `data/kline/*.json` 的最后一根（2026-12-07）与纳斯达克同日对比：

| 标的 | 本地源 | 本地最后一根 | 纳斯达克同日 | 差值 |
|---|---|---|---|---|
| ixic | 腾讯行情 | O23920.16 H23971.64 L23720.29 C23826.04 | O23920.16 H23971.64 L23720.29 C23826.04 | **0 / 0 / 0 / 0** |
| ndx | 腾讯行情 | O26565.42 H26635.73 L26342.65 C26454.18 | O26565.42 H26635.73 L26342.65 C26454.18 | **0 / 0 / 0 / 0** |
| sox | 东方财富 | O8999.16 H9056.93 L8835.48 C8991.85 | O8999.16 H9056.93 L8835.48 C8991.85 | **0 / 0 / 0 / 0** |

**三者完全一致，逐字节对齐**。说明东财/腾讯的美股指数就是转播纳斯达克官方口径，换源不会产生口径漂移，这是本次最关键的正面证据。

**但量能是反的**：纳斯达克 `historical` 对指数返回 `volume: "--"`（只有 2000 年前后零星几天有值），而本仓 `ixic.json` 最后一根 `v=7,726,690,955`。换日 K 源会**丢掉全部量能柱**。`watchlist` 里 COMP 有当日总量（1,875,871,577），但那是当日快照，补不回历史。

---

## 五、工程约束

| 项 | 实测 |
|---|---|
| 本机直连 | ✅ 直连可用，**不走代理**（`HTTP_PROXY/HTTPS_PROXY/ALL_PROXY` 均为空；系统 IE 代理 127.0.0.1:7890 对 Node/curl 不生效）。出口 IP `124.115.173.159`（陕西西安 电信） |
| 落地节点 | Akamai：`api.nasdaq.com` → `e6982.dsca.akamaiedge.net` (95.101.254.217)，`Server: Kestrel` |
| 无 UA | 一次 `200`/378 ms，另一次 curl 直接 25 s 超时 → **必须带浏览器 UA**，不带时行为不稳定 |
| Cookie / 签名 | 不需要。响应会 `Set-Cookie: akaalb_ALB_Default=...`，但回不回传都不影响 |
| CORS | 响应头**没有** `Access-Control-Allow-Origin`，`OPTIONS` 预检 20 s 超时 → **浏览器不可直连** |
| 限流 | 30 次无间隔连发 **30/30 成功**，10.6 s，均 353 ms；未触发任何 403/429 |
| 延迟 | 波动大：批次请求 0.3–4.6 s（Akamai 边缘节点不同） |
| 响应体积 | 日 K 全量 1.0 MB（gzip 190 KB）；当日 1 分钟 6–7 KB（个股 119 KB） |
| GitHub Actions 出口 | **未实测**（需 push 才能跑 workflow，本轮不改代码） |

关于 Actions：本机是**中国电信 IP 直连就能通**，说明接口没有区域封锁；Actions 走美国 Azure 节点，理论上延迟更低。但这是推断，不是实测。要闭环，把 `node scripts/probe-nasdaq.mjs` 加进 `kline-minute.yml` 的一个 `workflow_dispatch` 步骤跑一次即可，产出与前文同格式。

---

## 六、数据质量陷阱（换源前必须处理）

1. **`fromdate` 边界会补一行 `open=0.00 / high=0.00 / low=0.00` 的脏行**。COMP 有 151 行、SOX 有 1,923 行。若直接写进 `bars`，周/月聚合的 `l` 会被拉成 0——本仓 `src/aggregate.mjs` 顶部注释记的就是这个坑（`csi300_1w` 被拉平）。
2. **SOX 在 1994-05-04 之前的 1,923 根是常量 479.49 + 全 0 的假数据**。不能用「根数最多」的 `longest=true` 直接取，必须先过滤。
3. **当日 bar 缺失**。本仓现在盘中能画出当天那根（东财实时 bar），换成纳斯达克后，当日 bar 得用 1 分钟序列自合成（open=9:30 首点、high/low=区间极值、close=末点）。
4. **指数没量能**（见第四节）。
5. **`x` 时间戳偏 5 小时**（见 3.3）。
6. **`openingPrice` 不可信**（见 3.1）。

---

## 七、与腾讯备源的对比

| 维度 | 腾讯 `ifzq.gtimg.cn` | 纳斯达克 `api.nasdaq.com` |
|---|---|---|
| 纳指/纳指100/道指/标普 | ✅ 全有（`usIXIC/usNDX/usDJI/usINX`） | 纳指系 ✅，**道指标普 ❌** |
| 费半 SOX | ❌ 无代码 | ✅ 1988 起（有效值 1994 起） |
| 日 K 根数 | `usIXIC` 8,891 根（1991-08 起）；`usNDX` 1,928 根 | COMP 9,999+ 根；NDX 7,854 根（1996 起） |
| 日 K 量能 | ✅ 有（ixic 7.7 B） | ❌ 指数为 `--` |
| 5m 分钟 | ✅ `mkline?m5` 320 根 | ❌ 无历史分钟 |
| 盘后/隔夜 | 未提供 | 个股 ✅ / 指数 ❌ |
| CORS | 无（同样需代理） | 无（同样需代理） |
| 编码 | GBK | UTF-8 JSON |

**结论**：纳斯达克在「历史长度」和「费半」上压过腾讯，在「量能」和「道指标普」上输给腾讯。两者都不能替代东财的分钟 K。

---

## 八、若采用，需要改的文件清单（仅清单，未动手）

按「日/周/月 K 主源换成纳斯达克 + 报价作第二源，分钟 K 保持东财」这个口径：

**新增**
- `src/nasdaq.mjs` —— 适配器：`watchlist` 批量、`historical` 分窗、`chart` 当日分钟；含 UA、去脏行、`x` 时区折算、重试与超时。

**改动**
- `src/sources.mjs` —— `INDICES` 三个美股条目加 `nasdaq: 'COMP'/'NDX'/'SOX'` 字段；`klineProviders()` 增加 `pushNasdaq()`（L1119 起的 provider 链）；`klineAvailable()` 的可用性判断。
- `src/quotes.mjs` —— `fetchBatchQuotes()` 美股分支改走 `watchlist`（或作为东财失败后的第二源，替换现在的腾讯兜底位次）。
- `src/kline.mjs` / `src/collect.mjs` —— 日 K 取数入口与写盘（`data/kline/<key>.json`、`_1w`、`_1M` 由 `aggregate.mjs` 从日 K 聚合，不用单独接）。
- `scripts/update-kline-full.mjs` —— `_full.json` 的源优先级与分窗拉取。
- `src/kline-guard.mjs` —— 覆盖守卫阈值：SOX 从 109 根变 9,000 根会被现有的「根数骤变」规则拦下。
- `src/quote-finalize.mjs` —— 收盘定稿（美股仍 16:00 ET）。
- `worker/worker.js` —— 若要浏览器拿到纳斯达克数据，必须在 `macro-news-proxy` 里加一条 `/nasdaq/*` 转发（浏览器无 CORS 直连不了）。
- `assets/market.js` —— L377 起的东财浏览器直连逻辑需保留（或改成打 Worker 的 nasdaq 路由）。
- `docs/minute-kline.md`、`docs/day-boundary.md` —— 记录「分钟 K 只有东财一个源」「美股日 K 当日 bar 靠自合成」。
- `README.md` —— 数据链路说明。

**不要动的**
- `src/em.mjs` 的限速/熔断框架 —— 反而应该被 `nasdaq.mjs` 复用（照抄一份独立的 breaker 组）。

---

## 九、风险与回退

| 风险 | 影响 | 回退 |
|---|---|---|
| `historical` 的脏行（open=0）混进 `bars` | 周/月 K 的 `l` 被拉成 0，图形塌掉 | 写入前过滤 `o>0 && h>0`；保留现有 `kline-guard` |
| 指数无量能 | 前端量能柱消失 | 量能继续取东财，OHLC 取纳斯达克（**混源**，需在 `klineNote` 如实标注）；或维持东财不动 |
| Akamai 延迟抖动（0.3–4.6 s） | 采集超时 | 沿用 `em.mjs` 的退避 + 熔断，超时给到 15 s |
| 接口非公开契约，随时可能变 | 全链路失效 | provider 链保持「东财 → 腾讯 → 纳斯达克」或「纳斯达克 → 东财」，任一存活即可 |
| 浏览器 0 CORS | 客户端拿不到 | 全部经 Worker 代理；或继续走服务端预生成 + 静态 JSON（现网 `data/kline/*.json` 就是这个模式） |

**推荐落地顺序**（如果后续要做）：先只把**费半 SOX 的历史**补上（唯一一个纯增量、无回归的收益：109 根 → 9,000 根），再谈日 K 换源，最后才考虑报价。分钟 K 不要碰。

---

## 十、复跑方法

```bash
# 常规探测（约 40 s）
node scripts/probe-nasdaq.mjs

# 追加 30 次连发限流测试（约 +11 s）
BURST=30 node scripts/probe-nasdaq.mjs

# 换输出目录
OUT=tmp/nasdaq node scripts/probe-nasdaq.mjs
```

产物：`docs/nasdaq-probe/run.log`（人读日志）、`summary.json`（结构化结论）、`raw/*.json`（每个请求的原始响应，含失败记录）。

本轮原始输出摘要（出口 IP `124.115.173.159`，美东 10:44–10:46）：

```
=== 2. 标的覆盖 ===
 COMP    ✔ NASDAQ Composite Index | 23,846.67
 NDX     ✔ NASDAQ-100 | 26,498.92
 SOX     ✔ PHLX Semiconductor Sector | 8,918.65
 DJI     ✘ Symbol not exists.
 SPX     ✘ Symbol not exists.
=== 4. 日 K 历史 ===
 COMP: 9999 行 (total=10894) 3364ms 1044KB | 最旧 1988-03-17 | open=0 占位行 151 根
 NDX : 7854 行 (total=7854)  2178ms 829KB  | 最旧 1996-06-06 | open=0 占位行 269 根
 SOX : 9999 行 (total=12141) 1774ms 998KB  | 第一根有效 1994-05-04 | open=0 占位行 1923 根
=== 5. 当日分钟 ===
 COMP: 75 点, 首 9:30 AM ET   末 10:44 AM ET
 AAPL: 768 点, 首 9:00 PM ET  末 10:45 AM ET
=== 10. 连发限流 ===
 30/30 成功，总耗时 10.6s，均 353ms/次
```

---

## 十一、实施结果（2026-12-09）

按本报告第八节落地了**只补 1d/1w/1M 历史**这一条，其余（报价换源、分钟 K、延长时段、23/5 时钟）一律没动。

### 11.1 补了多少根、起始日期

| 文件 | 补前 | 补后 | 增量 | 新起点 | 来源 |
|---|---|---|---|---|---|
| `ixic.json` | 8,892 | 10,566 | +1,674 | 1991-08-12 → **1985-01-02** | 腾讯 + 纳指 COMP |
| `ndx.json` | 1,929 | 7,583 | +5,654 | 2019-04-08 → **1996-06-06** | 腾讯 + 纳指 NDX |
| `sox.json` | 110 | 8,075 | +7,965 | 2026-07-06 → **1994-05-04** | 东财 251.SOX + 纳指 SOX |
| `ixic_1w` / `ixic_1M` | 1,843 / 425 | 2,189 / 504 | +346 / +79 | 1985-01-04 / 1985-01-31 | 纳指周/月聚合 |
| `ndx_1w` / `ndx_1M` | 1,007 / 324 | 1,590 / 367 | +583 / +43 | 1996-06-07 / 1996-06-28 | 自有日 K 聚合 |
| `sox_1w` / `sox_1M` | 22 / 6 | 1,691 / 390 | +1,669 / +384 | 1994-05-06 / 1994-05-31 | 纳指周/月聚合 |
| `*_full.json` | 8,891 / 1,928 / 109 | 10,565 / 7,582 / 8,074 | 同左 | 同上 | 生产 Actions 跑出来的 |

`_full` 那三份是**生产链路自己写出来的**（kline-full workflow 跑了新代码），不是本地补的 —— 等于顺带证明了 Actions 出口可用。

### 11.2 逐字段核对（与补前文件比较）

三份日 K：重叠段 OHLC **不一致 0 根**、成交量丢失 **0 根**、旧根缺失 **0 根**、末根逐字段完全一致
（ixic `2026-12-08 23899.27/24026.10/24086.85/23804.60 v=7790792612`、ndx、sox 同理）。

六份周/月：OHLC 不一致 0、成交量丢失 0。「旧根缺失」只出现在**同一周期换 `t`** 的少数几根上
（`2002-03-28→03-29`、`2011-04-07→04-08`、`2026-12-04→12-07`），这是 2.28.0 就定下的「一个周期只能有一根、
`t` 取桶内最后一根日线」口径，值本身没变。

### 11.3 量能怎么保住的

纳指官网对指数**不给 volume**（`--`），所以做了三件事：

1. `extendHistory`（新）只往左追加、**重叠段旧值优先** ⇒ 现网 4,959 根有量的 ixic 日 K 一根没动；
2. `WM_FROM_DAILY` 给 ndx 换成新的 `union-old` 模式（重叠段也保旧值）—— 否则用「没量的日 K」聚合出来的
   周/月会整份 `v=0`（实测 `_1w` 1,007 根里 606 根、`_1M` 324 根里 230 根被抹平）；
3. `collapsePeriodDuplicates` 收敛同周期时取**同周期内成交量最大值**，避免「官网没量的那根」顶掉旧量
   （`ixic_1w` 2011-04-08 那根的量 `7,464,089,984` 就是这么保住的）。

副产品：SOX 在 1995-02-22 ~ 2001-03-16 段官网**是给量的**（945 根），东财 251.SOX 原本整份 `v=0` ⇒ 这一段是净增。

### 11.4 时间戳偏移

`parseNasdaqDate` 只做字符串 `MM/DD/YYYY → YYYY-MM-DD`，**不构造 Date**，绕开「美东墙上时间当 UTC」的 5 小时错位；
分页用的 `shiftDay`/`todayEt` 是纯 UTC 数学与 `Intl` 的 `America/New_York`。入库后 `1985-01-02`、`1994-05-04`
等起点与官网 `oldest` 逐日对齐。

### 11.5 根数守卫怎么适配的（不是放宽）

- 新增 `extendHistory`：补历史源的语义是「只加长、不改旧」，与 `decideBars` 的「新序列该不该覆盖旧序列」是两件事；
- SOX 的 `SHORT_HISTORY_KEYS` 白名单**清空**（原 `new Set(['sox'])`）—— 语义是收紧：现有 8,074 根必须过
  `MIN_BARS=1050`，哪次纳指取不到、只剩 109 根就该被拒写，而不是靠白名单放行；
- 代价与理由记在 `src/kline-guard.mjs` 注释里：若直接走 `decideBars` 的 `longer` 分支，会改错 ixic 193 根收盘
  （最大 1.7284% @2009-11-25，官网把 11-27 的值抄给了 11-25）。

### 11.6 GitHub Actions 出口实测

一次性 workflow `.github/workflows/nasdaq-egress-probe.yml` 跑出来的结论（产物在 `docs/nasdaq-probe-actions/`）：

```
出口 IP  3.41.210.121（美国 弗吉尼亚 阿什本 · amazon.com），HTTP_PROXY 为空
COMP/NDX/SOX  watchlist 全部 OK；DJI/SPX/NDX100/IXIC 仍是 Symbol not exists
historical      COMP 1,069,550 B / 4,185 ms / total 10,894 行，NDX 848,912 B / 7,854 行
CORS            access-control-allow-origin 缺省（null）⇒ 只能服务端取
无需 UA         返回 200（但适配器仍然始终带浏览器 UA）
```

结论：**出口可用**，且 kline-full 当天就用它写出了三份 `_full.json`，不是「本地能通就当能通」。

