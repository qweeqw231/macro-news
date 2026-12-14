// scripts/backfill-cgb1y.mjs
// 回补中债国债收益率曲线 → data/kline/cgb_1y.json（1Y 日 K）+ data/macro/cn{1,5,10,30}y.json
//
// 为什么需要它：
//   站点上「1Y国债收益率」这张卡片**没有东财 secid、也没有腾讯代码**，
//   全站只有中债「逐日国债收益率曲线」这一个源（queryGjqxInfo?workTime=YYYY-MM-DD）。
//   而中债是**逐日**接口（没有批量接口），所以历史必须一天一天回补。
//   日常增量由 src/portfolio-collect.mjs 每天追加，本脚本只管历史。
//
// 3.14.0：接口一次返回**整条曲线**（1Y/5Y/10Y/30Y），所以同一份请求顺带把四条宏观
//   日频序列（cn1y/cn5y/cn10y/cn30y）也补齐 —— 不额外发请求。
//   cn1y 在首次运行时用现有 1Y 日 K 的历史一次性播种（不用重抓），
//   5Y/10Y/30Y 逐日回补。
//
// 用法：
//   node scripts/backfill-cgb1y.mjs                 # 默认回补最近 5 年
//   node scripts/backfill-cgb1y.mjs --years 10      # 回补最近 10 年
//   node scripts/backfill-cgb1y.mjs --from 2006-01-01 --to 2026-10-29
//   node scripts/backfill-cgb1y.mjs --dry-run       # 只抓不写

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchCgbCurve, CGB_TENORS } from '../src/portfolio.mjs';
import { MACRO_SERIES, seriesDoc, buildMacroIndex } from '../src/macro-series.mjs';
import { aggregateDaily } from '../src/aggregate.mjs';
import { decideBars } from '../src/kline-guard.mjs';
import { acquireKlineLock, releaseKlineLock, lockSkipText } from '../src/kline-lock.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'data', 'kline', 'cgb_1y.json');
const MACRO_DIR = path.join(ROOT, 'data', 'macro');

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const DRY = process.argv.includes('--dry-run');

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const end = arg('to', ymd(new Date()));
const years = Number(arg('years', '5'));
const from = arg('from', ymd(new Date(Date.now() - years * 365 * 86400000)));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log(`[backfill-cgb1y] ${from} ~ ${end}${DRY ? '（dry-run，不写盘）' : ''}`);

// 已有的 K 线（增量追加时不丢历史）
let bars = [];
if (existsSync(OUT)) {
  try {
    const j = JSON.parse(await readFile(OUT, 'utf8'));
    if (Array.isArray(j.bars)) bars = j.bars.slice();
  } catch { /* 文件损坏就当空 */ }
}
const seen = new Set(bars.map((b) => b.t));

// ---- 中债四档宏观序列（与日 K 同一次请求产出）----
const macroBars = {};   // key -> bars[{t,v}]
const macroDays = {};   // key -> Set(t)
for (const t of CGB_TENORS) {
  const f = path.join(MACRO_DIR, `${t.key}.json`);
  let b = [];
  if (existsSync(f)) {
    try {
      const j = JSON.parse(await readFile(f, 'utf8'));
      if (Array.isArray(j.bars)) b = j.bars.slice();
    } catch { /* 文件损坏就当空 */ }
  }
  macroBars[t.key] = b;
  macroDays[t.key] = new Set(b.map((x) => String(x.t)));
}

// cn1y 首次运行用现有 1Y 日 K 播种：4116 根历史一次到位，不用为此重抓几千天。
// 之后每天的曲线回补会以源值覆盖同一日期（口径同源，值一致）。
if (!macroBars.cn1y.length && bars.length) {
  macroBars.cn1y = bars.map((b) => ({ t: String(b.t), v: Number(b.c) })).filter((x) => Number.isFinite(x.v));
  macroDays.cn1y = new Set(macroBars.cn1y.map((x) => x.t));
  console.log(`  cn1y 由 kline/cgb_1y.json 播种 ${macroBars.cn1y.length} 根`);
}

/** 一条曲线 → 四档序列（同一天已有则覆盖，源会修订） */
function addCurve(c) {
  for (const t of CGB_TENORS) {
    const v = c[t.field];
    if (!Number.isFinite(v)) continue;
    const set = macroDays[t.key];
    const arr = macroBars[t.key];
    if (set.has(c.srcDate)) {
      const bar = arr.find((x) => x.t === c.srcDate);
      if (bar) bar.v = v;
      continue;
    }
    set.add(c.srcDate);
    arr.push({ t: c.srcDate, v });
  }
}

