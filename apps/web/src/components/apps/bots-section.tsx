'use client';

import { Button as UiButton, confirmAction as UiConfirm, Checkbox as UiCheckbox, Input as UiInput } from '@hive/ui';

import { useEffect, useState, type FormEvent } from 'react';
import { botCreateSchema } from '@hive/shared';
import { API_URL } from '../../lib/api';
import { apiData, requestError } from '../../lib/spaces';
import { base, botExample, commandReplyExample, signatureExample, type AppChannel, type Bot, type Delivery } from '../../lib/apps';
import { Code, Empty, SecretBox, Section } from './parts';
import { Icon } from '../ui/icons';
import Link from 'next/link';

export function BotsSection({ slug, channels, bots, reload, fail, mcpMode=false, hideMcp=false }: {
  slug: string; channels: AppChannel[]; bots: Bot[]; reload: () => Promise<void>; fail: (message: string) => void; mcpMode?:boolean;hideMcp?:boolean;
}) {
  type Secret = { label: string; value: string; note: string };
  const [secrets, setSecrets] = useState<Secret[]>([]);
  const [mcpKeys,setMcpKeys]=useState<{botId:string;hint:string;expiresAt:string;sendMessages:boolean;sendPhotos:boolean}[]>([]);
  const [mcpGrants,setMcpGrants]=useState<Record<string,{sendMessages:boolean;sendPhotos:boolean}>>({});
  const refreshMcp=()=>apiData<{botId:string;hint:string;expiresAt:string;sendMessages:boolean;sendPhotos:boolean}[]>(`${base(slug)}/integrations/mcp`).then(setMcpKeys);
  useEffect(()=>{setMcpKeys([]);void refreshMcp().catch(()=>{})},[slug]);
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

  return <Section id="bots" title={mcpMode?"Your MCP connections":"Bots"} intro={mcpMode?"Choose a bot identity and configure the capabilities its AI client can use.":"Create a bot with its own identity for approved channels and webhook events."}>
    {secrets.map(item => <SecretBox key={item.label} {...item} onClose={() => { setSecrets(secrets.filter(other => other !== item)); setCreated(null); }} />)}
    {secrets.some(item => item.label.startsWith('API')) && <Code label="Post a message as a bot">{botExample(API_URL, created?.channels[0]?.id ?? bots[0]?.channels[0]?.id ?? 'CHANNEL_ID')}</Code>}
    {!bots.length ? <Empty>No bots yet. Create one below; you can add it to channels afterwards.</Empty> :
      <ul className="space-y-3">{bots.map(bot => <li key={bot.id} className={mcpMode?"ct-mcp-bot":"space-y-3 rounded-xl border border-white/10 p-3"}>
        <div className="flex flex-wrap items-center gap-2">
          <span className={mcpMode?"ct-agent-mark":"text-xl"} aria-hidden>{bot.emoji}</span>
          <div className="min-w-0 flex-1"><p className="truncate font-medium">{bot.name}</p><p className="text-xs text-white/60">{mcpMode?`Access to ${bot.channels.length} channel(s)`:(bot.description || 'No description')+' · token ends in …'+bot.tokenHint}</p></div>
          {mcpMode?<span className="ct-state"><i/>{mcpKeys.some(k=>k.botId===bot.id)?"Key active":"No key created"}</span>:<><UiButton type="button" className="btn-ghost" onClick={async () => { if (await UiConfirm('The old token stops working immediately. Continue?')) void act(apiData<Bot>(`${base(slug)}/bots/${bot.id}/regenerate`, { method: 'POST' }).then(show)); }}>Regenerate token</UiButton>
          <UiButton type="button" className="btn-ghost" onClick={() => void act(apiData<Bot>(`${base(slug)}/bots/${bot.id}/rotate-secret`, { method: 'POST' }).then(show))}>Rotate signing secret</UiButton>
          <UiButton type="button" className="text-rose-500" onClick={async () => { if (await UiConfirm(`Delete ${bot.name}? Its token and slash commands are removed.`)) void act(apiData(`${base(slug)}/bots/${bot.id}`, { method: 'DELETE' })); }}>Delete</UiButton></>}
        </div>
        {!hideMcp&&<div className={mcpMode?"ct-mcp-permissions":"rounded-lg border border-white/15 p-3 space-y-2"}>
          <p className="font-semibold">Hive MCP · Permissions</p>
          <p className="text-xs text-muted">Keys expire in 30 days. Read is enabled for authorized channels; sending is opt-in and uses this bot identity.</p>
          <div className={mcpMode?"ct-permission-grid":"flex flex-wrap gap-3 text-sm"}>
            <span><Icon name="checkSquare"/> Read messages <small>Included</small></span>
            <label className="ct-permission"><UiCheckbox checked={mcpGrants[bot.id]?.sendMessages??false} onChange={e=>setMcpGrants(v=>({...v,[bot.id]:{sendMessages:e.target.checked,sendPhotos:v[bot.id]?.sendPhotos??false}}))}/> <span>Send messages<small>Optional write access</small></span></label>
            <label className="ct-permission"><UiCheckbox checked={mcpGrants[bot.id]?.sendPhotos??false} onChange={e=>setMcpGrants(v=>({...v,[bot.id]:{sendMessages:v[bot.id]?.sendMessages??false,sendPhotos:e.target.checked}}))}/> <span>Send photos<small>Optional media access</small></span></label>
          </div>
          {mcpKeys.some(k=>k.botId===bot.id)&&<p className="text-xs">Current key: Read{mcpKeys.find(k=>k.botId===bot.id)?.sendMessages?' · Send messages':''}{mcpKeys.find(k=>k.botId===bot.id)?.sendPhotos?' · Send photos':''}. Replace key to change permissions.</p>}
          <div className="flex flex-wrap gap-2">
            <UiButton className={mcpMode?"auth-button":"btn-ghost"} onClick={async()=>{if(mcpKeys.some(k=>k.botId===bot.id)&&!await UiConfirm('Replace the previous MCP key? It will stop working immediately.'))return;if((mcpGrants[bot.id]?.sendMessages||mcpGrants[bot.id]?.sendPhotos)&&!await UiConfirm('Allow this MCP client to post to the selected bot channels? Only share the key with a trusted client.'))return;try{const r=await apiData<{token:string;expiresAt:string}>(`${base(slug)}/integrations/mcp/${bot.id}`,{method:'POST',body:JSON.stringify(mcpGrants[bot.id]??{sendMessages:false,sendPhotos:false})});setSecrets([{label:'MCP key for '+bot.name,value:r.token,note:'Shown once. Store securely in your MCP client as a Bearer token; expires '+new Date(r.expiresAt).toLocaleDateString()+'.'}]);await refreshMcp()}catch(cause){fail(requestError(cause))}}}> {mcpKeys.some(k=>k.botId===bot.id)?'Replace MCP key':'Create MCP key'}</UiButton>
            {mcpKeys.some(k=>k.botId===bot.id)&&<UiButton className="btn-ghost" onClick={async()=>{if(!await UiConfirm('Revoke this MCP key?'))return;try{await apiData(`${base(slug)}/integrations/mcp/${bot.id}`,{method:'DELETE'});setSecrets([]);await refreshMcp()}catch(cause){fail(requestError(cause))}}}>Revoke MCP key</UiButton>}
          </div><Code label="MCP endpoint">{API_URL+'/api/mcp'}</Code>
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
      </li>)}</ul>}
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
