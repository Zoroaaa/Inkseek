# AGENTS.md — 墨寻 Inkseek 协作规范

本文件面向所有 AI 编码代理与自动化协作工具。开始修改代码前请先阅读本文件，并以仓库现有实现为准。

## 项目概览

墨寻 Inkseek 是自建小说书库的搜索与阅读站点，全栈部署在 Cloudflare：

- Workers（Hono 4）提供 API、后台、Open API、SEO 与静态资源
- React 19 + Vite + Tailwind CSS 提供公开站与后台
- D1 保存元数据、任务、设置与审计；R2 保存原文、章节分块与封面
- Cloudflare Queues 驱动解析、补全、索引、存储扫描等异步任务
- Workers AI 与 OpenAI 兼容外部 API 共同承担识别与补全

## 快速开始

要求 Node.js 22+、pnpm 10+。

```bash
pnpm install
Copy-Item apps/api/.dev.vars.example apps/api/.dev.vars
pnpm db:migrate:local
pnpm build          # 首次运行需要先生成 apps/web/dist
pnpm dev:api        # http://127.0.0.1:8787
pnpm dev:web        # http://localhost:5173
```

也可以 `pnpm dev`（先构建前端，再并行启动 API 与 Web）。首次使用访问 `/admin/setup`。

## 常用命令

```bash
pnpm typecheck      # 全仓 TypeScript 检查
pnpm test           # API 单元测试（Vitest）
pnpm build          # 前端类型检查 + Vite 构建
pnpm db:migrate:local
pnpm db:migrate:remote
pnpm run deploy     # 构建 + wrangler 手动部署（不要用 pnpm deploy）
```

- `.github/workflows/ci.yml`：手动触发的类型检查、测试与构建。
- `.github/workflows/migrate.yml`：推送到 main 时自动执行远程 D1 迁移，与 Workers Builds 的自动部署并行。
- 提交前至少本地执行 `pnpm typecheck`、`pnpm test`、`pnpm build`。

## 仓库结构

```text
apps/api/            Hono Worker：路由、服务、仓储、流水线、队列消费者
apps/web/            React SPA：公开站 + 后台
packages/shared/     共享类型、zod schema、错误码、工具与默认提示词
tools/import-cli/    本地批量导入 CLI
integrations/atlas/  Atlas 聚合搜索接入资料
```

- `apps/api/src/routes`：HTTP 路由，只做参数校验与调用服务
- `apps/api/src/services`：业务流程（导入、解析、补全、发布、备份等）
- `apps/api/src/repositories`：D1 读写，避免在路由中直接写 SQL
- `apps/api/src/pipelines`：TXT/EPUB 解析与章节切分
- `apps/api/src/providers`：AI、元数据抓取、封面、存储、渲染
- `apps/api/src/jobs`：队列消费者与僵死任务回收
- `apps/api/src/lib`：边缘缓存、搜索分词、加解密、节流与校验等基础设施
- `apps/api/src/middleware`：认证、CSRF 与安全响应头
- `apps/api/migrations`：D1 迁移，按编号递增，不可修改已应用的迁移

## 架构约束

### 数据边界

- D1 只存元数据、任务、设置与审计；章节正文、目录 manifest、分块与原始文件必须放在 R2。
- 队列消息只允许携带任务标识（jobId、type、bookId、options 等），禁止把书籍正文放进消息。
- 解析任务执行时应通过 `bookId` 从 R2 重新读取原始文件，不能依赖队列传递正文。
- R2 路径约定：`inbox/{bookId}/` 暂存，`library/{分类slug}/{bookId}/` 归档，`derived/{bookId}/` 章节派生数据，`covers/{bookId}/` 封面。
- 章节目录 manifest 在 isolate 内短缓存 60 秒；写入或清理派生数据时必须主动失效，不要在请求路径上绕过缓存重复读 R2。

### 公开读取与缓存

