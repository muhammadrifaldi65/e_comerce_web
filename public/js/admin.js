(function () {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
  const money = value => 'Rp' + new Intl.NumberFormat('id-ID').format(Number(value || 0));
  const date = value => value ? new Date(value).toLocaleString('id-ID') : '—';
  const token = localStorage.getItem('falstore-token');
  let user;
  try { user = JSON.parse(localStorage.getItem('falstore-user') || 'null'); } catch { user = null; }
  if (!token || user?.role !== 'admin') { location.href = 'account.html'; return; }
  $('#admin-user').textContent = user.name + ' · ' + user.email;
  $('#timezone').textContent = Intl.DateTimeFormat().resolvedOptions().timeZone;
  $('#logout').onclick = () => { localStorage.removeItem('falstore-token'); localStorage.removeItem('falstore-user'); location.href = 'account.html'; };
  const state = {categories:[], brands:[], products:[], promotions:[], targets:[], orders:[], customers:[], offsets:{products:0,orders:0,customers:0,history:0}, requests:{}, customerId:null};
  const limit = 20;
  function show(text, error = false) { const node = $('#message'); node.className = error ? 'error' : 'success'; node.textContent = text; node.focus({preventScroll:true}); }
  async function api(url, options = {}) {
    const response = await fetch(url, {...options, headers:{...(options.body instanceof FormData ? {} : {'Content-Type':'application/json'}), Authorization:'Bearer ' + token}});
    const data = response.status === 204 ? {} : await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.error || (response.status === 401 ? 'Sesi berakhir. Silakan masuk kembali.' : 'Permintaan gagal (' + response.status + ').'));
    return data;
  }
  async function busy(element, action) {
    const controls = element.matches('button') ? [element] : [...element.querySelectorAll('button, input, select, textarea')];
    if(element.matches('.admin-form')) controls.push(...element.closest('section').querySelectorAll('[data-edit], [data-delete]'));
    const disabled = controls.map(control => control.disabled);
    controls.forEach(control => { control.disabled = true; }); element.setAttribute('aria-busy','true');
    try { await action(); } catch (error) { show(error.message, true); }
    finally { controls.forEach((control,i) => { control.disabled = disabled[i]; }); element.removeAttribute('aria-busy'); }
  }
  function table(headings, rows) { return '<div class="table-scroll" tabindex="0" role="region" aria-label="Tabel ' + esc(headings[0]) + '"><table class="admin-table"><thead><tr>' + headings.map(h => '<th scope="col">' + esc(h) + '</th>').join('') + '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>'; }
  function actions(resource, id) { return '<div class="admin-actions"><button type="button" class="primary-btn" data-edit="'+resource+'" data-id="'+esc(id)+'">Edit</button><button type="button" class="primary-btn" data-delete="'+resource+'" data-id="'+esc(id)+'">Hapus</button></div>'; }
  function options(select, rows, placeholder) {
    const value = select.value;
    select.innerHTML = '<option value="">'+esc(placeholder)+'</option>' + rows.map(row => '<option value="'+esc(row.id)+'">'+esc(row.name)+'</option>').join('');
    select.value = value;
  }
  function pager(resource, total, count, load) {
    const node = $('#'+resource+'-pager'), offset = state.offsets[resource];
    node.innerHTML = '<span>'+(count ? offset+1 : 0)+'–'+(offset+count)+' dari '+esc(total)+'</span><button type="button" class="primary-btn" '+(!offset?'disabled':'')+' data-step="-1">Sebelumnya</button><button type="button" class="primary-btn" '+(offset+count>=total?'disabled':'')+' data-step="1">Berikutnya</button>';
    node.querySelectorAll('button').forEach(button => { button.onclick = () => { state.offsets[resource] = Math.max(0,offset+Number(button.dataset.step)*limit); load(); }; });
  }
  async function list(resource, target, filter, render, endpoint = '/api/admin/'+resource) {
    const request = (state.requests[resource] || 0)+1; state.requests[resource] = request;
    const node = $(target); node.setAttribute('aria-busy','true'); node.textContent = 'Memuat…';
    const params = new URLSearchParams(filter ? new FormData($(filter)) : undefined);
    params.set('limit',limit); params.set('offset',state.offsets[resource] || 0);
    const submit = filter ? $(filter).querySelector('[type=submit]') : null;
    if(submit) submit.disabled=true;
    $('#'+resource+'-pager').querySelectorAll('button').forEach(button=> {button.disabled=true;});
    try {
      const data = await api(endpoint+'?'+params);
      if (state.requests[resource] !== request) return;
      render(data);
    } catch (error) {
      if (state.requests[resource] !== request) return;
      node.innerHTML = '<p class="error">'+esc(error.message)+'</p><button class="primary-btn" type="button">Coba lagi</button>';
      node.querySelector('button').onclick = () => list(resource,target,filter,render,endpoint);
    } finally { if (state.requests[resource] === request) {node.removeAttribute('aria-busy');if(submit) submit.disabled=false;} }
  }
  async function dashboard() {
    return busy($('#refresh-dashboard'), async () => {
      $('#stats').textContent = 'Memuat…';
      try {
        const {stats} = await api('/api/admin/stats');
        $('#stats').innerHTML = [['Produk',stats.products],['Pelanggan',stats.customers],['Pesanan',stats.orders],['Pendapatan terverifikasi',money(stats.revenue)],['Perlu verifikasi bayar',stats.needsReview,stats.needsReview>0,'review'],['COD perlu konfirmasi',stats.codToConfirm,stats.codToConfirm>0,'cod'],['Menunggu pembayaran',stats.awaitingPayment,false,'pending']].map(([label,value,alert,filter]) => '<div class="stat'+(alert?' alert':'')+'"'+(filter?' role="button" tabindex="0" data-filter-payment="'+filter+'" style="cursor:pointer"':'')+'><span>'+esc(label)+'</span><strong>'+esc(value ?? 0)+'</strong></div>').join('');
        $('#order-counts').innerHTML = Object.entries(stats.orderCounts).map(([status,count]) => '<p>'+esc(status)+': <strong>'+esc(count)+'</strong></p>').join('') || '<p>Belum ada pesanan.</p>';
        $('#low-stock').innerHTML = stats.lowStock.length ? table(['Produk','Stok'],stats.lowStock.map(p => '<tr><td>'+esc(p.name)+'</td><td>'+esc(p.stock)+'</td></tr>')) : '<p>Tidak ada stok menipis.</p>';
      } catch(error) { $('#stats').textContent = 'Ringkasan gagal dimuat. Gunakan Perbarui untuk mencoba lagi.'; throw error; }
    });
  }
  async function metadata() {
    const [categories, brands] = await Promise.all([api('/api/admin/categories'),api('/api/admin/brands')]);
    for (const [resource,data] of [['categories',categories],['brands',brands]]) {
      state[resource] = data[resource];
      $('#'+resource).innerHTML = state[resource].length ? table(['Nama','Slug','Jumlah produk','Tindakan'],state[resource].map(row => '<tr><td>'+esc(row.name)+'</td><td>'+esc(row.slug)+'</td><td>'+esc(row.productCount)+'</td><td>'+actions(resource,row.id)+'</td></tr>')) : '<p>Belum ada '+(resource==='categories'?'kategori':'merek')+'.</p>';
    }
    options($('#product-form').elements.categoryId,state.categories,'Pilih kategori');
    options($('#product-form').elements.brandId,state.brands,'Tanpa merek');
    options($('#product-filter').elements.categoryId,state.categories,'Semua kategori');
    options($('#product-filter').elements.brandId,state.brands,'Semua merek');
    targetOptions();
  }
  function products() { return list('products','#products','#product-filter',data => {
    state.products = data.products;
    $('#products').innerHTML = data.products.length ? table(['Produk','Kategori / Merek','Harga dasar / Stok','Tindakan'],data.products.map(p => '<tr><td>'+(p.image?'<img src="'+esc(p.image)+'" alt="" loading="lazy"> ':'')+esc(p.name)+(p.isFeatured?' <strong>(Unggulan)</strong>':'')+'</td><td>'+esc(p.categoryName)+' / '+esc(p.brandName || 'Tanpa merek')+'</td><td>'+money(p.price)+'<br>Stok '+esc(p.stock)+'</td><td>'+actions('products',p.id)+'</td></tr>')) : '<p>Tidak ada produk sesuai pencarian.</p>';
    pager('products',data.total,data.products.length,products);
  }); }
  async function targets() {
    const rows = []; let offset = 0;
    while (true) {
      const data = await api('/api/admin/products?limit=100&offset='+offset);
      rows.push(...data.products); offset += data.products.length;
      if (!data.products.length || offset >= data.total) break;
    }
    state.targets = rows; targetOptions();
  }
  function targetOptions() { const form = $('#promotion-form'); options(form.elements.targetId,form.elements.targetType.value==='category'?state.categories:state.targets,'Pilih target'); }
  function discountConstraint() { const form = $('#promotion-form'), percent = form.elements.discountType.value==='percent'; form.elements.discountValue.min = percent?'0.01':'1'; form.elements.discountValue.step = percent?'0.01':'1'; if(percent) form.elements.discountValue.max='99.99'; else form.elements.discountValue.removeAttribute('max'); }
  async function promotions() {
    const node = $('#promotions'); node.textContent = 'Memuat…';
    try {
      const data = await api('/api/admin/promotions'); state.promotions = data.promotions;
      node.innerHTML = data.promotions.length ? table(['Promo','Target / Diskon','Jadwal lokal','Status / Urutan','Tindakan'],data.promotions.map(p => {
        const target = (p.targetType==='category'?state.categories:state.targets).find(row => Number(row.id)===Number(p.targetId));
        const status = !p.enabled?'Nonaktif':Date.now()<Date.parse(p.startsAt)?'Terjadwal':Date.now()>=Date.parse(p.endsAt)?'Berakhir':'Aktif';
        return '<tr><td>'+esc(p.title)+'</td><td>'+esc(target?.name || (p.targetType+' #'+p.targetId))+'<br>'+esc(p.discountType==='percent'?p.discountValue+'%':money(p.discountValue))+'</td><td>'+esc(date(p.startsAt))+'<br>s.d. '+esc(date(p.endsAt))+'</td><td>'+status+' / '+esc(p.sortOrder)+'</td><td>'+actions('promotions',p.id)+'</td></tr>';
      })) : '<p>Belum ada promo.</p>';
    } catch(error) { node.innerHTML = '<p class="error">'+esc(error.message)+'</p><button type="button" class="primary-btn">Coba lagi</button>'; node.querySelector('button').onclick = promotions; }
  }
  function localDate(value) { const d = new Date(value); return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16); }
  function edit(resource,id) {
    const row = state[resource].find(item => Number(item.id)===Number(id)); if(!row) return;
    const form = $(resource==='products'?'#product-form':resource==='promotions'?'#promotion-form':'#'+resource+'-form');
    if(form.getAttribute('aria-busy')==='true') return;
    form.reset();
    if(resource==='promotions') { form.elements.targetType.value=row.targetType; targetOptions(); form.elements.discountType.value=row.discountType; discountConstraint(); }
    for(const control of form.elements) {
      if(!control.name || control.type==='file' || !(control.name in row)) continue;
      if(control.type==='checkbox') control.checked=Boolean(row[control.name]);
      else control.value = ['startsAt','endsAt'].includes(control.name)?localDate(row[control.name]):row[control.name] ?? '';
    }
    const preview = form.querySelector('.image-preview'); if(preview) { preview.hidden=!row.image; if(row.image) preview.src=row.image; }
    form.scrollIntoView({block:'start'}); form.querySelector('input:not([type=hidden])').focus({preventScroll:true});
  }
  async function upload(form) {
    const file = form.elements.imageFile.files[0];
    if(!file) return form.elements.image.value;
    if(file.size>4*1024*1024) throw Error('Ukuran gambar maksimal 4 MB.');
    if(!['image/jpeg','image/png','image/webp','image/gif'].includes(file.type)) throw Error('Pilih gambar JPEG, PNG, WebP, atau GIF.');
    const data = new FormData(); data.append('image',file);
    const result = await api('/api/admin/uploads/image',{method:'POST',body:data});
    form.elements.image.value=result.url; form.elements.imageFile.value=''; return result.url;
  }
  async function save(form,resource,id,body) {
    await api('/api/admin/'+resource+(id?'/'+encodeURIComponent(id):''),{method:id?'PUT':'POST',body:JSON.stringify(body)});
    form.reset(); show('Data berhasil disimpan.');
    if(resource==='products') { await Promise.all([products(),targets(),metadata(),dashboard()]); }
    else if(resource==='promotions') await promotions();
    else await metadata();
  }
  $('#product-form').onsubmit = event => {
    event.preventDefault(); const form=event.currentTarget, f=form.elements;
    busy(form,async () => {
      const id=f.id.value;
      const body={name:f.name.value.trim(),slug:f.slug.value.trim(),categoryId:Number(f.categoryId.value),brandId:f.brandId.value?Number(f.brandId.value):null,price:Number(f.price.value),oldPrice:f.oldPrice.value?Number(f.oldPrice.value):null,stock:Number(f.stock.value),description:f.description.value,isFeatured:f.isFeatured.checked};
      body.image=await upload(form); await save(form,'products',id,body);
    });
  };
  document.querySelectorAll('.metadata-form').forEach(form => { form.onsubmit = event => { event.preventDefault(); busy(form,()=>save(form,form.dataset.resource,form.elements.id.value,{name:form.elements.name.value.trim(),slug:form.elements.slug.value.trim()})); }; });
  $('#promotion-form').onsubmit = event => {
    event.preventDefault(); const form=event.currentTarget, f=form.elements;
    busy(form,async () => {
      const id=f.id.value;
      const startsAt=new Date(f.startsAt.value), endsAt=new Date(f.endsAt.value);
      if(!Number.isFinite(startsAt.getTime()) || !Number.isFinite(endsAt.getTime()) || endsAt<=startsAt) throw Error('Waktu selesai harus setelah waktu mulai.');
      const link=f.link.value.trim();
      if(!link.startsWith('/') || link.startsWith('//') || /[\\\s]/.test(link) || /%(?:2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/i.test(link) || new URL(link,location.origin).origin!==location.origin) throw Error('Gunakan tautan internal toko yang diawali /, misalnya /store.html.');
      const body={title:f.title.value.trim(),description:f.description.value,link,sortOrder:Number(f.sortOrder.value),enabled:f.enabled.checked,startsAt:startsAt.toISOString(),endsAt:endsAt.toISOString(),targetType:f.targetType.value,targetId:Number(f.targetId.value),discountType:f.discountType.value,discountValue:Number(f.discountValue.value)};
      body.image=await upload(form); await save(form,'promotions',id,body);
    });
  };
  $('#promotion-form').elements.targetType.onchange=targetOptions;
  $('#promotion-form').elements.discountType.onchange=discountConstraint;
  document.querySelectorAll('.admin-form').forEach(form => form.addEventListener('reset',()=> {
    if(form.elements.id) form.elements.id.value='';
    if(form.elements.image) form.elements.image.value='';
    const preview=form.querySelector('.image-preview');
    if(preview) {preview.hidden=true;preview.removeAttribute('src');}
    if(form.id==='promotion-form') queueMicrotask(()=> {if(!form.elements.id.value) {targetOptions();discountConstraint();}});
  }));
  const ORDER_LABEL={pending:'Menunggu',paid:'Lunas',processing:'Diproses',shipped:'Dikirim',completed:'Selesai',cancelled:'Dibatalkan',expired:'Kedaluwarsa'};
  const PAY_LABEL={pending:['warning','Belum dibayar'],review:['info','Perlu verifikasi'],paid:['success','Lunas'],cod:['dark','COD'],expired:['danger','Kedaluwarsa'],cancelled:['danger','Dibatalkan'],unknown:['warning','Perlu diperiksa']};
  const METHOD_LABEL={qris:'QRIS',bank:'Transfer Bank',cod:'COD'};
  function orderDetails(o, operational) {
    const p=o.payment||{}, cod=o.paymentMethod==='cod';
    const next=(cod?{pending:'processing',processing:'shipped',shipped:'completed'}:{paid:'processing',processing:'shipped',shipped:'completed'})[o.status];
    const canFulfil=next && (cod ? p.status==='cod' : p.status==='paid');
    const verifying=!cod && o.status==='pending' && ['pending','review'].includes(p.status) && !p.qrisId;
    const [tone,payLabel]=PAY_LABEL[p.status]||['warning',p.status];
    const nextLabel={processing:cod?'Konfirmasi & proses pesanan COD':'Proses pesanan',shipped:'Tandai dikirim',completed:cod?'Tandai selesai (uang COD diterima)':'Tandai selesai'}[next];
    let html='<details class="order-detail"'+(p.status==='review'?' open':'')+'><summary>Pesanan #'+esc(o.orderId)+' · '+esc(METHOD_LABEL[o.paymentMethod]||o.paymentMethod)+' · '+money(o.total)+' <span class="badge-status is-'+tone+'">'+esc(payLabel)+'</span><span class="badge-status is-dark">'+esc(ORDER_LABEL[o.status]||o.status)+'</span></summary>';
    html+='<p>'+esc(date(o.createdAt))+' · '+esc(o.customerName)+' · '+esc(o.email)+' · '+esc(o.telephone)+'</p><p>'+esc(o.address)+', '+esc(o.city)+', '+esc(o.zipCode)+'</p><p>Catatan: '+esc(o.notes || '—')+'</p>';
    html+=table(['Barang','Jumlah','Harga snapshot'],o.items.map(item=>'<tr><td>'+esc(item.name)+'</td><td>'+esc(item.quantity)+'</td><td>'+money(item.price)+'</td></tr>'));
    html+='<div class="pay-admin"><p><strong>Pembayaran:</strong> '+esc(METHOD_LABEL[o.paymentMethod]||o.paymentMethod)+' · '+esc(payLabel)+(p.expiresAt && p.status==='pending'?' · batas '+esc(date(p.expiresAt)):'')+(p.paidAt?' · lunas '+esc(date(p.paidAt)):'')+(p.qrisId?' · invoice lama '+esc(p.qrisId):'')+'</p>';
    if(p.note) html+='<p>Catatan pembayaran: '+esc(p.note)+'</p>';
    if(o.status==='cancelled') html+='<p>Dibatalkan '+esc(date(o.cancelledAt))+': '+esc(o.cancelReason||'—')+'</p>';
    if(p.hasProof) html+='<div class="proof-box"><button type="button" class="primary-btn" data-proof="'+esc(o.orderId)+'"><i class="fa fa-image"></i> Lihat bukti pembayaran</button><span class="muted"> Diunggah '+esc(date(p.proofUploadedAt))+'</span><div data-proof-slot="'+esc(o.orderId)+'"></div></div>';
    if(operational && verifying) {
      html+='<div class="admin-actions"><button type="button" class="primary-btn" data-confirm-payment="'+esc(o.orderId)+'"><i class="fa fa-check"></i> Konfirmasi pembayaran diterima ('+money(o.total)+')</button></div>';
      if(p.status==='review') html+='<form class="admin-form reject-payment" data-id="'+esc(o.orderId)+'"><label>Tolak bukti — alasan untuk pelanggan<input class="input" name="note" required maxlength="300" placeholder="Contoh: nominal tidak sesuai / bukti tidak terbaca"></label><button class="primary-btn" type="submit">Tolak bukti</button></form>';
    }
    html+='</div><p>Kurir: '+esc(o.carrier || '—')+' · Resi: '+esc(o.trackingNumber || '—')+'</p>';
    if(operational && canFulfil) html+='<form class="admin-form fulfillment" data-id="'+esc(o.orderId)+'" data-next="'+next+'"><h4>Pemenuhan pesanan</h4>'+(next==='shipped'?'<div class="form-grid"><label>Kurir<input class="input" name="carrier" required maxlength="100" value="'+esc(o.carrier || '')+'"></label><label>Nomor resi<input class="input" name="trackingNumber" required maxlength="120" value="'+esc(o.trackingNumber || '')+'"></label></div>':'')+'<button class="primary-btn" type="submit">'+esc(nextLabel)+'</button></form>';
    if(operational && ['pending','paid','processing'].includes(o.status)) html+='<form class="admin-form cancel-order" data-id="'+esc(o.orderId)+'"><label>Batalkan pesanan — alasan'+(p.status==='paid'?' (pembayaran sudah lunas, lakukan refund manual)':'')+'<input class="input" name="reason" required maxlength="300"></label><button class="primary-btn" type="submit">Batalkan & kembalikan stok</button></form>';
    return html+'</details>';
  }
  function orders() { return list('orders','#admin-orders','#order-filter',data=> {state.orders=data.orders;$('#admin-orders').innerHTML=data.orders.length?data.orders.map(o=>orderDetails(o,true)).join(''):'<p>Tidak ada pesanan sesuai pencarian.</p>';pager('orders',data.total,data.orders.length,orders);}); }
  function customers() { return list('customers','#customers','#customer-filter',data=> {state.customers=data.customers;$('#customers').innerHTML=data.customers.length?table(['Pelanggan','Email','Terdaftar','Pesanan'],data.customers.map(c=>'<tr><td>'+esc(c.name)+'</td><td>'+esc(c.email)+'</td><td>'+esc(date(c.createdAt))+'</td><td>'+esc(c.orderCount)+' <button class="primary-btn" type="button" data-customer="'+esc(c.id)+'">Riwayat</button></td></tr>')):'<p>Tidak ada pelanggan sesuai pencarian.</p>';pager('customers',data.total,data.customers.length,customers);}); }
  function history() { return list('history','#customer-history',null,data=> {$('#customer-history').innerHTML='<h3>Riwayat '+esc(data.customer.name)+'</h3>'+(data.orders.length?data.orders.map(o=>orderDetails(o,false)).join(''):'<p>Belum ada pesanan.</p>');pager('history',data.total,data.orders.length,history);},'/api/admin/customers/'+encodeURIComponent(state.customerId)+'/orders'); }
  document.addEventListener('click',event=> {
    const button=event.target.closest('button'); if(!button) return;
    if(button.dataset.edit) edit(button.dataset.edit,button.dataset.id);
    if(button.dataset.delete) {
      const resource=button.dataset.delete, id=button.dataset.id;
      if(!confirm('Hapus data ini? Tindakan ini tidak dapat dibatalkan.')) return;
      busy(button,async()=> {await api('/api/admin/'+resource+'/'+encodeURIComponent(id),{method:'DELETE'});show('Data dihapus.');if(resource==='products') await Promise.all([products(),targets(),metadata(),dashboard()]);else if(resource==='promotions') await promotions();else await metadata();});
    }
    if(button.dataset.confirmPayment) { if(!confirm('Pastikan dana '+'sudah masuk ke rekening/e-wallet toko. Konfirmasi pembayaran pesanan #'+button.dataset.confirmPayment+'?')) return; busy(button,async()=> {await api('/api/admin/orders/'+encodeURIComponent(button.dataset.confirmPayment)+'/payment',{method:'POST',body:JSON.stringify({action:'confirm'})});show('Pembayaran dikonfirmasi. Pesanan siap diproses.');await Promise.all([orders(),dashboard()]);}); }
    if(button.dataset.proof) busy(button,async()=> {const slot=document.querySelector('[data-proof-slot="'+button.dataset.proof+'"]');const r=await fetch('/api/admin/orders/'+encodeURIComponent(button.dataset.proof)+'/proof',{headers:{Authorization:'Bearer '+token}});if(!r.ok) throw Error('Bukti gagal dimuat.');const url=URL.createObjectURL(await r.blob());slot.innerHTML='<a href="'+url+'" target="_blank" rel="noopener"><img src="'+url+'" alt="Bukti pembayaran"></a>';});
    if(button.dataset.customer) {state.customerId=button.dataset.customer;state.offsets.history=0;history();}
  });
  document.addEventListener('submit',event=> {
    const form=event.target;
    if(form.matches('.fulfillment')) {event.preventDefault();busy(form,async()=> {const body={status:form.dataset.next};if(form.elements.carrier) {body.carrier=form.elements.carrier.value.trim();body.trackingNumber=form.elements.trackingNumber.value.trim();}await api('/api/admin/orders/'+encodeURIComponent(form.dataset.id),{method:'PATCH',body:JSON.stringify(body)});show('Pemenuhan pesanan diperbarui.');await Promise.all([orders(),dashboard()]);});}
    if(form.matches('.reject-payment')) {event.preventDefault();busy(form,async()=> {await api('/api/admin/orders/'+encodeURIComponent(form.dataset.id)+'/payment',{method:'POST',body:JSON.stringify({action:'reject',note:form.elements.note.value.trim()})});show('Bukti ditolak. Pelanggan dapat mengunggah ulang.');await Promise.all([orders(),dashboard()]);});}
    if(form.matches('.cancel-order')) {event.preventDefault();if(!confirm('Batalkan pesanan #'+form.dataset.id+'? Stok akan dikembalikan.')) return;busy(form,async()=> {await api('/api/admin/orders/'+encodeURIComponent(form.dataset.id)+'/cancel',{method:'POST',body:JSON.stringify({reason:form.elements.reason.value.trim()})});show('Pesanan dibatalkan dan stok dikembalikan.');await Promise.all([orders(),dashboard(),products()]);});}
  });
  for(const [id,resource,load] of [['product-filter','products',products],['order-filter','orders',orders],['customer-filter','customers',customers]]) $('#'+id).onsubmit=event=> {event.preventDefault();state.offsets[resource]=0;load();};
  $('#refresh-dashboard').onclick=dashboard;
  async function initializeMetadata() {
    const forms=[$('#product-form'),$('#promotion-form')];
    forms.forEach(form=> {form.querySelector('[type=submit]').disabled=true;});
    try {await Promise.all([metadata(),targets()]);await promotions();forms.forEach(form=> {form.querySelector('[type=submit]').disabled=false;});}
    catch(error) {show(error.message,true);$('#promotions').innerHTML='<p class="error">Data kategori, merek, atau target gagal dimuat.</p><button type="button" class="primary-btn">Coba lagi</button>';$('#promotions button').onclick=initializeMetadata;}
  }
  document.addEventListener('click',event=> {const tile=event.target.closest('[data-filter-payment]');if(!tile) return;const f=$('#order-filter');f.reset();f.elements.paymentStatus.value=tile.dataset.filterPayment;if(tile.dataset.filterPayment!=='expired') f.elements.status.value='pending';state.offsets.orders=0;orders();$('#orders-section').scrollIntoView({block:'start'});});
  const settingsForm=$('#payment-settings-form');
  function bankRow(a={}) { const row=document.createElement('div'); row.className='bank-row'; row.innerHTML='<label>Bank<input class="input" name="bank" maxlength="60" required placeholder="BCA" value="'+esc(a.bank||'')+'"></label><label>No. rekening<input class="input" name="number" maxlength="40" required inputmode="numeric" value="'+esc(a.number||'')+'"></label><label>Atas nama<input class="input" name="holder" maxlength="120" required value="'+esc(a.holder||'')+'"></label><button type="button" class="primary-btn" aria-label="Hapus rekening">Hapus</button>'; row.querySelector('button').onclick=()=>row.remove(); $('#bank-accounts').append(row); }
  async function paymentSettings() {
    const s=await api('/api/admin/payment-settings'), f=settingsForm.elements;
    f.qrisEnabled.checked=s.qris.enabled; f.merchantName.value=s.qris.merchantName; f.qrisImage.value=s.qris.image; settingsForm.querySelector('.qris-admin-preview').src=s.qris.image;
    f.bankEnabled.checked=s.bank.enabled; $('#bank-accounts').innerHTML=''; s.bank.accounts.forEach(bankRow); if(!s.bank.accounts.length) $('#bank-accounts').innerHTML='<p class="muted">Belum ada rekening. Metode Transfer Bank tidak tampil sampai rekening ditambahkan.</p>';
    f.codEnabled.checked=s.cod.enabled; f.codMax.value=s.cod.maxTotal; f.codNote.value=s.cod.note; f.windowHours.value=s.windowHours; f.whatsapp.value=s.whatsapp;
  }
  $('#add-bank').onclick=()=>{ $('#bank-accounts').querySelector('p')?.remove(); bankRow(); };
  settingsForm.elements.qrisImage.addEventListener('input',e=>{settingsForm.querySelector('.qris-admin-preview').src=e.target.value;});
  settingsForm.onsubmit=event=>{ event.preventDefault(); busy(settingsForm,async()=>{
    const f=settingsForm.elements;
    if(f.imageFile.files[0]) { f.image.value=f.qrisImage.value; f.qrisImage.value=await upload(settingsForm); }
    const accounts=[...$('#bank-accounts').querySelectorAll('.bank-row')].map(r=>({bank:r.querySelector('[name=bank]').value.trim(),number:r.querySelector('[name=number]').value.trim(),holder:r.querySelector('[name=holder]').value.trim()}));
    await api('/api/admin/payment-settings',{method:'PUT',body:JSON.stringify({windowHours:Number(f.windowHours.value),whatsapp:f.whatsapp.value.trim(),qris:{enabled:f.qrisEnabled.checked,merchantName:f.merchantName.value.trim(),image:f.qrisImage.value.trim()},bank:{enabled:f.bankEnabled.checked,accounts},cod:{enabled:f.codEnabled.checked,maxTotal:Number(f.codMax.value||0),note:f.codNote.value.trim()}})});
    show('Pengaturan pembayaran disimpan.'); await paymentSettings();
  }); };
  dashboard();products();orders();customers();initializeMetadata();paymentSettings().catch(error=>show(error.message,true));
})();
