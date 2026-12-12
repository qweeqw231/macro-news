// tests/graph-archive.test.mjs
// 3.10.0：图谱归档层的不变量（write-once / recheck / 保留窗口 / 补写 / 索引 / 粒度开关）。
//
// 全部在**临时目录**里跑 scripts/build-graph.mjs 的 run()：不碰真实仓库的 data/，
// 夹具自己造（docs/test-conventions.md §3.1）。唯一读真实仓库的两条是「结构没坏」型断言，
// 不钉任何随日期漂移的数字。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { addDays } from '../src/news-day.mjs';
import { INSTRUMENTS } from '../src/graph-transmissions.mjs';
import { CALC_VERSION, RETENTION_DAYS } from '../src/graph-build.mjs';
import { parseArgs, run, targetDays } from '../scripts/build-graph.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse('2026-12-12T09:10:00+08:00');   // 定时任务的时刻
const silent = () => {};
const runIn = (root, argv, now = NOW) => run({ root, argv, now, log: silent, error: silent });

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'macro-graph-'));
  fs.mkdirSync(path.join(root, 'data', 'archive'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data', 'kline'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data', 'macro'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data', 'quotes.json'), JSON.stringify({
    generatedAt: 'x',
    quotes: INSTRUMENTS.filter((d) => d.series === 'kline').map((d) => ({ key: d.key, name: `名-${d.key}` })),
  }));
  // 日线覆盖 2026-06-01 ~ 2026-12-12（保留窗口测试要用到 6 月的日期）
  const dates = [];
  for (let i = 200; i >= 0; i--) dates.push(addDays('2026-12-12', -i));
  for (const def of INSTRUMENTS) {
    const bars = dates.map((t, i) => ({ t, c: 100 * (1 + 0.01 * ((i + def.key.length) % 5)) }));
    const rel = def.series === 'macro'
      ? ['data', 'macro', `${def.key}.json`]
      : ['data', 'kline', `${def.key}.json`];
    fs.writeFileSync(path.join(root, ...rel), JSON.stringify({
      key: def.key,
      name: `序列-${def.key}`,
      bars: def.series === 'macro'
        ? bars.map((b) => ({ t: b.t, v: b.c }))
        : bars.map((b) => ({ t: b.t, o: b.c, c: b.c, h: b.c, l: b.c, v: 1 })),
    }));
  }
  return root;
}

function writeArchiveDay(root, day, { items = 3, title = '央行降准' } = {}) {
  const startSec = Math.floor(Date.parse(`${day}T00:00:00Z`) / 1000);
  const list = Array.from({ length: items }, (_, i) => ({
    id: `${day}-${i}`,
    ts: startSec + i * 3600,
    time: `${day}T09:00:00.000+08:00`,
    source: ['甲源', '乙源'][i % 2],
    title: `${title} ${i}`,
    summary: '',
    url: `https://example.com/${day}/${i}`,
  }));
  fs.writeFileSync(path.join(root, 'data', 'archive', `${day}.json`), JSON.stringify({ day, items: list }));
}

const dayFile = (root, day) => path.join(root, 'data', 'graph', 'day', `${day}.json`);
const indexFile = (root) => path.join(root, 'data', 'graph', 'index.json');
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const tmpLeftovers = (root) => {
  const out = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.tmp')) out.push(p);
    }
  };
  walk(path.join(root, 'data', 'graph'));
  return out;
};

// ── 目标日 ────────────────────────────────────────────────────────────────
test('无参数 = 刚结束的新闻日；--backfill N = 以它结尾的最近 N 个完整新闻日', () => {
  assert.deepEqual(targetDays({ opts: parseArgs([]), now: NOW }), ['2026-12-11']);
  assert.deepEqual(targetDays({ opts: parseArgs(['--backfill', '3']), now: NOW }), ['2026-12-11', '2026-12-10', '2026-12-09']);
  assert.deepEqual(targetDays({ opts: parseArgs(['--day', '2026-01-01']), now: NOW }), ['2026-01-01']);
  assert.deepEqual(targetDays({ opts: parseArgs(['--recheck', '2026-01-01', '--reason', 'x']), now: NOW }), ['2026-01-01']);
  // 08:00 之前（07:00）新闻日还没翻页：刚结束的是 12-10，而不是 12-11
  assert.deepEqual(targetDays({ opts: parseArgs([]), now: Date.parse('2026-12-12T07:00:00+08:00') }), ['2026-12-10']);
});