/** 写四份序列文件 + 重建 index.json（index 以盘上 12 份文件为准） */
async function flushMacro(generatedAt) {
  const docs = {};
  for (const meta of MACRO_SERIES) {
    const f = path.join(MACRO_DIR, `${meta.key}.json`);
    let doc = null;
    if (existsSync(f)) {
      try { doc = JSON.parse(await readFile(f, 'utf8')); } catch { doc = null; }
    }
    docs[meta.key] = doc && Array.isArray(doc.bars) ? doc : { bars: [] };
  }
  await mkdir(MACRO_DIR, { recursive: true });
  for (const t of CGB_TENORS) {
    const next = macroBars[t.key].slice().sort((a, b) => String(a.t).localeCompare(String(b.t)));
    const old = Array.isArray(docs[t.key].bars) ? docs[t.key].bars : [];
    if (JSON.stringify(old) === JSON.stringify(next)) continue;
    docs[t.key] = seriesDoc(t.key, next, generatedAt);
    await writeFile(path.join(MACRO_DIR, `${t.key}.json`), JSON.stringify(docs[t.key], null, 2), 'utf8');
  }
  const index = buildMacroIndex(docs, generatedAt);
  const idxFile = path.join(MACRO_DIR, 'index.json');
  let oldIndex = null;
  if (existsSync(idxFile)) {
    try { oldIndex = JSON.parse(await readFile(idxFile, 'utf8')); } catch { oldIndex = null; }
  }
  if (JSON.stringify(oldIndex && oldIndex.items) !== JSON.stringify(index.items)) {
    await writeFile(idxFile, JSON.stringify(index, null, 2), 'utf8');
    console.log(`  macro/index.json 已重建：${index.items.filter((x) => x.latest).length}/${index.items.length} 项有数据`);
  }
}

// 增量落盘：全量回补要跑很久，中途被 kill / 网络断 / 机器休眠都会丢进度，
// 所以每攒够 FLUSH_EVERY 根就写一次盘（而不是等跑完才写）。
const FLUSH_EVERY = 50;
let lastFlush = 0;
const meta = (period) => ({
  key: 'cgb_1y',
  name: '1Y国债收益率',
  market: 'CN',
  period,
  generatedAt: new Date().toISOString(),
  source: '中债国债收益率曲线（queryGjqxInfo）',
});
async function flush() {
  const lock = await acquireKlineLock('cgb_1y');
  if (!lock.ok) {
    console.log(`  ${lockSkipText('cgb_1y', lock)}`);
    return;
  }
  try {
    bars.sort((a, b) => String(a.t).localeCompare(String(b.t)));
    // 2.4.10：短序列不得覆盖长序列
    if (existsSync(OUT)) {
      try {
        const old = JSON.parse(await readFile(OUT, 'utf8'));
        const d = decideBars(old.bars, bars);
        if (d.action === 'reject') {
          console.log(`  ⛔ cgb_1y rejected: shorter（新 ${bars.length} 根 < 现有 ${(old.bars || []).length} 根），保留现有文件`);
          return;
        }
        bars = d.bars;
      } catch { /* 损坏文件 → 覆盖 */ }
    }
    await mkdir(path.dirname(OUT), { recursive: true });
    await writeFile(OUT, JSON.stringify({ ...meta('1d'), bars }, null, 2), 'utf8');
    // 周K / 月K 一并预生成：前端点「周K / 月K」时直接读小文件，
    // 不用把 500KB 的日K 再下一遍（线上按本机 5~30 KB/s 的带宽重下要 20~100 秒）。
    for (const [period, unit] of [['1w', 'week'], ['1M', 'month']]) {
      const sub = aggregateDaily(bars, unit);
      if (!sub.length) continue;
      await writeFile(
        path.join(path.dirname(OUT), `cgb_1y_${period}.json`),
        JSON.stringify({ ...meta(period), source: meta('1d').source + ' · 由日K聚合', bars: sub }, null, 2),
        'utf8'
      );
    }
  } finally {
    await releaseKlineLock(lock);
  }
  // 四档宏观序列与日 K 同源同请求，跟着一起落盘
  if (!DRY) await flushMacro(new Date().toISOString());
}

// 已有数据覆盖的日期：这些天**不需要再请求**（中债在工作日返回的 srcDate 就是当天，
// 非交易日返回空表头 ⇒ 只有节假日回退才可能落到别的日期，那天本来也不在 haveDays 里）。
// 断点续跑时能省掉全部已完成的请求（否则每次重跑都要重抓几千天）。
// 3.14.0：判据从「1Y 日 K 有这天」升级为「日 K + 5Y/10Y/30Y 序列都有这天」，
//   否则已有的 4116 根 1Y 历史会让新三档一天都补不上。
const haveDays = new Set(bars.map((b) => b.t));
const dayDone = (day) =>
  haveDays.has(day) &&
  macroDays.cn5y.has(day) && macroDays.cn10y.has(day) && macroDays.cn30y.has(day);

