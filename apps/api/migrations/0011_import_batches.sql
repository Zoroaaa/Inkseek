-- 导入批次：一次多选/文件夹导入共享同一个 batch_id
ALTER TABLE import_items ADD COLUMN batch_id TEXT;
CREATE INDEX IF NOT EXISTS idx_import_items_batch ON import_items(batch_id);
