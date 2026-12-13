# 派生层改发 `.json.gz`：评估

> 评估日期：2026-12-13（北京时间）· 仓库 `macro-news` · **只评估，未改代码、未动 `data/`**
> 口径：`scripts/build-search.mjs` / `scripts/build-search-history.mjs` / `assets/app.js` / `assets/search-history.js` / `scripts/capacity.mjs` 现状，加本次实测（见附录 A）。
> 前置文档：`docs/capacity-exit-strategy.md` §2.2b、§2.8。

## 0. 结论

**做。但只做历史分片（`search-history/*.json.gz`），`search.json` 保持不压缩。**

三条理由，按权重排：

1. **收益几乎全在分片**：派生层 100.38 MiB 里 98.19 是 36 个月片，`search.json` 只占 2.19。压分片省 **70.5 MiB**（占整个方案的 98%），压 `search.json` 只再省 1.7 MiB。
2. **用户流量一个字节都不省**：Pages 今天就在 CDN 边缘给 `.json` 做 gzip（实测响应头 `Content-Encoding: gzip`，`search.json` 落地 534,497 B）。改发 `.gz` 省的是 **artifact 体积 / 上传与存储**，不是带宽。把这两件事分开，方案里最容易高估的收益项就没有了。
3. **首搜是唯一高频路径，收益与风险不成比例**：`search.json` 已经有一套 XHR 进度 + 取消 + 失败文案的成熟路径，动它要重写 `loadSearchIndex`（90 行），换 1.7 MiB；分片是显式按钮触发、低频、失败可提示，改它只需在 `chunkUrl` 一处加 `.gz` 加一个解压 helper。

| 项 | 现在（发布 / 传输） | 改后（发布 / 传输） | 差 |
|---|---:|---:|---:|
| `data/search.json` | 2.19 / 0.51 MiB | 2.19 / 0.51（不动） | 0 |
| `data/search-history/*`（36 片 + manifest） | 98.19 / 约 27 | **27.72 / 约 27** MiB | **−70.5** |
| 派生层合计 | 100.38 / 约 27.5 | 29.91 / 约 27.5 | −70.5 |
| Pages 发布体 | 362.1 MiB | **291.6 MiB** | −70.5 |
| 到 1 GB（按稳态 +57.3/月） | 约 11.6 个月（2027-11） | 约 12.8 个月（**2028-01**） | **+1.2 月** |
| 32 MB 分片预算 | 27.72 MB | 27.72 MB（口径不变） | 0 |

判断：**做，分五步，第 5 步（`search.json`）单列为"不做也可以"。**

## 1. GitHub Pages 对 `.gz` 的真实行为

**结论：不会带 `Content-Encoding: gzip`。`.gz` 会被当成普通二进制下发（`Content-Type: application/gzip`），浏览器不会替你解，必须自己用 `DecompressionStream('gzip')`。**

依据三层，强度递减：

1. **今天 Pages 确实会压缩 `.json`**（2026-12-13 实测，见附录 A）：`data/search.json` 返回 `Content-Encoding: gzip`、`Content-Length: 534497`、`Vary: Accept-Encoding`、`Cache-Control: max-age=600`。所以"改发 gz 省流量"这个直觉在今天的架构下不成立——压缩早就有了，只是发生在边缘而不是磁盘上。
2. **Pages 没有自定义响应头能力**（无 `_headers` / `netlify.toml` 那一套），所以没有任何官方途径给 `.gz` 打上 `Content-Encoding`；Fastly 的自动压缩也会跳过已经是 `application/gzip` 的对象。社区一致的踩坑记录是 Unity WebGL 发布到 Pages 后报 `Unable to parse ... .js.gz`，官方答复就是"服务器没给 `Content-Encoding: gzip`"。
3. **上线前必须做 1 分钟的冒烟**：部署一个 1 KB 的 `data/__probe.json.gz`，`curl -I` 确认**没有** `Content-Encoding`（有的话说明判断错了，方案整体作废），再用浏览器跑一次分片检索。这一步不能省，它是整个方案的地基。

兼容与降级：