// 并发度：中债的逐日接口是「一个 workTime 一个请求」，彼此独立，
// 所以用少量并发把 4000+ 天压到二十分钟量级。单路实测约 0.65 秒/天（0.43 请求 + 0.22 间隔）。
// ⚠ 并发不能高：实测 3 路并发跑到第 1400 多天时中债开始返回 **HTTP 429**（限流）。
//   ⇒ 这里用 2 路 + 更长的间隔，并在遇到 429 时指数退避后重试当天。
const CONCURRENCY = 2;
const GAP_MS = 600;
// 429 的退避序列（毫秒）
const BACKOFF = [3000, 8000, 20000, 45000, 90000];

const days = [];
const stop = new Date(end + 'T00:00:00');
for (let t = new Date(from + 'T00:00:00'); t <= stop; t.setDate(t.getDate() + 1)) {
  const dow = t.getDay();
  if (dow !== 0 && dow !== 6) days.push(ymd(t));   // 跳过周末（中债不发曲线）
}
console.log(`  待抓工作日 ${days.length} 天（其中 ${days.filter((d) => dayDone(d)).length} 天四档齐备，跳过）`);

let ok = 0, miss = 0, err = 0, fetched = 0;
let cursor = 0;
let flushing = false;
const t0 = Date.now();

async function worker() {
  while (true) {
    const i = cursor++;
    if (i >= days.length) break;
    const day = days[i];
    if (dayDone(day)) continue;
    // 429（限流）单独处理：退避后重试当天，绝不因为限流就留下一个空洞
    let done = false;
    for (let attempt = 0; attempt <= BACKOFF.length && !done; attempt++) {
      if (attempt > 0) {
        const wait = BACKOFF[attempt - 1];
        console.log(`  ⚠ ${day} 被限流（429），${wait / 1000}s 后重试`);
        await sleep(wait);
      }
      try {
        const c = await fetchCgbCurve(day);
        if (c) {
          addCurve(c);                        // 四档序列（含首次播种的 cn1y 覆盖）
          fetched++;
          if (!seen.has(c.srcDate)) {
            seen.add(c.srcDate);
            bars.push({ t: c.srcDate, o: c.y1, c: c.y1, h: c.y1, l: c.y1, v: 0 });
            ok++;
          }
        } else {
          miss++;                            // 节假日 / 当天未发布
        }
        done = true;
      } catch (e) {
        const msg = String(e.message || e);
        if (/429/.test(msg) && attempt < BACKOFF.length) continue;   // 限流 → 退避重试
        err++;
        if (err <= 8) console.log(`  ⚠ ${day} 失败：${msg.slice(0, 80)}`);
        done = true;
      }
    }
    // 对中债友好一点：每次请求之间停一下（每路各自停 ⇒ 总并发仍是 CONCURRENCY）
    await sleep(GAP_MS);

    // 增量落盘：每攒够 FLUSH_EVERY 条曲线就写一次盘，进程被 kill 也不丢进度。
    // 计数用 fetched（取到的曲线数）而不是 ok（新增日 K 数）：回补新三档时
    // 1Y 日 K 大多已存在，用 ok 会一直不触发落盘。
    // flushing 标志防止并发 worker 同时写同一个文件。
    if (!DRY && !flushing && fetched - lastFlush >= FLUSH_EVERY) {
      flushing = true;
      try {
        await flush();
        lastFlush = fetched;
        console.log(
          `  … 已落盘 日K ${bars.length} 根（${bars[bars.length - 1].t}）` +
          ` · cn5y ${macroBars.cn5y.length} / cn10y ${macroBars.cn10y.length} / cn30y ${macroBars.cn30y.length} 根`
        );
      } finally {
        flushing = false;
      }
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

if (!DRY && (ok || fetched)) await flush();

bars.sort((a, b) => String(a.t).localeCompare(String(b.t)));
console.log(
  `[backfill-cgb1y] 新增 ${ok} 天 / 无数据 ${miss} 天 / 失败 ${err} 天，` +
  `耗时 ${Math.round((Date.now() - t0) / 1000)}s，共 ${bars.length} 根`
);
if (bars.length) {
  console.log(`  区间：${bars[0].t} ~ ${bars[bars.length - 1].t}（最新 ${bars[bars.length - 1].c}%）`);
}
for (const t of CGB_TENORS) {
  const arr = macroBars[t.key];
  if (!arr.length) { console.log(`  macro/${t.key}.json：空`); continue; }
  console.log(`  macro/${t.key}.json：${arr.length} 根（${arr[0].t} ~ ${arr[arr.length - 1].t}）`);
}

if (DRY) {
  console.log('[dry-run] 未写盘');
} else {
  await flush();
  console.log(`  已写入 ${OUT}`);
}
