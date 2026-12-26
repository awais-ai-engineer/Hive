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
import './tools-studio.css';

type Tab = 'apps' | 'agents' | 'workflows' | 'native' | 'mcp';
const nativeChoices=[{id:'webhooks',icon:'bell',title:'Receive updates',description:'Send alerts from another app into a HIVE channel.',label:'Incoming webhooks'},{id:'bots',icon:'message',title:'Build a bot',description:'Give your custom tool its own identity in HIVE.',label:'Bot accounts'},{id:'commands',icon:'automation',title:'Create a shortcut',description:'Type a slash command to trigger your own service.',label:'Slash commands'}] satisfies {id:string;icon:IconName;title:string;description:string;label:string}[];
type ProviderStatus = {id:string;name:string;configured:boolean;approved:boolean;status:'setup_required'|'approval_required'|'reconnect'|'refresh_on_use'|'connected'|'ready'|'saved'|'delivered';has_connection:boolean;action:string;last_checked_at:string|null;scopes:string[];mode:"oauth"|"api_key"|"webhook";resource_label:string|null;distribution?:"public"|"pending"|"workspace_legacy"|"personal_key"|"personal_webhook"};
type ProviderResponse={items:ProviderStatus[]};
type ProviderItem={title:string;detail:string};
type Catalog = { name: string; category: string; description: string; logo?: string; docs: string };
const catalog: Catalog[] = [
  {name:'Google Drive',category:'Files',description:'Browse file names.',logo:'drive',docs:'https://developers.google.com/drive/api/guides/about-sdk'},
  {name:'Google Calendar',category:'Meetings',description:'View upcoming calendar events.',logo:'calendar',docs:'https://developers.google.com/calendar/api/guides/overview'},
  {name:'Zoom',category:'Meetings',description:'View upcoming Zoom meetings.',logo:'zoom',docs:'https://developers.zoom.us/'},
  {name:'Google Sheets',category:'Productivity',description:'Browse spreadsheet details.',logo:'sheets',docs:'https://developers.google.com/workspace/sheets/api'},
 {name:'Gmail',category:'Email',description:'View email labels.',logo:'gmail',docs:'https://developers.google.com/gmail/api/guides'},
  {name:'OneDrive',category:'Files',description:'View root files.',logo:'onedrive',docs:'https://learn.microsoft.com/graph/api/resources/onedrive'},
  {name:'Outlook',category:'Email',description:'View recent email subjects.',logo:'outlook',docs:'https://learn.microsoft.com/graph/outlook-mail-concept-overview'},
  {name:'Asana',category:'Productivity',description:'Browse your Asana workspaces.',logo:'asana',docs:'https://developers.asana.com/'},
  {name:'Dropbox',category:'Files',description:'Browse files.',logo:'dropbox',docs:'https://www.dropbox.com/developers'},
  {name:'Webex',category:'Meetings',description:'View your Webex spaces.',logo:'webex',docs:'https://developer.webex.com/'},
  {name:'Zapier',category:'Automation',description:'Connect business apps through webhooks.',logo:'zapier',docs:'https://zapier.com/apps/webhook/integrations'},
  {name:'SharePoint',category:'Files',description:'Browse SharePoint sites.',logo:'sharepoint',docs:'https://learn.microsoft.com/graph/api/resources/sharepoint'},
  {name:'Box',category:'Files',description:'Browse files.',logo:'box',docs:'https://developer.box.com/'},
  {name:'HubSpot',category:'Productivity',description:'View deal names with admin-approved access.',logo:'hubspot',docs:'https://developers.hubspot.com/'},
  {name:'Figma',category:'Productivity',description:'Read authorized design file metadata.',logo:'figma',docs:'https://developers.figma.com/'},
  {name:'GitHub',category:'Productivity',description:'View public repositories and CI status.',logo:'github',docs:'https://docs.github.com/en/rest'},
  {name:'Linear',category:'Productivity',description:'View recent issues.',logo:'linear',docs:'https://linear.app/developers'},
  {name:'Sentry',category:'Productivity',description:'View authorized Sentry organizations.',logo:'sentry',docs:'https://docs.sentry.io/api/'},
  {name:'n8n',category:'Automation',description:'Run custom business workflows with webhooks.',logo:'n8n',docs:'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/'},
];
const agents: Catalog[] = [
 {name:'OpenAI',category:'AI agent',logo:'openai',description:'Connect your API key and ask privately.',docs:'https://platform.openai.com/docs/overview'},
 {name:'Claude',category:'AI agent',description:'Connect your API key and ask privately.',logo:'claude',docs:'https://docs.anthropic.com/'},
 {name:'Gemini',category:'AI agent',description:'Connect your API key and ask privately.',logo:'gemini',docs:'https://ai.google.dev/gemini-api/docs'},
];
type Data={hooks:Webhook[]; bots:Bot[]; commands:SlashCommand[]; workflows:Workflow[]; members:SpaceMemberRow[]};
const statusNames:Record<string,string>={saved:'Saved, untested',delivered:'Delivery accepted',setup_required:'Coming soon',approval_required:'Admin approval',reconnect:'Reconnect',refresh_on_use:'Refresh on use',connected:'Connected',ready:'Ready to connect'};
const empty:Data={hooks:[],bots:[],commands:[],workflows:[],members:[]};
const isAdmin=(space:Space|null)=>space?.my_role==='owner'||space?.my_role==='admin';

