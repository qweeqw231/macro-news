# 人行政策利率与存款准备金率（3.18.0）

本文说明 `data/pboc/` 的口径、断点、数据源、手工维护范围与前端展示约定。
改动 `src/pboc-policy.mjs` 里的常量 / 手工步进表时，必须同步改这里；可行性评估见
[`docs/pboc-policy-rates-feasibility.md`](pboc-policy-rates-feasibility.md)。

## 1. 口径

- **当前主操作利率**：公开市场**隔夜逆回购操作利率 1.25%**（2026-11-02 起，每工作日固定利率、数量招标）。
  依据：人行 2026-10-30 公开市场业务公告［2026］第 13 号；2026-12-18 交易公告实测「隔夜 1.25%」。
- **历史主操作利率**：**7 天期逆回购操作利率**，2015-10-27（2.25%）→ 2025-05-08（1.40%）。
  2026-11-02 起改为固定数量、利率招标、多重价位中标，**不再有单一操作利率** ⇒ 序列止于
  2026-11-01，`rates.json` 在 2026-11-02 设 `regime` 断点，不与隔夜段连线。
- **LPR**：1 年期 / 5 年期以上，2019-08-20 新机制起月度报价（东财 `RPTA_WEB_RATE`，必须过滤
  2019-08-20 之前的旧 LPR / 存贷款基准利率日频行）。LPR 是报价利率，不是央行操作利率。
- **法定存款准备金率**：按**大型 / 中小型分档**做主序列（东财 `RPT_ECONOMY_DEPOSIT_RESERVE`，2007 起）。
  定向降准时大型不变、中小型变化，事件里保留 `scope: 'targeted'` 与两档 `tiers`。
  「金融机构加权平均存款准备金率」只在部分公告文本里出现（东财 58 行 REMARK 中 8 行可解析），
  仅存入事件 `weightedAvgAfter` 作注释，不做连续主序列。
- **MLF**：自 2025 年起无统一单一中标利率（多重价位），本层不把它作为主利率，也不生成单值步进。
- **外汇存款准备金率**是另一个工具，不并入人民币法定存准率。
- 所有调整事件都是**双向**的：`delta` 带符号（正 = 上调 / 升准，负 = 下调 / 降准），
  `direction` 由符号推导为 `hike / cut / neutral`；不要再用「降准降息」写死方向。

## 2. 两层数据（`data/pboc/`）

与 `data/fed/` 同构，是独立政策层，**不写入** `data/macro/index.json`、`daily.json`、
`data/macro/events/`（避免破坏既有契约与月度事件语义）。

| 文件 | 内容 |
|---|---|
| `index.json` | 首屏摘要：`main`（当前主口径）、`levels`（6 个工具当前水平）、`counts`、`sources`、`steps`（各源状态）；update 还会写 `checks` / `warnings` |
| `rates.json` | `series[]`（每工具 `steps: [{t,v}]` 步进序列 + `from/to/asOf`）、`breaks[]`（2026-11-02 7 天 → 隔夜口径切换） |
| `events.json` | 全量调整事件（当前 97 条：RRR 58 / LPR 23 / OMO 16），按生效日升序 |

事件字段：`id / type / instrument / panel / tenor / announceDate / effectiveDate / direction /
delta / from / to / unit / scope / tiers / weightedAvgAfter / source / sourceUrl / pbocUrl /
title / note`。

- 台阶按 **`effectiveDate`（生效日）** 切换；`announceDate` 只用于展示与审计。
- `type` ∈ `rrr` / `omo_rate` / `lpr`（MLF、外汇存准率预留 type 但本轮不生成）。
- `scope` ∈ `broad` / `targeted` / `regime`。
- OMO 事件 `sourceUrl` 均为人行 `www.pbc.gov.cn` 链接；RRR / LPR 的 `sourceUrl` 为东财数据页，
  `pbocUrl` 为人行对应栏目链接。

## 3. 数据源与手工维护

