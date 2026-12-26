import Link from 'next/link';
import { Button } from '@hive/ui';
import { Icon } from './ui/icons';
import './channel-welcome.css';

function GuideArt(){return <svg viewBox="0 0 246 130" fill="none" aria-hidden="true">
  <path d="M12 104L67 51L120 91L181 31L235 79" stroke="var(--hr-soft-muted)" strokeOpacity=".35" strokeWidth="1.3" strokeDasharray="3 6"/>
  <rect x="65" y="20" width="115" height="91" rx="8" fill="var(--hr-soft-muted)" transform="rotate(7 65 20)"/>
  <rect x="51" y="14" width="116" height="100" rx="9" fill="var(--hr-on-dark)" transform="rotate(-6 51 14)"/>
  <g transform="rotate(-6 51 14)"><rect x="62" y="25" width="26" height="7" rx="2" fill="var(--hr-soft-muted)"/><rect x="62" y="39" width="86" height="5" rx="2.5" fill="var(--hr-cool-border)"/><rect x="62" y="50" width="50" height="4" rx="2" fill="var(--hr-mint)"/>
  {[0,1,2].map(i=><g key={i}><rect x="62" y={63+i*13} width="8" height="8" rx="2" fill={i===0?'var(--hr-sage)':'var(--hr-soft-line)'}/><path d={`M64 ${67+i*13}l2 2 3-4`} stroke="var(--hr-white)" strokeWidth="1" strokeLinecap="round"/><rect x="76" y={65+i*13} width={68-i*9} height="4" rx="2" fill="var(--hr-teal-text)"/></g>)}</g>
  <circle cx="186" cy="91" r="22" fill="var(--hr-mint)"/><path d="M178 92l6 6 11-14" stroke="var(--hr-deep-teal)" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"/>
</svg>}

function IntroArt(){return <svg viewBox="0 0 246 130" fill="none" aria-hidden="true">
  <path d="M13 100Q78 9 228 27" stroke="var(--hr-sky)" strokeOpacity=".3" strokeDasharray="4 6"/>
  <g transform="rotate(-8 88 61)"><rect x="23" y="28" width="117" height="58" rx="13" fill="var(--hr-sand)"/><path d="M42 82v13l17-13" fill="var(--hr-sand)"/><circle cx="44" cy="47" r="9" fill="var(--hr-warm-brown)"/><path d="M37 48c1-8 13-9 14 0" stroke="var(--hr-light-green)" strokeWidth="2.5"/><rect x="60" y="40" width="63" height="5" rx="2.5" fill="var(--hr-warm-brown)"/><rect x="60" y="52" width="49" height="4" rx="2" fill="var(--hr-warm-skin)"/><rect x="41" y="67" width="72" height="4" rx="2" fill="var(--hr-warm-skin)"/></g>
  <g transform="rotate(6 156 69)"><rect x="108" y="51" width="108" height="57" rx="13" fill="var(--hr-paper)"/><path d="M193 105v13l-15-13" fill="var(--hr-paper)"/><circle cx="128" cy="69" r="8.5" fill="var(--hr-cool-text)"/><rect x="142" y="65" width="57" height="4.5" rx="2.25" fill="var(--hr-soft-muted)"/><rect x="142" y="76" width="40" height="4" rx="2" fill="var(--hr-sky)"/><rect x="124" y="91" width="56" height="4" rx="2" fill="var(--hr-sky)"/></g>
  <circle cx="193" cy="29" r="12" fill="var(--hr-mint)"/><path d="M193 23v12m-6-6h12" stroke="var(--hr-slate)" strokeWidth="2" strokeLinecap="round"/>
</svg>}

