'use client';
import { Button } from '@hive/ui';
import { useState } from 'react';
import { calls } from '../../lib/call';
import { currentUserId } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { incomingInvitation, respondInvitation, useInvitations } from '../../lib/call-invitations';
import { requestError } from '../../lib/spaces';
import { stopRing } from '../../lib/sounds';
import { Avatar } from '../ui/avatar';

/** Authoritative, recoverable invitation UI. Route changes never own or resolve a call. */
export function IncomingCall({ titleFor, onAccept }: { titleFor: (channelId: string, caller: string) => string; onAccept?: (channelId: string) => void }) {
  const rows = useInvitations(); const user = currentUserId(); const { focus } = useAuth();
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const row = !focus ? incomingInvitation(rows, user) : undefined;
  if (!row) return error ? <p role="alert" className="card fixed bottom-20 right-4 z-[60] max-w-xs p-3 text-sm text-rose-500">{error}<Button type="button" className="btn-ghost" onClick={() => setError('')}>Dismiss</Button></p> : null;
  const person = row.from;
  async function decline() {
    setBusy(true); setError('');
    try { await respondInvitation(row!.invitationId, 'declined'); }
    catch (cause) { setError(requestError(cause)); } finally { setBusy(false); }
  }
  async function accept() {
    setBusy(true); setError(''); stopRing(row!.invitationId);
    try {
      // Server acceptance reserves the device and stops every other recipient tab's ringtone.
      await respondInvitation(row!.invitationId, 'accepted');
      onAccept?.(row!.channelId);
      await calls.join(row!.channelId, titleFor(row!.channelId, row!.from.displayName ?? row!.from.username), row!.invitationId);
      if (calls.getState().channelId === row!.channelId && calls.getState().status !== 'idle' && calls.getState().status !== 'error') calls.setStageOpen(true);
      else await respondInvitation(row!.invitationId, 'declined');
    } catch (cause) { setError(requestError(cause)); } finally { setBusy(false); }
  }
  return <section role="alertdialog" aria-label="Incoming huddle" className="card on-surface fixed bottom-20 right-4 z-[60] w-[min(92vw,320px)] p-4 sm:bottom-4">
    <div className="flex items-center gap-3"><Avatar name={person?.displayName ?? person?.username ?? 'Huddle'} src={person?.avatarUrl} size={36} /><div className="min-w-0"><p className="truncate text-sm font-semibold">{person?.displayName ?? person?.username ?? 'Conversation Huddle'}</p><p className="text-xs text-white/60">Incoming Huddle invitation</p></div></div>
    {row.channelName && <p className="mt-2 truncate text-xs text-white/60">{row.channelName}</p>}
    <p className="mt-2 text-xs text-white/60">Sound needs permission from your browser. You can still join or decline here.</p>
    {error && <p role="alert" className="mt-2 text-xs text-rose-500">{error}</p>}
    <div className="mt-3 flex justify-end gap-2"><Button disabled={busy} type="button" className="btn-ghost" onClick={() => void decline()}>Decline</Button><Button disabled={busy} type="button" className="auth-button !w-auto" onClick={() => void accept()}>Join</Button></div>
  </section>;
}

/** Caller progress belongs inside the active Huddle, never in a floating invitation card. */
export function OutgoingHuddleStatus({channelId}: {channelId: string | null}) {
  const user = currentUserId();
  const rows = useInvitations();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const row = channelId && user ? rows.find(item => item.channelId === channelId &&
    item.caller === user && ['ringing','accepted','connecting'].includes(item.status) && item.expiresAt > Date.now()) : undefined;
  if (!row) return null;
  async function cancel() {
    setPending(true); setError('');
    try { await respondInvitation(row!.invitationId,'cancelled'); }
    catch (cause) { setError(requestError(cause)); }
    finally { setPending(false); }
  }
  const waiting = row.status === 'ringing';
  return <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-[rgb(255_255_255/0.12)] px-2.5 py-1.5 text-xs">
    <span role="status" aria-label="Huddle invitation progress" className="min-w-0 flex-1 opacity-80">{waiting ? 'Invitation sent · waiting for participants' : 'Participant accepted · connecting'}</span>
    <Button type="button" disabled={pending} onClick={() => void cancel()} className="rounded-md px-2 py-1 text-xs font-medium hover:bg-[rgb(255_255_255/0.10)]">Cancel invitation</Button>
    {error && <p role="alert" className="w-full text-xs text-rose-300">{error}</p>}
  </div>;
}
