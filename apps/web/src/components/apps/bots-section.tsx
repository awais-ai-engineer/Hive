'use client';

import { Button as UiButton, confirmAction as UiConfirm, Checkbox as UiCheckbox, Input as UiInput, Switch as UiSwitch } from '@hive/ui';

import { useEffect, useState, type FormEvent } from 'react';
import { botCreateSchema } from '@hive/shared';
import { API_URL } from '../../lib/api';
import { apiData, requestError } from '../../lib/spaces';
import { base, botExample, commandReplyExample, signatureExample, type AppChannel, type Bot, type Delivery } from '../../lib/apps';
import { Code, Empty, SecretBox, Section } from './parts';
import Link from 'next/link';

const groups = [
  { name: 'Read', note: 'See shared work in selected channels.', options: [
    ['readMessages', 'Messages', 'Recent top-level text messages'],
    ['readThreads', 'Threads', 'A message and its text replies'],
    ['readDocs', 'Documents', 'Ordinary channel docs, not meeting notes'],
    ['readFiles', 'File details', 'Names, types and sizes only'],
    ['readTasks', 'Tasks', 'Shared tasks, not private suggestions'],
  ] },
  { name: 'Send', note: 'Post as the bot, never as you.', options: [
    ['sendMessages', 'Messages', 'New text messages'],
    ['sendReplies', 'Replies', 'Reply to an eligible message'],
    ['sendPhotos', 'Photos', 'One PNG, JPEG, GIF or WebP up to 1 MiB'],
    ['sendFiles', 'Text attachments', 'One TXT or MD file up to 256 KiB'],
  ] },
  { name: 'Manage', note: 'Make specific changes to shared work.', options: [
    ['manageTasks', 'Channel tasks', 'Create tasks and change status on tasks this bot made'],
  ] },
] as const;
type Scope = typeof groups[number]['options'][number][0];
type Grant = Record<Scope, boolean>;
type KeyRow = { botId: string; hint: string; expiresAt: string; permissions: Grant };
const defaults: Grant = {
  readMessages: true, readThreads: false, readDocs: false, readFiles: false, readTasks: true,
  sendMessages: false, sendReplies: false, sendPhotos: false, sendFiles: false, manageTasks: false,
};
const writeScopes: Scope[] = ['sendMessages', 'sendReplies', 'sendPhotos', 'sendFiles', 'manageTasks'];

