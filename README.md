# 墨寻 Inkseek

自建小说书库的搜索与阅读站点。Cloudflare Workers + D1 + R2 + Queues 全栈部署，支持 TXT/EPUB 批量导入、文件名规则 + AI 识别、元数据与封面抓取、后台全生命周期管理，以及供聚合搜索使用的 Open API。

- 站点：`https://inkseek.wort.uk`
- 技术栈：Hono 4、React 19、Vite、Tailwind CSS、D1、R2、Queues、Workers AI
- 仓库结构：pnpm workspace（`apps/api`、`apps/web`、`packages/shared`、`tools/import-cli`）

## 功能

- **导入**：后台支持单文件、多选、整个文件夹递归导入与文件夹拖拽；本地 CLI 递归扫描目录；S3 兼容对象存储扫描（R2 / OSS / COS / MinIO）。
- **识别**：规则优先解析书名/作者/卷/完结状态，低置信度交给 AI；SHA-256 去重。
- **解析**：TXT 自动识别 UTF-8/GB18030/Big5，EPUB 解析 OPF、spine 与内嵌封面；按章切分存入 R2。
- **补全**：起点中文网、豆瓣读书、百度百科可信源抓取；AI 分类、标签与简介；SVG 封面兜底。
- **自动归档**：上传先进 `inbox/`，AI 分类完成后自动移动到 `library/{分类}/{bookId}/`，并按「书名 - 作者」规范化文件名；版本标记（精校/校对/精校完本等）统一为「精校版」并保留在文件名末尾；后台可一键整理已有书籍。
- **删除清理**：删除书籍会同时清理 R2 原文、章节派生数据、全部封面对象，以及标签/别名/封面候选/补全记录/导入记录等关联数据。
- **AI 分环节配置**：文件名识别、分类/简介/文风可分别选择 Workers AI 或外部模型，支持 NVIDIA NIM 等 OpenAI 兼容接口，并提供连通性测试。
- **文风**：参考起点中文网标签体系整理固定清单（热血、轻松、搞笑、快节奏、日常文、冷静、杀伐果断、脑洞大、思路清奇、腹黑、草根崛起、爽文、群像、吐槽、治愈、智商在线、其他）。可信源标签优先映射；没有依据时才由 AI 从清单中选 1-2 个，已生成结果不会因重跑随机漂移，后台可手动选多个。
- **公开站**：搜索、分类/标签/作者、详情、章节目录、阅读器（字号/行距/夜间模式）、下载开关。
- **后台**：仪表盘、导入、待审核、书籍编辑、封面候选、分类标签、内置 R2 与分类存储总览、存储源、任务重试、设置、审计。
- **Open API**：`/api/open/v1/search` 等只读接口，字段兼容 Atlas `NovelItem`，并提供 OpenSearch 描述。

## 本地开发

要求：Node 22+、pnpm 10+。

```bash
pnpm install
Copy-Item apps/api/.dev.vars.example apps/api/.dev.vars   # 填写 SETUP_TOKEN / CREDENTIALS_KEY
pnpm db:migrate:local
pnpm build                                          # 首次运行先生成 Worker 静态资源目录
pnpm dev:api                                        # http://127.0.0.1:8787
pnpm dev:web                                        # http://localhost:5173，代理 /api
```

也可以直接 `pnpm dev`（会先构建前端，再并行启动 API 与 Web）。

首次打开 `http://localhost:5173/admin/setup`，用 `.dev.vars` 中的 `SETUP_TOKEN` 创建管理员。

> `wrangler dev` 会把 Workers AI 绑定到远程资源，本地调用会产生用量；没有 Cloudflare 登录时 AI 调用会失败并自动降级到规则/外部 API。

### 本地批量导入

```bash
# 只扫描、计算哈希，不上传
node tools/import-cli/index.mjs --dir "D:\novels" --dry-run

# 登录后批量上传；重复文件自动跳过
node tools/import-cli/index.mjs --dir "D:\novels" \
  --url http://127.0.0.1:8787 \
  --email admin@example.com --password "******" \
  --concurrency 2
```