// ── write-once ────────────────────────────────────────────────────────────
test('write-once：已归档的日再跑不改写（内容与 mtime 都不变），即使输入变了', () => {
  const root = makeRoot();
  writeArchiveDay(root, '2026-12-11');
  const r1 = runIn(root, []);
  assert.deepEqual(r1.written, ['2026-12-11']);
  assert.equal(r1.exitCode, 0);
  const before = { sha: sha(dayFile(root, '2026-12-11')), mtime: fs.statSync(dayFile(root, '2026-12-11')).mtimeMs };

  // 模拟数据修复：输入变了，重跑也必须跳过
  writeArchiveDay(root, '2026-12-11', { items: 9, title: '关税' });
  const r2 = runIn(root, [], NOW + 3600000);
  assert.deepEqual(r2.written, []);
  assert.deepEqual(r2.skipped, ['2026-12-11']);
  assert.equal(sha(dayFile(root, '2026-12-11')), before.sha);
  assert.equal(fs.statSync(dayFile(root, '2026-12-11')).mtimeMs, before.mtime);
  assert.deepEqual(tmpLeftovers(root), [], '原子写不应留下 *.tmp');
});

test('--recheck 是唯一改写入口：必须带 --reason，保留原 archivedAt，写入 recheckedAt / recheckReason', () => {
  const root = makeRoot();
  writeArchiveDay(root, '2026-12-11');
  runIn(root, []);
  const first = readJson(dayFile(root, '2026-12-11'));
  const firstSha = sha(dayFile(root, '2026-12-11'));

  // 不带 --reason：拒绝执行，文件不动
  const bad = runIn(root, ['--recheck', '2026-12-11'], NOW + 1000);
  assert.equal(bad.exitCode, 1);
  assert.equal(sha(dayFile(root, '2026-12-11')), firstSha);
  assert.equal(readJson(dayFile(root, '2026-12-11')).recheckedAt, undefined);

  // 带 --reason：改写
  writeArchiveDay(root, '2026-12-11', { items: 6, title: '关税' });
  const ok = runIn(root, ['--recheck', '2026-12-11', '--reason', '词表补词后重算'], NOW + 7200000);
  assert.equal(ok.exitCode, 0);
  const after = readJson(dayFile(root, '2026-12-11'));
  assert.equal(after.archivedAt, first.archivedAt, 'archivedAt 必须保留原值');
  assert.equal(after.meta.archivedAt, first.archivedAt);
  assert.equal(after.recheckedAt, '2026-12-12T11:10:00+08:00');
  assert.equal(after.recheckReason, '词表补词后重算');
  assert.notEqual(after.generatedAt, first.generatedAt);
  // 重算确实生效：输入变了，主题也变了
  assert.deepEqual(after.themes.map((t) => t.key), ['tariff']);
});

test('--recheck 一个没归档过的日子：失败、不产出文件', () => {
  const root = makeRoot();
  writeArchiveDay(root, '2026-12-11');
  const r = runIn(root, ['--recheck', '2026-12-11', '--reason', 'x']);
  assert.equal(r.exitCode, 1);
  assert.deepEqual(r.failed, ['2026-12-11']);
  assert.ok(!fs.existsSync(dayFile(root, '2026-12-11')));
});

// ── 补写 ──────────────────────────────────────────────────────────────────
test('--backfill N 只补缺失日：已有的跳过，缺的补上', () => {
  const root = makeRoot();
  for (const d of ['2026-12-09', '2026-12-10', '2026-12-11']) writeArchiveDay(root, d);
  runIn(root, ['--day', '2026-12-09']);
  runIn(root, ['--day', '2026-12-10']);
  const r = runIn(root, ['--backfill', '3']);
  assert.deepEqual(r.written, ['2026-12-11']);
  assert.deepEqual(r.skipped, ['2026-12-10', '2026-12-09']);
  assert.equal(r.exitCode, 0);
});

test('补写字段：生成日 > 归档日 ⇒ backfill true + backfillAt 非空；同日 ⇒ false + null', () => {
  const root = makeRoot();
  writeArchiveDay(root, '2026-12-11');
  writeArchiveDay(root, '2026-12-12');           // 今天的新闻日（还没收口）
  runIn(root, ['--day', '2026-12-11']);
  runIn(root, ['--day', '2026-12-12']);
  const y = readJson(dayFile(root, '2026-12-11'));
  assert.equal(y.backfill, true);
  assert.equal(typeof y.backfillAt, 'string');
  assert.equal(y.meta.backfill, true);
  assert.equal(y.meta.backfillAt, y.backfillAt);
  const t = readJson(dayFile(root, '2026-12-12'));
  assert.equal(t.backfill, false);
  assert.equal(t.backfillAt, null);
  assert.equal(t.meta.backfill, false);
  assert.equal(t.meta.backfillAt, null);
});

