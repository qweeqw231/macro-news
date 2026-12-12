# 热点图谱归档视图（3.10.0）设计

> 2026-12-12。把「基于每日热点的可视化」并入本站，作为第 7 个视图 `#view-graph`。
> 产物是**按新闻日归档的不可变 JSON**（write-once），不是部署期临时算出来的页面；
> 同一天重算必须得到同一个东西，归档后不再被后续重算覆盖。
> 本文是实现前的定稿：凡是需要现场判断的地方已给出取舍与推荐值，实现期不再二次决策。

## 0. 决定

### 0.1 结论

1. **并入现有站点**，新增第 7 个视图 `#view-graph`（导航文案「图谱」，位于「宏观」之后），不新建独立项目。
2. **不用「LLM 每天写一个 HTML」**。渲染由一份固定前端负责；数据分两层：机械层确定性计算，归档层按日 write-once。
3. **归档进 git**，每天一个文件、写完不再改。体积由 §2.3 的保留窗口锁死，不靠「以后再说」。

### 0.2 为什么不用 LLM 每天写 HTML

- **不可回归**：每天一个手写页面，样式、布局、口径都在漂，没法逐日对比，也没法写测试断言「12-10 的热度排名应是什么」。
- **口径不可审计**：LLM 写 HTML 时，热度和涨跌是「生成时顺手算的」，换一次模型就换一套数；同一天重跑会得到不同结果，与归档的不可变性直接冲突。
- **成本与失败面**：13 主题 × 1300+ 条新闻，逐条理解再产页面，每次都要模型调用与重试；本站「无后端、JSON in git、Actions 采集」的边界撑不住。
- **正确做法**：口径下沉到脚本（固定词表 + 固定窗口），渲染下沉到一份前端。模型最多在「事件节点的人话摘要」这种非数值字段上做辅助，且必须落成 JSON 字段、参与归档，**不参与页面结构与数值**。

### 0.3 为什么并入（实测）

1. **数据已在仓内。** 原型 `meta.coverage` 里 12-10 的 1563 条与 `data/archive/2026-12-10.json` 的 items 数逐位一致；16 个标的全有现成链路（`data/kline/` 覆盖 brent/btc/ndx/sh_comp/usdcny/dxy/csi300/chinext/sox/xau/xag，`us10y` 在 `src/macro-series.mjs`、`cgb1y` 在 `src/portfolio.mjs`、`sge_au9999` 在 `src/pm-gate.mjs`、两只 ETF 在 `src/etf.mjs`）。独立项目等于把采集重做一遍。
2. **量级小。** 单日归档实测 **16.7 KB 紧凑**（§2.2），生成耗时 < 1 s（全量 archive 扫描 0.92 s、11 个标的日线 0.14 s）；相对现有部署 41~47 s 可忽略。
3. **改造面已知且有先例。** 视图四处注册、asset 缓存串、README 页签数，宏观视图（2.36.0）已完整走过，清单见 `2026-11-22-macro-view-design.md`。
4. **不拖累既有功能。** 检索索引仍由 `build-search.mjs` 部署期现算，图谱只写自己的目录；唯一新增外部依赖是 ECharts，按需注入、不进首屏。

**不选独立项目的具体代价**：要么运行时跨站拉取（`https://qweeqw231.github.io/macro-news/data/archive/<day>.json` 实测返回 `Access-Control-Allow-Origin: *`，可行，但每进一次图谱页要拉 1.3 MB 原始新闻、在浏览器里对 1300+ 条做关键词匹配），要么自建定时快照（等于复制新闻日、去重、标的 key、主题词典，两套口径必然漂移），另加一套 workflow / 部署 / 版本号 / 文档 / asset 锁。

### 0.4 会让这个结论翻转的条件

出现以下任一条，改为独立项目：

1. **生成需要后端能力**：主题标注改成逐条 LLM 打标（1300 条/天，需要 key、配额、重试、缓存），或需要时序库支持任意区间查询。
2. **归档量级跨线**：单日归档 > 200 KB、年度增量 > 50 MB，或让发布体积从当前约 355 MiB 顶到 500/700 MiB 线（对应触发点：§2.3 的年度复核连续两次超限）。
3. **图谱需要独立品牌/权限/受众**：对外研报式产物、独立域名、不同技术栈。
4. **消费方不止 macro-news 一个**：要作为独立产品对外提供 API 或被其它站点嵌入。

## 1. 两层结构

| 层 | 内容 | 谁产生 | 特性 |
|---|---|---|---|
| **机械层** | 主题命中、事件节点、传导边、相关性、涨跌 | `src/graph-build.mjs` 纯函数 | 同输入 → 同输出，不引入模型，可单测 |
| **归档层** | `data/graph/day/<新闻日>.json` | `scripts/build-graph.mjs` | 一天一份，write-once，已归档不覆盖（目录按粒度分组，本期只有 `day/`，见 §7） |
| 配置层 | 主题词典、传导假设、相关边清单 | `src/graph-themes.mjs`、`src/graph-transmissions.mjs` | 人工维护，随代码评审 |
| 索引层 | `data/graph/index.json` | 生成器 | 可变元数据，记录可用日、生成时间、口径版本 |

### 1.1 机械层的确定性判据

- 全部输入是**已落盘的静态数据**：`data/archive/<day>.json`、`data/kline/<key>.json`、`data/macro/*.json`、`data/quotes.json`，加上两份配置。
- 不读系统时钟做业务判断（除 `generatedAt` / `archivedAt` 两个时间戳字段），不读网络，不读随机数。
- 阈值、窗口、权重全部是 `src/graph-build.mjs` 里的顶层常量，不散落在函数里。
- **验收判据**：同一输入跑两次，除 `generatedAt` / `archivedAt` / `backfillAt` 之外，序列化结果逐字节相同（测试 §8.1 直接断言）。

