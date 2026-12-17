// tests/macro-events.test.mjs
// 3.16.0：美国六项宏观「发布事件」层（预期/实际/前值修正/修订记录）。
// 不联网：只喂固定 WSCN 样本与临时目录，锁住解析、质量门、初值不可变、修订去重与幂等。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EVENT_KEYS, EVENT_TICKERS, EVENT_START, eventMeta,
  parseWscnEvents, mergeEventDoc, buildEventsIndex, syncMacroEvents,
} from '../src/macro-events.mjs';
import { MACRO_SERIES, validMacroValue } from '../src/macro-series.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const sec = (iso) => Math.floor(Date.parse(iso) / 1000);

const wscn = (ticker, period, releaseIso, fields = {}) => ({
  wscn_ticker: ticker,
  observation_date: `${period}-01`,
  public_date: sec(releaseIso),
  actual: fields.actual ?? '',
  forecast: fields.forecast ?? '',
  previous: fields.previous ?? '',
  revised: fields.revised ?? '',
});

test('事件元数据：只覆盖美国 6 项，ticker 唯一且都是现有月频序列', () => {
  assert.deepEqual(EVENT_KEYS, [
    'us_cpi', 'us_adp', 'us_nfp', 'us_unemployment', 'us_ppi', 'us_ism',
  ]);
  assert.equal(new Set(Object.values(EVENT_TICKERS)).size, EVENT_KEYS.length);
  const monthly = new Set(MACRO_SERIES.filter((m) => m.freq === 'M').map((m) => m.key));
  for (const key of EVENT_KEYS) {
    assert.ok(monthly.has(key), `${key} 不是现有月频指标`);
    const meta = eventMeta(key);
    assert.ok(meta && meta.ticker && meta.name && meta.decimals === 1);
  }
  assert.equal(EVENT_START, '2010-01');
});

test('parseWscnEvents：ticker 过滤、空串转 null、未来日程/空 actual/非法窗口丢弃', () => {
  const items = [
    wscn('US111017', '2026-11', '2026-12-10T13:30:00Z', { actual: '3.7', forecast: '3.7' }),
    wscn('US121065', '2026-11', '2026-12-02T13:15:00Z', { actual: '7.6', forecast: '8', previous: '8.6' }),
    wscn('US121058', '2026-11', '2026-12-04T13:30:00Z', { actual: '', forecast: '9', previous: '16.5' }), // 未公布
    wscn('US111017', '2027-01', '2027-01-13T13:30:00Z', { actual: '', forecast: '' }), // 未来日程
    wscn('US121065', '2009-12', '2010-01-06T13:15:00Z', { actual: '-8.4', forecast: '' }), // 早于 2010-01
    wscn('US111017', '2026-11', '2026-11-01T00:00:00Z', { actual: '3.7', forecast: '3.7' }), // 发布早于期末
    wscn('CN111275', '2026-11', '2026-12-09T01:30:00Z', { actual: '0.6', forecast: '0.6' }), // 非目标
    wscn('US121058', '2026-11', '2026-12-04T13:30:00Z', { actual: 'x', forecast: '9' }), // 非数 actual
    wscn('US121058', '2026-11', '2026-12-04T13:30:00Z', { actual: '1', forecast: '999999' }), // 预期越界 → null
  ];
  const parsed = parseWscnEvents(items);
  assert.deepEqual(Object.keys(parsed).sort(), [...EVENT_KEYS].sort());
  assert.equal(parsed.us_cpi.length, 1);
  assert.deepEqual(parsed.us_cpi[0], {
    key: 'us_cpi', period: '2026-11', releaseAt: '2026-12-10T13:30:00.000Z',
    actual: 3.7, consensus: 3.7, prior: null, priorRevised: null,
    ticker: 'US111017', source: 'wscn',
  });
  assert.equal(parsed.us_adp.length, 1);
  assert.equal(parsed.us_adp[0].prior, 8.6);
  // 未公布的 actual 不入库；同窗口后一条合法事件（actual=1）保留，越界 forecast 置 null
  assert.equal(parsed.us_nfp.length, 1);
  assert.equal(parsed.us_nfp[0].actual, 1);
  assert.equal(parsed.us_nfp[0].consensus, null);
  assert.equal(parsed.us_ppi.length, 0);
});

