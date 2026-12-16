# 宏观视图按专题分组（3.15.1）

> 2026-12-16。3.15.0 把宏观指标从 12 项扩到 20 项后，页面只剩两个国债专区，
> 其余 12 张卡平铺在一个 `macro-grid` 里：中美混排、物价/就业/景气/信用混排，
> 扫读时没有路径。本设计只解决「怎么分组 + 不同视口怎么排」，不改取数、不改 `daily.json`。

## 1. 现状与问题

`assets/app.js` 的 `renderMacroList()` 原先只做一件事：

1. 用 `MACRO_CURVE_RE = /^(cn|us)\d+y$/` 把 8 个国债收益率拆成两个专区；
2. 其余 12 项全部塞进一个 `.macro-grid`。

于是页面顺序是：

```
联邦基金利率（独立卡）
两融余额 / 社融增量 / CPI同比 / 制造业PMI / 中国PPI同比 /
城镇调查失业率 / 美国CPI同比 / 美国PPI同比 / 美国ISM制造业PMI /
美国新增非农 / 美国失业率 / 美国ADP就业
中国国债收益率（1Y/5Y/10Y/30Y）
美国国债收益率（2Y/5Y/10Y/30Y）
```

具体问题：

- **国家混排**：`CPI同比`（中国）与 `美国CPI同比` 相邻；`制造业PMI`（中国）与
  `美国ISM制造业PMI` 相邻，但卡面没有统一的国家标识。
- **主题混排**：物价、就业、景气、信用/流动性交错，12 张卡权重相同。
- **频率混排**：日频（两融）和月频（CPI/PMI/非农）穿插，更新节奏不同却放在同一网格。
- **扩展性差**：3.15.0 新增的 8 项全部落进平铺网格；下次再加指标还会继续堆。

外部参照（2026-12-16 检索）：

- Trading Economics 的指标分类是 `GDP / Labour / Prices / Money / Trade / Government`
  等主题组，国家页内按主题分段；
- Macro Globe 的宏观面板用 `Main Indicator / Prices / Growth / Labour` 分页；
- Kriterion 的美国宏观面板分成 `inflation / jobs / growth / Fed and curve / credit and stress / liquidity`
  等区域。

结论：20 个指标不该继续平铺，应该先按主题分段；国家用轻量标识，不另起一层大导航。

## 2. 采用的信息架构（主题优先）

```
政策利率        联邦基金利率（现有独立长历史卡，含 FOMC / SEP）

物价            中国 CPI / 中国 PPI / 美国 CPI / 美国 PPI
就业            中国城镇调查失业率 / 美国非农 / 美国失业率 / 美国 ADP
景气            中国制造业 PMI / 美国 ISM

信用与流动性    中国社融增量 / 中国两融余额

中国国债收益率  1Y / 5Y / 10Y / 30Y
美国国债收益率  2Y / 5Y / 10Y / 30Y
```

- 4 个主题段（2~4 张卡）+ 既有中美国债专区；利率另有一张政策利率卡；
- 中美同类指标相邻，便于横向比较；
- 卡片补一个 `中` / `美` 标识；国债与政策利率专区标题已写明国家/品种，不重复；
- 与「剩下的宏观指标按专题组织」的原话最贴合。

### 被否掉的方案

**国家优先**：`中国（国债/物价/就业与景气/信用）` + `美国（国债/物价/就业/景气）`。
与两个国债专区的国家口径一致，但中美同类指标被拆到两块，横向比较变弱，页面还要多一层国家大标题。

**主题 + 国家两栏**：每个主题内分中国/美国两列。比较最直观，但就业段是中国 1 张、美国 3 张，
两栏高度严重不齐；移动端还要再退化成单列，复杂度高于收益。

## 3. 数据模型

### 3.1 新增 `section` 字段

`src/macro-series.mjs` 的 `MACRO_SERIES` 每项增加：

```js
section: 'prices' | 'labour' | 'business' | 'credit' | 'rates'
```

- `prices`：`cpi`、`cn_ppi`、`us_cpi`、`us_ppi`
- `labour`：`cn_unemployment`、`us_nfp`、`us_unemployment`、`us_adp`
- `business`：`pmi`、`us_ism`
- `credit`：`margin`、`social_financing`
- `rates`：中债四档、美债四档（前端仍按 key 形态拆中国/美国）

`buildMacroIndex()` 把 `section` 写进 `data/macro/index.json` 的 item；
`daily.json` 的 item 契约不变（不加字段），`data/macro/<key>.json` 也不加。

### 3.2 为什么不用前端写死 key 名单

