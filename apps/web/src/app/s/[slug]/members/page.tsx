'use client';

import { Button as UiButton, EmptyState, LoadingState, Select as UiSelect, Tooltip as UiTooltip, confirmAction } from '@hive/ui';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Avatar } from '../../../../components/ui/avatar';
import { Icon } from '../../../../components/ui/icons';
import { ViewError } from '../../../../components/ui/secondary-view';
import { StatusMark } from '../../../../components/ui/status-mark';
import { useAuth } from '../../../../lib/auth';
import { apiData, requestError, type Member, type Space } from '../../../../lib/spaces';

const roles = ['owner', 'admin', 'moderator', 'member', 'guest'] as const;
const rank: Record<string, number> = { owner: 5, admin: 4, moderator: 3, member: 2, guest: 1 };

export default function MembersPage() {
  const { slug } = useParams<{ slug: string }>();
  const router = useRouter();
  const { user, loading } = useAuth();
  const [space, setSpace] = useState<Space | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [fetching, setFetching] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const generation = useRef(0);
  const base = `/api/spaces/${encodeURIComponent(slug)}`;
  const load = useCallback(async () => {
    const version = ++generation.current;
    setFetching(true); setLoadError('');
    try {
      const [data, page] = await Promise.all([
        apiData<Space>(base), apiData<{ items: Member[]; next_cursor: string | null }>(`${base}/members`),
      ]);
      if (version === generation.current) { setSpace(data); setMembers(page.items); setCursor(page.next_cursor); }
    } catch (cause) { if (version === generation.current) setLoadError(requestError(cause)); }
    finally { if (version === generation.current) setFetching(false); }
  }, [base]);
  useEffect(() => {
    setSpace(null); setMembers([]); setCursor(null); setError(''); setBusy(null);
    if (!loading) void load();
    return () => { generation.current++; };
  }, [loading, user?.id, load]);

  async function message(member: Member) {
    if (busy) return;
    setBusy(member.user.id); setError('');
    try {
      const conversation = await apiData<{ id: string }>('/api/dms', { method: 'POST', body: JSON.stringify({ usernames: [member.user.username] }) });
      router.push(`/home?c=${encodeURIComponent(conversation.id)}`);
    } catch (cause) { setError(requestError(cause)); }
    finally { setBusy(null); }
  }
  async function updateRole(member: Member, role: string) {
    if (busy || role === member.role) return;
    if (!await confirmAction(`Change ${member.user.username}’s role to ${role}?`)) return;
    setBusy(member.user.id); setError('');
    try {
      await apiData(`${base}/members/${encodeURIComponent(member.user.id)}`, { method: 'PATCH', body: JSON.stringify({ role }) });
      await load();
    } catch (cause) { setError(requestError(cause)); }
    finally { setBusy(null); }
  }
  async function remove(member: Member) {
    if (busy || !await confirmAction(`Remove ${member.user.username} from ${space?.name ?? 'this space'}?`)) return;
    setBusy(member.user.id); setError('');
    try {
      await apiData(`${base}/members/${encodeURIComponent(member.user.id)}`, { method: 'DELETE' });
      setMembers(current => current.filter(item => item.user.id !== member.user.id));
      setSpace(current => current ? { ...current, member_count: Math.max(0, current.member_count - 1) } : current);
    } catch (cause) { setError(requestError(cause)); }
    finally { setBusy(null); }
  }
  async function more() {
    if (!cursor || busy || fetching) return;
    const version = generation.current; setBusy('more'); setError('');
    try {
      const page = await apiData<{ items: Member[]; next_cursor: string | null }>(`${base}/members?cursor=${encodeURIComponent(cursor)}`);
      if (version === generation.current) {
        setMembers(current => [...new Map([...current, ...page.items].map(item => [item.user.id, item])).values()]); setCursor(page.next_cursor);
      }
    } catch (cause) { if (version === generation.current) setError(requestError(cause)); }
    finally { if (version === generation.current) setBusy(null); }
  }

  const rankYou = space?.my_role ? rank[space.my_role] : 0;
  return <main className="mx-auto max-w-4xl px-4 py-8">
    <nav aria-label="Breadcrumb" className="mb-5 flex items-center gap-2 text-sm text-[var(--muted)]"><Link href={`/home?s=${encodeURIComponent(slug)}`} className="inline-flex items-center gap-2 text-brand hover:underline"><Icon name="back" size={16} />{space?.name ?? 'Space'}</Link><span aria-hidden> / </span><span>Members</span></nav>
    <header className="mb-6 flex flex-wrap items-center gap-3 border-b border-[var(--border)] pb-5"><span aria-hidden className="grid h-12 w-12 place-items-center rounded-xl border border-[var(--border)] bg-[var(--surface-2)] text-brand"><Icon name="users" size={24} /></span><div><h1 className="text-2xl font-bold tracking-tight">Members</h1><p className="mt-1 text-sm text-[var(--muted)]">{space ? `${space.member_count} ${space.member_count === 1 ? 'member' : 'members'} in ${space.name}` : 'See the people who make up this space.'}</p></div></header>
    {loadError && <ViewError title="Couldn’t load members" detail={loadError} retry={() => void load()} />}
    {error && <ViewError title="Couldn’t complete that action" detail={error} />}
    {fetching && <LoadingState label="Loading members" />}
    {!fetching && !loadError && !members.length && <EmptyState icon={<Icon name="users" size={24} />} title="No members to show" description="People will appear here when they join this space." />}
    {members.length > 0 && <ul className="card divide-y divide-[var(--border)] overflow-hidden">
      {members.map(member => {
        const mayChangeRole = rankYou >= rank.admin && rank[member.role ?? 'guest'] < rankYou && member.user.id !== user?.id;
        const mayKick = rankYou >= rank.moderator && rank[member.role ?? 'guest'] < rankYou && member.user.id !== user?.id;
        const choices = roles.filter(role => rank[role] < rankYou);
        return <li key={member.user.id} className="flex flex-wrap items-center justify-between gap-3 p-4 hover:bg-[var(--surface-2)]">
          <div className="flex min-w-0 flex-1 items-center gap-3"><Avatar name={member.user.username} src={member.user.avatar_url} online={member.online} size={42} /><div className="min-w-0"><Link href={`/u/${encodeURIComponent(member.user.username)}`} className="font-semibold break-all hover:text-brand hover:underline">{member.user.username}</Link> <StatusMark person={member.user} />{member.top_player && <UiTooltip content="Top 3 players last week"><span className="ml-1 rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand">Top player</span></UiTooltip>}<p className="mt-1 text-xs text-[var(--muted)] capitalize">{member.role ?? 'Member'} · {member.online ? 'Online' : 'Offline'}</p></div></div>
          {(mayChangeRole || mayKick || (user && space?.my_role && member.user.id !== user.id)) && <div className="flex max-w-full flex-wrap items-center gap-2">
            {user && space?.my_role && member.user.id !== user.id && <UiButton type="button" disabled={!!busy} onClick={() => void message(member)} className="btn-ghost text-sm"><Icon name="message" size={15} />Message</UiButton>}
            {mayChangeRole && <UiSelect aria-label={`Role for ${member.user.username}`} value={member.role ?? 'guest'} disabled={!!busy} onChange={event => void updateRole(member, event.target.value)} className="rounded-lg border border-[var(--border)] bg-surface px-2 py-1 text-sm">{choices.map(role => <option key={role} value={role}>{role}</option>)}</UiSelect>}
            {mayKick && <UiButton type="button" disabled={!!busy} onClick={() => void remove(member)} className="btn-ghost text-sm text-rose-500">Remove</UiButton>}
          </div>}
        </li>;
      })}
    </ul>}
    {cursor && <UiButton type="button" disabled={!!busy || fetching} onClick={() => void more()} className="auth-button mt-5">{busy === 'more' ? 'Loading…' : 'Load more'}</UiButton>}
  </main>;
}
