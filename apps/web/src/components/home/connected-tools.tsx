'use client';

import { useCallback, useEffect, useState } from 'react';
import { PersonalAssistant } from './personal-assistant';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { LoadingState, Button as UiButton, Sheet, Input, Textarea, Checkbox } from '@hive/ui';
import { apiData, requestError, type Channel, type Space } from '../../lib/spaces';
import { base, type Bot, type SlashCommand, type SpaceMemberRow, type Webhook, type Workflow } from '../../lib/apps';
import { WorkflowsSection } from '../apps/workflows-section';
import { BotsSection } from '../apps/bots-section';
import { WebhooksSection } from '../apps/webhooks-section';
import { CommandsSection } from '../apps/commands-section';
import { Icon, type IconName } from '../ui/icons';

type Tab = 'apps' | 'agents' | 'workflows' | 'native' | 'mcp';
const googleConsole = 'https://console.cloud.google.com/auth/clients';
const microsoftConsole = 'https://entra.microsoft.com/';
const consoles: Record<string, string> = {
  drive: googleConsole, calendar: googleConsole, gmail: googleConsole, sheets: googleConsole,
  outlook: microsoftConsole, onedrive: microsoftConsole, sharepoint: microsoftConsole,
  zoom: 'https://marketplace.zoom.us/develop/create', webex: 'https://developer.webex.com/my-apps',
  dropbox: 'https://www.dropbox.com/developers/apps', box: 'https://app.box.com/developers/console',
  github: 'https://github.com/settings/developers', linear: 'https://linear.app/settings/api',
  figma: 'https://www.figma.com/developers/apps', hubspot: 'https://app.hubspot.com/developer/',
  asana: 'https://app.asana.com/0/my-apps',
};
type ProviderStatus = {id:string;name:string;configured:boolean;approved:boolean;status:'setup_required'|'approval_required'|'reconnect'|'refresh_on_use'|'connected'|'ready'|'saved'|'delivered';has_connection:boolean;action:string;last_checked_at:string|null;scopes:string[];mode:"oauth"|"api_key"|"webhook";resource_label:string|null};
type ProviderResponse={items:ProviderStatus[];storage_configured:boolean;callback_url:string};
type ProviderItem={title:string;detail:string};
type Catalog = { name: string; category: string; description: string; logo?: string; docs: string };
const catalog: Catalog[] = [
  {name:'Google Drive',category:'Files',description:'Browse authorized file names.',logo:'drive',docs:'https://developers.google.com/drive/api/guides/about-sdk'},
  {name:'Google Calendar',category:'Meetings',description:'View upcoming calendar events.',logo:'calendar',docs:'https://developers.google.com/calendar/api/guides/overview'},
  {name:'Zoom',category:'Meetings',description:'View upcoming Zoom meetings.',logo:'zoom',docs:'https://developers.zoom.us/'},
  {name:'Google Sheets',category:'Productivity',description:'Open authorized spreadsheet metadata.',logo:'sheets',docs:'https://developers.google.com/workspace/sheets/api'},
 {name:'Gmail',category:'Email',description:'View mailbox labels.',logo:'gmail',docs:'https://developers.google.com/gmail/api/guides'},
  {name:'OneDrive',category:'Files',description:'View root files.',logo:'onedrive',docs:'https://learn.microsoft.com/graph/api/resources/onedrive'},
  {name:'Outlook',category:'Email',description:'View recent inbox subjects.',logo:'outlook',docs:'https://learn.microsoft.com/graph/outlook-mail-concept-overview'},
  {name:'Asana',category:'Productivity',description:'Browse your Asana workspaces.',logo:'asana',docs:'https://developers.asana.com/'},
  {name:'Dropbox',category:'Files',description:'Browse authorized root files.',logo:'dropbox',docs:'https://www.dropbox.com/developers'},
  {name:'Webex',category:'Meetings',description:'View your Webex spaces.',logo:'webex',docs:'https://developer.webex.com/'},
  {name:'Zapier',category:'Automation',description:'Connect business apps through webhooks.',logo:'zapier',docs:'https://zapier.com/apps/webhook/integrations'},
  {name:'SharePoint',category:'Files',description:'Browse accessible SharePoint sites.',logo:'sharepoint',docs:'https://learn.microsoft.com/graph/api/resources/sharepoint'},
  {name:'Box',category:'Files',description:'Browse authorized root files.',logo:'box',docs:'https://developer.box.com/'},
  {name:'HubSpot',category:'Productivity',description:'View deal names with admin-approved access.',logo:'hubspot',docs:'https://developers.hubspot.com/'},
  {name:'Figma',category:'Productivity',description:'Read authorized design file metadata.',logo:'figma',docs:'https://developers.figma.com/'},
  {name:'GitHub',category:'Productivity',description:'View public repositories and CI status.',logo:'github',docs:'https://docs.github.com/en/rest'},
  {name:'Linear',category:'Productivity',description:'View recent issues.',logo:'linear',docs:'https://linear.app/developers'},
  {name:'Sentry',category:'Productivity',description:'View authorized Sentry organizations.',logo:'sentry',docs:'https://docs.sentry.io/api/'},
  {name:'n8n',category:'Automation',description:'Run custom business workflows with webhooks.',logo:'n8n',docs:'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/'},
];
const agents: Catalog[] = [
 {name:'OpenAI',category:'AI agent',description:'Connect your API key and ask privately.',docs:'https://platform.openai.com/docs/overview'},
 {name:'Claude',category:'AI agent',description:'Connect your API key and ask privately.',logo:'claude',docs:'https://docs.anthropic.com/'},
 {name:'Gemini',category:'AI agent',description:'Connect your API key and ask privately.',logo:'gemini',docs:'https://ai.google.dev/gemini-api/docs'},
];
type Data={hooks:Webhook[]; bots:Bot[]; commands:SlashCommand[]; workflows:Workflow[]; members:SpaceMemberRow[]};
const statusNames:Record<string,string>={saved:'Saved, untested',delivered:'Delivery accepted',setup_required:'Setup required',approval_required:'Admin approval',reconnect:'Reconnect',refresh_on_use:'Refresh on use',connected:'Connected',ready:'Ready to connect'};
const empty:Data={hooks:[],bots:[],commands:[],workflows:[],members:[]};
const isAdmin=(space:Space|null)=>space?.my_role==='owner'||space?.my_role==='admin';

