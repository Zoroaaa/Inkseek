import type { Env } from '../types';
import { getSettings } from '../repositories/settings';

/** 备份只包含可安全导出的设置，密钥类字段一律不落盘。 */
const SETTINGS_EXPORT_KEYS = [
  'site_name',
  'site_description',
  'announcement',
  'download_enabled',
  'auto_publish_threshold',
  'organize_by_category',
  'media_base_url',
  'ai_provider',
  'ai_model',
  'ai_external_base_url',
  'ai_external_model',
  'ai_filename_provider',
  'ai_filename_model',
  'ai_classify_provider',
  'ai_classify_model',
  'ai_temperature',
  'ai_filename_max_tokens',
  'ai_classify_max_tokens',
  'ai_tag_vocabulary',
  'metadata_providers',
  'metadata_browser_fallback',
  'metadata_browser_concurrency',
  'metadata_browser_wait_ms',
  'max_upload_txt_mb',
  'max_upload_epub_mb',
  'max_upload_other_mb',
  'import_upload_concurrency',
  'search_mode',
  'open_api_enabled',
  'open_api_rate_limit',
  'cors_origins',
  'alert_webhook_url'
];

const BOOK_COLUMNS = [
  'id',
  'slug',
  'title',
  'normalized_title',
  'subtitle',
  'author_id',
  'description',
  'cover_key',
  'cover_source',
  'file_key',
  'file_format',
  'file_size',
  'file_hash',
  'word_count',
  'chapter_count',
  'serial_status',
  'first_published_at',
  'completed_at',
  'category_id',
  'rating',
  'views',
  'downloads',
  'status',
  'confidence',
  'raw_filename',
  'source_type',
  'source_path',
  'source_meta',
  'auto_published',
  'field_locks',
  'metadata',
  'created_at',
  'updated_at',
  'published_at'
];

const TABLES = {
  categories: ['id', 'parent_id', 'name', 'slug', 'description', 'sort', 'created_at', 'updated_at'],
  tags: ['id', 'name', 'slug', 'kind', 'created_at'],
  authors: ['id', 'name', 'normalized_name', 'aliases', 'bio', 'avatar_key', 'created_at', 'updated_at'],
  books: BOOK_COLUMNS,
  book_tags: ['book_id', 'tag_id'],
  book_aliases: ['book_id', 'alias', 'source']
} as const;

type TableName = keyof typeof TABLES;

export interface BackupPayload {
  version: 1;
  exportedAt: number;
  settings: Record<string, string>;
  categories: Array<Record<string, unknown>>;
  tags: Array<Record<string, unknown>>;
  authors: Array<Record<string, unknown>>;
  books: Array<Record<string, unknown>>;
  book_tags: Array<Record<string, unknown>>;
  book_aliases: Array<Record<string, unknown>>;
}

export async function exportBackup(env: Env): Promise<BackupPayload> {
  const settings = await getSettings(env.DB, true);
  const picked: Record<string, string> = {};
  for (const key of SETTINGS_EXPORT_KEYS) {
    if (settings[key] !== undefined) picked[key] = settings[key]!;
  }

  const [categories, tags, authors, bookTags, bookAliases] = await Promise.all([
    env.DB.prepare('SELECT * FROM categories ORDER BY created_at').all<Record<string, unknown>>(),
    env.DB.prepare('SELECT * FROM tags ORDER BY created_at').all<Record<string, unknown>>(),
    env.DB.prepare('SELECT * FROM authors ORDER BY created_at').all<Record<string, unknown>>(),
    env.DB.prepare('SELECT * FROM book_tags').all<Record<string, unknown>>(),
    env.DB.prepare('SELECT * FROM book_aliases').all<Record<string, unknown>>()
  ]);

  // 书籍分批读取，避免一次性把整个书库打进内存
  const books: Array<Record<string, unknown>> = [];
  const PAGE = 1000;
  for (let offset = 0; ; offset += PAGE) {
    const rows = await env.DB.prepare(
      'SELECT * FROM books ORDER BY created_at ASC, id ASC LIMIT ? OFFSET ?'
    )
      .bind(PAGE, offset)
      .all<Record<string, unknown>>();
    books.push(...rows.results);
    if (rows.results.length < PAGE) break;
  }

  return {
    version: 1,
    exportedAt: Date.now(),
    settings: picked,
    categories: categories.results,
    tags: tags.results,
    authors: authors.results,
    books,
    book_tags: bookTags.results,
    book_aliases: bookAliases.results
  };
}

function pickRow(table: TableName, row: Record<string, unknown>): Array<string | number | null> {
  return TABLES[table].map(column => {
    const value = row[column];
    if (value === undefined || value === null) return null;
    if (typeof value === 'number' || typeof value === 'string') return value;
    return JSON.stringify(value);
  });
}

const MAX_RESTORE_BOOKS = 100_000;

export async function restoreBackup(
  env: Env,
  payload: unknown
): Promise<{ restored: Record<string, number>; skipped: number }> {
  const data = payload as Partial<BackupPayload> | null;
  if (!data || data.version !== 1) {
    throw new Error('备份文件格式不正确（缺少 version: 1）');
  }
  if (Array.isArray(data.books) && data.books.length > MAX_RESTORE_BOOKS) {
    throw new Error(`书籍数量超过恢复上限 ${MAX_RESTORE_BOOKS}`);
  }

  const restored: Record<string, number> = {};
  let skipped = 0;

  for (const table of Object.keys(TABLES) as TableName[]) {
    const rows = Array.isArray(data[table]) ? (data[table] as Array<Record<string, unknown>>) : [];
    const columns = TABLES[table];
    const placeholders = columns.map(() => '?').join(', ');
    const sql = `INSERT OR IGNORE INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`;
    let count = 0;
    // D1 batch 单次语句有限，按 50 条分批
    for (let index = 0; index < rows.length; index += 50) {
      const batch = rows.slice(index, index + 50);
      const statements = batch.map(row => env.DB.prepare(sql).bind(...pickRow(table, row)));
      const results = await env.DB.batch(statements);
      for (const result of results) {
        if (result.meta.changes) count += 1;
        else skipped += 1;
      }
    }
    restored[table] = count;
  }

  return { restored, skipped };
}
