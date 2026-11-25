'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  adminCreateBanner, adminCreatePromotion, adminDeleteBanner, adminGetBanners,
  adminGetPromotions, adminSetPromotionActive, adminUpdateBanner, getAdminToken,
  type AdminPromotions, type StorefrontBanner,
} from '../../../lib/api';

const input = 'w-full rounded border border-stone-700 bg-stone-950 px-3 py-2 text-white';
const button = 'rounded border border-stone-700 px-3 py-2 text-xs font-bold uppercase tracking-wider hover:border-orange-500 disabled:opacity-40';

function BannerRow({ banner, busy, save, remove }: {
  banner: StorefrontBanner; busy: boolean;
  save: (banner: StorefrontBanner) => void; remove: (id: string) => void;
}) {
  const [message, setMessage] = useState(banner.message);
  const [active, setActive] = useState(banner.active);
  return <div className="flex flex-wrap gap-3 rounded border border-stone-800 p-4">
    <label className="flex-1 min-w-48 text-sm">Banner text
      <input className={`${input} mt-1`} maxLength={240} value={message} onChange={e => setMessage(e.target.value)} />
    </label>
    <label className="self-end py-2 text-sm"><input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} /> Visible</label>
    <button className={`${button} self-end`} disabled={busy || !message.trim()} onClick={() => save({ ...banner, message, active })}>Save</button>
    <button className={`${button} self-end text-red-400`} disabled={busy} onClick={() => { if (window.confirm('Delete this banner?')) remove(banner.id); }}>Delete</button>
  </div>;
}

