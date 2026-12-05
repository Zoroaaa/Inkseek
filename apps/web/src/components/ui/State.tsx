import { Loader2, SearchX } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-5 w-5 animate-spin text-vermilion', className)} />;
}

export function LoadingBlock({ label = '正在加载' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-16 text-sm text-ink-300">
      <Spinner />
      {label}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-ink-900/15 bg-white/35 px-6 py-16 text-center">
      <SearchX className="mb-3 h-8 w-8 text-ink-300" />
      <p className="display text-lg font-semibold text-ink-900">{title}</p>
      {description ? <p className="mt-1 max-w-md text-sm text-ink-300">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="rounded-2xl border border-red-500/15 bg-red-500/5 px-5 py-8 text-center">
      <p className="text-sm font-medium text-red-700">{message}</p>
      {retry ? (
        <button type="button" onClick={retry} className="btn-ghost btn-sm mt-4">
          重试
        </button>
      ) : null}
    </div>
  );
}
