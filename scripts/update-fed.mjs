// scripts/update-fed.mjs
// 联邦基金利率长历史 + FOMC 事件（3.8.0）的抓取与写盘。
//
// 降级顺序（任一档失败都不能让整条链路归零）：
//   1. DDP（H.15 周均有效利率，1954-07-07 起）—— 主源
//   2. BIS CBPOL（DDP 挂了才用，日频；口径变化见 docs/fed-funds-rate.md）
//   3. 只用纽约联储 EFFR（2000-07-03 起）—— 保证「近 26 年一定有图」
//
// 写盘策略：任何一步失败都**保留旧文件**（不写半份），只有该来源成功才覆盖对应段落。
//
// 用法：
//   node scripts/update-fed.mjs            # 抓取并写 data/fed/
//   node scripts/update-fed.mjs --no-sep   # 跳过 SEP 探测（省 30~60 次 HEAD）

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import {
  DISCOUNT_ANNUAL, BREAK_GAP_DATE, BREAK_DENSITY_DATE,
  parseDdpCsv, parseEffrPayload, buildRates, targetAt,
  parseFomcCalendar, parseHistoricalMeetings, statementDatesFromRss,
  mergeEvents, eventsDoc, sepMediansFromHtml,
} from '../src/fed-funds.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'fed');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const DDP_URL = 'https://www.federalreserve.gov/datadownload/Output.aspx'
  + '?rel=H15&series=8e83f7f17c5cea4d190d85ae6737639f'
  + '&lastobs=&from=&to=&filetype=csv&label=include&layout=seriescolumn';
const BIS_URL = 'https://data.bis.org/static/bulk/WS_CBPOL_csv_col.zip';
const EFFR_URL = 'https://markets.newyorkfed.org/api/rates/unsecured/effr/search.json';
const CAL_URL = 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm';
const HIST_URL = (y) => `https://www.federalreserve.gov/monetarypolicy/fomchistorical${y}.htm`;
const SEP_PDF = (d) => `https://www.federalreserve.gov/monetarypolicy/files/fomcprojtabl${String(d).replace(/-/g, '')}.pdf`;
// 历史年份的日历页没有 SEP 链接，只能对「可能发 SEP 的月份」逐个探测 PDF 是否存在。
// 2012 年发过 5 次（1/4/6/9/12），2013 起固定在 3/6/9/12。
const SEP_MONTHS = new Set([1, 3, 4, 6, 9, 12]);
const KEEP_FROM = '2012-01-01';
const NO_SEP = process.argv.includes('--no-sep');
const VERBOSE = process.argv.includes('--verbose');

const log = (...a) => console.log(...a);
const warn = (...a) => console.warn(...a);

// ── 网络 ──────────────────────────────────────────────────────────────

