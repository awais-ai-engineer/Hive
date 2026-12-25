'use client';

import { Button as UiButton, Dialog } from '@hive/ui';
import { useEffect, useRef, useState } from 'react';
import { Avatar } from '../ui/avatar';
import { useAuth } from '../../lib/auth';
import { calls, captionsSupported } from '../../lib/call';
import { Icon } from '../ui/icons';

type Pending = { channelId: string; title: string; resolve: (choice: { muted: boolean; camera: boolean; notesUser?: string; notesGroq?: boolean } | null) => void };

/**
 * Shown before every huddle join: a live camera preview with mic and camera switches, so people
 * can check how they look and sound before anyone hears them.
 */
export function PrejoinDialog() {
  const { user } = useAuth();
  const [share, setShare] = useState(false);
  const [groq, setGroq] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const [muted, setMuted] = useState(false);
  const [camera, setCamera] = useState(false);
  const [note, setNote] = useState('');
  const [level, setLevel] = useState(0);
  const video = useRef<HTMLVideoElement | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const meter = useRef<{ context: AudioContext; timer: ReturnType<typeof setInterval> } | null>(null);

  useEffect(() => {
    calls.beforeJoin = (channelId, title) => new Promise(resolve => {
      pendingRef.current?.resolve(null);
      pendingRef.current = { channelId, title, resolve };
      setShare(false); setGroq(false); setMuted(false); setCamera(false); setNote(''); setPending(pendingRef.current);
    });
    return () => { calls.beforeJoin = null; pendingRef.current?.resolve(null); pendingRef.current = null; stopPreview(); };
  }, []);

  function stopPreview() {
    if (meter.current) { clearInterval(meter.current.timer); void meter.current.context.close().catch(() => {}); meter.current = null; }
    stream.current?.getTracks().forEach(track => track.stop()); stream.current = null;
    if (video.current) video.current.srcObject = null;
    setLevel(0);
  }

  // Open the preview when the dialog appears; the camera switch adds or removes the video track.
  useEffect(() => {
    if (!pending) { stopPreview(); return; }
    let cancelled = false;
    (async () => {
      stopPreview();
      try {
        const media = await navigator.mediaDevices.getUserMedia({ audio: true, video: camera ? { width: 640, height: 360 } : false });
        if (cancelled) { media.getTracks().forEach(track => track.stop()); return; }
        stream.current = media;
        if (video.current) video.current.srcObject = media;
        const context = new AudioContext(); const analyser = context.createAnalyser(); analyser.fftSize = 256;
        context.createMediaStreamSource(media).connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const timer = setInterval(() => { analyser.getByteTimeDomainData(data); setLevel(Math.min(100, Math.max(...data.map(value => Math.abs(value - 128))) * 2)); }, 120);
        meter.current = { context, timer };
        setNote('');
      } catch (cause) {
        if (cancelled) return;
        const denied = cause instanceof DOMException && ['NotAllowedError', 'PermissionDeniedError'].includes(cause.name);
        if (camera) { setCamera(false); setNote(denied ? 'Camera access was denied. You can still join with audio.' : 'No camera found. You can still join with audio.'); }
        else setNote(denied ? 'Microphone access was denied. You can join muted and listen.' : 'No microphone found. You can join and listen.');
      }
    })();
    return () => { cancelled = true; };
  }, [pending, camera]);

  function finish(choice: { muted: boolean; camera: boolean; notesUser?: string; notesGroq?: boolean } | null) {
    const current = pendingRef.current; pendingRef.current = null; setPending(null); stopPreview(); current?.resolve(choice);
  }

  const control = (on: boolean, icon: 'mic' | 'video', label: string, toggle: () => void) =>
    <UiButton type="button" onClick={toggle} aria-pressed={on} tooltip={label} aria-label={label}
      className="hive-device">
      <Icon name={icon} size={19} />
      <span>{icon === 'mic' ? 'Microphone' : 'Camera'}</span>
      <span className="ml-auto text-xs opacity-75">{on ? 'On' : 'Off'}</span>
      <span className="hive-switch" aria-hidden />
    </UiButton>;

  return <Dialog open={!!pending} onOpenChange={open => { if (!open) finish(null); }} title={pending?.title ? `Huddle in ${pending.title}` : 'Join huddle'} description="Only you can see this preview." className="hive-preflight">
    <div className="hive-setup">
    <div className="hive-viewfinder">
      <video ref={video} muted autoPlay playsInline className={`absolute inset-0 h-full w-full -scale-x-100 object-cover ${camera ? '' : 'hidden'}`} />
      {!camera && <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
        <span className="hive-portrait" style={{ boxShadow: `0 0 0 ${muted ? 0 : Math.min(level / 4, 14)}px rgb(71 236 196 / .25)` }}><Avatar name={user?.username || 'You'} src={user?.avatar_url} size={88} /></span>
        <span className="text-xs text-white/80">Camera is off</span>
      </div>}
      <span className="absolute bottom-3 left-3 max-w-[75%] truncate rounded-lg bg-black/50 px-2 py-1 text-xs text-white">{user?.username || 'You'}{muted && ' · Muted'}</span>
      <span aria-hidden className="absolute left-3 top-1/2 h-1/3 w-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-white/20">
        <span className="block h-full origin-bottom rounded-full bg-emerald-400 transition-transform duration-100 motion-reduce:transition-none"
          style={{ transform: `scaleY(${muted ? 0 : Math.min(1, level / 50)})` }} />
      </span>
    </div>
    <div className="hive-join-tools">
    {note && <p role="status" className="mt-3 text-sm opacity-80">{note}</p>}
        {control(!muted, 'mic', muted ? 'Unmute microphone' : 'Mute microphone', () => setMuted(value => !value))}
        {control(camera, 'video', camera ? 'Turn camera off' : 'Turn camera on', () => setCamera(value => !value))}
      {captionsSupported() && <div>
        <UiButton type="button" className="hive-device w-full" disabled={muted} aria-pressed={share && !muted} onClick={() => { if (share) setGroq(false); setShare(value => !value); }}>
          <Icon name="file" size={19} />AI meeting notes<span className="hive-switch ml-auto" aria-hidden />
        </UiButton>
        {share && !muted && <div className="mt-2 space-y-2 text-xs opacity-80">
          <p>Transcribe my mic for participants and share a recap in this channel. Clear action assignments may become tasks; unclear ones require review. Speech recognition may use my browser provider.</p>
          <label className="flex items-start gap-2"><input type="checkbox" checked={groq} onChange={event => setGroq(event.target.checked)} />
            <span>Allow free Groq AI to process my transcribed speech (in the US) for the recap. Groq normally does not retain inference text; reliability/abuse logs may be kept up to 30 days, or longer if legally required. If unavailable or any contributor does not agree, Hive summarizes locally instead.</span>
          </label>
        </div>}
      </div>}
      <div className="hive-join-actions">
      <UiButton type="button" className="btn-ghost px-4 py-2" onClick={() => finish(null)}>Cancel</UiButton>
      <UiButton type="button" className="flex items-center gap-2 rounded-xl bg-[var(--brand)] px-4 py-2 font-semibold text-[var(--on-brand)] hover:bg-[var(--brand-strong)]" onClick={() => finish({ muted, camera, notesUser: share && !muted ? user?.username : undefined, notesGroq: share && !muted && groq })}>
        <Icon name="headphones" size={16} />Join huddle</UiButton>
      </div>
    </div>
    </div>
  </Dialog>;
}
