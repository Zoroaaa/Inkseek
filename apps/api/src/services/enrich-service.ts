import type { Env } from '../types';
import type { BookRow } from '../repositories/books';
import { getBookRow, rowLocks, updateBookRow, setBookAliases } from '../repositories/books';
import { ensureAuthor } from '../repositories/authors';
import { getImportByBookId, updateImportItem } from '../repositories/imports';
import { recordEnrichment } from '../repositories/enrichment';
import { createCoverCandidate, listCoverCandidates } from '../repositories/covers';
import { getSettings, settingNumber } from '../repositories/settings';
import { listCategories, setBookTagsByName } from '../repositories/taxonomy';
import { chunkKey, readManifest } from '../pipelines/derived';
import { classifyBookWithAi, parseFilenameWithAi } from '../providers/ai';
import { runMetadataProviders, parseProviderSetting, type ProviderRun } from '../providers/metadata';
import { downloadCoverToR2, uploadGeneratedCover } from '../providers/covers';
import { sampleText, stripFootnotes } from '../lib/text';
import { detectEdition } from '../lib/edition';
import { parseWritingStyles, normalizeTitleKey } from '@inkseek/shared';
import { indexBook } from './index-service';
import { organizeBookStorage } from './storage-organize-service';
import { mapStylesFromTags } from '../lib/style-mapper';

async function readSample(env: Env, bookId: string): Promise<string> {
  try {
    const manifest = await readManifest(env, bookId);
    if (!manifest || !manifest.chapters.length) return '';
    const first = manifest.chapters[0]!;
    const object = await env.MEDIA_PRIVATE.get(chunkKey(bookId, first.chunk));
    if (!object) return '';
    const chunk = (await object.json()) as { chapters: Array<{ index: number; content: string }> };
    const content = chunk.chapters
      .slice(0, 2)
      .map(chapter => chapter.content)
      .join('\n\n');
    return sampleText(content, 2500, 500);
  } catch {
    return '';
  }
}

function parseEvidence(row: BookRow): { parsed?: { aliases?: string[]; confidence?: number; tags?: string[] } } {
  try {
    return JSON.parse(row.source_meta) as { parsed?: { aliases?: string[]; confidence?: number; tags?: string[] } };
  } catch {
    return {};
  }
}

/** 可信源优先级：起点 > 豆瓣 > 百度百科；同源再按置信度 */
const PROVIDER_PRIORITY: Record<string, number> = { qidian: 3, douban: 2, baike: 1 };

function sanitizeTag(value: string): string {
  return stripFootnotes(value).replace(/[\[\]【】]/g, '').replace(/\s+/g, ' ').trim();
}

function sanitizeTags(values: string[]): string[] {
  return [...new Set(values.map(sanitizeTag))]
    .filter(tag => tag.length >= 2 && tag.length <= 20)
    .slice(0, 10);
}

function matchCategory(
  candidates: Array<{ id: string; name: string; slug: string }>,
  raw: string
): { id: string; name: string; slug: string } | null {
  const value = raw.trim();
  if (!value) return null;
  const exact = candidates.find(category => category.name === value);
  if (exact) return exact;
  const partial = candidates.find(category => value.includes(category.name) || category.name.includes(value));
  if (partial) return partial;
  return null;
}

