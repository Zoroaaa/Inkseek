import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useToastStore } from '../../stores/toast';
import { cn } from '../../lib/cn';

export function Toaster() {
  const items = useToastStore(state => state.items);
  const remove = useToastStore(state => state.remove);

  return (
    <div
      className="pointer-events-none fixed bottom-5 right-5 z-[100] flex w-[min(92vw,360px)] flex-col gap-2"
      aria-live="polite"
      aria-relevant="additions"
    >
      {items.map(item => (
        <div
          key={item.id}
          role={item.kind === 'error' ? 'alert' : 'status'}
          className={cn(
            'pointer-events-auto flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-paper animate-fade-up',
            item.kind === 'success' && 'border-jade/20 bg-white text-jade',
            item.kind === 'error' && 'border-red-500/20 bg-white text-red-700',
            item.kind === 'info' && 'border-ink-900/10 bg-white text-ink-700'
          )}
        >
          {item.kind === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          ) : item.kind === 'error' ? (
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span className="flex-1 leading-relaxed">{item.message}</span>
          <button type="button" onClick={() => remove(item.id)} className="text-ink-300 hover:text-ink-700" aria-label="关闭">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
