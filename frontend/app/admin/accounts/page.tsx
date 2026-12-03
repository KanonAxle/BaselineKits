'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  adminGetSiteAccounts,
  getAdminToken,
  type SiteAccountSort,
  type SiteAccountsResponse,
} from '../../../lib/api';

const columns: Array<{ key: SiteAccountSort; label: string }> = [
  { key: 'name', label: 'Customer' },
  { key: 'email', label: 'Email' },
  { key: 'created_at', label: 'Account created' },
  { key: 'email_verified_at', label: 'Verified' },
  { key: 'marketing_email_opt_in', label: 'Marketing consent' },
  { key: 'orders_count', label: 'Orders' },
  { key: 'total_spend_cents', label: 'Lifetime spend' },
  { key: 'last_order_at', label: 'Last order' },
];

function formatDate(value: string | null) {
  return value
    ? new Date(value).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
    : '—';
}

function formatMoney(cents: number) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format((cents || 0) / 100);
}

export default function AdminAccountsPage() {
  const router = useRouter();
  const [data, setData] = useState<SiteAccountsResponse | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SiteAccountSort>('created_at');
  const [direction, setDirection] = useState<'asc' | 'desc'>('desc');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requestId = useRef(0);

  useEffect(() => {
    if (!getAdminToken()) { router.replace('/admin'); return; }
    const currentRequestId = ++requestId.current;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError('');
      adminGetSiteAccounts({ page, search, sort, direction })
        .then(result => {
          if (currentRequestId === requestId.current) setData(result);
        })
        .catch(err => {
          if (currentRequestId === requestId.current) {
            setError(err instanceof Error ? err.message : 'Failed to load customer accounts.');
          }
        })
        .finally(() => {
          if (currentRequestId === requestId.current) setLoading(false);
        });
    }, search ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [router, page, search, sort, direction]);

  function changeSort(nextSort: SiteAccountSort) {
    if (sort === nextSort) setDirection(current => current === 'asc' ? 'desc' : 'asc');
    else {
      setSort(nextSort);
      setDirection(nextSort === 'name' ? 'asc' : 'desc');
    }
    setPage(1);
  }

  const pageCount = Math.max(1, Math.ceil((data?.total || 0) / (data?.limit || 50)));

  return (
    <main className="min-h-screen bg-stone-950 text-white">
      <nav className="flex items-center justify-between border-b border-stone-800 px-6 py-4">
        <Link href="/admin" className="text-sm font-bold uppercase">BaselineKits / Accounts</Link>
        <Link href="/admin" className="label-tactical text-stone-400 hover:text-white">← Dashboard</Link>
      </nav>
      <div className="mx-auto max-w-7xl space-y-6 px-6 py-12">
        <div>
          <p className="label-tactical mb-2 tracking-[0.2em] text-orange-500">{'// Account and order directory'}</p>
          <h1 className="text-3xl font-extrabold uppercase tracking-wide">Customer Accounts</h1>
        </div>
        <p className="rounded border border-stone-800 bg-stone-900/50 p-4 text-sm leading-relaxed text-stone-400">
          Search and sort account details and order summaries. Customer browsing analytics remain anonymous and are not linked to this directory. Addresses, passwords, and cart contents are not shown here.
        </p>

        <div className="flex flex-wrap items-center justify-between gap-4">
          <label className="min-w-64 flex-1 text-xs font-semibold uppercase tracking-wider text-stone-400">
            Search name or email
            <input
              type="search"
              maxLength={80}
              value={search}
              onChange={event => { setSearch(event.target.value); setPage(1); }}
              placeholder="Search customer accounts…"
              className="mt-2 w-full rounded border border-stone-700 bg-stone-900 px-4 py-2.5 text-sm text-white placeholder-stone-600"
            />
          </label>
          <p className="text-sm text-stone-400">{data ? `${data.total.toLocaleString()} account${data.total === 1 ? '' : 's'}` : 'Loading…'}</p>
        </div>

        {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
        {loading && <p className="text-sm text-stone-500">Loading accounts…</p>}
        {!loading && !error && data && (
          <>
            <div className="overflow-x-auto rounded border border-stone-800">
              <table className="w-full min-w-[980px] text-left text-sm">
                <thead className="bg-stone-900 text-xs uppercase tracking-wider text-stone-400">
                  <tr>
                    {columns.map(column => (
                      <th key={column.key} scope="col" className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => changeSort(column.key)}
                          aria-label={`Sort by ${column.label}${sort === column.key ? `, currently ${direction}ending` : ''}`}
                          className="hover:text-orange-400"
                        >
                          {column.label}{sort === column.key ? (direction === 'asc' ? ' ↑' : ' ↓') : ''}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-800">
                  {data.items.map(account => (
                    <tr key={account.id} className="bg-stone-950/60 hover:bg-stone-900/60">
                      <td className="px-4 py-4 font-semibold text-white">{account.name || '—'}</td>
                      <td className="px-4 py-4 text-stone-300">{account.email}</td>
                      <td className="px-4 py-4 text-stone-300">{formatDate(account.created_at)}</td>
                      <td className="px-4 py-4">
                        <span className={account.email_verified_at ? 'text-green-400' : 'text-stone-500'}>
                          {account.email_verified_at ? 'Verified' : 'Unverified'}
                        </span>
                        {account.email_verified_at && <p className="mt-1 text-xs text-stone-500">{formatDate(account.email_verified_at)}</p>}
                      </td>
                      <td className="px-4 py-4">
                        <span className={account.marketing_email_opt_in ? 'text-green-400' : 'text-stone-500'}>
                          {account.marketing_email_opt_in ? 'Opted in' : 'Not opted in'}
                        </span>
                        {account.marketing_email_unsubscribed_at && <p className="mt-1 text-xs text-stone-500">Unsubscribed {formatDate(account.marketing_email_unsubscribed_at)}</p>}
                        {!account.marketing_email_unsubscribed_at && account.marketing_email_opt_in_at && <p className="mt-1 text-xs text-stone-500">Since {formatDate(account.marketing_email_opt_in_at)}</p>}
                      </td>
                      <td className="px-4 py-4 text-stone-300">{account.orders_count.toLocaleString()}</td>
                      <td className="px-4 py-4 text-stone-300">{formatMoney(account.total_spend_cents)}</td>
                      <td className="px-4 py-4 text-stone-300">{formatDate(account.last_order_at)}</td>
                    </tr>
                  ))}
                  {data.items.length === 0 && (
                    <tr><td colSpan={columns.length} className="px-4 py-12 text-center text-stone-500">No accounts match your search.</td></tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-stone-500">Page {page} of {pageCount} · 50 accounts per page</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(current => current - 1)}
                  className="rounded border border-stone-700 px-4 py-2 text-xs font-bold uppercase tracking-wider text-stone-300 hover:border-orange-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= pageCount}
                  onClick={() => setPage(current => current + 1)}
                  className="rounded border border-stone-700 px-4 py-2 text-xs font-bold uppercase tracking-wider text-stone-300 hover:border-orange-500 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </main>
  );
}