export default function PromotionsPage() {
  const router = useRouter();
  const [banners, setBanners] = useState<StorefrontBanner[]>([]);
  const [promotions, setPromotions] = useState<AdminPromotions | null>(null);
  const [message, setMessage] = useState('');
  const [code, setCode] = useState('');
  const [type, setType] = useState<'shipping' | 'percent' | 'amount'>('percent');
  const [value, setValue] = useState('');
  const [limit, setLimit] = useState('');
  const [expires, setExpires] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const [nextBanners, nextPromotions] = await Promise.all([adminGetBanners(), adminGetPromotions()]);
    setBanners(nextBanners);
    setPromotions(nextPromotions);
  }, []);

  useEffect(() => {
    if (!getAdminToken()) { router.replace('/admin'); return; }
    load().catch(err => setError(err instanceof Error ? err.message : 'Unable to load promotions.'));
  }, [router, load]);

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await action();
      try { await load(); setNotice(success); }
      catch (err) { setError(`${success} The list could not be refreshed: ${err instanceof Error ? err.message : 'reload the page.'}`); }
    }
    catch (err) { setError(err instanceof Error ? err.message : 'Promotion request failed.'); }
    finally { setBusy(false); }
  }

  function createPromotion(event: React.FormEvent) {
    event.preventDefault();
    const amount = type === 'amount' ? Math.round(Number(value) * 100) : Number(value);
    if (type !== 'shipping' && (!Number.isFinite(amount) || amount < 1 ||
        (type === 'amount' && !/^\d+(?:\.\d{1,2})?$/.test(value)) ||
        (type === 'percent' && (!Number.isInteger(amount) || amount > 100)))) {
      setError('Enter a valid discount amount.'); return;
    }
    if (limit && (!/^\d+$/.test(limit) || Number(limit) < 1 || !Number.isSafeInteger(Number(limit)))) {
      setError('Enter a positive whole-number redemption limit.'); return;
    }
    if (expires && Number.isNaN(new Date(expires).getTime())) { setError('Enter a valid expiration date.'); return; }
    void run(async () => {
      await adminCreatePromotion({
        type, code, ...(type !== 'shipping' ? { value: amount } : {}),
        max_redemptions: limit ? Number(limit) : null,
        expires_at: expires ? new Date(expires).toISOString() : null,
      });
      setCode(''); setValue(''); setLimit(''); setExpires('');
    }, 'Promotion created.');
  }

  return <main className="min-h-screen bg-stone-950 text-white">
    <nav className="flex justify-between border-b border-stone-800 px-6 py-4">
      <Link href="/admin" className="text-sm font-bold uppercase">BaselineKits / Promotions</Link>
      <Link href="/admin" className="text-sm text-stone-400">← Dashboard</Link>
    </nav>
    <div className="mx-auto max-w-4xl space-y-10 px-6 py-12">
      <h1 className="text-3xl font-bold uppercase">Promotions &amp; Banners</h1>
      {error && <p role="alert" className="text-red-400">{error}</p>}
      {notice && <p role="status" className="text-green-400">{notice}</p>}
      <section className="space-y-4">
        <h2 className="text-xl font-bold">Storefront banners</h2>
        <p className="text-sm text-stone-400">Visible banners appear above navigation on public pages. Banner text does not create a discount.</p>
        {banners.map(b => <BannerRow key={b.id} banner={b} busy={busy}
          save={next => void run(() => adminUpdateBanner(next.id, next.message, next.active), 'Banner saved.')}
          remove={id => void run(() => adminDeleteBanner(id), 'Banner deleted.')} />)}
        <form className="flex flex-wrap gap-3" onSubmit={e => { e.preventDefault(); void run(async () => { await adminCreateBanner(message, false); setMessage(''); }, 'Draft banner created.'); }}>
          <label className="flex-1 min-w-48 text-sm">New banner text<input className={`${input} mt-1`} maxLength={240} required value={message} onChange={e => setMessage(e.target.value)} /></label>
          <button disabled={busy} className={`${button} self-end`}>Create hidden banner</button>
        </form>
      </section>
      <section className="space-y-4">
        <h2 className="text-xl font-bold">Create promotion</h2>
        <p className="text-sm text-stone-400">Customers enter free-shipping codes in the cart and other codes in Stripe Checkout. Only one promotion can be used per order. Product-restricted Stripe codes may not apply to this store&apos;s dynamically created checkout products.</p>
        <form onSubmit={createPromotion} className="grid gap-3 rounded border border-stone-800 p-4 sm:grid-cols-2">
          <label className="text-sm">Code<input required pattern="[A-Za-z0-9]{1,40}" className={`${input} mt-1`} value={code} onChange={e => setCode(e.target.value)} /></label>
          <label className="text-sm">Type<select className={`${input} mt-1`} value={type} onChange={e => setType(e.target.value as typeof type)}>
            <option value="percent">Percent off</option><option value="amount">Dollar amount off</option><option value="shipping">Free shipping</option>
          </select></label>
          {type !== 'shipping' && <label className="text-sm">{type === 'percent' ? 'Percent off (1–100)' : 'Amount off (USD)'}<input required inputMode="decimal" className={`${input} mt-1`} value={value} onChange={e => setValue(e.target.value)} /></label>}
          <label className="text-sm">Redemption limit (optional)<input inputMode="numeric" className={`${input} mt-1`} value={limit} onChange={e => setLimit(e.target.value)} /></label>
          <label className="text-sm">Expires (local time, optional)<input type="datetime-local" className={`${input} mt-1`} value={expires} onChange={e => setExpires(e.target.value)} /></label>
          <button disabled={busy} className={`${button} self-end`}>Create promotion</button>
        </form>
      </section>
      <section className="space-y-3">
        <h2 className="text-xl font-bold">Existing codes</h2>
        <p className="text-sm text-stone-400">Free-shipping limits include reserved checkouts until they expire or complete. Stripe codes use the connected Stripe account.</p>
        {!promotions && <p className="text-stone-400">Loading codes…</p>}
        {promotions?.shipping.map(p => <div key={p.id} className="flex flex-wrap justify-between gap-3 rounded border border-stone-800 p-4">
          <div><strong>{p.code}</strong> · Free shipping · {p.active ? 'Enabled' : 'Disabled'}
            <p className="text-sm text-stone-400">{p.redeemed_count} redeemed, {p.reserved_count} reserved{p.max_redemptions ? ` / ${p.max_redemptions} limit` : ''}{p.expires_at ? ` · expires ${new Date(p.expires_at).toLocaleString()}` : ''}</p>
          </div><button className={button} disabled={busy} onClick={() => void run(() => adminSetPromotionActive('shipping', p.id, !p.active), 'Promotion updated.')}>{p.active ? 'Disable' : 'Enable'}</button>
        </div>)}
        {promotions?.stripe.map(p => {
          const coupon = typeof p.promotion?.coupon === 'object' ? p.promotion.coupon : null;
          const discount = coupon?.percent_off != null ? `${coupon.percent_off}% off` : coupon?.amount_off != null ? `${(coupon.amount_off / 100).toFixed(2)} ${(coupon.currency || '').toUpperCase()} off` : 'Stripe coupon';
          return <div key={p.id} className="flex flex-wrap justify-between gap-3 rounded border border-stone-800 p-4">
            <div><strong>{p.code}</strong> · {discount} · {p.active ? 'Enabled' : 'Disabled'} · {p.livemode ? 'LIVE' : 'TEST'}
              <p className="text-sm text-stone-400">{p.times_redeemed} redeemed{p.max_redemptions ? ` / ${p.max_redemptions} limit` : ''}{p.expires_at ? ` · expires ${new Date(p.expires_at * 1000).toLocaleString()}` : ''}</p>
            </div><button className={button} disabled={busy} onClick={() => void run(() => adminSetPromotionActive('stripe', p.id, !p.active), 'Promotion updated.')}>{p.active ? 'Disable' : 'Enable'}</button>
          </div>;
        })}
      </section>
    </div>
  </main>;
}
