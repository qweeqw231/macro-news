// tests/search-history.test.mjs
// 2.22.0：全部历史检索（按月分片）的构建、合并与「范围不回退」断言。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { buildHotSearchDoc } from '../src/search-index.mjs';
import { buildSearchHistory } from '../scripts/build-search-history.mjs';
import {
  HISTORY_SEARCH_VERSION,
  CHUNK_MAX_GZIP,
  HOT_WINDOW_DAYS,
  monthOf,
  groupByMonth,
  historyItemToSearch,
  buildChunk,
  buildManifest,
  monthsDesc,
  mergeResults,
  validateChunk,
  toSearchItem,
  hotCutoff,
} from '../src/search-history.mjs';
import { SEARCH_WINDOW_DAYS, searchCutoff, compactSearchItem } from '../src/search-window.mjs';
import { addDays } from '../src/news-day.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const WEB = require('../assets/search-history.js');
const readJSON = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
const DATA = path.join(ROOT, 'data');
// 2.33.1：search.json 不再进 git，测试改为调用与部署同一套构建函数
const buildDoc = () =>
  buildHotSearchDoc({ dataDir: DATA, now: Date.now(), generatedAt: new Date().toISOString() }).doc;

test('historyItemToSearch：单字母键 → search.json 同构 6 字段', () => {
  const it = { i: 'abc', t: '标题', u: 'https://x/1', o: '中新网', p: 1789444800 };
  const x = historyItemToSearch(it);
  assert.deepEqual(Object.keys(x).sort(), ['id', 'source', 'time', 'title', 'ts', 'url']);
  assert.equal(x.id, 'abc');
  assert.equal(x.ts, 1789444800);
  assert.equal(x.time, '2026-09-15T12:00:00+08:00');
  assert.equal(x.title, '标题');
  assert.deepEqual(Object.keys(compactSearchItem({ id: 'a' })).sort(), Object.keys(x).sort());
});

test('hotCutoff：热段 = 今天 + 前 6 个新闻日（共 7 天）', () => {
  assert.equal(HOT_WINDOW_DAYS, 7);
  assert.equal(hotCutoff(Date.parse('2026-11-05T02:00:00Z')), '2026-10-30');
});

test('toSearchItem：history 单字母键与 archive 全字段都归一到 6 字段', () => {
  const h = toSearchItem({ i: 'a', p: 1789444800, t: 'T', o: 'S', u: 'u' });
  const a = toSearchItem({ id: 'b', ts: 1789444800, time: 'x', source: 'S', title: 'T', url: 'u', content: '正文' });
  assert.deepEqual(Object.keys(h).sort(), Object.keys(a).sort());
  assert.equal(a.id, 'b');
  assert.equal(a.ts, 1789444800);
  assert.equal(a.content, undefined);
});

test('groupByMonth：按月分组、月内按 ts 倒序', () => {
  const map = groupByMonth([
    { day: '2026-08-17', items: [{ i: 'a', t: 'A', p: 100 }, { i: 'b', t: 'B', p: 300 }] },
    { day: '2026-08-18', items: [{ i: 'c', t: 'C', p: 200 }] },
    { day: '2026-09-01', items: [{ i: 'd', t: 'D', p: 50 }] },
  ]);
  assert.deepEqual([...map.keys()], ['2026-08', '2026-09']);
  assert.deepEqual(map.get('2026-08').map((x) => x.id), ['b', 'c', 'a']);
  assert.equal(monthOf('2026-08-17'), '2026-08');
});

test('buildChunk / buildManifest：条数自洽、月份从新到旧', () => {
  const aug = buildChunk('2026-08', [{ id: 'a', ts: 1, title: 't', time: '', source: '', url: '' }]);
  const sep = buildChunk('2026-09', []);
  const man = buildManifest(
    [
      { m: '2026-08', n: aug.n, bytes: 10 },
      { m: '2026-09', n: 0, bytes: 2 },
    ],
    { from: '2026-08-01', to: '2026-09-30' }
  );
  assert.equal(aug.v, HISTORY_SEARCH_VERSION);
  assert.equal(man.total, 1);
  assert.deepEqual(monthsDesc(man), ['2026-09', '2026-08']);
  assert.deepEqual(WEB.monthsDesc(man), monthsDesc(man));
  assert.equal(WEB.chunkUrl('2026-08'), 'search-history/2026-08.json.gz');
});

