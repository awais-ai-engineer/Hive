'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { LoadingState, Button as UiButton, Sheet } from '@hive/ui';
import { apiData, requestError, type Channel, type Space } from '../../lib/spaces';
import { base, type Bot, type SlashCommand, type SpaceMemberRow, type Webhook, type Workflow } from '../../lib/apps';
import { WorkflowsSection } from '../apps/workflows-section';
import { BotsSection } from '../apps/bots-section';
import { WebhooksSection } from '../apps/webhooks-section';
import { CommandsSection } from '../apps/commands-section';
import { Icon, type IconName } from '../ui/icons';

type Tab = 'apps' | 'agents' | 'workflows' | 'native';
type Catalog = { name: string; category: string; description: string; logo?: string; docs: string };
const catalog: Catalog[] = [
  {name:'Google Drive',category:'Files',description:'Share, search and preview documents.',logo:'drive',docs:'https://developers.google.com/drive/api/guides/about-sdk'},
  {name:'Google Calendar',category:'Meetings',description:'Meetings, reminders and calendar events.',logo:'calendar',docs:'https://developers.google.com/calendar/api/guides/overview'},
  {name:'Zoom',category:'Meetings',description:'Start or schedule video meetings.',logo:'zoom',docs:'https://developers.zoom.us/'},
  {name:'Gmail',category:'Email',description:'Share email updates with teammates.',logo:'gmail',docs:'https://developers.google.com/gmail/api/guides'},
  {name:'OneDrive',category:'Files',description:'Access and share cloud files.',logo:'onedrive',docs:'https://learn.microsoft.com/graph/api/resources/onedrive'},
  {name:'Outlook',category:'Email',description:'Email and calendar notifications.',logo:'outlook',docs:'https://learn.microsoft.com/graph/outlook-mail-concept-overview'},
  {name:'Asana',category:'Productivity',description:'Create and track project tasks.',logo:'asana',docs:'https://developers.asana.com/'},
  {name:'Dropbox',category:'Files',description:'Share documents across your team.',logo:'dropbox',docs:'https://www.dropbox.com/developers'},
  {name:'Webex',category:'Meetings',description:'Connect video meetings and reminders.',logo:'webex',docs:'https://developer.webex.com/'},
  {name:'Zapier',category:'Automation',description:'Connect business apps through webhooks.',logo:'zapier',docs:'https://zapier.com/apps/webhook/integrations'},
  {name:'SharePoint',category:'Files',description:'Access team sites and files.',logo:'sharepoint',docs:'https://learn.microsoft.com/graph/api/resources/sharepoint'},
  {name:'Box',category:'Files',description:'Browse and share company files.',logo:'box',docs:'https://developer.box.com/'},
  {name:'HubSpot',category:'Productivity',description:'Track leads and customer activity.',logo:'hubspot',docs:'https://developers.hubspot.com/'},
  {name:'Figma',category:'Productivity',description:'Share design updates and feedback.',logo:'figma',docs:'https://developers.figma.com/'},
  {name:'GitHub',category:'Productivity',description:'Follow code reviews and delivery updates.',logo:'github',docs:'https://docs.github.com/en/rest'},
  {name:'Linear',category:'Productivity',description:'Track and assign team issues.',logo:'linear',docs:'https://linear.app/developers'},
  {name:'Sentry',category:'Productivity',description:'Receive error tracking updates.',logo:'sentry',docs:'https://docs.sentry.io/api/'},
  {name:'n8n',category:'Automation',description:'Run custom business workflows with webhooks.',logo:'n8n',docs:'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/'},
];
const agents: Catalog[] = [
 {name:'OpenAI',category:'AI agent',description:'Reason, draft, and analyze with approved tools.',docs:'https://platform.openai.com/docs/overview'},
 {name:'Claude',category:'AI agent',description:'Collaborate on drafts and review documents.',logo:'claude',docs:'https://docs.anthropic.com/'},
 {name:'Gemini',category:'AI agent',description:'Reason with approved business context.',logo:'gemini',docs:'https://ai.google.dev/gemini-api/docs'},
];
type Data={hooks:Webhook[]; bots:Bot[]; commands:SlashCommand[]; workflows:Workflow[]; members:SpaceMemberRow[]};
const empty:Data={hooks:[],bots:[],commands:[],workflows:[],members:[]};
const isAdmin=(space:Space|null)=>space?.my_role==='owner'||space?.my_role==='admin';