### 1.2 归档层的 write-once 规则

- 目标文件已存在 ⇒ **跳过，不改写**，即使本次算出的数值不同（可能是数据修复或词典变更，见 §4.6）。
- 唯一的改写入口是显式 `--recheck <day>`：人工执行、必须在 PR / commit message 写明原因，并同步升 `calcVersion`。日常定时任务与部署期补洞都**不带**这个参数。
- 文件内带 `archivedAt`（首次归档时间）与 `calcVersion`；改写（recheck）时保留 `archivedAt` 原值、增加 `recheckedAt` 与 `recheckReason`。
- 删除（超出保留窗口）是唯一允许的破坏性操作，规则见 §2.3。

## 2. 产出物与体积（实测）

### 2.1 文件清单

| 文件 | 内容 | 进 git | 变更频率 |
|---|---|---|---|
| `data/graph/day/<新闻日>.json` | 单日图谱，一天一份 | **是** | 每新闻日 +1，之后不再变 |
| `data/graph/index.json` | 按粒度分组的可用日、状态、归档时间、口径版本、体积（结构见 §7.2） | **是** | 每次归档后重写一次 |
| `src/graph-themes.mjs` | 13 个主题 + 词表 | 是 | 人工，低频 |
| `src/graph-transmissions.mjs` | 10 条传导假设 + 14 对相关边 | 是 | 人工，低频 |

### 2.2 单日体积实测

用原型里 2026-12-10 / 12-11 的真实数据（13 主题、26 事件、16 标的、10 传导、14 相关 = 79 节点 / 24 边）按本节 schema 重排后实测：

| 日期 | 节点 | 紧凑 JSON | 美化 JSON | gzip |
|---|---|---|---|---|
| 2026-12-10 | 79 | **16.7 KB** | 25.9 KB | 4.6 KB |
| 2026-12-11 | 79 | **18.0 KB** | 28.1 KB | 5.1 KB |

- 其中事件段占 6.4 KB（26 条）。
- 定稿口径是**每主题 3 条事件（39 条/天）**并带真实 `url`：事件段约 9.6 KB，`url` 约 +2.3 KB ⇒ **单日归档按 24 KB 估**（紧凑、不美化，一行一个文件，便于 diff 与 delta）。
- 上限判定按 **60 KB/天**（实测值的 2.5 倍余量，覆盖主题词表扩充与事件增多）。

### 2.3 保留窗口、年增与 git 对照

| 指标 | 数值 | 说明 |
|---|---|---|
| 单日归档 | 24 KB | §2.2 |
| **页面可访问窗口** | **最近 180 个新闻日** | 工作树稳态 ≈ **4.3 MB** |
| 年增（git 历史） | **365 × 24 KB ≈ 8.6 MB/年** | write-once ⇒ 每天一份新内容，delta 压缩比接近 1:1 |
| 当前 git `size-pack` | **276.75 MiB**（clone 黄 150 / 红 250，**已越红线**） | 4.3 MB = +1.5%；8.6 MB/年 = **+3.0%/年** |
| 当前发布体 | 约 355 MiB（1 GB 硬线约 35%） | +4.3 MB = **+1.2%**，对每次部署上传的增量约 +1.2 MB（zip 压缩比约 27%） |

**对照结论（写清取舍）**：

- **全量不裁剪会把线推得更远**：无窗口时工作树每年 +8.6 MB、五年 +43 MB，发布体与每次部署上传同步变胖，没有上限。
- 所以定死窗口：**工作树只留最近 180 个新闻日**，更早的从仓库删除（页面表现见 §2.5）。这样**工作树与发布体是常数 4.3 MB，不再增长**。
- 但要如实写明：**git 历史仍会按约 8.6 MB/年增长，删工作树文件不会让 clone 包变小**。这是选择「归档进 git」必须一起接受的代价，相对 276.75 MiB 是 **+3.0%/年**，可控，**因此不为它改写历史**。
- 复核机制：`scripts/capacity.mjs` 增加 `graph_archive_mib` 与 `graph_archive_mib_per_year` 两项；年度增量连续两次周报 > **10 MB/年**，或单日归档 > 60 KB 成为常态，就触发 §0.4 第 2 条重新评估（届时的手段是把归档整体搬回 Pages artifact，即放弃「归档进 git」）。
- 反过来若需要压缩 git 侧：**不要**删归档再提交（历史还在），只能改历史或迁移存储——这属于另一次决策，本期不做。

### 2.4 单日超限的裁剪顺序

单日超过 60 KB 时按下列顺序裁，裁完仍超就继续下一档，**全自动、不询问**：

1. 事件节点每主题 3 → 2 → 1 条（全天 39 → 26 → 13）。
2. 主题 `sources{}` 只保留 Top 5 来源，其余合并为 `others`。
3. 相关边 `note` 截断到 40 字。
4. 主题 `status[]` 只保留优先级最高的 1 个（新上榜 > 新进前十 > 升温/降温）。
5. 仍超 60 KB ⇒ 当日只保留主题层 + 标的层，`meta.degraded = ["events","transmissions","correlations"]`，并在页面该日顶部显示「本日归档已降级」。

裁剪结果写进 `meta.trimmed: ["events:2","sources:5"]`，便于回看。

### 2.5 被裁掉 / 已降级的日期在页面上是什么表现

