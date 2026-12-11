// scripts/periodic/check-annual-inputs.mjs —— 年报输入齐备性自检
//
// 为什么要有这个脚本：年报的 0.2 / 0.3 两组检查参数多、易算错，
// 且「不齐就不写」是硬前置条件 —— 让脚本先判一遍，比人工拼命令可靠。
//
// 用法：
//   node scripts/periodic/check-annual-inputs.mjs            # 用上一年
//   node scripts/periodic/check-annual-inputs.mjs 2026       # 指定目标年
//   node scripts/periodic/check-annual-inputs.mjs 2026 --json
//
// 退出码：0 全部齐备 / 1 有缺项（不该写年报） / 2 参数问题

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PERIODIC = path.join(ROOT, 'data', 'periodic');
const IDX_FILE = path.join(PERIODIC, 'index.json');
const HISTORY_FILE = path.join(ROOT, 'data', 'history', 'index.json');

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  if (i < 0) return dflt;
  const v = process.argv[i + 1];
  if (v === undefined || v.startsWith('--')) return dflt;
  return v;
};
const flag = (name) => process.argv.includes('--' + name);

/** 闰年判定 */
const isLeap = (y) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);

function main() {
  const nowBj = new Date(Date.now() + 8 * 3600 * 1000);
  const defaultY = nowBj.getUTCFullYear() - 1;
  const Y = String(arg('year', String(defaultY)));

  if (!/^\d{4}$/.test(Y)) {
    console.error('目标年格式应为 YYYY');
    return 2;
  }

  // 0.1 年度是否结束（Y-12-31 新闻日在 Y+1-01-01T08:00 封口）
  const yearEndAt = Date.parse(`${Number(Y) + 1}-01-01T08:00:00+08:00`);
  const yearEnded = Date.now() >= yearEndAt;

  // 0.2 12 期月报齐备性
  const index = fs.existsSync(IDX_FILE) ? JSON.parse(fs.readFileSync(IDX_FILE, 'utf8')) : { count: 0, reports: [] };
  const inIndex = new Set((index.reports || []).map((r) => r.id));
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const id = `${Y}-${String(m).padStart(2, '0')}`;
    const idx = inIndex.has(id);
    const file = fs.existsSync(path.join(PERIODIC, `${id}.json`));
    months.push({ id, inIndex: idx, file });
  }
  const missingMonths = months.filter((m) => !m.inIndex || !m.file);
  const yearExists = inIndex.has(Y) || fs.existsSync(path.join(PERIODIC, `${Y}.json`));

  // 0.3 history 是否覆盖整年
  let history = null;
  let yearDays = 0;
  let yearNewsItems = 0;
  let coverFullYear = false;
  if (fs.existsSync(HISTORY_FILE)) {
    history = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    const days = (history.days || []).filter((d) => String(d.d).slice(0, 4) === Y);
    yearDays = days.length;
    yearNewsItems = days.reduce((a, d) => a + (d.n || 0), 0);
    coverFullYear = !!history.from && !!history.to
      && history.from <= `${Y}-01-01` && history.to >= `${Y}-12-31`;
  }

  const expectedDays = isLeap(Number(Y)) ? 366 : 365;
  const indexConsistent = index.count === (index.reports || []).length;

  const report = {
    year: Y,
    yearEnded,
    yearEndAt: new Date(yearEndAt).toISOString(),
    expectedDays,
    indexConsistent,
    indexCount: index.count,
    indexLength: (index.reports || []).length,
    monthsPresent: 12 - missingMonths.length,
    missingMonths: missingMonths.map((m) => m.id),
    yearReportExists: yearExists,
    historyRange: history ? `${history.from} ~ ${history.to}` : '(缺 history/index.json)',
    yearDays,
    yearNewsItems,
    coverFullYear,
  };

  if (flag('json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`目标年 Y = ${Y}`);
    console.log(`  年度已结束: ${yearEnded}${yearEnded ? '' : '  ← 尚未封口，不该写年报'}`);
    console.log(`  索引 count=${index.count} reports=${(index.reports || []).length} 一致: ${indexConsistent}`);
    console.log(`  12 期月报齐备: ${report.monthsPresent}/12${missingMonths.length ? '  缺 ' + report.missingMonths.join(', ') : ''}`);
    console.log(`  年报已存在: ${yearExists}`);
    console.log(`  history 覆盖: ${report.historyRange} | 当年天数 ${yearDays}/${expectedDays} | 当年 newsItems ${yearNewsItems}`);
    console.log(`  coverFullYear: ${coverFullYear}`);
  }

  const blocked = !yearEnded || !indexConsistent || missingMonths.length > 0
    || !coverFullYear || yearDays !== expectedDays;
  if (blocked && !flag('json')) {
    console.log('\n⚠️ 有缺项 —— 停止并报告，不要写年报。');
  }
  return blocked ? 1 : 0;
}

process.exitCode = main();
