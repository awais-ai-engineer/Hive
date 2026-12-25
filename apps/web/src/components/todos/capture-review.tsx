'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Select, DatePicker } from '@hive/ui';
import Link from 'next/link';
import { placeHref } from '../../lib/home';
import { requestError } from '../../lib/spaces';
import type { Person } from '../../lib/docs';
import { dayKey, dueFromDay, TASKS_CHANGED, tasksApi, type Task } from '../../lib/tasks';
import { Icon } from '../ui/icons';

export function CaptureBadge({ task }: { task: Task }) {
  if (!task.capture_kind) return null;
  return <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-[var(--brand-soft-fg)]">
    <Icon name="sparkles" size={12} />{task.needs_review ? 'Needs review' : 'Auto-captured'} · {task.capture_kind === 'huddle' ? 'Huddle' : 'Chat'}
  </span>;
}

export function CaptureReview({ task, userId, onSaved }: { task: Task; userId: string; onSaved: () => void }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [title, setTitle] = useState(task.title);
  const [owner, setOwner] = useState('');
  const [date, setDate] = useState(task.due_at ? dayKey(new Date(task.due_at)) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    tasksApi.assignees(task.channel_id).then(value => { if (current) setPeople(value); }).catch(cause => { if (current) setError(requestError(cause)); });
    return () => { current = false; };
  }, [task.channel_id]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || !owner || !title.trim()) return;
    setBusy(true); setError('');
    try {
      await tasksApi.patch(task.id, { confirm_capture: true, title: title.trim(), assignee_id: owner, due_at: date ? dueFromDay(date) : null });
      window.dispatchEvent(new Event(TASKS_CHANGED)); onSaved();
    } catch (cause) { setError(requestError(cause)); }
    finally { setBusy(false); }
  }
  async function dismiss() {
    setBusy(true); setError('');
    try { await tasksApi.remove(task.id); window.dispatchEvent(new Event(TASKS_CHANGED)); onSaved(); }
    catch (cause) { setError(requestError(cause)); }
    finally { setBusy(false); }
  }
  return <form onSubmit={save} className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
    <CaptureBadge task={task} />
    <p className="text-xs text-white/60">The conversation suggests an action, but the owner is unclear. Review before assigning. Nobody else has received a task.</p>
    <label className="block text-sm font-medium">Task title<Input className="auth-input" aria-label="Suggested task title" maxLength={200} value={title} onChange={e => setTitle(e.target.value)} /></label>
    <label className="block text-sm font-medium">Assign to<Select className="auth-input" aria-label="Suggested task assignee" value={owner} onChange={e => setOwner(e.target.value)}>
      <option value="">Choose a person</option>
      {people.map(person => <option key={person.id} value={person.id}>{person.username}{person.id === userId ? ' (you)' : ''}</option>)}
    </Select></label>
    <label className="block text-sm font-medium">Deadline<DatePicker label="Suggested task deadline" className="auth-input" value={date} onChange={event => setDate(event.target.value)} /></label>
    {task.due_hint && <p className="text-xs text-white/60">Mentioned deadline: {task.due_hint}</p>}
    {task.source_message_id && task.place && <Link className="text-xs font-medium underline" href={`${placeHref(task.place)}&m=${task.source_message_id}`}>Open source {task.capture_kind === 'huddle' ? 'Huddle' : 'message'}</Link>}
    {error && <p role="alert" className="text-sm text-rose-500">{error}</p>}
    <div className="flex justify-end gap-2"><Button type="button" disabled={busy} onClick={() => void dismiss()} className="btn-ghost">Dismiss</Button><Button type="submit" disabled={busy || !owner || !title.trim()} className="auth-button !mt-0 !w-auto px-3">{busy ? 'Saving…' : 'Confirm task'}</Button></div>
  </form>;
}
