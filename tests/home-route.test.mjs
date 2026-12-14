// tests/home-route.test.mjs
// 3.9.0：首页默认路由判定。
//
// 这组用例守的是四条产品规则（不是实现细节）：
//   1. 打开裸域名的**首次**访客才进首页，并当场写标记；
//   2. 带 hash 的深链一律直达对应视图，首页不参与；
//   3. 同标签刷新（有会话视图）回到刚才那一屏，不被弹回首页；
//   4. 第二次及以后打开裸域名，直接进要闻流（首页不再出现）。
//
// 「不闪」这件事没法在无 DOM 的环境里直接断言，所以用两条替代证据：
//   · decide() 对深链**不返回** home（不存在「先 home 再跳」的中间态）；
//   · index.html 里 #view-home 默认带 hidden（首帧渲染时它根本不可能被画出来）。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const R = require(path.join(ROOT, 'assets', 'home-route.js'));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

test('无 hash + 没看过首页 → 进 home，并回写「已看过」标记', () => {
  const d = R.decide({ hash: '', sessionView: null, homeSeen: false });
  assert.equal(d.view, 'home');
  assert.equal(d.markHomeSeen, true);
  assert.equal(d.reason, 'first-visit');
});

test('无 hash + 已看过首页 → 不返回视图，保持 HTML 默认（要闻流）', () => {
  const d = R.decide({ hash: '', sessionView: null, homeSeen: true });
  assert.equal(d.view, null);
  assert.equal(d.markHomeSeen, false);
  assert.equal(d.reason, 'default');
});

test('带 hash 的深链直达：feed / market / macro / sources 都不经过首页', () => {
  for (const v of ['feed', 'market', 'macro', 'sources']) {
    const d = R.decide({ hash: `#view-${v}`, sessionView: null, homeSeen: false });
    assert.equal(d.view, v, `#view-${v} 应直达`);
    assert.equal(d.markHomeSeen, false, `#view-${v} 不应写首页标记`);
  }
});

test('归档深链（#archive 与层级 hash）直达归档视图，不被首页截走', () => {
  for (const h of ['#archive', '#archive/all', '#archive/2026', '#archive/2026/12', '#archive/2026/12/11']) {
    const d = R.decide({ hash: h, sessionView: null, homeSeen: false });
    assert.equal(d.view, 'archive', `${h} 应直达归档`);
    assert.equal(d.markHomeSeen, false);
  }
});

test('#view-home 本身是合法深链：直接给 home，但不重复写标记', () => {
  const d = R.decide({ hash: '#view-home', sessionView: null, homeSeen: true });
  assert.equal(d.view, 'home');
  assert.equal(d.markHomeSeen, false, '显式访问 #view-home 不该顺手改 localStorage');
});

test('同标签刷新：有会话视图就恢复，首访标记形同失效', () => {
  const d = R.decide({ hash: '', sessionView: 'market', homeSeen: false });
  assert.equal(d.view, 'market');
  assert.equal(d.markHomeSeen, false);
  assert.equal(d.reason, 'session');
});

test('hash 优先于会话视图：分享链接不被本地状态覆盖', () => {
  const d = R.decide({ hash: '#view-macro', sessionView: 'market', homeSeen: true });
  assert.equal(d.view, 'macro');
});

test('非法会话值被忽略，仍按首访规则处理', () => {
  const d = R.decide({ hash: '', sessionView: 'nope', homeSeen: false });
  assert.equal(d.view, 'home');
});

test('无关 hash（如 #foo）不算深链，首访仍进首页', () => {
  const d = R.decide({ hash: '#foo', sessionView: null, homeSeen: false });
  assert.equal(d.view, 'home');
});

test('入参缺失不抛错（防御内联脚本的异常路径）', () => {
  assert.equal(R.decide().view, 'home');
  assert.equal(R.decide({}).view, 'home');
  assert.equal(R.parseHash(undefined), null);
});

test('路由表与 app.js 同源：VIEWS 含 home，且 parseHash 认得全部视图', () => {
  const app = read('assets/app.js');
  assert.match(app, new RegExp(`const VIEWS = \\['${R.VIEWS.join("', '")}'\\]`), 'app.js 的 VIEWS 与 home-route.js 不一致');
  for (const v of R.VIEWS) assert.equal(R.parseHash(`#view-${v}`), v);
});

