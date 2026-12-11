// src/sources.mjs
// 全球宏观资讯 · 数据源适配器
// 每个适配器返回统一 schema 的条目数组；单个源失败不影响整体采集。

import https from 'node:https';
import { ETFS, etfTxCode } from './etf.mjs';
import { fetchBatchQuotes } from './quotes.mjs';
import { emGetJSON, KLINE_HOSTS } from './em.mjs';
import { nasdaqKline } from './nasdaq.mjs';
import { titleFromText } from './news-title.mjs';
import { pbcTimeFromUrl } from './pbc-time.mjs';
import { describeSourceError } from './source-error.mjs';
import { canonicalBars } from './kline-guard.mjs';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/122.0 Safari/537.36';

const TIMEOUT_MS = 15000;

/**
 * 带超时的请求；可选重试（GitHub 美国节点访问国内接口偶发超时）。
 *
 * `range`（如 `0-393215`）用于限长读取：服务端支持时返回 206 + 被截断的正文，
 * 由调用方丢弃最后一条不完整的记录；服务端忽略 Range 时退回 200 全文，行为不变。
 * 返回 status 是为了让调用方区分「真被截断」与「Range 被忽略」，不能靠正文长度猜。
 */
async function requestText(url, { json = false, headers = {}, timeout = TIMEOUT_MS, retries = 0, range } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': UA,
          Accept: json ? 'application/json' : '*/*',
          ...(range ? { Range: `bytes=${range}` } : {}),
          ...headers,
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = json ? await res.json() : await res.text();
      return { body, status: res.status };
    } catch (err) {
      lastErr = err;
      if (attempt < retries) await new Promise((r) => setTimeout(r, 800));
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}

async function get(url, opts = {}) {
  return (await requestText(url, opts)).body;
}

/**
 * Range 截断后的正文清理：只保留到最后一条**完整** `<item>` / `<entry>` 为止。
 *
 * 为什么必须显式做：`parseFeed` 的 `/<item[\s>][\s\S]*?<\/item>/` 虽然天然匹配不到
 * 缺 `</item>` 的残条，但那是正则的副作用；一旦将来解析方式变化，半条记录就会被
 * 当成真条目写进归档（标题/时间都在、正文缺一半）。这里按闭合标签切断，语义明确。
 */
function dropTrailingPartialItem(xml) {
  const closes = [...String(xml).matchAll(/<\/(item|entry)>/gi)];
  if (!closes.length) return '';
  const last = closes[closes.length - 1];
  return xml.slice(0, last.index + last[0].length);
}

// ---------- 工具 ----------

function stripTags(s = '') {
  return String(s)
    // 必须先取出 CDATA 内容：`<![CDATA[文字]]>` 会被下面的标签正则整段吞掉，
    // 导致国家统计局等使用 CDATA 的源标题变空、被静默丢弃。
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function stableId(...parts) {
  const s = parts.join('|');
  let h1 = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h1 ^= s.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  return h1.toString(36);
}

function isoFromUnix(sec) {
  return new Date((sec + 8 * 3600) * 1000).toISOString().replace('Z', '+08:00');
}

// ---------- RSS 时间解析（2.4.8） ----------
//
// 事故：国家统计局 RSS 的 pubDate 是「2026-11-04 09:30:00」——北京时间、不带时区。
// Node 会按**进程本地时区**解析：本机（Asia/Shanghai）得到 01:30Z（正确），
// GitHub Actions（UTC）得到 09:30Z，前端再 +8 ⇒ 显示 17:30。
// 因此无时区字符串必须按**来源时区**显式换算，不能依赖 runner 的 TZ。
const DEFAULT_FEED_TZ = 'Asia/Shanghai';

function tzOffsetMs(ms, tz) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const o = {};
  fmt.formatToParts(new Date(ms)).forEach((p) => { o[p.type] = p.value; });
  const hh = Number(o.hour) % 24;
  return Date.UTC(Number(o.year), Number(o.month) - 1, Number(o.day),
    hh, Number(o.minute), Number(o.second)) - Number(ms);
}

/** 时区本地时间 → UTC 毫秒（两遍修正 DST） */
function zonedToUtc(y, mo, d, h, mi, s, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const t = guess - tzOffsetMs(guess, tz);
  return guess - tzOffsetMs(t, tz);
}

/**
 * 解析 RSS 日期。
 * - 带时区（Z / ±HH:MM / ±HHMM / GMT / UTC）→ 直接按该时区；
 * - 不带时区（如国家统计局 `2026-11-04 09:30:00`）→ 按 `tz`（默认 Asia/Shanghai）解释。
 * @returns {number|null} UTC 毫秒
 */
export function parseFeedDate(value, tz = DEFAULT_FEED_TZ) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return null;
  if (/(?:Z|[+-]\d{2}:?\d{2}|\bGMT\b|\bUTC\b)\s*$/i.test(s)) {
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : null;
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/.exec(s);
  if (m) {
    return zonedToUtc(+m[1], +m[2], +m[3], +m[4], +m[5], +(m[6] || 0), tz);
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

// 正文/摘要统一截断，避免单条过长撑大 data 文件
const clip = (s, n) => {
  const t = String(s == null ? '' : s).trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
};

// 摘要：**优先在句末断开**，避免「…有数百名客户的个人信息遭到泄露…」这种半句话。
// 长度从 140 放宽到 220 —— 列表里能多看一句，读者的正文另走归档全文。
const SUMMARY_LEN = 220;
function summarize(s, n = SUMMARY_LEN) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const head = t.slice(0, n);
  // 只在窗口后半段找句末标点：太靠前的句子会截掉太多内容
  const min = Math.floor(n * 0.45);
  for (let i = head.length - 1; i >= min; i--) {
    if ('。！？；!?;'.includes(head[i])) return head.slice(0, i + 1) + '…';
  }
  return head + '…';
}

// 补全相对 URL。华尔街见闻的 uri 字段本身就是完整 URL，
// 之前无条件再拼一次域名，产生了 https://wallstreetcn.comhttps://... 的坏链接。
function absUrl(u, base) {
  if (!u) return base || '';
  if (/^https?:\/\//i.test(u)) return u;
  try { return new URL(u, base).href; } catch { return u; }
}

// "2026-10-05 00:18:50"（北京时间）→ 秒级时间戳
function tsFromCN(s) {
  const t = Date.parse(String(s).replace(' ', 'T') + '+08:00');
  return Number.isFinite(t) ? Math.floor(t / 1000) : 0;
}

// 极简 RSS/Atom 解析：抽取 item/entry 块里的 title / link / date / description
function parseFeed(xml) {
  const blocks = [
    ...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi),
    ...xml.matchAll(/<entry[\s>][\s\S]*?<\/entry>/gi),
  ];
  return blocks.map((b) => {
    const x = b[0];
    const pick = (tag) => {
      const m = x.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
      return m ? stripTags(m[1]) : '';
    };
    let link = pick('link');
    if (!link) {
      const m = x.match(/<link[^>]*href="([^"]+)"/i);
      link = m ? m[1] : '';
    }
    return {
      title: pick('title'),
      link,
      date: pick('pubDate') || pick('updated') || pick('published') || pick('dc:date'),
      description: pick('description') || pick('summary') || pick('content'),
    };
  });
}

