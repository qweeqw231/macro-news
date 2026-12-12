// src/graph-build.mjs
// 3.10.0：热点图谱的**机械层** —— 纯函数，不读盘、不读网络、不读系统时钟。
//
// 输入全部是已落盘的静态数据（由 scripts/build-graph.mjs 读出来传进来）：
//   · 当日归档条目 data/archive/<day>.json 的 items
//   · 前一新闻日的图谱归档 data/graph/day/<prev>.json（没有就是 null）
//   · 16 个标的的日线（data/kline/<key>.json 或 data/macro/us10y.json）
//   · 两份人工资产 src/graph-themes.mjs / src/graph-transmissions.mjs
// 唯一的「时间」是调用方传进来的 now —— 它只决定 generatedAt / archivedAt / backfillAt
// 三个时间戳与「生成日 vs 归档日」的补写判定，不参与任何数值口径。
//
// 验收判据（tests/graph-build.test.mjs 直接断言）：
//   同一输入跑两次，除 generatedAt / archivedAt / backfillAt 之外序列化结果逐字节相同。
//
// 阈值 / 窗口 / 权重一律是下面的顶层常量（§1.1），改任何一个都要升 CALC_VERSION。

import { addDays, newsDayStart, newsToday } from './news-day.mjs';
import { THEMES, THEME_BY_KEY } from './graph-themes.mjs';
import { INSTRUMENTS, TRANSMISSIONS, CORRELATIONS } from './graph-transmissions.mjs';

// ── 口径版本与 schema ──────────────────────────────────────────────────────
/** 口径版本：词表/阈值/事件取法/相关性窗口变化 ⇒ minor +1；schema 字段增删改 ⇒ major +1 */
export const CALC_VERSION = 'g1.0.0';
export const SCHEMA_ID = 'macro-news/graph-day@1';
export const INDEX_SCHEMA_ID = 'macro-news/graph-index@1';
export const DAY_DEFINITION = '新闻日 = 北京 08:00 → 次日 08:00（src/news-day.mjs）';
export const DISCLAIMER = '图谱为新闻与行情的派生视图，不构成投资建议';

// ── 阈值 / 窗口 / 上限（全部顶层常量）──────────────────────────────────────
export const STATUS_DELTA_PCT = 15;          // |涨跌幅| ≥ 15% 才算升温/降温（含边界）
export const STATUS_TOP_RANK = 10;           // 「新进前十」的门槛
export const STATUS_PRIORITY = ['新上榜', '新进前十', '升温', '降温'];  // 裁剪时只留最靠前的一个
export const EVENTS_PER_THEME = 3;           // 每主题代表事件条数
export const EVENTS_MAX_PER_DAY = 40;        // 全天事件节点上限
export const RHO_WINDOWS = { rhoShort: 20, rhoMid: 60, rhoLong: 250 };  // 交易日
export const RHO_MIN_OVERLAP = 20;           // 重叠点 < 20 ⇒ 全窗口 null 且不出边
export const SOURCES_TOP_N = 5;              // 裁剪时 sources{} 只留 Top 5
export const NOTE_MAX_CHARS = 40;            // 裁剪时相关边 note 的截断长度
export const ARCHIVE_MAX_BYTES = 60 * 1024;  // 单日归档体积上限（§2.2 实测 24 KB 的 2.5 倍余量）
export const RETENTION_DAYS = 180;           // 工作树只留最近 180 个新闻日
export const SHARE_DECIMALS = 2;
export const CHG_DECIMALS = 2;
export const RHO_DECIMALS = 3;
export const DAY_HOURS = 24;
/**
 * 来源权重：事件 weight = 命中词数 × 来源权重。
 * 当前**全部为 1** —— 原型没有留下权重表，凭空给某些源加权只会让排名不可审计。
 * 需要调权时改这张表并升 CALC_VERSION minor（已归档的旧日不重算）。
 */
export const SOURCE_WEIGHTS = Object.freeze({ __default: 1 });

