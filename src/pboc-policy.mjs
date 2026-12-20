// src/pboc-policy.mjs
// 中国人民银行政策利率与存款准备金率（独立政策层，不并入 MACRO_SERIES）：
//   · 水平步进序列：隔夜逆回购、7 天期逆回购、1Y/5Y LPR、大型/中小型法定存款准备金率
//   · 调整事件：公告日 / 生效日 / 方向 / 幅度 / 工具·期限 / 分档 / 定向·全面 / 来源链接
//
// 口径（详见 docs/pboc-policy-rates.md）：
//   · 2026-11-02 起人行每工作日开展隔夜逆回购（当前 1.25%），7 天期改为固定数量、
//     利率招标、多重价位中标，不再有单一操作利率 ⇒ 7 天期序列止于 2026-11-01，断点不连线；
//   · 7 天期 2024-07 以前的步进变更人行页面已无分页，只能人工维护（OMO_7D_CHANGES），
//     每条必须带人行公告链接（个别当期公告已不在现栏目保留的，链接到人行公告栏目并在 note 说明）；
//   · 法定存款准备金率用大型 / 中小型分档做主序列；加权平均只在公告文本里出现，仅作事件注释；
//   · MLF 已无统一中标利率，本层不把它作为主利率，也不生成单值步进。
//
// 纯函数在本文件（单测直接 import）；网络抓取与写盘在 scripts/backfill-pboc.mjs / update-pboc.mjs。

export const PBOC_BREAK_DATE = '2026-11-02';
export const OMO_OVERNIGHT_RATE = 1.25;
export const LPR_START_DATE = '2019-08-20';

export const PBOC_URLS = {
  rrr: 'https://data.eastmoney.com/cjsj/ckzbj.html',
  rrrPboc: 'https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125434/125798/index.html',
  lpr: 'https://data.eastmoney.com/cjsj/globalRateLPR.html',
  lprPboc: 'https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125440/3876551/index.html',
  omoColumn: 'https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125431/125475/index.html',
  omoBusinessColumn: 'https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125431/125469/index.html',
};

// 最新一笔隔夜逆回购交易公告（2026-12-18，隔夜 1.25%）。update 脚本会用最新列表页覆盖 asOf / sourceUrl。
export const LATEST_OVERNIGHT = {
  t: '2026-12-18',
  v: OMO_OVERNIGHT_RATE,
  sourceUrl: 'https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125431/125475/2026121808511469362/index.html',
};

const OMO_PBC = (path) => `https://www.pbc.gov.cn/zhengcehuobisi/125207/125213/125431/${path}/index.html`;
const OMO_TXN = (id) => OMO_PBC(`125475/${id}`);
const OMO_ANN = (id) => OMO_PBC(`125469/${id}`);

