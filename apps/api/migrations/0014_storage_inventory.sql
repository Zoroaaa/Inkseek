-- R2 实际对象清单：按桶保存最近一次扫描的分布与孤儿对象统计
CREATE TABLE IF NOT EXISTS storage_inventory (
  bucket TEXT PRIMARY KEY,
  bucket_name TEXT NOT NULL,
  scanned_at INTEGER NOT NULL,
  object_count INTEGER NOT NULL DEFAULT 0,
  total_bytes INTEGER NOT NULL DEFAULT 0,
  distribution TEXT NOT NULL DEFAULT '[]',
  orphan_count INTEGER NOT NULL DEFAULT 0,
  orphan_bytes INTEGER NOT NULL DEFAULT 0,
  orphan_samples TEXT NOT NULL DEFAULT '[]'
);
