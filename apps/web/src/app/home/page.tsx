'use client';

import { Button as UiButton } from '@hive/ui';
import { FirstRun } from '../../components/home/first-run';

import { playSound, setAudioConversation } from '../../lib/sounds';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { calls } from '../../lib/call';
import { VoiceRoom } from '../../components/call/voice-room';
import { ChannelChat } from '../../components/channel-chat';
import { PostFeed } from '../../components/posts/post-feed';
import { DocsView } from '../../components/docs/docs-view';
import { ChatHeader, type ChatTab } from '../../components/home/chat-header';
import { DirectoryView, type DirectoryTab } from '../../components/home/directory-view';
import { Rail } from '../../components/home/rail';
import { ConnectedTools } from '../../components/home/connected-tools';
import { Sidebar } from '../../components/home/sidebar';
import { ThreadsView } from '../../components/home/threads-view';
import { UnreadsView } from '../../components/home/unreads-view';
import { FilesView } from '../../components/files/files-view';
import { InboxView } from '../../components/inbox/inbox-view';
import { SavedView } from '../../components/saved/saved-view';
import { useNotificationCount } from '../../lib/notifications';
import { TodoList } from '../../components/todos/todo-list';
import { TodosView } from '../../components/todos/todos-view';
import { DraftsView } from '../../components/home/drafts-view';
import { useAuth } from '../../lib/auth';
import { currentUserId } from '../../lib/api';
import { homeSnapshotKey } from '../../lib/session-cache';
import { conversationTitle, DM_OPENED, DMS_CHANGED, type Conversation } from '../../lib/dms';
import { sidebarApi, useSidebarData, type NotifyLevel } from '../../lib/sidebar';
import { loadSetting, placeHref, saveSetting, type Place, type ThreadItem, type UnreadItem } from '../../lib/home';
import { socket } from '../../lib/socket';
import { isTextEntryTarget } from '../../lib/keyboard';
import { TASKS_CHANGED, tasksApi } from '../../lib/tasks';
import { apiData, requestError, SPACES_CHANGED, type Channel, type Space } from '../../lib/spaces';
import { LoadingState, WorkspaceLoadingScope } from '@hive/ui';
import { OpeningHive } from '../../components/ui/loading';

const rank: Record<string, number> = { owner: 5, admin: 4, moderator: 3, member: 2, guest: 1 };
const LAST_SPACE = 'hive:last-space';
type HomeSnapshot = {
  spaces: Space[]; channels: Channel[]; channelsFor: string | null; conversations: Conversation[]; unreads: UnreadItem[];
  threadsUnread: number; todoCount: number;
};
function readHomeSnapshot(userId: string): HomeSnapshot | undefined {
  try {
    const raw = sessionStorage.getItem(homeSnapshotKey(userId));
    if (!raw) return undefined;
    const snapshot = JSON.parse(raw) as HomeSnapshot;
    if (!Array.isArray(snapshot.spaces) || !Array.isArray(snapshot.channels) || !Array.isArray(snapshot.conversations)) return undefined;
    return snapshot;
  } catch { return undefined; }
}

export default function HomePage() {
  return <Suspense fallback={<OpeningHive />}><HomeForUser /></Suspense>;
}

function HomeForUser() {
  const { user, loading } = useAuth();
  if (loading) return <OpeningHive />;
  return <Home key={user?.id ?? 'signed-out'} />;
}

/** Calls `fn` once, `delay` ms after the last call (collapses bursts of socket events). */
function useDebounced(fn: () => void, delay: number) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => latest.current(), delay);
  }, [delay]);
}