async function getText(url, { timeout = 30000, retries = 1, headers = {}, method = 'GET', emptyOk = false } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    const t0 = Date.now();
    try {
      const r = await fetch(url, {
        method,
        headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
        signal: ctrl.signal,
        redirect: 'follow',
      });
      const text = await r.text();
      if (VERBOSE) log(`  ${method} ${r.status} ${text.length}B ${Date.now() - t0}ms ${url.slice(0, 110)}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      if (!emptyOk && !text.trim()) throw new Error('空响应（DDP 在 from/to/lastobs 参数异常时会返回 200 + 0 字节）');
      return text;
    } catch (e) {
      lastErr = e;
      if (attempt < retries) await new Promise((res) => setTimeout(res, 800));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('fetch failed');
}

async function getBuffer(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 120000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal, redirect: 'follow' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

// ── 最小的 zip 解包（只认 BIS 那个包，deflate/stored 两种） ─────────────

function unzipEntry(buf, needle) {
  let off = 0;
  while (off + 30 <= buf.length) {
    if (buf.readUInt32LE(off) !== 0x04034b50) { off++; continue; }
    const method = buf.readUInt16LE(off + 8);
    const compSize = buf.readUInt32LE(off + 18);
    const nameLen = buf.readUInt16LE(off + 26);
    const extraLen = buf.readUInt16LE(off + 28);
    const name = buf.toString('utf8', off + 30, off + 30 + nameLen);
    const dataStart = off + 30 + nameLen + extraLen;
    if (name.includes(needle) && compSize > 0) {
      const data = buf.subarray(dataStart, dataStart + compSize);
      if (method === 0) return data.toString('utf8');
      if (method === 8) return inflateRawSync(data).toString('utf8');
      throw new Error(`不支持的 zip 压缩方式 ${method}`);
    }
    off = dataStart + (compSize || 0);
    if (!compSize) off = dataStart;
  }
  throw new Error(`zip 里没有 ${needle}`);
}

// ── CSV（BIS 宽表：一行一国/频率，一列一日期） ─────────────────────────

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** BIS 宽表 → 美国日频序列（只取 1954-07-01 ~ 2000-06-30，且跳过周末填充） */
function parseBisUsDaily(text) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const header = rows[0];
  const col = (name) => header.indexOf(name);
  const iFreq = col('FREQ');
  const iArea = col('REF_AREA');
  const timeIdx = [];
  for (let i = 0; i < header.length; i++) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(header[i])) timeIdx.push({ i, t: header[i] });
  }
  const row = rows.slice(1).find((r) => r[iArea] === 'US' && r[iFreq] === 'D');
  if (!row) return [];
  const bars = [];
  for (const { i, t } of timeIdx) {
    if (t < BREAK_GAP_DATE || t >= BREAK_DENSITY_DATE) continue;
    const v = Number(row[i]);
    if (!Number.isFinite(v)) continue;
    const dow = new Date(`${t}T00:00:00Z`).getUTCDay();
    if (dow === 0 || dow === 6) continue;      // BIS 用前值填满了周末
    bars.push({ t, v });
  }
  return bars;
}

// ── 各来源 ────────────────────────────────────────────────────────────

async function fetchWeekly() {
  // 1) DDP 全量
  try {
    const csv = await getText(DDP_URL, { timeout: 60000, retries: 1 });
    const bars = parseDdpCsv(csv)
      .filter((b) => b.t >= BREAK_GAP_DATE && b.t < BREAK_DENSITY_DATE);
    if (bars.length < 2000) throw new Error(`DDP 只有 ${bars.length} 行（预期 2000+）`);
    log(`DDP 周均：${bars.length} 行，${bars[0].t} → ${bars[bars.length - 1].t}`);
    return { bars, source: 'ddp' };
  } catch (e) {
    warn(`DDP 失败：${e.message} → 降级 BIS`);
  }
  // 2) BIS
  try {
    const zip = await getBuffer(BIS_URL);
    const bars = parseBisUsDaily(unzipEntry(zip, 'WS_CBPOL_csv_col.csv'));
    if (bars.length < 2000) throw new Error(`BIS 只有 ${bars.length} 行`);
    log(`BIS 回填：${bars.length} 行，${bars[0].t} → ${bars[bars.length - 1].t}`);
    return { bars, source: 'bis' };
  } catch (e) {
    warn(`BIS 失败：${e.message} → 只用纽约联储（2000 起）`);
  }
  return { bars: [], source: 'none' };
}

async function fetchEffr() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  const url = `${EFFR_URL}?startDate=2000-07-01&endDate=${today}`;
  const json = JSON.parse(await getText(url, { timeout: 60000, retries: 2 }));
  const { effr, target } = parseEffrPayload(json);
  if (effr.length < 3000) throw new Error(`EFFR 只有 ${effr.length} 行`);
  log(`EFFR：${effr.length} 行，${effr[0].t} → ${effr[effr.length - 1].t}；目标区间台阶 ${target.length} 个`);
  return { effr, target };
}

async function fetchEvents() {
  const nowYear = Number(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric' }).format(new Date()));
  const lists = [];
  try {
    lists.push(parseFomcCalendar(await getText(CAL_URL, { timeout: 30000, retries: 2 })));
  } catch (e) {
    warn(`fomccalendars.htm 失败：${e.message}`);
  }
  // 2012 ~ 前年：日历页只覆盖当年与上一年，更早的要回填
  for (let y = 2012; y <= nowYear - 2; y++) {
    try {
      lists.push(parseHistoricalMeetings(await getText(HIST_URL(y), { timeout: 30000, retries: 1 }), y));
    } catch (e) {
      warn(`fomchistorical${y}.htm 失败：${e.message}`);
    }
  }
  // RSS：补日历还没覆盖到的「已发声明」会议（不发声明就没有这条，不影响主数据）
  for (const url of [
    'https://www.federalreserve.gov/feeds/press_all.xml',
    'https://www.federalreserve.gov/feeds/press_monetary.xml',
  ]) {
    try {
      const rss = await getText(url, { timeout: 20000, retries: 0 });
      lists.push(statementDatesFromRss(rss));
      break;
    } catch (e) {
      warn(`RSS ${url.split('/').pop()} 失败：${e.message}`);
    }
  }
  let events = mergeEvents(...lists).filter((e) => e.date >= KEEP_FROM);
  if (!events.length) throw new Error('事件为空（日历与历史页都失败）');

  if (!NO_SEP) {
    const todo = events.filter((e) => !e.sepUrl && !e.sep && SEP_MONTHS.has(Number(e.date.slice(5, 7))));
    const found = await probeSepPdfs(todo);
    if (found.size) {
      events = events.map((e) => (found.has(e.date)
        ? { ...e, sep: true, sepUrl: `https://www.federalreserve.gov/monetarypolicy/fomcprojtabl${e.date.replace(/-/g, '')}.htm` }
        : e));
    }
    log(`SEP 探测：候选 ${todo.length} 场，命中 ${found.size} 场`);
  }

  // 当年 + 上一年的 SEP 页有 HTML 表格，取中位数用于校验点阵图
  const sepMedians = {};
  const withSep = events.filter((e) => e.sepUrl).slice(-8);
  for (const e of withSep) {
    try {
      const med = sepMediansFromHtml(await getText(e.sepUrl, { timeout: 20000, retries: 0 }));
      if (med) sepMedians[e.date] = med;
    } catch (err) {
      warn(`SEP 中位数 ${e.date} 失败：${err.message}`);
    }
  }
  log(`事件：${events.length} 条（未来 ${events.filter((e) => e.scheduled).length} 条），SEP 中位数 ${Object.keys(sepMedians).length} 期`);
  return { events, sepMedians };
}