export function ConnectedTools({space,channels,adminView=false,tab,onTab}:{space:Space|null;channels:Channel[];adminView?:boolean;tab:Tab;onTab:(tab:Tab)=>void}) {
 const [data,setData]=useState<Data>(empty);
 const [ready,setReady]=useState(false);
 const [error,setError]=useState('');
 const [query,setQuery]=useState('');
 const [category,setCategory]=useState('All apps');
 const [selected,setSelected]=useState<Catalog|null>(null);
 const [providers,setProviders]=useState<ProviderStatus[]>([]);
 const [providerError,setProviderError]=useState('');
 const [providerBusy,setProviderBusy]=useState(false);
 const [providerItems,setProviderItems]=useState<{rows:ProviderItem[];checked:string}|null>(null);
 const [providerReady,setProviderReady]=useState(false);
 const [registration,setRegistration]=useState({storage:false,callback:''});
 const [clientId,setClientId]=useState('');
 const [clientSecret,setClientSecret]=useState('');
 const [resource,setResource]=useState('');
 const [publicRepo,setPublicRepo]=useState('');
 const [agentModel,setAgentModel]=useState('');
 const [agentInput,setAgentInput]=useState('');
 const [agentConsent,setAgentConsent]=useState(false);
 const [agentAnswer,setAgentAnswer]=useState('');
 const result=useSearchParams().get('integrationResult');
 const allowed=isAdmin(space);
 const slug=space?.slug;
 const loadProviders=useCallback(async()=>{
   if(!slug||!space?.my_role||space.my_role==='guest')return;
   const response=await apiData<ProviderResponse>(base(slug)+'/integrations');
   setProviders(response.items);setRegistration({storage:response.storage_configured,callback:response.callback_url});setProviderReady(true);setProviderError('');
 },[slug,space?.my_role]);
 useEffect(()=>{let active=true;if(!slug||!space?.my_role||space.my_role==='guest')return;
   apiData<ProviderResponse>(base(slug)+'/integrations').then(response=>{if(active){setProviders(response.items);setRegistration({storage:response.storage_configured,callback:response.callback_url});setProviderReady(true);setProviderError('')}}).catch(cause=>{if(active)setProviderError(requestError(cause))});
   return()=>{active=false};
 },[slug,space?.my_role]);
 async function saveRegistration(){
   const provider=selected?statusFor(selected):undefined;
   if(!slug||!provider||!clientId.trim()||!clientSecret.trim()||providerBusy)return;
   setProviderBusy(true);setProviderError('');
   try{await apiData(base(slug)+'/integrations/'+provider.id+'/registration',{method:'PUT',body:JSON.stringify({client_id:clientId,client_secret:clientSecret})});setClientId('');setClientSecret('');await loadProviders()}
   catch(cause){setProviderError(requestError(cause))}finally{setProviderBusy(false)}
 }
 async function publicGithub(){
   if(!slug||!publicRepo.trim()||providerBusy)return;
   setProviderBusy(true);setProviderError('');setProviderItems(null);
   try{const data=await apiData<{items:ProviderItem[];checked_at:string}>(base(slug)+'/integrations/github/public-runs?repository='+encodeURIComponent(publicRepo.trim()));setProviderItems({rows:data.items,checked:data.checked_at})}
   catch(cause){setProviderError(requestError(cause))}finally{setProviderBusy(false)}
 }
 const [payload,setPayload]=useState('');
 const [confirmed,setConfirmed]=useState(false);
 const [delivery,setDelivery]=useState('');
 async function deliver(){
   if(!slug||!selectedStatus||!confirmed||!payload.trim()||providerBusy)return;
   setProviderBusy(true);setConfirmed(false);setProviderError('');setDelivery('');
   try{
     const result=await apiData<{id:string}>(base(slug)+'/integrations/'+selectedStatus.id+'/deliver',{
       method:'POST',body:JSON.stringify({text:payload,confirmed:true,request_id:crypto.randomUUID()})
     });
     setDelivery('Endpoint accepted request '+result.id+'. Check the workflow run for its final outcome.');
     setPayload('');
     await loadProviders();
   }catch(cause){setProviderError(requestError(cause))}
   finally{setProviderBusy(false)}
 }
 async function askAgent(){
   const provider=selected?statusFor(selected):undefined;
   if(!slug||!provider||!agentModel.trim()||!agentInput.trim()||!agentConsent||providerBusy)return;
   setProviderBusy(true);setProviderError('');setAgentAnswer('');setAgentConsent(false);
   try{const result=await apiData<{answer:string}>(base(slug)+'/integrations/'+provider.id+'/prompt',{method:'POST',body:JSON.stringify({model:agentModel.trim(),prompt:agentInput.trim(),accept_cost:true})});setAgentAnswer(result.answer)}
   catch(cause){setProviderError(requestError(cause))}finally{setProviderBusy(false)}
 }
 function statusFor(app:Catalog){return providers.find(provider=>provider.name===app.name)}
 async function operate(kind:'approve'|'disable'|'connect'|'read'|'disconnect'){
   if(!slug||!selected||providerBusy)return;
   const provider=statusFor(selected);if(!provider)return;
   setProviderBusy(true);setProviderError('');
   try {
      if(kind==='approve'||kind==='disable'){
        await apiData(base(slug)+'/integrations/'+provider.id+'/approval',{method:'PUT',body:JSON.stringify({enabled:kind==='approve'})});
      }else if(kind==='connect'){
        if(provider.mode!=='oauth'){
          if(!clientSecret.trim())throw new Error('Enter the provider API key first.');
          await apiData(base(slug)+'/integrations/'+provider.id+'/key',{method:'PUT',body:JSON.stringify({api_key:clientSecret})});
          setClientSecret('');setPayload('');setConfirmed(false);setDelivery('');await loadProviders();return;
        }
        const r=await apiData<{authorization_url:string}>('/api/auth/integrations/'+encodeURIComponent(slug)+'/'+provider.id+'/start',{method:'POST'});
        const target=new URL(r.authorization_url);if(target.protocol!=='https:')throw new Error('Invalid authorization URL');
        window.location.assign(target.toString());return;
      }else if(kind==='disconnect'){
        await apiData(base(slug)+'/integrations/'+provider.id+'/connection',{method:'DELETE'});
        setProviderItems(null);setAgentAnswer('');setAgentConsent(false);setConfirmed(false);setDelivery('');
      }else{
        const data=await apiData<{items:ProviderItem[];checked_at:string}>(base(slug)+'/integrations/'+provider.id+'/items'+(provider.resource_label?'?resource='+encodeURIComponent(resource.trim()):''));
        setProviderItems({rows:data.items,checked:data.checked_at});
      }
      await loadProviders();
   }catch(cause){setProviderItems(null);await loadProviders().catch(()=>{});setProviderError(requestError(cause))}
   finally{setProviderBusy(false)}
 }
 const reload=useCallback(async()=>{
   if(!slug||!allowed)return;
   const [hooks,bots,commands,workflows,members]=await Promise.all([
      apiData<Webhook[]>(base(slug)+'/webhooks'),apiData<Bot[]>(base(slug)+'/bots'),
      apiData<SlashCommand[]>(base(slug)+'/commands'),apiData<Workflow[]>(base(slug)+'/workflows'),
      apiData<{items:SpaceMemberRow[]}>(base(slug)+'/members')
   ]);
   setData({hooks,bots,commands,workflows,members:members.items});setReady(true);setError('');
 },[slug,allowed]);
 useEffect(()=>{setData(empty);setReady(false);setError('');setSelected(null);},[slug,allowed]);
 useEffect(()=>{let ignore=false;if(!slug||!allowed||(!adminView&&tab==='apps'))return;
    // The API separately enforces space administration; never rely on the client role.
    const endpoint=base(slug);
    Promise.all([apiData<Webhook[]>(endpoint+'/webhooks'),apiData<Bot[]>(endpoint+'/bots'),apiData<SlashCommand[]>(endpoint+'/commands'),apiData<Workflow[]>(endpoint+'/workflows'),apiData<{items:SpaceMemberRow[]}>(endpoint+'/members')]).then(([hooks,bots,commands,workflows,members])=>{if(!ignore){setData({hooks,bots,commands,workflows,members:members.items});setReady(true);setError('')}}).catch(e=>{if(!ignore)setError(requestError(e))});
    return()=>{ignore=true}
 },[slug,allowed,tab,adminView]);
 if(!space?.my_role) return <div className="connected-tools"><h2>Choose a workspace</h2><p className="ct-muted">Join a workspace to discover tools and workflows.</p><Link className="ct-button" href="/spaces">Browse spaces</Link></div>;
 const settings=`/s/${encodeURIComponent(space.slug)}/settings`;
 const filtered=catalog.filter(a=>(category==='All apps'||a.category===category)&&[a.name,a.description,a.category].join(' ').toLowerCase().includes(query.toLowerCase()));
 const selectedStatus=selected?statusFor(selected):undefined;
 const cards=(items:Catalog[])=>items.map(app=><article className="ct-card" data-status={statusFor(app)?.status??"setup_required"} key={app.name}><div className="ct-card-head">{app.logo?<img src={`/integrations/${app.logo}.svg`} alt="" className="ct-brand"/>:<span className="ct-brand ct-brand-text">{app.name}</span>}<div><h3>{app.name}</h3><small>{app.category}</small></div></div><p>{app.description}</p><footer><span className="ct-state"><i aria-hidden/>{statusFor(app)?statusNames[statusFor(app)!.status]:providerReady?(app.name==='Zapier'||app.name==='n8n'?'Native webhook':'Custom integration'):'Checking setup'}</span><UiButton className="ct-button" onClick={()=>{setSelected(app);setDelivery('');setPayload('');setConfirmed(false);setProviderItems(null);setProviderError('');setClientId('');setClientSecret('');setResource('');setAgentModel('');setAgentInput('');setAgentConsent(false);setAgentAnswer('')}}>{statusFor(app)?.status==='connected'?'Open':'Details'}</UiButton></footer></article>);
 const loading= !ready&&!error;
 const section = adminView ? {label:'WORKSPACE ADMINISTRATION',title:'Workspace administration',description:'Manage your people, permissions and workspace settings.',icon:'settings' as IconName} : {
  apps:{label:'CONNECTED WORKSPACE',title:'Discover apps',description:'Connect your favorite services to your team’s daily work.',icon:'connectedTools' as IconName},
  agents:{label:'INTELLIGENT WORKSPACE',title:'AI agents',description:'Bring your own AI provider and work with it privately.',icon:'sparkles' as IconName},
  workflows:{label:'AUTOMATION STUDIO',title:'Workflows',description:'Turn repeatable work into simple automated routines.',icon:'automation' as IconName},
  native:{label:'DEVELOPER TOOLS',title:'Custom integrations',description:'Connect your own apps with webhooks, bots and slash commands.',icon:'connectedTools' as IconName},
  mcp:{label:'AGENT CONNECTIONS',title:'HIVE MCP',description:'Give trusted AI assistants permission to read and send within authorized channels.',icon:'automation' as IconName}
 }[tab];
 const configuredCount=providers.filter(p=>p.has_connection&&p.status==='connected').length;
 return <div className="connected-tools" data-hub-section={adminView?"admin":tab}>
 <section key={section.title} className="ct-hero"><div className="ct-hero-content"><div className="ct-eyebrow"><span className="ct-hero-icon"><Icon name={section.icon}/></span>{section.label}</div><h2 className="ct-title">{section.title}</h2><p>{section.description}</p></div><div className="ct-hero-action">{!adminView&&tab==='apps'&&<div className="ct-connection-counter"><span className="ct-counter-dot"/><strong>{providerReady?configuredCount:'—'}</strong> connected</div>}{allowed&&<Link className="ct-button" href={adminView?'/spaces/new?type=workspace':settings}>{adminView?'+ Add workspace':'Workspace settings'}<Icon name="chevronRight"/></Link>}</div><div className="ct-hero-orbit" aria-hidden><i/><i/><i/><span><Icon name={section.icon}/></span></div></section>
 {adminView?<>{!allowed?<div className="ct-note">Only workspace owners and admins can access administration.</div>:<>
  <div className="ct-stats"><div><small>Members</small><strong>{space.member_count}</strong></div><div><small>Channels</small><strong>{channels.length}</strong></div><div><small>Custom bots</small><strong>{ready?data.bots.length:'—'}</strong></div><div><small>Workflows</small><strong>{ready?data.workflows.length:'—'}</strong></div></div>
  <h2>Manage workspace</h2><div className="ct-grid ct-admin-grid">
   {([{name:'Workspace settings',description:'Workspace identity, access and invitations',icon:'settings',href:settings},{name:'Manage members',description:'Members and roles',icon:'users',href:`/s/${encodeURIComponent(space.slug)}/members`},{name:'Apps & automation',description:'Configure authorized bots, webhooks and workflows',icon:'automation',href:`/home?s=${encodeURIComponent(space.slug)}&view=tools&tooltab=native`},{name:'Security and access',description:'Workspace visibility and invitation controls',icon:'lock',href:settings}] satisfies {name:string;description:string;icon:IconName;href:string}[]).map(a=><Link key={a.name} className="ct-admin-card" href={a.href}><span className="ct-icon"><Icon name={a.icon}/></span><div><h3>{a.name}</h3><p>{a.description}</p></div><Icon name="chevronRight"/></Link>)}
  </div><div className="ct-note">The counts above come from this workspace. Approve external apps from their directory details before members can connect.</div></>}</>:<>
 <nav className="ct-tabs" aria-label="Tools sections">{(['apps','agents','workflows','mcp','native'] as Tab[]).map((t,i)=><UiButton key={t} className={tab===t?'active':''} aria-current={tab===t?'page':undefined} onClick={()=>onTab(t)}>{['Apps','Agents','Workflows','MCP','Custom integrations'][i]}</UiButton>)}</nav>
 {tab==='apps'&&<><div className="ct-discovery"><div className="ct-search"><Icon name="search"/><Input aria-label="Search apps" placeholder="Search apps by name or use case" value={query} onChange={e=>setQuery(e.target.value)}/></div><div className="ct-filters">{['All apps','Meetings','Email','Files','Productivity','Automation'].map(cat=><UiButton key={cat} className={category===cat?'active':''} onClick={()=>setCategory(cat)}>{cat}</UiButton>)}</div></div><div className="ct-heading"><h2>Available integrations</h2><small>{filtered.length} apps</small></div>{result&&<div role="status" className="ct-note">{result==='connected'?'Provider authorization saved. Open the app to verify it with a live read.':result==='cancelled'?'Authorization cancelled.':result==='not_approved'?'Workspace approval is required.':'Authorization was not completed. Try again.'}</div>}<div className="ct-inline-note"><Icon name="lock"/>Personal connections · workspace-approved access</div>{providerError&&!selected&&<div role="alert" className="ct-note">{providerError} <UiButton className="ct-button" onClick={()=>void loadProviders().catch(e=>setProviderError(requestError(e)))}>Retry</UiButton></div>}<div className="ct-grid">{cards(filtered)}</div></>}
 {tab==='agents'&&<><div className="ct-agent-entry"><span className="ct-agent-mark"><Icon name="sparkles"/></span><div><small>BUILT INTO HIVE</small><h3>Hive intelligence</h3><p>Meeting recaps and task capture live in Huddle and Tasks.</p></div><span className="ct-state"><i/>Native capabilities</span></div>{space.my_role !== 'guest' && <PersonalAssistant key={space.id} slug={space.slug} channels={channels} admin={allowed}/>}<div className="ct-heading"><h2>External AI providers</h2><small>Optional personal API key · separate billing</small></div><div className="ct-grid">{cards(agents)}</div>{allowed&&<UiButton className="ct-button self-start" onClick={()=>onTab('mcp')}>Configure an MCP connection <Icon name="chevronRight"/></UiButton>}</>}
 {tab==='workflows'&&(!allowed?<div className="ct-note">Ask a workspace owner or admin to configure workflows.</div>:loading?<LoadingState label="Loading workflows"/>:ready?<WorkflowsSection slug={space.slug} spaceName={space.name} channels={channels.filter(c=>c.type==='text')} bots={data.bots} members={data.members} workflows={data.workflows} reload={reload} fail={setError}/>:null)}
 {tab==='mcp'&&(!allowed?<div className="ct-note">An owner or admin must configure MCP access.</div>:loading?<LoadingState label="Loading MCP connections"/>:ready?<div className="ct-mcp-panel"><div className="ct-mcp-intro"><span className="ct-agent-mark"><Icon name="automation"/></span><div><h3>Connect an AI assistant</h3><p>One secure, revocable key per bot. Select channels and grant read, message or photo access.</p></div><span className="ct-state"><i/>Permission scoped</span></div><BotsSection mcpMode slug={space.slug} channels={channels.filter(c=>c.type==='text')} bots={data.bots} reload={reload} fail={setError}/></div>:null)}
 {tab==='native'&&(!allowed?<div className="ct-note">An owner or admin must configure custom integrations.</div>:loading?<LoadingState label="Loading integrations"/>:ready?<div className="ct-native-stack space-y-5"><div className="ct-note">Native incoming webhooks, bots and slash commands use the existing permission-scoped Hive APIs. Tokens are displayed only on creation or rotation.</div><WebhooksSection slug={space.slug} channels={channels.filter(c=>c.type==='text')} hooks={data.hooks} reload={reload} fail={setError}/><BotsSection hideMcp slug={space.slug} channels={channels.filter(c=>c.type==='text')} bots={data.bots} reload={reload} fail={setError}/><CommandsSection slug={space.slug} bots={data.bots} commands={data.commands} reload={reload} fail={setError}/></div>:null)}
 </>}
 {error&&<div role="alert" className="ct-note">{error} <UiButton className="ct-button" onClick={()=>void reload().catch(e=>setError(requestError(e)))}>Retry</UiButton></div>}
 <Sheet open={!!selected} onOpenChange={o=>{if(!o&&!providerBusy){setSelected(null);setProviderItems(null);setClientId('');setClientSecret('');setResource('');setAgentModel('');setAgentInput('');setAgentConsent(false);setAgentAnswer('')}}} title={selected?.name??'Integration details'} description={selectedStatus?statusNames[selectedStatus.status]:'Custom integration'}>
 {selected&&<div className="ct-details space-y-4"><p>{selected.description}</p>
 {selectedStatus?<><p className="ct-note">{selectedStatus.configured?(selectedStatus.mode==='webhook'?'Save a private production endpoint. No data is sent until you approve a run.':selectedStatus.mode==='api_key'?'Create a limited API key in your provider account. HIVE stores it encrypted and verifies the connection via a read request. Model inference is not automatically run.':'This connection uses provider consent. Only your own authorized account is accessed.'):'The provider requires an OAuth application registration and secure server configuration before users can connect.'}</p>
 {allowed&&!selectedStatus.configured&&registration.storage&&selectedStatus.mode==='oauth'&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void saveRegistration()}}>
 <h3>Register OAuth app</h3>
 {consoles[selectedStatus.id] && <a className="underline" href={consoles[selectedStatus.id]} target="_blank" rel="noopener noreferrer">Open {selectedStatus.name} developer console</a>}<p className="ct-muted">Create an OAuth client in the provider's developer console. Add this redirect URL and enable the exact listed scopes. HIVE encrypts the credentials in this workspace.</p><label className="block text-sm">Redirect URL<Input className="auth-input" value={registration.callback} readOnly onFocus={e=>e.target.select()}/></label><p className="ct-muted">Required scopes: {selectedStatus.scopes.join(' ')||'Public access only'}</p><label className="block text-sm">Client ID<Input required className="auth-input" autoComplete="off" value={clientId} onChange={e=>setClientId(e.target.value)}/></label><label className="block text-sm">Client secret<Input required className="auth-input" type="password" autoComplete="new-password" value={clientSecret} onChange={e=>setClientSecret(e.target.value)}/></label><UiButton type="submit" className="ct-button" disabled={providerBusy}>Save encrypted setup</UiButton></form>}
 {allowed&&selectedStatus.configured&&<UiButton className="ct-button" disabled={providerBusy} onClick={()=>void operate(selectedStatus.approved?'disable':'approve')}>{selectedStatus.approved?'Disable for workspace':'Approve for workspace'}</UiButton>}
 {selectedStatus.approved&&selectedStatus.configured&&<>{selectedStatus.mode!=='oauth'&&<label className="block text-sm">{selectedStatus.mode==='webhook'?(selectedStatus.id==='zapier'?'Zapier Catch Hook URL':'n8n Cloud production webhook URL'):'Provider API key'}<Input className="auth-input" type="password" autoComplete="new-password" value={clientSecret} onChange={e=>setClientSecret(e.target.value)}/></label>}{selectedStatus.resource_label&&<label className="block text-sm">{selectedStatus.resource_label}<Input className="auth-input" value={resource} onChange={e=>setResource(e.target.value)}/></label>}<UiButton className="ct-button" disabled={providerBusy||selectedStatus.mode!=='oauth'&&!clientSecret.trim()} onClick={()=>void operate('connect')}>{selectedStatus.mode==='webhook'?'Save endpoint':selectedStatus.has_connection?'Reconnect account':'Connect account'}</UiButton>{selectedStatus.mode!=='webhook'&&selectedStatus.has_connection&&selectedStatus.status!=='reconnect'&&<UiButton className="ct-button" disabled={providerBusy||!!selectedStatus.resource_label&&!resource.trim()} onClick={()=>void operate('read')}>{selectedStatus.action}</UiButton>}</>}
 {selectedStatus.mode==='webhook'&&selectedStatus.approved&&selectedStatus.has_connection&&<section className="space-y-3">
 <label>Text to send<Textarea className="auth-input" value={payload} maxLength={4000} onChange={e=>{setPayload(e.target.value);setConfirmed(false);setDelivery('')}}/></label>
 <label className="flex gap-2"><Checkbox checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>Send this text to {selected.name} once. This may trigger external actions or consume workflow credits.</label>
 <UiButton className="ct-button" disabled={providerBusy||!confirmed||!payload.trim()} onClick={()=>void deliver()}>{selectedStatus.action}</UiButton>
 {delivery&&<p role="status">{delivery}</p>}</section>}
 {selected.name==='GitHub'&&<div className="ct-note space-y-2"><strong>Public CI status · no account connection</strong><p>Fetch the latest public workflow runs on demand. This does not install or authorize a GitHub app.</p><Input className="auth-input" placeholder="owner/repository" aria-label="Public repository" value={publicRepo} onChange={e=>setPublicRepo(e.target.value)}/><UiButton className="ct-button" disabled={providerBusy||!publicRepo.trim()} onClick={()=>void publicGithub()}>Check public CI runs</UiButton></div>}
 {selectedStatus.approved&&selectedStatus.configured&&selectedStatus.has_connection&&selectedStatus.status==='connected'&&['openai','claude','gemini'].includes(selectedStatus.id)&&<div className="ct-note space-y-3">
 <h3>Talk to this agent</h3><p>Only the text you enter is sent to your connected provider. No channel messages, files or workspace context are included automatically. Responses stay in this panel.</p>
 <label className="block text-sm">Model ID<Input list="hive-agent-models" className="auth-input" placeholder="Choose a model from List API models" value={agentModel} onChange={e=>setAgentModel(e.target.value)}/></label>
 <datalist id="hive-agent-models">{providerItems?.rows.map(item=><option key={item.title} value={selectedStatus.id==='openai'?item.title:item.detail}>{item.title}</option>)}</datalist>
 <label className="block text-sm">Your prompt<Textarea className="auth-input" rows={4} maxLength={4000} value={agentInput} onChange={e=>setAgentInput(e.target.value)}/></label>
 <label className="flex gap-2 items-start"><Checkbox checked={agentConsent} onChange={e=>setAgentConsent(e.target.checked)}/>I understand this request uses my provider API quota and may incur charges.</label>
 <UiButton className="ct-button" disabled={providerBusy||!agentModel.trim()||!agentInput.trim()||!agentConsent} onClick={()=>void askAgent()}>Ask agent</UiButton>
 {agentAnswer&&<div role="status" className="whitespace-pre-wrap break-words">{agentAnswer}</div>}
 </div>}
 {selectedStatus.has_connection&&<UiButton className="ct-button" disabled={providerBusy} onClick={()=>void operate('disconnect')}>Disconnect my account from Hive</UiButton>}
 {selectedStatus.last_checked_at&&<p className="ct-muted">{selectedStatus.mode==='webhook'?'Last accepted delivery':'Last successful provider read'} · {new Date(selectedStatus.last_checked_at).toLocaleString()}</p>}
 {providerItems&&<div className="ct-note"><h3>Provider results</h3><small>Checked {new Date(providerItems.checked).toLocaleString()}. Not posted to a channel.</small>{providerItems.rows.length?<ul>{providerItems.rows.map((item,index)=><li key={index} className="py-2 border-b border-white/10"><strong>{item.title}</strong><p>{item.detail}</p></li>)}</ul>:<p>No results returned.</p>}</div>}
 </>:<p className="ct-note">Use a custom webhook or bot to connect this provider. No direct provider authorization is implemented for this app yet.</p>}
 {providerBusy&&<LoadingState label="Working with integration"/>}{providerError&&<p role="alert" className="ct-note">{providerError}</p>}
 <div className="flex flex-wrap gap-2"><a className="ct-button" href={selected.docs} target="_blank" rel="noopener noreferrer">Provider documentation ↗</a>{allowed&&<UiButton className="ct-button" disabled={providerBusy} onClick={()=>{setSelected(null);onTab('native')}}>Configure webhook or bot</UiButton>}</div></div>}
 </Sheet></div>
}
