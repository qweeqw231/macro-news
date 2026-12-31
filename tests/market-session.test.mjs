// tests/market-session.test.mjs
// 2.4.1：第四态（已收盘/休市）、交易时段、DST、假日表过期降级、全局标题。
// 纯函数测试；不联网、不写盘。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const QS = require('../assets/quote-status.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CAL = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'market-calendar.json'), 'utf8'));

const BJ = (s) => Date.parse(s + '+08:00');

test('日本 2026-11-03 文化の日：休市，不再标延迟', () => {
  const now = BJ('2026-11-03T12:20:00');
  const r = QS.quoteStatus({
    sourceTime: '2026-11-02T14:30:00+08:00',
    now,
    market: 'JP',
    calendar: CAL,
  });
  assert.equal(r.state, 'holiday');
  assert.equal(r.card, '休市 · 11-02 14:30');
  assert.ok(r.summary.includes('休市 · 11-02 14:30'));
  assert.ok(r.summary.includes('21 小时前'));
});

test('日本正常交易日开盘：源时间新鲜时为实时', () => {
  const now = BJ('2026-11-04T10:00:00');
  const r = QS.quoteStatus({
    sourceTime: '2026-11-04T09:58:00+08:00',
    now,
    market: 'JP',
    calendar: CAL,
  });
  assert.equal(r.state, 'realtime');
  assert.equal(r.card, '09:58 · 实时');
});

test('港股午休：显示午间休市，带日期时间', () => {
  const now = BJ('2026-11-03T12:20:00');
  const r = QS.quoteStatus({
    sourceTime: '2026-11-03T12:05:00+08:00',
    now,
    market: 'HK',
    calendar: CAL,
  });
  assert.equal(r.state, 'closed');
  assert.equal(r.card, '午间休市 · 11-03 12:00');
});

test('欧/英收盘后：显示已收盘，不显示延迟', () => {
  const now = BJ('2026-11-03T12:20:00');
  const cases = [
    ['EU', '2026-11-03T01:00:00+08:00', '已收盘 · 11-03 00:30'],
    ['UK', '2026-11-03T00:35:00+08:00', '已收盘 · 11-03 00:30'],
  ];
  for (const [market, sourceTime, card] of cases) {
    const r = QS.quoteStatus({ sourceTime, now, market, calendar: CAL });
    assert.equal(r.state, 'closed', market);
    assert.equal(r.card, card, market);
  }
});

test('美股 23/5：16:00 之后是延长时段，源停在 16:00 写「源未更新」而不是「延迟」', () => {
  // 2026-11-03 12:20 北京 = 11-02 23:20 ET（周一夜盘），源停在 11-02 16:00 ET
  const late = QS.quoteStatus({
    sourceTime: '2026-11-03T04:59:00+08:00',
    now: BJ('2026-11-03T12:20:00'),
    market: 'US',
    calendar: CAL,
  });
  assert.equal(late.state, 'extended');
  assert.equal(late.card, '延长时段 · 源未更新（16:00）');
  assert.ok(!late.summary.includes('延迟'), '源的能力边界不能说成本站延迟');

  // 20:00-21:00 ET（冬令北京 09:00-10:00）是维护暂停
  const maint = QS.quoteStatus({
    sourceTime: '2026-11-03T05:00:00+08:00',
    now: BJ('2026-11-03T09:30:00'),
    market: 'US',
    calendar: CAL,
  });
  assert.equal(maint.state, 'closed');
  assert.equal(maint.card, '维护暂停（20:00–21:00 ET）');
});

test('A股交易时段实时；午休显示午间休市', () => {
  const open = QS.quoteStatus({
    sourceTime: '2026-11-03T13:28:00+08:00',
    now: BJ('2026-11-03T13:30:00'),
    market: 'CN',
    calendar: CAL,
  });
  assert.equal(open.state, 'realtime');
  const lunch = QS.quoteStatus({
    sourceTime: '2026-11-03T11:30:00+08:00',
    now: BJ('2026-11-03T12:20:00'),
    market: 'CN',
    calendar: CAL,
  });
  assert.equal(lunch.state, 'closed');
  assert.equal(lunch.card, '午间休市 · 11-03 11:30');
});

