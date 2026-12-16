// scripts/update-kline-last.mjs
// 把「当前正在交易的市场」的最后一根日 K 重新拉一遍，合并进 data/kline/<key>.json
//
// ── 为什么需要它 ──
//   日/周/月 K 由 kline-full.yml 每天 12:23 刷一次就够「收盘价」，
//   但上海金这类有夜盘的品种，周五夜盘归属**下一交易日**：那根「未来蜡烛」在周六看是对的，
//   并且从周日晚 / 周一日盘开始会持续变化。每天只刷一次的话，页面上那根 bar 会停在旧值。
//   这个脚本**盘中每天只动 4 轮**（北京 02/08/14/20），且只 upsert 最后一根（按 t 合并），
//   不做全历史重写；收盘定稿仍在收盘后第一轮执行。
//   ⚠ 2026-12-04：末根是在途 bar（夜盘未来蜡烛 / 正在走的当日 bar）时不再看这 4 个窗口，
//   只保留 60 分钟最小间隔 —— 上海金夜盘 20:19 写完到次日 02:00 之间无放行点会冻 6 小时。
//   ⚠ 2026-12-16：CMDTY（伦敦金/银、布伦特）与 CRYPTO（BTC）的 24h 在途日 K 同样按 60 分钟
//   间隔跟新（与分钟 K 同轮）；FX 14 个文件太大，仍按 4 窗口 + 5 小时。
//
// 用法：node scripts/update-kline-last.mjs [--dry-run]
// 只处理「当前处于交易时段」的品种（CN/HK/JP/KR/EU/UK/US/SGE），其余跳过。

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INDICES, PORTFOLIO_KLINE, fetchKline, klineAvailable, klineTarget, getKlineSource,
} from '../src/sources.mjs';
import {
  upsertBars, markCloseOnlyBars, hkVolumeScaleVerdict, canonicalBars, barsChanged,
} from '../src/kline-guard.mjs';
import { withKlineLock, lockSkipText } from '../src/kline-lock.mjs';
import {
  writePlan, barDate, CAL, NO_SESSION_CLOSE, openRefreshAllowed, openRefreshBaseline,
  inOpenRefreshWindow, isLiveLastBar,
} from '../src/kline-finalize.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const KLINE_DIR = path.join(ROOT, 'data', 'kline');
const DRY_RUN = process.argv.includes('--dry-run');

