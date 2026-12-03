'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createProductCache } = require('../api/product-cache');

function fakeRedis() {
  const values = new Map();
  return {
    async get(key) { return values.get(key) ?? null; },
    async set(key, value) { values.set(key, value); },
    async incr(key) {
      const value = Number(values.get(key) ?? 0) + 1;
      values.set(key, String(value));
      return value;
    },
  };
}

test('uses one stable key for reordered product query parameters', () => {
  const cache = createProductCache(fakeRedis(), { ttlSeconds: 60 });

  assert.equal(
    cache.key({ category: 'laptop', limit: '10' }),
    cache.key({ limit: '10', category: 'laptop' }),
  );
});

test('invalidates every cached product-list variant', async () => {
  const cache = createProductCache(fakeRedis(), { ttlSeconds: 60 });

  await cache.set({ category: 'laptop' }, { products: [{ id: 1 }] });
  await cache.invalidate();

  assert.equal(await cache.get({ category: 'laptop' }), null);
});
