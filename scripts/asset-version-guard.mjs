// scripts/asset-version-guard.mjs
// 「内容变了，?v= 没换」的自动检查（版本串守卫）。
//
// 用法：
//   node scripts/asset-version-guard.mjs           # 只检查：发现不一致就打印明细并以 1 退出（CI 用）
//   node scripts/asset-version-guard.mjs --write   # 把**当前磁盘状态**写进 assets-version.lock.json
//
// 为什么要有这个脚本：
//   3.8.0 改了 assets/app.js（新增 renderFedList）却没改 index.html 里
//   <script src="assets/app.js?v=…"> 的缓存串。Pages 对 HTML 与 assets 都是 max-age=600，
//   于是发布后十几分钟里用户拿到「新 HTML + 浏览器缓存里的旧 app.js」，宏观页的联邦
//   基金卡片永久停在「载入中…」（见 CHANGELOG 3.9.2）。这不是某一次部署失败，而是
//   **每次发版都可能重演**的机制性问题 —— 靠人记性盯不住，只能交给检查。
//
// 为什么不能只比「串变了没变」：
//   ?v= 是日期式串（20261212e），不是内容哈希。今天改了三个文件、只抬了一个，或明天
//   又改回来，光看串本身说明不了「它和上次发布的内容是不是同一份」。所以记录里存的是
//   **文件名 → (当时的串, 当时的 sha256 前 16 位)**：内容指纹变了而串没跟着变，红。
//
// 判定规则（一条资源一个结论）：
//   1. index.html 里同一资源出现多个不同 ?v=  → 红（同一次发布不能新旧混搭）。
//   2. 资源在 index.html 里但文件不存在        → 红（部署出去就是一个 404）。
//   3. 资源在 index.html 里但记录里没有        → 红（新增资源忘记登记）。
//   4. 引用了却没有 ?v=                        → 红（浏览器会一直吃旧缓存）。
//   5. 指纹变了 + 串没变                       → 红：这就是 3.8.0 那次事故的形态。
//   6. 指纹变了 + 串也变了                     → 绿（附提示：--write 同步记录）。
//   7. 指纹没变 + 串变了                       → 绿（只抬串不改内容是无害的，附提示）。
//   8. 记录里有、index.html 已不再引用         → 绿（附提示：--write 会清掉这条）。
//
// --write 的边界：只负责记录簿记（登记新资源、刷新指纹、清理多余条目）。
//   stale / bare / missing / mixed 这四类必须改 index.html 才能解决，--write 会拒绝执行 ——
//   否则「内容变了没换串」会被一次 --write 静默吸纳进记录里，守卫就白设了。
//
// 已知局限（写在这里，免得下次又当成 bug 查）：
//   记录同步靠人（提交前跑 --write）。若某人只抬串不 --write 就先发布、之后又改内容沿用
//   同一个串，检查会认为「串与记录不同」而放行。所以检查通过时会一直提示「建议 --write」，
//   把记录尽量贴住已发布状态。
//
// 失败策略：与 scripts/doc-numbers.mjs 一致 —— **不自动改 index.html**，以非 0 退出。

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const INDEX_FILE = 'index.html';
export const LOCK_FILE = 'assets-version.lock.json';

// 只认 index.html 里的 src / href 属性 —— og:image 那类放在 meta content 里的不算资源引用。
const ATTR_RE = /(?:src|href)\s*=\s*"([^"]+)"/g;
// 站内资源：必须以 assets/ 开头且不带 ../（带外链、data: URI 一律跳过）。
const LOCAL_RE = /^assets\/(?:[\w.-]+\/)*[\w.-]+$/;

const LOCK_NOTE =
  '由 scripts/asset-version-guard.mjs --write 生成：每个 index.html 引用的 assets/ 资源的' +
  '缓存串与本文件指纹。sha256_16 取内容 sha256 的前 16 位；内容变了就必须同步改 index.html 的 ?v=。';

/** 内容指纹：sha256 前 16 位（够用且人能一眼比对，不需要全 64 位） */
export function digest(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16);
}

/**
 * 从 index.html 文本里抓出所有站内资源引用。
 * 返回 { refs: [{file, v}], bare: [{file}] } —— bare 是缺 ?v= 的那些。
 */
