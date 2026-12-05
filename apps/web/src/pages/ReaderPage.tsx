import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  List,
  Minus,
  Plus,
  X
} from 'lucide-react';
import type { BookDetail } from '@inkseek/shared';
import { api } from '../lib/api';
import { useReaderStore } from '../stores/reader';
import { ErrorState, LoadingBlock } from '../components/ui/State';
import { cn } from '../lib/cn';

interface ChapterPayload {
  title: string;
  content: string;
  prev: number | null;
  next: number | null;
}

export function ReaderPage() {
  const { id = '', chapter = '0' } = useParams();
  const index = Number(chapter);
  const navigate = useNavigate();
  const [tocOpen, setTocOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tocQuery, setTocQuery] = useState('');
  const fontSize = useReaderStore(state => state.fontSize);
  const lineHeight = useReaderStore(state => state.lineHeight);
  const theme = useReaderStore(state => state.theme);
  const setFontSize = useReaderStore(state => state.setFontSize);
  const setLineHeight = useReaderStore(state => state.setLineHeight);
  const setTheme = useReaderStore(state => state.setTheme);
  const saveProgress = useReaderStore(state => state.saveProgress);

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

  useEffect(() => {
    if (Number.isInteger(index) && index >= 0) saveProgress(id, index);
    window.scrollTo({ top: 0 });
  }, [id, index, saveProgress]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === 'ArrowLeft' && chapterQuery.data?.prev !== null && chapterQuery.data?.prev !== undefined) {
        navigate(`/read/${id}/${chapterQuery.data.prev}`);
      }
      if (event.key === 'ArrowRight' && chapterQuery.data?.next !== null && chapterQuery.data?.next !== undefined) {
        navigate(`/read/${id}/${chapterQuery.data.next}`);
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

  // 大书目录不做全量渲染：无搜索时只显示当前章附近 200 章，有搜索时最多显示 300 条匹配
  const tocChapters = useMemo(() => {
    const all = bookQuery.data?.chapters || [];
    const keyword = tocQuery.trim();
    if (keyword) return all.filter(chapter => chapter.title.includes(keyword)).slice(0, 300);
    if (all.length <= 400) return all;
    return all.slice(Math.max(0, index - 100), Math.min(all.length, index + 100));
  }, [bookQuery.data?.chapters, tocQuery, index]);

  useEffect(() => {
    if (!tocOpen) return;
    const timer = window.setTimeout(() => {
      document.getElementById(`toc-chapter-${index}`)?.scrollIntoView({ block: 'center' });
    }, 30);
    return () => window.clearTimeout(timer);
  }, [tocOpen, index]);

  const themeClass =
    theme === 'dark' ? 'reader-dark' : theme === 'light' ? 'bg-[#fcfbf8] text-ink-900' : 'bg-transparent text-ink-900';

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

  return (
    <div className={cn('min-h-screen transition-colors', themeClass)}>
      <div className="border-b border-ink-900/10 bg-inherit backdrop-blur">
        <div className="container-page flex flex-wrap items-center justify-between gap-3 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Link to={`/book/${book.id}`} className="btn-icon h-8 w-8" aria-label="返回书籍">
              <ChevronLeft className="h-4 w-4" />
            </Link>
            <div className="min-w-0">
              <p className="line-clamp-1 text-xs text-ink-300">{book.title}</p>
              <p className="line-clamp-1 text-sm font-semibold">{data.title}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-ghost btn-sm" onClick={() => setTocOpen(true)}>
              <List className="h-3.5 w-3.5" /> 目录
            </button>
            <button type="button" className="btn-ghost btn-sm" onClick={() => setSettingsOpen(value => !value)}>
              阅读设置
            </button>
          </div>
        </div>

        {settingsOpen ? (
          <div className="container-page flex flex-wrap items-center gap-4 border-t border-ink-900/[0.06] py-3 text-xs">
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
            <div className="flex items-center gap-2">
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
            <div className="flex items-center gap-2">
              <span className="text-ink-300">背景</span>
              {[
                { value: 'paper', label: '纸色' },
                { value: 'light', label: '明亮' },
                { value: 'dark', label: '夜间' }
              ].map(item => (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setTheme(item.value as 'paper' | 'light' | 'dark')}
                  className={cn(
                    'rounded-full px-2.5 py-1',
                    theme === item.value ? 'bg-ink-900 text-paper' : 'border border-ink-900/15'
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <span className="ml-auto hidden text-[10px] text-ink-300 sm:inline">← → 可翻章</span>
          </div>
        ) : null}
      </div>

      <article className="container-page py-10">
        <div className="mx-auto max-w-3xl">
          <h1 className="display text-2xl font-bold sm:text-3xl">{data.title}</h1>
          <div
            className="reader-content mt-8"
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
            <button type="button" className="btn-ghost btn-sm" onClick={() => setTocOpen(true)}>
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

      {tocOpen ? (
        <div className="fixed inset-0 z-50">
          <button
            type="button"
            className="absolute inset-0 bg-ink-950/45 backdrop-blur-[2px]"
            onClick={() => setTocOpen(false)}
            aria-label="关闭目录"
          />
          <aside className="absolute inset-y-0 right-0 flex w-[86vw] max-w-sm flex-col border-l border-ink-900/10 bg-paper text-ink-900 shadow-lift">
            <div className="flex items-center justify-between border-b border-ink-900/10 px-5 py-4">
              <div>
                <p className="text-[10px] uppercase tracking-[0.2em] text-ink-300">Contents</p>
                <p className="display mt-0.5 text-lg font-bold">{book.title}</p>
              </div>
              <button type="button" className="btn-icon h-8 w-8" onClick={() => setTocOpen(false)} aria-label="关闭">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="border-b border-ink-900/10 px-4 py-3">
              <input
                value={tocQuery}
                onChange={event => setTocQuery(event.target.value)}
                placeholder="搜索章节标题"
                className="input input-sm w-full"
                aria-label="搜索章节标题"
              />
              <p className="mt-2 text-[10px] text-ink-300">
                {tocQuery.trim()
                  ? `匹配 ${tocChapters.length} 章${tocChapters.length >= 300 ? '（已截断）' : ''}`
                  : book.chapters.length > 400
                    ? `共 ${book.chapters.length} 章，显示当前章节附近 200 章`
                    : `共 ${book.chapters.length} 章`}
              </p>
            </div>
            <div className="scrollbar-thin flex-1 overflow-y-auto px-3 py-2">
              {tocChapters.map(chapter => (
                <button
                  key={chapter.index}
                  id={`toc-chapter-${chapter.index}`}
                  type="button"
                  onClick={() => {
                    setTocOpen(false);
                    navigate(`/read/${book.id}/${chapter.index}`);
                  }}
                  className={cn(
                    'flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm transition',
                    chapter.index === index ? 'bg-ink-900 text-paper' : 'hover:bg-ink-900/5'
                  )}
                >
                  <span className="line-clamp-1">{chapter.title}</span>
                  <ChevronRight className="h-3 w-3 shrink-0 opacity-50" />
                </button>
              ))}
              {!tocChapters.length ? <p className="py-8 text-center text-xs text-ink-300">没有匹配的章节</p> : null}
            </div>
          </aside>
        </div>
      ) : null}
    </div>
  );
}