export function ConnectedTools({space,channels,adminView=false,tab,onTab}:{space:Space|null;channels:Channel[];adminView?:boolean;tab:Tab;onTab:(tab:Tab)=>void}) {
 const [data,setData]=useState<Data>(empty);
 const [ready,setReady]=useState(false);
 const [error,setError]=useState('');
 const [query,setQuery]=useState('');
 const [category,setCategory]=useState('All apps');
 const [appView,setAppView]=useState<'all'|'connected'>('all');
 const [nativeChoice,setNativeChoice]=useState('webhooks');
 const [agentChoice,setAgentChoice]=useState<'hive'|'assistant'|'provider'>('assistant');
 const [selected,setSelected]=useState<Catalog|null>(null);
 const [providers,setProviders]=useState<ProviderStatus[]>([]);
 const [providerError,setProviderError]=useState('');
 const [providerBusy,setProviderBusy]=useState(false);
 const [providerItems,setProviderItems]=useState<{rows:ProviderItem[];checked:string}|null>(null);
 const [providerReady,setProviderReady]=useState(false);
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
   setProviders(response.items);setProviderReady(true);setProviderError('');
 },[slug,space?.my_role]);
 useEffect(()=>{let active=true;if(!slug||!space?.my_role||space.my_role==='guest')return;
   apiData<ProviderResponse>(base(slug)+'/integrations').then(response=>{if(active){setProviders(response.items);setProviderReady(true);setProviderError('')}}).catch(cause=>{if(active)setProviderError(requestError(cause))});
   return()=>{active=false};
 },[slug,space?.my_role]);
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
 const filtered=catalog.filter(a=>(appView==='all'||statusFor(a)?.has_connection)&&(category==='All apps'||a.category===category)&&[a.name,a.description,a.category].join(' ').toLowerCase().includes(query.toLowerCase()));
 const selectedStatus=selected?statusFor(selected):undefined;
 const isComingSoon=(app:Catalog) => app.name !== 'GitHub' && (!statusFor(app)?.configured);
 const openApp=(app:Catalog)=>{
   setSelected(app);setDelivery('');setPayload('');setConfirmed(false);setProviderItems(null);setProviderError('');
   setClientSecret('');setResource('');setPublicRepo('');setAgentModel('');setAgentInput('');setAgentConsent(false);setAgentAnswer('');
 };
 const cards=(items:Catalog[])=>items.map(app=>{
   const status=statusFor(app),soon=isComingSoon(app);
   const state=!providerReady?'Checking':app.name==='GitHub'&&!status?.configured?'Public CI':soon?'Coming soon':statusNames[status?.status??'setup_required'];
   return <article className="ts-app-card" data-status={status?.status??'setup_required'} key={app.name}>
      <div className="ts-app-top"><img src={`/integrations/${app.logo}.svg`} alt="" className="ts-app-logo"/><span className="ts-app-state"><i/>{state}</span></div>
      <div className="ts-app-copy"><h3>{app.name}</h3><p>{app.description}</p></div>
      <UiButton className="ts-app-link" aria-label={`${soon?'View':status?.status==='connected'?'Open':'Connect to'} ${app.name}`} disabled={!providerReady} onClick={()=>openApp(app)}>{soon?'Preview':status?.status==='connected'?'Open':app.name==='GitHub'&&!status?.configured?'View CI':status?.status==='ready'?'Connect':'Manage'}<Icon name="chevronRight"/></UiButton>
   </article>
 });
 const pending=!!selected && isComingSoon(selected);
 const loading= !ready&&!error;
 const section = adminView ? {label:'WORKSPACE ADMINISTRATION',title:'Workspace administration',description:'Manage your people, permissions and workspace settings.',icon:'settings' as IconName} : {
  apps:{label:'YOUR WORK, CONNECTED',title:'Discover apps',description:'Bring the tools you use every day into HIVE. Connect your own account, without developer setup.',icon:'connectedTools' as IconName},
  agents:{label:'YOUR AI WORKSPACE',title:'AI agents',description:'Use HIVE’s built-in intelligence, link an existing AI assistant, or connect an AI provider privately.',icon:'sparkles' as IconName},
  workflows:{label:'LET HIVE HANDLE ROUTINE WORK',title:'Workflows',description:'Automate reminders, team welcomes and task creation. Start with a template or build your own.',icon:'automation' as IconName},
  native:{label:'FOR YOUR OWN TOOLS',title:'Custom integrations',description:'Receive updates, automate messages and create shortcuts for tools that are not in the app directory.',icon:'connectedTools' as IconName},
  mcp:{label:'SECURE ASSISTANT ACCESS',title:'MCP connections',description:'Let compatible AI tools work with HIVE. Choose exactly which channels and actions they can access.',icon:'automation' as IconName}
 }[tab];
 const configuredCount=providers.filter(p=>p.has_connection&&p.status==='connected').length;
 return <div className="connected-tools" data-hub-section={adminView?"admin":tab}>
 <header className="ts-page-header"><div><h1>{section.title}</h1><p>{adminView?section.description:({apps:'Find and connect the apps you work with.',agents:'Choose how AI works with your workspace.',workflows:'Build automations and review their activity.',mcp:'Give assistants exactly the access they need.',native:'Connect your own services to HIVE.'})[tab]}</p></div>{adminView&&allowed&&<Link className="ct-button" href="/spaces/new?type=workspace">Add workspace</Link>}</header>
 {adminView?<>{!allowed?<div className="ct-note">Only workspace owners and admins can access administration.</div>:<>
  <div className="ct-stats"><div><small>Members</small><strong>{space.member_count}</strong></div><div><small>Channels</small><strong>{channels.length}</strong></div><div><small>Custom bots</small><strong>{ready?data.bots.length:'—'}</strong></div><div><small>Workflows</small><strong>{ready?data.workflows.length:'—'}</strong></div></div>
  <h2>Manage workspace</h2><div className="ct-grid ct-admin-grid">
   {([{name:'Workspace settings',description:'Workspace identity, access and invitations',icon:'settings',href:settings},{name:'Manage members',description:'Members and roles',icon:'users',href:`/s/${encodeURIComponent(space.slug)}/members`},{name:'Apps & automation',description:'Configure authorized bots, webhooks and workflows',icon:'automation',href:`/home?s=${encodeURIComponent(space.slug)}&view=tools&tooltab=native`},{name:'Security and access',description:'Workspace visibility and invitation controls',icon:'lock',href:settings}] satisfies {name:string;description:string;icon:IconName;href:string}[]).map(a=><Link key={a.name} className="ct-admin-card" href={a.href}><span className="ct-icon"><Icon name={a.icon}/></span><div><h3>{a.name}</h3><p>{a.description}</p></div><Icon name="chevronRight"/></Link>)}
  </div><div className="ct-note">The counts above come from this workspace. Approve external apps from their directory details before members can connect.</div></>}</>:<>
 <nav className="ct-tabs" aria-label="Tools sections">{(['apps','agents','workflows','mcp','native'] as Tab[]).map((t,i)=><UiButton key={t} className={tab===t?'active':''} aria-current={tab===t?'page':undefined} onClick={()=>onTab(t)}>{['Apps','Agents','Workflows','MCP','Custom integrations'][i]}</UiButton>)}</nav>

 {tab==='apps'&&<>
 <div className="ts-directory">
   <div className="ts-directory-bar"><div className="ts-segments" aria-label="App directory view"><UiButton aria-pressed={appView==='all'} onClick={()=>setAppView('all')}>All apps <small>{catalog.length}</small></UiButton><UiButton aria-pressed={appView==='connected'} onClick={()=>setAppView('connected')}>My apps <small>{providerReady?configuredCount:'—'}</small></UiButton></div><div className="ct-search hive-search-field" data-has-query={!!query}><Icon name="search" size={18}/><Input aria-label="Search apps" placeholder="Search apps" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Escape')setQuery('')}}/>{query&&<UiButton type="button" className="hive-search-clear" iconOnly aria-label="Clear app search" onClick={()=>setQuery('')}><Icon name="x" size={15}/></UiButton>}</div></div>
   <div className="ts-filter-row"><div className="ts-filters">{['All apps','Meetings','Email','Files','Productivity','Automation'].map(cat=><UiButton key={cat} aria-pressed={category===cat} onClick={()=>setCategory(cat)}>{cat==='All apps'?'All categories':cat}</UiButton>)}</div><span>{filtered.length} {filtered.length===1?'app':'apps'}</span></div>
 </div>
 {result&&<div role="status" className="ct-note">{result==='connected'?'Authorization saved. Open the app to verify the connection.':result==='cancelled'?'Authorization cancelled.':result==='not_approved'?'Workspace approval is required.':'Authorization was not completed. Try again.'}</div>}
 {providerError&&!selected&&<div role="alert" className="ct-note">{providerError} <UiButton className="ct-button" onClick={()=>void loadProviders().catch(e=>setProviderError(requestError(e)))}>Retry</UiButton></div>}
 {filtered.length?<div className="ts-app-grid">{cards(filtered)}</div>:<div className="ct-empty-state"><Icon name="search"/><h3>{appView==='connected'?'No connected apps yet':'No matching apps'}</h3><UiButton className="ct-button" onClick={()=>{setAppView('all');setCategory('All apps');setQuery('')}}>Browse all apps</UiButton></div>}</>}
 {tab==='agents'&&<><div className="ts-feature-grid">{([{id:'hive',icon:'sparkles',title:'HIVE intelligence',description:'Meeting recaps and task capture, already part of HIVE.',label:'Built in'},{id:'assistant',icon:'connectedTools',title:'Link an AI assistant',description:'Use Codex, Claude Code or Gemini CLI with HIVE.',label:'Use your existing assistant'},{id:'provider',icon:'message',title:'Chat with a model',description:'Connect your own provider API access for private prompts.',label:'External AI provider'}] satisfies {id:'hive'|'assistant'|'provider';icon:IconName;title:string;description:string;label:string}[]).map(choice=><UiButton key={choice.id} className={`ts-feature ${agentChoice===choice.id?'active':''}`} aria-pressed={agentChoice===choice.id} onClick={()=>setAgentChoice(choice.id)}><span className="ts-feature-icon"><Icon name={choice.icon}/></span><div><h3>{choice.title}</h3><p>{choice.description}</p></div><span className="ts-feature-select"><Icon name="check"/></span></UiButton>)}</div>{agentChoice==='hive'?<div className="ct-agent-entry"><span className="ct-agent-mark"><Icon name="sparkles"/></span><div><small>BUILT INTO HIVE</small><h3>Hive intelligence</h3><p>Meeting recaps are available in Huddles. Capture clear action items and manage assignments in Tasks.</p></div><Link className="ct-button" href={`/home?s=${encodeURIComponent(space.slug)}&view=todos`}>Open Tasks <Icon name="chevronRight"/></Link></div>:agentChoice==='assistant'?space.my_role !== 'guest'&&<PersonalAssistant key={space.id} slug={space.slug} channels={channels} admin={allowed}/>:<><div className="ct-heading"><h2>External AI providers</h2><small>Connect using your own provider API key</small></div><div className="ts-app-grid">{cards(agents)}</div></>}{allowed&&<UiButton className="ct-button self-start" onClick={()=>onTab('mcp')}>Configure an MCP connection <Icon name="chevronRight"/></UiButton>}</>}
 {tab==='workflows'&&(!allowed?<div className="ct-note">Ask a workspace owner or admin to configure workflows.</div>:loading?<LoadingState label="Loading workflows"/>:ready?<WorkflowsSection slug={space.slug} spaceName={space.name} channels={channels.filter(c=>c.type==='text')} bots={data.bots} members={data.members} workflows={data.workflows} reload={reload} fail={setError}/>:null)}
 {tab==='mcp'&&(!allowed?<div className="ct-note">An owner or admin must configure MCP access.</div>:loading?<LoadingState label="Loading MCP connections"/>:ready?<div className="ct-mcp-panel"><div className="ts-summary"><span><strong>{data.bots.length}</strong> Bot identities</span><span><Icon name="lock"/> Per-bot permissions</span><span><Icon name="clock"/> 30-day keys</span></div><BotsSection mcpMode slug={space.slug} channels={channels.filter(c=>c.type==='text')} bots={data.bots} reload={reload} fail={setError}/></div>:null)}
 {tab==='native'&&(!allowed?<div className="ct-note">An owner or admin must configure custom integrations.</div>:loading?<LoadingState label="Loading integrations"/>:ready?<div className="ts-native-layout"><div className="ts-native-menu">{nativeChoices.map(choice=><UiButton type="button" key={choice.id} className={`ts-native-option ${nativeChoice===choice.id?'active':''}`} aria-pressed={nativeChoice===choice.id} onClick={()=>setNativeChoice(choice.id)}><span className="ts-feature-icon"><Icon name={choice.icon}/></span><div><h3>{choice.title}</h3><p>{choice.description}</p></div><span className="ts-feature-select"><Icon name="check"/></span></UiButton>)}</div><div className="ts-native-content">{nativeChoice==='webhooks'?<WebhooksSection slug={space.slug} channels={channels.filter(c=>c.type==='text')} hooks={data.hooks} reload={reload} fail={setError}/>:nativeChoice==='bots'?<BotsSection hideMcp slug={space.slug} channels={channels.filter(c=>c.type==='text')} bots={data.bots} reload={reload} fail={setError}/>:<CommandsSection slug={space.slug} bots={data.bots} commands={data.commands} reload={reload} fail={setError}/>}</div></div>:null)}
 </>}
 {error&&<div role="alert" className="ct-note">{error} <UiButton className="ct-button" onClick={()=>void reload().catch(e=>setError(requestError(e)))}>Retry</UiButton></div>}
 <Sheet center className={pending?"ts-soon-modal":"ct-app-modal ts-live-modal"} open={!!selected} onOpenChange={o=>{if(!o&&!providerBusy){setSelected(null);setProviderItems(null);setClientSecret('');setResource('');setAgentModel('');setAgentInput('');setAgentConsent(false);setAgentAnswer('')}}} title={selected?.name??'Integration details'} description={pending?'Coming soon':selected?.name==='GitHub'&&!selectedStatus?.configured?'Public CI':selectedStatus?statusNames[selectedStatus.status]:'Public integration'}>
 {selected&&pending?<img className="ts-soon-logo" src={`/integrations/${selected.logo}.svg`} alt=""/>:selected&&<div className="ct-details space-y-4"><img className="ts-detail-logo" src={`/integrations/${selected.logo}.svg`} alt=""/><p>{selected.description}</p>
 {selectedStatus?<>{(selected.name!=='GitHub'||selectedStatus.configured)&&<p className="ct-note">{selectedStatus.configured?(selectedStatus.mode==='webhook'?'Nothing is sent until you approve a run.':selectedStatus.mode==='api_key'?'Your key is stored securely.':'Connect your own account.'):''}</p>}
 {selectedStatus.distribution==='workspace_legacy'&&<p className="ct-muted">Private pilot integration · available only in this workspace.</p>}
 {allowed&&selectedStatus.configured&&<details className="ts-admin-options"><summary>Workspace approval</summary><UiButton className="ct-button" disabled={providerBusy} onClick={()=>void operate(selectedStatus.approved?'disable':'approve')}>{selectedStatus.approved?'Disable for workspace':'Approve for workspace'}</UiButton></details>}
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
