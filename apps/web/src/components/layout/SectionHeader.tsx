import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';

export function SectionHeader({
  eyebrow,
  title,
  description,
  action
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: { label: string; to: string } | ReactNode;
}) {
  return (
    <div className="mb-6 flex items-end justify-between gap-6">
      <div>
        {eyebrow ? <p className="eyebrow mb-2">{eyebrow}</p> : null}
        <h2 className="section-title">{title}</h2>
        {description ? <p className="mt-1.5 max-w-xl text-sm text-ink-300">{description}</p> : null}
      </div>
      {action ? (
        typeof action === 'object' && 'to' in action ? (
          <Link
            to={action.to}
            className="link-underline hidden shrink-0 items-center gap-1 text-xs font-medium text-ink-500 hover:text-vermilion sm:flex"
          >
            {action.label}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        ) : (
          action
        )
      ) : null}
    </div>
  );
}
