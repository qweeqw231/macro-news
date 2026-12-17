// src/macro-events.mjs
// 美国 6 项宏观指标的「发布事件」层：一致预期 / 实际公布 / 前值修正 / 修订记录。
//
// 为什么单独一层（而不是扩展现有序列）：
//   · data/macro/<key>.json 是「当前最新修订值」的折线序列，只有 {t,v}，同月修订会覆盖；
//   · 这里保存每次发布的事件事实：period / releaseAt / actual（首次发布值）/ consensus /
//     prior / priorRevised / priorLatest / surprise / actualLatest / revisions；
//   · 现有序列与 daily.json 契约完全不动，前端事件表按需读 data/macro/events/<key>.json。
//
// 数据源：华尔街见闻财经日历非官方端点（WSCN），免费无 key；历史从 2010-01 起。
// 口径约定：
//   · actual 是首次抓到的发布值，写入后不可变；后续变化只追加到 revisions / 更新 actualLatest；
//   · actualLatest 取现有官方序列同期的当前值（单位与序列一致）；
//   · WSCN 的 previous 是上一期原发布值、revised 是上一期修正值；两者不同则记为上一期的修订；
//   · 空字符串/null 一律转 null，不写 0；WSCN 与现有序列的小数位差异按事件小数位比较，
//     例如 PPI 5.7（WSCN 1 位）与 5.71（FRED 2 位）不算修订。

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { monthKey, seriesMeta, validMacroValue } from './macro-series.mjs';

// 事件历史起点（WSCN 实测 2010-01 起有数据；更早留空，不插值）
export const EVENT_START = '2010-01';

// 只做美国 6 项：现有 key → WSCN ticker（2026-12-17 实测）
export const EVENT_TICKERS = {
  us_cpi: 'US111017',        // 11月CPI同比
  us_adp: 'US121065',        // 11月ADP就业人数变动(万人)
  us_nfp: 'US121058',        // 11月非农就业人口变动(万人)
  us_unemployment: 'US121050', // 11月失业率
  us_ppi: 'US111042',        // 11月PPI同比
  us_ism: 'US151132',        // 11月ISM制造业指数
};

export const EVENT_KEYS = Object.keys(EVENT_TICKERS);
export const EVENT_TICKER_LIST = Object.values(EVENT_TICKERS);
export const EVENT_SOURCE = '华尔街见闻财经日历（WSCN）';

const TICKER_TO_KEY = new Map(
  Object.entries(EVENT_TICKERS).map(([key, ticker]) => [ticker, key])
);

// 事件字段（WSCN）的小数位：六项都是 1 位（PPI 用 1 位与源一致，避免 5.7/5.71 误判修订）
const EVENT_DECIMALS = {
  us_cpi: 1,
  us_adp: 1,
  us_nfp: 1,
  us_unemployment: 1,
  us_ppi: 1,
  us_ism: 1,
};

/** 事件元数据：ticker/unit/decimals 来自 EVENTS + 现有 MACRO_SERIES（单一名称来源） */
export function eventMeta(key) {
  const ticker = EVENT_TICKERS[key];
  const meta = seriesMeta(key);
  if (!ticker || !meta) return null;
  return {
    key,
    ticker,
    name: meta.name,
    unit: meta.unit,
    decimals: Number.isFinite(EVENT_DECIMALS[key]) ? EVENT_DECIMALS[key] : 1,
  };
}

const round = (v, d) => Number(Number(v).toFixed(d));

/** WSCN 值是字符串：空串/null/'-'/'—' → null；不把空值写成 0 */
export function parseEventNumber(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).replace(/,/g, '').replace(/%/g, '').trim();
  if (!s || s === '-' || s === '—' || s === '–') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function shiftMonth(t, delta) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(t));
  if (!m) return '';
  const total = Number(m[1]) * 12 + (Number(m[2]) - 1) + delta;
  const mo = ((total % 12) + 12) % 12;
  return `${Math.floor(total / 12)}-${String(mo + 1).padStart(2, '0')}`;
}

