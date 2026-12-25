import Link from 'next/link';
import { Icon, Logo, type IconName } from './ui/icons';
import { PolicyLinks } from './policies/policy-layout';
import styles from './public-landing.module.css';

const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: 'message', title: 'Keep the conversation moving', text: 'Channels, threads, direct messages and reactions keep conversations organized.' },
  { icon: 'headphones', title: 'Talk things through', text: 'Start a voice or video huddle and share your screen without leaving the conversation.' },
  { icon: 'layers', title: 'Find your people', text: 'Discover public communities, share posts and discuss ideas together.' },
  { icon: 'file', title: 'Make work visible', text: 'Keep documents, files, tasks and conversations together in the same space.' },
  { icon: 'search', title: 'Find what matters', text: 'Search across your spaces for messages, files, posts and people.' },
  { icon: 'lock', title: 'Choose your boundaries', text: 'Use private workspaces and channels for focused collaboration, or public communities for open discussion.' },
];

const signup = '/signup?next=%2Fspaces%2Fnew';
const explore = '/login?next=%2Fspaces';
const community = '/signup?next=%2Fspaces%2Fnew%3Ftype%3Dcommunity';

function WorkspacePreview() {
  return <figure className={styles.preview} aria-label="Illustrative Hive workspace, showing messages, a huddle and channels">
    <div className={styles.windowTop}><span className={styles.miniBrand}><Logo size={22} /> <span className="hive-wordmark">Hive</span></span><span className={styles.search}><Icon name="search" size={14} /> Search workspace</span><Icon name="bell" size={18} /></div>
    <div className={styles.windowBody} aria-hidden>
      <div className={styles.rail}>{(['home','message','bell','more'] as IconName[]).map((icon, ix) => <span key={icon} data-active={ix === 0}><Icon name={icon} size={20} /></span>)}</div>
      <div className={styles.sidebar}><p className={styles.workspace}><img src="/avatars/space-2.svg" alt="" />Northwind</p><p className={styles.sidebarLabel}>CHANNELS</p>{['general', 'design', 'product', 'releases'].map((channel, i) => <span key={channel} className={i === 0 ? styles.selected : styles.channel}>#&nbsp; {channel}</span>)}<p className={styles.sidebarLabel}>DIRECT MESSAGES</p><span className={styles.channel}><img src="/avatars/person-1.svg" alt="" /> Maya</span><span className={styles.channel}><img src="/avatars/person-2.svg" alt="" /> Noah</span></div>
      <div className={styles.conversation}>
        <div className={styles.conversationHead}><strong># general</strong><span><Icon name="headphones" size={17} /> </span></div>
        <div className={styles.tabs}><span>Messages</span><span>Posts</span><span>Docs</span><span>Tasks</span></div>
        <div className={styles.date}><span />Today<span /></div>
        <div className={styles.message}><img src="/avatars/person-1.svg" alt="" /><div><strong>Maya Chen</strong> <small>10:24 AM</small><p>The onboarding flow is ready for review. Let’s walk through it together.</p></div></div>
        <div className={styles.event}><Icon name="headphones" size={18} /><div><strong>Design sync</strong><p>Huddle completed · 12 min</p></div><div className={styles.faces}><img src="/avatars/person-2.svg" alt="" /><img src="/avatars/person-3.svg" alt="" /></div></div>
        <div className={styles.message}><img src="/avatars/person-2.svg" alt="" /><div><strong>Noah Ellis</strong> <small>10:40 AM</small><p>Perfect! I’ve added the notes to our docs.</p><span className={styles.reaction}>✓ &nbsp; 2</span></div></div>
        <div className={styles.composer}><span>Message #general</span><Icon name="send" size={15} /></div>
      </div>
    </div>
    <figcaption>Illustrative workspace · Sample content</figcaption>
  </figure>;
}

export default function PublicLanding({ guide = false }: { guide?: boolean }) {
  return <main className={styles.landing}>
    <section className={styles.hero}>
      <div className={styles.heroCopy}>
        <span className={styles.eyebrow}><span /> {guide ? 'The Hive product guide' : 'A workspace for work and community'}</span>
        <h1>{guide ? 'Everything your people need, together.' : 'Good work starts with a conversation.'}</h1>
        <p>Bring your team, your ideas and your communities together. Chat in real time, hold huddles, share knowledge and make progress in one connected workspace.</p>
        <div className={styles.actions}><Link className={styles.primary} href={signup}>Create a workspace <Icon name="chevronRight" size={16} /></Link><Link className={styles.secondary} href={explore}>Explore communities</Link></div>
        <p className={styles.signin}>Already part of a workspace? <Link href="/login">Log in to Hive</Link></p>
      </div>
      <WorkspacePreview />
    </section>
    <section className={styles.spaces} aria-labelledby="spaces-title">
      <div className={styles.sectionHead}><span className={styles.kicker}>MAKE IT YOUR OWN</span><h2 id="spaces-title">Two ways to come together.</h2></div>
      <div className={styles.spaceCards}>
        <article><div className={styles.cardIcon}><Icon name="lock" size={24} /></div><h3>Private workspaces</h3><p>A dedicated place for your team and projects. Organize channels, invite colleagues and keep work moving.</p><Link href={signup}>Create a workspace <Icon name="chevronRight" size={15} /></Link></article>
        <article><div className={styles.cardIcon}><Icon name="globe" size={24} /></div><h3>Public communities</h3><p>Meet people around shared interests, start discussions and create a space of your own.</p><div className={styles.textLinks}><Link href={explore}>Explore communities <Icon name="chevronRight" size={15} /></Link><Link href={community}>Create a community <Icon name="chevronRight" size={15} /></Link></div></article>
      </div>
    </section>
    <section className={styles.features} aria-labelledby="features-title">
      <div className={styles.sectionHead}><span className={styles.kicker}>CONNECTED BY DESIGN</span><h2 id="features-title">Less switching. More progress.</h2></div>
      <div className={styles.featureGrid}>{FEATURES.map(feature => <article key={feature.title}><Icon name={feature.icon} size={22} /><h3>{feature.title}</h3><p>{feature.text}</p></article>)}</div>
    </section>
    <section className={styles.cta}><div><h2>Bring your people together.</h2><p>Start with an account, then create or join a space.</p></div><Link className={styles.primary} href="/signup">Create an account <Icon name="chevronRight" size={16} /></Link></section>
    <footer className={styles.footer}><div><span className={styles.footerBrand + ' light-brand'}><Logo size={22} /> <span className="hive-wordmark">Hive</span></span><p>Communication and collaboration, together.</p><Link href="/status">Service status</Link> · <Link href="/guide">Product guide</Link></div><div><h3>Trust &amp; community</h3><PolicyLinks /><p className={styles.draft}>Policy documents are marked as templates pending legal review.</p></div></footer>
  </main>;
}
