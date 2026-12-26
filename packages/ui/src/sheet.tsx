'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { forwardRef, type ComponentRef, type ReactNode } from 'react';

/** Modal bottom sheet with focus trapping, Escape dismissal, and focus restoration. */
export const Sheet = forwardRef<ComponentRef<typeof Dialog.Content>, {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; description: string; children: ReactNode; trigger?: ReactNode; center?: boolean; className?: string;
}>(function Sheet({ open, onOpenChange, title, description, children, trigger, center = false, className = '' }, ref) {
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    {trigger && <Dialog.Trigger asChild>{trigger}</Dialog.Trigger>}
    <Dialog.Portal><Dialog.Overlay className="hive-sheet-overlay" />
      <Dialog.Content ref={ref} className={`hive-sheet ${center ? 'hive-sheet-center' : ''} ${className}`}>
        <div className="hive-sheet-heading flex items-center justify-between gap-3"><Dialog.Title className="text-lg font-semibold">{title}</Dialog.Title><Dialog.Close className="ui-modal-close" aria-label={`Close ${title}`}><svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg></Dialog.Close></div>
        <Dialog.Description className="mb-4 text-sm text-muted">{description}</Dialog.Description>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
});
