// tests/macro-series.test.mjs
// 2.36.0：宏观历史序列的纯函数与前端接线契约。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MACRO_SERIES, monthKey, periodKey, pointsFromItems, upsertSeries,
  buildMacroIndex, validMacroValue, syncMacroSeries,
} from '../src/macro-series.mjs';
import os from 'node:os';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('月份归一：统计局的「2026年10月份」与东财的 2026-10 同键', () => {
  assert.equal(monthKey('2026年10月份'), '2026-10');
  assert.equal(monthKey('2026年09月份'), '2026-09');
  assert.equal(monthKey('2026-10'), '2026-10');
  assert.equal(monthKey('2026.10'), '2026-10');
  assert.equal(monthKey('202610'), '2026-10');
  assert.equal(monthKey('2026-13'), '');
  assert.equal(monthKey(''), '');
});

test('时间键：日频用 note 的日期，缺 note 用采集日；月频绝不能用采集日', () => {
  assert.equal(periodKey({ key: 'margin', note: '2026-11-19' }), '2026-11-19');
  assert.equal(periodKey({ key: 'margin', note: '' }, '2026-11-20'), '2026-11-20');
  assert.equal(periodKey({ key: 'cpi', note: '2026年10月份' }, '2026-11-20'), '2026-10');
  // 月频缺所属期 → 空（不能把 10 月 CPI 记到采集日 11-20）
  assert.equal(periodKey({ key: 'cpi', note: '' }, '2026-11-20'), '');
  assert.equal(periodKey({ key: 'nope', note: '2026-11-19' }), '');
});

test('量级护栏：明显不属于该指标的值被丢弃', () => {
  assert.equal(validMacroValue('margin', 22222.85), true);
  assert.equal(validMacroValue('margin', 2.2), false);        // 把「亿元」写成「万亿元」
  assert.equal(validMacroValue('us10y', 4.92), true);
  assert.equal(validMacroValue('us10y', 0), false);           // 休市日的空值占位，不是真实收益率
  // 3.14.0：中债四档 + 美债 2Y/5Y/30Y 各有一档护栏
  assert.equal(validMacroValue('cn1y', 1.1104), true);
  assert.equal(validMacroValue('cn10y', 1.5173), true);
  assert.equal(validMacroValue('cn30y', 1.9763), true);
  assert.equal(validMacroValue('us30y', 0), false);
  assert.equal(validMacroValue('pmi', 49.3), true);
  assert.equal(validMacroValue('pmi', 493), false);
  const pts = pointsFromItems([
    { key: 'margin', value: 22222.85, note: '2026-11-19', unit: '亿元' },
    { key: 'margin', value: 0.2, note: '2026-11-18' },        // 坏值
    { key: 'cpi', value: 0.7, note: '2026年10月份' },
    { key: 'unknown', value: 1, note: '2026-10' },
  ]);
  assert.deepEqual(pts, [
    { key: 'margin', t: '2026-11-19', v: 22222.85 },
    { key: 'cpi', t: '2026-10', v: 0.7 },
  ]);
});

test('upsertSeries：按时间升序、同键覆盖（源会修订）、坏行丢弃', () => {
  const old = [
    { t: '2026-11-18', v: 22378.3 },
    { t: '2026-11-19', v: 22200 },
    { t: '', v: 1 },
    { t: '2026-11-17', v: Number.NaN },
  ];
  const out = upsertSeries(old, [
    { t: '2026-11-19', v: 22222.85 },
    { t: '2026-11-20', v: 22100 },
  ]);
  assert.deepEqual(out, [
    { t: '2026-11-18', v: 22378.3 },
    { t: '2026-11-19', v: 22222.85 },
    { t: '2026-11-20', v: 22100 },
  ]);
});

test('buildMacroIndex：latest/prev/count/first/last 与序列一致，顺序固定', () => {
  const docs = {
    margin: { bars: [{ t: '2026-11-18', v: 1 }, { t: '2026-11-19', v: 2 }] },
    cpi: { bars: [{ t: '2026-09', v: 0.9 }, { t: '2026-10', v: 0.7 }] },
  };
  const idx = buildMacroIndex(docs, '2026-11-22T00:00:00Z');
  assert.deepEqual(idx.items.map((x) => x.key), MACRO_SERIES.map((x) => x.key));
  const m = idx.items.find((x) => x.key === 'margin');
  assert.deepEqual(m.latest, { t: '2026-11-19', v: 2 });
  assert.deepEqual(m.prev, { t: '2026-11-18', v: 1 });
  assert.equal(m.count, 2);
  assert.equal(m.first, '2026-11-18');
  assert.equal(m.last, '2026-11-19');
  assert.equal(m.section, 'credit');
  // 没有序列的指标保留占位，前端显示「暂无数据」
  const pmi = idx.items.find((x) => x.key === 'pmi');
  assert.equal(pmi.latest, null);
  assert.equal(pmi.count, 0);
});