- 公开读接口统一使用 `apps/api/src/lib/cache.ts` 的 `edgeCache`，由 Workers Cache API 缓存：首页与搜索浏览 60 秒，书籍详情 120 秒，分类、标签、作者、章节正文 300 秒，章节目录 60 秒。
- 搜索只在无关键词（分类/标签/列表浏览）时缓存；带 `q` 的搜索不缓存，避免参数空间爆炸。
- 缓存响应给边缘使用 `s-maxage`，给浏览器必须返回 `Cache-Control: no-store`；Cloudflare 的 Browser Cache TTL 会覆盖短 `max-age`，不能让 API JSON 进入浏览器缓存。
- 发布、下架、编辑书籍依赖短 TTL 自然过期，不主动清理边缘缓存；不要为了命中率把 TTL 调成长时间。
- 单个响应超过 512KB 只回源、不写入边缘缓存。
- 搜索以 FTS5 为主路径，行查询用 `COUNT(*) OVER()` 同时返回总数，禁止重新引入重复 COUNT 查询；单字关键词或 FTS 异常才回退 LIKE，搜索建议优先走 FTS。

### 后台能力模块

- 存储源：`storage_sources` 保存 S3 兼容源，AK/SK 必须加密；`s3_scan` 任务按游标增量扫描，外部请求统一经过 `external_throttle` 控制并发。存储盘点 `storage_inventory` 是只读快照，孤儿清理只删除 D1 未引用的对象，归档清理会彻底删除已归档/合并书籍的 R2 对象（原文、章节分块、封面）以及 D1 书籍记录和标签、别名、封面候选、补全、导入、搜索索引、AI 审计关联数据。
- AI 整理/查重：`ai_audit_runs` / `ai_audit_findings` 保存审计结果；先按规则分组，规则不确定时再调用 AI；合并只归档源书，不转移原始文件，AI 结论需人工确认后执行。
- 自动补全：cron 每 15 分钟检查一次，按后台配置的间隔与批量取「已解析但从未补全」的书；调度前先写 `auto_enrich_last_run` 占位，保证多实例幂等。
- 导入批次：`import_batches` 聚合一次上传；批次发布、归档与重试失败必须保持导入记录和书籍状态一致，不能绕过章节数校验。
- 数据问题：规则注册表在 `apps/api/src/services/data-issue-service.ts`，新规则必须提供 `id/label/description/severity/action/scan`，前端会自动出现标签页；单条/选中重跑复用 `/api/admin/books/batch`，整类「一键重跑」通过 `data_issue_rerun` 任务按 100 本分片入队，不要在请求内逐本入队。持续性问题（没有封面、未分类）连续补全 3 次仍无进展时标记 `retryable=false`，保留在问题列表但跳过一键重跑，单本仍可手动重试；封面字段锁定的书同样跳过一键重跑。
- Open API：`/api/open/v1` 支持可选 API Key、CORS 白名单与按 IP 的分钟级限流（`open_api_rate_limits`）；下载链接仅在 `download_enabled` 打开时返回。
- SEO 与媒体：`/book/:id`、`/read/:id/:chapter` 由 Worker 注入 meta 与 JSON-LD；`/media/*` 只暴露公开桶 `covers/` 前缀并设置一年 immutable 缓存，私有原文不得通过媒体路由访问。
- 备份：`backup/export` 只导出白名单设置与元数据表，密钥类字段不落盘；恢复有最大书籍数限制。

### Workers 运行时

