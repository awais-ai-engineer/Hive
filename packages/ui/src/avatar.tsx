'use client';

import { forwardRef, useState, type HTMLAttributes } from 'react';

const palette = ['var(--avatar-lilac)', 'var(--avatar-pink)', 'var(--avatar-sand)', 'var(--avatar-mint)', 'var(--avatar-blue)'];

/** A stable pastel for a name or space identifier. */
export function colourFor(seed: string) {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

export function initials(name: string) {
  const words = name.trim().split(/\s+/);
  return (words.length > 1 ? words.slice(0, 2).map(word => word[0]).join('') : name.trim().slice(0, 2)).toUpperCase() || '?';
}

/** Local illustrations are selected deterministically, without third-party requests. */
export function avatarFallback(seed: string, kind: 'person' | 'space' = 'person') {
  let hash = 2166136261;
  for (const char of seed.trim().toLowerCase()) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  const count = kind === 'space' ? 6 : 4;
  return `/avatars/${kind}-${(hash >>> 0) % count + 1}.svg`;
}

export type AvatarProps = HTMLAttributes<HTMLSpanElement> & {
  name: string;
  seed?: string;
  kind?: 'person' | 'space';
  src?: string | null;
  size?: number;
  online?: boolean;
  status?: 'active' | 'away' | 'offline';
  statusBorder?: string;
};

/** Rounded-square avatar; every size uses the same 27% corner radius. */
export const Avatar = forwardRef<HTMLSpanElement, AvatarProps>(function Avatar({ name, seed = name, kind = 'person', src, size = 32, online, status, statusBorder = 'var(--surface)', className = '', style, ...props }, ref) {
  const [failed, setFailed] = useState<string | null>(null);
  const presence = status ?? (online === undefined ? undefined : online ? 'active' : 'offline');
  const radius = size * 0.27;
  return <span ref={ref} role="img" aria-label={name} className={`relative inline-flex shrink-0 ${className}`} style={{ width: size, height: size, ...style }} {...props}>
    {src && failed !== src
      ? <img src={src} alt="" onError={() => setFailed(src)} style={{ width: size, height: size, borderRadius: radius, objectFit: 'cover' }} />
      : <img src={avatarFallback(seed, kind)} alt="" style={{ width: size, height: size, borderRadius: radius, objectFit: 'cover', background: colourFor(name) }} />}
    {presence && <><span aria-hidden style={{ position: 'absolute', bottom: -1, right: -1, width: size >= 44 ? 12 : Math.max(8, size * 0.28), height: size >= 44 ? 12 : Math.max(8, size * 0.28), borderRadius: '50%', border: `2px solid ${statusBorder}`, background: `var(--status-${presence})` }} /><span className="sr-only">{presence}</span></>}
  </span>;
});
