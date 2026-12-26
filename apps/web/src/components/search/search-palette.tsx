'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '../../lib/auth';
import { SearchPanel } from './search-panel';

export const OPEN_SEARCH = 'hive:search';

/** Ctrl/Cmd+K command palette. Anything can open it with `window.dispatchEvent(new Event(OPEN_SEARCH))`. */
export function SearchPalette() {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const before = useRef<HTMLElement | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const source = useRef<DOMRect | null>(null);

  useEffect(() => {
    if (!user) return;
    const show = () => {
      if (!box.current) {
        before.current = document.activeElement as HTMLElement | null;
        const trigger = before.current?.closest<HTMLElement>('[data-search-trigger]') ?? document.querySelector<HTMLElement>('.workspace-toolbar-search');
        source.current = trigger?.getBoundingClientRect() ?? null;
      }
      setClosing(false);
      setOpen(true);
    };
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); show(); }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_SEARCH, show);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener(OPEN_SEARCH, show); };
  }, [user]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); setClosing(true); return; }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(box.current?.querySelectorAll<HTMLElement>('input, button, select, a[href]') ?? []).filter(item => !item.hasAttribute('disabled'));
      if (!focusable.length) return;
      const first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !box.current) return;
    const field = box.current.querySelector<HTMLElement>('[data-search-morph-field]');
    const icon = box.current.querySelector<SVGElement>('[data-search-morph-icon]');
    const origin = source.current;
    if (!field || !icon || !origin || origin.width === 0) return;
    const target = field.getBoundingClientRect();
    const iconWidth = icon.getBoundingClientRect().width;
    field.style.setProperty('--search-x', `${origin.left - target.left}px`);
    field.style.setProperty('--search-y', `${origin.top + (origin.height - target.height) / 2 - target.top}px`);
    field.style.setProperty('--search-scale', String(Math.max(.04, Math.min(1, origin.width / target.width))));
    const oldIcon = before.current?.closest<HTMLElement>('[data-search-trigger]')?.querySelector('svg')?.getBoundingClientRect();
    const cx = oldIcon ? oldIcon.left + oldIcon.width / 2 : origin.left + Math.min(22, origin.width / 2);
    const cy = oldIcon ? oldIcon.top + oldIcon.height / 2 : origin.top + origin.height / 2;
    icon.style.setProperty('--search-icon-x', `${cx - (target.left + 12 + iconWidth / 2)}px`);
    icon.style.setProperty('--search-icon-y', `${cy - (target.top + target.height / 2)}px`);
  }, [open]);

  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => {
      setOpen(false);
      setClosing(false);
      before.current?.focus();
    }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 270);
    return () => window.clearTimeout(timer);
  }, [closing]);

  function close() { setClosing(true); }
  if (!open || !user) return null;
  return <div data-closing={closing} className="search-overlay fixed inset-0 z-50 flex items-start justify-center bg-[rgb(0_0_0/0.5)] p-3 pt-[8vh]" onMouseDown={event => { if (event.target === event.currentTarget) close(); }}>
    <div ref={box} role="dialog" aria-modal="true" aria-label="Search" className="card w-full max-w-2xl p-4 shadow-[var(--shadow-pop)]">
      <SearchPanel variant="palette" onDone={close} />
    </div>
  </div>;
}
