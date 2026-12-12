// tests/graph-build.test.mjs
// 3.10.0：图谱机械层（src/graph-build.mjs）的口径测试。
//
// 全部用**合成夹具**（测试自己构造的输入），按 docs/test-conventions.md §3.1：
// 精确值就是被测逻辑的预期输出，必须保留。真实 data/ 的断言在 tests/graph-archive.test.mjs。

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { addDays, newsDayStart } from '../src/news-day.mjs';
import {
  ARCHIVE_MAX_BYTES,
  CALC_VERSION,
  DISCLAIMER,
  EVENTS_MAX_PER_DAY,
  EVENTS_PER_THEME,
  NOTE_MAX_CHARS,
  RHO_MIN_OVERLAP,
  RETENTION_DAYS,
  SOURCES_TOP_N,
  STATUS_DELTA_PCT,
  archiveBytes,
  archivePathFor,
  applyRecheck,
  buildDayArchive,
  buildIndex,
  buildPeriodArchive,
  chgOf,
  computeStatus,
  correlationNote,
  coverageOf,
  countThemeHits,
  logReturnMap,
  matchKeywords,
  normalizeBars,
  pearson,
  pickBar,
  pickEvents,
  rhoWindows,
  serializeArchive,
  trimArchive,
  verdictFor,
} from '../src/graph-build.mjs';
import { THEMES, THEME_BY_KEY } from '../src/graph-themes.mjs';
import { INSTRUMENTS, TRANSMISSIONS, CORRELATIONS } from '../src/graph-transmissions.mjs';

const DAY = '2026-12-11';
const NOW = Date.parse('2026-12-12T09:10:00+08:00');   // 日常定时任务的时刻

// ── 夹具 ──────────────────────────────────────────────────────────────────
const item = (title, o = {}) => ({
  id: o.id || `i-${title.slice(0, 8)}-${o.ts || 0}`,
  ts: o.ts ?? Math.floor(newsDayStart(DAY) / 1000) + 3600,
  time: o.time || `${DAY}T09:00:00.000+08:00`,
  source: o.source || '测试源',
  title,
  summary: o.summary || '',
  url: o.url || 'https://example.com/a',
});

/** 给 16 个标的造一段确定性的日线（收盘价随日期与序号变化，保证收益不是常数） */
function makeSeries({ day = DAY, n = 60, base = 100 } = {}) {
  const dates = [];
  for (let i = n - 1; i >= 0; i--) dates.push(addDays(day, -i));
  const out = {};
  INSTRUMENTS.forEach((def, k) => {
    out[def.key] = {
      name: def.key,
      bars: dates.map((t, i) => ({ t, c: base * (1 + 0.01 * ((i + k) % 5)) })),
    };
  });
  return out;
}

/** 全部主题各命中 n 条，标题里带上该主题的关键词 */
function itemsForAllThemes(n = 3) {
  const out = [];
  THEMES.forEach((t, ti) => {
    for (let i = 0; i < n; i++) {
      out.push(item(`${t.name}观察 ${i}：${t.keywords[0]}`, {
        ts: Math.floor(newsDayStart(DAY) / 1000) + 3600 * (ti % 24),
        source: ['甲源', '乙源', '丙源', '丁源', '戊源', '己源', '庚源'][(ti + i) % 7],
        url: `https://example.com/${t.key}/${i}`,
      }));
    }
  });
  return out;
}

const stripTimes = (s) =>
  s.replace(/"(generatedAt|archivedAt|backfillAt)":"[^"]*"/g, '"$1":"T"')
    .replace(/"(generatedAt|archivedAt|backfillAt)":null/g, '"$1":null');

// ── 主题命中 ──────────────────────────────────────────────────────────────
test('多标签命中：一条新闻命中多个主题时，每个主题各计 1', () => {
  const themes = [
    { key: 'a', name: 'a', short: 'a', keywords: ['降准', '央行'] },
    { key: 'b', name: 'b', short: 'b', keywords: ['关税'] },
  ];
  const hits = countThemeHits([
    item('央行降准落地'),
    item('降准与关税同日宣布'),
    item('与两者无关'),
  ], themes);
  assert.equal(hits.get('a').heat, 2);
  assert.equal(hits.get('b').heat, 1);
  // 命中词数（事件 weight 的分子）按去重后的词表计
  assert.equal(hits.get('a').items[0].hits, 2);
  assert.equal(hits.get('a').items[1].hits, 1);
});

test('命中范围是「标题 + 摘要」；纯 ASCII 关键词要求边界（AI 不命中 RAID）', () => {
  assert.deepEqual(matchKeywords('RAID 阵列故障', ['AI']), []);
  assert.deepEqual(matchKeywords('AI 基建担忧', ['AI']), ['AI']);
  assert.deepEqual(matchKeywords('metal 涨价', ['Meta']), []);
  assert.deepEqual(matchKeywords('Meta 裁员', ['Meta']), ['Meta']);
  assert.deepEqual(matchKeywords('标题里没有', ['降准']), []);
  assert.deepEqual(matchKeywords('标题没有但摘要有降准', ['降准']), ['降准']);
});

