#!/usr/bin/env node
// scripts/periodic/backfill-history-year.mjs
// 把「目标年还没进 history、但仍压在 data/archive 里」的日子，预写成 history 标题层切片，
// 并重建 data/history/index.json —— 让年报的 coverage 口径（history 当年每日 n 之和）能凑齐整年。
//
// 为什么需要这一步：年报只能取 data/history/index.json 当年求和，而 archive 保留 90 天
// （scripts/archive-rollover.mjs 的 ARCHIVE_KEEP_DAYS）。上一年最后 90 天还压在 archive 里，
// 于是**每年 1 月 1 日触发时，上一年在 history 里必然不满 365 天**
// （scripts/periodic/check-annual-inputs.mjs 的 0.3 会判 coverFullYear=false）。
// 与其等 3 月底自然到期，不如按同一口径提前补齐。
//
// 口径与 scripts/archive-rollover.mjs **完全一致**（共用 scripts/news-db/history-slice.mjs 的
// mergeDaySlices），所以后续 rollover 到期时再跑一次会算出同样的条数：
// added=0 / stripped=0 → 不重写切片、只删 archive 并重建索引 —— 数字不会漂移。
//   · archive 全部条目转标题层（只留 i/t/u/c/o/k/p，剥掉摘要与正文）；
//   · 缺 ts 的条目用新闻日锚点（北京 08:00）兜底，避免进搜索分片时缺 p 断链；
//   · archive 自身的重复 id 逐条保留，条数 = archive 该日条数。
//
// **本脚本不删 archive 文件**：删档是 rollover 的职责，90 天保留窗口不被提前打破。
// **本脚本不碰 data/index.json / data/archive/ / data/briefings/**：只写 data/history/。
//
// 用法：
//   node scripts/periodic/backfill-history-year.mjs 2026              # 补目标年的缺口
//   node scripts/periodic/backfill-history-year.mjs 2026 --dry-run    # 只看会补什么，不写盘
//   node scripts/periodic/backfill-history-year.mjs --from 2026-10-05 --to 2026-12-31
//   node scripts/periodic/backfill-history-year.mjs 2026 --force      # 重写已有切片（默认跳过）
//
// 退出码：0 成功 / 1 参数或 IO 失败 / 2 补录后目标年仍未整年覆盖

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  HISTORY_VERSION,
  buildIndex,
  briefIndexFlags,
  dayFromFilename,
  mergeDaySlices,
} from '../news-db/history-slice.mjs';
import { readBriefingMeta } from '../../src/brief-meta.mjs';
import { sharedLockPath, withSharedLock } from '../briefing/core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HISTORY_DIR = path.join(ROOT, 'data', 'history');
const ARCHIVE_DIR = path.join(ROOT, 'data', 'archive');
const IDX_FILE = path.join(HISTORY_DIR, 'index.json');

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')
    ? process.argv[i + 1]
    : dflt;
};
const flag = (name) => process.argv.includes('--' + name);

const isLeap = (y) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const fmtKB = (n) => (n / 1024).toFixed(1) + ' KB';

function nowCN() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 19) + '+08:00';
}

