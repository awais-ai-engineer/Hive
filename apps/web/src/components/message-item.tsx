'use client';
import type { PinScope } from '../lib/use-message-pins';
import { Tooltip as UiTooltip } from '@hive/ui';

import { Textarea as UiTextarea, Button as UiButton, ContextMenu, DropdownMenu, Popover, confirmAction, toast, Badge } from '@hive/ui';

import Link from 'next/link';
import { useEffect, useState, useRef } from 'react';
import type { Attachment } from '@hive/shared';
import { API_URL } from '../lib/api';
import { ReportDialog } from './report-dialog';
import { AddTodoDialog } from './todos/add-todo-dialog';
import { Avatar } from './ui/avatar';
import { Icon } from './ui/icons';
import { StatusMark } from './ui/status-mark';
import { chatRequest } from '../lib/socket';
import { requestError } from '../lib/spaces';
import type { ChatMessage } from '../lib/use-channel-messages';
import { RichText } from './rich-text';
import { PollCard } from './poll-card';
import { VoicePlayer } from './voice-player';
import { LinkPreview } from './link-preview';
import { HuddleNotes } from './ai/huddle-notes';
import { TranslateLink } from './ai/translate';
import { useSaved } from '../lib/saved';
import { ViewOnce } from './view-once';
import { MessageImageStack, isStackableImage } from './message-image-stack';
import { fixVideoDuration } from '../lib/video-duration';
import styles from './message-item.module.css';

export const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '👀', '🙏'];

type Props = {
  message: ChatMessage;
  grouped: boolean;
  userId?: string;
  canWrite: boolean;
  canModerate: boolean;
  onRetry: (message: ChatMessage) => void;
  onReply?: (message: ChatMessage) => void;
  onError: (message: string) => void;
  channels?: {id:string;name:string;href:string}[];
  /** Secret conversations: the decrypted text (undefined while decrypting, null when this device cannot read it). */
  secretText?: string | null;
  pinScopes?: readonly PinScope[];
};

export function canGroupMessages(previous: ChatMessage | undefined, message: ChatMessage) {
  const normal = (item: ChatMessage) => (!item.kind || item.kind === 'text') && !item.deleted && !item.status;
  if (!previous || !normal(previous) || !normal(message) || previous.author.id !== message.author.id || previous.reply_count) return false;
  const elapsed = Date.parse(message.created_at) - Date.parse(previous.created_at);
  return elapsed >= 0 && elapsed < 300000 && new Date(previous.created_at).toDateString() === new Date(message.created_at).toDateString();
}