function monthEndMs(period) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(period));
  if (!m) return NaN;
  // Date.UTC 的 monthIndex 是 0 起；period 的月份是 1 起 ⇒ 直接在下一月 1 日减 1ms
  return Date.UTC(Number(m[1]), Number(m[2]), 1) - 1;
}

function sameNumber(a, b, decimals) {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isFinite(na) || !Number.isFinite(nb)) return false;
  return Math.abs(round(na, decimals) - round(nb, decimals)) < 1e-9;
}

export function calcSurprise(actual, consensus, decimals = 1) {
  if (actual === null || actual === undefined || consensus === null || consensus === undefined) {
    return null;
  }
  const a = Number(actual);
  const c = Number(consensus);
  if (!Number.isFinite(a) || !Number.isFinite(c)) return null;
  return round(a - c, decimals);
}

/**
 * 单条 WSCN item → 事件（已归一化）；不合格返回 null。
 * 校验：ticker 白名单、所属期格式、releaseAt 晚于所属期末、actual 非空且在量级护栏内。
 */
export function normalizeWscnItem(raw) {
  const ticker = String(raw && raw.wscn_ticker || '');
  const key = TICKER_TO_KEY.get(ticker);
  if (!key) return null;
  const meta = eventMeta(key);
  if (!meta) return null;

  const period = monthKey(raw && raw.observation_date);
  if (!/^\d{4}-\d{2}$/.test(period) || period < EVENT_START) return null;

  let pub = Number(raw && raw.public_date);
  if (!Number.isFinite(pub) || pub <= 0) return null;
  if (pub < 1e12) pub *= 1000; // WSCN 是 Unix 秒；兼容毫秒
  const end = monthEndMs(period);
  if (!Number.isFinite(end) || pub <= end) return null;
  const releaseAt = new Date(pub).toISOString();

  let actual = parseEventNumber(raw && raw.actual);
  if (actual === null || !validMacroValue(key, actual)) return null;
  actual = round(actual, meta.decimals);

  const pick = (field) => {
    const v = parseEventNumber(raw && raw[field]);
    if (v === null || !validMacroValue(key, v)) return null;
    return round(v, meta.decimals);
  };

  return {
    key,
    period,
    releaseAt,
    actual,
    consensus: pick('forecast'),
    prior: pick('previous'),
    priorRevised: pick('revised'),
    ticker,
    source: 'wscn',
  };
}

/**
 * 一批 WSCN 原始 items → 按 key 分组的事件数组（过滤非目标指标/未来日程/空 actual）。
 * @returns {{ [key: string]: Array<object> }}
 */
export function parseWscnEvents(items) {
  const out = {};
  for (const key of EVENT_KEYS) out[key] = [];
  const seen = new Map(); // key|period → index
  for (const raw of Array.isArray(items) ? items : []) {
    const ev = normalizeWscnItem(raw);
    if (!ev) continue;
    const mapKey = `${ev.key}|${ev.period}`;
    if (seen.has(mapKey)) {
      // 同一窗口重复：保留 releaseAt 更晚（或值更完整）的一条
      const arr = out[ev.key];
      const i = seen.get(mapKey);
      if (ev.releaseAt >= arr[i].releaseAt) arr[i] = ev;
      continue;
    }
    seen.set(mapKey, out[ev.key].length);
    out[ev.key].push(ev);
  }
  for (const key of EVENT_KEYS) {
    out[key].sort((a, b) => a.period.localeCompare(b.period));
  }
  return out;
}

