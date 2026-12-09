// tests/nasdaq-source.test.mjs
// 2026-12-09：纳指官网（api.nasdaq.com）补美股指数日 K 历史的适配器单测。
// 只测纯函数与接线，不联网、不读 data/ —— 取数正确性由 scripts/probe-nasdaq.mjs 负责。
//
// 钉住的事实：
//   · historical 的 date 是 MM/DD/YYYY 的**美东交易日**，解析必须纯字符串，
//     任何走 Date 的写法都会按运行机器时区整体平移（UTC+8 差 5h，DST 差 4h）；
//   · `fromdate` 边界会补一行 open=high=low=0、只有 close 的占位行；
//     SOX 1994 之前是「常量 479.49 + 全 0 开高低」的假数据 ⇒ 一律按「开高低必须为正」丢弃；
//   · 官网对指数不给成交量 ⇒ v=0，由 kline-guard 的 preserveVolumes 保住旧值。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseNasdaqDate,
  shiftDay,
  normalizeHistoricalRows,
  aggregateUsBars,
} from '../src/nasdaq.mjs';
import { INDICES, PORTFOLIO_KLINE, klineAvailable } from '../src/sources.mjs';

test('parseNasdaqDate：纯字符串解析，不随运行机器时区平移', () => {
  assert.equal(parseNasdaqDate('12/07/2026'), '2026-12-07');
  assert.equal(parseNasdaqDate('01/02/2026'), '2026-01-02');
  assert.equal(parseNasdaqDate('3/9/2025'), '2025-03-09'); // 夏令时切换当天
  assert.equal(parseNasdaqDate('11/01/2026'), '2026-11-01'); // 冬令时切换当天
  // 非法日期不许被 Date 顺手「修正」成另一天
  assert.equal(parseNasdaqDate('02/30/2026'), null);
  assert.equal(parseNasdaqDate(''), null);
  assert.equal(parseNasdaqDate(null), null);

  // 关键回归：无论时区怎么设，日期都不能变（旧写法 new Date(...).toISOString() 会在这里挂）
  const prevTz = process.env.TZ;
  for (const tz of ['UTC', 'Asia/Shanghai', 'America/New_York']) {
    process.env.TZ = tz;
    assert.equal(parseNasdaqDate('03/09/2025'), '2025-03-09', `TZ=${tz} 下日期被平移`);
    assert.equal(parseNasdaqDate('11/01/2026'), '2026-11-01', `TZ=${tz} 下日期被平移`);
  }
  process.env.TZ = prevTz;
});

test('shiftDay：UTC 数学，跨月跨年不出错', () => {
  assert.equal(shiftDay('2026-01-01', -1), '2025-12-31');
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftDay('2024-03-01', -1), '2024-02-29');
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
});

test('normalizeHistoricalRows：丢占位行 / 假数据，升序去重，缺量记 0', () => {
  const rows = [
    { date: '12/08/2026', open: '26,498.92', high: '26,540.10', low: '26,401.00', close: '26,470.11', volume: '--' },
    { date: '12/07/2026', open: '26,565.42', high: '26,635.73', low: '26,342.65', close: '26,454.18', volume: '--' },
    { date: '12/07/2026', open: '26,565.42', high: '26,635.73', low: '26,342.65', close: '26,454.18', volume: '--' },
    // fromdate 边界占位行：开高低全 0，只有 close
    { date: '01/01/1990', open: '0.00', high: '0.00', low: '0.00', close: '479.49', volume: '--' },
    // SOX 1994 之前的假数据：常量收盘 + 全 0 开高低
    { date: '12/31/1993', open: '0.00', high: '0.00', low: '0.00', close: '479.49', volume: '--' },
    { date: '05/04/1994', open: '140.10', high: '141.00', low: '139.20', close: '140.50', volume: '1,200' },
  ];
  const out = normalizeHistoricalRows(rows);
  assert.deepEqual(out.map((b) => b.t), ['1994-05-04', '2026-12-07', '2026-12-08']);
  assert.equal(out[1].v, 0, '指数没有 volume 时应记 0（交给 preserveVolumes 保旧值）');
  assert.equal(out[0].v, 1200);
  assert.ok(out.every((b) => b.o > 0 && b.h > 0 && b.l > 0 && b.c > 0), '不得留下全 0 开高低的行');
});

test('aggregateUsBars：周桶按周一、月桶按自然月，OHLC 口径不变', () => {
  const daily = [
    { t: '2026-12-03', o: 100, c: 101, h: 102, l: 99, v: 10 }, // 周四
    { t: '2026-12-04', o: 101, c: 105, h: 106, l: 100, v: 20 }, // 周五（同一 ISO 周）
    { t: '2026-12-07', o: 105, c: 103, h: 107, l: 102, v: 30 }, // 下周一
  ];
  const w = aggregateUsBars(daily, 'week');
  assert.equal(w.length, 2);
  assert.deepEqual(w[0], { t: '2026-12-04', o: 100, c: 105, h: 106, l: 99, v: 30 });
  assert.deepEqual(w[1], { t: '2026-12-07', o: 105, c: 103, h: 107, l: 102, v: 30 });

  const m = aggregateUsBars(daily, 'month');
  assert.equal(m.length, 1);
  assert.deepEqual(m[0], { t: '2026-12-07', o: 100, c: 103, h: 107, l: 99, v: 60 });
});

test('接线：纳指官网只挂 ixic/ndx/sox，道指标普没有符号', () => {
  const byKey = Object.fromEntries([...INDICES, ...PORTFOLIO_KLINE].map((i) => [i.key, i]));
  assert.equal(byKey.ixic.nasdaq, 'COMP', '纳指综合在官网上叫 COMP（不是 IXIC/NDX）');
  assert.equal(byKey.ndx.nasdaq, 'NDX');
  assert.equal(byKey.sox.nasdaq, 'SOX');
  assert.equal(byKey.dji.nasdaq, undefined, '道指官网上没有符号');
  assert.equal(byKey.spx.nasdaq, undefined, '标普官网上没有符号');
  for (const k of ['ixic', 'ndx', 'sox']) assert.ok(klineAvailable(k), `${k} 应仍可取 K 线`);
});