- **超出保留窗口**：`index.json` 仍保留该日条目，但 `status: "pruned"`、`file: null`。页面表现：
  - 该日**不进可用日集合**（§7.4 的 `days`），前/后按钮直接跨过它，不会停在空白；
  - 带 `#view-graph/<该日>` 打开 ⇒ 规范到最近可用日并提示「<该日> 已超出 180 天保留窗口，已显示最近的 <实际日>」；
  - 页脚固定提示「图谱保留最近 180 个新闻日，更早日期请到「归档」看要闻流」；
  - 前端**不发请求**（避免 404 噪音）。
- **当日降级**：该日可正常进入，主题层与标的层照常渲染，隐藏的层在筛选里置灰并标「本日无此层」；页脚显示「本日归档已降级：events / transmissions / correlations」。
- **当日裁剪**：正常渲染，页脚追加一行「本日归档已裁剪：事件 2 条/主题、来源 Top 5」。
- 三种状态都不影响要闻流（`data/archive` 全量仍在，归档页照旧可读）。

## 3. 两份人工资产（边界）

这两份是图谱**唯一需要人维护**的内容，其余全部由数据推出。都放 `src/`，随代码评审，改动即触发 `calcVersion` 升位（§4.6）。

**`src/graph-themes.mjs`** — 13 个主题的词表。key 与 name 定稿如下（沿用原型，**勿改名**，前端筛选与配色依赖 key）：

| key | name | key | name |
|---|---|---|---|
| `ai` | AI/科技 | `fx` | 人民币/外汇 |
| `cewc` | 中央经济工作会议 | `tariff` | 关税/贸易 |
| `ashare` | A股/资本市场 | `geo` | 地缘/冲突 |
| `consume` | 消费/内需 | `oil` | 原油/能源 |
| `bank` | 银行/金融 | `gold` | 黄金/贵金属 |
| `fiscal` | 财政/债市 | `fed` | 美联储/美国货币政策 |
| `pboc` | 央行/中国货币 | | |

- 每个主题配 `keywords[]`（标题+摘要多标签命中用）与 `short`（图上标签，≤5 字）。
- 词表**只增不删**；下线一个词必须在 commit message 写明原因并升 `calcVersion` minor。

**`src/graph-transmissions.mjs`** — 10 条传导假设（`source` 主题 key、`target` 标的 key、`expect` `1`/`-1`、`label`）：

| 源 | 目标 | expect | label |
|---|---|---|---|
| `fed` | `xau` | -1 | 加息→金价承压 |
| `fed` | `ndx` | -1 | 加息→成长股承压 |
| `fed` | `btc` | -1 | 加息→风险资产承压 |
| `cewc` | `sh_comp` | 1 | 稳增长→A股 |
| `cewc` | `usdcny` | -1 | 宽松→人民币走强 |
| `pboc` | `cgb1y` | -1 | 降准降息→收益率下行 |
| `tariff` | `csi300` | 1 | 休战→出口链 |
| `geo` | `brent` | 1 | 地缘升级→油价 |
| `ai` | `etf_159819` | 1 | AI融资担忧→AI链 |
| `ai` | `ndx` | 1 | AI担忧→纳指 |

标的 16 个（key 与 `data/quotes.json` / `data/kline/` 同名）：`xau` `xag` `brent` `btc` `dxy` `us10y` `usdcny` `cgb1y` `ndx` `sox` `sh_comp` `chinext` `csi300` `sge` `etf_159819` `etf_560280`。

相关边 14 对（顺序不影响展示）：`xau-ndx` `xau-us10y` `btc-ndx` `csi300-brent` `brent-us10y` `sh_comp-dxy` `usdcny-dxy` `xau-xag` `sh_comp-csi300` `ndx-sge` `usdcny-brent` `xag-ndx` `dxy-us10y` `sh_comp-sge`。

## 4. 生成与定时

### 4.1 生成器接口

`scripts/build-graph.mjs`（只做 IO 与循环，纯函数在同名 `src/graph-build.mjs`）：

| 参数 | 语义 |
|---|---|
| 无参数 | 生成**前一新闻日**的归档；已存在则跳过 |
| `--day YYYY-MM-DD` | 指定单日 |
| `--backfill N` | 从最近已归档日往前补 N 天缺失（默认 0，定时任务用 3） |
| `--recheck <day>` | 强制重算已归档日（唯一改写入口，人工用） |
| `--dry-run` | 只打印将要写/删的文件 |
| `--granularity day` | 粒度分派，本期只接受 `day`；传 `week` / `month` / `year` 直接报「本期只实现日粒度」并 `exit 2`（§7.3） |

输入：`data/archive/<day>.json`、`src/news-day.mjs`（不收口新写切日逻辑）、`data/kline/<key>.json`、`data/macro/*.json`、`data/quotes.json`。

### 4.2 定时任务

新增 `.github/workflows/graph.yml`，与采集/快照线**互不干扰**：

| 项 | 定稿 |
|---|---|
| 触发 | `schedule: cron '10 1 * * *'`（= 北京 **09:10**，新闻日 08:00 收口后 70 分钟，与早报同一时间段）+ `workflow_dispatch`（带 `backfill` 输入，默认 3） |
| 并发 | `concurrency: group: macro-news-graph`，与 `macro-news-snapshot` 等各自独立（沿用既有约定） |
| 步骤 | checkout（`fetch-depth: 0`）→ `node scripts/build-graph.mjs --backfill ${{ inputs.backfill || 3 }}` → `bash scripts/push-data.sh data/graph MSG_PREFIX="data: 图谱归档"` |
| 权限 | `contents: write`、`actions: write`（`push-data.sh` 成功后 dispatch `pages.yml`，与快照线一致） |
| 时长 | 预计 < 60 s（实测生成 < 1 s，其余为 checkout 与推送） |

