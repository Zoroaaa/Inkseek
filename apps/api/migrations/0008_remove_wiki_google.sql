-- 抓取源只保留起点、豆瓣、百度百科；移除维基百科与 Google Books
UPDATE settings
SET value = 'qidian,douban,baike'
WHERE key = 'metadata_providers'
  AND (value LIKE '%wikipedia%' OR value LIKE '%google%');
