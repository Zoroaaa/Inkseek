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
pnpm deploy         # 构建 + wrangler 手动部署
```

CI 位于 `.github/workflows/ci.yml`，为手动触发；提交前至少本地执行 `pnpm typecheck`、`pnpm test`、`pnpm build`。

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
- `apps/api/migrations`：D1 迁移，按编号递增，不可修改已应用的迁移

## 架构约束

### 数据边界

- D1 只存元数据、任务、设置与审计；章节正文、目录 manifest、分块与原始文件必须放在 R2。
- 队列消息只允许携带任务标识（jobId、type、bookId、options 等），禁止把书籍正文放进消息。
- 解析任务执行时应通过 `bookId` 从 R2 重新读取原始文件，不能依赖队列传递正文。
- R2 路径约定：`inbox/{bookId}/` 暂存，`library/{分类slug}/{bookId}/` 归档，`derived/{bookId}/` 章节派生数据，`covers/{bookId}/` 封面。

### Workers 运行时

- 仅使用 Web 标准 API 与 Cloudflare 绑定；不要引入依赖 `fs`、`child_process`、原生模块或 Node 长连接的库。
- 单任务最长执行 12 分钟；`wrangler.jsonc` 中 CPU 上限为 120 秒。长任务需要心跳续租与主动超时。
- Queue 消费者 `max_batch_size` 固定为 1。不要为了吞吐把单批任务数调大，否则多个重任务会共享同一次调用的 CPU 配额并被平台中断。
- 大 TXT 解析必须走分片流式路径（默认 ≤20MB 整本解析，>20MB 按 15MB 分片），切片阈值与大小都是后台可配置项。禁止改回整书加载、生成巨型章节数组的旧实现。
- 任务最终失败时必须主动释放书籍状态，避免书籍长期停在「解析中」「整理中」。

### AI 与提示词

- 默认提示词统一定义在 `packages/shared/src/contracts.ts`，后台设置直接展示并可覆盖；API 在设置为空时回落到同一份默认值。不要在前后端各维护一份副本。
- 文件名一定包含书名，基础信息识别的 `title` 以文件名中的书名为准。作者、分类、标签等信息可以来自文件名或正文开头，但**只在明确写出时才采用**；没有明确写出时必须留空，禁止让 AI 猜测、推断或编造，否则会跳过主角名识别并产生错误作者。
- 只有在没有作者时才触发主角名识别；主角名仅用于百度百科词条旁证，不直接写入简介。
- 可信源顺序固定为百度百科优先、失败回退起点；百科成功则不再请求起点。
- 百科数据必须严格校验：书名相似度、小说类词条、作者一致性或缺作者时的主角名旁证。无法确认时宁可不采纳，错误数据比没有数据更严重。
- 百科封面从移动版 `__NEXT_DATA__` 的相册 `coverPic` 提取，并只接受竖版图片；`og:image` 是站点 logo，不能作为书籍封面。
- 可信源标签采用覆盖模式，不受 AI 标签清单限制；AI 生成标签只能从后台「AI 标签清单」中选择，两者不混合。
- 已锁定字段（书名、作者、简介、分类、标签、封面、连载状态、首发/完结时间）在重新补全、重新解析和可信源写入时都必须跳过。

### 删除与合并

- 删除书籍需要同时清理 D1 记录、R2 原文、章节派生数据、全部封面对象，以及标签/别名/封面候选/补全记录/导入记录等关联数据。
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

## 安全

- 外部 AI Key、存储源 AK/SK 等敏感信息必须加密保存，使用现有 `encryptSecret` / `decryptSecret` 与 `CREDENTIALS_KEY`。
- 不在日志、错误响应、审计详情中输出明文密钥或完整请求体。
- 管理接口必须经过 `authMiddleware`；公开接口不得泄露内部字段、存储路径或未发布书籍。
- 修改 CORS、Open API 鉴权、下载开关等配置时，同时考虑公开站与 API 两条路径。

## 数据库与配置

- 新的表结构或索引使用 `apps/api/migrations/NNNN_*.sql`，并在本地执行 `pnpm db:migrate:local` 验证。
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

## 提交与发布

- 提交信息使用 Conventional Commits，例如 `feat: 大 TXT 分段解析与切片配置`、`fix: 修正 deploy 脚本调用`。
- 只提交本次任务相关文件，不夹带无关重构或格式化。
- 部署使用 Cloudflare Workers Builds 或 `pnpm deploy`；部署命令需要先应用远程 D1 迁移。
- 发布后如涉及任务逻辑，优先观察任务中心的排队、执行中、僵死与已放弃状态。

## AI 代理工作方式

1. 先读相关文件与调用链，再提出或实施改动；不要凭猜测修改接口契约。
2. 涉及行为变更、产品决策或数据清理时，先向用户确认，不擅自扩大范围。
3. 优先做最小可行改动，避免无关重构、过度抽象和新增依赖。
4. 修改后自行验证，并在交付说明中列出改动文件、验证命令与未完成事项。