- 为什么单独一条 workflow 而不是塞进 `collect.yml`：采集是 15 分钟一轮的写数据竞争方，图谱是**日级一次性**产物；混进去会让每天 96 次采集里出现无意义的图谱重算，也会把「图谱口径」与「采集口径」的失败语义绑在一起。
- 为什么不复用早报那条外部任务：早报由外部 LLM 任务在约 09:05 产出，没有仓库内的调度面可挂。选 **09:10** 是**时段对齐而非共享进程**——两者都落在「新闻日已收口、早报刚出、A 股开盘（09:30）前」的同一时段，互不依赖，早报失败不影响归档，反之亦然。

### 4.3 补写语义（对齐周期报告的 backfill）

- 归档 JSON 顶层带 `backfill`（boolean）与 `backfillAt`（string|null），字段名与语义对齐 `docs/periodic-report.md` 里周期报告的 `backfill` / `backfillAt`：`backfill=false` 时 `backfillAt` 必须为 `null`。
- 判定：**生成日 == 归档日** ⇒ 正常归档，`backfill: false`；**生成日 > 归档日** ⇒ 补写，`backfill: true` 且 `backfillAt` = 本次生成时间。
- 补写只补**缺失日**（文件不存在），不碰已有归档；`--backfill N` 的扫描范围是「最近 N 个新闻日」，遇到已存在的文件直接跳过。
- 失败次日补：`graph.yml` 失败后不重试（避免与采集线的 push 冲突），由次日凌晨的 `--backfill 3` 覆盖——**最多 3 天的空窗自动愈合**；超过 3 天需要人工 `--backfill 30`，且写进 CHANGELOG。

### 4.4 部署期职责

- `pages.yml` 在 `build-search` 之后加一步：`node scripts/build-graph.mjs --backfill 3`，**只补最近 3 天缺失或从未归档的日期，绝不覆盖已有归档**。
- 该步 `continue-on-error: true`：图谱失败不阻断发站（旧归档随工作树一起发布，前端照常有数据）。判据同 `build-home`：图谱是门面展示，不是检索入口；`build-search` 失败要拦，图谱失败不该让整站发不出去。
- 部署期不负责渲染 HTML、不生成页面，只保证 `data/graph/` 里「该有的日都在」。

### 4.5 失败退路

- 单日失败跳过该日并 `console.error`，**不写半成品**：先写 `*.tmp` 再 `rename`（与 `kline-lock` 的原子写一致）。
- 缺少 kline 的日仍生成主题/事件层，`meta.degraded: ["instruments"]`，不因行情缺失而整天失败。
- 连续失败时保留上一版（`continue-on-error` + write-once 的天然结果），`index.json` 不因失败而回退。
- 写入顺序：**先写日文件，再重写索引**；索引里的 `bytes` 取写完后的实际大小。

### 4.6 口径版本 `calcVersion`

- 格式 `g<major>.<minor>.<patch>`，首版 **`g1.0.0`**。
- 升位规则：**词表 / 阈值 / 事件取法 / 相关性窗口**变化 ⇒ minor +1；**schema 字段增删改** ⇒ major +1；注释、日志、无行为重构 ⇒ 不动。
- 每个归档文件带 `calcVersion`；`index.json` 汇总 `calcVersions: { "g1.0.0": 178, "g1.1.0": 2 }`。
- 词典或阈值变了，旧文件**不重算**（write-once）。页面在明细里标注「该日按 g1.0.0 归档」，页脚显示当前口径版本；要统一口径只能人工 `--recheck` 并写原因。
- 这一条就是「词典变了要能识别旧文件并说明」的落地方式：版本不同即视为不同口径，不做静默混读。

## 5. 口径（定稿）

| 项 | 定稿 |
|---|---|
| 新闻日 | 北京 08:00 → 次日 08:00，直接调 `src/news-day.mjs` 的 `newsDay` / `newsDayStart`；与归档文件名、早报窗口同源 |
| 主题热度 `heat` | 当日该主题 `keywords` 在**标题 + 摘要**中的多标签命中条数（一条新闻命中多个主题时，每个主题各计 1）；命中 0 的主题不进图 |
| `share` | `heat / 当日全部主题命中总数 × 100`，保留 2 位 |
| `rank` / `rankPrev` | 按 `heat` 降序名次；`rankPrev` 取前一新闻日名次，无前一日则 `null` |
| `deltaPct` / `deltaPp` | `(heat - prevHeat) / prevHeat × 100`；`prevHeat = 0` 时 `null`（不写 0，避免假持平） |
| `status[]` | `升温`（`deltaPct ≥ +15`）、`降温`（`≤ -15`）、`新进前十`（`rank ≤ 10` 且 `rankPrev > 10`）、`新上榜`（`prevHeat = 0`）；阈值是 `src/graph-build.mjs` 常量 |
| `topSourceShare` | 单一来源占该主题命中的最高占比，用于识别「一家之言」主题 |
| 事件节点 | 每主题取 `weight` 最高的 **3 条**（`weight` = 命中词数 × 来源权重，同分按 `ts` 倒序），主题内去重同标题；全天上限 **40** |
| 标的涨跌 `chg` | `close(barDay) / close(前一根 bar) - 1`，单位 %；`barDay` = kline 中 ≤ 新闻日 的最后一个交易日（休市顺延，实际日期写进 `barDay` 供审计）。**不新造 08:00 切片**，一律以 kline 日线为准 |
| 传导 `verdict` | `sign(chg) == expect` ⇒ `对上`；相反 ⇒ `背离`；`chg = 0` 或缺失 ⇒ `中性` |
| 相关性 | `rhoShort` / `rhoMid` / `rhoLong` = 两标的日收益在最近 **20 / 60 / 250** 个**重叠交易日**上的 Pearson 相关系数（字段名按短/中/长窗命名，扩粒度只换窗口不换名，见 §7.5）；重叠点 < 20 ⇒ 该窗口 `null`、不出边。日收益用 `close` 对数收益 |
| `note` | 每条相关边一句人话结论（符号翻转、极端值、样本不足），由固定模板拼出，不调模型 |
| 覆盖度 `coverage` | `count` = 当日 items 数；`hours` = 24 − 缺失小时数；`pct = hours / 24 × 100`；界面必须显示，避免把不完整日当完整日读 |
| 免责声明 | `meta.disclaimer` 固定为「图谱为新闻与行情的派生视图，不构成投资建议」 |

