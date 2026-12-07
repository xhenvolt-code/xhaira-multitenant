import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-utils.js';
import { getPool } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

export async function GET(request) {
  try {
    const auth = await requireAuth(request);
    const organization = await runWithOrganizationContext(auth.organizationId, async () => {
      const result = await getPool().query(
        `SELECT o.slug AS organization_code, COALESCE(cb.logo_url, '') AS logo_url
           FROM public.organizations o
           LEFT JOIN public.company_branding cb
             ON cb.organization_id = o.id AND cb.is_active = true
          WHERE o.id = $1`,
        [auth.organizationId]
      );
      return result.rows[0] || null;
    });

    if (!organization) {
      return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    }

    const appName = organization.organization_code || 'XHAIRA';
    const startUrl = `/app/dashboard?source=pwa&organization=${encodeURIComponent(appName)}`;
    const logo = organization.logo_url;
    const iconUrl = '/api/organization/icon';
    const icons = logo
      ? [
          { src: iconUrl, sizes: '192x192', purpose: 'any' },
          { src: iconUrl, sizes: '512x512', purpose: 'any' },
        ]
      : [
          { src: '/icons/icon-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        ];

    return NextResponse.json({
      id: startUrl,
      name: appName,
      short_name: appName,
      description: `${appName} organization management app`,
      start_url: startUrl,
      scope: '/',
      display: 'standalone',
      background_color: '#0f172a',
      theme_color: '#0f172a',
      orientation: 'portrait-primary',
      categories: ['business', 'finance', 'productivity'],
      icons,
    }, {
      headers: {
        'Content-Type': 'application/manifest+json; charset=utf-8',
        'Cache-Control': 'no-store, max-age=0',
      },
    });
  } catch (error) {
    const status = error.status || (error.message === 'Unauthorized' ? 401 : 500);
    return NextResponse.json({ error: 'Unable to load organization app identity' }, { status });
  }
}
