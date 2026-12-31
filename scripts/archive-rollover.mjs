#!/usr/bin/env node
// scripts/archive-rollover.mjs
// archive → history 的**滚动交接**：让 data/archive 只留最近 N 天全文，超期那天先落成
// history **标题层**切片、校验通过后再删归档文件。
//
// 为什么要这一步：archive 每天 411–1,720 条带全文，每月单向涨约 28 MiB；history 是
// gap-only 的（刻意不覆盖 archive 的日期，见 docs/superpowers/specs/2026-11-02-history-news-design.md）。
// 两边并存 = 同一段时间存两份，且 archive 那份只涨不收。交接后 archive 有上界，
// 更早日期由 history 承担唯一真相。
//
// 3.17.0（2026-12-18）产品口径变更：**超期转档只留标题层**。
//   · 超 90 天的 archive 落到 history 时剥掉正文/摘要（summary / content 都不写），
//     只保留标题、来源、发布时间、原链接与检索/列表必需字段（id、channel、official 标记）；
//     读者点原文链接看全文。字段集见 history-slice.mjs 的 archiveItemToSlice。
//   · 快报与要闻流依赖的是当天/热窗 archive 全文，超期转档不碰保留窗口内的归档，
//     所以今日采集、早报生成与要闻流列表/排序/条数都不受影响。
//   · 重叠日的旧 history 切片若仍带摘要 s，也在该日到期时一并剥成标题层（条数不变）。
//
// 顺序（任何一步失败都停在删除之前）：
//   ① 合并出该日标题层切片（archive 只补 history 缺的条目，history 已有的不覆盖）；
//   ② 写 data/history/<day>.json → 回读校验条数与字段，失败则回滚刚写的文件；
//   ③ 校验通过才删 data/archive/<day>.json；
//   ④ 全量重建 data/history/index.json 与 data/index.json（归档索引）；
//   ⑤ 重建 data/search-history 分片（否则刚交接的日子会从历史搜索里掉出去）。
//
// 三条硬约束（改代码前先读，都是踩过的坑）：
//   · **不减条目，只降字段**：不走导出器的 --limit-per-day 400，archive 单日最多 1,720 条照样
//     全部搬过去；title / channel / url / ts / id 一个不丢，但摘要与正文按标题层策略删除。
//   · **重叠日取更全的那份**：archive 在重叠区间常常只是占位（08-20 archive 2 条、
//     history 1,195 条；09-01 甚至没有 archive 文件）。所以只补不覆盖，删之前逐日
//     校验「交接后条数 ≥ 交接前 max(history, archive)」，并校验全部条目均为标题层。
//   · **不假设 archive 日期连续**：整天空洞是常态，逐文件处理、按并集校验，不做区间假设。
//
// 保留窗口 N（ARCHIVE_KEEP_DAYS，默认 90 天）与图谱的关系：
//   · archive 是「当日源语料」。`node scripts/build-graph.mjs --recheck <day>` 需要它，
//     所以**recheck 的可用期 = archive 保留期 = N 天**；更早的日子只剩标题级切片，
//     重算会得到节点更少、覆盖度更低的图并被 write-once 固化 —— 别为省体积随手调小 N。
//   · 删档前过「图谱门禁」（graphGate）：仍在图谱 180 天保留窗口内的日子，必须已有可读的
//     data/graph/day/<day>.json（图谱是当天用全量语料生成后 write-once 固化的），否则拒绝删除。
//     唯一例外是图谱上线前的占位归档（更早于现存最早图谱归档、且条数远少于 history），
//     删掉不损失内容 —— 全量本来就在 history 里。
//   · 想彻底避开这个权衡就设 ARCHIVE_KEEP_DAYS=180，与图谱保留窗口对齐。
//
// 用法：
//   node scripts/archive-rollover.mjs                      # 真实交接（每日采集调用）
//   node scripts/archive-rollover.mjs --dry-run            # 只打印将做/被门禁挡下的日子
//   node scripts/archive-rollover.mjs --keep-days 90 --dry-run
//   node scripts/archive-rollover.mjs --max-days 5         # 单次最多交接 5 天（分批消化）
//   node scripts/archive-rollover.mjs --no-search-index    # 跳过 search-history 重建（调试）
//   ARCHIVE_KEEP_DAYS=120 node scripts/archive-rollover.mjs
//
// 退出码：0 成功（含「无到期日」「某日被门禁挡下」）/ 1 参数、IO 或校验失败

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  HISTORY_VERSION,
  addDays,
  beijingToday,
  briefIndexFlags,
  buildIndex,
  dayFromFilename,
  mergeDaySlices,
} from './news-db/history-slice.mjs';
import { readBriefingMeta } from '../src/brief-meta.mjs';
import { RETENTION_DAYS } from '../src/graph-build.mjs';
import { sharedLockPath, withSharedLock } from './briefing/core.mjs';
import { buildSearchHistory } from './build-search-history.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** archive 保留的新闻日数（与图谱 180 天保留窗口的关系见文件头「保留窗口 N」） */
export const ARCHIVE_KEEP_DAYS = 90;

