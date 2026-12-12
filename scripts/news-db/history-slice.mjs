// scripts/news-db/history-slice.mjs
// 历史新闻切片的纯函数：选条目、压字段、建索引（不碰磁盘、不碰数据库，便于离线测试）。
//
// 设计文档：docs/superpowers/specs/2026-11-02-history-news-design.md
//
// 为什么要压字段：单日文件是主要体积来源（365 天 × 几百条）。1 字母键 + 省略空字段，
// 实测把单日均值从 64 KB 压到 60 KB 以内；仍然保留可读性，出问题能直接打开看。

export const HISTORY_VERSION = 2;

// 2.4.19：统一新闻日（北京 08:00 起算，等价 UTC 日期）。实现见 assets/news-day.js。
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ND = require('../../assets/news-day.js');

// 来源权重：官方发布 > 一线财经 > 门户。只用于同日去重与封顶时的取舍，不改展示顺序。
const SOURCE_W = {
  中国人民银行: 7,
  美联储: 7,
  欧洲央行: 7,
  国家统计局: 7,
  华尔街见闻: 5,
  东方财富: 4,
  新浪财经: 3,
  中新网: 3,
};

const DAY_MS = 86400000;

/** epoch 秒 → 新闻日 'YYYY-MM-DD'（北京 08:00 起算；不依赖运行机器 TZ） */
export function beijingDay(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return '';
  return ND.newsDay(n * 1000);
}

/** 'YYYY-MM-DD' 加减天数（按 UTC 日历算，避免夏令时/时区影响） */
export function addDays(day, n) {
  const t = Date.parse(`${day}T00:00:00Z`) + n * DAY_MS;
  return new Date(t).toISOString().slice(0, 10);
}

/** 新闻今天（可注入 now 便于测试） */
export function beijingToday(now = Date.now()) {
  return ND.newsToday(now);
}

/**
 * 计算导出窗口。
 * 默认「到昨天为止的 N 天」：历史切片不含今天（今天还在增长，由 archive 负责）。
 * @returns {{from:string, to:string, days:number}}
 */
export function dayWindow({ days = 365, from = null, to = null, now = Date.now() } = {}) {
  const end = to || addDays(beijingToday(now), -1);
  const start = from || addDays(end, -(Math.max(1, Number(days) || 365) - 1));
  if (start > end) throw new Error(`窗口非法：from ${start} 晚于 to ${end}`);
  const n = Math.round((Date.parse(end + 'T00:00:00Z') - Date.parse(start + 'T00:00:00Z')) / DAY_MS) + 1;
  return { from: start, to: end, days: n };
}

/** 同日去重/封顶用的优先级分（不改展示顺序） */
export function scoreItem(row) {
  return (
    (SOURCE_W[row.source] || 0) * 10 +
    (row.content_status === 'full' ? 5 : row.content_status === 'summary' ? 3 : 0) +
    (row.kind === 'official' ? 5 : 0)
  );
}

/** 压成单日文件里的条目；空字段直接省略 */
export function packItem(row, summaryChars = 160) {
  const o = { i: row.id, t: String(row.title || '').replace(/\s+/g, ' ').trim() };
  const s = String(row.summary || '').replace(/\s+/g, ' ').trim().slice(0, summaryChars);
  if (s) o.s = s;
  if (row.url) o.u = row.url;
  if (row.channel) o.c = row.channel;
  if (row.source) o.o = row.source;
  if (row.kind === 'official') o.k = 'official';
  if (Number(row.published_ts) > 0) o.p = Number(row.published_ts);
  return o;
}

/**
 * archive 条目（全字段）→ 切片条目（单字母键）。
 *
 * 与 packItem 的差别只有两处，都是交接路径必须的：
 *   · **不截断摘要**：archive 的 summary 是当天全量里最长的那份，交接后再按 160 字削一遍
 *     就是二次降级；标题级切片本来就只展示标题，摘要留着是给搜索/复核用的。
 *   · 不改任何字段值，只压键名 —— 交接要能逐字段比对（channel / url / 摘要）。
 *
 * @param {object} it archive 日文件里的一条（id/title/summary/url/channel/source/kind/ts）
 */
export function archiveItemToSlice(it) {
  const o = { i: it.id, t: String(it.title || '').replace(/\s+/g, ' ').trim() };
  const s = String(it.summary || '').replace(/\s+/g, ' ').trim();
  if (s) o.s = s;
  if (it.url) o.u = it.url;
  if (it.channel) o.c = it.channel;
  if (it.source) o.o = it.source;
  if (it.kind === 'official') o.k = 'official';
  if (Number(it.ts) > 0) o.p = Number(it.ts);
  return o;
}

/**
 * 重叠日合并：history 已有条目**原样保留**，archive 只补 history 里没有的 id。
 *
 * 为什么不能「archive 覆盖 history」：重叠区间 archive 常常只是占位
 *（2026-08-20 archive 2 条 / history 1,195 条），覆盖就是把已补写的归档写薄。
 * 条数不变量：返回的 items.length ≥ max(history.length, archive.length)。
 *
 * @returns {{items:Array, added:number}} added = 从 archive 补进来的条数（0 表示无需写盘）
 */
