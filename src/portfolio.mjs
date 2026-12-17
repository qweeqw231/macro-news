// src/portfolio.mjs
// 组合行情与宏观指标适配器（字段口径见 docs/archive/采集规格-2026-10-28.md §2/§3/§4/§5）
//
// 与 sources.mjs 的分工：
//   sources.mjs  → 新闻 + 20 个指数行情（站点主数据）
//   portfolio.mjs→ 组合分析所需的行情 key + 20 个宏观指标（含 8 个中美月度项）
//
// 所有字段索引均经本机实测验证（2026-10-28/29），未采信规格书里的示例值。
// 规格书与实测不一致处，已在对应代码处注明原因。

import { parseTencentTime } from './quote-time.mjs';
import { monthKey, upsertSeries } from './macro-series.mjs';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/122.0 Safari/537.36';

const TIMEOUT_MS = 20000;

// 东方财富数据中心：GitHub Actions 可达（SSE/FRED 在 Actions 上实测不可达）
const EM_DATACENTER = 'https://datacenter.eastmoney.com/securities/api/data/v1/get';
// 宏观数据在 datacenter-web 主机（与上面的 securities 主机不是同一套接口）。
const EM_DATA_WEB = 'https://datacenter-web.eastmoney.com/api/data/v1/get';

/** 带超时的请求；可选重试。gbk=true 时按 GBK 解码（腾讯行情返回 GBK）。 */
async function get(url, {
  json = false, headers = {}, timeout = TIMEOUT_MS, retries = 0, gbk = false,
  method = 'GET', body,
} = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, {
        method,
        ...(body !== undefined ? { body } : {}),
        signal: ctrl.signal,
        headers: { 'User-Agent': UA, Accept: json ? 'application/json' : '*/*', ...headers },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (json) return await res.json();
      const buf = Buffer.from(await res.arrayBuffer());
      // 腾讯行情（qt.gtimg.cn）是 GBK；Node 内置 ICU 支持 gbk 解码器
      if (gbk) {
        try { return new TextDecoder('gbk').decode(buf); }
        catch { return buf.toString('utf8'); }
      }
      return buf.toString('utf8');
    } catch (err) {
      lastErr = err;
      // ⚠ 429（限流）**不要在内部重试** —— 立刻再打一次只会让限流更严重。
      //   直接上抛，让调用方（回补脚本）按自己的退避序列处理。
      if (/HTTP 429/.test(String(err && err.message))) throw err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 800));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** 北京时间（UTC+8）的 ISO 串，规格书 §4.1 要求 updatedAt 带 +08:00 */
function isoCN(d = new Date()) {
  const t = new Date(d.getTime() + 8 * 3600 * 1000);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}T` +
    `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}+08:00`;
}

const stripTags = (s = '') =>
  String(s)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();

const num = (v) => {
  if (v === undefined || v === null || v === '' || v === '-' || v === '—') return null;
  const n = Number(String(v).replace(/[%,]/g, ''));
  return Number.isFinite(n) ? n : null;
};

// ============================================================================
// §5 数据校验（写入前必做）
// ============================================================================

/**
 * 单条行情校验。
 * @returns {string|null} null 表示通过；否则为丢弃原因
 */
export function validateQuote(q) {
  if (!q || q.price === null || q.price === undefined || !(q.price > 0)) {
    return `价格非法(${q && q.price})`;
  }
  // 比特币（BTC/USDT 现货）单独一套阈值，必须放在通用 ±20% 之前：
  //   · 价格区间 1k~50 万美元；
  //   · 涨跌幅放宽到 ±40% —— BTC 历史上多次超过 ±20%（2020-03-12 约 −39%，2021-05-19 约 −30%），
  //     用通用阈值会把这天的行情整条丢掉，卡片停在旧值上，且只有一行日志。
  if (q.key === 'btc') {
    if (q.price < 1000 || q.price > 500000) return `比特币超出区间(${q.price})`;
    if (q.changePct !== null && q.changePct !== undefined &&
        (q.changePct < -40 || q.changePct > 40)) {
      return `比特币涨跌幅越界(${q.changePct}%)`;
    }
    return null;
  }
  // 涨跌幅范围（指数/黄金）：−20% ~ +20%
  if (q.changePct !== null && q.changePct !== undefined) {
    if (q.changePct < -20 || q.changePct > 20) {
      return `涨跌幅越界(${q.changePct}%)`;
    }
  }
  // 分品种价格区间
  if (q.key === 'sge_au9999' && (q.price < 500 || q.price > 1500)) {
    return `上海金超出区间(${q.price})`;
  }
  // 纳指期货（NQ 当月连续）：2026-12 约 26,000~27,000，区间放到 1k~10 万只做量级防错
  // （防新浪字段错位把 26,700 读成 267 或 2.67）。
  if (q.key === 'nq' && (q.price < 1000 || q.price > 100000)) {
    return `纳指期货超出区间(${q.price})`;
  }
  // 分品种价格区间。2.15.0：usdcny 改为离岸人民币（CNH），官方中间价单独 usdcny_mid；
  // 交叉盘按各自量级校验（日元/韩元是**100 单位**报价，所以阈值也是 100 单位口径）。
  const FX_RANGE = {
    usdcny: [5, 9],        // 离岸 USD/CNH
    usdcny_mid: [5, 9],    // 官方中间价 USD/CNY
    eurcny: [5, 12],
    gbpcny: [7, 15],
    jpycny: [2, 10],       // 100 日元 ≈ 4.2
    krwcny: [0.2, 2],      // 100 韩元 ≈ 0.5
    audcny: [2, 8],
  };
  if (FX_RANGE[q.key]) {
    const [lo, hi] = FX_RANGE[q.key];
    if (q.price < lo || q.price > hi) return `${q.name || q.key}超出区间(${q.price})`;
  }
  // 伦敦银（美元/盎司）：正常 10~200；布伦特原油（美元/桶）：正常 10~300
  if (q.key === 'xag' && (q.price < 5 || q.price > 300)) {
    return `伦敦银超出区间(${q.price})`;
  }
  if (q.key === 'brent' && (q.price < 5 || q.price > 400)) {
    return `布伦特原油超出区间(${q.price})`;
  }
  if (q.key === 'xau' && (q.price < 500 || q.price > 10000)) {
    return `伦敦金超出区间(${q.price})`;
  }
  return null;
}

/** 时间新鲜度：updatedAt 距今 ≥3 天 → 标记 stale */
function markStale(q) {
  const t = Date.parse(q.updatedAt);
  if (!Number.isFinite(t)) return q;
  const ageDays = (Date.now() - t) / 86400000;
  if (ageDays >= 3) q.note = q.note ? `${q.note},stale` : 'stale';
  return q;
}

// ============================================================================
// §3.1 纳指100（ndx）—— 腾讯行情 usNDX
// ============================================================================
// 实测响应：v_usNDX="200~纳斯达克100~.NDX~29693.84~29651.44~29732.04~...~
//            2026-10-28 12:20:20~42.40~0.14~29798.66~29618.42~USD~..."
// 索引（实测）：[3]价 [4]昨收 [5]开盘 [30]时间 [31]涨跌额 [32]涨跌幅% [33]高 [34]低
async function fetchNdx() {
  const text = await get('https://qt.gtimg.cn/q=usNDX', {
    gbk: true, headers: { Referer: 'https://gu.qq.com/' },
  });
  const m = text.match(/="([^"]+)"/);
  if (!m) throw new Error('腾讯 usNDX 返回格式异常');
  const f = m[1].split('~');
  if (f.length < 35) throw new Error(`腾讯 usNDX 字段不足(${f.length})`);
  const price = num(f[3]);
  const prevClose = num(f[4]);
  const changePct = num(f[32]);
  return {
    key: 'ndx',
    name: '纳指100',
    market: 'US',
    price,
    open: num(f[5]),
    high: num(f[33]),
    low: num(f[34]),
    prevClose,
    changePct,
    // 2.31.0：usNDX 的 [30] 是美东本地时间（YYYY/MM/DD HH:mm:ss），
    //   旧的正则只认 YYYY-MM-DD ⇒ 解析失败退回 isoCN()（抓取时刻），源时间被掩盖。
    updatedAt: parseTencentTime(f[30], 'US') || isoCN(),
    note: '',
  };
}

// ============================================================================
// §3.2 伦敦金（xau）/ 伦敦银（xag）/ 布伦特原油（brent）—— 腾讯行情 hf_*
// ============================================================================
// 实测响应（hf_XAU，hf_XAG / hf_OIL 字段结构完全一致）：
//   v_hf_XAU="4002.80,-0.46,4002.80,4003.15,4026.24,3987.40,13:41:00,4021.23,
//             4023.79,0,0,0,2026-10-30,伦敦金（现货黄金）"
// 索引（实测，逗号分隔）：
//   [0]现价 [1]涨跌幅% [2]买价 [3]卖价 [4]最高 [5]最低 [6]时间
//   [7]昨收 [8]开盘 [12]日期 [13]名称
// ⚠ 规格书把 [2] 标为「开盘价」、把 [8] 漏掉了。实测 [2] 与 [0] 同为现价（买一价），
//   真正的昨收/开盘分别是 [7]/[8]。按规格书写会导致 prevClose 恒等于 price、
//   涨跌额恒为 0，故此处按实测口径取值。
//
// ⚠ 品种核对（2026-10-30 实测，腾讯与新浪两边同名同价）：
//   · hf_XAU = 伦敦金（现货黄金）  · hf_XAG = 伦敦银（现货白银）
//   · hf_OIL = 布伦特原油          · hf_SI  = 纽约白银（COMEX 期货，非伦敦银）
//   · hf_CL  = 纽约原油（WTI）
//   ⇒ **伦敦银必须用 hf_XAG**，用 hf_SI 会变成 COMEX 期货口径。
async function fetchXau() {
  return fetchHfQuote('hf_XAU', 'xau', '伦敦金', 'CMDTY');
}

/** §3.2b 伦敦银（xag）—— 腾讯 hf_XAG（伦敦银·现货白银） */
async function fetchXag() {
  return fetchHfQuote('hf_XAG', 'xag', '伦敦银', 'CMDTY');
}

/** §3.2c 布伦特原油（brent）—— 腾讯 hf_OIL（ICE 布伦特，美元/桶） */
async function fetchBrent() {
  return fetchHfQuote('hf_OIL', 'brent', '布伦特原油', 'CMDTY');
}

// ============================================================================
// §3.2d 比特币（btc）—— 币安公开行情镜像（BTC/USDT 现货）
// ============================================================================
// 为什么不由东财/腾讯/新浪当主源：
//   · 东财没有 BTC 现货 secid（100.BTC / 120.BTC / 122.BTC / 133.BTCUSD 实测全空）；
//   · 腾讯 hf_BTC 是 CME 期货（有 15:00 收盘与休市），口径不对；
//   · 新浪 btc_btcbtcusd 是聚合指数：日 K 起点 2017-12-18、缺约 1,100 天，且浏览器直连 403。
// 为什么用 data-api.binance.vision 而不是 api.binance.com：
//   后者在本机（大陆）超时；前者 2026-12-03 实测 200/643ms，且带 CORS，浏览器与 Actions 都可用。
// 涨跌幅口径：上一根**已收盘**日 K 的 close（UTC 00:00 = 北京 08:00 切日，与本站新闻日一致），
//   不用 /ticker/24hr 的 prevClosePrice —— 那是滚动 24 小时，实测与日 K 差 1.2pct。
const BN_HOST = 'https://data-api.binance.vision';

async function fetchBtc() {
  try {
    const [tk, kl] = await Promise.all([
      get(`${BN_HOST}/api/v3/ticker/24hr?symbol=BTCUSDT`, { json: true }),
      get(`${BN_HOST}/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=2`, { json: true }),
    ]);
    const price = num(tk.lastPrice);
    if (!(price > 0)) throw new Error('币安价格非法');
    const bars = Array.isArray(kl) ? kl : [];
    const closed = bars.length >= 2 ? bars[bars.length - 2] : null;
    const today = bars.length ? bars[bars.length - 1] : null;
    const prevClose = closed ? num(closed[4]) : null;
    return {
      key: 'btc',
      name: '比特币',
      market: 'CRYPTO',
      price,
      open: today ? num(today[1]) : null,
      high: today ? num(today[2]) : null,
      low: today ? num(today[3]) : null,
      prevClose,
      changePct: prevClose > 0 ? Math.round((price / prevClose - 1) * 10000) / 100 : null,
      volume: num(tk.volume),
      // closeTime 是币安服务端处理请求的时刻（滚动 24h 窗口右端），等价于「源时间」
      updatedAt: isoCN(new Date(Number(tk.closeTime) || Date.now())),
      note: '',
    };
  } catch (e) {
    // 回退路径：本机可用但云端出口被墙、或币安临时故障时改走新浪（服务端可达）。
    const q = await fetchBtcSina();
    q.note = `币安不可达，回退新浪（${String((e && e.message) || e).slice(0, 60)}）`;
    return q;
  }
}

/** 比特币备源：新浪 btc_btcbtcusd（比特币美元指数），字段经 2026-12-03 实测。 */
async function fetchBtcSina() {
  const text = await get('https://hq.sinajs.cn/list=btc_btcbtcusd', {
    gbk: true, headers: { Referer: 'https://finance.sina.com.cn/' },
  });
  const m = text.match(/="([^"]+)"/);
  if (!m) throw new Error('新浪 btc_btcbtcusd 返回格式异常');
  const f = m[1].split(',');
  if (f.length < 12) throw new Error(`新浪 btc 字段不足(${f.length})`);
  // 字段（实测）：0 时间 / 3 昨收 / 5 今开 / 6 最高 / 7 最低 / 8 最新 / 11 日期
  const price = num(f[8]);
  if (!(price > 0)) throw new Error('新浪 btc 价格非法');
  const prevClose = num(f[3]);
  const date = f[11];
  return {
    key: 'btc',
    name: '比特币',
    market: 'CRYPTO',
    price,
    open: num(f[5]),
    high: num(f[6]),
    low: num(f[7]),
    prevClose,
    changePct: prevClose > 0 ? Math.round((price / prevClose - 1) * 10000) / 100 : null,
    // ⚠ 新浪这一支的「日」是北京自然日，与币安的 UTC 00:00 切日差 8 小时；
    //   只做应急，note 已标明来源，不与币安序列混用。
    updatedAt: /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? `${date}T${(f[0] || '00:00:00').slice(0, 8)}+08:00`
      : isoCN(),
    note: 'sina',
  };
}

/**
 * 腾讯 hf_* 外盘品种实时行情（伦敦金/伦敦银/布伦特原油/纽约原油…共用一套字段口径）。
 * @param {string} code  腾讯代码（hf_XAU / hf_XAG / hf_OIL …）
 * @param {string} key   站内 key
 * @param {string} name  显示名
 * @param {string} market 分组
 */
async function fetchHfQuote(code, key, name, market) {
  const text = await get(`https://qt.gtimg.cn/q=${code}`, {
    gbk: true, headers: { Referer: 'https://gu.qq.com/' },
  });
  const m = text.match(/="([^"]+)"/);
  if (!m) throw new Error(`腾讯 ${code} 返回格式异常`);
  const f = m[1].split(',');
  if (f.length < 14) throw new Error(`腾讯 ${code} 字段不足(${f.length})`);
  const price = num(f[0]);
  const prevClose = num(f[7]);
  const date = f[12];
  return {
    key,
    name,
    market,
    price,
    open: num(f[8]),
    high: num(f[4]),
    low: num(f[5]),
    prevClose,
    changePct: num(f[1]),
    // 外盘连续交易，[6] 是北京时间 HH:mm:ss，配合 [12] 的日期
    updatedAt: /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? `${date}T${(f[6] || '00:00:00').padEnd(8, '0').slice(0, 8)}+08:00`
      : isoCN(),
    note: '',
  };
}