function appendRevision(ev, entry, decimals) {
  const from = entry.from === null || entry.from === undefined ? null : round(Number(entry.from), decimals);
  const to = entry.to === null || entry.to === undefined ? null : round(Number(entry.to), decimals);
  if (from === null || to === null || !Number.isFinite(from) || !Number.isFinite(to)) return;
  if (sameNumber(from, to, decimals)) return;
  if (!Array.isArray(ev.revisions)) ev.revisions = [];
  // 同一 from→to 已记过（来源/日期可能不同，但修订事实相同）则不重复
  if (ev.revisions.some((r) => sameNumber(r.from, from, decimals) && sameNumber(r.to, to, decimals))) {
    return;
  }
  ev.revisions.push({
    at: entry.at || null,
    from,
    to,
    source: entry.source || 'series',
  });
}

function sortRevisions(list) {
  return (Array.isArray(list) ? list : []).slice().sort((a, b) => {
    const aa = String(a && a.at || '9999');
    const bb = String(b && b.at || '9999');
    return aa.localeCompare(bb);
  });
}

/**
 * 合并一个指标的事件文档（纯函数）。
 *
 * @param {string} key
 * @param {object|null} oldDoc 盘中旧文档（可空）
 * @param {Array<object>} incomingEvents parseWscnEvents()[key]（或同形的归一化事件）
 * @param {Array<{t:string,v:number}>} seriesBars 现有官方序列 bars（用于 actualLatest）
 * @param {{fetchedAt?:string}} [opts]
 * @returns {object} 事件文档（不含 generatedAt，由 syncMacroEvents 决定是否更新）
 */
