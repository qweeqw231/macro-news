// scripts/probe-nasdaq.mjs
// 纳斯达克官网行情接口（api.nasdaq.com）可行性探测 —— 可复跑
//
// 目的：评估能否用 nasdaq.com 官方接口替代/补充东财的美股指数行情。
// 只发 GET，不写仓库数据；所有原始响应落到 docs/nasdaq-probe/raw/。
//
// 用法：
//   node scripts/probe-nasdaq.mjs                # 常规探测（约 40s）
//   BURST=30 node scripts/probe-nasdaq.mjs       # 追加连发限流测试（约 +110s）
//   OUT=tmp/nasdaq node scripts/probe-nasdaq.mjs # 改输出目录
//
// 产物：
//   <OUT>/raw/*.json   每个请求的原始响应（含失败）
//   <OUT>/summary.json 结构化结论（覆盖矩阵 / 根数 / 时区 / 体积 / 耗时）
//   <OUT>/run.log      人读日志

import { mkdir, writeFile } from 'node:fs/promises';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(ROOT, process.env.OUT || 'docs/nasdaq-probe');
const RAW = path.join(OUT, 'raw');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const API = 'https://api.nasdaq.com/api';
const BURST = Number(process.env.BURST || 0);

const logLines = [];
function log(...a) {
  const s = a.join(' ');
  console.log(s);
  logLines.push(s);
}

const num = (v) => {
  if (v === null || v === undefined) return null;
  const n = Number(String(v).replace(/[$,%\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};

// ---------- 单次请求：记状态码、耗时、体积、响应头 ----------
async function get(name, url, opts = {}) {
  const t0 = Date.now();
  const headers = { Accept: 'application/json', ...(opts.noUA ? {} : { 'User-Agent': UA }), ...(opts.headers || {}) };
  const rec = { name, url, startedAt: new Date().toISOString() };
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(opts.timeout || 30000) });
    const buf = Buffer.from(await res.arrayBuffer());
    rec.status = res.status;
    rec.ms = Date.now() - t0;
    rec.bytes = buf.length;
    rec.headers = Object.fromEntries(
      [...res.headers.entries()].filter(([k]) =>
        ['content-type', 'content-encoding', 'cache-control', 'access-control-allow-origin', 'server', 'set-cookie', 'akamai-grn'].includes(k)
      )
    );
    let json = null;
    try { json = JSON.parse(buf.toString('utf8')); } catch { /* 非 JSON 原样落盘 */ }
    rec.json = json;
    rec.text = json ? undefined : buf.toString('utf8').slice(0, 2000);
    await writeFile(path.join(RAW, `${name}.json`), json ? JSON.stringify(json, null, 1) : JSON.stringify(rec, null, 1));
    return rec;
  } catch (err) {
    rec.status = 0;
    rec.ms = Date.now() - t0;
    rec.error = String(err?.message || err);
    await writeFile(path.join(RAW, `${name}.json`), JSON.stringify(rec, null, 1));
    return rec;
  }
}

const rowsOf = (r) => r?.json?.data?.tradesTable?.rows || null;
const chartOf = (r) => (r?.json?.data?.chart ? Object.values(r.json.data.chart) : null);

const summary = {
  generatedAt: new Date().toISOString(),
  userAgent: UA,
  steps: {},
};

// ---------- 1. 环境 ----------
async function stepEnv() {
  log('\n=== 1. 运行环境 ===');
  const proxy = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY'].map((k) => `${k}=${process.env[k] || ''}`).join(' ');
  const egress = await get('env-egress-ip', 'https://myip.ipip.net', { timeout: 12000 });
  const egressText = egress.text || egress.json || egress.error;
  log('node', process.version, '|', proxy || '无代理环境变量');
  log('出口 IP:', egressText);
  summary.steps.env = { node: process.version, proxyEnv: proxy, egressText, ms: egress.ms };
}

