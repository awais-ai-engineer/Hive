'use client';

import { Button as UiButton } from '@hive/ui';
import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { Icon, type IconName } from './icons';

/** A liquid lens can follow a pointer continuously; only release changes the data view. */
type ShifterProps<T extends string> = {
  label: string; current: T; items: { value: T; icon?: IconName; label: string; badge?: number }[];
  onTab: (value: T) => void; mode?: 'tabs' | 'filters';
};

export function SegmentedShifter<T extends string>({ className = '', ...props }: ShifterProps<T> & {className?: string}) {
  return <div className={`hive-segmented-shell ${className}`}><LiquidShifter {...props} /></div>;
}

export function LiquidShifter<T extends string>({ label, current, items, onTab, mode = 'tabs' }: ShifterProps<T>) {
  const list = useRef<HTMLDivElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const glass = useRef<HTMLSpanElement>(null);
  const reflection = useRef<HTMLSpanElement>(null);
  const previousTab = useRef<T | null>(null);
  const targetGeometry = useRef<{ left: number; width: number } | null>(null);
  const drag = useRef<{ pointerId: number; startX: number; startY: number; lensOffset: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const measureRef = useRef<(animate: boolean) => void>(() => {});
  const selector = '[data-liquid-option]';
  const stopMotion = () => [indicator.current, glass.current, reflection.current].forEach(element => element?.getAnimations().forEach(animation => animation.cancel()));
  const updateDrag = (event: PointerEvent<HTMLDivElement>) => {
    const root = list.current;
    const active = drag.current;
    if (!root || !active || active.pointerId !== event.pointerId) return;
    if (!active.moved && Math.abs(event.clientX - active.startX) < 6) return;
    if (!active.moved && Math.abs(event.clientY - active.startY) > Math.abs(event.clientX - active.startX)) return;
    if (!active.moved) { active.moved = true; stopMotion(); root.dataset.dragging = 'true'; }
    const bounds = root.getBoundingClientRect();
    if (event.clientX > bounds.right - 18) root.scrollLeft += 12;
    else if (event.clientX < bounds.left + 18) root.scrollLeft -= 12;
    const options = Array.from(root.querySelectorAll<HTMLButtonElement>(selector));
    if (!options.length) return;
    const centers = options.map(button => button.offsetLeft + button.offsetWidth / 2);
    const center = Math.max(centers[0], Math.min(centers.at(-1)!, event.clientX - bounds.left + root.scrollLeft - active.lensOffset));
    let right = centers.findIndex(value => value >= center);
    if (right < 0) right = centers.length - 1;
    const left = Math.max(0, right - 1);
    const progress = right === left ? 0 : (center - centers[left]) / (centers[right] - centers[left]);
    const width = options[left].offsetWidth + (options[right].offsetWidth - options[left].offsetWidth) * progress;
    const nearest = centers.reduce((best, value, index) => Math.abs(value - center) < Math.abs(centers[best] - center) ? index : best, 0);
    root.style.setProperty('--tab-left', `${center - width / 2}px`);
    root.style.setProperty('--tab-width', `${width}px`);
    root.dataset.previewIndex = String(nearest);
    options.forEach((button, index) => { if (index === nearest) button.dataset.preview = 'true'; else button.removeAttribute('data-preview'); });
    event.preventDefault();
  };
  function finishDrag(event: PointerEvent<HTMLDivElement>, cancel = false) {
    const root = list.current;
    const active = drag.current;
    if (!root || !active || event.pointerId !== active.pointerId) return;
    drag.current = null;
    const index = Number(root.dataset.previewIndex);
    delete root.dataset.dragging;
    delete root.dataset.previewIndex;
    root.querySelectorAll<HTMLElement>(selector).forEach(button => button.removeAttribute('data-preview'));
    if (!active.moved) return;
    // Keep the native click after pointer capture from selecting the drag origin.
    suppressClick.current = true;
    const next = !cancel && Number.isInteger(index) ? items[index]?.value : current;
    targetGeometry.current = null;
    if (next && next !== current) { onTab(next); root.querySelectorAll<HTMLButtonElement>(selector)[index]?.focus({preventScroll:true}); }
    else measureRef.current(true);
    event.preventDefault();
  }
  useLayoutEffect(() => {
    const root = list.current;
    const pill = indicator.current;
    if (!root || !pill) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const stop = () => [pill, glass.current, reflection.current].forEach(element => element?.getAnimations().forEach(animation => animation.cancel()));
    const measure = (animate: boolean) => {
      const active = root.querySelector<HTMLButtonElement>('[data-liquid-option][data-active="true"]');
      if (!active) { stop(); root.style.setProperty('--tab-visible', '0'); return; }
      const next = { left: active.offsetLeft, width: active.offsetWidth };
      if (drag.current?.moved) return;
      if (targetGeometry.current?.left === next.left && targetGeometry.current.width === next.width) return;
      // Sample the currently visible lens before cancelling, so a rapid retarget never snaps.
      const oldBox = pill.getBoundingClientRect();
      const old = { left: oldBox.left - root.getBoundingClientRect().left + root.scrollLeft, width: oldBox.width };
      const hadTarget = targetGeometry.current !== null || old.width > 0;
      stop();
      targetGeometry.current = next;
      root.style.setProperty('--tab-left', `${next.left}px`);
      root.style.setProperty('--tab-width', `${next.width}px`);
      root.style.setProperty('--tab-visible', '1');
      if (!hadTarget || !animate || motion.matches || old.width < 1) return;
      const distance = next.left + next.width / 2 - (old.left + old.width / 2);
      if (Math.abs(distance) < 1 && Math.abs(old.width - next.width) < 1) return;
      const direction = distance < 0 ? -1 : 1;
      const travel = Math.abs(distance);
      const stretch = Math.min(38, Math.max(12, travel * .28));
      const interpolate = (a: number, b: number, t: number) => a + (b - a) * t;
      const geometry = (progress: number, extra: number) => {
        // The leading edge accelerates first; the tail catches up into the final shape.
        const width = interpolate(old.width, next.width, progress) + extra;
        const center = interpolate(old.left + old.width / 2, next.left + next.width / 2, progress) + direction * extra * .16;
        const left = Math.max(0, Math.min(root.scrollWidth - width, center - width / 2));
        return { transform: `translateX(${left}px)`, width: `${width}px` };
      };
      const options = { duration: 520, easing: 'cubic-bezier(.18,.68,.25,1)' };
      pill.animate([
        { transform: `translateX(${old.left}px)`, width: `${old.width}px`, offset: 0 },
        { ...geometry(.32, stretch), offset: .30 },
        { ...geometry(.88, stretch * .65), offset: .62 },
        { ...geometry(1, 0), offset: .86 },
        { transform: `translateX(${next.left}px)`, width: `${next.width}px`, offset: 1 },
      ], options);
      glass.current?.animate([
        { transform: 'scaleY(1)', offset: 0 },
        { transform: 'scaleY(.84)', offset: .30 },
        { transform: 'scaleY(.94)', offset: .62 },
        { transform: 'scaleY(1.035)', offset: .86 },
        { transform: 'scaleY(1)', offset: 1 },
      ], options);
      reflection.current?.animate([
        { transform: `translateX(${-direction * 75}%)`, opacity: .15 },
        { opacity: .85, offset: .36 },
        { transform: `translateX(${direction * 85}%)`, opacity: 0 },
      ], options);
    };
    measureRef.current = measure;
    measure(previousTab.current !== null && previousTab.current !== current);
    previousTab.current = current;
    const observer = new ResizeObserver(() => measure(false));
    observer.observe(root);
    root.querySelectorAll(selector).forEach(item => observer.observe(item));
    const onMotion = () => { if (motion.matches) stop(); };
    motion.addEventListener('change', onMotion);
    return () => { observer.disconnect(); motion.removeEventListener('change', onMotion); };
  }, [current, items.length]);
  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    if (event.key === 'ArrowRight') next = (index + 1) % items.length;
    else if (event.key === 'ArrowLeft') next = (index + items.length - 1) % items.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else return;
    event.preventDefault();
    onTab(items[next].value);
    const target = list.current?.querySelectorAll<HTMLButtonElement>(selector)[next];
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  return <div ref={list} role={mode === 'tabs' ? 'tablist' : 'group'} aria-label={label} className={`hive-tab-scroll ${mode === 'filters' ? 'hive-filter-tabs' : ''}`}
    onPointerDown={event => {
      suppressClick.current = false;
      if (!event.isPrimary || event.button !== 0) return;
      const target = (event.target as Element).closest<HTMLButtonElement>(selector);
      const pill = indicator.current?.getBoundingClientRect();
      if (!target || target.dataset.active !== 'true' || !pill || !list.current) return;
      drag.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, lensOffset: event.clientX - (pill.left + pill.width / 2), moved: false };
      target.setPointerCapture(event.pointerId);
    }}
    onPointerMove={updateDrag} onPointerUp={event => finishDrag(event)} onPointerCancel={event => finishDrag(event, true)} onLostPointerCapture={event => finishDrag(event, true)}
    onClickCapture={event => { if (event.detail > 0 && suppressClick.current) { event.preventDefault(); event.stopPropagation(); suppressClick.current = false; } }}>
    <span ref={indicator} aria-hidden className="hive-tab-indicator"><span ref={glass} className="hive-tab-glass"><span ref={reflection} className="hive-tab-reflection" /></span></span>
    {items.map((item, index) => <UiButton key={item.value} type="button" role={mode === 'tabs' ? 'tab' : undefined}
      aria-selected={mode === 'tabs' ? current === item.value : undefined} aria-pressed={mode === 'filters' ? current === item.value : undefined}
      data-liquid-option="" data-active={current === item.value ? 'true' : 'false'} tabIndex={current === item.value ? 0 : -1} onKeyDown={event => navigate(event, index)} onClick={() => onTab(item.value)}
      className="flex items-center gap-2 text-sm font-medium">
      {item.icon && <Icon name={item.icon} size={16} className="hidden sm:block" />}{item.label}{!!item.badge && <span className="rounded-full bg-brand-soft px-1.5 text-[11px] font-semibold text-brand">{item.badge}</span>}
    </UiButton>)}
  </div>;
}

