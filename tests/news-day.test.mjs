// tests/news-day.test.mjs
// 2.4.19：新闻日边界（北京 08:00 起算，等价 UTC 日期），锁死 TZ 无关性。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { newsDay, newsToday, newsDayStart, newsDayWindow } from '../src/news-day.mjs';
import { briefWindow } from '../scripts/briefing/core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const MND = require(path.join(ROOT, 'assets', 'news-day.js'));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const T = (s) => Date.parse(s);

test('边界：07:59:59 / 08:00:00 / 08:00:01', () => {
  assert.equal(newsDay(T('2026-11-04T23:59:59Z')), '2026-11-04');
  assert.equal(newsDay(T('2026-11-05T00:00:00Z')), '2026-11-05');
  assert.equal(newsDay(T('2026-11-05T00:00:01Z')), '2026-11-05');
});

test('09:30 官方发布、00:00 央行日期型时间戳、23:59', () => {
  assert.equal(newsDay(T('2026-11-05T01:30:00Z')), '2026-11-05'); // 北京 09:30
  assert.equal(newsDay(T('2026-11-04T16:00:00Z')), '2026-11-04'); // 北京 11-05 00:00
  assert.equal(newsDay(T('2026-11-05T15:59:59Z')), '2026-11-05'); // 北京 23:59
});

test('newsToday 与 newsDay(Date) 一致', () => {
  const now = T('2026-11-05T00:00:00Z');
  assert.equal(newsToday(now), '2026-11-05');
  assert.equal(newsDay(new Date(now)), '2026-11-05');
  assert.equal(newsDay('2026-11-05T00:00:00Z'), '2026-11-05');
  assert.equal(newsDay('not-a-date'), '');
});

test('TZ=UTC 与 TZ=Asia/Shanghai 结果完全相同', () => {
  const importUrl = pathToFileURL(path.join(ROOT, 'src', 'news-day.mjs')).href;
  const code = `import('${importUrl}').then(({ newsDay }) => {
    console.log([
      '2026-11-04T23:59:59Z',
      '2026-11-05T00:00:00Z',
      '2026-11-05T00:00:01Z',
      '2026-11-05T01:30:00Z',
      '2026-11-04T16:00:00Z',
      '2026-11-05T15:59:59Z',
    ].map((s) => newsDay(Date.parse(s))).join(','));
  });`;
  const run = (tz) => execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, TZ: tz },
    encoding: 'utf8',
  }).trim();
  const utc = run('UTC');
  const shanghai = run('Asia/Shanghai');
  assert.equal(utc, shanghai);
  assert.equal(utc, '2026-11-04,2026-11-05,2026-11-05,2026-11-05,2026-11-04,2026-11-05');
});

