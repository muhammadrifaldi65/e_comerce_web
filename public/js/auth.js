(function () {
  "use strict";

  const tokenKey = "falstore-token";
  const userKey = "falstore-user";
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const api = (path, options = {}) =>
    fetch(path, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    }).then(async (response) => {
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Permintaan gagal.");
      return payload;
    });

  window.FalstoreAuth = {
    get token() {
      return localStorage.getItem(tokenKey);
    },
    get user() {
      try { return JSON.parse(localStorage.getItem(userKey) || 'null'); } catch { return null; }
    },
    setSession(payload) {
      for (const name of ['cart','wishlist']) {
        const guestKey = 'falstore-'+name+':guest', userKey = 'falstore-'+name+':user-'+payload.user.id;
        try {
          const guest = JSON.parse(localStorage.getItem(guestKey) || '[]'), existing = JSON.parse(localStorage.getItem(userKey) || '[]');
          for (const item of guest) if (!existing.some(p => String(p.id) === String(item.id))) existing.push(item);
          localStorage.setItem(userKey, JSON.stringify(existing)); localStorage.removeItem(guestKey);
        } catch {}
      }
      localStorage.setItem(tokenKey, payload.token);
      localStorage.setItem(userKey, JSON.stringify(payload.user));
    },
    clear() {
      localStorage.removeItem(tokenKey);
      localStorage.removeItem(userKey);
    },
    request(path, options = {}) {
      return api(path, {
        ...options,
        headers: {
          ...(options.headers || {}),
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        },
      });
    },
  };

})();
