// src/graph-transmissions.mjs
// 3.10.0：热点图谱的传导假设、相关边清单与标的登记表（人工维护，随代码评审）。
//
// 这是图谱**唯一需要人维护**的两份资产之一（另一份是 src/graph-themes.mjs）。
// 改动即触发 src/graph-build.mjs 的 CALC_VERSION 升位（§4.6）。
//
// ⚠ 关于标的 key：设计文档 §3 的表格用的是简写（`cgb1y` / `sge`），
//   但同一份文档要求「key 与 data/quotes.json / data/kline/ 同名」，
//   §0.3 也写明实际链路是 `cgb_1y`（src/portfolio.mjs）与 `sge_au9999`（src/pm-gate.mjs）。
//   这里按**真实数据 key** 登记 —— 归档里的 key 必须能直接对上行情/日线文件，
//   否则前端点开标的时没有可跳转的行情卡。
// 3.14.0：1Y 国债从行情摘牌（quotes 里不再有 cgb_1y），国债节点改用宏观序列
//   data/macro/cn10y.json 的 10Y 国债（10Y 才是降准降息传导的主口径）。

/**
 * 标的登记表（16 个）。
 * series 决定日线取自哪里：
 *   · kline → data/kline/<key>.json 的 bars[{t, c}]
 *   · macro → data/macro/<key>.json 的 bars[{t, v}]（us10y / cn10y 是日频宏观序列，不是行情 K）
 * name 不在这里写死：归档里的 name 取自数据文件自身的 name 字段（口径只有一份）。
 * short 是图上标签（≤5 字），因为它是展示口径、不是数据口径。
 *
 * @type {{key: string, short: string, series: 'kline'|'macro'}[]}
 */
export const INSTRUMENTS = [
  { key: 'xau', short: '伦敦金', series: 'kline' },
  { key: 'xag', short: '白银', series: 'kline' },
  { key: 'brent', short: '原油', series: 'kline' },
  { key: 'btc', short: '比特币', series: 'kline' },
  { key: 'dxy', short: '美元', series: 'kline' },
  { key: 'us10y', short: '美债10Y', series: 'macro' },
  { key: 'usdcny', short: '人民币', series: 'kline' },
  { key: 'cn10y', short: '国债10Y', series: 'macro' },
  { key: 'ndx', short: '纳指', series: 'kline' },
  { key: 'sox', short: '半导体', series: 'kline' },
  { key: 'sh_comp', short: '上证', series: 'kline' },
  { key: 'chinext', short: '创业板', series: 'kline' },
  { key: 'csi300', short: '沪深300', series: 'kline' },
  { key: 'sge_au9999', short: '上海金', series: 'kline' },
  { key: 'etf_159819', short: 'AIETF', series: 'kline' },
  { key: 'etf_560280', short: '机械ETF', series: 'kline' },
];

/** key → 标的登记 */
export const INSTRUMENT_BY_KEY = new Map(INSTRUMENTS.map((x) => [x.key, x]));

/**
 * 传导假设（10 条）：源主题 → 目标标的，expect 为「同向 +1 / 反向 -1」。
 * verdict 由 src/graph-build.mjs 按当日涨跌与 expect 的符号比对得出，
 * 这里**不写**任何结论 —— 假设是人写的，验证是数据算的。
 *
 * @type {{source: string, target: string, expect: 1|-1, label: string}[]}
 */
export const TRANSMISSIONS = [
  { source: 'fed', target: 'xau', expect: -1, label: '加息→金价承压' },
  { source: 'fed', target: 'ndx', expect: -1, label: '加息→成长股承压' },
  { source: 'fed', target: 'btc', expect: -1, label: '加息→风险资产承压' },
  { source: 'cewc', target: 'sh_comp', expect: 1, label: '稳增长→A股' },
  { source: 'cewc', target: 'usdcny', expect: -1, label: '宽松→人民币走强' },
  { source: 'pboc', target: 'cn10y', expect: -1, label: '降准降息→收益率下行' },
  { source: 'tariff', target: 'csi300', expect: 1, label: '休战→出口链' },
  { source: 'geo', target: 'brent', expect: 1, label: '地缘升级→油价' },
  { source: 'ai', target: 'etf_159819', expect: 1, label: 'AI融资担忧→AI链' },
  { source: 'ai', target: 'ndx', expect: 1, label: 'AI担忧→纳指' },
];

/**
 * 相关边清单（14 对，顺序不影响展示）。
 * 相关系数由 src/graph-build.mjs 在 20 / 60 / 250 个重叠交易日上现算，
 * 重叠点不足的窗口写 null、重叠点 < 20 的整对不出边。
 *
 * @type {[string, string][]}
 */
export const CORRELATIONS = [
  ['xau', 'ndx'],
  ['xau', 'us10y'],
  ['btc', 'ndx'],
  ['csi300', 'brent'],
  ['brent', 'us10y'],
  ['sh_comp', 'dxy'],
  ['usdcny', 'dxy'],
  ['xau', 'xag'],
  ['sh_comp', 'csi300'],
  ['ndx', 'sge_au9999'],
  ['usdcny', 'brent'],
  ['xag', 'ndx'],
  ['dxy', 'us10y'],
  ['sh_comp', 'sge_au9999'],
];