## 6. 前端（已确认）

### 6.1 视图注册（四处同步，缺一处就红）

1. `index.html`：顶部 `.tab[data-view="graph"]`（文案「图谱」，置于「宏观」后）+ 底部 `.mnav-item` + `<section class="view" id="view-graph" hidden>`。
2. `assets/app.js` 的 `VIEWS` 加 `'graph'`。
3. `assets/app.js` 的 hash 正则 `#view-(home|feed|market|macro|graph|archive|sources)`；`#view-graph/<新闻日>` 子段由 §7.4 解析。`assets/home-route.js` 的 `parseRouteHash` 已允许 `[A-Za-z0-9_-]*` 子段（日期串天然匹配），**不需要**改白名单；非日期子段（`#view-graph/fed`）由页面按 §7.4 规范回可用日。
4. `assets/home-route.js` 的 `VIEWS` 同步（首帧判定那份，必须与 app.js 同源）。

配套机械项：`scripts/asset-version-guard.mjs --write` 重算 `assets-version.lock.json` 并在 `index.html` 引用上写 `?v=`；`scripts/doc-numbers.mjs` 从 index.html 数页签，`README.md` / `README.en.md` 的「6 个页签」要改成 7，否则 `doc-check.yml` 直接红。

### 6.2 ECharts 按需注入

- 站点现有图表全是手写 canvas（`fed-chart` / `kline` / `macro-chart` 均 `getContext('2d')`），**不新增框架级依赖**；只为这一视图引入 `assets/echarts.min.js`（单文件，沿用原型版本，约 941 KB）。
- **不进首屏**：`index.html` 不写 `<script>`，由 `assets/graph.js` 首次切到 `#view-graph` 时注入 `<script src="assets/echarts.min.js?v=<GRAPH_ASSET_V>">`，`onload` 后初始化，仅在内存记「已加载」。
- 因为不写进 index.html，`asset-version-guard` **不覆盖**这个文件（它只校验 index.html 引用的资源）。缓存串由 `graph.js` 的常量 `GRAPH_ASSET_V` 手工维护，换 ECharts 版本必须同步改它。
- 注入失败（离线、被拦截）：视图内显示「图表库加载失败，请刷新」；层筛选与右侧详情仍可用（只依赖 `data/graph/*.json`）。
- 移动端：宽度 < 600 时关闭节点常显标签、自动切 `layout:'circular'`。

### 6.3 布局与交互

- 桌面三段：左 270 px 层筛选 + 图例 + 口径说明，中图，右 318 px 当日卡片 + 详情。手机单列：图在上，筛选折叠，详情用底部抽屉。
- 层筛选三开关：热点层（主题+事件）、传导层（假设边）、互作用层（相关边）；默认全开；状态存 `uiState.graph`，同标签刷新恢复（与 kline 一致，不写进 URL）。
- 顶部日切换：`‹ 前一新闻日` + 日期选择（`<input type="date">`，`min` / `max` 取可用日两端）+ `后一新闻日 ›`，候选来自归档索引里的**全部可用新闻日**（§7.4）。缺失的新闻日（周末、数据缺口、已裁剪日）直接跳过；选到无归档的日期给明确提示并规范到最近可用日。控件**只在 `enabled` 的粒度分组内渲染**，本期只有日粒度。
- 标题与口径行随日同步：`h1` 显示「热点 · 传导图谱 · <新闻日>」，副标题显示「新闻日 <新闻日> · 截至 <次日> 08:00 · N 条 · 覆盖 X%」。日期、图谱数据、右侧当日卡片、页脚必须在**同一次渲染**里一起换，不允许只换图不换标注。
- 点击节点：主题 → 热度 / 来源分布 / 名次变化 / 关联事件；标的 → 当日涨跌 / 关联传导边及相关边。点击边：`label`、`verdict`、两侧数值。
- 空态：`index.json` 无可用日 ⇒「暂无图谱归档」；某层降级 ⇒ 该层筛选置灰并标「本日无此层」。

### 6.4 归档信息必须显式显示

页脚固定一行，三段缺一不可：

```
本日图谱归档于 2026-12-12 09:10（补写）· 口径 g1.0.0 · 新闻日 2026-12-11 08:00→08:00 · 覆盖 100% · 不构成投资建议
```

- `归档于 <archivedAt>`：用归档时间，不是页面打开时间；`backfill: true` 时加「（补写）」。
- `口径 <calcVersion>`：与当前前端期望版本不一致时，追加「（旧口径，按 g1.0.0 归档）」。
- 裁剪/降级状态按 §2.5 追加一行。

## 7. 粒度与扩展位（本期只实现日粒度）

本期只产出**日粒度**归档。周/月/年不实现、不产出、页面不出现入口，但下面五处落点已定死，将来扩粒度不再重新设计。

### 7.1 归档 schema 里的粒度表达

