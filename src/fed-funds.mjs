// src/fed-funds.mjs
// 联邦基金利率长历史（3.8.0）：三段拼接 + 目标区间台阶 + FOMC 事件层 + 点阵图中位数。
//
// 三段（口径详见 docs/fed-funds-rate.md）：
//   A 1945–1954 纽约联储贴现率，**每年 1 个点**，虚线；末点 1954-06-30。
//   B 1954-07-07 起 Fed H.15 周均有效利率（DDP 的 RIFSPFF_N.WW），周频。
//   C 2000-07-03 起纽约联储 EFFR，日频，同时带目标区间上下限。
//   A→B 断线（口径与粒度同时切换）；B→C 不断线（同为有效利率，只是密度变化）。
//
// 为什么 A 段只有 10 个手工点：1954 年前没有任何免 key 的机器可读日频/月频源
//   （BIS CBPOL 的美国序列也从 1954-07-01 才开始），只能按年度维护并明确标注粒度。
//
// 纯函数在本文件（单测直接 import），网络抓取与写盘在 scripts/update-fed.mjs。

// 三段之间的两个切换日：前者断线，后者只换密度
export const BREAK_GAP_DATE = '1954-07-07';
export const BREAK_DENSITY_DATE = '2000-07-03';

// A 段：纽约联储贴现率，取「每年年末」+ 1954 年 6 月末收尾，共 10 点。
// 来源：Federal Reserve《Banking and Monetary Statistics, 1941–1970》贴现率表
//       （1942-10-17 起 1.00%，1948-01 至 1.25%、1948-08 至 1.50%，
//        1950-08 至 1.75%，1953-01 至 2.00%，1954 年内两次下调至 1.50%）。
// ⚠ 手工维护：这些值不来自抓取，改动需同时更新 docs/fed-funds-rate.md。
export const DISCOUNT_ANNUAL = [
  { t: '1945-12-31', v: 1.0 },
  { t: '1946-12-31', v: 1.0 },
  { t: '1947-12-31', v: 1.0 },
  { t: '1948-12-31', v: 1.5 },
  { t: '1949-12-31', v: 1.5 },
  { t: '1950-12-31', v: 1.75 },
  { t: '1951-12-31', v: 1.75 },
  { t: '1952-12-31', v: 1.75 },
  { t: '1953-12-31', v: 2.0 },
  { t: '1954-06-30', v: 1.5 },
];

export const SEGMENT_META = {
  discount: {
    label: '贴现率（年度）',
    granularity: '年度',
    freq: 'A',
    dashed: true,
    source: '纽约联储贴现率（手工维护，年度）',
  },
  h15: {
    label: '联邦基金有效利率（周均）',
    granularity: '周频',
    freq: 'W',
    dashed: false,
    source: 'Federal Reserve H.15（DDP）',
  },
  effr: {
    label: '联邦基金有效利率（日频）',
    granularity: '日频',
    freq: 'D',
    dashed: false,
    source: '纽约联储 EFFR',
  },
};

export const SEP_HORIZONS = ['当年', '+1年', '+2年', '+3年', '长期'];