// 7 天期逆回购操作利率的历史调整（人工维护；步进按生效日切换）。
// 数据来源：人行公开市场业务交易公告 / 公开市场业务公告；2015-10-27 与 2017-02-03 两条的当期
// 独立公告已不在人行现列表保留，sourceUrl 指向人行「公开市场业务交易公告」栏目（值经公开报道核对）。
export const OMO_7D_CHANGES = [
  {
    announceDate: '2015-10-27', effectiveDate: '2015-10-27', from: 2.35, to: 2.25,
    sourceUrl: PBOC_URLS.omoColumn,
    title: '7天期逆回购操作利率 2.35%→2.25%',
    note: '当期独立公告已不在人行现列表保留，链接至人行公开市场业务交易公告栏目',
  },
  {
    announceDate: '2017-02-03', effectiveDate: '2017-02-03', from: 2.25, to: 2.35,
    sourceUrl: PBOC_URLS.omoColumn,
    title: '7天期逆回购操作利率 2.25%→2.35%',
    note: '当期独立公告已不在人行现列表保留，链接至人行公开市场业务交易公告栏目',
  },
  {
    announceDate: '2017-03-16', effectiveDate: '2017-03-16', from: 2.35, to: 2.45,
    sourceUrl: OMO_TXN('3273705'), title: '7天期逆回购操作利率 2.35%→2.45%',
  },
  {
    announceDate: '2017-12-14', effectiveDate: '2017-12-14', from: 2.45, to: 2.50,
    sourceUrl: OMO_TXN('3440262'), title: '7天期逆回购操作利率 2.45%→2.50%',
  },
  {
    announceDate: '2018-03-22', effectiveDate: '2018-03-22', from: 2.50, to: 2.55,
    sourceUrl: OMO_TXN('3503766'), title: '7天期逆回购操作利率 2.50%→2.55%',
  },
  {
    announceDate: '2019-11-18', effectiveDate: '2019-11-18', from: 2.55, to: 2.50,
    sourceUrl: OMO_TXN('3922300'), title: '7天期逆回购操作利率 2.55%→2.50%',
  },
  {
    announceDate: '2020-02-03', effectiveDate: '2020-02-03', from: 2.50, to: 2.40,
    sourceUrl: OMO_TXN('3966231'), title: '7天期逆回购操作利率 2.50%→2.40%',
  },
  {
    announceDate: '2020-03-30', effectiveDate: '2020-03-30', from: 2.40, to: 2.20,
    sourceUrl: OMO_TXN('3997424'), title: '7天期逆回购操作利率 2.40%→2.20%',
  },
  {
    announceDate: '2022-01-17', effectiveDate: '2022-01-17', from: 2.20, to: 2.10,
    sourceUrl: OMO_TXN('4448049'), title: '7天期逆回购操作利率 2.20%→2.10%',
  },
  {
    announceDate: '2022-08-15', effectiveDate: '2022-08-15', from: 2.10, to: 2.00,
    sourceUrl: OMO_TXN('4630885'), title: '7天期逆回购操作利率 2.10%→2.00%',
  },
  {
    announceDate: '2023-06-13', effectiveDate: '2023-06-13', from: 2.00, to: 1.90,
    sourceUrl: OMO_TXN('4953019'), title: '7天期逆回购操作利率 2.00%→1.90%',
  },
  {
    announceDate: '2023-08-15', effectiveDate: '2023-08-15', from: 1.90, to: 1.80,
    sourceUrl: OMO_TXN('5023979'), title: '7天期逆回购操作利率 1.90%→1.80%',
  },
  {
    announceDate: '2024-07-22', effectiveDate: '2024-07-22', from: 1.80, to: 1.70,
    sourceUrl: OMO_ANN('5409998'),
    title: '7天期逆回购操作利率 1.80%→1.70%',
    note: '同时调整为固定利率、数量招标',
  },
  {
    announceDate: '2024-09-27', effectiveDate: '2024-09-27', from: 1.70, to: 1.50,
    sourceUrl: OMO_ANN('5468922'), title: '7天期逆回购操作利率 1.70%→1.50%',
  },
  {
    announceDate: '2025-05-07', effectiveDate: '2025-05-08', from: 1.50, to: 1.40,
    sourceUrl: OMO_ANN('5699842'), title: '7天期逆回购操作利率 1.50%→1.40%',
  },
];

