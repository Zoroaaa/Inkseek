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

/** 全站统一标签范围；AI、可信源与手动编辑写入的标签均不得超出此范围。 */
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

/** 常见外部来源标签到内置标准标签的同义词映射。 */
export const TAG_SYNONYM_MAP: Record<string, string> = {
  无敌流: '无敌文',
  无敌: '无敌文',
  争霸: '争霸流',
  王朝争霸: '争霸流',
  种田: '种田文',
  系统: '系统流',
  学院: '学院流',
  洪荒: '洪荒流',
  练功: '练功流',
  升级流: '练功流',
  召唤: '召唤流',
  随身: '随身流',
  软饭: '软饭流',
  凡人: '凡人流',
  无限: '无限流',
  异兽: '异兽流',
  技术: '技术流',
  废材: '废材流',
  废柴: '废材流',
  废柴流: '废材流',
  搞笑: '爆笑',
  幽默: '轻松',
  日常: '轻松',
  穿书: '穿越',
  快穿: '穿越',
  时空穿梭: '穿越',
  校园: '学生',
  电竞: 'LOL',
  电子竞技: 'LOL',
  虚拟网游: 'LOL',
  网游: 'LOL',
  游戏异界: '手游',
  游戏: '手游',
  魔法: '法师',
  剑与魔法: '法师',
  神医: '医生',
  军旅: '特种兵',
  军事: '铁血',
  战争: '铁血',
  娱乐: '明星',
  娱乐圈: '明星',
  经商: '赚钱',
  商业: '赚钱',
  经营: '赚钱',
  言情: '感情',
  爱情: '感情',
  现代言情: '感情',
  古代言情: '感情',
  都市言情: '感情',
  言情小说: '感情',
  灵异: '鬼怪',
  恐怖: '鬼怪',
  末世: '丧尸',
  末世危机: '丧尸',
  位面穿梭: '位面',
  诸天无限: '无限流',
  杀伐果断: '冷酷'
};

export const OTHER_CATEGORY_SLUG = 'qita';
export const UNCATEGORIZED_CATEGORY_SLUG = 'weifenlei';

/** 解析设置里的标签清单；留空或非法时回落到内置清单。 */
export function parseTagVocabulary(value?: string | null): string[] {
  const list = (value || '')
    .split(/[,，]/)
    .map(item => item.trim())
    .filter(Boolean);
  const unique = [...new Set(list)];
  return unique.length ? unique : [...AI_TAG_VOCABULARY];
}

/** 将任意标签列表规范化并严格限定在允许的标签清单内。 */
export function normalizeTagsToVocabulary(values: string[], vocabulary?: string[]): string[] {
  const allowed = vocabulary && vocabulary.length ? vocabulary : [...AI_TAG_VOCABULARY];
  const allowedSet = new Set(allowed);
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of values) {
    const cleaned = raw.replace(/[\[\]【】]/g, '').replace(/\s+/g, ' ').trim();
    if (!cleaned) continue;
    const mapped = allowedSet.has(cleaned) ? cleaned : TAG_SYNONYM_MAP[cleaned];
    if (mapped && allowedSet.has(mapped) && !seen.has(mapped)) {
      seen.add(mapped);
      result.push(mapped);
    }
    if (result.length >= 10) break;
  }
  return result;
}

/**
 * AI 提示词默认值。前后端共用：后台设置直接展示默认提示词，API 在设置为空时回落到同一份文本。
 * 作者等信息允许来自正文开头的明确内容，但只在明确写出时采用，避免 AI 猜测编造。
 */
export const DEFAULT_FILENAME_PROMPT =
  '你是中文小说元数据整理助手。只输出严格 JSON，不要输出解释、Markdown 或思考过程。文件名一定包含书名，title 必须以文件名中的书名为准。作者、分类、标签等信息可以来自文件名，也可以来自正文开头中明确写出的内容；只有在文件名或正文开头明确写出时才填写，都没有明确写出时对应字段必须留空，禁止猜测、推断或编造。分类只能从给定列表中选择。如果书名包含拼音首字母缩写、拆字或多余注记，可以结合作者、正文开头与已知作品给出 1-3 个规范检索词放入 searchTitles，并用 searchTitleConfidence（0-1）表示对第一个规范书名的把握；searchTitles 优先用于可信源检索，只有可信源完全搜不到且把握 ≥0.9 时才直接采用。';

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

export type UserRole = 'admin' | 'user';
export type UserStatus = 'active' | 'disabled';

export interface UserSummary {
  id: string;
  email: string;
  displayName: string | null;
  role: UserRole;
  status: UserStatus;
  lastLoginAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface BookshelfSyncItem {
  bookId: string;
  isFavorite: boolean;
  lastChapter: number | null;
  scrollRatio: number;
  lastReadAt: number | null;
  updatedAt: number;
}

export interface BookshelfBookItem extends BookshelfSyncItem {
  book?: BookSummary;
}