function TeamArt(){return <svg viewBox="0 0 246 130" fill="none" aria-hidden="true">
  <path d="M123 65L52 39M123 65L190 36M123 65L58 102M123 65L190 102" stroke="var(--hr-sage)" strokeOpacity=".65" strokeWidth="1.4" strokeDasharray="4 5"/>
  <circle cx="123" cy="65" r="38" stroke="var(--hr-sage)" strokeOpacity=".35"/><circle cx="123" cy="65" r="30" fill="var(--hr-line)"/>
  {[[52,39,25,'var(--hr-sand)','var(--hr-warm-shirt)','var(--hr-warm-skin)'],[190,36,25,'var(--hr-cool-text)','var(--hr-slate-card)','var(--hr-mid-skin)'],[58,102,22,'var(--hr-mint)','var(--hr-slate)','var(--hr-warm-skin)'],[190,102,22,'var(--hr-sand)','var(--hr-warm-shirt)','var(--hr-deep-skin)']].map(([x,y,r,bg,shirt,skin],i)=><g key={i}><rect x={Number(x)-Number(r)} y={Number(y)-Number(r)} width={Number(r)*2} height={Number(r)*2} rx="13" fill={String(bg)}/><path d={`M${Number(x)-Number(r)+4} ${Number(y)+Number(r)} Q${x} ${Number(y)-1} ${Number(x)+Number(r)-4} ${Number(y)+Number(r)}`} fill={String(shirt)}/><circle cx={x} cy={Number(y)-5} r={Number(r)*.36} fill={String(skin)}/><path d={`M${Number(x)-Number(r)*.35} ${Number(y)-7} Q${x} ${Number(y)-Number(r)*.58} ${Number(x)+Number(r)*.35} ${Number(y)-7}`} stroke="var(--hr-dark-hair)" strokeWidth="3.5" strokeLinecap="round"/></g>)}
  <path d="M123 53v24m-12-12h24" stroke="var(--hr-teal-card)" strokeWidth="4" strokeLinecap="round"/>
</svg>}

export function ChannelWelcome({ channel, channelId, slug, invite, hasMessages = false, startMessage }: {
  channel: string; channelId: string; slug: string; invite: boolean; hasMessages?: boolean; startMessage?:()=>void;
}) {
  if (hasMessages) return <section className="channel-start-marker"><Icon name="hash" size={15}/><span>Start of #{channel}</span></section>;
  const social=channel==='social', general=channel==='general';
  return <section className="channel-welcome hive-channel-welcome">
    <div className="hc-intro"><div className="hc-intro-eyebrow"><span className="hc-intro-line"/>{general?'YOUR TEAM’S COMMON ROOM':'A PLACE FOR YOUR TEAM'}</div><h2>{general?'Everyone starts here.':`Make #${channel} yours.`}</h2><p>{social?'A little room for the things that make work human.':general?'Share announcements, team updates, ideas, and good news in #general.':'Keep the conversations, decisions and shared work for this channel in one place.'}</p></div>
    <div className="hc-welcome-grid">
      <Link className="hc-welcome-card hc-welcome-guide" href={`/home?s=${encodeURIComponent(slug)}&c=${encodeURIComponent(channelId)}&tab=docs`}><span className="hc-card-kind">DOCUMENTS</span><strong>Make a team guide</strong><span className="hc-card-description">Keep shared information close.</span><div className="hc-card-art"><GuideArt/></div><span className="hc-card-bottom">Open Docs <Icon name="chevronRight" size={16}/></span></Link>
      <Button className="hc-welcome-card hc-welcome-intro" type="button" onClick={startMessage}><span className="hc-card-kind">MESSAGES</span><strong>Set the tone</strong><span className="hc-card-description">Introduce this channel to your team.</span><div className="hc-card-art"><IntroArt/></div><span className="hc-card-bottom">Write a welcome <Icon name="chevronRight" size={16}/></span></Button>
      <Link className="hc-welcome-card hc-welcome-team" href={'/s/'+encodeURIComponent(slug)+(invite?'/settings#invites':'/members')}><span className="hc-card-kind">PEOPLE</span><strong>{invite?'Bring the team in':'Meet the team'}</strong><span className="hc-card-description">{invite?'Invite the people you work with.':'See who’s here with you.'}</span><div className="hc-card-art"><TeamArt/></div><span className="hc-card-bottom">{invite?'Invite teammates':'View members'} <Icon name="chevronRight" size={16}/></span></Link>
    </div>
  </section>;
}
