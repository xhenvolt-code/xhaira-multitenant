'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RefreshCcw, WifiOff } from 'lucide-react';

/**
 * Shown by the /app layout when the session could not be CHECKED (database or
 * network trouble). The user is NOT logged out: we retry automatically with
 * backoff, when the tab becomes visible again, and when the device reconnects.
 */
export function XhairaSessionUnavailable() {
  const router = useRouter();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const delay = Math.min(30_000, 2_000 * 2 ** attempt);
    const timer = setTimeout(() => {
      setAttempt((a) => a + 1);
      router.refresh();
    }, delay);
    const retryNow = () => {
      if (document.visibilityState === 'visible') router.refresh();
    };
    window.addEventListener('online', retryNow);
    document.addEventListener('visibilitychange', retryNow);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('online', retryNow);
      document.removeEventListener('visibilitychange', retryNow);
    };
  }, [attempt, router]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="max-w-md w-full text-center">
        <div className="inline-flex items-center justify-center w-16 h-16 bg-amber-100 rounded-full mb-6">
          <WifiOff className="w-8 h-8 text-amber-600" />
        </div>
        <h1 className="text-2xl font-bold text-foreground mb-3">Can&apos;t reach Xhaira right now</h1>
        <p className="text-muted-foreground mb-6 leading-relaxed">
          You are still signed in. We&apos;ll keep retrying automatically.
        </p>
        <button
          type="button"
          onClick={() => router.refresh()}
          className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        >
          <RefreshCcw className="w-4 h-4" /> Retry now
        </button>
      </div>
    </div>
  );
}
