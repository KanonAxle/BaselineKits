const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'promotion-test-secret';
process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
process.env.STRIPE_WEBHOOK_SECRET = 'test-secret';
process.env.FRONTEND_URL = 'https://example.test';
process.env.STRIPE_TAX_ENABLED = 'false';

const order = {
  id: 'order-1', user_id: 'user-1', status: 'placed', total_cents: 1299,
  customizations: { terms_accepted: true, terms_accepted_at: 'now', terms_version: '1', shipping_cents: 299, order_confirmation_email_sent_at: 'now' },
};
const rows = {
  orders: [order],
  users: [{ id: 'user-1', email: 'buyer@example.test', email_verified_at: 'now' }],
  order_items: [{ order_id: order.id, quantity: 1, product_name: 'Item', unit_price_cents: 1000 }],
  free_shipping_reservations: [],
  free_shipping_codes: [],
  storefront_banners: [{ id: 'a', message: 'Hello', active: true }, { id: 'b', message: 'Hidden', active: false }],
};
let reservationAllowed = true;
let sessionParams;
let webhookEvent;
let createdPromotion;
const supabase = {
  async rpc(name, args) {
    assert.equal(name, 'reserve_free_shipping');
    if (!reservationAllowed || args.p_code.toUpperCase() !== 'SHIP') return { data: false, error: null };
    rows.free_shipping_reservations.push({ id: args.p_reservation_id, order_id: args.p_order_id, status: 'reserved' });
    return { data: true, error: null };
  },
  from(table) {
    let selected = rows[table];
    let update;
    const result = () => {
      if (update) selected.forEach(row => Object.assign(row, update));
      return { data: selected, error: null };
    };
    const builder = {
      select: () => builder, order: () => builder,
      eq: (key, value) => { selected = selected.filter(row => row[key] === value); return builder; },
      in: (key, values) => { selected = selected.filter(row => values.includes(row[key])); return builder; },
      update: value => { update = value; return builder; },
      insert: value => { const row = { id: 'new-code', ...value }; rows[table].push(row); selected = [row]; return builder; },
      single: async () => ({ data: result().data[0] || null, error: null }),
      maybeSingle: async () => ({ data: result().data[0] || null, error: null }),
      then: resolve => resolve(result()),
    };
    return builder;
  },
};
const supabasePath = require.resolve('../config/supabase');
require.cache[supabasePath] = { id: supabasePath, filename: supabasePath, loaded: true, exports: supabase };
const stripePath = require.resolve('stripe');
require.cache[stripePath] = {
  id: stripePath, filename: stripePath, loaded: true,
  exports: () => ({
    checkout: { sessions: { create: async params => { sessionParams = params; return { id: 'cs_test', url: 'https://checkout.test' }; } } },
    webhooks: { constructEvent: () => webhookEvent },
    coupons: { create: async params => ({ id: 'coupon-1', ...params }) },
    promotionCodes: {
      list: async () => ({ data: [] }),
      create: async params => { createdPromotion = params; return { id: 'promo-1', ...params }; },
      update: async (id, params) => ({ id, ...params }),
    },
  }),
};
const app = express();
app.use(express.json());
app.use('/api', require('../routes/checkout'));
app.use('/api', require('../routes/promotions'));
const userToken = jwt.sign({ userId: 'user-1' }, process.env.JWT_SECRET);
const adminToken = jwt.sign({ role: 'admin' }, process.env.JWT_SECRET);

