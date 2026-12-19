// tests/archive-rollover.test.mjs
// 离线回归：archive → history 滚动交接（不联网、不碰仓库真实数据，全部在临时目录里跑）。
//
// 覆盖的都是踩过的坑：重叠日 archive 只是占位（只补不覆盖）、archive 有整天空洞、
// 图谱门禁、幂等、dry-run、失败停在删除之前。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { ARCHIVE_KEEP_DAYS, parseArgs, run } from '../scripts/archive-rollover.mjs';

const NOW = Date.parse('2026-12-13T12:00:00+08:00');
const dayFile = (root, kind, day) => path.join(root, 'data', kind, `${day}.json`);

function tmpRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rollover-'));
  for (const d of ['archive', 'history', 'graph/day', 'briefings']) {
    fs.mkdirSync(path.join(root, 'data', d), { recursive: true });
  }
  return root;
}

const item = (id, ts, extra = {}) => ({
  id,
  ts,
  time: '2026-08-20 10:00',
  source: '华尔街见闻',
  channel: '宏观',
  title: `标题-${id}`,
  summary: `摘要-${id}`,
  url: `https://example.com/${id}`,
  kind: 'news',
  ...extra,
});

/** history 切片里的真实形态（单字母键）；undefined 字段在 JSON 里会被丢掉 */
const toSlice = (x) => ({
  i: x.id,
  t: x.title,
  s: x.summary || undefined,
  u: x.url || undefined,
  c: x.channel || undefined,
  o: x.source || undefined,
  k: x.kind === 'official' ? 'official' : undefined,
  p: x.ts > 0 ? x.ts : undefined,
});
const sliceItem = (id, ts, extra = {}) => toSlice(item(id, ts, extra));
/** 已是标题层的 history 条目（无摘要 s） */
const titleSliceItem = (id, ts, extra = {}) => {
  const o = toSlice(item(id, ts, extra));
  delete o.s;
  return o;
};

function writeArchiveDay(root, day, items) {
  fs.writeFileSync(dayFile(root, 'archive', day), JSON.stringify({ day, items }));
}
function writeHistoryDay(root, day, items) {
  fs.writeFileSync(dayFile(root, 'history', day), JSON.stringify({ v: 2, d: day, n: items.length, items }));
}
function writeGraphDay(root, day) {
  fs.writeFileSync(path.join(root, 'data', 'graph', 'day', `${day}.json`), JSON.stringify({ day, calcVersion: 'g1.0.0', themes: [], events: [] }));
}
function collectLogs() {
  const lines = [];
  const push = (s) => lines.push(String(s));
  return { lines, log: push, warn: push, errorLog: push };
}
const runAt = (root, argv) => {
  const l = collectLogs();
  return { rc: run({ root, argv: [...argv, '--now', '2026-12-13T12:00:00+08:00', '--no-search-index'], now: NOW, ...l }), ...l };
};
/** 不跳过检索分片重建，用来验证交接后 search-history 仍可搜到且字段为 6 字段 */
const runAtWithSearch = (root, argv) => {
  const l = collectLogs();
  return { rc: run({ root, argv: [...argv, '--now', '2026-12-13T12:00:00+08:00'], now: NOW, ...l }), ...l };
};

test('保留窗口默认 90 天，可用 --keep-days / ARCHIVE_KEEP_DAYS 覆盖', () => {
  assert.equal(ARCHIVE_KEEP_DAYS, 90);
  assert.equal(parseArgs([]).keepDays, 90);
  assert.equal(parseArgs(['--keep-days', '180']).keepDays, 180);
  assert.equal(parseArgs(['--keep-days=30']).keepDays, 30);
  assert.equal(parseArgs([], { ARCHIVE_KEEP_DAYS: '120' }).keepDays, 120);
  assert.throws(() => parseArgs(['--keep-days', '0']), /keep-days/);
  assert.throws(() => parseArgs(['--bogus']), /未知参数/);
});

test('archive 无到期日时完全不写盘', () => {
  const root = tmpRoot();
  writeArchiveDay(root, '2026-12-12', [item('a', 1797000000)]);
  const { rc, lines } = runAt(root, ['--keep-days', '3']);
  assert.equal(rc, 0);
  assert.match(lines.join('\n'), /无到期日/);
  assert.ok(fs.existsSync(dayFile(root, 'archive', '2026-12-12')));
  assert.ok(!fs.existsSync(path.join(root, 'data', 'index.json')));
});

