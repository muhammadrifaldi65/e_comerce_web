'use strict';

require('dotenv').config();
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');

const port = 3315;
const base = `http://127.0.0.1:${port}`;
const child = spawn(process.execPath, ['server.js'], {
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

const waitForServer = new Promise((resolve, reject) => {
  let out = '';
  const timer = setTimeout(() => reject(new Error('Server timeout.')), 20000);
  child.stdout.on('data', (chunk) => {
    out += chunk.toString();
    if (out.includes('Falstore berjalan')) {
      clearTimeout(timer);
      resolve();
    }
  });
  child.stderr.on('data', (chunk) => {
    out += chunk.toString();
  });
  child.once('error', reject);
});

async function req(url, options) {
  const res = await fetch(base + url, options);
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text; }
  return { res, body };
}

(async () => {
  try {
    await waitForServer;

    const cfg = await req('/api/analytics/config');
    assert.equal(cfg.res.status, 200);
    assert.equal(typeof cfg.body.trackFirstParty, 'boolean');

    const badEv = await req('/api/analytics/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ eventName: 'invalid_ev', sessionId: 's', visitorId: 'v' }),
    });
    assert.equal(badEv.res.status, 400);

    const unauth = await req('/api/admin/analytics/summary');
    assert.equal(unauth.res.status, 401);

    const login = await req('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }),
    });
    assert.equal(login.res.status, 200);
    const headers = { Authorization: `Bearer ${login.body.token}`, 'content-type': 'application/json' };

    const etl = await req('/api/admin/analytics/etl', { method: 'POST', headers, body: '{}' });
    assert.equal(etl.res.status, 200);
    assert.equal(etl.body.ok, true);

    const summary = await req('/api/admin/analytics/summary?range=all', { headers });
    assert.equal(summary.res.status, 200);
    assert.ok(summary.body.kpis?.cvr);
    assert.ok(summary.body.kpis?.aov);
    assert.ok(summary.body.kpis?.clv);
    assert.ok(Array.isArray(summary.body.funnel));
    assert.ok(Array.isArray(summary.body.insights));

    const csv = await req('/api/admin/analytics/export?dataset=transactions', { headers });
    assert.equal(csv.res.status, 200);
    assert.match(String(csv.body), /order_id,order_date/);

    const py = await req('/api/admin/analytics/python-run', { method: 'POST', headers, body: '{}' });
    assert.equal(py.res.status, 200);
    assert.equal(py.body.ok, true);
    assert.ok(py.body.charts.length >= 4);

    const png = await fetch(`${base}/api/admin/analytics/charts/monthly_sales_trend.png`, {
      headers: { Authorization: `Bearer ${login.body.token}` },
    });
    assert.equal(png.status, 200);
    assert.equal(png.headers.get('content-type'), 'image/png');

    console.log('Analytics E2E smoke test passed!');
  } finally {
    child.kill();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
