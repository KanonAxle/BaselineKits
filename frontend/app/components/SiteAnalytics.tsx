'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Analytics } from '@vercel/analytics/next';
import { hasSiteAnalyticsConsent, saveSiteAnalyticsConsent, shouldTrackPage, trackSiteEvent } from '../../lib/siteAnalytics';

export default function SiteAnalytics() {
  const pathname = usePathname();
  const [consent, setConsent] = useState<boolean | null>(null);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const lastTrackedPath = useRef<string | null>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setConsent(hasSiteAnalyticsConsent()));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!consent || !pathname || lastTrackedPath.current === pathname) return;
    lastTrackedPath.current = pathname;

    if (shouldTrackPage(pathname)) {
      trackSiteEvent('page_view', { pagePath: pathname });
    }

    const match = pathname.match(/^\/(products|kits)\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i);
    if (match) {
      trackSiteEvent(match[1] === 'products' ? 'product_view' : 'kit_view', {
        pagePath: pathname,
        subjectType: match[1] === 'products' ? 'product' : 'kit',
        subjectId: match[2],
      });
    } else if (pathname === '/quiz') {
      trackSiteEvent('quiz_start');
    } else if (pathname === '/cart') {
      trackSiteEvent('cart_view');
    }
  }, [consent, pathname]);

  function chooseConsent(accepted: boolean) {
    if (!saveSiteAnalyticsConsent(accepted)) return;
    setConsent(accepted);
    setPreferencesOpen(false);
  }

  const showBanner = consent === null || preferencesOpen;
  const showVercelAnalytics = consent === true && Boolean(pathname) && shouldTrackPage(pathname);

  return (
    <>
      {showVercelAnalytics && <Analytics />}
      {showBanner ? (
        <aside
          aria-label="Analytics preference"
          className="fixed inset-x-4 bottom-4 z-[100] mx-auto max-w-3xl rounded border border-stone-700 bg-stone-950 p-5 text-white shadow-2xl"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-xl">
              <p className="text-sm font-bold uppercase tracking-wider">Your privacy choices</p>
              <p className="mt-2 text-xs leading-relaxed text-stone-300">
                Optional analytics help us understand visits and broad shopping trends. Browsing events are anonymous and are not linked to your account; we do not collect cart item details, quiz answers, or search text. You can change this choice any time. See our{' '}
                <a href="/privacy" className="text-orange-400 underline">Privacy Policy</a>.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <button
                type="button"
                onClick={() => chooseConsent(false)}
                className="rounded border border-stone-600 px-4 py-2 text-xs font-bold uppercase tracking-wider text-stone-200 hover:border-stone-400"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={() => chooseConsent(true)}
                className="rounded bg-orange-600 px-4 py-2 text-xs font-bold uppercase tracking-wider text-white hover:bg-orange-500"
              >
                Allow analytics
              </button>
            </div>
          </div>
        </aside>
      ) : (
        <button
          type="button"
          onClick={() => setPreferencesOpen(true)}
          className="fixed bottom-3 left-3 z-[90] rounded border border-stone-700 bg-stone-950/90 px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-stone-400 hover:border-orange-500 hover:text-orange-400"
        >
          Privacy choices
        </button>
      )}
    </>
  );
}
