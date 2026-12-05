-- 默认分类与站点设置；全部幂等，便于本地重置后重复执行。

INSERT OR IGNORE INTO categories (id, parent_id, name, slug, description, sort, created_at, updated_at) VALUES
  ('cat-xuanhuan', NULL, '玄幻', 'xuanhuan', '东方玄幻、异世大陆、王朝争霸', 10, 0, 0),
  ('cat-xianxia', NULL, '仙侠', 'xianxia', '修真、洪荒、古典仙侠', 20, 0, 0),
  ('cat-dushi', NULL, '都市', 'dushi', '都市生活、异能、娱乐', 30, 0, 0),
  ('cat-lishi', NULL, '历史', 'lishi', '架空历史、穿越、军事', 40, 0, 0),
  ('cat-kehuan', NULL, '科幻', 'kehuan', '星际、末世、未来世界', 50, 0, 0),
  ('cat-wuxia', NULL, '武侠', 'wuxia', '传统武侠、江湖恩怨', 60, 0, 0),
  ('cat-youxi', NULL, '游戏', 'youxi', '游戏异界、电子竞技', 70, 0, 0),
  ('cat-xuanyi', NULL, '悬疑', 'xuanyi', '悬疑推理、灵异', 80, 0, 0),
  ('cat-yanqing', NULL, '言情', 'yanqing', '古代言情、现代言情', 90, 0, 0),
  ('cat-qita', NULL, '其他', 'qita', '暂未归类的作品', 999, 0, 0);

INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES
  ('site_name', '墨寻 Inkseek', 0),
  ('site_description', '在字里行间，寻一本好书。', 0),
  ('announcement', '', 0),
  ('download_enabled', 'false', 0),
  ('auto_publish_threshold', '0.85', 0),
  ('media_base_url', '', 0),
  ('ai_provider', 'hybrid', 0),
  ('ai_model', '@cf/qwen/qwen3.8-27b', 0),
  ('ai_external_base_url', 'https://api.deepseek.com', 0),
  ('ai_external_model', 'deepseek-chat', 0),
  ('ai_external_api_key', '', 0),
  ('search_mode', 'fts', 0),
  ('open_api_enabled', 'true', 0),
  ('open_api_key', '', 0),
  ('cors_origins', 'https://atlas.wort.uk', 0),
  ('metadata_providers', 'qidian,douban,baike', 0);
