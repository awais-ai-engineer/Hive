'use client';

import { Button as UiButton, Input as UiInput, Checkbox as UiCheckbox, Dialog } from '@hive/ui';

import { useState, type FormEvent } from 'react';
import { requestError } from '../../lib/spaces';

const EMOJI = ['📌', '🚀', '💼', '🎯', '📚', '🎨', '🛠️', '💬', '⭐', '🏠'];

/** Name (and optional emoji) for a new or renamed sidebar section. */
export function SectionDialog({ initial, canSpanSpaces, onSave, onClose }: {
  initial?: { name: string; emoji: string | null };
  /** Offer "show in every space" (new sections only). */
  canSpanSpaces?: boolean;
  onSave: (name: string, emoji: string | null, everywhere: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [emoji, setEmoji] = useState(initial?.emoji ?? '');
  const [everywhere, setEverywhere] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent) {
    event.preventDefault(); setError(''); setBusy(true);
    try { await onSave(name.trim(), emoji.trim() || null, everywhere); }
    catch (cause) { setError(requestError(cause)); setBusy(false); }
  }

  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose(); }}
    title={initial ? 'Rename section' : 'New section'}
    description="Group related conversations in your own sidebar. Sections are only visible to you.">
    <form onSubmit={submit} className="mt-4 space-y-4">
      <div className="flex gap-3">
        <label className="block w-20 text-sm font-medium">Emoji
          <UiInput className="auth-input text-center" maxLength={16} value={emoji} placeholder="🙂" onChange={event => setEmoji(event.target.value)} />
        </label>
        <label className="block flex-1 text-sm font-medium">Name
          <UiInput className="auth-input" autoFocus required maxLength={40} value={name} placeholder="Projects" onChange={event => setName(event.target.value)} />
        </label>
      </div>
      <div className="flex flex-wrap gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2" role="group" aria-label="Suggested emoji">
        {EMOJI.map(item => <UiButton key={item} type="button" aria-pressed={emoji === item} onClick={() => setEmoji(emoji === item ? '' : item)}
          className={`h-9 w-9 rounded-lg text-lg hover:bg-[var(--surface-2)] ${emoji === item ? 'bg-brand-soft ring-2 ring-brand' : ''}`}>{item}</UiButton>)}
      </div>
      {canSpanSpaces && <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3">
        <UiCheckbox role="switch" className="mt-1" checked={everywhere} onChange={event => setEverywhere(event.target.checked)} />
        <span><span className="text-sm font-semibold">Show in every space</span>
          <span className="block text-sm text-white/60">Needed if you want to put direct messages in this section. Otherwise it only appears in this space.</span></span>
      </label>}
      {error && <p role="alert" className="text-sm text-rose-500">{error}</p>}
      <div className="flex justify-end gap-2">
        <UiButton type="button" onClick={onClose} disabled={busy} className="btn-ghost">Cancel</UiButton>
        <UiButton disabled={busy || !name.trim()} className="auth-button">{busy ? 'Saving…' : initial ? 'Save' : 'Create section'}</UiButton>
      </div>
    </form>
  </Dialog>;
}
