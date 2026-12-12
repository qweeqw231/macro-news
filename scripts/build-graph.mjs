#!/usr/bin/env node
// scripts/build-graph.mjs
// 3.10.0：热点图谱归档生成器（只做 IO 与循环；口径全部在 src/graph-build.mjs）。
//
// 用法：
//   node scripts/build-graph.mjs                      # 归档刚结束的新闻日；已存在则跳过
//   node scripts/build-graph.mjs --day 2026-12-11     # 指定单日
//   node scripts/build-graph.mjs --backfill 3         # 补最近 3 个完整新闻日里缺失的（定时任务用 3）
//   node scripts/build-graph.mjs --recheck 2026-12-10 --reason "词表补词，重算"
//                                                     # 唯一改写入口：必须写原因；保留原 archivedAt
//   node scripts/build-graph.mjs --dry-run            # 只打印将写/将删的文件
//   node scripts/build-graph.mjs --granularity day    # 粒度分派；week/month/year 直接 exit 2
//
// 规则（设计文档 §1.2 / §4）：
//   · write-once：目标文件已存在就跳过，**不改写**；唯一改写入口是 --recheck。
//   · 先写日文件、再重写索引；索引 bytes 取写完后的实际大小。
//   · 原子写：先写 *.tmp 再 rename（与 src/kline-lock.mjs 一致），绝不落半成品。
//   · 单日失败跳过该日并 console.error；只要有一天失败，进程以 1 退出
//     （定时任务据此标红且不推半套数据；次日 --backfill 3 自动愈合，§4.3）。
//   · 工作树只留最近 180 个新闻日，更早的删文件、索引里保留 status:"pruned"。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { addDays, newsToday } from '../src/news-day.mjs';
import { INSTRUMENTS } from '../src/graph-transmissions.mjs';
import {
  CALC_VERSION,
  RETENTION_DAYS,
  applyRecheck,
  archivePathFor,
  buildDayArchive,
  buildIndex,
  isoCN,
  serializeArchive,
  toMs,
} from '../src/graph-build.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_FILE_RE = /^\d{4}-\d{2}-\d{2}\.json$/;

