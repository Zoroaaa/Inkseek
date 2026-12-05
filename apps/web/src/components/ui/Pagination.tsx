import { useEffect, useState, type FormEvent } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { cn } from '../../lib/cn';

export function Pagination({
  page,
  pageSize,
  total,
  onChange,
  className,
  showEdges = false,
  showJump = false,
  windowSize = 5
}: {
  page: number;
  pageSize: number;
  total: number;
  onChange: (page: number) => void;
  className?: string;
  /** 是否显示「第一页 / 最后一页」按钮 */
  showEdges?: boolean;
  /** 是否显示页码输入跳转 */
  showJump?: boolean;
  /** 中间页码按钮数量 */
  windowSize?: number;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const [jump, setJump] = useState(String(page));

  useEffect(() => {
    setJump(String(page));
  }, [page]);

  if (pages <= 1) return null;

  const size = Math.min(Math.max(1, windowSize), pages);
  const half = Math.floor(size / 2);
  const windowStart = Math.max(1, Math.min(page - half, pages - size + 1));
  const windowEnd = Math.min(pages, windowStart + size - 1);
  const items: number[] = [];
  for (let i = windowStart; i <= windowEnd; i += 1) items.push(i);

  function submitJump(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = Number.parseInt(jump, 10);
    if (!Number.isFinite(target)) {
      setJump(String(page));
      return;
    }
    const next = Math.min(pages, Math.max(1, target));
    setJump(String(next));
    if (next !== page) onChange(next);
  }

  return (
    <nav className={cn('flex flex-wrap items-center justify-center gap-x-1.5 gap-y-2', className)} aria-label="分页">
      {showEdges ? (
        <button
          type="button"
          className="btn-icon disabled:opacity-40"
          disabled={page <= 1}
          onClick={() => onChange(1)}
          aria-label="第一页"
          title="第一页"
        >
          <ChevronsLeft className="h-4 w-4" />
        </button>
      ) : null}
      <button
        type="button"
        className="btn-icon disabled:opacity-40"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
        aria-label="上一页"
        title="上一页"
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
          aria-label={`第 ${item} 页`}
          aria-current={item === page ? 'page' : undefined}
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
        title="下一页"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
      {showEdges ? (
        <button
          type="button"
          className="btn-icon disabled:opacity-40"
          disabled={page >= pages}
          onClick={() => onChange(pages)}
          aria-label="最后一页"
          title="最后一页"
        >
          <ChevronsRight className="h-4 w-4" />
        </button>
      ) : null}
      {showJump ? (
        <form onSubmit={submitJump} className="flex items-center gap-1.5 pl-1">
          <span className="whitespace-nowrap text-xs text-ink-300">
            第 {page} / {pages} 页
          </span>
          <input
            type="number"
            min={1}
            max={pages}
            inputMode="numeric"
            value={jump}
            onChange={event => setJump(event.target.value)}
            className="h-9 w-16 rounded-full border border-ink-900/15 bg-white/60 px-2 text-center text-xs text-ink-900 outline-none transition focus:border-ink-700 focus:bg-white"
            aria-label="跳转到页码"
            placeholder="页码"
          />
          <button type="submit" className="btn-ghost btn-sm h-9">
            跳转
          </button>
        </form>
      ) : null}
    </nav>
  );
}
