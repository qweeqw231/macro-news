#!/usr/bin/env node
// scripts/collect-alarm.mjs
// 采集链路状态落盘：data/_collect-status.json —— 页脚健康灯「采集连挂 N 轮」的数据源。
//
// 为什么要有这个文件（2026-12-31 事故）：collect.yml 的第 5 步（归档滚动交接）连续
// 失败 20+ 轮时，第 6 步「提交并推送」被跳过 ⇒ data/ 没有任何新提交 ⇒ 页脚所有判据
// （_last-run.json / latest.json / 最新新闻时间）全部停在停摆前的样子，永远显示
// 「链路正常」。失败轮必须**自己**把状态推出去，访客才能看到红灯。
//
// 写入方与写入时机（都在 collect.yml）：
//   · 成功轮：在「提交并推送」之前写 ok 状态，随数据提交一起走（不产生额外提交，
//     只在同一笔 data 提交里多 ~200 字节）；
//   · 失败轮：本步骤照常写失败状态（连挂轮数从 Actions API 统计），由紧随其后的
//     「推送链路状态」步骤单独提交推送。
//
// 连挂轮次口径：Actions runs 列表里**最近连续 failure 的轮数**（不含本轮）+ 1。
//   阈值在前端判（quote-status.js 的 collectAlarmHealth）：≥2 warn、≥4 bad，
//   对应 15 分钟一轮 ≈ 30 分钟丢数据告警、1 小时停摆标红。
//
// 设计约束：
//   · 本脚本**永不失败**（exit 0）：它是告警链路，自己挂了没人知道；
//     API 不可用时降级写 failures=1（保守告警）。
//   · 文件只在本链路写：本机回退任务（collect-and-push.ps1）不碰它，
//     避免本机状态覆盖云端真相。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_FILE = path.join(ROOT, 'data', '_collect-status.json');
const WORKFLOW = 'collect.yml';

export function parseOutcome(s = '') {
  // 形如 "success/success"、"failure/skipped"：collect 步 / rollover 步的 outcome。
  // 两段必须都在：缺参说明调用方式错了（比如手动跑脚本没传 --outcome），
  // 保守按失败处理——写不出 ok 状态只会让页脚维持告警，好过误报「正常」。
  const parts = String(s).split('/');
  const collect = parts[0] || '';
  const rollover = parts[1] || '';
  const ok = collect === 'success' && rollover === 'success';
  return { collect, rollover, ok };
}

/** 统计最近连续 failure 轮数（不含本轮）。失败/无 token 时返回 null（由调用方保守降级）。 */
export async function countConsecutiveFailures({ repo, token, workflow = WORKFLOW, fetchImpl = fetch } = {}) {
  if (!repo) return null;
  const headers = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const r = await fetchImpl(
      `https://api.github.com/repos/${repo}/actions/workflows/${workflow}/runs?per_page=15`,
      { headers, signal: AbortSignal.timeout(15000) },
    );
    if (!r.ok) return null;
    const doc = await r.json();
    const runs = Array.isArray(doc.workflow_runs) ? doc.workflow_runs : [];
    let streak = 0;
    let since = null;
    for (const run of runs) {
      if (run.conclusion === 'failure') {
        streak++;
        since = run.created_at; // 走到最后一条连续失败为止 = 这轮连挂的开始
      } else if (run.status === 'completed') {
        break; // 第一条非 failure 的已完成轮 = 连挂终止
      }
      // status 为 in_progress/queued 的跳过（通常是本轮自己）
    }
    return streak > 0 ? { streak, since } : null;
  } catch {
    return null;
  }
}

/** 生成状态文档（纯函数，测试直接覆盖） */
export function buildStatusDoc({ ok, prev, streakInfo, runId, nowMs = Date.now() } = {}) {
  const at = new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
  if (ok) {
    return {
      v: 1,
      ok: true,
      failures: 0,
      lastOkAt: at,
      at,
      runId: runId || null,
    };
  }
  const failures = streakInfo ? streakInfo.streak + 1 : 1;
  const doc = {
    v: 1,
    ok: false,
    failures,
    since: (streakInfo && streakInfo.since) || (prev && prev.since) || null,
    lastOkAt: (prev && prev.lastOkAt) || null,
    at,
    runId: runId || null,
  };
  if (!streakInfo) doc.note = 'runs-api 不可用，轮次为保守估计';
  return doc;
}

export async function run({
  root = ROOT,
  argv = process.argv.slice(2),
  env = process.env,
  nowMs = Date.now(),
  log = console.log,
  errorLog = console.error,
} = {}) {
  let outcomeArg = '';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--outcome') outcomeArg = argv[++i] || '';
    else if (argv[i].startsWith('--outcome=')) outcomeArg = argv[i].slice('--outcome='.length);
  }
  const { ok } = parseOutcome(outcomeArg);

  const prev = (() => {
    try {
      return JSON.parse(fs.readFileSync(OUT_FILE, 'utf8'));
    } catch {
      return null;
    }
  })();

  const repo = env.GITHUB_REPOSITORY || '';
  let streakInfo = null;
  if (!ok) {
    const counted = await countConsecutiveFailures({ repo, token: env.GITHUB_TOKEN || '' });
    if (counted) streakInfo = counted;
  }

  const doc = buildStatusDoc({ ok, prev, streakInfo, runId: env.GITHUB_RUN_ID, nowMs });
  const text = JSON.stringify(doc, null, 2) + '\n';
  const tmp = `${OUT_FILE}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, OUT_FILE);
  log(
    `[collect-alarm] ${ok ? 'ok' : `连挂 ${doc.failures} 轮`}（${repo || '无仓库信息'} · run ${doc.runId || '—'}）→ data/_collect-status.json`
  );
  if (!ok && doc.note) errorLog(`[collect-alarm] ⚠ ${doc.note}`);
  return 0;
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  process.exitCode = await run();
}
