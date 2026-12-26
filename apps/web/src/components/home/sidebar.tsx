'use client';

import { Tooltip as UiTooltip } from '@hive/ui';

import { Input as UiInput, Button as UiButton, DropdownMenu, confirmAction as UiConfirm } from '@hive/ui';

import { useT } from '../../lib/i18n';
import Link from 'next/link';
import { useState, type Dispatch, type MouseEvent as ReactMouseEvent, type SetStateAction } from 'react';
import { conversationTitle, type Conversation } from '../../lib/dms';
import { badge } from '../../lib/home';
import { LEVEL_LABELS, sidebarApi, type BuiltInSection, type CustomSection, type NotifyLevel, type SidebarData } from '../../lib/sidebar';
import { requestError, type Channel, type Space } from '../../lib/spaces';
import { useDraftChannels } from '../../lib/composer-drafts';
import { Avatar } from '../ui/avatar';
import { Icon, type IconName } from '../ui/icons';
import { StatusMark } from '../ui/status-mark';
import { presenceStatus, presenceLabel } from '../../lib/status';
import { CallBar } from '../call/call-bar';
import { HuddlesSection } from './sidebar-extras';
import { calls } from '../../lib/call';
import { useHuddles } from '../../lib/huddles';
import { CreateChannelDialog } from './create-channel-dialog';
import { NewConversation } from './new-conversation';
import { PopupMenu, type MenuItem } from './popup-menu';
import { SectionDialog } from './section-dialog';
import { SpaceSwitcher } from './space-switcher';

type Props = {
  spaces: Space[];
  space: Space | null;
  channels: Channel[];
  conversations: Conversation[];
  selected: string | null;
  view: string | null;
  toolTab?: string | null;
  unreadTotal: number;
  threadsUnread: number;
  data: SidebarData;
  /** Shows a change at once; `onChanged` then fetches the saved state. */
  update: Dispatch<SetStateAction<SidebarData>>;
  onChanged: () => void;
  onSwitchSpace: (slug: string) => void;
  onOpenSwitcher: () => void;
  onNewHuddle: () => void;
  switcherOpen?: boolean;
  onToggleSwitcher?: () => void;
  onOpen: (id: string) => void;
  /** A conversation was just started: show it right away, before any list refresh. */
  onConversation?: (conversation: Conversation) => void;
  onView: (view: 'unreads' | 'threads' | 'directory' | 'drafts' | 'saved' | 'files') => void;
  onBrowseChannels: () => void;
  onChannelCreated: (channel: Channel) => void;
};

type Entry = { id: string; kind: 'channel' | 'group' | 'dm'; label: string; unread: number; channel?: Channel; conversation?: Conversation };
type Menu = { x: number; y: number; items: MenuItem[]; label: string };
type Dialog = { mode: 'new'; moveId?: string } | { mode: 'rename'; section: CustomSection } | null;

function Count({ value }: { value: number }) {
  if (!value) return null;
  return <span aria-label={`${value} unread`} className="hive-sidebar-count ml-auto shrink-0 rounded-full bg-[var(--brand)] px-1.5 text-[11px] font-semibold leading-5" style={{ color: 'var(--on-brand)' }}>{badge(value)}</span>;
}

function NavItem({ icon, label, active, count, onClick, href }: {
  icon: IconName; label: string; active?: boolean; count?: number; onClick?: () => void; href?: string;
}) {
  const body = <><Icon name={icon} size={17} className="shrink-0 opacity-80" /><span className="truncate">{label}</span><Count value={count ?? 0} /></>;
  const style = `hive-sidebar-shortcut flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left justify-start text-[14px] transition ${active ? 'hive-sidebar-selected font-semibold' : 'text-white/80 hover:bg-white/10 hover:text-white'}`;
  return <li>{href ? <Link href={href} className={style} aria-current={active ? "page" : undefined}>{body}</Link> : <UiButton type="button" tooltipSide="right" tooltip={count ? `${label} · ${count} unread` : label} onClick={onClick} className={style} aria-current={active ? 'page' : undefined}>{body}</UiButton>}</li>;
}

const hint = (text: string) => <li className="px-2.5 py-0.5 text-xs text-white/50">{text}</li>;

