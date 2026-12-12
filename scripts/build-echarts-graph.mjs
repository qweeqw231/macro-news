// scripts/build-echarts-graph.mjs
// 把 ECharts 裁剪成「图谱视图只需要的那一份」，产物写回 assets/echarts.min.js。
//
// 为什么要有这个脚本：
//   3.10.0 直接搬了 ECharts 全量包（1,010 KB / gzip 332 KB），而 #view-graph 只用到
//   graph 序列 + tooltip + labelLayout + canvas。这个体积在地理链路差的时候（Pages 的
//   Fastly 东京边缘 → 中国大陆移动网络）是图谱首屏的最大单项：全页 613 KB 里它占 54%。
//   裁剪后 471 KB / gzip 156 KB，网络时间近似减半（实测与推导见 CHANGELOG 3.10.2）。
//
// 产物口径（改这里必须同时改下方常量，否则别人重建出来的不是同一份文件）：
//   · ECharts 版本：5.6.0（与仓库原 assets/echarts.min.js 同版本；npm 上没有 5.6.1）
//   · 保留模块：GraphChart（graph 序列）、TooltipComponent（tooltip）、
//     LabelLayout（graph.js 用了 labelLayout.hideOverlap，缺它标签会重叠）、
//     CanvasRenderer（chart 以 renderer: 'canvas' 初始化）
//   · 产物形态：UMD 单文件，执行后挂 window.echarts（graph.js 只认这个全局）
//
// 重建命令：
//   node scripts/build-echarts-graph.mjs
//   构建期依赖临时装在 tmp/echarts-build/（tmp/ 已在 .gitignore 里），
//   站点的运行时依旧零外部依赖 —— 产物仍是 assets/ 下一个提交进仓库的静态文件。
//
// 产物变了必须抬缓存串：
//   assets/graph.js 的 GRAPH_ASSET_V（这个文件不在 index.html 里，asset-version-guard
//   不覆盖它），并顺带抬 index.html 里 assets/graph.js 的 ?v=，再跑
//   node scripts/asset-version-guard.mjs --write。

import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORK = path.join(ROOT, 'tmp', 'echarts-build');
const OUT = path.join(ROOT, 'assets', 'echarts.min.js');

const ECHARTS_VERSION = '5.6.0';
const DEPS = {
  echarts: ECHARTS_VERSION,
  rollup: '4.70.2',
  '@rollup/plugin-node-resolve': '16.1.0',
  '@rollup/plugin-replace': '6.1.0',
  '@rollup/plugin-terser': '1.1.0',
};

/** 裁剪清单：只留图谱视图真正用到的部分（见文件头） */
const ENTRY = `// 由 scripts/build-echarts-graph.mjs 生成，勿手改
import * as echarts from 'echarts/core';
import { GraphChart } from 'echarts/charts';
import { TooltipComponent } from 'echarts/components';
import { LabelLayout } from 'echarts/features';
import { CanvasRenderer } from 'echarts/renderers';

echarts.use([GraphChart, TooltipComponent, LabelLayout, CanvasRenderer]);
window.echarts = echarts;
`;

function ensureDeps() {
  const pkgFile = path.join(WORK, 'package.json');
  const need = Object.entries(DEPS).map(([k, v]) => `${k}@${v}`);
  const have = () => {
    try {
      return Object.entries(DEPS).every(([k, v]) =>
        JSON.parse(fs.readFileSync(path.join(WORK, 'node_modules', k, 'package.json'), 'utf8')).version === v);
    } catch { return false; }
  };
  fs.mkdirSync(WORK, { recursive: true });
  if (have()) return;
  if (!fs.existsSync(pkgFile)) {
    fs.writeFileSync(pkgFile, JSON.stringify({ name: 'echarts-graph-build', private: true, dependencies: DEPS }, null, 2));
  }
  console.log('安装构建期依赖：', need.join(' '));
  // Windows 下 npm 是 .cmd，Node 22 起必须过 shell 才能 spawn
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['install', '--no-audit', '--no-fund', '--silent', ...need],
    { cwd: WORK, stdio: 'inherit', shell: process.platform === 'win32' });
  if (!have()) throw new Error('构建期依赖安装后版本仍不匹配，检查 npm registry 可达性');
}

async function build() {
  const req = createRequire(path.join(WORK, 'index.js'));
  const load = async (name) => {
    const m = await import(pathToFileURL(req.resolve(name)).href);
    return m.default ?? m;
  };
  const [{ rollup }, resolve, replace, terser] = await Promise.all([
    load('rollup'), load('@rollup/plugin-node-resolve'), load('@rollup/plugin-replace'), load('@rollup/plugin-terser'),
  ]);

  fs.writeFileSync(path.join(WORK, 'entry.js'), ENTRY);
  const bundle = await rollup({
    input: path.join(WORK, 'entry.js'),
    plugins: [
      // echarts 的源码里有 process.env.NODE_ENV 分支；不替换会在浏览器里报 process is not defined
      replace({ preventAssignment: true, 'process.env.NODE_ENV': JSON.stringify('production') }),
      resolve(),
      terser({ compress: { passes: 2 }, format: { comments: false } }),
    ],
  });
  await bundle.write({ file: OUT, format: 'umd', name: 'echartsGraph', exports: 'named', sourcemap: false });
  await bundle.close();
}

ensureDeps();
await build();

const buf = fs.readFileSync(OUT);
const sri = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
console.log(`产物 ${path.relative(ROOT, OUT)}`);
console.log(`  ECharts ${ECHARTS_VERSION} · 原始 ${buf.length} B · gzip ${zlib.gzipSync(buf, { level: 9 }).length} B · sha256_16 ${sri}`);
console.log('  提醒：抬 assets/graph.js 的 GRAPH_ASSET_V 与 index.html 里 graph.js 的 ?v=，再跑 asset-version-guard.mjs --write');