const DAY_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.json$/;

const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const fmtMB = (n) => (n / 1024 / 1024).toFixed(2) + ' MB';
const fmtKB = (n) => (n / 1024).toFixed(1) + ' KB';

/** 北京时间 ISO（只用于 gen / generatedAt 字段，便于排查批次） */
function isoCN(now) {
  return new Date(now + 8 * 3600 * 1000).toISOString().slice(0, 19) + '+08:00';
}

export function parseArgs(argv = [], env = process.env) {
  const envKeep = Number(env.ARCHIVE_KEEP_DAYS);
  const out = {
    keepDays: Number.isFinite(envKeep) && envKeep >= 1 ? Math.floor(envKeep) : ARCHIVE_KEEP_DAYS,
    maxDays: 30,
    dryRun: false,
    searchIndex: true,
    now: null,
  };
  const take = (i, flag) => {
    const v = argv[i + 1];
    if (v == null || v.startsWith('--')) throw new Error(`${flag} 后面缺参数`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--no-search-index') out.searchIndex = false;
    else if (a === '--keep-days') out.keepDays = Number(take(i++, a));
    else if (a.startsWith('--keep-days=')) out.keepDays = Number(a.slice('--keep-days='.length));
    else if (a === '--max-days') out.maxDays = Number(take(i++, a));
    else if (a.startsWith('--max-days=')) out.maxDays = Number(a.slice('--max-days='.length));
    else if (a === '--now') out.now = take(i++, a);
    else if (a.startsWith('--now=')) out.now = a.slice('--now='.length);
    else throw new Error(`未知参数：${a}`);
  }
  if (!Number.isFinite(out.keepDays) || out.keepDays < 1) throw new Error('--keep-days 必须是 ≥1 的天数');
  if (!Number.isFinite(out.maxDays) || out.maxDays < 1) throw new Error('--max-days 必须是 ≥1 的天数');
  out.keepDays = Math.floor(out.keepDays);
  out.maxDays = Math.floor(out.maxDays);
  if (out.now != null && !Number.isFinite(Date.parse(out.now))) throw new Error(`--now 不是合法时间：${out.now}`);
  return out;
}

function readJson(file, dflt = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return dflt;
  }
}

function statSize(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

/** 目录下的日期文件集合（只看文件名） */
function listDays(dir) {
  const out = new Set();
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir)) {
    const d = dayFromFilename(f);
    if (d) out.add(d);
  }
  return out;
}

/** 原子写：先写 .tmp 再 rename，绝不落半成品 */
function writeAtomic(file, text) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

/** 索引比对忽略 generatedAt，避免每次运行都产生无意义改动（与导出器同口径） */
const stripVolatile = (s) => String(s).replace(/"generatedAt":\s*"[^"]*"/g, '"generatedAt":"_"');

