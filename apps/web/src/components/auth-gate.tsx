'use client';

import { usePathname, useRouter } from 'next/navigation';
import { LoadingState } from '@hive/ui';
import { useEffect } from 'react';
import { useAuth } from '../lib/auth';
import { safeReturnPath } from '../lib/return-path';

const PUBLIC = ['/', '/login', '/signup', '/guide', '/status', '/policies', '/invite'];
const isPublic = (path: string) => PUBLIC.some(item => path === item || (item !== '/' && path.startsWith(`${item}/`)));

/** Everything except the sign-in pages needs an account; signed-in people skip the sign-in pages. */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const path = usePathname() ?? '/';
  const open = isPublic(path) || (process.env.NODE_ENV === 'development' && path === '/components');
  const entry = path === '/' || path === '/login' || path === '/signup';
  useEffect(() => {
    if (loading) return;
    if (!user && !open) router.replace(`/login?next=${encodeURIComponent(path + window.location.search + window.location.hash)}`);
    else if (user && entry) router.replace(safeReturnPath(new URLSearchParams(window.location.search).get('next')));
  }, [loading, user, open, entry, path, router]);
  if (!open && (loading || !user)) return <main className={`grid place-items-center px-5 ${path.startsWith('/home') ? 'h-dvh' : 'min-h-[65dvh]'}`} aria-busy={loading}><LoadingState label={loading ? 'Connecting to Hive' : 'Opening sign-in'} detail={loading ? 'Checking your session. This can take a moment.' : 'Sign in to return to your workspace.'} /></main>;
  return <>{children}</>;
}
