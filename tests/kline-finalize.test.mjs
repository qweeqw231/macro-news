// tests/kline-finalize.test.mjs
// 2.9.0：收盘定稿窗口 + 全量文件剔除未收盘 bar 的纯逻辑。
// 不联网、不写盘。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  lastClosedBarDate, dropUnclosedBars, writePlan, inOpenRefreshWindow, openRefreshAllowed,
  openRefreshBaseline, minuteRoundDue, isLiveLastBar,
} from '../src/kline-finalize.mjs';

const BJ = (s) => Date.parse(s + '+08:00');

test('日K末根盘中窗口：北京 02/08/14/20，其余小时不更新', () => {
  for (const h of ['02', '08', '14', '20']) {
    assert.equal(inOpenRefreshWindow(BJ(`2026-11-23T${h}:00:00`)), true, `${h} 点应开窗`);
    assert.equal(inOpenRefreshWindow(BJ(`2026-11-23T${h}:59:00`)), true, `${h}:59 仍属窗口`);
  }
  for (const h of ['00', '01', '03', '07', '09', '13', '15', '19', '21', '23']) {
    assert.equal(inOpenRefreshWindow(BJ(`2026-11-23T${h}:30:00`)), false, `${h} 点不应开窗`);
  }
});

test('日K末根盘中节流：窗口内也要距上次写入 ≥5 小时', () => {
  const now = BJ('2026-11-23T14:30:00');
  assert.equal(openRefreshAllowed(now, '2026-11-23T08:00:00+08:00'), true, '6.5 小时前写过 → 放行');
  assert.equal(openRefreshAllowed(now, '2026-11-23T14:17:00+08:00'), false, '13 分钟前写过 → 节流');
  assert.equal(openRefreshAllowed(now, ''), true, '没有 generatedAt → 放行');
  // 窗口外即使很久没写也不放行（收盘定稿另走 finalize，不受此限）
  assert.equal(openRefreshAllowed(BJ('2026-11-23T15:30:00'), '2026-11-23T08:00:00+08:00'), false);
});

test('2026-11-23：收盘定稿不算盘中轮，夜盘窗口必须放行（上海金次日未来蜡烛）', () => {
  // 14:18 盘中轮（openRefreshedAt）→ 16:18 收盘定稿（generatedAt）→ 20:18 夜盘轮
  const now = BJ('2026-11-23T20:18:00');
  const st = { generatedAt: '2026-11-23T08:18:31Z', openRefreshedAt: '2026-11-23T06:18:38Z' };
  assert.equal(openRefreshAllowed(now, st.generatedAt), false, '拿定稿时刻当基线 → 只剩 4 小时，误判');
  assert.equal(openRefreshAllowed(now, openRefreshBaseline(st)), true, '基线取上一次盘中轮 → 6 小时，放行');
  // 老文件没有 openRefreshedAt ⇒ 退回 generatedAt（不改变既有行为）
  assert.equal(openRefreshBaseline({ generatedAt: '2026-11-23T08:18:31Z' }), '2026-11-23T08:18:31Z');
  assert.equal(openRefreshBaseline({}), '');
  // 同一窗口内第二次触发（29 分钟）仍然挡住
  assert.equal(openRefreshAllowed(BJ('2026-11-23T20:47:00'), '2026-11-23T20:18:00+08:00'), false);
});