test('实现不使用本地时区日期 API', () => {
  const src = read('assets/news-day.js');
  assert.doesNotMatch(src, /getFullYear|getMonth\(|getDate\(/);
  assert.match(src, /toISOString\(\)\.slice\(0, 10\)/);
});

test('所有新闻日调用点都走统一入口', () => {
  assert.match(read('src/collect.mjs'), /from '\.\/news-day\.mjs'/);
  assert.match(read('src/collect.mjs'), /newsDay\(it\.time \|\| startedAt\)/);
  assert.match(read('scripts/news-db/history-slice.mjs'), /ND\.newsDay\(n \* 1000\)/);
  assert.match(read('scripts/news-db/history-slice.mjs'), /ND\.newsToday\(now\)/);
  assert.match(read('src/snapshot.mjs'), /date: newsDay\(d\)/);
  assert.match(read('scripts/briefing/core.mjs'), /date: newsDay\(now\)/);
  assert.match(read('assets/app.js'), /MacroNewsDay\.newsDay/);
  assert.match(read('index.html'), /assets\/news-day\.js\?v=/);
  assert.doesNotMatch(read('src/collect.mjs'), /getFullYear\(\).*getMonth\(\).*getDate\(/s);
});

test('2.13.0 新闻日起点：北京 D 08:00 == UTC D 00:00', () => {
  assert.equal(newsDayStart('2026-11-10'), Date.parse('2026-11-10T00:00:00Z'));
  assert.equal(newsDayStart('2026-11-10'), Date.parse('2026-11-10T08:00:00+08:00'));
});

test('2.13.0 早报窗口：D-1 08:00 → D 09:00（新闻日口径）', () => {
  const w = briefWindow('2026-11-10', Date.parse('2026-11-10T09:00:00+08:00'));
  assert.equal(w.from, '2026-11-09');
  assert.equal(w.to, '2026-11-10');
  assert.equal(w.fromAt, '2026-11-09T08:00:00+08:00');
  assert.equal(w.toAt, '2026-11-10T09:00:00+08:00');
  // 新闻日 D-2 的尾部（北京 11-09 07:59）必须在窗口外——旧的自然日窗口会把它算进来
  assert.ok(Date.parse('2026-11-09T07:59:59+08:00') / 1000 < w.fromTs);
  // 当日已过去的一小时要包含，09:00 之后不要
  assert.ok(Date.parse('2026-11-10T08:59:00+08:00') / 1000 <= w.toTs);
  assert.ok(Date.parse('2026-11-10T09:00:01+08:00') / 1000 > w.toTs);
  // live 运行时以 now 为上界（09:00 之前跑不会纳入未来条目）
  const early = briefWindow('2026-11-10', Date.parse('2026-11-10T08:30:00+08:00'));
  assert.equal(early.toAt, '2026-11-10T08:30:00+08:00');
});

test('2.13.0 候选取数不再使用北京自然日硬边界', () => {
  const src = read('scripts/news-db/brief-candidates.mjs');
  assert.doesNotMatch(src, /T00:00:00\+08:00|T23:59:59\+08:00/);
  assert.match(src, /newsDayWindow\(from, to, now\)/);
  // 窗口两端必须是新闻日起点
  const w = newsDayWindow('2026-11-09', '2026-11-10', Date.parse('2026-11-10T09:05:00+08:00'));
  assert.equal(w.fromTs, Date.parse('2026-11-09T08:00:00+08:00') / 1000);
  assert.equal(w.toTs, Date.parse('2026-11-10T09:00:00+08:00') / 1000);
});

// 3.10.1：图谱页日切换用的三个纯函数（设计文档 §7.4）
test('3.10.1 日导航：前/后取集合内相邻项，缺失日直接跳过，端点返回空串', () => {
  const days = ['2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08'];   // 05/06 是周末缺口
  assert.equal(MND.prevAvailable(days, '2026-12-07'), '2026-12-04', '必须跳过周末');
  assert.equal(MND.nextAvailable(days, '2026-12-04'), '2026-12-07');
  assert.equal(MND.prevAvailable(days, '2026-12-03'), '', '最早可用日没有前一项');
  assert.equal(MND.nextAvailable(days, '2026-12-08'), '', '最新可用日没有后一项');
  // 深链给了一个缺口日：仍按集合内的相邻项算，不会停在空白
  assert.equal(MND.prevAvailable(days, '2026-12-05'), '2026-12-04');
  assert.equal(MND.nextAvailable(days, '2026-12-05'), '2026-12-07');
  assert.equal(MND.prevAvailable([], '2026-12-05'), '');
});

test('3.10.1 日导航：最近可用日等距取较早，非法输入返回空串', () => {
  assert.equal(MND.nearestAvailable(['2026-12-04', '2026-12-07'], '2026-12-05'), '2026-12-04');
  assert.equal(MND.nearestAvailable(['2026-12-04', '2026-12-06'], '2026-12-05'), '2026-12-04', '等距取较早');
  assert.equal(MND.nearestAvailable(['2026-12-04', '2026-12-07'], '2026-12-06'), '2026-12-07');
  assert.equal(MND.nearestAvailable(['2026-12-04', '2026-12-07'], '2019-01-01'), '2026-12-04', '早于窗口 → 最早可用');
  assert.equal(MND.nearestAvailable(['2026-12-04', '2026-12-07'], '2030-01-01'), '2026-12-07', '晚于窗口 → 最新可用');
  assert.equal(MND.nearestAvailable(['2026-12-04'], 'abc'), '');
  assert.equal(MND.nearestAvailable([], '2026-12-05'), '');
});