export const OMO_REGIME_EVENT = {
  id: 'omo-regime-2026-11-02',
  announceDate: '2026-10-30',
  effectiveDate: PBOC_BREAK_DATE,
  to: OMO_OVERNIGHT_RATE,
  sourceUrl: OMO_ANN('2026103016375865177'),
  title: '公开市场操作机制调整：2026-11-02 起每日开展隔夜逆回购（1.25%），7天期改为多重价位中标',
  note: '7天期改为固定数量、利率招标、多重价位中标，主要在税期、月末等时点开展；不再有统一单一操作利率',
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const round = (v, d = 3) => Math.round(Number(v) * 10 ** d) / 10 ** d;
const numOrNull = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/[,%％\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const toDate = (v) => {
  const m = String(v == null ? '' : v).match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
};
const signOf = (d) => (d > 0 ? 'hike' : (d < 0 ? 'cut' : 'neutral'));
const cleanText = (s) => String(s == null ? '' : s).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** 从存款准备金率公告文本里提取「加权平均存款准备金率约为 X%」（没有就返回 null） */
export function parseWeightedAvg(remark) {
  const m = /加权平均存款准备金率(?:约为)?\s*([0-9]+(?:\.[0-9]+)?)\s*%/.exec(String(remark || ''));
  return m ? Number(m[1]) : null;
}

function rrrTitle(remark, direction, scope, delta, smallDelta) {
  const text = cleanText(remark);
  const m = /(下调|上调)[^。；]{0,80}?存款准备金率\s*([0-9]+(?:\.[0-9]+)?)\s*个百分点/.exec(text);
  if (m) return `${m[1]}金融机构存款准备金率${m[2]}个百分点`;
  if (scope === 'targeted') {
    const d = Math.abs(smallDelta || 0);
    return `定向调整存款准备金率（中小型 ${direction === 'hike' ? '上调' : '下调'}${d}个百分点）`;
  }
  const d = Math.abs(delta || 0);
  return `${direction === 'hike' ? '上调' : '下调'}金融机构存款准备金率${d}个百分点`;
}

/**
 * 东财 RPT_ECONOMY_DEPOSIT_RESERVE 行情 → RRR 事件 + 大型/中小型步进序列。
 * 行字段：REPORT_DATE / TRADE_DATE_NEW（或 TRADE_DATE）/ INTEREST_RATE_BB,BA,SB,SA /
 *         CHANGE_RATE_B,S / REMARK。
 */
export function buildRrrData(rows) {
  const list = Array.isArray(rows) ? rows.slice() : [];
  const events = [];
  const usedIds = new Map();
  for (const r of list) {
    if (!r) continue;
    const announceDate = toDate(r.REPORT_DATE || r.PUBLISH_DATE);
    const effectiveDate = toDate(r.TRADE_DATE_NEW || r.TRADE_DATE);
    const largeFrom = numOrNull(r.INTEREST_RATE_BB);
    const largeTo = numOrNull(r.INTEREST_RATE_BA);
    const smallFrom = numOrNull(r.INTEREST_RATE_SB);
    const smallTo = numOrNull(r.INTEREST_RATE_SA);
    if (!announceDate || !effectiveDate || (largeTo === null && smallTo === null)) continue;

    let largeDelta = numOrNull(r.CHANGE_RATE_B);
    let smallDelta = numOrNull(r.CHANGE_RATE_S);
    if (largeDelta === null && largeFrom !== null && largeTo !== null) largeDelta = round(largeTo - largeFrom);
    if (smallDelta === null && smallFrom !== null && smallTo !== null) smallDelta = round(smallTo - smallFrom);
    largeDelta = largeDelta === null ? 0 : round(largeDelta);
    smallDelta = smallDelta === null ? 0 : round(smallDelta);

    const broad = Math.abs(largeDelta) > 1e-9;
    const targeted = !broad && Math.abs(smallDelta) > 1e-9;
    if (!broad && !targeted) continue;
    const delta = broad ? largeDelta : smallDelta;
    const from = broad ? largeFrom : smallFrom;
    const to = broad ? largeTo : smallTo;
    const direction = signOf(delta);
    const scope = broad ? 'broad' : 'targeted';
    const remark = cleanText(r.REMARK);
    let baseId = `rrr-${effectiveDate}`;
    const seen = usedIds.get(baseId) || 0;
    usedIds.set(baseId, seen + 1);
    if (seen) baseId += `-${seen + 1}`;
    events.push({
      id: baseId,
      type: 'rrr',
      instrument: 'rrr_cn',
      panel: 'rrr',
      tenor: null,
      announceDate,
      effectiveDate,
      direction,
      delta,
      from: from === null ? null : round(from),
      to: to === null ? null : round(to),
      unit: 'pp',
      scope,
      tiers: {
        large: { from: largeFrom, to: largeTo, delta: largeDelta },
        small: { from: smallFrom, to: smallTo, delta: smallDelta },
      },
      weightedAvgAfter: parseWeightedAvg(remark),
      source: 'eastmoney',
      sourceUrl: PBOC_URLS.rrr,
      pbocUrl: PBOC_URLS.rrrPboc,
      title: rrrTitle(remark, direction, scope, delta, smallDelta),
      note: remark.slice(0, 600),
    });
  }
  events.sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.id.localeCompare(b.id));

  const stepsFor = (tier) => {
    const out = [];
    let last = null;
    for (const ev of events) {
      const t = ev.tiers[tier];
      if (!t || Math.abs(Number(t.delta) || 0) < 1e-9) continue;
      const v = t.to;
      if (v === null || v === undefined || !Number.isFinite(Number(v))) continue;
      const vv = round(v);
      if (last !== null && Math.abs(vv - last) < 1e-9) continue;
      out.push({ t: ev.effectiveDate, v: vv });
      last = vv;
    }
    return out;
  };
  const largeSteps = stepsFor('large');
  const smallSteps = stepsFor('small');
  const mk = (id, label, tier, steps) => ({
    id,
    label,
    panel: 'rrr',
    kind: 'rrr',
    tier,
    formation: 'ratio',
    unit: '%',
    freq: 'step',
    from: steps.length ? steps[0].t : null,
    to: null,
    asOf: steps.length ? steps[steps.length - 1].t : null,
    steps,
    breaks: [],
    source: '东方财富（RPT_ECONOMY_DEPOSIT_RESERVE）',
  });
  return {
    events,
    series: [
      mk('rrr_large', '法定存款准备金率（大型）', 'large', largeSteps),
      mk('rrr_small', '法定存款准备金率（中小型）', 'small', smallSteps),
    ],
  };
}

/**
 * 东财 RPTA_WEB_RATE → LPR 1Y/5Y 步进序列 + 变化事件。
 * ⚠ 必须过滤 2019-08-20 之前：表里混有旧 LPR / 存贷款基准利率（2013~2019-07 还是日频）。
 */
export function buildLprData(rows, startDate = LPR_START_DATE) {
  const byDate = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r) continue;
    const t = toDate(r.TRADE_DATE);
    if (!t || t < startDate) continue;
    const lpr1y = numOrNull(r.LPR1Y);
    const lpr5y = numOrNull(r.LPR5Y);
    if (lpr1y === null && lpr5y === null) continue;
    const prev = byDate.get(t) || { t, lpr1y: null, lpr5y: null };
    if (lpr1y !== null) prev.lpr1y = lpr1y;
    if (lpr5y !== null) prev.lpr5y = lpr5y;
    byDate.set(t, prev);
  }
  const obs = [...byDate.values()].sort((a, b) => a.t.localeCompare(b.t));
  const specs = [
    { id: 'lpr_1y', label: '1年期LPR', field: 'lpr1y', tenor: '1Y', name: '1年期LPR' },
    { id: 'lpr_5y', label: '5年期以上LPR', field: 'lpr5y', tenor: '5Y', name: '5年期以上LPR' },
  ];
  const series = [];
  const events = [];
  for (const sp of specs) {
    const steps = [];
    let prev = null;
    let lastDate = null;
    for (const row of obs) {
      const v = row[sp.field];
      if (v === null) continue;
      lastDate = row.t;
      if (prev === null) {
        steps.push({ t: row.t, v: round(v) });
        prev = v;
        continue;
      }
      if (Math.abs(v - prev) < 1e-9) continue;
      const from = round(prev);
      const to = round(v);
      const delta = round(to - from);
      steps.push({ t: row.t, v: to });
      events.push({
        id: `lpr-${sp.tenor.toLowerCase()}-${row.t}`,
        type: 'lpr',
        instrument: sp.id,
        panel: 'policy',
        tenor: sp.tenor,
        announceDate: row.t,
        effectiveDate: row.t,
        direction: signOf(delta),
        delta,
        from,
        to,
        unit: 'pp',
        scope: 'broad',
        tiers: null,
        weightedAvgAfter: null,
        source: 'eastmoney',
        sourceUrl: PBOC_URLS.lpr,
        pbocUrl: PBOC_URLS.lprPboc,
        title: `${sp.name} ${from}%→${to}%`,
        note: 'LPR 月度报价，无另行公告日（报价日即生效日）',
      });
      prev = v;
    }
    series.push({
      id: sp.id,
      label: sp.label,
      panel: 'policy',
      kind: 'lpr',
      tenor: sp.tenor,
      formation: 'quote',
      unit: '%',
      freq: 'M',
      from: steps.length ? steps[0].t : null,
      to: null,
      asOf: lastDate,
      steps,
      breaks: [],
      source: '东方财富（RPTA_WEB_RATE，2019-08-20 起）',
    });
  }
  events.sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.id.localeCompare(b.id));
  return { events, series };
}

