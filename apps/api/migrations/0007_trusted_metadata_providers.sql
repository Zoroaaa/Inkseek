-- 抓取源固定为「百度百科优先、起点兜底」，彻底移除豆瓣
UPDATE settings
SET value = 'baike,qidian'
WHERE key = 'metadata_providers';