- 仅使用 Web 标准 API 与 Cloudflare 绑定；不要引入依赖 `fs`、`child_process`、原生模块或 Node 长连接的库。
- 单任务最长执行 12 分钟；`wrangler.jsonc` 中 CPU 上限为 120 秒。长任务需要心跳续租与主动超时。
- Queue 消费者 `max_batch_size` 固定为 1。不要为了吞吐把单批任务数调大，否则多个重任务会共享同一次调用的 CPU 配额并被平台中断。
- 大 TXT 解析必须走分片流式路径（默认 ≤20MB 整本解析，>20MB 按 15MB 分片），切片阈值与大小都是后台可配置项。禁止改回整书加载、生成巨型章节数组的旧实现。
- 任务类型包含 parse/enrich/index/s3_scan/organize/ai_audit/ai_audit_merge/storage_cleanup/storage_inventory/storage_orphan_cleanup/data_issue_rerun/cleanup；新增任务类型必须同步 `JobType`、consumer switch、任务中心中文名与帮助中心。
- cron：`17 */6 * * *` 清理过期会话、日志与限流记录，`*/15 * * * *` 回收僵死任务并调度定时补全；新增 cron 必须幂等、可重入。
- 任务最终失败时必须主动释放书籍状态，避免书籍长期停在「解析中」「整理中」。

### AI 与提示词

- 默认提示词统一定义在 `packages/shared/src/contracts.ts`，后台设置直接展示并可覆盖；API 在设置为空时回落到同一份默认值。不要在前后端各维护一份副本。
- 文件名一定包含书名，基础信息识别的 `title` 以文件名中的书名为准。作者、分类、标签等信息可以来自文件名或正文开头，但**只在明确写出时才采用**；没有明确写出时必须留空，禁止让 AI 猜测、推断或编造，否则会跳过主角名识别并产生错误作者。
- 书名疑似含拼音缩写、拆字混写或括号注记时（`isSuspiciousTitle`，只识别中文与**小写**拉丁字母混排、空格分隔单字母和括号注记；`斗罗大陆II绝世唐门` 这类官方卷册标记不判定为异常），允许 AI 结合作者与正文输出 `searchTitles` 规范检索词及 `searchTitleConfidence`。可信源校验通过后可用可信源书名回填；可信源完全搜不到且 `searchTitleConfidence ≥ 0.9` 时，才允许直接采用 AI 推断书名，原书名保留为别名。可信源检索按 `buildTitleSearchVariants` 依次尝试去注记、去卷册后缀与罗马数字转阿拉伯数字后的书名变体。
- AI 输出统一要求严格 JSON：外部接口默认携带 `response_format: json_object`（不支持时自动退回），返回非 JSON 时自动切换 Workers AI/外部模型重试；禁止把「书名」「作者或空字符串」等示例占位符当作真实结果写入书籍。任务级模型覆盖以 `@cf/` 开头时视为 Workers AI 模型，否则视为外部模型，不能混用。Nemotron/Qwen 等推理模型请求会附带 `chat_template_kwargs.enable_thinking=false`（Nemotron Super 同时 `reasoning_effort=none`），避免 token 被 reasoning 耗尽；文件名与分类的默认 max tokens 分别为 6000 与 15000。
- 只有在没有作者时才触发主角名识别；主角名仅用于百度百科词条旁证，不直接写入简介。
- 可信源顺序固定为百度百科优先、失败回退起点；百科成功则不再请求起点。唯一例外：百科成功但词条没有封面时，允许仅向起点补抓封面，不覆盖百科元数据。同一来源允许多次尝试书名变体，但必须逐次执行既有的作者/主角名校验。
- 百科数据必须严格校验：书名相似度、小说类词条、作者一致性或缺作者时的主角名旁证。无法确认时宁可不采纳，错误数据比没有数据更严重。
- 百科封面从移动版 `__NEXT_DATA__` 的相册 `coverPic` 提取，并只接受竖版图片；`og:image` 是站点 logo，不能作为书籍封面。
- 可信源、AI 生成与手动编辑的标签均严格限定在后台「AI 标签清单（`ai_tag_vocabulary`）」范围内（自动映射同义词），不再写入范围外标签；可信源标签仍采用覆盖模式，不与 AI 标签混合。
- 书籍分类包含「其他」「未分类」，后台书籍管理与问题数据规则（`uncategorized`）支持筛选与重跑未分类书籍。
- 用户体系支持普通读者（`user`）与管理员（`admin`）角色隔离；公开站支持游客本地书架与阅读进度缓存，登录后自动与 `user_bookshelf` 云端双向同步。
- 封面候选按来源置信度选择，同一来源 URL 不重复写入；所有来源都没有封面时生成 SVG 兜底封面，重跑获取到真实封面后必须自动替换占位封面。
- 可信源直连失败时可通过 `BROWSER` 绑定回退无头浏览器渲染；浏览器并发由后台设置控制，禁止无上限并发。
- 已锁定字段（书名、作者、简介、分类、标签、封面、连载状态、首发/完结时间）在重新补全、重新解析和可信源写入时都必须跳过。

