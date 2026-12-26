'use client';

import Link from 'next/link';
import { Icon, Logo } from '../ui/icons';
import './first-run.css';

function WelcomeArtwork(){
  return <div className="hr-art" aria-hidden="true">
    <svg viewBox="0 0 560 520" fill="none" className="hr-art-orbits">
      <circle cx="295" cy="250" r="203" stroke="var(--hr-sage)" strokeOpacity=".18"/>
      <circle cx="295" cy="250" r="163" stroke="var(--hr-sage)" strokeOpacity=".24"/>
      <circle cx="295" cy="250" r="119" stroke="var(--hr-sage)" strokeOpacity=".26"/>
      <path d="M55 250H535M295 24V472" stroke="var(--hr-sage)" strokeOpacity=".14" strokeDasharray="4 8"/>
      <path d="M111 137L185 95L295 158L405 95L480 137L480 222L405 265L405 352L295 415L185 352L185 265L111 222Z" stroke="var(--hr-cool-text)" strokeOpacity=".16" strokeWidth="1.3"/>
      <circle cx="94" cy="250" r="4" fill="var(--hr-mint)"/><circle cx="295" cy="47" r="4" fill="var(--hr-sand)"/><circle cx="458" cy="250" r="3" fill="var(--hr-mint)"/><circle cx="295" cy="413" r="4" fill="var(--hr-mint)"/>
    </svg>
    <div className="hr-art-work"><div className="hr-art-row"><span className="hr-art-avatar hr-avatar-sand">A</span><span><b># project-room</b><small>Team workspace</small></span><span className="hr-art-online"/></div>
      <div className="hr-art-message"><span className="hr-art-avatar hr-avatar-blue">M</span><div><small>Maya · Team lead</small><i/><i/></div></div>
      <div className="hr-art-message"><span className="hr-art-avatar hr-avatar-green">J</span><div><small>Jordan · Design</small><i/><i/></div></div>
      <div className="hr-art-input"><span/><span className="hr-art-send"><Icon name="send" size={14}/></span></div>
    </div>
    <div className="hr-art-doc"><span className="hr-art-doc-icon"><Icon name="file" size={24}/></span><span><b>Project brief</b><small>Shared document</small></span><span className="hr-art-chip">↗</span></div>
    <div className="hr-art-task"><span className="hr-art-check"><Icon name="checkSquare" size={24}/></span><div><b>Ready for review</b><small>Task completed</small></div></div>
    <div className="hr-art-caption"><span className="hr-art-online"/> One space for the way you work.</div>
  </div>;
}

export function FirstRun({choose}:{choose:boolean}){
  return <main className="hr-first-run">
    <header className="hr-top"><Link href="/home" className="hr-brand" aria-label="HIVE welcome"><Logo size={38}/><span>hive</span></Link><span className="hr-step">{choose?'02':'01'} <i/> 02</span></header>
    {choose?<section className="hr-choose hr-enter">
      <Link href="/home" className="hr-back"><Icon name="back" size={16}/> Back</Link>
      <h1>Where will you work?</h1><p>Set up a space for your team or find a community.</p>
      <div className="hr-choices">
        <Link href="/spaces/new" className="hr-choice hr-choice-work"><div className="hr-choice-art"><svg viewBox="0 0 240 135" aria-hidden="true"><rect x="19" y="21" width="202" height="105" rx="10" fill="var(--hr-navy-soft)"/><rect x="29" y="31" width="47" height="85" rx="5" fill="var(--hr-brand)"/><rect x="84" y="31" width="127" height="85" rx="5" fill="var(--hr-paper)"/>{[0,1,2,3].map(i=><g key={i}><rect x="35" y={42+i*15} width={29-i*3} height="4" rx="2" fill="var(--hr-cool-text)"/><circle cx="96" cy={47+i*16} r="4" fill={i%2===0?'var(--hr-sky)':'var(--hr-sand)'}/><rect x="104" y={45+i*16} width={83-i*10} height="4" rx="2" fill="var(--hr-soft-line)"/></g>)}</svg></div><span className="hr-choice-label">FOR YOUR TEAM</span><h2>Create a workspace</h2><p>Private channels, conversations and shared work.</p><span className="hr-choice-end">Create workspace <Icon name="chevronRight" size={18}/></span></Link>
        <Link href="/spaces" className="hr-choice hr-choice-community"><div className="hr-choice-art"><svg viewBox="0 0 240 135" aria-hidden="true"><path d="M120 65L49 38M120 65L192 35M120 65L48 104M120 65L192 104" stroke="var(--hr-soft-muted)" strokeWidth="2" strokeDasharray="4 5"/><circle cx="120" cy="65" r="32" fill="var(--hr-slate)"/><circle cx="49" cy="38" r="21" fill="var(--hr-sand)"/><circle cx="192" cy="35" r="21" fill="var(--hr-sky)"/><circle cx="48" cy="104" r="21" fill="var(--hr-sky)"/><circle cx="192" cy="104" r="21" fill="var(--hr-sand)"/>{[[120,65,11],[49,38,7],[192,35,7],[48,104,7],[192,104,7]].map(([x,y,r],i)=><g key={i}><circle cx={x} cy={y-3} r={r*.6} fill={i?'var(--hr-ink-soft)':'var(--hr-light-green)'}/><path d={`M${x-r} ${y+r} Q${x-r} ${y+1} ${x} ${y+1} Q${x+r} ${y+1} ${x+r} ${y+r}`} fill={i?'var(--hr-ink-soft)':'var(--hr-light-green)'}/></g>)}</svg></div><span className="hr-choice-label">FIND YOUR PEOPLE</span><h2>Explore communities</h2><p>Join groups that share your interests.</p><span className="hr-choice-end">Explore <Icon name="chevronRight" size={18}/></span></Link>
      </div>
      <Link href="/home?view=directory&dir=recent" className="hr-skip">Continue without a space <Icon name="chevronRight" size={15}/></Link>
    </section>:<section className="hr-welcome">
      <div className="hr-welcome-copy hr-enter"><span className="hr-eyebrow"><span/>WELCOME TO HIVE</span><h1>Good work.<br/>Better<br/>together<span>.</span></h1><p>Set up a place where your team can talk, plan and do their best work.</p><Link href="/home?onboarding=choose" className="hr-continue">Continue <Icon name="chevronRight" size={20}/></Link><div className="hr-progress"><span/><span/></div></div>
      <WelcomeArtwork/>
    </section>}
    <footer className="hr-footer"><span>HIVE · YOUR WORKSPACE</span><Link href="/policies">Privacy &amp; help</Link></footer>
  </main>;
}
