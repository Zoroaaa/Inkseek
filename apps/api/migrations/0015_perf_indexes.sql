-- 公开列表/同步与后台待审队列的排序索引。
-- 已发布书籍用部分索引，避免把草稿与已合并书籍算进索引。

CREATE INDEX IF NOT EXISTS idx_books_published_views
  ON books(views DESC)
  WHERE status = 'published' AND merged_into IS NULL;

CREATE INDEX IF NOT EXISTS idx_books_published_updated
  ON books(updated_at)
  WHERE status = 'published' AND merged_into IS NULL;

CREATE INDEX IF NOT EXISTS idx_books_status_updated
  ON books(status, updated_at);

CREATE INDEX IF NOT EXISTS idx_books_review_queue
  ON books(status, confidence, created_at);
