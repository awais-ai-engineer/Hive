'use client';

import { Button as UiButton } from '@hive/ui';

import { AskHive } from '../ai/ask-panel';
import { LiveHuddleBanner } from '../call/live-huddle-banner';
import { OPEN_SEARCH } from '../search/search-palette';
import { useT } from '../../lib/i18n';
import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { conversationTitle, type Conversation } from '../../lib/dms';
import { apiData, type Channel, type Member, type Space } from '../../lib/spaces';
import { LEVEL_LABELS, type NotifyLevel } from '../../lib/sidebar';
import { dayText, activeStatus } from '../../lib/status';
import { StatusMark } from '../ui/status-mark';
import { ChannelMembers } from './channel-members';
import { HuddleButton } from '../call/huddle-button';
import { PopupMenu } from './popup-menu';
import { Avatar } from '../ui/avatar';
import { Icon, type IconName } from '../ui/icons';
import { CatchUp } from '../ai/catch-up';
import { TranslateAllToggle } from '../ai/translate';
import { TimerBanner, TimerButton } from './disappearing';

export type ChatTab = 'messages' | 'posts' | 'docs' | 'todos' | 'files';

type Props = {
  onHome: () => void;
  title?: string;
  channel?: Channel | null;
  space?: Space | null;
  conversation?: Conversation | null;
  tab?: ChatTab;
  onTab?: (tab: ChatTab) => void;
  starred?: boolean;
  onStar?: () => void;
  level?: NotifyLevel;
  onLevel?: (level: NotifyLevel) => void;
  /** Called after the viewer leaves the open private channel. */
  onLeft?: () => void;
  /** Reload the open conversation after its disappearing-messages timer changed. */
  onTimerChanged?: () => void;
  onError?: (message: string) => void;
};

function Stack({ people, total, href }: { people: { id: string; username: string; avatar_url: string | null }[]; total: number; href?: string }) {
  const body = <span className="flex items-center">
    <span className="flex -space-x-2">{people.slice(0, 3).map(person => <span key={person.id} className="rounded-full ring-2 ring-[var(--surface)]">
      <Avatar name={person.username} src={person.avatar_url} size={30} /></span>)}</span>
    {total > 3 && <span className="-ml-2 flex h-[30px] min-w-[30px] items-center justify-center rounded-full bg-brand-soft px-1.5 text-xs font-semibold text-brand ring-2 ring-[var(--surface)]">+{total - 3}</span>}
  </span>;
  return href ? <Link href={href} aria-label={`${total} members`}>{body}</Link> : <span aria-label={`${total} people`}>{body}</span>;
}

/** Star and notification buttons for the open conversation. */
function Controls({ starred, onStar, level = 'all', onLevel }: Pick<Props, 'starred' | 'onStar' | 'level' | 'onLevel'>) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  if (!onStar && !onLevel) return null;
  const button = 'rounded-lg p-1.5 text-white/60 hover:bg-[var(--surface-2)] hover:text-white';
  return <div className="flex shrink-0 items-center">
    {onStar && <UiButton type="button" onClick={onStar} aria-pressed={!!starred} tooltip={starred ? 'Remove from starred' : 'Star this conversation to pin it at the top of your sidebar'}
      aria-label={starred ? 'Remove from starred' : 'Star this conversation'} className={`${button} ${starred ? '!text-amber-500' : ''}`}>
      <Icon name="star" size={18} fill={starred ? 'currentColor' : 'none'} /></UiButton>}
    {onLevel && <UiButton type="button" aria-haspopup="menu" aria-expanded={!!menu} tooltip={`Notifications: ${LEVEL_LABELS[level]}`} aria-label={`Notifications: ${LEVEL_LABELS[level]}`}
      onClick={event => { const box = event.currentTarget.getBoundingClientRect(); setMenu({ x: box.right - 256, y: box.bottom + 4 }); }} className={button}>
      <Icon name={level === 'all' ? 'bell' : 'bellOff'} size={18} /></UiButton>}
    {menu && onLevel && <PopupMenu at={menu} label="Notifications" onClose={() => setMenu(null)} items={[
      { heading: 'Notify me about' },
      ...(['all', 'mentions', 'nothing'] as NotifyLevel[]).map(value => ({ label: LEVEL_LABELS[value], checked: level === value, onSelect: () => onLevel(value) })),
    ]} />}
  </div>;
}

