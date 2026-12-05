-- 跨 isolate 的外部请求节流：并发上限 + 最小间隔 + 时间窗口预算
CREATE TABLE IF NOT EXISTS external_throttle (
  host TEXT PRIMARY KEY,
  inflight INTEGER NOT NULL DEFAULT 0,
  last_started_at INTEGER NOT NULL DEFAULT 0,
  window_start INTEGER NOT NULL DEFAULT 0,
  window_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
