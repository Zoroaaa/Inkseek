-- 定时补全调度：记录最近一次被调度的时间，避免重复入队
ALTER TABLE books ADD COLUMN enrich_requested_at INTEGER;

-- 定时补全按书查「是否抓过元数据」，需要 (book_id, stage) 索引
CREATE INDEX IF NOT EXISTS idx_enrichment_runs_book_stage ON enrichment_runs(book_id, stage);

-- AI 整理（查重）运行记录
CREATE TABLE IF NOT EXISTS ai_audit_runs (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'running',
  total INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  findings_count INTEGER NOT NULL DEFAULT 0,
  cursor TEXT,
  error TEXT,
  use_ai INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_audit_runs_created ON ai_audit_runs(created_at DESC);

-- AI 整理发现：疑似重复、元数据缺失等
CREATE TABLE IF NOT EXISTS ai_audit_findings (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  book_id TEXT NOT NULL,
  related_id TEXT,
  score REAL NOT NULL DEFAULT 0,
  reason TEXT,
  source TEXT NOT NULL DEFAULT 'rule',
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL,
  UNIQUE (run_id, book_id, related_id)
);
CREATE INDEX IF NOT EXISTS idx_ai_audit_findings_run ON ai_audit_findings(run_id, status);
CREATE INDEX IF NOT EXISTS idx_ai_audit_findings_book ON ai_audit_findings(book_id);
