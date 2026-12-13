/* assets/graph.js
 * 3.10.0：热点-传导图谱视图（#view-graph）。
 *
 * 职责边界（设计文档 §0.2 / §6）：
 *   · 渲染只有这一份前端 —— 每天的差异全在 data/graph/day/<新闻日>.json 里；
 *   · 数值口径不在这里算（热度、涨跌、相关性、verdict 都是归档里写好的字段），
 *     这里只做「取数 → 画图 → 展示归档信息」；
 *   · ECharts 按需注入：index.html 不写 <script>，首次进本视图才由这里插进 <head>，
 *     所以 scripts/asset-version-guard.mjs 不覆盖它 —— 缓存串由下面的 GRAPH_ASSET_V 手工维护，
 *     换 ECharts 版本必须同步改这个常量。
 *
 * 取数路径只有一条（§7.4）：data/graph/index.json → 第一个 enabled 的粒度分组 →
 * 该分组 items 里 file 非空的日期构成「可用新闻日」days → 目标日（latest / URL 子段 /
 * 日切换控件）对应的条目 → data/graph/<dir>/<file>。不拼日期、不猜目录；
 * pruned / 没有文件的条目一律不发请求（避免 404 噪音）。
 */
(function () {
  'use strict';

  /** assets/echarts.min.js 的缓存串（不进 index.html，见文件头） */
  const GRAPH_ASSET_V = '20261212b';
  /** 前端期望的口径版本；归档的 calcVersion 与它不同就在页脚明示「旧口径」 */
  const GRAPH_CALC_VERSION = 'g1.0.0';
  const DATA_DIR = 'data/graph';
  /** 宽度 < 600：单列 + 圆形布局 + 关掉常显标签 + 详情走底部抽屉（§6.2 / §6.3） */
  const MOBILE_W = 600;

  // 配色：主题按 key 固定（§3「前端筛选与配色依赖 key」）；红涨绿跌沿用站内 --up / --down
  const THEME_COLORS = {
    ai: '#2c5e8e', fx: '#3f7d8c', cewc: '#8b5a2b', tariff: '#7d5a8c', ashare: '#a8552b',
    geo: '#5c6470', consume: '#b0852b', oil: '#4a6b3a', bank: '#2f6f9f', gold: '#a67c00',
    fiscal: '#6b5b95', fed: '#8e4a5a', pboc: '#2a7f7f',
  };
  const COLOR_UP = '#b3261e';
  const COLOR_DOWN = '#1a6b3c';
  const COLOR_FLAT = '#9a9a9a';
  const VERDICT_COLORS = { '对上': '#2c5e8e', '背离': '#8b5a2b', '中性': '#9a9a9a' };
  const LAYERS = [
    { id: 'hot', label: '热点层', hint: '主题 + 事件' },
    { id: 'trans', label: '传导层', hint: '传导假设边' },
    { id: 'corr', label: '互作用层', hint: '相关边' },
  ];
  /** 被降级的层在筛选里置灰并标「本日无此层」。events 降级不置灰热点层 ——
   *  §2.5 要求「主题层与标的层照常渲染」，只是没有事件节点；instruments 降级同理（无对应开关）。 */
  const LAYER_OF_DEGRADED = { transmissions: 'trans', correlations: 'corr' };

  const S = {
    inited: false,
    index: null,
    group: null,          // 第一个 enabled 的粒度分组（本期恒为 day）
    days: [],             // 该分组里 file 非空的新闻日（升序）；缺失日不进这里
    note: '',             // 规范化提示（该日无归档 / 已超出保留窗口）
    doc: null,            // 当前显示的日归档
    day: null,
    layers: { hot: true, trans: true, corr: true },
    sel: null,            // { type: 'node' | 'edge', id }
    scope: null,          // 选中谱系的可视范围 { nodes:Set, edges:Set }；未选中为 null
    hoverLocked: false,   // series.emphasis.disabled 当前是否为 true（选中态下锁住 hover）
    pendingSel: null,     // 刷新恢复用 { day, type, id, name }：等 renderChart 建好索引才落
    suppressDrawer: false, // 恢复态：手机上只亮图与面板内容，不把底部抽屉拉起来
    selNote: '',          // 恢复失败的一行提示（与日期规范化提示共用 #gpDayNote）
    chart: null,
    echartsFailed: false,
    mobile: false,
    nodeIndex: new Map(), // 节点 id → dataIndex
    linkIndex: new Map(), // 边 id → dataIndex
    links: [],            // 当前图里边的纯数据副本（id/source/target），算谱系范围用
  };

  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (m) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const num = (v, d = 2) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(d) : '—');
  const signed = (v, d = 2) => (typeof v === 'number' && Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(d)}` : '—');
  const pct = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${v.toFixed(2)}%` : '—');
  const themeColor = (key) => THEME_COLORS[key] || '#6b6b6b';
  const chgColor = (chg) => (typeof chg !== 'number' || chg === 0 ? COLOR_FLAT : chg > 0 ? COLOR_UP : COLOR_DOWN);
  const addDays = (day, n) => (window.MacroNewsDay ? window.MacroNewsDay.addDays(day, n) : day);

  /** 归档时间 → 「2026-12-12 09:10」（北京时间；归档里就是 +08:00 的 ISO） */
  function fmtArchivedAt(iso) {
    const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(String(iso || ''));
    return m ? `${m[1]} ${m[2]}` : '—';
  }
  const fmtTime = (iso) => {
    const m = /T(\d{2}:\d{2})/.exec(String(iso || ''));
    return m ? m[1] : '';
  };

  // ── 状态（存 uiState.graph，同标签刷新恢复；不写进 URL）──────────────────
  //
  // 3.12.2：除层筛选外，还把「选中项 + 它属于哪个新闻日」存下来。
  //   · 选中项不能直接写回 S.sel —— restore() 在 boot 里、早于 show()，紧随其后的
  //     loadDay() 会清空 S.sel（切日本来就该清），所以只存 pending，等 renderChart()
  //     建好 nodeIndex / linkIndex 再落（见 applyPendingSelection）。
  //   · 存 day 是为了跨日判定：归档按新闻日切开、每天节点集合不同，day 不符就不猜。
  function restore(state) {
    if (!state || typeof state !== 'object') return;
    if (state.layers) {
      for (const l of LAYERS) {
        if (typeof state.layers[l.id] === 'boolean') S.layers[l.id] = state.layers[l.id];
      }
    }
    const g = state.sel;
    if (g && (g.type === 'node' || g.type === 'edge') && typeof g.id === 'string' && g.id) {
      S.pendingSel = {
        day: typeof g.day === 'string' ? g.day : '',
        type: g.type,
        id: g.id,
        name: typeof g.name === 'string' ? g.name : '',
      };
    }
  }
  function getState() {
    return {
      layers: { hot: S.layers.hot, trans: S.layers.trans, corr: S.layers.corr },
      sel: S.sel ? { day: S.day || '', type: S.sel.type, id: S.sel.id, name: selName(S.sel) } : null,
    };
  }

  /** 选中项的显示名：只给「恢复失败」那一行提示用，取不到就返回空串 */
  function selName(sel) {
    if (!S.doc || !sel) return '';
    if (sel.type === 'edge') {
      const tr = (S.doc.transmissions || []).find((x) => x.id === sel.id);
      if (tr) return tr.label || '';
      const co = (S.doc.correlations || []).find((x) => x.id === sel.id);
      return co ? `${instShort(co.a)} × ${instShort(co.b)}` : '';
    }
    const t = (S.doc.themes || []).find((x) => x.id === sel.id);
    if (t) return t.name;
    const n = (S.doc.instruments || []).find((x) => x.id === sel.id);
    if (n) return n.name;
    const e = (S.doc.events || []).find((x) => x.id === sel.id);
    return e ? e.title : '';
  }

  // ── ECharts 按需注入 ───────────────────────────────────────────────────
  let echartsPromise = null;
  function loadECharts() {
    if (window.echarts) return Promise.resolve(window.echarts);
    if (echartsPromise) return echartsPromise;
    echartsPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = `assets/echarts.min.js?v=${GRAPH_ASSET_V}`;
      s.async = true;
      s.onload = () => (window.echarts ? resolve(window.echarts) : reject(new Error('echarts 未挂到 window')));
      s.onerror = () => { s.remove(); reject(new Error('图表库加载失败')); };
      document.head.appendChild(s);
    });
    return echartsPromise;
  }

  // ── 取数 ───────────────────────────────────────────────────────────────
  async function getJSON(url, cache) {
    const r = await fetch(url, { cache: cache || 'default' });
    if (!r.ok) throw new Error(`${url} HTTP ${r.status}`);
    return r.json();
  }

  /** 读索引 → 第一个 enabled 的粒度分组（本期恒 day），并算出可用新闻日 */
  async function loadIndex() {
    const idx = await getJSON(`${DATA_DIR}/index.json`, 'no-cache');
    S.index = idx || null;
    const groups = idx && idx.granularities ? Object.values(idx.granularities) : [];
    S.group = groups.find((g) => g && g.enabled) || null;
    S.days = groupDays();
    if (!S.group || !S.days.length) return null;
    return S.group;
  }

  /** 可用新闻日：该分组 items 里 file 非空的日期，升序去重（§7.4）。
   *  pruned（file: null）与缺失条目只留在索引里，不进这里 —— 前/后按钮因此天然跳过它们。 */
  function groupDays() {
    if (!S.group) return [];
    const out = new Set();
    for (const e of S.group.items || []) {
      if (e && e.file && /^\d{4}-\d{2}-\d{2}$/.test(e.day)) out.add(e.day);
    }
    return [...out].sort();
  }

  const itemOf = (day) => (S.group ? (S.group.items || []).find((e) => e && e.day === day) || null : null);
  const latestDay = () => (S.days.length ? S.days[S.days.length - 1] : '');

  /** URL 子段：`#view-graph/<新闻日>`；没有子段返回 '' */
  function hashDay() {
    const m = /^#view-graph\/([A-Za-z0-9_-]+)$/.exec(String(location.hash || ''));
    return m ? m[1] : '';
  }

  /** 请求的日期 → 实际要显示的日期：不在可用日集合里就规范到最近可用日（§7.4） */
  function resolveDay(want) {
    if (!S.days.length) return '';
    if (want && S.days.indexOf(want) >= 0) return want;
    const D = window.MacroNewsDay;
    const near = want && D && D.nearestAvailable ? D.nearestAvailable(S.days, want) : '';
    return near || latestDay();
  }

  /** 规范化说明：请求日与实际日不同时给一句人话，其余为空 */
  function dayNote(want, got) {
    if (!want || !got || want === got) return '';
    const it = itemOf(want);
    if (it && it.status === 'pruned') {
      const keep = (S.group && S.group.retention) || 180;
      return `${want} 已超出 ${keep} 天保留窗口，已显示最近的 ${got}`;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(want)) return `链接里的日期无效，已显示最近的 ${got}`;
    return `${want} 该日无归档，已显示最近的 ${got}`;
  }

  /** URL 与当前日对齐：push = 用户切日（进历史栈，可前进后退）；replace = 规范化 */
  function syncHash(mode) {
    if (!S.day) return;
    const h = `#view-graph/${S.day}`;
    if (location.hash === h) return;
    if (mode === 'push') history.pushState(null, '', h);
    else history.replaceState(null, '', h);
  }

  async function loadDay(day) {
    const it = itemOf(day);
    if (!it || !it.file) return false;      // pruned / 缺失：前端不发请求
    const doc = await getJSON(`${DATA_DIR}/${S.group.dir}/${it.file}`, 'default');
    S.doc = doc;
    S.day = day;
    S.sel = null;
    S.scope = null;       // 切日后旧谱系范围作废（renderChart 会重建）
    S.hoverLocked = false; // setOption(notMerge) 会重置 series，锁状态归零
    S.selNote = '';       // 恢复失败的提示只对那一天的刷新有效，切日即失效
    return true;
  }

  // ── 图数据 ─────────────────────────────────────────────────────────────
  function degradedSet() {
    const d = (S.doc && S.doc.meta && S.doc.meta.degraded) || [];
    return new Set(d);
  }
  function layerAvailable(id) {
    const deg = degradedSet();
    for (const k of deg) {
      if (LAYER_OF_DEGRADED[k] === id) return false;
    }
    // 没有数据也算「本日无此层」（例如相关边全部样本不足）
    if (!S.doc) return false;
    if (id === 'hot') return (S.doc.themes || []).length > 0;
    if (id === 'trans') return (S.doc.transmissions || []).length > 0;
    if (id === 'corr') return (S.doc.correlations || []).length > 0;
    return true;
  }

  function buildGraph() {
    const doc = S.doc;
    const nodes = [];
    const links = [];
    S.nodeIndex = new Map();
    S.linkIndex = new Map();
    S.links = [];
    if (!doc) return { nodes, links };
    const deg = degradedSet();
    const hasInstruments = !deg.has('instruments');
    const showHot = S.layers.hot && layerAvailable('hot');
    const showTrans = S.layers.trans && layerAvailable('trans');
    const showCorr = S.layers.corr && layerAvailable('corr');
    // 主题节点在「热点层」或「传导层」开启时显示 —— 传导边的源就是主题，
    // 关掉热点层后若连主题一起去掉，传导边会全部悬空。
    const showThemes = showHot || showTrans;
    const maxHeat = Math.max(1, ...(doc.themes || []).map((t) => t.heat || 0));

    if (showThemes) {
      for (const t of doc.themes || []) {
        nodes.push({
          id: t.id,
          name: t.short || t.name,
          fullName: t.name,
          kind: 'theme',
          key: t.key,
          symbol: 'circle',
          symbolSize: 20 + 34 * Math.sqrt((t.heat || 0) / maxHeat),
          itemStyle: { color: themeColor(t.key), borderColor: '#fff', borderWidth: 1.5 },
          label: { show: !S.mobile, position: 'right', formatter: t.short || t.name, fontSize: 12, color: '#1a1a1a' },
          raw: t,
        });
      }
    }
    if (showHot) {
      for (const e of doc.events || []) {
        const th = (doc.themes || []).find((t) => t.key === e.theme);
        if (!th || !showThemes) continue;
        nodes.push({
          id: e.id,
          name: e.title,
          fullName: e.title,
          kind: 'event',
          key: e.theme,
          symbol: 'circle',
          symbolSize: 9,
          itemStyle: { color: themeColor(e.theme), opacity: 0.45 },
          label: { show: false },
          emphasis: { label: { show: true, formatter: e.title.slice(0, 14) + (e.title.length > 14 ? '…' : ''), fontSize: 11 } },
          raw: e,
        });
        links.push({
          id: `te-${e.id}`,
          source: th.id,
          target: e.id,
          kind: 'themeEvent',
          lineStyle: { color: '#c9c4b7', width: 1, opacity: 0.8, curveness: 0.1 },
          label: { show: false, formatter: '' },
          raw: e,
        });
      }
    }
    if (hasInstruments) {
      for (const n of doc.instruments || []) {
        nodes.push({
          id: n.id,
          name: n.short || n.name,
          fullName: n.name,
          kind: 'instrument',
          key: n.key,
          symbol: 'diamond',
          symbolSize: 16,
          itemStyle: { color: chgColor(n.chg), borderColor: '#fff', borderWidth: 1 },
          label: { show: !S.mobile, position: 'bottom', formatter: n.short || n.name, fontSize: 11, color: '#3a3a3a' },
          raw: n,
        });
      }
    }
    const present = new Set(nodes.map((n) => n.id));
    if (showTrans) {
      for (const t of doc.transmissions || []) {
        if (!present.has(t.source) || !present.has(t.target)) continue;
        links.push({
          id: t.id,
          source: t.source,
          target: t.target,
          kind: 'transmission',
          lineStyle: { color: VERDICT_COLORS[t.verdict] || COLOR_FLAT, width: 2, opacity: 0.85, curveness: 0.14 },
          // 边标签默认不常显（10 条假设 + 14 条相关边全铺开会把图压成字海），悬停/选中时再出
          label: { show: false, formatter: t.label, fontSize: 10, color: '#6b6b6b' },
          raw: t,
        });
      }
    }
    if (showCorr) {
      for (const c of doc.correlations || []) {
        if (!present.has(c.source) || !present.has(c.target)) continue;
        const strength = Math.min(1, Math.abs(typeof c.rhoShort === 'number' ? c.rhoShort : 0));
        links.push({
          id: c.id,
          source: c.source,
          target: c.target,
          kind: 'correlation',
          lineStyle: { color: '#6b6b6b', width: 1 + strength * 1.5, type: 'dashed', opacity: 0.35 + strength * 0.5, curveness: 0.22 },
          label: { show: false, formatter: `${instShort(c.a)} × ${instShort(c.b)}`, fontSize: 10, color: '#6b6b6b' },
          raw: c,
        });
      }
    }
    nodes.forEach((n, i) => S.nodeIndex.set(n.id, i));
    links.forEach((l, i) => S.linkIndex.set(l.id, i));
    // 存一份纯数据副本：setOption 之后 ECharts 的内部模型可能改写传入的 link 对象
    // （source/target 变成节点引用），谱系范围要在之后随时可算，必须留原始 id。
    S.links = links.map((l) => ({ id: l.id, source: l.source, target: l.target }));
    return { nodes, links };
  }

  /** 选中谱系的可视范围：选中节点 → 自身 + 相邻节点 + 关联边；选中边 → 该边 + 两端节点。
   *  口径与 emphasis.focus = 'adjacency' 一致，只用于 tooltip 门禁与 hover 锁。
   *  选中项已不在当前图里（切层/切日后被筛掉）返回 null —— 等于没选中。 */
  function selectionScope() {
    if (!S.sel) return null;
    if (S.sel.type === 'edge') {
      const li = S.linkIndex.get(S.sel.id);
      if (li == null || !S.links[li]) return null;
      const l = S.links[li];
      return { nodes: new Set([l.source, l.target]), edges: new Set([l.id]) };
    }
    if (!S.nodeIndex.has(S.sel.id)) return null;
    const nodes = new Set([S.sel.id]);
    const edges = new Set();
    for (const l of S.links) {
      if (l.source !== S.sel.id && l.target !== S.sel.id) continue;
      edges.add(l.id);
      nodes.add(l.source);
      nodes.add(l.target);
    }
    return { nodes, edges };
  }

  const inScope = (type, id) => (type === 'edge' ? S.scope.edges.has(id) : S.scope.nodes.has(id));

  // ── tooltip / 详情用的文字 ──────────────────────────────────────────────
  const themeById = (id) => (S.doc.themes || []).find((t) => t.id === id) || null;
  const instById = (id) => (S.doc.instruments || []).find((n) => n.id === id) || null;
  const themeName = (key) => {
    const t = (S.doc.themes || []).find((x) => x.key === key);
    return t ? t.name : key;
  };
  const instName = (key) => {
    const n = (S.doc.instruments || []).find((x) => x.key === key);
    return n ? n.name : key;
  };
  const instShort = (key) => {
    const n = (S.doc.instruments || []).find((x) => x.key === key);
    return n ? (n.short || n.name) : key;
  };
  /** 名次相对前一日的变化（详情面板与 tooltip 共用；没有可比前一日就直说） */
  function rankDelta(t) {
    if (t.rankPrev == null) return '（无前一日可比）';
    const d = t.rankPrev - t.rank;
    if (d === 0) return '（与前一日持平）';
    return `（较前一日 ${d > 0 ? '↑' : '↓'}${Math.abs(d)}）`;
  }
  const rankText = (t) => `名次 ${t.rank}${rankDelta(t)}`;
  const statusBadges = (t) => (t.status || []).map((s) => `<span class="gp-badge">${esc(s)}</span>`).join('');

  function tooltipHTML(p) {
    const d = p.data || {};
    // 选中谱系后，谱系外的节点/边在指针扫过时一概不出 tooltip（返回空串 → 容器隐藏）。
    // tooltip 是命中即触发、与 emphasis 无关的，所以这道门禁必须单独加。
    if (S.scope && !inScope(p.dataType, d.id)) return '';
    if (p.dataType === 'node') {
      if (d.kind === 'theme') {
        const t = d.raw;
        return `<b>${esc(t.name)}</b><br>热度 ${t.heat} 条 · 占比 ${pct(t.share)}<br>${esc(rankText(t))}`;
      }
      if (d.kind === 'event') {
        const e = d.raw;
        return `<b>${esc(e.title)}</b><br>${esc(themeName(e.theme))} · ${esc(e.source)}${e.time ? ` · ${fmtTime(e.time)}` : ''}`;
      }
      const n = d.raw;
      return `<b>${esc(n.name)}</b><br>${n.chg == null ? '当日无日线数据' : `当日 ${signed(n.chg)}%`}${n.barDay ? `（${esc(n.barDay)}）` : ''}`;
    }
    if (p.dataType === 'edge') {
      if (d.kind === 'transmission') {
        const t = d.raw;
        return `<b>${esc(t.label)}</b><br>${esc(themeName(t.theme))} → ${esc(instName(t.instrument))} · ${esc(t.verdict)}`;
      }
      if (d.kind === 'correlation') {
        const c = d.raw;
        return `<b>${esc(instName(c.a))} × ${esc(instName(c.b))}</b><br>20日 ${signed(c.rhoShort)} · 60日 ${signed(c.rhoMid)} · 250日 ${signed(c.rhoLong)}`;
      }
      const e = d.raw;
      return `<b>事件</b><br>${esc(e.title.slice(0, 40))}`;
    }
    return '';
  }

  // ── 渲染：图 ───────────────────────────────────────────────────────────
  function renderChart() {
    const box = $('#gpCanvas');
    if (!box) return;
    const drop = () => {
      if (S.chart) { S.chart.dispose(); S.chart = null; }
    };
    if (S.echartsFailed) {
      drop();
      box.innerHTML = '<div class="gp-empty">图表库加载失败，请刷新</div>';
      return;
    }
    if (!window.echarts) return;      // 还在加载：onload 之后会再调一次
    if (!S.doc) {
      drop();
      box.innerHTML = '<div class="gp-empty">暂无图谱归档</div>';
      return;
    }
    const { nodes, links } = buildGraph();
    if (!nodes.length) {
      drop();
      box.innerHTML = '<div class="gp-empty">本日归档没有可画的节点</div>';
      return;
    }
    if (!S.chart) {
      box.innerHTML = '';
      S.chart = window.echarts.init(box, null, { renderer: 'canvas' });
      S.chart.on('click', (p) => {
        const d = p.data || {};
        if (p.dataType === 'node' && d.id) select('node', d.id);
        else if (p.dataType === 'edge' && d.id) select('edge', d.id);
      });
      // 点画布空白 = 重置：ECharts 的 click 只在命中数据时才有 p.data，空白区拿不到，
      // 所以挂 zrender 层并用 !e.target 排除节点/边。但浏览器在「按下与松开落在同一元素」
      // 时就会补一个原生 click（拖动平移也满足），所以还要比对按下/松开的位移：
      // 只有原地点击才算，拖动过一次的平移松手不重置。
      const zr = S.chart.getZr();
      let downAt = null;
      zr.on('mousedown', (e) => { downAt = { x: e.offsetX, y: e.offsetY }; });
      zr.on('click', (e) => {
        const moved = downAt ? Math.hypot(e.offsetX - downAt.x, e.offsetY - downAt.y) : 0;
        downAt = null;
        if (!e.target && S.sel && moved <= 6) clearSelection();
      });
    }
    S.chart.setOption({
      animation: true,
      tooltip: {
        trigger: 'item',
        confine: true,
        backgroundColor: '#fff',
        borderColor: '#e5e2da',
        textStyle: { color: '#1a1a1a', fontSize: 12 },
        formatter: tooltipHTML,
      },
      series: [{
        type: 'graph',
        layout: S.mobile ? 'circular' : 'force',
        roam: true,
        draggable: true,
        data: nodes,
        links,
        edgeSymbol: ['none', 'arrow'],
        edgeSymbolSize: [0, 7],
        // 力导向参数按「68 节点 / 63 边要塞进 600×560 的画布」调过：
        // repulsion 太大会把节点甩出画布（实测 260 时最左节点在 x = -198），
        // gravity 拉回中心、edgeLength 收紧，节点才都落在可见区里。
        force: { repulsion: 110, edgeLength: [36, 96], gravity: 0.22, friction: 0.2, layoutAnimation: true },
        circular: { rotateLabel: false },
        emphasis: { focus: 'adjacency', lineStyle: { width: 3.5 }, label: { show: true } },
        labelLayout: { hideOverlap: true },
        lineStyle: { color: '#c9c4b7' },
        selectedMode: false,
      }],
    }, true);
    // notMerge 重建后 series 上没有 disabled，锁的实际状态归零 —— 必须先同步标志，
    // 否则 applyHighlight 会以为还锁着，跳过解锁导致选中项亮不起来。
    S.hoverLocked = false;
    applyHighlight();
  }

  /** 锁 / 解锁 hover 高亮（series 级 emphasis.disabled）。
   *  选中谱系后必须锁住：emphasis 本身是无状态的，由指针命中驱动 —— 只要它还开着，
   *  指针扫过任何节点/边都会把高亮与谱系焦点抢走，选中的谱系就守不住。 */
  function setHoverLock(locked) {
    if (!S.chart || S.hoverLocked === locked) return;
    S.chart.setOption({ series: [{ emphasis: { disabled: locked } }] });
    S.hoverLocked = locked;
  }

  /** 选中项在图上高亮（相邻节点/边由 emphasis.focus = 'adjacency' 联动） */
  function applyHighlight() {
    if (!S.chart) return;
    S.scope = selectionScope();
    // 顺序不能反：series 级 emphasis.disabled 为真时 ECharts 会整体跳过 highlight 的
    // blur / 邻接处理（连选中的谱系自己都亮不起来），所以「先解锁 → 再高亮 → 最后上锁」。
    setHoverLock(false);
    S.chart.dispatchAction({ type: 'downplay', seriesIndex: 0 });
    if (S.sel) {
      const isNode = S.sel.type === 'node';
      const idx = isNode ? S.nodeIndex.get(S.sel.id) : S.linkIndex.get(S.sel.id);
      // graph 系列有两类数据（节点 / 边），必须带 dataType，否则边的 dataIndex 会被当成节点
      if (idx != null) S.chart.dispatchAction({ type: 'highlight', seriesIndex: 0, dataType: isNode ? 'node' : 'edge', dataIndex: idx });
    }
    setHoverLock(!!S.scope);
  }

  // ── 渲染：右侧 ─────────────────────────────────────────────────────────
  function renderCard() {
    const box = $('#gpCard');
    if (!box) return;
    const doc = S.doc;
    if (!doc) { box.innerHTML = ''; return; }
    const cov = (doc.meta && doc.meta.coverage) || {};
    const tally = { '对上': 0, '背离': 0, '中性': 0 };
    for (const t of doc.transmissions || []) tally[t.verdict] = (tally[t.verdict] || 0) + 1;
    const top = (doc.themes || []).slice(0, 3);
    const movers = (doc.instruments || [])
      .filter((n) => typeof n.chg === 'number')
      .sort((a, b) => Math.abs(b.chg) - Math.abs(a.chg))
      .slice(0, 5);
    const deg = degradedSet();
    box.innerHTML = `
      <h2>当日卡片</h2>
      <dl class="gp-kv">
        <dt>新闻日</dt><dd>${esc(doc.day)}</dd>
        <dt>覆盖</dt><dd>${cov.count == null ? '—' : cov.count} 条 · ${cov.hours == null ? '—' : cov.hours}/24 小时（${pct(cov.pct)}）</dd>
        <dt>节点</dt><dd>${(doc.themes || []).length} 主题 · ${(doc.events || []).length} 事件 · ${(doc.instruments || []).length} 标的</dd>
        <dt>传导</dt><dd>${deg.has('transmissions') ? '本日无此层' : `对上 ${tally['对上']} · 背离 ${tally['背离']} · 中性 ${tally['中性']}`}</dd>
      </dl>
      ${top.length ? `<h3>热度前三</h3><ul class="gp-list">${top.map((t) => `
        <li><button type="button" class="gp-pick" data-pick="node" data-id="${esc(t.id)}">
          <span class="gp-dot" style="background:${themeColor(t.key)}"></span>
          <span class="gp-pick-n">${esc(t.name)}</span>
          <span class="gp-pick-v">${t.heat} 条 · ${pct(t.share)}</span>
        </button>${statusBadges(t)}</li>`).join('')}</ul>` : ''}
      ${movers.length ? `<h3>标的涨跌（绝对值前五）</h3><ul class="gp-list">${movers.map((n) => `
        <li><button type="button" class="gp-pick" data-pick="node" data-id="${esc(n.id)}">
          <span class="gp-pick-n">${esc(n.name)}</span>
          <span class="gp-pick-v" style="color:${chgColor(n.chg)}">${signed(n.chg)}%</span>
        </button></li>`).join('')}</ul>` : ''}
    `;
  }

  function renderSelection() {
    const box = $('#gpSel');
    if (!box) return;
    const doc = S.doc;
    if (!doc) { box.innerHTML = ''; return; }
    let html = '<button type="button" class="gp-close" id="gpClose" aria-label="关闭详情">×</button>';
    if (!S.sel) {
      html += '<h2>详情</h2><p class="gp-hint">点图上的节点或连线看详情；也可以点上方卡片里的条目。</p>';
      // 图表库加载失败时，这里就是唯一的入口：把节点列出来，保证「层筛选与详情仍可用」
      if (S.echartsFailed) {
        html += '<h3>主题</h3><ul class="gp-list">' + (doc.themes || []).map((t) => `
          <li><button type="button" class="gp-pick" data-pick="node" data-id="${esc(t.id)}">
            <span class="gp-dot" style="background:${themeColor(t.key)}"></span>
            <span class="gp-pick-n">${esc(t.name)}</span><span class="gp-pick-v">${t.heat} 条</span>
          </button></li>`).join('') + '</ul>';
        html += '<h3>标的</h3><ul class="gp-list">' + (doc.instruments || []).map((n) => `
          <li><button type="button" class="gp-pick" data-pick="node" data-id="${esc(n.id)}">
            <span class="gp-pick-n">${esc(n.name)}</span>
            <span class="gp-pick-v" style="color:${chgColor(n.chg)}">${n.chg == null ? '—' : `${signed(n.chg)}%`}</span>
          </button></li>`).join('') + '</ul>';
      }
      box.innerHTML = html;
      syncDrawer();
      return;
    }
    // 重置入口：桌面没有 #gpClose（CSS 只在手机抽屉里显示 ×），选中后没有任何
    // 回到全览的通路。复用面板里已有的 .gp-pick 行样式（不新增 CSS），点击等价于
    // 「从未选中」：清选中 + 解 hover 锁 + downplay 解除其余节点的 blur + 关抽屉。
    // Esc、点画布空白是同一动作的另两条通路。
    html += '<button type="button" class="gp-pick" id="gpReset" title="显示全部（Esc）">'
      + '<span class="gp-pick-n">← 显示全部</span><span class="gp-pick-v">Esc</span></button>';
    if (S.sel.type === 'node') {
      const t = themeById(S.sel.id);
      const n = instById(S.sel.id);
      const ev = (doc.events || []).find((e) => e.id === S.sel.id);
      if (t) html += themeDetail(t);
      else if (n) html += instrumentDetail(n);
      else if (ev) html += eventDetail(ev);
      else html += '<h2>详情</h2><p class="gp-hint">该节点不在当前筛选的层里。</p>';
    } else {
      const tr = (doc.transmissions || []).find((x) => x.id === S.sel.id);
      const co = (doc.correlations || []).find((x) => x.id === S.sel.id);
      if (tr) html += transmissionDetail(tr);
      else if (co) html += correlationDetail(co);
      else html += '<h2>详情</h2><p class="gp-hint">该连线不在当前筛选的层里。</p>';
    }
    box.innerHTML = html;
    syncDrawer();
  }

  function themeDetail(t) {
    const srcs = Object.entries(t.sources || {}).sort((a, b) => b[1] - a[1]);
    const evs = (S.doc.events || []).filter((e) => e.theme === t.key);
    return `
      <h2><span class="gp-dot" style="background:${themeColor(t.key)}"></span>${esc(t.name)}</h2>
      ${statusBadges(t)}
      <dl class="gp-kv">
        <dt>热度</dt><dd>${t.heat} 条</dd>
        <dt>占比</dt><dd>${pct(t.share)}${t.deltaPp == null ? '' : `（较前一日 ${signed(t.deltaPp)} 个百分点）`}</dd>
        <dt>涨跌</dt><dd>${t.deltaPct == null ? '—（无前一日可比）' : `${signed(t.deltaPct)}%`}</dd>
        <dt>名次</dt><dd>${t.rank}${esc(rankDelta(t))}</dd>
        <dt>一家之言</dt><dd>最大来源占 ${pct(t.topSourceShare)}</dd>
      </dl>
      <h3>来源分布</h3>
      <ul class="gp-bars">${srcs.map(([name, cnt]) => `
        <li><span class="gp-bar-n">${esc(name)}</span>
          <span class="gp-bar"><i style="width:${Math.round((cnt / t.heat) * 100)}%;background:${themeColor(t.key)}"></i></span>
          <span class="gp-bar-v">${cnt}</span></li>`).join('')}</ul>
      <h3>关联事件（${evs.length}）</h3>
      <ul class="gp-events">${evs.map((e) => `
        <li><a href="${esc(e.url || '#')}" target="_blank" rel="noopener noreferrer">${esc(e.title)}</a>
          <span class="gp-ev-meta">${esc(e.source)}${e.time ? ` · ${fmtTime(e.time)}` : ''} · 命中 ${e.hits} 词</span></li>`).join('')}
        ${evs.length ? '' : '<li class="gp-hint">本日无事件（该层已降级或未取到）</li>'}</ul>
    `;
  }

  function instrumentDetail(n) {
    const trs = (S.doc.transmissions || []).filter((t) => t.instrument === n.key);
    const cos = (S.doc.correlations || []).filter((c) => c.a === n.key || c.b === n.key);
    return `
      <h2>${esc(n.name)}</h2>
      <dl class="gp-kv">
        <dt>当日涨跌</dt><dd style="color:${chgColor(n.chg)}">${n.chg == null ? '—（无日线数据）' : `${signed(n.chg)}%`}</dd>
        <dt>日线</dt><dd>${n.barDay ? esc(n.barDay) : '—'}${n.close == null ? '' : ` · 收 ${n.close}`}${n.prevClose == null ? '' : ` / 前 ${n.prevClose}`}</dd>
      </dl>
      <h3>关联传导（${trs.length}）</h3>
      <ul class="gp-list">${trs.map((t) => `
        <li><button type="button" class="gp-pick" data-pick="edge" data-id="${esc(t.id)}">
          <span class="gp-pick-n">${esc(t.label)}</span>
          <span class="gp-pick-v" style="color:${VERDICT_COLORS[t.verdict] || COLOR_FLAT}">${esc(t.verdict)}</span>
        </button></li>`).join('') || '<li class="gp-hint">无</li>'}</ul>
      <h3>相关边（${cos.length}）</h3>
      <ul class="gp-list">${cos.map((c) => `
        <li><button type="button" class="gp-pick" data-pick="edge" data-id="${esc(c.id)}">
          <span class="gp-pick-n">${esc(instName(c.a))} × ${esc(instName(c.b))}</span>
          <span class="gp-pick-v">20日 ${signed(c.rhoShort)}</span>
        </button><span class="gp-note-line">${esc(c.note)}</span></li>`).join('') || '<li class="gp-hint">无（样本不足）</li>'}</ul>
    `;
  }

  function eventDetail(e) {
    return `
      <h2>事件</h2>
      <p class="gp-ev-title">${esc(e.title)}</p>
      <dl class="gp-kv">
        <dt>主题</dt><dd>${esc(themeName(e.theme))}</dd>
        <dt>来源</dt><dd>${esc(e.source)}${e.time ? ` · ${esc(e.time)}` : ''}</dd>
        <dt>权重</dt><dd>${e.weight}（命中 ${e.hits} 词）</dd>
      </dl>
      ${e.url ? `<p><a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">阅读原文 ↗</a></p>` : ''}
    `;
  }

  function transmissionDetail(t) {
    return `
      <h2>${esc(t.label)}</h2>
      <dl class="gp-kv">
        <dt>结论</dt><dd style="color:${VERDICT_COLORS[t.verdict] || COLOR_FLAT}">${esc(t.verdict)}</dd>
        <dt>假设</dt><dd>${t.expect === 1 ? '同向（+1）' : '反向（-1）'}</dd>
        <dt>源主题</dt><dd>${esc(themeName(t.theme))} · 热度 ${t.sourceHeat} 条</dd>
        <dt>目标标的</dt><dd>${esc(instName(t.instrument))} · ${t.targetChg == null ? '无日线数据' : `${signed(t.targetChg)}%`}${t.barDay ? `（${esc(t.barDay)}）` : ''}</dd>
      </dl>
      <p class="gp-hint">「对上」= 当日涨跌方向与假设一致；「背离」= 相反；涨跌为 0 或缺数据 = 「中性」。</p>
    `;
  }

  function correlationDetail(c) {
    return `
      <h2>${esc(instName(c.a))} × ${esc(instName(c.b))}</h2>
      <dl class="gp-kv">
        <dt>20 日</dt><dd>${signed(c.rhoShort)}</dd>
        <dt>60 日</dt><dd>${signed(c.rhoMid)}</dd>
        <dt>250 日</dt><dd>${signed(c.rhoLong)}</dd>
        <dt>重叠交易日</dt><dd>${c.overlap}</dd>
      </dl>
      <p class="gp-note-line">${esc(c.note)}</p>
      <p class="gp-hint">日收益取收盘价对数收益；窗口样本不足时写「—」，重叠点少于 20 的整对不出边。</p>
    `;
  }

  // ── 渲染：顶部 / 筛选 / 页脚 ───────────────────────────────────────────
  /** 页标题带当日新闻日（切日后标题必须一起变，§6.3） */
  function setTitleDay(day) {
    const h1 = document.querySelector('#view-graph .gp-hd h1');
    if (h1) h1.textContent = day ? `热点 · 传导图谱 · ${day}` : '热点 · 传导图谱';
  }

  function renderHead() {
    const sub = $('#gpSub');
    const days = $('#gpDays');
    const note = $('#gpDayNote');
    if (!sub || !days) return;
    const doc = S.doc;
    if (!S.group || !S.days.length) {
      sub.innerHTML = '<span class="gp-empty-inline">暂无图谱归档</span>';
      days.innerHTML = '';
      if (note) { note.hidden = true; note.textContent = ''; }
      setTitleDay('');
      return;
    }
    // 日切换读**全部可用新闻日**（§7.4）：缺的日不在 days 里，前/后按钮因此直接跳过
    const D = window.MacroNewsDay || {};
    const cur = S.day || latestDay();
    const prev = D.prevAvailable ? D.prevAvailable(S.days, cur) : '';
    const next = D.nextAvailable ? D.nextAvailable(S.days, cur) : '';
    const prevTitle = prev ? `前一新闻日 ${prev}` : '已是最早可用新闻日';
    const nextTitle = next ? `后一新闻日 ${next}` : '已是最新可用新闻日';
    days.innerHTML =
      `<button type="button" class="gp-day" data-day="${esc(prev)}"${prev ? '' : ' disabled'} title="${esc(prevTitle)}">‹ 前一新闻日</button>` +
      `<input type="date" class="gp-date" id="gpPick" value="${esc(cur)}" min="${esc(S.days[0])}" max="${esc(latestDay())}" step="1" aria-label="选择新闻日">` +
      `<button type="button" class="gp-day" data-day="${esc(next)}"${next ? '' : ' disabled'} title="${esc(nextTitle)}">后一新闻日 ›</button>`;
    if (note) {
      const text = [S.note, S.selNote].filter(Boolean).join(' ');
      note.hidden = !text;
      note.textContent = text;
    }
    setTitleDay(doc ? doc.day : '');
    if (!doc) {
      sub.textContent = '正在载入图谱归档…';
      return;
    }
    const cov = (doc.meta && doc.meta.coverage) || {};
    // 口径截止 = 新闻日窗口终点（meta.toAt 是 **次日** 08:00；meta.to 只是新闻日标签，不能用）
    const toDay = (/^(\d{4}-\d{2}-\d{2})T/.exec(String((doc.meta && doc.meta.toAt) || '')) || [])[1] || addDays(doc.day, 1);
    sub.innerHTML = `新闻日 <b>${esc(doc.day)}</b> · 截至 ${esc(toDay)} 08:00 · ${cov.count == null ? '—' : cov.count} 条 · 覆盖 ${pct(cov.pct)}`;
  }

  function renderToggles() {
    const box = $('#gpToggles');
    if (!box) return;
    box.innerHTML = LAYERS.map((l) => {
      const ok = S.doc ? layerAvailable(l.id) : true;
      const on = S.layers[l.id] && ok;
      return `<label class="gp-toggle${ok ? '' : ' is-off'}" title="${ok ? esc(l.hint) : '本日无此层'}">
        <input type="checkbox" data-layer="${l.id}"${on ? ' checked' : ''}${ok ? '' : ' disabled'}>
        <span>${esc(l.label)}</span>
        <em>${ok ? esc(l.hint) : '本日无此层'}</em>
      </label>`;
    }).join('');
  }

  function renderLegend() {
    const box = $('#gpLegend');
    if (!box) return;
    const themes = (S.doc && S.doc.themes) || [];
    box.innerHTML = `
      <h3>图例</h3>
      <ul class="gp-legend-themes">${themes.map((t) => `
        <li><button type="button" class="gp-pick" data-pick="node" data-id="${esc(t.id)}">
          <span class="gp-dot" style="background:${themeColor(t.key)}"></span><span class="gp-pick-n">${esc(t.short || t.name)}</span>
        </button></li>`).join('')}</ul>
      <ul class="gp-legend-keys">
        <li><span class="gp-dot gp-dot-ev"></span>事件（挂在主题上）</li>
        <li><span class="gp-dia" style="background:${COLOR_UP}"></span>标的上涨</li>
        <li><span class="gp-dia" style="background:${COLOR_DOWN}"></span>标的下跌</li>
        <li><span class="gp-dia" style="background:${COLOR_FLAT}"></span>标的持平 / 无日线</li>
        <li><span class="gp-line" style="background:${VERDICT_COLORS['对上']}"></span>传导：对上</li>
        <li><span class="gp-line" style="background:${VERDICT_COLORS['背离']}"></span>传导：背离</li>
        <li><span class="gp-line" style="background:${VERDICT_COLORS['中性']}"></span>传导：中性</li>
        <li><span class="gp-line gp-line-dash"></span>相关边（越粗越强）</li>
      </ul>
      <p class="gp-hint">主题节点在「热点层」或「传导层」开启时显示；标的节点常驻。</p>
    `;
  }

  const TRIM_TEXT = {
    events: (v) => `事件 ${v} 条/主题`,
    sources: (v) => `来源 Top ${v}`,
    notes: (v) => `相关边结论截断 ${v} 字`,
    status: (v) => `状态只留 ${v} 个`,
  };

  /** 页脚：归档信息三段缺一不可（§6.4），裁剪/降级/保留窗口按需追加 */
  function renderFoot() {
    const box = $('#gpFoot');
    if (!box) return;
    const doc = S.doc;
    if (!doc) { box.innerHTML = ''; return; }
    const meta = doc.meta || {};
    const cov = meta.coverage || {};
    const calc = doc.calcVersion || '—';
    const old = calc !== GRAPH_CALC_VERSION ? `（旧口径，按 ${esc(calc)} 归档）` : '';
    const parts = [
      `本日图谱归档于 ${fmtArchivedAt(doc.archivedAt)}${doc.backfill ? '（补写）' : ''}`,
      `口径 ${esc(calc)}${old}`,
      `新闻日 ${esc(meta.from || doc.day)} 08:00→08:00`,
      `覆盖 ${pct(cov.pct)}`,
      esc(meta.disclaimer || '图谱为新闻与行情的派生视图，不构成投资建议'),
    ];
    const lines = [`<p class="gp-foot-main">${parts.join(' · ')}</p>`];
    if (doc.recheckedAt) {
      lines.push(`<p class="gp-foot-extra">本日于 ${fmtArchivedAt(doc.recheckedAt)} 重算：${esc(doc.recheckReason || '')}</p>`);
    }
    if ((meta.degraded || []).length) {
      lines.push(`<p class="gp-foot-extra">本日归档已降级：${meta.degraded.map(esc).join(' / ')}</p>`);
    }
    if ((meta.trimmed || []).length) {
      const text = meta.trimmed.map((t) => {
        const [k, v] = String(t).split(':');
        return TRIM_TEXT[k] ? TRIM_TEXT[k](v) : t;
      }).join('、');
      lines.push(`<p class="gp-foot-extra">本日归档已裁剪：${esc(text)}</p>`);
    }
    const retention = S.group && S.group.retention;
    if (retention) {
      lines.push(`<p class="gp-foot-extra">图谱保留最近 ${retention} 个新闻日，更早日期请到「归档」看要闻流</p>`);
    }
    box.innerHTML = lines.join('');
  }

  function renderAll() {
    const mobile = window.innerWidth < MOBILE_W;
    // 手机上筛选默认折叠（图在上、筛选在下，§6.3）。只在首次渲染与跨过 600px 阈值时改，
    // 否则会和用户手动开合打架。
    if (mobile !== S.mobile || !S.filtersInit) {
      S.filtersInit = true;
      const f = $('#gpFilters');
      if (f) f.open = !mobile;
    }
    S.mobile = mobile;
    // 手势提示按指针类型切换（与 K 线画布同一做法）：触屏上不存在「滚轮」
    const hint = $('#gpHint');
    if (hint) {
      const coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      hint.textContent = coarse
        ? '单指拖动平移 · 双指缩放 · 点节点或连线看详情（在图外滑动可滚动页面）'
        : '拖动平移 · 滚轮缩放 · 点节点或连线看详情 · Esc 或点空白显示全部';
    }
    renderHead();
    renderToggles();
    renderLegend();
    renderCard();
    renderSelection();
    renderFoot();
    renderChart();
  }

  // ── 交互 ───────────────────────────────────────────────────────────────
  function syncDrawer() {
    const box = $('#gpSel');
    const bd = $('#gpBackdrop');
    if (!box) return;
    // suppressDrawer：刷新恢复的选中项只亮图与面板内容，不主动把手机抽屉拉起来
    const open = S.mobile && !!S.sel && !S.suppressDrawer;
    box.classList.toggle('is-open', open);
    if (bd) bd.hidden = !open;
  }

  /** 选中。silentDrawer = true 只在「刷新恢复」时用：手机上不弹抽屉 */
  function select(type, id, silentDrawer) {
    S.sel = { type, id };
    S.suppressDrawer = !!silentDrawer;
    S.selNote = '';
    renderSelection();
    applyHighlight();
  }

  function clearSelection() {
    S.sel = null;
    S.suppressDrawer = false;
    S.selNote = '';
    renderSelection();
    renderHead();          // 提示行与选中态同生共死，清选中时一并撤掉
    applyHighlight();
  }

  /** 刷新恢复：把 pending 的选中项落回图上。调用点只在 show() 里首次 renderChart() 之后 ——
   *  那时 nodeIndex / linkIndex 才建好，emphasis 锁与 tooltip 门禁也能靠 select() 现成重建。
   *  口径（与归档「按新闻日切开、每天节点集合不同」对齐）：
   *   · 日不一致 → 静默清空 + 一行提示，不做 id/key 的模糊跨日匹配；
   *   · 当日没有这个 id（该层被关 / 当日无热度 / 相关边样本不足）→ 当没选中，不替用户开层；
   *   · 事件节点不跨日恢复：id 里的序号每天按热度重排，跨日会指向另一条新闻。
   *  返回是否真的落上了选中项。 */
  function applyPendingSelection() {
    const p = S.pendingSel;
    if (!p) return false;
    if (!S.chart || !S.doc) return false;   // 图还没建好（ECharts 未到/加载失败）：留着下次 show() 再试
    S.pendingSel = null;
    const who = p.name ? `「${p.name}」` : '选中项';
    if (p.day && S.day && p.day !== S.day) {
      S.sel = null;
      S.selNote = `上次选中的${who}属于 ${p.day}，已切到 ${S.day}，回到全览。`;
      renderSelection();
      renderHead();
      applyHighlight();
      return false;
    }
    const hit = p.type === 'node' ? S.nodeIndex.has(p.id) : S.linkIndex.has(p.id);
    if (!hit) {
      S.sel = null;
      S.selNote = `上次选中的${who}不在当日图谱里（该层已关或当日无数据），回到全览。`;
      renderSelection();
      renderHead();
      applyHighlight();
      return false;
    }
    select(p.type, p.id, true);
    return true;
  }

  /** 用户切日（前/后按钮、日期控件）：可能选到无归档的日期 → 规范到最近可用日 + 提示 */
  async function navigate(want) {
    const target = resolveDay(want);
    if (!target) return;
    S.pendingSel = null;               // 用户自己换日：刷新恢复的待落选中项作废
    const note = dayNote(want, target);
    if (target === S.day && S.doc) {
      S.note = note;
      renderHead();
      syncHash('replace');            // 同一天不必再压一条历史
      return;
    }
    try {
      await loadDay(target);
    } catch (e) {
      const sub = $('#gpSub');
      if (sub) sub.innerHTML = `<span class="gp-empty-inline">该日归档读取失败：${esc(e.message)}</span>`;
      return;
    }
    S.note = note;
    renderAll();
    syncHash('push');                  // 用户切日进历史栈：后退/前进能逐日回放
  }

  /** URL → 当前日：首帧、刷新、前进后退都走这里（不重建视图，只换日） */
  async function applyHash() {
    if (!S.inited || !S.days.length) return false;
    const want = hashDay();
    const target = want ? resolveDay(want) : (S.day || latestDay());
    if (!target) return false;
    const note = want ? dayNote(want, target) : '';
    if (target === S.day && S.doc) {
      S.note = note;
      renderHead();
      syncHash('replace');             // 规范 URL：#view-graph → #view-graph/<日>
      return false;
    }
    try {
      await loadDay(target);
    } catch (e) {
      const sub = $('#gpSub');
      if (sub) sub.innerHTML = `<span class="gp-empty-inline">图谱归档读取失败：${esc(e.message)}</span>`;
      return false;
    }
    S.note = note;
    syncHash('replace');               // 深链规范化不污染历史栈
    renderAll();
    return true;
  }

  function bind() {
    const root = $('#view-graph');
    if (!root || root.dataset.gpBound === '1') return;
    root.dataset.gpBound = '1';
    root.addEventListener('click', (e) => {
      const dayBtn = e.target.closest('.gp-day');
      if (dayBtn && !dayBtn.disabled) { navigate(dayBtn.dataset.day); return; }
      // 顺序要紧：重置行也带 .gp-pick（复用行样式），必须先判 #gpReset，否则会走成「选项点选」
      if (e.target.closest('#gpReset')) { clearSelection(); return; }
      const pick = e.target.closest('.gp-pick');
      if (pick) { select(pick.dataset.pick, pick.dataset.id); return; }
      if (e.target.closest('#gpClose') || e.target.id === 'gpBackdrop') { clearSelection(); }
    });
    // Esc 回到全览：与 K 线/宏观图等弹层同一套习惯。守卫按「本视图可见 + 确有选中」，
    // 别的视图的 Esc 处理各自按自己的弹层 hidden 判断，互不抢键。
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const view = $('#view-graph');
      if (!view || view.hidden || !S.sel) return;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      clearSelection();
    });
    root.addEventListener('change', (e) => {
      const t = e.target;
      // 日期控件：选到无归档的日期也走 navigate —— 规范到最近可用日并给提示，不白屏
      if (t && t.id === 'gpPick') { navigate(t.value); return; }
      if (t && t.dataset && t.dataset.layer) {
        S.layers[t.dataset.layer] = !!t.checked;
        S.sel = null;
        renderAll();
      }
    });
    let resizeTimer = null;
    window.addEventListener('resize', () => {
      if (!S.inited || !$('#view-graph') || $('#view-graph').hidden) return;
      const mobile = window.innerWidth < MOBILE_W;
      if (mobile !== S.mobile) {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => { renderAll(); }, 120);   // 跨过 600px 才重排（布局要换）
        return;
      }
      if (S.chart) S.chart.resize();
      syncDrawer();
    });
  }

  // ── 入口 ───────────────────────────────────────────────────────────────
  /**
   * 深链（#view-graph）进来时，浏览器会按 fragment 把整个区块顶到视口最上沿，
   * 标题正好被 sticky 顶栏盖住 —— app.js 的 alignToView 是在 DOMContentLoaded 里做的，
   * 抢不过 load 时的 fragment 滚动。这里在首帧渲染后把区块对齐到顶栏下方（只在上方被遮住时动）。
   */
  function alignBelowHeader() {
    const root = $('#view-graph');
    const hd = document.querySelector('.hd');
    if (!root || !hd) return;
    const hdH = hd.getBoundingClientRect().height;
    const top = root.getBoundingClientRect().top;
    // 只在「区块起点正好落在顶栏那一带」时纠正（fragment 滚动的结果）。
    // 用户自己往下滚过去（top 远小于 0）时不抢方向盘。
    if (top >= hdH - 1 || top < -40) return;
    window.scrollTo({ top: Math.max(0, window.scrollY + top - hdH - 8), behavior: 'auto' });
  }

  /** app.js 的 showView('graph') 调用：首次进来才初始化，之后每次进来都按 URL 对齐当前日 */
  async function show() {
    const root = $('#view-graph');
    if (!root) return;
    bind();
    S.mobile = window.innerWidth < MOBILE_W;
    const first = !S.inited;
    // 图表库与索引/归档并行取：它是最重的一个请求（裁剪后仍有 ~156 KB gzip），
    // 排在两个 JSON RTT 之后才开始下会把等待串起来相加。这里只负责发起，
    // 出图仍等首帧渲染完（下面 await），所以失败降级路径与串行时完全一致。
    const chartsReady = loadECharts().then(() => true, () => { S.echartsFailed = true; return false; });
    if (first) {
      S.inited = true;
      renderHead();
      try {
        await loadIndex();
      } catch (e) {
        const sub = $('#gpSub');
        if (sub) sub.innerHTML = '<span class="gp-empty-inline">暂无图谱归档</span>';
        return;
      }
      if (!S.days.length) { renderAll(); alignBelowHeader(); return; }
    }
    // 首帧按 URL 定日（没有子段就落到 latest 并补回子段）；从别的页签切回来沿用已选日
    if (!(await applyHash())) renderAll();
    // 只在首次进来时纠正 fragment 滚动；从页签切回来时 app.js 的 alignToView 已经对齐过了
    if (first) {
      alignBelowHeader();
      setTimeout(alignBelowHeader, 400);   // fragment 滚动可能晚于首帧，再确认一次（带护栏，不抢用户的滚动）
    }
    // 图表库按需注入：失败时视图内提示，筛选与右侧详情照常可用
    if (!(await chartsReady)) {
      renderSelection();
      renderChart();
      if (first) alignBelowHeader();
      return;
    }
    renderChart();
    // 刷新恢复的选中项只能在这里落：上面这次 renderChart 才建好 nodeIndex / linkIndex，
    // 也才让 applyHighlight 有图可 dispatch（chart 未建时既不锁 hover 也不报错）。
    applyPendingSelection();
    if (S.chart) S.chart.resize();
    if (first) alignBelowHeader();
  }

  window.MacroGraph = { show, applyHash, restore, getState, select, clearSelection };
})();