function omoEvent(change) {
  const delta = round(change.to - change.from);
  const direction = signOf(delta);
  return {
    id: `omo-7d-${change.effectiveDate}`,
    type: 'omo_rate',
    instrument: 'omo_7d',
    panel: 'policy',
    tenor: '7D',
    announceDate: change.announceDate,
    effectiveDate: change.effectiveDate,
    direction,
    delta,
    from: round(change.from),
    to: round(change.to),
    unit: 'pp',
    scope: 'broad',
    tiers: null,
    weightedAvgAfter: null,
    source: 'pboc+manual',
    sourceUrl: change.sourceUrl,
    pbocUrl: change.sourceUrl,
    title: change.title || `7天期逆回购操作利率 ${change.from}%→${change.to}%`,
    note: change.note || '',
  };
}

/** OMO：7 天历史步进（人工维护）+ 2026-11-02 隔夜主操作利率与口径断点 */
export function buildOmoData(observation = LATEST_OVERNIGHT) {
  const sevenSteps = OMO_7D_CHANGES.map((c) => ({ t: c.effectiveDate, v: round(c.to) }));
  const events = OMO_7D_CHANGES.map(omoEvent);
  events.push({
    id: OMO_REGIME_EVENT.id,
    type: 'omo_rate',
    instrument: 'omo_overnight',
    panel: 'policy',
    tenor: 'O/N',
    announceDate: OMO_REGIME_EVENT.announceDate,
    effectiveDate: OMO_REGIME_EVENT.effectiveDate,
    direction: 'neutral',
    delta: null,
    from: null,
    to: OMO_REGIME_EVENT.to,
    unit: 'pp',
    scope: 'regime',
    tiers: null,
    weightedAvgAfter: null,
    source: 'pboc',
    sourceUrl: OMO_REGIME_EVENT.sourceUrl,
    pbocUrl: OMO_REGIME_EVENT.sourceUrl,
    title: OMO_REGIME_EVENT.title,
    note: OMO_REGIME_EVENT.note,
  });
  events.sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.id.localeCompare(b.id));

  const obs = observation && DATE_RE.test(String(observation.t || ''))
    ? observation
    : LATEST_OVERNIGHT;
  const overnight = {
    id: 'omo_overnight',
    label: '隔夜逆回购操作利率',
    panel: 'policy',
    kind: 'omo',
    tenor: 'O/N',
    formation: 'administered',
    unit: '%',
    freq: 'step',
    from: PBOC_BREAK_DATE,
    to: null,
    asOf: obs.t,
    sourceUrl: obs.sourceUrl || LATEST_OVERNIGHT.sourceUrl,
    steps: [{ t: PBOC_BREAK_DATE, v: OMO_OVERNIGHT_RATE }],
    breaks: [],
    source: '中国人民银行（公开市场业务交易公告）',
  };
  const seven = {
    id: 'omo_7d',
    label: '7天期逆回购操作利率',
    panel: 'policy',
    kind: 'omo',
    tenor: '7D',
    formation: 'administered',
    unit: '%',
    freq: 'step',
    from: sevenSteps.length ? sevenSteps[0].t : null,
    to: '2026-11-01',
    asOf: sevenSteps.length ? sevenSteps[sevenSteps.length - 1].t : null,
    steps: sevenSteps,
    breaks: [{
      t: PBOC_BREAK_DATE,
      kind: 'regime',
      label: '7天期改为多重价位中标（无单一操作利率）',
      note: '2026-11-02 起 7 天期主要在税期、月末等时点开展，不再有统一单一操作利率',
      closed: false,
      active: true,
    }],
    source: '中国人民银行（公开市场业务交易公告/公告，人工整理步进）',
  };
  return { events, series: [overnight, seven] };
}

