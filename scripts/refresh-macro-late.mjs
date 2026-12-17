// scripts/refresh-macro-late.mjs
// 3.15.0：P1 晚间补采（北京时间 23:30 ~ 次日 02:00）。
//
// 为什么需要：
//   · 美国月度指标在北京时间 20:15~23:00 发布（ADP 20:15/21:15、CPI/PPI/非农 20:30/21:30、
//     ISM 22:00/23:00），晚于现有 17:00 后的日常采集；
//   · collect-macro-if-due 看到「今天已有记录」就跳过，backfill 的补新又只处理日频 key，
//     不补月度 ⇒ 美国数据要等到下一个交易日 17:13，周五发布则等到周一。
//
// 本脚本只补美国 4 项 + PPI + ADP，合并进 daily.json 的**最新一条记录**，
// 再同步 data/macro/<key>.json。中国月度项不在这里取（它们 17:00 前已发布）。
// 3.16.0：同轮同步 WSCN 发布事件到 data/macro/events/（预期/实际/前值修正/修订记录）。
//
// 幂等：
//   · 所属期没变、数值也没变 → 不写盘；
//   · 源端还没更新 → 下一轮 30 分钟窗口继续试；次日 17:13 的日常采集仍然兜底。
//
// 用法：
//   node scripts/refresh-macro-late.mjs                  # 时间门外直接退出
//   node scripts/refresh-macro-late.mjs --force          # 忽略时间门（手动验证）
//   node scripts/refresh-macro-late.mjs --force --dry-run

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchLateMonthlyItems, fetchWscnCalendarWindow } from '../src/portfolio.mjs';
import { mergeLatestMonthly } from '../src/macro-refresh.mjs';
import { syncMacroSeries } from '../src/macro-series.mjs';
import { syncMacroEvents } from '../src/macro-events.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MACRO_FILE = path.join(ROOT, 'data', 'macro', 'daily.json');
const DRY = process.argv.includes('--dry-run');
const FORCE = process.argv.includes('--force');

const say = (m) => console.log(`[macro-late] ${m}`);

// 不依赖 runner 本地时区：显式换算北京时间
const bj = new Date(Date.now() + 8 * 3600 * 1000);
const hm = bj.toISOString().slice(11, 16);
const inWindow = hm >= '23:30' || hm < '02:00';
if (!FORCE && !inWindow) {
  say(`北京时间 ${hm}，不在 23:30~02:00 窗口，跳过`);
  process.exit(0);
}

let list;
try {
  list = JSON.parse(fs.readFileSync(MACRO_FILE, 'utf8'));
} catch (e) {
  say(`读不到 ${MACRO_FILE}（${e.message}），跳过`);
  process.exit(0);
}
if (!Array.isArray(list) || !list.length) {
  say('daily.json 没有记录，跳过');
  process.exit(0);
}

const newest = list.reduce(
  (a, b) => (!a || String(b?.date || '') > String(a.date || '') ? b : a),
  null
);
if (!newest || !Array.isArray(newest.items)) {
  say('daily.json 最新记录没有 items，跳过');
  process.exit(0);
}

const { items, fail } = await fetchLateMonthlyItems();
for (const [k, v] of Object.entries(fail)) say(`❌ ${k}：${v}`);

if (!items.length) {
  say('美国月度源全部失败/无值（次日 17:13 兜底）；仍尝试同步事件');
} else {
  const merged = mergeLatestMonthly(newest.items, items);
  if (!merged.changes.length) {
    say(`${newest.date} 的月度项没有更新（源端未发布或值未变）`);
  } else {
    say(`${newest.date}：${merged.changes.join('、')}`);
    if (DRY) {
      say('dry-run，月度与序列不写盘');
    } else {
      newest.items = merged.items;
      list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
      fs.writeFileSync(MACRO_FILE, JSON.stringify(list.slice(0, 400), null, 2), 'utf8');
      try {
        const synced = await syncMacroSeries(path.join(ROOT, 'data', 'macro'), list, {
          log: (m) => say(`macro/series ${m}`),
        });
        if (!synced.changed.length && !synced.indexChanged) {
          say('macro/series 无变化');
        }
      } catch (e) {
        say(`⚠ macro/series 更新失败（daily.json 已写）：${e.message}`);
      }
    }
  }
}

// 3.16.0：事件层（预期/实际/前值修正）挂晚间补采。
// 与月度项解耦：即使月度源全失败/无更新，也要同步 WSCN 事件（实际值序列走上面的月度同步，
// 事件 actualLatest 需要读刚同步过的序列）。窗口 7 天覆盖当天与漏采的最近几天，幂等。
try {
  const today = bj.toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 6 * 86400000)
    .toISOString().slice(0, 10);
  const raw = await fetchWscnCalendarWindow(from, today);
  const ev = await syncMacroEvents(path.join(ROOT, 'data', 'macro'), raw, {
    dryRun: DRY,
    log: (m) => say(`events ${m}`),
  });
  if (!ev.changed.length && !ev.indexChanged) {
    say('macro/events 无变化');
  }
} catch (e) {
  say(`⚠ macro/events 更新失败（不影响月度/序列）：${e.message}`);
}
