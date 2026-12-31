// tests/collect-whitelist.test.mjs
// 静态校验：本机采集脚本提交数据时必须用「白名单」，不能整目录 add。
//
// 背景（2026-11-02 事故）：collect-and-push.ps1 当时的 `git add -- data` 把 2.2.1 模拟误写的
// 规则版早报与 _briefing-status.json 一并打包推送，覆盖了远端 AI 早报。
// 这个测试不联网、不写盘，只读脚本文本，防止白名单被改回去。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts', 'collect-and-push.ps1');
const text = fs.readFileSync(SCRIPT, 'utf8');

test('采集脚本不再整目录提交 data/', () => {
  // 只匹配真正的命令（行首 $null =），不把历史注释里的 `git add -- data` 当违规
  assert.ok(
    !/^\s*[^#\n]*git add -- data\s*$/m.test(text),
    '不允许 `git add -- data`（会把 data/ 下的意外文件一起提交）'
  );
  assert.ok(!/^\s*[^#\n]*git add (-A|--all)\b/m.test(text), '不允许 git add -A/--all');
  assert.ok(!/^\s*[^#\n]*git add \.\s*$/m.test(text), '不允许 git add .');
});

test('采集脚本使用白名单：archive/kline 已跟踪修改 + 固定文件', () => {
  assert.ok(text.includes('git add -u -- data/archive data/kline'), '缺少 -u 白名单暂存');
  for (const f of [
    'data/latest.json', 'data/index.json',
    'data/quotes.json', 'data/_last-run.json', 'data/_briefing-status.json',
  ]) {
    assert.ok(text.includes(f), `白名单缺少 ${f}`);
  }
  assert.ok(text.includes("data/archive/$d.json"), '缺少今天/昨天 archive 的显式 add');
});

test('检索索引不进 git：白名单不得再出现 search.json / search-history', () => {
  // 2.33.1：search.json 与 search-history/* 改为 Pages 部署期生成（scripts/build-search.mjs，
  //   只进 artifact），并已进 .gitignore。3.19.1 起本机 rollover 也**不推**它们——
  //   CI rollover 的分片重建同样只算不推（2026-12-31 事故：白算的分片 exit 6 炸掉采集链路）。
  const commandLines = text
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n');
  assert.ok(!commandLines.includes('data/search.json'), '白名单不应再提交 search.json');
  assert.ok(!commandLines.includes('data/search-history'), '白名单不应提交 search-history');
});

test('采集脚本提交 history 切片（rollover 产物），但不提交快照 / 宏观', () => {
  const commandLines = text
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n');
  // 3.19.1：本机推送前会跑归档滚动交接（3c 步）。archive 删除 + index.json 更新必须
  //   与 history 切片改写**同一次提交**落地，否则「archive 已删、切片没更新」会让
  //   archive-only 条目在远端丢失（条数不变量被破坏）。
  assert.ok(commandLines.includes('git add -- data/history'), '缺少 rollover 产物 data/history 的暂存');
  for (const forbidden of ['data/snapshots', 'data/macro']) {
    assert.ok(!commandLines.includes(forbidden), `命令里不应出现 ${forbidden}`);
  }
});

test('早报只放行今天/昨天的单文件，不整目录 add', () => {
  const commandLines = text
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('#'))
    .join('\n');
  assert.ok(commandLines.includes('data/briefings/$d.json'), '缺少早报单文件兜底');
  assert.ok(!/git add\s+--?\s*data\/briefings(?![\/\w$])/m.test(commandLines),
    '不允许整目录 add data/briefings');
});