// ============================================================================
// 纳指期货 nq（CME E-mini NQ 当月连续）—— 新浪外盘实时报价
// ============================================================================
// 为什么走新浪而不是腾讯/东财：
//   · 腾讯**没有**这个代码（`usNQ` 是 Nq Mobile 股票，不是期货；hf_NQ 腾讯不提供）；
//   · 东财 push2 报价端点在本机长期 TLS 层拒绝（UND_ERR_SOCKET），不能作为服务端唯一来源；
//   · 新浪 `hf_NQ` 实测可用：15 字段、时间戳为**北京时间**、无成交量、无持仓量。
// 字段（2026-12-09 实测）：0 最新 / 2 买价 / 3 卖价 / 4 高 / 5 低 / 6 时间 / 7 昨结 / 8 开 / 12 日期 / 13 名称
// ⚠ 期货的「昨结」是结算价不是收盘价 ⇒ changePct 以结算价为基准，与现货口径不同，note 已标。
async function fetchNq() {
  const text = await get('https://hq.sinajs.cn/list=hf_NQ', {
    gbk: true, headers: { Referer: 'https://finance.sina.com.cn/' }, retries: 1,
  });
  const m = text.match(/="([^"]+)"/);
  if (!m) throw new Error('新浪 hf_NQ 返回格式异常');
  const f = m[1].split(',');
  if (f.length < 14) throw new Error(`新浪 hf_NQ 字段不足(${f.length})`);
  const price = num(f[0]);
  if (!(price > 0)) throw new Error('新浪 hf_NQ 价格非法');
  const prevClose = num(f[7]);
  const date = f[12];
  return {
    key: 'nq',
    name: '纳指期货',
    market: 'FUT',
    price,
    open: num(f[8]),
    high: num(f[4]),
    low: num(f[5]),
    prevClose,
    changePct: prevClose > 0 ? Math.round((price / prevClose - 1) * 10000) / 100 : null,
    // [6] 是北京时间 HH:mm:ss，[12] 是北京日期（期货连续交易，日期可能跨自然日）
    updatedAt: /^\d{4}-\d{2}-\d{2}$/.test(date)
      ? `${date}T${(f[6] || '00:00:00').padEnd(8, '0').slice(0, 8)}+08:00`
      : isoCN(),
    note: '当月连续；涨跌幅以昨结算价为基准',
  };
}

// ============================================================================
// §3.3 上海金 Au99.99（sge_au9999）—— 上海黄金交易所官网
// ============================================================================
// 页面是服务端渲染的 HTML 表格，实测可直接解析（无需 JS 渲染）。
// ⚠ 必须带 start_date/end_date，否则页面为空。
// 表格列：日期|合约|开盘价|最高价|最低价|收盘价|涨跌（元）|涨跌幅|加权平均价|成交量...
// 注意：涨跌幅带 % 号；「-」表示该合约当日无成交。
//
// 2.6.0：上海金原先只取上金所「每日行情」（收盘后才有当天行），
// 导致整个交易日 quotes.json 里都是**上一交易日的收盘价**（11-06 盘中实测：884.09 = 11-05 收盘）。
// 现在盘中改走东财 118.AU9999（就是上金所 Au99.99，同品种），收盘后仍由上金所官方日行情为准。
async function fetchSgeAu9999() {
  if (sgeInSession(beijingNowParts())) {
    try {
      return await fetchSgeLive();
    } catch {
      // 实时源失败 → 退回官方日行情（至少不是空值）
    }
  }
  return fetchSgeOfficial();
}

/**
 * 上海金交易时段（北京时间）：日盘 09:00-15:30，夜盘 20:00-次日 02:30。
 * 与 scripts/update-kline-last.mjs 的 SGE 时段保持一致：周六只有 00:00-02:30（周五夜盘尾巴），周日休市。
 */