也可使用已登录 Token：`--token <token>`。CLI 只读取 `.txt` / `.epub`。

## Cloudflare 部署

### 1. 创建资源

```bash
pnpm exec wrangler d1 create inkseek-db
pnpm exec wrangler r2 bucket create inkseek-private
pnpm exec wrangler r2 bucket create inkseek-public
pnpm exec wrangler queues create inkseek-jobs
pnpm exec wrangler queues create inkseek-jobs-dlq
```

将 `apps/api/wrangler.jsonc` 中 `database_id` 替换为 `d1 create` 返回的 ID。

R2 桶建议分工：

- `inkseek-private`：原文、目录 manifest、章节分块（私有）。
- `inkseek-public`：封面（通过 `/media/*` 由 Worker 提供，或绑定自定义域 `img.inkseek.wort.uk`）。

### 2. 设置 Secret

```bash
pnpm exec wrangler secret put SETUP_TOKEN -c apps/api/wrangler.jsonc
pnpm exec wrangler secret put CREDENTIALS_KEY -c apps/api/wrangler.jsonc
# 可选：外部 OpenAI 兼容 AI（也可在后台设置里填写并加密保存）
pnpm exec wrangler secret put DEEPSEEK_API_KEY -c apps/api/wrangler.jsonc
pnpm exec wrangler secret put NVIDIA_API_KEY -c apps/api/wrangler.jsonc
```

- `SETUP_TOKEN`：首次初始化管理员用，创建完成后可保留或删除。
- `CREDENTIALS_KEY`：用于加密存储源 AK/SK 与后台填写的外部 AI Key，建议 `openssl rand -base64 32`。

### 3. Workers Builds（GitHub 自动部署）

在 Cloudflare Dashboard → Workers & Pages → 创建 Worker → 连接 GitHub 仓库：

- Build command：`pnpm install && pnpm build`
- Deploy command：`pnpm exec wrangler d1 migrations apply inkseek-db --remote -c apps/api/wrangler.jsonc && pnpm exec wrangler deploy -c apps/api/wrangler.jsonc`
- Root directory：留空（仓库根目录）

`apps/api/wrangler.jsonc` 已声明自定义域 `inkseek.wort.uk`，前提是 `wort.uk` zone 在同一 Cloudflare 账号。首次部署后访问 `/admin/setup` 完成初始化。

> Queues、较长 CPU 时间与 Workers AI 建议使用 Workers Paid 计划。

### 4. 可选：R2 自定义域

若给 `inkseek-public` 绑定 `img.inkseek.wort.uk`，封面可直接走该域名；当前站点统一使用 `/media/*`（同样由 Cloudflare 缓存），不配置也能正常工作。

## 数据与任务

- D1 只存元数据、任务、设置与审计；章节正文和目录在 R2，避免 D1 体积膨胀。
- 搜索使用 FTS5 中文 2-gram 索引；短词自动回退 LIKE。设置页可切换搜索模式并重建索引。
- 导入 → 解析 → 补全 → 发布由 Queues 驱动；失败可在「任务」页重试。
- 文件名规则覆盖书名号、`作者：`、`[作者]书名`、分隔符、精校版/全本/完结等后缀；规则不足时调用 AI。

### R2 存储结构

私有桶 `inkseek-private`：

```text
inbox/{bookId}/原文件名                 # 上传暂存，等待解析/分类
library/{分类slug}/{bookId}/书名 - 作者.ext  # AI 分类后自动归档并规范化命名
derived/{bookId}/manifest.json          # 章节目录
derived/{bookId}/chunk-000.json         # 每 50 章一个分块
```

公开桶 `inkseek-public`：

```text
covers/{bookId}/generated.svg           # 兜底封面
covers/{bookId}/{source}-xxxx.jpg       # 抓取/上传封面
```

