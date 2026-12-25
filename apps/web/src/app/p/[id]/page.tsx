'use client';

import { Button as UiButton, Textarea as UiTextarea, Input as UiInput, LoadingState } from '@hive/ui';

import { useParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ViewError } from '../../../components/ui/secondary-view';
import Link from 'next/link';
import { postCreateSchema } from '@hive/shared';
import { useAuth } from '../../../lib/auth';
import { apiData, requestError, type Space } from '../../../lib/spaces';
import type { Post } from '../../../lib/posts';
import { CommentSection } from '../../../components/comments/comment-section';
import { PostCard } from '../../../components/posts/post-card';
import { socket } from '../../../lib/socket';

export default function PostPage() {
  const { id } = useParams<{ id: string }>();
  const { user, loading } = useAuth();
  const [post, setPost] = useState<Post | null>(null);
  const [space, setSpace] = useState<Space | null>(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const generation = useRef(0);
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState('');
  const [url, setUrl] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const version = ++generation.current;
    setPost(null); setSpace(null); setError(''); setLoadError(''); setEditing(false); setConfirm(false); setBusy(false);
    try {
      const value = await apiData<Post>(`/api/posts/${encodeURIComponent(id)}`);
      if (version !== generation.current) return;
      setPost(value); setBody(value.body ?? ''); setUrl(value.url ?? '');
      const place = await apiData<Space>(`/api/spaces/${encodeURIComponent(value.space.slug)}`);
      if (version === generation.current) setSpace(place);
    } catch (cause) { if (version === generation.current) setLoadError(requestError(cause)); }
  }, [id]);
  useEffect(() => {
    if (loading) return;
    void load();
    return () => { generation.current++; };
  }, [loading, user?.id, load]);
  useEffect(() => {
    if (!user || !post) return;
    const spaceId = post.space.id;
    const watch = () => socket.emit('space:watch', { spaceId }, () => {});
    const score = (value: { postId: string; score: number; upvotes: number; downvotes: number }) => {
      if (value.postId === id) setPost(current => current ? { ...current, score: value.score, upvotes: value.upvotes, downvotes: value.downvotes } : current);
    };
    if (socket.connected) watch();
    socket.on('connect', watch).on('post:score', score);
    return () => { socket.off('connect', watch).off('post:score', score); if (socket.connected) socket.emit('space:unwatch', { spaceId }, () => {}); };
  }, [user?.id, post?.space.id, id]);
  const own = user?.id === post?.author?.id;
  const moderate = ['owner', 'admin', 'moderator'].includes(space?.my_role ?? '');
  return <main className="mx-auto max-w-4xl px-4 py-8">
    <Link href={post ? `/s/${encodeURIComponent(post.space.slug)}?tab=posts` : "/feed"} className="mb-4 inline-flex text-sm font-medium text-brand hover:underline">← Back to posts</Link>
    {loadError && <ViewError title="Couldn’t load post details" detail={loadError} retry={() => void load()} />}
    {error && <ViewError title="Couldn’t complete that action" detail={error} />}
    {!post && !loadError && <LoadingState label="Loading post" />}
    {post && <>
      <PostCard post={post} full combined reason={post.deleted ? 'Post deleted' : !user ? 'Log in to vote' : !space?.my_role || space.my_role === 'guest' ? 'Join to vote' : ''} onChange={value => setPost(current => current ? { ...current, ...value } : current)} />
      {!post.deleted && <div className="mt-3 flex gap-2 text-sm [&>button]:rounded-xl [&>button]:border [&>button]:border-white/10 [&>button]:bg-surface [&>button]:px-3 [&>button]:py-1.5 [&>button]:font-medium [&>button:hover]:bg-[var(--surface-2)]">
        {own && <UiButton onClick={() => { setBody(post.body ?? ''); setUrl(post.url ?? ''); setEditing(value => !value); }}>Edit</UiButton>}
        {(own || moderate) && <UiButton onClick={() => setConfirm(true)}>Delete</UiButton>}
      </div>}
      {editing && <form className="mt-4 space-y-3" onSubmit={async event => {
        event.preventDefault(); setError('');
        const parsed = postCreateSchema.safeParse({ title: post.title, body: body || null, url: url || null });
        if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
        setBusy(true);
        try { setPost(await apiData<Post>(`/api/posts/${id}`, { method: 'PATCH', body: JSON.stringify({ body: parsed.data.body, url: parsed.data.url }) })); setEditing(false); }
        catch (cause) { setError(requestError(cause)); }
        finally { setBusy(false); }
      }}>
        <label className="block">Body<UiTextarea className="auth-input min-h-40" maxLength={40000} value={body} onChange={event => setBody(event.target.value)} /></label>
        <label className="block">URL<UiInput className="auth-input" type="url" maxLength={2000} value={url} onChange={event => setUrl(event.target.value)} /></label>
        <UiButton disabled={busy} className="auth-button">Save</UiButton><UiButton type="button" className="ml-4" onClick={() => setEditing(false)}>Cancel</UiButton>
      </form>}
      {confirm && <div role="alertdialog" aria-label="Delete post" className="mt-4 rounded border border-rose-400/30 p-4">
        <p>Delete this post?</p><UiButton disabled={busy} className="mt-3 text-rose-400" onClick={async () => {
          setBusy(true);
          try { await apiData(`/api/posts/${id}`, { method: 'DELETE' }); setPost(await apiData<Post>(`/api/posts/${id}`)); setConfirm(false); setEditing(false); }
          catch (cause) { setError(requestError(cause)); }
          finally { setBusy(false); }
        }}>Confirm delete</UiButton><UiButton className="ml-4" onClick={() => setConfirm(false)}>Cancel</UiButton>
      </div>}
      <section id="comments" aria-label="Comments" className="mt-8 scroll-mt-20">
        <Suspense fallback={<LoadingState label="Loading comments" />}>
          <CommentSection postId={post.id} space={space} postDeleted={post.deleted} />
        </Suspense>
      </section>
    </>}
  </main>;
}
