# Atlas 接入说明

墨寻是独立站点，Atlas 只读消费其 Open API，不共享数据库、不互相依赖部署。

## 方式一：源卡片（零代码）

在 Atlas 的 `search_sources` 表插入一条小说源。分类使用 Atlas 现有的 `novel_database`。

```sql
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
```

## 方式二：抓取型 Provider（推荐后续做）

在 Atlas `backend/src/services/novel-search.ts` 中增加一个来源，复用现有 `NovelItem`、熔断、预算与诊断体系：

```ts
const INKSEEK_API = 'https://inkseek.wort.uk';

async function searchInkseekNovel(keyword: string, page: number) {
  const url = `${INKSEEK_API}/api/open/v1/search?q=${encodeURIComponent(keyword)}&page=${page}&pageSize=10`;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
      // 如果墨寻后台配置了 Open API Key：
      // 'X-API-Key': env.INKSEEK_API_KEY,
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) return { items: [], error: `inkseek_http_${response.status}` };
  const payload = await response.json();
  return {
    items: payload.data.novels.map((novel: any) => ({
      id: novel.id,
      title: novel.title,
      author: novel.author,
      description: novel.description,
      publisher: novel.publisher,
      cover: novel.cover,
      language: novel.language,
      format: novel.format,
      size: novel.size,
      year: novel.year,
      category: novel.category,
      source: '墨寻 Inkseek',
      detailUrl: novel.detailUrl,
      siteUrl: novel.siteUrl,
    })),
    error: null,
  };
}
```

落地时：

1. 在 `searchNovel` 中与其他来源并行调用，并把 `inkseek` 加进 `errors` / `diagnostics.sources`。
2. 若墨寻开启 API Key，在 Atlas Worker 增加 `INKSEEK_API_KEY` Secret。
3. 先以「源卡片」上线验证跳转，再切到 Provider，避免同时改两端。

## 字段契约

`/api/open/v1/search` 返回：

```json
{
  "success": true,
  "data": {
    "resultType": "novel",
    "keyword": "斗破",
    "page": 1,
    "pageSize": 20,
    "total": 1,
    "hasMore": false,
    "novels": [
      {
        "id": "uuid",
        "title": "斗破苍穹",
        "author": "天蚕土豆",
        "description": "……",
        "publisher": "知轩藏书",
        "cover": "https://inkseek.wort.uk/media/covers/...",
        "language": "中文",
        "format": "TXT",
        "size": "891 B",
        "year": "",
        "category": "玄幻",
        "source": "墨寻 Inkseek",
        "detailUrl": "https://inkseek.wort.uk/book/uuid",
        "siteUrl": "https://inkseek.wort.uk/book/uuid"
      }
    ]
  }
}
```

下载开关关闭时不会返回 `downloadUrl`。
