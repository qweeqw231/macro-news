/* assets/home-route.js
 * 3.8.0：首屏默认视图判定 —— 纯函数层。
 *
 * 为什么单独成文件（而不是只写在 index.html 的内联脚本里）：
 *   · 判定必须在**首帧**完成（决定首页是否显示），否则会出现「先画要闻流再跳首页」的闪动；
 *   · 内联脚本无法被 node 单测覆盖，而这套判定有四种分支（深链 / 会话恢复 / 首访 / 默认），
 *     写错就是「深链被首页吃掉」或「老用户天天看到首页」。
 *   所以逻辑放这里：index.html 的内联脚本与 assets/app.js 都只调用 decide()，
 *   两边不会各写一份而漂移。
 *
 * 这里不读 DOM、不读 localStorage、不 fetch：输入由调用方传入，纯函数直接可测。
 */
(function (global) {
  'use strict';

  // 与 app.js 的 VIEWS 同源；'home' 必须进这个表，否则 showView 找不到 #view-home
  // 3.10.0：新增 'graph'（热点-传导图谱），两处 VIEWS 必须同时改，否则首帧与 app.js 会各说各话
  var VIEWS = ['home', 'feed', 'market', 'macro', 'graph', 'archive', 'sources'];

  // localStorage 键：写入即表示「这台设备已经看过首页」，此后裸链接直接进要闻流
  var HOME_SEEN_KEY = 'macroNewsHome.v1';

  // 与 app.js 的 sessionStorage 键一致（恢复上次视图用）
  var UI_KEY = 'macroNewsUI.v1';

  // hash → 视图。与 app.js 的 viewFromHash 保持同一套语法：
  //   #view-<name>              → 对应视图
  //   #view-<name>/<sub>        → 视图下的某个详情（目前只有 #view-macro/fed）
  //   #archive、#archive/...    → 归档（层级由 archive-time.js 解析）
  //
  // 3.9.5：详情状态要能从 URL 还原（刷新、粘贴链接、前进后退）。
  //   子段必须**白名单**：手改成 #view-macro/xxx 时仍解析成 macro，
  //   由 macroSubFromHash() 判为「没有详情」，落到宏观列表而不是一张空卡片。
  // 3.14.0：宏观子段扩成 fed（联邦基金弹窗）/ cn、us（两个国债专区）。
  // 3.18.0：新增 pboc（人行政策利率弹窗）。
  var SUB_FED = 'fed';
  var SUB_PBOC = 'pboc';
  var SUB_CN = 'cn';
  var SUB_US = 'us';
  var SUB_MACRO = [SUB_FED, SUB_PBOC, SUB_CN, SUB_US];
  var SUB_ALLOWED = { macro: { fed: true, pboc: true, cn: true, us: true } };

  function parseRouteHash(hash) {
    var h = String(hash || '');
    var m = h.match(/^#view-(home|feed|market|macro|graph|archive|sources)(?:\/([A-Za-z0-9_-]*))?$/);
    if (m) return { view: m[1], sub: m[2] || '' };
    if (/^#archive(\/|$)/.test(h)) return { view: 'archive', sub: '' };
    return null;
  }

  function parseHash(hash) {
    var r = parseRouteHash(hash);
    return r ? r.view : null;
  }

  // 宏观视图的合法子段：'fed' | 'cn' | 'us' | ''（无子段或白名单之外都返回 ''）。
  //   调用方据此分派：fed 开弹窗，cn/us 滚到对应国债专区，'' 落在列表。
  function macroSubFromHash(hash) {
    var r = parseRouteHash(hash);
    if (!r || r.view !== 'macro') return '';
    var allowed = SUB_ALLOWED.macro;
    return (r.sub && allowed[r.sub]) ? r.sub : '';
  }

  // 兼容旧接口：是否落在「联邦基金利率详情」
  function fedOpenFromHash(hash) {
    return macroSubFromHash(hash) === SUB_FED;
  }

  // 是否落在「人行政策利率详情」
  function pbocOpenFromHash(hash) {
    return macroSubFromHash(hash) === SUB_PBOC;
  }

  // 判定首屏该显示哪个视图。
  //
  // 优先级（高 → 低）：hash 深链 > 本会话上次视图 > 首访首页 > HTML 默认（要闻流）
  //   · hash 深链永远赢：带 #view-feed / #archive/2026/12 打开的链接不允许被首页截走；
  //   · 会话恢复次之：同一标签页刷新应该回到刚才那一屏，而不是被弹回首页；
  //   · 首访（无 hash + 无会话视图 + 没看过首页）才给 home，并回写标记；
  //   · 都不满足返回 view: null —— 保持 HTML 里写的默认（要闻流），不做任何改动。
  //
  // 返回：{ view, markHomeSeen, reason }
  function decide(input) {
    input = input || {};
    var hashView = parseHash(input && input.hash);
    if (hashView) return { view: hashView, markHomeSeen: false, reason: 'hash' };

    var sessionView = input && input.sessionView;
    if (sessionView && VIEWS.indexOf(sessionView) >= 0) {
      return { view: sessionView, markHomeSeen: false, reason: 'session' };
    }

    if (!input.homeSeen) {
      return { view: 'home', markHomeSeen: true, reason: 'first-visit' };
    }

    return { view: null, markHomeSeen: false, reason: 'default' };
  }

  var api = {
    VIEWS: VIEWS,
    HOME_SEEN_KEY: HOME_SEEN_KEY,
    UI_KEY: UI_KEY,
    SUB_FED: SUB_FED,
    SUB_PBOC: SUB_PBOC,
    SUB_CN: SUB_CN,
    SUB_US: SUB_US,
    SUB_MACRO: SUB_MACRO,
    parseRouteHash: parseRouteHash,
    parseHash: parseHash,
    fedOpenFromHash: fedOpenFromHash,
    pbocOpenFromHash: pbocOpenFromHash,
    macroSubFromHash: macroSubFromHash,
    decide: decide,
  };

  global.MacroHomeRoute = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
