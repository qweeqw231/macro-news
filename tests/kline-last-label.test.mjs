// tests/kline-last-label.test.mjs
// 3.7.3：K 线弹窗「末根」说明的时点口径。
// 背景：2026-12-04 22:38 上海金实时价 799.98，日 K 末根冻在 785，标注却只写「快照 20:19」，
//   读起来像刚取的新数据。根因是标注取自文件 generatedAt（写入时刻），而不是 bar 的行情时点；
//   在途分支因此必须同时给出「已滞后多久」，其余分支一律称「文件写入」。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../assets/app.js', import.meta.url), 'utf8');

test('在途分支：快照时点 + 已滞后多久并列', () => {
  assert.ok(
    src.includes('在途·未定稿（快照 ${snapAt}${lagText(dataAtMs)}，不是收盘价）'),
    '在途分支必须同时给出快照时点与滞后时长'
  );
  assert.match(src, /function lagText\(v\) \{/);
  assert.ok(src.includes('已滞后 ${min} 分钟'), '不足 1 小时按分钟表述');
  assert.ok(src.includes('已滞后 ${h} 小时'), '超过 1 小时按小时 + 分钟表述');
});

test('滞后按当前时间算，时钟超前不出负数', () => {
  assert.ok(src.includes('Math.floor((Date.now() - t) / 60000)'), '滞后必须相对 Date.now() 计算');
  assert.ok(src.includes('if (min < 1) return \'\''), '数据比现在新（时钟偏差）时不显示滞后');
});

test('非在途分支只称「文件写入」，不把写入时刻说成快照', () => {
  assert.ok(src.includes("'· 文件写入 ' + written"), '收盘分支要写「文件写入」');
  assert.ok(src.includes("'（文件写入 ' + written + '）'"), '源端尚无更新时也要写「文件写入」');
  assert.ok(!src.includes("（快照 ' + written + '）"), '其余分支不得再用「快照」表述文件写入时刻');
});
