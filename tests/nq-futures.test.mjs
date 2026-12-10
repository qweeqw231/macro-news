// 纳指期货 nq（CME E-mini NQ 当月连续）接入的契约测试。
// 背景见 2026-12-09/nasdaq-futures-and-sox-volume/outputs/report.md：
//   定位是「延长时段走势参考」，只做分钟级，不做日/周/月定稿，不替代指数收盘。
// 纯静态/纯函数断言；除 fetchKline 的「明确拒绝」外不联网（那条也会在任何请求前抛出）。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PORTFOLIO_KLINE, fetchKline, klineTarget, klineAvailable,
} from '../src/sources.mjs';
import { PORTFOLIO_QUOTES } from '../src/portfolio.mjs';
import { snapshotTargets } from '../src/snapshot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('nq 源配置：东财 103.NQ00Y、市场 FUT、minuteOnly', () => {
  const t = PORTFOLIO_KLINE.find((i) => i.key === 'nq');
  assert.ok(t, 'PORTFOLIO_KLINE 缺少 nq');
  assert.equal(t.secid, '103.NQ00Y');
  assert.equal(t.market, 'FUT');
  assert.equal(t.minuteOnly, true);
  // 只有东财一条腿：腾讯 usNQ 是 Nq Mobile 股票（坑），新浪没有外盘期货分钟 K
  assert.equal(!!t.tx, false);
  assert.equal(!!t.sina, false);
  assert.equal(klineTarget('nq').key, 'nq');
  assert.equal(klineAvailable('nq'), true);
});

test('nq 不做日 K 定稿：fetchKline("1d") 在请求前就明确拒绝', async () => {
  await assert.rejects(
    () => fetchKline('nq', '1d', 100),
    /只提供分钟级/
  );
});

test('nq 有服务端报价源，且每个组合报价都必须在快照目标里', () => {
  assert.ok(PORTFOLIO_QUOTES.some((q) => q.key === 'nq'), '缺少 nq 报价源');
  // 不变式：quotes.json 的条数 == 快照目标条数（多处测试依赖它）。
  // 新增组合报价时必须同时加进 snapshotTargets，否则线上第一次采集就会把测试打红。
  const snap = new Set(snapshotTargets('am').map((t) => t.key));
  for (const { key } of PORTFOLIO_QUOTES) {
    assert.ok(snap.has(key), `组合报价 ${key} 不在快照目标里`);
  }
  assert.ok(snap.has('nq'));
});

test('nq 在前端 META 里登记，且只给分钟周期', () => {
  // Worker 的 INDICES 只服务指数（有 1:1 一致性测试），组合标的 nq 不进 Worker：
  // 分钟级兜底走服务端预生成的 data/kline/min/nq_5m.json。
  const market = read('assets/market.js');
  assert.match(market, /\{\s*key:\s*'nq',\s*secid:\s*'103\.NQ00Y',\s*klineSecid:\s*'103\.NQ00Y',\s*market:\s*'FUT'/);
  // 前端只给分钟周期：openKline 里 nq 会被夹到 5m，避免请求服务端刻意不生成的日 K
  const app = read('assets/app.js');
  assert.match(app, /minuteOnly\s*=\s*key === 'nq'/);
});