test('重叠日 archive 更薄且 history 已是标题层：只删不写，history 一个字节都不动', () => {
  const root = tmpRoot();
  const hist = [titleSliceItem('a', 1797000300), titleSliceItem('b', 1797000200), titleSliceItem('c', 1797000100)];
  writeHistoryDay(root, '2026-08-20', hist);
  writeArchiveDay(root, '2026-08-20', [item('a', 1797000300), item('b', 1797000200)]);
  const beforeText = fs.readFileSync(dayFile(root, 'history', '2026-08-20'), 'utf8');

  const { rc, lines } = runAt(root, ['--keep-days', '3']);
  assert.equal(rc, 0, lines.join('\n'));
  assert.ok(!fs.existsSync(dayFile(root, 'archive', '2026-08-20')), '归档该删');
  assert.equal(fs.readFileSync(dayFile(root, 'history', '2026-08-20'), 'utf8'), beforeText, '已是标题层且归档更薄时不得无意义改写');
  assert.match(lines.join('\n'), /只删不写/);
});

test('重叠日 history 仍带摘要：到期转档时一并剥成标题层，条数与身份不变', () => {
  const root = tmpRoot();
  const hist = [sliceItem('a', 1797000300), sliceItem('b', 1797000200), sliceItem('c', 1797000100)];
  writeHistoryDay(root, '2026-08-20', hist);
  writeArchiveDay(root, '2026-08-20', [item('a', 1797000300), item('b', 1797000200)]);
  const beforeIds = hist.map((x) => x.i);

  const { rc, lines } = runAt(root, ['--keep-days', '3']);
  assert.equal(rc, 0, lines.join('\n'));
  assert.ok(!fs.existsSync(dayFile(root, 'archive', '2026-08-20')));
  const doc = JSON.parse(fs.readFileSync(dayFile(root, 'history', '2026-08-20'), 'utf8'));
  assert.deepEqual(doc.items.map((x) => x.i), beforeIds, '条数/顺序/身份不变');
  assert.ok(doc.items.every((x) => x.s === undefined && x.content === undefined), '到期后 history 必须是标题层');
  assert.equal(doc.items[0].t, '标题-a');
  assert.equal(doc.items[0].u, 'https://example.com/a');
  assert.match(lines.join('\n'), /去摘要 3/);
});

test('archive 更全：补进标题层切片，条数不少于 archive，只保留标题/来源/时间/链接等必需字段', () => {
  const root = tmpRoot();
  writeHistoryDay(root, '2026-10-01', [sliceItem('h1', 1790000000)]);
  const arch = [
    item('x1', 1790800300),
    item('x2', 1790800200, { source: '中国人民银行', channel: '央行', kind: 'official' }),
    item('x3', 1790800100, { channel: '' }),
    item('h1', 1790000000), // 与 history 重复
  ];
  writeArchiveDay(root, '2026-10-01', arch);

  const { rc, lines } = runAt(root, ['--keep-days', '3']);
  assert.equal(rc, 0, lines.join('\n'));
  assert.ok(!fs.existsSync(dayFile(root, 'archive', '2026-10-01')));

  const doc = JSON.parse(fs.readFileSync(dayFile(root, 'history', '2026-10-01'), 'utf8'));
  assert.equal(doc.d, '2026-10-01');
  assert.equal(doc.n, 4, '4 条（3 条新增 + 1 条原有）');
  assert.equal(doc.items.length, 4);

  const byId = new Map(doc.items.map((x) => [x.i, x]));
  assert.equal(byId.get('x1').u, 'https://example.com/x1');
  assert.equal(byId.get('x1').c, '宏观');
  assert.equal(byId.get('x1').o, '华尔街见闻');
  assert.equal(byId.get('x1').s, undefined, '标题层不写摘要');
  assert.equal(byId.get('x1').content, undefined, '标题层不写正文');
  assert.equal(byId.get('x1').p, 1790800300);
  assert.equal(byId.get('x2').k, 'official');
  assert.equal(byId.get('x2').o, '中国人民银行');
  assert.equal(byId.has('x3'), true);
  assert.equal(byId.get('x3').c, undefined, '空 channel 不补空字段');
  assert.equal(byId.get('h1').s, undefined, '旧 history 摘要也剥掉');
  // 按发布时间降序
  assert.deepEqual(doc.items.map((x) => x.i), ['x1', 'x2', 'x3', 'h1']);
  assert.ok(doc.items.every((x) => x.s === undefined && x.content === undefined), '全部条目必须是标题层');

  const idx = JSON.parse(fs.readFileSync(path.join(root, 'data', 'history', 'index.json'), 'utf8'));
  const row = idx.days.find((d) => d.d === '2026-10-01');
  assert.equal(row.n, 4);
  assert.equal(idx.total, 4);
  assert.equal(row.b, fs.statSync(dayFile(root, 'history', '2026-10-01')).size, '索引体积随标题层更新');
});

