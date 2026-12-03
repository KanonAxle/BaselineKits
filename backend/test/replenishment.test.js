const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getQuarterStart,
  getPreviousQuarterStart,
  getNextAvailableSize,
  collectReplenishmentCandidates,
} = require('../utils/replenishment');

test('quarter boundaries use UTC calendar quarters', () => {
  const date = new Date('2026-04-15T20:00:00Z');
  assert.equal(getQuarterStart(date).toISOString(), '2026-04-01T00:00:00.000Z');
  assert.equal(getPreviousQuarterStart(date).toISOString(), '2026-01-01T00:00:00.000Z');
});

test('next configured size skips sizes that are out of stock', () => {
  assert.deepEqual(getNextAvailableSize([
    { label: '4T', in_stock: true },
    { label: '5T', in_stock: false },
    { label: '6', in_stock: true },
  ], '4T'), { label: '6', in_stock: true });
  assert.equal(getNextAvailableSize(['S', 'M'], 'XL'), null);
});

test('replenishment candidates honor visibility, latest purchase, interval, and child size', () => {
  const now = new Date('2026-04-10T00:00:00Z');
  const products = {
    food: {
      id: 'food', name: 'Meal Pack', category: 'food', is_visible: true,
      replenishment_interval_days: 90,
    },
    clothes: {
      id: 'clothes', name: 'Kids Jacket', category: 'clothing', is_visible: true,
      sizes: [{ label: '4T' }, { label: '5T', in_stock: false }, { label: '6' }],
    },
    hidden: {
      id: 'hidden', name: 'Private Item', category: 'food', is_visible: false,
      replenishment_interval_days: 1,
    },
    supply: {
      id: 'supply', name: 'Ration Pack', category: 'food', is_visible: true,
      replenishment_interval_days: 90,
    },
  };
  const orders = [
    {
      id: 'old-order',
      created_at: '2025-12-01T00:00:00Z',
      order_items: [
        { quantity: 2, products: products.food },
        { quantity: 1, products: products.hidden },
        {
          quantity: 1,
          products: products.clothes,
          selected_options: { size: '4T', person: 'Child 1', clothing_choice: 'female' },
        },
        { quantity: 3, products: products.supply },
        { quantity: 2, products: products.supply },
      ],
    },
    {
      id: 'recent-order',
      created_at: '2026-03-20T00:00:00Z',
      order_items: [{ quantity: 1, products: products.food }],
    },
  ];

  assert.deepEqual(collectReplenishmentCandidates(orders, now).map(item => ({
    product_id: item.product_id,
    selected_size: item.selected_size,
    quantity: item.quantity,
  })), [
    { product_id: 'clothes', selected_size: '6', quantity: 1 },
    { product_id: 'supply', selected_size: null, quantity: 5 },
  ]);
});
