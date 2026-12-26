'use client';
import { useMessagePins } from '../lib/use-message-pins';
import { Button as UiButton } from '@hive/ui';
import { PinnedMessages } from './pinned-messages';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAvailability, availabilityMessage } from '../lib/availability';
import { useAuth } from '../lib/auth';
import { socket } from '../lib/socket';
import { useChannelMessages, type ChatMessage } from '../lib/use-channel-messages';
import { JoinPrompt } from './join-prompt';
import type { UploadControls } from './upload-picker';
import { ChannelWelcome } from './channel-welcome';
import { Composer } from './composer';
import { MessageItem, canGroupMessages } from './message-item';
import { ThreadPanel } from './thread-panel';
import { SecretNotice } from './secret-notice';
import { useSecretChat } from '../lib/secret';
import { requestError } from '../lib/spaces';
import { EmptyState, LoadingState } from '@hive/ui';
import styles from './chat-surface.module.css';
import { Avatar } from './ui/avatar';

type Props = {
  channel: { id: string; name: string };
  /** Set for space channels, so non-members of a community can be asked to join. */
  space?: { name: string; slug: string; my_role?: string | null };
  channels?: { id: string; name: string }[];
  placeholder: string;
  /** Why the viewer can't post here ('' when they can). */
  reason: string;
  canModerate: boolean;
  /** Whether the viewer has a read marker to move (space members, conversation participants). */
  tracksReads: boolean;
  onRead?: (channelId: string) => void;
  /** Optional controlled thread panel (e.g. kept in the URL); otherwise managed internally. */
  threadId?: string | null;
  onThreadChange?: (threadId: string | null) => void;
  /** Secret conversation: messages are encrypted on this device, text only. */
  encrypted?: boolean;
  /** Direct messages: photos and videos can be sent to view once. */
  allowViewOnce?: boolean;
};