/** Sliding frosted-glass shifter with roving keyboard focus. Native scroll keeps mobile tabs usable. */
function ConversationTabs({ label, current, items, onTab }: {
  label: string; current: ChatTab; items: { value: ChatTab; icon: IconName; label: string }[]; onTab: (value: ChatTab) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const indicator = useRef<HTMLSpanElement>(null);
  const glass = useRef<HTMLSpanElement>(null);
  const reflection = useRef<HTMLSpanElement>(null);
  const previousTab = useRef<ChatTab | null>(null);
  const targetGeometry = useRef<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const root = list.current;
    const pill = indicator.current;
    if (!root || !pill) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const stop = () => [pill, glass.current, reflection.current].forEach(element => element?.getAnimations().forEach(animation => animation.cancel()));
    const measure = (animate: boolean) => {
      const active = root.querySelector<HTMLButtonElement>('[aria-selected="true"]');
      if (!active) { stop(); root.style.setProperty('--tab-visible', '0'); return; }
      const next = { left: active.offsetLeft, width: active.offsetWidth };
      if (targetGeometry.current?.left === next.left && targetGeometry.current.width === next.width) return;
      // Sample the currently visible lens before cancelling, so a rapid retarget never snaps.
      const oldBox = pill.getBoundingClientRect();
      const old = { left: oldBox.left - root.getBoundingClientRect().left + root.scrollLeft, width: oldBox.width };
      const hadTarget = targetGeometry.current !== null;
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
    measure(previousTab.current !== null && previousTab.current !== current);
    previousTab.current = current;
    const observer = new ResizeObserver(() => measure(false));
    observer.observe(root);
    root.querySelectorAll('[role=tab]').forEach(item => observer.observe(item));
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
    const target = list.current?.querySelectorAll<HTMLButtonElement>('[role=tab]')[next];
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  return <div ref={list} role="tablist" aria-label={label} className="hive-tab-scroll">
    <span ref={indicator} aria-hidden className="hive-tab-indicator"><span ref={glass} className="hive-tab-glass"><span ref={reflection} className="hive-tab-reflection" /></span></span>
    {items.map((item, index) => <UiButton key={item.value} type="button" role="tab" aria-selected={current === item.value}
      tabIndex={current === item.value ? 0 : -1} onKeyDown={event => navigate(event, index)} onClick={() => onTab(item.value)}
      className="flex items-center gap-2 text-sm font-medium">
      <Icon name={item.icon} size={16} className="hidden sm:block" />{item.label}
    </UiButton>)}
  </div>;
}

/** Top of the main area: what is open, who is in it, and the Messages/Posts tabs for space channels. */
export function ChatHeader({ onHome, title, channel, space, conversation, tab = 'messages', onTab, onLeft, onTimerChanged, onError, ...controls }: Props) {
  const { t } = useT();
  const [members, setMembers] = useState<Member[]>([]);
  const [panel, setPanel] = useState(false);
  useEffect(() => setPanel(false), [channel?.id]);
  useEffect(() => {
    if (!space || !channel) return;
    let active = true;
    apiData<{ items: Member[] }>(`/api/spaces/${encodeURIComponent(space.slug)}/members`)
      .then(page => { if (active) setMembers(page.items); }).catch(() => {});
    return () => { active = false; };
  }, [space?.slug, channel?.id]);

  const [expanded, setExpanded] = useState(false);
  useEffect(() => setExpanded(false), [channel?.id, conversation?.id]);
  const shell = 'conversation-heading mb-1 border-b border-white/10';
  const back = <UiButton type="button" className="chat-mobile-control" aria-label="Back to conversations" tooltip="Back to conversations" onClick={onHome}><Icon name="back" /></UiButton>;
  const mobileTools = <>
    <UiButton type="button" aria-label="Search (Ctrl+K)" tooltip="Search across Hive (Ctrl+K)" aria-haspopup="dialog" className="chat-mobile-control" onClick={() => window.dispatchEvent(new Event(OPEN_SEARCH))}><Icon name="search" /></UiButton>
    <UiButton type="button" className="chat-mobile-control" aria-label="Conversation options" tooltip="Conversation options" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}><Icon name="more" /></UiButton>
  </>;

  if (conversation) {
    const online = conversation.participants.filter(person => person.online).length;
    const partner = conversation.is_group ? null : conversation.participants[0];
    const away = partner ? activeStatus(partner).away : null;
    return <><header className={shell}><div className="conversation-title flex items-center gap-3 pb-3">
      {back}
      {conversation.is_group ? <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-soft font-semibold text-brand">{conversation.participants.length + 1}</span>
        : <Avatar name={conversation.participants[0]?.username ?? '?'} src={conversation.participants[0]?.avatar_url} size={40} online={!!conversation.participants[0]?.online} />}
      <div className="min-w-0 flex-1">
        <h1 className="flex items-center gap-1.5 truncate text-lg font-bold">{conversation.encrypted && <Icon name="lock" size={16} className="shrink-0 text-brand" aria-label="Secret conversation" />}{conversationTitle(conversation)}{partner && <StatusMark person={partner} className="text-base font-normal" />}</h1>
        <p className="text-xs text-white/55">{conversation.is_group ? `${conversation.participants.length + 1} members · ${online} online`
          : conversation.participants[0]?.online ? 'Active now' : 'Offline'}</p>
      </div>
      <HuddleButton channelId={conversation.id} title={conversationTitle(conversation)} ring />
      {mobileTools}
      <div className="conversation-options" data-expanded={expanded}>
        {onTimerChanged && !conversation.read_only && <TimerButton channelId={conversation.id} seconds={conversation.disappear_after} onChanged={onTimerChanged} onError={onError ?? (() => {})} />}
        <Controls {...controls} />
        <Stack people={conversation.participants} total={conversation.participants.length} />
      </div>
    </div>
      {onTab && <ConversationTabs label="Conversation views" current={tab} onTab={onTab} items={[
        { value: 'messages', icon: 'message', label: t('tabs.messages') },
        { value: 'docs', icon: 'file', label: t('tabs.docs') },
        { value: 'todos', icon: 'checkSquare', label: t('tabs.todos') },
        { value: 'files', icon: 'folder', label: t('tabs.files') },
      ]} />}
    </header>
    <LiveHuddleBanner channelId={conversation.id} title={conversationTitle(conversation)} />
    <TimerBanner seconds={conversation.disappear_after} />
    {!conversation.encrypted && <div className="mb-3 flex flex-wrap items-start gap-x-4 gap-y-2"><CatchUp channelId={conversation.id} /><TranslateAllToggle channelId={conversation.id} /></div>}
    {away && <p role="status" className="-mt-1 mb-3 rounded-xl bg-brand-soft px-3 py-2 text-sm">
      🌴 <strong>{partner?.username}</strong> is out of office until {dayText(away)}. They may reply late.</p>}</>;
  }

  if (channel && space) {
    return <><header className={shell}>
      <div className="conversation-title flex items-center gap-1 sm:gap-3">
        {back}
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-1.5 truncate text-lg font-bold">
            <Icon name={channel.type === 'voice' ? 'volume' : channel.is_private ? 'lock' : 'hash'} size={20} className="shrink-0 text-white/45" /><span className="truncate">{channel.name}</span></h1>
          {(channel.is_private || channel.topic) && <p className="truncate text-sm text-white/55">{channel.is_private && <span className="mr-2 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-medium text-brand">Private channel</span>}{channel.topic}</p>}
        </div>
        {channel.type !== 'voice' && <HuddleButton channelId={channel.id} title={`#${channel.name}`} ring />}
        {mobileTools}
        <div className="conversation-options" data-expanded={expanded}>
          {channel.type !== 'voice' && <AskHive spaceId={space.id} inline />}
          {channel.type !== 'voice' && onTimerChanged && (space.my_role === 'owner' || space.my_role === 'admin') && <TimerButton channelId={channel.id} seconds={channel.disappear_after} onChanged={onTimerChanged} onError={onError ?? (() => {})} />}
          <Controls {...controls} />
          {channel.is_private && <div className="relative">
            <UiButton type="button" onClick={() => setPanel(open => !open)} aria-expanded={panel} className="btn-ghost flex items-center gap-1.5 text-sm">
              <Icon name="users" size={15} />Members</UiButton>
            {panel && <ChannelMembers space={space} channel={channel} isAdmin={space.my_role === 'owner' || space.my_role === 'admin'}
              onLeft={() => { setPanel(false); onLeft?.(); }} />}
          </div>}
          <Stack people={members.map(member => member.user)} total={space.member_count} href={`/s/${space.slug}/members`} />
        </div>
      </div>
      {onTab && channel.type !== 'voice' && <ConversationTabs label="Channel views" current={tab} onTab={onTab} items={[
        { value: 'messages', icon: 'message', label: t('tabs.messages') },
        { value: 'posts', icon: 'layers', label: t('tabs.posts') },
        { value: 'docs', icon: 'file', label: t('tabs.docs') },
        { value: 'todos', icon: 'checkSquare', label: t('tabs.todos') },
        { value: 'files', icon: 'folder', label: t('tabs.files') },
      ]} />}
    </header>
    {channel.type !== 'voice' && <LiveHuddleBanner channelId={channel.id} title={`#${channel.name}`} />}
    {channel.type !== 'voice' && <TimerBanner seconds={channel.disappear_after} />}
    {channel.type !== 'voice' && <div className="mb-3 flex flex-wrap items-start gap-x-4 gap-y-2"><CatchUp channelId={channel.id} /><TranslateAllToggle channelId={channel.id} /></div>}</>;
  }

  return <header className={`${shell} flex items-center gap-3 pb-3`}>
    <h1 className="text-lg font-bold">{title}</h1>
  </header>;
}
