// 3.8.0：联邦基金利率三段长历史 + 目标区间 + FOMC 事件层 + 点阵图中位数。
// 纯函数直接 import 真实模块；图表与页面接线用仓库既有的「源码契约」断言
// （见 tests/macro-chart-interaction.test.mjs 的同款做法）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import {
  BREAK_GAP_DATE, BREAK_DENSITY_DATE, DISCOUNT_ANNUAL, SEP_HORIZONS, DAY,
  parseDdpCsv, parseEffrPayload, buildRates, targetAt,
  parseFomcCalendar, parseHistoricalMeetings, statementDatesFromRss, mergeEvents,
  filterEventsByRange, eventsDoc, roundToEighth, medianFromBins,
  sepMediansFromHtml, dotsDoc, dotsMedianMatches,
} from '../src/fed-funds.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const readJson = (p) => JSON.parse(read(p));

// ── 三段拼接 ──────────────────────────────────────────────────────────

test('三段不重叠：贴现率末点严格早于 1954-07-07，1954-07 处断线不连', () => {
  const doc = buildRates({
    discount: DISCOUNT_ANNUAL,
    weekly: [
      { t: '1954-07-07', v: 1.13 },
      { t: '1954-07-14', v: 1.25 },
      { t: '1999-12-31', v: 5.5 },
    ],
    effr: [{ t: '2000-07-03', v: 6.54 }],
    target: [{ t: '2000-07-03', from: 6.5, to: 6.5 }],
  });
  const seg = Object.fromEntries(doc.segments.map((s) => [s.id, s]));
  assert.equal(seg.discount.count, DISCOUNT_ANNUAL.length);
  assert.ok(seg.discount.to < BREAK_GAP_DATE, `贴现率末点 ${seg.discount.to} 必须早于 ${BREAK_GAP_DATE}`);
  assert.equal(seg.h15.from, BREAK_GAP_DATE);
  // 段与段分属不同数组 → 前端按段分别 stroke，天然不会连线
  assert.ok(!seg.h15.bars.some((b) => b.t < BREAK_GAP_DATE));
  assert.ok(!seg.discount.bars.some((b) => b.t >= BREAK_GAP_DATE));

  const gap = doc.breaks.find((b) => b.kind === 'gap');
  assert.equal(gap.t, BREAK_GAP_DATE);
  assert.equal(gap.closed, false, '1954-07 是口径+粒度同时切换，必须断线');
  assert.equal(gap.active, true);
});

test('周频 → 日频只换密度不断线：2000-07-03 处 closed=true', () => {
  const doc = buildRates({
    discount: DISCOUNT_ANNUAL,
    weekly: [{ t: '1954-07-07', v: 1.13 }, { t: '2000-06-28', v: 6.52 }],
    effr: [{ t: '2000-07-03', v: 6.54 }, { t: '2000-07-05', v: 6.55 }],
    target: [{ t: '2000-07-03', from: 6.5, to: 6.5 }],
  });
  const seg = Object.fromEntries(doc.segments.map((s) => [s.id, s]));
  assert.equal(seg.h15.to, '2000-06-28');
  assert.equal(seg.effr.from, BREAK_DENSITY_DATE);
  const density = doc.breaks.find((b) => b.kind === 'density');
  assert.equal(density.t, BREAK_DENSITY_DATE);
  assert.equal(density.closed, true);
  assert.equal(density.active, true);

  // 反例：只有日频、没有年度段也没有周均段时，两个断点都不该 active
  const only = buildRates({ discount: [], weekly: [], effr: [{ t: '2000-07-03', v: 6.54 }], target: [] });
  assert.equal(only.breaks.every((b) => !b.active), true);
});

test('2008-12-16：目标区间从单值变带的起点由数据算出', () => {
  const json = {
    refRates: [
      { effectiveDate: '2008-12-17', percentRate: 0.15, targetRateFrom: 0, targetRateTo: 0.25 },
      { effectiveDate: '2008-12-16', percentRate: 0.2, targetRateFrom: 0, targetRateTo: 0.25 },
      { effectiveDate: '2008-10-29', percentRate: 0.97, targetRateFrom: 1, targetRateTo: 1 },
      { effectiveDate: '2007-09-18', percentRate: 4.9, targetRateFrom: 4.75, targetRateTo: 4.75 },
    ],
  };
  const { effr, target } = parseEffrPayload(json);
  assert.equal(effr[0].t, '2007-09-18', 'EFFR 必须按日期升序');
  // 2008 前 targetRateTo 缺省时沿用 from，语义仍是「单值」
  assert.deepEqual(target[0], { t: '2007-09-18', from: 4.75, to: 4.75 });

  const doc = buildRates({ weekly: [], effr, target });
  assert.equal(doc.bandFrom, '2008-12-16');
  assert.equal(targetAt(doc.target, '2008-12-15').from, 1);
  assert.equal(targetAt(doc.target, '2008-12-15').to, 1, '2008-12-15 仍是单值');
  const after = targetAt(doc.target, '2009-01-05');
  assert.equal(after.from, 0);
  assert.equal(after.to, 0.25);
  assert.equal(doc.latest.targetTo, 0.25);
});

test('目标区间只在区间变化时落台阶（同一区间不重复写点）', () => {
  const json = {
    refRates: [
      { effectiveDate: '2020-03-16', percentRate: 0.07, targetRateFrom: 0, targetRateTo: 0.25 },
      { effectiveDate: '2020-03-17', percentRate: 0.08, targetRateFrom: 0, targetRateTo: 0.25 },
      { effectiveDate: '2020-03-18', percentRate: 0.09, targetRateFrom: 0, targetRateTo: 0.25 },
    ],
  };
  const { target } = parseEffrPayload(json);
  assert.equal(target.length, 1);
  assert.equal(target[0].t, '2020-03-16');
});

// ── 解析 ──────────────────────────────────────────────────────────────

