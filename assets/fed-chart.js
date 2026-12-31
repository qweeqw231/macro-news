// assets/fed-chart.js
// 联邦基金利率长历史图（3.8.0）。
//
// 与 assets/macro-chart.js 的**有意偏离**：横轴是**时间线性**（ms），不是点序号。
// 原因：三段点数差三个数量级（10 个年度点 / 2,400 个周均 / 6,600 个日频），
// 用点序号会把 1945–1954 压成 0.1% 宽度，长历史等于不可见。
// 视窗语义因此也改成「时间窗口」：span（毫秒）+ t1（右边缘）。
//
// 交互手感与 K 线 / 宏观图保持一致：
//   滚轮 0.2（Ctrl 0.08）、以光标为锚点、160ms easeOutCubic、拖动平移、
//   双击回最新、←/→ 平移、+/- 缩放（按键绑定在 app.js）。

(function () {
  'use strict';

  const DAY = 86400000;
  const PAD = { l: 12, r: 62, t: 22, b: 34 };
  const MIN_SPAN = 30 * DAY;
  const RANGES = { '1y': 365 * DAY, '3y': 3 * 365 * DAY, '5y': 5 * 365 * DAY, all: 0 };

  const cssVar = (name, fallback) => {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name);
    return (v && v.trim()) || fallback;
  };
  const ms = (t) => Date.parse(`${String(t).slice(0, 10)}T00:00:00Z`);
  const fmtDate = (m) => {
    const d = new Date(m);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  };
  const fmtRate = (v) => (Number.isFinite(Number(v)) ? String(Number(v)) : '—');
  const fmtPct = (v) => (Number.isFinite(v) ? `${Number(v).toFixed(2)}%` : '—');
  const fmtRange = (from, to) => {
    if (!Number.isFinite(from)) return '—';
    if (!Number.isFinite(to) || to === from) return `${Number(from).toFixed(2)}%`;
    return `${Number(from).toFixed(2)}–${Number(to).toFixed(2)}%`;
  };

  // 3.9.9：「标记 + 卡片」是一个整体，指针在这两者之间挪动时不能判成离开。
  //   卡片贴在标记右侧约 14px 处，指针从标记移向卡片必然先经过一段画布空白区；
  //   旧逻辑在 mousemove 里只按「离标记 ≤7px」判定，指针一进空白区就把卡片内容
  //   换成纯数值提示（或直接判空），于是链接永远点不到。
  //   判据取两条的并集：
  //     A) 仍在标记所在的那一列（|x - 标记| ≤ pad，纵向不限）；
  //     B) 标记与卡片之间的走廊（横向覆盖标记→卡片，纵向取卡片上下各扩 pad）。
  const KEEP_PAD = 10;
  function inHoverBridge(p, box) {
    if (!p || !box || !Number.isFinite(box.ex)) return false;
    if (Math.abs(p.x - box.ex) <= KEEP_PAD) return true;
    const l = Math.min(box.ex, box.left) - KEEP_PAD;
    const r = Math.max(box.ex, box.right) + KEEP_PAD;
    return p.x >= l && p.x <= r && p.y >= box.top - KEEP_PAD && p.y <= box.bottom + KEEP_PAD;
  }

  // 3.9.9：卡片位置与标记 x 都是**当前视窗**里算出来的。视窗一动（滚轮/拖动/换区间），
  //   同一个屏幕 x 下面已经是另一场会议的标记了；此时若还按旧的 eventX 判「还在整体里」，
  //   卡片会一直停在上一次的会议上，指针怎么移都不更新（实测：切到邻近会议后整段不刷新）。
  function sameView(a, b) {
    return !!a && !!b && a.t1 === b.t1 && a.span === b.span;
  }

  class FedChart {
    constructor(root, opts) {
      this.root = root.tagName === 'CANVAS' ? root.parentElement : root;
      this.canvas = root.tagName === 'CANVAS' ? root : document.createElement('canvas');
      if (this.canvas.parentElement !== this.root) this.root.appendChild(this.canvas);
      this.ctx = this.canvas.getContext('2d');
      this.onEventHover = (opts && opts.onEventHover) || null;
      this.onView = (opts && opts.onView) || null;

      this.dt = null;              // rates.json
      this.events = [];
      this.dotsByDate = new Map();
      this.rangeKey = '5y';
      this.span = RANGES['5y'];
      this.t1 = Date.now();
      this.anim = null;
      this.hover = null;           // {x, date, event}
      this.highlight = '';         // 与事件列表双向高亮的日期
      this._dragX = 0;
      this._dragT1 = 0;
      this._dragging = false;

      this._tip = document.createElement('div');
      this._tip.className = 'fed-tip';
      this._tip.hidden = true;
      this.root.appendChild(this._tip);

      // 3.9.7：悬停卡片要能真的点到里面的链接（声明 / 记者会 / SEP）。
      //   指针从会议标记斜着移到卡片上时，中间必然有一段既不在画布「事件命中区」、
      //   也不在卡片上的空隙；所以关闭统一走 150ms 延迟，指针进卡片就取消。
      this._pin = null;        // 已固定的会议日期（点卡片正文固定，再点取消）
      this._hideTimer = 0;
      this._tip.addEventListener('mouseenter', () => this._cancelHide());
      this._tip.addEventListener('mouseleave', () => { if (!this._pin) this._hideTipSoon(); });
      this._tip.addEventListener('click', (e) => {
        if (e.target.closest && e.target.closest('a')) return;   // 链接照常打开
        e.preventDefault();
        this._togglePin();
      });

      this._bind();

      // 3.9.9：画布跟着容器画，但**容器变宽变窄不会自动重绘**。
      //   会议列表按可见窗口增减行数，滚动条一出现/消失，容器宽度就变 ~15px；
      //   位图还停在旧宽度，于是「画出来的标记」与「命中判定用的几何」相差十几像素 ——
      //   看着点的是这场，卡片给的是旁边那场（实测 2012-01-25 / 2012-08-01 两场）。
      //   window.resize 只覆盖外框变化，容器自身的变化只能靠观察。
      if (typeof ResizeObserver === 'function') {
        this._ro = new ResizeObserver(() => this.render());
        this._ro.observe(this.root);
      }
    }

    // ── 数据 ────────────────────────────────────────────────────────────

    setData(doc) {
      this.dt = doc && doc.rates ? doc.rates : doc;
      this.events = (doc && doc.events && doc.events.events) || (doc && doc.events) || [];
      const dots = (doc && doc.dots && doc.dots.periods) || [];
      this.dotsByDate = new Map(dots.map((p) => [p.date, p]));
      this._bounds();
      this.setRange(this.rangeKey, true);
      return this;
    }

    _bounds() {
      const first = [], last = [];
      for (const s of (this.dt && this.dt.segments) || []) {
        if (s.bars && s.bars.length) { first.push(ms(s.bars[0].t)); last.push(ms(s.bars[s.bars.length - 1].t)); }
      }
      this.tMin = first.length ? Math.min(...first) : Date.parse('1945-01-01T00:00:00Z');
      const dataLast = last.length ? Math.max(...last) : Date.now();
      const evLast = this.events.length ? ms(this.events[this.events.length - 1].date) : 0;
      this.tMax = Math.max(dataLast, evLast) + 45 * DAY;
      this.dataLast = dataLast;
    }

    setRange(key, silent) {
      this.rangeKey = key in RANGES ? key : '5y';
      // 3.9.7：换区间就把固定清掉 —— 卡片上的日期可能已经不在可见窗口里了
      this.unpin();
      const full = this.tMax - this.tMin;
      const want = RANGES[this.rangeKey] || full;
      this.span = Math.max(MIN_SPAN, Math.min(full, want));
      this.t1 = this.rangeKey === 'all' ? this.tMax : Math.min(this.tMax, this.dataLast + 45 * DAY);
      if (this.span >= full - DAY) { this.t1 = this.tMax; }
      if (!silent) this._notifyView();
      this.render();
    }

    visibleRange() {
      const t1 = this.t1;
      const t0 = Math.max(this.tMin, t1 - this.span);
      return { from: t0, to: t1 };
    }

    // ── 坐标 ────────────────────────────────────────────────────────────

    _geom() {
      const w = Math.max(1, this.root.clientWidth);
      const h = Math.max(1, this.root.clientHeight);
      const plotW = Math.max(1, w - PAD.l - PAD.r);
      const plotH = Math.max(1, h - PAD.t - PAD.b);
      const { from, to } = this.visibleRange();
      const xOf = (m) => PAD.l + ((m - from) / Math.max(1, to - from)) * plotW;
      const msAt = (x) => from + ((x - PAD.l) / plotW) * (to - from);
      return { w, h, plotW, plotH, xOf, msAt, from, to };
    }

    _domain(g) {
      let lo = Infinity, hi = -Infinity;
      const add = (v) => { if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } };
      for (const s of (this.dt && this.dt.segments) || []) {
        for (const b of s.bars || []) {
          const m = ms(b.t);
          if (m < g.from - 2 * DAY || m > g.to + 2 * DAY) continue;
          add(b.v);
        }
      }
      for (const st of (this.dt && this.dt.target) || []) {
        const m = ms(st.t);
        if (m < g.from - 40 * DAY || m > g.to + 2 * DAY) continue;
        add(st.from); add(st.to);
      }
      if (!Number.isFinite(lo)) { lo = 0; hi = 5; }
      if (hi - lo < 0.4) { lo -= 0.2; hi += 0.2; }
      const padV = (hi - lo) * 0.12;
      lo = Math.max(0, lo - padV);
      hi += padV;
      return { lo, hi };
    }

    // ── 交互（语义与 macro-chart.js 一致） ──────────────────────────────

    _bind() {
      const surface = this.root.closest('.kline-modal') || this.root;

      this.canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const pad = PAD;
        const plotW = Math.max(1, rect.width - pad.l - pad.r);
        const anchor = Math.max(0, Math.min(1, (e.clientX - rect.left - pad.l) / plotW));
        const step = e.ctrlKey ? 0.08 : 0.2;
        const factor = 1 + (e.deltaY > 0 ? step : -step);
        this.zoomTo(this._targetSpan(factor), anchor, true);
      }, { passive: false });

      this.canvas.addEventListener('mousemove', (e) => this._onMove(e));
      this.canvas.addEventListener('mouseenter', () => this._cancelHide());
      this.canvas.addEventListener('mouseleave', () => {
        // 3.9.7：不再立刻收卡片 —— 指针去点卡片上的「声明」链接时必然先离开画布
        if (this._pin) return;
        this._hideTipSoon();
      });

      surface.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest && e.target.closest('.km-close')) return;
        this._dragging = true;
        this._dragX = e.clientX;
        this._dragT1 = this.t1;
        this.canvas.style.cursor = 'grabbing';
        document.addEventListener('mousemove', this._onDocMove);
        document.addEventListener('mouseup', this._onDocUp);
      });
      this._onDocMove = (e) => {
        if (!this._dragging) return;
        const g = this._geom();
        const dx = e.clientX - this._dragX;
        const shift = (dx / g.plotW) * this.span;
        this.t1 = this._clampT1(this._dragT1 - shift);
        this._notifyView();
        this.render();
      };
      this._onDocUp = () => {
        this._dragging = false;
        this.canvas.style.cursor = '';
        document.removeEventListener('mousemove', this._onDocMove);
        document.removeEventListener('mouseup', this._onDocUp);
      };

      this.canvas.addEventListener('dblclick', () => {
        this.reset();
      });

      // —— 触摸手势（3.19.3，与 kline.js 手机端同一套语义）——
      //   此前没有任何 touch 绑定：手机上双指被浏览器拿去做**页面缩放**（整张卡片放大）、
      //   单指只能滚动页面，时间窗口动不了、历史看不了（2026-12-31 真机反馈）。
      const TG = (typeof window !== 'undefined' && window.MacroTouchGestures) || null;
      if (TG) {
        TG.bind(this.canvas, {
          // 单指平移：与桌面拖拽（surface mousedown → _onDocMove）同一方向约定
          onPan: (dx) => {
            const g = this._geom();
            this.t1 = this._clampT1(this.t1 - (dx / g.plotW) * this.span);
            this._notifyView();
            this.render();
          },
          // 双指缩放：锚点固定在双指中点（与滚轮同一 zoomTo 路径）
          onPinch: (factor, clientX) => {
            const rect = this.canvas.getBoundingClientRect();
            const plotW = Math.max(1, rect.width - PAD.l - PAD.r);
            const anchor = Math.max(0, Math.min(1, (clientX - rect.left - PAD.l) / plotW));
            this.zoomTo(this._targetSpan(factor), anchor, false);
          },
          // 单击：把明细浮窗钉在点击的时点上（触屏没有 hover，模拟一次 move）
          onTap: (x, y) => this._onMove({ clientX: x, clientY: y, target: this.canvas }),
          // 双击回最新
          onDoubleTap: () => this.reset(),
        });
      }

      window.addEventListener('resize', () => this.render());
    }

    _clampT1(t1, span) {
      const full = this.tMax - this.tMin;
      const s = Math.min(Number.isFinite(span) ? span : this.span, full);
      const minT1 = this.tMin + s;
      return Math.max(minT1, Math.min(this.tMax, t1));
    }

    _targetSpan(factor) {
      const full = this.tMax - this.tMin;
      return Math.max(MIN_SPAN, Math.min(full, this.span * factor));
    }

    zoomTo(nextSpan, anchor, animate) {
      const span = Math.max(MIN_SPAN, Math.min(this.tMax - this.tMin, nextSpan));
      const a = Number.isFinite(anchor) ? Math.max(0, Math.min(1, anchor)) : 1;
      const from = this.t1 - this.span;
      const anchorMs = from + this.span * a;
      const nextT1 = this._clampT1(anchorMs + span * (1 - a), span);
      this._animateTo(nextT1, span, animate);
    }

    zoomBy(factor, anchor, animate) {
      this.zoomTo(this.span * factor, anchor, animate);
    }

    panBy(px) {
      const g = this._geom();
      this._animateTo(this._clampT1(this.t1 + (px / g.plotW) * this.span), this.span, true);
    }

    reset() {
      this.setRange(this.rangeKey);
    }

    _animateTo(t1, span, animate) {
      cancelAnimationFrame(this._raf);
      if (!animate) {
        this.t1 = t1; this.span = span; this._notifyView(); this.render(); return;
      }
      const t0 = performance.now();
      const dur = 160;
      const s0 = this.t1, w0 = this.span;
      const step = (now) => {
        const k = Math.min(1, (now - t0) / dur);
        const e = 1 - Math.pow(1 - k, 3);
        this.t1 = s0 + (t1 - s0) * e;
        this.span = w0 + (span - w0) * e;
        this.render();
        if (k < 1) this._raf = requestAnimationFrame(step);
        else this._notifyView();
      };
      this._raf = requestAnimationFrame(step);
    }

    _notifyView() {
      if (this.onView) this.onView(this.visibleRange(), this.rangeKey);
    }

    highlightDate(date) {
      this.highlight = date || '';
      this.render();
    }

    // ── 悬停 ────────────────────────────────────────────────────────────

    /** 指针是否仍处在「标记 + 卡片」这个整体里（坐标用视口坐标，与 e.clientX/Y 同系） */
    _inKeepZone(clientX, clientY) {
      const h = this.hover;
      if (!h || !h.event || this._tip.hidden) return false;
      // 视窗变过就作废：旧的 eventX 已经不代表指针下面那个标记了
      if (!sameView(h, this)) return false;
      const cr = this.canvas.getBoundingClientRect();
      const tr = this._tip.getBoundingClientRect();
      return inHoverBridge(
        { x: clientX, y: clientY },
        {
          ex: cr.left + (h.eventX == null ? 0 : h.eventX),
          left: tr.left, right: tr.right, top: tr.top, bottom: tr.bottom,
        }
      );
    }

    _onMove(e) {
      // 3.9.7：卡片被固定时，指针在图上划来划去不再改写卡片内容
      if (this._pin) return;
      this._cancelHide();
      // 3.9.9：卡片开着时，指针在「标记 → 卡片」这段空白上移动不能改写卡片
      if (this._inKeepZone(e.clientX, e.clientY)) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const g = this._geom();
      let best = null;
      for (const ev of this.events) {
        const m = ms(ev.date);
        if (m < g.from - DAY || m > g.to + DAY) continue;
        const x = g.xOf(m);
        const d = Math.abs(x - mx);
        if (d <= 7 && (!best || d < best.d)) best = { d, ev, x };
      }
      const prevDate = this.hover && this.hover.event ? this.hover.event.date : null;
      this.hover = {
        x: mx,
        y: my,
        ms: g.msAt(mx),
        event: best ? best.ev : null,
        eventX: best ? best.x : null,
        // 记录算这一份坐标时的视窗，供 _inKeepZone 判断是否已经过期
        t1: this.t1,
        span: this.span,
      };
      if (this.onEventHover && (best ? best.ev.date : null) !== prevDate) {
        this.onEventHover(best ? best.ev : null);
      }
      this._showTip(rect, g);
      this.render();
    }

    // ── 卡片的开关（3.9.7） ──────────────────────────────────────────────
    // 关统一走延迟：指针从标记斜着移到卡片会经过一段空隙，立刻关就等于「永远点不上链接」。
    // 只有当指针既不在画布事件命中区、也不在卡片上时，150ms 后才真的收起来。

    _cancelHide() {
      if (this._hideTimer) { clearTimeout(this._hideTimer); this._hideTimer = 0; }
    }

    _hideTipSoon() {
      this._cancelHide();
      this._hideTimer = setTimeout(() => {
        this._hideTimer = 0;
        if (this._pin) return;
        this.hover = null;
        this._tip.hidden = true;
        this._tip.classList.remove('pinned');
        if (this.onEventHover) this.onEventHover(null);
        this.render();
      }, 150);
    }

    /** 点卡片正文固定 / 取消固定（不新增按钮：卡片本身就是开关） */
    _togglePin() {
      if (this._pin) { this.unpin(); return; }
      if (!this.hover || !this.hover.event) return;
      this._cancelHide();
      this._pin = this.hover.event.date;
      this._tip.classList.add('pinned');
      if (this.onEventHover) this.onEventHover(this._pin);
      this.render();
    }

    /** 清掉固定并收起卡片（换区间、关弹窗、Esc 时调用） */
    unpin() {
      this._cancelHide();
      this._pin = null;
      this._tip.classList.remove('pinned');
      this._tip.hidden = true;
    }

    _showTip(rect, g) {
      const tip = this._tip;
      const h = this.hover;
      if (!h) { tip.hidden = true; return; }
      const ev = h.event;
      const rows = [];
      if (ev) {
        const tgt = this._targetAt(ev.date);
        rows.push(`<div class="ft-d">${ev.date}${ev.scheduled ? ' <em>未召开</em>' : ''}</div>`);
        rows.push(`<div class="ft-k">目标区间</div><div class="ft-v">${fmtRange(tgt.from, tgt.to)}</div>`);
        rows.push(`<div class="ft-k">点阵图 SEP</div><div class="ft-v">${ev.sep ? '有' : '无'}</div>`);
        const links = [];
        if (ev.statementUrl) links.push(`<a href="${ev.statementUrl}" target="_blank" rel="noopener">声明</a>`);
        if (ev.presUrl) links.push(`<a href="${ev.presUrl}" target="_blank" rel="noopener">记者会</a>`);
        if (ev.sepUrl) links.push(`<a href="${ev.sepUrl}" target="_blank" rel="noopener">SEP</a>`);
        if (links.length) rows.push(`<div class="ft-l">${links.join(' · ')}</div>`);
        const period = this.dotsByDate.get(ev.date);
        if (period) {
          rows.push('<div class="ft-dots">');
          for (const hz of period.horizons || []) {
            const bins = Object.entries(hz.bins || {})
              .sort((a, b) => Number(a[0]) - Number(b[0]))
              .map(([v, c]) => `${fmtRate(v)}×${c}`)
              .join(' ');
            rows.push(`<div class="ft-h"><b>${hz.label}</b> 中位 ${fmtRate(hz.median)}%`
              + `<span class="ft-b">${bins}（${hz.n} 人）</span></div>`);
          }
          rows.push('</div>');
        } else if (ev.sep && !period) {
          // 3.9.8：events 说这场有 SEP，但 dots.json 没有这一期的中位数明细
          //   （明细目前只回溯到 2025-03）。不能静默省略 —— 否则看起来像「这场没有
          //   点阵图」，而实际是「有，但我们没收录」。仍然只是同一个 rows 里的一行。
          rows.push(ev.scheduled
            ? '<div class="ft-na">点阵图中位数将在会后公布</div>'
            : '<div class="ft-na">本次点阵图中位数未收录（明细自 2025-03 起收录）</div>');
        }
      } else {
        const v = this._valueAt(h.ms);
        const tgt = this._targetAt(fmtDate(h.ms));
        rows.push(`<div class="ft-d">${fmtDate(h.ms)}</div>`);
        rows.push(`<div class="ft-k">有效利率</div><div class="ft-v">${fmtPct(v)}</div>`);
        rows.push(`<div class="ft-k">目标区间</div><div class="ft-v">${fmtRange(tgt.from, tgt.to)}</div>`);
      }
      tip.innerHTML = rows.join('');
      tip.hidden = false;
      const tw = tip.offsetWidth || 200;
      const left = Math.min(Math.max(8, h.x + 14), Math.max(8, rect.width - tw - 8));
      tip.style.left = `${left}px`;
      tip.style.top = `${Math.max(6, Math.min(h.y + 12, rect.height - (tip.offsetHeight || 90) - 8))}px`;
    }

    _targetAt(dateStr) {
      const m = ms(dateStr);
      let hit = { from: NaN, to: NaN };
      for (const st of (this.dt && this.dt.target) || []) {
        if (ms(st.t) <= m) hit = st; else break;
      }
      return hit;
    }

    _valueAt(m) {
      let best = null;
      for (const s of (this.dt && this.dt.segments) || []) {
        const bars = s.bars || [];
        if (!bars.length) continue;
        if (m < ms(bars[0].t) || m > ms(bars[bars.length - 1].t)) continue;
        let lo = 0, hi = bars.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (ms(bars[mid].t) < m) lo = mid + 1; else hi = mid;
        }
        const b = bars[lo];
        if (b && (!best || ms(b.t) > ms(best.t))) best = b;
      }
      return best ? best.v : NaN;
    }

    // ── 绘制 ────────────────────────────────────────────────────────────

    render() {
      if (!this.dt) return;
      const w = Math.max(1, this.root.clientWidth);
      const h = Math.max(1, this.root.clientHeight);
      const dpr = window.devicePixelRatio || 1;
      if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
        this.canvas.width = Math.round(w * dpr);
        this.canvas.height = Math.round(h * dpr);
      }
      const ctx = this.ctx;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const ink = cssVar('--ink', '#2b2b2b');
      const faint = cssVar('--ink-faint', '#999');
      const rule = cssVar('--rule', '#e6e2d8');
      const accent = cssVar('--accent', '#8a5a2b');

      const g = this._geom();
      const { lo, hi } = this._domain(g);
      const yOf = (v) => PAD.t + g.plotH - ((v - lo) / (hi - lo)) * g.plotH;
      this._yOf = yOf;

      // 网格 + 右侧刻度
      ctx.font = '11px system-ui';
      ctx.textAlign = 'left';
      const ticks = 5;
      for (let k = 0; k <= ticks; k++) {
        const v = lo + ((hi - lo) * k) / ticks;
        const y = yOf(v);
        ctx.strokeStyle = rule;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(PAD.l, y + 0.5);
        ctx.lineTo(w - PAD.r, y + 0.5);
        ctx.stroke();
        ctx.fillStyle = faint;
        ctx.fillText(`${v.toFixed(1)}%`, w - PAD.r + 6, y + 4);
      }

      // 横轴年份
      ctx.textAlign = 'center';
      for (const t of this._xTicks(g)) {
        const x = g.xOf(t.ms);
        if (x < PAD.l || x > w - PAD.r) continue;
        ctx.strokeStyle = rule;
        ctx.beginPath();
        ctx.moveTo(x + 0.5, PAD.t);
        ctx.lineTo(x + 0.5, PAD.t + g.plotH);
        ctx.stroke();
        ctx.fillStyle = faint;
        ctx.fillText(t.label, x, h - 12);
      }

      // 目标区间：2008-12-16 前是单值（细阶梯线），之后才是带
      this._drawTarget(ctx, g, yOf, accent);

      // 三段数据
      for (const s of this.dt.segments || []) {
        const bars = s.bars || [];
        if (!bars.length) continue;
        ctx.save();
        ctx.beginPath();
        ctx.rect(PAD.l, PAD.t, g.plotW, g.plotH);
        ctx.clip();
        ctx.strokeStyle = s.dashed ? '#b9b3a4' : accent;
        ctx.lineWidth = s.dashed ? 1.4 : 1.6;
        ctx.setLineDash(s.dashed ? [4, 3] : []);
        ctx.beginPath();
        let started = false;
        for (const b of bars) {
          const m = ms(b.t);
          if (m < g.from - DAY || m > g.to + DAY) continue;
          const x = g.xOf(m), y = yOf(b.v);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        if (s.dashed) {                       // 年度点：画成小圆点，避免误读成连续日频
          ctx.fillStyle = '#b9b3a4';
          for (const b of bars) {
            const m = ms(b.t);
            if (m < g.from - DAY || m > g.to + DAY) continue;
            ctx.beginPath();
            ctx.arc(g.xOf(m), yOf(b.v), 2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }

      this._drawBreaks(ctx, g, yOf, faint, rule);
      this._drawEvents(ctx, g, accent, ink, faint);

      // 悬停竖线
      if (this.hover && !this._dragging) {
        ctx.strokeStyle = 'rgba(0,0,0,.18)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(this.hover.x + 0.5, PAD.t);
        ctx.lineTo(this.hover.x + 0.5, PAD.t + g.plotH);
        ctx.stroke();
      }
    }

    _drawTarget(ctx, g, yOf, accent) {
      const steps = (this.dt.target || []).filter((s) => Number.isFinite(s.from));
      if (!steps.length) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(PAD.l, PAD.t, g.plotW, g.plotH);
      ctx.clip();
      for (let i = 0; i < steps.length; i++) {
        const s = steps[i];
        const next = steps[i + 1];
        const x0 = Math.max(PAD.l, g.xOf(ms(s.t)));
        const x1 = next ? Math.min(PAD.l + g.plotW, g.xOf(ms(next.t))) : PAD.l + g.plotW;
        if (x1 <= PAD.l || x0 >= PAD.l + g.plotW) continue;
        if (s.to > s.from) {
          ctx.fillStyle = accent;
          ctx.globalAlpha = 0.13;
          ctx.fillRect(x0, yOf(s.to), Math.max(1, x1 - x0), Math.max(1, yOf(s.from) - yOf(s.to)));
          ctx.globalAlpha = 1;
        } else {
          ctx.strokeStyle = accent;
          ctx.globalAlpha = 0.55;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x0, yOf(s.from));
          ctx.lineTo(x1, yOf(s.from));
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
      }
      ctx.restore();
    }

    _drawBreaks(ctx, g, yOf, faint, rule) {
      for (const b of (this.dt.breaks || [])) {
        if (!b.active) continue;
        const m = ms(b.t);
        if (m < g.from || m > g.to) continue;
        const x = g.xOf(m);
        ctx.strokeStyle = b.closed ? 'rgba(0,0,0,.12)' : 'rgba(0,0,0,.28)';
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(x, PAD.t);
        ctx.lineTo(x, PAD.t + g.plotH);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = faint;
        ctx.font = '10px system-ui';
        ctx.textAlign = 'left';
        ctx.fillText(b.closed ? '周频→日频' : '1954 · 断点', x + 4, PAD.t + 12);
      }
    }

    _drawEvents(ctx, g, accent, ink, faint) {
      const near = this.hover && this.hover.event ? this.hover.event.date : '';
      for (const ev of this.events) {
        const m = ms(ev.date);
        if (m < g.from || m > g.to) continue;
        const x = g.xOf(m);
        const on = ev.date === this.highlight || ev.date === near;
        ctx.strokeStyle = ev.scheduled ? 'rgba(138,90,43,.22)' : (on ? 'rgba(43,43,43,.65)' : 'rgba(43,43,43,.28)');
        ctx.lineWidth = 1;
        ctx.setLineDash(ev.scheduled ? [2, 4] : [3, 3]);
        ctx.beginPath();
        ctx.moveTo(x + 0.5, PAD.t);
        ctx.lineTo(x + 0.5, PAD.t + g.plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        const y = PAD.t - 6;
        ctx.fillStyle = ev.scheduled ? 'rgba(138,90,43,.45)' : (on ? ink : accent);
        if (ev.sep) ctx.fillRect(x - 2.5, y - 2.5, 5, 5);
        else {
          ctx.beginPath();
          ctx.moveTo(x, y - 3.5);
          ctx.lineTo(x + 3.2, y + 2.5);
          ctx.lineTo(x - 3.2, y + 2.5);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    _xTicks(g) {
      const spanDays = (g.to - g.from) / DAY;
      const out = [];
      const y0 = new Date(g.from).getUTCFullYear();
      const y1 = new Date(g.to).getUTCFullYear();
      const step = spanDays > 60 * 365 ? 20 : spanDays > 25 * 365 ? 10 : spanDays > 8 * 365 ? 5 : spanDays > 3 * 365 ? 2 : 1;
      const start = Math.ceil(y0 / step) * step;
      for (let y = start; y <= y1 + 1; y += step) {
        const m = Date.UTC(y, 0, 1);
        if (m < g.from || m > g.to) continue;
        out.push({ ms: m, label: String(y) });
      }
      return out;
    }
  }

  FedChart.RANGES = RANGES;
  // 几何判据同时给 tests 用（require 浏览器同一份实现，避免两处写两遍）
  if (typeof module !== 'undefined' && module.exports) module.exports = { FedChart, inHoverBridge, KEEP_PAD };
  if (typeof window !== 'undefined') window.FedChart = FedChart;
})();