- **路径即粒度**：`data/graph/day/<YYYY-MM-DD>.json`、`data/graph/week/<YYYY-Www>.json`、`data/graph/month/<YYYY-MM>.json`、`data/graph/year/<YYYY>.json`。本期仓库里只有 `day/`，其余三个目录不创建。
- 每份归档的顶层多一个粒度字段与周期区间，字段名与 `docs/periodic-report.md` 的周期报告**同构**（`type` / `from` / `to` / `coverage` / `backfill`）：

| 字段 | 日粒度取值 | 周/月/年含义 |
|---|---|---|
| `meta.granularity` | `"day"` | `"week"` / `"month"` / `"year"`，前端据此选解释口径（§7.5） |
| `meta.type` | `"day"` | 与周期报告的 `type` 同值域 |
| `meta.from` / `meta.to` | 同一新闻日键 | 周期首/末**新闻日键**（不是自然日，与周期报告的 `from`/`to` 一致） |
| `meta.fromAt` / `meta.toAt` | 当日 08:00 / 次日 08:00 | 周期首日 08:00 / 末日次日 08:00 |
| `meta.coverage` | 24 小时覆盖 | 周期版追加 `activeDays` / `expectedDays` / `avgItemsPerDay`（§7.5） |
| `meta.backfill` / `backfillAt` / `archivedAt` / `calcVersion` | — | 完全复用，不随粒度变化 |

### 7.2 `index.json` 按粒度分组

```json
{
  "generatedAt": "...", "dayDefinition": "...", "calcVersion": "g1.0.0",
  "granularities": {
    "day":   { "enabled": true,  "dir": "day",   "retention": 180, "latest": "2026-12-11", "items": [] },
    "week":  { "enabled": false, "dir": "week",  "retention": null, "latest": null, "items": [] },
    "month": { "enabled": false, "dir": "month", "retention": null, "latest": null, "items": [] },
    "year":  { "enabled": false, "dir": "year",  "retention": null, "latest": null, "items": [] }
  }
}
```

- `items[]` 的条目字段与 §2.5 的 `pruned` 语义共用：`day`（周期粒度下为首日键）、`status`（`ok` / `pruned` / `degraded`）、`file`、`bytes`、`archivedAt`、`calcVersion`、`backfill`。
- `enabled` 是**唯一**开关：本期只有 `day.enabled = true`。三个未实现粒度以 `enabled: false` + 空 `items` 存在，索引结构不用改就能扩。
- `retention` 写在各分组里，不写死常量（本期 `day: 180`；周/月/年的值实现时定，不影响日粒度）。
- 前端**只读 `enabled: true` 的分组**，未实现粒度连数据请求都不会发。

### 7.3 生成脚本按粒度分派

- 入口 `scripts/build-graph.mjs --granularity day`（默认 `day`），内部 `switch` 分派到 `src/graph-build.mjs` 的三个导出，**签名本期就定死**：
  - `buildDayArchive({ day })` — 本期唯一实现；
  - `buildPeriodArchive({ granularity, from, to })` — 本期只有签名，函数体 `throw new Error('not implemented')`；
  - `archivePathFor(granularity, key)` — 本期实现（`day` 返回 `data/graph/day/<day>.json`），另三种返回对应路径，将来不用改调用方。
- 传 `week` / `month` / `year` 时脚本**明确失败**（`exit 2` + 「本期只实现日粒度」），不静默跳过、不产出空文件——避免半成品混进归档。
- 定时任务不传该参数：`graph.yml` 与其他调用点恒走默认 `day`。

### 7.4 页面取数与日期导航（本期：日粒度）

**取值路径（唯一一条）**

1. 进 `#view-graph` ⇒ 读 `data/graph/index.json`。
2. 取 `granularities` 里**所有 `enabled: true` 的分组**（本期恒为 `day`）。取数、日期导航、提示都只在该分组内进行；未启用分组不渲染入口、不发请求。
3. 该分组 `items[]` 里**所有 `file` 非空**的条目构成「可用新闻日集合」`days`：按 `day` 升序、去重。`pruned`（`file: null`）与缺失条目只留在索引里，不进 `days`。
4. 目标日 `target` 只可能来自三处 —— `days` 的 `latest`、URL 子段 `#view-graph/<新闻日>`、日切换控件；然后用 `target` 对应的条目拼 `data/graph/<dir>/<item.file>`。**不按日期猜文件名、不猜目录**。

**日切换控件（日粒度已启用 ⇒ 恒出现）**

- 三个控件：`‹ 前一新闻日`、`<input type="date" min="days[0]" max="days.at(-1)">`、`后一新闻日 ›`。
- 前/后取 `days` 里**严格早于 / 晚于当前日**的最近一项 —— 缺失的新闻日（周末、数据缺口、已裁剪日）**直接跳过**，不会停在空白页或空图。到端点时按钮 `disabled`，`title` 写「已是最早 / 最新可用新闻日」。
- 日期控件选到**不在 `days` 里**的日期：不加载空白，规范到 `days` 里距离最近的可用日（等距取较早的一天），并在导航下方显示「**2026-12-13 该日无归档，已显示最近的 2026-12-11**」。
- 切日成功后同步更新：图谱数据、`h1` 里的新闻日、副标题口径行（`截至 <新闻日 + 1> 08:00` + 条数 + 覆盖度）、右侧当日卡片、页脚归档信息。
- 纯函数 `prevAvailable(days, day)` / `nextAvailable(days, day)` / `nearestAvailable(days, day)` 放 `assets/news-day.js`（与 `addDays` 同一份，浏览器与单测共用），页面不自己写一套日期比较。

**深链 `#view-graph/<新闻日>`**

