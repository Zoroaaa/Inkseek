import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import type { BookStatus } from '@inkseek/shared';

const STATUS_LABELS: Record<string, string> = {
  imported: '已导入',
  parsing: '解析中',
  parsed: '待补全',
  enriching: '整理中',
  pending_review: '待审核',
  published: '已发布',
  hidden: '已隐藏',
  archived: '已归档',
  failed: '失败'
};

const STATUS_STYLES: Record<string, string> = {
  imported: 'border-ink-900/10 bg-ink-900/5 text-ink-500',
  parsing: 'border-sky-500/20 bg-sky-500/10 text-sky-700',
  parsed: 'border-amber-500/20 bg-amber-500/10 text-amber-700',
  enriching: 'border-sky-500/20 bg-sky-500/10 text-sky-700',
  pending_review: 'border-amber-500/20 bg-amber-500/10 text-amber-700',
  published: 'border-jade/20 bg-jade/10 text-jade',
  hidden: 'border-ink-900/10 bg-ink-900/5 text-ink-300',
  archived: 'border-ink-900/10 bg-ink-900/5 text-ink-300',
  failed: 'border-red-500/20 bg-red-500/10 text-red-700'
};

export function Badge({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('badge', className)}>{children}</span>;
}

export function StatusBadge({ status }: { status: BookStatus | string }) {
  return (
    <span className={cn('badge', STATUS_STYLES[status] || STATUS_STYLES.imported)}>
      {STATUS_LABELS[status] || status}
    </span>
  );
}

export function StatusDot({ status }: { status: string }) {
  const color =
    status === 'published'
      ? 'bg-jade'
      : status === 'failed'
        ? 'bg-red-500'
        : status === 'pending_review'
          ? 'bg-amber-500'
          : status === 'parsing' || status === 'enriching'
            ? 'bg-sky-500'
            : 'bg-ink-300';
  return <span className={cn('inline-block h-1.5 w-1.5 rounded-full', color)} />;
}
