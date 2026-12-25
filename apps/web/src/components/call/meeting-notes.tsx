'use client';

import { Button, Dialog, Textarea } from '@hive/ui';
import { useState } from 'react';

export function MeetingNotes({ userId, sessionId, onClose }: {
  userId: string; sessionId: string; onClose: () => void;
}) {
  const key = `hive:meeting-notes:${userId}:${sessionId}`;
  const [notes, setNotes] = useState(() => {
    try { return localStorage.getItem(key) ?? ''; } catch { return ''; }
  });
  const [status, setStatus] = useState('');

  function edit(value: string) {
    setNotes(value);
    try {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
      setStatus(value ? 'Saved on this device' : 'Notes cleared');
    } catch { setStatus('Could not save. Copy your notes before closing.'); }
  }

  async function copy() {
    try { await navigator.clipboard.writeText(notes); setStatus('Copied'); }
    catch { setStatus('Select the text to copy it manually.'); }
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }} title="Meeting notes"
    description="Personal notes for this huddle. Saved in this browser only.">
    <Textarea aria-label="Meeting notes" rows={9} value={notes} onChange={event => edit(event.target.value)}
      className="auth-input mt-4 w-full resize-y p-3 text-sm leading-6" placeholder="Decisions, next steps and open questions…" />
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <span role="status" className="mr-auto text-xs opacity-80">{status}</span>
      <Button type="button" variant="secondary" disabled={!notes} onClick={() => void copy()}>Copy notes</Button>
      <Button type="button" onClick={onClose}>Done</Button>
    </div>
  </Dialog>;
}
