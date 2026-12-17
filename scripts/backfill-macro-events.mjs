// scripts/backfill-macro-events.mjs
// 回补美国 6 项宏观指标的发布事件（一致预期 / 实际 / 前值修正 / 修订记录）。
// 数据源：华尔街见闻财经日历（WSCN，免费无 key；历史实测 2010-01 起）。
//
// 用法：
//   node scripts/backfill-macro-events.mjs                       # 2010-01-01 ~ 今天（北京时间）
//   node scripts/backfill-macro-events.mjs --from 2026-11-01 --to 2026-12-17
//   node scripts/backfill-macro-events.mjs --dry-run             # 只抓不算写盘
//   node scripts/backfill-macro-events.mjs --pace 120            # 窗口间节流毫秒（默认 120）
//
// 说明：
//   · WSCN 单次最多约 8 天，这里按 7 天窗口循环；只保留目标 ticker，避免把无关国家事件带进内存；
//   · 单个窗口失败不中断整轮回补，会汇总 errors 并以非 0 退出；重跑幂等（按 period 合并）；
//   · 事件落 data/macro/events/<key>.json 与 events/index.json；现有序列与 daily.json 不动。

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchWscnCalendarWindow } from '../src/portfolio.mjs';
import {
  EVENT_START, EVENT_TICKER_LIST, EVENT_KEYS, syncMacroEvents,
} from '../src/macro-events.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DRY = process.argv.includes('--dry-run');
const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};

const bjToday = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (day, n) =>
  new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (m) => console.log(`[macro-events-backfill] ${m}`);

const from = arg('from', `${EVENT_START}-01`);
const to = arg('to', bjToday());
const paceMs = Math.max(0, Number(arg('pace', '120')) || 0);
if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
  throw new Error('日期格式必须是 YYYY-MM-DD');
}
const lo = from <= to ? from : to;
const hi = from <= to ? to : from;
say(`${lo} ~ ${hi}${DRY ? '（dry-run，不写盘）' : ''}`);

const WINDOW_DAYS = 7;
const targetTickers = new Set(EVENT_TICKER_LIST);
const targetItems = [];
const errors = [];
let windows = 0;

for (let cur = lo; cur <= hi; cur = addDays(cur, WINDOW_DAYS)) {
  const last = addDays(cur, WINDOW_DAYS - 1);
  const end = last < hi ? last : hi;
  windows++;
  try {
    const items = await fetchWscnCalendarWindow(cur, end);
    for (const it of items) {
      if (it && targetTickers.has(String(it.wscn_ticker || ''))) targetItems.push(it);
    }
    if (windows % 25 === 0 || end === hi) {
      const lastDate = end;
      say(`${windows} 窗口：${cur}~${end}（目标事件累计 ${targetItems.length} 条，当前到 ${lastDate}）`);
    }
  } catch (e) {
    errors.push({ from: cur, to: end, error: String(e && e.message || e) });
    say(`❌ 窗口 ${cur}~${end} 失败：${e.message}`);
  }
  if (paceMs && end < hi) await sleep(paceMs);
}

say(
  `抓取完成：${windows} 个窗口，目标事件 ${targetItems.length} 条，` +
  `失败 ${errors.length} 个${DRY ? '（dry-run）' : ''}`
);

const r = await syncMacroEvents(path.join(ROOT, 'data', 'macro'), targetItems, {
  dryRun: DRY,
  log: (m) => say(`  ${m}`),
});
say(
  `${DRY ? 'dry-run' : '已写入'}：变更 ${r.changed.length}/${EVENT_KEYS.length} 个指标，` +
  `index ${r.indexChanged ? '有变化' : '无变化'}` +
  `${r.changed.length ? `（${r.changed.join(', ')}）` : ''}`
);

if (errors.length) {
  console.log(JSON.stringify(errors.slice(0, 20), null, 2));
  process.exitCode = 1;
}
