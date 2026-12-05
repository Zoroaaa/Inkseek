import type { Env } from '../types';
import type { BookRow } from '../repositories/books';
import { getBookRow, updateBookRow } from '../repositories/books';
import { getCategory } from '../repositories/taxonomy';
import { getSettings, settingBool } from '../repositories/settings';
import { recordEnrichment } from '../repositories/enrichment';
import { detectEdition } from '../lib/edition';
import { enqueueJob } from './jobs';

export interface StorageCategorySummary {
  id: string;
  name: string;
  slug: string;
  books: number;
  bytes: number;
  organizedBooks: number;
  pendingBooks: number;
}

export interface StorageOverview {
  organizeEnabled: boolean;
  builtin: Array<{
    binding: string;
    bucketName: string;
    role: string;
    books: number;
    bytes: number;
    detail: string;
  }>;
  categories: StorageCategorySummary[];
  uncategorized: { books: number; bytes: number };
}

export async function buildStorageOverview(env: Env): Promise<StorageOverview> {
  const settings = await getSettings(env.DB);
  const [privateStats, publicStats, categories, uncategorized] = await Promise.all([
    env.DB.prepare(
      `SELECT
        COUNT(*) AS books,
        COALESCE(SUM(file_size), 0) AS bytes,
        SUM(CASE WHEN file_key LIKE 'inbox/%' OR file_key LIKE 'originals/%' THEN 1 ELSE 0 END) AS inbox_books,
        SUM(CASE WHEN file_key LIKE 'library/%' THEN 1 ELSE 0 END) AS library_books
       FROM books WHERE merged_into IS NULL`
    ).first<{ books: number; bytes: number; inbox_books: number; library_books: number }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS covers FROM books WHERE cover_key IS NOT NULL AND merged_into IS NULL`
    ).first<{ covers: number }>(),
    env.DB.prepare(
      `SELECT c.id, c.name, c.slug,
        COUNT(b.id) AS books,
        COALESCE(SUM(b.file_size), 0) AS bytes,
        SUM(CASE WHEN b.file_key LIKE 'library/%' THEN 1 ELSE 0 END) AS organized_books,
        SUM(CASE WHEN b.file_key NOT LIKE 'library/%' THEN 1 ELSE 0 END) AS pending_books
       FROM categories c
       JOIN books b ON b.category_id = c.id AND b.merged_into IS NULL
       GROUP BY c.id
       ORDER BY books DESC, c.sort ASC`
    ).all<{
      id: string;
      name: string;
      slug: string;
      books: number;
      bytes: number;
      organized_books: number | null;
      pending_books: number | null;
    }>(),
    env.DB.prepare(
      `SELECT COUNT(*) AS books, COALESCE(SUM(file_size), 0) AS bytes
       FROM books WHERE category_id IS NULL AND merged_into IS NULL`
    ).first<{ books: number; bytes: number }>()
  ]);

  const books = privateStats?.books || 0;
  const inboxBooks = privateStats?.inbox_books || 0;
  const libraryBooks = privateStats?.library_books || 0;
  const covers = publicStats?.covers || 0;

  return {
    organizeEnabled: settingBool(settings, 'organize_by_category', true),
    builtin: [
      {
        binding: 'MEDIA_PRIVATE',
        bucketName: env.PRIVATE_BUCKET_NAME || 'inkseek-private',
        role: '原文与章节分块（私有）',
        books,
        bytes: privateStats?.bytes || 0,
        detail: `待整理 ${inboxBooks} 本 · 已入分类目录 ${libraryBooks} 本`
      },
      {
        binding: 'MEDIA_PUBLIC',
        bucketName: env.PUBLIC_BUCKET_NAME || 'inkseek-public',
        role: '书籍封面（公开）',
        books: covers,
        bytes: 0,
        detail: `${covers} 本书已绑定封面`
      }
    ],
    categories: (categories.results || []).map<StorageCategorySummary>(row => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      books: row.books,
      bytes: row.bytes,
      organizedBooks: row.organized_books || 0,
      pendingBooks: row.pending_books || 0
    })),
    uncategorized: {
      books: uncategorized?.books || 0,
      bytes: uncategorized?.bytes || 0
    }
  };
}

/**
 * 将 book.file_key 从 inbox/ 或 originals/ 移动到 library/{分类 slug}/{bookId}/。
 * 同时按「书名 - 作者」规范化文件名；只复制一次原文，成功后更新 D1，再删旧对象。
 */
function safeNamePart(value: string): string {
  return value
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '');
}

function buildStoredFilename(title: string, author: string, ext: string, edition = ''): string {
  const safeTitle = safeNamePart(title) || '未命名';
  const safeAuthor = safeNamePart(author);
  const base = safeAuthor ? `${safeTitle} - ${safeAuthor}` : safeTitle;
  const suffix = edition ? `（${edition}）` : '';
  return `${base.slice(0, 110)}${suffix}.${ext}`;
}

export async function organizeBookStorage(
  env: Env,
  book: Pick<BookRow, 'id' | 'file_key' | 'title' | 'author_name' | 'raw_filename'>,
  category: { id: string; name: string; slug: string } | null,
  editionOverride = ''
): Promise<string | null> {
  if (!book.file_key || !category) return null;
  if (!/^(inbox|originals|library)\//.test(book.file_key)) return null;

  const settings = await getSettings(env.DB);
  if (!settingBool(settings, 'organize_by_category', true)) return null;

  const ext = /\.([a-z0-9]{1,8})$/i.exec(book.file_key)?.[1]?.toLowerCase() || 'bin';
  const edition = editionOverride || detectEdition(book.raw_filename, book.title);
  const filename = buildStoredFilename(book.title, book.author_name || '', ext, edition);
  const newKey = `library/${category.slug}/${book.id}/${filename}`;
  if (newKey === book.file_key) return null;

  try {
    const object = await env.MEDIA_PRIVATE.get(book.file_key);
    if (!object) {
      await recordEnrichment(env.DB, {
        bookId: book.id,
        stage: 'storage_organize',
        provider: 'r2',
        result: { from: book.file_key, to: newKey, category: category.slug },
        status: 'error',
        error: '原始对象不存在'
      });
      return null;
    }
    await env.MEDIA_PRIVATE.put(newKey, object.body, {
      httpMetadata: object.httpMetadata,
      customMetadata: object.customMetadata
    });
    await updateBookRow(env.DB, book.id, { file_key: newKey, updated_at: Date.now() });
    await env.MEDIA_PRIVATE.delete(book.file_key).catch(() => undefined);
    await recordEnrichment(env.DB, {
      bookId: book.id,
      stage: 'storage_organize',
      provider: 'r2',
      result: { from: book.file_key, to: newKey, category: category.slug },
      status: 'ok'
    });
    return newKey;
  } catch (error) {
    await recordEnrichment(env.DB, {
      bookId: book.id,
      stage: 'storage_organize',
      provider: 'r2',
      result: { from: book.file_key, to: newKey, category: category.slug },
      status: 'error',
      error: error instanceof Error ? error.message.slice(0, 500) : 'unknown'
    });
    throw error;
  }
}

interface OrganizeRow {
  id: string;
  file_key: string;
  title: string;
  author_name: string | null;
  raw_filename: string | null;
  category_id: string;
  category_name: string;
  slug: string;
}

/** 单本整理或按 id 游标批量整理已入库书籍。 */
export async function processOrganizeJob(
  env: Env,
  payload: { bookId?: string; options?: Record<string, unknown> }
): Promise<void> {
  if (payload.bookId) {
    const book = await getBookRow(env.DB, payload.bookId);
    if (!book || !book.category_id) return;
    const category = await getCategory(env.DB, book.category_id);
    if (category) await organizeBookStorage(env, book, category);
    return;
  }

  if (payload.options?.rebuild !== true) return;
  const afterId = typeof payload.options?.afterId === 'string' ? payload.options.afterId : '';
  const rows = await env.DB.prepare(
    `SELECT b.id, b.file_key, b.title, b.raw_filename, a.name AS author_name,
       b.category_id, c.name AS category_name, c.slug
     FROM books b
     JOIN categories c ON c.id = b.category_id
     LEFT JOIN authors a ON a.id = b.author_id
     WHERE b.id > ? AND b.merged_into IS NULL AND b.file_key IS NOT NULL
       AND (b.file_key LIKE 'inbox/%' OR b.file_key LIKE 'originals/%' OR b.file_key LIKE 'library/%')
     ORDER BY b.id ASC LIMIT 100`
  )
    .bind(afterId)
    .all<OrganizeRow>();

  for (const row of rows.results || []) {
    try {
      await organizeBookStorage(
        env,
        {
          id: row.id,
          file_key: row.file_key,
          title: row.title,
          author_name: row.author_name,
          raw_filename: row.raw_filename
        },
        { id: row.category_id, name: row.category_name, slug: row.slug }
      );
    } catch (error) {
      console.error('[inkseek] organize failed', { bookId: row.id, error: error instanceof Error ? error.message : error });
    }
  }

  if (rows.results?.length === 100) {
    await enqueueJob(env, 'organize', {
      options: { rebuild: true, afterId: rows.results[rows.results.length - 1]!.id }
    });
  }
}
