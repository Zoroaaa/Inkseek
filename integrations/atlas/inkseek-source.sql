-- Atlas 源卡片：墨寻 Inkseek
-- 在 Atlas D1 执行；分类沿用 Atlas 现有的 novel_database。

INSERT OR IGNORE INTO "search_sources"
  ("id", "category_id", "name", "subtitle", "description", "icon", "url_template",
   "homepage_url", "site_type", "searchable", "search_priority", "is_active",
   "display_order", "usage_count", "last_used_at", "owner_id", "created_at", "updated_at")
VALUES
  ('inkseek', 'novel_database', '墨寻 Inkseek', '自建小说书库',
   '墨寻书库，支持在线阅读与章节检索', '📚',
   'https://inkseek.wort.uk/search?q={keyword}',
   'https://inkseek.wort.uk', 'search', 1, 1, 1, 1, 0, NULL, NULL,
   CAST(strftime('%s','now') AS INTEGER) * 1000,
   CAST(strftime('%s','now') AS INTEGER) * 1000);