test('五处挂点齐全（漏一处就是手机导航点了没反应 / 首帧闪动）', () => {
  const html = read('index.html');
  // 1) 桌面导航  2) 手机底部导航  3) 视图区块  4) 首帧脚本数组  5) app.js 的 VIEWS/hash 正则
  assert.equal((html.match(/data-view="home"/g) || []).length, 2, '桌面导航与底部导航各需一个首页入口');
  assert.match(html, /<section class="view" id="view-home" hidden>/);
  assert.match(html, /R\.VIEWS\.forEach/);
  assert.ok(html.indexOf('assets/home-route.js') < html.indexOf('src="assets/app.js'), 'home-route.js 必须先于 app.js');
  // 3.10.0：新增图谱视图后，这条正则必须跟着 VIEWS 一起长（否则 #view-graph 会被当成未知 hash）
  assert.match(read('assets/app.js'), /#view-\(home\|feed\|market\|macro\|graph\|archive\|sources\)/);
  assert.match(read('assets/home-route.js'), /#view-\(home\|feed\|market\|macro\|graph\|archive\|sources\)/);
  for (const v of ['graph']) {
    assert.equal((html.match(new RegExp(`data-view="${v}"`, 'g')) || []).length, 2, `${v} 需要桌面导航与底部导航各一个入口`);
    assert.match(html, new RegExp(`<section class="view" id="view-${v}" hidden>`), `${v} 需要自己的视图区块`);
  }
});

test('首页是纯静态的：区块内没有 fetch / app.js 调用 / 版本串依赖', () => {
  const html = read('index.html');
  const s = html.indexOf('<section class="view" id="view-home"');
  const e = html.indexOf('<!-- ============ 要闻流');
  const block = html.slice(s, e);
  assert.ok(s > 0 && e > s);
  assert.ok(!/fetch\(|MacroApp|\.json/.test(block), '首页区块不能发请求或依赖 app.js');
  assert.ok(block.includes('home:auto:start') && block.includes('home:auto:end'), '缺少部署期生成标记');
});

// ── 3.9.5：联邦基金详情的深链（刷新恢复 / 粘贴链接 / 前进后退）──────────────
// 产品规则：详情状态必须能从 URL 还原；不认识的子段回到列表，不弹空白详情。

test('详情深链 #view-macro/fed：解析成宏观视图，且判定为「详情打开」', () => {
  assert.equal(R.parseHash('#view-macro/fed'), 'macro');
  assert.equal(R.fedOpenFromHash('#view-macro/fed'), true);
  const d = R.decide({ hash: '#view-macro/fed', sessionView: null, homeSeen: false });
  assert.equal(d.view, 'macro', '深链不能被首页截走，否则刷新会掉回首页');
});

test('无效 / 过期详情标识一律落到宏观列表（不是空白详情）', () => {
  for (const h of ['#view-macro', '#view-macro/', '#view-macro/xyz', '#view-macro/fedx', '#view-feed/fed', '#view-macro/fed/2']) {
    assert.equal(R.fedOpenFromHash(h), false, `${h} 不应被当成详情`);
  }
  assert.equal(R.parseHash('#view-macro/xyz'), 'macro', '未知子段仍要停在宏观视图');
  assert.equal(R.fedOpenFromHash(''), false);
});

test('URL 契约：打开 pushState、关闭 replaceState、hashchange 只开合详情', () => {
  const app = read('assets/app.js');
  // 打开详情新增一条历史（后退 = 关闭，前进 = 再打开）
  assert.match(app, /history\.pushState\(null, '', '#view-macro\/fed'\)/);
  // 关闭详情退回列表地址，且不新增条目
  assert.match(app, /history\.replaceState\(null, '', '#view-macro'\)/);
  // 站内前进/后退：同一视图内只同步详情，不重建列表
  assert.match(app, /function syncFedFromHash\(\)/);
  assert.match(app, /if \(v === 'macro'\) syncFedFromHash\(\);/);
  // 恢复路径复用已加载数据（不重取 500KB、不重建列表、不闪）
  assert.match(app, /if \(!\$\('#fedModal'\)\.hidden && fedRates && fdChart\)/);
  // 详情开着时的区间 + 卡片内滚动位置要随会话保存，刷新后落回原处
  assert.match(app, /fed: \(\(\) => \{[\s\S]{0,200}range: fedRange, scroll:/);
  assert.match(app, /function restoreFedScroll\(\)/);
  assert.match(app, /uiState && uiState\.fed/);
});

// ── 3.14.0：宏观子段扩容（fed / cn / us）─────────────────────────────────
// 产品规则：子段先取白名单再分派 —— cn/us 滚到国债专区，fed 才开弹窗，
// 未知子段仍回列表；不能因为白名单加了两项就让所有子段都弹联邦基金。

test('宏观子段白名单：fed / cn / us 各自可辨，其余一律空串', () => {
  assert.equal(R.macroSubFromHash('#view-macro/fed'), 'fed');
  assert.equal(R.macroSubFromHash('#view-macro/cn'), 'cn');
  assert.equal(R.macroSubFromHash('#view-macro/us'), 'us');
  for (const h of ['#view-macro', '#view-macro/', '#view-macro/xyz', '#view-macro/CN',
    '#view-macro/fed/2', '#view-feed/fed', '']) {
    assert.equal(R.macroSubFromHash(h), '', `${h} 不是合法宏观子段`);
  }
  assert.equal(R.fedOpenFromHash('#view-macro/cn'), false, 'cn 不能被当成联邦基金弹窗');
  assert.equal(R.fedOpenFromHash('#view-macro/us'), false, 'us 不能被当成联邦基金弹窗');
  assert.equal(R.fedOpenFromHash('#view-macro/fed'), true);
});

test('cn / us 深链：仍解析成宏观视图，且不写首页标记', () => {
  for (const sub of ['cn', 'us']) {
    const h = `#view-macro/${sub}`;
    assert.equal(R.parseHash(h), 'macro');
    assert.equal(R.parseRouteHash(h).sub, sub);
    const d = R.decide({ hash: h, sessionView: null, homeSeen: false });
    assert.equal(d.view, 'macro');
    assert.equal(d.markHomeSeen, false);
  }
});

test('cn / us 的页面分派：等列表渲染完再滚专区；fed 仍只开弹窗', () => {
  const app = read('assets/app.js');
  assert.match(app, /function macroSubFromHash\(\)/);
  assert.match(app, /async function revealMacroTopic\(topic\) \{\s*await renderMacroList\(\);/);
  assert.match(app, /const sec = document\.querySelector\(`#macroTopic-\$\{topic\}`\)/);
  assert.match(app, /if \(sub === 'fed'\) openFed\(\{ restore: true \}\);/);
  assert.match(app, /else if \(sub\) revealMacroTopic\(sub\);/);
  // 规范化只看「子段不在白名单」，而不是「有没有点号」
  assert.match(app, /if \(macroUnknownSub\(\)\) history\.replaceState\(null, '', '#view-macro'\);/);
});