const pick = (obj, keys, fallback = '') => {
  for (const k of keys) {
    const v = obj?.[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return fallback;
};

// ---------- 适配器 ----------

// 华尔街见闻 · 全球财经快讯（已实测 5 个频道全部可用）
//
// 2026-11-24：入口域名 api-one.wallstcn.com 在公网 DNS 上已无记录
//   （本机与 8.8.8.8 均返回 Non-existent domain，云端 runner 记 ENOTFOUND，
//   自 11-24 13:38 起整源归零）。同一 API 路径在 api-one-wscn.awtmt.com 上
//   仍返回 200 且字段一致（id/title/content_text/display_time/uri），改用该域名。
const WSCN_API_BASE = 'https://api-one-wscn.awtmt.com';
const WALLSTREET_CHANNELS = [
  ['global-channel', '全球'],
  ['forex-channel', '外汇'],
  ['commodity-channel', '大宗'],
  ['us-stock-channel', '美股'],
  ['a-stock-channel', 'A股'],
];

async function wallstreetcn() {
  const out = [];
  for (const [ch, label] of WALLSTREET_CHANNELS) {
    // retries：该源历史上多次因单轮 CONNECT_TIMEOUT 整源归零（一次失败会中断
    //   整个频道循环），给 1 次重试即可覆盖瞬时抖动，又不拉长整轮采集。
    const j = await get(
      `${WSCN_API_BASE}/apiv1/content/lives?channel=${ch}&limit=50`,
      { json: true, retries: 1 }
    );
    for (const it of j?.data?.items || []) {
      const text = stripTags(pick(it, ['content_text', 'content', 'body']));
      const rawTitle = stripTags(pick(it, ['title']));
      if (!rawTitle && !text) continue;
      const ts = Number(pick(it, ['display_time'], 0));
      const uri = pick(it, ['uri', 'url'], '');
      out.push({
        id: stableId('wscn', String(it.id ?? ts), rawTitle || text.slice(0, 30)),
        ts,
        time: ts ? isoFromUnix(ts) : new Date().toISOString(),
        source: '华尔街见闻',
        channel: label,
        // 快讯多数无独立标题：用正文第一整句当标题（完整保留，不硬截 40 字）
        title: rawTitle || titleFromText(text),
        summary: rawTitle ? summarize(text) : '',
        content: clip(text, 4000),
        url: absUrl(uri, 'https://wallstreetcn.com/livenews/global'),
        kind: 'news',
      });
    }
  }
  return out;
}

// 东方财富 · 财经新闻（国内）
async function eastmoneyNews() {
  const j = await get(
    'https://np-listapi.eastmoney.com/comm/web/getNewsByColumns' +
      '?client=web&biz=web_news_col&column=350&order=1&needInteractData=0' +
      '&page_index=1&page_size=50&req_trace=1',
    { json: true, headers: { Referer: 'https://finance.eastmoney.com/' } }
  );
  return (j?.data?.list || [])
    .map((it) => {
      const ts = tsFromCN(it.showTime);
      return {
        id: stableId('emnews', String(it.code), it.title),
        ts,
        time: ts ? isoFromUnix(ts) : new Date().toISOString(),
        source: '东方财富',
        channel: '国内财经',
        title: stripTags(it.title),
        summary: summarize(stripTags(it.summary)),
        content: clip(stripTags(it.summary), 4000),
        url: absUrl(it.url || it.uniqueUrl, 'https://finance.eastmoney.com/'),
        kind: 'news',
      };
    })
    .filter((x) => x.title && x.url);
}

// 新浪财经 · 财经滚动（国内）
async function sinaFinance() {
  const j = await get(
    'https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2516&k=&num=50&page=1',
    { json: true, headers: { Referer: 'https://finance.sina.com.cn/' } }
  );
  return (j?.result?.data || [])
    .map((it) => {
      const ts = Number(it.ctime) || 0;
      return {
        id: stableId('sina', String(it.docid || it.url || it.title)),
        ts,
        time: ts ? isoFromUnix(ts) : new Date().toISOString(),
        source: '新浪财经',
        channel: '国内财经',
        title: stripTags(it.title),
        summary: summarize(stripTags(it.intro)),
        content: clip(stripTags(it.intro), 4000),
        url: absUrl(it.url, 'https://finance.sina.com.cn/'),
        kind: 'news',
      };
    })
    .filter((x) => x.title && x.url);
}

// 中国人民银行 · 新闻发布（该站无 RSS，解析列表页 HTML）
//
// 为什么 PBC 单独走 node:https + family:4（2026-11-05 实测）：
//   PBC 的 DNS 同时返回 A（27.148.154.33）和 AAAA（240e:d6:660b:5::bf），
//   而 GitHub runner 没有 IPv6 出网路由；Node 22 的 autoSelectFamily 会给
//   多地址中的第一个（IPv4）只留 250ms 建连时间，超时就放弃并转 IPv6，
//   IPv6 立即 ENETUNREACH ⇒ 抛出 AggregateError，上层只看到 fetch failed。
//   云端 586 轮里 77 次失败全部发生在这个 250ms 边界（建连 RTT 约 200ms）。
//   family:4 走单地址连接路径，没有 250ms 计时器；实测 20/20 成功，
//   包括 3.5s 的慢建连。降级仍保留原有 retries:1 预算：首轮 IPv4 HTTPS，
//   失败后用原来的默认 fetch 再试一次，不额外增加尝试次数。
const PBC_URL = 'https://www.pbc.gov.cn/goutongjiaoliu/113456/113469/index.html';
const PBC_REFERER = 'https://www.pbc.gov.cn/';

/** 单次默认 fetch；与旧 get() 的一次尝试完全一致（无重试）。 */
export async function fetchTextOnce(url, { headers = {}, timeout = 25000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/** 单次 HTTPS 取文本，强制 IPv4（agent:false 保证是冷连接）。 */
export async function httpsGetText(url, { headers = {}, timeout = 25000, _request = https.request } = {}) {
  const u = new URL(url);
  const opts = {
    hostname: u.hostname,
    port: u.port ? Number(u.port) : 443,
    path: u.pathname + u.search,
    method: 'GET',
    headers: { 'User-Agent': UA, Accept: '*/*', ...headers },
    agent: false,
    family: 4,
    servername: u.hostname,
    timeout,
  };

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };

    let req;
    try {
      req = _request(opts, (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume?.();
          finish(reject, new Error(`HTTP ${res.statusCode}`));
          return;
        }
        let body = '';
        res.setEncoding?.('utf8');
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => finish(resolve, body));
        res.on('aborted', () => finish(reject, Object.assign(new Error('response aborted'), { code: 'ECONNRESET' })));
        res.on('error', (err) => finish(reject, err));
      });
    } catch (err) {
      finish(reject, err);
      return;
    }

    req.on('error', (err) => finish(reject, err));
    req.on('timeout', () => {
      req.destroy(Object.assign(new Error(`HTTPS timeout after ${timeout}ms`), { code: 'ETIMEDOUT' }));
    });
    req.end();
  });
}

/**
 * PBC 专用取数：首轮 IPv4 HTTPS，失败后在既有 retries 预算内回落默认 fetch。
 * retries=1（PBC 的实际配置）⇒ 最多 2 次尝试：HTTPS → fetch。
 */
export async function fetchPbcHtml(url, {
  headers = {},
  timeout = 25000,
  retries = 1,
  _httpsGet = httpsGetText,
  _fetchOnce = fetchTextOnce,
} = {}) {
  const attempts = retries + 1;
  let lastErr;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return attempt === 0
        ? await _httpsGet(url, { headers, timeout })
        : await _fetchOnce(url, { headers, timeout });
    } catch (err) {
      lastErr = err;
      if (attempt + 1 < attempts) await new Promise((r) => setTimeout(r, 800));
    }
  }
  throw lastErr;
}

async function pbcNews() {
  const html = await fetchPbcHtml(PBC_URL, {
    headers: { Referer: PBC_REFERER }, timeout: 25000, retries: 1,
  });
  const re =
    /<a\s+href="(\/goutongjiaoliu\/113456\/113469\/\d+\/index\.html)"([^>]*)>([\s\S]*?)<\/a>([\s\S]{0,240}?)<span class="hui12">(\d{4}-\d{2}-\d{2})<\/span>/g;
  const out = [];
  let m;
  while ((m = re.exec(html))) {
    const attr = m[2].match(/title="([^"]*)"/);
    const title = stripTags(attr ? attr[1] : m[3]);
    if (!title) continue;
    // 2.5.0：优先用详情页 URL 的 14 位时间戳（真实时分）；解析失败回退到列表页日期。
    // 回退不会抛错，也不会让整个源失败。
    const exact = pbcTimeFromUrl(m[1]);
    const fallbackTs = Math.floor(new Date(`${m[5]}T00:00:00+08:00`).getTime() / 1000);
    const ts = exact ? exact.ts : fallbackTs;
    if (!Number.isFinite(ts)) continue;
    out.push({
      id: stableId('pbc', m[1]),
      ts,
      time: exact ? exact.time : isoFromUnix(ts),
      source: '中国人民银行',
      channel: '政策/监管',
      title,
      summary: '',
      content: '',
      url: new URL(m[1], 'https://www.pbc.gov.cn').href,
      kind: 'official',
      tags: ['央行', '政策'],
    });
  }
  return out.slice(0, 30);
}

/**
 * RSS/Atom 源适配器。
 *
 * 为什么要「备选入口」：2026-10-29 排查中新网采集失败（_last-run 里记的 fetch failed）时实测，
 * 主入口 https://www.chinanews.com.cn/rss/finance.xml 本身**完全可达**（200 / 16.5KB / 0.39 秒），
 * 那次失败是**瞬时网络抖动**；而原实现 retries 默认 0 ⇒ 一次抖动就记失败，源被白白判死。
 *
 * ⇒ 两处加固：
 *   ① retries ≥ 1，给瞬时失败留重试窗口；
 *   ② urls 备选入口，主入口彻底不可用时依次降级，而不是整个源判死。
 * 解析成功但**一条标题都取不到**也算这个入口不可用（继续试下一个），
 * 否则会悄悄采到一个 0 条的源还标成「成功」。
 *
 * `unionUrls`：主入口全部失败时，改取这些**官方分频道** feed 的并集。
 * 与 `urls`（同类入口按序降级、只用一个）不同，并集是「等价内容的不同切片」：
 * 美联储的 press_all.xml 就是 press_monetary/bcreg/orders/enforcement/other 的合集，
 * 首页 20 条全部被这 5 个 feed 覆盖（2026-12-05 实测 0 缺）。单个分频道 404 只丢该类。
 */
function rssSource({ name, channel, url, urls, unionUrls, limit = 30, tag = '', timeout = 15000, retries = 0, tz = DEFAULT_FEED_TZ, maxBytes = 0 }) {
  const candidates = urls && urls.length ? urls : [url];
  const union = unionUrls && unionUrls.length ? unionUrls : null;
  return async () => {
    const errors = [];
    let firstErr;
    const parseItems = (xml) => parseFeed(xml).filter((i) => i.title);
    const toEntry = (i, fallbackUrl) => {
      const ms = parseFeedDate(i.date, tz);
      const ts = ms == null ? 0 : Math.floor(ms / 1000);
      return {
        id: stableId('rss', name, i.link || i.title),
        ts,
        // 统一用解析后的时间：不要把原始字符串再交给 new Date() 二次解释
        time: ms == null ? new Date().toISOString() : new Date(ms).toISOString(),
        source: name,
        channel,
        title: i.title,
        summary: summarize(stripTags(i.description)),
        content: clip(stripTags(i.description), 4000),
        url: i.link || fallbackUrl,
        kind: 'official',
        tags: tag ? [tag] : [],
      };
    };
    const describe = (err, u) => {
      const c = describeSourceError(err);
      return `${shortUrl(u)} → ${String(err.message).slice(0, 60)}${c.causeCode ? `（${c.causeCode}）` : ''}`;
    };

    for (const u of candidates) {
      try {
        const res = await requestText(u, {
          timeout,
          retries,
          ...(maxBytes ? { range: `0-${maxBytes - 1}` } : {}),
        });
        // 只有服务端真的返回 206 才可能被截断；200 说明 Range 被忽略，按全文处理
        const xml = maxBytes && res.status === 206 ? dropTrailingPartialItem(res.body) : res.body;
        const items = parseItems(xml);
        if (!items.length) {
          errors.push(`${shortUrl(u)} 无可解析条目`);
          continue;
        }
        return items.slice(0, limit).map((i) => toEntry(i, u));
      } catch (err) {
        // 2.13.7：把底层 code 一并写进消息，并保留 `cause`——
        // 旧实现抛的是无 cause 的裸 Error，导致 2.5.0 的 causeCode 对该源永远为空。
        errors.push(describe(err, u));
        if (!firstErr) firstErr = err;
      }
    }

    if (union) {
      // 并发取各官方分频道；单个入口失败只丢它自己那一段，不影响整源
      const settled = await Promise.allSettled(union.map((u) => requestText(u, { timeout, retries })));
      const merged = new Map();
      settled.forEach((r, idx) => {
        const u = union[idx];
        if (r.status === 'rejected') {
          errors.push(describe(r.reason, u));
          return;
        }
        const items = parseItems(r.value.body);
        if (!items.length) {
          errors.push(`${shortUrl(u)} 无可解析条目`);
          return;
        }
        for (const i of items) merged.set(i.link || i.title, i);
      });
      if (merged.size) {
        return [...merged.values()]
          .map((i) => toEntry(i, union[0]))
          .sort((a, b) => b.ts - a.ts)
          .slice(0, limit);
      }
    }

    throw new Error(`RSS 全部入口失败：${errors.join('；')}`, firstErr ? { cause: firstErr } : undefined);
  };
}

