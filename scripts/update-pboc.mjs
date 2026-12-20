// scripts/update-pboc.mjs
// 日常更新 data/pboc/（macOS/Linux/Windows 本地与 GitHub Actions 通用）。
//
// 策略：
//   · 东财 RRR / LPR 各自抓取；某一路失败沿用旧文件对应段（不写半份）；
//   · OMO 主操作利率（隔夜）用最新一笔人行交易公告更新 asOf / sourceUrl；若观测到的利率
//     与人工维护的 1.25% 不一致，输出警告并保留数据（需人工核对后更新 OMO 表）；
//   · 人行公开市场业务公告列表若出现新的、未被 OMO_7D_CHANGES / OMO_REGIME_EVENT 登记
//     的公告，输出警告提示人工复核（不自动改历史）；
//   · 内容（不含 generatedAt）无变化时不写盘，避免同日重复提交。
//
// 用法：
//   node scripts/update-pboc.mjs
//   node scripts/update-pboc.mjs --dry-run
//   node scripts/update-pboc.mjs --skip-pboc      # 只刷东财两路，不抓人行页面

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildPbocBundle, validatePbocBundle, LATEST_OVERNIGHT, OMO_OVERNIGHT_RATE,
  OMO_7D_CHANGES, OMO_REGIME_EVENT,
} from '../src/pboc-policy.mjs';
import {
  fetchEmRrrRows, fetchEmLprRows, fetchPbocLatestOvernight, fetchPbocBusinessList,
  fetchPbocPageText,
} from './pboc-fetch.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'data', 'pboc');
const DRY = process.argv.includes('--dry-run');
const SKIP_PBOC = process.argv.includes('--skip-pboc');
const say = (m) => console.log(`[pboc-update] ${m}`);

const readJson = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
};
const stripGenerated = (doc) => {
  if (!doc || typeof doc !== 'object') return doc;
  const copy = JSON.parse(JSON.stringify(doc));
  delete copy.generatedAt;
  return copy;
};
const sameContent = (a, b) => JSON.stringify(stripGenerated(a)) === JSON.stringify(stripGenerated(b));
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

const oldIndex = readJson(path.join(DIR, 'index.json'));
const oldRates = readJson(path.join(DIR, 'rates.json'));
const oldEvents = readJson(path.join(DIR, 'events.json'));

let rrrRows;
try {
  rrrRows = await fetchEmRrrRows();
  say(`东财 RRR：${rrrRows.length} 行`);
} catch (e) {
  say(`⚠ 东财 RRR 失败：${e.message} → 沿用旧文件该段`);
}
let lprRows;
try {
  lprRows = await fetchEmLprRows();
  say(`东财 LPR：${lprRows.length} 行`);
} catch (e) {
  say(`⚠ 东财 LPR 失败：${e.message} → 沿用旧文件该段`);
}

const warnings = [];
let observation = oldIndex && oldIndex.main
  ? { t: oldIndex.main.asOf, v: OMO_OVERNIGHT_RATE, sourceUrl: oldIndex.main.sourceUrl }
  : LATEST_OVERNIGHT;

if (!SKIP_PBOC) {
  try {
    const live = await fetchPbocLatestOvernight();
    if (live) {
      observation = { t: live.t, v: live.v, sourceUrl: live.sourceUrl };
      say(`人行最新隔夜逆回购：${live.t} ${live.v}%`);
      if (live.v !== OMO_OVERNIGHT_RATE) {
        warnings.push(`人行最新隔夜逆回购 ${live.t} 为 ${live.v}%，与人工表 ${OMO_OVERNIGHT_RATE}% 不一致，请复核 src/pboc-policy.mjs`);
        say(`⚠ ${warnings[warnings.length - 1]}`);
      }
    } else {
      say('⚠ 未找到隔夜逆回购交易公告，沿用旧 asOf');
    }
  } catch (e) {
    say(`⚠ 人行交易公告抓取失败：${e.message}（沿用旧 asOf）`);
  }

  try {
    const list = await fetchPbocBusinessList();
    const knownUrls = new Set([
      ...OMO_7D_CHANGES.map((x) => x.sourceUrl),
      OMO_REGIME_EVENT.sourceUrl,
    ]);
    const knownDates = new Set([
      ...OMO_7D_CHANGES.map((x) => x.announceDate),
      OMO_REGIME_EVENT.announceDate,
    ]);
    const fresh = list.filter((x) => !knownUrls.has(x.href) && !knownDates.has(x.date)).slice(0, 4);
    for (const it of fresh) {
      try {
        const page = await fetchPbocPageText(it.href);
        const hitRate = /(逆回购操作利率|操作利率).{0,30}(调整为|目前|为增加了?|[0-9]+\.[0-9]+%)/.test(page.text);
        if (hitRate) {
          warnings.push(`人行新公告可能涉及政策利率调整（${it.date}）：${it.title} ${it.href}；请复核 OMO_7D_CHANGES / 利率口径`);
          say(`⚠ ${warnings[warnings.length - 1]}`);
        }
      } catch (e) {
        say(`⚠ 读取公告失败 ${it.date} ${it.href}：${e.message}`);
      }
    }
    if (fresh.length) say(`人行公开市场业务公告：发现 ${fresh.length} 条未登记新公告（最新 ${fresh[0].date} ${fresh[0].title}）`);
  } catch (e) {
    say(`⚠ 人行公开市场业务公告列表抓取失败：${e.message}`);
  }
}

const generatedAt = new Date().toISOString();
const bundle = buildPbocBundle({
  rrrRows,
  lprRows,
  observation,
  generatedAt,
  old: { events: oldEvents, rates: oldRates },
});
bundle.index.warnings = warnings;
bundle.index.checks = {
  overnight: observation.v === OMO_OVERNIGHT_RATE ? 'ok' : 'mismatch',
  rrr: Array.isArray(rrrRows) ? 'ok' : 'stale',
  lpr: Array.isArray(lprRows) ? 'ok' : 'stale',
  pboc: SKIP_PBOC ? 'skipped' : 'ok',
};
const problems = validatePbocBundle(bundle);
if (problems.length) {
  console.error('[pboc-update] 质量门失败，保留旧文件：');
  for (const p of problems) console.error('  -', p);
  process.exit(1);
}

const unchanged = oldIndex && oldRates && oldEvents
  && sameContent(oldIndex, bundle.index)
  && sameContent(oldRates, bundle.rates)
  && sameContent(oldEvents, bundle.events);

if (unchanged) {
  say('内容无变化，不写盘');
} else {
  const wrote = {
    index: writeJson(path.join(DIR, 'index.json'), bundle.index),
    rates: writeJson(path.join(DIR, 'rates.json'), bundle.rates),
    events: writeJson(path.join(DIR, 'events.json'), bundle.events),
  };
  say(`写入${DRY ? '（dry-run）' : ''}：index=${wrote.index} rates=${wrote.rates} events=${wrote.events}`);
}
say(`主口径 ${bundle.index.main.label} ${bundle.index.main.value}%（${bundle.index.main.since} 起，asOf ${bundle.index.main.asOf}）；事件 ${bundle.events.events.length} 条；警告 ${warnings.length} 条`);
