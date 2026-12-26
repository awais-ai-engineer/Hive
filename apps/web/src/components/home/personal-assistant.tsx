'use client';

import { useEffect, useState } from 'react';
import { Button, Checkbox, Select } from '@hive/ui';
import { API_URL } from '../../lib/api';
import { base } from '../../lib/apps';
import { apiData, requestError, type Channel } from '../../lib/spaces';
import { Icon } from '../ui/icons';
import { CopyButton } from '../apps/parts';

type State = { enabled: boolean; link: null | {
  active: boolean; hint: string; channel: string; expires: string; last_used: string | null;
} };

function config(client: string, url: string) {
  if (client === 'Codex') return ['[mcp_servers.hive]', 'url = "' + url + '"',
    'bearer_token_env_var = "HIVE_MCP_TOKEN"'].join('\n');
  const headers = { Authorization: 'Bearer ${HIVE_MCP_TOKEN}' };
  const hive = client === 'Claude Code' ? { type: 'http', url, headers } : { httpUrl: url, headers };
  return JSON.stringify({ mcpServers: { hive } }, null, 2);
}

export function PersonalAssistant({ slug, admin, channels }: { slug: string; admin: boolean; channels: Channel[] }) {
  const path = base(slug) + '/integrations/assistant';
  const [state, setState] = useState<State>();
  const [channel, setChannel] = useState('');
  const [client, setClient] = useState('Codex');
  const [consent, setConsent] = useState(false);
  const [revokeAll, setRevokeAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [secret, setSecret] = useState('');
  const [url, setUrl] = useState('');
  const options = channels.filter(c => c.type === 'text' && !c.is_private);
  useEffect(() => {
    setUrl(new URL('/api/mcp', API_URL || window.location.origin).href);
    const ctrl = new AbortController();
    apiData<State>(path, { signal: ctrl.signal }).then(data => {
      if (!ctrl.signal.aborted) setState(data);
    }).catch(e => { if (!ctrl.signal.aborted) setError(requestError(e)); });
    return () => ctrl.abort();
  }, [path]);

  async function run(action: 'policy' | 'issue' | 'remove' | 'check') {
    if (busy) return;
    if (action === "policy" && state?.enabled && !revokeAll) return;
    setRevokeAll(false); setBusy(true); setError(''); setSecret(''); setConsent(false);
    try {
      if (action === 'policy') await apiData(path + '/policy', { method: 'PUT', body: JSON.stringify({enabled: !state?.enabled}) });
      if (action === 'issue') {
        const result = await apiData<{ token: string }>(path, { method: 'POST', body: JSON.stringify({channel_id: channel, confirm_read: consent}) });
        setSecret(result.token);
      }
      if (action === 'remove') await apiData(path, {method: 'DELETE'});
      setState(await apiData<State>(path));
    } catch (e) { setError(requestError(e)); }
    finally { setBusy(false); }
  }

  const link = state?.link;
  return <section className="ct-assistant-panel space-y-3" aria-label="Personal assistant">
    <div className="ct-assistant-heading"><span className="ct-step-icon"><Icon name="connectedTools"/></span><div><small>USE AN ASSISTANT YOU ALREADY HAVE</small><h2>Link your AI assistant</h2><p>Connect Codex, Claude Code or Gemini CLI to one public HIVE channel. Read conversations and tasks from your own assistant, without an extra API key.</p></div><span className="ct-state"><i/>{state?.enabled?'Available in this workspace':'Workspace approval'}</span></div>
    {error && <p role="alert">{error}</p>}
    {state && !state.enabled && <p>Workspace approval required. An admin can allow members to create read-only connections.</p>}
    {admin && state?.enabled && <details className="ct-advanced"><summary>Workspace administrator settings</summary><label className="flex gap-2"><Checkbox checked={revokeAll} onChange={e => setRevokeAll(e.target.checked)} />I understand disabling this will revoke every member’s link.</label><Button className="ct-button" disabled={busy || !revokeAll} onClick={() => void run('policy')}>Disable and revoke all personal links</Button></details>}
    {admin && state && !state.enabled && <Button className="ct-button" disabled={busy} onClick={() => void run('policy')}>Allow personal assistants in this workspace</Button>}
    {state?.enabled && <>
      {link && <div><strong>{!link.active ? 'Inactive' : link.last_used ? 'Assistant handshake verified' : 'Waiting for assistant'}</strong>
        <p>#{options.find(c => c.id === link.channel)?.name ?? 'Unavailable'} · Key ending {link.hint} · Expires {new Date(link.expires).toLocaleDateString()}</p>
        <Button className="ct-button" disabled={busy} onClick={() => void run('remove')}>Revoke my link</Button></div>}
      <div className="ct-assistant-setup"><label>1. Choose an assistant<Select className="auth-input" value={client} onChange={e => setClient(e.target.value)}>
          {['Codex','Claude Code','Gemini CLI'].map(c => <option key={c}>{c}</option>)}
        </Select></label>
        <label>2. Pick a channel<Select className="auth-input" value={channel} onChange={e => {setChannel(e.target.value);setConsent(false);}}>
          <option value="">Select a channel</option>
          {options.map(c => <option key={c.id} value={c.id}>#{c.name}</option>)}
        </Select></label>
      </div>
      <label className="ct-consent flex gap-2"><Checkbox checked={consent} onChange={e => setConsent(e.target.checked)} />Allow this assistant to read the selected channel for 30 days. This replaces my previous link.</label>
      <Button className="auth-button ct-primary" disabled={busy || !consent || !options.some(c => c.id === channel)} onClick={() => void run('issue')}>Create read-only link</Button>
      {secret && <div><p>Shown once. Save privately as HIVE_MCP_TOKEN on the device running your assistant. Never post this key in chat.</p>
        <code className="break-all select-all">{secret}</code>
        <div className="flex flex-wrap gap-2"><CopyButton value={secret} label="Copy connection key"/><Button className="ct-button" onClick={() => setSecret('')}>Hide key</Button></div></div>}
      <details className="ct-advanced" open={secret?true:undefined}><summary>3. Connect inside your assistant</summary><p>Merge this entry into {client === 'Codex' ? '~/.codex/config.toml' : client === 'Claude Code' ? '.mcp.json' : '~/.gemini/settings.json'}. Restart your assistant with the environment variable set and ask it to list Hive channels.</p>
      <pre className="whitespace-pre-wrap break-all">{config(client, url)}</pre><CopyButton value={config(client,url)} label="Copy configuration"/></details>
    </>}
    {(link || error) && !secret && <Button className="ct-button" disabled={busy} onClick={() => void run('check')}>Check connection</Button>}
  </section>;
}
