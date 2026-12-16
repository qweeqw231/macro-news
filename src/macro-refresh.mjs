// src/macro-refresh.mjs
// 2.19.0：宏观「最新一条」日频字段的补新（纯函数，无 IO）。
//
// 背景：data/macro/daily.json 的记录由 17:13 的日更写入，但两个源在那之前拿不到当天值：
//   · 两融：交易所晚间才发布（17:13 时最新只有前一交易日，2026-11-16 实测就是这样）；
//   · 美债各档：要等美股收盘（北京时间次日 05:00）；
//   · 中债各档：曲线 17:00 前后才发布，日更若早于该时刻就只有前一交易日。
// 之后 collect-macro-if-due 看到「今天已有记录」就跳过，backfill 又按 hasDailyItems 跳过，
// 于是消费端会整天停在 T-1（2026-11-17 实测：11-16 记录里还是 11-13 的值）。
//
// 这里只处理「最新一条记录」：源侧有更新的数据日期（note 更大）才替换对应 item，
// 相同或更旧一律保留现有值（源抖动不能把数据改回旧的）。月度项由 mergeLatestMonthly 处理。

import { monthKey } from './macro-series.mjs';

export const DAILY_MACRO_KEYS = [
  'cn1y', 'cn5y', 'cn10y', 'cn30y',
  'us2y', 'us5y', 'us10y', 'us30y',
  'margin',
];

// 3.15.0：月度项（含新增 8 个）。晚间补采用它，避免把日频 key 或未知 key 合进来。
export const MONTHLY_MACRO_KEYS = [
  'social_financing', 'cpi', 'pmi',
  'cn_ppi', 'cn_unemployment',
  'us_cpi', 'us_ppi', 'us_ism', 'us_nfp', 'us_unemployment', 'us_adp',
];

/**
 * @param {Array<{key:string,value:number,note?:string}>} items 现有记录的 items
 * @param {Array<{key:string,value:number,note?:string}>} latestItems 源侧最新可用值
 * @returns {{items: Array, changes: string[]}} changes 用于日志（空数组=无需写盘）
 */
export function mergeLatestDaily(items, latestItems) {
  const out = Array.isArray(items) ? items.slice() : [];
  const changes = [];
  for (const it of Array.isArray(latestItems) ? latestItems : []) {
    if (!it || !DAILY_MACRO_KEYS.includes(it.key)) continue;
    const i = out.findIndex((x) => x && x.key === it.key);
    const old = i >= 0 ? out[i] : null;
    const newNote = String(it.note || '');
    if (!old) {
      out.push(it);
      changes.push(`${it.key} 新增（${newNote || '无日期'}）`);
      continue;
    }
    const oldNote = String(old.note || '');
    // 没有日期就无法判断新旧 → 不动；只有严格更新才替换
    if (!newNote || newNote <= oldNote) continue;
    out[i] = it;
    changes.push(`${it.key} ${oldNote || '—'}→${newNote}`);
  }
  return { items: out, changes };
}

/**
 * 3.15.0：月度项补新（P1 晚间补采用）。
 * 与日频不同，月度项按「所属期」比较，不能用采集日：
 *   · 所属期更新 → 覆盖；
 *   · 同一所属期但数值变化 → 覆盖（源会修订）；
 *   · 所属期更旧 / 没有所属期 → 不动，避免源抖动把 2026-11 改回 2026-10。
 * note 统一归一成 YYYY-MM（旧记录里可能是「2026年10月份」）。
 * @param {Array} items 现有记录的 items
 * @param {Array} latestItems 源侧最新月度值
 * @returns {{items: Array, changes: string[]}}
 */
export function mergeLatestMonthly(items, latestItems) {
  const out = Array.isArray(items) ? items.slice() : [];
  const changes = [];
  for (const it of Array.isArray(latestItems) ? latestItems : []) {
    if (!it || !MONTHLY_MACRO_KEYS.includes(it.key)) continue;
    const newKey = monthKey(it.note);
    if (!newKey) continue;
    const i = out.findIndex((x) => x && x.key === it.key);
    const old = i >= 0 ? out[i] : null;
    if (!old) {
      out.push({ ...it, note: newKey });
      changes.push(`${it.key} 新增（${newKey}）`);
      continue;
    }
    const oldKey = monthKey(old.note);
    if (oldKey && newKey < oldKey) continue;
    const samePeriod = oldKey === newKey;
    if (samePeriod && Number(old.value) === Number(it.value)) continue;
    out[i] = { ...it, note: newKey };
    changes.push(`${it.key} ${oldKey || '—'}→${newKey}${samePeriod ? '（修订）' : ''}`);
  }
  return { items: out, changes };
}
