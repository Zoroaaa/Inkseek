import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '../../lib/cn';

export function Pagination({
  page,
  pageSize,
  total,
  onChange,
  className
}: {
  page: number;
  pageSize: number;
  total: number;
  onChange: (page: number) => void;
  className?: string;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  const windowStart = Math.max(1, Math.min(page - 2, pages - 4));
  const windowEnd = Math.min(pages, windowStart + 4);
  const items: number[] = [];
  for (let i = windowStart; i <= windowEnd; i += 1) items.push(i);

  return (
    <nav className={cn('flex items-center justify-center gap-1.5', className)} aria-label="分页">
      <button
        type="button"
        className="btn-icon disabled:opacity-40"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
        aria-label="上一页"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      {windowStart > 1 ? <span className="px-1 text-xs text-ink-300">…</span> : null}
      {items.map(item => (
        <button
          key={item}
          type="button"
          onClick={() => onChange(item)}
          className={cn(
            'h-9 min-w-9 rounded-full px-2 text-sm transition',
            item === page
              ? 'bg-ink-900 font-semibold text-paper'
              : 'text-ink-500 hover:bg-ink-900/5 hover:text-ink-900'
          )}
        >
          {item}
        </button>
      ))}
      {windowEnd < pages ? <span className="px-1 text-xs text-ink-300">…</span> : null}
      <button
        type="button"
        className="btn-icon disabled:opacity-40"
        disabled={page >= pages}
        onClick={() => onChange(page + 1)}
        aria-label="下一页"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </nav>
  );
}
