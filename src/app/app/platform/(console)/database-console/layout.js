import { cookies } from 'next/headers.js';
import { redirect } from 'next/navigation';
import { getPlatformSession, PLATFORM_COOKIE } from '@/lib/platform/auth.js';

export const dynamic = 'force-dynamic';

export default async function DatabaseConsoleLayout({ children }) {
  const cookieStore = await cookies();
  const session = await getPlatformSession(cookieStore.get(PLATFORM_COOKIE)?.value);
  if (!session) redirect('/app/platform/login');
  if (session.role !== 'super_admin') redirect('/app/platform/dashboard');

  return children;
}