function formatMessageDate(timestamp: string, today = new Date()): string {
  const date = new Date(timestamp);

  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  if (date.toDateString() === today.toDateString()) {
    return 'Today';
  }

  if (date.toDateString() === yesterday.toDateString()) {
    return 'Yesterday';
  }

  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function ChannelChat({ channel, space, channels, placeholder, reason, canModerate, tracksReads, onRead, encrypted = false, allowViewOnce = false, ...thread }: Props) {
  const { user } = useAuth();
  const chat = useChannelMessages(channel.id);
  const [showReconnect, setShowReconnect] = useState(false);
  useEffect(() => {
    setShowReconnect(false);
    if (!chat.ready || chat.connected) return;
    // Initial history loading has a single central indicator. Only report an actual
    // sustained realtime disconnect after the history is ready.
    const timer = setTimeout(() => setShowReconnect(true), 700);
    return () => clearTimeout(timer);
  }, [chat.ready, chat.connected]);
  const { pins, ready: pinsReady, error: pinsError, reload: reloadPins } = useMessagePins(channel.id, user?.id);
  const [localToday, setLocalToday] = useState(() => new Date());
  useEffect(() => {
    const nextMidnight = new Date();
    nextMidnight.setHours(24, 0, 0, 0);
    const timer = setTimeout(
      () => setLocalToday(new Date()),
      Math.max(1000, nextMidnight.getTime() - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [localToday]);
  const [error, setError] = useState('');
  const [newMessages, setNewMessages] = useState(false);
  const [ownThreadId, setOwnThreadId] = useState<string | null>(null);
  const threadId = thread.onThreadChange ? thread.threadId ?? null : ownThreadId;
  const setThreadId = thread.onThreadChange ?? setOwnThreadId;
  const [typers, setTypers] = useState<Record<string, { name: string; avatarUrl?: string | null; until: number }>>({});
  const channelUploads = useRef<UploadControls | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const [pinJumpTarget, setPinJumpTarget] = useState<{
    channelId: string;
    messageId: string;
  } | null>(null);

  const pinJumpBusy = useRef<symbol | null>(null);
    useLayoutEffect(() => {
    pinJumpBusy.current = null;
    setPinJumpTarget(null);

    return () => {
      pinJumpBusy.current = null;
    };
  }, [channel.id, user?.id]);
  const nearBottom = useRef(true);
  const started = useRef(false);
  const previousLast = useRef<string | undefined>(undefined);
  const anchor = useRef<{ height: number; top: number } | null>(null);
  const lastRead = useRef<string | null>(null);
  const availability = useAvailability(channel.id, !space);
  const unavailable = availability.find(person => person.blocked.includes('messages'));
  const contactReason = reason || (unavailable ? availabilityMessage(unavailable) : '');
  const canWrite = !contactReason;
  const secret = useSecretChat(user?.id, channel.id, encrypted);
  const [plain, setPlain] = useState<Record<string, string | null>>({});
  const decrypt = secret.decrypt;
  useEffect(() => {
    if (!encrypted) return;
    let active = true;
    for (const message of chat.messages) {
      if (!message.ciphertext || message.id in plain) continue;
      void decrypt(message).then(text => { if (active) setPlain(current => ({ ...current, [message.id]: text })); }).catch(() => { if (active) setPlain(current => ({ ...current, [message.id]: null })); });
    }
    return () => { active = false; };
  }, [encrypted, chat.messages, decrypt, plain]);
  async function sendSecret(text: string) {
    try {
      const ciphertext = await secret.encrypt(text.trim());
      return await chat.send('', undefined, [], { ciphertext, plain: text.trim() });
    } catch (cause) { setError(requestError(cause)); return false; }
  }

  useLayoutEffect(() => {
    const element = list.current;
    if (!element || !chat.ready) return;
    const latest = chat.messages.at(-1)?.id;
    if (anchor.current) {
      element.scrollTop = anchor.current.top + element.scrollHeight - anchor.current.height;
      anchor.current = null;
    } else if (!started.current || nearBottom.current) {
      element.scrollTop = element.scrollHeight;
      setNewMessages(false);
    } else if (latest !== previousLast.current) setNewMessages(true);
    previousLast.current = latest;
    started.current = true;
  }, [chat.messages, chat.ready]);

  // Mark the newest message as read while this channel is visible and scrolled to the bottom.
  const markRead = useCallback(() => {
    const newest = chat.messages.filter(item => !item.status).at(-1)?.id;
    if (!user || !tracksReads || !newest || newest === lastRead.current) return;
    if (document.visibilityState !== 'visible' || !nearBottom.current || !socket.connected) return;
    lastRead.current = newest;
    socket.emit('read:update', { channelId: channel.id, messageId: newest }, () => {});
    onRead?.(channel.id);
  }, [chat.messages, user, tracksReads, channel.id, onRead]);
  useEffect(() => {
    const timer = setTimeout(markRead, 800);
    document.addEventListener('visibilitychange', markRead);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', markRead); };
  }, [markRead]);

  useLayoutEffect(() => {
    setTypers({});
    if (!user) return;
    const removeTyper = (id: string) => setTypers(previous => {
      if (!previous[id]) return previous;
      const next = { ...previous };
      delete next[id];
      return next;
    });
    const onTyping = (data: { channelId: string; user: { id: string; username: string; avatar_url?: string | null }; typing: boolean; expiresInMs?: number }) => {
      if (data.channelId !== channel.id || data.user.id === user.id) return;
      if (!data.typing) { removeTyper(data.user.id); return; }
      setTypers(previous => ({ ...previous, [data.user.id]: {
        name: data.user.username, avatarUrl: data.user.avatar_url,
        until: Date.now() + Math.max(0, Math.min(5000, data.expiresInMs ?? 5000)),
      } }));
    };
    const onMessage = (message: ChatMessage) => {
      if (message.channel_id === channel.id && !message.parent_id) removeTyper(message.author.id);
    };
    const reset = () => setTypers({});
    socket.on('typing', onTyping).on('message:new', onMessage).on('disconnect', reset);
    const timer = setInterval(() => setTypers(previous => {
      const now = Date.now();
      if (!Object.values(previous).some(value => value.until <= now)) return previous;
      return Object.fromEntries(Object.entries(previous).filter(([, value]) => value.until > now));
    }), 500);
    return () => {
      socket.off('typing', onTyping).off('message:new', onMessage).off('disconnect', reset);
      clearInterval(timer);
    };
  }, [channel.id, user?.id]);
    useLayoutEffect(() => {
    if (!pinJumpTarget || pinJumpTarget.channelId !== channel.id) {
      return;
    }

    const element = list.current?.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(pinJumpTarget.messageId)}"]`
    );

    if (!element) return;

    element.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
    });

    element.animate(
      [
        { backgroundColor: 'rgba(245, 158, 11, 0.25)' },
        { backgroundColor: 'transparent' },
      ],
      { duration: 2500 }
    );

    setPinJumpTarget(null);
  }, [pinJumpTarget, chat.messages, channel.id]);
      async function jumpToPinnedMessage(messageId: string) {
    if (pinJumpBusy.current) return;

    const request = Symbol();
    pinJumpBusy.current = request;

    try {
      const found = await chat.loadUntilMessage(messageId);

      if (pinJumpBusy.current !== request) return;

      if (found) {
        setPinJumpTarget({
          channelId: channel.id,
          messageId,
        });
      } else {
        setError(
          'Could not locate the pinned message. Please try again.'
        );
      }
    } finally {
      if (pinJumpBusy.current === request) {
        pinJumpBusy.current = null;
      }
    }
  }
  async function loadOlder() {
    if (!list.current || anchor.current || !chat.hasOlder) return;
    anchor.current = { height: list.current.scrollHeight, top: list.current.scrollTop };
    await chat.loadOlder();
    // A failed request does not produce a list update.
    requestAnimationFrame(() => { anchor.current = null; });
  }
  const retry = (message: ChatMessage) => encrypted ? void sendSecret(message.plain ?? '') : void chat.send(message.body ?? '', message.client_msg_id!, message.attachments, { kind: message.kind === 'huddle' || message.kind === 'system' ? 'text' : message.kind ?? 'text', ...(message.poll ? { poll: { question: message.poll.question, options: message.poll.options.map(option => option.label) } } : {}) });
  const closeThread = useCallback(() => setThreadId(null), [setThreadId]);
  const typingPeople = Object.entries(typers);
  const names = typingPeople.map(([, value]) => value.name);
  const typingText = names.length > 2 ? 'Several people are typing…'
    : names.length === 2 ? `${names[0]} and ${names[1]} are typing…`
    : names.length === 1 ? `${names[0]} is typing…` : '';

  if (space && chat.error.startsWith('Join this community')) return <JoinPrompt space={space} loggedIn={!!user} />;

  return <div className="flex min-h-0 min-w-0 flex-1 gap-4">
   <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    {user && chat.ready && !chat.connected && showReconnect && <p role="status" className={styles.connectionStatus}><span aria-hidden className={styles.connectionDot}/>Reconnecting…</p>}
    {(error || chat.error) && <p role="alert" className="mb-2 text-sm text-rose-400">{error || chat.error}</p>}
    {chat.initialFailed && <UiButton type="button" className="btn-ghost mb-2 self-start" onClick={chat.retryInitial}>Retry loading messages</UiButton>}
    <PinnedMessages
      pins={pins}
      loading={!pinsReady && !pinsError && !!user}
      error={pinsError}
      onRetry={reloadPins}
      onJump={jumpToPinnedMessage}
    />
    <div ref={list} aria-label="Channel messages" className="min-h-40 flex-1 overflow-y-auto overscroll-contain pr-1 [overflow-anchor:none]"
      onScroll={() => {
        const element = list.current!;
        nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
        if (nearBottom.current) { setNewMessages(false); markRead(); }
        if (element.scrollTop < 20 && started.current) void loadOlder();
      }}>
      {chat.hasOlder && <UiButton onClick={() => void loadOlder()} className="mb-4 w-full text-sm text-amber-400">Load older messages</UiButton>}
      {!chat.ready && <LoadingState label="Loading messages" />}
      {space && chat.ready && !chat.initialFailed && !chat.hasOlder && !reason && !encrypted &&
        <ChannelWelcome channel={channel.name} channelId={channel.id} slug={space.slug}
          invite={space.my_role === 'owner' || space.my_role === 'admin'} hasMessages={chat.messages.length>0}
          startMessage={()=>list.current?.parentElement?.querySelector<HTMLElement>('[role="textbox"][aria-label="Message"][contenteditable="true"]')?.focus()}
          />}
      {(!space || reason || encrypted) && chat.ready && !chat.initialFailed && !chat.messages.length && <EmptyState layout="compact" title="No messages yet" description="Send a message to start the conversation." />}
      {chat.messages.map((message, index) => {
  const previous = chat.messages[index - 1];
  const currentDate = new Date(message.created_at);

  const showDateSeparator =
    !previous ||
    currentDate.toDateString() !==
      new Date(previous.created_at).toDateString();

  const grouped = !showDateSeparator && canGroupMessages(previous, message);

  return (
    <Fragment key={message.id}>
      {showDateSeparator && (
        <div className="my-3 flex items-center gap-3 px-3">
          <div className="h-px flex-1 bg-[var(--border)]" />

          <time
            dateTime={message.created_at}
            className="shrink-0 rounded-full border border-[var(--border)] px-4 py-1 text-xs font-medium text-[var(--muted)]"
          >
            {formatMessageDate(message.created_at, localToday)}
          </time>

          <div className="h-px flex-1 bg-[var(--border)]" />
        </div>
      )}

      <MessageItem
        message={message}
        grouped={grouped}
       pinScopes={
  pinsReady
    ? pins
        .filter(pin => pin.messageId === message.id)
        .map(pin => pin.scope)
    : undefined
}
        userId={user?.id}
        canWrite={canWrite}
        canModerate={canModerate}
        onRetry={retry}
        onError={setError}
        secretText={
          message.ciphertext ? plain[message.id] : undefined
        }
        onReply={
          encrypted ? undefined : item => setThreadId(item.id)
        }
      />
    </Fragment>
  );
})}
    </div>
    {newMessages && <UiButton className="mt-2 w-full rounded bg-amber-400/15 py-1 text-sm text-amber-400" onClick={() => {
      if (list.current) list.current.scrollTop = list.current.scrollHeight;
      nearBottom.current = true; setNewMessages(false);
    }}>New messages ↓</UiButton>}
    <div className={styles.typingSlot} role="status" aria-live="polite" aria-atomic="true" data-testid="typing-indicator">
      {typingText && <div className={styles.typingSignal}>
        <span className={styles.typingDots} aria-hidden="true"><i/><i/><i/></span>
        <span className={styles.typingAvatars} aria-hidden="true">
          {typingPeople.slice(0, 3).map(([id, person]) => <Avatar key={id} name={person.name}
            src={person.avatarUrl ?? chat.messages.find(message => message.author.id === id)?.author.avatar_url} size={22} />)}
        </span>
        <span className={styles.typingLabel}>{typingText}</span>
      </div>}
    </div>
    {encrypted && <SecretNotice name={secret.other?.username ?? 'them'} safety={secret.safety} ready={secret.ready} peerReady={secret.peerReady} error={secret.error} />}
    {unavailable && <p role="status" className="mx-3 mb-2 rounded-xl border border-white/10 bg-brand-soft p-3 text-sm">{availabilityMessage(unavailable)}</p>}
    <Composer channelUploads={channelUploads} channelId={channel.id} channels={channels} secret={encrypted} allowViewOnce={allowViewOnce} placeholder={placeholder} reason={reason || (encrypted && !!secret.error ? secret.error : '')} sendTyping onEditLast={() => { const last=chat.messages.filter(item=>item.author.id===user?.id&&!item.deleted&&!item.status&&(!item.kind||item.kind==='text')).at(-1);if(last)window.dispatchEvent(new CustomEvent('hive:edit-message',{detail:{id:last.id}})); }}
      onSend={(body, files, options) => { nearBottom.current = true; return encrypted ? sendSecret(body) : chat.send(body, undefined, files, options); }} />
   </div>
    {threadId && !encrypted && <ThreadPanel key={threadId} channelId={channel.id} channels={channels} parentId={threadId} userId={user?.id}
      reason={reason} canWrite={canWrite} canModerate={canModerate} onClose={closeThread} />}
  </div>;
}