export function formatSize(bytes: number) {
  return bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1048576).toFixed(1)} MB`;
}

function AttachmentView({ file, own }: { file: Attachment; own: boolean }) {
  if (file.viewOnce) return <ViewOnce file={file} own={own} />;
  if (file.kind === 'audio') return <VoicePlayer attachment={file} />;
  const href = /^https?:\/\//.test(file.url) ? file.url : `${API_URL}${file.url}`;
  if (file.kind === 'video') return <video src={href} controls preload="metadata" playsInline onLoadedMetadata={fixVideoDuration} className="max-h-80 max-w-full rounded" />;
  if (file.kind === 'image' && file.url) {
    return <a href={href} target="_blank" rel="noreferrer" className="block w-fit max-w-full">
      <img src={href} alt={file.filename} loading="lazy" className="max-h-64 max-w-full rounded-xl border border-white/10 sm:max-w-[min(100%,450px)]" />
    </a>;
  }
  return <a href={href} className="flex w-fit max-w-full items-center gap-2 rounded border border-white/10 px-3 py-2 text-sm hover:border-amber-400/60">
    <span aria-hidden>📄</span><span className="truncate text-amber-400">{file.filename}</span>
    <span className="shrink-0 text-xs text-[var(--muted)]">{formatSize(file.size)}</span>
  </a>;
}

export function MessageItem({ message, grouped, userId, canWrite, canModerate, onRetry, onReply, onError, channels = [], secretText, pinScopes }: Props) {  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [picker, setPicker] = useState(false);
  const [animatedReaction, setAnimatedReaction] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [todo, setTodo] = useState(false);
  const deleteDialogRef = useRef<HTMLDialogElement>(null);
  const pinDialogRef = useRef<HTMLDialogElement>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const pinned = !!pinScopes?.length;
  const saved = useSaved();
  const isSaved = saved.isSaved('message', message.id);
  const own = userId === message.author.id;
  const live = !message.deleted && !message.status;
  const canDeleteForMe =
  !!userId &&
  live &&
  !message.id.startsWith('pending:');

const canDeleteForEveryone =
  canDeleteForMe && (own || canModerate);
  const secret = !!message.ciphertext || message.plain !== undefined;
  const secretBody = message.plain ?? secretText;
  const viewOnce = message.attachments.some(file => file.viewOnce);
  const images = message.attachments.filter(isStackableImage);
  const stackImages = images.length > 1;
    const canPin =
    pinScopes !== undefined &&
    !!userId &&
    live &&
    !message.parent_id &&
    !secret &&
    !viewOnce &&
    !message.id.startsWith('pending:');
  const mentioned = !!userId && !!message.mentions?.some(mention=>mention.userId===userId);
  useEffect(()=>{const edit=(event:Event)=>{if(own&&!message.ciphertext&&message.kind!=='poll'&&message.kind!=='voice'&&(event as CustomEvent<{id:string}>).detail.id===message.id){setDraft(message.body??'');setEditing(true);}};window.addEventListener('hive:edit-message',edit);return()=>window.removeEventListener('hive:edit-message',edit);},[own,message.id,message.body,message.kind]);

  async function run(event: string, payload: object) {
    try { await chatRequest(event, payload); return true; }
    catch (cause) { onError(requestError(cause)); return false; }
  }
  async function saveEdit() {
    if (await run('message:edit', { messageId: message.id, body: draft })) setEditing(false);
  }
  const reactionPending = useRef(false);
  useEffect(() => {
    if (!animatedReaction) return;
    const timer = setTimeout(() => setAnimatedReaction(null), 350);
    return () => clearTimeout(timer);
  }, [animatedReaction]);
  async function react(emoji: string) {
    if (!canWrite || !live || reactionPending.current) return;
    reactionPending.current = true;
    setPicker(false);
    setAnimatedReaction(emoji);
    try {
      if (!await run('reaction:toggle', { messageId: message.id, emoji })) setAnimatedReaction(null);
    } finally {
      reactionPending.current = false;
    }
  }

  async function deleteMessage() {
  if (!canDeleteForEveryone) return;

  await run('message:delete', {
    messageId: message.id
  });
}

async function hideMessage(requireConfirmation = true) {
  if (!userId || message.id.startsWith('pending:')) return;

  if (
    requireConfirmation &&
    !(await confirmAction(
      'Remove this message from your chat? Other participants will still see it.'
    ))
  ) {
    return;
  }

  await run('message:hide', {
    messageId: message.id
  });
}
    async function togglePin(scope: PinScope) {
    if (!canPin || pinBusy) return;
    if (scope === 'shared' && !canWrite) return;

    const alreadyPinned = pinScopes?.includes(scope);

    setPinBusy(true);

    try {
      const success = await run(
        alreadyPinned ? 'message:unpin' : 'message:pin',
        {
          messageId: message.id,
          scope,
        }
      );

      if (success) {
        toast.success(
          alreadyPinned ? 'Message unpinned' : 'Message pinned'
        );

        pinDialogRef.current?.close();
      }
    } finally {
      setPinBusy(false);
    }
  }
  const actions = [
    { label: 'Reply in thread', disabled: !canWrite || !onReply, onSelect: () => onReply?.(message) },
    { label: 'React', disabled: !canWrite, children: QUICK_REACTIONS.map(emoji => ({ label: `React with ${emoji}`, onSelect: () => void react(emoji) })) },
    { label: isSaved ? 'Unsave' : 'Save', disabled: !userId || secret || viewOnce, onSelect: () => { void saved.toggle('message', message.id).catch(cause => onError(requestError(cause))); } },
    {
      label: pinned ? 'Manage pin' : 'Pin',
      disabled: !canPin,
      onSelect: () => {
        pinDialogRef.current?.showModal();
      },
    },    { label: 'Copy link', disabled: secret || viewOnce, onSelect: () => { const url = new URL(window.location.href); url.pathname = '/home'; url.searchParams.set('c', message.channel_id); url.searchParams.set('m', message.id); void navigator.clipboard.writeText(url.toString()).then(() => toast.success('Link copied')).catch(cause => onError(requestError(cause))); } },
    { label: 'Edit', disabled: !own || secret || message.kind === 'poll' || message.kind === 'voice', onSelect: () => { setDraft(message.body ?? ''); setEditing(true); } },

  {
  label: 'Delete',
  disabled: !canDeleteForMe,
  danger: true,
  onSelect: () => {
    deleteDialogRef.current?.showModal();
  }
},
  ];
  const time = new Date(message.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (message.kind === 'system') {
    return <div data-message-id={message.id} className="my-3 px-2">
      <div role="status" className="flex items-center justify-center gap-2 text-center text-xs text-white/55">
        <Icon name="clock" size={14} className="shrink-0" /><span><strong>{message.author.username}</strong> {message.body}</span>
        <UiTooltip content={new Date(message.created_at).toLocaleString()}><time dateTime={message.created_at} className="shrink-0 text-white/40">{time}</time></UiTooltip>
      </div>
    </div>;
  }
  if (message.kind === 'huddle') {
    // The server's historical summary is authoritative even when old metadata lacks endedAt.
    const summary = (message.body ?? '').replace(/\s*\[Open the meeting notes\]\([^)]*\)/, '').trim();
    const completed = !!message.huddle?.endedAt || /^(A huddle happened\.|Huddle completed\b)/i.test(summary);
    const elapsed = message.huddle?.endedAt && message.huddle.startedAt
      ? Date.parse(message.huddle.endedAt) - Date.parse(message.huddle.startedAt) : NaN;
    const duration = Number.isFinite(elapsed) && elapsed >= 0
      ? (elapsed < 60000 ? `${Math.floor(elapsed / 1000)} sec` : `${Math.floor(elapsed / 60000)} min${Math.floor((elapsed % 60000) / 1000) ? ` ${Math.floor((elapsed % 60000) / 1000)} sec` : ''}`) : null;
    const detail = summary.replace(/^A huddle happened\.\s*/i, '').replace(/^Huddle completed[.:]?\s*/i, '');
    return <div data-message-id={message.id} className={styles.huddleEvent}>
      <div role="status" className={styles.huddleRow}>
        <span className={styles.huddleIcon}><Icon name="headphones" size={17} /></span>
        <span className={styles.huddleContent}>
          <strong>{completed ? 'Huddle completed' : 'Huddle activity'}</strong>
          {detail ? <span>{detail}</span> : duration && <span>Duration · {duration}</span>}
        </span>
        <UiTooltip content={new Date(message.created_at).toLocaleString()}><time dateTime={message.created_at} className={styles.huddleTime}>{time}</time></UiTooltip>
      </div>
      {!message.id.startsWith('pending:') && <HuddleNotes sharedNotes={message.huddle?.sharedNotes} messageId={message.id} channelId={message.channel_id} sessionId={message.huddle?.sessionId} userId={userId} />}
    </div>;
  }
return <><ContextMenu label="Message actions" items={actions} disabled={!live}><article data-message-id={message.id} className={`${styles.row} group ${mentioned?styles.mentioned:''} ${grouped ? styles.grouped : styles.newGroup}`}>    <div className="w-9 shrink-0">
      {grouped ? <time dateTime={message.created_at} className={styles.groupTime}>{time}</time>
        : message.author.is_bot
          ? <span aria-hidden className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-soft text-xl">{message.author.bot_emoji ?? '🤖'}</span>
          : <Link href={`/u/${message.author.username}`} aria-label={`${message.author.username}'s profile`}><Avatar name={message.author.username} src={message.author.avatar_url} size={36} /></Link>}
    </div>
    <div className={styles.content}>
    {!grouped && <div className="flex items-baseline gap-2">
      {message.author.is_bot
        ? <><span className="truncate font-semibold">{message.bot_name ?? message.author.display_name ?? message.author.username}</span>
            <UiTooltip content={message.author.bot_kind === 'webhook' ? 'Posted by an app through a webhook' : 'Posted by a bot'}><span className="shrink-0 rounded bg-brand-soft px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-brand">{message.author.bot_kind === 'webhook' ? 'APP' : 'BOT'}</span></UiTooltip></>
        : <><Link href={`/u/${message.author.username}`} className="truncate font-semibold hover:underline">{message.author.username}</Link>
            <StatusMark person={message.author} /></>}
      <UiTooltip content={new Date(message.created_at).toLocaleString()}><time dateTime={message.created_at} className="shrink-0 text-xs text-[var(--muted)]">
        {time}
      </time></UiTooltip>
      {message.expires_at && <UiTooltip content={`Disappears ${new Date(message.expires_at).toLocaleString()}`}><span className="shrink-0 text-xs text-[var(--muted)]"><Icon name="clock" size={12} className="inline" /></span></UiTooltip>}
    </div>}
    {pinned && <Badge tone="accent">Pinned</Badge>}    {mentioned&&<span className="my-1 inline-block rounded-full bg-brand px-2 py-0.5 text-xs text-white">Mentions you</span>}
    {editing ? <UiTextarea autoFocus aria-label="Edit message" value={draft} maxLength={4000}
      className="w-full rounded-xl border border-brand/50 bg-surface p-2" onChange={event => setDraft(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Escape') setEditing(false);
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void saveEdit(); }
      }} /> : message.deleted ? <div className="flex items-center gap-2"><p className="italic leading-relaxed text-white/40">Message deleted</p>{userId && <UiButton type="button" className="rounded px-1 text-xs font-medium text-white/60 hover:bg-[var(--surface-2)] hover:text-white" onClick={() => void hideMessage()}>Remove from my chat</UiButton>}</div>
      : secret ? <p className="whitespace-pre-wrap break-words leading-relaxed text-white/90 [overflow-wrap:anywhere]">{secretBody === undefined ? <span className="italic text-white/50">Decrypting…</span>
        : secretBody === null ? <span className="italic text-white/50">This message can&apos;t be read on this device. Secret messages only open on devices that were set up when they were sent.</span> : secretBody}</p>
      : message.kind === 'poll' && message.poll ? <PollCard message={message} userId={userId} />
      : message.body ? <div className="break-words leading-relaxed text-white/90 [overflow-wrap:anywhere]">
        <RichText source={message.body} mentions={message.mentions ?? []} channels={message.channelLinks ?? channels} />
        {message.edited_at && <span className="text-xs text-white/40">(edited)</span>}
      </div> : null}
    {!editing && live && !own && !secret && (!message.kind || message.kind === 'text') && !!message.body?.trim()
      && <TranslateLink targetId={message.id} channelId={message.channel_id} />}
    {!editing && !message.deleted && !secret && message.kind !== 'poll' && !!message.body && !message.post_previews?.length
      && <LinkPreview source={message.body} messageId={message.id} userId={userId} />}
    {message.attachments.length > 0 && <div className="mt-1 flex flex-wrap gap-2">
      {message.attachments.map(file => stackImages && isStackableImage(file)
        ? file.id === images[0].id ? <MessageImageStack key={file.id} files={images} /> : null
        : <AttachmentView key={file.id} file={file} own={own} />)}
    </div>}
    {!message.deleted && !!message.post_previews?.length && <div className="mt-1 flex flex-col gap-2">
      {message.post_previews.map(preview => <Link key={preview.id} href={`/p/${preview.id}`}
        className="block w-full max-w-md rounded-lg border border-white/15 bg-white/[0.03] px-3 py-2 hover:border-amber-400/60">
        <span className="block text-xs text-white/45">{preview.space.name}</span>
        <span className="block truncate font-semibold text-white/90">{preview.deleted ? '[deleted]' : preview.title}</span>
        <span className="block text-xs text-white/45">▲ {preview.score} · 💬 {preview.comment_count}</span>
      </Link>)}
    </div>}
    {message.reactions.length > 0 && <div className={styles.reactions}>
      {message.reactions.map(reaction => {
        const mine = !!userId && reaction.user_ids.includes(userId);
        return <UiButton tooltip={`${reaction.emoji} ${reaction.count}`} key={reaction.emoji} disabled={!canWrite || !live} onClick={() => react(reaction.emoji)}
          onAnimationEnd={() => { if (animatedReaction === reaction.emoji) setAnimatedReaction(null); }}
          aria-pressed={mine} aria-label={`${reaction.emoji} ${reaction.count}`}
          className={`${styles.reaction} ${animatedReaction === reaction.emoji ? styles.reacted : ''}`}>
          <span className={styles.reactionEmoji} aria-hidden>{reaction.emoji}</span> <span className={`text-xs font-semibold ${mine ? 'text-brand' : 'text-white/70'}`}>{reaction.count}</span>
        </UiButton>;
      })}
    </div>}
    {onReply && message.reply_count > 0 && <UiButton onClick={() => onReply(message)} className="mt-1 rounded-lg px-1 text-xs font-semibold text-brand hover:bg-brand-soft">
      {message.reply_count} {message.reply_count === 1 ? 'reply' : 'replies'}
    </UiButton>}
    {message.status === 'sending' && <span className="text-xs text-white/40">Sending…</span>}
    {message.status === 'failed' && <p className="text-xs text-rose-400">Failed: {message.error} <UiButton className="underline" onClick={() => onRetry(message)}>Retry</UiButton></p>}
    </div>
    {live && (canWrite || own || canModerate || !!userId) && <div className={styles.tools} data-open={picker} role="group" aria-label="Message controls">
      <div className={styles.desktopTools}>
      {canWrite && <Popover open={picker} onOpenChange={setPicker} label="Quick reactions" side="top" align="end" trigger={<UiButton tooltip="Add reaction" iconOnly aria-label="Add reaction" aria-expanded={picker}><Icon name="smile" size={17} /></UiButton>} className={styles.reactionPopover}>
        <div role="group" aria-label="Choose reaction" className={styles.reactionPicker} onKeyDown={event => {
          const choices = Array.from(event.currentTarget.querySelectorAll('button'));
          const current = choices.indexOf(document.activeElement as HTMLButtonElement);
          if (['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
            event.preventDefault();
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 : (current + (event.key === 'ArrowLeft' ? -1 : 1) + choices.length) % choices.length;
            choices[next]?.focus();
          }
        }}>
          {QUICK_REACTIONS.map(emoji => <UiButton key={emoji} tooltip={`React with ${emoji}`} aria-label={`React with ${emoji}`} onClick={() => void react(emoji)} className={styles.reactionChoice}>{emoji}</UiButton>)}
        </div>
      </Popover>}
      {canWrite && onReply && <UiButton tooltip="Reply in thread" iconOnly aria-label="Reply in thread" onClick={() => onReply(message)}><Icon name="threads" size={17} /></UiButton>}
      {!!userId && !secret && !viewOnce && !message.id.startsWith('pending:') && <UiButton tooltip={isSaved ? 'Remove from saved items' : 'Save message'} iconOnly aria-label={isSaved ? 'Remove from saved items' : 'Save message'} aria-pressed={isSaved}
        onClick={() => void saved.toggle('message', message.id).catch(cause => onError(requestError(cause)))}><Icon name="bookmark" size={17} /></UiButton>}
      <DropdownMenu label="More message actions" trigger={<UiButton tooltip="More message actions" iconOnly aria-label="More message actions"><Icon name="more" size={17} /></UiButton>} items={actions.filter(action => action.label !== 'Reply in thread' && action.label !== 'React' && action.label !== (isSaved ? 'Unsave' : 'Save'))} />
      </div>
      <div className={styles.compactTools}>
        <DropdownMenu label="Message actions" trigger={<UiButton tooltip="Message actions" iconOnly aria-label="Message actions" className="text-muted"><Icon name="more" size={18} /></UiButton>}
          items={actions} />
      </div>
    </div>}
    {todo && userId && <AddTodoDialog messageId={message.id} channelId={message.channel_id} text={message.body ?? ''} userId={userId} onClose={() => setTodo(false)} />}
    <ReportDialog target={reporting ? { type: 'message', id: message.id, label: 'message' } : null} onClose={() => setReporting(false)} />
  </article></ContextMenu>

<dialog
  ref={deleteDialogRef}
  aria-labelledby={`delete-title-${message.id}`}
  className="fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-w-sm rounded-2xl border border-[var(--border)] bg-surface p-5 text-[var(--fg-base)] shadow-2xl backdrop:bg-black/50"
>
  <h2
    id={`delete-title-${message.id}`}
    className="text-lg font-semibold"
  >
    Delete message?
  </h2>

  <p className="mt-2 text-sm text-[var(--muted)]">
    Choose who this message should be deleted for.
  </p>

  <div className="mt-5 flex flex-col gap-2">

    {canDeleteForEveryone && (
      <UiButton
        type="button"
        variant="danger"
        className="w-full justify-start rounded-xl px-4 py-3 text-sm font-medium"
        onClick={() => {
          deleteDialogRef.current?.close();
          void deleteMessage();
        }}
      >
        Delete for everyone
      </UiButton>
    )}

    <UiButton
      type="button"
      disabled={!canDeleteForMe}
      variant="secondary"
      className="w-full justify-start rounded-xl px-4 py-3 text-sm font-medium"
      onClick={() => {
        deleteDialogRef.current?.close();
        void hideMessage(false);
      }}
    >
      Delete for me
    </UiButton>

    <UiButton
      type="button"
      variant="ghost"
      className="w-full justify-start rounded-xl px-4 py-3 text-sm text-white/60"
      onClick={() => {
        deleteDialogRef.current?.close();
      }}
    >
      Cancel
    </UiButton>

  </div>
</dialog>
<dialog
  ref={pinDialogRef}
  aria-labelledby={`pin-title-${message.id}`}
  className="fixed inset-0 m-auto w-[calc(100%_-_2rem)] max-w-sm rounded-2xl border border-[var(--border)] bg-surface p-5 text-[var(--fg-base)] shadow-2xl backdrop:bg-black/50"
>
  <h2
    id={`pin-title-${message.id}`}
    className="text-lg font-semibold"
  >
    Manage message pin
  </h2>

  <p className="mt-2 text-sm text-[var(--muted)]">
    Choose who can see this pinned message.
  </p>

  <div className="mt-5 flex flex-col gap-2">

    <UiButton
      type="button"
      disabled={!canPin || pinBusy}
      variant="secondary"
      className="w-full flex-col items-start rounded-xl px-4 py-3 text-left"
      onClick={() => void togglePin('personal')}
    >
      <span className="block text-sm font-semibold">
        {pinScopes?.includes('personal')
          ? 'Unpin for me'
          : 'Pin for me'}
      </span>

      <span className="mt-1 block text-xs text-white/50">
        Only visible to you across your devices.
      </span>
    </UiButton>

    {canWrite && (
      <UiButton
        type="button"
        disabled={!canPin || pinBusy}
        variant="secondary"
        className="w-full flex-col items-start rounded-xl px-4 py-3 text-left"
        onClick={() => void togglePin('shared')}
      >
        <span className="block text-sm font-semibold">
          {pinScopes?.includes('shared')
            ? 'Unpin for everyone'
            : 'Pin for everyone'}
        </span>

        <span className="mt-1 block text-xs text-white/50">
          Visible to conversation participants.
        </span>
      </UiButton>
    )}

    <UiButton
      type="button"
      autoFocus
      variant="ghost"
      className="w-full justify-start rounded-xl px-4 py-3 text-sm text-white/60"
      onClick={() => pinDialogRef.current?.close()}
    >
      Cancel
    </UiButton>

  </div>
</dialog>

</>;
}
