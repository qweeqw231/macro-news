/* assets/search-history.js
 * 2.22.0：全部历史检索（按月分片）的纯函数 + 薄封装。
 * 浏览器挂 window.MacroSearchHistory；Node 测试可 require。
 *
 * 约定与 src/search-history.mjs 保持一致：
 *   · 分片字段 = search.json 的 6 个字段（id/ts/time/source/title/url）；
 *   · 结果合并顺序 = 近期命中原样在前，历史命中追加在后，id/url 去重；
 *   · 月份从新到旧。
 *
 * 2026-12-13：分片改发 .json.gz（docs/search-index-gzip.md）。Pages 不会给 .gz 补
 *   Content-Encoding（线上探针实测），所以必须自己解：主路径是 DecompressionStream('gzip')，
 *   缺失时（Safari <16.4 / iOS 15 / 部分国产内核）按需拉一次 pako，两者都不行就抛明确错误，
 *   由调用方把原因显示出来 —— 不允许静默空白。
 */
(function (global) {
  'use strict';

  // 老浏览器兜底用的解压库：只在 DecompressionStream 缺失时按需拉（约 46 KB，不进主路径）。
  // 它不在 index.html 里，缓存串由这里手工维护（与 assets/graph.js 的 GRAPH_ASSET_V 同理）。
  var PAKO_URL = 'assets/pako.min.js?v=20261213a';
  var pakoPromise = null;

  function monthsDesc(manifest) {
    var list = (manifest && manifest.chunks) || [];
    return list
      .map(function (x) { return x.m; })
      .sort(function (a, b) { return a < b ? 1 : -1; });
  }

  function chunkUrl(month) {
    return 'search-history/' + month + '.json.gz';
  }

  function canStream() {
    return typeof DecompressionStream === 'function'
      && typeof Blob === 'function' && typeof Blob.prototype.stream === 'function'
      && typeof Response === 'function';
  }

  function loadPako() {
    if (global.pako) return Promise.resolve(global.pako);
    if (pakoPromise) return pakoPromise;
    pakoPromise = new Promise(function (resolve, reject) {
      if (typeof document === 'undefined' || !document.createElement) {
        reject(new Error('无 DecompressionStream，且无法载入解压库'));
        return;
      }
      var s = document.createElement('script');
      s.src = PAKO_URL;
      s.async = true;
      s.onload = function () {
        if (global.pako) resolve(global.pako);
        else reject(new Error('解压库载入后不可用'));
      };
      s.onerror = function () { reject(new Error('解压库载入失败（' + PAKO_URL + '）')); };
      document.head.appendChild(s);
    }).catch(function (e) {
      pakoPromise = null;
      throw new Error('当前浏览器不支持解压，历史检索不可用（' + e.message + '）');
    });
    return pakoPromise;
  }

  function parsePako(ab) {
    return loadPako().then(function (pako) {
      return JSON.parse(pako.inflate(new Uint8Array(ab), { to: 'string' }));
    });
  }

  /** gzip 字节 → JSON。原生解压走 DecompressionStream（流式、不在主线程解析），失败再退 pako。 */
  function parseGz(ab) {
    if (!canStream()) return parsePako(ab);
    var viaNative = new Response(new Blob([ab]).stream().pipeThrough(new DecompressionStream('gzip')))
      .json();
    return viaNative.catch(function () { return parsePako(ab); });
  }

  /**
   * 取一个 gzip 分片并解析成对象。
   * url 是相对站点根的路径（如 data/search-history/2026-07.json.gz）。
   * 失败一律 reject 且带可读原因：调用方（app.js 的 loadHistMonth）会把 message 显示到
   * 「历史检索」提示行上。
   */
  function fetchJsonGz(url) {
    return fetch(url, { cache: 'default' })
      .then(function (r) {
        if (!r.ok) throw new Error('分片读取失败：HTTP ' + r.status);
        return r.arrayBuffer();
      })
      .then(parseGz)
      .catch(function (e) {
        var why = e && e.message ? e.message : '未知原因';
        // 取文件失败和解压失败要给不同的话：定位时「解压失败」会把 404 / CDN 故障带偏
        if (why.indexOf('分片读取失败') === 0) throw new Error(why);
        throw new Error('分片解压失败：' + why);
      });
  }

  /** 分片条目 → 列表/阅读器用的统一条目（标记 _hist，正文需回原文） */
  function toItem(x) {
    return {
      id: x.id || '',
      ts: x.ts || 0,
      time: x.time || '',
      source: x.source || '',
      title: x.title || '',
      url: x.url || '',
      channel: '',
      summary: '',
      content: '',
      kind: 'news',
      _hist: 1,
      h: 1,
    };
  }

  function mergeResults(recent, hist) {
    var seenId = {};
    var seenUrl = {};
    var out = [];
    // 近期命中原样保留（不在这里去重，避免改变既有搜索结果）
    (recent || []).forEach(function (x) {
      out.push(x);
      if (x && x.id) seenId[x.id] = 1;
      if (x && x.url) seenUrl[x.url] = 1;
    });
    // 历史命中只与「近期 + 已追加的历史」去重
    (hist || []).forEach(function (x) {
      if (!x) return;
      if (x.id && seenId[x.id]) return;
      if (x.url && seenUrl[x.url]) return;
      out.push(x);
      if (x.id) seenId[x.id] = 1;
      if (x.url) seenUrl[x.url] = 1;
    });
    return out;
  }

  var API = {
    monthsDesc: monthsDesc,
    chunkUrl: chunkUrl,
    fetchJsonGz: fetchJsonGz,
    toItem: toItem,
    mergeResults: mergeResults,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else global.MacroSearchHistory = API;
})(typeof window !== 'undefined' ? window : globalThis);
