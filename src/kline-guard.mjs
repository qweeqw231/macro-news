// src/kline-guard.mjs
// 2.4.10：K 线「短序列覆盖长序列」守卫（纯函数、无 IO）。
//
// 背景：2026-11-04 04:19 的日更把 dji_1w 从 1821 根压到 910、hsi_1w 1821→1000、
// spx/ixic/hs_tech/bse50 等也被更短的源结果覆盖；a500_1w、a500_1M 则被 111/27 根覆盖。
// 根因：各写盘脚本只判断「内容是否变化」，不比较新旧文件的长度与起点。
//
// 规则：
//   · 新结果为空 → reject
//   · 新结果首根晚于现有首根且根数更少 → reject(shorter)，保留现有
//   · 新结果 >= 现有根数、包含现有全部时间键、末根不倒退 → accept
//   · 其它情况（缺中间段 / 首根更晚但数量够）→ merge（按时间键 union，去重）
// 兼容对象行 {t,...} 与紧凑数组行 [t,...]。

// ── 2.18.0：仅收盘（closeOnly）bar ──
//
// 背景：新浪长历史接口对 2005 年底之前的中证指数只返回 `open/high/low="0.000"`、
//   `volume="0"`，只有 close 有效（a100 726 根 / 2003-01-02~2005-12-30，
//   csi300 721 根 / 2002-01-04~2004-12-31，周/月同理）。其他源都补不到该区间（已实测），
//   所以**不造值**：这类 bar 保留，但必须带标记进库，前端才能按「只有收盘」画，
//   而不是把 0 当真实最高/最低把 y 轴拉平。
//
// 标记格式（两种行都要认）：
//   · 对象行 {t,o,c,h,l,v} → `z: 1`
//   · 紧凑数组行 [t,o,c,h,l,v] → 第 7 位 `1`（即 [t,o,c,h,l,v,1]）
//
// 判定：o=h=l=0 且 close 有效（> 0）。这是「源侧没有开高低」的唯一判据；
//   close 也缺失（=0）的 bar 不是 closeOnly，它根本无效，不该被原谅。
export const CLOSE_ONLY_FLAG = 1;

/** 是否为「仅收盘」bar（已标记或符合 o=h=l=0 的特征都算） */
export function isCloseOnlyBar(b) {
  if (Array.isArray(b)) {
    if (b[6] === CLOSE_ONLY_FLAG || b[6] === true) return true;
    return +b[1] === 0 && +b[3] === 0 && +b[4] === 0 && +b[2] > 0;
  }
  if (!b) return false;
  if (b.z === CLOSE_ONLY_FLAG || b.z === true) return true;
  return +b.o === 0 && +b.h === 0 && +b.l === 0 && +b.c > 0;
}

/** 给一根 bar 补/去标记（返回新对象，不改入参） */
export function markCloseOnly(b) {
  const z = isCloseOnlyBar(b);
  if (Array.isArray(b)) {
    if (z) return b.length > 6 ? b.slice() : [...b, CLOSE_ONLY_FLAG];
    if (b.length <= 6) return b;
    return b.slice(0, 6);
  }
  const { z: _drop, ...rest } = b || {};
  return z ? { ...rest, z: CLOSE_ONLY_FLAG } : rest;
}

/**
 * bar 对象的规范键序：写盘顺序与 `changed` 比对口径都以它为准。
 * 数组行（老格式 [t,o,c,h,l,v,z]）原样保留，不受影响。
 */
export const BAR_KEY_ORDER = ['t', 'o', 'c', 'h', 'l', 'v', 'z'];