test('DST 边界：美东 3 月（EST→EDT）与 11 月（EDT→EST）', () => {
  // 周五 20:00 ET 收周线：EST 时北京是周六 09:00，EDT 时是周六 08:00
  assert.equal(QS.sessionAt('US', BJ('2026-03-07T08:30:00'), CAL).phase, 'open');   // 03-06 19:30 EST
  assert.equal(QS.sessionAt('US', BJ('2026-03-07T09:30:00'), CAL).phase, 'post');   // 03-06 20:30 EST
  assert.equal(QS.sessionAt('US', BJ('2026-03-14T07:30:00'), CAL).phase, 'open');   // 03-13 19:30 EDT
  assert.equal(QS.sessionAt('US', BJ('2026-03-14T08:30:00'), CAL).phase, 'post');   // 03-13 20:30 EDT
  // 10:00 ET 一定是日盘：EST 时北京 23:00，EDT 时北京 22:00
  assert.equal(QS.sessionAt('US', BJ('2026-03-06T23:00:00'), CAL).venue, 'regular');
  assert.equal(QS.sessionAt('US', BJ('2026-03-10T22:00:00'), CAL).venue, 'regular');
  assert.equal(QS.sessionAt('US', BJ('2026-11-03T23:00:00'), CAL).venue, 'regular');
});

test('美股 23/5：周日 21:00 开、20:00-21:00 维护、周五 20:00 收，日 K 仍 16:00', () => {
  const at = (s) => QS.sessionAt('US', BJ(s), CAL);
  // 2026-12-06（周日）：20:30 ET 仍是周末，21:00 ET 开新一周
  assert.equal(at('2026-12-07T09:30:00').phase, 'weekend');
  const sun = at('2026-12-07T10:00:00');
  assert.equal(sun.phase, 'open');
  assert.equal(sun.venue, 'extended');
  // 周一 18:00 ET：盘后延长时段
  assert.equal(at('2026-12-08T07:00:00').venue, 'extended');
  // 周一 20:30 ET：维护暂停
  const maint = at('2026-12-08T09:30:00');
  assert.equal(maint.phase, 'post');
  assert.equal(maint.maintenance, true);
  // 周一 21:30 ET：夜盘
  assert.equal(at('2026-12-08T10:30:00').venue, 'extended');
  // 周五 20:30 ET：维护暂停（20:00-21:00 每日都有），21:30 ET 之后才是周末收盘
  const fri = at('2026-12-12T09:30:00');
  assert.equal(fri.phase, 'post');
  assert.equal(fri.maintenance, true);
  const friClosed = at('2026-12-12T10:30:00');
  assert.equal(friClosed.phase, 'post');
  assert.equal(!!friClosed.maintenance, false);
  // 周六全天：周末
  assert.equal(at('2026-12-12T22:00:00').phase, 'weekend');
  // 日 K 定稿口径必须仍是 16:00 ET（北京次日 05:00）：23h 不得进 windows
  assert.equal(QS.dayCloseMs('US', '2026-12-07', CAL), BJ('2026-12-08T05:00:00'));
  assert.equal(QS.lastClosedDailyDate('US', BJ('2026-12-08T07:00:00'), CAL), '2026-12-07');
});

test('美股半日市：13:00 ET 收完就算收盘，当天不再开延长时段', () => {
  // 2026-11-27（感恩节次日）13:00 ET 提前收市 = 北京 11-28 02:00
  const mid = QS.sessionAt('US', BJ('2026-11-28T02:00:00'), CAL);
  assert.equal(mid.phase, 'post');
  assert.equal(mid.halfDay, true);
  // 14:30 ET 仍在「已收盘」，不是延长时段
  assert.equal(QS.sessionAt('US', BJ('2026-11-28T03:30:00'), CAL).phase, 'post');
  // 当天 10:30 ET 仍是日盘
  assert.equal(QS.sessionAt('US', BJ('2026-11-27T23:30:00'), CAL).venue, 'regular');
});

test('假日表超出覆盖范围：不猜休市，按交易时段降级', () => {
  const expired = { ...CAL, coverage: { from: '2026-01-01', to: '2026-12-31' } };
  // 2027-01-11 在 JP 表里，但超出覆盖范围 ⇒ 不应判为 holiday
  const now = BJ('2027-01-11T10:00:00');
  assert.equal(QS.sessionAt('JP', now, expired).holiday, false);
  const r = QS.quoteStatus({
    sourceTime: '2027-01-11T09:58:00+08:00',
    now,
    market: 'JP',
    calendar: expired,
  });
  assert.equal(r.state, 'realtime');
});

