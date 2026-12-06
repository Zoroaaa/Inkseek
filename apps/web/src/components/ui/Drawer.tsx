import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

/** 右侧抽屉：复用 Radix Dialog 的焦点陷阱、Esc 关闭与 aria-modal 语义。 */
export function Drawer({
  open,
  onOpenChange,
  title,
  description,
  children,
  contentClassName
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  contentClassName?: string;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink-950/45 backdrop-blur-[2px] data-[state=open]:animate-fade-in" />
        <DialogPrimitive.Content
          className={cn(
            'fixed inset-y-0 right-0 z-[51] flex w-[86vw] max-w-sm flex-col border-l border-ink-900/10 bg-paper text-ink-900 shadow-lift focus:outline-none',
            contentClassName
          )}
        >
          <div className="flex items-center justify-between border-b border-ink-900/10 px-5 py-4">
            <div className="min-w-0">
              <DialogPrimitive.Description className="text-[10px] uppercase tracking-[0.2em] text-ink-300">
                {description || '目录'}
              </DialogPrimitive.Description>
              <DialogPrimitive.Title className="display mt-0.5 line-clamp-1 text-lg font-bold">
                {title}
              </DialogPrimitive.Title>
            </div>
            <DialogPrimitive.Close className="btn-icon h-8 w-8 shrink-0" aria-label="关闭">
              <X className="h-4 w-4" />
            </DialogPrimitive.Close>
          </div>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
