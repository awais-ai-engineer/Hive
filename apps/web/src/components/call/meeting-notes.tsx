'use client';

import { Button, Dialog } from '@hive/ui';
import { useState } from 'react';
import { calls, captionsSupported } from '../../lib/call';
import { useCall } from '../../lib/use-call';

export function MeetingNotes({ username, onClose }: { username: string; onClose: () => void }) {
  const call = useCall();
  const [openRouter, setOpenRouter] = useState(false);
  const active = call.sharingNotes && call.captionsOn;
  const unavailable = !captionsSupported() ? 'Speech recognition is unavailable on this device.'
    : call.muted ? 'Unmute your microphone to include your speech.' : '';
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }} title="AI meeting notes"
    description="When the huddle ends, Hive will post key points, decisions and action items in this conversation.">
    <div className="my-4 space-y-3 rounded-xl bg-[var(--surface-2)] p-4 text-sm">
      <strong>{call.title}</strong>
      <p>Everyone with access to this conversation can read the recap. Each speaker opts in separately.</p>
      <p>Hive summarizes your transcribed speech in this huddle. Participants can read the transcript.</p>
      {!active && <label className="flex items-start gap-2"><input type="checkbox" checked={openRouter} onChange={event => setOpenRouter(event.target.checked)} />
        <span>Allow free OpenRouter AI to process my transcribed speech for the recap. External processing may retain data temporarily for safety. If unavailable or any contributing speaker does not agree, Hive summarizes locally instead.</span>
      </label>}
      <p className="text-xs opacity-80">Speech recognition may use your browser provider. Stopping capture keeps earlier speech in the recap.</p>
    </div>
    {!active && unavailable && <p role="status" className="mb-3 text-sm">{unavailable}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
      <Button type="button" disabled={!active && !!unavailable} onClick={() => {
        if (call.captionsOn && !call.sharingNotes) void calls.shareCurrentTranscript(openRouter);
        else void calls.toggleTranscription(username, true, openRouter);
        onClose();
      }}>{active ? 'Stop my capture' : 'Include my speech'}</Button>
    </div>
  </Dialog>;
}