test('假日表必须覆盖到 2027-12-31（防悄悄过期）', () => {
  assert.ok(CAL.coverage && CAL.coverage.to >= '2027-12-31');
  assert.ok(CAL.updatedAt);
  assert.ok(CAL.sources && CAL.sources.JP && CAL.sources.US);
});

// ---------- 2.4.4：补齐 CN / HK / DE / FR / UK 后的逐市场假日用例 ----------
// 每个市场至少一条：假日当天、源时间停在最近一次收盘 ⇒ holiday（不是 delayed）。
test('A股 2026-10-01 国庆：休市', () => {
  const r = QS.quoteStatus({
    sourceTime: '2026-09-30T15:00:00+08:00',
    now: BJ('2026-10-01T10:00:00'),
    market: 'CN',
    calendar: CAL,
  });
  assert.equal(r.state, 'holiday');
  assert.equal(r.card, '休市 · 09-30 15:00');
});

test('港股 2026-10-19 重阳：休市；2027-01-01 新年：休市', () => {
  const a = QS.quoteStatus({
    sourceTime: '2026-10-16T16:00:00+08:00',
    now: BJ('2026-10-19T12:00:00'),
    market: 'HK',
    calendar: CAL,
  });
  assert.equal(a.state, 'holiday');
  const b = QS.sessionAt('HK', BJ('2027-01-01T12:00:00'), CAL);
  assert.equal(b.phase, 'holiday');
});

test('德/法 2026-05-01 劳动节：休市', () => {
  const cases = [
    ['DE', '2026-04-30T23:30:00+08:00'],
    ['FR', '2026-04-30T23:30:00+08:00'],
  ];
  for (const [market, sourceTime] of cases) {
    const r = QS.quoteStatus({
      sourceTime,
      now: BJ('2026-05-01T12:00:00'),
      market,
      calendar: CAL,
    });
    assert.equal(r.state, 'holiday', market);
  }
});

test('英股 2026-08-31 夏季银行假日：休市；2027-05-03 五月假日：休市', () => {
  const r = QS.quoteStatus({
    sourceTime: '2026-08-28T23:30:00+08:00',
    now: BJ('2026-08-31T12:00:00'),
    market: 'UK',
    calendar: CAL,
  });
  assert.equal(r.state, 'holiday');
  assert.equal(QS.sessionAt('UK', BJ('2027-05-03T12:00:00'), CAL).phase, 'holiday');
});

test('假日表：逐市场覆盖终点不得早于 2026-12-31，KR 2026 已按 KRX 官方表补齐', () => {
  for (const m of ['JP', 'US', 'CN', 'HK', 'DE', 'FR', 'UK', 'KR', 'IN', 'VN']) {
    const c = CAL.coverageByMarket && CAL.coverageByMarket[m];
    assert.ok(c, m + ' 缺少 coverageByMarket');
    assert.ok(c.to >= '2026-12-31', m + ' 覆盖终点过早：' + c.to);
  }
  assert.ok(CAL.markets.KR.includes('2026-12-25'), 'KR 缺圣诞休市');
  assert.ok(CAL.markets.KR.includes('2026-12-31'), 'KR 缺年末休市');
  assert.ok(CAL.markets.KR.includes('2026-06-03'), 'KR 缺地方选举临时休市');
  assert.ok(CAL.markets.KR.includes('2026-07-17'), 'KR 缺制宪节');
  assert.match(CAL.gaps.KR, /KRX/);
});

test('假日表：ETF / SGE 通过 aliases 复用 CN 休市日', () => {
  assert.equal(CAL.aliases.ETF, 'CN');
  assert.equal(CAL.aliases.SGE, 'CN');
  const now = BJ('2026-10-01T10:30:00');
  assert.equal(QS.sessionAt('ETF', now, CAL).phase, 'holiday');
  assert.equal(QS.sessionAt('SGE', now, CAL).phase, 'holiday');
  const r = QS.quoteStatus({
    sourceTime: '2026-09-30T15:00:00+08:00', now, market: 'ETF', calendar: CAL,
  });
  assert.equal(r.state, 'holiday');
});

