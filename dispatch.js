/* Tela de despacho: mapa grande + painel lateral com abas "Pendentes" e "Rotas".
 * Montada por features.js em renderMotoboys(): window.OpenPDVDispatch.mount(slot, ctx).
 * Pedidos pendentes = agendamentos, entregas em preparo ou aguardando entrega que ainda não estão em nenhuma rota.
 * Rotas ficam em platform.planned_routes: { id, created_at, courier_id, sale_ids[], status: 'planejada'|'despachada'|'cancelada' }.
 * O mapa (Google) é criado UMA vez e reaproveitado entre redesenhos: cada carregamento novo de mapa é cobrado pelo Google. */
(function () {
  'use strict';
  const COLORS = ['#B45309', '#1D4ED8', '#047857', '#6D28D9', '#BE185D', '#0E7490', '#A16207', '#4D7C0F'];
  const UI_KEY = 'openpdv.dispatch.ui';
  const ui = Object.assign({ tab: 'pend', search: '', optimize: true, showRoutes: true, maxStops: 4, mode: 'manual', routeStatus: 'all', routeCourier: '', closedGroups: {} }, (() => { try { return JSON.parse(localStorage.getItem(UI_KEY)) || {}; } catch { return {}; } })());
  const saveUi = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* sem armazenamento */ } };
  const state = { selected: new Set(), map: null, mapEl: null, markers: new Map(), lines: [], origin: null, originMarker: null, geoQueue: [], geoBusy: false, focusId: null, timer: null, ctx: null, slot: null, dialog: null, settingsOpen: false, filterOpen: false };

  const ageMin = (iso) => Math.max(0, Math.round((Date.now() - new Date(iso || Date.now()).getTime()) / 60000));
  const ageText = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`);

  // ---------- dados ----------
  function data() {
    const c = state.ctx; const core = c.getCore(); const platform = c.getPlatform();
    platform.planned_routes ||= [];
    const own = c.ownDelivery || ((s) => s.channel === 'delivery');
    const all = (core.sales || []).filter((s) => own(s) && !s.canceled);
    const type = (s) => c.statusType(core, s);
    // pedido cancelado (ou que sumiu) sai das rotas ainda não despachadas; rota que ficar sem paradas é cancelada
    const liveIds = new Set(all.map((x) => Number(x.id))); let pruned = false;
    platform.planned_routes.forEach((r) => {
      if (r.status !== 'planejada') return;
      const keep = (r.sale_ids || []).filter((id) => liveIds.has(Number(id)));
      if (keep.length !== (r.sale_ids || []).length) { r.sale_ids = keep; pruned = true; if (!keep.length) r.status = 'cancelada'; }
    });
    if (pruned) c.savePlatform(platform);
    const routes = platform.planned_routes.filter((r) => r.status !== 'cancelada');
    const inRoute = new Set(routes.flatMap((r) => (r.sale_ids || []).map(Number)));
    // Agendamentos precisam aparecer no mapa antes de entrarem em preparo para que a loja
    // consiga planejar a rota e reservar o motoboy sem adiantar o andamento do pedido.
    const pending = all.filter((s) => ['scheduled', 'production', 'waiting'].includes(type(s)) && !inRoute.has(Number(s.id)));
    const name = (s) => s.customer_label || core.customers?.find((x) => x.id === s.customer_id)?.name || 'Cliente';
    const district = (s) => core.districts?.find((d) => d.id === s.district_id)?.name || '';
    const total = (s) => s.totals?.total ?? ((s.items || []).reduce((a, i) => a + (i.unit_price || 0) * (i.quantity || 1), 0) + (s.delivery_fee || 0));
    return { core, platform, all, type, routes, inRoute, pending, name, district, total, byId: new Map(all.map((s) => [Number(s.id), s])) };
  }

  // ---------- mapa ----------
  window.addEventListener('openpdv:maps-auth-failed', () => {
    state.map = null;
    state.mapEl = null;
    const holder = document.getElementById('dspMap');
    if (holder) holder.innerHTML = '<div class="dsp-nomap">O Google Maps recusou a chave. Confira se ela permite o domínio do PDV.</div>';
  });
  async function ensureMap() {
    const c = state.ctx;
    if (!c.mapsKey()) return null;
    if (state.map) return state.map;
    try { await c.loadGoogleMaps(); } catch { return null; }
    if (state.map) return state.map;
    state.mapEl = state.mapEl || document.createElement('div'); state.mapEl.className = 'dsp-mapcanvas';
    state.map = new window.google.maps.Map(state.mapEl, { center: { lat: -22.52, lng: -44.10 }, zoom: 13, mapTypeControl: false, streetViewControl: false, fullscreenControl: false, gestureHandling: 'greedy' });
    return state.map;
  }
  async function placeOrigin() {
    const c = state.ctx; const addr = c.cfg.storeAddress; const map = state.map; if (!addr || !map) return;
    if (!state.origin) state.origin = await c.geocode(`${addr}, ${c.cfg.mapCity || ''}, Brasil`);
    if (!state.origin || state.originMarker) return;
    const pin = await c.storePinIcon();
    state.originMarker = new window.google.maps.Marker({ map, position: state.origin, title: `${(window.OPENPDV_CONFIG?.brand?.name) || 'Loja'} (loja)`, zIndex: 1000, ...(pin ? { icon: pin } : { label: { text: 'L', color: '#042F2E', fontWeight: '700' } }) });
  }
  function queueGeocode(sales) {
    const c = state.ctx; const city = c.cfg.mapCity || '';
    sales.filter((s) => s.address && !s.delivery_coordinates && !s._geoFail && !state.geoQueue.includes(s.id)).forEach((s) => state.geoQueue.push(s.id));
    if (state.geoBusy) return;
    state.geoBusy = true;
    (async () => {
      while (state.geoQueue.length) {
        const id = state.geoQueue.shift(); const core = c.getCore(); const sale = (core.sales || []).find((x) => x.id === id);
        if (!sale || sale.delivery_coordinates) continue;
        const dn = core.districts?.find((d) => d.id === sale.district_id)?.name;
        const p = await c.geocode(`${sale.address}${dn ? ', ' + dn : ''}, ${city}, Brasil`);
        if (p) { sale.delivery_coordinates = p; c.saveCore(core); drawMap(); } else { state.failed = (state.failed || new Set()).add(id); }
      }
      state.geoBusy = false;
    })();
  }
  const hasPoint = (s) => s && s.delivery_coordinates && Number.isFinite(s.delivery_coordinates.lat);

  async function drawMap() {
    if (!state.ctx || !state.slot || !state.slot.isConnected) return;
    const holder = state.slot.querySelector('#dspMap');
    if (!holder) return;
    const timer = setTimeout(() => {
      if (holder.isConnected && !holder.hasChildNodes()) holder.innerHTML = '<div class="dsp-nomap" role="status">Carregando o mapa…</div>';
    }, 350);
    let map;
    try { map = await ensureMap(); } finally { clearTimeout(timer); }
    if (!holder.isConnected) return;
    if (!map && !state.ctx.mapsKey() && state.ctx.tileMap) { drawStaticMap(holder); return; }
    if (!map) { holder.innerHTML = `<div class="dsp-nomap">${state.ctx.mapsKey() ? 'Não foi possível carregar o Google Maps. Confira a internet e a chave.' : 'O mapa precisa da variável GOOGLE_MAPS_KEY no ambiente que publica o PDV.'}<br><span class="muted">A lista de pedidos e as rotas continuam funcionando.</span></div>`; return; }
    [...holder.children].forEach((ch) => { if (ch !== state.mapEl) ch.remove(); });
    if (state.mapEl.parentNode !== holder) holder.prepend(state.mapEl);
    placeOrigin();
    const d = data(); const g = window.google.maps; const bounds = new g.LatLngBounds(); let any = false;
    state.markers.forEach((m) => m.setMap(null)); state.markers.clear(); state.lines.forEach((l) => l.setMap(null)); state.lines = [];
    const mk = (sale, label, color, big, z) => {
      if (!hasPoint(sale)) return null;
      const m = new g.Marker({ map, position: sale.delivery_coordinates, title: `#${sale.number} ${d.name(sale)}`, zIndex: z, label: { text: String(label), color: '#fff', fontWeight: '700', fontSize: big ? '13px' : '11px' }, icon: { path: g.SymbolPath.CIRCLE, scale: big ? 15 : 12, fillColor: color, fillOpacity: 1, strokeColor: '#fff', strokeWeight: 3 } });
      m.addListener('click', () => { state.ctx.focus && state.ctx.focus(sale.id); toggleSelect(sale.id, true); });
      bounds.extend(sale.delivery_coordinates); any = true; return m;
    };
    d.pending.forEach((s) => {
      const sel = state.selected.has(Number(s.id)); const kind = d.type(s);
      const color = kind === 'scheduled' ? '#6D28D9' : kind === 'waiting' ? '#D97706' : '#DC2626';
      const m = mk(s, `#${s.number}`, sel ? '#111827' : color, sel, sel ? 500 : 100);
      if (m) state.markers.set(`p${s.id}`, m);
    });
    if (ui.showRoutes) d.routes.forEach((r, ri) => {
      const color = COLORS[ri % COLORS.length]; const path = [];
      if (state.origin) path.push(state.origin);
      (r.sale_ids || []).forEach((id, i) => { const s = d.byId.get(Number(id)); const m = s && mk(s, i + 1, color, state.focusId === r.id, 300); if (m) { state.markers.set(`r${r.id}-${id}`, m); path.push(s.delivery_coordinates); } });
      if (path.length > 1) state.lines.push(new g.Polyline({ map, path, strokeColor: color, strokeWeight: state.focusId === r.id ? 5 : 3, strokeOpacity: .85 }));
    });
    if (state.origin) { bounds.extend(state.origin); any = true; }
    if (any && !state.fitted) { map.fitBounds(bounds, 64); if (map.getZoom() > 16) map.setZoom(16); state.fitted = true; }
    queueGeocode([...d.pending, ...d.routes.flatMap((r) => (r.sale_ids || []).map((id) => d.byId.get(Number(id))).filter(Boolean))]);
  }
  // Sem chave do Google Maps: mapa estático em blocos (OpenStreetMap por padrão) com os pedidos que já têm coordenadas
  // (catálogo online, iFood, 99Food) e as rotas. Endereços digitados à mão só viram ponto com o Google (geocodificação).
  function drawStaticMap(holder) {
    const c = state.ctx; const d = data();
    const loja = c.cfg.storeLatLng && Number.isFinite(Number(c.cfg.storeLatLng.lat)) ? { lat: Number(c.cfg.storeLatLng.lat), lng: Number(c.cfg.storeLatLng.lng) } : null;
    const pins = []; const lines = [];
    d.pending.filter(hasPoint).forEach((s) => {
      const sel = state.selected.has(Number(s.id)); const kind = d.type(s);
      pins.push({ sale: s, label: `#${s.number}`, color: sel ? '#111827' : kind === 'scheduled' ? '#6D28D9' : kind === 'waiting' ? '#D97706' : '#DC2626', big: sel });
    });
    if (ui.showRoutes) d.routes.forEach((r, ri) => {
      const color = COLORS[ri % COLORS.length]; const path = loja ? [loja] : [];
      (r.sale_ids || []).forEach((id, i) => { const s = d.byId.get(Number(id)); if (hasPoint(s)) { pins.push({ sale: s, label: String(i + 1), color, big: state.focusId === r.id }); path.push(s.delivery_coordinates); } });
      if (path.length > 1) lines.push({ path, color, wide: state.focusId === r.id });
    });
    const pts = [...pins.map((p) => p.sale.delivery_coordinates), ...(loja ? [loja] : [])];
    if (!pts.length) {
      holder.innerHTML = '<div class="dsp-nomap">Nenhum pedido com localização ainda.<br><span class="muted">Pedidos do catálogo online, iFood e 99Food aparecem aqui. Para localizar endereços digitados no balcão, configure o GOOGLE_MAPS_KEY.</span></div>';
      return;
    }
    const W = Math.round(holder.clientWidth) || 1000, H = Math.round(holder.clientHeight) || 760; const m = c.tileMap(pts, W, H, 90, 16); const P = m.project;
    const line = (l) => { const ps = l.path.map(P); const dd = ps.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' '); return `<path d="${dd}" fill="none" stroke="#fff" stroke-width="${l.wide ? 11 : 9}" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/><path d="${dd}" fill="none" stroke="${l.color}" stroke-width="${l.wide ? 6 : 4}" stroke-linecap="round" stroke-linejoin="round"/>`; };
    const pin = (p) => { const q = P(p.sale.delivery_coordinates); const r = p.big ? 17 : 14; return `<g class="dsp-pin" data-sale="${p.sale.id}" role="button" tabindex="0" aria-label="Pedido #${p.sale.number} ${c.esc(d.name(p.sale))}"><title>#${p.sale.number} ${c.esc(d.name(p.sale))}</title><circle cx="${q.x}" cy="${q.y}" r="${r}" fill="${p.color}" stroke="#fff" stroke-width="3"/><text x="${q.x}" y="${q.y + 4}" text-anchor="middle" fill="#fff" font-size="${p.big ? 13 : 11}" font-weight="700">${c.esc(p.label)}</text></g>`; };
    const store = loja ? (() => { const q = P(loja); return `<g><title>${c.esc((window.OPENPDV_CONFIG?.brand?.name) || 'Loja')} (loja)</title><rect x="${q.x - 15}" y="${q.y - 15}" width="30" height="30" rx="8" fill="#042F2E" stroke="#fff" stroke-width="3"/><text x="${q.x}" y="${q.y + 5}" text-anchor="middle" fill="#5EEAD4" font-size="14" font-weight="800">L</text></g>`; })() : '';
    holder.innerHTML = `<svg class="dsp-static${m.tiles ? ' with-tiles' : ''}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Mapa do despacho">${m.tiles}${lines.map(line).join('')}${store}${pins.map(pin).join('')}${m.attribution}</svg>`;
    holder.onclick = (event) => { const g = event.target.closest('[data-sale]'); if (!g) return; const id = Number(g.dataset.sale); state.ctx.focus && state.ctx.focus(id); toggleSelect(id, true); };
  }
  function panTo(sale) { const map = state.map; if (map && hasPoint(sale)) { map.panTo(sale.delivery_coordinates); if (map.getZoom() < 15) map.setZoom(15); } }

  // ---------- ações ----------
  function toggleSelect(id, on) { id = Number(id); if (on === undefined ? state.selected.has(id) : !on) state.selected.delete(id); else state.selected.add(id); renderPanel(); drawMap(); }
  function nearestOrder(sales) {
    const c = state.ctx;
    const withPts = sales.filter(hasPoint); const without = sales.filter((s) => !hasPoint(s));
    if (!ui.optimize || withPts.length < 2) return [...withPts, ...without];
    const items = withPts.map((s) => ({ sale: s, point: s.delivery_coordinates }));
    return [...c.orderStops(items, state.origin).map((x) => x.sale), ...without];
  }
  function createRoute(saleIds, courierId, dispatchNow) {
    const c = state.ctx; const d = data(); const sales = saleIds.map((id) => d.byId.get(Number(id))).filter(Boolean);
    if (!sales.length) return null;
    const ordered = nearestOrder(sales);
    const r = { id: c.uid(d.platform.planned_routes), created_at: c.now(), courier_id: courierId || null, sale_ids: ordered.map((s) => s.id), status: 'planejada' };
    d.platform.planned_routes.push(r); c.savePlatform(d.platform);
    state.selected.clear(); ui.tab = 'rotas'; saveUi();
    if (dispatchNow) dispatchRoute(r.id); else { c.notify(`Rota #${r.id} criada com ${ordered.length} parada(s)`); c.rerender(); }
    return r;
  }
  function dispatchRoute(routeId) {
    const c = state.ctx; const d = data(); const r = d.platform.planned_routes.find((x) => x.id === routeId); if (!r) return;
    const courier = (d.core.couriers || []).find((x) => x.id === r.courier_id && x.enabled);
    if (!courier) return c.notify('Escolha um motoboy ativo para despachar a rota', true);
    const target = d.core.statuses.find((s) => s.type === 'indelivery');
    for (const id of r.sale_ids) {
      const sale = d.byId.get(Number(id)); if (!sale) continue;
      sale.courier_id = courier.id;
      if (target) { sale.status_id = target.id; sale.status_entered_at = c.now(); sale.history ||= []; sale.history.push({ status_id: target.id, at: c.now() }); }
      const ex = d.platform.dispatches.find((x) => x.sale_id === sale.id && x.status !== 'entregue');
      if (ex) Object.assign(ex, { courier_id: courier.id, status: 'em_rota', assigned_at: c.now() });
      else d.platform.dispatches.push({ id: c.uid(d.platform.dispatches), sale_id: sale.id, courier_id: courier.id, status: 'em_rota', assigned_at: c.now(), store_id: d.platform.active_store_id });
      c.queueBotMessage(d.core, d.platform, sale);
    }
    r.status = 'despachada'; r.dispatched_at = c.now(); d.platform.last_route_at = r.dispatched_at;
    c.savePlatform(d.platform); c.saveCore(d.core); c.notify(`Rota #${r.id} despachada com ${courier.name}`); c.rerender();
  }
  function cancelRoute(routeId) {
    const c = state.ctx; const d = data(); const r = d.platform.planned_routes.find((x) => x.id === routeId); if (!r) return;
    if (r.status === 'despachada') return c.notify('Rota já despachada: finalize as entregas pelo app do entregador.', true);
    r.status = 'cancelada'; c.savePlatform(d.platform); c.notify(`Rota #${r.id} cancelada; os pedidos voltaram para pendentes`); c.rerender();
  }
  function removeFromRoute(routeId, saleId) {
    const c = state.ctx; const d = data(); const r = d.platform.planned_routes.find((x) => x.id === routeId); if (!r || r.status === 'despachada') return;
    r.sale_ids = r.sale_ids.filter((id) => Number(id) !== Number(saleId)); if (!r.sale_ids.length) r.status = 'cancelada';
    c.savePlatform(d.platform); c.rerender();
  }
  // sugestão automática: divide os pedidos AGUARDANDO ENTREGA em rotas de até N paradas, por proximidade
  function suggestRoutes() {
    const c = state.ctx; const d = data(); const ready = d.pending.filter((s) => d.type(s) === 'waiting');
    if (!ready.length) return c.notify('Não há pedidos aguardando entrega', true);
    const couriers = (d.core.couriers || []).filter((x) => x.enabled);
    const pool = nearestOrder(ready); let made = 0;
    for (let i = 0; i < pool.length; i += ui.maxStops) {
      const chunk = pool.slice(i, i + ui.maxStops); const courier = couriers.length ? couriers[made % couriers.length] : null;
      const r = { id: c.uid(d.platform.planned_routes), created_at: c.now(), courier_id: courier ? courier.id : null, sale_ids: chunk.map((s) => s.id), status: 'planejada' };
      d.platform.planned_routes.push(r); made++;
    }
    c.savePlatform(d.platform); ui.tab = 'rotas'; saveUi(); c.notify(`${made} rota(s) sugerida(s) com até ${ui.maxStops} paradas`); c.rerender();
  }

  // ---------- painel ----------
  function orderRow(d, s) {
    const c = state.ctx; const e = c.esc; const sel = state.selected.has(Number(s.id)); const age = ageMin(s.created_at); const late = age >= 45;
    const scheduled = d.type(s) === 'scheduled' && s.scheduled_for
      ? `Agendado ${new Date(s.scheduled_for).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
      : '';
    const geo = hasPoint(s) ? '' : ' <span class="chip" title="Endereço ainda sem posição no mapa">sem ponto</span>';
    return `<li class="dsp-order ${sel ? 'sel' : ''}" data-sale="${s.id}"><label class="dsp-check"><input type="checkbox" data-sel="${s.id}" ${sel ? 'checked' : ''} aria-label="Selecionar pedido ${s.number}"></label>
      <button type="button" class="dsp-order-body" data-focus-sale="${s.id}"><span class="dsp-line1"><b>#${s.number}</b> <span class="dsp-name">${e(d.name(s))}</span><span class="dsp-total">${c.brl(d.total(s))}</span></span>
      <span class="dsp-line2">${e(d.district(s) || s.address || 'Endereço não informado')}${geo}</span>
      <span class="dsp-line3"><span class="chip ${scheduled ? 'info' : late ? 'late' : ''}">${c.icon('clock')}${scheduled || ageText(age)}</span>${s.origin === 'site' ? '<span class="chip info">Site</span>' : ''}</span></button></li>`;
  }
  function pendTab(d) {
    const c = state.ctx; const q = ui.search.trim().replace(/^#/, '');
    const match = (s) => !q || String(s.number).includes(q) || d.name(s).toLowerCase().includes(q.toLowerCase());
    const groups = [['scheduled', 'Agendamentos', 'purple'], ['waiting', 'Aguardando entrega', 'amber'], ['production', 'Em preparo', 'red']].map(([key, title, tone]) => {
      const list = d.pending.filter((s) => d.type(s) === key && match(s)).sort((a, b) => new Date(key === 'scheduled' ? (a.scheduled_for || a.created_at) : a.created_at) - new Date(key === 'scheduled' ? (b.scheduled_for || b.created_at) : b.created_at));
      const total = d.pending.filter((s) => d.type(s) === key).length; const closed = ui.closedGroups[key];
      return `<section class="dsp-group"><button type="button" class="dsp-group-head" data-group="${key}" aria-expanded="${!closed}"><span>${title}</span><span class="dsp-badge ${tone}">${total}</span></button>
        ${closed ? '' : `<ul class="dsp-orders">${list.map((s) => orderRow(d, s)).join('') || `<li class="dsp-empty">${q ? 'Nenhum pedido com essa busca.' : 'Nenhum pedido aqui.'}</li>`}</ul>`}</section>`;
    }).join('');
    const ready = d.pending.filter((s) => d.type(s) === 'waiting').length;
    return `${groups}${ready >= 2 ? `<button type="button" class="dsp-suggest" data-act="suggest">${c.icon('arrow')}Sugerir rotas para ${ready} pedidos prontos <small>(até ${ui.maxStops} paradas)</small></button>` : ''}`;
  }
  function routeCard(d, r, ri) {
    const c = state.ctx; const e = c.esc; const color = COLORS[ri % COLORS.length];
    const courier = (d.core.couriers || []).find((x) => x.id === r.courier_id);
    const couriers = (d.core.couriers || []).filter((x) => x.enabled);
    const stops = (r.sale_ids || []).map((id, i) => { const s = d.byId.get(Number(id)); return s ? `<li><span class="dsp-stopn" style="background:${color}">${i + 1}</span><button type="button" class="dsp-stop" data-focus-sale="${s.id}"><b>#${s.number}</b> ${e(d.name(s))}<small>${e(d.district(s) || s.address || '')}</small></button>${r.status === 'planejada' ? `<button type="button" class="dsp-x" data-rm="${r.id}:${s.id}" aria-label="Tirar o pedido ${s.number} da rota">${c.icon('x')}</button>` : ''}</li>` : ''; }).join('');
    const sum = (r.sale_ids || []).reduce((a, id) => a + (d.byId.get(Number(id)) ? d.total(d.byId.get(Number(id))) : 0), 0);
    return `<article class="dsp-route ${state.focusId === r.id ? 'focus' : ''}" data-route="${r.id}" style="--rc:${color}"><header><button type="button" class="dsp-route-title" data-focus-route="${r.id}"><span class="dsp-dot"></span><b>Rota #${r.id}</b><span class="chip ${r.status === 'despachada' ? 'ok' : 'info'}">${r.status === 'despachada' ? 'Despachada' : 'Planejada'}</span></button><span class="muted">${(r.sale_ids || []).filter((id) => d.byId.has(Number(id))).length} parada(s) · ${c.brl(sum)}</span></header>
      <ol class="dsp-stops">${stops}</ol>
      <footer>${r.status === 'planejada' ? `<select data-route-courier="${r.id}" aria-label="Motoboy da rota ${r.id}"><option value="">Escolha o motoboy</option>${couriers.map((x) => `<option value="${x.id}" ${x.id === r.courier_id ? 'selected' : ''}>${e(x.name)}</option>`).join('')}</select>
        <button type="button" class="primary small" data-dispatch-route="${r.id}">${c.icon('bike')}Despachar</button><button type="button" class="small" data-cancel-route="${r.id}">Cancelar</button>` : `<span class="muted">${c.icon('bike')} ${e(courier?.name || 'Sem motoboy')} · saiu às ${new Date(r.dispatched_at || r.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</span>`}</footer></article>`;
  }
  function rotasTab(d) {
    const list = d.routes.filter((r) => (ui.routeStatus === 'all' || (ui.routeStatus === 'sent' ? r.status === 'despachada' : r.status === 'planejada')) && (!ui.routeCourier || String(r.courier_id) === String(ui.routeCourier)));
    const filter = state.filterOpen ? `<div class="dsp-filter"><label class="field">Status da rota<select data-f="routeStatus"><option value="all" ${ui.routeStatus === 'all' ? 'selected' : ''}>Todas</option><option value="plan" ${ui.routeStatus === 'plan' ? 'selected' : ''}>Não despachadas</option><option value="sent" ${ui.routeStatus === 'sent' ? 'selected' : ''}>Despachadas</option></select></label>
      <label class="field">Motoboy<select data-f="routeCourier"><option value="">Todos</option>${(d.core.couriers || []).map((x) => `<option value="${x.id}" ${String(ui.routeCourier) === String(x.id) ? 'selected' : ''}>${state.ctx.esc(x.name)}</option>`).join('')}</select></label></div>` : '';
    return `${filter}${list.map((r) => routeCard(d, r, d.routes.indexOf(r))).join('') || '<p class="dsp-empty">Nenhuma rota por aqui. Selecione pedidos em "Pendentes" e toque em "+ Rota".</p>'}`;
  }
  function settingsPanel() {
    return `<div class="dsp-pop" role="dialog" aria-label="Configurações do mapa"><h3>Configurações</h3>
      <label class="dsp-switch"><input type="checkbox" data-s="optimize" ${ui.optimize ? 'checked' : ''}><span>Melhorar trajetos (ordenar paradas pelo menor caminho)</span></label>
      <label class="dsp-switch"><input type="checkbox" data-s="showRoutes" ${ui.showRoutes ? 'checked' : ''}><span>Mostrar rotas no mapa</span></label>
      <label class="field">Paradas por rota (máx.)<input type="number" min="1" max="8" value="${ui.maxStops}" data-s="maxStops"></label></div>`;
  }
  function renderPanel() {
    const slot = state.slot; if (!slot || !slot.isConnected) return; const c = state.ctx; const d = data();
    const nSel = [...state.selected].filter((id) => d.pending.some((s) => Number(s.id) === id)).length;
    const last = d.platform.last_route_at ? new Date(d.platform.last_route_at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : null;
    const panel = slot.querySelector('#dspPanel'); const keepScroll = panel.querySelector('.dsp-scroll')?.scrollTop || 0;
    panel.innerHTML = `<div class="dsp-tabs" role="tablist"><button role="tab" aria-selected="${ui.tab === 'pend'}" data-tab="pend">${d.pending.length} pendentes</button><button role="tab" aria-selected="${ui.tab === 'rotas'}" data-tab="rotas">${d.routes.length} rotas</button></div>
      <div class="dsp-tools"><label class="dsp-search">${c.icon('search')}<input type="search" placeholder="Buscar por número ou nome" value="${c.esc(ui.search)}" data-search aria-label="Buscar pedido"></label>
        ${ui.tab === 'pend' ? `<button type="button" class="primary" data-act="new-route" ${nSel ? '' : 'aria-disabled="true"'}>+ Rota${nSel ? ` (${nSel})` : ''}</button>` : `<button type="button" data-act="filter" aria-pressed="${state.filterOpen}">Filtrar</button>`}</div>
      ${state.dialog ? `<div class="dsp-dialog" role="dialog" aria-label="Nova rota"><b>Nova rota com ${nSel} pedido(s)</b><label class="field">Motoboy<select data-new-courier><option value="">Escolher depois</option>${(d.core.couriers || []).filter((x) => x.enabled).map((x) => `<option value="${x.id}" ${x.is_default ? 'selected' : ''}>${c.esc(x.name)}</option>`).join('')}</select></label><div class="dsp-dialog-actions"><button type="button" class="primary small" data-act="create">Criar rota</button><button type="button" class="small" data-act="create-send">Criar e despachar</button><button type="button" class="small" data-act="dialog-close">Cancelar</button></div></div>` : ''}
      <div class="dsp-scroll">${ui.tab === 'pend' ? pendTab(d) : rotasTab(d)}</div>
      <div class="dsp-foot"><span>${d.all.length} entregas ativas · ${d.routes.filter((r) => r.status === 'despachada').length} em rota</span><span class="muted">${last ? `Última rota despachada em ${last}` : 'Nenhuma rota despachada ainda'}</span></div>`;
    panel.querySelector('.dsp-scroll').scrollTop = keepScroll;
    const pop = slot.querySelector('#dspSettings'); pop.innerHTML = state.settingsOpen ? settingsPanel() : '';
  }

  function bind(slot) {
    const c = state.ctx;
    slot.onclick = (ev) => {
      const t = ev.target;
      const tab = t.closest('[data-tab]'); if (tab) { ui.tab = tab.dataset.tab; saveUi(); return renderPanel(); }
      const grp = t.closest('[data-group]'); if (grp) { ui.closedGroups[grp.dataset.group] = !ui.closedGroups[grp.dataset.group]; saveUi(); return renderPanel(); }
      const act = t.closest('[data-act]');
      if (act) {
        const a = act.dataset.act;
        if (a === 'new-route') { const d = data(); const n = [...state.selected].filter((id) => d.pending.some((s) => Number(s.id) === id)).length; if (!n) return c.notify('Selecione ao menos um pedido pendente', true); state.dialog = true; return renderPanel(); }
        if (a === 'dialog-close') { state.dialog = false; return renderPanel(); }
        if (a === 'create' || a === 'create-send') { const cid = Number(slot.querySelector('[data-new-courier]')?.value) || null; if (a === 'create-send' && !cid) return c.notify('Escolha o motoboy para despachar', true); const ids = [...state.selected]; state.dialog = false; return createRoute(ids, cid, a === 'create-send'); }
        if (a === 'suggest') return suggestRoutes();
        if (a === 'filter') { state.filterOpen = !state.filterOpen; return renderPanel(); }
        if (a === 'settings') { state.settingsOpen = !state.settingsOpen; return renderPanel(); }
      }
      const f = t.closest('[data-focus-sale]'); if (f) { const d = data(); const s = d.byId.get(Number(f.dataset.focusSale)); state.focusId = null; panTo(s); return; }
      const fr = t.closest('[data-focus-route]'); if (fr) { state.focusId = Number(fr.dataset.focusRoute); const d = data(); const r = d.routes.find((x) => x.id === state.focusId); const s = r && d.byId.get(Number(r.sale_ids[0])); drawMap(); renderPanel(); panTo(s); return; }
      const dr = t.closest('[data-dispatch-route]'); if (dr) { const id = Number(dr.dataset.dispatchRoute); const d = data(); const r = d.platform.planned_routes.find((x) => x.id === id); const sel = slot.querySelector(`[data-route-courier="${id}"]`); if (sel && sel.value) { r.courier_id = Number(sel.value); c.savePlatform(d.platform); } return dispatchRoute(id); }
      const cr = t.closest('[data-cancel-route]'); if (cr) return cancelRoute(Number(cr.dataset.cancelRoute));
      const rm = t.closest('[data-rm]'); if (rm) { const [r, s] = rm.dataset.rm.split(':').map(Number); return removeFromRoute(r, s); }
    };
    slot.onchange = (ev) => {
      const t = ev.target;
      if (t.matches('[data-sel]')) return toggleSelect(t.dataset.sel, t.checked);
      if (t.matches('[data-f]')) { ui[t.dataset.f] = t.value; saveUi(); return renderPanel(); }
      if (t.matches('[data-route-courier]')) { const d = data(); const r = d.platform.planned_routes.find((x) => x.id === Number(t.dataset.routeCourier)); if (r) { r.courier_id = Number(t.value) || null; c.savePlatform(d.platform); } return; }
      if (t.matches('[data-s]')) { const k = t.dataset.s; ui[k] = t.type === 'checkbox' ? t.checked : Math.min(8, Math.max(1, Number(t.value) || 4)); saveUi(); drawMap(); return renderPanel(); }
    };
    slot.oninput = (ev) => { if (ev.target.matches('[data-search]')) { ui.search = ev.target.value; const pos = ev.target.selectionStart; renderPanel(); const i = slot.querySelector('[data-search]'); i.focus(); i.setSelectionRange(pos, pos); } };
    slot.onkeydown = (ev) => { if (ev.key === 'Escape' && (state.dialog || state.settingsOpen)) { state.dialog = false; state.settingsOpen = false; renderPanel(); } };
  }

  function mount(slot, ctx) {
    state.ctx = ctx; state.slot = slot;
    slot.innerHTML = `<section class="dsp" aria-label="Despacho de entregas"><aside class="dsp-panel" id="dspPanel"></aside><div class="dsp-map"><div id="dspMap" class="dsp-mapholder"></div>
      <button type="button" class="dsp-gear" data-act="settings" aria-label="Configurações do mapa" aria-expanded="${state.settingsOpen}">${ctx.icon('gear')}</button><div id="dspSettings"></div></div></section>`;
    bind(slot); renderPanel(); drawMap();
    clearInterval(state.timer); state.timer = setInterval(() => { if (!slot.isConnected) return clearInterval(state.timer); renderPanel(); }, 30000);
    if (window.__dspRefresh) window.removeEventListener('openpdv:incoming', window.__dspRefresh);
    window.__dspRefresh = () => { if (state.slot && state.slot.isConnected) { renderPanel(); drawMap(); } };
    window.addEventListener('openpdv:incoming', window.__dspRefresh);
  }
  window.OpenPDVDispatch = { mount, _state: state, _ui: ui };
})();
