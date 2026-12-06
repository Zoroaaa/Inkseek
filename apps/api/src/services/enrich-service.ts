import type { Env } from '../types';
import type { BookRow } from '../repositories/books';
import { getBookRow, rowLocks, updateBookRow, setBookAliases } from '../repositories/books';
import { ensureAuthor } from '../repositories/authors';
import { getImportByBookId, updateImportItem } from '../repositories/imports';
import { recordEnrichment } from '../repositories/enrichment';
import { createCoverCandidate, isBaikeLogoCover, listCoverCandidates } from '../repositories/covers';
import { getSettings, settingNumber } from '../repositories/settings';
import { listCategories, setBookTagsByName } from '../repositories/taxonomy';
import { chunkKey, readManifest } from '../pipelines/derived';
import { classifyBookWithAi, identifyProtagonistWithAi, parseFilenameWithAi } from '../providers/ai';
import { runMetadataProviders, parseProviderSetting, type ProviderRun } from '../providers/metadata';
import { downloadCoverToR2, uploadGeneratedCover } from '../providers/covers';
import { sampleText, stripFootnotes } from '../lib/text';
import { detectEdition } from '../lib/edition';
import {
  normalizeTitleKey,
  collapseCjkSpaces,
  normalizeTagsToVocabulary,
  parseTagVocabulary,
  isSuspiciousTitle,
  buildTitleSearchVariants,
  UNCATEGORIZED_CATEGORY_SLUG
} from '@inkseek/shared';
import { indexBook } from './index-service';
import { organizeBookStorage } from './storage-organize-service';

async function readSample(env: Env, bookId: string, headChars = 2500, tailChars = 0): Promise<string> {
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
    return sampleText(content, headChars, tailChars);
  } catch {
    return '';
  }
}

