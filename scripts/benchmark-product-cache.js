'use strict';

const { performance } = require('node:perf_hooks');
const { createClient } = require('redis');

const SAMPLE_COUNT = 20;
const CACHE_VERSION_KEY = 'falstore:products:version';

function percentile(sorted, ratio) {
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * ratio) - 1)];
}

function summarize(samples) {
  const sorted = [...samples].sort((left, right) => left - right);
  return {
    average: Number((samples.reduce((sum, value) => sum + value, 0) / samples.length).toFixed(2)),
    p50: Number(percentile(sorted, 0.5).toFixed(2)),
    p95: Number(percentile(sorted, 0.95).toFixed(2)),
  };
}

async function measure(baseUrl) {
  const started = performance.now();
  const response = await fetch(`${baseUrl}/api/products`);
  const elapsed = performance.now() - started;
  if (!response.ok) throw new Error(`GET /api/products gagal dengan status ${response.status}.`);
  await response.arrayBuffer();
  return elapsed;
}

async function run() {
  const redisUrl = process.env.REDIS_URL;
  if (!redisUrl) throw new Error('REDIS_URL wajib untuk benchmark cache Redis.');
  const baseUrl = (process.env.BENCHMARK_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
  const client = createClient({ url: redisUrl });
  await client.connect();
  try {
    const cold = [];
    for (let index = 0; index < SAMPLE_COUNT; index += 1) {
      await client.incr(CACHE_VERSION_KEY);
      cold.push(await measure(baseUrl));
    }
    await client.incr(CACHE_VERSION_KEY);
    await measure(baseUrl);
    const warm = [];
    for (let index = 0; index < SAMPLE_COUNT; index += 1) warm.push(await measure(baseUrl));
    console.table([
      { cache: 'cold', samples: SAMPLE_COUNT, ...summarize(cold) },
      { cache: 'warm', samples: SAMPLE_COUNT, ...summarize(warm) },
    ]);
  } finally {
    await client.quit();
  }
}

module.exports = { summarize };
if (require.main === module) {
  run().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
