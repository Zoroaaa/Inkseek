-- Open API 按 IP 的分钟级限流计数
CREATE TABLE IF NOT EXISTS open_api_rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_open_api_rate_limits_created ON open_api_rate_limits(created_at);