| 能力 | 覆盖 | 处理 |
|---|---|---|
| `DecompressionStream('gzip')` | Chrome 80+ / Edge 80+ / Firefox 113+ / **Safari 16.4+ / iOS 16.4+** | 主路径 |
| 更老 Safari（iOS 15.x，设备封顶 15.8）、部分国产内核 | 无 | 按需加载 `assets/pako.min.js`（约 45 KB / gzip 14 KB，只在 `!('DecompressionStream' in window)` 时拉一次，永不进主路径预算） |
| 连 pako 都失败 | — | 明确文案"当前浏览器不支持解压，历史检索不可用"，**不允许静默空白**（现有 `loadHistMonth` 的 catch 已在 UI 上显示失败原因，沿用即可） |

不建议用"保留未压缩分片当回退"：那要同时发布 98 MiB，等于收益归零。`search.json` 不压缩本身就兼作"老浏览器至少能搜近期"的兜底，这也是第 0 节拆两步的另一个好处。

## 2. 页面侧改动量

| 文件 | 改什么 | 量级 |
|---|---|---|
| `scripts/build-search-history.mjs` | `writeIfChanged` 旁多写一份 `YYYY-MM.json.gz`（`zlib.gzipSync(text, {level:9})`，与 `--check` 现在算预算用的是同一份字节）；`--check` 改成"解压后比对 `stripVolatile` 结果"；加 `--emit-json`（默认只出 `.gz`，本地预览/调试用开关） | +25 行，改 3 处 |
| `scripts/build-search.mjs` | 只改结尾日志与注释；调用 `buildSearchHistory` 时带 `.gz` 开关 | +5 行 |
| `assets/search-history.js` | `chunkUrl()` 改 `.gz`；新增 `fetchJsonGz(url)`：`fetch` → `response.body.pipeThrough(new DecompressionStream('gzip'))` → `JSON.parse`；`DecompressionStream` 缺失时 `import`/`<script>` 拉 pako | +30 行 |
| `assets/app.js` | 只改 `loadHistMonth`（1716-1722）与 `ensureHistManifest` 的取数：`jget(chunkUrl)` → `histLib().fetchJsonGz(...)`。`loadSearchIndex`（1491-1520）**不动** | ~6 行 |
| `index.html` | 第 555 行 `search-history.js?v=` 升版（与 `app.js` 同串，`tests/fed-funds.test.mjs:351` 断言两者必须相等）；若要 pako，加一行引用 | 1~2 行 |
| `assets-version.lock.json` | `node scripts/asset-version-guard.mjs --write` 重新生成 | 机器生成 |
| `scripts/serve.mjs` | 本地预览：`HOT_INDEX` 仍是 `search.json`（不受影响）；分片只有 `.gz` 时历史检索在本地不可用 → 文档里写"本地预览先跑 `--emit-json`" | 0~2 行 |
| `.gitignore` | `data/search-history/` 已按目录忽略，`.gz` 自动被覆盖，**无需改**；只有第 5 步（`search.json.gz`）才需要补一行显式规则 | 0~1 行 |
| `scripts/capacity.mjs` | 见 §4，必改 | ~15 行 |
| `tests/` | `search-history.test.mjs` 加"`gunzip(chunk) === 原文`"与"manifest 引用的分片都存在且能被解压"两条 | +2 断言 |

总计约 80 行，1 个新 helper，没有新架构、没有新依赖（pako 是静态文件）。

## 3. 性能账

先纠正前提：**传输量不变**，所以"4G / Fast 3G / 实测链路"下首屏与首搜的差异是 0，不在别的地方。

| 场景 | 传输 | 新增解压 | 净变化 |
|---|---:|---|---:|
| 首屏 | 0（`search.json` 本来就不在首屏拉） | 0 | **0** |
| 首搜（点搜索框） | 0.51 MiB，不变 | 0（第 0 节决定不动 `search.json`） | **0** |
| 历史检索单片（2.36 MB 的 `2026-07`） | 约 2.2~2.4 MiB，不变 | 实测 `gunzip+parse` 123.7 ms vs 纯 `parse` 72.9 ms ⇒ **+50.8 ms**（Node/桌面）；低端手机按 ×2~3 估 **+100~150 ms** | 在一次 0.7~2.4 MB 下载之后，占比 <5% |

