'use client';

import { Button as UiButton, Checkbox as UiCheckbox, Input as UiInput, Select as UiSelect } from '@hive/ui';
import type { ChatMessage } from '../../lib/use-channel-messages';
import { useMemo, useState } from 'react';
import type { AiSummary } from '@hive/shared';
import { aiPost, useAiStatus } from '../../lib/ai';
import { apiData, requestError } from '../../lib/spaces';
import { Skeleton, SummaryPanel } from './summary-panel';

type TranscriptSegment = {
  sessionId: string;
  userId: string;
  username: string;
  segmentId: string;
  sequence: number;
  revision: number;
  text: string;
  timestamp: string;
  final: true;
};
type Coverage = { userId: string; name: string; consented: boolean; state: string; incompleteReason: string | null };
type TranscriptPage = {
  sessionId: string;
  startedAt: string;
  meetingStart: number | null;
  endedAt: string | null;
  segments: TranscriptSegment[];
  coverage: Coverage[];
  nextOffset: number | null;
};
type NoteResult = AiSummary & { limitation?: string; transcriptCoverage?: string };

/** Transcript and optional existing-provider notes for one completed Huddle. */
type Recap = NonNullable<ChatMessage['huddle']>['sharedNotes'];

function ChannelRecap({ notes }: { notes: NonNullable<Recap> }) {
  return <section aria-label="AI meeting notes" className="card mb-3 space-y-3 p-4 text-left text-sm">
    <h3 className="font-semibold">AI meeting notes</h3>
    {notes.state === 'pending' && <p role="status">Preparing the recap for this conversation…</p>}
    {notes.state === 'empty' && <p>There was not enough shared speech to summarize.</p>}
    {notes.state === 'failed' && <p>Hive could not generate this recap. No transcript was posted here.</p>}
    {notes.state === 'ready' && <>
      {([['points', 'Key points'], ['decisions', 'Decisions'], ['actions', 'Action items'], ['questions', 'Open questions']] as const).map(([key, title]) =>
        notes[key]?.length ? <div key={key}>
          <h4 className="mb-1 font-medium">{title}</h4>
          <ul className="list-disc space-y-1 pl-5">{notes[key]?.map((item, index) => <li className="break-words" key={index}>{item}</li>)}</ul>
        </div> : null)}
      <p className="text-xs opacity-70">{notes.partial ? 'Partial recap. ' : ''}Based on opted-in speech. Check important details.</p>
    </>}
  </section>;
}

