import { cookies } from 'next/headers.js';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getPlatformSession, PLATFORM_COOKIE } from '@/lib/platform/auth.js';
import PlatformSignOut from '@/components/platform/PlatformSignOut.js';

export const dynamic = 'force-dynamic';

export default async function DeveloperControlLayout({ children }) {
  const cookieStore = await cookies();
  const session = await getPlatformSession(cookieStore.get(PLATFORM_COOKIE)?.value);
  if (!session) redirect('/app/platform/login');
  if (session.role !== 'super_admin') redirect('/app/platform/dashboard');

  return <div className="min-h-screen bg-slate-950 text-slate-100 lg:flex">
    <aside className="border-b border-slate-800 bg-slate-900 p-4 lg:min-h-screen lg:w-64 lg:border-b-0 lg:border-r">
      <Link href="/app/platform/dashboard" className="block border-b border-slate-800 pb-4"><span className="text-xs font-bold uppercase tracking-[0.2em] text-indigo-300">Developer company</span><span className="mt-1 block text-lg font-bold">Control center</span></Link>
      <nav className="py-3"><Link href="/control/database-console" className="block rounded-lg bg-indigo-500/15 px-3 py-2 text-sm font-medium text-indigo-200">Database SQL console</Link><Link href="/app/platform/dashboard" className="mt-1 block rounded-lg px-3 py-2 text-sm text-slate-300 hover:bg-slate-800">Platform overview</Link></nav>
      <div className="border-t border-slate-800 pt-4 text-xs text-slate-400 lg:mt-2"><div className="truncate font-medium text-slate-200">{session.name}</div><div className="truncate">{session.email}</div><div className="mt-1">Developer company superadmin</div><PlatformSignOut /></div>
    </aside>
    <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
  </div>;
}