export function parseAssetRefs(html) {
  const refs = [];
  const bare = [];
  for (const m of html.matchAll(ATTR_RE)) {
    const url = m[1];
    const cut = url.indexOf('?');
    const file = (cut === -1 ? url : url.slice(0, cut)).replace(/#.*$/, '');
    if (!LOCAL_RE.test(file)) continue;
    const query = cut === -1 ? '' : url.slice(cut + 1).replace(/#.*$/, '');
    const v = new URLSearchParams(query).get('v');
    if (v) refs.push({ file, v });
    else bare.push({ file });
  }
  return { refs, bare };
}

/** 北京时间的 YYYYMMDD（?v= 是日期式串，建议值也按北京时间给） */
export function beijingDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}${get('month')}${get('day')}`;
}

const suffixValue = (s) => [...s].reduce((acc, c) => acc * 26 + (c.charCodeAt(0) - 96), 0);

function suffixLetters(n) {
  let s = '';
  while (n > 0) {
    s = String.fromCharCode(97 + ((n - 1) % 26)) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/**
 * 给出「应该改成什么串」：同一天就把字母后缀 +1（e → f），跨天就从当天的 a 开始。
 * 记录里的串比今天还新（手工写了未来日期）时沿用它自己的日期继续 +1，不往回退。
 */
export function suggestVersion(prev, now = new Date()) {
  const today = beijingDate(now);
  const m = /^(\d{8})([a-z]+)$/.exec(prev || '');
  if (!m) return `${today}a`;
  const [, date, suffix] = m;
  if (date < today) return `${today}a`;
  return date + suffixLetters(suffixValue(suffix) + 1);
}

// 必须改 index.html 才能解决的四类，--write 不吸收
export const HARD_KINDS = new Set(['stale', 'bare', 'missing', 'mixed']);

/**
 * --write 能不能落地：只有「登记新资源」这类记录簿记可以；
 * stale / bare / missing / mixed 必须改 index.html，否则一次 --write 就把
 * 「内容变了没换串」静默吸纳进记录，守卫等于白设。
 */
export function writeBlocked(problems) {
  const kinds = [...new Set(problems.filter((p) => HARD_KINDS.has(p.kind)).map((p) => p.kind))];
  return { blocked: kinds.length > 0, kinds };
}

/**
 * 纯检查：不读盘、不写盘，全部输入从参数进来（便于测试各种红绿情形）。
 *
 * @param {object} o
 * @param {string} o.html               index.html 的文本
 * @param {object} [o.record]           记录：{ 'assets/app.js': { v, sha256_16 } }
 * @param {(file: string) => Buffer|string|null} o.readFile  按仓库相对路径读资源
 * @param {Date} [o.now]                用于给出建议串（北京时间）
 * @returns {{problems: object[], notes: object[], next: object, covered: string[], hits: number}}
 */
export function checkAssets({ html, record = {}, readFile, now = new Date() }) {
  const { refs, bare } = parseAssetRefs(html);
  const problems = [];
  const notes = [];
  const next = {};

  // 同一资源被引用了多次时，缓存串必须一致（现在就出现过 fed-chart / app / style 混用）
  const versions = new Map();
  for (const r of refs) {
    if (!versions.has(r.file)) versions.set(r.file, []);
    if (!versions.get(r.file).includes(r.v)) versions.get(r.file).push(r.v);
  }

  for (const [file, list] of versions) {
    if (list.length > 1) {
      problems.push({
        file,
        kind: 'mixed',
        message:
          `${file} 在 index.html 里有 ${list.length} 个不同的缓存串（${list.join(' / ')}）。` +
          `同一资源必须共用一个串，否则发布瞬间会新旧混搭（旧脚本 + 新样式）。`,
      });
    }
  }

  for (const [file, list] of versions) {
    // 混用时以最大的那个当作「页面实际串」，只用于报警文案，问题本身在上一轮已报过
    const v = [...list].sort().pop();
    let buf;
    try {
      buf = readFile(file);
    } catch {
      buf = null;
    }

    if (buf == null) {
      problems.push({
        file,
        kind: 'missing',
        message: `index.html 引用了 ${file}（?v=${v}），但磁盘上没有这个文件 —— 部署出去就是一个 404。`,
      });
      continue;
    }

    const hash = digest(buf);
    next[file] = { v, sha256_16: hash };
    const prev = record[file];

    if (!prev) {
      problems.push({
        file,
        kind: 'unregistered',
        message:
          `${file} 出现在 index.html（?v=${v}），但记录里没有这一条 —— 新增资源必须登记。` +
          `确认资源本身没问题后运行 node scripts/asset-version-guard.mjs --write。`,
      });
      continue;
    }

    if (prev.sha256_16 === hash) {
      if (prev.v !== v) {
        notes.push({
          file,
          kind: 'bumped-only',
          message: `${file} 只换了缓存串（记录 ${prev.v} → 页面 ${v}），内容没变 —— 允许；` +
            `建议跑一次 --write 把记录同步过来。`,
        });
      }
      continue;
    }

    if (prev.v !== v) {
      notes.push({
        file,
        kind: 'changed',
        message: `${file} 内容与缓存串同时变了（记录 ${prev.v} → 页面 ${v}）—— 允许；` +
          `建议跑一次 --write 把记录同步过来。`,
      });
      continue;
    }

    // ← 3.8.0 那次事故：内容变了，串还是上一次发布的值
    const suggest = suggestVersion(prev.v, now);
    problems.push({
      file,
      kind: 'stale',
      suggest,
      message:
        `${file} 的内容变了（记录指纹 ${prev.sha256_16} → 现在 ${hash}），` +
        `但 index.html 里仍是旧的缓存串：记录里的串 ${prev.v}，页面实际的串 ${v}。` +
        `Pages 对 HTML 与 assets 都是 max-age=600，发布后约 10 分钟内用户会拿到` +
        `「新 HTML + 缓存里的旧 ${path.basename(file)}」。` +
        `应把 index.html 里的 ${file}?v=${v} 改成 ${file}?v=${suggest}。`,
    });
  }

  // 记录里有、页面已经不引用：多半是被删掉或改了名，--write 负责清掉
  for (const file of Object.keys(record)) {
    if (versions.has(file)) continue;
    notes.push({
      file,
      kind: 'orphan',
      message: `记录里有 ${file}，但 index.html 已不再引用它 —— --write 会删掉这条。`,
    });
  }

  for (const b of bare) {
    problems.push({
      file: b.file,
      kind: 'bare',
      message: `${b.file} 在 index.html 里没有 ?v= 缓存串，浏览器会一直用旧缓存；` +
        `请写成 ${b.file}?v=${suggestVersion(null, now)} 这样的形式。`,
    });
  }

  return { problems, notes, next, covered: [...versions.keys()], hits: refs.length };
}

/** 读仓库里的 index.html 与记录文件，跑一次检查 */
export function checkRepo(root = ROOT, now = new Date()) {
  const html = fs.readFileSync(path.join(root, INDEX_FILE), 'utf8');
  const lockPath = path.join(root, LOCK_FILE);
  const record = fs.existsSync(lockPath)
    ? JSON.parse(fs.readFileSync(lockPath, 'utf8')).assets || {}
    : {};
  return {
    ...checkAssets({
      html,
      record,
      readFile: (f) => {
        const p = path.join(root, f);
        return fs.existsSync(p) ? fs.readFileSync(p) : null;
      },
      now,
    }),
    record,
    lockPath,
  };
}

/** 把快照写回记录文件（键排序、2 空格、结尾换行：diff 里只出现真正变的行） */
export function writeLock(next, root = ROOT) {
  const assets = {};
  for (const file of Object.keys(next).sort()) assets[file] = next[file];
  const body = { note: LOCK_NOTE, assets };
  const lockPath = path.join(root, LOCK_FILE);
  const tmp = `${lockPath}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, lockPath);
  return lockPath;
}

