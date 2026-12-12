/* assets/news-day.js
 * 2.4.19：统一的「新闻日」边界。
 *
 * 定义：新闻日 D = [D 08:00 北京, D+1 08:00 北京) 的窗口。
 * 因为北京 08:00 正好是 UTC 00:00，等价的显式算法是：
 *   newsDay(t) = 取 t 的 UTC 日历日期（YYYY-MM-DD）
 * 不使用任何本地时区日期 API，也不依赖进程 TZ。
 */
(function (global) {
  'use strict';

  var DAY_MS = 86400000;

  function toMs(ts) {
    if (ts instanceof Date) return ts.getTime();
    if (typeof ts === 'number') return ts;
    return Date.parse(ts);
  }

  function newsDay(ts) {
    var n = toMs(ts === undefined ? Date.now() : ts);
    if (!Number.isFinite(n)) return '';
    // 北京 08:00 = UTC 00:00 ⇒ 新闻日就是该时刻的 UTC 日期
    return new Date(n).toISOString().slice(0, 10);
  }

  function newsToday(now) {
    return newsDay(now === undefined ? Date.now() : now);
  }

  function addDays(day, n) {
    var t = Date.parse(String(day) + 'T00:00:00Z') + Number(n) * DAY_MS;
    return new Date(t).toISOString().slice(0, 10);
  }

  // 2.13.0：新闻日 D 的起点（epoch ms）。北京 D 08:00 == UTC D 00:00。
  function newsDayStart(day) {
    return Date.parse(String(day) + 'T00:00:00Z');
  }

  // 3.10.1：一组「可用新闻日」里的相邻项（图谱页的日切换，设计文档 §7.4）。
  //   days 是归档索引里**有文件**的日期（升序、去重，YYYY-MM-DD；ISO 字符串可直接比较）。
  //   缺失日（周末、数据缺口、已裁剪日）由调用方先排除，这里只做「集合内相邻」，
  //   返回 '' 表示没有更早 / 更晚的可用日（端点）。
  function prevAvailable(days, day) {
    var best = '';
    for (var i = 0; i < (days || []).length; i++) {
      var d = days[i];
      if (d < day && d > best) best = d;
    }
    return best;
  }

  function nextAvailable(days, day) {
    var best = '';
    for (var i = 0; i < (days || []).length; i++) {
      var d = days[i];
      if (d > day && (!best || d < best)) best = d;
    }
    return best;
  }

  // 最近的可用日：等距取较早的一天（周末两侧等距时落到周五，与「往前看」的习惯一致）。
  // day 非法（不是 YYYY-MM-DD）或 days 为空 ⇒ ''，由调用方退回 latest。
  function nearestAvailable(days, day) {
    if (!days || !days.length || !/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) return '';
    var base = newsDayStart(day);
    var best = '';
    var bestDist = Infinity;
    for (var i = 0; i < days.length; i++) {
      var d = days[i];
      var dist = Math.abs(newsDayStart(d) - base);
      if (dist < bestDist || (dist === bestDist && d < best)) { best = d; bestDist = dist; }
    }
    return best;
  }

  var api = {
    DAY_MS: DAY_MS,
    newsDay: newsDay,
    newsToday: newsToday,
    addDays: addDays,
    newsDayStart: newsDayStart,
    prevAvailable: prevAvailable,
    nextAvailable: nextAvailable,
    nearestAvailable: nearestAvailable,
  };
  global.MacroNewsDay = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