function addDays(day, n) {
  const t = new Date(day + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

function daysInRange(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

function listDayFiles(dir) {
  if (!fs.existsSync(dir)) return new Set();
  const out = new Set();
  for (const f of fs.readdirSync(dir)) {
    const d = dayFromFilename(f);
    if (d) out.add(d);
  }
  return out;
}

function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

/**
 * 回读校验：条数不变量 + archive 条目逐字段对得上 + 全部标题层。
 * 与 archive-rollover.mjs 的 verifySlice 同口径。
 */
function verifySlice(doc, { day, archiveItems }) {
  if (!doc || !Array.isArray(doc.items)) return '切片不可读';
  if (doc.d !== day) return '切片日期不符';
  if (Number(doc.n) !== doc.items.length) return `n=${doc.n} 与 items=${doc.items.length} 不一致`;
  if (doc.items.length < archiveItems.length) return `条数 ${doc.items.length} 少于 archive ${archiveItems.length}`;
  const byId = new Map();
  for (const x of doc.items) {
    if (!x || !x.i) continue;
    if (Object.prototype.hasOwnProperty.call(x, 's')) return `标题层仍含摘要 ${x.i}`;
    if (Object.prototype.hasOwnProperty.call(x, 'content')) return `标题层仍含正文 ${x.i}`;
    if (!byId.has(x.i)) byId.set(x.i, []);
    byId.get(x.i).push(x);
  }
  for (const raw of archiveItems) {
    if (!raw || !raw.id) continue;
    const hits = byId.get(raw.id);
    if (!hits) return `缺条目 ${raw.id}`;
    const ok = hits.some((hit) =>
      hit.t === norm(raw.title) &&
      norm(raw.url) === norm(hit.u) &&
      norm(raw.channel) === norm(hit.c) &&
      (!(Number(raw.ts) > 0) || Number(hit.p) === Number(raw.ts))
    );
    if (!ok) return `条目字段不一致 ${raw.id}`;
  }
  return '';
}

/** 重建 data/history/index.json（整目录重建，与 rollover 同一 buildIndex + 早报字段映射） */
function rebuildHistoryIndex(generatedAt) {
  const briefs = readBriefingMeta(path.join(ROOT, 'data', 'briefings'));
  const entries = [];
  for (const f of fs.readdirSync(HISTORY_DIR)) {
    const day = dayFromFilename(f);
    if (!day) continue;
    const file = path.join(HISTORY_DIR, f);
    let doc = null;
    try {
      doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    if (!doc || !Array.isArray(doc.items)) continue;
    entries.push({
      d: day,
      n: doc.items.length,
      b: fs.statSync(file).size,
      ...briefIndexFlags(briefs.get(day)),
    });
  }
  const index = buildIndex(entries, { generatedAt });
  const text = JSON.stringify(index, null, 2);
  const stripVolatile = (s) => String(s).replace(/"generatedAt":\s*"[^"]*"/g, '"generatedAt":"_"');
  withSharedLock(sharedLockPath(IDX_FILE), () => {
    const old = fs.existsSync(IDX_FILE) ? fs.readFileSync(IDX_FILE, 'utf8') : '';
    if (stripVolatile(old) !== stripVolatile(text)) fs.writeFileSync(IDX_FILE, text, 'utf8');
  });
  return index;
}

function main() {
  const yearArg = process.argv.slice(2).find((a) => /^\d{4}$/.test(a)) || '';
  const fromArg = arg('from', '');
  const toArg = arg('to', '');
  const force = flag('force');
  const dry = flag('dry-run');

  let from = fromArg;
  let to = toArg;
  let year = '';
  if (!from || !to) {
    year = yearArg || String(new Date(Date.now() + 8 * 3600 * 1000).getUTCFullYear() - 1);
    if (!/^\d{4}$/.test(year)) {
      console.error('[backfill] 需要目标年 YYYY（位置参数）或 --from/--to');
      return 1;
    }
    from = fromArg || year + '-01-01';
    to = toArg || year + '-12-31';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) {
    console.error('[backfill] 区间非法');
    return 1;
  }
  if (!fs.existsSync(HISTORY_DIR) || !fs.existsSync(ARCHIVE_DIR)) {
    console.error('[backfill] 找不到 data/history 或 data/archive');
    return 1;
  }

  const generatedAt = nowCN();
  const historyDays = listDayFiles(HISTORY_DIR);
  const archiveDays = listDayFiles(ARCHIVE_DIR);

  const planned = [];
  const skipped = [];
  const noArchive = [];
  for (const day of daysInRange(from, to)) {
    if (historyDays.has(day) && !force) { skipped.push(day); continue; }
    if (!archiveDays.has(day)) { noArchive.push(day); continue; }
    planned.push(day);
  }

  console.log(`[backfill] ${dry ? 'dry-run（未写盘）· ' : ''}区间 ${from}~${to}`);
  console.log(
    `[backfill] history ${historyDays.size} 天 · archive ${archiveDays.size} 天 · ` +
      `待补 ${planned.length} 天 / 已有跳过 ${skipped.length} 天 / 两边都没有 ${noArchive.length} 天`
  );

  let written = 0;
  let totalItems = 0;
  for (const day of planned) {
    const archFile = path.join(ARCHIVE_DIR, day + '.json');
    let archDoc = null;
    try {
      archDoc = JSON.parse(fs.readFileSync(archFile, 'utf8'));
    } catch (e) {
      console.error(`[backfill] ✗ ${day} archive 不可读：${e.message}`);
      return 1;
    }
    const archItems = Array.isArray(archDoc.items) ? archDoc.items : [];
    if (!archItems.length) { noArchive.push(day); continue; }

    // 与 rollover 同一个 mergeDaySlices：archive → 标题层
    const merged = mergeDaySlices([], archItems, { day });
    const doc = { v: HISTORY_VERSION, d: day, n: merged.items.length, gen: generatedAt, items: merged.items };
    const text = JSON.stringify(doc);
    const file = path.join(HISTORY_DIR, day + '.json');

    if (dry) {
      console.log(`[backfill] 将补 ${day}：${doc.n} 条 · ${fmtKB(Buffer.byteLength(text))}`);
      totalItems += doc.n;
      continue;
    }

    writeAtomic(file, text);
    const bad = verifySlice(JSON.parse(fs.readFileSync(file, 'utf8')), { day, archiveItems: archItems });
    if (bad) {
      fs.rmSync(file, { force: true });
      console.error(`[backfill] ✗ ${day} 回读校验失败：${bad}（已回滚，不留半成品）`);
      return 1;
    }
    written++;
    totalItems += doc.n;
    console.log(`[backfill] 已补 ${day}：${doc.n} 条 · ${fmtKB(Buffer.byteLength(text))}`);
  }

  if (noArchive.length) {
    console.log(`[backfill] 提示：${noArchive.length} 天在 history 与 archive 都没有（${noArchive.slice(0, 5).join(', ')}${noArchive.length > 5 ? ' …' : ''}）`);
  }

  let index = null;
  if (!dry) {
    index = rebuildHistoryIndex(generatedAt);
    console.log(
      `[backfill] history/index.json ${index.days.length} 天 · 覆盖 ${index.from}~${index.to} · 共 ${index.total} 条`
    );
  }

  // 目标年覆盖自检
  const targetYear = (from + to).slice(0, 4);
  const expected = isLeap(Number(targetYear)) ? 366 : 365;
  const cur = index || JSON.parse(fs.readFileSync(IDX_FILE, 'utf8'));
  const yearDays = (cur.days || []).filter((d) => String(d.d).slice(0, 4) === targetYear);
  const yearItems = yearDays.reduce((a, d) => a + (Number(d.n) || 0), 0);
  const full = yearDays.length === expected
    && cur.from <= targetYear + '-01-01'
    && cur.to >= targetYear + '-12-31';
  console.log(
    `[backfill] ${targetYear} 年：${yearDays.length}/${expected} 天 · newsItems ${yearItems} · 整年覆盖 ${full ? '是' : '否'}`
  );
  if (!dry && !full) {
    console.error('[backfill] 目标年仍未整年覆盖 —— 年报不得落盘');
    return 2;
  }
  if (dry) {
    console.log(`[backfill] dry-run 结束：待补 ${planned.length} 天 · 合计 ${totalItems} 条`);
  } else {
    console.log(`[backfill] 完成：写入 ${written} 天 · 合计 ${totalItems} 条 · archive 文件保留（由 rollover 到期时自行删除）`);
  }
  return 0;
}

process.exitCode = main();
