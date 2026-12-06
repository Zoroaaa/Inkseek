import { Link } from 'react-router-dom';
import { BookOpen } from 'lucide-react';
import type { BookSummary } from '@inkseek/shared';
import { formatNumber } from '@inkseek/shared';
import { Badge, StatusBadge } from '../ui/Badge';

const FALLBACK = '/fallback-cover.svg';

export function BookCard({ book, showStatus = false }: { book: BookSummary; showStatus?: boolean }) {
  return (
    <Link to={`/book/${book.id}`} className="group block">
      <div className="relative aspect-[3/4] overflow-hidden rounded-r-2xl rounded-l-md border border-ink-900/10 bg-paper-2 shadow-book transition duration-300 group-hover:-translate-y-1.5 group-hover:shadow-lift">
        <span className="absolute inset-y-0 left-0 z-10 w-1.5 bg-gradient-to-b from-ink-900/30 via-ink-900/10 to-ink-900/30" />
        <img
          src={book.coverUrl || FALLBACK}
          alt={`${book.title}封面`}
          width={300}
          height={400}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
          onError={event => {
            const target = event.currentTarget;
            if (!target.src.endsWith(FALLBACK)) target.src = FALLBACK;
          }}
        />
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-ink-950/70 via-ink-950/10 to-transparent p-3 pt-10">
          <div className="flex flex-wrap gap-1.5">
            {book.categoryName ? <span className="badge border-white/20 bg-white/15 text-white">{book.categoryName}</span> : null}
            {book.serialStatus !== 'unknown' ? (
              <span className="badge border-white/20 bg-white/15 text-white">
                {book.serialStatus === 'completed' ? '完结' : '连载'}
              </span>
            ) : null}
          </div>
        </div>
        {showStatus ? (
          <div className="absolute right-2 top-2">
            <StatusBadge status={book.status} />
          </div>
        ) : null}
      </div>
      <h3 className="display mt-3 line-clamp-1 text-[15px] font-bold text-ink-900 transition group-hover:text-vermilion">
        {book.title}
      </h3>
      <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-300">
        <span className="line-clamp-1">{book.authorName || '佚名'}</span>
        <span>·</span>
        <span>{formatNumber(book.wordCount)}字</span>
      </p>
    </Link>
  );
}

export function BookListItem({ book }: { book: BookSummary }) {
  return (
    <Link
      to={`/book/${book.id}`}
      className="group flex gap-4 rounded-2xl border border-transparent p-3 transition hover:border-ink-900/10 hover:bg-white/55"
    >
      <div className="relative h-[112px] w-[84px] shrink-0 overflow-hidden rounded-r-xl rounded-l-sm border border-ink-900/10 bg-paper-2">
        <img
          src={book.coverUrl || FALLBACK}
          alt={`${book.title}封面`}
          width={84}
          height={112}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          onError={event => {
            const target = event.currentTarget;
            if (!target.src.endsWith(FALLBACK)) target.src = FALLBACK;
          }}
        />
      </div>
      <div className="min-w-0 flex-1 py-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="display line-clamp-1 text-base font-bold text-ink-900 group-hover:text-vermilion">{book.title}</h3>
          {book.categoryName ? <Badge>{book.categoryName}</Badge> : null}
          {book.serialStatus === 'completed' ? <Badge className="border-jade/20 bg-jade/10 text-jade">完结</Badge> : null}
        </div>
        <p className="mt-1 text-xs text-ink-500">
          {book.authorName || '佚名'} · {formatNumber(book.wordCount)}字 · {book.chapterCount}章
        </p>
        <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-ink-300">
          {book.description || '暂无简介，进入详情页查看章节。'}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {book.tags.slice(0, 4).map(tag => (
            <span key={tag} className="badge text-[10px]">
              {tag}
            </span>
          ))}
          <span className="ml-auto flex items-center gap-1 text-[10px] text-ink-300">
            <BookOpen className="h-3 w-3" />
            {book.chapterCount} 章
          </span>
        </div>
      </div>
    </Link>
  );
}