test('命中 0 的主题不进图；share = heat / 全部命中总数 × 100（2 位）', () => {
  const doc = buildDayArchive({
    day: DAY,
    items: [item('央行降准 0.5 个百分点'), item('央行开展逆回购')],
    series: makeSeries(),
    now: NOW,
  });
  assert.deepEqual(doc.themes.map((t) => t.key), ['pboc']);
  assert.equal(doc.themes[0].heat, 2);
  assert.equal(doc.themes[0].share, 100);
  assert.equal(doc.themes[0].rank, 1);
  // 没命中的主题既不进 themes，也不会留下事件
  assert.ok(doc.events.every((e) => e.theme === 'pboc'));
});

test('share 按全部主题命中总数归一（不是按新闻条数）', () => {
  // 主题名里会带别的主题的关键词（如「央行/中国货币」含「央行」），所以命中总数可能 > 主题数；
  // 这里只断言口径：每个主题的 share = heat / 全部命中总数 × 100，且 13 个主题都在。
  const doc = buildDayArchive({ day: DAY, items: itemsForAllThemes(1), series: makeSeries(), now: NOW });
  const total = doc.themes.reduce((s, t) => s + t.heat, 0);
  assert.equal(doc.themes.length, THEMES.length);
  assert.ok(total >= THEMES.length, '每个主题至少被自己的那一条命中');
  for (const t of doc.themes) {
    assert.equal(t.share, Math.round((t.heat / total) * 10000) / 100);
  }
  const sum = doc.themes.reduce((s, t) => s + t.share, 0);
  assert.ok(Math.abs(sum - 100) < 0.1, `share 之和应约等于 100，实际 ${sum}`);
});

// ── 状态 ──────────────────────────────────────────────────────────────────
test('status[]：±15 含边界；prevHeat = 0 ⇒ 新上榜；首日（无前一日）不写状态', () => {
  assert.deepEqual(computeStatus({ heat: 115, prevHeat: 100, rank: 1, rankPrev: 1 }), ['升温']);
  assert.deepEqual(computeStatus({ heat: 85, prevHeat: 100, rank: 1, rankPrev: 1 }), ['降温']);
  assert.deepEqual(computeStatus({ heat: 114, prevHeat: 100, rank: 1, rankPrev: 1 }), []);
  assert.deepEqual(computeStatus({ heat: 86, prevHeat: 100, rank: 1, rankPrev: 1 }), []);
  assert.deepEqual(computeStatus({ heat: 10, prevHeat: 0, rank: 1, rankPrev: null }), ['新上榜']);
  // 新进前十 + 升温同时成立，按优先级顺序返回
  assert.deepEqual(computeStatus({ heat: 50, prevHeat: 40, rank: 5, rankPrev: 12 }), ['新进前十', '升温']);
  // rank ≤ 10 但 rankPrev 也 ≤ 10 ⇒ 不是「新进前十」
  assert.deepEqual(computeStatus({ heat: 50, prevHeat: 40, rank: 5, rankPrev: 6 }), ['升温']);
  // 首日：没有比较基准 ⇒ 空数组（不能把全部主题都标成「新上榜」）
  assert.deepEqual(computeStatus({ heat: 10, prevHeat: null, rank: 1, rankPrev: null }), []);
  assert.equal(STATUS_DELTA_PCT, 15);
});

test('与前一日比较：rankPrev / deltaPct / deltaPp / deltas 都按前一日归档算', () => {
  const prev = {
    day: '2026-12-10',
    calcVersion: CALC_VERSION,
    themes: [
      { key: 'pboc', heat: 5, share: 50, rank: 1 },
      { key: 'gold', heat: 5, share: 50, rank: 2 },
    ],
    transmissions: [{ id: 'tr-pboc-cgb_1y', verdict: '对上' }],
  };
  const items = [
    item('央行降准'), item('央行逆回购'), item('黄金储备创新高'),
  ];
  const doc = buildDayArchive({ day: DAY, items, prev, series: makeSeries(), now: NOW });
  const pboc = doc.themes.find((t) => t.key === 'pboc');
  const gold = doc.themes.find((t) => t.key === 'gold');
  assert.equal(pboc.rankPrev, 1);
  assert.equal(pboc.deltaPct, -60);          // (2 - 5) / 5 × 100
  assert.deepEqual(pboc.status, ['降温']);
  // 前一日没有 pboc 之外的新主题：gold 仍在，ai 等没出现
  assert.equal(gold.deltaPct, -80);          // (1 - 5) / 5 × 100
  assert.deepEqual(doc.deltas.prevDay, '2026-12-10');
  assert.equal(doc.deltas.comparable, true);
  assert.deepEqual(doc.deltas.newThemes, []);
  assert.deepEqual(doc.deltas.droppedThemes, []);
  // 传导结论翻转：prev 说「对上」，今天的结论只要不是「对上」就该出现在 flipped 里
  const cur = doc.transmissions.find((t) => t.id === 'tr-pboc-cgb_1y');
  assert.notEqual(cur.verdict, '对上', '夹具应让今日结论与前一日不同');
  assert.deepEqual(doc.deltas.flipped, [{ id: 'tr-pboc-cgb_1y', from: '对上', to: cur.verdict }]);
});