export function mergeEventDoc(key, oldDoc, incomingEvents, seriesBars, opts = {}) {
  const meta = eventMeta(key);
  if (!meta) throw new Error(`未知事件指标：${key}`);
  const fetchedAt = opts.fetchedAt || new Date().toISOString();

  const oldMap = new Map();
  for (const ev of Array.isArray(oldDoc && oldDoc.events) ? oldDoc.events : []) {
    if (!ev || !ev.period) continue;
    oldMap.set(ev.period, {
      ...ev,
      revisions: Array.isArray(ev.revisions) ? ev.revisions.map((r) => ({ ...r })) : [],
    });
  }

  const merged = new Map();
  for (const [period, ev] of oldMap) merged.set(period, ev);

  // 1) 合并源端事件：保留首次 actual/consensus，后续出现/变化的字段再填
  for (const inc of Array.isArray(incomingEvents) ? incomingEvents : []) {
    if (!inc || !inc.period || !/^\d{4}-\d{2}$/.test(inc.period)) continue;
    if (inc.period < EVENT_START) continue;
    const old = merged.get(inc.period);
    if (!old) {
      merged.set(inc.period, {
        period: inc.period,
        releaseAt: inc.releaseAt || null,
        actual: inc.actual === null || inc.actual === undefined ? null : round(Number(inc.actual), meta.decimals),
        consensus: inc.consensus === null || inc.consensus === undefined ? null : round(Number(inc.consensus), meta.decimals),
        prior: inc.prior === null || inc.prior === undefined ? null : round(Number(inc.prior), meta.decimals),
        priorRevised: inc.priorRevised === null || inc.priorRevised === undefined ? null : round(Number(inc.priorRevised), meta.decimals),
        priorLatest: null,
        surprise: null,
        actualLatest: null,
        revisions: [],
        ticker: inc.ticker || meta.ticker,
        source: inc.source || 'wscn',
      });
    } else {
      const next = old;
      if (!next.releaseAt && inc.releaseAt) next.releaseAt = inc.releaseAt;
      if (next.actual === null || next.actual === undefined) {
        if (inc.actual !== null && inc.actual !== undefined) {
          next.actual = round(Number(inc.actual), meta.decimals);
        }
      } else if (inc.actual !== null && inc.actual !== undefined &&
        !sameNumber(inc.actual, next.actual, meta.decimals)) {
        // 源端改了历史 actual（首次抓取后）：不覆盖首次值，只记一条修订
        appendRevision(next, { at: fetchedAt, from: next.actual, to: inc.actual, source: inc.source || 'wscn' }, meta.decimals);
      }
      if (next.consensus === null || next.consensus === undefined) {
        if (inc.consensus !== null && inc.consensus !== undefined) {
          next.consensus = round(Number(inc.consensus), meta.decimals);
        }
      }
      if (inc.prior !== null && inc.prior !== undefined) {
        next.prior = round(Number(inc.prior), meta.decimals);
      }
      if (inc.priorRevised !== null && inc.priorRevised !== undefined) {
        next.priorRevised = round(Number(inc.priorRevised), meta.decimals);
      }
      if (!next.ticker && inc.ticker) next.ticker = inc.ticker;
    }
  }

  // 2) 按所属期升序；WSCN 的 previous/revised 是「上一期被修正」的证据，回填到上一期事件
  const events = [...merged.values()].sort((a, b) => String(a.period).localeCompare(String(b.period)));
  const byPeriod = new Map(events.map((ev) => [ev.period, ev]));

  for (const ev of events) {
    if (ev.prior === null || ev.prior === undefined) continue;
    if (ev.priorRevised === null || ev.priorRevised === undefined) continue;
    if (sameNumber(ev.prior, ev.priorRevised, meta.decimals)) continue;
    const prev = byPeriod.get(shiftMonth(ev.period, -1));
    if (!prev) continue;
    appendRevision(prev, { at: ev.releaseAt, from: ev.prior, to: ev.priorRevised, source: 'wscn' }, meta.decimals);
  }

  // 3) 用现有官方序列更新 actualLatest / priorLatest，并补出「序列当前值变化」的修订
  const seriesMap = new Map();
  for (const b of Array.isArray(seriesBars) ? seriesBars : []) {
    const t = monthKey(b && b.t);
    const v = Number(b && b.v);
    if (t && Number.isFinite(v)) seriesMap.set(t, v);
  }

  for (const ev of events) {
    const old = oldMap.get(ev.period) || null;
    const oldLatest = old && old.actualLatest !== null && old.actualLatest !== undefined
      ? Number(old.actualLatest) : null;

    if (seriesMap.has(ev.period)) {
      const latest = seriesMap.get(ev.period);
      ev.actualLatest = latest;
      if (oldLatest !== null) {
        if (!sameNumber(oldLatest, latest, meta.decimals)) {
          appendRevision(ev, { at: fetchedAt, from: oldLatest, to: latest, source: 'series' }, meta.decimals);
        }
      } else if (ev.actual !== null && ev.actual !== undefined &&
        !sameNumber(ev.actual, latest, meta.decimals)) {
        // 历史回补：不知道具体修订时间，at=null（界面显示为「后续修订」）
        appendRevision(ev, { at: null, from: ev.actual, to: latest, source: 'series' }, meta.decimals);
      }
    } else {
      ev.actualLatest = oldLatest;
    }

    const prev = byPeriod.get(shiftMonth(ev.period, -1));
    ev.priorLatest = prev
      ? (prev.actualLatest !== null && prev.actualLatest !== undefined ? prev.actualLatest : prev.actual)
      : null;
    ev.surprise = calcSurprise(ev.actual, ev.consensus, meta.decimals);
    ev.revisions = sortRevisions(ev.revisions);
    // 便于前端快速判断「本期/前值是否有修订」，避免把小数位差异当修订
    ev.revised = ev.revisions.length > 0;
  }

  return {
    key,
    name: meta.name,
    unit: meta.unit,
    decimals: meta.decimals,
    source: EVENT_SOURCE,
    ticker: meta.ticker,
    events,
  };
}