export function HuddleNotes({ messageId, channelId, sessionId, userId, sharedNotes }: {
  sharedNotes?: Recap;
  messageId: string;
  channelId: string;
  sessionId?: string;
  userId?: string;
}) {
  const enabled = useAiStatus();
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [transcript, setTranscript] = useState<TranscriptPage | null>(null);
  const [loadingTranscript, setLoadingTranscript] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [transcriptError, setTranscriptError] = useState('');
  const [search, setSearch] = useState('');
  const [speaker, setSpeaker] = useState('all');
  const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [summary, setSummary] = useState<NoteResult | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function loadTranscript(offset = 0) {
    if (!sessionId || !userId || loadingTranscript || loadingMore) return;
    setTranscriptError('');
    offset === 0 ? setLoadingTranscript(true) : setLoadingMore(true);
    try {
      const page = await apiData<TranscriptPage>(
        `/api/calls/sessions/${encodeURIComponent(sessionId)}/transcript?offset=${offset}&limit=200`
      );
      setTranscript(current => {
        if (offset === 0 || !current) return page;
        const byId = new Map(current.segments.map(item => [
          `${item.userId}:${item.segmentId}:${item.sequence}`, item,
        ]));
        for (const item of page.segments) {
          byId.set(`${item.userId}:${item.segmentId}:${item.sequence}`, item);
        }
        const segments = [...byId.values()].sort((a, b) =>
          Date.parse(a.timestamp) - Date.parse(b.timestamp) ||
          a.userId.localeCompare(b.userId) || a.sequence - b.sequence || a.segmentId.localeCompare(b.segmentId)
        );
        return { ...page, segments };
      });
    } catch (cause) {
      setTranscriptError(requestError(cause));
    } finally {
      setLoadingTranscript(false);
      setLoadingMore(false);
    }
  }

  async function toggleTranscript() {
    const next = !transcriptOpen;
    setTranscriptOpen(next);
    if (next && !transcript && !loadingTranscript) await loadTranscript();
  }

  async function run() {
    setState('busy'); setError(''); setNotice('');
    try {
      const result = await aiPost<NoteResult>('/huddle-notes', { messageId });
      setSummary(result); setPicked(new Set(result.actions.map((_, index) => index))); setState('done');
    } catch (cause) { setError(requestError(cause)); setState('idle'); }
  }

  async function addTodos() {
    if (!summary || !userId) return;
    const chosen = summary.actions.filter((_, index) => picked.has(index));
    try {
      for (const item of chosen) {
        await apiData('/api/tasks', { method: 'POST', body: JSON.stringify({
          title: item.text.slice(0, 200), channel_id: channelId, assignee_id: userId,
          source_message_id: item.sources[0]?.messageId ?? null,
        }) });
      }
      setNotice(`Added ${chosen.length} ${chosen.length === 1 ? 'to-do' : 'to-dos'} to your list.`);
      setPicked(new Set());
    } catch (cause) { setError(requestError(cause)); }
  }

  const filtered = useMemo(() => (transcript?.segments ?? []).filter(item =>
    (speaker === 'all' || item.userId === speaker) &&
    (!search.trim() || `${item.username} ${item.text}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  ), [transcript?.segments, speaker, search]);

  function meetingDuration() {
    if (!transcript?.meetingStart || !transcript.endedAt) return null;
    const seconds = Math.max(0, Math.floor((Date.parse(transcript.endedAt) - transcript.meetingStart) / 1000));
    return `${Math.floor(seconds / 60)} min ${seconds % 60} sec`;
  }

  const hasSessionTranscript = !!sessionId && !!userId;
  if (!sharedNotes && !hasSessionTranscript && !enabled) return null;

  return <div className="mx-auto my-2 max-w-2xl text-left">
    {sharedNotes && <ChannelRecap notes={sharedNotes} />}
    <div className="flex flex-wrap items-center justify-center gap-2">
      {hasSessionTranscript && <UiButton type="button" variant="secondary" className="rounded-lg px-3 py-1.5 text-xs" aria-expanded={transcriptOpen} onClick={() => void toggleTranscript()}>
        {transcriptOpen ? 'Hide transcript' : 'View transcript'}
      </UiButton>}
      {enabled && !sharedNotes && <UiButton type="button" variant="ghost" onClick={() => void run()} disabled={state === 'busy'} className="rounded-lg px-3 py-1.5 text-xs font-medium text-brand">
        {state === 'busy' ? 'Preparing meeting notes…' : state === 'done' ? 'Regenerate AI notes' : 'Generate AI meeting notes'}
      </UiButton>}
    </div>

    {transcriptOpen && <section aria-label="Huddle transcript" className="card mt-3 p-4 text-sm">
      {loadingTranscript && !transcript && <Skeleton />}
      {transcriptError && <div role="alert" className="flex items-center justify-between gap-3 text-sm text-rose-500"><span>{transcriptError}</span><UiButton variant="secondary" type="button" onClick={() => void loadTranscript()}>Retry</UiButton></div>}
      {transcript && <>
        <header className="mb-4 border-b border-white/10 pb-3">
          <h3 className="font-semibold">Huddle transcript</h3>
          <p className="mt-1 text-xs text-white/55">
            {new Date(transcript.startedAt).toLocaleString()}
            {meetingDuration() ? ` · ${meetingDuration()}` : ''}
            {` · ${transcript.coverage.length} ${transcript.coverage.length === 1 ? 'participant' : 'participants'}`}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Transcript participants">
            {transcript.coverage.map(person => <span key={person.userId} className="rounded-full bg-[var(--surface-2)] px-2 py-1 text-[11px]">
              {person.name}{person.consented ? '' : ' · not transcribed'}
            </span>)}
          </div>
          {transcript.coverage.some(person => !!person.incompleteReason || !person.consented) && <p role="status" className="mt-3 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-600">
            Transcript incomplete — some speech may not have been captured.
          </p>}
        </header>
        <div className="mb-3 flex flex-wrap gap-2">
          <UiInput aria-label="Search transcript" placeholder="Search transcript" value={search} onChange={event => setSearch(event.target.value)} className="min-w-48 flex-1" />
          <UiSelect aria-label="Filter transcript by speaker" value={speaker} onChange={event => setSpeaker(event.target.value)} className="min-h-10 rounded-lg border border-white/10 bg-[var(--surface-2)] px-3 text-sm">
            <option value="all">All speakers</option>
            {transcript.coverage.map(person => <option key={person.userId} value={person.userId}>{person.name}</option>)}
          </UiSelect>
        </div>
        {filtered.length ? <ol className="max-h-[min(55vh,34rem)] space-y-3 overflow-y-auto pr-2">
          {filtered.map(segment => <li key={`${segment.userId}:${segment.segmentId}:${segment.sequence}`} className="grid grid-cols-[minmax(6rem,9rem)_1fr] gap-x-3 border-b border-white/5 pb-3 last:border-0">
            <div className="min-w-0">
              <strong className="block truncate text-xs">{segment.username}</strong>
              <time dateTime={segment.timestamp} className="mt-1 block text-[11px] text-white/45">{new Date(segment.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
            </div>
            <p className="whitespace-pre-wrap break-words leading-relaxed">{segment.text}</p>
          </li>)}
        </ol> : <p className="py-5 text-center text-sm text-white/55">{transcript.segments.length ? 'No transcript segments match this search.' : 'No finalized speech was captured for this Huddle.'}</p>}
        {transcript.nextOffset !== null && <div className="mt-3 text-center"><UiButton variant="secondary" type="button" loading={loadingMore} onClick={() => void loadTranscript(transcript.nextOffset!)}>Load more transcript</UiButton></div>}
      </>}
    </section>}

    {error && <p role="alert" className="mt-2 text-center text-xs text-rose-500">{error}</p>}
    {state !== 'idle' && <section aria-live="polite" className="card mt-2 p-4 text-sm">
      {state === 'busy' ? <Skeleton /> : summary && <>
        {summary.limitation && <p role="status" className="mb-3 text-xs text-white/60">{summary.limitation}{summary.transcriptCoverage === 'partial' ? ' Capture interruptions or missing participant consent were reported.' : ''}</p>}
        <SummaryPanel summary={summary} hideActions />
        {summary.actions.length > 0 && <fieldset className="mt-2 border-t border-white/10 pt-3">
          <legend className="mb-1 text-xs font-semibold text-white/60">Action items: pick the ones to keep</legend>
          {summary.actions.map((item, index) => <label key={index} className="flex items-start gap-2 py-0.5">
            <UiCheckbox checked={picked.has(index)} onChange={() => setPicked(current => { const next = new Set(current); if (!next.delete(index)) next.add(index); return next; })} className="mt-1" /><span>{item.text}</span>
          </label>)}
          <UiButton type="button" onClick={() => void addTodos()} disabled={!picked.size || !userId} className="auth-button mt-2 !w-auto px-4 py-1.5 text-sm">Add action items to to-dos</UiButton>
          {notice && <p role="status" className="mt-1 text-xs text-emerald-600">{notice}</p>}
        </fieldset>}
      </>}
    </section>}
  </div>;
}