/**
 * 按固定键序重建 bar 列表（未知键排在规范键之后，不丢字段）。
 *
 * 2026-12-04 实测事故：上海金切到上金所官网兜底时，源端把 h/l 两个字段的顺序对调，
 * 数值完全一致；而写盘前的 `changed` 是 `JSON.stringify(bars)` 全量比对 ⇒ 键序差异
 * 被判成「有更新」，于是写盘并把 generatedAt / openRefreshedAt 刷成当下，
 * 末根却一根没动（前端随即显示「快照 23:10 · 已滞后 X 分钟」，其实是 20:19 的旧值）。
 * 比对前统一规范化即可：键序、数字文本格式都不再算更新。
 */
export function canonicalBars(bars) {
  return (Array.isArray(bars) ? bars : []).map((b) => {
    if (!b || typeof b !== 'object' || Array.isArray(b)) return b;
    const out = {};
    for (const k of BAR_KEY_ORDER) if (k in b) out[k] = b[k];
    for (const k of Object.keys(b)) if (!(k in out)) out[k] = b[k];
    return out;
  });
}

/**
 * 规范化后比对是否**真的**有内容变化（键序/字段顺序不算）。
 * 写盘路径必须用它：返回 false 时既不写盘，也不刷新 generatedAt / openRefreshedAt。
 */
export function barsChanged(oldBars, newBars) {
  return JSON.stringify(canonicalBars(newBars)) !== JSON.stringify(canonicalBars(oldBars));
}

/**
 * 写库前统一打标：把「o=h=l=0 且只有收盘」的 bar 显式标记。
 * 写库路径必须调它 —— 不允许这类 bar 静默当正常 bar 进库（防回归）。
 * @returns {{bars: Array, count: number}} count = 标记/命中的 closeOnly 根数
 */
export function markCloseOnlyBars(bars) {
  const list = Array.isArray(bars) ? bars : [];
  let count = 0;
  const out = list.map((b) => {
    if (!isCloseOnlyBar(b)) return markCloseOnly(b);
    count++;
    return markCloseOnly(b);
  });
  return { bars: out, count };
}

/** 时间键：对象行取 t，数组行取 [0] */
export function barTime(b) {
  if (Array.isArray(b)) return String(b[0]);
  return String((b && b.t) || '');
}

/** 成交量：对象行 v，数组行 [5] */
export function barVolume(b) {
  if (Array.isArray(b)) return Number(b[5]) || 0;
  return Number((b && b.v)) || 0;
}

function withVolume(b, v) {
  if (Array.isArray(b)) {
    const c = b.slice();
    c[5] = v;
    return c;
  }
  return { ...b, v };
}

/**
 * 成交量保护：incoming 的 0 成交量不得覆盖现有非零成交量。
 * 上金所官网日线没有 volume 字段（全部 v=0），东财有；两者会交替写同一个文件。
 * 只保护成交量，OHLC/时间仍按 incoming 更新。
 */
export function preserveVolumes(existing, incoming) {
  const oldVol = new Map((existing || []).map((b) => [barTime(b), barVolume(b)]));
  return (incoming || []).map((b) => {
    if (barVolume(b) > 0) return b;
    const v = oldVol.get(barTime(b));
    return v > 0 ? withVolume(b, v) : b;
  });
}

/** 按时间键 union；同键用 incoming 覆盖（更新值），结果按时间升序 */
export function mergeBars(existing, incoming) {
  const map = new Map();
  for (const b of existing || []) map.set(barTime(b), b);
  for (const b of incoming || []) map.set(barTime(b), b);
  return [...map.values()].sort((a, b) => (barTime(a) < barTime(b) ? -1 : 1));
}

/**
 * 增量 upsert：把 incoming 的时间键覆盖到现有序列上，并保留非零成交量。
 * 用于「只刷新最后 N 根」的路径（scripts/update-kline-last.mjs）：
 * incoming 天然比现有序列短，不能直接走 decideBars（会被判成 shorter 而整体拒绝）。
 */
export function upsertBars(existing, incoming) {
  const old = Array.isArray(existing) ? existing : [];
  return mergeBars(old, preserveVolumes(old, incoming));
}

