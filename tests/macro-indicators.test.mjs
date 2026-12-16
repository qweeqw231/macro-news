// tests/macro-indicators.test.mjs
// 3.15.0：8 个中美关键月度指标的解析、单位换算与补新规则。
//
// 这些测试不联网：只喂固定 JSON/CSV，锁住「空值不写 0」「非农千人→万」
// 「FRED 同比」「ADP 连续月份差分」这些最容易在源端改字段后静默出错的点。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseUsMonthlyRows, parseFredGraphJson, parseFredCsv, fredYoYPoints,
  parseAdpCsv, adpMonthlyChanges, parseNbsUnemployment,
} from '../src/portfolio.mjs';
import { MACRO_SERIES, validMacroValue } from '../src/macro-series.mjs';
import { mergeLatestMonthly, MONTHLY_MACRO_KEYS } from '../src/macro-refresh.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const NEW_KEYS = [
  'cn_ppi', 'cn_unemployment',
  'us_cpi', 'us_ppi', 'us_ism', 'us_nfp', 'us_unemployment', 'us_adp',
];

test('东财美国月度：null 跳过；非农 -6 千人写成 -0.6 万，不是 -6 万', () => {
  const rows = [
    { INDICATOR_ID: 'EMG00000733', REPORT_DATE: '2026-11-01 00:00:00', VALUE: 3.7 },
    { INDICATOR_ID: 'EMG00000733', REPORT_DATE: '2026-10-01 00:00:00', VALUE: null },
    { INDICATOR_ID: 'EMG00152118', REPORT_DATE: '2026-11-01 00:00:00', VALUE: -6 },
    { INDICATOR_ID: 'EMG00152118', REPORT_DATE: '2020-04-01 00:00:00', VALUE: -20469 },
  ];
  assert.deepEqual(parseUsMonthlyRows(rows, 'us_cpi'), [{ t: '2026-11', v: 3.7 }]);
  assert.deepEqual(parseUsMonthlyRows(rows, 'us_nfp'), [
    { t: '2020-04', v: -2046.9 },
    { t: '2026-11', v: -0.6 },
  ]);
  assert.deepEqual(parseUsMonthlyRows(rows, 'nope'), []);
});

test('FRED graph JSON：observations 可能包一层，毫秒时间戳按 UTC 取月', () => {
  const json = {
    observations: [[
      [Date.UTC(2025, 10, 1), 150.58],
      [Date.UTC(2026, 10, 1), 159.184],
      [Date.UTC(2026, 11, 1), null],
    ]],
  };
  assert.deepEqual(parseFredGraphJson(json), [
    { t: '2025-11', v: 150.58 },
    { t: '2026-11', v: 159.184 },
  ]);
});

test('FRED CSV：表头/缺失值/同比（上年同月缺失的月份不算）', () => {
  const pts = parseFredCsv(
    'observation_date,PPIFID\n' +
    '2025-11-01,150.580\n' +
    '2026-10-01,159.923\n' +
    '2026-11-01,159.184\n'
  );
  assert.deepEqual(pts.map((p) => p.t), ['2025-11', '2026-10', '2026-11']);
  assert.deepEqual(fredYoYPoints(pts, 2), [{ t: '2026-11', v: 5.71 }]);
  assert.deepEqual(
    parseFredCsv('date,PPIFID\n2026-01-01,.\n2026-02-01,123.4\n'),
    [{ t: '2026-02', v: 123.4 }]
  );
});

test('ADP：水平值差分，只算连续月份（缺月不能跨月合并）', () => {
  const levels = parseAdpCsv(
    'date,Private Employment\n' +
    '2026-09-01,132885000.0\n' +
    '2026-10-01,132952000.0\n' +
    '2026-11-01,133028000.0\n'
  );
  assert.deepEqual(adpMonthlyChanges(levels), [
    { t: '2026-10', v: 6.7 },
    { t: '2026-11', v: 7.6 },
  ]);
  assert.deepEqual(adpMonthlyChanges([
    { t: '2026-01', v: 100000000 },
    { t: '2026-03', v: 100100000 },
  ]), []);
});

test('NBS 失业率：未来月 value="" 跳过，不写 0', () => {
  const json = { data: [
    { code: '202612MM', name: '2026年12月', values: [{ value: '' }] },
    { code: '202611MM', name: '2026年11月', values: [{ value: '' }] },
    { code: '202610MM', name: '2026年10月', values: [{ value: '5.1' }] },
  ] };
  assert.deepEqual(parseNbsUnemployment(json), [{ t: '2026-10', v: 5.1 }]);
});