// 报错信息里只保留路径，完整 URL 过长会淹没真正的错误
function shortUrl(u) {
  try {
    return new URL(u).pathname;
  } catch {
    return String(u).slice(0, 60);
  }
}

// ---------- 宏观仪表盘行情（东方财富 push2，全部经本机实测） ----------
// market 用于判断是否处于交易时段（决定前端是否需要高频刷新）
// kline 列为该指数的日 K 代码；null 表示当前可用数据源取不到（见 README）
// tx 为腾讯备用源的代码（东财限流时用于 K 线 / 行情的冗余）；null = 腾讯无对应代码
export const INDICES = [
  // A股
  { key: 'sh_comp',   name: '上证指数',   market: 'CN', secid: '1.000001', sina: 'sh000001', tx: 'sh000001' },
  { key: 'sz_comp',   name: '深证成指',   market: 'CN', secid: '0.399001', sina: 'sz399001', tx: 'sz399001' },
  { key: 'chinext',   name: '创业板指',   market: 'CN', secid: '0.399006', sina: 'sz399006', tx: 'sz399006' },
  { key: 'star50',    name: '科创50',     market: 'CN', secid: '1.000688', sina: 'sh000688', tx: 'sh000688' },
  { key: 'bse50',     name: '北证50',     market: 'CN', secid: '0.899050', sina: 'bj899050', tx: 'bj899050' },
  { key: 'csi300',    name: '沪深300',    market: 'CN', secid: '1.000300', sina: 'sh000300', tx: 'sh000300' },
  { key: 'sse50',     name: '上证50',     market: 'CN', secid: '1.000016', sina: 'sh000016', tx: 'sh000016' },
  { key: 'a500',      name: '中证A500',   market: 'CN', secid: '1.000510', sina: 'sh000510', tx: 'sh000510' },
  // 中证A100（原中证100 更名，2026-11-13 双源核对：东财 suggest Code=000903 /
  //   QuoteID=1.000903 / Classify=Index；腾讯 sh000903 返回「中证A100」）
  { key: 'a100',      name: '中证A100',   market: 'CN', secid: '1.000903', sina: 'sh000903', tx: 'sh000903' },
  { key: 'csi500',    name: '中证500',    market: 'CN', secid: '1.000905', sina: 'sh000905', tx: 'sh000905' },
  { key: 'csi1000',   name: '中证1000',   market: 'CN', secid: '1.000852', sina: 'sh000852', tx: 'sh000852' },
  // 港股
  // ⚠ 新浪**只有 CN 的 10 个指数**可用（2026-10-30 实测 8 个；11-02 新增 sse50/a500 后 10 个）：
  //   hkHSI / hkHSTECH / usDJI / usIXIC / usINX 的 json_v2 与 jsonp_v2 都返回 **null**。
  //   ⇒ 这几个标的的新浪字段一律置 null，别写一个"看起来有"其实取不到的值。
  { key: 'hsi',       name: '恒生指数',   market: 'HK', secid: '100.HSI',   sina: null,    tx: 'hkHSI' },
  { key: 'hs_tech',   name: '恒生科技',   market: 'HK', secid: '124.HSTECH', sina: null,    tx: 'hkHSTECH' },
  // 美股
  { key: 'dji',       name: '道琼斯',     market: 'US', secid: '100.DJIA',  sina: null,    tx: 'usDJI' },
  // 纳指综合：纳指官网符号是 **COMP**（不是 IXIC、也不是 NDX）。
  // 2026-12-08 实测：纳指官网日线 1985-01-02 起 10,658 根，东财 100.NDX 只到 1991-08
  // （8,891 根），同一交易日 OHLC 逐字段相等 ⇒ 补历史只换长度，不换口径。
  { key: 'ixic',      name: '纳斯达克',   market: 'US', secid: '100.NDX',   sina: null,    tx: 'usIXIC', nasdaq: 'COMP' },
  { key: 'spx',       name: '标普500',    market: 'US', secid: '100.SPX',   sina: null,    tx: 'usINX' },
  // 费城半导体指数（2026-11-07 实测）：
  //   · 东财 secid **251.SOX**（注意不是 100. 段，它是另一套海外指数转播市场）——
  //     实时价 / 日 K / 分钟 K 全部可用，f124 = 北京 05:00 = 16:00 ET，与 US 收盘对齐；
  //   · **腾讯无代码**（usSOX 为空），sina 置 null；
  //   · 新浪 `gb_sox` 有实时价，但**没有日 K**（US_MinKService.getDailyK?symbol=sox 返回 null）
  //     ⇒ 日/周/月只能靠东财；
  //   · **日 K 只有 89 根、起点 2026-07-06**（东财转播起点，再往前取不到）。
  //     不用 SOXX / SMH 等 ETF 补历史 —— 那是基金不是指数，口径不同会串。
  // 2026-12-09：历史改由纳指官网补 —— 符号 SOX，有效日线 1994-05-04 起 8,076 根
  //   （1994 之前官网回的是「常量 479.49 + 全 0 开高低」的假数据，已在适配器里丢弃）；
  //   与东财重叠的 109 天 OHLC 逐字段一致，量能由 kline-guard 的 preserveVolumes 保住。
  { key: 'sox',       name: '费城半导体指数', market: 'US', secid: '251.SOX', sina: null, tx: null, nasdaq: 'SOX' },
  // 其他（腾讯无对应代码 → 只能走东财）
  { key: 'n225',      name: '日经225',    market: 'JP', secid: '100.N225',  sina: null, tx: null },
  { key: 'dax',       name: '德国DAX',    market: 'EU', secid: '100.GDAXI', sina: null, tx: null },
  // 法国CAC40：东财 secid 100.FCHI（name=法国CAC40）—— 由东财搜索接口
  //   `searchapi.eastmoney.com/api/suggest/get?input=法国CAC40` 反查得到
  { key: 'cac40',     name: '法国CAC40',  market: 'EU', secid: '100.FCHI',  sina: null, tx: null },
  { key: 'ukx',       name: '英国富时100', market: 'UK', secid: '100.FTSE',  sina: null, tx: null },
  { key: 'kospi',     name: '韩国KOSPI',  market: 'KR', secid: '100.KS11',  sina: null, tx: null },
  // 印度 / 越南（2026-11-06 实测：东财实时、分时、日 K 全量均可用）
  //   · 印度：东财「全球指数」全量 63 个里**只有 SENSEX（孟买30）**，没有 NIFTY 50
  //     （NIFTY / NIFTY50 / NSEI / CNXNIFTY 等 secid 实测全为空；新浪 int_nifty、
  //      腾讯 usSENSEX 亦无）⇒ 印度这一格只能上 SENSEX。
  //   · 越南：100.VNINDEX = 越南胡志明指数（HOSE）。
  //   两者新浪 / 腾讯都没有代码，sina / tx 一律 null，只能走东财（与 n225/dax/ukx 同）。
  { key: 'sensex',    name: '印度SENSEX', market: 'IN', secid: '100.SENSEX',  sina: null, tx: null },
  { key: 'vnindex',   name: '越南VN指数', market: 'VN', secid: '100.VNINDEX', sina: null, tx: null },
  // 外汇（2.15.0）：这两个的**报价与日/周/月 K** 都走东财，所以放进指数批量表。
  //   · dxy = 100.UDI（ICE 美元指数，2 位小数），日/周/月/分钟 K 实测全可用；
  //   · usdcny = 133.USDCNH（美元兑离岸人民币，4 位小数）——卡片名是「离岸人民币」，
  //     与官方中间价（usdcny_mid，中国货币网、只有当日值）是两张卡、两个价格。
  { key: 'dxy',       name: '美元指数',   market: 'FX', secid: '100.UDI',   sina: null, tx: null, fixedName: true },
  // usdcny：分钟**新浪 fx_susdcnh 第一源、东财 133.USDCNH 兜底**（见 klineProviders 的分钟分支）；
  //   日/周/月仍是东财第一源（与报价同 secid，历史更长）。
  //   ⚠ 必须是 CNH，不能写 fx_susdcny —— 那是在岸 CNY，夜盘时间与价格都不同。
  { key: 'usdcny',    name: '离岸人民币', market: 'FX', secid: '133.USDCNH', sina: null, tx: null, fixedName: true,
    sinaFx: 'fx_susdcnh' },
  // 美元兑各主要货币（2.16.0）：报价与**日/周/月 K** 同 secid 同源（东财 119.*），4 位小数；
  //   分钟自 2026-11-21 起改为新浪第一源（见下）。
  //   实测（2026-11-13）：日 K 7252~9728 根（1989/1992/1999 起）；
  //   1m/5m/15m/30m/60m 全部可用（1m 只当日、5m ~5 个交易日、60m ~5 个交易日）。
  //   ⚠ 一律用**市场惯例方向**（EUR/USD、GBP/USD、AUD/USD）。
  //     不要换成 USD/EUR（2953 根 / 2013 起）、USD/GBP、USD/AUD（各 1999 根 / 2019 起）——
  //     这三个反方向历史短一个数量级，是硬伤。
  //   组内顺序按关注优先级：欧元 → 英镑 → 日元 → 韩元 → 澳元 → 加元 → 瑞郎。
  //
  //   2026-11-21：加 sinaFx。**分钟周期以新浪为第一源**（东财兜底），日/周/月仍是东财第一源。
  //   原因见 klineProviders()：浏览器连不上东财，只能走新浪 JSONP；
  //   服务端若仍以东财为主，同一张图会出现「直连看新浪、本地看东财」两套口径。
  //   日线不动 —— 东财 119.* 有 7000+ 根历史，新浪日线短得多，换源等于砍历史。
  { key: 'eurusd',    name: '欧元/美元', market: 'FX', secid: '119.EURUSD', sina: null, tx: null, fixedName: true,
    sinaFx: 'fx_seurusd' },
  { key: 'gbpusd',    name: '英镑/美元', market: 'FX', secid: '119.GBPUSD', sina: null, tx: null, fixedName: true,
    sinaFx: 'fx_sgbpusd' },
  { key: 'usdjpy',    name: '美元/日元', market: 'FX', secid: '119.USDJPY', sina: null, tx: null, fixedName: true,
    sinaFx: 'fx_susdjpy' },
  { key: 'usdkrw',    name: '美元/韩元', market: 'FX', secid: '119.USDKRW', sina: null, tx: null, fixedName: true },
  { key: 'audusd',    name: '澳元/美元', market: 'FX', secid: '119.AUDUSD', sina: null, tx: null, fixedName: true,
    sinaFx: 'fx_saudusd' },
  { key: 'usdcad',    name: '美元/加元', market: 'FX', secid: '119.USDCAD', sina: null, tx: null, fixedName: true,
    sinaFx: 'fx_susdcad' },
  // ⚠ usdkrw 没有 sinaFx：2026-11-21 逐根重叠核对**未通过**（5m p99 0.42%，
  //   21% 的公共键超 0.05%，极值 0.61%）—— 两源报价体系不同，产品决定不混源，
  //   分钟继续只取东财、只刷 5m/30m，1m/15m/60m 保持已知缺口。
  //   usdchf：核对擦边（5m p99 0.059% / 1.4% 超阈值 / 极值 0.095%），产品决定**接新浪**，
  //   但要求「每个周期文件只认一个源」：新浪优先，东财仅在该周期新浪失败时兜底，
  //   兜底必须在 _status.json 的 perTarget 里留下 fallback 标记并计数（见 update-kline-minute.mjs）。
  { key: 'usdchf',    name: '美元/瑞郎', market: 'FX', secid: '119.USDCHF', sina: null, tx: null, fixedName: true,
    sinaFx: 'fx_susdchf' },
];