export async function processEnrichJob(
  env: Env,
  bookId: string,
  options: Record<string, unknown> = {}
): Promise<void> {
  const book = await getBookRow(env.DB, bookId);
  if (!book) return;
  // 合并/归档后不再补全，避免任务把书重新发布
  if (book.merged_into || book.status === 'archived') return;

  await updateBookRow(env.DB, book.id, { status: 'enriching', updated_at: Date.now() });
  const settings = await getSettings(env.DB);
  const categories = await listCategories(env.DB, false);
  const categoryNames = categories.map(category => category.name);
  const allowedStyles = parseWritingStyles(settings.writing_styles);
  const locks = rowLocks(book);
  const tagsLocked = locks.includes('tags');
  const coverLocked = locks.includes('cover');
  const categoryLocked = locks.includes('category');
  const sample = await readSample(env, book.id);
  const evidence = parseEvidence(book);

  let title = book.title;
  let authorName = book.author_name || '';
  let description = book.description || '';
  let serialStatus = book.serial_status;
  let writingStyles = book.writing_styles
    ? book.writing_styles.split(',').map(style => style.trim()).filter(Boolean)
    : book.writing_style
      ? [book.writing_style]
      : [];
  let writingStyleSource = book.writing_style_source || (writingStyles.length ? 'ai' : 'none');
  const styleLocked = locks.includes('writing_style');
  let authorFromAi = false;
  let aiEdition = '';
  let confidence = book.confidence;
  let categoryName = book.category_name || '';
  let tags = book.tag_names ? book.tag_names.split('|').filter(Boolean) : [];
  let coverKey = book.cover_key || '';
  let coverSource = book.cover_source || '';
  let bestCoverScore = coverSource === 'epub' ? 0.95 : coverKey ? 0.7 : 0;
  const metadata = (() => {
    try {
      return JSON.parse(book.metadata) as Record<string, unknown>;
    } catch {
      return {};
    }
  })();
  const aiEnabled = (settings.ai_provider || 'hybrid') !== 'off';

  // 1. 文件名 AI 兜底：规则置信度低或缺作者时才调用
  if (aiEnabled && (book.confidence < 0.8 || !authorName)) {
    const ai = await parseFilenameWithAi(env, {
      bookId: book.id,
      filename: book.raw_filename || book.title,
      sample,
      categories: categoryNames
    });
    if (ai) {
      if (!locks.includes('title') && ai.result.title && ai.result.confidence >= Math.max(0.7, book.confidence)) {
        title = ai.result.title;
      }
      if (!locks.includes('author') && ai.result.author && (!authorName || ai.result.confidence >= 0.85)) {
        authorName = ai.result.author;
        authorFromAi = true;
      }
      if (!tags.length) tags = sanitizeTags(ai.result.tags);
      if (ai.result.edition) aiEdition = ai.result.edition;
      if (serialStatus === 'unknown' && ai.result.serialStatus !== 'unknown') serialStatus = ai.result.serialStatus;
      if (ai.result.category) categoryName = ai.result.category;
      confidence = Math.max(confidence, ai.result.confidence);
      await recordEnrichment(env.DB, {
        bookId: book.id,
        stage: 'ai_filename',
        provider: ai.provider,
        model: ai.model,
        result: { ...ai.result },
        confidence: ai.result.confidence,
        tokensIn: ai.tokensIn,
        tokensOut: ai.tokensOut,
        status: 'ok'
      });
    }
  }

  // 2. 元数据抓取
  const providerRuns: ProviderRun[] = await runMetadataProviders(
    env,
    { title, author: authorName },
    parseProviderSetting(settings.metadata_providers)
  );
  for (const run of providerRuns) {
    await recordEnrichment(env.DB, {
      bookId: book.id,
      stage: 'metadata',
      provider: run.provider,
      result: run.result ? { ...run.result } : {},
      confidence: run.result?.confidence ?? null,
      status: run.error ? 'error' : 'ok',
      error: run.error
    });
  }

  const results = providerRuns
    .map(run => run.result)
    .filter((result): result is NonNullable<typeof result> => Boolean(result))
    .sort(
      (a, b) =>
        (PROVIDER_PRIORITY[b.provider] ?? 0) - (PROVIDER_PRIORITY[a.provider] ?? 0) || b.confidence - a.confidence
    );

  const best = results[0] || null;
  const providerAuthor = best?.author || results.find(result => result.author)?.author || '';
  if (best) {
    // 可信源内容优先于旧 AI 结果，人工锁定字段除外
    if (!locks.includes('description') && best.description && best.description.length >= 40) {
      description = best.description;
    }
    // 可信书站作者优先于 AI 猜测，尤其是只有书名、没有作者的场景
    if (!locks.includes('author') && providerAuthor && (!authorName || authorFromAi)) {
      authorName = providerAuthor;
      authorFromAi = false;
    }
    if (!locks.includes('serial_status') && serialStatus === 'unknown' && best.category) {
      if (/完结/.test(best.category)) serialStatus = 'completed';
      else if (/连载/.test(best.category)) serialStatus = 'ongoing';
    }
    if (best.publisher) metadata.publisher = best.publisher;
    if (best.year) metadata.year = best.year;
    if (best.rating !== null) metadata.rating = best.rating;
    if (best.detailUrl) metadata.sourceUrl = best.detailUrl;
    if (!categoryLocked) {
      const matched = matchCategory(categories, best.category);
      // 忽略抓取源的「其他」占位分类，避免覆盖已有/百科分类
      if (matched && matched.slug !== 'qita') categoryName = matched.name;
    }
    // 可信源标签排在 AI 标签之前，避免被旧 AI 标签挤掉
    const tagsFromProvider = tagsLocked ? tags : sanitizeTags([...best.tags, ...tags]);
    tags = tagsFromProvider;
    confidence = Math.max(confidence, best.confidence * 0.9 + 0.05);
  }

  // 可信源标签优先：起点/豆瓣/百科返回的标签里有明确文风词时直接采用
  if (!styleLocked) {
    const trustedStyles = mapStylesFromTags(results.flatMap(result => result.tags), allowedStyles);
    if (trustedStyles.length) {
      writingStyles = trustedStyles;
      writingStyleSource = 'metadata';
    }
  }

  // 3. 封面候选下载（跳过已抓过的来源 URL，最多 3 个源）
  const existingCovers = await listCoverCandidates(env.DB, book.id);
  const knownCoverUrls = new Set(
    existingCovers.map(candidate => candidate.source_url).filter((url): url is string => Boolean(url))
  );
  const coverSources = results
    .filter(result => result.coverUrl && !knownCoverUrls.has(result.coverUrl))
    .slice(0, 3);
  const downloads = await Promise.all(
    coverSources.map(async result => ({
      result,
      key: await downloadCoverToR2(env, book.id, result.coverUrl, result.provider)
    }))
  );
  for (const download of downloads) {
    if (!download.key) continue;
    await createCoverCandidate(env.DB, {
      bookId: book.id,
      source: download.result.provider,
      sourceUrl: download.result.coverUrl,
      coverKey: download.key,
      score: download.result.confidence
    });
    if (!coverLocked && download.result.confidence > bestCoverScore) {
      bestCoverScore = download.result.confidence;
      coverKey = download.key;
      coverSource = download.result.provider;
    }
  }

  // 4. AI 分类/简介/文风补齐
  if (aiEnabled && (!description || tags.length < 2 || !categoryName || (!styleLocked && writingStyles.length === 0))) {
    const ai = await classifyBookWithAi(env, {
      bookId: book.id,
      title,
      author: authorName,
      description,
      sample,
      categories: categoryNames
    });
    if (ai) {
      if (!locks.includes('description') && (!description || ai.result.synopsis.length > description.length)) {
        description = ai.result.synopsis || description;
      }
      if (!locks.includes('category') && (!categoryName || categoryName === '其他')) {
        if (ai.result.category) categoryName = ai.result.category;
      }
      if (!tagsLocked) tags = sanitizeTags([...tags, ...ai.result.tags]);
      if (
        !styleLocked &&
        writingStyles.length === 0 &&
        ai.result.writingStyles.length > 0 &&
        ai.result.writingStyleConfidence >= 0.7
      ) {
        writingStyles = ai.result.writingStyles;
        writingStyleSource = 'ai';
      }
      if (serialStatus === 'unknown' && ai.result.serialStatus !== 'unknown') serialStatus = ai.result.serialStatus;
      confidence = Math.min(0.99, Math.max(confidence, ai.result.confidence * 0.9 + 0.05));
      await recordEnrichment(env.DB, {
        bookId: book.id,
        stage: 'ai_classify',
        provider: ai.provider,
        model: ai.model,
        result: { ...ai.result },
        confidence: ai.result.confidence,
        tokensIn: ai.tokensIn,
        tokensOut: ai.tokensOut,
        status: 'ok'
      });
    }
  }

  // 5. 兜底封面：保证每本书都有封面（人工锁定封面时不覆盖）
  if (!coverKey && !coverLocked) {
    coverKey = await uploadGeneratedCover(env, book.id, title, authorName);
    coverSource = 'generated';
    await createCoverCandidate(env.DB, {
      bookId: book.id,
      source: 'generated',
      sourceUrl: null,
      coverKey,
      score: 0.1
    });
  }

  // 6. 分类兜底与作者落库
  const edition = detectEdition(book.raw_filename, title) || aiEdition;
  if (edition) metadata.edition = edition;
  let category = categoryLocked && book.category_id
    ? categories.find(item => item.id === book.category_id) || null
    : matchCategory(categories, categoryName);
  if (!category) category = categories.find(item => item.slug === 'qita') || null;
  let authorId = book.author_id;
  if (authorName) {
    const author = await ensureAuthor(env.DB, authorName);
    if (author) authorId = author.id;
  }

  // 7. 置信度与状态
  if (authorId) confidence += 0.03;
  if (description.length >= 60) confidence += 0.06;
  if (writingStyles.length) confidence += 0.02;
  if (coverKey) confidence += 0.03;
  if (best) confidence += 0.04;
  confidence = Math.min(0.99, Number(confidence.toFixed(3)));

  const threshold = settingNumber(settings, 'auto_publish_threshold', 0.85);
  const forceReview = options.forceReview === true;
  // 批次发布/归档可能在 enrich 执行途中发生，重新读一次状态，避免把已发布的书打回待审、或把已归档的书重新上架
  const freshStatus = (await getBookRow(env.DB, book.id))?.status ?? book.status;
  if (freshStatus === 'archived') return;
  const alreadyPublished = freshStatus === 'published';
  const alreadyHidden = freshStatus === 'hidden';
  let status = book.status;
  let autoPublished = book.auto_published === 1;
  if (!forceReview) {
    if (alreadyPublished) {
      status = 'published';
    } else if (alreadyHidden) {
      status = 'hidden';
    } else if (title && confidence >= threshold && book.chapter_count > 0) {
      status = 'published';
      autoPublished = true;
    } else {
      status = 'pending_review';
    }
  } else {
    status = 'pending_review';
  }

  const updates: Record<string, unknown> = {
    title,
    normalized_title: normalizeTitleKey(title) || title,
    author_id: authorId,
    description: description || null,
    category_id: category?.id || null,
    serial_status: serialStatus,
    writing_style: writingStyles[0] || null,
    writing_styles: writingStyles.length ? writingStyles.join(',') : null,
    writing_style_source: writingStyles.length ? writingStyleSource : 'none',
    confidence,
    cover_key: coverKey,
    cover_source: coverSource,
    metadata: { ...metadata },
    status,
    auto_published: autoPublished ? 1 : 0,
    updated_at: Date.now()
  };
  if (status === 'published') updates.published_at = book.published_at || Date.now();

  await updateBookRow(env.DB, book.id, updates);
  if (!tagsLocked) {
    tags = sanitizeTags(tags);
    await setBookTagsByName(env.DB, book.id, tags);
  }

  // 分类确定后把原文从 inbox/originals 移到 library/{分类}/{bookId}
  let organizedKey: string | null = null;
  try {
    organizedKey = await organizeBookStorage(
      env,
      {
        id: book.id,
        file_key: book.file_key,
        title,
        author_name: authorName || null,
        raw_filename: book.raw_filename
      },
      category,
      edition
    );
  } catch (error) {
    console.warn(
      '[inkseek] storage organize failed',
      book.id,
      error instanceof Error ? error.message : error
    );
  }

  const aliases = [
    ...(evidence.parsed?.aliases || []),
    ...(best && normalizeTitleKey(best.title) !== normalizeTitleKey(title) ? [best.title] : []),
    ...(book.title !== title ? [book.title] : [])
  ].filter(Boolean);
  if (aliases.length) await setBookAliases(env.DB, book.id, aliases);

  await indexBook(env, book.id);

  const importItem = await getImportByBookId(env.DB, book.id);
  if (importItem) {
    await updateImportItem(env.DB, importItem.id, {
      status: status === 'published' ? 'completed' : 'review',
      error: null
    });
  }

  await recordEnrichment(env.DB, {
    bookId: book.id,
    stage: 'finalize',
    provider: 'local',
    result: {
      status,
      confidence,
      category: category?.name || null,
      tags,
      writingStyles,
      writingStyleSource,
      coverSource,
      organizedKey,
      providers: providerRuns.map(run => ({ provider: run.provider, ok: Boolean(run.result), error: run.error }))
    },
    confidence,
    status: 'ok'
  });
}