function uniqueSortedEvents(events) {
  const seen = new Set();
  const out = [];
  for (const ev of [...events].sort((a, b) => (
    a.effectiveDate.localeCompare(b.effectiveDate) || a.id.localeCompare(b.id)
  ))) {
    if (!ev || !ev.id || seen.has(ev.id)) continue;
    seen.add(ev.id);
    out.push(ev);
  }
  return out;
}

function levelOf(series, extra = {}) {
  const steps = series.steps || [];
  const last = steps.length ? steps[steps.length - 1] : null;
  return {
    instrument: series.id,
    label: series.label,
    value: last ? last.v : null,
    unit: series.unit || '%',
    since: last ? last.t : null,
    asOf: series.asOf || (last ? last.t : null),
    panel: series.panel,
    kind: series.kind,
    formation: series.formation || '',
    ...extra,
  };
}

/**
 * 三份产物：index.json / rates.json / events.json。
 * @param {{rrrRows?:Array, lprRows?:Array, observation?:object, generatedAt?:string, old?:object}} opts
 */
export function buildPbocBundle(opts = {}) {
  const generatedAt = opts.generatedAt || new Date().toISOString();
  const old = opts.old || null;
  const rrr = Array.isArray(opts.rrrRows)
    ? buildRrrData(opts.rrrRows)
    : { events: [], series: [] };
  const lpr = Array.isArray(opts.lprRows)
    ? buildLprData(opts.lprRows)
    : { events: [], series: [] };
  const omo = buildOmoData(opts.observation);

  // 失败降级：东财某一路失败时沿用旧文件里的同名段（不写半份）
  const oldEvents = old && old.events
    ? (Array.isArray(old.events) ? old.events : (Array.isArray(old.events.events) ? old.events.events : []))
    : [];
  const oldSeries = old && old.rates && Array.isArray(old.rates.series) ? old.rates.series : [];
  const fallbackEvents = (pred) => oldEvents.filter(pred);
  const fallbackSeries = (ids) => oldSeries.filter((s) => ids.includes(s.id));
  const useRrrOld = !rrr.events.length && !rrr.series.length;
  const useLprOld = !lpr.events.length && !lpr.series.length;
  const rrrEvents = useRrrOld ? fallbackEvents((e) => e.type === 'rrr') : rrr.events;
  const rrrSeries = useRrrOld ? fallbackSeries(['rrr_large', 'rrr_small']) : rrr.series;
  const lprEvents = useLprOld ? fallbackEvents((e) => e.type === 'lpr') : lpr.events;
  const lprSeries = useLprOld ? fallbackSeries(['lpr_1y', 'lpr_5y']) : lpr.series;

  const events = uniqueSortedEvents([...omo.events, ...lprEvents, ...rrrEvents]);
  const series = [
    ...omo.series,
    ...lprSeries,
    ...rrrSeries,
  ];
  const breaks = [{
    t: PBOC_BREAK_DATE,
    kind: 'regime',
    from: 'omo_7d',
    to: 'omo_overnight',
    closed: false,
    active: true,
    label: '7天 → 隔夜',
    note: '2026-11-02 起每日开展隔夜逆回购（1.25%）；7天期改为固定数量、利率招标、多重价位中标，不再有单一操作利率',
  }];

  const rates = {
    generatedAt,
    unit: '%',
    decimals: 2,
    series,
    breaks,
    sources: {
      rrr: useRrrOld ? '沿用旧文件' : 'eastmoney:RPT_ECONOMY_DEPOSIT_RESERVE',
      lpr: useLprOld ? '沿用旧文件' : 'eastmoney:RPTA_WEB_RATE',
      omo: 'pboc:公开市场业务交易公告/公告（人工步进）+ 最新交易公告',
    },
  };

  const eventsDoc = {
    generatedAt,
    source: '中国人民银行 / 东方财富（详见各事件 sourceUrl、pbocUrl）',
    count: events.length,
    events,
  };

  const find = (id) => series.find((s) => s.id === id);
  const levels = [];
  const pushLevel = (id, extra) => {
    const s = find(id);
    if (s) levels.push(levelOf(s, extra));
  };
  pushLevel('omo_overnight', { status: 'current', note: '2026-11-02 起每工作日开展，固定利率、数量招标' });
  pushLevel('omo_7d', { status: 'legacy', note: '2026-11-02 起改为多重价位中标，无单一操作利率' });
  pushLevel('lpr_1y');
  pushLevel('lpr_5y');
  pushLevel('rrr_large');
  pushLevel('rrr_small');

  const mainLevel = levels.find((x) => x.instrument === 'omo_overnight') || levels[0] || null;
  const index = {
    generatedAt,
    key: 'pboc_policy',
    name: '中国人民银行政策利率',
    unit: '%',
    decimals: 2,
    main: mainLevel ? {
      instrument: mainLevel.instrument,
      label: mainLevel.label,
      value: mainLevel.value,
      since: mainLevel.since,
      asOf: mainLevel.asOf,
      sourceUrl: (find('omo_overnight') || {}).sourceUrl || LATEST_OVERNIGHT.sourceUrl,
    } : null,
    levels,
    counts: {
      events: events.length,
      rrr: rrrEvents.length,
      lpr: lprEvents.length,
      omo: omo.events.length,
    },
    sources: rates.sources,
    steps: {
      eastmoneyRrr: useRrrOld ? 'stale' : 'ok',
      eastmoneyLpr: useLprOld ? 'stale' : 'ok',
      pbocOmo: 'ok',
    },
  };
  return { index, rates, events: eventsDoc };
}

