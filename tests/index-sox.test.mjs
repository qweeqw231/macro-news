// tests/index-sox.test.mjs
// 2.10.0：费城半导体指数 SOX 接入行情卡 / K 线 / 快照 / 搜索 / Worker。
// 只读仓库文件、不写盘、不联网（数据断言走已生成的 data/ 与 assets/ 快照）。
//
// 几个必须被钉住的事实（都是源侧约束，不是本仓库的选择）：
//   · 东财 secid 是 **251.SOX**，不是 100. 段 —— 251 是另一套海外指数转播市场；
//   · 腾讯 usSOX 为空、新浪 gb_sox 有实时价但**没有日 K**
//     （US_MinKService.getDailyK?symbol=sox 返回 null）⇒ 日/周/月只有一个源；
//   · 日 K **起点 1994-05-04**（2026-12-09 起由纳指官网 SOX 补历史，8,075 根）；
//     东财 251.SOX 的 2026-07-06 只剩重叠段意义，不再决定起点；
//     根数随交易日增长，断言只钉起点与下限，不钉精确根数（否则每天漂移）；
//     不拿 SOXX / SMH 等 ETF 补历史（基金 ≠ 指数）；
//   · 分钟 K 由服务端预生成，快照 am/pm 与 dji/ixic/spx **完全同口径**。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INDICES } from '../src/sources.mjs';
import { snapshotTargets } from '../src/snapshot.mjs';

// 2.12.1：行情条数不写死，直接与代码里的目标清单对齐（加标的/加 ETF 会自己长大）。
const TARGET_COUNT = snapshotTargets('am').length;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const json = (rel) => JSON.parse(read(rel));
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

test('INDICES：sox 走东财 251.SOX，落 US 组，紧邻 spx 之后', () => {
  const i = INDICES.findIndex((x) => x.key === 'sox');
  assert.ok(i >= 0, '缺少 sox');
  const s = INDICES[i];
  assert.equal(s.name, '费城半导体指数');
  assert.equal(s.market, 'US');
  assert.equal(s.secid, '251.SOX');
  assert.equal(s.sina, null, 'sox 不应挂新浪（gb_sox 只有实时价，没有日 K）');
  assert.equal(s.tx, null, 'sox 不应挂腾讯（usSOX 为空）');
  assert.equal(INDICES[i - 1].key, 'spx', 'sox 应紧跟在 spx 之后');
  // 2.15.0 起 INDICES 末尾并入了外汇（dxy / usdcny），之后还会继续加标的。
  // 总数不写死：只钉「至少 23 个非外汇指数」与「外汇确实进了同一张表」这两个不变量，
  // 与 tests/worker-indices.test.mjs 的 Worker 逐项一致性断言互补。
  assert.ok(INDICES.filter((x) => x.market !== 'FX').length >= 23, '非外汇指数至少 23 个');
  assert.ok(INDICES.filter((x) => x.market === 'FX').length >= 2, '外汇标的应并入 INDICES');
  // 落在 US 组内：前后邻居都是 US（或本组边界）
  assert.equal(INDICES[i - 1].market, 'US');
});

test('前端与 Worker：卡片 / 代码 / 搜索都认识 sox', () => {
  const market = read('assets/market.js');
  assert.ok(
    market.includes("{ key: 'sox',     secid: '251.SOX',  market: 'US', name: '费城半导体指数' }"),
    'market.js META 缺少 sox'
  );

  const app = read('assets/app.js');
  assert.ok(app.includes("sox: 'SOX'"), 'app.js CODE_MAP 缺少 SOX');
  assert.ok(app.includes("sox: '费城 半导体 芯片 费半 phlx semiconductor sox'"), 'app.js 搜索别名缺少 sox');

  const worker = read('worker/worker.js');
  assert.ok(worker.includes("sox: { secid: '251.SOX', market: 'US' }"), 'worker.js 缺少 sox');
});

test('快照：am / pm 都包含 sox，且与 dji/ixic/spx 同口径（不单独剔除）', () => {
  for (const session of ['am', 'pm']) {
    const keys = snapshotTargets(session).map((x) => x.key);
    for (const k of ['dji', 'ixic', 'spx', 'sox']) {
      assert.ok(keys.includes(k), `${session} 快照缺少 ${k}`);
    }
  }
  // US 组不是「印度那种」特例：pm 里没有任何按 key 的单点剔除
  const src = read('src/snapshot.mjs');
  assert.ok(!/key\s*===\s*'sox'/.test(src), 'snapshot.mjs 不应为 sox 写单独分支');
});

test('K 线：日 K 起点 1994-05-04（纳指官网补历史），周 / 月 / 全量只钉下限', () => {
  const d = json('data/kline/sox.json');
  assert.equal(d.name, '费城半导体指数');
  assert.equal(d.market, 'US');
  assert.equal(d.period, '1d');
  // 2026-12-09：历史改由纳指官网（SOX）补 —— 有效日线 1994-05-04 起 8,075 根，
  //   东财 251.SOX 的 2026-07-06 只在重叠段里（不再决定起点）。
  //   1994 之前官网回的是「常量 479.49 + 全 0 开高低」的假数据，适配器已丢弃。
  assert.ok(d.bars.length >= 8000, `日 K 根数不足：${d.bars.length}`);
  assert.equal(d.bars[0].t, '1994-05-04', '日 K 起点应为 1994-05-04');
  const lastDaily = d.bars[d.bars.length - 1].t;
  assert.ok(lastDaily >= '2026-11-06', `日 K 末根过旧：${lastDaily}`);

  const w = json('data/kline/sox_1w.json');
  assert.equal(w.period, '1w');
  assert.ok(w.bars.length >= 1600, `周 K 根数不足：${w.bars.length}`);

  const m = json('data/kline/sox_1M.json');
  assert.equal(m.period, '1M');
  assert.ok(m.bars.length >= 380, `月 K 根数不足：${m.bars.length}`);

  // 全量文件：起点与日 K 一致；末根允许比日 K 落后一天（_full 由另一个脚本生成）
  const full = json('data/kline/sox_full.json');
  assert.ok(full.bars.length >= 8000, `全量根数不足：${full.bars.length}`);
  assert.equal(full.bars[0][0], '1994-05-04');
  const lastFull = full.bars[full.bars.length - 1][0];
  assert.ok(lastFull >= '2026-11-06', `全量末根过旧：${lastFull}`);
  assert.ok(lastFull <= lastDaily, `全量末根不应晚于日 K：${lastFull} > ${lastDaily}`);
});