/** 解析命令行；不合法直接抛错（调用方转成 exit 1） */
export function parseArgs(argv = []) {
  const out = { day: null, backfill: 0, recheck: null, reason: null, dryRun: false, granularity: 'day' };
  const take = (i, flag) => {
    const v = argv[i + 1];
    if (v == null || v.startsWith('--')) throw new Error(`${flag} 后面缺参数`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--granularity') out.granularity = take(i++, a);
    else if (a.startsWith('--granularity=')) out.granularity = a.slice('--granularity='.length);
    else if (a === '--day') out.day = take(i++, a);
    else if (a.startsWith('--day=')) out.day = a.slice('--day='.length);
    else if (a === '--backfill') out.backfill = Number(take(i++, a));
    else if (a.startsWith('--backfill=')) out.backfill = Number(a.slice('--backfill='.length));
    else if (a === '--recheck') out.recheck = take(i++, a);
    else if (a.startsWith('--recheck=')) out.recheck = a.slice('--recheck='.length);
    else if (a === '--reason') out.reason = take(i++, a);
    else if (a.startsWith('--reason=')) out.reason = a.slice('--reason='.length);
    else throw new Error(`未知参数：${a}`);
  }
  if (!['day', 'week', 'month', 'year'].includes(out.granularity)) {
    throw new Error(`未知粒度：${out.granularity}`);
  }
  for (const k of ['day', 'recheck']) {
    if (out[k] == null) continue;
    if (!DAY_RE.test(out[k])) throw new Error(`--${k} 必须是 YYYY-MM-DD：${out[k]}`);
    // 格式对不等于日期存在：2026-13-45 / 2026-02-30 要在这里就拒掉，
    // 否则会走到「读不到归档」才失败，日志里看不出是参数写错了。
    const t = Date.parse(`${out[k]}T00:00:00Z`);
    if (!Number.isFinite(t) || new Date(t).toISOString().slice(0, 10) !== out[k]) {
      throw new Error(`--${k} 不是真实存在的日期：${out[k]}`);
    }
  }
  if (!Number.isInteger(out.backfill) || out.backfill < 0) {
    throw new Error(`--backfill 必须是非负整数：${out.backfill}`);
  }
  if (out.recheck && (out.day || out.backfill > 0)) {
    throw new Error('--recheck 不能与 --day / --backfill 同时使用');
  }
  if (out.day && out.backfill > 0) {
    throw new Error('--day 不能与 --backfill 同时使用');
  }
  if (out.recheck && !String(out.reason || '').trim()) {
    throw new Error('--recheck 必须带 --reason "<原因>"（原因要写进归档与 commit message）');
  }
  return out;
}

/**
 * 本次要处理哪些新闻日（倒序，最近的在前）。
 *   · --recheck / --day：就那一天；
 *   · --backfill N：以**刚结束的新闻日**结尾的最近 N 个完整新闻日（不含今天，今天还没收口）；
 *   · 无参数：刚结束的新闻日。
 */
export function targetDays({ opts, now }) {
  const prev = addDays(newsToday(toMs(now)), -1);
  if (opts.recheck) return [opts.recheck];
  if (opts.day) return [opts.day];
  if (opts.backfill > 0) {
    const out = [];
    for (let i = 0; i < opts.backfill; i++) out.push(addDays(prev, -i));
    return out;
  }
  return [prev];
}

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

/** 原子写：先 *.tmp 再 rename；失败时不会留下半成品 */
export function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

/** 读一个新闻日的全部输入（缺什么就如实缺，不猜） */
export function loadDayInputs(root, day) {
  const archivePath = path.join(root, 'data', 'archive', `${day}.json`);
  if (!fs.existsSync(archivePath)) {
    throw new Error(`缺少当日归档 data/archive/${day}.json`);
  }
  const archive = readJson(archivePath);
  const items = Array.isArray(archive.items) ? archive.items : [];

  // 前一新闻日的图谱归档：没有、或读坏了都按「不可比」处理（不静默混读）
  const prevDay = addDays(day, -1);
  const prevPath = path.join(root, 'data', 'graph', 'day', `${prevDay}.json`);
  let prev = null;
  if (fs.existsSync(prevPath)) {
    try { prev = readJson(prevPath); } catch { prev = null; }
  }

  // 标的显示名以 data/quotes.json 为准（行情卡上就是这个名），退回数据文件自身的 name
  let quoteNames = new Map();
  const quotesPath = path.join(root, 'data', 'quotes.json');
  if (fs.existsSync(quotesPath)) {
    try {
      const q = readJson(quotesPath);
      quoteNames = new Map((q.quotes || []).map((x) => [x.key, x.name]));
    } catch { quoteNames = new Map(); }
  }

  const series = {};
  for (const def of INSTRUMENTS) {
    const rel = def.series === 'macro' ? `data/macro/${def.key}.json` : `data/kline/${def.key}.json`;
    const p = path.join(root, rel);
    let doc = null;
    if (fs.existsSync(p)) {
      try { doc = readJson(p); } catch { doc = null; }
    }
    const bars = Array.isArray(doc?.bars)
      ? doc.bars.map((b) => ({ t: b.t, c: def.series === 'macro' ? b.v : b.c }))
      : [];
    series[def.key] = { name: quoteNames.get(def.key) || doc?.name || null, bars };
  }
  return { items, prev, series };
}

/** 扫盘面上的日文件 + 旧索引里的 pruned 条目，按保留窗口产出索引条目 */
function collectEntries({ root, opts, log, res }) {
  const graphDir = path.join(root, 'data', 'graph');
  const dayDir = path.join(graphDir, 'day');
  const indexPath = path.join(graphDir, 'index.json');

  let oldIndex = null;
  if (fs.existsSync(indexPath)) {
    try { oldIndex = readJson(indexPath); } catch { oldIndex = null; }
  }
  const oldPruned = new Map();
  for (const it of oldIndex?.granularities?.day?.items || []) {
    if (it && it.status === 'pruned' && DAY_RE.test(String(it.day))) oldPruned.set(it.day, it);
  }

  const days = fs.existsSync(dayDir)
    ? fs.readdirSync(dayDir).filter((f) => DAY_FILE_RE.test(f)).map((f) => f.slice(0, 10)).sort()
    : [];
  const latest = days.length ? days[days.length - 1] : null;
  const keepFrom = latest ? addDays(latest, -(RETENTION_DAYS - 1)) : null;

  const entries = [];
  for (const day of days) {
    const file = path.join(dayDir, `${day}.json`);
    let doc = null;
    try { doc = readJson(file); } catch { doc = null; }
    if (keepFrom && day < keepFrom) {
      // 超出保留窗口：删工作树文件，索引保留 pruned 条目（页面据此置灰且不发请求）
      const old = oldPruned.get(day) || {};
      res.pruned.push(day);
      log(`[graph] ${day} 超出 ${RETENTION_DAYS} 天保留窗口，${opts.dryRun ? '将删除' : '已删除'} data/graph/day/${day}.json`);
      if (!opts.dryRun) fs.rmSync(file, { force: true });
      entries.push({
        day,
        status: 'pruned',
        file: null,
        bytes: null,
        archivedAt: doc?.archivedAt ?? old.archivedAt ?? null,
        calcVersion: doc?.calcVersion ?? old.calcVersion ?? null,
        backfill: doc?.backfill ?? old.backfill ?? null,
      });
      continue;
    }
    entries.push({
      day,
      status: doc?.meta?.degraded?.length ? 'degraded' : 'ok',
      file: `${day}.json`,
      bytes: fs.statSync(file).size,
      archivedAt: doc?.archivedAt ?? null,
      calcVersion: doc?.calcVersion ?? null,
      backfill: doc?.backfill ?? null,
    });
  }
  // 更早被裁掉的日期：文件早已不在工作树，索引条目必须留着（§2.5）
  for (const [day, it] of oldPruned) {
    if (entries.some((e) => e.day === day)) continue;
    entries.push({
      day,
      status: 'pruned',
      file: null,
      bytes: null,
      archivedAt: it.archivedAt ?? null,
      calcVersion: it.calcVersion ?? null,
      backfill: it.backfill ?? null,
    });
  }
  return { entries, indexPath };
}

/**
 * 跑一轮生成。
 * @param {object} o
 * @param {string} [o.root]     仓库根（测试用临时目录）
 * @param {string[]} [o.argv]  命令行参数
 * @param {number|Date|string} [o.now]
 * @param {(msg: string) => void} [o.log]
 * @param {(msg: string) => void} [o.error]
 * @returns {{written: string[], skipped: string[], pruned: string[], failed: string[],
 *            indexWritten: boolean, exitCode: number}}
 */
export function run({ root = ROOT, argv = [], now = Date.now(), log = console.log, error = console.error } = {}) {
  const res = { written: [], skipped: [], pruned: [], failed: [], indexWritten: false, exitCode: 0 };

  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    error(`[graph] 参数错误：${e.message}`);
    res.exitCode = 1;
    return res;
  }
  // 粒度分派：本期只实现日粒度，明确失败、不产出空文件（§7.3）
  if (opts.granularity !== 'day') {
    error('[graph] 本期只实现日粒度');
    res.exitCode = 2;
    return res;
  }

  const nowMs = toMs(now);
  const days = targetDays({ opts, now: nowMs });
  const dayDir = path.join(root, 'data', 'graph', 'day');

  for (const day of days) {
    const file = path.join(dayDir, `${day}.json`);
    const exists = fs.existsSync(file);
    if (exists && !opts.recheck) {
      res.skipped.push(day);
      log(`[graph] ${day} 已归档，跳过（write-once）`);
      continue;
    }
    if (opts.recheck && !exists) {
      res.failed.push(day);
      error(`[graph] --recheck ${day}：data/graph/day/${day}.json 不存在，无从重算`);
      continue;
    }
    try {
      const { items, prev, series } = loadDayInputs(root, day);
      let doc = buildDayArchive({ day, items, prev, series, now: nowMs });
      if (opts.recheck) {
        const old = readJson(file);
        if (old.calcVersion === CALC_VERSION) {
          log(`[graph] 提示：${day} 原口径与当前相同（${CALC_VERSION}）。` +
            '若本次重算是因为词表/阈值/窗口变了，请先升 src/graph-build.mjs 的 CALC_VERSION 再重算。');
        }
        doc = applyRecheck(doc, { archivedAt: old.archivedAt, recheckedAt: isoCN(nowMs), reason: opts.reason });
      }
      const text = serializeArchive(doc);
      const bytes = Buffer.byteLength(text, 'utf8');
      const rel = archivePathFor('day', day);
      if (opts.dryRun) {
        res.written.push(day);
        log(`[graph] ${opts.recheck ? '将改写' : '将写入'} ${rel}（${bytes} 字节）`);
        continue;
      }
      writeAtomic(file, text);
      res.written.push(day);
      log(`[graph] 已归档 ${day} → ${rel}：${doc.themes.length} 主题 / ${doc.events.length} 事件 / ` +
        `${doc.instruments.length} 标的 / ${doc.transmissions.length} 传导 / ${doc.correlations.length} 相关，` +
        `${bytes} 字节${doc.meta.trimmed.length ? `，已裁剪 ${doc.meta.trimmed.join('、')}` : ''}` +
        `${doc.meta.degraded.length ? `，已降级 ${doc.meta.degraded.join('、')}` : ''}`);
    } catch (e) {
      res.failed.push(day);
      error(`[graph] ${day} 失败：${e.message}`);
    }
  }

  const { entries, indexPath } = collectEntries({ root, opts, log, res });
  // 只在「有归档 / 有裁剪」或「索引丢了但日文件还在」时重写索引 ——
  // 全部失败时不能凭空造一个空索引（那会让页面显示「暂无图谱归档」，把失败伪装成空态）。
  const needIndex = res.written.length > 0 || res.pruned.length > 0
    || (!fs.existsSync(indexPath) && entries.length > 0);
  if (needIndex && !opts.dryRun) {
    // 先写日文件、再重写索引；bytes 已经是写完后的实际大小
    const index = buildIndex({ entries, generatedAt: isoCN(nowMs) });
    writeAtomic(indexPath, `${JSON.stringify(index, null, 2)}\n`);
    res.indexWritten = true;
    log(`[graph] 已重写 data/graph/index.json（day 粒度 ${entries.length} 条，latest=${index.granularities.day.latest}）`);
  } else if (opts.dryRun && needIndex) {
    log('[graph] 将重写 data/graph/index.json');
  }

  log(`[graph] 完成：写入 ${res.written.length} 天、跳过 ${res.skipped.length} 天、` +
    `删除 ${res.pruned.length} 天、失败 ${res.failed.length} 天`);
  if (res.failed.length) res.exitCode = 1;
  return res;
}

function main() {
  const res = run({ argv: process.argv.slice(2) });
  if (res.exitCode) process.exitCode = res.exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
