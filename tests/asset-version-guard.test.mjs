// tests/asset-version-guard.test.mjs
// 版本串守卫：内容变了而 ?v= 没换，必须红；只换串不改内容，必须绿。
//
// 这里只测 scripts/asset-version-guard.mjs 的纯函数（checkAssets / suggestVersion），
// 不碰真实文件：各种红绿情形用注入的 html + 记录 + readFile 拼出来。
// 最后一条用例把真实仓库跑一遍 —— 那条才是「今天提交的东西会不会把守卫弄红」。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  LOCK_FILE,
  checkAssets,
  checkRepo,
  digest,
  parseAssetRefs,
  suggestVersion,
  writeBlocked,
} from '../scripts/asset-version-guard.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = new Date('2026-12-12T10:30:00+08:00');

// 用例统一用「现状」这一组：记录里 app.js 是 20261212e、内容 old-app。
const PAGE = '<script src="assets/app.js?v=20261212e"></script>';
const RECORD = { 'assets/app.js': { v: '20261212e', sha256_16: digest('old-app') } };

const run = ({ html = PAGE, record = RECORD, files = { 'assets/app.js': 'old-app' } } = {}) =>
  checkAssets({
    html,
    record,
    readFile: (f) => (f in files ? Buffer.from(files[f]) : null),
    now: NOW,
  });

const kinds = (list) => list.map((x) => x.kind);

test('只改内容不改串要红：这就是 3.8.0 那次事故（新 HTML + 缓存里的旧 app.js）', () => {
  const r = run({ files: { 'assets/app.js': 'old-app + renderFedList' } });
  assert.deepEqual(kinds(r.problems), ['stale']);
  const p = r.problems[0];
  assert.equal(p.file, 'assets/app.js');
  // 报警必须说清：哪个文件、记录里的串、页面实际的串、该改成什么
  assert.match(p.message, /assets\/app\.js/);
  assert.match(p.message, /记录里的串 20261212e/);
  assert.match(p.message, /页面实际的串 20261212e/);
  assert.match(p.message, /assets\/app\.js\?v=20261212f/, '要给出具体改法（同一天后缀 +1）');
  assert.equal(p.suggest, '20261212f');
  assert.equal(r.notes.length, 0);
  // --write 不能把这一类静默吸纳进记录
  assert.deepEqual(writeBlocked(r.problems), { blocked: true, kinds: ['stale'] });
});

test('只改串不改内容可以过：抬缓存串本身无害，只提示记录该同步', () => {
  const r = run({ html: '<script src="assets/app.js?v=20261212f"></script>' });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(kinds(r.notes), ['bumped-only']);
  assert.equal(r.notes[0].file, 'assets/app.js');
  // 记录快照跟着页面的串走（--write 之后记录才对得上已发布状态）
  assert.deepEqual(r.next, { 'assets/app.js': { v: '20261212f', sha256_16: digest('old-app') } });
});

test('新增资源忘记登记要红：index.html 多了一个 assets/ 引用而记录里没有', () => {
  const r = run({
    html: `${PAGE}\n<script src="assets/new-thing.js?v=20261212e"></script>`,
    files: { 'assets/app.js': 'old-app', 'assets/new-thing.js': 'x' },
  });
  assert.deepEqual(kinds(r.problems), ['unregistered']);
  assert.equal(r.problems[0].file, 'assets/new-thing.js');
  assert.match(r.problems[0].message, /--write/);
  // 登记属记录簿记，--write 允许
  assert.deepEqual(writeBlocked(r.problems), { blocked: false, kinds: [] });
});

test('内容与串同时变：绿，并提示记录该同步（否则下次会误判）', () => {
  const r = run({
    html: '<script src="assets/app.js?v=20261212f"></script>',
    files: { 'assets/app.js': 'new-app' },
  });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(kinds(r.notes), ['changed']);
  assert.equal(r.next['assets/app.js'].sha256_16, digest('new-app'));
});