// ── 组合标的的 K 线（纳指100 / 伦敦金 / 伦敦银 / 布伦特 / 上海金 / 人民币交叉盘）──
//
// 为什么单独一张表：这些 key 的**实时价**来自各自的专业源（腾讯 / 上金所 / 新浪外汇），
// **历史日线**则分散在多个源里。口径差异在 klineNote 里**如实标注**，
// 前端会把它显示在 K 线注记上，不藏着。
//
// ⚠ 口径逐个实测（2026-10-30）：
//   · 纳指100：东财 100.NDX100（name=纳斯达克100），末根收盘 29402.51 与腾讯 usNDX **完全一致** ⇒ 同品种 ✓
//   · 伦敦金：**新浪外盘 XAU**（5186 根 / 2006-10-30 起）——实测其末根
//     开 4023.79 / 高 4026.24 / 低 3987.40 与新浪实时 hf_XAU 的今开/最高/最低**逐个吻合**
//     ⇒ 它就是**现货伦敦金**，与报价源腾讯 hf_XAU 同品种 ✓（不再需要 COMEX 代理）
//   · 上海金：东财 118.AU9999（name=黄金9999，2004 起 5552 根）与上金所官网
//     `/graph/Dailyhq`（2016-12-19 起 2391 根）**都是上金所 Au99.99** ⇒ 同品种 ✓
//     （上金所的字段序实测为 [日期, 开, 收, 低, 高] —— 用新浪实时 SGE_AU9999 的昨收
//       865.26 与 Dailyhq 2026-10-29 的「收」列交叉验证确认）
//   · 人民币中间价：中国货币网只有当天接口，**没有历史**（历史接口全部 404）⇒ **不提供 K 线**，
//     前端按 noHistory 如实说明。2.15.0 起**不再**用离岸价 133.USDCNH 作代理 ——
//     代理会让同一张卡片出现「K 线 6.67 / 报价 6.72」两个价格，正是之前误读的来源。
//   · 人民币交叉盘：新浪外汇 fx_s*（只有日线，2008-09 / 2014-11 起）。
export const PORTFOLIO_KLINE = [
  {
    key: 'ndx', name: '纳指100', market: 'US', secid: '100.NDX100', sina: null, tx: 'usNDX',
    // 纳指官网符号 NDX：日线 1996-06-06 起 7,585 根（东财 100.NDX100 只到 2019-04）。
    nasdaq: 'NDX',
    klineNote: '',
  },
  {
    // 纳指期货（CME E-mini NQ 当月连续）：2026-12-10 接入，**只做分钟级**。
    //   · 唯一实测可用的 secid 是 103.NQ00Y（101~/102~/104~107、NQ2603、MNQ00Y 全部 data=null）；
    //     东财 name = 「小型纳指当月连续」，5 分钟 K 按美东自然日 276 根/天，
    //     其中 16:00-20:00 ET 有 36 根、隔夜 00:00-09:30 ET 全覆盖 —— 补的就是现货 23/5 的空窗。
    //   · 刻意**不做日/周/月**（minuteOnly）：期货日 K 切日 = 北京 07:00（= CME 18:00 ET），
    //     成交量恒 0，且连续合约换月跳空真实存在（47 个季度换月日里 16 天残差 >0.3pp、最大 2.13pp）。
    //     这些口径与本站「指数收盘」不是同一序列，写进日 K 定稿会把两种价格混在一条线上。
    //   · 全量日 K（update-kline-full）与 collect 的日/周/月都按 minuteOnly 过滤，不会生成文件。
    key: 'nq', name: '纳指期货', market: 'FUT', secid: '103.NQ00Y', sina: null, tx: null,
    minuteOnly: true,
    klineNote: 'CME 纳指100期货当月连续（E-mini NQ）。仅分钟级：日 K 以北京 07:00 切日、无成交量、换月跳空，故不做日/周/月定稿；近 30 日基差 +0.27%±0.36%，换月日可超 2pp，与纳指100现指不是同一价格序列',
  },
  {
    // 伦敦金：日/周/月 = 新浪外盘 XAU（现货，2006 起 5183 根）；
    // 分钟 = 东财 122.XAU「黄金/美元·现货」。
    // 口径核对（2026-11-03，15 个交易日）：两者同日收盘最大差 **0.054%**，是同一标的同一条线。
    // **仍不挂东财 101.GC00Y** —— 那是 COMEX 黄金期货（主力连续），与现货有基差，
    //   挂上会让同一张图忽而是现货忽而是期货。
    key: 'xau', name: '伦敦金', market: 'CMDTY', secid: '122.XAU', sina: null, tx: null,
    sinaGlobal: 'XAU', emMinuteOnly: true,
    klineNote: '日/周/月：新浪外盘 XAU；分钟：东财 122.XAU（黄金/美元·现货，同日收盘差 <0.1%）',
  },
  {
    key: 'sge_au9999', name: '上海金Au99.99', market: 'SGE', secid: '118.AU9999', sina: null,
    tx: null, sge: 'Au99.99', klineNote: '',
  },
  {
    // 伦敦银：新浪外盘 XAG（现货白银/美元，与腾讯 hf_XAG 实时价同一条线）
    //   实测 5187 根（2006-10-30 起），末根 close 与腾讯 hf_XAG 实时价吻合
    //   ⚠ 腾讯的 hf_SI 是**纽约白银（COMEX 期货）**，不能拿来当伦敦银
    //   东财 122.XAG「白银/美元」实测与新浪**同一条线**（末根差 0.03~0.12，年均差 <0.7%）
    //   ⇒ 可以作第二源，且它的历史更长（8950 根 / 1992 起）
    key: 'xag', name: '伦敦银', market: 'CMDTY', secid: '122.XAG', sina: null,
    tx: null, sinaGlobal: 'XAG', klineNote: '',
  },
  {
    // 布伦特原油：新浪外盘 OIL（ICE 布伦特连续，与腾讯 hf_OIL 实时价同一条线）
    //   实测 2587 根（2016-10-31 起）
    // ⚠ **刻意不接东财 112.B00Y**：实测两条线在**换月时基差会跳到 6%**
    //   （2026-04-24：东财 105.88 vs 新浪 99.78；2016 年平均差 3.52%）——
    //   东财是「当月连续结算价」、新浪是「连续合约收盘价」⇒ 口径不同，混用会串。
    //   而报价卡片用的是腾讯 hf_OIL（= 新浪那条线）⇒ K 线必须跟着它走。
    key: 'brent', name: '布伦特原油', market: 'CMDTY', secid: null, sina: null,
    tx: null, sinaGlobal: 'OIL', klineNote: '',
  },
  {
    // 比特币：币安 BTC/USDT 现货（与报价同主机 data-api.binance.vision）。
    //   · 日/周/月 = 币安原生 1d/1w/1M（日线 2017-08-17 上市起，约 3,000 根）；
    //     周/月线的 t 是**桶首日**（周一 / 1 号），与其它标的的「桶内最后一根」不同，
    //     见 binanceKlines() 的注释 —— 同源同接口，不混聚合，避免两套口径拼接。
    //   · 分钟 = 1m/5m/15m/30m/1h（本站 60m ↔ 币安 1h），t 按仓库约定取 bar 结束时刻（北京）。
    //   · 定稿口径：UTC 00:00（北京 08:00）切日 ⇒ src/kline-finalize.mjs 的 NO_SESSION_CLOSE.CRYPTO。
    key: 'btc', name: '比特币', market: 'CRYPTO', secid: null, sina: null, tx: null,
    binance: 'BTCUSDT',
    klineNote: '币安 BTC/USDT 现货（data-api.binance.vision）；日线 2017-08 起，UTC 00:00（北京 08:00）切日',
  },
  // 2.15.0：usdcny 已移到 INDICES（报价与日/周/月 K 走东财 133.USDCNH；分钟新浪优先），这里不再重复登记 ——
  //   否则 collect 会把同一个标的抓两遍（日志里也会出现两条）。
  // 人民币交叉盘（2.15.0）：报价与日线都走**新浪外汇** fx_s*。
  //   实测（2026-11-12）：日线 2008-09 / 2014-11 起，根数 3,710~5,178。
  //   2.16.0 更正：分钟**有**（getMinKLine，5 个周期全可用）；1m 实测约 1,361~1,411 根
  //   （≈1 个交易日，2026-11-22 复测），不是早期注释写的 1000 根硬顶。
  //   ⚠ 日元/韩元按 **100 单位**报价（与官方中间价「100 日元 / 100 韩元」口径一致），
  //     K 线 OHLC 同步 ×100（fxUnit），与卡片口径一致。
  {
    key: 'eurcny', name: '欧元/人民币', market: 'FX', secid: null, sina: null, tx: null,
    sinaFx: 'fx_seurcny', fxUnit: 1,
    klineNote: '新浪外汇即期 EUR/CNY（2008-09 起）；分钟 K 同源（5 个周期）',
  },
  {
    key: 'gbpcny', name: '英镑/人民币', market: 'FX', secid: null, sina: null, tx: null,
    sinaFx: 'fx_sgbpcny', fxUnit: 1,
    klineNote: '新浪外汇即期 GBP/CNY（2014-11 起）；分钟 K 同源（5 个周期）',
  },
  {
    key: 'jpycny', name: '100日元/人民币', market: 'FX', secid: null, sina: null, tx: null,
    sinaFx: 'fx_sjpycny', fxUnit: 100,
    klineNote: '新浪外汇即期 JPY/CNY，按 100 日元报价（与官方中间价口径一致）；分钟 K 同源',
  },
  {
    key: 'krwcny', name: '100韩元/人民币', market: 'FX', secid: null, sina: null, tx: null,
    sinaFx: 'fx_skrwcny', fxUnit: 100,
    klineNote: '新浪外汇即期 KRW/CNY，按 100 韩元报价（与官方中间价口径一致）；分钟 K 同源',
  },
  {
    key: 'audcny', name: '澳元/人民币', market: 'FX', secid: null, sina: null, tx: null,
    sinaFx: 'fx_saudcny', fxUnit: 1,
    klineNote: '新浪外汇即期 AUD/CNY（2014-11 起）；分钟 K 同源（5 个周期）',
  },
];

