/* Pelacakan GA4 & Event Analitik Falstore (view_item, add_to_cart, begin_checkout, purchase, bounce, session). */
(function () {
  'use strict';

  const VISITOR_KEY = 'falstore-visitor-id';
  const SESSION_KEY = 'falstore-session-id';
  const SESSION_TS_KEY = 'falstore-session-ts';
  const CONFIG_CACHE_KEY = 'falstore-analytics-config';
  const SESSION_TTL_MS = 30 * 60 * 1000;

  function randomId() {
    if (window.crypto && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'fs-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function getVisitorId() {
    try {
      let id = localStorage.getItem(VISITOR_KEY);
      if (!id || id.length < 6) {
        id = randomId();
        localStorage.setItem(VISITOR_KEY, id);
      }
      return id;
    } catch {
      return 'anon-' + randomId();
    }
  }

  function getSessionId() {
    try {
      const now = Date.now();
      const last = Number(sessionStorage.getItem(SESSION_TS_KEY) || 0);
      let id = sessionStorage.getItem(SESSION_KEY);
      if (!id || id.length < 6 || (last && now - last > SESSION_TTL_MS)) {
        id = randomId();
        sessionStorage.setItem(SESSION_KEY, id);
        sessionStorage.removeItem('falstore-session-engaged');
      }
      sessionStorage.setItem(SESSION_TS_KEY, String(now));
      return id;
    } catch {
      return 'sess-' + randomId();
    }
  }

  let configPromise = null;
  let ga4ReadyId = '';

  function initGtag(measurementId) {
    if (!measurementId || !/^G-[A-Z0-9]{4,20}$/i.test(measurementId) || ga4ReadyId === measurementId) return;
    ga4ReadyId = measurementId;
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function gtag() { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', measurementId, { send_page_view: false });

    if (!document.querySelector(`script[src*="googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}"]`)) {
      const script = document.createElement('script');
      script.async = true;
      script.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(measurementId);
      document.head.appendChild(script);
    }
  }

  async function loadConfig() {
    if (configPromise) return configPromise;
    configPromise = (async () => {
      try {
        const cached = JSON.parse(sessionStorage.getItem(CONFIG_CACHE_KEY) || 'null');
        if (cached && Date.now() - cached.ts < 300000) {
          if (cached.data.ga4Enabled && cached.data.ga4MeasurementId) initGtag(cached.data.ga4MeasurementId);
          return cached.data;
        }
      } catch {}
      try {
        const res = await fetch('/api/analytics/config');
        const data = res.ok ? await res.json() : { ga4Enabled: false, ga4MeasurementId: '', trackFirstParty: true };
        try { sessionStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify({ ts: Date.now(), data })); } catch {}
        if (data.ga4Enabled && data.ga4MeasurementId) initGtag(data.ga4MeasurementId);
        return data;
      } catch {
        return { ga4Enabled: false, ga4MeasurementId: '', trackFirstParty: true };
      }
    })();
    return configPromise;
  }

  function ga4Item(item, quantity) {
    return {
      item_id: String(item.id || item.productId || ''),
      item_name: String(item.name || item.productName || ''),
      item_category: String(item.categoryName || ''),
      item_brand: String(item.brandName || ''),
      price: Number(item.price || 0),
      quantity: Number(quantity || item.quantity || item.qty || 1),
    };
  }

  async function track(eventName, options = {}) {
    const config = await loadConfig();
    const sessionId = getSessionId();
    const visitorId = getVisitorId();

    if (config.ga4Enabled && config.ga4MeasurementId && typeof window.gtag === 'function') {
      try {
        window.gtag('event', eventName, options.ga4Params || {});
      } catch {}
    }

    if (!config.trackFirstParty) return;

    const token = localStorage.getItem('falstore-token');
    const payload = {
      sessionId,
      visitorId,
      eventName,
      pagePath: location.pathname + location.search,
      pageTitle: document.title || '',
      referrer: document.referrer || '',
      productId: options.productId ?? null,
      orderId: options.orderId ?? null,
      value: Math.max(0, Math.round(Number(options.value || 0))),
      metadata: options.metadata || {},
    };

    try {
      await fetch('/api/analytics/events', {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(payload),
      });
    } catch {}
  }

  function trackPageView() {
    track('page_view', {
      ga4Params: {
        page_path: location.pathname + location.search,
        page_title: document.title,
      },
    });
  }

  function trackViewItem(product) {
    if (!product?.id) return;
    track('view_item', {
      productId: Number(product.id),
      value: Number(product.price || 0),
      metadata: { name: product.name, category: product.categoryName || '' },
      ga4Params: {
        currency: 'IDR',
        value: Number(product.price || 0),
        items: [ga4Item(product, 1)],
      },
    });
  }

  function trackAddToCart(product, quantity = 1) {
    if (!product?.id) return;
    const qty = Math.max(1, Number(quantity || 1));
    const total = Number(product.price || 0) * qty;
    track('add_to_cart', {
      productId: Number(product.id),
      value: total,
      metadata: { name: product.name, quantity: qty },
      ga4Params: {
        currency: 'IDR',
        value: total,
        items: [ga4Item(product, qty)],
      },
    });
  }

  function trackWishlist(product) {
    if (!product?.id) return;
    track('add_to_wishlist', {
      productId: Number(product.id),
      value: Number(product.price || 0),
      metadata: { name: product.name },
      ga4Params: {
        currency: 'IDR',
        value: Number(product.price || 0),
        items: [ga4Item(product, 1)],
      },
    });
  }

  function trackViewCart(items = [], total = 0) {
    track('view_cart', {
      value: Number(total || 0),
      metadata: { itemCount: items.length },
      ga4Params: {
        currency: 'IDR',
        value: Number(total || 0),
        items: items.map((item) => ga4Item(item, item.qty || item.quantity || 1)),
      },
    });
  }

  function trackBeginCheckout(items = [], total = 0) {
    if (!items.length) return;
    track('begin_checkout', {
      value: Number(total || 0),
      metadata: { itemCount: items.length },
      ga4Params: {
        currency: 'IDR',
        value: Number(total || 0),
        items: items.map((item) => ga4Item(item, item.quantity || item.qty || 1)),
      },
    });
  }

  function trackPurchase(order) {
    if (!order?.orderId) return;
    const key = 'falstore-tracked-purchase-' + order.orderId;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {}
    track('purchase', {
      orderId: Number(order.orderId),
      value: Number(order.total || 0),
      metadata: { paymentMethod: order.paymentMethod || '' },
      ga4Params: {
        transaction_id: String(order.orderId),
        currency: 'IDR',
        value: Number(order.total || 0),
        items: (order.items || []).map((item) => ga4Item(item, item.quantity || 1)),
      },
    });
  }

  function trackSearch(term) {
    const q = String(term || '').trim();
    if (!q) return;
    track('search', {
      metadata: { searchTerm: q },
      ga4Params: { search_term: q },
    });
  }

  function wireEngagement() {
    let engaged = false;
    try { engaged = sessionStorage.getItem('falstore-session-engaged') === '1'; } catch {}
    if (engaged) return;

    const markEngaged = () => {
      if (engaged) return;
      engaged = true;
      try { sessionStorage.setItem('falstore-session-engaged', '1'); } catch {}
      track('session_engage', { metadata: { reason: 'interaction' } });
      window.removeEventListener('scroll', onInteract);
      document.removeEventListener('click', onInteract);
    };

    const onInteract = () => markEngaged();
    window.addEventListener('scroll', onInteract, { once: true, passive: true });
    document.addEventListener('click', onInteract, { once: true, passive: true });
    setTimeout(() => {
      if (!document.hidden) markEngaged();
    }, 8000);
  }

  window.FalstoreAnalytics = {
    track,
    trackPageView,
    trackViewItem,
    trackAddToCart,
    trackWishlist,
    trackViewCart,
    trackBeginCheckout,
    trackPurchase,
    trackSearch,
    getSessionId,
    getVisitorId,
  };

  document.addEventListener('DOMContentLoaded', () => {
    trackPageView();
    wireEngagement();
  });
})();
