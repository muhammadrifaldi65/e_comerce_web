'use strict';

const CACHE_PREFIX = 'falstore:products';

function stableQuery(query = {}) {
  return Object.entries(query)
    .filter(([, value]) => value != null)
    .map(([key, value]) => [key, String(value)])
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

function createProductCache(client, { ttlSeconds = 60 } = {}) {
  if (!client) return null;
  const versionKey = `${CACHE_PREFIX}:version`;
  const key = (query) => `${CACHE_PREFIX}:query:${stableQuery(query)}`;
  const version = async () => (await client.get(versionKey)) || '0';
  const dataKey = async (query) => `${key(query)}:v${await version()}`;

  return {
    key,
    async get(query) {
      const value = await client.get(await dataKey(query));
      return value == null ? null : JSON.parse(value);
    },
    async set(query, value) {
      await client.set(await dataKey(query), JSON.stringify(value), { EX: ttlSeconds });
    },
    async invalidate() {
      await client.incr(versionKey);
    },
  };
}

async function connectProductCache(redisUrl) {
  if (!redisUrl) return null;
  const { createClient } = require('redis');
  const client = createClient({ url: redisUrl });
  client.on('error', (error) => console.error('Redis error:', error.message));
  await client.connect();
  return createProductCache(client);
}

module.exports = { createProductCache, connectProductCache, stableQuery };