书籍与封面通过 `books.cover_key` 关联，候选封面在 `cover_candidates` 表；后台书籍编辑页可预览与切换。

后台「存储与来源」页会显示内置 R2 桶、按分类的目录统计，并提供「整理已有书籍」按钮；设置页可关闭自动整理，关闭后新书保留 `inbox/` 原路径。

### AI 模型配置（含 NVIDIA）

后台 → 设置 → AI 与抓取：

- 全局模式：混合 / 仅 Workers AI / 仅外部 API。
- 外部 API 使用 OpenAI Chat Completions 协议，可直接填 NVIDIA NIM：
  - Base URL：`https://integrate.api.nvidia.com/v1`
  - 模型：例如 `meta/llama-3.1-70b-instruct`（以 NVIDIA 控制台可用模型为准）
  - Key：`nvapi-...`
- 分环节模型：文件名识别、分类/简介/文风可分别选择 Workers AI 或外部 API，并覆盖模型名；留空继承全局。
- 「测试外部 API」与每个环节的「测试」按钮会实际发一条最小请求，返回延迟或错误原因。
- 只依赖标准 `choices[0].message.content` 返回，不依赖 function calling 或 JSON mode，NVIDIA NIM 及其他 OpenAI 兼容服务可直接使用。

缺少作者时，元数据抓取会用书名去起点中文网、豆瓣、百度百科搜索，可信书站返回的作者优先于 AI 猜测；抓取完成后文件名会按「书名 - 作者」重命名，并保留归一后的版本标记（如「书名 - 作者（精校版）.txt」）。

文风策略（参考起点标签口径，起点本身没有单独的“文风”二级分类，这里从 300 个标签中挑出风格/基调类标签）：

1. 先看可信源标签能否映射到固定文风（如 搞笑→搞笑、爽文→爽文、升级流→爽文），映射是确定性的。
2. 没有可信依据时，AI 只能从固定清单里选 1-2 个，并要求给出置信度；低于阈值不采用。
3. 已有文风（可信映射、AI 或人工）不会在普通重跑时被随机改写；人工修改后会锁定。
4. 一本书最多 3 个文风，详情页展示，搜索页可按任意一个筛选。

文件限制：TXT ≤ 30MB，EPUB ≤ 50MB，其他格式 ≤ 100MB；超出或无法解析的文件仍可入库，在后台手动补元数据。

## Open API

```http
GET /api/open/v1/search?q=斗破&page=1&pageSize=20
GET /api/open/v1/books/:id
GET /api/open/v1/books/:id/chapters
GET /api/open/v1/categories
GET /opensearch.xml
```

- 默认开启，可在后台关闭或设置 `X-API-Key`。
- CORS 白名单在后台「Open API → CORS 允许来源」配置。
- 返回字段兼容 Atlas `NovelItem`：`id/title/author/description/publisher/cover/language/format/size/year/category/source/detailUrl/siteUrl/downloadUrl`。

Atlas 集成资料见 [`integrations/atlas`](integrations/atlas/README.md)。

## 常用命令

```bash
pnpm typecheck            # 全仓类型检查
pnpm test                 # API 单元测试
pnpm build                # 构建前端
pnpm db:migrate:local     # 本地 D1 迁移
pnpm db:migrate:remote    # 远程 D1 迁移
pnpm deploy               # 构建 + 手动部署（需已 wrangler login）
```

## 目录

```
apps/api/            Worker：API、后台、Open API、Queue、Cron、SEO
apps/web/            React SPA：公开站 + 后台
packages/shared/     类型、zod schema、错误码、工具
tools/import-cli/    本地批量导入
integrations/atlas/  Atlas 聚合搜索接入资料
```

## 说明

本站是个人书库检索工具，内容仅用于个人学习与交流。请支持正版阅读；若权利人认为内容侵权，请联系站点管理员下架。下载功能默认关闭，可在后台开启。
