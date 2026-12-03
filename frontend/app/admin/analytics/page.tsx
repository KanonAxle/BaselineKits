'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  adminGetSiteAnalytics,
  getAdminToken,
  type SiteAnalyticsSummary,
} from '../../../lib/api';

const cardClass = 'rounded border border-stone-800 bg-stone-900/80 p-5';

function formatNumber(value: number) {
  return new Intl.NumberFormat('en-US').format(value || 0);
}

function formatMoney(cents: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format((cents || 0) / 100);
}

function Metric({ label, value }: { label: string; value: number | string }) {
  return (
    <div className={cardClass}>
      <p className="label-tactical text-stone-500">{label}</p>
      <p className="mt-3 text-3xl font-extrabold text-white">{typeof value === 'number' ? formatNumber(value) : value}</p>
    </div>
  );
}

function RankingList({ title, items }: {
  title: string;
  items: Array<{ name?: string; path?: string; views: number }>;
}) {
  return (
    <section className={cardClass}>
      <h2 className="mb-4 text-lg font-bold uppercase tracking-wide">{title}</h2>
      {items.length === 0 ? (
        <p className="text-sm text-stone-500">No views recorded in this period.</p>
      ) : (
        <ol className="space-y-3">
          {items.map((item, index) => (
            <li key={`${item.name || item.path}-${index}`} className="flex items-start justify-between gap-4 text-sm">
              <span className="min-w-0 break-all text-stone-300">{item.name || item.path}</span>
              <span className="shrink-0 font-semibold text-orange-400">{formatNumber(item.views)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default function AdminAnalyticsPage() {
  const router = useRouter();
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [data, setData] = useState<SiteAnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (period: 7 | 30 | 90) => {
    setLoading(true);
    setError('');
    try {
      setData(await adminGetSiteAnalytics(period));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load analytics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!getAdminToken()) { router.replace('/admin'); return; }
    void load(days);
  }, [router, days, load]);

  const totals = data?.totals;
  const maxDailyVisitors = Math.max(1, ...(data?.daily.map(item => item.visitors) || []));

  return (
    <main className="min-h-screen bg-stone-950 text-white">
      <nav className="flex items-center justify-between border-b border-stone-800 px-6 py-4">
        <Link href="/admin" className="text-sm font-bold uppercase">BaselineKits / Analytics</Link>
        <Link href="/admin" className="label-tactical text-stone-400 hover:text-white">← Dashboard</Link>
      </nav>
      <div className="mx-auto max-w-6xl space-y-8 px-6 py-12">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="label-tactical mb-2 tracking-[0.2em] text-orange-500">{'// Anonymous site analytics'}</p>
            <h1 className="text-3xl font-extrabold uppercase tracking-wide">Analytics</h1>
          </div>
          <label className="text-xs font-semibold uppercase tracking-wider text-stone-400">
            Date range
            <select
              value={days}
              onChange={event => setDays(Number(event.target.value) as 7 | 30 | 90)}
              className="ml-3 rounded border border-stone-700 bg-stone-900 px-3 py-2 text-white"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
          </label>
        </div>

        <p className="rounded border border-stone-800 bg-stone-900/50 p-4 text-sm leading-relaxed text-stone-400">
          Reports include only visitors who opted in. Page and shopping events are anonymous, are not connected to accounts, and are deleted after 90 days. We do not collect cart item contents, quiz answers, search text, or browsing histories for individual accounts.
        </p>

        {error && (
          <div role="alert" className="rounded border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">
            {error} <button type="button" onClick={() => void load(days)} className="ml-2 underline">Retry</button>
          </div>
        )}
        {loading && <p className="text-sm text-stone-500">Loading analytics…</p>}
        {!loading && !error && data && (
          <>
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Metric label="Unique visitors" value={totals?.unique_visitors || 0} />
              <Metric label="Sessions" value={totals?.sessions || 0} />
              <Metric label="Page views" value={totals?.page_views || 0} />
              <Metric label="Product views" value={totals?.product_views || 0} />
              <Metric label="Kit views" value={totals?.kit_views || 0} />
              <Metric label="Searches" value={totals?.searches || 0} />
              <Metric label="Quiz steps" value={totals?.quiz_steps || 0} />
              <Metric label="Cart views" value={totals?.cart_views || 0} />
              <Metric label="Cart removals" value={totals?.cart_removals || 0} />
              <Metric label="Paid orders" value={data.order_totals?.paid_orders || 0} />
              <Metric label="Paid revenue" value={formatMoney(data.order_totals?.paid_revenue_cents || 0)} />
            </section>

            <section className="grid gap-6 lg:grid-cols-2">
              <div className={cardClass}>
                <h2 className="mb-5 text-lg font-bold uppercase tracking-wide">Visitor trend</h2>
                {data.daily.length === 0 ? (
                  <p className="text-sm text-stone-500">No consented analytics events yet.</p>
                ) : (
                  <div className="flex h-48 items-end gap-1 overflow-x-auto border-b border-stone-800 pb-2" role="img" aria-label="Daily anonymous visitor counts">
                    {data.daily.map(day => (
                      <div key={day.date} className="flex h-full min-w-5 flex-1 flex-col items-center justify-end gap-1" title={`${day.date}: ${day.visitors} visitors, ${day.events} events`}>
                        <div
                          className="w-full rounded-t bg-orange-500/80"
                          style={{ height: `${Math.max(3, (day.visitors / maxDailyVisitors) * 100)}%` }}
                        />
                        <span className="sr-only">{day.date}: {day.visitors} visitors</span>
                      </div>
                    ))}
                  </div>
                )}
                <p className="mt-3 text-xs text-stone-500">Each bar is one day; hover or focus to view the date and counts.</p>
              </div>
              <div className={cardClass}>
                <h2 className="mb-5 text-lg font-bold uppercase tracking-wide">Shopping funnel</h2>
                {[
                  ['Quiz starts', totals?.quiz_starts || 0],
                  ['Quiz completions', totals?.quiz_completions || 0],
                  ['Cart additions', totals?.cart_adds || 0],
                  ['Checkout starts', totals?.checkout_starts || 0],
                  ['Purchases', totals?.purchases || 0],
                ].map(([label, count]) => (
                  <div key={label} className="flex items-center justify-between border-b border-stone-800 py-3 last:border-0">
                    <span className="text-sm text-stone-300">{label}</span>
                    <span className="font-bold text-orange-400">{formatNumber(Number(count))}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="grid gap-6 lg:grid-cols-3">
              <RankingList title="Top pages" items={data.top_pages} />
              <RankingList title="Top products" items={data.top_products} />
              <RankingList title="Top kits" items={data.top_kits} />
            </section>

            <div className="flex justify-end">
              <Link href="/admin/accounts" className="text-sm font-bold uppercase tracking-wider text-orange-400 hover:text-orange-300">
                Open customer account directory →
              </Link>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