/**
 * 图谱门禁：保留窗口内被删的那一天，必须已经有可读的图谱日归档。
 * 依据：图谱保留 180 天，删档后 --recheck 只剩切片源，会算出更薄的图并被 write-once 固化；
 * 已有当日图谱归档，至少页面不缺图，重算也留在 write-once 之外。
 *
 * 唯一的例外是「图谱上线前的日子」：早于现存最早一份图谱归档、且归档比 history 更薄的占位文件
 *（2026-08-20 archive 2 条 / history 1,195 条）。这种日子从来没有图谱归档、也永远不会有了，
 * 删掉不损失任何东西 —— 全量在 history 里，比归档那份厚得多。
 */
function graphGate({ day, graphDir, graphKeepFrom, graphFirst, archiveCount, historyCount }) {
  if (!graphKeepFrom || day < graphKeepFrom) return { ok: true, why: '' }; // 图谱早已裁掉这一天
  const file = path.join(graphDir, `${day}.json`);
  const doc = readJson(file, null);
  if (doc && doc.day === day && Array.isArray(doc.themes)) return { ok: true, why: '' };
  if (graphFirst && day < graphFirst && archiveCount < historyCount) {
    return { ok: true, why: `图谱上线前且归档更薄（archive ${archiveCount} / history ${historyCount}）` };
  }
  if (!doc) {
    return { ok: false, why: `图谱当日归档缺失（先 node scripts/build-graph.mjs --day ${day}）` };
  }
  if (doc.day !== day) return { ok: false, why: `图谱归档日期不符（${doc.day || '—'}）` };
  return { ok: false, why: '图谱归档结构不可读（缺 themes）' };
}

/**
 * 回读校验：条数不变量 + 从 archive 补进来的条目逐字段对得上 + 全切片必须是标题层。
 * history 原有的条目以 history 为准，不参与字段比对（只补不覆盖，但会被剥掉摘要）。
 */
