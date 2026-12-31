# 首页（`#view-home`）：默认路由、内容来源与生成时机

> 3.9.0 · 2026-12-12
> 本文件是**唯一口径**：判断「什么时候进首页」「首页上的数字从哪来」「多久更新一次」都以此为准。

---

## 0. 它解决什么问题

本站是单 URL 的 hash 路由站：裸域名 `https://qweeqw231.github.io/macro-news/` 打开后，
HTML 的默认视图是要闻流（搜索框 + 快讯列表）。对**每天都来的人**这是最优的——直接进工作台；
对**第一次打开链接的陌生人**，第一屏是一屏快讯标题，没有「这是什么站、有多少东西、值不值得留下」。

首页只服务后者：**一个纯静态的说明页**，打开即读完，不承担任何日常操作。
日常入口（要闻流 / 行情 / 宏观 / 归档 / 来源）一个都没少，全在导航里。

---

## 1. 默认路由规则（什么条件下进首页）

判定逻辑集中在 `assets/home-route.js` 的 `decide()`（纯函数，`tests/home-route.test.mjs` 覆盖），
页面侧只做「读存储 → 调 `decide()` → 应用结果」。四档优先级，**从上往下第一个命中者生效**：

| # | 条件 | 结果 | 写 `homeSeen` | `reason` |
|---|---|---|---|---|
| 1 | hash 是 `#view-home|feed|market|macro|archive|sources` 之一，或 `#archive` / `#archive/...` | 直接落到该视图 | 否 | `hash` |
| 2 | 本标签页本次会话有上次视图（`sessionStorage['macroNewsUI.v1'].view`）且合法 | 恢复上次视图 | 否 | `session` |
| 3 | 上面都没命中，且本机没看过首页（`localStorage['macroNewsHome.v1'] !== '1'`） | **进首页** | 是 | `first-visit` |
| 4 | 上面都没命中，且已看过首页 | 不介入，保留 HTML 默认（要闻流） | 否 | `default` |

要点：

- **深链永远优先**。带 `#view-*` / `#archive/...` 的链接不会先闪首页——`decide()` 在 hash 命中时
  直接返回该视图，`home` 不在候选里。
- **只对「无 hash 的第一次」生效**。同一个标签页里点回首页再刷新、或第二次打开裸域名，
  都回到要闻流；`homeSeen` 不清除，除非用户自己清 localStorage。
- **存储读不到（隐私模式 / 禁用 Cookie）** 时按「已看过」处理（`homeSeen = true`）：
  宁可回访者少看一次首页，也不把他们的每次打开都锁在说明页上。
- 首页自己写 `#view-home`（`showView` 末尾 `replaceState`），所以**首页是可分享、可刷新的地址**；
  而「无 hash 首次进首页」这条路径不属于第 1 档，因此不会把 `homeSeen` 之外的存储写脏。

### 为什么不会「闪」

`#view-home` 在 HTML 里**恒为 `<section class="view" id="view-home" hidden>`**，
只有首帧内联脚本（`index.html` 里视图区块之后、业务脚本之前的那一段）按 `decide()` 的结果解开。
这段脚本早于首次绘制，因此：

- 深链：`decide()` 不返回 `home` → 首页始终 `hidden` → 不可能画出首页；
- 首访：首页被解开、其余视图被 `hidden`，也不会先画出要闻流的骨架屏。

`assets/app.js` 初始化时复用同一个 `decide()`（HTML 里 `home-route.js` 必须先于 `app.js` 加载），
所以两处判定不会漂移；`home-route.js` 没加载成功时，首帧脚本直接 `return`，页面保持 HTML 默认。

### 五处挂点（新增/删除视图时必须同步改，测试会逐个核对）

| # | 位置 | 3.9.0 的实际内容 |
|---|---|---|
| 1 | `index.html` 首帧内联脚本 | 调 `MacroHomeRoute.decide()`，按 `R.VIEWS` 逐个 toggle `hidden` 与页签 active |
| 2 | 桌面导航 `.tabs` | `<a class="tab" href="#view-home" data-view="home">首页</a>`（要闻流仍保留 `active`，作为无 JS 回退） |
| 3 | 手机底部导航 `.mnav` | `<a class="mnav-item" href="#view-home" data-view="home">首页</a>`（共 6 项） |
| 4 | `assets/app.js` 的 `const VIEWS` | `['home', 'feed', 'market', 'macro', 'archive', 'sources']` |
| 5 | `assets/app.js` 的 `viewFromHash()` / `showView()` | hash 正则含 `home`；`showView('home')` 走通用分支，不做懒加载 |

