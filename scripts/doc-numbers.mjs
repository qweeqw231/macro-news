// scripts/doc-numbers.mjs
// README 里「由代码或数据决定」的数字，改成「唯一来源 → 生成 → 漂移检查」。
//
// 用法：
//   node scripts/doc-numbers.mjs           # 只检查：与生成结果不一致就打印差异并以 1 退出（CI 用）
//   node scripts/doc-numbers.mjs --write   # 回填 README.md / README.en.md 里带标记的占位
//
// 为什么要有这个脚本：
//   GitHub 仓库 About 与 README 里的「行情标的 / 新闻源 / 宏观指标」是人工写的，
//   每加一个标的就会过期一次（About 现在还写着 59，README 正文里还有 78/26/70 等旧值）。
//   这些数字全部由代码或数据决定，人工抄写没有任何收益 ⇒ 让脚本从唯一来源算。
//
// 口径（每个数字的唯一来源，改口径必须先改这里）：
//   newsSources        src/sources.mjs 的 SOURCES 数组长度。
//                      unionUrls（美联储的 5 个分频道 feed 并集）只是**同一个源的备选入口**，
//                      不额外计数；windowed:false 的官方源照样算一个源。
//   macroIndicators    data/macro/index.json 的 items 长度 = **日频序列**数（= 前端「宏观」页签
//                      真正画长历史曲线的指标）。data/macro/daily.json 只是这几条序列的快照。
//                      README 里「N 个宏观指标日频序列」「采集产出 N 个指标」用这个数。
//   macroCards         macroIndicators + 联邦基金利率卡（data/fed/index.json 存在即算 1 张）
//                      + 人行政策利率卡（data/pboc/index.json 存在即算 1 张）。
//                      这是「宏观页能数到几张卡」的数，首页数字区与 README 的覆盖面句子共用它。
//                      为什么不合成一个数：fed / pboc 的数据在 data/fed/、data/pboc/，schema 与
//                      macro item 不同，也不进 data/macro/daily.json；合成一个会让「日频序列
//                      N 条」变成假话。
//   quoteInstruments   data/quotes.json 的 quotes 长度（前端「行情」页签铺出来的卡片数）。
//                      指数 / ETF / 组合的划分见下三行；停更的标的只要仍在 quotes.json 里就算，
//                      因为卡片还在页面上（停更是数据事实，不是口径变化）。
//   quoteIndices       src/sources.mjs 的 INDICES 长度。含 dxy / usdcny / 6 个美元直盘 ——
//                      它们与指数走同一张东财批量表，报价与日/周/月 K 都同源，故一并计入。
//   quoteEtfs          src/etf.mjs 的 ETFS 长度。
//   quotePortfolio     余量：quotes 总数 − 指数 − ETF。含纳指100、纳指期货、伦敦金/银、布伦特、
//                      上海金、比特币、人民币中间价与 5 个人民币交叉盘。
//                      （3.14.0 起 1Y 国债收益率从行情摘牌，余量里不再有它 ——
//                        国债各档改由宏观序列 cn1y/cn5y/cn10y/cn30y 承载。）
//   klineFullInstruments
//                      INDICES + PORTFOLIO_KLINE 里**非 minuteOnly** 的条目：
//                      这就是 update-kline-full 会生成 _full.json 的标的数（nq 只做分钟，不计）。
//   klinePortfolio     上一行里属于组合（PORTFOLIO_KLINE 非 minuteOnly）的部分，=  总数 − 指数。
//   views              index.html 顶部导航里 .tab[data-view] 的**去重 view id 数**。
//                      手机底部 .mnav-item 是同一组视图的另一套入口，不重复计数。
//
// 不归本脚本管的数字（保持人工）：
//   · 会随采集漂移的量级（新闻总条数、当日条数、历史切片天数、文件体积）——
//     2.4.24 的既有约定就是「这类只写量级」，见 CHANGELOG；
//   · 配置常量（单日归档上限、官方源 40 条 / 宏观频道 120 条、search 62 个新闻日窗口）——
//     它们由代码常量决定，改常量的人本来就要改文档，且它们是「规则」不是「规模」；
//   · 采集批次的内部构成（东财一次请求拼了哪些代码）——描述的是某一次请求的拼装，
//     不是站点规模，已改成「指数 + ETF + 纳指100/纳指期货」的说法，不再写死个数；
//   · **代码块里的数字**（ASCII 链路图、目录树）——HTML 注释在 ``` 里会原样显示给读者，
//     所以那几处不再写精确数字，改用「指数/ETF 行情 + 组合行情」这类不含计数的说法。
//
// 失败策略：与 scripts/build-home.mjs 相反，这里**必须**以非 0 退出。
//   README 是读者对规模的唯一承诺，数字对不上就是文档错误，不能静默。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SOURCES, INDICES, PORTFOLIO_KLINE } from '../src/sources.mjs';
import { ETFS } from '../src/etf.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = ['README.md', 'README.en.md'];