/**
 * 质量门：返回问题字符串数组（空数组 = 通过）。纯函数，脚本与测试共用。
 */
export function validatePbocBundle(bundle) {
  const problems = [];
  const { index, rates, events: evDoc } = bundle || {};
  if (!index || !rates || !evDoc) return ['缺少 index / rates / events'];
  const events = Array.isArray(evDoc.events) ? evDoc.events : [];
  const ids = new Set();
  for (const ev of events) {
    if (!ev || !ev.id) { problems.push('存在无 id 的事件'); continue; }
    if (ids.has(ev.id)) problems.push(`事件 id 重复：${ev.id}`);
    ids.add(ev.id);
    if (!DATE_RE.test(ev.announceDate || '') || !DATE_RE.test(ev.effectiveDate || '')) {
      problems.push(`${ev.id} 日期格式不对`);
    } else if (ev.effectiveDate < ev.announceDate) {
      problems.push(`${ev.id} 生效日早于公告日`);
    }
    if (ev.direction === 'cut' && !(ev.delta < 0)) problems.push(`${ev.id} cut 但 delta=${ev.delta}`);
    if (ev.direction === 'hike' && !(ev.delta > 0)) problems.push(`${ev.id} hike 但 delta=${ev.delta}`);
    if (ev.direction === 'neutral' && ev.delta !== null && Math.abs(ev.delta) > 1e-9) {
      problems.push(`${ev.id} neutral 但 delta=${ev.delta}`);
    }
    if (!ev.sourceUrl) problems.push(`${ev.id} 缺 sourceUrl`);
    if (!ev.pbocUrl) problems.push(`${ev.id} 缺 pbocUrl`);
    if (ev.type === 'omo_rate' && !/^https:\/\/www\.pbc\.gov\.cn\//.test(ev.sourceUrl || '')) {
      problems.push(`${ev.id} 的 OMO 来源不是人行链接`);
    }
  }
  if (evDoc.count !== events.length) problems.push('events.count 与 events.length 不一致');

  for (const s of rates.series || []) {
    const steps = Array.isArray(s.steps) ? s.steps : [];
    if (!steps.length) problems.push(`${s.id} 没有 steps`);
    for (let i = 0; i < steps.length; i++) {
      const p = steps[i];
      if (!DATE_RE.test(p.t || '')) problems.push(`${s.id} 步进日期非法：${p.t}`);
      if (!Number.isFinite(Number(p.v))) problems.push(`${s.id} 步进值非法：${p.v}`);
      if (i > 0 && String(steps[i - 1].t) >= String(p.t)) problems.push(`${s.id} 步进未严格升序`);
    }
    if (s.id === 'omo_7d') {
      const late = steps.filter((p) => p.t >= PBOC_BREAK_DATE);
      if (late.length) problems.push('omo_7d 在 2026-11-02 之后仍有步进（应已改为多重价位）');
      if (!(s.breaks || []).some((b) => b.t === PBOC_BREAK_DATE)) problems.push('omo_7d 缺少 2026-11-02 断点');
    }
    if (s.id === 'omo_overnight' && steps[0] && steps[0].t !== PBOC_BREAK_DATE) {
      problems.push('omo_overnight 起点应为 2026-11-02');
    }
  }
  // 7 天链：每一段的 from 必须等于上一段的 to
  const chain = OMO_7D_CHANGES;
  for (let i = 1; i < chain.length; i++) {
    if (Math.abs(chain[i].from - chain[i - 1].to) > 1e-9) {
      problems.push(`OMO 7天链在 ${chain[i].effectiveDate} 断开：from ${chain[i].from} != prev to ${chain[i - 1].to}`);
    }
  }
  if (index.main && index.main.value !== OMO_OVERNIGHT_RATE) {
    problems.push(`index.main.value=${index.main.value} 与隔夜逆回购 ${OMO_OVERNIGHT_RATE} 不一致`);
  }
  return problems;
}