/** 按 key 找 K 线取数目标：先指数（含美元对），再组合标的。 */
export function klineTarget(key) {
  return INDICES.find((i) => i.key === key) || PORTFOLIO_KLINE.find((i) => i.key === key) || null;
}

// 行情失败原因（由 fetchQuotes 写入，供采集器记录到 _last-run.json）
let quoteError = '';
export function getQuoteError() { return quoteError; }

/**
 * 采集全部行情：23 个指数 + 32 只场内 ETF + 纳指100。
 *
 * ⚠ 纳指100（ndx）虽属组合标的，但它是**只在美股时段交易的股指**：
 *   组合采集每天 16:30（美股开盘前）才跑一次 ⇒ 卡片会停在上一交易日，
 *   而 100.NDX100 的 K 线早已更新（2026-10-31 实测：K 线 10-30 收盘，卡片还是 10-29）。
 *   放进这里之后，卡片与 K 线同源（东财 100.NDX100）、同频（15 分钟）。
 *
 * ⚠ 走**批量**端点（东财 ulist.np），不是逐只 stock/get：
 *   · 批量一次拿完 53 个标的，请求数从 53 降到 1；
 *   · 东财的限流是**按接口**的 —— 实测打密之后 stock/get 与 kline 端点会被
 *     socket 级拒绝，而 ulist 仍然正常，所以批量端点同时也是更抗限流的选择。
 *   · 详见 src/quotes.mjs 的口径说明（含「ulist 对 ETF 也有效」这条更正）。
 */
export async function fetchQuotes() {
  const targets = [
    ...INDICES.map((i) => ({
      key: i.key, name: i.name, market: i.market, secid: i.secid, tx: i.tx,
      ...(i.fixedName ? { fixedName: true } : {}),
    })),
    ...ETFS.map((e) => ({
      key: e.key, name: e.name, market: 'ETF', secid: e.secid,
      tx: etfTxCode(e.secid), theme: e.theme, region: e.region || 'CN',
    })),
    { key: 'ndx', name: '纳指100', market: 'US', secid: '100.NDX100', tx: null },
  ];
  const { quotes, fail } = await fetchBatchQuotes(targets);
  const failCount = Object.keys(fail).length;
  if (failCount) {
    const reasons = [...new Set(Object.values(fail))].slice(0, 2).join('；');
    quoteError = `${failCount}/${targets.length} 失败：${reasons}`;
  } else {
    quoteError = '';
  }
  return quotes;
}


// ── K 线取数：东财（主源）→ 新浪 / 腾讯（备源）──
//
// 为什么主源换成东财（2026-10-29 本机实测）：
//   · 东财 lmt 给多少给多少：日K 3000 根（12.3 年）、周K 1821 根（35.8 年）、月K 431 根（36 年）；
//   · 腾讯在 n>1000 时**直接返回空** —— 拿它当主源，港股/美股的长历史根本取不到
//     （道指周K 最多到 2007 年，东财能到 1896 年）；
//   · 新浪 datalen 也能给 3000，但只覆盖 CN 的 10 个指数。
// ⇒ 与前端直连保持同一口径（东财 → 腾讯 → 本地）。
//
// sina / tx 来自 INDICES：新浪只覆盖 CN 10 个，腾讯覆盖港股 + 美股，都是备源。
// ⚠ 2026-10-30 补 1m / 15m：前端周期表有 1分/5分/15分/30分/60分，
//   而服务端原先只有 5m/30m/60m ⇒ 服务端预生成分钟K 时 1m/15m 会直接被跳过。
const EM_KLT = { '1d': 101, '1w': 102, '1M': 103, '1m': 1, '5m': 5, '15m': 15, '30m': 30, '60m': 60 };
const KL_FIELDS = 'fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58';
// 周期 → 新浪 scale（分钟数）；周=1200 月=7200
const SINA_SCALE = { '1d': 240, '1w': 1200, '1M': 7200, '1m': 1, '5m': 5, '15m': 15, '30m': 30, '60m': 60 };
// 周期 → 腾讯 period
const TX_PERIOD = { '1d': 'day', '1w': 'week', '1M': 'month' };

// ── 成交量唯一口径：A 股指数统一为「股」（2026-11-22）──
//
// 同一张 A 股指数日 K，三个源的成交量单位并不一样（2026-11-22 实测 sh000001）：
//   · 新浪财经 CN_MarketData.volume = 49,971,172,700  → **股**
//   · 东方财富 f56                 =   499,711,727  → **手**（1 手 = 100 股）
//   · 腾讯 day[5]                  =   499,711,727  → **手**
// 两条写盘链路（每小时末根 upsert 与每天全量刷新）命中不同源时，同一文件会把
// 8,000+ 根历史在「股 ↔ 手」之间整段翻转 —— 15 天实测 100 次、5.04 MiB。
//
// 口径**写死为「股」**，理由：
//   · 新浪（历史最长、现有文件多数）给的就是股；
//   · 股是物理量，手只是 A 股的交易单位（港股/美股没有这个换算）；
//   · 前端量能柱按「每张图自己的最大值」归一，改名不改图形，只改浮窗数字。
// 任何源进来都先声明自己的单位（volUnit='lot' 表示手），由 fetchKline 唯一出口换算。
export const KLINE_VOLUME_UNIT = '股';
const SHARES_PER_LOT = 100;

/** 把源侧的「手」归一为「股」；volUnit 不是 lot 的原样返回 */
function normalizeVolume(bars, volUnit) {
  if (volUnit !== 'lot') return bars;
  return bars.map((b) => (b.v > 0 ? { ...b, v: b.v * SHARES_PER_LOT } : b));
}

export function klineAvailable(key) {
  // 东财按 secid 能取到全部指数（含恒生科技 / 日经 / DAX / 富时 / KOSPI / 费城半导体 / 外汇 119.*）；
  // xau 的东财 secid 只用于分钟（122.XAU），日/周/月走新浪外盘（emMinuteOnly）；
  // sge_au9999 有东财 secid 也有上金所官网。
  const t = klineTarget(key);
  if (!t) return false;
  return !!(t.secid || t.sina || t.tx || t.sinaGlobal || t.sinaFx || t.sge || t.binance || t.nasdaq);
}

export const KLINE_PERIODS = ['1d', '1w', '1M', '1m', '5m', '15m', '30m', '60m'];

// 本次 fetchKline 实际命中的源（供采集器写进文件、前端显示口径）
let klineSource = '';
export function getKlineSource() { return klineSource; }

/**
 * 日K → 周K / 月K 聚合（与前端 assets/market.js 的 aggregateDaily 同口径）。
 * 只给「只有日线」的源用（新浪外盘、上金所）。
 */
export function aggregateBars(daily, unit) {
  const weekKey = (t) => {
    const d = new Date(String(t).slice(0, 10) + 'T00:00:00Z');
    if (isNaN(d.getTime())) return String(t);
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); // 该周周一
    return d.toISOString().slice(0, 10);
  };
  const out = [];
  let cur = null;
  let curKey = '';
  daily.forEach((b) => {
    const k = unit === 'month' ? String(b.t).slice(0, 7) : weekKey(b.t);
    if (!cur || k !== curKey) {
      cur = { t: b.t, o: b.o, c: b.c, h: b.h, l: b.l, v: b.v || 0 };
      curKey = k;
      out.push(cur);
    } else {
      cur.c = b.c;
      cur.t = b.t;
      if (b.h > cur.h) cur.h = b.h;
      if (b.l < cur.l) cur.l = b.l;
      cur.v += b.v || 0;
    }
  });
  return out;
}

/**
 * OHLC 自洽兜底：把 high/low 撑开到必定包含 open/close。
 *
 * ⚠ 为什么需要（2026-10-30 实测）：
 *   · 新浪外盘 XAU 日线 5186 根里有 **132 根**「最高 < 开盘」或「最低 > 收盘」的坏行，
 *     集中在 **2012~2017**（2020 年以后只剩 1/1767）—— 是新浪自己的历史数据损坏，不是字段序错
 *     （同一接口 2006-2008 的行完全自洽，且末根与新浪实时 hf_XAU 的开/高/低逐个吻合）。
 *   · 上金所 Au99.99 2391 根里有 **17 根**同类噪声（偏差多在 0.01~0.6）。
 *   ⇒ 直接画会得到「上影线穿过实体」的畸形蜡烛。这里只动 high/low，
 *     **不改 open/close**（那才是收盘价语义），并保持与前端同一套修正。
 */
export function fixOhlc(bars) {
  return bars.map((b) => ({
    ...b,
    h: Math.max(b.h, b.o, b.c),
    l: Math.min(b.l, b.o, b.c),
  }));
}

/**
 * 新浪外盘日线（现货伦敦金 XAU 等）。
 *
 * 接口：https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_data=/
 *        GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=XAU
 * ⚠ 实测（2026-10-30）：
 *   · 返回 5186 根（2006-10-30 起），字段 date/open/high/low/close/volume/position/s
 *   · **只有日线**（getGlobalFuturesWeeklyKLine / getGlobalFuturesMinKLine 都报 __ERROR）
 *   · symbol 必须**去掉 hf_ 前缀**（symbol=hf_XAU 返回 null）
 *   · Node 侧直接 fetch 文本即可（不带 Referer 也能通），但响应**没有 CORS 头**
 *     ⇒ 浏览器端必须走 JSONP（<script> 加载）
 */