function sgeInSession(now) {
  const h = Number(now.hm.slice(0, 2)) + Number(now.hm.slice(3)) / 60;
  if (now.wd === 0) return false;
  if (now.wd === 6) return h < 2.5;
  return (h >= 9 && h < 15.5) || h >= 20 || h < 2.5;
}

/** 东财实时报价（118.AU9999）；f124 是源时间戳，没有它就不能标“实时” */
async function fetchSgeLive() {
  const j = await get(
    'https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=118.AU9999' +
      '&fields=f2,f3,f12,f13,f14,f15,f16,f17,f18,f124',
    { json: true, headers: { Referer: 'https://quote.eastmoney.com/' }, retries: 1 }
  );
  const d = j && j.data && j.data.diff && j.data.diff[0];
  if (!d) throw new Error('东财 118.AU9999 返回空');
  const price = num(d.f2);
  if (price === null) throw new Error('东财 118.AU9999 无价格');
  return {
    key: 'sge_au9999',
    name: '上海金Au99.99',
    market: 'SGE',
    price,
    open: num(d.f17),
    high: num(d.f15),
    low: num(d.f16),
    prevClose: num(d.f18),
    changePct: num(d.f3),
    // f124 是 epoch 秒（UTC 瞬时），这里统一写成北京时间 ISO（与其它源一样不带毫秒）
    updatedAt: d.f124
      ? `${new Date((Number(d.f124) + 8 * 3600) * 1000).toISOString().slice(0, 19)}+08:00`
      : null,
  };
}

/** 上金所官方日行情（收盘后发布，节假日回退到上一交易日） */
async function fetchSgeOfficial() {
  // 休市/节假日：当天无数据 → 回退到上一交易日（最多回溯 7 天）
  let lastErr = null;
  for (let back = 0; back <= 7; back++) {
    const d = new Date(Date.now() - back * 86400000);
    const day = ymd(d);
    try {
      const html = await get(
        `https://www.sge.com.cn/sjzx/quotation_daily_new?start_date=${day}&end_date=${day}`,
        { headers: { Referer: 'https://www.sge.com.cn/sjzx/mrhq' }, retries: 1 }
      );
      const row = this_parseSgeRow(html);
      if (row) {
        const note = back > 0 ? 'carried' : '';
        return {
          key: 'sge_au9999',
          name: '上海金Au99.99',
          market: 'SGE',
          price: row.close,
          open: row.open,
          high: row.high,
          low: row.low,
          prevClose: row.prevClose,
          changePct: row.changePct,
          updatedAt: `${row.date}T15:30:00+08:00`, // 收盘后发布
          note,
        };
      }
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('上海金：最近 8 个自然日均无 Au99.99 数据');
}

/** 从 SGE 每日行情 HTML 中解析 Au99.99 行 */
function this_parseSgeRow(html) {
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) =>
    [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) =>
      stripTags(c[1])
    )
  );
  for (const r of rows) {
    // 形如 ["2","2026-10-28","Au99.99","862.50","873.00","860.20","868.99","8.68","1.01%",...]
    // 契约列可能是 "Au99.99" 或前面带序号的组合，按「精确等于 Au99.99」定位，
    // 避免误匹配 "iAu99.99"（递延合约）。
    const i = r.findIndex((c) => c === 'Au99.99');
    if (i < 0) continue;
    const date = r[i - 1];
    const open = num(r[i + 1]);
    const high = num(r[i + 2]);
    const low = num(r[i + 3]);
    const close = num(r[i + 4]);
    const chg = num(r[i + 5]);
    const pct = num(r[i + 6]);
    if (close === null) continue;
    return {
      date,
      open, high, low, close,
      changePct: pct,
      // 昨收由「收盘价 − 涨跌额」反推
      prevClose: chg === null ? null : Number((close - chg).toFixed(4)),
    };
  }
  return null;
}

// ============================================================================
// §3.4 人民币中间价（usdcny_mid）—— 中国货币网
// ============================================================================
// 规格书假设该页是 JS 渲染的 HTML。实测页面确实是 JS 渲染，但站方同时提供了
// 公开 JSON 接口，直接可用，更稳（无需解析 DOM）：
//   https://www.chinamoney.com.cn/r/cms/www/chinamoney/data/fx/ccpr.json
// 结构：{ data:{lastDate}, records:[{vrtEName:'USD/CNY', price:'6.7165', bpDouble:-6}] }
// ⚠ 规格书的备用源 secid=133.USDCNY 实测返回 data:null（该 secid 不存在）。
//   2.15.0 拆卡：这张是**官方中间价**，只有当日 09:15 一个值、没有历史；
//   **不再**拿离岸价 133.USDCNH 兜底 —— 那会把 CNH 当成中间价显示，正是之前
//   「6.67 / 6.72 对不上」那类误读的来源。取不到就保留 quotes.json 里的存量。
async function fetchUsdcnyMid() {
  const j = await get(
    'https://www.chinamoney.com.cn/r/cms/www/chinamoney/data/fx/ccpr.json',
    { json: true, headers: { Referer: 'https://www.chinamoney.com.cn/chinese/bkccpr/' }, retries: 1 }
  );
  const rec = (j?.records || []).find((r) => r.vrtEName === 'USD/CNY');
  if (!rec) throw new Error('中国货币网未返回 USD/CNY');
  const price = num(rec.price);
  if (price === null) throw new Error(`中国货币网 price 非法(${rec.price})`);
  // bpDouble 为基点变化（1bp = 0.0001），据此反推昨收
  const bp = Number(rec.bpDouble);
  const prevClose = Number.isFinite(bp) ? Number((price - bp / 10000).toFixed(4)) : null;
  const lastDate = j?.data?.lastDate || '';
  const dt = String(lastDate).match(/(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2})/);
  return {
    key: 'usdcny_mid',
    name: '人民币中间价',
    market: 'FX',
    price,
    prevClose,
    changePct: prevClose ? Number((((price - prevClose) / prevClose) * 100).toFixed(4)) : null,
    updatedAt: dt ? `${dt[1]}T${dt[2].padStart(5, '0')}:00+08:00` : isoCN(),
    note: '',
  };
}

// ============================================================================
// §3.4b 人民币交叉盘（EUR / GBP / 100JPY / 100KRW / AUD 对 CNY）—— 新浪外汇
// ============================================================================
// 接口：https://hq.sinajs.cn/list=fx_seurcny,fx_sgbpcny,...
// ⚠ 必须带新浪 Referer：不带时实测 **403 Forbidden**（浏览器直连同样 403）
//   ⇒ 这类报价只能服务端采集（15 分钟一轮），前端卡片状态如实显示「本地快照」。
// 字段（实测 2026-11-12）：[0]时间 [1]现价 [5]昨收 [10]涨跌幅% [17]日期
//   ⚠ 旧记录里写的「[3]昨收 / [5]开盘」是错的：用 [5] 算涨跌幅才与源给的 [10] 对得上
//     （EUR/CNY：7.3741 / 7.3967 → -0.31%，与 [10] 一致）。
const FX_CROSS = [
  { key: 'eurcny', name: '欧元/人民币', code: 'fx_seurcny', unit: 1 },
  { key: 'gbpcny', name: '英镑/人民币', code: 'fx_sgbpcny', unit: 1 },
  { key: 'jpycny', name: '100日元/人民币', code: 'fx_sjpycny', unit: 100 },
  { key: 'krwcny', name: '100韩元/人民币', code: 'fx_skrwcny', unit: 100 },
  { key: 'audcny', name: '澳元/人民币', code: 'fx_saudcny', unit: 1 },
];

// 一次请求取回全部交叉盘：5 个 key 共用同一份响应（5 秒内复用，避免重复打新浪）
let fxRawCache = { at: 0, promise: null };
function fetchFxRaw() {
  if (Date.now() - fxRawCache.at < 5000 && fxRawCache.promise) return fxRawCache.promise;
  const at = Date.now();
  const promise = get('https://hq.sinajs.cn/list=' + FX_CROSS.map((x) => x.code).join(','), {
    headers: { Referer: 'https://finance.sina.com.cn/' }, retries: 1,
  });
  fxRawCache = { at, promise };
  promise.catch(() => { if (fxRawCache.promise === promise) fxRawCache = { at: 0, promise: null }; });
  return promise;
}

async function fetchFxCross(def) {
  const text = await fetchFxRaw();
  const m = new RegExp(`hq_str_${def.code}="([^"]*)"`).exec(text);
  if (!m) throw new Error(`新浪外汇未返回 ${def.code}`);
  const f = m[1].split(',');
  if (f.length < 18) throw new Error(`新浪外汇 ${def.code} 字段不足(${f.length})`);
  const price = num(f[1]);
  const prevClose = num(f[5]);
  if (price === null) throw new Error(`新浪外汇 ${def.code} 价格非法(${f[1]})`);
  const hm = /^\d{2}:\d{2}:\d{2}$/.test(f[0]) ? f[0] : '00:00:00';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(f[17]) ? f[17] : ymd(new Date());
  const scale = (v) => (v === null ? null : Number((v * def.unit).toFixed(6)));
  return {
    key: def.key,
    name: def.name,
    market: 'FX',
    price: scale(price),
    prevClose: scale(prevClose),
    changePct: num(f[10]),
    // 新浪外汇的 [2]/[3]/[6] 语义不可靠（不同货币对不一致），宁可不给也不猜
    open: null,
    high: null,
    low: null,
    updatedAt: `${day}T${hm}+08:00`,
    note: '',
  };
}