test('mergeEventDoc：一致预期/预期差；CPI 无前值时保留 null 不写 0', () => {
  const events = parseWscnEvents([
    wscn('US111017', '2026-11', '2026-12-10T13:30:00Z', { actual: '3.7', forecast: '3.7' }),
  ]).us_cpi;
  const doc = mergeEventDoc('us_cpi', null, events, [
    { t: '2026-09', v: 3.7 }, { t: '2026-11', v: 3.7 },
  ], { fetchedAt: '2026-12-10T15:35:00Z' });
  assert.equal(doc.events.length, 1);
  const e = doc.events[0];
  assert.equal(e.actual, 3.7);
  assert.equal(e.consensus, 3.7);
  assert.equal(e.prior, null);
  assert.equal(e.priorRevised, null);
  assert.equal(e.surprise, 0);
  assert.equal(e.actualLatest, 3.7);
  assert.deepEqual(e.revisions, []);
  assert.equal(e.revised, false);
});

test('mergeEventDoc：非农 previous/revised → 上一期修订记录，priorLatest 指向上一期现值', () => {
  const events = parseWscnEvents([
    wscn('US121058', '2024-08', '2024-09-06T12:30:00Z', { actual: '14.2', forecast: '16.5', previous: '11.4', revised: '8.9' }),
    wscn('US121058', '2024-09', '2024-10-04T12:30:00Z', { actual: '25.4', forecast: '15', previous: '14.2', revised: '15.9' }),
  ]).us_nfp;
  const doc = mergeEventDoc('us_nfp', null, events, [
    { t: '2024-07', v: 8.9 }, { t: '2024-08', v: 15.9 }, { t: '2024-09', v: 25.4 },
  ], { fetchedAt: '2024-10-05T00:00:00Z' });
  const aug = doc.events.find((e) => e.period === '2024-08');
  const sep = doc.events.find((e) => e.period === '2024-09');
  // 8 月事件保留初值 14.2；9 月发布时把 8 月修正到 15.9 → 记到 8 月 revisions
  assert.equal(aug.actual, 14.2);
  assert.equal(aug.actualLatest, 15.9);
  assert.equal(aug.revised, true);
  assert.ok(aug.revisions.some((r) => r.from === 14.2 && r.to === 15.9 && r.at === '2024-10-04T12:30:00.000Z' && r.source === 'wscn'));
  assert.equal(sep.surprise, 10.4);
  assert.equal(sep.prior, 14.2);
  assert.equal(sep.priorRevised, 15.9);
  assert.equal(sep.priorLatest, 15.9);
});

test('mergeEventDoc：ADP 用「初值 vs 当前序列」补修订（WSCN revised 为空也能展示）', () => {
  const events = parseWscnEvents([
    wscn('US121065', '2026-10', '2026-11-04T13:15:00Z', { actual: '8.6', forecast: '6.7', previous: '9' }),
  ]).us_adp;
  const old = mergeEventDoc('us_adp', null, events, [{ t: '2026-10', v: 8.6 }], {
    fetchedAt: '2026-11-05T00:00:00Z',
  });
  const doc = mergeEventDoc('us_adp', old, events, [{ t: '2026-10', v: 6.7 }], {
    fetchedAt: '2026-12-17T00:00:00Z',
  });
  const e = doc.events[0];
  assert.equal(e.actual, 8.6, '初值不可变');
  assert.equal(e.actualLatest, 6.7);
  assert.equal(e.revised, true);
  assert.ok(e.revisions.some((r) => r.from === 8.6 && r.to === 6.7 && r.source === 'series'));
  // 历史回补第一次就发现差异时 at=null（后续修订）；幂等重跑不重复追加
  const again = mergeEventDoc('us_adp', doc, events, [{ t: '2026-10', v: 6.7 }], {
    fetchedAt: '2026-12-18T00:00:00Z',
  });
  assert.equal(again.events[0].revisions.length, e.revisions.length);
});

test('mergeEventDoc：PPI 5.7(WSCN) 与 5.71(FRED) 的小数位差不算修订', () => {
  const events = parseWscnEvents([
    wscn('US111042', '2026-11', '2026-12-15T13:30:00Z', { actual: '5.7', forecast: '5.9', previous: '6.5' }),
  ]).us_ppi;
  const doc = mergeEventDoc('us_ppi', null, events, [
    { t: '2026-10', v: 6.3 }, { t: '2026-11', v: 5.71 },
  ], { fetchedAt: '2026-12-16T00:00:00Z' });
  const e = doc.events[0];
  assert.equal(e.surprise, -0.2);
  assert.equal(e.actualLatest, 5.71);
  assert.equal(e.revised, false);
  assert.deepEqual(e.revisions, []);
});