async function main() {
  const nowMs = Date.now();
  const keys = [...INDICES, ...PORTFOLIO_KLINE].map((x) => x.key);
  let updated = 0, finalized = 0, skipped = 0, failed = 0, locked = 0, throttled = 0;

  for (const key of keys) {
    if (!klineAvailable(key)) { skipped++; continue; }
    const meta = klineTarget(key);
    const market = meta?.market;
    if (!market) { skipped++; continue; }

    const file = path.join(KLINE_DIR, `${key}.json`);
    if (!existsSync(file)) { skipped++; continue; }

    // 判据：不是「现在是否在交易时段」，而是「今天这根收盘 bar 写过没有」。
    //   · 盘中 → 照旧每轮 upsert（含上海金夜盘这类“未来蜡烛”）；
    //   · 收盘后 → 若文件 generatedAt 还早于收盘时刻，补一次定稿；
    //   · 已定稿 → 跳过，幂等。
    let state = {};
    try {
      const doc = JSON.parse(await readFile(file, 'utf8'));
      const bars = Array.isArray(doc.bars) ? doc.bars : [];
      state = {
        generatedAt: doc.generatedAt,
        // 3.1.0：盘中轮次的节流基线单独记，收盘定稿的写入不算「盘中已经写过」。
        //   2026-11-23 事故：上海金 16:18 收盘定稿把 generatedAt 推到 16:18，
        //   20:18 的夜盘盘中轮只隔 4 小时就被 5 小时节流挡掉 ⇒ 整段夜盘没有一次写入，
        //   源端 11-24 的未来蜡烛进不了文件（详见 src/kline-finalize.mjs 的 openRefreshAllowed）。
        openRefreshedAt: doc.openRefreshedAt || '',
        lastBar: bars.length ? barDate(bars[bars.length - 1]) : '',
      };
    } catch {
      skipped++;
      continue;
    }
    // FX / CMDTY 没有交易时段表，光看文件判断不出「源侧是不是已经有下一根」：
    //   先抓最近 5 根再定计划 —— CMDTY 在 05:00 定稿那一轮，源侧的「今天这根」
    //   常常还没出现；之后每一轮如果只看文件就会一直 already-finalized，
    //   这根在途 bar 永远不会被创建（2026-11-18 xau 缺根事故）。
    let prefetched = null;
    if (NO_SESSION_CLOSE[market]) {
      try {
        prefetched = await fetchKline(key, '1d', 5);
        if (prefetched && prefetched.length) {
          state.srcLast = barDate(prefetched[prefetched.length - 1]);
        }
      } catch { prefetched = null; }
    }
    const plan = writePlan(market, nowMs, state, CAL);
    if (plan.action === 'skip') { skipped++; continue; }

    // 2026-11-22：盘中更新压到每天 4 轮（北京 02/08/14/20）。
    //   · 窗口外只放行 finalize —— 收盘定稿仍在收盘后第一轮执行（最坏滞后约 1 小时）；
    //   · 同一窗口内 :02 与 :17 两次触发，用 5 小时节流挡住第二次，避免当天写出 8 版。
    // 2026-12-04：末根在途（未来蜡烛 / 正在走的当日 bar）时不再看窗口，只保留 60 分钟间隔。
    //   上海金夜盘 20:19 写完那根未来蜡烛后，下一个窗口是次日 02:00 ⇒ 整段夜盘冻结。
    // 2026-12-16：CMDTY / CRYPTO 的 24h 在途 bar 同样走这条；srcLast 用于切日后源侧先出新 bar 的情况。
    if (plan.action === 'open') {
      // 基线只认「上一次盘中轮」，不认收盘定稿：定稿发生在两窗之间（上海金 15:30 收盘 →
      // 16:18 写入），若拿它当基线，紧邻的 20 点窗口会被误判成「刚写过」。
      const live = isLiveLastBar(market, state.lastBar, nowMs, state.srcLast);
      if (!openRefreshAllowed(nowMs, openRefreshBaseline(state), { live })) {
        throttled++;
        console.log(
          `  ⏸ ${key}：盘中更新跳过（${live
            ? '在途 bar，距上次写入不足 60 分钟'
            : (inOpenRefreshWindow(nowMs) ? '距上次写入不足 5 小时' : '不在北京 02/08/14/20 窗口')}）`
        );
        continue;
      }
    }

    try {
      // 只取最近 5 根：够覆盖「今天 + 上一交易日」，不会把全量历史拖下来
      const latest = prefetched && prefetched.length ? prefetched : await fetchKline(key, '1d', 5);
      if (!latest || !latest.length) { skipped++; continue; }
      // 定稿轮必须真的拿到「收盘日」那一根：源侧还没吐出今天的话，等下一轮，
      // 绝不能把昨天那根重新写一遍就算完。
      // ⚠ 2.14.0：24h 品种（FX/CMDTY）的源侧最后一根可能**比收盘日更新**
      //   （当天 bar 还在走，收盘日只是「上一根已定稿的」）⇒ 用 >= 而不是 !==。
      const srcLast = barDate(latest[latest.length - 1]);
      if (plan.action === 'finalize' && !(srcLast && srcLast >= plan.close.date)) {
        console.log(
          `  ⏳ ${key}：待定稿 ${plan.close.date}，但源侧最后一根是 ` +
            `${srcLast || '空'}，等下一轮`
        );
        skipped++;
        continue;
      }
      const res = await withKlineLock(key, async () => {
        const old = JSON.parse(await readFile(file, 'utf8'));
        // 2.35.0：港股写盘前做同口径自检。
        //   东财 f56=成交量（股）、腾讯 day[5]=成交额（港元），比值即「每股均价」（实测 13~48）。
        //   同一日的量级差 8~80 倍说明新旧序列混了两种口径 —— 拒绝写入并留日志，
        //   绝不让「股 ↔ 港元」整段翻转落盘（详见 src/kline-guard.mjs 的阈值注释）。
        if ((old.market || meta?.market) === 'HK') {
          const bad = hkVolumeScaleVerdict(old.bars, latest);
          if (bad) return { rejected: 'volume-scale', detail: bad };
        }
        // 2.4.12 补丁位：按时间键 upsert，并保留非零成交量。
        //   上金所官网兜底没有 volume（全部 0），以前这里用 Map 直接覆盖，
        //   一次 SGE 源切换就把最近 5 根的东财成交量抹成 0（2026-11-04 14:28 UTC 实测）。
        // 2.18.0：o=h=l=0 且只有收盘的 bar 必须显式标记（写库路径统一打标）
        // 2026-12-04：先按固定键序规范化再比对 changed。换源（东财 ↔ 上金所官网）会把 h/l
        //   等字段顺序对调而数值不变，旧的全量 stringify 比对会把这种纯格式差异判成「有更新」
        //   ⇒ 写盘、把 generatedAt / openRefreshedAt 刷成当下，末根却一根没动（实测 23:10 那轮）。
        const bars = canonicalBars(markCloseOnlyBars(upsertBars(old.bars, latest)).bars);
        if (!barsChanged(old.bars, bars)) return { changed: false };

        const doc = {
          ...old,
          key,
          name: old.name || meta?.name || key,
          market: old.market || meta?.market || '',
          period: '1d',
          generatedAt: new Date().toISOString(),
          source: getKlineSource() || old.source || '',
          bars,
        };
        // 只有盘中轮写基线；收盘定稿沿用旧值（见上面 state.openRefreshedAt 的注释）
        if (plan.action === 'open') doc.openRefreshedAt = doc.generatedAt;
        if (!DRY_RUN) await writeFile(file, JSON.stringify(doc, null, 2), 'utf8');
        return { changed: true, last: latest[latest.length - 1] };
      });
      if (!res.ok) {
        locked++;
        console.log(`  ${lockSkipText(key, res)}`);
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      if (res.value.rejected === 'volume-scale') {
        const d = res.value.detail;
        skipped++;
        console.log(
          `  ⛔ ${key}：成交量量级异常，拒绝写入 —— ${d.t} 新值 ${d.newV} / 旧值 ${d.oldV}` +
            ` = ${d.ratio.toFixed(2)} 倍（落在 8~80 或 1/80~1/8 ⇒ 判定混了口径：` +
            `股 vs 成交额）。旧数据保持不变。`
        );
        continue;
      }
      if (!res.value.changed) { skipped++; continue; }
      updated++;
      if (plan.action === 'finalize') finalized++;
      const last = res.value.last;
      console.log(
        `  ${key}：${plan.action === 'finalize' ? '收盘定稿' : '盘中更新'} ` +
          `${last.t} 收 ${last.c}${DRY_RUN ? '（dry-run 不写盘）' : ''}`
      );
    } catch (err) {
      failed++;
      console.log(`  ❌ ${key}：${String(err.message).slice(0, 100)}`);
    }
    // 东财按 IP 限流，请求之间留点间隔
    await new Promise((r) => setTimeout(r, 400));
  }

  console.log(
    `[kline-last] 更新 ${updated} 个（收盘定稿 ${finalized}）· 跳过 ${skipped} 个 · ` +
      `窗口外/节流 ${throttled} 个 · 锁占用 ${locked} 个 · 失败 ${failed} 个`
  );
}

main().catch((err) => {
  console.error('[kline-last] 致命错误', err);
  process.exit(1);
});
