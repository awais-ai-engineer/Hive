'use client';

import { Tooltip as UiTooltip } from '@hive/ui';

import { Button as UiButton } from '@hive/ui';

import { conversationAudible, playFocusMention, playSound, type SoundEvent } from '../lib/sounds';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../lib/auth';
import { Avatar } from './ui/avatar';
import { Icon, Logo } from './ui/icons';
import { useInstall } from '../lib/push';
import { DMS_CHANGED } from '../lib/dms';
import { socket } from '../lib/socket';
import { apiData } from '../lib/spaces';
import { useNotificationCount } from '../lib/notifications';
import { IconCount } from './ui/icon-count';
import { OPEN_SEARCH } from './search/search-palette';

export default function Nav() {
  const { user, focus, loading, logout } = useAuth();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unread, setUnread] = useState(0);
  const [menu, setMenu] = useState(false);
  const install = useInstall();
  const menuRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  const hiddenInHome = pathname?.startsWith('/home');
  const notifications = useNotificationCount(!hiddenInHome);

  // Total unread direct messages, refreshed on new DM activity and after reading.
  useEffect(() => {
    if (!user) { setUnread(0); return; }
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        apiData<{ items: { unread: number }[] }>('/api/me/unreads')
          .then(page => { if (active) setUnread(page.items.reduce((sum, item) => sum + item.unread, 0)); })
          .catch(() => {});
      }, 400);
    };
    // /home has its own unread badge and conversation model. Avoid the
    // duplicate background read from this hidden navigation header.
    if (!hiddenInHome) refresh();
    const notificationSound = (data: { id: string; type: string; sound?: boolean; channelId?: string; messageId?: string; actor?: { id: string } }) => {
      if (data.sound === false || data.actor?.id === user.id || !conversationAudible(data.channelId)) return;
      const mapping: Record<string, SoundEvent> = { dm: 'incoming', mention: 'mention', reply: 'reply', post_comment: 'reply', invite_accepted: 'invite_accepted' };
      const event = mapping[data.type];
      const soundId = data.messageId ? `message:${data.messageId}` : `notification:${data.id}`;
      if (event === 'mention' && focus?.allow_mentions && data.sound === true) playFocusMention(soundId);
      else if (event) playSound(event, undefined, soundId);
    };
    const reminderSound = (data: { id: string }) => playSound('deadline', undefined, `reminder:${data.id}`);
    const scheduledFailed = (data: { id: string }) => playSound('message_failed', undefined, `scheduled-failed:${data.id}`);
    const assignedSound = (data: { event: string; id: string }) => { if (data.event === 'task_assigned') playSound('task_assigned', undefined, data.id); };
    socket.on('audio:event', assignedSound);
    socket.on('reminder:due', reminderSound).on('scheduled:failed', scheduledFailed);
    socket.on('notification:new', notificationSound);
    if (!hiddenInHome) {
      socket.on('dm:activity', refresh).on('space:activity', refresh).on('spaces:updated', refresh).on('read:updated', refresh).on('connect', refresh);
      window.addEventListener(DMS_CHANGED, refresh);
    }
    return () => {
      active = false; clearTimeout(timer);
      socket.off('notification:new', notificationSound);
      socket.off('audio:event', assignedSound);
      socket.off('reminder:due', reminderSound).off('scheduled:failed', scheduledFailed);
      socket.off('dm:activity', refresh).off('space:activity', refresh).off('spaces:updated', refresh).off('read:updated', refresh).off('connect', refresh);
      window.removeEventListener(DMS_CHANGED, refresh);
    };
  }, [user, hiddenInHome, focus?.allow_mentions]);

  useEffect(() => { setMenu(false); }, [pathname]);
  useEffect(() => {
    if (!menu) return;
    const close = (event: MouseEvent) => { if (!menuRef.current?.contains(event.target as Node)) setMenu(false); };
    const esc = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [menu]);

  async function signOut() {
    setBusy(true);
    setError('');
    try { await logout(); router.push('/login'); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not log out.'); }
    finally { setBusy(false); }
  }

  if (pathname?.startsWith('/home')) return null;
  // Private management pages retain workspace identity instead of the public marketing header.
  const spaceRoute = pathname?.match(/^\/s\/([^/]+)\/(settings(?:\/apps)?|members)$/);
  const privatePage = user && (pathname === '/settings' || pathname === '/spaces/new' || pathname === '/communities/manage' || !!spaceRoute);
  if (privatePage) {
    const back = spaceRoute ? `/home?s=${encodeURIComponent(spaceRoute[1])}` : '/home';
    return <header className="hive-management-toolbar"><nav aria-label="Workspace navigation" className="hive-management-nav"><Link href={back} className="hive-management-brand" aria-label="Hive home"><Logo size={30}/><span className="hive-wordmark">Hive</span></Link><span className="hive-management-divider"/><Link href={back} className="hive-management-back"><Icon name="back" size={17}/><span>Back to HIVE</span></Link><span className="hive-management-breadcrumb">{pathname === '/settings' ? 'Your preferences' : pathname === '/spaces/new' ? 'Create a space' : spaceRoute?.[2] === 'members' ? 'Workspace members' : 'Workspace management'}</span><span className="ml-auto"/><Avatar name={user.username} src={user.avatar_url} size={32}/></nav></header>;
  }


  const link = (href: string, label: string) => {
    const active = pathname === href || (href !== '/' && pathname?.startsWith(`${href}/`)) || (href === '/feed' && pathname?.startsWith('/p/'));
    return <Link href={href} aria-current={active ? 'page' : undefined}
      className={`rounded-xl px-3 py-2 text-sm font-medium transition ${active ? 'bg-brand-soft text-brand' : 'text-white/65 hover:bg-[var(--surface-2)] hover:text-white'}`}>{label}</Link>;
  };
  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-surface sm:bg-surface/85 sm:backdrop-blur">
      <nav className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4" aria-label="Main navigation">
        <Link href={user ? '/home' : '/'} className="mr-3 flex items-center gap-2 text-xl font-extrabold tracking-tight"><Logo size={30} /><span className="hive-wordmark">Hive</span></Link>
        <div className="hidden items-center gap-1 sm:flex">
          {user && <Link href="/home" className="flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm font-medium text-white/65 transition hover:bg-[var(--surface-2)] hover:text-white">Home
            {unread > 0 && <span aria-label={`${unread} unread messages`} className="rounded-full bg-brand px-1.5 text-[11px] font-semibold leading-5 text-white">{unread > 99 ? '99+' : unread}</span>}
          </Link>}
          {user && link('/feed', 'Feed')}
          {user && link('/spaces', 'Explore')}
          {link('/guide', 'How it works')}
          {link('/policies', 'Help & policies')}
        </div>
        {!loading && <div className="ml-auto flex items-center gap-2 text-sm">
          {user ? <>
            <UiButton type="button" data-search-trigger aria-label="Search (Ctrl+K)" tooltip="Search (Ctrl+K)" onClick={() => window.dispatchEvent(new Event(OPEN_SEARCH))}
              className="rounded-xl p-2 text-white/65 hover:bg-[var(--surface-2)] hover:text-white"><Icon name="search" size={20} /></UiButton>
            <UiTooltip content="Notifications"><Link href="/home?view=inbox" aria-label={notifications ? `Notifications, ${notifications > 99 ? '99+' : notifications} unread` : 'Notifications'}
              className="relative rounded-xl p-2 text-white/65 hover:bg-[var(--surface-2)] hover:text-white"><IconCount count={notifications}><Icon name="bell" size={20} /></IconCount>
            </Link></UiTooltip>
            <Link href="/spaces/new" className="auth-button hidden h-10 sm:inline-flex"><Icon name="plus" size={16} />Create</Link>
            <div ref={menuRef} className="relative ml-1">
              <UiButton tooltip="Account menu" type="button" aria-label="Account menu" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(value => !value)} className="rounded-full">
                <Avatar name={user.username} src={user.avatar_url} size={36} /></UiButton>
              {menu && <div role="menu" className="card animate-in absolute right-0 z-40 mt-2 w-48 p-1 shadow-[var(--shadow-pop)]">
                {([[`/u/${user.username}`, 'Your profile'], ['/home?view=saved', 'Saved items'], ['/home?view=files', 'All files'], ['/settings', 'Settings'], ['/communities/manage', 'Manage communities'], ['/policies', 'Help & policies']] as const).map(([href, label]) =>
                  <Link key={href} role="menuitem" href={href} onClick={() => setMenu(false)} className="block rounded-lg px-3 py-2 text-sm hover:bg-[var(--surface-2)]">{label}</Link>)}
                {install && <UiButton type="button" role="menuitem" onClick={() => { setMenu(false); void install(); }} className="block w-full rounded-lg px-3 py-2 text-left justify-start text-sm hover:bg-[var(--surface-2)]">Install Hive</UiButton>}
                <UiButton type="button" role="menuitem" onClick={signOut} disabled={busy} className="block w-full rounded-lg px-3 py-2 text-left justify-start text-sm hover:bg-[var(--surface-2)] disabled:opacity-40">Log out</UiButton>
              </div>}
            </div>
          </> : <>
            <Link href="/login" className="rounded-xl px-3 py-2 font-medium text-white/70 hover:text-white">Log in</Link>
            <Link href="/signup" className="auth-button h-10">Sign up</Link>
          </>}
        </div>}
      </nav>
      {error && <p role="alert" className="pb-2 text-center text-sm text-rose-500">{error}</p>}
      {/* Phones: the main sections move to a bottom tab bar. */}
      <nav aria-label="Sections" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-white/10 bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden">
        {(user ? ([['/home', 'Home', 'home'], ['/feed', 'Feed', 'layers'], ['/spaces', 'Explore', 'compass'], [`/u/${encodeURIComponent(user.username)}`, 'You', 'users']] as const) : ([['/', 'Home', 'home'], ['/guide', 'Guide', 'file'], ['/policies', 'Policies', 'lock'], ['/login', 'Log in', 'users']] as const)).map(([href, label, icon]) => {
          const active = pathname === href || (href !== '/' && pathname?.startsWith(`${href}/`)) || (href === '/feed' && pathname?.startsWith('/p/')) || (label === 'You' && pathname === '/settings');
          return <Link key={href} href={href} aria-current={active ? 'page' : undefined}
            className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${active ? 'text-brand' : 'text-white/55'}`}>
            <Icon name={icon} size={22} />{label}{href === '/home' && unread > 0 && <span className="sr-only">{unread} unread</span>}
          </Link>;
        })}
      </nav>
    </header>
  );
}