test('syncMacroSeries：首次落 5 个文件 + index，二次运行无变化，dry-run 不写', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'macro-series-'));
  try {
    const records = [
      { date: '2026-11-18', items: [
        { key: 'margin', value: 22378.3, note: '2026-11-18' },
        { key: 'us10y', value: 5.07, note: '2026-11-18' },
        { key: 'cpi', value: 0.7, note: '2026年10月份' },
      ] },
      { date: '2026-11-19', items: [
        { key: 'margin', value: 22222.85, note: '2026-11-19' },
        { key: 'us10y', value: 5.04, note: '2026-11-19' },
      ] },
    ];
    const r1 = await syncMacroSeries(dir, records, { generatedAt: '2026-11-22T00:00:00Z' });
    assert.deepEqual(r1.changed.sort(), ['cpi', 'margin', 'us10y']);
    assert.equal(r1.indexChanged, true);
    const idx = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
    const margin = idx.items.find((x) => x.key === 'margin');
    assert.deepEqual(margin.latest, { t: '2026-11-19', v: 22222.85 });
    assert.deepEqual(margin.prev, { t: '2026-11-18', v: 22378.3 });
    assert.equal(margin.count, 2);

    const r2 = await syncMacroSeries(dir, records, { generatedAt: '2026-11-22T01:00:00Z' });
    assert.deepEqual(r2.changed, []);
    assert.equal(r2.indexChanged, false);

    const before = fs.readFileSync(path.join(dir, 'margin.json'), 'utf8');
    await syncMacroSeries(dir, [
      { date: '2026-11-20', items: [{ key: 'margin', value: 22000, note: '2026-11-20' }] },
    ], { dryRun: true });
    assert.equal(fs.readFileSync(path.join(dir, 'margin.json'), 'utf8'), before, 'dry-run 不能写盘');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('采集管线接入：每日采集与跨天回补都要沉淀序列', () => {
  assert.match(read('src/portfolio-collect.mjs'), /import \{ syncMacroSeries \} from '\.\/macro-series\.mjs'/);
  assert.match(read('src/portfolio-collect.mjs'), /await syncMacroSeries\(path\.join\(DATA, 'macro'\), trimmed/);
  assert.match(read('scripts/backfill-macro.mjs'), /import \{ syncMacroSeries \} from '\.\.\/src\/macro-series\.mjs'/);
  assert.match(read('scripts/backfill-macro.mjs'), /await syncMacroSeries\(path\.join\(ROOT, 'data', 'macro'\), list/);
});

test('前端接线：导航/视图/弹窗/脚本都存在，macro 进入 VIEWS 与 hash 正则', () => {
  const html = read('index.html');
  assert.match(html, /data-view="macro"/);
  assert.match(html, /id="view-macro"/);
  assert.match(html, /id="macroModal"/);
  assert.match(html, /assets\/macro\.js/);
  assert.match(html, /assets\/macro-chart\.js/);
  const app = read('assets/app.js');
  // 3.9.0：桌面/底部导航多一个「首页」；3.10.0：多了「图谱」。VIEWS 与 hash 正则可以按位置变化，但必须含 macro
  assert.match(app, /const VIEWS = \['home', 'feed', 'market', 'macro', 'graph', 'archive', 'sources'\]/);
  assert.match(app, /#view-\(home\|feed\|market\|macro\|graph\|archive\|sources\)/);
  assert.match(app, /function openMacro\(/);
  assert.match(app, /function restoreMacroUI\(/);
  assert.match(app, /macro: macroOpen && macroKey/);
});

test('前端默认 5 年；社融用柱状、其余折线', () => {
  const app = read('assets/app.js');
  assert.match(app, /return years >= 5 \? '5y' : 'all'/);
  assert.match(app, /item\.key === 'social_financing' \? 'bar' : 'line'/);
  const mj = read('assets/macro.js');
  assert.match(mj, /id: '5y', label: '5年'/);
  assert.match(mj, /function fmtValue\(v, item\)/);
  assert.match(mj, /function fmtChange\(item\)/);
});

test('每条序列都必须有 topic 与量级护栏（漏一项会被静默丢弃，页面只剩「暂无数据」）', () => {
  for (const m of MACRO_SERIES) {
    assert.ok(['cn', 'us'].includes(m.topic), `${m.key} 缺 topic`);
    // 护栏存在的判定：1 / 50 / 22000 三个探针里至少一个落在区间内
    const ok = [1, 50, 22000].some((v) => validMacroValue(m.key, v));
    assert.ok(ok, `${m.key} 在 VALID_RANGE 里没有条目`);
  }
});

test('3.15.1：每条序列必须有专题 section，四段主题 + 国债的计数固定', () => {
  const counts = { prices: 0, labour: 0, business: 0, credit: 0, rates: 0 };
  for (const m of MACRO_SERIES) {
    assert.ok(Object.prototype.hasOwnProperty.call(counts, m.section), `${m.key} 缺 section`);
    counts[m.section] += 1;
  }
  // 页面上是「物价 / 就业 / 景气 / 信用与流动性 / 中美国债」五段：
  // 前四段来自 section，国债段再按 topic 拆成中国/美国两个专区。
  assert.deepEqual(counts, { prices: 4, labour: 4, business: 2, credit: 2, rates: 8 });
});

test('3.15.1：index.json 透传 section，前端按 section 分段且保留国债专区', () => {
  const app = read('assets/app.js');
  assert.match(app, /const MACRO_SECTIONS = \[/);
  assert.match(app, /id: 'prices', title: '物价'/);
  assert.match(app, /id: 'labour', title: '就业'/);
  assert.match(app, /id: 'business', title: '景气'/);
  assert.match(app, /id: 'credit', title: '信用与流动性'/);
  assert.match(app, /const wrap = el\('div', 'macro-sections'\)/);
  assert.match(app, /macroSection\(s\.id, s\.title, list, \{ region: true \}\)/);
  assert.match(app, /macroSection\(tp\.id, tp\.title, list, \{ tenors: true, multi: tp\.id \}\)/);
  assert.match(app, /el\('span', 'mc-region ' \+ item\.topic/);

  const css = read('assets/style.css');
  assert.ok(css.includes('.macro-sections {'), '缺少主题段并排布局');
  assert.ok(css.includes('.macro-topic[data-topic] .macro-grid { grid-template-columns: repeat(4'), '国债专区桌面应 4 档同屏');
  assert.match(css, /@media \(max-width: 820px\)[\s\S]{0,300}\.macro-topic\[data-topic\] \.macro-grid \{ grid-template-columns: repeat\(2/);
  assert.match(css, /@media \(max-width: 480px\)[\s\S]{0,300}\.macro-sections \.macro-grid \{ grid-template-columns: minmax\(0, 1fr\)/);

  const html = read('index.html');
  assert.match(html, /class="macro-topic macro-topic-fed"/);
  assert.match(html, /20 项指标 · 物价 \/ 就业 \/ 景气 \/ 信用与流动性 \/ 中美国债/);

  // 图下口径注记：新增 8 个指标逐个有文案，月度项还有兜底，不能留空白。
  const mj = read('assets/macro.js');
  for (const key of ['cn_ppi', 'cn_unemployment', 'us_cpi', 'us_ppi', 'us_ism', 'us_nfp', 'us_unemployment', 'us_adp']) {
    assert.match(mj, new RegExp(`item\\.key === '${key}'`), `${key} 缺图下注记`);
  }
  assert.match(mj, /if \(item\.freq === 'M'\) return `\$\{item\.name\}：月度指标/);
});

test('数据文件：us10y 没有 0 值占位根（休市日断点会让折线扎到 0）', () => {
  const file = path.join(ROOT, 'data', 'macro', 'us10y.json');
  if (!fs.existsSync(file)) return; // 未回补时跳过
  const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
  const bad = doc.bars.filter((b) => !(Number(b.v) > 0));
  assert.equal(
    bad.length, 0,
    `us10y 仍有非正值：${bad.slice(0, 5).map((b) => `${b.t}=${b.v}`).join(', ')}`
  );
});

test('数据文件：index.json 的 20 项与序列文件一致、时间升序', () => {
  const dir = path.join(ROOT, 'data', 'macro');
  if (!fs.existsSync(path.join(dir, 'index.json'))) return; // 未回补时跳过（CI 首跑）
  const idx = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
  assert.equal(idx.items.length, MACRO_SERIES.length);
  const metaByKey = new Map(MACRO_SERIES.map((m) => [m.key, m]));
  for (const it of idx.items) {
    assert.equal(it.section, metaByKey.get(it.key).section, `${it.key} 的 section 与 MACRO_SERIES 不一致`);
    const file = path.join(dir, it.series || `${it.key}.json`);
    assert.ok(fs.existsSync(file), `缺少 ${file}`);
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(Array.isArray(doc.bars) && doc.bars.length > 0, `${it.key} 没有 bars`);
    const bars = doc.bars;
    for (let i = 1; i < bars.length; i++) {
      assert.ok(bars[i - 1].t < bars[i].t, `${it.key} 时间未严格升序：${bars[i - 1].t} / ${bars[i].t}`);
    }
    assert.deepEqual(it.latest, { t: bars[bars.length - 1].t, v: bars[bars.length - 1].v });
    assert.equal(it.count, bars.length);
  }
});