// ── 人行 HTML 解析 ─────────────────────────────────────────────────────

/** 去掉标签后的纯文本 */
export function stripHtml(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 人行栏目列表页 → [{date, title, href}]。
 * @param {string} html
 * @param {string} hrefPart 例如 '125431/125475' 或 '125431/125469'
 */
export function parsePbocList(html, hrefPart) {
  const src = String(html || '');
  const out = [];
  const seen = new Set();
  const re = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(src))) {
    const href = m[1];
    if (hrefPart && !href.includes(hrefPart)) continue;
    const tail = stripHtml(src.slice(m.index + m[0].length, m.index + m[0].length + 500));
    const dateMatch = tail.match(/(20\d{2}-\d{2}-\d{2})/);
    const titleAttr = (/title=["']([^"']+)["']/.exec(m[0]) || [])[1];
    const title = cleanText(stripHtml(m[2])) || cleanText(titleAttr);
    if (!title || !dateMatch) continue;
    const abs = href.startsWith('http') ? href : `https://www.pbc.gov.cn${href.startsWith('/') ? '' : '/'}${href}`;
    if (seen.has(abs)) continue;
    seen.add(abs);
    out.push({ date: dateMatch[1], title, href: abs });
  }
  return out;
}

/**
 * 解析人行「公开市场业务交易公告」详情页：返回 {date, title, ops:[{tenor, rate, amount}]}。
 * 例：2026-12-18 交易公告 → ops=[{tenor:'隔夜', rate:1.25, amount:2465}]。
 */
