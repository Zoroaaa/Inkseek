import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowDownUp,
  ArrowLeft,
  BookOpen,
  CalendarDays,
  Download,
  Heart,
  ListTree,
  Search
} from 'lucide-react';
import type { AuthorDetail, BookDetail, CategoryItem, ChapterListPayload, SearchResult } from '@inkseek/shared';
import { formatDate, formatNumber, formatWordCount } from '@inkseek/shared';
import { api } from '../lib/api';
import { useAuthStatus } from '../hooks/useAuth';
import { pushShelfEntryIfAuthenticated } from '../lib/bookshelf';
import { useReaderStore } from '../stores/reader';
import { BookGrid } from '../components/books/BookGrid';
import { toast } from '../stores/toast';
import { cn } from '../lib/cn';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Pagination } from '../components/ui/Pagination';
import { ErrorState, LoadingBlock } from '../components/ui/State';

const FALLBACK = '/fallback-cover.svg';
const CHAPTER_PAGE_SIZE = 100;

export function BookPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const auth = useAuthStatus();
  const isAuthenticated = Boolean(auth.data?.authenticated);
  const progress = useReaderStore(state => state.progress[id]);
  const shelfEntry = useReaderStore(state => state.shelf[id]);
  const toggleFavorite = useReaderStore(state => state.toggleFavorite);
  const [chapterReverse, setChapterReverse] = useState(false);
  const [chapterFilter, setChapterFilter] = useState('');
  const [chapterKeyword, setChapterKeyword] = useState('');
  const [chapterPage, setChapterPage] = useState(1);
  const catalogRef = useRef<HTMLElement>(null);

  function goBack() {
    const idx = Number((window.history.state as { idx?: number } | null)?.idx ?? 0);
    if (idx > 0) {
      navigate(-1);
      return;
    }
    try {
      if (document.referrer) {
        const referrer = new URL(document.referrer);
        if (referrer.origin === window.location.origin) {
          navigate(`${referrer.pathname}${referrer.search}`);
          return;
        }
      }
    } catch {
      // 非法 referrer 时回退到搜索页
    }
    navigate('/search');
  }

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['book', id],
    queryFn: () => api<BookDetail>(`/api/books/${id}`),
    enabled: Boolean(id)
  });

  const chaptersQuery = useQuery({
    queryKey: ['book-chapters', id, chapterPage, chapterKeyword],
    queryFn: () =>
      api<ChapterListPayload>(
        `/api/books/${id}/chapters?page=${chapterPage}&pageSize=${CHAPTER_PAGE_SIZE}${
          chapterKeyword ? `&q=${encodeURIComponent(chapterKeyword)}` : ''
        }`
      ),
    enabled: Boolean(id),
    placeholderData: keepPreviousData
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setChapterKeyword(chapterFilter.trim());
      setChapterPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [chapterFilter]);

  useEffect(() => {
    setChapterPage(1);
    setChapterFilter('');
    setChapterKeyword('');
  }, [id]);

  const chapters = useMemo(() => {
    const list = chaptersQuery.data?.chapters || [];
    return chapterReverse ? [...list].reverse() : list;
  }, [chaptersQuery.data?.chapters, chapterReverse]);

  const authorBooksQuery = useQuery({
    queryKey: ['author', data?.authorId],
    queryFn: () => api<AuthorDetail>(`/api/authors/${data!.authorId}`),
    enabled: Boolean(data?.authorId),
    staleTime: 300_000
  });

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: () => api<CategoryItem[]>('/api/categories'),
    staleTime: 300_000
  });

  const relatedCategorySlug = useMemo(() => {
    if (!data?.categoryId || !categoriesQuery.data) return '';
    return categoriesQuery.data.find(item => item.id === data.categoryId)?.slug || '';
  }, [categoriesQuery.data, data?.categoryId]);

  const categoryBooksQuery = useQuery({
    queryKey: ['related-books', relatedCategorySlug],
    queryFn: () =>
      api<SearchResult>(`/api/search?category=${encodeURIComponent(relatedCategorySlug)}&pageSize=6&sort=popular`),
    enabled: Boolean(relatedCategorySlug),
    staleTime: 300_000
  });

  const relatedBooks = useMemo(() => {
    if (!data) return [];
    const fromAuthor = authorBooksQuery.data?.books.filter(book => book.id !== data.id) || [];
    if (fromAuthor.length) return fromAuthor.slice(0, 6);
    return (categoryBooksQuery.data?.items || []).filter(book => book.id !== data.id).slice(0, 6);
  }, [authorBooksQuery.data?.books, categoryBooksQuery.data?.items, data]);

  if (isLoading) return <div className="container-page py-16"><LoadingBlock label="正在翻开这本书" /></div>;
  if (error || !data)
    return (
      <div className="container-page py-16">
        <ErrorState message={(error as Error)?.message || '书籍不存在'} retry={() => refetch()} />
      </div>
    );

  const startChapter = progress !== undefined && progress < data.chapterCount ? progress : 0;
  const isFavorite = Boolean(shelfEntry?.isFavorite);

  function goToChapterPage(next: number) {
    setChapterPage(next);
    catalogRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (
    <div className="container-page py-10">
      <button
        type="button"
        onClick={goBack}
        className="mb-8 inline-flex items-center gap-2 text-xs text-ink-300 hover:text-ink-900"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> 返回
      </button>

      <div className="grid gap-10 lg:grid-cols-[280px_1fr]">
        <div>
          <div className="relative mx-auto w-[240px] overflow-hidden rounded-r-3xl rounded-l-lg border border-ink-900/10 bg-paper-2 shadow-lift lg:mx-0 lg:w-full">
            <span className="absolute inset-y-0 left-0 z-10 w-2 bg-gradient-to-b from-ink-900/25 via-ink-900/5 to-ink-900/25" />
            <img
              src={data.coverUrl || FALLBACK}
              alt={`${data.title}封面`}
              width={240}
              height={320}
              decoding="async"
              className="aspect-[3/4] w-full object-cover"
              onError={event => {
                const target = event.currentTarget;
                if (!target.src.endsWith(FALLBACK)) target.src = FALLBACK;
              }}
            />
          </div>

          <div className="mx-auto mt-6 w-[240px] space-y-2 lg:mx-0 lg:w-full">
            {data.chapterCount ? (
              <Button
                className="w-full"
                onClick={() => navigate(`/read/${data.id}/${startChapter}`)}
              >
                <BookOpen className="h-4 w-4" />
                {progress !== undefined ? '继续阅读' : '开始阅读'}
              </Button>
            ) : (
              <Button className="w-full" disabled>
                暂无可读章节
              </Button>
            )}
            <Button
              variant="ghost"
              className={cn(
                'w-full',
                isFavorite && 'border-vermilion/30 bg-vermilion/10 text-vermilion'
              )}
              onClick={() => {
                const updated = toggleFavorite({
                  bookId: data.id,
                  title: data.title,
                  authorName: data.authorName,
                  coverUrl: data.coverUrl,
                  chapterCount: data.chapterCount
                });
                pushShelfEntryIfAuthenticated(updated, isAuthenticated);
                toast.success(updated.isFavorite ? '已加入书架' : '已移出书架');
              }}
            >
              <Heart className={cn('h-4 w-4', isFavorite && 'fill-current')} />
              {isFavorite ? '已在书架' : '加入书架'}
            </Button>
            {data.downloadEnabled ? (
              <a href={`/api/books/${data.id}/download`} className="btn-ghost w-full">
                <Download className="h-4 w-4" />
                下载原文件（{data.fileFormat.toUpperCase()}）
              </a>
            ) : null}
          </div>

          <div className="card mt-6 p-5 text-xs text-ink-500">
            <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-ink-300">书籍信息</p>
            <dl className="space-y-2.5">
              {[
                { icon: ListTree, label: '章节', value: `${data.chapterCount} 章` },
                { icon: BookOpen, label: '字数', value: formatWordCount(data.wordCount) },
                { icon: CalendarDays, label: '首发', value: formatDate(data.firstPublishedAt) },
                { icon: CalendarDays, label: '完结', value: formatDate(data.completedAt) }
              ].map(item => {
                const Icon = item.icon;
                return (
                  <div key={item.label} className="flex items-center justify-between gap-3">
                    <dt className="flex items-center gap-1.5 text-ink-300">
                      <Icon className="h-3 w-3" /> {item.label}
                    </dt>
                    <dd className="text-right font-medium text-ink-700">{item.value}</dd>
                  </div>
                );
              })}
            </dl>
          </div>
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {data.categoryName ? <Badge className="badge-accent">{data.categoryName}</Badge> : null}
            {data.serialStatus !== 'unknown' ? (
              <Badge className={data.serialStatus === 'completed' ? 'badge-jade' : ''}>
                {data.serialStatus === 'completed' ? '已完结' : '连载中'}
              </Badge>
            ) : null}
            {data.tags.slice(0, 6).map(tag => (
              <Link key={tag} to={`/search?q=${encodeURIComponent(tag)}`} className="badge hover:border-ink-900/30">
                {tag}
              </Link>
            ))}
          </div>

          <h1 className="display mt-4 text-4xl font-bold leading-tight tracking-tight text-ink-900 sm:text-5xl">
            {data.title}
          </h1>
          {data.subtitle ? <p className="mt-2 text-sm text-ink-300">{data.subtitle}</p> : null}
          <p className="mt-3 text-sm text-ink-500">
            {data.authorId ? (
              <Link to={`/author/${data.authorId}`} className="link-underline font-medium text-ink-900">
                {data.authorName || '佚名'}
              </Link>
            ) : (
              data.authorName || '佚名'
            )}
            <span className="mx-2 text-ink-300">·</span>
            {formatNumber(data.views)} 次阅读
          </p>

          <div className="mt-7 rounded-2xl border border-ink-900/10 bg-white/45 p-5 sm:p-6">
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-ink-300">内容简介</p>
            <p className="whitespace-pre-wrap text-sm leading-7 text-ink-700">
              {data.description || '这本书还没有简介。可以在后台上传或让 AI 重新生成。'}
            </p>
          </div>

          <section ref={catalogRef} className="mt-10 scroll-mt-24">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="display text-2xl font-bold text-ink-900">章节目录</h2>
              <div className="flex items-center gap-2">
                <div className="flex h-9 items-center gap-2 rounded-full border border-ink-900/10 bg-white/60 px-3">
                  <Search className="h-3.5 w-3.5 text-ink-300" />
                  <input
                    value={chapterFilter}
                    onChange={event => setChapterFilter(event.target.value)}
                    placeholder="搜索章节"
                    className="w-28 bg-transparent text-xs outline-none placeholder:text-ink-300 sm:w-40"
                  />
                </div>
                <span className="text-xs text-ink-300">
                  {chapterKeyword ? `匹配 ${chaptersQuery.data?.total ?? 0} 章` : `共 ${data.chapterCount} 章`}
                </span>
                <button
                  type="button"
                  onClick={() => setChapterReverse(value => !value)}
                  className="inline-flex items-center gap-1 rounded-full border border-ink-900/10 bg-white/60 px-2.5 py-1 text-xs text-ink-500 hover:border-ink-900/25 hover:text-ink-900"
                >
                  <ArrowDownUp className="h-3 w-3" />
                  {chapterReverse ? '倒序' : '正序'}
                </button>
              </div>
            </div>

            {chaptersQuery.isLoading ? (
              <LoadingBlock label="正在载入目录" />
            ) : chapters.length ? (
              <>
                <div className="grid grid-cols-1 gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
                  {chapters.map(chapter => (
                    <Link
                      key={chapter.index}
                      to={`/read/${data.id}/${chapter.index}`}
                      className="group flex items-center justify-between gap-3 border-b border-ink-900/[0.06] py-2.5 text-sm text-ink-700 transition hover:text-vermilion"
                    >
                      <span className="line-clamp-1">{chapter.title}</span>
                      <span className="shrink-0 text-[10px] text-ink-300">{chapter.chars}字</span>
                    </Link>
                  ))}
                </div>
                <Pagination
                  className="mt-6"
                  page={chapterPage}
                  pageSize={CHAPTER_PAGE_SIZE}
                  total={chaptersQuery.data?.total ?? 0}
                  onChange={goToChapterPage}
                  showEdges
                  showJump
                />
              </>
            ) : (
              <p className="rounded-xl border border-dashed border-ink-900/15 px-4 py-8 text-center text-sm text-ink-300">
                {chapterKeyword ? '没有找到匹配的章节。' : '章节还未解析完成。'}
              </p>
            )}
          </section>

          {relatedBooks.length ? (
            <section className="mt-12">
              <h2 className="display mb-4 text-2xl font-bold text-ink-900">
                {data.authorId && authorBooksQuery.data?.books.some(book => book.id !== data.id)
                  ? '同作者作品'
                  : '同类热门'}
              </h2>
              <BookGrid books={relatedBooks} className="lg:grid-cols-4" />
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
