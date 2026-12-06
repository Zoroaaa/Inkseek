import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Heart,
  List,
  Minus,
  Plus
} from 'lucide-react';
import type { BookDetail, ChapterListPayload } from '@inkseek/shared';
import { api } from '../lib/api';
import { useAuthStatus } from '../hooks/useAuth';
import { pushShelfEntryIfAuthenticated } from '../lib/bookshelf';
import { useReaderStore, type ReaderFont, type ReaderTheme, type ReaderWidth } from '../stores/reader';
import { Drawer } from '../components/ui/Drawer';
import { Pagination } from '../components/ui/Pagination';
import { ErrorState, LoadingBlock } from '../components/ui/State';
import { toast } from '../stores/toast';
import { cn } from '../lib/cn';

interface ChapterPayload {
  title: string;
  content: string;
  prev: number | null;
  next: number | null;
}

const TOC_PAGE_SIZE = 100;

const WIDTH_CLASS: Record<ReaderWidth, string> = {
  narrow: 'max-w-[32em]',
  medium: 'max-w-[38em]',
  wide: 'max-w-[48em]'
};

export function ReaderPage() {
  const { id = '', chapter = '0' } = useParams();
  const index = Number(chapter);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const auth = useAuthStatus();
  const isAuthenticated = Boolean(auth.data?.authenticated);

  const [tocOpen, setTocOpen] = useState(false);
  const [tocReverse, setTocReverse] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [tocQuery, setTocQuery] = useState('');
  const [tocKeyword, setTocKeyword] = useState('');
  const [tocPage, setTocPage] = useState(1);

  const fontSize = useReaderStore(state => state.fontSize);
  const lineHeight = useReaderStore(state => state.lineHeight);
  const theme = useReaderStore(state => state.theme);
  const fontFamily = useReaderStore(state => state.fontFamily);
  const contentWidth = useReaderStore(state => state.contentWidth);
  const shelfEntry = useReaderStore(state => state.shelf[id]);

  const setFontSize = useReaderStore(state => state.setFontSize);
  const setLineHeight = useReaderStore(state => state.setLineHeight);
  const setTheme = useReaderStore(state => state.setTheme);
  const setFontFamily = useReaderStore(state => state.setFontFamily);
  const setContentWidth = useReaderStore(state => state.setContentWidth);
  const saveReadingState = useReaderStore(state => state.saveReadingState);
  const toggleFavorite = useReaderStore(state => state.toggleFavorite);

  const restoredKeyRef = useRef<string>('');

  const bookQuery = useQuery({
    queryKey: ['book', id],
    queryFn: () => api<BookDetail>(`/api/books/${id}`),
    enabled: Boolean(id)
  });

  const chapterQuery = useQuery({
    queryKey: ['chapter', id, index],
    queryFn: () => api<ChapterPayload>(`/api/books/${id}/chapters/${index}`),
    enabled: Boolean(id) && Number.isInteger(index) && index >= 0
  });

  const tocChaptersQuery = useQuery({
    queryKey: ['book-chapters', id, tocPage, tocKeyword],
    queryFn: () =>
      api<ChapterListPayload>(
        `/api/books/${id}/chapters?page=${tocPage}&pageSize=${TOC_PAGE_SIZE}${
          tocKeyword ? `&q=${encodeURIComponent(tocKeyword)}` : ''
        }`
      ),
    enabled: Boolean(id) && tocOpen,
    placeholderData: keepPreviousData
  });

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setTocKeyword(tocQuery.trim());
      setTocPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [tocQuery]);

  // 预加载下一章，翻章零等待
  useEffect(() => {
    const nextIndex = chapterQuery.data?.next;
    if (!id || nextIndex === null || nextIndex === undefined) return;
    queryClient.prefetchQuery({
      queryKey: ['chapter', id, nextIndex],
      queryFn: () => api<ChapterPayload>(`/api/books/${id}/chapters/${nextIndex}`),
      staleTime: 300_000
    });
  }, [id, chapterQuery.data?.next, queryClient]);

  // 载入章节后恢复阅读位置（若是同一章）或回到顶部，并保存阅读历史
  useEffect(() => {
    const book = bookQuery.data;
    const ch = chapterQuery.data;
    if (!book || !ch || !Number.isInteger(index) || index < 0) return;

    const currentKey = `${id}:${index}`;
    const existing = useReaderStore.getState().shelf[id];
    const shouldRestore =
      restoredKeyRef.current !== currentKey &&
      existing?.lastChapter === index &&
      (existing.scrollRatio ?? 0) > 0.02;

    if (restoredKeyRef.current !== currentKey) {
      restoredKeyRef.current = currentKey;
      if (shouldRestore) {
        window.requestAnimationFrame(() => {
          const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
          const targetY = Math.round(maxScroll * (existing?.scrollRatio ?? 0));
          window.scrollTo({ top: targetY });
          setScrollProgress(existing?.scrollRatio ?? 0);
        });
      } else {
        window.scrollTo({ top: 0 });
        setScrollProgress(0);
      }
    }

    const entry = saveReadingState({
      bookId: book.id,
      title: book.title,
      authorName: book.authorName,
      coverUrl: book.coverUrl,
      chapterCount: book.chapterCount,
      chapter: index,
      chapterTitle: ch.title
    });
    pushShelfEntryIfAuthenticated(entry, isAuthenticated);
  }, [id, index, bookQuery.data, chapterQuery.data, isAuthenticated, saveReadingState]);

  // 节流记录章节内滚动进度
  useEffect(() => {
    const book = bookQuery.data;
    const ch = chapterQuery.data;
    if (!book || !ch || !Number.isInteger(index) || index < 0) return;

    let timer: number | undefined;
    function onScroll() {
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const ratio = Math.min(1, Math.max(0, window.scrollY / maxScroll));
      setScrollProgress(ratio);
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const entry = saveReadingState({
          bookId: book!.id,
          title: book!.title,
          authorName: book!.authorName,
          coverUrl: book!.coverUrl,
          chapterCount: book!.chapterCount,
          chapter: index,
          chapterTitle: ch!.title,
          scrollRatio: ratio
        });
        pushShelfEntryIfAuthenticated(entry, isAuthenticated);
      }, 600);
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (timer) window.clearTimeout(timer);
    };
  }, [id, index, bookQuery.data, chapterQuery.data, isAuthenticated, saveReadingState]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === 'ArrowLeft' && chapterQuery.data?.prev !== null && chapterQuery.data?.prev !== undefined) {
        navigate(`/read/${id}/${chapterQuery.data.prev}`);
      } else if (event.key === 'ArrowRight' && chapterQuery.data?.next !== null && chapterQuery.data?.next !== undefined) {
        navigate(`/read/${id}/${chapterQuery.data.next}`);
      } else if (event.key === 't' || event.key === 'T') {
        openToc();
      } else if (event.key === 's' || event.key === 'S') {
        setImmersive(false);
        setSettingsOpen(value => !value);
      } else if (event.key === 'm' || event.key === 'M') {
        setSettingsOpen(false);
        setImmersive(value => !value);
      } else if (event.key === 'Escape') {
        setSettingsOpen(false);
        setImmersive(false);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [chapterQuery.data, id, navigate]);

  const paragraphs = useMemo(() => {
    const content = chapterQuery.data?.content || '';
    return content
      .split(/\n+/)
      .map(line => line.trim())
      .filter(Boolean);
  }, [chapterQuery.data?.content]);

  const tocChapters = useMemo(() => {
    const list = tocChaptersQuery.data?.chapters || [];
    return tocReverse ? [...list].reverse() : list;
  }, [tocChaptersQuery.data?.chapters, tocReverse]);

  function openToc() {
    if (!tocKeyword) {
      setTocPage(Number.isInteger(index) && index >= 0 ? Math.floor(index / TOC_PAGE_SIZE) + 1 : 1);
    }
    setTocOpen(true);
  }

  useEffect(() => {
    if (!tocOpen) return;
    const timer = window.setTimeout(() => {
      document.getElementById(`toc-chapter-${index}`)?.scrollIntoView({ block: 'center' });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [tocOpen, index, tocChaptersQuery.data]);

  const themeClass = theme === 'paper' ? '' : `reader-${theme}`;

  if (bookQuery.isLoading || chapterQuery.isLoading) {
    return <LoadingBlock label="正在载入章节" />;
  }
  if (bookQuery.error || chapterQuery.error || !bookQuery.data || !chapterQuery.data) {
    return (
      <div className="container-page py-16">
        <ErrorState
          message={(chapterQuery.error as Error)?.message || '章节不存在或尚未发布'}
          retry={() => chapterQuery.refetch()}
        />
      </div>
    );
  }

  const book = bookQuery.data;
  const data = chapterQuery.data;
  const isFavorite = Boolean(shelfEntry?.isFavorite);
  const chapterTotal = book.chapterCount || 0;

  return (
    <div className={cn('min-h-screen transition-colors', themeClass)}>
      {/* 顶部阅读进度条 */}
      <div className="fixed inset-x-0 top-0 z-50 h-0.5 bg-ink-900/10">
        <div
          className="h-full bg-vermilion transition-[width] duration-150"
          style={{ width: `${Math.round(scrollProgress * 100)}%` }}
        />
      </div>

      {!immersive ? (
        <div className="sticky top-0 z-40 border-b border-ink-900/10 bg-inherit backdrop-blur">
          <div className="container-page flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                className="btn-icon h-8 w-8"
                aria-label="返回"
                onClick={() => {
                  const idx = Number((window.history.state as { idx?: number } | null)?.idx ?? 0);
                  if (idx > 0) navigate(-1);
                  else navigate(`/book/${book.id}`);
                }}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <p className="line-clamp-1 text-xs text-ink-300">
                  {book.title}
                  {chapterTotal ? ` · ${index + 1}/${chapterTotal}` : ''}
                </p>
                <p className="line-clamp-1 text-sm font-semibold">{data.title}</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                className={cn(
                  'btn-ghost btn-sm',
                  isFavorite && 'border-vermilion/30 bg-vermilion/10 text-vermilion'
                )}
                onClick={() => {
                  const updated = toggleFavorite({
                    bookId: book.id,
                    title: book.title,
                    authorName: book.authorName,
                    coverUrl: book.coverUrl,
                    chapterCount: book.chapterCount
                  });
                  pushShelfEntryIfAuthenticated(updated, isAuthenticated);
                  toast.success(updated.isFavorite ? '已加入书架' : '已移出书架');
                }}
                title={isFavorite ? '移出书架' : '加入书架'}
              >
                <Heart className={cn('h-3.5 w-3.5', isFavorite && 'fill-current')} />
                <span className="hidden sm:inline">{isFavorite ? '已在书架' : '加书架'}</span>
              </button>
              <button type="button" className="btn-ghost btn-sm" onClick={openToc}>
                <List className="h-3.5 w-3.5" /> 目录
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setSettingsOpen(value => !value)}
              >
                设置
              </button>
              <button
                type="button"
                className="btn-icon h-8 w-8"
                onClick={() => {
                  setSettingsOpen(false);
                  setImmersive(true);
                }}
                title="沉浸模式（M）"
                aria-label="沉浸模式"
              >
                <EyeOff className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {settingsOpen ? (
            <div className="container-page flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-ink-900/[0.06] py-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="text-ink-300">字号</span>
                <button type="button" className="btn-icon h-7 w-7" onClick={() => setFontSize(fontSize - 1)} aria-label="减小字号">
                  <Minus className="h-3 w-3" />
                </button>
                <span className="w-6 text-center font-medium">{fontSize}</span>
                <button type="button" className="btn-icon h-7 w-7" onClick={() => setFontSize(fontSize + 1)} aria-label="增大字号">
                  <Plus className="h-3 w-3" />
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-ink-300">行距</span>
                {[1.7, 1.95, 2.2].map(value => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setLineHeight(value)}
                    className={cn(
                      'rounded-full px-2.5 py-1',
                      Math.abs(lineHeight - value) < 0.01 ? 'bg-ink-900 text-paper' : 'border border-ink-900/15'
                    )}
                  >
                    {value}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-ink-300">字体</span>
                {(
                  [
                    { value: 'serif', label: '宋体' },
                    { value: 'sans', label: '黑体' }
                  ] as Array<{ value: ReaderFont; label: string }>
                ).map(item => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setFontFamily(item.value)}
                    className={cn(
                      'rounded-full px-2.5 py-1',
                      fontFamily === item.value ? 'bg-ink-900 text-paper' : 'border border-ink-900/15'
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-ink-300">版宽</span>
                {(
                  [
                    { value: 'narrow', label: '窄' },
                    { value: 'medium', label: '适中' },
                    { value: 'wide', label: '宽' }
                  ] as Array<{ value: ReaderWidth; label: string }>
                ).map(item => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setContentWidth(item.value)}
                    className={cn(
                      'rounded-full px-2.5 py-1',
                      contentWidth === item.value ? 'bg-ink-900 text-paper' : 'border border-ink-900/15'
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-ink-300">背景</span>
                {(
                  [
                    { value: 'paper', label: '纸色' },
                    { value: 'light', label: '明亮' },
                    { value: 'sepia', label: '护眼' },
                    { value: 'dark', label: '夜间' }
                  ] as Array<{ value: ReaderTheme; label: string }>
                ).map(item => (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setTheme(item.value)}
                    className={cn(
                      'rounded-full px-2.5 py-1',
                      theme === item.value ? 'bg-ink-900 text-paper' : 'border border-ink-900/15'
                    )}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <span className="ml-auto hidden text-[10px] text-ink-300 lg:inline">
                ← → 翻章 · T 目录 · S 设置 · M 沉浸
              </span>
            </div>
          ) : null}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setImmersive(false)}
          className="fixed right-4 top-4 z-40 rounded-full border border-ink-900/15 bg-paper/80 px-3 py-1.5 text-xs text-ink-700 shadow-paper backdrop-blur transition hover:bg-paper"
        >
          退出沉浸
        </button>
      )}

      <article className="container-page py-10" onDoubleClick={() => setImmersive(value => !value)}>
        <div className={cn('mx-auto transition-[max-width]', WIDTH_CLASS[contentWidth])}>
          <h1 className="display text-2xl font-bold sm:text-3xl">{data.title}</h1>
          <div
            className={cn('reader-content mt-8', fontFamily === 'sans' ? 'font-sans' : 'font-serif')}
            style={{ ['--reader-size' as string]: `${fontSize}px`, ['--reader-line' as string]: lineHeight }}
          >
            {paragraphs.length ? (
              paragraphs.map((paragraph, idx) => <p key={idx}>{paragraph}</p>)
            ) : (
              <p className="text-sm text-ink-300">本章内容为空。</p>
            )}
          </div>

          <div className="mt-12 flex items-center justify-between gap-3 border-t border-ink-900/10 pt-6">
            {data.prev !== null ? (
              <button type="button" className="btn-ghost" onClick={() => navigate(`/read/${book.id}/${data.prev}`)}>
                <ArrowLeft className="h-4 w-4" /> 上一章
              </button>
            ) : (
              <span />
            )}
            <button type="button" className="btn-ghost btn-sm" onClick={openToc}>
              <BookOpen className="h-3.5 w-3.5" /> 目录
            </button>
            {data.next !== null ? (
              <button type="button" className="btn-ink" onClick={() => navigate(`/read/${book.id}/${data.next}`)}>
                下一章 <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <span />
            )}
          </div>
        </div>
      </article>

      <Drawer
        open={tocOpen}
        onOpenChange={setTocOpen}
        title={book.title}
        description="目录"
        contentClassName={themeClass}
      >
        <div className="border-b border-ink-900/10 px-4 py-3">
          <input
            value={tocQuery}
            onChange={event => setTocQuery(event.target.value)}
            placeholder="搜索章节标题"
            className="input input-sm w-full"
            aria-label="搜索章节标题"
          />
          <div className="mt-2 flex items-center justify-between text-[10px] text-ink-300">
            <span>
              {tocKeyword
                ? `匹配 ${tocChaptersQuery.data?.total ?? 0} 章`
                : `共 ${tocChaptersQuery.data?.chapterCount ?? book.chapterCount} 章`}
            </span>
            <button
              type="button"
              onClick={() => setTocReverse(value => !value)}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-ink-500 hover:bg-ink-900/5"
            >
              <ArrowDownUp className="h-3 w-3" />
              {tocReverse ? '当前倒序' : '当前正序'}
            </button>
          </div>
        </div>
        <div className="scrollbar-thin flex-1 overflow-y-auto px-3 py-2">
          {tocChaptersQuery.isLoading ? (
            <p className="py-8 text-center text-xs text-ink-300">正在载入目录…</p>
          ) : null}
          {tocChapters.map(ch => (
            <button
              key={ch.index}
              id={`toc-chapter-${ch.index}`}
              type="button"
              onClick={() => {
                setTocOpen(false);
                navigate(`/read/${book.id}/${ch.index}`);
              }}
              className={cn(
                'flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm transition',
                ch.index === index ? 'bg-ink-900 text-paper' : 'hover:bg-ink-900/5'
              )}
            >
              <span className="line-clamp-1">{ch.title}</span>
              <ChevronRight className="h-3 w-3 shrink-0 opacity-50" />
            </button>
          ))}
          {!tocChaptersQuery.isLoading && !tocChapters.length ? (
            <p className="py-8 text-center text-xs text-ink-300">
              {tocKeyword ? '没有匹配的章节' : '章节还未解析完成'}
            </p>
          ) : null}
        </div>
        {tocChaptersQuery.data && tocChaptersQuery.data.total > TOC_PAGE_SIZE ? (
          <div className="border-t border-ink-900/10 px-3 py-3">
            <Pagination
              page={tocPage}
              pageSize={TOC_PAGE_SIZE}
              total={tocChaptersQuery.data.total}
              onChange={setTocPage}
              showEdges
              showJump
              windowSize={3}
            />
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
