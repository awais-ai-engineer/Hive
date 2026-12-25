'use client';

import { Button } from '@hive/ui';
import { Icon } from './icons';

/** Subtle glass selection on the same surface, for local (not global navigation) controls. */
export const secondaryTabs = 'mb-4 flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-1';
export const secondaryTab = (active: boolean) => `shrink-0 inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition-[background,border-color,color,box-shadow] duration-200 ${active ? 'border-[var(--border)] bg-[var(--surface)] text-[var(--brand-soft-fg)] shadow-sm' : 'border-transparent text-white/60 hover:bg-[var(--surface)] hover:text-white'}`;

/** A failed request isn't an empty collection. Retry only the read, never a mutation. */
export function ViewError({ detail, title = 'Something went wrong', retry }: { detail: string; title?: string; retry?: () => void }) {
  return <div role="alert" className="mb-4 flex items-start gap-3 rounded-xl border border-rose-500/20 bg-[var(--surface)] px-4 py-3">
    <span aria-hidden className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-rose-500/10 text-rose-500"><Icon name="help" size={17} /></span>
    <div className="min-w-0 flex-1"><p className="text-sm font-semibold">{title}</p><p className="mt-0.5 break-words text-sm text-white/60">{detail}</p></div>
    {retry && <Button type="button" className="btn-ghost shrink-0" onClick={retry}>Try again</Button>}
  </div>;
}