test('validateChunk：拒绝重复 id / 条数不一致 / 缺字段', () => {
  const ok = { v: HISTORY_SEARCH_VERSION, m: '2026-08', n: 1, items: [{ id: 'a', ts: 1, title: 't' }] };
  assert.equal(validateChunk(ok), '');
  assert.equal(validateChunk({ ...ok, n: 2 }), 'count');
  assert.equal(validateChunk({ ...ok, m: 'x' }), 'month');
  assert.equal(validateChunk({ ...ok, items: [{ id: 'a', ts: 1 }, { id: 'a', ts: 2 }] , n: 2 }), 'field');
  const dup = { ...ok, n: 2, items: [{ id: 'a', ts: 1, title: 't' }, { id: 'a', ts: 2, title: 'u' }] };
  assert.equal(validateChunk(dup), 'duplicate');
  // 3.19.1：ts 不再是硬要求——标题层条目允许没有发布时间（2026-12-31 事故：
  //   一条 ts=0 的旧闻把 2026-10 整个分片判废，采集链路停摆 6 小时）。
  //   id / title 仍然缺一不可。
  assert.equal(
    validateChunk({ ...ok, items: [{ id: 'a', ts: 0, title: '无时间戳' }], n: 1 }),
    '',
    'ts=0 但 id/title 齐全的条目必须放行',
  );
  assert.equal(validateChunk({ ...ok, items: [{ id: '', ts: 1, title: 't' }], n: 1 }), 'field');
  assert.equal(validateChunk({ ...ok, items: [{ id: 'a', ts: 1, title: '' }], n: 1 }), 'field');
});

test('mergeResults：近期在前、历史追加、id/url 去重（web 与 src 行为一致）', () => {
  const recent = [{ id: 'a', url: 'u1', title: 'A' }, { id: 'b', url: 'u2', title: 'B' }];
  const hist = [{ id: 'c', url: 'u3', title: 'C' }, { id: 'a', url: 'u1', title: 'A' }, { url: 'u2', id: '', title: 'B' }];
  for (const fn of [mergeResults, WEB.mergeResults]) {
    const out = fn(recent, hist);
    assert.deepEqual(out.map((x) => x.id || x.url), ['a', 'b', 'c']);
  }
  // 近期结果原样保留：数据里本来就有重复 id 时也不得在这里删（否则「历史追加」会变负数）
  const dupRecent = [{ id: 'a', url: 'u1' }, { id: 'a', url: 'u1' }];
  for (const fn of [mergeResults, WEB.mergeResults]) {
    const out = fn(dupRecent, [{ id: 'a', url: 'u1' }, { id: 'z', url: 'uz' }]);
    assert.deepEqual(out.map((x) => x.id), ['a', 'a', 'z']);
  }
});

test('window 常量不回退：仍为 62 天，且 search.json 不混入窗口外条目', () => {
  assert.equal(SEARCH_WINDOW_DAYS, 62);
  const s = buildDoc();
  assert.equal(s.windowDays, SEARCH_WINDOW_DAYS);
  const cutoff = searchCutoff(Date.now());
  const guard = addDays(cutoff, -1);
  const day = (ts) => new Date(ts * 1000).toISOString().slice(0, 10); // 新闻日 = UTC 日期
  // 窗口前一天是已知的跨日残留（2.4.19 之前按自然日归档，未搬动），只允许边界日少量存在
  const outside = s.items.filter((x) => day(x.ts) < guard);
  assert.equal(outside.length, 0, `search.json 混入 ${outside.length} 条窗口外条目`);
  const boundary = s.items.filter((x) => day(x.ts) === guard);
  assert.ok(boundary.length < 50, `边界日跨日残留 ${boundary.length} 条，超出已知范围`);
});