`tests/home-route.test.mjs` 有一条用例专门数这五处（`data-view="home"` 恰好出现 2 次、
`<section class="view" id="view-home" hidden>` 存在、`R.VIEWS.forEach` 存在、脚本顺序正确）。

---

## 2. 首页七块内容与数据来源

首页**运行时零请求**：不发 `fetch`、不调用 `app.js` 的渲染函数、不依赖 `?v=` 版本串。
下面七块里的所有数字都在部署期由 `scripts/build-home.mjs` 写死进 `index.html`。

| # | 区块 | 内容 | 数据来源 | 是否由脚本生成 |
|---|---|---|---|---|
| 1 | 定位说明 | 一句话定位 + 两个入口按钮（要闻流 / 行情） | 手写文案 | 否 |
| 2 | 四个关键数字 | 本地归档条数与天数、归档前历史条数与天数、周期报告期数、行情标的/宏观卡片数 | `data/index.json`（`total`、`days`）、`data/history/index.json`（`total`、`days`）、`data/periodic/index.json`（`count`）；行情标的与宏观卡片数取自 `scripts/doc-numbers.mjs` 的 `scaleNumbers()`（与 README 标记同一份实现，不在首页脚本里另算） | 是 |
| 3 | 今日早报摘要 | 日期、覆盖区间与条数、`overview` 全文、前 3 条要点、`watch`、跳该新闻日归档 | `data/briefings/<day>.json` + `data/index.json` 的当日 `count` | 是 |
| 4 | 速览（6 行情 + 7 宏观卡） | 6 个固定行情标的（上证 / 恒生 / 纳斯达克100 / 伦敦金 / 布伦特 / 美元指数）的价与涨跌幅；7 张固定宏观卡片（两融 / 10Y 国债 / 10Y 美债 / 社融 / CPI / PMI / 联邦基金利率）的最新值与所属期 | `data/quotes.json`、`data/macro/index.json`、`data/fed/index.json`、`data/pboc/index.json` 的 `latest.t / latest.v / unit`；卡片总数由 `scaleNumbers().macroCards`（22 = 20 指标 + 联邦基金 + 人行政策利率）校验，对不上构建失败 | 是 |
| 5 | 最新一期周期报告 | 最近一期周报 / 月报 / 年报的标题与区间，以及三类各多少期 | `data/periodic/index.json` 的 `reports[]`（读 `type / title / window.from / window.to`） | 是 |
| 6 | 六分栏说明 | 要闻流 / 行情 / 宏观 / 图谱 / 归档 / 来源各一句，链到对应视图 | 手写文案 | 否 |
| 7 | 口径与免责 | 「新闻日 ≠ 自然日」「卡片 N 条 ≠ 0–24 点」「早报窗口 08:00 起」+ 非投资建议 + 仓库链接 | 手写文案（与 `docs/day-boundary.md` 同一口径） | 否 |
| 8 | 快照时间戳 | 「数据快照生成于 …（北京时间）」；超过 6 小时未刷新时由内联脚本加重提示 | 构建时刻（`build-home.mjs` 运行时间） | 是 |

约定：

- 第 4 块的**价格小数位按原始值决定**（原始值有 ≥3 位小数则保留 4 位，否则 2 位）：
  `6.6843` 保 4 位、`105.4` 显示 `105.40`、`3629.1` 显示 `3,629.10`。
  不按市场猜，也不为了列对齐改精度。
- 速览是**固定 6 个标的**（覆盖不同交易时段与资产类别），不是「涨幅榜」，避免首页变成行情看板。
- 两个时间的取值口径（3.9.4 修过）：**行情**取 6 个标的 `updatedAt` 里**完整时间戳**最大者，
  只显示 `HH:MM`；**宏观**取各卡片 `latest.t` 的最大值，不是 `items[0]`。
  不能先把时间截成 `HH:MM` 再比较 —— 跨 0 点后美盘的 `01:xx` 会输给上一个交易日下午的 `16:11`。
- 宏观速览是**固定 7 张**（`HOME_MACRO_KEYS`：日频 → 月频 → 政策利率；两张 10Y 国债相邻，便于直接读中美利差），
  不是「全部 22 张」；宏观页本身仍是 22 张。标签用 `10Y国债` / `10Y美债`，不加市场前缀。
- 宏观是**两个数**：卡片 `macroCards` = 20 个指标 + 联邦基金 + 人行政策利率 = 22；首页速览只取其中 7 张（`7 / 22`）。
  日频序列 `macroIndicators` = `data/macro/index.json` 的条目数 = 20（`data/fed/`、`data/pboc/` 不进 `daily.json`）。
  首页与 README 都从 `scripts/doc-numbers.mjs` 的 `scaleNumbers()` 取，不各算一遍。
