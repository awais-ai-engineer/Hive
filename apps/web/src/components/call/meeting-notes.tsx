'use client';

import { Button, Dialog } from '@hive/ui';
import { useState } from 'react';
import { calls, captionsSupported } from '../../lib/call';
import { useCall } from '../../lib/use-call';

export function MeetingNotes({ username, onClose }: { username: string; onClose: () => void }) {
  const call = useCall();
  const [groq, setGroq] = useState(false);
  const active = call.sharingNotes && call.captionsOn;
  const unavailable = !captionsSupported() ? 'Speech recognition is unavailable on this device.'
    : call.muted ? 'Unmute your microphone to include your speech.' : '';
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }} title="AI meeting notes"
    description="When the huddle ends, Hive will post key points, decisions and action items in this conversation.">
    <div className="my-4 space-y-3 rounded-xl bg-[var(--surface-2)] p-4 text-sm">
      <strong>{call.title}</strong>
      <p>Everyone with access to this conversation can read the recap. Each speaker opts in separately.</p>
      <p>Hive summarizes your transcribed speech in this huddle. Participants can read the transcript. Clear action assignments may become tasks; unclear owners stay in the speaker’s review list.</p>
      {!active && <label className="flex items-start gap-2"><input type="checkbox" checked={groq} onChange={event => setGroq(event.target.checked)} />
        <span>Allow free Groq AI to process my transcribed speech (in the US) for the recap. Groq normally does not retain inference text; reliability/abuse logs may be kept up to 30 days, or longer if legally required. If unavailable or any contributor does not agree, Hive summarizes locally instead.</span>
      </label>}
      <p className="text-xs opacity-80">Speech recognition may use your browser provider. Stopping capture keeps earlier speech in the recap.</p>
    </div>
    {!active && unavailable && <p role="status" className="mb-3 text-sm">{unavailable}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
      <Button type="button" disabled={!active && !!unavailable} onClick={() => {
        if (call.captionsOn && !call.sharingNotes) void calls.shareCurrentTranscript(false, groq);
        else void calls.toggleTranscription(username, true, false, groq);
        onClose();
      }}>{active ? 'Stop my capture' : 'Include my speech'}</Button>
    </div>
  </Dialog>;
}