test('prevHeat = 0 ⇒ 新上榜 且 deltaPct = null（不写 0，避免假持平）', () => {
  const prev = {
    day: '2026-12-10',
    calcVersion: CALC_VERSION,
    themes: [{ key: 'gold', heat: 4, share: 100, rank: 1 }],
    transmissions: [],
  };
  const doc = buildDayArchive({
    day: DAY,
    items: [item('央行降准'), item('黄金走高')],
    prev,
    series: makeSeries(),
    now: NOW,
  });
  const pboc = doc.themes.find((t) => t.key === 'pboc');
  assert.equal(pboc.rankPrev, null);
  assert.equal(pboc.deltaPct, null);
  assert.deepEqual(pboc.status, ['新上榜']);
  // deltaPp 是占比的百分点变化：新上榜就是它自己的占比，不是假持平
  assert.equal(pboc.deltaPp, pboc.share);
  assert.deepEqual(doc.deltas.newThemes, ['pboc']);
});

test('口径版本不同的前一日不静默混读：比较字段一律留空', () => {
  const prev = {
    day: '2026-12-10',
    calcVersion: 'g0.9.0',          // 旧口径
    themes: [{ key: 'pboc', heat: 5, share: 100, rank: 1 }],
    transmissions: [{ id: 'tr-pboc-cgb_1y', verdict: '背离' }],
  };
  const doc = buildDayArchive({ day: DAY, items: [item('央行降准')], prev, series: makeSeries(), now: NOW });
  const pboc = doc.themes[0];
  assert.equal(pboc.rankPrev, null);
  assert.equal(pboc.deltaPct, null);
  assert.equal(pboc.deltaPp, null);
  assert.deepEqual(pboc.status, []);
  assert.equal(doc.deltas.comparable, false);
  assert.equal(doc.deltas.prevDay, null);
  assert.deepEqual(doc.deltas.flipped, []);
});

// ── 事件节点 ──────────────────────────────────────────────────────────────
test('事件：每主题 3 条、weight = 命中词数 × 来源权重、同分按 ts 倒序、主题内同标题去重', () => {
  const themes = [{ key: 'a', name: 'a', short: 'a', keywords: ['降准', '央行', '流动性'] }];
  const base = Math.floor(newsDayStart(DAY) / 1000);
  const hits = countThemeHits([
    item('降准 央行 流动性 三词齐', { ts: base + 10 }),
    item('降准 央行 两词', { ts: base + 20 }),
    item('降准 央行 两词（更早）', { ts: base + 5 }),
    item('降准 央行 两词（更早）', { ts: base + 6, source: '另一个源' }),   // 同标题去重
    item('降准 一词', { ts: base + 30 }),
    item('降准 一词（第二条）', { ts: base + 31 }),
  ], themes);
  const events = pickEvents({ hitsByTheme: hits, rankedKeys: ['a'], perTheme: EVENTS_PER_THEME });
  assert.equal(events.length, 3);
  assert.deepEqual(events.map((e) => e.weight), [3, 2, 2]);
  // 同 weight 时 ts 更大的在前
  assert.equal(events[1].ts, base + 20);
  // 主题内同标题只留一条：两条同标题里保留 ts 更晚的那条（base + 6）
  assert.equal(events[2].ts, base + 6);
  assert.equal(events.filter((e) => e.title.includes('更早')).length, 1);
  assert.deepEqual(events.map((e) => e.id), ['ev-a-1', 'ev-a-2', 'ev-a-3']);
  assert.deepEqual(events.map((e) => e.rank), [1, 2, 3]);
  assert.equal(events[0].url, 'https://example.com/a');
});

test('事件：全天上限 40 条（名次靠前的主题先拿满）', () => {
  const themes = Array.from({ length: 20 }, (_, i) => ({ key: `t${i}`, name: `t${i}`, short: `t${i}`, keywords: [`词${i}`] }));
  const items = [];
  themes.forEach((t, ti) => {
    for (let i = 0; i < 4; i++) items.push(item(`词${ti} 第 ${i} 条`, { ts: Math.floor(newsDayStart(DAY) / 1000) + i }));
  });
  const hits = countThemeHits(items, themes);
  const events = pickEvents({
    hitsByTheme: hits,
    rankedKeys: themes.map((t) => t.key),
    perTheme: 3,
    maxPerDay: EVENTS_MAX_PER_DAY,
  });
  assert.equal(events.length, EVENTS_MAX_PER_DAY);
  // 前 13 个主题各 3 条（39）+ 第 14 个主题 1 条
  assert.equal(events.filter((e) => e.theme === 't0').length, 3);
  assert.equal(events.filter((e) => e.theme === 't13').length, 1);
  assert.equal(events.filter((e) => e.theme === 't14').length, 0);
});

// ── bar 选取与涨跌 ────────────────────────────────────────────────────────
test('bar 选取：休市顺延到 ≤ 新闻日的最后一根，barDay 写实际日期', () => {
  const bars = normalizeBars([
    { t: '2026-12-08', c: 10 },
    { t: '2026-12-09', c: 11 },
    { t: '2026-12-11', c: 12 },
  ]);
  const pick = pickBar(bars, '2026-12-10');     // 12-10 休市
  assert.deepEqual(pick, { barDay: '2026-12-09', close: 11, prevClose: 10 });
  assert.equal(chgOf(pick), 10);
  const pick2 = pickBar(bars, '2026-12-11');
  assert.equal(pick2.barDay, '2026-12-11');
  assert.equal(chgOf(pick2), 9.09);
});

