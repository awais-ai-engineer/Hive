'use client';

import { AlertDialog, Avatar, Button, Dialog, DropdownMenu, EmojiPicker, Input, Popover, Select, toast } from '@hive/ui';
import { parseMarkdown, postCreateSchema, safeLinkUrl } from '@hive/shared';
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Attachment } from '@hive/shared';
import { apiData, requestError, type Space } from '../../lib/spaces';
import type { Post } from '../../lib/posts';
import { UploadPicker, type UploadControls } from '../upload-picker';
import { Icon, type IconName } from '../ui/icons';

type Draft = { title: string; body: string };
const emptyDraft: Draft = { title: '', body: '' };
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

function markdownToEditorHtml(source: string) {
  function render(nodes: ReturnType<typeof parseMarkdown>): string {
    return nodes.map(node => {
      switch (node.type) {
        case 'text': return escapeHtml(node.value);
        case 'break': return '<br>';
        case 'code': return `<code>${escapeHtml(node.value)}</code>`;
        case 'codeBlock': return `<pre><code>${escapeHtml(node.value)}</code></pre>`;
        case 'paragraph': return `<p>${render(node.children)}</p>`;
        case 'bold': return `<strong>${render(node.children)}</strong>`;
        case 'italic': return `<em>${render(node.children)}</em>`;
        case 'strike': return `<s>${render(node.children)}</s>`;
        case 'underline': return `<u>${render(node.children)}</u>`;
        case 'heading': return `<h${node.level}>${render(node.children)}</h${node.level}>`;
        case 'quote': return `<blockquote>${render(node.children)}</blockquote>`;
        case 'link': return `<a href="${escapeHtml(node.href)}">${render(node.children)}</a>`;
        case 'list': return `<${node.ordered ? 'ol' : 'ul'}>${node.items.map(item => `<li>${render(item)}</li>`).join('')}</${node.ordered ? 'ol' : 'ul'}>`;
      }
    }).join('');
  }
  return render(parseMarkdown(source));
}

/** Convert only known editor elements to the safe Markdown format Hive already stores. */
function editorHtmlToMarkdown(html: string) {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const root = doc.body.firstElementChild;
  if (!root) return '';
  function visit(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (!(node instanceof HTMLElement)) return '';
    const content = Array.from(node.childNodes, visit).join('');
    switch (node.tagName.toLowerCase()) {
      case 'br': return '\n';
      case 'strong': case 'b': return `**${content}**`;
      case 'em': case 'i': return `*${content}*`;
      case 'u': return `++${content}++`;
      case 's': case 'strike': case 'del': return `~~${content}~~`;
      case 'code': return node.parentElement?.tagName.toLowerCase() === 'pre' ? content : `\`${content}\``;
      case 'pre': return `\`\`\`\n${content.replace(/\n+$/, '')}\n\`\`\``;
      case 'h1': case 'h2': case 'h3': return `${'#'.repeat(Number(node.tagName[1]))} ${content.trim()}`;
      case 'blockquote': return content.split('\n').map(line => line ? `> ${line}` : '>').join('\n');
      case 'a': {
        const href = safeLinkUrl(node.getAttribute('href') ?? '');
        return href ? `[${content}](${href})` : content;
      }
      case 'ul': case 'ol': {
        const rows = Array.from(node.children).filter(child => child.tagName.toLowerCase() === 'li');
        return rows.map((row, index) => `${node.tagName.toLowerCase() === 'ol' ? `${index + 1}.` : '-'} ${Array.from(row.childNodes, visit).join('').trim()}`).join('\n');
      }
      case 'li': return content;
      case 'p': case 'div': return `${content}\n\n`;
      default: return content;
    }
  }
  return Array.from(root.childNodes, visit).join('').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
}

function FormatButton({ icon, label, shortcut, active, onMouseDown, onClick }: { icon: IconName; label: string; shortcut?: string; active?: boolean; onMouseDown?: () => void; onClick: () => void }) {
  return <Button type="button" variant="ghost" size="sm" aria-label={label} aria-pressed={active} tooltip={shortcut ? `${label} (${shortcut})` : label}
    className={`post-format-button ${active ? 'is-active' : ''}`} onMouseDown={event => { onMouseDown?.(); event.preventDefault(); }} onClick={onClick}><Icon name={icon} size={17} /></Button>;
}

