'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Analytics } from '@vercel/analytics/next';
import { getSiteCookieChoice, saveSiteCookieChoice, shouldTrackPage, trackSiteEvent, type SiteCookieChoice } from '../../lib/siteAnalytics';

export default function SiteAnalytics() {
  const pathname = usePathname();
  const [choice, setChoice] = useState<SiteCookieChoice | null>(null);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const lastTrackedPath = useRef<string | null>(null);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setChoice(getSiteCookieChoice()));
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!pathname || lastTrackedPath.current === pathname) return;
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
  }, [pathname]);

  function chooseCookiePreference(nextChoice: SiteCookieChoice) {
    if (!saveSiteCookieChoice(nextChoice)) return;
    setChoice(nextChoice);
    setPreferencesOpen(false);
  }

  const showBanner = choice === null || preferencesOpen;
  const showVercelAnalytics = Boolean(pathname) && shouldTrackPage(pathname);

  return (
    <>
      {showVercelAnalytics && <Analytics />}
      {showBanner ? (
        <aside
          aria-label="Cookie preferences"
          className="fixed inset-x-4 bottom-4 z-[100] mx-auto max-w-3xl rounded border border-stone-700 bg-stone-950 p-5 text-white shadow-2xl"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="max-w-xl">
              <p className="text-sm font-bold uppercase tracking-wider">Cookie preferences</p>
              <p className="mt-2 text-xs leading-relaxed text-stone-300">
                Necessary storage supports features like your cart and account. Our anonymous site analytics run as part of normal site operations whether or not you allow optional cookies. Analytics are not linked to your account, and do not include cart item details, quiz answers, or search text. Choose whether to allow optional cookies; you can change this choice any time. See our{' '}
                <a href="/privacy" className="text-orange-400 underline">Privacy Policy</a>.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              <button
                type="button"
                onClick={() => chooseCookiePreference('necessary')}
                className="rounded border border-stone-600 px-4 py-2 text-xs font-bold uppercase tracking-wider text-stone-200 hover:border-stone-400"
              >
                Reject all but necessary
              </button>
              <button
                type="button"
                onClick={() => chooseCookiePreference('all')}
                className="rounded bg-orange-600 px-4 py-2 text-xs font-bold uppercase tracking-wider text-white hover:bg-orange-500"
              >
                Allow all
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
          Cookie settings
        </button>
      )}
    </>
  );
}
