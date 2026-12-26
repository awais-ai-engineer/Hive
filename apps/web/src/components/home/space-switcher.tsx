"use client";

import { AlertDialog, Switch as UiSwitch, Button as UiButton, DropdownMenu, Sheet } from '@hive/ui';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { apiData, requestError, SPACES_CHANGED, type Space } from '../../lib/spaces';
import { Icon } from '../ui/icons';
import { SpaceIcon } from './space-tiles';

/** Shared membership menu for the desktop heading and the selected mobile tile. */
export function SpaceSwitcher({ current, onOpenSwitcher, spaces = [], onSwitch, stripOpen, onToggleStrip, menuTrigger }: {
  /** The current membership, or null when the account has no spaces. */
  current: Space | null;
  /** Opens the space switcher strip. */
  onOpenSwitcher?: () => void;
  /** Reuse the selected workspace tile in the existing mobile navigation sheet. */
  menuTrigger?: ReactNode;
  /** Every space the account belongs to, for the "Switch to" list. */
  spaces?: Space[];
  onSwitch?: (slug: string) => void;
  /** Whether the spaces strip is showing, and the control that toggles it. */
  stripOpen?: boolean;
  onToggleStrip?: () => void;
}) {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  const [notifications, setNotifications] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const manage = current?.my_role === 'owner' || current?.my_role === 'admin';
  const trigger = menuTrigger ?? <UiButton type="button" aria-label={current ? `Current space: ${current.name}` : 'No space yet'} aria-current={current ? 'page' : undefined} className={`rail-current-trigger ${current ? 'space-current' : ''}`} disabled={!current}>
    {current ? <SpaceIcon space={current} /> : <Icon name="layers" size={20} />}
  </UiButton>;

  async function leave() {
    if (!current) return;
    setBusy(true); setError('');
    try {
      await apiData(`/api/spaces/${encodeURIComponent(current.slug)}/members/me`, { method: 'DELETE' });
      try { localStorage.removeItem('hive:last-space'); } catch { /* storage unavailable */ }
      window.dispatchEvent(new Event(SPACES_CHANGED));
      setLeaving(false); router.replace('/home');
    } catch (cause) { setError(requestError(cause)); throw cause; }
    finally { setBusy(false); }
  }
  async function mute() {
    if (!current) return;
    setBusy(true); setError('');
    try {
      await apiData(`/api/me/spaces/${encodeURIComponent(current.slug)}`, { method: 'PATCH', body: JSON.stringify({ muted: !current.muted }) });
      window.dispatchEvent(new Event(SPACES_CHANGED)); setNotifications(false);
    } catch (cause) { setError(requestError(cause)); }
    finally { setBusy(false); }
  }

  return <>
    <div className="contents">
    <DropdownMenu label="Space menu" trigger={trigger} triggerTooltip={current?.name} header={<><strong>{current?.name ?? 'No space yet'}</strong>{current && <span className="ui-menu-subtitle">{current.member_count} {current.member_count === 1 ? 'member' : 'members'}</span>}</>}
      items={[
        { label: 'Members', disabled: !current, onSelect: () => current && router.push(`/s/${current.slug}/members`) },
        { label: 'Invite people', disabled: !current || !manage, onSelect: () => current && router.push(`/s/${current.slug}/settings#invites`) },
        { label: 'Space settings', disabled: !current || !manage, onSelect: () => current && router.push(`/s/${current.slug}/settings`) },
        { label: 'Notification preferences', disabled: !current, onSelect: () => { setError(''); setNotifications(true); } },
        { separator: true, label: '' },
        { label: 'Switch to', disabled: spaces.length < 2 || !onSwitch, children: spaces.map(space => ({
          label: `${space.slug === current?.slug ? '✓ ' : ''}${space.name}${space.kind === 'community' ? ' · community' : ''}`, disabled: space.slug === current?.slug, onSelect: () => onSwitch?.(space.slug) })) },
        { label: 'Switch space', disabled: spaces.length < 2 || (!onToggleStrip && !onOpenSwitcher), onSelect: () => onOpenSwitcher?.() },
        { label: 'Browse communities', onSelect: () => router.push('/spaces') },
        { label: 'Add a space', children: [
          { label: 'Create a work space', onSelect: () => router.push('/spaces/new?type=workspace') },
          { label: 'Create a community', onSelect: () => router.push('/spaces/new?type=community') },
          { label: 'Join with invite link', onSelect: () => window.dispatchEvent(new Event('hive:join-invite')) },
        ] },
        { separator: true, label: '' },
        { label: 'Sign out of this space', disabled: !current, danger: true, onSelect: () => { setError(''); setLeaving(true); } },
      ]} />

    </div>
    <AlertDialog open={leaving} onOpenChange={setLeaving} title="Sign out of this space"
      description={current?.my_role === 'owner' ? 'Transfer ownership in space settings before signing out of this space.' : `Leave ${current?.name ?? 'this space'}? You will need to join again to access its conversations.`}
      danger={current?.my_role !== 'owner'} confirmLabel={current?.my_role === 'owner' ? 'Space settings' : 'Sign out of this space'}
      onConfirm={() => current?.my_role === 'owner' ? router.push(`/s/${current.slug}/settings`) : leave()}>{error && <p role="alert" className="ui-error">{error}</p>}</AlertDialog>
    <Sheet open={notifications} onOpenChange={setNotifications} title="Notification preferences" center description={`Choose activity notifications for ${current?.name ?? 'this space'}. Mentions remain visible when muted.`}>
      {error && <p role="alert" className="mb-3 text-sm text-rose-500">{error}</p>}
      <label className="flex w-full items-center justify-between gap-4 rounded-xl p-3"><span>Mute space activity</span><UiSwitch aria-label="Mute space activity" checked={current?.muted ?? false} disabled={busy} onCheckedChange={() => void mute()} /></label>
      <UiButton className="btn-ghost mt-3 min-h-11 w-full justify-center" onClick={() => router.push('/settings?section=notifications')}>All notification settings</UiButton>
    </Sheet>
  </>;
}