- 合法形式 `#view-graph/YYYY-MM-DD`。刷新、直接粘贴、前进后退都从 URL 复原当前日 —— URL 是唯一真相，页面状态跟着 URL 走（与 `#view-macro/fed` 同一套做法）。
- 用户操作日切换控件 ⇒ `history.pushState` 写 `#view-graph/<新日>`，因此浏览器后退/前进能逐日回放；首次加载与规范化用 `history.replaceState`，不往历史栈里塞重复项。
- 子段不是合法日期（`#view-graph/abc`）⇒ 取 `latest`，URL 规范成 `#view-graph/<latest>`，提示「链接里的日期无效，已显示最近的 <实际日>」。
- 合法日期但不在 `days` 里（未来日、周末、数据缺口）⇒ 取最近可用日 + `replaceState` + 提示「<该日> 该日无归档，已显示最近的 <实际日>」。
- 该日在索引里但已 `pruned` ⇒ 提示改成「<该日> 已超出 180 天保留窗口，已显示最近的 <实际日>」。
- **任何情况下都不出现白屏**：无归档可回退时（`days` 为空）显示「暂无图谱归档」空态。
- 从别的页签切回「图谱」：URL 没有子段则沿用本次会话已选的日期并用 `replaceState` 把子段补回；本次会话也没选过则落到 `latest`。
- `assets/app.js` 的 `hashchange` 在 `v === 'graph'` 且视图未切换时调用 `MacroGraph.applyHash()`（对应 `#view-macro` 调 `syncFedFromHash()` 的位置），前进/后退不会重建整个视图。

**粒度扩展**

- 粒度切换器：`enabled` 分组数 ≥ 2 时才渲染；本期恒为 1，**切换器不出现**（不做置灰 tab，置灰会被当成故障）。
- 将来扩粒度：`index.json` 把对应分组 `enabled` 置真 + 生成器实现 `buildPeriodArchive`。日期控件换成**同一位置的** `<select>`（列出该分组自己的 `items` 键：`2026-W50` / `2026-12` / `2026`），解析规则仍由该分组的 `days` 集合兜底 —— 不在集合里就规范到最近可用项，`graph.js` 不出现第二套取数路径。
- `pruned` / `degraded` 条目在任何粒度下都不发请求，判定用各自分组的 `retention`。

### 7.5 日粒度字段的「粒度无关 / 需换口径」清单

实现周/月/年时必须按下表处理，**不允许**直接套用日粒度取法：

| 字段 | 日粒度 | 周期粒度处理 |
|---|---|---|
| `id` / `layer` / `key` / `name` / `short` / `theme` / `expect` / `label` | 节点身份 | **无关**，原样复用 |
| `meta.backfill` / `backfillAt` / `archivedAt` / `calcVersion` / `calcVersions` | — | **无关**，原样复用 |
| `heat` | 当日命中条数 | **按日累加**（sum），并补 `avgPerDay = heat / days` 供跨周期比较；不取峰值日、不取日均 |
| `share` | 当日占比 | 周期内**总命中占比**（sum / sum），不是日占比求平均 |
| `deltaPct` / `deltaPp` | 对前一日 | 对**上一个同粒度周期**（周对上周、月对上月、年对上年），不是对前一天 |
| `rank` / `rankPrev` | 当日名次 | 周期内名次 vs 上一同粒度周期 |
| `status[]` | 阈值 ±15% | 阈值参数化为 `statusThresholds[granularity]`；本期只填 `day: ±15`。周/月/年样本更大，**不能沿用 ±15** |
| `topSourceShare` | 当日最高来源占比 | 周期内同一指标，分母换成周期命中总数 |
| `coverage` | 24 小时覆盖 | 追加 `activeDays / expectedDays` 与 `avgItemsPerDay` |
| `events[]` | 每主题 3 条当日代表标题 | **换取法**：首次出现日 1 条 + 峰值日 1 条，避免把某一天的重复标题堆上来 |
| `instruments[].chg` / `barDay` | 单日涨跌 | 区间收益 = 周期首末收盘比（**不是**日收益累加，避免复权与分红中断）；`barDay` 换成 `fromBar` / `toBar` |
| `transmissions[].verdict` | 单日 sign 比 | 用周期收益比 `expect`；另补 `hitRate` = 周期内「对上」天数占比（日粒度不提供） |
| `correlations.rhoShort/rhoMid/rhoLong` | 20 / 60 / 250 **交易日** | **窗口随粒度重取**：周用 26 / 52 / 104 周收益，月用 12 / 24 / 60 月收益，年不出 `rhoShort`（样本不足）写 `null`；窗口表放 `correlationWindows[granularity]` |
| `deltas` | 日对比 | 换成「本周期 vs 上一同粒度周期」的新进 / 掉出 / 翻转 |

- 相关性字段名本期就用 `rhoShort` / `rhoMid` / `rhoLong`（对应 20 / 60 / 250 交易日），这是刻意提前统一：扩粒度只换窗口、不换字段名，归档 schema 不必升 major。

## 8. 测试与验收

**8.1 纯函数与确定性（`tests/graph-build.test.mjs`、`tests/graph-themes.test.mjs`）**

- 主题命中：多标签命中计一条/主题一次；命中 0 的主题不出现。
- `status[]`：`deltaPct` 边界 ±15、`rankPrev = null`（首日）、`prevHeat = 0` ⇒ `新上榜` 且 `deltaPct = null`。
- rho：重叠点 < 20 返回 `null`；构造已知序列断言 20/60/250 三窗口；对数收益口径。
- bar 选取：休市顺延到 ≤ 新闻日最后一根，`barDay` 正确；无 bar 时 `chg = null`。
- 体积裁剪：注入超限数据，断言按 3 → 2 → 1 裁事件、来源 Top 5、`meta.trimmed` 正确。
- **确定性**：同一输入连续生成两次，剔除 `generatedAt` / `archivedAt` / `backfillAt` 后逐字节相同。
- 日期导航纯函数（`tests/news-day.test.mjs`）：`prevAvailable` / `nextAvailable` 跳过缺失日、端点返回空串；`nearestAvailable` 等距取较早、非法输入返回空串。