test('bar 选取：没有 ≤ 新闻日的 bar ⇒ null（chg = null，不猜）；第一根没有前一根 ⇒ chg = null', () => {
  const bars = normalizeBars([{ t: '2026-12-11', c: 10 }, { t: '2026-12-12', c: 12 }]);
  assert.equal(pickBar(bars, '2026-12-10'), null);
  const first = pickBar(bars, '2026-12-11');
  assert.deepEqual(first, { barDay: '2026-12-11', close: 10, prevClose: null });
  assert.equal(chgOf(first), null);
  // 脏数据：非正数、缺日期、重复日期（保留最后一条）
  const dirty = normalizeBars([
    { t: '2026-12-10', c: 0 },
    { t: '2026-12-11', c: -1 },
    { t: 'bad', c: 5 },
    { t: '2026-12-12', c: 7 },
    { t: '2026-12-12', c: 9 },
  ]);
  assert.deepEqual(dirty, [{ t: '2026-12-12', c: 9 }]);
});

test('传导 verdict：sign(chg) == expect ⇒ 对上；相反 ⇒ 背离；0 或缺失 ⇒ 中性', () => {
  assert.equal(verdictFor(1.2, 1), '对上');
  assert.equal(verdictFor(-1.2, -1), '对上');
  assert.equal(verdictFor(1.2, -1), '背离');
  assert.equal(verdictFor(-1.2, 1), '背离');
  assert.equal(verdictFor(0, 1), '中性');
  assert.equal(verdictFor(null, -1), '中性');
});

// ── 相关性 ────────────────────────────────────────────────────────────────
function seriesFromReturns(dates, returns, first = 100) {
  const bars = [{ t: dates[0], c: first }];
  for (let i = 1; i < dates.length; i++) bars.push({ t: dates[i], c: bars[i - 1].c * Math.exp(returns[i - 1]) });
  return bars;
}

test('rho：窗口取「最近」20 / 60 / 250 个重叠交易日', () => {
  const dates = Array.from({ length: 300 }, (_, i) => addDays('2026-01-01', i));
  const r = dates.slice(1).map((_, i) => ((i % 7) - 3) / 100);      // 299 个收益，确定性、非常数
  const rb = r.map((v, i) => (i >= r.length - 20 ? v : -v));        // 只有最后 20 个与 a 同向
  const a = seriesFromReturns(dates, r);
  const b = seriesFromReturns(dates, rb);
  const out = rhoWindows(logReturnMap(a, '2026-12-31'), logReturnMap(b, '2026-12-31'));
  assert.equal(out.overlap, 299);
  assert.equal(out.rhoShort, 1);          // 最近 20 个完全同向
  assert.ok(out.rhoMid < 0, `60 日窗应被前 40 个反向收益拉成负相关，实际 ${out.rhoMid}`);
  assert.ok(out.rhoLong < 0, `250 日窗同理，实际 ${out.rhoLong}`);
});

test('rho：重叠点 < 20 ⇒ 三个窗口全 null；重叠点够 20 但不够 60 ⇒ 只有短窗有数', () => {
  const dates = Array.from({ length: 19 }, (_, i) => addDays('2026-01-01', i));
  const r = dates.slice(1).map((_, i) => ((i % 5) - 2) / 100);
  const a = seriesFromReturns(dates, r);
  const b = seriesFromReturns(dates, r.map((v) => v * 2));
  const few = rhoWindows(logReturnMap(a, '2026-12-31'), logReturnMap(b, '2026-12-31'));
  assert.equal(few.overlap, 18);
  assert.deepEqual([few.rhoShort, few.rhoMid, few.rhoLong], [null, null, null]);
  assert.equal(RHO_MIN_OVERLAP, 20);

  const d30 = Array.from({ length: 31 }, (_, i) => addDays('2026-01-01', i));
  const r30 = d30.slice(1).map((_, i) => ((i % 5) - 2) / 100);
  const a30 = seriesFromReturns(d30, r30);
  const b30 = seriesFromReturns(d30, r30.map((v) => v * 3));
  const mid = rhoWindows(logReturnMap(a30, '2026-12-31'), logReturnMap(b30, '2026-12-31'));
  assert.equal(mid.overlap, 30);
  assert.equal(mid.rhoShort, 1);
  assert.equal(mid.rhoMid, null);
  assert.equal(mid.rhoLong, null);
});

test('rho 用 close 的对数收益（不是算术收益）', () => {
  const dates = Array.from({ length: 40 }, (_, i) => addDays('2026-01-01', i));
  const x = dates.map((_, i) => 0.35 * Math.sin(i) + 0.02 * i);   // 增量连续变化，不是两个值来回跳
  const a = x.map((v, i) => ({ t: dates[i], c: Math.exp(v) }));
  const b = x.map((v, i) => ({ t: dates[i], c: Math.exp(3 * v) }));
  const out = rhoWindows(logReturnMap(a, '2026-12-31'), logReturnMap(b, '2026-12-31'));
  assert.equal(out.rhoShort, 1, '对数收益下 b 的收益恒为 a 的 3 倍 ⇒ 完全相关');
  // 算术收益下 rb = (1+ra)³-1 与 ra 不是线性关系，相关系数必然明显小于 1
  const arith = (bars) => bars.slice(1).map((bar, i) => bar.c / bars[i].c - 1);
  const ar = pearson(arith(a).slice(-20), arith(b).slice(-20));
  assert.ok(ar < 0.999, `算术收益的相关系数应明显小于 1，实际 ${ar}`);
});