/**
 * 港股量级自检（2026-11-22）：同一天的两份成交量相差 8~80 倍 ⇒ 判为「混了口径」而拒写。
 *
 * 为什么是 8~80 而不是固定倍数：
 *   港股东财 f56 是**成交量（股）**，腾讯 day[5] 是**成交额（港元）**。
 *   两者的比值 = 成交额 ÷ 成交量 = 当日**每股均价**（港元/股），随行情逐日变化，
 *   不存在手/股那种固定 100 倍换算 —— 所以只能用「均价」的合理区间来判别。
 *   2026-11-20 实测：恒生指数 270,299,646,695 / 14,565,080,064 = 18.56；
 *   恒生科技 72,568,092,053 / 2,080,262,608 = 34.88；
 *   历史区间大致恒指 13~20、恒生科技 32~48（港股指数成分股均价 10~50 港元量级）。
 *   ⇒ 取 8~80 作为「明显是均价、而不是同口径波动」的外包络：
 *     正常同口径的日间波动（通常 <2 倍）远在区间内，成交额/成交量则必然落在其中。
 *   反向（新值只有旧值的 1/8~1/80）同样拒绝：谁被写成成交额并不确定，
 *   可能是旧文件、也可能是这次的新结果。
 *
 * 只比较**双方都已收盘定稿**的同一天：
 *   最新一根（新旧序列里时间最大的那一天）在盘中更新时还没走完，
 *   09:35 的成交量可能只有全天的 1/20 —— 拿它比会误杀正常更新，故跳过。
 *
 * @returns {{t:string, oldV:number, newV:number, ratio:number}|null}
 *   命中返回首个异常日的明细（ratio = newV/oldV），否则 null。
 */
export const HK_VOLUME_RATIO_MIN = 8;
export const HK_VOLUME_RATIO_MAX = 80;

export function hkVolumeScaleVerdict(existing, incoming) {
  const old = Array.isArray(existing) ? existing : [];
  const inc = Array.isArray(incoming) ? incoming : [];
  if (!old.length || !inc.length) return null;
  const oldMap = new Map(old.map((b) => [barTime(b), b]));
  // 新旧序列里时间最大的那一天可能仍在走，不参与比较
  const lastOld = barTime(old[old.length - 1]);
  const lastNew = barTime(inc[inc.length - 1]);
  const skipKey = lastOld > lastNew ? lastOld : lastNew;
  for (let i = inc.length - 1; i >= 0; i--) {
    const b = inc[i];
    const k = barTime(b);
    if (k === skipKey) continue;
    const o = oldMap.get(k);
    if (!o) continue;
    const newV = barVolume(b);
    const oldV = barVolume(o);
    if (!(newV > 0) || !(oldV > 0)) continue;
    const ratio = newV / oldV;
    if (
      (ratio >= HK_VOLUME_RATIO_MIN && ratio <= HK_VOLUME_RATIO_MAX) ||
      (ratio >= 1 / HK_VOLUME_RATIO_MAX && ratio <= 1 / HK_VOLUME_RATIO_MIN)
    ) {
      return { t: k, oldV, newV, ratio };
    }
  }
  return null;
}

/**
 * 2.14.1：左端缺失（源侧历史起点后移）的并集合并判据。
 *
 * 背景：新浪外盘日线的起点从 2006-11-10 后移到 2006-11-13，聚合出的 xau_1w
 * 比现有文件少最左 4 周。这不是「源端残缺」，只是**起点变了**；直接拒绝会让周 K 永久停更，
 * 直接用新序列覆盖又会丢掉旧文件里更早的那几根。所以对「仅左端缺失」走并集。
 *
 * 放行必须同时满足（任何一条不满足都拒绝，reason 互相区分，便于排查）：
 *   1. 重叠区间逐根一致：时间键相同的 bar，OHLC 必须完全相同（不是只比日期）；
 *   2. 新序列右端不落后：newLast >= oldLast；
 *   3. 覆盖率 >= LEFT_MERGE_MIN_COVERAGE：新序列至少保留现有序列的 80%。
 *      ⚠ 这一条是用户要求「源端只回几十根的真短序列仍必须拒绝」的必要条件 ——
 *      一条干净的 30 根尾巴同样满足 1、2，只有覆盖率能把它和「少几周」区分开。
 */