- 4G（约 10 Mbps）：2.4 MB 约 1.9 s，+0.05 s ⇒ +3%。
- Fast 3G（1.6 Mbps）：约 12 s，+0.05 s ⇒ +0.4%。
- 本机实测链路（README 记的 5~30 KB/s）：约 3 分钟，+0.05 s ⇒ 0%。
- **解压不在主线程**：`DecompressionStream` 是流式、异步、在渲染主线程之外跑的，不会造成输入卡顿；和今天"边缘 gzip + 浏览器网络栈解压"的曲线基本重合。真正占主线程的 `JSON.parse` 与 Fuse 建索引（`histFuse`）一行没变。
- 离线 / 二次加载：站点没有 Service Worker（`assets/` 全量 grep 无 `serviceWorker`），走的是 Pages 的 `Cache-Control: max-age=600` + 浏览器 HTTP 缓存；`.gz` 与 `.json` 在这条链路上待遇完全一样，二次加载**走缓存，不重复解压**（`HIST.chunks` 内存里还留一份解析结果）。

一句话：**这是一笔"省磁盘不省网、也不明显费 CPU"的交易**，性能不是它的卖点，也不该成为它的门槛。

## 4. 计量口径

| 问题 | 结论 |
|---|---|
| 32 MB 分片预算按压缩前还是压缩后 | **压缩后，口径不变**（`BUDGET_TOTAL_GZIP` 本来就是 gzip 口径，现状 27.72 MB）。改完之后"预算"第一次等于"实际发布体积"，建议把注释从"预算"改成"发布体积上限"，阈值 32 MB 不动，`CHUNK_MAX_GZIP` 2.5 MB 不动 |
| 会不会因此"多出"空间 | 不会。省的是 Pages artifact，不是分片预算；30 MB / 32 MB 的到点时间（2027-01 / 2027-02）一天都不变。若之后做 §2.6a 字段瘦身，收益会**同时**体现在预算和 artifact 上，这是这次改动唯一的"复利" |
| `scripts/capacity.mjs` | **必须同批改，否则告警会静默变绿**。`generatedIndexFiles()`（:129）只认 `.endsWith('.json')`，`.gz` 会被漏掉 ⇒ `site_generated_mib` 从 100.38 掉到 2.19、`site_mb` 少算 70 MiB、红档判级失真。要改：:129 的过滤、:281 的 git 回退分支、:263-273 的 `search_entries`（`.gz` 需先 gunzip 再 parse）、:298-299 的口径文案、:553 那行标注"压缩后" |
| `assets-version.lock.json` | **必须改**（`asset-version-guard` 会拦）。`app.js` 与 `search-history.js` 内容都变 ⇒ 同一串升版；`index.html` 两处 `?v=` 同步 |
| 待定项 | `docs/` 是否出 artifact（−6.6 MiB，零风险）与本次无关，先做也行；两件事叠起来 362→285 MiB |

## 5. 风险

| 风险 | 判定 | 说明 / 处置 |
|---|---|---|
| 搜索正确性 | **无影响** | 压缩的是 `JSON.stringify` 之后的同一串字节，索引内容、顺序、`mergeResults` 去重口径全不变。用 `--check`（改后为"解压比对"）+ 新增测试兜住 |
| 与 `data/index.json` ∪ `history/index.json` 的取数契约 | **无交集** | `build-search-history.mjs:64-88` 读的是 history 索引与 archive 目录，写的是自己目录下的产物；`.gz` 只改**产物编码**，不改**输入契约**。`day-source.js` 的 `decideDaySource` 也不受影响 |
| 老浏览器 | 中 | 靠 pako 兜底 + 明确文案；`search.json` 不压缩保证"至少能搜近期" |
| 缓存穿透 / 混搭 | 低 | `app.js` 与 `search-history.js` 必须同串升版（已有测试断言）；回滚窗口内旧 `app.js`（缓存 600 s）会去要 `.json` 分片 ⇒ 最长 10 分钟历史检索 404，可接受 |
| 部署失败面 | 低 | `build-search.mjs` 失败仍然 exit 非 0、整次部署失败（策略不变）；新增的 gzip 写盘在主流程内，不会引入"页面正常但搜索空白"的新通道 |
| 回退难度 | **小** | 生成端加开关 + `chunkUrl` 单点。回退 = 一次 revert + 一次部署（约 10 分钟）；不需要动数据、不需要重建历史 |
| 体积误判 | 中 | §4 的 `capacity.mjs` 若没同批改，会把 70 MiB 的节省记成"没变化"，进而让 Pages 红档报警失真——这是本次唯一"会骗人"的风险 |