export function ConnectedTools({space,channels,adminView=false,tab,onTab}:{space:Space|null;channels:Channel[];adminView?:boolean;tab:Tab;onTab:(tab:Tab)=>void}) {
 const [data,setData]=useState<Data>(empty);
 const [ready,setReady]=useState(false);
 const [error,setError]=useState('');
 const [query,setQuery]=useState('');
 const [category,setCategory]=useState('All apps');
 const [selected,setSelected]=useState<Catalog|null>(null);
 const allowed=isAdmin(space);
 const slug=space?.slug;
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
 const cards=(items:Catalog[])=>items.map(app=><article className="ct-card" key={app.name}><div className="ct-card-head">{app.logo?<img src={`/integrations/${app.logo}.svg`} alt="" className="ct-brand"/>:<span className="ct-brand ct-brand-text">{app.name}</span>}<div><h3>{app.name}</h3><small>{app.category}</small></div></div><p>{app.description}</p><footer><span className="ct-state">Not configured</span><UiButton className="ct-button" onClick={()=>setSelected(app)}>Details</UiButton></footer></article>);
 const loading= !ready&&!error;
 return <div className="connected-tools">
 <div className="ct-intro"><div><h2 className="ct-title">{adminView?'Workspace administration':'Apps, agents & workflows'}</h2><p className="ct-muted">{adminView?space.name+' · Workspace controls':'Bring your team’s tools and automations together.'}</p></div>{allowed&&<Link className="ct-button" href={adminView?'/spaces/new?type=workspace':settings}>{adminView?'+ Add workspace':'Workspace settings'}</Link>}</div>
 {adminView?<>{!allowed?<div className="ct-note">Only workspace owners and admins can access administration.</div>:<>
  <div className="ct-stats"><div><small>Members</small><strong>{space.member_count}</strong></div><div><small>Channels</small><strong>{channels.length}</strong></div><div><small>Custom bots</small><strong>{ready?data.bots.length:'—'}</strong></div><div><small>Workflows</small><strong>{ready?data.workflows.length:'—'}</strong></div></div>
  <h2>Manage workspace</h2><div className="ct-grid ct-admin-grid">
   {([{name:'Workspace settings',description:'Workspace identity, access and invitations',icon:'settings',href:settings},{name:'Manage members',description:'Members and roles',icon:'users',href:`/s/${encodeURIComponent(space.slug)}/members`},{name:'Apps & automation',description:'Configure authorized bots, webhooks and workflows',icon:'automation',href:`/home?s=${encodeURIComponent(space.slug)}&view=tools&tooltab=native`},{name:'Security and access',description:'Workspace visibility and invitation controls',icon:'lock',href:settings}] satisfies {name:string;description:string;icon:IconName;href:string}[]).map(a=><Link key={a.name} className="ct-admin-card" href={a.href}><span className="ct-icon"><Icon name={a.icon}/></span><div><h3>{a.name}</h3><p>{a.description}</p></div><Icon name="chevronRight"/></Link>)}
  </div><div className="ct-note">The counts above come from this workspace. Advanced analytics and external app approval policies are not configured.</div></>}</>:<>
 <nav className="ct-tabs" aria-label="Tools sections">{(['apps','agents','workflows','native'] as Tab[]).map((t,i)=><button key={t} className={tab===t?'active':''} aria-current={tab===t?'page':undefined} onClick={()=>onTab(t)}>{['Apps','Agents','Workflows','Custom integrations'][i]}</button>)}</nav>
 {tab==='apps'&&<><div className="ct-search"><Icon name="search"/><input aria-label="Search apps" placeholder="Search apps by name or use case" value={query} onChange={e=>setQuery(e.target.value)}/></div><div className="ct-filters">{['All apps','Meetings','Email','Files','Productivity','Automation'].map(cat=><button key={cat} className={category===cat?'active':''} onClick={()=>setCategory(cat)}>{cat}</button>)}</div><div className="ct-heading"><h2>Discover apps</h2><small>{filtered.length} apps</small></div><div className="ct-note">External connectors require provider authorization and configuration. No external account is connected by browsing this catalog.</div><div className="ct-grid">{cards(filtered)}</div></>}
 {tab==='agents'&&<><div className="ct-note"><strong>Hive agent capabilities</strong><p>Meeting recaps and task capture are available in their respective Huddle and Tasks views. External agents need separate configuration.</p></div><h2>External AI providers</h2><div className="ct-grid">{cards(agents)}</div>{allowed&&<UiButton className="ct-button" onClick={()=>onTab('native')}>Configure a custom bot</UiButton>}</>}
 {tab==='workflows'&&(!allowed?<div className="ct-note">Ask a workspace owner or admin to configure workflows.</div>:loading?<LoadingState label="Loading workflows"/>:ready?<WorkflowsSection slug={space.slug} spaceName={space.name} channels={channels.filter(c=>c.type==='text')} bots={data.bots} members={data.members} workflows={data.workflows} reload={reload} fail={setError}/>:null)}
 {tab==='native'&&(!allowed?<div className="ct-note">An owner or admin must configure custom integrations.</div>:loading?<LoadingState label="Loading integrations"/>:ready?<div className="space-y-5"><div className="ct-note">Native incoming webhooks, bots and slash commands use the existing permission-scoped Hive APIs. Tokens are displayed only on creation or rotation.</div><WebhooksSection slug={space.slug} channels={channels.filter(c=>c.type==='text')} hooks={data.hooks} reload={reload} fail={setError}/><BotsSection slug={space.slug} channels={channels.filter(c=>c.type==='text')} bots={data.bots} reload={reload} fail={setError}/><CommandsSection slug={space.slug} bots={data.bots} commands={data.commands} reload={reload} fail={setError}/></div>:null)}
 </>}
 {error&&<div role="alert" className="ct-note">{error} <UiButton className="ct-button" onClick={()=>void reload().catch(e=>setError(requestError(e)))}>Retry</UiButton></div>}
 <Sheet open={!!selected} onOpenChange={o=>{if(!o)setSelected(null)}} title={selected?.name??'Integration details'} description="External provider · Not configured">
 {selected&&<div className="space-y-4"><p>{selected.description}</p><p className="ct-note">This provider has no configured native connection. No authorization or account credentials are requested on this screen.</p><a className="ct-button" href={selected.docs} target="_blank" rel="noopener noreferrer">Provider documentation ↗</a>{allowed&&['n8n','Zapier'].includes(selected.name)&&<UiButton className="ct-button" onClick={()=>{setSelected(null);onTab('native')}}>Set up incoming webhook</UiButton>}</div>}
 </Sheet></div>
}