test('archive 有整天空洞也不影响交接（不做区间假设）', () => {
  const root = tmpRoot();
  writeArchiveDay(root, '2026-08-19', [item('a', 1797000300)]);
  writeArchiveDay(root, '2026-08-21', [item('b', 1797000200)]); // 08-20 没有归档文件
  writeHistoryDay(root, '2026-08-20', [sliceItem('c', 1797000100)]);

  const { rc } = runAt(root, ['--keep-days', '3']);
  assert.equal(rc, 0);
  assert.ok(!fs.existsSync(dayFile(root, 'archive', '2026-08-19')));
  assert.ok(!fs.existsSync(dayFile(root, 'archive', '2026-08-21')));
  assert.ok(fs.existsSync(dayFile(root, 'history', '2026-08-20')), '原本就有 history 的空洞日不该被动');

  const idx = JSON.parse(fs.readFileSync(path.join(root, 'data', 'history', 'index.json'), 'utf8'));
  assert.equal(idx.from, '2026-08-19');
  assert.equal(idx.to, '2026-08-21');
});

test('图谱门禁：保留窗口内缺当日图谱归档时拒绝删除', () => {
  const root = tmpRoot();
  writeGraphDay(root, '2026-12-11'); // 图谱最新日 → 保留窗口 2026-06-16..2026-12-11
  writeArchiveDay(root, '2026-08-20', [item('a', 1797000300)]);

  const blocked = runAt(root, ['--keep-days', '3']);
  assert.equal(blocked.rc, 0);
  assert.ok(fs.existsSync(dayFile(root, 'archive', '2026-08-20')), '门禁挡下就不能删');
  assert.match(blocked.lines.join('\n'), /图谱当日归档缺失/);

  writeGraphDay(root, '2026-08-20');
  const ok = runAt(root, ['--keep-days', '3']);
  assert.equal(ok.rc, 0, ok.lines.join('\n'));
  assert.ok(!fs.existsSync(dayFile(root, 'archive', '2026-08-20')));
});

test('保留窗口外的日子不再要求图谱归档（图谱早已裁掉）', () => {
  const root = tmpRoot();
  writeGraphDay(root, '2026-12-11');
  writeArchiveDay(root, '2026-01-05', [item('a', 1767000000)]);
  const { rc } = runAt(root, ['--keep-days', '3']);
  assert.equal(rc, 0);
  assert.ok(!fs.existsSync(dayFile(root, 'archive', '2026-01-05')));
});

test('图谱上线前的占位归档（archive 比 history 薄）放行，内容全在 history 里', () => {
  const root = tmpRoot();
  writeGraphDay(root, '2026-12-11');
  writeArchiveDay(root, '2026-08-20', [item('a', 1797000300), item('b', 1797000200)]);
  writeHistoryDay(root, '2026-08-20', [titleSliceItem('a', 1797000300), titleSliceItem('b', 1797000200), titleSliceItem('h3', 1797000100)]);
  const histBefore = fs.readFileSync(dayFile(root, 'history', '2026-08-20'), 'utf8');

  const { rc, lines } = runAt(root, ['--keep-days', '3']);
  assert.equal(rc, 0, lines.join('\n'));
  assert.ok(!fs.existsSync(dayFile(root, 'archive', '2026-08-20')));
  assert.equal(fs.readFileSync(dayFile(root, 'history', '2026-08-20'), 'utf8'), histBefore);
});

