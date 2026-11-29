'use client';

import { Button as UiButton, DropdownMenu, toast } from '@hive/ui';
import Link from 'next/link';
import { useState } from 'react';
import { useAuth } from '../../lib/auth';
import { relativeTime, type Post, type PostSummary, type VoteResult } from '../../lib/posts';
import { Avatar } from '../ui/avatar';
import { useSaved } from '../../lib/saved';
import { ReportDialog } from '../report-dialog';
import { Icon } from '../ui/icons';
import { MediaGallery, mediaUrl } from './media-gallery';
import { RepostDialog } from './repost-dialog';
import { ShareMenu } from './share-menu';
import { VoteButtons } from './vote-buttons';
import { TranslateLink } from '../ai/translate';
import { RichText } from '../rich-text';

function OriginalPost({ original }: { original: PostSummary }) {
  if (original.deleted) return <div className="mt-3 rounded-xl border border-[var(--border)] p-3 text-sm italic text-[var(--muted)]">[deleted]</div>;
  const first = original.media?.find(file => file.kind === 'image');
  return <Link href={`/p/${original.id}`} className="mt-3 flex gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-3 transition hover:border-brand/40">
    <div className="min-w-0 flex-1"><p className="text-xs text-[var(--muted)]">{original.space.name} · {original.author ? original.author.username : '[deleted]'}</p>
      <p className="mt-1 break-words font-semibold [overflow-wrap:anywhere]">{original.title}{original.domain && <span className="ml-2 text-xs font-normal text-[var(--muted)]">({original.domain})</span>}</p></div>
    {first && <img src={mediaUrl(first.url)} alt="" loading="lazy" className="h-16 w-24 shrink-0 rounded-lg object-cover" />}
  </Link>;
}

