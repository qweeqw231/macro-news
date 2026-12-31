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
//   ⇒ 代价是「失败静默」。所以每版快照都把自己的生成时间写进页面（renderStamp），
//     时间偏旧就是可见信号，而不是靠人猜。
//
// 两个时间的口径（3.9.4 修过一次真 bug）：
//   · 行情：6 个标的 updatedAt 里**完整时间戳**最大的那个，只显示 HH:MM。
//     不能先截 HH:MM 再排序 —— 跨 0 点后美盘 01:xx 会输给上一个交易日下午的 16:11。
//   · 宏观：各宏观卡片 latest.t 的最大值（不是 items[0]，各指标频率并不一致）。
//
// 规模数字（行情标的 / 宏观卡片）一律取自 scripts/doc-numbers.mjs 的 scaleNumbers()，
// 与 README 的 <!--doc:*--> 标记共用同一份实现，不在本脚本里另算一遍。
//
// 不动 data/periodic/：只读 data/periodic/index.json 的标题与期数，不写任何数据文件。
//
// 3.10.5：除 home:auto 之间，还会按当日早报改手写区 hero 的 <a id="hmHeroCta">（见 patchHeroCta），
//   让「读 XX 那天的要闻 →」始终落在早报那一天，而不是当前新闻日的快照。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { scaleNumbers } from './doc-numbers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const INDEX_HTML = path.join(ROOT, 'index.html');
const SITEMAP = path.join(ROOT, 'sitemap.xml');

const START = '<!-- home:auto:start -->';
const END = '<!-- home:auto:end -->';

// 速览里固定展示的 6 个行情标的：A股 / 港股 / 美股 / 贵金属 / 原油 / 美元
// （选这 6 个是为了覆盖不同的交易时段与资产类别，不是为了挑涨得好看的）
const HOME_QUOTE_KEYS = ['sh_comp', 'hsi', 'ndx', 'xau', 'brent', 'dxy'];

// 首页宏观速览固定 7 张：日频 → 月频 → 政策利率。
// 两张 10Y 国债相邻，方便直接读中美利差；不带市场前缀（中文里「国债」默认中国，
// 加前缀既拉长又和「10Y 美债」不等长）。'fed' 来自 data/fed/index.json。
const HOME_MACRO_KEYS = ['margin', 'cn10y', 'us10y', 'social_financing', 'cpi', 'pmi', 'fed'];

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