test('pearson：常数序列或样本不足 ⇒ null', () => {
  assert.equal(pearson([1, 1, 1], [1, 2, 3]), null);
  assert.equal(pearson([1], [2]), null);
  assert.equal(pearson([1, 2, 3], [1, 2, 3]), 1);
  assert.equal(pearson([1, 2, 3], [3, 2, 1]), -1);
});

test('相关边 note：固定模板，覆盖符号翻转 / 极端值 / 样本不足', () => {
  assert.match(correlationNote({ rhoShort: 0.3, rhoMid: 0.2, rhoLong: -0.4, overlap: 300 }), /符号相反/);
  assert.match(correlationNote({ rhoShort: 0.9, rhoMid: 0.8, rhoLong: 0.7, overlap: 300 }), /极强/);
  assert.match(correlationNote({ rhoShort: 0.4, rhoMid: 0.4, rhoLong: 0.85, overlap: 300 }), /长窗高度相关/);
  assert.match(correlationNote({ rhoShort: 0.02, rhoMid: -0.03, rhoLong: -0.05, overlap: 300 }), /接近零/);
  assert.match(correlationNote({ rhoShort: null, rhoMid: null, rhoLong: null, overlap: 12 }), /样本不足/);
  assert.match(correlationNote({ rhoShort: 0.5, rhoMid: null, rhoLong: null, overlap: 30 }), /长窗样本不足/);
});

// ── 覆盖度 ────────────────────────────────────────────────────────────────
test('覆盖度：hours = 24 小时里有多少小时有条目，窗口外的不算', () => {
  const start = Math.floor(newsDayStart(DAY) / 1000);
  const cov = coverageOf([
    { ts: start },
    { ts: start + 3600 },
    { ts: start + 25 * 3600 },     // 窗口外
    { ts: 'bad' },
  ], DAY);
  assert.deepEqual(cov, { count: 4, hours: 2, pct: 8.33 });
  const full = coverageOf(Array.from({ length: 24 }, (_, h) => ({ ts: start + h * 3600 })), DAY);
  assert.deepEqual(full, { count: 24, hours: 24, pct: 100 });
});

// ── 归档整体 ──────────────────────────────────────────────────────────────
test('归档顶层与 meta：粒度字段、覆盖度、免责声明、补写判定', () => {
  const doc = buildDayArchive({ day: DAY, items: itemsForAllThemes(1), series: makeSeries(), now: NOW });
  assert.equal(doc.schema, 'macro-news/graph-day@1');
  assert.equal(doc.day, DAY);
  assert.equal(doc.calcVersion, CALC_VERSION);
  assert.equal(doc.meta.granularity, 'day');
  assert.equal(doc.meta.type, 'day');
  assert.equal(doc.meta.from, DAY);
  assert.equal(doc.meta.to, DAY);
  assert.equal(doc.meta.fromAt, `${DAY}T08:00:00+08:00`);
  assert.equal(doc.meta.toAt, '2026-12-12T08:00:00+08:00');
  assert.equal(doc.meta.disclaimer, DISCLAIMER);
  assert.deepEqual(doc.meta.degraded, []);
  assert.deepEqual(doc.meta.trimmed, []);
  // 补写：生成日（12-12）> 归档日（12-11）⇒ true + backfillAt 非空
  assert.equal(doc.backfill, true);
  assert.equal(doc.backfillAt, doc.generatedAt);
  assert.equal(doc.meta.backfill, true);
  assert.equal(doc.meta.backfillAt, doc.generatedAt);
  assert.equal(doc.archivedAt, doc.generatedAt);
  assert.equal(doc.meta.archivedAt, doc.archivedAt);
  assert.equal(doc.meta.calcVersion, doc.calcVersion);
  assert.equal(doc.meta.coverage.count, THEMES.length);
});

test('补写判定：生成日 == 归档日 ⇒ backfill false 且 backfillAt 为 null', () => {
  const doc = buildDayArchive({ day: '2026-12-12', items: [item('央行降准')], series: makeSeries({ day: '2026-12-12' }), now: NOW });
  assert.equal(doc.backfill, false);
  assert.equal(doc.backfillAt, null);
  assert.equal(doc.meta.backfill, false);
  assert.equal(doc.meta.backfillAt, null);
});

test('16 个标的全部成节点；没有日线的标的 chg = null、传导判「中性」', () => {
  const series = makeSeries();
  delete series.etf_159819.bars;              // 模拟「这只标的没有日线」
  const doc = buildDayArchive({ day: DAY, items: itemsForAllThemes(1), series, now: NOW });
  assert.equal(doc.instruments.length, 16);
  const etf = doc.instruments.find((n) => n.key === 'etf_159819');
  assert.equal(etf.chg, null);
  assert.equal(etf.barDay, null);
  const tr = doc.transmissions.find((t) => t.id === 'tr-ai-etf_159819');
  assert.equal(tr.verdict, '中性');
  assert.equal(tr.targetChg, null);
  // 有日线的标的 chg 是数字，barDay ≤ 新闻日
  for (const n of doc.instruments.filter((x) => x.key !== 'etf_159819')) {
    assert.equal(typeof n.chg, 'number');
    assert.ok(n.barDay <= DAY, `${n.key} 的 barDay 越过新闻日：${n.barDay}`);
  }
});

