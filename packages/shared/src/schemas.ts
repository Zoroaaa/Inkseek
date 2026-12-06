import { z } from 'zod';

export const bookStatusSchema = z.enum([
  'imported',
  'parsing',
  'parsed',
  'enriching',
  'pending_review',
  'published',
  'hidden',
  'archived',
  'failed'
]);

export const serialStatusSchema = z.enum(['completed', 'ongoing', 'unknown']);

export const loginSchema = z.object({
  email: z.string().email('请输入正确的邮箱'),
  password: z.string().min(6, '密码至少 6 位').max(128)
});

export const setupSchema = loginSchema.extend({
  token: z.string().min(1, '缺少初始化令牌')
});

export const registerSchema = z.object({
  email: z.string().email('请输入正确的邮箱'),
  password: z.string().min(6, '密码至少 6 位').max(128),
  displayName: z.string().trim().min(1, '请输入昵称').max(40).optional()
});

export const updateProfileSchema = z.object({
  displayName: z.string().trim().max(40).nullable().optional()
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(6).max(128),
  newPassword: z.string().min(6, '新密码至少 6 位').max(128)
});

export const adminUserCreateSchema = z.object({
  email: z.string().email('请输入正确的邮箱'),
  password: z.string().min(6, '密码至少 6 位').max(128),
  displayName: z.string().trim().max(40).nullable().optional(),
  role: z.enum(['admin', 'user']).default('user'),
  status: z.enum(['active', 'disabled']).default('active')
});

export const adminUserUpdateSchema = z.object({
  displayName: z.string().trim().max(40).nullable().optional(),
  role: z.enum(['admin', 'user']).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  password: z.string().min(6, '密码至少 6 位').max(128).optional()
});

export const bookshelfItemSchema = z.object({
  bookId: z.string().min(1).max(64),
  isFavorite: z.boolean(),
  lastChapter: z.number().int().min(0).nullable(),
  scrollRatio: z.number().min(0).max(1).default(0),
  lastReadAt: z.number().int().min(0).nullable(),
  updatedAt: z.number().int().min(0)
});

export const bookshelfSyncSchema = z.object({
  items: z.array(bookshelfItemSchema).max(500)
});

export const bookUpdateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  subtitle: z.string().max(200).nullable().optional(),
  authorName: z.string().max(120).nullable().optional(),
  description: z.string().max(20000).nullable().optional(),
  categoryId: z.string().nullable().optional(),
  tags: z.array(z.string().min(1).max(40)).max(20).optional(),
  serialStatus: serialStatusSchema.optional(),
  firstPublishedAt: z.number().int().nullable().optional(),
  completedAt: z.number().int().nullable().optional(),
  rating: z.number().min(0).max(10).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional()
});

export const batchActionSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200),
  action: z.enum(['publish', 'hide', 'archive', 'delete', 're-enrich', 're-parse', 're-index'])
});

export const mergeSchema = z.object({
  sourceId: z.string().min(1),
  targetId: z.string().min(1)
});

export const reorderCategoriesSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(200)
});

export const categorySchema = z.object({
  name: z.string().min(1).max(40),
  slug: z.string().min(1).max(60).regex(/^[a-z0-9-]+$/, 'slug 只能包含小写字母、数字和连字符'),
  description: z.string().max(500).nullable().optional(),
  parentId: z.string().nullable().optional(),
  sort: z.number().int().min(0).max(9999).optional()
});

export const tagSchema = z.object({
  name: z.string().min(1).max(40),
  slug: z.string().min(1).max(60).regex(/^[a-z0-9-]+$/, 'slug 只能包含小写字母、数字和连字符'),
  kind: z.enum(['tag', 'genre']).optional()
});

export const storageSourceSchema = z.object({
  name: z.string().min(1).max(80),
  type: z.enum(['s3', 'osshelf']).default('s3'),
  endpoint: z.string().url(),
  region: z.string().default('auto'),
  bucket: z.string().min(1),
  prefix: z.string().max(500).default(''),
  accessKey: z.string().min(1),
  secretKey: z.string().min(1),
  forcePathStyle: z.boolean().default(true),
  enabled: z.boolean().default(true)
});

/** 更新存储源时所有字段可选且不带默认值，避免把未提交字段重置为默认值。 */
export const storageSourceUpdateSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  endpoint: z.string().url().optional(),
  region: z.string().optional(),
  bucket: z.string().min(1).optional(),
  prefix: z.string().max(500).optional(),
  accessKey: z.string().min(1).optional(),
  secretKey: z.string().min(1).optional(),
  forcePathStyle: z.boolean().optional(),
  enabled: z.boolean().optional()
});

