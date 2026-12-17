// tests/macro-card-review.test.mjs
// 3.16.2：docs/macro-cards-layout-review-2026-12-17.md 的审查项回归（L-01 ~ L-08）。
// 纯函数直接跑 assets/macro.js；布局/文案契约做源码静态断言。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { MACRO_SERIES, buildMacroIndex } from '../src/macro-series.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const sandbox = { window: {} };
vm.runInNewContext(read('assets/macro.js'), sandbox);
const MD = sandbox.window.MacroData;

test('L-01：betterWhen 数据字段与兜底映射覆盖 11 个方向性指标', () => {
  const dirs = {
    social_financing: 'up', cpi: 'down', pmi: 'up', cn_ppi: 'down',
    cn_unemployment: 'down', us_cpi: 'down', us_ppi: 'down', us_ism: 'up',
    us_nfp: 'up', us_unemployment: 'down', us_adp: 'up',
  };
  for (const [key, dir] of Object.entries(dirs)) {
    const meta = MACRO_SERIES.find((m) => m.key === key);
    assert.ok(meta, `MACRO_SERIES 缺 ${key}`);
    assert.equal(meta.betterWhen, dir, `${key} betterWhen 应为 ${dir}`);
    assert.equal(MD.betterWhenOf({ key }), dir, `macro.js 兜底映射缺 ${key}`);
  }
  // 国债收益率、两融余额不判好坏：index 保留 null，前端沿用红涨绿跌
  const idx = buildMacroIndex({}, '2026-12-17T00:00:00Z');
  for (const it of idx.items) {
    assert.ok(Object.prototype.hasOwnProperty.call(it, 'betterWhen'), `${it.key} 缺 betterWhen 字段`);
    if (it.key === 'cn10y' || it.key === 'margin') assert.equal(it.betterWhen, null);
  }
  assert.equal(MD.betterWhenOf({ key: 'margin' }), null);

  const dataIdx = JSON.parse(read('data/macro/index.json'));
  const metaByKey = new Map(MACRO_SERIES.map((m) => [m.key, m]));
  for (const it of dataIdx.items) {
    assert.equal(it.betterWhen, metaByKey.get(it.key).betterWhen || null, `data/macro/index.json ${it.key} betterWhen 未同步`);
  }
});

test('L-01：fmtChange / changeDir 按经济含义着色，无方向指标走中性灰（3.16.3）', () => {
  // CPI 回落 = 有利 → good（绿）；PMI 上行 = 有利 → good；非农暴跌 = 不利 → bad（红）
  const cpi = MD.fmtChange({ key: 'cpi', unit: '%', decimals: 2, latest: { v: 0.6 }, prev: { v: 0.7 } });
  assert.equal(cpi.dir, 'good');
  const pmi = MD.fmtChange({ key: 'pmi', unit: '', decimals: 1, latest: { v: 49.5 }, prev: { v: 49.4 } });
  assert.equal(pmi.dir, 'good');
  const nfp = MD.fmtChange({ key: 'us_nfp', unit: '万', decimals: 1, latest: { v: -0.6 }, prev: { v: 14.4 } });
  assert.equal(nfp.dir, 'bad');
  const urch = MD.fmtChange({ key: 'us_unemployment', unit: '%', decimals: 1, latest: { v: 4.0 }, prev: { v: 4.1 } });
  assert.equal(urch.dir, 'good');
  // 两融余额不判好坏：3.16.3 起走中性灰 neu（红绿只表达好/坏，涨跌由 +/- 自带）
  const margin = MD.fmtChange({ key: 'margin', unit: '亿元', decimals: 2, latest: { v: 22290.1 }, prev: { v: 22300 } });
  assert.equal(margin.dir, 'neu');
  // 预期差语义与涨跌一致
  assert.equal(MD.changeDir(-0.2, 'down'), 'good');   // PPI 低于预期（通胀回落）
  assert.equal(MD.changeDir(-9.6, 'up'), 'bad');      // 非农低于预期
  assert.equal(MD.changeDir(0.4, 'up'), 'good');      // ISM 高于预期
  assert.equal(MD.changeDir(0, 'up'), 'flat');
  assert.equal(MD.changeDir(0.01, null), 'neu');   // 无方向：中性灰，不再是符号色
  assert.equal(MD.changeDir(-0.01, null), 'neu');
});

