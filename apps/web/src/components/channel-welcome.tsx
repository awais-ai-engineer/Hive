import Link from 'next/link';
import { useRef } from 'react';
import { Button, FileDropzone } from '@hive/ui';

export function ChannelWelcome({ channel, slug, invite, attach }: {
  channel: string; slug: string; invite: boolean; attach: (file: File) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  return <section className="channel-welcome">
    <h2>👋 Welcome to #{channel}</h2>
    <p>{channel === 'social' ? 'A place for the team to share weekend plans, good finds and the occasional meme.' : 'This is the start of your conversation in #' + channel + '.'}</p>
    <div className="welcome-actions">
      <FileDropzone.Input hidden ref={picker} accept="image/gif" aria-label="Choose a GIF" onChange={event => {
        const file = event.target.files?.[0];
        if (file) attach(file);
        event.target.value = '';
      }} />
      <Button type="button" className="welcome-tile" onClick={() => picker.current?.click()}>
        <strong>Send a GIF</strong>
        <span aria-hidden="true" className="welcome-stickers"><b>✳</b><b>☻</b><b>GIF</b></span>
      </Button>
      <Link className="welcome-tile" href={'/s/' + encodeURIComponent(slug) + (invite ? '/settings#invites' : '/members')}>
        {invite ? 'Invite teammates' : 'Meet teammates'}
        <span aria-hidden="true" className="welcome-people"><b/><b/><b/></span>
      </Link>
    </div>
  </section>;
}
