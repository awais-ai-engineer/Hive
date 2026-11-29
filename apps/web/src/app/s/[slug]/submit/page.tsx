'use client';

import { ErrorState, LoadingState } from '@hive/ui';
import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { PostComposerDialog } from '../../../../components/posts/post-composer-dialog';
import { useAuth } from '../../../../lib/auth';
import { apiData, requestError, type Space } from '../../../../lib/spaces';
import Link from 'next/link';

export default function SubmitPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const { user, loading } = useAuth();
  const [spaces, setSpaces] = useState<Space[]>([]);
  const [fetching, setFetching] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    if (loading) return;
    if (!user) { setFetching(false); return; }
    let active = true;
    apiData<Space[]>('/api/me/spaces').then(value => { if (active) setSpaces(value); })
      .catch(cause => { if (active) setError(requestError(cause)); })
      .finally(() => { if (active) setFetching(false); });
    return () => { active = false; };
  }, [loading, user?.id]);
  if (loading || fetching) return <main className="mx-auto max-w-3xl px-4 py-8"><LoadingState label="Loading post composer" /></main>;
  if (!user) return <main className="mx-auto max-w-3xl px-4 py-12 text-center"><p className="text-[var(--muted)]">Log in to create a post.</p><Link className="mt-3 inline-flex rounded-lg bg-brand px-4 py-2 font-semibold" href={`/login?next=${encodeURIComponent(`/s/${slug}/submit`)}`}>Log in</Link></main>;
  if (error) return <main className="mx-auto max-w-3xl px-4 py-8"><ErrorState title="Could not load post destinations" description={error} /></main>;
  const space = spaces.find(item => item.slug === slug);
  return <main className="mx-auto max-w-3xl px-4 py-8">
    <PostComposerDialog open onOpenChange={open => { if (!open) router.push(`/s/${encodeURIComponent(slug)}?tab=posts`); }} spaces={space ? [space] : spaces} initialSpace={space} userId={user.id} username={user.username} avatarUrl={user.avatar_url}
      onPublished={post => router.push(`/p/${post.id}`)} />
  </main>;
}
