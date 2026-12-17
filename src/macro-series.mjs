// src/macro-series.mjs
// 宏观指标历史序列（2.36.0）：把 data/macro/daily.json 的「每日快照」沉淀成
// 「一指标一文件」的历史序列，供前端「宏观」视图画图。
//
// 为什么单独一套文件：
//   · daily.json 每天一份快照（20 个指标 × 最多 400 天），适合 AI 做月度/事件分析；
//     画图需要的是**每个指标自己的时间轴**，日频和月频不能混在一个数组里。
//   · 与 K 线同构：列表读 index.json（对应 quotes.json），点开读 <key>.json（对应 kline/<key>.json）。
//
// 口径（前端标题/浮窗直接用）：
//   · 两融余额、社融增量：亿元；国债/美债各档、CPI 同比：%；制造业 PMI：指数点。
//   · 日频 t = YYYY-MM-DD；月频 t = YYYY-MM（所属期，不是采集日）。
//   · topic 是给前端分组的：`cn`（中债/两融/社融/CPI/PMI/PPI/失业率）、
//     `us`（美债各档/美国 CPI/PPI/ISM/非农/失业率/ADP）。
//   · section 是宏观页的专题分组键（3.15.1）：prices/labour/business/credit/rates。
//     前端先按 section 分段，rates 再按 topic 分成中国/美国两个国债专区；
//     新增指标时只在这里补 section，不再让前端维护第二份 key 名单。
//
// 纯函数在前（单测直接 import），文件 IO 在 syncMacroSeries()。

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

export const MACRO_SERIES = [
  { key: 'cn1y', name: '1Y国债', unit: '%', freq: 'D', decimals: 4, source: '中债国债收益率曲线', topic: 'cn', section: 'rates' },
  { key: 'cn5y', name: '5Y国债', unit: '%', freq: 'D', decimals: 4, source: '中债国债收益率曲线', topic: 'cn', section: 'rates' },
  { key: 'cn10y', name: '10Y国债', unit: '%', freq: 'D', decimals: 4, source: '中债国债收益率曲线', topic: 'cn', section: 'rates' },
  { key: 'cn30y', name: '30Y国债', unit: '%', freq: 'D', decimals: 4, source: '中债国债收益率曲线', topic: 'cn', section: 'rates' },
  { key: 'us2y', name: '2Y美债', unit: '%', freq: 'D', decimals: 2, source: '东方财富（中美国债收益率）', topic: 'us', section: 'rates' },
  { key: 'us5y', name: '5Y美债', unit: '%', freq: 'D', decimals: 2, source: '东方财富（中美国债收益率）', topic: 'us', section: 'rates' },
  { key: 'us10y', name: '10Y美债', unit: '%', freq: 'D', decimals: 2, source: '东方财富（中美国债收益率）', topic: 'us', section: 'rates' },
  { key: 'us30y', name: '30Y美债', unit: '%', freq: 'D', decimals: 2, source: '东方财富（中美国债收益率）', topic: 'us', section: 'rates' },
  { key: 'margin', name: '两融余额', unit: '亿元', freq: 'D', decimals: 2, source: '东方财富（三市两融）', topic: 'cn', section: 'credit' },
  { key: 'social_financing', name: '社融增量', unit: '亿元', freq: 'M', decimals: 0, betterWhen: 'up', source: '人民银行 / 商务部数据中心', topic: 'cn', section: 'credit' },
  { key: 'cpi', name: 'CPI同比', unit: '%', freq: 'M', decimals: 2, betterWhen: 'down', source: '国家统计局（东方财富）', topic: 'cn', section: 'prices' },
  { key: 'pmi', name: '制造业PMI', unit: '', freq: 'M', decimals: 1, betterWhen: 'up', source: '国家统计局（东方财富）', topic: 'cn', section: 'business' },
  // 3.15.0：8 个中美关键月度指标（可行性见 docs/macro-key-indicators-feasibility.md）
  { key: 'cn_ppi', name: '中国PPI同比', unit: '%', freq: 'M', decimals: 2, betterWhen: 'down', source: '国家统计局（东方财富）', topic: 'cn', section: 'prices' },
  { key: 'cn_unemployment', name: '城镇调查失业率', unit: '%', freq: 'M', decimals: 1, betterWhen: 'down', source: '国家统计局', topic: 'cn', section: 'labour' },
  { key: 'us_cpi', name: '美国CPI同比', unit: '%', freq: 'M', decimals: 1, betterWhen: 'down', source: '美国劳工部（东方财富）', topic: 'us', section: 'prices' },
  { key: 'us_ppi', name: '美国PPI同比', unit: '%', freq: 'M', decimals: 2, betterWhen: 'down', source: 'FRED（PPIFID）', topic: 'us', section: 'prices' },
  { key: 'us_ism', name: '美国ISM制造业PMI', unit: '', freq: 'M', decimals: 1, betterWhen: 'up', source: 'ISM（东方财富）', topic: 'us', section: 'business' },
  { key: 'us_nfp', name: '美国新增非农', unit: '万', freq: 'M', decimals: 1, betterWhen: 'up', source: '美国劳工部（东方财富）', topic: 'us', section: 'labour' },
  { key: 'us_unemployment', name: '美国失业率', unit: '%', freq: 'M', decimals: 1, betterWhen: 'down', source: '美国劳工部（东方财富）', topic: 'us', section: 'labour' },
  { key: 'us_adp', name: '美国ADP就业', unit: '万', freq: 'M', decimals: 1, betterWhen: 'up', source: 'ADP National Employment Report', topic: 'us', section: 'labour' },
];

