// tests/history-slice.test.mjs
// 离线回归：近一年历史切片的选取/压缩/索引逻辑（纯函数，不联网、不写盘）。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  beijingDay,
  briefIndexFlags,
  dayWindow,
  packItem,
  archiveItemToSlice,
  stripSliceSummary,
  mergeDaySlices,
  newsDayAnchorSec,
  selectDayItems,
  buildDayDoc,
  buildIndex,
} from '../scripts/news-db/history-slice.mjs';
import { BRIEF_LINE_MAX, briefLineOf, readBriefingMeta } from '../src/brief-meta.mjs';

const row = (o) =>
  ({
    id: 'x',
    source: '中新网',
    channel: '',
    title: '标题',
    summary: '',
    url: '',
    published_ts: 1793580000,
    kind: 'news',
    content_status: 'title_only',
    hash: '',
    ...o,
  });

test('beijingDay：新闻日（北京 08:00 起算）', () => {
  // 2026-11-01 17:30 UTC = 2026-11-02 01:30 北京（未到 08:00，仍属 11-01 新闻日）
  const ts = Date.UTC(2026, 10, 1, 17, 30) / 1000;
  assert.equal(beijingDay(ts), '2026-11-01');
  assert.equal(beijingDay(1793518857), '2026-11-01');
  assert.equal(beijingDay(0), '');
  assert.equal(beijingDay(-1), '');
});

test('dayWindow：默认到昨天为止的 365 天（含首尾）', () => {
  const w = dayWindow({ days: 365, to: '2026-11-01' });
  assert.equal(w.from, '2025-11-02');
  assert.equal(w.to, '2026-11-01');
  assert.equal(w.days, 365);
});

test('同日同 hash 去重：优先官方/全文，而不是标题占位行', () => {
  const rows = [
    row({ id: 'placeholder', hash: 'h1', title: '央行发布', published_ts: 100 }),
    row({ id: 'full', hash: 'h1', title: '央行发布', source: '中国人民银行', kind: 'official', content_status: 'full', published_ts: 101 }),
  ];
  const picked = selectDayItems(rows, { limit: 10 });
  assert.equal(picked.length, 1);
  assert.equal(picked[0].id, 'full');
});

test('封顶：按优先级截断，输出仍按时间降序', () => {
  const rows = [
    row({ id: 'a', hash: 'a', source: '中新网', published_ts: 100 }),
    row({ id: 'b', hash: 'b', source: '华尔街见闻', content_status: 'full', published_ts: 101 }),
    row({ id: 'c', hash: 'c', source: '东方财富', content_status: 'full', published_ts: 102 }),
    row({ id: 'd', hash: 'd', source: '中国人民银行', kind: 'official', published_ts: 99 }),
  ];
  // 分数：官方 70+5=75（ts 99）、华尔街见闻 50+5=55（ts 101）、东财 40+5=45、中新网 30
  // ⇒ 取官方与华尔街见闻，再按时间降序 → b(101) 在前
  const picked = selectDayItems(rows, { limit: 2 });
  assert.deepEqual(picked.map((x) => x.id), ['b', 'd']);
});

test('packItem：标题层省略空字段、不写摘要/正文、普通新闻不写 k', () => {
  const packed = packItem(
    row({ id: 'p1', title: '  多行\n标题  ', summary: '一二三四五六七八九十十一', content: '正文', content_status: 'full' }),
    10
  );
  assert.equal(packed.t, '多行 标题');
  assert.equal(packed.s, undefined, '标题层不得带摘要 s');
  assert.equal(packed.content, undefined, '标题层不得带正文 content');
  assert.equal(packed.u, undefined);
  assert.equal(packed.c, undefined);
  assert.equal(packed.k, undefined);
  assert.equal(packed.p, 1793580000);

  const official = packItem(row({ kind: 'official', url: 'https://x', channel: '政策/监管' }));
  assert.equal(official.k, 'official');
  assert.equal(official.u, 'https://x');
  assert.equal(official.c, '政策/监管');
});

test('archiveItemToSlice / stripSliceSummary：保留标题层字段，剥掉摘要与正文', () => {
  const fromArchive = archiveItemToSlice({
    id: 'a1', title: '  标题\nA ', summary: '摘要很长', content: '正文很长',
    url: 'https://x/a1', channel: '外汇', source: '华尔街见闻', kind: 'official', ts: 1790800300,
  });
  assert.deepEqual(fromArchive, {
    i: 'a1', t: '标题 A', u: 'https://x/a1', c: '外汇', o: '华尔街见闻', k: 'official', p: 1790800300,
  });
  assert.equal(fromArchive.s, undefined);
  assert.equal(fromArchive.content, undefined);

  const stripped = stripSliceSummary({ i: 'h1', t: '标题', s: '旧摘要', u: 'https://x', c: '宏观', o: '央行', k: 'official', p: 1790800200 });
  assert.deepEqual(stripped, { i: 'h1', t: '标题', u: 'https://x', c: '宏观', o: '央行', k: 'official', p: 1790800200 });
});