// ISO → 北京时间 HH:MM。
// ⚠ 必须按完整时间戳解析后再格式化，不能只截 "T" 后面那 5 个字符：
//   跨 0 点后美盘是 00:xx / 01:xx，纯字符串比较会输给上一个交易日下午的 16:11，
//   首页「行情」时间就会往回跳 10 小时（2026-12-12 凌晨实测过，见 CHANGELOG 3.9.4）。
const BJ_HM = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
// 快照时间戳：sv-SE 的格式就是 "2026-12-12 01:56"，不用自己拼
const BJ_STAMP = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
// 带 +08:00 偏移的 ISO，供页面内联脚本算「这份快照多久没更新」
function bjIso(d) {
  const p = (n) => String(n).padStart(2, '0');
  const t = new Date(d.getTime() + 8 * 3600 * 1000);
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}T${p(t.getUTCHours())}:${p(t.getUTCMinutes())}:${p(t.getUTCSeconds())}+08:00`;
}

function hhmm(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) {
    // 非标准时间串（早报窗口里的 "09:00" 这类）：按原样截取，不因它让整块生成失败
    const m = String(iso || '').match(/T(\d{2}:\d{2})/);
    return m ? m[1] : '';
  }
  return BJ_HM.format(new Date(t));
}

/** 一组行情里 updatedAt **完整时间戳**最大的那个，返回 HH:MM（导出给测试覆盖跨 0 点） */
export function latestQuoteAt(quotes) {
  const ok = (quotes || []).filter((q) => Number.isFinite(Date.parse(q && q.updatedAt)));
  if (!ok.length) return '';
  const latest = ok.slice().sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0];
  return hhmm(latest.updatedAt);
}

/** 各宏观卡片 latest.t 的最大值（"YYYY-MM" 与 "YYYY-MM-DD" 混排时前缀序仍然正确） */
export function latestMacroT(cards) {
  const ts = (cards || [])
    .map((m) => String((m && m.latest && m.latest.t) || ''))
    .filter(Boolean)
    .sort();
  return ts.length ? ts[ts.length - 1] : '';
}

// 联邦基金利率（data/fed/index.json）与 macro item 同形：name / unit / decimals / latest{t,v}。
// 文件不存在时 HOME_MACRO_KEYS 的断言会报缺卡，本次生成失败、保留上一版（不影响部署）。
function readFedCard() {
  try {
    const fed = readJson('fed/index.json');
    if (!fed || !fed.latest || fed.latest.t == null) return null;
    return {
      name: fed.name || '联邦基金利率',
      unit: fed.unit || '',
      decimals: fed.decimals,
      latest: fed.latest,
    };
  } catch {
    return null;
  }
}

// 人行政策利率卡（data/pboc/index.json）：只用于卡片总数校验（首页速览仍固定 7 张，不含它）。
function readPbocCard() {
  try {
    const p = readJson('pboc/index.json');
    if (!p || !p.main || p.main.asOf == null) return null;
    return {
      name: p.name || '中国人民银行政策利率',
      unit: p.unit || '%',
      decimals: p.decimals,
      latest: { t: p.main.asOf, v: p.main.value },
    };
  } catch {
    return null;
  }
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
  const quoteAt = latestQuoteAt(picked);

  const macroItems = macro.items || [];
  if (!macroItems.length) throw new Error('data/macro/index.json 没有 items');

  // 首页速览只放 7 张固定卡片（不是全部 21 张），顺序见 HOME_MACRO_KEYS。
  // 断言的是「这 7 个 key 都能在 index items（+ fed 索引）里找到」，不是「卡片总数等于全部」。
  const fedCard = readFedCard();
  const pbocCard = readPbocCard();
  const macroByKey = new Map(macroItems.map((it) => [it.key, it]));
  if (fedCard) macroByKey.set('fed', { ...fedCard, key: 'fed' });
  const missing = HOME_MACRO_KEYS.filter((k) => !macroByKey.has(k));
  if (missing.length) throw new Error(`首页宏观速览缺少卡片：${missing.join(' / ')}`);
  const cardItems = HOME_MACRO_KEYS.map((k) => macroByKey.get(k));
  const macroAt = latestMacroT(cardItems);

  // 卡片总数（22 = 20 指标 + 联邦基金 + 人行政策利率）与 README 标记共用 doc-numbers；
  // 对不上就让本次构建失败（保留上一版）
  const scale = scaleNumbers();
  const pageCards = macroItems.length + (fedCard ? 1 : 0) + (pbocCard ? 1 : 0);
  if (pageCards !== scale.macroCards) {
    throw new Error(`宏观卡片数不一致：页面 ${pageCards} 张，doc-numbers 算 ${scale.macroCards} 张`);
  }

  const reports = periodic.reports || [];
  const byType = (t) => reports.filter((r) => r.type === t)[0] || null;
  const types = { week: '周报', month: '月报', year: '年报' };
  const picked2 = ['week', 'month', 'year'].map((t) => ({ t, r: byType(t) })).filter((x) => x.r);
  if (!picked2.length) throw new Error('data/periodic/index.json 没有周/月/年报');

  const typeCount = reports.reduce((acc, r) => ((acc[r.type] = (acc[r.type] || 0) + 1), acc), {});

  return {
    index, history, periodic, macro, quotes,
    days, brief, briefDay, dayEntry, picked, quoteAt,
    macroItems, cardItems, macroAt, fedCard, scale,
    picked2, typeCount, types,
  };
}

// ---------- 2) 渲染 ----------
function renderStats(d) {
  const reportCount = d.periodic.count || d.periodic.reports.length;
  const histDays = Array.isArray(d.history.days) ? d.history.days.length : d.history.days;
  const items = [
    { v: int(d.index.total), k: `条本地归档（${int(d.days.length)} 天）` },
    { v: int(d.history.total), k: `条归档前历史（${int(histDays)} 天）` },
    { v: `${int(reportCount)} 期`, k: '周报 / 月报 / 年报' },
    { v: `${d.scale.quoteInstruments} / ${d.scale.macroCards}`, k: '行情标的 / 宏观卡片' },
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
  const macroRows = d.cardItems.map((m) => {
    const t = String((m.latest && m.latest.t) || '');
    const asof = t.length === 7 ? t : md(t);
    const unit = m.unit ? `${esc(m.unit)} · ` : '';
    const v = m.latest && m.latest.v;
    const decimals = Number.isInteger(Number(v)) ? 0 : String(v).split('.')[1] ? String(v).split('.')[1].length : 1;
    return `          <div class="hm-row"><span class="hm-nm">${esc(m.name)} <span class="hm-u">${unit}${esc(asof)}</span></span><span class="hm-vl">${esc(num(v, Math.min(decimals, 2)))}</span><span class="hm-ch"></span></div>`;
  }).join('\n');
  const macroAt = d.macroAt;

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
          <p class="hm-cap">宏观卡片 · ${d.cardItems.length} / ${d.scale.macroCards}</p>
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
    // 3.19.3：深链到归档页的周期报告分组（#periodic-week/month/year）——此前写死
    //   #view-archive，落地后周期报告面板折叠着，用户要自己翻。归档页的 hashchange /
    //   renderArchive 已支持：从其它视图点锚点 → 切归档 → 展开面板滚到对应分组，
    //   最新一期（即这里展示的那份）在分组最上面。 reports 数量统计见下方 hm-rep 合计行。
    return `      <a class="hm-rep" href="#periodic-${t}"><span class="hm-rep-tag">${esc(d.types[t])}</span><span class="hm-rep-t">${esc(r.title)}</span><span class="hm-rep-d">${esc(range)}</span></a>`;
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

// 失败可见：首页数字是「构建期快照」，构建失败时线上会继续用仓库里已提交的那一版，
// 而页面本身看不出任何异常。所以每版快照都把自己的生成时间写进页面（默认就显示，不隐藏），
// 并在明显偏旧时由一小段内联脚本加重提示。
// 放在数字区最后、复用既有的 .hm-cap 样式，不新增 CSS、不改 style.css。
function renderStamp(now) {
  const shown = BJ_STAMP.format(now); // 2026-12-12 01:56
  return `    <p class="hm-cap hm-stamp" id="hmStamp" data-ts="${bjIso(now)}" style="margin-top:1rem">数据快照生成于 ${shown}（北京时间）· 发布前由 scripts/build-home.mjs 重写；本行时间偏旧即代表站点仍在用上一版快照</p>
    <script>(function(){var n=document.getElementById('hmStamp');if(!n)return;var t=Date.parse(n.getAttribute('data-ts')||'');if(!isFinite(t))return;var h=(Date.now()-t)/36e5;if(h<6)return;n.style.color='var(--warm,#8b5a2b)';n.insertAdjacentHTML('afterbegin','<b>⚠ 本页数据已 '+Math.round(h)+' 小时未刷新</b>　');})();</script>`;
}

// ---------- 3) 写回 ----------
// 首页 hero 的主 CTA：早报覆盖的是**上一个新闻日**，而它原来指向 #view-feed（当前新闻日的
// 快照），两段零重叠 —— 读完早报点过去，看到的是另一段时间的快讯（站点评审 D-04）。
// 改成指向「早报那一天」的归档，与早报卡片下方的「看这一天归档的全部 N 条」同一个落点。
// 这个 <a> 在 home:auto 标记**之外**（手写区），所以只按 id 精确替换这一个标签，
// 不动其它任何结构；标签缺失（模板改过）就原样返回，不让首页生成失败。
const HERO_RE = /<a\b[^>]*\bid="hmHeroCta"[^>]*>[\s\S]*?<\/a>/;

export function heroCta(briefDay) {
  const ymd = String(briefDay || '');
  return {
    href: `#archive/${ymd.slice(0, 4)}/${ymd.slice(5, 7)}/${ymd.slice(8, 10)}`,
    text: `读 ${md(ymd)} 那天的要闻 →`,
  };
}

