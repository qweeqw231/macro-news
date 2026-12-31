/* assets/touch-gestures.js
 * 3.19.3：抽屉图表的触摸手势共享层 —— 单指平移、双指缩放、单击钉明细、双击回最新。
 *
 * 背景（2026-12-31 真机反馈）：kline.js 自己实现了完整触摸手势（手机上好用），
 * 但 macro-chart / fed-chart / pboc-chart 三张自绘 canvas 没有 touch 绑定 ——
 * 手机上双指被浏览器拿去做**页面缩放**（整张卡片放大缩小）、单指只能滚动页面，
 * 时间窗口完全动不了。这个模块把 kline.js 验证过的判定逻辑抽成共享实现，
 * 三张图各自用自己的 zoomBy / pan / reset API 接上。
 *
 * 只负责手势判定（tap/pinch/pan 的识别与 preventDefault），不做任何渲染 ——
 * 语义与坐标系由调用方决定，保持与各自的桌面滚轮/拖拽完全一致。
 *
 * 用法：
 *   MacroTouchGestures.bind(canvas, {
 *     onPan(dx, clientX),          // 单指水平增量（px）；方向语义由调用方定
 *     onPinch(factor, clientX),    // 双指：factor = 起始距离/当前距离，<1 = 放大
 *     onTap(clientX, clientY),     // 单击（位移 <10px 且 <300ms）
 *     onDoubleTap(clientX, clientY), // 双击（两次单击间隔 <320ms 且位移 <32px）
 *   });
 */
(function (global) {
  'use strict';

  function tdist(a, b) {
    var dx = a.clientX - b.clientX, dy = a.clientY - b.clientY;
    return Math.hypot(dx, dy) || 1;
  }

  function bind(canvas, h) {
    if (!canvas || typeof canvas.addEventListener !== 'function') return;
    var pinch = null;    // { dist } —— 双指起始距离
    var start = null;    // { x, y, t } —— 单指起点
    var panLast = null;  // 上一次单指 clientX（增量用）
    var moved = false;   // 位移超阈值（tap 判定用）
    var lastTap = null;  // { t, x } —— 上一次单击

    canvas.addEventListener('touchstart', function (e) {
      if (e.touches.length >= 2) {
        pinch = { dist: tdist(e.touches[0], e.touches[1]) };
        start = null; panLast = null;
        if (e.cancelable) e.preventDefault();   // 双指归我，不交给浏览器页面缩放
        return;
      }
      pinch = null; moved = false;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: performance.now() };
      panLast = e.touches[0].clientX;
      if (e.cancelable) e.preventDefault();
    }, { passive: false });

    canvas.addEventListener('touchmove', function (e) {
      if (e.touches.length >= 2) {
        if (!pinch) pinch = { dist: tdist(e.touches[0], e.touches[1]) };
        var d = tdist(e.touches[0], e.touches[1]);
        var cx = (e.touches[0].clientX + e.touches[1].clientX) / 2;
        // 两指张开（d > 起始）= 放大 ⇒ factor < 1（与 kline.js 的 pinch 口径一致）
        if (h.onPinch) h.onPinch(pinch.dist / d, cx);
        if (e.cancelable) e.preventDefault();
        return;
      }
      if (start) {
        var x = e.touches[0].clientX, y = e.touches[0].clientY;
        if (Math.abs(x - start.x) > 10 || Math.abs(y - start.y) > 10) moved = true;
        if (h.onPan && panLast != null && x !== panLast) {
          var dx = x - panLast;
          panLast = x;
          if (Math.abs(dx) >= 1) h.onPan(dx, x);
        }
        if (e.cancelable) e.preventDefault();
      }
    }, { passive: false });

    canvas.addEventListener('touchend', function (e) {
      if (pinch) {
        if (e.touches.length >= 2) return;
        pinch = null; start = null; panLast = null;
        return;
      }
      var t = e.changedTouches && e.changedTouches[0];
      if (!t) { start = null; panLast = null; return; }
      var now = performance.now();
      if (!moved && start && now - start.t < 300) {
        if (lastTap && now - lastTap.t < 320 && Math.abs(t.clientX - lastTap.x) < 32) {
          lastTap = null; start = null; panLast = null;
          if (h.onDoubleTap) h.onDoubleTap(t.clientX, t.clientY);
          return;
        }
        lastTap = { t: now, x: t.clientX };
        if (h.onTap) h.onTap(t.clientX, t.clientY);
      } else {
        lastTap = null;
      }
      start = null; panLast = null;
    });

    canvas.addEventListener('touchcancel', function () {
      pinch = null; start = null; panLast = null; lastTap = null;
    });
  }

  var API = { bind: bind, tdist: tdist };
  global.MacroTouchGestures = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : this);
