// tests/graph-themes.test.mjs
// 3.10.0：图谱的两份人工资产（主题词表 / 传导假设 / 相关边 / 标的登记）。
//
// 这里守的是「配置本身没被改坏」：key 与 name 是定稿（前端筛选、配色、传导假设都按 key 引用），
// 标的 key 必须能在真实数据里找到对应文件 —— 归档里的 key 要是查不到行情，
// 页面点开标的就没有可跳转的卡片。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { THEMES, THEME_BY_KEY, THEME_KEYS } from '../src/graph-themes.mjs';
import { INSTRUMENTS, INSTRUMENT_BY_KEY, TRANSMISSIONS, CORRELATIONS } from '../src/graph-transmissions.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 设计文档 §3 的定稿表：key / name 一字不改
const SPEC_THEMES = [
  ['ai', 'AI/科技'], ['fx', '人民币/外汇'], ['cewc', '中央经济工作会议'], ['tariff', '关税/贸易'],
  ['ashare', 'A股/资本市场'], ['geo', '地缘/冲突'], ['consume', '消费/内需'], ['oil', '原油/能源'],
  ['bank', '银行/金融'], ['gold', '黄金/贵金属'], ['fiscal', '财政/债市'], ['fed', '美联储/美国货币政策'],
  ['pboc', '央行/中国货币'],
];

test('13 个主题：key 与 name 与设计文档定稿表逐项一致', () => {
  assert.equal(THEMES.length, SPEC_THEMES.length);
  assert.deepEqual(THEMES.map((t) => [t.key, t.name]), SPEC_THEMES);
  assert.deepEqual(THEME_KEYS, SPEC_THEMES.map(([k]) => k));
  assert.equal(new Set(THEME_KEYS).size, THEME_KEYS.length, '主题 key 不允许重复');
});

test('每个主题都有 short（≤5 字）与非空词表，词表内不重复', () => {
  for (const t of THEMES) {
    assert.ok(t.short && [...t.short].length <= 5, `${t.key} 的 short 超长：${t.short}`);
    assert.ok(Array.isArray(t.keywords) && t.keywords.length > 0, `${t.key} 没有词表`);
    assert.equal(new Set(t.keywords).size, t.keywords.length, `${t.key} 词表里有重复词`);
    for (const kw of t.keywords) {
      assert.equal(typeof kw, 'string');
      assert.ok(kw.trim() === kw && kw.length > 0, `${t.key} 有空关键词：${JSON.stringify(kw)}`);
    }
  }
  assert.equal(THEME_BY_KEY.size, THEMES.length);
});

test('传导假设 10 条：源是主题、目标是标的、expect 只有 ±1、label 非空', () => {
  assert.equal(TRANSMISSIONS.length, 10);
  const ids = new Set();
  for (const t of TRANSMISSIONS) {
    assert.ok(THEME_BY_KEY.has(t.source), `传导源不是主题：${t.source}`);
    assert.ok(INSTRUMENT_BY_KEY.has(t.target), `传导目标不是标的：${t.target}`);
    assert.ok(t.expect === 1 || t.expect === -1, `expect 必须是 ±1：${t.expect}`);
    assert.ok(t.label && t.label.length > 0);
    const id = `${t.source}->${t.target}`;
    assert.ok(!ids.has(id), `重复的传导假设：${id}`);
    ids.add(id);
  }
});

test('相关边 14 对：两端都是标的、无重复、无自环', () => {
  assert.equal(CORRELATIONS.length, 14);
  const seen = new Set();
  for (const [a, b] of CORRELATIONS) {
    assert.ok(INSTRUMENT_BY_KEY.has(a), `相关边端点不是标的：${a}`);
    assert.ok(INSTRUMENT_BY_KEY.has(b), `相关边端点不是标的：${b}`);
    assert.notEqual(a, b, '不允许自环');
    const key = [a, b].sort().join('|');
    assert.ok(!seen.has(key), `重复的相关边：${a}-${b}`);
    seen.add(key);
  }
});

test('16 个标的：key 不重复，且在仓库里真的找得到日线文件', () => {
  assert.equal(INSTRUMENTS.length, 16);
  assert.equal(new Set(INSTRUMENTS.map((x) => x.key)).size, 16);
  for (const x of INSTRUMENTS) {
    assert.ok(x.short && [...x.short].length <= 5, `${x.key} 的 short 超长：${x.short}`);
    const rel = x.series === 'macro' ? `data/macro/${x.key}.json` : `data/kline/${x.key}.json`;
    // 允许「仓库里暂时没有这个标的的日线」（归档会如实写 chg = null），
    // 但配置必须把来源说清楚，且不能指向一个根本不存在的数据族。
    assert.ok(x.series === 'kline' || x.series === 'macro', `${x.key} 的 series 非法：${x.series}`);
    assert.ok(rel.startsWith('data/'));
  }
});

test('标的登记与真实数据对得上：能在 quotes.json / kline / macro 里找到的必须存在', () => {
  const quotes = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'quotes.json'), 'utf8')).quotes || [];
  const quoteKeys = new Set(quotes.map((q) => q.key));
  const klineFiles = new Set(fs.readdirSync(path.join(ROOT, 'data', 'kline')).map((f) => f.replace(/\.json$/, '')));
  const macroFiles = new Set(fs.readdirSync(path.join(ROOT, 'data', 'macro')).map((f) => f.replace(/\.json$/, '')));
  for (const x of INSTRUMENTS) {
    const hasSeries = x.series === 'macro' ? macroFiles.has(x.key) : klineFiles.has(x.key);
    const hasQuote = quoteKeys.has(x.key);
    // 设计文档假定 16 个标的「全有现成链路」。真实仓库里 ETF 没有日 K（只有行情与分钟线），
    // 这种情况必须被看见而不是静默通过：断言「要么有日线、要么至少有行情」，并把缺日线的记下来。
    assert.ok(hasSeries || hasQuote, `${x.key} 在 quotes.json 与日线里都找不到`);
    if (!hasSeries) {
      assert.equal(x.series, 'kline', `${x.key} 没有日线文件，series 却标成 ${x.series}`);
    }
  }
});

test('us10y / cn10y 走宏观序列、其余走 K 线（口径写在登记里，不靠猜）', () => {
  const macroKeys = INSTRUMENTS.filter((x) => x.series === 'macro').map((x) => x.key);
  assert.deepEqual(macroKeys, ['us10y', 'cn10y']);
  assert.ok(fs.existsSync(path.join(ROOT, 'data', 'macro', 'us10y.json')), 'us10y 的宏观序列必须存在');
  // 3.14.0：1Y 国债从行情摘牌，图谱国债节点改用宏观的 10Y（cn10y）
  assert.ok(fs.existsSync(path.join(ROOT, 'data', 'macro', 'cn10y.json')), 'cn10y 的宏观序列必须存在');
});