test('mergeEventDoc：源端改历史 actual 不覆盖首次值（只记修订）', () => {
  const first = parseWscnEvents([
    wscn('US111017', '2026-11', '2026-12-10T13:30:00Z', { actual: '3.7', forecast: '3.7' }),
  ]).us_cpi;
  const old = mergeEventDoc('us_cpi', null, first, [{ t: '2026-11', v: 3.7 }]);
  const changed = parseWscnEvents([
    wscn('US111017', '2026-11', '2026-12-10T13:30:00Z', { actual: '3.8', forecast: '3.7' }),
  ]).us_cpi;
  const doc = mergeEventDoc('us_cpi', old, changed, [{ t: '2026-11', v: 3.8 }], {
    fetchedAt: '2026-12-11T00:00:00Z',
  });
  const e = doc.events[0];
  assert.equal(e.actual, 3.7);
  assert.ok(e.revisions.some((r) => r.from === 3.7 && r.to === 3.8));
});

test('buildEventsIndex：latest 摘要含预期/预期差/前值与修订标记，缺失指标 latest=null', () => {
  const events = parseWscnEvents([
    wscn('US121065', '2026-11', '2026-12-02T13:15:00Z', { actual: '7.6', forecast: '8', previous: '8.6' }),
    wscn('US121065', '2026-10', '2026-11-04T13:15:00Z', { actual: '8.6', forecast: '6.7', previous: '9' }),
  ]).us_adp;
  const doc = mergeEventDoc('us_adp', null, events, [
    { t: '2026-10', v: 6.7 }, { t: '2026-11', v: 7.6 },
  ]);
  const idx = buildEventsIndex({ us_adp: doc }, '2026-12-17T00:00:00.000Z');
  assert.deepEqual(idx.items.map((x) => x.key), EVENT_KEYS);
  const adp = idx.items.find((x) => x.key === 'us_adp');
  assert.equal(adp.count, 2);
  assert.equal(adp.latest.period, '2026-11');
  assert.equal(adp.latest.actual, 7.6);
  assert.equal(adp.latest.consensus, 8);
  assert.equal(adp.latest.surprise, -0.4);
  assert.equal(adp.latest.prior, 8.6);
  assert.equal(adp.latest.priorLatest, 6.7);
  assert.equal(idx.items.find((x) => x.key === 'us_cpi').latest, null);
});

