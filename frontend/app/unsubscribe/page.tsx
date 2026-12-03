'use client';

import { useState } from 'react';
import Navbar from '../components/Navbar';
import SiteFooter from '../components/SiteFooter';
import { unsubscribeFromMarketingEmails } from '../../lib/api';

export default function UnsubscribePage() {
  const [status, setStatus] = useState<'ready' | 'submitting' | 'success' | 'error'>('ready');
  const [message, setMessage] = useState('');

  async function handleUnsubscribe() {
    const token = new URLSearchParams(window.location.search).get('token') || '';
    if (!token) {
      setStatus('error');
      setMessage('This unsubscribe link is missing its confirmation token.');
      return;
    }
    setStatus('submitting');
    try {
      const response = await unsubscribeFromMarketingEmails(token);
      setStatus('success');
      setMessage(response.message);
    } catch (error) {
      setStatus('error');
      setMessage(error instanceof Error ? error.message : 'We could not update your email preferences.');
    }
  }

  return (
    <main className="min-h-screen bg-stone-950 text-white flex flex-col">
      <Navbar />
      <section className="max-w-xl mx-auto w-full px-6 py-24 flex-1">
        <h1 className="text-3xl font-extrabold uppercase tracking-wide">Email Preferences</h1>
        <p className="mt-4 text-stone-300">Confirm below to stop preparedness reminders and other optional marketing emails. Transactional order and account emails may still be sent.</p>
        {message && (
          <p role="status" className={`mt-6 text-sm ${status === 'error' ? 'text-red-400' : 'text-green-400'}`}>
            {message}
          </p>
        )}
        {status !== 'success' && (
          <button
            type="button"
            onClick={handleUnsubscribe}
            disabled={status === 'submitting'}
            className="mt-8 rounded bg-orange-600 px-6 py-3 text-sm font-bold uppercase tracking-widest text-white transition-colors hover:bg-orange-500 disabled:opacity-50"
          >
            {status === 'submitting' ? 'Updating…' : 'Unsubscribe'}
          </button>
        )}
      </section>
      <SiteFooter />
    </main>
  );
}
