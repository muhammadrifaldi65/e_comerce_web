# Redis Product Cache Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cache public `GET /api/products` responses in Redis and report measured cold-cache versus warm-cache HTTP latency.

**Architecture:** Add a small Redis-backed cache module that canonicalizes a public catalog query into a stable key, serializes response bodies, and expires entries after a short TTL. The public product route reads through this cache; every product mutation and stock-changing order invalidates the catalog key namespace. Redis is optional only when `REDIS_URL` is unset; when configured but unavailable, startup fails rather than silently misreporting cache coverage. A benchmark script clears the cache, measures sequential cold requests and warm requests against the running API, then prints average, p50, and p95 latency.

**Tech Stack:** Node.js 24, Express 5, `redis`, PostgreSQL, built-in `node:test`, native `fetch`.

**Spec:** User request, 2026-11-19: apply Redis cache to product list and compare response time.

## Global Constraints

- Cache only public `GET /api/products`; authenticated admin listings remain uncached.
- Each distinct supported query string maps to a deterministic key; semantically equivalent parameter order shares one key.
- TTL is 60 seconds.
- Cache invalidation covers product creation, update, deletion, and order stock decrements.
- `REDIS_URL` enables Redis; omitting it leaves current database-only behavior intact.
- Benchmark uses the same query and reports cold/warm sample counts plus avg, p50, p95 in milliseconds.

## Review Focus

- Equivalent query parameters in different order must resolve to the same cached response.
- Invalid product filters must preserve existing 400 behavior and never populate cache.
- A mutation must make the next product-list read query current inventory rather than serving stale data.
- An unavailable configured Redis endpoint must fail startup, not cause a hidden database fallback.
- Benchmark must reject a non-200 response instead of including it as a timing sample.

---

### Task 1: Redis cache infrastructure and cache contract

**Files:**
- Create: `api/product-cache.js`
- Create: `test/product-cache.test.js`
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `.env.example`

**Interfaces:**
- Produces: `createProductCache(client, { ttlSeconds })` returning `{ key(query), get(query), set(query, value), invalidate() }`.
- Produces: `connectProductCache(redisUrl)` returning a connected cache client or `null` when no URL is configured.

- [ ] **Step 1: Write failing cache-contract tests**

```js
test('uses one stable key for reordered product query parameters', async () => {
  expect(cache.key({ category: 'laptop', limit: '10' }))
    .toBe(cache.key({ limit: '10', category: 'laptop' }));
});

test('invalidates every cached product-list variant', async () => {
  await cache.set({ category: 'laptop' }, { products: [{ id: 1 }] });
  await cache.invalidate();
  expect(await cache.get({ category: 'laptop' })).toBeNull();
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `node --test test/product-cache.test.js`
Expected: FAIL because `api/product-cache.js` does not exist.

- [ ] **Step 3: Implement the cache module and add the `redis` dependency**

Implement namespace versioning with one Redis version key so invalidation is constant-time; derive cache keys from a sorted query parameter list. Use `SET ... EX` for the 60-second TTL.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/product-cache.test.js`
Expected: PASS.

### Task 2: Read-through catalog cache and mutation invalidation

**Files:**
- Modify: `server.js:97-112,588-595,649-723`
- Modify: `api/payments.js:248-270`
- Modify: `test/product-cache.test.js`

**Interfaces:**
- Consumes: `connectProductCache(process.env.REDIS_URL)` and cache methods from Task 1.
- Produces: public catalog response uses Redis on hit and invalidates on catalog-affecting writes.

- [ ] **Step 1: Write failing integration-level route tests with an in-memory Redis command fake**

```js
test('returns cached catalog response for the same public query', async () => {
  // Call the public route twice and assert the catalog loader runs once.
});

test('reloads catalog after a product mutation invalidates cache', async () => {
  // Prime cache, mutate product, then assert the next public route call reloads.
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/product-cache.test.js`
Expected: FAIL because route-level read-through and mutation invalidation are absent.

- [ ] **Step 3: Implement read-through caching and invalidation**

Cache the fully public JSON response after `commerce.listProducts` and `publicProduct` complete. Invalidate after successful create, update, delete, and after committed stock decrement in order creation. Await invalidation before sending success responses.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/product-cache.test.js`
Expected: PASS.

### Task 3: Latency benchmark and operator documentation

**Files:**
- Create: `scripts/benchmark-product-cache.js`
- Modify: `package.json`
- Modify: `README.md:301-309,356-380`

**Interfaces:**
- Consumes: a running API at `BENCHMARK_BASE_URL` (default `http://127.0.0.1:3000`) and its configured Redis cache.
- Produces: `npm run benchmark:products` printing cold and warm avg/p50/p95 latency.

- [ ] **Step 1: Write a failing benchmark helper test**

```js
test('calculates p50 and p95 from millisecond samples', () => {
  expect(summarize([1, 2, 3, 4, 5])).toEqual({ average: 3, p50: 3, p95: 5 });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test test/benchmark-product-cache.test.js`
Expected: FAIL because benchmark helper does not exist.

- [ ] **Step 3: Implement benchmark script and documentation**

Use a `POST /api/internal/cache/clear` endpoint only if access can be restricted; otherwise clear with an authenticated Redis operation inside the script. Execute 20 cold samples by invalidating before each request, then 20 warm samples by retaining one populated entry. Measure each HTTP request with `performance.now()`; require status 200 and emit a Markdown table.

- [ ] **Step 4: Run tests and the benchmark**

Run: `node --test test/product-cache.test.js test/benchmark-product-cache.test.js && npm run benchmark:products`
Expected: PASS tests and output containing both `cold` and `warm` response-time rows.