test('2026-12-04：在途 bar 不看 4 窗口，只保留 60 分钟间隔（上海金夜盘）', () => {
  // 20:19:36 写完 12-07 那根未来蜡烛；22:38 看板时实时价已到 799.98，日 K 还冻在 785
  const now = BJ('2026-12-04T22:38:00');
  assert.equal(isLiveLastBar('SGE', '2026-12-07', now), true, '夜盘未来蜡烛（晚于北京今天）= 在途');
  assert.equal(isLiveLastBar('SGE', '2026-12-04', now), false, '末根是已定稿的日盘那根');
  assert.equal(isLiveLastBar('SGE', '', now), false, '空文件不算在途');
  // 旧口径：22 点不在窗口 ⇒ 一直挡到次日 02:00（本次修复的对象）
  assert.equal(openRefreshAllowed(now, '2026-12-04T20:19:36+08:00'), false);
  assert.equal(openRefreshAllowed(now, '2026-12-04T20:19:36+08:00', { live: true }), true, '滞后 2 小时 19 分 → 放行');
  // 60 分钟内的连写仍要挡（同一轮 :02/:17/:47 不许写两版）
  assert.equal(openRefreshAllowed(BJ('2026-12-04T20:47:00'), '2026-12-04T20:19:36+08:00', { live: true }), false);
  assert.equal(openRefreshAllowed(BJ('2026-12-04T21:19:00'), '2026-12-04T20:19:36+08:00', { live: true }), false);
  assert.equal(openRefreshAllowed(BJ('2026-12-04T21:19:36'), '2026-12-04T20:19:36+08:00', { live: true }), true, '整 60 分钟放行');
  // 在途 + 没有基线（老文件）：放行
  assert.equal(openRefreshAllowed(now, '', { live: true }), true);
  // 日盘正在走的那根（末根 == 今天）不算：那个时段本来就有 14 点窗口 + 收盘定稿
  assert.equal(isLiveLastBar('SGE', '2026-12-04', BJ('2026-12-04T14:00:00')), false);
  // 2026-12-16：CMDTY / CRYPTO 恢复在途放行（文件小）；FX 14 个文件约 13.7MB/轮，仍按 4 窗口 + 5 小时
  for (const m of ['CMDTY', 'CRYPTO']) {
    assert.equal(isLiveLastBar(m, '2026-12-04', now), true, `${m} 当天在途 bar → 走 60 分钟在途放行`);
    assert.equal(openRefreshAllowed(now, '2026-12-04T20:19:36+08:00', { live: true }), true, `${m} 22:38 距上次 2h19 → 放行`);
    assert.equal(openRefreshAllowed(BJ('2026-12-04T21:00:00'), '2026-12-04T20:19:36+08:00', { live: true }), false, `${m} 40 分钟仍节流`);
  }
  assert.equal(isLiveLastBar('FX', '2026-12-04', now), false, 'FX 不参与在途放行，仍按 4 窗口 + 5 小时');
  assert.equal(openRefreshAllowed(now, '2026-12-04T20:19:36+08:00', { live: isLiveLastBar('FX', '2026-12-04', now) }), false, 'FX 22 点仍然跳过');
});

test('2026-12-16：CMDTY / CRYPTO 在途判定的切日边界与源侧新 bar（srcLast）', () => {
  // CMDTY 05:00 切日：12-17 04:30 时已收完的是 12-15（D+1 05:00 定稿），文件里 12-16 那根还在走
  assert.equal(isLiveLastBar('CMDTY', '2026-12-16', BJ('2026-12-17T04:30:00')), true);
  // 05:00 后：closed=12-16，文件末根 == closed → 不算在途（该走 finalize）
  assert.equal(isLiveLastBar('CMDTY', '2026-12-16', BJ('2026-12-17T05:30:00')), false);
  // 源侧已经吐出 12-17 新 bar（source-newer-bar）⇒ 又是在途，不必等到 08:00 窗口
  assert.equal(isLiveLastBar('CMDTY', '2026-12-16', BJ('2026-12-17T06:30:00'), '2026-12-17'), true);
  // 空文件 + 没有源侧信息 ⇒ 不算在途
  assert.equal(isLiveLastBar('CMDTY', '', BJ('2026-12-17T06:30:00')), false);
  // FX 即使源侧已有新 bar 也不走 60 分钟在途放行
  assert.equal(isLiveLastBar('FX', '2026-12-16', BJ('2026-12-17T06:30:00'), '2026-12-17'), false);
  // CRYPTO 08:00 切日（UTC 00:00）：07:59 前 closed=12-15 ⇒ 12-16 在途；08:01 后 closed=12-16，
  //   文件末根 == closed 不算在途，但源侧出现 12-17 新 bar 时恢复在途
  assert.equal(isLiveLastBar('CRYPTO', '2026-12-16', BJ('2026-12-17T07:59:00')), true);
  assert.equal(isLiveLastBar('CRYPTO', '2026-12-16', BJ('2026-12-17T08:01:00')), false);
  assert.equal(isLiveLastBar('CRYPTO', '2026-12-16', BJ('2026-12-17T08:01:00'), '2026-12-17'), true);
});

test('分钟K 1 轮/小时：距上轮不足 50 分钟时跳过', () => {
  const now = BJ('2026-11-23T14:30:00');
  assert.equal(minuteRoundDue('2026-11-23T13:50:00+08:00', now), false, '40 分钟 → 跳过');
  assert.equal(minuteRoundDue('2026-11-23T13:40:00+08:00', now), true, '50 分钟 → 放行');
  assert.equal(minuteRoundDue('2026-11-23T13:35:00+08:00', now), true, '55 分钟 → 放行');
  assert.equal(minuteRoundDue('', now), true, '没有状态文件 → 放行');
});

test('港股：12:18 生成全量时，当天 bar 还不能入库', () => {
  const now = BJ('2026-11-06T12:18:00');
  assert.equal(lastClosedBarDate('HK', now), '2026-11-05');
  const bars = [
    { t: '2026-11-05', o: 1, c: 2, h: 2, l: 1, v: 1 },
    { t: '2026-11-06', o: 1, c: 3, h: 3, l: 1, v: 1 },
  ];
  const r = dropUnclosedBars(bars, 'HK', now);
  assert.deepEqual(r.dropped, ['2026-11-06']);
  assert.equal(r.bars.length, 1);
  assert.equal(r.bars[0].t, '2026-11-05');
});

