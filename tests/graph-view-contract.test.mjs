// tests/graph-view-contract.test.mjs
// 3.10.0：图谱视图的**静态契约** —— 页面挂点、缓存串、workflow、页脚文案。
//
// 这些东西不会在运行时自己报错：少注册一处视图，手机导航点了没反应；
// 少抬一次 ?v=，发布后十分钟里用户拿到旧脚本；workflow 少写一个 continue-on-error，
// 图谱失败会把整站发布拦掉。全部用「读文件 + 断言」钉住。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

import { checkDocs, collectNumbers } from '../scripts/doc-numbers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));

test('视图注册四处同步：index.html 导航与区块、app.js VIEWS 与 hash 正则、home-route.js VIEWS', () => {
  const html = read('index.html');
  const app = read('assets/app.js');
  const route = read('assets/home-route.js');

  // 1) 桌面导航 + 手机底部导航各一个入口，文案「图谱」，位于「宏观」之后
  assert.equal((html.match(/class="tab" href="#view-graph" data-view="graph">图谱</g) || []).length, 1);
  assert.equal((html.match(/class="mnav-item" href="#view-graph" data-view="graph">图谱</g) || []).length, 1);
  const tabOrder = [...html.matchAll(/<a class="tab[^"]*" href="#view-([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabOrder, ['home', 'feed', 'market', 'macro', 'graph', 'archive', 'sources']);
  const mnavOrder = [...html.matchAll(/<a class="mnav-item[^"]*" href="#view-([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(mnavOrder, tabOrder, '底部导航必须与顶部导航同序');

  // 2) 视图区块
  assert.match(html, /<section class="view" id="view-graph" hidden>/);

  // 3) app.js 的 VIEWS 与 hash 正则
  assert.match(app, /const VIEWS = \['home', 'feed', 'market', 'macro', 'graph', 'archive', 'sources'\]/);
  assert.match(app, /#view-\(home\|feed\|market\|macro\|graph\|archive\|sources\)/);

  // 4) home-route.js（首帧判定那份）必须与 app.js 同源
  assert.match(route, /var VIEWS = \['home', 'feed', 'market', 'macro', 'graph', 'archive', 'sources'\]/);
  assert.match(route, /#view-\(home\|feed\|market\|macro\|graph\|archive\|sources\)/);
});

test('app.js 接入图谱：切视图时调用 show、刷新前存层筛选、boot 时交还', () => {
  const app = read('assets/app.js');
  assert.match(app, /if \(v === 'graph'\) \{[\s\S]{0,200}window\.MacroGraph\.show\(\)/, 'showView 里必须调用 MacroGraph.show()');
  assert.match(app, /graph: \(window\.MacroGraph && window\.MacroGraph\.getState\) \? window\.MacroGraph\.getState\(\) : null/,
    'saveUI 必须把层筛选写进 uiState.graph');
  assert.match(app, /window\.MacroGraph\.restore\(uiState && uiState\.graph\)/, 'boot 必须把 uiState.graph 交还给图谱');
});

test('graph.js 存在、登记进缓存串记录、index.html 引用带 ?v=，且 echarts 不进首屏', () => {
  assert.ok(exists('assets/graph.js'), 'assets/graph.js 不存在');
  assert.ok(exists('assets/echarts.min.js'), 'assets/echarts.min.js 不存在（按需注入也需要文件在仓库里）');
  const html = read('index.html');
  const src = read('assets/graph.js');

  const m = html.match(/<script src="assets\/graph\.js\?v=([A-Za-z0-9]+)"><\/script>/);
  assert.ok(m, 'index.html 必须以带 ?v= 的 <script> 引用 assets/graph.js');
  const lock = JSON.parse(read('assets-version.lock.json')).assets || {};
  assert.ok(lock['assets/graph.js'], 'assets-version.lock.json 里必须登记 assets/graph.js');
  assert.equal(lock['assets/graph.js'].v, m[1], '记录里的缓存串必须与 index.html 一致');

  // ECharts 按需注入：index.html 里不能有它的 <script>，graph.js 里按 GRAPH_ASSET_V 注入
  assert.ok(!/echarts\.min\.js/.test(html), 'echarts 不能写进 index.html（不进首屏）');
  assert.match(src, /const GRAPH_ASSET_V = '[A-Za-z0-9]+'/);
  assert.match(src, /assets\/echarts\.min\.js\?v=\$\{GRAPH_ASSET_V\}/);
  assert.match(src, /图表库加载失败，请刷新/, '注入失败要在视图内给出提示');
  // graph.js 在 app.js 之前加载（app.js 的 showView 会用到 window.MacroGraph）
  assert.ok(html.indexOf('assets/graph.js') < html.indexOf('src="assets/app.js'));
});

test('graph.yml：cron 10 1 * * *、并发组 macro-news-graph、只推 data/graph', () => {
  const yml = read('.github/workflows/graph.yml');
  assert.match(yml, /cron:\s*'10 1 \* \* \*'/, '定时必须是北京 09:10（UTC 01:10）');
  assert.match(yml, /group:\s*macro-news-graph/);
  assert.match(yml, /workflow_dispatch:/);
  assert.match(yml, /backfill:/, '手动触发要带 backfill 输入');
  assert.match(yml, /node scripts\/build-graph\.mjs --backfill/, '必须用 --backfill 归档（不覆盖已有）');
  assert.match(yml, /push-data\.sh data\/graph/, '只允许提交 data/graph');
  assert.ok(!/--recheck/.test(yml), '定时任务绝不能带 --recheck（唯一改写入口是人工）');
  assert.match(yml, /contents: write/);
  assert.match(yml, /actions: write/);
  assert.match(yml, /GITHUB_TOKEN: \$\{\{ secrets\.GITHUB_TOKEN \}\}/, 'push-data.sh 的 Pages dispatch 需要显式注入 token');
});

test('pages.yml：图谱步在 build-search 之后，带 --backfill 且 continue-on-error', () => {
  const yml = read('.github/workflows/pages.yml');
  const iSearch = yml.indexOf('node scripts/build-search.mjs');
  const iGraph = yml.indexOf('node scripts/build-graph.mjs --backfill');
  assert.ok(iSearch > 0 && iGraph > iSearch, '图谱步必须在检索索引之后');
  // 取图谱那一步的 step 块（到下一个 "- name:" 或文件结尾）
  const stepStart = yml.lastIndexOf('- name:', iGraph);
  const rest = yml.slice(stepStart);
  const nextStep = rest.indexOf('\n      - name:', 1);
  const step = nextStep === -1 ? rest : rest.slice(0, nextStep);
  assert.match(step, /continue-on-error: true/, '图谱失败不能阻断发站');
  assert.ok(!/--recheck/.test(step));
});

test('graph.js 里没有周/月/年的分支实现，也没有置灰的粒度 tab（本期不出现，而不是不可用）', () => {
  const src = read('assets/graph.js');
  assert.ok(!/\b(week|month|year)\b/i.test(src), 'graph.js 不应出现 week / month / year 的任何实现或文案');
  assert.ok(!/data-granularity|granularity-tab|粒度切换/.test(src), '本期不渲染粒度切换器');
  // 只读 enabled 的分组，取数路径只有「索引 + <dir>/<file>」两类
  assert.match(src, /groups\.find\(\(g\) => g && g\.enabled\)/, '必须只取 enabled 的粒度分组');
  const urls = [...src.matchAll(/getJSON\(`([^`]+)`/g)].map((m) => m[1]);
  assert.deepEqual(urls, ['${DATA_DIR}/index.json', '${DATA_DIR}/${S.group.dir}/${it.file}']);
  // pruned / 没有文件的条目不发请求
  assert.match(src, /if \(!it \|\| !it\.file\) return false;/);
});

test('日导航读全部可用新闻日：前后跳走纯函数、日期控件带 min/max、旧两段式按钮消失', () => {
  const src = read('assets/graph.js');
  // 可用日 = items 里 file 非空的日期，升序去重（pruned / 缺失不进集合）
  assert.match(src, /if \(e && e\.file && \/\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$\/\.test\(e\.day\)\) out\.add\(e\.day\)/);
  assert.match(src, /return \[\.\.\.out\]\.sort\(\)/);
  // 前/后/最近三个纯函数由 news-day.js 提供，页面不自己写日期比较
  assert.match(src, /D\.prevAvailable\(S\.days, cur\)/);
  assert.match(src, /D\.nextAvailable\(S\.days, cur\)/);
  assert.match(src, /D\.nearestAvailable\(S\.days, want\)/);
  // 直接选日期：原生 date 控件，范围锁在可用日两端
  assert.match(src, /<input type="date" class="gp-date" id="gpPick" value="\$\{esc\(cur\)\}" min="\$\{esc\(S\.days\[0\]\)\}" max="\$\{esc\(latestDay\(\)\)\}"/);
  assert.match(src, /if \(t && t\.id === 'gpPick'\) \{ navigate\(t\.value\); return; \}/);
  // 旧的两段式日切换必须彻底消失
  assert.ok(!src.includes('上一新闻日'), '旧的「上一新闻日」按钮必须消失');
  assert.ok(!/gp-day[^`]*>\s*当前\s*</.test(src), '旧的「当前」按钮必须消失');
});

test('深链 #view-graph/<新闻日>：解析、前进后退、三种规范化提示、app.js 接线', () => {
  const src = read('assets/graph.js');
  // URL 子段解析
  assert.match(src, /#view-graph\\\/\(\[A-Za-z0-9_-\]\+\)/, '必须能从 hash 里取出日期子段');
  // 用户切日进历史栈（可前进后退），规范化用 replace（不污染历史）
  assert.match(src, /if \(mode === 'push'\) history\.pushState\(null, '', h\);/);
  assert.match(src, /else history\.replaceState\(null, '', h\);/);
  // 三类规范化说明：缺口日 / 已裁剪 / 非法日期
  assert.match(src, /该日无归档，已显示最近的 \$\{got\}/);
  assert.match(src, /已超出 \$\{keep\} 天保留窗口，已显示最近的 \$\{got\}/);
  assert.match(src, /链接里的日期无效，已显示最近的 \$\{got\}/);
  // 对外暴露 applyHash，供 app.js 的 hashchange 前进/后退调用
  assert.match(read('assets/app.js'), /v === 'graph' && window\.MacroGraph && window\.MacroGraph\.applyHash/);
  assert.match(src, /window\.MacroGraph = \{ show, applyHash,/);
  // 提示节点在 HTML 里
  assert.match(read('index.html'), /<p class="gp-day-note" id="gpDayNote" role="status" hidden><\/p>/);
  // home-route 的 parseRouteHash 本来就允许日期子段（不需要改白名单）
  const R = require(path.join(ROOT, 'assets', 'home-route.js'));
  assert.deepEqual(R.parseRouteHash('#view-graph/2026-12-10'), { view: 'graph', sub: '2026-12-10' });
  assert.equal(R.parseHash('#view-graph/2026-12-10'), 'graph');
});

test('切日后标题与口径行一起变：h1 带新闻日、副标题给「截至 <次日> 08:00」', () => {
  const src = read('assets/graph.js');
  assert.match(src, /h1\.textContent = day \? `热点 · 传导图谱 · \$\{day\}` : '热点 · 传导图谱'/);
  assert.match(src, /新闻日 <b>\$\{esc\(doc\.day\)\}<\/b> · 截至 \$\{esc\(toDay\)\} 08:00 · \$\{cov\.count == null \? '—' : cov\.count\} 条 · 覆盖 \$\{pct\(cov\.pct\)\}/);
  // 截止日期取窗口终点 meta.toAt（次日 08:00），不能用 meta.to（只是新闻日标签）
  assert.match(src, /const toDay = \(\/\^\(\\d\{4\}-\\d\{2\}-\\d\{2\}\)T\/\.exec\(String\(\(doc\.meta && doc\.meta\.toAt\) \|\| ''\)\) \|\| \[\]\)\[1\] \|\| addDays\(doc\.day, 1\);/);
});

test('页脚归档信息：归档时间 / 口径 / 新闻日 / 覆盖 / 免责 五段齐全，补写与旧口径有文案', () => {
  const src = read('assets/graph.js');
  assert.match(src, /本日图谱归档于 \$\{fmtArchivedAt\(doc\.archivedAt\)\}\$\{doc\.backfill \? '（补写）' : ''\}/);
  assert.match(src, /口径 \$\{esc\(calc\)\}\$\{old\}/);
  assert.match(src, /旧口径，按 \$\{esc\(calc\)\} 归档/);
  assert.match(src, /新闻日 \$\{esc\(meta\.from \|\| doc\.day\)\} 08:00→08:00/);
  assert.match(src, /覆盖 \$\{pct\(cov\.pct\)\}/);
  assert.match(src, /不构成投资建议/);
  assert.match(src, /本日归档已降级/);
  assert.match(src, /本日归档已裁剪/);
  assert.match(src, /图谱保留最近 \$\{retention\} 个新闻日/);
});

test('层筛选三开关 + 降级置灰文案 + 手机阈值 600', () => {
  const src = read('assets/graph.js');
  for (const label of ['热点层', '传导层', '互作用层']) assert.ok(src.includes(label), `缺少层：${label}`);
  assert.match(src, /本日无此层/);
  assert.match(src, /const MOBILE_W = 600/);
  assert.match(src, /layout: S\.mobile \? 'circular' : 'force'/);
  assert.match(src, /已超出 \$\{keep\} 天保留窗口/, 'pruned 日要给出明确文案');
  assert.match(src, /暂无图谱归档/, '索引无可用日时的空态文案');
});

test('README 中英双版页签数与 doc-numbers 一致，且都写了图谱这一页', () => {
  const n = collectNumbers();
  assert.equal(n.views, 7, '页签数应为 7（首页/要闻流/行情/宏观/图谱/归档/来源）');
  const { docs, ok } = checkDocs();
  assert.ok(ok, 'README 的规模数字与生成结果不一致（跑 node scripts/doc-numbers.mjs --write）');
  assert.match(read('README.md'), /\| 图谱 \|/);
  assert.match(read('README.en.md'), /\| Graph \|/);
  void docs;
});