test('量能：补历史不得抹掉旧成交量（重叠段旧值优先）', () => {
  // 2026-12-09：补历史走 extendHistory（旧值优先），所以判据是「旧文件里有量的根一根都不能变成 0」。
  //   与补历史前对照：ixic.json 8,892 根里 4,959 根有量、首个有量根是 2007-03-19；
  //   补完后根数涨到 10,566，有量根数必须仍是 4,959（只能增加，不能减少）。
  const d = json('data/kline/ixic.json');
  const bar = d.bars.find((b) => b.t === '2007-03-19');
  assert.ok(bar, '缺少 2007-03-19 这根（补历史前 ixic 的首个有量根）');
  assert.equal(Number(bar.v), 1650970016, `补历史把旧量能改了：v=${bar.v}`);
  assert.ok(Number(bar.c) > 0, '该根收盘价不应为 0');
  const nonzero = d.bars.filter((b) => Number(b.v) > 0).length;
  assert.ok(nonzero >= 4959, `有量根数从 4,959 掉到 ${nonzero}`);

  const full = json('data/kline/ixic_full.json');
  const fbar = full.bars.find((b) => b[0] === '2007-03-19');
  assert.ok(fbar && Number(fbar[5]) === 1650970016, `全量文件量能丢失：${fbar && fbar[5]}`);
  assert.ok(full.bars.filter((b) => Number(b[5]) > 0).length >= 4958);

  // 官网对指数的早期段大多不给量 ⇒ 允许 v=0，但不能出现负数/NaN
  for (const b of d.bars) assert.ok(Number.isFinite(Number(b.v)) && Number(b.v) >= 0, `非法成交量 ${b.t}`);
});

test('量能：SOX 补历史反而补进了量（东财 251.SOX 原本整份 v=0）', () => {
  // 东财对 251.SOX 不给成交量（补历史前 sox.json 110 根全是 0）；
  // 纳指官网在 1995-02-22 ~ 2001-03-16 这一段是给了量的，共 945 根。
  const d = json('data/kline/sox.json');
  const withVol = d.bars.filter((b) => Number(b.v) > 0);
  assert.ok(withVol.length >= 900, `有量根数偏少：${withVol.length}`);
  assert.equal(withVol[0].t, '1995-02-22');
  for (const b of d.bars) assert.ok(Number.isFinite(Number(b.v)) && Number(b.v) >= 0, `非法成交量 ${b.t}`);
});

test('分钟 K：5 个周期都由服务端预生成（含 1m，且与月 K 文件名物理隔离）', () => {
  for (const p of ['1m', '5m', '15m', '30m', '60m']) {
    const rel = `data/kline/min/sox_${p}.json`;
    assert.ok(exists(rel), `缺少 ${rel}`);
    const j = json(rel);
    assert.equal(j.key, 'sox');
    assert.equal(j.period, p);
    assert.ok(j.bars.length >= 30, `${p} 根数不足：${j.bars.length}`);
    // 紧凑数组行 [t,o,c,h,l,v]
    assert.equal(j.bars[0].length, 6);
  }
});

test('脚本：sox 已移出短历史白名单，分钟预生成目标仍包含 sox', () => {
  const full = read('scripts/update-kline-full.mjs');
  // 2026-12-09：纳指官网补历史后 SOX 有 8,076 根，不再享有 30 根的放行门槛；
  //   白名单清空 = 它必须和别的标的一样过 MIN_BARS=1050 的校验（收紧，不是放宽）。
  assert.ok(
    /const SHORT_HISTORY_KEYS = new Set\(\[\]\);/.test(full),
    'update-kline-full.mjs 的短历史白名单应清空（sox 已有长历史）'
  );
  assert.ok(
    !/SHORT_HISTORY_KEYS = new Set\(\['sox'\]\)/.test(full),
    'sox 不应再留在短历史白名单里'
  );

  const minute = read('scripts/update-kline-minute.mjs');
  assert.ok(/TARGET_KEYS = \[[\s\S]*?'sox'/.test(minute), 'update-kline-minute.mjs 的 TARGET_KEYS 缺少 sox');
});

test('quotes.json：sox 有价，条数与代码里的标的数量自洽', () => {
  const doc = json('data/quotes.json');
  const q = doc.quotes.find((x) => x.key === 'sox');
  assert.ok(q, 'quotes.json 缺少 sox');
  assert.equal(q.market, 'US');
  assert.ok(q.price > 0, 'sox 价格无效');
  assert.ok(q.price > 1000, `半导体指数价格量级异常：${q.price}`);
  // 总数自洽：与快照目标清单一致（INDICES + ETFS + 组合）
  assert.equal(doc.quotes.length, TARGET_COUNT);
});
