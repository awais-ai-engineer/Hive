'use client';

import { Button as UiButton, Dialog } from '@hive/ui';
import { useEffect, useRef, useState } from 'react';
import { Avatar } from '../ui/avatar';
import { useAuth } from '../../lib/auth';
import { calls } from '../../lib/call';
import { Icon } from '../ui/icons';

type Pending = { channelId: string; title: string; resolve: (choice: { muted: boolean; camera: boolean } | null) => void };

/**
 * Shown before every huddle join: a live camera preview with mic and camera switches, so people
 * can check how they look and sound before anyone hears them.
 */
export function PrejoinDialog() {
  const { user } = useAuth();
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
      setMuted(false); setCamera(false); setNote(''); setPending(pendingRef.current);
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

  function finish(choice: { muted: boolean; camera: boolean } | null) {
    const current = pendingRef.current; pendingRef.current = null; setPending(null); stopPreview(); current?.resolve(choice);
  }

  const control = (on: boolean, icon: 'mic' | 'video', label: string, toggle: () => void) =>
    <UiButton type="button" onClick={toggle} aria-pressed={on} tooltip={label} aria-label={label}
      style={{ background: on ? 'var(--brand)' : 'var(--surface-2)', color: on ? 'var(--rail)' : 'var(--fg-base)' }}
      className="relative flex h-11 w-11 items-center justify-center rounded-full transition hover:brightness-110">
      <Icon name={icon} size={20} />{!on && <span aria-hidden className="absolute h-7 w-0.5 rotate-45 rounded bg-current" />}
    </UiButton>;

  return <Dialog open={!!pending} onOpenChange={open => { if (!open) finish(null); }} title={pending?.title ? `Huddle in ${pending.title}` : 'Join huddle'} description="Only you can see this preview." className="hive-preflight">
    <div className="hive-landscape relative aspect-video min-h-56 w-full overflow-hidden rounded-2xl bg-[var(--call-surface)]">
      <video ref={video} muted autoPlay playsInline className={`absolute inset-0 h-full w-full -scale-x-100 object-cover ${camera ? '' : 'hidden'}`} />
      {!camera && <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
        <span className="overflow-hidden rounded-3xl shadow-lg ring-4 ring-white/20"><Avatar name={user?.username || 'You'} src={user?.avatar_url} size={84} /></span>
        <span className="flex items-center gap-1.5 rounded-full bg-black/40 px-3 py-1 text-xs text-white"><Icon name="video" size={14} />Camera is off</span>
      </div>}
      <span className="absolute bottom-3 left-3 max-w-[75%] truncate rounded-lg bg-black/50 px-2 py-1 text-xs text-white">{user?.username || 'You'}{muted && ' · Muted'}</span>
      <span aria-hidden className="absolute left-3 top-1/2 h-1/3 w-1.5 -translate-y-1/2 overflow-hidden rounded-full bg-white/20">
        <span className="block h-full origin-bottom rounded-full bg-emerald-400 transition-transform duration-100 motion-reduce:transition-none"
          style={{ transform: `scaleY(${muted ? 0 : Math.min(1, level / 50)})` }} />
      </span>
    </div>
    {note && <p role="status" className="mt-3 text-sm opacity-80">{note}</p>}
    <div className="hive-join-tools">
        <span className="relative flex">{control(!muted, 'mic', muted ? 'Unmute microphone' : 'Mute microphone', () => setMuted(value => !value))}</span>
        <span className="relative flex">{control(camera, 'video', camera ? 'Turn camera off' : 'Turn camera on', () => setCamera(value => !value))}</span>
      <span className="flex-1" />
      <UiButton type="button" className="btn-ghost px-4 py-2" onClick={() => finish(null)}>Cancel</UiButton>
      <UiButton type="button" className="flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 font-semibold text-emerald-950 hover:bg-emerald-400" onClick={() => finish({ muted, camera })}>
        <Icon name="headphones" size={16} />Join huddle</UiButton>
    </div>
  </Dialog>;
}
