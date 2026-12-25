'use client';

import { Button as UiButton } from '@hive/ui';
import { useRef, useState, type Ref, type CSSProperties, type PointerEvent } from 'react';
import { Icon } from './ui/icons';
import styles from './composer.module.css';

const TRAVEL = 78;
const THRESHOLD = 48;
const SLOP = 7;

/**
 * One real Send control. Clicking or activating by keyboard submits normally.
 * A deliberate leftward swipe opens scheduling; partial/cancelled swipes never send.
 */
export function SendGesture({ buttonRef, label, disabled, canSchedule, scheduleOpen, scheduleUnavailable, onSchedule }: {
  buttonRef: Ref<HTMLButtonElement>; label: string; disabled: boolean; canSchedule: boolean; scheduleOpen: boolean;
  scheduleUnavailable?: boolean; onSchedule: () => void;
}) {
  const [distance, setDistance] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [armed,setArmed] = useState(false);
  const pointer = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const skipClick = useRef(false);
  const open = () => { if (canSchedule && !disabled) onSchedule(); };
  function reset(event: PointerEvent<HTMLButtonElement>, cancelled = false) {
    const gesture = pointer.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    pointer.current = null;
    setDistance(0); setDragging(false); setArmed(false);
    const dx = gesture.x - event.clientX, dy = Math.abs(gesture.y - event.clientY);
    const moved = gesture.moved || Math.hypot(dx,dy) > SLOP;
    if (cancelled || moved) {
      skipClick.current = true;
      if (!cancelled && canSchedule && dx >= THRESHOLD && dy <= 38 && dx > dy * 1.4) open();
      event.preventDefault();
    }
  }
  return <div className={styles.sendGroup} data-dragging={dragging || undefined} data-armed={armed || undefined} style={{ '--send-drag': `${distance}px` } as CSSProperties}>
    {canSchedule && <span className={styles.sendTrack} aria-hidden><span><Icon name="clock" size={16} /></span><span className={styles.sendTrackText}>Schedule</span></span>}
    <UiButton ref={buttonRef} type="submit" aria-label={label} aria-expanded={canSchedule ? scheduleOpen : undefined}
      aria-keyshortcuts={canSchedule ? 'Alt+Enter Shift+F10' : undefined}
      tooltip={canSchedule ? 'Click to send · Drag left or press Alt+Enter to schedule' : scheduleUnavailable ? 'View-once messages cannot be scheduled' : label} disabled={disabled}
      className={`${styles.sendGesture} flex h-9 items-center gap-1.5 rounded-lg bg-brand px-2.5 sm:px-4 text-sm font-semibold text-[var(--on-brand)] hover:bg-brand-strong disabled:bg-[var(--surface-2)] disabled:text-[var(--muted)]`}
      data-schedulable={canSchedule || undefined}
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0 || disabled) return;
        skipClick.current = false;
        pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={event => {
        const gesture = pointer.current;
        if (!gesture || gesture.id !== event.pointerId) return;
        const dx = gesture.x - event.clientX, dy = Math.abs(gesture.y - event.clientY);
        if (Math.hypot(dx, dy) > SLOP) gesture.moved = true;
        if (!gesture.moved) return;
        setArmed(canSchedule && dx >= THRESHOLD && dy <= 38 && dx > dy * 1.4);
        setDragging(canSchedule && dx > SLOP && dx > dy);
        setDistance(canSchedule && dx > dy ? Math.max(0,Math.min(TRAVEL,dx)) : 0);
        event.preventDefault();
      }}
      onPointerUp={event => reset(event)}
      onPointerCancel={event => reset(event,true)}
      onLostPointerCapture={event => reset(event,true)}
      onClick={event => { if (skipClick.current && event.detail > 0) { skipClick.current = false; event.preventDefault(); event.stopPropagation(); } }}
      onContextMenu={event => { if (canSchedule) { event.preventDefault(); open(); } }}
      onKeyDown={event => {
        if (canSchedule && ((event.altKey && event.key === 'Enter') || (event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu')) {
          event.preventDefault(); event.stopPropagation(); open();
        }
        if (event.key === 'Escape' && pointer.current) { pointer.current = null; skipClick.current = true; setDragging(false); setDistance(0); setArmed(false); }
      }}>
      <Icon name={armed ? 'clock' : 'send'} size={15} />
      <span className="hidden sm:inline">{armed ? 'Schedule' : label}</span>
    </UiButton>
  </div>;
}
