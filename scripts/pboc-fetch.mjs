// scripts/pboc-fetch.mjs
// 中国人行政策层的网络取数（backfill / update 共用；解析与口径在 src/pboc-policy.mjs）。
//
// 源：
//   1. 东财 RPT_ECONOMY_DEPOSIT_RESERVE（人民币法定存准率，2007 起）
//   2. 东财 RPTA_WEB_RATE（LPR 月度，2019-08-20 起；表里含更早的旧口径，解析时过滤）
//   3. 人行公开市场业务交易公告列表 + 详情（隔夜/7 天操作期限与利率）
//   4. 人行公开市场业务公告列表（政策利率/机制调整，仅用于更新时告警提示人工复核）

import { fetchPbcHtml } from '../src/sources.mjs';
import {
  PBOC_URLS, parsePbocList, parsePbocOperations,
} from '../src/pboc-policy.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const EM = 'https://datacenter-web.eastmoney.com/api/data/v1/get';
const LPR_TOKEN = '894050c76af8597a853f5b408b759f5d';

async function getJson(url, { timeout = 30000, retries = 2 } = {}) {
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: ctrl.signal,
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      if (j && j.success === false) throw new Error(j.message || '东财返回 success=false');
      return j;
    } catch (e) {
      last = e;
      if (attempt < retries) await new Promise((res) => setTimeout(res, 800));
    } finally {
      clearTimeout(timer);
    }
  }
  throw last || new Error('fetch failed');
}

/** 东财法定存款准备金率（按生效日升序） */
export async function fetchEmRrrRows() {
  const url = `${EM}?reportName=RPT_ECONOMY_DEPOSIT_RESERVE&columns=ALL`
    + '&pageNumber=1&pageSize=500&sortColumns=TRADE_DATE&sortTypes=1&source=WEB&client=WEB';
  const j = await getJson(url);
  const rows = (j.result && Array.isArray(j.result.data)) ? j.result.data : [];
  if (!rows.length) throw new Error('东财 RRR 返回 0 行');
  return rows.slice().sort((a, b) => String(a.TRADE_DATE_NEW || a.TRADE_DATE).localeCompare(String(b.TRADE_DATE_NEW || b.TRADE_DATE)));
}

/** 东财 LPR / 旧存贷款基准利率全表（2019-08-20 之前行由解析层过滤） */
export async function fetchEmLprRows() {
  let rows = [];
  let pages = 1;
  for (let p = 1; p <= pages && p <= 12; p++) {
    const url = `${EM}?reportName=RPTA_WEB_RATE&columns=ALL&sortColumns=TRADE_DATE&sortTypes=-1`
      + `&token=${LPR_TOKEN}&pageNumber=${p}&pageSize=500&source=WEB&client=WEB`;
    const j = await getJson(url);
    const res = j.result || {};
    if (Array.isArray(res.data)) rows = rows.concat(res.data);
    pages = Number(res.pages) || 1;
  }
  if (!rows.length) throw new Error('东财 LPR 返回 0 行');
  return rows.sort((a, b) => String(a.TRADE_DATE).localeCompare(String(b.TRADE_DATE)));
}

async function fetchPbc(url, { timeout = 25000, retries = 1 } = {}) {
  return fetchPbcHtml(url, {
    headers: { Referer: 'https://www.pbc.gov.cn/' },
    timeout,
    retries,
  });
}

/** 人行公开市场业务交易公告列表（最近 20 条） */
export async function fetchPbocOmoList() {
  const html = await fetchPbc(PBOC_URLS.omoColumn);
  return parsePbocList(html, '125431/125475');
}

/**
 * 最新一笔「隔夜逆回购」交易公告：{t, v, sourceUrl, title}。
 * 从最近列表逐条取详情，找第一条含「隔夜」期限的公告；都没有返回 null。
 */
export async function fetchPbocLatestOvernight({ max = 6 } = {}) {
  const list = await fetchPbocOmoList();
  if (!list.length) throw new Error('人行公开市场业务交易公告列表为空');
  let lastErr = null;
  for (const item of list.slice(0, max)) {
    try {
      const html = await fetchPbc(item.href);
      const parsed = parsePbocOperations(html);
      const hit = parsed.ops.find((op) => op.tenor === '隔夜' && Number.isFinite(op.rate));
      if (!hit) continue;
      return {
        t: parsed.date || item.date,
        v: hit.rate,
        sourceUrl: item.href,
        title: parsed.title || item.title,
        announceDate: item.date,
        ops: parsed.ops,
      };
    } catch (e) {
      lastErr = e;
    }
  }
  if (lastErr) throw lastErr;
  return null;
}

/** 人行公开市场业务公告列表（政策调整/机制调整，最近 16 条） */
export async function fetchPbocBusinessList() {
  const html = await fetchPbc(PBOC_URLS.omoBusinessColumn);
  return parsePbocList(html, '125431/125469');
}

/** 抓一条人行公告详情正文（用于更新时检查新公告是否涉及利率调整） */
export async function fetchPbocPageText(url) {
  const html = await fetchPbc(url);
  const text = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const title = ((/<title>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '').replace(/\s+/g, ' ').trim();
  return { title, text };
}