test('DDP CSV：跳过元数据行，按日期升序，带引号也能读', () => {
  const csv = [
    'Description:,H.15 Selected Interest Rates',
    'Series:,8e83f7f17c5cea4d190d85ae6737639f',
    'Time Period,Rate',
    '"2000-06-28",6.52',
    '1954-07-07,1.13',
    '1954-07-14,"1.25"',
    'not,a,date',
  ].join('\n');
  const bars = parseDdpCsv(csv);
  assert.equal(bars.length, 3);
  assert.deepEqual(bars.map((b) => b.t), ['1954-07-07', '1954-07-14', '2000-06-28']);
  assert.equal(bars[0].v, 1.13);
});

test('EFFR 的 targetRateTo 缺失时等价于单值，不做区间外推', () => {
  const { target } = parseEffrPayload({
    refRates: [
      { effectiveDate: '2000-07-03', percentRate: 6.54, targetRateFrom: 6.5 },
      { effectiveDate: '2000-07-05', percentRate: 6.55, targetRateFrom: 6.5 },
    ],
  });
  assert.equal(target.length, 1);
  assert.deepEqual(target[0], { t: '2000-07-03', from: 6.5, to: 6.5 });
});

test('日历页解析：已开会议带声明链接，未开会议 scheduled=true', () => {
  const html = `
    <h4>2027 FOMC Meetings</h4>
    <div class="fomc-meeting">
      <div class="fomc-meeting__month"><strong>January</strong><span class="fomc-meeting__date">26-27</span></div>
      <div class="fomc-meeting__month"><strong>March</strong><span class="fomc-meeting__date">16-17*</span></div>
    </div>
    <h4>2026 FOMC Meetings</h4>
    <div class="fomc-meeting">
      <div class="fomc-meeting__month"><strong>December</strong><span class="fomc-meeting__date">8-9*</span></div>
    </div>`;
  // 只有 2026-12-09 那场在页面上带 SEP 链接
  const withLink = html.replace(
    '<div class="fomc-meeting__month"><strong>December</strong>',
    '<div class="fomc-meeting__month"><a href="/monetarypolicy/fomcprojtabl20261209.htm"><strong>December</strong></a>',
  );
  const evs = parseFomcCalendar(withLink);
  assert.equal(evs.length, 3);
  const future = evs.filter((e) => e.scheduled);
  assert.equal(future.length, 2, '没有声明/SEP 链接的场次应标为未召开');
  const dec = evs.find((e) => e.date === '2026-12-09');
  assert.equal(dec.sep, true);
  assert.equal(dec.scheduled, false);
});

test('历史页只收当年声明；RSS 按美东日期归日', () => {
  const hist = parseHistoricalMeetings(
    '<a href="/newsevents/pressreleases/monetary20120125a.htm">Statement</a>'
    + '<a href="/newsevents/pressreleases/monetary20130320a.htm">Statement</a>'
    + '<a href="/newsevents/pressreleases/monetary20120125a1.htm">Implementation</a>',
    2012,
  );
  assert.deepEqual(hist.map((e) => e.date), ['2012-01-25']);

  const rss = `<rss><channel>
    <item><title>FOMC statement</title><pubDate>Wed, 09 Dec 2026 14:00:00 GMT</pubDate><link>https://x/1</link></item>
    <item><title>Federal Reserve issues FOMC statement</title><pubDate>Wed, 16 Dec 2026 19:00:00 GMT</pubDate><link>https://x/2</link></item>
    <item><title>Minutes of the Federal Open Market Committee</title><pubDate>Wed, 16 Dec 2026 19:00:00 GMT</pubDate><link>https://x/3</link></item>
  </channel></rss>`;
  const evs = statementDatesFromRss(rss);
  assert.equal(evs.length, 2);
  assert.equal(evs[0].date, '2026-12-09');
});

test('合并去重：同一天保留信息更全的一条，scheduled 只都未开才算未来', () => {
  const merged = mergeEvents(
    [{ date: '2026-12-09', scheduled: true, sep: false, statementUrl: '', sepUrl: '' }],
    [{ date: '2026-12-09', scheduled: false, sep: true, statementUrl: 'u', sepUrl: 's' }],
    [{ date: '2027-01-27', scheduled: true, sep: false, statementUrl: '', sepUrl: '' }],
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].scheduled, false);
  assert.equal(merged[0].sep, true);
  assert.equal(merged[0].statementUrl, 'u');
  assert.equal(merged[1].scheduled, true);
});

// ── 事件层按可见区间过滤 ──────────────────────────────────────────────

test('事件层按可见区间过滤，未召开的未来会议不被丢掉', () => {
  const evs = [
    { date: '2024-01-31', scheduled: false },
    { date: '2025-12-09', scheduled: false },
    { date: '2026-12-09', scheduled: false },
    { date: '2027-01-27', scheduled: true },
  ];
  const from = Date.parse('2025-01-01T00:00:00Z');
  const to = Date.parse('2027-06-01T00:00:00Z');
  const hit = filterEventsByRange(evs, from, to);
  assert.deepEqual(hit.map((e) => e.date), ['2025-12-09', '2026-12-09', '2027-01-27']);
  assert.equal(hit.filter((e) => e.scheduled).length, 1);

  // 边界包含端点：正好落在可见窗口末端的那一场必须进入列表
  const edge = filterEventsByRange(evs, Date.parse('2027-01-27T00:00:00Z'), Date.parse('2027-01-27T00:00:00Z'));
  assert.deepEqual(edge.map((e) => e.date), ['2027-01-27']);

  // 窗口内没有任何会议时返回空数组（前端显示「当前区间没有会议」）
  assert.equal(filterEventsByRange(evs, Date.parse('2024-02-01T00:00:00Z'), Date.parse('2024-12-31T00:00:00Z')).length, 0);
  assert.equal(DAY, 86400000);
});

