/* assets/quote-status.js
 * 行情新鲜度三态（实时 / 延迟 / 本地快照）的纯逻辑。
 * 浏览器挂到 window.MacroQuoteStatus；Node 测试可 require（UMD）。
 *
 * 设计文档：docs/superpowers/specs/2026-11-03-market-freshness-2.4.0-design.md
 *
 * 硬规则：
 *   · 没有源时间 → 永远不能是 realtime；
 *   · generatedAt(now) 不是数据时间；
 *   · 本地回落 → local，文案必须写“本地快照”；
 *   · 阈值 5 分钟（REALTIME_MAX_AGE_MS）。
 */
(function (global) {
  'use strict';

  var REALTIME_MAX_AGE_MS = 5 * 60 * 1000;
  var QUOTE_TOTAL_BUDGET_MS = 2000;
  var QUOTE_EM_BUDGET_MS = 1200;
  var QUOTE_TX_BUDGET_MS = 800;
  var STATE_LABEL = {
    realtime: '实时', extended: '延长时段', delayed: '延迟', local: '本地快照',
    closed: '已收盘', holiday: '休市',
  };
  // 全局“最差”排序：本地快照 > 延迟 > 休市 > 已收盘 > 延长时段 > 实时
  var STATE_RANK = { realtime: 0, extended: 1, closed: 2, holiday: 3, delayed: 4, local: 5 };
  var BJ_MS = 8 * 3600 * 1000;

  function pad(n) { return String(n).padStart(2, '0'); }

  function bjParts(ms) {
    var d = new Date(ms + BJ_MS);
    return {
      y: d.getUTCFullYear(),
      m: pad(d.getUTCMonth() + 1),
      d: pad(d.getUTCDate()),
      hh: pad(d.getUTCHours()),
      mm: pad(d.getUTCMinutes()),
    };
  }

  /**
   * 腾讯行情字段 30 → 北京时间 ISO。
   * 支持两种实际格式：
   *   · A股/ETF：'YYYYMMDDHHMMSS'（北京时间）
   *   · 港股/美股：'YYYY/MM/DD HH:mm:ss' 或 'YYYY-MM-DD HH:mm:ss'
   * 美股的时间是**美东本地时间**，不是北京时间，必须按 America/New_York 换算。
   * 之前只认紧凑格式，导致腾讯备源时港股/美股全部 updatedAt=null，
   * 收盘后的港股被误标成「延迟（无源时间）」。
   * @param {string} s
   * @param {string} [market] 'US' 时按美东时间换算；其余按北京时间
   */
  function parseTencentTime(s, market) {
    var str = String(s || '').trim();
    var compact = str.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
    var loose = str.match(/^(\d{4})[/-](\d{2})[/-](\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
    var m = compact || loose;
    if (!m) return null;
    var y = m[1], mo = m[2], d = m[3], hh = m[4], mm = m[5], ss = m[6] || '00';
    if (market === 'US') {
      var utc = zonedToUtc(y + '-' + mo + '-' + d, Number(hh) * 60 + Number(mm), 'America/New_York');
      // UTC 毫秒 → 带秒的 ISO；clock() 会再按北京时间展示
      return new Date(utc + (Number(ss) || 0) * 1000).toISOString();
    }
    return y + '-' + mo + '-' + d + 'T' + hh + ':' + mm + ':' + ss + '+08:00';
  }

  /** epoch 秒 → 北京时间 ISO */
  function fromEpoch(sec) {
    var n = Number(sec);
    if (!Number.isFinite(n) || n <= 0) return null;
    var p = bjParts(n * 1000);
    return p.y + '-' + p.m + '-' + p.d + 'T' + p.hh + ':' + p.mm + ':00+08:00';
  }

  /** K线 bar 时间：'YYYY-MM-DD' / 'YYYY-MM-DD HH:MM' / 'YYYY-MM-DDTHH:MM' → {date,hm,iso} */
  function parseBarTime(t) {
    var s = String(t || '').trim();
    var m = s.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2})(?::\d{2})?)?$/);
    if (!m) return null;
    return {
      date: m[1],
      hm: m[2] || '',
      iso: m[1] + 'T' + (m[2] || '00:00') + ':00+08:00',
      year: m[1].slice(0, 4),
    };
  }

  function ageMs(sourceTime, now) {
    var t = Date.parse(sourceTime || '');
    if (!Number.isFinite(t)) return null;
    return Math.max(0, Number(now) - t);
  }

  function classifyState(sourceTime, now, fromLocal) {
    var age = ageMs(sourceTime, now);
    if (fromLocal) return { state: 'local', ageMs: age, hasTime: age != null };
    if (age == null) return { state: 'delayed', ageMs: null, hasTime: false };
    return {
      state: age <= REALTIME_MAX_AGE_MS ? 'realtime' : 'delayed',
      ageMs: age,
      hasTime: true,
    };
  }

  function worstState(states) {
    var out = 'realtime';
    (states || []).forEach(function (s) {
      if (!s) return;
      if (STATE_RANK[s] > STATE_RANK[out]) out = s;
    });
    return out;
  }

  /**
   * 直连备源缺了某些标的（东财批量超时 → 腾讯批次没有这些代码）时，
   * 用「上一次成功取到的直连值」补位，不让卡片跌回 quotes.json 的旧快照并标成「本地快照」。
   *   · 只补本轮没有直连真值的标的（quotes 中带 __fromLocal，或本轮完全缺失）；
   *   · 上一次直连值不比本地快照旧才用（本地快照更新鲜——如收盘后新写入的定稿——保留本地）；
   *   · 补位项带 __held:true / __fromLocal:false，状态仍按它自己的 updatedAt 如实判定
   *     （5 分钟内「实时」，更久自动变「延迟 · HH:MM」）；直连恢复后由真值覆盖。
   * @param {Array} quotes 本轮行情（含 __fromLocal 标记）
   * @param {Object} good 上一次成功的直连值表：key → quote（必须带 updatedAt）
   * @returns {Array}
   */
  function mergeLiveHold(quotes, good) {
    var src = Array.isArray(quotes) ? quotes : [];
    var gmap = good && typeof good === 'object' ? good : {};
    var heldOf = function (g) {
      var o = {};
      Object.keys(g).forEach(function (k) { o[k] = g[k]; });
      o.__fromLocal = false;
      o.__held = true;
      return o;
    };
    var out = src.map(function (q) {
      if (!q || !q.__fromLocal) return q;
      var g = gmap[q.key];
      if (!g) return q;
      var gt = Date.parse(g.updatedAt || '');
      if (!isFinite(gt)) return q;
      var lt = Date.parse(q.updatedAt || '');
      if (isFinite(lt) && lt > gt) return q;
      return heldOf(g);
    });
    var seen = {};
    out.forEach(function (q) { if (q && q.key) seen[q.key] = true; });
    Object.keys(gmap).forEach(function (key) {
      if (seen[key]) return;
      var g = gmap[key];
      if (!g || !isFinite(Date.parse(g.updatedAt || ''))) return;
      out.push(heldOf(g));
    });
    return out;
  }

  // =============== 交易时段 / 假日（2.4.1 第四态） ===============
  //
  // ⚠ 一律用 IANA 时区换算（Intl），不写死 +08:00：美/欧有夏令时，
  //   写死偏移会在 DST 前后错一小时。
  var MARKET_SESSIONS = {
    CN:    { tz: 'Asia/Shanghai',    windows: [[570, 690], [780, 900]] },  // 09:30-11:30 / 13:00-15:00
    ETF:   { tz: 'Asia/Shanghai',    windows: [[570, 690], [780, 900]] },
    HK:    { tz: 'Asia/Hong_Kong',   windows: [[570, 720], [780, 960]] },  // 09:30-12:00 / 13:00-16:00
    JP:    { tz: 'Asia/Tokyo',       windows: [[540, 690], [750, 930]] },  // 09:00-11:30 / 12:30-15:30
    KR:    { tz: 'Asia/Seoul',       windows: [[540, 930]] },              // 09:00-15:30
    // 印度 BSE：09:15-15:30 IST（孟买）
    IN:    { tz: 'Asia/Kolkata',     windows: [[555, 930]] },              // 09:15-15:30
    // 越南 HOSE：09:00-11:30 / 13:00-14:45 ICT（胡志明市；14:30-14:45 为收盘集合竞价）
    VN:    { tz: 'Asia/Ho_Chi_Minh', windows: [[540, 690], [780, 885]] },  // 09:00-11:30 / 13:00-14:45
    // 美股：2026-12-06 起改为 23/5（周日 21:00 ET 开 → 周五 20:00 ET 收，
    //   每日 20:00-21:00 ET 维护暂停），见 2026-12-03/us-23h-session-adaptation。
    // ⚠ windows 必须保持 [[570, 960]]：它是**日 K 切日/定稿**的唯一来源
    //   （dayCloseMs / lastClosedDailyDate / writePlan 都从这里派生）。
    //   2026-12-08 探针确认东财报价与日 K 都停在 16:00 ET、20:00 之后没有任何 bar
    //   ⇒ 源侧没有跟随 23/5，日 K 口径**不动**；extended/late 只参与「是否在交易」
    //   与文案，绝不能并进 windows（并进去会让 dayCloseMs 变成 1200 或 null）。
    US: {
      tz: 'America/New_York',
      windows: [[570, 960]],                 // 09:30-16:00：日盘，日 K 定稿口径
      extended: true,                        // 启用 23/5 模型：00:00-09:30 / 16:00-20:00 算延长时段，
                                             // 20:00-21:00 维护暂停，21:00-24:00 夜盘（次日须为交易日）
      maintenance: [1200, 1260],             // 20:00-21:00 ET 维护暂停
      sundayFrom: 1260,                      // 周日 21:00 开新一周（周一必须是交易日）
    },
    EU:    { tz: 'Europe/Berlin',    windows: [[540, 1050]] },             // 09:00-17:30（德/法）
    DE:    { tz: 'Europe/Berlin',    windows: [[540, 1050]] },             // Xetra 09:00-17:30 CET
    FR:    { tz: 'Europe/Berlin',    windows: [[540, 1050]] },             // Euronext Paris 09:00-17:30 CET
    UK:    { tz: 'Europe/London',    windows: [[480, 990]] },              // 08:00-16:30
    // 上海金（上金所 Au99.99）：日盘 09:00-15:30，夜盘 20:00-次日 02:30。
    //   · 夜盘窗口右端 1590 > 1440，sessionAt 用 minutes / minutes+1440 双判；
    //   · tail:150 → 周六 00:00-02:30 仍算周五夜盘在交易；
    //   · gapAsPost → 15:30-20:00 这段空档是「已收盘」，不是「午间休市」。
    SGE:   {
      tz: 'Asia/Shanghai', windows: [[540, 930], [1200, 1590]],
      tail: 150, gapAsPost: true,
    },
  };
  var WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

  // 24 小时连续、没有交易所式开收盘的市场单独放一张表。
  // ⚠ 刻意**不**并进 MARKET_SESSIONS：src/kline-finalize.mjs 用
  //   `MARKET_SESSIONS[market]` 是否存在来区分「交易所日线」与「24h 市场日线」，
  //   并进同一张表会让 FX 的日 K 定稿走错分支。
  //
  // FX：周一 06:00 开盘 → 周六 06:00 收盘（北京），即固定 22:00 UTC 切日。
  //   这个 06:00 的口径真源是 src/fx-calendar.mjs（kline-finalize / snapshot 都从那里派生）；
  //   浏览器端无法 import ESM，所以这里保留一份同值配置，并由
  //   tests/fx-calendar.test.mjs 交叉校验两处一致（改一处必须改另一处）。
  //   用途仅限「周末判成休市/已收盘」，不参与日 K 定稿。
  var CONTINUOUS_SESSIONS = {
    FX: {
      tz: 'Asia/Shanghai', windows: [[360, 1800]],
      tail: 360, openWeekday: 1,
      note: '24h 连续：周一 06:00 开盘 → 周六 06:00 收盘（= 22:00 UTC 日切）',
    },
    // CMDTY（伦敦金/银、布伦特）：周一 06:00 开盘 → 周六 05:00 收盘（北京），
    //   每天 05:00-06:00 是唯一休市窗口。
    //   · 与 src/kline-finalize.mjs 的 NO_SESSION_CLOSE.CMDTY（北京 05:00 收盘、
    //     D+1 05:00 定稿）是同一个口径：05:00-06:00 状态为「已收盘」，K 线也在 05:00
    //     之后定稿，不会出现「状态说在交易、K 线已定稿」的自相矛盾。
    //   · tail:300 → 周六 00:00-05:00 仍算周五那根；openWeekday:1 → 周一 06:00 前是周末。
    //   · 刻意不做夏令时区分：仓库的收盘/定稿口径本身就固定北京 05:00，
    //     跟着伦敦/纽约夏令时位移反而与定稿时刻打架。
    CMDTY: {
      tz: 'Asia/Shanghai', windows: [[360, 1740]],
      tail: 300, openWeekday: 1,
      note: '24h 准连续：周一 06:00 开盘 → 周六 05:00 收盘（05:00-06:00 日间休市）；全天休市沿用 UK 银行假日表',
    },
    // CRYPTO（比特币）：7×24 无休市，日切北京 08:00（= UTC 00:00，与本站新闻日一致）。
    //   · always:true 让 sessionAt 跳过「周末 → 休市」分支；没有它，周六周日会显示休市。
    //   · 不做 holiday 判断（没有节假日表），也不参与日 K 定稿：
    //     定稿口径在 src/kline-finalize.mjs 的 NO_SESSION_CLOSE.CRYPTO。
    CRYPTO: {
      tz: 'Asia/Shanghai', windows: [[0, 1440]], always: true,
      note: '7×24 连续：无休市，北京 08:00 切日（= UTC 00:00）',
    },
    // FUT（CME 股指期货，站内只有 NQ 纳指100期货）：周日 18:00 ET 开 → 周五 17:00 ET 收，
    //   每天 17:00-18:00 ET 是日结算暂停。
    //   ⚠ 不要把暂停结束改成 18:05：东财分钟 K 的标签是**区间结束时刻**，5 分钟 K 的「18:05」
    //     那根覆盖 18:00-18:05；1 分钟 K 实测恢复首根是 18:01 ET ⇒ 真实恢复交易就是 18:00。
    //     保持 18:00 的代价只是 5 分钟周期在 18:00-18:05 还没有新 bar（1 分钟周期有），
    //     属 5 分钟粒度的固有表现；改成 18:05 反而会让 18:00-18:05 有 1 分钟 K 而卡片
    //     说「结算暂停」，矛盾更硬。
    //   · 与现货 US 的 23/5 **正好错位**：现货 20:00-21:00 ET 维护暂停，期货这时照常交易；
    //     期货 17:00-18:00 ET 暂停，现货这时还在延长时段。⇒ 不能复用 US 配置。
    //   · 刻意**不**放进 MARKET_SESSIONS：期货不做日 K 定稿（src/kline-finalize.mjs 用
    //     `MARKET_SESSIONS[market]` 是否存在判定「交易所日线」），放进同一张表会让
    //     FUT 的日 K 走错分支、写出未收盘的 bar。
    //   · 期货没有对应假日表（CME 假期与美股不同）⇒ cfg.markets 为空，节假日会显示「交易中」，
    //     这是已知能力边界，不伪造。windows 只作口径记录，实际判定在 futuresSession()。
    FUT: {
      tz: 'America/New_York', windows: [[1080, 2460]],
      futures: true, maintenance: [1020, 1080],
      note: 'CME 股指期货：周日 18:00 → 周五 17:00（ET），每日 17:00-18:00 结算暂停',
    },
  };
  var cfgFor = function (market) { return MARKET_SESSIONS[market] || CONTINUOUS_SESSIONS[market]; };

  /** IANA 时区下的本地年月日/时分/星期 */
  function tzParts(ms, tz) {
    var fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hour12: false, hourCycle: 'h23',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'short',
    });
    var o = {};
    fmt.formatToParts(new Date(Number(ms))).forEach(function (p) { o[p.type] = p.value; });
    var hh = Number(o.hour) % 24;
    return {
      y: Number(o.year), m: Number(o.month), d: Number(o.day),
      hh: hh, mm: Number(o.minute), wd: WD[o.weekday],
      date: o.year + '-' + o.month + '-' + o.day,
      minutes: hh * 60 + Number(o.minute),
    };
  }

  /** 某毫秒在指定时区的 UTC 偏移（毫秒） */
  function tzOffsetMs(ms, tz) {
    var p = tzParts(ms, tz);
    return Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm) - Number(ms);
  }

  /** 时区本地「日期 + 当日分钟」→ UTC 毫秒（两遍修正 DST） */
  function zonedToUtc(dateStr, minutes, tz) {
    var a = String(dateStr).split('-').map(Number);
    var hh = Math.floor(minutes / 60);
    var mm = minutes % 60;
    var guess = Date.UTC(a[0], a[1] - 1, a[2], hh, mm);
    var t = guess - tzOffsetMs(guess, tz);
    return guess - tzOffsetMs(t, tz);
  }

  function shiftDate(dateStr, deltaDays) {
    var a = String(dateStr).split('-').map(Number);
    var d = new Date(Date.UTC(a[0], a[1] - 1, a[2] + deltaDays));
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
  }

  function weekdayOf(dateStr) {
    var a = String(dateStr).split('-').map(Number);
    return new Date(Date.UTC(a[0], a[1] - 1, a[2])).getUTCDay();
  }

  function calKey(market, calendar) {
    var a = calendar && calendar.aliases;
    return (a && a[market]) || market;
  }

  function holidaySet(market, calendar) {
    var cal = calendar || {};
    var cov = cal.coverage || {};
    var arr = (cal.markets && cal.markets[calKey(market, calendar)]) || [];
    var set = {};
    // 超出表覆盖范围 ⇒ 不猜：返回空集合，只按交易时段显示“已收盘”
    if (!cov.from || !cov.to || String(cal.updatedAt || '').length === 0) return set;
    arr.forEach(function (d) { if (d >= cov.from && d <= cov.to) set[d] = 1; });
    return set;
  }

  // =============== 半日市（2.4.7） ===============
  // halfDays 条目：{date:'YYYY-MM-DD', closeTime:'12:00', sessionNote, source}
  // 半日市当天只保留 closeTime 之前的交易窗口；收盘后不再显示「交易中」。
  function parseHm(s) {
    var m = String(s || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    var hh = Number(m[1]);
    var mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return hh * 60 + mm;
  }

  function halfDayFor(market, date, calendar) {
    var arr = (calendar && calendar.halfDays && calendar.halfDays[calKey(market, calendar)]) || [];
    for (var i = 0; i < arr.length; i++) {
      if (arr[i] && arr[i].date === date) return arr[i];
    }
    return null;
  }

  /** 休市日「同日重开」时刻（本地分钟数）：仅 FUT 这类夜盘品种使用，如 17:00 ET */
  function holidayReopenFor(market, date, calendar) {
    var map = calendar && calendar.holidayReopen && calendar.holidayReopen[calKey(market, calendar)];
    if (!map || !map[date]) return null;
    return parseHm(map[date]);
  }

  /** 某日的有效交易窗口（半日市截断到 closeTime） */
  function sessionWindows(market, date, calendar) {
    var cfg = cfgFor(market);
    if (!cfg) return [];
    var hd = halfDayFor(market, date, calendar);
    if (!hd) return cfg.windows;
    var close = parseHm(hd.closeTime);
    if (close == null) return cfg.windows;
    return cfg.windows
      .map(function (w) { return [w[0], Math.min(w[1], close)]; })
      .filter(function (w) { return w[0] < w[1]; });
  }

  /** 某日的收盘分钟（半日市用 closeTime） */
  function closeMinutesFor(market, date, calendar) {
    var hd = halfDayFor(market, date, calendar);
    if (hd) {
      var c = parseHm(hd.closeTime);
      if (c != null) return c;
    }
    var cfg = cfgFor(market);
    return cfg ? cfg.windows[cfg.windows.length - 1][1] : null;
  }

  /**
   * 某日全部收盘时刻（分钟）。跨日市场（上海金夜盘到 1590）一天有两个收盘，
   * 只取最后一个会把 15:30 的日盘收盘吞掉，所以 lastCloseBefore 用这个列表。
   */
  function closeMinutesAll(market, date, calendar) {
    var cfg = cfgFor(market);
    if (!cfg) return [];
    var hd = halfDayFor(market, date, calendar);
    if (hd) {
      var c = parseHm(hd.closeTime);
      if (c != null) return [c];
    }
    return cfg.windows.map(function (w) { return w[1]; });
  }

  function isTradingDay(market, dateStr, calendar) {
    var wd = weekdayOf(dateStr);
    if (!Number.isFinite(wd) || wd === 0 || wd === 6) return false;
    return !holidaySet(market, calendar)[dateStr];
  }

  /**
   * 「日盘 + 延长时段 + 每日维护暂停」的市场（目前只有美股 23/5）。
   * 与普通 windows 市场的区别：
   *   · 00:00-20:00 ET 都算交易中（00:00-09:30 与 16:00-20:00 为延长时段）；
   *   · 20:00-21:00 维护暂停（phase=post 且 maintenance=true）；
   *   · 21:00 之后只有**次日是交易日**才有夜盘（周五 21:00 之后就是周末）；
   *   · 周日 21:00 开新一周，前提是周一为交易日。
   * ⚠ windows 仍是日盘 09:30-16:00，日 K 定稿时刻只认 windows（dayCloseMs）。
   */
  function extendedSession(base, cfg, market, p, calendar) {
    var maint = cfg.maintenance || [1200, 1260];
    var win = cfg.windows[0] || [570, 960];
    if (p.wd === 0) {
      if (cfg.sundayFrom != null && p.minutes >= cfg.sundayFrom
          && isTradingDay(market, shiftDate(p.date, 1), calendar)) {
        base.phase = 'open';
        base.venue = 'extended';
        return base;
      }
      base.phase = 'weekend';
      return base;
    }
    if (p.wd === 6) { base.phase = 'weekend'; return base; }
    if (p.minutes < maint[0]) {
      // 半日市：日盘 13:00 收完当天就结束，不再开延长时段
      if (base.halfDay) {
        var close = closeMinutesFor(market, p.date, calendar);
        if (close != null && p.minutes >= close) { base.phase = 'post'; return base; }
      }
      base.phase = 'open';
      base.venue = (p.minutes >= win[0] && p.minutes < win[1]) ? 'regular' : 'extended';
      return base;
    }
    if (p.minutes < maint[1]) {
      base.phase = 'post';
      base.maintenance = true;
      return base;
    }
    if (isTradingDay(market, shiftDate(p.date, 1), calendar)) {
      base.phase = 'open';
      base.venue = 'extended';
      return base;
    }
    base.phase = 'post';
    return base;
  }

  /**
   * 期货时段（目前只有 CME 股指期货 FUT）。
   * 与 24h 连续市场 / 交易所时段的区别：
   *   · 周日晚 18:00 ET 开新一周，周五 17:00 ET 收（不是「周一开、周五收」）；
   *   · 每天 17:00-18:00 ET 结算暂停（phase=post + maintenance）；
   *   · 00:00-17:00 属于**前一晚 18:00 开始**的那一节，所以全天先判「在盘中」；
   *   · 09:30-16:00 ET 视为 regular（与现货同一段），其余 open 一律 extended。
   * ⚠ 没有假日表：节假日按「交易日」处理（已知边界，见 CONTINUOUS_SESSIONS.FUT 注释）。
   */
  function futuresSession(base, cfg, market, p, calendar) {
    var close = (cfg.maintenance || [1020, 1080])[0];
    var resume = (cfg.maintenance || [1020, 1080])[1];
    // 休市日：默认全天 holiday；若日历给了同日重开时刻（holidayReopen），
    // 到点后进入晚间时段（venue=extended），次日 00:00 起由正常逻辑接续。
    if (holidaySet(market, calendar)[p.date]) {
      var reopen = holidayReopenFor(market, p.date, calendar);
      if (reopen == null || p.minutes < reopen) {
        base.phase = 'holiday';
        base.holiday = true;
        return base;
      }
      base.phase = 'open';
      base.venue = (p.minutes >= 570 && p.minutes < 960) ? 'regular' : 'extended';
      return base;
    }
    // 提前收市日（如平安夜 13:15 ET）：收盘后直接 post，当日不再开夜盘。
    var hd = halfDayFor(market, p.date, calendar);
    var hdClose = hd ? parseHm(hd.closeTime) : null;
    if (hdClose != null && p.wd >= 1 && p.wd <= 5) {
      if (p.minutes >= hdClose) { base.phase = 'post'; return base; }
      base.phase = 'open';
      base.venue = (p.minutes >= 570 && p.minutes < 960) ? 'regular' : 'extended';
      return base;
    }
    if (p.wd === 0) {
      // 周日 18:00 开新一周（周一必须是交易日，与 US 的 sundayFrom 同语义）
      if (p.minutes >= resume && isTradingDay(market, shiftDate(p.date, 1), calendar)) {
        base.phase = 'open';
        base.venue = 'extended';
        return base;
      }
      base.phase = 'weekend';
      return base;
    }
    if (p.wd === 6) { base.phase = 'weekend'; return base; }
    // 周五 17:00 之后直接进周末（不再有 18:00 的晚盘）
    if (p.wd === 5 && p.minutes >= close) { base.phase = 'post'; return base; }
    if (p.minutes >= close && p.minutes < resume) {
      base.phase = 'post';
      base.maintenance = true;
      return base;
    }
    base.phase = 'open';
    base.venue = (p.minutes >= 570 && p.minutes < 960) ? 'regular' : 'extended';
    return base;
  }

  /**
   * 期货「最近一次已完成的收盘」。
   * 不能复用 closeMinutesAll：FUT 的窗口是 [[1080, 2460]]（18:00 → 次日 17:00），
   * 按「日期 D + 2460 分钟」换算会把周五的收盘算成周六 17:00，
   * 导致周末把「已收盘」误标成「延迟」。
   * 这里改为直接按**工作日 17:00 ET** 回溯：周六/周日没有收盘，节假日不排除。
   */
  function futuresLastClose(cfg, now, p, market, calendar) {
    var close = (cfg.maintenance || [1020, 1080])[0];
    for (var i = 0; i <= 14; i++) {
      var date = shiftDate(p.date, -i);
      var wd = weekdayOf(date);
      if (wd === 0 || wd === 6) continue;
      // 休市日不算收盘日；半日市按提前收盘时刻
      if (market && !isTradingDay(market, date, calendar)) continue;
      var hd = market ? halfDayFor(market, date, calendar) : null;
      var c = hd ? parseHm(hd.closeTime) : null;
      var ms = zonedToUtc(date, c != null ? c : close, cfg.tz);
      if (ms <= Number(now)) {
        var q = tzParts(ms, cfg.tz);
        return { ms: ms, date: q.date, hm: pad(q.hh) + ':' + pad(q.mm) };
      }
    }
    return null;
  }

  /**
   * 当前市场阶段：open / lunch / pre / post / weekend / holiday / unknown
   * @returns {{known:boolean, phase:string, local?:object, tz?:string,
   *            venue?:'regular'|'extended', maintenance?:boolean}}
   */
  function sessionAt(market, now, calendar) {
    var cfg = cfgFor(market);
    if (!cfg) return { known: false, phase: 'unknown' };
    var p = tzParts(now, cfg.tz);
    var hd = halfDayFor(market, p.date, calendar);
    var base = {
      known: true, phase: 'post', local: p, tz: cfg.tz, holiday: false,
      halfDay: !!hd,
      closeTime: hd ? hd.closeTime : null,
    };
    if (holidaySet(market, calendar)[p.date] && !cfg.futures) {
      base.phase = 'holiday';
      base.holiday = true;
      return base;
    }
    if (cfg.always) { base.phase = 'open'; return base; }
    if (cfg.extended) return extendedSession(base, cfg, market, p, calendar);
    if (cfg.futures) return futuresSession(base, cfg, market, p, calendar);
    if (p.wd === 0 || p.wd === 6) {
      // 上海金周五夜盘会跨到周六 02:30：周六凌晨仍算交易中，周日整日休市
      if (p.wd === 6 && cfg.tail && p.minutes < cfg.tail) { base.phase = 'open'; return base; }
      base.phase = 'weekend';
      return base;
    }
    var wins = sessionWindows(market, p.date, calendar);
    if (!wins.length) { base.phase = 'post'; return base; }
    // 周一 06:00 之前仍属周末（FX）：此时「昨天窗口跨日」的判定会把 00:00-06:00
    // 误算进周日的窗口，必须先按「本周开盘时刻」挡掉。
    if (cfg.openWeekday != null && p.wd === cfg.openWeekday && p.minutes < wins[0][0]) {
      base.phase = 'weekend';
      return base;
    }
    // 先判「在不在盘中」：跨日品种（上海金）凌晨 00:00-02:30 属于昨天窗口的尾巴，
    // 若先做 p.minutes < wins[0][0] 的盘前判断，会把这段夜盘误判成 pre。
    for (var i = 0; i < wins.length; i++) {
      var a = wins[i][0];
      var b = wins[i][1];
      if ((p.minutes >= a && p.minutes < b) ||
          (b > 1440 && p.minutes + 1440 >= a && p.minutes + 1440 < b)) {
        base.phase = 'open';
        return base;
      }
    }
    var crossDay = wins[wins.length - 1][1] > 1440;
    if (!crossDay && p.minutes < wins[0][0]) { base.phase = 'pre'; return base; }
    for (var k = 0; k < wins.length - 1; k++) {
      if (p.minutes >= wins[k][1] && p.minutes < wins[k + 1][0]) {
        if (cfg.gapAsPost) { base.phase = 'post'; return base; }
        base.phase = 'lunch';
        return base;
      }
    }
    base.phase = 'post';
    return base;
  }

  /** 最近一次已完成的收盘（本地日期 + 收盘分钟 → UTC 毫秒） */
  function lastCloseBefore(market, now, calendar) {
    var cfg = cfgFor(market);
    if (!cfg) return null;
    var p = tzParts(now, cfg.tz);
    if (cfg.futures) return futuresLastClose(cfg, now, p, market, calendar);
    for (var i = 0; i <= 14; i++) {
      var date = shiftDate(p.date, -i);
      if (!isTradingDay(market, date, calendar)) continue;
      var ends = closeMinutesAll(market, date, calendar);
      // 同日多个收盘要从晚到早找：上海金 16:00 时最近的收盘是当日 15:30，
      // 而不是当日 02:30（那是前一交易日夜盘的尾巴）。
      for (var j = ends.length - 1; j >= 0; j--) {
        var ms = zonedToUtc(date, ends[j], cfg.tz);
        if (ms <= Number(now)) {
          // date/hm 一律从换算后的时刻反推：跨日收盘（1590 → 次日 02:30）不能直接除 60
          var q = tzParts(ms, cfg.tz);
          return { ms: ms, date: q.date, hm: pad(q.hh) + ':' + pad(q.mm) };
        }
      }
    }
    return null;
  }

  /**
   * 某日「日线那根 bar」的收盘时刻（UTC 毫秒）。
   * 与 lastCloseBefore 的区别：只取**当日日盘**的最后一个收盘，
   *   · 港股 12:00 午休不算收盘（日线要等 16:00）；
   *   · 上海金夜盘 26:30 不算当日日线收盘（日线要等 15:30）。
   * 跨日窗口（end > 1440）一律排除。
   */
  function dayCloseMs(market, dateStr, calendar) {
    var cfg = cfgFor(market);
    if (!cfg) return null;
    var ends = sessionWindows(market, dateStr, calendar)
      .map(function (w) { return w[1]; })
      .filter(function (m) { return m <= 1440; });
    if (!ends.length) return null;
    return zonedToUtc(dateStr, Math.max.apply(null, ends), cfg.tz);
  }

  /** 最近一个「日线已收盘」的交易日（按市场本地日期） */
  function lastClosedDailyDate(market, now, calendar) {
    var cfg = MARKET_SESSIONS[market];
    if (!cfg) return null;
    var p = tzParts(now, cfg.tz);
    for (var i = 0; i <= 14; i++) {
      var d = shiftDate(p.date, -i);
      if (!isTradingDay(market, d, calendar)) continue;
      var ms = dayCloseMs(market, d, calendar);
      if (ms != null && ms <= Number(now)) return d;
    }
    return null;
  }

  /**
   * 最近一个交易日的开盘时刻（UTC 毫秒）。
   * 节假日当天源端常停在上一交易日（甚至提前收盘的末笔，早于模型里的 05:00 收盘），
   * 只要源时间落在最近交易日时段内，就属于「休市」而不是「延迟」。
   */
  function lastSessionStartBefore(market, now, calendar) {
    var cfg = cfgFor(market);
    if (!cfg) return null;
    var p = tzParts(now, cfg.tz);
    if (cfg.futures) {
      // 期货交易日 D 的夜盘从前一日 18:00 ET 开始（如 12-24 交易日 = 12-23 18:00 ET 起）
      var resume = (cfg.maintenance || [1020, 1080])[1];
      for (var fi = 0; fi <= 14; fi++) {
        var fdate = shiftDate(p.date, -fi);
        if (!isTradingDay(market, fdate, calendar)) continue;
        var fstart = zonedToUtc(shiftDate(fdate, -1), resume, cfg.tz);
        if (fstart <= Number(now)) return fstart;
      }
      return null;
    }
    for (var i = 0; i <= 14; i++) {
      var date = shiftDate(p.date, -i);
      if (!isTradingDay(market, date, calendar)) continue;
      var wins = sessionWindows(market, date, calendar);
      if (!wins.length) continue;
      var start = zonedToUtc(date, wins[0][0], cfg.tz);
      if (start <= Number(now)) return start;
    }
    return null;
  }

  function classifySession(sourceTime, now, market, calendar) {
    var age = ageMs(sourceTime, now);
    var info = sessionAt(market, now, calendar);
    if (!info.known) return classifyState(sourceTime, now, false);
    var maint = !!info.maintenance;
    if (age == null) return {
      state: 'delayed', phase: info.phase, hasTime: false, ageMs: null,
      halfDay: !!info.halfDay, maintenance: maint,
    };
    if (info.phase === 'open') {
      if (age <= REALTIME_MAX_AGE_MS) {
        return {
          state: 'realtime', phase: info.phase, hasTime: true, ageMs: age,
          venue: info.venue || null,
        };
      }
      // 延长时段（美股 23/5 的盘前/盘后/夜盘）：东财报价停在 16:00 ET 是**源的能力边界**，
      //   不是本站抓取延迟。只要源时间已达最近一次 16:00 收盘，就归「延长时段」，
      //   由文案写明“源未更新（16:00）”，不能标“延迟”。
      // ⚠ 期货（FUT）不走这条：CME 23 小时连续交易，新浪 hf_NQ 与东财都不会停在 17:00 ET，
      //   报价久未更新就是采集/上游链路滞后 ⇒ 仍归「延迟」，否则会写成“源未更新（17:00）”。
      var cfgM = cfgFor(market);
      if (info.venue === 'extended' && !(cfgM && cfgM.futures)) {
        var lcE = lastCloseBefore(market, now, calendar);
        var srcE = Date.parse(sourceTime || '');
        if (lcE && Number.isFinite(srcE) && srcE >= lcE.ms - 2 * 60 * 1000) {
          return {
            state: 'extended', phase: info.phase, hasTime: true, ageMs: age,
            lastClose: lcE, venue: 'extended',
          };
        }
      }
      return { state: 'delayed', phase: info.phase, hasTime: true, ageMs: age };
    }
    var lc = lastCloseBefore(market, now, calendar);
    var src = Date.parse(sourceTime || '');
    var isHalfPost = !!(info.halfDay && info.phase === 'post' && lc
      && info.local && lc.date === info.local.date);
    // 半日市收盘后：哪怕源仍返回上一交易日的旧价，也归「已收盘」，
    // 不能让提前收市被误标成「延迟」。
    if (isHalfPost && Number.isFinite(src)) {
      return {
        state: 'closed', phase: 'post', hasTime: true, ageMs: age,
        lastClose: lc, halfDay: true, maintenance: maint,
      };
    }
    // 节假日：源端停在最近一个交易日（含半日市提前收盘的末笔，可能早于模型收盘）
    // ⇒ 归「休市」，不能把「海外休市」说成本站抓取延迟。
    if (info.phase === 'holiday' && Number.isFinite(src)) {
      var holStart = lastSessionStartBefore(market, now, calendar);
      if (holStart != null && src >= holStart) {
        return {
          state: 'holiday', phase: info.phase, hasTime: true, ageMs: age, lastClose: lc,
          halfDay: isHalfPost, maintenance: maint,
        };
      }
    }
    // 源时间达到/超过最近一次收盘 ⇒ 这是“收盘价”，不是“陈旧延迟”
    if (lc && Number.isFinite(src) && src >= lc.ms - 2 * 60 * 1000) {
      return {
        state: info.phase === 'holiday' ? 'holiday' : 'closed',
        phase: info.phase, hasTime: true, ageMs: age, lastClose: lc,
        halfDay: isHalfPost, maintenance: maint,
      };
    }
    return {
      state: 'delayed', phase: info.phase, hasTime: true, ageMs: age,
      lastClose: lc, maintenance: maint,
    };
  }

  /** 相对陈旧度：刚刚 / N 分钟前 / N 小时前 / 昨日收盘 / N 天前 */
  function relativeAge(sourceTime, now, opts) {
    var o = opts || {};
    var age = ageMs(sourceTime, now);
    if (age == null) return '时间未知';
    if (o.daily) {
      var p = bjParts(Number(now));
      var today = p.y + '-' + p.m + '-' + p.d;
      var date = String(o.date || '');
      if (date === today) return '刚刚';
      var yesterday = bjParts(Number(now) - 86400000);
      var y = yesterday.y + '-' + yesterday.m + '-' + yesterday.d;
      if (date === y) return '昨日收盘';
      var days = Math.floor((Date.parse(today + 'T00:00:00+08:00') - Date.parse(date + 'T00:00:00+08:00')) / 86400000);
      return Number.isFinite(days) && days > 1 ? days + ' 天前' : '昨日收盘';
    }
    if (o.yearly) {
      var yp = bjParts(Number(now));
      if (String(o.date || '') === yp.y) return '今年';
      var ys = Number(o.date);
      return Number.isFinite(ys) ? (yp.y - ys) + ' 年前' : '时间未知';
    }
    if (age < 60 * 1000) return '刚刚';
    if (age < 60 * 60 * 1000) return Math.floor(age / 60000) + ' 分钟前';
    if (age < 24 * 60 * 60 * 1000) return Math.floor(age / 3600000) + ' 小时前';
    var pp = bjParts(Number(now));
    var today2 = pp.y + '-' + pp.m + '-' + pp.d;
    var dd = String(o.date || '');
    if (dd && dd !== today2) {
      var y2 = bjParts(Number(now) - 86400000);
      if (dd === y2.y + '-' + y2.m + '-' + y2.d) return '昨日';
    }
    return Math.floor(age / 86400000) + ' 天前';
  }

  function clock(sourceTime, now, withDate) {
    var t = Date.parse(sourceTime || '');
    if (!Number.isFinite(t)) return '';
    var p = bjParts(t);
    if (!withDate) return p.hh + ':' + p.mm;
    var n = bjParts(Number(now));
    return (p.y === n.y ? p.m + '-' + p.d : p.y + '-' + p.m + '-' + p.d) + ' ' + p.hh + ':' + p.mm;
  }

  /**
   * 报价状态。返回卡片文案、汇总文案、页脚文案、状态。
   * @param {{sourceTime?:string, now?:number, fromLocal?:boolean}} o
   */
  function quoteStatus(o) {
    var opts = o || {};
    var now = opts.now == null ? Date.now() : opts.now;
    var fromLocal = !!opts.fromLocal;
    var c = fromLocal
      ? classifyState(opts.sourceTime, now, true)
      : classifySession(opts.sourceTime, now, opts.market, opts.calendar);
    var tm = clock(opts.sourceTime, now, false);
    var age = relativeAge(opts.sourceTime, now, {});
    var label = STATE_LABEL[c.state];
    // 维护暂停（美股 23/5 每日 20:00-21:00 ET）：不是收盘，也不是延迟，
    // 也不能把最近一次 16:00 收盘时刻写成“现在”。
    if (c.maintenance) {
      // 期货的每日 17:00-18:00 ET 是日结算暂停，不是现货 20:00-21:00 ET 的维护窗口
      var mCard = opts.market === 'FUT'
        ? '结算暂停（17:00–18:00 ET）'
        : '维护暂停（20:00–21:00 ET）';
      var mClose = c.lastClose && c.lastClose.hm ? ' · 最近收盘 ' + c.lastClose.hm + ' ET' : '';
      return {
        state: 'closed',
        card: mCard,
        summary: mCard + mClose,
        footer: '行情 维护暂停',
        label: '维护暂停',
        ageMs: c.ageMs,
        phase: c.phase,
      };
    }
    // 延长时段 + 源停在 16:00 ET：必须写明“源未更新”，不能标“延迟”
    // （延迟会把数据源的能力边界说成本站的抓取问题）。
    if (c.state === 'extended') {
      var eh = c.lastClose && c.lastClose.hm ? c.lastClose.hm : '16:00';
      var eCard = '延长时段 · 源未更新（' + eh + '）';
      var eStamp = clock(opts.sourceTime, now, true);
      return {
        state: 'extended',
        card: eCard,
        summary: eCard + (eStamp ? ' · 数据 ' + eStamp : ''),
        footer: '行情 延长时段',
        label: STATE_LABEL.extended,
        ageMs: c.ageMs,
        phase: c.phase,
      };
    }
    if (c.state === 'closed' || c.state === 'holiday') {
      var srcStamp = clock(opts.sourceTime, now, true);
      // 卡片上的时刻必须是**收盘时刻**，不是数据写入/抓取时刻：
      // 上证 15:00 收盘后，行情源直到 16:11 仍在刷新时间戳，写 16:11 会被当成收盘价产生时间。
      // 但若源时间早于最近收盘（半日市仍显示上一交易日旧价），旧价不能被写成今天的收盘时刻。
      var srcMs = Date.parse(opts.sourceTime || '');
      var closeISO = c.state === 'closed' && c.lastClose && Number.isFinite(c.lastClose.ms)
        && Number.isFinite(srcMs) && srcMs >= c.lastClose.ms - 2 * 60 * 1000
        ? new Date(c.lastClose.ms).toISOString()
        : '';
      var stamp = closeISO ? clock(closeISO, now, true) : srcStamp;
      var lbl = c.state === 'holiday' ? '休市'
        : (c.phase === 'lunch' ? '午间休市'
          : (c.halfDay ? '已收盘（半日市）'
            : (opts.priceSource === 'dailyK' ? '收盘（日线）' : '已收盘')));
      var rel0 = relativeAge(closeISO || opts.sourceTime, now, {});
      // 收盘时刻与源时间不同时，把源时间作为「更新」单独标出，两种时间不混为一谈。
      var upd = closeISO && srcStamp && srcStamp !== stamp
        ? ' · 更新 ' + clock(opts.sourceTime, now, false)
        : '';
      return {
        state: c.state,
        card: lbl + (stamp ? ' · ' + stamp : ''),
        summary: lbl + (stamp ? ' · ' + stamp : '') + upd +
          (rel0 !== '时间未知' ? ' · ' + rel0 : ''),
        footer: '行情 ' + lbl,
        label: lbl,
        ageMs: c.ageMs,
        phase: c.phase,
        halfDay: !!c.halfDay,
      };
    }
    if (c.state === 'local') {
      var data = tm ? '数据时间 ' + tm : '数据时间未知';
      var localStamp = clock(opts.sourceTime, now, true);
      return {
        state: c.state,
        // 卡片必须带具体时刻：只写「本地快照」无法判断这份数据是什么时候的
        card: '本地快照' + (localStamp ? ' · ' + localStamp : ''),
        summary: '本地快照 · ' + data + (age !== '时间未知' ? ' · ' + age : ''),
        footer: '行情 本地快照' + (age !== '时间未知' ? ' ' + age : ''),
        label: label,
        ageMs: c.ageMs,
      };
    }
    if (!c.hasTime) {
      // 没有源时间不等于「数据不可用」：市场已收盘/休市时，手里的值就是终值。
      // 之前一律落「延迟（无源时间）」，导致港股 16:00 收盘后仍被标成延迟。
      var ph = c.phase;
      var half = !!c.halfDay;
      if (ph === 'holiday' || ph === 'weekend') {
        var hLbl = '休市';
        return {
          state: 'holiday',
          card: hLbl + '（无源时间）',
          summary: hLbl + ' · 数据时间未知',
          footer: '行情 ' + hLbl,
          label: hLbl,
          ageMs: null,
          phase: ph,
        };
      }
      if (ph === 'lunch') {
        return {
          state: 'closed',
          card: '午间休市（无源时间）',
          summary: '午间休市 · 数据时间未知',
          footer: '行情 午间休市',
          label: '午间休市',
          ageMs: null,
          phase: ph,
        };
      }
      if (ph === 'post' || ph === 'pre') {
        var cLbl = half ? '已收盘（半日市）' : '已收盘';
        return {
          state: 'closed',
          card: cLbl + '（无源时间）',
          summary: cLbl + ' · 数据时间未知',
          footer: '行情 ' + cLbl,
          label: cLbl,
          ageMs: null,
          phase: ph,
          halfDay: half,
        };
      }
      return {
        state: 'delayed',
        card: '延迟（无源时间）',
        summary: '数据时间未知 · 延迟',
        footer: '行情 延迟（无源时间）',
        label: '延迟',
        ageMs: null,
        phase: ph,
      };
    }
    // 2.9.0：收盘后但源时间还停在该市场收盘之前 ⇒ 这是盘中值，不是收盘价。
    //   11-06 事故：本机 15:52 的 quotes.json 里港股是 15:53（收市竞价前），
    //   卡片只写「延迟」，下游与人都看不出它不能当收盘价。
    if (c.phase === 'post' && c.lastClose) {
      var srcMs = Date.parse(opts.sourceTime || '');
      if (Number.isFinite(srcMs) && srcMs < c.lastClose.ms) {
        var sp = bjParts(srcMs);
        var srcDate = sp.y + '-' + sp.m + '-' + sp.d;
        if (srcDate === c.lastClose.date) {
          return {
            state: 'delayed',
            card: (tm ? tm + ' · ' : '') + '盘中值·未定稿',
            summary: '更新于 ' + tm + ' · ' + age + ' · 盘中值·未定稿（早于收盘 ' + c.lastClose.hm + '）',
            footer: '行情 盘中值·未定稿',
            label: '盘中值·未定稿',
            ageMs: c.ageMs,
            partial: true,
          };
        }
      }
    }
    return {
      state: c.state,
      card: tm + ' · ' + label,
      summary: '更新于 ' + tm + ' · ' + age + ' · ' + label,
      // 实时只写“行情 实时”；延迟才带陈旧度，避免“行情 实时 2 分钟前”的自相矛盾
      footer: c.state === 'realtime' ? '行情 实时' : ('行情 延迟' + (age && age !== '刚刚' ? ' ' + age : '')),
      label: label,
      ageMs: c.ageMs,
    };
  }

  /**
   * 全局标题：不再取跨市场最旧时间。
   * @param {{state:string, sourceTime?:string}[]} items
   */
  function aggregateStatus(items, nowMs) {
    var now = nowMs == null ? Date.now() : nowMs;
    var list = (items || []).filter(function (x) { return x && x.state; });
    if (!list.length) {
      return { state: 'delayed', summary: '行情 未记录', footer: '行情 未记录', label: '延迟' };
    }
    var times = [];
    list.forEach(function (x) {
      var t = Date.parse(x.sourceTime || '');
      if (Number.isFinite(t)) times.push(t);
    });
    var latestISO = times.length ? new Date(Math.max.apply(null, times)).toISOString() : null;
    var latestClock = latestISO ? clock(latestISO, now, false) : '';
    var real = list.filter(function (x) { return x.state === 'realtime'; });
    var ext = list.filter(function (x) { return x.state === 'extended'; });
    var closed = list.filter(function (x) { return x.state === 'closed' || x.state === 'holiday'; });
    var delayed = list.filter(function (x) { return x.state === 'delayed'; });

    if (real.length) {
      if (closed.length || delayed.length || ext.length) {
        var suffix = latestClock ? ' · 最新 ' + latestClock : '';
        var partLbl = ext.length ? '部分市场延长时段' : '部分市场已收盘';
        var partFoot = ext.length ? '部分延长时段' : '部分已收盘';
        return {
          state: 'realtime',
          summary: partLbl + suffix,
          footer: '行情 ' + partFoot + suffix,
          label: '实时',
        };
      }
      var age = relativeAge(latestISO, now, {});
      return {
        state: 'realtime',
        summary: '更新于 ' + latestClock + ' · ' + age + ' · 实时',
        footer: '行情 实时',
        label: '实时',
      };
    }
    // 只有延长时段（可能同时有已收盘市场）：这是「源停在收盘、延长时段没有行情」，
    // 不能说成“全市场已收盘”。
    if (ext.length && !delayed.length) {
      return {
        state: 'extended',
        summary: '延长时段 · 源未更新' + (latestClock ? ' · 最新 ' + latestClock : ''),
        footer: '行情 延长时段',
        label: '延长时段',
      };
    }
    if (closed.length && !delayed.length) {
      var allHoliday = closed.every(function (x) { return x.state === 'holiday'; });
      var lbl = allHoliday ? '休市' : '全市场已收盘';
      return {
        state: 'closed',
        summary: lbl + (latestClock ? ' · 最近收盘 ' + latestClock : ''),
        footer: '行情 ' + lbl,
        label: '已收盘',
      };
    }
    if (closed.length && delayed.length) {
      var suffix2 = latestClock ? ' · 最新 ' + latestClock : '';
      return {
        state: 'delayed',
        summary: '部分市场已收盘' + suffix2,
        footer: '行情 部分已收盘' + suffix2,
        label: '延迟',
      };
    }
    // 全部延迟：沿用 2.4.0 的“最旧源时间”口径
    var oldestISO = times.length ? new Date(Math.min.apply(null, times)).toISOString() : null;
    if (!oldestISO) {
      return {
        state: 'delayed',
        summary: '数据时间未知 · 延迟',
        footer: '行情 延迟（无源时间）',
        label: '延迟',
      };
    }
    var oldClock = clock(oldestISO, now, false);
    var oldAge = relativeAge(oldestISO, now, {});
    return {
      state: 'delayed',
      summary: '更新于 ' + oldClock + ' · ' + oldAge + ' · 延迟',
      footer: '行情 延迟' + (oldAge !== '刚刚' ? ' ' + oldAge : ''),
      label: '延迟',
    };
  }

  /** 来源短名：东财 / 新浪 / 腾讯 / 新浪外盘 / 本地预生成 */
  function shortSource(src) {
    var s = String(src || '');
    if (/本地/.test(s)) return '本地预生成';
    if (/东财/.test(s)) return '东财';
    if (/新浪外盘/.test(s)) return '新浪外盘';
    if (/新浪/.test(s)) return '新浪';
    if (/腾讯/.test(s)) return '腾讯';
    return s || '未知来源';
  }

  /**
   * K线头部标记。
   * @param {{src:string, bars:Array, period:string, now?:number, market?:string}} o
   */
  function klineMarker(o) {
    var opts = o || {};
    var now = opts.now == null ? Date.now() : opts.now;
    var bars = Array.isArray(opts.bars) ? opts.bars : [];
    var last = bars.length ? bars[bars.length - 1] : null;
    var bt = last ? parseBarTime(last.t) : null;
    var period = String(opts.period || '1d');
    var isYear = period === '1y';
    var daily = ['1d', '1w', '1M'].indexOf(period) >= 0;
    var fromLocal = /本地/.test(String(opts.src || ''));
    var src = shortSource(opts.src);
    if (!bt) {
      return {
        state: fromLocal ? 'local' : 'delayed',
        full: src + ' · 数据时间未知 · ' + (fromLocal ? '本地快照' : '延迟'),
        short: src + ' · 时间未知 · ' + (fromLocal ? '本地快照' : '延迟'),
      };
    }
    if (isYear) {
      var yp = bjParts(Number(now));
      var sameYear = String(bt.year) === String(yp.y);
      // 年 K 永远不是「实时」：今年这根还没走完，历史年份早已定稿。
      var stateY = fromLocal ? 'local' : (sameYear ? 'delayed' : 'closed');
      var relY = sameYear ? '今年' : (yp.y - Number(bt.year)) + ' 年前';
      var tailY = fromLocal ? STATE_LABEL.local : (sameYear ? '进行中' : '收盘');
      return {
        state: stateY,
        full: src + ' · ' + bt.year + ' · ' + relY + ' · ' + tailY,
        short: src + ' ' + bt.year + ' · ' + relY + ' · ' + tailY,
      };
    }
    var sourceTime = bt.iso;
    var state = classifyState(sourceTime, now, fromLocal).state;
    // 日/周/月：按“bar 日期”判新鲜度；今天算刚刚/实时，昨日及更早算延迟
    if (daily) {
      var periodLabel = period === '1w' ? '收盘（周线）'
        : (period === '1M' ? '收盘（月线）' : '收盘（日线）');
      var p = bjParts(Number(now));
      var today = p.y + '-' + p.m + '-' + p.d;
      if (!fromLocal) state = bt.date === today ? 'realtime' : 'delayed';
      var rel = relativeAge(sourceTime, now, { daily: true, date: bt.date });
      var dateText = isYear ? bt.year : bt.date.slice(5);
      var clockText = isYear ? dateText : dateText;
      // 2026-11-22：日 K 末根改为盘中 4 轮（北京 02/08/14/20）。
      //   本地文件必须显示**上一轮实际写入时刻**，不能再出现「实时」或让人以为是分钟级刷新。
      var genMs = fromLocal ? Date.parse(opts.dataAt || '') : NaN;
      var genText = '';
      if (Number.isFinite(genMs)) {
        var gp = bjParts(genMs);
        // 快照不是今天写的（如上海金昨夜 22:49 的夜盘快照）必须带日期：
        // 只写 HH:MM 会让人误以为它比今天的 09:54 更晚。
        var genDay = gp.y + '-' + gp.m + '-' + gp.d;
        genText = ' · 更新于 ' + (genDay === today ? '' : gp.m + '-' + gp.d + ' ') + gp.hh + ':' + gp.mm;
      }
      // 2.9.0：当日 bar 不一定是收盘价。
      //   · 该市场还在盘中（open/lunch/pre）→ 这根 bar 只是盘中值；
      //   · 来自「本地全量」（服务端每天 12:18 生成）且日期是今天 → 一定是午盘值
      //     （11-06 恒指 24,533.33 vs 收盘 24,481.86）；
      //   · 2.9.2：本地普通日 K 若 generatedAt 仍早于当日收盘 → 也还是盘中值。
      // 三种情况都不许标「实时」，统一改成「盘中值·未定稿」。
      var partial = false;
      var cfg = opts.market && cfgFor(opts.market);
      var mktToday = cfg ? tzParts(Number(now), cfg.tz).date : today;
      // 3.1.1：该市场「日线已经收完的那一天」。有交易时段的市场才有这个概念；
      //   FX / CMDTY 是 24h 连续、日切靠窗口，不走这里（保持原逻辑）。
      //   ⚠ 上海金夜盘 20:00 属于**下一交易日**，所以此刻 phase 是 open，但今天（11-23）
      //     那根日盘 bar 早已在 15:30 收完 ⇒ 不能因为 phase=open 就把它标成「盘中值」。
      var closedDaily = cfg && MARKET_SESSIONS[opts.market]
        ? lastClosedDailyDate(opts.market, Number(now), opts.calendar)
        : null;
      // 24h 连续市场（FX）在切日时刻之前，「今天这根」还属于昨天那一根 ⇒ 仍算盘中
      if (cfg && cfg.openWeekday != null) {
        var fxP = tzParts(Number(now), cfg.tz);
        if (fxP.minutes < cfg.windows[0][0]) mktToday = shiftDate(fxP.date, -1);
      }
      var phase = (opts.market && opts.calendar)
        ? sessionAt(opts.market, Number(now), opts.calendar)
        : null;
      var isFullLocal = fromLocal && /全量/.test(String(opts.src || ''));
      // 3.1.1：未来蜡烛（bt.date 晚于「日盘已收完那天」）= 夜盘刚开出的下一交易日 bar，
      //   它一定在途；这类 bar 的日期不等于日历今天，必须单独放行，否则会被当成「延迟」。
      var isFutureBar = !!(closedDaily && bt.date > closedDaily);
      if (bt.date === mktToday || isFutureBar) {
        if (phase && (phase.phase === 'open' || phase.phase === 'lunch' || phase.phase === 'pre')) {
          // 3.1.1：日盘已收完（closedDaily == 今天）时，夜盘只是下一交易日的开始，
          //   今天这根已定稿；只有「未来蜡烛」（bt.date > closedDaily）才算在途。
          if (!closedDaily || bt.date > closedDaily) partial = true;
        }
        if (isFullLocal) partial = true;
        if (!partial && phase && phase.phase === 'post' && fromLocal) {
          var dataAt = Date.parse(opts.dataAt || '');
          var closeMs = dayCloseMs(opts.market, mktToday, opts.calendar);
          if (Number.isFinite(dataAt) && closeMs != null && dataAt < closeMs) partial = true;
        }
      }
      if (partial) {
        return {
          state: 'delayed',
          full: src + ' · ' + clockText + ' · 盘中值·未定稿' + genText,
          short: src + ' ' + clockText + ' · 盘中值',
          partial: true,
        };
      }
      // 2.9.2：当日 bar 存在、但该市场今天休市（假日/周末）→ 不视为收盘
      if (bt.date === mktToday && phase && (phase.phase === 'holiday' || phase.phase === 'weekend')) {
        return {
          state: 'delayed',
          full: src + ' · ' + clockText + ' · 休市日无当日 bar',
          short: src + ' ' + clockText + ' · 休市日无当日 bar',
          invalid: true,
        };
      }
      // 2.9.2：该市场当日已收盘（含半日市、跨时区市场的本地日期）→ 收盘（日线/周线/月线）
      if (bt.date === mktToday && phase && phase.phase === 'post') {
        return {
          state: 'closed',
          full: src + ' · ' + clockText + ' · ' + periodLabel + genText,
          short: src + ' ' + clockText + ' · ' + periodLabel,
          closed: true,
        };
      }
      // 节假日当天：末根是上一交易日的收盘（如 12-25 圣诞，末根 12-24）⇒ 标「休市」，
      // 避免「昨日收盘 · 本地快照」被误读成预生成任务没跑。
      // 必须排在 closedDaily 之前：KR/CN 等交易所市场的 closedDaily 会回退到上一交易日。
      if (phase && phase.phase === 'holiday' && cfg) {
        for (var hi = 1; hi <= 14; hi++) {
          var hd = shiftDate(mktToday, -hi);
          if (!isTradingDay(opts.market, hd, opts.calendar)) continue;
          if (bt.date === hd) {
            return {
              state: 'holiday',
              full: src + ' · ' + clockText + ' · 休市（上一交易日收盘）' + genText,
              short: src + ' ' + clockText + ' · 休市',
              closed: true,
            };
          }
          break;
        }
      }
      // 3.1.1：日盘已收完（例如上海金 15:30 后、夜盘时段）⇒ 这根是定稿收盘，回到正常展示
      if (closedDaily && bt.date === closedDaily) {
        return {
          state: 'closed',
          full: src + ' · ' + clockText + ' · ' + periodLabel + genText,
          short: src + ' ' + clockText + ' · ' + periodLabel,
          closed: true,
        };
      }
      return {
        state: state,
        full: src + ' · ' + clockText + ' · ' + rel + ' · ' + STATE_LABEL[state] + genText,
        short: src + ' ' + clockText + ' · ' + rel + ' · ' + STATE_LABEL[state],
      };
    }
    var rel2 = relativeAge(sourceTime, now, { date: bt.date });
    var tm = bt.hm ? bt.date.slice(5) + ' ' + bt.hm : bt.date.slice(5);
    var tmShort = bt.hm || bt.date.slice(5);
    return {
      state: state,
      full: src + ' · ' + tm + ' · ' + rel2 + ' · ' + STATE_LABEL[state],
      short: src + ' ' + tmShort + ' · ' + rel2 + ' · ' + STATE_LABEL[state],
    };
  }

  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error(label + '超时 ' + Math.max(0, ms) + 'ms'));
      }, Math.max(0, ms));
      Promise.resolve(promise).then(
        function (v) { if (!done) { done = true; clearTimeout(timer); resolve(v); } },
        function (e) { if (!done) { done = true; clearTimeout(timer); reject(e); } }
      );
    });
  }

  /**
   * 报价预算：东财 1.2s → 腾讯最多 0.8s，总预算 2s。
   * @param {{em:Function, tx:Function, now?:Function, totalBudget?:number,
   *          emBudget?:number, txBudget?:number}} o
   */
  async function runQuoteBudget(o) {
    var opts = o || {};
    var now = opts.now || Date.now;
    var total = opts.totalBudget || QUOTE_TOTAL_BUDGET_MS;
    var emBudget = opts.emBudget || QUOTE_EM_BUDGET_MS;
    var txBudgetCfg = opts.txBudget || QUOTE_TX_BUDGET_MS;
    var t0 = now();
    try {
      var em = await withTimeout(opts.em(), emBudget, '东财报价');
      if (em && em.length) return em;
    } catch (e) { /* 东财失败 → 腾讯 */ }
    var remain = Math.max(0, total - (now() - t0));
    var txBudget = Math.min(txBudgetCfg, remain);
    try {
      var tx = await withTimeout(opts.tx(), txBudget, '腾讯报价');
      if (tx && tx.length) return tx;
    } catch (e) { /* 腾讯也失败 → 本地快照 */ }
    throw new Error('东财/腾讯报价均失败（预算 ' + total + 'ms）');
  }

  /**
   * K 线新鲜度（页脚哨兵）。
   *
   * 判据是 `data/kline/_heartbeat.json` 的 `at` —— 这个文件由 K 线 workflow 在
   * **推送之前**写入，和数据同一笔提交。所以它只会在「真的提交上去了」时前进：
   * 2026-11-18 那次 success 但 push 被静默放弃的运行，时间戳就没动过。
   *
   * @param {{at?:string, thresholdMin?:number}} hb 心跳文件内容（读不到传 null）
   * @param {number} nowMs
   * @returns {{level:'ok'|'bad'|'none', ageMin:number|null, thresholdMin:number}}
   *   ok：未超阈值；bad：超过阈值（或时间戳在未来，说明时钟异常）；none：没有心跳文件
   */
  function klineFreshness(hb, nowMs) {
    var threshold = Number(hb && hb.thresholdMin) > 0 ? Number(hb.thresholdMin) : 90;
    var at = hb && hb.at ? Date.parse(hb.at) : NaN;
    if (!isFinite(at)) return { level: 'none', ageMin: null, thresholdMin: threshold };
    var ageMin = (Number(nowMs) - at) / 60000;
    // 时间戳在未来 = 本机时钟或产物异常，同样按异常处理（不能显示「正常」）
    if (ageMin < -5) return { level: 'bad', ageMin: 0, thresholdMin: threshold };
    var mins = Math.round(Math.max(0, ageMin));
    return { level: mins > threshold ? 'bad' : 'ok', ageMin: mins, thresholdMin: threshold };
  }

  /* 3.19.2：采集链路状态灯（data/_collect-status.json，collect.yml 每轮写入、失败轮单独推送）。
   * 2026-12-31 事故：rollover 连挂 20+ 轮时推送被跳过 ⇒ data/ 无新提交 ⇒ 页脚其它判据
   * 全部停在停摆前，「链路正常」亮了 6 个半小时。这个灯只信**失败轮自己推上来的**状态文件。
   *
   * 判据（15 分钟一轮）：
   *   · ok:true     → ok（文件超过 75 分钟没动 = 状态上报本身也停了，按 bad 处理）；
   *   · failures ≥4 → bad「采集停摆·连挂 N 轮」（≈ 1 小时丢数据）；
   *   · failures ≥2 → warn「采集连挂 N 轮」（≈ 30 分钟丢数据，用户要求连挂 2 轮就告警）；
   *   · failures 1  → warn「采集上一轮失败」（单轮也可能是抖动，但数据确实丢了一轮）；
   *   · 文件缺失    → none（首次部署前 / 老缓存，页脚维持原有判据，不凭空亮灯）。
   */
  function collectAlarmHealth(doc, nowMs) {
    var now = Number(nowMs) || Date.now();
    if (!doc || typeof doc !== 'object') return { level: 'none', ageMin: null, failures: null };
    var at = doc.at ? Date.parse(doc.at) : NaN;
    if (!isFinite(at)) return { level: 'none', ageMin: null, failures: null };
    var ageMin = Math.round(Math.max(0, (now - at) / 60000));
    // 时间戳在未来超过 5 分钟 = 时钟或产物异常，同 klineFreshness 口径按异常处理
    if ((now - at) / 60000 < -5) return { level: 'bad', text: '采集状态异常', ageMin: 0, failures: Number(doc.failures) || 0 };
    var STALE_MIN = 75;   // 状态文件超过 75 分钟没更新 = 上报链路本身停了（正常 ≤ 20 分钟）
    if (ageMin > STALE_MIN) return { level: 'bad', text: '采集状态未知 ' + ageMin + ' 分钟未上报', ageMin: ageMin, failures: null };
    if (doc.ok === true) return { level: 'ok', ageMin: ageMin, failures: 0 };
    var n = Number(doc.failures);
    if (!isFinite(n) || n < 1) n = 1;
    if (n >= 4) return { level: 'bad', text: '采集停摆 · 连挂 ' + n + ' 轮', ageMin: ageMin, failures: n };
    if (n >= 2) return { level: 'warn', text: '采集连挂 ' + n + ' 轮', ageMin: ageMin, failures: n };
    return { level: 'warn', text: '采集上一轮失败', ageMin: ageMin, failures: n };
  }

  var API = {
    REALTIME_MAX_AGE_MS: REALTIME_MAX_AGE_MS,
    QUOTE_TOTAL_BUDGET_MS: QUOTE_TOTAL_BUDGET_MS,
    QUOTE_EM_BUDGET_MS: QUOTE_EM_BUDGET_MS,
    QUOTE_TX_BUDGET_MS: QUOTE_TX_BUDGET_MS,
    STATE_LABEL: STATE_LABEL,
    withTimeout: withTimeout,
    runQuoteBudget: runQuoteBudget,
    parseTencentTime: parseTencentTime,
    fromEpoch: fromEpoch,
    parseBarTime: parseBarTime,
    ageMs: ageMs,
    MARKET_SESSIONS: MARKET_SESSIONS,
    CONTINUOUS_SESSIONS: CONTINUOUS_SESSIONS,
    classifyState: classifyState,
    classifySession: classifySession,
    sessionAt: sessionAt,
    lastCloseBefore: lastCloseBefore,
    dayCloseMs: dayCloseMs,
    lastClosedDailyDate: lastClosedDailyDate,
    halfDayFor: halfDayFor,
    sessionWindows: sessionWindows,
    closeMinutesFor: closeMinutesFor,
    tzParts: tzParts,
    worstState: worstState,
    relativeAge: relativeAge,
    clock: clock,
    quoteStatus: quoteStatus,
    aggregateStatus: aggregateStatus,
    shortSource: shortSource,
    klineMarker: klineMarker,
    klineFreshness: klineFreshness,
    collectAlarmHealth: collectAlarmHealth,
    mergeLiveHold: mergeLiveHold,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else global.MacroQuoteStatus = API;
})(typeof window !== 'undefined' ? window : globalThis);