test('幂等：对同一批日子重复跑不会二次导出/二次删除', () => {
  const root = tmpRoot();
  writeArchiveDay(root, '2026-10-01', [item('a', 1790800300), item('b', 1790800200)]);
  const first = runAt(root, ['--keep-days', '3']);
  assert.equal(first.rc, 0, first.lines.join('\n'));
  const histAfterFirst = fs.readFileSync(dayFile(root, 'history', '2026-10-01'), 'utf8');
  const indexAfterFirst = fs.readFileSync(path.join(root, 'data', 'history', 'index.json'), 'utf8');

  const second = runAt(root, ['--keep-days', '3']);
  assert.equal(second.rc, 0);
  assert.match(second.lines.join('\n'), /无到期日/);
  assert.equal(fs.readFileSync(dayFile(root, 'history', '2026-10-01'), 'utf8'), histAfterFirst);
  assert.equal(fs.readFileSync(path.join(root, 'data', 'history', 'index.json'), 'utf8'), indexAfterFirst);
});

test('dry-run 只报告不写盘', () => {
  const root = tmpRoot();
  writeArchiveDay(root, '2026-10-01', [item('a', 1790800300)]);
  const { rc, lines } = runAt(root, ['--keep-days', '3', '--dry-run']);
  assert.equal(rc, 0);
  assert.ok(fs.existsSync(dayFile(root, 'archive', '2026-10-01')));
  assert.ok(!fs.existsSync(dayFile(root, 'history', '2026-10-01')));
  assert.match(lines.join('\n'), /将交接 2026-10-01/);
});

test('单次交接天数受 --max-days 限制，剩下的留在下一轮', () => {
  const root = tmpRoot();
  for (const d of ['2026-08-18', '2026-08-19', '2026-08-20']) writeArchiveDay(root, d, [item(`a-${d}`, 1797000300)]);
  const { rc } = runAt(root, ['--keep-days', '3', '--max-days', '2']);
  assert.equal(rc, 0);
  const left = ['2026-08-18', '2026-08-19', '2026-08-20'].filter((d) => fs.existsSync(dayFile(root, 'archive', d)));
  assert.equal(left.length, 1);
});

test('归档文件损坏时保留不删，且以 1 退出', () => {
  const root = tmpRoot();
  fs.writeFileSync(dayFile(root, 'archive', '2026-10-01'), '{ 不是 JSON');
  const { rc, lines } = runAt(root, ['--keep-days', '3']);
  assert.equal(rc, 1);
  assert.match(lines.join('\n'), /归档文件不可读/);
  assert.ok(fs.existsSync(dayFile(root, 'archive', '2026-10-01')));
});

test('交接后 archive ∪ history 日期集合与交接前完全一致（无缺口、无新增真相）', () => {
  const root = tmpRoot();
  const days = ['2026-07-01', '2026-07-02', '2026-07-04', '2026-07-05'];
  for (const d of days) writeArchiveDay(root, d, [item(`a-${d}`, 1797000300)]);
  writeHistoryDay(root, '2026-07-03', [sliceItem('h-0703', 1797000200)]);

  const unionBefore = new Set([
    ...days,
    ...fs.readdirSync(path.join(root, 'data', 'history')).map((f) => f.slice(0, 10)),
  ]);
  const { rc, lines } = runAt(root, ['--keep-days', '3']);
  assert.equal(rc, 0, lines.join('\n'));

  const archiveLeft = fs.readdirSync(path.join(root, 'data', 'archive')).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f));
  assert.equal(archiveLeft.length, 0);
  const unionAfter = new Set(fs.readdirSync(path.join(root, 'data', 'history')).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)));
  assert.deepEqual([...unionAfter].sort(), [...unionBefore].sort());
  assert.match(lines.join('\n'), /覆盖校验通过/);
});

test('重建的 data/index.json 与剩余归档对得上（字段集与采集器同口径）', () => {
  const root = tmpRoot();
  writeArchiveDay(root, '2026-12-12', [item('a', 1797000000), item('b', 1797000100)]);
  writeArchiveDay(root, '2026-10-01', [item('c', 1790800300)]);
  const { rc } = runAt(root, ['--keep-days', '3']);
  assert.equal(rc, 0);
  const idx = JSON.parse(fs.readFileSync(path.join(root, 'data', 'index.json'), 'utf8'));
  assert.deepEqual(idx.days.map((d) => d.day), ['2026-12-12']);
  assert.equal(idx.days[0].count, 2);
  assert.equal(idx.days[0].hasBriefing, false);
  assert.equal(idx.total, 2);
  assert.ok(typeof idx.generatedAt === 'string' && idx.generatedAt.endsWith('+08:00'));
});