test('港股：收盘后同一根 bar 可以入库', () => {
  const now = BJ('2026-11-06T16:30:00');
  assert.equal(lastClosedBarDate('HK', now), '2026-11-06');
  const bars = [{ t: '2026-11-06', o: 1, c: 3, h: 3, l: 1, v: 1 }];
  assert.equal(dropUnclosedBars(bars, 'HK', now).bars.length, 1);
});

test('上海金：14:49 不能把今天那根当收盘（夜盘尾巴 02:30 不算日线收盘）', () => {
  assert.equal(lastClosedBarDate('SGE', BJ('2026-11-06T14:49:00')), '2026-11-05');
  assert.equal(lastClosedBarDate('SGE', BJ('2026-11-06T16:00:00')), '2026-11-06');
  // 20:30 夜盘已开：今天日盘那根已定稿，但「明天」的未来蜡烛不能进全量
  const bars = [
    { t: '2026-11-06', o: 1, c: 868.57, h: 1, l: 1, v: 1 },
    { t: '2026-11-09', o: 1, c: 870, h: 1, l: 1, v: 1 },
  ];
  const r = dropUnclosedBars(bars, 'SGE', BJ('2026-11-06T20:30:00'));
  assert.deepEqual(r.dropped, ['2026-11-09']);
  assert.equal(r.bars[0].t, '2026-11-06');
});

test('A股 12:18 未收盘；美股按美东日期', () => {
  assert.equal(lastClosedBarDate('CN', BJ('2026-11-06T12:18:00')), '2026-11-05');
  // 北京 12:18 = 美东 23:18（11-05），最近收盘是 11-05 16:00 ET
  assert.equal(lastClosedBarDate('US', BJ('2026-11-06T12:18:00')), '2026-11-05');
});

test('大宗 24h 与外汇 24h 的日线口径（2.16.0：FX 固定 22:00 UTC = 北京 06:00 切日）', () => {
  assert.equal(lastClosedBarDate('CMDTY', BJ('2026-11-06T12:18:00')), '2026-11-05');
  assert.equal(lastClosedBarDate('CMDTY', BJ('2026-11-06T04:00:00')), '2026-11-04');
  // FX：实测东财 119/133 的日 K 开盘价 == 当天 06:01 的 1 分钟 K 开盘价
  //   ⇒ 06:00 之前连昨天那根都还没收完，这与 CMDTY 的 05:00 规则不同。
  assert.equal(lastClosedBarDate('FX', BJ('2026-11-06T12:18:00')), '2026-11-05');
  assert.equal(lastClosedBarDate('FX', BJ('2026-11-07T05:59:00')), '2026-11-05');
  assert.equal(lastClosedBarDate('FX', BJ('2026-11-07T06:01:00')), '2026-11-06');
});

test('FX / CMDTY 无时段市场也要能定稿（writePlan 不再直接 skip）', () => {
  // FX：文件里已有当天（仍在走）那根 ⇒ 每轮 open
  assert.equal(
    writePlan('FX', BJ('2026-11-06T12:00:00'), { lastBar: '2026-11-06', generatedAt: '2026-11-06T04:00:00Z' }).action,
    'open'
  );
  // FX：03:00 仍在 11-06 那个交易日里（06:00 才切日）⇒ 11-06 那根还在走，open（不是定稿）
  assert.equal(
    writePlan('FX', BJ('2026-11-07T03:00:00'), { lastBar: '2026-11-06', generatedAt: '2026-11-06T08:00:00Z' }).action,
    'open'
  );
  // FX：06:05 已切日，文件里 11-06 那根却是收盘前写的 ⇒ 补定稿
  assert.equal(
    writePlan('FX', BJ('2026-11-07T06:05:00'), { lastBar: '2026-11-06', generatedAt: '2026-11-06T08:00:00Z' }).action,
    'finalize'
  );
  // FX：收盘后已写过 ⇒ 幂等
  assert.equal(
    writePlan('FX', BJ('2026-11-07T06:05:00'), { lastBar: '2026-11-06', generatedAt: '2026-11-07T06:02:00Z' }).action,
    'skip'
  );
  // CMDTY：05:00 前（04:59）最后一根已收完的是前天，文件里已有昨天的 bar ⇒ 它还在走 → open
  assert.equal(
    writePlan('CMDTY', BJ('2026-11-06T04:59:00'), { lastBar: '2026-11-05', generatedAt: '2026-11-05T00:00:00Z' }).action,
    'open'
  );
  // 05:00 后昨天那根已收完，文件却停在 11-04 ⇒ 补定稿
  assert.equal(
    writePlan('CMDTY', BJ('2026-11-06T05:10:00'), { lastBar: '2026-11-04', generatedAt: '2026-11-05T00:00:00Z' }).action,
    'finalize'
  );
  // 没有规则的市场仍然跳过
  assert.equal(writePlan('XX', Date.now(), {}).action, 'skip');
});