async function probeSepPdfs(list, concurrency = 5) {
  const found = new Set();
  let i = 0;
  const worker = async () => {
    while (i < list.length) {
      const e = list[i++];
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 15000);
        const r = await fetch(SEP_PDF(e.date), { method: 'HEAD', headers: { 'User-Agent': UA }, signal: ctrl.signal });
        clearTimeout(timer);
        if (r.ok) found.add(e.date);
      } catch { /* 单条探测失败就当没有，不阻塞整体 */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  return found;
}

// ── 写盘（只有内容变化才写，失败一律保留旧文件） ───────────────────────

async function readJson(file) {
  if (!existsSync(file)) return null;
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; }
}

async function writeJson(file, doc) {
  const next = `${JSON.stringify(doc, null, 1)}\n`;
  const old = existsSync(file) ? await readFile(file, 'utf8') : '';
  if (old === next) return false;
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, next, 'utf8');
  return true;
}

// ── main ──────────────────────────────────────────────────────────────

const generatedAt = new Date().toISOString();
const prevRates = await readJson(path.join(DIR, 'rates.json'));

let weekly = { bars: [], source: 'none' };
let effr = null;
try {
  weekly = await fetchWeekly();
} catch (e) {
  warn(`周均序列整体失败：${e.message}`);
}
try {
  effr = await fetchEffr();
} catch (e) {
  warn(`EFFR 失败：${e.message}`);
}

// 不完整时沿用旧文件里的对应段落，避免把 20 年的历史「写没」
const prevSeg = (id) => {
  const s = (prevRates && Array.isArray(prevRates.segments) ? prevRates.segments : []).find((x) => x.id === id);
  return s && Array.isArray(s.bars) ? s.bars : [];
};
const weeklyBars = weekly.bars.length ? weekly.bars : prevSeg('h15');
const weeklySource = weekly.bars.length ? weekly.source
  : (prevRates && prevRates.sources && prevRates.sources.weekly) || 'ddp';
const effrBars = effr && effr.effr.length ? effr.effr : prevSeg('effr');
const target = effr && effr.target.length
  ? effr.target
  : (prevRates && Array.isArray(prevRates.target) ? prevRates.target : []);