test('量级护栏：非农/ADP 必须容纳 COVID 极值，但不能容纳「千人当万人」', () => {
  assert.equal(validMacroValue('us_nfp', -2046.9), true);   // 2020-04 非农
  assert.equal(validMacroValue('us_nfp', 463.1), true);     // 2020-06 非农
  assert.equal(validMacroValue('us_adp', -182.8), true);    // 2020-05 ADP 差分
  assert.equal(validMacroValue('us_nfp', -20469), false);   // 原始千人值误当万人
  assert.equal(validMacroValue('us_ism', 55.4), true);
  assert.equal(validMacroValue('us_ism', 554), false);
  for (const key of NEW_KEYS) {
    assert.ok([1, 50, 22000].some((v) => validMacroValue(key, v)), `${key} 缺少量级护栏`);
  }
});

test('月度 key 清单与 MACRO_SERIES 的 freq=M 完全一致（漏一个就不会被晚间补采）', () => {
  const monthly = MACRO_SERIES.filter((m) => m.freq === 'M').map((m) => m.key).sort();
  assert.deepEqual([...MONTHLY_MACRO_KEYS].sort(), monthly);
});

test('mergeLatestMonthly：只允许所属期变新/同月修订，更旧与非月度项不动', () => {
  const items = [
    { key: 'us_cpi', value: 3.7, unit: '%', note: '2026-11' },
    { key: 'us_nfp', value: 14.4, unit: '万', note: '2026-10' },
    { key: 'cpi', value: 0.7, unit: '%', note: '2026年10月份' },
  ];
  const r = mergeLatestMonthly(items, [
    { key: 'us_cpi', value: 3.7, unit: '%', note: '2026-11' },   // 同月同值
    { key: 'us_cpi', value: 3.8, unit: '%', note: '2026-10' },   // 更旧
    { key: 'us_nfp', value: -0.6, unit: '万', note: '2026-11' }, // 更新
    { key: 'margin', value: 22000, unit: '亿元', note: '2026-11-20' }, // 非月度
  ]);
  assert.deepEqual(r.changes, ['us_nfp 2026-10→2026-11']);
  assert.equal(r.items.find((x) => x.key === 'us_nfp').value, -0.6);
  assert.equal(r.items.find((x) => x.key === 'us_cpi').value, 3.7);
  // 月度项原样保留
  assert.deepEqual(r.items.find((x) => x.key === 'cpi'), items[2]);

  // 同一所属期但源端修订：允许覆盖
  const rev = mergeLatestMonthly(
    [{ key: 'us_nfp', value: -0.6, unit: '万', note: '2026-11' }],
    [{ key: 'us_nfp', value: -0.5, unit: '万', note: '2026-11' }]
  );
  assert.equal(rev.changes.length, 1);
  assert.equal(rev.items[0].value, -0.5);

  // 旧 note 是中文月份：同月同值不重复写，且比较不受格式影响
  const same = mergeLatestMonthly(
    [{ key: 'cpi', value: 0.7, unit: '%', note: '2026年10月份' }],
    [{ key: 'cpi', value: 0.7, unit: '%', note: '2026-10' }]
  );
  assert.equal(same.changes.length, 0);
});

test('回补脚本为 8 个新 key 都注册了 loader', () => {
  const src = read('scripts/backfill-macro-series.mjs');
  for (const key of NEW_KEYS) {
    assert.match(src, new RegExp(`\\b${key}:`), `${key} 未注册 loader`);
  }
});

test('晚间补采脚本与 workflow 已接线（23:30 窗口 + 月度合并）', () => {
  const late = read('scripts/refresh-macro-late.mjs');
  assert.match(late, /23:30/);
  assert.match(late, /mergeLatestMonthly/);
  assert.match(late, /syncMacroSeries/);
  const wf = read('.github/workflows/snapshot.yml');
  assert.match(wf, /scripts\/refresh-macro-late\.mjs/);
});

test('数据文件：新序列落盘后，月份升序且每个值都在护栏内', () => {
  const dir = path.join(ROOT, 'data', 'macro');
  for (const key of NEW_KEYS) {
    const file = path.join(dir, `${key}.json`);
    if (!fs.existsSync(file)) continue; // 回补前允许缺文件（index 守护另行检查）
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(doc.freq, 'M', `${key} 不是月频`);
    assert.ok(doc.bars.length > 0, `${key} 没有 bars`);
    for (let i = 0; i < doc.bars.length; i++) {
      const b = doc.bars[i];
      assert.ok(/^\d{4}-\d{2}$/.test(b.t), `${key} 时间键不是 YYYY-MM：${b.t}`);
      assert.ok(validMacroValue(key, b.v), `${key} ${b.t} 值越界：${b.v}`);
      if (i) assert.ok(doc.bars[i - 1].t < b.t, `${key} 未严格升序：${doc.bars[i - 1].t} / ${b.t}`);
    }
  }
});
