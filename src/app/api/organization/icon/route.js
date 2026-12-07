import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth-utils.js';
import { getPool } from '@/lib/db.js';
import { runWithOrganizationContext } from '@/lib/organization-context.js';

export async function GET(request) {
  try {
    const auth = await requireAuth(request);
    const logoUrl = await runWithOrganizationContext(auth.organizationId, async () => {
      const result = await getPool().query(
        `SELECT logo_url FROM public.company_branding
          WHERE organization_id = $1 AND is_active = true
          LIMIT 1`,
        [auth.organizationId]
      );
      return result.rows[0]?.logo_url || '';
    });

    const dataImageMatch = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/]+=*)$/i.exec(logoUrl);
    if (dataImageMatch) {
      const contentType = `image/${dataImageMatch[1].toLowerCase()}`;
      const imageBytes = Buffer.from(dataImageMatch[2], 'base64');
      if (imageBytes.length > 1024 * 1024) {
        return NextResponse.json({ error: 'Organization icon is too large' }, { status: 413 });
      }
      return new NextResponse(imageBytes, {
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(imageBytes.length),
          'Cache-Control': 'no-store, max-age=0',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    if (/^https?:\/\//i.test(logoUrl)) {
      return NextResponse.redirect(logoUrl, {
        status: 302,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    }

    return NextResponse.redirect(new URL('/icons/icon-512x512.png', request.url), {
      status: 302,
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  } catch (error) {
    const status = error.status || (error.message === 'Unauthorized' ? 401 : 500);
    return NextResponse.json({ error: 'Unable to load organization icon' }, { status });
  }
}
