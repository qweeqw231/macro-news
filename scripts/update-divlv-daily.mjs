// scripts/update-divlv-daily.mjs
// 中证红利低波动指数（H30269）日线导出 —— 影子账户「红利低波」腿的数据源
//
// ── 为什么单独一条链路，而不并在 INDICES 里 ──
//   INDICES 里的 key 会同时进报价卡、pm 快照标的表、前端卡片，
//   而这里只服务下游（C:\Work\投资组合研究）的 H30269 需求，不该改动本站页面与快照口径。
//
// ── 为什么不用东财 / akshare ──
//   2026-12-01 实测：push2his / 80.push2 对**本机消费级 IP**做 TLS 层拒绝
//   （requests / urllib / Node undici 全部 RemoteDisconnected，curl 在
//   `remote party requests renegotiation` 后被断链），而 akshare 的
//   index_zh_a_hist 正是走 80.push2(clist) + push2his(kline) ⇒ 本机必定失败。
//   中证指数官网接口本机直连可用，且它才是 H30269 的**原始发布方**，
//   口径比东财转播更权威 ⇒ 作为唯一源，不做多源混用。
//
// 输出：data/kline/divlv.json（与其它 data/kline/<key>.json 同构，含 o/h/l/c/v）
//   由既有的本机采集任务提交并推远端，再由 sync 拉到本地，下游直接读文件即可。
//
// 用法：node scripts/update-divlv-daily.mjs [--dry-run]

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'data', 'kline', 'divlv.json');
const DRY_RUN = process.argv.includes('--dry-run');

const INDEX_CODE = 'H30269';
const INDEX_NAME = '中证红利低波动';
const HISTORY_START = '20050101'; // 该指数 2004-12-31 基日，2005-01-01 起有收盘
const API = 'https://www.csindex.com.cn/csindex-home/perf/index-perf';

function ymd(d = new Date()) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

async function fetchRows() {
  const url = `${API}?indexCode=${INDEX_CODE}&startDate=${HISTORY_START}&endDate=${ymd()}`;
  const res = await fetch(url, {
    headers: {
      // 官网对该接口做 UA/Referer 校验，缺 Referer 会 403
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
        + '(KHTML, like Gecko) Chrome/122.0 Safari/537.36',
      Referer: 'https://www.csindex.com.cn/',
    },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  if (body.code !== '200' || !Array.isArray(body.data)) {
    throw new Error(`接口返回异常：code=${body.code} msg=${body.msg}`);
  }
  return body.data;
}

function toBars(rows) {
  return rows
    .filter((r) => r.tradeDate && r.close != null)
    .map((r) => {
      const o = Number(r.open);
      const h = Number(r.high);
      const l = Number(r.low);
      const c = Number(r.close);
      const t = `${r.tradeDate.slice(0, 4)}-${r.tradeDate.slice(4, 6)}-${r.tradeDate.slice(6, 8)}`;
      const v = Math.round(Number(r.tradingVol) || 0);
      // 2016-06-14 ~ 2018-06-18 这 466 个交易日，官网接口只回收盘价，开/高/低为 null。
      // 仓库约定（2.18.0）：只有收盘的 bar 必须显式打 closeOnly（对象行 z:1），
      // 否则 kline-close-only 的全库防回归会把它当成「未标记的坏 bar」。
      // null 一律落成 0（与紧凑数组行同构），前端按 z 跳过影线/成交量。
      if (o > 0 && h > 0 && l > 0) return { t, o, h, l, c, v };
      return { t, o: 0, h: 0, l: 0, c, v, z: 1 };
    })
    .sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
}

async function readOld() {
  if (!existsSync(OUT_FILE)) return null;
  try {
    return JSON.parse(await readFile(OUT_FILE, 'utf8'));
  } catch {
    return null; // 坏文件按缺失处理，下一次全量重建
  }
}

async function main() {
  const old = await readOld();
  const oldBars = old?.bars ?? [];
  const bars = toBars(await fetchRows());

  // 防回退：接口偶尔只回一小段，别用它覆盖掉已有的长历史
  if (bars.length < 1000) throw new Error(`只取到 ${bars.length} 根，疑似接口截断，拒绝写入`);
  const oldLast = oldBars.at(-1)?.t ?? '';
  const newLast = bars.at(-1)?.t ?? '';
  if (newLast < oldLast) throw new Error(`新数据末日 ${newLast} < 已有 ${oldLast}，拒绝写入`);

  // 已有根 + 新根按日期 upsert（老数据保留，新数据覆盖同日）
  const merged = new Map(oldBars.map((b) => [b.t, b]));
  for (const b of bars) merged.set(b.t, b);
  const outBars = [...merged.values()].sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));

  const changed = JSON.stringify(outBars) !== JSON.stringify(oldBars);
  const doc = {
    key: 'divlv',
    name: INDEX_NAME,
    market: 'CN',
    period: '1d',
    generatedAt: changed || !old ? new Date().toISOString() : old.generatedAt,
    source: '中证指数官网',
    bars: outBars,
  };

  const first = outBars[0]?.t;
  const last = outBars.at(-1)?.t;
  const lastClose = outBars.at(-1)?.c;
  if (!changed) {
    console.log(`[divlv] 无变化：${outBars.length} 根 ${first} ~ ${last}（收盘 ${lastClose}）`);
    return;
  }
  if (DRY_RUN) {
    console.log(`[divlv] dry-run：将写 ${outBars.length} 根 ${first} ~ ${last}（收盘 ${lastClose}）`);
    return;
  }
  await writeFile(OUT_FILE, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  console.log(`[divlv] 已写 ${outBars.length} 根 ${first} ~ ${last}（收盘 ${lastClose}）→ ${OUT_FILE}`);
}

main().catch((err) => {
  console.error(`[divlv] 失败：${err.message}`);
  process.exitCode = 1;
});
