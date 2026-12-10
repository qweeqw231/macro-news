// scripts/update-kline-full.mjs
// 生成/更新「服务端预生成的全量日K」：data/kline/<key>_full.json
//
// 为什么需要它（2026-10-29 本机实测）：
//   · 现有 data/kline/<key>.json 只有 **1000 根（4 年）**（日更主体），
//     而「尽可能多的 K 线」要 8752 根（36 年）—— 直连新浪给全量是 977KB / 21 秒；
//   · 直连源走**外网**（本机到新浪约 46 KB/s），Pages 走 **3~6 KB/s**
//     ⇒ 直连并不慢，慢的是 Pages；但直连**会因东财限流而失败**。
//   · 所以服务端预一份全量：**直连失败时照样能给全量**，且不依赖第三方源的可用性。
//
// 格式：**紧凑数组行** [t,o,c,h,l,v]（不是对象行）—— 体积省约 60%：
//   8000 根 ≈ 360KB 原始（gzip 后约 90KB）；对象行会是 1MB+。
//   ⚠ 前端解析见 assets/market.js 的 localFullKline()。
//
// 用法：
//   node scripts/update-kline-full.mjs             # 每天最多更新一次（按 generatedAt 判断）
//   node scripts/update-kline-full.mjs --force     # 强制刷新全部
//   node scripts/update-kline-full.mjs --dry-run   # 只抓不写
//   node scripts/update-kline-full.mjs --only sh_comp
//
// 退出码：0 = 成功（或全部已是最新）；1 = 一个都没成功

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { INDICES, PORTFOLIO_KLINE, fetchKline, getKlineSource } from '../src/sources.mjs';
import { decideBars, extendHistory, HISTORY_EXTENSION_SOURCES, markCloseOnlyBars } from '../src/kline-guard.mjs';
import { acquireKlineLock, releaseKlineLock, lockSkipText } from '../src/kline-lock.mjs';
import { dropUnclosedBars, CAL } from '../src/kline-finalize.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'data', 'kline');

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
};
const FORCE = process.argv.includes('--force');
const DRY = process.argv.includes('--dry-run');
const ONLY = arg('only', '');

// 东财 lmt / 新浪 datalen 都是「给多少给多少」⇒ 给 20000 拿到的就是源侧全量
// （上证 = 8752 根 / 1990-12-19 起，36 年；纳斯达克 = 8865 根 / 1991 年起）。
// 前端直连也是按 20000 要的，两边口径一致。
// ⚠ 2026-10-30 实测：东财 push2his **限流是间歇性的** —— 同一天里先用后被 socket 级拒绝。
//   所以本脚本靠「东财 → 新浪 → 腾讯」的降级链取数，拿不到就跳过（不写残缺文件），
//   下一轮再来。港美日德英韩的标的**只有东财**有长历史 ⇒ 东财被限流时它们这一轮就更新不了。
const LIMIT = 20000;

// 低于这个根数就不写文件：存量的日K 快照是 1000 根，全量文件必须**明显更全**才有意义。
// （北证50 全量 1089 根、科创50 1652 根 —— 都在门槛之上）
const MIN_BARS = 1050;

// 源侧本身就只有短历史的标的：它们的「全量」确实很短，MIN_BARS 不适用。
// ⚠ 2026-12-09：**名单已清空**。原先为 sox（费城半导体）保留的白名单在纳指官网
//   补历史后失去语义 —— SOX 现在有 8,076 根（1994-05-04 起），必须按 MIN_BARS=1050
//   正常校验；若哪天纳指官网取不到、只剩东财 109 根，**就该被拒写**，
//   而不是拿 30 根的门槛把它当「全量」写进去（那正是这个白名单当初想防的反面）。
//   保留常量与机制，留给真正源侧只有短历史的标的。
const SHORT_HISTORY_KEYS = new Set([]);
const SHORT_HISTORY_MIN_BARS = 30;

const today = new Date().toISOString().slice(0, 10);
// 目标 = 全部指数 + 组合标的（minuteOnly 的 nq 除外：期货不做日 K 定稿）
const ALL_TARGETS = [...INDICES, ...PORTFOLIO_KLINE.filter((i) => !i.minuteOnly)];
const list = ONLY ? ALL_TARGETS.filter((i) => i.key === ONLY) : ALL_TARGETS;

console.log(`[update-kline-full] 目标 ${list.length} 个标的 · limit=${LIMIT}${DRY ? '（dry-run）' : ''}`);

let changed = 0;
let skipped = 0;
let failed = 0;
let rejected = 0;
let locked = 0;