test('部署期只补洞：已有 3 天 + 缺 1 天 ⇒ 只新增缺的那天，其余文件哈希不变', () => {
  const root = makeRoot();
  for (const d of ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']) writeArchiveDay(root, d);
  for (const d of ['2026-12-08', '2026-12-09', '2026-12-10']) runIn(root, ['--day', d]);
  const before = new Map(['2026-12-08', '2026-12-09', '2026-12-10'].map((d) => [dayFile(root, d), sha(dayFile(root, d))]));
  const r = runIn(root, ['--backfill', '3']);   // pages.yml 那一步
  assert.deepEqual(r.written, ['2026-12-11']);
  for (const [f, h] of before) assert.equal(sha(f), h, `${path.basename(f)} 不应被改写`);
});

// ── 索引 ──────────────────────────────────────────────────────────────────
test('索引：items 倒序、latest、calcVersions 计数、bytes 与实际文件大小一致', () => {
  const root = makeRoot();
  for (const d of ['2026-12-09', '2026-12-10', '2026-12-11']) writeArchiveDay(root, d);
  runIn(root, ['--backfill', '3']);
  const idx = readJson(indexFile(root));
  const items = idx.granularities.day.items;
  assert.deepEqual(items.map((e) => e.day), ['2026-12-11', '2026-12-10', '2026-12-09']);
  assert.equal(idx.granularities.day.latest, '2026-12-11');
  assert.deepEqual(idx.calcVersions, { [CALC_VERSION]: 3 });
  for (const e of items) {
    assert.equal(e.status, 'ok');
    assert.equal(e.file, `${e.day}.json`);
    assert.equal(e.bytes, fs.statSync(dayFile(root, e.day)).size);
    assert.equal(e.calcVersion, CALC_VERSION);
    assert.equal(e.backfill, true);
    assert.equal(typeof e.archivedAt, 'string');
  }
  assert.deepEqual(tmpLeftovers(root), []);
});

test('索引：四组粒度恒在，只有 day 启用（未实现的粒度不出现入口）', () => {
  const root = makeRoot();
  writeArchiveDay(root, '2026-12-11');
  runIn(root, []);
  const idx = readJson(indexFile(root));
  assert.deepEqual(Object.keys(idx.granularities), ['day', 'week', 'month', 'year']);
  assert.equal(idx.granularities.day.enabled, true);
  assert.equal(idx.granularities.day.retention, RETENTION_DAYS);
  for (const g of ['week', 'month', 'year']) {
    assert.equal(idx.granularities[g].enabled, false);
    assert.deepEqual(idx.granularities[g].items, []);
  }
});

test('粒度开关：--granularity week 退出码 2 且不写任何文件', () => {
  const root = makeRoot();
  writeArchiveDay(root, '2026-12-11');
  const r = runIn(root, ['--granularity', 'week']);
  assert.equal(r.exitCode, 2);
  assert.deepEqual(r.written, []);
  assert.ok(!fs.existsSync(path.join(root, 'data', 'graph')), '未实现的粒度不能产出空文件或目录');
  // 默认 day 照常
  const ok = runIn(root, ['--granularity', 'day']);
  assert.equal(ok.exitCode, 0);
  assert.ok(fs.existsSync(dayFile(root, '2026-12-11')));
});

// ── 保留窗口 ──────────────────────────────────────────────────────────────
test('保留窗口：写 181 天 ⇒ 最旧一天被删除，索引里该日 status=pruned 且 file=null', () => {
  const root = makeRoot();
  const days = [];
  for (let i = 0; i < 181; i++) days.push(addDays('2026-12-11', -i));
  for (const d of days) writeArchiveDay(root, d);
  const r = runIn(root, ['--backfill', '181']);
  assert.equal(r.written.length, 181);
  const oldest = days[days.length - 1];
  assert.deepEqual(r.pruned, [oldest]);
  assert.ok(!fs.existsSync(dayFile(root, oldest)), '超出窗口的日文件应从工作树删除');
  const idx = readJson(indexFile(root));
  const items = idx.granularities.day.items;
  assert.equal(items.length, 181, '索引条目不删（页面据此置灰）');
  const pruned = items.find((e) => e.day === oldest);
  assert.equal(pruned.status, 'pruned');
  assert.equal(pruned.file, null);
  assert.equal(pruned.bytes, null);
  assert.equal(items.filter((e) => e.status !== 'pruned').length, 180);
  assert.equal(fs.readdirSync(path.join(root, 'data', 'graph', 'day')).filter((f) => f.endsWith('.json')).length, 180);
  assert.equal(idx.granularities.day.latest, '2026-12-11');
  assert.equal(idx.calcVersions[CALC_VERSION], 180, 'pruned 没有文件，不计入口径版本统计');
  // 再跑一次：pruned 条目留在索引里，不会因为文件没了而消失
  const again = runIn(root, ['--backfill', '3']);
  assert.equal(again.exitCode, 0);
  assert.equal(readJson(indexFile(root)).granularities.day.items.length, 181);
});

// ── 失败与参数 ────────────────────────────────────────────────────────────
test('单日失败：跳过该日、不写半成品、其它日照常，进程以 1 退出', () => {
  const root = makeRoot();
  writeArchiveDay(root, '2026-12-10');           // 12-11 的归档故意缺失
  const r = runIn(root, ['--backfill', '2']);
  assert.deepEqual(r.written, ['2026-12-10']);
  assert.deepEqual(r.failed, ['2026-12-11']);
  assert.equal(r.exitCode, 1);
  assert.ok(!fs.existsSync(dayFile(root, '2026-12-11')));
  assert.ok(fs.existsSync(dayFile(root, '2026-12-10')));
  assert.deepEqual(tmpLeftovers(root), []);
});

test('--dry-run：只打印，不写任何文件', () => {
  const root = makeRoot();
  writeArchiveDay(root, '2026-12-11');
  const r = runIn(root, ['--dry-run']);
  assert.deepEqual(r.written, ['2026-12-11']);
  assert.equal(r.indexWritten, false);
  assert.ok(!fs.existsSync(path.join(root, 'data', 'graph')));
});

test('参数校验：非法日期 / 未知参数 / 互斥组合都以 1 退出且不写盘', () => {
  const root = makeRoot();
  writeArchiveDay(root, '2026-12-11');
  for (const argv of [
    ['--day', '2026-13-45'],
    ['--backfill', '-1'],
    ['--backfill', 'x'],
    ['--day', '2026-12-11', '--backfill', '3'],
    ['--recheck', '2026-12-11'],
    ['--granularity', 'hour'],
    ['--nope'],
  ]) {
    const r = runIn(root, argv);
    assert.equal(r.exitCode, 1, `${argv.join(' ')} 应以 1 退出`);
    assert.deepEqual(r.written, []);
  }
  assert.ok(!fs.existsSync(path.join(root, 'data', 'graph')));
});

// ── 真实仓库（只读、结构型断言）──────────────────────────────────────────
test('真实仓库：data/graph 里的归档与索引结构自洽（不钉条数）', { skip: !fs.existsSync(path.join(ROOT, 'data', 'graph', 'index.json')) }, () => {
  const idx = readJson(path.join(ROOT, 'data', 'graph', 'index.json'));
  assert.deepEqual(Object.keys(idx.granularities), ['day', 'week', 'month', 'year']);
  assert.equal(idx.granularities.day.enabled, true);
  const items = idx.granularities.day.items;
  assert.ok(items.length > 0, '至少有一个归档日');
  const sorted = [...items].map((e) => e.day).sort().reverse();
  assert.deepEqual(items.map((e) => e.day), sorted, 'items 必须按日倒序');
  assert.equal(idx.granularities.day.latest, (items.find((e) => e.file) || {}).day);
  const counts = {};
  for (const e of items) {
    if (!e.file) {
      assert.equal(e.status, 'pruned');
      continue;
    }
    const f = path.join(ROOT, 'data', 'graph', 'day', e.file);
    assert.ok(fs.existsSync(f), `索引指向的文件不存在：${e.file}`);
    assert.equal(e.bytes, fs.statSync(f).size, `${e.file} 的 bytes 与实际大小不一致`);
    const doc = readJson(f);
    assert.equal(doc.day, e.day);
    assert.equal(doc.calcVersion, e.calcVersion);
    assert.equal(doc.archivedAt, e.archivedAt);
    assert.equal(doc.backfill, e.backfill);
    assert.equal(e.status, doc.meta.degraded.length ? 'degraded' : 'ok');
    counts[e.calcVersion] = (counts[e.calcVersion] || 0) + 1;
  }
  assert.deepEqual(idx.calcVersions, counts);
  // 归档必须是紧凑的一行（便于 diff 与 delta）
  for (const e of items.filter((x) => x.file)) {
    const raw = fs.readFileSync(path.join(ROOT, 'data', 'graph', 'day', e.file), 'utf8');
    assert.equal(raw.trimEnd().split('\n').length, 1, `${e.file} 应为单行紧凑 JSON`);
  }
});
