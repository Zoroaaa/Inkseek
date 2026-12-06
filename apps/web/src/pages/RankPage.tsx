import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Flame, Sparkles } from 'lucide-react';
import type { BookSummary } from '@inkseek/shared';
import { formatNumber } from '@inkseek/shared';
import { api } from '../lib/api';
import { ErrorState, LoadingBlock } from '../components/ui/State';
import { cn } from '../lib/cn';

const FALLBACK = '/fallback-cover.svg';

export function RankPage() {
  const [params, setParams] = useSearchParams();
  const type = params.get('type') === 'new' ? 'new' : 'hot';

  function changeType(next: 'hot' | 'new') {
    const nextParams = new URLSearchParams(params);
    nextParams.set('type', next);
    setParams(nextParams, { replace: true });
  }

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['rank', type],
    queryFn: () => api<BookSummary[]>(`/api/rank?type=${type}`)
  });

  return (
    <div className="container-page py-12">
      <p className="eyebrow mb-3">Ranking</p>
      <h1 className="display text-4xl font-bold text-ink-900">书架榜单</h1>
      <p className="mt-2 text-sm text-ink-300">看看大家都在读什么，或者最近新上架了什么。</p>

      <div className="mt-6 inline-flex rounded-full border border-ink-900/10 bg-white/50 p-1">
        {[
          { value: 'hot', label: '最多阅读', icon: Flame },
          { value: 'new', label: '最近上架', icon: Sparkles }
        ].map(item => {
          const Icon = item.icon;
          return (
            <button
              key={item.value}
              type="button"
              onClick={() => changeType(item.value as 'hot' | 'new')}
              className={cn(
                'flex items-center gap-2 rounded-full px-4 py-2 text-sm transition',
                type === item.value ? 'bg-ink-900 text-paper' : 'text-ink-500 hover:text-ink-900'
              )}
            >
              <Icon className="h-3.5 w-3.5" /> {item.label}
            </button>
          );
        })}
      </div>

      {isLoading ? <LoadingBlock /> : null}
      {error ? <ErrorState message="榜单加载失败" retry={() => refetch()} /> : null}

      {data ? (
        <div className="mt-8 overflow-hidden rounded-2xl border border-ink-900/10 bg-white/40">
          {data.map((book, index) => (
            <Link
              key={book.id}
              to={`/book/${book.id}`}
              className="group flex items-center gap-4 border-b border-ink-900/[0.06] px-4 py-3 transition last:border-b-0 hover:bg-white/60 sm:px-6"
            >
              <span
                className={cn(
                  'display w-8 shrink-0 text-center text-xl font-bold',
                  index < 3 ? 'text-vermilion' : 'text-ink-300'
                )}
              >
                {String(index + 1).padStart(2, '0')}
              </span>
              <img
                src={book.coverUrl || FALLBACK}
                alt={book.title}
                loading="lazy"
                className="h-16 w-12 shrink-0 rounded-md border border-ink-900/10 object-cover"
                onError={event => {
                  const target = event.currentTarget;
                  if (!target.src.endsWith(FALLBACK)) target.src = FALLBACK;
                }}
              />
              <div className="min-w-0 flex-1">
                <p className="display line-clamp-1 text-base font-bold text-ink-900 group-hover:text-vermilion">{book.title}</p>
                <p className="mt-1 text-xs text-ink-300">
                  {book.authorName || '佚名'} · {formatNumber(book.wordCount)}字 · {book.chapterCount}章
                </p>
              </div>
              <div className="hidden text-right text-xs text-ink-300 sm:block">
                <p className="font-medium text-ink-700">{formatNumber(book.views)}</p>
                <p>次阅读</p>
              </div>
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
