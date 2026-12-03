'use strict';
/*
 * Pembayaran manual Falstore: QRIS (gambar QRIS toko), Transfer Bank, dan COD.
 *
 * Alur status:
 *  - QRIS / Bank : pending -> (pelanggan unggah bukti) review -> (admin konfirmasi) paid
 *                  review -> (admin tolak) pending lagi; pending melewati batas waktu -> expired + stok dikembalikan
 *  - COD         : payment_status "cod"; admin konfirmasi -> processing -> shipped -> completed (otomatis lunas)
 *  - Pesanan yang belum dikirim dapat dibatalkan; stok yang dicadangkan dikembalikan.
 */
const crypto = require('node:crypto');
const multer = require('multer');
const commerce = require('./commerce');

const METHODS = ['qris', 'bank', 'cod'];
const METHOD_LABELS = {qris: 'QRIS', bank: 'Transfer Bank', cod: 'Bayar di Tempat (COD)'};
const PROOF_MAX_BYTES = 4 * 1024 * 1024;
const MAX_TOTAL = 100000000;
const DEFAULT_SETTINGS = Object.freeze({
  windowHours: 24,
  whatsapp: '',
  qris: {enabled: true, image: '/img/qris.png', merchantName: 'Zeen DIGITAL'},
  bank: {enabled: true, accounts: []},
  cod: {enabled: true, maxTotal: 0, note: 'Siapkan uang pas saat kurir tiba. Pembayaran dilakukan langsung kepada kurir.'},
});

function fail(message, statusCode = 400) { return Object.assign(new Error(message), {statusCode, publicMessage: message}); }
const clean = (value, max) => typeof value === 'string' && value.length <= max && !/[\x00-\x1f\x7f]/.test(value) ? value.trim() : null;

function normalizeCheckout(body) {
  if (!body || typeof body !== 'object') throw fail('Data checkout tidak valid.');
  const value = {};
  for (const [key, max] of Object.entries({customerName:120,email:254,address:1000,city:120,country:120,zipCode:20,telephone:30,notes:1000})) {
    const input = body[key] ?? (key === 'notes' ? '' : null);
    if (typeof input !== 'string' || input.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(input) || (key !== 'notes' && /[\r\n]/.test(input)) || (key !== 'notes' && !input.trim())) throw fail(`Field ${key} tidak valid.`);
    value[key] = input.trim();
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email)) throw fail('Email tidak valid.');
  if (!/^[0-9+()\-\s]{6,30}$/.test(value.telephone)) throw fail('Nomor telepon tidak valid.');
  if (!METHODS.includes(body.paymentMethod)) throw fail('Pilih metode pembayaran: QRIS, Transfer Bank, atau COD.');
  if (typeof body.requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.requestId)) throw fail('requestId UUID wajib diisi.');
  if (!Array.isArray(body.items) || !body.items.length || body.items.length > 100) throw fail('Item pesanan tidak valid.');
  const quantities = new Map();
  for (const item of body.items) {
    if (!item || !Number.isSafeInteger(item.id) || item.id < 1 || item.id > 2147483647 || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 1000) throw fail('Item pesanan tidak valid.');
    const quantity = (quantities.get(item.id) || 0) + item.quantity;
    if (quantity > 1000) throw fail('Jumlah produk maksimal 1000.');
    quantities.set(item.id, quantity);
  }
  return {...value, paymentMethod: body.paymentMethod, requestId: body.requestId.toLowerCase(), items: [...quantities].sort((a,b) => a[0]-b[0]).map(([id,quantity]) => ({id,quantity}))};
}