/** 读取正文开头用于识别作者/主角，字符数由设置项控制。 */
async function readOpening(env: Env, bookId: string, chars: number): Promise<string> {
  try {
    const manifest = await readManifest(env, bookId);
    if (!manifest || !manifest.chapters.length) return '';
    const first = manifest.chapters[0]!;
    const object = await env.MEDIA_PRIVATE.get(chunkKey(bookId, first.chunk));
    if (!object) return '';
    const chunk = (await object.json()) as { chapters: Array<{ index: number; content: string }> };
    const content = chunk.chapters[0]?.content || '';
    return content.replace(/\r\n?/g, '\n').trim().slice(0, chars);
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

function sanitizeTag(value: string): string {
  return stripFootnotes(value).replace(/[\[\]【】]/g, '').replace(/\s+/g, ' ').trim();
}

function sanitizeTags(values: string[]): string[] {
  return [...new Set(values.map(sanitizeTag))]
    .filter(tag => tag.length >= 1 && tag.length <= 20)
    .slice(0, 10);
}

/** 可信源题材词到固定分类的别名映射，按 17 个一级分类归类。 */
const CATEGORY_ALIASES: Record<string, string[]> = {
  玄幻: ['玄幻', '东方玄幻', '异世大陆', '王朝争霸', '升级流', '无敌流'],
  奇幻: ['奇幻', '西方奇幻', '魔法', '剑与魔法', '克苏鲁', '蒸汽朋克'],
  武侠: ['武侠', '传统武侠', '江湖'],
  仙侠: ['仙侠', '修真', '修仙', '洪荒', '古典仙侠', '幻想修仙'],
  都市: ['都市', '异能', '娱乐', '职场', '商战'],
  言情: ['言情', '爱情', '甜宠', '虐恋', '宫斗', '宅斗', '纯爱', '耽美', '百合'],
  青春: ['青春', '校园', '成长'],
  现实: ['现实', '社会', '纪实'],
  军事: ['军事', '战争', '军旅', '谍战'],
  历史: ['历史', '架空历史', '王朝'],
  游戏: ['游戏', '电子竞技', '游戏异界', '网游', '电竞'],
  体育: ['体育', '运动', '竞技'],
  科幻: ['科幻', '星际', '末世', '未来', '赛博朋克', '太空'],
  诸天无限: ['诸天', '无限流', '位面', '快穿'],
  悬疑灵异: ['悬疑', '推理', '灵异', '恐怖', '惊悚', '探案', '盗墓', '鬼怪'],
  轻小说: ['轻小说', '同人', '二次元'],
  短篇: ['短篇', '故事集', '短篇集'],
  其他: ['其他', '综合', '杂谈']
};

function matchCategory(
  candidates: Array<{ id: string; name: string; slug: string }>,
  raw: string
): { id: string; name: string; slug: string } | null {
  const value = raw.trim();
  if (!value) return null;
  const exact = candidates.find(category => category.name === value);
  if (exact) return exact;

  // 可信源常见「东方玄幻、悬疑脑洞、已完结」这类组合词：按词序优先匹配。
  const tokens = value
    .split(/[\/、,，·・|]/)
    .map(item => item.trim())
    .filter(Boolean);
  for (const token of tokens) {
    const tokenExact = candidates.find(category => category.name === token);
    if (tokenExact) return tokenExact;
  }
  for (const token of tokens) {
    for (const category of candidates) {
      const aliases = CATEGORY_ALIASES[category.name];
      if (aliases?.some(alias => token.includes(alias))) return category;
    }
  }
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
  const categoryNames = categories.map(category => category.name).filter(name => name !== '未分类');
  const tagVocabulary = parseTagVocabulary(settings.ai_tag_vocabulary);
  const locks = rowLocks(book);
  const tagsLocked = locks.includes('tags');
  const coverLocked = locks.includes('cover');
  const categoryLocked = locks.includes('category');
  const sample = await readSample(env, book.id);
  const evidence = parseEvidence(book);

  let title = book.title;
  // 书名疑似含缩写/注记时，只允许可信源校验后回填规范书名，不直接采用 AI 猜测
  const suspiciousTitle = isSuspiciousTitle(book.title);
  let aiSearchTitles: string[] = [];
  let aiSearchTitleConfidence = 0;
  let authorName = book.author_name || '';
  let description = book.description || '';
  let serialStatus = book.serial_status;
  let firstPublishedAt = book.first_published_at;
  let completedAt = book.completed_at;
  let authorFromAi = false;
  let aiEdition = '';
  let confidence = book.confidence;
  let categoryName = book.category_name || '';
  let tags = book.tag_names ? book.tag_names.split('|').filter(Boolean) : [];
  let coverKey = book.cover_key || '';
  let coverSource = book.cover_source || '';
  // 只有确实抓到百科站点 logo 的封面才作废；百科来源的真实书籍封面保留
  if (coverSource === 'baike' && !coverLocked && (await isBaikeLogoCover(env.DB, book.id, coverKey))) {
    coverKey = '';
    coverSource = '';
  }
  // 占位封面只作为兜底：真实封面下载成功时必须能覆盖它。
  const generatedCoverKey =
    coverSource === 'generated' || /\/generated\.svg$/i.test(coverKey) ? coverKey : '';
  let bestCoverScore = coverSource === 'epub' ? 0.95 : generatedCoverKey ? 0 : coverKey ? 0.7 : 0;
  const metadata = (() => {
    try {
      return JSON.parse(book.metadata) as Record<string, unknown>;
    } catch {
      return {};
    }
  })();
  const aiEnabled = (settings.ai_provider || 'hybrid') !== 'off';
  let protagonist = typeof metadata.protagonist === 'string' ? metadata.protagonist : '';

  // 1. 文件名 AI 兜底：规则置信度低、缺作者或书名疑似异常时才调用
  if (aiEnabled && (book.confidence < 0.8 || !authorName || suspiciousTitle)) {
    const ai = await parseFilenameWithAi(env, {
      bookId: book.id,
      filename: book.raw_filename || book.title,
      author: book.author_name || authorName,
      sample,
      categories: categoryNames
    });
    if (ai) {
      if (ai.result.searchTitles.length) {
        aiSearchTitles = ai.result.searchTitles;
        aiSearchTitleConfidence = ai.result.searchTitleConfidence;
      }
      if (
        !locks.includes('title') &&
        ai.result.title &&
        ai.result.confidence >= Math.max(0.7, book.confidence) &&
        !suspiciousTitle
      ) {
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

  // 1.5 文件名识别没有作者时，从正文开头识别主角名，供百科校验使用
  // 先规范书名/作者中的中日韩空格，避免「轮 回 乐 园」搜不到百科；锁定字段保持原值
  const queryTitle = collapseCjkSpaces(title);
  const queryAuthor = collapseCjkSpaces(authorName);
  if (!locks.includes('title')) title = queryTitle;
  if (!locks.includes('author')) authorName = queryAuthor;
  if (aiEnabled && !authorName && !locks.includes('author')) {
    const openingChars = Math.min(8000, Math.max(200, Math.round(settingNumber(settings, 'ai_opening_chars', 5000))));
    const opening = await readOpening(env, book.id, openingChars);
    if (opening) {
      const identified = await identifyProtagonistWithAi(env, { bookId: book.id, title: queryTitle, opening });
      if (identified) {
        if (identified.result.protagonist) protagonist = identified.result.protagonist;
        await recordEnrichment(env.DB, {
          bookId: book.id,
          stage: 'ai_opening',
          provider: identified.provider,
          model: identified.model,
          result: { ...identified.result },
          confidence: identified.result.confidence,
          tokensIn: identified.tokensIn,
          tokensOut: identified.tokensOut,
          status: 'ok'
        });
      }
    }
  }
  if (protagonist) metadata.protagonist = protagonist;

  // 2. 元数据抓取：先尝试规范后的书名变体，再回退原书名
  const titleVariants = [
    ...new Set([
      ...buildTitleSearchVariants(queryTitle),
      ...aiSearchTitles.map(item => collapseCjkSpaces(item))
    ])
  ]
    .filter(variant => variant && variant !== queryTitle && !isSuspiciousTitle(variant))
    .slice(0, 6);
  const enabledProviders = parseProviderSetting(settings.metadata_providers);
  const providerRuns: ProviderRun[] = await runMetadataProviders(
    env,
    { title: queryTitle, author: queryAuthor, protagonist: protagonist || undefined, titleVariants },
    enabledProviders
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
        ? run.error === 'no_match'
          ? '未找到匹配词条'
          : run.error === 'author_mismatch'
            ? '百科作者与书籍作者不一致'
            : run.error === 'author_unverified'
              ? '百科作者无法校验（缺作者或主角名未命中）'
              : run.error
        : undefined
    });
  }

  // 上次元数据来自百科、但本次确认词条作者与书籍作者矛盾：清掉不可信内容。
  // 无法校验（author_unverified）时不做清空，保留原数据并交给「问题数据」页人工核对。
  const previousSourceUrl = typeof metadata.sourceUrl === 'string' ? metadata.sourceUrl : '';
  const baikeConflict = providerRuns.some(run => run.provider === 'baike' && run.error === 'author_mismatch');
  const baikeSourced = previousSourceUrl.includes('baike.baidu.com') || book.cover_source === 'baike';
  if (baikeConflict && baikeSourced) {
    if (!locks.includes('description')) description = '';
    if (!categoryLocked) categoryName = '';
    if (!tagsLocked) tags = [];
    if (!locks.includes('serial_status')) serialStatus = 'unknown';
    delete metadata.sourceUrl;
    delete metadata.publisher;
    delete metadata.year;
    delete metadata.rating;
  }

  const results = providerRuns
    .map(run => run.result)
    .filter((result): result is NonNullable<typeof result> => Boolean(result));

  // 百科成功但没提供封面时，允许只向起点补抓封面，不覆盖百科元数据
  let coverFallback: ProviderRun['result'] = null;
  const needsCoverFallback =
    !coverLocked &&
    (!coverKey || Boolean(generatedCoverKey)) &&
    !results.some(result => result.coverUrl) &&
    enabledProviders.includes('qidian') &&
    !providerRuns.some(run => run.provider === 'qidian');
  if (needsCoverFallback) {
    try {
      const fallbackRuns = await runMetadataProviders(
        env,
        { title: queryTitle, author: queryAuthor, protagonist: protagonist || undefined, titleVariants },
        ['qidian']
      );
      coverFallback = fallbackRuns.find(run => run.result?.coverUrl)?.result || null;
      if (coverFallback?.coverUrl) {
        await recordEnrichment(env.DB, {
          bookId: book.id,
          stage: 'cover_fallback',
          provider: 'qidian',
          result: { coverUrl: coverFallback.coverUrl, title: coverFallback.title },
          confidence: coverFallback.confidence,
          status: 'ok'
        });
      }
    } catch (error) {
      // 封面补抓失败不影响主流程，最终仍会用兜底封面
      console.warn('[inkseek] cover fallback failed', error instanceof Error ? error.message : error);
    }
  }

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
      if (matched) categoryName = matched.name;
    }
    // 可信源标签直接覆盖旧标签；AI 标签不再与可信源标签合并
    if (!tagsLocked && best.tags.length) {
      tags = normalizeTagsToVocabulary(sanitizeTags(best.tags), tagVocabulary);
    }
    if (!locks.includes('first_published_at') && best.firstPublishedAt) firstPublishedAt = best.firstPublishedAt;
    if (!locks.includes('completed_at') && best.completedAt) completedAt = best.completedAt;
    confidence = Math.max(confidence, best.confidence * 0.9 + 0.05);
  }

  // 书名疑似含缩写/注记且可信源校验通过时，用可信源书名回填；原书名会保留为别名
  let sourceTitleAdopted = false;
  if (
    best &&
    suspiciousTitle &&
    !locks.includes('title') &&
    best.title.trim().length >= 2 &&
    best.title.trim().length <= 120 &&
    !isSuspiciousTitle(best.title) &&
    best.confidence >= 0.6 &&
    normalizeTitleKey(best.title) !== normalizeTitleKey(queryTitle)
  ) {
    title = collapseCjkSpaces(best.title.trim());
    sourceTitleAdopted = true;
    await recordEnrichment(env.DB, {
      bookId: book.id,
      stage: 'title_normalize',
      provider: best.provider,
      result: { from: queryTitle, to: title },
      status: 'ok'
    });
  }

  // 可信源完全没查到、但 AI 对规范书名的把握很高时，允许直接采用 AI 推断
  if (!sourceTitleAdopted && suspiciousTitle && !locks.includes('title') && aiSearchTitleConfidence >= 0.9) {
    // searchTitleConfidence 只对第一个候选负责，不跳过第一个去采用后面的候选
    const inferredTitle = aiSearchTitles[0] ? collapseCjkSpaces(aiSearchTitles[0]) : '';
    if (
      inferredTitle &&
      inferredTitle.length >= 2 &&
      inferredTitle.length <= 120 &&
      !isSuspiciousTitle(inferredTitle) &&
      normalizeTitleKey(inferredTitle) !== normalizeTitleKey(queryTitle)
    ) {
      title = inferredTitle;
      await recordEnrichment(env.DB, {
        bookId: book.id,
        stage: 'title_ai_inferred',
        provider: 'ai',
        result: { from: queryTitle, to: title, confidence: aiSearchTitleConfidence },
        confidence: aiSearchTitleConfidence,
        status: 'ok'
      });
    }
  }

  // 3. 封面候选下载（跳过已抓过的来源 URL，最多 3 个源）
  if (book.cover_source === 'baike' && !coverLocked) {
    await env.DB.prepare(
      "DELETE FROM cover_candidates WHERE book_id = ? AND source = 'baike' AND source_url LIKE '%cms/static/baike.png%'"
    )
      .bind(book.id)
      .run();
  }
  const existingCovers = await listCoverCandidates(env.DB, book.id);
  const knownCoverUrls = new Set(
    existingCovers.map(candidate => candidate.source_url).filter((url): url is string => Boolean(url))
  );
  const coverResults = coverFallback ? [...results, coverFallback] : results;
  const coverSources = coverResults
    .filter(result => result.coverUrl && !knownCoverUrls.has(result.coverUrl))
    .slice(0, 3);
  const downloads = await Promise.all(
    coverSources.map(async result => ({
      result,
      key: await downloadCoverToR2(env, book.id, result.coverUrl, result.provider)
    }))
  );
  for (const download of downloads) {
    await recordEnrichment(env.DB, {
      bookId: book.id,
      stage: 'cover',
      provider: download.result.provider,
      result: { sourceUrl: download.result.coverUrl, coverKey: download.key },
      status: download.key ? 'ok' : 'error',
      error: download.key ? undefined : '封面下载失败或图片格式不支持'
    });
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

  // 4. AI 分类/简介/标签补齐（标签只会从配置清单中选择）
  if (aiEnabled && (!description || tags.length < 2 || !categoryName)) {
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
      if (!locks.includes('category') && !categoryName && ai.result.category) {
        categoryName = ai.result.category;
      }
      // 可信源标签已覆盖时不再混入 AI 标签
      if (!tagsLocked && !tags.length) tags = ai.result.tags;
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
  const finalAuthor = locks.includes('author') ? authorName : collapseCjkSpaces(authorName);
  let category = categoryLocked && book.category_id
    ? categories.find(item => item.id === book.category_id) || null
    : matchCategory(categories, categoryName) ||
      categories.find(item => item.slug === UNCATEGORIZED_CATEGORY_SLUG) ||
      null;
  let authorId = book.author_id;
  if (finalAuthor) {
    const author = await ensureAuthor(env.DB, finalAuthor);
    if (author) authorId = author.id;
  }

  // 7. 置信度与状态
  if (authorId) confidence += 0.03;
  if (description.length >= 60) confidence += 0.06;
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

  const finalTitle = locks.includes('title') ? title : collapseCjkSpaces(title);
  const updates: Record<string, unknown> = {
    title: finalTitle,
    normalized_title: normalizeTitleKey(finalTitle) || finalTitle,
    author_id: authorId,
    description: description || null,
    category_id: category?.id || null,
    serial_status: serialStatus,
    first_published_at: firstPublishedAt,
    completed_at: completedAt,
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
    tags = normalizeTagsToVocabulary(sanitizeTags(tags), tagVocabulary);
    await setBookTagsByName(env.DB, book.id, tags, tagVocabulary);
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
        author_name: finalAuthor || null,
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
      coverSource,
      organizedKey,
      providers: providerRuns.map(run => ({ provider: run.provider, ok: Boolean(run.result), error: run.error }))
    },
    confidence,
    status: 'ok'
  });
}

