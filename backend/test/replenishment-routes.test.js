const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { createHash } = require('crypto');

const previousJwtSecret = process.env.JWT_SECRET;
process.env.JWT_SECRET = 'test-replenishment-secret';

const products = [
  {
    id: 'public-product',
    name: 'Meal Pack',
    price_cents: 1000,
    image_url: null,
    is_visible: true,
    in_stock: 1,
    sizes: [{ label: 'L', price_cents: 1200, in_stock: true, colors: [{ name: 'Blue', price_cents: 1300, in_stock: true }] }],
    colors: [],
    variant_groups: [],
  },
  { id: 'hidden-product', name: 'Hidden', is_visible: false, in_stock: 1 },
  { id: 'out-of-stock', name: 'Unavailable', is_visible: true, in_stock: 0 },
];
let requestedUnsubscribeHash;
let updatedPreferences;

const supabaseStub = {
  from(table) {
    if (table === 'products') {
      const query = {
        select() { return this; },
        in(_column, ids) {
          return Promise.resolve({ data: products.filter(product => ids.includes(product.id)), error: null });
        },
      };
      return query;
    }
    if (table === 'marketing_email_unsubscribe_tokens') {
      const query = {
        select() { return this; },
        eq(_column, value) { requestedUnsubscribeHash = value; return this; },
        gt() { return this; },
        maybeSingle() {
          return Promise.resolve({
            data: requestedUnsubscribeHash ? { user_id: 'customer-1' } : null,
            error: null,
          });
        },
      };
      return query;
    }
    if (table === 'users') {
      const query = {
        update(values) { updatedPreferences = values; return this; },
        eq(_column, value) { this.userId = value; return this; },
        select() { return this; },
        maybeSingle() {
          return Promise.resolve({ data: { id: this.userId }, error: null });
        },
      };
      return query;
    }
    throw new Error(`Unexpected table: ${table}`);
  },
};

const supabasePath = require.resolve('../config/supabase');
const supabaseModule = require(supabasePath);
require.cache[supabasePath].exports = supabaseStub;
const replenishmentRouter = require('../routes/replenishment');
require.cache[supabasePath].exports = supabaseModule;

test('signed reminder cart links revalidate live visibility, stock, and option pricing', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', replenishmentRouter);
  const server = app.listen(0);
  const nativeFetch = global.fetch;

  try {
    await new Promise(resolve => server.once('listening', resolve));
    const token = jwt.sign({
      purpose: 'replenishment_cart',
      items: [
        { product_id: 'public-product', quantity: 2, selected_size: 'L', selected_color: 'Blue', selected_variants: [] },
        { product_id: 'hidden-product', quantity: 1 },
        { product_id: 'out-of-stock', quantity: 1 },
      ],
    }, process.env.JWT_SECRET, { expiresIn: '1h' });
    const response = await nativeFetch(`http://127.0.0.1:${server.address().port}/api/orders/replenishment-items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).items, [{
      id: 'public-product',
      type: 'product',
      name: 'Meal Pack',
      price_cents: 1300,
      quantity: 2,
      image_url: null,
      selectedSize: 'L',
      selectedColor: 'Blue',
      selectedVariants: [],
    }]);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    global.fetch = nativeFetch;
  }
});

test('unsubscribe tokens are opaque, hashed before lookup, and clear the consent preference', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api', replenishmentRouter);
  const server = app.listen(0);
  const nativeFetch = global.fetch;
  const token = 'a'.repeat(64);
  requestedUnsubscribeHash = null;
  updatedPreferences = null;

  try {
    await new Promise(resolve => server.once('listening', resolve));
    const response = await nativeFetch(`http://127.0.0.1:${server.address().port}/api/email-preferences/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    assert.equal(response.status, 200);
    assert.equal(requestedUnsubscribeHash, createHash('sha256').update(token).digest('hex'));
    assert.equal(updatedPreferences.marketing_email_opt_in, false);
    assert.ok(Number.isFinite(Date.parse(updatedPreferences.marketing_email_unsubscribed_at)));
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    global.fetch = nativeFetch;
    if (previousJwtSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousJwtSecret;
  }
});
