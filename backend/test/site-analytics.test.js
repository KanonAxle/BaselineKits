const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

const previousJwtSecret = process.env.JWT_SECRET;
const previousCronSecret = process.env.CRON_SECRET;
process.env.JWT_SECRET = 'test-site-analytics-secret';
process.env.CRON_SECRET = 'test-analytics-cron-secret';

const rpcCalls = [];
let deletedBefore;
const supabaseStub = {
  rpc(name, args) {
    rpcCalls.push({ name, args });
    if (name === 'record_site_analytics_event') return Promise.resolve({ data: true, error: null });
    if (name === 'admin_list_accounts') {
      return Promise.resolve({ data: { total: 0, items: [] }, error: null });
    }
    return Promise.resolve({ data: { totals: {}, daily: [], top_pages: [], top_products: [], top_kits: [] }, error: null });
  },
  from(table) {
    assert.equal(table, 'site_analytics_events');
    return {
      delete(options) {
        assert.deepEqual(options, { count: 'exact' });
        return this;
      },
      lt(column, cutoff) {
        assert.equal(column, 'occurred_at');
        deletedBefore = cutoff;
        return Promise.resolve({ count: 4, error: null });
      },
    };
  },
};

const supabasePath = require.resolve('../config/supabase');
const supabaseModule = require(supabasePath);
require.cache[supabasePath].exports = supabaseStub;
const siteAnalyticsRouter = require('../routes/siteAnalytics');
require.cache[supabasePath].exports = supabaseModule;

async function withServer(run) {
  const app = express();
  app.use(express.json());
  app.use('/api', siteAnalyticsRouter);
  const server = app.listen(0);
  try {
    await new Promise(resolve => server.once('listening', resolve));
    await run(`http://127.0.0.1:${server.address().port}/api`);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
}

const eventIds = {
  event_id: 'a0b1c2d3-e4f5-4678-9123-456789abcdef',
  visitor_id: 'b0b1c2d3-e4f5-4678-9123-456789abcdef',
  session_id: 'c0b1c2d3-e4f5-4678-9123-456789abcdef',
};

test('anonymous event endpoint stores only the strict allowlist', async () => {
  rpcCalls.length = 0;
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...eventIds, event_name: 'page_view', page_path: '/products' }),
    });
    assert.equal(response.status, 202);
    assert.deepEqual(rpcCalls.at(-1), {
      name: 'record_site_analytics_event',
      args: {
        p_event_id: eventIds.event_id,
        p_visitor_id: eventIds.visitor_id,
        p_session_id: eventIds.session_id,
        p_event_name: 'page_view',
        p_page_path: '/products',
        p_subject_type: null,
        p_subject_id: null,
        p_quiz_step: null,
      },
    });
  });
});

test('analytics rejects private paths and personal or unapproved fields', async () => {
  await withServer(async baseUrl => {
    const privatePathResponse = await fetch(`${baseUrl}/analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...eventIds, event_name: 'page_view', page_path: '/account' }),
    });
    assert.equal(privatePathResponse.status, 400);

    const personalFieldResponse = await fetch(`${baseUrl}/analytics/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...eventIds, event_name: 'page_view', page_path: '/', email: 'customer@example.com' }),
    });
    assert.equal(personalFieldResponse.status, 400);
  });
});

test('admin account directory is protected and receives validated paging and sort values', async () => {
  rpcCalls.length = 0;
  await withServer(async baseUrl => {
    const unauthorized = await fetch(`${baseUrl}/admin/accounts`);
    assert.equal(unauthorized.status, 401);

    const token = jwt.sign({ role: 'admin' }, process.env.JWT_SECRET);
    const response = await fetch(`${baseUrl}/admin/accounts?page=2&search=Jane%25&sort=orders_count&direction=asc`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(rpcCalls.at(-1), {
      name: 'admin_list_accounts',
      args: {
        p_search: 'Jane',
        p_sort_by: 'orders_count',
        p_sort_direction: 'asc',
        p_limit: 50,
        p_offset: 50,
      },
    });
  });
});

test('retention cleanup requires the cron secret and deletes data older than 90 days', async () => {
  deletedBefore = null;
  await withServer(async baseUrl => {
    const unauthorized = await fetch(`${baseUrl}/cron/analytics-retention`);
    assert.equal(unauthorized.status, 401);

    const response = await fetch(`${baseUrl}/cron/analytics-retention`, {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { deleted: 4, retained_days: 90 });
    assert.ok(Date.parse(deletedBefore) < Date.now() - 89 * 24 * 60 * 60 * 1000);
    assert.ok(Date.parse(deletedBefore) > Date.now() - 91 * 24 * 60 * 60 * 1000);
  });

  if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = previousJwtSecret;
  if (previousCronSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = previousCronSecret;
});