export const MACRO_SERIES_KEYS = MACRO_SERIES.map((m) => m.key);
const META = new Map(MACRO_SERIES.map((m) => [m.key, m]));

export function seriesMeta(key) {
  return META.get(String(key)) || null;
}

/** 月份归一：`2026年10月份` / `2026-10` / `2026.10` / `202610` → `2026-10` */
export function monthKey(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  let m = /^(\d{4})[-/.年](\d{1,2})/.exec(s);
  if (!m) m = /^(\d{4})(\d{2})$/.exec(s);
  if (!m) return '';
  const mo = Number(m[2]);
  if (!(mo >= 1 && mo <= 12)) return '';
  return `${m[1]}-${String(mo).padStart(2, '0')}`;
}

/**
 * 一条 daily.json item → 序列的时间键。
 * 日频：note 里的日期；没有 note（回退源）用 fallbackDate（采集日）兜底。
 * 月频：note 的所属期月份 —— 不能用采集日，否则 11-19 采到的 10 月 CPI 会被记成 11 月。
 */
export function periodKey(item, fallbackDate = '') {
  const meta = seriesMeta(item && item.key);
  if (!meta) return '';
  const note = String((item && item.note) || '').trim();
  if (meta.freq === 'M') return monthKey(note);
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(note);
  if (m) return m[1];
  return /^\d{4}-\d{2}-\d{2}$/.test(String(fallbackDate)) ? String(fallbackDate) : '';
}

