// tests/collect-alarm.test.mjs
// 3.19.2：采集链路状态灯（data/_collect-status.json）——2026-12-31 事故的防复发。
// 背景：rollover 连挂 20+ 轮时推送被跳过 ⇒ data/ 无新提交 ⇒ 页脚所有判据停在停摆前，
// 「链路正常」亮了 6 个半小时。这个灯只信失败轮**自己推上来的**状态文件。
// 纯函数测试 + workflow 静态守卫；不联网、不写盘。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const QS = require('../assets/quote-status.js');
const { buildStatusDoc, parseOutcome } = await import('../scripts/collect-alarm.mjs');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOW = Date.parse('2026-12-31T12:00:00Z');
const iso = (utc) => new Date(Date.parse(utc)).toISOString().replace(/\.\d{3}Z$/, 'Z');

// ---------- 前端：collectAlarmHealth ----------

test('collectAlarmHealth：ok 且新鲜 → ok（页脚维持原有判据，不额外亮灯）', () => {
  const doc = { v: 1, ok: true, failures: 0, at: iso('2026-12-31T11:50:00Z') };
  assert.deepEqual(QS.collectAlarmHealth(doc, NOW), { level: 'ok', ageMin: 10, failures: 0 });
});

test('collectAlarmHealth：连挂 2 轮 warn（用户要求的告警线 ≈ 30 分钟丢数据）', () => {
  const doc = { ok: false, failures: 2, at: iso('2026-12-31T11:38:00Z') };
  const r = QS.collectAlarmHealth(doc, NOW);
  assert.equal(r.level, 'warn');
  assert.equal(r.failures, 2);
  assert.match(r.text, /连挂 2 轮/);
});

test('collectAlarmHealth：连挂 4 轮 bad（≈ 1 小时停摆）', () => {
  // at 是最近一轮失败写入的时间（15 分钟一轮 ⇒ 必然很新鲜），连挂轮数看 failures 字段
  const doc = { ok: false, failures: 6, at: iso('2026-12-31T11:50:00Z') };
  const r = QS.collectAlarmHealth(doc, NOW);
  assert.equal(r.level, 'bad');
  assert.match(r.text, /停摆/);
  assert.match(r.text, /连挂 6 轮/);
});

test('collectAlarmHealth：单轮失败也是 warn（那一轮的数据确实丢了）', () => {
  const doc = { ok: false, failures: 1, at: iso('2026-12-31T11:53:00Z') };
  const r = QS.collectAlarmHealth(doc, NOW);
  assert.equal(r.level, 'warn');
  assert.match(r.text, /上一轮失败/);
});

test('collectAlarmHealth：状态文件本身停更（>75 分钟）→ bad「状态未知」', () => {
  const doc = { ok: true, failures: 0, at: iso('2026-12-31T10:00:00Z') };
  const r = QS.collectAlarmHealth(doc, NOW);
  assert.equal(r.level, 'bad');
  assert.match(r.text, /状态未知/);
  // 失败状态下停更同理：不能因为最后一次写的是失败就一直红，也不能装没事
  const doc2 = { ok: false, failures: 9, at: iso('2026-12-31T09:00:00Z') };
  assert.equal(QS.collectAlarmHealth(doc2, NOW).level, 'bad');
  assert.match(QS.collectAlarmHealth(doc2, NOW).text, /状态未知/);
});

test('collectAlarmHealth：容错——文件缺失 / 无 at / 时间在未来 / failures 非法', () => {
  assert.deepEqual(QS.collectAlarmHealth(null, NOW), { level: 'none', ageMin: null, failures: null });
  assert.equal(QS.collectAlarmHealth({}, NOW).level, 'none');
  assert.equal(QS.collectAlarmHealth({ ok: false, failures: 5 }, NOW).level, 'none');
  // 时间在未来超 5 分钟 = 时钟/产物异常，按 bad（同 klineFreshness 口径）
  const future = QS.collectAlarmHealth({ ok: false, failures: 2, at: iso('2026-12-31T13:00:00Z') }, NOW);
  assert.equal(future.level, 'bad');
  // failures 缺失/非法时按 1 保守处理（runs-api 不可用的降级写法）
  const r = QS.collectAlarmHealth({ ok: false, at: iso('2026-12-31T11:50:00Z') }, NOW);
  assert.equal(r.level, 'warn');
  assert.equal(r.failures, 1);
});