test('转档不碰当天/保留窗口内的归档：快报依赖的当天正文完整保留', () => {
  const root = tmpRoot();
  // 2026-12-13 今天；keep-days=3 ⇒ keepFrom=12-11；只有 12-10 及更早到期
  const fullToday = item('today', 1797130000, { summary: '当天摘要', content: '当天正文' });
  const fullBoundary = item('boundary', 1797030000, { summary: '边界摘要', content: '边界正文' });
  writeArchiveDay(root, '2026-12-13', [fullToday]);
  writeArchiveDay(root, '2026-12-11', [fullBoundary]);
  writeArchiveDay(root, '2026-12-10', [item('old', 1796940000, { summary: '旧摘要', content: '旧正文' })]);
  const todayBefore = fs.readFileSync(dayFile(root, 'archive', '2026-12-13'), 'utf8');
  const boundBefore = fs.readFileSync(dayFile(root, 'archive', '2026-12-11'), 'utf8');

  const { rc, lines } = runAt(root, ['--keep-days', '3']);
  assert.equal(rc, 0, lines.join('\n'));
  assert.equal(fs.readFileSync(dayFile(root, 'archive', '2026-12-13'), 'utf8'), todayBefore, '当天归档不得被改');
  assert.equal(fs.readFileSync(dayFile(root, 'archive', '2026-12-11'), 'utf8'), boundBefore, '窗口内归档不得被改');
  const todayDoc = JSON.parse(fs.readFileSync(dayFile(root, 'archive', '2026-12-13'), 'utf8'));
  assert.equal(todayDoc.items[0].content, '当天正文');
  assert.ok(!fs.existsSync(dayFile(root, 'archive', '2026-12-10')), '到期日归档应删除');
  const hist = JSON.parse(fs.readFileSync(dayFile(root, 'history', '2026-12-10'), 'utf8'));
  assert.equal(hist.items[0].s, undefined);
  assert.equal(hist.items[0].content, undefined);
});

test('交接后重建检索分片：历史条目仍可搜，字段保持 6 字段、条数不变', () => {
  const root = tmpRoot();
  writeArchiveDay(root, '2026-10-01', [
    item('s1', 1790800300, { summary: '将被剥掉的摘要', content: '将被剥掉的正文' }),
    item('s2', 1790800200, { source: '中国人民银行', channel: '央行', kind: 'official' }),
  ]);
  writeHistoryDay(root, '2026-10-01', [sliceItem('h1', 1790800100)]);
  const beforeIds = ['s1', 's2', 'h1'];

  const { rc, lines } = runAtWithSearch(root, ['--keep-days', '3']);
  assert.equal(rc, 0, lines.join('\n'));
  const hist = JSON.parse(fs.readFileSync(dayFile(root, 'history', '2026-10-01'), 'utf8'));
  assert.deepEqual(hist.items.map((x) => x.i), beforeIds);

  const man = JSON.parse(fs.readFileSync(path.join(root, 'data', 'search-history', 'manifest.json'), 'utf8'));
  assert.ok(man.total >= 3, '检索分片必须包含刚交接的条目');
  assert.ok(man.chunks.some((c) => c.m === '2026-10'), '应有 2026-10 月分片');
  const chunk = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(root, 'data', 'search-history', '2026-10.json.gz'))).toString('utf8'));
  const byId = new Map(chunk.items.map((x) => [x.id, x]));
  for (const id of beforeIds) {
    assert.ok(byId.has(id), `检索缺少 ${id}`);
    assert.deepEqual(Object.keys(byId.get(id)).sort(), ['id', 'source', 'time', 'title', 'ts', 'url']);
    assert.equal(byId.get(id).summary, undefined);
  }
  assert.equal(byId.get('s1').url, 'https://example.com/s1');
  assert.equal(byId.get('s1').title, '标题-s1');
  assert.equal(byId.get('s2').source, '中国人民银行');
});