### 删除与合并

- 删除书籍需要同时清理 D1 记录、R2 原文、章节派生数据、全部封面对象，以及标签/别名/封面候选/补全记录/导入记录/搜索索引/AI 整理关联/读者书架等关联数据；删除入口必须先弹窗说明清理范围。
- 合并会把源书归档，不会转移原始文件；目标书需要重新触发解析或补全。
- 归档或合并后的书不应被补全任务重新发布。

## 编码规范

- TypeScript `strict` 开启，并启用 `noUncheckedIndexedAccess`；不要用 `any` 逃避类型。
- 共享契约变更（字段、枚举、zod schema、默认提示词）必须同时检查 API 与前端，修改 `packages/shared` 后运行全仓类型检查。
- React 组件优先复用 `apps/web/src/components` 下已有组件（`AdminPage`、`Button`、`Input`、`Modal` 等），保持后台视觉一致。
- 面向用户的文案使用简体中文，语气与现有页面保持一致；不要在未要求时混入英文标签。
- 业务逻辑放在 service/repository 层，路由保持轻薄；前端不要在组件里拼接可变 SQL 或直接访问绑定。
- 注释只解释不明显的业务原因，不写重复代码表面的注释。
- 不修改 `node_modules`、`dist`、`.wrangler`、`.tmp` 等生成目录；不提交 `.dev.vars`、`.env` 或任何密钥。

### 前端交付

- 除首页外，公开页必须保持路由级懒加载（`React.lazy` + `Suspense`）；新增公开页同样处理，避免主包膨胀。
- Vite 已按 `react`、`query`、`icons` 分包；调整分包策略或新增大型依赖时验证首屏体积。
- 阅读器主题使用 `reader-light` / `reader-sepia` / `reader-dark` CSS 类，新增控件必须在夜间模式下检查对比度。
- 目录抽屉等浮层优先复用 Radix Dialog 封装的 `Drawer` / `Modal`，不要手写缺少焦点陷阱与 Esc 关闭的面板。
- 阅读页 `/read/:id/:chapter` 使用独立布局，不套站点页头页脚；SEO meta 由 Worker 注入，前端不要重复维护。
- 数据问题页的规则标签由后端注册表驱动，新增规则不需要改前端列表；但必须同步帮助中心。
- 后台 Tab 页必须把当前 Tab 写入 URL 查询参数（如 `?tab=`，问题数据用 `?rule=`），刷新、分享与返回时保持原 Tab，不要只用组件内 state。
- 书籍详情返回使用浏览器历史（`navigate(-1)`，无历史时回退 referrer 或搜索页），不要写死返回 `/search`；路由切换只在 PUSH/REPLACE 时滚到顶部，POP 交给浏览器恢复滚动。

### 帮助中心同步

- 修改用户可见功能、导入/解析/补全流程、任务状态、设置项或部署方式时，必须同步更新 `apps/web/src/pages/admin/HelpPage.tsx`。
- 帮助中心文案与代码放在同一提交，避免后台说明与实际行为脱节。

## 安全

