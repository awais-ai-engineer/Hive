import Link from 'next/link';
import { Icon } from '../components/ui/icons';

export default function NotFound() {
  return <main className="grid min-h-[65dvh] place-items-center px-4 py-12"><section className="card max-w-sm space-y-4 p-7 text-center">
    <span aria-hidden className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-brand-soft text-brand"><Icon name="compass" size={26} /></span>
    <h1 className="text-2xl font-bold">Page not found</h1>
    <p className="text-sm text-[var(--muted)]">This link may have changed or no longer exists. Return to your workspace or find a community.</p>
    <div className="flex flex-wrap justify-center gap-3"><Link className="auth-button !w-auto" href="/home">Go to Home</Link><Link className="btn-ghost" href="/spaces">Explore</Link></div>
  </section></main>;
}