const DAY_MS = 86400000;
const round2 = (v) => Number(Number(v).toFixed(2));
const round3 = (v) => Number(Number(v).toFixed(3));
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
export const dayMs = (t) => {
  const ms = Date.parse(`${String(t || '').slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : NaN;
};

// ── 解析 ──────────────────────────────────────────────────────────────

/**
 * DDP 的 CSV（H.15 weekly）。
 * 表头是若干元数据行，数据行长这样：`1954-07-07,1.13`（值和日期都可能带引号）。
 */
export function parseDdpCsv(text) {
  const bars = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^"?(\d{4}-\d{2}-\d{2})"?\s*,\s*"?(-?\d+(?:\.\d+)?)?"?/.exec(line.trim());
    if (!m) continue;
    const v = Number(m[2]);
    if (!Number.isFinite(v)) continue;
    bars.push({ t: m[1], v: round3(v) });
  }
  bars.sort((a, b) => a.t.localeCompare(b.t));
  return bars;
}

/**
 * 纽约联储 EFFR 接口（refRates 按日期倒序返回）。
 * 目标区间保留 targetRateFrom/To 的原始语义：2008-12-16 之前两者相等（单值），
 * 之后才是真正的区间 —— 这里不做任何「合并成一个数」的换算。
 */
export function parseEffrPayload(json) {
  const rows = (json && Array.isArray(json.refRates) ? json.refRates : []).slice();
  rows.sort((a, b) => String(a.effectiveDate || '').localeCompare(String(b.effectiveDate || '')));
  const effr = [];
  const target = [];
  let lastKey = '';
  for (const r of rows) {
    const t = String(r.effectiveDate || '');
    if (!isDate(t)) continue;
    const v = Number(r.percentRate);
    if (Number.isFinite(v)) effr.push({ t, v: round3(v) });
    const from = Number(r.targetRateFrom);
    const toRaw = Number(r.targetRateTo);
    if (!Number.isFinite(from)) continue;
    const to = Number.isFinite(toRaw) ? toRaw : from;
    const key = `${from}-${to}`;
    if (key !== lastKey) {              // 只在区间变化时落一点 → 前端画台阶
      target.push({ t, from: round3(from), to: round3(to) });
      lastKey = key;
    }
  }
  return { effr, target };
}

// ── 三段拼接 ──────────────────────────────────────────────────────────

function normalizeBars(list) {
  const map = new Map();
  for (const b of Array.isArray(list) ? list : []) {
    const t = String((b && b.t) || '').slice(0, 10);
    const v = Number(b && b.v);
    if (!isDate(t) || !Number.isFinite(v)) continue;
    map.set(t, { t, v: round3(v) });
  }
  return [...map.values()].sort((a, b) => a.t.localeCompare(b.t));
}

function normalizeTarget(list) {
  const map = new Map();
  for (const b of Array.isArray(list) ? list : []) {
    const t = String((b && b.t) || '').slice(0, 10);
    const from = Number(b && b.from);
    const toRaw = Number(b && b.to);
    if (!isDate(t) || !Number.isFinite(from)) continue;
    const to = Number.isFinite(toRaw) ? Math.max(from, toRaw) : from;
    map.set(t, { t, from: round3(from), to: round3(to) });
  }
  return [...map.values()].sort((a, b) => a.t.localeCompare(b.t));
}

/** 某一天的目标区间（取该日之前最近一次台阶；没有则 null） */
export function targetAt(target, t) {
  const ms = dayMs(t);
  if (!Number.isFinite(ms)) return null;
  let hit = null;
  for (const step of Array.isArray(target) ? target : []) {
    if (dayMs(step.t) <= ms) hit = step; else break;
  }
  return hit;
}

/**
 * 拼成前端直接可画的一份文档。
 *
 * @param {{discount?:Array, weekly?:Array, effr?:Array, target?:Array,
 *          weeklySource?:string, generatedAt?:string}} opts
 * @returns {{generatedAt:string, unit:string, decimals:number, segments:Array,
 *            breaks:Array, target:Array, bandFrom:string|null, latest:object|null}}
 */
export function buildRates(opts) {
  const o = opts || {};
  const generatedAt = o.generatedAt || new Date().toISOString();
  const weeklySource = o.weeklySource === 'bis' ? 'bis' : 'ddp';

  // 三段严格不重叠：A 段末点必须早于 1954-07-07，B 段早于 2000-07-03，C 段从 2000-07-03 起
  const discountBars = normalizeBars(o.discount || DISCOUNT_ANNUAL).filter((b) => b.t < BREAK_GAP_DATE);
  const weeklyBars = normalizeBars(o.weekly || [])
    .filter((b) => b.t >= BREAK_GAP_DATE && b.t < BREAK_DENSITY_DATE);
  const effrBars = normalizeBars(o.effr || []).filter((b) => b.t >= BREAK_DENSITY_DATE);
  const target = normalizeTarget(o.target || []);

  const mk = (id, bars, extra) => {
    const meta = SEGMENT_META[id];
    return {
      id,
      label: (extra && extra.label) || meta.label,
      granularity: (extra && extra.granularity) || meta.granularity,
      freq: meta.freq,
      dashed: !!(extra && extra.dashed !== undefined ? extra.dashed : meta.dashed),
      source: (extra && extra.source) || meta.source,
      from: bars.length ? bars[0].t : null,
      to: bars.length ? bars[bars.length - 1].t : null,
      count: bars.length,
      bars,
    };
  };

  const segments = [
    mk('discount', discountBars),
    mk('h15', weeklyBars, weeklySource === 'bis'
      ? { label: '联邦基金有效利率（BIS 回填）', granularity: '日频（BIS 回填）', source: 'BIS CBPOL（DDP 不可用时的兜底）' }
      : null),
    mk('effr', effrBars),
  ];

  const hasTail = weeklyBars.length > 0 || effrBars.length > 0;
  const breaks = [
    {
      t: BREAK_GAP_DATE,
      kind: 'gap',
      from: 'discount',
      to: weeklyBars.length ? 'h15' : 'effr',
      closed: false,
      label: '贴现率 → 有效利率',
      note: '口径与粒度同时切换（年度 → 周频），此处断线、不连线',
      active: discountBars.length > 0 && hasTail,
    },
    {
      t: BREAK_DENSITY_DATE,
      kind: 'density',
      from: 'h15',
      to: 'effr',
      closed: true,
      label: '周频 → 日频',
      note: '同为有效利率，无台阶，只是密度从周均变日频',
      active: weeklyBars.length > 0 && effrBars.length > 0,
    },
  ];

  // 目标区间从哪一天开始「由线变带」：第一天 from < to
  const bandStep = target.find((s) => s.to > s.from) || null;
  const bandFrom = bandStep ? bandStep.t : null;

  const lastEffr = effrBars.length ? effrBars[effrBars.length - 1] : null;
  const lastWeekly = weeklyBars.length ? weeklyBars[weeklyBars.length - 1] : null;
  const last = lastEffr || lastWeekly || (discountBars.length ? discountBars[discountBars.length - 1] : null);
  const latest = last ? {
    t: last.t,
    v: last.v,
    granularity: lastEffr ? '日频' : (lastWeekly ? '周频' : '年度'),
    targetFrom: targetAt(target, last.t)?.from ?? null,
    targetTo: targetAt(target, last.t)?.to ?? null,
  } : null;

  return {
    generatedAt,
    unit: '%',
    decimals: 2,
    segments,
    breaks,
    target,
    bandFrom,
    latest,
  };
}

// ── FOMC 事件 ─────────────────────────────────────────────────────────

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * fomccalendars.htm：一个页面含当年 + 上一年 + 次年计划。
 * 按「NNNN FOMC Meetings」切年份，再按会议块的月份格子切场次 ——
 * 不能按外层 div 切（斑马纹会议的月份格子自带 fomc-meeting--shaded，会被拆成两半）。
 */
export function parseFomcCalendar(html) {
  const events = [];
  const yearParts = String(html || '').split(/(\d{4})\s*FOMC\s+Meetings/i);
  for (let i = 1; i < yearParts.length; i += 2) {
    const year = Number(yearParts[i]);
    const body = yearParts[i + 1] || '';
    if (!year) continue;
    for (const chunk of body.split(/<div class="[^"]*fomc-meeting__month/).slice(1)) {
      const monthName = (chunk.match(/<strong>([A-Za-z/]+)<\/strong>/) || [])[1] || '';
      const dateStr = (chunk.match(/fomc-meeting__date[^>]*>\s*([^<]+)</) || [])[1] || '';
      const stampDay = (dateStr.match(/\d{1,2}/g) || []).pop();
      const monthIdx = MONTHS.findIndex((x) => monthName.startsWith(x.slice(0, 3))) + 1;
      if (!stampDay || !monthIdx) continue;
      const statement = (chunk.match(/monetary(\d{8})a\.htm/) || [])[1] || '';
      const implNote = (chunk.match(/monetary(\d{8})a1\.htm/) || [])[1] || '';
      const sep = (chunk.match(/fomcprojtabl(\d{8})\.htm/) || [])[1] || '';
      const presHref = (chunk.match(/href="(\/monetarypolicy\/fomc[a-z]*\d{8}\.htm)"/) || [])[1] || '';
      const decision = statement || sep || presHref.replace(/\D/g, '');
      const date = decision
        ? `${decision.slice(0, 4)}-${decision.slice(4, 6)}-${decision.slice(6, 8)}`
        : `${year}-${String(monthIdx).padStart(2, '0')}-${String(stampDay).padStart(2, '0')}`;
      events.push({
        date,
        scheduled: !decision,          // true = 日历上还没开的会议（无声明/SEP 链接）
        sep: !!sep,
        statementUrl: statement ? `https://www.federalreserve.gov/newsevents/pressreleases/monetary${statement}a.htm` : '',
        sepUrl: sep ? `https://www.federalreserve.gov/monetarypolicy/fomcprojtabl${sep}.htm` : '',
        presUrl: presHref ? `https://www.federalreserve.gov${presHref}` : '',
        implUrl: implNote ? `https://www.federalreserve.gov/newsevents/pressreleases/monetary${implNote}a1.htm` : '',
        from: 'calendar',
      });
    }
  }
  return dedupeByDate(events);
}