function verifySlice(doc, { day, expectedCount, archiveItems, histIds }) {
  if (!doc || !Array.isArray(doc.items)) return '切片不可读';
  if (doc.d !== day) return `切片日期不符（${doc.d}）`;
  if (Number(doc.n) !== doc.items.length) return `n=${doc.n} 与 items=${doc.items.length} 不一致`;
  if (doc.items.length < expectedCount) return `条数 ${doc.items.length} 少于交接前 ${expectedCount}`;
  const byId = new Map();
  for (const x of doc.items) {
    if (!x || !x.i) continue;
    // 标题层硬约束：不得再带摘要 s 或正文 content
    if (Object.prototype.hasOwnProperty.call(x, 's')) return `标题层仍含摘要 ${x.i}`;
    if (Object.prototype.hasOwnProperty.call(x, 'content')) return `标题层仍含正文 ${x.i}`;
    if (!byId.has(x.i)) byId.set(x.i, []);
    byId.get(x.i).push(x);
  }
  for (const id of histIds) if (!byId.has(id)) return `历史条目丢失 ${id}`;
  for (const raw of archiveItems) {
    if (!raw || !raw.id) continue;
    const hits = byId.get(raw.id);
    if (!hits) return `缺条目 ${raw.id}`;
    if (histIds.has(raw.id)) continue;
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

/** 重建 data/history/index.json（整目录重建，与导出器同一 buildIndex + 早报字段映射） */
function rebuildHistoryIndex(root, { generatedAt }) {
  const dir = path.join(root, 'data', 'history');
  const briefs = readBriefingMeta(path.join(root, 'data', 'briefings'));
  const entries = [];
  for (const f of fs.readdirSync(dir)) {
    const day = dayFromFilename(f);
    if (!day) continue;
    const file = path.join(dir, f);
    const doc = readJson(file, null);
    if (!doc || !Array.isArray(doc.items)) continue;
    entries.push({ d: day, n: doc.items.length, b: statSize(file), ...briefIndexFlags(briefs.get(day)) });
  }
  const index = buildIndex(entries, { generatedAt });
  const text = JSON.stringify(index, null, 2);
  const idxFile = path.join(dir, 'index.json');
  withSharedLock(sharedLockPath(idxFile), () => {
    const old = fs.existsSync(idxFile) ? fs.readFileSync(idxFile, 'utf8') : '';
    if (stripVolatile(old) !== stripVolatile(text)) fs.writeFileSync(idxFile, text, 'utf8');
  });
  return index;
}

/**
 * 重建 data/index.json（归档索引）。
 * 字段集必须与 src/collect.mjs 的索引重建保持一致 —— 少一个 briefBackfill / briefAt，
 * 补写早报的标记会在下一轮交接后消失。改一处必须同步另一处。
 */
function rebuildArchiveIndex(root, { generatedAt }) {
  const archiveDir = path.join(root, 'data', 'archive');
  const briefs = readBriefingMeta(path.join(root, 'data', 'briefings'));
  const days = [];
  let total = 0;
  for (const f of fs.readdirSync(archiveDir).filter((x) => DAY_FILE_RE.test(x)).sort()) {
    const doc = readJson(path.join(archiveDir, f), { day: f.replace('.json', ''), items: [] });
    const b = briefs.get(doc.day);
    const n = Array.isArray(doc.items) ? doc.items.length : 0;
    days.push({
      day: doc.day,
      count: n,
      hasBriefing: !!b,
      ...(b && b.briefLine ? { briefLine: b.briefLine } : {}),
      ...(b ? { source: b.source } : {}),
      ...(b && b.backfill ? { briefBackfill: true } : {}),
      ...(b && b.at ? { briefAt: b.at } : {}),
    });
    total += n;
  }
  days.sort((a, b) => (a.day < b.day ? 1 : -1));
  const text = JSON.stringify({ generatedAt, total, days }, null, 2);
  const idxFile = path.join(archiveDir, '..', 'index.json');
  withSharedLock(sharedLockPath(idxFile), () => {
    const old = fs.existsSync(idxFile) ? fs.readFileSync(idxFile, 'utf8') : '';
    if (stripVolatile(old) !== stripVolatile(text)) fs.writeFileSync(idxFile, text, 'utf8');
  });
  return { days: days.length, total };
}

/** 交接口径的日期覆盖：archive ∪ history，并集必须是连续的（逐日核对由调用方做） */
function coverageOf(root) {
  const archive = listDays(path.join(root, 'data', 'archive'));
  const history = listDays(path.join(root, 'data', 'history'));
  return { archive, history, union: new Set([...archive, ...history]) };
}

export function run({ root = ROOT, argv = process.argv.slice(2), now = Date.now(), log = console.log, warn = console.warn, errorLog = console.error } = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    errorLog(`[rollover] ${e.message}`);
    return 1;
  }
  const at = opts.now ? Date.parse(opts.now) : now;
  const generatedAt = isoCN(at);
  const today = beijingToday(at);
  const keepFrom = addDays(today, -(opts.keepDays - 1));

  const archiveDir = path.join(root, 'data', 'archive');
  const historyDir = path.join(root, 'data', 'history');
  const graphDir = path.join(root, 'data', 'graph', 'day');
  if (!fs.existsSync(archiveDir)) {
    errorLog(`[rollover] 找不到归档目录：${path.relative(root, archiveDir)}`);
    return 1;
  }

  const before = coverageOf(root);
  const archiveDays = [...before.archive].sort();
  const expired = archiveDays.filter((d) => d < keepFrom);

  log(`[rollover] 保留 ${opts.keepDays} 天 · 今日 ${today} · 到期线 ${keepFrom}${opts.dryRun ? ' · dry-run 不写盘' : ''}`);
  log(
    `[rollover] archive ${archiveDays.length} 天（到期 ${expired.length} 天）· history ${before.history.size} 天` +
      ` · 并集 ${before.union.size} 天`
  );
  if (!expired.length) {
    log(`[rollover] 无到期日：archive 仍是最近 ${opts.keepDays} 天的全文源，无需交接`);
    return 0;
  }

  // 图谱保留窗口锚在最新图谱日（与 build-graph 的 collectEntries 同口径）
  const graphDays = [...listDays(graphDir)].sort();
  const graphLatest = graphDays.length ? graphDays[graphDays.length - 1] : null;
  const graphFirst = graphDays.length ? graphDays[0] : null;
  const graphKeepFrom = graphLatest ? addDays(graphLatest, -(RETENTION_DAYS - 1)) : null;

  const retired = [];
  const blocked = [];
  const failed = [];

  for (const day of expired) {
    if (retired.length >= opts.maxDays) break;

    const archFile = path.join(archiveDir, `${day}.json`);
    const archBytes = statSize(archFile);
    const archDoc = readJson(archFile, null);
    if (!archDoc || !Array.isArray(archDoc.items)) {
      failed.push({ day, why: '归档文件不可读（保留，不删）' });
      continue;
    }
    const histFile = path.join(historyDir, `${day}.json`);
    const hadHistory = fs.existsSync(histFile);
    const oldHistText = hadHistory ? fs.readFileSync(histFile, 'utf8') : '';
    const histDoc = hadHistory ? readJson(histFile, null) : null;
    if (hadHistory && (!histDoc || !Array.isArray(histDoc.items))) {
      failed.push({ day, why: 'history 切片不可读（保留，不删）' });
      continue;
    }
    const histItems = histDoc ? histDoc.items : [];
    const histIds = new Set(histItems.map((x) => x && x.i).filter(Boolean));

    // ① 图谱门禁
    const gate = graphGate({
      day,
      graphDir,
      graphKeepFrom,
      graphFirst,
      archiveCount: archDoc.items.length,
      historyCount: histItems.length,
    });
    if (!gate.ok) {
      blocked.push({ day, why: gate.why });
      continue;
    }

    // ② 合并（重叠日以 history 为准，只补不覆盖；两边最终都压成标题层）
    //    3.19.1：把 day 传进去——archive 补入的缺时间条目用新闻日锚点兜底 p，
    //    否则缺 p 的条目会进搜索分片并被 validateChunk 判「field」（2026-12-31 事故）。
    const merged = mergeDaySlices(histItems, archDoc.items, { day });
    const beforeMax = Math.max(histItems.length, archDoc.items.length);
    if (merged.items.length < beforeMax) {
      failed.push({
        day,
        why: `合并后 ${merged.items.length} 条 < 交接前 max(history ${histItems.length}, archive ${archDoc.items.length})`,
      });
      continue;
    }

    const changed = merged.added > 0 || merged.stripped > 0;
    let wrote = false;
    let sliceBytes = 0;
    if (changed) {
      const doc = { v: HISTORY_VERSION, d: day, n: merged.items.length, gen: generatedAt, items: merged.items };
      const text = JSON.stringify(doc);
      sliceBytes = Buffer.byteLength(text);
      if (!opts.dryRun) {
        writeAtomic(histFile, text);
        const bad = verifySlice(readJson(histFile, null), {
          day,
          expectedCount: beforeMax,
          archiveItems: archDoc.items,
          histIds,
        });
        if (bad) {
          // 回滚刚写的切片，归档原样保留 —— 失败必须停在删除之前
          if (hadHistory) fs.writeFileSync(histFile, oldHistText, 'utf8');
          else fs.rmSync(histFile, { force: true });
          failed.push({ day, why: `回读校验失败：${bad}` });
          continue;
        }
        wrote = true;
      }
    }

    // ③ 校验通过，才删归档
    if (!opts.dryRun) fs.rmSync(archFile, { force: true });
    retired.push({
      day,
      histBefore: histItems.length,
      archCount: archDoc.items.length,
      histAfter: merged.items.length,
      added: merged.added,
      stripped: merged.stripped,
      wrote,
      hadHistory,
      histOldBytes: hadHistory ? Buffer.byteLength(oldHistText) : 0,
      sliceBytes,
      archBytes,
    });
  }

  for (const r of retired) {
    const bits = [];
    if (r.added) bits.push(`补 ${r.added}`);
    if (r.stripped) bits.push(`去摘要 ${r.stripped}`);
    const tail = r.wrote
      ? `history ${r.histBefore} → ${r.histAfter} 条（${bits.join('、')}）· ${r.hadHistory ? '重写已有切片' : '新建切片'} ${fmtKB(r.sliceBytes)}`
      : `history ${r.histBefore} 条不变（归档更薄且已是标题层，只删不写）`;
    log(
      `[rollover] ${opts.dryRun ? '将交接' : '已交接'} ${r.day}：${tail} · 删除归档 ${r.archCount} 条 / ${fmtKB(r.archBytes)}`
    );
  }
  for (const b of blocked) warn(`[rollover] ⚠ 跳过 ${b.day}：${b.why}`);
  for (const f of failed) errorLog(`[rollover] ✗ ${f.day} 交接失败：${f.why}`);

  const freedB = retired.reduce((a, r) => a + r.archBytes, 0);
  const oldSliceB = retired.reduce((a, r) => a + (r.wrote ? r.histOldBytes : 0), 0);
  const newSliceB = retired.reduce((a, r) => a + (r.wrote ? r.sliceBytes : 0), 0);
  const rewritten = retired.filter((r) => r.wrote && r.hadHistory).length;
  const created = retired.filter((r) => r.wrote && !r.hadHistory).length;
  log(
    `[rollover] ${opts.dryRun ? '计划' : '本次'}交接 ${retired.length} 天 · 归档腾出 ${fmtMB(freedB)}` +
      ` + 重写旧切片 ${fmtMB(oldSliceB)} − 写入切片 ${fmtMB(newSliceB)} = 净减 ${fmtMB(freedB + oldSliceB - newSliceB)}` +
      `（新建 ${created} 天 / 重写 ${rewritten} 天）` +
      ` · 被门禁挡下 ${blocked.length} 天 · 失败 ${failed.length} 天`
  );

  if (!retired.length) {
    if (failed.length) {
      errorLog('[rollover] 有失败日，未做任何索引/分片重建（归档未删，可重跑）');
      return 1;
    }
    return 0;
  }

  if (!opts.dryRun) {
    // ④ 重建两个索引
    const hi = rebuildHistoryIndex(root, { generatedAt });
    const ai = rebuildArchiveIndex(root, { generatedAt });
    log(`[rollover] history/index.json ${hi.days.length} 天 · 共 ${hi.total} 条（${hi.from || '—'}..${hi.to || '—'}）`);
    log(`[rollover] data/index.json ${ai.days} 天 · 共 ${ai.total} 条`);

    // ⑤ 重建搜索分片（按当前 archive ∪ history 的全集重算）
    //    3.19.1：重建失败**降级为警告、不再阻断交接**——分片过期只影响「热窗之外的
    //    历史检索」，而在这里返回非 0 会让 collect.yml 第 5 步失败 ⇒ 推送被跳过 ⇒
    //    整条采集链路停摆（2026-12-31 事故：10-02 一条 ts=0 的条目让采集断了 6 小时，
    //    且本机回退任务不断把未交接状态推回来，形成死循环）。
    //    archive/两个索引的交接在上一步已经完成且自洽，先推出去，分片下一轮重试（幂等）。
    if (opts.searchIndex) {
      const rc = buildSearchHistory({ generatedAt, dataDir: path.join(root, 'data') });
      if (rc !== 0) {
        errorLog(`[rollover] ⚠ search-history 重建失败（exit ${rc}）——交接继续（分片可能过期，下一轮采集会重试；也可手动 node scripts/build-search-history.mjs）`);
      } else {
        log('[rollover] data/search-history 分片已重建');
      }
    }

    // 并集必须与交接前逐日一致：少一天就是缺口，多一天说明并集本该有
    const after = coverageOf(root);
    const lost = [...before.union].filter((d) => !after.union.has(d)).sort();
    if (lost.length) {
      errorLog(`[rollover] ✗ 交接后出现缺口：${lost.join(', ')}`);
      return 1;
    }
    log(`[rollover] 覆盖校验通过：并集 ${after.union.size} 天，与交接前一致（无缺口）`);
  } else {
    const projectedArchive = archiveDays.length - retired.length;
    log(
      `[rollover] dry-run 预估：archive ${archiveDays.length} → ${projectedArchive} 天` +
        ` · history ${before.history.size} → ${before.history.size + retired.filter((r) => !r.histBefore).length} 天`
    );
  }

  if (failed.length) {
    errorLog('[rollover] 有失败日：归档未删，修好后重跑即可（幂等）');
    return 1;
  }
  return 0;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  process.exitCode = run();
}
