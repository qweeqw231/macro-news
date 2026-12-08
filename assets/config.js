// assets/config.js
// 站点配置
//
// 行情与 K 线由浏览器直连东方财富公开接口获取（接口带 CORS 头，国内可直连），
// 无需任何服务器或代理；接口不可达时自动回退到 data/ 下采集器生成的快照。
window.MACRO_CONFIG = {
  POLL_SECONDS: 15,       // 行情轮询间隔（仅在有市场处于交易时段时）
  CRYPTO_POLL_SECONDS: 60, // 只剩 7×24 标的（比特币）时降频：全站没有其他市场开盘就按 60s 轮询
  REFRESH_SECONDS: 20,    // K线弹窗打开且处于交易时段时的自动刷新间隔
  EXTENDED_POLL_SECONDS: 90,  // 23/5：只剩延长时段（美股盘前/盘后/夜盘）时的行情轮询间隔。
                              // 源停在 16:00 ET，没有必要 15 秒打一次
  EXTENDED_KLINE_SECONDS: 60, // K 线弹窗在延长时段的自动刷新间隔
  DEFAULT_PERIOD: '1d',   // K线弹窗默认周期
};