test('比特币 7×24：UTC 00:00（北京 08:00）切日，D+1 08:00 定稿', () => {
  // 北京 12:18：D 日那根（北京 08:00 开盘）还在走 ⇒ 最后一根已收完的是前一日
  assert.equal(lastClosedBarDate('CRYPTO', BJ('2026-11-06T12:18:00')), '2026-11-05');
  // 北京 07:59：11-06 那根要到 11-07 08:00 才收完 ⇒ 已收完的仍是 11-05
  assert.equal(lastClosedBarDate('CRYPTO', BJ('2026-11-07T07:59:00')), '2026-11-05');
  assert.equal(lastClosedBarDate('CRYPTO', BJ('2026-11-07T08:01:00')), '2026-11-06');
  // 文件里已有当天（仍在走）那根 ⇒ open
  assert.equal(
    writePlan('CRYPTO', BJ('2026-11-06T12:00:00'), { lastBar: '2026-11-06', generatedAt: '2026-11-06T04:00:00Z' }).action,
    'open'
  );
  // 08:00 前连昨天那根都还没收完 ⇒ open，不能提前定稿
  assert.equal(
    writePlan('CRYPTO', BJ('2026-11-07T07:50:00'), { lastBar: '2026-11-06', generatedAt: '2026-11-06T23:00:00Z' }).action,
    'open'
  );
  // 08:05 已切日，文件里 11-06 那根是收盘前写的 ⇒ 补定稿
  assert.equal(
    writePlan('CRYPTO', BJ('2026-11-07T08:05:00'), { lastBar: '2026-11-06', generatedAt: '2026-11-06T20:00:00Z' }).action,
    'finalize'
  );
  // 收盘后已写过 ⇒ 幂等
  assert.equal(
    writePlan('CRYPTO', BJ('2026-11-07T08:05:00'), { lastBar: '2026-11-06', generatedAt: '2026-11-07T08:02:00Z' }).action,
    'skip'
  );
});

test('writePlan：盘中更新 / 收盘补定稿 / 已定稿幂等 / 收盘缓冲', () => {
  const now = BJ('2026-11-06T16:30:00');
  const base = { lastBar: '2026-11-06' };

  // 盘中
  assert.equal(writePlan('HK', BJ('2026-11-06T11:00:00'), {}).action, 'open');
  // 午休不是日线收盘 → 不该在午休补定稿
  assert.equal(
    writePlan('HK', BJ('2026-11-06T12:20:00'), { lastBar: '2026-11-06' }).action,
    'skip'
  );
  // 收盘后但文件还是 15:48 写的 → 补定稿
  assert.equal(
    writePlan('HK', now, { ...base, generatedAt: '2026-11-06T07:48:24Z' }).action,
    'finalize'
  );
  // 16:20 已经写过 → 幂等跳过
  assert.equal(
    writePlan('HK', now, { ...base, generatedAt: '2026-11-06T08:20:00Z' }).action,
    'skip'
  );
  // 收盘后 1 分钟：还在缓冲
  assert.equal(
    writePlan('HK', BJ('2026-11-06T16:01:00'), { lastBar: '2026-11-06' }).action,
    'skip'
  );
  // 没有交易时段配置、也没有 NO_SESSION_CLOSE 规则的：不归本脚本管
  assert.equal(writePlan('XX', now, {}).action, 'skip');
});

test('2026-11-18：CMDTY 已定稿但源侧已有下一根 ⇒ open（xau 缺 11-18 事故）', () => {
  const now = BJ('2026-11-18T22:30:00');
  const st = { lastBar: '2026-11-17', generatedAt: '2026-11-17T21:23:03Z' };
  // 源侧还没出现 11-18 那根 ⇒ 维持「已定稿」，不重复写
  assert.equal(writePlan('CMDTY', now, st).action, 'skip');
  // 源侧已经有 11-18 那根 ⇒ 必须 open，否则这根在途 bar 永远没有路径被创建
  const p = writePlan('CMDTY', now, { ...st, srcLast: '2026-11-18' });
  assert.equal(p.action, 'open');
  assert.equal(p.reason, 'source-newer-bar');
  // 源侧末根仍是已定稿那根 ⇒ 不需要额外写
  assert.equal(writePlan('CMDTY', now, { ...st, srcLast: '2026-11-17' }).action, 'skip');
});
