-- 默认分类与站点设置；全部幂等，便于本地重置后重复执行。

INSERT OR IGNORE INTO categories (id, parent_id, name, slug, description, sort, created_at, updated_at) VALUES
  ('cat-xuanhuan', NULL, '玄幻', 'xuanhuan', '东方玄幻、异世大陆、王朝争霸', 10, 0, 0),
  ('cat-qihuan', NULL, '奇幻', 'qihuan', '西方奇幻、魔法、异界冒险', 20, 0, 0),
  ('cat-wuxia', NULL, '武侠', 'wuxia', '传统武侠、江湖恩怨', 30, 0, 0),
  ('cat-xianxia', NULL, '仙侠', 'xianxia', '修真、洪荒、古典仙侠', 40, 0, 0),
  ('cat-dushi', NULL, '都市', 'dushi', '都市生活、异能、娱乐', 50, 0, 0),
  ('cat-yanqing', NULL, '言情', 'yanqing', '古代言情、现代言情', 60, 0, 0),
  ('cat-qingchun', NULL, '青春', 'qingchun', '青春校园、成长故事', 70, 0, 0),
  ('cat-xianshi', NULL, '现实', 'xianshi', '现实题材、社会百态', 80, 0, 0),
  ('cat-junshi', NULL, '军事', 'junshi', '军事战争、军旅生涯', 90, 0, 0),
  ('cat-lishi', NULL, '历史', 'lishi', '架空历史、穿越、王朝争霸', 100, 0, 0),
  ('cat-youxi', NULL, '游戏', 'youxi', '游戏异界、电子竞技', 110, 0, 0),
  ('cat-tiyu', NULL, '体育', 'tiyu', '体育竞技、运动成长', 120, 0, 0),
  ('cat-kehuan', NULL, '科幻', 'kehuan', '星际、末世、未来世界', 130, 0, 0),
  ('cat-zhutianwuxian', NULL, '诸天无限', 'zhutianwuxian', '诸天万界、无限流、位面穿梭', 140, 0, 0),
  ('cat-xuanyilingyi', NULL, '悬疑灵异', 'xuanyilingyi', '悬疑推理、灵异怪谈', 150, 0, 0),
  ('cat-qingxiaoshuo', NULL, '轻小说', 'qingxiaoshuo', '轻小说、二次元风格作品', 160, 0, 0),
  ('cat-duanpian', NULL, '短篇', 'duanpian', '短篇小说、故事集', 170, 0, 0);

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
  ('metadata_providers', 'baike,qidian', 0),
  ('ai_tag_vocabulary', '豪门,孤儿,盗贼,特工,黑客,明星,特种兵,杀手,老师,学生,胖子,宠物,蜀山,魔王附体,LOL,废材流,护短,卡片,手游,法师,医生,感情,鉴宝,亡灵,职场,吸血鬼,龙,西游,鬼怪,阵法,魔兽,勇猛,玄学,群穿,丹药,练功流,召唤流,恶搞,爆笑,轻松,冷酷,腹黑,阳光,狡猾,机智,猥琐,嚣张,淡定,僵尸,丧尸,盗墓,随身流,软饭流,无敌文,异兽流,系统流,洪荒流,学院流,位面,铁血,励志,坚毅,变身,强者回归,赚钱,争霸流,种田文,宅男,无限流,技术流,凡人流,热血,重生,穿越', 0);