test('mergeDaySlices：history 旧条目剥摘要、archive 补条目，条数与时间降序不变', () => {
  const hist = [
    { i: 'h1', t: '旧一', s: '旧摘要', u: 'https://x/h1', p: 100 },
    { i: 'h2', t: '旧二', u: 'https://x/h2', p: 300 },
  ];
  const arch = [
    { id: 'a1', title: '新一', summary: '新摘要', content: '新正文', url: 'https://x/a1', channel: '宏观', source: '中新网', ts: 200, kind: 'official' },
    { id: 'h2', title: '旧二(archive)', summary: '不应覆盖 history', url: 'https://x/other', ts: 250 },
  ];
  const out = mergeDaySlices(hist, arch);
  assert.equal(out.added, 1);
  assert.equal(out.stripped, 1);
  assert.equal(out.items.length, 3);
  assert.deepEqual(out.items.map((x) => x.i), ['h2', 'a1', 'h1']);
  assert.ok(out.items.every((x) => x.s === undefined && x.content === undefined), '合并结果必须是标题层');
  assert.equal(out.items[0].t, '旧二', '重叠 id 以 history 为准，不被 archive 覆盖');
  assert.deepEqual(out.items[1], { i: 'a1', t: '新一', u: 'https://x/a1', c: '宏观', o: '中新网', k: 'official', p: 200 });

  // 真实 archive 里存在重复 id：不得因此丢条目，交接后条数必须追平 archive
  const dupArch = [
    { id: 'd1', title: '重复一', summary: 'a', url: 'https://x/d1', ts: 10 },
    { id: 'd1', title: '重复一', summary: 'b', url: 'https://x/d1', ts: 10 },
    { id: 'd2', title: '唯一', summary: 'c', url: 'https://x/d2', ts: 9 },
  ];
  const dupOut = mergeDaySlices([], dupArch);
  assert.equal(dupOut.items.length, 3, '重复 id 的 archive 条目也要逐条保留');
  assert.deepEqual(dupOut.items.map((x) => x.i), ['d1', 'd1', 'd2']);
});

// 3.19.1：archive 里 ts 无效的条目不能以「缺 p」进入切片——2026-10-02 的 15axcjb
//   （ts=0、time 合法）曾让搜索分片 validateChunk 判「field」，采集链路停摆 6 小时。
test('archiveItemToSlice：ts ≤ 0 但 time 合法时从 time 补出秒级 p', () => {
  const it = archiveItemToSlice({
    id: '15axcjb', title: '美联储执法公告', ts: 0, time: '2026-10-02T15:28:21.470Z',
    url: 'https://x/15axcjb', channel: '政策/利率', source: '美联储',
  });
  assert.equal(it.p, Math.floor(Date.parse('2026-10-02T15:28:21.470Z') / 1000));
  assert.equal(it.p, 1790954901);
  // ts 有效时优先用 ts，不看 time
  const normal = archiveItemToSlice({ id: 'x', title: 't', ts: 1790973900, time: '1999-01-01T00:00:00Z' });
  assert.equal(normal.p, 1790973900);
  // ts 与 time 都没有 → 仍无 p（由 mergeDaySlices 的新闻日锚点兜底）
  const bare = archiveItemToSlice({ id: 'y', title: 't' });
  assert.equal(bare.p, undefined);
});

test('mergeDaySlices：带 day 时，缺 p 的补入条目用新闻日锚点（北京 08:00）兜底', () => {
  const anchor = newsDayAnchorSec('2026-10-02');
  assert.equal(anchor, Math.floor(Date.parse('2026-10-02T08:00:00+08:00') / 1000));
  const out = mergeDaySlices(
    [{ i: 'h1', t: '旧一', p: 1791000000 }],
    [{ id: 'a1', title: '无时间戳', url: 'https://x/a1' }],
    { day: '2026-10-02' },
  );
  assert.equal(out.added, 1);
  assert.equal(out.items.find((x) => x.i === 'a1').p, anchor, '缺 p 的补入条目必须拿到新闻日锚点');
  // 不带 day（旧行为兼容）时依旧不凭空造 p
  const out2 = mergeDaySlices([], [{ id: 'a1', title: '无时间戳', url: 'https://x/a1' }]);
  assert.equal(out2.items[0].p, undefined);
});

test('buildDayDoc：n 与 items 一致，空天不入选，输出为标题层', () => {
  const doc = buildDayDoc('2025-11-09', [row({ id: 'a', hash: 'a', summary: '摘要' }), row({ id: 'b', hash: 'b' })], {
    limit: 400,
    generatedAt: '2026-11-02T09:00:00+08:00',
  });
  assert.equal(doc.v, 2);
  assert.equal(doc.d, '2025-11-09');
  assert.equal(doc.n, 2);
  assert.equal(doc.items.length, 2);
  assert.ok(doc.items.every((x) => x.s === undefined), 'buildDayDoc 不得写摘要');
  assert.equal(buildDayDoc('2025-11-10', [], {}).n, 0);
});