test('事件文档统计与源码一致（future / count 由同一份列表算出）', () => {
  const doc = eventsDoc([
    { date: '2026-12-09', scheduled: false },
    { date: '2027-01-27', scheduled: true },
    { date: '2026-12-09', scheduled: false },
  ], '2026-01-01T00:00:00.000Z');
  assert.equal(doc.count, 2);
  assert.equal(doc.future, 1);
  assert.deepEqual(doc.events.map((e) => e.date), ['2026-12-09', '2027-01-27']);
});

// ── 点阵图 ────────────────────────────────────────────────────────────

test('点阵图中位数取整按 1/8pp，且允许落在半格上', () => {
  // 正好落在半格上时向上并入相邻格（中位数本身不按格取整，由 medianFromBins 保留半格）
  assert.equal(roundToEighth(3.0625), 3.125);
  assert.equal(roundToEighth(4.1), 4.125);
  assert.equal(roundToEighth(2.02), 2);
  assert.equal(roundToEighth(-0.01), 0);

  // 18 个点（偶数）：中间两数分别落在相邻两个 1/8 格 → 中位数落在半格上
  const bins = { '3': 9, '3.125': 9 };
  assert.equal(medianFromBins(bins), 3.0625);
  assert.equal(medianFromBins({ '3.125': 5, '3.25': 7, '3.375': 7 }), 3.25);
  assert.equal(medianFromBins({}), null);
});

test('点阵图中位数与官网 HTML 的一致性判定：差值 ≤ 半格（0.0625）', () => {
  const hz = (medians) => medians.map((m, i) => ({ key: `h${i}`, label: SEP_HORIZONS[i], median: m, n: 19, bins: {} }));
  // 官网 1 位小数 vs 点阵图 1/8 格
  assert.equal(dotsMedianMatches({ htmlMedians: [3.9, 3.4, 3.1, 3.0], horizons: hz([3.875, 3.375, 3.125, 3]) }), true);
  // 差一个整格（0.125）就不算一致
  assert.equal(dotsMedianMatches({ htmlMedians: [3.9, 3.4, 3.1, 3.0], horizons: hz([3.875, 3.375, 3.125, 2.875]) }), false);
  // 视野数不一致（官网少一列）判否，不能越界比较
  assert.equal(dotsMedianMatches({ htmlMedians: [3.9, 3.4], horizons: hz([3.875, 3.375, 3.125, 3]) }), false);
});

test('SEP HTML 中位数：跳过区间单元格与上一期 projection 行', () => {
  const html = `<table>
    <tr><td>Federal funds rate</td>
      <td class="data" headers="xa1">3.6–4.1</td>
      <td class="data" headers="xa2">3.9</td>
      <td class="data" headers="xa2">3.4</td>
      <td class="data" headers="xa2">3.1</td>
      <td class="data" headers="xa2">3.0</td>
    </tr>
    <tr><td>December projection</td>
      <td class="data" headers="xa2">4.9</td>
      <td class="data" headers="xa2">4.4</td>
    </tr>
  </table>`;
  assert.deepEqual(sepMediansFromHtml(html), [3.9, 3.4, 3.1, 3.0]);
  assert.equal(sepMediansFromHtml('<table></table>'), null);
});

test('点阵图文档：视野标签补齐、bins 原样保留', () => {
  const doc = dotsDoc([{
    date: '2026-12-09',
    horizons: [{ key: 'h0', n: 19, median: 3.0625, bins: { '3': 9, '3.125': 10 } }],
    htmlMedians: [3.1],
    medianError: 0.0375,
    matchesHtml: true,
  }], '2026-12-10T00:00:00.000Z');
  assert.equal(doc.precision, 0.125);
  assert.equal(doc.periods[0].horizons[0].label, SEP_HORIZONS[0]);
  assert.equal(doc.periods[0].horizons[0].median, 3.0625);
  assert.equal(doc.periods[0].matchesHtml, true);
});

// ── 前端接线（源码契约） ──────────────────────────────────────────────

