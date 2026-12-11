// scripts/periodic/plan-batch.mjs —— 算出月度批该写哪些期次（唯一判定实现）
//
// 为什么要有这个脚本：月报任务需要一条**可执行、可复算、不许临场发挥**的期次判定规则。
// 规则一复杂（跨月周、封口时刻、幂等），每次重新推导极易出错 —— 本脚本把它固化成代码，
// 任务只要跑它、不用自己推导。
//
// 用法：
//   node scripts/periodic/plan-batch.mjs                 # 用今天作为触发日
//   node scripts/periodic/plan-batch.mjs 2027-01-01      # 指定触发日
//   node scripts/periodic/plan-batch.mjs 2027-01-01 --json
//
// 退出码：0 正常（哪怕是「全部跳过」）/ 2 参数问题
//
// 输出三组期次：
//   实写 —— 本批该写（已封口且上一批触发时还没封口，且文件不存在）
//   跳过 —— 文件或索引已存在（幂等，不重写）
//   顺延 —— 还没封口，归下一批

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PERIODIC = path.join(ROOT, 'data', 'periodic');
const IDX_FILE = path.join(PERIODIC, 'index.json');

const DAY = 86400000;
const d2t = (s) => Date.parse(`${s}T00:00:00Z`);
const t2d = (n) => new Date(n).toISOString().slice(0, 10);
const addDays = (s, n) => t2d(d2t(s) + n * DAY);

// 取 --name value 的值。注意 value 本身可能以数字开头（如 --date 2027-01-01），
// 不能用「下一个参数是否以 -- 开头」来判断 —— 日期不以 -- 开头，但保险起见
// 只校验取值格式，不做前缀判断。
const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  if (v === undefined || v.startsWith('--')) return dflt;
  return v;
};
const flag = (name) => process.argv.includes('--' + name);

/** ISO 周号（周一为首日，含 1 月 4 日的那周为第 1 周） */
function isoWeekId(day) {
  const t = new Date(`${day}T00:00:00Z`);
  const wd = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - wd);
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((t.getTime() - yearStart) / DAY + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

/**
 * 该月**月内**的第一个周一。
 * 注意：不能直接对 1 号取「所在周的周一」—— 1 号若不是周一，
 * 那个周一会落在上月，导致候选集漏掉跨月周。
 */
function firstMondayInMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  for (let d = 1; d <= lastDay; d++) {
    const day = `${ym}-${String(d).padStart(2, '0')}`;
    const t = new Date(`${day}T00:00:00Z`);
    if ((t.getUTCDay() || 7) === 1) return day;
  }
  return `${ym}-01`;
}

function monthEnd(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

function main() {
  const now = new Date(Date.now() + 8 * 3600 * 1000);
  const triggerDay = arg('date', t2d(now.getTime()));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(triggerDay)) {
    console.error('触发日格式应为 YYYY-MM-DD');
    return 2;
  }

  const t = new Date(`${triggerDay}T00:00:00Z`);
  const BMonth = t2d(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 1, 1)).getTime()).slice(0, 7);
  const prevBMonth = t2d(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - 2, 1)).getTime()).slice(0, 7);

  // 候选集：周一落在 B 月 或 B 的上一个月 的 ISO 周 ∪ { B 月报 }
  const cand = new Map();
  for (const ym of [prevBMonth, BMonth]) {
    let m = firstMondayInMonth(ym);
    while (m.slice(0, 7) === ym) {
      const to = addDays(m, 6);
      cand.set(isoWeekId(m), {
        type: 'week', id: isoWeekId(m), from: m, to,
        toAt: `${addDays(to, 1)}T08:00:00+08:00`,
      });
      m = addDays(m, 7);
    }
  }
  {
    const to = monthEnd(BMonth);
    cand.set(BMonth, {
      type: 'month', id: BMonth, from: `${BMonth}-01`, to,
      toAt: `${addDays(to, 1)}T08:00:00+08:00`,
    });
  }

  // 哪一批触发时刻首次晚于该期 toAt，就由那一批写
  const prevTrigger = `${prevBMonth}-01T09:30:00+08:00`;
  const thisTrigger = `${triggerDay}T09:30:00+08:00`;

  const index = fs.existsSync(IDX_FILE) ? JSON.parse(fs.readFileSync(IDX_FILE, 'utf8')) : { count: 0, reports: [] };
  const inIndex = new Set((index.reports || []).map((r) => r.id));

  const groups = { write: [], skip: [], defer: [] };
  for (const c of cand.values()) {
    const sealed = c.toAt > prevTrigger && c.toAt <= thisTrigger;
    const exists = inIndex.has(c.id) || fs.existsSync(path.join(PERIODIC, `${c.id}.json`));
    const g = !sealed ? 'defer' : exists ? 'skip' : 'write';
    groups[g].push(c);
  }
  for (const g of Object.values(groups)) g.sort((a, b) => (a.toAt < b.toAt ? 1 : -1));

  if (flag('json')) {
    console.log(JSON.stringify({
      triggerDay, baseMonth: BMonth, prevTrigger, thisTrigger,
      indexCount: index.count, indexLength: (index.reports || []).length,
      write: groups.write, skip: groups.skip, defer: groups.defer,
    }, null, 2));
    return 0;
  }

  console.log(`触发日 ${triggerDay} → 基准月 B = ${BMonth}`);
  console.log(`上一批触发 ${prevTrigger} | 本批触发 ${thisTrigger}`);
  console.log(`索引 count=${index.count} reports=${(index.reports || []).length}`);
  if (index.count !== (index.reports || []).length) {
    console.log('⚠️ index.count 与 reports.length 不一致 —— 停止并报告，不要顺便修索引');
  }
  console.log('');
  for (const [g, label] of [['write', '实写'], ['skip', '跳过'], ['defer', '顺延']]) {
    for (const c of groups[g]) {
      console.log(`${label}  ${c.id.padEnd(9)} ${c.from} ~${c.to}  toAt=${c.toAt}`);
    }
  }
  console.log(`\n实写 ${groups.write.length} 期: ${groups.write.map((c) => c.id).join(' ') || '(无)'}`);
  console.log(`跳过 ${groups.skip.length} 期: ${groups.skip.map((c) => c.id).join(' ') || '(无)'}`);
  console.log(`顺延 ${groups.defer.length} 期: ${groups.defer.map((c) => c.id).join(' ') || '(无)'}`);
  console.log(`\n素材起始日 S = ${groups.write.length ? groups.write.reduce((a, c) => (c.from < a ? c.from : a), groups.write[0].from) : '(无)'}`);
  console.log(`素材结束日 E = ${monthEnd(BMonth)}`);
  return 0;
}

process.exitCode = main();