// ============================================================================
// §3.5 中债国债收益率曲线（1Y / 5Y / 10Y / 30Y）—— 宏观日频序列
// ============================================================================
// 接口：https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/queryGjqxInfo?workTime=YYYY-MM-DD
// 表格结构（2026-12-11 实测）：
//   表头：["2026-12-11(%)","隔夜 隔夜","3月","6月","1年","3年","5年","7年","10年","30年"]
//   行：  ["中债国债收益率曲线","0.9800","1.1126","1.1198","1.1104","1.1347","1.2646","1.3397","1.5173","1.9763"]
// 即：第 0 列是曲线名，其后依次为隔夜/3月/6月/1年/3年/5年/7年/10年/30年。
// ⚠ 中债的关键期限里**没有 2Y**（隔夜→3月→6月→1年→3年→5年→7年→10年→30年），
//   所以国债曲线只取 1Y/5Y/10Y/30Y 四档，不要凭「主流期限」补一个 2Y 出来。
// ⚠ 休市日（或当天曲线尚未发布）该接口只返回表头、没有数据行 → 需回退到上一交易日。
//
// 一次请求就是**整条曲线**，所以四档共用一个请求（fetchCgbCurveLatest 按进程缓存）。
// 抽出成独立函数：日更（portfolio-collect 的宏观指标 + 1Y 日 K）与历史回补
// （scripts/backfill-cgb1y.mjs）共用。
export const CGB_TENORS = [
  { field: 'y1', label: '1年', key: 'cn1y', name: '1Y国债' },
  { field: 'y5', label: '5年', key: 'cn5y', name: '5Y国债' },
  { field: 'y10', label: '10年', key: 'cn10y', name: '10Y国债' },
  { field: 'y30', label: '30年', key: 'cn30y', name: '30Y国债' },
];

// 表头标签解析失败时的兜底列号（表头顺序见上；「1年」= 第 4 列）
const CGB_FALLBACK_COL = { y1: 4, y5: 6, y10: 8, y30: 9 };

/** 解析 queryGjqxInfo 的 HTML 表格为二维数组 */
function parseCgbRows(html) {
  return [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) =>
    [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => stripTags(c[1]))
  );
}

/**
 * 取中债国债收益率曲线整条（1Y/5Y/10Y/30Y）。
 * @param {string} day YYYY-MM-DD
 * @returns {Promise<{srcDate: string, y1: number, y5: number|null, y10: number|null, y30: number|null}|null>}
 *          该日没有曲线时返回 null；1Y 缺失也视为无曲线（它是 K 线的主口径）
 */
export async function fetchCgbCurve(day) {
  const html = await get(
    `https://yield.chinabond.com.cn/cbweb-cbrc-web/cbrc/queryGjqxInfo?workTime=${day}&locale=zh_CN`,
    { headers: { Referer: 'https://yield.chinabond.com.cn/' }, retries: 1 }
  );
  const rows = parseCgbRows(html);
  const cgb = rows.find((r) => r[0] && r[0].includes('中债国债收益率曲线'));
  if (!cgb) return null;
  // 优先按表头标签（「1年」「5年」…）定位列，表头不可用时退回固定列号
  const header = rows[0] || [];
  const cell = (t) => {
    const i = header.indexOf(t.label);
    return num(cgb[i > 0 ? i : CGB_FALLBACK_COL[t.field]]);
  };
  const out = { y1: null, y5: null, y10: null, y30: null };
  for (const t of CGB_TENORS) out[t.field] = cell(t);
  if (out.y1 === null) return null;
  // 表头首格形如 "2026-12-11(%)"，取其中的日期（可能是回退到的上一交易日）
  const hdr = header[0] || '';
  const dm = hdr.match(/(\d{4}-\d{2}-\d{2})/);
  return { srcDate: dm ? dm[1] : day, ...out };
}

/**
 * 最近 8 个自然日里第一条有曲线的数据（四档来自同一次请求）。
 * 进程内缓存：4 个宏观指标 + 1Y 日 K 共用一次请求（行情侧已摘牌，不再单独取数）。
 * @param {string} [fromDay] 起始日；缺省为北京时间的今天
 */