// 标记形如：<!--doc:quoteInstruments-->78<!--/doc:quoteInstruments-->
// 用 HTML 注释包住数字：GitHub 渲染时注释不显示，正文读起来仍是「78 个行情标的」。
const MARKER_RE = /<!--doc:([A-Za-z][\w.]*)-->([\s\S]*?)<!--\/doc:\1-->/g;

const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const readText = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/**
 * 只依赖数据文件的规模数字：行情标的 / 宏观日频序列 / 宏观卡片。
 *
 * 首页数字区（scripts/build-home.mjs）与 README 标记共用这一份实现 ——
 * 否则「首页算一遍、文档算一遍」，两边迟早各说各话。
 */
export function scaleNumbers() {
  const quotes = readJson('data/quotes.json').quotes || [];
  const macro = readJson('data/macro/index.json').items || [];
  // 联邦基金利率、人行政策利率各单独一张卡：卡片数算它们，日频序列不算（daily.json 里没有它们）
  const hasFed = fs.existsSync(path.join(ROOT, 'data/fed/index.json'));
  const hasPboc = fs.existsSync(path.join(ROOT, 'data/pboc/index.json'));
  return {
    quoteInstruments: quotes.length,
    macroIndicators: macro.length,
    macroCards: macro.length + (hasFed ? 1 : 0) + (hasPboc ? 1 : 0),
  };
}

/** 从代码与数据算出全部数字（纯函数式：只读磁盘，不写） */
export function collectNumbers() {
  const scale = scaleNumbers();
  const quotes = readJson('data/quotes.json').quotes || [];
  const html = readText('index.html');

  const viewIds = new Set([...html.matchAll(/<a class="tab[^>]*data-view="([^"]+)"/g)].map((m) => m[1]));

  const numbers = {
    newsSources: SOURCES.length,
    ...scale,
    quoteIndices: INDICES.length,
    quoteEtfs: ETFS.length,
    quotePortfolio: scale.quoteInstruments - INDICES.length - ETFS.length,
    klineFullInstruments: INDICES.length + PORTFOLIO_KLINE.filter((x) => !x.minuteOnly).length,
    klinePortfolio: PORTFOLIO_KLINE.filter((x) => !x.minuteOnly).length,
    views: viewIds.size,
  };

  // 自洽性：分类之和必须等于总数，否则「33 指数 + 32 ETF + 14 组合」这句话本身就不成立
  if (numbers.quotePortfolio < 0) {
    throw new Error(`行情分类不自洽：quotes ${quotes.length} < 指数 ${INDICES.length} + ETF ${ETFS.length}`);
  }
  if (numbers.views < 2) {
    throw new Error(`index.html 里只识别到 ${numbers.views} 个页签，标记可能已被改动`);
  }
  return numbers;
}

/** 把一段文档里的标记值替换成 numbers 中的值，返回新文本与差异清单 */
export function renderDoc(text, numbers) {
  const drift = [];
  const unknown = [];
  const out = text.replace(MARKER_RE, (whole, key, body) => {
    if (!(key in numbers)) {
      unknown.push(key);
      return whole;
    }
    const want = String(numbers[key]);
    if (body !== want) drift.push({ key, from: body, to: want });
    return `<!--doc:${key}-->${want}<!--/doc:${key}-->`;
  });
  return { out, drift, unknown };
}

/** 检查全部文档；返回 { docs: [{file, drift, unknown, markers}], ok } */
export function checkDocs() {
  const numbers = collectNumbers();
  const docs = DOCS.map((file) => {
    const text = readText(file);
    const { out, drift, unknown } = renderDoc(text, numbers);
    const markers = [...text.matchAll(MARKER_RE)].length;
    return { file, drift, unknown, markers, changed: out !== text, text, out };
  });
  const ok = docs.every((d) => !d.drift.length && !d.unknown.length && d.markers > 0);
  return { numbers, docs, ok };
}

function main() {
  const write = process.argv.includes('--write');
  const { numbers, docs, ok } = checkDocs();

  console.log('[doc] 唯一来源算出的数字：');
  for (const [k, v] of Object.entries(numbers)) console.log(`  ${k.padEnd(20)} ${v}`);

  for (const d of docs) {
    if (!d.markers) {
      console.log(`[doc] ${d.file}：没有标记（至少应覆盖数据规模那几行）`);
      continue;
    }
    if (!d.drift.length && !d.unknown.length) {
      console.log(`[doc] ${d.file}：${d.markers} 处标记全部一致`);
      continue;
    }
    for (const u of d.unknown) console.log(`[doc] ${d.file}：未知标记 doc:${u}（不在唯一来源里）`);
    for (const x of d.drift) console.log(`[doc] ${d.file}：doc:${x.key} 文档写 ${x.from}，应为 ${x.to}`);
    if (write && !d.unknown.length) {
      const tmp = path.join(ROOT, d.file) + '.tmp';
      fs.writeFileSync(tmp, d.out, 'utf8');
      fs.renameSync(tmp, path.join(ROOT, d.file));
      console.log(`[doc] ${d.file}：已回填 ${d.drift.length} 处`);
    }
  }

  if (!ok && !write) {
    console.log('[doc] 不一致。运行 `node scripts/doc-numbers.mjs --write` 回填后再提交。');
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
