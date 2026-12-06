-- 用户管理扩展、云端书架同步表，以及补齐「其他」「未分类」分类与统一内置标签。

ALTER TABLE users ADD COLUMN display_name TEXT;
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN last_login_at INTEGER;

CREATE TABLE IF NOT EXISTS user_bookshelf (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  last_chapter INTEGER,
  scroll_ratio REAL NOT NULL DEFAULT 0,
  last_read_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, book_id)
);
CREATE INDEX IF NOT EXISTS idx_user_bookshelf_user_read ON user_bookshelf(user_id, last_read_at DESC);

-- 补齐「其他」和「未分类」两个内置分类
INSERT OR IGNORE INTO categories (id, parent_id, name, slug, description, sort, created_at, updated_at) VALUES
  ('cat-qita', NULL, '其他', 'qita', '无法归入常见题材的其余小说作品', 180, 0, 0),
  ('cat-weifenlei', NULL, '未分类', 'weifenlei', '尚未归类或待整理分类的书籍', 190, 0, 0);

-- 补全默认注册开关设置
INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('allow_registration', 'true', 0);
