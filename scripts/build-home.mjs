// scripts/build-home.mjs
// 3.9.0：部署期生成首页（#view-home）的「数字区」。
//
// 用法：
//   node scripts/build-home.mjs      # 重写 index.html 里 home:auto 标记之间的内容
//
// 为什么要生成而不是运行时 fetch：
//   首页是给「第一次打开裸域名的陌生人」看的，首屏必须立刻有东西；
//   如果它在运行时去拉 latest.json / quotes.json / periodic/index.json，
//   就又多出 3~5 个请求、还要等行情直连（实测 5~10 秒），冷缓存手机上会先看到一屏空白。
//   所以：数据在部署期算好、写死进 HTML，运行时零请求。
//
// 失败处理（与 build-search.mjs 的「失败就整次部署失败」相反）：
//   这里任何一步失败都**只打印警告并以 0 退出**，index.html 保持仓库里已提交的那一版。
//   理由：首页是门面，不是数据本身；首页数字旧一天，远好过整站发不出去。
//   所以本脚本对 index.html 的写入是「先算完整字符串、最后一次原子替换」，
//   中途抛错不会留下半截 HTML。
//
// 不动 data/periodic/：只读 data/periodic/index.json 的标题与期数，不写任何数据文件。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const INDEX_HTML = path.join(ROOT, 'index.html');
const SITEMAP = path.join(ROOT, 'sitemap.xml');

const START = '<!-- home:auto:start -->';
const END = '<!-- home:auto:end -->';

// 速览里固定展示的 6 个行情标的：A股 / 港股 / 美股 / 贵金属 / 原油 / 美元
// （选这 6 个是为了覆盖不同的交易时段与资产类别，不是为了挑涨得好看的）
const HOME_QUOTE_KEYS = ['sh_comp', 'hsi', 'ndx', 'xau', 'brent', 'dxy'];

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(DATA, rel), 'utf8'));

const esc = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const int = (n) => Number(n || 0).toLocaleString('en-US');

// 千分位 + 保留原始小数位：不为了对齐改精度（指数两位、外汇四位各按原值）
function num(v, decimals) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const s = Number(v).toFixed(decimals);
  const [i, d] = s.split('.');
  const grouped = Number(i).toLocaleString('en-US');
  return d ? `${grouped}.${d}` : grouped;
}

// 价格小数位：按**原始值**有几位小数决定，而不是按市场猜。
//   6.6843（离岸人民币）保持 4 位；105.4（美元指数，虽在 FX 市场）显示 105.40；
//   3629.1（上证）显示 3,629.10。既不截断有效数字，也不给指数硬凑 4 位零。
function priceDecimals(q) {
  const s = String(q && q.price);
  const d = s.includes('.') ? s.split('.')[1].length : 0;
  return d >= 3 ? Math.min(d, 4) : 2;
}

function pctClass(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return 'hm-flat';
  return n > 0 ? 'hm-up' : 'hm-down';
}

function pctText(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
}

const md = (ymd) => String(ymd || '').slice(5).replace('-', '-'); // 2026-12-11 → 12-11
const ym = (ym) => String(ym || '');

function hhmm(iso) {
  const m = String(iso || '').match(/T(\d{2}:\d{2})/);
  return m ? m[1] : '';
}

// ---------- 1) 数字区所需的全部输入 ----------
function collect() {
  const index = readJson('index.json');
  const history = readJson('history/index.json');
  const periodic = readJson('periodic/index.json');
  const macro = readJson('macro/index.json');
  const quotes = readJson('quotes.json');

  const days = [...(index.days || [])].sort((a, b) => String(b.day).localeCompare(String(a.day)));
  if (!days.length) throw new Error('data/index.json 没有 days');

  // 早报：优先用 index.json 里最新的新闻日，缺文件时退回 briefings 目录里最新的一份
  let brief = null;
  let briefDay = days[0].day;
  const briefFile = path.join(DATA, 'briefings', `${briefDay}.json`);
  if (fs.existsSync(briefFile)) {
    brief = JSON.parse(fs.readFileSync(briefFile, 'utf8'));
  } else {
    const files = fs.readdirSync(path.join(DATA, 'briefings')).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    if (files.length) {
      briefDay = files[files.length - 1].replace('.json', '');
      brief = JSON.parse(fs.readFileSync(path.join(DATA, 'briefings', files[files.length - 1]), 'utf8'));
    }
  }
  if (!brief || !brief.overview) throw new Error('没有可用的早报（briefings）');

  const dayEntry = days.find((d) => d.day === briefDay) || {};
  const quoteMap = new Map((quotes.quotes || []).map((q) => [q.key, q]));
  const picked = HOME_QUOTE_KEYS.map((k) => quoteMap.get(k)).filter(Boolean);
  if (picked.length < HOME_QUOTE_KEYS.length) throw new Error('quotes.json 缺少首页要展示的标的');
  const quoteAt = picked.map((q) => hhmm(q.updatedAt)).filter(Boolean).sort().pop() || '';

  const macroItems = macro.items || [];
  if (!macroItems.length) throw new Error('data/macro/index.json 没有 items');

  const reports = periodic.reports || [];
  const byType = (t) => reports.filter((r) => r.type === t)[0] || null;
  const types = { week: '周报', month: '月报', year: '年报' };
  const picked2 = ['week', 'month', 'year'].map((t) => ({ t, r: byType(t) })).filter((x) => x.r);
  if (!picked2.length) throw new Error('data/periodic/index.json 没有周/月/年报');

  const typeCount = reports.reduce((acc, r) => ((acc[r.type] = (acc[r.type] || 0) + 1), acc), {});

  return {
    index, history, periodic, macro, quotes,
    days, brief, briefDay, dayEntry, picked, quoteAt, macroItems, picked2, typeCount, types,
  };
}