function normalizeSettings(input, base = DEFAULT_SETTINGS) {
  const source = input && typeof input === 'object' ? input : {};
  const out = JSON.parse(JSON.stringify(base));
  if (source.windowHours != null) {
    const hours = Number(source.windowHours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 168) throw fail('Batas waktu pembayaran harus 1–168 jam.');
    out.windowHours = hours;
  }
  if (source.whatsapp != null) {
    const wa = clean(String(source.whatsapp), 20);
    if (wa == null || (wa && !/^\+?[0-9]{8,16}$/.test(wa.replace(/[\s-]/g, '')))) throw fail('Nomor WhatsApp tidak valid.');
    out.whatsapp = wa.replace(/[\s-]/g, '');
  }
  if (source.qris && typeof source.qris === 'object') {
    if (source.qris.enabled != null) out.qris.enabled = source.qris.enabled === true;
    if (source.qris.image != null) {
      const image = clean(String(source.qris.image), 500);
      if (!image || !(/^\/(?!\/)[A-Za-z0-9._\-/]+$/.test(image) || /^https:\/\/[^\s"'<>]+$/.test(image))) throw fail('Gambar QRIS harus berupa path internal (/img/...) atau URL https.');
      out.qris.image = image;
    }
    if (source.qris.merchantName != null) {
      const name = clean(String(source.qris.merchantName), 80);
      if (name == null) throw fail('Nama merchant QRIS tidak valid.');
      out.qris.merchantName = name;
    }
  }
  if (source.bank && typeof source.bank === 'object') {
    if (source.bank.enabled != null) out.bank.enabled = source.bank.enabled === true;
    if (source.bank.accounts != null) {
      if (!Array.isArray(source.bank.accounts) || source.bank.accounts.length > 6) throw fail('Maksimal 6 rekening bank.');
      out.bank.accounts = source.bank.accounts.map(account => {
        const bank = clean(String(account?.bank ?? ''), 60), number = clean(String(account?.number ?? ''), 40), holder = clean(String(account?.holder ?? ''), 120);
        if (!bank || !holder || !number || !/^[0-9][0-9 .-]{3,39}$/.test(number)) throw fail('Lengkapi nama bank, nomor rekening (angka), dan nama pemilik rekening.');
        return {bank, number, holder};
      });
    }
  }
  if (source.cod && typeof source.cod === 'object') {
    if (source.cod.enabled != null) out.cod.enabled = source.cod.enabled === true;
    if (source.cod.maxTotal != null) {
      const max = Number(source.cod.maxTotal);
      if (!Number.isSafeInteger(max) || max < 0 || max > MAX_TOTAL) throw fail('Batas maksimum COD tidak valid.');
      out.cod.maxTotal = max;
    }
    if (source.cod.note != null) {
      const note = clean(String(source.cod.note), 300);
      if (note == null) throw fail('Catatan COD tidak valid.');
      out.cod.note = note;
    }
  }
  return out;
}

function methodAvailability(settings) {
  return {
    qris: settings.qris.enabled && Boolean(settings.qris.image),
    bank: settings.bank.enabled && settings.bank.accounts.length > 0,
    cod: settings.cod.enabled,
  };
}

function publicSettings(settings) {
  const available = methodAvailability(settings);
  return {
    windowHours: settings.windowHours,
    whatsapp: settings.whatsapp,
    methods: METHODS.map(id => ({id, label: METHOD_LABELS[id], enabled: settings[id].enabled, available: available[id]})),
    qris: {image: settings.qris.image, merchantName: settings.qris.merchantName},
    bank: {accounts: settings.bank.accounts},
    cod: {maxTotal: settings.cod.maxTotal, note: settings.cod.note},
  };
}

function publicOrder(order) {
  const method = METHODS.includes(order.payment_method) ? order.payment_method : 'qris';
  return {
    orderId: order.id, id: order.id, requestId: order.request_id, total: order.total, status: order.status,
    paymentMethod: method, paymentMethodLabel: METHOD_LABELS[method],
    customerName: order.customer_name, email: order.email, address: order.address, city: order.city, country: order.country,
    zipCode: order.zip_code, telephone: order.telephone, notes: order.notes, createdAt: order.created_at,
    carrier: order.carrier || '', trackingNumber: order.tracking_number || '',
    cancelledAt: order.cancelled_at || null, cancelReason: order.cancel_reason || '',
    payment: {
      method, status: order.payment_status || 'unknown', expiresAt: order.payment_expires_at || null, paidAt: order.paid_at || null,
      hasProof: Boolean(order.payment_proof_at), proofUploadedAt: order.payment_proof_at || null, note: order.payment_note || '',
      qrisId: order.qris_id || null,
    },
    stockReserved: order.stock_reserved === true,
  };
}

function detectImage(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))) return 'image/png';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

async function migrate(db) {
  await db.exec(`ALTER TABLE orders ADD COLUMN IF NOT EXISTS request_id TEXT;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS request_hash TEXT;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'unknown';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS qris_id TEXT;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS trx_id TEXT;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_expires_at TIMESTAMPTZ;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_checked_at TIMESTAMPTZ;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_fee_amount INTEGER;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_net_amount INTEGER;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS stock_reserved BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS carrier TEXT NOT NULL DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_number TEXT NOT NULL DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_proof_at TIMESTAMPTZ;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_note TEXT NOT NULL DEFAULT '';
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
    ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancel_reason TEXT NOT NULL DEFAULT '';
    CREATE TABLE IF NOT EXISTS payment_proofs (
      order_id INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL,
      data BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS store_settings (
      key TEXT PRIMARY KEY,
      value JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE UNIQUE INDEX IF NOT EXISTS orders_user_request_unique ON orders(user_id, request_id);
    CREATE UNIQUE INDEX IF NOT EXISTS orders_qris_unique ON orders(qris_id);
    CREATE UNIQUE INDEX IF NOT EXISTS orders_trx_unique ON orders(trx_id);
    CREATE INDEX IF NOT EXISTS orders_user_id_index ON orders(user_id);
    CREATE INDEX IF NOT EXISTS orders_payment_status_index ON orders(payment_status);
    CREATE INDEX IF NOT EXISTS order_items_order_id_index ON order_items(order_id);`);
}

function install(app, db, auth, adminOnly, productCacheReady = Promise.resolve(null)) {
  const route = handler => async (req,res,next) => { try { res.set('Cache-Control','no-store'); await handler(req,res); } catch(error) { next(error); } };
  const proofUpload = multer({storage: multer.memoryStorage(), limits: {fileSize: PROOF_MAX_BYTES, files: 1}});

  async function loadSettings(client = db) {
    const row = await client.prepare("SELECT value FROM store_settings WHERE key = 'payment'").get();
    try { return normalizeSettings(row?.value || {}); } catch { return normalizeSettings({}); }
  }
  async function getOrder(id, userId, client = db, lock = false) {
    if (!/^\d+$/.test(String(id)) || !Number.isSafeInteger(Number(id)) || Number(id) > 2147483647) throw fail('Pesanan tidak ditemukan.',404);
    const order = await client.prepare(`SELECT * FROM orders WHERE id = ?${userId == null ? '' : ' AND user_id = ?'}${lock ? ' FOR UPDATE' : ''}`).get(...(userId == null ? [Number(id)] : [Number(id),userId]));
    if (!order) throw fail('Pesanan tidak ditemukan.',404);
    return order;
  }
  async function present(order) {
    const items = await db.prepare('SELECT product_id AS id, product_name AS name, price, quantity, base_price AS "basePrice", promotion_id AS "promotionId", discount_amount AS "discountAmount" FROM order_items WHERE order_id = ? ORDER BY id').all(order.id);
    return {...publicOrder(order), items};
  }
  async function releaseStock(tx, orderId) {
    await tx.prepare('UPDATE products p SET stock = p.stock + oi.quantity, updated_at = CURRENT_TIMESTAMP FROM (SELECT product_id, SUM(quantity)::int AS quantity FROM order_items WHERE order_id = ? AND product_id IS NOT NULL GROUP BY product_id) oi WHERE p.id = oi.product_id').run(orderId);
    await tx.prepare('UPDATE orders SET stock_reserved = FALSE WHERE id = ?').run(orderId);
  }
  // Batalkan pesanan QRIS/Bank yang melewati batas waktu tanpa bukti bayar. Pesanan lama (gateway) tidak disentuh.
  let lastSweep = 0;
  async function expireOverdue(force = false) {
    if (!force && Date.now() - lastSweep < 20000) return;
    lastSweep = Date.now();
    const changed = await db.transaction(async tx => {
      const rows = await tx.prepare("UPDATE orders SET status = 'cancelled', payment_status = 'expired', cancelled_at = CURRENT_TIMESTAMP, cancel_reason = 'Batas waktu pembayaran habis.' WHERE status = 'pending' AND payment_status = 'pending' AND payment_method IN ('qris','bank') AND qris_id IS NULL AND payment_expires_at IS NOT NULL AND payment_expires_at <= CURRENT_TIMESTAMP RETURNING id, stock_reserved").all();
      for (const row of rows) if (row.stock_reserved) await releaseStock(tx, row.id);
      return rows.some(row => row.stock_reserved);
    });
    const productCache = await productCacheReady;
    if (changed && productCache) await productCache.invalidate();
  }
  async function cancelOrder(id, userId, reason, allowed) {
    const result = await db.transaction(async tx => {
      const order = await getOrder(id, userId, tx, true);
      if (!allowed(order)) throw fail(userId == null ? 'Pesanan ini tidak dapat dibatalkan.' : 'Pesanan hanya dapat dibatalkan sebelum pembayaran dikirim. Hubungi admin bila perlu bantuan.',409);
      await tx.prepare("UPDATE orders SET status = 'cancelled', payment_status = CASE WHEN payment_status = 'paid' THEN 'paid' ELSE 'cancelled' END, cancelled_at = CURRENT_TIMESTAMP, cancel_reason = ? WHERE id = ?").run(reason, order.id);
      if (order.stock_reserved) await releaseStock(tx, order.id);
      return { order: await tx.prepare('SELECT * FROM orders WHERE id = ?').get(order.id), stockRestored: order.stock_reserved };
    });
    const productCache = await productCacheReady;
    if (result.stockRestored && productCache) await productCache.invalidate();
    return result.order;
  }

  app.get('/api/payment-methods', route(async (_req,res) => res.json(publicSettings(await loadSettings()))));

  app.post('/api/orders',auth(),route(async (req,res) => {
    const input = normalizeCheckout(req.body);
    const hash = crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex');
    await expireOverdue();
    let created = false;
    const order = await db.transaction(async tx => {
      // Serialize submissions for this customer, including concurrent identical request IDs.
      await tx.prepare('SELECT id FROM users WHERE id = ? FOR UPDATE').get(req.user.id);
      const existing = await tx.prepare('SELECT * FROM orders WHERE user_id = ? AND request_id = ?').get(req.user.id,input.requestId);
      if (existing) {
        if (existing.request_hash !== hash) throw fail('requestId sudah digunakan dengan rincian berbeda.',409);
        return existing;
      }
      const settings = await loadSettings(tx);
      if (!methodAvailability(settings)[input.paymentMethod]) throw fail(`Metode ${METHOD_LABELS[input.paymentMethod]} sedang tidak tersedia. Pilih metode lain.`,409);
      const products = [];
      let total = 0;
      for (const item of input.items) {
        const product = await tx.prepare('SELECT * FROM products WHERE id = ? FOR UPDATE').get(item.id);
        if (!product || product.stock < item.quantity) throw fail(`Stok ${product ? product.name : 'produk'} tidak mencukupi.`,409);
        products.push({...item,product});
      }
      const promotions = await commerce.loadPromotions(tx), now = new Date();
      for (const item of products) {
        item.pricing = commerce.priceProduct(item.product,promotions,now);
        total += item.pricing.price * item.quantity;
      }
      if (!Number.isSafeInteger(total) || total < 1 || total > MAX_TOTAL) throw fail('Total pesanan di luar batas yang diizinkan.');
      if (input.paymentMethod === 'cod' && settings.cod.maxTotal > 0 && total > settings.cod.maxTotal) throw fail(`COD hanya untuk total maksimal Rp${new Intl.NumberFormat('id-ID').format(settings.cod.maxTotal)}. Pilih QRIS atau Transfer Bank.`,409);
      const cod = input.paymentMethod === 'cod';
      const expires = cod ? null : new Date(Date.now() + settings.windowHours * 3600000).toISOString();
      const saved = await tx.prepare("INSERT INTO orders (user_id,customer_name,email,address,city,country,zip_code,telephone,payment_method,notes,total,request_id,request_hash,payment_status,payment_expires_at,status,stock_reserved) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',TRUE)").run(req.user.id,input.customerName,input.email,input.address,input.city,input.country,input.zipCode,input.telephone,input.paymentMethod,input.notes,total,input.requestId,hash,cod ? 'cod' : 'pending',expires);
      for (const item of products) {
        await tx.prepare('INSERT INTO order_items (order_id,product_id,product_name,price,quantity,base_price,promotion_id,discount_amount) VALUES (?,?,?,?,?,?,?,?)').run(saved.lastInsertRowid,item.id,item.product.name,item.pricing.price,item.quantity,item.pricing.basePrice,item.pricing.promotionId,item.pricing.discountAmount);
        await tx.prepare('UPDATE products SET stock = stock - ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(item.quantity,item.id);
      }
      created = true;
      return tx.prepare('SELECT * FROM orders WHERE id = ?').get(saved.lastInsertRowid);
    });
    const productCache = await productCacheReady;
    if (created && productCache) await productCache.invalidate();
    res.status(created ? 201 : 200).json(await present(order));
  }));

  app.get('/api/orders',auth(),route(async (req,res) => {
    await expireOverdue();
    const orders = await db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC').all(req.user.id);
    res.json({orders:await Promise.all(orders.map(present))});
  }));
  const customerOrder = route(async (req,res) => { await expireOverdue(); res.json(await present(await getOrder(req.params.id,req.user.id))); });
  app.get('/api/orders/:id',auth(),customerOrder);
  app.get('/api/orders/:id/payment',auth(),customerOrder);

  app.post('/api/orders/:id/proof',auth(),(req,res,next) => proofUpload.single('proof')(req,res,error => error ? next(error.code === 'LIMIT_FILE_SIZE' ? fail('Ukuran bukti pembayaran maksimal 4 MB.',413) : fail('Unggahan bukti pembayaran tidak valid.')) : next()),route(async (req,res) => {
    if (!req.file) throw fail('Pilih foto atau screenshot bukti pembayaran (JPG, PNG, atau WEBP).');
    const mime = detectImage(req.file.buffer);
    if (!mime) throw fail('File bukti harus berupa gambar JPG, PNG, atau WEBP.');
    await expireOverdue(true);
    const updated = await db.transaction(async tx => {
      const order = await getOrder(req.params.id,req.user.id,tx,true);
      if (!['qris','bank'].includes(order.payment_method) || order.qris_id) throw fail('Pesanan ini tidak memerlukan bukti pembayaran.',409);
      if (order.status !== 'pending' || !['pending','review'].includes(order.payment_status)) throw fail('Bukti pembayaran tidak dapat diunggah untuk status pesanan saat ini.',409);
      await tx.prepare('INSERT INTO payment_proofs (order_id,mime,size,data) VALUES (?,?,?,?) ON CONFLICT (order_id) DO UPDATE SET mime = EXCLUDED.mime, size = EXCLUDED.size, data = EXCLUDED.data, created_at = CURRENT_TIMESTAMP RETURNING order_id').get(order.id,mime,req.file.size,req.file.buffer);
      return tx.prepare("UPDATE orders SET payment_status = 'review', payment_proof_at = CURRENT_TIMESTAMP, payment_note = '' WHERE id = ? RETURNING *").get(order.id);
    });
    res.json(await present(updated));
  }));
  const proofImage = admin => route(async (req,res) => {
    const order = await getOrder(req.params.id, admin ? null : req.user.id);
    const proof = await db.prepare('SELECT mime, data FROM payment_proofs WHERE order_id = ?').get(order.id);
    if (!proof) throw fail('Bukti pembayaran belum diunggah.',404);
    res.set({'Content-Type':proof.mime,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Disposition':`inline; filename="bukti-pesanan-${order.id}"`});
    res.send(proof.data);
  });
  app.get('/api/orders/:id/proof',auth(),proofImage(false));
  app.post('/api/orders/:id/cancel',auth(),route(async (req,res) => {
    const order = await cancelOrder(req.params.id, req.user.id, 'Dibatalkan oleh pelanggan.', o => o.status === 'pending' && ['pending','cod'].includes(o.payment_status) && !o.qris_id);
    res.json(await present(order));
  }));

  async function orderList(query, userId) {
    await expireOverdue();
    const page = commerce.paging(query), params = [], conditions = [];
    if (userId != null) { conditions.push('user_id = ?'); params.push(userId); }
    if (query.search) { conditions.push('(customer_name ILIKE ? OR email ILIKE ? OR id::text ILIKE ? OR tracking_number ILIKE ?)'); const value = `%${query.search}%`; params.push(value,value,value,value); }
    if (query.status) { conditions.push('status = ?'); params.push(String(query.status)); }
    if (query.paymentStatus) { conditions.push('payment_status = ?'); params.push(String(query.paymentStatus)); }
    if (query.paymentMethod) { conditions.push('payment_method = ?'); params.push(String(query.paymentMethod)); }
    const where = conditions.length ? ' WHERE '+conditions.join(' AND ') : '';
    const count = await db.prepare('SELECT COUNT(*)::int AS total FROM orders'+where).get(...params);
    const orders = await db.prepare('SELECT * FROM orders'+where+' ORDER BY id DESC LIMIT ? OFFSET ?').all(...params,page.limit,page.offset);
    return {orders:await Promise.all(orders.map(present)),total:count.total,...page};
  }
  app.get('/api/admin/orders',auth(),adminOnly,route(async (req,res) => res.json(await orderList(req.query))));
  app.get('/api/admin/orders/:id',auth(),adminOnly,route(async (req,res) => res.json(await present(await getOrder(req.params.id)))));
  app.get('/api/admin/orders/:id/payment',auth(),adminOnly,route(async (req,res) => res.json(await present(await getOrder(req.params.id)))));
  app.get('/api/admin/orders/:id/proof',auth(),adminOnly,proofImage(true));
  app.get('/api/admin/customers',auth(),adminOnly,route(async (req,res) => {
    const page = commerce.paging(req.query), params = [], search = req.query.search ? ' AND (u.name ILIKE ? OR u.email ILIKE ?)' : '';
    if (search) params.push(`%${req.query.search}%`,`%${req.query.search}%`);
    const count = await db.prepare("SELECT COUNT(*)::int AS total FROM users u WHERE u.role = 'customer'"+search).get(...params);
    const customers = await db.prepare(`SELECT u.id,u.name,u.email,u.created_at AS "createdAt",(SELECT COUNT(*)::int FROM orders o WHERE o.user_id = u.id) AS "orderCount" FROM users u WHERE u.role = 'customer'${search} ORDER BY u.id DESC LIMIT ? OFFSET ?`).all(...params,page.limit,page.offset);
    res.json({customers,total:count.total,...page});
  }));
  app.get('/api/admin/customers/:id/orders',auth(),adminOnly,route(async (req,res) => {
    const customer = await db.prepare("SELECT id,name,email,created_at AS \"createdAt\" FROM users WHERE id = ? AND role = 'customer'").get(commerce.integer(req.params.id));
    if (!customer) throw fail('Pelanggan tidak ditemukan.',404);
    res.json({customer,...await orderList(req.query,customer.id)});
  }));

  // Verifikasi pembayaran manual oleh admin.
  app.post('/api/admin/orders/:id/payment',auth(),adminOnly,route(async (req,res) => {
    const action = req.body?.action;
    if (!['confirm','reject'].includes(action)) throw fail('Aksi verifikasi tidak valid.');
    const note = clean(String(req.body?.note ?? ''), 300);
    if (note == null) throw fail('Catatan terlalu panjang atau tidak valid.');
    const settings = await loadSettings();
    const updated = await db.transaction(async tx => {
      const order = await getOrder(req.params.id,null,tx,true);
      if (!['qris','bank'].includes(order.payment_method) || order.status !== 'pending' || !['pending','review'].includes(order.payment_status)) throw fail('Pesanan ini tidak sedang menunggu verifikasi pembayaran.',409);
      if (action === 'confirm') return tx.prepare("UPDATE orders SET payment_status = 'paid', status = 'paid', paid_at = CURRENT_TIMESTAMP, payment_note = ? WHERE id = ? RETURNING *").get(note,order.id);
      if (order.payment_status !== 'review') throw fail('Belum ada bukti pembayaran untuk ditolak.',409);
      if (!note) throw fail('Tuliskan alasan penolakan agar pelanggan tahu apa yang harus diperbaiki.');
      const expires = new Date(Math.max(Date.now() + settings.windowHours * 3600000, new Date(order.payment_expires_at || 0).getTime())).toISOString();
      return tx.prepare("UPDATE orders SET payment_status = 'pending', payment_note = ?, payment_expires_at = ? WHERE id = ? RETURNING *").get(note,expires,order.id);
    });
    res.json(await present(updated));
  }));
  app.post('/api/admin/orders/:id/cancel',auth(),adminOnly,route(async (req,res) => {
    const reason = clean(String(req.body?.reason ?? ''), 300);
    if (!reason) throw fail('Alasan pembatalan wajib diisi.');
    const order = await cancelOrder(req.params.id, null, reason, o => ['pending','paid','processing'].includes(o.status));
    res.json(await present(order));
  }));
  app.patch('/api/admin/orders/:id',auth(),adminOnly,route(async (req,res) => {
    if (!['processing','shipped','completed'].includes(req.body?.status)) throw fail('Status pemenuhan tidak valid.');
    const updated = await db.transaction(async tx => {
      const order = await tx.prepare('SELECT * FROM orders WHERE id = ? FOR UPDATE').get(commerce.integer(req.params.id));
      if (!order) throw fail('Pesanan tidak ditemukan.',404);
      const cod = order.payment_status === 'cod';
      const transitions = cod ? {pending:'processing',processing:'shipped',shipped:'completed'} : {paid:'processing',processing:'shipped',shipped:'completed'};
      if ((!cod && order.payment_status !== 'paid') || (order.status !== req.body.status && transitions[order.status] !== req.body.status)) throw fail(cod ? 'Pesanan COD diproses berurutan: konfirmasi → kirim → selesai.' : 'Hanya pesanan lunas yang dapat diproses berurutan.',409);
      const carrier = req.body.carrier ?? order.carrier, trackingNumber = req.body.trackingNumber ?? order.tracking_number;
      if (typeof carrier !== 'string' || carrier.length > 120 || /[\x00-\x1f\x7f]/.test(carrier) || typeof trackingNumber !== 'string' || trackingNumber.length > 120 || /[\x00-\x1f\x7f]/.test(trackingNumber)) throw fail('Kurir atau resi tidak valid.');
      if (['shipped','completed'].includes(req.body.status) && (!carrier.trim() || !/^[A-Za-z0-9][A-Za-z0-9 ._\/-]{0,119}$/.test(trackingNumber.trim()))) throw fail('Kurir dan nomor resi valid wajib diisi.');
      const settle = cod && req.body.status === 'completed';
      return tx.prepare(`UPDATE orders SET status = ?, carrier = ?, tracking_number = ?${settle ? ", payment_status = 'paid', paid_at = CURRENT_TIMESTAMP" : ''} WHERE id = ? RETURNING *`).get(req.body.status,carrier.trim(),trackingNumber.trim(),order.id);
    });
    res.json(await present(updated));
  }));

  app.get('/api/admin/payment-settings',auth(),adminOnly,route(async (_req,res) => res.json(await loadSettings())));
  app.put('/api/admin/payment-settings',auth(),adminOnly,route(async (req,res) => {
    const settings = normalizeSettings(req.body, await loadSettings());
    await db.prepare("INSERT INTO store_settings (key,value,updated_at) VALUES ('payment', ?::jsonb, CURRENT_TIMESTAMP) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP RETURNING key").get(JSON.stringify(settings));
    res.json(settings);
  }));
}

module.exports = {migrate,install,normalizeCheckout,normalizeSettings,publicSettings,publicOrder,detectImage,METHODS,DEFAULT_SETTINGS};
