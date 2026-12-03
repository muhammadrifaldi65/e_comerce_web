/* Sentuhan UI Falstore: breadcrumb dinamis, sapaan akun di header, tombol kembali ke atas. */
(function () {
  'use strict';
  document.addEventListener('DOMContentLoaded', () => {
    // Sapaan akun di top header.
    let user = null; try { user = JSON.parse(localStorage.getItem('falstore-user') || 'null'); } catch {}
    document.querySelectorAll('#top-header a[href="account.html"]').forEach(a => {
      if (user?.name && localStorage.getItem('falstore-token')) a.innerHTML = `<i class="fa fa-user-circle-o"></i> Hai, ${String(user.name).split(' ')[0].replace(/[&<>"']/g, '')}`;
      else a.innerHTML = '<i class="fa fa-user-o"></i> Masuk / Daftar';
    });
    // Breadcrumb katalog & produk.
    const crumb = document.querySelector('#crumb-current');
    if (crumb && location.pathname.endsWith('store.html')) {
      const q = new URLSearchParams(location.search);
      if (q.get('q') || q.get('kategori')) crumb.textContent = q.get('q') ? `Hasil pencarian “${q.get('q')}”` : `Kategori ${q.get('kategori')}`;
      else { crumb.previousElementSibling?.remove(); crumb.textContent = 'Semua produk'; }
    }
    const name = document.querySelector('.product-details .product-name');
    if (crumb && name) {
      const sync = () => { const t = name.textContent.trim(); if (t && !/goes here|di sini/i.test(t)) { crumb.textContent = t; document.title = t + ' | Falstore'; } };
      sync(); new MutationObserver(sync).observe(name, {childList: true, characterData: true, subtree: true});
    }
    // Tandai label stok habis agar berwarna merah.
    const markStock = () => document.querySelectorAll('.product-rating:not([data-stock])').forEach(el => { el.dataset.stock = /habis/i.test(el.textContent) ? 'out' : 'in'; });
    markStock(); new MutationObserver(markStock).observe(document.body, {childList: true, subtree: true});
    // Tombol kembali ke atas.
    const top = document.createElement('button');
    top.type = 'button'; top.className = 'to-top'; top.setAttribute('aria-label', 'Kembali ke atas'); top.innerHTML = '<i class="fa fa-arrow-up"></i>';
    top.addEventListener('click', () => window.scrollTo({top: 0, behavior: 'smooth'}));
    document.body.append(top);
    const onScroll = () => top.classList.toggle('show', window.scrollY > 600);
    window.addEventListener('scroll', onScroll, {passive: true}); onScroll();
  });
})();