export function PostCard({ post, combined = false, full = false, reason, onChange }: {
  post: Post; combined?: boolean; full?: boolean; reason: string; onChange: (value: VoteResult) => void;
}) {
  const { user } = useAuth();
  const [reposting, setReposting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const saved = useSaved();
  const isSaved = saved.isSaved('post', post.id);
  const canRepost = !!user && !post.deleted && post.space.type !== 'workspace';
  const original = post.repost_of;
  const images = post.media?.filter(file => file.kind === 'image') ?? [];
  const otherMedia = post.media?.filter(file => file.kind !== 'image') ?? [];
  const thumb = !full ? images[0] : undefined;
  const author = post.author?.username ?? '[deleted]';
  const action = 'inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[var(--muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--fg-base)]';
  async function copyLink() {
    try { await navigator.clipboard.writeText(`${window.location.origin}/p/${post.id}`); toast.success('Post link copied'); }
    catch { toast.error('Could not copy the post link'); }
  }

  return <article className="post-feed-card animate-in min-w-0 p-4 sm:p-5">
    <header className="post-card-header text-sm">
      {post.author ? <Link href={`/u/${post.author.username}`} aria-label={`${author}'s profile`}><Avatar name={author} src={post.author.avatar_url} size={36} /></Link> : <Avatar name={author} size={36} />}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {post.author ? <Link href={`/u/${post.author.username}`} className="font-semibold text-[var(--fg-base)] hover:underline">{author}</Link> : <span className="font-semibold">{author}</span>}
        <time dateTime={post.created_at} className="text-xs text-[var(--muted)]">{relativeTime(post.created_at)}</time>
        {(combined || original) && <><span className="text-xs text-[var(--muted)]">in</span><Link href={`/s/${post.space.slug}`} className="max-w-40 truncate rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand-soft-fg hover:underline">{post.space.name}</Link></>}
        {post.channel && <span className="max-w-40 truncate rounded-md bg-[var(--surface-2)] px-2 py-0.5 text-xs text-[var(--muted)]">#{post.channel.name}</span>}
        {post.edited_at && <span className="text-xs text-[var(--muted)]">Edited</span>}
      </div>
      <DropdownMenu label="Post actions" triggerTooltip="More post actions" trigger={<UiButton type="button" variant="ghost" iconOnly aria-label="More post actions" className="ml-auto h-9 w-9 min-h-9 min-w-9 rounded-lg text-[var(--muted)] hover:bg-[var(--surface-2)]"><Icon name="more" size={18} /></UiButton>} items={[
        { label: 'Copy post link', onSelect: () => void copyLink() },
        ...(user && !post.deleted ? [{ label: isSaved ? 'Remove bookmark' : 'Bookmark post', onSelect: () => void saved.toggle('post', post.id).catch(() => toast.error('Could not update saved posts')) }] : []),
        ...(!post.deleted && user && post.author?.id !== user.id ? [{ label: 'Report post', onSelect: () => setReporting(true) }] : []),
      ]} />
    </header>

    {original && <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-[var(--muted)]"><Icon name="share" size={13} />Reposted by {author}</p>}
    <div className="mt-3 flex min-w-0 gap-4">
      <div className="min-w-0 flex-1">
        <h2 className={`break-words font-bold leading-snug text-[var(--fg-base)] [overflow-wrap:anywhere] ${full ? 'text-2xl' : 'text-lg'}`}>
          {post.url ? <a href={post.url} target="_blank" rel="noopener noreferrer nofollow ugc" className="hover:text-brand-strong">{post.title} <span className="text-[var(--muted)]">↗</span></a>
            : full ? post.title : <Link className="hover:text-brand-strong" href={`/p/${post.id}`}>{post.title}</Link>}
          {post.domain && <span className="ml-2 text-xs font-normal text-[var(--muted)]">({post.domain})</span>}
        </h2>
        {post.body && <div className={`mt-1.5 break-words [overflow-wrap:anywhere] ${full ? 'text-[15px] leading-relaxed' : 'line-clamp-3 text-sm text-[var(--muted)]'}`}><RichText source={post.body} /></div>}
      </div>
      {thumb && <Link href={`/p/${post.id}`} className="hidden shrink-0 sm:block" aria-label="Open post"><img src={mediaUrl(thumb.url)} alt={thumb.filename || ''} loading="lazy" className="h-24 w-36 rounded-xl object-cover" /></Link>}
    </div>

    {!post.deleted && !!user && post.author?.id !== user.id && <TranslateLink targetType="post" targetId={post.id} />}
    {original && <OriginalPost original={original} />}
    {images.length > 0 && (!thumb || full) && <MediaGallery files={images} postId={post.id} full={full} />}
    {!!otherMedia.length && <div className="mt-3 grid min-w-0 gap-2">{otherMedia.map(file => file.kind === 'video'
      ? <video key={file.id} src={mediaUrl(file.url)} controls preload="metadata" playsInline className="max-h-[480px] w-full rounded-xl bg-black" />
      : file.kind === 'audio'
        ? <div key={file.id} className="post-media-document"><Icon name="music" size={20} /><span className="post-media-document-label truncate text-sm font-medium">{file.filename}</span><audio controls preload="metadata" src={mediaUrl(file.url)} className="max-w-[min(42vw,320px)]" />
          </div>
        : <a key={file.id} href={mediaUrl(file.url)} target="_blank" rel="noopener noreferrer" className="post-media-document"><Icon name="file" size={20} /><span className="post-media-document-label"><span className="block truncate text-sm font-semibold">{file.filename}</span><span className="block text-xs text-[var(--muted)]">{(file.size / 1024).toFixed(0)} KB · Open attachment</span></span><Icon name="popout" size={16} /></a>)}</div>}

    <footer className="post-card-actions mt-3 text-sm">
      <VoteButtons post={post} reason={reason} onChange={onChange} horizontal />
      <Link className={action} href={`/p/${post.id}#comments`}><Icon name="message" size={16} />{post.comment_count} {post.comment_count === 1 ? 'comment' : 'comments'}</Link>
      {canRepost && <UiButton type="button" className={action} onClick={() => setReposting(true)}><Icon name="share" size={15} />Repost{post.repost_count ? ` · ${post.repost_count}` : ''}</UiButton>}
      {!canRepost && post.repost_count > 0 && <span className={action}><Icon name="share" size={15} />{post.repost_count}</span>}
      {!post.deleted && <UiButton type="button" className={action} aria-haspopup="menu" aria-expanded={sharing} onClick={() => setSharing(value => !value)}><Icon name="send" size={15} />Share</UiButton>}
      {!!user && !post.deleted && <UiButton type="button" className={`${action} ${isSaved ? '!text-brand-strong' : ''}`} aria-pressed={isSaved} tooltip={isSaved ? 'Remove from saved items' : 'Save for later'} onClick={() => void saved.toggle('post', post.id).catch(() => toast.error('Could not update saved posts'))}>
        <Icon name="bookmark" size={15} fill={isSaved ? 'currentColor' : 'none'} />{isSaved ? 'Saved' : 'Save'}</UiButton>}
      {!post.deleted && <ShareMenu post={post} isOpen={sharing} onClose={() => setSharing(false)} />}
    </footer>
    <ReportDialog target={reporting ? { type: 'post', id: post.id, label: 'post' } : null} onClose={() => setReporting(false)} />
    <RepostDialog post={post} isOpen={reposting} onClose={() => setReposting(false)} />
  </article>;
}
