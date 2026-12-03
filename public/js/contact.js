/* Formulir kontak: membuka WhatsApp atau email dengan pesan yang sudah terisi. */
(function () {
  'use strict';
  document.addEventListener('DOMContentLoaded', async () => {
    const form = document.querySelector('#contact-form'); if (!form) return;
    let whatsapp = '6281234567890';
    try { const s = await fetch('/api/payment-methods').then(r => r.json()); if (s.whatsapp) whatsapp = s.whatsapp.replace(/^\+/, '').replace(/^0/, '62'); } catch {}
    try { const u = JSON.parse(localStorage.getItem('falstore-user') || 'null'); if (u?.name) form.elements.name.value = u.name; } catch {}
    let channel = 'wa';
    form.querySelectorAll('[data-channel]').forEach(b => b.addEventListener('click', () => { channel = b.dataset.channel; }));
    form.addEventListener('submit', event => {
      event.preventDefault();
      const bad = [...form.elements].find(el => el.willValidate && !el.checkValidity()); if (bad) { bad.reportValidity(); return; }
      const f = form.elements, order = f.order.value.trim();
      const text = `Halo Falstore, saya ${f.name.value.trim()}.\nTopik: ${f.topic.value}${order ? `\nNo. pesanan: #${order.replace('#', '')}` : ''}\n\n${f.message.value.trim()}`;
      if (channel === 'mail') location.href = `mailto:info@falstore.com?subject=${encodeURIComponent('[Falstore] ' + f.topic.value)}&body=${encodeURIComponent(text)}`;
      else window.open(`https://wa.me/${whatsapp}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
    });
  });
})();