test('整天没有行情：只留主题/事件层，instruments 及其依赖层降级', () => {
  const doc = buildDayArchive({ day: DAY, items: itemsForAllThemes(1), series: {}, now: NOW });
  assert.deepEqual(doc.instruments, []);
  assert.deepEqual(doc.transmissions, []);
  assert.deepEqual(doc.correlations, []);
  assert.deepEqual(doc.meta.degraded, ['instruments', 'transmissions', 'correlations']);
  assert.equal(doc.themes.length, THEMES.length);
  assert.ok(doc.events.length > 0);
});

test('传导边 10 条、相关边按重叠点出边；字段两侧数值都在', () => {
  const doc = buildDayArchive({ day: DAY, items: itemsForAllThemes(1), series: makeSeries(), now: NOW });
  assert.equal(doc.transmissions.length, TRANSMISSIONS.length);
  assert.equal(doc.correlations.length, CORRELATIONS.length);
  for (const t of doc.transmissions) {
    assert.equal(t.source, `th-${t.theme}`);
    assert.equal(t.target, `in-${t.instrument}`);
    assert.equal(typeof t.sourceHeat, 'number');
    assert.ok(['对上', '背离', '中性'].includes(t.verdict));
  }
  for (const c of doc.correlations) {
    assert.ok(c.overlap >= RHO_MIN_OVERLAP);
    assert.ok(c.note && c.note.length > 0);
  }
});

test('相关边：重叠点 < 20 的那一对不出边', () => {
  const series = makeSeries();
  // 让 ndx 只剩 5 根日线 ⇒ 与 xau / btc / xag / sge 的重叠点都 < 20
  series.ndx.bars = series.ndx.bars.slice(-5);
  const doc = buildDayArchive({ day: DAY, items: itemsForAllThemes(1), series, now: NOW });
  const pairs = doc.correlations.map((c) => `${c.a}-${c.b}`);
  assert.ok(!pairs.includes('xau-ndx'));
  assert.ok(!pairs.includes('btc-ndx'));
  assert.ok(pairs.includes('xau-xag'), '不涉及 ndx 的相关边应照常保留');
});

test('确定性：同一输入两次生成，除三个时间戳外逐字节相同', () => {
  const args = { day: DAY, items: itemsForAllThemes(2), series: makeSeries(), prev: null };
  const a = buildDayArchive({ ...args, now: NOW });
  const b = buildDayArchive({ ...args, now: NOW });
  assert.equal(serializeArchive(a), serializeArchive(b));
  // 换一个时刻（同一新闻日内）也必须一致 —— 时间戳之外没有任何东西依赖 now
  const c = buildDayArchive({ ...args, now: Date.parse('2026-12-12T23:40:00+08:00') });
  assert.equal(stripTimes(serializeArchive(a)), stripTimes(serializeArchive(c)));
  assert.notEqual(serializeArchive(a), serializeArchive(c), '时间戳本身确实变了（否则这条断言是空转）');
});

test('recheck：保留原 archivedAt，增加 recheckedAt / recheckReason', () => {
  const doc = buildDayArchive({ day: DAY, items: itemsForAllThemes(1), series: makeSeries(), now: NOW });
  const out = applyRecheck(doc, { archivedAt: '2026-12-12T09:10:00+08:00', recheckedAt: '2026-12-20T10:00:00+08:00', reason: '词表补词' });
  assert.equal(out.archivedAt, '2026-12-12T09:10:00+08:00');
  assert.equal(out.meta.archivedAt, '2026-12-12T09:10:00+08:00');
  assert.equal(out.recheckedAt, '2026-12-20T10:00:00+08:00');
  assert.equal(out.recheckReason, '词表补词');
  assert.equal(out.meta.recheckReason, '词表补词');
  // 其余字段一个都不动
  assert.deepEqual(out.themes, doc.themes);
});