- 外部 AI Key、存储源 AK/SK 等敏感信息必须加密保存，使用现有 `encryptSecret` / `decryptSecret` 与 `CREDENTIALS_KEY`。
- 不在日志、错误响应、审计详情中输出明文密钥或完整请求体。
- 管理接口必须经过 `authMiddleware`；公开接口不得泄露内部字段、存储路径或未发布书籍。
- 写操作必须经过 `csrfMiddleware`（同源 Origin 或 Bearer Token）；会话存 `sessions` 表并有过期时间，登录失败记录在 `login_attempts`。
- Open API 限流按 IP + 分钟窗口写入 `open_api_rate_limits`；调整限流策略时注意 D1 写放大。
- 修改 CORS、Open API 鉴权、下载开关等配置时，同时考虑公开站与 API 两条路径。

## 数据库与配置

- 新的表结构或索引使用 `apps/api/migrations/NNNN_*.sql`，并在本地执行 `pnpm db:migrate:local` 验证。
- 新增列表、排序、同步查询时先检查现有索引（参考 `0015_perf_indexes.sql`），必要时补新迁移；公开列表禁止 `ORDER BY RANDOM()` 和重复 COUNT。
- 远程迁移由推送触发的 GitHub Actions 自动执行；本地手动执行使用 `pnpm db:migrate:remote`。
- 后台设置项需要同步：`packages/shared/src/schemas.ts`（校验）、`apps/api/src/routes/admin.ts`（白名单）、`apps/web/src/pages/admin/SettingsPage.tsx`（表单）。
- 新增设置项必须有合理默认值，并且读取时使用 `getSettings` / `settingNumber` / `settingBool`。
- 需要定时执行的逻辑放到 `wrangler.jsonc` 的 cron 中，并确保幂等、可重入。

## 验证清单

完成修改后按影响范围执行：

1. `pnpm typecheck`：共享契约或前后端类型改动必须通过。
2. `pnpm test`：涉及解析、章节切分、编码识别、AI 响应解析等逻辑时补充或运行单元测试。
3. `pnpm build`：涉及前端路由、组件或样式时必须通过。
4. 涉及队列任务时，检查失败路径能否释放书籍状态、任务是否会卡在 running。
5. 涉及设置项时，确认保存后 GET 设置能读回、空值能回落到默认值。
6. 涉及公开读接口时，验证响应包含 `X-Edge-Cache: MISS/HIT`、浏览器端为 `no-store`，并确认边缘 TTL。
7. 涉及用户可见功能或流程时，确认 `apps/web/src/pages/admin/HelpPage.tsx` 已同步。
8. 涉及架构、部署或数据边界变更时，确认 AGENTS.md 已同步更新。

## 提交与发布

- 提交信息使用 Conventional Commits，例如 `feat: 大 TXT 分段解析与切片配置`、`fix: 修正 deploy 脚本调用`。
- 只提交本次任务相关文件，不夹带无关重构或格式化。
- main 分支已配置自动化：推送后 Cloudflare Workers Builds 自动部署，`.github/workflows/migrate.yml` 自动执行 `pnpm db:migrate:remote`。
- 本地手动部署使用 `pnpm run deploy`；`pnpm deploy` 是 pnpm 内置命令，会报 `No project was selected for deployment`。
- 迁移必须向后兼容；删列、改字段等破坏性变更需要先手动执行 `pnpm db:migrate:remote`，再推送/部署。
- 发布后如涉及任务逻辑，优先观察任务中心的排队、执行中、僵死与已放弃状态。

## AI 代理工作方式

1. 先读相关文件与调用链，再提出或实施改动；不要凭猜测修改接口契约。
2. 涉及行为变更、产品决策或数据清理时，先向用户确认，不擅自扩大范围。
3. 优先做最小可行改动，避免无关重构、过度抽象和新增依赖。
4. 修改后自行验证，并在交付说明中列出改动文件、验证命令与未完成事项。
5. 任何架构、数据边界、部署流程、缓存策略、队列模型、目录结构或客户端交付方式的变更，必须在同一提交内更新本文件（AGENTS.md），记录新的约束与操作方式。
6. AGENTS.md 是协作规范的唯一来源；如果代码与本文冲突，以最新代码为准并立即修正本文，不要继续沿用旧约定。