let cgbCurveCache = null; // { key: fromDay, at: ms, promise }
export function fetchCgbCurveLatest(fromDay) {
  const key = fromDay || ymd(new Date(Date.now() + 8 * 3600 * 1000));
  const now = Date.now();
  if (cgbCurveCache && cgbCurveCache.key === key && now - cgbCurveCache.at < 5 * 60 * 1000) {
    return cgbCurveCache.promise;
  }
  const base = Date.parse(`${key}T00:00:00Z`);
  const promise = (async () => {
    let lastErr = null;
    for (let back = 0; back <= 7; back++) {
      const day = new Date(base - back * 86400000).toISOString().slice(0, 10);
      try {
        const c = await fetchCgbCurve(day);
        if (c) return c;
        lastErr = new Error(`中债 ${day} 无国债收益率曲线`);
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('中债：最近 8 个自然日均无国债收益率曲线');
  })();
  cgbCurveCache = { key, at: now, promise };
  promise.catch(() => { if (cgbCurveCache && cgbCurveCache.promise === promise) cgbCurveCache = null; });
  return promise;
}

// ============================================================================
// 5 个新增行情 key
// ============================================================================

export const PORTFOLIO_QUOTES = [
  { key: 'ndx', label: '纳指100', run: fetchNdx },
  { key: 'nq', label: '纳指期货', run: fetchNq },
  { key: 'xau', label: '伦敦金', run: fetchXau },
  { key: 'xag', label: '伦敦银', run: fetchXag },
  { key: 'brent', label: '布伦特原油', run: fetchBrent },
  { key: 'btc', label: '比特币', run: fetchBtc },
  { key: 'sge_au9999', label: '上海金Au99.99', run: fetchSgeAu9999 },
  { key: 'usdcny_mid', label: '人民币中间价', run: fetchUsdcnyMid },
  // 交叉盘：5 个 key 共用一次新浪请求（见 fetchFxRaw）
  ...FX_CROSS.map((d) => ({ key: d.key, label: d.name, run: () => fetchFxCross(d) })),
];

/**
 * 采集 5 个新增行情 key。
 * 每个源独立容错（单源失败不影响其他源）；失败原因按 §6 记录。
 * @param {object[]} prevQuotes 上一次已写入的行情（用于 §3.3 的 estimated 回退）
 * @returns {Promise<{quotes: object[], ok: string[], fail: object}>}
 */
export async function fetchPortfolioQuotes(prevQuotes = []) {
  const settled = await Promise.allSettled(
    PORTFOLIO_QUOTES.map(async (s) => {
      const q = await s.run();
      const bad = validateQuote(q);
      if (bad) throw new Error(`${s.label}：${bad}`);
      return q;
    })
  );

  const quotes = [];
  const ok = [];
  const fail = {};
  settled.forEach((r, i) => {
    const s = PORTFOLIO_QUOTES[i];
    if (r.status === 'fulfilled' && r.value) {
      const q = { ...r.value };
      quotes.push(q);
      ok.push(s.key);
    } else {
      fail[s.key] = String(r.reason?.message || r.reason).slice(0, 200);
    }
  });

  // ---- §3.3 上海金的 estimated 回退 ----
  // 规格：页面解析失败时，用「伦敦金涨跌幅 ± 汇率调整」估算，并在 note 标 estimated。
  // 基准价取上一次已写入的上海金收盘价（同一解析器此时已不可用，只能取存量值）。
  //   估算式：SGE ≈ 上次收盘 × (1 + 伦敦金涨跌幅%) × (中间价现价 / 中间价昨收)
  //   后一项是汇率调整：人民币走弱时，人民币计价金价相对美元金价上涨。
  if (!quotes.some((q) => q.key === 'sge_au9999')) {
    const est = estimateSgeAu9999(quotes, prevQuotes);
    if (est) {
      const bad = validateQuote(est);
      if (bad) {
        fail.sge_au9999 = `估算值未通过校验：${bad}（原失败原因：${fail.sge_au9999}）`;
      } else {
        quotes.push(est);
        ok.push('sge_au9999');
        delete fail.sge_au9999;
      }
    }
  }

  return { quotes: quotes.map(markStale), ok, fail };
}

// ============================================================================
// §3.5 高频（15 分钟）版组合行情
// ============================================================================
// 背景（2026-10-31）：组合行情原先只由每天 16:30 的 portfolio-collect 采一次，
// 对美股指数 / 24 小时贵金属就意味着「收盘后要等第二天才有新值」。
// 现在并入 Actions 的 15 分钟采集，但不是所有 key 都值得每 15 分钟抓一遍：
//   · 正在交易（ndx 已并入指数批量；xau/xag/brent 24 小时）→ 每轮取；
//   · 一天只发布一次（中间价 09:15）
//     → 过了发布时刻且存量不是今天的，才重取。
// 2.6.0：上海金移出「一天只发一次」名单 —— 它日盘/夜盘连续交易，
// 15:30 之前一律沿用上一交易日收盘，卡片整天停在旧价（11-06 实测）。
// 现在：盘中每轮取东财实时；15:30 收盘后再取一次上金所官方收盘价覆盖。
// 3.14.0：1Y 国债从行情摘牌（改由宏观序列 cn1y 承载），名单里不再有 cgb_1y。
const DAILY_PUBLISH = { usdcny_mid: '09:15' };
const SGE_CLOSE_HM = '15:30';

/** 北京时间的 日期 / 时刻 / 星期（0=周日） */
function beijingNowParts(d = new Date()) {
  const t = new Date(d.getTime() + 8 * 3600 * 1000);
  return {
    date: `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`,
    hm: `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}`,
    wd: t.getUTCDay(),
  };
}

/**
 * 上海金是否该在本轮重取：
 *   盘中（日盘/夜盘）→ 每轮都取，卡片跟着实时价走；
 *   15:30 收盘后 → 只补一次官方收盘价（存量没写上「今天 15:30」就重试，幂等）；
 *   其余时间（凌晨/早上/周末）→ 不取，避免拿同一个收盘价反复刷 quotes.json。
 */
function dueSge(prevQ, now) {
  if (sgeInSession(now)) return true;
  if (now.wd === 0 || now.wd === 6) return false;
  if (now.hm < SGE_CLOSE_HM) return false;
  return String(prevQ?.updatedAt || '').slice(0, 16) !== `${now.date}T${SGE_CLOSE_HM}`;
}

export function dueInFastFetch(key, prevQ, now) {
  if (key === 'sge_au9999') return dueSge(prevQ, now);
  const publish = DAILY_PUBLISH[key];
  if (!publish) return true;                        // 交易中的品种：每轮都取
  if (now.wd === 0 || now.wd === 6) return false;   // 日频源周末不发布
  if (now.hm < publish) return false;               // 还没到发布时刻
  const d = String(prevQ?.updatedAt || '').slice(0, 10);
  return !d || d < now.date;                        // 存量不是今天的 → 重取
}

/**
 * 高频采集（collect.mjs 每 15 分钟调用）：只取「该取」的组合行情。
 * 没到的 key 不返回，由调用方保留 quotes.json 里的存量值。
 * @param {object[]} prevQuotes 上一份 quotes.json 的 quotes
 */
export async function fetchPortfolioQuotesFast(prevQuotes = []) {
  const now = beijingNowParts();
  const prev = new Map(prevQuotes.map((q) => [q.key, q]));
  const due = PORTFOLIO_QUOTES.filter(
    (s) => s.key !== 'ndx' && dueInFastFetch(s.key, prev.get(s.key), now)
  );
  const settled = await Promise.allSettled(
    due.map(async (s) => {
      const q = await s.run();
      const bad = validateQuote(q);
      if (bad) throw new Error(`${s.label}：${bad}`);
      return q;
    })
  );
  const quotes = [];
  const ok = [];
  const fail = {};
  settled.forEach((r, i) => {
    const s = due[i];
    if (r.status === 'fulfilled' && r.value) {
      const q = { ...r.value };
      // 官方日行情回退到上一交易日（note=carried）时，不能拿它盖掉更新鲜的盘中实时值：
      // 15:30 刚过、当天官方行还没发布的十几分钟里，上一交易日收盘会把实时价顶回去。
      const p0 = prev.get(s.key);
      if (q.note === 'carried' && p0 && String(p0.updatedAt || '') > String(q.updatedAt || '')) {
        return;
      }
      quotes.push(q);
      ok.push(s.key);
    } else {
      fail[s.key] = String(r.reason?.message || r.reason).slice(0, 200);
    }
  });
  return { quotes: quotes.map(markStale), ok, fail };
}

/**
 * §3.3 的估算回退：拿不到 SGE 实时行情时，用伦敦金涨跌幅 + 汇率调整估算上海金。
 * @returns {object|null} 无法估算时返回 null
 */
function estimateSgeAu9999(quotes, prevQuotes) {
  const ref = (prevQuotes || []).find((q) => q.key === 'sge_au9999');
  const xau = quotes.find((q) => q.key === 'xau');
  const fx = quotes.find((q) => q.key === 'usdcny_mid');
  if (!ref || !(ref.price > 0)) return null;
  if (!xau || xau.changePct === null || xau.changePct === undefined) return null;

  const fxFactor = fx && fx.price > 0 && fx.prevClose > 0 ? fx.price / fx.prevClose : 1;
  const price = Number((ref.price * (1 + xau.changePct / 100) * fxFactor).toFixed(4));
  return {
    key: 'sge_au9999',
    name: '上海金Au99.99',
    market: 'SGE',
    price,
    open: null,
    high: null,
    low: null,
    prevClose: ref.price,
    changePct: Number((((price - ref.price) / ref.price) * 100).toFixed(4)),
    updatedAt: isoCN(),
    note: 'estimated',
  };
}

// ============================================================================
// §4.2 宏观指标（data/macro/daily.json）
// ============================================================================
// 规格书 §8 把这一组放在「第二阶段（按月）」，但 §0 的说明又要求每天写入。
// 这里按「能取到就取，取不到就跳过该条」实现，不因单项缺失而整轮失败。

/** 两融余额（亿元）：东方财富「三市两融」优先；失败回退上交所+深交所。 */
async function fetchMarginEastmoney(day) {
  const j = await get(
    `${EM_DATACENTER}?reportName=RPT_MARGIN_DATASTATISTICS` +
      '&columns=TRADE_DATE,MARGIN_BALANCE,FIN_BALANCE' +
      '&sortColumns=TRADE_DATE&sortTypes=-1&pageNumber=1&pageSize=60&source=WEB&client=WEB',
    { json: true, headers: { Referer: 'https://data.eastmoney.com/' }, retries: 1 }
  );
  const rows = j?.result?.data || [];
  // 两融数据有滞后（10-30 当天可能只有 10-29 的行）：取「目标日或之前最近」的一行
  const row = day
    ? rows.find((r) => String(r?.TRADE_DATE || '').slice(0, 10) <= day)
    : rows[0];
  if (!row) throw new Error(`东方财富两融数据缺失${day ? `（${day}）` : ''}`);
  const v = num(row.MARGIN_BALANCE);
  if (v === null) throw new Error('东方财富两融余额缺失');
  return {
    key: 'margin',
    name: '两融余额',
    value: Number((v / 1e8).toFixed(2)),
    unit: '亿元',
    source: '东方财富（三市两融）',
    note: String(row.TRADE_DATE || '').slice(0, 10),
  };
}

/** 回退源：沪深两市融资余额合计（亿元）。day 省略时取最新交易日。 */
async function fetchMarginSSE(day) {
  // 上交所返回最近 N 个交易日（tradeDate 参数实测被忽略），按 opDate 挑目标日
  const sse = await get(
    'https://query.sse.com.cn/marketdata/tradedata/queryMargin.do' +
      '?isPagination=true&tradeDate=&pageHelp.pageSize=60&pageHelp.pageNo=1' +
      '&pageHelp.beginPage=1&pageHelp.cacheSize=1&pageHelp.endPage=1',
    { json: true, headers: { Referer: 'https://www.sse.com.cn/' }, retries: 1 }
  );
  const rows = sse?.pageHelp?.data || [];
  const want = day ? String(day).replace(/-/g, '') : '';
  const d0 = want ? rows.find((r) => String(r?.opDate || '') === want) : rows[0];
  if (!d0) throw new Error(`上交所两融数据缺失${day ? `（${day}）` : ''}`);
  const sseRzye = Number(d0?.rzye);
  if (!Number.isFinite(sseRzye)) throw new Error('上交所两融数据缺失');

  // 深交所：融资余额（亿元），接口需要显式日期，取上交所返回的交易日
  const opDate = String(d0?.opDate || '');
  const szDay = opDate.length === 8
    ? `${opDate.slice(0, 4)}-${opDate.slice(4, 6)}-${opDate.slice(6, 8)}`
    : ymd(new Date());
  const szse = await get(
    `https://www.szse.cn/api/report/ShowReport/data?SHOWTYPE=JSON&CATALOGID=1837_xxpl` +
      `&TABKEY=tab1&txtDate=${szDay}&random=0.3`,
    { json: true, headers: { Referer: 'https://www.szse.cn/market/stock/financing/index.html' }, retries: 1 }
  );
  const sd = Array.isArray(szse) ? szse[0]?.data?.[0] : null;
  const szseRzye = num(sd?.jrrzye);
  if (szseRzye === null) throw new Error('深交所两融数据缺失');

  return {
    key: 'margin',
    name: '两融余额',
    value: Number((sseRzye / 1e8 + szseRzye).toFixed(2)),
    unit: '亿元',
    source: '上交所+深交所',
  };
}

export async function fetchMargin(day) {
  try {
    return await fetchMarginEastmoney(day);
  } catch (e) {
    try {
      return await fetchMarginSSE(day);
    } catch (e2) {
      throw new Error(`两融失败：东财 ${e.message}；沪深 ${e2.message}`);
    }
  }
}

// 美债四档：东财「中美国债收益率」同一张表、相邻列，一次请求取回四档。
// 列义已用 2026-12-10 一天的数据与 FRED DGS2/DGS5/DGS10/DGS30 核对过（4.78/4.78/4.93/5.30 全等）：
//   EMG00001306 = 2Y、EMG00001308 = 5Y、EMG00001310 = 10Y、EMG00001312 = 30Y
// ⚠ 同一张表里 EMM00588704/166462/166466/166469 是**中国**国债的 2Y/5Y/10Y/30Y，
//   不要拿来当美债用（中债口径走 §3.5 的中债曲线）。
export const US_TENORS = [
  { key: 'us2y', field: 'EMG00001306', name: '2Y美债' },
  { key: 'us5y', field: 'EMG00001308', name: '5Y美债' },
  { key: 'us10y', field: 'EMG00001310', name: '10Y美债' },
  { key: 'us30y', field: 'EMG00001312', name: '30Y美债' },
];

/**
 * 东财「中美国债收益率」表的最近 60 行（按日期倒序）。
 * 进程内按目标日缓存：四档美债共用一次请求（避免 macroIndicators 一扩就多打 3 个请求）。
 */
let usTreasuryCache = null; // { day, at, promise }
function fetchUsTreasuryRows(day) {
  const target = day || ymd(new Date());
  const now = Date.now();
  if (usTreasuryCache && usTreasuryCache.day === target && now - usTreasuryCache.at < 5 * 60 * 1000) {
    return usTreasuryCache.promise;
  }
  const promise = (async () => {
    const j = await get(
      `${EM_DATACENTER}?reportName=RPTA_WEB_TREASURYYIELD` +
        `&columns=SOLAR_DATE,${US_TENORS.map((t) => t.field).join(',')}` +
        '&sortColumns=SOLAR_DATE&sortTypes=-1' +
        '&token=894050c76af8597a853f5b408b759f5d&pageNumber=1&pageSize=60&source=WEB&client=WEB',
      { json: true, headers: { Referer: 'https://data.eastmoney.com/' }, retries: 1 }
    );
    const rows = j?.result?.data || [];
    // 按日期倒序：第一个 <= 目标日的就是「目标日或之前最近的有效值」
    const row = rows.find((r) => String(r?.SOLAR_DATE || '').slice(0, 10) <= target);
    if (!row) throw new Error(`东方财富美债数据缺失（${target}）`);
    return row;
  })();
  usTreasuryCache = { day: target, at: now, promise };
  promise.catch(() => { if (usTreasuryCache && usTreasuryCache.promise === promise) usTreasuryCache = null; });
  return promise;
}

/** 单档美债（东财）：% */
async function fetchUsTenorEastmoney(t, day) {
  const row = await fetchUsTreasuryRows(day);
  const v = num(row[t.field]);
  // 休市日东财会发 null（偶尔是 0）：收益率不可能 ≤0，宁可整档失败也不写 0 进序列
  if (v === null || v <= 0) throw new Error(`东方财富 ${t.name} 缺失`);
  return {
    key: t.key,
    name: t.name,
    value: v,
    unit: '%',
    source: '东方财富（中美国债收益率）',
    note: String(row.SOLAR_DATE || '').slice(0, 10),
  };
}

/** 回退源：FRED DGS10。day 省略时取最近值；指定时取该日或之前最近的有效值。 */
async function fetchUs10yFRED(day) {
  const end = day || ymd(new Date());
  const endMs = Date.parse(end + 'T00:00:00Z');
  const start = new Date(endMs - 10 * 86400000).toISOString().slice(0, 10);
  const csv = await get(
    `https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS10&cosd=${start}&coed=${end}`,
    { headers: { Referer: 'https://fred.stlouisfed.org/' }, retries: 1 }
  );
  const lines = csv.trim().split(/\r?\n/);
  for (let i = lines.length - 1; i >= 1; i--) {
    const [date, v] = lines[i].split(',');
    const val = num(v);
    if (val !== null && val > 0 && date <= end) {
      return { key: 'us10y', name: '10Y美债', value: val, unit: '%', source: 'FRED', note: date };
    }
  }
  throw new Error('FRED DGS10 无有效值');
}

/** 2Y/5Y/30Y 美债：只有东财一个源（FRED 回退仅覆盖 10Y，保持既有口径） */
async function fetchUsTenor(t) {
  return fetchUsTenorEastmoney(t);
}

export async function fetchUs10y(day) {
  try {
    return await fetchUsTenorEastmoney(US_TENORS[2], day);
  } catch (e) {
    try {
      return await fetchUs10yFRED(day);
    } catch (e2) {
      throw new Error(`美债失败：东财 ${e.message}；FRED ${e2.message}`);
    }
  }
}

/** 单档中债国债（1Y/5Y/10Y/30Y）：整条曲线一次请求，4 档共用 */
async function fetchCgbTenor(t) {
  const c = await fetchCgbCurveLatest();
  const v = c[t.field];
  if (v === null || v <= 0) throw new Error(`中债曲线缺 ${t.label}（${c.srcDate}）`);
  return {
    key: t.key,
    name: t.name,
    value: v,
    unit: '%',
    source: '中债国债收益率曲线',
    note: c.srcDate,
  };
}

/** 社会融资规模增量（亿元）：人民银行「社会融资规模增量统计表」 */
async function fetchSocialFinancing() {
  // 索引页 → 找最新的「社会融资规模增量统计表」htm 附件
  const idx = await get(
    'https://www.pbc.gov.cn/diaochatongjisi/116219/116319/2026ntjsj/shrzgm/index.html',
    { headers: { Referer: 'https://www.pbc.gov.cn/' }, retries: 1 }
  );
  const m = idx.match(/href="(\/diaochatongjisi\/attachDir\/\d{4}\/\d{2}\/\d+\.htm)"[^>]*>\s*htm/);
  // 上面的正则可能匹配到「存量」表，需要确认标题
  let href = null;
  for (const mm of idx.matchAll(/href="(\/diaochatongjisi\/attachDir\/\d{4}\/\d{2}\/\d+\.htm)"[^>]*>\s*htm/g)) {
    const around = idx.slice(Math.max(0, mm.index - 400), mm.index);
    if (around.includes('增量统计表')) { href = mm[1]; break; }
    if (!href) href = mm[1];
  }
  if (!href) throw new Error('人民银行：未找到社会融资规模增量表链接');
  const html = await get('https://www.pbc.gov.cn' + href, {
    headers: { Referer: 'https://www.pbc.gov.cn/' }, gbk: true, retries: 1,
  });
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((mm) =>
    [...mm[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => stripTags(c[1]))
  );
  // 数据行首列形如 "2026.09"，第二列是当月社融增量（亿元）
  let best = null;
  for (const r of rows) {
    const mm = String(r[0] || '').match(/^(\d{4})\.(\d{2})$/);
    if (!mm) continue;
    const v = num(r[1]);
    if (v === null) continue;
    const ym = `${mm[1]}-${mm[2]}`;
    if (!best || ym > best.ym) best = { ym, v };
  }
  if (!best) throw new Error('人民银行：未解析到社融增量数值');
  return { key: 'social_financing', name: '社融增量', value: best.v, unit: '亿元', source: '人民银行', note: best.ym };
}

/** CPI 同比（%）：东方财富宏观数据 */
async function fetchCpi() {
  const j = await get(
    'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_CPI' +
      '&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1&source=WEB&client=WEB',
    { json: true, headers: { Referer: 'https://data.eastmoney.com/' }, retries: 1 }
  );
  const rec = j?.result?.data?.[0];
  const v = num(rec?.NATIONAL_SAME);
  if (v === null) throw new Error('CPI 同比缺失');
  return { key: 'cpi', name: 'CPI同比', value: v, unit: '%', source: '国家统计局', note: rec?.TIME || '' };
}

/** 制造业 PMI：东方财富宏观数据 */
async function fetchPmi() {
  const j = await get(
    'https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPT_ECONOMY_PMI' +
      '&columns=ALL&pageNumber=1&pageSize=1&sortColumns=REPORT_DATE&sortTypes=-1&source=WEB&client=WEB',
    { json: true, headers: { Referer: 'https://data.eastmoney.com/' }, retries: 1 }
  );
  const rec = j?.result?.data?.[0];
  const v = num(rec?.MAKE_INDEX);
  if (v === null) throw new Error('制造业 PMI 缺失');
  return { key: 'pmi', name: '制造业PMI', value: v, unit: '', source: '国家统计局', note: rec?.TIME || '' };
}

// ============================================================================
// 3.15.0：8 个中美关键月度指标
// 可行性/口径：docs/macro-key-indicators-feasibility.md
//   · 中国 PPI、美国 CPI/ISM/非农/失业率：东财（美国 4 项共用一次请求）
//   · 中国城镇调查失业率：统计局新版 esData
//   · 美国 PPI 同比：FRED PPIFID（东财没有 headline PPI 同比）
//   · ADP：官网 ner_production.json → line_national.json → line_national.csv
// 所有月度项的空值（null / ""）一律跳过，不写 0，也不拿 PRE_VALUE 补。
// ============================================================================

const round = (v, d) => Number(Number(v).toFixed(d));

/** 东财美国月度指标：同一次请求返回 4 个 INDICATOR_ID，按 key 拆分。 */
export const US_MONTHLY_INDICATORS = [
  {
    key: 'us_cpi', id: 'EMG00000733', name: '美国CPI同比',
    unit: '%', scale: 1, decimals: 1, source: '美国劳工部（东方财富）',
  },
  {
    key: 'us_ism', id: 'EMG00002790', name: '美国ISM制造业PMI',
    unit: '', scale: 1, decimals: 1, source: 'ISM（东方财富）',
  },
  {
    // ⚠ 东财 VALUE 是「千人」：-6 表示 -6 千人 = -0.6 万，不是 -6 万。
    key: 'us_nfp', id: 'EMG00152118', name: '美国新增非农',
    unit: '万', scale: 0.1, decimals: 1, source: '美国劳工部（东方财富）',
  },
  {
    key: 'us_unemployment', id: 'EMG00001039', name: '美国失业率',
    unit: '%', scale: 1, decimals: 1, source: '美国劳工部（东方财富）',
  },
];

/** 东财美国月度表 → 单指标 [{t:'YYYY-MM', v}]（跳过 null，NFP 千人→万） */
export function parseUsMonthlyRows(rows, key) {
  const def = US_MONTHLY_INDICATORS.find((d) => d.key === key);
  if (!def) return [];
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (String(r?.INDICATOR_ID || '') !== def.id) continue;
    const t = monthKey(String(r?.REPORT_DATE || '').slice(0, 7));
    const v = num(r?.VALUE);
    if (!t || v === null) continue;
    out.push({ t, v: round(v * def.scale, def.decimals) });
  }
  return upsertSeries([], out);
}

/**
 * FRED graph API 的 observations：[ms, value] 对（可能是 observations[0] 包一层）。
 * 时间戳统一按 UTC 取月份；月度序列的时区偏移不会跨月。
 */
export function parseFredGraphJson(json) {
  const raw = json && json.observations;
  if (!Array.isArray(raw) || !raw.length) return [];
  const rows = Array.isArray(raw[0]) && Array.isArray(raw[0][0]) ? raw[0] : raw;
  const out = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const ms = Number(row[0]);
    const v = num(row[1]);
    if (!Number.isFinite(ms) || v === null) continue;
    const t = new Date(ms).toISOString().slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(t)) out.push({ t, v });
  }
  return upsertSeries([], out);
}

