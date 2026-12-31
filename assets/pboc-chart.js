// assets/pboc-chart.js
// 中国人民银行政策层图表（水平步进序列 + 调整事件）。每个实例只画一个面板：
//   panel='policy'：隔夜/7 天逆回购操作利率（步进）+ LPR 1Y/5Y（月度报价步进）
//   panel='rrr'：法定存款准备金率（大型/中小型，步进）
//
// 交互与 fed-chart.js / kline-chart 同一套语义：时间线性横轴、滚轮 0.2/Ctrl 0.08、
// 光标锚点、160ms easeOutCubic、拖动平移、双击回最新；事件标记 hover 卡片可点链接。

(function () {
  'use strict';

  const DAY = 86400000;
  const PAD = { l: 12, r: 62, t: 22, b: 34 };
  const MIN_SPAN = 30 * DAY;
  const RANGES = { '1y': 365 * DAY, '3y': 3 * 365 * DAY, '5y': 5 * 365 * DAY, all: 0 };
  const COLORS = {
    omo_overnight: '#8a5a2b',
    omo_7d: '#2c5e8e',
    lpr_1y: '#1a6b3c',
    lpr_5y: '#7a4e9e',
    rrr_large: '#8a5a2b',
    rrr_small: '#2c5e8e',
  };
  const TYPE_LABELS = {
    rrr: '存款准备金率',
    omo_rate: '公开市场操作利率',
    lpr: 'LPR 报价',
    mlf: 'MLF',
    benchmark_rate: '存贷款基准利率',
    fx_rrr: '外汇存款准备金率',
  };
  const DIR_LABELS = { cut: '下调', hike: '上调', neutral: '机制调整' };

  const cssVar = (name, fallback) => {
    const v = getComputedStyle(document.documentElement).getPropertyValue(name);
    return (v && v.trim()) || fallback;
  };
  const ms = (t) => Date.parse(`${String(t || '').slice(0, 10)}T00:00:00Z`);
  const fmtDate = (m) => {
    const d = new Date(m);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  };
  const fmtPct = (v, d = 2) => (Number.isFinite(Number(v)) ? `${Number(v).toFixed(d)}%` : '—');
  const fmtDelta = (v) => {
    if (v === null || v === undefined || !Number.isFinite(Number(v))) return '—';
    const n = Number(v);
    return `${n > 0 ? '+' : ''}${Number(n.toFixed(3))}pp`;
  };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (m) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]
  ));
  const KEEP_PAD = 10;
  function inHoverBridge(p, box) {
    if (!p || !box || !Number.isFinite(box.ex)) return false;
    if (Math.abs(p.x - box.ex) <= KEEP_PAD) return true;
    const l = Math.min(box.ex, box.left) - KEEP_PAD;
    const r = Math.max(box.ex, box.right) + KEEP_PAD;
    return p.x >= l && p.x <= r && p.y >= box.top - KEEP_PAD && p.y <= box.bottom + KEEP_PAD;
  }
  const sameView = (a, b) => !!a && !!b && a.t1 === b.t1 && a.span === b.span;

  class PbocChart {
    constructor(root, opts) {
      this.root = root.tagName === 'CANVAS' ? root.parentElement : root;
      this.canvas = root.tagName === 'CANVAS' ? root : document.createElement('canvas');
      if (this.canvas.parentElement !== this.root) this.root.appendChild(this.canvas);
      this.ctx = this.canvas.getContext('2d');
      this.panel = (opts && opts.panel) || 'policy';
      this.onEventHover = (opts && opts.onEventHover) || null;
      this.onView = (opts && opts.onView) || null;

      this.rates = null;
      this.series = [];
      this.events = [];
      this.breaks = [];
      this.rangeKey = '5y';
      this.span = RANGES['5y'];
      this.t1 = Date.now();
      this.tMin = ms('2015-01-01');
      this.tMax = Date.now() + 45 * DAY;
      this.dataLast = Date.now();
      this.anim = null;
      this.hover = null;
      this.highlight = '';

      this._dragX = 0;
      this._dragT1 = 0;
      this._dragging = false;
      this._hideTimer = 0;
      this._pin = null;

      this._tip = document.createElement('div');
      this._tip.className = 'fed-tip pb-tip';
      this._tip.hidden = true;
      this.root.appendChild(this._tip);

      this._tip.addEventListener('mouseenter', () => this._cancelHide());
      this._tip.addEventListener('mouseleave', () => { if (!this._pin) this._hideTipSoon(); });
      this._tip.addEventListener('click', (e) => {
        if (e.target.closest && e.target.closest('a')) return;
        e.preventDefault();
        this._togglePin();
      });

      this._bind();
      if (typeof ResizeObserver === 'function') {
        this._ro = new ResizeObserver(() => this.render());
        this._ro.observe(this.root);
      }
    }

    setData(doc) {
      this.rates = doc && doc.rates ? doc.rates : (doc || {});
      const allSeries = Array.isArray(this.rates.series) ? this.rates.series : [];
      const allEvents = ((doc && doc.events && doc.events.events) || (doc && doc.events) || []);
      this._docSeries = allSeries;
      this._docEvents = allEvents;
      this._allBreaks = (this.rates.breaks || []).filter((b) => b && b.active !== false);
      this.series = allSeries.filter((s) => (s.panel || 'policy') === this.panel && Array.isArray(s.steps) && s.steps.length);
      this.events = allEvents.filter((e) => (e.panel || 'policy') === this.panel);
      this.breaks = this._allBreaks;
      this._bounds();
      this.setRange(this.rangeKey, true);
      return this;
    }

    _bounds() {
      // 两个面板共享同一组时间边界，区间切换/拖动才能严格对齐
      const first = [];
      const last = [];
      for (const s of this._docSeries || []) {
        const steps = s.steps || [];
        if (steps.length) {
          first.push(ms(steps[0].t));
          last.push(ms(s.to || steps[steps.length - 1].t));
          if (s.asOf) last.push(ms(s.asOf));
        }
      }
      for (const b of this._allBreaks || []) first.push(ms(b.t));
      this.tMin = first.length ? Math.min(...first) : ms('2015-01-01');
      const dataLast = last.length ? Math.max(...last) : Date.now();
      const evLast = (this._docEvents || []).length
        ? Math.max(...this._docEvents.map((e) => ms(e.effectiveDate)))
        : 0;
      this.dataLast = Math.max(dataLast, evLast);
      this.tMax = this.dataLast + 20 * DAY;
    }

    setRange(key, silent) {
      this.rangeKey = key in RANGES ? key : '5y';
      this.unpin();
      const full = Math.max(DAY, this.tMax - this.tMin);
      const want = RANGES[this.rangeKey] || full;
      this.span = Math.max(MIN_SPAN, Math.min(full, want));
      this.t1 = this.rangeKey === 'all'
        ? this.tMax
        : Math.min(this.tMax, this.dataLast + 20 * DAY);
      if (this.span >= full - DAY) this.t1 = this.tMax;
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
      let lo = Infinity;
      let hi = -Infinity;
      const add = (v) => { if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } };
      for (const s of this.series) {
        const steps = s.steps || [];
        let prev = null;
        let inWin = false;
        for (const p of steps) {
          const m = ms(p.t);
          if (m < g.from) { prev = p; continue; }
          if (m > g.to + 2 * DAY) break;
          add(p.v);
          inWin = true;
        }
        // 窗口内没有新步进、但上一步的值仍在生效（未结束的序列或结束日在窗口之后）
        if (!inWin && prev) {
          const endMs = s.to ? ms(s.to) : Infinity;
          if (endMs >= g.from) add(prev.v);
        }
      }
      if (!Number.isFinite(lo)) { lo = 0; hi = 5; }
      if (hi - lo < 0.4) { lo -= 0.2; hi += 0.2; }
      const pad = (hi - lo) * 0.12;
      lo = Math.max(0, lo - pad);
      hi += pad;
      return { lo, hi };
    }

    // ── 交互 ────────────────────────────────────────────────────────────

    _bind() {
      const surface = this.root.closest('.kline-modal') || this.root;
      this.canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const plotW = Math.max(1, rect.width - PAD.l - PAD.r);
        const anchor = Math.max(0, Math.min(1, (e.clientX - rect.left - PAD.l) / plotW));
        const step = e.ctrlKey ? 0.08 : 0.2;
        const factor = 1 + (e.deltaY > 0 ? step : -step);
        this.zoomTo(this._targetSpan(factor), anchor, true);
      }, { passive: false });

      this.canvas.addEventListener('mousemove', (e) => this._onMove(e));
      this.canvas.addEventListener('mouseenter', () => this._cancelHide());
      this.canvas.addEventListener('mouseleave', () => {
        if (this._pin) return;
        this._hideTipSoon();
      });

      surface.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest && e.target.closest('.km-close')) return;
        if (e.target !== this.canvas) return;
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

      this.canvas.addEventListener('dblclick', () => this.reset());

      // —— 触摸手势（3.19.3，与 fed-chart 同构）：单指平移窗口、双指缩放跨度、
      //   双击回最新、单击钉明细。此前手机上双指被浏览器拿去做页面缩放（整卡放大）、
      //   单指只能滚动页面，时间窗口动不了（2026-12-31 真机反馈）。
      const TG = (typeof window !== 'undefined' && window.MacroTouchGestures) || null;
      if (TG) {
        TG.bind(this.canvas, {
          onPan: (dx) => {
            const g = this._geom();
            this.t1 = this._clampT1(this.t1 - (dx / g.plotW) * this.span);
            this._notifyView();
            this.render();
          },
          onPinch: (factor, clientX) => {
            const rect = this.canvas.getBoundingClientRect();
            const plotW = Math.max(1, rect.width - PAD.l - PAD.r);
            const anchor = Math.max(0, Math.min(1, (clientX - rect.left - PAD.l) / plotW));
            this.zoomTo(this._targetSpan(factor), anchor, false);
          },
          onTap: (x, y) => this._onMove({ clientX: x, clientY: y, target: this.canvas }),
          onDoubleTap: () => this.reset(),
        });
      }

      window.addEventListener('resize', () => this.render());
    }

    _clampT1(t1, span) {
      const full = Math.max(DAY, this.tMax - this.tMin);
      const s = Math.min(Number.isFinite(span) ? span : this.span, full);
      const minT1 = this.tMin + s;
      return Math.max(minT1, Math.min(this.tMax, t1));
    }

    _targetSpan(factor) {
      const full = Math.max(DAY, this.tMax - this.tMin);
      return Math.max(MIN_SPAN, Math.min(full, this.span * factor));
    }

    zoomTo(nextSpan, anchor, animate) {
      const span = Math.max(MIN_SPAN, Math.min(Math.max(DAY, this.tMax - this.tMin), nextSpan));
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
      const s0 = this.t1;
      const w0 = this.span;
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

    _inKeepZone(clientX, clientY) {
      const h = this.hover;
      if (!h || !h.event || this._tip.hidden) return false;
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
      if (this._pin) return;
      this._cancelHide();
      if (this._inKeepZone(e.clientX, e.clientY)) return;
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const g = this._geom();
      let best = null;
      for (const ev of this.events) {
        const m = ms(ev.effectiveDate);
        if (m < g.from - DAY || m > g.to + DAY) continue;
        const x = g.xOf(m);
        const d = Math.abs(x - mx);
        if (d <= 7 && (!best || d < best.d)) best = { d, ev, x };
      }
      const prevDate = this.hover && this.hover.event ? this.hover.event.effectiveDate : null;
      this.hover = {
        x: mx,
        y: my,
        ms: g.msAt(mx),
        event: best ? best.ev : null,
        eventX: best ? best.x : null,
        t1: this.t1,
        span: this.span,
      };
      const nextDate = best ? best.ev.effectiveDate : null;
      if (this.onEventHover && nextDate !== prevDate) this.onEventHover(best ? best.ev : null);
      this._showTip(rect, g);
      this.render();
    }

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

    _togglePin() {
      if (this._pin) { this.unpin(); return; }
      if (!this.hover || !this.hover.event) return;
      this._cancelHide();
      this._pin = this.hover.event.effectiveDate;
      this._tip.classList.add('pinned');
      if (this.onEventHover) this.onEventHover(this._pin);
      this.render();
    }

    unpin() {
      this._cancelHide();
      this._pin = null;
      this._tip.classList.remove('pinned');
      this._tip.hidden = true;
    }

    _valueAt(sec, m) {
      let best = null;
      for (const p of sec.steps || []) {
        if (ms(p.t) <= m) best = p; else break;
      }
      return best ? best.v : NaN;
    }

    _showTip(rect, g) {
      const tip = this._tip;
      const h = this.hover;
      if (!h) { tip.hidden = true; return; }
      const rows = [];
      if (h.event) {
        const ev = h.event;
        const same = this.events.filter((x) => x.effectiveDate === ev.effectiveDate);
        for (const e of same) {
          rows.push(`<div class="ft-d">${esc(e.effectiveDate)} <em>${esc(DIR_LABELS[e.direction] || '')}</em></div>`);
          rows.push(`<div class="ft-k">类型</div><div class="ft-v">${esc(TYPE_LABELS[e.type] || e.type)}${e.tenor ? ` · ${esc(e.tenor)}` : ''}</div>`);
          if (e.from !== null && e.to !== null) {
            rows.push(`<div class="ft-k">水平</div><div class="ft-v">${fmtPct(e.from)} → ${fmtPct(e.to)}（${fmtDelta(e.delta)}）</div>`);
          } else if (e.to !== null) {
            rows.push(`<div class="ft-k">水平</div><div class="ft-v">${fmtPct(e.to)}</div>`);
          }
          if (e.tiers) {
            const l = e.tiers.large;
            const s = e.tiers.small;
            rows.push(`<div class="ft-k">分档</div><div class="ft-v">大型 ${fmtPct(l.from)}→${fmtPct(l.to)} · 中小型 ${fmtPct(s.from)}→${fmtPct(s.to)}</div>`);
          }
          if (e.scope === 'targeted') rows.push('<div class="ft-v">定向调整（大型不变）</div>');
          if (e.weightedAvgAfter != null) rows.push(`<div class="ft-k">加权平均</div><div class="ft-v">约 ${fmtPct(e.weightedAvgAfter)}</div>`);
          rows.push(`<div class="ft-k">公告日</div><div class="ft-v">${esc(e.announceDate)}${e.announceDate !== e.effectiveDate ? '（生效日另列）' : ''}</div>`);
          if (e.title) rows.push(`<div class="ft-v">${esc(e.title)}</div>`);
          const links = [];
          if (e.sourceUrl) links.push(`<a href="${esc(e.sourceUrl)}" target="_blank" rel="noopener">${e.type === 'omo_rate' ? '人行公告' : '来源'}</a>`);
          if (e.pbocUrl && e.pbocUrl !== e.sourceUrl) links.push(`<a href="${esc(e.pbocUrl)}" target="_blank" rel="noopener">人行栏目</a>`);
          if (links.length) rows.push(`<div class="ft-l">${links.join(' · ')}</div>`);
          break;
        }
      } else {
        const dateStr = fmtDate(h.ms);
        const m = ms(dateStr);
        rows.push(`<div class="ft-d">${dateStr}</div>`);
        for (const s of this.series) {
          if (m < ms(s.from)) continue;
          if (s.to && m > ms(s.to)) continue;
          const v = this._valueAt(s, Math.min(m, Date.now()));
          if (!Number.isFinite(v)) continue;
          rows.push(`<div class="ft-k">${esc(s.label)}</div><div class="ft-v">${fmtPct(v)}</div>`);
        }
      }
      tip.innerHTML = rows.join('');
      tip.hidden = false;
      const tw = tip.offsetWidth || 200;
      const left = Math.min(Math.max(8, h.x + 14), Math.max(8, rect.width - tw - 8));
      tip.style.left = `${left}px`;
      tip.style.top = `${Math.max(6, Math.min(h.y + 12, rect.height - (tip.offsetHeight || 90) - 8))}px`;
    }

    // ── 绘制 ────────────────────────────────────────────────────────────

    render() {
      if (!this.rates) return;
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

      const faint = cssVar('--ink-faint', '#999');
      const rule = cssVar('--rule', '#e6e2d8');
      const ink = cssVar('--ink', '#2b2b2b');
      const accent = cssVar('--accent', '#8a5a2b');

      const g = this._geom();
      const { lo, hi } = this._domain(g);
      const yOf = (v) => PAD.t + g.plotH - ((v - lo) / Math.max(1e-9, hi - lo)) * g.plotH;
      this._yOf = yOf;

      // 网格 + 右侧刻度
      ctx.font = '11px system-ui';
      ctx.textAlign = 'left';
      const dec = this.panel === 'rrr' ? 1 : 2;
      for (let k = 0; k <= 5; k++) {
        const v = lo + ((hi - lo) * k) / 5;
        const y = yOf(v);
        ctx.strokeStyle = rule;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(PAD.l, y + 0.5);
        ctx.lineTo(w - PAD.r, y + 0.5);
        ctx.stroke();
        ctx.fillStyle = faint;
        ctx.fillText(`${v.toFixed(dec)}%`, w - PAD.r + 6, y + 4);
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

      // 步进曲线
      for (const s of this.series) {
        const steps = s.steps || [];
        if (!steps.length) continue;
        const color = COLORS[s.id] || accent;
        ctx.save();
        ctx.beginPath();
        ctx.rect(PAD.l, PAD.t, g.plotW, g.plotH);
        ctx.clip();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.7;
        ctx.setLineDash(s.id === 'omo_7d' ? [5, 3] : []);
        ctx.beginPath();

        let prev = null;
        let started = false;
        for (const p of steps) {
          const m = ms(p.t);
          if (m < g.from) { prev = p; continue; }
          if (m > g.to) break;
          if (!started) {
            if (prev) {
              ctx.moveTo(PAD.l, yOf(prev.v));
              ctx.lineTo(g.xOf(m), yOf(prev.v));
              ctx.lineTo(g.xOf(m), yOf(p.v));
            } else {
              ctx.moveTo(g.xOf(m), yOf(p.v));
            }
            started = true;
          } else {
            ctx.lineTo(g.xOf(m), yOf(prev ? prev.v : p.v));
            ctx.lineTo(g.xOf(m), yOf(p.v));
          }
          prev = p;
        }
        if (!started && prev) {
          const endM = s.to ? ms(s.to) : Infinity;
          if (endM >= g.from) {
            ctx.moveTo(PAD.l, yOf(prev.v));
            started = true;
          }
        }
        if (started && prev) {
          const endM = Math.min(g.to, s.to ? ms(s.to) : g.to);
          ctx.lineTo(g.xOf(Math.max(g.from, endM)), yOf(prev.v));
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      this._drawBreaks(ctx, g, faint);
      this._drawEvents(ctx, g, accent, ink, faint);

      if (this.hover && !this._dragging) {
        ctx.strokeStyle = 'rgba(0,0,0,.18)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(this.hover.x + 0.5, PAD.t);
        ctx.lineTo(this.hover.x + 0.5, PAD.t + g.plotH);
        ctx.stroke();
      }
    }

    _drawBreaks(ctx, g, faint) {
      for (const b of this.breaks) {
        const m = ms(b.t);
        if (m < g.from || m > g.to) continue;
        const x = g.xOf(m);
        ctx.strokeStyle = 'rgba(0,0,0,.28)';
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(x, PAD.t);
        ctx.lineTo(x, PAD.t + g.plotH);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = faint;
        ctx.font = '10px system-ui';
        ctx.textAlign = 'left';
        const label = b.t === '2026-11-02' ? '2026-11-02 口径切换' : `${b.t} ${b.label || ''}`;
        ctx.fillText(label, Math.min(x + 4, g.w - PAD.r - 100), PAD.t + 12);
      }
    }

    _drawEvents(ctx, g, accent, ink, faint) {
      const near = this.hover && this.hover.event ? this.hover.event.effectiveDate : '';
      for (const ev of this.events) {
        const m = ms(ev.effectiveDate);
        if (m < g.from || m > g.to) continue;
        const x = g.xOf(m);
        const on = ev.effectiveDate === this.highlight || ev.effectiveDate === near;
        ctx.strokeStyle = on ? 'rgba(43,43,43,.65)' : 'rgba(43,43,43,.24)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x + 0.5, PAD.t);
        ctx.lineTo(x + 0.5, PAD.t + g.plotH);
        ctx.stroke();
        ctx.setLineDash([]);

        const y = PAD.t - 6;
        ctx.fillStyle = on ? ink : accent;
        ctx.beginPath();
        if (ev.direction === 'cut') {
          ctx.moveTo(x, y + 3.5); ctx.lineTo(x + 3.2, y - 2.5); ctx.lineTo(x - 3.2, y - 2.5); ctx.closePath();
        } else if (ev.direction === 'hike') {
          ctx.moveTo(x, y - 3.5); ctx.lineTo(x + 3.2, y + 2.5); ctx.lineTo(x - 3.2, y + 2.5); ctx.closePath();
        } else {
          ctx.moveTo(x, y - 3); ctx.lineTo(x + 3, y); ctx.lineTo(x, y + 3); ctx.lineTo(x - 3, y); ctx.closePath();
        }
        ctx.fill();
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

  PbocChart.RANGES = RANGES;
  PbocChart.COLORS = COLORS;
  if (typeof module !== 'undefined' && module.exports) module.exports = { PbocChart, inHoverBridge, KEEP_PAD };
  if (typeof window !== 'undefined') window.PbocChart = PbocChart;
})();