/** 从事件文档构建列表摘要（供前端卡片/首屏读取，小文件） */
export function buildEventsIndex(docs, generatedAt) {
  const items = EVENT_KEYS.map((key) => {
    const meta = eventMeta(key);
    const doc = (docs && docs[key]) || {};
    const events = Array.isArray(doc.events) ? doc.events : [];
    const last = events.length ? events[events.length - 1] : null;
    const base = {
      key,
      name: doc.name || (meta && meta.name) || key,
      unit: doc.unit || (meta && meta.unit) || '',
      decimals: doc.decimals !== undefined ? doc.decimals : (meta ? meta.decimals : 1),
      ticker: doc.ticker || (meta && meta.ticker) || '',
      count: events.length,
      first: events.length ? events[0].period : null,
      last: last ? last.period : null,
    };
    if (!last) return { ...base, latest: null };
    return {
      ...base,
      latest: {
        period: last.period,
        releaseAt: last.releaseAt || null,
        actual: last.actual,
        consensus: last.consensus,
        surprise: last.surprise,
        prior: last.prior,
        priorRevised: last.priorRevised,
        priorLatest: last.priorLatest,
        actualLatest: last.actualLatest,
        revised: !!last.revised,
        revisionCount: Array.isArray(last.revisions) ? last.revisions.length : 0,
      },
    };
  });
  return { generatedAt: generatedAt || new Date().toISOString(), items };
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function readJsonFile(file) {
  if (!existsSync(file)) return null;
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; }
}

/**
 * 把一批 WSCN 原始 items 合并进 data/macro/events/<key>.json，并重建 events/index.json。
 * 幂等：内容没变不写盘；dryRun 只算不写。
 *
 * @param {string} dir data/macro 目录
 * @param {Array<object>} items WSCN 原始 items（可跨指标；非目标 ticker 自动忽略）
 * @param {{dryRun?:boolean, fetchedAt?:string, generatedAt?:string, log?:Function}} [opts]
 */
export async function syncMacroEvents(dir, items, opts = {}) {
  const dryRun = !!opts.dryRun;
  const log = typeof opts.log === 'function' ? opts.log : () => {};
  const fetchedAt = opts.fetchedAt || new Date().toISOString();
  const generatedAt = opts.generatedAt || fetchedAt;
  const eventsDir = path.join(dir, 'events');
  const parsed = parseWscnEvents(items);

  const docs = {};
  const changed = [];

  for (const key of EVENT_KEYS) {
    const file = path.join(eventsDir, `${key}.json`);
    const oldDoc = await readJsonFile(file);
    const seriesDoc = await readJsonFile(path.join(dir, `${key}.json`));
    const bars = Array.isArray(seriesDoc && seriesDoc.bars) ? seriesDoc.bars : [];
    const base = mergeEventDoc(key, oldDoc, parsed[key] || [], bars, { fetchedAt });
    const doc = { ...base, generatedAt: (oldDoc && oldDoc.generatedAt) || generatedAt };

    if (!doc.events.length && !oldDoc) {
      docs[key] = doc;
      continue;
    }

    const documentChanged = !sameJson(oldDoc, doc);
    if (documentChanged) {
      doc.generatedAt = generatedAt;
      changed.push(key);
      if (!dryRun) {
        await mkdir(eventsDir, { recursive: true });
        await writeFile(file, JSON.stringify(doc, null, 2), 'utf8');
      }
      log(`${key}：${(doc.events || []).length} 条事件${oldDoc ? '' : '（新建）'}`);
    }
    docs[key] = doc;
  }

  const index = buildEventsIndex(docs, generatedAt);
  const indexFile = path.join(eventsDir, 'index.json');
  const oldIndex = await readJsonFile(indexFile);
  const indexChanged = !oldIndex || !sameJson(oldIndex.items, index.items);
  if (indexChanged && !dryRun) {
    await mkdir(eventsDir, { recursive: true });
    await writeFile(indexFile, JSON.stringify(index, null, 2), 'utf8');
    log(`events/index.json：${index.items.filter((x) => x.latest).length}/${index.items.length} 项有事件`);
  }
  return { changed, indexChanged: indexChanged && !dryRun, docs, index };
}
