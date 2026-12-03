/* Dashboard Analitik Data, ETL, Python/Matplotlib & KPI E-Commerce (CVR, AOV, CLV) untuk Admin Falstore. */
(function () {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]));
  const fmtInt = new Intl.NumberFormat('id-ID');
  const money = (value) => 'Rp' + fmtInt.format(Math.round(Number(value || 0)));
  const dateTime = (value) => (value ? new Date(value).toLocaleString('id-ID') : '—');
  const token = localStorage.getItem('falstore-token');

  if (!token) return;

  async function api(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      headers: {
        ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        Authorization: 'Bearer ' + token,
      },
    });
    const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `Permintaan analitik gagal (${response.status}).`);
    }
    return data;
  }

  function showNotice(text, isError = false) {
    const node = $('#message');
    if (!node) return;
    node.className = isError ? 'error' : 'success';
    node.textContent = text;
    node.focus({ preventScroll: true });
  }

  function renderLineChartSvg(container, series, labelKey, valueKey, title) {
    if (!series.length) {
      container.innerHTML = '<p class="muted">Belum ada data transaksi pada rentang filter ini.</p>';
      return;
    }
    const width = 640;
    const height = 240;
    const pad = { top: 24, right: 20, bottom: 42, left: 66 };
    const innerW = width - pad.left - pad.right;
    const innerH = height - pad.top - pad.bottom;
    const values = series.map((d) => Number(d[valueKey] || 0));
    const maxVal = Math.max(1, ...values);

    const pts = series.map((d, i) => {
      const x = series.length === 1 ? pad.left + innerW / 2 : pad.left + (i / (series.length - 1)) * innerW;
      const y = pad.top + innerH - (Number(d[valueKey] || 0) / maxVal) * innerH;
      return { x, y, item: d };
    });

    const polyline = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const area = `${pts[0].x.toFixed(1)},${pad.top + innerH} ${polyline} ${pts[pts.length - 1].x.toFixed(1)},${pad.top + innerH}`;

    const yTicks = [0, 0.5, 1].map((ratio) => {
      const val = Math.round(maxVal * ratio);
      const y = pad.top + innerH - ratio * innerH;
      const label = val >= 1000000 ? `Rp${(val / 1000000).toFixed(1)}jt` : val >= 1000 ? `Rp${Math.round(val / 1000)}rb` : `Rp${val}`;
      return `<line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}" stroke="#e5e7eb" stroke-dasharray="3,3" />
              <text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10" fill="#6b7280">${esc(label)}</text>`;
    }).join('');

    const stepLabel = Math.max(1, Math.ceil(pts.length / 6));
    const xLabels = pts
      .filter((_, i) => i % stepLabel === 0 || i === pts.length - 1)
      .map((p) => `<text x="${p.x.toFixed(1)}" y="${height - 14}" text-anchor="middle" font-size="10" fill="#6b7280">${esc(String(p.item[labelKey]).slice(-7))}</text>`)
      .join('');

    const circles = pts
      .map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="#d10024" stroke="#fff" stroke-width="1.5"><title>${esc(p.item[labelKey])}: ${esc(money(p.item[valueKey]))} (${esc(p.item.ordersCount)} pesanan)</title></circle>`)
      .join('');

    container.innerHTML = `
      <svg viewBox="0 0 ${width} ${height}" class="analytics-svg" role="img" aria-label="${esc(title)}">
        ${yTicks}
        <polygon points="${area}" fill="rgba(209, 0, 36, 0.10)" />
        <polyline fill="none" stroke="#d10024" stroke-width="2.5" points="${polyline}" />
        ${circles}
        ${xLabels}
      </svg>`;
  }

  function renderBarChartSvg(container, products) {
    if (!products.length) {
      container.innerHTML = '<p class="muted">Belum ada data produk terjual pada rentang filter ini.</p>';
      return;
    }
    const items = products.slice(0, 6);
    const maxUnits = Math.max(1, ...items.map((p) => Number(p.unitsSold || 0)));
    container.innerHTML = `
      <div class="bar-chart-list">
        ${items
          .map((p) => {
            const pct = Math.max(4, Math.round((Number(p.unitsSold || 0) / maxUnits) * 100));
            return `
              <div class="bar-chart-row">
                <div class="bar-chart-meta">
                  <strong>${esc(p.name)}</strong>
                  <span>${esc(p.unitsSold)} unit · ${money(p.revenue)}</span>
                </div>
                <div class="bar-chart-track">
                  <div class="bar-chart-fill" style="width:${pct}%"></div>
                </div>
              </div>`;
          })
          .join('')}
      </div>`;
  }

  function renderFunnel(container, funnel) {
    const maxSessions = Math.max(1, ...funnel.map((f) => Number(f.sessions || 0)));
    container.innerHTML = `
      <div class="funnel-grid">
        ${funnel
          .map((step, idx) => {
            const pctOfTop = Math.round((Number(step.sessions || 0) / maxSessions) * 100);
            const prev = idx > 0 ? Number(funnel[idx - 1].sessions || 0) : null;
            const stepConv = prev && prev > 0 ? `${((Number(step.sessions || 0) / prev) * 100).toFixed(1)}% dari tahap sebelumnya` : 'Tahap awal funnel';
            return `
              <div class="funnel-step">
                <div class="funnel-step-head">
                  <span class="funnel-badge">${idx + 1}</span>
                  <strong>${esc(step.label)}</strong>
                </div>
                <div class="funnel-num">${fmtInt.format(step.sessions)} <small>sesi (${fmtInt.format(step.count)} event)</small></div>
                <div class="bar-chart-track"><div class="bar-chart-fill is-blue" style="width:${Math.max(step.sessions ? 6 : 0, pctOfTop)}%"></div></div>
                <small class="muted">${esc(stepConv)}</small>
              </div>`;
          })
          .join('')}
      </div>`;
  }

  function renderKpis(data) {
    const { kpis, engagement, ga4 } = data;
    $('#analytics-kpis').innerHTML = `
      <article class="kpi-card">
        <div class="kpi-label">CVR (Conversion Rate)</div>
        <div class="kpi-value">${esc(kpis.cvr.value)}%</div>
        <div class="kpi-detail">${fmtInt.format(kpis.cvr.ordersCount)} transaksi ÷ ${fmtInt.format(kpis.cvr.visitorsCount)} pengunjung</div>
        <code class="kpi-formula">${esc(kpis.cvr.formula)}</code>
      </article>
      <article class="kpi-card">
        <div class="kpi-label">AOV (Average Order Value)</div>
        <div class="kpi-value">${money(kpis.aov.value)}</div>
        <div class="kpi-detail">${money(kpis.aov.totalRevenue)} ÷ ${fmtInt.format(kpis.aov.ordersCount)} transaksi</div>
        <code class="kpi-formula">${esc(kpis.aov.formula)}</code>
      </article>
      <article class="kpi-card">
        <div class="kpi-label">CLV (Customer Lifetime Value)</div>
        <div class="kpi-value">${money(kpis.clv.value)}</div>
        <div class="kpi-detail">${money(kpis.clv.aov)} × ${esc(kpis.clv.avgFrequency)}x beli × ${esc(kpis.clv.avgLifespanMonths)} bln</div>
        <code class="kpi-formula">${esc(kpis.clv.formula)}</code>
      </article>
      <article class="kpi-card is-dark">
        <div class="kpi-label">GA4 Engagement &amp; Bounce</div>
        <div class="kpi-value">${fmtInt.format(engagement.users)} <small>User</small> / ${fmtInt.format(engagement.sessions)} <small>Sesi</small></div>
        <div class="kpi-detail">Bounce Rate: <strong>${esc(engagement.bounceRate)}%</strong> (${fmtInt.format(engagement.bouncedSessions)} sesi tanpa aksi)</div>
        <code class="kpi-formula">${ga4.enabled ? 'GA4 Aktif: ' + esc(ga4.measurementId) : 'Pelacakan Internal Aktif (GA4 ID belum diisi)'}</code>
      </article>`;
  }

  function renderTables(data) {
    const dailyRows = [...data.dailySeries].reverse().slice(0, 14);
    $('#analytics-daily-table').innerHTML = dailyRows.length
      ? `<div class="table-scroll"><table class="admin-table"><thead><tr><th>Tanggal</th><th>Sesi / User</th><th>Transaksi</th><th>Pendapatan Lunas</th><th>Nilai Order</th></tr></thead><tbody>${dailyRows
          .map((d) => `<tr><td>${esc(d.day)}</td><td>${fmtInt.format(d.sessions)} / ${fmtInt.format(d.users)}</td><td>${fmtInt.format(d.ordersCount)} (${fmtInt.format(d.paidOrdersCount)} lunas)</td><td>${money(d.revenue)}</td><td>${money(d.grossOrderValue)}</td></tr>`)
          .join('')}</tbody></table></div>`
      : '<p class="muted">Belum ada ringkasan harian.</p>';

    $('#analytics-top-customers').innerHTML = data.topCustomers.length
      ? `<div class="table-scroll"><table class="admin-table"><thead><tr><th>Pelanggan</th><th>Frekuensi</th><th>Total Belanja</th><th>Rata-rata / Order</th><th>Terakhir Belanja</th></tr></thead><tbody>${data.topCustomers
          .map((c) => `<tr><td><strong>${esc(c.name)}</strong><br><small class="muted">${esc(c.email)}</small></td><td>${fmtInt.format(c.orderCount)}x</td><td>${money(c.totalSpent)}</td><td>${money(c.avgOrderValue)}</td><td>${esc(c.lastOrderDate)}</td></tr>`)
          .join('')}</tbody></table></div>`
      : '<p class="muted">Belum ada data transaksi pelanggan.</p>';

    $('#analytics-insights').innerHTML = data.insights
      .map((ins) => `
        <div class="insight-item is-${esc(ins.tone)}">
          <div class="insight-area">${esc(ins.area)}</div>
          <strong>${esc(ins.title)}</strong>
          <p>${esc(ins.message)}</p>
          <p class="insight-decision"><i class="fa fa-lightbulb-o"></i> <b>Keputusan:</b> ${esc(ins.decision)}</p>
        </div>`)
      .join('');

    $('#analytics-etl-runs').innerHTML = data.etlRuns.length
      ? `<div class="table-scroll"><table class="admin-table"><thead><tr><th>Waktu</th><th>Pemicu</th><th>Extract (Order / Event)</th><th>Valid / Drop</th><th>Loaded</th><th>Durasi</th></tr></thead><tbody>${data.etlRuns
          .map((r) => `<tr><td>${esc(dateTime(r.created_at))}</td><td>${esc(r.trigger_source)}</td><td>${fmtInt.format(r.extracted_orders)} / ${fmtInt.format(r.extracted_events)}</td><td>${fmtInt.format(r.cleaned_rows)} / ${fmtInt.format(r.dropped_rows)}</td><td>${fmtInt.format(r.loaded_rows)}</td><td>${esc(r.duration_ms)} ms</td></tr>`)
          .join('')}</tbody></table></div>`
      : '<p class="muted">Belum ada riwayat ETL.</p>';
  }

  const chartUrls = [];
  async function renderPythonReport(pythonReport) {
    const box = $('#analytics-python-charts');
    chartUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    if (!pythonReport || !pythonReport.charts?.length) {
      box.innerHTML = '<p class="muted">Klik <b>Analisis Python (Pandas &amp; Matplotlib)</b> di atas untuk menghasilkan grafik Matplotlib (<code>Line chart</code> &amp; <code>Bar chart</code>) dan dataset Pandas.</p>';
      return;
    }
    const summary = pythonReport.summary;
    const summaryText = summary
      ? `<p class="muted">Snapshot terakhir: ${esc(dateTime(summary.generated_at))} · Cleaning: ${fmtInt.format(summary.cleaning?.raw_orders || 0)} order (${fmtInt.format(summary.cleaning?.dropped_invalid_orders || 0)} batal/kedaluwarsa disaring) · CVR ${esc(summary.kpis?.cvr_percent)}% · AOV ${money(summary.kpis?.aov_idr)} · CLV ${money(summary.kpis?.clv_idr)}</p>`
      : '';
    box.innerHTML = summaryText + '<div class="py-charts-grid" id="py-charts-grid">Memuat grafik Matplotlib…</div>';
    const grid = $('#py-charts-grid');
    try {
      const cards = await Promise.all(
        pythonReport.charts.map(async (c) => {
          const resp = await fetch(c.url + '?t=' + Date.now(), { headers: { Authorization: 'Bearer ' + token } });
          if (!resp.ok) return '';
          const blobUrl = URL.createObjectURL(await resp.blob());
          chartUrls.push(blobUrl);
          return `<figure class="py-chart-card"><img src="${blobUrl}" alt="${esc(c.name)}"><figcaption>${esc(c.name)}</figcaption></figure>`;
        }),
      );
      grid.innerHTML = cards.join('') || '<p class="muted">Grafik belum tersedia.</p>';
    } catch {
      grid.innerHTML = '<p class="error">Gagal memuat gambar grafik Matplotlib.</p>';
    }
  }

  let latestData = null;
  let trendGranularity = 'daily';

  function renderTrend() {
    if (!latestData) return;
    const container = $('#analytics-line-chart');
    if (trendGranularity === 'monthly') {
      renderLineChartSvg(container, latestData.monthlySeries, 'month', 'revenue', 'Tren Penjualan Bulanan');
    } else {
      renderLineChartSvg(container, latestData.dailySeries, 'day', 'revenue', 'Tren Penjualan Harian');
    }
  }

  async function loadAnalytics() {
    const form = $('#analytics-filter-form');
    const params = new URLSearchParams(new FormData(form));
    const catSelect = form.elements.categoryId;
    if (catSelect && catSelect.options.length <= 1) {
      api('/api/admin/categories')
        .then((res) => {
          catSelect.innerHTML = '<option value="">Semua kategori</option>' + res.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
        })
        .catch(() => {});
    }
    const data = await api('/api/admin/analytics/summary?' + params.toString());
    latestData = data;
    renderKpis(data);
    renderFunnel($('#analytics-funnel'), data.funnel);
    renderTrend();
    renderBarChartSvg($('#analytics-bar-chart'), data.topProducts);
    renderTables(data);
    await renderPythonReport(data.pythonReport);
  }

  async function loadAnalyticsSettings() {
    const s = await api('/api/admin/analytics/settings');
    const form = $('#analytics-settings-form');
    if (!form) return;
    form.elements.ga4MeasurementId.value = s.ga4MeasurementId || '';
    form.elements.ga4Enabled.checked = Boolean(s.ga4Enabled);
    form.elements.trackFirstParty.checked = Boolean(s.trackFirstParty);
  }

  async function downloadCsv(dataset) {
    const response = await fetch('/api/admin/analytics/export?dataset=' + encodeURIComponent(dataset), {
      headers: { Authorization: 'Bearer ' + token },
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || 'Ekspor CSV gagal.');
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `falstore-${dataset}.csv`;
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const section = $('#analytics-section');
    if (!section) return;

    $('#analytics-filter-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      loadAnalytics().catch((err) => showNotice(err.message, true));
    });

    document.querySelectorAll('[data-trend-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        trendGranularity = btn.dataset.trendMode;
        document.querySelectorAll('[data-trend-mode]').forEach((b) => b.classList.toggle('is-active', b === btn));
        renderTrend();
      });
    });

    $('#run-etl-btn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const res = await api('/api/admin/analytics/etl', { method: 'POST', body: '{}' });
        showNotice(`ETL selesai: ${res.etl.extractedOrders} pesanan & ${res.etl.extractedEvents} event diproses (${res.etl.durationMs} ms).`);
        await loadAnalytics();
      } catch (err) {
        showNotice(err.message, true);
      } finally {
        btn.disabled = false;
      }
    });

    $('#run-python-btn')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      const old = btn.textContent;
      btn.textContent = 'Menjalankan Pandas & Matplotlib…';
      try {
        const res = await api('/api/admin/analytics/python-run', { method: 'POST', body: '{}' });
        showNotice(res.log || 'Analisis Python Pandas & Matplotlib selesai.');
        await loadAnalytics();
      } catch (err) {
        showNotice(err.message, true);
      } finally {
        btn.disabled = false;
        btn.textContent = old;
      }
    });

    document.querySelectorAll('[data-export-csv]').forEach((btn) => {
      btn.addEventListener('click', () => {
        downloadCsv(btn.dataset.exportCsv).catch((err) => showNotice(err.message, true));
      });
    });

    $('#analytics-settings-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.currentTarget.elements;
      try {
        await api('/api/admin/analytics/settings', {
          method: 'PUT',
          body: JSON.stringify({
            ga4MeasurementId: f.ga4MeasurementId.value.trim(),
            ga4Enabled: f.ga4Enabled.checked,
            trackFirstParty: f.trackFirstParty.checked,
          }),
        });
        showNotice('Pengaturan GA4 & pelacakan disimpan.');
        await loadAnalytics();
      } catch (err) {
        showNotice(err.message, true);
      }
    });

    loadAnalytics().catch((err) => showNotice(err.message, true));
    loadAnalyticsSettings().catch(() => {});
  });
})();