export async function sinaGlobalDaily(symbol) {
  const url = 'https://stock2.finance.sina.com.cn/futures/api/jsonp.php/var%20_data=/' +
    `GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=${symbol}`;
  const txt = await get(url, { headers: { Referer: 'https://finance.sina.com.cn/' } });
  const m = txt.match(/\[[\s\S]*\]/);
  if (!m) throw new Error('新浪外盘返回非数组');
  const arr = JSON.parse(m[0]);
  if (!Array.isArray(arr) || !arr.length) throw new Error('新浪外盘返回空数据');
  return fixOhlc(arr.map((b) => ({
    t: String(b.date).slice(0, 10), o: +b.open, c: +b.close,
    h: +b.high, l: +b.low, v: +b.volume || 0,
  })));
}

/**
 * 新浪外汇日线（人民币交叉盘 EUR/CNY、GBP/CNY、JPY/CNY…）。
 *
 * 接口：https://vip.stock.finance.sina.com.cn/forex/api/jsonp.php/var%20_data=/
 *        NewForexService.getDayKLine?symbol=fx_seurcny
 * 实测（2026-11-12）：
 *   · 带 / 不带 Referer 都返回 200（开头是一段被注释掉的跳转脚本，无副作用）；
 *   · 字段序是 **date,open,low,high,close**（不是 date,o,h,l,c —— 写错会把影线画反）；
 *   · 根数：fx_seurcny 4,718（2008-09 起）/ fx_sgbpcny 3,710 / fx_sjpycny 5,178 /
 *     fx_skrwcny 3,966 / fx_saudcny 3,758（均 2014-11 起）；
 *   · 周/月由日线聚合（与前端 aggregateDaily 同口径）；分钟另走 getMinKLine（见 sinaFxMinute）。
 * @param {string} symbol 新浪代码（fx_seurcny …）
 * @param {number} unit   报价单位倍数（日元/韩元 = 100）
 */
export async function sinaFxDaily(symbol, unit = 1) {
  const url = 'https://vip.stock.finance.sina.com.cn/forex/api/jsonp.php/var%20_data=/' +
    `NewForexService.getDayKLine?symbol=${symbol}`;
  const txt = await get(url, { headers: { Referer: 'https://finance.sina.com.cn/' } });
  const m = txt.match(/=\(([\s\S]*)\)/);
  if (!m) throw new Error('新浪外汇返回格式异常');
  const body = JSON.parse(m[1]);
  const rows = String(body).split('|').filter(Boolean);
  if (!rows.length) throw new Error('新浪外汇返回空数据');
  return rows.map((r) => {
    const p = r.split(',');
    // 100 单位报价（日元/韩元）：OHLC 同步 ×100；toFixed(8) 去掉浮点尾数（如 6.333523339999999）
    const s = (v) => (unit === 1 ? +v : Number((v * unit).toFixed(8)));
    return {
      t: String(p[0]).slice(0, 10),
      o: s(p[1]), l: s(p[2]), h: s(p[3]), c: s(p[4]), v: 0,
    };
  }).filter((b) => b.o > 0 && b.c > 0);
}

/**
 * 新浪外汇**分钟**线（人民币交叉盘 / 美元对各主要货币）。
 *
 * 接口：https://vip.stock.finance.sina.com.cn/forex/api/jsonp.php/var%20_data=/
 *        NewForexService.getMinKLine?symbol=fx_seurcny&scale=5&datalen=1000
 *
 * 实测（2026-11-13，逐个货币对 × 1/5/15/30/60 分钟都打过）：
 *   · 5 个人民币交叉盘与 7 个美元对全部有数据，5 个周期全部可用；
 *   · 字段序 **date,open,low,high,close**（与日线同序，**没有成交量**）；
 *   · 1m 单次上限（2026-11-22 实测）：24 小时美元对 1,361~1,411 根（≈1 个交易日），
 *     datalen 从 2000 加到 20000 不再增加；4 个交叉盘源端只回 669 根（11-20 20:49 后冻结）。
 *     5m 及以上本项目仍按各自 limit 取，没有借这次实测放宽；
 *   · 回溯深度（本项目抓取上限，2026-11-22 实测）：5m 1000 根≈3.5~4.5 天、
 *     15m 600 根≈6~9 天、30m 1000 根≈21~29 天、60m 1000 根≈41~58 天；周末休市，覆盖自然日略多；
 *   · 带/不带 Referer 都返回 200，但**没有 CORS 头**（JSONP 包装）⇒ 浏览器只能 <script> 加载，
 *     站点统一走服务端预生成 + 本地文件兜底（与日线一致）；
 *   · 末根可能是**未完成 bar**（19:30 时 60m 已出现 20:00 那根），交给前端按现有时点逻辑处理。
 *
 * 2026-11-13 更正：此前 `pushSinaFx` 与前端 NO_MINUTE_REASON 都写着「新浪外汇只有日线」，
 * 实测不成立 —— 分钟接口一直都在，只是没有接。
 *
 * @param {string} symbol 新浪代码（fx_seurcny / fx_seurusd …）
 * @param {number} scale  1 / 5 / 15 / 30 / 60
 * @param {number} limit  期望根数（1m 实测源端上限约 1,361~1,411；本函数最多夹到 2000）
 * @param {number} unit   报价单位倍数（日元/韩元 = 100）
 */
export async function sinaFxMinute(symbol, scale, limit = 1000, unit = 1) {
  const n = Math.max(1, Math.min(Number(limit) || 1000, 2000));
  const url = 'https://vip.stock.finance.sina.com.cn/forex/api/jsonp.php/var%20_data=/' +
    `NewForexService.getMinKLine?symbol=${symbol}&scale=${scale}&datalen=${n}`;
  const txt = await get(url, { timeout: 20000 });
  const m = String(txt).match(/=\((\[[\s\S]*\])\)/);
  if (!m) throw new Error('新浪外汇分钟返回格式异常');
  const arr = JSON.parse(m[1]);
  if (!Array.isArray(arr) || !arr.length) throw new Error('新浪外汇分钟返回空数据');
  const s = (v) => (unit === 1 ? +v : Number((+v * unit).toFixed(8)));
  return arr.map((b) => ({
    t: String(b.d).slice(0, 16),
    o: s(b.o), l: s(b.l), h: s(b.h), c: s(b.c), v: 0,
  })).filter((b) => b.o > 0 && b.c > 0);
}

/**
 * 上海黄金交易所日线（Au99.99 等）。
 *
 * 接口：https://www.sge.com.cn/graph/Dailyhq?instid=Au99.99
 * ⚠ 实测（2026-10-30）：
 *   · 返回 {"time":[[日期,开,收,低,高], ...]}，2391 根（2016-12-19 起）
 *   · **startdate / enddate 参数被忽略**（传不同区间返回完全相同的 97859 字节）⇒ 固定全量
 *   · 字段序 [日期, 开, 收, 低, 高] —— 用新浪实时 SGE_AU9999 的昨收 865.26 与
 *     Dailyhq 2026-10-29 的「收」列交叉验证确认
 *   · **没有 CORS 头** ⇒ 浏览器端不能用 fetch，只能服务端预生成 + 本地文件兜底
 */
async function sgeDaily(instid) {
  const url = `https://www.sge.com.cn/graph/Dailyhq?instid=${instid}`;
  const j = await get(url, { json: true, headers: { Referer: 'https://www.sge.com.cn/sjzx/mrhq' } });
  const rows = j?.time;
  if (!Array.isArray(rows) || !rows.length) throw new Error('上金所返回空数据');
  return fixOhlc(rows.map((r) => ({ t: r[0], o: +r[1], c: +r[2], l: +r[3], h: +r[4], v: 0 })));
}

// ── 比特币（BTC/USDT 现货）：币安公开行情镜像 ──
//
// 主机与 src/portfolio.mjs 的报价源同一个（data-api.binance.vision）：
//   · api.binance.com 在本机（大陆）超时，镜像 200/643ms；
//   · 该镜像返回 Access-Control-Allow-Origin: *，服务端与浏览器同一口径。
// 周期映射：本站 60m ↔ 币安 1h；1w/1M 直接用币安原生周/月线（不拿日线聚合 ——
//   币安单次上限 1,000 根，聚合出来的周线只有 ~143 根，而原生周线能回到 2017-08 上市）。
//
// ⚠ 时间口径两套，必须分开：
//   · 日/周/月：t = 该 bar 的**开盘日期**（UTC 00:00 = 北京 08:00 切日，与新闻日一致）。
//     这与仓库其它标的的「周/月 t = 桶内最后一根」略有差异，是币安原生周/月线的固有口径；
//     周线 t 落在周一、月线 t 落在 1 号，画图无歧义，且不会与日线键混用。
//   · 分钟：沿用仓库既有约定「t = bar 的**结束**时刻，北京时间」
//     （币安给的是开盘时刻，这里加一个周期长度再格式化）。
const BINANCE_HOST = 'https://data-api.binance.vision';
const BN_KLT = { '1d': '1d', '1w': '1w', '1M': '1M', '1m': '1m', '5m': '5m', '15m': '15m', '30m': '30m', '60m': '1h' };
const BN_INTERVAL_MS = { '1m': 60000, '5m': 300000, '15m': 900000, '30m': 1800000, '1h': 3600000 };

/**
 * 币安 K 线（/api/v3/klines）。
 * 行格式：[openTime, o, h, l, c, v, closeTime, ...]
 *
 * ⚠ 币安单次硬上限 1,000 根，而本站的日 K 全量要 3,000+ 根（2017-08 上市）
 *   ⇒ 超过 1,000 时按 endTime 向前翻页，行为上等价于其它源的 lmt=20000。
 * @param {string} symbol  如 BTCUSDT
 * @param {string} interval 币安周期（1m/5m/15m/30m/1h/1d/1w/1M）
 * @param {number} limit   根数（最多 20000，与 collect 的 KLINE_NO_CAP 一致）
 */