test('fed-chart 交互与宏观图同一套语义：滚轮档位/锚点/160ms/拖动/双击', () => {
  const src = read('assets/fed-chart.js');
  assert.match(src, /const step = e\.ctrlKey \? 0\.08 : 0\.2/);
  assert.match(src, /const factor = 1 \+ \(e\.deltaY > 0 \? step : -step\)/);
  assert.match(src, /const anchor = Math\.max\(0, Math\.min\(1, \(e\.clientX - rect\.left - pad\.l\) \/ plotW\)\)/);
  assert.match(src, /const dur = 160/);
  assert.match(src, /1 - Math\.pow\(1 - k, 3\)/);
  assert.match(src, /closest\('\.kline-modal'\)/);
  assert.match(src, /addEventListener\('dblclick'/);
  assert.match(src, /\{ passive: false \}/);
  // 时间线性横轴：不能退回点序号
  assert.match(src, /const xOf = \(m\) => PAD\.l \+ \(\(m - from\) \/ Math\.max\(1, to - from\)\) \* plotW/);
});

test('fed-chart 绘制：三段分开 stroke（1954 断线）、虚线年度点、SEP 方块', () => {
  const src = read('assets/fed-chart.js');
  assert.match(src, /for \(const s of this\.dt\.segments \|\| \[\]\)/);
  assert.match(src, /ctx\.setLineDash\(s\.dashed \? \[4, 3\] : \[\]\)/);
  assert.match(src, /if \(s\.dashed\) \{/);
  assert.match(src, /if \(ev\.sep\) ctx\.fillRect\(x - 2\.5, y - 2\.5, 5, 5\)/);
  assert.match(src, /ctx\.setLineDash\(ev\.scheduled \? \[2, 4\] : \[3, 3\]\)/);
  // 目标区间：有宽度才画带，否则画单值阶梯线
  assert.match(src, /if \(s\.to > s\.from\) \{/);
  assert.match(src, /ctx\.globalAlpha = 0\.13/);
});

test('页面接线：卡片 → 抽屉、事件列表按可见区间过滤、hover 双向高亮', () => {
  const html = read('index.html');
  assert.match(html, /id="fedList"/);
  assert.match(html, /id="fedModal"/);
  assert.match(html, /id="fdCanvas"/);
  assert.match(html, /src="assets\/fed-chart\.js\?v=/);

  const app = read('assets/app.js');
  assert.match(app, /new window\.FedChart\(box, \{/);
  assert.match(app, /onEventHover: \(ev\) => fedHighlightRow\(ev \? ev\.date : ''\)/);
  assert.match(app, /const \{ from, to \} = fdChart\.visibleRange\(\);/);
  assert.match(app, /fdChart\.highlightDate\(row\.dataset\.date\)/);
  assert.match(app, /fdChart\.panBy\(-15\)/);
  assert.match(app, /fdChart\.zoomBy\(1 \/ 1\.2, 0\.5\)/);
  // 3.9.5：切到宏观页时列表照旧渲染一遍，详情（#view-macro/fed）由 URL 决定是否叠上去
  assert.match(app, /if \(v === 'macro'\) \{[\s\S]{0,120}renderMacroList\(\); renderFedList\(\);/);
  // 不改宏观图：fed 图表逻辑必须落在独立文件里
  assert.ok(!read('assets/macro-chart.js').includes('FedChart'));
});

test('缓存串必须换：app.js 内容变了而 ?v= 停在上一次发布值，老用户会永远停在「载入中」', () => {
  const html = read('index.html');
  const verOf = (file) => {
    const m = html.match(new RegExp(`assets/${file.replace('.', '\\.')}\\?v=([0-9a-z]+)`));
    return m ? m[1] : null;
  };
  const appV = verOf('app.js');
  const cssV = verOf('style.css');
  const fedV = verOf('fed-chart.js');
  const histV = verOf('search-history.js');
  assert.ok(appV, 'index.html 必须给 app.js 带 ?v= 缓存串');
  assert.ok(cssV, 'index.html 必须给 style.css 带 ?v= 缓存串');
  assert.ok(fedV, 'index.html 必须给 fed-chart.js 带 ?v= 缓存串');
  assert.ok(histV, 'index.html 必须给 search-history.js 带 ?v= 缓存串');
  assert.equal(appV, cssV, '同一次发布的资源应共用同一个缓存串');
  assert.equal(appV, fedV);
  assert.equal(appV, histV, 'search-history.js 与 app.js 分叉时，老用户会拿到旧 app.js + 新脚本的混合组合');
  // 3.9.0 发布时 app.js 用的是 20261212b 且不含 fed 代码；3.8.0 沿用同一串，
  // 结果老用户拿到缓存里的旧 app.js（没有 renderFedList），#fedList 骨架永远不被替换。
  assert.ok(appV > '20261212b', `app.js?v=${appV} 必须晚于已发布的 20261212b`);
  // 所有本地脚本/样式都必须带版本串（防止手滑新增资源时漏掉）
  const bare = [...html.matchAll(/(?:src|href)="assets\/[\w.-]+\.(?:js|css)(?!\?v=)[^"]*"/g)].map((m) => m[0]);
  assert.deepEqual(bare, [], `以下资源缺少 ?v= 缓存串：${bare.join(' , ')}`);
});

test('图表脚本缺失时 renderFedList 必须给出可读错误，不能把骨架留在页面上', () => {
  const app = read('assets/app.js');
  const body = app.slice(app.indexOf('async function renderFedList'));
  const head = body.slice(0, body.indexOf('try {'));
  assert.match(head, /if \(!window\.FedChart\) \{/, '缺少 FedChart 分支');
  assert.match(head, /图表脚本未加载/, '该分支必须写入可读错误文案');
  assert.ok(!/if \(!box \|\| !window\.FedChart\) return;/.test(app), '不允许退回静默 return 的旧写法');
});

test('宏观页频次说明覆盖四类节奏，且不再沿用「每交易日 16:30」的旧句', () => {
  const html = read('index.html');
  // 3.15.1：说明拆成两行 span（专题 + 频次），提取时去掉标签再断言关键词
  const m = html.match(/<p class="macro-sub">([\s\S]*?)<\/p>/);
  assert.ok(m, '缺少宏观页频次说明');
  const line = m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(!line.includes('每交易日 16:30'), '旧句把联邦基金利率排除在外，必须按频次重写');
  for (const kw of ['两融余额', '社融', '联邦基金利率', 'EFFR', 'FOMC', '点阵图']) {
    assert.ok(line.includes(kw), `说明缺少「${kw}」`);
  }
  assert.match(line, /23:17/, '联邦基金利率的抓取时点要写清（fed.yml 每日 15:17 UTC = 23:17 北京时间）');
  // README 中英双版同步（doc 标记不动，只改标记外的说明）
  assert.match(read('README.md'), /\| 宏观 \|.*联邦基金利率.*\|/);
  assert.match(read('README.en.md'), /\| Macro \|.*fed funds.*\|/i);
  // 数字本身由 doc-numbers 校验，这里只要求标记还在（别把具体数字写死在断言里）
  assert.match(read('README.md'), /<!--doc:macroIndicators-->\d+<!--\/doc:macroIndicators-->/);
});

// ── 产物一致性（数据存在才断言，允许仓库尚未生成） ─────────────────────

test('data/fed/rates.json：三段齐全、断点两条、区间起点不早于 2008', (t) => {
  if (!exists('data/fed/rates.json')) { t.skip('尚未生成 data/fed/rates.json'); return; }
  const doc = readJson('data/fed/rates.json');
  assert.equal(doc.segments.length, 3);
  const seg = Object.fromEntries(doc.segments.map((s) => [s.id, s]));
  assert.ok(seg.discount.count >= 10);
  assert.ok(seg.discount.to <= BREAK_GAP_DATE);
  assert.ok(seg.h15.count >= 2000);
  assert.ok(seg.h15.from >= BREAK_GAP_DATE && seg.h15.from <= '1954-07-31');
  assert.ok(seg.effr.count >= 3000);
  assert.ok(seg.effr.from <= BREAK_DENSITY_DATE);
  assert.equal(doc.breaks.length, 2);
  assert.equal(doc.breaks[0].closed, false);
  assert.ok(doc.bandFrom >= '2008-01-01', `bandFrom=${doc.bandFrom}`);
  assert.ok(doc.target.every((s) => s.to >= s.from));
});

test('data/fed/events.json 与 dots.json 的统计自洽', (t) => {
  if (!exists('data/fed/events.json')) { t.skip('尚未生成 data/fed/events.json'); return; }
  const ev = readJson('data/fed/events.json');
  assert.ok(ev.events.length >= 100);
  assert.equal(ev.count, ev.events.length);
  assert.equal(ev.future, ev.events.filter((e) => e.scheduled).length);
  const dates = ev.events.map((e) => e.date);
  assert.deepEqual(dates, [...dates].sort());
  assert.equal(new Set(dates).size, dates.length, '事件日期必须唯一');

  if (!exists('data/fed/dots.json')) return;
  const dots = readJson('data/fed/dots.json');
  assert.ok(dots.periods.length >= 1 && dots.periods.length <= 8, '试点上限 8 期');
  for (const p of dots.periods) {
    assert.match(p.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(p.horizons.length >= 4 && p.horizons.length <= 5);
    for (const hz of p.horizons) {
      assert.ok(hz.n >= 12, `${p.date} ${hz.label} 参与者 ${hz.n}`);
      assert.equal(Math.abs(hz.median * 8 - Math.round(hz.median * 8)) < 1e-6 || Math.abs(hz.median * 16 - Math.round(hz.median * 16)) < 1e-6, true);
    }
    if (p.matchesHtml !== null) assert.equal(p.matchesHtml, true, `${p.date} 与官网中位数不一致`);
  }
});

// ── 弹窗几何契约（3.9.3） ────────────────────────────────────────────────
// 触发缺陷的视口：1600×900 / 1440×900 / 1366×768 / 1280×800 / 1024×768。
// 这些尺寸既不走 ≤640px 的底部抽屉断点，也不走 max-height:560px 的矮窗口断点，
// 于是 .km-box 只有 max-height、没有 overflow ⇒ 内容按自然高度画到卡片圆角之外、
// 直接压在遮罩上（看着像被遮罩压暗），紧贴的页脚「仓库提 issue」被夹在这片溢出区里。
// 真实视口矩阵由 CDP 脚本取证，这里锁住让那五个尺寸坏掉的 CSS 前提。

test('弹窗卡片自己被 max-height 截断时必须自己滚（.km-box 基础规则就要有 overflow）', () => {
  const css = read('assets/style.css');
  const box = css.match(/^\.km-box \{[\s\S]*?\n\}/m);
  assert.ok(box, '缺少 .km-box 基础规则');
  assert.match(box[0], /max-height:\s*92vh/);
  assert.match(box[0], /overflow-y:\s*auto/,
    '.km-box 只有 max-height 没有 overflow 时，内容会画到卡片外（3.9.3 的根因）');
  assert.match(box[0], /display:\s*flex; flex-direction:\s*column/);
  // 兜底不能只靠断点：≤640px 与 ≤560px 高两条断点里的 overflow 只是补丁
  const mediaPatches = css.match(/\.km-box[^{]*\{[^}]*overflow-y:\s*auto[^}]*\}/g) || [];
  assert.ok(mediaPatches.length >= 1);
});

test('会议列表不再自带内滚：滚动容器只留卡片一个', () => {
  const css = read('assets/style.css');
  const list = css.match(/^\.fe-list \{[\s\S]*?\n\}/m);
  assert.ok(list, '缺少 .fe-list 规则');
  assert.ok(!/max-height/.test(list[0]), '.fe-list 限高 + 内滚会让「滚到底」变成两段动作');
  assert.ok(!/overflow/.test(list[0]), '.fe-list 不再做第二层滚动容器');
  assert.match(list[0], /display:\s*grid/, '列表本身仍是网格布局');
});

test('弹窗自带脚注：免责声明与 issue 入口在卡片内部、在口径说明之后', () => {
  const html = read('index.html');
  const start = html.indexOf('id="fedModal"');
  const end = html.indexOf('<!-- ============ 站内阅读器');
  assert.ok(start > 0 && end > start, '未找到联邦基金弹窗块');
  const modal = html.slice(start, end);
  assert.match(modal, /class="km-foot" id="fedFoot"/);
  assert.match(modal, /仓库提 issue/);
  assert.ok(modal.indexOf('id="fdNote"') < modal.indexOf('id="fedFoot"'),
    '脚注必须排在口径说明之后，才算卡片底部那一行');
  // 脚注是静态 HTML：脚本失败时也在，且不会被 openFed 的 textContent 覆盖
  const app = read('assets/app.js');
  assert.ok(!app.includes("$('#fedFoot')"), 'openFed 不得覆写脚注（那是静态免责声明）');
  const css = read('assets/style.css');
  const foot = css.match(/^\.km-foot \{[\s\S]*?\n\}/m);
  assert.ok(foot, '缺少 .km-foot 样式');
  assert.match(foot[0], /border-top/, '脚注与正文之间要有分隔线');
  assert.match(foot[0], /font-size:\s*\.74rem/);
});

test('遮罩铺满视口且高于页脚：页脚不得自带定位或层级', () => {
  const css = read('assets/style.css');
  const modal = css.match(/^\.kline-modal \{[\s\S]*?\n\}/m);
  assert.ok(modal, '缺少 .kline-modal 规则');
  assert.match(modal[0], /position:\s*fixed/);
  assert.match(modal[0], /inset:\s*0/, '遮罩必须铺满整个视口');
  assert.match(modal[0], /z-index:\s*200/);
  const ft = css.match(/^\.ft \{[\s\S]*?\n\}/m);
  assert.ok(ft, '缺少 .ft 规则');
  assert.ok(!/z-index/.test(ft[0]), '页脚一旦有 z-index 就会浮到遮罩之上');
  assert.ok(!/position:\s*(fixed|sticky|absolute)/.test(ft[0]), '页脚不得脱离文档流');
  // 打开时锁住背景滚动
  assert.match(css, /body\.kline-open \{ overflow: hidden; \}/);
});

// ── 会议列表排版（3.9.6） ────────────────────────────────────────────────
// 缺陷形态：已确定但尚未召开的会议，每行都在利率右侧写「未召开」。那一格宽度随文字
// 变化（空串 / SEP / 未召开 三种宽度），把左边的「目标利率」一列推得参差不齐。
// 修法：未召开的场次收进下方独立一组、整组只标一次「未召开」；第三格改成固定宽占位。

// 断言前先去注释：修法本身要在源码里解释，注释里的「未召开」不算逐行输出。
const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

test('会议行不再逐行写「未召开」，第三格是固定宽占位', () => {
  const app = read('assets/app.js');
  const src = stripComments(app.match(/function fedEventRow\(ev\) \{[\s\S]*?\n  \}/)?.[0] || '');
  assert.ok(src, '未找到 fedEventRow');
  assert.ok(!src.includes('未召开'), '会议行里不得再逐行标「未召开」（3.9.6 的排版根因）');
  // 三格结构固定：日期 / 目标利率 / 保留位，三者都无条件追加，行与行才能对齐
  assert.match(src, /el\('span', 'fe-d'/);
  assert.match(src, /el\('span', 'fe-t'/);
  assert.match(src, /el\('span', 'fe-s'/);
  assert.match(src, /ev\.sep \? 'SEP' : ''/, 'SEP 之外必须是空串占位，不能再写「未召开」');
});

test('未召开的场次收进下方一组，整组只标一次「未召开」', () => {
  const app = read('assets/app.js');
  const body = stripComments(app.match(/function renderFedEvents\(\) \{[\s\S]*?\n  \}/)?.[0] || '');
  assert.ok(body, '未找到 renderFedEvents');
  assert.match(body, /list\.filter\(\(e\) => !e\.scheduled\)/, '历史场次单独一组');
  assert.match(body, /list\.filter\(\(e\) => e\.scheduled\)/, '未召开场次单独一组');
  assert.match(body, /el\('div', 'fe-grp'\)/, '未召开的一组要有自己的容器');
  assert.match(body, /el\('div', 'fe-sub'/, '组标题只出现一次');
  // 「未召开」在这个函数里只允许出现一次（组标题），不再逐行输出
  assert.equal(body.split('未召开').length - 1, 1, 'renderFedEvents 里「未召开」只能出现一次');
  // 组标题必须排在历史列表之后
  assert.ok(body.indexOf("'fe-list'") < body.indexOf("'fe-sub'"), '未召开一组必须落在下方');
  // 组内列表复用 .fe-list —— 不得引入第二个滚动容器
  assert.match(body, /'fe-list fe-list-future'/);
  assert.ok(!/overflow|maxHeight/.test(body), '列表渲染不得自带滚动');
});

test('第三格固定宽度、组标题有分隔线（两列对齐的样式前提）', () => {
  const css = read('assets/style.css');
  const s = css.match(/^\.fed-ev \.fe-s \{[\s\S]*?\n\}/m);
  assert.ok(s, '缺少 .fed-ev .fe-s 规则');
  assert.match(s[0], /flex:\s*0 0 [\d.]+em/, '第三格必须固定宽度，否则「SEP / 空」会把利率列推歪');
  assert.match(s[0], /text-align:\s*right/);
  assert.match(s[0], /white-space:\s*nowrap/);
  const sub = css.match(/^\.fe-sub \{[\s\S]*?\n\}/m);
  assert.ok(sub, '缺少 .fe-sub 组标题样式');
  assert.match(sub[0], /border-top/, '未召开一组要与历史行有视觉分隔');
});

// ── 会议悬停卡片可点（3.9.7） ─────────────────────────────────────────────
// 缺陷形态：卡片 pointer-events: none，且画布的 mouseleave 立刻收起卡片。
// 指针从会议标记斜着移向卡片时先离开画布，卡片当场消失，声明/SEP 链接永远点不上。

test('悬停卡片自己接收指针：不再是 pointer-events: none', () => {
  const css = stripComments(read('assets/style.css'));
  const tip = css.match(/^\.fed-tip \{[\s\S]*?\n\}/m);
  assert.ok(tip, '缺少 .fed-tip 规则');
  assert.match(tip[0], /pointer-events:\s*auto/, '卡片不可点，声明链接就永远点不上');
  assert.ok(!/pointer-events:\s*none/.test(tip[0]));
  // 固定态要有可见区别，否则用户不知道自己点住了
  assert.match(css, /\.fed-tip\.pinned \{[^}]*border-color/);
});

test('关闭走 150ms 延迟：离开画布不再当场收卡片', () => {
  const js = read('assets/fed-chart.js');
  const leave = js.match(/this\.canvas\.addEventListener\('mouseleave',[\s\S]*?\n      \}\);/);
  assert.ok(leave, '未找到画布的 mouseleave 绑定');
  assert.ok(!/\.hidden\s*=\s*true/.test(leave[0]), 'mouseleave 里还直接藏卡片，指针去点链接的瞬间就没了');
  assert.match(js, /_hideTipSoon\(\)/);
  assert.match(js, /setTimeout\(\(\) => \{[\s\S]{0,420}\}, 150\)/, '关闭延迟应为 150ms');
  // 指针进卡片 / 重新进画布都要取消这次延迟关闭
  assert.match(js, /_tip\.addEventListener\('mouseenter', \(\) => this\._cancelHide\(\)\)/);
  assert.match(js, /canvas\.addEventListener\('mouseenter', \(\) => this\._cancelHide\(\)\)/);
});

test('未固定时换会议即切换；点卡片正文固定，再点取消', () => {
  const js = read('assets/fed-chart.js');
  assert.match(js, /this\._pin = null;/, '缺少固定状态');
  const move = js.match(/_onMove\(e\) \{[\s\S]*?\n    \}/);
  assert.ok(move, '未找到 _onMove');
  assert.match(move[0], /if \(this\._pin\) return;/, '固定后指针移动不该改写卡片');
  assert.match(js, /_togglePin\(\)/, '缺少固定/取消固定的入口');
  assert.match(js, /_tip\.addEventListener\('click',[\s\S]{0,200}closest\('a'\)/, '卡片里的链接必须照常打开，不能被固定逻辑吃掉');
  // 固定状态要能被清掉：换区间与关弹窗
  assert.match(js, /this\.unpin\(\);\n      const full/, '换区间时清掉固定');
  assert.match(read('assets/app.js'), /fdChart\.unpin\(\)/, '关详情时清掉固定');
});

// ── 悬停卡片只有一套渲染（3.9.7 追查） ─────────────────────────────────────
// 线上看到「长卡片 / 短卡片」并存，先怀疑是两条渲染分支（短卡片那套没跟上
// pointer-events / 延迟关闭 / 固定态）。实测结论是**同一条**渲染路径：
// 2025-12-10 与 2023-11-01 走的是同一个 _showTip，差异只在中位数块由
// `if (period)` 决定是否追加（dots.json 只有 2025-03 起的 8 期）。
// 这条用例把「只能有一套卡片」钉住：谁再复制一份简化渲染，测试就红。

test('会议卡片只有一套渲染：中位数块是「有数据才追加」，不是第二条分支', () => {
  const js = read('assets/fed-chart.js');
  // 卡片内容的唯一出口
  assert.equal((js.match(/tip\.innerHTML\s*=/g) || []).length, 1, '卡片内容只允许在 _showTip 里写一次');
  assert.equal((js.match(/className = 'fed-tip'/g) || []).length, 1, '只允许有一个悬停卡片容器');
  const fn = js.match(/_showTip\(rect, g\) \{[\s\S]*?\n    \}/);
  assert.ok(fn, '未找到 _showTip');
  const body = fn[0];
  // 会议分支、无点阵图分支共用同一份 rows，只是条件追加
  assert.match(body, /const period = this\.dotsByDate\.get\(ev\.date\);/);
  assert.match(body, /if \(period\) \{[\s\S]{0,120}<div class="ft-dots">/, '中位数块必须挂在同一条 if 上');
  assert.match(body, /tip\.hidden = false;/, '两种卡片都由同一处打开');
  // ft-k 一共四处：会议分支两处（目标区间 / 点阵图 SEP）+ 纯数值分支两处
  assert.equal((js.match(/class="ft-k"/g) || []).length, 4, '多出第五处 ft-k 说明有人另起了一套卡片');
});

test('sep:true 但无明细时显式写「本次点阵图中位数未收录」，且与「这场无点阵图」区分开', () => {
  const js = read('assets/fed-chart.js');
  const fn = js.match(/_showTip\(rect, g\) \{[\s\S]*?\n    \}/);
  assert.ok(fn, '未找到 _showTip');
  const body = stripComments(fn[0]);
  // 条件必须是「有 SEP 标记 && 没有明细」，不能对 sep:false 的会议也写未收录 ——
  // 那会把「这场没有点阵图」误说成「我们没收到数据」。
  assert.match(body, /else if \(ev\.sep && !period\)/, '缺少 sep:true && !period 的补一句分支');
  assert.match(body, /本次点阵图中位数未收录/, '文案必须明确是「未收录」而不是「无点阵图」');
  assert.match(body, /ft-na/, '未收录说明要有独立样式类');
  // 仍然只有一个 innerHTML 出口、一个 .ft-dots 容器
  assert.equal((js.match(/tip\.innerHTML\s*=/g) || []).length, 1);
  assert.equal((js.match(/class="ft-dots"/g) || []).length, 1);
  // 数据前提真的存在：否则这条分支永远不会被触发，测试就是空转
  const ev = JSON.parse(read('data/fed/events.json')).events || [];
  const dots = new Set((JSON.parse(read('data/fed/dots.json')).periods || []).map((p) => p.date));
  const missing = ev.filter((e) => e.sep && !dots.has(e.date));
  assert.ok(missing.length > 0, '当前数据里应有 sep:true 但无明细的场次，否则该提示没有意义');
});

// ── 「标记 → 卡片」整段都算整体（3.9.9） ──────────────────────────────────
// 真机缺陷：卡片能点是指针直接落在卡片上时才成立。指针从标记出发、按 10–20px 步进
// 移向卡片时，中间那几帧仍落在画布上且离标记 >7px，旧 _onMove 当场把 hover 判成空、
// 卡片内容被换成纯数值提示，于是链接永远点不到。
// 这里直接 require 浏览器同一份几何判据（assets/fed-chart.js 的 inHoverBridge），
// 把「指针经过画布空白区不应关闭卡片」写成可执行断言，而不是静态断言。

test('指针经过画布空白区不应关闭卡片：标记到卡片之间每一步都仍属同一整体', () => {
  const { inHoverBridge, KEEP_PAD } = require('../assets/fed-chart.js');
  // 真实几何：标记在 x=200，卡片贴右 14px（left=214，right=404，top=44，bottom=114）
  const box = { ex: 200, left: 214, right: 404, top: 44, bottom: 114 };

  // 1) 水平 10px 步进：标记 → 空白区 → 卡片左边缘，每一步都不能掉出去
  const walked = [];
  for (let x = 200; x <= 300; x += 10) walked.push({ x, y: 50 });
  assert.deepEqual(walked.filter((p) => !inHoverBridge(p, box)), [],
    '标记到卡片之间的空白区被判成离开，卡片会在指到链接之前就没了');

  // 2) 斜着走（朝卡片左上角）同样不能掉出去 —— 真实指针几乎不会走直线
  const diag = [];
  for (let i = 0; i <= 8; i++) diag.push({ x: 200 + i * 2.5, y: 50 + i * 8 });
  assert.deepEqual(diag.filter((p) => !inHoverBridge(p, box)), [], '斜向路径掉出了整体');

  // 3) 真正离开整体必须判成离开，否则卡片再也关不掉
  assert.equal(inHoverBridge({ x: 600, y: 50 }, box), false);
  assert.equal(inHoverBridge({ x: 100, y: 300 }, box), false);
  assert.equal(inHoverBridge({ x: 200, y: 300 }, box), true, '标记所在那一列仍算在整体内');
  assert.ok(KEEP_PAD >= 6, '容差太小会让 10px 步进的指针掉缝里');

  // 4) 卡片贴在标记左侧（右边缘翻转）时，走廊方向要跟着翻
  const flipped = { ex: 200, left: 20, right: 194, top: 44, bottom: 114 };
  assert.equal(inHoverBridge({ x: 150, y: 60 }, flipped), true);
  assert.equal(inHoverBridge({ x: 30, y: 60 }, flipped), true, '已经走到卡片背后仍在整体内');

  // 5) 接线：_onMove 必须先用这个判据短路，再去改写 hover / 重画卡片
  const js = read('assets/fed-chart.js');
  const move = js.match(/_onMove\(e\) \{[\s\S]*?\n    \}/)[0];
  const shortCircuit = move.indexOf('_inKeepZone(e.clientX, e.clientY)');
  const overwrite = move.indexOf('this.hover = {');
  assert.ok(shortCircuit > 0, '_onMove 没有接入 _inKeepZone');
  assert.ok(shortCircuit < overwrite, '必须先判「还在整体里」再改写 hover，否则卡片已经先被换掉了');
});

// 卡片位置与「标记所在那一列」都是按当前视窗算出来的。视窗一变，同一屏 x 上已经是
// 另一场会议的标记；如果还拿旧的 eventX 判「仍在整体里」，卡片会一直停在上一次的会议上，
// 指针怎么移都不更新（实测：把视窗切到相邻一场后，整段 21 场都显示同一个旧日期）。
// 这条直接调真实实现，用假 DOM 喂几何，不靠读源码字符串。
test('视窗一动就不算「还在整体里」：否则卡片会停在上一次那场会议上不更新', () => {
  const { FedChart } = require('../assets/fed-chart.js');
  const card = { left: 214, right: 404, top: 44, bottom: 114 };
  const chart = {
    hover: { eventX: 200, event: { date: '2025-03-19' }, t1: 1800000000000, span: 94608000000 },
    t1: 1800000000000,
    span: 94608000000,
    canvas: { getBoundingClientRect: () => ({ left: 0, top: 0 }) },
    _tip: { hidden: false, getBoundingClientRect: () => card },
  };
  const inZone = (x, y) => FedChart.prototype._inKeepZone.call(chart, x, y);

  // 同一视窗：标记列、标记→卡片的空白区都算「还在整体里」（链接才点得到）
  assert.equal(inZone(205, 50), true);
  assert.equal(inZone(240, 60), true);

  // 视窗平移后，指针屏幕位置不变 —— 但下面那个标记已经不是这场会议了
  chart.t1 += 49 * 86400000;
  assert.equal(inZone(205, 50), false, '视窗变了还判「仍在整体里」，卡片会冻结在上一场');
  assert.equal(inZone(240, 60), false, '视窗变了，旧卡片围出的走廊也必须作废');

  // 视窗没变但缩放变了，同样作废
  chart.t1 = 1800000000000;
  chart.span /= 2;
  assert.equal(inZone(205, 50), false, '缩放后标记 x 也变了，不能沿用旧坐标');

  // 卡片关着 / 没有命中会议时，一律不算
  chart.span = 94608000000;
  chart._tip.hidden = true;
  assert.equal(inZone(205, 50), false);
});

test('视窗一变就把悬停坐标判过期：_onMove 必须把 t1/span 记进 hover', () => {
  const js = read('assets/fed-chart.js');
  const block = js.match(/this\.hover = \{[\s\S]*?\};/)[0];
  assert.match(block, /t1: this\.t1/, 'hover 里没有记 t1，就无法判断坐标是不是上一视窗的');
  assert.match(block, /span: this\.span/, 'hover 里没有记 span');
});

// 容器宽度变了（会议列表增减行数 → 滚动条出现/消失）时，画布位图必须跟着重绘。
// 否则「画出来的标记」与「命中判定用的几何」不是同一套像素：看着点的是这场，
// 卡片是旁边那场（实测 2012-01-25 / 2012-08-01 两场，位图 928px vs 容器 943px）。
test('容器宽度变化后画布必须重绘（标记位置与命中判定同源）', () => {
  const js = read('assets/fed-chart.js');
  assert.match(js, /new ResizeObserver\(\(\) => this\.render\(\)\)/, '没有监听容器尺寸，容器变宽后画布会停在旧尺寸');
  assert.match(js, /this\._ro\.observe\(this\.root\)/, 'ResizeObserver 没有观察图表根节点');
  // 画布尺寸只由 render 一处决定：几何与位图必须用同一个 width
  assert.equal((js.match(/canvas\.width = Math\.round\(w \* dpr\)/g) || []).length, 1);
  assert.match(js, /const w = Math\.max\(1, this\.root\.clientWidth\)/);
});