// ---------- 2. 标的覆盖 ----------
async function stepCoverage() {
  log('\n=== 2. 标的覆盖（assetclass=index 逐个 info） ===');
  const idx = ['COMP', 'NDX', 'SOX', 'DJI', 'SPX', 'NDX100', 'IXIC'];
  const cov = {};
  for (const s of idx) {
    const r = await get(`cov-${s}`, `${API}/quote/${s}/info?assetclass=index`);
    const d = r.json?.data;
    const msg = r.json?.status?.bCodeMessage?.map((x) => x.errorMessage).join(';') || '';
    cov[s] = d
      ? {
          ok: true,
          companyName: d.companyName,
          price: d.primaryData?.lastSalePrice,
          prevClose: d.keyStats?.previousclose?.value ?? null,
          dayRange: d.keyStats?.dayrange?.value ?? null,
          isRealTime: d.primaryData?.isRealTime,
          ms: r.ms,
        }
      : { ok: false, status: r.status, msg, ms: r.ms };
    log(` ${s.padEnd(7)} ${d ? '✔ ' + d.companyName + ' | ' + d.primaryData.lastSalePrice : '✘ ' + msg}`);
  }
  const aapl = await get('cov-AAPL', `${API}/quote/AAPL/info?assetclass=stocks`);
  cov.AAPL = { ok: !!aapl.json?.data, price: aapl.json?.data?.primaryData?.lastSalePrice };
  summary.steps.coverage = cov;
}

// ---------- 3. 批量端点 ----------
async function stepBatch() {
  log('\n=== 3. 批量 watchlist ===');
  const syms = ['COMP|index', 'NDX|index', 'SOX|index', 'AAPL|stocks'];
  const q = syms.map((s) => 'symbol=' + encodeURIComponent(s)).join('&');
  const r = await get('watchlist-batch', `${API}/quote/watchlist?${q}`);
  const arr = r.json?.data || [];
  log(` watchlist ${syms.length} 只 -> HTTP ${r.status} ${r.ms}ms ${r.bytes}B, 返回 ${arr.length} 条`);
  for (const d of arr) {
    log(`   ${d.symbol.padEnd(6)} ${d.lastSalePrice} prev=${d.previousClosePrice} open=${d.openingPrice} vol=${d.volume} ts=${d.lastTradeTimestampDateTime} status=${d.marketStatus}`);
  }
  log(' 被拒符号:', (r.json?.status?.bCodeMessage || []).map((x) => x.errorMessage).join(';') || '无');
  summary.steps.watchlist = {
    ms: r.ms, bytes: r.bytes, count: arr.length,
    rows: arr.map((d) => ({ symbol: d.symbol, price: d.lastSalePrice, prevClose: d.previousClosePrice, open: d.openingPrice, volume: d.volume, ts: d.lastTradeTimestampDateTime, marketStatus: d.marketStatus })),
    rejected: r.json?.status?.bCodeMessage || null,
  };
}

// ---------- 4. 日 K 历史 ----------
async function stepHistorical() {
  log('\n=== 4. 日 K 历史（historical，limit=9999） ===');
  const out = {};
  for (const s of ['COMP', 'NDX', 'SOX']) {
    const r = await get(`hist-${s}`, `${API}/quote/${s}/historical?assetclass=index&fromdate=1980-01-01&todate=${today()}&limit=9999`);
    const rows = rowsOf(r);
    if (!rows) { log(` ${s}: 无数据 HTTP ${r.status}`); out[s] = { ok: false }; continue; }
    // 日期 MM/DD/YYYY → YYYY-MM-DD，找第一根「有效 OHLC」的行（open=0 是接口补的占位行）
    const parsed = rows.map((x) => ({
      d: isoFromUS(x.date), o: num(x.open), c: num(x.close), h: num(x.high), l: num(x.low), v: num(x.volume),
    })).filter((x) => x.d && x.c !== null);
    const valid = parsed.filter((x) => x.o !== null && x.o > 0 && x.h !== null && x.h > 0);
    const zeroRows = parsed.length - valid.length;
    out[s] = {
      ok: true, ms: r.ms, bytes: r.bytes, totalRecords: r.json.data.totalRecords,
      rows: parsed.length, validRows: valid.length, zeroOhlcRows: zeroRows,
      newest: parsed[0], oldest: parsed[parsed.length - 1],
      oldestValid: valid[valid.length - 1],
      volumeField: rows[0]?.volume,
    };
    log(` ${s}: ${parsed.length} 行 (total=${r.json.data.totalRecords}) ${r.ms}ms ${(r.bytes / 1024).toFixed(0)}KB`);
    log(`   最新 ${parsed[0].d} O${parsed[0].o} H${parsed[0].h} L${parsed[0].l} C${parsed[0].c}`);
    log(`   最旧 ${parsed[parsed.length - 1].d}（全量）/ ${valid[valid.length - 1].d}（第一根有效 OHLC），open=0 占位行 ${zeroRows} 根`);
  }
  summary.steps.historical = out;
}