/** 本期实现的粒度只有 day；其余三种只在索引里占位（§7） */
export const GRANULARITIES = ['day', 'week', 'month', 'year'];
export const GRANULARITY_DIRS = { day: 'day', week: 'week', month: 'month', year: 'year' };

// ── 小工具 ────────────────────────────────────────────────────────────────
/** 四舍五入到 d 位；非有限值返回 null；-0 归一成 0（避免 JSON 里出现 "-0"） */
export function round(v, d) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const f = 10 ** d;
  const r = Math.round(v * f) / f;
  return Object.is(r, -0) ? 0 : r;
}

/** epoch ms / Date / ISO 串 → epoch ms */
export function toMs(now) {
  if (now instanceof Date) return now.getTime();
  if (typeof now === 'number') return now;
  const t = Date.parse(String(now));
  if (!Number.isFinite(t)) throw new Error(`无法解析时间：${now}`);
  return t;
}

/** epoch ms → 北京时间 ISO（+08:00），与站内其它产物一致 */
export function isoCN(ms) {
  const t = new Date(toMs(ms) + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return (
    `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}T` +
    `${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}+08:00`
  );
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function assertDay(day) {
  if (!DAY_RE.test(String(day || ''))) throw new Error(`新闻日必须是 YYYY-MM-DD：${day}`);
  return String(day);
}

// ── 主题命中 ──────────────────────────────────────────────────────────────
const ASCII_KW = /^[\x21-\x7e]+$/;
const kwRegexCache = new Map();

/**
 * 纯 ASCII 关键词要求两侧不是字母数字（"AI" 不命中 "RAID"、"Meta" 不命中 "metal"）；
 * 含中文的关键词按子串匹配。返回 null 表示「按子串匹配」。
 */
function kwRegex(kw) {
  if (!ASCII_KW.test(kw)) return null;
  let re = kwRegexCache.get(kw);
  if (!re) {
    const esc = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    re = new RegExp(`(?<![A-Za-z0-9])${esc}(?![A-Za-z0-9])`, 'i');
    kwRegexCache.set(kw, re);
  }
  return re;
}

/** 返回命中的关键词（去重后的词表顺序），一个都没命中返回空数组 */
export function matchKeywords(text, keywords) {
  const src = String(text || '');
  const out = [];
  for (const kw of keywords) {
    const re = kwRegex(kw);
    if (re ? re.test(src) : src.includes(kw)) out.push(kw);
  }
  return out;
}

/**
 * 多标签命中统计：一条新闻命中几个主题，就给几个主题各计 1。
 * 返回 Map<key, {key, heat, sources: Map<来源, 条数>, items: [{item, hits}]}>，
 * 命中 0 的主题 heat 为 0（调用方据此不进图）。
 */
export function countThemeHits(items, themes = THEMES) {
  const hits = new Map(themes.map((t) => [t.key, { key: t.key, heat: 0, sources: new Map(), items: [] }]));
  for (const it of items || []) {
    const text = `${it.title || ''}\n${it.summary || ''}`;
    for (const t of themes) {
      const matched = matchKeywords(text, t.keywords);
      if (!matched.length) continue;
      const h = hits.get(t.key);
      h.heat += 1;
      const src = it.source || '未知';
      h.sources.set(src, (h.sources.get(src) || 0) + 1);
      h.items.push({ item: it, hits: matched.length });
    }
  }
  return hits;
}

export function sourceWeight(source, table = SOURCE_WEIGHTS) {
  const w = table[source];
  return Number.isFinite(w) ? w : table.__default;
}

/**
 * 主题状态（可同时成立，按优先级顺序返回）：
 *   新上榜（prevHeat = 0）> 新进前十（rank ≤ 10 且 rankPrev > 10）> 升温 / 降温（|deltaPct| ≥ 15）。
 * prevHeat 为 null（没有可比的前一日）时返回空数组 —— 没有比较基准就不写状态，
 * 否则首日会把全部主题都标成「新上榜」。
 */
export function computeStatus({ heat, prevHeat, rank, rankPrev }) {
  if (prevHeat == null) return [];
  const out = [];
  if (prevHeat === 0) {
    out.push('新上榜');
  } else if (rank <= STATUS_TOP_RANK && rankPrev != null && rankPrev > STATUS_TOP_RANK) {
    out.push('新进前十');
  }
  if (prevHeat > 0) {
    const d = ((heat - prevHeat) / prevHeat) * 100;
    if (d >= STATUS_DELTA_PCT) out.push('升温');
    else if (d <= -STATUS_DELTA_PCT) out.push('降温');
  }
  return out;
}

// ── 事件节点 ──────────────────────────────────────────────────────────────
/**
 * 每主题取 weight 最高的 N 条（weight = 命中词数 × 来源权重，同分按 ts 倒序），
 * 主题内按标题去重（同标题取 weight 更高、其次更晚的那条），全天不超过 maxPerDay。
 * 主题按名次顺序分配配额（名次靠前的主题先拿满）。
 */
export function pickEvents({ hitsByTheme, rankedKeys, perTheme = EVENTS_PER_THEME, maxPerDay = EVENTS_MAX_PER_DAY, weights = SOURCE_WEIGHTS }) {
  const out = [];
  for (const key of rankedKeys) {
    const h = hitsByTheme.get(key);
    if (!h || !h.items.length) continue;
    const best = new Map();   // 标题 → 候选（同标题保留最优的一条）
    for (const { item, hits } of h.items) {
      const title = String(item.title || '').trim();
      if (!title) continue;
      const weight = round(hits * sourceWeight(item.source, weights), 2);
      const cand = { item, title, weight, hits };
      const cur = best.get(title);
      if (!cur || cand.weight > cur.weight || (cand.weight === cur.weight && Number(item.ts) > Number(cur.item.ts))) {
        best.set(title, cand);
      }
    }
    const cands = [...best.values()].sort((a, b) =>
      (b.weight - a.weight) ||
      (Number(b.item.ts) - Number(a.item.ts)) ||
      (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
    for (let i = 0; i < cands.length && i < perTheme; i++) {
      if (out.length >= maxPerDay) return out;
      const c = cands[i];
      out.push({
        id: `ev-${key}-${i + 1}`,
        layer: 'event',
        theme: key,
        rank: i + 1,
        title: c.title,
        url: c.item.url || null,
        source: c.item.source || '未知',
        ts: Number(c.item.ts) || null,
        time: c.item.time || null,
        weight: c.weight,
        hits: c.hits,
      });
    }
  }
  return out;
}

// ── 行情：bar 选取与涨跌 ───────────────────────────────────────────────────
/**
 * 规整日线：只认 {t, c}（收盘/最新值），丢弃非正数（对数收益要求 c > 0），
 * 按日期升序并去重（同日保留最后一条）。**不新造 08:00 切片**，一律以日线为准。
 */
export function normalizeBars(bars) {
  const byDate = new Map();
  for (const b of bars || []) {
    const t = typeof b?.t === 'string' ? b.t.slice(0, 10) : null;
    const c = Number(b?.c);
    if (!t || !DAY_RE.test(t) || !Number.isFinite(c) || c <= 0) continue;
    byDate.set(t, { t, c });
  }
  return [...byDate.values()].sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
}

/**
 * barDay = 日线里 ≤ 新闻日 的最后一根（休市顺延），prevClose 取它前面那一根。
 * 一根都没有 ⇒ null（调用方写 chg = null，不猜）。
 */
export function pickBar(bars, day) {
  let idx = -1;
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].t <= day) idx = i;
    else break;
  }
  if (idx < 0) return null;
  const bar = bars[idx];
  const prev = idx > 0 ? bars[idx - 1] : null;
  return { barDay: bar.t, close: bar.c, prevClose: prev ? prev.c : null };
}

/** 当日涨跌（%）：close(barDay) / close(前一根) - 1；缺前一根 ⇒ null */
export function chgOf({ close, prevClose }) {
  if (!Number.isFinite(close) || !Number.isFinite(prevClose) || prevClose <= 0) return null;
  return round((close / prevClose - 1) * 100, CHG_DECIMALS);
}

/** 传导验证：sign(chg) == expect ⇒ 对上；相反 ⇒ 背离；chg = 0 或缺失 ⇒ 中性 */
export function verdictFor(chg, expect) {
  if (chg == null || chg === 0) return '中性';
  return (chg > 0 ? 1 : -1) === expect ? '对上' : '背离';
}

// ── 相关性 ────────────────────────────────────────────────────────────────
/** 日收益 = close 对数收益；只取 ≤ upToDay 的 bar。返回 Map<日期, 对数收益> */
export function logReturnMap(bars, upToDay) {
  const m = new Map();
  let prev = null;
  for (const b of bars) {
    if (b.t > upToDay) break;
    if (prev && prev.c > 0 && b.c > 0) m.set(b.t, Math.log(b.c / prev.c));
    prev = b;
  }
  return m;
}

/** Pearson 相关系数；样本 < 2 或任一序列是常数 ⇒ null */
export function pearson(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return null;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const x = xs[i], y = ys[i];
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
  }
  const cov = sxy - (sx * sy) / n;
  const vx = sxx - (sx * sx) / n;
  const vy = syy - (sy * sy) / n;
  if (!(vx > 0) || !(vy > 0)) return null;
  return cov / Math.sqrt(vx * vy);
}

