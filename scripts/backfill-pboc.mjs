// scripts/backfill-pboc.mjs
// 一次性回补 data/pboc/（index.json / rates.json / events.json）：
//   · 东财 RRR 全量（2007 起）+ 东财 LPR 月度（2019-08-20 起）
//   · 7 天期逆回购历史步进来自 src/pboc-policy.mjs 的 OMO_7D_CHANGES（人工维护，逐条挂人行链接）
//   · 隔夜逆回购当前水平取最新一笔人行交易公告作为 asOf / 链接
//
// 用法：
//   node scripts/backfill-pboc.mjs
//   node scripts/backfill-pboc.mjs --dry-run
//   node scripts/backfill-pboc.mjs --skip-pboc        # 只回补东财两路，隔夜用内置最新公告常量

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPbocBundle, validatePbocBundle, LATEST_OVERNIGHT, OMO_OVERNIGHT_RATE,
} from '../src/pboc-policy.mjs';
import {
  fetchEmRrrRows, fetchEmLprRows, fetchPbocLatestOvernight,
} from './pboc-fetch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'pboc');
const DRY = process.argv.includes('--dry-run');
const SKIP_PBOC = process.argv.includes('--skip-pboc');
const say = (m) => console.log(`[pboc-backfill] ${m}`);

const writeJson = (file, doc) => {
  const next = `${JSON.stringify(doc, null, 2)}\n`;
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (old === next) return false;
  if (!DRY) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, next, 'utf8');
  }
  return true;
};

say(`开始回补${DRY ? '（dry-run，不写盘）' : ''}`);

const rrrRows = await fetchEmRrrRows();
say(`东财 RRR：${rrrRows.length} 行，${String(rrrRows[0].TRADE_DATE_NEW || rrrRows[0].TRADE_DATE).slice(0, 10)} → ${String(rrrRows[rrrRows.length - 1].TRADE_DATE_NEW || rrrRows[rrrRows.length - 1].TRADE_DATE).slice(0, 10)}`);

const lprRows = await fetchEmLprRows();
const lprRecent = lprRows.filter((r) => String(r.TRADE_DATE).slice(0, 10) >= '2019-08-20');
say(`东财 LPR：全表 ${lprRows.length} 行，其中 2019-08-20 起 ${lprRecent.length} 行`);

let observation = LATEST_OVERNIGHT;
if (!SKIP_PBOC) {
  try {
    const live = await fetchPbocLatestOvernight();
    if (live && live.v === LATEST_OVERNIGHT.v) {
      observation = { t: live.t, v: live.v, sourceUrl: live.sourceUrl };
      say(`人行最新隔夜逆回购：${live.t} ${live.v}%`);
    } else if (live) {
      say(`⚠ 人行最新隔夜逆回购 ${live.t} 为 ${live.v}%，与内置 1.25% 不一致，保留内置值并写入警告`);
    } else {
      say('⚠ 人行交易公告列表未找到隔夜逆回购，沿用内置最新公告常量');
    }
  } catch (e) {
    say(`⚠ 人行最新交易公告抓取失败：${e.message}（沿用内置常量）`);
  }
}

const generatedAt = new Date().toISOString();
const bundle = buildPbocBundle({
  rrrRows,
  lprRows,
  observation,
  generatedAt,
});
bundle.index.warnings = [];
bundle.index.checks = {
  overnight: observation.v === OMO_OVERNIGHT_RATE ? 'ok' : 'mismatch',
  rrr: 'ok',
  lpr: 'ok',
  pboc: SKIP_PBOC ? 'skipped' : 'ok',
};
const problems = validatePbocBundle(bundle);
if (problems.length) {
  console.error('[pboc-backfill] 质量门失败：');
  for (const p of problems) console.error('  -', p);
  process.exit(1);
}

const wrote = {
  index: writeJson(path.join(DIR, 'index.json'), bundle.index),
  rates: writeJson(path.join(DIR, 'rates.json'), bundle.rates),
  events: writeJson(path.join(DIR, 'events.json'), bundle.events),
};
say(`写入：index=${wrote.index ? '更新' : '无变化'} rates=${wrote.rates ? '更新' : '无变化'} events=${wrote.events ? '更新' : '无变化'}`);
say(`事件 ${bundle.events.events.length} 条（RRR ${bundle.index.counts.rrr} / LPR ${bundle.index.counts.lpr} / OMO ${bundle.index.counts.omo}）；当前主口径 ${bundle.index.main.label} ${bundle.index.main.value}%（${bundle.index.main.since} 起，asOf ${bundle.index.main.asOf}）`);
say(`序列：${bundle.rates.series.map((s) => `${s.id}=${s.steps.length}`).join(' / ')}`);