// ---------- 2) 渲染 ----------
function renderStats(d) {
  const reportCount = d.periodic.count || d.periodic.reports.length;
  const histDays = Array.isArray(d.history.days) ? d.history.days.length : d.history.days;
  const items = [
    { v: int(d.index.total), k: '条已归档资讯' },
    { v: int(d.history.total), k: `条全量检索（${int(histDays)} 天）` },
    { v: `${int(reportCount)} 期`, k: '周报 / 月报 / 年报' },
    { v: `${d.quotes.quotes.length} / ${d.macroItems.length}`, k: '行情标的 / 宏观指标' },
  ];
  return `
    <div class="hm-stats">
${items.map((i) => `      <div class="hm-stat"><div class="hm-stat-v">${esc(i.v)}</div><div class="hm-stat-k">${esc(i.k)}</div></div>`).join('\n')}
    </div>`;
}

function renderBrief(d) {
  const b = d.brief;
  const win = b.window || {};
  const cover = win.fromAt && win.toAt ? `覆盖 ${md(win.from)} 08:00 – ${md(win.to)} ${hhmm(win.toAt) || '09:00'}` : '覆盖最近一个新闻日';
  const count = d.dayEntry.count ? ` · ${int(d.dayEntry.count)} 条` : '';
  const dayLabel = `${Number(String(d.briefDay).slice(5, 7))} 月 ${Number(String(d.briefDay).slice(8, 10))} 日`;
  const points = (b.items || []).slice(0, 3).map((i) => `        <li>${esc(i.title)}</li>`).join('\n');
  const watch = (b.watch || []).slice(0, 2).map((w) => esc(typeof w === 'string' ? w : w.text || '')).filter(Boolean).join('；');
  const href = `#archive/${String(d.briefDay).slice(0, 4)}/${String(d.briefDay).slice(5, 7)}/${String(d.briefDay).slice(8, 10)}`;
  return `
      <section class="hm-card" aria-label="今日早报">
        <div class="hm-card-hd">
          <h2>今日早报 · ${esc(dayLabel)}</h2>
          <span class="hm-meta">${esc(cover)}${esc(count)}</span>
        </div>
        <p class="hm-brief-lede">${esc(b.overview)}</p>
        <ol class="hm-brief-list">
${points}
        </ol>
${watch ? `        <p class="hm-watch"><b>今日盯</b>　${watch}</p>` : ''}
        <a class="hm-more" href="${esc(href)}">看这一天归档的全部${d.dayEntry.count ? ` ${int(d.dayEntry.count)} 条` : '条目'} →</a>
      </section>`;
}

