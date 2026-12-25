'use client';

import { Button, Dialog } from '@hive/ui';
import { useAiStatus } from '../../lib/ai';
import { calls, captionsSupported } from '../../lib/call';
import { useCall } from '../../lib/use-call';

export function MeetingNotes({ username, onClose }: { username: string; onClose: () => void }) {
  const ai = useAiStatus();
  const call = useCall();
  const active = call.sharingNotes && call.captionsOn;
  const unavailable = !ai ? 'AI is unavailable. Check the workspace AI configuration.'
    : !captionsSupported() ? 'Speech recognition is unavailable on this device.'
    : call.muted ? 'Unmute your microphone to include your speech.' : '';
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }} title="AI meeting notes"
    description="When the huddle ends, Hive will post key points, decisions and action items in this conversation.">
    <div className="my-4 space-y-3 rounded-xl bg-[var(--surface-2)] p-4 text-sm">
      <strong>{call.title}</strong>
      <p>Everyone with access to this conversation can read the recap. Each speaker opts in separately.</p>
      <p>Hive transcribes your microphone and sends your saved speech from this huddle to the AI provider. Participants can read the transcript.</p>
      <p className="text-xs opacity-80">Speech recognition may use your browser provider. Stopping capture keeps earlier speech in the recap.</p>
    </div>
    {!active && unavailable && <p role="status" className="mb-3 text-sm">{unavailable}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
      <Button type="button" disabled={!active && !!unavailable} onClick={() => {
        if (call.captionsOn && !call.sharingNotes) void calls.shareCurrentTranscript();
        else void calls.toggleTranscription(username, true);
        onClose();
      }}>{active ? 'Stop my capture' : 'Include my speech'}</Button>
    </div>
  </Dialog>;
}
