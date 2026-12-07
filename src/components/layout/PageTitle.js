'use client';

import { usePathname } from 'next/navigation';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { usePermissions } from '@/components/providers/PermissionProvider';

function getLogoVersion(logoUrl) {
  let hash = 2166136261;
  for (let index = 0; index < logoUrl.length; index += 1) {
    hash ^= logoUrl.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Page Title Component
 * Displays current page title and updates HTML title tag
 */
export function PageTitle() {
  const pathname = usePathname();
  const router = useRouter();
  const { user } = usePermissions();
  const organization = user?.organization;
  const organizationBranding = organization?.branding;
  const organizationCode = organizationBranding?.organization_code || organization?.organization_code || organization?.code || organization?.slug;
  const organizationLogo = organizationBranding?.logo_url || '';
  const organizationLogoVersion = useMemo(() => getLogoVersion(organizationLogo), [organizationLogo]);
  const [refreshing, setRefreshing] = useState(false);

  // Map routes to readable titles
  const routeTitles = {
    '/app/dashboard': 'Dashboard',
    '/app/transactions': 'Ledger Transactions',
    '/app/assets-accounting': 'Accounting Assets',
    '/app/intellectual-property': 'Intellectual Property',
    '/app/infrastructure': 'Infrastructure',
    '/app/liabilities': 'Liabilities',
    '/app/deals': 'Deals',
    '/app/pipeline': 'Pipeline',
    '/app/prospecting': 'Prospecting Notebook',
    '/app/prospecting/dashboard': 'Today\'s Prospecting',
    '/app/staff': 'Staff',
    '/app/audit-logs': 'Audit Logs',
    '/app/settings': 'Settings',
  };

  const pageTitle = routeTitles[pathname] || 'Xhaira';
  let fullTitle;

  if (organizationCode) {
    if (pageTitle === 'Xhaira') {
      fullTitle = organizationCode;
    } else {
      fullTitle = `${pageTitle} | ${organizationCode}`;
    }
  } else if (pageTitle === 'Xhaira') {
    fullTitle = 'Xhaira - Organisation Operating System';
  } else {
    fullTitle = `${pageTitle} | Xhaira`;
  }

  // Update HTML title
  useEffect(() => {
    document.title = fullTitle;
    const manifest = document.querySelector('link[rel="manifest"]');
    if (manifest) {
      manifest.href = organizationCode
        ? `/api/organization/manifest?organization=${encodeURIComponent(organizationCode)}&logo=${organizationLogoVersion}`
        : '/manifest.json';
    }
    const appleTitle = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (appleTitle) appleTitle.content = organizationCode || 'Xhaira';
    const iconLinks = document.querySelectorAll('link[rel~="icon"]');
    const organizationIconUrl = organizationCode ? `/api/organization/icon?v=${organizationLogoVersion}` : '';
    iconLinks.forEach((icon) => { icon.href = organizationIconUrl || '/icons/icon-32x32.png'; });
    const appleIcons = document.querySelectorAll('link[rel="apple-touch-icon"]');
    appleIcons.forEach((icon) => {
      if (organizationIconUrl) icon.href = organizationIconUrl;
      else icon.href = '/apple-touch-icon.png';
    });
  }, [fullTitle, organizationLogo, organizationCode, organizationLogoVersion]);

  const refreshCurrentRoute = () => {
    setRefreshing(true);
    window.dispatchEvent(new CustomEvent('xhaira:refresh-apis', { detail: { pathname } }));
    router.refresh();
    window.setTimeout(() => setRefreshing(false), 700);
  };

  if (pathname === '/' || pathname === '/login' || pathname === '/register') {
    return null;
  }

  return (
    <div className="flex items-center justify-between border-b border-border bg-background px-6 py-3">
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{pageTitle}</p>
      <button
        type="button"
        onClick={refreshCurrentRoute}
        className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
        title="Refresh this route's data"
        aria-label="Refresh current route data"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
        Refresh
      </button>
    </div>
  );
}