export function PostComposerDialog({ open, onOpenChange, spaces, initialSpace, channelId, channelName, channelPrivate, userId, username, avatarUrl, onPublished }: {
  open: boolean; onOpenChange: (open: boolean) => void; spaces: Space[]; initialSpace?: Space; channelId?: string; channelName?: string; channelPrivate?: boolean; userId: string; username?: string; avatarUrl?: string | null;
  onPublished?: (post: Post) => void;
}) {
  const available = useMemo(() => spaces.filter(space => !!space.my_role && space.my_role !== 'guest'), [spaces]);
  const [spaceId, setSpaceId] = useState(initialSpace?.id ?? available[0]?.id ?? '');
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [files, setFiles] = useState<Attachment[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const [loadedKey, setLoadedKey] = useState('');
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving'>('saved');
  const [formatState, setFormatState] = useState({ bold: false, italic: false, underline: false, strike: false, bullet: false, numbered: false, block: 'p' });
  const [showMoreFormats, setShowMoreFormats] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [dragging, setDragging] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const linkSelection = useRef<Range | null>(null);
  const editorSelection = useRef<Range | null>(null);
  const uploadControls = useRef<UploadControls | null>(null);
  const space = available.find(item => item.id === spaceId);
  const uploads = useRef({ files, space });
  uploads.current = { files, space };
  const dirty = !!(draft.title.trim() || draft.body.trim() || files.length);
  const resolvedSpaceId = available.some(item => item.id === spaceId) ? spaceId
    : initialSpace && available.some(item => item.id === initialSpace.id) ? initialSpace.id : available[0]?.id ?? '';
  const activeSpace = available.find(item => item.id === resolvedSpaceId);
  const storageKey = `hive:post-draft:${userId}:${channelId ? `channel:${channelId}` : resolvedSpaceId || 'default'}`;

  useEffect(() => {
    if (available.some(item => item.id === spaceId)) return;
    const preferred = initialSpace && available.some(item => item.id === initialSpace.id) ? initialSpace.id : available[0]?.id ?? '';
    if (preferred !== spaceId) setSpaceId(preferred);
  }, [available, initialSpace?.id, spaceId]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    setLoadedKey('');
    let recovered = emptyDraft;
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<Draft> & { kind?: string; url?: string };
        const oldLink = parsed.kind === 'link' && parsed.url ? `${parsed.body ?? ''}${parsed.body ? '\n\n' : ''}${parsed.url}` : parsed.body ?? '';
        recovered = { title: parsed.title ?? '', body: oldLink };
      }
    } catch { /* A malformed old draft should not block composing a new post. */ }
    setDraft(recovered);
    if (bodyRef.current) bodyRef.current.innerHTML = markdownToEditorHtml(recovered.body);
    setError(''); setFiles([]); setUploading(false); setConfirmClose(false); setLinkOpen(false);
    setLoadedKey(storageKey);
  }, [open, storageKey]);

  useEffect(() => {
    if (!open || loadedKey !== storageKey) return;
    // Radix portals can attach their contenteditable after the parent effect. Hydrate
    // on the next frame so the recovered draft reaches the mounted editor reliably.
    const frame = window.requestAnimationFrame(() => {
      if (bodyRef.current) bodyRef.current.innerHTML = markdownToEditorHtml(draft.body);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, loadedKey, storageKey]);

  function commitDraft(value: Draft) {
    setDraft(value);
    if (!open || loadedKey !== storageKey || typeof window === 'undefined') return;
    setSaveStatus('saving');
    try { window.localStorage.setItem(storageKey, JSON.stringify(value)); setSaveStatus('saved'); }
    catch { setSaveStatus('saved'); }
  }

  useEffect(() => {
    if (!open || loadedKey !== storageKey || !dirty || typeof window === 'undefined') return;
    setSaveStatus('saving');
    const timer = window.setTimeout(() => {
      try { window.localStorage.setItem(storageKey, JSON.stringify(draft)); setSaveStatus('saved'); }
      catch { setSaveStatus('saved'); }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [open, loadedKey, storageKey, draft, dirty]);

  useEffect(() => () => {
    const current = uploads.current;
    if (current.space && current.files.length) {
      const base = channelId ? `/api/channels/${encodeURIComponent(channelId)}/uploads` : `/api/spaces/${encodeURIComponent(current.space.slug)}/uploads`;
      void Promise.allSettled(current.files.map(file => apiData(`${base}/${encodeURIComponent(file.id)}`, { method: 'DELETE' })));
    }
  }, [channelId]);

  function captureEditor() {
    rememberSelection();
    const html = bodyRef.current?.innerHTML ?? '';
    commitDraft({ ...draft, body: editorHtmlToMarkdown(html) });
    try {
      const block = document.queryCommandValue('formatBlock').replace(/[<>]/g, '').toLowerCase();
      setFormatState({ bold: document.queryCommandState('bold'), italic: document.queryCommandState('italic'), underline: document.queryCommandState('underline'), strike: document.queryCommandState('strikeThrough'), bullet: document.queryCommandState('insertUnorderedList'), numbered: document.queryCommandState('insertOrderedList'), block: ['h1', 'h2', 'h3'].includes(block) ? block : 'p' });
    } catch { /* Browser command state is optional. */ }
  }
  function command(name: string, value?: string) {
    bodyRef.current?.focus();
    const selection = window.getSelection();
    if (editorSelection.current && selection) { selection.removeAllRanges(); selection.addRange(editorSelection.current); }
    document.execCommand(name, false, value);
    editorSelection.current = null;
    captureEditor();
  }
  function formatBlock(tag: string) { command('formatBlock', `<${tag}>`); }
  function insertEmoji(emoji: string) { command('insertText', emoji); }
  function rememberSelection() {
    const selection = window.getSelection();
    editorSelection.current = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  }
  function openLinkDialog() {
    const selection = window.getSelection();
    linkSelection.current = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    setLinkOpen(true);
  }

  function requestClose(next: boolean) {
    if (!next && dirty && !busy) { setConfirmClose(true); return; }
    onOpenChange(next);
  }
  async function removeUnclaimedUploads() {
    if (!space) return;
    const base = channelId ? `/api/channels/${encodeURIComponent(channelId)}/uploads` : `/api/spaces/${encodeURIComponent(space.slug)}/uploads`;
    await Promise.allSettled(files.map(file => apiData(`${base}/${encodeURIComponent(file.id)}`, { method: 'DELETE' })));
  }
  async function discardAndClose() {
    await removeUnclaimedUploads();
    try { window.localStorage.removeItem(storageKey); } catch { /* ignore */ }
    setDraft(emptyDraft); setFiles([]); setConfirmClose(false); onOpenChange(false);
  }
  function applyLink() {
    const safe = safeLinkUrl(linkUrl);
    if (!safe) { setError('Enter a valid HTTP, HTTPS, or mailto link.'); return; }
    bodyRef.current?.focus();
    const selection = window.getSelection();
    if (linkSelection.current && selection) { selection.removeAllRanges(); selection.addRange(linkSelection.current); }
    const selected = !!window.getSelection()?.toString();
    if (selected) document.execCommand('createLink', false, safe);
    else document.execCommand('insertHTML', false, `<a href="${escapeHtml(safe)}">${escapeHtml(safe)}</a>`);
    captureEditor(); setLinkUrl(''); setLinkOpen(false); setError(''); linkSelection.current = null;
  }
  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); captureEditor();
    if (!space) { setError('Choose a workspace or community where you can post.'); return; }
    if (files.some(file => file.kind === 'video') && files.length > 1) { setError('A video must be the only attachment in a post.'); return; }
    if (uploading) { setError('Wait for uploads to finish.'); return; }
    const body = editorHtmlToMarkdown(bodyRef.current?.innerHTML ?? '');
    const parsed = postCreateSchema.safeParse({ title: draft.title, body: body || null, mediaIds: files.map(file => file.id) });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? 'Check the post details.'); return; }
    if (!parsed.data.body && !parsed.data.mediaIds?.length) { setError('Add some text or an attachment before publishing.'); return; }
    setBusy(true);
    try {
      const path = channelId ? `/api/channels/${encodeURIComponent(channelId)}/posts` : `/api/spaces/${encodeURIComponent(space.slug)}/posts`;
      const post = await apiData<Post>(path, { method: 'POST', body: JSON.stringify(parsed.data) });
      try { window.localStorage.removeItem(storageKey); } catch { /* ignore */ }
      setDraft(emptyDraft); setFiles([]); onPublished?.(post); onOpenChange(false); toast.success('Post published');
    } catch (cause) { setError(requestError(cause)); }
    finally { setBusy(false); }
  }

  const inlineAction = (label: string, icon: ReactNode, onClick: () => void) => <Button key={label} type="button" variant="ghost" tooltip={label} aria-label={label} className="post-attach-action" onClick={onClick}>{icon}</Button>;
  const destination = channelId ? `#${channelName || 'channel'}` : space?.name || 'Choose a destination';
  const visibility = channelId ? (channelPrivate ? 'Private channel' : 'Channel members') : space?.type === 'workspace' ? 'Workspace members' : 'Community';

  return <Dialog open={open} onOpenChange={requestClose} title="Create a post" description="Share an update, idea, or question with your team." className="post-composer-dialog">
    {!available.length ? <div className="space-y-3 p-6"><p className="text-sm text-[var(--muted)]">You need member access to a workspace or community before you can publish a post.</p><Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>Close</Button></div> : <form className="post-composer-form" onSubmit={event => void publish(event)} onDragEnter={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setDragging(true); } }} onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }} onDragLeave={event => { if (event.currentTarget === event.target) setDragging(false); }} onDrop={event => { event.preventDefault(); setDragging(false); uploadControls.current?.add(Array.from(event.dataTransfer.files)); }}>
      <div className="post-composer-destination">
        {available.length > 1 && !channelId ? <label className="post-destination-select"><span>Posting to</span><Select aria-label="Post destination" value={spaceId} onChange={event => setSpaceId(event.target.value)} options={available.map(item => ({ value: item.id, label: item.name }))} /></label>
          : <div className="flex min-w-0 items-center gap-3"><Avatar name={username || 'You'} src={avatarUrl} size={36} /><div className="min-w-0"><p className="truncate text-sm font-semibold">{username || 'You'}</p><div className="flex min-w-0 items-center gap-1.5 text-xs text-[var(--muted)]"><span className="truncate font-medium text-[var(--fg-base)]">{destination}</span><span aria-hidden>·</span><Icon name={channelPrivate ? 'lock' : 'globe'} size={13} /><span>{visibility}</span></div></div></div>}
      </div>
      {available.length > 1 && !channelId && <div className="post-composer-selected-destination"><Avatar name={username || 'You'} src={avatarUrl} size={34} /><span className="min-w-0"><b>{username || 'You'}</b><span className="block truncate text-xs text-[var(--muted)]">{destination} · {visibility}</span></span></div>}
      <div className="post-composer-scroll">
        <Input aria-label="Title" className="post-title-input" value={draft.title} maxLength={300} required placeholder="Give your post a clear title" onChange={event => commitDraft({ ...draft, title: event.target.value })} />
        <div className="post-editor-shell">
          <div className="post-format-toolbar" role="toolbar" aria-label="Post formatting">
            <Select aria-label="Text style" value={formatState.block} options={[{ value: 'p', label: 'Normal text' }, { value: 'h1', label: 'Heading 1' }, { value: 'h2', label: 'Heading 2' }, { value: 'h3', label: 'Heading 3' }]} onMouseDown={rememberSelection} onChange={event => formatBlock(event.target.value)} className="post-heading-select" />
            <span className="post-toolbar-divider" aria-hidden />
            <FormatButton icon="bold" label="Bold" shortcut="Ctrl+B" active={formatState.bold} onMouseDown={rememberSelection} onClick={() => command('bold')} />
            <FormatButton icon="italic" label="Italic" shortcut="Ctrl+I" active={formatState.italic} onMouseDown={rememberSelection} onClick={() => command('italic')} />
            <FormatButton icon="underline" label="Underline" shortcut="Ctrl+U" active={formatState.underline} onMouseDown={rememberSelection} onClick={() => command('underline')} />
            <FormatButton icon="strike" label="Strikethrough" onMouseDown={rememberSelection} onClick={() => command('strikeThrough')} />
            <span className="post-toolbar-divider post-format-optional" aria-hidden />
            <span className="post-format-optional"><FormatButton icon="list" label="Bulleted list" active={formatState.bullet} onMouseDown={rememberSelection} onClick={() => command('insertUnorderedList')} /></span>
            <span className="post-format-optional"><FormatButton icon="listOrdered" label="Numbered list" active={formatState.numbered} onMouseDown={rememberSelection} onClick={() => command('insertOrderedList')} /></span>
            <span className="post-format-optional"><FormatButton icon="quote" label="Quote" onMouseDown={rememberSelection} onClick={() => formatBlock('blockquote')} /></span>
            <span className="post-format-optional"><FormatButton icon="code" label="Code block" onMouseDown={rememberSelection} onClick={() => formatBlock('pre')} /></span>
            <span className="post-format-optional"><FormatButton icon="link" label="Insert link" onClick={openLinkDialog} /></span>
            <Button type="button" variant="ghost" aria-label="More formatting" tooltip="More formatting" className="post-format-more" aria-expanded={showMoreFormats} onClick={() => setShowMoreFormats(value => !value)}><Icon name="more" size={18} /></Button>
          </div>
          <div ref={bodyRef} contentEditable suppressContentEditableWarning role="textbox" aria-label="Content" aria-multiline="true" data-placeholder="Write your update…" className="post-rich-editor" onInput={captureEditor} onKeyUp={captureEditor} onMouseUp={captureEditor} onFocus={captureEditor} />
          {showMoreFormats && <div className="post-mobile-format-menu">
            <FormatButton icon="list" label="Bulleted list" active={formatState.bullet} onClick={() => command('insertUnorderedList')} />
            <FormatButton icon="listOrdered" label="Numbered list" active={formatState.numbered} onClick={() => command('insertOrderedList')} />
            <FormatButton icon="quote" label="Quote" onClick={() => formatBlock('blockquote')} />
            <FormatButton icon="code" label="Code block" onClick={() => formatBlock('pre')} />
          </div>}
          <div className="post-inline-link-row">
            {linkOpen ? <div className="flex w-full items-center gap-2"><Input aria-label="Link URL" type="url" autoFocus placeholder="https://example.com" value={linkUrl} onChange={event => setLinkUrl(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); applyLink(); } }} /><Button type="button" variant="primary" size="sm" onMouseDown={event => event.preventDefault()} onClick={applyLink}>Insert link</Button><Button type="button" variant="ghost" size="sm" onClick={() => { setLinkOpen(false); linkSelection.current = null; }}>Cancel</Button></div> : null}
          </div>
        </div>
        <div className="post-composer-actions">
          {inlineAction('Add image or video', <Icon name="image" size={18} />, () => uploadControls.current?.open())}
          {inlineAction('Attach audio or document', <Icon name="file" size={18} />, () => uploadControls.current?.open())}
          <DropdownMenu label="More post tools" triggerTooltip="More post tools" trigger={<Button type="button" variant="ghost" iconOnly aria-label="More post tools" className="post-attach-action"><Icon name="more" size={18} /></Button>} items={[{ label: 'Insert link', onSelect: openLinkDialog }]} />
          <Popover label="Insert emoji" trigger={<Button type="button" variant="ghost" iconOnly aria-label="Insert emoji" className="post-attach-action"><Icon name="smile" size={18} /></Button>}><EmojiPicker onSelect={insertEmoji} /></Popover>
          <span className="ml-auto text-xs text-[var(--muted)]">{draft.body.length.toLocaleString()}/40,000</span>
        </div>
        <UploadPicker path={channelId ? `/api/channels/${encodeURIComponent(channelId)}/uploads` : `/api/spaces/${encodeURIComponent(space?.slug ?? '')}/uploads`} maxFiles={10} compact controls={uploadControls} onChange={setFiles} onBusy={setUploading} />
        {dragging && <div className="post-drop-overlay" aria-live="polite"><Icon name="share" size={26} /><span>Drop files to attach them</span></div>}
      </div>
      {error && <p role="alert" className="post-composer-error">{error}</p>}
      <footer className="post-composer-footer">
        <span role="status" className="text-xs text-[var(--muted)]">{saveStatus === 'saving' ? 'Saving draft…' : dirty ? 'Draft saved on this device' : 'Your draft is saved automatically'}</span>
        <span className="flex items-center gap-2"><Button type="button" variant="secondary" disabled={busy} onClick={() => requestClose(false)}>Cancel</Button><Button type="submit" variant="primary" loading={busy} disabled={busy || uploading || !space || (!draft.body.trim() && !files.length)} className="post-publish-button"><Icon name="send" size={15} />{busy ? 'Publishing…' : 'Publish post'}</Button></span>
      </footer>
    </form>}
    <AlertDialog open={confirmClose} onOpenChange={setConfirmClose} title="Discard this draft?" description="Your unpublished changes will be removed." confirmLabel="Discard" onConfirm={discardAndClose} />
  </Dialog>;
}
