// src/nasdaq.mjs
// 纳斯达克交易所官网行情接口适配器（api.nasdaq.com）—— 只用于「补历史日 K」。
//
// 背景（2026-12-08 实测，见 docs/nasdaq-source-assessment.md）：
//   · 东财 251.SOX 只转播到 2026-07-06（109 根），100.NDX100 只到 2019（1,928 根），
//     100.NDX 到 1991（8,891 根）；纳指官网 historical 给到 1988 / 1996 / 1994（有效值），
//     且同一天 OHLC 与东财、腾讯逐字段相等（差 0）⇒ 口径可直接对齐，只是更长。
//   · 纳指官网**没有历史分钟**、指数**没有延长时段**，所以本模块不参与分钟 K，
//     也不参与 23/5 报价时钟 —— 只提供日线，周/月由调用方用自有日 K 聚合。
//
// 三个必须遵守的接口特性：
//   1. 必须带浏览器 UA。不带时实测一次 200、一次 25 秒超时（不稳定）⇒ 一律写死 UA。
//   2. 响应无 CORS 头 ⇒ 只能服务端取数，浏览器直连不了（本模块不导出给前端）。
//   3. `fromdate` 必填，缺了直接 400；`limit=9999` 是硬上限（COMP 有 10,894 根），
//      要更早的历史必须按 `todate` 往回翻页。
//
// ⚠ 时间戳口径（用户明确要求「美东墙上时间当 UTC 偏移要在入库前修正」）：
//   historical 的 `date` 是 `MM/DD/YYYY` 的**美东交易日**，本身不带时区。
//   本模块**只用字符串拼装**，绝不 `new Date('12/07/2026')` 再 toISOString ——
//   那样会按运行机器时区（Actions 是 UTC、本机是 UTC+8）整体平移，冬令时差 5 小时、
//   夏令时差 4 小时，而且 DST 切换的那两周会错位一天。见 parseNasdaqDate。

const HOST = 'https://api.nasdaq.com';
// 实测：不带 UA 会偶发 25s 超时；带 Chrome UA 稳定 200。
export const NASDAQ_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const PAGE_LIMIT = 9999; // 接口硬上限
const HISTORY_FLOOR = '1985-01-01'; // 再往前没有数据，翻页到此为止
const MAX_PAGES = 8;
const TIMEOUT_MS = 20000;
const CACHE_TTL_MS = 10 * 60 * 1000;

/** symbol → { at, bars }，避免 1d/1w/1M 三个周期把同一份日线拉三遍 */
const dailyCache = new Map();

// ───────────────────────── 纯函数（可单测，无网络） ─────────────────────────

/**
 * `MM/DD/YYYY` → `YYYY-MM-DD`。**纯字符串**，不经过 Date。
 * 走 Date 会在 UTC+8 / UTC-5 的机器上按各自时区解释，再序列化就整体平移 —— 这就是
 * 「美东墙上时间当 UTC」那个坑；这里从根上不构造 Date，偏移自然不存在。
 */
export function parseNasdaqDate(raw) {
  const m = String(raw || '')
    .trim()
    .match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  const mm = m[1].padStart(2, '0');
  const dd = m[2].padStart(2, '0');
  const yyyy = m[3];
  const probe = new Date(Date.UTC(+yyyy, +mm - 1, +dd));
  // 反查：02/30 这类非法日期会被 Date 归到 03-02，直接拒掉而不是悄悄改日期
  if (probe.getUTCMonth() !== +mm - 1 || probe.getUTCDate() !== +dd) return null;
  return `${yyyy}-${mm}-${dd}`;
}

/** 'YYYY-MM-DD' 加减天数（UTC 数学，不受运行机器时区影响） */
export function shiftDay(iso, delta) {
  const [y, m, d] = String(iso).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d) + delta * 86400000);
  return t.toISOString().slice(0, 10);
}

/** 当前美东日期（today）。只用于翻页的 todate 上界。 */
export function todayEt(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(now));
}

