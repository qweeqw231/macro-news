# 更新日志

## [3.20.0] - 2026-12-31

### 新增：3.x 品牌资产升级 —— 新版 Logo 与 Visual Design System v1.0

品牌视觉整体升级（用户可见的中版本变化）：新版蓝色地球 + 白色上升折线 Logo 正式资产化，站点、分享卡片与后续物料统一；沉淀《Macro-News Visual Design System v1.0》作为年度视频、版本发布视频与产品演示的长期视觉约束。

- **`assets/brand/`（新）**：`logo.svg`（矢量正版·深底）/ `logo-dark.svg`（辉光版）/ `logo-light.svg`（浅底）/ `logo-mark.svg`（页头 22px 小尺寸专用）/ `favicon.svg` + `logo-512/256.png`、`favicon-32/16.png` 导出。矢量几何由确认稿程序化提取（边界泛洪分离底纹 → 轮廓追踪 → RDP 简化），真透明背景。
- **旧版图标归档**：`assets/icon.svg` → `assets/brand/legacy/icon-v1-20261002.svg`（不删除历史文件）。
- **`index.html`**：favicon 与页头 logo-mark 替换为新版；缓存串升 `20261231e → 20261231h`（`asset-version-guard` 同步记录）。
- **`assets/og.png`（重建）**：社交分享卡片改为品牌深色风格（`#061326→#0C2340` + 低密度网格 + 冷蓝光效），左上为新版 Logo，文案与 `og:description` 对齐（78 个行情标的 / 22 张宏观卡片）。
- **`docs/design/VISUAL_DESIGN_SYSTEM.md`（新）**：背景/文字四级系统/页面安全区/移动端设备规范/转场与音频（BPM 96 节拍锁定）/宏观可视化内容红线（禁止投资组合、收益率、资产配置饼图等）。
- **`docs/evolution-video/`（新）**：2026 年度产品演进纪录片工程——分镜配置、模块化渲染代码（fx/scenes/timeline/music）、素材清单与 24 张历史版本截图；生成视频不入库，仅保留可重复执行代码。
- **测试**：814/814 通过（`asset-version-guard` 静态守卫同步新资产登记）。

## [3.19.6] - 2026-12-31

### 修复：行情/宏观的阅读位置被销毁——刷新回顶、开抽屉时背景也被拽回顶

用户反馈：行情或宏观向下滚动一段后**刷新**，页面回到该视图顶端；打开卡片时半透明遮罩后的**背景也在顶端**。阅读操作痕迹没有保留。

- **根因**：滚动保存（saveUI 的 `uiState.y`）一直在做，但**恢复只有要闻流有**（paintFeedFromCache）；行情/宏观在 boot 时走 `showView → alignToView` 被拉回区块顶。且 ResizeObserver 的自动对齐在 `userMoved=false`（刷新后没人滚过）时，只要布局一变就会把页面拽回区块顶——连浏览器原生的滚动恢复都会被它覆盖。
- **boot 恢复（app.js）**：同视图刷新（`uiState.view === initialView`）时恢复 `window.scrollTo(uiState.y)`，并置 `alignState.userMoved = true` 停掉 RO 自动对齐——内容高度回稳前别把人拽走。归档页例外：它有按路由的滚动恢复（routeStates），走自己的机制。
- **ResizeObserver 守卫（app.js）**：抽屉打开期间（`body.kline-open`）不做自动对齐——此前开卡片触发布局变化时 RO 会把背景拽回区块顶。
- **背景滚动锁统一（app.js）**：5 处 `classList.add('kline-open')` / 4 处 `remove` 统一收进 `lockBgScroll() / unlockBgScroll()`——开时把窗口滚动按原值钉回（防 overflow 切换重置），关时恢复并停掉自动对齐。`body.kline-open { overflow:hidden }` 的锁本身保留（320px 背景滑动修复不回退）。
- **测试**：新增 `tests/restore-scroll.test.mjs`（boot 恢复、RO 守卫、lock/unlock 完成度、既有锁不回退四组静态断言）；全量 814 项通过。
- **缓存串**：app.js / style.css / fed-chart.js / search-history.js 统一升至 `20261231e`。

## [3.19.5] - 2026-12-31

## [3.19.5] - 2026-12-31

### 修复：手机端政策利率抽屉的「1年/3年/5年/全部」区间行整个消失（被压成一条）

3.19.4 真机复查：手势已通，但区间 chips 行**仍然不见**——不是被 sticky 头部盖住，而是**被 flex 压扁成一条横向滚动条**（390px iframe 复现取证）。

- **根因**：`.km-box` 是 `flex column + max-height + overflow-y:auto` 的滚动容器。fed 抽屉内容（标题 + 图例 + 340px 画布 + 134 场会议列表）在手机上远超 92dvh ⇒ flex 收缩算法启动；而 `.km-periods`（`overflow-x: auto` 的横向滚动盒）的**自动最小高度是 0**（滚动容器的 min-height:auto 解析为 0）⇒ 被直接压扁到只剩滚动条高度，chips 整行消失。桌面内容没超高所以从未暴露。3.9.3 的「卡片自己滚」本意正是让超高走 overflow 滚动，但漏了 flex-shrink 这一环。
- **修复**：`.km-box > * { flex-shrink: 0; }`——直接子项一律禁止收缩，超高交给容器的 overflow-y 滚动。一并保护 km-hd / 图例 / 画布不被压缩。
- **测试**：全量 810 项通过；缓存串同批资源统一升至 `20261231d`。

## [3.19.4] - 2026-12-31

## [3.19.4] - 2026-12-31

### 修复：手机端抽屉图表的触摸手势——时间窗口动不了、区间 chips 被盖

3.19.3 dvh 修复后的真机复查（用户反馈）：手机端 ①宏观折线图无法双指缩放/单指平移；②两个政策利率抽屉里双指被浏览器拿去**缩放整张卡片**、无法移动时间窗口看历史；③「1年 / 3年 / 5年 / 全部」区间行被裁一半、无法选择切换。

- **根因**：kline.js 自己实现了完整触摸手势（手机上一直好用），但 macro-chart / fed-chart / pboc-chart 三张自绘 canvas **没有任何 touch 绑定**——双指被浏览器接管做页面缩放，单指只能滚动页面。
- **`assets/touch-gestures.js`（新）**：把手势判定抽成共享层（UMD，逻辑对齐 kline.js 验证过的实现）——单指平移增量（onPan）、双指缩放倍率与中点锚（onPinch）、单击（onTap，位移 <10px 且 <300ms）、双击（onDoubleTap，间隔 <320ms 且位移 <32px）；touch 事件全部 `passive:false` + preventDefault，不交给浏览器。
- **三张图接线（语义与各自桌面交互完全一致）**：
  - `macro-chart.js`：单指平移 → `panBy`（px → 条数换算，方向与桌面拖拽一致）；双指 → `zoomBy(factor, 中点锚)`；双击回最新。
  - `fed-chart.js` / `pboc-chart.js`：单指平移 → `t1 -= (dx/plotW)·span`（与桌面拖拽 `_onDocMove` 同一方向约定，`_notifyView` 联动会议列表可见数）；双指 → `zoomTo(_targetSpan(factor), 中点锚)`；单击 → 模拟一次 move（明细浮窗钉在时点上，触屏无 hover）；双击 → `reset()` 回最新。
- **`assets/style.css`**：`.km-canvas canvas { touch-action: none }` —— 手势归图表，浏览器不再拿双指缩放整页/整卡（桌面鼠标不受影响）。
- **区间行被裁（chips 不可选）**：fed / 人行抽屉打开时此前恢复**卡片内滚动位置**——滚到中部时 sticky 头部正好盖住「1年/3年/5年/全部」行（sticky 参照盒顶），chips 只露一半、上半点击无反应。`restoreFedScroll` / `restorePbocScroll` 不再恢复滚动位置：区间照常恢复（`saved.range`），视口统一回顶，chips 永远可见可点。
- **接线顺序**：`touch-gestures.js` 在 macro-chart / fed-chart / pboc-chart 之前加载（index.html）。
- **测试**：全量 810 项通过；缓存串同批资源统一升至 `20261231c`（含 macro-chart / pboc-chart，此前分别停在 20261214a / 20261220a）。
- **真机待确认**：dvh + 触摸手势的实际手感（模拟环境无法复现动态视口与真实触摸）。

## [3.19.3] - 2026-12-31

### 修复：手机端抽屉顶部被裁 / 关闭按钮不可达，深链被顶栏遮挡，首页报告直达归档

体验走查（2026-12-31 两轮）问题的集中修复。手机端两项来自用户真机截图：联邦基金利率 / 人行政策利率抽屉打开后**顶部被裁、× 关闭按钮永远够不着**。

- **手机端抽屉被裁（真机复现）**：`.km-box` / `.rd-box` 用 `max-height: 92vh/94vh`，Android Chrome 的 `vh` 按**地址栏隐藏时的大视口**计算，地址栏显示时可见高度更小，底部对齐（`flex-end`）的抽屉顶端被顶出屏幕；`.km-hd` 的关闭按钮虽是 sticky（3.9.3 修复），但参照盒顶——盒顶在屏幕外时 × 永远滚不进视野。修复：5 处 `vh` 加 `dvh` 覆盖行（保留 vh 回退行，老浏览器不受影响；`fed-funds.test` 的几何契约断言无需改动）。
- **深链被 sticky 顶栏遮挡**：`scroll-margin-top: 72px` 从只给 `#view-home`（3.9.x）泛化到所有 `.view`——直接打开 `#view-feed` 时搜索框、`#view-macro` 时「宏观指标」标题、`#view-sources` 时来源表标题此前都被顶栏盖住。
- **首页「最新周期报告」直达归档**：三条链接从写死 `#view-archive` 改为 `#periodic-week/month/year` 锚点；`app.js` 的 hashchange 锚点分支补上「从其它视图点击」的路径（此前在非归档页点击毫无反应）：先切归档，`renderArchive` 落地后展开周期报告面板并滚到对应分组（新增 `pendingPeriodicFocus` 中转）——最新一期就在分组最上面。boot 首载锚点仍落默认月（低频分享场景，可手动展开）。
- **行情卡状态两行显示**：`.q-time` 从单行 ellipsis 放宽为两行截断——「午间收市 · 12-31 11:30」此前被截成「…12-31 1」，状态与时间是卡片唯一的新鲜度证据。
- **图谱日切换禁用态辨识**：`.gp-day:disabled` 加虚线边框（「后一新闻日」禁用时与可用态肉眼可分，title 提示已有）。
- **空搜索结果加引导**：「没有匹配的条目」→「……换个更短的关键词试试，或在上方点『在历史分片中搜索』」。
- **首页快照重建**：`build-home.mjs` 重跑，首页数字区刷新到 12-31（早报 / hero CTA → 12-31 / 行情 15:23 / 报告 3 期）；`sitemap.xml` lastmod 同步。
- **测试**：全量 810 项通过；`fed-funds.test` 的抽屉几何契约（92vh 断言）因采用「vh 回退 + dvh 覆盖」双行写法无需改动。
- **缓存串**：同批资源（app.js / style.css / fed-chart.js / search-history.js）统一升至 `20261231b`。

## [3.19.2] - 2026-12-31

### 新增：采集链路状态灯——失败轮自己把红灯推上页脚，停摆不再「链路正常」

3.19.1 事故的防复发收尾。当天 rollover 连挂 20+ 轮时「提交并推送」被跳过 ⇒ `data/` 没有任何新提交 ⇒ 页脚所有判据（`_last-run.json` / `latest.json` / 最新新闻时间）全部停在停摆前的样子，「● 链路正常」亮了 6 个半小时；同时新闻源是滚动窗口，停摆超过约 1 小时的快讯永久丢失（12-31 实测 10:00–10:30 半小时基线 56 条只补回 6 条）。两项增强：

- **`data/_collect-status.json` + `scripts/collect-alarm.mjs`（新）**：collect.yml 每轮把链路状态落盘——成功轮在「提交并推送」**之前**写 ok 状态（随数据提交一起走，不产生额外提交）；失败轮统计 Actions runs 里最近连续 failure 轮数（+ 本轮），由新增的 `if: failure()` 步骤用 push-data.sh 单独推 `data/_collect-status.json`（自带 fetch+rebase 重试与并发去重，推成功顺带触发 Pages 部署，红灯 1–2 分钟内可见）。脚本自身永不失败（exit 0）：runs-api 不可用时保守写 `failures:1` 并注明。
- **`assets/quote-status.js`：新增纯函数 `collectAlarmHealth(doc, now)`**（与 `klineFreshness` 同模式）：ok 且新鲜 → ok（页脚维持原判据）；`failures ≥2` → warn「采集连挂 N 轮」（≈30 分钟丢数据）；`failures ≥4` → bad「采集停摆 · 连挂 N 轮」（≈1 小时）；状态文件超过 75 分钟没更新 → bad「状态未知」（上报链路本身也停了）；文件缺失 → none（老缓存/首次部署前不凭空亮灯）。
- **`assets/app.js` 页脚**：`renderFoot` 并行加载状态文件并入灯级判定（bad 不可被后续 warn 覆盖；warn 只在原判据还是 ok 时生效——与停摆/源故障/触顶各司其职）。
- **`collect.yml`**：`采集`/`归档滚动交接` 两步加 id；新增「采集链路状态落盘」步（`if: always()`，读两步 outcome）与「推送链路状态（仅本轮失败时）」步。顺带澄清：rollover 的 search-history 重建产物在 CI 上「只算不推」（`.gitignore`，Pages 部署期现算）。
- **测试**：新增 `tests/collect-alarm.test.mjs`（collectAlarmHealth 七组场景、parseOutcome 严格性、buildStatusDoc 成功/失败/API 降级、collect.yml 静态守卫、本机脚本不得碰状态文件）；全量 810 项通过。
- **缓存串**：同批发布资源统一升至 `20261231a`（app.js / quote-status.js / style.css / fed-chart.js / search-history.js），`assets-version.lock.json` 同步。

## [3.19.1] - 2026-12-31

### 修复：归档滚动交接连环失败，采集链路停摆 6 小时（08:07–14:30+）

用户反馈首页「此刻盘面」停在 `行情 09:54`（当时已 12:19）。排查确认不是首页快照设计使然，而是**整条采集链路当天 08:07 起停摆**：collect.yml 第 5 步「归档滚动交接」连续 20+ 轮 failure，第 6 步「提交并推送」被跳过；线上 09:54 的数据是本机 120 分钟回退任务推的。Worker cron 正常（15 分钟一轮 dispatch 全部到达），失败从最后一轮成功（07:52）到第一轮失败（08:07）之间无任何代码提交——是**数据越过日期边界**触发的。

- **根因**：12-31 起 `2026-10-02` 首次进入 90 天保留窗口的到期线（今日−89 = 10-03）。该日归档里有一条 `ts=0` 的条目（`15axcjb`，美联储执法公告，`time` 合法但秒级时间戳没写）。rollover 把它补入 history 切片后 `p` 缺失，`buildSearchHistory` 的 `toSearchItem` 产出 `ts:0`，`validateChunk` 按「id/title/ts 全真值」判 `'field'`（`src/search-history.mjs`）→ exit 6 → rollover 把分片重建失败当致命错误 → collect 第 5 步失败。
- **死循环放大**：本机回退任务不知道远端已交接过 10-02，09:54 把旧版 history 切片 / archive / index.json 原样推回（`data/index.json` 在本机白名单里），把已交接日期「复活」⇒ 之后每轮 CI 都在同一天摔倒。
- **`data/archive/2026-10-02.json`（数据修复）**：`15axcjb` 的 `ts` 从 `time` 字段补出（`0 → 1790954901`）。全量扫描 91 个归档日，ts 无效条目仅此一条。
- **`scripts/news-db/history-slice.mjs`**：`archiveItemToSlice` 在 ts ≤ 0 但 `time` 合法时从 time 补出秒级 `p`；新增 `newsDayAnchorSec(day)`（新闻日 = 北京 08:00 起算的秒级锚点）；`mergeDaySlices` 新增 `{ day }` 参数，补入条目仍缺 `p` 时用新闻日锚点兜底——任何到期日都不可能再产出缺 `p` 的切片条目。
- **`src/search-history.mjs`**：`validateChunk` 放宽 `ts` 要求（标题层条目允许没有发布时间，排序垫底即可），id/title 仍是硬要求。契约对齐：构建侧只按 id 过滤，校验侧不应强制 ts。
- **`scripts/archive-rollover.mjs`**：search-history 重建失败**降级为警告、不再阻断交接**——分片过期只影响热窗外的历史检索，而在这里返回非 0 会让推送被跳过、整条链路停摆；交接（archive 删除 + 两个索引）已完成且自洽，先推出去，分片下一轮重试（幂等）。合并时把 `day` 传给 `mergeDaySlices`。顺带澄清：分片在 CI 上本来就是「只算不推」（`.gitignore` 掉的部署期产物），这次纯属白算着炸。
- **`scripts/collect-and-push.ps1`**：推送前新增「3c. 归档滚动交接」步（与 CI 同一脚本，幂等）；白名单纳入 rollover 产物 `data/history/**`（新交接日会新建切片文件，用整目录 add）——archive 删除、index.json 更新与 history 切片改写从此同一次提交落地，杜绝「复活已交接日期」与「archive 已删、切片没更新」两种中间态。`data/search-history/` 在 `.gitignore` 里（Pages 部署期现算），明确**不**add。
- **测试**：`tests/history-slice.test.mjs` 新增 `archiveItemToSlice` 的 time 兜底（含 ts 优先、双缺场景）与 `mergeDaySlices` 的新闻日锚点兜底（含不带 day 的旧行为兼容）；`tests/search-history.test.mjs` 新增 `validateChunk` 对 ts=0 的放行与 id/title 缺失的拒绝；`tests/collect-whitelist.test.mjs` 的两条静态守卫同步新设计（data/history 放行、search-history 依旧禁止）。全量 799 项测试通过（82 个文件）。
- **已知影响**：08:07–修复推送之间采集的新闻在 CI 恢复后由下一轮 `--now` 幂等补齐；停摆期间本机回退任务每 2 小时推一次，快讯缺口约 30 分钟内可由本机补上。

## [3.19.0] - 2026-12-31

### 修复：上海金 Au99.99 三处时间口径打架、刷新在「实时/本地快照」间跳、本机日 K 兜底失效

用户反馈同一标的卡片刷新一次换一套值（`766.00 / 10:53 · 实时` ↔ `761.54 / 本地快照 · 12-31 09:54`），日 K 弹窗头部 `更新于 22:49` 看起来比 `09:54` 更晚，却又标「在途·未定稿（已滞后 12 小时 4 分）」。排查确认三处时间是三条链路、且价格并不矛盾（同为东财 `118.AU9999`，`prevClose 765.53`，只是 09:54 / 10:53 / 12-30 22:49 三个时点）：`22:49` 实为**前夜 22:49 的夜盘快照**（`data/kline/sge_au9999.json` 的 `generatedAt`），`12-31` 是末根 bar 的归属交易日而非快照日期；「在途」判的是 bar 未收完而非快照新旧。

- **根因 1（实时 ↔ 本地快照来回跳）**：东财批量（`ulist.np`，sge/nq/ndx/外盘美元对的唯一直连实时源）预算 1.2s，实测 302 跳转链路 1.5–3.3s；超时后 `runQuoteBudget` 退到腾讯备源，而 `TX_CODE` 没有这些代码 ⇒ `renderQuotes` 把 `quotes.json` 里多出来的标的以 `__fromLocal` 拼回，整张卡跌回几小时前的快照并标「本地快照」。
- **根因 2（22:49 看着更晚）**：`klineMarker` 与 `renderKlineLast` 的「更新于 / 快照」只写 `HH:MM`，跨天时省掉日期，与头部展示的 bar 日期 `12-31` 拼在一起就误读成「今天 22:49」。
- **根因 3（本机兜底没兜住）**：`collect-and-push.ps1` 用 `data/kline/*.json` 的最新 `LastWriteTime` 判新鲜度；`git pull`、每小时在写的 `_heartbeat.json` 与 `xau/xag/brent` 不停刷新 mtime ⇒ 永远判「0 小时前刷过、跳过」。Actions 侧东财被限流（`data/kline/min/_status.json` 09:25 记录 `throttleHit: true`、`emRequests 5 / emFailures 5`）导致上海金日 K 停在 12-30 22:49 的夜盘快照时，本机没有补刷。
- **`assets/quote-status.js`**：新增并导出纯函数 `mergeLiveHold(quotes, good)` —— 本轮缺直连真值的标的用上次成功的直连值补位（带 `__held:true`、`__fromLocal:false`），本地快照更新鲜时保留本地；`klineMarker` 的 `更新于` 在快照非今天时带日期（`更新于 12-30 22:49`）。
- **`assets/app.js`**：`renderQuotes` 用 `sessionStorage`（`macroNewsLiveQuotes.v1`）记住各标的上一次成功的直连值（源时间不倒退才覆盖），本轮先 `rememberLive(live)` 再 `QS.mergeLiveHold`；状态仍按源时间如实判（≤5 分钟 `HH:MM · 实时`，更久 `HH:MM · 延迟`）；全局聚合改按合并后非本地项计算。刷新、轮询、切页后保留该值，东财恢复后下一轮直连真值自动覆盖（自愈）。`renderKlineLast` 的 `快照` 跨天时带日期。
- **`scripts/collect-and-push.ps1`**：日 K 新鲜度改为只读 `data/kline/<key>.json` 内容里的 `generatedAt`（排除 `_heartbeat/_status/_full`、`_1w/_1M` 与 `divlv`）：末根日期 ≥ 今天（北京）的在途标的 `generatedAt` 超阈值即陈旧，只补刷这些标的（`--kline-only <keys>`）；已收盘标的的合法陈旧不触发；全部日 K 都过期才全量补刷；`-KlineStaleHours <= 0` 保持每轮全量。用夹具验证 mtime 新鲜/内容陈旧、合法陈旧、链路停摆、阈值 0 四场景，并对真实数据扫描只挑出 `sge_au9999`。
- **缓存串**：同批 `20261225c` 资源（`app.js`/`quote-status.js`/`market.js`/`style.css`/`fed-chart.js`/`search-history.js`）统一升至 `20261225d`，`assets-version.lock.json` 同步。
- **测试**：`tests/quote-status.test.mjs` 新增 `mergeLiveHold` 五组场景（超时降级、直连恢复、完全缺失、本地更新鲜/跨天双向、无源时间）；`tests/refresh-restore.test.mjs`、`tests/collect-sync.test.mjs` 加静态守卫；`tests/market-session.test.mjs` 跨天断言同步。移动仿真 390×844×3：拦截东财后卡片保留 `768.10 / 11:42 · 实时`（不回 `761.54 本地快照`），超 5 分钟降为 `11:38 · 延迟`，放开拦截一轮轮询后自愈到 `767.90 / 11:43 · 实时`；全量 797/797 通过（82 个测试文件）。
- **未改动**：`quotes.json` 仍随服务端采集周期刷新；东财被限流期间 Actions 侧上海金日 K 仍可能滞后，但现在本机会按内容 `generatedAt` 补刷。

## [3.18.4] - 2026-12-25

### 修复：分组头与卡片状态口径分裂（DAX/CAC40、纳指期货 NQ）

用户反馈「期货」分组头显示交易中但 NQ 卡片显示延迟，「欧洲」分组头显示休市但 DAX/CAC40 卡片显示延迟。排查确认有两处根因：一是前端 META 的 `calendarMarket`（DAX→DE、CAC40→FR）从未带到行情对象上，分组头与卡片都拿展示分组 `EU` 去查日历，判不到 DE/FR 假日；二是 `FUT`（CME 纳指期货）没有假日/提前收市表，12-25 圣诞被 `futuresSession` 当成普通交易日（extended）而卡片按陈旧时间标延迟。

- **`assets/app.js`**：新增 `calMarketOf(q)`，统一从 `q.calendarMarket` 或 META 解析日历市场，并在行情组装后写回 `q.calendarMarket`；分组头、卡片状态、K 线弹窗、缓存快照、轮询全部改用同一入口。
- **`assets/market.js`**：行情源构造器同步带出 `calendarMarket`；伦敦金图注保持「节假日/半日市可能提前冻结」说明。
- **`assets/market-calendar.json`**：新增 `FUT` 表——2026-12-24 提前收市（13:15 ET，无夜盘）、2026-12-25 休市（日盘全天休市）、`holidayReopen.FUT["2026-12-25"]="17:00"`（美东 17:00 晚间同日重开）；`coverageByMarket` / `sources` / `gaps` 同步。
- **`assets/quote-status.js`**：`futuresSession` 支持休市日 + `holidayReopen` 同日重开、半日市提前收盘；`futuresLastClose` / `lastSessionStartBefore` 按交易日历与提前收盘时刻回溯。
- **测试**：`tests/market-session.test.mjs` 新增 FUT 12-24 提前收市、12-25 休市与 17:00 ET 重开、最近收盘 13:15 ET、DE/FR 卡片判休市与 `calMarketOf` 静态断言。
- **缓存串**：`index.html` 相关资源（`app.js`/`quote-status.js`/`market.js`/`style.css`/`fed-chart.js`/`search-history.js`）统一升至 `20261225c`，`assets/app.js` 拉取日历改为 `market-calendar.json?v=20261225c`；`assets-version.lock.json` 同步。

## [3.18.3] - 2026-12-25

### 修复：休市日历补齐与节假日状态/展示（伦敦金、韩国等）

2026-12-25 圣诞海外休市，用户报伦敦金停在 02:45（约 8 小时前）、韩国仍显示昨日收盘。排查确认时区链路一致（均为北京时间/UTC 明确标注），根因是**假日表缺口**与**节假日展示顺序**：`CMDTY` 无休市表、`KR` 整表为空、`ETF/SGE` 未复用 `CN` 表；交易所市场的 `klineMarker` 又被 `closedDaily` 分支抢先，休市日仍显示「收盘（日线）」。

- **`assets/market-calendar.json`**：
  - `CMDTY`（伦敦金/银、布伦特）沿用 UK 银行假日表，2026/2027 各 8 天；
  - `KR` 补 2026 官方 17 天（KRX Market Closing(Holiday)，含 06-03 地方选举临时休市、07-17 制宪节、12-25、12-31）与 2027 暂定 16 天；
  - 补 `CN`（2027-12-23 上证函〔2026〕4229号，18 个工作日）、`FR`（Euronext 2027 官方表 3 天 + 12-24/31 半日市）、`IN`（NSE/CMTR/78111，2027 共 10 天）、`VN`（HOSE 2026-12-11 通知，2027 共 13 天）的 2027 表；
  - 新增 `aliases: { ETF: CN, SGE: CN }`，`coverageByMarket` / `sources` / `gaps` 同步补齐并标明官方/暂定与剩余缺口。
- **`assets/quote-status.js`**：
  - `holidaySet` / `halfDayFor` 支持 `aliases`；
  - 节假日当天源时间落在最近交易日时段内（含平安夜提前收盘末笔）统一判 `holiday`，不再误标「延迟」；
  - `klineMarker` 节假日分支移到 `closedDaily` 之前，KR/CN 等交易所市场休市日显示「休市（上一交易日收盘）」。
- **`assets/app.js` / `assets/market.js`**：K 线弹窗在休市/延迟时把「实时」改为「最新」、休市时把「今日涨跌」改为「上一交易日涨跌」；`xau`/`xag` 图注补充节假日/半日市可能提前冻结、当日无新 bar。
- **缓存串**：`index.html` 同批资源先升至 `20261225a`（`app.js`/`style.css`/`fed-chart.js`/`search-history.js`/`market.js`/`quote-status.js`）；随后 `quote-status.js` 因分支顺序修复、`app.js` 因假日表 JSON 加 `?v=20261225b` 与 `cache: 'no-cache'` 升至 `20261225b`，`style.css`/`fed-chart.js`/`search-history.js` 按同一次发布同步升至 `20261225b`；`assets-version.lock.json` 同步。
- **测试**：`tests/market-session.test.mjs`、`tests/quote-status.test.mjs`、`tests/index-sensex-vnindex.test.mjs` 更新/新增 KR 圣诞休市、ETF/SGE alias、2027 覆盖断言；相关 83/83 通过，全量 786/787，唯一失败为既有的 `data/pboc` 日期断言（与本次无关）。
- **已知缺口**：KR 2027 为暂定表（KRX 尚未发布合并表，待发布后复核），KRX 延后开盘（2027-01-04、CSAT 日）未建模；`CMDTY` 未单列半日市，平安夜/跨年仍按 05:00 收盘口径；`FUT`（CME 纳指期货 NQ）无 CME 假日/提前收市表，节假日可能显示「延迟/交易中」；`FX` 无交易所式假日表；`CRYPTO` 7×24 无需假日表；`SGE` 节前夜盘停市等细则未单列。

## [3.18.2] - 2026-12-23

### 修复：上海金 Au99.99 日 K 成交量图注过期

- `assets/market.js` 的 `sge_au9999.klineNote` 仍写着「覆盖 2022-09-19 起；
  2022-09-15/16 无成交量数据（不估算）」——那是 2.4.11 回填时脚本按 1000 根上限请求的
  结果，不是东财源侧的真实覆盖。2.14.0 取消根数上限后，主日线实际已覆盖 2004-01-02 起
  （5589 根，仅 `2004-10-09`、`2004-10-10` 两根 `v=0`），故图上一早就有成交量柱。
- 图注改为「成交量来自东财 118.AU9999，覆盖 2004 年起；仅 2004-10-09、2004-10-10
  两根无成交量数据（不估算）」，`miniapps/macro-news/miniapp/client/assets/market.js`
  副本同步；`scripts/repair-sge-volume.mjs` 的旧口径注释一并订正。
- 缓存串：`index.html` 中 `market.js` 升至 `20261222a`，`assets-version.lock.json`
  同步（`node scripts/asset-version-guard.mjs --write`）。
- 自测：`asset-version-guard` / `sge-intraday` / `xau-minute` / `kline-guard` 54/54 通过；
  全量 782/783，唯一失败为既有的 `pboc-policy` 数据日期断言（与本次无关）。

## [3.18.1] - 2026-12-23

### 修复：联邦基金利率弹窗滚动跳变 + 关闭按钮不可达

- **滚动跳变**：悬停图表会议标记时 `fedHighlightRow` 会对列表行调用
  `scrollIntoView({ block: 'nearest' })`，但 3.9.3 起列表已无独立滚动容器、整卡只有
  `.km-box` 一个滚动层，于是被滚动的是整张卡片 —— 指针每扫过一个标记，图表就被顶出一段。
  改为**只高亮不滚动**；人行政策利率弹窗同款的 `pbHighlightRow` 一并修正。
- **关闭按钮不可达**：`.km-hd`（含右上角 ×）在滚动容器 `.km-box` 的普通流里，滚到 FOMC
  会议列表中后段即被滚走。改为 `position: sticky; top: 0` + 不透明背景，并把 `.km-box`
  顶部内边距移入 `.km-hd`（避免吸顶时顶部漏出透底带）；K 线 / 宏观 / 联邦基金 / 人行
  四个抽屉一并受益，≤640px 断点同步。自然态版式不变。
- 缓存串：`index.html` 中 `app.js` / `style.css` / `fed-chart.js` / `search-history.js`
  统一升至 `20261223b`，`assets-version.lock.json` 同步。
- 自测：桌面 1280×900 + 移动仿真 390×844 双端复现并复验（hover 扫掠 `km-box.scrollTop`
  恒 0、高亮联动保留；滚到底关闭按钮可见且可点）；`tests/fed-funds.test.mjs` +
  `tests/doc-numbers.test.mjs` 46/46 通过。

## [3.18.0] - 2026-12-20

### 新增：人行政策利率与存款准备金率（独立 `data/pboc/` 政策层）

在宏观「政策利率」段与美联储联邦基金利率并列接入人行政策利率与法定存款准备金率；两卡口径不同，
段头/详情明确提示「不构成可直接比较的利差」，不做中美政策利差。

- **口径**：当前主操作利率为公开市场**隔夜逆回购 1.25%**（2026-11-02 起）；7 天期逆回购
  （2015-10-27 2.25% → 2025-05-08 1.40%）作为历史段止于 2026-11-01，2026-11-02 起改为多重价位、
  **断点不连线**；LPR 1Y/5Y 月度报价（2019-08-20 起）；法定存准率按**大型/中小型分档**（2007 起）；
  加权平均存准率仅作注释；MLF 无单一利率，不做主利率。
- **两层数据**：`data/pboc/rates.json`（6 个工具步进序列 + 断点）、`events.json`（97 条调整事件：
  RRR 58 / LPR 23 / OMO 16，含公告日、生效日、方向、幅度、工具/期限、分档、定向/全面、人行或东财链接）、
  `index.json`（当前主口径 + levels + 计数 + 状态）。
- **手工维护**：`src/pboc-policy.mjs` 的 `OMO_7D_CHANGES`（15 条，逐条挂人行公告链接）与
  `OMO_REGIME_EVENT`；人行列表页无分页，不自动改历史，update 只做增量校验与告警。
- **脚本/工作流**：`src/pboc-policy.mjs`、`scripts/pboc-fetch.mjs`、`scripts/backfill-pboc.mjs`、
  `scripts/update-pboc.mjs`、`.github/workflows/pboc.yml`（北京 09:40 / 17:35，失败沿用旧文件，
  内容未变不写盘）。
- **前端**：政策利率段两张卡（美国 + 中国）；`assets/pboc-chart.js` 步进图、断点、事件标记（▼下调/▲上调/◆机制调整）、
  hover 卡片与可见区间事件列表；`#pbocModal` 分「政策利率」「存款准备金率」两块图，深链 `#view-macro/pboc`。
- **计数/文档**：宏观卡片 21 → **22**（20 指标 + 联邦基金 + 人行政策利率）；`doc-numbers.mjs` /
  `build-home.mjs` / README 中英 / `docs/home.md` / `docs/pboc-policy-rates.md` 同步；
  `assets-version.lock.json` 更新（缓存串 `20261220b`）。
- **测试**：新增 `tests/pboc-policy.test.mjs`（11 条）；全量 `node --test "tests/*.test.mjs"` 783/783 通过。

## [3.17.1] - 2026-12-19

### 修复：历史页频道筛选出现 `gn / cj / gj / hr` 原始码

归档前历史切片里的中新网回补条目把 URL 栏目片段直接写进了 `channel`，前端筛选片与列表、
阅读器直接展示原始值，出现 `gn 75`、`cj 60`、`gj 43`、`hr 5` 这类标签。

- `assets/app.js`：新增展示层映射 `CHANNEL_LABELS` / `channelLabel()`，
  `gn → 国内`、`cj → 财经`、`gj → 国际`、`hr → 华人`；筛选键仍使用原始 `channel`，
  条数保持不变，不合并进「国内财经」等现有分类；未登记的频道码原样返回，
  避免以后新增来源被吞掉。列表、阅读器与筛选片统一走该映射。
- 抽样核实 `cj`（21 天 / 1,921 条）：明确国际/海外财经约 **1.09%**，加边界项与港股合计约 **2%**，
  存在美联储、国际金价/油价、日韩股市等条目，故保持与「国内财经」分开，不合并。
- 自测（本地 Chrome，2026-06-01 归档日）：chips 显示
  `全部 1069 / 国内财经 290 / 外汇 207 / A股 176 / 全球 119 / 美股 89 / 国内 75 / 财经 60 / 国际 43 / 大宗 5 / 华人 5`，
  无 `gn/cj/gj/hr` 残留；四个映射分类点选后的激活态、条数、列表与阅读器频道均正确；
  注入未知频道码 `zz` 时显示为 `zz 1` 且可正常筛选。
- `index.html` + `assets-version.lock.json`：`assets/app.js` 缓存串 `20261218a → 20261219a`
  （`asset-version-guard.mjs` 校验通过，`tests/asset-version-guard.test.mjs` 11/11）。

## [3.17.0] - 2026-12-18

### 容量治理：超期 archive/history 转档只留标题层

用户接受「超期 archive/history 只留标题层」：超过 90 天从 archive 转档时剥掉 `summary`/`content`，
只保留标题、来源、发布时间、原链接与检索/列表必需字段（id/channel/official）；读者点原链接看全文。
3.11.0 的「不得截断，摘要/URL 一个不丢」约束废止，改为「**不减条目、只降字段**」。

- **`scripts/news-db/history-slice.mjs`**：
  - `archiveItemToSlice` / `packItem` 只输出 `i/t/u/c/o/k/p`，不再写 `s`（摘要）与正文；
  - `stripSliceSummary` 把旧 history 条目剥成标题层；`mergeDaySlices` 对到期日旧 history 摘要一并剥除，
    并保留 archive 内重复 id（真实 2026-11~12 归档多天带 1~4 条重复 id，旧实现会少条并触发校验失败）；
  - `buildDayDoc` 固定输出标题层（`--summary-chars` 兼容旧命令但忽略）。
- **`scripts/archive-rollover.mjs`**：转档写入标题层；回读校验改为「条数 ≥ 交接前 max(history, archive)、
  历史 id 全在、全部条目无 `s`/`content`、title/url/channel/ts 对得上」；重叠日历史摘要剥离也触发重写；
  保留窗口内与当天 archive 不动（早报/要闻流的当天正文不受影响）。
- **`scripts/export-history.mjs` / `scripts/news-db/export-history-range.mjs`**：后续导出同样只出标题层。
- 索引/检索同步：`history/index.json` 条数 `n` 不变、体积 `b` 随文件更新；`data/index.json` 与
  `search-history` 分片重建；检索本来就是 6 字段（不含摘要），命中数与排序不变。
- **实测（临时副本端到端 + 真数据统计）**：当前 90 天 archive 全量转档 89 天成功（12-18 因当日图谱
  尚未生成被门禁挡下）、0 失败，history 96.67→110.15 MiB、archive 72.37→1.17 MiB；
  稳态 history 月增由旧口径 **15.72** 降到 **7.14 MiB/月**；Pages 1 GiB 寿命由约 2029-02 推到约 2030 初，
  但检索 32 MB 硬闸（约 2027-02）与 repo/pack 增速不受影响。存量 2026-05~09 旧摘要 24.38 MiB 未自动清洗。
- 文档同步：`docs/superpowers/specs/2026-11-02-history-news-design.md` §6/§14、
  `docs/capacity-exit-strategy.md` §1.4 更正 + §6 重测、`docs/archive-2021-feasibility.md`、
  `docs/history-external-backfill.md`、README 中英文。
- 测试：全量 `node --test tests/*.test.mjs` **772/772**（`archive-rollover` / `history-slice` 新增标题层、
  重复 id、当天正文保留、检索分片同步用例）。

## [3.16.4] - 2026-12-18

### 信用与流动性两项恢复变化率 + 3.16.3 多视口复审

两个收尾：把「信用与流动性」两项的相对百分比放回正文行；并按
`docs/macro-cards-layout-review-2026-12-17.md` 的几何实测方法对 3.16.3 做多视口复审，
修掉窄视口下的两处真实缺陷。复审报告：`docs/macro-cards-viewport-review-2026-12-18.md`。

**改动**：

`assets/app.js`：

- 新增 `INLINE_REL_KEYS` 白名单（`margin` / `social_financing`），
  把「哪些卡恢复变化率」写死成可审计的一行；
- 没有预期带的卡把变动值与变化率装进 `mc-chg-tail`，整体顶到卡片右缘，
  与有预期带的卡的预期值同列；内联后不再重复挂 title；
- 有预期带的卡（非农 / ADP）与单位是 % 的卡（国债收益率 / CPI 等走 pp）维持 3.16.3 口径 ——
  变动值右缘要让给预期值，变化率仍只在 title 里。

`assets/style.css`：

- 新增 `.mc-chg-tail` / `.mc-chg-rel`：变化率用 `--ink-faint` 淡灰小字跟在数值后，
  不参与 good / bad 语义色（红绿仍只表达「好 / 坏」）；
- 主题段单列断点 820px → 900px（见下）。

`assets/macro.js`：`fmtChange` 注释同步 —— rel 仍由 fmtChange 单独返回（正文文本里不混百分比），
放到哪里由卡片决定。

`tests/macro-card-review.test.mjs`：新增三条 3.16.4 用例 —— 内联口径与样式契约、
白名单与数据一致（没有发布事件的指标若要内联变化率，必须先进白名单）、断点位置。

`index.html` + `assets-version.lock.json`：`assets/app.js` / `assets/macro.js` /
`assets/style.css` / `assets/fed-chart.js` / `assets/search-history.js` 共用缓存串 20261217d → 20261218a。

**多视口复审发现并修掉的缺陷**（3.16.3 线上代码，本轮实测）：

| 缺陷 | 触发区间 | 实测 | 根因 |
| --- | --- | --- | --- |
| 环比值 / 预期差被省略号截断 | 视口 ≤ 837px | `us_nfp` 环比值 `-15.0万人` 54 > 50；≤ 828px 时 `us_nfp` / `us_adp` 预期差 `-9.6万人` / `-0.4万人` 43 > 40 | 820px 断点只让主题段单列，821~880px 仍是两列专题 × 组内两列 = 一行四张卡，每张卡只有 ~181px |
| 名称换行导致同排卡高不齐 | 视口 ≤ 868px | `us_ism` 名称行高 17.5px → 35.1px，景气组卡高 170px 而其他组 153px | 同上：卡宽不够，名称折行把整组卡拉高 |

处置：主题段单列断点提到 900px（组内仍两列，卡宽回到 ~380px 以上）；
国债 / 政策利率专区的 4 → 2 档仍按 820px 收。修复后 18 档视口全部无裁切、无错位、无横向滚动。

**不做**：两融「余额下降算好还是坏」的方向口径 —— 3.16.3 起两融走中性灰（不判好坏），
本轮未获口径确认，不动；变化率内联与这个口径无关，两件事分开处理。

## [3.16.3] - 2026-12-17

### 宏观卡片第二轮：数值对齐、语义色收口与精度回归修复

复审 3.16.2 的线上落地结果（`docs/macro-cards-layout-review-2026-12-17.md` 复审节），
修掉 3.16.2 引入的精度回归，把「环比」与「预期」两行的数值对齐到同一列，
并让红绿只承担「好 / 坏」一种含义。

**改动**：

- `assets/style.css`：
  - 新增语义色令牌 `--good` / `--bad`：3.16.2 用 `--down` 表示 good、`--up` 表示 bad，
    变量名与语义相反，以后改配色会静默反向；
  - `.mc-chg` 由 flex 改两列栅格，`.mc-chg-cell` 与 `.mc-ev-cell` 同构（标签在左、数值右对齐）；
    有预期带的卡，环比值与预期值右缘重合；`.mc-chg.no-slot`（国债 / 两融）把数值顶到卡片右缘；
  - 方向中立指标（国债收益率、两融余额）改中性灰 `.neu`，红绿只表达「好 / 坏」；
  - `.mc-more` 箭头由 `--ink-faint` 提到 `--ink-mute`，hover 时用主色。
- `assets/macro.js`：
  - `changeDir()`：不判好坏的指标由 up/down 改 `neu`；
  - `fmtChange()`：百分点至少两位小数（失业率写 -0.10pp，不再同屏 1 位 / 2 位混排，
    收益率 4 位保留）；差值为 0 写「持平」，不再出现「±0.0pp」；
    相对百分比从正文行移到 `rel` 字段，交给卡片挂 title。
- `assets/app.js`：
  - 环比行改用 `.mc-chg-cell`，与预期带同构；`reserveEventSlot` 提前求值，
    决定环比行按几列排；
  - 预期差补单位（% → 百分点 pp，万人 / 亿元 → 原单位），百分点同样至少两位小数；
  - 政策利率卡的变动行加 `no-slot`。
- `tests/macro-card-review.test.mjs`：同步 3.16.3 的期望值，并补三条专项用例
  （对齐契约、语义色令牌、预期差单位）。
- `index.html` + `assets-version.lock.json`：`assets/app.js` / `assets/macro.js` /
  `assets/style.css` 缓存串 20261217c → 20261217d。

**不做**：政策利率专区维持 1/4 栅格（并进国债专题会让左右不对称），见复审节。

## [3.16.2] - 2026-12-17

### 宏观卡片可读性修复：语义涨跌色、变动标签与信息密度

按审查文档 `docs/macro-cards-layout-review-2026-12-17.md` 的 L-01 ~ L-08 落地，
保留 3.16.1 固定两行事件槽与同专题等高结构，只改展示层与必要的指标元数据。

**改动**：

- `src/macro-series.mjs` + `data/macro/index.json`：为 11 个方向性指标补
  `betterWhen: 'up' | 'down'`（如 PMI/非农/ADP/社融越高越好，CPI/PPI/失业率
  越低越好）；国债收益率与两融余额保留 `null`，沿用红涨绿跌符号色。
- `assets/macro.js`：新增 `betterWhenOf()` / `changeDir()`，有方向时按经济含义
  输出 `good`（绿，有利）/ `bad`（红，不利）；新增 `fmtUnit()` 把展示单位
  「万」统一为「万人」（底层数据契约不变）；`fmtChange()` 精度与数值共用
  `decimals`（如债券 4 位、CPI 2 位、美国失业率 1 位），去掉非 `%` 项后混拼的
  「（±%）」相对百分比后缀。
- `assets/app.js`：
  - L-02 变动行拆为灰色口径标签（月频「环比」、日频「较前日」）+ 数值；
  - L-01 卡片与弹窗预期差改用语义方向着色；
  - L-04 空槽由完全隐藏改为极淡占位说明：中国卡「暂无发布预期」、美国卡无修正
    「无前值修正」，固定槽高不变；
  - L-05 前值/初值修正文案补「上修 / 下修」，颜色改中性灰；
  - L-07 政策利率卡进入 4/2/1 栏栅格（桌面 1/4 宽）；
  - L-08 去掉冗余的「图表 ›」文案，仅保留 `aria-hidden` 的弱化箭头 `›`。
- `assets/style.css`：补齐 `good/bad`、`.mc-chg-k`、`.mc-ev-empty`、中性灰
  `.mc-rev`、日/月频徽章统一中性灰、政策利率卡响应式栅格与弱化箭头样式。
- `index.html` / `assets-version.lock.json`：缓存串升至 `20261217c`
  （`app.js`、`style.css`、`macro.js`、`fed-chart.js`、`search-history.js`）。
- `tests/macro-events.test.mjs` 同步 L-04 占位断言；新增
  `tests/macro-card-review.test.mjs` 覆盖 L-01 ~ L-08 的纯函数与源码契约。

**验证**：

- 全量 `node --test "tests/*.test.mjs"` 761/761 通过；`asset-version-guard` 通过。
- Chrome headless 七视口（1024 / 1280 / 1600 / 768 / 820 / 390 / 375）实测：
  四专题卡片高度差 0px、底部行基线差 0px、6 条有效预期行单行不折行、
  4 个「暂无发布预期」与 3 个「无前值修正」淡占位可见、全局无横向溢出；
  政策利率卡各视口均与同栏卡片对齐且无溢出。

## [3.16.1] - 2026-12-17

### 布局修复：宏观卡片固定事件槽位，恢复整齐网格

3.16.0 给美国六项宏观卡片加「预期 / 预期差 / 前值修正」后，卡片高度随期次
（是否有前值修正）和中国卡/美国卡是否带事件行而变化，破坏原有整齐网格：同一
专题内卡片高矮不一、「所属期 / 图表› / 来源」基线错位，窄卡片下「预期 55.0
预期差 +0.4」还会折到第二行。本次只改展示层，不动事件数据、接口与弹窗事件表。

**改动**：

- `assets/app.js`：`macroCard()` 在涨跌行后渲染固定两行事件槽 `.mc-event-slot`
  （第 1 行「预期 | 预期差」两列，第 2 行固定「前值修正」占位，无修正也留空）；
  `macroSection()` 对含事件指标的专题统一传入 `reserveEventSlot`，同一专题内的
  中国卡也保留同高空槽。事件数值拆成 `.mc-ev-cell > .mc-ev-k + .mc-ev-v` 两列。
- `assets/style.css`：`.macro-card` 改为纵向 flex + `height:100%`；`.mc-event`
  改为两列 grid 并 `white-space:nowrap`，禁止预期信息折行；`.mc-rev` 固定行位、
  单行省略；`.mc-ft` 用 `margin-top:auto` 让底部信息基线对齐。
- `index.html` / `assets-version.lock.json`：缓存串升至 `20261217b`
  （`app.js`、`style.css`、`fed-chart.js`、`search-history.js`；`macro.js` 未改）。
- `tests/macro-events.test.mjs`：补充事件槽位、两列不换行、空占位与卡片纵向 flex
  的源码契约断言。

**验证**：

- Chrome headless 实测 1024 / 1280 / 1600 / 768 / 820 / 390 / 375 共 7 个视口：
  物价、就业、景气专题卡片高度差均为 0px，`.mc-period / .mc-more / .mc-ft /
  .mc-src` 行内基线差均为 0px；6 条有效预期行高度 14.39px 单行不折行，20 个
  数值单元格无截断；4 张中国卡空槽高 28.78px 与同组美国卡一致；全部视口无横向
  溢出。
- `node --test "tests/*.test.mjs"` 756/756 通过；`asset-version-guard.mjs` 通过。

## [3.16.0] - 2026-12-17

### 新增：美国六项宏观指标的「一致预期 / 实际公布 / 前值修正」事件层

宏观页原来只有公布值序列（`data/macro/<key>.json` 的 `{t,v}` 只存当前最新修订值），
没有市场预期、预期差，也没有前值修订历史。本次为美国 CPI、ADP、非农、失业率、PPI、
ISM 制造业 PMI 新增独立事件层；现有 20 项序列与 `daily.json` 契约保持不变。

**数据源与口径**：

- 事件源用华尔街见闻财经日历非官方端点（免费无 key），按稳定 ticker 映射六项：
  `US111017`（CPI）、`US121065`（ADP）、`US121058`（非农）、`US121050`（失业率）、
  `US111042`（PPI）、`US151132`（ISM）。单次窗口最多约 8 天；晚间补采取最近 7 天并幂等合并。
- 事件文档 `data/macro/events/<key>.json` 字段：`period / releaseAt / actual /
  consensus / prior / priorRevised / priorLatest / surprise / actualLatest / revisions`；
  列表摘要为 `data/macro/events/index.json`。
- `actual` 是首次发布值，写入后不可变；后续变化只追加到 `revisions` 并更新 `actualLatest`。
  WSCN 的 `previous` / `revised` 记为上一期修订；ADP 的 `revised` 实测长期为空，用
  「初值 vs 当前官方序列」补出修订；PPI 的 5.7(WSCN) 与 5.71(FRED) 按事件小数位比较，
  不算修订。
- 历史起点 2010-01（WSCN 实测 2009-12 无数据）；`us_ppi` 源端在 2010~2013 没有
  headline PPI 事件，实际从 2014-01 起；其余五项覆盖 2010-01 ~ 2026-11。

**后端与定时链路**：

- 新增 `src/macro-events.mjs`（解析、质量门、合并、修订记录、索引、`syncMacroEvents`）；
  `src/portfolio.mjs` 新增 `fetchWscnCalendarWindow()`。
- 新增 `scripts/backfill-macro-events.mjs`：2010-01-01 起按 7 天窗口回补，支持
  `--from/--to/--dry-run/--pace`。
- `scripts/refresh-macro-late.mjs` 在 23:30~02:00 晚间补采同一轮同步事件（失败不影响
  现有月度与序列更新）；`.github/workflows/snapshot.yml` 的 path 过滤补新文件。
- 回补落盘：`us_cpi` 201、`us_adp` 162、`us_nfp` 202、`us_unemployment` 202、
  `us_ism` 203、`us_ppi` 153 条事件，合计约 500 KB。

**前端**：

- `assets/macro.js` 新增事件索引与单指标事件懒加载；`assets/app.js` 卡片增加
  「预期 / 预期差」和「前值修正 / 前值 / 初值→现值」摘要行；详情弹窗新增最近 12 期
  事件表（所属期、发布北京时间、公布、预期、预期差、前值）与修订记录列表。
- `index.html` 宏观弹窗新增 `#mmEvents`；`assets/style.css` 配套样式；资源缓存串统一
  升到 `20261217a`（`assets-version.lock.json` 已同步）。

**验证**：

- `node --test "tests/*.test.mjs"` 756/756 通过；新增 `tests/macro-events.test.mjs` 覆盖
  解析/空值/单位/预期差/非农前值修正/ADP 补修订/PPI 小数位/初值不可变/幂等/数据文件。
- `node scripts/refresh-macro-late.mjs --force --dry-run` 事件同步幂等输出
  「macro/events 无变化」；本地浏览器验证卡片预期差与 ADP 弹窗事件表/修订记录。
- 上线后需观察一轮真实美国 CPI/ADP 发布日的晚间补采时间；WSCN 为免费非官方源，
  公开站点的再分发条款待确认。

## [3.15.2] - 2026-12-16

### 修复：伦敦金 / 布伦特等 24h 品种日 K 末根盘中滞后最长 6 小时

**现象**：12-16 19:00 北京，伦敦金分钟 K 已到 19:00，日 K 末根仍停在 14:18 的 3683.60
（实时 3651.26）；布伦特同样停在 14:18 的 83.74。页面标「盘中值·未定稿（快照 14:18 ·
已滞后约 4 小时 40 分）」。新浪外盘源侧其实在实时更新（19:00 实测 XAU 12-16 收 3653.34、
OIL 84.03）。

- **根因**：`update-kline-last.mjs` 的盘中更新只放行北京 02/08/14/20 四个整点窗口且同窗
  5 小时节流。3.7.3 的「在途 bar 60 分钟放行」在 3.7.4 被收窄为「有交易时段（MARKET_SESSIONS）
  且末根晚于北京今天」⇒ FX / CMDTY / CRYPTO 一律返回 false。伦敦金/银、布伦特均为 CMDTY，
  14 点窗口写完（14:18）后 15~19 点的轮次全部被挡，要等 20 点窗口才能再写。
- **修复**：`isLiveLastBar()` 对 CMDTY 与 CRYPTO 恢复在途判定——末根或源侧最新 bar（新增
  `srcLast` 参数，切日后新 bar 先出现在源侧时靠它识别）晚于最近一次日线收盘即算在途，
  不看 4 窗口，只保留 60 分钟最小间隔。写盘体积：CMDTY 3 个文件约 1.6 MB/轮 +
  CRYPTO 1 个约 0.5 MB/轮；FX（14 个文件约 13.7 MB/轮）仍按 4 窗口 + 5 小时。
- **效果**：伦敦金/银、布伦特、BTC 的日 K 末根随 `kline-minute.yml` 的小时轮更新，
  滞后从最长约 6 小时降到约 1 小时；收盘定稿逻辑（CMDTY D+1 05:00 / CRYPTO D+1 08:00）不变。
- 回归测试：`tests/kline-finalize.test.mjs` 更新 FX/CMDTY/CRYPTO 断言，新增切日边界与
  `srcLast` 用例。无前端改动，缓存串不升。

## [3.15.1] - 2026-12-16

### 宏观页按专题分组（20 项指标 + 政策利率，共 7 段）

3.15.0 把指标扩到 20 项后，除中美国债外的 12 张卡平铺在一个网格里，中美、主题、频率全混在一起。
本次只改信息架构与前端布局，不动取数、采集时序、`daily.json` 契约。

**分组与数据模型**：

- `src/macro-series.mjs` 的 `MACRO_SERIES` 每项新增 `section`：
  `prices`（物价）/ `labour`（就业）/ `business`（景气）/ `credit`（信用与流动性）/ `rates`（国债）。
- `buildMacroIndex()` 把 `section` 透传到 `data/macro/index.json`；`daily.json` 与
  `data/macro/<key>.json` 的 item 契约不变。
- 前端按 `section` 分段：物价 / 就业 / 景气 / 信用与流动性四段 + 中美国债两个专区；
  主题卡片加「中 / 美」小标签，国债与政策利率专区不重复标注。
- 联邦基金卡包进「政策利率」段头（`政策利率 · 联邦基金 / FOMC`）；宏观副标题改为
  「20 项指标 · 物价 / 就业 / 景气 / 信用与流动性 / 中美国债」+ 更新时点。

**响应式布局**：

- 桌面（> 820px）：主题段两列并排，每个主题内 2 列卡片；国债专区整行 4 档同屏，
  修掉原先 3+1 的孤儿卡。
- 平板 / 大屏手机（481–820px）：主题段改单列，主题卡片 2 列，国债 2 档/行。
- 手机（≤ 480px）：主题卡片单列，国债仍 2 档/行；间距、卡片内边距、数值字号同步收紧。
- 已用真实页面在 **320 / 390 / 430 / 768 / 1024** 五档验证：无横向溢出，卡片与段头均可读。

**其他**：

- `assets/macro.js` 补齐 8 个新指标的图下口径注记（PPI / 失业率 / ISM / 非农 / ADP 等），
  月度项加统一兜底文案，不再出现空白注记；顺带更新文件头与缓存注释里的陈旧口径。
- 新增测试：section 计数固定、`buildMacroIndex()` 透传、`index.json` 与元数据一致、
  前端分段/国债专区/响应式断点的静态契约。
- 回归：`node --test "tests/*.test.mjs"` 全绿；`node scripts/doc-numbers.mjs --check` 通过。

## [3.15.0] - 2026-12-16

### 新增：8 个中美关键月度指标接入宏观页（20 个指标 / 21 张卡）

补齐中国 PPI、中国城镇调查失业率，以及美国 CPI / PPI / ISM / 非农 / 失业率 / ADP。
`MACRO_SERIES` 12 → 20 项，`index.json` / `daily.json` schema 不变；前端按 key 自动出卡，`assets/` 无需改动。

**取数与口径**：

- 中国 PPI：东财 `RPT_ECONOMY_PPI` 的 `BASE_SAME`（同比），251 个月（2006-01 起）。
- 中国城镇调查失业率：统计局新版 `esData`（全国 ID `3888eac6…`），2018-01 起 106 个有值月；空值跳过。
- 美国 CPI / ISM / 非农 / 失业率：东财 `RPT_ECONOMICVALUE_USANEW` 一次分页请求（4 个 ID 共用）；
  非农 `VALUE` 是**千人**，入库 `/10` 折万（-6 → -0.6 万，不是 -6 万）。
- 美国 PPI：FRED `PPIFID`（final demand，非季调，指数）→ 同比，193 个月（2010-11 起）。
  东财只有环比/核心同比，BLS 直连 403。
- ADP：官网 `ner_production.json` → `line_national.json` → `line_national.csv`，水平值差分，
  202 个月（2010-02 起）；按「无商业化计划、内部使用」接入。

**落盘与回补**：

- `data/macro/` 新增 8 个序列文件；实际回补长度：`cn_ppi` 251、`cn_unemployment` 106、`us_cpi` 225、
  `us_ppi` 193、`us_ism` 226、`us_nfp` 227、`us_unemployment` 226、`us_adp` 202。
- `scripts/backfill-macro-series.mjs` 增 8 个 loader；`scripts/backfill-macro.mjs` 的月度 key 改为复用
  `MONTHLY_MACRO_KEYS`，历史日记录补月度项时不再只认社融 / CPI / PMI。

**时序**：

- `src/macro-refresh.mjs` 新增 `mergeLatestMonthly`：只允许所属期变新或同月修订，更旧不动。
- 新增 `scripts/refresh-macro-late.mjs`：北京时间 23:30 ~ 次日 02:00 补采美国 6 项
  （东财 4 项 + PPI + ADP），合并进 `daily.json` 最新记录并同步 series；
  `snapshot.yml` 已接线（`macro_now` / `macro_dry_run` 可手动验证）。
- 17:13 日常采集与次日兜底不变；`daily.json` 最新记录已补入 8 个 items。

**测试与文档**：

- 新增 `tests/macro-indicators.test.mjs`：月份解析、FRED 同比、ADP 连续月差分、NBS 空值、
  非农单位、月度合并、loader/workflow 接线、数据文件护栏。
- `tests/doc-numbers.test.mjs` 的宏观 key 清单 12 → 20，并修正 `daily.json` 最新记录取 `[0]`。
- README 数字 13/12 → 21/20；可行性文档补 §0.2 实施状态与验收结果。
- 回归：`node --test "tests/*.test.mjs"` **742 项全绿**；`node scripts/doc-numbers.mjs --check` 通过。

**未验证 / 风险**：

- FRED / NBS / ADP 的 GitHub Actions 出口未复测；本机 20/20 成功。FRED 在本机 Node 回补成功，
  但 Code Mode/curl 曾超时。
- NBS 2026-11 已发布 5.1%，12-16 16:37 `esData` 仍未落值，故 `cn_unemployment` 最新为 2026-10；不补 0。
- ADP license 限制商业使用；本项目按无商业化计划使用，若对外商业化需重新评估。

## [3.14.0] - 2026-12-14

### 新增：收益率从「一条 10Y」扩成中债四档 + 美债四档（数据侧）

原来宏观页只有一条 10Y 美债曲线，中债只在行情里挂了单点 `cgb_1y`（1Y 收益率，还是从曲线表第 4 列
硬编码抠出来的）。期限结构缺了主力档位，看不了曲线陡平。

**取数与请求数**（扩档不等于扩请求）：

- 中债 `queryGjqxInfo` 一次返回**整条曲线**（隔夜/3月/6月/1年/3年/5年/7年/10年/30年），
  `fetchCgbCurveOneY` 改名 `fetchCgbCurve`，返回 `{srcDate, y1, y5, y10, y30}`；
  列位置改成按表头标签（「1年」「5年」…）定位，表头不可用才退回固定列号（4/6/8/9）。
  `fetchCgbCurveLatest()` 按进程缓存 —— 4 个宏观指标 + 1Y 日 K 共用同一次请求。
- 美债四档在**东财同一张表**的相邻列，一次请求取回后复用（`fetchUsTreasuryRows` 按目标日缓存）。
  列义没有按猜测写：2026-12-10 的四个值与 FRED DGS2/DGS5/DGS10/DGS30 逐一对上
  （4.78 / 4.78 / 4.93 / 5.30 全等）⇒ `EMG00001306=2Y`、`1308=5Y`、`1310=10Y`、`1312=30Y`。
  ⚠ 同表里 `EMM00588704/166462/166466/166469` 是**中国**国债的 2Y/5Y/10Y/30Y，别混用
  （它们与中债同日值全等，可作交叉校验，但不作为取数源）。
- ⚠ 中债关键期限**没有 2Y**（隔夜→3月→6月→1年→3年→5年→7年→10年→30年），所以只有
  1Y/5Y/10Y/30Y 四档，不存在 `cn2y`。

**行情摘牌**：`cgb_1y` 从「A股」组摘掉（行情标的 79 → 78），改由宏观序列 `cn1y` 承载。

- `PORTFOLIO_QUOTES` 与其高频/全量两条链路里的 cgb 补值段（含 `_srcDate` 透传、`fetchPrevCgb1y`
  算上一交易日）一并删除；`DAILY_PUBLISH` 只剩 `usdcny_mid:'09:15'`。
- `src/snapshot.mjs` 的目标列表同步删 `cgb_1y`（与 `data/quotes.json` 同一个 commit，
  否则 5 个 `tests/index-*.test.mjs` 的 `TARGET_COUNT` 会红）。
- **保留** `data/kline/cgb_1y.json` 及其日/周/月写入：专题里 1Y 的历史读的是它，
  摘掉行情登记不等于停更。

**宏观序列**：`MACRO_SERIES` 5 → 12 项，新增 `cn1y/cn5y/cn10y/cn30y`、`us2y/us5y/us30y`，
并给每一项加 `topic:'cn'|'us'`（`seriesDoc` 与 `index.json` 的 items 都带），供前端分组。

- ⚠ `VALID_RANGE` 必须同时加全部新 key：漏了不会报错，那些日期会被 `validMacroValue`
  静默判掉、页面只剩「暂无数据」。新增一条单测专门守这个（每条序列必须有 topic 且落在护栏内）。
- 收益率取值 `v<=0` 直接判缺失（东财休市日会发 null/0，写进序列会让折线扎到 0 再弹回）。
- `DAILY_MACRO_KEYS` 扩到 9 个日频 key（中债 4 + 美债 4 + 两融）；
  `scripts/backfill-macro.mjs` 的补新段改用 `fetchDailyMacroItems()`（一次把日频项全部回源，
  底层仍是中债 1 次 + 东财 1 次请求），逐日重建段顺带把中债四档写进 `daily.json`。

**数据落点**（`data/macro/`）：

| key | 点数 | 起始 | 频率 |
| --- | --- | --- | --- |
| cn1y | 4116 | 2010-01-04 | 日 |
| cn5y / cn10y / cn30y | 4116 / 4116 / 4116 | 2010-01-04 | 日 |
| us2y / us5y / us10y / us30y | 9000 / 8965 / 9000 / 7971 | 1990-12-19 | 日 |
| margin | 4057 | 2010-03-31 | 日 |
| social_financing / cpi / pmi | 142 / 227 / 227 | 2015-01 / 2008-01 | 月 |

- `cn1y` 由 `data/kline/cgb_1y.json` 的 4116 根一次性播种（同一中债源，不重抓）；
  5Y/10Y/30Y 由 `scripts/backfill-cgb1y.mjs` 逐日回补（同一次请求顺带出四档，4116 天 / 304 个节假日 / 0 失败）。
- `scripts/backfill-cgb1y.mjs` 的断点判据从「1Y 日 K 有这天」升级为「日 K + 5Y/10Y/30Y 都有这天」
  （否则已有的 4116 根 1Y 历史会让新三档一天都补不上），落盘计数也从「新增日 K 数」改成「取到的曲线数」。
- `us5y` 少 35 根、`us30y` 少 1029 根是真实缺口（美债 30Y 在 2002~2006 停发），不补 0。

**图谱**：`国债1Y` 节点（原指向 K 线 `cgb_1y`）改为宏观 `cn10y`（`short` 改成「国债10Y」），
传导 `pboc → cn10y` 的 id 随之变成 `tr-pboc-cn10y`；`CALC_VERSION` 未动（不抬缓存串，避免与
未改动的 `assets/graph.js` 里的 `GRAPH_CALC_VERSION` 对不上）。

**口径与测试**：`scripts/doc-numbers.mjs` 注释里的「组合余量含 1Y 国债」「示例 79」改掉（余量 14 → 13）；
`README`（中英双版）、`docs/home.md`、`doc-check.yml` 里写死的「5 个宏观指标 / 1Y 国债 17:00 补 K 线 /
`kline/cgb_1y*` 说明 / 组合表 1Y 行」一并改到与代码一致，数字标记由 `node scripts/doc-numbers.mjs --write`
回填（79→78、14→13、5→12、6→13）。
`tests/doc-numbers.test.mjs` 里读 `daily.json` 的 `[0]` 改成读最后一条 —— `daily.json` 是追加快照，
`[0]` 是最老那条（仍是 5 项），按它断言会随历史增长而误报。

回归：`node --test "tests/*.test.mjs"` **727 项全绿**。数据侧这次不动 `assets/`（前端改动见下一小节，缓存串随之上抬）。
`data/` 下的历史快照一个没动（`index-sse50.test.mjs` 还锁着 2026-11-02 那份的 `cgb_1y`）。

### 新增：宏观页两个国债专区 + 日/周/月/年聚合；首页速览固定 7 张

**两个专区**：宏观页在「两融 / 社融 / CPI / PMI / 联邦基金」之外，按 `index.json` 的 key 形态
`/^(cn|us)\d+y$/` 分出「中国国债收益率」「美国国债收益率」两段，形制沿用行情页分组头
（`.mkt-hd` / `.mkt-name`），段头带「多期限同屏」入口。分组不写死名单、也不拿 `topic` 当专区
（`topic:'cn'` 同时包含两融/社融/CPI/PMI），避免第二个真相源。

**图表形态**：日频 K 线的实体只有 0.00px（`o==c` 恒成立，100% 画成阳线），周频跨标的又自相矛盾
（美债实体 8.9px、中债 2.9px），所以宏观图统一折线，把日/周/月/年做成聚合维度：

- `MacroData.aggregate(bars,'w'|'M'|'y')`（`assets/macro.js`）：开=期内首日、高=期内最高、
  低=期内最低、收=期末最后；`t` 取期末日期，另带 `s`=期首日期（值域窗口的起点要用它，
  否则区间开头那几天的日频收盘价会漏在窗口外，日频与周频的极值对不上）。4116 点月聚合 0.2ms、周 2.0ms。
- `assets/macro-chart.js` 新增区间带（16% 透明，期内高低）与极值标注：单序列开，多期限同屏关；
  值域一律按 close 算（区间带不参与）。
- **切周期不跳轴的两处配套**：① 值域按 `domainBars`（未聚合的日频 close）在可见窗口内取极值，
  窗口起点用首个可见桶的 `s` 而非期末 `t`；② 切周期时 `setData` 传 `resetZoom`，把
  `barsShown/offset` 复位（周点的 255 个 ≠ 日点的 255 个，沿用旧点数会把窗口缩到最近一小段，
  表现为 Y 轴跳一下）。区间 chips 切换仍保留缩放，与 K 线语义一致。
- 多期限同屏：四条收益率共用一条日期轴（按日期键取并集，不按数组下标），缺值处断线不硬连，
  左上角带图例；悬停浮窗逐档列出当期值。
- 柱状指标（社融）与月频指标不参与周期切换，`#mmPeriods` 整行隐藏；`assets/style.css` 补
  `.macro-topic` / `.macro-multi` / `.km-agg`。

**首页七项**：`build-home.mjs` 不再假设「首页宏观 = 全部卡片」，改成显式 `HOME_MACRO_KEYS`
（两融、10Y 国债、10Y 美债、社融、CPI、PMI、联邦基金），断言从「卡片数等于总数」改成
「7 个 key 都能在 index items 里找到」。第二栏标题自然变成「宏观卡片 · 7 / 13」；
两张国债相邻，便于直接读中美利差；标签用 `10Y国债` / `10Y美债`（不加市场前缀）。

**深链**：新增 `#view-macro/cn`、`#view-macro/us`。原 `fedOpenFromHash()` 的语义是「白名单内
任何子段 = 打开 fed」，直接加 `cn` 会弹联邦基金，所以拆成 `macroSubFromHash()`（`'fed'|'cn'|'us'|''`）
再分派：`fed` 开弹窗，`cn`/`us` 先 `await renderMacroList()` 再滚到专区（否则目标还是骨架屏）。
地址规范化条件也从「有子段就打回」改成「子段不在白名单才打回」；`tests/home-route.test.mjs`
补 3 条用例（子段白名单 / cn、us 深链 / 页面分派与滚动时机）。

**口径与文案**：行情 79→78、首页宏观 6→7、全部宏观 13、`macroIndicators` 12，`index.html`
的 og/twitter description、hero 副标题、两条 lane、「57 个标的」旧注释一并改掉；README 中英双版
删掉「1Y 国债日 K」「17:00 补 K 线」「`kline/cgb_1y*`」「组合表 1Y 行」等过期说法；
`docs/home.md` 的两个数字口径与速览行改成 7 / 13。`node scripts/doc-numbers.mjs --write` 后
两版 README 标记全部一致。

**缓存串**：共享四文件（`app.js` / `style.css` / `fed-chart.js` / `search-history.js`）
`20261214c` → `20261214d`（约定必须同串，`style.css` 本次没改内容也一起抬，守卫按「只抬串」
放行）；`home-route.js` → `20261212g`，`macro.js` / `macro-chart.js` → `20261214a`；
`graph.js` 与 `GRAPH_ASSET_V` 未动。`node scripts/asset-version-guard.mjs --write` 已同步锁文件。

回归：`node --test "tests/*.test.mjs"` **731 项全绿**；桌面 1440×900 / 1280×800、手机 390×844
实跑验收（两专区渲染、周期切换前后 Y 轴刻度完全一致、多期限同屏四条线不重叠、首页 7 行且第二栏
`7 / 13`、`#view-macro/cn`/`us` 直达并滚到位、`fed` 只弹联邦基金弹窗、未知子段打回列表）。

## [3.13.0] - 2026-12-14

### 新增：行情卡片的标的名称可一键复制（右下角小按钮）

现象：想抄一个标的名称，按住鼠标横拖/竖拖都选不中文字 —— 卡片里没有任何选区，只是
`#` 跳了一下或者什么也没发生。

先把「名称到底画在哪、被谁抢走」查清楚，不猜：

- 名称是 **DOM**（`span.q-name`，`buildQuotes` 建的），不是画布；`document.elementFromPoint`
  命中 `SPAN.q-name`，祖先链 `span.q-name → div.q-name-box → div.q-hd → a.q`。
- 全站**没有** `user-select:none`（`body` / `.q` / `.q-name` 实测都是 `auto`），
  `touch-action` 只写在 canvas 上。
- 抢走手势的是**原生链接拖拽**：卡片整张是 `<a href="#">`，`draggable` 默认 `true`，
  按下拖动先被当成「拖链接」，选区根本没建立（拖完 `getSelection()` 为空、`type: "Caret"`；
  同样手法拖非 `<a>` 的 `.mkt-name` 能正常选中，作为对照）。
- 顺带澄清：K 线弹窗是手写 canvas（`kline.js`），没有 ECharts `roam`；`roam: true` 只存在于
  图谱页的 ECharts graph。所以这不是「roam 抢监听」问题。

修法（只做行情卡片，不动 K 线抽屉）：

- 卡片右下角加一个 30×30 的复制按钮（`button.q-copy`）。位置选右下而不是右上：右上角是
  `.q-px` 现价（right 对齐，压上去比压名字更糟）；名称在上方且带 ellipsis，右下离名字最远。
- 按钮绝对定位、不参与 `.q-hd` 排版，长名该截多长还是多长；`.q-time` / `.q-sub` 留
  `padding-right`，任何宽度下都是**文字先被 ellipsis 截断**，不会钻到按钮底下
  （320 宽实测：名称右边缘到按钮左边缘还有 25px 余量，文字框与按钮交集为 0）。
- 按钮在 `<a>` 内，点击时 `preventDefault` + `stopPropagation`，不会顺带打开 K 线。
- 复制内容取数据里的 `q.name`（完整值），**不回读**可能被截断的 `.q-name` 文本；
  `aria-label` 也用全名。
- 剪贴板双路径：https / localhost 走 `navigator.clipboard.writeText`；非安全上下文或权限
  被拒回退 `execCommand('copy')`（离屏 textarea）；两条都失败就弹可读提示，不静默。
- 反馈复用了一个**单例** toast（仓库原来只有行内 hint `#gpHint` / `#histHint`，没有全局提示层，
  没再造第二套）：`pointer-events:none`、不排队、1.8s 自动消失，手机端底部导航之上 56px。

**验证**（headless Chrome + CDP，真实触摸/鼠标事件，把 `writeText` 的实参记下来并回读剪贴板）：

| 场景 | 结果 |
| --- | --- |
| 1440×900 点按钮 | toast「已复制标的名称」，剪贴板 = `上海金Au99.99`，K 线未打开 |
| 390×844 手指 tap | 同上，`clicks: 1 / 复制: 1`，无重复触发 |
| 320×568（8 个标的名称被截断） | 点被截断的「1Y国债收益率」，剪贴板 = 全名，非截断文本 |
| 三档宽度的几何 | 按钮 30×30、在视口内；名称/代码/现价/涨跌/时间/副行文字框与按钮交集 **0** |
| 点卡片其它位置 | 仍正常打开 K 线（回归） |
| 删掉 `navigator.clipboard`（≈非 https / 权限被拒） | 走 `execCommand` 降级，仍成功 + 同一提示 |
| 再把 `execCommand` 打回 false | 提示「复制失败：浏览器未授权剪贴板，请检查权限后重试」 |

回归：`node --test "tests/*.test.mjs"` **726 项全绿**。缓存串：共享四文件（`style.css` /
`fed-chart.js` / `search-history.js` / `app.js`）`20261213f` → `20261214a`；`graph.js`
`20261213g` 与 `GRAPH_ASSET_V 20261212b` 未动；`assets-version.lock.json` 由 `--write` 重生成。

## [3.12.2] - 2026-12-13

### 修复：图谱刷新后丢失选中项（视口与布局坐标明确不抢）

现象：选中一个主题，刷新，回到「全部显示 + 力导向另一个初态」。

先分清刷新到底丢了什么：

- **新闻日**在 URL 子段（`#view-graph/2026-12-11`），**层筛选**在 sessionStorage
  `macroNewsUI.v1.graph.layers` —— 这两样刷新都在。
- **选中态**只在内存：`getState()` 原来只回 layers，`loadDay()` 还会显式清 `S.sel`，
  所以刷新后 emphasis 焦点、hover 锁、tooltip 门禁、详情面板一起归零。
- **视口与节点坐标**从设计上就不持久：`renderChart()` 每次 `setOption(..., true)`，
  force 布局初值随机（ECharts 5.6.1 的 `Math.random` 落点），连「切页签回来」都会重排一次。

修法（只动 `assets/graph.js`）：

- `getState()` 增 `sel: { day, type, id, name }`；`restore()` **不直接写 `S.sel`** ——
  boot 早于 `show()`，紧随其后的 `loadDay()` 会清空它，所以只存 `pendingSel`。
- 落点在 `show()` 首次 `renderChart()` 之后（那时 `nodeIndex` / `linkIndex` 才建好）：
  `applyPendingSelection()` 校验通过后调 `select(type, id, true)`，emphasis 锁、hover
  门禁、面板内容全部由现成的 `applyHighlight()` / `renderSelection()` 重建。图表未就绪
  （ECharts 未到/加载失败）就保留 pending，等下次 `show()`，绝不在 chart 为空时锁 hover。
- **手机不弹抽屉**：恢复态置 `suppressDrawer`，`syncDrawer()` 只亮高亮与面板内容；
  用户再点一次节点照常弹。
- **跨日口径**：归档按新闻日切开、每日节点集合不同 —— 存储的 `day` 与解析出的日不一致
  就静默清空 + `#gpDayNote` 一行提示，不做 id/key 模糊匹配；当日没有该 id（该层被关 /
  当日 0 热度 / 相关边样本不足）当没选中，**不替用户开层**；事件节点 `ev-<theme>-<n>`
  的序号每天按热度重排，不跨日恢复。
- 视口（缩放/平移）与布局坐标**这次不做**：坐标要稳只能建档时写进归档（数据管线改动），
  在没有稳定坐标的前提下还原视口只会「还原了窗口却看到另一张图」。

**验证**（headless Chrome + CDP，四视口，选中 `th-fed` 后刷新）：

| 场景 | 结果 |
| --- | --- |
| 1980×1080 / 1280×800 / 768×900 刷新 | 选中保持、面板同步、无多余提示 |
| 390×844 刷新 | 选中保持、抽屉不自动弹、面板内容已就位；再点一次可弹 |
| 切页签往返（三档桌面） | 选中保持 |
| 同日刷新事件节点 `ev-ashare-1` | 保持 |
| 存储 12-11、URL 落 12-10 | 清空 +「属于 2026-12-11，已切到 2026-12-10，回到全览」 |
| `#view-graph/2026-08-01`（超出窗口） | 规范化到 2026-10-05 + 提示，无选中残留 |

回归：`node --test "tests/*.test.mjs"` **726 项全绿**。缓存串：`graph.js` `20261213a` →
`20261213g`；共享四文件 `20261213f` 与 `GRAPH_ASSET_V 20261212b` 未动；
`assets-version.lock.json` 由 `--write` 重生成。

## [3.12.1] - 2026-12-13

### 修复：手机上「点归档未加载完就刷新」会回到图谱（地址栏比屏幕慢一拍）

现象只在手机复现：图谱里点「归档」，索引还没回来就刷新，结果落回图谱。桌面网络快，
人能撞上的窗口不到一帧，所以一直没人报。

先把时序量出来（headless Chrome，390×844 / CPU 4x / 300 ms RTT / 400 kbps，与真机
同量级），不靠猜：

- **点击当帧根本不写 hash**。`showView('archive')` 在 `renderArchive()` 之前就 `return`，
  地址栏交给异步的 `setArchHash()`。实测点击后到 `#archive/2026/12` 落定用了 **2976 ms**，
  这段空窗里 `location.hash` 一直是 `#view-graph/2026-12-11`，`replaceState`/`pushState`
  一条记录都没有（`firstArchiveWrite: null`）。
- **刷新那一刻**：`location.hash = "#view-graph/2026-12-11"`，而
  `sessionStorage['macroNewsUI.v1'].view` 已经是 `"archive"` —— 切视图时 `closeReader()`
  会顺带 `saveUI()`，所以存储是对的、hash 是错的。
- **恢复优先级**是 hash 赢：`home-route.js` 的 `decide()` 里 hash 命中就压过 `sessionView`，
  于是刷新后 `activeTabs = [graph]`，5 s 后仍是图谱。
- **另一半原因**在图谱自己身上：`graph.js` 的 `show()` 要等索引 + 当日归档 + ECharts，
  用户切到归档后它才把 `#view-graph/2026-12-11` 写回 URL（实测切换后 3819 ms 那笔），
  到 7.6 s 才被归档改写 —— 又一段 3.8 s 的空窗，刷新同样回图谱。

修法（只动 `assets/app.js`，`graph.js` 与缓存串一字未碰）：

- **点击当帧落 hash**：`showView('archive')` 在调 `renderArchive()` 前先把地址栏写成裸
  `#archive`（这是合法的「默认落层」），索引回来后 `setArchHash()` 再规范成
  `#archive/YYYY/MM`。深链 `#archive/2026/11` 不受影响（`parseArchiveHash` 命中就不重写）。
- **迟到的归档渲染不许改地址栏**：`setArchHash()` 加 `S.view !== 'archive'` 早退。
  归档还在加载时切去图谱/要闻流，索引回来也不会把 URL 拽回去（实测：切走后归档仍渲染完成，
  hash 全程停在 `#view-graph/2026-12-11`，刷新留在图谱）。
- **路由守卫**：在 `app.js` 里给 `history.replaceState` / `pushState` 加一层「地址栏归当前
  视图所有」的判定 —— 目标 hash 属于别的视图就丢弃；同视图子段（`#view-macro/fed`、
  `#archive/2026/11`、`#view-graph/<日>`）与非路由锚点（`#periodic-week`）照常放行。
  `viewFromHash()` 顺势支持传外部字符串，用来判断「这笔写入属于哪个视图」。

**验证**（移动 390×844 + CPU 4x + 慢网；桌面 1280×800 各跑一遍）：

| 路径 | 移动 | 桌面 |
| --- | --- | --- |
| 点归档（载入中）立刻刷新 | hash 点击后即 `#archive`、刷新后归档可见 | 同（窗口太短，退化为下一条） |
| 归档加载完再刷新 | `#archive/2026/12` → 仍在归档 | 同 |
| 图谱 → 归档 → 返回 | 点击后 `#archive` → 加载完 `#archive/2026/12` → 返回 `#view-graph/2026-12-11` | 同 |
| 深链直接打开归档 | `#archive/2026/11` 原样保留 | 同 |

回归：图谱内切日照常写 `#view-graph/2026-12-10`；`#view-macro/fed` 能开能关、关闭回
`#view-macro`；归档月→月跳转照常。`node --test "tests/*.test.mjs"` **726 项全绿**。
缓存串：`app.js` / `search-history.js` / `style.css` / `fed-chart.js` 同升
`20261213e` → `20261213f`；`graph.js`（`20261213a`）与 `echarts.min.js`
（`GRAPH_ASSET_V 20261212b`）未动；`assets-version.lock.json` 由 `--write` 重生成。

## [3.12.0] - 2026-12-13

### 变更：历史检索分片改发 `.json.gz`，派生层体积 100 → 30 MiB

先量了「到底省不省传输」：Pages 现在就在 CDN 边缘把 `search-history/*.json` 压成 gzip
下发，所以改发 `.gz` **一个传输字节都省不下来**；省的是 artifact（派生层 100.38 →
29.91 MiB，站点 `site_mb` 291.76）。代价是解压从「浏览器内置」变成「页面自己解」，
所以先做冒烟再动手：往线上放一个 1 KB `.gz`，`curl -I` 实测
`200 / Content-Type: application/gzip / Content-Length: 1718 /` **无 `Content-Encoding`**，
下载后 `gunzip` 得原字节 —— 前提成立（Pages 不会替你解），方案才继续。

- **生成端**：`scripts/build-search-history.mjs` 构建期直接写 `.json.gz`（`writeIfChangedBuf`
  按字节比对，内容没变不动 mtime）。月度 2.5 MB / 合计 32 MB 的预算口径**不变，仍按压缩后算**；
  `--check` 改成「解压后比对」（gzip 头带 mtime，比字节会假报警）；新增 `--emit-json`
  给本地预览/调试出明文，默认档会顺手删掉残留 `.json`，免得体积被两份各算一次。
- **前端**：`assets/search-history.js` 的 `chunkUrl()` 改 `.json.gz`，新增 `fetchJsonGz()`：
  `DecompressionStream('gzip')` 解压；缺失时（Safari <16.4 / iOS 15）按需拉
  `assets/pako.min.js?v=20261213a`（46 KB，只在老浏览器的主路径上），再失败就抛明确原因。
  **没有保留未压缩分片当回退**。`assets/app.js` 的 `loadHistMonth` 跟着改，
  `loadSearchIndex` 的进度/取消逻辑一行没动（历史分片与 `search.json` 两条路互不影响）。
- **假绿堵口**：`scanHistMonths` 原来不管失败，末尾一律写「历史检索完成 · 命中 0 条」——
  分片全没读成也是这句话。现在带上失败月数与原因（`历史检索：3/3 个月分片载入失败（…）`）。
- **计量**：`scripts/capacity.mjs` 同批改，只认 `.json.gz` + `manifest.json`。不改的话
  分片体积从 100.38 MiB 掉成 2.19（`manifest.json`），`site_mb` 少算约 70 MiB、红档判级静默变绿。
- **缓存串**：`app.js` / `search-history.js` / `style.css` / `fed-chart.js` 同升
  `20261212o` → `20261213d`；`graph.js`（`20261213a`）与 `echarts.min.js`
  （`GRAPH_ASSET_V 20261212b`）未动；`assets-version.lock.json` 由 `--write` 重生成。

**验证**：`node --test "tests/*.test.mjs"` 726 项全绿（新增分片产物 / `--emit-json` /
`fetchJsonGz` 原生 + pako + 双缺三条）。headless Chrome 真点一遍：点「在历史分片中搜索」
只按需拉了 3 个 `.json.gz`（不是全量 36 个），541 ms 扫完 3 个月、48 条命中并标「历史」；
最大分片 371 KB → 1.10 MB 文本，解压 9.6 ms + `JSON.parse` 2.3 ms。删掉
`DecompressionStream` 后自动拉 pako（674 ms，单月解压 16.9 ms）；再把 pako 也挡掉，
提示变成「3/3 个月分片载入失败（…不支持解压…）」而不是一片空白。

## [3.11.2] - 2026-12-13

### 新增：图谱选中谱系后可「显示全部」，一键回到全览

`#view-graph` 选中一个主题/标的/边后，其余主题看起来像消失了，而且选中只能在主题之间单向
转移 —— 再点别的就换过去，没有回到「全部显示」的通路。原因是 `#gpClose` 在 CSS 里
`display:none`（只给手机底部抽屉用 ×），桌面端根本没有清除入口。

先确认了「其他主题到底怎么了」：**是 blur 淡出，不是隐藏**。选中后逐个元素量测，
68 个节点 / 63 条边一个不少、`ignore` 全为 false，只是非邻接元素的 `hoverState === 1`；
截图里其余节点仍在画布上、只是淡到接近透明。所以重置不需要重建图（重建会把力导向布局
打回初始位置），只要解除 blur 与 hover 锁。

- **入口三条，同一套 `clearSelection()`**：详情面板顶部的「← 显示全部」行（复用面板已有的
  `.gp-pick` 行样式，**没有新增 CSS**）、`Esc`（守卫 `#view-graph` 可见且确有选中，输入框
  内不抢键）、点击画布空白。空白点击挂在 zrender 层（`!e.target`）——ECharts 的 click
  只在命中数据时才有 `p.data`；浏览器在「按下/松开同一元素」时会补一个原生 click，
  拖动平移也满足，因此另比对按下与松开的位移，≤6px 才算原地点击，拖动松手不会误清。
- **与「从未选中」一致**：解锁 `series.emphasis.disabled` → `downplay` 解除所有 blur →
  `S.scope = null` 解掉 tooltip 的谱系门禁 → 面板回到未选中提示 → 抽屉关闭、遮罩隐藏。
  3.10.7 的行为原样保留：选中期间指针扫过谱系外仍然零 emphasis、零 tooltip。
- 桌面手势提示补一句「Esc 或点空白显示全部」，让入口在鼠标路径上也能被发现。

**验证**（headless Chrome + CDP，真指针事件）：`1980×1080`、`1280×800`、`768×900`、
`390×844`（<600px 走 circular 布局、选中即开全屏抽屉）四档各走一遍
「选中 → 换选 → 重置 → 再选中」，并单独验证重置后悬停恢复（节点/边 tooltip、emphasis 归位）、
未选中时节点/边 tooltip、滚轮缩放与拖动平移可还原、拖动平移不误触发重置、
Esc 与点空白两条通路、控制台无异常。共 **177 项断言 177/177**。

**缓存串**：`graph.js` `20261212f → 20261213a`（`index.html` 与
`assets-version.lock.json` 同步），`GRAPH_ASSET_V` 仍 `20261212b`、四个共享文件仍
`20261212o` 未动（`style.css` 内容与记录指纹一致）。全量
`node --test "tests/*.test.mjs"` **723/723**。

## [3.11.1] - 2026-12-13

### 文档：过时文档排查，`采集规格.md` 归档进 `docs/archive/`

- **点名件归档**：根目录 `采集规格.md`（v1.0 · 2026-10-28）→
  `docs/archive/采集规格-2026-10-28.md`，顶部加「已废弃 / 现状见」横幅，指向
  `.github/workflows/collect.yml`（15 分钟组合行情）、`snapshot.yml`（日 K / 宏观）与
  `scripts/collect-macro-if-due.mjs`。字段定义与 §5 校验口径**保留不删**（史料价值）。
  全库引用改到新路径：`src/portfolio.mjs`、`src/portfolio-collect.mjs`。
- **全库排查**：结论落在 `docs/doc-audit-2026-12-13.md`，33 份文件逐条给依据
  （仍有效 / 需更新 / 已废弃），并注明刻意未动的范围。
- **需更新 9 处**：`docs/runner-network-happy-eyeballs.md` 的 `src/collect.mjs:306` 行号漂移；
  `kline-full.yml` 的「本地 16:30 任务」；`pages.yml` 的站点体积与部署次数
  （131 MB → 362 MiB，160 次/天 → 约 90 次/天，取自 `capacity-2026-W50.json`）；
  `portfolio-collect-and-push.ps1` / `snapshot-collect-and-push.ps1` / `pull-remote.ps1`
  三个任务头注释（minimax 调用方、`quotes.json`、16:35 重试均已作废）；
  `src/portfolio-collect.mjs` / `src/collect.mjs` / `src/portfolio.mjs` 的注释口径。
- **未动**：`docs/superpowers/specs/`、`data/`、`assets/`、`index.html`
  （进入本任务时缓存串为 `20261212o` / `graph.js` `20261212f` / `GRAPH_ASSET_V` `20261212b`，
  并行会话的 3.11.2 随后把 `graph.js` 换到 `20261213a`）、`.qoder-credits/`、
  `docs/kline-churn-review.md`、`scripts/signin/`。
- **测试**：全量 `node --test "tests/*.test.mjs"` **723/723**。（本提交单独落地时是 722/723，
  唯一失败项 `graph-view-contract` 是并行会话换串未落盘导致的；3.11.2 落地后转绿，
  两次失败与本次文档改动均无关。）

## [3.11.0] - 2026-12-13

### 新增：archive → history 滚动交接，archive 不再单向涨

`data/archive` 原来是「热窗全量、永不回收」，每月单向涨约 28 MiB；`data/history` 又是 gap-only 的
（刻意不覆盖 archive 的日期），同一段时间等于存了两份、且 archive 那份只涨不收。新增
`scripts/archive-rollover.mjs`：只保留最近 `ARCHIVE_KEEP_DAYS`（默认 **90** 天）的全文，
超期日按「合并切片 → 回读校验 → 删归档 → 重建两个索引 → 重建搜索分片」交接，
**任何一步失败都停在删除之前**。

- **不得截断**：不走导出器的 `--limit-per-day 400`，archive 单日最多 1,720 条照样全量搬过去，
  `channel / 摘要 / url / ts` 一个不丢（`archiveItemToSlice`）。
- **重叠日取更全的那份**：archive 在重叠区间常常只是占位（2026-08-20 archive 2 条 / history 1,195 条，
  2026-09-01 连 archive 文件都没有），所以只补不覆盖，删之前校验
  「交接后条数 ≥ 交接前 max(history, archive)」，失败回滚并用 1 退出（`mergeDaySlices`）。
- **图谱门禁**：仍在图谱 180 天保留窗口内的日子必须已有 `data/graph/day/<day>.json`，否则拒绝删除
  （只留切片会让 `--recheck` 算出更薄的图并被 write-once 固化）；只对「图谱上线前的占位归档」放行。
  `build-graph --recheck` 的可用期 = archive 保留期（默认 90 天），写进设计文档 §14。
- **接进每日采集**：`collect.yml` 在「采集」和「推送」之间执行，删档 + `data/index.json` +
  `history/index.json` 进同一次提交；无到期日时只做一次目录扫描。
- **幂等**：同一批日子重复跑，合并增量为 0 就不写盘；归档已删则直接「无到期日」。

实测首次交接（2026-12-12）：13 天占位归档（08-17 ~ 09-13）→ archive 102 天 / 65.05 MB 变成
89 天 / 65.02 MB，history 324,528 → 324,540 条（只增不减），并集仍是 1,077 天
2024-01-01 ~ 2026-12-12 无缺口。同时把本地 `data/search-history` 从 `to=2026-11-19` 重建到
`to=2026-12-05`（线上部署期本来每次会重算，这一项是修本地工作树/`--check` 的口径）。

**缓存串**：未改 `assets/`，四个共享文件仍 `20261212o`、`graph.js` `20261212f`、
`GRAPH_ASSET_V` `20261212b`。全量 `node --test "tests/*.test.mjs"` **723/723**（新增 14 条）。

## [3.10.8] - 2026-12-13

### 修复：四套语料共用一个「全库」，页面并列时对不上账（评审 D-05 / D-02）

首页统计、要闻流说明行、历史按钮、搜索框各自数的是**不同的盘子**，却都用「全库」「库内」
这类词；搜索框更严重——分母是 `search.json` 的 `total`（62 天窗口去重总量 65,044），
索引里实际只有热段 7,696 条，于是「命中 ÷ 分母」天生不可比。四处按语料各自命名：

- **首页统计**（`scripts/build-home.mjs` 的 `renderStats()`）：`条已归档资讯` → 条本地归档（N 天），
  `条全量检索（N 天）` → 条归档前历史（N 天）。前者是 `data/index.json` 的日文件合计，
  后者是 `data/history/index.json` 的标题级回补，名字分开后不再暗示同源。
- **历史按钮**（`syncHistBar()`）：`在历史中搜索（N 条）` → `在历史分片中搜索（N 条）`，
  明示数的是 `search-history/manifest.json` 的 36 个月分片。
- **搜索框**（`doSearch()` 与历史追加态）：分母改用 `search.json` 的 `hotTotal`，
  文案为「近 7 天 7,696 条中命中 M 条（更早的新闻进历史分片）」。老产物没有 `hotTotal`
  时退回实际装入索引的条数，仍然只反映「这次真能搜到多少」；`total` 字段保留但不再当分母。
- **要闻流说明行**（`feedMetaText()`）：`库内共 N 条（输入关键词可检索全库）` →
  `本地归档共 N 条（检索覆盖近期索引，更早进历史分片）`，与首页第一个数字同语料同名。

`index.html` 里烘焙的四个数字同步换标签（数值仍是上一版构建的快照，部署期会重算）；
README 与 `docs/home.md` 的口径说明一并改到新名字。

**缓存串**：`20261212n → 20261212o`（`app.js` / `style.css` / `fed-chart.js` / `search-history.js`
四个共享文件同串，`graph.js` 仍 `20261212f`、`GRAPH_ASSET_V` 仍 `20261212b` 未动），
`assets-version.lock.json` 由 `--write` 同步。全量 `node --test "tests/*.test.mjs"` **709/709**。

## [3.10.7] - 2026-12-12

### 修复：图谱选中一条谱系后，指针扫过别的谱系仍会抢走高亮

`#view-graph` 的图例是自绘按钮（`.gp-pick[data-pick]` → `select()`），本站**没有**用 ECharts 的
legend，所以也没有 `legendselectchanged` 可接。选中一条谱系原本只做一件事：
`dispatchAction({ type: 'highlight' })` 把选中项一次性置于 emphasis，`emphasis.focus: 'adjacency'`
只对那**一次** highlight 生效；而 emphasis 本身是无状态的，由 zrender 的 mousemove 命中驱动，
`series.selectedMode` 又是 `false` —— 选中项没有持久的 select 态可依托。于是从图例移向画布的途中，
指针每碰到一个节点/边，ECharts 就按自己的命中重算 emphasis 与 `blur`，把选中谱系的焦点抢走
（tooltip 更是命中即触发，与 emphasis 无关）。这种"跟着指针走"的状态没法靠再派一次 action 维持，
只能从 option 层收口，本次改动**没有**加任何事件拦截或遮罩：

- **选中即锁 hover**：`applyHighlight()` 按选中状态开关 `series.emphasis.disabled`。锁上以后，
  指针在画布上怎么扫都触发不了 emphasis，画布上只剩选中那一条谱系亮着；清除选择（`#gpClose`）、
  改选别项、切日重建时解锁。顺序必须是「先解锁 → downplay → highlight → 再上锁」——
  该开关为真时 ECharts 会整体跳过 highlight 的 blur / 邻接处理，连选中的谱系自己都亮不起来。
- **tooltip 加谱系门禁**：选中态下 `tooltipHTML()` 对谱系外的节点/边直接返回空串（容器随之隐藏），
  免得"高亮锁住了、tooltip 还在跟着指针乱跳"。
- **谱系范围按纯数据算**：`buildGraph()` 另存一份边的 `{ id, source, target }` 副本
  （`setOption` 之后 ECharts 会把 link 的 source/target 改写成节点引用），`selectionScope()`
  用它算「选中节点 + 相邻节点 + 关联边」，口径与 `emphasis.focus: 'adjacency'` 保持一致。

已知取舍：锁住后谱系内成员自身的 hover 也不再放大（tooltip 照常），换来的是选中期间画布只有一个焦点。

**验证**（headless Chrome + CDP，真指针事件，四个视口各走一遍完整路径）：
`1980×1080`、`1280×800`、`768×900`、`390×844`（<600px 走 circular 布局、选中即开全屏抽屉，
探针临时隐藏抽屉后验证 option 行为）。每档都按「图例选汇率 → 指针经别的谱系走到汇率节点」逐帧采样
`hoverState` 与 tooltip：谱系外零 emphasis、零 tooltip；7×12 全画布网格扫描同样为零，
且选中谱系的 emphasis 全程不被抢走；改选、清除后悬停恢复、未选中时的悬停 / tooltip /
滚轮缩放 / 拖动平移均无回归。共 129 项断言 **129/129**。

**缓存串**：`graph.js` `20261212e → 20261212f`（`index.html` 与 `assets-version.lock.json` 同步），
`GRAPH_ASSET_V` 仍 `20261212b`、四个共享文件仍 `20261212n` 未动。
全量 `node --test "tests/*.test.mjs"` **709/709**。

## [3.10.6] - 2026-12-12

### 文档：首页「这个站里有什么」补上图谱，其余数字重新对源

首页那条分栏说明是手写文案，3.9.0 写完之后一直没跟：采集窗口还是 200 条、
历史库还写死「31 万条」，宏观停在五个指标，3.10.0 新增的图谱整条没进去。逐条对源重写：

- **要闻流**：`300` 条（`data/latest.json` 实测 300 条，与 README 的「最近 300 条」同口径）；
  「31 万条」改成「数十万条」—— 这是随采集每天长大的量，写死具体条数必然隔天过期
  （CHANGELOG 2.4.24 已有的约定：这类量只写量级）。
- **宏观**：补上联邦基金利率，并明示是 **6 张卡片**（`scaleNumbers()` 的 `macroCards`），
  不再写「6 个宏观指标」—— 日频序列 `macroIndicators` 只有 5 条（`data/fed/` 不进 `daily.json`），
  两个数不能混用。首页 hero 与 OG / Twitter 描述里同一处「6 个宏观指标」也一并改成「6 张宏观卡片」。
- **图谱**（新增一条）：当日热点按主题聚合、热度与名次变化、代表事件与相关标的当日涨跌、
  传导假设的验证结论，按新闻日归档可前后翻日；链到 `#view-graph`，位置与导航顺序一致（宏观之后、归档之前）。
- **其余数字从唯一来源复核**：行情标的 `79`（`data/quotes.json`）、新闻源 `8`（`src/sources.mjs`
  的 `SOURCES`）—— 与旧文案一致，未改。

**未改 assets**：只动 `index.html` 手写区与 `docs/home.md`（「五分栏」→「六分栏」两处、
第 6 块口径表补图谱），`assets/` 一个字节没动，因此**不抬缓存串**，
`assets-version.lock.json` 保持 `20261212n` 原样。首页 hero 的 `#hmHeroCta`
仍由 `build-home.mjs` 的 `patchHeroCta()` 在部署期重写，标记与 id 都没碰。
全量 `node --test "tests/*.test.mjs"` **709/709**。

## [3.10.5] - 2026-12-12

### 修复：要闻流的「当前新闻日」与跨日出口（D-03 / D-04）

`docs/site-review-2026-12-12.md` 第四节：`latest.json` 只有最近 N 条，工作日 1,300+ 条里
它只覆盖约 3.5 小时（本地实测 300 条覆盖 09:25 起）。要闻流既不写这是哪一天、翻到底也没有
任何跨日入口；首页 hero 的「读今日要闻」又指当前新闻日快照，与早报那天零重叠。三件一起收：

- **元信息明示新闻日**：`#qMeta` 由「最新快照 N 条」改成
  `当前新闻日 12-12（北京 08:00 起）· 覆盖 09:25 起 · 最新快照 N 条 …`。
  新闻日与归档同一把日期键（北京 08:00 起算），覆盖起点按**北京时间**取时分（`Intl` +
  `timeZone: 'Asia/Shanghai'`，不用本地 `getHours()`，否则非 +08 时区的机器会与归档口径打架）；
  快照若已过期（最旧/最新一天不是当前新闻日）文案改成「已不是当前新闻日」，不冒充当天。
- **跨日出口**：要闻流底部新增 `#feedDayNav`（`renderDayNav()`）。前一天 / 后一天取自
  `data/index.json` 的日期集合（`MacroNewsDay.prevAvailable/nextAvailable`，缺失的新闻日直接跳过），
  索引未到时先按前一天给入口，到手后自动重画；点日切换走 `openDay()`，**仍留在要闻流里读**，
  不再需要「绕归档页 → 打开当日要闻流」两步。读归档某天时多一个「回到最新 →」（`backToLatest()`），
  补上原本只能切页签才能回到快照的回程。搜索态与空列表自动隐藏这条 rail。
- **首页 hero 改指早报那天**（D-04）：`index.html` 手写区的主 CTA 加上 `id="hmHeroCta"`，
  由 `scripts/build-home.mjs` 的 `patchHeroCta()` 在每次部署构建时按 `briefDay` 重写
  `href` 与文案（现在是「读 12-11 那天的要闻 →」→ `#archive/2026/12/11`），
  与早报卡片下方的「看这一天归档的全部 N 条」同一个落点。标签缺失（模板改过）就原样返回，
  不让首页生成失败。

**缓存串**：`20261212m → 20261212n`（`app.js` / `style.css` / `fed-chart.js` / `search-history.js`
四个共享文件同串，`graph.js` 仍 `20261212e`、`GRAPH_ASSET_V` 仍 `20261212b` 未动），
`assets-version.lock.json` 由 `--write` 同步。全量 `node --test "tests/*.test.mjs"` **709/709**。

## [3.10.4] - 2026-12-12

### 修复：搜索态收口（D-01 搜索结果空白 / 分类片在搜索里没有意义）

`docs/site-review-2026-12-12.md` 第三节 D-01：先点分类片（国内财经 / 全球 / A股）再输入关键词，
顶部写「全库 N 条中命中 M 条」，列表却是「没有匹配的条目」。根因是 `doSearch()` 换了 `S.items`
却没动 `S.filter`，而搜索索引的条目只有 `title/source/time/url`、没有 `channel`，
`applyFilter()` 把整批命中都归进「其他」桶，于是与新筛选片集合对不上。三处一起收：

- **进搜索模式先归位**：`doSearch()` 里 `S.filter = 'all'`，命中项一律按原排序全量展示。
- **兜底回落**：`renderFilters()` 算出 `counts` 后，`S.filter !== 'all' && !counts.has(S.filter)`
  就回落到 `'all'`，兜住归档日、刷新后的新快照等「条目集合换过一轮」的场景 —— 不会再有
  「有数据但列表空白、筛选片一个都不亮」的形态。
- **搜索态不渲染筛选片**：`S.q` 非空时整条 `#filters` 隐藏并清空（`filtersSig` 同时重置），
  不再出现「全部 N / 其他 N」这种对搜索结果毫无分类意义的按钮；清空搜索框后自然重建。

**缓存串**：`20261212l → 20261212m`（`app.js` / `style.css` / `fed-chart.js` / `search-history.js`
四个共享文件同串，`graph.js` 仍 `20261212e`、`GRAPH_ASSET_V` 仍 `20261212b` 未动），
`assets-version.lock.json` 由 `--write` 同步。全量 `node --test "tests/*.test.mjs"` **709/709**。

## [3.10.3] - 2026-12-12

### 修复：会议悬浮卡片能真正点到链接（逐场 134/134），外加两个被验证脚本挖出来的真缺陷

**第一件：指针从标记经画布空白区挪到卡片上，卡片不能关。**
3.9.7 把 `.fed-tip` 改成 `pointer-events: auto` + 150ms 延迟关闭，只解决了「指针直接落在卡片上」；
一旦指针按真实步进（10px 一跳）从标记斜向卡片，中间几帧仍落在画布上、离标记 >7px，
`_onMove` 当场把 `hover` 判成空、卡片内容被换成纯数值提示，链接依旧点不到。
- 新增「标记 + 卡片是一个整体」的判据（`inHoverBridge`，`KEEP_PAD = 10`）：取「仍在标记所在那一列」
  与「标记→卡片之间的走廊」两条的并集，`_onMove` 先判这个再改写 `hover`。
- 判据实现放在 `assets/fed-chart.js` 并 `module.exports` 出来，测试 require 的是浏览器同一份代码，
  不在测试里重写一遍几何。

**第二件（真缺陷）：视窗一变，保持区用的是过期坐标，卡片冻结在上一场会议。**
卡片位置和「标记那一列」都是**当前视窗**里算的。滚轮缩放 / 拖动之后，同一个屏幕 x 下面已经是
另一场会议的标记，但 `hover.eventX` 还是旧的，`|x - 标记| ≤ 10` 依然成立 → `_onMove` 直接短路，
卡片一直显示上一场，指针怎么移都不更新。旧脚本正是踩这个：切到相邻会议后，
**整段 21 场全部显示同一个旧日期 2025-03-19**（这也是上一轮「21 场失败」的真实成因）。
- `hover` 里记下算这份坐标时的 `t1` / `span`；`_inKeepZone` 先用 `sameView()` 校验，
  视窗一动就判过期、重新按指针下面的标记命中。

**第三件（真缺陷）：容器宽度变了画布不重绘，标记位置与命中判定错位十几像素。**
会议列表随可见窗口增减行数，滚动条一出现/消失，容器宽度就变 ~15px；`window.resize` 只覆盖外框变化，
容器自身变化没人管，位图停在旧宽度（实测 `canvas.width` 928px vs 容器 943px）。
结果是**画出来的标记**和**命中判定用的几何**不是同一套像素：看着点的是这场，卡片给的是旁边那场
（2012-01-25 / 2012-08-01 两场真的点不到）。
- 构造里挂 `ResizeObserver` 观察图表根节点，尺寸一变就 `render()`；画布尺寸仍只由 `render()` 一处决定。

**验证**（`scripts/asset-version-guard.mjs` + CDP，仓库外脚本 `%TEMP%\fedmodal\path-all-v2.mjs`）：
- 逐场 134/134：无点阵图 66、SEP 有但明细未收录 52、有点阵图明细 8、未召开 8。
  做法：按日期用 `_geom().xOf()` 算目标标记坐标 → 画布像素反查该行确有墨迹 → 指针落到标记
  → 每一步都校验卡片日期与 `hover.event.date` 都是这一场（命中别的日期一律判失败，不做放行）
  → 沿 10px 步进穿过空白区走到链接中心；无链接的 8 场（2027 未召开）只验「保持打开」。
  切视窗不靠固定 sleep：等 `t1`/`span` 连续 3 次采样不变，且位图尺寸已等于容器。
- 抽样真点击 3/3：2012-03-13 / 2012-01-25 / 2025-03-19 点击最终都落在本场链接上，且卡片没被关掉。
- 上一轮那 21 场「标记处命中的是 2025-03-19」确认为脚本问题（停靠点落在卡片上、卡片没关，
  脏状态把后续整段带歪），不是产品缺陷；新脚本改成画布外停靠并要求卡片确实关闭后才开始下一场。
- 全量 `node --test "tests/*.test.mjs"` **709/709**，本次新增 4 条：标记→空白区→卡片逐步不掉出整体
  （含斜向、卡片翻到左侧）、视窗一变就不算「还在整体里」、`hover` 必须记 `t1`/`span`、
  容器尺寸变化必须重绘。缓存串 `20261212k → 20261212l`（四个共享文件一起抬），
  lock 由 `--write` 同步（只有「内容+串同时变」与「只换串」两类）。

## [3.10.2] - 2026-12-12

### 性能：图谱页首次打开慢（小米手机约 1 分 30 秒 → 数秒）

- **实测结论**：ECharts 不是外链 CDN，也不是"先等超时再回退"——它是自托管的单文件
  `assets/echarts.min.js`（原始 1,010 KB / gzip 332 KB），从 Pages 的 Fastly 东京边缘回大陆
  只有 13–26 KB/s，这一条请求占图谱页全页传输量（613 KB）的 54%，占首次出图时间的约 59%。
  手机 CPU 侧（解析 + 首帧绘制）合计只有约 0.5 s，不是主因。
- **① 裁剪 ECharts**：只保留 `GraphChart` + `TooltipComponent` + `LabelLayout` + `CanvasRenderer`，
  产物 1,034,102 B → 482,131 B（gzip 339,356 → 159,297 B，**−53%**）。新增
  `scripts/build-echarts-graph.mjs`（构建期依赖临时装在 `tmp/`，运行时零外部依赖不变，
  文件头写明 ECharts 5.6.0、裁剪清单与重建命令）。
- **② 图表库与索引/归档并行取**：`loadECharts()` 改为进入视图即发起，出图仍等首帧前 `await`，
  失败降级路径与串行时完全一致（实测断网/404：仍提示「图表库加载失败，请刷新」，当日卡片与
  右侧节点列表照常渲染，不挂起）。省掉"等两个 JSON RTT 才开始下 1 MB"的串行等待。
- **验收**（真实 option，桌面 1280×800 force / 手机 393×851 circular 各一遍）：68 节点/63 边渲染
  正常、tooltip 真实鼠标移入命中、`labelLayout.hideOverlap` 生效（显示标签 28 vs 关掉后 29）、
  滚轮缩放 1 → 1.1、空白处拖动平移、桌面节点拖动、满屏无控制台异常；同一套检查在改前的
  全量包上结果一致（除缓存串断言）。
- **缓存串**：`graph.js` → `20261212e`，`GRAPH_ASSET_V`（ECharts 产物串）→ `20261212b`
  （`assets-version.lock.json` 已同步；`echarts.min.js` 不在 `index.html` 里，由 `GRAPH_ASSET_V` 管）。

## [3.10.1] - 2026-12-12

### 修复：图谱页只能进最新两天，无法按日期筛选

- **问题**：3.10.0 的日导航只有「上一新闻日 / 当前」两项，取值路径被定稿 §7.4 写死成
  「索引 → 第一个 enabled 分组 → latest」，页面从不拼日期、索引里的可用日也不暴露出来，
  180 天归档里实际只能进最新两天。本次先改写定稿（§2.5 / §6.1 / §6.3 / §7.4 / §8 / §9），再改代码。
- **日导航读全部可用新闻日**：`‹ 前一新闻日` + `<input type="date">` + `后一新闻日 ›` 三件套，
  候选是该粒度分组 `items` 里 `file` 非空的全部日期。缺失的新闻日（周末、数据缺口、已裁剪日）
  **直接跳过**，不会停在空白；到端点按钮置灰并写明「已是最早 / 最新可用新闻日」。
- **选到无归档的日期**：不加载空白，规范到最近可用日（等距取较早），并给出「`<日期>` 该日无归档，
  已显示最近的 `<实际日>`」；超出保留窗口的日期提示改成「已超出 N 天保留窗口」。
- **深链**：`#view-graph/<新闻日>` 可直接打开、刷新、前进后退；用户切日走 `pushState`（可逐日回放），
  深链规范化走 `replaceState`（不污染历史）；非法子段落到 latest 并说明，**任何情况下不白屏**。
- **切日同步**：图谱数据、`h1`（`热点 · 传导图谱 · <新闻日>`）、口径行
  （`新闻日 <日> · 截至 <次日> 08:00 · N 条 · 覆盖 X%`）、右侧卡片、页脚在**同一次渲染**里一起换。
  截止日期取归档的 `meta.toAt`（窗口终点），不用 `meta.to`（只是新闻日标签）。
- **扩展位**：日期导航只在 `enabled` 的粒度分组内渲染，本期只有 `day`，粒度切换器不出现。
- 相邻日与最近日的计算下沉到 `assets/news-day.js` 的 `prevAvailable` / `nextAvailable` /
  `nearestAvailable`（纯函数，单测覆盖跳过缺失日、等距取较早、非法输入）。
- 缓存串：`app.js` / `style.css` / `fed-chart.js` / `search-history.js` → `20261212k`，
  `graph.js` → `20261212d`，`news-day.js` → `20261212a`（`assets-version.lock.json` 已同步）。

## [3.10.0] - 2026-12-12

### 新增：热点-传导图谱（第 7 个视图 `#view-graph`，导航文案「图谱」，位于「宏观」之后）

- **是什么**：把「当日热点主题 → 代表事件 → 标的涨跌 → 传导假设是否成立 → 标的间相关性」画成一张图。
  数据是**按新闻日归档的不可变 JSON**（`data/graph/day/<新闻日>.json`，write-once），
  渲染只有一份前端（`assets/graph.js`）：同一天重算得到同一个文件，归档后不会被后续重算覆盖。
  设计文档：`docs/superpowers/specs/2026-12-12-graph-view-design.md`。
- **为什么不是「每天让模型写一个 HTML」**：每天一个手写页面，样式、布局、口径都在漂，
  没法逐日对比、也没法写测试断言「12-10 的热度排名应是什么」；换一次模型就换一套数，
  与归档的不可变性直接冲突。所以口径下沉到脚本（固定词表 + 固定窗口），渲染下沉到一份前端。
- **口径**（全部在 `src/graph-build.mjs`，阈值 / 窗口 / 权重都是顶层常量，改任何一个都要升 `CALC_VERSION`）：
  - 新闻日 = 北京 08:00 → 次日 08:00，直接调 `src/news-day.mjs`（没有另写切日逻辑）。
  - 热度 = 该主题词表在「标题 + 摘要」里的多标签命中条数（一条新闻命中多个主题各计 1）；命中 0 的主题不进图。
  - 事件 = 每主题 `weight` 最高的 3 条（`weight` = 命中词数 × 来源权重，来源权重表当前全为 1），
    同分按 `ts` 倒序，主题内同标题去重，全天上限 40。
  - 涨跌 = 日线收盘比（`≤ 新闻日` 的最后一根，休市顺延，`barDay` 写实际日期）；没有日线的标的写 `null`。
  - 传导 verdict = 涨跌方向与假设一致「对上」/ 相反「背离」/ 0 或缺数据「中性」。
  - 相关性 = 两标的日收益（收盘**对数**收益）在最近 20 / 60 / 250 个重叠交易日上的 Pearson 系数；
    重叠点 < 20 不出边，窗口样本不足写 `null`。
  - 覆盖度 = 24 小时里有多少小时有条目（界面必须显示，避免把不完整日当完整日读）。
- **归档与保留**：一天一份、write-once；唯一改写入口是人工
  `node scripts/build-graph.mjs --recheck <day> --reason "…"`（保留原 `archivedAt`，写 `recheckedAt` / `recheckReason`）。
  工作树只留最近 180 个新闻日，更早的删文件、索引里留 `status: "pruned"`（页面置灰且不发请求）。
  单日超 60 KB 全自动裁剪：事件 3→2→1 → 来源 Top 5 → 相关边结论截断 40 字 → 状态只留 1 个 → 降级只留主题层 + 标的层。
  前一日归档口径不同（`calcVersion` 不一致）时不做静默混读，比较字段一律留空。
- **定时与部署**：新增 `.github/workflows/graph.yml`（北京 09:10，concurrency `macro-news-graph`，只推 `data/graph`）；
  `pages.yml` 在检索索引之后加一步 `--backfill 3`（`continue-on-error`，图谱失败不阻断发站）。
  `scripts/capacity.mjs` 增加 `graph_archive_mib` 与 `graph_archive_mib_per_year` 两项。
- **前端**：视图注册四处同步（`index.html` 页签 + 底部导航 + 区块、`app.js` 的 VIEWS 与 hash 正则、`home-route.js` 的 VIEWS）；
  ECharts 5.6.0（Apache-2.0，1.03 MB）按需注入 —— `index.html` 不写它的 `<script>`，缓存串由 `graph.js` 的 `GRAPH_ASSET_V` 手工维护；
  桌面三段（左 270 / 图 / 右 318），`< 600px` 单列 + 圆形布局 + 关常显标签 + 详情走底部抽屉；
  层筛选（热点 / 传导 / 互作用）默认全开、状态存 `uiState.graph`，同标签刷新恢复；
  日切换只有「上一新闻日 / 当前」两段；页脚固定显示归档时间（补写标注）、口径、新闻日、覆盖度与免责声明。
- **词表校准（2026-12-12 实测）**：`ashare` 原本收「回购」，美联储隔夜**逆回购**（RRP）与电站「回购电量」被算进 A股 ——
  改成「股份回购 / 回购股份」后两天合计命中 70 → 24 条且全部是回购公告。已知精度边界写在 `src/graph-themes.mjs` 文件头
  （pboc 的「央行」约 20% 命中是外国央行；ashare 的「基金」会顺带命中「联邦基金利率」）。
- **与设计文档的差异（逐条说明）**：
  1. 标的 key 用真实数据 key（`cgb_1y` / `sge_au9999`）；文档表格里的 `cgb1y` / `sge` 是简写，文档自身要求「与 quotes.json / kline 同名」。
  2. 主题→事件之间画了归属边。原型未留存，文档的「79 节点 / 24 边」与 13+26+16 对不上，边数口径无法对齐；
     本实现把事件边计入热点层，事件节点因此挂在主题上而不是漂在图里。
  3. 行情整层缺失时 `meta.degraded` 写 `["instruments","transmissions","correlations"]`（比文档多两项）——
     否则页面会出现两个「有开关但永远空白」的层，与文档 §2.5「隐藏的层在筛选里置灰」自相矛盾。
  4. `deltaPp` 在 `prevHeat = 0` 时写实数（= 自身占比，这是「新上榜占了多少份额」而非假持平），只有没有可比前一日才写 `null`；
     `deltaPct` 仍按文档在 `prevHeat = 0` 时写 `null`。
  5. 主题节点在「热点层」**或**「传导层」开启时显示 —— 关掉热点层后若连主题一起去掉，传导边会全部悬空。
  6. 视图宽度放宽到 1320px（站点其它视图 980px）：三段布局下中间列否则只剩 300 多像素，68 个节点铺不开。
     窄于 1100px 自动改单列。
  7. 两只 ETF（`etf_159819` / `etf_560280`）在仓库里没有日 K，归档如实写 `chg: null`、传导判「中性」。
- **验证**：
  - `node --test "tests/*.test.mjs"` **701 条**（新增 58 条：口径 / 归档不变量 / 静态契约）；
  - 单日归档实测 25.5 KB（设计值 24 KB、上限 60 KB），生成耗时约 0.45 s/天；
  - 无头 Chrome 六种视口（360×640、390×844@2x、768×1024、1280×800、1280×800@2x、1920×1080）：
    无横向溢出、无文字截断、节点全在画布内、点节点/点边出详情、tooltip、缩放与拖拽、层筛选、跨日切换均可用，
    console 无报错；Network 里只有 `data/graph/index.json` 与 `data/graph/day/<day>.json` 两类请求；
  - 归档状态五态（正常 / 补写 / 旧口径 / 裁剪 / 降级）与「图表库加载失败」降级逐条实测，截图在 `.screenshots/graph-view/`。

## [3.9.8] - 2026-12-12

### 修复：有 SEP 标记但没收录中位数的会议，卡片上明说「未收录」

- **背景**：3.9.7 追查确认长 / 短卡片是同一条渲染路径，差异只在 `dots.json` 有没有这一期。
  但静默省略中位数块会让 2025-03 之前的 SEP 会议看起来像「这场没有点阵图」，
  而真实情况是「有点阵图，只是我们没收录明细」。
- **改动**（`assets/fed-chart.js` + `assets/style.css`，仍是同一个 `_showTip`、同一个
  `rows`、唯一一个 `tip.innerHTML` 出口）：
  - `period` 存在：照旧追加 `.ft-dots` 中位数块。
  - `ev.sep && !period`：追加一行 `.ft-na`——
    **「本次点阵图中位数未收录（明细自 2025-03 起收录）」**，暖色 + 虚线分隔，
    与真正的中位数块区分；未来若出现 `sep:true` 的未召开会议，则写
    「点阵图中位数将在会后公布」而不是「未收录」。
  - `sep:false`：**不**出现这行字——那场确实没有点阵图，不能把「没有」说成「没收到」。
- **验证**：全量 `node --test "tests/*.test.mjs"` **633/633**（新增 1 条：分支条件必须是
  `ev.sep && !period`、文案为「未收录」、仍只有一个 `innerHTML` 出口，且用真实数据确认
  当前确有 52 场会走到该分支）。本地 CDP：2024-12-18（SEP 有、无明细）卡片 268×91，
  `na=true` 且文案完整，进卡片 300ms 仍开、链接中心命中 `<a>`；2023-11-01（SEP 无）
  `na=false`，保持短卡片。截图 `%TEMP%\fedmodal\shots-hover\card-2024-12-18.png`。
  缓存串 `20261212g → 20261212h`，lock 由 `--write` 同步（先跑检查，确认只有
  「内容与串同时变 / 只换串」两类允许项）。

## [3.9.7] - 2026-12-12

### 修复：会议悬停卡片能真正点到「声明 / 记者会 / SEP」链接

- **现象**：指针从会议标记挪向浮层去点链接，浮层当场消失，链接永远点不上。
- **根因**：两层叠加——`.fed-tip` 是 `pointer-events: none`（卡片根本不接收指针），
  而画布 `mouseleave` 又**立刻**把卡片藏起来。指针从标记斜着移向卡片时必然先离开画布，
  于是卡片在指针到达之前就没了，中间没有任何容错时间。
- **修复**（`assets/fed-chart.js` + `assets/style.css` + `assets/app.js` 一处收尾）：
  - 卡片改成 `pointer-events: auto`，正文可接收指针；卡片里的链接保持原样可点。
  - 关闭统一走 **150ms 延迟**（`_hideTipSoon()`）：`canvas.mouseleave`、`tip.mouseleave`
    都只是「预约关闭」，指针进入卡片（`tip.mouseenter`）或回到画布（`canvas.mouseenter`）
    就 `_cancelHide()`，于是只有真正离开「标记 + 卡片」这个整体才收起来。
  - 未固定时指针移到另一场会议照旧即时切换（`_onMove` 重新命中就换内容）。
  - 固定由卡片自己充当开关（不新增按钮）：点卡片正文固定，卡片加 `.pinned` 边框态，
    指针走开也不关；再点一次取消。换区间（`setRange` → `unpin()`）与关闭详情
    （`closeFed()` → `fdChart.unpin()`）都会清掉固定，避免下次打开弹回上一场的卡片。
- **验证**：全量 `node --test "tests/*.test.mjs"` **631/631** 通过（新增 3 条契约：卡片不再
  `pointer-events: none`、`mouseleave` 不再当场藏卡片且延迟为 150ms、固定/切换与链接例外）。
  CDP 实测 1440×900：指针落到卡片上 300ms 后仍打开且 `elementFromPoint` 命中 `.fed-tip`；
  链接中心点命中的就是 `<a>`（`…/monetary20220316a.htm`）；移到另一场即时换成 2022-05-04；
  离开整体后 80ms 仍开、300ms 已关；点正文固定后指针走远 400ms 仍开，再点一次即关。
  截图 `%TEMP%\fedmodal\shots-hover\1440x900-hover-pinned.png`。
- **追查（长卡片 / 短卡片并存）**：线上 2025-12-10（SEP 有 + 中位数）与 2023-11-01
  （SEP 无、无中位数）看起来像两版，其实**同一条渲染路径**（`_showTip`，`tip.innerHTML`
  全文件只写一次）；差异只是 `if (period)` 是否追加 `.ft-dots` 中位数块，而 `data/fed/dots.json`
  只有 2025-03-19 起的 **8 期**明细——60 场 SEP 会议里有 52 场没有明细可追加。
  两场在线实测（1440×900、默认 5 年区间）四项行为完全一致：指针留在卡片上 300ms 仍开且
  `elementFromPoint` 命中 `.fed-tip`、链接中心命中 `<a>`、离开整体 80ms 仍开 / 320ms 已关、
  点正文固定后走远 400ms 仍开。没有「只能悬停不能移过去的孤岛」。另加一条守卫用例
  （`tip.innerHTML` 只允许写一次、`ft-k` 只允许四处），防止以后真分叉出第二套简化渲染。

## [3.9.6] - 2026-12-12

### 排版：利率详情里的「未召开」收成一组，目标利率一列这才对齐

- **现象**：会议列表里已确定但尚未召开的场次，每一行都在利率右侧写一遍「未召开」，
  于是那条记录的目标利率比历史行往左挪一截，整列看起来参差。
- **根因**：一行是三格弹性布局（日期 / 目标利率 / 尾格），尾格宽度随文字长短变化。
  历史行尾格是空串（约 0 宽）或 `SEP`（约 22px），未召开行是「未召开」（约 27px）——
  实测同视口下比空串宽 **4.5px**，尾格多宽目标利率就被推左多少。加上未召开的场次夹在
  历史行中间，同一列里出现三种宽度，视觉上就是「两列对不齐」。
- **修复**（`assets/app.js` + `assets/style.css`，未新增滚动容器）：
  - `renderFedEvents()` 把可见场次拆成 `!scheduled` 与 `scheduled` 两段：历史的照旧排进
    `.fe-list`；未召开的收进下方 `.fe-grp`，组标题 `.fe-sub` 里**只标一次**
    「未召开 · N 场（目标利率按当前区间沿用，会后以官网声明为准）」，组内列表复用
    `.fe-list`（滚动仍只发生在卡片 `.km-box`，`.fe-list` 依旧不限高、不自带 `overflow`）。
  - `fedEventRow()` 里删掉逐行的「未召开」，尾格改成**固定宽度占位**
    （`.fed-ev .fe-s { flex: 0 0 2.6em; text-align: right }`）：`SEP` 与空串同宽，
    历史行、未召开行、跨网格列的目标利率右边缘都落在同一条线上。
  - 组标题上加一条虚线分隔，和上面的历史行分开（`.fe-sub`）。
- **验证**：全量 `node --test "tests/*.test.mjs"` 628/628 通过（新增 3 条：行内不得出现
  「未召开」、整组只标一次且落在下方、尾格固定宽的样式前提）。CDP 实测 8 个视口
  （1920×900 / 1600×900 / 1440×900 / 1366×900 / 1280×900 / 1024×844 / 768×1024 / 390×844）
  切到「全部」区间：134 场 = 126 历史 + 8 未召开，`#fdEvents` 内「未召开」计数**均为 1**，
  目标利率右边缘偏移的极差 **均为 0**（历史内 0、未召开内 0、两者之差 0）；同一表达式把尾格
  还原成「自适应宽 + 未召开」后偏移立刻变成 -4.5px，即旧形态被推走的量。页面无横向溢出。
  截图在 `%TEMP%\fedmodal\shots-align\{视口}-fed-list.png` 与 `-fed-group.png`（滚到组）。

## [3.9.5] - 2026-12-12

### 修复：宏观页的利率详情刷新后掉回列表；详情状态改为可分享的 URL

- **现象**：在宏观页点开「联邦基金利率」详情（会议 / 点阵图都在里面），按 F5 刷新会掉回
  宏观列表；把地址栏那条链接发给别人、或用前进/后退键，也回不到同一张详情。
- **根因**：详情只活在内存里（`#fedModal` 的 `hidden` 与两个闭包变量），URL 里没有任何
  可还原的标识；`showView('macro')` 每次都只渲染列表，从不问「地址里写着要开详情吗」。
  `#view-macro` 与 `#view-macro/fed` 在 URL 层被当成同一个地址，浏览器历史里也就没有
  「关掉详情」这一步，前进/后退自然无效。
- **修复**（URL 负责「开不开」，`sessionStorage` 负责「开在哪」）：
  - `assets/home-route.js` 新增 `parseRouteHash()` / `fedOpenFromHash()`：`#view-macro/fed`
    解析成宏观视图且判为「详情打开」；子段走**白名单**，手改成 `#view-macro/xxx` 仍停在
    宏观视图、但不算详情（落到列表，不弹空白卡片）。`parseHash()` 行为不变。
  - `assets/app.js`：打开用 `pushState('#view-macro/fed')`（后退 = 关掉详情），关闭用
    `replaceState('#view-macro')`（不新增条目）；`hashchange` 在**同一视图内**只调
    `syncFedFromHash()` 开合详情，不重建列表 —— 前进/后退不会再闪一下或把滚动位置打回顶部；
    未知子段由 `syncFedFromHash()` 把地址规范回 `#view-macro`。
  - 恢复路径复用已加载数据（`if (!$('#fedModal').hidden && fedRates && fdChart)`）：
    刷新时不再重取 500 KB 的 `rates.json`、不重建事件列表；区间与卡片内滚动位置
    （`uiState.fed.range/scroll`）随会话保存，`restoreFedScroll()` 把位置夹到
    `[0, scrollHeight - clientHeight]`，内容变短也不会停在空白处。从卡片点开仍从顶部看。
- **验证**：`node --test "tests/*.test.mjs"` 全量 614/614 通过（新增 3 条：深链解析、
  无效子段回列表、URL 与恢复路径的契约）。CDP 六步取证（1366×768）：点开 → `#view-macro/fed`
  / 事件 41 条 / 滚动 180；刷新 → 仍是同一张详情、滚动仍 180、`rates.json` 只请求 1 次；
  后退 → 关详情回 `#view-macro`；前进 → 再开且滚动回 180；`#view-macro/xyz` → 地址规范回
  `#view-macro`、弹窗保持关闭；清空会话后整页打开 `#view-macro/fed` → 直接进详情（滚动在顶部）。

## [3.9.4] - 2026-12-12

### 修复：首页「行情」时间跨 0 点往回跳 10 小时；宏观时间只取第一个指标

- **现象**（用户 12-12 凌晨 02:0x 截图）：速览区写「行情 16:11 · 宏观 12-10」，
  而那一刻最新的行情是 01:53 / 02:08，16:11 是**上一个交易日** A 股收盘后的时间。
- **根因**（`scripts/build-home.mjs`）：`quoteAt` 先把 6 个标的的 `updatedAt` 截成 `HH:MM`、
  再对字符串 `sort().pop()`。截断丢掉日期后，跨 0 点美盘的 `00:xx/01:xx` 永远输给
  上一个交易日下午的 `16:11`（`"01:53" < "16:11"`），于是每天过 0 点首页时间都会往回跳。
  16:11 又恰好像「A 股盘中时间」，所以一直没被当成异常。数据与快照都是新的，不是没重建。
- **修复**：
  - `quoteAt` 改为按**完整时间戳**取最大（`latestQuoteAt`），格式化成北京时间 `HH:MM`，
    并顺带修掉「带 `Z` 的时间戳会被当成 UTC 显示」的隐患（用 `Asia/Shanghai` 格式化）。
  - `macroAt` 改为各卡片 `latest.t` 的**最大值**（`latestMacroT`），不再取 `items[0]` ——
    5 个指标频率不同（12-10 / 2026-11 / 2026-10），取第一条只是恰好看起来对。
  - 两个纯函数导出，`tests/doc-numbers.test.mjs` 直接覆盖跨 0 点、0 点前、`Z` 时间戳三种情形。
- **口径拆成两个数**（原来一个数被两种含义共用）：宏观**卡片** = 5 个指标 + 联邦基金 = 6
  （首页与宏观页一致），**日频序列** = `data/macro/index.json` 条目数 = 5
  （`data/fed/` 不进 `data/macro/daily.json`）。`scripts/doc-numbers.mjs` 抽出
  `scaleNumbers()`，首页数字区与 README 的 `<!--doc:macroCards-->` / `<!--doc:macroIndicators-->`
  共用同一份实现，不再各算一遍；数字区第三个格子改为「79 / 6 · 行情标的 / 宏观卡片」，
  速览底部改为「宏观卡片 · 6 / 6」，并把联邦基金作为第 6 行渲染（数据来自 `data/fed/index.json`，
  文件缺失时自动退回 5 行）。
- **失败可见**（不再静默）：数字区最后一行新增「数据快照生成于 …（北京时间）」，
  由 `build-home.mjs` 每次构建重写；构建失败时线上会继续显示上一版时间，超过 6 小时
  仍未刷新则用一小段内联脚本把该行改成暖色并前置「⚠ 本页数据已 N 小时未刷新」。
  未改 `continue-on-error`：部署照常成功，但读者能看出这份数字不是刚生成的。
- **验证**：全量测试 611/611 通过；本地静态站 `#view-home` 渲染为「行情 02:08 · 宏观 12-10」
  （与 `data/quotes.json` 里 `ndx` 的 `2026-12-12T02:08:22+08:00` 一致，旧实现同一份数据会显示 16:11）。

## [3.9.3] - 2026-12-12

### 修复：联邦基金弹窗的内容「漏出卡片」，滚到遮罩上；免责声明被夹在溢出区里

- **现象**（用户 1187×937 窗口截图）：会议 / 点阵图详情里，会议列表与口径说明越过卡片下缘、
  画到半透明遮罩上，看起来像被「阴影压暗」；页脚那句「仓库提 issue」紧贴在这片溢出区下面，
  既不像页面内容、也不像卡片内容。
- **根因**（两层，都在 `assets/style.css`，与 `fed-chart.js` 无关）：
  1. `.km-box` 只有 `max-height: 92vh`，**没有 `overflow`**。只有 ≤640px 宽、≤560px 高两条
     断点里补了 `overflow-y:auto`，所以 641px 以上、560px 以上的窗口一旦内容高过 92vh
     （1366×768 实测卡片 707px、内容 837px），子元素仍按自然高度绘制 ⇒ 越过卡片圆角，
     透明背景让底下的遮罩透上来，于是「下半个列表像是被压暗了」。
  2. `.fe-list` 自带 `max-height:148px; overflow:auto`，是卡片里**第二层**滚动容器：
     它把会议列表压成一条小滚动条贴在卡片右缘，两层滚动叠在一起，「滚到底」变成两段动作。
     `fed-chart.js` 只读容器尺寸画图，不参与布局，因此让位的是 `style.css` 这套弹窗规则
     （把断点补丁收回到基础规则，不去动图表脚本）。
- **修复**：
  - `.km-box` 基础规则加 `overflow-y: auto; overscroll-behavior: contain;`：卡片被 `max-height`
    截断时由卡片自己滚，内容裁在圆角之内（≤640px / ≤560px 两条断点保留，但不再是唯一兜底）。
  - `.fe-list` 去掉 `max-height` / `overflow`：滚动容器只留卡片一个，会议列表随卡片一起滚。
  - 联邦基金弹窗新增静态脚注 `#fedFoot`（`.km-foot`）：「数据来自美联储（EFFR · H.15、
    FOMC 声明与 SEP 点阵图）。口径有疑问或数据源失效，欢迎到仓库提 issue。」
    免责声明与反馈入口从此在**卡片内部**，跟内容一起滚，不再依赖页脚那段被遮罩压暗的文字。
  - 本地资源缓存串统一抬到 `20261212d`（`style.css` 改了，不能只改 HTML）。
- **验证**（CDP + 真实视口，`Emulation.setDeviceMetricsOverride` 精确设宽高，
  390 / 360 不靠窗口尺寸凑）：9 个尺寸 ×「会议详情 / 点阵图详情」× 顶 / 中 / 底 = 54 组合。
  修前溢出：1600×900、1440×900、1366×768、1280×800、1024×768；修后 54/54 全部
  「卡片不超视口、内容裁在卡片内、滚到底末条会议可见、脚注可滚到」。
  背景滚动：遮罩上滚轮不移动页面、卡片内滚轮只滚卡片、关闭后位置不变。
- **新增用例 4 条**（`tests/fed-funds.test.mjs`）：`.km-box` 基础规则必须自带 `overflow-y:auto`；
  `.fe-list` 不得再有 `max-height` / `overflow`；弹窗脚注在卡片内且排在口径说明之后、
  不被 `openFed` 覆写；遮罩 `position:fixed; inset:0; z-index:200` 且页脚不得有 `z-index` / 定位。

## [3.9.2] - 2026-12-12

### 修复：「联邦基金利率」卡片在线上永久停在「载入中…」

- **现象**：3.8.0（远端 `4d91893af`）发布后，部分用户进入宏观视图，`#fedList` 里的骨架
  「联邦基金利率载入中…」一直不消失，等 30 秒也一样。
- **排查结论**（四类可能逐一排除）：
  1. **数据没部署？不是。** 线上 `data/fed/index.json`（1713B）、`data/fed/rates.json`（475631B）、
     `assets/fed-chart.js`（21742B）均 200，大小写与目录层级与前端请求路径一致。
  2. **脚本 200 / 顺序错？不是。** 线上 `index.html` 里 `fed-chart.js` 确在 `app.js` 之前。
  3. **Promise 悬挂？不是。** 全新会话（无缓存）实测 `window.FedChart` 已是函数、`#fedList` 里有卡片、控制台无错。
  4. **`hidden` 容器？不是。** 卡片渲染在 `#view-macro` 内，视图切换后可见。
- **根因（机制性）**：`index.html` 用 `?v=YYYYMMDDx` 给 `app.js` 做缓存串，而 3.9.0 已把
  `app.js?v=` 发成 `20261212b`；3.8.0 改了 `app.js`（新增 `renderFedList`）却没换这个串。
  GitHub Pages 对 HTML 与 assets 都返回 `Cache-Control: max-age=600`，于是发布后约 10 分钟内
  存在「**新 HTML + 缓存里的旧 app.js**」窗口：旧 app.js 里根本没有 `renderFedList`，
  `#fedList` 骨架没有任何人去替换，页面永久停在「载入中…」。这不是某一次部署失败，
  而是**每次发版都可能重演**的版本串与内容脱钩。
- **放大因素**：`renderFedList` 原来写的是 `if (!box || !window.FedChart) return;` ——
  图表脚本缺失时静默返回，用户看到的是「一直在加载」而不是一个能自助处理的错误。
- **修复**：
  - `index.html` 全部本地资源缓存串统一抬到 `20261212c`（`style.css` / `fed-chart.js` /
    `search-history.js` / `app.js` 同一个串，避免新老混搭）。
  - `assets/app.js` 的 `renderFedList`：缺 `window.FedChart` 时写入可读文案
    「联邦基金利率图表脚本未加载，请强制刷新页面（Ctrl/⌘+Shift+R）后重试。」，不再静默返回。
  - 宏观页频次说明按**频次 + 更新时点**重写（原文「日频：两融余额、10Y美债；月频：社融、CPI、PMI ·
    每交易日 16:30 更新」在加入联邦基金利率后已不准）：
    「两融余额 / 10Y 美债：每交易日 17:00 后补齐 · 社融 / CPI / PMI：每月发布后 ·
    联邦基金利率：EFFR 每工作日美东 9:00 发布，本页每日 23:17 抓取（1954 年前为年度贴现率） ·
    FOMC 会议与点阵图：事件驱动，随日历与每年 4 次 SEP 更新」。
    时点取自 `fed.yml` 的 cron `17 15 * * *`（15:17 UTC = 北京 23:17）与 `data/fed/*` 的实际写入，
    宏观指标取自 `snapshot.yml` 17:00 后的幂等补齐。
  - `README.md` / `README.en.md` 宏观行同步（`<!--doc:key-->` 标记未动，只改标记外的说明）。
- **新增用例 3 条**（`tests/fed-funds.test.mjs`）：缓存串一致性（`app.js` / `style.css` /
  `fed-chart.js` / `search-history.js` 同串、且不早于已发布的 `20261212b`、无裸资源）、
  `renderFedList` 缺图表脚本时必须写错误文案且不允许退回静默 `return`、
  频次说明覆盖四类节奏（含 `23:17`）且 README 中英双版同步。

## [3.9.1] - 2026-12-12

### 文档：README 规模数字改为单一来源生成

- **解决的问题**：README / README.en.md 里的「79 个标的 / 8 个新闻源 / 5 个宏观指标」是人工抄的，
  每加一个标的就是一次过期（About 里还写着 59，正文里还留着 78 / 26 / 70 等旧值）。
- **`scripts/doc-numbers.mjs`（新增）**：把这些「由代码或数据决定」的数字统一算出来——
  新闻源 = `src/sources.mjs` 的 `SOURCES` 长度（美联储 5 个分频道 feed 是同一个源的备选入口，不重复计数）、
  宏观指标 = `data/macro/index.json` 的 `items`、行情标的 = `data/quotes.json` 的 `quotes`，
  再拆出指数（`INDICES`）/ ETF（`src/etf.mjs` 的 `ETFS`）/ 组合（余量）、全量 K 线标的、`views`（导航去重 view id）。
  `--write` 回填 README 里带标记的占位；不带参数只校验，不一致就打印差异并以 1 退出。
- **`tests/doc-numbers.test.mjs`（新增）**：断言生成口径自洽（如「指数 + ETF + 组合 = quotes 总数」），
  防止口径改动后静默错位。
- **`.github/workflows/doc-check.yml`（新增）**：文档或口径来源变动的 PR / push 上跑一次漂移检查，
  源码改了而 README 没跟上会直接红。
- **仍然保持人工**：会随采集漂移的量级（新闻总条数、当日条数、切片天数）、配置常量
  （单日归档上限、官方源 40 条 / 宏观频道 120 条、search 的 62 个新闻日窗口）、
  以及某一次采集请求的内部构成——它们是「规则」或「事实快照」，不是站点规模。
- 该改动只含 README 与上述三个文件（提交 `c185ddb64`），不改站点代码。

## [3.9.0] - 2026-12-12

### 新增：面向首访者的首页 `#view-home` + 全站分享元数据

- **解决的问题**：裸域名打开后，HTML 默认视图是要闻流——对每天都在用的人是工作台，
  对第一次点开链接的陌生人却是一屏快讯标题，看完不知道「这是什么站、有多少东西」。
  新增的首页只服务后者，日常入口一个没少，全在导航里。
- **默认路由**（`assets/home-route.js` 的纯函数 `decide()`，四档优先级）：
  hash 深链 > 本会话上次视图 > 首访首页 > HTML 默认（要闻流）。
  首页只在「无 hash + 本会话无上次视图 + 本机没看过」时进入，进入即写
  `localStorage['macroNewsHome.v1']`；带 hash 的深链**永不**先进首页。
  `#view-home` 在 HTML 里恒为 `hidden`，由首帧内联脚本按判定结果解开，
  所以既不会「先闪首页再跳深链」，也不会「先闪要闻流再跳首页」。
- **五处挂点**同步改齐：首帧内联脚本（按 `R.VIEWS` toggle）、桌面 `.tabs`、
  手机 `.mnav`（6 项）、`app.js` 的 `const VIEWS`、`viewFromHash()` / `showView()`
  （`showView('home')` 末尾 `replaceState` 写 `#view-home`，首页因此可分享/可刷新）。
- **七块内容**（文案与数字全部来自站内已有数据）：定位说明、四个关键数字、今日早报摘要、
  6 行情 + 5 宏观速览、最新一期周报/月报/年报、五分栏说明、口径与免责。
  最后一块把原本只埋在归档页底部的说明搬到首访者眼前：**新闻日 ≠ 自然日**
  （`12-11` 这一天 = 北京时间 `12-11 08:00 ~ 12-12 08:00`），卡片上的「N 条」不是 0–24 点的量。
- **部署期生成**（`scripts/build-home.mjs`，接在 `pages.yml` 的 `build-search.mjs` 之后）：
  首页运行时**零请求**——不 `fetch`、不依赖 `app.js`、不依赖 `?v=` 版本串；
  数字写死在 `<!-- home:auto:start -->` 与 `<!-- home:auto:end -->` 之间。
  与 `build-search.mjs` 相反，这里的失败**不让部署失败**（`continue-on-error: true` + 脚本内
  `exitCode = 0`），`index.html` 保留仓库里已提交的上一版；写入用「先算完整字符串 →
  写 `.tmp` → `renameSync`」，中途失败不留半截 HTML。仓库里提交的是最近一次生成的快照。
  速览价格小数位按**原始值**决定（`6.6843` 保四位、`105.4` → `105.40`、`3629.1` → `3,629.10`），
  不为了列对齐改精度；数值列用固定列宽 grid + 右对齐 + `tabular-nums`，名称长度不影响对齐。
- **分享元数据**：`canonical` + `og:*`（含 `og:image:width/height`）+ `twitter:card` 全套。
  卡片图是站内生成的 `assets/og.png`（1200×630，配色取自 `style.css` 的 `:root` 令牌），
  不引外链图片；绝对地址是必须的（相对路径在微信 / Slack / X 抓不到图）。
  JSON-LD 只声明 `WebSite`，**故意不写 `SearchAction`**——站内检索不是 URL 可寻址入口。
- **`robots.txt` + `sitemap.xml`**：`robots` 全站 Allow 并指向 sitemap；sitemap **只有一条**
  （站点根）。hash 不发给服务器，对爬虫来说全站就是同一个 URL，为每个视图或每个归档日编
  `<loc>` 属于造假，所以不编。要让归档页被逐个收录需要「每天一个真实静态 HTML」，不在本版范围。
- **文档**：新增 `docs/home.md`（默认路由判定表、五处挂点清单、七块内容的数据来源、
  生成时机与失败退路、sitemap 为什么只有一条）；README 的页签表与响应式表同步到六页签口径。
- 回归：`node --test "tests/*.test.mjs"` **596/596 通过**（新增 `tests/home-route.test.mjs` 13 例）。
  三条既有用例按新路由更新（不是删断言）：`archive-timeline` / `macro-series` 的 hash 正则与
  `VIEWS` 补 `home`；`periodic-report` 的 `app.js` 版本串从「钉死某值」改为「不早于 20261210a」——
  钉死会把每次正常发版都变成一条红用例。

## [3.8.0] - 2026-12-12

### 新增：联邦基金利率长历史（三段拼接）+ 目标区间 + FOMC 事件层 + 点阵图试点

- **新页面入口**：宏观页新增「联邦基金利率」卡（`data/fed/index.json`，与宏观图同一套
  列表读小文件、点开才拉大文件的分层），点开是独立抽屉 `#fedModal`。
- **三段主序列**（`src/fed-funds.mjs` 的 `buildRates()`，纯函数，单测直接 import）：
  - `discount` 1945-12-31 → 1954-06-30，**10 个年度点**（纽约联储贴现率，手工维护），虚线 + 圆点；
  - `h15` 1954-07-07 → 2000-06-28，2,400 个**周均**有效利率（Fed H.15 `RIFSPFF_N.WW`，DDP）；
  - `effr` 2000-07-03 → 最新，6,644 个**日频**点（纽约联储 EFFR）。
  - 三段严格不重叠、**不做任何插值**，分属三个数组、前端分别 `stroke()`；
    图例逐段写出「粒度 · 起–止」，年度 / 周频 / 日频的差异不靠用户猜。
- **断点两个，性质不同**：
  - 1954-07-07 `kind:'gap'`、`closed:false` —— 口径与粒度同时切换，**断线不连**。
    1954 年前的联邦基金市场没有有效利率报价，贴现率是当时唯一的政策利率，接起来等于伪造历史。
  - 2000-07-03 `kind:'density'`、`closed:true` —— 只换密度（周均 → 日频），无台阶，按连续线画。
- **目标区间**：`target` 保留 `targetRateFrom/To` 原始语义，2008-12-16 前 `from === to`（画细阶梯线，
  alpha 0.55），之后 `from < to`（画半透明带，alpha 0.13）。`bandFrom` 由数据算出（当前 2008-12-16，
  0–0.25%），不是写死的常量；台阶只在区间变化时落点，6,600 天不会变成 6,600 个点。
- **FOMC 事件层**（`data/fed/events.json`）：当前 **134 条**（2012-01-25 → 2027-11-17），
  其中**未来 8 条**、含 SEP 60 条。来源三个：`fomccalendars.htm`（含次年日程）、
  `fomchistorical<year>.htm`（实测只有 **2012–2020** 可用，2021+ 返回 404，由日历页覆盖）、
  以及 Fed RSS 补「已发声明但日历未覆盖」的会议；同日以信息更全的一条为准。
  呈现：竖虚线 + 顶部标记（**方块 = 含 SEP**，三角 = 其他会议），`scheduled:true` 用浅色虚线；
  hover 显示日期 / 目标区间 / 是否含 SEP / 声明·记者会·SEP 链接；下方事件列表按**当前可见区间**过滤
  （标题写「当前可见 N 场（共 M 场）」），列表与图表 hover 双向高亮。
- **点阵图试点 8 期**（`scripts/sep-dots.py` + `data/fed/dots.json`）：
  最近 8 期 SEP（2025-03 … 2026-12），每期 4~5 个视野的「取值分布 + 中位数」。
  PDF Figure 2 是矢量图，按圆心 y 最小二乘拟合利率（残差 0.0001pp），按 1/8pp 归格。
  与官网 HTML 中位数**8/8 一致**（判定标准是差值 ≤ 半格 0.0625pp，不能拿官网 1 位小数反推整格）。
- **`assets/fed-chart.js`（新文件，不改 `assets/macro-chart.js`）**：横轴改成**时间线性**（ms），
  视窗语义 = `span` + `t1`。原因：三段点数 10 / 2,400 / 6,644 差三个数量级，等距点序号会把
  1945–1954 压成 0.1% 宽度。交互与 K 线 / 宏观图同一套：滚轮 0.2（Ctrl 0.08）、光标锚点、
  160ms easeOutCubic、拖动平移、双击回最新、←/→ 平移、+/- 缩放。
- **抓取与降级**（`scripts/update-fed.mjs`，`.github/workflows/fed.yml` 日更 `17 15 * * *`）：
  DDP → BIS CBPOL → 只用纽约联储（2000 起）。失败段**沿用旧文件同名段落**，不写半份；
  点阵图提取 `continue-on-error`，版式变动不拖垮利率与事件。`scripts/fed-probe.mjs` 单独探测
  三个域名（只报告、0 退出码），结果进日志与 step summary。
- **文档**：新增 `docs/fed-funds-rate.md`（三段源与粒度、五个断点及哪些是真实政策台阶、
  2008 区间口径、BIS 只作校验不进图的原因、点阵图提取方法与精度上限、三域名探测结论）。
- 回归：`node --test "tests/*.test.mjs"` **583/583 通过**（新增 `tests/fed-funds.test.mjs` 20 例：
  1954-07 不连线、2000-07 密度切换、2008-12-16 区间起点、事件按可见区间过滤（含未来 `scheduled`）、
  点阵图中位数半格一致性，以及 fed-chart / index.html / app.js 的源码契约）。
- **未做（明确不在本轮）**：2012–2014 的 13 期点阵图；2024 年 4 期虽可提取但按「试点只取最近 8 期」
  未纳入；重要官员讲话（主席 / 副主席 / 理事白名单）未进入事件层——讲话没有结构化日历，
  且「哪场值得标」需要人工判据，会让事件层从客观日程变成编辑选择。
- 已知边界：`fomchistorical<year>.htm` 2021 起 404，新年份回填只能靠日历页与 RSS；
  点阵图只覆盖 Figure 2 的联邦基金利率一行，通胀 / 失业 / GDP 视野未提取。

## [3.7.8] - 2026-12-10

### 新增：纳指期货 `nq`（CME E-mini NQ 当月连续，只做分钟级 + 独立 FUT 会话）

- **要解决的问题**：美股 23/5 上线后，现货源（东财/腾讯）的日 K 与 5 分钟 K 仍停在 16:00 ET，
  16:00–20:00 ET 与隔夜是观测空窗。实测东财 `103.NQ00Y`（小型纳指当月连续）的 5 分钟 K
  按美东自然日 **276 根/天**，其中 **16:00–20:00 ET 有 36 根**、隔夜 00:00–09:30 ET 全覆盖。
- **定位**：延长时段**走势参考**，不替代指数收盘；卡片注记写明与现指的基差（近 30 日
  `+0.27% ± 0.36%`）与换月跳空（47 个季度换月日里 16 天残差 >0.3pp、最大 2.13pp）。
- `assets/quote-status.js`
  - 新增 `CONTINUOUS_SESSIONS.FUT`（America/New_York）：周日 18:00 → 周五 17:00 ET，
    每日 17:00–18:00 ET 结算暂停；`futuresSession()` 处理跨周与跨日，`futuresLastClose()`
    按**工作日 17:00 ET** 回溯（不能复用 `closeMinutesAll`：窗口 `[[1080,2460]]` 会把周五
    收盘算成周六，导致周末把「已收盘」误标成「延迟」）。
  - **刻意不放进 `MARKET_SESSIONS`**：`src/kline-finalize.mjs` 用这张表判定「交易所日线」，
    放进去会让期货走日 K 定稿分支、写出未收盘的 bar。
  - `quoteStatus` 的维护文案按市场区分：期货显示「结算暂停（17:00–18:00 ET）」，
    不再套用现货的「维护暂停（20:00–21:00 ET）」。
- `src/sources.mjs`：`PORTFOLIO_KLINE` 新增 `nq`（`secid: 103.NQ00Y`、`market: FUT`、
  `minuteOnly: true`）；`klineProviders` 对 `minuteOnly` 标的一律只走东财，
  且**日/周/月直接抛错**而不是静默降级（防止被 collect / kline-full 当成指数日线写盘）。
- `src/collect.mjs` / `scripts/update-kline-full.mjs`：目标清单按 `minuteOnly` 过滤，
  `nq` 不参与日/周/月与 `_full.json`。
- `scripts/update-kline-minute.mjs`：`nq` 进 `TARGET_KEYS`、同时进 `MINUTE_HOLD_KEYS`
  （只刷 5m/30m，东财额度 +2 次/轮，排在最后 ⇒ 真被限流时先降级）。
- `src/portfolio.mjs`：新增 `fetchNq()`（新浪外盘 `hf_NQ`，GBK + Referer，1 次重试）；
  字段映射 0/4/5/6/7/8/12，**涨跌幅以昨结算价**为基准（note 已标）；价格区间 1k~10 万防字段错位。
  `PORTFOLIO_QUOTES` 与 `src/snapshot.mjs` 的 `buildTargets` 同步登记（保持
  「quotes.json 条数 == 快照目标条数」的不变式），快照 note 标「期货连续合约：采集时点报价，非收盘价」。
- 前端：`assets/market.js` 新增 `nq` 卡片（`market: FUT`、`klineSecid: 103.NQ00Y`）；
  `assets/app.js` 新增 `FUT: '期货'` 分组（排在美股之后）与搜索别名；
  K 线弹窗对 `nq` 只给分钟周期，且把恢复出来的 `1d` 夹回 `5m`（服务端刻意不生成日 K）。
- **没动**：`src/kline-guard.mjs`、`src/kline-finalize.mjs`、`snapshot.mjs` 的
  `BAR_CLOSED_AT`（`nq` 不在这些链路的目标里）；`worker/worker.js` 的 `INDICES`
  （只服务 33 个指数，有 1:1 一致性测试）。
- 回归：`node --test "tests/*.test.mjs"` **562/562 通过**（新增 `tests/nq-futures.test.mjs`
  与 4 组 FUT 时刻断言：17:30 ET=结算暂停、20:30 ET=交易、周日 18:30 ET=交易、周五 17:30 ET=收盘）。
- 已知边界：CME 假日（含感恩节次日早收）未建表，`FUT` 只按星期判断；报价仅新浪一条腿，
  服务端 15 分钟一次，浏览器直连东财失败时卡片回落「本地快照」。
- **复检修补（同日）**：`quoteStatus` 的「延长时段 · 源未更新（HH:mm）」分支加 `futures` 豁免 ——
  期货 23 小时连续交易，报价久未更新是采集/上游滞后而非源的能力边界，改回「延迟」，
  不再写成「源未更新（17:00）」（回归见 `tests/market-session.test.mjs` 的 FUT 延迟用例）。
  README 同步：东财批量标的 66 → **67**（`nq` 也在 `ulist.np` 批次里）、§3.4 刷新表补 `nq`、
  §8.2「NQ 暂不加入」补上本次「只放开分钟级」的接入边界。

## [3.7.7] - 2026-12-08

### 适配：美股 23/5 只上「报价时钟」，日 K 定稿仍 16:00 ET

- **探针定档**（12-06 21:05 ET → 12-08 21:05 ET，20 个时点，见
  `2026-12-03/us-23h-session-adaptation/outputs/probe-log.jsonl`）：东财报价与日 K **都没跟随 23/5** ——
  16:00 ET 之后没有任何 5 分钟 bar（含 20:00），日 K 收盘值 50420.61 在 16:05 / 18:05 / 19:05 /
  20:05 / 20:35 ET 全部未被改写，周日 21:00 开盘时点 `outsideRth=[]`。
  ⇒ 按方案的分档结论走「两者都不跟随」：只改 Clock A，**日 K 切日/定稿时刻保持 16:00**。
- `assets/quote-status.js`
  - `MARKET_SESSIONS.US` 打开 23/5 模型：`extended:true`（00:00–09:30 / 16:00–20:00 为延长时段）、
    `maintenance:[1200,1260]`（20:00–21:00 ET 维护暂停）、`sundayFrom:1260`（周日 21:00 开新一周，
    21:00–24:00 为夜盘且次日须为交易日）；**`windows` 仍是 `[[570,960]]`**，
    它是 `dayCloseMs` / `lastClosedDailyDate` / 写盘 cutoff 的唯一来源，23h 绝不能并进去。
  - `sessionAt` 增加 `venue: 'regular'|'extended'` 与 `maintenance`；周日 21:00 开、周五 20:00 收、
    半日市当天不再开延长时段。
  - `classifySession` 新增 `extended` 状态：延长时段里源时间已达最近一次 16:00 收盘时，
    归「延长时段」而不是「延迟」（那是数据源的能力边界，不是本站抓取问题）。
  - `quoteStatus` 文案：「延长时段 · 源未更新（16:00）」「维护暂停（20:00–21:00 ET）」；
    `aggregateStatus` 不再把延长时段说成“全市场已收盘”，实时+延长混用时改“部分市场延长时段 · 最新 HH:MM”。
- `assets/app.js` / `assets/config.js`：分组标题与降级表同步 23/5；行情轮询改
  「非 CRYPTO 日盘 15s / 只剩延长时段 90s（`EXTENDED_POLL_SECONDS`）/ 只剩 CRYPTO 60s」；
  K 线弹窗在延长时段 20s → 60s（`EXTENDED_KLINE_SECONDS`）；`extended` 用中性色，不落 warn。
- **没动**：`dayCloseMs`、`lastClosedDailyDate`、`dropUnclosedBars`、`src/snapshot.mjs` 的
  `BAR_CLOSED_AT.US='05:00+1'`、`quote-finalize` 缓冲、`pm-gate`。
- **随 Clock A 自动变化的两处副作用**（已记录在方案 §0.1）：
  `writePlan` 在 16:00–20:00 ET 与夜盘返回 `open`（cutoff 仍 16:00，不会写出收盘后的 bar）；
  `quote-finalize` 不再在 16:00 ET 用日 K 覆盖报价（源 16:00 就停，报价即收盘，本期无实际差异）。
- **数据源问题**（未用文案绕过）：跟随度为 0；12-04 22:35 / 22:59、12-05 05:05 / 06:05 四个探针时点
  遇东财 `UND_ERR_SOCKET`（限流/IP 封禁）缺证据，12-05 08:05 重试补齐基线；5 分钟 K 用北京时间、
  日 K 用美东日期两套坐标系；SPX 收盘在 16:05→18:05 被源由 7223.90 修正为 7222.54（改数，非切日）。
- 回归：`node --test "tests/*.test.mjs"` **545/545 通过**（新增周日 21:00 开盘、20:00–21:00 维护、
  周五 20:00 收盘、半日市、`venue`、延长时段文案、全局标题等用例；原「美股 22:00 北京=盘前」
  与「美股 23:20 北京=已收盘」的断言按 23/5 口径更新）。

## [3.7.6] - 2026-12-05

### 修复：美联储源偶发 HTTP 404 整源归零（改用官方分频道并集兜底）

**现象**：云端 runner 偶发 `美联储 失败 0 条 · RSS 全部入口失败：/feeds/press_all.xml → HTTP 404`，
该轮美联储 20 条全部丢失（其余源正常）。

- **不是源站变更**：`https://www.federalreserve.gov/feeds/feeds.htm` 仍列出 `press_all.xml`；
  本机对该 URL 实测 200 / 14.5 KB / 20 条，UA（Chrome 122）、Accept、Referer、HTTP/1.0、
  无 UA 五种变体全部 200，路径未迁移、feed 未下线。
- **不是出口整体不通**：翻 2026-11-20 起 1619 轮 `_last-run.json`，美联储失败 12 轮（0.7%），
  12 轮的错误**全部**是同一条 `press_all.xml → HTTP 404`，且**同轮 ecb 等其它境外源一次都没失败**；
  失败轮前后各 15 分钟的轮次都正常（如 12-02 02:08 失败、02:23 成功）。
  ⇒ 是这**单个 URL** 在边缘节点上的粘性 404，原 `retries: 1` 的两次尝试落在同一缓存窗口内。
- **修复**：`rssSource` 新增 `unionUrls`（主入口全挂时改取多个官方入口的并集，语义与
  `urls` 的「按序降级」不同）。美联储配置为：主入口 `press_all.xml`，
  兜底 `press_monetary / press_bcreg / press_orders / press_enforcement / press_other` 五路并发并集。
  实测该并集对 `press_all` 首页 20 条覆盖 **20/20**（并集自身 75 条），是等价内容而非降级；
  单路 404 只丢该类，不整源归零。
- **请求量**：成功路径仍只发 1 次请求（有断言锁定），只有主入口失败时才发 5 路。
- 回归测试：`tests/fed-union-fallback.test.mjs`（并集合并/倒序/字段完整、部分入口 404 仍产出、
  全挂时报错含逐入口原因、成功路径不额外请求）；`tests/feed-time.test.mjs` 的签名锁定同步更新。

## [3.7.5] - 2026-12-04

### 修复：只改字段顺序也算「有更新」，写盘并重置节流基线

- **实测**：23:10 那轮上海金切到上金所官网兜底，文件只变了三行元数据 + 5 根 bar 的
  `h`/`l` **字段顺序**（`"h":800,"l":775` → `"l":775,"h":800`），逐字段比对 0 处数值差异；
  但写盘前的 `changed` 是 `JSON.stringify(bars)` 全量比对，键序不同就判成有更新 ⇒
  写盘、`generatedAt` 与 `openRefreshedAt` 都刷成 23:10，末根还是 20:19 那根 785。
  前端随即显示「快照 23:10 · 已滞后 5 分钟」——旧值被标成了新时刻；
  而且每轮兜底写盘都会把 60 分钟计时器往后推，东财持续熔断时这根永远不前进。
- **修复**：`src/kline-guard.mjs` 新增 `BAR_KEY_ORDER` / `canonicalBars()` / `barsChanged()`；
  `update-kline-last.mjs` 在 upsert 之后先按固定键序（t,o,c,h,l,v,z）规范化再比对，
  纯键序、数字文本格式差异返回 `changed: false` ⇒ 不写盘，也不动 `openRefreshedAt`
  与 `generatedAt`（基线保持原值，下一轮仍会按原节奏重试）。
- 回归测试：`tests/kline-guard.test.mjs` 增加「同值不同键序不触发更新」「数值/根数变化仍然算更新」
  以及「changed 早退早于基线赋值」的断言。

## [3.7.4] - 2026-12-04

### 收口 3.7.3 的副作用：在途放行只留给夜盘归属次日的品种

- 3.7.3 的判定是「末根晚于最近一次日线收盘」，而无交易时段的市场（外汇 10 个、商品 3 个、
  BTC）末根常年如此 ⇒ 它们会从每天 4 轮退化成每小时 1 轮（这 14 个文件合计 13.6 MB/轮，
  最坏一天多出约 20 轮写盘）。
- **收口**：`isLiveLastBar()` 改为「**有交易时段**（`MARKET_SESSIONS`）且末根晚于北京日历今天」。
  FX / CMDTY / CRYPTO 直接返回 false，仍按北京 02/08/14/20 四窗口 + 5 小时节流；
  日盘正在走的那根（末根 == 今天）也不放开（该时段本来就有 14 点窗口 + 收盘定稿）。
  实际只命中上海金这类夜盘归属下一交易日的品种。
- 回归测试：`tests/kline-finalize.test.mjs` 增加 FX / CMDTY / CRYPTO 排除断言与
  「日盘当日 bar 不放开」断言。无前端改动，缓存参数不升。

## [3.7.3] - 2026-12-04

### 修复：上海金日 K 末根在夜盘冻住近 6 小时（在途 bar 不再走 4 窗口）

**现象**：12-04 22:38 站点实时价 799.98，K 线弹窗的日 K 末根仍是 785（12-07 那根未来蜡烛），
而它上一次写入是 20:19。

- **根因**：盘中更新只放行北京 02/08/14/20 四个整点窗口，且同窗口 5 小时节流。上海金夜盘
  20:00-02:30 只覆盖 20 点与 02 点这两个窗口，20:19:36 写完未来蜡烛后到次日 02:00 之间
  **没有任何放行点** ⇒ 实测冻结 5 小时 41 分。窗口外的 `writePlan` 一直是 `open`（夜盘在交易），
  源端也在持续给新 bar（同一 secid 实时字段 open 786.5 / high 799 / low 779 / price 794，
  日 K 里那根还是 h=786.5 / l=785）——不是写入链路故障，也不是源端缺数据。
- **修复**：新增 `isLiveLastBar()`（末根 > 最近一次日线收盘 ⇒ 在途 bar：夜盘未来蜡烛、
  正在走的当日 bar）。在途 bar **不再看窗口**，只保留 60 分钟最小间隔
  （`OPEN_REFRESH_LIVE_MIN_GAP_MS`，等于一轮 kline-minute 的耗时上限，避免同轮写两版）；
  已定稿的末根仍按 4 窗口 + 5 小时，写盘体积的取舍不变。
- **标注**：K 线弹窗「末根」说明把**文件写入时刻**与**行情时点**分开表述——在途分支写成
  「快照 20:19 · 已滞后 2 小时 19 分」（滞后按当前时间算），其余分支一律称「文件写入」，
  不再用「快照」指写入时刻：全量重写（04:47 的日/周/月）会把 `generatedAt` 刷成当下，
  旧内容不能被标成新时刻。
- 回归测试：`tests/kline-finalize.test.mjs`（在途放行 + 60 分钟节流）、
  `tests/kline-last-label.test.mjs`（标注口径）。
- 缓存参数提升到 `20261204f`。

## [3.7.2] - 2026-12-04

### 调整：顶栏 GitHub 图标移到五个页签左侧

- 上一版把图标作为 `.hd-in` 的第三个直接子元素，`space-between` 在两段空隙里平分剩余空间，
  导航因此被推离右边缘（1024 屏上页签右端从 970px 挪到 744px）。
- 现把「图标 + 导航」包进 `.hd-right`（`display:flex; gap:0.6rem`），导航重回顶栏最右端，
  与加图标之前的位置完全一致，图标占用的是页签左侧原有的空白。`aria-label`、`target` 等属性不变。
- 实测 641 / 683 / 720 / 768 / 900 / 1024 / 1440 / 1920 八个桌面宽度：页签右端与顶栏内容右边缘差值
  ≤ 0.01px，页签始终一行，图标与首枚页签间距 9.59px 且垂直居中；320 / 390 / 640 三档图标仍靠右
  （导航隐藏时组内只剩图标）。
- 缓存参数提升到 `20261204e`。

## [3.7.1] - 2026-12-04

### 修复：宽屏下顶栏与正文左右边缘不齐

- `.hd-in` 原为 `max-width: 1100px`，比正文 `.page` 的 980px 宽 120px，1920 屏上 logo 左突约 22px、
  顶栏 GitHub 图标右突约 36px。现统一到 980px，两侧 padding 同为 `1.5rem`。
- 三个响应式断点里 `.page` 的左右留白分别是 1.15rem（≤900）/ 1rem（≤640）/ 0.85rem（≤400），
  顶栏此前一直是 1.5rem / 0.9rem，641~900px 段 logo 比正文左突 5.6px。现逐断点与 `.page` 对齐。
- 实测 320 / 390 / 430 / 640 / 768 / 900 / 901 / 1024 / 1440 / 1920 十个宽度：
  `logo.left` 与正文内容左边缘、图标 `right` 与正文内容右边缘的差值均 ≤ 0.01px，无横向溢出。
- 缓存参数提升到 `20261204d`。

## [3.7.0] - 2026-12-04

### 新增：顶栏 GitHub 仓库入口

- 顶栏原本是「logo — 导航」两端对齐，中间空出一大片；现改为「logo — 导航 — 仓库图标」三栏，
  图标落在最右边缘（实测与 `.hd-in` 右内容边缘差值 0px），5 个页签仍在一行、顶栏高度 63px 不变。
- **只放 octocat 图标 + `aria-label` / `title`**：顶栏宽度有限，放「GitHub」文字会把页签挤到第二行。
- 图标写在 `.hd-nav` **外面**：≤640px 时 `.hd-nav` 整体隐藏，放里面手机上就看不到入口了；
  窄屏触控目标补到 40×40（与全站按钮同一标准）。
- 页脚那条文本入口保持不变 —— 顶栏负责「随手可点」，页脚负责「带许可与 issue 说明的完整入口」。
- 缓存参数提升到 `20261204c`。

## [3.6.1] - 2026-12-04

### 修复：页脚免责声明在桌面端贴在左边

- **根因**：`.ft p { margin: 0.3rem 0 }` 的选择器是 (0,1,1)，压过单类 `.ft-disc` (0,1,0)，
  于是 `.ft-disc` 里的 `margin: … auto` 被整条覆盖 —— `auto` 从未生效，736px 宽的整块从
  页脚左边开始排，而不是居中。`.ft-repo` 的 `margin-top` 同样被吃掉。
- **修复**：两个选择器都提到 `.ft .ft-repo` / `.ft .ft-disc`（(0,2,0)），并补上 `.ft-repo` 的限宽。
- **对齐口径按宽度切换**：宽屏居中（与页脚其余短行同一节奏，实测 960px 下左右外边距都是 80.81px），
  ≤640px 改回左对齐 —— 窄屏这条注脚会折成 5~6 行，居中会让每行都参差不齐。
- 缓存参数提升到 `20261204b`。

## [3.6.0] - 2026-12-04

### 新增：页脚「开源仓库」入口与免责声明

- **动机**：本站已能在公开网页搜索的首轮结果中被检索到。陌生访客落进来时最需要三件事——
  这是什么、数据能不能信、有问题去哪说；此前页脚只有来源列表与链路状态。
- **入口**：页脚新增一条静态区块，指向 `github.com/qweeqw231/macro-news`（MIT 许可），
  并说明数据源失效 / 口径疑问请到仓库提 issue。
- **免责声明**：资讯聚合工具、非投资咨询、不构成投资建议；第三方内容版权归原权利人，
  本站仅做索引/摘要/归档，正文以原文为准；第三方数据可能延迟、中断、修订或出错，不作担保。
- **实现取舍**：写成 `index.html` 的静态 HTML，而不是由 `app.js` 渲染 —— 业务脚本加载失败时
  这条依然可见（与「页签用真链接」同一思路）。免责声明 `max-width: 46rem` + 左对齐：
  居中的多行中文很难读；窄屏不产生横向滚动（已用 960px / 390px 两个宽度实测）。

## [3.5.0] - 2026-12-03

### 新增：比特币实时行情与 K 线（第 78 个标的）

- **报价口径**：币安 `BTC/USDT` 现货（`data-api.binance.vision`；`api.binance.com` 在本机超时）。
  日切 **UTC 00:00 = 北京 08:00**（与本站新闻日一致），涨跌幅取**上一根已收盘日 K 的 close**；
  不用 `/ticker/24hr` 的 `prevClosePrice`（那是滚动 24 小时，实测与日 K 差 1.2pct）。
- **校验放宽**：`validateQuote` 对 `btc` 单独阈值（1k–50 万美元、±40%），
  避免历史单日 −39%（2020-03-12）这类行情被整条丢掉。
- **前端直连 + 降级**：本机实测镜像 200/643ms、`Access-Control-Allow-Origin: *` ⇒ 浏览器直连；
  失败回落 `quotes.json` 的 15 分钟快照并显示「本地快照」。只剩加密标的在交易时轮询降到
  **60 秒**（`CFG.CRYPTO_POLL_SECONDS`），`document.hidden` 时跳过；`isTrading('CRYPTO')` 恒真。
- **CNH 副行**：卡片下加「≈ ¥xxx（按离岸 CNH 折算）」，用 `quotes.json` 的 `usdcny` 折算。
- **K 线**：日/周/月 = 币安原生 `1d/1w/1M`（周线落周一、月线落 1 号），分钟 = `1m/5m/15m/30m/1h`
  （本站 `60m` ↔ 币安 `1h`）；浏览器直连优先，服务端预生成 `data/kline/btc*.json` 与
  `data/kline/min/btc_*.json` 作离线兜底。币安单次上限 1,000 根 ⇒ 服务端按 `endTime` 翻页，
  日线取到 2017-08 上市（3,396 根）。
- **定稿口径**：`src/kline-finalize.mjs` 新增 `NO_SESSION_CLOSE.CRYPTO`（北京 08:00 切日、
  D+1 08:00 定稿）；盘中末根沿用每天 4 次（北京 02/08/14/20）的节流窗口，不放开到每小时。
- **云端出口**：`check-host` 探测 6 个海外节点（bg/fr/id/is/pt 均 200，仅伊朗 451）；
  服务端不可达时回退新浪 `btc_btcbtcusd`（实测价差 0.02%）。

### 修复：中证指数 2016-06~2018-06 日线缺 closeOnly 标记

`data/kline/divlv.json` 于 12-01 新增后，`kline-close-only` 测试失败。逐根核实结论：
**数据不合规，测试预期正确** —— 中证指数官网对该区间 466 个交易日只回收盘价，生成器写成
`o/h/l: null`，未按 2.18.0 约定打 `closeOnly`（对象行 `z:1`）。已在
`scripts/update-divlv-daily.mjs` 的 `toBars()` 规范化（`o/h/l` 非全正 ⇒ `0` 且 `z:1`），
重跑后 5,083 根、`z=466`、坏 bar 0。末根 2026-12-03 收盘 11,284.95 字段完整，不是「末根未定稿」问题。

### 说明

- 换 `assets/style.css` / `config.js` / `quote-status.js` / `market.js` / `app.js` /
  `search-history.js` 的版本号（`?v=20261203b`）。
- 全量测试 **528 / 528** 通过。

## [3.4.0] - 2026-11-28

### 修复：归档页六处交互缺陷（按体验审计结论全部修）

**版本理由**：改的是用户可见的导航行为与页面结构（层级落点、周期报告的呈现方式），
不是补丁式修正 ⇒ 中间位。

审计见 `2026-11-28/archive-ux-audit/outputs/archive-ux-audit.md`（桌面 / 手机实测数据 + 截图）。

- **切层落在新层的层头**：此前切层后 `scrollY` 归零，人停在整个归档视图顶部，
  得自己往下找新层。现在带 `nav` 上下文的切层渲染完成后滚到 `#days .arch-layer-hd`；
  刷新 / 前进后退仍走原来的「回到原位置」逻辑（`routeStates` 的 `y`）。
- **周期报告收成一行折叠入口**：187 期（周 151 / 月 34 / 年 2）原先在归档页顶部整块铺开，
  首屏被推到第 12 屏。现在是 `<details>` 一行汇总
  「周期报告 · 187 期 · 周报 151 · 月报 34 · 年报 2 · 全部期次」，仍留在归档页内，
  不另开页面；展开状态随 `sessionStorage` 记住。
- **层内同期报告不再重复展开**：月 / 周 / 年层里原本把本期报告整篇铺在日期网格上方，
  与顶部周期区块重复。现在只占一行折叠入口（`周报 2026 年第 47 周… · 展开`），点开才取正文。
- **周期卡渲染 `summary`**：卡片此前只有标题与区间，扫读不到内容；现在追加索引里的 `summary` 一行。
- **去掉每行「补写」标签**：187 期全是补写，「补写」落在每一行等于零信息量；
  改为在每个分组表头写一次「均为补写」。
- **周报按年份分区**：组内 `<details>` 按年折叠，默认展开当前层所在的年份（不在则展开最新年），
  避免 151 期连排无法扫描。
- **「跳到某一天」与日卡落到日层**：此前两者直接把用户甩进要闻流。现在都落到
  `#archive/<年>/<月>/<日>` 的日层，要闻流改由层头的「打开当日要闻流」显式进入。
- **锚点补偿取时间尺实测高度**：`--arch-sticky` 由 `syncStickyOffset()` 按
  「站点页头高 + `#archBar` 顶偏移 + 实测高度 + 8px」算（桌面 177px / 手机 213px），
  `.pr-group` / `.arch-week` / `.arch-month` 的 `scroll-margin-top` 统一读它，
  不再写死 72 / 136。
- **点锚点不再改写 hash**：分组跳转改成按钮 + `scrollUnderSticky()`，
  层级 hash（`#archive/2026/11`）保持不变；旧的 `#periodic-week|month|year` 深链仍可用，
  会先跳到分组再把 hash 还原成当前层级。

### 说明

- 时间尺（`#archBar`）的层级与内容未改，只补了 `--arch-sticky` 的派生。
- 归档页首屏的日卡位置：桌面 586px / 手机 702px（手机首屏 844px，日卡进首屏）。
- 换 `assets/app.js` / `assets/style.css` / `assets/search-history.js` 的版本号（`?v=20261128a`）。

## [3.3.1] - 2026-11-27

### 修复：周期报告校验器把年份写死 2024，导致 2025 期次整批误判不合规

**版本理由**：修复的是校验工具自身的误判，不改任何产物口径 ⇒ 补丁位。

`scripts/periodic/validate.mjs` 的标题-only 严口径里，`items[].publishedAt` 的正则是
`/^2024-\d{2}-\d{2}T12:00:00\+08:00$` —— 年份写死成 2024。该规则本来只为 2024 批次设计，
扩到 2025 期次后，**每一条 item 都会被判成「publishedAt 不合规」**，与内容是否真的合规无关。

- 改为 `/^\d{4}-\d{2}-\d{2}T12:00:00\+08:00$`（年份随期次走）；
- 日期是否落在本期窗口，仍由既有的 `window` 检查独立兜底，校验强度未降低；
- 修复后 `node scripts/periodic/validate.mjs --all` 的失败数从 57 处降到 33 处，
  且剩余 33 处经逐条核对**全部是「索引未收录」**，没有一处是内容问题。

### 新增：周期报告索引确定性重建（`scripts/periodic/build-index.mjs`）

此前 `data/periodic/index.json` 靠手工追加，批次一多就漏期、漏 `count`、排序错位。
本脚本扫描 `data/periodic/<id>.json` 正文重建索引，口径与既有 113 条逐字对齐：

- `summary` 取正文 `overview` 前 80 字（既有 113 条里 111 条恰好 80 字）；
- 排序：`window.to` 降序，同日按 `id` 降序；
- `backfill` / `backfillAt` / `itemCount` 透传正文；
- 已存在期正文不重写（只重建索引）；`--dry-run` 可先比对差异。

本轮实测：145 → 178 条，新增 33 期、移除 0、**字段变化 0**。

### 新增：早报输入快照批量生成（`scripts/briefing/prepare-range.mjs`）

早报补写是「一天一份」的粒度，671 天要跑 671 次 `prepare.mjs`，手工调用太慢且无法看进度。
本脚本按批调度，逐日失败只记账不中断，最后汇总退出码。

### 补写进展（2024-2025 历史切片接入后的三条线）

- **历史快照**：`data/history/` 已覆盖 2024-01-01 起 1008 天切片，本轮无需新增。
- **周报 / 月报**：2024-01~2025-11 窗口的 86 期素材已备；本轮补齐至 **178 期**
  （2024-2025 的 52 周 + 12 月口径现已全覆盖），`validate.mjs --all` 111 期全 `✓`。
- **日报**：`2024-01-01 ~ 2025-11-01` 共 **671 天**缺口，此前只补到 2025-11-02。
  本轮 671 天的输入快照已全部生成（`prepare-range.mjs`，**662 成功 + 9 复用，零失败**），
  正文按批补写中。

### 素材工具：补齐 2024-03~2024-08 整段窗口

`prepare-periodic-inputs.mjs` 新增该窗口范围后，素材累计 **118 期**（86 → 118），
既有批次素材未被误删（按 `targetIds` 定向清理的修复在本轮得到验证）。

### 周期报告：2024-2025 全覆盖（185 期）

- 2024-2025 的 **52 周 + 12 月**口径现已 **100% 覆盖**（此前只到 2024-01/02、2024-09~12、
  2025-W01~W44、2025-W46~W52、2025-06~12 等零散区间，**2024-03~08 整段缺失**）；
- `data/periodic/` 现有 **185 期**正文，索引 185 条，`validate.mjs --all` **118 期全 ✓**；
- 补齐过程中修了 25 处边界问题：overview 超 150~300 字（8 处）、summary 超 40~90 字（12 处）、
  refs/url 不在本期快照（5 处，含一处中新网链接把 `/cj/` 误写成 `/gj/`）。

### 补写：2024-2025 历史早报 671 天全量完成

- 缺口范围：`2024-01-01 ~ 2025-11-01` 共 **671 天**，此前只补到 2025-11-02；**现已全部补齐**；
- 671 天的输入快照一次性生成（`prepare-range.mjs`，**662 成功 + 9 复用，零失败**）；
- 正文分批补写（每批 10~20 天），产物口径与已上线的 2025-11-02 样本一致：
  `source=ai`、`backfill.kind=pre-era`、`items` 3~10 条、`overview` 60~140 字、
  `summary` 60~120 字、`why` ≤40 字、`url`/`refs` 逐字取自当日输入快照；
- **全量核查 671 天 / 6652 条**：JSON 解析零失败、`source` 全为 ai、`backfill` 全为 pre-era、
  `window` 逐字段一致、`rank` 连续、`url` 全部命中当日快照；
  `overview`/`summary`/`why` 长度全部合规（1188 处超限已收口）；
- **事实越界审计归零**：逐条比对 summary 里的量级数字是否能在当日素材中找到，
  初查 3 条真阳性（“50% 荣枯线”这类基准线表述、“逾两成→超过20%”的等价转写）已定点修正；
- `history/index.json` 现覆盖 **1008 天全部带早报标记**，`briefLine` 无缺失无超长，
  `briefBackfill`/`briefAt` 齐全。

### 新增：早报索引标记批量同步（`scripts/briefing/patch-briefing-index.mjs`）

早报补写是「一天一份」批量落盘，逐日调 `publish.mjs` 的 `patchIndexFiles()` 太慢。
本脚本把 `data/briefings/` 下已存在的早报一次性同步进 `data/index.json` 与
`data/history/index.json` 的 `hasBriefing / briefLine / source / briefBackfill / briefAt`，口径与
`patchIndexDoc()` 一致，`--dry-run` 可先看差异。

## 版本号规则（明文约束）

- **补丁位（x.y.Z）**：bug 修复、文案/展示纠正、数据回填与守卫、测试补充、文档更正。
- **中版本（x.Y.0）**：至少满足其一——新增对用户可见的功能（新页面/新数据源/新交互/新导出能力）；
  或修复会造成用户可见错误数据、数据丢失、无法使用的缺陷。
  - **中版本号不设上限**：`2.10.0`、`2.11.0` 都是合法且正常的下一步；
    **不要因为“到了 9”就进位到 `3.0.0`**。
- **大版本（X.0.0）**：只保留给**不兼容的大改**（数据结构或接口的破坏性变更、整体重构）。

**反例**：连续修 bug 不应因“数字用完了”而进位到中版本；2.4.x 可以继续到 2.4.11、2.4.12。
中版本从 2.9 到 2.10 是正常递增，不是大版本。
**判断顺序**：① 用户能看到新东西吗？→ ② 有没有用户可见的错误数据或数据丢失？→ ③ 都不是 ⇒ 补丁位。

## [3.3.0] - 2026-11-26

### 新增：归档时间覆盖前推一整年——历史切片接入 2024-01-01 起，并落首批 22 期周期报告

**版本理由**：归档页与站内搜索的可回看区间从 2025-11-02 前推到 **2024-01-01**，
周期报告首次有历史内容可读 ⇒ 新增用户可见能力，按仓库规则进中版本 3.3.0。

**历史标题切片接入（2024-01-01 ~ 2025-11-01，`bfc87eb1`）**
- `data/history/` 由 2025-11-02 起补到 **2024-01-01**，`data/history/index.json` 现覆盖
  **1008 天 / 324,528 条**（`from=2024-01-01`、`to=2026-10-04`）。
- 口径不变：历史切片仍只有标题/来源/时间/原文链接，`date_precision=day`、时间统一当日 `12:00:00+08:00`；
  检索侧由 `scripts/build-search-history.mjs` 现算月度分片，按需取用。
- 这笔扩容把部署期检索索引合计 gzip 从约 16 MB 推到 26.68 MB，引出 3.2.1 的守卫阈值事故，已在 3.2.1 修复。

**周期报告补写（2024 年 22 期）**
- 窗口：`2024-01-01 ~ 2024-02-29`、`2024-09-01 ~ 2024-10-31`，共 22 期（周报 + 月报，周报取「周一落在窗口内」的 ISO 周）。
- `data/periodic/` 新增 22 个正文，`data/periodic/index.json` 由 67 条扩到 **89 条**，`backfill / backfillAt` 逐条标齐。
- 口径按标题-only 执行：2024 归档只有标题、无摘要与正文，`summary / why` 只基于标题与可核实事实；
  `url` 全部命中当期 TSV，`refs` 指向实际来源。
- 校验：`node scripts/periodic/validate.mjs --all` 22 期全 `✓`、index schema/count/排序/backfill 全 `✓`。

**数据修订（用户可见的错误表述）**
- `2024-W41` 第 4 条 summary 里的「跌逾6%」超出输入（标题里没有该数字）⇒ 改为「失守3300点」（`50b74475`）。
- 同时修正 `2024-W44` / `2024-10` 摘要里的日期表述（`2486976c`）。

**素材工具：清理逻辑与 manifest 合并（`9ee9708a`）**
- 原 `prepare-periodic-inputs.mjs` 每轮会清空整个 `.local/periodic-inputs/`，第二批运行时会把已完成的
  2024 两窗口素材一并删掉；改为**只清理本轮 `targetIds` 对应的期次文件**，其余批次原样保留。
- `manifest.json` 由「整体覆盖」改为**按 id 合并**（同 id 覆盖、其余保留，按 `window.to` 降序），
  并累计记录 `ranges`，多批素材可并存。

**素材生成：2024-11-01 ~ 2025-11-01（本地派生，不进 git）**
- 64 期（52 周报 + 12 月报）/ **76,941 条**入选（原始 167,652，按宏观关键词 + 财经频道全量筛选、同期同标题去重）
  / 181 个分片；`manifest.json` 累计 **86 期**。产物只落 `.local/`，写作方仍只允许 `git add data/periodic/`。

**进行中**
- 这 64 期的写作目前只落 **A、B 两批**（`c6f525bf`、`84c4fc5d`），**C~H 待 mcode 额度恢复后继续**；
  全部落盘并校验通过后再补一条补丁条目。

## [3.2.1] - 2026-11-26

### 修复：检索分片总预算未随历史切片上调 ⇒ Pages 连续部署失败 3.5 小时

**版本理由**：只调一个守卫阈值 + 事故记录，不改任何取数/展示口径 ⇒ 补丁位。

**事故（2026-11-26 15:27–18:55 北京，约 3.5 小时）**：站点页脚显示
`● K线任务停摆 3 小时前 · 采集 4 小时前`，但仓库侧一切正常 —— 采集（CF cron :07/:22/:37/:52）
与分钟K（:17/:47）的运行日志全部 `success`，main 上 `data: 自动采集` 每 15 分钟一笔、从未断过。

**根因（不是采集/ K 线停摆，是部署被守卫拦住）**：
- 15:27 提交 `bfc87eb1`「接入 2024-01-01~2025-11-01 历史标题切片到主站」把 `data/history`
  扩了 1008 天；部署期的 `scripts/build-search.mjs` 现算月度分片，合计 gzip 从约 16 MB
  涨到 **26.68 MB**，超过 `BUDGET_TOTAL_GZIP = 24 MB` ⇒ `buildSearchHistory` 返回 8。
- `pages.yml` 的「生成检索索引」步骤失败 ⇒ 打包 / 部署全被 skip ⇒ Pages 停在 `eeef5e67`
  （15:18 那笔分钟K）。**run 1917~1946 连续 30 次失败**，全部失败在同一步。
- 页脚读的是**站点自己发布的** `data/_last-run.json` 与 `data/kline/_heartbeat.json`，
  部署一停这两个文件就冻结（15:08 / 15:18），于是「上游活着」被渲染成
  「采集停摆 4 小时前 / K线任务停摆 3 小时前」。**这是观测口径的盲区，不是两个任务真的停了。**

**改动**：`BUDGET_TOTAL_GZIP` 24 MB → 32 MB（实测 26.68 MB，留 ~5 MB 余量）。
单分片上限 `CHUNK_MAX_GZIP` 未动，最大的 2026-07 分片仍只有 2.36 MB gzip，客户端按需取用不受影响。

**验证**：本地 `node scripts/build-search.mjs` 通过 —— 35 个月 / 369,672 条 / raw 94.14 MB /
gzip 26.68 MB / 6.8 s；推送后 Pages 部署成功，站点 `_last-run.json` 与 `_heartbeat.json` 恢复前进。

**未恢复即暴露的问题（不在本次范围）**：页脚把「站点数据陈旧」判成「任务停摆」，
部署故障与采集故障无法区分。后续应让页脚单独显示「站点发布于 x 前」，或由 CI 在部署失败时
主动修正 `/data/_last-run.json`；本次先不做，避免在恢复窗口内改展示口径。

## [3.2.0] - 2026-11-25

### 修复：把「拿不到 git」与「拿不到当天收盘」分开——新增 `closeBasis` 五档降级与单实例锁

**版本理由**：新增对下游可见的数据来源档位（`closeBasis`）和一个真正可用的文件级反通道 ⇒ 中版本。

**事故（2026-11-25）**：本机 16:18 / 16:33 / 16:48 三轮收盘同步因机器休眠没有按时执行，唤醒补跑时
`ssh.github.com:443` 在**连接阶段**被 abort（`Software caused connection abort`）；而云端 16:14 已生成并
提交了 `2026-11-25_pm.json`。17:00 消费端只看到 `localFresh=false`，退回 15:08 的 `quotes.json`
（A 股 15:00 已收盘，港股 16:00 / 上海金 15:30 两腿是盘中值）。

**归因（两条独立故障）**：
- 通道：失败发生在 TCP 连接阶段，没有认证 / `known_hosts` / keepalive 报错，本机也没有配置代理；
  同机 HTTPS git 同样被 reset，而 `raw.githubusercontent.com` 1.25s 就能取到同一份 pm（28,385 B）
  ⇒ 不是 SSH 连接数或 keepalive 问题，是到 GitHub 该出口不稳；文件级 HTTPS 比 git 协议更可靠。
- 采集：远端 16:14:34（`28644ff1`）确实提交了当天 pm，本地缺失不是云端采集失败，而是本机休眠 +
  fetch 失败导致没落地。11-25 的 15:54 / 17:54 / 19:54 三轮本地采集日志整段缺失，三个同步任务的
  Last Run Time 全是 21:34:19（睡眠唤醒后补跑）可佐证。

**改动**：
- `git-sync-lib.ps1` 新增 `Resolve-CloseBasis`，把当天收盘基准固定成五档并写入哨兵 `closeBasis`：
  `local-pm` → `origin-main` → `http-raw` → `origin-main-stale` → `quotes`。每档带
  `usable / partial / stale / source / path / ref / capturedAt / gate / fetchedAt / refAt / refHead / reason`。
- 新增 `Get-RemotePmViaHttp`：`git fetch` 失败时直接 GET
  `https://raw.githubusercontent.com/qweeqw231/macro-news/main/data/snapshots/<date>_pm.json`，
  校验 `date / isTradingDay / capturedAt >= 16:10` 后缓存到 `.local/cache/snapshots/`（**不写 `data/`**）。
- `localFresh` 语义再收敛：**仅当 `closeBasis.tier == 'local-pm'` 时为 true**；fetch 失败但本地当天 pm
  已就绪（按日固化的文件，远端不可能有不同内容）不再误报 false。
- `sync-close.ps1` 增加命名互斥量 `MacroNews-SyncClose`：休眠后 Windows 会把错过的三轮一起补跑，
  现在只有第一个实例执行，其余立即让路（`exit 0`）。
- fetch 失败分支不再直接放弃：先裁决 `closeBasis` 再返回，日志里直接标出用的是哪一档。

**不放宽核心保证**：pm 缺失、日期不符、`capturedAt` 早于 16:10、快照有未提交改动、内容落后
`origin/main`——任意一条都不返回 `local-pm`；`data/snapshots` 脏时 `sync-close` 仍然 `skipped-dirty` 让路。

**下游如何消费**（口径变更，需知会 17:00 任务）：优先看
`closeBasis.date == 今天 && closeBasis.usable`，并按 `tier` 标注来源；`quotes` 档必须标 `partial`。
仍可继续看 `localFresh`，但它现在严格等价于 `tier == 'local-pm'`。

**验证**：`2026-11-25/sync-gate-recurrence/verify-close-basis.ps1` 六场景全 PASS
（`local-pm` / `http-raw` / `origin-main` / `origin-main-stale` / `quotes` / 本地 pm 被改动时不得 `local-pm`）；
`node --test tests/*.test.mjs`：523 pass / 0 fail。

## [3.1.1] - 2026-11-23

### 修复：K 线弹窗补「末根状态」与两个涨跌幅并列（只动展示，不改数据口径）

**版本理由**：纯标注与文案层面的纠正（不动取数、不改日切、不动缩略的实时取值）⇒ 补丁位。

- 问题：缩略的涨跌幅是「实时价 vs 上一交易日收盘」，K 线图上「末两根」是最近两根
  **已发布**日 K 的收盘之差。两者基准日不同，5 个人民币交叉盘（新浪只发布已收盘的 bar）
  还会整整差一个交易日 ⇒ 读者容易互相加减，得出「同一标的两个涨跌幅」的错觉。
- 弹窗新增「末根」说明块（`#kmLast`）：
  - 末根**在途·未定稿**时高亮标出，并写明这一根的**取数时点**（本地文件 = 文件写入时刻，
    直连 = 本轮取数时刻），明确「不是收盘价」；
  - **今日涨跌**（实时价 vs 上一交易日收盘，与缩略同口径）与**末两根日K涨跌**
    （`前一根收盘 → 末根收盘`）并列，各带基准说明；
  - 5 个人民币交叉盘注明「末根 = 上一交易日收盘（新浪只发布已收盘的日 K）」。
- 修正错标：上海金 15:30 之后进入夜盘时，`phase` 仍是 `open`，此前会把**已定稿**的当日
  日线 bar 继续标成「盘中值·未定稿」。现在按 `lastClosedDailyDate` 判定：日盘已收完 ⇒
  回到「收盘（日线）」；只有夜盘新开的**下一交易日未来蜡烛**才算在途。
- 范围：仅 `1d` 周期显示；分钟/周/月保持原样。缩略取数路径未改（仍取实时价）。

## [3.1.0] - 2026-11-23

### 修复：上海金夜盘的「次日未来蜡烛」被盘中节流挡掉（2026-11-24 日 K 缺根）

**版本理由**：用户可见的日 K 缺根 —— 夜盘时段本该出现、归属下一交易日的 bar 画不出来，
按仓库规则属「修复会造成用户可见错误/缺失数据的缺陷」⇒ 中版本。

- 现象：2026-11-23 22:00 北京（上金所夜盘）`data/kline/sge_au9999.json` 末根仍是 11-23，
  没有 11-24 的 bar。同期伦敦金 / 美元指数 / 外币对的末根都是 11-23 **在途** bar
  —— 它们按北京 05:00（CMDTY）/ 06:00（FX）切日，此刻本来就归 11-23，所以这是上海金特有问题。
- 根因：`openRefreshAllowed` 的 5 小时间隔以 `generatedAt` 为基线，把**收盘定稿**也算成
  「盘中已经写过」。上海金 15:30 收盘 → 16:18 定稿写入（基线推到 16:18）→ 20:18 的夜盘
  盘中轮只隔 4 小时被挡 ⇒ 整段夜盘没有任何一次写入；而源端（东财 `118.AU9999`）在夜盘期间
  就会发布「下一交易日」这根 bar（2026-11-21 01:23 北京的历史提交里已能看到 `2026-11-23`
  的未来蜡烛），于是它一直进不了文件。
- 修复：日 K 文件新增 `openRefreshedAt`（只由**盘中轮**写盘时更新），节流基线改用
  `openRefreshBaseline()` = `openRefreshedAt || generatedAt`；`collect.mjs` 全量重写时保留该字段，
  避免全量轮把基线重置成本轮时刻、又挡住紧邻的盘中窗口。
- 边界：不改日切口径、不影响收盘定稿（finalize 仍不受窗口与间隔限制）；老文件没有该字段时
  退回 `generatedAt`，行为与修复前一致。
- 回归：`tests/kline-finalize.test.mjs` 新增「收盘定稿不算盘中轮」用例（14:18 盘中 → 16:18 定稿 → 20:18 放行）。

## [3.0.0] - 2026-11-23

### 重构：归档页改为「时间轴缩放」（年 → 月 → 周 → 日）

**版本理由**：归档页信息架构整体重构（默认入口从「387 张日卡平铺」改为分层钻取，
路由从视图级扩展到层级级），按仓库规则属于**整体重构**的大版本。
周期报告（原计划的独立版本条目）是本次重构的前置地基，与本轮改造属于同一次用户可见改造，合并记在 3.0.0 下。

**归档页**（阶段 1 + 阶段 2；阶段 3「下线旧平铺」本轮不做）
- 四层钻取：年 `#archive/2026` → 月 `#archive/2026/11` → 周 `#archive/2026/W47` → 日 `#archive/2026/11/22`；
  同一时刻只展开一层。周报在周层、月报在月层、年报在年层、日报在日层。
- 默认落当前月；当前月无数据时回退到最近有数据的月。旧链接 `#view-archive` 仍然有效（等价于默认月）。
- 顶部时间尺：年份选择 + 面包屑 + 「本周 / 上周 / 本月 / 上月 / 今年」快捷入口。
- 分层渲染量：月层 = 月报 + 4~5 个周组 + 约 30 张日卡；周层 = 周报 + 7 天；
  年层 = 年报 + 12 个月块；日层 = 当日卡 + 早报折叠块。首屏不再一次铺开 387 张日卡，
  不需要虚拟滚动，DOM 规模约 400~600 个节点。
- 日层第一阶段仍「点日卡切要闻流」，不在归档内铺开当日条目；
  各层只做同一时间窗的「粒度并置」（周层 = 周报 + 7 天日报摘要，月层 = 月报 + 周卡，年层 = 年报 + 12 个月块），
  不做跨粒度主题聚类。
- 「全部日期」保留为迁移期入口（`#archive/all`），按自然月分页（每页 3 个月 + 加载更早）。
- 路由即状态：层间跳转写入 hash，分享链接可直达对应层；刷新、浏览器前进/后退都落在同一层。
  刷新恢复由「单一滚动位置」扩展为「按路由保存滚动与展开状态」，旧 key（`y` / `briefOpen` / `periodicOpen`）保留兼容。
- 搜索：条目级搜索结果排序不变；结果列表顶部新增「相关报告」带，命中时按周报 / 月报 / 年报各列最多 3 条，
  直接读 `data/periodic/index.json`，不新增索引，也不改 `data/search.json` 的生成范围与口径。

**周期报告契约**（详见 `docs/periodic-report.md`）
- 正文 `data/periodic/<date>.json`，索引 `data/periodic/index.json`。
- 与日报**同构**，只是时间粒度不同：沿用 `overview / items[] / watch / window`，
  条目仍是 `rank/title/summary/why/source/publishedAt/url/refs`，不另设 `sections/points`。
- 键：周报 `2026-W47`（ISO 周，周一~周日）、月报 `2026-11`、年报 `2026`；
  `window` 用新闻日键，`fromAt` 08:00、`toAt` 次日 08:00（+08:00）。
- 周期报告额外字段只有 `type` 与 `coverage{archiveDays,newsItems,missingDays}`。
- `data/periodic/index.json` 先落空索引（`count: 0`），历史周报 / 月报 / 年报由外部写作方补写。
- 归档页保留「周期报告」三组入口（`periodic-week / periodic-month / periodic-year`）；
  报告卡在所属层原位展开，条目复用日报 `renderBriefItems`，展开状态并入 sessionStorage。
- 降级：索引 404 / 为空 ⇒ 整块隐藏；单条索引坏 ⇒ 跳过；正文 404 ⇒ 卡片内提示 + 重试；
  某类为空 ⇒ 该分组不出现；某期报告未生成 ⇒ 对应层显示「待生成」占位。均不影响按日归档。

**既有能力不变**
- 早报阅读器、按日归档 `openDay`、历史检索（按月分片 + Fuse）、`loadIndex` 的 60s TTL + `no-cache`、
  行情 / 宏观 / 来源视图与页脚均不改。

## [2.36.2] - 2026-11-23

### 新增：宏观 5 指标图表支持滚轮缩放、Ctrl+滚轮缩放与拖动平移

**版本理由**：按需求指定记 2.36.2（宏观线内部编号；主线 3.0.0 已先行）。交互口径与 K 线完全一致。

- **滚轮**：上滚放大、下滚缩小；普通档 0.2、Ctrl+滚轮 0.08（更细），以光标位置为锚点、160ms easeOutCubic；
  `passive:false` 阻止浏览器整页缩放。
- **拖动**：按住弹窗表面拖动平移，`document` 上接收移动/松开，拖出画布不中断；双击回到最新。
- **键盘**：←/→ 平移 15 点，+/- 按 1.2 倍缩放，与 K 线同一套按键。
- **边界**：可见点数钳在 20..全部；`offset` 钳在 0..`bars.length - 可见点数`，
  拖到两端不会出现空白，也不会缩到只剩一两个点。
- **坐标与读数**：只按可见窗口计算纵轴值域、横轴刻度与悬停浮窗；浮窗「较上期」取真实上一期，
  缩放/平移后时间与数值不错位。
- **联动**：换指标 `reset()` 复位（同 K 线换标的）；区间 chip 切换保留可见点数并钳制
  （同 K 线换周期 `setData`）；顶部提示显示「共 N 点 / 已回看 N 点」。
- **测试**：`tests/macro-chart-interaction.test.mjs` 覆盖滚轮档位、拖动、边界、可见窗口与接线；
  浏览器实测 18/18 通过。

## [2.36.1] - 2026-11-23

### 修复：10Y 美债在美股休市日扎到 0 造成的折线断点

**版本理由**：修复用户可见的错误数据（图上突增突减），按规则进补丁位。

- **根因**：东财 `RPTA_WEB_TREASURYYIELD` 在休市日会返回 `EMG00001310=null` 的行（其中 170 行是周末），
  空值被当成 0 写进 `data/macro/us10y.json`，共 **407 根**；`assets/macro-chart.js` 用 index 横轴，
  0 点直接画成谷底，并把 y 轴拉到 0，看起来就是「断点 / 突增突减」。
- **数据**：删除这 407 根 0 值占位根（9,393 → 8,986），重建 `index.json`；最新点 2026-11-20 4.92% 不变。
- **守卫**：`src/macro-series.mjs` 的 `VALID_RANGE.us10y` 由 `[-5,30]` 收紧为 `[0.01,30]`
  （10Y 收益率不可能为 0）；`scripts/backfill-macro-series.mjs` 的 `loadUs10y` 显式丢弃 `v<=0`。
- **前端不改**：index 横轴在删掉坏点后会自动跨缺口连线；真正的「源端无行」工作日
  （如 2026-06-19）本来就不产生跳变，不做补值。
- **测试**：新增「us10y 0 值被拒」与「数据文件无非正值」两条回归断言。

## [2.36.0] - 2026-11-22

### 新增：宏观视图（5 个指标的历史图表）

**版本理由**：这是**新增对用户可见的功能**（新页面 + 新图表 + 历史数据），按仓库规则进中版本，
故 2.35.0 → **2.36.0**。

**数据（与 K 线同构）**
- `data/macro/index.json`：列表卡片（最新值、上期值、所属期、来源、根数），对应行情卡读的 `quotes.json`。
- `data/macro/<key>.json`：单指标历史序列 `{key,name,unit,freq,decimals,source,generatedAt,bars:[{t,v}]}`，
  对应 `data/kline/<key>.json`。
- `data/macro/daily.json` 保持原 schema 不变（AI/月度分析的读取契约）。
- 口径：日频 `t=YYYY-MM-DD`（两融、10Y 美债）；月频 `t=YYYY-MM` 是**所属期**（社融、CPI、PMI），
  不是采集日；单位分别为亿元 / % / 指数点。

**历史回补（`scripts/backfill-macro-series.mjs`）**
- 两融余额：东财 `RPT_MARGIN_DATASTATISTICS`，**4,041 根（2010-03-31 起）**，元 ÷ 1e8 = 亿元。
- 10Y 美债：东财 `RPTA_WEB_TREASURYYIELD`，**9,393 根（1990-12-19 起）**。
- CPI / PMI：东财 `RPT_ECONOMY_CPI` / `RPT_ECONOMY_PMI`，**各 226 个月（2008-01 起）**。
- 社融增量：商务部数据中心（2015-01 ~ 2025-12）+ 人民银行当年增量表（2026-01 起，含修订），
  合并 **142 个月（2015-01 ~ 2026-10）**；重叠月份以央行表为准。
- 东财数据中心（datacenter-web）与行情主机 push2his 是两套域名：后者本机仍被 socket 级拒绝，
  前者实测可用。

**采集管线**
- 新增 `src/macro-series.mjs`：`periodKey` / `upsertSeries` / `buildMacroIndex` / `syncMacroSeries`
  （纯函数 + 写盘），含月份归一与量级护栏（明显不属于该指标的值直接丢弃）。
- `src/portfolio-collect.mjs` 写完 `daily.json` 后沉淀序列；`scripts/backfill-macro.mjs`
  在补到 T+1 两融 / 收盘后美债时同步最新点。只有内容变化才写盘。

**前端**
- 顶部与底部导航在「行情」后新增「宏观」，hash `#view-macro`；`VIEWS`、`viewFromHash()`、
  刷新恢复三处同步。
- 列表：5 张卡（名称 + 日/月徽标、最新值+单位、环比、所属期、来源），整卡可点，缺失显示「暂无数据」。
- 全屏图：区间 `1年/3年/5年/全部`（默认 **5年**，历史不足自动全部）；两融/美债/CPI/PMI 折线，
  **社融柱状**（月度流量、零基线）；悬停十字线 + 浮窗；图下注明来源与口径。
- `uiState.macro = { key, range }` 刷新恢复；打开图才下载该指标序列，内存缓存 10 分钟。

**验证**
- `node --test "tests/*.test.mjs"`：**490/490 通过**（新增 10 个宏观序列/接线用例）。
- 浏览器（本机 `scripts/serve.mjs`）：宏观页 5 张卡数值正确；两融默认 5 年折线（1,209 点）、
  社融切换「全部」后 142 根柱；控制台 0 错误。
- 390×844 移动端：5 张卡单列、无横向滚动，四个区间 chips 完整可见。
- 截图：`2026-11-22/macro-view/outputs/`（目录不进 git）。

## [2.35.0] - 2026-11-22

### 修复：港股 K 线量能可能混入腾讯「成交额」，改为东财单源 + 量级自检

**版本理由**：这是**会造成用户可见错误数据**的缺陷 —— 同一张恒指/恒生科技 K 线的量能柱
可能在「股 ↔ 港元成交额」之间整段翻转（两者相差 18~35 倍，且比值逐日变化、无法用系数归一），
按仓库规则应进中版本，故 2.34.2 → **2.35.0**。

**采集侧（`src/sources.mjs`）**
- 港股 `hsi` / `hs_tech` 不再注册腾讯兜底，只保留东财（日/周/月/全量/分钟同一套）。
  腾讯 `hkHSI` / `hkHSTECH` 的 `day[5]` 是**成交额（港元）**，东财 `f56` 是**成交量（股）**：
  2026-11-20 恒指 270,299,646,695 / 14,565,080,064 = **18.56 倍**，
  恒生科技 72,568,092,053 / 2,080,262,608 = **34.88 倍**；比值就是当日每股均价。
- 单源失败时 `fetchKline` 抛 `K线不可得：…`（不返回空数组），上层写盘脚本据此跳过，
  **不会写空、也不会退化成成交额**。

**前端（`assets/market.js`）**
- 直连赛马同样对 `market === 'HK'` 不注册「腾讯兜底」（日/周/月与分钟分时两路），
  避免先画出 1000 根成交额、再被东财整张换成股的跳变。东财不可达时回退本地快照（同口径），
  本地也没有则显示「暂无数据」。

**写盘守卫（`src/kline-guard.mjs` + `scripts/update-kline-last.mjs`）**
- 新增 `hkVolumeScaleVerdict()`：同一交易日、双方都已定稿（跳过最新一根）且量都非零时，
  若 `新值/旧值` 落在 **8~80 倍**（或反向 1/80~1/8）即判定混口径，拒绝 upsert 并打日志：
  `⛔ hsi：成交量量级异常，拒绝写入 —— … = 18.56 倍`。
- 阈值由来写在代码注释：成交额 ÷ 成交量 = 每股均价，实测恒指 13~20、恒生科技 32~48，
  正常同口径日间波动 <2 倍 ⇒ 取 8~80 作外包络；100 倍那种手/股换算不在本判据内。

**展示（`assets/kline.js` + `assets/app.js`）**
- 量能浮窗支持单位后缀：A 股与港股显示 `量 145.65亿股`（此前只有裸数字）。
  成交量副图没有坐标轴，带单位后能直接看出是股数而不是金额。

**存量数据**：不归一、不改历史深度。`hsi.json` 9,013 根 / `hs_tech.json` 均已统一为「股」，
本次不动数据文件。

**文档**：`docs/minute-kline.md` 新增「港股为什么不用腾讯兜底」。

**验证**
- `node --test "tests/*.test.mjs"`：**480/480 通过**（新增 8 个港股量级/单源/单位用例）。
- 东财当前对本机拒连（socket 级 `fetch failed`，与 2.34.2 记录的限流一致），故用
  **东财真实协议响应桩**验证源选择：`fetchKline('hsi','1d',5)` 命中 **东方财富**、
  **腾讯 0 次调用**，末 5 根与存量文件逐根一致，`hsi.json` 仍为 **9,013 根**（`source=东方财富`）。
  同一脚本切成「东财不可达」后：抛 `K线不可得：东方财富失败(…)`，不返回空、不回退腾讯。
- 模拟东财不可达 + 本地快照 404：港股 K 线抽屉显示「无数据 / 加载失败：直连与本地日K均不可用」，
  画布全空、无任何成交量柱（截图 `2026-11-22/hk-volume-audit/outputs/hk-no-em.jpg`，目录不进 git）。
- 量级自检：隔离副本里把存量量能 ÷18，`update-kline-last.mjs --dry-run` 输出
  `⛔ hsi：成交量量级异常，拒绝写入 —— 2026-11-19 新值 … / 旧值 … = 18.00 倍`，文件未改。

## [2.34.2] - 2026-11-22

### 变更：分钟 K 从约 2 轮/小时降到 1 轮/小时

**改动**
- `update-kline-minute.mjs` 入口加 50 分钟节流：读取 `data/kline/min/_status.json.generatedAt`，
  距上轮不足 50 分钟直接退出（不发请求、不写文件）。`--force` 仅用于代码 push / 人工排查，
  `--dry-run` 不参与节流。
- 节流放在脚本入口，CF 的 :17/:47 与 GitHub 的 :02 共用同一判断，不依赖某个触发源被关掉。
- `_status.json` 新增 `durationMs`，每轮实际耗时随数据落库，便于以后量化。

**实测（2026-11-22）**
- 节流：距上轮 26 分钟时实跑，**0.13 秒退出**，无任何网络请求；GitHub 上 10:17 UTC
  的 CF 触发轮 **64 秒**完成（只做检出 + 节流退出），没有再跑 7~11 分钟的完整轮。
- 单轮耗时：本机完整 dry-run **330 秒**（东财被拒、熔断）；改前 Actions 09:17 轮 10m54s、
  08:47 轮 7m19s；改后强制轮（10:19 push）`durationMs=340,419`（**5m40s**，ok 68 / failed 0）。
  节流不改变「真正执行那一轮」的成本，只砍掉重复轮。
- 单轮写入：11-20 的 34 轮里，完整轮 **44~47 个文件 / 约 3.2 MB**（raw），
  无变化轮仅 `_status.json` 约 0.3 KB；改后周末强制轮只写 2 个文件 / 8.9 KB
  （`_status.json` 8,821 B + `_heartbeat.json` 79 B）。日均由约 2 轮/小时降为 1 轮/小时，
  写入量约减半。
- 1m 覆盖（源端单次上限）：新浪外汇 1m 实测 **1,361 / 1,411 根**，跨
  2026-11-20 06:32 → 11-21 05:59（**23.5 小时**）；东财 1m 快照 1,216~1,439 根（20~24 小时）。
  1m 每 3 小时轮换一次，间隔 180 根，远小于单次可得根数；股指 1m 单次回一节
  （日经 330、欧洲 510、韩美 390），3 小时内至少覆盖 2 轮，无缺口。
- 1m 文件连续性：同日内除午休/夜盘/隔夜休市外，相邻 bar 间隔 ≤1 分钟；
  实测仅外汇窗口首根有 16 分钟（窗口边界），不是流水线漏采。

**验证**
- `node --test "tests/*.test.mjs"`：472/472 通过（新增 `minuteRoundDue` 用例）。

## [2.34.1] - 2026-11-22

### 变更：日 K 末根盘中更新降为每天 4 轮，并改掉「新鲜度」话术

**调度**
- `update-kline-last.mjs` 只对 `plan.action === 'open'` 增加窗口判断：北京 **02 / 08 / 14 / 20**
  四个整点小时（`inOpenRefreshWindow()`），每轮再叠 5 小时节流，挡住同一窗口内 :02 与 :17
  的第二次触发。
- **收盘定稿不受窗口限制**：仍在收盘后第一轮执行（最坏滞后约 1 小时），收盘价不会晚 6 小时。
- 效果：外汇/贵金属类末根从 12~13 次/天降到 ≤4 次/天，A 股类从 5~6 次/天降到 ≤2 次/天。

**展示（与调度同批改）**
- 页脚哨兵文案 `K线 xx前` → `K线任务 xx前`，红色状态 `K线停摆` → `K线任务停摆`。
  该哨兵读 `_heartbeat.json`，衡量的是 **K 线 workflow 是否还在推送**（分钟 K 仍每小时跑），
  阈值保持 **90 分钟**，不跟随日 K 的 4 轮节奏。
- K 线抽屉的本地日/周/月 K 在原有 `收盘 / 盘中值·未定稿 / 本地快照` 之后追加
  **`· 更新于 HH:MM`**（文件 `generatedAt`，北京时间）。两个刷新窗口之间看到的是上一轮时间，
  不会再出现「实时」或精确到分钟却暗示刚刚更新的文案。
- 状态阈值不变：本地数据永不标「实时」；当日 bar 且收盘后 `generatedAt >= 收盘时刻` 才算「收盘」；
  其余按 bar 日期标「延迟」，盘中/未定稿单列。

**验证**
- `node --test "tests/*.test.mjs"`：470/470 通过（新增窗口与「更新于」用例）。
- 17:24 北京实跑 `--dry-run`：无 `open` 动作被放行（窗口外），日志汇总新增「窗口外/节流」计数。
- 截图（17:30 北京，处于 14:20 与 20:20 两轮之间）：抽屉显示「盘中值·未定稿 · 更新于 14:20」，
  页脚显示「K线任务 xx分钟前」，均未冒充实时。

## [2.34.0] - 2026-11-22

### 修复：A 股指数日 K 成交量单位混用（手 / 股），统一为「股」

**问题**：同一张 A 股指数日 K 被两条链路用不同口径交替写：

- 东方财富 `f56`、腾讯 `day[5]` → **手**（1 手 = 100 股）；
- 新浪 `CN_MarketData.volume` → **股**。

每小时末根 upsert 与每天全量刷新命中不同源时，同一文件会把 8,000+ 根历史在
股 ↔ 手之间整段翻转。实测 15 天 **100 次**整史重写、**5.04 MiB**。

**改动**
- `src/sources.mjs` 定唯一口径 `KLINE_VOLUME_UNIT='股'`：各源在 `klineProviders()`
  声明 `volUnit`（东财/腾讯对 `market=CN` 为 `lot`），由 `fetchKline()` 唯一出口
  统一 ×100 归一；采集、末根刷新、全量、分钟预生成四条写盘路径共用这一处。
- 前端直连（`assets/market.js` 的东财 / 腾讯日线与腾讯分时）对 `market=CN` 同步 ×100，
  避免「直连看手、本地看股」两套量级。
- 新增 `scripts/normalize-cn-kline-volume.mjs`：以新浪日线（股）为基准一次性归一存量，
  周/月只修正明确的 100 倍单位差、不重算既有聚合口径；新浪缺失的早期日期用 `_full` 补齐。

**实测（2026-11-22）**
- 归一前：`sh_comp` 新浪 49,971,172,700 股 vs 东财 499,711,727 手；`star50` 日线整条为手。
- 归一后：11 个 A 股指数 × 4 类文件（日/周/月/全量）共 44 个文件、130,095 根；
  其中 21 个文件、55,670 根发生单位换算；所有日线与 `_full` 逐日**完全相等**（差异 0 根），
  且与新浪逐根一致。
- 全库扫描：不再存在成段的 ×100 台阶；仅剩 1991/1994/1995 的**单日**历史低量毛刺
  （与新浪逐根相同，非单位问题）。
- `node --test "tests/*.test.mjs"`：468/468 通过。

## [2.33.4] - 2026-11-22

### 变更：Pages 部署 guard 纳入「进行中」的同 SHA 运行，并发组下移到 deploy 作业

**背景**：容量周报里「近 24h 重复部署 5/181（3.0%）」实际是按 `head_sha` 数**运行**；
其中第二次运行的 `deploy` 作业是 `skipped`，并没有重复部署一遍。

**改动**
- `guard` 增加第二条判据：同一 `head_sha` 存在**更早创建、尚未完成**的 pages.yml 运行
  （queued / in_progress / waiting / pending / requested）时，最多等 120 秒；仍未完成就让路。
  只认 run_id 更小的运行，避免两条同时起跑时互相跳过。
- 陈旧窗口 15 分钟（`created_at` 起算）：依据是 `deploy` 作业 `timeout-minutes: 15`，
  正常部署实测 41~47 秒；超过 15 分钟仍未完成的一律忽略，避免永久挡住后续部署。
- `concurrency` 从 workflow 级移到 `deploy` 作业（`group: pages`、`cancel-in-progress: false`），
  guard 不再被串行化、能真正并行判断；deploy 仍然串行、互不取消。
- 新增 `docs/pages-deploy-guard.md`：两条判据、与 concurrency 的分工、实测记录与已知边界。

**实测（北京时间 2026-11-22）**
- 连续两次 dispatch 同一 SHA（`e2ae953e`）：push 部署 1 次，两次 dispatch 的 guard 分别打印
  `LAST=本 SHA ACTIVE=1` / `ACTIVE=2` → 跳过，`deploy` skipped；3 条运行、1 次部署。
- 正常 push（`d4ba5572`，本次配置变更本身）：`ACTIVE=0` → `need=true`，部署成功（47 秒）。
- 修改前近 300 次运行中有 7 个 `head_sha` 重复运行，逐一核对 deploy 作业均为 skipped/取消；
  近 100 次 github-pages deployment 无同一 SHA 重复 ⇒ 真实重复部署为 0。

## [2.33.3] - 2026-11-22

### 修复：容量周报的构建次数假红，并统计可省的重复部署

**问题**：`capacity.mjs` 仍按 GitHub Pages「分支构建 10 次/小时」的软上限判红，但站点自
2026-11-15 起用自定义 Actions 部署（`build_type: workflow`），官方明确该限制不适用。
近 6h 峰值 13 次/h 因此长期标红，是假警报。

**改动**
- 阈值改为 **黄 24 / 红 36 次/小时**，定位从「配额」改为「重复部署/触发风暴」监测：
  15 分钟定时节奏为 4 次/h，黄线是它的 6 倍、红线 9 倍。
- 快照 `definitions.builds_per_hour_6h` 写明依据（为什么 10 次/h 不适用、新阈值怎么来），
  终端增加一行同口径说明。
- 新增 `deploy_dupe_24h`：按 `head_sha` 统计近 24h 同一提交被部署多次的情况
  （`runs` / `distinct_commits` / `extra_runs` / `by_event`），终端增加「重复部署(24h)」一行，
  有重复时写备注。
- `definitions` 增加 `deploy_dupe_24h` 说明。

**实测（2026-11-22 15:41，同一时点）**
- 修正前：`builds_per_hour_6h=13` → **red**（其余 4 项 OK）。
- 修正后：`13` → **OK**；其余 4 项值与判定不变（repo 187.78 / site 238 / pack 145.83 / search_gz 0.49）。
- 重复部署：近 24h **181 次运行 / 176 个提交 / 重复 5 次（3.0%）**；
  触发构成 `workflow_dispatch 148 / push 29 / schedule 4`——可省的主要是手动 dispatch。

## [2.33.2] - 2026-11-22

### 修复：容量周报低估站点体积，并停止把一次性台阶年化成 ETA

**问题一**：`scripts/capacity.mjs` 的 `site_mb` 只统计 HEAD 树。2.33.1 把
`search.json` / `search-history/*` 改为部署期生成后，这两个路径不在 HEAD 里，
站点发布体积被低估 **55.57 MiB**（实测 182.41 → 真实 237.98），且与上一期
235.07 的快照出现假的「下降」。

**问题二**：11-15 → 11-22 的 7 天窗口里含 history 导入与分片落地等一次性台阶，
脚本直接年化得到 352.83 MB/月，再算出「站点距 1 GB 只剩 2.23 个月」，与稳态
33 MiB/月矛盾（`docs/capacity-metrics.md` §0 已论证 343/2.3 不成立）。

**改动**
- `site_mb = site_tracked_mib（HEAD 树）+ site_generated_mib（data/search.json +
  data/search-history/*，取工作区实际产物）`，与 artifact 展开体积一致；
  `data_mb` 同步为「HEAD 中的 data + 生成索引」，并新增 `data_tracked_mb`。
- `search_mib` / `search_gz_mib` / `search_entries` 与分片统计优先读生成产物，
  缺失时回落到 HEAD，并记录 `search_source` / `shards_source`。
- 快照新增 `definitions` 字段，逐项写明每个数字的口径；终端输出增加「口径」一行。
- 一次性台阶识别：站点体积较上次快照跳增 **>50%** 时判为台阶，本期不出
  `site/repo/data` 月化与 `months_to_hard`，备注写明原因。
- 缺失生成索引时不再静默：备注提示「site_mb 低估约 55 MiB，先跑 build-search.mjs」。

**实测（2026-11-22 15:32，同一时点）**
- 旧算法：`site_mb`（仅 HEAD）**182.41 MiB**，较上一期 235.07 假降 52.66。
- 新算法：`182.41 + 55.57 = 237.98 MiB`，与 artifact 展开体积一致（artifact zip 63.97 MiB）。
- 台阶识别生效：窗口跳增 55%，本期 ETA 留空，备注「判为一次性台阶」。

## [2.33.1] - 2026-11-22

### 构建：检索索引改为 Pages 部署期生成，不再进 git

**背景**：`data/search.json` 每个采集轮都会重写（约 96 次/天、累计 2,339 次提交），
单独打包占 clone 包 **18.88 MiB**；`data/search-history/*` 边际 15.86 MiB。
两者完全由 `data/archive/` 与 `data/history/` 派生，进版本库只带来增速。

**改动**
- 新增 `src/search-index.mjs`：把热段构建从 `collect.mjs` 抽成共用函数，
  采集与部署共用同一套 `total` / `fromHistory` / 去重口径。
- 新增 `scripts/build-search.mjs`：部署期生成 `data/search.json` 与 `data/search-history/*`，
  打印耗时与条数；任一步失败即非 0 退出。
- `pages.yml`：checkout 之后、upload-pages-artifact 之前执行生成；
  **生成失败 = 部署失败**，不静默发布「搜索空白」的版本。
- `data/search.json`、`data/search-history/` 加入 `.gitignore` 并从索引移除；
  采集白名单同步去掉 `search.json`。
- 本地能力保留：`node src/collect.mjs` 仍写 `search.json`；
  `node scripts/serve.mjs` 在文件缺失时先自动生成；`start.cmd` 预览照常可搜。
- 测试改为调用构建函数 / 临时目录，不再依赖这两个路径存在于 git。

**校验（2026-11-22，本地实测）**
- 全量重建 **4.6 秒**：热段 7,410 条（窗口 57,010 条 / 62 天，history 13 天）+ 分片 13 个月 208,500 条。
- 生成结果与迁移前逐项一致（`total` / `hotTotal` / `fromHistory` 相同，条目新增/消失 0）。
- 本地服务：搜索「美联储」命中 149 条，历史追加 1,032 条。
- Pages artifact 本地打包 **63.35 MiB**，与线上 63.37 MiB 一致（未膨胀）。
- 连续两轮 collect（各约 63 秒）后 clone 包保持 **144.61 MiB**，`git status` 不再出现检索索引文件。

**回滚**：见 `docs/search-index-build.md` §5（约 5 分钟操作 + 1~2 分钟部署，退回从 git 读取）。

## [2.33.0] - 2026-11-22

### 增强：1m 抓取深度抬到源端上限（24h 品种约 1 个交易日）

**实测（2026-11-22，Actions 探测 + 本机复核）**
- 东财：`dxy` / `usdcny` / `119.*` 单次给 **1,439 根**；`lmt` 传 300 / 2000 / 20000 结果相同。
  股票只回当日一节（n225 330、韩/美 390、欧洲 510），商品 389（上金所）~1,395（xau/xag）。
- 新浪：24h 美元对 / CNH 给 **1,361~1,411 根**，`datalen` 到 2000 后不再增加；
  4 个人民币交叉盘只有 669 根（源端自 11-20 20:49 冻结）。
- 结论：**源端单次上限就是约 1 个交易日，2 个交易日只能跨轮累积。**

**适用范围：只对 13 个 24 小时交易的品种有效**
- 有效：`dxy`、`usdcny`、5 个人民币交叉盘、6 个美元对（eurusd/gbpusd/usdjpy/audusd/usdcad/usdchf）。
  旧上限 300 根≈5 小时 → 新上限后 **1,216~1,439 根**（正常源≈23.5 小时；4 个源端冻结的交叉盘
  1,216 根≈20.3 小时）。
- 不变（单次深度）：股票 6 个（n225 **330**、kospi/sox **390**、dax/cac40/ukx **510**）和上金所
  **389**，源端按当日交易节给，300/1500 都左右不了；落盘窗口统一放到 1,440 后，它们可跨日累积
  到 1,440 根（n225 约 4~5 个交易日），但单次深度不变。
  `xau`/`xag` 源端 **1,395** 根≈23.3 小时，旧落盘 1,000 根，本次 KEEP 放到 1,440 后才完整保留。

**改动**
- `PERIOD_SPEC['1m'].limit` 300 → **1500**；`sinaFxMinute` 的内部夹取上限 1000 → **2000**
  （5m/15m/30m/60m 的 limit 与夹取行为不变）。
- `KEEP_SPEC['1m']` 1000 → **1440**（24 小时品种正好 1 个完整交易日）。
- 前端直连新浪外汇的 1m `datalen` 1000 → **2000**；5m 及以上仍 1000。

**本地真实一轮（仅 1m）**
- 耗时 **131.1s → 136.4s**（+4%），请求数不变。
- 12 个新浪文件：300/1000 → **1,216~1,411 根**，首根从 11-21 00:45 前移到 11-20 06:30。
- 9 个东财文件因本机连不上东财未更新（已知限制）；源端实测可给 1,439 根。
- 验证后数据已还原，未提交数据。

**为什么不做 2 个交易日**
- 需要 `KEEP_SPEC['1m']=2880`，每次 1m 轮换整文件重写的量再翻一倍，仓库历史增速约 3 倍；
  2026-11-22 容量为 repo 186.9 MiB / clone 包实测 **143.75 MiB**（已贴近 150 黄线）⇒ 留作单独决策；
  容量口径与 2.3 个月说法的更正见 `docs/capacity-metrics.md`。
- 体积：1m 全库 **0.95 MB → 约 1.7 MB**，站点发布 +0.8 MB（相对 235 MB 可忽略）；
  原始写入 7.6 → 13.8 MB/轮次，每天 8 次约 110 MB 原始 churn（git delta 压缩后远低于此）。

## [2.32.0] - 2026-11-22

### 修复：分钟 K 大面积缺失（美元对换源 / dxy、usdcny 接入 / 限流不再整轮终止）

**问题**（2026-11-21 排查，见 `2026-11-21/kline-minute-audit/`）
- `dxy` / `usdcny` 不在服务端预生成名单里，只靠浏览器直连东财；东财不可达时全站无分钟图。
- 7 个美元对受 `NO_ROTATE_KEYS` 排除，只刷 5m/30m，60m/15m/1m 永远不预生成。
- 东财一旦命中限流就 `break` 整轮，排在后面的标的全部归零。

**改动（M1~M6）**
- **M1 美元对换新浪**：`eurusd` / `gbpusd` / `usdjpy` / `audusd` / `usdcad` 的分钟周期改走
  新浪外汇 `getMinKLine`（东财仅兜底）；日/周/月仍东财第一源（历史长一个数量级）。
  依据是双源逐根重叠核对（Actions 现场同时抓两源；本机连不上东财，只能云端核）：
  这 5 对通过（p99 ≤ 0.05%、公共键 ≥ 200）。
  `usdchf` 5m p99 0.0593% 擦边，产品决定接新浪，但要求每个周期文件只认一个源，
  东财兜底必须在 `perTarget` 留可区分标记并计数。
- **M2 `dxy` 接入**：`100.UDI` 进入预生成名单，5 个周期全部参与轮换（新浪/腾讯均无 DXY 分钟，只有东财一个源）。
- **M3 `usdcny` 接入**：`133.USDCNH` 进入名单；分钟新浪 `fx_susdcnh` 优先、东财兜底
  （必须是 CNH，`fx_susdcny` 是在岸价，夜盘时间与价格都不同）。
- **M4 限流不再整轮终止**：命中东财限流/熔断时只冷却 30s、标记 `skip`，然后继续跑剩余标的；
  东财侧零 HTTP 秒失败，新浪侧照常成功。不再「连续 N 个失败就整轮收手」。
- **M5 最久未成功优先**：每个周期内按文件 `generatedAt`（无文件记 0）升序排，
  限流时被落下的标的下一轮先跑，避免固定顺序下尾部标的永远轮不到。
- **M6 `perTarget` 观测**：`_status.json` 每轮都写，含 23 标的 × 周期的
  `ok|fail|skip|short|locked|error`、`emRequests`、`emFailures`、`fallbackCount`、`fallbacks`、
  `sourceSwitches`、`sourceSwitchList`、`periodList`。
- **兜底标记**：`SINA_PRIMARY_KEYS` 登记的 12 个标的，本应走新浪却由东财供数时写
  `fallback` / `prevSource` / `alternated`；`alternated=true` 表示与上一轮源不同（真正的两源交替），需人工判断，不自行放宽。
  `usdcny` 自 **2026-11-22（北京）** 起纳入统计；此前它已是新浪优先，但兜底未计数，
  历史次数无法回溯，`fallbackCount` 从纳入当轮起算。

**实测（2026-11-22，最近一轮）**
- 23 个标的 × 分钟：`ok=68 / failed=0`；东财 HTTP **34 次**（含 2 次失败重试），`throttleHit=false`。
  多轮实测 34~35 次/轮，贴着历史限流事故阈值（约 35 次/轮）。
- 最近 10 轮有 3 轮 `throttleHit=true`（东财整体不可达）：那几轮 `ok=36`，新浪侧全部成功。
- 累计 `fallbackCount=3`（`usdchf/5m`、`audusd/15m`、`usdjpy/30m`，均 `alternated`）、
  `sourceSwitches=6`；`usdchf` 出现过 1 次两源交替，未到「同一文件长期交替」的告警线。

**不改（已知缺口，如实保留）**
- `usdkrw` 不接新浪：5m p99 **0.42%**、21% 的公共键差 >0.05%、极值 0.61%，
  两源报价体系不同；维持只走东财、只刷 5m/30m，1m/15m/60m 是已知缺口。
- 4 个人民币交叉盘 5m 及以上在新浪**源端冻结**（1m 仍新鲜）；东财无对应 `119.*` 代码
  （探测全 0 根）、`133.EURCNH` 是不同品种 ⇒ **无第二源**，不做混源。
- 历史数据不回补、不重写。

## [2.31.0] - 2026-11-21

### 修复：腾讯备源时港股/美股 `updatedAt` 解析不出来

**问题**：东财不可达降级腾讯 `qt.gtimg.cn` 时，字段 [30] 的时间按市场有三种格式：
A股 `YYYYMMDDHHMMSS`、港股 `YYYY/MM/DD HH:mm:ss`（北京时间）、美股同样的斜杠格式但**是美东时间**。
采集侧只认 `YYYY-MM-DD HH:mm:ss`，港股/美股的源时间落到抓取时刻或空值，
下游（17:00 任务、pm 快照、同步哨兵的 `pm.capturedAt`）跟着拿到空/错时间。

**改动**
- 新增 `src/quote-time.mjs`：`parseTencentTime(s, market)` 统一解析三种格式；
  `US` 用 `America/New_York` 两遍修正 DST，输出仍是**带 +08:00 的 ISO**（与 quotes.json 既有语义一致）。
- `src/quotes.mjs` 腾讯批量备源、`src/portfolio.mjs` 的 `usNDX` 改走该解析；
  删除 `portfolio.mjs` 里已无调用方的 `isoFromCNDateTime`。
- 新增 `tests/quote-time.test.mjs`：三种格式 + 无法识别返回 null + 与前端
  `assets/quote-status.js` 的 `parseTencentTime` 逐条比对（含 2026 年两处 DST 边界）。

**核对（真实响应 2026-11-21 01:0x 北京时间）**
`hkHSI 2026/11/20 18:31:27`、`hk00700 16:08:37`、`usNDX/usAAPL 2026/11/20 11:09:20`（美东）：
采集侧与前端算出的时刻逐一相等；美股 `11:09:20 EST → 2026-11-21T00:09:20+08:00`。

## [2.30.0] - 2026-11-20

### 搜索索引拆成「热段 + 月度分片」两段

**问题**：`data/search.json` 覆盖 62 个新闻日、17.4 MB raw / 4.0 MB gzip，
12.5 KB/s 下首搜要 5 分多钟；界面虽已有进度与取消（2.29.0），等待本身没变短。

**改动**
- `src/search-history.mjs`：新增 `HOT_WINDOW_DAYS=7`、`hotCutoff()`、`toSearchItem()`
  （history 单字母键与 archive 全字段统一成 6 字段）；`buildManifest` 增加 `hot`。
- `src/collect.mjs`：`search.json` 只装热段（最近 7 个新闻日），新增 `hotDays` / `hotFrom` / `hotTotal`；
  `windowDays`、`from`、`total` 仍按 62 天口径统计，`total` 是全窗口去重后的条数
  ——「全库 N 条」不能退化成热段条数。
- `scripts/build-search-history.mjs`：分片 = 热段以外的全部日期，来源为 history 切片 ∪
  archive 中 history 未覆盖的日期。history 停在 2026-10-04，10-05~11-13 这 40 天只有 archive，
  不补会出现「热段之外搜不到」的空洞。按 id 全局去重（保留更早那天，本次跳过 303 条）；
  预算 16→24 MB（实测 15.39 MB）。
- `assets/app.js`：计数改用 `search.json.total`；历史检索仍走 `mergeResults(recentHits, hits)`
  合并去重，跨段重复 id 不会重复出现。

**实测（2026-11-20，12.5 KB/s 限速 + gzip，非折算）**
- `search.json`：2.25 MB raw / 0.48 MB gzip，7,518 条（total 58,053），
  下载 42.8 s（原 3.99 MB gzip ≈ 327 s）；Fuse 建索引 24 ms、查询 77 ms。
- 分片：13 个月 207,693 条，raw 53.16 MB / gzip 15.39 MB；热段与分片 id 交集 0。

## [2.29.0] - 2026-11-20

### 修复：跨日重复 id 与时间戳漂移造成的重复要闻

三处根因都在数据层，渲染层照单全收，因此都修在采集/构建侧。

**改动**
- `src/news-dedupe.mjs`：新增「同来源 + 规范化标题完全一致 + `|Δts| ≤ 300 s`」判据
  （`nearTitleKey` / `TS_NEAR_SEC`）。源侧 `showTime` 会漂移——同一快讯两次抓取差 12~35 s，
  id 与 url 都不同，严格的「等 ts」判不出来，要闻流因此长期有同源同标题的成对条目。
  ⚠ 只放宽到「同源 + 标题完全相同」：跨来源转载、近似标题都不合并。
- `src/collect.mjs` 构建 `search.json` 时按 id 全局去重（保留**更早那天**的归属）。
  历史 archive 里有 315 组同一 id 落在相邻两个新闻日（`newsDay` 以北京 08:00 为日界，
  00–07 时的稿件再被抓到时已跨日）。archive 不清——删任何一边都会改变已发布日期的条数。
- `src/collect.mjs` 构建 `latest.json` 时复用同一套去重，避免首页窗口内再出现同源重复。
- `src/collect.mjs`：`a100` 加入 `WM_FROM_DAILY`，`1w`/`1M` 改为自有日 K 聚合 ∪ 现有历史。
  源侧历史比文件短（1d 4,977 < 5,798、1w 1,047 < 1,219、1M 247 < 290），
  原先每轮都被 `decideBars` 判 `shorter-overlap-mismatch` 整份拒收，周/月停在 11-18。
  union 以现有文件为底，2003–2005 的 `z:1`「仅收盘」桶（周 150 / 月 36）全部保留。
- 同一轮内源侧日线复用（`dailyBars`）：原先 1d/1w/1M 各抓一次，东财 `push2his` 间歇限流时
  后两次必失败，而失败被空 `catch` 吞掉 ⇒ 日志里只见 1d 成功、周/月静默停更。失败现在打日志。
- `assets/app.js` + `assets/style.css`：搜索索引下载改用 XHR `onprogress`，
  显示「已下载 / 总大小 · 百分比」并可取消；取消后重新输入关键词即重试。

**存量收敛**：改完下一轮采集自动生效（构建期去重），无需清理历史文件。
实测 `search.json` 重复 id 315 → 0（58,484 → 58,038，同时有一天滑出 62 日窗口），
`latest.json` 同源同标题残留组 0。

**版本号**：中版本 —— 修复用户可见的错误数据（重复条目）并新增可见的加载进度/取消。

## [2.28.3] - 2026-11-20

### 修复：重导出历史索引会抹掉补写标记；文档口径与代码对齐

静态体检发现 `data/history/index.json` 的 `briefBackfill` / `briefAt` 只由补写线写入，
而两个导出器按切片目录**整份重建**索引时只搬 `briefLine`，下一次重导出就会静默抹掉
337 天的「补写」标签（`assets/app.js` 的标签与「晚到/跨日」判定随之失效）。

**改动**
- `history-slice.buildIndex` 透传 `briefBackfill` / `briefAt`（仅 `hasBriefing` 为真时写）。
- 新增 `history-slice.briefIndexFlags(brief)`，两个导出器共用同一份字段映射，
  避免再出现「只搬一半字段」；`export-history.mjs` / `export-history-range.mjs` 均改用。
- 两个导出器写 `data/history/index.json` 时改走 `withSharedLock`（与 `patchIndexFiles` 同一把锁），
  整份重建不再可能覆盖并发写入的日期标记。
- `tests/history-slice.test.mjs` 新增 3 条回归：buildIndex 透传、字段映射、以及
  「补写产物经 `readBriefingMeta → briefIndexFlags → buildIndex` 重建后标记仍在」。
- `collect-and-push.ps1` 的 `collect-runs.jsonl` 每轮补记 `consumedDirty` / `dirtyPaths`
  （此前只在 `sync-state.json` 留最新一轮，逐轮回看要翻日志）。
- `docs/runner-network-happy-eyeballs.md` 的「未落地项」与代码相反：`src/collect.mjs:306`
  自 2.27.1 起已设置 `setDefaultAutoSelectFamilyAttemptTimeout(3000)`，按事实改为「已落地」。
- README 中英：`localFresh` 旧定义句标注「2.28.1 前，已废弃」；台账表补
  `skipped-dirty-unrelated` 的归属（17:00 `close-sync.jsonl`）与 `consumedDirty` / `dirtyPaths`。
- 设计文档 §3.5 加「已被 §3.6 取代」标记，并把同文两处 `behind==0` 的旧口径同步标注。

**版本号**：补丁位 —— 文档更正 + 判据守卫 + 测试补充，无用户可见新功能。

### CI
- `pages.yml` 的 `deploy-pages` 增加一次失败重跑：2026-11-20 21:23 观察到
  「上传成功 0.33s 后查 artifact 列表返回 0 条」的竞态（约 2%），症状固定且不会随下次
  HEAD 前进自愈。首跑 `continue-on-error`，失败后等 10s 重试一次。

## [2.28.2] - 2026-11-20

### 回填 2025-11-02 ~ 2026-10-31 的 364 天历史早报

早报制度 2026-11-01 起当日实跑，之前的整段历史由多个会话、多条补写线分批回填，
不是单批 64 天：最早一批只覆盖 2026-08-17 ~ 10-19，后续批次把起点推到 2025-11-02、终点补到 10-31。

**口径**：天数以 `data/briefings/` 里实际带 `backfill` 章的产物计数，不按会话分工拼。

**产物**：364 天带 `backfill.kind:"pre-era"`、`source:"ai"`，区间 2025-11-02 ~ 2026-10-31；
364 恰等于该区间的自然日天数，逐日无缺口。每日 7~10 条、共 3,494 条，
主链与 `refs` 逐条可追溯到当日 `input.json`；写作口径沿用既有契约（只据候选标题/摘要改写、
不编造数字与引语、政策/央行优先于资产价格）。批次分布：2026-10-30 由 11-15 那批先做掉，
其余 363 天在 11-20 收口；2026-11-01 起是当日实跑，不带 `backfill` 章。

**改动**（最早的 08-17 ~ 10-19 窗口暴露的判据问题）
- `archiveSpan(indexDoc, historyDoc)`：逐日取 `data/index.json` 与 `data/history/index.json`
  的较大值。此前只看归档，薄归档日会被判 `no-news` 整段跳过。
- `ensure.mjs` 两处调用改为 `readSpan()`，同时读两份索引。
- `pipeline.patchIndexFiles` 的索引读改写加共享锁（另一条补写线同时在写），
  避免后写的一方覆盖先写的日期标记。
- `tests/briefing-core.test.mjs` 新增「薄归档由切片兜底 / 两边取大者」断言。

**版本号**：补丁位 —— 数据回填与判据守卫，按规则不升中版本（同 2.4.21 的处理）。
本条原先写成 `2.23.0`（与 2026-11-16 的同步层 2.23.0 重号，且被插到文件最前面），
现按发布顺序顺延为 2.28.2。

## [2.28.1] - 2026-11-20

### 修复：17:00 收盘同步被「无关脏」反复挡下（`result=skipped-dirty`）

连续多天 `sync-state.json` 都是 `result=skipped-dirty` + `localFresh=false`，而当天 pm 快照
（如 16:14:40 / gate=ok / 76 键）其实早就在本地。下游只能退回 `quotes.json` 并把当天标成
「估（本地未同步）」。

**根因（两条叠加）**
1. 脏判定是全树 `git status`：并行开发会话的 `.github/workflows/diag-stats.yml`、`src/collect.mjs`、
   `tests/pbc-fetch.test.mjs`、`CHANGELOG.md`、`scripts/briefing/pipeline.mjs`，以及早报线持续改写的
   `data/_briefing-status.json`、`data/history/index.json`、`data/index.json`，都被算成「脏工作区」。
2. 云端每 15 分钟提交「采集 6 件套」（`_last-run/archive/<day>/index/latest/quotes/search`）。
   `data/index.json` 长期是脏的，又正好在每轮 incoming diff 里 ⇒ `git merge --ff-only` 必然报
   "Your local changes ... would be overwritten" ⇒ 每天都 `skipped-dirty`。
   附带问题：日志只保留该报错的第一行，事后根本看不出被哪个文件挡住。

**改动（改同步门，不动数据）**
- 让路判据从「全树」收敛到「收盘基准本体」`data/snapshots`：只有该目录有未提交改动才跳过；
  其它路径的脏只写日志与哨兵的 `dirtyPaths`，不再让路。
- `localFresh` 的语义从「整树 behind==0」改为「**当天 pm 收盘基准可用**」：
  `data/snapshots/<date>_pm.json` 存在 + `gate=ok`（date/isTradingDay/capturedAt≥16:10）
  + 本地无未提交改动 + 内容不落后 `origin/main`。判据集中在 `git-sync-lib.ps1` 的
  `Get-PmSnapshotState`，`sync-close.ps1` 与 `collect-and-push.ps1` 共用。
- 为什么这样不算放宽：pm 缺失时下游才退回 `quotes.json`，而那时 `pm.exists=false`、
  `localFresh` 照样是 false；pm 被本地改动或远端重新生成时 `dirty/drift` 也会把它打成 false；
  fetch 失败时仍然 `localFresh=false` + `remoteRefStale=true`。
- `ff` 失败时把**完整阻断文件清单**写进日志与台账（`dirtyBlocking`），并按是否属于 `data/snapshots`
  区分 `skipped-dirty` 与 `skipped-dirty-unrelated`。
- 哨兵新增 `consumedDirty`（快照目录的脏清单）、`pm.drift`、`dirtyPaths`（全树诊断，最多 20 条）；
  `pm` 子对象在 fetch 失败时沿用上一轮，不用空值冒充「云端没有」。

**判定口径变更（下游需要知道）**
`localFresh` 不再等价于「HEAD 与 origin/main 齐平」。整仓落后看 `behind/ahead`，
快照是否可信看 `localFresh`，当天能否用 pm 看 `pm.available/gate`。

**验收（真实网络 + 临时 worktree）**
- 无关脏（`data/index.json` + `data/history/index.json`）挡住 ff：`result=skipped-dirty-unrelated`、
  `behind=21`、`localFresh=true`、`pm.available=true`（旧实现这里是 `skipped-dirty` + false）。
- `data/snapshots/2026-11-20_pm.json` 加一个字节：`skipped-dirty`、`localFresh=false`。
- 干净且落后 21 个提交：`synced`、`behind=0`、`localFresh=true`。
- 本地提交改写 pm（drift）：`skipped-local-ahead`、`localFresh=false`（打印「pm 落后 origin/main」）。
- origin 不可达：`fetch-failed`、`localFresh=false`、`remoteRefStale=true`，退出码 1。

## [2.28.0] - 2026-11-20

> **中版本，理由**：修复用户可见的错误数据 —— 周/月 K 在同一周期出现多根假 K 线。

### 问题

手机端与电脑端的伦敦金、布伦特原油，以及外汇（usdcny/eurusd/usdjpy…）、美股（dji/ixic/spx/ndx）、
日股（n225）、韩股（kospi）、全部 A 股指数与上金所等标的，**最近未走完的周期**出现多根
「以实际交易日为标记」的假 K 线：2026-11 的月 K 本该只有 1 根，实际最多 12 根；
周 K 的 2026-11-02 / 11-09 / 11-16 三个桶各 2–5 根。

### 根因

不是大宗商品专属，也不是数据源问题，而是 **2026-11-04 17:03 的 `e9bec8fc`**（2.5.0
「K 线短覆盖守卫与历史修复」）在 [src/kline-guard.mjs](src/kline-guard.mjs) 的 `decideBars`
里新增的 `missingOld → merge`（`gap-merge` / `shorter-merge`）分支：

- 未走完的周/月桶，其 bar 的 `t` 是「该桶内最后一根日线」，每天前移（11-18 → 11-19）；
- 新序列因此「缺」旧末根键 ⇒ `missingOld = true` ⇒ 走并集合并 ⇒ 旧桶与新桶都保留；
- 次日再来一轮，又是同样的判断 ⇒ 每天多一根，逐日累积。

日 K 不受影响（日期的键就是日期本身），所以只有 `_1w` / `_1M` 中招。

### 影响面（2026-11-20 全量扫描 `data/kline`）

| 项 | 结果 |
| --- | --- |
| 周/月文件 | 88 个，命中 **82 个**，重复 **528 根** |
| 月 K 2026-11 | xau / xag / brent 各 13 根（应 1 根） |
| 周 K | 2026-11-02 / 11-09 / 11-16 三桶各 2–5 根 |
| 历史遗留 | sz_comp_1M 1991-06/08/09/11 各 2 根、a100_1w 2007-04-02 2 根（早于本次，一并收敛） |
| 未受影响 | brent_1w、hsi_1M、spx_1M、sz_comp_1w、cgb_1y_1w、cgb_1y_1M（都是「自有日 K 重聚合」路径） |
| 日 K | 同日重复 0 个文件 |

### 改动

- [src/aggregate.mjs](src/aggregate.mjs)：新增 `periodKey(t, unit)`（月 → `YYYY-MM`，周 → ISO 周一）
  与 `collapsePeriodDuplicates(bars, unit)`（同周期只保留最后一根，返回收敛根数与涉及周期）。
- [src/collect.mjs](src/collect.mjs)：周/月写盘在 `markCloseOnlyBars` **之前**收敛重复桶，
  命中时打 `🧹 … 同周期重复 N 根已收敛（2026-11×13）` 日志。放在打标之前是为了让
  收敛保留的那根（最新值）再走一次 closeOnly 打标。
- [scripts/repair-period-dupes.mjs](scripts/repair-period-dupes.mjs)：存量清库脚本，
  默认 dry-run 只报告，`--write` 才落盘，幂等；顺带报告日 K 同日重复。
- [tests/kline-period-dupes.test.mjs](tests/kline-period-dupes.test.mjs)：周期键、收敛口径、
  closeOnly 标记保留、写盘顺序锁定、全库防回归（同周期重复必须为 0）。
- [assets/market.js](assets/market.js)：本地 K 线文件的版本戳加 `r2.28.0` 位，并同步
  [index.html](index.html) 的 `market.js` 版本串 —— 按天戳在同一 UTC 日内不会变，
  已经缓存过坏数据的客户端（尤其手机）当天仍会看到错图，必须让老缓存一次性失效。

**为什么保留最后一根**：重复桶的 `o`/`h` 固定为区间首日开与区间最高、`l` 逐日下探、
`c` 是当日收、`v` 累加 ⇒ 最后一根就是该周期最新的累计值，与 `aggregateDaily` 口径一致。

### 验证

- 修复后全库复核：剩余同周期重复 **0 根**。
- xau_1M 2026-11 = 1 根 `{t:2026-11-20, o:3881.88, h:4148.33, l:3517.33, c:3529.95}`；
  brent / usdcny / n225 / kospi / dji / eurusd / sox 的 2026-11 均收敛为 1 根。
- `node --test tests/*.test.mjs`：449 通过；2 个失败与本改动无关
  （工作区另有未提交的 briefings / search 数据，属并行会话产物）。

## [2.27.1] - 2026-11-19

> **补丁位，理由**：修复采集失败，无新增用户可见功能。

### 问题

国家统计局源间歇失败：`RSS 全部入口失败：/sj/zxfb/rss.xml → fetch failed（ETIMEDOUT）`，
单轮耗时 2.7–8.5 秒。近 7 天 735 轮云端采集里失败 18 次（2.4%），全部发生在 GitHub runner。

### 根因（2026-11-19 实测，GitHub southcentralus runner）

不是上游不可达，也不是读超时，而是 **Happy Eyeballs 抢跑**：

| 阶段 | 实测 |
| --- | --- |
| DNS | A `121.32.243.92` / AAAA `2408:8720:0:18:123:6:81:50`，各 1–2 ms |
| TCP v4 | 216 ms 建连成功 |
| TCP v6 | 1 ms 内 `ENETUNREACH`（runner 无 IPv6 出网路由） |
| TLS | 1360 ms 握手成功（TLSv1.2） |
| 读取 | HTTP 206 + 393216 字节，正常 |

Node 的 `autoSelectFamily` 只给首个地址 250 ms 建连时间。该站跨境 RTT 恰在阈值上，
首个 IPv4 尝试被掐断即报 `ETIMEDOUT`，转 IPv6 又 `ENETUNREACH`，整个 fetch 失败。

对照实验（同一 runner，同一目标）：默认 250 ms **失败 10/40**，全部是 250–257 ms 的
`ETIMEDOUT`；放宽到 3000 ms 后 **失败 0/40**。

### 改动

`src/collect.mjs`：采集启动时 `net.setDefaultAutoSelectFamilyAttemptTimeout(3000)`，
早于各源并发采集。`tests/pbc-fetch.test.mjs` 增加源码锁定，防止该行被重构删除或挪位。

### 影响面

只影响「首个地址超时」这一分支；IPv4 正常连通时不产生额外等待，对境外源无影响。
同轮其它源未见同类 250 ms 抢跑（7 天内：华尔街见闻 1.4%、美联储 0.8%、央行 0.5%、
东方财富 0.3%，且错误码为 `UND_ERR_CONNECT_TIMEOUT`／`UND_ERR_SOCKET`，属真慢/断连，
不是本次阈值问题）。

## [2.27.0] - 2026-11-19

> **中版本，理由**：新增用户可见的页脚健康信号（K 线新鲜度哨兵），并把「运行 success
> 但没有提交」这类静默失败变成可观察事件。

### 背景

2026-11-18 22:48（北京）那次 kline-minute 运行结论是 `success`，但 push 撞 rebase 冲突后
静默放弃，`main` 上一个字节都没变 —— 运行状态查不出来，只能靠「某根 K 线末根不前进」发现。

### 判据

`data/kline/_heartbeat.json` 的 `at`：**由 K 线 workflow 在 push 之前写入、与数据同一笔提交**。
所以它只会在「真的提交上去了」时前进；推不上去，时间戳就不动 —— 这就是
「最后一次 kline 数据提交时间」，而不是「最后一次运行是否 success」。

- 写入点：`scripts/kline-heartbeat.mjs`（`kline-minute` / `kline-full` 各一步，都在推送步骤之前）。
- 生效点：页脚健康灯（`assets/app.js` 的 `renderFoot`），超过阈值时整行状态变红并写
  `K线停摆 X 小时前`；正常时显示 `K线 N 分钟前`，不改变总灯颜色。

### 阈值与误报边界

- 默认 **90 分钟**，可由心跳文件里的 `thresholdMin` 覆盖（写入时用 `KLINE_FRESHNESS_MIN`）。
- 依据：cron 每 30 分钟一轮 + 单轮约 6 分钟（实测 23:17:34 派发 → 23:23 提交）= 正常最长约 36 分钟；
  丢一轮约 66 分钟；90 分钟留出整整一轮余量，既不会因排队抖动误报，也能在一轮丢失后立刻发现。
- 周末/夜间不误报：心跳**每次运行都写**（即使行情没变化），它证明的是「链路活着」而不是「数据变了」，
  代价是安静时段也会有一笔约 100 字节的提交。
- 时钟异常（心跳时间比本机快 5 分钟以上）同样按异常处理，不显示「正常」。

### 落点选择

选页脚健康灯，而不是另起告警通道：**页面本身是静态的**，不依赖任何后台进程；
两只 cron 同时停摆时，心跳停止、页脚变红 —— 只要有人打开站点就能看到。
（代价与盲区：它检测的是「心跳是否新鲜」，不是「站点是否可达」；若 Pages 也挂了，
页面打不开自然也就看不到这盏灯。）

### 验证

- `node --test "tests/*.test.mjs"`：444/444（新增 `tests/kline-freshness.test.mjs`：
  阈值内/超阈值/缺文件/坏时间戳/时钟超前，以及「心跳步骤必须在 push 步骤之前」）。
- 本地实测两态（同一份页面，只改心跳时间）：
  · 正常：`● 链路正常 · … · K线 2 分钟前 · …`（`ft-state ok`）
  · 超时：`● K线停摆 3 小时前 · … · K线 3 小时前 · …`（`ft-state bad`，红色）

## [2.26.0] - 2026-11-18

> **中版本，理由**：修复用户可见的错误状态文案（大宗商品分组恒显示「休市」），
> 并让 kline-minute 的推送失败不再静默。

### 现象（2026-11-18 23:18 北京实测）

「行情」页「大宗商品」分组标题恒显示 **休市**，而组内三张卡（伦敦金 / 伦敦银 / 布伦特原油）
却显示 `23:18 · 实时` —— 同一条数据被两套判定读出了相反结论。

### 根因

- `assets/quote-status.js` 的 `CONTINUOUS_SESSIONS` 只配了 `FX`，没有 `CMDTY`：
  `sessionAt('CMDTY')` → `cfgFor()` 返回 undefined → `{known:false}`。
- 分组标题走 `assets/app.js` 的 `isTrading(q.calendarMarket || q.market)`：`known:false` 时
  回落到本地窗口表，而表里也没有 `CMDTY` → `if (!win) return false` → **休市**。
- 卡片时间走 `classifySession`（不需要时段表），所以卡片一直是「实时」—— 两处判定分裂。

### 修法

- `CONTINUOUS_SESSIONS` 增加 `CMDTY`：**周一 06:00 开盘 → 周六 05:00 收盘（北京）**，
  `windows: [[360, 1740]]`、`tail: 300`、`openWeekday: 1`。
  · 与 `src/kline-finalize.mjs` 的 `NO_SESSION_CLOSE.CMDTY`（北京 05:00 收盘、D+1 05:00 定稿）
    同一口径：05:00-06:00 状态为休市/已收盘，K 线也在 05:00 之后定稿，不再「状态在交易、K 线已定稿」。
  · **不做夏令时区分**：仓库的收盘与定稿口径本身就固定北京 05:00。
- `assets/app.js` 降级表同步补 `CMDTY: [6, 29]`，并特判「周六 05:00 前算周五那根」「周一 06:00 前是周末」，
  避免假日表加载失败时又退回「休市」。
- 顺带（隐患收敛）：分组标题的 `isTrading` 不再以「`MARKET_CAL` 已加载」为前提，
  缺表时也走同一个 `sessionAt`（只是不识别假日，能力与旧降级表相同），
  减少「标题用一套判定、卡片用另一套」的分裂面。
- 顺带（A）：`scripts/push-data.sh` 新增 `STRICT=1`，`kline-minute.yml` 的「提交并推送」步骤启用它 ——
  rebase 冲突或连续 6 次推送失败会让该步骤 `exit 1`，作业标红，不再被静默吞掉。
  · 同时避免误报：push 失败后先 fetch，若远端同一路径内容已一致（**:17 定时与 push 触发同时跑**，
    另一条运行已推了同样数据），按成功处理。

### 验证

- `node --test "tests/*.test.mjs"`：439/439（新增 CMDTY 盘中/05:00-06:00/周六尾巴/周日/周一盘前 7 个时刻断言，
  以及与 `lastClosedBarDate` 的口径一致性断言）。
- 页面实测（线上，改前 → 改后）见提交说明：分组标题由「休市」变为「交易中」，三张卡时间不变（仍为实时）。

## [2.25.1] - 2026-11-18

> **补丁位**：数据回填 —— 补齐 2.25.0 里仍被拒的 6 个周/月文件，改用**自有日 K 重聚合**
> 生成（不再依赖源侧周/月线），并公开替换造成的历史桶变化。

### 做法

- 对比（只读）：自有日 K 聚合 vs 源侧周/月，重叠区间**逐桶零差异**
  （sz_comp_1w 1806、hsi_1M 439、spx_1M 483、ndx_1w 398、ndx_1M 92；brent_1w 仅 2016 首周差 5%）。
  差异全部出现在「现有文件比我们的日线更早/桶边界不同」的那部分，不是日线本身有问题。
- `sz_comp_1w`、`hsi_1M`、`spx_1M`、`brent_1w`：**整条替换**为聚合结果。
- `ndx_1w`、`ndx_1M`：**并集**（保留早期历史，重叠段用聚合值覆盖），因为聚合起点只有 2019，
  替换会砍掉 604 / 234 根。

### 替换造成的桶变化（不静默删除）

以下文件原先含一批**早期导入时按另一套周/月边界打标**的桶（含节假日周、以及冻结时点残留的旧桶）。
按自有日 K 聚合后不存在同名桶，因此被移除；它们覆盖的交易日已包含在相邻桶里，**不是整段历史缺失**：

| 文件 | 旧 → 新 根数 | 移除桶数 | 移除桶日期范围（散布） | 说明 |
|---|---|---|---|---|
| `sz_comp_1w` | 1851 → 1806 | 47 | 1991-04-05 ~ 2026-11-11 | 早期导入的周桶边界与源侧不同；旧文件精度为 3 位小数（源侧 2 位） |
| `hsi_1M` | 461 → 439 | 23 | 1989-01-31 ~ 2026-11-12 | 早期月桶含 1989 年那批（恒指月线自 1990-05 才有对应日线）与冻结残留 11-12 |
| `spx_1M` | 506 → 483 | 24 | 1985-04-30 ~ 2026-11-11 | 1985-04~1986-03 的月桶无对应日线；另有冻结残留 11-11 |
| `brent_1w` | 526 → 523 | 4 | 2016-11-04 ~ 2026-11-09 | 2016 首周与冻结残留；源侧该首周 open 与日线口径差 5% |

- `ndx_1w` 1002 → 1007（移除 0 根，保留 2007-08-31 起历史，补入 5 根）
- `ndx_1M` 326 → 328（移除 0 根，保留 2000-01-31 起历史，补入 2 根）

**维护路径**：这 6 个文件不再走源侧周/月线，改由 `src/collect.mjs` 的 `WM_FROM_DAILY`
（sz_comp 1w / hsi 1M / spx 1M / brent 1w = replace，ndx 1w/1M = union）用自有日 K 聚合生成；
ndx 走 union 是因为聚合起点只有 2019，不能砍掉早期历史。聚合根数比现有少 5 根以上时拒绝写入
（`derive-shorter`），避免日 K 抓残把周/月写秃。

### 结果

6 个文件末根：`sz_comp_1w`、`hsi_1M`、`spx_1M`、`brent_1w`、`ndx_1w`、`ndx_1M` 均为 **11-18**；
`node src/collect.mjs --kline-only sz_comp,hsi,spx,brent,ndx` 实测全部走 `derive`、零 reject，
`data/kline/_status.json` 因无拒绝被删除。

## [2.25.0] - 2026-11-18

> **中版本，理由**：修复用户可见的缺失/冻结数据 —— 伦敦金/银/布伦特的日 K 盘中永远停在昨天，
> 周/月 K 被守卫永久冻结，84 个分钟预生成文件全部停更。

### 现象（2026-11-18 实测）

- `xau.json` 末根 11-17，而新浪外盘源侧已有 11-18（o 3852.93 / c 3776.83）；`xag`、`brent` 完全相同。
- 11 个周/月文件落后 1~9 个交易日（`csi300_1w` 11-11、`ndx_1w` 11-06 等）。
- 84 个分钟预生成文件全部冻结（落后 12.6h~341.7h）；`min/_status.json` 单轮 `ok:0`、`rejected` 57 条。

### 根因

1. CMDTY 在 05:00 定稿的是「昨天」那根，源侧的「今天」往往在这之后才出现；`writePlan` 只看文件，
   `lastBar == closedDate` 即判定 already-finalized ⇒ 这根在途 bar 没有任何路径被创建。
2. `leftEdgeVerdict` 要求重叠区间**逐根精确相等**：分钟/周/月的最后一桶在写入时还没走完，
   下一轮必被源侧重述（实测 eurusd/5m 只有 1.1052→1.1053 一分钱差异）⇒ 整条判死；
   固定 limit 又小于存量（xau_15m 1090、xau_1m 2621）⇒ 被拒一次后永久回不去。
3. 周/月的 reject 只打在 Actions 日志里，仓库无痕迹，只能靠「末根不动」发现。

### 修法（只放宽两处，没有拆守卫）

- `writePlan` 新增 `srcLast`：已定稿但源侧已有更新的 bar ⇒ `open`（reason `source-newer-bar`）；
  `update-kline-last` 对 FX/CMDTY 先抓最近 5 根再定计划，顺带把被源侧重述的定稿值覆盖掉。
- `leftEdgeVerdict`：重叠比较加价格相对容差 `1e-5`（997.323 vs 997.32 放行）、跳过重叠区**最后一桶**。
  覆盖率 < 80% / 右端倒退 / 无重叠 三条拒绝逻辑未动。
- 分钟：改 `upsertBars` + `KEEP_SPEC` 尾部裁剪（5m 2000 / 30m 1600 / 60m 1200 / 15m 1200 / 1m 1000），
  抓取 `limit` 与落盘窗口解耦。
- 可观测性：周/月 reject 落 `data/kline/_status.json`（字段与 `data/kline/min/_status.json` 一致），
  无拒绝时删除该文件。

### 数据解冻（不回填历史快照）

- 周/月：`csi300_1w` 1266→1268、`csi300_1M` 302→303、`xau_1w` 1049→1050、
  `xag_1w` 1048→1049、`eurcny_1w` 953→954，末根回到 11-18（`eurcny_1w` 11-17）。
- 分钟：84 个文件按 upsert+裁剪重建，末根回到 11-18 22:28~23:30；1m 保留最近 1000 根。
- 仍拒（历史段本身不一致 / 源侧过短，未强写）：`sz_comp_1w`、`hsi_1M`、`spx_1M`、
  `ndx_1w`、`ndx_1M`、`brent_1w`。

### 验证

- `node --test "tests/*.test.mjs"`：436/436 通过（新增容差、最后一桶、`srcLast`、分钟 upsert 断言）。
- `_status.json` 实测：`--kline-only sz_comp` 触发 1w reject → 写入 1 条；`--kline-only a100` 无拒绝 → 删除。

## [2.24.0] - 2026-11-17

> **中版本，理由**：修复用户可见的数据陈旧 —— 两融 / 10Y 美债在每天 17:13 之前整天停在 T-1，
> 并让 17:00 后才发布的 1Y 国债日 K 不再漏根。

### 现象与判定（源侧实测）

- `cgb_1y` = 1.1711、`asOf` 11-16：中债 `queryGjqxInfo?workTime=2026-11-17` 在 16:39 仍返回空
  （曲线 17:00 后才发布），`workTime=2026-11-16` 返回 1.1711 → **发布节奏，正常**。
- `us10y` = 5.15%@11-13：源侧最新已是 **5.12%@11-16**；
  两融 = 22,865.25 亿@11-13：源侧最新已是 **22,650.12 亿@11-16** → **源有新数据但没取到**。
- 另发现 `data/kline/cgb_1y.json` 缺 11-16 一根（该日曲线 1.1711 已可取得）→ **落库缺陷**。

### 根因

- 宏观记录只在 17:13 后采一次：中债当天曲线可能尚未发布 → 日 K 静默回退成前一交易日；
  两融晚间才发布、10Y 美债要等美股收盘（北京时间次日 05:00）→ 记录里是 T-1。
- 之后 `collect-macro-if-due` 以「今天已有记录」永久跳过；`backfill-macro` 又用
  `hasDailyItems()` 把这类记录整体跳过 → 晚发布的值和缺的日 K 一起被锁死。

### 修复

- 新增 `src/macro-refresh.mjs`：`mergeLatestDaily()` 只补**最新一条**记录的 `margin`/`us10y`，
  仅当源侧数据日期（note）**变新**才替换；相同/更旧不动，月度项（社融/CPI/PMI）不动。
- `scripts/backfill-macro.mjs`（每次宏观门禁都会先跑）：
  - 每轮用源侧最新可用值补最新记录，日志 `最新记录补新 1 条`；
  - 最近 3 个自然日内，即使记录已完整，只要缺 1Y 国债日 K 就单独补一根
    （不再被 `hasDailyItems` 短路）；
  - 今天的曲线 17:00 后才发布、17:13 那轮可能还拿不到 ⇒ 每轮幂等补一次今天的日 K，
    不再拖到次日「回退成前一交易日」。
- 不改 `worker/worker.js`，不碰 `scripts/*.ps1` 同步层。

### 验证（2026-11-17 实测）

- 源侧（16:39 / 17:43）：`queryGjqxInfo?workTime=2026-11-17` **仍返回空**（曲线尚未发布），
  `=2026-11-16` = 1.1711；两融最新 **22650.12 亿@11-16**；10Y 美债最新 **5.12%@11-16**。
- 17:14 的定时任务已生成 11-17 记录：`margin=22650.12@2026-11-16`、`us10y=5.12@2026-11-16`
  （消费端不再看到 11-13）；`kline/cgb_1y.json` 末根 `2026-11-16 = 1.1711`（4097 根）。
- 11-16 记录保持为「当时截面」（11-13 值），不做历史重写；最新记录由本版每轮补新。
- 今天 11-17 的日 K 在 17:43 仍无曲线，新加的「每轮补今天」分支会在曲线发布后的下一轮写入。

### 测试

- 新增 `tests/macro-refresh.test.mjs`（4 项）：更新才替换、相同/更旧不覆盖、缺 key 追加、
  回补脚本接线（含「记录完整但缺日 K」与「补今天」两个分支）。

## [2.23.1] - 2026-11-17

### 已修复

2026-11-17 的 `sync-state.json` 出现自相矛盾：`result=synced` + `localFresh=false` + `behind=1`，
下游 17:00 任务据此把当天数字标成「估（本地未同步）」。

根因：`sync-close.ps1` 在 **ff 之前** 计算 `behind`，ff 成功后 HEAD 已等于 `origin/main`，
但没有重算，`localFresh = (behind -eq 0)` 用的还是同步前的 1；写入的 `head` 也是同步前的短哈希。
`collect-and-push.ps1` 有同一类缺陷（behind 是合并前值，`localFresh` 硬编码 true）。

### 变更

- 两条写入路径都在同步完成后重算 `behind/ahead/head`，`localFresh` 一律由重算后的值决定；
- `sync-state.json` 新增 `pm` 子对象：`{ date, available, capturedAt, gate, inRemote }`，
  把「当天收盘快照是否可用」与「本地是否落后」解耦 —— 消费端判 pm 看 `pm.available/gate`，
  判整仓新鲜度看 `localFresh`，不再互相顶替；
- `pm(remote)` 探测从 `git show` 改为 `git --no-pager cat-file blob`：旧写法一旦走到分页器，
  管道拿到空串，台账里会出现 `pmInRemote=true` 但 `pmRemoteGate=unreadable`；
- 新增 3 组静态守卫（重算顺序、`localFresh` 不得用旧值、`pm` 子对象）。

验收（临时最小仓库，三条边界）：干净且远端领先 1 → `synced / behind=0 / localFresh=true`；
远端领先 1 且工作区有会被覆盖的脏文件 → `skipped-dirty / behind=1 / localFresh=false`；
origin 不可达 → `fetch-failed / localFresh=false / remoteRefStale=true`。

## [2.23.0] - 2026-11-16

> **中版本，理由**：本机同步层自锁让下游 17:00 收盘复盘拿到 15:08 的盘中截面
> （当日 pm 已在远端），属于「用户可见的错误数据」。

### 已修复

2026-11-16 15:54 那一轮 `git fetch` 被 SSH-443 通道 reset（耗时 178s），
失败分支把 `data/_last-run.json` 写进工作区却不提交 ⇒ 工作区永久变脏 ⇒
16:18 / 16:33 / 16:48 三档 `sync-close` 的 ff-only 全部失败、17:54 与 19:54 两轮采集
被判 `dirty-worktree` 跳过。一次网络抖动放大成 3 小时以上断档，且无法自愈。

| 层 | 修法 |
|---|---|
| 触发 | fetch 改为 3 次重试（退避 5s / 15s）+ 停滞检测（180s 无数据增长才中止，单次上限 10 分钟）；与 push 侧既有重试一致 |
| 放大器 | fetch 失败 / behind≠0 时**不再写 `data/`**；`Publish-LocalSync` 改为 fetch → at-origin → 才写盘 → 提交，任何「写而不提交」路径一律消除 |
| 掩盖 | `sync-close` 用 `git cat-file -e origin/main:<pm>` 只读探测，本地缺 pm 但远端有时明说「本地不是最新（behind/ahead/result）」，不再误报「云端可能尚未生成」 |

### 新增

- `scripts/git-sync-lib.ps1`：`Invoke-GitWithTimeout` / `Invoke-GitFetchRetry` / `Write-SyncState`（只写 `.local/`）。
- `.local/metrics/sync-state.json` 本地哨兵：`localFresh`、`remoteRefStale`、`remoteRefAt`、`fetchAttempts`、`error`，
  供消费方判断「本地是不是最新」——`origin/main` 是本地 ref，fetch 失败时它本身也是旧的。
- 采集台账新增 `fetchAttempts`、`syncError` 两个字段（只增不改）。

### 测试

`tests/collect-sync.test.mjs` 新增 5 组静态守卫：fetch 重试/硬超时存在、失败分支不得写 `data/`、
写盘顺序必须在 fetch 与 at-origin 之后、哨兵只落 `.local/`、`sync-close` 必须探测 `origin/main` 且不再出现旧误报文案。

详见 `docs/superpowers/specs/2026-11-16-sync-fetch-resilience-2.23.0-design.md`。

## [2.22.1] - 2026-11-15

> **补丁位，理由（规则 ③）**：外源补录定稿后的数据重建 + 默认检索范围调整，
> 不新增功能面（历史检索本身是 2.22.0 上线的）。

### 数据

`data/history` 外源补录定稿：**77,256 条 / 16.8 MB → 168,913 条 / 62.5 MB**（337 天，
新增 138 个新闻日的外源条目）。`data/search-history/` 按定稿数据重建：

| 指标 | 2.22.0 | 2.22.1 | 守卫 |
|---|---|---|---|
| 分片数 | 12 | 12 | — |
| 合计 raw | 21.07 MB | **43.85 MB** | — |
| 合计 gzip | 5.89 MB | **13.02 MB** | 16 MB（79%） |
| 最大单片 | 1.62 MB raw | **2026-07 = 7.98 MB raw / 2.41 MB gzip** | 2.5 MB（94%） |

体积守卫未触发，但单片余量只剩 148 KB：再补一轮 5~9 月就会以退出码 7 失败。
**没有为了让数据过闸而放宽阈值**（2.22.0 定下的 2.5 MB / 16 MB 保持原样）。

### 交互

「全部历史」一次要下 43.85 MB raw（按实测吞吐约 3.5 分钟），因此改为分层：

| 入口 | 范围 | 体积（gzip） | 说明 |
|---|---|---|---|
| 主按钮（默认） | **最近 3 个月** | ≈4.4 MB | 2026-10/09/08，55,213 条 |
| 「继续扫描更早 9 个月」 | 剩余月份 | ≈8.6 MB | 追加式，不重扫已扫月份 |
| 下拉「全部月份」 | 12 个月 | 13.02 MB | 语义不变，一次扫全量 |
| 下拉具体月份 | 1 个月 | 105 KB~2.41 MB | 不变 |

结果仍是近期在前、历史追加在后并标「历史」；`search.json` 的 62 天窗口与命中顺序未改。

### 改动

| 文件 | 改动 |
|---|---|
| `data/search-history/**` | 按定稿 history 重建（单独一个 `data` 提交） |
| `assets/app.js` | `HIST` 增加 `hits/more`；`runHistorySearch` 拆出 `scanHistMonths`；默认档 `__recent`（常量 `HIST_RECENT_N = 3`）；完成后显示「继续扫描更早 N 个月」 |
| `index.html` | 新增 `#qHistMore`；`app.js` / `search-history.js` 的 `?v=` 升到 `20261115i` |
| `tests/search-history.test.mjs` | 新增 2.22.1 断言：默认档常量、按钮接线不写死 `__all`、「全部月份」语义保留、`#qHistMore` 存在 |
| `README.md` / `README.en.md` | 覆盖数改为 168,913 条 / 62.5 MB；补 2.22.1 的默认范围与「继续扫描」说明 |

## [2.22.0] - 2026-11-15

> **中版本，理由（规则 ②）**：站内搜索首次覆盖 337 天历史切片（77,256 条），
> 并修掉「归档卡片有 260 条、搜索只命中 3 条」的用户可见错误。

### 问题

`search.json` 只由 `data/archive/` 构建、窗口 62 天，2.21.0 恢复的 08-17~09-18 等
history 切片完全搜不到；窗口内 09-15~09-18 / 09-19 等「页面走 history」的日期，
卡片与搜索条数也不一致（260 vs 3）。

### 先测算再选型（2026-11-15 实测）

| 方案 | 条数 | 原始 / gzip | Fuse（Node 桌面） | 结论 |
|---|---|---|---|---|
| 单文件全量 | 117,124 | 29.08 / **7.83 MB** | 705 ms/次 | 排除：手机每次按键 3~6 s |
| **按月分片** | 77,256（12 片） | 19.60 / **5.42 MB**，单片 0.35~0.55 MB | 27 ms/次 | **采用** |
| 轻量标题单文件 | 77,256 | 13.40 / 4.89 MB | 220 ms/次 | 只省 9%（中文标题压不动），且不能按需 |
| 只补窗口内 20 天 | +4,003 | 2.43 → 2.72 MB | 与现状同 | 作为 D 一并做，但不覆盖 8 月 |

### 改动

| 文件 | 改动 |
|---|---|
| `src/search-history.mjs`（新） | 纯函数：单字母键 → 6 字段、按月分组、chunk/manifest 构建、合并去重、分片校验 |
| `scripts/build-search-history.mjs`（新） | 由 `data/history/*` 生成 `data/search-history/YYYY-MM.json` + `manifest.json`；`--dry-run` / `--check`；单月 gzip 上限 2.5 MB、合计 16 MB（外源补录实测：2026-05 从 0.55 MB 涨到 0.88 MB） |
| `scripts/export-history.mjs` | 索引写完后自动重建搜索分片（`--no-search-index` 可跳过），补录后不会留下「有数据搜不到」的窗口 |
| `src/collect.mjs` | **D**：`search.json` 的日期集合改为 archive ∪ history，窗口内判定复用 `assets/day-source.js` 的 `decideDaySource`，走 history 的日子改从切片取条目；新增 `fromHistory` 字段 |
| `assets/search-history.js`（新） | 前端纯函数：月份倒序、chunk 路径、条目归一化（`_hist`/`h` 标记）、结果合并去重 |
| `assets/app.js` | 搜索后出现「在全部历史中搜索（77,256 条）」按钮 + 月份选择；点击后按月倒序、最多 3 并发、逐月 Fuse、结果追加在近期结果之后并标「历史」；已拉月份内存缓存 |
| `assets/style.css` | 历史检索条与「历史」角标样式 |
| `index.html` | 引入 `search-history.js`，`app.js` / `search-history.js` 资源串 `20261115g` |
| `tests/search-history.test.mjs`（新） | 6 字段同构、按月分组、manifest 覆盖全部月份、分片自洽与 gzip 上限、合并顺序与去重、窗口常量 62 不回退、`search.json` 不混入窗口外条目、`fromHistory` 与规则一致、前端接线与版本串 |
| `tests/search-window.test.mjs` | 断言从「窗口外 break」改为「archive ∪ history 按 searchFrom 过滤」 |

### 行为与边界

- 首屏、首次搜索成本不变：`search.json` 仍是 62 天、约 2.4 MB gzip；历史分片在用户点按钮前**一个字节都不拉**。
- 近期命中原样在前；历史结果追加在后，按月份倒序、月内相关度，id/url 去重，标「历史」。
- 已知代价：全历史一次扫描需拉 12 片、合计 5.42 MB gzip（Pages 实测带宽下约 3~18 分钟）；
  可只选单月（0.35~0.55 MB）。这是静态站 + 无后端的物理上限，已在按钮文案旁以进度提示说明。
- 索引新鲜度：`export-history.mjs` 每次导出后自动重建；若补录走了别的脚本，需手动跑一次
  `node scripts/build-search-history.mjs`，`--check` 会以退出码 1 报「已过期」。

### 上线验收时修掉的两个问题

1. **「历史追加 -3 条」**：`mergeResults` 之前把近期结果也拿去做去重，`search.json` 里本就存在
   16 个重复 id，导致近期结果被删、追加数变负。改为「近期结果原样保留，只让历史结果去重」。
2. **历史结果看不见**：追加在 600+ 条近期结果之后，而列表只渲染 40 条，用户要点十几次
   「加载更早」。现在历史检索后一次性展开全部结果，并在完成时滚到第一条历史命中。

## [2.21.0] - 2026-11-15

> **中版本，理由（规则 ②）**：修复会造成用户可见错误数据——18 个历史日期的归档卡片
> 显示 0~7 条（实际库内 232~329 条），另有 3 天明明有更全的切片却按阈值取了更薄的归档。

### 问题

归档卡片条数取自 `assets/day-source.js` 的选边规则：`archive >= 20` 用归档全文，
否则用历史切片，切片不存在则回落归档。两种情况下规则会选中"更薄的那份"：

1. **占位归档挡住整份切片**：v0.1（`846c1a51`，2026-10-02）与本地试跑
   （`764b5670`，2026-10-05）把只含官方源条目的切片写进 `data/archive/`，
   08-17~09-18 共 18 天只有 0~7 条；2.2.0 的历史导出是 gap-only（archive 有同名文件就跳过），
   2.5.0 又只补了 09-20~10-04，这 18 天一直没有切片 ⇒ 页面回落到薄归档。
2. **阈值挡住了更全的切片**：10-01（31 vs 119）、10-02（122 vs 204）、10-04（103 vs 137），
   archive 够 20 条，但比切片少。

### 改动

| 文件 | 改动 |
|---|---|
| `assets/day-source.js` | 新增最高优先分支 `history > archive → history`；阈值 20 只在切片不多于归档时生效。两条 reason 文案分别对应「占位归档」与「归档比切片薄」 |
| `assets/app.js` | 无 `MacroDaySource` 时的内联兜底规则同步同一顺序（两处必须一致，测试锁定） |
| `index.html` | `day-source.js` / `app.js` 的 `?v=` 提到 `20261115f` |
| `tests/day-source.test.mjs` | 新增 2.21.0 用例：`31/119`、`122/204`、`103/137` 必须走 history；`20/20`、`100/50`、`800/300` 仍走 archive；静态断言锁「h > a 早于 a >= min」与 app.js 兜底顺序 |
| `README.md` | 更新历史切片覆盖（319→337 天 / 72,553→77,256 条）与选边规则；更正「源站不留 30 天以上历史」的不实说法 |

### 数据回填（单独提交 `8ea2b927`）

`node scripts/export-history.mjs --from 2026-08-17 --to 2026-09-18 --include-archived`，
写入 18 个切片、4,703 条；`history/index.json` 337 天 / 77,256 条。逐日条数与 dry-run 预期一致。

| 日期 | 改前 | 改后 | 日期 | 改前 | 改后 |
|---|---|---|---|---|---|
| 08-17 | 6 | 233 | 09-09 | 2 | 305 |
| 08-20 | 2 | 282 | 09-10 | 2 | 291 |
| 08-21 | 2 | 311 | 09-11 | 3 | 322 |
| 08-24 | 1 | 224 | 09-13 | 0 | 113 |
| 08-25 | 1 | 247 | 09-14 | 2 | 248 |
| 08-26 | 1 | 259 | 09-15 | 7 | 260 |
| 08-27 | 3 | 265 | 09-16 | 3 | 323 |
| 08-31 | 1 | 240 | 09-17 | 3 | 227 |
| 09-04 | 2 | 311 | 09-18 | 3 | 242 |

B 类：10-01 31 → 119、10-02 122 → 204、10-04 103 → 137（规则改动，数据未动）。

### 不做的事

- **外源补录暂缓**：实测华尔街见闻 cursor 接口可回溯到约 2026-05-24、东财可翻到 2026-06-05，
  8~9 月还能再补约 4 倍体量（09-15 单日五频道 1,117 条 vs 库内 264 条）；新浪仅约 10 天。
  未获批准，本次不执行。
- **跨日残留不动**：archive 362 条 / history 55 条按新闻日仍跨日，保持原位。
- `search.json` 只由 `data/archive/` 构建，history 切片不参与，无需重建；09-15~09-18 仍在
  62 日搜索窗口内，搜索仍只索引那几天的薄归档（既有设计，未改）。

## [2.20.1] - 2026-11-15

> **补丁版本，理由（规则 ③）**：只改渲染与样式，修正用户可见的排版错位；不动事实字段、不改标签文案逻辑。

### 问题

归档卡片里 `跨日` / `晚到` / `补写` 这类状态标签独占一行，带标签的卡片比邻居高 32px。
网格把同一行拉平后，虚线与「今日主线…」被整体下推，同行卡片参差；没有早报摘要的日子
（如 10-31、10-28）连虚线都没有，是第二层错位。

### 改动

| 文件 | 改动 |
|---|---|
| `assets/app.js` | 新增 `metaRow(count, tags)`：条数与状态标签同一行，标签放进右对齐的 `.day-tags`；无早报卡片补一个 `.day-blank` 底部空槽 |
| `assets/style.css` | `.day` 改为纵向 flex 骨架（日期行 / 条数+状态行 / 弹性空隙 / 底部块）；`.day-brief` 与 `.day-blank` 都 `margin-top:auto` 沉底并共用同一套虚线 + 内边距，保证同一网格行虚线落在同一条水平线上；`.day-tag` 去掉 `margin-top` |
| `index.html` | `?v=` 提到 `20261115d` |
| `tests/briefing-ui.test.mjs` | 锁定骨架结构：meta 行、右对齐容器、空槽块、两处 `margin-top:auto` |

### 线上实测（Edge / 1280×900，Playwright 量 `getBoundingClientRect`）

| | 改前（2.20.0） | 改后（2.20.1） |
|---|---|---|
| 11-12 / 11-11 卡片高 | 142px（标签独占一行） | 109.89px |
| 11-10 / 11-09 / 11-08 卡片高 | 110px | 109.89px |
| 同行虚线 y | 2683 vs 2651（差 32px） | 全部 430.58（同一条线） |
| 无早报卡片（10-31 / 10-28） | 无虚线 | `.day-blank` 空槽，虚线与邻居差 0.01px（787.19 / 787.20） |
| 标签与条数 | 标签在条数下一行（tagY − countY = 28px） | 同行：countY 407.27 / tagY 406.36 |
| 390 宽窄屏 | — | 条数不换行（`397 条` 高 19px），标签与条数间距 70px |

## [2.20.0] - 2026-11-15

> **中版本，理由（规则 ②）**：修复会造成用户可见错误显示的缺陷——补写早报在归档页可能
> **整块隐形**（卡片既无摘要也无展开入口），以及索引在标签页内被永久记忆导致新产物看不到。
> 不是纯文案纠错（规则 ③）。

### 背景（2026-11-15 01:00 用户反馈）

10-30 的补写早报发布后，用户在归档页只看到 `2026-10-30 新闻日 1070 条`：
既没有 `补写` 标签，也没有「今日主线 · 展开」入口。逐项排查结果：

| 检查项 | 实际值 |
|---|---|
| 线上 `data/index.json` 的 10-30 条目 | `count:1070, hasBriefing:true, briefLine:"今日主线是海外紧缩预期再起…", source:"ai", briefBackfill:true` |
| 线上 `data/history/index.json` | 覆盖 `2025-11-02 ~ 2026-10-04`，**不含** 10-30；10-30 走 archive 分支（`count 1070 ≥ 20`，阈值见 `assets/day-source.js`） |
| `data/briefings/2026-10-30.json` | HTTP 200 |
| 无头浏览器（带 cache-buster 打开线上归档页） | 卡片 `2026-10-30 新闻日 1070 条 补写`，展开后 `当日早报 · 10 条 · 00:51 生成 · 覆盖 10-29 08:00 – 10-30 09:00` + 10 条 + 4 观察项 |

结论：**数据与代码都没错，用户看到的是发布前的旧渲染**（两种成因都会出现完全相同的症状，
因为发布前那条索引里 `hasBriefing` 与 `briefBackfill` 都不存在）：
① `loadIndex()` 把索引在内存里永久记忆，标签页开着时切到归档页不会重新取；
② `data/index.json` 走 HTTP 强缓存（Pages `max-age=600`），发布后 10 分钟内普通刷新可能仍是旧副本。

### 改动

| 文件 | 改动 |
|---|---|
| `assets/app.js` | `loadIndex()` 改为「60 秒内复用 + 过期用 `no-cache` 条件请求重新校验」，重新校验失败时回落旧索引；归档页的早报元数据（`hasBriefing`/`briefLine`/`briefBackfill`/`source`）改为**一律取主索引**，只有 `count` 按分支取 |
| `tests/briefing-ui.test.mjs` | 锁定上述两条：主索引优先、索引 60 秒后重新校验 |
| `index.html` | `app.js` 的 `?v=` 提到 `20261115b` |

### 为什么「历史切片分支」也必须取主索引

归档页对 `archiveCount < 20` 的日子会改用 `data/history/*.json` 的切片（`day-source.js` 阈值 20）。
`history/index.json` 里的 `hasBriefing` 是 `export-history.mjs` **导出那一刻**拍的快照，而 `publish`
只更新主索引。于是「归档条数不足 + 走 history 分支」的日子，补写后仍然读不到早报标记。
当前数据里有 10 个这样的日子（`2026-09-21`~`09-26`、`09-28`~`09-30`、`10-03`，归档条数 1~13、
历史切片 94~293 条），它们一旦补写就会踩到这个坑。修复后条数仍按分支取，早报标记只看主索引。

### 生成时间分档：按时 / 同日明显晚到 / 跨日 / 补写

旧表达只给时分。11-14 的卡片写「当日早报 · 10 条 · 00:12 生成 · 覆盖 11-13 08:00 – 11-14 09:00」，
而它实际是 **11-15 00:12** 生成的（晚 15 小时 12 分）——读者会读成 11-14 凌晨，跨日迟到完全静默。

判据：以「该新闻日 `D` 的 09:00」为预期时刻（cron `0 9 * * *`）。四档互斥，优先级从高到低：

| 档位 | 判据 | 展示 | 依据 |
|---|---|---|---|
| `backfill` | 产物带 `backfill` 章 | `补写于 11-15 00:51` | 补写是事后追认，**不是迟到**，所以不写「晚到」 |
| `late-cross` | 实际生成日 > `D` | `11-15 00:12 生成 · 跨日 晚到 15 小时 12 分` | 必须带日期，否则与 `D` 日当天分不开 |
| `late-same` | 同日，晚于 09:00 超过 30 分钟 | `18:43 生成 · 晚到 9 小时 43 分` | 30 分钟 ≈ 实测正常批次最坏值（09:11）的近 3 倍，队列抖动不误报 |
| `on-time` | 09:00 起 30 分钟内 | `09:04 生成` | 正常情况不加噪音 |

历史扫描（15 份早报，`endedAt || generatedAt` 对比 `D 09:00`）：

| 档位 | 日子 | 实际时刻 / 晚到 |
|---|---|---|
| 补写 | 2026-10-30 | 11-15 00:51 补写（pre-era） |
| 跨日 | 2026-11-14 | 11-15 00:12，晚 15 小时 12 分 |
| 同日晚到 | 2026-11-11 / 11-12 / 11-01 | 18:43（9h43m）/ 13:22（4h22m）/ 12:12（3h12m） |
| 按时 | 11-02 ~ 11-10、11-13（10 份） | 09:02 ~ 09:11 |

| 文件 | 改动 |
|---|---|
| `assets/brief-timing.js` | 新增纯函数 `briefTiming` / `bjStamp` / `lateSpan`（UMD，可单测），一律按北京墙钟 |
| `assets/app.js` | 卡片加 `晚到` / `跨日` 标签与 `brief-late` 信息行；页脚今日 token 改走同一分档，晚到时为棕色；「已补写」时刻带日期；制度起点排除补写产物 |
| `assets/style.css` | 新增 `.day-tag.late`（暖色实线，与补写的虚线中性框区分）、`summary.brief-late` |
| `src/brief-meta.mjs` / `src/collect.mjs` | 索引派生 `briefAt` 与 `briefBackfill` —— 采集器每轮会重建日条目，漏掉这两个字段，补写标记与时间判定会在下一轮采集后消失 |
| `scripts/briefing/core.mjs` | `briefEraStart` 跳过带 `backfill` 章的产物（补写不得把制度起点往前推，否则 10-31 会冒出假的「缺失」） |
| `scripts/briefing/pipeline.mjs` | `patchIndexDoc` / `patchIndexFiles` 写入产物实际生成时刻 `briefAt` |
| `data/index.json` | 15 条早报补 `briefAt`（派生自产物，非手工事实） |
| `tests/` | 新增 `brief-timing.test.mjs` 七组用例；core / pipeline / ui 各补回归 |

## [2.19.0] - 2026-11-15

> **中版本，理由（规则 ①）**：新增用户可见的状态与能力——页脚能显示「上一条历史缺口」
> （补写中 / 缺失 / 已补写），归档卡片能显示 `补写` 与 `缺早报` 标签；同时新增
> 「按历史日的新闻切片补写」这条可用能力（含边界守卫）。
> 不是文案纠错（规则 ③），也不是纯内部重构。

### 背景

2026-11-14 上游（MiniMax）服务不稳定，当天早报没有生成。但页脚只表达「今天」的
生成状态，于是「昨天该有却没有」在页面上没有定义：读者只看到今天没早报，
昨天的缺失是隐形的。同时 `ensure` 虽然早就有 `--backfill-from/--backfill-to`，
但它没有边界、没有来源标记，补写出来的产物与当天自然生成的产物在站点上无法区分。

### 补写边界（三条同时成立才算「预期内应有」）

| 判据 | 依据 | 不满足时 |
|---|---|---|
| `D < 今天`（新闻日口径，08:00 换日） | 今天由 09:00 链路负责，混进来会让今日早报有两个来源 | 拒绝：`includes-today` |
| `D >= 早报制度起点` | 起点 = 最早一份**完整**早报的日子（从 `data/briefings/` 推导，现为 2026-11-01）。制度前没有「应当有」的约定 | 不算缺失、不进页脚；显式指定仍可补写，记 `kind:'pre-era'` |
| `D` 当天有新闻（`index.json` 的 `count > 0`） | 没有新闻就写不出早报，那是合理空缺 | 记 `gap:'no-news'`，**不生成任何产物** |
| 且 `D >= 归档起点`（现 2026-08-17） | 早于归档起点一条新闻都没有，切片为空 | 拒绝：`before-archive` |

### 改动

| 文件 | 改动 |
|---|---|
| `scripts/briefing/core.mjs` | 新增 `briefEraStart` / `archiveSpan` / `scanGaps` / `guardBackfill`；`updateStatus` 改为**刚写入的那一天永不被 trim** |
| `scripts/briefing/pipeline.mjs` | `publishRun({backfill})` 给产物盖 `backfill:{kind,at,note}`；`patchIndexDoc` 写 `briefBackfill`；`prepareArgs` 透传 `--backfill-kind` |
| `scripts/briefing/publish.mjs` | 新增 `--backfill-kind`；未传时回落读该日状态记录 |
| `scripts/briefing/prepare.mjs` | 新增 `--backfill-kind`，写进状态记录（跨进程传给 publish） |
| `scripts/briefing/ensure.mjs` | `--backfill` 先过守卫、按日定 `gap`/`pre-era`、无新闻只记 `no-news`；补写的 publish 改走 `publishRun`（旧路径不补索引）；自动路径的缺口判定从 `scanMissed` 换成 `scanGaps` |
| `assets/app.js` | 页脚新增「上一条缺口」token；归档卡片加 `补写` / `缺早报` 标签；索引 `briefBackfill` 透传 |
| `assets/style.css` | 新增 `.day-tag.backfill`（中性虚线框） |
| `index.html` | `app.js` / `style.css` 的 `?v=` 提到 `20261115a` |
| `README.md` | 补「历史缺口与按日补写」一段 |

### 关键修正：状态 trim 会把补写记录自己删掉

`updateStatus` 原实现按日期排序后 `shift()` 掉最老的键，只保留 14 天。
补写一个 30 天前的日子时，记录写进去的同一次调用就被删掉，等于补写状态永远读不到。
现在只淘汰「不是本次写入日」的最老键，总量仍是 14 天（写入日占一个名额）。

### 改动前后对照

| 情形 | 改动前 | 改动后 |
|---|---|---|
| 11-14 有 361 条新闻、无早报（今天是 11-15） | 页脚只显示今天的状态，11-14 的缺失不可见；归档卡片与平时一样 | 页脚多一段 `早报 11-14 缺失`（棕，title 给出补写命令）；卡片带 `缺早报` 标签 |
| 11-14 已 `prepare`、等待定稿 | 无任何提示 | `早报 11-14 补写中`（棕） |
| 11-14 已补写完成 | 页脚无从分辨它是补写还是当天生成 | 页脚 `早报 11-14 已补写 21:07`（绿，仅 48 小时内）；卡片带 `补写` 标签；产物自带 `backfill` 章 |
| 制度起点之前的日子（如 10-30） | 旧 `scanMissed` 会把它们标成 `missed`，页面上像"缺失" | 不算缺口、不标 `missed`；显式补写时记 `pre-era` |
| 该日 `count = 0` | 旧逻辑同样标 `missed` | 记 `no-news`，不生成、不告警 |
| `--backfill-from 2026-08-01`（早于归档起点） | 会一路跑到 `emptyInputError` | 直接拒绝并说明「没有任何新闻可切片」 |
| `--backfill-to 今天` | 会与 09:00 链路争同一份产物 | 拒绝：`includes-today` |

### 测试

全套 **396 项通过 / 0 失败**（51 个测试文件；389 基线 + 7 项新增）。
新增：trim 保活、缺口三判据、制度起点/归档跨度、补写守卫、`gap`/`pre-era` 盖章、
非法 kind 不盖章、前端四条静态断言（制度起点推导、三态文案互斥、卡片标签、索引透传）。
实跑 `--dry-run` 验证四个边界：`11-14 → prepare/gap`、`10-30 → prepare/pre-era`、
`08-01 → before-archive`、`08-18（无新闻）→ no-news 跳过`。未改 `data/`。

## [2.18.1] - 2026-11-13

> **补丁位，理由**：快照门禁脚本的硬编码 key 清单没跟上新增标的；本版改为自动派生并补测试。
> 无用户可见变化，不改任何快照数据。

### 核查结论：a100 会进 pm / am 快照

- 生成路径：`src/snapshot.mjs` 的 `buildTargets()` 直接遍历 `INDICES`（`src/sources.mjs:545`
  有 `a100`），a100 自动进入集合；`snapshotTargets('pm')` 只额外排除 `market === 'IN'`。
  **不存在单独的指数硬编码名单。**
- 实证（临时目录复制 `src/` 后用当前 main 代码生成，未写真实 `data/`）：
  - pm：76/76 项有价、0 缺失；`a100` 收 **3851.08**（`priceSource=dailyK`，
    `asOf=2026-11-13T15:00:00+08:00`，-0.70%），通过 `check-pm-gate`；
  - am：72/77 项有价（5 个失败是东财主机在连续请求后熔断，与 a100 无关）；
    `a100` 3873.04（`kline5m`，`asOf=11:30`）。
- `data/snapshots/2026-11-13_pm.json` / `_am.json` 仍**没有 a100**：它们生成于 12:14/16:14，
  而 a100 代码 19:39 才进 main（2.17.0 的 7 个美元对同理）。按约定**不回填**，缺口保留。

### 修复：门禁 key 清单不再硬编码

- `scripts/check-pm-gate.mjs` 原为 `checkPmKeys(doc, ['csi300','hsi','hs_tech','sge_au9999'])`，
  a100 不在清单内 ⇒ 新快照即使漏了 a100，门禁也照样通过。
- 新增 `pmGateKeys(doc)`（`src/pm-gate.mjs`）：固定 4 个 + **快照内实际出现的全部 A 股指数**；
  旧快照里没有的 key 不会被凭空要求（`--date 2026-11-06` 实测仍通过）。
- 前端不读快照（`assets/` 内无 `snapshot` 引用），行情卡走 `quotes.json`，
  其中 a100 有价已有既有测试覆盖。

### 测试

- `tests/snapshot-closed.test.mjs`：所有 `INDICES` 都在 am 集合、pm 仅排除印度；
  a100 的 `secid/tx/market` 齐全；am 与 pm 的唯一差异是印度。
- `tests/pm-gate.test.mjs`：`pmGateKeys` 自动纳入 a100、排除 portfolio、不追溯旧快照。
- 全量：**387 项通过 / 0 失败**。

## [2.18.0] - 2026-11-13

> **中版本，理由**：修复用户可见的错误数据 —— 中证A100 / 沪深300 的早期 K 线把 `o=h=l=0`
> 当成真实高低，y 域被拉到 0，整段历史被压成一条水平线（成交量显示 `—`）。

### 问题与范围

- 根因：新浪长历史接口 `CN_MarketData.getKLineData` 对 2005 年底之前的中证指数只返回
  `open/high/low="0.000"`、`volume="0"`，只有 `close` 有效；采集侧是**原样忠实转换**，不是写坏。
- 受影响（实测逐根核对）：
  - `a100_full.json` **726 根**（2003-01-02 ~ 2005-12-30）；
  - `csi300_full.json` **721 根**（2002-01-04 ~ 2004-12-31），并被周/月直接取数传染：
    `csi300_1w.json` **150 根**、`csi300_1M.json` **36 根**。
- 其他源补不到该区间（已实测）：东财 `dktotal=4972`、最早 2006-05-29，指定 `beg=20030101` 返回空；
  腾讯指定日期区间 `day:[]`；网易 502；同花顺 `hs_000903` 是深市个股。**⇒ 不造值，保留并标记。**

### 标记格式（数据层）

- 判定：`o=h=l=0` 且 `close > 0`（收盘也是 0 的 bar 整根无效，不按 closeOnly 原谅）。
- 对象行 `{t,o,c,h,l,v}` → `z: 1`；紧凑数组行 `[t,o,c,h,l,v]` → 第 7 位 `1`。
- 共享实现：`src/kline-guard.mjs` 的 `isCloseOnlyBar` / `markCloseOnly` / `markCloseOnlyBars`。
- 周/月/年聚合同口径向上传递：**整桶全部 closeOnly 才带 `z`**，混桶不标（避免把 0 当真实高低）。

### 防回归：检测与标记落在写库那一环

- `src/collect.mjs`（日/周/月）、`scripts/update-kline-full.mjs`（全量）、
  `scripts/update-kline-last.mjs`（盘中增量）、`src/portfolio-collect.mjs`（国债日K）
  在写盘前统一调用 `markCloseOnlyBars`，并打印 `🏷 N 根「仅收盘」已标记 closeOnly`。
- 新增 `tests/kline-close-only.test.mjs`（8 项）：判据、两种标记格式、幂等/去标记、
  四处写库点接入、聚合传递、前端兼容、落盘根数与区间、
  **全库扫描「未标记的 `o=h=l=0` 且收盘有效」必须为 0**（data/kline 含 min/ 共 245 个文件）。

### 前端（`assets/kline.js` / `assets/market.js`）

- `setData` 统一归一化：认 `z:1`、认数组第 7 位，也认**旧文件/直连源没有标记**但
  `o=h=l=0 && c>0` 的 bar（向后兼容，不报错、不画空白）。
- y 域只用收盘价，不再被 0 拉平；closeOnly 画成短横线（颜色按与上一根收盘比较），不画影线/实体/成交量。
- 浮窗：开/高/低显示 `—`、量 `—`，并加一行「仅收盘价（开高低/成交量无数据）」；
  首根没有上一根时涨跌基准取自身收盘，避免 `o=0` 算出 `+∞%`。
- 全量文件解析读取第 7 位标记；前端周/月/年兜底聚合同样传递 `z`。

### 数据迁移

- `a100_full` / `csi300_full`：重跑生成器，标记自然落盘（726 / 721 根，数值与根数未变）。
- `csi300_1w` / `csi300_1M`：复跑被短覆盖守卫拒绝（源侧现在只回 1114 / 263 根，短于现有文件），
  改用同一份共享函数原地补标（150 / 36 根），**数值一字未改**。
- `csi300.json` 复跑时源侧刷新了 2026-11-06 一根（小数位与成交量量纲：`19,215,201,200 → 192,152,012`，
  与 a100 同期同量纲一致）；其余标的的数据未做任何改动。
- `worker/worker.js` **未改动**，本次不需要 `wrangler deploy`。

### 版本

- `index.html` 全部 `?v=` 升到 **`20261113c`**。
- 全量测试：**385 项通过 / 0 失败**。

## [2.17.0] - 2026-11-13

> **中版本，理由**：新增 7 个对用户可见的外汇标的（行情卡 / 搜索 / 日周月 K / 分钟 K / 快照），
> 并修掉「周末一整片显示延迟」的用户可见错误状态。

### 新增标的：美元兑各主要货币（7 个，`FX` 分组）

`eurusd` 欧元/美元、`gbpusd` 英镑/美元、`usdjpy` 美元/日元、`usdkrw` 美元/韩元、
`audusd` 澳元/美元、`usdcad` 美元/加元、`usdchf` 美元/瑞郎。

- 源：东财 `119.*`，**报价与 K 线同一 secid 同源**，4 位小数（实测报价与 5 分钟末根差 0.001%）。
- 历史（实测）：日 K 7252 / 9728 / 8982 / 7827 / 8982 / 8975 / 8979 根，最早 1989-07-17。
- **只用市场惯例方向**：`119.USDEUR`（2953 根，2013 起）、`119.USDGBP`、`119.USDAUD`
  （各 1999 根，2019-03-15 起）历史短一个数量级，刻意不接。
- 组内顺序（用户指定）：美元指数 → 离岸人民币 → 中间价 → 7 个美元对 → 人民币交叉盘，
  由 `assets/app.js` 的 `FX_ORDER` 固定，不依赖服务端返回顺序。
- 命名防误读：`usdjpy` 的 K 线注记明确写「1 美元兑日元，与 100日元/人民币单位不同」。

### 口径统一：FX 日切固定 22:00 UTC（北京 06:00）

- 新增 `src/fx-calendar.mjs` 作为**唯一真源**，`kline-finalize` 与 `snapshot` 都从它派生：
  - 删掉 `snapshot` 的 `FX: '05:00+1'` 硬编码 → `FX_BAR_CLOSED_AT`；
  - 删掉 `kline-finalize` 的 `FX: closeHm 0`（北京自然日）→ `FX_DAY_CUT_BJ_MINUTES`（360）。
- 实测依据：东财 `119.USDJPY` 的 `2026-11-13` 日 K 开盘 159.8570 == 当天 `06:01` 的 1 分钟 K 开盘；
  而 `00:00` 的 5 分钟 K 开盘是 159.9148。`133.USDCNH` 同样。
- **影响**：D 日 bar 不再在 00:00 被误判「已定稿」，源侧 00:00–06:00 的行情会正常并入。
- `usdcny` 历史缺口核对：对比近 80 个交易日，本地与源侧 **0 处不一致**（仅今天未收盘那根
  与实时价不同，属预期），历史数据未做任何改写。
- 待复核（写进 `docs/fx-day-cut.md`）：2027-03 美国转夏令时后第一周，用「日 K 开盘 vs 05:01/06:01
  的 1m 开盘」复核源端是否改为 21:00 UTC；若是，改 `fx-calendar` 一处即可。

### 分钟 K：服务端预生成

- 5 个人民币交叉盘接入新浪 `NewForexService.getMinKLine`（与日线/报价同源）：
  1/5/15/30/60 分钟全部可用，单次硬上限 1000 根，回溯 1 天 ~ 8 周。
- 7 个美元对走东财分钟，预生成 **5m + 30m**；60m/15m/1m 不预生成（压住单轮请求数）。
- **纠正错误结论**：`assets/market.js` 里「新浪外汇只有日线，没有分钟级数据」是错的，
  实测分钟接口一直都在，已删除该断言与 5 条 `NO_MINUTE_REASON`，改为 JSONP 直连 + 本地兜底双路径。
- 请求预算：东财 27 → **41 次/轮**（历史限流事故阈值约 35 次/轮，现 4s 间隔）；
  新浪 15 次/轮不占东财额度。超限时的降级方案见 `docs/fx-day-cut.md` 第 4 节。

### 休市状态：FX 周末不再显示「延迟」

- `assets/quote-status.js` 新增 `CONTINUOUS_SESSIONS.FX`（周一 06:00 开盘 → 周六 06:00 收盘，
  `tail: 360`、`openWeekday: 1`），并新增 `cfgFor()` 让 sessionAt / lastCloseBefore 等函数回落到它。
- **刻意不并入 `MARKET_SESSIONS`**：`kline-finalize` 以「是否在 MARKET_SESSIONS 里」区分交易所日线
  与 24h 市场日线，并进去会让 FX 的定稿走错分支。
- 显示差异：周六 12:00 / 周日 / 周一 03:00 → 由「延迟」变为「已收盘」；周一 06:00 后拿到新价 → 「实时」。
- 顺带修正 K 线头部：FX 在 06:00 之前，「今天那根」仍属昨天，会标为盘中未定稿而不是已收盘。

### 快照

- FX 纳入 `NO_SESSION_TARGET`：am 快照不再把外汇记成 `missing`，取 06:00 切日后的上一根日 K，
  注记「该市场无上午盘概念」。
- 2026-11-13 的历史快照不回填、不重写（与 A100 的处理一致），缺口如实保留。

### 测试

- 新增 `tests/fx-calendar.test.mjs`（8 项）：单一真源派生、06:00 前后「最近已收完 bar」、
  kline-finalize/snapshot 同源、前端时段交叉校验、周末三态、7 对配置与反方向排除、
  分钟源与预生成清单、错误结论已删除。
- 更新 `tests/kline-finalize.test.mjs` 的 FX 断言到 06:00 口径；
  `tests/index-sensex-vnindex.test.mjs` 改为锁定外汇块顺序。
- 全量 `node --test "tests/*.test.mjs"`：**377 项通过 / 0 失败**。

### Worker

- `worker/worker.js` 的 `INDICES` 补 7 个美元对（用于 `/kline?key=`）。
  **本次改动需要 `npx wrangler deploy` 才在 Worker 侧生效**；站点本身不依赖 Worker
  （前端直连东财 + 本地兜底），读者侧不需要等部署。

## [2.16.0] - 2026-11-13

> **中版本，理由**：新增 1 个对用户可见的标的（中证A100），行情卡 / 搜索 / K 线 / 快照链路全部接入。

### 新增标的：中证A100（`a100`）

- **代码以官方口径核实，未凭记忆**：中证指数有限公司 `000903`（原「中证100」，后更名中证A100）。
  - 东财 suggest：`Code=000903 / Name=中证A100 / QuoteID=1.000903 / Classify=Index / MktNum=1`；
  - 腾讯 `sh000903`：`1~中证A100~000903~3851.08~3878.28~3884.08…`，2026-11-13 收 **3851.08（-0.70%）**；
  - **不是**深市同号个股：`1.` 前缀与两源名称双重确认。
- 位置：`INDICES` 中紧邻中证A500（上证50 → 中证A500 → **中证A100** → 中证500），分组顺序由配置决定，前端不另外排序。
- 价格按 **2 位小数**显示（指数默认精度，未标注 `decimals`，与沪深300 / 中证500 一致）。
- 接入面：`src/sources.mjs` `INDICES`、`assets/market.js` `META` / `TX_CODE` / `SINA_CODE`、
  `assets/app.js` `CODE_MAP`（000903）/ `MKT_ALIAS`、`worker/worker.js` `INDICES`。
- 搜索命中：`中证A100` / `A100` / `000903` / `中证` / `宽基`。

### 落盘

- 日 K **4972 根**、周 K **1046 根**、月 K **247 根**；全量日 K **5793 根（2003-01-02 起，新浪财经）**。
  年 K 由月 K 聚合，不单独生成。
- `data/quotes.json` 70 项，`a100` 有价（3851.08，`source=eastmoney`）。
- **快照定案：历史不回填、不重写。** 2026-11-13 的 pm 快照在接入前已生成，**不含 `a100`**，
  该缺口如实保留；2026-11-14 起 am/pm 自动包含。分钟 K 按现有规则不预生成（CN 指数走客户端源）。

### 文档订正（2.15.0 遗留）

2.15.0 只更新了 CHANGELOG，README 的计数与名录没跟上，本次一并订正：
行情标的 `62 → 70`（`23 指数 + 32 ETF + 7 组合` → `26 指数 + 32 ETF + 12 组合`）、
批量行情 `56 → 59`、K 线 `29/30 → 36`、`/kline` 覆盖 `23 → 26` 指数、CN 备用源 `10 → 11` 指数；
指数名录补上遗漏的 `dxy`（美元指数）与 `usdcny`（离岸人民币）两行，中间价不再写「东财离岸价兜底」。

### 资源版本

`index.html` 的全部 `?v=` 统一升到 **`20261113a`**。2.15.0 改过 `app.js` / `market.js` / `kline.js`
却没升版本，读者会一直用缓存里的旧脚本、看不到新增的外汇卡 —— 本次一并修掉。

### 测试

- 新增 `tests/index-a100.test.mjs`（5 项）：INDICES 字段与位置、前端/Worker 映射、K 线文件与起点、
  quotes 有价且总数与 `snapshotTargets('am')` 自洽、2026-11-12 pm 不含 `a100`（不回填定案）。
- 断言只钉不变量与下界（根数下限、起点日期），不钉精确根数与末根日期。
- 全量 `node --test "tests/*.test.mjs"`：**370 项通过 / 0 失败**。

## [2.15.0] - 2026-11-12

> **中版本，理由**：新增 7 个对用户可见的标的（美元指数 + 5 个人民币交叉盘 + 官方中间价独立卡），
> 并把行情/K 线显示精度改为按源精度分级。属于「新数据源 / 用户能看到新东西」，不是补丁。

### 拆卡：离岸人民币 vs 官方中间价（回应「6.67 / 6.72 差 0.05」）

根因确认：**这两个数从来不是同一条序列**——日 K 走东财 `133.USDCNH`（离岸，11-12 收 6.67xx），
而那张卡片显示的是中国货币网**官方中间价**（11-12 为 6.7174）。卡片名叫「人民币中间价」、
K 线却是离岸价，两者相差约 0.8%，不是四舍五入误差，也没有哪条链路取错值。

- `usdcny` → 改名**「离岸人民币」**：报价改东财 `133.USDCNH`（与 K 线同源同品种，4 位小数）；
- 新增 `usdcny_mid` **「人民币中间价」**：仍取中国货币网 `ccpr.json`（每交易日 09:15 一个值），
  前端 `noHistory` 如实说明「没有历史序列」——**不画空图框、也不用离岸价顶替**；
- 删除原 `fetchUsdcny()` 里「取不到中间价就用 CNH 兜底 + note='estimated'」的分支：
  那正是把两个价格混在一张卡里的来源。

### 外汇扩军 + 美元指数

| key | 显示名 | 报价源 | 显示精度 | K 线源 / 历史起点 |
|---|---|---|---|---|
| `dxy` | 美元指数 | 东财 `100.UDI` | 2 位 | 东财 `100.UDI`，日/周/月/分钟齐全（日线 1986 起） |
| `usdcny` | 离岸人民币 | 东财 `133.USDCNH` | 4 位 | 东财 `133.USDCNH`（与报价同源） |
| `usdcny_mid` | 人民币中间价 | 中国货币网 `ccpr.json` | 4 位 | **无历史**（`noHistory`） |
| `eurcny` | 欧元/人民币 | 新浪外汇 `fx_seurcny` | 4 位 | 新浪外汇日线，2008-09 起 4,718 根 |
| `gbpcny` | 英镑/人民币 | 新浪外汇 `fx_sgbpcny` | 4 位 | 日线，2014-11 起 3,710 根 |
| `jpycny` | 100日元/人民币 | 新浪外汇 `fx_sjpycny`（×100） | 4 位 | 日线，2014-11 起 5,178 根 |
| `krwcny` | 100韩元/人民币 | 新浪外汇 `fx_skrwcny`（×100） | 4 位 | 日线，2014-11 起 3,966 根 |
| `audcny` | 澳元/人民币 | 新浪外汇 `fx_saudcny` | 4 位 | 日线，2014-11 起 3,758 根 |

- 日元/韩元按 **100 单位**报价，K 线 OHLC 同步 ×100（`fxUnit`），与官方中间价「100 日元 / 100 韩元」一致；
  卡片名直接写成「100日元/人民币」，不用读者自己换算。
- 新浪实时 `hq.sinajs.cn` 实测**不带 Referer 返回 403**（浏览器直连同样 403）⇒ 交叉盘报价只能服务端采集，
  卡片状态如实显示「本地快照」（15 分钟一轮），不假装实时；5 个 key 共用一次请求。
- 交叉盘 K 线走新浪外汇 JSONP（实测回调名可自定义、不带 Referer 也 200），只有日线；
  分钟级无源，`NO_MINUTE_REASON` 如实说明。字段序实测为 `date,open,low,high,close`。

### 显示精度：按源精度分级（不再全局 `toFixed(2)`）

- `assets/market.js` 的 META 增加 `decimals`，`getDecimals(key)` 默认 2；
- 4 位：`usdcny` / `usdcny_mid` / 5 个交叉盘 / `cgb_1y`；
  2 位：`dxy` / 全部指数 / 伦敦金银 / 布伦特 / 上海金；
- 行情卡价格与涨跌额、K 线弹窗价格、K 线轴标签 / 均线图例 / 十字线 OHLC 全部读该精度；
  **涨跌幅仍固定 2 位**；`quotes.json` 与 K 线文件里的数值不改（源精度原样落盘）。

### 快照

`usdcny_mid` 与 5 个交叉盘按现有规则进入 am/pm 目标：中间价按 09:15 发布节奏取当日值；
交叉盘 24 小时连续，`note` 标注「24小时连续交易，非收盘价」（与 xau 同口径）。
`dxy` / `usdcny` 走指数分支，新增 `BAR_CLOSED_AT.FX = '05:00+1'`（纽约收市），
保证 12:05 / 16:12 取到的是**上一根已收完**的日 K，不会把盘中值当收盘。

### 数据

`data/kline/{dxy,usdcny,eurcny,gbpcny,jpycny,krwcny,audcny}.json` 与其 `_1w` / `_1M`
按仓库采集流程重新生成，`data/quotes.json` 补入 7 个新 key（单独数据提交）。

## [2.14.1] - 2026-11-12

> **补丁位，理由**：2.14.0 修好了日 K，但 `xau_1w` 仍被守卫整体拒绝 ——
> 新浪外盘日线**起点**从 2006-11-10 后移到 2006-11-13，聚合出的周 K 比现有文件少最左 1 周，
> 且旧文件尾部还留着前几次 merge 产生的「周内日 bar」。这是同一冻结缺陷的残留，不是新功能。

### 守卫新增「左端缺失」并集规则

`decideBars` 原来对「新首根更晚且更短」一律 `reject('shorter')`。现在先尝试并集，
**同时满足**以下三条才放行，否则照旧拒绝（reason 单独区分，便于排查）：

| # | 条件 | 不满足时的 reason |
|---|---|---|
| 1 | 重叠区间逐根一致（时间键相同则 OHLC 必须完全相同，不是只比日期） | `shorter-overlap-mismatch` |
| 2 | 新序列右端不落后于现有末根（`newLast >= oldLast`） | `shorter-right-behind` |
| 3 | 新序列覆盖现有序列 ≥ 80%（`LEFT_MERGE_MIN_COVERAGE`） | `shorter-too-partial` |

> 第 3 条是「源端只回几十根的真短序列仍必须拒绝」的必要条件：一条干净的 30 根尾巴
> 同样满足条件 1、2，只有覆盖率能把它和「只少几周」区分开。阈值写死在
> `src/kline-guard.mjs` 的 `LEFT_MERGE_MIN_COVERAGE`。

放行时 `action='merge'`、`reason='left-edge-merge'`，按时间键并集（保留旧的左端历史，
不覆盖任何已有 bar，成交量仍走 `preserveVolumes`）。`collect.mjs` 与
`update-kline-minute.mjs` 的拒绝日志改为输出真实 reason，不再一律写 `shorter`。

**真实结果**：`data/kline/xau_1w.json` 由「1,047 根 / 被拒」→ **1,048 根 / 末根 2026-11-12**
（`1w:1048/merge`）；`xau_1M.json` 同样 `247/merge`。

**影响面（所有 `decideBars` 调用方）**

- 日/周/月（`src/collect.mjs`）与 `_full`（`scripts/update-kline-full.mjs`）：取消上限后
  新序列是全量，通常走 accept/merge，不进入这条分支；
- 分钟 K（`scripts/update-kline-minute.mjs`）：滚动窗口若只丢掉最左几根，现在会并集保留
  历史而不是整轮拒绝 —— 这是修正，不是放宽：覆盖率 < 80%、重叠不一致、右端更旧仍然拒绝；
- `scripts/backfill-cgb1y.mjs`：同一守卫，行为一致。

**已知残留（未动，等指令）**：`xau_1w` 尾部有 2026-11-04 / 11-05 / 11-09 / 11-10 四根
「周内日 bar」——是历史上多次 merge 累积的产物，不是本次规则引入。并集规则会保留它们；
清理属于改动历史数据，按约定先停下。

## [2.14.0] - 2026-11-12

> **中版本，理由（规则 ②）**：修复会让用户看到错误/缺失数据的缺陷 ——
> `data/kline/usdcny.json` / `xau.json` 自 2026-11-04 起冻结在 11-04（日更整轮被「短覆盖」守卫拒绝），
> 且 FX / CMDTY 因没有 `MARKET_SESSIONS` 配置而永远走不到收盘定稿。两者都是用户可见的数据缺失。

### 1) K 线日更冻结：取消根数上限（不再固定 limit=1000）

**根因（两条同时成立，缺一不可）**

| # | 位置 | 事实 |
|---|---|---|
| 1 | `src/collect.mjs` KLINE_SPEC | 日 K 固定 `limit=1000`；`update-kline-last` 每天再 upsert 一根 ⇒ 文件 1,001 根 |
| 2 | `src/kline-guard.mjs` `decideBars` 规则 1 | 新序列首根更晚且更短 ⇒ `reject('shorter')`，**每天整体拒绝** |

证据：两个文件的 `generatedAt` 都停在 `2026-11-04T09:04:25.250Z`（commit `43d556b2`）；
实跑 `scripts/update-kline-last.mjs` 输出「更新 9 个 · 跳过 20 个」，usdcny/xau 在跳过里。

**修改**：KLINE_SPEC 的日/周/月一律按 `KLINE_NO_CAP = 20000` 请求（与前端 `klineLimit`、
`update-kline-full` 的 `LIMIT` 同一哨兵值）。**没有**按「现有文件深度」猜 limit ——
新序列自然覆盖旧序列，文件按并集长大。守卫一行未改，真短序列仍被拒（新增单测：
1,001 根文件 + 源端只回最近 30 根 ⇒ `reject('shorter')`，现有 1,001 根完好保留）。

**实测（2026-11-12 本机，真实请求，limit=1000 → 20000）**

| 标的 | 根数 | 响应体 | 耗时 |
|---|---|---|---|
| usdcny（东财 133.USDCNH） | 1,000 → **4,221** | 54KB → **227KB** | 105 → 131ms |
| xau（新浪外盘 XAU） | 本来就全量 5,186 | — → **676KB** | 341ms |
| spx（东财 100.SPX） | 1,000 → 10,177 | 65KB → 583KB | 66 → 240ms |
| kospi（东财 100.KS11） | 1,000 → 12,446 | 61KB → **771KB**（最大） | 53 → 342ms |
| sh_comp（东财 1.000001） | 1,000 → 8,762 | 75KB → 627KB | 210 → 217ms |
| sox（东财 251.SOX，源侧只有 93 根） | 93 → 93 | 6KB | 35ms |

- **请求数不变**：东财 `lmt` / 新浪外盘都是**一次请求返回全量**，没有分页；
  取消上限只放大单个响应体（29 个标的日 K 合计约 2MB → 约 12MB），不增加请求次数。
- **反爬**：东财限流按**接口/请求数**触发，不按响应体；且 `update-kline-full` 每天已经
  用 `limit=20000` 拉全量 29 个标的，本次没有引入新的请求形态。
- **作业预算**：日更脚本单轮 63 个请求（29×3），最慢单请求 518ms，远低于 45 分钟超时。
- **周/月实测**：spx 周 1,000→2,093 根（121KB）；usdcny 周 847、月 196（与 1,000 时相同，源侧就这么多）。

**真实文件结果**（数据在单独 commit）

| 文件 | 修前 | 修后 |
|---|---|---|
| `usdcny.json` | 1,001 根 / 2023-01-02→2026-11-04 | **4,221 根 / 2010-08-23→2026-11-12** |
| `xau.json` | 1,001 根 / 2022-12-19→2026-11-04 | **5,186 根 / 2006-11-13→2026-11-12** |
| `generatedAt` | `2026-11-04T09:04:25.250Z` | `2026-11-12T15:06:41.359Z` |

**单独发现（本次未动，等指令）**：`xau_1w` 仍被拒（新 1,043 根 < 现有 1,047 根）。
不是上限问题 —— 新浪外盘日线的**起点**从 2006-11-10 后移到 2006-11-13，
聚合出的周 K 少了最左边 4 周。守卫按设计拒绝（否则会混入另一套起点），
要修只能改周 K 口径或让守卫对「仅左端缺失」走 merge，二者都超出本轮范围。

### 2) FX / CMDTY 收盘定稿：补规则，不伪造时段

`writePlan` 首行原先 `if (!QS.MARKET_SESSIONS[market]) return skip('no-session')`
⇒ 24 小时的 FX / 大宗永远不定稿。新增 `NO_SESSION_CLOSE`（**不写进 MARKET_SESSIONS**，
避免把 24h 市场判成休市）：

| 市场 | 依据 | 收盘口径 |
|---|---|---|
| FX | 离岸 CNH / 在岸即期 24 小时连续，东财/新浪日 K 按**北京自然日**切分 | D 日 bar 在 **D+1 00:00** 定稿 |
| CMDTY | 伦敦金/银、布伦特准 24 小时；仓库既有口径「报价源 04:55 冻结，官方 05:00 收盘」 | D 日 bar 在 **D+1 05:00** 定稿 |

`writePlan` 对这两类市场返回 `open`（文件里已有比「最后一根已收完」更新的 bar，如当天 bar）
或 `finalize`（收盘后还没写过），并复用同一套 2 分钟缓冲与幂等判断。
`update-kline-last` 的定稿前置条件从 `源侧最后一根 === 收盘日` 放宽为 `>=`，
因为 24h 品种的源侧最后一根本来就是「更新但未收盘」的当天 bar。

实测（本机 2026-11-12 23:07 北京）：
`writePlan('FX', now, {lastBar:'2026-11-12'})` → `open`（修前 `skip`）；
`xag` / `brent` 走到 `finalize` 并成功写入；`update-kline-last --dry-run` 输出
「更新 12 个（收盘定稿 2）· 跳过 17 个」，usdcny 在更新列表里
（`盘中更新 2026-11-12 收 6.6713`）。

### 3) `sge_au9999.json` 的 2026-11-13 bar：夜盘写入，不是日期越界

- 该文件 `generatedAt = 2026-11-12T13:50:28Z` = **北京 21:50**，正处上金所夜盘（20:00–次日 02:30）；
- 上金所夜盘归属**下一交易日** ⇒ 东财日 K 在夜盘里返回 11-13 那根是交易所口径，不是越界；
- `_full.json` 走 `dropUnclosedBars`，最后一根是 11-11（11-12 05:31Z 生成时日盘还没收），
  **不含** 11-13；主文件保留它是 `update-kline-last` 的 `open` 路径（每轮更新这根未收盘蜡烛）。
- ⇒ 不需要改历史数据，与「不改历史数据」不冲突。

### 4) 数据回填（`data/` 单独提交，按补丁位记录）

`data/kline/usdcny.json`、`usdcny_1w.json`、`usdcny_1M.json`、`xau.json`、`xau_1M.json`
按源侧全量重新取回；数值全部来自源站原始精度，未做任何缩放/四舍五入。

## [2.13.7] - 2026-11-12

> **补丁位，理由（规则 ③）**：修复统计局采集源的传输层失败，没有新页面/新数据源/新交互（规则 ① 不成立）；
> 失败只影响单轮，下一轮即恢复，不产生用户可见的错误数据（规则 ② 不成立）。
> 与 2.5.1（PBOC `fetch failed`）同类，按补丁位处理。

### 根因（先排除后定位）

失败发生在**「把整份 4.5 MB 未压缩 XML 拉完」的传输层**，不是 DNS/TCP/TLS，也不是站点改版：

| 排除项 | 实测证据（2026-11-12，本机） |
|---|---|
| DNS / 建连 | 单条 A `219.153.112.95`、**无 AAAA**；TCP 443 **30ms**；TTFB **242-556ms** |
| TLS / HTTP | 200 `text/xml`、`Content-Length: 4498886`，9/9 次请求全部成功 |
| 站点改版 / 反爬 / GBK | UTF-8、CDATA 正常、500 条 item、最新为 2026-11-09 CPI |
| gzip | 服务端**忽略** `Accept-Encoding`，显式声明 gzip/br 后仍返回 4,498,886 B 原文 |
| 2.5.1 PBOC 的 `family:4` | 仅 `pbcNews` 调用，统计局走通用 `get()`，未受影响；且本站无 AAAA，套该结论会误判 |
| runner 整体出网 | 15 次快速失败轮次里，同轮东财/见闻/新浪/中新网**全部正常** |

真正原因是**体积 × 距离**：每条 item 平均 **8,993 B**（`description` 与 `content` 各存一遍全文），
云端单轮中位 **22.7s**、p90 **48.5s**，而单次尝试预算只有 30s ⇒
**27.4%（200/729）的成功轮落在 24-30s 临界带**，失败呈双峰：31-37s（首轮 30s 被 abort）与
2.7-7.8s（重传 4.5MB 途中被断，即 `fetch failed` 快速失败）。
本机同一 URL 仅需 4.3-6.9s（100% 成功，28/28），差距全部来自跨境带宽。

60 天 1076 轮：成功率 **94.0%**，失败 65 次；快速失败（<15s）仅 15 次，其余为大体积传输超时。
周中位耗时只有 stats 在 10 月初从 5.5s 跃升到 22-26s（同期 pbc/中新网/东财完全平稳）。

### 修改

| 位置 | 改动 |
|---|---|
| `src/sources.mjs` | `get()` 拆出 `requestText()`（返回 `{ body, status }`），新增 `range` 选项下发 `Range` 头；`get()` 保持原签名与返回值 |
| `src/sources.mjs` | 新增 `dropTrailingPartialItem()`：只保留到最后一条完整 `<item>`/`<entry>`，残条不入库 |
| `src/sources.mjs` | `rssSource()` 新增 `maxBytes`：仅在**服务端真的返回 206** 时清理残条；返回 200 说明 Range 被忽略，按全文原样解析 |
| `src/sources.mjs` | 统计局配置 `maxBytes: 393216`（384KB ≈ 44 条 > `limit: 25`），UA / 30s 超时 / `retries: 1` 全部不变 |
| `src/sources.mjs` | `rssSource` 抛错时保留 `cause`，并把 `causeCode` 拼进消息（旧实现抛裸 `Error`，`describeSourceError` 走不到 cause，60 天 65 次失败 `causeCode` 全是空） |

站点实测支持 Range：`206` + `Content-Range: bytes 0-524287/4498886`，512KB 内含 59 条、1MB 内含 118 条。

### 本机真实请求前后对照（走生产 `rssSource`，同一 URL）

| 口径 | 改前 | 改后 |
|---|---|---|
| 传输字节 | 4,498,886（200 全文） | **393,216**（206，约 1/11.4） |
| 单轮耗时 | 4.3 / 4.6 / 5.9 / 6.2 / 6.9 / 13.7 s | **0.57 / 1.03 / 1.20 s** |
| 条目数 | 25 | 25（不变） |
| 首条内容 | CPI `t20261109_1965795` | 同一条，标题/URL/时间完全一致 |

即传输量降到 8.7%，本机耗时降到约 1/5；云端原本 22.7s 的跨境传输按同比例应降到 2s 量级。

### 未做（已用实验排除）

不采用 `family: 4` / `https.request`（建连 30ms，非瓶颈）、不加 `Accept-Encoding: gzip`
（服务端无视）、不把 timeout 调到 60s（p90 已 48.5s，只是推迟失败并挤占 job 预算）、
不加大 `retries`（每次尝试都要重传全文）、不换第三方镜像/RSSHub（新增可用性依赖，
且需重新核对 `pubDate` 时区）。第二入口 `/sj/zxfb/` HTML 列表页（73KB/45 条）暂不做——
Range 实测可行，无需兜底入口。

### 测试

新增 `tests/stats-range.test.mjs` **9 项**：Range 头与 UA/超时不变、206 分支残条丢弃、
206 但无完整条目按「无可解析条目」失败（不当成功返回 0 条）、200 回退全文不误伤且时区正确、
`cause` 透传（单层 `ECONNRESET` + 多层 `AggregateError.errors`）、重试预算仍为 2 次、
「无可解析条目」不消耗重试、未配 `maxBytes` 的源不发 Range 头。
`tests/feed-time.test.mjs` 的源码锁定同步更新（签名 + `maxBytes: 393216`）。

全套 **360 项通过 / 0 失败**（原 351 + 9）。

## [2.13.6] - 2026-11-11

> **补丁位，理由（规则 ③）**：给已存在的本机采集加一道**只读告警**——连续多轮因脏工作区让路时记一笔并打日志。
> 没有新页面/新数据源/新交互（规则 ① 不成立）；不改 `data/`、不涉及站点数据（规则 ② 不成立），
> 属于规则明列的「守卫」。

### 语义纠正（重要）

上一轮讨论里「本机跳过 N 轮 → 新闻停更」的说法**是错的**，本次一律按正确语义实现与写文案：

- 站点主链路是**云端 Worker 每 15 分钟**触发的采集（日均约 193 次 dispatch）；
- 本机 2 小时一轮的脚本只是**兜底**，平时多数轮次本来就会因「云端已是最新」而跳过；
- 因此本机连续让路的正确语义是「**本机兜底失效 N 轮**」，**不影响站点更新**，文案不再出现「停更」。

### 落点选择：只做本机（否决「页脚亮灯」）

| 方案 | 结论 | 理由 |
|---|---|---|
| A. 干净轮把「连续让路数」写进 `data/_last-run.json`，前端页脚展示 | **否决** | 致命缺陷：脏状态若长期不清（最典型是脚本自己在非 `HEAD==origin/main` 时写 `_last-run.json`，或另一会话长时间挂着改动），就永远等不到「干净的那一轮」——而这时恰恰最需要告警 |
| B. 纯本机：台账字段 + 日志 `⚠` + `.local/metrics/alert.json` + `ops-stats` 报告 | **采用** | 不破坏「脏即不写 `data/`」原则；脏多久都能按时告警；`.local/` 已 gitignore，脏轮写它不会让工作区变脏 |
| C. 混链（脏轮写临时文件、干净轮补传） | 否决 | 为一条运维告警新造跨端链路，代价远大于收益 |

「用户得主动看」的问题用**已经每天在看的两个地方**缓解：`logs/collect-YYYYMMDD.log` 里的 `⚠`，
以及 `node scripts/ops-stats.mjs` 输出头部的 `⚠` 行。

### 实现与阈值

| 位置 | 改动 |
|---|---|
| `scripts/collect-and-push.ps1` | 新增 `$script:DirtyAlertStreak = 3`（2 小时一轮 ⇒ 约 6 小时）；`Get-DirtyStreak` 读台账尾部数连续段；`Write-RunLedger` 先算再写，行内新增 `dirtyStreak` 字段；达到阈值时 `Say` 一行 `⚠`；每次运行写 `.local/metrics/alert.json`（`active` / `streak` / `threshold`） |
| `scripts/ops-stats.mjs` | 新增导出 `dirtyWorktreeStreak()` 与 `DIRTY_ALERT_STREAK`；报告在跳过原因后追加 `⚠ 本机兜底已连续让路 N 轮…`；快照 `local.dirtyStreak` / `local.dirtyAlertThreshold` |
| 计数规则 | **只数真正的 `dirty-worktree`**：`news-fresh`、`up-to-date`、成功采集等任何非脏轮都会中断计数（视为兜底在工作）；`sync-only` 是人工验证轮，跳过而不中断 |
| 读旧行 | 旧行没有 `dirtyStreak` 字段不影响判定：连续段直接按 `skipReason` 数，历史台账不回填 |

### 验证（构造场景）

1. 台账备份后追加 2 条 `collect + dirty-worktree` 行 → `ops-stats` 显示 `dirty-worktree=2`，**无告警**（未达阈值）；
2. 制造真实脏工作区跑一轮真采集（脚本自己就是脏文件之一）：

```
[2026-11-11 20:55:46] sync: head=e746601e behind=2 ahead=0 dirty=yes result=skipped:dirty-worktree head_after=e746601e stash=none
[2026-11-11 20:55:46] sync: 工作区有 3 个受版本控制的文件未提交改动，脚本主动让路——本轮不 stash、不合并、不 pop、不写任何工作区文件；下一轮重试。
[2026-11-11 20:55:46] ⚠ 本机兜底已连续让路 3 轮（脏工作区，约 6 小时）：站点更新不受影响（云端 Worker 每 15 分钟采集），但本机兜底目前是失效的，请人工处理工作区未提交改动。
```

台账行：`…"skipReason":"dirty-worktree","dirtyStreak":3,"syncResult":"skipped:dirty-worktree"…`
`alert.json`：`{"kind":"dirty-worktree","active":true,"streak":3,"threshold":3,…}`

3. 追加 1 条正常轮（`result=ok`）后：`ops-stats` 不再输出 `⚠`，`alert.json` 变
   `{"active":false,"streak":0,…}`，下一行台账 `dirtyStreak=0` —— **清零生效**。

验证用的合成行与 `-SyncOnly` 行随后从台账移除（恢复备份），台账只留真实调度轮；`alert.json` 保留为未激活状态文件。

全套 **351 项通过 / 0 失败**（新增 8 条 `dirtyWorktreeStreak` 断言）。

## [2.13.5] - 2026-11-11

> **补丁位，理由（规则 ③）**：修正本机台账的**统计口径**——日键由「UTC 日期」改为「北京日」。
> 没有新页面/新数据源/新交互（规则 ① 不成立）；只影响 `.local/metrics/` 下的只读统计，
> 不涉及站点数据、不改 `data/`（规则 ② 不成立），属于规则明列的「bug 修复」。

### 背景

`collect-runs.jsonl` 原本用 `at.slice(0,10)` 即 **UTC 日期**当日键，而 `ops-stats.mjs` 里
GH 的三列（运行数 / Pages / push）按**北京日**聚合。本机在 UTC 单数小时 `:54` 跑
（`01:54Z` = 北京 09:54，`23:54Z` = 次日北京 07:54），于是每个「台账日」实际覆盖
**北京 08:54 → 次日 07:54**，与 GH 那三列逐日对齐时错开一档：每天都把当天最后 4 轮
（`17:54Z/19:54Z/21:54Z/23:54Z`）算到前一天。

### 改动

| 位置 | 改动 |
|---|---|
| `scripts/collect-and-push.ps1` `Write-RunLedger` | 新增 `day` 字段（`Asia/Shanghai`，即 UTC+8 换算），紧跟在 `at` 之后；`at`（UTC 时间戳）保持原样 |
| `scripts/ops-stats.mjs` | 新增导出 `ledgerDay(e, tz)`：有合法 `day` 就用 `day`；**旧行没有 `day` 时按 `at` 换算北京日回退**（历史行不回填） |
| `scripts/ops-stats.mjs` `aggregateLedger` / `buildTable` | 日键统一走 `ledgerDay`，并把 `tz` 透传下去 |
| `tests/ops-stats.test.mjs` | 新增 1 条：显式 `day` 优先、`23:54Z → 次日北京`、`01:54Z → 当日`、非法 `day` 回落 `at`、空行返回空串 |
| `README.md` | 台账字段表补 `day` 一行，`syncResult` 取值补 `skipped:dirty-worktree` |

### 验证（用真实台账跑一遍，只读）

| 项 | 结果 |
|---|---|
| 台账行数 | 77 行（其中 74 条真实采集轮 + 3 条 `sync-only`；`day` 字段：新增行 1 条，其余 76 条为旧行） |
| 挪动行数 | **24 行**（全部是 `17:54Z/19:54Z/21:54Z/23:54Z` 这 4 个整点） |
| 总数守恒 | UTC 切日 77 = 北京日切日 77 ✔ |

| 日期 | UTC 日计数 | 北京日计数 | 差值 |
|---|---|---|---|
| 2026-11-05 | 9 | 5 | −4 |
| 2026-11-06 | 12 | 12 | 0 |
| 2026-11-07 | 12 | 12 | 0 |
| 2026-11-08 | 12 | 12 | 0 |
| 2026-11-09 | 12 | 12 | 0 |
| 2026-11-10 | 12 | 12 | 0 |
| 2026-11-11 | 8 | 12 | +4 |

> 只有窗口首尾两天变化：中间 5 天都是「每天少 4 轮（后半天）+ 多 4 轮（前一天的后半天）」，
> 净变化为 0——这正是「错开一档」的形态。窗口内行数不变（24 行只是在相邻日之间平移）。

写入侧实测（改后跑一轮 `-SyncOnly`）：

```
{"at":"2026-11-11T12:44:45Z","day":"2026-11-11", … "skipReason":"dirty-worktree","syncResult":"skipped:dirty-worktree"}
```

全套 **350 项通过 / 0 失败**。

## [2.13.4] - 2026-11-11

> **补丁位，理由（规则 ③）**：只改本机采集脚本在**脏工作区**下的行为——由「stash → 合并 → pop」
> 改为「整轮跳过、原样让路」。没有新页面/新数据源/新交互（规则 ① 不成立），
> 不改数据结构、不改 `data/` 任何内容（规则 ② 不成立），属于规则明列的「bug 修复 / 守卫」。
> 版本号说明：`2.13.3` 已被同日在改的页脚展示修复占用（见其条目），故顺延至 `2.13.4`。

### 背景

2026-11-11 19:54 那轮本机 `MacroNews-Collect` 台账记 `result=skipped`、`skipReason=stash-pop-conflict`：
脚本在**脏工作区**上先 `git stash push` 本地改动 → `git merge --ff-only origin/main` 拉下远端 6 个采集提交
→ `git stash pop`。而远端那几个提交改的正是本地正在编辑的同一批文件，pop 必然双向冲突
（`data/index.json`、`data/latest.json`、`data/quotes.json`、`data/search.json`、`data/kline/min/_status.json`）。
根因不是「冲突没处理好」，而是**在脏工作区上选了一条注定撞车的路**。

### 改动（`scripts/collect-and-push.ps1`）

| 位置 | 改动 |
|---|---|
| 脏检测 | `git diff --name-only` + `git diff --cached --name-only` → `git status --porcelain --untracked-files=no`：只认**受版本控制的文件**；未跟踪路径（如工具目录 `.trae-html-share-packages/`）不算脏，否则会让本机采集永久卡死 |
| 同步前闸门 | `git fetch` 之后、任何 merge 之前：`dirty=yes` → `result=skipped` / `skipReason=dirty-worktree` / `syncResult=skipped:dirty-worktree`，打印让路说明与脏文件清单，`exit 0` |
| 移除 | `Push-Stash` / `Pop-Stash` 两个函数、两处 `if ($dirty -eq 'yes') { Push-Stash … }` 分支、`stashState` 状态机、`localSync=stash-restored` 映射 |
| `tests/collect-sync.test.mjs` | 旧断言「脏工作区先 stash 再 pop」改为新契约：脏检测用 `git status --porcelain --untracked-files=no`、`skipReason='dirty-worktree'`，并新增 4 条 `doesNotMatch` 守卫（`git stash push` / `git stash pop` / `skipped:stash-pop-conflict` / `$stashState` 一律不得再出现）；日志断言同步为 `stash=none` |

**脏时不做**：`git stash`、`git merge`、`git stash pop`、`git reset --hard`、`git checkout -- .`，
也不调用 `Publish-LocalSync`（它会写 `data/_last-run.json`）——「不改任何工作区文件」是硬约束。
**脏时仍做**：只读的 `git fetch origin main`，仅用于把 `behind` 记进台账。

### 验证（真实脏工作区：另一会话正在编辑 5 个受版本控制的文件）

```
[2026-11-11 20:37:20] === 采集开始 ===
[2026-11-11 20:37:20] guard:ok（启动：src/kline-lock.mjs + update-kline-last/upsertBars）
[2026-11-11 20:37:28] sync: head=e624d608 behind=0 ahead=0 dirty=yes result=skipped:dirty-worktree head_after=e624d608 stash=none
[2026-11-11 20:37:28] sync: 工作区有 5 个受版本控制的文件未提交改动，脚本主动让路——本轮不 stash、不合并、不 pop、不写任何工作区文件；下一轮重试。
[2026-11-11 20:37:28] sync: dirty: assets/app.js
[2026-11-11 20:37:28] sync: dirty: CHANGELOG.md
[2026-11-11 20:37:28] sync: dirty: index.html
[2026-11-11 20:37:28] sync: dirty: scripts/collect-and-push.ps1
[2026-11-11 20:37:28] sync: dirty: tests/briefing-ui.test.mjs
```

| 检查项 | 运行前 | 运行后 |
|---|---|---|
| `git stash list` 条数 | 3（`20261111-195418` / `20261107-135421` / `pbc-backfill-before-sync`） | **3，完全一致**（未新增、未 pop） |
| `assets/app.js` SHA256 | `B476EDC2…0B60` | `B476EDC2…0B60` **未变** |
| `git status --porcelain` | 5 个 ` M` + 1 个 `??` | **完全一致**（未 stash 走任何文件） |
| `data/` 下改动 | 无 | **无**（未调用 `Publish-LocalSync`） |
| 台账追加行 | 75 行 | 76 行，`{"result":"skipped","skipReason":"dirty-worktree","syncResult":"skipped:dirty-worktree","filesWritten":0,"commitCreated":false,…}` |

未跟踪目录 `.trae-html-share-packages/` 未出现在脏清单里 ⇒ 未跟踪文件确实不计脏（否则本机采集会被工具目录永久卡死）。

全套 **349 项通过 / 0 失败**（50 个测试文件）。

> **运维注意**：脏即跳过意味着**脚本不会再替人收尾**。若某轮因自身状态文件（如 `data/_last-run.json`
> 在非 `HEAD==origin/main` 时只写本地）或 `commit` 失败留下了未提交改动，后续每轮都会记
> `dirty-worktree` 并让路，直到人工提交或丢弃这些改动——台账里每轮都会列出具体脏文件，便于定位。

## [2.13.3] - 2026-11-11

> **补丁位，理由（规则 ③）**：只改页脚一处展示判定——把「09:00 一到就判未生成」改成
> 「09:00–09:10 视为生成中」。没有新页面/新数据源/新交互（规则 ① 不成立），
> 也没有改动任何数据（规则 ② 不成立），属于规则明列的「文案/展示纠正」。
> 不改早报生成管道、候选窗口、`newsDay` 边界与 `data/` 下任何文件。

### 背景

2.13.1 把页脚早报改成按「时间 × 状态」分层后，09:00 一过、状态文件还没落盘时
会立刻显示棕色「早报 今日未生成」。但 cron 是 `0 9 * * *` **整点派发**，
从排队、跑管道到写 `_briefing-status.json` 通常要几十秒到几分钟，
于是每天 09:00–09:03 左右会闪一下告警色，随后才转绿——这是误报，不是故障。

### 改动

| 位置 | 改动 |
|---|---|
| `assets/app.js` `renderFoot` | 新增具名常量 `BRIEF_GRACE_MIN = 10`，并由 `BRIEF_LATE_AT = BRIEF_AT + BRIEF_GRACE_MIN` 派生宽限阈值（阈值单一来源，不散落硬编码） |
| `assets/app.js` `renderFoot` | 新增 `nowMin < BRIEF_LATE_AT` 分支：09:00–09:10 且无记录、无产物 → `早报 生成中`，`mute` 中性灰 |
| `index.html` | `assets/app.js?v=20261111a` → `20261111b`（`style.css` 无改动，`.ft-state.mute` 2.13.1 已有） |
| `tests/briefing-ui.test.mjs` | 新增 1 条静态断言：宽限常量、派生关系、宽限内分支形状 |

### 改动前后对照（同一份数据：当日无早报、无状态记录、无产物）

| 时刻（北京） | 改动前 | 改动后 |
|---|---|---|
| 08:30 | `早报 今日 09:00 后生成`（灰） | 不变 |
| 09:05 | `早报 今日未生成`（棕）**← 每日误报** | `早报 生成中`（灰） |
| 09:12 | `早报 今日未生成`（棕） | `早报 今日未生成`（棕） |
| 10:30 | `早报 今日未生成`（棕） | 不变 |
| 任意时刻，已有早报（`done`） | `早报 HH:MM`（绿） | 不变（宽限只作用于"无记录且无产物"的分支） |

> 宽限只影响"什么都没有"的兜底分支：`done` / `awaiting` / `running` / `failed` / 有产物
> 这五类判定都在宽限分支之前，不受影响。若 cron 真的没跑，最多晚 10 分钟变棕。

### 测试

`tests/briefing-ui.test.mjs` **6 项全部通过**（新增 1 项：宽限常量、派生关系、宽限分支形状）。
全套 349 项中 **347 通过 / 2 失败**，两条失败都在 `tests/collect-sync.test.mjs`，
断言的是 `scripts/collect-and-push.ps1` 的旧 stash/sync 写法——该文件正被另一会话改写（未提交），
与本次改动无关；本次提交未包含该文件。

## [2.13.2] - 2026-11-11

> **补丁位，理由（规则 ③）**：纯数据回填——没有新页面/新数据源/新交互（规则 ① 不成立）；
> 补的是历史上被去重/上限挤掉的少量条目，属于规则明列的「数据回填」。
> 不改代码、不改数据结构、不改新闻日边界、不改上限、不改早报窗口。

### 背景

2.12.2 之后做了一次全库「孤儿条目」只读扫描（1,246 提交 / 1,521 blob / 唯一 id 35,136）：
真孤儿 128 条、跨日错位 368 条、同日已有副本 514 条。真孤儿里 82 条集中在 2026-10-04 / 10-05
（320 条老口径残留的一部分，按要求不动）。本次补**第一层**：排除这两天、且 `newsDay(ts)` 归属明确、
目标文件里确实缺失的条目。

### 写入口径

- 全局并集（`data/archive` 全部 git 版本）→ 每个 id 取**最后一次出现**的字段值；
- 中国人民银行条目重跑 PBOC 时间归一（本次修正 0 条），再用 `newsDay(ts)` 定归属日；
- 目标日已有同题或同 URL 副本的**不写**；单日整批走 `dedupeItems`，**不为凑条数绕过去重**；
- 去重后净增 ≤ 0 的整批**跳过并记录原因**；上限 1800 内**不裁剪**；
- **当日（2026-11-11）不补**：该文件仍在被采集器重写，补它会污染实时流。

### 结果

| 日期 | 前 | 后 | 净增 | 说明 |
|---|---|---|---|---|
| 2026-11-02 | 1,461 | **1,465** | +4 | 原始候选 5 条，1 条同文合并 |
| 2026-11-03 | 1,530 | **1,545** | +15 | 原始候选 27 条：13 条与池内/同批条目同文合并；新增 16 个 id、替换 1 个 id（`19955a6` → `f8xbnt`，同一篇「多只宽基ETF早盘成交放量」的短标题版） |
| 10-08 / 10-09 / 10-14 / 10-15 / 10-18 / 10-19 / 10-27 / 10-28 / 10-29 / 10-30 | — | — | **0** | 各 1~2 条原始候选，`dedupeItems` 后净增 0，按约束跳过 |
| 其余 59 天 | — | — | 0 | 零变化 |

全站：补回 **+19** 条；重建时 `index.total = 36,051`，与 71 个归档文件长度之和逐一相等
（该值含远端采集对当日 11-11 的增量，会随每轮采集继续增长，非本次回填引入）。

### 校验

| 项 | 结果 |
|---|---|
| 逐日 `index.json` 的 `days[].count` | 只有 11-02、11-03 变化，其它日零变化（逐日前后比对，无意外变更） |
| `index.total` / `latest.total` | 与 71 个归档文件长度之和相等（重建时点自检通过） |
| `latest.json` | 200 条 |
| `search.json` | `total` = 窗口内（60 天，from 2026-09-11）逐日求和（重建时 36,028） |
| `search.json` 体积 | 回填本身 +5,839 B（+0.052%）；gzip +1,182 B（同比同一快照，剔除远端当日增量） |
| 幂等 | 同参数空跑重放：12 个目标日**全部净增 0**（不再写入） |

### 复扫（补完后）

10-04 / 10-05 以外，扫描器（只按同 URL / 同题判定）仍报 27 条「真孤儿」，逐条定性后：

- **24 条**与同日池内条目**同正文或同标题键**（华尔街见闻同一篇快讯的多频道副本，URL 不同）；
- **3 条**（`1vltcmu` / `42347n` / `1ph482g`）与同批另一频道副本成对，批量写入时被 `dedupeItems` 合并；
- **真缺失 0 条**。

即「内容层面」真孤儿已清零；这 27 个 id 不会被写入，因为写入就等同于给同一篇新闻加第二条。

未动：10-04 / 10-05（103 / 411）、368 条跨日错位、新闻日边界、每日上限、早报候选窗口。

### 附：工作区 stash-pop 冲突的恢复

本机采集 19:54 那轮在脏工作区上执行 stash → pull → pop，`index/latest/search/quotes/kline-min-_status`
五个文件双向改动冲突。处理方式：采集产物（`quotes.json`、`kline/**`）取上游较新版本；
`index/latest/search` 不手工合并，按归档文件**重建**。`stash@{0..2}` 全部保留未 drop。

## [2.13.1] - 2026-11-11

> **补丁位，理由（规则 ③）**：本次只改**展示判定与读取方式**——页脚早报文案的分层口径 + 状态文件的缓存策略。
> 没有新增页面/数据源/交互/导出能力（规则 ① 不成立），也没有修改任何数据（规则 ② 不成立）；
> 属于规则里明列的「文案/展示纠正」。**不改**早报生成管道、候选窗口口径、`newsDay` 边界与 `data/` 下任何文件。

### 背景

2026-11-11 的早报因上游（MiniMax）额度耗尽，未在 09:00 触发，用户随后人工补跑并成功落盘
（`_briefing-status.json` 记录 `done / 2026-11-11T18:43:31+08:00`），但页脚仍显示 `早报 未记录`。

排查结论（两件事叠在一起）：

| 现象 | 根因 |
|---|---|
| 09:00 前也按「缺失」叙事 | 旧逻辑只有 `nowMin >= 09:30 → 早报 未记录` 一条兜底，09:30 前干脆不显示。`D` 日早报本来就**在 `D` 09:00 才生成**，09:00 前没有当日早报是正常态，不该被判成缺失 |
| 补跑成功后仍显示旧状态 | `_briefing-status.json` 用 `cache:'default'` 读取，Pages 给 `data/` 的缓存是 `max-age=600`；页面内又把结果永久记忆（`if (briefStatus) return`）。补跑后 10 分钟内刷新会拿到补跑前的旧副本，且已打开的标签页永不更新 |

上线数据本身没问题：实测线上 `data/_briefing-status.json` 的 `2026-11-11` 已是 `done / ai / pushed:true`，
`index.json` 也是 `hasBriefing:true`——**是前端读到了旧副本，不是数据没入库**。

### 改动

| 文件 | 改动 |
|---|---|
| `assets/app.js` `loadBriefStatus` | 改为 `no-store`；页面内记忆改为 60 秒 TTL；读取失败不缓存，下次调用重试 |
| `assets/app.js` `loadRunMeta` | 额外保留 `index.json` 的 `dayList`（页脚判断「是否已有产物」用，不新增请求） |
| `assets/app.js` `renderFoot` | 早报 token 改为按「时间 × 状态」分层（见下表），删除 `早报 未记录` |
| `assets/style.css` | 新增 `.ft-state.mute`（中性灰），用于"还没到生成时刻" |
| `index.html` | `app.js` / `style.css` 的 `?v=` 提到 `20261111a` |
| `assets/app.js` / `README.md` / `README.en.md` / `tests/briefing-ui.test.mjs` | 同步文案、说明与静态断言 |

### 改动前后对照（同一时刻、同一份数据）

假设 `_briefing-status.json` 与 `index.json` 的现状如线上（11-11 已有早报）：

| 情形（北京时刻） | 改动前页脚 | 改动后页脚 |
|---|---|---|
| 08:30，当日无早报、无记录 | 什么都不显示 | `早报 今日 09:00 后生成`（灰 · 中性） |
| 09:05，cron 尚未跑完（无记录、无产物） | 什么都不显示 | `早报 今日未生成`（棕） |
| 09:10，记录 `running` | `早报 补跑中`（棕） | `早报 补跑中`（棕） |
| 10:30，无记录、无产物（当天确实没跑） | `早报 未记录`（棕） | `早报 今日未生成`（棕） |
| 18:50，补跑已 `done`、浏览器缓存中是补跑前的副本 | `早报 未记录`（棕）**← 本次事故** | `早报 18:43`（绿） |
| 任意时刻，状态文件缺记录但 `index.json` `hasBriefing:true` | `早报 未记录`（棕） | `早报 已生成`（绿） |
| 已有早报且 `source=rule` / `draft` | `早报 自动` / `早报 事实清单`（棕） | 不变 |
| 已发布未入库（`pushed:false`） | `早报 已发布未入库`（棕） | 不变 |

> 09:00–09:03 之间若 cron 尚未写入状态，页面会短暂显示 `早报 今日未生成`，本轮跑完或下次刷新即转绿。
> 这是「按 09:00 分层」的直接结果；`ensure` 里那个 09:30 是**补跑宽限**（≤09:30 不主动补），与页脚判定无关。

### 未采用

- **不动 `_briefing-status.json` 的 HTTP 缓存规则**（改成给 Pages 配 `_headers`）：GitHub Pages 不支持自定义响应头，
  改动只能落在请求侧；文件 3 KB、一天变 1~3 次，`no-store` 的代价可以忽略。
- **不为「没有早报」单独加交易日判断**：定时任务是 `0 9 * * *`（含周末/节假日都会生成，
  11-07 周六、11-08 周日均已有 `done` 记录），按既有约定不引入交易日分支。

### 测试

全套 **348 项通过 / 0 失败**（50 个测试文件；345 基线 + 3 项新增）：
`tests/briefing-ui.test.mjs` 新增「09:00 前中性 / 09:00 后未生成」「产物证据优先」「状态文件不吃 HTTP 缓存」三条静态断言。
未改 `data/`、未改早报生成脚本。

## [2.13.0] - 2026-11-10

> **中版本，理由（规则 ②）**：修正的是**用户可见的早报内容范围错误**——旧窗口把新闻日 `D-2`
> 的 08:00–24:00 也算进 `D` 日早报，读者看到的「当日早报」实际混入了两天前的隔夜新闻。
> 这不是文案纠错，也不是纯内部重构，属于「会造成用户可见错误数据的缺陷」。
> **不是因为本次改了两处才进位**：数据回填那一笔（2.12.2）是独立提交、独立记补丁位，
> 若本笔只改展示文案也会记补丁位；进位只由窗口口径这条决定。

### 早报候选窗口改成新闻日口径（方案 2）

候选窗口 = `[新闻日(D-1) 起点, min(现在, D 09:00)]`，即 **D-1 08:00 → D 09:00**：
「刚刚走完的完整新闻日 + 当日已过去的一小时」。

| 环节 | 实现 |
|---|---|
| 新闻日起点 | `assets/news-day.js` / `src/news-day.mjs` 新增 `newsDayStart(day)`（北京 D 08:00 == UTC D 00:00） |
| 窗口函数 | `src/news-day.mjs` 新增 `newsDayWindow(from, to, now)`：`fromTs = newsDayStart(from)`、`toTs = min(now, newsDayStart(to) + 1h)` |
| 早报窗口 | `scripts/briefing/core.mjs` 新增 `briefWindow(date, now)`，返回 `{from,to,fromAt,toAt,fromTs,toTs}` |
| 取数 | `scripts/news-db/brief-candidates.mjs` 改用 `newsDayWindow`，**删除** `T00:00:00+08:00` / `T23:59:59+08:00` 自然日硬边界 |
| 调用点 | `scripts/briefing/pipeline.mjs` 的 `prepareSnapshot` 与 `core.mjs` 的规则版早报统一走 `briefWindow`，避免两处漂移 |

「已采集到」的时间上限保留：`toTs` 始终与 `now` 取小，09:00 之前跑不会纳入未来条目；
回填历史日期时 `now > D 09:00`，上界被截到 `D 09:00`，结果确定可复现（`inputSha` 稳定）。

### 新旧窗口对比（真实数据，D = 2026-11-10）

| 指标 | 旧窗口（北京自然日两天） | 新窗口（新闻日） |
|---|---|---|
| SQL 命中行数 | 1,086 | 915 |
| 去重后候选池 | **1,029** | **866** |
| 取前 120 条 | 120 | 120 |

- 旧窗口多出的 **163 条**候选，**全部 163 条**属于新闻日 `D-2`（2026-11-08）——即本次改动的正当性证据；
- 因新窗口而被纳入、旧窗口没有的条目：**0 条**（旧下界更早、旧上界更晚，是严格的超集）。

### 实跑（未发布）

用新窗口对 `2026-11-10` 跑 `prepareSnapshot`（临时 `runsDir`、`noImport`、不 publish）：
`candidateCount 915 / selectedCount 120`，`inputSha 25708dbab84db41f`，
`window.fromAt 2026-11-09T08:00:00+08:00` / `toAt 2026-11-10T09:00:00+08:00`，
条目时间范围 `2026-11-09 08:00 → 2026-11-10 08:44`，越界 0 条；
来源分布 华尔街见闻 74 / 东方财富 28 / 新浪财经 18。**线上早报正文与历史早报未改动。**

### 展示与文档同步

- 归档页早报说明行：`当日早报 · N 条 · HH:MM 生成 · 覆盖 <D-1> 08:00 – <D> 09:00`，
  展开区第一行也给出同一区间（`assets/app.js`）；只对带 `window.fromAt/toAt` 的新早报显示，
  历史早报无此字段，**不回填、不猜**。
- `index.html` 归档说明补一句「`11-10` 的早报覆盖 11-09 08:00 – 11-10 09:00」。
- `docs/day-boundary.md` 第 2 条按新口径重写（含旧口径与实测差异），第 0/3/8 条的表述同步。
- README 中英文双版相应处更新。

### 测试

全套 **345 项通过 / 0 失败**（50 个测试文件；342 基线 + 3 项新增）。
新增：`newsDayStart`、`briefWindow` 边界（含 D-2 尾部 07:59 在窗口外、09:00 后不纳入、`now` 早于 09:00 时截断）、
「候选取数源码里不再出现自然日硬边界」。`tests/briefing-pipeline.test.mjs` 的夹具时间从 09:00 整改为 08:40
（新窗口上界为 09:00，09:00 整会被排除）。

## [2.12.2] - 2026-11-10

> 补丁位：数据回填，没有改代码、没有新增功能、没有改数据结构。

### 11-04 补回被旧上限裁掉的 120 条（1,600 → 1,720）

2.11.1 恢复后 11-04 是 1,720 条，但 15:07 UTC 那轮采集仍跑在 1600 上限上，
`candidates 1720 / kept 1600 / evicted 120` 又把 120 条挤掉了。本次按与 2.11.1 相同的口径补回：

- 取 `data/archive/2026-11-04.json` 的**全部 126 个 git 版本**（93,426 条次、唯一 id 2,082），
  按 id 并集、每 id 取最后一次出现的字段值；
- 中国人民银行条目重跑 PBOC 时间归一（本次 0 条需要修正）；
- `newsDay(ts)` 必须等于 `2026-11-04` 才写入；同文去重后**不裁剪**。

结果：`1600 + 160 → 1720`（并集里多出的 160 条中 40 条被 `dedupeItems` 判定为同文合并）。

### 逐日校验（与提交前对比）

| 项 | 结果 |
|---|---|
| 变化的天数 | **1 天**（只有 2026-11-04：1,600 → 1,720） |
| 其它日期 | 条数**零变化**（逐日比对 `index.json` 的 `days[].count`） |
| `index.json` | `total` 34,668 → **34,788**，与 70 个归档文件的实际长度逐一比对一致（不符 0） |
| `latest.json` | 200 条 |
| `search.json` | `total` 34,767 = 窗口内实际条数；10,758,956 B / gzip 2,353,350 B |

未动：那 320 条老口径残留、其它任何日期、历史早报正文、`_last-run.json`。

### 已知发现（未处理）

并集里另有 **8 条**条目在 11-04 的文件历史里出现过，但按 `newsDay` 归属 **2026-11-03**，
按「只补 11-04」的要求**未写入**。其中 3 条在 11-03 已有同题条目（同文重复），
另 5 条（DAX/STOXX 收盘、金龙指数、API 库存提醒等）在 11-03 找不到同题副本——
属 11-03 的少量历史丢失，需单独授权后再决定是否补。

## [2.12.1] - 2026-11-10

> 补丁位：只改测试断言与一份测试规范，没有新增用户可见功能，也没有改数据。

### 背景

早报报告里的 2 项失败（`index-sensex-vnindex` / `index-sox`）是 `3797cb8b` 修复**之前**的历史快照，
当前 `main` 实测 **342 项通过 / 0 失败**。但这类「断言会自己长大的事实」是系统性隐患，本次全库扫了一遍。

### 修正（对真实 `data/` 的精确断言）

| 文件 | 原断言 | 现断言 | 为什么 |
|---|---|---|---|
| `index-a500` / `index-sse50` / `index-sox` / `index-sensex-vnindex` | `quotes.length === 62` | `=== snapshotTargets('am').length` | 62 = 23 指数 + 32 ETF + 7 组合，加标的后会自己长大 |
| `index-sensex-vnindex` | 印度 `IN.length === 16`、越南 `VN.length === 13` | `>= 16` / `>= 13`，仍保留「关键日子必须在 / 结算假日不许进 / 覆盖区间」 | 补 2027 覆盖或加临时休市会让条数合法地变大 |
| `quota.test.mjs` | `kept.length === 1800` | `=== DAY_TOTAL` | 上限仍是临时值，复制数字会在下次调上限时假红 |
| `index-sse50` 的测试标题 | 「5543+ 根…最后到 2026-11-02」 | 「1000+ 根…末根不早于 2026-11-02」 | 断言早已是下界，标题还停在旧口径 |

保留的精确断言（按性质分类，未放宽）：

- **合成夹具**：`quota` 的 1146 / 1720 / 1802、`news-dedupe`、`kline-guard`、`ops-stats` 的 120 轮等；
- **代码常量**：`INDICES.length === 23`、`SEARCH_WINDOW_DAYS === 62`、`DAY_TOTAL === 1800`；
- **冻结件**：`snapshots/2026-11-02_am|pm.json` 的 `coverage.total` 与 `capturedAt`、两份历史 AI 早报的正文哈希。

### 新增

- [docs/test-conventions.md](docs/test-conventions.md)：一条硬规则（对真实 `data/` 不写死条数与末根日期）
  + 五类替代写法 + 三类允许精确断言的场景 + 加标的/加源检查单；README 中英文双版的测试命令处已指路。

### 测试

- 全套 **342 项通过 / 0 失败**（50 个测试文件）。

## [2.12.0] - 2026-11-10

> 版本理由（规则 ① 与 ② 同时满足）：归档页新增默认可见的「新闻日」标注（用户能看到新东西）；
> 同时把单日上限从 1600 提到 1800，并让「触顶淘汰」不再静默（避免再次发生用户可见的数据丢失）。
> **1800 仍是临时值**，不是终值。

### 上限 1600 → 1800（临时值）

- `src/quota.mjs` 的 `DAY_TOTAL` 改为 **1800**；官方四源 ≤40、宏观频道 ≤120 不变，
  普通档随之变为 `1800 - 40 - 120 = 1640`。
- 取值依据：2.11.1 恢复 40 天归档后的**实测上界是 2026-11-04 的 1,720 条**（突发大新闻日），
  普通交易日约 1,100~1,200。1800 = 上界 + 80 条余量，属于「先兜住已观测到的极端值」的**保守取值**
  （没有直接上 2000）。
- **仍然标注为临时值**：注释与 README 保留「待 5~7 个交易日实测后定终值」，
  没有任何地方写成「1600/1800 已确定」。
- 实测印证问题真实存在：2026-11-10 15:07 UTC 那轮采集对 11-04 的记录是
  `candidates 1720 / kept 1600 / evicted 120` —— 1600 下 11-04 恢复出来的 120 条被再次淘汰。
  本版按「不改数据、只改机制」处理：**未回改 11-04 的归档**，数据以 git 现状为准。

### 触顶不可静默（重点）

- `src/quota.mjs` 新增 `capState(dayStats)`：任一天 `evicted > 0` 即 `capped: true`，
  是 `_last-run.json` 里 `news.capped` 的**唯一来源**。
- `src/collect.mjs`：
  - 逐日新增 `⚠ <day>.json 触顶：候选 N > 上限 M，本轮淘汰 K 条（最早的先丢）`；
  - 收尾新增 `[collect] ⚠ 触顶：本轮淘汰 K 条`；
  - `_last-run.json` 的 `news` 段新增 `capped`（布尔），`evicted` / `cap` 保持原字段但改由
    `capState` 汇总，避免「有淘汰但没标记」。
- 页脚健康灯（`assets/app.js` 的 `renderFoot`）：读 `news.capped`，命中时把等级提到 `warn`，
  状态文案改为 **`归档触顶 · 淘汰 N 条`**，并追加 `归档上限 M` 明细位；
  优先级低于「采集停摆/失败」（`bad`），高于「一切正常」。
- 测试锁死：`tests/quota.test.mjs` 新增 `capState` 单测、1802 条候选必须报 2 条淘汰、
  以及 `collect.mjs` 写 `capped` / `app.js` 读 `capped` 的静态断言。

### 站点标注「新闻日」

- 归档页顶部新增可见说明（不是 tooltip）：`11-10 = 北京时间 11-10 08:00 ~ 11-11 08:00，不是自然日 00:00–24:00；
  卡片「N 条」是该新闻日归档总量；早报与归档共用同一把日期键`。
- 每张日期卡片在日期后加 `新闻日` 小徽标（默认可见），`title` 里给出该日的完整区间。
- 原因：2.11.1 恢复后 11-04 为 1,720 条、11-10 为 1,218 条，若不标口径，
  会被误读成「自然日一天的新闻量」。

### 文档：日界口径对照

- 新增 [docs/day-boundary.md](docs/day-boundary.md)：逐条说明归档 / 早报 / 归档卡片绑定 /
  `search.json` 窗口 / 快照 / K 线 / 320 条历史残留各自用的是新闻日还是自然日，附函数名与行号。
- 核心结论（代码核实，非推测）：归档、早报、快照、search 窗口都用**新闻日**；
  但早报 09:00 运行时的**候选过滤**用的是**北京自然日**边界
  （`brief-candidates.mjs` 的 `T00:00:00+08:00` / `T23:59:59+08:00`），
  所以 D 日早报实际内容 ≈ D-1 全天（自然日）+ D 日 08:00–09:00，却挂在 D 日卡片上（错开约一天）。
  **本版只标注，不改行为。**
- README 中英文双版同步更新上限与口径说明，并链到该文档。

### 运维：线上数据滞后（已核实并恢复）

- 现象：站点归档卡片仍显示恢复前的 852 / 800 / 797 等数字。
- 原因：GitHub Pages 的 `pages build and deployment` 对 `849802ca`、`f0ced96b` 两次构建**被后续提交取消**
  （`conclusion: cancelled`），成功的最后一次构建仍停在恢复前的 `ab22abf1`；不是 CDN、不是前端数据源、
  也没有 Service Worker。
- 处理：等 `a5c51b34`（含恢复数据）的构建在 15:15 UTC 成功后复验，线上 `data/index.json` 已变为
  `generatedAt 15:07:48Z / total 34,752`，11-10 = 1,233、11-09 = 1,457、11-06 = 1,596、11-04 = 1,600、11-03 = 1,530。

## [2.11.1] - 2026-11-10

> 补丁位：数据回填 + 测试断言修正，没有新增用户可见功能、没有改数据结构。
> 与 2.11.0 的代码提交分开：本版的数据恢复单独成一个 `data:` 提交。

### 数据回填（2026-10-02 ~ 2026-11-10，40 天）

2.11.0 只把上限抬到 1600 并开始计量，**没有把已经被挤掉的条目找回来**。本次按用户批准的口径重建：

- 逐日取 `data/archive/<day>.json` 的**全部 git 版本**（40 天共 1,384 个版本、75.9 万条次），
  按 id 并集，字段取**最后一次出现**的值——避免把 2.4.5 的标题回填、2.5.0 的时间修正带回旧值。
- 中国人民银行条目用详情页 URL 里的真实时间**重跑 PBOC 时间归一**（`src/pbc-time.mjs`）。
- 归属日一律以 `newsDay(ts)` 判定（UTC 切日，即新闻日 08:00 北京）。
- `final(day) = 当前 items ∪ 归位到该日的条目`，再跑 `dedupeItems`；**不裁剪**。
  当前文件里已有的条目一律保留在原文件，因此**没有任何一天比恢复前更少**。

结果：

| 指标 | 值 |
|---|---|
| 40 天合计（恢复前 → 恢复后） | 25,595 → **34,642** |
| 净增 | **+9,047** |
| 全站归档总数（含 10-02 之前） | 25,705 → **34,752** |
| 恢复条目（当前所有文件里都没有的 id） | **9,612 条** |
| 归位后被 `dedupeItems` 合并的同文 | 553 条 |
| 恢复条目中「历史最后出现日 ≠ 归位日」 | 21 条 |
| 现有条目按新闻日会跨日（保留原位，未搬） | 320 条 |

> 恢复期间远端又推了 4 轮自动采集（14:23 / 14:27 / 14:38 / 14:53 UTC，11-10 从 800 涨到 852），
> 变基到最新基线后按「HEAD ∪ origin/main」的全部历史版本重算了一次并集，
> 因此 11-10 的最终条数是 **1,218**，11-03 为 **1,530**。

逐日恢复后条数（只在净增 >0 的日子列出）：

| 日期 | 恢复前 | 恢复后 | 净增 |
|---|---|---|---|
| 10-08 | 795 | 919 | +124 |
| 10-09 | 794 | 879 | +85 |
| 10-13 | 787 | 959 | +172 |
| 10-14 | 795 | 1,139 | +344 |
| 10-15 | 789 | 1,174 | +385 |
| 10-16 | 788 | 1,145 | +357 |
| 10-19 | 792 | 1,050 | +258 |
| 10-20 | 792 | 1,091 | +299 |
| 10-21 | 796 | 1,094 | +298 |
| 10-22 | 785 | 1,139 | +354 |
| 10-23 | 796 | 1,093 | +297 |
| 10-26 | 795 | 949 | +154 |
| 10-27 | 795 | 1,021 | +226 |
| 10-28 | 795 | 1,013 | +218 |
| 10-29 | 794 | 1,121 | +327 |
| 10-30 | 788 | 1,070 | +282 |
| 11-02 | 775 | 1,461 | +686 |
| 11-03 | 800 | **1,530** | +730 |
| 11-04 | 797 | **1,720** | +923 |
| 11-05 | 800 | 1,509 | +709 |
| 11-06 | 800 | 1,596 | +796 |
| 11-09 | 800 | 1,457 | +657 |
| 11-10 | 852 | 1,218 | +366 |

- **11-03 / 11-04 的「历史并集」2,082 / 1,869 是虚高的**：其中一部分是把 A 日的条目临时写进 B 日
  再被 800 截断造成的重复计数。按新闻日归位后，两天的真实归档条数是 **1,530 / 1,720**。
- 恢复后 **超过 1600 的只有 1 天（11-04 = 1,720）**，超过 800 的有 **23 天**。
  这说明 1600 仍不是安全线，但已能覆盖绝大多数交易日。
- `10-11` / `10-24` 没有新增条目，仅因写入时按 `ts` 倒序归一了顺序（无增删）。
- `index.json` / `latest.json` / `search.json` 全部重建并校验：index 计数不符 **0**，
  `search.total` 等于窗口内实际条数，`latest` 正好 200 条。
- `search.json`：**10,747,949 B / gzip 2,350,973 B**（60 个新闻日）。

未改动：仅标题/摘要的历史切片、早报文件、K 线/快照/quotes、`_last-run.json`、采集频率、
新闻日边界、Worker。

### 测试

- `tests/index-sox.test.mjs` / `tests/index-sensex-vnindex.test.mjs` 里写死「日 89 根」「末根 2026-11-06」
  的行情断言**每天都会漂移**，全绿的判定变成靠改测试。改为不随日期漂移的判据：
  起点日期固定、根数只钉下限、末根不早于基准日、全量末根不晚于日 K（`_full` 由另一个脚本生成，允许落后一天）。
- 全套 **339 项通过 / 0 失败**（50 个测试文件）。

### 1600 的定位（仍是临时值）

1600 不写死为终值。正常交易日真实基数约 1,100~1,200，1600 的余量只有 30~40%；
遇到 11-04 那种突发大新闻的日子（1,720）仍会触顶。待 5~7 个交易日实测后再定终值。

## [2.11.0] - 2026-11-10

> 中版本：修的是**用户可见的数据丢失**——当天归档满载后，早盘条目被后续轮次静默挤掉。
> 版本理由按规则第 ② 条（造成用户可见错误数据 / 数据丢失），不是补丁位。

### 修正

- **当日归档上限 800 → 1600**（`src/quota.mjs` 的 `DAY_TOTAL`，全局唯一常量）。
  该值是**临时值**：待 5~7 个交易日实测后再定终值，当前目标是保证不淘汰早盘条目。
  配额桶不变（官方四源 ≤40、宏观频道 ≤120），其余由「普通档」填满——普通档没有独立常量，
  等于 `DAY_TOTAL - 40 - 120`（1600 → 1440），上限只有一个来源。
  `scripts/backfill-pbc-days.mjs` 里写死的 800 改为引用 `DAY_TOTAL`。

### 背景（为什么 800 一定不够）

`selectDayItems()` 自 2.4.21 起每轮都对「合并后的全量候选」按时间倒序重排再取前 N 条，
满载后新条目会挤掉当天**最早**的条目，而日志只打印 `+N`，删除完全静默。
2026-11-10 的实测（诊断基于 git 历史里该日文件的 57 个版本）：

- 全天唯一条目 **1,146** 条；17:38 CST 触顶 800；
- 之后到 21:53 共 18 轮，每轮 `+N / -N` 完全对称，累计新增 329、消失 329；
- 被淘汰的 344 条几乎全部落在 **08:00–12:00 CST**，收盘后当天的归档只剩 12:04 以后的条目。

### 新增

- **`data/_last-run.json` 增加 `news` 字段（只增不改，`ok/label/count/ms/error` 一字未动）**：
  `cap`、`candidates`（合并去重后的候选总量）、`kept`（实际保留）、`evicted`（配额淘汰）、
  `deduped`（同文合并）、`added`，以及按日的明细 `days[]`。
  这样即使以后再次截断，也能从 git 历史里反算出「本来应该有多少条」。
- **`scripts/news-volume-stats.mjs`（只读）**：逐日读 git 历史里 `data/archive/<day>.json` 的所有版本，
  给出「唯一条目总数 / 当前条数 / 丢失 / 历史峰值 / 单轮最大候选 / 是否触顶」，
  优先用 `_last-run.json` 的 `news`（2.11.0 起才有），缺失时用相邻两版 id 并集近似。
  `--days N`（默认 7）/ `--all` / `--json`；快照只写 `.local/metrics/`，不进版本库。

### 已知不足（如实记录）

- 1600 仍不是安全线：按「历史所有版本并集」计，2026-11-03 / 11-04 / 11-06 的当日唯一条目分别为
  **1,869 / 2,082 / 1,641**（前两日含新闻日边界迁移造成的临时写入，11-06 基本是真实体量）。
  也就是说最忙的日子仍会触顶。本次**没有**引入新的淘汰策略（例如保住最早条目、冷热分层），
  先按用户决策只抬上限并建立测量，超限情形由 `news.evicted` 暴露。
- `search.json` 会变大（62 天窗口，每条约 309 B / gzip 约 69 B）：
  当前 7.9 MB（gzip 1.76 MB）；11-10 恢复到 1,146 条后 8.0 MB（gzip 1.78 MB）；
  按工作日 1,500~1,600、周末约 500 估算稳态 24~25 MB（gzip 5.3~5.6 MB）。
  检索索引是用户 focus / 输入搜索框时才拉取的懒加载资源，不影响首屏；但已接近需要分片的量级。

### 测试

- `tests/quota.test.mjs`：把写死的 800 断言改为 `DAY_TOTAL`，并把「总量不足上限」「官方很多」等
  用例的样本量抬到 2,000 条以上，否则在新上限下测不到截断。
- 新增 2 项：**1,146 条（11-10 实测体量）不触发任何淘汰**、`DAY_TOTAL === 1600` 且 `40+120` 的桶和。
- 全套通过（见提交说明）；`index-sox` / `index-sensex-vnindex` 的 K 线根数断言为**历史遗留的日期漂移**
  （断言写死了「日 89 根」这类随交易日增长的数字），与本次改动无关，未在本次修复。

## [2.10.1] - 2026-11-07

> 补丁位：修 Worker `/kline` 的取数缺陷，不新增用户可见功能。
> 版本理由：无新能力、无数据结构变更，属 bug 修复，故为补丁位而非 2.11.0。

### 修正

- **Worker `/kline` 补东财兜底**（`worker/worker.js`）：`handleKline` 原先只有新浪、腾讯两条分支，
  `sina` / `tx` 都为 `null` 的标的会一路落到 `暂无可用 K 线数据源`。
  2.10.0 只给 Worker 加了 `sox` 的 `INDICES` 映射，映射只影响 `/quote`，K 线仍然取不到——
  SOX 的 `251.` 段在 Worker 里**根本没有取数路径**。
  现在新浪、腾讯都不适用时改走东财 `push2his` 镜像（`klt` 101/102/103 对应日/周/月，
  分钟为 1/5/15/30/60），响应字段与既有分支一致（`{t,o,c,h,l,v}`）。
- **一并恢复的标的**：`sox`（本次新增）与 `n225`、`dax`、`ukx`、`kospi`、`sensex`。
  后五个是**历史遗留**的坏路径——它们的 `sina` / `tx` 一直是 `null`，Worker 的 `/kline` 长期返回 404；
  因为站点与采集器都不依赖 Worker，K 线会回落到本地 `_full.json`，用户在页面上没有察觉。
- **既有 CN / 港 / 美分支未改动**：新浪（CN）与腾讯（HK/US）两条路径一行未改，
  东财兜底只在两者都不适用时触发，属共享路径，没有按标的写分支。
- 数据文件、采集频率、快照口径均未变；没有回填、没有重写历史文件。

### 测试

- `tests/worker-indices.test.mjs` 加 1 项：锁定 `/kline` 的新浪 → 腾讯 → 东财回退顺序，
  以及 `EM_KLT` 的日/周/月周期码（101/102/103）——漏掉周期码会让 `sox` 的 1w/1M 返回 400。
- 全套 **334 项**通过。

### 部署实测（2026-11-07）

- Worker 版本 `c4e69c85-b2af-4ac7-94d8-0901b090fa94`，`/health` = `{"ok":true,"indices":23}`。
- `/quote?secids=251.SOX&keys=sox`：`price 9390.25`、`prevClose 9011.14`、`changePct +4.21`、
  `asOf 2026-11-07T05:00:00+08:00`。
- `/kline?key=sox`：日 89 根（`2026-07-06` → `2026-11-06`）、周 18 根、月 5 根。
- 回归：`sh_comp`（新浪）3649.177、`hsi` / `dji`（腾讯）24481.86 / 51285.73 均正常。

## [2.10.0] - 2026-11-07

> 中版本：新增一个对用户可见的行情标的——**费城半导体指数 SOX**（指数 22 → 23，标的 61 → 62）。
> 版本理由：新增用户可见数据源/标的属于中版本（规则第 2 条），不抬到 3.0.0。

### 新增

- **费城半导体指数 `sox`**，落 `US` 组，与 `dji/ixic/spx` 并列：
  - 后端 `src/sources.mjs#INDICES`：`secid: '251.SOX'`。
    ⚠ **不是 `100.` 段**——`251` 是东财另一套海外指数转播市场，实测实时价 / 日 K / 分钟 K 全部可用，
    `f124` = 北京 05:00 = 16:00 ET，与 `BAR_CLOSED_AT.US` 精确对齐。
  - 前端 `assets/market.js#META` 同步一行；`assets/app.js` 的 `CODE_MAP` 加 `sox: 'SOX'`，
    搜索别名加 `费城 / 半导体 / 芯片 / 费半 / phlx / semiconductor`（中英文都能搜到）。
  - Worker `worker/worker.js#INDICES` 加 `sox: { secid: '251.SOX', market: 'US' }`（与 `sources.mjs` 逐项一致）。
- **K 线**（新增 `data/kline/sox.json` / `_1w` / `_1M` / `_full.json`）：
  - 日 **89 根**、周 **18 根**、月 **5 根**；全量与日 K 同为 **89 根**。
  - **日 K 起点 2026-07-06，只有约 89 根**——这是东财 251.SOX 的**转播起点**，不是本站截断：
    实测指定 `end=20250101` 返回 0 行（不是 `lmt` 分页问题）。
  - **没有用 SOXX / SMH 等 ETF 补历史**：那是基金不是指数，补上去等于把两条不同口径的线混成一条。
  - `scripts/update-kline-full.mjs` 新增 `SHORT_HISTORY_KEYS = new Set(['sox'])`：
    原 `MIN_BARS = 1050` 门禁会把 89 根判为「不当全量写」，白名单把门槛降到 30，
    否则 `_full.json` 永远写不出来。
- **分钟 K**（`data/kline/min/sox_{1m,5m,15m,30m,60m}.json`，根数 390 / 1000 / 521 / 261 / 140）：
  `scripts/update-kline-minute.mjs#TARGET_KEYS` 加 `'sox'`——腾讯无代码、新浪无日 K，
  分钟只能由服务端预生成（客户端直连东财不可靠，既有结论）。
- **快照**：不改 `src/snapshot.mjs`。sox 落 `US` 后自动进 am/pm，`lastClosedBarDate` 的 T−1 判定、
  半日市与假日表全部复用 `market-calendar.json` 的 `US` 口径，与 `dji/ixic/spx` **完全一致**，没有独立分支。
- 缓存串 `20261106j → 20261107a`。

### 数据源结论（2026-11-07 实测）

| 源 | 实时价 | 日/周/月 K | 分钟 K |
| --- | --- | --- | --- |
| 东财 `251.SOX` | ✅ | ✅（89 / 18 / 5） | ✅ |
| 新浪 `gb_sox` | ✅ | ❌ `US_MinKService.getDailyK?symbol=sox` 返回 null | ❌ |
| 腾讯 `usSOX` | ❌ 空 | ❌ | ❌ |

⇒ 日/周/月只有一个源（东财）。`sina` / `tx` 字段均为 `null`，不做伪装备源。

### 文档

- `README.md` / `README.en.md`：指数名录加 SOX 行；**按实测重算所有计数**
  （22 → 23 指数、61 → 62 标的、55 → 56 批量行情、28 → 29 全量 K 线、29 → 30 日/周/月、8 → 9 分钟标的）。
  原先写的 59 是 2.8.0 加 `sensex/vnindex` 之后没更新，属于陈旧数字，本次一并对齐。
  英文版指数表还缺 `sensex` / `vnindex` 两行，一并补上。
- 两版都在指数表下写明 **「日 K 自 2026-07-06 起，仅约 89 根」** 及其原因，
  避免三个月历史被误读成全量。
- 新增 **§8.2 刻意不做的两件事（2026-11-07 决策）**：纳指期货 NQ 暂不加入
  （23 小时连续交易与「日盘收盘定稿」模型冲突，会污染 pm 快照与日 K 定稿；`ndx` 已覆盖同一标的；
  将来要做需新增 `FUT` 会话类型）；行情不扩到个股（报价侧宽裕，瓶颈是 K 线请求量 70 → 370/小时
  远超封禁阈值，以及每天 +200MB blob、5GB 上限约 6 个月）。

### 测试

- 新增 `tests/index-sox.test.mjs`（7 项）：`251.SOX` 与 US 分组、`sina/tx` 为 null、
  前端 META / `CODE_MAP` / 搜索别名、Worker 一致性、am/pm 同口径、日 89 根自 `2026-07-06`、
  周 18 / 月 5 / 全量 89、5 个分钟周期、短历史白名单、`quotes.json` 62 项。
- 3 个既有测试的卡片总数断言 `61 → 62`（`index-a500` / `index-sse50` / `index-sensex-vnindex`）。
- 全套 **333 项**通过；`verify-instrument.mjs --key sox --skip-snapshot` **14 项全通过**
  （当日 pm 快照需等 16:12 的采集，历史不回填）。

## [2.9.2] - 2026-11-06

> 补丁位：2.9.0 P1 的补全——收盘后，K 线弹窗里当日 bar 不再标「实时」，改为「收盘（日线）」。

### 修正

- **K 线 marker 的收盘语义**（`assets/quote-status.js#klineMarker`）：
  当日 bar 且该市场 `sessionAt().phase === 'post'` → 返回 `收盘（日线）`。
  判定全部复用既有 `sessionAt` / `dayCloseMs` / 假日表，不按市场写分支。
  - 半日市：`sessionAt` 按 `halfDays.closeTime` 提前收市，收盘后同样标「收盘（日线）」。
  - 跨时区（美股）：bar 日期用**市场本地日期**，北京次日凌晨 `phase=post` 且 bar 日期=市场今天 → 收盘（日线）。
  - 休市日却出现当日 bar：不视为收盘，标「休市日无当日 bar」。
  - 本地普通日 K 的 `generatedAt` 早于当日收盘 → 仍标「盘中值·未定稿」（不掩盖盘中值）。
  - `_full` 的未收盘当日 bar 仍标「盘中值·未定稿」；盘中仍标「盘中值·未定稿」。
- `assets/market.js` 把本地日 K 的 `generatedAt` 以不可枚举属性 `__generatedAt` 带给 marker；
  `assets/app.js` 传 `dataAt`，并把 `closed` 映射为灰色状态。
- 缓存串 `20261106i → 20261106j`。

### 测试

- `tests/kline-partial.test.mjs` 从 5 项扩到 9 项：收盘后当日 bar、本地收盘后/前、半日市、休市日、
  美股跨时区；全套 **326 项**通过。

## [2.9.1] - 2026-11-06

> 补丁位：2.9.0 的口径更正——印度不进 pm、am 按 T-1；并修掉「收盘后源时间滞后导致卡片一直标盘中值」。
> 版本理由：这是同一批工作的收尾修正，不新增用户可见能力，按补丁位；没有抬到 2.10.0。

### 修正

- **印度口径**（按消费方最终规则）：
  - `buildSnapshot()` 在 `session === 'pm'` 时剔除 `market === 'IN'`：BSE 18:00 才收盘，晚于 pm 16:12，
    下游收盘复盘也不使用印度。pm 的 `coverage.total` 随之从 61 变为 60（有印度时）。
  - 撤掉 2.9.0 误加的 `BAR_CLOSED_AT.IN = '18:00'`；`am` 里印度落到默认 15:00，
    12:05 时当天必然未收完 ⇒ 取 **T−1**，与 `DE/US/EU/UK` 完全同一套 `lastClosedBarDate` 判定，
    没有独立分支。
  - `pm-gate` 从未包含 `sensex`（关键 key 一直是 `csi300/hsi/hs_tech/sge_au9999`），本次无需改其逻辑。
  - 2026-11-06 的 pm 里 `sensex = 80,157.57`（盘中值）按「历史快照不回填」保留原样，
    但已不再作为收盘基准使用。
- **收盘后 quotes 定稿**（`src/quote-finalize.mjs` + `collect.mjs`）：
  东财印度指数的 `f124` 在 17:45 冻结（价格 18:23 才变成收盘 81,028.02），
  旧逻辑只看源时间，导致 20:00 仍判「盘中值」。现在凡「已收盘 + 源时间早于收盘」的标的，
  统一改用日 K 当日收盘覆盖，`asOf` 写收盘时刻、`priceSource = dailyK`；
  取不到日 K 时保留原值（前端继续显示「17:45 · 盘中值·未定稿」）。
  - 前端 `quoteStatus` 对 `priceSource === 'dailyK'` 显示 **「收盘（日线）」**；
    `app.js` 在直连与本地快照合并时，若本地定稿的 `updatedAt` 更晚，则用本地覆盖直连的滞后值。
  - 不按市场写分支：A股/港股/日韩/越南/印度/欧美只要满足条件都走同一条路。

### 测试

- 新增 `tests/quote-finalize.test.mjs`（5 项）：收盘判定、已收盘/未收盘/午休边界、
  `applyDailyClose` 字段与涨跌幅、有/无日 K 两条路径、卡片「收盘（日线）」与「17:45 盘中值」。
- `tests/snapshot-closed.test.mjs` 移除印度 18:00 断言，新增「印度与欧美同为 T−1」。

### 缓存

- 前端资源串 `20261106h → 20261106i`。

## [2.9.0] - 2026-11-06

> 中版本：修复用户可见的错误数据（日 K 当日 bar 把盘中值当收盘），并新增「收盘前只读同步」能力。
> 版本判定：按本文件顶部规则，PBOC 错日同类（用户可见错误数据）应进中版本；`2.6.0` 已被上海金实时占用，
> 故取**下一个中版本 2.9.0**（当前最高 2.8.1）。

### 背景（2026-11-06 事故）

下游 dsh「交易日收盘复盘」17:00 只读本地文件，以 `data/snapshots/<date>_pm.json` 为收盘基准。
云端 16:14:06 已生成正确的 pm（恒指 24,481.86、上海金 868.57），但本机 HEAD 停在 15:54、
pm 文件 17:54 才被拉到本地 ⇒ 下游找不到 pm，退回 `quotes.json` 的 15:52 截面
（港股 15:53 竞价前价、黄金 15:23）。兜底的 kline 也不安全：`hsi_full.json` 24,533.33 是 12:18 午盘值，
`hsi.json` 24,477.43 是 15:48 盘中值。

### 新增

- **收盘前只读同步**（`scripts/sync-close.ps1`）：只做 `git fetch` + `git merge --ff-only`，
  不采集、不提交、不生成数据；只把远端已提交的 pm 提前落到本地。
  - 工作日 **16:18 / 16:33 / 16:48** 三档（Windows `MacroNews-Sync-1618/1633/1648`）。
  - 日志 `.local/logs/sync-close-*.log`，台账 `.local/metrics/close-sync.jsonl`
    （`result / behind / ahead / headBefore / headAfter / pmExists / pmCapturedAt / pmGate`）。
  - 本地有独有提交或工作区不干净 → 安全跳过，绝不 stash、绝不产生合并提交。
- **pm 门禁自证**（`src/pm-gate.mjs` + `scripts/check-pm-gate.mjs`）：
  `capturedAt >= 16:10`、`date = 当日`、`isTradingDay = true`、关键 key 的 `asOf` 是当日。
  CLI 可重复运行：`node scripts/check-pm-gate.mjs --date 2026-11-06`（不通过退出码 1）。

### 修正

- **收盘定稿窗口**（`scripts/update-kline-last.mjs`）：
  判据从「当前是否在交易时段」改成「今天这根收盘 bar 写过没有」——
  收盘后若文件 `generatedAt` 仍早于当日日线收盘，就补一次；写成功后 `generatedAt >= 收盘时刻`，天然幂等。
  - 不设 `close+45min` 上限：`kline-minute.yml` 每小时 :17 跑，日/韩/欧/英/上海金的 :17 恰好落在收盘后
    **47 分钟**，加上限会让这 5 个市场永远定不了稿。改为「收盘 +2 分钟之后、只要没写过就补」。
  - 午休 / 盘前 / 周末 / 假日不补写（最近一次日线收盘是昨天，不属于「今天」）。
- **全量文件剔除未收盘当天 bar**（`scripts/update-kline-full.mjs`）：
  全量每天 12:18 生成，此时 A股/港股/日韩/上海金/印度/越南都未收盘；按各市场「最近一次日线收盘」
  裁掉当天 bar，存量里的当天 bar 也先裁再 `decideBars`（否则会被当成缺失历史合并回来）。
- **pm 生成时刻**（`src/snapshot.mjs`）：`pm.readyAt 16:02 → 16:12`，
  并在写盘前用 `checkPmGate` 再验一次（`--session pm --date 今天` 与 `--backfill` 路径都拦）。
- **印度/越南的日 K 收完时刻**：`BAR_CLOSED_AT` 补 `IN: 18:00`、`VN: 15:45`。
  漏掉时 pm（16:12）会把印度当天的盘中 bar 当收盘价——
  11-06 实测 pm 里 `sensex = 80,157.57`（`asOf` 标了当天），官方收盘是 **81,028.02**。
  该 pm 已按「历史快照不回填」保留原样，只修生成规则。
- **前端「盘中值·未定稿」**：
  - K 线头部：当日 bar 且（该市场仍在盘中 / 来自 `_full` 全量兜底）→ 不写「实时」，
    改「盘中值·未定稿」（`assets/quote-status.js#klineMarker`，`app.js` 传入 market + 假日表）。
  - 行情卡片：已收盘但源时间早于该市场收盘 → 卡片从「延迟」改为「盘中值·未定稿」。
- **台账说真话**（`scripts/collect-and-push.ps1`）：
  新增 `collected / quotesGeneratedAt / pmSnapshotExists / pmCapturedAt`；
  跳过采集时 `skipReason = news-fresh`（此前 `_last-run.json` 有变化就会记成
  `result=ok, filesWritten=1, skipReason=""`，事后看不出没采）。

### 回填（2026-11-06 当日 bar）

- `<key>.json` 收盘定稿 17 个：`sh_comp 3649.18`、`sz_comp 11175.78`、`chinext 2465.23`、
  `star50 1253.2`、`bse50 888.48`、`csi300 4054.28`、`sse50 2787.41`、`a500 4914.08`、
  `csi500 6597.35`、`csi1000 6505.35`、`hsi 24481.86`、`hs_tech 4078.23`、`n225 57434.77`、
  `kospi 5059.69`、`sensex 81028.02`、`vnindex 1726.72`、`sge_au9999 868.57`。
  其中受下游门禁约束的 `hsi / hs_tech / csi300 / sge_au9999` 与 pm 快照**逐项相等**（差 0）；
  `dax / cac40 / ukx` 只是盘中更新（欧洲当时仍在交易），不属于定稿。
- `<key>_full.json` 剔除未收盘的 11-06 bar 共 19 个（hsi 24,533.33、hs_tech 4,081.75、
  sge 867.6、sensex 79,934.35、vnindex 1,732.02 等），文件改以 11-05 收尾；
  次日 12:18 全量会以已收盘的 11-06 重新入列。
- **事故与修复**：19:54 的本机 `MacroNews-Collect` 与正在编辑的工作区相撞，
  `git stash pop` 在 `data/kline/cac40.json` / `ukx.json` 上留下冲突标记，随后被误提交；
  已在 `face523d` 从最后一个已知良好的云端提交 `b95a7e3c` 取回这两个文件
  （写入前双向校验：当前文件必须解析失败、目标 blob 必须解析成功）。

### 未改动

- `worker/`、采集频率、pm 的字段结构（`quotes.<key>.price / capturedAt / date / isTradingDay`）均不变。
- 历史时点快照不回填、不重写（含 11-06 pm 里印度的盘中值）。
- 15 秒行情轮询与 `patchQuotes` 原地更新不变。

### 缓存

- 前端资源串 `20261106g → 20261106h`。

## [2.8.1] - 2026-11-06

> 补丁位：行情分组顺序按实际关注顺序重排；顺带修掉「未收录市场被顶到最前」的排序缺陷。

### 修正

- **分组顺序**：`assets/app.js` 原有的 `ORDER` 只列到 `CN ETF HK US JP EU UK KR CMDTY SGE FX`，
  2.8.0 新增的 `IN` / `VN` 不在表里，`indexOf` 返回 -1 ⇒ 印度、越南被排到 A股之前，顶到了最上面。
  - 抽出模块级 `MARKET_ORDER`（`buildQuotes` 与 `patchQuotes` 共用，原先两处各写一份、容易漂移），
    顺序改为 **A股 → 场内ETF → 港股 → 美股 → 欧洲 → 英国 → 大宗商品 → 上海金 → 外汇 → 日本 → 韩国 → 印度 → 越南**。
  - `marketRank()` 把未收录的市场排到**最后**（而不是最前），以后再加市场不会再出现同样的跳动。
- 前端资源串 `20261106f → 20261106g`。

## [2.8.0] - 2026-11-06

> 中版本：新增用户可见数据源——印度 SENSEX（孟买30）与越南 VNINDEX 两张行情卡，含实时价、K 线与休市表。

### 新增

- **印度 / 越南指数卡片**：`sensex`（印度SENSEX，`100.SENSEX`）与 `vnindex`（越南VN指数，`100.VNINDEX`），
  并入东财实时批（15 秒轮询）与 `data/quotes.json`（59 → 61 项，指数 20 → 22）。
  - **为什么印度是 SENSEX 而不是 NIFTY 50**：东财「全球指数」全量 63 个里只有 SENSEX；
    `100.NIFTY` / `100.NIFTY50` / `100.NSEI` / `100.CNXNIFTY` 等 secid 实测全为空，
    新浪 `int_nifty` 返回空串、腾讯 `usSENSEX` / `usNIFTY` 均不存在 ⇒ 没有可核验的 NIFTY 50 源。
  - 两个标的在新浪 / 腾讯都没有代码，`sina` / `tx` 一律 `null`，只能走东财（与 n225 / dax / ukx 同）；
    Worker `INDICES` 已同步。
- **交易时段**（`assets/quote-status.js`，IANA 时区）：
  - 印度 BSE：09:15-15:30 IST（`Asia/Kolkata`）。
  - 越南 HOSE：09:00-11:30 / 13:00-14:45 ICT（`Asia/Ho_Chi_Minh`；14:30-14:45 为收盘集合竞价）。
- **休市表**（`assets/market-calendar.json`）：
  - `markets.IN` 16 天：NSE Capital Market 段 2026 交易日历 + 2026-01-15 市政选举临时休市。
    NSE 货币衍生品通函另列的 02-19 / 03-19 / 04-01 / 08-26 是**结算假日**、股票段照常交易，未纳入。
  - `markets.VN` 13 天：HOSE《Notice of trading holiday schedule for 2026》(2025-12-09) 与
    《Updated New Year 2026 Trading Holiday》(2025-12-25)——新年 01-01~01-02、春节 02-16~02-20、
    雄王节 04-27、04-30 / 05-01、国庆 08-31~09-02。
  - 两国 `coverageByMarket` 只到 2026-12-31（2027 官方表尚未公布），已写入 `gaps`；
    超出后只按交易时段显示「已收盘」，不猜休市。
- **K 线**（`collect.mjs --kline-only` + `update-kline-full.mjs`）：
  - `sensex`：日 1000 / 周 1821 / 月 443 / 全量 8889 根（1990-01-01 起）。
  - `vnindex`：日 1000 / 周 1821 / 月 195 / 全量 3979 根（2010-09-20 起；源侧只有约 16 年，
    月 K 不足 200 根属数据边界，不是生成失败）。
- **搜索与代码展示**：`CODE_MAP` 输出 `SENSEX` / `VNINDEX`；`MKT_ALIAS` 补「印度 孟买 bse」
  「越南 胡志明 hose vn」；分组新增「印度」「越南」。

### 缓存

- 前端资源串 `20261106e → 20261106f`。

### 未改动

- 时点快照按既定规则**不回填历史**：2026-11-06 的 am（11:30）不含两个新标的；
  当天 pm（16:02 后生成）起包含，更早的历史文件保留原缺口。
- 15 秒行情轮询、`patchQuotes` 原地更新、要闻流首帧回填均不变。

### 测试

- 新增 `tests/index-sensex-vnindex.test.mjs`（6 项）：INDICES / META / Worker 映射一致；
  代码 / 别名 / 分组 / 假日表缺省时的降级窗口；IN 与 VN 的盘中、收盘、午休判定；
  休市表条数与关键日期（并禁止把结算假日混入股票段）；K 线名称与根数；`quotes.json` 有价。
- `tests/index-sse50.test.mjs` / `tests/index-a500.test.mjs` 的总数断言 59 → 61。
- 全套 **299 项**通过（293 + 6）。

## [2.7.3] - 2026-11-06

> 补丁位：阅读器（新闻弹窗）刷新时也随首帧一起打开；顺带修掉 2.7.2 快照只存 40 条导致的分类计数错位。

### 修正

- **阅读器刷新重绘**：2.7.2 之后要闻流本身能原样回来，但阅读器仍挂在
  `restoreFeedUI()` 的末尾——也就是 `latest.json` 之后（Pages TTFB 0.7~16s）。
  于是刷新后先看到列表、隔一会儿弹窗才「冒出来」，仍是一次重绘。
  - 抽 `restoreReaderUI()`，在 `paintFeedFromCache()` 里**紧随列表与滚动位置**调用：
    按 `id` 优先、`url` 兜底在当前可见列表里定位，连 `.rd-box` 的 `scrollTop` 一起还原。
  - 已打开时直接返回（`!$('#readerModal').hidden` 守卫），`restoreFeedUI()` 末尾改成兜底调用，
    不会二次渲染、也不会把视口重置回顶部。
  - 快照里正文只保留当前可见那批，所以刷新恢复打开的那条**直接有全文**，不再触发
    「先摘要、再异步补全文」的二次重绘。
- **增量补插后阅读器会跳错条**：`patchFeed()` 在顶部插入新条目后所有下标整体后移，
  而 `readerIdx` 还是旧值。新增 `readerKey`（打开时那条的 id）与 `syncReader()`，
  列表对齐后按 id 重新定位；`stepReader` 翻页时同步更新 `readerKey`。
- **分类计数与快照条数对不上**：2.7.2 的 `saveFeedCache` 只存了 `max(PAGE, S.shown)` 条
  （默认就是 40），刷新回填后分类条显示「全部 40」，而母集说明是「最新快照 200 条」。
  改为**存整份 `S.items`**（正文仍只留当前可见那批），并新增 `feedMetaText()`
  统一母集文案，`saveFeedCache` 不再抄 DOM 里的旧值。
- 归档某天不写缓存改用 `S.items !== S.base` 判断（比 `openedDay` 更稳：当天归档只换 `S.items`）。
- `renderFilters()` 增加计数签名，条数没变就不重建那一排按钮。
- **缓存**：前端资源串 `20261106d → 20261106e`。

### 测试

- `tests/refresh-restore.test.mjs` 增加 2 项（共 9 项）：阅读器随快照首帧打开、
  已打开不重复渲染、补插后按 id 校正下标；快照存整份列表、归档天不入缓存、母集文案按数据计算。
- 全套 **293 项**通过（291 + 2）。

## [2.7.2] - 2026-11-06

> 补丁位：刷新时「非必要不重绘」——要闻流首帧按快照长回来，新数据只补插顶部新增条目。

### 修正

- **要闻流刷新仍整块重绘**：2.7.1 之后行情网格与 K 线弹窗已经能原样恢复，
  但要闻流走的是「先显示骨架 → `latest.json` 回来 → 整块 `innerHTML` 重建 → 再滚回原位」，
  硬刷新时仍会看到「闪一下、列表重现」。
  - **快照回填**：新增 `saveFeedCache` / `paintFeedFromCache`。每次渲染后把
    **已渲染的**列表（只存渲染字段，正文只保留当前可见那批）与 `qMeta` 存进
    `sessionStorage['macroNewsFeed.v1']`；boot 时在 `await ensureCalendar()` **之前**
    （即首帧）同步画回来，并把筛选、已显示条数、滚动位置一并定位好。
  - **增量对齐**：`latest.json` 到达后先走 `patchFeed()`——新旧列表完全一致时
    **一个 DOM 节点都不碰**；顶部多了新条目时只插入新节点，并按插入高度补偿 `scrollY`
    （视口内容不动）；对不上（条目被删改 / 换了筛选）才回落到 `runSearch('')` 整块重建。
  - 条目卡片加了 `data-id`，点击下标改为**点击时按 id 反查**（`idxOfItem`）：
    顶部补插后旧节点的闭包下标会错位，阅读器的上/下一条会跳错。
  - 搜索结果与归档某天不进缓存（`S.q || openedDay` 直接跳过），刷新后仍回到最新要闻流；
    `openDay` 里 `openedDay` 的赋值上移到 `renderFeed()` 之前，避免归档天被写进缓存。
- **行情首帧的状态文案**：`saveQuoteCache` 一并存下各分组的「交易中/休市」（`groups`），
  `buildQuotes(quotes, statusOf, openMap)` 回填时直接用它。否则假日表还没到，
  首帧只能按本地时区降级判断，先画错再被 `patchQuotes` 改回来——又是一次文案跳动。
- **缓存**：前端资源串 `20261106c → 20261106d`。

### 未改动

- 15 秒行情轮询、`patchQuotes` 的原地更新、K 线取数与缩放恢复均不变。
- `sessionStorage` 不可用或被浏览器清空时静默跳过：退化为原来的「取到再画」，不报错。

### 测试

- `tests/refresh-restore.test.mjs` 增加 3 项（共 7 项）：要闻流快照的存与取、
  首帧回填（筛选/条数/滚动一起）、增量路径「一致时不碰 DOM / 只插顶部 / 不整块重建」、
  boot 里 `paintFeedFromCache` 早于 `await ensureCalendar()` 与 `latest.json`。
- 全套 **291 项**通过（288 + 3）。

## [2.7.1] - 2026-11-06

> 补丁位：刷新恢复不再「闪一下、窗口重现」——先按快照把画面长回来，新数据只改数值。

### 修正

- **刷新仍有可见重绘**：刷新本身不会退出行情页与 K 线弹窗（2.4.12 的状态恢复），
  但恢复顺序是「先取行情 → 再画卡片 → 最后开弹窗」，用户看到的是
  空白网格 → 卡片弹出 → K 线窗口晚一步出现，即「闪一下，然后原窗口重现」。
  - **行情网格**：新增 `saveQuoteCache` / `paintQuotesFromCache`。每次真正变化的渲染后
    把**已渲染过的**卡片状态（含状态文案）存进 `sessionStorage['macroNewsQuotes.v1']`；
    boot 时在 `await ensureCalendar()` 之后、取行情之前，用同一份 `buildQuotes()`
    同步画回来。首帧就是离开时的样子；新数据到达后由 `patchQuotes` 只改数值/颜色/文案，
    结构不变就不重建（`lastQuoteSig` 复位以保证一定会 patch，不会被「行情没变」跳过）。
  - **K 线弹窗**：`restoreKlineUI()` 从 `renderQuotes().then(...)` 链尾移到取行情之前，
    弹窗在首帧后立即打开；`saveUI` 额外记录弹窗名称与现价，`openKline` 在行情还没到
    时先用它撑住头部，避免「先显示代码/空价、再跳一次」。
  - `buildQuotes(quotes, statusOf)` 从 `renderQuotes` 抽出，整体重建与快照回填共用，
    两条路径的 DOM 结构必须一致，`patchQuotes` 才能命中。
- **缓存**：前端资源串 `20261106b → 20261106c`。

### 未改动

- 15 秒轮询节奏、`patchQuotes` 的原地更新逻辑、K 线数据的取数与缩放恢复均不变。
- `sessionStorage` 不可用（隐私模式/配额满）时静默跳过：退化为原来的「取到再画」，不报错。

### 测试

- 新增 `tests/refresh-restore.test.mjs`（4 项）：`buildQuotes` 被两条路径共用；快照的存与取
  （含「存快照必须在 patch 早返回之前」「必须复位 `lastQuoteSig`」）；boot 里
  `paintQuotesFromCache` / `restoreKlineUI` 都在 `renderQuotes` 之前（禁止再挂回链尾）；
  弹窗名称/现价的存取与兜底。
- `tests/refresh-incremental.test.mjs` 同步改动后断言（重建调用改为 `buildQuotes`）。
- 全套 **288 项**通过（284 + 4）。

## [2.7.0] - 2026-11-06

> 中版本：新增用户可见能力——伦敦金 / 伦敦银 / 布伦特原油卡片由「本地快照」改为盘中实时刷新。

### 修正

- **三张外盘卡片永远显示「本地快照」**：`xau/xag/brent` 的实时价由服务端
  `fetchPortfolioQuotesFast` 每 15 分钟写进 `quotes.json`，前端实时批（东财 ulist + 腾讯 `v_*`）
  里都**没有**这三项，于是 `app.js` 一律给它们打 `__fromLocal` ⇒ 卡片状态写死「本地快照」。
  数据本身一直在更新，只是状态说不通：15 分钟前的价被说成「本地快照」，
  而同一页的「上海金」已经能标「实时」。
  - 前端：`assets/market.js` 新增 `TX_HF`（`hf_XAU` / `hf_XAG` / `hf_OIL`）与
    `fetchQuotesHF()`，浏览器直连腾讯 `qt.gtimg.cn`（*同主机、同样 `Access-Control-Allow-Origin: *`*）。
    源时间取腾讯的 `[12] 日期 + [6] 时间`（北京时间），距现在 ≤5 分钟即判「实时」。
  - **不能并入 `TX_CODE`**：那里按 `v_sh000001="a~b~c…"` 的 `~` 格式解析，`hf_*` 是
    逗号分隔的 14 字段；口径也不同（`hf_SI` 是 COMEX 白银、不是伦敦银）。
  - `fetchQuotes()` 改为**并行**取「指数批」与「外盘批」再合并：东财成功时
    `runQuoteBudget` 会直接返回、不再跑腾讯，外盘必须单独发一次请求。
  - 任一侧失败都不影响另一侧：外盘失败仍返回指数（卡片回落到 `quotes.json`），
    指数双源都失败时外盘三项照常显示实时。

### 测试

- 新增 `tests/commodity-quotes.test.mjs`（5 项）：`TX_HF` 映射（含「伦敦银必须 `hf_XAG`」）；
  `fetchQuotes` 合并两批、字段口径（开盘取 `[8]` 而非 `[2]`）、`updatedAt`；外盘失败不拖垮指数；
  东财失败时外盘仍在；`quoteStatus` 对 `CMDTY` 源时间 1 分钟内判「实时」。
- 全套 **284 项**通过（279 + 5）。

### 未改动

- `market: 'CMDTY'` 没有交易时段配置（24 小时品种），周末/每日 05:00-06:00 结算空档
  仍按「源时间 >5 分钟 → 延迟」处理，不臆造休市日历。

## [2.6.0] - 2026-11-06

> 中版本：新增用户可见能力——上海金卡片盘中显示实时价（此前整个交易日停在上一交易日收盘）。

### 修正

- **上海金卡片整天显示上一交易日收盘价**：`sge_au9999` 原先在 `DAILY_PUBLISH` 里限定
  「15:30 之后才取、且存量不是今天的才取」，而取的是上金所「每日行情」表（收盘后才有当天行）。
  结果是**从 15:30 收盘到次日 15:30，整整一个交易日卡片都停在昨收**
  （11-06 盘中实测：显示 `884.09`，即 11-05 收盘；同期实时价 `869.2`）。
  - 采集端：盘中（日盘 09:00-15:30 / 夜盘 20:00-次日 02:30）每轮改取东财
    `118.AU9999`（就是上金所 Au99.99，同品种），`updatedAt` 用源时间戳 `f124`；
    15:30 收盘后再取一次上金所官方日行情覆盖（当天官方行没发布就下轮重试，幂等）；
    官方行回退到上一交易日（`note=carried`）时**不得覆盖更新鲜的盘中实时值**。
  - 前端：`assets/market.js` 的 `sge_au9999` 补 `secid: '118.AU9999'`，并入东财实时批量请求。
    此前该项只有 `klineSecid`、没有 `secid`，永远不会被实时批取回，卡片只能读 `quotes.json`
    并被标成「本地快照」——**这个状态不是故障，是唤醒条件缺失**。
  - 前端：`assets/quote-status.js` 补 `SGE` 交易时段（日盘 + 跨日夜盘），否则收盘后只会显示
    「延迟」而不是「已收盘」。
- **跨日收盘时刻**：`lastCloseBefore` 原来只取「当天最后一个收盘分钟」，遇到跨日品种会把
  夜盘尾巴算成 `26:30`，也会吞掉当天 15:30 的日盘收盘。改为按当日全部收盘时刻从晚到早匹配，
  `date/hm` 一律由换算后的时刻反推。
- **缓存**：前端资源串 `20261105f → 20261106a`。

### 未改动

- 日K 最后一根仍由 `kline-minute.yml`（约 30 分钟一次）更新，本轮不动其频率。
- 其它以「一天发布一次」为真的品种（中间价 09:15、1Y 国债 17:00）逻辑不变。

## [Unreleased]

### 新增

- **本地新闻库**：`scripts/news-db/`，SQLite FTS5 + bigram 中文检索，数据库在
  `.local/news.db`（已 gitignore）。已回补 **2021-11-01 ~ 2026-10-31**：
  共 **525,411 条**（中新网 506,725、中国人民银行 1,627，其余为原有近 60 天全量内容）；
  当前 DB 约 **458 MB**。
  **已接入静态站**（2.2.0 上线近一年历史切片，2.4.10 补齐 09-20~10-04）：
  当前覆盖 **319 天 / 72,553 条 / 截止 2026-10-04**，更近日期走 `archive/` 全文。
  历史切片只有**标题、来源、时间、原文链接**，**不含摘要与正文**（72,553 条中 0 条含摘要）；
  09-04~10-04 华尔街见闻/东财/新浪为真实采集缺口（源站不留 30 天以上历史，无法回补），
  该时段实际以中新网/官方源为主，页面按 `archive ≥ 20` 规则如实标注来源。
- 工具：`import-archive.mjs`（导入现有 archive）、`backfill-chinanews.mjs`（按日归档）、
  `backfill-pbc.mjs`（央行列表分页）、`query.mjs`（检索 / 统计 / VACUUM）。
- 早报链路：`query.mjs` 增加 `--from/--to/--json` 日期窗口；`brief-candidates.mjs`
  按宏观关键词打分、跨源去重后输出候选清单，供每天 09:00 的 AI 早报挑选 ≤10 条。
- **每日宏观早报（定时任务已建）**：minimax 定时任务 `macro-news 宏观早报（每日 09:00）`
  （cron `0 9 * * *`，Asia/Shanghai，**固定对话**＝任务专用对话，历史累积）。
  只读新闻库、只写 `.local/briefings/YYYY-MM-DD.{json,md}`，**不改站点文件、不提交 git**。
  2026-11-01 首次实跑：候选池 919 条 → 选 10 条（PMI / 央行两项 / 8000 亿工具 / 国企利润 /
  美联储加息 / 日央行 / 纳指 / 金银 / 原油），自检通过（摘要 60~92 中文字，摘要体 999 汉字）。
- 早报指令固化了两个实测口径：① 库里的 `published_at` 是**入库时刻**且格式不统一
  （以 `Z` 结尾的是 UTC，要 +8 小时；以 `+08:00` 结尾的原样用）；
  ② 同一篇文章在库里可能有「回填占位行」与「采集行」两行，取时间与链接要用**有 summary 的那一行**。

## [2.5.2] - 2026-11-06

> 补丁位：修复归档页早报正文完全不展示（`ReferenceError: beijingDay is not defined`）。

### 修正

- **早报加载必然抛错**：2.4.18 把 `assets/app.js` 里的 `beijingDay` 改名为 `newsDay` 时，
  漏改了 `getBriefing()` 内的一处调用（`day === beijingDay()`）。`getBriefing` 在
  `loadBriefing` 的 `try` 内被同步调用，ReferenceError 直接被 `catch` 捕获，于是**每一张
  有早报的归档卡片**展开后都显示「早报载入失败：beijingDay is not defined」，
  早报条目、overview、观察项一条都渲染不出来（页脚与日期卡片本身不受影响，因为
  它们走的是已改名的 `newsDay`）。历史日与当天同样受影响，不是数据缺失。
- **影响范围**：2.4.18（2026-11-05 15:19）之后的所有部署；11-06 的早报数据本身完整
  （`data/briefings/2026-11-06.json` 存在，10 条）。
- **实现**：该处改回 `day === newsDay()`（与 `getDay()` 的「今天」判断同源，
  `newsDay` 是同一闭包内已声明的函数）。未改动其它逻辑，未回写任何数据。
- **缓存**：前端资源串 `20261105e → 20261105f`，避免老访客继续用缓存里的坏 `app.js`。

### 测试

- 新增 `tests/frontend-briefing-scope.test.mjs`（3 项）：`assets/*.js` 不得再出现
  `beijingDay`；`app.js` 里所有 `day === X()` 的 `X` 必须在同文件有声明；
  `getBriefing` 的「今天」判断必须是 `newsDay()`。
  这类「改了声明、漏了调用」的改名错误 node 侧单测无法覆盖，只能靠前端静态断言兜住。

## [2.5.1] - 2026-11-05

> 补丁位：修复 PBOC 采集在 GitHub Actions 上间歇 `fetch failed`（云端 586 轮中 77 次失败）。

### 修正

- **PBOC 取数绕开 250ms Happy Eyeballs（P0）**：根因是 PBC 的 DNS 同时返回 A 与 AAAA，
  而 GitHub-hosted runner 没有 IPv6 出网路由；Node 22 的 `autoSelectFamily` 对多地址中的
  第一个地址只留 **250ms** 建连时间（`net.getDefaultAutoSelectFamilyAttemptTimeout()=250`）。
  跨境建连 RTT 常态约 200ms，尾部超过 250ms 时连接被客户端主动放弃，转 IPv6 立即
  `ENETUNREACH`，最终抛出 `AggregateError(ETIMEDOUT + ENETUNREACH)`，上层只看到
  `fetch failed`。失败全部发生在 **TCP 建连层**；DNS、TLS、HTTP、WAF 已由对照实验排除
  （TLS 1.2/1.3 均可握手、证书校验通过、curl 慢连接可成功）。
- **实现**：`src/sources.mjs` 新增 `fetchPbcHtml`，首轮用 `node:https` + `family:4` +
  `agent:false`（冷连接，走单地址路径，无 250ms 计时器）；失败后在原有 `retries:1`
  预算内回落默认 `fetch`，总尝试数仍为 2 次，不额外增加超时。其他 7 个源未改动；
  未改全局 `net.setDefaultAutoSelectFamilyAttemptTimeout`，未用 `dns.setDefaultResultOrder`。
- **A/B 实测**（GitHub runner，各 60 次；每次 fork 子进程强制冷连接，A/B 交替执行）：
  A（修复前默认 fetch）**12/60 失败（20.0%）**，失败耗时 283.2–302.2ms，全部为
  `ETIMEDOUT(IPv4)+ENETUNREACH(IPv6)`；B（修复后）**0/60 失败（0.0%）**，
  p90 2219ms、max 5719ms 均成功。B 的 20 次慢连接专项中，TCP 建连 >250ms 的 4 次
  全部成功（最大 1252.6ms）。本次 A/B 仅 1 次 runner 运行，临时分支已删除。
- **AAAA 清单**（同一次 runner 只读探测）：PBC / 东方财富 / 中新网 / 美联储 有 AAAA；
  华尔街见闻 / 新浪 / 欧洲央行 / 统计局 无 AAAA。runner 无 IPv6 路由 ⇒ 有 AAAA 的源
  均带同一潜在机制；本次 PBC 的 IPv4 TCP RTT 已达 1257ms（高风险），东方财富 195ms、
  中新网 28ms、美联储 2.8ms（暂未触发，保持观察）。

### 测试

- 新增 `tests/pbc-fetch.test.mjs`：`family:4` / `agent:false` / UA / Referer / 25s 参数、
  非 2xx 处理、连接错误码可被 `describeSourceError` 采集、HTTPS→fetch 降级可达、
  降级不突破原 2 次尝试预算。
- 全套 **270 项**通过（原 265 + 新增 5）。

### 说明

- 前端无改动，资源串保持 `20261105e`；未改 `data/`、`worker/`。
- A/B 原始数据保留在 `.local/diag/pbc-ab-result.json`（本地产物，不入库）。

## [2.5.0] - 2026-11-05

> **为什么进中版本**：修复会造成用户可见错误数据——54 条 PBOC 条目被归到前一个新闻日，
> 11-05 文件看起来完全没有 PBOC，而 11-04 多了当天发布的条目。按本文件顶部的版本规则
> 「修复会造成用户可见错误数据、数据丢失、无法使用的缺陷」进中版本。

### 修正

- **PBOC 真实时间（P0）**：列表页只有日期，旧代码拼成 `00:00+08:00`，导致 08:00 之后
  发布的条目被归到前一个新闻日。新增 `src/pbc-time.mjs`，从详情页 URL 的 14 位
  `YYYYMMDDHHMMSS` 解析真实时分（按 `+08:00`）；解析失败/缺失时回退到原日期方案，
  **不抛错、不让源整体失败**。73/73 条历史 URL 均可解析。
- **页脚文案（P1）**：`assets/app.js` 的 `x/y 源失败` 分子是成功源数，文案写反；
  改为 `x/y 源正常`。2.4.17 验收文档中的「7/8 源失败」同步更正；悬停标题与来源状态表
  仍按源显示失败原因。
- **失败原因（P1）**：新增 `src/source-error.mjs`，采集失败时从 `err.cause` 链
  （含 `AggregateError.errors[]`）取第一个非空 `code`，并把 `causeCode/causeMessage`
  写入 `_last-run.json` 的源状态；旧快照没有这两个字段，页面照常读。

### 数据回填

- 新增 `scripts/backfill-pbc-days.mjs`（必须显式 `--root`，幂等，可 `--dry-run`）：
  按 URL 真实时间重算 `newsDay`，把 PBOC 条目移回正确日；重算 `index.json` /
  `latest.json` / `search.json`；**不调用 `selectDayItems`、不补空位、不裁剪**。
- 实测：73 条 PBOC 归档 = **54 篇唯一文章 + 19 份同 id 重复副本**。跨日移动 54 条，
  仅更新时间 19 条，合并同 id 重复 19 对；PBOC 条目 **73 → 54**，唯一文章 **54 → 54**
  （减少的 19 条全部是重复副本，不是文章丢失）。
  **说明**：这与「PBOC 归档总数保持 73」的要求存在数据层面的冲突——若保留 73 条，
  只能在同一天保留同 id 的重复副本；因此按“一篇一条”合并，并在报告中如实列出。
- 归档总条数 22,261 → 22,242（同上，-19 为重复副本）。
  逐日变化：11-04 **800 → 797（-3）**、11-05 **800 → 804（+4）**、
  11-03 800 → 802（+2）；完整逐文件表见本轮报告。
- 11-03（802）与 11-05（804）暂时超过 800：回填脚本**未裁剪、未补选**；
  下一轮采集会按 2.4.21 配额自然回到 800。没有其它日文件被配额重选。

### 测试

- 新增 `tests/pbc-time.test.mjs`、`tests/footer-source-ratio.test.mjs`、
  `tests/source-error.test.mjs`、`tests/backfill-pbc.test.mjs`。
  覆盖 URL 时间戳（含畸形/缺失回退）、页脚语义、`err.cause` 嵌套/AggregateError/兼容、
  回填跨日/重复合并/唯一文章守恒/幂等/仅更新时间/缺少 `--root`。
- 全套 **265 项**通过。

### 说明

- 前端资源串 `20261105d` → **`20261105e`**（仅页脚文案变更）。
- 未改 `worker/`；未改其它源的时间处理。

## [2.4.24] - 2026-11-05

> 文档：README 中英双版把随日更漂移的计数改为量级表述，代码/配置常量保持精确。

### 文档

- **模糊化（会随采集变化）**：新闻库总条数、当日归档条数、历史切片天数/条数/体积、
  `search.json` 体积与 gzip 体积、伦敦金日线根数。统一为「约 53 万条 / 约 320 天 /
  约 7 万条 / 约 16 MB / 约 6 MB / 数百条 / 数千根」等量级表述。
- **保持精确（代码或配置决定）**：59 个行情标的（20 指数 + 32 ETF + 7 组合）、
  8 个新闻源、5 个宏观指标、单日归档上限 800、官方源 40 条 / 宏观频道 120 条、
  `search.json` 62 个新闻日窗口、版本号与资源串、249 项测试。
- 中英两版同步修改，量级表述一一对应（约 53 万 / about 530k、约 320 天 / about 320 days、
  约 16 MB / about 16 MB 等）；全文复查无「52 万 / 53 万」混用残留。

### 说明

- 纯文档变更，无前端改动，资源串保持 `20261105d`；未改动 `data/`。
- 全套 **249 项**测试通过。

## [2.4.23] - 2026-11-05

> 文档：README 中英双版本，并按实测数据校正文中的统计数字。

### 文档

- 新增 `README.en.md`，与中文版逐节对齐（章节顺序、表格、代码块、命令与路径一致）；
  两份 README 顶部互加语言切换（`中文 | English` / `[中文](README.md) | English`）。
- 中文版按实测校正：新闻库 **529,006 条**、`2026-11-05.json` **527 条**、
  历史切片 **319 天 / 72,553 条 / 15.8 MB**、`search.json` **约 6.5 MB**、
  全量日 K 覆盖 **26 个标的（20 指数 + 6 组合）**；历史切片字段统一为
  「标题/来源/时间/链接为主（136 条带摘要），无正文」。
- 修正早报发布表里指向不存在的 `§2.6.1` 的引用，改为「见下文『发布即入库』」。

### 说明

- 纯文档变更，无前端改动，资源串保持 `20261105d`；未改动 `data/`。
- 全套 **249 项**测试通过。

## [2.4.22] - 2026-11-05

> 管道操作底账：本机运行台账 + 只读 GitHub/本地聚合，用于长期趋势与自证用量。

### 新增

- `scripts/collect-and-push.ps1` 每轮向 `.local/metrics/collect-runs.jsonl` 追加一行 JSON
  （`at/host/mode/result/headBefore/headAfter/behind/ahead/filesWritten/commitCreated/skipReason/syncResult/durationMs`）。
  覆盖 `up-to-date` / `ff-only` / `stash-restored` / `skipped:*` / 正常采集 / `-SyncOnly`；
  `-SyncOnly` 记 `mode:"sync-only"`，不污染采集计数。所有分支在 `try/finally` 内，
  写台账失败只告警、不改退出码；无 BOM UTF-8 追加。
- `scripts/ops-stats.mjs`（只读）：匿名 GitHub `actions/runs` 按日/按 workflow 计数、
  push 去重、Pages 构建计数、本机台账按新闻日聚合，输出每日操作次数表与
  `.local/metrics/ops-stats-<date>.json` 快照；不写 `data/`、不提交。
- `docs/superpowers/specs/2026-11-05-ops-metrics-2.4.22-design.md` 与 README §6.4：
  字段、口径、误差（匿名单日分页上限 1,000、Pages 计数回退属推断、Traffic 需 token）。
- 实测样例（2026-11-05，最近 14 天）：GH 运行 1,317、Pages 构建 1,118、本机采集 0
  （另有 `sync-only` 1），合计 2,435，clone 当量 2,435；11-04 为 218 / 182 / 0。

### 测试

- 新增 `tests/ops-stats.test.mjs`（10 项）：分日/分 workflow、push 去重、Pages 单列、
  台账成功/跳过/失败与原因分布、`sync-only` 排除、空白天补齐、分页/403、
  只读静态断言与 PS1 台账字段/`try/finally`/退出码断言。全套 **249 项**通过。

### 说明

- 统计产物只写 `.local/`，**不提交到 `data/`**，避免为统计制造额外提交与 clone。
- 本底账用于长期趋势与自证用量，**不能指认外部 clone 来源**。
- 无前端改动，资源串保持 `20261105d`。

## [2.4.21] - 2026-11-05

> 单日归档 800 条改为配额优先：官方四源与宏观频道不再被普通快讯挤出。

### 变更

- 新增 `src/quota.mjs`：`selectDayItems()`，总量 800 不变；
  官方四源（央行/美联储/欧洲央行/统计局）优先保留最多 **40** 条
  （实测日均 4.5、峰值 21，40≈2×峰值）；**中新网等 `kind:official` 不计入官方四源**
  （2026-11-05 对账修正，见下）；宏观频道（国内财经/全球/外汇/大宗/美股）
  再留 **120** 条；其余按 `ts` 倒序填满。
- 官方条目不会被更新的普通快讯挤掉；官方超 40 的余量进入普通填充，仍可能在总量内保留。
- `windowed:false` 官方源新增 **最近 7 天**保护：仍不受 24h 窗口限制，但早于 7 天的旧条目不再入库。
- 实测现有 `2026-11-04.json` 800 条：官方四源 **1**（人行报告）；`kind:official` 38
  （中新网 37 + 人行 1）。旧口径把它写成“官方 38”是统计错误；配额选择仍保留全部 800 条。
  `2026-11-05.json` 442 条：官方四源 0，`kind:official` 38（全部中新网），无条目被配额删除。
- 版本说明：本段修复官方条目可能被 800 截断挤出的可见数据缺失，按规则可能够中版本；
  按要求默认补丁位 **2.4.21**，未擅自升 2.5.0。

### 测试

- 新增 `tests/quota.test.mjs`（8 项，含“中新网 kind:official 不占官方配额”）：官方少/多、
  宏观配额、总量 ≤800、总数不足、7 天边界、collect 静态接线。全套 **239 项**通过。

### 对账修正（2026-11-05，同日）

- 初版 `isOfficial` 把 `kind === 'official'` 也计入官方，导致“官方 38”实为中新网 37 + 人行 1；
  40 条官方配额被中新网占满，统计局 10 月下旬与 ECB wage tracker 仍被挤出。
- 已改为**只认四源**。构造性验证（全部 119 个历史版本、按新闻日过滤 11-04）：候选 1,722 条，
  旧 `ts` 截 800 只留 1 条官方四源（砍掉统计局 10 月下旬与 ECB wage tracker 2 条）；
  配额修复后 800 条中保留 3 条官方四源（宏观 717、普通 80）。
- 丢失时点为 `a715e92`（统计局，11-04 09:47 UTC）与 `831f919`（ECB，09:04 UTC），
  从 `9cd0bde`（10:38 UTC）起两条均不在文件；属 800 截断，不是 2.4.19 日界改动（该改动 11-05 才提交）。
- 两条在 11-05 07:35 UTC 的云端采集 `931f77e` 被 `windowed:false` 官方源重抓写回 11-04，
  由配额桶保留（当时 38 条 `kind:official` + 2 条官方四源 = 40）；当前 11-04 官方四源 3 条，
  archive/search 均已包含。配额修复保证后续官方四源不再被中新网挤出。

## [2.4.20] - 2026-11-05

> `search.json` 限定最近 62 个新闻日，并去掉 220 字摘要。

### 变更

- `src/search-window.mjs`：`SEARCH_WINDOW_DAYS=62`、`searchCutoff()`、`inSearchWindow()`、
  `compactSearchItem()`（只留 `id/ts/time/source/title/url`）。
- `src/collect.mjs` 构建 `search.json` 时按 archive 文件名倒序，遇到窗口外日期立即停止；
  元数据增加 `windowDays/from/days`。窗口外日期不再进索引。
- `assets/app.js`：Fuse 索引去掉 `summary/channel`，权重改为 title 0.8 / source 0.2；
  搜索结果不再有摘要行（字段本就不存在）。
- 实测：全 archive + 220 字摘要 **12.66 MB / gzip 3.45 MB / 607 B 每条**；
  62 天 + 无摘要 **6.43 MB / gzip 1.42 MB / 309 B 每条**（窗口内 56 个有文件日期、21,850 条）。
  首次搜索下载约减半；代价是正文关键词不再参与命中（标题/来源仍可搜）。
- `data/search.json` 已按新规则重建并入库。

### 测试

- 新增 `tests/search-window.test.mjs`（4 项）：62 天边界、字段仅 6 个、
  collect 窗口 break/compact、Fuse 不再索引 summary/channel。全套 **231 项**通过。
- 前端资源串保持 `20261105d`（app.js 有改动，已包含）。

## [2.4.19] - 2026-11-08

> 早报发布增加自检：索引没打上标记就不算发布成功，不再静默成功。
> **同号两笔**：2.4.19 另有 11-05 的「新闻日边界」一条；两者都保留原编号，按日期区分。

### 修正

- **`scripts/briefing/pipeline.mjs` 新增发布自检 `verifyIndexBriefing()`**：
  打索引标记之后立刻核对当天那一条 —— `hasBriefing=true` + 有 `briefLine` + 有 `source`，
  且 `briefLine` 与已发布产物逐字一致；不满足就判**发布失败**（状态 `failed`、退出码 1、
  **不 push 不入库**），并明确提示「先 `git fetch origin main && git merge --ff-only origin main` 再发布」。
  - 起因（2026-11-06 实测事故）：`patchIndexDoc()` **只改已存在的那天**（不新增日期），
    本地 checkout 落后一天时索引里没有当天的行 ⇒ 补丁**静默 no-op** ⇒
    publish 照样报「完成 · published」、退出码 0，但**站点索引当天不显示早报**（只有仓库里的
    不变式测试能发现）。
  - 语义边界：**索引文件不存在 ⇒ 无从核对，放行**（不制造假失败）；
    **索引存在但当天没打上标记 ⇒ 硬失败**。
  - 四条发布路径全部接入：正常发布 / 站点已有 AI 早报 / 本地已有 AI 产物 / draft 降级。
- `scripts/briefing/publish.mjs` 的日志标签修正：`!r.ok` 时打 **「失败」**，
  此前一律按 `degraded/skipped` 二选一，导致失败也会显示成「完成」。

### 新增

- `tests/briefing-pipeline.test.mjs` 补 3 条回归：
  ① `verifyIndexBriefing()` 的缺天 / 未标记 / 缺 briefLine / 缺 source / 内容不一致 / 索引缺失 各分支；
  ② 复现 2026-11-06：索引里没有当天 ⇒ publish 判失败（`index-not-patched` / `day-missing`）、
  状态 `failed`、且**不会**偷偷给不存在的天补一行；
  ③ 同步本地后重跑 ⇒ 标记补上、判成功、状态回到 `done/ai`。

## [2.4.19] - 2026-11-05

> 统一新闻日边界：北京 08:00 起算（等价 UTC 自然日），不再依赖本机 TZ。
> **同号两笔**：2.4.19 另有 11-08 的「发布自检」一条；两者都保留原编号，按日期区分。

### 修正

- 新增 `assets/news-day.js`（UMD，唯一实现）与 `src/news-day.mjs` 转出口：
  `newsDay(t) = t 的 UTC 日历日期`，不调用本地时区日期 API。
- 接入：`src/collect.mjs` 归档分组、`scripts/news-db/history-slice.mjs`
  （beijingDay / beijingToday / dayWindow）、`backfill-chinanews`、`backfill-pbc`、
  `brief-candidates`、`scripts/briefing/core.mjs`、`src/snapshot.mjs`、
  `assets/app.js`（今日归档判断与页脚早报 key）。
- `index.json` / `latest.json` / `search.json` 由 archive 文件名派生，自动跟随；
  `export-history` 通过 history-slice 自动跟随。
- 不回写历史：2026-11-05 之前（含 11-04/11-05 旧本机运行写入部分）保持原样；
  切换日前的边界为 UTC/北京自然日混合口径，存在不确定性，已在 README 写明。
- 实测现有 `2026-11-04.json` 800 条、`2026-11-05.json` 383 条，均全部落在新窗口
  （窗口外 0 条），不会造成条数跳变或新闻换天；变化只影响未来本机 16:00–24:00 UTC 的写入。

### 测试

- 新增 `tests/news-day.test.mjs`（7 项）：07:59:59 / 08:00 / 08:00:01 / 09:30 /
  00:00 / 23:59、`TZ=UTC` vs `TZ=Asia/Shanghai` 子进程完全一致、无本地日期 API、
  所有调用点静态接线。
- 更新 `history-slice` / `briefing-core` 预期；全套 **227 项**通过。
- 前端资源串 `20261105c` → `20261105d`。

## [2.4.18] - 2026-11-05

> 早报入库的 rebase 冲突合并语义此前写反，会静默抹掉当天早报标记。本次修正并补真实 git 端到端测试。

### 修正

- **`scripts/briefing/git-push.mjs` 的冲突合并语义反了（真实 git 实测确认）**：
  rebase 冲突时 `:2:` = **上游**（origin/main，采集器写的新鲜计数）、
  `:3:` = **正在重放的本地提交**（含当天早报字段、计数是旧的）；
  原实现却以 `:3:`（本地旧计数）为底、并把 `:2:` 的当天字段覆盖上去
  ⇒ 结果是**计数回退成旧值 + 当天 `hasBriefing/briefLine/source` 被远端值抹掉**
  （远端此刻通常是 `hasBriefing:false`）⇒ 站点索引当天不显示早报，且**静默发生、不报错**。
  现改为：**以 `:2:`（远端）最新计数为底，叠加 `:3:`（本地）当天的早报字段**；
  状态文件同理由「远端为底 + 本地当天的发布状态」，`updatedAt` 取较晚者。
- 冲突白名单扩到 `data/_briefing-status.json`（采集器 `git add -u` 会把它一起提交，
  此前只要它也冲突就整体放弃自动合并）。
- 解冲突支持**多轮**：resolve → `rebase --continue` → 仍有冲突则继续解；
  非白名单文件冲突仍然中止（`rebase --abort`），绝不 force push。

### 新增

- `tests/briefing-conflict-merge.test.mjs`：**真实 git** 端到端测试
  （临时裸仓库当远端 + 采集器克隆 + 发布器工作区）——
  复现「采集器刷新计数、发布器打早报标记」的真实冲突，断言推送后远端内容
  同时具备**远端新计数**与**本地早报标记**；另有一例断言非白名单冲突仍然中止。
  此前 `tests/briefing-push.test.mjs` 用假 exec 固化的是**写反的** stage 语义，已一并改正。

## [2.4.17] - 2026-11-05

> 本机同步跳过不再只写日志：`_last-run.json` 新增 `localSync`，页脚可见。

### 新增

- `data/_last-run.json` 新增独立子对象：
  `localSync: { result, reason, at, consecutiveSkips }`。
  result 枚举：`up-to-date` / `ff-only` / `stash-restored` / `merge` /
  `skipped:fetch-failed` / `skipped:stash-failed` / `skipped:ff-only-failed` /
  `skipped:stash-pop-conflict` / `skipped:unmerged` / `skipped:merge-conflict`。
- 计数：`skipped:*` 每次 +1；同步成功（up-to-date / ff-only / stash-restored / merge）重置 0。
- 页脚新增独立 token：0 次不显示；1~2 次琥珀「本机同步跳过 N 轮 · 原因」；
  ≥3 次红色。**不改变既有链路总灯**，文案明确写“本机同步跳过”，不写成“采集停摆”。

### 修正

- 本机 `collect-and-push.ps1` 在跳过分支通过 `scripts/local-sync-write.mjs` 写 `localSync`；
  成功轮写入并重置计数。
- 跳过轮只发布 `_last-run.json`：仅当 HEAD 与 `origin/main` 同步时
  `git commit -- data/_last-run.json` + push；fetch 失败/分叉时只写本地，记
  `localSync:publish=offline|skipped-not-at-origin`（无法强推，也不制造无法推送的提交）。
- `src/collect.mjs` / `src/portfolio-collect.mjs` 确认都是读改写（`...prevLog`），
  保留 `localSync` 等未知字段；本版加注释与测试锁住，未改成整文件重建。
- 前端资源串 `20261105b` → `20261105c`（新增 `assets/local-sync.js`）。

### 测试

- 新增 `tests/local-sync.test.mjs`（8 项）：计数递增/重置、原因映射、0/1/3 阈值颜色文案、
  合并保留云端字段、CLI 连续 1→2→0 且云端字段不变、两个云端写者保留未知字段、
  页脚调用与总灯独立、本机脚本跳过分支只提交 `_last-run.json`。
- 临时 remote + 冲突仓库实测：stash pop 冲突发布 `consecutiveSkips=1`，下一轮 unmerged
  发布 `2`；`[collect]` 未执行，stash/冲突保留。
- 全套 **218 项**通过。

## [2.4.16] - 2026-11-05

> 本机 `MacroNews-Collect` 改为「先同步再跑」，并去掉 `merge -X ours`。

### 修正

- 每轮启动先 `git fetch origin main`，比较 `HEAD` 与 `origin/main`：
  - 落后且干净 → `merge --ff-only`；
  - 落后且有已跟踪改动 → `git stash push -- <paths>` → ff-only → `stash pop`；
  - 分叉 → 普通 `merge --no-edit origin/main`，冲突 `merge --abort` + 跳过本轮；
  - fetch 失败 / stash 失败 / pop 冲突 / 未合并遗留 → 记日志并跳过本轮，**不采集、不提交**。
- 去掉提交后与推送重试里的 `-X ours`，改为普通 merge；冲突 abort，本地提交保留，
  下一轮重试（必要时人工处理）。不 force、不硬重置、不路径级覆盖。
- 每轮日志写 `sync: head=… behind=… ahead=… dirty=… result=… head_after=… stash=…`。
- 启动自检 `src/kline-lock.mjs` + `update-kline-last` 的 `upsertBars`；缺失记
  `guard:missing`，**仍然继续采集**。
- 保持 `wscript.exe + run-hidden.vbs` 静默宿主；新增 `-SyncOnly` 仅用于临时仓库验证。
- fetch 设置 SSH 连接/存活超时（`ConnectTimeout=15`），避免落后很多或网络异常时长时间阻塞。

### 测试

- 新增 `tests/collect-sync.test.mjs`（9 项静态断言）：同步在采集前、ff-only/stash、
  普通 merge/abort、禁止 `-X ours`/硬重置/路径覆盖/force、HEAD 日志、
  guard 自检、wscript 静默宿主、`-SyncOnly` 不进入注册任务、SSH 超时。
- 临时 git 仓库实测：干净落后→ff-only；脏落后→stash→ff-only→pop（本地改动保留）；
  pop 冲突→stash 保留+跳过；未合并遗留→直接跳过；fetch 失败→跳过。
- 全套 **210 项**通过。

## [2.4.15] - 2026-11-05

> 写盘锁：`data/kline/` 按标的一把锁（同一文件系统内有效）。

### 修正

- 新增 `src/kline-lock.mjs`：`.cache/locks/kline-<key>.lock`，`open(..., 'wx')` 原子创建；
  锁内含 `{key,pid,host,at,token}`；默认 **5 分钟**陈旧阈值，过期后通过原子 `rename` 接管；
  释放时校验 token，旧持有者不会误删新锁。
- 接入 8 条写入路径：`src/collect.mjs`、`update-kline-minute`、`update-kline-full`、
  `update-kline-last`、`backfill-cgb1y`、`backfill-macro`、`portfolio-collect`、
  `repair-sge-volume`。锁只包「读旧文件 → 合并 → 写盘」，不包 `fetchKline`，持锁通常 <1 秒。
- 拿不到锁：跳过该标的并打印 `⏭ <key> 跳过：写锁被占用（pid…，已持有 …s）`；
  不等待、不强写、不算失败，不改变原有退出码与产物格式。
- 边界：GitHub Actions 不同 runner 文件系统隔离，本锁**不能跨 runner 互斥**；
  跨 runner 仍靠 2.4.14 的触发错峰 + `push-data.sh` 的 rebase 重试 + `kline-guard`。
- 本机 `MacroNews-Collect` 不先 pull 的问题本次**不处理**，只记录。
- `cgb_1y` 仍无 `kline-guard`（单一源、成交量恒 0）；本次锁只覆盖写入互斥。

### 测试

- 新增 `tests/kline-lock.test.mjs`（7 项）：并发只有一个成功、拿不到锁不执行回调、
  释放后可重取、陈旧锁接管且旧持有者不能误删、锁路径隔离、
  八个写入脚本必须接线、锁占用不算失败。全套 **201 项**通过。

## [2.4.14] - 2026-11-05

> 触发去重（配置层）：Cloudflare 为主触发，GitHub `schedule` 只做错峰兜底。

### 修正

- **同一分钟重复触发**：`kline-minute`（CF `:17/:47` + GH `:17`）、
  `collect`（CF `:07/:22/:37/:52` + GH 同分钟 + `:14/:44`）、
  `snapshot`（CF `:13/:43` + GH 同分钟）全部改为不同分钟。
- GitHub 兜底：`collect` → `12,42`；`snapshot` → `3,33`；`kline-minute` → `2`；
  `kline-full` → `05:08`。所有 workflow 保留 `workflow_dispatch`。
- **CF 04:17 的内部并发**：CF 在该分钟同时 dispatch `kline-minute` 与 `kline-full`。
  将 `collect --kline-only`（日/周/月 K）从 `kline-full` 移到 `kline-minute` 的
  「UTC 04 点」步骤（CF 04:47 / GH 04:02）：`kline-full` 只写 `_full.json`，
  04:17 的 minute 只写分钟快照 + 最后一根日 K，两边文件集合不相交。
- 10~25 分钟偏移的两个例外（已写入 workflow 注释）：
  `collect` 的 CF 主轮次每 15 分钟一轮，不存在与所有轮次相距 10~25 分钟的分钟位，
  取 `:12/:42`（5 分钟错峰、2 次/小时）；`kline-full` 单轮最长 30 分钟，
  取 `05:08`（+51 分钟）避免与 CF 04:17 并发写同一个 `_full.json`。
- Cloudflare `worker/gh-cron/` **未改动、未部署**：cron 仍是
  `7,22,37,52` / `13,43` / `17,47`；本次只改 GitHub 侧与 workflow 职责。

### 测试

- 新增 `tests/trigger-schedule.test.mjs`（7 项静态断言）：CF 与 GH 不同分钟、
  分钟/快照偏移 10~25、full 错开 ≥45 分钟、四个 workflow 保留手动触发、
  日/周/月 K 只在 `kline-minute` 刷新。全套 **194 项**通过。

## [2.4.13] - 2026-11-05

> 审计发现：2.4.11 的成交量守卫漏掉了「只刷新最后一根日 K」的写入链路。

### 修正

- **`scripts/update-kline-last.mjs` 未接入 `kline-guard`**：该脚本每小时把最近 5 根日 K
  用 `Map` 直接覆盖回 `<key>.json`。2026-11-04 14:28 UTC 的 `kline-minute.yml` 运行中，
  东财取数失败后降级到上金所官网（`Dailyhq` 无 volume），把 `sge_au9999` 的
  10-29/10-30/11-02/11-03/11-04 五根成交量从 800426/931776/1067524/744278/799134 写成 0。
- `src/kline-guard.mjs` 新增 `upsertBars(existing, incoming)`：按时间键 upsert，
  并保留 incoming 中为 0 的成交量。适用于「只刷新最后 N 根」的短序列路径
  （不能直接用 `decideBars` —— 短序列会被判 `shorter` 而整体拒绝）。
- `update-kline-last.mjs` 改用 `upsertBars(old.bars, latest)`，不再整段覆盖。

### 测试

- `tests/kline-guard.test.mjs` 新增 2 项：`upsertBars` 保留历史与成交量；
  静态锁住 `update-kline-last.mjs` 必须 import/调用 `upsertBars`、不得回到 Map 覆盖。
  全套 **187 项**通过。

## [2.4.12] - 2026-11-05

> 本条目曾拟定为 2.5.0，按版本规则降为补丁位：本次是刷新路径的重绘优化与状态保持修复，
> 没有新增用户可见功能，也不涉及用户可见错误数据/数据丢失。

### 修正

- **刷新/轮询不再整体推倒重绘**：
  - 行情卡片：15s 轮询在卡片集合与顺序不变时走 `patchQuotes()`，只更新价格、涨跌额/幅、
    涨跌色、状态文案与状态色；`data-key` 或分组结构变化才回退整块 `replaceChildren`。
  - K 线抽屉：`KlineChart` 单例复用画布；`setData` 保留 `barsShown/offset`；
    新增 `getView()/setView()`，刷新后首帧落图再恢复缩放级别与视窗位置；
    `saveUI` 把视窗写入 `macroNewsUI.v1`，恢复途中不会被 `reset()` 的 90 根默认值覆盖。
  - 归档页：保存打开的某一天，刷新后 `openDay(day, kind)` 回到当天，不跳回最新要闻流；
    早报展开状态沿用 `briefOpen`，正文重新载入但不收起；`restoreArchiveScroll()` 在
    早报正文落位后恢复滚动位置，并停掉 ResizeObserver 的自动纠偏。
- 不回退 2.1.2 的 sessionStorage 恢复（`UI_KEY` 不变），本次是在其之上扩展字段。

### 测试

- 新增 `tests/refresh-incremental.test.mjs`（7 项静态断言）：patch 在 replaceChildren 之前、
  结构不一致回退、`setData` 不重置视窗、`getView/setView` 存取、`saveUI/restore` 链路、
  归档展开与滚动恢复、归档某天恢复。全套 **185 项**通过。
- 浏览器验收：桌面 1440×900 与 390×844 各一组刷新前后截图，路径见
  `docs/verify/2.4.12/`；逐区域判定表见
  `docs/superpowers/specs/2026-11-05-refresh-incremental-2.4.12-design.md`。

## [2.4.11] - 2026-11-05

### 修正

- **上海金日 K 历史成交量全为 0**：`sge_au9999` 日线有两个源交替写同一文件——
  东财 `118.AU9999` 有 volume（实测 1000 根全部 >0），上金所官网 `Dailyhq` 只有
  `[日期,开,收,低,高]`、没有 volume。2026-11-04 04:19 的「K线日更」用上金所结果
  覆盖后，`2022-09-15 ~ 2026-10-29` 的 997 根 volume 全部变成 0；之后东财增量只写入
  10-30 起的 5 根。
- `src/kline-guard.mjs` 新增 **成交量保护**：同一时间键上，incoming 的 0 成交量不得
  覆盖现有非零值（OHLC 仍更新）。这样上金所再次写入也不会抹掉东财成交量。
- 新增 `scripts/repair-sge-volume.mjs` 回填：东财 1000 根（2022-09-19 起）按时间键
  union 回日线，重算周/月。实测 **1002 根中 1000 根有成交量**；最早
  `2022-09-15/16` 两根东财没有覆盖，保持 0，**不估算**。
- `assets/market.js` 增加图注：「成交量来自东财 118.AU9999，覆盖 2022-09-19 起；
  2022-09-15/16 无成交量数据（不估算）」。

### 测试

- `tests/kline-guard.test.mjs` 新增 2 项：对象行/数组行的成交量保护。全套 **178 项**通过。

## [2.4.10] - 2026-11-04

> 2.4.10 更正：本条目曾误标为 2.5.0。按本文件版本规则，本次为数据回填、展示规则、守卫与测试，均属补丁位。

### 新增

- **同一天 archive / history 显式取值规则**（`assets/day-source.js`）：归档条数 **≥ 20** 用归档全文；
  `< 20` 且存在历史切片则改用历史切片（仅标题/来源/时间），并在新闻列表上方显示
  「该日归档仅 N 条，已改用历史切片 M 条（正文请点原文）」；两边都没有则跳过。
  阈值 `ARCHIVE_MIN_COUNT = 20` 显式导出，回归测试覆盖 19/20/21、archive=0、两边皆空、两边正常。
- **补导出 09-20~10-04 历史切片**：15 天 / 2,822 条；`history/index.json`
  304 天 → **319 天**，`to` 2026-09-19 → **2026-10-04**，总条数 69,731 → **72,553**；
  索引 30.2 KB → 31.7 KB，新增切片约 **0.7 MB**（单日最大 65.8 KB）。
- **K 线短覆盖守卫**（`src/kline-guard.mjs`）：新结果首根更晚且更短 → 拒绝并记录
  `rejected: shorter`；等长但末根更新 / 更长且覆盖现有 → 接受；更长但中间有缺口 →
  按时间键 union 合并。接入 `src/collect.mjs`、`update-kline-minute.mjs`、
  `update-kline-full.mjs`、`backfill-cgb1y.mjs`。

### 修正

- **历史数据被短序列覆盖**：审计 81 个周期文件，发现 2026-11-04 04:19 的日更把
  `dji_1w 1821→910`、`hsi_1w 1821→1000`、`spx_1w 1821→1000`、`ixic_1w 1821→1000`、
  `hs_tech_1w 619→328`、`hs_tech_1M 144→77`、`dji_1M 440→211`、`ixic_1M 424→237`、
  `bse50_1w 232→204` 等（a500 已修）。已用各自 `_full.json` 重新聚合恢复：
  dji 1907/440、hsi 1904/455、spx 2092/500、ixic 1839/424、hs_tech 619/144、bse50 231/55。

### 测试

- 新增 `tests/kline-guard.test.mjs`（7 项）与 `tests/day-source.test.mjs`（5 项）；
  全套 **176 项**通过。

## [2.4.9] - 2026-11-04

### 修正

- **归档页历史文案**：原文案 `近一年历史 304 天 · 2025-11-02 ~ 2026-09-19 · 仅标题/摘要`
  有两处不准确：①「近一年」实际只是**归档前**的 304 天（09-20 起在归档卡片里）；
  ② 历史切片实际只有 `标题/来源/时间/链接`，**没有摘要字段**（69,731 条中 0 条含 `s`）。
  新增 `assets/history-summary.js`（纯函数、UMD），文案改为：
  `归档前历史 N 天 · from ~ to · total 条 · 仅标题/来源/时间，不含正文；to 之后另有 M 天在下方归档卡片（带全文）`。
  天数、起止、总条数、其后归档天数全部从 `history/index.json` 与合并列表实时计算，
  不硬编码日期/天数。历史详情提示同步改为「仅标题/来源/时间，正文请点原文」。

### 测试

- 新增 `tests/history-summary.test.mjs`（4 项）：范围/天数/条数变化时文案跟着变、
  「之后另有 N 天」只数 `to` 之后且非 `hist` 的天、空索引、app.js 不得硬编码日期/天数/
  「仅标题/摘要」。全套 **164 项**通过。

## [2.4.8] - 2026-11-04

### 修正

- **国家统计局时间被多加 8 小时**：统计局 RSS 的 `pubDate` 是
  `2026-11-04 09:30:00`（北京时间、无时区）。Node 按**进程本地时区**解析：
  本机（Asia/Shanghai）得到 01:30Z（正确），GitHub Actions（UTC）得到 09:30Z，
  前端再 +8 ⇒ 显示 17:30。新增 `parseFeedDate(value, tz)`：带时区的时间戳原样解析，
  无时区的按来源 `tz`（默认 `Asia/Shanghai`）换算；`rssSource` 统一用解析后的 ms，
  不再把原始字符串交给 `new Date()` 二次解释。国家统计局适配器显式声明
  `tz: 'Asia/Shanghai'`。
- **历史回填**：新增 `scripts/repair-nbs-time.mjs`，抓取统计局原文页
  `<meta name="PubDate">` 逐条比对，只修「归档比原文晚约 480 分钟」的条目。
  实测 46 条国家统计局记录中 **13 条**可精确回填（09:30→01:30Z、10:00→02:00Z 等）；
  另 **8 条**为 -720 分钟（原因不明，未动），25 条本来就正确。
- **publish 与采集器同时改 index.json 导致 rebase 冲突**：2026-11-04 09:02 首次
  `publish --push` 在 rebase 时与 08:53 的采集提交冲突（`data/index.json` 同一天
  `count` 与 `hasBriefing` 两侧都改），abort 后返回失败；09:05 重跑才成功。
  `git-push.mjs` 现在只对 `data/index.json` / `data/history/index.json` 的冲突自动合并：
  **以远端最新计数为底，叠加本地这一天的 `hasBriefing/briefLine/source`**，然后
  `rebase --continue`；其它文件冲突仍中止。失败结果新增 `kind`
  （`fetch` / `conflict` / `push` / `no-files`），写入状态 `pushErrorKind`。

### 测试

- 新增 `tests/feed-time.test.mjs`（6 项）：无时区按来源时区、UTC runner 不偏移、
  显式时区原样、回填仅认约 +480 分钟；`tests/briefing-push.test.mjs` 新增 3 项：
  index 冲突自动合并、非派生冲突中止、`pushErrorKind` 接线。全套 **160 项**通过。

## [2.4.7] - 2026-11-03

### 新增

- **半日市建模**（`assets/market-calendar.json` 新增 `halfDays`）：按市场登记
  `date` / `closeTime`（交易所本地时间）/ `sessionNote` / `source`，当天只保留
  `closeTime` 之前的交易窗口；收盘后状态显示 `已收盘（半日市） · 12-24 12:00`，
  不再多显示几小时「交易中」。覆盖：
  - 港股：2026-02-16 / 12-24 / 12-31，2027-02-05 / 12-24 / 12-31，12:00 收市（无午市）；
  - 法股：2026-12-24 / 12-31，14:00 CET 收市；
  - 英股：2026/2027 的 12-24 / 12-31，12:30 London 起进入收市流程；
  - 美股：2026-11-27 / 12-24、2027-11-26，13:00 ET 提前收市。
- **旧价不误标延迟**：半日市收盘后，即使价格源仍返回上一交易日的旧价，也归
  `已收盘（半日市）`；收市前的实时/延迟判定保持原样。
- 保持降级：表外日期按常规时段判断；Xetra 12-24/12-31 为全天休市（非半日市），
  12-30 缩短交易因未查到 2026 官方公告未纳入，写入 `gaps`。

### 测试

- `tests/market-session.test.mjs` 新增 8 项：HK/FR/UK/US 半日市收市前后各一例、
  旧价归已收盘、非半日市不受影响、半日市表覆盖/格式/不与全天休市冲突。全套 **151 项**通过。

## [2.4.6] - 2026-11-03

### 修正

- **标题被硬截、切断专有名词**：华尔街见闻快讯无独立标题时，旧实现
  `text.slice(0, 40)` 把「…光迅科技午后跌停」切成「…光迅」且无省略号。
  新增 `src/news-title.mjs`：
  - 存储层用**正文第一整句**作为标题，完整保留（不再 40 字硬截）；
  - 确需短版时只在标点边界断开（优先 `。！？；`，其次 `，、`），截断后加 `…`；
  - 窗口内找不到标点则返回全文，**绝不在专有名词中间切**；
  - 前端 `.item-title` 改为 `-webkit-line-clamp: 2` 多行省略，不再用 `substring`。
- **历史回填**：新增 `scripts/repair-archive.mjs`，从归档 `content` 的第一整句
  回填「title 恰好 40 字且 content 以它开头」的旧条目；同时复用 2.4.5 的
  `dedupeItems` 清理同文重复，并重建 `index.json` / `latest.json` / `search.json`。
  实测回填 **2,607 条 / 30 个归档文件**，当日归档 `782 → 755`。

### 测试

- 新增 `tests/news-title.test.mjs`（7 项）：真实事故完整句、第一句优先、标点边界、
  无标点不硬切、sources/CSS 源码锁定。全套 **143 项**通过。

## [2.4.5] - 2026-11-03

### 修正

- **同一篇快讯在要闻流出现两次**：华尔街见闻把同一篇快讯同时挂在「全球」和「A股」
  频道，返回两条不同 `id`、不同 `url`、相同 `display_time` 与正文的记录
  （实测 id `3193102` A股 / `3193103` 全球）。新增 `src/news-dedupe.mjs`：
  - 同一 `url`（忽略协议/末尾斜杠/utm）⇒ 合并；
  - 同一来源＋同一时间＋同一正文（归一化后）⇒ 合并；
  - 同一来源＋同一时间＋同一标题 ⇒ 合并（覆盖「简版改写成完整版再发」）；
  - 频道取舍：`A股/中国 > 国内财经 > 外汇/大宗/美股 > 全球`，同频道保留正文更长者。
- 采集时既在候选合并阶段去重，也在写每日归档时对「新增 + 已有」重新合并，
  因此已写入 `data/archive/<date>.json` 的重复条目会在下一次采集时自动收敛，
  不只修未来数据。
- 实测当日归档 `782 → 755` 条（27 条重复，含该快讯的 4 个条目合并为 1 个）。

### 测试

- 新增 `tests/news-dedupe.test.mjs`（9 项）：真实事故四条目合并、URL/正文/标题三种键、
  频道优先级、不同时间不误合并、顺序稳定、collect 接线锁定。全套 **136 项**通过。

## [2.4.4] - 2026-11-03

### 新增

- **交易日历补齐**（`assets/market-calendar.json`）：在既有 JPX / NYSE 之外，新增
  上交所（SSE，2026）、港交所（HKEX，2026+2027）、Xetra（2026+2027）、
  Euronext Paris（2026）、LSE（2026+2027）的**全天休市日**，逐条标注官方来源与核实日期
  （`verifiedAt: 2026-11-03`）；新增 `coverageByMarket` 记录每个市场的实际覆盖终点。
  - 德/法新增 `calendarMarket`（DAX→DE、CAC40→FR）与独立交易时段，修复此前两者共用
    `EU` 假日集合的问题；页面分组仍显示为「欧洲」。
  - KRX 官方休市页为 JS 动态渲染、本次未能取得可核验的完整表 ⇒ `markets.KR` 保持空表，
    在 `gaps` 说明，不编造。
  - CN / FR 的 2027 官方安排尚未发布 ⇒ 只覆盖到 2026-12-31，超出后按交易时段显示
    `已收盘`（不猜休市）。
- **早报「已入库」状态**：`publish --push` 在早报文件推送成功后，追加一次**只含**
  `data/_briefing-status.json` 的状态提交，把 `pushed:true` 推到线上；二次提交失败时
  写 `statusCommit:false / statusError`，不影响已入库的早报文件。

### 测试

- `tests/market-session.test.mjs` 新增 CN/HK/DE/FR/UK 每个市场至少一条假日用例、
  逐市场覆盖终点、周末不得入表、KR 保持空表；`tests/briefing-push.test.mjs` 新增
  `commitStatusPush` 的白名单与「干净时不重复推送」用例。全套 **127 项**通过。

## [2.4.3] - 2026-11-03

### 修正

- **归档早报摘要与正文重复**：展开后 `summary` 由 `briefLine` 替换为中性信息行
  `当日早报 · N 条 · HH:MM 生成`，收起时恢复；正文 `overview` 用更大字号/更深颜色，层级明确。

### 新增

- **归档早报全文**：展开时按需拉取 `data/briefings/<date>.json`（历史 `default`、当日 `no-store`），
  渲染 `overview` + 全部 `items`（rank/标题/摘要/why/来源/时间/链接/refs）+ `watch`；
  加载态、失败重试、缺字段降级（「该日早报正文缺失（只有摘要）」，不伪造）。
- 首屏不预取：实测展开前 `briefings` 请求 **0**；单份 JSON 10,089 B（gzip 4,085 B）。

### 测试

- 新增 `tests/briefing-render.test.mjs`（6 项）；全套 **118 项**通过。

## [2.4.2] - 2026-11-03

### 新增

- **`publish --push`（发布即入库）**：发布成功后只提交
  `data/briefings/<date>.json` / `data/index.json` / `data/history/index.json` /
  `data/_briefing-status.json` 四个路径；push 前 `fetch + rebase` 重试。
  **push 失败不回滚已发布文件**，状态写 `pushed:false / pushError / pushAt:''`；
  页脚显示 `早报 已发布未入库`。命令退出码保持 0（发布已成功）。
- **本机采集兜底**：`collect-and-push.ps1` 只放行今天/昨天已存在的单个早报文件；
  静态测试锁定「不得整目录 add briefings」。
- **索引不变式**：`hasBriefing=true` ⇔ 文件存在且已被 git 跟踪；
  新增 `tests/briefing-index-invariant.test.mjs` 正反两向检查。

### 修正

- 补交 2026-11-03 早报文件（发布产物未入库导致线上 404、索引被云端回退为 false）。
- `git-push` 识别 `execFileSync` 的**字符串返回值**（首版误取 `.stdout` 导致暂存后不提交、
  rebase 报 `index contains uncommitted changes`）；rebase 改用 `--autostash`，
  避免采集器同时改 `data/` 时阻塞。

### 测试

- 新增 `tests/briefing-push.test.mjs`（8 项）+ `briefing-index-invariant`（2 项），
  `collect-whitelist` 拆出「早报单文件」一项；全套 **112 项**通过，离线、只写临时目录。

## [2.4.1] - 2026-11-03

### 新增

- **伦敦金（xau）分钟 K**：接入东财 `122.XAU`（黄金/美元·**现货**），1m/5m/15m/30m/60m 可用。
  - **口径对照**（2026-11-03，15 个交易日：10-14 → 11-03）：与新浪外盘 `XAU` 同日收盘
    最大差 **0.054%**（多数交易日 ≤0.01%）⇒ 同一标的同一条线。
    **日/周/月仍走新浪外盘**（2006 起 5183 根）；东财只用于分钟，避免 `_full.json` 的
    `longest=true` 把日线源悄悄换掉。仍不挂 `101.GC00Y`（COMEX 期货，有基差）。
  - 首轮实测根数/范围：
    - 5m **1000 根**：2026-10-28 21:05 → 2026-11-03 12:20
    - 30m **244 根**：2026-10-27 07:25 → 2026-11-03 12:30
    - 1m **318 根**：2026-11-03 07:01 → 2026-11-03 12:18
    - 1m 只覆盖当日、5m/30m 数百根 —— 国际商品没有多年分钟历史，**缺就是缺，不用日线伪造**。
- `scripts/update-kline-minute.mjs`：`TARGET_KEYS` 7 → **8**（加入 `xau`），并更正
  「伦敦金/布伦特全网都没有同口径分钟源」的过时注释；5m/30m 仍为每轮必刷，1m 按既有小时轮换。
- 前端：删除 `NO_MINUTE_REASON.xau`，伦敦金分钟页签恢复正常；`META` 增加
  `klineSecid: '122.XAU'` + `emMinuteOnly: true`（日/周/月/年继续由新浪外盘提供，
  避免东财更快抢先用同一条线但不同源的日线）；图下注记写明「日/周/月新浪、分钟东财」。

- **行情第四态 `closed` / `holiday`**：市场不在交易时段且源时间 ≥ 最近一次收盘时，
  显示 `已收盘 · 11-03 01:00` / `休市 · 11-02 14:30`；午休显示 `午间休市 · HH:MM`。
  `delayed` 收窄为「本应交易却拿不到新价」。日本文化の日不再被误标 21 小时延迟。
- **交易时段建模**：CN/ETF/HK/JP/KR/US/EU/UK 各市场开收盘 + 午休，
  用 IANA 时区 + `Intl` 换算（不写死 +08:00），覆盖美/欧 DST 边界。
- **假日表** `assets/market-calendar.json`：已核实并录入 JPX / NYSE 的 2026–2027 休市日；
  CN/HK/KR/EU/UK 未核实，留空并在 `gaps` 说明。超出覆盖范围不猜，按交易时段降级为 `已收盘`。
- **全局标题**：有实时市场时显示 `部分市场已收盘 · 最新 HH:MM`；全市场收盘显示
  `全市场已收盘 · 最近收盘 HH:MM`；不再用跨市场最旧时间。分组「交易中/休市」也改用同一时段模型。

### 修正

- README「东财 `122.XAU` 没有对应 K 线接口」为过时表述，已更正为「有日线与分钟 K，
  但伦敦金日线仍走新浪、分钟走东财」；分钟采集标的数 7 → 8。

### 测试

- 新增 `tests/xau-minute.test.mjs`（7 项）：配置、周期映射、日线保护、采集名单、
  前端无 `NO_MINUTE_REASON.xau`、KLT 映射、落盘快照非空。
  全套 **89 项**通过，离线、只写临时目录。

## [2.4.0] - 2026-11-03

### 新增

- **行情新鲜度三态**：`实时`（有可证源时间且 ≤5 分钟）/ `延迟`（源时间落后 >5 分钟，或拿不到源时间）/
  `本地快照`（直连全失败、回落 `data/quotes.json`）。**禁止**用 `generatedAt=now` 冒充数据时间：
  只有东财 `f124`、腾讯时间字段等可证时间才允许标「实时」，否则显示 `更新于 HH:MM · N 分钟前 · 延迟`。
  - 新增纯逻辑模块 `assets/quote-status.js`（UMD：浏览器挂 `MacroQuoteStatus`，Node 测试直接 `require`），
    统一计算状态、相对陈旧度（刚刚 / N 分钟前 / N 小时前 / 昨日收盘 / N 天前）与 K 线标记。
  - 报价卡 `.q-time`、行情区标题 `#quoteTime`、页脚三处**同一口径**；沿用 `state-ok / state-warn / state-local` 颜色令牌。
  - 全局状态取**最差**状态；判延迟时用**最旧**源时间（避免 max 把全局误判成实时）。
- **报价链路超时预算**：总 **2s**（东财 1.2s → 腾讯 0.8s，剩余预算串行），超时/空即回落本地快照。
  最坏等待由原来的 16s（8s + 8s）压到 2s 量级。
- **K 线头部更新时间标记** `#kmMeta`（标的名与价格右侧）：`来源 · 日期 时间 · 相对陈旧度 · 三态`，
  如 `东财 · 11-03 09:57 · 3 分钟前 · 实时`。本地预生成显式标「本地预生成」+「本地快照」；
  切换日/周/月/年或分钟周期后跟随该周期最后一根的时间；桌面长文案、窄屏短文案（CSS 切换，不截断）。
  图下注记只保留口径说明，来源/时间/根数/状态统一进 `#kmMeta`，不再两处口径。
- **Worker 采样备源**：`/quote` 东财三镜像（`push2` / `1.push2` / `push2delay`）失败或返回空 →
  腾讯 `qt.gtimg.cn`（`sh000016` / `sz159819` / `hkHSI` / 外盘等）→ Yahoo chart 兜底；
  `quotes[]` 每项保留 `key/price/changePct/updatedAt` 并新增 `source: eastmoney|tencent|yahoo`。
  `/kline` 保持现状（仅 20 个指数；组合标的返回 400）。部署版本 `71cbcf73`。

### 说明

- 三态阈值 **5 分钟**、超时预算与文案位置已写入
  `docs/superpowers/specs/2026-11-03-market-freshness-2.4.0-design.md`（先规范后代码）。
- `workers.dev` 仅开发环境（本机开代理）可达；**前端与采集器都不依赖 Worker**，Worker 定位为定时采样备份。
- 历史快照/早报**不回填**的硬规则不变。

### 测试

- 新增 `tests/quote-status.test.mjs`（9 项）与 `tests/quote-budget.test.mjs`（5 项）；
  `tests/worker-indices.test.mjs` 扩展到 7 项（腾讯/Yahoo 映射、腾讯文本解析、Yahoo chart 解析、回退顺序）。
  全套 **82 项**通过，全部离线、只写临时目录。

## [2.3.2] - 2026-11-02

### 新增

- **演练：中证A500（000510）**，位置在上证50之后、中证500之前。
  双源核对：东财 suggest `Code=000510 / Name=中证A500 / QuoteID=1.000510 / Classify=Index`；
  腾讯 `sh000510` 返回 `1~中证A500~000510~4844.36~…~1.07%`。2026-11-02 收盘 4844.36。
- 覆盖行情卡（代码 000510）、搜索（中证A500 / A500 / 000510）、日/周/月/全量 K 线
  （1000 / 1113 / 263 / 5300 根；全量历史为数据源回填，末根 4844.36 与报价一致）、Worker 映射。
- `data/quotes.json` 59 项；`data/kline/a500*` 已落盘。

### 说明

- **历史快照定案：不回填、不重写。** 2026-11-02 pm 仍是 58 项、不含 a500；
  2026-11-03 起 am/pm 为 59 项。a500 首日快照缺口如实保留。
- **新增行情标的 skill**：`.trae/skills/add-market-instrument/SKILL.md`，
  九步流程 + 验收清单 + 常见坑 + 只读验收脚本
  `scripts/verify-instrument.mjs`（本轮演练 PASS 14 项）。
- **Worker 代理**：补全 `cac40`、`hs_tech.tx`、CN 指数 `tx`，行情改走 `ulist.np` 批量；
  部署版本 `91c6db94` → `d8a48b1d`（上证50 映射）。`workers.dev` 本机/浏览器不可达，
  改用 `wrangler dev --local` 实测 `/health`、`/quote`（沪深300 / AI ETF / 恒生 / 上证50）、
  `/kline`（上证50）全部 200。

### 测试

- 新增 `tests/index-a500.test.mjs`（5 项）与 `tests/worker-indices.test.mjs`（2 项）；
  全套 **63 项**通过，只写临时目录、不联网。

## [2.3.1] - 2026-11-02

### 新增

- **上证50（000016）**加入 A 股宽基指数组，位置在沪深300 之后：
  东财 `secid=1.000016`、腾讯/新浪 `sh000016`。核对结果：东财 suggest 返回
  `Code=000016 / Name=上证50 / QuoteID=1.000016 / Classify=Index`；腾讯 `sh000016`
  返回 `1~上证50~000016`（2026-11-02 收盘 2762.54）。
- 覆盖全部既有链路：`src/sources.mjs` 行情轮询、`assets/market.js` 卡片/K 线/腾讯/新浪代码、
  `assets/app.js` 代码展示与搜索（`上证50` / `上证` / `蓝筹` / `sse50` / `000016`）、
  `worker/worker.js` 代理、时点快照。
- 数据：`data/kline/sse50.json`（日 K 1000 根）、`_1w`（1164）、`_1M`（275）、
  `_full.json`（5543 根，2004-01-02 → 2026-11-02，东财）；
  `data/quotes.json` 58 项；`data/snapshots/2026-11-02_pm.json` 58/58 项含 `sse50`，
  `asOf=2026-11-02T15:00:00+08:00`、`priceSource=dailyK`。

### 修正

- **快照 pm 闸门放行组合日频值**：`cgb_1y` 等 `kind=portfolio` 不走日 K，17:00 后补 pm 时
  不再被误判为「不是收盘价」；A股/ETF/港股仍必须是 `dailyK`。

### 说明

- **定案：历史时点快照不回填、不重写。** 2026-11-02 的 **am 快照**（12:14 生成）在新增标的之前，
  仍是 57 项、不含 `sse50`；2026-10-26 ~ 2026-11-01 的历史快照同样不含 `sse50`。
  缺口如实保留，只保证 2026-11-03 起 am/pm 均为 58 项。
- 2026-11-02 的 pm 快照是新增标的当天新生成的（58 项，含 `sse50`）。

### 测试

- 新增 `tests/index-sse50.test.mjs`：配置一致性（sources/market/app/worker）、
  K 线全量文件、当日 pm 快照、quotes 卡片；全套 **56 项**通过。

## [2.3.0] - 2026-11-02

### 新增

- **早报三段式**：`prepare`（取数/去重/候选打分/输入固化）→ **LLM 写作**
  （`outline.json` → `draft.json` → `final.json`）→ `publish`（校验/原子发布/索引/状态）。
  脚本不再生成摘要正文；语义判断全部交给 LLM。
- **输入快照复用**：`.local/runs/<date>/input.json` 已存在时 `prepare` 直接复用，
  不重抓、不重算候选；`--force` 才重建，旧检查点因 `inputSha` 变化自动作废。
- **分段检查点**：`prepare` 输出 `next`（outline/draft/final/publish），LLM 从最近有效检查点续写；
  `prompt.md` 随 `prepare` 落盘，包含路径、schema、写作口径与续写规则。
- **`publish` 校验**：JSON/schema、`date`、`inputSha`、`stage:"final"`、`overview` 非空、
  `items` 3~10 条、字段非空、`url` 可追溯、`source` 与候选一致、主链接去重、`watch` 0~6 条。
- **降级不冒充**：无定稿/校验失败 → 不写文件并标 `missed`；显式 `--draft-on-fail` 才写
  `source:"draft"` 的事实清单（只有标题/来源/时间/链接，无 AI 摘要）。
  `source` 扩展为 `ai | rule | draft`；`ai` 无角标，`draft` 显示「事实清单」，`rule` 保留「自动摘要」。
- **状态 `awaiting`**：`prepare` 完成后页脚显示「早报 待写作/待发布」；`publish` 成功写 `done`，
  失败写 `missed`，状态不变式继续成立。
- **索引即时更新**：`publish` 只改已存在日期的 `data/index.json` 与 `data/history/index.json`，
  透传 `hasBriefing/briefLine/source`；没有归档条目的日期不新增。
- **AI 覆盖保护**：站点已有完整 `source:"ai"` 早报时，`publish` 永不覆盖，只校正状态为 `done/ai`。

### 变更

- `ensure.mjs` 自动模式缺失当天只调用 `prepare`，**不再自动生成规则版**；
  `generate.mjs` 仅保留为人工显式工具，不参与自动调度。
- `planCatchup` 的补跑动作由 `generate` 改为 `prepare`；ensure 子进程参数改为
  `prepareArgs()`（显式传 `--runs/--status/--db/--archive`）。

### 测试

- 新增 `tests/briefing-pipeline.test.mjs`：快照复用（移走 archive/DB 仍复用）、检查点续写、
  schema 拒绝、`missed`/`draft` 降级不冒充、AI 覆盖保护、发布原子性、索引透传；
  全套 **50 项**通过，只写临时目录、不联网。

### 文档

- 新增 `docs/superpowers/specs/2026-11-02-briefing-llm-pipeline-design.md`：
  三段式边界、运行目录、schema、校验、降级、调度契约与 LLM 提示词全文。

## [2.2.3] - 2026-11-02

### 修正

- **AI 原文补元数据**：`data/briefings/2026-11-01.json`、`2026-11-02.json` 各**只追加一行**
  `"source": "ai"`；正文、条数、`generatedAt`、`watch` 一字未动
  （剔除新增字段后 SHA256 与原文一致，回归测试锁定内容哈希）。
- **状态文件如实反映产物**：`ensure` 增加状态校正 `reconcileStatus()`——
  凡存在完整早报文件的日子一律记为 `done` 且 `source` 取实际文件（11-01 由缺记录补成 `done/ai`）；
  `done` 但文件不存在时纠正为 `missed`；`missed` 与有文件的情况互斥。
- **不变式校验**：`checkStatusInvariants()` 检查 `done ⇔ 有文件`、`missed ⇔ 无文件`、
  `done.source` 与文件一致；校正后仍有违规时 `ensure` 退出码 1，不再静默放过。

### 测试

- 新增状态不变式用例（done/missed/source mismatch 三类违规）与早报元数据内容哈希锁定；
  全套 **39 项**通过，只写临时目录、不联网。

## [2.2.2] - 2026-11-02

### 变更

- **自动补跑只处理当天**：`ensure.mjs` 默认不再为历史日期生成早报；
  最近 `--scan-days`（默认 7）的历史缺口只在 `data/_briefing-status.json` 里标
  `status=missed`（含日期与原因），不写 JSON、不进索引，`hasBriefing` 保持 false。
  依据：早报是 AI 的判断性内容，规则版补历史等于制造假资产 —— **宁缺不假**。
- **手动补齐默认关闭**：只在显式给 `--backfill-from` + `--backfill-to` 时运行，
  两个参数必须同时提供；不参与自动调度。
- **兜底产物加来源标记**：早报 JSON 增加 `source: "rule"` 与 `generator: "rule-v1"`；
  AI 产物为 `source: "ai"`，**旧文件缺字段时按 `ai` 兼容，不改写历史两份 AI 早报**。
- **索引透传 `source`**：`data/index.json` 与 `data/history/index.json` 的 `hasBriefing` 条目
  带上 `source`（不新增文件、不新增请求）。
- **归档卡片角标**：`source=rule` 的早报显示「自动摘要」角标；`ai` 不显示。
- **页脚可辨别**：状态记录带 `source`；`rule` 显示 `早报 自动 HH:MM`（暖棕），
  `ai` 仍为绿色；不改变链路健康总灯。
- **覆盖保护**：`generate.mjs` 遇到已有完整 AI 早报时拒绝覆盖（除非显式 `--force`），
  规则版可以重新生成。

### 测试

- `tests/briefing-core.test.mjs` 扩展到 12 项：`missed` 不进索引、`source` 透传、
  旧文件缺字段兼容、AI 覆盖保护、手动补齐窗口必须显式传参、只补当天的 09:29/09:30 边界；
  `tests/briefing-ui.test.mjs` 锁定「自动摘要」角标与页脚「早报 自动」只在 `rule` 出现。
- 全套 **37 项**通过，仍只写临时目录、不联网。

## [2.2.1] - 2026-11-02

### 新增

- **确定性早报入口** `scripts/briefing/generate.mjs --date YYYY-MM-DD`：
  取数（archive → SQLite）→ 复用 `brief-candidates` 打分 → 规则组装 → `.tmp` + rename 原子写
  （`.local/briefings/` 与 `data/briefings/` 同名覆盖、可重复运行）。规则版结构不变，
  新增 `endedAt`；`overview` 取自事件型标题（跳过早餐/盘前/提醒类汇总稿），`watch` 为空（AI 版可覆盖）。
- **自动补跑** `scripts/briefing/ensure.mjs`：扫最近 7 天，缺失/不完整按日期升序补；
  今天到 **09:30**（09:00 + 30 分钟宽限）才补；本地产物完整时只发布、不重新生成；
  单日失败不影响后续；`scripts/briefing/run-ensure.ps1` 供计划任务调用（日志 `logs/briefing-*.log`）。
- **完成判据**：文件存在 + JSON 可解析 + `items > 0` + `overview` 非空；新产物另有 `endedAt`。
  **不看 `generatedAt`**（11-02 事故里它写着 09:02、实际 12:15 才落盘）。
- **状态与可见性** `data/_briefing-status.json`（单文件、保留 14 天、原子写）：
  记录日期 / 阶段 / 起止时刻 / 退出码 / 候选数 / 条数 / 原因；页脚增加独立 token
  `早报 09:02`（绿）/ `早报 补跑中`（棕）/ `早报 失败`（红）/ `早报 未记录`（棕）。
- **防重入与超时**：`.local/briefing.lock`（pid + 启动时刻，20 分钟失效）；
  单日硬超时 15 分钟（进程内看门狗 + ensure 父进程 kill），退出码 124。
- **测试** `tests/briefing-core.test.mjs`（8 项）与 `tests/collect-whitelist.test.mjs`（3 项）：
  原子写、幂等、三种判据、锁接管、补跑顺序、宽限/跨日、参数透传、采集白名单。
- 设计文档 `docs/superpowers/specs/2026-11-02-briefing-resilience-design.md`（含现状事实、
  判据、时间窗、锁、超时、根因排查、硬约束与 Lessons）。

### 修正

- 🔴 **本机采集提交收紧为白名单**：`scripts/collect-and-push.ps1` 原来 `git add -- data`
  整目录提交，2026-11-02 把模拟误写的规则版早报与 `_briefing-status.json` 一并推上远端。
  现在只暂存 `data/archive`（已跟踪修改 + 今天/昨天）、`data/kline`（已跟踪修改）与
  5 个固定 JSON；`briefings/history/snapshots/macro` 一律不提交。新增静态测试防止改回。
- 🟠 **恢复被覆盖的 AI 早报**：从 `988632f` 还原 `data/briefings/2026-11-01.json`、
  `2026-11-02.json` 原文（哈希一致），删除事故产物 `2026-10-30/31` 与状态文件；
  清理提交正常推送（非 force）。`data/index.json` 由下一次采集按恢复后的文件重建。
- `ensure` 调 `generate` 时**显式传全部路径**（`--out/--site-out/--status/--lock/--db/--archive`），
  修复“临时目录模拟却写进仓库默认目录”的事故根因；新增参数透传测试。

## [2.2.0] - 2026-11-02

### 新增

- **近一年历史新闻接入静态站**（`.local/news.db` → `data/history/`）：
  - `scripts/export-history.mjs` 按日导出每日切片（`YYYY-MM-DD.json`）+ `index.json`；
  - 窗口为「到昨天为止 365 天」，**只导 `data/archive/` 未覆盖的缺口**（gap-only），
    已存在的切片默认不覆盖（`--force` 才重写），文件写一次即不可变；
  - 单日上限 400 条（同 hash 去重后按「官方 / 全文 / 来源权重」取），摘要截断 160 字，
    1 字母键 + 省略空字段；实测 **304 个切片 / 69,731 条 / 15.1 MB**（单日最大 88.4 KB）；
  - 体积闸：单日 300 KB / 总量 30 MB，超限以退出码 3 停下且**写盘前**判定。
- **归档页历史入口**：顶部「历史新闻」面板（覆盖范围 / 条数 / 说明）+ 日期跳转；
  日网格合并 archive 与 history，历史天标注来源；`openDay(day, kind)` 统一路由。
  两个索引只在切到「归档」时并行请求，首屏/行情/要闻流不预取。
- **早报与归档同键绑定**：`data/briefings/YYYY-MM-DD.json`（沿用现有早报结构）；
  `index.json` 与 `history/index.json` 各增加 `hasBriefing`（默认 false）与
  `briefLine`（`overview` 折叠为 ≤80 字）——**不新增索引文件、不新增首屏请求**。
  归档当日卡片内渲染原生 `<details>` 折叠块：默认一行主线摘要，展开才取早报正文并显示
  `watch` 观察项；无早报时不渲染、不占位、不报错。
  展开状态并入现有 `sessionStorage`（`briefOpen`），刷新后恢复。
- **设计文档** `docs/superpowers/specs/2026-11-02-history-news-design.md`：
  切片格式 / 字段 / 索引 / 读取路径 / 缓存 / 体积预算 / 早报绑定 / 风险回退。
- **离线回归测试** `tests/history-slice.test.mjs`（9 项）：UTC→北京日期、365 天窗口、
  去重优先级、封顶、字段精简、索引排序与早报字段透传、`briefLineOf` 截断。
  测试总数达到 20 项，全部不联网、不写盘。

### 变更

- `data/index.json` 的每日条目新增 `hasBriefing` / `briefLine`（`src/collect.mjs` 生成）。
- `assets/app.js` 的 `getDay()` 增加 `kind` 路由（`archive` / `history`），LRU 键改为
  `kind:day`；历史条目归一化为 archive 字段形状并打 `_hist`，阅读器不再回读 archive 补全文。
- 归档页日期跳转与日网格共用同一份 `dayIndex`；无历史索引（未导出）时面板隐藏、归档照常可用。
- README 增补 §2.7 历史切片链路、数据契约、读取规则、体积与「历史不参与全文检索」的限制。

### 修正

- 早报折叠块刷新恢复时，`<details open>` 的 `toggle` 事件是异步派发的，会出现
  「块展开了但正文没加载」；恢复逻辑改为显式 `loadBriefing()`，并对同一天的请求做
  in-flight 去重。

## [2.1.3] - 2026-11-01

### 新增

- **页脚链路健康**：状态灯（绿=正常 / 棕=注意 / 红=异常）+ 一行摘要
  「云端/本机 · 采集 X 前 · 源 N/M · 最新新闻 X 前 · 行情 时点 · 宏观 N/M · 库 N 条 / D 天」。
  全部派生自现有 `_last-run.json` / `latest.json` / `quotes.json`，**不新增心跳文件**
  （采集每 15 分钟就可能提交一次 `data/`，再加状态文件只会让仓库继续膨胀）。
  来源失败 / 宏观失败 / 行情错误写进 `title`，悬停可见。
- **`_last-run.json` 增加 `runner`**（`cloud` / `local`）：页脚据此显示最后一次写入是哪台机器。
- **离线回归测试** `tests/`（`node --test "tests/*.test.mjs"`，11 项，不联网、不写数据）：
  - `paths`：`data/` 下不允许出现仅大小写不同的条目 —— `<key>_1m.json` 与 `<key>_1M.json`
    在 Windows 与 Pages 会同名，2026-10-30 曾把 6 个标的的月 K 覆盖成 1 分钟数据；
  - `published-at`：`normalizePublishedAt()` 把 `Z`（UTC）统一换算到 `+08:00`，纯日期按当天 00:00；
  - `snapshot-closed`：`BAR_CLOSED_AT` / `lastClosedBarDate()` 的边界
    （pm 16:02：A股/ETF/港股/日韩取当天，欧美取前一天；am 12:05 一律取前一天）。
- **视觉设计契约**（README §8.1 + `style.css` 顶部冻结注释）：令牌表、文件归属、换色 recipe；
  明确 mcf 血缘与「不跟随 / 不合并 `--mcf-*`」的决定。

### 变更

- **本机 `MacroNews-Collect` 改为陈旧度驱动**：先读 `data/latest.json` 的最新条目，
  不到 45 分钟（`-NewsStaleMinutes`，0 = 每轮都采）就整轮跳过新闻/行情采集；
  云端 15 分钟一轮正常时本机不再重复采，云端排程器丢事件时最多 45 分钟后接管。
- `brief-candidates.mjs` 的 `date` 改用 `normalizePublishedAt()`，不再把 UTC 行截断后直接展示。

### 修正

- 页脚在 `macroFail` 为 `{}`（无失败时）会抛 `macroFail.forEach is not a function`，
  整行变成错误信息；改为按实际形状取数组 / 取 key。

## [2.1.2] - 2026-11-01

### 新增

- **刷新保持页面终态**（sessionStorage，仅同一标签页有效）：
  - K 线弹窗：记住标的 key 与周期（日/周/月/年），刷新后自动重新打开同一张图；
  - 要闻阅读器：记住条目 id/URL 与 `.rd-box` 滚动位置，刷新后自动恢复同一篇、同一视口；
  - 要闻流：记住频道筛选、已加载条数与页面滚动位置；hash 视图优先，不会被本地状态覆盖。

## [2.1.1] - 2026-11-01

### 修复

- 手机 K 线时间轴改为**按绘图区宽度 + 当前标签实际宽度**动态计算刻度步长，缩放后标签数量随根数减少，
  不再固定每 `n/6` 根画一个导致「25-07-07」互相叠字；首尾标签向绘图区内收，避免压到价格轴。
- 时间标签改为**从最新一根向左排**，并对每个标签做像素级碰撞检测：5 个标签放不下就跳过，
  不再为了凑满 5 个而挤在一起；最新日期始终有标签。

## [2.1.0] - 2026-11-01

### 新增

- 行情卡片新增标的代码：A 股指数显示 `000001` / `000300` 等，场内 ETF 显示 `563360` 等，
  恒指 `HSI`、纳指100 `NDX`、伦敦金 `XAU`、上海金 `AU9999`、人民币中间价 `USDCNY` 等同步显示。
- 行情搜索同步把代码纳入匹配，输入 `000300` / `563360` / `HSTECH` 都能直接定位；
  长标的名用省略号，代码单独一行，不挤压右侧价格。

## [2.0.10] - 2026-11-01

### 修复

- **pm 快照 preclose guard**：生成器 `buildSnapshot()` 自身增加校验，当天未到 `readyAt`
  （pm 16:02 / am 12:02）直接拒绝生成；写盘前再检查 A股/ETF/港股的 `priceSource`、`asOf`
  与 `note`，任何 `preclose` 或 `asOf` 为空一律拒绝落盘。
- 重新生成 `data/snapshots/2026-10-30_pm.json`：`csi300` 由盘中 `4002.41` 修正为官方收盘
  `3985.50`，`asOf` 回到 `15:00`，移除顶层 `preclose` 标记。7 个日频组合值（纳指100、伦敦金/银、
  布伦特、上海金、人民币中间价、1Y国债）无法回溯到当时 16:02，coverage 为 50/57，
  不再用盘中值冒充收盘价。

## [2.0.9] - 2026-10-31

### 变更

- **宏观日频源迁移**（GitHub Actions 实测：上交所 `fetch failed`、FRED 20 秒超时）：
  - 两融余额 → 东方财富 `RPT_MARGIN_DATASTATISTICS`（三市两融，`MARGIN_BALANCE`）；
  - 10Y 美债 → 东方财富 `RPTA_WEB_TREASURYYIELD`（`EMG00001310`，数值与 FRED 一致）；
  - 上交所+深交所 / FRED 保留为回退；1Y 国债仍走中债。
- `backfill-macro.mjs --refresh`：换源/修口径时对已有记录重取日频，保留原有月度项。
- 注意：两融口径由「沪深融资余额」改为「三市两融余额」，数值会比旧记录略高；
  10-29 / 10-30 两条历史记录已用 `--refresh` 重取。

## [2.0.8] - 2026-10-31

### 新增

- **宏观跨天回补** `scripts/backfill-macro.mjs`：按日期重建缺失的宏观日记录与 1Y 国债日 K。
  - 两融余额：上交所接口返回最近 60 个交易日，按 `opDate` 选目标日；深交所按 `txtDate` 查。
  - 10Y 美债：FRED 按日期区间取「目标日或之前最近的有效值」。
  - 1Y 国债：中债逐日曲线，补目标日那一根，并重算周/月 K。
  - 社融 / CPI / PMI 是月度值：从现有记录里取离目标日最近的一条，不伪造当日发布值。
- 云端门禁 `collect-macro-if-due.mjs` 每次先跑 `backfill-macro.mjs --days 14`：
  某天全失败时，后续任一运行会自动补上；没有缺口时只读文件、不发请求。
  回补失败时写 `data/macro/_backfill-status.json`（含各日期失败原因），用于排查云端源可达性。
- 回补遇到「已有记录但缺两融/美债」的部分记录时，会把日频项合并进去，不丢掉已写入的月度项。

### 实测

- `--from 2026-10-26 --to 2026-10-30 --dry-run`：补齐 10-26/27/28 三天
  （两融 23892.59 / 23731.96 / 23752.60 亿元，10Y 美债 5.00 / 4.99 / 5.05%），
  10-29/30 已有记录跳过；1Y 国债已有对应日 K，月度 3 项从最近记录复制。

## [2.0.7] - 2026-10-31

### 变更

- **minimax 定时任务全部下线**（配额不可控，且实测并不总准点）：
  - 12:05 / 16:30 时点快照：交给 `snapshot.yml`（Worker 每 30 分钟触发 + 回补 5 天）。
    时点价取自 K 线，晚采不影响数值；10-27 / 10-28 的快照就是云端事后补的。
  - 16:30 宏观 + 16:35 重试：并入 `snapshot.yml`，工作日 **17:00 后**由
    `scripts/collect-macro-if-due.mjs` 幂等补当天（17:13 / 17:43 天然重试）。
    17:00 是下限：中债 1Y 曲线 17:00 后才发布，16:30 会把昨天的值当今天。
  - 4 小时远端同步：改 Windows 计划任务 `MacroNews-Pull`（`scripts/register-pull-task.ps1`）。
- 云端宏观不提交 `data/_last-run.json`（15 分钟采集也在写，避免 rebase 冲突）。

### 实测

- 门禁：周末直接跳过；`--force --dry-run` 采到 4/5（周六没有两融，FRED / 社融 / CPI / PMI 正常）。
  记录为空（5 项全失败）时门禁不认为「已完成」，17:43 那轮会重试。
- Windows 任务：`MacroNews-Pull` 注册成功，首次试跑同步 8 个提交，下次运行 03:11。
- 云端首次实际宏观采集要等下一个工作日 17:13；也可手动 dispatch 勾选
  `macro_now` + `macro_dry_run` 先验证源可达性（不写盘）。

## [2.0.6] - 2026-10-31

### 优化

- **打开过的归档天放内存**：新增 `getDay()`，归档页打开某天与阅读器补全文共用同一缓存
  （最多 3 天、LRU；今天的文件 5 分钟后失效重取，历史天整会话复用）。
  以前每次点开同一天都要重新下载约 166KB（gzip）。
- **小型 JSON 恢复 HTTP 缓存**：`index.json`、`_last-run.json`、历史归档天改用 `cache:'default'`，
  在 Pages 的 `max-age=600` 内刷新页面不再回源；`latest.json` / `quotes.json` / 今天的天仍
  `no-store`（首屏与 15s 轮询必须拿最新）。

### 实测

用带请求日志的本地服务器（`/data/*.json` 模拟 `max-age=600`）验证：

- 首次加载 `index.json` 1 次；5 秒后刷新页面 **0 次**，`_last-run.json` 同样 0 次（命中浏览器缓存）；
- 归档列表里两次打开 `2026-10-30`，归档文件只请求 **1 次**；
- `latest.json` / `quotes.json` 刷新后仍各重新请求（按设计保持最新）。

## [2.0.5] - 2026-10-31

### 修正

- **归档索引重复请求**：页脚（`renderFoot` → `loadRunMeta`）与归档页（`renderArchive`）原来各发一次
  `index.json`（`loadRunMeta` 只缓存了天数、没缓存 `days` 数组）。在 Pages 冷缓存下等于多赌一次
  0.7~16s 的 TTFB。改为 `loadIndex()` 单例 Promise + `S.archive` 复用；失败才重置、允许下次重试。
  `_last-run.json` 失败时也不再连带丢掉已拿到的索引。
- **`search.json` 预取阻塞**：首屏加载完立刻后台下载约 2.7 MB（gzip）的检索索引，
  会和归档 / 某天详情抢带宽（实测该链路 TTFB 可达 16s）。改为**用户 focus 搜索框或开始输入时**
  才预取；索引未就绪时 `qMeta` 仍显示「检索索引载入中…」。

### 实测

用带请求日志的本地静态服务器走一遍「打开首页 → 归档 → 要闻流 → 搜索」：

- `index.json` 全程 **1 次**（修复前 2 次）；
- `search.json` 在点搜索框前 **0 次**，点搜索框后 1 次；
- 归档日期卡片正常显示；输入 `降息` 显示「全库 18673 条中命中 9 条」。

## [2.0.4] - 2026-10-31

### 新增

- **行情页标的搜索**：57 个标的靠肉眼滚太慢。输入即筛（无需防抖），
  匹配中文名称、`key`（含 ETF 代码，如 `563360`）、英文缩写（`spx` / `ndx` / `brent`）、
  分组名（`港股` / `美股` / `场内ETF`…）；多词用空格分隔取交集。
- 少量「名字里没有、但大家会搜」的别名：黄金 / 金价、白银、原油 / 布油、汇率 / 人民币、
  国债 / 收益率、纳指、恒指 / 恒生、上证 / 沪指。
- 搜索条带清空按钮与计数：`命中 N / 57 个标的`，无结果显示「没有匹配「xxx」的标的」；
  行情轮询重绘后筛选状态保持不变。

### 实测

- 输入 `黄金` → 命中 3（黄金ETF、伦敦金、上海金）；输入 `spx` → 标普500；
  清空 → 分组与 57 张卡片全部恢复，计数回到「共 57 个标的」。

## [2.0.3] - 2026-10-31

### 新增

- **触屏 K 线手势**（手机 / 平板）：双指捏合缩放（锚点 = 双指中点，与桌面滚轮一致）、
  单指拖动平移、双击回到最新、单击把十字光标与明细钉在点中的那根（触屏没有 hover）。
  画布 `touch-action:none`，缩放只作用于 K 线，不会带动整页。
- **触屏手势提示**：画布左下角小字按指针类型切换——触屏为「单指拖动 · 双指缩放」
  「双击回最新」，桌面保留「拖动/←→ 平移 · 滚轮或 Ctrl+± 缩放」；触屏字号 12px。
- 混合设备（触摸笔记本）只要真实用过触摸，文案即按触屏显示。

### 修正

- 手机端双指无法缩放 K 线：原触屏监听只做了「单指 = 拖动」，双指事件被忽略。
- 触屏没有 `mouseleave`，明细浮窗会一直钉着：点绘图区外即可收起。
- 触屏模拟实测（1000 根样本，`new Touch`/`TouchEvent`）：
  单指左拖 300px → `offset=36`；双击 → `offset=0`；
  双指 200→400 → 显示根数 `90 → 45`；单击 → `hover=17`；提示文案无「滚轮/Ctrl」。

### 排查记录（触屏适配）

- 关闭 K 线弹窗只认右上角 ✕，滑动不会误触背景关闭；
- 周期 / 均线按钮 ≤640px 改为单行横滑，触控高度 40 / 34px；
- 底部导航固定 4 等分并留 `env(safe-area-inset-bottom)`；搜索框 44px。

## [2.0.2] - 2026-10-31

### 修正

- **手机搜索框 placeholder 被截断**：≤640px 改用短提示「搜索：降息、CPI、黄金…」
  （实测 320/390px 文本宽 185px，输入框 238/309px，完整可见）；桌面仍显示完整提示
  「全文检索：标题 / 摘要 / 来源（如：降息、CPI、黄金、原油）」。
  HTML 默认短版避免首帧截断，完整含义保留在 `aria-label` / `title`。

## [2.0.1] - 2026-10-31

### 修正

- **横屏 / 矮窗口（手机横屏、小笔电）K 线弹窗超高**：短高度媒体查询原来写在
  `.km-canvas` 基础规则之前，同优先级下被 `height: 440px` 覆盖。移到样式表末尾后：
  画布压缩到 **200px**、弹窗可滚动。实测 844×390：顶部导航可见、行情 5 列、
  K 线 box 810×375、内容 375/375 不再溢出。

## [2.0.0] - 2026-10-31

### 新增

- **手机常驻底部导航**：≤640px 时顶部只留 logo，底部固定「要闻 / 行情 / 归档 / 来源」四栏，
  不再依赖原来藏在 header 里的汉堡抽屉（用户实测手机上看不到导航）。
- **多端响应式**：320 / 390 / 430 / 768 / 1024 五个宽度实测无横向溢出；
  行情卡自动 2 / 2 / 2 / 4 / 5 列；768 以上保持顶部页签。
- **手机端浮层适配**：K 线/阅读器改为底部抽屉；周期与均线按钮各保持一行、横向滑动，
  画布高度按 `min(340px, 42vh)` 自适应；内容超出时可滚动，不再被按钮挤没。
- **安全区**：`viewport-fit=cover` + `env(safe-area-inset-top/bottom)`，适配刘海屏与底部手势条。

### 修正

- 手机上「输入网址后只能看到要闻流、看不到导航」：导航现在常驻底部，始终可见。

## [1.12.3] - 2026-10-31

### 变更

- **均线可用性改为「按数据根数动态判定」**（原来只对年 K 生效）：MA_n 需要 n 根，
  不足时按钮置灰、曲线不画；数据增长到 n 根后自动启用。
  实测：月 K 249 根时图例 `MA250:--`，补到 250 根后变成 `MA250:3249.00`；
  机器人 ETF 月 K（34 根）MA60/120/250 置灰，上证月 K（440 根）七条全开。
- 年 K 也接入同一套刷新逻辑：数据变长（例如满 30 年）时，MA30 按钮自动从灰变可用。

## [1.12.2] - 2026-10-31

### 变更

- **年 K 支持均线**：只用 MA5 / 10 / 20 / 30（单位是年）。数据不足 n 根时，
  MA_n 及更长的均线不绘制，按钮置灰不可点（例如机器人 ETF 只有 3 年 → 四条全灰；
  上证指数 37 年 → 四条全画，图例实测 MA30:2598.73）。

## [1.12.1] - 2026-10-31

### 修正

- **带 `#view-market` 刷新时会先闪一下「要闻流」**：初始视图原来要等 `app.js` 加载完才应用。
  现在把「按 hash 设置页签与区块」提前到页面内的首帧脚本（视图区块之后、业务脚本之前），
  早于第一次绘制；首屏对齐也改用 `instant`（不再做一次平滑滚动）。

## [1.12.0] - 2026-10-31

### 新增

- **分钟 K 历史最大化**：新增新浪分钟源（CN 指数 + 场内 ETF，固定 **1023 根**）；
  东财分钟请求上限 1000 → **2000**（5m 实测 1536 根）；并发规则改为
  「最后一根时间最新优先，同一时刻取根数最多」。
  实测机器人 ETF 5m 从 **54 根（腾讯当日）** 提升到 **1023 根（21 个交易日）**；
  1m 为 1023 根（约 4 个交易日，源侧上限）。
- **年 K**：所有标的增加「年K」周期，由月 K 聚合（只有日频的标的用日 K 聚合）；
  上证指数实测 **37 根（1990 → 2026）**。
- **均线**：MA5 / 10 / 20 / 30 / 60 / 120 / 250 全部支持，可在 K 线弹窗逐条开关，
  状态存 `localStorage`；年 K 不画均线。

### 修正

- 分钟时间戳格式不统一（新浪带 `:SS`、东财/腾讯不带）会让先到的短数据挡住后到的长数据 ⇒ 统一截到分钟再比较。

## [1.11.4] - 2026-10-31

### 变更

- **上海金的「未来蜡烛」保留**：夜盘归属下一交易日是交易所口径，支付宝等行情软件同样会显示。
  撤回 1.11.3 里的前后端过滤，恢复 `2026-11-02` 那根（日/周/月三个文件）。
  真正要保证的是「这根 bar 随采集动态更新」，而不是把它藏起来。
- 新增 `scripts/update-kline-last.mjs`，接进 `kline-minute.yml`（每小时）：
  只 upsert **当前处于交易时段**品种的最后一根日 K（CN/HK/JP/KR/EU/UK/US/SGE），
  上海金夜盘（20:00–次日 02:30，周六凌晨仍算周五夜盘）的未来蜡烛会随采集更新。
- `isTrading` 补上 SGE 时段（09:00–11:30 / 13:30–15:30 / 20:00–次日 02:30）：
  打开上海金 K 线且处于交易时段时，图表每 20 秒（`REFRESH_SECONDS`）重绘最后一根；
  原来 SGE 不在时段表里，K 线永远不会自动刷新。

## [1.11.3] - 2026-10-31

### 变更

- **组合行情并入 15 分钟链路**：`ndx` / `xau` / `xag` / `brent` 每轮刷新；
  `sge_au9999`（15:30）/ `usdcny`（09:15）/ `cgb_1y`（17:00）到发布时刻才刷新。
  `portfolio-collect.mjs` 不再读写 `data/quotes.json`，只保留 5 个宏观指标 + 1Y国债日 K。
  背景：每天 16:30 采集时美股 / 贵金属还没收盘，卡片会停在上一交易日
  （实测 xau 卡片 3971.64，而日 K 已到 10-30 收盘 3876.69）。

### 修正

- 🔴 **快照把「没收盘的日 K」当收盘价**：am 12:05 采集时，日/韩（UTC+9）已进入下午盘，
  原逻辑取「不晚于当日」的最后一根日 K，拿到的就是当天半截 bar；pm 16:02 时 DAX/富时刚开盘，
  同样有半截风险。⇒ 新增 `BAR_CLOSED_AT` 规格表：CN 15:00 / HK 16:00 / JP 14:00 / KR 14:30 /
  EU·UK 次日 00:30 / US 次日 05:00（北京时间），快照只取「**采集时点已收完**」的最后一根。
- 🔴 **上海金的「未来蜡烛」**：周五夜盘归属下一交易日，东财把夜盘数据标成 `2026-11-02`
  （实测 c=833、v=27770），周六看就是一根未来日 K。生成端与前端统一过滤 `t > 北京今天` 的 bar，
  三个本地文件（日/周/月）已清理。

## [1.11.2] - 2026-10-31

### 修正

- 🔴 **纳指100 卡片停在上一交易日**：`ndx` 属组合标的，只在每天 16:30（美股开盘前）采集一次，
  美股收盘后卡片仍是前一日数据（实测 K 线已到 10-30 收盘 28384.85，卡片还停在 10-29 的 29402.51）。
  ⇒ 把 `ndx`（东财 `100.NDX100`）并入 15 分钟批量行情（采集器 + 前端直连），与 K 线同源同频；
  东财批量失败时由腾讯 `usNDX` 兜底。
- 🔴 **K 线浮窗的「涨跌」算的是收盘 − 开盘**：改为对比**上一根收盘**（行业惯例）。
  视图左边缘那一根的上一根要用全量 bars 的绝对下标取，避免切片错位。
- 🔴 **向右拖不回最新**：拖动起点原来只绑在 canvas 上；左拖到画布外松手后，
  下一次右拖往往按在弹窗阴影里 ⇒ 毫无反应，表现就是「最后一根再也拖不回来了」。
  现在整个 K 线弹窗都能起手拖动（按钮 / 周期切换除外）。
- 看最新（`offset=0`）时 `Ctrl/⌘ + ±` 缩放改为锚定右边缘：原来锚定中心，
  「缩小到全部再放大」会把视图锚到历史中点（offset 455），最后一根被推出屏幕。

## [1.11.1] - 2026-10-31

### 修正

- 🔴 **港股上午盘快照的「昨收」取错**：`am` 路径统一把 5 分钟 K 的 `15:00` bar 当昨收，
  但港股 5 分钟 K 只到 `15:35`、没有 `16:00` 收盘 bar ⇒ 前一交易日的**盘中价**被当成收盘价
  （2026-10-29 hsi 昨收 23076.08 vs 官方 23094.83，changePct 显示 +0.13%、实际 +0.05%）。
  现在港股改走日 K 的前一交易日收盘；A股/ETF 不变（它们的 `15:00` bar 本身就是收盘价）。
- 历史 `2026-10-26 ~ 10-29` 的 am 快照按日 K 重算 `prevClose` / `changePct`，
  价格、OHLC、`asOf` 一律不动。
- `2026-10-30` am 快照回填 7 项缺失（`bse50` / `hsi` / `hs_tech` / `n225` / `dax` / `ukx` / `kospi`）：
  CN/HK 取 5 分钟 K（11:30 / 12:00），日/德/英/韩取 10-29 日 K（当天 12:05 采集时它们尚未收盘）。
  同文件里 `dji` / `ixic` / `spx` 的 `prevClose` 被写成当日收盘、涨跌幅恒为 0，
  已按 10-28 日 K 重算。

## [1.11.0] - 2026-10-31

### 新增

- **站点图标**（`assets/icon.svg`）：纸感圆角底 + 地球（轮廓/经线/赤道）+ 下方暖色行情折线，
  同时用作 favicon 与页头 logo。折线刻意走在地球下方而非压在赤道上 ——
  16px favicon 下两者重叠会糊成一团。

### 修正

- 🔴 **频道筛选只高亮不筛内容**：`renderFeed()` 把 `applyFilter()` 的返回值丢掉了，
  点「全球」只是把 chip 点亮，列表仍显示全部 200 条。
  现在 `renderFeed()` 应用筛选并把结果存进 `S.visible`；阅读器的上一条/下一条也改用
  这份可见列表，避免筛选后下标错位、翻到别的频道。

## [1.10.1] - 2026-10-31

### 修正

- 🔴 **pm 快照可能把盘中价写成收盘价**：`--backfill` 路径从不检查 `readyAt`。
  2026-10-30 14:24 就生成 pm，CN/ETF 取当天**尚未完成**的日 K bar，却打上 `asOf=15:00`。
  实测 csi300 4002.41 vs 官方收盘 3985.50（**+0.42%**）—— 而这恰好是收盘对账最常看的数。
  ⇒ `readyAt` 改为「该 session 最晚收盘市场 + 2 分钟」：`am 12:02`（CN 11:30 + HK 12:00）、
  `pm 16:02`（CN 15:00 + HK 16:00）；`--backfill` 与 `--session` 两条路径在
  `date === 今天` 时统一拦截并跳过，**宁缺不假**。
- 历史污染 `data/snapshots/2026-10-30_pm.json` 已标注：顶层 `preclose: true`，
  57 项逐一 `asOf: null` + `note: "preclose"`，保留价格供参考但明确不得当作收盘价。

## [1.10.0] - 2026-10-31

> 这一轮解决的不是「能不能采」，而是「云端会不会按时跑」。
> 实测 GitHub 的 `schedule` 从建站起就只兑现约 3%（26 天合计 144 次，而当时声明是 288 次/天），
> 于是把触发搬到仓库外：**Cloudflare Worker Cron → `workflow_dispatch`**。

### 新增

- **Cloudflare Worker 外部触发器**（`worker/gh-cron/`），三条 cron：
  - `7,22,37,52 * * * *` → `collect.yml`（15 分钟）
  - `13,43 * * * *` → `snapshot.yml`（30 分钟）
  - `17,47 * * * *` → `kline-minute.yml`（每 30 分钟；UTC 04:17 那一次额外带 `kline-full.yml`）
  - 跑在 Cloudflare 边缘节点，**不依赖 GitHub 排程器，也不依赖本机开机**
- Worker 把最近一次 dispatch 的结果写进 KV（`STATE.last_dispatch`）：
  `{at, cron, results:[{key,status,ok,error}]}` —— 控制台打不开时唯一的观测点
- `scripts/set-worker-secret.ps1`：`dash.cloudflare.com` 返回 403 时改用 API 写 secret；
  **写入前先真调一次 dispatch 验证 token**（失败即拒绝保存），并对输入 `.Trim()`

### 修正

- 🔴 **`workflow_id` 不能写完整路径**：`.../workflows/.github/workflows/collect.yml/dispatches`
  返回 400（响应体为空）/404。实测对照：文件名 `collect.yml` → 401（路由存在）、
  完整路径 → 404（路由不存在）。改成文件名后返回 204。
- 🔴 **PAT 行尾空白会让 GitHub 返回 400 而不是 401**，排查时极易误判成权限问题 ⇒ 写入前 Trim。
- 🔴 **4 个 workflow 的 YAML 全部解析失败**：`run: ... MSG_PREFIX="data: 自动采集"` 中的
  `: ` 被当成映射 ⇒ run 记录存在但**一个 job 都建不出来** ⇒ 整行加引号。
- 🔴 **`push-data.sh` 静默不提交**：把 `MSG_PREFIX=...` 当成待提交路径 → `git add` fatal，
  但仍打印「本轮无变化」并 exit 0 ⇒ 四个 workflow 全都不提交。
  改为解析 `KEY=VALUE`，且 `git add` 失败显式 exit 1。
- 🔴 **本机备份一条都推不出去**：`collect-and-push.ps1` 先 `git add` 再 `git merge`，
  远端有数据提交时必然 `Your local changes would be overwritten` ⇒ 改为**先 commit 再 merge**。
- `register-task.ps1` 的 `-Full` / `-MinuteKline` 只声明、未拼进任务参数（开关是死的）。
- 日志按 GBK 解码 node 的 UTF-8 输出导致乱码（`[collect] 寮€濮?`），显式设 UTF-8。

### 变更

- 本机 Windows 任务**降级为回退渠道**：30 分钟 → **120 分钟**；
  改用 `wscript + run-hidden.vbs` 零窗口启动（`powershell -WindowStyle Hidden` 仍会先闪一下黑框）。
- `collect.yml` 改 `--no-kline`，日/周/月 K 归 `kline-full.yml` 每天一次 ——
  每轮 63 个 K 线请求降到每天一次，明显降低被东财按 IP 限流的概率。
- 本机与云端**幂等**：同样按条目 id 去重，正常情况下本机几乎不产出，只在云端挂掉时接管。

### 数据

- 云端恢复 15 分钟级采集：2026-10-30 15:52Z 起出现 `workflow_dispatch` 运行，
  GitHub 在 **2 秒**内接单并成功跑完。

## [1.9.0] - 2026-10-30

> 上一轮把「缺分钟K」定位到两个层面：**端点用错了**（美股走错端点只剩 1 根）与
> **能力边界**（欧日韩指数 + 上海金只有东财一个源）。这一轮把「能力边界」这层也补上：
> **分钟 K 改由服务端预生成**，客户端不再取决于「东财此刻能不能连」。

### 新增

- **服务端预生成的分钟 K**：`data/kline/min/<key>_<period>.json`（`1m/5m/15m/30m/60m`），
  由 `scripts/update-kline-minute.mjs` 在 Actions（美国节点）生成，
  `.github/workflows/kline-minute.yml` **每小时**刷一次（内容没变就不重写、不提交）。
  覆盖**客户端没有第二个分钟源**的 7 个标的：
  日经225 / 德国DAX30 / 法国CAC40 / 英国富时100 / 韩国KOSPI / 上海金Au99.99 / 伦敦银。
  ⇒ 东财把客户端挡了（实测 socket 级封禁，本机 Node 与 curl 都 `http=000`），
  **欧日韩/上海金/伦敦银的分钟图照样出**，数据最多滞后 1 小时。
- 🔴 **分钟文件必须放 `data/kline/min/` 子目录**：`<key>_1m.json`（1分钟）与 `<key>_1M.json`（月K）
  在 **Windows 上是同一个文件名**（大小写不敏感）。第一版直接放 `data/kline/` 时，
  本地拉取后 6 个标的的月K 文件全被 1分钟内容覆盖，**Pages 部署也折叠了这两个名字**
  ⇒ 线上那 6 个标的的「月K」图直接变成 1分钟图。改为子目录后彻底隔离。
  （自查方法：`git ls-files` 按小写折叠后看有没有重名。）
- 后端 `EM_KLT` 补 `1m` / `15m`（原来只有 `5m/30m/60m`，服务端预生成会直接跳过这两个周期）。
- 前端 `MarketData.MINUTE_PERIODS` 与 `getMinuteUnavailableReason(key)`。

### 修正

- 🟡 **东财镜像赛马从「一把梭 6 个并发」收敛成「每组 2 个」**：一次图表请求原来同时打
  6 个镜像主机，很容易把东财打到 socket 级拒绝（实测：拉完 CAC40 9192 根日K 后，
  紧接着的 5 分钟请求就变成「All promises were rejected」）。
  改成每组最多 2 个并发、这组全挂再试下一组。
- 🟡 **分钟级「谁盖谁」改按新鲜度比**：日/周/月仍按根数比（历史越长越好），
  但分钟级直连只有今天的几十根、本地快照有几百根却停在**上一次刷新** ⇒
  按根数判会让本地把实时数据盖掉。现在：**最后一根时间新的赢，一样新则直连赢**。
- 分钟级确实没有源时，注记改为说明**为什么没有**
  （伦敦金：新浪外盘只有日线且东财无现货黄金 secid；
  布伦特：东财 `112.B00Y` 与报价口径在换月时基差可达 6%，刻意不混用），
  而不是甩一句「加载失败」。

### 数据

- `data/kline/` 新增分钟级快照（由 Actions 生成）：7 个标的 × 5 个分钟周期。

## [1.8.0] - 2026-10-30

> 用户提了三件事：①「欧洲的指数少了法国 CAC」②「在大宗商品里加上布伦特原油和伦敦银」
> ③「道琼斯的分钟级别 K 线居然只有 1 根；除了伦敦金以外，所有非 A/非 H/非美指数还有上海金
> 都没有分钟级别 K 线」。三件都查清了 —— 第③件里挖出**两个真 bug**（其中一个是我上一轮自己造的）。

### 新增

- **法国 CAC40**（`cac40`）：东财 `secid=100.FCHI`。
  secid 是用东财的**搜索接口反查**到的，不是猜的：
  `searchapi.eastmoney.com/api/suggest/get?input=法国CAC40` → `Code=FCHI, MktNum=100`。
  实测日K **9192 根（1990-09-11 起）**，周K 1886 根。
- **伦敦银**（`xag`）与**布伦特原油**（`brent`），进入「大宗商品」分组：

  | 标的 | 实时价 | 历史日线 | 口径 |
  |---|---|---|---|
  | 伦敦银 | 腾讯 `hf_XAG`（伦敦银·现货白银） | 新浪外盘 `XAG` 5187 根 / 2006-10-30 起；东财 `122.XAG` 8950 根 / 1992-05-18 起 | 同一条线（末根差 0.03~0.12、年均差 <0.7%）⇒ 取更长的 |
  | 布伦特原油 | 腾讯 `hf_OIL`（ICE 布伦特） | 新浪外盘 `OIL` 2587 根 / 2016-10-31 起 | ⚠ **刻意不接东财 `112.B00Y`**：那是「当月连续结算价」，与新浪的「连续合约收盘价」在换月时差 **6%**（2026-04-24：105.88 vs 99.78）⇒ 口径不同，混用会串 |

  ⚠ 腾讯的 `hf_SI` 是**纽约白银（COMEX 期货）**，不是伦敦银 —— 用错就变成期货口径了。
  实时价与历史日线都经过「末根 vs 实时价」交叉验证。
- 后端 `fetchKline` 重构：取数源抽成**按品种排序的 provider 列表**，
  新增 `fetchKline(key, period, limit, { longest: true })` —— **所有源都跑、取根数最多的那份**。
  全量日K 文件用这个模式（要的是尽可能长的历史），日常采集仍走**顺序链、先成功先返回**
  （每天 21×3 次请求，每个源都试一遍会明显加重限流压力）。
  前提是**两条源口径一致** —— 所以布伦特干脆不给东财 secid。
- 新增 `src/collect.mjs --kline-only [key1,key2]`：只刷 K 线文件（不抓新闻、不写行情快照）。

### 修正

- 🔴 **美股分钟 K 只有 1 根：端点用错了**。腾讯的通用分时端点 `minute/query` 对美股指数
  **只返回 1 个点**（当前价，不是分时序列）；美股要走 **`usMinute/query`**
  （实测给 **391 个分时点**，09:30 起，含量）。代码按 `code.startsWith('us')` 分流。
  另外加了兜底：**点数 < 5 一律判失败** —— 宁可不画，也别画「1 根」的假图。
  （港股/A 股的 `minute/query` 一直正常：恒生 196 点、上证 160 点。）
- 🔴 **伦敦金的「5分钟」图画出来是 241 根月K**（上一轮我自己造的 bug）：
  新浪外盘**只有日线**（`getGlobalFuturesMinKLine` 返回 `__ERROR`），
  而前端代码写成「非 1d 一律按 month 聚合」⇒ 把月K 当分钟K画了出来。
  现在分钟周期**明确报错**，不再用别的周期糊弄。
- 🟡 **东财主机冷却期 60s → 20s**：东财一旦被封，冷却期内**全站所有标的**都只剩腾讯兜底
  （欧日韩指数与上海金的分钟 K 直接归零 —— 它们只有东财一个源）。
  20s 足以避开「立刻重试再被拒」，又不会让一次封禁废掉整整一分钟。

### 数据

- `data/kline/` 新增：`cac40_full.json`（9192 根）、`xag_full.json`（8950 根）、
  `brent_full.json`（2587 根）及三者的日K / 周K / 月K 快照。

## [1.7.0] - 2026-10-30

> 用户追问两件事：①「纳斯达克的日K 根数是 8000 根，应该就是极限了吧」
> ②「上海金、伦敦金等标的的 K 线数据均缺失」。两件都查清了，也都改了。

### 新增

- **组合标的（纳指100 / 伦敦金 / 上海金 / 人民币中间价）现在也有 K 线了**。
  🔴 根因：它们的「实时价」来自各自的专业源（腾讯 `usNDX` / 腾讯 `hf_XAU` /
  上金所官网 / 中国货币网），但**前端 `assets/market.js` 的 `META` 里根本没有这 4 个 key**
  ⇒ 点开必然是「暂无数据」。
  - 逐个实测**历史日线到底归谁**，最终口径如下（全部**与报价源同品种**，除中间价外）：

    | 标的 | 历史日线源 | 根数 | 口径 |
    |---|---|---|---|
    | 纳指100 | 东财 `100.NDX100` + 腾讯 `usNDX` | 8865 / 1000 | 与腾讯 `usNDX` 末根收盘**完全一致**（29402.51）⇒ 同品种 ✅ |
    | 伦敦金 | **新浪外盘 `symbol=XAU`** | **5186**（2006-10-30 起） | 其末根开/高/低与新浪实时 `hf_XAU` 的今开/最高/最低**逐个吻合** ⇒ 就是**现货伦敦金**，同品种 ✅ |
    | 上海金Au99.99 | 东财 `118.AU9999` + 上金所官网 `/graph/Dailyhq` | 5552 / 2391 | name=黄金9999，**就是上金所 Au99.99** ⇒ 同品种 ✅ |
    | 人民币中间价 | 东财 `133.USDCNH` | 4212 | 🔴 货币网**没有历史** ⇒ 用**离岸价 CNH**代理（差约 0.8%） |

  - 🟢 **伦敦金不用 COMEX 代理了**。上一版曾打算用东财 `101.GC00Y`（COMEX 黄金主连）代理，
    但实测新浪外盘 `symbol=XAU` 本身就是**现货伦敦金**（5186 根、2006 年起），
    与报价源腾讯 `hf_XAU` 同品种 ⇒ 直接用它，**口径差异消失**。
    代码里也**刻意不挂** `101.GC00Y`，避免同一张图忽而是现货忽而是期货。
  - 新增两个后端数据源：
    - `src/sources.mjs` 的 `sinaGlobalDaily()`：新浪外盘 `GlobalFuturesService.getGlobalFuturesDailyKLine`
      （**只有日线**，周/月由日K聚合；`symbol` 必须去掉 `hf_` 前缀）
    - `src/sources.mjs` 的 `sgeDaily()`：上金所官网 `https://www.sge.com.cn/graph/Dailyhq?instid=Au99.99`
      （字段序实测 `[日期, 开, 收, 低, 高]`；`startdate/enddate` **被忽略**，固定返回 2016 起全量；
      **没有 CORS 头** ⇒ 浏览器不能用，只能服务端预生成）
  - 前端 `assets/market.js` 新增 `SINA_GLOBAL_CODE` + `fetchKlineSinaGlobal()`（JSONP 变体，
    回调名可自定义），并入直连赛马。
  - 🟡 这 4 个 key **不写 `secid`、只写 `klineSecid`** —— 否则会被 `fetchQuotesEM` 的东财批量请求
    一起取回来，用「COMEX 期货价 / CNH 离岸价」顶掉「现货伦敦金 / 官方中间价」，口径就串了。
  - 代理品种的口径差异**显示在 K 线注记上**（`klineNote`），不藏着。
  - 采集链路（`src/collect.mjs`）同步纳入这 4 个标的 ⇒ 本地也有日/周/月 K 线文件；
    `scripts/update-kline-full.mjs` 也会给它们生成全量文件。
  - 新增 `src/collect.mjs --kline-only [key1,key2]`：只刷 K 线文件，不抓新闻、不写行情快照。
- **K 线取数上限 8000 → 20000**。
  ⚠ 关键事实：**8000 从来不是源的上限，而是我们自己写的请求值** ——
  东财 `lmt` 与新浪 `datalen` 都是「给多少给多少」。
  实测纳斯达克（`100.NDX`）：`lmt=8000` → 8000 根，`lmt=20000` → **8865 根**（1991-08-12 起）；
  道指这类 1896 年起的品种能到 20000 根（66 年）。
  代价很小：纳斯达克的响应从 466 KB 涨到 508 KB，耗时都在 200 ms 内。
- 🟢 **新增 `.github/workflows/kline-full.yml`**：每天一次（UTC 04:23 = 北京 12:23）
  在 **Actions（美国节点）** 生成 `data/kline/<key>_full.json`。
  🔴 为什么必须放在云端：东财对**本机 Node** 是 socket 级拒绝（实测 8 个主机全挂，
  100~190ms 秒失败），而**浏览器却能连**（同 IP 同域名）⇒ 这是**客户端指纹级**的封禁，
  不是 IP 级。本机生成不出港美日德英韩的长历史，但 Actions 一次就补齐了 **21 个标的**
  （纳斯达克 8865 根 / 1991 年起、道指 9203 根、恒生 8997 根、离岸人民币 4212 根……）。
  另有「改了取数逻辑就立刻跑一次」的口子（路径过滤刻意不含 `data/`，避免自触发循环）。

### 修正

- 🟡 **后端 `INDICES.sina` 字段此前有两处不实**（1.6.0 已记，此处补齐实测）：
  `hkHSI` / `hkHSTECH` / `usDJI` / `usIXIC` / `usINX` 在新浪的 `json_v2.php` 与
  `jsonp_v2.php` 上**都返回 `null`** ⇒ 新浪**只有 CN 的 8 个指数**可用。
- 🟡 **新浪外盘 XAU 的历史数据有损坏行**：5186 根里 **132 根**「最高 < 开盘 / 最低 > 收盘」，
  集中在 **2012~2017**（2020 年以后只剩 1/1767）—— 是**新浪自己的历史数据坏了**，
  不是字段序错（同一接口 2006-2008 的行完全自洽，末根也与新浪实时 `hf_XAU` 吻合）。
  上金所 Au99.99 的 2391 根里也有 **17 根**同类噪声。
  ⇒ 新增 `fixOhlc()`（前后端同一套规则）：把 `high/low` 撑开到必定包含 `open/close`，
  **不动 `open/close`**（收盘价语义不能碰），避免画出「影线穿过实体」的畸形蜡烛。
- 🟡 K 线文件现在会记录**取数源**（`source` 字段：东方财富 / 新浪财经 / 新浪外盘 / 上金所官网 / 腾讯行情），
  全量文件另记 `caliber`（口径说明）—— 离线快照必须能自证是哪来的。

### 数据

- `data/kline/` 新增组合标的的 K 线文件：
  `xau.json` / `xau_1w.json` / `xau_1M.json`、`xau_full.json`（5186 根）、
  `sge_au9999.json` / `sge_au9999_1w.json` / `sge_au9999_1M.json`、`sge_au9999_full.json`（2391 根）、
  `ndx.json` / `ndx_1w.json` / `ndx_1M.json`。

## [1.6.0] - 2026-10-30

> 用户报两件事：①「加载 K 线的时间需要好几秒」②「上一轮打开的 K 线图会残留在下一个新的标的的页面中」。
> 两件事查清了，也一起修了。慢的根因**不是源慢，而是取数链写成了串行 fallback**；
> 残留的根因是**图表是单例、且取数没有请求令牌**。

### 新增

- **服务端预生成的全量日K**：`data/kline/<key>_full.json`（紧凑数组行 `[t,o,c,h,l,v]`）。
  存量 `<key>.json` 仍是 1000 根的对象行格式，**不动**（用户拍板）。
  - 覆盖 **8 个 CN 指数**（新浪是唯一在本机可用的全量源）：
    上证 **8752** / 深证 **8660** / 沪深300 **6019** / 中证500 **5298** /
    创业板 **3984** / 中证1000 **2925** / 科创50 **1652** / 北证50 **1089** 根；
  - 共 2.3 MB raw / **gzip 881 KB**；
  - 新脚本 `scripts/update-kline-full.mjs`（`--force/--dry-run/--only`，
    **每天最多更新一次**（按 `generatedAt`），根数不足 1050 不写残缺文件）。
- **前端取数链：串行 fallback → 三源并发赛马**（`assets/market.js`）。
  东财 / 新浪(JSONP) / 腾讯**同时发**，谁先回先用；后到的**根数更多**才覆盖。
  - 🔴 根因：东财 `push2his` 在本机是 **socket 级拒绝**（0.3 秒失败），
    在能连上的机器上则可能**挂到超时** ⇒ 串行链下用户必须先白等东财那 6~10 秒，
    **这才是「要等好几秒」的真正根因**；
  - 新浪 JSONP 在浏览器里是 **gzip 传输** ⇒ 8000 根实际只传 ~108 KB（**43 ms** 拿到 8752 根）。
    ⚠ 之前测到的「918 KB / 21 秒」是 curl **没发 `Accept-Encoding`** 的假象，别再被它误导；
  - **新浪只支持 CN 的 8 个指数**：`hkHSI`/`hkHSTECH`/`usDJI`/`usIXIC`/`usINX` 实测全部返回 `null`。

### 修正

- 🔴 **上一张 K 线图会残留在下一个标的**（用户报的第二个问题）。
  根因：图表实例是**单例**（`if (!kChart) kChart = new KlineChart(...)`），
  切标的时画布还留着上一个标的的 bars。
  ⇒ `assets/kline.js` 新增 `reset()`；`assets/app.js` 在切标的/切周期时**立刻清空画布**。
  实测：切标的后**同步**读画布像素从 169947 降到 **572**（只剩「暂无数据」字样）。
- 🔴 **快速切换标的出现「A 的数据画在 B 的标题下」**（比残留更危险）。
  根因：`loadKline` 没有请求令牌，A 的响应后到会执行 `setData(A 的 bars)`。
  ⇒ `assets/app.js` 加**递增令牌** `klineReqId`，所有异步回填前先校验；
  并补上**「根数变少的结果不覆盖已有的」**（否则迟到的 1000 根会把 8752 根降级）、
  **根数相同时直连优先于本地**。
  实测：人为把 `cgb_1y` 的响应延迟到 `sh_comp` 之后，`[到达]` 确认响应确实到了 JS 层，
  但**注记没有任何变化** ⇒ 令牌拦住了串台。
- 🟡 **新浪 JSONP 回调名固定为 `_data`** ⇒ 同一时刻只能有一个请求在飞，
  快速切换标的两条请求会互相覆盖回调值（串台）。
  ⇒ 改为**每个请求唯一回调名**（`_kline_<n>`，新浪接受任意回调名，实测可用）。
- 🟡 **本地 K 线文件 fetch 没有超时** ⇒ Pages 偶发「传到一半卡住但 HTTP 仍报 200」时，
  用户只看到一句「加载中…」一直挂着。⇒ 全部加 `AbortController` 超时
  （本地 15s / 全量文件 30s / 东财 6s / 腾讯 8s / 新浪 JSONP 15s）。
- 🟡 **`cache: 'no-store'` 让浏览器缓存完全失效** ⇒ 反复点同一标的每次都重下。
  ⇒ 改为「URL 带**按天日期戳** `?v=YYYYMMDD` + `cache: 'default'`」，
  同一天内重复打开命中浏览器缓存，跨天自动失效。
- 🟡 **后端 `INDICES` 的 `sina` 字段有两处不实**：`bse50` 明明有新浪代码却写成 `null`
  （导致北证50 拿不到全量，腾讯只回 1 根）；`hsi`/`dji`/`ixic`/`spx` 写了新浪代码
  但实测新浪**不支持港美股指数**（返回 `null`）。⇒ 已按实测订正。

### 数据

- 新增 8 个全量日K 文件 `data/kline/<key>_full.json`（CN 的 8 个指数）。
- `data/kline/` 文件数 54 → **62**。

## [1.5.0] - 2026-10-29

> 用户三问：①K 线 3000 根是不是还能更多 ②1Y 国债收益率的 K 线根本展示不出来
> ③中新网为什么采集失败。三个都查清了，也都修了。

### 新增

- **K 线根数放开：3000 → 8000**，并新增**新浪 JSONP 兜底源**。
  ⚠ 关键事实：**3000 从来不是源的上限，而是我们自己写的请求值** ——
  东财 `lmt` 给多少给多少（实测 `lmt=8000` → **8000 根**，1993-11-30 起），
  新浪 `datalen` 更是**给超了就是源侧全量**（上证 **8752 根 / 36 年**）。
  - 前端取数链改为 **东财 → 新浪(JSONP) → 本地预生成 → 腾讯 → 腾讯分时**；
  - 新浪用 **JSONP 变体** `jsonp_v2.php/var%20_data=/...`：普通 `json_v2.php`
    **不带 CORS 头**，浏览器 fetch 不了；JSONP 不受同源策略限制
    （⚠ 回调名固定为 `_data` ⇒ 同一时刻只能有一个请求在飞，K 线抽屉天然满足）；
  - 新浪只覆盖 **CN 的 8 个指数**（代码与根数已逐个实测），
    港股/美股/日经等仍走东财/腾讯。
- **1Y 国债收益率（`cgb_1y`）现在有 K 线了**。
  🔴 根因：`assets/market.js` 的 `META` 里**根本没有 `cgb_1y`** ⇒ 点它必然「暂无数据」。
  - 数据源只有中债「逐日国债收益率曲线」（`queryGjqxInfo`，**无批量接口**），
    所以 K 线走**本地预生成文件** `data/kline/cgb_1y.json`：
    历史由新脚本 `scripts/backfill-cgb1y.mjs` 回补（2010 年起有数据），
    日常由 `src/portfolio-collect.mjs` 每天追加一根；
  - 收益率没有开高低收 ⇒ `o=h=l=c=收益率`、`v=0`；
  - 因为只有日频 ⇒ **分钟周期页签不渲染**（点它只会得到一句「加载失败」）。
- `scripts/backfill-cgb1y.mjs`：1Y 国债历史回补脚本
  （`--from/--to/--years/--dry-run`；**增量落盘**、**跳过已有日期**、
  **2 路并发**、**429 退避重试**，中断可续跑）。

### 修正

- 🟡 **`cgb_1y` 的「周K / 月K」原本要把日K 重下一遍**：
  日K 文件有 **504KB**，前端切周期时 `localKline()` 会再次 `fetch` 同一个文件
  （`cache: 'no-store'`），线上按本机实测 5~30 KB/s 的带宽要 **20~100 秒**。
  - 后端**预生成** `data/kline/cgb_1y_1w.json`（861 根）/ `cgb_1y_1M.json`（202 根），
    聚合口径抽到 `src/aggregate.mjs`（后端预生成与前端兜底聚合共用同一份规则）；
  - 前端 `localKline()` 增加**内存缓存**：同一会话内本地文件只下一次
    （实测二次调用 **0ms**），取失败的不进缓存、允许重试。
- 🟡 **中新网「采集失败（fetch failed）」= 瞬时网络抖动 + `retries = 0` 的组合**。
  实测 `https://www.chinanews.com.cn/rss/finance.xml` **完全可达**（200 / 16.5KB / 0.39 秒），
  源没坏，是 `rssSource()` 默认 `retries = 0` ⇒ 一次抖动就把源判死。
  - `rssSource()` 支持 **`urls` 备选入口**（依次降级），中新网配了三个：
    `finance.xml` → `scroll-news.xml` → `importnews.xml`（三个都实测 200 / 各 30 条）；
  - **解析成功但一条标题都取不到**也算这个入口不可用（继续试下一个），
    否则会悄悄采到 0 条的源还标成「成功」；
  - 美联储 / 欧洲央行两个 RSS 源也补了 `retries: 1`（同类脆弱源）。
- 🟡 `src/portfolio.mjs` 的 `get()`：**HTTP 429 不再内部重试**，直接上抛 ——
  立刻再打一次只会让限流更严重，退避交给调用方处理。
- 静态资源版本号 `20261029r` → `20261029s`。

### 文档

- README 的 K 线章节按**实测**重写：根数表补上 `lmt=8000`、新浪 `datalen=10000/20000`
  与 8 个 CN 指数各自的根数；取数链说明补上新浪这一级及其 CORS 原因；
  补上 `cgb_1y` 的「只有一个源」说明与覆盖表里的对应行。

## [1.4.1] - 2026-10-29

> 这一版只修「页签看起来一模一样 / 点了没反应」，数据侧没动。

### 新增

- **「行情」页签**（`#view-market`）：**宏观仪表盘收进它自己的视图**。
  仪表盘原本**常驻在所有视图上方** —— 那正是「几个页签看起来一模一样」的根因
  （切到归档、来源、运行状态，画面上方还是同一块仪表盘）。
  现在每个视图只装自己的内容，互不重叠：
  - 要闻流 = 搜索条 + 筛选 + 快讯列表
  - 行情 = 宏观仪表盘（54 个标的）
  - 归档 = 日期卡片
  - 来源 = 8 个源状态表
  - 采集概况 = 页脚

### 修正

- 🔴 **「运行状态」视图从来没有被渲染过**：`renderSources()` 把「数据源」和「采集概况」
  两个区块**都写进了 `#sources`**，而 `#status` 容器从头到尾没被写过
  ⇒ 点「运行状态」永远是空白一片（用户报「点了没反应」）。
  **按用户意见取消了这个页签** —— 它的内容就是页脚那一行，属于重复入口；
  采集概况改为直接渲染在**页脚**（`#ftMeta`）：最近一次采集 / 总耗时 / 本次新增 /
  行情快照 / 库内总计。「来源」页保留 8 个源的状态表。
- 🔴 **视图切换后停在仪表盘中段**：`showView()` 滚到目标区块，但**页面总高度是异步变化的** ——
  宏观仪表盘的行情卡要等「东财直连 + 本地 `quotes.json`」都回来才渲染（实测几秒到十几秒），
  渲染完把下面所有区块整体下推 ~558px ⇒ 切换瞬间算好的目标位置当场失效。
  实测症状：**第一次**点「归档」停在仪表盘中段，等行情渲染完再点第二次才对。
  **根治办法是结构性的**：仪表盘只存在于「行情」视图内部，各视图上方只有静态内容
  ⇒ 目标位置确定。
  兜底：`alignToView()` 用 `ResizeObserver` **常驻**盯着 `body` 尺寸变化，
  一旦变了就重新对齐（用瞬时定位，避免和 `smooth` 动画打架）；
  用户自己滚轮/触摸/按键了就放弃自动纠偏，不抢方向盘。
  ⚠ 观察器**不设时间窗**：任何固定窗口都会漏（实测 4 秒窗口在慢加载时就漏掉一次）。
- 🔴 **搜索条数是假的**：原来 `fuse.search(q, { limit: 120 })` 会**静默截断**结果，
  于是「命中 120 条」其实是「至多 120 条」。「加息」实测真实命中 **185 条**，界面却显示 120。
  现在去掉 `limit`，显示真实命中数。
- 🔴 **计数没写母集，看着自相矛盾**：空搜索时列表是「最新快照 200 条」，
  输入关键词后检索范围却是**全库** —— 不写清楚就会出现「带条件的比不带的多」。
  现在 `#qMeta` 明确标注：空 = `最新快照 N 条 · 库内共 M 条`，搜索 = `全库 M 条中命中 N 条`。
- 🟡 **搜索结果点开没有正文**：`search.json` 只有 title+summary（为了不带 10MB 正文）。
  现在阅读器发现条目缺正文时，按日期去 `data/archive/YYYY-MM-DD.json` 取全文（带内存缓存）。
- 🟡 **Fuse 索引用 `requestIdleCallback` 延后构建**：后台标签页里可能迟迟不触发
  ⇒ 用户已经在等结果了却显得「没反应」。改为立即构建。
- 🟡 **摘要半句话截断**：摘要长度 140 → **220**，且**优先在句末标点断开**
  （`src/sources.mjs` 的 `summarize()`），避免「…有数百名客户的个人信息遭到泄露…」这种断法。
  ⚠ 只对**新采集**的条目生效 —— 旧条目的摘要在采集时就被剪到 140 字了。
- 🟡 `renderQuotes()` 改用 `DocumentFragment` + `replaceChildren()`：原来 `innerHTML=''`
  再逐个 append 会让仪表盘在渲染过程中高度塌成 0（闪一下，也把视口对齐的基准位置弄乱）。
- ⚡ **检索索引后台预取 + 走浏览器缓存**：
  实测本机到 GitHub Pages 的带宽只有 **5~30 KB/s** ——
  `data/latest.json`（203KB，gzip 后 35KB）要 1~48 秒；
  `data/search.json`（5~10MB，gzip 后 2.6MB）首次检索要等**几十秒到几分钟**。
  现在索引在要闻流加载完之后**后台预取**，用户敲关键词时通常已经就绪；
  检索索引改用默认 HTTP 缓存（Pages 的 `cache-control: max-age=600`），
  10 分钟内刷新页面直接复用浏览器缓存，不用再拉几 MB（其余数据仍 `no-store`）。
  索引没就绪时 `#qMeta` 明确写「检索索引载入中…（首次检索要下载索引，请稍候）」。
- 🟡 要闻流 / 筛选条加「载入中…」占位：数据到达前不再是一片空白。

### 踩坑

- **「算一次位置就滚」在异步渲染的页面上不成立**：任何"滚到某个区块"的逻辑都要考虑
  「区块上方还有内容会后到」—— 仪表盘的行情卡、归档的日期卡都是后到的。
  要么等布局稳定后再算，要么像这次一样用 `ResizeObserver` 持续纠偏。
- **`id` 存在不等于有人往里写**：两个视图共用一个渲染函数时，很容易把两个区块都写进同一个容器，
  另一个容器就永远是空的 —— 页面看起来「点了没反应」，但代码里没有任何报错。

## [1.4.0] - 2026-10-29

### 新增

- **K 线历史长度全放开（日 / 周 / 月）**
  - 动机：页面上 K 线「最多 1000 根」，查证后发现那只是前端写死的请求值，
    **既不是采集端的限制，也不是任何一方的上限** —— 东财 `lmt=3000` 真给 3000 根。
  - 前端（`assets/app.js`）：根数**按周期给到源侧上限** ——
    日K/周K/月K → 3000；分钟级保持 1000（源侧本就封顶：5 分钟 1536 根、1 分钟只有当天）。
  - 前端（`assets/market.js`）：腾讯备源 `n` **clamp 到 1000**（腾讯在 n>1000 时直接返回空，
    不 clamp 会在东财被限流时让备源整条失效）。
  - 后端预生成从「只有日K 250 根」扩到 **17 指数 × 日K/周K/月K = 51 个文件**：
    日K 1000 根（4 年）、周K 1821 根（35.8 年）、月K ~431~500 根（36 年全量）。
    文件名：`<key>.json` / `<key>_1w.json` / `<key>_1M.json`。
  - 前端兜底（`assets/market.js` `localKline`）：周/月优先读预生成的对应周期文件，
    没有才回退到「日K 聚合」。

### 变更

- **前端取数顺序改为：东财 → 本地预生成 → 腾讯**（原：东财 → 腾讯 → 本地）。
  起因：实测东财 `stock/kline/get` 对消费级 IP 限流很凶 —— 浏览器里 6 个镜像主机**全部**
  `ERR_EMPTY_RESPONSE`，而**同一主机的 `ulist.np` 行情照常 200**（按接口限流）。
  东财挂掉时腾讯能顶上，但腾讯被 clamp 到 1000 根；而本地预生成的
  **周K 1821 根 / 月K ~431 根比腾讯更全** ⇒ 把本地提到腾讯前面。
  同时界面上的「来源」标注改为如实显示命中的层级（东财直连 / 本地日K快照 / 腾讯兜底）。
- **后端 K 线主源：新浪/腾讯 → 东财**（`src/sources.mjs`）。
  腾讯在 `n>1000` 时返回空，当主源时港股/美股的长历史根本取不到
  （道指周K 只能到 2007 年，东财能到 1896 年）；新浪只覆盖 CN 的 8 个指数。
  现在主源东财（按 `secid`，覆盖全部 17 个指数），新浪/腾讯降为备源。
  顺带让 `hs_tech` / `n225` / `dax` / `ukx` / `kospi` 也有了本地兜底
  （以前这 5 个指数取不到任何预生成 K 线）。

### 修正

- 🔴 **顶部导航页签改成真链接 + hash 路由**（`<button class="tab">` → `<a href="#view-xxx">`）。
  原实现把 `onclick` 绑在 `<button>` 上：**app.js 还没加载完、或加载失败时，
  点页签毫无反应**（「点不动」）；而且视图状态不在 URL 里，没法收藏/分享。
  现在：点一下 URL 就变（`#view-feed` / `#view-archive` / `#view-sources` / `#view-status`），
  带 hash 打开直接进对应视图，前进/后退也能切，`aria-current` 同步，
  且**没有 JS 时也会跳到对应区块**（不再是完全无反应）。
- 🔴 **腾讯周/月 K 线的响应键不是 `qfqday`/`day`**：实测键是 `week` / `month`（不带 `qfq` 前缀），
  原代码写死 `d?.qfqday || d?.day` ⇒ 周K/月K **根本取不到数据**。已改为按周期取键。
- 🔴 **腾讯在 `n>1000` 时直接返回空**（日/周/月皆然）—— 后端与前端都必须 clamp。
- 🟡 **腾讯 K 线主机统一用 `ifzq.gtimg.cn`**（不带 `web.` 前缀，与前端一致）。
- 🟡 **站内阅读器与 K 线抽屉是全屏浮层（z-index 210/200），会盖住顶栏（z-index 100）** ——
  弹窗开着时点顶部导航没反应属正常，Esc / 点浮层空白处关闭即可。

### 踩坑

- 测「能取多少根」要用**各源分别实测**，不能拿一个源的结论套另一个：
  东财 `lmt` 无上限、腾讯 `n>1000` 返回空、新浪 `datalen` 给多少给多少。
- **源侧保留期是硬顶，加参数也没用**：东财 5 分钟封顶 1536 根、1 分钟只有当天 240 根。

## [1.3.0] - 2026-10-29

### 新增

- **「时点快照」机制**（本次改造的核心）
  - 动机：`data/quotes.json` 里的 A股数值是「Actions 恰好运行时抓到的实时价」，
    上午盘的值会被下午盘覆盖、**无法回溯**。现另建一套**按交易日归档、不可覆盖**的时点记录。
  - `src/snapshot.mjs`：产出 `data/snapshots/YYYY-MM-DD_am.json`（A股 11:30、港股 12:00
    的上午收盘价）与 `_pm.json`（A股 15:00、港股 16:00 的官方收盘价），每档 54 个标的。
  - **价格一律取自 K 线**（5 分钟 K / 日 K），因此**事后任意时刻都能补拉那天的真值** ——
    断网几天后再跑一次，仍能还原那天的上午/收盘价。
  - 非交易日自动跳过不写文件（当天一个标的都取不到价 → 判定非交易日）。
  - `scripts/snapshot-collect-and-push.ps1`：快照采集 → 提交 → 推送的一条龙封装。
  - minimax 定时任务新增 **「macro-news 上午盘时点快照（交易日 12:05）」
    （`8333a316-198e-4ca6-9a66-2e65a3c76643`，`5 12 * * 1-5`）**。
  - 16:30 那轮改为用 `--auto`（缺哪档补哪档），顺带补当天可能缺失的上午盘快照。
  - GitHub Actions 新增 `snapshot.yml`：**云端兜底**，缺就补、并回补最近 5 天；
    与 `collect.yml` 共用 `concurrency: group: macro-news-write`（两个 workflow 写同一分支必须串行）。

- **32 只场内 ETF**（`src/etf.mjs`）
  - 考察方法：东财 `clist` 拉全市场 **1655 只**场内 ETF → 按主题聚类 →
    每个主题按「成交额 + 规模」取最优代表 → 逐只验证 **32/32 全部可用**。
  - 取舍：有现成指数的宽基（沪深300/中证500/创业板/科创50…）**不重复收**，只留没有对应指数的
    中证A500；行业/主题类（机器人、中概互联网、恒生科技、创新药…）没有便捷指数，
    **必须用场内 ETF 代理**。
  - 场外「ETF 联接基金」不收：只有每日净值、没有盘中价，而联接基金跟踪的正是这些场内 ETF。
  - `data/quotes.json` 从 22 key 扩到 **54 key**（17 指数 + 32 ETF + 5 组合）。

- **取数基础设施**（`src/em.mjs` / `src/quotes.mjs` / `src/kline.mjs`）
  - `em.mjs`：主机镜像 + 全局限速 + 退避重试 + **按主机组隔离的熔断** + 磁盘缓存（`.cache/`，不入库）。
  - `quotes.mjs`：东财 `ulist.np` **批量**行情，**1 个请求覆盖 49 个标的**（含 ETF），
    备用源腾讯 `qt.gtimg.cn`（GBK）。
  - `kline.mjs`：日 K / 5 分钟 K，**东财 `push2his` → 腾讯 `ifzq.gtimg.cn` 双源**。

- **前端**：`assets/market.js` 纳入 32 只 ETF（行情与 K 线都可用）；
  `assets/app.js` 新增「场内ETF」分组，并把实时行情与本地 `quotes.json` **合并**显示
  （此前实时模式下反而看不到组合行情的 5 个 key）。

### 变更

- `src/sources.mjs` 的 `fetchQuotes()` 改为**批量**取 17 指数 + 32 ETF，
  并记录行情**源时间戳**（`f124`）到 `updatedAt`（原先是抓取时刻，会掩盖「数据其实很旧」）。
- 采集链路时间线重排（README「采集时间线」一节）：
  Actions（新闻+行情，3~6 小时一次）→ Actions `snapshot.yml`（快照兜底）→
  12:05 上午盘快照 → 16:30 收盘快照+组合+宏观 → 16:35 失败重试 → 每 4 小时拉回本机。

### 修正

- 🔴 **「东财 ulist 批量端点对 ETF 返回 '-'」是错的**（旧记录）。那次用错了字段口径
  （`stock/get` 的 f43 系）；换成 `f2/f12/f13/f14/f18` 后 ETF 在批量端点**全部有值**。
- 🔴 **东财是「按接口」限流，不是按主机也不是按 IP 总量**：实测把 `stock/get` 与 `kline/get`
  打密后，这两个端点 socket 级拒绝（`UND_ERR_SOCKET`），而同一主机的 `ulist.np` 仍正常。
  ⇒ 行情改批量，K 线必须配第二源。
- 🔴 **熔断必须按主机组隔离**：原先全局计数，东财 K 线被限流后**连带熔断了腾讯备用源**，
  一轮快照只剩 15/54 —— 一个源挂掉反而把冗余源干掉了。
- 🔴 **腾讯 K 线主机要用 `ifzq.gtimg.cn`（不带 `web.` 前缀）**：本机 DNS 解析不了
  `web.ifzq.gtimg.cn`（ENOTFOUND），原写法让「腾讯兜底 K 线」整条路径静默失效。
- 🟡 **东财源时间戳（f124/f86）收盘后仍跳动**（实测 15:32 → 16:26），是推送时间不是成交时间，
  **不能**用它自证「实时价已冻结在收盘价上」。曾尝试的「实时优先 + 源时间戳自证」方案已废弃，
  时点价一律走 K 线（确定性）。
- 🟡 **上金所当日行情 17:00 前常未发布**、中债 1Y 曲线傍晚才出 → 16:30 那轮拿到的是
  前一交易日的值（`note` 标 `carried`），属正常行为；当天想看黄金收盘价请看快照里的
  `etf_518880`（黄金ETF）。
- 🔴 **GitHub Pages 走 Jekyll 构建会丢掉 `data/_last-run.json`**：Jekyll 默认忽略所有
  以 `_` 开头的文件/目录，而运行状态面板正是要读这个文件 → 线上请求 404。
  根目录加一个空的 **`.nojekyll`** 即可让 Pages 原样发布整个目录（实测加完即 200）。
- 🟡 **Pages 开关打开 ≠ 站点已发布**：GitHub API `has_pages=true` 只说明功能已启用，
  真正上线的判据是 `GET /repos/{owner}/{repo}/deployments` 里有 `environment=github-pages`
  且 `state=success` 的记录（有 `environment_url`）；此前一直 404 的原因就是**从未成功发布过**。

### 踩坑

- 「两个 workflow 写同一分支」必须共用 `concurrency: group`，否则并发推送互相顶掉提交。
- 时点快照第一版每轮打 105~147 个请求，连打几轮后把东财打限流，出现「上一轮 54/54、
  下一轮 47/54」的随机失败，甚至把当天 pm 误判成「非交易日」而拒写。
  现在按 session 分流（am 只要 5 分钟 K、pm 只要日 K）+ 缓存 + 限速 + 熔断。
- `cron_create` 传 `project` + 新建固定对话会返回 422；先不带 `project` 建，再用
  `cron_update` 补上 `project` 可行。
- 本机 `web_fetch` / `Invoke-WebRequest` 访问 `*.github.io` 会超时，但 `curl.exe -4` 正常
  ⇒ 探测站点用 `curl.exe -4`；另外 `GET /repos/{owner}/{repo}/deployments` 与
  `/actions/runs` 对公开仓库**可匿名读**（Pages 配置接口 `/pages` 则不行，匿名 404）。

## [1.2.0] - 2026-10-29

### 新增

- **README 加了「采集标的总清单」章节**：22 个行情标的（17 指数 + 5 组合行情）、
  5 个宏观指标、8 个新闻源，逐个列出 key / 名称 / 市场 / 数据源。
  清单与 `src/sources.mjs` 的 `INDICES`、`src/portfolio.mjs` 的 `PORTFOLIO_QUOTES` 一一对应
  （17 个 secid 已逐条核对）。此前 README 只列了 5 个新标的，17 个指数一直没有完整清单。
- **`scripts/pull-remote.ps1` + 配套定时任务「macro-news 远端数据同步（每 4 小时）」**
  - 方向与采集链路相反：**远端 → 本机**。跑 `git fetch origin main` +
    `git merge --ff-only origin/main`，让本地 `data/` 随时跟上 GitHub 上的最新
    新闻（含标题与正文）、行情、归档与 K 线。
  - 频率定为**每 4 小时**：实测 GitHub Actions 实际每 **3~5 小时**才推一次
    （最近三次 10-28 19:39 → 23:30 → 10-29 02:43 UTC），拉得更勤拿到的还是同一份数据。
  - 安全性：快进失败（本地有未提交改动，或有本地独有提交）→ **跳过并报告**，
    绝不覆盖用户工作区。已实测 `git merge --ff-only` 在脏工作区下会拒绝合并并中止。
  - 运行状态写入 `logs/last-pull-status.json`（不入库）。

### 修正

- **README 加了置顶的「现状速览」章节**，按 2026-10-29 的真实状态重写：
  - 明确写清**站点未部署**（GitHub Pages `has_pages=false`）、**项目已停止主动开发**；
  - 三条链路（Actions 采集 / 16:30 组合采集 / 每 4 小时拉回本机）各自的负责范围、频率、产出；
  - 列出 3 个 minimax 定时任务的**任务名 + cron_id + 计划表达式**，并注明
    `cron_read` 返回的 `schedule` 才是准的（界面中文描述可能把 `1-5` 显示成"每周一"）；
  - 新增「如果你是来取数的 AI」小节：读哪些文件、不要自己抓 HTTP、不要手工改 `data/`；
  - 把「别踩的坑」扩到 15 条（含 `git restore --source` 不可用于同步、
    `fetch` 后才读 `origin/main`、Actions 的 `*/5` 实测 3~5 小时）；
  - 待办清单改为"还开着的口子"（启用 Pages / 压缩新闻滞后 / 归档策略 / 补正文等）。
- README 里「github.io / github.com 在国内均可直连」的旧结论已不成立
  （2026-10-29 实测 HTTPS 被重置），改为标注 SSH-443 推送方式与本机实测结论。
- README 标注 **GitHub Pages 尚未启用**（`has_pages=false`，
  `qweeqw231.github.io/macro-news/` 返回 "Site not found"），
  需在仓库 Settings → Pages 里把 Source 选成 `main` / 根目录。

### 踩坑

- 用 `git restore --source=origin/main --worktree -- data` 只拉数据会留下
  「脏工作区 + untracked 文件」，**反而阻塞下一次快进**；整体 ff 才是干净做法。
- `git fetch origin main` 之后 `origin/main` 会前进，但 `git rev-parse origin/main`
  要在 fetch **之后**再读，否则会误判「本地已是最新」。

## [1.1.0] - 2026-10-29

### 新增

- **组合行情 + 宏观采集链路**（对应《采集规格.md》v1.0）
  - `src/portfolio.mjs`：5 个新增行情 key（`ndx` / `xau` / `sge_au9999` / `usdcny` / `cgb_1y`）
    与 5 个宏观指标（`margin` / `us10y` / `social_financing` / `cpi` / `pmi`）的适配器，
    含规格 §5 的全部校验（价格 > 0、涨跌幅 ±20%、上海金 500~1500、中间价 5.0~9.0、
    `updatedAt` 距今 ≥3 天标 `stale`）。
  - `src/portfolio-collect.mjs`：按 key 合并写 `data/quotes.json`（保留原 17 个 key）、
    按日期追加 `data/macro/daily.json`、读改写 `data/_last-run.json`。
  - `scripts/portfolio-collect-and-push.ps1`：采集 → 提交 → 推送的一条龙封装，
    供 minimax 定时任务调用（全程无 AI 判断）。
  - `采集规格.md`：本次实现所依据的规格书（随代码入库）。

- **minimax 定时任务**
  - `macro-news 组合行情+宏观采集（交易日 16:30）`：周一至周五 16:30（Asia/Shanghai），
    固定对话，模型 `MiniMax-M3.1-Flash`。
  - `macro-news 组合采集失败重试（16:35）`：规格 §1 要求的「失败重试 1 次，间隔 5 分钟」，
    读 `logs/last-portfolio-status.json` 判断是否需要补跑。

### 变更

- `src/collect.mjs` 的写盘改为**按 key 合并**（`quotes.json`）与**读改写**（`_last-run.json`）。
  原先是整份覆盖，会把 16:30 链路写入的 5 个组合行情 key 和运行日志在 5 分钟内抹掉。
- `scripts/portfolio-collect-and-push.ps1` 的同步策略：先与远端合并再采集，
  推送被拒时重新同步后重试一轮；合并冲突时 `data/` 取远端版本。

### 数据源口径（与规格书不一致处，一律以实测为准）

| 项 | 规格书写法 | 实测结论 |
|---|---|---|
| `xau` 昨收 / 开盘 | `[2]` 为开盘 | `[2]` 与现价同值（买一价）；昨收 `[7]`、开盘 `[8]`。照抄会让涨跌幅恒为 0 |
| `usdcny` 备用源 | 东财 `secid=133.USDCNY` | 该 secid 实测 `data:null`；可用的是 `133.USDCNH`（离岸价 CNH），已在 `note` 标注 |
| `usdcny` 主源 | 中国货币网页面（JS 渲染） | 改用站方公开 JSON 接口 `.../data/fx/ccpr.json`，`records` 在顶层，无需解析 DOM |
| `sge_au9999` 合约匹配 | `Au99.99` | 必须**精确等于** `Au99.99`，否则会误匹配递延合约 `iAu99.99` |
| `cgb_1y` 1 年期取值 | — | 数据行第 4 列（表头「1年」）；无「昨收」语义，用上一交易日同口径值反推 |

### 踩坑

- 写盘函数漏建目录：`data/macro/` 首次不存在时 `writeJSONIfChanged` 直接 ENOENT
  （`writeJSON` 有 `mkdir`，`writeJSONIfChanged` 没有）。
- `cgb_1y` 的「上一交易日」不能从「今天往前一天」起算：当天曲线未发布时会回退到前一交易日，
  再往前一天就取回了命中日本身 → `prevClose == price`、涨跌幅恒为 0。
  改为从**实际命中日的前一天**起算。
- `git over HTTPS` 到 `github.com` 在本机被 RST（`api.github.com` 通、TCP 通、TLS 被重置），
  改走 `ssh.github.com:443`，用仓库级 `url.insteadOf` 自动切换，remote URL 不变。

## [1.0.0] - 2026-10-05

### 新增

- 全球宏观资讯自动采集与归档站点（新闻 + 17 个指数行情 + K 线）。
- GitHub Actions 每 5 分钟采集并自动提交，GitHub Pages 部署。
- 浏览器直连东方财富取实时行情与 K 线，接口不可达时回退到本地快照。
