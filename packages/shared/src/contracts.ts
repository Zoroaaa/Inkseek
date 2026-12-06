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

/** AI 生成标签的固定范围；可信源返回的标签不受此限制。 */
export const AI_TAG_VOCABULARY = [
  '豪门', '孤儿', '盗贼', '特工', '黑客', '明星', '特种兵', '杀手', '老师', '学生',
  '胖子', '宠物', '蜀山', '魔王附体', 'LOL', '废材流', '护短', '卡片', '手游', '法师',
  '医生', '感情', '鉴宝', '亡灵', '职场', '吸血鬼', '龙', '西游', '鬼怪', '阵法',
  '魔兽', '勇猛', '玄学', '群穿', '丹药', '练功流', '召唤流', '恶搞', '爆笑', '轻松',
  '冷酷', '腹黑', '阳光', '狡猾', '机智', '猥琐', '嚣张', '淡定', '僵尸', '丧尸',
  '盗墓', '随身流', '软饭流', '无敌文', '异兽流', '系统流', '洪荒流', '学院流', '位面', '铁血',
  '励志', '坚毅', '变身', '强者回归', '赚钱', '争霸流', '种田文', '宅男', '无限流', '技术流',
  '凡人流', '热血', '重生', '穿越'
] as const;

/** 解析设置里的 AI 标签清单；留空或非法时回落到内置清单。 */
export function parseTagVocabulary(value?: string | null): string[] {
  const list = (value || '')
    .split(/[,，]/)
    .map(item => item.trim())
    .filter(Boolean);
  const unique = [...new Set(list)];
  return unique.length ? unique : [...AI_TAG_VOCABULARY];
}

/**
 * AI 提示词默认值。前后端共用：后台设置直接展示默认提示词，API 在设置为空时回落到同一份文本。
 * 作者等信息允许来自正文开头的明确内容，但只在明确写出时采用，避免 AI 猜测编造。
 */
export const DEFAULT_FILENAME_PROMPT =
  '你是中文小说元数据整理助手。只输出严格 JSON，不要输出解释。文件名一定包含书名，title 必须以文件名中的书名为准。作者、分类、标签等信息可以来自文件名，也可以来自正文开头中明确写出的内容；只有在文件名或正文开头明确写出时才填写，都没有明确写出时对应字段必须留空，禁止猜测、推断或编造。分类只能从给定列表中选择。';

export const DEFAULT_CLASSIFY_PROMPT =
  '你是中文小说编辑。只输出严格 JSON。简介必须基于给出的信息概括，不要编造具体情节、结局或人物关系。标签只能从给定列表中选择。';

export const DEFAULT_OPENING_PROMPT =
  '你是中文小说信息识别助手。只输出严格 JSON，不要输出解释。protagonist 取正文开头中最主要的主角姓名，无法确定留空，不要猜测。';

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
  firstPublishedAt: number | null;
  completedAt: number | null;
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

/** 章节目录分页响应；total 是当前筛选条件下的数量，chapterCount 是全书章节数。 */
export interface ChapterListPayload {
  chapters: ChapterSummary[];
  total: number;
  chapterCount: number;
  page: number;
  pageSize: number;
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
  source: string;
  detailUrl: string;
  siteUrl: string;
  downloadUrl?: string;
}