test('manifest 覆盖 history 全部月份（+archive 补录），分片自洽且不含热段日期', () => {
  // 2.33.1：分片不再进 git，改为在临时目录按部署流程重建后校验
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'macro-search-'));
  try {
    const rc = buildSearchHistory({
      dataDir: DATA,
      outDir: tmp,
      generatedAt: new Date().toISOString(),
    });
    assert.equal(rc, 0, '分片构建失败');
    const man = JSON.parse(fs.readFileSync(path.join(tmp, 'manifest.json'), 'utf8'));
    const hist = readJSON('data/history/index.json');
    const histMonths = [...new Set(hist.days.map((d) => d.d.slice(0, 7)))].sort();
    const months = man.chunks.map((c) => c.m).sort();
    for (const m of histMonths) assert.ok(months.includes(m), `manifest 缺 ${m} 月分片`);
    // 2.30.0：热段（最近 7 个新闻日）由 search.json 承担，分片从它前一天往前覆盖
    assert.equal(man.hot.days, HOT_WINDOW_DAYS);
    assert.equal(addDays(man.hot.to, -(HOT_WINDOW_DAYS - 1)), man.hot.from);
    assert.ok(man.total >= hist.total, '分片条数少于 history：archive 补录没进来');
    assert.equal(man.to, addDays(man.hot.from, -1), 'manifest.to 应为热段前一天');

    let sum = 0;
    const ids = new Set();
    let dup = 0;
    const files = fs.readdirSync(tmp);
    assert.equal(
      files.filter((f) => f.endsWith('.json.gz')).length,
      man.chunks.length,
      '每月必须有一个 .json.gz 分片'
    );
    // 2026-12-13：默认只发 .gz。未压缩分片若还留在目录里，capacity 会把两份体积都算进去
    assert.deepEqual(
      files.filter((f) => f.endsWith('.json') && f !== 'manifest.json'),
      [],
      '默认不应再产出未压缩分片（需要时用 --emit-json）'
    );
    for (const c of man.chunks) {
      const file = path.join(tmp, `${c.m}.json.gz`);
      const raw = zlib.gunzipSync(fs.readFileSync(file));
      const doc = JSON.parse(raw.toString('utf8'));
      // gunzip 出来的必须是构建时那份原文（不是「解析后重排」的另一份 JSON）
      assert.equal(raw.toString('utf8'), JSON.stringify(doc), `${c.m} 解压后与原文不一致`);
      assert.equal(validateChunk(doc), '', `${c.m} 分片校验失败`);
      assert.equal(doc.n, c.n);
      assert.equal(doc.n, doc.items.length);
      assert.ok(fs.statSync(file).size <= CHUNK_MAX_GZIP, `${c.m} gzip ${fs.statSync(file).size} 超上限`);
      for (const it of doc.items) {
        const day = new Date(it.ts * 1000).toISOString().slice(0, 10); // 新闻日 = UTC 日期
        assert.ok(day < man.hot.from, `${c.m} 混入热段日期 ${day}`);
        if (ids.has(it.id)) dup++;
        ids.add(it.id);
      }
      sum += doc.n;
    }
    assert.equal(sum, man.total);
    assert.equal(dup, 0, `分片之间存在 ${dup} 个重复 id`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('D：search.json 对「页面走 history」的日期取切片条目，且复用同一阈值', () => {
  // 2.33.1：热段构建在 src/search-index.mjs，采集与部署共用
  const src = fs.readFileSync(path.join(ROOT, 'src/search-index.mjs'), 'utf8');
  assert.match(src, /historyItemToSearch/);
  assert.match(src, /decideDaySource\(\{ archiveCount: d\.items\.length, historyCount: h \}\)/);
  assert.match(src, /fromHistory: searchFromHistory/);

  const s = buildDoc();
  const idx = readJSON('data/index.json');
  const hist = readJSON('data/history/index.json');
  const archCount = new Map(idx.days.map((d) => [d.day, d.count]));
  const histCount = new Map(hist.days.map((d) => [d.d, d.n]));
  const should = [...histCount.keys()].filter((d) => d >= s.from && (histCount.get(d) > (archCount.get(d) || 0) || (archCount.get(d) || 0) < 20));
  // 至少当天窗口里的 09-15~09-18 必须按 history 取；只断言与索引声明的天数一致
  assert.equal(s.fromHistory, should.length, `fromHistory=${s.fromHistory} 期望 ${should.length}`);
});

test('前端接线：历史检索脚本已加载、版本串一致、不修改 search.json 生成范围', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.match(html, /assets\/search-history\.js\?v=(\w+)/);
  const v = html.match(/assets\/search-history\.js\?v=(\w+)/)[1];
  assert.match(html, new RegExp(`assets/app\\.js\\?v=${v}`));
  const app = fs.readFileSync(path.join(ROOT, 'assets/app.js'), 'utf8');
  assert.match(app, /MacroSearchHistory/);
  assert.match(app, /runHistorySearch/);
  assert.match(app, /item-src hist/);
});

test('2.22.1 默认只扫最近 3 个月：常量、按钮接线、全部月份语义保留', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const app = fs.readFileSync(path.join(ROOT, 'assets/app.js'), 'utf8');
  // 默认档位常量，改动要同步改本测试（不允许悄悄改成 12 个月）
  assert.match(app, /const HIST_RECENT_N = 3;/);
  assert.match(app, /const HIST_RECENT = '__recent';/);
  // 主按钮与下拉默认走「最近 N 个月」，不是 __all
  assert.match(app, /\$\('#qHistBtn'\)\.onclick = \(\) => runHistorySearch\(\$\('#qHistMonth'\)\.value \|\| HIST_RECENT\)/);
  assert.doesNotMatch(app, /runHistorySearch\(\$\('#qHistMonth'\)\.value \|\| HIST_ALL\)/);
  // 显式选「全部月份」仍是一次扫全量（不留尾、不出「继续扫描」）
  assert.match(app, /scope === HIST_ALL \? all/);
  assert.match(app, /HIST\.more = scope === HIST_RECENT \? all\.slice\(HIST_RECENT_N\) : \[\]/);
  // 「继续扫描更早」按钮存在且接线
  assert.match(html, /id="qHistMore"/);
  assert.match(app, /'#qHistMore'\)\.onclick/);
  // 下拉仍保留「全部月份」选项
  assert.match(app, /全部月份（\$\{HIST\.manifest\.months\} 个月）/);
});