// ---------- 5. 当日分钟 ----------
async function stepIntraday() {
  log('\n=== 5. 当日分钟（chart 不带日期） ===');
  const out = {};
  for (const s of ['COMP', 'NDX', 'SOX', 'AAPL']) {
    const ac = s === 'AAPL' ? 'stocks' : 'index';
    const r = await get(`chart1d-${s}`, `${API}/quote/${s}/chart?assetclass=${ac}`);
    const pts = chartOf(r);
    if (!pts?.length) { log(` ${s}: 无数据 HTTP ${r.status}`); out[s] = { ok: false }; continue; }
    const labels = pts.map((p) => p.z?.dateTime);
    // x 是「美东墙上时间当 UTC 编码的毫秒」，不是真实 UTC 毫秒 —— 必须折算
    const firstX = new Date(pts[0].x);
    const lastX = new Date(pts[pts.length - 1].x);
    out[s] = {
      ok: true, ms: r.ms, bytes: r.bytes, points: pts.length,
      firstLabel: labels[0], lastLabel: labels[labels.length - 1],
      firstXAsUTC: firstX.toISOString(), lastXAsUTC: lastX.toISOString(),
      hasExtended: /PM ET/.test(labels[0]) && !/^9:30/.test(labels[0]),
    };
    log(` ${s}: ${pts.length} 点 ${r.ms}ms ${(r.bytes / 1024).toFixed(0)}KB, 首 ${labels[0]} 末 ${labels[labels.length - 1]}`);
  }
  summary.steps.intraday = out;
}

// ---------- 6. 带日期的 chart（是否给历史分钟） ----------
async function stepChartRange() {
  log('\n=== 6. 带日期的 chart（是否给历史分钟/OHLC） ===');
  const out = {};
  for (const [name, q] of [
    ['1d-2026-12-04', 'fromdate=2026-12-04&todate=2026-12-04'],
    ['1w-2026-12-01', 'fromdate=2026-12-01&todate=2026-12-05'],
    ['1y-2025-01-01', 'fromdate=2025-01-01&todate=2026-12-08'],
  ]) {
    const r = await get(`chartrange-${name}`, `${API}/quote/COMP/chart?assetclass=index&${q}`);
    const pts = chartOf(r) || [];
    out[name] = {
      points: pts.length, ms: r.ms, bytes: r.bytes,
      sample: pts[0] || null,
      fields: pts[0] ? Object.keys(pts[0].z || {}) : null,
    };
    log(` ${name}: ${pts.length} 点, 字段=${out[name].fields ? out[name].fields.join(',') : '无'}`);
  }
  summary.steps.chartRange = out;
}

// ---------- 7. 延长时段 ----------
async function stepExtended() {
  log('\n=== 7. 延长时段（盘前/盘后） ===');
  const out = {};
  for (const [name, url] of [
    ['idx-pre', `${API}/quote/COMP/extended-trading?assetclass=index&markettype=pre`],
    ['idx-post', `${API}/quote/COMP/extended-trading?assetclass=index&markettype=post`],
    ['stk-pre', `${API}/quote/AAPL/extended-trading?assetclass=stocks&markettype=pre`],
    ['stk-post', `${API}/quote/AAPL/extended-trading?assetclass=stocks&markettype=post`],
    ['idx-afterhours', `${API}/quote/COMP/after-hours?assetclass=index`],
  ]) {
    const r = await get(`ext-${name}`, url);
    const msg = r.json?.status?.bCodeMessage?.map((x) => x.errorMessage).join(';') || '';
    out[name] = { status: r.status, msg, ms: r.ms, hasData: !!r.json?.data };
    log(` ${name.padEnd(15)} HTTP ${r.status} ${r.json?.data ? '有数据' : '✘ ' + msg}`);
  }
  const pre = (await readRaw('ext-stk-pre')) || {};
  if (pre?.data?.infoTable?.rows?.[0]) {
    out['stk-pre'].sample = pre.data.infoTable.rows[0];
    log(' 个股盘前样例行:', JSON.stringify(pre.data.infoTable.rows[0]));
  }
  summary.steps.extended = out;
}