export function parsePbocOperations(html) {
  const src = String(html || '');
  const text = stripHtml(src);
  const title = cleanText((/<title>([\s\S]*?)<\/title>/i.exec(src) || [])[1] || '');
  const dm = /文章来源[：:]\s*(\d{4}-\d{2}-\d{2})/.exec(text)
    || /(20\d{2})年(\d{1,2})月(\d{1,2})日/.exec(text);
  let date = '';
  if (dm) date = dm.length >= 4 ? `${dm[1]}-${String(dm[2]).padStart(2, '0')}-${String(dm[3]).padStart(2, '0')}` : dm[1];

  const rows = [...src.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map((m) => (
    [...m[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => cleanText(stripHtml(c[1])))
  ));
  const ops = [];
  for (const cells of rows) {
    if (!cells || cells.length < 2) continue;
    const tenorIdx = cells.findIndex((c) => /^(隔夜|\d+\s*天|\d+\s*个月)$/.test(String(c).replace(/\s+/g, '')));
    const rateIdx = cells.findIndex((c) => /%$/.test(String(c).trim()));
    if (tenorIdx < 0 || rateIdx < 0) continue;
    const rate = numOrNull(cells[rateIdx]);
    if (rate === null) continue;
    const tenor = String(cells[tenorIdx]).replace(/\s+/g, '');
    const amtCell = cells.find((c, idx) => idx !== rateIdx && idx !== tenorIdx && /亿元/.test(c));
    const amount = amtCell ? numOrNull(String(amtCell).replace(/[^\d.-]/g, '')) : null;
    ops.push({ tenor, rate, amount });
  }
  return { date, title, ops };
}

/** 类型中文标签（前端与文档共用一份口径） */
export const TYPE_LABELS = {
  rrr: '存款准备金率',
  omo_rate: '公开市场操作利率',
  lpr: 'LPR 报价',
  mlf: 'MLF',
  benchmark_rate: '存贷款基准利率',
  fx_rrr: '外汇存款准备金率',
};