export function mergeDaySlices(histItems = [], archItems = []) {
  const seen = new Set();
  const items = [];
  for (const x of histItems) {
    const id = x && x.i;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    items.push(x);
  }
  let added = 0;
  for (const raw of archItems) {
    const it = archiveItemToSlice(raw || {});
    if (!it.i || !it.t || seen.has(it.i)) continue;
    seen.add(it.i);
    items.push(it);
    added++;
  }
  // 与导出器一致：按发布时间降序（缺 p 的排最后，不参与时间判断）
  items.sort((a, b) => (Number(b.p) || 0) - (Number(a.p) || 0));
  return { items, added };
}

/**
 * 同一天的选取：先去重（同 hash 留优先级最高的一条），再按优先级封顶，最后按时间降序。
 * @param {Array} rows 同一天的全部条目
 * @returns {Array} 选中的原始行（未压缩）
 */
export function selectDayItems(rows, { limit = 400 } = {}) {
  const best = new Map();
  for (const r of rows) {
    if (!r || !(Number(r.published_ts) > 0)) continue;
    const key = r.hash || String(r.title || '').replace(/\s+/g, '').toLowerCase();
    if (!key) continue;
    const cand = { row: r, score: scoreItem(r), ts: Number(r.published_ts) };
    const prev = best.get(key);
    if (!prev || cand.score > prev.score || (cand.score === prev.score && cand.ts > prev.ts)) {
      best.set(key, cand);
    }
  }
  const picked = [...best.values()]
    .sort((a, b) => b.score - a.score || b.ts - a.ts)
    .slice(0, Math.max(1, Number(limit) || 400))
    .map((x) => x.row);
  return picked.sort((a, b) => Number(b.published_ts) - Number(a.published_ts));
}

/** 生成单日文件对象（不含 JSON 文本，便于先算体积） */
export function buildDayDoc(day, rows, { limit = 400, summaryChars = 160, generatedAt = '' } = {}) {
  const picked = selectDayItems(rows, { limit });
  const doc = {
    v: HISTORY_VERSION,
    d: day,
    n: picked.length,
  };
  if (generatedAt) doc.gen = generatedAt;
  doc.items = picked.map((r) => packItem(r, summaryChars));
  return doc;
}

/**
 * 早报元信息（`readBriefingMeta` 的一项）→ 索引日条目的早报字段。
 *
 * 两个导出器（`export-history.mjs` / `export-history-range.mjs`）都按同一份
 * `data/briefings` 重建索引；把字段映射收在这里，避免再出现「只搬 briefLine、
 * 漏掉 briefBackfill / briefAt」的静默丢标记。
 */
export function briefIndexFlags(brief) {
  if (!brief) return { hasBriefing: false, briefLine: '', source: '', briefBackfill: false, briefAt: '' };
  return {
    hasBriefing: true,
    briefLine: brief.briefLine || '',
    source: brief.source || '',
    briefBackfill: !!brief.backfill,
    briefAt: String(brief.at || ''),
  };
}

/**
 * 索引对象。days 传 [{d, n, b}]（b = 文件字节数），按日期降序。
 */
export function buildIndex(days, { generatedAt = '' } = {}) {
  const list = [...days]
    .filter((x) => x && x.d)
    .sort((a, b) => (a.d < b.d ? 1 : -1))
    .map((x) => {
      const o = {
        d: x.d,
        n: Number(x.n) || 0,
        b: Number(x.b) || 0,
        // 与 archive 的 index.json 同口径：默认 false；有早报才写 briefLine（≤80 字）
        hasBriefing: !!x.hasBriefing,
      };
      const line = String(x.briefLine || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (o.hasBriefing && line) o.briefLine = line;
      // 2.2.2：来源标记随索引透传；旧产物缺字段按 ai；2.3.0 起保留 draft
      if (o.hasBriefing) {
        o.source = x.source === 'rule' || x.source === 'draft' ? x.source : 'ai';
      }
      // 2.28.3：补写来源与生成时刻必须随重建透传。
      //   重导出是按切片目录整份重建索引的，若这里丢掉这两个字段，下一次
      //   `export-history*.mjs` 就会把 337 天的「补写」标签静默抹掉。
      if (o.hasBriefing && x.briefBackfill) o.briefBackfill = true;
      const at = String(x.briefAt || '').trim();
      if (o.hasBriefing && at) o.briefAt = at;
      return o;
    });
  const doc = { v: HISTORY_VERSION };
  if (generatedAt) doc.generatedAt = generatedAt;
  if (list.length) {
    doc.from = list[list.length - 1].d;
    doc.to = list[0].d;
    doc.total = list.reduce((a, x) => a + x.n, 0);
  } else {
    doc.from = '';
    doc.to = '';
    doc.total = 0;
  }
  doc.days = list;
  return doc;
}

/** 输出目录里的天文件名 → 日期（忽略 index.json 等） */
export function dayFromFilename(name) {
  const m = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(String(name || ''));
  return m ? m[1] : '';
}