// ---------- 8. CORS / 浏览器直连 ----------
async function stepCors() {
  log('\n=== 8. CORS ===');
  const r = await get('cors-probe', `${API}/quote/COMP/info?assetclass=index`, { headers: { Origin: 'https://example.com' } });
  const acao = r.headers?.['access-control-allow-origin'] || null;
  log(' Access-Control-Allow-Origin:', acao || '（响应头无此字段 → 浏览器不可直连）');
  summary.steps.cors = { acao, headers: r.headers };
}

// ---------- 9. 无 UA 行为 ----------
async function stepNoUA() {
  log('\n=== 9. 无 UA 是否可通 ===');
  const r = await get('noua', `${API}/quote/COMP/info?assetclass=index`, { noUA: true, timeout: 25000 });
  log(` 无 UA: status=${r.status} ms=${r.ms} ${r.error || ''}`);
  summary.steps.noUA = { status: r.status, ms: r.ms, error: r.error || null };
}

// ---------- 10. 连发限流 ----------
async function stepBurst() {
  if (!BURST) return;
  log(`\n=== 10. 连发限流（${BURST} 次，无间隔） ===`);
  let ok = 0; const bad = []; const t0 = Date.now();
  for (let i = 0; i < BURST; i++) {
    const r = await get(`burst-${String(i).padStart(2, '0')}`, `${API}/quote/COMP/info?assetclass=index`, { timeout: 15000 });
    if (r.status === 200) ok++; else bad.push(`${r.status}${r.error ? ':' + r.error : ''}`);
  }
  const ms = Date.now() - t0;
  log(` ${ok}/${BURST} 成功，总耗时 ${(ms / 1000).toFixed(1)}s，均 ${(ms / BURST).toFixed(0)}ms/次，失败=${bad.join(',') || '无'}`);
  summary.steps.burst = { ok, total: BURST, ms, avgMs: Math.round(ms / BURST), failures: bad };
}

// ---------- 11. 与本地东财数据对表 ----------
function stepCrossCheck() {
  log('\n=== 11. 与本地 data/kline 对表（同一天 OHLC 差） ===');
  const map = { COMP: 'ixic', NDX: 'ndx', SOX: 'sox' };
  const out = {};
  for (const [sym, file] of Object.entries(map)) {
    const p = path.join(ROOT, 'data/kline', `${file}.json`);
    const h = summary.steps.historical?.[sym];
    if (!existsSync(p) || !h?.ok) continue;
    const local = JSON.parse(readFileSync(p, 'utf8'));
    const bars = local.bars || [];
    const lastLocal = bars[bars.length - 1];
    const nasday = h.newest;
    // 本地最后一根与 Nasdaq 最新一根是否同一天
    const sameDay = lastLocal?.t === nasday?.d;
    const nbar = sameDay ? nasday : (summary.__histRows?.[sym] || null);
    out[sym] = {
      localFile: `data/kline/${file}.json`, localSource: local.source, localBars: bars.length,
      localLast: lastLocal, nasdaqNewest: nasday, sameDay,
      diff: sameDay ? { o: +(lastLocal.o - nasday.o).toFixed(2), h: +(lastLocal.h - nasday.h).toFixed(2), l: +(lastLocal.l - nasday.l).toFixed(2), c: +(lastLocal.c - nasday.c).toFixed(2) } : null,
    };
    log(` ${sym}(${file}): 本地 ${lastLocal?.t} C${lastLocal?.c} vs Nasdaq ${nasday.d} C${nasday.c} | 同日=${sameDay} 差=${JSON.stringify(out[sym].diff)}`);
  }
  summary.steps.crossCheck = out;
}

// ---------- 工具 ----------
const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
function isoFromUS(s) {
  const m = String(s || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null;
}
async function readRaw(name) {
  try { return JSON.parse(readFileSync(path.join(RAW, `${name}.json`), 'utf8')); } catch { return null; }
}

// ---------- 主流程 ----------
await mkdir(RAW, { recursive: true });
await stepEnv();
await stepCoverage();
await stepBatch();
await stepHistorical();
await stepIntraday();
await stepChartRange();
await stepExtended();
await stepCors();
await stepNoUA();
await stepBurst();
stepCrossCheck();

await writeFile(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2));
await writeFile(path.join(OUT, 'run.log'), logLines.join('\n'));
log(`\n产物：${path.relative(ROOT, OUT)}/summary.json、run.log、raw/（${logLines.length} 行日志）`);