## 6. 分步实施顺序

1. **冒烟（10 分钟，先于一切）**：部署 1 KB 的 `data/__probe.json.gz`，`curl -I` 确认无 `Content-Encoding`；浏览器 `fetch(...).body.pipeThrough(new DecompressionStream('gzip'))` 能解析。**若这里有 `Content-Encoding: gzip`，整条方案作废**（说明 Pages 帮我们做了，改发反而增加解压步骤）。
2. **生成端**：`build-search-history.mjs` 出 `.gz`、`--check` 改解压比对、加 `--emit-json`；`build-search.mjs` 去掉日志里的旧措辞。跑一次 `node scripts/build-search.mjs`，确认 `data/search-history/` 只有 `.gz` + `manifest.json`，合计 27.7 MB。
3. **前端**：`search-history.js` 加 `fetchJsonGz`（`DecompressionStream` + pako 兜底）、`chunkUrl` 改 `.gz`；`app.js` 的 `loadHistMonth` 改一行；`index.html` 升串；`asset-version-guard --write`。
4. **同批改计量**：`capacity.mjs` 认 `.json.gz`（§4 五处）；本地跑一次确认 `site_generated_mib ≈ 29.9`、`shards_mb ≈ 27.7`。
5. **发布与观察**：部署后实测 —— 线上 `search-history/2026-07.json.gz` 的 `Content-Length` 应约 2.4 MB 且无 `Content-Encoding`；点"在历史分片中搜索"能出结果；Safari 16 与 iOS 15 各跑一次（后者应走 pako 或给出明确文案）。观察 1~2 天。
6. **（可选，单独立项）`search.json` 也转 `.gz`**：只再省 1.7 MiB，却要重写 `loadSearchIndex` 的进度/取消逻辑，建议等前五步稳定后单独评估，**不做也不算欠账**。

## 附录 A：本次实测

- 体积（工作区实际产物）：`data/search.json` 2,293,634 B（2.19 MiB）；`data/search-history/` 37 个文件合计 98.19 MiB（36 个月片 + manifest 2,800 B）；最大片 `2026-11.json` 8,645,728 B。
- 压缩（`zlib.gzipSync`，与 `build-search-history.mjs:39` 同参）：分片 `level 9` 合计 **27.72 MB**，`level 6` 28.10 MB，最大单片 `2026-07` **2.36 MB**；`search.json` 0.47 / 0.48 MB。
- 解压与解析（Node v22，桌面 CPU）：`search.json` parse 14.1 ms、gunzip+parse 24.5 ms（+10.4 ms）；`2026-11.json` parse 72.9 ms、gunzip+parse 123.7 ms（+50.8 ms）。
- 线上响应头（2026-12-13 `curl -I -H "Accept-Encoding: gzip, br"`）：
  - `https://qweeqw231.github.io/macro-news/data/search.json` → `200`、`Content-Type: application/json; charset=utf-8`、`Content-Encoding: gzip`、`Content-Length: 534497`、`Cache-Control: max-age=600`、`Vary: Accept-Encoding`、`Access-Control-Allow-Origin: *`。
  - 同路径 `data/search-history/2026-11.json` → 同上，`Content-Length: 2245854`。
  - 即：**压缩发生在边缘，磁盘上仍是明文**——这正是"改发 `.gz` 省 artifact、不省流量"的直接证据。
- 仓库侧事实：`.gitignore` 已按目录忽略 `data/search-history/`（`.gz` 自动覆盖）；`pages.yml:159` 的 `build-search.mjs` 无 `continue-on-error`，构建失败即整次部署失败；`assets/` 无 Service Worker。

## 附录 B：未实测、需现场确认

1. Pages 对 `.json.gz` **可能**返回 `Content-Type: application/gzip` 且无 `Content-Encoding`——本报告按此判断，但**必须由 §6 第 1 步的 `curl -I` 定案**。
2. Fastly 是否会为已压缩对象做 brotli 二次转码（预期不会；若会，`Content-Length` 会小于文件本身，不影响正确性）。
3. `DecompressionStream` 在国产内核 / 微信内置浏览器（iOS 15 的 WKWebView）里的实际可用性——pako 兜底就是为它准备的，需各测一次。
4. 分片 `.gz` 的 CDN 命中率与 `max-age=600` 组合下的重复解压次数——属体验观察项，不影响结论。
