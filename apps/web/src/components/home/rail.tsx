"use client";

import { Button as UiButton, Checkbox as UiCheckbox, Switch as UiSwitch, DropdownMenu, Input as UiInput, Sheet, Tooltip } from '@hive/ui';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useAuth } from '../../lib/auth';
import { apiData, requestError, SPACES_CHANGED, type Space } from '../../lib/spaces';
import { isTextEntryTarget } from '../../lib/keyboard';
import { activeStatus } from '../../lib/status';
import { Avatar } from '../ui/avatar';
import { Icon, Logo, type IconName } from '../ui/icons';
import { IconCount } from '../ui/icon-count';
import { OPEN_SEARCH } from '../search/search-palette';
import { StatusDialog } from '../status-dialog';
import { SpaceIcon, SpaceTiles } from './space-tiles';
import { SpaceSwitcher } from './space-switcher';
import { HuddleResume } from '../call/call-bar';
import './focus-mode.css';

function useTheme() {
  const [dark, setDark] = useState(false);
  useEffect(() => { setDark(document.documentElement.classList.contains('dark')); }, []);
  function toggle() {
    const next = !dark;
    setDark(next); document.documentElement.classList.toggle('dark', next);
    try { localStorage.setItem('hive:theme', next ? 'dark' : 'light'); } catch { /* storage unavailable */ }
  }
  return { dark, toggle };
}