// ── 体积裁剪 ──────────────────────────────────────────────────────────────
function fatDoc({ eventTitleLen, themes = 13, sources = 8, noteLen = 10, statuses = 2 }) {
  const pad = '长'.repeat(eventTitleLen);
  const themeNodes = Array.from({ length: themes }, (_, i) => ({
    id: `th-t${i}`,
    layer: 'theme',
    key: `t${i}`,
    name: `主题${i}`,
    short: `主题${i}`,
    heat: 10,
    share: 5,
    rank: i + 1,
    rankPrev: i + 2,
    deltaPct: 20,
    deltaPp: 1,
    status: statuses === 2 ? ['新进前十', '升温'] : ['升温'],
    topSourceShare: 30,
    sources: Object.fromEntries(Array.from({ length: sources }, (_, s) => [`源${s}`, s + 1])),
    events: [1, 2, 3].map((r) => `ev-t${i}-${r}`),
  }));
  const events = [];
  for (const t of themeNodes) {
    for (let r = 1; r <= 3; r++) {
      events.push({
        id: `ev-${t.key}-${r}`, layer: 'event', theme: t.key, rank: r,
        title: `${t.name}事件${r}${pad}`, url: `https://example.com/${t.key}/${r}`,
        source: '测试源', ts: 1797033127, time: '2026-12-12T07:52:07.000+08:00', weight: 3, hits: 3,
      });
    }
  }
  return {
    schema: 'macro-news/graph-day@1',
    day: DAY,
    calcVersion: CALC_VERSION,
    generatedAt: 'T',
    archivedAt: 'T',
    backfill: true,
    backfillAt: 'T',
    meta: {
      granularity: 'day', type: 'day', from: DAY, to: DAY,
      fromAt: `${DAY}T08:00:00+08:00`, toAt: '2026-12-12T08:00:00+08:00',
      coverage: { count: 10, hours: 24, pct: 100 },
      disclaimer: DISCLAIMER, degraded: [], trimmed: [],
      calcVersion: CALC_VERSION, archivedAt: 'T', backfill: true, backfillAt: 'T',
    },
    themes: themeNodes,
    events,
    instruments: INSTRUMENTS.map((d) => ({
      id: `in-${d.key}`, layer: 'instrument', key: d.key, name: d.key, short: d.short,
      chg: 1.23, barDay: DAY, close: 100, prevClose: 98.8,
    })),
    transmissions: TRANSMISSIONS.map((t) => ({
      id: `tr-${t.source}-${t.target}`, layer: 'transmission', source: `th-${t.source}`, target: `in-${t.target}`,
      theme: t.source, instrument: t.target, expect: t.expect, label: t.label, verdict: '对上',
      sourceHeat: 10, targetChg: 1.23, barDay: DAY,
    })),
    correlations: CORRELATIONS.map(([a, b]) => ({
      id: `co-${a}-${b}`, layer: 'correlation', source: `in-${a}`, target: `in-${b}`, a, b,
      rhoShort: 0.5, rhoMid: 0.4, rhoLong: 0.3, overlap: 300, note: '注'.repeat(noteLen),
    })),
    deltas: { prevDay: null, comparable: false, newThemes: [], droppedThemes: [], flipped: [] },
  };
}

test('裁剪：未超限的归档原样返回', () => {
  const doc = fatDoc({ eventTitleLen: 10 });
  assert.ok(archiveBytes(doc) <= ARCHIVE_MAX_BYTES);
  const out = trimArchive(doc);
  assert.equal(out, doc, '未超限时不应返回新对象');
});

test('裁剪：事件 3 → 2 → 1，裁到不超限就停，并记进 meta.trimmed', () => {
  const doc = fatDoc({ eventTitleLen: 520 });     // 39 条事件时超限、26 条时不超
  assert.ok(archiveBytes(doc) > ARCHIVE_MAX_BYTES, '夹具在 3 条/主题时必须超限');
  const out = trimArchive(doc);
  assert.ok(archiveBytes(out) <= ARCHIVE_MAX_BYTES);
  assert.deepEqual(out.meta.trimmed, ['events:2']);
  assert.equal(out.events.length, 26);
  assert.ok(out.events.every((e) => e.rank <= 2));
  // 主题上的事件 id 同步收缩（否则前端会指向不存在的节点）
  for (const t of out.themes) assert.deepEqual(t.events, [`ev-${t.key}-1`, `ev-${t.key}-2`]);
});

test('裁剪：事件 2 条仍超限 ⇒ 继续裁到 1 条', () => {
  const doc = fatDoc({ eventTitleLen: 900, noteLen: 120 });
  const out = trimArchive(doc);
  assert.ok(archiveBytes(out) <= ARCHIVE_MAX_BYTES);
  assert.deepEqual(out.meta.trimmed, ['events:1']);
  assert.equal(out.events.length, 13);
  for (const t of out.themes) assert.deepEqual(t.events, [`ev-${t.key}-1`]);
  assert.deepEqual(out.meta.degraded, [], '还没到降级那一步');
});

test('裁剪：来源 Top 5 + others、note 截断到 40 字、status 只留最高优先级；仍超限 ⇒ 降级', () => {
  const doc = fatDoc({ eventTitleLen: 6000, noteLen: 400 });   // 怎么裁都超
  const out = trimArchive(doc);
  assert.ok(archiveBytes(out) <= ARCHIVE_MAX_BYTES, `降级后仍应 ≤ 上限，实际 ${archiveBytes(out)}`);
  assert.deepEqual(out.meta.trimmed, ['events:1', `sources:${SOURCES_TOP_N}`, `notes:${NOTE_MAX_CHARS}`, 'status:1']);
  for (const t of out.themes) {
    // 源0..源7 的条数是 1..8 ⇒ Top 5 = 源7..源3（8+7+6+5+4 = 30），others = 3+2+1 = 6
    assert.deepEqual(Object.keys(t.sources).sort(), ['others', '源3', '源4', '源5', '源6', '源7'].sort());
    assert.equal(t.sources.others, 6);
    assert.equal(t.sources['源7'], 8);
    // status 只留优先级最高的那个（新上榜 > 新进前十 > 升温/降温）
    assert.deepEqual(t.status, ['新进前十']);
  }
  // 降级：事件 / 传导 / 相关三层的数组清空，主题与标的层照常保留
  assert.deepEqual(out.events, []);
  assert.deepEqual(out.transmissions, []);
  assert.deepEqual(out.correlations, []);
  assert.equal(out.themes.length, 13);
  assert.equal(out.instruments.length, 16);
  assert.ok(out.themes.every((t) => t.events.length === 0));
  assert.deepEqual(out.meta.degraded, ['events', 'transmissions', 'correlations']);
});

