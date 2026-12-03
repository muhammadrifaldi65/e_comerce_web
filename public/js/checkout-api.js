/* Checkout & halaman pembayaran Falstore: QRIS, Transfer Bank, dan COD. */
(function () {
  'use strict';
  const fmt = new Intl.NumberFormat('id-ID');
  const money = value => 'Rp' + fmt.format(Number(value) || 0);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const dateTime = value => value ? new Date(value).toLocaleString('id-ID', {day:'numeric', month:'long', year:'numeric', hour:'2-digit', minute:'2-digit'}) : '—';
  const METHOD_META = {
    qris: {icon:'fa-qrcode', title:'QRIS', desc:'Scan pakai GoPay, OVO, DANA, ShopeePay, LinkAja, atau m-banking.', badge:'Praktis'},
    bank: {icon:'fa-university', title:'Transfer Bank', desc:'Transfer manual ke rekening resmi toko lalu unggah bukti.', badge:''},
    cod:  {icon:'fa-money', title:'Bayar di Tempat (COD)', desc:'Bayar tunai ke kurir saat pesanan tiba di alamat Anda.', badge:''},
  };

  document.addEventListener('DOMContentLoaded', () => {
    const $ = selector => document.querySelector(selector);
    const formView = $('#checkout-form-view'), payView = $('#payment-view'), message = $('#checkout-message');
    const button = $('.order-submit'), methodBox = $('.pay-options');
    const token = localStorage.getItem('falstore-token');
    let user; try { user = JSON.parse(localStorage.getItem('falstore-user') || 'null'); } catch { user = null; }
    const storageKey = 'falstore-checkout-request:' + (user?.id || 'guest');
    const scope = window.FalstoreStorage.getScope();
    const sameAccount = () => scope === window.FalstoreStorage.getScope() && token === localStorage.getItem('falstore-token');
    const cartSnapshot = items => JSON.stringify(items.map(p => [String(p.id), Number(p.qty)]).sort((a,b) => a[0].localeCompare(b[0])));
    let orderId = new URLSearchParams(location.search).get('order');
    let cart = window.FalstoreStorage.getCart() || [];
    let settings = null, quotedSnapshot = '', quoteBusy = false, quoteReady = false, quoteTotal = 0, busy = false;
    let pollTimer, countdownTimer, lastOrderJson = '', proofObjectUrl = null, currentOrder = null;

    function say(text, tone = 'info', html = false) {
      if (!text) { message.hidden = true; message.textContent = ''; return; }
      message.hidden = false; message.className = 'checkout-alert is-' + tone;
      if (html) message.innerHTML = text; else message.textContent = text;
    }
    async function api(path, options = {}) {
      const headers = {...(options.body instanceof FormData ? {} : {'Content-Type':'application/json'}), ...(token ? {Authorization:'Bearer ' + token} : {})};
      const response = await fetch(path, {...options, headers});
      const data = await response.json().catch(() => ({}));
      if (!response.ok) { const e = new Error(data.error || 'Permintaan gagal. Coba lagi.'); e.status = response.status; e.data = data; throw e; }
      return data;
    }
    async function copy(text, trigger) {
      try { await navigator.clipboard.writeText(text); }
      catch {
        const area = document.createElement('textarea'); area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
        document.body.append(area); area.select(); try { document.execCommand('copy'); } catch {} area.remove();
      }
      if (trigger) { const old = trigger.innerHTML; trigger.innerHTML = '<i class="fa fa-check"></i> Tersalin'; trigger.classList.add('is-copied'); setTimeout(() => { trigger.innerHTML = old; trigger.classList.remove('is-copied'); }, 1600); }
    }
    document.addEventListener('click', event => { const t = event.target.closest('[data-copy]'); if (t) { event.preventDefault(); copy(t.dataset.copy, t); } });

    // ---------- Metode pembayaran ----------
    function selectedMethod() { return methodBox.querySelector('input[name="payment"]:checked')?.value || ''; }
    function renderMethods() {
      if (!settings) return;
      const remembered = localStorage.getItem('falstore-payment-method');
      const current = selectedMethod() || remembered;
      const codLimited = settings.cod.maxTotal > 0 && quoteTotal > settings.cod.maxTotal;
      const list = settings.methods.filter(m => m.enabled || m.id !== 'cod');
      methodBox.innerHTML = list.map(m => {
        const meta = METHOD_META[m.id], disabled = !m.available || (m.id === 'cod' && codLimited);
        const note = !m.available ? 'Belum tersedia' : (m.id === 'cod' && codLimited ? 'Maks. ' + money(settings.cod.maxTotal) : meta.badge);
        return `<label class="pay-option${disabled ? ' is-disabled' : ''}" for="pm-${m.id}">
          <input type="radio" name="payment" id="pm-${m.id}" value="${m.id}" ${disabled ? 'disabled' : ''}>
          <span class="pay-option-radio" aria-hidden="true"></span>
          <span class="pay-option-icon"><i class="fa ${meta.icon}"></i></span>
          <span class="pay-option-body"><strong>${esc(meta.title)}</strong><small>${esc(meta.desc)}</small></span>
          ${note ? `<span class="pay-option-badge${disabled ? ' is-muted' : ''}">${esc(note)}</span>` : ''}
        </label>`;
      }).join('');
      const pick = methodBox.querySelector(`input[value="${CSS.escape(current || '')}"]:not(:disabled)`) || methodBox.querySelector('input:not(:disabled)');
      if (pick) pick.checked = true;
      methodBox.querySelectorAll('input').forEach(input => input.addEventListener('change', () => localStorage.setItem('falstore-payment-method', input.value)));
      if (!methodBox.querySelector('input:not(:disabled)')) methodBox.insertAdjacentHTML('beforeend', '<p class="muted">Belum ada metode pembayaran aktif. Hubungi penjual.</p>');
    }
    async function loadSettings() {
      try { settings = await api('/api/payment-methods'); renderMethods(); }
      catch { methodBox.innerHTML = '<p class="checkout-alert is-danger">Metode pembayaran gagal dimuat. <button type="button" class="link-btn" id="retry-methods">Coba lagi</button></p>'; $('#retry-methods').onclick = loadSettings; }
      return settings;
    }

    // ---------- Ringkasan & harga ----------
    async function refreshQuote() {
      if (orderId || busy || quoteBusy) return;
      quoteBusy = true; quoteReady = false; button.setAttribute('aria-disabled','true');
      try {
        if (!sameAccount()) throw Error('Akun berubah. Muat ulang halaman sebelum melanjutkan.');
        cart = window.FalstoreStorage.getCart() || [];
        const snapshot = cartSnapshot(cart);
        const quote = cart.length ? await api('/api/cart/quote', {method:'POST', body:JSON.stringify({items:cart.map(p => ({id:Number(p.id), quantity:Number(p.qty)}))})}) : {items:[], total:0};
        if (orderId) return;
        if (!sameAccount() || snapshot !== cartSnapshot(window.FalstoreStorage.getCart())) throw Error('Keranjang atau akun berubah. Periksa kembali pesanan Anda.');
        quotedSnapshot = snapshot; quoteTotal = quote.total;
        $('.order-products').innerHTML = quote.items.length ? quote.items.map(p => `<div class="order-col"><div>${esc(p.quantity)} × ${esc(p.name)}</div><div>${money(p.lineTotal)}</div></div>`).join('') : '<p class="muted">Keranjang kosong. <a href="store.html">Lihat produk</a>.</p>';
        $('.order-total').textContent = money(quote.total);
        quoteReady = quote.items.length > 0;
        if (quoteReady && !window.__falstoreCheckoutTracked) {
          window.__falstoreCheckoutTracked = true;
          window.FalstoreAnalytics?.trackBeginCheckout(quote.items, quote.total);
        }
        renderMethods();
        if (message.classList.contains('is-danger')) say('');
      } catch (error) { say(error.message, 'danger'); }
      finally { quoteBusy = false; if (quoteReady) button.removeAttribute('aria-disabled'); }
    }

    // ---------- Halaman pembayaran ----------
    function view(order) {
      const p = order.payment || {}, m = order.paymentMethod;
      if (order.status === 'cancelled') return p.status === 'expired'
        ? {tone:'danger', icon:'fa-clock-o', title:'Waktu pembayaran habis', text:'Pesanan dibatalkan otomatis dan stok dikembalikan. Silakan buat pesanan baru bila masih ingin membeli.'}
        : {tone:'danger', icon:'fa-times-circle', title:'Pesanan dibatalkan', text:order.cancelReason || 'Pesanan ini telah dibatalkan.'};
      if (order.status === 'completed') return {tone:'success', icon:'fa-check-circle', title:'Pesanan selesai', text:'Terima kasih telah berbelanja di Falstore!'};
      if (order.status === 'shipped') return {tone:'success', icon:'fa-truck', title:'Pesanan sedang dikirim', text: m === 'cod' ? 'Siapkan ' + money(order.total) + ' untuk dibayarkan kepada kurir.' : 'Paket Anda dalam perjalanan.'};
      if (order.status === 'processing') return {tone:'success', icon:'fa-cube', title:'Pesanan sedang dikemas', text:'Penjual sedang menyiapkan pesanan Anda.'};
      if (order.status === 'paid' || p.status === 'paid') return {tone:'success', icon:'fa-check-circle', title:'Pembayaran berhasil diverifikasi', text:'Pesanan Anda akan segera diproses penjual.'};
      if (m === 'cod') return {tone:'info', icon:'fa-handshake-o', title:'Pesanan COD diterima', text:'Penjual akan mengonfirmasi pesanan Anda. Pembayaran dilakukan saat barang tiba.'};
      if (p.status === 'review') return {tone:'info', icon:'fa-hourglass-half', title:'Bukti pembayaran sedang diverifikasi', text:'Admin akan memeriksa pembayaran Anda. Status akan berubah otomatis di halaman ini.'};
      if (p.status === 'pending') return {tone:'warning', icon:'fa-clock-o', title:'Menunggu pembayaran', text:'Selesaikan pembayaran sebelum batas waktu, lalu unggah bukti pembayaran.', countdown:p.expiresAt};
      return {tone:'warning', icon:'fa-question-circle', title:'Status perlu diperiksa admin', text:'Jangan membayar ulang. Hubungi penjual untuk memastikan status pesanan ini.'};
    }
    function timeline(order) {
      const cod = order.paymentMethod === 'cod';
      const steps = cod ? ['Pesanan dibuat','Dikonfirmasi penjual','Dikirim','Selesai & dibayar'] : ['Pesanan dibuat','Pembayaran diverifikasi','Dikemas','Dikirim','Selesai'];
      const index = cod ? {pending:0, processing:1, shipped:2, completed:3}[order.status] : {pending:0, paid:1, processing:2, shipped:3, completed:4}[order.status];
      if (order.status === 'cancelled') return `<ol class="pay-timeline"><li class="done"><span></span>Pesanan dibuat<small>${esc(dateTime(order.createdAt))}</small></li><li class="failed"><span></span>Dibatalkan<small>${esc(dateTime(order.cancelledAt))}</small></li></ol>`;
      return '<ol class="pay-timeline">' + steps.map((label, i) => `<li class="${i <= (index ?? 0) ? 'done' : ''}${i === (index ?? 0) + 1 ? ' next' : ''}"><span></span>${esc(label)}${i === 0 ? `<small>${esc(dateTime(order.createdAt))}</small>` : ''}${!cod && i === 1 && order.payment.paidAt ? `<small>${esc(dateTime(order.payment.paidAt))}</small>` : ''}</li>`).join('') + '</ol>';
    }
    function amountBlock(order, label = 'Total yang harus dibayar') {
      return `<div class="pay-amount"><span>${esc(label)}</span><div><strong>${money(order.total)}</strong><button type="button" class="copy-btn" data-copy="${esc(order.total)}"><i class="fa fa-copy"></i> Salin</button></div></div>`;
    }
    function methodCard(order) {
      const s = settings || {qris:{}, bank:{accounts:[]}, cod:{}};
      if (order.paymentMethod === 'qris') return `<div class="checkout-card pay-card">
        <div class="checkout-card-head"><span class="checkout-card-icon"><i class="fa fa-qrcode"></i></span><div><h3>Bayar dengan QRIS</h3><p>Berlaku untuk semua e-wallet &amp; aplikasi m-banking.</p></div></div>
        <div class="qris-wrap">
          <figure class="qris-frame">
            <div class="qris-frame-top"><strong>QRIS</strong><span>QR Code Standar Pembayaran Nasional</span></div>
            <img src="${esc(s.qris.image || 'img/qris.png')}" alt="Kode QRIS ${esc(s.qris.merchantName || 'Falstore')}" width="260" height="260">
            <figcaption>${esc(s.qris.merchantName || 'Falstore')}</figcaption>
          </figure>
          <div class="qris-info">
            ${amountBlock(order)}
            <p class="pay-warn"><i class="fa fa-exclamation-triangle"></i> Ketik nominal <b>persis ${money(order.total)}</b> saat membayar agar mudah diverifikasi.</p>
            <a class="btn-outline" href="${esc(s.qris.image || 'img/qris.png')}" download="QRIS-Falstore-pesanan-${esc(order.orderId)}.png"><i class="fa fa-download"></i> Unduh gambar QRIS</a>
          </div>
        </div>
        <ol class="pay-steps">
          <li>Buka aplikasi e-wallet atau m-banking, pilih menu <b>Scan / Bayar QRIS</b>.</li>
          <li>Scan kode di atas (atau unggah gambar QRIS yang sudah diunduh).</li>
          <li>Pastikan nama merchant <b>${esc(s.qris.merchantName || 'Falstore')}</b>, lalu masukkan nominal <b>${money(order.total)}</b>.</li>
          <li>Selesaikan pembayaran dan simpan screenshot bukti bayar.</li>
          <li>Unggah bukti pembayaran di bawah ini.</li>
        </ol>
      </div>`;
      if (order.paymentMethod === 'bank') return `<div class="checkout-card pay-card">
        <div class="checkout-card-head"><span class="checkout-card-icon"><i class="fa fa-university"></i></span><div><h3>Transfer Bank</h3><p>Transfer ke salah satu rekening resmi Falstore berikut.</p></div></div>
        ${amountBlock(order, 'Jumlah transfer')}
        <div class="bank-list">${(s.bank.accounts || []).map(a => `<div class="bank-item"><div class="bank-logo">${esc(a.bank.slice(0, 4).toUpperCase())}</div><div class="bank-detail"><small>${esc(a.bank)}</small><strong>${esc(a.number)}</strong><span>a.n. ${esc(a.holder)}</span></div><button type="button" class="copy-btn" data-copy="${esc(a.number.replace(/[\s.-]/g, ''))}"><i class="fa fa-copy"></i> Salin</button></div>`).join('') || '<p class="checkout-alert is-warning">Rekening belum diatur penjual. Hubungi penjual sebelum membayar.</p>'}</div>
        <div class="pay-ref"><span>Berita / catatan transfer</span><div><strong>FALSTORE ${esc(order.orderId)}</strong><button type="button" class="copy-btn" data-copy="FALSTORE ${esc(order.orderId)}"><i class="fa fa-copy"></i> Salin</button></div></div>
        <ol class="pay-steps">
          <li>Transfer <b>tepat ${money(order.total)}</b> melalui ATM, m-banking, atau internet banking.</li>
          <li>Tulis <b>FALSTORE ${esc(order.orderId)}</b> di berita transfer.</li>
          <li>Simpan bukti transfer lalu unggah di bawah ini.</li>
        </ol>
      </div>`;
      return `<div class="checkout-card pay-card">
        <div class="checkout-card-head"><span class="checkout-card-icon"><i class="fa fa-money"></i></span><div><h3>Bayar di Tempat (COD)</h3><p>Tidak perlu membayar sekarang.</p></div></div>
        ${amountBlock(order, 'Siapkan uang tunai')}
        <div class="cod-note"><i class="fa fa-info-circle"></i><p>${esc(s.cod.note || 'Siapkan uang pas saat kurir tiba.')}</p></div>
        <ol class="pay-steps">
          <li>Penjual mengonfirmasi pesanan dan mengemas barang.</li>
          <li>Kurir mengantar paket ke alamat Anda.</li>
          <li>Periksa paket, lalu bayar <b>${money(order.total)}</b> kepada kurir.</li>
        </ol>
      </div>`;
    }
    function proofCard(order) {
      const p = order.payment;
      if (!['qris','bank'].includes(order.paymentMethod) || order.status !== 'pending' || !['pending','review'].includes(p.status)) return '';
      return `<div class="checkout-card proof-card" id="proof-card">
        <div class="checkout-card-head"><span class="checkout-card-icon"><i class="fa fa-file-image-o"></i></span><div><h3>${p.hasProof ? 'Bukti Pembayaran' : 'Unggah Bukti Pembayaran'}</h3><p>${p.hasProof ? 'Ganti bukti jika ada yang salah.' : 'Wajib agar pembayaran bisa diverifikasi.'}</p></div></div>
        ${p.hasProof ? `<div class="proof-current"><a href="#" id="proof-open" title="Lihat bukti"><img id="proof-image" alt="Bukti pembayaran pesanan ${esc(order.orderId)}"></a><div><strong><i class="fa fa-check-circle"></i> Bukti terkirim</strong><p>Diunggah ${esc(dateTime(p.proofUploadedAt))}. Verifikasi biasanya selesai dalam 1×24 jam.</p></div></div>` : ''}
        <form id="proof-form" novalidate>
          <label class="dropzone" for="proof-file">
            <input id="proof-file" type="file" name="proof" accept="image/jpeg,image/png,image/webp">
            <img id="proof-preview" alt="Pratinjau bukti" hidden>
            <span class="dropzone-empty"><i class="fa fa-cloud-upload"></i><strong>Pilih screenshot atau foto bukti</strong><small>JPG, PNG, atau WEBP · maksimal 4 MB</small></span>
          </label>
          <button type="submit" class="primary-btn" id="proof-submit" disabled>${p.hasProof ? 'Ganti Bukti Pembayaran' : 'Kirim Bukti Pembayaran'}</button>
        </form>
      </div>`;
    }
    function actions(order) {
      const p = order.payment, list = [];
      if (order.status === 'pending' && ['pending','cod'].includes(p.status)) list.push('<button type="button" class="btn-outline is-danger" id="cancel-order"><i class="fa fa-times"></i> Batalkan pesanan</button>');
      if (settings?.whatsapp) list.push(`<a class="btn-outline" target="_blank" rel="noopener" href="https://wa.me/${esc(settings.whatsapp.replace(/^\+/, '').replace(/^0/, '62'))}?text=${encodeURIComponent('Halo Falstore, saya ingin menanyakan pesanan #' + order.orderId)}"><i class="fa fa-whatsapp"></i> Hubungi penjual</a>`);
      list.push('<a class="btn-outline" href="account.html#account-orders"><i class="fa fa-list"></i> Riwayat pesanan</a>');
      list.push('<a class="btn-outline" href="store.html"><i class="fa fa-shopping-bag"></i> Belanja lagi</a>');
      return '<div class="pay-actions">' + list.join('') + '</div>';
    }
    function setSteps(order) {
      const checkout = document.querySelector('[data-step="checkout"]'), pay = document.querySelector('[data-step="pay"]');
      checkout.className = 'done'; pay.className = order.status === 'pending' && !['cod'].includes(order.payment.status) && order.payment.status !== 'review' ? 'current' : 'done';
      if (order.status === 'cancelled') pay.className = 'failed';
    }
    function tickCountdown() {
      const node = payView.querySelector('[data-countdown]'); if (!node) return;
      const left = new Date(node.dataset.countdown).getTime() - Date.now();
      if (left <= 0) { node.textContent = '00:00:00'; clearInterval(countdownTimer); setTimeout(() => poll(true), 1500); return; }
      const h = Math.floor(left / 3600000), m = Math.floor(left % 3600000 / 60000), s = Math.floor(left % 60000 / 1000);
      node.textContent = [h, m, s].map(n => String(n).padStart(2, '0')).join(':');
    }
    async function loadProofImage(order) {
      const img = payView.querySelector('#proof-image'); if (!img) return;
      try {
        const response = await fetch('/api/orders/' + encodeURIComponent(order.orderId) + '/proof', {headers:{Authorization:'Bearer ' + token}});
        if (!response.ok) throw Error();
        if (proofObjectUrl) URL.revokeObjectURL(proofObjectUrl);
        proofObjectUrl = URL.createObjectURL(await response.blob());
        img.src = proofObjectUrl;
        payView.querySelector('#proof-open').onclick = event => { event.preventDefault(); window.open(proofObjectUrl, '_blank', 'noopener'); };
      } catch { img.closest('a').hidden = true; }
    }
    async function shrinkImage(file) {
      if (file.size <= 1.5 * 1024 * 1024 || !/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
      try {
        const bitmap = await createImageBitmap(file), scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas'); canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
        return blob && blob.size < file.size ? new File([blob], 'bukti.jpg', {type:'image/jpeg'}) : file;
      } catch { return file; }
    }
    function bindPaymentView(order) {
      const form = payView.querySelector('#proof-form');
      if (form) {
        const input = form.querySelector('#proof-file'), preview = form.querySelector('#proof-preview'), submit = form.querySelector('#proof-submit');
        let file = null;
        input.addEventListener('change', async () => {
          file = input.files[0] || null; submit.disabled = !file;
          if (!file) { preview.hidden = true; form.classList.remove('has-file'); return; }
          if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { say('Bukti harus berupa gambar JPG, PNG, atau WEBP.', 'danger'); submit.disabled = true; return; }
          preview.src = URL.createObjectURL(file); preview.hidden = false; form.classList.add('has-file');
          file = await shrinkImage(file);
          if (file.size > 4 * 1024 * 1024) { say('Ukuran bukti maksimal 4 MB. Gunakan screenshot agar lebih kecil.', 'danger'); submit.disabled = true; }
        });
        form.addEventListener('submit', async event => {
          event.preventDefault(); if (!file || busy) return;
          busy = true; submit.disabled = true; submit.innerHTML = '<i class="fa fa-spinner fa-spin"></i> Mengunggah…';
          try {
            const data = new FormData(); data.append('proof', file, file.name || 'bukti.jpg');
            const updated = await api('/api/orders/' + encodeURIComponent(order.orderId) + '/proof', {method:'POST', body:data});
            say('Bukti pembayaran terkirim. Kami akan memberi tahu status verifikasi di halaman ini.', 'success');
            render(updated, true);
          } catch (error) { say(error.message, 'danger'); submit.disabled = false; submit.textContent = 'Kirim Bukti Pembayaran'; }
          finally { busy = false; }
        });
      }
      payView.querySelector('#cancel-order')?.addEventListener('click', async event => {
        if (!confirm('Batalkan pesanan #' + order.orderId + '? Stok akan dikembalikan dan tindakan ini tidak dapat diurungkan.')) return;
        const btn = event.currentTarget; btn.disabled = true;
        try { render(await api('/api/orders/' + encodeURIComponent(order.orderId) + '/cancel', {method:'POST', body:'{}'}), true); say('Pesanan dibatalkan.', 'info'); }
        catch (error) { say(error.message, 'danger'); btn.disabled = false; }
      });
      loadProofImage(order);
    }
    function render(order, force = false) {
      const json = JSON.stringify(order);
      if (!force && json === lastOrderJson) return;
      if (!force && payView.querySelector('#proof-form.has-file')) return; // jangan ganggu pengguna yang sedang memilih file
      lastOrderJson = json; currentOrder = order; orderId = String(order.orderId);
      formView.hidden = true; payView.hidden = false;
      const v = view(order), p = order.payment;
      setSteps(order);
      document.querySelector('.breadcrumb-header').textContent = 'Pesanan #' + order.orderId;
      payView.innerHTML = `
        <div class="col-md-7">
          <div class="pay-status is-${v.tone}">
            <span class="pay-status-icon"><i class="fa ${v.icon}"></i></span>
            <div class="pay-status-text"><h2>${esc(v.title)}</h2><p>${esc(v.text)}</p></div>
            ${v.countdown ? `<div class="pay-countdown"><small>Sisa waktu</small><strong data-countdown="${esc(v.countdown)}">--:--:--</strong><span>s.d. ${esc(dateTime(v.countdown))}</span></div>` : ''}
          </div>
          ${p.note && p.status === 'pending' ? `<div class="checkout-alert is-danger"><strong>Bukti sebelumnya ditolak:</strong> ${esc(p.note)}</div>` : ''}
          ${order.status === 'pending' || (order.paymentMethod === 'cod' && ['processing','shipped'].includes(order.status)) ? methodCard(order) : ''}
          ${proofCard(order)}
          ${order.carrier || order.trackingNumber ? `<div class="checkout-card"><div class="checkout-card-head"><span class="checkout-card-icon"><i class="fa fa-truck"></i></span><div><h3>Informasi Pengiriman</h3><p>Kurir: <b>${esc(order.carrier || '—')}</b> · No. resi: <b>${esc(order.trackingNumber || '—')}</b></p></div>${order.trackingNumber ? `<button type="button" class="copy-btn" data-copy="${esc(order.trackingNumber)}"><i class="fa fa-copy"></i> Salin resi</button>` : ''}</div></div>` : ''}
          ${actions(order)}
        </div>
        <div class="col-md-5">
          <div class="order-details checkout-sticky">
            <div class="order-head"><div><small>Nomor pesanan</small><h3>#${esc(order.orderId)}</h3></div><span class="method-chip"><i class="fa ${METHOD_META[order.paymentMethod]?.icon || 'fa-credit-card'}"></i> ${esc(order.paymentMethodLabel || order.paymentMethod)}</span></div>
            <div class="order-summary">
              <div class="order-products">${(order.items || []).map(item => `<div class="order-col"><div>${esc(item.quantity)} × ${esc(item.name)}</div><div>${money(item.price * item.quantity)}</div></div>`).join('')}</div>
              <div class="order-col"><div>Pengiriman</div><div><strong>GRATIS</strong></div></div>
              <div class="order-col"><div><strong>TOTAL</strong></div><div><strong class="order-total">${money(order.total)}</strong></div></div>
            </div>
            <div class="ship-to"><h4><i class="fa fa-map-marker"></i> Dikirim ke</h4><p><b>${esc(order.customerName)}</b> · ${esc(order.telephone)}<br>${esc(order.address)}, ${esc(order.city)} ${esc(order.zipCode)}</p>${order.notes ? `<p class="muted">Catatan: ${esc(order.notes)}</p>` : ''}</div>
            <h4 class="timeline-title">Status pesanan</h4>
            ${timeline(order)}
          </div>
        </div>`;
      bindPaymentView(order);
      clearInterval(countdownTimer);
      if (v.countdown) { tickCountdown(); countdownTimer = setInterval(tickCountdown, 1000); }
      clearTimeout(pollTimer);
      if (!['cancelled','completed'].includes(order.status)) pollTimer = setTimeout(() => poll(), 20000);
    }
    async function poll(force = false) {
      if (!orderId || document.hidden && !force) { clearTimeout(pollTimer); pollTimer = setTimeout(() => poll(), 20000); return; }
      try { render(await api('/api/orders/' + encodeURIComponent(orderId))); }
      catch (error) {
        if (error.status === 404) { formView.hidden = true; payView.hidden = false; payView.innerHTML = '<div class="col-md-12"><div class="pay-status is-danger"><span class="pay-status-icon"><i class="fa fa-search"></i></span><div class="pay-status-text"><h2>Pesanan tidak ditemukan</h2><p>Pastikan Anda masuk dengan akun yang membuat pesanan ini.</p></div></div><div class="pay-actions"><a class="btn-outline" href="account.html">Ke akun saya</a></div></div>'; return; }
        say(error.message, 'danger'); clearTimeout(pollTimer); pollTimer = setTimeout(() => poll(), 30000);
      }
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden && orderId) poll(true); });

    // ---------- Buat pesanan ----------
    button.addEventListener('click', async event => {
      event.preventDefault(); if (busy) return;
      if (!token) { say('Silakan <a href="account.html">masuk atau daftar</a> terlebih dahulu. Keranjang Anda tetap tersimpan.', 'warning', true); return; }
      if (!sameAccount()) { quoteReady = false; say('Akun berubah. Muat ulang halaman sebelum melanjutkan.', 'danger'); return; }
      if (quotedSnapshot !== cartSnapshot(window.FalstoreStorage.getCart())) { quoteReady = false; refreshQuote(); say('Keranjang berubah. Periksa kembali ringkasan pesanan.', 'warning'); return; }
      if (!cart.length) { say('Keranjang masih kosong.', 'warning'); return; }
      if (!quoteReady || quoteBusy) { say('Tunggu pembaruan harga dan stok sebelum melanjutkan.', 'info'); refreshQuote(); return; }
      const invalid = [...document.querySelectorAll('.billing-details input:not([type=hidden])')].find(input => !input.checkValidity());
      if (invalid) { invalid.reportValidity(); invalid.focus(); return; }
      const method = selectedMethod();
      if (!method) { say('Pilih metode pembayaran terlebih dahulu.', 'warning'); methodBox.scrollIntoView({block:'center', behavior:'smooth'}); return; }
      if (!$('#terms').checked) { say('Centang konfirmasi bahwa pesanan dan alamat sudah benar.', 'warning'); $('#terms').focus(); return; }
      const value = name => document.querySelector(`.billing-details [name="${name}"]`)?.value.trim() || '';
      let requestId = localStorage.getItem(storageKey); if (!requestId) { requestId = crypto.randomUUID(); localStorage.setItem(storageKey, requestId); }
      const body = {requestId, customerName:(value('first-name') + ' ' + value('last-name')).trim(), email:value('email'), address:value('address'), city:value('city'), country:value('country') || 'Indonesia', zipCode:value('zip-code'), telephone:value('tel'), notes:$('#f-notes').value || '', paymentMethod:method, items:cart.map(p => ({id:Number(p.id), quantity:Number(p.qty)}))};
      try { localStorage.setItem('falstore-shipping:' + (user?.id || 'guest'), JSON.stringify({first:value('first-name'), last:value('last-name'), tel:body.telephone, address:body.address, city:body.city, zip:body.zipCode})); } catch {}
      busy = true; button.setAttribute('aria-disabled','true'); button.innerHTML = '<i class="fa fa-spinner fa-spin"></i> Membuat pesanan…'; say('');
      try {
        const order = await api('/api/orders', {method:'POST', body:JSON.stringify(body)});
        if (!sameAccount()) { say('Pesanan tersimpan pada akun sebelumnya. Muat ulang dan buka riwayat akun tersebut.', 'warning'); return; }
        window.FalstoreStorage.removePurchased(body.items, scope);
        window.FalstoreAnalytics?.trackPurchase(order);
        localStorage.removeItem(storageKey);
        history.replaceState(null, '', 'checkout.html?order=' + encodeURIComponent(order.orderId));
        busy = false;
        render(order, true);
        say(method === 'cod' ? 'Pesanan berhasil dibuat! Kami akan segera mengonfirmasi pesanan COD Anda.' : 'Pesanan berhasil dibuat! Selesaikan pembayaran di bawah ini.', 'success');
        window.scrollTo({top: document.querySelector('.checkout-steps').getBoundingClientRect().top + scrollY - 20, behavior:'smooth'});
      } catch (error) {
        say(error.message, 'danger');
        if (error.status === 409 && /requestId/.test(error.message)) localStorage.removeItem(storageKey);
      } finally { busy = false; button.removeAttribute('aria-disabled'); button.textContent = 'Buat Pesanan'; }
    });

    // ---------- Inisialisasi ----------
    if (user) {
      $('#f-email').value = user.email || '';
      let saved = null; try { saved = JSON.parse(localStorage.getItem('falstore-shipping:' + user.id) || 'null'); } catch {}
      $('#f-first-name').value = saved?.first || user.name || '';
      if (saved) { $('#f-last-name').value = saved.last || ''; $('#f-tel').value = saved.tel || ''; $('#f-address').value = saved.address || ''; $('#f-city').value = saved.city || ''; $('#f-zip').value = saved.zip || ''; }
    }
    window.addEventListener('pagehide', () => { clearTimeout(pollTimer); clearInterval(countdownTimer); });
    if (orderId) {
      formView.hidden = true;
      if (!token) { say('Silakan <a href="account.html">masuk</a> untuk membuka pesanan ini.', 'warning', true); return; }
      payView.hidden = false; payView.innerHTML = '<div class="col-md-12"><p class="muted">Memuat pesanan…</p></div>';
      loadSettings().finally(() => poll(true));
    } else {
      $('.order-products').innerHTML = '<p class="muted">Memuat harga terbaru…</p>';
      if (!token) say('Anda belum masuk. <a href="account.html">Masuk atau daftar</a> untuk membuat pesanan — keranjang tetap tersimpan.', 'info', true);
      loadSettings();
      refreshQuote();
      const quoteTimer = setInterval(() => { if (!document.hidden) refreshQuote(); }, 30000);
      window.addEventListener('focus', refreshQuote);
      window.addEventListener('storage', () => { if (!orderId) { quoteReady = false; button.setAttribute('aria-disabled','true'); refreshQuote(); } });
      window.addEventListener('pagehide', () => clearInterval(quoteTimer));
    }
  });
})();
