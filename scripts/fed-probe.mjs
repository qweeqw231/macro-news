// scripts/fed-probe.mjs
// 联邦基金利率链路的三域名出口探测（3.8.0）。
//
// 为什么单独一个脚本：DDP / BIS / 纽约联储分属三个域名，各自可能被出口策略或
// 边缘节点单独拦住（3.7.6 修过美联储 RSS 单 URL 粘性 404）。抓取失败时只看
// 「整条链路失败」无法区分是哪一档，所以把三档单独探一次，写进 Actions 的
// step summary（用 --summary）或本地终端。
//
// 探测本身**永不失败**（0 退出码）：它只报告，不参与数据写入决定。

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';

const TARGETS = [
  {
    id: 'ddp',
    name: 'Federal Reserve DDP（H.15 周均）',
    url: 'https://www.federalreserve.gov/datadownload/Output.aspx'
      + '?rel=H15&series=8e83f7f17c5cea4d190d85ae6737639f'
      // lastobs=1 也会返回 200 + 0 字节（DDP 的怪癖），取 52 才稳定有正文
      + '&lastobs=52&from=&to=&filetype=csv&label=include&layout=seriescolumn',
    minBytes: 200,
    timeoutMs: 60000,
  },
  {
    id: 'bis',
    name: 'BIS CBPOL（兜底回填）',
    url: 'https://data.bis.org/static/bulk/WS_CBPOL_csv_col.zip',
    minBytes: 1000,
    // 实测本机 20s 才下完 284KB（BIS 边缘很慢），30s 会误判成超时
    timeoutMs: 120000,
  },
  {
    id: 'nyfed',
    name: '纽约联储 EFFR',
    url: 'https://markets.newyorkfed.org/api/rates/unsecured/effr/search.json'
      + '?startDate=2026-01-01&endDate=2026-01-10',
    minBytes: 100,
    timeoutMs: 60000,
  },
];

async function probe(t) {
  const t0 = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), t.timeoutMs || 60000);
  try {
    const r = await fetch(t.url, { headers: { 'User-Agent': UA }, signal: ctrl.signal, redirect: 'follow' });
    const buf = Buffer.from(await r.arrayBuffer());
    const bytes = buf.length;
    const ok = r.ok && bytes >= t.minBytes;
    return {
      id: t.id,
      name: t.name,
      host: new URL(t.url).host,
      status: r.status,
      bytes,
      ms: Date.now() - t0,
      ok,
      note: ok ? '' : (r.ok ? '响应过短（可能是 DDP 的 200 + 0 字节）' : `HTTP ${r.status}`),
    };
  } catch (e) {
    return {
      id: t.id,
      name: t.name,
      host: new URL(t.url).host,
      status: 0,
      bytes: 0,
      ms: Date.now() - t0,
      ok: false,
      note: e.name === 'AbortError' ? `超时 ${Math.round((t.timeoutMs || 60000) / 1000)}s` : String(e.message || e),
    };
  } finally {
    clearTimeout(timer);
  }
}

const results = await Promise.all(TARGETS.map(probe));
const at = new Date().toISOString();

console.log(`出口探测 ${at}`);
for (const r of results) {
  console.log(`${r.ok ? 'OK  ' : 'FAIL'} ${r.host.padEnd(30)} ${String(r.status).padStart(3)} `
    + `${String(r.bytes).padStart(8)}B ${String(r.ms).padStart(6)}ms  ${r.note}`);
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const { appendFile } = await import('node:fs/promises');
  const lines = [
    '### 联邦基金利率 · 三域名出口探测',
    '',
    '| 域名 | 用途 | 结果 | 状态码 | 体积 | 耗时 | 备注 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...results.map((r) => `| ${r.host} | ${r.name} | ${r.ok ? '可达' : '不可达'} | ${r.status || '—'} | ${r.bytes}B | ${r.ms}ms | ${r.note || '—'} |`),
  ];
  await appendFile(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}