/** 简单 CSV 行拆分：支持带引号的逗号（ADP 的 133,028,000 可能带引号） */
function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < String(line).length; i++) {
    const c = String(line)[i];
    if (c === '"') {
      if (quoted && String(line)[i + 1] === '"') { cur += '"'; i++; }
      else quoted = !quoted;
    } else if (c === ',' && !quoted) {
      out.push(cur);
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out;
}

/** FRED CSV（observation_date,PPIFID）→ 指数 [{t,v}]；'.' 等空值跳过 */
export function parseFredCsv(csv) {
  const lines = String(csv || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const head = splitCsvLine(lines[0]).map((s) => s.trim().toLowerCase());
  let dateIdx = head.findIndex((h) => h === 'date' || h === 'observation_date');
  let valIdx = head.findIndex((h) => h === 'ppifid');
  if (dateIdx < 0) dateIdx = 0;
  if (valIdx < 0) valIdx = head.length > 1 ? 1 : -1;
  if (valIdx < 0) return [];
  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const t = monthKey(cols[dateIdx]);
    const v = num(cols[valIdx]);
    if (t && v !== null) out.push({ t, v });
  }
  return upsertSeries([], out);
}

function shiftMonth(t, delta) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(t));
  if (!m) return '';
  const total = Number(m[1]) * 12 + (Number(m[2]) - 1) + delta;
  const mo = ((total % 12) + 12) % 12;
  return `${Math.floor(total / 12)}-${String(mo + 1).padStart(2, '0')}`;
}

