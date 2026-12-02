'use client';

import type { MessagePin } from '../lib/use-message-pins';
import { Icon } from './ui/icons';
import { Button } from '@hive/ui';

type Props = {
  pins: MessagePin[];
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  onJump: (messageId: string) => void;
};

export function PinnedMessages({ pins, loading, error, onRetry, onJump }: Props) {
  if (error) {
    return <div role="status" className="mb-2 flex shrink-0 items-center justify-between gap-3 rounded-lg border border-rose-500/20 px-3 py-2 text-xs text-rose-500">
      <span>{error}</span>
      {onRetry && <Button type="button" variant="ghost" onClick={onRetry} className="shrink-0 underline underline-offset-2">Retry</Button>}
    </div>;
  }
  if (loading) return <div role="status" className="mb-2 h-10 shrink-0 animate-pulse rounded-lg bg-[var(--surface-2)]" aria-label="Loading pinned messages" />;
  if (!pins.length) return null;

  const latest = pins[0];
  const preview = (pin: MessagePin) => pin.message.body?.trim() || 'Attachment or message';
  const scopeLabel = (pin: MessagePin) => pin.scope === 'personal' ? 'Pinned for me' : 'Pinned for everyone';

  return <div className="mb-3 shrink-0 overflow-hidden rounded-xl border border-brand/20 bg-brand-soft">
    <Button type="button" variant="ghost" className="flex w-full justify-start gap-3 px-4 py-3 text-left" onClick={() => onJump(latest.messageId)}>
      <Icon name="pin" className="shrink-0 text-brand" />
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-semibold text-brand">{scopeLabel(latest)}</span>
        <span className="mt-1 block truncate text-sm">{preview(latest)}</span>
      </span>
    </Button>
    {pins.length > 1 && <details className="border-t border-[var(--border)]">
      <summary className="cursor-pointer px-4 py-2 text-xs text-[var(--muted)]">View all {pins.length} pins</summary>
      <div className="max-h-60 overflow-y-auto px-2 pb-2">
        {pins.map(pin => <Button key={pin.id} variant="ghost" type="button" className="block w-full rounded-lg px-3 py-2 text-left" onClick={() => onJump(pin.messageId)}>
          <span className="block text-xs text-brand">{scopeLabel(pin)}</span>
          <span className="mt-1 block truncate text-sm">{preview(pin)}</span>
        </Button>)}
      </div>
    </details>}
  </div>;
}