test('L-02/L-03：变动口径标签、精度共用 decimals、万→万人、去掉相对百分比后缀', () => {
  const app = read('assets/app.js');
  assert.match(app, /mc-chg-k/);
  assert.match(app, /'较前日'/);
  assert.match(app, /'环比'/);

  assert.equal(MD.fmtValue(0.6, { decimals: 2, unit: '%' }), '0.60%');
  assert.equal(MD.fmtValue(-0.6, { decimals: 1, unit: '万' }), '-0.6万人');
  assert.equal(MD.fmtUnit('万'), '万人');
  assert.equal(MD.fmtUnit('%'), '%');

  // 精度与数值共用 decimals：US CPI 1 位、CN PPI 2 位、债券 4 位
  const usCpi = MD.fmtChange({ key: 'us_cpi', unit: '%', decimals: 1, latest: { v: 3.7 }, prev: { v: 3.8 } });
  assert.equal(usCpi.text, '-0.10pp');   // 3.16.3：百分点至少两位，不再 1 位/2 位混排
  const cnPpi = MD.fmtChange({ key: 'cn_ppi', unit: '%', decimals: 2, latest: { v: 5.3 }, prev: { v: 5.7 } });
  assert.equal(cnPpi.text, '-0.40pp');
  const bond = MD.fmtChange({ key: 'cn1y', unit: '%', decimals: 4, latest: { v: 1.0444 }, prev: { v: 1.0604 } });
  assert.equal(bond.text, '-0.0160pp');
  const flat = MD.fmtChange({ key: 'us_cpi', unit: '%', decimals: 1, latest: { v: 3.7 }, prev: { v: 3.7 } });
  assert.equal(flat.text, '持平');        // 3.16.3：不再出现「±0.0pp」
  assert.equal(flat.dir, 'flat');

  // 非 % 变动不再拼「（±%）」相对百分比后缀；单位统一为 万人
  const nfp = MD.fmtChange({ key: 'us_nfp', unit: '万', decimals: 1, latest: { v: -0.6 }, prev: { v: 14.4 } });
  assert.equal(nfp.text, '-15.0万人');
  assert.doesNotMatch(nfp.text, /[（%]/);
  const sf = MD.fmtChange({ key: 'social_financing', unit: '亿元', decimals: 0, latest: { v: 15998 }, prev: { v: 11429 } });
  assert.equal(sf.text, '+4,569亿元');
  assert.doesNotMatch(sf.text, /[（%]/);
  // 3.16.3：相对百分比从正文行移到 rel（由卡片挂 title），量级参考不丢
  assert.equal(nfp.rel, '（-104.17%）');
  assert.equal(sf.rel, '（+39.98%）');
  assert.equal(MD.fmtChange({ key: 'cpi', unit: '%', decimals: 2, latest: { v: 0.6 }, prev: { v: 0.7 } }).rel, '');
});