test('同一资源混用两个缓存串：红（旧脚本 + 新样式就是从这里来的）', () => {
  const r = run({
    html: '<link rel="stylesheet" href="assets/style.css?v=20261212e" />\n' +
      '<script src="assets/style.css?v=20261212d"></script>',
    record: { 'assets/style.css': { v: '20261212e', sha256_16: digest('css') } },
    files: { 'assets/style.css': 'css' },
  });
  assert.deepEqual(kinds(r.problems), ['mixed']);
  assert.match(r.problems[0].message, /20261212e \/ 20261212d/);
});

test('引用了却没有 ?v=：红（浏览器会一直吃旧缓存）', () => {
  const r = run({
    html: `${PAGE}\n<script src="assets/bare.js"></script>`,
    files: { 'assets/app.js': 'old-app', 'assets/bare.js': 'x' },
  });
  assert.deepEqual(kinds(r.problems), ['bare']);
  assert.match(r.problems[0].message, /20261212a/);
});

test('index.html 指向不存在的文件：红（部署出去就是 404）', () => {
  const r = run({ files: {} });
  assert.deepEqual(kinds(r.problems), ['missing']);
});

test('记录里多余条目只是提示，不拦：--write 会清掉', () => {
  const r = run({
    record: { ...RECORD, 'assets/gone.js': { v: '20260101a', sha256_16: 'deadbeefdeadbeef' } },
  });
  assert.deepEqual(r.problems, []);
  assert.deepEqual(kinds(r.notes), ['orphan']);
  assert.equal(r.notes[0].file, 'assets/gone.js');
});

test('只认 assets/ 里的 src/href：canonical、站内链接、meta 里的 og:image 不算资源引用', () => {
  const { refs, bare } = parseAssetRefs(
    '<link rel="canonical" href="https://example.github.io/macro-news/" />\n' +
      '<meta property="og:image" content="https://example.github.io/macro-news/assets/og.png" />\n' +
      '<a class="logo" href="./">home</a>\n' +
      '<img src="assets/og.png?v=20261212e" />',
  );
  assert.deepEqual(refs, [{ file: 'assets/og.png', v: '20261212e' }]);
  assert.deepEqual(bare, []);
});

test('建议串：同一天后缀 +1，跨天回到当天 a，未来日期不往回退', () => {
  assert.equal(suggestVersion('20261212e', NOW), '20261212f');
  assert.equal(suggestVersion('20261212z', NOW), '20261212aa');
  assert.equal(suggestVersion('20261211c', NOW), '20261212a');
  assert.equal(suggestVersion('20261213b', NOW), '20261213c', '记录比今天新时不能给出更旧的串');
  assert.equal(suggestVersion('20261212', NOW), '20261212a', '格式不合法时退回当天 a');
  assert.equal(suggestVersion(null, NOW), '20261212a');
});

test('真实仓库：记录覆盖 index.html 引用的全部资源，且当前一致', () => {
  const r = checkRepo(ROOT, NOW);
  assert.equal(r.problems.length, 0, r.problems.map((p) => p.message).join('\n'));
  // 集合必须严丝合缝：少了就是漏登记，多了就是残留（残留会掩盖「文件被删了」）
  const record = JSON.parse(fs.readFileSync(path.join(ROOT, LOCK_FILE), 'utf8')).assets;
  assert.deepEqual(Object.keys(record).sort(), [...r.covered].sort());
  assert.ok(r.covered.length >= 15, `只覆盖了 ${r.covered.length} 个资源，检查可能失效`);
  assert.ok(r.covered.includes('assets/app.js') && r.covered.includes('assets/style.css'));
  for (const [file, e] of Object.entries(record)) {
    assert.match(e.v, /^\d{8}[a-z]+$/, `${file} 的缓存串不是日期式串：${e.v}`);
    assert.match(e.sha256_16, /^[0-9a-f]{16}$/, `${file} 的指纹格式不对`);
  }
});