/** 指数序列 → 同比（%）；上年同月缺失的月份直接跳过，不插值 */
export function fredYoYPoints(points, decimals = 2) {
  const list = Array.isArray(points) ? points : [];
  const map = new Map();
  for (const p of list) if (p && p.t) map.set(p.t, Number(p.v));
  const out = [];
  for (const p of list) {
    const prev = map.get(shiftMonth(p.t, -12));
    const v = Number(p.v);
    if (!(prev > 0) || !(v > 0)) continue;
    out.push({ t: p.t, v: round((v / prev - 1) * 100, decimals) });
  }
  return out.sort((a, b) => a.t.localeCompare(b.t));
}

/** ADP line_national.csv（date,Private Employment）→ 就业水平 [{t,v}] */
export function parseAdpCsv(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const head = splitCsvLine(lines[0]).map((s) => s.trim());
  let dateIdx = head.findIndex((h) => /^date$/i.test(h));
  let valIdx = head.findIndex((h) => /private employment/i.test(h));
  if (dateIdx < 0) dateIdx = 0;
  if (valIdx < 0) valIdx = head.length > 1 ? 1 : -1;
  if (valIdx < 0) return [];
  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLine(lines[i]);
    const t = monthKey(cols[dateIdx]);
    const v = num(cols[valIdx]);
    if (t && v !== null) out.push({ t, v });
  }
  return upsertSeries([], out);
}

/** 就业水平 → 月增（万人）。只算连续月份，避免缺月时把两个月增量写成一个月。 */
export function adpMonthlyChanges(levels, decimals = 1) {
  const bars = upsertSeries([], Array.isArray(levels) ? levels : []);
  const out = [];
  for (let i = 1; i < bars.length; i++) {
    if (shiftMonth(bars[i - 1].t, 1) !== bars[i].t) continue;
    out.push({ t: bars[i].t, v: round((bars[i].v - bars[i - 1].v) / 10000, decimals) });
  }
  return out;
}

/** NBS esData（全国城镇调查失业率）→ [{t,v}]；未来月 value="" 跳过 */
export function parseNbsUnemployment(json) {
  const rows = Array.isArray(json?.data) ? json.data : [];
  const out = [];
  for (const r of rows) {
    const t = monthKey(String(r?.code || '').slice(0, 6)) || monthKey(r?.name);
    const values = Array.isArray(r?.values) ? r.values : [];
    let v = null;
    for (const x of values) {
      const n = num(x?.value);
      if (n !== null) { v = n; break; }
    }
    if (!t || v === null) continue;
    out.push({ t, v: round(v, 1) });
  }
  return upsertSeries([], out);
}

/** 东财美国 4 指标：一次请求分页拉全量，进程内缓存 5 分钟 */
let usMonthlyCache = null;
async function fetchUsMonthlyRowsAll() {
  const filter = `(INDICATOR_ID in (${US_MONTHLY_INDICATORS.map((d) => `"${d.id}"`).join(',')}))`;
  const rows = [];
  let pages = 1;
  for (let page = 1; page <= pages; page++) {
    const qs = new URLSearchParams({
      reportName: 'RPT_ECONOMICVALUE_USANEW',
      columns: 'INDICATOR_ID,REPORT_DATE,PUBLISH_DATE,VALUE,PRE_VALUE',
      filter,
      pageNumber: String(page),
      pageSize: '500',
      sortColumns: 'REPORT_DATE',
      sortTypes: '-1',
      source: 'WEB',
      client: 'WEB',
    });
    const j = await get(`${EM_DATA_WEB}?${qs}`, {
      json: true, headers: { Referer: 'https://data.eastmoney.com/' }, retries: 1,
    });
    if (!j?.result) throw new Error(`东方财富美国指标第 ${page} 页失败：${j?.message || '无 result'}`);
    pages = Number(j.result.pages) || 1;
    rows.push(...(j.result.data || []));
  }
  return rows;
}

/** 东财美国 4 指标全量历史：{ [key]: [{t,v}] } */
export async function fetchUsMacroHistory() {
  const now = Date.now();
  if (usMonthlyCache && now - usMonthlyCache.at < 5 * 60 * 1000) return usMonthlyCache.promise;
  const promise = (async () => {
    const rows = await fetchUsMonthlyRowsAll();
    const out = {};
    for (const def of US_MONTHLY_INDICATORS) out[def.key] = parseUsMonthlyRows(rows, def.key);
    if (!Object.values(out).some((p) => p.length)) throw new Error('东方财富美国指标无有效值');
    return out;
  })();
  usMonthlyCache = { at: now, promise };
  promise.catch(() => { if (usMonthlyCache && usMonthlyCache.promise === promise) usMonthlyCache = null; });
  return promise;
}

async function fetchUsMonthlyByKey(key) {
  const def = US_MONTHLY_INDICATORS.find((d) => d.key === key);
  if (!def) throw new Error(`未知美国指标 ${key}`);
  const hist = await fetchUsMacroHistory();
  const bars = hist[key] || [];
  const last = bars[bars.length - 1];
  if (!last) throw new Error(`${def.name} 无有效值`);
  return {
    key: def.key, name: def.name, value: last.v, unit: def.unit,
    source: def.source, note: last.t,
  };
}

/** 中国 PPI 同比（%）：东财 RPT_ECONOMY_PPI 的 BASE_SAME（不是 BASE 指数） */
async function fetchCnPpi() {
  const j = await get(
    `${EM_DATA_WEB}?reportName=RPT_ECONOMY_PPI&columns=REPORT_DATE,TIME,BASE_SAME` +
      '&pageNumber=1&pageSize=6&sortColumns=REPORT_DATE&sortTypes=-1&source=WEB&client=WEB',
    { json: true, headers: { Referer: 'https://data.eastmoney.com/' }, retries: 1 }
  );
  for (const rec of j?.result?.data || []) {
    const v = num(rec?.BASE_SAME);
    if (v === null) continue;
    return {
      key: 'cn_ppi', name: '中国PPI同比', value: v, unit: '%',
      source: '国家统计局（东方财富）',
      note: monthKey(rec?.TIME) || String(rec?.REPORT_DATE || '').slice(0, 7),
    };
  }
  throw new Error('中国 PPI 同比缺失');
}

// 统计局新版接口（旧 easyquery 在本机 403 WAF，见可行性文档 §3.2）
const NBS_ESDATA = 'https://data.stats.gov.cn/dg/website/publicrelease/web/external/stream/esData';
const NBS_UNEMPLOYMENT_ID = '3888eac6062945a79c8a27e5f13d4953';

/** 北京时间当前月份 → YYYYMM；monthsAgo=0 为本月 */
function bjYm(monthsAgo = 0) {
  const t = new Date(Date.now() + 8 * 3600 * 1000);
  const total = t.getUTCFullYear() * 12 + t.getUTCMonth() - monthsAgo;
  return `${Math.floor(total / 12)}${String((((total % 12) + 12) % 12) + 1).padStart(2, '0')}`;
}

/**
 * 全国城镇调查失业率：只取「全国」1 个 indicatorId。
 * @param {{from?:string, months?:number}} [opts] from='2018-01' 用于回补；日常用 months=24
 */
export async function fetchCnUnemploymentPoints({ from, months = 24 } = {}) {
  const to = bjYm(0);
  const start = from
    ? String(from).replace(/[^0-9]/g, '').slice(0, 6)
    : bjYm(Math.max(0, months - 1));
  const body = JSON.stringify({
    cid: 'ee3b7046b390415b9b7745e3d16f6052',
    indicatorIds: [NBS_UNEMPLOYMENT_ID],
    daCatalogId: '',
    das: [{ text: '全国', value: '000000000000' }],
    dts: [`${start}MM-${to}MM`],
    showType: '1',
    rootId: 'fc982599aa684be7969d7b90b1bd0e84',
  });
  const j = await get(NBS_ESDATA, {
    method: 'POST',
    body,
    json: true,
    headers: {
      'Content-Type': 'application/json;charset=UTF-8',
      Origin: 'https://data.stats.gov.cn',
      Referer: 'https://data.stats.gov.cn/dg/website/page.html#/pc/national/monthData',
    },
    retries: 1,
  });
  const points = parseNbsUnemployment(j);
  if (!points.length) throw new Error('NBS 城镇调查失业率无有效值');
  return points;
}

async function fetchCnUnemployment() {
  const points = await fetchCnUnemploymentPoints({ months: 24 });
  const last = points[points.length - 1];
  return {
    key: 'cn_unemployment', name: '城镇调查失业率', value: last.v, unit: '%',
    source: '国家统计局', note: last.t,
  };
}

