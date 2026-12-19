import { NextResponse } from 'next/server';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { verifyAuth } from '@/lib/auth-utils.js';
import { getPool } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

// Browsers fetch <link rel="manifest"> WITHOUT cookies (Next only adds
// crossOrigin="use-credentials" on Vercel preview deployments), so in
// production this route never saw the session and answered 401 on every /app
// page load: the flood of "[Auth] No session cookie found" lines, and a broken
// install prompt. Without a session we now serve the standard Xhaira manifest.
const GENERIC_HEADERS = {
  'Content-Type': 'application/manifest+json; charset=utf-8',
  'Cache-Control': 'no-store, max-age=0', // same URL serves per-organization content
};

async function genericManifest() {
  const file = await readFile(path.join(process.cwd(), 'public', 'manifest.json'), 'utf8');
  return new NextResponse(file, { status: 200, headers: GENERIC_HEADERS });
}

export async function GET(request) {
  let auth;
  try {
    auth = await verifyAuth(request);
  } catch {
    auth = null; // session check unavailable: the generic manifest is fine
  }
  if (!auth) return genericManifest();

  try {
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
  } catch {
    // Organization branding unavailable: the standard Xhaira manifest still works.
    return genericManifest();
  }
}