/** fomchistorical<year>.htm：只有会议标题 + 声明链接，日期从声明的时间戳取 */
export function parseHistoricalMeetings(html, year) {
  const out = [];
  const seen = new Set();
  const re = /monetary(\d{8})a\.htm/g;
  let m;
  while ((m = re.exec(String(html || '')))) {
    const stamp = m[1];
    if (stamp.slice(0, 4) !== String(year) || seen.has(stamp)) continue;
    seen.add(stamp);
    out.push({
      date: `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)}`,
      scheduled: false,
      sep: false,
      statementUrl: `https://www.federalreserve.gov/newsevents/pressreleases/monetary${stamp}a.htm`,
      sepUrl: '',
      presUrl: '',
      implUrl: '',
      from: 'historical',
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * 从 Fed 的 RSS 里捞「FOMC statement」发布日期，用于补日历没覆盖到的会议。
 * pubDate 是美东下午，UTC 可能已是次日，所以按美东日期归日。
 */
export function statementDatesFromRss(xml) {
  const out = [];
  const items = String(xml || '').split(/<item[\s>]/i).slice(1);
  const etDay = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  });
  for (const it of items) {
    const title = (it.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '';
    if (!/FOMC statement/i.test(title)) continue;
    const pub = (it.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '';
    const link = ((it.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '').trim();
    const ms = Date.parse(pub);
    if (!Number.isFinite(ms)) continue;
    const date = etDay.format(new Date(ms));
    out.push({ date, scheduled: false, sep: false, statementUrl: link, sepUrl: '', presUrl: '', implUrl: '', from: 'rss' });
  }
  return out;
}

function dedupeByDate(events) {
  const seen = new Set();
  return (Array.isArray(events) ? events : [])
    .filter((e) => {
      if (!isDate(e && e.date)) return false;
      if (seen.has(e.date)) return false;
      seen.add(e.date);
      return true;
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** 多来源合并：同一天以「信息更全」的那条为准（有声明链接 / 确认开过会 / 有 SEP） */
export function mergeEvents(...lists) {
  const map = new Map();
  for (const list of lists) {
    for (const e of Array.isArray(list) ? list : []) {
      if (!isDate(e && e.date)) continue;
      const prev = map.get(e.date);
      if (!prev) { map.set(e.date, { ...e }); continue; }
      map.set(e.date, {
        ...prev,
        ...e,
        sep: !!(prev.sep || e.sep),
        scheduled: !!(prev.scheduled && e.scheduled),
        statementUrl: e.statementUrl || prev.statementUrl,
        sepUrl: e.sepUrl || prev.sepUrl,
        presUrl: e.presUrl || prev.presUrl,
        implUrl: e.implUrl || prev.implUrl,
      });
    }
  }
  return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** 按可见时间窗过滤事件（含未开的未来会议） */
export function filterEventsByRange(events, fromMs, toMs) {
  const f = Number(fromMs);
  const t = Number(toMs);
  return (Array.isArray(events) ? events : []).filter((e) => {
    const ms = dayMs(e && e.date);
    return Number.isFinite(ms) && ms >= f && ms <= t;
  });
}

/** 事件文档（写盘用） */
export function eventsDoc(events, generatedAt, extra) {
  const list = dedupeByDate(events);
  return {
    generatedAt: generatedAt || new Date().toISOString(),
    source: 'Federal Reserve（fomccalendars.htm + fomchistorical<year>.htm + RSS）',
    count: list.length,
    future: list.filter((e) => e.scheduled).length,
    ...(extra || {}),
    events: list,
  };
}

// ── 点阵图（SEP） ─────────────────────────────────────────────────────

/** 官网表格给的是 1 位小数的中位数；点阵图的最小刻度是 1/8pp，取整到同一格 */
export function roundToEighth(v) {
  if (!Number.isFinite(Number(v))) return null;
  const r = Math.round(Number(v) * 8) / 8;
  return Object.is(r, -0) ? 0 : Number(r.toFixed(3));
}

/** 从「取值 → 点数」的分布里算中位数（偶数个取中间两数的平均） */
export function medianFromBins(bins) {
  const entries = (bins instanceof Map ? [...bins.entries()] : Object.entries(bins || {}))
    .map(([k, c]) => [Number(k), Number(c)])
    .filter(([v, c]) => Number.isFinite(v) && Number.isFinite(c) && c > 0)
    .sort((a, b) => a[0] - b[0]);
  const arr = [];
  for (const [v, c] of entries) for (let i = 0; i < Math.round(c); i++) arr.push(v);
  const n = arr.length;
  if (!n) return null;
  return n % 2 ? arr[(n - 1) / 2] : (arr[n / 2 - 1] + arr[n / 2]) / 2;
}

/**
 * SEP 页面 HTML 里当前这次预测的中位数。
 *
 * ⚠ 三个坑（都实测过）：
 *   1. 同一行的「区间」单元格也是 class="data"，内容是 `3.6–4.1` ——
 *      必须按表头分组过滤（中位数组是 `xt1a2` 或 `xa2`，central tendency / range 是 a3 / a4）。
 *   2. 中位数有**两行**（本次 / 上一期 projection），所以只看 `</tr>` 之前的那一行。
 *   3. 视野数是 4 或 5 个（年中会议只有当年 + 2 年 + 长期），不能写死 5。
 */
export function sepMediansFromHtml(html) {
  const src = String(html || '');
  const i = src.indexOf('Federal funds rate');
  if (i < 0) return null;
  const end = src.indexOf('</tr>', i);
  const row = src.slice(i, end > 0 ? end : i + 4000);
  const nums = [...row.matchAll(/<td class="data" headers="([^"]*)">\s*([\d.]+)\s*</g)]
    .filter((m) => /(?:^|\s)(?:xt1a2|xa2)(?:\s|$)/.test(m[1]))
    .map((m) => Number(m[2]))
    .filter((v) => Number.isFinite(v));
  return nums.length >= 4 ? nums : null;
}

/**
 * 点阵图文档：每期 5 个视野的「分布 + 中位数」，并保留官网 HTML 的中位数用于校验。
 * periods 由 scripts/sep-dots.py 产出（Python 侧只做矢量点 → 分布，校验放在这里）。
 */
export function dotsDoc(periods, generatedAt) {
  const list = (Array.isArray(periods) ? periods : [])
    .filter((p) => p && isDate(p.date) && Array.isArray(p.horizons))
    .map((p) => ({
      date: p.date,
      pdf: p.pdf || '',
      page: p.page || null,
      horizons: p.horizons.map((h, i) => ({
        key: h.key || `h${i}`,
        label: h.label || SEP_HORIZONS[i] || `视野${i + 1}`,
        n: Number(h.n) || 0,
        // 中位数可能落在两个 1/8 格中间（偶数个参与者），不能强行取整到 1/8
        median: Number.isFinite(Number(h.median)) ? Number(Number(h.median).toFixed(4)) : null,
        bins: h.bins || {},
      })),
      htmlMedians: Array.isArray(p.htmlMedians) ? p.htmlMedians.map(Number) : null,
      matchesHtml: p.matchesHtml === undefined ? null : !!p.matchesHtml,
      medianError: Number.isFinite(Number(p.medianError)) ? Number(p.medianError) : null,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return {
    generatedAt: generatedAt || new Date().toISOString(),
    precision: 0.125,
    method: 'SEP PDF Figure 2 矢量点提取：圆心 y → 利率线性拟合，残差 <0.01pp，按 1/8pp 取整',
    periods: list,
  };
}

/**
 * 点阵图算出的中位数与官网 HTML 的中位数是否一致。
 * 官网只给 1 位小数，点阵图的格是 1/8pp，所以判定标准是「差值不超过半格（0.0625）」。
 */
export function dotsMedianMatches(period) {
  const html = (period && period.htmlMedians) || null;
  const hz = (period && period.horizons) || [];
  if (!html || html.length < hz.length || !hz.length) return false;
  return hz.every((h, i) => Math.abs(Number(html[i]) - Number(h.median)) <= 0.0625 + 1e-9);
}

export const DAY = DAY_MS;
