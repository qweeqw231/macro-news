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

import { checkDocs, collectNumbers } from '../scripts/doc-numbers.mjs';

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

test('宏观指标数 = data/macro/index.json 的条目数（daily.json 是快照，不是第 6 个指标）', () => {
  const n = collectNumbers();
  const ids = JSON.parse(read('data/macro/index.json')).items.map((i) => i.key);
  assert.equal(n.macroIndicators, ids.length);
  assert.deepEqual(ids, ['margin', 'us10y', 'social_financing', 'cpi', 'pmi']);
});