export async function binanceKlines(symbol, interval, limit = 1000) {
  const want = Math.max(1, Math.min(Number(limit) || 1000, 20000));
  const rows = [];
  let endTime = 0;
  while (rows.length < want) {
    const take = Math.min(1000, want - rows.length);
    const url = `${BINANCE_HOST}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${take}` +
      (endTime ? `&endTime=${endTime}` : '');
    const j = await get(url, { json: true, timeout: 15000 });
    const batch = Array.isArray(j) ? j : [];
    if (!batch.length) break;
    rows.unshift(...batch);
    // 回不满一页 ⇒ 已经到源侧最早一根
    if (batch.length < take) break;
    endTime = Number(batch[0][0]) - 1;
  }
  if (!rows.length) throw new Error('币安返回空');
  const isDaily = interval === '1d' || interval === '1w' || interval === '1M';
  const step = BN_INTERVAL_MS[interval] || 0;
  return rows.map((r) => {
    const openMs = Number(r[0]);
    const t = isDaily
      ? new Date(openMs).toISOString().slice(0, 10)
      // 分钟：开盘时刻 + 一个周期 = 结束时刻，再转北京时间
      : new Date(openMs + step + 8 * 3600 * 1000).toISOString().slice(0, 16).replace('T', ' ');
    return { t, o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] };
  }).filter((b) => b.o > 0 && b.c > 0);
}

/**
 * 该标的在指定周期上的候选取数源（**按优先级排序**）。
 *
 * ⚠ 顺序不是全局统一的，而是**按品种**定的：
 *   · 组合大宗（伦敦金/银/布伦特）：**新浪外盘优先**（实测 XAG 5187 根 / XAU 5186 根 /
 *     OIL 2587 根，都从 2006~2016 起），东财（122.XAG / 112.B00Y / 101.GC00Y）次之；
 *   · 上海金：东财优先（`118.AU9999` 2004 起 5552 根）→ 上金所官网（2016 起 2391 根）；
 *   · 指数：东财优先（lmt 无上限）→ 新浪 CN（仅 10 个 CN 指数）→ 腾讯（封顶 1000 根）。
 *
 * @returns {{name:string, run:() => Promise<object[]>}[]}
 */
/**
 * 纳指官网只在「要大历史」时插到源链最前面。
 * 它一次请求就回全量日线（COMP 10,658 根 / 约 1 MB 未压缩、190 KB gzip），
 * 而 update-kline-last 每小时只要最后 1 根（limit=5）—— 那种场景让它排最后兜底。
 */
const NASDAQ_LONG_LIMIT = 1000;

function klineProviders(idx, period, limit) {
  const P = [];
  const klt = EM_KLT[period];
  // 东财 / 腾讯对 A 股指数给的是「手」，其余市场（港股/美股/外汇…）本来就是股或无成交量
  const volUnit = idx.market === 'CN' ? 'lot' : 'share';

  const pushSinaGlobal = () => P.push({
    name: '新浪外盘',
    run: async () => {
      const daily = await sinaGlobalDaily(idx.sinaGlobal);
      if (period === '1d') return daily.slice(-limit);
      if (period === '1w') return aggregateBars(daily, 'week').slice(-limit);
      if (period === '1M') return aggregateBars(daily, 'month').slice(-limit);
      // ⚠ 新浪外盘**只有日线**（Weekly/Min 接口都返回 __ERROR）⇒ 分钟周期明确不支持，
      //   绝不能拿日线糊弄成分钟K（前端 2026-10-30 就踩过这个坑：把月K 当 5 分钟画出来）。
      throw new Error(`新浪外盘不支持周期 ${period}`);
    },
  });

  const pushSinaFx = () => P.push({
    name: '新浪外汇',
    run: async () => {
      if (!idx.sinaFx) throw new Error('新浪外汇无该标的');
      // 分钟：getMinKLine（scale 1/5/15/30/60，实测 5 个交叉盘全部可用）
      const scale = SINA_SCALE[period];
      if (scale && scale <= 60) {
        return sinaFxMinute(idx.sinaFx, scale, limit, idx.fxUnit || 1);
      }
      const daily = await sinaFxDaily(idx.sinaFx, idx.fxUnit || 1);
      if (period === '1d') return daily.slice(-limit);
      if (period === '1w') return aggregateBars(daily, 'week').slice(-limit);
      if (period === '1M') return aggregateBars(daily, 'month').slice(-limit);
      throw new Error(`新浪外汇不支持周期 ${period}`);
    },
  });

  const pushSge = () => P.push({
    name: '上金所官网',
    run: async () => {
      const daily = await sgeDaily(idx.sge);
      if (period === '1d') return daily.slice(-limit);
      if (period === '1w') return aggregateBars(daily, 'week').slice(-limit);
      if (period === '1M') return aggregateBars(daily, 'month').slice(-limit);
      throw new Error(`上金所不支持周期 ${period}`);
    },
  });

  const pushEm = () => P.push({
    name: '东方财富',
    volUnit,
    run: async () => {
      if (!idx.secid) throw new Error('东财无该标的');
      if (!klt) throw new Error(`东财不支持周期 ${period}`);
      const j = await emGetJSON(
        `/api/qt/stock/kline/get?secid=${idx.secid}&klt=${klt}&fqt=1&lmt=${limit}&end=20500101&${KL_FIELDS}`,
        { hosts: KLINE_HOSTS, cacheTtlMs: 3 * 3600 * 1000, cacheTag: `k${klt}`, timeout: 15000 }
      );
      const rows = j?.data?.klines || [];
      if (!rows.length) throw new Error('东财返回空');
      // 东财行：日期,开,收,高,低,量,额,振幅
      return rows.map((r) => {
        const p = String(r).split(',');
        return { t: p[0], o: +p[1], c: +p[2], h: +p[3], l: +p[4], v: +p[5] };
      });
    },
  });

  const pushSina = () => P.push({
    name: '新浪财经',
    run: async () => {
      if (!idx.sina) throw new Error('新浪无该标的');
      const scale = SINA_SCALE[period];
      if (!scale) throw new Error(`新浪不支持周期 ${period}`);
      const url = `https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/` +
        `CN_MarketData.getKLineData?symbol=${idx.sina}&scale=${scale}&ma=no&datalen=${limit}`;
      const d = await get(url, { headers: { Referer: 'https://finance.sina.com.cn/' } });
      const arr = JSON.parse(d);
      if (!Array.isArray(arr) || !arr.length) throw new Error('新浪返回空数据');
      return arr.map((b) => ({
        t: b.day, o: +b.open, h: +b.high, l: +b.low, c: +b.close, v: +b.volume,
      }));
    },
  });

  const pushTx = () => P.push({
    name: '腾讯行情',
    volUnit,
    run: async () => {
      // ⚠ idx.tx 可能为 null（组合标的里没腾讯代码的）⇒ 必须先判空，
      //   否则 `idx.tx.startsWith` 会抛 TypeError，把真正的失败原因盖掉。
      if (!idx.tx) throw new Error('腾讯无该标的');
      // ⚠ 腾讯在 n>1000 时**直接返回空**（实测 2026-10-29）→ 必须 clamp，
      //   否则周K 要 1821 根时腾讯整条路径返回空。
      const n = Math.min(limit, 1000);
      // ⚠ 主机用 ifzq.gtimg.cn（不带 web. 前缀，与前端一致）
      const ep = idx.tx.startsWith('us')
        ? 'https://ifzq.gtimg.cn/appstock/app/usfqkline/get'
        : 'https://ifzq.gtimg.cn/appstock/app/fqkline/get';
      const url = `${ep}?param=${idx.tx},${TX_PERIOD[period]},,,${n},qfq`;
      const j = JSON.parse(await get(url, { headers: { Referer: 'https://gu.qq.com/' } }));
      const d = j?.data?.[idx.tx];
      // ⚠ 周/月不能写死 qfqday||day —— 实测腾讯的键是 week / month（不带 qfq 前缀），
      //   写死会导致周K/月K 取不到数据。
      const arr = d?.['qfq' + TX_PERIOD[period]] || d?.[TX_PERIOD[period]];
      if (!Array.isArray(arr) || !arr.length) throw new Error('腾讯返回空数据');
      // 腾讯字段顺序：日期, 开盘, 收盘, 最高, 最低, 成交量
      return arr.map((b) => ({
        t: b[0], o: +b[1], c: +b[2], h: +b[3], l: +b[4], v: +b[5],
      }));
    },
  });

  const pushNasdaq = () => P.push({
    name: '纳斯达克官网',
    volUnit: 'share',
    run: async () => {
      if (!idx.nasdaq) throw new Error('纳斯达克无该标的');
      // 只做日线；周/月由本模块用该日线聚合。分钟明确不支持（官网只有当日 1 分钟）。
      return nasdaqKline(idx.nasdaq, period, limit);
    },
  });

  const pushBinance = () => P.push({
    name: '币安',
    run: async () => {
      if (!idx.binance) throw new Error('币安无该标的');
      const iv = BN_KLT[period];
      if (!iv) throw new Error(`币安不支持周期 ${period}`);
      return binanceKlines(idx.binance, iv, limit);
    },
  });

  // 期货（minuteOnly）：只有东财分钟级。日/周/月**明确拒绝**而不是静默降级 ——
  //   否则 fetchKline('nq','1d') 会拿到东财那条「北京 07:00 切日 + 无量 + 换月跳空」的序列，
  //   被 collect / update-kline-full 当成指数日线写盘（见 PORTFOLIO_KLINE 的 nq 注释）。
  if (idx.minuteOnly) {
    const dailyPeriod = period === '1d' || period === '1w' || period === '1M';
    if (dailyPeriod) throw new Error(`${idx.key} 只提供分钟级 K 线（不做日/周/月定稿）`);
    pushEm();
    return P;
  }

  if (idx.binance) { pushBinance(); return P; }
  if (idx.sinaGlobal) {
    pushSinaGlobal();
    // xau 的东财 secid 只用于分钟：日/周/月继续由新浪外盘提供。
    // ⚠ 不能让东财参与日线 —— update-kline-full 用 longest=true 取「根数最多」，
    //   东财 8961 根会顶掉新浪 5183 根，把日线源悄悄换掉（虽然同一条线，但口径变了）。
    const dailyPeriod = period === '1d' || period === '1w' || period === '1M';
    if (!(idx.emMinuteOnly && dailyPeriod)) pushEm();
  }
  else if (idx.sge) { pushEm(); pushSge(); }
  else if (idx.sinaFx) {
    // ⚠ 顺序按周期分开，不能一刀切（2026-11-21）：
    //   · **分钟**：新浪第一、东财兜底。浏览器连不上东财（socket 级拒绝），
    //     只能走新浪 JSONP；服务端若拿东财当第一源，同一张图会出现
    //     「直连成功看新浪、直连失败看东财快照」两套口径。
    //   · **日/周/月**：东财第一、新浪兜底。东财 119.* 有 7000+ 根历史，
    //     新浪日线短得多 —— 把日线换成新浪等于把历史砍掉一半。
    //   · 人民币交叉盘（secid=null）只走新浪，pushEm 会直接抛「东财无该标的」，所以判空跳过。
    const isDailyPeriod = period === '1d' || period === '1w' || period === '1M';
    if (isDailyPeriod) {
      if (idx.secid) pushEm();
      pushSinaFx();
    } else {
      pushSinaFx();
      if (idx.secid) pushEm();
    }
  }
  else if (idx.market === 'HK') {
    // ── 港股：只留东财，不注册新浪/腾讯（2026-11-22）──
    // 腾讯 hkHSI/hkHSTECH 的 day[5] 是**成交额（港元）**，不是成交量：
    // 2026-11-20 恒指东财 f56=14,565,080,064 股、腾讯=270,299,646,695（18.56 倍，
    // 恒生科技 34.88 倍）。倍数就是当日「每股均价」，不是手/股那种固定 100 倍换算。
    // 两者混写会把同一张图的量能柱在「股 ↔ 港元」之间整段翻转，且无法用系数归一
    // （成交额 ÷ 成交量 = 价格，逐日不同）⇒ 港股只留东财；东财不可达时由 fetchKline
    // 抛错「K线不可得」，上层写盘脚本据此**不写**，绝不会退化成写空或写成交额。
    // 新浪 HK 的 K 线接口本来就返回 null（见 INDICES 注释），注册了也只会多一条失败日志。
    pushEm();
  }
  else {
    // ── 美股：纳指官网补历史（2026-12-09）──
    // 只有 ixic / ndx / sox 挂了 idx.nasdaq（道指、标普官网没有符号，仍只走东财/腾讯）。
    // 插队条件 = 「要的是大历史」(limit >= 1000) 且是日/周/月：
    //   · 纳指官网一次就返回**全量** 1 MB（COMP 10,658 根），而日常只要最后几根
    //     （update-kline-last 用 limit=5）⇒ 那种场景排在最后兜底，别每小时拉 1 MB；
    //   · 东财/腾讯排在它后面：纳指官网**对指数不给成交量**（volume="--"），
    //     量能靠 kline-guard 的 preserveVolumes 从旧文件里保住，不依赖这两个源。
    const dailyPeriod = period === '1d' || period === '1w' || period === '1M';
    const wantsLongHistory = Number(limit) >= NASDAQ_LONG_LIMIT;
    if (idx.nasdaq && dailyPeriod && wantsLongHistory) {
      pushNasdaq();
      pushEm();
      pushSina();
      pushTx();
    } else {
      pushEm();
      pushSina();
      pushTx();
      if (idx.nasdaq && dailyPeriod) pushNasdaq();
    }
  }
  return P;
}