// 量级护栏：只拦「明显不是这个指标」的值（防止源改字段后把价格/成交量写进曲线）。
// 区间按 2026 年真实量级放到很宽，不做业务判断。
// ⚠ 收益率各档下界取 0.01 而不是 -5：东财在美股休市日会发一条 EMG00001310=null 的行，
//   空值一旦被 Number(null) 化成 0 写进序列，折线就会在图上扎到 0 再弹回（2.36.1）。
// ⚠ VALID_RANGE 必须覆盖 MACRO_SERIES 的**每一个** key：漏掉不报错，
//   那些日期会被 validMacroValue 判为不合格而静默丢弃（页面只剩「暂无数据」）。
const VALID_RANGE = {
  cn1y: [0.01, 30],
  cn5y: [0.01, 30],
  cn10y: [0.01, 30],
  cn30y: [0.01, 30],
  us2y: [0.01, 30],
  us5y: [0.01, 30],
  us10y: [0.01, 30],
  us30y: [0.01, 30],
  margin: [1000, 100000],
  social_financing: [-100000, 200000],
  cpi: [-20, 50],
  pmi: [10, 90],
  // 3.15.0：中美关键月度指标（同比/失业率是百分数，ISM 是指数点）
  cn_ppi: [-30, 30],
  cn_unemployment: [1, 30],
  us_cpi: [-10, 30],
  us_ppi: [-20, 50],
  us_ism: [10, 90],
  // 非农/ADP 是「万人」：2020-04 非农 -2046.9 万、2020-06 +463.1 万；
  // ADP 差分 2020-05 -182.8 万、2021-12 +94.7 万 ⇒ 护栏必须放到 ±3000，不能按常态 ±200。
  us_nfp: [-3000, 3000],
  us_unemployment: [0.01, 30],
  us_adp: [-500, 500],
};

export function validMacroValue(key, v) {
  const r = VALID_RANGE[key];
  if (!r || !Number.isFinite(v)) return false;
  return v >= r[0] && v <= r[1];
}

const round = (v, d) => Number(Number(v).toFixed(d));

/** daily.json 的 items → 序列点（无效值丢弃；带 key 便于按指标分组） */
export function pointsFromItems(items, fallbackDate = '') {
  const out = [];
  for (const it of Array.isArray(items) ? items : []) {
    const meta = seriesMeta(it && it.key);
    if (!meta) continue;
    const t = periodKey(it, fallbackDate);
    const v = Number(it && it.value);
    if (!t || !validMacroValue(meta.key, v)) continue;
    out.push({ key: meta.key, t, v: round(v, meta.decimals) });
  }
  return out;
}

/**
 * 按时间键合并：同键以 incoming 覆盖（源会修订历史），结果升序。
 * 旧序列里不合格的行（缺 t / v 非数）直接丢弃，避免一条坏行把前端画崩。
 */
export function upsertSeries(bars, incoming) {
  const map = new Map();
  for (const b of Array.isArray(bars) ? bars : []) {
    const t = String((b && b.t) || '').slice(0, 10);
    const v = Number(b && b.v);
    if (!t || !Number.isFinite(v)) continue;
    map.set(t.length === 7 ? t.slice(0, 7) : t, { t, v });
  }
  for (const p of Array.isArray(incoming) ? incoming : []) {
    const t = String((p && p.t) || '');
    const v = Number(p && p.v);
    if (!t || !Number.isFinite(v)) continue;
    map.set(t, { t, v });
  }
  return [...map.values()].sort((a, b) => a.t.localeCompare(b.t));
}

/** 序列 doc（写盘用） */
export function seriesDoc(key, bars, generatedAt) {
  const meta = seriesMeta(key);
  return {
    key,
    name: meta.name,
    unit: meta.unit,
    freq: meta.freq,
    decimals: meta.decimals,
    source: meta.source,
    topic: meta.topic,
    generatedAt,
    bars: Array.isArray(bars) ? bars : [],
  };
}

/**
 * 从全部序列构建列表索引（条目以 MACRO_SERIES 为准，与盘上有几份文件无关）。
 * docs：{ [key]: { bars, ... } } 或 [{key,bars}]。
 * 没有数据的指标也保留一项（latest=null），前端据此显示「暂无数据」。
 */