test('假日表：韩国 2026-12-25 圣诞休市（页面不再显示「昨日收盘 + 延迟」）', () => {
  const now = BJ('2026-12-25T10:44:00');
  assert.equal(QS.sessionAt('KR', now, CAL).phase, 'holiday');
  const r = QS.quoteStatus({
    sourceTime: '2026-12-24T14:29:59+08:00', now, market: 'KR', calendar: CAL,
  });
  assert.equal(r.state, 'holiday');
  assert.equal(r.card, '休市 · 12-24 14:29');
  const mk = QS.klineMarker({
    src: '本地预生成', bars: [{ t: '2026-12-24' }], period: '1d', now,
    market: 'KR', calendar: CAL, dataAt: '2026-12-24T14:30:00+08:00',
  });
  assert.equal(mk.state, 'holiday');
  assert.equal(mk.full, '本地预生成 · 12-24 · 休市（上一交易日收盘） · 更新于 12-24 14:30');
});

test('假日表：所有日期都是工作日（周末不重复登记）', () => {
  for (const [market, dates] of Object.entries(CAL.markets)) {
    for (const d of dates) {
      const wd = new Date(d + 'T00:00:00Z').getUTCDay();
      assert.ok(wd >= 1 && wd <= 5, `${market} ${d} 是周末，不应写入假日表`);
    }
  }
});

// ---------- 2.4.7：半日市 ----------
test('港股 2026-12-24 平安夜：收市前实时，12:00 后已收盘（半日市）', () => {
  const before = QS.quoteStatus({
    sourceTime: '2026-12-24T11:48:00+08:00',
    now: BJ('2026-12-24T11:50:00'),
    market: 'HK',
    calendar: CAL,
  });
  assert.equal(before.state, 'realtime');
  assert.equal(before.card, '11:48 · 实时');
  const after = QS.quoteStatus({
    sourceTime: '2026-12-24T12:00:00+08:00',
    now: BJ('2026-12-24T12:10:00'),
    market: 'HK',
    calendar: CAL,
  });
  assert.equal(after.state, 'closed');
  assert.equal(after.card, '已收盘（半日市） · 12-24 12:00');
  assert.equal(after.halfDay, true);
  assert.equal(QS.sessionAt('HK', BJ('2026-12-24T12:05:00'), CAL).phase, 'post');
});

// ---------- FUT：CME 股指期货（纳指期货 nq，2026-12-10 接入） ----------
// 期货与现货 US 的 23/5 **正好错位**：期货 17:00-18:00 ET 结算暂停、20:00-21:00 ET 照常交易。
// 这组断言就是防止有人把 nq 复用到 US 会话上（那会把「交易中」显示成「维护暂停」）。
test('期货 FUT：17:00-18:00 ET 结算暂停，20:00-21:00 ET 仍在交易', () => {
  // 周二 17:30 ET = 北京周三 06:30
  const maint = QS.sessionAt('FUT', BJ('2026-12-09T06:30:00'), CAL);
  assert.equal(maint.phase, 'post');
  assert.equal(maint.maintenance, true);
  // 周二 20:30 ET = 北京周三 09:30（现货 US 这时是「维护暂停」，期货照常）
  const eve = QS.sessionAt('FUT', BJ('2026-12-09T09:30:00'), CAL);
  assert.equal(eve.phase, 'open');
  assert.equal(eve.venue, 'extended');
  // 周二 10:30 ET = 北京周二 23:30：与现货同一段，算 regular
  assert.equal(QS.sessionAt('FUT', BJ('2026-12-09T23:30:00'), CAL).venue, 'regular');
});

