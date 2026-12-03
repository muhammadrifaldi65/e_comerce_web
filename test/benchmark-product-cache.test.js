'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize } = require('../scripts/benchmark-product-cache');

test('calculates p50 and p95 from millisecond samples', () => {
  assert.deepEqual(summarize([1, 2, 3, 4, 5]), {
    average: 3,
    p50: 3,
    p95: 5,
  });
});
