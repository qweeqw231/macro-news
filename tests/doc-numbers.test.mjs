// tests/doc-numbers.test.mjs
// README（中英双版）里的规模数字必须等于代码/数据的唯一来源。
//
// 这里不重复实现口径，只调用 scripts/doc-numbers.mjs —— 口径只有一份，
// 改口径改脚本，测试自动跟着变。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkDocs, collectNumbers, scaleNumbers } from '../scripts/doc-numbers.mjs';
import { latestMacroT, latestQuoteAt } from '../scripts/build-home.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('README.md / README.en.md 的规模数字与生成结果一致', () => {
  const { docs } = checkDocs();
  for (const d of docs) {
    assert.equal(d.unknown.length, 0, `${d.file} 有未知标记：${d.unknown.join(', ')}`);
    assert.deepEqual(d.drift, [], `${d.file} 与生成结果不一致（跑 node scripts/doc-numbers.mjs --write）`);
  }
});

test('两版 README 都带标记（防止有人把标记整段删掉后检查静默通过）', () => {
  const { docs } = checkDocs();
  assert.equal(docs.length, 2);
  for (const d of docs) assert.ok(d.markers >= 10, `${d.file} 只有 ${d.markers} 处标记`);
});

test('行情分类之和等于标的数：指数 + ETF + 组合 = 总数', () => {
  const n = collectNumbers();
  assert.equal(n.quoteIndices + n.quoteEtfs + n.quotePortfolio, n.quoteInstruments);
  // 日 K 全量的组合部分必须是组合总数的一个子集（nq 只做分钟，故小于组合总数）
  assert.ok(n.klinePortfolio > 0 && n.klinePortfolio <= n.quotePortfolio);
  assert.equal(n.klineFullInstruments, n.quoteIndices + n.klinePortfolio);
});

test('页签数 = index.html 里真实存在的 view 区块数（导航加了但没加区块会被发现）', () => {
  const n = collectNumbers();
  const sections = new Set([...read('index.html').matchAll(/<section class="view" id="view-([^"]+)"/g)].map((m) => m[1]));
  assert.equal(n.views, sections.size, `导航 ${n.views} 个页签，页面只有 ${sections.size} 个 view 区块`);
});

test('宏观是两个数：日频序列 = data/macro/index.json 条目数，卡片 = 序列 + 联邦基金 + 人行政策利率', () => {
  const n = collectNumbers();
  const ids = JSON.parse(read('data/macro/index.json')).items.map((i) => i.key);
  assert.equal(n.macroIndicators, ids.length);
  assert.deepEqual(ids, [
    'cn1y', 'cn5y', 'cn10y', 'cn30y',
    'us2y', 'us5y', 'us10y', 'us30y',
    'margin', 'social_financing', 'cpi', 'pmi',
    'cn_ppi', 'cn_unemployment',
    'us_cpi', 'us_ppi', 'us_ism', 'us_nfp', 'us_unemployment', 'us_adp',
  ]);
  // data/macro/daily.json 只是这几条序列的快照，不能拿它反推序列数。
  // ⚠ daily.json 按日期**倒序**：第一条才是最新记录，最后一条是最老那条（还是 5 项）。
  const daily = JSON.parse(read('data/macro/daily.json'));
  const newest = daily[0];
  assert.ok(newest.items.length > 0, 'daily.json 最新记录没有 items');
  assert.ok(newest.items.length <= n.macroIndicators, 'daily.json 项数不该超过序列数');
  // 卡片数含「联邦基金利率」与「人行政策利率」两张政策卡（各自 index.json 在就算 1 张）
  assert.ok(fs.existsSync(path.join(ROOT, 'data/fed/index.json')), '缺少 data/fed/index.json');
  assert.ok(fs.existsSync(path.join(ROOT, 'data/pboc/index.json')), '缺少 data/pboc/index.json');
  assert.equal(n.macroCards, n.macroIndicators + 2);
  // 首页数字区与 README 标记必须吃同一份口径
  assert.deepEqual(scaleNumbers(), {
    quoteInstruments: n.quoteInstruments,
    macroIndicators: n.macroIndicators,
    macroCards: n.macroCards,
  });
});

test('首页行情时间取完整时间戳的最大值：跨 0 点后 01:53 不会被前一天的 16:11 压住', () => {
  const q = (updatedAt) => ({ updatedAt });
  // 12-12 凌晨的真实情形：A股/港股仍是上一个交易日 16:1x 收盘，美盘/贵金属/原油/美元已到 01:53
  assert.equal(latestQuoteAt([
    q('2026-12-11T16:11:57+08:00'),
    q('2026-12-11T16:08:58+08:00'),
    q('2026-12-12T01:53:39+08:00'),
    q('2026-12-12T01:53:00+08:00'),
    q('2026-12-12T01:53:09+08:00'),
    q('2026-12-12T01:53:41+08:00'),
  ]), '01:53');
  // 0 点前的同一批标的：23:53 应压过 16:11（防止把比较方向修反）
  assert.equal(latestQuoteAt([q('2026-12-11T16:11:57+08:00'), q('2026-12-11T23:53:31+08:00')]), '23:53');
  // UTC（Z）时间戳按北京时间显示，不是它字面上的 17:53
  assert.equal(latestQuoteAt([q('2026-12-11T16:11:57+08:00'), q('2026-12-11T17:53:31Z')]), '01:53');
  // 没有可用时间戳时返回空串，由调用方兜底成「—」
  assert.equal(latestQuoteAt([]), '');
  assert.equal(latestQuoteAt([q('not-a-date')]), '');
});

test('首页宏观时间取各卡片 latest.t 的最大值，不是 items[0]', () => {
  // 现状里 items[0] 恰好也是最新的，所以旧实现看起来没问题；把最旧的放前面就能暴露
  assert.equal(latestMacroT([
    { latest: { t: '2026-10' } },
    { latest: { t: '2026-12-09' } },
    { latest: { t: '2026-11' } },
  ]), '2026-12-09');
  // "YYYY-MM" 与 "YYYY-MM-DD" 混排（月频指标 + 日频指标）时前缀序仍然正确
  assert.equal(latestMacroT([{ latest: { t: '2026-12-10' } }, { latest: { t: '2026-12' } }]), '2026-12-10');
  assert.equal(latestMacroT([]), '');
});