export const LEFT_MERGE_MIN_COVERAGE = 0.8;

/** 归一化 OHLC（对象行 {t,o,h,l,c} / 数组行 [t,o,c,h,l,v]） */
function normBar(b) {
  if (Array.isArray(b)) {
    return { t: String(b[0]), o: +b[1], c: +b[2], h: +b[3], l: +b[4] };
  }
  return { t: String((b && b.t) || ''), o: +(b && b.o), c: +(b && b.c), h: +(b && b.h), l: +(b && b.l) };
}

/**
 * 2026-11-18：价格精度容差。
 * 源侧对同一根 bar 的报价精度会变（中证指数周线 997.323 → 997.32）、
 * 或者重算历史（开盘价按复权/集合竞价修正）。用精确相等会把整条序列永久判死。
 * 相对容差 1e-5（万分之一），并在小额价格上用绝对值 1e-5 兜底。
 */
export const PRICE_EPS_REL = 1e-5;

const near = (a, b, eps) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));

const sameBarWithin = (a, b, eps) =>
  near(a.o, b.o, eps) && near(a.h, b.h, eps) && near(a.l, b.l, eps) && near(a.c, b.c, eps);

/**
 * @param {Array} old 现有 bars
 * @param {Array} next 本次抓取 bars（起点更晚且更短）
 * @param {{priceEps?:number}} [opts] priceEps = 价格相对容差（默认 PRICE_EPS_REL）
 * @returns {string|null} null = 允许并集；否则返回拒绝原因
 *   · shorter-too-partial     新序列不足现有 80%（源端残缺/只回几十根）
 *   · shorter-right-behind    新序列右端比现有末根更旧
 *   · shorter-no-overlap      新旧序列没有共同时间键
 *   · shorter-overlap-mismatch 重叠区间（除最后一桶外）OHLC 对不上（不是同一序列）
 *
 * ⚠ 2026-11-18 只放宽两处，**没有**放弃「短序列不得覆盖长序列」：
 *   1) 重叠比较用价格精度容差（见 sameBarWithin）；
 *   2) **跳过重叠区间的最后一桶** —— 周/月/分钟的最新一桶在写入时往往还没走完，
 *      下一轮必然被源侧重述（xau_1w 3910.34 → 3879.92），拿它判死会让文件永久冻结。
 *   覆盖率 < 80%、右端倒退、无重叠这三种真正残缺的情形仍然拒绝。
 */
export function leftEdgeVerdict(old, next, opts = {}) {
  const eps = Number.isFinite(opts.priceEps) ? opts.priceEps : PRICE_EPS_REL;
  const list = Array.isArray(old) ? old : [];
  const inc = Array.isArray(next) ? next : [];
  if (!list.length || !inc.length) return 'shorter-no-overlap';
  if (inc.length < list.length * LEFT_MERGE_MIN_COVERAGE) return 'shorter-too-partial';
  if (barTime(inc[inc.length - 1]) < barTime(list[list.length - 1])) return 'shorter-right-behind';
  const oldMap = new Map(list.map((b) => [barTime(b), normBar(b)]));
  let overlap = 0;
  let lastKey = '';
  for (const b of inc) {
    const k = barTime(b);
    if (!oldMap.has(k)) continue;
    overlap++;
    if (k > lastKey) lastKey = k;
  }
  if (!overlap) return 'shorter-no-overlap';
  for (const b of inc) {
    const k = barTime(b);
    const o = oldMap.get(k);
    if (!o || k === lastKey) continue; // 最后一桶可能仍在变，留给并集覆盖
    if (!sameBarWithin(o, normBar(b), eps)) return 'shorter-overlap-mismatch';
  }
  return null;
}

