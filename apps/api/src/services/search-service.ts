import type { BookSummary, CategoryItem, HomePayload, SearchResult, TagItem } from '@inkseek/shared';
import type { Env } from '../types';
import { getSettings, getPublicSettings, settingBool } from '../repositories/settings';
import { getBookTotals, rowToSummary } from '../repositories/books';
import {
  listPublished,
  searchBooks,
  suggestions,
  searchLike,
  type SearchParams
} from '../repositories/search';
import { getCategoryBySlug, getTagBySlug, listCategories, listTags } from '../repositories/taxonomy';
import { getAuthor, countAuthorBooks, listAuthorBooks, authorAliases } from '../repositories/authors';

function mapRows(rows: Array<Parameters<typeof rowToSummary>[0]>): BookSummary[] {
  return rows.map(rowToSummary);
}

export async function doSearch(env: Env, params: SearchParams): Promise<SearchResult> {
  const start = Date.now();
  const settings = await getSettings(env.DB);
  const mode = settings.search_mode === 'like' ? 'like' : 'fts';
  const { rows, total, usedMode } = await searchBooks(env.DB, params, mode);
  void usedMode;
  return {
    items: mapRows(rows),
    total,
    page: params.page,
    pageSize: params.pageSize,
    hasMore: params.page * params.pageSize < total,
    keyword: params.q,
    took: Date.now() - start
  };
}

export async function homePayload(env: Env): Promise<HomePayload> {
  const [totals, categories, latest, popular, random, publicSettings] = await Promise.all([
    getBookTotals(env.DB),
    listCategories(env.DB, true),
    listPublished(env.DB, 'latest', 12),
    listPublished(env.DB, 'popular', 12),
    listPublished(env.DB, 'random', 8),
    getPublicSettings(env.DB)
  ]);
  return {
    stats: { books: totals.books, authors: totals.authors, chapters: totals.chapters, words: totals.words },
    categories: categories
      .filter(category => (category.book_count || 0) > 0)
      .map<CategoryItem>(category => ({
        id: category.id,
        name: category.name,
        slug: category.slug,
        description: category.description,
        parentId: category.parent_id,
        bookCount: category.book_count || 0
      })),
    latest: mapRows(latest),
    popular: mapRows(popular),
    random: mapRows(random),
    announcement: publicSettings.announcement
  };
}

export async function categoryPayload(
  env: Env,
  slug: string,
  page: number,
  pageSize: number
): Promise<{ category: CategoryItem; result: SearchResult } | null> {
  const category = await getCategoryBySlug(env.DB, slug);
  if (!category) return null;
  const result = await doSearch(env, { q: '', page, pageSize, category: slug, sort: 'latest' });
  return {
    category: {
      id: category.id,
      name: category.name,
      slug: category.slug,
      description: category.description,
      parentId: category.parent_id,
      bookCount: result.total
    },
    result
  };
}

export async function tagPayload(
  env: Env,
  slug: string,
  page: number,
  pageSize: number
): Promise<{ tag: TagItem; result: SearchResult } | null> {
  const tag = await getTagBySlug(env.DB, slug);
  if (!tag) return null;
  const result = await doSearch(env, { q: '', page, pageSize, tag: slug, sort: 'latest' });
  return {
    tag: { id: tag.id, name: tag.name, slug: tag.slug, bookCount: result.total },
    result
  };
}

export async function authorPayload(env: Env, id: string) {
  const author = await getAuthor(env.DB, id);
  if (!author) return null;
  const [books, count] = await Promise.all([listAuthorBooks(env.DB, id, 100), countAuthorBooks(env.DB, id)]);
  return {
    id: author.id,
    name: author.name,
    bio: author.bio,
    aliases: authorAliases(author),
    bookCount: count,
    books: mapRows(books)
  };
}

export async function suggestPayload(env: Env, keyword: string) {
  return suggestions(env.DB, keyword.trim(), 10);
}

export async function sitePayload(env: Env) {
  return getPublicSettings(env.DB);
}

export async function rankPayload(env: Env, type: 'hot' | 'new', limit = 30): Promise<BookSummary[]> {
  const rows =
    type === 'new'
      ? await listPublished(env.DB, 'latest', limit)
      : await listPublished(env.DB, 'popular', limit);
  return mapRows(rows);
}

export async function categoriesPayload(env: Env): Promise<CategoryItem[]> {
  const categories = await listCategories(env.DB, true);
  return categories.map<CategoryItem>(category => ({
    id: category.id,
    name: category.name,
    slug: category.slug,
    description: category.description,
    parentId: category.parent_id,
    bookCount: category.book_count || 0
  }));
}

export async function tagsPayload(env: Env): Promise<TagItem[]> {
  const tags = await listTags(env.DB, 100, true);
  return tags.map<TagItem>(tag => ({
    id: tag.id,
    name: tag.name,
    slug: tag.slug,
    bookCount: tag.book_count || 0
  }));
}

export async function downloadEnabled(env: Env): Promise<boolean> {
  const settings = await getSettings(env.DB);
  return settingBool(settings, 'download_enabled', false);
}

export async function likeSearchFallback(env: Env, params: SearchParams) {
  return searchLike(env.DB, params);
}