test('期货 FUT：周日 18:00 ET 开、周五 17:00 ET 收', () => {
  // 周日 18:30 ET = 北京周一 07:30
  const sun = QS.sessionAt('FUT', BJ('2026-12-07T07:30:00'), CAL);
  assert.equal(sun.phase, 'open');
  assert.equal(sun.venue, 'extended');
  // 周日 13:00 ET = 北京周一 02:00：还没开盘
  assert.equal(QS.sessionAt('FUT', BJ('2026-12-07T02:00:00'), CAL).phase, 'weekend');
  // 周五 17:30 ET = 北京周六 06:30：已收盘，且不是结算暂停
  const fri = QS.sessionAt('FUT', BJ('2026-12-12T06:30:00'), CAL);
  assert.equal(fri.phase, 'post');
  assert.equal(!!fri.maintenance, false);
  // 周六全天休市
  assert.equal(QS.sessionAt('FUT', BJ('2026-12-12T22:00:00'), CAL).phase, 'weekend');
});

test('期货 FUT：结算暂停文案与最近收盘时刻按 17:00 ET', () => {
  const r = QS.quoteStatus({
    sourceTime: '2026-12-09T06:00:00+08:00',
    now: BJ('2026-12-09T06:30:00'),
    market: 'FUT',
    calendar: CAL,
  });
  assert.equal(r.state, 'closed');
  assert.equal(r.card, '结算暂停（17:00–18:00 ET）');
  // 最近一次收盘 = 周二 17:00 ET = 北京周三 06:00
  const lc = QS.lastCloseBefore('FUT', BJ('2026-12-09T07:00:00'), CAL);
  assert.equal(lc.ms, BJ('2026-12-09T06:00:00'));
  assert.equal(lc.hm, '17:00');
});

test('期货 FUT 不得混进 MARKET_SESSIONS（日 K 定稿只看这张表）', () => {
  assert.equal(QS.MARKET_SESSIONS.FUT, undefined);
  assert.ok(QS.CONTINUOUS_SESSIONS.FUT);
  assert.equal(QS.dayCloseMs('FUT', '2026-12-09', CAL), null);
});

// 2026-12-10 复检补丁：期货是 23 小时连续交易，报价源不会在 17:00 ET 停手。
// 「源未更新（17:00）」是现货源的文案，套到期货上会把本站采集滞后说成源的能力边界。
test('期货 FUT：报价久未更新时标「延迟」，不写「源未更新（17:00）」', () => {
  // 周二 20:30 ET = 北京周三 09:30（现货 US 维护暂停、期货照常），源时间停在 09:00
  const stale = QS.quoteStatus({
    sourceTime: '2026-12-10T09:00:00+08:00',
    now: BJ('2026-12-10T09:30:00'),
    market: 'FUT',
    calendar: CAL,
  });
  assert.equal(stale.state, 'delayed');
  assert.equal(stale.card, '09:00 · 延迟');
  // 源时间新鲜时照常标实时
  const fresh = QS.quoteStatus({
    sourceTime: '2026-12-10T09:29:00+08:00',
    now: BJ('2026-12-10T09:30:00'),
    market: 'FUT',
    calendar: CAL,
  });
  assert.equal(fresh.state, 'realtime');
  assert.equal(fresh.card, '09:29 · 实时');
});

test('期货 FUT：2026-12-24 提前 13:15 ET 收盘；12-25 日盘休市、17:00 ET 同日重开', () => {
  // 12-24 13:10 ET = 北京 12-25 02:10 → 盘中 regular
  const before = QS.sessionAt('FUT', Date.parse('2026-12-24T13:10:00-05:00'), CAL);
  assert.equal(before.phase, 'open');
  assert.equal(before.venue, 'regular');
  // 12-24 13:16 ET → 已收盘，且当日无夜盘
  assert.equal(QS.sessionAt('FUT', Date.parse('2026-12-24T13:16:00-05:00'), CAL).phase, 'post');
  // 12-25 日盘全天休市
  assert.equal(QS.sessionAt('FUT', Date.parse('2026-12-25T10:00:00-05:00'), CAL).phase, 'holiday');
  // 12-25 16:59 ET 仍休市；17:01 ET 晚间同日重开
  assert.equal(QS.sessionAt('FUT', Date.parse('2026-12-25T16:59:00-05:00'), CAL).phase, 'holiday');
  const reopen = QS.sessionAt('FUT', Date.parse('2026-12-25T17:01:00-05:00'), CAL);
  assert.equal(reopen.phase, 'open');
  assert.equal(reopen.venue, 'extended');
  // 最近收盘 = 12-24 半日市 13:15 ET
  const lc = QS.lastCloseBefore('FUT', Date.parse('2026-12-25T10:00:00-05:00'), CAL);
  assert.equal(lc.date, '2026-12-24');
  assert.equal(lc.hm, '13:15');
});