export const settingsSchema = z.object({
  site_name: z.string().min(1).max(60).optional(),
  site_description: z.string().max(300).optional(),
  announcement: z.string().max(500).optional(),
  download_enabled: z.boolean().optional(),
  auto_publish_threshold: z.number().min(0).max(1).optional(),
  organize_by_category: z.boolean().optional(),
  media_base_url: z.string().max(200).optional(),
  ai_provider: z.enum(['off', 'workers', 'external', 'hybrid']).optional(),
  ai_model: z.string().max(120).optional(),
  ai_external_base_url: z.string().max(300).optional(),
  ai_external_model: z.string().max(120).optional(),
  ai_external_api_key: z.string().max(300).optional(),
  ai_filename_provider: z.enum(['', 'workers', 'external', 'hybrid']).optional(),
  ai_filename_model: z.string().max(120).optional(),
  ai_classify_provider: z.enum(['', 'workers', 'external', 'hybrid']).optional(),
  ai_classify_model: z.string().max(120).optional(),
  ai_temperature: z.number().min(0).max(1.5).optional(),
  ai_filename_max_tokens: z.number().int().min(200).max(8000).optional(),
  ai_classify_max_tokens: z.number().int().min(500).max(16000).optional(),
  ai_filename_prompt: z.string().max(4000).optional(),
  ai_classify_prompt: z.string().max(4000).optional(),
  ai_opening_prompt: z.string().max(4000).optional(),
  ai_opening_chars: z.number().int().min(200).max(8000).optional(),
  ai_tag_vocabulary: z.string().max(5000).optional(),
  metadata_browser_fallback: z.boolean().optional(),
  metadata_browser_concurrency: z.number().int().min(1).max(10).optional(),
  metadata_browser_wait_ms: z.number().int().min(500).max(10000).optional(),
  max_upload_txt_mb: z.number().min(1).max(100).optional(),
  max_upload_epub_mb: z.number().min(1).max(100).optional(),
  max_upload_other_mb: z.number().min(1).max(100).optional(),
  import_upload_concurrency: z.number().int().min(1).max(8).optional(),
  txt_stream_threshold_mb: z.number().int().min(5).max(100).optional(),
  txt_stream_chunk_mb: z.number().int().min(4).max(60).optional(),
  auto_enrich_enabled: z.boolean().optional(),
  auto_enrich_interval_minutes: z.number().int().min(15).max(1440).optional(),
  auto_enrich_batch_size: z.number().int().min(1).max(200).optional(),
  job_stale_minutes: z.number().int().min(10).max(120).optional(),
  ai_audit_use_ai: z.boolean().optional(),
  ai_audit_batch_size: z.number().int().min(1).max(500).optional(),
  metadata_providers: z.string().max(200).optional(),
  search_mode: z.enum(['fts', 'like']).optional(),
  open_api_enabled: z.boolean().optional(),
  open_api_key: z.string().max(120).optional(),
  open_api_rate_limit: z.number().int().min(0).max(10000).optional(),
  alert_webhook_url: z.string().max(300).optional(),
  cors_origins: z.string().max(500).optional(),
  allow_registration: z.boolean().optional()
});

export const searchQuerySchema = z.object({
  q: z.string().max(100).optional().default(''),
  page: z.coerce.number().int().min(1).max(10000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).optional().default(20),
  category: z.string().max(60).optional(),
  tag: z.string().max(60).optional(),
  status: z.string().max(20).optional(),
  sort: z.enum(['relevance', 'latest', 'popular', 'words']).optional().default('relevance')
});

export const adminBookQuerySchema = searchQuerySchema.extend({
  status: z.string().max(20).optional(),
  format: z.string().max(10).optional()
});

export const importUploadHeadersSchema = z.object({
  'x-file-name': z.string().min(1),
  'x-file-hash': z.string().optional()
});

export type LoginInput = z.infer<typeof loginSchema>;
export type SetupInput = z.infer<typeof setupSchema>;
export type BookUpdateInput = z.infer<typeof bookUpdateSchema>;
export type BatchActionInput = z.infer<typeof batchActionSchema>;
export type StorageSourceInput = z.infer<typeof storageSourceSchema>;
export type SettingsInput = z.infer<typeof settingsSchema>;
export type SearchQueryInput = z.infer<typeof searchQuerySchema>;
export type RegisterInput = z.infer<typeof registerSchema>;
export type BookshelfSyncInput = z.infer<typeof bookshelfSyncSchema>;