test('checkout supports Stripe discounts or one reserved free-shipping code', async () => {
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const request = async (path, body, token = userToken) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const checkout = { order_id: order.id, success_url: 'https://example.test/success', cancel_url: 'https://example.test/cancel' };
  try {
    assert.equal((await request('/checkout', checkout)).status, 200);
    assert.equal(sessionParams.allow_promotion_codes, true);
    assert.equal(sessionParams.line_items[1].price_data.unit_amount, 299);

    assert.equal((await request('/checkout', { ...checkout, free_shipping_code: 'ship' })).status, 200);
    assert.equal(sessionParams.allow_promotion_codes, false);
    assert.equal(sessionParams.line_items.length, 1);
    const reservationId = sessionParams.metadata.free_shipping_reservation_id;
    assert.equal(rows.free_shipping_reservations[0].status, 'reserved');

    reservationAllowed = false;
    assert.equal((await request('/checkout', { ...checkout, free_shipping_code: 'ship' })).status, 400);
    reservationAllowed = true;

    webhookEvent = { type: 'checkout.session.expired', data: { object: { metadata: { free_shipping_reservation_id: reservationId } } } };
    assert.equal((await request('/webhooks/stripe', {})).status, 200);
    assert.equal(rows.free_shipping_reservations[0].status, 'released');

    assert.equal((await request('/checkout', { ...checkout, free_shipping_code: 'ship' })).status, 200);
    const paidReservation = sessionParams.metadata.free_shipping_reservation_id;
    process.env.STRIPE_TAX_ENABLED = 'true';
    assert.equal((await request('/checkout', { ...checkout, free_shipping_code: 'ship' })).status, 200);
    assert.equal(sessionParams.allow_promotion_codes, false);
    assert.equal(sessionParams.shipping_options[0].shipping_rate_data.fixed_amount.amount, 0);
    assert.equal(sessionParams.automatic_tax.enabled, true);
    process.env.STRIPE_TAX_ENABLED = 'false';
    webhookEvent = { type: 'checkout.session.completed', data: { object: {
      id: 'cs_test', metadata: { order_id: order.id, stripe_tax_enabled: 'false', free_shipping_reservation_id: paidReservation },
      amount_total: 1000, amount_subtotal: 1000, payment_status: 'paid', total_details: { amount_tax: 0, amount_discount: 0 },
    } } };
    assert.equal((await request('/webhooks/stripe', {})).status, 200);
    assert.equal(rows.free_shipping_reservations[1].status, 'redeemed');
    assert.equal(order.total_cents, 1000);
    assert.equal(order.customizations.stripe_shipping_cents, 0);

    webhookEvent = { type: 'checkout.session.completed', data: { object: {
      id: 'cs_free', metadata: { order_id: order.id, stripe_tax_enabled: 'false' },
      amount_total: 0, amount_subtotal: 1299, payment_status: 'no_payment_required', total_details: { amount_discount: 1299 },
    } } };
    assert.equal((await request('/webhooks/stripe', {})).status, 200);
    assert.equal(order.total_cents, 0);
    assert.equal(order.customizations.stripe_discount_cents, 1299);

    const publicBanners = await fetch(base + '/banners').then(r => r.json());
    assert.deepEqual(publicBanners.map(b => b.id), ['a']);
    assert.equal((await fetch(base + '/admin/banners')).status, 401);
    const adminBanners = await fetch(base + '/admin/banners', { headers: { Authorization: `Bearer ${adminToken}` } }).then(r => r.json());
    assert.deepEqual(adminBanners.map(b => b.id), ['a', 'b']);
    assert.equal((await request('/admin/promotions', { type: 'percent', code: 'SALE', value: 10 })).status, 403);
    assert.equal((await request('/admin/promotions', { type: 'percent', code: 'SALE', value: 101 }, adminToken)).status, 400);
    const percent = await request('/admin/promotions', { type: 'percent', code: 'sale', value: 10, max_redemptions: 5 }, adminToken);
    assert.equal(percent.status, 201);
    assert.equal(createdPromotion.code, 'SALE');
    assert.equal(createdPromotion.max_redemptions, 5);
    const shipping = await request('/admin/promotions', { type: 'shipping', code: 'ship', max_redemptions: 2 }, adminToken);
    assert.equal(shipping.status, 201);
    assert.equal(shipping.body.code, 'SHIP');
    assert.equal((await request('/admin/promotions', { type: 'shipping', code: 'ship' }, adminToken)).status, 409);
  } finally { server.close(); }
});