test('L-04/L-05：空槽淡占位、前值修正写上修/下修且用中性灰', () => {
  const app = read('assets/app.js');
  const css = read('assets/style.css');
  assert.match(app, /暂无发布预期/);
  assert.match(app, /无前值修正/);
  assert.match(app, /mc-ev-empty/);
  assert.match(app, /macroRevisionWord/);
  assert.match(app, /前值\$\{macroRevisionWord/);
  assert.match(app, /初值\$\{macroRevisionWord/);
  assert.match(app, /'上修'/);
  assert.match(app, /'下修'/);
  assert.match(css, /\.mc-ev-empty \{[^}]*color:\s*var\(--ink-faint\)/);
  assert.match(css, /\.mc-rev\.is-empty \{[^}]*color:\s*var\(--ink-faint\)/);
  assert.match(css, /\.mc-rev \{[^}]*color:\s*var\(--ink-mute\)/);
  assert.doesNotMatch(css, /\.mc-rev \{[^}]*#8b5a2b/);
});

test('L-06/L-07/L-08：频率徽章中性灰、政策利率 1/4 栅格、图表提示降级', () => {
  const app = read('assets/app.js');
  const css = read('assets/style.css');
  // L-06
  assert.match(css, /\.mc-freq\.day \{[^}]*#ece9df/);
  assert.doesNotMatch(css, /\.mc-freq\.day \{[^}]*#e8f0f8/);
  // L-07：桌面 4 栏（1/4），820 以下 2 栏，480 以下单栏
  assert.match(css, /\.macro-topic-fed \.macro-grid \{ grid-template-columns: repeat\(4/);
  assert.match(css, /@media \(max-width: 820px\)[\s\S]{0,400}\.macro-topic-fed \.macro-grid \{ grid-template-columns: repeat\(2/);
  assert.match(css, /@media \(max-width: 480px\)[\s\S]{0,400}\.macro-topic-fed \.macro-grid \{ grid-template-columns: minmax\(0, 1fr\)/);
  // L-08：去掉「图表」链接文案，只留 aria-hidden 的弱箭头
  assert.doesNotMatch(app, /图表 ›/);
  assert.match(app, /mc-more/);
  assert.match(app, /aria-hidden', 'true'/);
  // 3.16.3：箭头提一档对比度，hover 时用主色
  assert.match(css, /\.mc-more \{[^}]*color:\s*var\(--ink-mute\)/);
  assert.match(css, /\.macro-card:hover \.mc-more \{ color: var\(--accent\); \}/);
});

test('3.16.3：环比行与预期带同列 —— 数值右对齐到同一列，小数点上下对齐', () => {
  const app = read('assets/app.js');
  const css = read('assets/style.css');
  // 变动行改两列栅格；数值装在 .mc-chg-cell 里，用 space-between 与 .mc-ev-cell 同构
  assert.match(css, /\.mc-chg \{[\s\S]{0,200}display: grid;[\s\S]{0,200}grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/);
  assert.match(css, /\.mc-chg\.no-slot \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(css, /\.mc-chg-cell \{[\s\S]{0,200}grid-area: 1 \/ 1;[\s\S]{0,200}justify-content: space-between/);
  assert.match(app, /mc-chg-cell/);
  assert.match(app, /no-slot/);
  // 事件槽是否预留必须在变动行之前决定：变动行按几列排取决于下面有没有预期带
  assert.ok(app.indexOf('const reserveEventSlot') < app.indexOf('const chgEl'));
});

test('3.16.3：语义色令牌与方向中立指标中性灰', () => {
  const css = read('assets/style.css');
  assert.match(css, /--good: #1a6b3c;/);
  assert.match(css, /--bad: #b3261e;/);
  assert.match(css, /\.mc-chg\.good \{ color: var\(--good\); \}/);
  assert.match(css, /\.mc-chg\.bad \{ color: var\(--bad\); \}/);
  assert.match(css, /\.mc-chg\.neu \{ color: var\(--ink-mute\); \}/);
  assert.match(css, /\.mc-surprise\.neu \{ color: var\(--ink-mute\); \}/);
  assert.match(css, /\.me-surprise\.neu \{ color: var\(--ink-mute\); \}/);
  // 3.16.2 的 up/down 符号色在宏观页不再出现（红绿只剩好/坏一种含义）
  assert.doesNotMatch(css, /\.mc-chg\.up \{/);
  assert.doesNotMatch(css, /\.mc-surprise\.up \{/);
});

test('3.16.3：预期差补单位（% → 百分点 pp，万人/亿元 → 原单位）', () => {
  const app = read('assets/app.js');
  assert.match(app, /const evDiffUnit = \(unit\) => \(unit === '%' \? 'pp'/);
  assert.match(app, /fmtEvSigned\(s, dec, evDiffUnit\(unit\)\)/);
  assert.match(app, /x\.toFixed\(Math\.max\(2, dec\)\)\}pp/);
});

test('3.16.4：信用与流动性两项内联变化率（其余卡维持 3.16.3 口径）', () => {
  const app = read('assets/app.js');
  const css = read('assets/style.css');
  // 内联范围写死成白名单：只有「信用与流动性」两项恢复变化率
  assert.match(app, /const INLINE_REL_KEYS = new Set\(\['margin', 'social_financing'\]\)/);
  assert.match(app, /const inlineRel = !reserveEventSlot && !!chg\.rel && INLINE_REL_KEYS\.has\(item\.key\)/);
  // 内联时数值与变化率装进同一个尾组，整体顶到卡片右缘（与预期值同列）
  assert.match(app, /const tail = el\('span', 'mc-chg-tail'\)/);
  assert.match(app, /tail\.appendChild\(el\('span', 'mc-chg-v', chg\.text\)\)/);
  assert.match(app, /tail\.appendChild\(el\('span', 'mc-chg-rel', chg\.rel\)\)/);
  // 内联后不再重复挂 title（变化率已经在正文行里）
  assert.match(app, /if \(chg\.rel && !inlineRel\) chgEl\.title/);
  // 变化率是淡灰小字，不参与 good / bad 语义色
  assert.match(css, /\.mc-chg-tail \{ display: inline-flex;[^}]*\}/);
  assert.match(css, /\.mc-chg-rel \{[\s\S]{0,400}color: var\(--ink-faint\)/);
  assert.doesNotMatch(css, /\.mc-chg-rel \{[^}]*var\(--good\)/);
  assert.doesNotMatch(css, /\.mc-chg-rel \{[^}]*var\(--bad\)/);

  // 数据层口径没变：rel 仍由 fmtChange 单独返回，正文文本里不混百分比
  const margin = MD.fmtChange({ key: 'margin', unit: '亿元', decimals: 2, latest: { v: 22300.79 }, prev: { v: 22310.69 } });
  assert.equal(margin.text, '-9.90亿元');
  assert.doesNotMatch(margin.text, /[（%]/);
  assert.equal(margin.rel, '（-0.04%）');
  assert.equal(margin.dir, 'neu');
  const sf = MD.fmtChange({ key: 'social_financing', unit: '亿元', decimals: 0, latest: { v: 15998 }, prev: { v: 11429 } });
  assert.equal(sf.text, '+4,569亿元');
  assert.equal(sf.rel, '（+39.98%）');
  // 非农 / ADP 有预期带：rel 照旧只在 title，不进正文行
  const nfp = MD.fmtChange({ key: 'us_nfp', unit: '万', decimals: 1, latest: { v: -0.6 }, prev: { v: 14.4 } });
  assert.equal(nfp.text, '-15.0万人');
  assert.equal(nfp.rel, '（-104.17%）');
});

test('3.16.4：内联变化率范围与数据一致 —— 没有预期带的指标只有这两项', () => {
  const app = read('assets/app.js');
  const m = app.match(/const INLINE_REL_KEYS = new Set\(\[([^\]]*)\]\)/);
  assert.ok(m, '缺 INLINE_REL_KEYS 白名单');
  const inlineKeys = m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean);
  assert.deepEqual(inlineKeys.slice().sort(), ['margin', 'social_financing']);

  const dataIdx = JSON.parse(read('data/macro/index.json'));
  const evKeys = new Set((JSON.parse(read('data/macro/events/index.json')).items || []).map((x) => x.key));
  // 没有发布事件（不预留预期带）且算出 rel 的指标，必须都在白名单里
  for (const it of dataIdx.items) {
    const chg = MD.fmtChange(it);
    if (!chg || !chg.rel) continue;
    if (evKeys.has(it.key)) continue;
    assert.ok(inlineKeys.includes(it.key), it.key + ' 没有预期带却不在内联白名单里');
  }
  assert.equal(evKeys.has('margin'), false);
  assert.equal(evKeys.has('social_financing'), false);
});

test('3.16.4：主题段单列断点 820px → 900px（多视口复审发现的裁切修复）', () => {
  const css = read('assets/style.css');
  const blocks900 = css.match(/@media \(max-width: 900px\) \{[\s\S]*?\n\}/g) || [];
  const blocks820 = css.match(/@media \(max-width: 820px\) \{[\s\S]*?\n\}/g) || [];
  // 900px 以下主题段单列（组内仍两列）：821~880px 的一行四张窄卡不再出现
  assert.ok(
    blocks900.some((b) => /\.macro-sections \{ grid-template-columns: minmax\(0, 1fr\)/.test(b)),
    '900px 断点缺主题段单列'
  );
  // 单列不再挂在 820px 上（原来 821~880px 是两列专题 × 组内两列 = 一行四张卡）
  assert.equal(
    blocks820.some((b) => /\.macro-sections/.test(b)),
    false,
    '820px 块里不应再有主题段并排规则'
  );
  // 国债 / 政策利率专区的 4 → 2 档仍按 820px 收
  assert.ok(
    blocks820.some((b) => /\.macro-topic\[data-topic\] \.macro-grid \{ grid-template-columns: repeat\(2/.test(b)),
    '820px 块缺国债专题 2 栏'
  );
  assert.ok(
    blocks820.some((b) => /\.macro-topic-fed \.macro-grid \{ grid-template-columns: repeat\(2/.test(b)),
    '820px 块缺政策利率 2 栏'
  );
});