test('期货 FUT：2026-12-25 源停在 02:14:59（北京）判休市，不再「交易中 + 延迟」', () => {
  const now = BJ('2026-12-25T13:32:00');
  assert.equal(QS.sessionAt('FUT', now, CAL).phase, 'holiday');
  const r = QS.quoteStatus({
    sourceTime: '2026-12-25T02:14:59+08:00', now, market: 'FUT', calendar: CAL,
  });
  assert.equal(r.state, 'holiday');
  assert.equal(r.card, '休市 · 12-25 02:14');
});

test('欧股日历市场：DAX→DE、CAC40→FR，12-25 圣诞卡片与分组头同判休市', () => {
  const now = BJ('2026-12-25T13:32:00');
  const app = fs.readFileSync(path.join(ROOT, 'assets', 'app.js'), 'utf8');
  const market = fs.readFileSync(path.join(ROOT, 'assets', 'market.js'), 'utf8');
  assert.match(market, /key:\s*'dax'[^\n]*calendarMarket:\s*'DE'/);
  assert.match(market, /key:\s*'cac40'[^\n]*calendarMarket:\s*'FR'/);
  assert.match(app, /const calMarketOf = \(q\) =>/);
  assert.equal(QS.sessionAt('DE', now, CAL).phase, 'holiday');
  assert.equal(QS.sessionAt('FR', now, CAL).phase, 'holiday');
  const dax = QS.quoteStatus({
    sourceTime: '2026-12-24T01:00:00+08:00', now, market: 'DE', calendar: CAL,
  });
  const cac = QS.quoteStatus({
    sourceTime: '2026-12-24T22:25:00+08:00', now, market: 'FR', calendar: CAL,
  });
  assert.equal(dax.state, 'holiday');
  assert.equal(dax.card, '休市 · 12-24 01:00');
  assert.equal(cac.state, 'holiday');
  assert.equal(cac.card, '休市 · 12-24 22:25');
});

test('港股半日市：源返回上一交易日旧价也归已收盘，不标延迟', () => {
  const r = QS.quoteStatus({
    sourceTime: '2026-12-23T16:00:00+08:00',
    now: BJ('2026-12-24T18:00:00'),
    market: 'HK',
    calendar: CAL,
  });
  assert.equal(r.state, 'closed');
  assert.equal(r.card, '已收盘（半日市） · 12-23 16:00');
});

test('法股 2026-12-24 半日市：14:00 CET 前实时，之后已收盘', () => {
  const before = QS.quoteStatus({
    sourceTime: '2026-12-24T20:25:00+08:00',
    now: BJ('2026-12-24T20:28:00'),
    market: 'FR',
    calendar: CAL,
  });
  assert.equal(before.state, 'realtime');
  const after = QS.quoteStatus({
    sourceTime: '2026-12-24T21:00:00+08:00',
    now: BJ('2026-12-24T21:10:00'),
    market: 'FR',
    calendar: CAL,
  });
  assert.equal(after.state, 'closed');
  assert.equal(after.card, '已收盘（半日市） · 12-24 21:00');
});

test('英股 2026-12-24 半日市：12:30 London 前实时，之后已收盘', () => {
  const before = QS.quoteStatus({
    sourceTime: '2026-12-24T20:18:00+08:00',
    now: BJ('2026-12-24T20:20:00'),
    market: 'UK',
    calendar: CAL,
  });
  assert.equal(before.state, 'realtime');
  const after = QS.quoteStatus({
    sourceTime: '2026-12-24T20:30:00+08:00',
    now: BJ('2026-12-24T20:35:00'),
    market: 'UK',
    calendar: CAL,
  });
  assert.equal(after.state, 'closed');
  assert.equal(after.card, '已收盘（半日市） · 12-24 20:30');
});

test('美股 2026-11-27 感恩节次日：13:00 ET 前实时，之后已收盘', () => {
  const before = QS.quoteStatus({
    sourceTime: '2026-11-28T01:50:00+08:00',
    now: BJ('2026-11-28T01:55:00'),
    market: 'US',
    calendar: CAL,
  });
  assert.equal(before.state, 'realtime');
  const after = QS.quoteStatus({
    sourceTime: '2026-11-28T02:00:00+08:00',
    now: BJ('2026-11-28T02:15:00'),
    market: 'US',
    calendar: CAL,
  });
  assert.equal(after.state, 'closed');
  assert.equal(after.card, '已收盘（半日市） · 11-28 02:00');
});

