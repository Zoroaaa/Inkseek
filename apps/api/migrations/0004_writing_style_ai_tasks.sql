-- 书籍文风 + AI 分环节模型配置
ALTER TABLE books ADD COLUMN writing_style TEXT;
CREATE INDEX IF NOT EXISTS idx_books_writing_style ON books(writing_style);

INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('ai_filename_provider', '', 0),
  ('ai_filename_model', '', 0),
  ('ai_classify_provider', '', 0),
  ('ai_classify_model', '', 0);