/**
 * 三个窗口的相关系数：取**最近** N 个重叠交易日。
 *   · 重叠点 < RHO_MIN_OVERLAP ⇒ 三个窗口全 null（调用方据此不出边）；
 *   · 某窗口的重叠点不足 N ⇒ 该窗口 null（样本不够就不给数，不拿短样本充数）。
 */
export function rhoWindows(mapA, mapB) {
  const dates = [...mapA.keys()].filter((d) => mapB.has(d)).sort();
  const overlap = dates.length;
  const out = { overlap, rhoShort: null, rhoMid: null, rhoLong: null };
  if (overlap < RHO_MIN_OVERLAP) return out;
  for (const [field, win] of Object.entries(RHO_WINDOWS)) {
    if (overlap < win) continue;
    const slice = dates.slice(overlap - win);
    const r = pearson(slice.map((d) => mapA.get(d)), slice.map((d) => mapB.get(d)));
    out[field] = round(r, RHO_DECIMALS);
  }
  return out;
}

const fmtRho = (v) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(2)}`);

/** 相关边的人话结论：固定模板拼出，不调模型（符号翻转 / 极端值 / 样本不足） */
export function correlationNote({ rhoShort, rhoMid, rhoLong, overlap }) {
  if (rhoShort == null) return `样本不足：仅 ${overlap} 个重叠交易日`;
  const parts = [];
  const nearZero = Math.abs(rhoShort) < 0.1 && (rhoLong == null || Math.abs(rhoLong) < 0.1);
  const flipped = rhoLong != null && !nearZero && rhoShort !== 0 && rhoLong !== 0
    && Math.sign(rhoShort) !== Math.sign(rhoLong);
  if (nearZero) {
    // 两个窗口都贴着 0：说「符号相反」会显得像有结构，其实只是噪声
    parts.push(`短长窗均接近零（20日 ${fmtRho(rhoShort)} / 250日 ${fmtRho(rhoLong)}）`);
  } else if (flipped) {
    parts.push(`短长窗符号相反（20日 ${fmtRho(rhoShort)} / 250日 ${fmtRho(rhoLong)}）`);
  } else if (Math.abs(rhoShort) >= 0.8) {
    parts.push(`短窗相关极强（20日 ${fmtRho(rhoShort)}）`);
  } else if (rhoLong != null && Math.abs(rhoLong) >= 0.8) {
    parts.push(`长窗高度相关（250日 ${fmtRho(rhoLong)}）`);
  } else if (rhoLong != null && Math.abs(rhoShort - rhoLong) >= 0.4) {
    parts.push(`短长窗差异大（20日 ${fmtRho(rhoShort)} / 250日 ${fmtRho(rhoLong)}）`);
  } else {
    const dir = rhoShort > 0 ? '同向' : rhoShort < 0 ? '反向' : '无相关';
    parts.push(`短窗${dir}（20日 ${fmtRho(rhoShort)}）`);
  }
  if (rhoMid == null || rhoLong == null) parts.push(`长窗样本不足（${overlap} 日）`);
  return parts.join('；');
}

// ── 覆盖度 ────────────────────────────────────────────────────────────────
/** count = 当日 items 数；hours = 24 小时里有多少个小时有条目；pct = hours / 24 × 100 */
export function coverageOf(items, day) {
  const startSec = newsDayStart(day) / 1000;
  const buckets = new Set();
  for (const it of items || []) {
    const ts = Number(it?.ts);
    if (!Number.isFinite(ts)) continue;
    const h = Math.floor((ts - startSec) / 3600);
    if (h >= 0 && h < DAY_HOURS) buckets.add(h);
  }
  const hours = buckets.size;
  return { count: (items || []).length, hours, pct: round((hours / DAY_HOURS) * 100, 2) };
}

// ── 日粒度归档 ────────────────────────────────────────────────────────────
/**
 * 生成一个新闻日的图谱归档（纯函数）。
 *
 * @param {object} o
 * @param {string} o.day                 新闻日键 YYYY-MM-DD
 * @param {object[]} o.items             当日归档条目（data/archive/<day>.json 的 items）
 * @param {object|null} [o.prev]         前一新闻日的图谱归档（没有 / 口径不同 ⇒ 视为不可比）
 * @param {Record<string,{name?:string,bars?:{t:string,c:number}[]}>} [o.series]
 *        标的日线：key → { name（取自数据文件）, bars[{t, c}] }
 * @param {number|Date|string} o.now     生成时刻（只用于时间戳与补写判定）
 * @returns {object} 归档 JSON（已按 §2.4 裁剪）
 */
export function buildDayArchive({ day, items = [], prev = null, series = {}, now }) {
  day = assertDay(day);
  const nowMs = toMs(now);
  const generatedAt = isoCN(nowMs);
  // 补写判定（§4.3）：生成日 == 归档日 ⇒ 正常归档；生成日 > 归档日 ⇒ 补写。
  // 日常 09:10 的定时任务归档的是**刚结束**的新闻日，所以正常情况下就是「补写」。
  const backfill = newsToday(nowMs) > day;
  const backfillAt = backfill ? generatedAt : null;

  // 前一日只有同口径（calcVersion 一致）才拿来比较；口径不同不做静默混读（§4.6）
  const prevOk = !!prev && prev.calcVersion === CALC_VERSION && Array.isArray(prev.themes);
  const prevThemes = new Map(
    prevOk ? prev.themes.map((t) => [t.key, { heat: t.heat, share: t.share, rank: t.rank }]) : [],
  );

  // 主题层
  const hitsByTheme = countThemeHits(items, THEMES);
  const ranked = [...hitsByTheme.values()]
    .filter((h) => h.heat > 0)
    .sort((a, b) => (b.heat - a.heat) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const totalHits = ranked.reduce((s, h) => s + h.heat, 0);

  const themes = ranked.map((h, i) => {
    const def = THEME_BY_KEY.get(h.key);
    const rank = i + 1;
    const share = round((h.heat / totalHits) * 100, SHARE_DECIMALS);
    const p = prevOk ? prevThemes.get(h.key) : undefined;
    const prevHeat = prevOk ? (p ? p.heat : 0) : null;
    const rankPrev = p ? p.rank : null;
    const deltaPct = prevHeat > 0 ? round(((h.heat - prevHeat) / prevHeat) * 100, 2) : null;
    // deltaPp = 占比的百分点变化；有可比前一日就写实数（prevHeat = 0 时就是它自己的占比，
    // 这是「新上榜占了多少份额」而不是假持平），没有可比前一日才写 null。
    const deltaPp = prevOk ? round(share - (p ? p.share : 0), SHARE_DECIMALS) : null;
    const status = computeStatus({ heat: h.heat, prevHeat, rank, rankPrev });
    const sources = [...h.sources.entries()]
      .sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const top = sources.length ? sources[0][1] : 0;
    return {
      id: `th-${h.key}`,
      layer: 'theme',
      key: h.key,
      name: def.name,
      short: def.short,
      heat: h.heat,
      share,
      rank,
      rankPrev,
      deltaPct,
      deltaPp,
      status,
      topSourceShare: h.heat ? round((top / h.heat) * 100, SHARE_DECIMALS) : null,
      sources: Object.fromEntries(sources),
      events: [],
    };
  });
  const themeByKey = new Map(themes.map((t) => [t.key, t]));

  // 事件层
  const events = pickEvents({ hitsByTheme, rankedKeys: themes.map((t) => t.key) });
  for (const ev of events) themeByKey.get(ev.theme).events.push(ev.id);

  // 标的层
  const normalized = {};
  for (const def of INSTRUMENTS) {
    const s = series[def.key] || {};
    normalized[def.key] = normalizeBars(s.bars);
  }
  let anyBar = false;
  let instruments = INSTRUMENTS.map((def) => {
    const s = series[def.key] || {};
    const pick = pickBar(normalized[def.key], day);
    if (pick) anyBar = true;
    const chg = pick ? chgOf(pick) : null;
    return {
      id: `in-${def.key}`,
      layer: 'instrument',
      key: def.key,
      name: s.name || def.key,
      short: def.short,
      chg,
      barDay: pick ? pick.barDay : null,
      close: pick ? pick.close : null,
      prevClose: pick ? pick.prevClose : null,
    };
  });
  const instByKey = new Map(instruments.map((n) => [n.key, n]));

  // 传导层 / 互作用层（依赖标的层；整层缺行情时一起降级）
  let transmissions = [];
  let correlations = [];
  const degraded = [];
  if (anyBar) {
    transmissions = TRANSMISSIONS.map((t) => {
      const th = themeByKey.get(t.source);
      const ins = instByKey.get(t.target);
      const chg = ins ? ins.chg : null;
      return {
        id: `tr-${t.source}-${t.target}`,
        layer: 'transmission',
        source: `th-${t.source}`,
        target: `in-${t.target}`,
        theme: t.source,
        instrument: t.target,
        expect: t.expect,
        label: t.label,
        verdict: verdictFor(chg, t.expect),
        sourceHeat: th ? th.heat : 0,
        targetChg: chg,
        barDay: ins ? ins.barDay : null,
      };
    });
    const returns = {};
    for (const def of INSTRUMENTS) returns[def.key] = logReturnMap(normalized[def.key], day);
    for (const [a, b] of CORRELATIONS) {
      const r = rhoWindows(returns[a], returns[b]);
      if (r.overlap < RHO_MIN_OVERLAP) continue;   // 样本不足 ⇒ 不出边
      correlations.push({
        id: `co-${a}-${b}`,
        layer: 'correlation',
        source: `in-${a}`,
        target: `in-${b}`,
        a,
        b,
        rhoShort: r.rhoShort,
        rhoMid: r.rhoMid,
        rhoLong: r.rhoLong,
        overlap: r.overlap,
        note: correlationNote(r),
      });
    }
  } else {
    // 没有任何标的日线：只保留主题层 + 事件层。传导/互作用层依赖标的层，
    // 一并标成降级 —— 否则页面会给出两个「有开关但永远空白」的层（§2.5 要求置灰并说明）。
    instruments = [];
    degraded.push('instruments', 'transmissions', 'correlations');
  }

  // 与前一日的差异（新上榜 / 掉出 / 传导结论翻转）
  const deltas = { prevDay: prevOk ? prev.day : null, comparable: prevOk, newThemes: [], droppedThemes: [], flipped: [] };
  if (prevOk) {
    const curKeys = new Set(themes.map((t) => t.key));
    deltas.newThemes = themes.filter((t) => !prevThemes.has(t.key)).map((t) => t.key);
    deltas.droppedThemes = [...prevThemes.keys()].filter((k) => !curKeys.has(k)).sort();
    const prevVerdict = new Map((prev.transmissions || []).map((t) => [t.id, t.verdict]));
    deltas.flipped = transmissions
      .filter((t) => prevVerdict.has(t.id) && prevVerdict.get(t.id) !== t.verdict)
      .map((t) => ({ id: t.id, from: prevVerdict.get(t.id), to: t.verdict }));
  }

  const coverage = coverageOf(items, day);
  const doc = {
    schema: SCHEMA_ID,
    day,
    calcVersion: CALC_VERSION,
    generatedAt,
    archivedAt: generatedAt,
    backfill,
    backfillAt,
    meta: {
      granularity: 'day',
      type: 'day',
      from: day,
      to: day,
      fromAt: `${day}T08:00:00+08:00`,
      toAt: `${addDays(day, 1)}T08:00:00+08:00`,
      coverage,
      disclaimer: DISCLAIMER,
      degraded,
      trimmed: [],
      calcVersion: CALC_VERSION,
      archivedAt: generatedAt,
      backfill,
      backfillAt,
    },
    themes,
    events,
    instruments,
    transmissions,
    correlations,
    deltas,
  };
  return trimArchive(doc);
}

// ── 体积裁剪（§2.4：全自动、不询问）───────────────────────────────────────
/** 紧凑序列化：一行一个文件，便于 diff 与 delta */
export function serializeArchive(doc) {
  return `${JSON.stringify(doc)}\n`;
}

export function archiveBytes(doc) {
  return Buffer.byteLength(serializeArchive(doc), 'utf8');
}

function withEventsPerTheme(doc, per) {
  const events = doc.events.filter((e) => e.rank <= per);
  const keep = new Set(events.map((e) => e.id));
  return {
    ...doc,
    events,
    themes: doc.themes.map((t) => ({ ...t, events: t.events.filter((id) => keep.has(id)) })),
  };
}

function withSourcesTopN(doc, n) {
  return {
    ...doc,
    themes: doc.themes.map((t) => {
      const entries = Object.entries(t.sources).sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      if (entries.length <= n) return t;
      const head = entries.slice(0, n);
      const others = entries.slice(n).reduce((s, [, v]) => s + v, 0);
      return { ...t, sources: { ...Object.fromEntries(head), others } };
    }),
  };
}

function withNotesTruncated(doc, n) {
  return {
    ...doc,
    correlations: doc.correlations.map((c) => {
      const note = String(c.note || '');
      return note.length > n ? { ...c, note: `${note.slice(0, n - 1)}…` } : c;
    }),
  };
}

function withSingleStatus(doc) {
  return {
    ...doc,
    themes: doc.themes.map((t) => {
      if (t.status.length <= 1) return t;
      const top = STATUS_PRIORITY.find((s) => t.status.includes(s));
      return { ...t, status: top ? [top] : t.status.slice(0, 1) };
    }),
  };
}

function withDegradedLayers(doc) {
  return {
    ...doc,
    events: [],
    themes: doc.themes.map((t) => ({ ...t, events: [] })),
    transmissions: [],
    correlations: [],
    meta: { ...doc.meta, degraded: [...new Set([...doc.meta.degraded, 'events', 'transmissions', 'correlations'])] },
  };
}

/**
 * 单日超过 ARCHIVE_MAX_BYTES 时按 §2.4 的顺序裁，裁完仍超就继续下一档。
 * 裁剪结果写进 meta.trimmed，降级写进 meta.degraded。
 */
export function trimArchive(doc) {
  let out = doc;
  if (archiveBytes(out) <= ARCHIVE_MAX_BYTES) return out;
  // 同一档只记最终生效的那一档（events 3 → 2 → 1 只留 events:1，不留两条）
  const applied = {};
  const finish = (d) => ({
    ...d,
    meta: { ...d.meta, trimmed: Object.entries(applied).map(([k, v]) => `${k}:${v}`) },
  });

  // 1) 事件节点每主题 3 → 2 → 1
  for (const per of [2, 1]) {
    out = withEventsPerTheme(out, per);
    applied.events = per;
    if (archiveBytes(out) <= ARCHIVE_MAX_BYTES) return finish(out);
  }
  // 2) 主题 sources{} 只留 Top 5，其余合并为 others
  out = withSourcesTopN(out, SOURCES_TOP_N);
  applied.sources = SOURCES_TOP_N;
  if (archiveBytes(out) <= ARCHIVE_MAX_BYTES) return finish(out);
  // 3) 相关边 note 截断
  out = withNotesTruncated(out, NOTE_MAX_CHARS);
  applied.notes = NOTE_MAX_CHARS;
  if (archiveBytes(out) <= ARCHIVE_MAX_BYTES) return finish(out);
  // 4) 主题 status[] 只留优先级最高的 1 个
  out = withSingleStatus(out);
  applied.status = 1;
  if (archiveBytes(out) <= ARCHIVE_MAX_BYTES) return finish(out);
  // 5) 只保留主题层 + 标的层（降级写进 meta.degraded，不写进 trimmed）
  out = withDegradedLayers(out);
  return finish(out);
}

// ── recheck（唯一改写入口，§1.2）──────────────────────────────────────────
/**
 * 重算已归档日时套用：保留原 archivedAt，增加 recheckedAt / recheckReason。
 * 纯函数 —— 真正的落盘由 scripts/build-graph.mjs 做。
 */
export function applyRecheck(doc, { archivedAt, recheckedAt, reason }) {
  const patch = { archivedAt, recheckedAt, recheckReason: reason };
  return { ...doc, ...patch, meta: { ...doc.meta, archivedAt, recheckedAt, recheckReason: reason } };
}

// ── 索引（§7.2）───────────────────────────────────────────────────────────
/**
 * @param {object} o
 * @param {{day:string,status:'ok'|'pruned'|'degraded',file:string|null,bytes:number|null,
 *          archivedAt:string|null,calcVersion:string|null,backfill:boolean|null}[]} o.entries
 * @param {string} o.generatedAt
 */
export function buildIndex({ entries, generatedAt, calcVersion = CALC_VERSION }) {
  const items = [...entries].sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  const calcVersions = {};
  for (const e of items) {
    if (!e.file || !e.calcVersion) continue;
    calcVersions[e.calcVersion] = (calcVersions[e.calcVersion] || 0) + 1;
  }
  const latest = (items.find((e) => e.file) || {}).day || null;
  const off = (dir) => ({ enabled: false, dir, retention: null, latest: null, items: [] });
  return {
    schema: INDEX_SCHEMA_ID,
    generatedAt,
    dayDefinition: DAY_DEFINITION,
    calcVersion,
    calcVersions,
    granularities: {
      day: { enabled: true, dir: 'day', retention: RETENTION_DAYS, latest, items },
      week: off('week'),
      month: off('month'),
      year: off('year'),
    },
  };
}

// ── 粒度扩展位（§7.3：签名本期就定死）──────────────────────────────────────
/** 归档路径（仓库相对、POSIX 分隔）：day → data/graph/day/<day>.json */
export function archivePathFor(granularity, key) {
  const dir = GRANULARITY_DIRS[granularity];
  if (!dir) throw new Error(`未知粒度：${granularity}`);
  return `data/graph/${dir}/${key}.json`;
}

/** 周期粒度归档：本期只有签名，调用即抛错（脚本据此 exit 2，不产出空文件） */
export function buildPeriodArchive({ granularity, from, to } = {}) {
  throw new Error(`not implemented：本期只实现日粒度（granularity=${granularity}，from=${from}，to=${to}）`);
}