const rates = buildRates({
  discount: DISCOUNT_ANNUAL,
  weekly: weeklyBars,
  effr: effrBars,
  target,
  weeklySource,
  generatedAt,
});
rates.sources = { weekly: weekly.bars.length ? weekly.source : `${weeklySource}（沿用旧文件）`, effr: effr ? 'nyfed' : '沿用旧文件' };

const wroteRates = await writeJson(path.join(DIR, 'rates.json'), rates);
log(`rates.json ${wroteRates ? '已更新' : '无变化'}：` + rates.segments.map((s) => `${s.id}=${s.count}`).join(' / ')
  + `；band ${rates.bandFrom || '—'}；断点 ${rates.breaks.filter((b) => b.active).length} 个`);

let eventDoc = null;
try {
  const { events, sepMedians } = await fetchEvents();
  eventDoc = eventsDoc(events, generatedAt, { sepMedians });
  const wrote = await writeJson(path.join(DIR, 'events.json'), eventDoc);
  log(`events.json ${wrote ? '已更新' : '无变化'}`);
} catch (e) {
  warn(`事件失败：${e.message}（保留旧 events.json）`);
}

const prevEvents = eventDoc || (await readJson(path.join(DIR, 'events.json'))) || { events: [] };
const allEvents = Array.isArray(prevEvents.events) ? prevEvents.events : [];
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
const latestStep = rates.latest ? targetAt(rates.target, rates.latest.t) : null;

const index = {
  generatedAt,
  key: 'fed_funds',
  name: '联邦基金利率',
  unit: '%',
  decimals: 2,
  latest: rates.latest ? {
    ...rates.latest,
    targetFrom: latestStep ? latestStep.from : rates.latest.targetFrom,
    targetTo: latestStep ? latestStep.to : rates.latest.targetTo,
  } : null,
  bandFrom: rates.bandFrom,
  segments: rates.segments.map((s) => ({
    id: s.id, label: s.label, granularity: s.granularity, freq: s.freq,
    dashed: s.dashed, from: s.from, to: s.to, count: s.count,
  })),
  breaks: rates.breaks,
  counts: { target: rates.target.length },
  events: {
    total: allEvents.length,
    future: allEvents.filter((e) => e.scheduled).length,
    first: allEvents.length ? allEvents[0].date : null,
    last: allEvents.length ? allEvents[allEvents.length - 1].date : null,
    sep: allEvents.filter((e) => e.sep).length,
    today,
  },
  sources: rates.sources,
  steps: {
    ddp: weekly.bars.length ? 'ok' : 'fail',
    bis: weekly.source === 'bis' ? 'used' : 'unused',
    nyfed: effr ? 'ok' : 'fail',
    events: eventDoc ? 'ok' : 'stale',
  },
};
const wroteIndex = await writeJson(path.join(DIR, 'index.json'), index);
log(`index.json ${wroteIndex ? '已更新' : '无变化'}`);

// 上报：单测与人工核对都会读这个摘要
log(JSON.stringify({
  segments: rates.segments.map((s) => ({ id: s.id, from: s.from, to: s.to, count: s.count })),
  breaks: rates.breaks.filter((b) => b.active).map((b) => `${b.t}:${b.kind}`),
  bandFrom: rates.bandFrom,
  latest: index.latest,
  events: index.events,
  steps: index.steps,
}, null, 1));

const fatal = !rates.segments.find((s) => s.id === 'effr').count
  && !rates.segments.find((s) => s.id === 'h15').count;
if (fatal) {
  console.error('三道数据源全部失败，且没有可沿用的旧数据');
  process.exit(1);
}
if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [
    '### 联邦基金利率更新',
    '',
    '| 段 | 起 | 止 | 点数 |',
    '| --- | --- | --- | --- |',
    ...rates.segments.map((s) => `| ${s.label} | ${s.from || '—'} | ${s.to || '—'} | ${s.count} |`),
    '',
    `- 目标区间由线变带：${rates.bandFrom || '—'}`,
    `- 事件：${index.events.total} 条（未来 ${index.events.future} 条，SEP ${index.events.sep} 条）`,
    `- 降级状态：DDP ${index.steps.ddp} / BIS ${index.steps.bis} / NY Fed ${index.steps.nyfed}`,
  ];
  await writeFile(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`, { flag: 'a' });
}
