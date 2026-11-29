'use client';

import { Button as UiButton, EmptyState, ErrorState, LoadingState, Select as UiSelect } from '@hive/ui';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Avatar } from '../ui/avatar';
import { Icon } from '../ui/icons';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '../../lib/auth';
import { fetchPosts, type Post, type VoteResult } from '../../lib/posts';
import { apiData, requestError, type Space } from '../../lib/spaces';
import { socket } from '../../lib/socket';
import { PostCard } from './post-card';
import { PostComposerDialog } from './post-composer-dialog';

export function PostFeed({ space, channelId, channelName, channelPrivate }: { space?: Space; channelId?: string; channelName?: string; channelPrivate?: boolean }) {
  const { user, loading } = useAuth();
  const search = useSearchParams();
  const router = useRouter();
  const sort = ['hot', 'new', 'top'].includes(search.get('sort') ?? '') ? search.get('sort')! : 'hot';
  const period = search.get('t') ?? 'week';
  const path = channelId ? `/api/channels/${encodeURIComponent(channelId)}/posts`
    : space ? `/api/spaces/${encodeURIComponent(space.slug)}/posts` : '/api/feed';
  const [posts, setPosts] = useState<Post[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [memberships, setMemberships] = useState<Space[]>([]);
  const [composerOpen, setComposerOpen] = useState(false);
  const version = useRef(0);
  const paging = useRef(false);
  const load = useCallback(async () => {
    const current = ++version.current;
    setBusy(true); setError('');
    try {
      const page = await fetchPosts(path, new URLSearchParams({ sort, t: period }));
      if (version.current === current) { setPosts(page.items); setCursor(page.next_cursor); }
    } catch (cause) { if (version.current === current) setError(requestError(cause)); }
    finally { if (version.current === current) setBusy(false); }
  }, [path, sort, period]);
  useEffect(() => { if (!loading) void load(); return () => { version.current++; }; }, [load, loading, user?.id]);
  useEffect(() => {
    if (!user) { setMemberships([]); return; }
    let active = true;
    apiData<Space[]>('/api/me/spaces').then(value => { if (active) setMemberships(value); }).catch(() => {});
    return () => { active = false; };
  }, [user?.id]);
  useEffect(() => {
    if (!user) return;
    const ids = space ? [space.id] : memberships.map(item => item.id);
    const watch = () => {
      if (channelId) socket.emit('channel:join', { channelId }, () => {});
      else ids.forEach(spaceId => socket.emit('space:watch', { spaceId }, () => {}));
    };
    if (socket.connected) watch();
    const score = (data: { postId: string; score: number; upvotes: number; downvotes: number; channelId?: string | null }) => {
      if (channelId && data.channelId !== channelId) return;
      setPosts(list => list.map(post => post.id === data.postId ? { ...post, score: data.score, upvotes: data.upvotes, downvotes: data.downvotes } : post));
    };
    const newPost = (data: { spaceId: string; postId: string; channelId?: string | null }) => {
      if (channelId) { if (data.channelId === channelId) void load(); return; }
      if (data.channelId || !ids.includes(data.spaceId)) return;
      void load();
    };
    socket.on('connect', watch).on('post:score', score).on('post:new', newPost);
    return () => {
      socket.off('connect', watch).off('post:score', score).off('post:new', newPost);
      if (socket.connected && channelId) socket.emit('channel:leave', { channelId }, () => {});
      else ids.forEach(spaceId => { if (socket.connected) socket.emit('space:unwatch', { spaceId }, () => {}); });
    };
  }, [user?.id, space?.id, channelId, memberships, load]);
  function change(key: string, value: string) {
    const params = new URLSearchParams(search.toString()); params.set(key, value); router.push(`?${params}`);
  }
  async function more() {
    if (!cursor || paging.current) return;
    paging.current = true; const current = version.current;
    try {
      const page = await fetchPosts(path, new URLSearchParams({ sort, t: period, cursor }));
      if (current === version.current) {
        setPosts(list => [...list, ...page.items.filter(post => !list.some(item => item.id === post.id))]);
        setCursor(page.next_cursor);
      }
    } catch (cause) { setError(requestError(cause)); }
    finally { paging.current = false; }
  }
  const update = (id: string, value: VoteResult) => setPosts(list => list.map(post => post.id === id ? { ...post, ...value } : post));
  const postableSpaces = space ? (space.my_role && space.my_role !== 'guest' ? [space] : []) : memberships.filter(item => item.my_role && item.my_role !== 'guest');
  function addPublished(post: Post) { if (!space || post.space.id === space.id) setPosts(list => [post, ...list.filter(item => item.id !== post.id)]); }

  return <div className="post-feed-column min-w-0 space-y-4">
    {!space && <div className="flex min-w-0 items-end justify-between gap-3"><div><h2 className="text-sm font-semibold text-[var(--muted)]">Your network</h2><p className="mt-0.5 text-xs text-[var(--muted)]">Updates from the spaces you belong to.</p></div><Link href="/search" aria-label="Search posts" title="Search" className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg-base)]"><Icon name="search" size={17} /></Link></div>}
    {user && !!postableSpaces.length && <div className="post-quick-composer">
      <Avatar name={user.username} src={user.avatar_url} size={38} />
      <UiButton type="button" variant="ghost" className="post-quick-prompt" onClick={() => setComposerOpen(true)}>Share something with your team…</UiButton>
      <div className="hidden items-center gap-1 sm:flex">
        <UiButton type="button" variant="ghost" className="post-quick-action" onClick={() => setComposerOpen(true)}><Icon name="image" size={17} /><span className="post-quick-action-label">Photo</span></UiButton>
        <UiButton type="button" variant="ghost" className="post-quick-action" onClick={() => setComposerOpen(true)}><Icon name="video" size={17} /><span className="post-quick-action-label">Video</span></UiButton>
        <UiButton type="button" variant="ghost" className="post-quick-action" onClick={() => setComposerOpen(true)}><Icon name="file" size={17} /><span className="post-quick-action-label">File</span></UiButton>
      </div>
    </div>}
    <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] pb-3">
      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Post sorting">
        {([['hot', 'Trending', 'trending'], ['new', 'Latest', 'sparkles'], ['top', 'Top', 'activity']] as const).map(([value, label, icon]) =>
          <UiButton key={value} role="tab" aria-selected={sort === value} aria-pressed={sort === value} onClick={() => change('sort', value)}
            className={`flex !min-h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition ${sort === value ? 'bg-brand-soft text-brand-soft-fg' : 'text-[var(--muted)] hover:bg-[var(--surface-2)] hover:text-[var(--fg-base)]'}`}>
            <Icon name={icon} size={15} />{label}</UiButton>)}
      </div>
      {sort === 'top' && <UiSelect aria-label="Time range" value={period} onChange={event => change('t', event.target.value)} className="!min-h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm">
        {Object.entries({ day: 'Today', week: 'This week', month: 'This month', year: 'This year', all: 'All time' }).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </UiSelect>}
      {!!user && <Link href="/home?view=saved" className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-[var(--muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg-base)]"><Icon name="bookmark" size={15} />Saved</Link>}
      {!!user && !!postableSpaces.length && <UiButton type="button" variant="primary" className="ml-auto !min-h-9 !rounded-lg !px-3 !text-sm !font-semibold" onClick={() => setComposerOpen(true)}><Icon name="plus" size={16} />Create post</UiButton>}
    </div>
    {error && <ErrorState layout="compact" title="Posts could not be loaded" description={error}><UiButton variant="secondary" onClick={() => void load()}>Try again</UiButton></ErrorState>}
    {busy && !posts.length && !error ? <LoadingState label="Loading posts" className="post-feed-state" /> : !posts.length && !error ? <EmptyState layout="section" className="post-feed-state" icon={<Icon name="edit" size={21} />} title="No posts yet" description={space ? `Start the conversation in ${space.name}.` : 'Share an update, idea, or question with a space you belong to.'}>
      {!!user && !!postableSpaces.length && <UiButton type="button" variant="primary" onClick={() => setComposerOpen(true)}><Icon name="plus" size={16} />Create your first post</UiButton>}
    </EmptyState> : null}
    {posts.map(post => {
      const role = space?.my_role ?? memberships.find(item => item.id === post.space.id)?.my_role;
      return <PostCard key={post.id} post={post} combined={!space} reason={!user ? 'Log in to vote' : !role || role === 'guest' ? 'Join to vote' : ''} onChange={value => update(post.id, value)} />;
    })}
    {cursor && !busy && <UiButton className="auth-button mx-auto block" onClick={() => void more()}>Load more</UiButton>}
    <PostComposerDialog open={composerOpen} onOpenChange={setComposerOpen} spaces={postableSpaces} initialSpace={space} channelId={channelId} channelName={channelName} channelPrivate={channelPrivate} userId={user?.id ?? ''} username={user?.username} avatarUrl={user?.avatar_url} onPublished={addPublished} />
  </div>;
}
