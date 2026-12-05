-- 抓取源只保留可信站点：起点（官方）、豆瓣、百度百科、维基百科、Google Books
UPDATE settings
SET value = 'qidian,douban,baike,wikipedia,google'
WHERE key = 'metadata_providers'
  AND (value NOT LIKE '%baike%' OR value NOT LIKE '%wikipedia%' OR value LIKE '%zxcs%' OR value LIKE '%qishuxia%' OR value LIKE '%biquge%');