// ── 分片改发 .json.gz（2026-12-13，docs/search-index-gzip.md）────────────────
test('分片产物：默认只出 .json.gz，emitJson 才多写明文，残留 .json 会被清掉', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'macro-shard-'));
  try {
    const dataDir = path.join(tmp, 'data');
    fs.mkdirSync(path.join(dataDir, 'history'), { recursive: true });
    // 只造一天的最小 history，用来验产物编码，不重建全量分片
    fs.writeFileSync(
      path.join(dataDir, 'history', 'index.json'),
      JSON.stringify({ days: [{ d: '2026-01-01', n: 1 }] })
    );
    fs.writeFileSync(
      path.join(dataDir, 'history', '2026-01-01.json'),
      JSON.stringify({ items: [{ i: 'x1', t: '标题', p: 1767225600, o: '源', u: 'https://x/1' }] })
    );
    const gen = { dataDir, outDir: path.join(dataDir, 'search-history'), generatedAt: '2026-12-13T00:00:00.000Z' };
    const list = () => fs.readdirSync(gen.outDir).sort();

    assert.equal(buildSearchHistory(gen), 0);
    assert.deepEqual(list(), ['2026-01.json.gz', 'manifest.json'], '默认只发压缩分片');

    assert.equal(buildSearchHistory({ ...gen, emitJson: true }), 0);
    assert.deepEqual(list(), ['2026-01.json', '2026-01.json.gz', 'manifest.json'], 'emitJson 额外写明文');

    assert.equal(buildSearchHistory(gen), 0);
    assert.deepEqual(list(), ['2026-01.json.gz', 'manifest.json'], '再跑默认档要清掉残留明文');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

const SHARD_DOC = { v: 1, m: '2026-08', n: 1, items: [{ id: 'a', ts: 1, title: 't' }] };

/** 起一个只读的分片服务器：/ok/* 回 gzip 分片，其它 404 */
async function withShardServer(fn) {
  const body = zlib.gzipSync(Buffer.from(JSON.stringify(SHARD_DOC)), { level: 9 });
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/ok/')) {
      res.writeHead(200, { 'Content-Type': 'application/gzip' });
      res.end(body);
    } else {
      res.writeHead(404);
      res.end('nope');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await fn(base);
  } finally {
    await new Promise((r) => server.close(r));
  }
}

test('fetchJsonGz：原生 DecompressionStream 取 gz 分片并解析；404 要带原因抛出', async () => {
  await withShardServer(async (base) => {
    const doc = await WEB.fetchJsonGz(`${base}/ok/2026-08.json.gz`);
    assert.equal(doc.m, '2026-08');
    assert.equal(doc.items[0].title, 't');
    await assert.rejects(WEB.fetchJsonGz(`${base}/missing.json.gz`), /HTTP 404/);
  });
});

test('fetchJsonGz：无 DecompressionStream 时走 pako；pako 也没有则给明确文案（不静默空白）', async () => {
  await withShardServer(async (base) => {
    const pako = require('../assets/pako.min.js');
    const saved = globalThis.DecompressionStream;
    try {
      globalThis.DecompressionStream = undefined;
      globalThis.pako = pako;
      const doc = await WEB.fetchJsonGz(`${base}/ok/2026-08.json.gz`);
      assert.equal(doc.m, '2026-08', 'pako 兜底必须能解出同一份内容');

      delete globalThis.pako; // 模拟「pako 也拉不下来」
      await assert.rejects(WEB.fetchJsonGz(`${base}/ok/2026-08.json.gz`), /不支持解压/);
    } finally {
      globalThis.DecompressionStream = saved;
      delete globalThis.pako;
    }
  });
});