const toNum = (v) => {
  if (v === null || v === undefined) return NaN;
  const n = Number(String(v).replace(/[$,%\s]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};

/**
 * 把 historical 的 rows 归一化成 {t,o,c,h,l,v}（时间升序、去重）。
 *
 * 实测 2026-12-09 发现官网历史有三类脏数据，必须全部丢掉：
 *   1. `fromdate` 边界 / 休市日的占位行：**开高低全 0.00**，只有 close 填上一笔收盘
 *      （COMP 151 行、NDX 269 行、SOX 1,923 行；如 2009-11-26 感恩节、2012-10-29 飓风停市）。
 *   2. 停市期的**平 bar**：o=h=l=c=上一笔收盘（9·11 停市的 09/11、09/12、09/13 三天全是
 *      1,695.38）。真实指数不可能连续多日开高低收完全相同。
 *   3. 停市期结束后的**整根复制**：把后面某个交易日的完整 OHLC 抄到前面的休市日
 *      （2009-11-25 与 11-27 的 O/H/L/C 完全相同，而 11-25 那天腾讯给的是 2,173.77）。
 *      判据：与「之后 5 个自然日内」某根 OHLC 完全一致 ⇒ 视为抄写，丢弃靠前的那根。
 *      宁可少一天，也不要把错误值写进库。
 *
 * 成交量对指数多半是 `"--"` ⇒ 记 0，由 kline-guard 的 preserveVolumes / 旧值优先合并保住旧量能。
 */
export function normalizeHistoricalRows(rows) {
  const out = [];
  const seen = new Set();
  for (const r of Array.isArray(rows) ? rows : []) {
    const t = parseNasdaqDate(r?.date);
    if (!t || seen.has(t)) continue;
    const o = toNum(r.open);
    const h = toNum(r.high);
    const l = toNum(r.low);
    const c = toNum(r.close);
    if (!(o > 0 && h > 0 && l > 0 && c > 0)) continue; // 类型 1：占位行 / 仅收盘行
    if (o === h && h === l && l === c) continue; // 类型 2：停市平 bar
    const v = toNum(r.volume);
    seen.add(t);
    out.push({ t, o, c, h, l, v: v > 0 ? v : 0 });
  }
  out.sort((a, b) => (a.t < b.t ? -1 : 1));

  // 类型 3：与之后 5 个自然日内的某根完全同值 ⇒ 抄写行，去掉靠前的
  const same = (a, b) => a.o === b.o && a.h === b.h && a.l === b.l && a.c === b.c;
  const keep = out.filter((b, i) => {
    for (let j = i + 1; j < out.length; j++) {
      const gap = (Date.parse(`${out[j].t}T00:00:00Z`) - Date.parse(`${b.t}T00:00:00Z`)) / 86400000;
      if (gap > 5) break;
      if (same(b, out[j])) return false;
    }
    return true;
  });
  return keep;
}

// ───────────────────────── 网络 ─────────────────────────

async function getJson(path, { timeout = TIMEOUT_MS } = {}) {
  const res = await fetch(`${HOST}${path}`, {
    headers: { 'User-Agent': NASDAQ_UA, Accept: 'application/json' },
    signal: AbortSignal.timeout(timeout),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 120)}`);
  const json = JSON.parse(text);
  const msg = json?.status?.bCodeMessage?.[0]?.errorMessage;
  if (msg) throw new Error(`接口报错：${msg}`);
  return json;
}

/** 拉一个窗口；返回 { rows, total } */
async function fetchWindow(symbol, todate) {
  const qs =
    `assetclass=index&fromdate=${HISTORY_FLOOR}&todate=${todate}` +
    `&limit=${PAGE_LIMIT}&random=${Math.random().toString(36).slice(2, 8)}`;
  const j = await getJson(`/api/quote/${encodeURIComponent(symbol)}/historical?${qs}`);
  const rows = j?.data?.tradesTable?.rows;
  if (!Array.isArray(rows)) throw new Error('返回结构异常（无 tradesTable.rows）');
  return { rows, total: j?.data?.totalRecords ?? rows.length };
}

/**
 * 取某个纳指符号的**全部**日线（自动翻页穿过 limit=9999）。
 * @returns {Promise<Array<{t,o,c,h,l,v}>>} 时间升序
 */
export async function nasdaqDaily(symbol, { cacheTtlMs = CACHE_TTL_MS } = {}) {
  const hit = dailyCache.get(symbol);
  if (hit && Date.now() - hit.at < cacheTtlMs) return hit.bars;

  let todate = todayEt();
  const collected = [];
  let oldest = '';
  for (let page = 0; page < MAX_PAGES; page++) {
    const { rows, total } = await fetchWindow(symbol, todate);
    if (!rows.length) break;
    collected.push(...rows);
    const last = rows[rows.length - 1];
    oldest = parseNasdaqDate(last?.date) || oldest;
    // 一页装得下 ⇒ 已经到 fromdate 地板；否则按最旧那天往回再要一页
    if (rows.length < PAGE_LIMIT || !oldest || oldest <= HISTORY_FLOOR) break;
    if (collected.length >= total) break;
    todate = shiftDay(oldest, -1);
  }

  const bars = normalizeHistoricalRows(collected);
  if (!bars.length) throw new Error('纳斯达克返回空数据');
  dailyCache.set(symbol, { at: Date.now(), bars });
  return bars;
}

/** 纳指符号 → 标的可用性（index 资产类别） */
export async function nasdaqIndexInfo(symbol) {
  const j = await getJson(`/api/quote/${encodeURIComponent(symbol)}/info?assetclass=index`, {
    timeout: 12000,
  });
  const d = j?.data;
  if (!d) throw new Error('无该指数');
  return { name: d.companyName, price: d.primaryData?.lastSalePrice };
}

// ───────────────────────── 聚合（周 / 月） ─────────────────────────

/**
 * 日线 → 周/月桶。与 src/aggregate.mjs 的口径一致：
 * 开=首根开、收=末根收、高=最高、低=最低、量=求和。
 * 这里不直接复用 aggregate.mjs，是因为它按 `t` 的字符串前缀分桶（A 股口径），
 * 而美股周桶必须按 ISO 周（周一为首日）。
 */
export function aggregateUsBars(daily, unit) {
  const buckets = new Map();
  for (const b of daily) {
    const d = new Date(`${b.t}T00:00:00Z`);
    let key;
    if (unit === 'month') {
      key = b.t.slice(0, 7);
    } else {
      // ISO 周：把周一作为桶键
      const dow = (d.getUTCDay() + 6) % 7; // 周一=0
      key = shiftDay(b.t, -dow);
    }
    const cur = buckets.get(key);
    if (!cur) {
      buckets.set(key, { t: b.t, o: b.o, c: b.c, h: b.h, l: b.l, v: b.v });
      continue;
    }
    cur.t = b.t; // 桶内最后一根日线的日期做时间键（与现有周/月 K 口径一致）
    cur.c = b.c;
    if (b.h > cur.h) cur.h = b.h;
    if (b.l < cur.l) cur.l = b.l;
    cur.v += b.v;
  }
  return [...buckets.values()].sort((a, b) => (a.t < b.t ? -1 : 1));
}

/** 供 sources.mjs 的 provider 链调用 */
export async function nasdaqKline(symbol, period, limit = 20000) {
  const daily = await nasdaqDaily(symbol);
  const limitN = Number(limit) > 0 ? Number(limit) : 20000;
  if (period === '1d') return daily.slice(-limitN);
  if (period === '1w') return aggregateUsBars(daily, 'week').slice(-limitN);
  if (period === '1M') return aggregateUsBars(daily, 'month').slice(-limitN);
  // 分钟 K 明确不支持：官网只有「当日」1 分钟序列，没有历史分钟。
  throw new Error(`纳斯达克不支持周期 ${period}`);
}

/** 测试用：清缓存 */
export function __clearNasdaqCache() {
  dailyCache.clear();
}
