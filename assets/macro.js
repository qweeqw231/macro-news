// assets/macro.js
// 宏观视图数据层（3.15.1）：读 data/macro/index.json（列表）与 data/macro/<key>.json（单指标历史）。
//
// 为什么列表和历史分开：与 K 线一致 —— 行情卡读 quotes.json，点开才读 kline/<key>.json。
// 宏观 20 个序列体量远大于列表，首屏只读 index.json，点开某张卡才读该指标历史。
(function () {
  'use strict';

  const DIR = 'data/macro';
  const CACHE_MS = 10 * 60 * 1000;   // 宏观按采集节奏日更，10 分钟内复用列表缓存
  let indexDoc = null;
  let indexAt = 0;
  let indexPromise = null;
  const seriesCache = new Map();     // key → { doc, at, promise }
  // 3.16.0：发布事件层（预期/实际/前值修正）。小索引供列表卡，单指标事件表点开才读。
  const EVENTS_DIR = `${DIR}/events`;
  let eventsIndexDoc = null;
  let eventsIndexAt = 0;
  let eventsIndexPromise = null;
  const eventsCache = new Map();     // key → { doc, at, promise }

  async function getJSON(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(`${url} HTTP ${r.status}`);
    return r.json();
  }

  function loadIndex(force) {
    if (!force && indexDoc && Date.now() - indexAt < CACHE_MS) return Promise.resolve(indexDoc);
    if (indexPromise) return indexPromise;
    indexPromise = getJSON(`${DIR}/index.json`)
      .then((d) => {
        indexDoc = d && Array.isArray(d.items) ? d : { items: [] };
        indexAt = Date.now();
        indexPromise = null;
        return indexDoc;
      })
      .catch((e) => {
        indexPromise = null;
        if (indexDoc) return indexDoc;   // 刷新失败沿用旧列表，不把页面弄空
        throw e;
      });
    return indexPromise;
  }

  function loadSeries(key, force) {
    const hit = seriesCache.get(key);
    if (!force && hit && hit.doc && Date.now() - hit.at < CACHE_MS) return Promise.resolve(hit.doc);
    if (!force && hit && hit.promise) return hit.promise;
    const p = getJSON(`${DIR}/${key}.json`)
      .then((d) => {
        const doc = d && Array.isArray(d.bars) ? d : { key, bars: [] };
        seriesCache.set(key, { doc, at: Date.now(), promise: null });
        return doc;
      })
      .catch((e) => {
        seriesCache.delete(key);
        throw e;
      });
    seriesCache.set(key, { doc: hit && hit.doc, at: hit && hit.at, promise: p });
    return p;
  }

  /** 事件列表索引：没有事件文件（旧部署/回补前）时返回空列表，不影响宏观页其余渲染 */
  function loadEventsIndex(force) {
    if (!force && eventsIndexDoc && Date.now() - eventsIndexAt < CACHE_MS) {
      return Promise.resolve(eventsIndexDoc);
    }
    if (eventsIndexPromise) return eventsIndexPromise;
    eventsIndexPromise = getJSON(`${EVENTS_DIR}/index.json`)
      .then((d) => {
        eventsIndexDoc = d && Array.isArray(d.items) ? d : { items: [] };
        eventsIndexAt = Date.now();
        eventsIndexPromise = null;
        return eventsIndexDoc;
      })
      .catch(() => {
        eventsIndexPromise = null;
        if (eventsIndexDoc) return eventsIndexDoc;
        eventsIndexDoc = { items: [] };
        eventsIndexAt = Date.now();
        return eventsIndexDoc;
      });
    return eventsIndexPromise;
  }

  /** 单指标事件文档（与 loadSeries 同构的懒加载缓存） */
  function loadEvents(key, force) {
    const hit = eventsCache.get(key);
    if (!force && hit && hit.doc && Date.now() - hit.at < CACHE_MS) return Promise.resolve(hit.doc);
    if (!force && hit && hit.promise) return hit.promise;
    const p = getJSON(`${EVENTS_DIR}/${key}.json`)
      .then((d) => {
        const doc = d && Array.isArray(d.events) ? d : { key, events: [] };
        eventsCache.set(key, { doc, at: Date.now(), promise: null });
        return doc;
      })
      .catch((e) => {
        eventsCache.delete(key);
        throw e;
      });
    eventsCache.set(key, { doc: hit && hit.doc, at: hit && hit.at, promise: p });
    return p;
  }

  const RANGES = [
    { id: '1y', label: '1年', days: 365 },
    { id: '3y', label: '3年', days: 365 * 3 },
    { id: '5y', label: '5年', days: 365 * 5 },
    { id: 'all', label: '全部', days: 0 },
  ];

  /** 周期分组键：'w' 按 ISO 周（周一起）/ 'M' 自然月 / 'y' 自然年 */
  function periodKey(t, period) {
    const s = String(t || '');
    if (period === 'y') return s.slice(0, 4);
    if (period === 'M') {
      if (/^\d{4}-\d{2}$/.test(s)) return s;
      const d = new Date(tMs(s));
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    }
    const ms = tMs(s);
    const dow = (new Date(ms).getUTCDay() + 6) % 7;   // 周一 = 0
    return new Date(ms - dow * 86400000).toISOString().slice(0, 10);
  }

  /**
   * 周期聚合：开=期内首条、高=期内最高、低=期内最低、收=期末最后一条。
   * 返回 [{ t, s, o, h, l, c, v }]，t 取期末那条的日期（日频月聚合即当月最后一个交易日），
   * s 取期首那条的日期（图表值域锚定用：首个可见桶要从期首算起，否则切周期时
   * 区间起点附近的日频收盘价会漏出窗口、Y 轴端点对不上）；
   * v 恒等于 c，图表值域统一按 close 算，切周期时 Y 轴不跳。
   */
  function aggregate(bars, period) {
    const list = Array.isArray(bars) ? bars : [];
    if (!period || period === 'D' || period === 'd') return list.slice();
    const out = [];
    let curKey = null;
    let cur = null;
    for (const b of list) {
      const v = Number(b && b.v);
      if (!Number.isFinite(v)) continue;
      const key = periodKey(b.t, period);
      if (key !== curKey) {
        if (cur) out.push(cur);
        curKey = key;
        cur = { t: b.t, s: b.t, o: v, h: v, l: v, c: v, v };
      } else {
        cur.t = b.t;
        cur.h = Math.max(cur.h, v);
        cur.l = Math.min(cur.l, v);
        cur.c = v;
        cur.v = v;
      }
    }
    if (cur) out.push(cur);
    return out;
  }

  /** 时间键 → UTC 毫秒（月频 t='YYYY-MM' 取当月 1 日） */
  function tMs(t) {
    const s = String(t || '');
    if (/^\d{4}-\d{2}$/.test(s)) return Date.parse(`${s}-01T00:00:00Z`);
    return Date.parse(`${s}T00:00:00Z`);
  }

  /** 按区间切片；'all' 原样返回 */
  function sliceRange(bars, rangeId, nowMs) {
    const list = Array.isArray(bars) ? bars : [];
    const r = RANGES.find((x) => x.id === rangeId);
    if (!r || !r.days) return list.slice();
    const now = Number(nowMs) || Date.now();
    const from = now - r.days * 86400000;
    return list.filter((b) => tMs(b.t) >= from);
  }

  /** 该区间至少 2 个点才画（1 个点画不出趋势）；月频指标 1 年通常只有 12 个点，够用 */
  function rangeUsable(bars, rangeId, nowMs) {
    return sliceRange(bars, rangeId, nowMs).length >= 2;
  }

  // 3.16.2（审查 L-01）：经济含义方向。优先读 index.json 的 betterWhen，
  // 缺失时按 key 兜底（防止老缓存 index 与新脚本混用时退回符号着色）。
  const BETTER_WHEN = {
    cpi: 'down', pmi: 'up', cn_ppi: 'down', cn_unemployment: 'down',
    us_cpi: 'down', us_ppi: 'down', us_ism: 'up', us_nfp: 'up',
    us_unemployment: 'down', us_adp: 'up', social_financing: 'up',
  };

  function betterWhenOf(item) {
    if (!item) return null;
    if (item.betterWhen === 'up' || item.betterWhen === 'down') return item.betterWhen;
    return BETTER_WHEN[item.key] || null;
  }

  /**
   * 涨跌色语义（L-01；3.16.3 调整）：有 betterWhen 时输出 good（绿，有利）/ bad（红，不利）；
   * 不判好坏的指标（国债收益率、两融余额）输出 neu（中性灰）。
   *
   * 3.16.2 让它们沿用红涨绿跌符号色，结果同一屏里「绿」有两种相反含义
   * （跌了所以绿 / 变好了所以绿），读者无从分辨。现在红绿只表达好/坏一种含义，
   * 方向中立指标一律中性灰，涨跌方向由文案里的 + / - 自带。
   */
  function changeDir(diff, betterWhen) {
    if (!Number.isFinite(diff) || Math.abs(diff) < 1e-9) return 'flat';
    if (betterWhen === 'up') return diff > 0 ? 'good' : 'bad';
    if (betterWhen === 'down') return diff > 0 ? 'bad' : 'good';
    return 'neu';
  }

  /** 3.16.2（L-03）：展示单位统一：万 → 万人；底层数据仍保留「万」，不改数据契约 */
  function fmtUnit(unit) {
    const u = String(unit || '');
    return u === '万' ? '万人' : u;
  }

  function fmtNum(v, decimals) {
    const d = Number.isFinite(decimals) ? decimals : 2;
    return Number(v).toLocaleString('zh-CN', {
      minimumFractionDigits: d, maximumFractionDigits: d,
    });
  }

  function fmtValue(v, item) {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
    const unit = fmtUnit(item && item.unit);
    return fmtNum(Number(v), item && item.decimals) + unit;
  }

  /**
   * 环比文案（L-02/L-03；3.16.3 调整）：
   * - pp（百分点）至少两位小数，且不高于该指标自身精度：失业率（1 位）写 -0.10pp，
   *   收益率（4 位）仍写 -0.0160pp，不再出现同屏 1 位 / 2 位混排；
   * - 差值为 0 写「持平」，不再出现「±0.0pp」这种既非正也非负的写法；
   * - 相对百分比不再塞进正文行（3.16.2 的密度取舍保留），改由 fmtChange 单独返回 rel，
   *   由卡片决定放哪：3.16.3 挂在 title 上；3.16.4 起两融 / 社融增量这两项内联进正文行 ——
   *   两融 22,300 亿上 -9.90 亿，没有相对量级读者读不出变化大小。
   */
  function fmtChange(item) {
    const a = item && item.latest && Number(item.latest.v);
    const b = item && item.prev && Number(item.prev.v);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
    const diff = a - b;
    const unit = (item && item.unit) || '';
    const shownUnit = fmtUnit(unit);
    const dec = Number.isFinite(item.decimals) ? item.decimals : 2;
    if (Math.abs(diff) < 1e-9) return { text: '持平', dir: 'flat', diff, rel: '' };
    const sign = diff > 0 ? '+' : '';
    let text;
    if (unit === '%') {
      text = `${sign}${diff.toFixed(Math.max(2, dec))}pp`;
    } else if (unit === '') {
      text = `${sign}${diff.toFixed(dec)}`;
    } else {
      text = `${sign}${fmtNum(diff, dec)}${shownUnit}`;
    }
    let rel = '';
    if (unit !== '%' && unit !== '' && b) {
      rel = `（${diff >= 0 ? '+' : ''}${((diff / b) * 100).toFixed(2)}%）`;
    }
    return { text, dir: changeDir(diff, betterWhenOf(item)), diff, rel };
  }

  /** 所属期文案：日频原样，月频 `2026-10` → `2026年10月` */
  function fmtPeriod(t, freq) {
    const s = String(t || '');
    if (freq === 'M' && /^\d{4}-\d{2}$/.test(s)) {
      return `${s.slice(0, 4)}年${Number(s.slice(5, 7))}月`;
    }
    return s;
  }

  /** 图下口径说明 */
  function noteOf(item) {
    if (!item) return '';
    if (item.key === 'margin') {
      return '两融余额：沪深两市融资融券余额合计（亿元）。交易所 T+1 晚间发布，最新一条通常滞后一个交易日。';
    }
    if (item.key === 'us10y') {
      return '10Y 美债收益率（%）：美国 10 年期国债到期收益率，美股收盘后定稿（北京时间次日凌晨）。';
    }
    if (item.key === 'social_financing') {
      return '社融增量：当月社会融资规模增量（亿元），是月度流量、不是存量；正值表示当月净增。';
    }
    if (item.key === 'cpi') return 'CPI 同比：全国居民消费价格指数同比涨幅（%），所属期为统计月份。';
    if (item.key === 'pmi') return '制造业 PMI：国家统计局制造业采购经理指数，50 为荣枯线；所属期为统计月份。';
    // 3.15.0：新增的 8 个中美月度指标
    if (item.key === 'cn_ppi') return '中国 PPI 同比：工业生产者出厂价格指数同比涨幅（%），所属期为统计月份。';
    if (item.key === 'cn_unemployment') return '城镇调查失业率：全国城镇调查失业率（%），所属期为统计月份。';
    if (item.key === 'us_cpi') return '美国 CPI 同比：美国消费者价格指数同比涨幅（%），所属期为统计月份。';
    if (item.key === 'us_ppi') return '美国 PPI 同比：最终需求生产者价格指数同比涨幅（%），源为 FRED PPIFID；所属期为统计月份。';
    if (item.key === 'us_ism') return '美国 ISM 制造业 PMI：50 为荣枯线；所属期为统计月份。';
    if (item.key === 'us_nfp') return '美国新增非农：非农就业人数月度增量（万人），由美国劳工部发布；所属期为统计月份。';
    if (item.key === 'us_unemployment') return '美国失业率：美国劳工部 U-3 失业率（%），所属期为统计月份。';
    if (item.key === 'us_adp') return '美国 ADP 就业：ADP 全国就业报告的月度新增（万人），与企业调查口径的非农不同；所属期为统计月份。';
    // 兜底：以后新增的月度项至少不会在图下留空
    if (item.freq === 'M') return `${item.name}：月度指标，所属期为统计月份。`;
    return '';
  }

  window.MacroData = {
    RANGES, loadIndex, loadSeries, loadEventsIndex, loadEvents,
    sliceRange, rangeUsable, aggregate,
    fmtValue, fmtChange, fmtPeriod, noteOf, tMs,
    betterWhenOf, changeDir, fmtUnit,
  };
})();
