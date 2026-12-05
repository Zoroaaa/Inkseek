/**
 * 前后端共享的领域类型。字段变更等于契约变更，必须同时检查 API 与前端。
 */

export type BookStatus =
  | 'imported'
  | 'parsing'
  | 'parsed'
  | 'enriching'
  | 'pending_review'
  | 'published'
  | 'hidden'
  | 'archived'
  | 'failed';

export type SerialStatus = 'completed' | 'ongoing' | 'unknown';

/**
 * 文风选项，参考起点中文网标签体系中偏「风格/基调」的标签整理。
 * AI 只能从这里选择，搜索筛选也使用同一份列表。
 */
export const WRITING_STYLES = [
  '热血',
  '轻松',
  '搞笑',
  '快节奏',
  '日常文',
  '冷静',
  '杀伐果断',
  '脑洞大',
  '思路清奇',
  '腹黑',
  '草根崛起',
  '爽文',
  '群像',
  '吐槽',
  '治愈',
  '智商在线',
  '其他'
] as const;
export type WritingStyle = (typeof WRITING_STYLES)[number];

/** 解析设置里的文风清单；留空或非法时回落到内置起点口径清单。 */
export function parseWritingStyles(value?: string | null): string[] {
  const list = (value || '')
    .split(/[,，]/)
    .map(item => item.trim())
    .filter(Boolean);
  const unique = [...new Set(list)];
  return unique.length ? unique : [...WRITING_STYLES];
}

export type FileFormat = 'txt' | 'epub' | 'other';

export interface BookSummary {
  id: string;
  slug: string;
  title: string;
  subtitle: string | null;
  authorId: string | null;
  authorName: string | null;
  description: string | null;
  coverUrl: string;
  wordCount: number;
  chapterCount: number;
  serialStatus: SerialStatus;
  writingStyle: string | null;
  writingStyles: string[];
  writingStyleSource?: string | null;
  categoryId: string | null;
  categoryName: string | null;
  rating: number | null;
  views: number;
  downloads: number;
  status: BookStatus;
  confidence: number;
  tags: string[];
  publishedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface ChapterSummary {
  index: number;
  title: string;
  chars: number;
}

export interface BookDetail extends BookSummary {
  fileFormat: FileFormat;
  fileSize: number;
  rawFilename: string | null;
  sourceType: string | null;
  sourcePath: string | null;
  storedFilename?: string | null;
  metadata: Record<string, unknown>;
  downloadEnabled: boolean;
  chapters: ChapterSummary[];
  coverCandidates?: CoverCandidate[];
  enrichment?: EnrichmentSummary[];
}

export interface CoverCandidate {
  id: string;
  source: string;
  sourceUrl: string | null;
  coverUrl: string;
  score: number;
  selected: boolean;
  createdAt: number;
}

export interface EnrichmentSummary {
  id: string;
  stage: string;
  provider: string | null;
  model: string | null;
  confidence: number | null;
  status: string;
  error: string | null;
  createdAt: number;
}

export interface SearchResult {
  items: BookSummary[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  keyword: string;
  took: number;
}

export interface HomePayload {
  stats: { books: number; authors: number; chapters: number; words: number };
  categories: CategoryItem[];
  latest: BookSummary[];
  popular: BookSummary[];
  random: BookSummary[];
  announcement: string;
}

export interface CategoryItem {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  parentId: string | null;
  bookCount: number;
}

export interface TagItem {
  id: string;
  name: string;
  slug: string;
  bookCount: number;
}

export interface AuthorDetail {
  id: string;
  name: string;
  bio: string | null;
  aliases: string[];
  bookCount: number;
  books: BookSummary[];
}

export interface SiteSettingsPublic {
  siteName: string;
  siteDescription: string;
  downloadEnabled: boolean;
  announcement: string;
}

export interface DashboardPayload {
  counts: Record<string, number>;
  totals: { books: number; authors: number; chapters: number; words: number; imports: number };
  recentImports: ImportSummary[];
  pendingReview: BookSummary[];
  failedJobs: JobSummary[];
  storage: { originalsBytes: number; coversBytes: number };
}

export interface ImportSummary {
  id: string;
  bookId: string | null;
  filename: string;
  sourceType: string;
  status: string;
  error: string | null;
  createdAt: number;
}

export interface JobSummary {
  id: string;
  type: string;
  status: string;
  attempts: number;
  lastError: string | null;
  createdAt: number;
  finishedAt: number | null;
}

/** Atlas NovelItem 兼容字段：外部 Open API 返回，保持字段名稳定。 */
export interface OpenNovelItem {
  id: string;
  title: string;
  author: string;
  description: string;
  publisher: string;
  cover: string;
  language: string;
  format: string;
  size: string;
  year: string;
  category: string;
  writingStyle?: string;
  writingStyles?: string[];
  source: string;
  detailUrl: string;
  siteUrl: string;
  downloadUrl?: string;
}