function Home() {
  const { user, loading } = useAuth();
  const [initialSnapshot] = useState(() => user ? readHomeSnapshot(user.id) : undefined);
  const router = useRouter();
  const search = useSearchParams();
  const slugParam = search.get('s');
  const selected = search.get('c');
  const view = search.get('view');
  const threadParam = search.get('t');
  const docParam = search.get('doc');
  const messageParam = search.get('m');
  const tabParam = search.get('tab');
  const requestedTab: ChatTab = docParam ? 'docs' : tabParam === 'posts' || tabParam === 'docs' || tabParam === 'todos' || tabParam === 'photos' || tabParam === 'files' ? tabParam : 'messages';
  const directoryTab: DirectoryTab = search.get('dir') === 'recent' ? 'recent' : search.get('dir') === 'channels' ? 'channels' : 'people';

  const [spaces, setSpaces] = useState<Space[]>(() => initialSnapshot?.spaces ?? []);
  const [spacesReady, setSpacesReady] = useState(() => !!initialSnapshot);
  const [spacesConfirmed, setSpacesConfirmed] = useState(false);
  const [storedChannels, setChannels] = useState<Channel[]>(() => initialSnapshot?.channels ?? []);
  const [conversations, setConversations] = useState<Conversation[]>(() => initialSnapshot?.conversations ?? []);
  const [conversationsReady, setConversationsReady] = useState(() => !!initialSnapshot);
  const [conversationsError, setConversationsError] = useState<string | null>(null);
  const conversationsRequest = useRef(0);
  const [channelsFor, setChannelsFor] = useState<string | null>(() => initialSnapshot?.channelsFor ?? null);
  const [unreads, setUnreads] = useState<UnreadItem[]>(() => initialSnapshot?.unreads ?? []);
  const [unreadsReady, setUnreadsReady] = useState(() => !!initialSnapshot);
  const [threadsUnread, setThreadsUnread] = useState(() => initialSnapshot?.threadsUnread ?? 0);
  const [threadsVersion, setThreadsVersion] = useState(0);
  const [todoCount, setTodoCount] = useState(() => initialSnapshot?.todoCount ?? 0);
  const [error, setError] = useState('');
  const [channelError, setChannelError] = useState<{ slug: string; message: string } | null>(null);
  const [unreadsError, setUnreadsError] = useState(false);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherInitialized = useRef(false);
  const keyboardOpenedSwitcher = useRef(false);
  const sidebar = useSidebarData(!loading && !!user, user?.id);
  const notifications = useNotificationCount();
  const prefs = useRef(sidebar.data.prefs);
  prefs.current = sidebar.data.prefs;

  useEffect(() => {
    if (!user || currentUserId() !== user.id || !spacesReady || !conversationsReady || conversationsError || !unreadsReady) return;
    const snapshot = { spaces, channels: storedChannels, channelsFor, conversations, unreads, threadsUnread, todoCount };
    try { sessionStorage.setItem(homeSnapshotKey(user.id), JSON.stringify(snapshot)); } catch { /* session cache is best-effort */ }
  }, [user, spaces, spacesReady, storedChannels, channelsFor, conversations, conversationsReady, conversationsError, unreads, unreadsReady, threadsUnread, todoCount]);

  const preferredSlug = slugParam ?? (spacesReady ? loadSetting<string | null>(LAST_SPACE, null) : null);
  const slug = spacesReady && !spaces.some(item => item.slug === preferredSlug) ? spaces[0]?.slug ?? null : preferredSlug;
  const space = spaces.find(item => item.slug === slug) ?? null;
  const spaceSlug = space?.slug ?? null;
  const channels = channelsFor === spaceSlug ? storedChannels : [];
  const activeSpace = useRef(spaceSlug);
  activeSpace.current = spaceSlug;
  const channelRequest = useRef(0);
  const unreadRequest = useRef(0);

  useEffect(() => {
    if (!spacesReady || switcherInitialized.current) return;
    switcherInitialized.current = true;
    try {
      const saved = localStorage.getItem('hive.switcher.open');
      setSwitcherOpen(saved === 'true');
    } catch { setSwitcherOpen(false); }
  }, [spacesReady, spaces.length]);
  const saveSwitcherState = useCallback((next: boolean) => {
    setSwitcherOpen(next);
    try { localStorage.setItem('hive.switcher.open', String(next)); } catch { /* storage unavailable */ }
  }, []);
  const toggleSwitcher = useCallback(() => {
    keyboardOpenedSwitcher.current = false;
    setSwitcherOpen(open => {
      const next = !open;
      try { localStorage.setItem('hive.switcher.open', String(next)); } catch { /* storage unavailable */ }
      return next;
    });
  }, []);
  const openSwitcher = useCallback(() => saveSwitcherState(true), [saveSwitcherState]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || isTextEntryTarget(event.target)) return;
      if (event.key === 'Escape' && document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]')) return;
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        const opening = !switcherOpen;
        keyboardOpenedSwitcher.current = opening;
        saveSwitcherState(opening);
      } else if (event.key === 'Escape' && switcherOpen && keyboardOpenedSwitcher.current) {
        keyboardOpenedSwitcher.current = false;
        saveSwitcherState(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [spaces.length, switcherOpen, saveSwitcherState]);

  const go = useCallback((params: Record<string, string | null | undefined>) => {
    const next = new URLSearchParams();
    const merged = { s: slug, ...params };
    for (const [key, value] of Object.entries(merged)) if (value) next.set(key, value);
    router.push(`/home?${next}`);
  }, [router, slug]);

  // Opening Hive returns you to the last channel or conversation you had open in this space
  // (or #general the first time) instead of always starting on Unreads.
  useEffect(() => {
    if (!slug || !selected) return;
    if (channels.some(item => item.id === selected) || conversations.some(item => item.id === selected)) saveSetting(`hive:last-open:${slug}`, selected);
  }, [slug, selected, channels, conversations]);
  useEffect(() => {
    // On phones the root route is the conversation list, not the last open chat.
    if (window.matchMedia('(width < 760px)').matches) return;
    if (selected || view || !slug || channelsFor !== slug || !conversationsReady) return;
    const last = loadSetting<string | null>(`hive:last-open:${slug}`, null);
    const known = (id: string | null) => !!id && (channels.some(item => item.id === id) || conversations.some(item => item.id === id));
    const fallback = channels.find(item => item.name === 'general' && item.type !== 'voice') ?? channels.find(item => item.type !== 'voice');
    const target = known(last) ? last : fallback?.id ?? null;
    if (target) router.replace(`/home?${new URLSearchParams({ s: slug, c: target })}`);
  }, [selected, view, slug, channelsFor, conversationsReady, channels, conversations, router]);

  // Data loading -------------------------------------------------------------------------
  useEffect(() => {
    if (loading || !user) return;
    const refresh = () => apiData<Space[]>('/api/me/spaces').then(list => { setSpaces(list.map(space => ({ ...space, kind: space.kind ?? (space.type === 'community' ? 'community' : 'work') }))); setSpacesReady(true); setSpacesConfirmed(true); })
      .catch(cause => { setError(requestError(cause)); setSpacesReady(true); setSpacesConfirmed(false); });
    void refresh();
    socket.on('spaces:updated', refresh).on('space:activity', refresh).on('read:updated', refresh).on('connect', refresh);
    window.addEventListener(SPACES_CHANGED, refresh);
    return () => { socket.off('spaces:updated', refresh).off('space:activity', refresh).off('read:updated', refresh).off('connect', refresh); window.removeEventListener(SPACES_CHANGED, refresh); };
  }, [loading, user]);

  const loadChannels = useCallback(async () => {
    if (!spaceSlug || activeSpace.current !== spaceSlug) return [];
    const request = ++channelRequest.current;
    setChannelError(null);
    try {
      const list = await apiData<Channel[]>(`/api/spaces/${encodeURIComponent(spaceSlug)}/channels`);
      if (activeSpace.current === spaceSlug && request === channelRequest.current) {
        setChannels(list); setChannelsFor(spaceSlug);
      }
      return list;
    } catch (cause) {
      if (activeSpace.current === spaceSlug && request === channelRequest.current) {
        setChannelError({ slug: spaceSlug, message: requestError(cause) });
      }
      throw cause;
    }
  }, [spaceSlug]);
  useEffect(() => {
    if (!spaceSlug) { setChannels([]); setChannelsFor(null); return; }
    saveSetting(LAST_SPACE, spaceSlug);
    void loadChannels().catch(() => {});
    return () => { channelRequest.current++; };
  }, [spaceSlug, loadChannels]);

  const loadConversations = useCallback(() => {
    const request = ++conversationsRequest.current;
    const identity = currentUserId();
    setConversationsError(null);
    apiData<Conversation[]>('/api/dms').then(list => {
      if (request !== conversationsRequest.current || currentUserId() !== identity) return;
      setConversations(list); setConversationsReady(true);
    }).catch(cause => {
      if (request !== conversationsRequest.current || currentUserId() !== identity) return;
      setConversationsError(requestError(cause)); setConversationsReady(true);
    });
  }, []);
  const loadUnreads = useCallback(() => {
    const request = ++unreadRequest.current;
    setUnreadsError(false);
    apiData<{ items: UnreadItem[] }>('/api/me/unreads')
      .then(page => {
        if (request === unreadRequest.current) { setUnreads(page.items); setUnreadsReady(true); }
      })
      .catch(() => { if (request === unreadRequest.current) setUnreadsError(true); });
  }, []);
  const loadThreads = useCallback(() => {
    apiData<{ items: ThreadItem[] }>('/api/me/threads?limit=50')
      .then(page => setThreadsUnread(page.items.filter(item => item.unread_replies > 0).length)).catch(() => {});
  }, []);
  const loadTodoCount = useCallback(() => {
    tasksApi.dueCount().then(result => setTodoCount(result.due_count)).catch(() => {});
  }, []);
  const refreshConversations = useDebounced(loadConversations, 300);
  const refreshTodoCount = useDebounced(loadTodoCount, 300);
  const refreshChannels = useDebounced(() => { void loadChannels().catch(() => {}); }, 300);
  const refreshUnreads = useDebounced(loadUnreads, 400);
  const refreshThreads = useDebounced(() => { loadThreads(); setThreadsVersion(value => value + 1); }, 400);

  useEffect(() => {
    if (loading || !user) return;
    loadConversations(); loadUnreads(); loadThreads(); loadTodoCount();
  }, [loading, user, loadConversations, loadUnreads, loadThreads, loadTodoCount]);

  // A conversation opened elsewhere (search, profiles) shows up without waiting for a refresh.
  useEffect(() => {
    const onOpened = (event: Event) => addConversation((event as CustomEvent<Conversation>).detail);
    window.addEventListener(DM_OPENED, onOpened);
    return () => window.removeEventListener(DM_OPENED, onOpened);
  });

  // The rail badge follows to-dos assigned to or finished by the viewer, here or in another tab.
  useEffect(() => {
    if (!user) return;
    socket.on('task:updated', refreshTodoCount).on('connect', refreshTodoCount);
    window.addEventListener(TASKS_CHANGED, refreshTodoCount);
    const midnight = setInterval(refreshTodoCount, 10 * 60_000);
    return () => { socket.off('task:updated', refreshTodoCount).off('connect', refreshTodoCount); window.removeEventListener(TASKS_CHANGED, refreshTodoCount); clearInterval(midnight); };
  }, [user, refreshTodoCount]);

  // Links to a message (from a to-do) scroll to it once the conversation has loaded.
  useEffect(() => {
    if (!messageParam || !selected) return;
    let tries = 0;
    const timer = setInterval(() => {
      const element = document.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(messageParam)}"]`);
      if (element) {
        element.scrollIntoView({ block: 'center' });
        element.classList.add('bg-brand-soft');
        setTimeout(() => element.classList.remove('bg-brand-soft'), 2500);
      }
      if (element || ++tries > 20) clearInterval(timer);
    }, 300);
    return () => clearInterval(timer);
  }, [messageParam, selected]);

  useEffect(() => { setAudioConversation(selected); return () => setAudioConversation(null); }, [selected]);


  // Live updates --------------------------------------------------------------------------
  useEffect(() => {
    if (!user || !space) return;
    const watch = () => { if (socket.connected) socket.emit('space:watch', { spaceId: space.id }, () => {}); };
    watch();
    socket.on('connect', watch);
    return () => {
      socket.off('connect', watch);
      if (socket.connected) socket.emit('space:unwatch', { spaceId: space.id }, () => {});
    };
  }, [user, space]);

  useEffect(() => {
    if (!user) return;
    const onChannelActivity = (data: { channelId: string; authorId: string; messageId?: string }) => {
      if (data.authorId === user.id) return;
      // Chime for conversations you aren't looking at, unless they are set to quiet.
      if ((data.channelId !== selected || document.hidden) && !space?.muted && !prefs.current[data.channelId]) playSound('channel_message', 'messages', data.messageId ? `message:${data.messageId}` : undefined);
      if (data.channelId !== selected && prefs.current[data.channelId]) refreshChannels();
      else if (data.channelId !== selected) {
        setChannels(list => list.map(item => item.id === data.channelId ? { ...item, unread: item.unread + 1 } : item));
      }
      refreshUnreads();
    };
    const onDm = (data: { channelId?: string; authorId?: string; parentId?: string; messageId?: string }) => {
      refreshConversations(); refreshUnreads();
    };
    const onRead = (data: { channelId: string }) => {
      setChannels(list => list.map(item => item.id === data.channelId ? { ...item, unread: 0 } : item));
      refreshConversations(); refreshUnreads();
    };
    const onPresence = (data: { userId: string; online: boolean }) => setConversations(list => list.map(item => ({
      ...item, participants: item.participants.map(person => person.id === data.userId ? { ...person, online: data.online } : person),
    })));
    const onReconnect = () => { refreshConversations(); refreshUnreads(); refreshThreads(); };
    // Another tab changed a notification level: counts everywhere may change.
    const onSidebar = () => { refreshConversations(); refreshUnreads(); refreshChannels(); window.dispatchEvent(new Event(SPACES_CHANGED)); };
    socket.on('channel:activity', onChannelActivity).on('dm:activity', onDm).on('read:updated', onRead)
      .on('space:activity', refreshUnreads).on('spaces:updated', refreshUnreads)
      .on('thread:activity', refreshThreads).on('thread:read', refreshThreads).on('presence', onPresence).on('connect', onReconnect)
      .on('sidebar:updated', onSidebar);
    return () => {
      socket.off('channel:activity', onChannelActivity).off('dm:activity', onDm).off('read:updated', onRead)
        .off('space:activity', refreshUnreads).off('spaces:updated', refreshUnreads)
        .off('thread:activity', refreshThreads).off('thread:read', refreshThreads).off('presence', onPresence).off('connect', onReconnect)
        .off('sidebar:updated', onSidebar);
    };
  }, [user, selected, space?.muted, refreshConversations, refreshUnreads, refreshThreads, refreshChannels]);

  // Private channels appear or disappear when someone adds or removes the viewer.
  useEffect(() => {
    if (!user) return;
    const onChannelChange = (data: { channelId: string; spaceId: string }, removed: boolean) => {
      if (data.spaceId !== space?.id) return;
      loadChannels().catch(() => {});
      if (removed && data.channelId === selected) go({ c: null });
    };
    const onAdded = (data: { channelId: string; spaceId: string }) => onChannelChange(data, false);
    const onRemoved = (data: { channelId: string; spaceId: string }) => onChannelChange(data, true);
    socket.on('channel:added', onAdded).on('channel:removed', onRemoved);
    return () => { socket.off('channel:added', onAdded).off('channel:removed', onRemoved); };
  }, [user, space?.id, selected, loadChannels, go]);

  async function channelCreated(created: Channel) {
    await loadChannels().catch(() => {});
    go({ c: created.id });
  }
  function startHuddle() {
    const voice = channels.find(item => item.type === 'voice');
    if (!voice) { go({ view: 'directory', dir: 'channels' }); return; }
    void calls.join(voice.id, `${space?.name ?? 'Space'} huddle`).then(() => {
      if (calls.getState().status !== 'error') calls.setStageOpen(true);
    });
  }

  const reloadTimers = useCallback(() => { loadConversations(); void loadChannels().catch(() => {}); }, [loadConversations, loadChannels]);
  useEffect(() => {
    if (!user) return;
    socket.on('channel:disappearing', reloadTimers).on('message:expired', refreshUnreads);
    return () => { socket.off('channel:disappearing', reloadTimers).off('message:expired', refreshUnreads); };
  }, [user, reloadTimers, refreshUnreads]);

  const markRead = useCallback((channelId: string) => {
    setChannels(list => list.map(item => item.id === channelId && item.unread ? { ...item, unread: 0 } : item));
    setConversations(list => list.map(item => item.id === channelId && item.unread ? { ...item, unread: 0 } : item));
    window.dispatchEvent(new Event(DMS_CHANGED));
    refreshUnreads();
  }, [refreshUnreads]);

  useEffect(() => { if (threadParam) refreshThreads(); }, [threadParam, refreshThreads]);
  const toggleStar = (id: string) => {
    const on = !sidebar.data.stars.includes(id);
    sidebar.setData(current => ({ ...current, stars: on ? [...current.stars, id] : current.stars.filter(item => item !== id) }));
    (on ? sidebarApi.star(id) : sidebarApi.unstar(id)).catch(cause => setError(requestError(cause))).finally(sidebar.reload);
  };
  const changeLevel = (id: string, level: NotifyLevel) => {
    sidebar.setData(current => {
      const next = { ...current.prefs };
      if (level === 'all') delete next[id]; else next[id] = level;
      return { ...current, prefs: next };
    });
    sidebarApi.setLevel(id, level).catch(cause => setError(requestError(cause))).finally(() => {
      sidebar.reload(); refreshConversations(); refreshUnreads(); refreshChannels(); window.dispatchEvent(new Event(SPACES_CHANGED));
    });
  };
  const controls = (id: string) => ({
    starred: sidebar.data.stars.includes(id), onStar: () => toggleStar(id),
    level: sidebar.data.prefs[id] ?? 'all', onLevel: (level: NotifyLevel) => changeLevel(id, level),
  });

  // Actions ------------------------------------------------------------------------------
  /** Shows a just-opened conversation immediately; the full list refreshes in the background. */
  function addConversation(conversation: Conversation) {
    setConversations(list => list.some(item => item.id === conversation.id) ? list : [conversation, ...list]);
    refreshConversations();
  }
  async function openPerson(username: string) {
    try {
      const conversation = await apiData<Conversation>('/api/dms', { method: 'POST', body: JSON.stringify({ usernames: [username] }) });
      addConversation(conversation);
      go({ c: conversation.id });
    } catch (cause) { setError(requestError(cause)); }
  }
  function openPlace(place: Place, threadId?: string) {
    router.push(placeHref(place, slug, threadId));
  }
  function markUnreadItem(item: UnreadItem) {
    const newest = item.items.at(-1)?.id;
    if (newest && socket.connected) socket.emit('read:update', { channelId: item.channel.id, messageId: newest }, () => {});
    setUnreads(list => list.filter(entry => entry.channel.id !== item.channel.id));
    markRead(item.channel.id);
  }

  // Render -------------------------------------------------------------------------------
  if (!loading && !user) {
    return <main className="mx-auto max-w-md px-4 py-16 text-center">
      <h1 className="mb-3 text-2xl font-bold">Home</h1>
      <p className="text-white/60"><Link className="text-amber-400" href="/login?next=/home">Log in</Link> to see your channels and conversations.</p>
    </main>;
  }

  const conversation = conversations.find(item => item.id === selected) ?? null;
  const channel = channels.find(item => item.id === selected) ?? null;
  // Old workspace Photos links open Files; community and DM Photos remain available.
  const tab: ChatTab = requestedTab === 'photos' && !conversation && channel && space?.type === 'workspace' ? 'files' : requestedTab;
  const myRank = space?.my_role ? rank[space.my_role] : 0;
  const openingConversation = !!selected && !view && !conversation && !channel &&
    (!spacesReady || !conversationsReady || (!!spaceSlug && channelsFor !== spaceSlug && channelError?.slug !== spaceSlug));
  const firstUse = !view && !selected && spacesConfirmed && !spaces.length && conversationsReady && !conversationsError && !conversations.length;
  const unreadTotal = unreads.reduce((sum, item) => sum + item.unread, 0);
  const showView = view === 'tools' || view === 'admin' || view === 'unreads' || view === 'threads' || view === 'directory' || view === 'todos' || view === 'drafts' || view === 'inbox' || view === 'saved' || view === 'files' || (!conversation && !channel);
  const activeView = view === 'tools' || view === 'admin' || view === 'directory' || view === 'todos' || view === 'drafts' || view === 'saved' || view === 'files' || view === 'inbox' ? view : showView && view !== 'threads' ? 'unreads' : view;
  const threadChange = (id: string | null) => go({ c: selected, t: id });
  const headerProps = { onHome: () => go({}) };

  let main;
  if (firstUse && user) return <FirstRun choose={search.get('onboarding') === 'choose'}/>;
  if (view === 'tools' || view === 'admin') {
    const tooltab=search.get('tooltab');
    main = <><ChatHeader {...headerProps} title={view==='admin'?'Admin':'Agents & tools'} /><ConnectedTools key={space?.id ?? 'none'} space={space} channels={channels} adminView={view==='admin'} tab={tooltab==='agents'||tooltab==='workflows'||tooltab==='native'||tooltab==='mcp'?tooltab:'apps'} onTab={next=>go({view:'tools',tooltab:next})}/></>;
  } else if (view === 'todos' && user) {
    main = <>
      <ChatHeader {...headerProps} title="Tasks" />
      <TodosView userId={user.id} />
    </>;
  } else if (view === 'inbox') {
    main = <>
      <ChatHeader {...headerProps} title="Activity" />
      <InboxView />
    </>;
  } else if (view === 'saved') {
    main = <>
      <ChatHeader {...headerProps} title="Saved items" />
      <SavedView />
    </>;
  } else if (view === 'files') {
    main = <>
      <ChatHeader {...headerProps} title="All files" />
      <FilesView spaces={spaces} />
    </>;
  } else if (view === 'directory') {
    main = <>
      <ChatHeader {...headerProps} title={directoryTab === 'recent' ? 'Direct messages' : 'Directories'} />
      <DirectoryView conversations={conversations} ready={conversationsReady} conversationError={conversationsError} onRetryConversations={loadConversations} space={space} tab={directoryTab} onTab={next => go({ view: 'directory', dir: next === 'people' ? null : next })}
        onMessage={username => void openPerson(username)} onOpenChannel={id => go({ c: id })} />
    </>;
  } else if (conversation) {
    main = <>
      <ChatHeader {...headerProps} conversation={conversation} tab={tab} onTab={next => go({ c: conversation.id, tab: next === 'messages' ? null : next })}
        onError={setError} onTimerChanged={reloadTimers} {...controls(conversation.id)} />
      {tab === 'photos' || tab === 'files' ? <FilesView photos={tab === 'photos'} key={conversation.id + tab} channelId={conversation.id} />
        : tab === 'docs' && user ? <DocsView key={conversation.id} channelId={conversation.id} userId={user.id} canWrite docId={docParam}
        onOpen={id => go({ c: conversation.id, tab: 'docs', doc: id })} />
        : tab === 'todos' && user ? <div className="min-h-0 flex-1 overflow-y-auto"><TodoList key={conversation.id} scope="channel" channelId={conversation.id} userId={user.id}
          emptyTitle="No to-dos here yet" emptyText="Keep track of what needs doing in this conversation. Anyone in it can add and tick off to-dos." /></div>
        : <ChannelChat key={conversation.id} channel={{ id: conversation.id, name: conversationTitle(conversation) }}
        placeholder={`Message ${conversationTitle(conversation)}`} reason={conversation.read_only ? 'Hive reminders are read-only' : ''} canModerate={false} tracksReads onRead={markRead}
        encrypted={!!conversation.encrypted} allowViewOnce={!conversation.encrypted && !conversation.read_only}
        threadId={threadParam} onThreadChange={threadChange} />}
    </>;
  } else if (channel && space) {
    main = <>
      <ChatHeader {...headerProps} channel={channel} space={space} tab={tab} onTab={next => go({ c: channel.id, tab: next === 'messages' ? null : next })}
        onError={setError} onTimerChanged={reloadTimers} {...controls(channel.id)}
        onLeft={() => { void loadChannels().catch(() => {}); go({ c: null }); }} />
      {channel.type === 'voice' ? <VoiceRoom channelId={channel.id} title={channel.name}
        reason={!space.my_role ? 'Join this space to use voice' : space.my_role === 'guest' ? 'Guests can listen only in text channels' : ''} />
        : tab === 'photos' || tab === 'files' ? <FilesView photos={tab === 'photos'} key={channel.id + tab} channelId={channel.id} />
        : tab === 'docs' && user ? <DocsView key={channel.id} channelId={channel.id} slug={space.slug} userId={user.id}
          canWrite={!!space.my_role && space.my_role !== 'guest'} docId={docParam} onOpen={id => go({ c: channel.id, tab: 'docs', doc: id })} />
        : tab === 'todos' && user ? <div className="min-h-0 flex-1 overflow-y-auto"><TodoList key={channel.id} scope="channel" channelId={channel.id} userId={user.id}
          canWrite={!!space.my_role && space.my_role !== 'guest'} emptyTitle="No to-dos here yet"
          emptyText="Keep track of what needs doing in this channel. Anyone who can post here can add and tick off to-dos." /></div>
        : tab === 'posts' ? <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        <Suspense fallback={<LoadingState label="Loading posts" />}><PostFeed key={channel.id} space={space} channelId={channel.id} /></Suspense>
      </div> : <ChannelChat key={channel.id} channel={channel} channels={channels} space={space} placeholder={`Message #${channel.name}`}
        reason={!space.my_role ? 'Join this space to chat'
          : space.my_role === 'guest' ? 'You have read-only access' : ''}
        canModerate={myRank >= rank.moderator} tracksReads={!!space.my_role} onRead={markRead}
        threadId={threadParam} onThreadChange={threadChange} />}
    </>;
  } else if (view === 'drafts') {
    main = <>
      <ChatHeader {...headerProps} title="Drafts & scheduled" />
      <DraftsView key={search.get('drafttab') ?? 'drafts'} initialTab={search.get('drafttab') === 'scheduled' ? 'scheduled' : search.get('drafttab') === 'reminders' ? 'reminders' : 'drafts'} onOpen={(place, threadId) => openPlace(place, threadId ?? undefined)} />
    </>;
  } else if (view === 'threads') {
    main = <>
      <ChatHeader {...headerProps} title="Threads" />
      <ThreadsView version={threadsVersion} userId={user?.id} onOpen={item => openPlace(item.channel, item.parent.id)} />
    </>;
  } else if (openingConversation) {
    main = <LoadingState label="Opening conversation" />;
  } else {
    main = <>
      <ChatHeader {...headerProps} title="Unreads" />
      {selected && conversations.length + channels.length > 0 && <p className="mb-3 text-sm text-white/50">That conversation isn&apos;t in this space. Showing your unread messages instead.</p>}
      <UnreadsView items={unreads} ready={unreadsReady} loadError={unreadsError} onRetry={loadUnreads} userId={user?.id} onOpen={(place, threadId) => openPlace(place, threadId)} onMarkRead={markUnreadItem} />
    </>;
  }

  // Full-screen app shell: workspace rail, conversation sidebar, then the open conversation.
  return <main data-mobile-screen={selected && !showView ? 'chat' : view || selected || firstUse ? 'view' : 'home'} className="hive-home flex h-dvh flex-col overflow-hidden bg-canvas">
    <Rail spaces={spaces} current={space?.slug ?? null} onSwitch={next => go({ s: next })} unread={notifications} todos={todoCount}
      switcherOpen={switcherOpen} onToggleSwitcher={toggleSwitcher} onNewHuddle={startHuddle}>
    <div className="home-sidebar">
      <aside className="h-full w-full min-[760px]:w-[257px]">
        <Sidebar spaces={spaces} space={space} channels={channels} conversations={conversations}
          selected={selected} toolTab={search.get('tooltab')} view={view || selected ? activeView : null} onNewHuddle={startHuddle}
          unreadTotal={unreadTotal} threadsUnread={threadsUnread}
          data={sidebar.data} update={sidebar.setData} onChanged={sidebar.reload}
          onBrowseChannels={() => go({ view: 'directory', dir: 'channels' })}
          switcherOpen={switcherOpen} onToggleSwitcher={toggleSwitcher} onOpenSwitcher={openSwitcher}
          onSwitchSpace={next => go({ s: next })} onOpen={id => go({ c: id })} onConversation={addConversation} onView={next => go({ view: next })}
          onChannelCreated={channel => void channelCreated(channel)} />
      </aside>
    </div>
    <section className="conversation-canvas relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface px-3 py-3 sm:px-6 sm:py-4">
      {error && <p role="alert" className="mb-2 text-sm text-rose-500">{error}</p>}
      {channelError && channelError.slug === spaceSlug && <div role="alert" className="mb-2 flex items-center gap-2 text-sm text-rose-500">
        <span>Could not load channels. {channelError.message}</span>
        <UiButton type="button" onClick={() => void loadChannels().catch(() => {})}>Retry channels</UiButton>
      </div>}
      <WorkspaceLoadingScope>{main}</WorkspaceLoadingScope>
    </section>
    </Rail>
  </main>;
}