/**
 * 取单个指数的 K 线，归一化为 {t,o,h,l,c,v}
 * @param {string} key   指数 key
 * @param {string} period 1d/1w/1M/5m/30m/60m
 * @param {number} limit 根数
 * @param {object} [opts]
 * @param {boolean} [opts.longest]  true = **所有源都跑，取根数最多的那份**；
 *        用于「全量日K」文件（要的是尽可能长的历史，不是第一个能返回的源）。
 *        ⚠ 默认（false）保持**顺序链、先成功先返回**：日常采集每天要跑 21×3 次请求，
 *        每个源都试一遍会明显加重限流压力。
 */
async function fetchKlineRaw(key, period = '1d', limit = 250, opts = {}) {
  const idx = klineTarget(key);
  if (!idx || !klineAvailable(key)) throw new Error(`${key} 暂无可用 K 线数据源`);
  const providers = klineProviders(idx, period, limit);
  if (!providers.length) throw new Error(`${key} 暂无可用 K 线数据源`);

  if (opts.longest) {
    const settled = await Promise.allSettled(providers.map((p) => p.run()));
    let best = null;
    settled.forEach((r, i) => {
      if (r.status !== 'fulfilled' || !r.value || !r.value.length) return;
      const bars = normalizeVolume(r.value, providers[i].volUnit);
      if (!best || bars.length > best.bars.length) {
        best = { name: providers[i].name, bars };
      }
    });
    if (!best) {
      const why = settled.map((r, i) =>
        `${providers[i].name}(${r.status === 'rejected' ? String(r.reason?.message || r.reason).slice(0, 60) : '空'})`
      ).join('；');
      throw new Error(`K线不可得：${why}`);
    }
    klineSource = best.name;
    return best.bars;
  }

  const errors = [];
  for (const p of providers) {
    try {
      const bars = normalizeVolume(await p.run(), p.volUnit);
      if (!bars || !bars.length) throw new Error('返回空');
      klineSource = p.name;
      return bars;
    } catch (err) {
      errors.push(`${p.name}失败(${String(err.message).slice(0, 80)})`);
    }
  }
  throw new Error(`K线不可得：${errors.join('；')}`);
}

/**
 * K 线取数出口（唯一）。
 *
 * 2026-12-12：出口层统一键序，只此一处。各 provider 落的键序本来就不同
 * （新浪外汇 t,o,l,h,c、上金所 t,o,c,l,h、东财 t,o,h,l,c…），而写盘侧
 * 用的是规范键序 t,o,c,h,l,v,z —— 只要有一个调用方拿到源端原生键序直接写，
 * 就会和别的写盘路径互为翻转：数值一根没变，整个文件照样重写。
 * 见 docs/kline-churn-review.md（本周 10 次翻转提交 4,009,399 行）。
 *
 * 这里**只改键序**：不增删根数、不动任何数值、不加字段；紧凑数组行原样返回。
 * 新闻/报价等非 K 线取数不经过本函数。
 */
export async function fetchKline(key, period = '1d', limit = 250, opts = {}) {
  return canonicalBars(await fetchKlineRaw(key, period, limit, opts));
}

export const SOURCES = [
  { id: 'wallstreetcn', label: '华尔街见闻', run: wallstreetcn },
  { id: 'eastmoney', label: '东方财富', run: eastmoneyNews },
  { id: 'sina', label: '新浪财经', run: sinaFinance },
  {
    id: 'chinanews',
    label: '中新网财经',
    run: rssSource({
      name: '中新网',
      channel: '国内财经',
      url: 'https://www.chinanews.com.cn/rss/finance.xml',
      // 备选入口按序降级：finance.xml（财经）→ scroll-news.xml（滚动）→ importnews.xml（要闻）
      // 三个入口 2026-10-29 本机实测全部 200（16.5KB / 16.5KB / 14.8KB）
      urls: [
        'https://www.chinanews.com.cn/rss/finance.xml',
        'https://www.chinanews.com.cn/rss/scroll-news.xml',
        'https://www.chinanews.com.cn/rss/importnews.xml',
      ],
      limit: 30,
      tag: '国内',
      // 之前 retries=0：一次瞬时网络抖动就记 fetch failed，源被判死
      retries: 2,
      timeout: 20000,
    }),
  },
  { id: 'pbc', label: '中国人民银行', run: pbcNews, windowed: false },
  {
    id: 'fed',
    label: '美联储',
    windowed: false,
    run: rssSource({
      name: '美联储',
      channel: '政策/利率',
      // 2026-12-05：press_all.xml 在云端 runner 上偶发 HTTP 404（25 天内 12/1619 轮 = 0.7%，
      // 同一轮 ecb 等其它境外源全部正常，前后 15 分钟的轮次也都 200）。
      // 站点既未下线也未改路径：feeds.htm 仍列出该 feed，本机实测 200 / 14.5 KB / 20 条。
      // ⇒ 这是该 URL 在边缘节点上的粘性 404（同一 runner 其它源不受影响），不是源站变更。
      url: 'https://www.federalreserve.gov/feeds/press_all.xml',
      // 兜底：官方 5 个分频道 feed 的并集。press_all 本身就是这 5 类的合集，
      // 实测并集对 press_all 首页 20 条覆盖 20/20（并集自身 75 条 / 15 条每类）。
      unionUrls: [
        'https://www.federalreserve.gov/feeds/press_monetary.xml',
        'https://www.federalreserve.gov/feeds/press_bcreg.xml',
        'https://www.federalreserve.gov/feeds/press_orders.xml',
        'https://www.federalreserve.gov/feeds/press_enforcement.xml',
        'https://www.federalreserve.gov/feeds/press_other.xml',
      ],
      limit: 30,
      tag: '央行',
      retries: 1,
    }),
  },
  {
    id: 'ecb',
    label: '欧洲央行',
    windowed: false,
    run: rssSource({
      name: '欧洲央行',
      channel: '政策/利率',
      url: 'https://www.ecb.europa.eu/rss/press.html',
      limit: 20,
      tag: '央行',
      retries: 1,
    }),
  },
  {
    id: 'stats',
    label: '国家统计局',
    windowed: false,
    // 该源在 GitHub 美国节点上常需 12-15 秒，本机只要 5-7 秒，
    // 原 15 秒超时在 Actions 上会被判定失败，这里放宽并允许重试
    run: rssSource({
      name: '国家统计局',
      channel: '官方数据',
      url: 'https://www.stats.gov.cn/sj/zxfb/rss.xml',
      limit: 25,
      tag: '中国宏观',
      timeout: 30000,
      retries: 1,
      // 2.13.7：该站 RSS 是 500 条 / 4.5 MB 的未压缩全文（每条 description+content 各存一遍，
      // 约 9KB/条），且忽略 Accept-Encoding: gzip。云端单轮中位 22.7s、p90 48.5s，
      // 贴着 30s 单次预算 ⇒ 27% 的成功轮落在 24-30s 临界带，另有 14 次拉到一半被断。
      // 站点支持 Range（实测 206 / bytes 0-524287/4498886），取 384KB ≈ 44 条 > limit 25，
      // 把传输量砍到 1/12；被截断的尾条由 dropTrailingPartialItem 丢弃。
      // Range 被忽略时退回 200 全文，行为与改动前完全一致。
      maxBytes: 393216,
      // pubDate 无时区（`2026-11-04 09:30:00`），必须按北京时间解释：
      // 否则云端 UTC runner 会把 09:30 当成 09:30Z，前端再 +8 显示成 17:30。
      tz: 'Asia/Shanghai',
    }),
  },
];

export { stableId, stripTags, rssSource };
