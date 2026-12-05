-- 存储目录整理开关：上传先进 inbox，AI 分类后移动到 library/{category}/{bookId}
INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES ('organize_by_category', 'true', 0);