test('非半日市日期不受影响：港股 2026-12-23 下午仍交易中', () => {
  const r = QS.sessionAt('HK', BJ('2026-12-23T15:00:00'), CAL);
  assert.equal(r.phase, 'open');
  assert.equal(r.halfDay, false);
});

test('半日市表：日期在覆盖范围内、closeTime 合法、且不与全天休市冲突', () => {
  assert.ok(CAL.halfDays, '缺少 halfDays');
  for (const [market, list] of Object.entries(CAL.halfDays)) {
    const cov = CAL.coverageByMarket[market];
    assert.ok(cov, market + ' 缺少 coverageByMarket');
    for (const h of list) {
      assert.match(h.date, /^\d{4}-\d{2}-\d{2}$/, market);
      assert.ok(h.date >= cov.from && h.date <= cov.to, `${market} ${h.date} 超出覆盖范围`);
      assert.match(h.closeTime, /^\d{2}:\d{2}$/, `${market} ${h.date} closeTime 格式`);
      assert.ok((CAL.markets[market] || []).indexOf(h.date) < 0, `${market} ${h.date} 不能同时是全天休市`);
      assert.ok(h.sessionNote && h.source, `${market} ${h.date} 缺少说明或来源`);
    }
  }
});

test('半日市表：2026-12-24 巴黎/伦敦/香港都在表内，Xetra 不在（全天休市）', () => {
  assert.ok(QS.halfDayFor('HK', '2026-12-24', CAL));
  assert.ok(QS.halfDayFor('FR', '2026-12-24', CAL));
  assert.ok(QS.halfDayFor('UK', '2026-12-24', CAL));
  assert.equal(QS.halfDayFor('DE', '2026-12-24', CAL), null);
});

test('全局标题：有实时市场时显示“部分市场已收盘 · 最新”', () => {
  const now = BJ('2026-11-03T12:22:00');
  const items = [
    { state: 'realtime', sourceTime: '2026-11-03T12:22:00+08:00' },
    { state: 'holiday', sourceTime: '2026-11-02T14:30:00+08:00' },
    { state: 'closed', sourceTime: '2026-11-03T01:00:00+08:00' },
  ];
  const g = QS.aggregateStatus(items, now);
  assert.equal(g.summary, '部分市场已收盘 · 最新 12:22');
  assert.equal(g.footer, '行情 部分已收盘 · 最新 12:22');
});

test('全局标题：全市场收盘/休市时显示最近收盘', () => {
  const now = BJ('2026-11-03T12:22:00');
  const closed = QS.aggregateStatus([
    { state: 'closed', sourceTime: '2026-11-03T01:00:00+08:00' },
    { state: 'closed', sourceTime: '2026-11-03T00:35:00+08:00' },
  ], now);
  assert.equal(closed.summary, '全市场已收盘 · 最近收盘 01:00');
  const holiday = QS.aggregateStatus([
    { state: 'holiday', sourceTime: '2026-11-02T14:30:00+08:00' },
  ], now);
  assert.equal(holiday.summary, '休市 · 最近收盘 14:30');
});

test('全局标题：全部延迟仍沿用最旧源时间（2.4.0 口径）', () => {
  const now = BJ('2026-11-03T12:22:00');
  const g = QS.aggregateStatus([
    { state: 'delayed', sourceTime: '2026-11-03T12:00:00+08:00' },
    { state: 'delayed', sourceTime: '2026-11-03T11:40:00+08:00' },
  ], now);
  assert.equal(g.summary, '更新于 11:40 · 42 分钟前 · 延迟');
});

test('无市场信息时保持 2.4.0 旧口径（不破坏既有调用）', () => {
  const r = QS.quoteStatus({ sourceTime: '2026-11-03T09:54:00+08:00', now: BJ('2026-11-03T10:00:00') });
  assert.equal(r.state, 'delayed');
  assert.equal(r.card, '09:54 · 延迟');
});