export function patchHeroCta(html, briefDay) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(briefDay || ''))) return html;
  if (!HERO_RE.test(html)) return html;
  const { href, text } = heroCta(briefDay);
  return html.replace(HERO_RE, `<a class="hm-btn" id="hmHeroCta" href="${href}">${esc(text)}</a>`);
}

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
    renderStamp(new Date()).replace(/^\n/, ''),
    '    ',
  ].join('\n');

  if (inner.length < 800) throw new Error(`生成内容过短（${inner.length} 字节），拒绝写入`);

  const html0 = fs.readFileSync(INDEX_HTML, 'utf8');
  // 手写区的 hero CTA 先按当日早报改，再拼 home:auto 数字区：两段互不重叠
  const html = patchHeroCta(html0, data.briefDay);
  const a = html.indexOf(START);
  const b = html.indexOf(END, a);
  if (a < 0 || b < 0) throw new Error('index.html 里找不到 home:auto:start / home:auto:end 标记');

  const next = html.slice(0, a + START.length) + '\n' + inner + '\n' + html.slice(b);
  if (next === html0) {
    console.log('[home] 内容无变化');
  } else {
    // 原子替换：先写临时文件再 rename，避免中途失败留下半截 HTML
    const tmp = INDEX_HTML + '.tmp';
    fs.writeFileSync(tmp, next, 'utf8');
    fs.renameSync(tmp, INDEX_HTML);
    console.log(`[home] 已写入首页数字区（${data.briefDay} 早报 / hero → ${heroCta(data.briefDay).href} / ${data.picked.length} 个行情 @ ${data.quoteAt} / ${data.cardItems.length} 张宏观卡片（序列 ${data.scale.macroIndicators}）/ ${data.picked2.length} 期报告）`);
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

// 作为脚本运行时才执行 main()：测试会 import 本文件的纯函数（latestQuoteAt / latestMacroT），
// 不能一 import 就把 index.html 改了。
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (e) {
    // 首页是门面不是数据：生成失败保留上一版，绝不让部署挂掉
    console.warn(`[home] 首页生成失败，保留仓库里的上一版：${e.message}`);
    process.exitCode = 0;
  }
}