// FRED PPIFID：final demand，非季调，指数（基期 2009-11=100）；同比自己算。
// 本机 Node/curl 直连 FRED 曾超时，webfetch 可达；Actions 出口未复测。
// 主路径用 graph API（JSON），失败再退回 CSV —— 两条路都走同一个 fredYoYPoints。
const FRED_PPIFID_API = 'https://fred.stlouisfed.org/graph/api/series/?obs=true&id=PPIFID';
const FRED_PPIFID_CSV = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id=PPIFID';

export async function fetchUsPpiHistory() {
  let points = [];
  let apiErr = null;
  try {
    const j = await get(FRED_PPIFID_API, {
      json: true,
      headers: { Referer: 'https://fred.stlouisfed.org/series/PPIFID' },
      timeout: 12000,
    });
    points = parseFredGraphJson(j);
  } catch (e) {
    apiErr = e;
  }
  if (!points.length) {
    try {
      const csv = await get(FRED_PPIFID_CSV, {
        headers: { Referer: 'https://fred.stlouisfed.org/series/PPIFID' },
        timeout: 12000,
      });
      points = parseFredCsv(csv);
    } catch (e) {
      throw new Error(`FRED PPIFID 失败：API ${apiErr?.message || '无数据'}；CSV ${e.message}`);
    }
  }
  const yoy = fredYoYPoints(points, 2);
  if (!yoy.length) throw new Error('FRED PPIFID 无可计算同比的月份');
  return yoy;
}

async function fetchUsPpi() {
  const points = await fetchUsPpiHistory();
  const last = points[points.length - 1];
  return {
    key: 'us_ppi', name: '美国PPI同比', value: last.v, unit: '%',
    source: 'FRED（PPIFID）', note: last.t,
  };
}

// ADP：官网入口 → 当前全国序列的图表 JSON → data.csvURL → line_national.csv。
// 兼容 chartSubsections 没有 csvURL 的现状（2026-12-16 实测）；ZIP 不作为主路径。
const ADP_PRODUCTION = 'https://adpemploymentreport.com/ner_production.json';

export async function fetchUsAdpHistory() {
  const meta = await get(ADP_PRODUCTION, { json: true, retries: 1 });
  const subs = [];
  for (const sec of Array.isArray(meta?.chartSections) ? meta.chartSections : []) {
    for (const sub of Array.isArray(sec?.chartSubsections) ? sec.chartSubsections : []) subs.push(sub);
  }
  const national = subs.find(
    (s) => /national/i.test(`${s?.tab_title || ''} ${s?.title || ''}`)
  ) || subs[0] || null;

  let csvUrl = '';
  if (national?.jsonFile) {
    try {
      const chart = await get(national.jsonFile, { json: true, retries: 1 });
      csvUrl = chart?.data?.csvURL || chart?.data?.csvUrl || '';
    } catch { /* 继续走下面的 fallback */ }
  }
  if (!csvUrl && meta?.reportDownloadLink) {
    try { csvUrl = new URL('line_national.csv', meta.reportDownloadLink).href; } catch { /* ignore */ }
  }
  if (!csvUrl && national?.downloadLink) {
    try { csvUrl = new URL('line_national.csv', national.downloadLink).href; } catch { /* ignore */ }
  }
  if (!csvUrl) throw new Error('ADP：未找到 line_national.csv 地址');

  const absolute = new URL(csvUrl, national?.jsonFile || 'https://adpemploymentreport.com/').href;
  const csv = await get(absolute, { retries: 1 });
  const levels = parseAdpCsv(csv);
  const changes = adpMonthlyChanges(levels, 1);
  if (!changes.length) throw new Error('ADP：CSV 无可计算月度差分的行');
  return changes;
}

async function fetchUsAdp() {
  const points = await fetchUsAdpHistory();
  const last = points[points.length - 1];
  return {
    key: 'us_adp', name: '美国ADP就业', value: last.v, unit: '万',
    source: 'ADP National Employment Report', note: last.t,
  };
}

// WSCN 财经日历：一致预期 / 实际 / 前值 / 修正的事件源（免费、无 key；非官方接口）。
// 只做美国 6 项，ticker 映射与解析/质量门在 src/macro-events.mjs。
// 窗口限制：一次最多约 8 天（2026-12-17 实测 7/8 天可用，整年返回“只能筛选一周内的财经日历数据”）。
const WSCN_CALENDAR = 'https://api-one-wscn.awtmt.com/apiv1/finance/macrodatas';

function wscnMidnightSec(day) {
  const s = String(day || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`WSCN 日期非法：${day}`);
  const ms = Date.parse(`${s}T00:00:00+08:00`);
  if (!Number.isFinite(ms)) throw new Error(`WSCN 日期非法：${day}`);
  return Math.floor(ms / 1000);
}

/**
 * 拉取 WSCN 宏观日历原始 items（fromDay ~ toDay 含首尾，北京时间日期，最多 8 天）。
 * 失败抛错；调用方决定是否继续（事件同步失败不能影响现有宏观采集）。
 */
export async function fetchWscnCalendarWindow(fromDay, toDay) {
  const start = wscnMidnightSec(fromDay);
  const end = wscnMidnightSec(toDay) + 86400;
  const days = Math.round((end - start) / 86400);
  if (!(days >= 1) || days > 8) throw new Error(`WSCN 窗口天数非法：${days}`);
  const j = await get(`${WSCN_CALENDAR}?start=${start}&end=${end}`, {
    json: true,
    headers: { Referer: 'https://wallstreetcn.com/calendar' },
    retries: 1,
    timeout: 15000,
  });
  if (!j || j.code !== 20000) {
    throw new Error(`WSCN 日历失败：${(j && j.message) || '无有效响应'}`);
  }
  return Array.isArray(j.data && j.data.items) ? j.data.items : [];
}

/**
 * P1 晚间补采：美国 4 项 + PPI + ADP。单源失败只跳过该条。
 * 返回 fail 供脚本打日志（权重：宁可漏一项，也不因为一项失败放弃整轮）。
 */
export async function fetchLateMonthlyItems() {
  const tasks = [
    ...US_MONTHLY_INDICATORS.map((d) => ({ key: d.key, run: () => fetchUsMonthlyByKey(d.key) })),
    { key: 'us_ppi', run: fetchUsPpi },
    { key: 'us_adp', run: fetchUsAdp },
  ];
  const settled = await Promise.allSettled(tasks.map((t) => t.run()));
  const items = [];
  const fail = {};
  settled.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value) items.push(r.value);
    else fail[tasks[i].key] = String(r.reason?.message || r.reason).slice(0, 200);
  });
  return { items, fail };
}

export const MACRO_INDICATORS = [
  ...CGB_TENORS.map((t) => ({ key: t.key, label: t.name, run: () => fetchCgbTenor(t) })),
  ...US_TENORS.map((t) =>
    t.key === 'us10y'
      ? { key: t.key, label: t.name, run: fetchUs10y }
      : { key: t.key, label: t.name, run: () => fetchUsTenor(t) }
  ),
  { key: 'margin', label: '两融余额', run: fetchMargin },
  { key: 'social_financing', label: '社融增量', run: fetchSocialFinancing, freq: 'M' },
  { key: 'cpi', label: 'CPI同比', run: fetchCpi, freq: 'M' },
  { key: 'pmi', label: '制造业PMI', run: fetchPmi, freq: 'M' },
  { key: 'cn_ppi', label: '中国PPI同比', run: fetchCnPpi, freq: 'M' },
  { key: 'cn_unemployment', label: '城镇调查失业率', run: fetchCnUnemployment, freq: 'M' },
  { key: 'us_cpi', label: '美国CPI同比', run: () => fetchUsMonthlyByKey('us_cpi'), freq: 'M' },
  { key: 'us_ppi', label: '美国PPI同比', run: fetchUsPpi, freq: 'M' },
  { key: 'us_ism', label: '美国ISM制造业PMI', run: () => fetchUsMonthlyByKey('us_ism'), freq: 'M' },
  { key: 'us_nfp', label: '美国新增非农', run: () => fetchUsMonthlyByKey('us_nfp'), freq: 'M' },
  { key: 'us_unemployment', label: '美国失业率', run: () => fetchUsMonthlyByKey('us_unemployment'), freq: 'M' },
  { key: 'us_adp', label: '美国ADP就业', run: fetchUsAdp, freq: 'M' },
];

/**
 * 只取「日频」指标的最新可用值（收益率 4+4 档 + 两融）。
 * 用于 daily.json 最新一条的补新（scripts/backfill-macro.mjs 的 toppedUp 段）：
 * 月频项按所属期发布，不参与「今天要比昨天新」的判断，别跟着一起打请求。
 * @returns {Promise<object[]>} 成功取到的 items（失败的静默丢弃）
 */
export async function fetchDailyMacroItems() {
  const settled = await Promise.allSettled(
    MACRO_INDICATORS.filter((s) => s.freq !== 'M').map(async (s) => s.run())
  );
  return settled.filter((r) => r.status === 'fulfilled' && r.value).map((r) => r.value);
}

/**
 * 采集 20 个宏观指标（单条失败只跳过该条；月频由日常 17:13 或晚间补采触发）。
 * 收益率四档各自成条，但底层共用一次请求：中债曲线 1 次、东财美债表 1 次。
 * @returns {Promise<{items: object[], ok: string[], fail: object}>}
 */
export async function fetchMacroIndicators() {
  const settled = await Promise.allSettled(MACRO_INDICATORS.map(async (s) => s.run()));
  const items = [];
  const ok = [];
  const fail = {};
  settled.forEach((r, i) => {
    const s = MACRO_INDICATORS[i];
    if (r.status === 'fulfilled' && r.value) {
      items.push(r.value);
      ok.push(s.key);
    } else {
      fail[s.key] = String(r.reason?.message || r.reason).slice(0, 200);
    }
  });
  return { items, ok, fail };
}
