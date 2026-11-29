'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { PostFeed } from '../../components/posts/post-feed';
import { colourFor } from '../../components/ui/avatar';
import { Icon } from '../../components/ui/icons';
import { useAuth } from '../../lib/auth';
import { socket } from '../../lib/socket';
import { SPACES_CHANGED, apiData, type Space } from '../../lib/spaces';
import { LoadingState } from '@hive/ui';

function SpaceRow({ space, meta }: { space: Space; meta: string }) {
  return <li><Link href={`/s/${space.slug}`} className="flex items-center gap-3 rounded-lg px-2 py-2 transition hover:bg-[var(--surface-2)]">
    <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold" style={{ background: colourFor(space.slug), color: '#fff' }}>{space.name[0]?.toUpperCase()}</span>
    <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{space.name}</span><span className="block truncate text-xs text-[var(--muted)]">{meta}</span></span>
  </Link></li>;
}

function FeedContent() {
  const { user, loading } = useAuth();
  const [mine, setMine] = useState<Space[]>([]);
  const [trending, setTrending] = useState<Space[]>([]);
  useEffect(() => {
    if (loading) return;
    let active = true;
    const load = () => {
      if (user) void apiData<Space[]>('/api/me/spaces').then(value => { if (active) setMine(value); }).catch(() => {});
      else setMine([]);
      void apiData<Space[] | { items: Space[] }>('/api/spaces').then(value => {
        if (active) setTrending((Array.isArray(value) ? value : value.items).filter(space => space.type === 'community').sort((a, b) => b.member_count - a.member_count).slice(0, 5));
      }).catch(() => {});
    };
    load(); window.addEventListener(SPACES_CHANGED, load); window.addEventListener('focus', load); socket.on('spaces:updated', load);
    return () => { active = false; window.removeEventListener(SPACES_CHANGED, load); window.removeEventListener('focus', load); socket.off('spaces:updated', load); };
  }, [loading, user]);
  return <main className="mx-auto grid max-w-6xl gap-6 px-4 py-7 lg:grid-cols-[minmax(0,1fr)_280px]">
    <div className="min-w-0 space-y-4">
      <header className="flex items-end justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div><p className="text-xs font-semibold uppercase tracking-[.12em] text-[var(--brand-strong)]">Hive feed</p><h1 className="mt-1 text-3xl font-bold tracking-tight">Posts</h1><p className="mt-1 text-sm text-[var(--muted)]">Ideas and updates from the spaces you belong to.</p></div>
        <Link href="/search" className="mb-0.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg-base)]" aria-label="Search posts" title="Search"><Icon name="search" size={18} /></Link>
      </header>
      {!loading && <Suspense fallback={<LoadingState label="Loading posts" className="post-feed-state" />}><PostFeed /></Suspense>}
    </div>
    <aside className="hidden space-y-4 lg:block">
      {user && <section className="post-feed-card p-3">
        <h2 className="mb-1 px-2 pt-1 text-sm font-semibold">Your spaces</h2>
        {mine.length ? <ul>{mine.slice(0, 6).map(space => <SpaceRow key={space.id} space={space} meta={`${space.member_count} ${space.member_count === 1 ? 'member' : 'members'} · ${space.my_role}`} />)}</ul>
          : <p className="px-2 py-3 text-sm text-[var(--muted)]">You haven’t joined a space yet.</p>}
      </section>}
      <section className="post-feed-card p-3">
        <h2 className="mb-1 flex items-center gap-2 px-2 pt-1 text-sm font-semibold"><Icon name="trending" size={16} className="text-[var(--brand-strong)]" />Trending communities</h2>
        {trending.length ? <ul>{trending.map(space => <SpaceRow key={space.id} space={space} meta={`${space.member_count} ${space.member_count === 1 ? 'member' : 'members'}`} />)}</ul>
          : <p className="px-2 py-3 text-sm text-[var(--muted)]">No communities yet.</p>}
        <Link href="/spaces" className="mt-1 block px-2 py-2 text-sm font-semibold text-[var(--brand-strong)] hover:underline">Explore communities</Link>
      </section>
    </aside>
  </main>;
}

export default function FeedPage() {
  return <Suspense fallback={<LoadingState label="Loading feed" />}><FeedContent /></Suspense>;
}