| 数据 | 主源 | 历史 | 更新 |
|---|---|---|---|
| RRR（大型/中小型） | 东财 `RPT_ECONOMY_DEPOSIT_RESERVE` | 2007-01-15 → 2025-05-15，58 条（28 升 / 27 降 / 3 定向） | 日常 `update-pboc.mjs` 全量重取；失败沿用旧段 |
| LPR 1Y/5Y | 东财 `RPTA_WEB_RATE` | 2019-08-20 → 最新（月度，88 期） | 同上 |
| 隔夜逆回购当前水平 | 人行「公开市场业务交易公告」列表 + 详情 | 2026-11-02 起（1.25%） | `update-pboc.mjs` 取最新一笔含「隔夜」的交易公告更新 `asOf` / `sourceUrl`；若利率 ≠ 1.25% 只告警，需人工复核 |
| 7 天逆回购历史步进 | `src/pboc-policy.mjs` 的 `OMO_7D_CHANGES`（**人工维护**） | 2015-10-27 → 2025-05-08，15 条 | 改表后跑 `node scripts/backfill-pboc.mjs`；逐条带人行公告链接（2015-10-27 与 2017-02-03 的当期独立公告已不在人行现列表，链接至人行公告栏目并在 `note` 说明） |
| 2026-11-02 机制调整 | `OMO_REGIME_EVENT` | 2026-10-30 公告、11-02 生效 | 人工维护；`update-pboc.mjs` 若发现人行新公告含利率调整关键词会告警提示复核 |

说明：

- 人行列表页只有最近 20/16 条且无分页，不能靠它回补 7 天历史；`update-pboc.mjs` 只做增量校验与告警，**不自动改历史**。
- 失败降级：东财 RRR / LPR 某一路失败时，`buildPbocBundle()` 沿用旧 `events.json` / `rates.json` 对应段，仍重建 OMO 段；`index.steps` 标记 `stale`。
- 幂等：`update-pboc.mjs` 以「去掉 `generatedAt` 后的 JSON」比较，内容无变化不写盘。
- 工作流：`.github/workflows/pboc.yml` 每日两次（UTC `01:40` = 北京 09:40；UTC `09:35` = 北京 17:35），避开其他 workflow 的分钟点；推 `data/pboc`。

## 4. 前端

- `#view-macro` 的「政策利率」段并列两张卡：美国「联邦基金利率」与人行「人行政策利率」；段头有 `.policy-caveat` 明示口径/期限不同、**不构成可直接比较的利差**。
- 人行卡：大数值 = 隔夜逆回购操作利率（1.25%，所属日 2026-12-18）；副行 = LPR 1Y/5Y 与存准率大型/中小型；徽章「不定期」。
- 详情抽屉 `#pbocModal`（深链 `#view-macro/pboc`）分两块图：
  1. **政策利率**：隔夜逆回购（2026-11-02 起，1.25%）、7 天逆回购（至 2026-11-01，虚线表示已终止/无单一利率）、LPR 1Y/5Y；
  2. **存款准备金率**：大型 / 中小型两条台阶线。
- 图表 `assets/pboc-chart.js`：时间线性横轴、步进绘制、断点竖线、事件标记（下调▼ / 上调▲ / 机制调整◆）、hover 卡片（公告日/生效日/方向/幅度/分档/加权平均/来源链接）、可见区间事件列表与双向高亮；两图共享时间边界与区间切换（1年/3年/5年/全部）。
- 口径文案：中国当前主口径是隔夜逆回购；7 天 1.40% 为最后单一利率，不再作为当前值；不显示中美政策利差。

## 5. 测试

- `tests/pboc-policy.test.mjs`：RRR/LPR/OMO 解析、双向/定向/分档、过滤旧 LPR 口径、手工表连续性与人行链接、步进投影与断点、降级沿用、质量门、人行 HTML 解析、落盘产物一致性、路由与页面接线。
- `tests/doc-numbers.test.mjs`：宏观卡片数 = 20 指标 + 联邦基金 + 人行政策利率 = 22。
- 资产缓存串：`node scripts/asset-version-guard.mjs --write` 更新 `assets-version.lock.json`。