function main() {
  const write = process.argv.includes('--write');
  const { problems, notes, next, covered, hits } = checkRepo();

  console.log(
    `[guard] index.html 里 ${hits} 处带 ?v= 的资源引用，覆盖 ${covered.length} 个文件：` +
      covered.join('、'),
  );

  for (const n of notes) console.log(`[guard] 提示：${n.message}`);
  for (const p of problems) console.log(`[guard] 失败：${p.message}`);

  if (write) {
    const { blocked, kinds } = writeBlocked(problems);
    if (blocked) {
      console.log(
        `[guard] ${problems.length} 项里有必须改 index.html 才能解决的（${kinds.join('/')}），` +
          `本次 --write 未写入 —— 先按上面的提示改完再跑一次。`,
      );
      process.exitCode = 1;
      return;
    }
    const lockPath = writeLock(next);
    console.log(`[guard] 已写入 ${path.relative(ROOT, lockPath)}（${Object.keys(next).length} 条）。`);
    return;
  }

  if (problems.length) {
    console.log(
      `[guard] ${problems.length} 项失败。改完 index.html 的 ?v= 后，` +
        `跑 node scripts/asset-version-guard.mjs --write 更新记录再提交。`,
    );
    process.exitCode = 1;
    return;
  }

  console.log('[guard] OK：每个资源的内容指纹都与记录的缓存串一致。');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