for (const idx of list) {
  const file = path.join(OUT_DIR, `${idx.key}_full.json`);
  if (!FORCE && existsSync(file)) {
    try {
      const j = JSON.parse(await readFile(file, 'utf8'));
      if (String(j.generatedAt || '').slice(0, 10) === today) {
        skipped++;
        continue;
      }
    } catch {
      /* 文件损坏 → 重新生成 */
    }
  }
  try {
    // ⚠ longest=true：**所有源都跑，取根数最多的那份**。
    //   全量文件要的是「尽可能长的历史」，而不是「第一个能返回的源」——
    //   组合大宗（伦敦金/银/布伦特）的新浪外盘有 5187/5187/2587 根，
    //   东财的对应 secid 可能短得多，顺序链会把它盖掉。
    const bars = await fetchKline(idx.key, '1d', LIMIT, { longest: true });
    // 太短的说明只拿到某个备源（腾讯 clamp 到 1000），当全量写进去反而误导
    const minBars = SHORT_HISTORY_KEYS.has(idx.key) ? SHORT_HISTORY_MIN_BARS : MIN_BARS;
    if (!bars || bars.length < minBars) {
      throw new Error(`只取到 ${bars ? bars.length : 0} 根，不足 ${minBars} 根，不当全量写`);
    }
    // 2.9.0：全量文件每天 12:18 生成，此时 A股/港股/日韩/上海金都还没收盘。
    // 当天那根 bar 只是午盘值（11-06 恒指 24,533.33 vs 收盘 24,481.86），
    // 一旦被前端当「本地全量」兜底显示，就会被误读成收盘价。
    // 这里按各市场「最近一次已收盘交易日」裁掉未收盘的当天 bar；
    // 次日生成时它自然变成已收盘，重新入列。
    const trimmed = dropUnclosedBars(bars, idx.market, Date.now(), CAL);
    if (trimmed.dropped.length) {
      console.log(`  ✂ ${idx.key.padEnd(9)} 剔除未收盘 bar：${trimmed.dropped.join('、')}`);
    }
    const incoming = trimmed.bars.map((b) => [b.t, b.o, b.c, b.h, b.l, b.v]);
    const lock = await acquireKlineLock(idx.key);
    if (!lock.ok) {
      locked++;
      console.log(`  ${lockSkipText(idx.key, lock)}`);
      continue;
    }
    try {
      // 2.4.10：短序列不得覆盖长序列
      let outBars = incoming;
      if (existsSync(file)) {
        try {
          const old = JSON.parse(await readFile(file, 'utf8'));
          // 存量里的当天 bar 也要先裁掉：否则 decideBars 会把它当「缺失的历史」合并回来
          const oldTrimmed = dropUnclosedBars(old.bars, idx.market, Date.now(), CAL).bars;
          // 2026-12-09：补历史源（纳指官网）只往左追加、重叠段旧值优先 —— 见 extendHistory 注释
          const d = HISTORY_EXTENSION_SOURCES.has(getKlineSource())
            ? extendHistory(oldTrimmed, incoming)
            : decideBars(oldTrimmed, incoming);
          if (d.action === 'reject') {
            rejected++;
            console.log(`  ⛔ ${idx.key.padEnd(9)} rejected: shorter（新 ${incoming.length} 根 < 现有 ${(old.bars || []).length} 根），保留现有文件`);
            continue;
          }
          outBars = d.bars;
          if (d.action === 'merge') console.log(`  ↻ ${idx.key.padEnd(9)} 合并缺口后 ${outBars.length} 根`);
        } catch {
          /* 损坏文件 → 直接覆盖 */
        }
      }
      if (!DRY) {
        await mkdir(OUT_DIR, { recursive: true });
        // 2.18.0：o=h=l=0 且只有收盘的 bar 必须带 closeOnly 标记（第 7 位 1）进库。
        //   否则前端会把 0 当成真实最高/最低，y 轴被拉到 0（a100 早期 726 根就是这么被画平的）。
        const marked = markCloseOnlyBars(outBars);
        if (marked.count) {
          console.log(`  🏷 ${idx.key.padEnd(9)} ${marked.count} 根「仅收盘」已标记 closeOnly`);
        }
        await writeFile(
          file,
          JSON.stringify({
            key: idx.key,
            name: idx.name,
            market: idx.market,
            period: '1d',
            generatedAt: new Date().toISOString(),
            // 取数源与口径都写进文件：全量文件是「离线快照」，必须能自证是哪来的
            source: `服务端预生成的全量日K（limit=${LIMIT}）· 取数源：${getKlineSource() || '未知'}`,
            caliber: idx.klineNote || '',
            // 紧凑数组行：[t,o,c,h,l,v]（closeOnly 行第 7 位为 1）
            bars: marked.bars,
          }),
          'utf8'
        );
      }
      changed++;
      console.log(
        `  ${idx.key.padEnd(9)} ${String(outBars.length).padStart(6)} 根  ` +
        `${outBars[0][0]} → ${outBars[outBars.length - 1][0]}  [${getKlineSource() || '未知源'}]${DRY ? '（dry-run）' : ''}`
      );
    } finally {
      await releaseKlineLock(lock);
    }
  } catch (e) {
    failed++;
    console.log(`  ⚠ ${idx.key.padEnd(9)} 失败：${String(e.message).slice(0, 90)}`);
  }
}

console.log(
  `[update-kline-full] 更新 ${changed} 个 / 跳过 ${skipped} 个（今天已更新） / 锁占用 ${locked} 个 / 拒绝 ${rejected} 个（短覆盖） / 失败 ${failed} 个`
);
if ((failed || rejected) && !changed) process.exitCode = 1;
