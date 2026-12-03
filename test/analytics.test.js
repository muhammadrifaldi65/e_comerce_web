'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  normalizeAnalyticsSettings,
  normalizeEvent,
} = require('../api/analytics');

test('normalizeAnalyticsSettings validates GA4 Measurement ID and flags', () => {
  const valid = normalizeAnalyticsSettings({
    ga4MeasurementId: ' g-abc123def4 ',
    ga4Enabled: true,
    trackFirstParty: false,
  });
  assert.equal(valid.ga4MeasurementId, 'G-ABC123DEF4');
  assert.equal(valid.ga4Enabled, true);
  assert.equal(valid.trackFirstParty, false);

  assert.throws(() => normalizeAnalyticsSettings({ ga4MeasurementId: 'UA-12345-1' }));
  assert.throws(() => normalizeAnalyticsSettings({ ga4MeasurementId: 'G-12' }));
});

test('normalizeEvent validates allowed event names and fields', () => {
  const ev = normalizeEvent({
    sessionId: 'sess-123456',
    visitorId: 'vis-123456',
    eventName: 'add_to_cart',
    pagePath: 'product.html?id=1',
    productId: 1,
    value: 150000,
    metadata: { quantity: 2 },
  }, 42);
  assert.equal(ev.userId, 42);
  assert.equal(ev.pagePath, '/product.html?id=1');
  assert.equal(ev.eventName, 'add_to_cart');
  assert.equal(ev.value, 150000);

  assert.throws(() => normalizeEvent({ sessionId: 'sess-123456', visitorId: 'vis-123456', eventName: 'hack_event' }));
  assert.throws(() => normalizeEvent({ sessionId: '123', visitorId: 'vis-123456', eventName: 'page_view' }));
});

test('Python Pandas + Matplotlib pipeline cleans data, computes CVR/AOV/CLV, and generates PNG charts', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'falstore-py-'));
  const inputPath = path.join(tmpDir, 'snapshot.json');
  const outputDir = path.join(tmpDir, 'out');

  const snapshot = {
    orders: [
      {
        order_id: 1,
        user_id: 10,
        customer_name: 'Andi',
        customer_email: 'ANDI@Example.com ',
        payment_method: 'qris',
        payment_status: 'paid',
        order_status: 'completed',
        gross_total: 1000000,
        payment_fee: 0,
        created_at: '2026-11-01T08:00:00Z',
      },
      {
        order_id: 2,
        user_id: 10,
        customer_name: 'Andi',
        customer_email: 'andi@example.com',
        payment_method: 'bank',
        payment_status: 'paid',
        order_status: 'completed',
        gross_total: 2000000,
        payment_fee: 0,
        created_at: '2026-12-01T08:00:00Z',
      },
      {
        order_id: 3,
        user_id: 11,
        customer_name: 'Budi',
        customer_email: 'budi@example.com',
        payment_method: 'qris',
        payment_status: 'expired',
        order_status: 'cancelled',
        gross_total: 500000,
        payment_fee: 0,
        created_at: '2026-12-02T08:00:00Z',
      },
    ],
    orderItems: [
      { order_id: 1, product_id: 1, product_name: 'Laptop Pro', price: 1000000, quantity: 1, discount_amount: 0, category_name: 'Laptop' },
      { order_id: 2, product_id: 2, product_name: 'Headphone', price: 1000000, quantity: 2, discount_amount: 0, category_name: 'Aksesori' },
      { order_id: 3, product_id: 1, product_name: 'Laptop Pro', price: 500000, quantity: 1, discount_amount: 0, category_name: 'Laptop' },
    ],
    events: [
      { id: 1, session_id: 's1', visitor_id: 'v1', user_id: 10, event_name: 'page_view', page_path: '/', product_id: null, order_id: null, value: 0, created_at: '2026-12-01T07:50:00Z' },
      { id: 2, session_id: 's1', visitor_id: 'v1', user_id: 10, event_name: 'view_item', page_path: '/product.html?id=1', product_id: 1, order_id: null, value: 1000000, created_at: '2026-12-01T07:52:00Z' },
      { id: 3, session_id: 's1', visitor_id: 'v1', user_id: 10, event_name: 'add_to_cart', page_path: '/product.html?id=1', product_id: 1, order_id: null, value: 1000000, created_at: '2026-12-01T07:53:00Z' },
      { id: 4, session_id: 's1', visitor_id: 'v1', user_id: 10, event_name: 'begin_checkout', page_path: '/checkout.html', product_id: null, order_id: null, value: 1000000, created_at: '2026-12-01T07:55:00Z' },
      { id: 5, session_id: 's1', visitor_id: 'v1', user_id: 10, event_name: 'purchase', page_path: '/checkout.html', product_id: null, order_id: 1, value: 1000000, created_at: '2026-12-01T08:00:00Z' },
      { id: 6, session_id: 's2', visitor_id: 'v2', user_id: null, event_name: 'page_view', page_path: '/', product_id: null, order_id: null, value: 0, created_at: '2026-12-01T09:00:00Z' },
    ],
  };
  fs.writeFileSync(inputPath, JSON.stringify(snapshot));

  const res = spawnSync(process.env.PYTHON_BIN || 'python', [
    path.join(__dirname, '..', 'analytics', 'analyze_transactions.py'),
    '--input', inputPath,
    '--output-dir', outputDir,
  ], { encoding: 'utf8' });

  assert.equal(res.status, 0, res.stderr || res.stdout);
  const summary = JSON.parse(fs.readFileSync(path.join(outputDir, 'summary.json'), 'utf8'));

  assert.equal(summary.cleaning.dropped_invalid_orders, 1);
  assert.equal(summary.kpis.total_orders, 2);
  assert.equal(summary.kpis.aov_idr, 1500000);
  assert.equal(summary.kpis.cvr_percent, 100);
  assert.equal(summary.engagement.users, 2);
  assert.equal(summary.engagement.sessions, 2);
  assert.equal(summary.engagement.bounced_sessions, 1);
  assert.equal(summary.engagement.bounce_rate, 50);
  assert.equal(summary.top_products[0].product_name, 'Headphone');
  assert.equal(summary.top_products[0].units_sold, 2);

  for (const chart of ['monthly_sales_trend.png', 'daily_sales_trend.png', 'top_products_bar.png', 'funnel_chart.png']) {
    const chartPath = path.join(outputDir, chart);
    assert.ok(fs.existsSync(chartPath), `Expected chart ${chart}`);
    assert.ok(fs.statSync(chartPath).size > 1000, `Chart ${chart} should be non-empty`);
  }

  fs.rmSync(tmpDir, { recursive: true, force: true });
});
