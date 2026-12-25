'use client';

import { useRef, useState } from 'react';
import type { Attachment } from '@hive/shared';
import { Button as UiButton } from '@hive/ui';
import { API_URL } from '../lib/api';
import styles from './message-image-stack.module.css';

export function isStackableImage(file: Attachment) {
  return file.kind === 'image' && Boolean(file.url) && !file.viewOnce;
}
const url = (file: Attachment) => /^https?:\/\//.test(file.url) ? file.url : `${API_URL}${file.url}`;

/** One compact stack for ordinary image attachments; view-once media never enters the gallery. */
export function MessageImageStack({ files }: { files: Attachment[] }) {
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const pics = files.filter(isStackableImage);
  if (pics.length < 2) return null;
  const current = pics[Math.min(index, pics.length - 1)];
  const move = (step: number) => setIndex(value => (value + step + pics.length) % pics.length);
  return <div className={styles.container}>
    <UiButton ref={trigger} type="button" className={styles.stack} aria-label={`Open ${pics.length} images`} onClick={() => { setIndex(0); setOpen(true); dialog.current?.showModal(); }}>
      <span className={styles.layers} aria-hidden>
        {pics.slice(0, 3).map((file, i) => <img key={file.id} src={url(file)} alt="" loading="lazy" className={styles.layer} data-layer={i} />)}
      </span>
      <span className={styles.count}><svg width="14" height="14" viewBox="0 0 20 20" fill="none" aria-hidden><rect x="4" y="5" width="12" height="11" rx="2" stroke="currentColor" strokeWidth="1.5"/><path d="M7 2.8h7.5a3.4 3.4 0 0 1 3.4 3.4v6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/><path d="m6 13 3-3 2.2 2.1 1.8-1.5 2 2.4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>{pics.length} photos</span>
    </UiButton>
    <dialog ref={dialog} aria-label="Image gallery" className={styles.dialog}
      onClose={() => { setOpen(false); trigger.current?.focus({ preventScroll: true }); }}
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
      onKeyDown={event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); move(event.key === 'ArrowLeft' ? -1 : 1); } }}>
      {open && <div className={styles.viewer}>
        <header className={styles.top}><span aria-live="polite">{Math.min(index, pics.length - 1) + 1} of {pics.length}</span><span className={styles.filename}>{current.filename}</span><UiButton type="button" aria-label="Close image gallery" onClick={() => dialog.current?.close()} autoFocus>×</UiButton></header>
        <div className={styles.stage}><UiButton type="button" className={styles.prev} aria-label="Previous image" onClick={() => move(-1)}>‹</UiButton><img key={current.id} className={styles.full} src={url(current)} alt={current.filename} /><UiButton type="button" className={styles.next} aria-label="Next image" onClick={() => move(1)}>›</UiButton></div>
        <div className={styles.footer}><div className={styles.thumbnails}>{pics.map((file, i) => <UiButton key={file.id} type="button" aria-label={`View image ${i + 1}: ${file.filename}`} aria-current={i === index ? 'true' : undefined} onClick={() => setIndex(i)}><img src={url(file)} alt="" /></UiButton>)}</div><a href={url(current)} target="_blank" rel="noreferrer">Open original ↗</a></div>
      </div>}
    </dialog>
  </div>;
}