- 只读 `data/`，**不写任何数据文件**，尤其不碰 `data/periodic/`。

---

## 3. 生成时机与失败退路

`scripts/build-home.mjs` 只在 `.github/workflows/pages.yml` 的部署作业里跑，
位置在 `build-search.mjs` 之后、打包 artifact 之前：

```yaml
- name: 生成首页数字区（部署期写进 index.html）
  continue-on-error: true
  run: node scripts/build-home.mjs
```

| | `build-search.mjs` | `build-home.mjs` |
|---|---|---|
| 失败后果 | **整次部署失败** | 只打印警告，`exitCode = 0`，部署继续 |
| 理由 | 页面正常但搜索空白，是功能性错误 | 首页是门面不是数据本身；数字旧一天远好过整站发不出去 |
| 写入方式 | 写独立产物文件 | 改 `index.html`，先算完整字符串 → 写 `.tmp` → `renameSync`（不留半截 HTML） |

生成范围被两个标记夹住：`<!-- home:auto:start -->` 与 `<!-- home:auto:end -->`。
标记之外的内容（定位说明、六分栏、口径免责）永远不被脚本改写，所以脚本写坏也只是一块数字变旧。
仓库里提交的是**最近一次生成的快照**，因此即使 workflow 那一行被删掉，首页也仍然有内容。

「失败静默」的兜底：数字区最后一行的**快照时间戳**（第 8 块）就是可见信号 ——
它由 `build-home.mjs` 在每次生成时重写，构建失败时线上会继续显示上一版的旧时间；
超过 6 小时仍未刷新，内联脚本会把这一行改成暖色并前置「⚠ 本页数据已 N 小时未刷新」。
不改 `continue-on-error`：部署照常成功，但读者能一眼看出这份数字不是刚生成的。

本地验证：

```bash
node scripts/build-home.mjs                                   # 重写数字区
node --test "tests/*.test.mjs"                                # 全量测试
```

---

## 4. 分享元数据、robots 与 sitemap

`index.html` 的 `<head>` 里补齐了：

- `link rel="canonical"` → `https://qweeqw231.github.io/macro-news/`
- Open Graph：`og:type/site_name/title/description/url/image/image:width/image:height/locale`
- Twitter：`twitter:card=summary_large_image` + `twitter:title/description/image`
- JSON-LD：只有 `WebSite`，**故意不写 `SearchAction`** —— 站内检索由 JS 渲染在 `#view-feed` 里，
  不是 URL 可寻址的入口，写进去等于给爬虫一个假地址

分享卡片图是 `assets/og.png`（1200×630，3.20.0 起改为品牌深色风格：`#061326→#0C2340` 渐变 + 新版 Logo，配色遵循 `docs/design/VISUAL_DESIGN_SYSTEM.md`），
**不引外链图片**。`og:image` / `og:url` 必须是绝对地址——相对路径在微信 / Slack / X 的抓取器里取不到。

`robots.txt`：全站 `Allow`，并指向 `sitemap.xml`。

`sitemap.xml`：**只有一条 URL**（站点根）。原因不是懒：

> hash 片段（`#view-feed`、`#archive/2026/12/11`）**不会发给服务器**，
> 对爬虫来说全站就是同一个 URL。为每个视图或每个归档日编一条 `<url>` 是造假——
> 那些地址 `<loc>` 无法表达（`#` 在 URL 里属于片段，且 sitemap 协议不支持片段），
> 提交上去只会得到重复内容或抓取错误。

要让归档页被逐个收录，需要的是**每天一个真实的静态 HTML**（构建期把当日归档导出成独立页），
那是另一件事，不在 3.9.0 范围。`build-home.mjs` 每次运行只更新 sitemap 里的 `<lastmod>`，不增删条目。

---

## 5. 测试

`tests/home-route.test.mjs`（13 例）覆盖：

- 无 hash + 无 `homeSeen` → 进首页且写标记；
- 有 `homeSeen` → 不介入（`view: null`）；
- 4 个 `#view-*` 深链与 5 种归档 hash → 直达、不写标记；
- `#view-home` 深链不重复写标记；会话恢复；hash 优先于会话；非法会话值被忽略；
- `#foo` 这类无效 hash 不算深链（回落到首访判定）；
- `decide()` 无参不抛错；`VIEWS` 与 `app.js` 同源；
- 五处挂点齐全；首页区块内**没有** `fetch(` / `MacroApp` / `.json`，且两个 marker 都在。

仓库没有 DOM 测试环境，因此「深链直达不闪」用两条替代证据锁住：
纯函数 `decide()` 在 hash 命中时永不返回 `home` + HTML 里 `#view-home` 恒带 `hidden`。