/** The switcher strip and fixed-width current-space rail for Hive navigation. */
export function Rail({ spaces, current, onSwitch, unread, todos = 0, switcherOpen, onToggleSwitcher, onNewHuddle, children }: {
  children: ReactNode;
  /** Spaces available to the signed-in user. */
  spaces: Space[];
  /** Current space slug from the URL. */
  current: string | null;
  /** Changes the selected space and URL. */
  onSwitch: (slug: string) => void;
  /** Activity count for the global navigation badge. */
  unread: number;
  /** Number of tasks due. */
  todos?: number;
  /** Whether the space switcher strip is open. */
  switcherOpen: boolean;
  /** Toggles and persists the strip state. */
  onToggleSwitcher: () => void;
  /** Starts a huddle in an available voice channel. */
  onNewHuddle: () => void;
}) {
  const { user, logout, updateUser, focus, refreshFocus } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const focusMode = !!focus;
  const [focusDialog, setFocusDialog] = useState(false);
  const [focusMinutes, setFocusMinutes] = useState(25);
  const [allowMentions, setAllowMentions] = useState(false);
  const [focusBusy, setFocusBusy] = useState(false);
  const [focusError, setFocusError] = useState('');
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (!focus) return;
    const tick = () => setRemaining(Math.max(0, Math.ceil((Date.parse(focus.ends_at) - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [focus]);
  const timerText = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
  async function startFocus() {
    if (focusBusy) return;
    setFocusBusy(true); setFocusError('');
    try {
      const next = await apiData<NonNullable<typeof focus>>('/api/me/focus', { method: 'POST', body: JSON.stringify({ minutes: focusMinutes, allow_mentions: allowMentions }) });
      refreshFocus(next); setFocusDialog(false);
    } catch (cause) { setFocusError(requestError(cause)); }
    finally { setFocusBusy(false); }
  }
  async function endFocus() {
    if (!focus || focusBusy) return;
    setFocusBusy(true); setFocusError('');
    try { await apiData(`/api/me/focus/${focus.id}`, { method: 'DELETE' }); refreshFocus(null); setFocusDialog(false); }
    catch (cause) { setFocusError(requestError(cause)); setFocusDialog(true); }
    finally { setFocusBusy(false); }
  }
  const openFocus = () => { setFocusError(''); setFocusDialog(true); };
  const [help, setHelp] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [join, setJoin] = useState(false);
  const [invite, setInvite] = useState('');
  const [joinError, setJoinError] = useState('');
  const [statusDialog, setStatusDialog] = useState(false);
  const [error, setError] = useState('');
  const [order, setOrder] = useState<string[] | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const { dark, toggle } = useTheme();
  const ordered = [...spaces].sort((a, b) => {
    const position = (space: Space) => order?.includes(space.id) ? order.indexOf(space.id) : space.position ?? Infinity;
    return Number(b.kind === 'work') - Number(a.kind === 'work') || position(a) - position(b) || a.name.localeCompare(b.name);
  });
  const work = ordered.filter(space => space.kind === 'work');
  const social = ordered.filter(space => space.kind === 'community');
  const selectedSpace = spaces.find(space => space.slug === current) ?? null;
  const status = user?.appear_offline ? 'offline' : user && activeStatus(user).away ? 'away' : 'active';

  useEffect(() => { if (!savingRef.current) setOrder(null); }, [spaces]);
  useEffect(() => {
    const openJoin = () => { setJoinError(''); setJoin(true); };
    window.addEventListener('hive:join-invite', openJoin);
    return () => window.removeEventListener('hive:join-invite', openJoin);
  }, []);
  useEffect(() => {
    const onShortcut = (event: globalThis.KeyboardEvent) => {
      if (event.isComposing || isTextEntryTarget(event.target)
        || (!event.ctrlKey && !event.metaKey) || event.altKey || event.shiftKey || !/^[1-9]$/.test(event.key)) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const space = ordered[Number(event.key) - 1];
      if (space) { event.preventDefault(); onSwitch(space.slug); }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [ordered, onSwitch]);

  async function saveOrder(ids: string[], kind: Space['kind']) {
    if (savingRef.current) return;
    let index = 0;
    const next = ordered.map(space => space.kind === kind ? ids[index++] : space.id);
    setOrder(next); setSaving(true); savingRef.current = true; setError('');
    try {
      await apiData('/api/me/preferences', { method: 'PATCH', body: JSON.stringify({ spaceOrder: next }) });
      window.dispatchEvent(new Event(SPACES_CHANGED));
    } catch (cause) { setOrder(null); setError(requestError(cause)); }
    finally { setSaving(false); savingRef.current = false; }
  }
  function arrows(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || (event.target as HTMLElement).closest('[data-dragging="true"]') || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]')];
    const index = buttons.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }
  const [customize, setCustomize] = useState(false);
  const [navPrefs, setNavPrefs] = useState<{order:string[];hidden:string[]}>({order:['DMs','Activity','Tasks','Teams','Agents & tools'],hidden:[]});
  const prefKey = user ? `hive:navigation:${user.id}` : null;
  const defaultNav = ['DMs','Activity','Tasks','Teams','Agents & tools'];
  useEffect(() => {
    if (!prefKey) return;
    try {
      const raw = JSON.parse(localStorage.getItem(prefKey) ?? 'null');
      const order = Array.isArray(raw?.order) ? [...new Set<string>(raw.order.filter((n:unknown)=>typeof n==='string'&&defaultNav.includes(n))), ...defaultNav.filter(n=>!raw.order.includes(n))] : defaultNav;
      const hidden = Array.isArray(raw?.hidden) ? raw.hidden.filter((n:unknown)=>typeof n==='string'&&defaultNav.includes(n)) : [];
      setNavPrefs({order,hidden});
    } catch { setNavPrefs({order:defaultNav,hidden:[]}); }
  },[prefKey]);
  function saveNav(next:{order:string[];hidden:string[]}) {
    setNavPrefs(next);
    if(prefKey)try{localStorage.setItem(prefKey,JSON.stringify(next))}catch{/* local preference unavailable */}
  }
  function moveNav(item:string,to:number) {
    const order=navPrefs.order.filter(n=>n!==item);
    order.splice(Math.max(0,Math.min(order.length,to)),0,item);
    saveNav({...navPrefs,order});
  }
  const navItem = (href: string, icon: IconName, label: string, count = 0) => {
    const view = new URLSearchParams(href.split('?')[1]).get('view');
    const isActive = pathname === href.split('?')[0] && (view ? search.get('view') === view : !['inbox', 'todos', 'directory', 'files', 'tools', 'admin'].includes(search.get('view') ?? ''));
    return <Tooltip key={href} content={"Home: Your workspace and conversations|DMs: Recent direct messages|Activity: Mentions and updates|Tasks: Your assigned work|Teams: Manage spaces".split('|').find(text => text.startsWith(label + ':')) ?? label}><Link href={href} aria-label={count > 0 ? `${label}, ${count} ${label==='Tasks'?'due':'unread'}` : label === 'Agents & tools' ? label : undefined} aria-current={isActive ? 'page' : undefined} className={`rail-global-link ${isActive ? 'rail-global-active' : ''}`}>
      <IconCount count={count} focus={focusMode}><Icon name={icon} size={20} /></IconCount>{label === "Agents & tools" ? <span className="rail-tools-label" aria-hidden="true"><span>Agents</span><span>&amp;</span><span>Tools</span></span> : <span>{label}</span>}
    </Link></Tooltip>;
  };
  const connectedHref=(view:string)=>`/home?${current?'s='+encodeURIComponent(current)+'&':''}view=${view}`;
  const canAdmin=selectedSpace?.my_role==='owner'||selectedSpace?.my_role==='admin';
  const destinations = [
    { label: 'Agents & tools', icon: <Icon name="connectedTools" />, onSelect: () => router.push(connectedHref('tools')) },
    ...(canAdmin?[{ label: 'Admin', icon: <Icon name="settings" />, onSelect: () => router.push(connectedHref('admin')) }]:[]),
    { label: 'All files', icon: <Icon name="folder" />, onSelect: () => router.push('/home?view=files') },
    { label: 'Feed', icon: <Icon name="activity" />, onSelect: () => router.push('/feed') },
    { label: 'Explore', icon: <Icon name="compass" />, onSelect: () => router.push('/spaces') },
  ];
  const teamNav=spaces.length <= 1 ? navItem('/spaces','users','Teams') : <UiButton type="button" onClick={onToggleSwitcher} aria-expanded={switcherOpen}
      aria-label={switcherOpen ? 'Teams — Hide space switcher' : 'Teams — Show space switcher'} tooltip="Teams · Ctrl Shift S" tooltipSide="right" className="rail-global-link">
      <Icon name="users" size={20} /><span>Teams</span>
    </UiButton>;
  const personalLinks:Record<string,ReactNode>={
    'DMs':navItem('/home?view=directory&dir=recent','message','DMs'),
    'Activity':navItem('/home?view=inbox','bell','Activity',unread),
    'Tasks':navItem('/home?view=todos','checkSquare','Tasks',todos),
    'Teams':teamNav,
    'Agents & tools':navItem(connectedHref('tools'),'connectedTools','Agents & tools'),
  };
  const hiddenDestinations=navPrefs.hidden.filter(n=>n!=='Agents & tools').map(n=>({label:n,onSelect:()=> n==='Teams' ? (spaces.length>1?onToggleSwitcher():router.push('/spaces')) : router.push(n==='DMs'?'/home?view=directory&dir=recent':n==='Activity'?'/home?view=inbox':'/home?view=todos')}));
  const globalNav=<>
    {navItem('/home','home','Home')}
    {navPrefs.order.filter(n=>!navPrefs.hidden.includes(n)).map(n=><div key={n} className="contents">{personalLinks[n]}</div>)}
    <DropdownMenu label="More destinations" triggerTooltip="More destinations" triggerTooltipSide="right" trigger={
      <UiButton type="button" aria-label="More" className="rail-global-link"><Icon name="more" size={20} /><span>More</span></UiButton>
    } items={[
      ...destinations,...hiddenDestinations,{label:'Customize navigation',icon:<Icon name="sidebar"/>,onSelect:()=>setCustomize(true)},
    ]} />
  </>;
  const profileItems = [
    { label: dark ? 'Use light theme' : 'Use dark theme', icon: <Icon name={dark ? 'sun' : 'moon'} />, onSelect: toggle },
    { label: 'Set a status', icon: <Icon name="smile" />, onSelect: () => setStatusDialog(true) },
    { label: 'Quiet hours', icon: <Icon name="bellOff" />, onSelect: () => router.push('/settings?section=notifications') },
    { label: 'Preferences', icon: <Icon name="settings" />, onSelect: () => router.push('/settings') },
    { separator: true, label: '' },
    { label: 'Sign out', icon: <Icon name="logout" />, onSelect: () => { void logout().catch(cause => setError(requestError(cause))); } },
  ];
  const controls = <>

    {user && <DropdownMenu label="Your profile" triggerTooltip={`Your profile: ${focusMode ? "Focusing" : status}`} trigger={<UiButton type="button" aria-label={`Your profile and status: ${focusMode ? "Focusing" : status}`} className="rail-profile-trigger"><Avatar name={user.username} src={user.avatar_url} size={30} status={status} statusBorder="var(--rail)" /></UiButton>}
      header={<><strong>{user.username}</strong><span className="ui-menu-subtitle">{focusMode ? "Focusing" : status}</span></>} items={profileItems} />}
  </>;
  const createMenu = (trigger: ReactNode, label = 'Create') => <DropdownMenu label={`${label} menu`} triggerTooltip={label} trigger={trigger} items={[
    { label: 'New message', onSelect: () => router.push('/home?view=directory') },
    { label: 'New channel', disabled: !selectedSpace, onSelect: () => router.push('/home?view=directory&dir=channels') },
    { label: 'New huddle', disabled: !selectedSpace, onSelect: onNewHuddle },
  ]} />;
  const addMenu = [
    { label: 'Create a work space', onSelect: () => router.push('/spaces/new?type=workspace') },
    { label: 'Create a community', onSelect: () => router.push('/spaces/new?type=community') },
    { label: 'Join with invite link', onSelect: () => window.dispatchEvent(new Event('hive:join-invite')) },
  ];
  const others = spaces.filter(space => space.slug !== current);
  const spacesMenu = (trigger: ReactNode) => <DropdownMenu label="Spaces menu" triggerTooltip="Your spaces" trigger={trigger} header="Your spaces" items={[
    ...others.map(space => ({ label: `${space.name}${space.kind === 'community' ? ' · community' : ''}`, onSelect: () => onSwitch(space.slug) })),
    ...(others.length ? [{ separator: true, label: '' }] : []),
    { label: 'Browse communities', onSelect: () => router.push('/spaces') },
    { separator: true, label: '' },
    ...addMenu,
  ]} />;
  const tiles = (list: Space[], kind: Space['kind']) => <SpaceTiles spaces={list} current={current} expanded={false} onSwitch={slug => { setSheet(false); onSwitch(slug); }} onOrder={ids => void saveOrder(ids, kind)} disabled={saving} />;

  return <>
    <header role="region" className="hive-workspace-toolbar on-dark" aria-label="Workspace toolbar">
      <div className="workspace-toolbar-left">
        <Link className="hive-toolbar-brand" href={current ? `/home?s=${encodeURIComponent(current)}` : "/home"} aria-label="Hive home"><Logo size={32}/><span className="hive-wordmark">Hive</span></Link>
        <div className="rail-mobile-top">
          {controls}
          <Sheet open={sheet} onOpenChange={setSheet} title="Your spaces" description="Choose a work space or community."
            trigger={<UiButton type="button" aria-label={selectedSpace ? `Current space: ${selectedSpace.name}` : 'Open spaces'} className="rail-mobile-trigger">
              <span className="workspace-name truncate">{selectedSpace?.name ?? 'No space yet'}</span>
            </UiButton>}>
            <nav aria-label="Spaces" onKeyDown={arrows}>
              {([['WORK', work], ['SOCIAL', social]] as const).map(([title, list]) => list.length > 0 && <section key={title} className="mb-5"><h2 className="mb-3 text-xs font-semibold text-muted">{title}</h2><div className="grid grid-cols-4 gap-x-2 gap-y-4">
                {list.map(space => {
                  const selected = space.slug === current;
                  const tile = <UiButton tooltip={space.name} key={space.id} type="button" aria-label={space.name} aria-current={selected ? 'page' : undefined} onClick={selected ? undefined : () => { setSheet(false); onSwitch(space.slug); }} className={`mobile-space ${selected ? 'space-current' : ''}`}><SpaceIcon space={space} /><span className="w-full truncate text-xs">{space.name}</span></UiButton>;
                  return selected ? <SpaceSwitcher key={space.id} current={space} menuTrigger={tile} spaces={spaces} onOpenSwitcher={() => setSheet(true)} onSwitch={slug => { setSheet(false); onSwitch(slug); }} /> : tile;
                })}
              </div></section>)}
              <DropdownMenu label="Add a space" items={addMenu} trigger={<UiButton type="button" className="btn-ghost min-h-11 w-full justify-center">Add a space</UiButton>} />


            </nav>
          </Sheet>
        </div>
      </div>
      <div className="workspace-search-group">
        <UiButton type="button" tooltip="Back" aria-label="Back" className="rail-control" onClick={() => router.back()}><Icon name="back" /></UiButton>
        <UiButton type="button" tooltip="Recent conversations" aria-label="Recent conversations" className="rail-control" onClick={() => router.push('/home?view=directory&dir=recent')}><Icon name="clock" /></UiButton>
        <UiButton type="button" data-search-trigger aria-label="Search (Ctrl+K)" aria-haspopup="dialog" tooltip="Search (Ctrl+K)" onClick={() => window.dispatchEvent(new Event(OPEN_SEARCH))} className="workspace-toolbar-search">
          <Icon name="search" size={18} /><span className="truncate">Search {selectedSpace?.name ?? 'Hive'}</span><kbd>Ctrl K</kbd>
        </UiButton>
      </div>
      <div className="workspace-toolbar-actions">
        {focusMode && <UiButton type="button" className="focus-session-badge" onClick={openFocus} tooltip="Manage your Focus session" aria-label="Manage Focus session"><Icon name="focus" size={16} /><span>Focusing</span><b>{timerText}</b></UiButton>}
        <UiButton type="button" className="rail-control" aria-label="Workspace shortcuts" tooltip="Workspace shortcuts" onClick={() => setHelp(true)}><Icon name="help" /></UiButton>
      </div>
      <div className="mobile-compose">{createMenu(<UiButton type="button" aria-label="Create" className="rail-control"><Icon name="edit" /></UiButton>)}</div>
    </header>
    <HuddleResume />
    <div data-focus={focusMode} className="home-content-shell flex min-h-0 min-w-0 flex-1 overflow-hidden">
    <div className={`rail-switcher-width ${switcherOpen ? 'rail-switcher-width-open' : ''}`} aria-hidden={!switcherOpen} inert={!switcherOpen}>
      <nav aria-label="Spaces" className="on-dark space-switcher-strip" onKeyDown={arrows}>
        {work.length > 0 && <><h2 className="switcher-group-label">WORK</h2>{tiles(work, 'work')}</>}
        {work.length > 0 && social.length > 0 && <div role="separator" className="rail-divider" />}
        {social.length > 0 && <><h2 className="switcher-group-label">SOCIAL</h2>{tiles(social, 'community')}</>}
        {spacesMenu(<UiButton type="button" aria-label="Your spaces" className="rail-add"><Icon name="layers" /></UiButton>)}
      </nav>
    </div>
    <div className="rail-shell">
      <nav aria-label="Main" className="on-dark space-rail" onKeyDown={arrows}>
        <div className="rail-global">{globalNav}</div>
        <div className="rail-personal">
          {canAdmin && navItem(connectedHref('admin'), 'settings', 'Admin')}
          <UiButton type="button" className="rail-global-link" aria-pressed={focusMode} aria-label="Focus mode"
            tooltip={focusMode ? 'Manage your Focus session' : 'Start a timed Focus session'} tooltipSide="right" onClick={openFocus}>
            <Icon name="focus" size={20} /><span>Focus</span>
          </UiButton>
          {controls}
        </div>
        {error && <p role="alert" className="px-2 text-xs text-rail-muted">{error}</p>}
      </nav>
    </div>
    {children}
    </div>
    <nav aria-label="Global navigation" className="rail-mobile-tabs">
      {navItem('/home', 'home', 'Home')}{navItem('/home?view=directory&dir=recent', 'message', 'DMs')}{navItem('/home?view=inbox', 'bell', 'Activity', unread)}{navItem('/home?view=todos', 'checkSquare', 'Tasks')}
      <DropdownMenu label="More destinations" trigger={<UiButton type="button" aria-label="More" className="rail-global-link"><Icon name="more" size={20} /><span>More</span></UiButton>}
        items={[...destinations, { label: 'Teams', onSelect: () => setSheet(true) }, { label: focusMode ? 'Manage Focus session' : 'Start Focus session', icon: <Icon name="focus" />, onSelect: openFocus }]} />
    </nav>
    {focusMode && <UiButton type="button" className="focus-mobile-session" onClick={openFocus} aria-label="Manage Focus session"><Icon name="focus" size={16}/> Focus · {timerText}</UiButton>}
    <Sheet open={customize} onOpenChange={setCustomize} title="Customize navigation" description="Personal preferences on this device. Home and More always remain available.">
      <div className="space-y-3"><p className="text-sm text-muted">Drag items to reorder, or use the arrow buttons. Hidden items are available under More.</p>
      {navPrefs.order.map((item,index)=><div className="ct-admin-card" key={item} draggable onDragStart={e=>e.dataTransfer.setData('text/plain',item)} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const from=e.dataTransfer.getData('text/plain');if(navPrefs.order.includes(from))moveNav(from,index)}}><span aria-hidden>⠿</span><div>{item}</div><UiButton type="button" disabled={index===0} aria-label={`Move ${item} up`} onClick={()=>moveNav(item,index-1)}>↑</UiButton><UiButton type="button" disabled={index===navPrefs.order.length-1} aria-label={`Move ${item} down`} onClick={()=>moveNav(item,index+1)}>↓</UiButton><UiSwitch aria-label={`Show ${item}`} checked={!navPrefs.hidden.includes(item)} onCheckedChange={checked=>saveNav({...navPrefs,hidden:checked?navPrefs.hidden.filter(n=>n!==item):[...navPrefs.hidden,item]})}/></div>)}
      <UiButton className="ct-button" onClick={()=>saveNav({order:defaultNav,hidden:[]})}>Reset defaults</UiButton></div>
    </Sheet>
    <Sheet open={focusDialog} onOpenChange={setFocusDialog} title={focusMode ? 'Focus session' : 'Start a Focus session'} description={focusMode ? 'Messages and unread activity are still saved. Your regular preferences resume after Focus.' : 'Make room for concentrated work. Optional sounds and notifications pause; your messages keep arriving.'} center>
      {focusMode ? <div className="focus-session-form">
        <div className="focus-session-time" aria-label="Time remaining"><Icon name="focus" size={24}/><span>{timerText}</span></div>
        <p className="text-sm text-muted">Your focus status is visible to others. {focus?.allow_mentions ? 'Direct mention notifications are allowed when your other preferences permit.' : 'Notifications are paused.'}</p>
        <UiButton type="button" className="auth-button min-h-11" disabled={focusBusy} onClick={() => void endFocus()}>{focusBusy ? 'Ending…' : 'End Focus'}</UiButton>
      </div> : <div className="focus-session-form">
        <fieldset><legend className="text-sm font-semibold">Session duration</legend><div className="focus-duration-options">{[15, 25, 30, 60, 90, 120].map(minutes => <UiButton key={minutes} type="button" className="focus-duration-option" aria-pressed={focusMinutes === minutes} onClick={() => setFocusMinutes(minutes)}>{minutes} min</UiButton>)}</div></fieldset>
        <label className="focus-exception"><UiCheckbox checked={allowMentions} onChange={event => setAllowMentions(event.target.checked)} /><span><strong>Allow direct mentions</strong><small>Keep mention notifications you normally receive. Other quiet hours and muted conversations still apply.</small></span></label>
        <UiButton type="button" className="auth-button min-h-11" disabled={focusBusy} onClick={() => void startFocus()}>{focusBusy ? 'Starting…' : 'Start Focus'}</UiButton>
      </div>}
      {focusError && <p role="alert" className="mt-2 text-sm text-rose-500">{focusError}</p>}
    </Sheet>
    <Sheet open={help} onOpenChange={setHelp} title="Workspace shortcuts" description="Keyboard shortcuts for navigating Hive." center>
      <div className="grid grid-cols-2 gap-4 py-4"><span>Search</span><kbd>Ctrl / ⌘ K</kbd><span>Switch teams</span><kbd>Ctrl / ⌘ 1–9</kbd><span>Close panel</span><kbd>Esc</kbd></div>
    </Sheet>
    <Sheet open={join} onOpenChange={setJoin} title="Join with invite link" description="Paste the invite link or code someone shared with you." center>
      <form onSubmit={event => {
        event.preventDefault();
        const raw = invite.trim();
        const code = raw.match(/(?:^|\/)invite\/([a-zA-Z0-9_-]+)(?:[?#].*)?$/)?.[1] ?? (/^[a-zA-Z0-9_-]+$/.test(raw) ? raw : null);
        if (!code) { setJoinError('Enter a valid invite link or code.'); return; }
        setJoin(false); router.push(`/invite/${encodeURIComponent(code)}`);
      }}>
        <label className="block text-sm font-medium">Invite link or code<UiInput autoFocus className="auth-input" value={invite} onChange={event => setInvite(event.target.value)} required /></label>
        {joinError && <p role="alert" className="mt-2 text-sm text-rose-500">{joinError}</p>}
        <UiButton className="auth-button mt-4 min-h-11">Open invite</UiButton>
      </form>
    </Sheet>
    {statusDialog && user && <StatusDialog user={user} onSaved={updateUser} onClose={() => setStatusDialog(false)} />}
  </>;
}
