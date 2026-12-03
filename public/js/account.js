/* Halaman Akun Saya Falstore: masuk/daftar + dashboard profil pelanggan.
   Hanya memakai API yang sudah ada: /api/auth/*, /api/orders, /api/products, /api/payment-methods. */
(function () {
  'use strict';
  const fmt = new Intl.NumberFormat('id-ID');
  const money = v => 'Rp' + fmt.format(Number(v) || 0);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const dateLong = v => v ? new Date(v).toLocaleDateString('id-ID', {day:'numeric', month:'long', year:'numeric'}) : '—';
  const dateTime = v => v ? new Date(v).toLocaleString('id-ID', {day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'}) : '—';
  const readJSON = (key, fallback) => { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ?? fallback; } catch { return fallback; } };
  const METHOD = {qris:['fa-qrcode','QRIS'], bank:['fa-university','Transfer Bank'], cod:['fa-money','COD']};
  const TIERS = [{name:'Bronze', min:0, icon:'fa-certificate'}, {name:'Silver', min:5000000, icon:'fa-star-half-o'}, {name:'Gold', min:20000000, icon:'fa-star'}, {name:'Platinum', min:50000000, icon:'fa-diamond'}];

  // Kelompok status untuk filter & statistik.
  function group(order) {
    const p = order.payment || {};
    if (order.status === 'cancelled') return 'cancelled';
    if (order.status === 'completed') return 'completed';
    if (order.status === 'shipped') return 'shipped';
    if (order.status === 'processing' || order.status === 'paid') return 'processing';
    if (p.status === 'review' || p.status === 'cod') return 'verifying';
    if (p.status === 'pending') return 'unpaid';
    return 'verifying';
  }
  const GROUPS = {
    all:['Semua','fa-list'], unpaid:['Belum bayar','fa-clock-o'], verifying:['Menunggu konfirmasi','fa-hourglass-half'],
    processing:['Dikemas','fa-cube'], shipped:['Dikirim','fa-truck'], completed:['Selesai','fa-check-circle'], cancelled:['Dibatalkan','fa-times-circle'],
  };
  function badge(order) {
    const p = order.payment || {}, g = group(order);
    if (g === 'cancelled') return ['danger', p.status === 'expired' ? 'Kedaluwarsa' : 'Dibatalkan'];
    if (g === 'completed') return ['success','Selesai'];
    if (g === 'shipped') return ['success','Dikirim'];
    if (g === 'processing') return ['info', order.status === 'paid' ? 'Lunas · Menunggu dikemas' : 'Dikemas'];
    if (p.status === 'cod') return ['dark','COD · Menunggu konfirmasi'];
    if (p.status === 'review') return ['info','Bukti sedang diverifikasi'];
    if (p.status === 'pending') return ['warning','Menunggu pembayaran'];
    return ['warning','Perlu pemeriksaan'];
  }
  function progress(order) {
    const cod = order.paymentMethod === 'cod';
    const steps = cod ? ['Dibuat','Dikonfirmasi','Dikirim','Selesai'] : ['Dibuat','Dibayar','Dikemas','Dikirim','Selesai'];
    const idx = order.status === 'cancelled' ? -1 : (cod ? {pending:0, processing:1, shipped:2, completed:3} : {pending:0, paid:1, processing:2, shipped:3, completed:4})[order.status] ?? 0;
    if (idx < 0) return '<div class="mini-progress is-cancelled"><span style="width:100%"></span></div>';
    return `<div class="mini-steps">${steps.map((s, i) => `<span class="${i <= idx ? 'done' : ''}">${esc(s)}</span>`).join('')}</div><div class="mini-progress"><span style="width:${Math.round(idx / (steps.length - 1) * 100)}%"></span></div>`;
  }

  document.addEventListener('DOMContentLoaded', () => {
    const root = document.querySelector('#account-root');
    const Auth = window.FalstoreAuth;
    const user = Auth.user;
    if (!Auth.token || !user) return renderAuth();
    renderDashboard(user);

    // ================= Masuk / Daftar =================
    function renderAuth(initialTab) {
      const tab = initialTab || (location.hash === '#daftar' ? 'register' : location.hash === '#lupa-sandi' ? 'forgot' : 'login');
      document.title = 'Masuk atau Daftar | Falstore';
      root.innerHTML = `
      <div class="auth-shell">
        <aside class="auth-aside">
          <div class="auth-aside-inner">
            <span class="auth-kicker">Falstore Member</span>
            <h2>Belanja elektronik jadi lebih tenang.</h2>
            <p>Satu akun untuk memantau pesanan, menyimpan alamat, dan menyelesaikan pembayaran kapan saja.</p>
            <ul class="auth-benefits">
              <li><i class="fa fa-truck"></i><div><strong>Lacak pesanan</strong><span>Status dibayar, dikemas, dikirim — lengkap dengan nomor resi.</span></div></li>
              <li><i class="fa fa-qrcode"></i><div><strong>QRIS, Transfer Bank &amp; COD</strong><span>Pilih cara bayar yang paling nyaman.</span></div></li>
              <li><i class="fa fa-heart"></i><div><strong>Wishlist &amp; keranjang tersimpan</strong><span>Produk favorit tidak hilang saat pindah halaman.</span></div></li>
              <li><i class="fa fa-shield"></i><div><strong>Gratis ongkir</strong><span>Untuk semua pesanan ke seluruh Indonesia.</span></div></li>
            </ul>
          </div>
        </aside>
        <section class="auth-panel">
          <div class="auth-tabs" role="tablist" ${tab === 'forgot' ? 'hidden' : ''}>
            <button type="button" role="tab" data-tab="login" aria-selected="${tab === 'login'}">Masuk</button>
            <button type="button" role="tab" data-tab="register" aria-selected="${tab === 'register'}">Daftar</button>
          </div>
          <p class="checkout-alert is-danger" id="auth-message" role="alert" hidden></p>
          <form id="login-form" class="auth-form" ${tab === 'login' ? '' : 'hidden'} novalidate>
            <h3>Selamat datang kembali 👋</h3>
            <p class="muted">Masuk untuk melanjutkan belanja dan melihat pesanan Anda.</p>
            <label class="field"><span>Email</span><div class="field-input"><i class="fa fa-envelope-o"></i><input class="input" type="email" name="email" autocomplete="email" placeholder="nama@email.com" required></div></label>
            <label class="field"><span class="field-label-row">Kata sandi <button type="button" class="link-btn forgot-link" data-forgot>Lupa kata sandi?</button></span><div class="field-input"><i class="fa fa-lock"></i><input class="input" type="password" name="password" autocomplete="current-password" placeholder="Kata sandi Anda" required><button type="button" class="toggle-pass" aria-label="Tampilkan kata sandi"><i class="fa fa-eye"></i></button></div></label>
            <button class="primary-btn auth-submit" type="submit">Masuk</button>
            <p class="auth-switch">Belum punya akun? <button type="button" class="link-btn" data-tab="register">Daftar gratis</button></p>
          </form>
          <form id="register-form" class="auth-form" ${tab === 'register' ? '' : 'hidden'} novalidate>
            <h3>Buat akun baru</h3>
            <p class="muted">Hanya butuh 30 detik. Gratis selamanya.</p>
            <label class="field"><span>Nama lengkap</span><div class="field-input"><i class="fa fa-user-o"></i><input class="input" type="text" name="name" autocomplete="name" placeholder="Nama sesuai penerima paket" required maxlength="100"></div></label>
            <label class="field"><span>Email</span><div class="field-input"><i class="fa fa-envelope-o"></i><input class="input" type="email" name="email" autocomplete="email" placeholder="nama@email.com" required></div></label>
            <label class="field"><span>Kata sandi</span><div class="field-input"><i class="fa fa-lock"></i><input class="input" type="password" name="password" autocomplete="new-password" placeholder="Minimal 8 karakter" minlength="8" required><button type="button" class="toggle-pass" aria-label="Tampilkan kata sandi"><i class="fa fa-eye"></i></button></div></label>
            <div class="pass-meter" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
            <p class="pass-hint muted">Gunakan kombinasi huruf besar, angka, dan simbol agar lebih aman.</p>
            <button class="primary-btn auth-submit" type="submit">Daftar Sekarang</button>
            <p class="auth-switch">Sudah punya akun? <button type="button" class="link-btn" data-tab="login">Masuk</button></p>
          </form>
          <div id="forgot-view" class="auth-form" ${tab === 'forgot' ? '' : 'hidden'}>
            <button type="button" class="link-btn back-link" data-tab="login"><i class="fa fa-angle-left"></i> Kembali ke Masuk</button>
            <ol class="forgot-steps"><li class="current" data-fstep="1"><span>1</span>Email</li><li data-fstep="2"><span>2</span>Kode OTP</li><li data-fstep="3"><span>3</span>Sandi baru</li></ol>
            <form id="forgot-email" novalidate>
              <h3>Lupa kata sandi?</h3>
              <p class="muted">Masukkan email akun Anda. Kami akan mengirim <b>kode OTP 6 angka</b> ke email tersebut.</p>
              <label class="field"><span>Email</span><div class="field-input"><i class="fa fa-envelope-o"></i><input class="input" type="email" name="email" autocomplete="email" placeholder="nama@email.com" required></div></label>
              <button class="primary-btn auth-submit" type="submit">Kirim Kode OTP</button>
            </form>
            <form id="forgot-code" novalidate hidden>
              <h3>Masukkan kode OTP</h3>
              <p class="muted">Kode dikirim ke <b data-sent-to></b>. Cek juga folder <b>Spam/Promosi</b>. Berlaku 10 menit.</p>
              <div class="otp-boxes" role="group" aria-label="Kode OTP 6 angka">${Array.from({length:6}, (_, i) => `<input class="otp-box" inputmode="numeric" autocomplete="${i ? 'off' : 'one-time-code'}" maxlength="1" aria-label="Angka ${i + 1}" pattern="[0-9]">`).join('')}</div>
              <button class="primary-btn auth-submit" type="submit">Verifikasi Kode</button>
              <p class="auth-switch">Tidak menerima kode? <button type="button" class="link-btn" id="resend-otp" disabled>Kirim ulang</button> <span class="muted" id="resend-timer"></span></p>
              <p class="auth-switch"><button type="button" class="link-btn" id="change-email">Ganti email</button></p>
            </form>
            <form id="forgot-pass" novalidate hidden>
              <h3>Buat kata sandi baru</h3>
              <p class="muted">Gunakan kata sandi yang berbeda dari sebelumnya. Setelah disimpan, semua perangkat lain akan otomatis keluar.</p>
              <label class="field"><span>Kata sandi baru</span><div class="field-input"><i class="fa fa-lock"></i><input class="input" type="password" name="password" autocomplete="new-password" placeholder="Minimal 8 karakter" minlength="8" maxlength="72" required><button type="button" class="toggle-pass" aria-label="Tampilkan kata sandi"><i class="fa fa-eye"></i></button></div></label>
              <div class="pass-meter" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
              <label class="field"><span>Ulangi kata sandi baru</span><div class="field-input"><i class="fa fa-lock"></i><input class="input" type="password" name="confirm" autocomplete="new-password" placeholder="Ketik ulang kata sandi" minlength="8" maxlength="72" required></div></label>
              <button class="primary-btn auth-submit" type="submit">Simpan &amp; Masuk</button>
            </form>
          </div>
        </section>
      </div>`;
      const msg = root.querySelector('#auth-message');
      const say = t => { msg.hidden = !t; msg.className = 'checkout-alert is-danger'; msg.textContent = t || ''; };
      const show = name => {
        root.querySelectorAll('[role=tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
        root.querySelector('.auth-tabs').hidden = name === 'forgot';
        root.querySelector('#login-form').hidden = name !== 'login';
        root.querySelector('#register-form').hidden = name !== 'register';
        root.querySelector('#forgot-view').hidden = name !== 'forgot';
        history.replaceState(null, '', name === 'register' ? '#daftar' : name === 'forgot' ? '#lupa-sandi' : location.pathname);
        say('');
        root.querySelector(name === 'forgot' ? '#forgot-view form:not([hidden]) input' : `#${name}-form input`)?.focus();
      };
      root.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => show(b.dataset.tab)));
      root.querySelectorAll('.toggle-pass').forEach(b => b.addEventListener('click', () => {
        const input = b.parentElement.querySelector('input'), visible = input.type === 'text';
        input.type = visible ? 'password' : 'text';
        b.innerHTML = `<i class="fa fa-eye${visible ? '' : '-slash'}"></i>`;
        b.setAttribute('aria-label', visible ? 'Tampilkan kata sandi' : 'Sembunyikan kata sandi');
      }));
      const reg = root.querySelector('#register-form');
      root.querySelectorAll('.pass-meter').forEach(meter => meter.closest('form').elements.password.addEventListener('input', e => {
        const v = e.target.value; let score = 0;
        if (v.length >= 8) score++; if (/[A-Z]/.test(v) && /[a-z]/.test(v)) score++; if (/\d/.test(v)) score++; if (/[^A-Za-z0-9]/.test(v) || v.length >= 12) score++;
        meter.dataset.score = v ? score : 0;
      }));
      async function submit(form, path, redirect) {
        const invalid = [...form.elements].find(el => el.willValidate && !el.checkValidity());
        if (invalid) { invalid.reportValidity(); return; }
        const button = form.querySelector('.auth-submit'), label = button.textContent;
        button.disabled = true; button.innerHTML = '<i class="fa fa-spinner fa-spin"></i> Memproses…'; say('');
        try {
          const payload = await fetch(path, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(Object.fromEntries(new FormData(form)))}).then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw Error(d.error || 'Permintaan gagal.'); return d; });
          Auth.setSession(payload);
          go(payload.user.role === 'admin' ? 'admin.html' : (redirect || 'account.html'));
        } catch (error) { say(error.message); button.disabled = false; button.textContent = label; }
      }
      // Pindah halaman. Jika tujuannya halaman ini juga (mis. account.html#ringkasan), muat ulang agar dashboard tampil.
      function go(target) {
        const url = new URL(target, location.href);
        if (url.origin !== location.origin) return location.assign('account.html');
        if (url.pathname === location.pathname) { history.replaceState(null, '', url.pathname + url.hash); location.reload(); }
        else location.assign(url.pathname + url.search + url.hash);
      }
      // ---------- Lupa kata sandi ----------
      const fv = root.querySelector('#forgot-view'), fEmail = fv.querySelector('#forgot-email'), fCode = fv.querySelector('#forgot-code'), fPass = fv.querySelector('#forgot-pass');
      const boxes = [...fCode.querySelectorAll('.otp-box')];
      const forgot = {email: '', code: '', timer: null};
      const post = (path, body) => fetch(path, {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)}).then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(Error(d.error || 'Permintaan gagal.'), {status: r.status}); return d; });
      const sayOk = t => { msg.hidden = false; msg.className = 'checkout-alert is-success'; msg.textContent = t; };
      const sayErr = t => { msg.hidden = !t; msg.className = 'checkout-alert is-danger'; msg.textContent = t || ''; };
      function step(n) {
        fEmail.hidden = n !== 1; fCode.hidden = n !== 2; fPass.hidden = n !== 3;
        fv.querySelectorAll('[data-fstep]').forEach(li => { const k = Number(li.dataset.fstep); li.className = k < n ? 'done' : k === n ? 'current' : ''; });
        (n === 2 ? boxes[0] : (n === 1 ? fEmail : fPass).querySelector('input'))?.focus();
      }
      function countdown(seconds) {
        const btn = fCode.querySelector('#resend-otp'), label = fCode.querySelector('#resend-timer');
        clearInterval(forgot.timer); let left = seconds; btn.disabled = true;
        const tick = () => { if (left <= 0) { clearInterval(forgot.timer); btn.disabled = false; label.textContent = ''; return; } label.textContent = `(${left} dtk)`; left--; };
        tick(); forgot.timer = setInterval(tick, 1000);
      }
      async function busyBtn(form, text, action) {
        const b = form.querySelector('.auth-submit'), old = b.innerHTML; b.disabled = true; b.innerHTML = `<i class="fa fa-spinner fa-spin"></i> ${text}`;
        try { await action(); } catch (e) { sayErr(e.message); } finally { b.disabled = false; b.innerHTML = old; }
      }
      async function sendCode(form) {
        const data = await post('/api/auth/forgot', {email: forgot.email});
        sayOk(data.message); fCode.querySelector('[data-sent-to]').textContent = forgot.email;
        boxes.forEach(x => { x.value = ''; }); step(2); countdown(data.resendIn || 60);
      }
      root.querySelectorAll('[data-forgot]').forEach(b => b.addEventListener('click', () => {
        const typed = root.querySelector('#login-form [name=email]').value.trim();
        if (typed) fEmail.elements.email.value = typed;
        show('forgot'); step(1);
      }));
      fEmail.addEventListener('submit', e => {
        e.preventDefault(); const input = fEmail.elements.email;
        if (!input.checkValidity()) { input.reportValidity(); return; }
        forgot.email = input.value.trim().toLowerCase();
        busyBtn(fEmail, 'Mengirim…', () => sendCode(fEmail));
      });
      fCode.querySelector('#resend-otp').addEventListener('click', e => { e.currentTarget.disabled = true; sendCode(fCode).catch(err => { sayErr(err.message); e.target.disabled = false; }); });
      fCode.querySelector('#change-email').addEventListener('click', () => { sayErr(''); step(1); });
      boxes.forEach((box, i) => {
        box.addEventListener('input', () => { box.value = box.value.replace(/\D/g, '').slice(-1); if (box.value && boxes[i + 1]) boxes[i + 1].focus(); if (boxes.every(x => x.value)) fCode.requestSubmit(); });
        box.addEventListener('keydown', e => { if (e.key === 'Backspace' && !box.value && boxes[i - 1]) { boxes[i - 1].focus(); boxes[i - 1].value = ''; } if (e.key === 'ArrowLeft' && boxes[i - 1]) boxes[i - 1].focus(); if (e.key === 'ArrowRight' && boxes[i + 1]) boxes[i + 1].focus(); });
        box.addEventListener('paste', e => { const digits = (e.clipboardData.getData('text') || '').replace(/\D/g, '').slice(0, 6); if (!digits) return; e.preventDefault(); digits.split('').forEach((d, k) => { if (boxes[k]) boxes[k].value = d; }); (boxes[digits.length] || boxes[5]).focus(); if (digits.length === 6) fCode.requestSubmit(); });
      });
      fCode.addEventListener('submit', e => {
        e.preventDefault(); const code = boxes.map(x => x.value).join('');
        if (!/^\d{6}$/.test(code)) { sayErr('Masukkan 6 angka kode OTP.'); boxes.find(x => !x.value)?.focus(); return; }
        busyBtn(fCode, 'Memeriksa…', async () => {
          try { await post('/api/auth/forgot/verify', {email: forgot.email, code}); }
          catch (err) { boxes.forEach(x => { x.value = ''; }); boxes[0].focus(); fCode.querySelector('.otp-boxes').classList.add('shake'); setTimeout(() => fCode.querySelector('.otp-boxes').classList.remove('shake'), 500); throw err; }
          forgot.code = code; sayOk('Kode benar. Silakan buat kata sandi baru.'); step(3);
        });
      });
      fPass.addEventListener('submit', e => {
        e.preventDefault(); const f = fPass.elements;
        if (!f.password.checkValidity()) { f.password.reportValidity(); return; }
        if (f.password.value !== f.confirm.value) { sayErr('Konfirmasi kata sandi tidak sama.'); f.confirm.focus(); return; }
        busyBtn(fPass, 'Menyimpan…', async () => {
          try {
            const payload = await post('/api/auth/reset', {email: forgot.email, code: forgot.code, password: f.password.value});
            Auth.setSession(payload); sayOk('Kata sandi berhasil diubah. Mengalihkan…');
            setTimeout(() => go(payload.user.role === 'admin' ? 'admin.html' : 'account.html'), 700);
          } catch (err) { if ([410, 429].includes(err.status) || /OTP/.test(err.message)) { step(2); } throw err; }
        });
      });
      if (tab === 'forgot') step(1);
      root.querySelector('#login-form').addEventListener('submit', e => { e.preventDefault(); submit(e.currentTarget, '/api/auth/login', new URLSearchParams(location.search).get('next')); });
      reg.addEventListener('submit', e => { e.preventDefault(); submit(reg, '/api/auth/register', 'account.html#ringkasan'); });
      if (tab === 'register') root.querySelector('#register-form input')?.focus();
    }

    // ================= Dashboard profil =================
    function renderDashboard(current) {
      document.title = 'Akun Saya | Falstore';
      const shippingKey = 'falstore-shipping:' + current.id;
      const state = {user: current, orders: null, products: new Map(), settings: null, filter: 'all', search: ''};
      const initials = (current.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
      root.innerHTML = `
      <section class="profile-hero">
        <div class="profile-id">
          <div class="profile-avatar" aria-hidden="true">${esc(initials)}</div>
          <div>
            <span class="profile-greet" id="greet">Halo,</span>
            <h2>${esc(current.name)}</h2>
            <p><i class="fa fa-envelope-o"></i> ${esc(current.email)} <span class="dot">•</span> <i class="fa fa-calendar-o"></i> Member sejak <span id="member-since">${esc(dateLong(current.createdAt))}</span></p>
          </div>
        </div>
        <div class="profile-tier" id="profile-tier"><small>Level member</small><strong><i class="fa fa-certificate"></i> —</strong><div class="tier-bar"><span></span></div><p>Memuat…</p></div>
      </section>
      ${current.role === 'admin' ? '<div class="checkout-alert is-info"><i class="fa fa-lock"></i> Anda masuk sebagai <b>admin</b>. <a href="admin.html">Buka Dashboard Admin →</a></div>' : ''}
      <div class="profile-stats" id="profile-stats">${['Total pesanan','Belum dibayar','Sedang diproses','Selesai','Total belanja'].map(l => `<div class="pstat is-loading"><span>${l}</span><strong>…</strong></div>`).join('')}</div>
      <div class="profile-layout">
        <nav class="profile-nav" aria-label="Menu akun">
          <a href="#ringkasan" data-view="ringkasan"><i class="fa fa-th-large"></i> Ringkasan</a>
          <a href="#pesanan" data-view="pesanan"><i class="fa fa-shopping-bag"></i> Pesanan Saya <em id="nav-orders"></em></a>
          <a href="#alamat" data-view="alamat"><i class="fa fa-map-marker"></i> Alamat Pengiriman</a>
          <a href="#wishlist" data-view="wishlist"><i class="fa fa-heart-o"></i> Wishlist <em id="nav-wish"></em></a>
          <a href="#akun" data-view="akun"><i class="fa fa-user-o"></i> Informasi Akun</a>
          <button type="button" id="logout-btn"><i class="fa fa-sign-out"></i> Keluar</button>
        </nav>
        <div class="profile-main" id="profile-main" tabindex="-1"></div>
      </div>`;
      const hour = new Date().getHours();
      root.querySelector('#greet').textContent = (hour < 11 ? 'Selamat pagi' : hour < 15 ? 'Selamat siang' : hour < 19 ? 'Selamat sore' : 'Selamat malam') + ',';
      root.querySelector('#logout-btn').addEventListener('click', () => {
        if (!confirm('Keluar dari akun Falstore di perangkat ini?')) return;
        Auth.clear(); location.href = 'account.html';
      });
      const main = root.querySelector('#profile-main');

      const wishlist = () => readJSON('falstore-wishlist:user-' + current.id, []);
      const cart = () => readJSON('falstore-cart:user-' + current.id, []);
      const views = {ringkasan: viewSummary, pesanan: viewOrders, alamat: viewAddress, wishlist: viewWishlist, akun: viewAccount};
      function route() {
        const name = (location.hash || '#ringkasan').slice(1).split('?')[0];
        const view = views[name] ? name : (name === 'account-orders' ? 'pesanan' : 'ringkasan');
        root.querySelectorAll('.profile-nav a').forEach(a => a.classList.toggle('active', a.dataset.view === view));
        views[view]();
      }
      window.addEventListener('hashchange', () => { route(); main.focus({preventScroll:true}); if (innerWidth < 992) main.scrollIntoView({behavior:'smooth', block:'start'}); });

      function productImage(id) { return state.products.get(String(id))?.image || 'img/product01.png'; }
      function orderCard(order, compact = false) {
        const [tone, label] = badge(order), p = order.payment || {}, m = METHOD[order.paymentMethod] || METHOD.qris;
        const cta = order.status === 'pending' && p.status === 'pending' ? ['Bayar sekarang','primary-btn'] : ['Lihat detail','btn-outline'];
        const items = order.items || [], first = items[0] || {}, more = items.length - 1, qty = items.reduce((n, i) => n + i.quantity, 0);
        const due = order.status === 'pending' && p.status === 'pending' && p.expiresAt ? `<span class="due"><i class="fa fa-clock-o"></i> Bayar sebelum ${esc(dateTime(p.expiresAt))}</span>` : '';
        return `<article class="order-card">
          <div class="order-card-head"><div><strong>Pesanan #${esc(order.orderId)}</strong><small>${esc(dateTime(order.createdAt))}</small></div><span class="badge-status is-${tone}">${esc(label)}</span></div>
          <div class="order-card-body">
            <div class="order-items-preview">
              <img src="${esc(productImage(first.id))}" alt="" loading="lazy">
              <div><strong>${esc(first.name || 'Produk')}</strong><span>${esc(first.quantity || 0)} × ${money(first.price)}</span>${more > 0 ? `<em>+${more} produk lainnya</em>` : ''}</div>
            </div>
            <div class="order-card-total"><small>Total ${qty} barang</small><strong>${money(order.total)}</strong></div>
          </div>
          ${compact ? '' : `<div class="order-card-progress">${progress(order)}</div>`}
          <div class="order-card-foot"><span class="order-meta"><i class="fa ${m[0]}"></i> ${esc(m[1])}${order.trackingNumber ? ` <span class="dot">•</span> <i class="fa fa-truck"></i> ${esc(order.carrier || 'Kurir')} · <b>${esc(order.trackingNumber)}</b>` : ''}${p.note && p.status === 'pending' ? ` <span class="dot">•</span> <span class="text-red">Bukti ditolak: ${esc(p.note)}</span>` : ''} ${due}</span><a class="${cta[1]}" href="checkout.html?order=${encodeURIComponent(order.orderId)}">${cta[0]}</a></div>
        </article>`;
      }
      const skeleton = n => Array.from({length:n}, () => '<div class="skeleton-card"></div>').join('');
      const empty = (icon, title, text, link) => `<div class="empty-state"><i class="fa ${icon}"></i><h3>${title}</h3><p>${text}</p>${link || ''}</div>`;

      function viewSummary() {
        const o = state.orders;
        const unpaid = o ? o.filter(x => group(x) === 'unpaid') : [];
        const active = o ? o.filter(x => ['verifying','processing','shipped'].includes(group(x))) : [];
        const addr = readJSON(shippingKey, null);
        main.innerHTML = `
          ${unpaid.length ? `<div class="action-banner"><i class="fa fa-bell"></i><div><strong>${unpaid.length} pesanan menunggu pembayaran</strong><span>Selesaikan sebelum batas waktu agar pesanan tidak dibatalkan otomatis.</span></div><a class="primary-btn" href="checkout.html?order=${encodeURIComponent(unpaid[0].orderId)}">Bayar #${esc(unpaid[0].orderId)}</a></div>` : ''}
          <div class="panel">
            <div class="panel-head"><h3><i class="fa fa-shopping-bag"></i> Pesanan terbaru</h3><a href="#pesanan" class="link-more">Lihat semua <i class="fa fa-angle-right"></i></a></div>
            <div class="order-history">${!o ? skeleton(2) : o.length ? o.slice(0, 3).map(x => orderCard(x)).join('') : empty('fa-shopping-bag','Belum ada pesanan','Yuk mulai belanja perangkat elektronik favorit Anda.','<a class="primary-btn" href="store.html">Mulai Belanja</a>')}</div>
          </div>
          <div class="summary-grid">
            <div class="panel">
              <div class="panel-head"><h3><i class="fa fa-truck"></i> Sedang berjalan</h3></div>
              ${!o ? skeleton(1) : active.length ? `<ul class="track-list">${active.slice(0, 4).map(x => { const [tone, label] = badge(x); return `<li><a href="checkout.html?order=${encodeURIComponent(x.orderId)}"><span><b>#${esc(x.orderId)}</b> · ${money(x.total)}</span><span class="badge-status is-${tone}">${esc(label)}</span></a></li>`; }).join('')}</ul>` : '<p class="muted">Tidak ada pesanan yang sedang diproses.</p>'}
            </div>
            <div class="panel">
              <div class="panel-head"><h3><i class="fa fa-map-marker"></i> Alamat utama</h3><a href="#alamat" class="link-more">${addr ? 'Ubah' : 'Tambah'} <i class="fa fa-angle-right"></i></a></div>
              ${addr ? `<p class="addr"><b>${esc([addr.first, addr.last].filter(Boolean).join(' '))}</b> · ${esc(addr.tel)}<br>${esc(addr.address)}, ${esc(addr.city)} ${esc(addr.zip)}</p>` : '<p class="muted">Belum ada alamat tersimpan. Simpan alamat agar checkout lebih cepat.</p>'}
            </div>
          </div>
          <div class="quick-grid">
            <a href="store.html"><i class="fa fa-th"></i><strong>Belanja</strong><span>Lihat katalog</span></a>
            <a href="cart.html"><i class="fa fa-shopping-cart"></i><strong>Keranjang</strong><span>${cart().reduce((n, i) => n + Number(i.qty || 0), 0)} barang</span></a>
            <a href="#wishlist"><i class="fa fa-heart"></i><strong>Wishlist</strong><span>${wishlist().length} produk</span></a>
            <a href="${state.settings?.whatsapp ? 'https://wa.me/' + esc(state.settings.whatsapp.replace(/^\+/, '').replace(/^0/, '62')) : 'contact.html'}" ${state.settings?.whatsapp ? 'target="_blank" rel="noopener"' : ''}><i class="fa fa-${state.settings?.whatsapp ? 'whatsapp' : 'headphones'}"></i><strong>Bantuan</strong><span>Hubungi penjual</span></a>
          </div>`;
      }

      function viewOrders() {
        const o = state.orders;
        const counts = {all: o?.length || 0}; (o || []).forEach(x => { const g = group(x); counts[g] = (counts[g] || 0) + 1; });
        main.innerHTML = `
          <div class="panel">
            <div class="panel-head"><h3><i class="fa fa-shopping-bag"></i> Pesanan Saya</h3><button type="button" class="btn-outline btn-sm" id="refresh-orders"><i class="fa fa-refresh"></i> Perbarui</button></div>
            <div class="filter-chips" role="tablist">${Object.entries(GROUPS).map(([k, [label]]) => `<button type="button" role="tab" data-filter="${k}" aria-selected="${state.filter === k}">${esc(label)}${counts[k] ? ` <em>${counts[k]}</em>` : ''}</button>`).join('')}</div>
            <div class="order-search"><i class="fa fa-search"></i><input class="input" type="search" id="order-search" placeholder="Cari nomor pesanan atau nama produk" value="${esc(state.search)}"></div>
            <div class="order-history" id="order-list"></div>
          </div>`;
        const list = main.querySelector('#order-list');
        const draw = () => {
          if (!o) { list.innerHTML = skeleton(3); return; }
          const q = state.search.trim().toLowerCase();
          const rows = o.filter(x => (state.filter === 'all' || group(x) === state.filter) && (!q || String(x.orderId).includes(q.replace('#', '')) || (x.items || []).some(i => i.name.toLowerCase().includes(q))));
          list.innerHTML = rows.length ? rows.map(x => orderCard(x)).join('') : empty('fa-inbox', o.length ? 'Tidak ada pesanan di sini' : 'Belum ada pesanan', o.length ? 'Coba pilih filter lain atau ubah kata kunci pencarian.' : 'Pesanan yang Anda buat akan muncul di halaman ini.', o.length ? '' : '<a class="primary-btn" href="store.html">Mulai Belanja</a>');
        };
        main.querySelectorAll('[data-filter]').forEach(b => b.addEventListener('click', () => { state.filter = b.dataset.filter; main.querySelectorAll('[data-filter]').forEach(x => x.setAttribute('aria-selected', String(x === b))); draw(); }));
        main.querySelector('#order-search').addEventListener('input', e => { state.search = e.target.value; draw(); });
        main.querySelector('#refresh-orders').addEventListener('click', e => { e.currentTarget.disabled = true; loadOrders(true); });
        draw();
      }

      function viewAddress() {
        const a = readJSON(shippingKey, {}) || {};
        main.innerHTML = `
          <div class="panel">
            <div class="panel-head"><h3><i class="fa fa-map-marker"></i> Alamat Pengiriman</h3></div>
            <p class="muted">Alamat ini otomatis terisi saat checkout. Disimpan di perangkat ini.</p>
            <form id="address-form" class="address-form">
              <div class="form-grid-2">
                <label class="field"><span>Nama depan</span><input class="input" name="first" required maxlength="60" value="${esc(a.first || current.name || '')}"></label>
                <label class="field"><span>Nama belakang <small>(opsional)</small></span><input class="input" name="last" maxlength="59" value="${esc(a.last || '')}"></label>
                <label class="field"><span>Nomor HP / WhatsApp</span><input class="input" name="tel" type="tel" required maxlength="30" pattern="\\+?[0-9][0-9\\s\\-]{5,29}" placeholder="08xxxxxxxxxx" value="${esc(a.tel || '')}"></label>
                <label class="field"><span>Kode pos</span><input class="input" name="zip" required maxlength="20" inputmode="numeric" value="${esc(a.zip || '')}"></label>
                <label class="field span-2"><span>Alamat lengkap</span><input class="input" name="address" required maxlength="1000" placeholder="Nama jalan, nomor rumah, RT/RW, kelurahan" value="${esc(a.address || '')}"></label>
                <label class="field span-2"><span>Kota / Kabupaten</span><input class="input" name="city" required maxlength="120" value="${esc(a.city || '')}"></label>
              </div>
              <div class="form-actions"><button class="primary-btn" type="submit"><i class="fa fa-check"></i> Simpan Alamat</button>${a.address ? '<button class="btn-outline is-danger" type="button" id="clear-address">Hapus alamat</button>' : ''}<span class="save-ok" id="address-ok" hidden><i class="fa fa-check-circle"></i> Tersimpan</span></div>
            </form>
          </div>`;
        const form = main.querySelector('#address-form');
        form.addEventListener('submit', e => {
          e.preventDefault();
          const bad = [...form.elements].find(el => el.willValidate && !el.checkValidity()); if (bad) { bad.reportValidity(); return; }
          const d = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).trim()]));
          localStorage.setItem(shippingKey, JSON.stringify(d));
          const ok = main.querySelector('#address-ok'); ok.hidden = false; setTimeout(() => { ok.hidden = true; }, 2200);
        });
        main.querySelector('#clear-address')?.addEventListener('click', () => { if (confirm('Hapus alamat tersimpan?')) { localStorage.removeItem(shippingKey); viewAddress(); } });
      }

      function viewWishlist() {
        const list = wishlist();
        main.innerHTML = `<div class="panel"><div class="panel-head"><h3><i class="fa fa-heart-o"></i> Wishlist</h3><a href="wishlist.html" class="link-more">Buka halaman wishlist <i class="fa fa-angle-right"></i></a></div>
          ${list.length ? `<div class="wish-grid">${list.map(p => `<div class="wish-item"><a href="product.html?id=${encodeURIComponent(p.id)}"><img src="${esc(p.image)}" alt="" loading="lazy"></a><div><a href="product.html?id=${encodeURIComponent(p.id)}"><strong>${esc(p.name)}</strong></a><span>${money(p.price)}</span><div class="wish-actions"><button type="button" class="primary-btn btn-sm" data-add="${esc(p.id)}"><i class="fa fa-cart-plus"></i> Keranjang</button><button type="button" class="icon-btn" data-remove="${esc(p.id)}" aria-label="Hapus ${esc(p.name)}"><i class="fa fa-trash-o"></i></button></div></div></div>`).join('')}</div>` : empty('fa-heart-o','Wishlist masih kosong','Tekan ikon hati pada produk untuk menyimpannya di sini.','<a class="primary-btn" href="store.html">Jelajahi Produk</a>')}</div>`;
        main.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => { const p = list.find(x => String(x.id) === b.dataset.add); if (p && window.FalstoreCartAdd) window.FalstoreCartAdd(p); }));
        main.querySelectorAll('[data-remove]').forEach(b => b.addEventListener('click', () => {
          localStorage.setItem('falstore-wishlist:user-' + current.id, JSON.stringify(wishlist().filter(x => String(x.id) !== b.dataset.remove)));
          updateNavCounts(); viewWishlist();
        }));
      }

      function viewAccount() {
        let exp = null; try { exp = JSON.parse(atob(Auth.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp * 1000; } catch {}
        const days = exp ? Math.max(0, Math.ceil((exp - Date.now()) / 86400000)) : null;
        main.innerHTML = `
          <div class="panel">
            <div class="panel-head"><h3><i class="fa fa-user-o"></i> Informasi Akun</h3></div>
            <dl class="info-list">
              <div><dt>Nama lengkap</dt><dd>${esc(state.user.name)}</dd></div>
              <div><dt>Email</dt><dd>${esc(state.user.email)}</dd></div>
              <div><dt>ID pelanggan</dt><dd>FS-${String(state.user.id).padStart(5, '0')}</dd></div>
              <div><dt>Jenis akun</dt><dd>${state.user.role === 'admin' ? 'Administrator' : 'Pelanggan'}</dd></div>
              <div><dt>Terdaftar sejak</dt><dd>${esc(dateLong(state.user.createdAt))}</dd></div>
              <div><dt>Sesi login</dt><dd>${days == null ? 'Aktif' : `Aktif · berakhir dalam ${days} hari (${esc(dateLong(exp))})`}</dd></div>
            </dl>
          </div>
          <div class="panel">
            <div class="panel-head"><h3><i class="fa fa-shield"></i> Keamanan</h3></div>
            <ul class="security-list">
              <li><i class="fa fa-check-circle"></i> Kata sandi Anda disimpan terenkripsi (bcrypt), admin pun tidak dapat melihatnya.</li>
              <li><i class="fa fa-check-circle"></i> Bukti pembayaran hanya dapat dilihat oleh Anda dan admin toko.</li>
              <li><i class="fa fa-info-circle"></i> Perubahan nama, email, atau kata sandi saat ini dibantu oleh admin. <a href="${state.settings?.whatsapp ? 'https://wa.me/' + esc(state.settings.whatsapp.replace(/^\+/, '').replace(/^0/, '62')) : 'contact.html'}">Hubungi penjual</a>.</li>
              <li><i class="fa fa-info-circle"></i> Gunakan tombol <b>Keluar</b> setelah memakai komputer umum.</li>
            </ul>
            <button type="button" class="btn-outline is-danger" id="logout-2"><i class="fa fa-sign-out"></i> Keluar dari perangkat ini</button>
          </div>`;
        main.querySelector('#logout-2').addEventListener('click', () => root.querySelector('#logout-btn').click());
      }

      function updateNavCounts() {
        const w = wishlist().length; root.querySelector('#nav-wish').textContent = w || '';
        if (state.orders) { const active = state.orders.filter(x => !['completed','cancelled'].includes(group(x))).length; root.querySelector('#nav-orders').textContent = active || ''; }
      }
      function renderStats() {
        const o = state.orders || [];
        const spent = o.filter(x => x.payment?.status === 'paid').reduce((n, x) => n + Number(x.total || 0), 0);
        const c = g => o.filter(x => g.includes(group(x))).length;
        const tiles = [['Total pesanan', o.length, 'fa-shopping-bag', '#pesanan'], ['Belum dibayar', c(['unpaid']), 'fa-clock-o', '#pesanan', c(['unpaid']) > 0], ['Sedang diproses', c(['verifying','processing','shipped']), 'fa-truck', '#pesanan'], ['Selesai', c(['completed']), 'fa-check-circle', '#pesanan'], ['Total belanja', money(spent), 'fa-money', '#pesanan']];
        root.querySelector('#profile-stats').innerHTML = tiles.map(([label, value, icon, href, alert]) => `<a class="pstat${alert ? ' is-alert' : ''}" href="${href}" data-stat="${label}"><i class="fa ${icon}"></i><span>${label}</span><strong>${esc(value)}</strong></a>`).join('');
        root.querySelectorAll('.pstat[data-stat]').forEach(a => a.addEventListener('click', () => { state.filter = {'Belum dibayar':'unpaid','Sedang diproses':'all','Selesai':'completed'}[a.dataset.stat] || 'all'; }));
        // Level member berdasarkan total belanja lunas.
        let tier = TIERS[0]; TIERS.forEach(t => { if (spent >= t.min) tier = t; });
        const next = TIERS[TIERS.indexOf(tier) + 1];
        const pct = next ? Math.min(100, Math.round((spent - tier.min) / (next.min - tier.min) * 100)) : 100;
        root.querySelector('#profile-tier').innerHTML = `<small>Level member</small><strong class="tier-${tier.name.toLowerCase()}"><i class="fa ${tier.icon}"></i> ${tier.name}</strong><div class="tier-bar"><span style="width:${pct}%"></span></div><p>${next ? `Belanja ${money(next.min - spent)} lagi untuk naik ke <b>${next.name}</b>` : 'Level tertinggi — terima kasih atas kepercayaan Anda!'}</p>`;
      }
      async function loadOrders(refresh) {
        try {
          const {orders} = await Auth.request('/api/orders');
          state.orders = orders;
        } catch (error) {
          if (/token|sesi|autentikasi/i.test(error.message)) { Auth.clear(); renderAuth(); const m = root.querySelector('#auth-message'); m.hidden = false; m.textContent = 'Sesi Anda berakhir. Silakan masuk kembali.'; return; }
          state.orders = state.orders || [];
          main.insertAdjacentHTML('afterbegin', `<p class="checkout-alert is-danger">${esc(error.message)}</p>`);
        }
        renderStats(); updateNavCounts(); route();
        if (refresh) document.querySelector('#refresh-orders')?.removeAttribute('disabled');
      }
      async function loadExtras() {
        const [me, products, settings] = await Promise.allSettled([Auth.request('/api/auth/me'), fetch('/api/products?limit=100').then(r => r.json()), fetch('/api/payment-methods').then(r => r.json())]);
        if (me.status === 'fulfilled' && me.value.user) { state.user = me.value.user; localStorage.setItem('falstore-user', JSON.stringify(me.value.user)); root.querySelector('#member-since').textContent = dateLong(me.value.user.createdAt); }
        if (products.status === 'fulfilled') (products.value.products || []).forEach(p => state.products.set(String(p.id), p));
        if (settings.status === 'fulfilled') state.settings = settings.value;
      }
      route(); updateNavCounts();
      loadExtras().finally(() => loadOrders());
      window.addEventListener('storage', () => { updateNavCounts(); });
    }
  });
})();