// ---------- 落盘侧：parseOutcome / buildStatusDoc ----------

test('parseOutcome：collect 与 rollover 双 success 才算 ok，skipped 视为失败', () => {
  assert.equal(parseOutcome('success/success').ok, true);
  assert.equal(parseOutcome('failure/skipped').ok, false);
  assert.equal(parseOutcome('success/failure').ok, false);
  // 空 / 缺参按失败保守处理（写不出 ok 会让页脚维持告警，好过误报正常）
  assert.equal(parseOutcome('').ok, false);
  assert.equal(parseOutcome('success').ok, false);
});

test('buildStatusDoc：成功轮写 lastOkAt / failures 0；失败轮 = 连挂 streak + 1', () => {
  const okDoc = buildStatusDoc({ ok: true, runId: 'r1', nowMs: NOW });
  assert.equal(okDoc.ok, true);
  assert.equal(okDoc.failures, 0);
  assert.equal(okDoc.lastOkAt, iso('2026-12-31T12:00:00Z'));

  const failDoc = buildStatusDoc({
    ok: false,
    prev: { lastOkAt: iso('2026-12-31T07:52:00Z') },
    streakInfo: { streak: 2, since: iso('2026-12-31T11:37:00Z') },
    runId: 'r2',
    nowMs: NOW,
  });
  assert.equal(failDoc.ok, false);
  assert.equal(failDoc.failures, 3, '连挂 = API 统计的前置连续失败 + 本轮');
  assert.equal(failDoc.since, iso('2026-12-31T11:37:00Z'));
  assert.equal(failDoc.lastOkAt, iso('2026-12-31T07:52:00Z'));
});

test('buildStatusDoc：runs-api 不可用时保守降级（failures=1 + note），沿用 prev 的 since/lastOkAt', () => {
  const doc = buildStatusDoc({
    ok: false,
    prev: { lastOkAt: iso('2026-12-31T07:52:00Z'), since: iso('2026-12-31T11:37:00Z') },
    streakInfo: null,
    nowMs: NOW,
  });
  assert.equal(doc.failures, 1);
  assert.equal(doc.since, iso('2026-12-31T11:37:00Z'));
  assert.equal(doc.lastOkAt, iso('2026-12-31T07:52:00Z'));
  assert.match(doc.note, /runs-api 不可用/);
});

// ---------- 静态守卫：workflow / 本机脚本 ----------

const YML = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'collect.yml'), 'utf8');

test('collect.yml：状态落盘步在推送之前，失败轮有单独推送步', () => {
  // 落盘步必须在「提交并推送」之前：成功轮要随数据提交一起走
  const alarmAt = YML.indexOf('采集链路状态落盘');
  const pushAt = YML.indexOf('提交并推送（仅在数据有变化时）');
  assert.ok(alarmAt > 0 && pushAt > alarmAt, '状态落盘必须排在提交推送之前');
  assert.match(YML, /id: collect/, '采集步需要 id（状态落盘读它的 outcome）');
  assert.match(YML, /id: rollover/, '归档交接步需要 id（状态落盘读它的 outcome）');
  assert.match(YML, /collect-alarm\.mjs --outcome=/, '落盘步要传入两步的 outcome');
  assert.match(YML, /- name: 推送链路状态（仅本轮失败时）[\s\S]{0,40}if: failure\(\)/, '失败轮要有单独推送步');
  // 失败推送只推状态文件本体，不能把 data/ 整目录带上（失败轮 data/ 里可能有半成品）
  assert.match(YML, /push-data\.sh data\/_collect-status\.json/);
  // 本脚本永不失败：不允许出现 re-run/continue-on-error 之外的逃生口（它自己保证 exit 0）
  assert.ok(!/collect-alarm\.mjs[\s\S]{0,80}continue-on-error/.test(YML), '落盘步不需要 continue-on-error（脚本自身 exit 0）');
});

test('本机回退任务不碰 _collect-status.json（云端状态不由本机覆盖）', () => {
  const ps1 = fs.readFileSync(path.join(ROOT, 'scripts', 'collect-and-push.ps1'), 'utf8');
  assert.ok(!ps1.includes('_collect-status'), '本机白名单/采集逻辑不得写 _collect-status.json');
});
