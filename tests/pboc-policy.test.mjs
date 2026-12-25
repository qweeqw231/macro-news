// 3.18.0：人行政策利率与存款准备金率（data/pboc/）纯函数 + 产物 + 页面接线测试。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

import {
  PBOC_BREAK_DATE, OMO_OVERNIGHT_RATE, OMO_7D_CHANGES, OMO_REGIME_EVENT,
  parseWeightedAvg, buildRrrData, buildLprData, buildOmoData, buildPbocBundle,
  validatePbocBundle, parsePbocList, parsePbocOperations, LATEST_OVERNIGHT,
} from '../src/pboc-policy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const readJson = (p) => JSON.parse(read(p));

// ── RRR 解析 ──────────────────────────────────────────────────────────

test('RRR：双向方向、分档、定向（大型不变）、加权平均注释、双次实施不撞 id', () => {
  assert.equal(parseWeightedAvg('本次下调后，金融机构加权平均存款准备金率约为7.0%。'), 7.0);
  assert.equal(parseWeightedAvg('未披露该指标'), null);

  const rows = [
    {
      REPORT_DATE: '2007-01-05 00:00:00', TRADE_DATE_NEW: '2007-01-15 00:00:00',
      INTEREST_RATE_BB: 9, INTEREST_RATE_BA: 9.5, CHANGE_RATE_B: 0.5,
      INTEREST_RATE_SB: 9, INTEREST_RATE_SA: 9.5, CHANGE_RATE_S: 0.5,
      REMARK: '中国人民银行决定上调金融机构存款准备金率0.5个百分点。',
    },
    {
      REPORT_DATE: '2008-09-15 00:00:00', TRADE_DATE_NEW: '2008-09-25 00:00:00',
      INTEREST_RATE_BB: 17.5, INTEREST_RATE_BA: 17.5, CHANGE_RATE_B: 0,
      INTEREST_RATE_SB: 17.5, INTEREST_RATE_SA: 16.5, CHANGE_RATE_S: -1,
      REMARK: '大型银行暂不下调，其他机构下调1个百分点。',
    },
    {
      REPORT_DATE: '2024-09-27 00:00:00', TRADE_DATE_NEW: '2024-09-27 00:00:00',
      INTEREST_RATE_BB: 9.5, INTEREST_RATE_BA: 9, CHANGE_RATE_B: -0.5,
      INTEREST_RATE_SB: 6.5, INTEREST_RATE_SA: 6, CHANGE_RATE_S: -0.5,
      REMARK: '自2024年9月27日起，下调金融机构存款准备金率0.5个百分点。本次下调后，金融机构加权平均存款准备金率约为6.6%。',
    },
    {
      REPORT_DATE: '2020-04-03 00:00:00', TRADE_DATE_NEW: '2020-04-15 00:00:00',
      INTEREST_RATE_BB: 12.5, INTEREST_RATE_BA: 12.5, CHANGE_RATE_B: 0,
      INTEREST_RATE_SB: 10.5, INTEREST_RATE_SA: 10, CHANGE_RATE_S: -0.5,
      REMARK: '定向下调存款准备金率，分两次实施。',
    },
    {
      REPORT_DATE: '2020-04-03 00:00:00', TRADE_DATE_NEW: '2020-05-15 00:00:00',
      INTEREST_RATE_BB: 12.5, INTEREST_RATE_BA: 12.5, CHANGE_RATE_B: 0,
      INTEREST_RATE_SB: 10, INTEREST_RATE_SA: 9.5, CHANGE_RATE_S: -0.5,
      REMARK: '定向下调存款准备金率，分两次实施。',
    },
  ];
  const d = buildRrrData(rows);
  assert.equal(d.events.length, 5);
  assert.equal(new Set(d.events.map((e) => e.id)).size, 5, '同公告日、不同生效日必须各自唯一 id');

  const hike = d.events.find((e) => e.id === 'rrr-2007-01-15');
  assert.equal(hike.direction, 'hike');
  assert.equal(hike.scope, 'broad');
  assert.equal(hike.delta, 0.5);
  assert.equal(hike.from, 9);
  assert.equal(hike.to, 9.5);
  assert.equal(hike.announceDate, '2007-01-05');
  assert.equal(hike.effectiveDate, '2007-01-15');
  assert.equal(hike.tiers.large.delta, 0.5);
  assert.match(hike.pbocUrl, /^https:\/\/www\.pbc\.gov\.cn\//);
  assert.ok(hike.sourceUrl);

  const targeted = d.events.find((e) => e.id === 'rrr-2008-09-25');
  assert.equal(targeted.direction, 'cut');
  assert.equal(targeted.scope, 'targeted');
  assert.equal(targeted.delta, -1);
  assert.equal(targeted.tiers.large.delta, 0);
  assert.equal(targeted.tiers.small.delta, -1);

  const cut = d.events.find((e) => e.id === 'rrr-2024-09-27');
  assert.equal(cut.weightedAvgAfter, 6.6);
  assert.equal(cut.direction, 'cut');
  assert.equal(cut.delta, -0.5);

  // 大型只取有变化的 2 条（2007 升、2024 降）；中小型 5 条
  const large = d.series.find((s) => s.id === 'rrr_large');
  const small = d.series.find((s) => s.id === 'rrr_small');
  assert.deepEqual(large.steps.map((p) => p.t), ['2007-01-15', '2024-09-27']);
  assert.deepEqual(small.steps.map((p) => p.t),
    ['2007-01-15', '2008-09-25', '2020-04-15', '2020-05-15', '2024-09-27']);
});

// ── LPR 解析 ──────────────────────────────────────────────────────────

test('LPR：过滤 2019-08-20 前旧口径，只对发生变化的期限出事件', () => {
  const rows = [
    { TRADE_DATE: '2019-08-01 00:00:00', LPR1Y: 4.31, LPR5Y: null },  // 旧 LPR，必须丢弃
    { TRADE_DATE: '2019-08-20 00:00:00', LPR1Y: 4.25, LPR5Y: 4.85 },  // 新机制首期
    { TRADE_DATE: '2019-09-20 00:00:00', LPR1Y: 4.20, LPR5Y: 4.85 },  // 仅 1Y 变
    { TRADE_DATE: '2022-05-20 00:00:00', LPR1Y: 3.70, LPR5Y: 4.45 },  // 仅 5Y 变
  ];
  const d = buildLprData(rows);
  const s1 = d.series.find((s) => s.id === 'lpr_1y');
  const s5 = d.series.find((s) => s.id === 'lpr_5y');
  assert.equal(s1.from, '2019-08-20');
  assert.equal(s5.from, '2019-08-20');
  assert.deepEqual(s1.steps.map((p) => p.t), ['2019-08-20', '2019-09-20', '2022-05-20']);
  assert.equal(s5.steps.length, 2);
  assert.equal(d.events.filter((e) => e.instrument === 'lpr_1y').length, 2);
  assert.equal(d.events.filter((e) => e.instrument === 'lpr_5y').length, 1);
  const ev5 = d.events.find((e) => e.instrument === 'lpr_5y');
  assert.equal(ev5.tenor, '5Y');
  assert.equal(ev5.from, 4.85);
  assert.equal(ev5.to, 4.45);
  assert.equal(ev5.delta, -0.4);
  assert.equal(ev5.direction, 'cut');
  assert.match(ev5.sourceUrl, /^https:\/\//);
  assert.match(ev5.pbocUrl, /^https:\/\/www\.pbc\.gov\.cn\//);
});

// ── OMO 手工步进表 ─────────────────────────────────────────────────────

test('OMO 7 天手工步进表：10~20 条、双向、from/to 连续、逐条带人行链接', () => {
  assert.ok(OMO_7D_CHANGES.length >= 10 && OMO_7D_CHANGES.length <= 20,
    `手工表条数 ${OMO_7D_CHANGES.length} 超出 10~20`);
  assert.equal(OMO_7D_CHANGES[0].effectiveDate, '2015-10-27');
  const dirs = new Set(OMO_7D_CHANGES.map((x) => Math.sign(x.to - x.from)));
  assert.ok(dirs.has(1) && dirs.has(-1), '必须同时能表达上调与下调');
  for (let i = 0; i < OMO_7D_CHANGES.length; i++) {
    const c = OMO_7D_CHANGES[i];
    assert.match(c.announceDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(c.effectiveDate, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(c.effectiveDate >= c.announceDate, `${c.effectiveDate} 早于公告日`);
    assert.match(c.sourceUrl, /^https:\/\/www\.pbc\.gov\.cn\//, `${c.effectiveDate} 缺人行链接`);
    if (i > 0) {
      assert.equal(c.from, OMO_7D_CHANGES[i - 1].to, `${c.effectiveDate} 与上一段不连续`);
      assert.ok(c.effectiveDate > OMO_7D_CHANGES[i - 1].effectiveDate);
    }
  }
  const last = OMO_7D_CHANGES[OMO_7D_CHANGES.length - 1];
  assert.equal(last.effectiveDate, '2025-05-08');
  assert.equal(last.announceDate, '2025-05-07');
  assert.equal(last.to, 1.4);
  assert.match(OMO_REGIME_EVENT.sourceUrl, /^https:\/\/www\.pbc\.gov\.cn\//);
});

test('OMO 步进：7 天止于 2026-11-01、隔夜从 2026-11-02 起 1.25%，断点不连', () => {
  const d = buildOmoData({ t: '2026-12-18', v: 1.25, sourceUrl: LATEST_OVERNIGHT.sourceUrl });
  const s7 = d.series.find((s) => s.id === 'omo_7d');
  const on = d.series.find((s) => s.id === 'omo_overnight');
  assert.equal(s7.to, '2026-11-01');
  assert.equal(s7.asOf, '2025-05-08');
  assert.ok(!s7.steps.some((p) => p.t >= PBOC_BREAK_DATE));
  assert.ok(s7.breaks.some((b) => b.t === PBOC_BREAK_DATE && b.kind === 'regime'));
  assert.deepEqual(on.steps, [{ t: PBOC_BREAK_DATE, v: OMO_OVERNIGHT_RATE }]);
  assert.equal(on.asOf, '2026-12-18');
  assert.match(on.sourceUrl, /^https:\/\/www\.pbc\.gov\.cn\//);
  const regime = d.events.find((e) => e.scope === 'regime');
  assert.equal(regime.direction, 'neutral');
  assert.equal(regime.announceDate, '2026-10-30');
  assert.equal(regime.effectiveDate, '2026-11-02');
});

// ── 整包 + 降级 + 质量门 ───────────────────────────────────────────────

test('buildPbocBundle：主口径、levels、计数、全部事件字段自洽；东财失败沿用旧段', () => {
  const rrrRows = [{
    REPORT_DATE: '2025-05-07 00:00:00', TRADE_DATE_NEW: '2025-05-15 00:00:00',
    INTEREST_RATE_BB: 9.5, INTEREST_RATE_BA: 9, CHANGE_RATE_B: -0.5,
    INTEREST_RATE_SB: 6.5, INTEREST_RATE_SA: 6, CHANGE_RATE_S: -0.5,
    REMARK: '下调金融机构存款准备金率0.5个百分点。',
  }];
  const lprRows = [
    { TRADE_DATE: '2019-08-20 00:00:00', LPR1Y: 4.25, LPR5Y: 4.85 },
    { TRADE_DATE: '2026-11-20 00:00:00', LPR1Y: 3, LPR5Y: 3.5 },
  ];
  const b = buildPbocBundle({ rrrRows, lprRows, generatedAt: '2026-12-20T00:00:00.000Z' });
  assert.equal(b.index.main.instrument, 'omo_overnight');
  assert.equal(b.index.main.value, 1.25);
  assert.equal(b.index.main.asOf, '2026-12-18');
  assert.equal(b.index.levels.length, 6);
  assert.equal(b.index.counts.events, b.events.events.length);
  assert.equal(b.index.counts.rrr, 1);
  assert.deepEqual(validatePbocBundle(b), []);
  const lprLv = b.index.levels.find((x) => x.instrument === 'lpr_1y');
  assert.equal(lprLv.value, 3);
  assert.equal(lprLv.asOf, '2026-11-20');
  assert.equal(lprLv.since, '2026-11-20');

  // 旧包：只有 rrr/lpr 事件与 series（没有 omo）→ 传入空 rows 时应沿用 rrr / lpr
  const old = { events: { events: b.events.events.filter((e) => e.type !== 'omo_rate') }, rates: b.rates };
  const b2 = buildPbocBundle({ rrrRows: undefined, lprRows: undefined, old, generatedAt: '2026-12-21T00:00:00.000Z' });
  assert.equal(b2.index.counts.rrr, 1);
  assert.equal(b2.index.steps.eastmoneyRrr, 'stale');
  assert.equal(b2.events.events.filter((e) => e.type === 'rrr').length, 1);
  assert.deepEqual(validatePbocBundle(b2), []);
});

test('质量门能抓到：生效日早于公告日、cut 方向与 delta 矛盾、7 天后仍有步进', () => {
  const b = buildPbocBundle({ rrrRows: [], lprRows: [] });
  b.events.events.push({
    id: 'bad-1', type: 'lpr', instrument: 'lpr_1y', panel: 'policy',
    announceDate: '2025-01-02', effectiveDate: '2025-01-01',
    direction: 'cut', delta: 0.1, from: 3, to: 3.1, sourceUrl: 'x', pbocUrl: 'y',
  });
  b.rates.series.find((s) => s.id === 'omo_7d').steps.push({ t: '2026-11-10', v: 1.5 });
  const problems = validatePbocBundle(b);
  assert.ok(problems.some((p) => p.includes('生效日早于公告日')));
  assert.ok(problems.some((p) => p.includes('cut 但 delta')));
  assert.ok(problems.some((p) => p.includes('2026-11-02 之后仍有步进')));
});

// ── 人行 HTML 解析 ─────────────────────────────────────────────────────

test('parsePbocList：只收指定栏目，取链接后 500 字内的日期', () => {
  const html = `
    <a href="/zhengcehuobisi/125207/125213/125431/125475/2026121808511469362/index.html" title="公开市场业务交易公告 [2026]第246号">公开市场业务交易公告 [2026]第246号</a>
    <span class="hui12">2026-12-18</span>
    <a href="/zhengcehuobisi/125207/125213/125431/125475/2026121708493232826/index.html">公开市场业务交易公告 [2026]第245号</a>
    <span class="hui12">2026-12-17</span>
    <a href="/other/1/index.html">其他栏目</a><span>2026-12-16</span>`;
  const list = parsePbocList(html, '125431/125475');
  assert.equal(list.length, 2);
  assert.equal(list[0].date, '2026-12-18');
  assert.match(list[0].href, /^https:\/\/www\.pbc\.gov\.cn\//);
  assert.match(list[0].title, /第246号/);
  assert.equal(list[1].date, '2026-12-17');
});

test('parsePbocOperations：从交易公告表格取期限/利率/量，日期取来源时间', () => {
  const html = `<html><head><title>公开市场业务交易公告 [2026]第246号</title></head><body>
    <div>文章来源： 2026-12-18 09:20:30</div>
    <table>
      <tr><td>期限</td><td>操作</td><td>利率</td><td>投标量</td><td>中标量</td></tr>
      <tr><td>隔夜</td><td>1.25%</td><td>2465 亿元</td><td>2465 亿元</td></tr>
    </table>
    <table>
      <tr><td>期限</td><td>中标量</td><td>中标利率</td></tr>
      <tr><td>7 天</td><td>20 亿元</td><td>1.40%</td></tr>
    </table>
  </body></html>`;
  const r = parsePbocOperations(html);
  assert.equal(r.date, '2026-12-18');
  assert.match(r.title, /第246号/);
  assert.ok(r.ops.some((op) => op.tenor === '隔夜' && op.rate === 1.25 && op.amount === 2465));
  assert.ok(r.ops.some((op) => op.tenor === '7天' && op.rate === 1.4 && op.amount === 20));
});

// ── 落盘数据 ───────────────────────────────────────────────────────────

test('data/pboc 产物：结构、主口径、事件口径与来源链接自洽', (t) => {
  for (const f of ['data/pboc/index.json', 'data/pboc/rates.json', 'data/pboc/events.json']) {
    if (!exists(f)) { t.skip(`尚未生成 ${f}`); return; }
  }
  const idx = readJson('data/pboc/index.json');
  const rates = readJson('data/pboc/rates.json');
  const ev = readJson('data/pboc/events.json');

  assert.equal(idx.key, 'pboc_policy');
  assert.equal(idx.main.instrument, 'omo_overnight');
  assert.equal(idx.main.value, OMO_OVERNIGHT_RATE);
  assert.equal(idx.main.since, PBOC_BREAK_DATE);
  assert.match(idx.main.sourceUrl, /^https:\/\/www\.pbc\.gov\.cn\//);
  assert.equal(idx.levels.length, 6);
  const lv = Object.fromEntries(idx.levels.map((x) => [x.instrument, x]));
  assert.equal(lv.omo_7d.value, 1.4);
  assert.equal(lv.lpr_1y.value, 3);
  assert.equal(lv.lpr_5y.value, 3.5);
  assert.equal(lv.rrr_large.value, 9);
  assert.equal(lv.rrr_small.value, 6);
  assert.equal(lv.rrr_large.since, '2025-05-15');
  // LPR 为月度报价，asOf 随最新报价滚动，不能写死绝对日期；只校验日期合法、
  // 不早于 since、不超前，且相对当前时间处于合理新鲜度内（月度报价容差 45 天）。
  const isIsoDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s)
    && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
  const lprAsOf = lv.lpr_1y.asOf;
  assert.ok(isIsoDate(lprAsOf), `lpr_1y.asOf 非法日期：${lprAsOf}`);
  assert.ok(lprAsOf >= lv.lpr_1y.since, `lpr_1y.asOf ${lprAsOf} 早于 since ${lv.lpr_1y.since}`);
  const lprAgeDays = (Date.now() - Date.parse(`${lprAsOf}T00:00:00Z`)) / 86400000;
  assert.ok(lprAgeDays >= -1, `lpr_1y.asOf ${lprAsOf} 晚于当前日期`);
  assert.ok(lprAgeDays <= 45, `lpr_1y.asOf ${lprAsOf} 已滞后 ${Math.floor(lprAgeDays)} 天，LPR 月度报价可能未更新`);

  assert.equal(ev.count, ev.events.length);
  assert.equal(idx.counts.events, ev.count);
  assert.equal(new Set(ev.events.map((e) => e.id)).size, ev.events.length);
  const dates = ev.events.map((e) => e.effectiveDate);
  assert.deepEqual(dates, [...dates].sort(), '事件应按生效日升序');
  for (const e of ev.events) {
    assert.ok(e.effectiveDate >= e.announceDate, `${e.id} 生效日早于公告日`);
    assert.ok(e.sourceUrl, `${e.id} 缺 sourceUrl`);
    assert.ok(e.pbocUrl, `${e.id} 缺 pbocUrl`);
    if (e.type === 'omo_rate') assert.match(e.sourceUrl, /^https:\/\/www\.pbc\.gov\.cn\//);
    if (e.direction === 'cut') assert.ok(e.delta < 0, `${e.id}`);
    if (e.direction === 'hike') assert.ok(e.delta > 0, `${e.id}`);
  }
  const rrr = ev.events.filter((e) => e.type === 'rrr');
  assert.ok(rrr.length >= 58, `RRR 事件只有 ${rrr.length} 条`);
  assert.ok(rrr.some((e) => e.direction === 'hike'), '应保留历史升准');
  assert.ok(rrr.some((e) => e.scope === 'targeted'), '应保留定向降准');
  assert.ok(rrr.some((e) => e.weightedAvgAfter != null), '加权平均注释应保留');
  assert.ok(ev.events.some((e) => e.type === 'lpr' && e.tenor === '1Y'));
  assert.ok(ev.events.some((e) => e.type === 'lpr' && e.tenor === '5Y'));
  assert.ok(ev.events.some((e) => e.scope === 'regime'), '缺少 2026-11-02 口径切换事件');

  const s7 = rates.series.find((s) => s.id === 'omo_7d');
  assert.equal(s7.to, '2026-11-01');
  assert.ok(!s7.steps.some((p) => p.t >= PBOC_BREAK_DATE));
  assert.equal(s7.steps[s7.steps.length - 1].v, 1.4);
  const on = rates.series.find((s) => s.id === 'omo_overnight');
  assert.deepEqual(on.steps, [{ t: PBOC_BREAK_DATE, v: OMO_OVERNIGHT_RATE }]);
  for (const s of rates.series) {
    for (let i = 1; i < s.steps.length; i++) assert.ok(s.steps[i - 1].t < s.steps[i].t, `${s.id} 步进未升序`);
  }
  assert.ok(rates.breaks.some((b) => b.t === PBOC_BREAK_DATE && b.from === 'omo_7d' && b.to === 'omo_overnight'));
});

// ── 前端接线 / 路由 ────────────────────────────────────────────────────

test('路由：pboc 是合法宏观子段，且不会被当成 fed', () => {
  const R = require(path.join(ROOT, 'assets', 'home-route.js'));
  assert.equal(R.macroSubFromHash('#view-macro/pboc'), 'pboc');
  assert.equal(R.pbocOpenFromHash('#view-macro/pboc'), true);
  assert.equal(R.fedOpenFromHash('#view-macro/pboc'), false);
  assert.equal(R.parseHash('#view-macro/pboc'), 'macro');
  assert.equal(R.macroSubFromHash('#view-macro/PBOC'), '');
  assert.equal(R.pbocOpenFromHash('#view-macro'), false);
  const d = R.decide({ hash: '#view-macro/pboc', sessionView: null, homeSeen: false });
  assert.equal(d.view, 'macro');
  assert.equal(d.markHomeSeen, false);
});

test('页面接线：政策利率两张卡、中国详情两块图、口径差异提示、无中美利差', () => {
  const html = read('index.html');
  assert.match(html, /id="fedList"/);
  assert.match(html, /id="pbocModal"/);
  assert.match(html, /id="pbPolicyCanvas"/);
  assert.match(html, /id="pbRrrCanvas"/);
  assert.match(html, /id="pbPolicyEvents"/);
  assert.match(html, /id="pbRrrEvents"/);
  assert.match(html, /assets\/pboc-chart\.js\?v=/);
  assert.match(html, /class="policy-caveat"[^>]*>口径不同/);
  assert.match(html, /不构成可直接比较的利差/);
  assert.match(html, /美联储 · 中国人民银行/);

  const app = read('assets/app.js');
  assert.match(app, /function pbcCard\(idx\)/);
  assert.match(app, /new window\.PbocChart/);
  assert.match(app, /data\/pboc\/index\.json/);
  assert.match(app, /data\/pboc\/rates\.json/);
  assert.match(app, /data\/pboc\/events\.json/);
  assert.match(app, /#view-macro\/pboc/);
  assert.match(app, /if \(sub === 'fed'\) openFed\(\{ restore: true \}\);/);
  assert.match(app, /else if \(sub === 'pboc'\) openPboc\(\{ restore: true \}\);/);
  assert.match(app, /function syncPbocCharts/);
  assert.match(app, /function renderPbocEvents/);
  assert.match(app, /pbPolicyEvents/);
  assert.match(app, /pbRrrEvents/);
  // 不做中美利差
  assert.doesNotMatch(app, /中美(政策)?利差/);
  assert.doesNotMatch(html, /中美(政策)?利差/);

  const css = read('assets/style.css');
  assert.match(css, /\.policy-caveat \{/);
  assert.match(css, /\.pb-block \{/);
  assert.match(css, /\.pb-canvas \{/);
  assert.match(css, /\.pb-ev \{/);

  const chart = read('assets/pboc-chart.js');
  assert.match(chart, /const step = e\.ctrlKey \? 0\.08 : 0\.2/);
  assert.match(chart, /addEventListener\('dblclick'/);
  assert.match(chart, /new ResizeObserver\(\(\) => this\.render\(\)\)/);
  assert.match(chart, /steps = s\.steps \|\| \[\]/);
  assert.match(chart, /setLineDash\(s\.id === 'omo_7d' \? \[5, 3\] : \[\]\)/);
  assert.match(chart, /ev\.direction === 'cut'/);
  assert.match(chart, /ev\.direction === 'hike'/);
  assert.match(chart, /口径切换/);

  // README 两版都提到人行政策利率（数字由 doc-numbers 守卫）
  assert.match(read('README.md'), /人行政策利率/);
  assert.match(read('README.en.md'), /PBOC policy rate|PBoC policy rate/i);
});
