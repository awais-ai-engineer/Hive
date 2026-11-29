'use client';

import { FileDropzone as UiFileDropzone, Button as UiButton } from '@hive/ui';

import { useEffect, useRef, useState } from 'react';
import type { Attachment } from '@hive/shared';
import { apiData } from '../lib/spaces';
import { uploadFile } from '../lib/api';
import { Icon } from './ui/icons';

type Row = { id: string; file: File; preview: string; controller: AbortController; progress: number; attachment?: Attachment; error?: string };

async function fileKind(file: File) {
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const starts = (values: number[]) => values.every((value, index) => b[index] === value);
  const text = (start: number, end: number) => String.fromCharCode(...b.slice(start, end));
  if (starts([137, 80, 78, 71, 13, 10, 26, 10]) || starts([255, 216, 255]) || ['GIF87a', 'GIF89a'].includes(text(0, 6)) || (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP')) return 'image';
  if (text(4, 8) === 'ftyp' || starts([26, 69, 223, 163])) return 'video';
  return 'file';
}

/** Handles that let a parent (e.g. the chat composer) open the file dialog or add dropped files. */
export type UploadControls = { open: () => void; add: (files: File[]) => void };

export function UploadPicker({ path, mediaOnly = false, maxFiles = 5, onChange, onBusy, compact = false, controls }: {
  path: string; mediaOnly?: boolean; maxFiles?: number;
  onChange: (files: Attachment[]) => void; onBusy: (busy: boolean) => void;
  /** Compact: no drop zone or button of its own, only the chips of chosen files. */
  compact?: boolean; controls?: { current: UploadControls | null };
}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [limits, setLimits] = useState({ image: 10, video: 100, audio: 10, file: 10 });
  useEffect(() => { let mounted = true; void apiData<typeof limits>('/api/uploads/limits').then(value => { if (mounted) setLimits(value); }).catch(() => {}); return () => { mounted = false; }; }, []);
  const current = useRef<Row[]>([]);
  const [error, setError] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const active = useRef(true);
  const callbacks = useRef({ onChange, onBusy }); callbacks.current = { onChange, onBusy };
  function update(next: Row[]) {
    if (!active.current) return;
    current.current = next; setRows(next);
    callbacks.current.onChange(next.flatMap(row => row.attachment ? [row.attachment] : []));
    callbacks.current.onBusy(next.some(row => !row.attachment && !row.error));
  }
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; current.current.forEach(row => { row.controller.abort(); URL.revokeObjectURL(row.preview); }); };
  }, []);
  async function add(files: File[]) {
    setError('');
    for (const file of files) {
      if (!active.current) return;
      if (current.current.length >= maxFiles) { setError(`Choose at most ${maxFiles} files`); break; }
      const kind = await fileKind(file);
      if (!active.current) return;
      const limit = limits[kind];
      if (!file.size || file.size > limit * 1048576) { setError(`${file.name}: ${kind}s must be non-empty and at most ${limit} MB`); continue; }
      if (mediaOnly && (kind === 'file' || (kind === 'video' && current.current.length > 0) || current.current.some(row => row.file.type.startsWith('video/')))) {
        setError('Choose 1–10 images or one video'); continue;
      }
      const row: Row = { id: crypto.randomUUID(), file, preview: URL.createObjectURL(file), controller: new AbortController(), progress: 0 };
      update([...current.current, row]);
      void uploadFile<Attachment>(path, file, progress => update(current.current.map(item => item.id === row.id ? { ...item, progress } : item)), row.controller.signal)
        .then(attachment => update(current.current.map(item => item.id === row.id ? { ...item, attachment, progress: 100 } : item)))
        .catch(cause => { if (cause.name !== 'AbortError') update(current.current.map(item => item.id === row.id ? { ...item, error: cause.message } : item)); });
    }
    if (picker.current) picker.current.value = '';
  }
  function retry(row: Row) {
    const controller = new AbortController();
    update(current.current.map(item => item.id === row.id ? { ...item, controller, error: undefined, progress: 0 } : item));
    void uploadFile<Attachment>(path, row.file, progress => update(current.current.map(item => item.id === row.id ? { ...item, progress } : item)), controller.signal)
      .then(attachment => update(current.current.map(item => item.id === row.id ? { ...item, attachment, progress: 100 } : item)))
      .catch(cause => { if (cause.name !== 'AbortError') update(current.current.map(item => item.id === row.id ? { ...item, error: cause.message } : item)); });
  }
  if (controls) controls.current = { open: () => picker.current?.click(), add: files => void add(files) };
  if (compact) {
    return <div className="min-w-0">
      <UiFileDropzone.Input ref={picker} multiple aria-label="Choose files" onChange={event => void add(Array.from(event.target.files ?? []))} className="sr-only" />
      {rows.length > 0 && <ul className="flex flex-wrap gap-2 px-3 pt-3">{rows.map(row => <li key={row.id} className="flex w-56 max-w-full items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2 text-xs">
        {row.file.type.startsWith('image/') ? <img src={row.preview} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
          : row.file.type.startsWith('video/') ? <video src={row.preview} preload="metadata" className="h-10 w-14 shrink-0 rounded-lg bg-black object-cover" />
          : <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand">📄</span>}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-[var(--fg-base)]">{row.file.name}</span>
          <span className="block text-[10px] text-[var(--muted)]">{(row.file.size / 1024).toFixed(0)} KB{row.attachment ? ' · Uploaded' : ''}</span>
          {!row.attachment && !row.error && <progress aria-label={`Uploading ${row.file.name}`} value={row.progress} max={100} className="h-1 w-full accent-[var(--brand)]" />}
          {row.error && <><span role="alert" className="block text-rose-500">{row.error}</span><UiButton type="button" className="text-brand underline" onClick={() => retry(row)}>Retry upload</UiButton></>}
        </span>
        <UiButton tooltip={`Remove ${row.file.name}`} type="button" className="shrink-0 text-white/50 hover:text-rose-500" aria-label={`Remove ${row.file.name}`} onClick={() => {
          row.controller.abort(); URL.revokeObjectURL(row.preview); update(current.current.filter(item => item.id !== row.id));
        }}>✕</UiButton>
      </li>)}</ul>}
      {error && <p role="alert" className="px-3 pt-2 text-xs text-rose-500">{error}</p>}
    </div>;
  }
  return <div className="my-3 min-w-0 rounded border border-dashed border-white/20 p-3" onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); void add(Array.from(event.dataTransfer.files)); }}>
    <UiFileDropzone.Input ref={picker} multiple accept={mediaOnly ? 'image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm' : undefined} aria-label={mediaOnly ? 'Choose media' : 'Choose files'} onChange={event => void add(Array.from(event.target.files ?? []))} className="sr-only" />
    <UiButton type="button" className="text-sm text-amber-400" onClick={() => picker.current?.click()}>{mediaOnly ? 'Choose media' : 'Attach files'}</UiButton>
    <p className="mt-1 text-xs text-white/40">{mediaOnly ? `10 images or 1 video · Images ${limits.image} MB · Videos ${limits.video} MB` : `Drop files here · Images ${limits.image} MB · Files ${limits.file} MB · Videos ${limits.video} MB`}</p>
    <ul className="mt-2 flex flex-wrap gap-2">{rows.map(row => <li key={row.id} className="w-36 max-w-full rounded border border-white/10 p-2 text-xs">
      {mediaOnly && row.file.type.startsWith('image/') && <img src={row.preview} alt={row.file.name} className="mb-1 h-20 w-full object-contain" />}
      {mediaOnly && row.file.type.startsWith('video/') && <video src={row.preview} preload="metadata" className="mb-1 h-20 w-full" />}
      <p className="truncate">{row.file.name}</p>
      {!row.attachment && !row.error && <progress aria-label={`Uploading ${row.file.name}`} value={row.progress} max={100} className="w-full accent-amber-400" />}
      {row.error && <><p role="alert" className="text-rose-400">{row.error}</p><UiButton type="button" onClick={() => retry(row)}>Retry upload</UiButton></>}
      <UiButton tooltip={`Remove ${row.file.name}`} type="button" className="mt-1 text-rose-400" aria-label={`Remove ${row.file.name}`} onClick={() => {
        row.controller.abort(); URL.revokeObjectURL(row.preview); update(current.current.filter(item => item.id !== row.id));
      }}>Remove</UiButton>
    </li>)}</ul>
    {error && <p role="alert" className="mt-2 text-xs text-rose-400">{error}</p>}
  </div>;
}