test('buildIndex：日期降序、total 求和、空集不出现 from/to 越界', () => {
  const idx = buildIndex([
    { d: '2025-11-10', n: 3, b: 120 },
    { d: '2025-11-12', n: 5, b: 200 },
    { d: '2025-11-11', n: 4, b: 160 },
  ], { generatedAt: '2026-11-02T09:00:00+08:00' });
  assert.deepEqual(idx.days.map((x) => x.d), ['2025-11-12', '2025-11-11', '2025-11-10']);
  assert.equal(idx.total, 12);
  assert.equal(idx.from, '2025-11-10');
  assert.equal(idx.to, '2025-11-12');

  const empty = buildIndex([], {});
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.days, []);
  assert.equal(empty.from, '');
});

test('buildIndex：早报字段透传（hasBriefing 默认 false，briefLine 只在有早报时出现）', () => {
  const idx = buildIndex([
    { d: '2026-11-01', n: 2, b: 10, hasBriefing: true, briefLine: '当日主线摘要' },
    { d: '2026-10-31', n: 1, b: 8 },
  ], {});
  assert.equal(idx.days[0].d, '2026-11-01');
  assert.equal(idx.days[0].hasBriefing, true);
  assert.equal(idx.days[0].briefLine, '当日主线摘要');
  assert.equal(idx.days[1].hasBriefing, false);
  assert.equal(idx.days[1].briefLine, undefined);
});

test('briefLineOf：折叠空白并按上限截断', () => {
  assert.equal(briefLineOf({ overview: '  多行\n摘要  ' }), '多行 摘要');
  assert.equal(briefLineOf({}), '');
  assert.equal(briefLineOf(null), '');
  const long = '一'.repeat(BRIEF_LINE_MAX + 10);
  assert.equal(briefLineOf({ overview: long }).length, BRIEF_LINE_MAX);
});

test('buildIndex：briefBackfill / briefAt 只在有早报时透传', () => {
  const idx = buildIndex([
    { d: '2026-06-10', n: 9, b: 100, hasBriefing: true, briefLine: '补写主线', briefBackfill: true, briefAt: '2026-11-20T22:10:00+08:00' },
    { d: '2026-06-09', n: 8, b: 90 },
  ], {});
  assert.equal(idx.days[0].briefBackfill, true);
  assert.equal(idx.days[0].briefAt, '2026-11-20T22:10:00+08:00');
  // 没有早报的日期不写这两个字段，避免出现「无正文却有补写标签」
  assert.equal(idx.days[1].briefBackfill, undefined);
  assert.equal(idx.days[1].briefAt, undefined);
});

test('briefIndexFlags：补写标记与生成时刻按产物派生', () => {
  assert.deepEqual(briefIndexFlags(null), {
    hasBriefing: false, briefLine: '', source: '', briefBackfill: false, briefAt: '',
  });
  assert.deepEqual(briefIndexFlags({ briefLine: 'x', source: 'ai', backfill: true, at: '2026-11-20T22:10:00+08:00' }), {
    hasBriefing: true, briefLine: 'x', source: 'ai', briefBackfill: true, briefAt: '2026-11-20T22:10:00+08:00',
  });
});

test('重导出回归：补写产物的标签经重建索引后仍在', () => {
  // 复现两个导出器的真实路径：data/briefings → readBriefingMeta → briefIndexFlags → buildIndex
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'macro-news-brief-'));
  try {
    fs.writeFileSync(path.join(dir, '2026-06-10.json'), JSON.stringify({
      date: '2026-06-10', overview: ' 补写主线 ', source: 'ai',
      backfill: { kind: 'pre-era' }, generatedAt: '2026-11-20T22:10:00+08:00', items: [],
    }), 'utf8');
    fs.writeFileSync(path.join(dir, '2026-06-11.json'), JSON.stringify({
      date: '2026-06-11', overview: '自然生成', endedAt: '2026-06-11T09:02:00+08:00', items: [],
    }), 'utf8');

    const meta = readBriefingMeta(dir);
    const rebuilt = JSON.parse(JSON.stringify(buildIndex([
      { d: '2026-06-10', n: 9, b: 1000, ...briefIndexFlags(meta.get('2026-06-10')) },
      { d: '2026-06-11', n: 8, b: 900, ...briefIndexFlags(meta.get('2026-06-11')) },
    ], { generatedAt: '2026-11-20T22:20:00+08:00' })));

    const backfilled = rebuilt.days.find((x) => x.d === '2026-06-10');
    assert.equal(backfilled.hasBriefing, true);
    assert.equal(backfilled.briefBackfill, true);
    assert.equal(backfilled.briefAt, '2026-11-20T22:10:00+08:00');

    const natural = rebuilt.days.find((x) => x.d === '2026-06-11');
    assert.equal(natural.hasBriefing, true);
    assert.equal(natural.briefBackfill, undefined);
    assert.equal(natural.briefAt, '2026-06-11T09:02:00+08:00');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
