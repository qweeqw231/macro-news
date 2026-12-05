// tests/fed-union-fallback.test.mjs
// 2026-12-05：美联储 press_all.xml 在云端 runner 上偶发 HTTP 404（25 天 12/1619 轮）。
// 站点未变更（feeds.htm 仍列出、本机 200），失败只发生在该单个 URL 上；
// 兜底改为官方 5 个分频道 feed 的并集。这里锁定兜底行为，避免退回「404 即整源归零」。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rssSource } from '../src/sources.mjs';

const ALL = 'https://www.federalreserve.gov/feeds/press_all.xml';
const MONETARY = 'https://www.federalreserve.gov/feeds/press_monetary.xml';
const ORDERS = 'https://www.federalreserve.gov/feeds/press_orders.xml';

const item = (slug, date) => `<item>
  <title>Federal Reserve Board ${slug}</title>
  <link><![CDATA[https://www.federalreserve.gov/newsevents/pressreleases/${slug}.htm]]></link>
  <description><![CDATA[Federal Reserve Board ${slug}]]></description>
  <pubDate><![CDATA[${date}]]></pubDate>
</item>`;

const feed = (items) => `<?xml version="1.0" encoding="utf-8" ?>
<rss version="2.0"><channel><title>FRB</title>
${items.join('\n')}
</channel></rss>`;

const respond = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => body,
  json: async () => JSON.parse(body),
});

function stubFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return handler(String(url));
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

const makeSource = (extra = {}) => rssSource({
  name: '美联储',
  channel: '政策/利率',
  url: ALL,
  unionUrls: [MONETARY, ORDERS],
  limit: 30,
  tag: '央行',
  retries: 0,
  ...extra,
});

test('主入口 404 时改取官方分频道并集，字段完整且按时间倒序', async () => {
  const stub = stubFetch((u) => {
    if (u === ALL) return Promise.reject(new Error('HTTP 404'));
    if (u === MONETARY) return respond(feed([item('monetary20261203a', 'Wed, 3 Dec 2026 14:00:00 GMT')]));
    if (u === ORDERS) return respond(feed([item('orders20261204a', 'Fri, 4 Dec 2026 21:30:00 GMT')]));
    return respond('', 500);
  });
  try {
    const items = await makeSource()();
    assert.equal(stub.calls[0], ALL, '先试主入口');
    assert.equal(items.length, 2, '两个分频道要合并成 2 条，而不是只取第一个');
    assert.deepEqual(items.map((i) => i.title), [
      'Federal Reserve Board orders20261204a',
      'Federal Reserve Board monetary20261203a',
    ], '并集必须按 pubDate 倒序');
    for (const i of items) {
      assert.match(i.url, /^https:\/\/www\.federalreserve\.gov\/newsevents\/pressreleases\//);
      assert.ok(i.ts > 0, 'ts 必须解析出真实时间');
      assert.equal(i.time, new Date(i.ts * 1000).toISOString());
      assert.equal(i.source, '美联储');
      assert.equal(i.channel, '政策/利率');
      assert.deepEqual(i.tags, ['央行']);
      assert.ok(i.summary && i.content, '摘要/正文不能为空');
      assert.ok(i.id, 'id 必须存在');
    }
  } finally {
    stub.restore();
  }
});

test('分频道部分 404：其余入口照常产出，不整源失败', async () => {
  const stub = stubFetch((u) => {
    if (u === ALL) return Promise.reject(new Error('HTTP 404'));
    if (u === MONETARY) return Promise.reject(new Error('HTTP 404'));
    return respond(feed([item('orders20261204a', 'Fri, 4 Dec 2026 21:30:00 GMT')]));
  });
  try {
    const items = await makeSource()();
    assert.equal(items.length, 1);
    assert.equal(items[0].url, 'https://www.federalreserve.gov/newsevents/pressreleases/orders20261204a.htm');
  } finally {
    stub.restore();
  }
});

test('主入口与全部分频道都不可用时，错误信息含每个入口的失败原因', async () => {
  const stub = stubFetch(() => Promise.reject(new Error('HTTP 404')));
  try {
    await assert.rejects(makeSource()(), (err) => {
      assert.match(err.message, /RSS 全部入口失败/);
      assert.match(err.message, /\/feeds\/press_all\.xml → HTTP 404/);
      assert.match(err.message, /\/feeds\/press_monetary\.xml → HTTP 404/);
      assert.match(err.message, /\/feeds\/press_orders\.xml → HTTP 404/);
      return true;
    });
  } finally {
    stub.restore();
  }
});

test('主入口正常时不请求分频道（不额外放大请求量）', async () => {
  const stub = stubFetch((u) => {
    if (u === ALL) return respond(feed([item('orders20261204a', 'Fri, 4 Dec 2026 21:30:00 GMT')]));
    return respond('', 500);
  });
  try {
    const items = await makeSource()();
    assert.equal(items.length, 1);
    assert.deepEqual(stub.calls, [ALL], '成功路径必须只有 1 次请求');
  } finally {
    stub.restore();
  }
});