3.14.0 的国债专区刻意用 key 形态（`/^(cn|us)\d+y$/`）而不是第二份名单。
主题分组没法从 key 推出来，所以把「主题」放到唯一的元数据源 `MACRO_SERIES`，
由生成器写进 `index.json`。前端只读 `item.section`，不再维护第二份 key 列表。
新增指标时只改 `MACRO_SERIES` 一处。

### 3.3 国家标识

复用已有的 `topic: 'cn' | 'us'`。主题段里的卡片显示一个很小的 `中` / `美` 标签；
国债专区标题已经写了国家，不再重复显示。

### 3.4 兼容旧索引

`renderMacroList()` 对 `item.section` 缺失或未知的卡片统一放进末尾「其他」段，
不丢卡；旧 `index.json` 在 10 分钟缓存内仍可正常展示。新索引生成后「其他」自动消失。

## 4. 前端布局

### 4.1 桌面（> 820px）

- 主题段两列并排：`.macro-sections` 两列，每个主题内部再两列卡片；
  物价 / 就业各 2×2，景气 / 信用与流动性各 1×2，四段高度自然对齐。
- 国债专区整行铺开，四档同屏（原来 3+1 的孤儿卡消失）。
- 政策利率卡仍是通栏，但加一个「政策利率」段头，避免它在页面顶部像孤立卡片。

### 4.2 平板（641–820px）

- 主题段改为单列（两列专题各只剩 ~180px，名称会被挤换行）。
- 主题卡片保持两列；国债 2 档/行。

### 4.3 手机（≤ 480px）

- 主题卡片单列（375 宽下两列只剩 ~155px，名称与来源会挤）。
- 国债卡片较短，仍保持 2 档/行，减少滚动。
- 卡片内边距、数值字号、段间距同步收紧；「多期限同屏」按钮保证 36px 可点高度。

### 4.4 代码落点

`assets/app.js`：

- 新增 `MACRO_SECTIONS`（顺序即页面顺序）：`prices 物价`、`labour 就业`、`business 景气`、`credit 信用与流动性`。
- `renderMacroList()` 先按 `section` 分桶：
  - `prices/labour/business/credit` → 装进 `.macro-sections`；
  - `rates` → 继续按 `topic` 分成中国/美国两个国债专区，保留「多期限同屏」；
  - `section` 缺失或未知 → 落到末尾「其他」段。
- `macroSection()` 生成段头（标题 + `N 项` / `N 档`），国债专区保留原 id
  `macroTopic-cn|us`，深链 `#view-macro/cn|us` 仍可直接滚到这里。
- `macroCard(item, { region })`：主题段显示 `中` / `美`；国债专区不显示。

`assets/style.css`：

- `.macro-sections`：桌面两列主题段；
- `.macro-sections .macro-grid`：主题内两列卡片；
- `.macro-topic[data-topic] .macro-grid`：国债桌面四档；
- `.mc-region`：`中` / `美` 小标签；
- 820px / 480px 两个断点按 §4.2 / §4.3 收窄。

`index.html`：

- 副标题改为「20 项指标 · 物价 / 就业 / 景气 / 信用与流动性 / 中美国债」+ 更新时点；
- 联邦基金卡外包一层 `.macro-topic-fed` 段头，文案为「政策利率 / 联邦基金 · FOMC」。

## 5. 测试与验收

- `MACRO_SERIES` 20 项全部有合法 `section`；计数固定为
  `prices=4 / labour=4 / business=2 / credit=2 / rates=8`。
- `buildMacroIndex()` 的 item 带 `section`；`data/macro/index.json` 与之一致。
- 静态契约：`assets/app.js` 有 `MACRO_SECTIONS`、按 `item.section` 分桶、
  `.macro-sections` 包装、`macroCard(..., { region: true })`；`assets/style.css` 有
  `.mc-region`、桌面四档国债、820px / 480px 两个断点。
- 浏览器 / CDP 实测 **320 / 390 / 430 / 768 / 1024**：
  - 320/390/430：主题卡片单列、国债 2 列、无横向溢出；
  - 768：主题段单列、主题卡片 2 列、国债 2 列；
  - 1024：主题段 2 列、段内卡片 2 列、国债 4 列。
- 点开 CPI / 非农 / 社融 / 国债图表正常；深链 `#view-macro/cn|us` 仍能定位。
- `node --test "tests/*.test.mjs"` 全绿；`node scripts/doc-numbers.mjs --check` 通过。

## 6. 非目标

- 不改取数、采集时序、`daily.json` schema；
- 不做国家筛选、指标对比叠加、拖拽排序；
- 不改首页速览的 7 张固定卡片；
- 不新增 `#view-macro/<section>` 深链（现有 `cn/us/fed` 保持不变）。