test('裁剪：来源 Top 5 + others、note 截断到 40 字（这一步裁完就停，status 不动）', () => {
  const doc = fatDoc({ eventTitleLen: 950, noteLen: 300 });
  const out = trimArchive(doc);
  assert.ok(archiveBytes(out) <= ARCHIVE_MAX_BYTES);
  assert.deepEqual(out.meta.trimmed, ['events:1', `sources:${SOURCES_TOP_N}`, `notes:${NOTE_MAX_CHARS}`]);
  assert.deepEqual(out.meta.degraded, []);
  for (const t of out.themes) {
    // 源0..源7 的条数是 1..8 ⇒ Top 5 = 源7..源3（8+7+6+5+4 = 30），others = 3+2+1 = 6
    assert.deepEqual(Object.keys(t.sources).sort(), ['others', '源3', '源4', '源5', '源6', '源7'].sort());
    assert.equal(t.sources.others, 6);
    assert.equal(t.sources['源7'], 8);
    assert.deepEqual(t.status, ['新进前十', '升温'], 'status 裁剪在 note 之后，这一步不该动它');
  }
  // 相关边还在，note 被截到 40 字并以省略号收尾
  assert.equal(out.correlations.length, CORRELATIONS.length);
  for (const c of out.correlations) {
    assert.ok([...c.note].length <= NOTE_MAX_CHARS, `note 超长：${c.note}`);
    assert.ok(c.note.endsWith('…'), '被截断的 note 要以省略号收尾，不能看起来像完整句子');
  }
});

test('裁剪：端到端走一遍 buildDayArchive（超长标题把当天撑爆）', () => {
  const items = [];
  THEMES.forEach((t, ti) => {
    for (let i = 0; i < 3; i++) {
      items.push(item(`${t.keywords[0]}${'长'.repeat(3000)}`, {
        ts: Math.floor(newsDayStart(DAY) / 1000) + 3600 * (ti % 24),
        url: `https://example.com/${t.key}/${i}`,
      }));
    }
  });
  const doc = buildDayArchive({ day: DAY, items, series: makeSeries(), now: NOW });
  assert.ok(archiveBytes(doc) <= ARCHIVE_MAX_BYTES);
  assert.ok(doc.meta.degraded.includes('events'));
  assert.deepEqual(doc.events, []);
  assert.equal(doc.themes.length, THEMES.length);
});

// ── 索引与粒度扩展位 ──────────────────────────────────────────────────────
test('索引：四组粒度恒在，只有 day 启用；items 倒序、latest、calcVersions 计数', () => {
  const entries = [
    { day: '2026-12-09', status: 'ok', file: '2026-12-09.json', bytes: 10, archivedAt: 'A', calcVersion: 'g1.0.0', backfill: true },
    { day: '2026-12-11', status: 'degraded', file: '2026-12-11.json', bytes: 20, archivedAt: 'B', calcVersion: 'g1.0.0', backfill: true },
    { day: '2026-12-10', status: 'pruned', file: null, bytes: null, archivedAt: 'C', calcVersion: 'g1.0.0', backfill: true },
    { day: '2026-12-08', status: 'ok', file: '2026-12-08.json', bytes: 30, archivedAt: 'D', calcVersion: 'g0.9.0', backfill: false },
  ];
  const idx = buildIndex({ entries, generatedAt: 'G' });
  assert.deepEqual(Object.keys(idx.granularities), ['day', 'week', 'month', 'year']);
  assert.equal(idx.granularities.day.enabled, true);
  assert.equal(idx.granularities.day.retention, RETENTION_DAYS);
  for (const g of ['week', 'month', 'year']) {
    assert.equal(idx.granularities[g].enabled, false);
    assert.deepEqual(idx.granularities[g].items, []);
    assert.equal(idx.granularities[g].latest, null);
    assert.equal(idx.granularities[g].retention, null);
  }
  assert.deepEqual(idx.granularities.day.items.map((e) => e.day), ['2026-12-11', '2026-12-10', '2026-12-09', '2026-12-08']);
  assert.equal(idx.granularities.day.latest, '2026-12-11', 'latest 取最新的有文件的那天');
  assert.deepEqual(idx.calcVersions, { 'g1.0.0': 2, 'g0.9.0': 1 });   // pruned 没有文件，不计数
  assert.equal(idx.calcVersion, CALC_VERSION);
});

test('粒度扩展位：archivePathFor 四种粒度都有路径；buildPeriodArchive 抛 not implemented', () => {
  assert.equal(archivePathFor('day', '2026-12-11'), 'data/graph/day/2026-12-11.json');
  assert.equal(archivePathFor('week', '2026-W50'), 'data/graph/week/2026-W50.json');
  assert.equal(archivePathFor('month', '2026-12'), 'data/graph/month/2026-12.json');
  assert.equal(archivePathFor('year', '2026'), 'data/graph/year/2026.json');
  assert.throws(() => archivePathFor('hour', 'x'), /未知粒度/);
  assert.throws(() => buildPeriodArchive({ granularity: 'week', from: '2026-12-07', to: '2026-12-13' }), /not implemented/);
});

test('主题表与词表来自同一份人工资产（防止测试里另起一套）', () => {
  assert.equal(THEME_BY_KEY.get('pboc').name, '央行/中国货币');
  assert.ok(THEME_BY_KEY.get('pboc').keywords.includes('降准'));
});