export function buildMacroIndex(docs, generatedAt) {
  const byKey = new Map();
  if (Array.isArray(docs)) {
    docs.forEach((d) => { if (d && d.key) byKey.set(d.key, d); });
  } else if (docs && typeof docs === 'object') {
    Object.keys(docs).forEach((k) => byKey.set(k, docs[k]));
  }
  const items = MACRO_SERIES.map((meta) => {
    const doc = byKey.get(meta.key) || {};
    const bars = Array.isArray(doc.bars) ? doc.bars : [];
    const last = bars.length ? bars[bars.length - 1] : null;
    const prev = bars.length > 1 ? bars[bars.length - 2] : null;
    return {
      key: meta.key,
      name: meta.name,
      unit: meta.unit,
      freq: meta.freq,
      decimals: meta.decimals,
      source: doc.source || meta.source,
      topic: meta.topic,
      // 3.15.1：专题分组键（prices/labour/business/credit/rates），前端据此分段。
      // 只写 index.json，不改 daily.json / 单序列文件的 item 契约。
      section: meta.section,
      // 3.16.2：经济含义方向（L-01）：up 越高越好、down 越低越好；null = 不判好坏，沿用符号涨跌色。
      betterWhen: meta.betterWhen || null,
      latest: last ? { t: last.t, v: last.v } : null,
      prev: prev ? { t: prev.t, v: prev.v } : null,
      first: bars.length ? bars[0].t : null,
      last: last ? last.t : null,
      count: bars.length,
      series: `${meta.key}.json`,
    };
  });
  return { generatedAt, items };
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 把 daily.json 的记录沉淀进各份序列文件，并重建 index.json。
 *
 * @param {string} dir data/macro 目录
 * @param {Array<{date:string, items:Array}>} records daily.json 风格的记录（顺序不限）
 * @param {{dryRun?:boolean, generatedAt?:string, log?:Function}} [opts]
 * @returns {Promise<{changed:string[], indexChanged:boolean}>}
 */
export async function syncMacroSeries(dir, records, opts = {}) {
  const dryRun = !!opts.dryRun;
  const log = typeof opts.log === 'function' ? opts.log : () => {};
  const generatedAt = opts.generatedAt || new Date().toISOString();
  const list = (Array.isArray(records) ? records : [])
    .filter((r) => r && Array.isArray(r.items))
    .slice()
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));

  const docs = {};
  const changed = [];
  // 先把所有记录展开成点：records 已按日期升序，后出现的（较新记录）覆盖较旧值。
  const allPoints = [];
  for (const rec of list) allPoints.push(...pointsFromItems(rec.items, rec.date));

  for (const meta of MACRO_SERIES) {
    const file = path.join(dir, `${meta.key}.json`);
    let old = null;
    if (existsSync(file)) {
      try { old = JSON.parse(await readFile(file, 'utf8')); } catch { old = null; }
    }
    const oldBars = Array.isArray(old && old.bars) ? old.bars : [];
    const nextBars = upsertSeries(oldBars, allPoints.filter((p) => p.key === meta.key));
    const doc = seriesDoc(meta.key, nextBars, (old && old.generatedAt) || generatedAt);
    docs[meta.key] = doc;
    const barsChanged = !sameJson(oldBars, nextBars);
    if (barsChanged) {
      changed.push(meta.key);
      doc.generatedAt = generatedAt;
      if (!dryRun) {
        await mkdir(dir, { recursive: true });
        await writeFile(file, JSON.stringify(doc, null, 2), 'utf8');
      }
      log(
        `${meta.key}：${oldBars.length} → ${nextBars.length} 根` +
        `（${nextBars.length ? nextBars[nextBars.length - 1].t : '空'}）`
      );
    }
  }

  const index = buildMacroIndex(docs, generatedAt);
  const indexFile = path.join(dir, 'index.json');
  let oldIndex = null;
  if (existsSync(indexFile)) {
    try { oldIndex = JSON.parse(await readFile(indexFile, 'utf8')); } catch { oldIndex = null; }
  }
  const indexChanged = !sameJson(
    oldIndex && oldIndex.items,
    index.items
  );
  if (indexChanged && !dryRun) {
    await mkdir(dir, { recursive: true });
    await writeFile(indexFile, JSON.stringify(index, null, 2), 'utf8');
    log(`index.json：${index.items.filter((x) => x.latest).length}/${index.items.length} 项有数据`);
  }
  return { changed, indexChanged: indexChanged && !dryRun };
}