/** Workspace shortcuts and conversations. */
export function Sidebar(props: Props) {
  const { t } = useT();
  const { space, channels, conversations, selected, view, data } = props;
  const [creatingChannel, setCreatingChannel] = useState(false);
  const [composing, setComposing] = useState(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState('');
  const huddles = useHuddles();
  const drafts = useDraftChannels();

  const role = space?.my_role;
  const isAdmin = role === 'owner' || role === 'admin';
  const collapsed = (key: string) => data.collapsed.includes(key);

  async function run(action: () => Promise<unknown>) {
    setError('');
    try { await action(); } catch (cause) { setError(requestError(cause)); }
    props.onChanged();
  }

  // Entries and which section each one lives in ----------------------------------------------
  const entries: Entry[] = [
    ...channels.map((channel): Entry => ({ id: channel.id, kind: 'channel', label: channel.name, unread: channel.unread, channel })),
    ...conversations.map((item): Entry => ({ id: item.id, kind: item.is_group ? 'group' : 'dm', label: conversationTitle(item), unread: item.unread, conversation: item })),
  ];
  const [filter, setFilter] = useState('');
  const term = filter.trim().replace(/^#/, '').toLowerCase();
  const matches = term ? entries.filter(entry => entry.label.toLowerCase().includes(term)) : [];
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const starred = data.stars.map(id => byId.get(id)).filter((entry): entry is Entry => !!entry);
  const placed = new Set(starred.map(entry => entry.id));
  const custom = data.sections.filter(section => section.space_id === null || section.space_id === space?.id).map(section => {
    const items = section.channel_ids.map(id => byId.get(id)).filter((entry): entry is Entry => !!entry && !placed.has(entry.id));
    items.forEach(entry => placed.add(entry.id));
    return { section, items };
  });
  const rest = (kind: Entry['kind']) => entries.filter(entry => entry.kind === kind && !placed.has(entry.id));

  // Actions ---------------------------------------------------------------------------------
  function toggleBuiltIn(key: BuiltInSection) {
    const now = !collapsed(key);
    props.update(current => ({ ...current, collapsed: now ? [...current.collapsed, key] : current.collapsed.filter(item => item !== key) }));
    void run(() => sidebarApi.setCollapsed(key, now));
  }
  function toggleCustom(section: CustomSection) {
    props.update(current => ({ ...current, sections: current.sections.map(item => item.id === section.id ? { ...item, collapsed: !item.collapsed } : item) }));
    void run(() => sidebarApi.updateSection(section.id, { collapsed: !section.collapsed }));
  }
  function setStar(entry: Entry, on: boolean) {
    props.update(current => ({ ...current, stars: on ? [...current.stars, entry.id] : current.stars.filter(id => id !== entry.id) }));
    void run(() => (on ? sidebarApi.star(entry.id) : sidebarApi.unstar(entry.id)));
  }
  function setLevel(entry: Entry, level: NotifyLevel) {
    props.update(current => {
      const prefs = { ...current.prefs };
      if (level === 'all') delete prefs[entry.id]; else prefs[entry.id] = level;
      return { ...current, prefs };
    });
    void run(() => sidebarApi.setLevel(entry.id, level));
  }
  function moveSection(section: CustomSection, direction: -1 | 1) {
    const visible = custom.map(item => item.section.id);
    const from = visible.indexOf(section.id);
    const target = visible[from + direction];
    if (target === undefined) return;
    const all = data.sections.map(item => item.id);
    const a = all.indexOf(section.id); const b = all.indexOf(target);
    [all[a], all[b]] = [all[b], all[a]];
    props.update(current => ({ ...current, sections: all.map(id => current.sections.find(item => item.id === id)!) }));
    void run(() => sidebarApi.orderSections(all));
  }
  async function removeSection(section: CustomSection) {
    if (!await UiConfirm(`Delete the section "${section.name}"? Its channels go back to their usual place; nothing else is deleted.`)) return;
    void run(() => sidebarApi.deleteSection(section.id));
  }

  // Menus -----------------------------------------------------------------------------------
  function openMenu(point: { x: number; y: number }, label: string, items: MenuItem[]) { setMenu({ ...point, label, items }); }
  function entryMenu(entry: Entry): MenuItem[] {
    const isStarred = data.stars.includes(entry.id);
    const level = data.prefs[entry.id] ?? 'all';
    const homes = data.sections.filter(section => section.space_id === null || (entry.kind === 'channel' && section.space_id === space?.id));
    const inSection = homes.find(section => section.channel_ids.includes(entry.id));
    return [
      { label: isStarred ? 'Remove from starred' : 'Star this conversation', icon: 'star', onSelect: () => setStar(entry, !isStarred) },
      { separator: true },
      { heading: 'Move to section' },
      { label: 'Default section', checked: !inSection, onSelect: () => { if (inSection) void run(() => sidebarApi.moveOut(entry.id)); } },
      ...homes.map((section): MenuItem => ({
        label: `${section.emoji ?? ''} ${section.name}`.trim(), checked: inSection?.id === section.id,
        onSelect: () => { if (inSection?.id !== section.id) void run(() => sidebarApi.moveTo(section.id, entry.id)); },
      })),
      { label: 'New section…', icon: 'plus', onSelect: () => setDialog({ mode: 'new', moveId: entry.id }) },
      { separator: true },
      { heading: 'Notifications' },
      ...(['all', 'mentions', 'nothing'] as NotifyLevel[]).map((value): MenuItem => ({ label: LEVEL_LABELS[value], checked: level === value, onSelect: () => setLevel(entry, value) })),
    ];
  }
  const sectionMenu = (section: CustomSection): MenuItem[] => [
    { label: 'Rename section', icon: 'edit', onSelect: () => setDialog({ mode: 'rename', section }) },
    { label: 'Move up', onSelect: () => moveSection(section, -1) },
    { label: 'Move down', onSelect: () => moveSection(section, 1) },
    { separator: true },
    { label: 'Delete section', danger: true, onSelect: () => removeSection(section) },
  ];
  function below(event: ReactMouseEvent<HTMLElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: box.left, y: box.bottom + 4 };
  }

  // Rendering -------------------------------------------------------------------------------
  function row(entry: Entry) {
    const active = entry.id === selected;
    const level = data.prefs[entry.id] ?? 'all';
    const quiet = level !== 'all';
    const person = entry.conversation?.participants[0];
    const presence = person ? presenceStatus(person) : 'offline';
    return <li key={entry.id} onContextMenu={event => { event.preventDefault(); openMenu({ x: event.clientX, y: event.clientY }, `Actions for ${entry.label}`, entryMenu(entry)); }}
      className={`group flex items-center rounded-lg transition ${active ? 'hive-sidebar-selected font-semibold' : 'hover:bg-white/[0.06]'} ${quiet && !active ? 'opacity-60' : ''}`}>
      <UiButton type="button" onClick={() => { setFilter(''); props.onOpen(entry.id); if (entry.channel?.type === 'voice') void calls.join(entry.id, entry.label); }} aria-current={active ? 'page' : undefined}
        tooltipSide="right" tooltipOffset={36} tooltip={quiet ? `${entry.label} · Notifications: ${LEVEL_LABELS[level]}` : entry.unread ? `${entry.label} · ${entry.unread} unread` : entry.label}
        className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left justify-start text-[14px] ${active ? '' : entry.unread && !quiet ? 'font-semibold text-white' : 'text-white/75 hover:text-white'}`}>
        {entry.kind === 'channel' && <Icon name={entry.channel?.type === 'voice' ? 'volume' : entry.channel?.is_private ? 'lock' : 'hash'} size={16} className="shrink-0 opacity-70" />}
        {entry.kind === 'group' && <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white/15 text-[11px] font-semibold">{(entry.conversation?.participants.length ?? 0) + 1}</span>}
        {entry.kind === 'dm' && <Avatar name={person?.username ?? '?'} src={person?.avatar_url} size={22} status={presence} statusBorder="var(--workspace-sidebar)" />}
        <span className="truncate">{entry.kind === 'dm' ? person?.username ?? 'Unknown' : entry.label}</span>
        {entry.kind === 'dm' && person && <StatusMark person={person} className="text-[13px]" />}
        {entry.kind === 'dm' && person && !entry.unread && !huddles[entry.id] && !drafts.has(entry.id) && <span className="ml-auto shrink-0 text-[10px] opacity-80" data-testid="dm-presence">{presenceLabel(presence)}</span>}
        {entry.conversation?.encrypted && <Icon name="lock" size={13} className="shrink-0 opacity-80" aria-label="Secret conversation" />}
        {huddles[entry.id] && <UiTooltip content={`In the huddle: ${huddles[entry.id].users.map(user => user.username).join(', ')}`}><span className="ml-1 flex shrink-0 items-center gap-1 text-xs font-medium text-emerald-300">
          <Icon name="headphones" size={14} /><span aria-label={`${huddles[entry.id].count} in huddle`}>{huddles[entry.id].count}</span></span></UiTooltip>}
        {quiet && <Icon name="bellOff" size={13} className="shrink-0 opacity-70" aria-label={LEVEL_LABELS[level]} />}
        {drafts.has(entry.id) && !active && <Icon name="edit" size={13} aria-label="Unsent draft" className="ml-auto shrink-0 opacity-70" />}
        <Count value={active ? 0 : entry.unread} />
      </UiButton>
      <UiButton type="button" aria-label={`More actions for ${entry.label}`} aria-haspopup="menu" tooltip="Star, move to a section, or change notifications" tooltipSide="right"
        onClick={event => openMenu(below(event), `Actions for ${entry.label}`, entryMenu(entry))}
        className="mr-1 shrink-0 rounded p-1 text-white/60 hover:bg-white/10 hover:text-white focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
        <Icon name="more" size={15} />
      </UiButton>
    </li>;
  }

  const addChannelsMenu = (event: ReactMouseEvent<HTMLElement>) => openMenu(below(event), 'Add channels', [
    ...(isAdmin ? [{ label: 'Create a new channel', icon: 'plus', onSelect: () => setCreatingChannel(true) } as MenuItem] : []),
    { label: 'Browse channels', icon: 'directory', onSelect: props.onBrowseChannels },
  ]);
  const heading = (key: BuiltInSection, label: string, add?: (event: ReactMouseEvent<HTMLElement>) => void, addLabel?: string) =>
    <div className="mb-1 mt-3 flex items-center justify-between px-2.5">
      <UiButton type="button" onClick={() => toggleBuiltIn(key)} aria-expanded={!collapsed(key)}
        className="flex items-center gap-1 text-xs font-semibold tracking-wide text-white/75 hover:text-white">
        <Icon name={collapsed(key) ? 'chevronRight' : 'chevronDown'} size={14} />{label}
      </UiButton>
      {add && <UiButton type="button" onClick={add} aria-haspopup={key === 'channels' ? 'menu' : undefined} aria-label={addLabel} tooltip={addLabel} className="rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-white"><Icon name={key === 'channels' ? 'more' : 'edit'} size={16} /></UiButton>}
    </div>;
  const quickAction = (label: string, onClick: (event: ReactMouseEvent<HTMLElement>) => void) =>
    <li><UiButton type="button" onClick={onClick} tooltip="Create a personal sidebar section" tooltipSide="right" className="hive-sidebar-new-section flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left justify-start text-[13px] text-white/80 hover:bg-white/10 hover:text-white">
      <Icon name="sectionAdd" size={20} className="shrink-0" /><span className="truncate">{label}</span></UiButton></li>;

  return <nav aria-label="Conversations" className="on-sidebar flex h-full min-h-0 flex-col border-r border-[var(--border)] bg-[var(--sidebar)] px-3 pb-3">
    <div className="space-sidebar-heading">
      <SpaceSwitcher current={space} onOpenSwitcher={props.onOpenSwitcher} spaces={props.spaces} onSwitch={props.onSwitchSpace} stripOpen={props.switcherOpen} onToggleStrip={props.onToggleSwitcher}
        menuTrigger={<UiButton type="button" aria-label={space ? `Current space: ${space.name}` : 'No space yet'} className="workspace-title">
          <span className="truncate">{space?.name ?? 'No space yet'}</span>
        </UiButton>} />
      <DropdownMenu label="Create menu" trigger={<UiButton type="button" aria-label="Create" tooltip="Create a new message, channel or huddle" className="workspace-edit"><Icon name="edit" size={18} /></UiButton>}
        items={[
          { label: 'New message', icon: <Icon name="message" size={17} />, onSelect: () => props.onView('directory') },
          ...(space && isAdmin ? [{ label: 'New channel', icon: <Icon name="hash" size={17} />, onSelect: () => setCreatingChannel(true) }] : []),
          { label: 'New huddle', icon: <Icon name="headphones" size={17} />, disabled: !space, onSelect: props.onNewHuddle },
        ]} />
    </div>
    {!space && <div className="my-4 rounded-xl border border-white/15 p-4">
      <p className="mb-3 text-sm text-white/70">Bring your team together or find a community.</p>
      <Link href="/spaces/new" className="auth-button mb-2 min-h-11 w-full justify-center">Create a space</Link>
      <Link href="/spaces" className="hive-empty-space-secondary min-h-11 w-full justify-center">Browse communities</Link>
    </div>}
    <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">
      {space && <div className="conversation-filter-shell hive-search-field" data-has-query={!!filter}><Icon name="search" size={16}/><UiInput className="conversation-filter" type="search" aria-label="Find a conversation"
        placeholder="Find a conversation..." value={filter} onChange={event => setFilter(event.target.value)}
        onKeyDown={event => { if (event.key === 'Escape') setFilter(''); }} />{filter&&<UiButton className="hive-search-clear" type="button" iconOnly aria-label="Clear conversation search" onClick={()=>setFilter('')}><Icon name="x" size={14}/></UiButton>}</div>}
      {space && term ? matches.length ? <ul>{matches.map(row)}</ul>
        : <p className="p-3 text-sm" role="status">No matching conversations</p> : <>
      {space && view==='tools' ? <ul className="ct-sidebar-nav space-y-0.5">
        <NavItem icon="connectedTools" label="Discover apps" active={!props.toolTab||props.toolTab==='apps'} href={`/home?s=${encodeURIComponent(space.slug)}&view=tools`} />
        <NavItem icon="sparkles" label="AI agents" active={props.toolTab==='agents'} href={`/home?s=${encodeURIComponent(space.slug)}&view=tools&tooltab=agents`} />
        <NavItem icon="checkSquare" label="Workflows" active={props.toolTab==='workflows'} href={`/home?s=${encodeURIComponent(space.slug)}&view=tools&tooltab=workflows`} />
        <NavItem icon="automation" label="MCP connections" active={props.toolTab==='mcp'} href={`/home?s=${encodeURIComponent(space.slug)}&view=tools&tooltab=mcp`} />
        <NavItem icon="automation" label="Custom integrations" active={props.toolTab==='native'} href={`/home?s=${encodeURIComponent(space.slug)}&view=tools&tooltab=native`} />
      </ul> : space && view==='admin' && isAdmin ? <ul className="ct-sidebar-nav space-y-0.5">
        <NavItem icon="settings" label="Overview" active href={`/home?s=${encodeURIComponent(space.slug)}&view=admin`} />
        <NavItem icon="edit" label="Workspace settings" href={`/s/${encodeURIComponent(space.slug)}/settings`} />
        <NavItem icon="users" label="Manage members" href={`/s/${encodeURIComponent(space.slug)}/members`} />
        <NavItem icon="automation" label="Apps & automation" href={`/home?s=${encodeURIComponent(space.slug)}&view=tools&tooltab=native`} />
      </ul>:<ul className="space-y-0.5">
        <NavItem icon="threads" label={t('nav.threads')} active={view === 'threads'} count={props.threadsUnread} onClick={() => props.onView('threads')} />
        <NavItem icon="inbox" label={t('nav.unreads')} active={view === 'unreads'} count={props.unreadTotal} onClick={() => props.onView('unreads')} />
        <NavItem icon="send" label={t('nav.drafts')} active={view === 'drafts'} onClick={() => props.onView('drafts')} />
        <NavItem icon="bookmark" label={t('nav.saved')} active={view === 'saved'} onClick={() => props.onView('saved')} />
      </ul>}

      {starred.length > 0 && <>
        {heading('starred', t('sidebar.starred'))}
        {!collapsed('starred') && <ul className="space-y-0.5">{starred.map(row)}</ul>}
      </>}

      {custom.map(({ section, items }) => <div key={section.id}>
        <div className="mb-1 mt-3 flex items-center justify-between px-2.5">
          <UiButton type="button" onClick={() => toggleCustom(section)} aria-expanded={!section.collapsed}
            className="flex min-w-0 items-center gap-1 text-xs font-semibold tracking-wide text-white/75 hover:text-white">
            <Icon name={section.collapsed ? 'chevronRight' : 'chevronDown'} size={14} className="shrink-0" />
            {section.emoji && <span aria-hidden>{section.emoji}</span>}<span className="truncate">{section.name}</span>
          </UiButton>
          <UiButton type="button" aria-label={`Section options for ${section.name}`} aria-haspopup="menu" tooltip="Rename, reorder or delete this section"
            onClick={event => openMenu(below(event), `Options for ${section.name}`, sectionMenu(section))}
            className="rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-white"><Icon name="more" size={16} /></UiButton>
        </div>
        {!section.collapsed && <ul className="space-y-0.5">
          {items.map(row)}
          {!items.length && hint('Empty. Use the ⋯ next to a channel and choose "Move to section".')}
        </ul>}
      </div>)}

      {heading('channels', t('sidebar.channels'), space ? addChannelsMenu : undefined, t('sidebar.addChannels'))}
      {!collapsed('channels') && <ul className="space-y-0.5">
        {!space && hint('Join or create a space to see its channels.')}
        {rest('channel').map(row)}
      </ul>}

      {heading('dms', t('sidebar.directMessages'), () => {
        if (collapsed('dms')) toggleBuiltIn('dms');
        setComposing(!composing || collapsed('dms'));
      }, 'New message')}
      {!collapsed('dms') && <>
        {composing && <div className="on-surface my-2">
          <NewConversation onOpened={(id, conversation) => {
            setComposing(false);
            props.onConversation?.(conversation);
            props.onOpen(id);
          }} onCancel={() => setComposing(false)} />
        </div>}
        <ul className="space-y-0.5">
          {rest('group').map(row)}
          {rest('dm').map(row)}
        </ul>
      </>}
      </>}
      <HuddlesSection huddles={Object.values(huddles).flatMap(huddle => {
        const entry = byId.get(huddle.channelId);
        if (!entry) return [];
        const place = entry.kind === 'channel' ? `#${entry.label}` : entry.label;
        return [{ id: huddle.channelId, title: entry.kind === 'channel' ? `${entry.label} huddle` : `Huddle with ${entry.label}`, place, count: huddle.count }];
      })} onJoin={huddle => { props.onOpen(huddle.id); void calls.join(huddle.id, huddle.place).then(() => calls.setStageOpen(true)); }} />
      <div className="mt-4 border-t border-white/10 pt-2"><ul>
        {quickAction(t('sidebar.newSection'), () => setDialog({ mode: 'new' }))}
      </ul></div>
      {error && <p role="alert" className="mt-3 px-2.5 text-xs text-rose-300">{error}</p>}
    </div>
    <CallBar />
    {menu && <PopupMenu at={menu} label={menu.label} items={menu.items} onClose={() => setMenu(null)} />}
    {dialog && <SectionDialog key={dialog.mode === 'rename' ? dialog.section.id : 'new'}
      initial={dialog.mode === 'rename' ? { name: dialog.section.name, emoji: dialog.section.emoji } : undefined}
      canSpanSpaces={dialog.mode === 'new' && !!space && !(dialog.moveId && byId.get(dialog.moveId)?.kind !== 'channel')}
      onClose={() => setDialog(null)}
      onSave={async (name, emoji, everywhere) => {
        if (dialog.mode === 'rename') await sidebarApi.updateSection(dialog.section.id, { name, emoji });
        else {
          const direct = !!dialog.moveId && byId.get(dialog.moveId)?.kind !== 'channel';
          const created = await sidebarApi.createSection(name, emoji, everywhere || direct || !space ? null : space.id);
          if (dialog.moveId) await sidebarApi.moveTo(created.id, dialog.moveId);
        }
        setDialog(null);
        props.onChanged();
      }} />}
    {creatingChannel && space && <CreateChannelDialog space={space} onClose={() => setCreatingChannel(false)}
      onCreated={channel => { setCreatingChannel(false); props.onChannelCreated(channel); }} />}
  </nav>;
}