export function BotsSection({ slug, channels, bots, reload, fail, mcpMode=false, hideMcp=false }: {
  slug: string; channels: AppChannel[]; bots: Bot[]; reload: () => Promise<void>; fail: (message: string) => void; mcpMode?:boolean;hideMcp?:boolean;
}) {
  type Secret = { label: string; value: string; note: string };
  const [secrets, setSecrets] = useState<Secret[]>([]);
  const [mcpKeys, setMcpKeys] = useState<KeyRow[]>([]);
  const [mcpGrants, setMcpGrants] = useState<Record<string, Grant>>({});
  const [busy, setBusy] = useState(false);
  const refreshMcp = () => apiData<KeyRow[]>(`${base(slug)}/integrations/mcp`).then(setMcpKeys);
  useEffect(() => {
    setMcpKeys([]); setMcpGrants({}); setSecrets([]); setBusy(false);
    if (!hideMcp) void refreshMcp().catch(() => {});
  }, [slug, hideMcp]);

  async function createKey(bot: Bot, grant: Grant, replacing: boolean) {
    if (replacing && !await UiConfirm('Replace this MCP key? The previous key will stop working immediately.')) return;
    if (writeScopes.some(scope => grant[scope]) &&
      !await UiConfirm('Allow this MCP client to make the selected changes in the bot’s channels? Only share the key with a trusted client.')) return;
    setBusy(true); fail('');
    try {
      const result = await apiData<{ token: string; expiresAt: string }>(`${base(slug)}/integrations/mcp/${bot.id}`,
        { method: 'POST', body: JSON.stringify(grant) });
      setSecrets([{ label: 'MCP key for ' + bot.name, value: result.token,
        note: 'Shown once. Store it securely as a Bearer token. Expires ' + new Date(result.expiresAt).toLocaleDateString() + '.' }]);
      await refreshMcp();
    } catch (cause) { fail(requestError(cause)); }
    finally { setBusy(false); }
  }

  async function revokeKey(bot: Bot) {
    if (!await UiConfirm('Revoke this MCP key? The connection will stop working immediately.')) return;
    setBusy(true); fail('');
    try {
      await apiData(`${base(slug)}/integrations/mcp/${bot.id}`, { method: 'DELETE' });
      setSecrets([]); await refreshMcp();
    } catch (cause) { fail(requestError(cause)); }
    finally { setBusy(false); }
  }
  const [created, setCreated] = useState<Bot | null>(null);
  const [log, setLog] = useState<{ id: string; rows: Delivery[] } | null>(null);

  const show = (bot: Bot) => {
    const list: Secret[] = [];
    if (bot.token) list.push({ label: `API token for "${bot.name}"`, value: bot.token, note: 'Send it as "Authorization: Bearer <token>". Shown only once; Regenerate gives a new one.' });
    if (bot.signingSecret) list.push({ label: `Signing secret for "${bot.name}"`, value: bot.signingSecret, note: 'Use it to check the X-Hive-Signature header on requests Hive sends to your bot.' });
    setSecrets(list);
  };
  async function act(promise: Promise<unknown>) { fail(''); try { await promise; await reload(); } catch (cause) { fail(requestError(cause)); } }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); fail('');
    const form = event.currentTarget; const data = new FormData(form);
    const parsed = botCreateSchema.safeParse({
      name: data.get('name'), description: data.get('description') || '', emoji: data.get('emoji') || undefined,
      webhookUrl: (data.get('webhookUrl') as string) || null, channelIds: data.getAll('channelIds'),
    });
    if (!parsed.success) { fail(parsed.error.issues[0].message); return; }
    try {
      const bot = await apiData<Bot>(`${base(slug)}/bots`, { method: 'POST', body: JSON.stringify(parsed.data) });
      setCreated(bot); if(!mcpMode)show(bot); form.reset(); await reload();
    } catch (cause) { fail(requestError(cause)); }
  }

  async function toggleChannel(bot: Bot, channelId: string, on: boolean) {
    const ids = bot.channels.map(channel => channel.id).filter(id => id !== channelId);
    await act(apiData(`${base(slug)}/bots/${bot.id}`, { method: 'PATCH', body: JSON.stringify({ channelIds: on ? [...ids, channelId] : ids }) }));
  }
  async function saveUrl(bot: Bot, value: string) {
    if (value.trim() === (bot.webhookUrl ?? '')) return;
    await act(apiData(`${base(slug)}/bots/${bot.id}`, { method: 'PATCH', body: JSON.stringify({ webhookUrl: value.trim() || null }) }));
  }

  return <Section id="bots" title={mcpMode?"Your MCP connections":"Bots"} intro={mcpMode?"Select an assistant and set its access.":"Create a bot with its own identity for approved channels and webhook events."}>
    {secrets.map(item => <SecretBox key={item.label} {...item} onClose={() => { setSecrets(secrets.filter(other => other !== item)); setCreated(null); }} />)}
    {secrets.some(item => item.label.startsWith('API')) && <Code label="Post a message as a bot">{botExample(API_URL, created?.channels[0]?.id ?? bots[0]?.channels[0]?.id ?? 'CHANNEL_ID')}</Code>}
    {!bots.length ? <Empty>No bots yet. Create one below; you can add it to channels afterwards.</Empty> :
      <ul className="space-y-3">{bots.map(bot => {
        const key = mcpKeys.find(k => k.botId === bot.id);
        const expired = key && new Date(key.expiresAt).getTime() <= Date.now();
        const grant = mcpGrants[bot.id] ?? defaults;
        return <li key={bot.id} className={mcpMode?"ct-mcp-bot":"space-y-3 rounded-xl border border-white/10 p-3"}>
        <div className="flex flex-wrap items-center gap-2">
          <span className={mcpMode?"ct-agent-mark":"text-xl"} aria-hidden>{bot.emoji}</span>
          <div className="min-w-0 flex-1"><p className="truncate font-medium">{bot.name}</p><p className="text-xs text-white/60">{mcpMode?`Access to ${bot.channels.length} channel(s)`:(bot.description || 'No description')+' · token ends in …'+bot.tokenHint}</p></div>
          {mcpMode?<span className="ct-state"><i/>{key ? expired ? "Key expired" : "Key active" : "No key created"}</span>:<><UiButton type="button" className="btn-ghost" onClick={async () => { if (await UiConfirm('The old token stops working immediately. Continue?')) void act(apiData<Bot>(`${base(slug)}/bots/${bot.id}/regenerate`, { method: 'POST' }).then(show)); }}>Regenerate token</UiButton>
          <UiButton type="button" className="btn-ghost" onClick={() => void act(apiData<Bot>(`${base(slug)}/bots/${bot.id}/rotate-secret`, { method: 'POST' }).then(show))}>Rotate signing secret</UiButton>
          <UiButton type="button" className="text-rose-500" onClick={async () => { if (await UiConfirm(`Delete ${bot.name}? Its token and slash commands are removed.`)) void act(apiData(`${base(slug)}/bots/${bot.id}`, { method: 'DELETE' })); }}>Delete</UiButton></>}
        </div>
        {!hideMcp && <div className={mcpMode ? "ct-mcp-permissions" : "ct-mcp-permissions rounded-lg border border-white/15 p-3"}>
          <div className="ct-grants-heading"><p className="font-semibold">Permissions for the next key</p>
            <p className="text-xs text-muted">Limited to this bot’s selected channels. Keys expire in 30 days. DMs and encrypted content are excluded.</p>
          </div>
          <div className="ct-grants" aria-label="MCP permissions">
            {groups.map(group => <fieldset className="ct-grant-group" key={group.name}>
              <legend>{group.name}</legend><p>{group.note}</p>
              <div className="ct-grant-stack">
                {group.options.map(([scope, label, detail]) => {
                  const id = `mcp-${bot.id}-${scope}`;
                  return <div className="ct-grant-row" key={scope} data-enabled={grant[scope]}>
                    <label htmlFor={id}><span>{label}</span><small id={id + '-detail'}>{detail}</small></label>
                    <UiSwitch id={id} aria-label={group.name + ' ' + label.toLowerCase()} aria-describedby={id + '-detail'}
                      checked={grant[scope]} disabled={busy} onCheckedChange={on => setMcpGrants(g => ({
                        ...g, [bot.id]: { ...(g[bot.id] ?? defaults), [scope]: on },
                      }))} />
                  </div>;
                })}
              </div>
            </fieldset>)}
          </div>
          {key && <details className="ct-grant-current">
            <summary>{expired ? 'Expired key' : 'Current key'} · ends in …{key.hint}{mcpGrants[bot.id] ? ' · edits not active' : ''}</summary>
            <ul>{groups.map(group => {
              const active = group.options.filter(([scope]) => key.permissions?.[scope]).map(([, label]) => label);
              return <li key={group.name}><strong>{group.name}:</strong> {active.length ? active.join(', ') : 'None'}</li>;
            })}</ul>
            <p>Replace the key to apply changes. The old key stops working immediately.</p>
          </details>}
          <div className="flex flex-wrap gap-2">
            <UiButton type="button" disabled={busy} className={mcpMode ? "auth-button" : "btn-ghost"}
              onClick={() => void createKey(bot, grant, Boolean(key))}>{key ? 'Replace MCP key' : 'Create MCP key'}</UiButton>
            {key && <UiButton type="button" disabled={busy} className="btn-ghost"
              onClick={() => void revokeKey(bot)}>Revoke MCP key</UiButton>}
          </div>
          <Code label="MCP endpoint">{API_URL + '/api/mcp'}</Code>
        </div>}
        {hideMcp&&<Link className="ct-button" href={`/home?s=${encodeURIComponent(slug)}&view=tools&tooltab=mcp`}>Manage MCP connections</Link>}
        <fieldset><legend className="text-sm font-medium">Channels this bot may use</legend>
          <div className="mt-1 flex flex-wrap gap-2">{channels.map(channel => {
            const on = bot.channels.some(item => item.id === channel.id);
            return <label key={channel.id} className={`flex cursor-pointer items-center gap-1 rounded-full border px-3 py-1 text-sm ${on ? 'border-brand bg-brand-soft' : 'border-white/15'}`}>
              <UiCheckbox checked={on} onChange={event => void toggleChannel(bot, channel.id, event.target.checked)} />#{channel.name}</label>;
          })}</div></fieldset>
        {!mcpMode&&<><label className="block text-sm">Address Hive sends events to (optional)
          <UiInput className="auth-input" type="url" defaultValue={bot.webhookUrl ?? ''} placeholder="https://example.com/hive" onBlur={event => void saveUrl(bot, event.target.value)} /></label>
        {bot.webhookUrl && <div><UiButton type="button" className="text-sm text-brand underline" onClick={async () => {
          if (log?.id === bot.id) { setLog(null); return; }
          try { setLog({ id: bot.id, rows: await apiData<Delivery[]>(`${base(slug)}/bots/${bot.id}/deliveries`) }); } catch (cause) { fail(requestError(cause)); }
        }}>{log?.id === bot.id ? 'Hide' : 'Show'} recent deliveries</UiButton>
          {log?.id === bot.id && (log.rows.length ? <ul className="mt-2 space-y-1 text-xs">{log.rows.map(row => <li key={row.id}>
            <span className={row.status === 'ok' ? 'text-emerald-500' : row.status === 'failed' ? 'text-rose-500' : 'text-white/60'}>{row.status}</span> · {row.event} · {row.attempts} {row.attempts === 1 ? 'try' : 'tries'}{row.error ? ` · ${row.error}` : ''} · {new Date(row.createdAt).toLocaleString()}</li>)}</ul> : <p className="mt-2 text-xs text-white/60">Nothing sent yet.</p>)}</div>}</>}
      </li>;
      })}</ul>}
    <details className="ct-add-connection" open={!bots.length||undefined}><summary>{mcpMode?"Add an assistant identity":"Create bot"}</summary><form onSubmit={create} className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className="min-w-40 flex-1 text-sm">Name<UiInput name="name" className="auth-input" maxLength={80} required placeholder="Helper" /></label>
        <label className="w-24 text-sm">Icon<UiInput name="emoji" className="auth-input" maxLength={16} defaultValue="🤖" /></label>
      </div>
      <label className="block text-sm">What does it do?<UiInput name="description" className="auth-input" maxLength={300} /></label>
      {!mcpMode&&<label className="block text-sm">Address Hive sends events to (optional)<UiInput name="webhookUrl" type="url" className="auth-input" placeholder="https://example.com/hive" /></label>}
      <fieldset><legend className="text-sm font-medium">Channels</legend><div className="mt-1 flex flex-wrap gap-2">{channels.map(channel =>
        <label key={channel.id} className="flex items-center gap-1 rounded-full border border-white/15 px-3 py-1 text-sm"><UiCheckbox name="channelIds" value={channel.id} />#{channel.name}</label>)}</div></fieldset>
      <UiButton className="auth-button">{mcpMode?"Create assistant identity":"Create bot"}</UiButton>
    </form></details>
    {!mcpMode&&<details className="text-sm"><summary className="cursor-pointer font-medium">For developers: events and signatures</summary>
      <div className="mt-3 space-y-3">
        <p className="text-white/70">Hive sends <code>POST</code> requests with a JSON body and these headers: <code>X-Hive-Event</code> (message.created or command), <code>X-Hive-Timestamp</code> and <code>X-Hive-Signature</code> (HMAC-SHA256 of the raw body with the signing secret, prefixed by sha256=). Failed deliveries are retried a few times. Only public https/http addresses on ports 80 and 443 are allowed.</p>
        <Code label="Example: post a message as a bot">{botExample(API_URL, bots[0]?.channels[0]?.id ?? 'CHANNEL_ID')}</Code>
        <Code label="Verify a request">{signatureExample}</Code>
        <p className="text-white/70">Read recent messages with <code>GET /api/bot/channels/CHANNEL_ID/messages</code> and list the bot&apos;s channels with <code>GET /api/bot/channels</code>, using the same Bearer token.</p>
        <Code label="Answering a slash command">{commandReplyExample}</Code>
      </div></details>}
  </Section>;
}