function renderPulse(d) {
  const rows = d.picked.map((q) => `          <div class="hm-row"><span class="hm-nm">${esc(q.name)}</span><span class="hm-vl">${esc(num(q.price, priceDecimals(q)))}</span><span class="hm-ch ${pctClass(q.changePct)}">${esc(pctText(q.changePct))}</span></div>`).join('\n');
  const macroRows = d.macroItems.map((m) => {
    const t = String((m.latest && m.latest.t) || '');
    const asof = t.length === 7 ? t : md(t);
    const unit = m.unit ? `${esc(m.unit)} · ` : '';
    const v = m.latest && m.latest.v;
    const decimals = Number.isInteger(Number(v)) ? 0 : String(v).split('.')[1] ? String(v).split('.')[1].length : 1;
    return `          <div class="hm-row"><span class="hm-nm">${esc(m.name)} <span class="hm-u">${unit}${esc(asof)}</span></span><span class="hm-vl">${esc(num(v, Math.min(decimals, 2)))}</span><span class="hm-ch"></span></div>`;
  }).join('\n');
  const macroAt = String((d.macroItems[0].latest && d.macroItems[0].latest.t) || '');

  return `
      <section class="hm-card" aria-label="行情与宏观速览">
        <div class="hm-card-hd">
          <h2>此刻盘面</h2>
          <span class="hm-meta">行情 ${esc(d.quoteAt || '—')} · 宏观 ${esc(macroAt.length === 7 ? macroAt : md(macroAt))}</span>
        </div>
        <div class="hm-sec">
          <p class="hm-cap">行情 · ${d.picked.length} / ${d.quotes.quotes.length}</p>
          <div class="hm-plist">
${rows}
          </div>
        </div>
        <div class="hm-sec">
          <p class="hm-cap">宏观指标 · ${d.macroItems.length} / ${d.macroItems.length}</p>
          <div class="hm-plist">
${macroRows}
          </div>
        </div>
      </section>`;
}

function renderReports(d) {
  const total = d.periodic.count || d.periodic.reports.length;
  const parts = ['week', 'month', 'year']
    .filter((t) => d.typeCount[t])
    .map((t) => `${d.types[t]} ${d.typeCount[t]}`);
  const rows = d.picked2.map(({ t, r }) => {
    const w = r.window || {};
    const range = w.from && w.to ? `${md(w.from)} ~ ${md(w.to)}` : '';
    return `      <a class="hm-rep" href="#view-archive"><span class="hm-rep-tag">${esc(d.types[t])}</span><span class="hm-rep-t">${esc(r.title)}</span><span class="hm-rep-d">${esc(range)}</span></a>`;
  }).join('\n');
  return `
    <section class="hm-card hm-reports" aria-label="最新周期报告">
      <div class="hm-card-hd">
        <h2>最新周期报告</h2>
        <span class="hm-meta">共 ${int(total)} 期 · ${esc(parts.join(' / '))}</span>
      </div>
${rows}
    </section>`;
}

// ---------- 3) 写回 ----------
function main() {
  const data = collect();
  const inner = [
    '    <!-- 本段由 scripts/build-home.mjs 在部署期重写；仓库里保留的是最近一次生成的快照。 -->',
    renderStats(data).replace(/^\n/, ''),
    '',
    '    <div class="hm-grid">',
    renderBrief(data).replace(/^\n/, ''),
    '',
    renderPulse(data).replace(/^\n/, ''),
    '    </div>',
    renderReports(data).replace(/^\n/, ''),
    '    ',
  ].join('\n');

  if (inner.length < 800) throw new Error(`生成内容过短（${inner.length} 字节），拒绝写入`);

  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  const a = html.indexOf(START);
  const b = html.indexOf(END, a);
  if (a < 0 || b < 0) throw new Error('index.html 里找不到 home:auto:start / home:auto:end 标记');

  const next = html.slice(0, a + START.length) + '\n' + inner + '\n' + html.slice(b);
  if (next === html) {
    console.log('[home] 内容无变化');
  } else {
    // 原子替换：先写临时文件再 rename，避免中途失败留下半截 HTML
    const tmp = INDEX_HTML + '.tmp';
    fs.writeFileSync(tmp, next, 'utf8');
    fs.renameSync(tmp, INDEX_HTML);
    console.log(`[home] 已写入首页数字区（${data.briefDay} 早报 / ${data.picked.length} 个行情 / ${data.macroItems.length} 个宏观指标 / ${data.picked2.length} 期报告）`);
  }

  // sitemap 的 lastmod 跟着本次生成走（只改日期，不改条目）
  try {
    if (fs.existsSync(SITEMAP)) {
      const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
      const sm = fs.readFileSync(SITEMAP, 'utf8');
      const out = sm.replace(/<lastmod>[^<]*<\/lastmod>/g, `<lastmod>${today}</lastmod>`);
      if (out !== sm) fs.writeFileSync(SITEMAP, out, 'utf8');
    }
  } catch (e) {
    console.warn(`[home] sitemap lastmod 更新失败（忽略）：${e.message}`);
  }
}

try {
  main();
} catch (e) {
  // 首页是门面不是数据：生成失败保留上一版，绝不让部署挂掉
  console.warn(`[home] 首页生成失败，保留仓库里的上一版：${e.message}`);
  process.exitCode = 0;
}
