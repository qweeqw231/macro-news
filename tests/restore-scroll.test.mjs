// tests/restore-scroll.test.mjs
// 3.19.6：阅读位置保持——行情/宏观等视图刷新后不再回顶；开抽屉时背景不被拽走。
// 背景（2026-12-31 用户反馈）：行情/宏观滚动一段后刷新回到区块顶；开卡片时
//   半透明遮罩后的背景也回到顶。根因：boot 只有要闻流恢复了 uiState.y，
//   其余视图被 alignToView/ResizeObserver 拉回区块顶；抽屉开合触发布局变化时
//   RO 同样会拽走背景。静态断言锁定四个修复点。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const app = read('assets/app.js');

test('boot：同视图刷新必须恢复阅读位置（archive 例外，走 routeStates 恢复）', () => {
  const boot = app.slice(app.indexOf('async function boot()'));
  assert.match(
    boot,
    /if \(initialView && initialView !== 'archive' && uiState && uiState\.view === initialView &&/,
    'boot 里缺少同视图刷新的滚动恢复',
  );
  assert.match(boot, /window\.scrollTo\(\{ top: uiState\.y, behavior: 'auto' \}\);/);
  // 恢复后必须停掉自动对齐，否则 ResizeObserver 会把页面拽回区块顶
  const seg = boot.slice(boot.indexOf('同视图刷新时恢复阅读位置'), boot.indexOf('同视图刷新时恢复阅读位置') + 700);
  assert.match(seg, /alignState\.userMoved = true/, '恢复后要停掉 RO 自动对齐');
  // 只恢复要恢复的场景：archive 有自己的按路由机制，不能重复滚
  assert.match(seg, /initialView !== 'archive'/);
});

test('ResizeObserver：抽屉打开期间不做自动对齐', () => {
  const ro = app.slice(app.indexOf('new ResizeObserver'), app.indexOf('new ResizeObserver') + 400);
  assert.match(ro, /contains\('kline-open'\)/, 'RO 回调要跳过抽屉打开状态');
});

test('背景滚动锁：开合抽屉统一走 lock/unlock，且开合前后钉住滚动位置', () => {
  assert.ok(app.includes('function lockBgScroll()'), '缺少 lockBgScroll');
  assert.ok(app.includes('function unlockBgScroll()'), '缺少 unlockBgScroll');
  // class 开合不再散落裸调用（函数体内的合法调用除外）
  const lockAt = app.indexOf('function lockBgScroll()');
  const unlockEnd = app.indexOf('if (alignState) alignState.userMoved = true;', app.indexOf('function unlockBgScroll()'));
  const outside = app.slice(0, lockAt) + app.slice(unlockEnd);
  assert.ok(!outside.includes("document.body.classList.add('kline-open')"), 'add 应统一走 lockBgScroll');
  assert.ok(!outside.includes("document.body.classList.remove('kline-open')"), 'remove 应统一走 unlockBgScroll');
  const addN = app.split('lockBgScroll();').length - 1;
  const remN = app.split('unlockBgScroll();').length - 1;
  assert.ok(addN >= 5, `抽屉打开点应全部接入 lockBgScroll（实测 ${addN}）`);
  assert.ok(remN >= 4, `抽屉关闭点应全部接入 unlockBgScroll（实测 ${remN}）`);
  // 开时钉回、关时恢复并停对齐
  const lock = app.slice(app.indexOf('function lockBgScroll()'), app.indexOf('function unlockBgScroll()'));
  assert.match(lock, /window\.scrollTo\(\{ top: bgScrollBeforeLock/);
  const unlock = app.slice(app.indexOf('function unlockBgScroll()'));
  assert.match(unlock, /window\.scrollTo\(\{ top: y, behavior: 'auto' \}\);/);
  assert.match(unlock, /alignState\.userMoved = true/, '关抽屉后要停掉 RO 自动对齐');
});

test('既有契约：body.kline-open 的 overflow:hidden 锁仍在（320px 背景滑动修复不回退）', () => {
  assert.match(read('assets/style.css'), /body\.kline-open \{ overflow: hidden; \}/);
});
