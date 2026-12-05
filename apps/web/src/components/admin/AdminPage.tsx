import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function AdminPageHeader({
  title,
  description,
  actions
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="display text-2xl font-bold text-ink-900 sm:text-3xl">{title}</h1>
        {description ? <p className="mt-1 max-w-2xl text-xs leading-relaxed text-ink-300">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function AdminPanel({
  title,
  description,
  actions,
  children,
  className
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('rounded-2xl border border-ink-900/10 bg-white/55 p-5 shadow-[0_18px_40px_-32px_rgba(11,20,38,0.35)]', className)}>
      {title || actions ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            {title ? <h2 className="display text-lg font-bold text-ink-900">{title}</h2> : null}
            {description ? <p className="mt-0.5 text-[11px] text-ink-300">{description}</p> : null}
          </div>
          {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function StatCard({
  label,
  value,
  hint,
  icon
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-ink-900/10 bg-white/55 p-4">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-medium text-ink-300">{label}</span>
        {icon ? <span className="text-ink-300">{icon}</span> : null}
      </div>
      <p className="display mt-2 text-2xl font-bold text-ink-900">{value}</p>
      {hint ? <p className="mt-1 text-[10px] text-ink-300">{hint}</p> : null}
    </div>
  );
}