/**
 * @param {Array} existing 现有文件 bars（可为空/未定义）
 * @param {Array} incoming 本次抓取 bars
 * @returns {{action:'accept'|'reject'|'merge', bars:Array, reason:string}}
 */
export function decideBars(existing, incoming) {
  const old = Array.isArray(existing) ? existing : [];
  const next = Array.isArray(incoming) ? incoming : [];
  if (!next.length) return { action: 'reject', bars: old, reason: 'empty' };
  if (!old.length) return { action: 'accept', bars: next, reason: 'no-existing' };

  const oldFirst = barTime(old[0]);
  const newFirst = barTime(next[0]);
  const oldLast = barTime(old[old.length - 1]);
  const newLast = barTime(next[next.length - 1]);
  const oldKeys = new Set(old.map(barTime));
  const newKeys = new Set(next.map(barTime));
  const keepVol = (bars) => preserveVolumes(old, bars);

  // 1) 起点更晚且更短：先看是否「仅左端缺失且重叠一致」⇒ 并集，否则拒绝
  if (newFirst > oldFirst && next.length < old.length) {
    const why = leftEdgeVerdict(old, next);
    if (!why) {
      return { action: 'merge', bars: mergeBars(old, keepVol(next)), reason: 'left-edge-merge' };
    }
    return { action: 'reject', bars: old, reason: why };
  }

  const missingOld = [...oldKeys].some((k) => !newKeys.has(k));

  // 2) 等长/更长、覆盖现有全部时间键、末根不倒退 ⇒ 正常接受
  if (next.length >= old.length && !missingOld && newLast >= oldLast) {
    return {
      action: 'accept',
      bars: keepVol(next),
      reason: next.length > old.length ? 'longer' : 'same-length-newer',
    };
  }

  // 3) 其余：短但末根更新 / 更长但中间有缺口 ⇒ 合并保留历史
  return {
    action: 'merge',
    bars: mergeBars(old, keepVol(next)),
    reason: missingOld ? 'gap-merge' : 'shorter-merge',
  };
}

/**
 * 2026-12-09：历史补全源（目前只有纳指官网）专用的「只往左长、旧值优先」合并。
 *
 * 为什么不走 decideBars：
 *   decideBars 的 `longer` 分支会**用新序列覆盖重叠区间的全部 OHLC**。纳指官网的
 *   历史数据实测有两处硬伤（见 src/nasdaq.mjs 的注释）：2009-11-25 的整根 bar 被抄成
 *   11-27 的值、9·11 停市期用平 bar 填充。若直接覆盖，会把现网（腾讯/东财口径）已经
 *   正确、且用户要求「逐字段一致」的 8,892 根历史静默改错 —— 实测 ixic 会被改掉 193 根收盘
 *   （最大偏差 1.73%）、ndx 18 根、sox 2 根。
 *
 * 所以补历史源只做**追加**：以 incoming 打底、再用现有序列覆盖同键，
 * 重叠区间一律保留现有值，只有旧文件没有的日期才会被写进来。
 * 这样既满足「补历史」，也天然满足「量能不能丢」（现有 bar 原样保留）。
 */
export const HISTORY_EXTENSION_SOURCES = new Set(['纳斯达克官网']);

export function extendHistory(existing, incoming) {
  const old = Array.isArray(existing) ? existing : [];
  const next = Array.isArray(incoming) ? incoming : [];
  if (!next.length) return { action: 'reject', bars: old, reason: 'empty' };
  if (!old.length) return { action: 'accept', bars: next, reason: 'no-existing' };
  const bars = mergeBars(next, old); // old 后写 ⇒ 同键以旧值为准
  const added = bars.length - old.length;
  return {
    action: 'merge',
    bars,
    reason: added > 0 ? `left-extend+${added}` : 'left-extend-none',
  };
}