**8.2 归档不变量（`tests/graph-archive.test.mjs`）**

- **write-once**：先归档一天，再改动输入（模拟数据修复）重跑 ⇒ 文件内容与 mtime 均不变。
- `--recheck <day>` 才改写，且写入 `recheckedAt` / `recheckReason`、保留原 `archivedAt`。
- 保留窗口：写 181 天，断言最旧一天被删除、`index.json` 里该日 `status: "pruned"` 且 `file: null`。
- 补写：`--backfill 3` 只补缺失日；`backfill: true` + `backfillAt` 非空，且 `backfill: false` 时 `backfillAt` 为 `null`（对齐周期报告契约）。
- 索引：`days` 倒序、`latest` 正确、`calcVersions` 计数与文件一致、`bytes` 与实际文件大小一致。
- 部署期只补洞：已有 3 天归档 + 缺 1 天，模拟 `pages.yml` 那一步 ⇒ 只新增缺的那天，其余文件哈希不变。
- **粒度开关**：`index.json` 的 `granularities` 恒含 `day` / `week` / `month` / `year` 四组，且只有 `day.enabled === true`、其余三组 `items` 为空；`--granularity week` 退出码为 2 且不写任何文件。

**8.3 静态契约（`tests/graph-view-contract.test.mjs`）**

- `index.html` 有 `.tab[data-view="graph"]` 与 `#view-graph`；`assets/app.js` 的 `VIEWS` 与 hash 正则含 `graph`；`assets/home-route.js` 的 `VIEWS` 含 `graph`。
- `assets/graph.js` 存在、`assets-version.lock.json` 有条目、`index.html` 引用带 `?v=`。
- `graph.yml` 存在且 `cron` 为 `10 1 * * *`、`concurrency.group` 为 `macro-news-graph`、推送路径含 `data/graph`。
- `pages.yml` 的图谱步 `continue-on-error: true` 且带 `--backfill`。
- `graph.js` 里**没有**周/月/年的分支实现，也没有置灰的粒度 tab（本期不出现，而不是不可用）。
- 日导航读**全量可用日**：`graph.js` 从 `S.group.items` 过滤 `file` 非空得 `days`，前/后按钮用 `MacroNewsDay.prevAvailable` / `nextAvailable`，日期控件带 `min` / `max`；源码里**不出现**「上一新闻日」/「当前」两段式按钮。
- 深链：`assets/home-route.js` 的 `parseRouteHash('#view-graph/2026-12-10')` 返回 `{ view: 'graph', sub: '2026-12-10' }`（`require` 后直接断言，不读源码正则）；`assets/app.js` 的 `hashchange` 在 `v === 'graph'` 时调用 `window.MacroGraph.applyHash()`。
- `index.html` 有 `#gpDayNote` 提示节点；`assets/graph.js` 里有「该日无归档」与「已超出 … 保留窗口」两条提示文案。
- README 中英双版页签数与 `doc-numbers.mjs` 一致。

**8.4 浏览器手测**

- 桌面 1440 / 手机 390：渲染、布局塌陷、三开关、点节点/点边出详情、跨日切换、ECharts 加载失败降级。
- **日期导航**：索引有缺失日时，前/后按钮命中的是相邻**可用**日（跳过周末）；到端点置灰；日期控件选到无归档日 ⇒ 出现「该日无归档」提示、落到最近可用日，不白屏、不空图。
- **深链与前进后退**：`#view-graph/2026-12-10` 直接打开即该日；刷新仍是该日；再切到 12-09 后按后退回到 12-10、前进回到 12-09；`#view-graph/2019-01-01`、`#view-graph/abc` 都落到最近可用日并带提示。
- **标题与口径同步**：切日后 `h1` 日期、副标题「截至 <次日> 08:00」、条数、覆盖度、右侧卡片、页脚同时变化。
- 完整日（12-10，1563 条）与不完整日各看一次，覆盖度显示正确。
- 归档信息行（§6.4）在正常 / 补写 / 旧口径 / 裁剪 / 降级五种状态下文案正确。
- **粒度**：页面不出现粒度切换器；Network 里首屏只请求 `data/graph/index.json` 与 `data/graph/day/<day>.json` 两类，没有任何 `week/` `month/` `year/` 请求。
- 与原型对照 12-11：主题排名、`heat`、传导 `verdict` 一致（原型即验收基线；词表微调导致的差异要在 PR 里逐条说明）。

**8.5 全量回归**：`node --test "tests/*.test.mjs"` 全绿；部署仍在 60 s 内。

## 9. 非目标

- **本期只做日粒度**：周报 / 月报 / 年报不产出归档、页面不出现入口（不做置灰 tab）；只保留 §7 的五处扩展位。
- 不做任意区间回溯（在可用新闻日之间逐日切换，不做自定义区间统计），不做盘中实时（天级视图，08:00 收口后归档）。
- 不做用户自定义主题词、不做订阅/告警、不做图片导出。
- **不生成 HTML 归档**：页面永远由同一份前端渲染，归档只存 JSON（§0.2）。
- 不把图谱数据写进 `data/search.json`（检索不索引派生节点）。
- 不改 `data/archive` / `data/kline` / `data/quotes.json` 的任何字段契约。
- 不做独立域名/独立仓库（只有满足 §0.4 任一条才重启这个讨论）。