test('syncMacroEvents：写事件文件 + index，二次运行无变化，dry-run 不写', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'macro-events-'));
  try {
    fs.writeFileSync(path.join(dir, 'us_cpi.json'), JSON.stringify({
      key: 'us_cpi', bars: [{ t: '2026-09', v: 3.7 }, { t: '2026-11', v: 3.7 }],
    }));
    fs.writeFileSync(path.join(dir, 'us_adp.json'), JSON.stringify({
      key: 'us_adp', bars: [{ t: '2026-10', v: 6.7 }, { t: '2026-11', v: 7.6 }],
    }));
    const raw = [
      wscn('US111017', '2026-11', '2026-12-10T13:30:00Z', { actual: '3.7', forecast: '3.7' }),
      wscn('US121065', '2026-10', '2026-11-04T13:15:00Z', { actual: '8.6', forecast: '6.7', previous: '9' }),
      wscn('US121065', '2026-11', '2026-12-02T13:15:00Z', { actual: '7.6', forecast: '8', previous: '8.6' }),
      wscn('CN111275', '2026-11', '2026-12-09T01:30:00Z', { actual: '0.6', forecast: '0.6' }),
    ];
    const r1 = await syncMacroEvents(dir, raw, { fetchedAt: '2026-12-17T00:00:00Z' });
    assert.deepEqual(r1.changed.sort(), ['us_adp', 'us_cpi']);
    assert.equal(r1.indexChanged, true);
    const evDir = path.join(dir, 'events');
    assert.ok(fs.existsSync(path.join(evDir, 'us_cpi.json')));
    assert.ok(fs.existsSync(path.join(evDir, 'index.json')));
    const adpDoc = JSON.parse(fs.readFileSync(path.join(evDir, 'us_adp.json'), 'utf8'));
    assert.equal(adpDoc.events.length, 2);
    assert.equal(adpDoc.events[0].actualLatest, 6.7);
    const idx = JSON.parse(fs.readFileSync(path.join(evDir, 'index.json'), 'utf8'));
    assert.deepEqual(idx.items.map((x) => x.key), EVENT_KEYS);

    const before = fs.readFileSync(path.join(evDir, 'us_cpi.json'), 'utf8');
    const r2 = await syncMacroEvents(dir, raw, { fetchedAt: '2026-12-17T01:00:00Z' });
    assert.deepEqual(r2.changed, []);
    assert.equal(r2.indexChanged, false);
    assert.equal(fs.readFileSync(path.join(evDir, 'us_cpi.json'), 'utf8'), before);

    const r3 = await syncMacroEvents(dir, raw, { dryRun: true });
    assert.deepEqual(r3.changed, []);
    assert.equal(r3.indexChanged, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('接线：晚间补采调用事件同步；前端有事件索引/卡片预期差/弹窗事件表', () => {
  const late = read('scripts/refresh-macro-late.mjs');
  assert.match(late, /syncMacroEvents/);
  assert.match(late, /fetchWscnCalendarWindow/);
  assert.match(late, /23:30~02:00/);
  const backfill = read('scripts/backfill-macro-events.mjs');
  assert.match(backfill, /fetchWscnCalendarWindow/);
  assert.match(backfill, /syncMacroEvents/);
  const wf = read('.github/workflows/snapshot.yml');
  assert.match(wf, /src\/macro-events\.mjs/);
  assert.match(wf, /scripts\/backfill-macro-events\.mjs/);

  const html = read('index.html');
  assert.match(html, /id="mmEvents"/);
  const mj = read('assets/macro.js');
  assert.match(mj, /loadEventsIndex/);
  assert.match(mj, /loadEvents\(key, force\)/);
  const app = read('assets/app.js');
  assert.match(app, /renderMacroEventsModal/);
  assert.match(app, /loadMacroEventsForModal/);
  assert.match(app, /mc-event/);
  assert.match(app, /前值修正/);
  // 3.16.1：固定两行事件槽位 + 同专题中国卡留槽 + 卡片纵向 flex
  assert.match(app, /mc-event-slot/);
  assert.match(app, /reserveEventSlot/);
  assert.match(app, /mc-ev-cell/);
  const css = read('assets/style.css');
  assert.ok(css.includes('.mc-event {'));
  assert.ok(css.includes('.me-table {'));
  assert.match(css, /\.mc-event-slot \{[^}]*grid-template-rows:\s*1\.25em\s+1\.25em/);
  assert.match(css, /\.mc-event \{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*1fr\)[^}]*white-space:\s*nowrap/);
  // 3.16.2（L-04）：空槽由完全隐藏改为极淡占位说明，仍保留固定行高
  assert.match(css, /\.mc-rev\.is-empty \{[^}]*color:\s*var\(--ink-faint\)/);
  assert.doesNotMatch(css, /\.mc-rev\.is-empty \{[^}]*visibility:\s*hidden/);
  assert.match(css, /\.macro-card \{[^}]*display:\s*flex;[^}]*flex-direction:\s*column/);
  assert.match(css, /\.mc-ft \{[^}]*margin-top:\s*auto/);
});

test('数据文件：2010-01 起的事件时间升序、值在护栏内、修订记录合法', () => {
  const dir = path.join(ROOT, 'data', 'macro', 'events');
  assert.ok(fs.existsSync(dir), '缺少 data/macro/events（先跑 backfill-macro-events.mjs）');
  for (const key of EVENT_KEYS) {
    const file = path.join(dir, `${key}.json`);
    assert.ok(fs.existsSync(file), `缺少事件文件 ${key}.json`);
    const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(Array.isArray(doc.events) && doc.events.length > 0, `${key} 没有事件`);
    let prev = '';
    for (const ev of doc.events) {
      assert.ok(/^\d{4}-\d{2}$/.test(ev.period), `${key} 非法期次 ${ev.period}`);
      assert.ok(ev.period >= EVENT_START, `${key} 早于 ${EVENT_START}：${ev.period}`);
      assert.ok(ev.period > prev, `${key} 期次未严格升序：${prev} / ${ev.period}`);
      prev = ev.period;
      assert.ok(validMacroValue(key, ev.actual), `${key} ${ev.period} actual 越界`);
      assert.ok(Date.parse(ev.releaseAt) > Date.parse(`${ev.period}-01T00:00:00Z`));
      for (const r of Array.isArray(ev.revisions) ? ev.revisions : []) {
        assert.ok(r.from !== undefined && r.to !== undefined, `${key} ${ev.period} 修订缺 from/to`);
      }
    }
  }
  const idx = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8'));
  assert.deepEqual(idx.items.map((x) => x.key), EVENT_KEYS);
  assert.ok(idx.items.every((x) => x.latest && x.latest.period));
});
