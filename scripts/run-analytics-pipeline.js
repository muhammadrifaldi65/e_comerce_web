'use strict';

require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const app = require('../server');
const analytics = require('../api/analytics');

async function main() {
  await app.ready;
  const db = app.db;
  const etl = await analytics.runETL(db, 'cli');
  console.log('ETL selesai:', etl);

  if (process.argv.includes('--with-python')) {
    const [orders, orderItems, events] = await Promise.all([
      db.prepare(`
        SELECT o.id AS order_id, o.user_id, o.customer_name, LOWER(TRIM(o.email)) AS customer_email,
               o.payment_method, o.payment_status, o.status AS order_status,
               o.total AS gross_total, COALESCE(o.payment_fee_amount, 0) AS payment_fee,
               o.created_at
        FROM orders o ORDER BY o.id ASC
      `).all(),
      db.prepare(`
        SELECT oi.order_id, oi.product_id, oi.product_name, oi.price, oi.quantity,
               oi.discount_amount, COALESCE(c.name, 'Umum') AS category_name
        FROM order_items oi
        LEFT JOIN products p ON p.id = oi.product_id
        LEFT JOIN categories c ON c.id = p.category_id
        ORDER BY oi.id ASC
      `).all(),
      db.prepare(`
        SELECT id, session_id, visitor_id, user_id, event_name, page_path, product_id, order_id, value, created_at
        FROM analytics_events ORDER BY id ASC
      `).all(),
    ]);
    const dataDir = path.join(__dirname, '..', 'analytics', 'data');
    const outDir = path.join(__dirname, '..', 'analytics', 'output');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    const snapshotPath = path.join(dataDir, 'raw_snapshot.json');
    fs.writeFileSync(snapshotPath, JSON.stringify({ generatedAt: new Date().toISOString(), orders, orderItems, events }, null, 2));
    const py = spawnSync(process.env.PYTHON_BIN || 'python', [
      path.join(__dirname, '..', 'analytics', 'analyze_transactions.py'),
      '--input', snapshotPath,
      '--output-dir', outDir,
    ], { stdio: 'inherit' });
    if (py.status !== 0) process.exitCode = py.status || 1;
  }

  await db.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
