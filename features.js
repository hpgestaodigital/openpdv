/* OpenPDV — multi-loja, despacho, app do entregador, integrações e catálogo online.
 * O núcleo do PDV continua em app.js. Este módulo adiciona capacidades que podem evoluir
 * para um backend compartilhado sem expor segredos no navegador.
 */
(function () {
  'use strict';

  const CORE_KEY = 'openpdv.v1';
  const PLATFORM_KEY = 'openpdv.platform.v1';
  const BRAND = (window.OPENPDV_CONFIG && window.OPENPDV_CONFIG.brand) || {};
  const STORE_DEFAULTS = (window.OPENPDV_CONFIG && window.OPENPDV_CONFIG.store) || {};
  const ADDON_ROUTES = new Set(['motoboys', 'entregador', 'integracoes', 'multiloja', 'loja', 'impressoes']);
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const digits = (value) => String(value || '').replace(/\D/g, '');
  const now = () => new Date().toISOString();
  const today = () => new Date().toLocaleDateString('sv-SE');
  const brl = (cents) => ((Number(cents) || 0) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const uid = (list, key = 'id') => list.reduce((max, item) => Math.max(max, Number(item[key]) || 0), 0) + 1;
  const clone = (value) => JSON.parse(JSON.stringify(value));
  const route = () => (location.hash.replace(/^#\//, '').split('?')[0] || 'pedidos');
  const icon = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const pageHead = (title, subtitle = '', right = '') => `<div class="page-head"><div><h1>${esc(title)}</h1>${subtitle ? `<p>${subtitle}</p>` : ''}</div>${right}</div>`;
  const publicConfigReady = fetch('/api/integrations/public').then((response) => response.ok ? response.json() : {}).then((data) => {
    window.OPENPDV_CONFIG ||= {};
    if (data.googleMapsKey) window.OPENPDV_CONFIG.googleMapsKey = data.googleMapsKey;
    if (data.storeAddress) window.OPENPDV_CONFIG.storeAddress = data.storeAddress;
  }).catch(() => {});
  let ifoodPollTimer = null, ifoodPollBusy = false, food99PollBusy = false;

  function loadCore() {
    try { return JSON.parse(localStorage.getItem(CORE_KEY)) || {}; } catch { return {}; }
  }

  function saveCore(core) {
    localStorage.setItem(CORE_KEY, JSON.stringify(core));
    const platform = loadPlatform();
    const active = platform.stores.find((store) => store.id === platform.active_store_id);
    if (active) active.snapshot = clone(core);
    savePlatform(platform);
  }

  function platformSeed(core) {
    return {
      active_store_id: 'loja-1',
      stores: [{ id: 'loja-1', name: core.store?.name || BRAND.name || 'Minha Loja', slug: 'minha-loja', snapshot: clone(core), created_at: now() }],
      integrations: {
        ifood: { name: 'iFood', enabled: false, mode: 'sandbox', merchant_id: '', auto_confirm: true, import_delivery_fee: true, import_service_fee: true, edit_catalog: false, status: 'aguardando credenciais' },
        food99: { name: '99Food', enabled: false, mode: 'sandbox', merchant_id: '', default_offline_payment: 'Dinheiro', status: 'aguardando homologação' },
        meta: { name: 'Meta', enabled: false, pixel_id: '', status: 'não configurado' },
        google: { name: 'Google', enabled: false, measurement_id: '', ads_customer_id: '', status: 'não configurado' },
        waha: { name: 'WAHA', enabled: false, session: 'default', status: 'não configurado' },
        asaas: { name: 'Asaas Pix', enabled: false, mode: 'sandbox', status: 'aguardando chave no servidor' },
      },
      bot: {
        enabled: true,
        automatic_answering: true,
        sale_tracking: true,
        status_notifications: { production: true, waiting: true, indelivery: true, done: true, cancel: true },
        correction_enabled: true,
        correction_template: 'Desculpe! Enviamos por engano uma atualização anterior do pedido #{numero}. O status correto agora é: {status}.',
        channels: { delivery: true, counter: true, ticket: false },
        accepts: { delivery: true, pickup: true },
        identification: 'Olá! Sou o assistente virtual da {loja}.',
        salutation: 'Como posso ajudar?',
        pix_message: 'Para pagar por Pix, aguarde os dados enviados pela loja.',
        farewell: 'Obrigado pelo pedido! Se precisar, responda esta conversa.',
        templates: {
          production: 'Recebemos seu pedido #{numero} e ele já está em preparo.',
          waiting: 'Seu pedido #{numero} está pronto e aguarda o entregador.',
          indelivery: 'Seu pedido #{numero} saiu para entrega com {entregador}.',
          done: 'Pedido #{numero} entregue. Obrigado pela preferência!',
          cancel: 'O pedido #{numero} foi cancelado. Fale com a loja se precisar de ajuda.',
        },
      },
      printing: {
        layout_version: 3,
        active_layout: { cashier: 'delivery', kitchen: 'delivery', smartpos: 'delivery' },
        destinations: { cashier: true, kitchen: true, smartpos: false },
        options: { item_code: false, item_value: true, barcode: true, partial_cut: false, total_cut: true, font_size: 11 },
        confirmations: { printer_start: 'ask', delivery_sale: 'always', delivery_fiscal: 'ask', ticket_sale: 'ask', ticket_fiscal: 'ask', table_sale: 'ask', table_fiscal: 'ask' },
        jobs: [],
      },
      locations: {},
      dispatches: [],
      planned_routes: [],
      outbox: [],
      marketing_events: [],
      catalog: { enabled: true, slug: 'minha-loja', headline: 'Peça online e receba onde estiver.', cart: [] },
      updated_at: now(),
    };
  }

  function loadPlatform() {
    const core = loadCore();
    try {
      const parsed = JSON.parse(localStorage.getItem(PLATFORM_KEY));
      if (parsed?.stores?.length) {
        parsed.locations ||= {};
        parsed.dispatches ||= [];
        parsed.planned_routes ||= [];
        parsed.outbox ||= [];
        parsed.outbox.forEach((item) => { if (item.chat_id) item.chat_id = whatsappChatId(item.chat_id); });
        parsed.marketing_events ||= [];
        parsed.catalog ||= { enabled: true, slug: 'minha-loja', headline: 'Peça online e receba onde estiver.', cart: [] };
        parsed.catalog.cart ||= [];
        parsed.bot ||= {};
        parsed.bot.enabled ??= true;
        parsed.bot.automatic_answering ??= true;
        parsed.bot.sale_tracking ??= true;
        parsed.bot.status_notifications ||= { production: true, waiting: true, indelivery: true, done: true, cancel: true };
        parsed.bot.correction_enabled ??= true;
        parsed.bot.correction_template ||= 'Desculpe! Enviamos por engano uma atualização anterior do pedido #{numero}. O status correto agora é: {status}.';
        parsed.bot.channels ||= { delivery: true, counter: true, ticket: false };
        parsed.bot.accepts ||= { delivery: true, pickup: true };
        parsed.bot.identification ||= 'Olá! Sou o assistente virtual da {loja}.';
        parsed.bot.salutation ||= 'Como posso ajudar?';
        parsed.bot.pix_message ||= 'Para pagar por Pix, aguarde os dados enviados pela loja.';
        parsed.bot.farewell ||= 'Obrigado pelo pedido! Se precisar, responda esta conversa.';
        parsed.bot.templates ||= platformSeed(core).bot.templates;
        parsed.printing ||= platformSeed(core).printing;
        parsed.printing.destinations ||= { cashier: true, kitchen: true, smartpos: false };
        parsed.printing.jobs ||= [];
        if (parsed.printing.layout_version !== 3) {
          parsed.printing.layout_version = 3;
          parsed.printing.templates = {};
          parsed.printing.options = { item_code: false, item_value: true, barcode: true, partial_cut: false, total_cut: true, ...(parsed.printing.options || {}) };
          parsed.printing.options.barcode = true;
          parsed.printing.confirmations ||= platformSeed(core).printing.confirmations;
          parsed.printing.confirmations.delivery_sale = 'always';
        }
        parsed.printing.options ||= platformSeed(core).printing.options;
        parsed.printing.options.font_size ||= 11;
        parsed.integrations ||= platformSeed(core).integrations;
        Object.entries(platformSeed(core).integrations).forEach(([key, value]) => { parsed.integrations[key] = { ...value, ...(parsed.integrations[key] || {}) }; });
        return parsed;
      }
    } catch { /* start with a clean platform shell */ }
    const seeded = platformSeed(core);
    localStorage.setItem(PLATFORM_KEY, JSON.stringify(seeded));
    return seeded;
  }

  function savePlatform(platform) {
    platform.updated_at = now();
    localStorage.setItem(PLATFORM_KEY, JSON.stringify(platform));
  }

  function notify(message, error = false) {
    const toast = $('#toast');
    if (!toast) return;
    toast.textContent = message;
    toast.className = `toast${error ? ' error' : ''}`;
    clearTimeout(notify.timer);
    notify.timer = setTimeout(() => toast.classList.add('hidden'), 2800);
  }

  function statusType(core, sale) {
    return core.statuses?.find((status) => status.id === sale.status_id)?.type || 'production';
  }

  function statusName(core, sale) {
    return core.statuses?.find((status) => status.id === sale.status_id)?.name || 'Em andamento';
  }

  const BOT_STATUS_LABELS = { production: 'Em preparo', waiting: 'Aguardando entrega', indelivery: 'Saiu para entrega', done: 'Entregue', cancel: 'Cancelado' };

  function activeStore(platform) {
    return platform.stores.find((store) => store.id === platform.active_store_id) || platform.stores[0];
  }

  function blankStoreSnapshot(source, name) {
    const next = clone(source);
    next.store = { ...(next.store || {}), name, open: false };
    next.sales = [];
    next.cashiers = [];
    next.customers = [];
    next.couriers = [];
    next.counters = { day: today(), delivery_number: 0 };
    return next;
  }

  function ensureStoreSwitcher() {
    const platform = loadPlatform();
    const brand = $('.brand');
    if (!brand || $('#storeSwitcher')) return;
    const cloudStores = window.OpenPDVCloud?.stores?.() || [];
    if (cloudStores.length) {
      const activeId = window.OpenPDVCloud.activeStoreId();
      const wrap = document.createElement('label');
      wrap.className = 'store-switcher';
      wrap.innerHTML = `<span class="sr-only">Loja ativa</span><select id="storeSwitcher" aria-label="Loja ativa">${cloudStores.map((item) => `<option value="${esc(item.id)}" ${item.id === activeId ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>`;
      brand.after(wrap);
      $('#storeSwitcher').onchange = async (event) => { event.target.disabled = true; try { await window.OpenPDVCloud.switchStore(event.target.value); } catch (error) { event.target.disabled = false; notify(error.message, true); } };
      return;
    }
    const wrap = document.createElement('label');
    wrap.className = 'store-switcher';
    wrap.innerHTML = `<span class="sr-only">Loja ativa</span><select id="storeSwitcher" aria-label="Loja ativa">${platform.stores.map((store) => `<option value="${esc(store.id)}" ${store.id === platform.active_store_id ? 'selected' : ''}>${esc(store.name)}</option>`).join('')}</select></label>`;
    brand.after(wrap);
    $('#storeSwitcher').onchange = (event) => {
      const latest = loadPlatform();
      const current = latest.stores.find((store) => store.id === latest.active_store_id);
      if (current) current.snapshot = loadCore();
      const target = latest.stores.find((store) => store.id === event.target.value);
      if (!target) return;
      latest.active_store_id = target.id;
      savePlatform(latest);
      localStorage.setItem(CORE_KEY, JSON.stringify(target.snapshot));
      location.reload();
    };
  }

  function renderMotoboys(app) {
    const core = loadCore();
    const platform = loadPlatform();
    const activeSales = (core.sales || []).filter((sale) => ownDelivery(sale) && !['done', 'cancel'].includes(statusType(core, sale)));
    const rows = (core.couriers || []).map((courier) => {
      const location = platform.locations[courier.id];
      const jobs = platform.dispatches.filter((dispatch) => dispatch.courier_id === courier.id && dispatch.status !== 'entregue').length;
      return `<tr><td><b>${esc(courier.name)}</b>${courier.is_default ? ' <span class="chip info">Padrão</span>' : ''}<br><span class="muted">${esc(courier.phone || 'sem telefone')}</span></td><td>${esc(courier.vehicle || 'Moto')}<br><span class="muted">${esc(courier.plate || 'sem placa')}</span></td><td>${courier.payment_type === 'shift' ? 'Por turno' : 'Diária'}<br><span class="money">${brl(courier.delivery_value || 0)}</span></td><td><span class="chip ${courier.enabled ? 'ok' : ''}">${courier.enabled ? 'Ativo' : 'Inativo'}</span></td><td>${jobs}</td><td>${location ? `${new Date(location.at).toLocaleTimeString('pt-BR')}<br><a target="_blank" rel="noopener" href="https://www.google.com/maps?q=${location.lat},${location.lng}">abrir mapa</a>` : '<span class="muted">Sem sinal</span>'}</td><td><button class="small" data-courier-access="${courier.id}">Acesso ao app</button> <button class="small" data-toggle-courier="${courier.id}">${courier.enabled ? 'Desativar' : 'Ativar'}</button></td></tr>`;
    }).join('');
    const dispatchRows = activeSales.map((sale) => {
      const customer = core.customers?.find((item) => item.id === sale.customer_id);
      return `<tr><td>#${sale.number}</td><td>${esc(customer?.name || sale.customer_label || 'Cliente')}</td><td>${esc(sale.address || 'Endereço não informado')}</td><td>${esc(statusName(core, sale))}</td><td><select aria-label="Motoboy do pedido ${sale.number}" data-courier-for="${sale.id}"><option value="">Selecione</option>${(core.couriers || []).filter((courier) => courier.enabled).map((courier) => `<option value="${courier.id}" ${sale.courier_id === courier.id ? 'selected' : ''}>${esc(courier.name)}</option>`).join('')}</select></td><td><button class="primary small" data-dispatch="${sale.id}">${icon('bike')}Despachar</button></td></tr>`;
    }).join('');
    app.innerHTML = pageHead('Despacho e motoboys', 'Cadastro, escala, pedidos em rota e última posição recebida.', `<a class="btn" href="/pdv/entregador/" target="_blank" rel="noopener">Abrir app do entregador</a>`) + `
      <div id="dispatchSlot"></div>
      <div class="feature-grid" style="margin-top:var(--s-4)">
        <section class="card"><h2 class="section-title">Cadastrar motoboy</h2><form id="courierForm" class="stack"><label class="field">Nome<input id="courierName" required></label><label class="field">Telefone<input id="courierPhone" inputmode="tel"></label><div class="row"><label class="field grow">Veículo<select id="courierVehicle"><option>Moto</option><option>Bicicleta</option><option>Carro</option></select></label><label class="field grow">Placa<input id="courierPlate" maxlength="8"></label></div><div class="row"><label class="field grow">Remuneração<select id="courierPaymentType"><option value="daily">Diária</option><option value="shift">Por turno</option></select></label><label class="field grow">Valor<input id="courierValue" inputmode="decimal" placeholder="0,00" value="${STORE_DEFAULTS.courierDailyRate ? (STORE_DEFAULTS.courierDailyRate / 100).toFixed(2).replace('.', ',') : ''}"></label></div><label class="check"><input type="checkbox" id="courierService"> Usar serviço de entrega</label><label class="check"><input type="checkbox" id="courierDefault"> Entregador padrão</label><button class="primary">Cadastrar</button></form></section>
        <section class="card span-2"><h2 class="section-title">Equipe</h2><div class="table-wrap"><table><thead><tr><th>Motoboy</th><th>Veículo</th><th>Remuneração</th><th>Status</th><th>Rotas</th><th>Último GPS</th><th></th></tr></thead><tbody>${rows || '<tr><td colspan="7" class="muted">Nenhum motoboy cadastrado.</td></tr>'}</tbody></table></div></section>
      </div>
      <section class="card" style="margin-top:var(--s-4)"><h2 class="section-title">Fila de despacho</h2><div class="table-wrap"><table><thead><tr><th>Pedido</th><th>Cliente</th><th>Destino</th><th>Etapa</th><th>Motoboy</th><th></th></tr></thead><tbody>${dispatchRows || '<tr><td colspan="6" class="muted">Não há entregas pendentes.</td></tr>'}</tbody></table></div></section>`;

    if (window.OpenPDVDispatch) window.OpenPDVDispatch.mount($('#dispatchSlot', app), {
      getCore: loadCore, getPlatform: loadPlatform, saveCore, savePlatform, statusType, statusName, ownDelivery, esc, brl, icon, notify, uid, now, queueBotMessage,
      rerender: renderAddon, mapsKey, loadGoogleMaps, geocode, storePinIcon, orderStops, tileMap, cfg: window.OPENPDV_CONFIG || {}
    });
    $('#courierForm', app).onsubmit = (event) => {
      event.preventDefault();
      const name = $('#courierName', app).value.trim();
      if (!name) return;
      core.couriers ||= [];
      if ($('#courierDefault', app).checked) core.couriers.forEach((item) => { item.is_default = false; });
      core.couriers.push({ id: uid(core.couriers), name, phone: digits($('#courierPhone', app).value), vehicle: $('#courierVehicle', app).value, plate: $('#courierPlate', app).value.toUpperCase(), payment_type: $('#courierPaymentType', app).value, delivery_value: Math.round((Number($('#courierValue', app).value.replace(',', '.')) || 0) * 100), use_delivery_service: $('#courierService', app).checked, is_default: $('#courierDefault', app).checked, enabled: true });
      saveCore(core); renderAddon(); notify('Motoboy cadastrado');
    };
    app.onclick = async (event) => {
      const access = event.target.closest('[data-courier-access]');
      if (access) {
        const courier = core.couriers.find((item) => item.id === Number(access.dataset.courierAccess));
        if (!courier?.phone || digits(courier.phone).length < 10) return notify('Cadastre o celular do motoboy com DDD antes de criar o acesso', true);
        const cloudId = window.OpenPDVCloud?.courierCloudId?.(courier.id);
        if (!cloudId) return notify('Motoboy ainda não sincronizado com a nuvem. Aguarde alguns segundos e tente de novo.', true);
        const password = prompt(`Senha do app do entregador para ${courier.name} (mínimo 6 caracteres).\nO login será o celular ${courier.phone}.`, '');
        if (password == null) return; if (password.length < 6) return notify('A senha precisa ter pelo menos 6 caracteres', true);
        access.disabled = true;
        try {
          const token = window.OpenPDVAuth ? await window.OpenPDVAuth.token() : '';
          const response = await fetch('/api/couriers/access', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ courierId: cloudId, phone: courier.phone, password }) });
          const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || 'Falha ao criar o acesso');
          notify(`Acesso pronto: ${courier.name} entra em ${location.origin}${location.pathname.replace(/[^/]*$/, '')}entregador/ com o celular ${courier.phone}`);
        } catch (error) { notify(error.message, true); } finally { access.disabled = false; }
        return;
      }
      const toggle = event.target.closest('[data-toggle-courier]');
      if (toggle) {
        const courier = core.couriers.find((item) => item.id === Number(toggle.dataset.toggleCourier));
        courier.enabled = !courier.enabled;
        saveCore(core); renderAddon(); return notify('Cadastro atualizado');
      }
      const button = event.target.closest('[data-dispatch]');
      if (!button) return;
      const sale = core.sales.find((item) => item.id === Number(button.dataset.dispatch));
      const select = $(`[data-courier-for="${sale.id}"]`, app);
      const courierId = Number(select.value);
      if (!courierId) return notify('Selecione um motoboy', true);
      const target = core.statuses.find((status) => status.type === 'indelivery');
      sale.courier_id = courierId;
      if (target) {
        sale.status_id = target.id;
        sale.status_entered_at = now();
        sale.history ||= [];
        sale.history.push({ status_id: target.id, at: now() });
      }
      const existing = platform.dispatches.find((item) => item.sale_id === sale.id && item.status !== 'entregue');
      if (existing) Object.assign(existing, { courier_id: courierId, status: 'em_rota', assigned_at: now() });
      else platform.dispatches.push({ id: uid(platform.dispatches), sale_id: sale.id, courier_id: courierId, status: 'em_rota', assigned_at: now(), store_id: platform.active_store_id });
      queueBotMessage(core, platform, sale);
      savePlatform(platform); saveCore(core); renderAddon(); notify(`Pedido #${sale.number} despachado`);
    };
  }

  // Mapa real (Google Maps). Endereço -> ponto é feito no navegador pelo Geocoder do Google; o resultado fica no pedido (delivery_coordinates).
  const mapsKey = () => (window.OPENPDV_CONFIG || {}).googleMapsKey || '';
  let mapsPromise = null;
  function loadGoogleMaps() {
    if (window.google && window.google.maps && window.google.maps.Geocoder) return Promise.resolve();
    if (!mapsPromise) mapsPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      const timer = setTimeout(fail, 12000);
      function fail() {
        clearTimeout(timer);
        s.remove();
        mapsPromise = null;
        reject(new Error('Google Maps indisponível'));
      }
      window.__gmReady = () => { clearTimeout(timer); resolve(); };
      window.gm_authFailure = () => {
        fail();
        window.dispatchEvent(new Event('openpdv:maps-auth-failed'));
      };
      s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(mapsKey())}&callback=__gmReady&language=pt-BR&region=BR`;
      s.async = true; s.onerror = fail;
      document.head.appendChild(s);
    });
    return mapsPromise;
  }
  const geocode = (address) => new Promise((resolve) => new window.google.maps.Geocoder().geocode({ address, region: 'br' }, (r, st) => resolve(st === 'OK' && r && r[0] ? { lat: r[0].geometry.location.lat(), lng: r[0].geometry.location.lng() } : null)));
  const kmBetween = (a, b) => Math.hypot(a.lat - b.lat, (a.lng - b.lng) * Math.cos(a.lat * Math.PI / 180)) * 111;
  function orderStops(items, origin) {
    // até 8 paradas: testa todas as ordens e fica com a de menor caminho (ida e volta à loja); acima disso, vizinho mais próximo
    const start = origin || (items[0] && items[0].point);
    if (!start || items.length < 2) return [...items];
    if (items.length <= 8) {
      let best = null; let bestLen = Infinity; const n = items.length; const used = new Array(n).fill(false); const cur = [];
      const walk = (pos, len) => {
        if (len >= bestLen) return;
        if (cur.length === n) { const total = len + kmBetween(pos, start); if (total < bestLen) { bestLen = total; best = [...cur]; } return; }
        for (let i = 0; i < n; i++) { if (used[i]) continue; used[i] = true; cur.push(items[i]); walk(items[i].point, len + kmBetween(pos, items[i].point)); cur.pop(); used[i] = false; }
      };
      walk(start, 0);
      return best || [...items];
    }
    const rest = [...items]; const out = [];
    let at = origin; if (!at) { const first = rest.shift(); out.push(first); at = first.point; }
    while (rest.length) { let k = 0; rest.forEach((x, i) => { if (kmBetween(at, x.point) < kmBetween(at, rest[k].point)) k = i; }); const next = rest.splice(k, 1)[0]; out.push(next); at = next.point; }
    return out;
  }
  // Grampo (pin) da loja com a logo da marca, desenhado em canvas (a logo é do mesmo domínio, então não "contamina" o canvas)
  function storePinIcon() {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const k = 0.55, W = 64, H = 82, R = 26, cx = W / 2, cy = 30, c = document.createElement('canvas'); c.width = W * 2; c.height = H * 2;
          const g = c.getContext('2d'); g.scale(2, 2);
          g.beginPath(); g.moveTo(cx, H - 2); g.bezierCurveTo(cx - 8, H - 18, cx - R - 4, cy + 16, cx - R - 4, cy); g.arc(cx, cy, R + 4, Math.PI, 0); g.bezierCurveTo(cx + R + 4, cy + 16, cx + 8, H - 18, cx, H - 2); g.closePath();
          g.fillStyle = '#14B8A6'; g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 4; g.shadowOffsetY = 2; g.fill(); g.shadowColor = 'transparent'; g.lineWidth = 2; g.strokeStyle = '#042F2E'; g.stroke();
          g.save(); g.beginPath(); g.arc(cx, cy, R, 0, Math.PI * 2); g.clip(); g.drawImage(img, cx - R, cy - R, R * 2, R * 2); g.restore();
          resolve({ url: c.toDataURL('image/png'), scaledSize: new window.google.maps.Size(Math.round(W * k), Math.round(H * k)), anchor: new window.google.maps.Point(Math.round(cx * k), Math.round((H - 2) * k)) });
        } catch { resolve(null); }
      };
      img.onerror = () => resolve(null);
      img.src = BRAND.logo || 'assets/brand/logo.svg';
    });
  }

  let gpsTimer = null;
  let gpsCourierId = null;
  async function saveGpsPosition(courierId, position) {
    const platform = loadPlatform();
    const previous = platform.locations[courierId]?.history || [];
    const point = { lat: position.coords.latitude, lng: position.coords.longitude, accuracy: Math.round(position.coords.accuracy || 0), at: now() };
    platform.locations[courierId] = { ...point, history: [...previous, point].slice(-120) };
    savePlatform(platform);
    if (window.OpenPDVCloud?.saveCourierLocation) {
      try { await window.OpenPDVCloud.saveCourierLocation(courierId, point); }
      catch (error) { console.warn('Posição mantida localmente; envio à nuvem falhou', error); }
    }
    if (route() === 'entregador') renderAddon();
  }

  const cloudGpsLoaded = new Set();
  async function hydrateGpsHistory(courierId) {
    if (!courierId || cloudGpsLoaded.has(courierId) || !window.OpenPDVCloud?.loadCourierLocations) return;
    cloudGpsLoaded.add(courierId);
    try {
      const history = await window.OpenPDVCloud.loadCourierLocations(courierId, 120); if (!history.length) return;
      const platform = loadPlatform(); const last = history[history.length - 1];
      platform.locations[courierId] = { ...last, history }; savePlatform(platform);
      if (route() === 'entregador') renderAddon();
    } catch (error) { cloudGpsLoaded.delete(courierId); console.warn('Não foi possível carregar o histórico de GPS', error); }
  }

  // Mapa em blocos (OpenStreetMap por padrão, sem chave) usado no trajeto do entregador e no despacho sem Google Maps.
  // config.js → mapTiles: troque o endereço dos blocos ou deixe '' para desenhar sem mapa de fundo.
  const MAP_TILES = (window.OPENPDV_CONFIG && typeof window.OPENPDV_CONFIG.mapTiles === 'string') ? window.OPENPDV_CONFIG.mapTiles : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const MAP_ATTRIBUTION = (window.OPENPDV_CONFIG && window.OPENPDV_CONFIG.mapAttribution) || '© OpenStreetMap';
  function tileMap(points, W, H, pad, maxZoom = 17) {
    const merc = (point, z) => { const size = 256 * 2 ** z; const s = Math.sin((point.lat * Math.PI) / 180); return { x: ((point.lng + 180) / 360) * size, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size }; };
    let z = maxZoom; let px = [];
    for (; z > 3; z--) {
      px = points.map((point) => merc(point, z));
      const xs = px.map((p) => p.x); const ys = px.map((p) => p.y);
      if (Math.max(...xs) - Math.min(...xs) <= W - pad * 2 && Math.max(...ys) - Math.min(...ys) <= H - pad * 2) break;
    }
    const xs = px.map((p) => p.x); const ys = px.map((p) => p.y);
    const ox = (Math.min(...xs) + Math.max(...xs)) / 2 - W / 2; const oy = (Math.min(...ys) + Math.max(...ys)) / 2 - H / 2;
    let tiles = '';
    if (MAP_TILES) {
      const max = 2 ** z;
      for (let tx = Math.floor(ox / 256); tx <= Math.floor((ox + W) / 256); tx++) {
        for (let ty = Math.floor(oy / 256); ty <= Math.floor((oy + H) / 256); ty++) {
          if (ty < 0 || ty >= max) continue;
          const url = MAP_TILES.replace('{z}', z).replace('{x}', ((tx % max) + max) % max).replace('{y}', ty);
          tiles += `<image href="${esc(url)}" x="${(tx * 256 - ox).toFixed(1)}" y="${(ty * 256 - oy).toFixed(1)}" width="256" height="256"/>`;
        }
      }
    }
    const project = (point) => { const p = merc(point, z); return { x: +(p.x - ox).toFixed(1), y: +(p.y - oy).toFixed(1) }; };
    const attribution = tiles ? `<g class="map-attr"><rect x="${W - 132}" y="${H - 24}" width="132" height="24"/><text x="${W - 8}" y="${H - 8}" text-anchor="end">${esc(MAP_ATTRIBUTION)}</text></g>` : '';
    return { tiles, project, attribution, zoom: z };
  }
  function routeSvg(points) {
    if (!points?.length) return '<div class="route-empty">Ative o GPS para iniciar o histórico da rota.</div>';
    const W = 800, H = 400; const m = tileMap(points, W, H, 60);
    const px = points.map(m.project);
    const path = px.map((p, index) => `${index ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ');
    const first = px[0]; const last = px[px.length - 1];
    return `<svg class="route-map${m.tiles ? ' with-tiles' : ''}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Trajeto com ${points.length} atualizações">${m.tiles}<path class="route-casing" d="${path}"/><path d="${path}"/><circle class="route-start" cx="${first.x}" cy="${first.y}" r="7"/><circle cx="${last.x}" cy="${last.y}" r="10"/><g class="route-label"><rect x="12" y="12" width="196" height="28" rx="6"/><text x="24" y="31">Trajeto · ${points.length} ponto(s)</text></g>${m.attribution}</svg>`;
  }

  function renderEntregador(app) {
    const core = loadCore(); const platform = loadPlatform();
    const courierId = Number(new URLSearchParams(location.hash.split('?')[1] || '').get('courier')) || gpsCourierId || core.couriers?.find((item) => item.enabled)?.id;
    const courier = core.couriers?.find((item) => item.id === courierId);
    const lastLocation = courier ? platform.locations[courier.id] : null;
    if (courier) hydrateGpsHistory(courier.id);
    const jobs = courier ? platform.dispatches.filter((item) => item.courier_id === courier.id && item.status !== 'entregue') : [];
    app.innerHTML = `<div class="driver-shell">${pageHead('App do entregador', 'Modo operacional para celular; a posição é atualizada a cada minuto e sincronizada com a loja.')}
      <section class="card"><label class="field">Entrar como<select id="driverSelect">${(core.couriers || []).filter((item) => item.enabled).map((item) => `<option value="${item.id}" ${item.id === courierId ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>
      <div class="driver-gps"><div><span class="chip ${gpsTimer ? 'ok' : ''}">${gpsTimer ? 'GPS ativo' : 'GPS desligado'}</span><p class="muted">${lastLocation ? `Última atualização ${new Date(lastLocation.at).toLocaleString('pt-BR')} · precisão ${lastLocation.accuracy} m` : 'Nenhuma posição registrada.'}</p></div><div class="row"><button class="primary" id="gpsStart">${icon('pin')}Ativar GPS (1 min)</button><button id="gpsStop" ${gpsTimer ? '' : 'disabled'}>Parar</button></div></div></section>
      <section class="card" style="margin-top:var(--s-4)"><h2 class="section-title">Acompanhamento da rota</h2>${routeSvg(lastLocation?.history)}</section>
      <section style="margin-top:var(--s-4)"><h2>Minhas entregas</h2><div class="driver-jobs">${jobs.map((job) => { const sale = core.sales?.find((item) => item.id === job.sale_id); const customer = core.customers?.find((item) => item.id === sale?.customer_id); return `<article class="card driver-job"><div><span class="chip info">Pedido #${sale?.number || job.sale_id}</span><h2>${esc(customer?.name || sale?.customer_label || 'Cliente')}</h2><p>${esc(sale?.address || 'Endereço não informado')}</p></div><div class="row"><a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(sale?.address || '')}">Abrir rota</a><button class="primary" data-delivered="${job.id}">Marcar entregue</button></div></article>`; }).join('') || '<div class="empty">Nenhuma entrega atribuída.</div>'}</div></section></div>`;
    $('#driverSelect', app).onchange = (event) => { gpsCourierId = Number(event.target.value); location.hash = `#/entregador?courier=${gpsCourierId}`; renderAddon(); };
    $('#gpsStart', app).onclick = () => {
      if (!navigator.geolocation) return notify('Este navegador não oferece geolocalização', true);
      gpsCourierId = courierId;
      const capture = () => navigator.geolocation.getCurrentPosition((position) => saveGpsPosition(courierId, position), (error) => notify(`GPS: ${error.message}`, true), { enableHighAccuracy: true, maximumAge: 30000, timeout: 20000 });
      capture();
      clearInterval(gpsTimer);
      gpsTimer = setInterval(capture, 60000);
      renderAddon(); notify('GPS ativado; atualização a cada minuto');
    };
    $('#gpsStop', app).onclick = () => { clearInterval(gpsTimer); gpsTimer = null; renderAddon(); notify('GPS pausado'); };
    app.onclick = (event) => {
      const button = event.target.closest('[data-delivered]'); if (!button) return;
      const job = platform.dispatches.find((item) => item.id === Number(button.dataset.delivered));
      const sale = core.sales.find((item) => item.id === job.sale_id);
      const done = core.statuses.find((status) => status.type === 'done');
      job.status = 'entregue'; job.delivered_at = now();
      if (done) { sale.status_id = done.id; sale.status_entered_at = now(); sale.history ||= []; sale.history.push({ status_id: done.id, at: now() }); }
      queueBotMessage(core, platform, sale);
      savePlatform(platform); saveCore(core); renderAddon(); notify('Entrega concluída');
    };
  }

  // Entrega feita pelo motoboy da loja: delivery próprio ou pedido de marketplace com entrega própria.
  // Pedido com entrega do iFood/99Food (delivery_by = 'partner') não vai para despacho nem para o app do entregador.
  const ownDelivery = (sale) => sale.channel === 'delivery' || (['ifood', 'food99'].includes(sale.channel) && sale.delivery_by === 'store');

  function integrationCard(key, data, description, fields) {
    return `<section class="card integration-card" data-integration-card="${key}"><div class="integration-head"><div><span class="eyebrow">${esc(key.toUpperCase())}</span><h2>${esc(data.name)}</h2></div><span class="chip ${data.enabled ? 'ok' : ''}">${data.enabled ? 'Ativa' : 'Desligada'}</span></div><p class="muted">${description}</p><label class="check"><input type="checkbox" data-integration-enable="${key}" ${data.enabled ? 'checked' : ''}> Ativar integração</label>${fields}<p class="integration-status">${esc(data.status || '')}</p></section>`;
  }

  async function updateServerIntegrationStatus(app) {
    const card = $('[data-integration-card="asaas"]', app); const ifoodCard = $('[data-integration-card="ifood"]', app); if (!card && !ifoodCard) return;
    try {
      const token = window.OpenPDVAuth ? await window.OpenPDVAuth.token() : '';
      const response = await fetch('/api/integrations/status', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Falha ao consultar o servidor');
      if (card) { const status = $('.integration-status', card); const parts = [data.asaasConfigured ? `API ${data.asaasEnv === 'production' ? 'de produção' : 'sandbox'} conectada` : 'API não configurada', data.asaasWebhookConfigured ? 'webhook protegido' : 'webhook sem segredo', data.asaasPersistenceConfigured ? 'confirmação salva no banco' : 'persistência do webhook pendente']; status.textContent = parts.join(' · '); status.classList.toggle('ok', data.asaasConfigured && data.asaasWebhookConfigured && data.asaasPersistenceConfigured); }
      if (ifoodCard) { const status = $('.integration-status', ifoodCard); status.textContent = data.ifoodConfigured ? `Credenciais ${data.ifoodEnv === 'production' ? 'de produção' : 'de teste'} conectadas · merchant configurado · busca a cada 30 s` : 'Credenciais ainda não instaladas no servidor'; status.classList.toggle('ok', data.ifoodConfigured); }
    } catch (error) { [card, ifoodCard].filter(Boolean).forEach((node) => { $('.integration-status', node).textContent = `Servidor: ${error.message}`; }); }
  }

  async function ifoodAction(action, payload = {}) {
    const token = window.OpenPDVAuth ? await window.OpenPDVAuth.token() : '';
    const response = await fetch('/api/integrations/ifood/action', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ action, ...payload }) });
    const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || 'Falha no iFood'); return data;
  }

  function cents(value) { return Math.round((Number(value) || 0) * 100); }
  function importIfoodOrder(order) {
    const core = loadCore(); const id = String(order.id || order.orderId || ''); if (!id || core.sales?.some((sale) => sale.external_order_id === id)) return null;
    const delivery = order.orderType === 'DELIVERY' || Boolean(order.delivery), address = order.delivery?.deliveryAddress || {}; const customer = order.customer || {};
    core.customers ||= []; const phone = digits(customer.phone?.number || customer.phone || ''); let customerRow = phone ? core.customers.find((item) => digits(item.phones?.[0]) === phone) : null;
    if (!customerRow) { customerRow = { id: uid(core.customers), name: customer.name || 'Cliente iFood', phones: phone ? [phone] : [], address: address.streetName || address.formattedAddress || '', number: address.streetNumber || '', complement: address.complement || address.reference || '', district_id: null, cpf: '', notes: 'Importado do iFood', credit_limit: 0, balance: 0 }; core.customers.push(customerRow); }
    const items = (order.items || []).map((item) => ({ name: item.name || 'Item iFood', variation: item.externalCode || 'Único', unit_price: cents(item.unitPrice || item.price), quantity: Number(item.quantity) || 1, options: (item.options || item.subItems || []).map((option) => ({ group: 'Complementos', name: option.name, price: cents(option.unitPrice || option.price) })), notes: item.observations || '' }));
    const total = cents(order.total?.orderAmount || order.orderAmount), fee = cents(order.total?.deliveryFee), subtotal = cents(order.total?.subTotal) || items.reduce((sum, item) => sum + (item.unit_price + item.options.reduce((s, option) => s + option.price, 0)) * item.quantity, 0); const discount = cents(order.total?.benefits);
    const paymentText = (order.payments?.methods || []).map((payment) => `${payment.method || payment.type || 'Pagamento'}${payment.prepaid ? ' pago online' : ''}`).join(', '); const paidOnline = (order.payments?.methods || []).some((payment) => payment.prepaid);
    const paymentType = core.paymentTypes?.find((item) => item.enabled && /ifood|pix|cart/i.test(item.name)) || core.paymentTypes?.find((item) => item.enabled);
    core.counters ||= { day: today(), delivery_number: 0 }; if (core.counters.day !== today()) core.counters = { day: today(), delivery_number: 0 }; const number = ++core.counters.delivery_number;
    const deliveredBy = String(order.delivery?.deliveredBy || '').toUpperCase(); const ifoodPickup = ['TAKEOUT', 'DINE_IN', 'INDOOR'].includes(String(order.orderType || '').toUpperCase());
    const deliveryBy = ifoodPickup ? 'pickup' : deliveredBy === 'IFOOD' ? 'partner' : 'store';
    const scheduledFor = order.schedule?.deliveryDateTimeStart || order.schedule?.scheduledDateTime || order.scheduledDateTime || (order.orderTiming === 'SCHEDULED' ? order.delivery?.deliveryDateTime : null) || null; const isScheduled = scheduledFor && new Date(scheduledFor) > new Date(); const first = core.statuses.find((status) => status.type === (isScheduled ? 'scheduled' : 'production')) || core.statuses[0];
    const sale = { id: uid(core.sales || []), number, business_day: today(), created_at: order.createdAt || now(), channel: 'ifood', customer_id: customerRow.id, customer_label: customer.name || 'Cliente iFood', address: address.formattedAddress || [address.streetName, address.streetNumber, address.neighborhood].filter(Boolean).join(', '), district_id: null, delivery_fee: fee, service_fee: Math.max(0, total - subtotal - fee + discount), items, discount, increase: Math.max(0, total - subtotal - fee + discount), payments: paymentType ? [{ payment_type_id: paymentType.id, amount: total, status: paidOnline ? 'paid_online' : 'pending', provider: 'ifood' }] : [], notes: [paymentText, order.observations, order.delivery?.observations].filter(Boolean).join(' · '), scheduled_for: scheduledFor, totals: { items: subtotal, fee, total, paid: paidOnline ? total : 0, change: 0, remaining: paidOnline ? 0 : total }, status_id: first.id, status_entered_at: now(), history: [{ status_id: first.id, at: now() }], canceled: false, cashier_id: null, external_order_id: id, origin: 'ifood', delivery_coordinates: address.coordinates ? { lat: address.coordinates.latitude, lng: address.coordinates.longitude } : null, payment_status: paidOnline ? 'paid' : 'pending', external_display_id: order.displayId || '', delivery_by: deliveryBy };
    core.sales ||= []; core.sales.push(sale); saveCore(core); window.dispatchEvent(new CustomEvent('openpdv:incoming', { detail: { sale_id: sale.id, origin: 'ifood' } })); return sale;
  }

  // Só um aparelho busca pedidos do iFood automaticamente (evita importar o mesmo pedido em dois computadores).
  // A marca fica neste navegador e não é apagada ao sair do PDV.
  const IFOOD_POLLER_KEY = 'openpdv:ifood-poller';
  const isIfoodPoller = () => { try { return localStorage.getItem(IFOOD_POLLER_KEY) === '1'; } catch { return false; } };
  const setIfoodPoller = (on) => { try { on ? localStorage.setItem(IFOOD_POLLER_KEY, '1') : localStorage.removeItem(IFOOD_POLLER_KEY); } catch { /* navegador sem armazenamento */ } };

  async function pollIfood(manual = false) {
    if (ifoodPollBusy) return; const platform = loadPlatform(); if (!manual && (!platform.integrations.ifood.enabled || !isIfoodPoller())) return; ifoodPollBusy = true;
    try {
      const token = window.OpenPDVAuth ? await window.OpenPDVAuth.token() : ''; const response = await fetch('/api/integrations/ifood/poll', { headers: token ? { Authorization: `Bearer ${token}` } : {} }); const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Falha ao buscar pedidos');
      let imported = 0; (data.orders || []).forEach((order) => { if (importIfoodOrder(order)) imported += 1; });
      (data.events || []).forEach(applyIfoodEvent);
      const eventIds = Array.isArray(data.ackEventIds) ? data.ackEventIds : (data.events || []).map((event) => event.id).filter(Boolean); if (eventIds.length) await ifoodAction('ack', { eventIds });
      const latest = loadPlatform(); latest.integrations.ifood.status = `${imported ? `${imported} novo(s) · ` : ''}sincronizado ${new Date().toLocaleTimeString('pt-BR')}`; savePlatform(latest);
      if (manual) { notify(imported ? `${imported} pedido(s) iFood importado(s)` : 'iFood sincronizado; nenhum pedido novo'); if (route() === 'integracoes') renderAddon(); }
      if (imported && platform.integrations.ifood.auto_confirm) for (const order of data.orders || []) await ifoodAction('confirm', { orderId: order.id || order.orderId }).catch(() => {});
    } catch (error) { if (manual) notify(error.message, true); } finally { ifoodPollBusy = false; }
  }

  // Eventos de status do iFood -> coluna do Kanban. O pedido só avança; CAN sempre cancela.
  const IFOOD_EVENT_STATUS = { RTP: 'waiting', DSP: 'indelivery', CON: 'done', CAN: 'cancel' };
  const IFOOD_EVENT_LABEL = { PLC: 'Novo', CFM: 'Confirmado', SPS: 'Em preparo', SPE: 'Preparo finalizado', RTP: 'Pronto', DSP: 'Despachado', CON: 'Concluído', CAN: 'Cancelado', CAR: 'Cancelamento solicitado' };
  function applyIfoodEvent(event) {
    const orderId = event?.orderId; const code = String(event?.code || '').toUpperCase(); if (!orderId || !code) return;
    const core = loadCore(), sale = core.sales?.find((item) => item.external_order_id === orderId); if (!sale) return;
    const label = IFOOD_EVENT_LABEL[code]; if (label) sale.external_status = label;
    const type = IFOOD_EVENT_STATUS[code]; const target = type && core.statuses?.find((status) => status.type === type);
    const current = core.statuses?.find((status) => status.id === sale.status_id);
    let move = false;
    if (target && target.id !== sale.status_id) {
      if (type === 'cancel') move = current?.type !== 'cancel';
      else if (current?.type !== 'cancel') move = !current || (target.order || 0) > (current.order || 0);
    }
    if (move) {
      sale.status_id = target.id; sale.status_entered_at = now(); sale.canceled = type === 'cancel'; sale.history ||= []; sale.history.push({ status_id: target.id, at: now(), origin: 'ifood' });
    }
    saveCore(core); window.dispatchEvent(new CustomEvent('openpdv:order-updated', { detail: { sale_id: sale.id, origin: 'ifood' } }));
  }

  function setIfoodLocalStatus(orderId, type) {
    const core = loadCore(), sale = core.sales?.find((item) => item.external_order_id === orderId); if (!sale) return;
    const target = core.statuses?.find((status) => status.type === type); if (!target) return;
    sale.status_id = target.id; sale.status_entered_at = now(); sale.canceled = type === 'cancel'; sale.history ||= []; sale.history.push({ status_id: target.id, at: now() }); saveCore(core);
    window.dispatchEvent(new CustomEvent('openpdv:order-updated', { detail: { sale_id: sale.id, origin: 'ifood' } }));
  }

  // O iFood reprova o despacho de pedido agendado antes de schedule.deliveryDateTimeStart (gravado em scheduled_for).
  function ifoodDispatchBlock(sale) {
    if (!sale?.scheduled_for) return null; const start = new Date(sale.scheduled_for); if (Number.isNaN(start.getTime()) || start <= new Date()) return null;
    return `Pedido agendado: o iFood só aceita o despacho a partir de ${start.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.`;
  }

  async function runIfoodOrderAction(orderId, action) {
    try {
      if (action === 'cancel') {
        const result = await ifoodAction('cancellationReasons', { orderId }); const reasons = Array.isArray(result.data) ? result.data : (result.data?.reasons || []);
        if (!reasons.length) throw new Error('O iFood não devolveu motivos de cancelamento para este pedido');
        const answer = prompt(`Escolha o motivo de cancelamento:\n${reasons.map((reason, index) => `${index + 1}. ${reason.description || reason.message || reason.cancelCode || reason.code}`).join('\n')}`, '1');
        if (answer == null) return; const reason = reasons[Number(answer) - 1]; if (!reason) throw new Error('Motivo inválido');
        await ifoodAction('cancel', { orderId, cancellationCode: reason.cancelCodeId || reason.cancelCode || reason.code || reason.id, details: reason.description || reason.message || '' }); setIfoodLocalStatus(orderId, 'cancel'); notify('Cancelamento solicitado ao iFood'); return;
      }
      if (action === 'dispatch') { const blocked = ifoodDispatchBlock(loadCore().sales?.find((item) => item.external_order_id === orderId)); if (blocked) throw new Error(blocked); }
      await ifoodAction(action, { orderId }); const types = { confirm: 'production', startPreparation: 'production', readyToPickup: 'waiting', dispatch: 'indelivery' }; if (types[action]) setIfoodLocalStatus(orderId, types[action]); notify('Andamento enviado ao iFood');
    } catch (error) { notify(error.message, true); }
  }

  // ---------- 99Food ----------
  // O servidor recebe os webhooks da 99Food e guarda numa fila; este computador lê a fila, importa e confirma.
  // IDs da 99Food têm 19 dígitos: sempre texto, nunca Number.
  const FOOD99_POLLER_KEY = 'openpdv:food99-poller';
  const isFood99Poller = () => { try { return localStorage.getItem(FOOD99_POLLER_KEY) === '1'; } catch { return false; } };
  const setFood99Poller = (on) => { try { on ? localStorage.setItem(FOOD99_POLLER_KEY, '1') : localStorage.removeItem(FOOD99_POLLER_KEY); } catch { /* sem armazenamento */ } };
  const FOOD99_PAY = { 150: 'Cartão', 153: 'Dinheiro', 154: 'Maquininha', 212: 'Pix', 280: 'Pix', 190: '99Pay', 120: 'Carteira 99Food', 110: 'Cupom', 229: 'NuPay', 234: 'Apple Pay', 235: 'Apple Pay', 257: 'VR Pluxee', 258: 'VR Ticket', 259: 'VR', 260: 'VR Alelo', 262: 'Crédito na entrega', 263: 'Débito na entrega', 264: 'VR na entrega', 272: 'Google Pay', 273: 'Google Pay' };
  const FOOD99_EVENT = { orderConfirm: ['Confirmado', null], orderReady: ['Pronto', 'waiting'], orderFinish: ['Concluído', 'done'], orderCancel: ['Cancelado', 'cancel'], orderPartialCancel: ['Cancelamento parcial', null], orderCancelApply: ['Cliente pediu cancelamento', null], orderRefundApply: ['Cliente pediu reembolso', null] };

  async function food99Action(action, payload = {}) {
    const token = window.OpenPDVAuth ? await window.OpenPDVAuth.token() : '';
    const response = await fetch('/api/integrations/food99/action', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ action, ...payload }) });
    const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error || 'Falha na 99Food'); return data;
  }

  function importFood99Order(info) {
    const core = loadCore(); const id = String(info?.order_id || ''); if (!/^\d{1,20}$/.test(id) || core.sales?.some((sale) => sale.external_order_id === id && sale.origin === 'food99')) return null;
    const addr = info.receive_address || {}; const price = info.price || {}; const pickup = Number(info.fulfillment_mode) === 1 || Number(info.delivery_type) === 0;
    const name = addr.name && addr.name !== 'privacy protection' ? addr.name : [addr.first_name, addr.last_name].filter((part) => part && part !== 'privacy protection').join(' ') || 'Cliente 99Food';
    core.customers ||= []; const phone = digits(addr.phone || ''); const realPhone = phone && !/\*/.test(String(addr.phone)) ? phone : '';
    let customerRow = realPhone ? core.customers.find((item) => digits(item.phones?.[0]) === realPhone) : null;
    if (!customerRow) { customerRow = { id: uid(core.customers), name, phones: realPhone ? [realPhone] : [], address: addr.street_name || addr.poi_display_name || '', number: addr.street_number || addr.house_number || '', complement: [addr.complement, addr.reference].filter(Boolean).join(' · '), district_id: null, cpf: '', notes: 'Importado da 99Food', credit_limit: 0, balance: 0 }; core.customers.push(customerRow); }
    const items = (info.order_items || []).map((item) => ({ name: item.name || 'Item 99Food', variation: 'Único', unit_price: Number(item.sku_price) || 0, quantity: Number(item.amount) || 1, options: (item.sub_item_list || []).map((sub) => ({ group: 'Complementos', name: `${Number(sub.amount) > 1 ? `${sub.amount}× ` : ''}${sub.name}`, price: (Number(sub.sku_price) || 0) * (Number(sub.amount) || 1) })), notes: Array.isArray(item.remark) ? item.remark.join(' ') : (item.remark || '') }));
    const subtotal = Number(price.order_price) || items.reduce((sum, item) => sum + (item.unit_price + item.options.reduce((t, option) => t + option.price, 0)) * item.quantity, 0);
    const fee = pickup ? 0 : (Number(price.delivery_price) || 0); const discount = (Number(price.items_discount) || 0);
    const paidOnline = Number(info.pay_method) === 1;
    // Dinheiro/maquininha: cobrar exatamente customer_need_paying_money (orientação da 99Food para conciliação).
    const total = (!paidOnline && Number(price.customer_need_paying_money)) || Number(price.real_pay_price) || Number(price.customer_need_paying_money) || Math.max(0, subtotal - discount + fee); const payName = FOOD99_PAY[info.pay_channel] || (paidOnline ? 'Pago online' : 'Pagar na entrega');
    const paymentType = core.paymentTypes?.find((item) => item.enabled && (paidOnline ? /99|pix|cart|online/i : /dinheiro/i).test(item.name)) || core.paymentTypes?.find((item) => item.enabled);
    core.counters ||= { day: today(), delivery_number: 0 }; if (core.counters.day !== today()) core.counters = { day: today(), delivery_number: 0 }; const number = ++core.counters.delivery_number;
    const first = core.statuses.find((status) => status.type === 'production') || core.statuses[0];
    const change = Number(info.change_for) > 0 ? ` · troco para R$ ${(Number(info.change_for) / 100).toFixed(2).replace('.', ',')}` : '';
    const notes = [`${payName}${paidOnline ? ' (pago online)' : ''}${change}`, pickup ? 'Retirada na loja' : (Number(info.delivery_type) === 1 ? 'Entrega pela 99Food' : 'Entrega própria'), info.remark, info.handover_code ? `Código de entrega: ${info.handover_code}` : '', info.takeaway_code ? `Código de retirada: ${info.takeaway_code}` : '', info.need_cutlery ? 'Enviar talheres' : ''].filter(Boolean).join(' · ');
    const sale = { id: uid(core.sales || []), number, business_day: today(), created_at: info.create_time ? new Date(Number(info.create_time) * 1000).toISOString() : now(), channel: 'food99', customer_id: customerRow.id, customer_label: name, address: pickup ? '' : (addr.poi_address && addr.poi_address !== 'privacy protection' ? addr.poi_address : [addr.street_name, addr.street_number, addr.district].filter(Boolean).join(', ')), district_id: null, delivery_fee: fee, service_fee: 0, items, discount, increase: 0, payments: paymentType ? [{ payment_type_id: paymentType.id, amount: total, status: paidOnline ? 'paid_online' : 'pending', provider: 'food99' }] : [], notes, scheduled_for: null, totals: { items: subtotal, fee, total, paid: paidOnline ? total : 0, change: 0, remaining: paidOnline ? 0 : total }, status_id: first.id, status_entered_at: now(), history: [{ status_id: first.id, at: now() }], canceled: false, cashier_id: null, external_order_id: id, origin: 'food99', delivery_coordinates: Number.isFinite(Number(addr.poi_lat)) && Math.abs(Number(addr.poi_lat)) > 0 && !Number.isInteger(Number(addr.poi_lat)) ? { lat: Number(addr.poi_lat), lng: Number(addr.poi_lng) } : null, payment_status: paidOnline ? 'paid' : 'pending', external_display_id: info.order_index ? String(info.order_index) : '', food99_delivery_type: Number(info.delivery_type), delivery_by: pickup ? 'pickup' : Number(info.delivery_type) === 1 ? 'partner' : 'store', external_status: 'Novo' };
    core.sales ||= []; core.sales.push(sale); saveCore(core); window.dispatchEvent(new CustomEvent('openpdv:incoming', { detail: { sale_id: sale.id, origin: 'food99' } })); return sale;
  }

  function setFood99Status(orderId, label, type) {
    const core = loadCore(), sale = core.sales?.find((item) => item.origin === 'food99' && item.external_order_id === orderId); if (!sale) return;
    if (label) sale.external_status = label;
    const target = type && core.statuses?.find((status) => status.type === type); const current = core.statuses?.find((status) => status.id === sale.status_id);
    if (target && target.id !== sale.status_id && current?.type !== 'cancel' && (type === 'cancel' || !current || (target.order || 0) > (current.order || 0))) {
      sale.status_id = target.id; sale.status_entered_at = now(); sale.canceled = type === 'cancel'; sale.history ||= []; sale.history.push({ status_id: target.id, at: now(), origin: 'food99' });
    }
    saveCore(core); window.dispatchEvent(new CustomEvent('openpdv:order-updated', { detail: { sale_id: sale.id, origin: 'food99' } }));
  }

  async function pollFood99(manual = false) {
    if (food99PollBusy) return; const platform = loadPlatform(); if (!manual && (!platform.integrations.food99.enabled || !isFood99Poller())) return; food99PollBusy = true;
    try {
      const token = window.OpenPDVAuth ? await window.OpenPDVAuth.token() : ''; const response = await fetch('/api/integrations/food99/poll', { headers: token ? { Authorization: `Bearer ${token}` } : {} }); const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Falha ao buscar pedidos da 99Food');
      let imported = 0; const done = [];
      for (const event of data.events || []) {
        const orderId = String(event.orderId || event.data?.order_id || '');
        if (event.type === 'orderNew') {
          const info = event.data?.order_info || event.data; const sale = importFood99Order(info);
          if (sale) { imported += 1; if (platform.integrations.food99.auto_confirm !== false) { try { await food99Action('confirm', { orderId }); setFood99Status(orderId, 'Confirmado', null); } catch (error) { notify(`99Food: não confirmou o pedido #${sale.number} (${error.message}). Confirme em até 5 minutos.`, true); } } }
        } else if (FOOD99_EVENT[event.type]) {
          const [label, type] = FOOD99_EVENT[event.type]; setFood99Status(orderId, label, type);
          if (event.type === 'orderCancelApply' || event.type === 'orderRefundApply') notify(`99Food: ${label.toLowerCase()} no pedido ${orderId}. Responda no app da 99Food.`, true);
        } else if (event.type === 'deliveryStatus') setFood99Status(orderId, 'Entrega atualizada', null);
        done.push(event.id);
      }
      if (done.length) await food99Action('ack', { eventIds: done });
      const latest = loadPlatform(); latest.integrations.food99.status = `${imported ? `${imported} novo(s) · ` : ''}sincronizado ${new Date().toLocaleTimeString('pt-BR')}`; savePlatform(latest);
      if (manual) { notify(imported ? `${imported} pedido(s) 99Food importado(s)` : '99Food sincronizada; nenhum pedido novo'); if (route() === 'integracoes') renderAddon(); }
    } catch (error) { if (manual) notify(error.message, true); } finally { food99PollBusy = false; }
  }

  const FOOD99_CANCEL = [[1010, 'Item esgotado'], [1020, 'Loja fechada hoje'], [1030, 'Loja muito ocupada'], [1040, 'Acidente ou falta de energia/água'], [1050, 'Problema com o cliente'], [1060, 'Sem entregador (entrega própria)'], [1070, 'Catálogo precisa ser atualizado'], [1071, 'Fora da área de entrega (entrega própria)'], [1072, 'Endereço em área insegura (entrega própria)'], [1073, 'Suspeita de fraude ou trote'], [1074, 'Dúvida sobre taxas ou promoções'], [1080, 'Outro motivo (descreva)']];
  async function runFood99OrderAction(orderId, action) {
    try {
      if (action === 'cancel') {
        const answer = prompt(`Motivo do cancelamento na 99Food:\n${FOOD99_CANCEL.map(([, label], index) => `${index + 1}. ${label}`).join('\n')}`, '3'); if (answer == null) return;
        const picked = FOOD99_CANCEL[Number(answer) - 1]; if (!picked) throw new Error('Motivo inválido');
        let reason = ''; if (picked[0] === 1080) { reason = prompt('Descreva o motivo:', '') || ''; if (!reason.trim()) throw new Error('Descreva o motivo'); }
        await food99Action('cancel', { orderId, reasonId: picked[0], reason }); setFood99Status(orderId, 'Cancelado', 'cancel'); notify('Pedido cancelado na 99Food'); return;
      }
      await food99Action(action, { orderId });
      const map = { confirm: ['Confirmado', 'production'], ready: ['Pronto', 'waiting'], delivered: ['Entregue', 'done'] }; if (map[action]) setFood99Status(orderId, ...map[action]); notify('Andamento enviado à 99Food');
    } catch (error) { notify(error.message, true); }
  }

  function renderIntegracoes(app) {
    const platform = loadPlatform(); const i = platform.integrations; const core = loadCore(); const ifoodOrders = (core.sales || []).filter((sale) => sale.origin === 'ifood' || sale.channel === 'ifood').slice(-12).reverse(); const food99Orders = (core.sales || []).filter((sale) => sale.origin === 'food99' && /^\d+$/.test(sale.external_order_id || '')).slice(-8).reverse();
    app.innerHTML = pageHead('Integrações', 'Conectores prontos para credenciais próprias, homologação e operação por loja.', `<button class="primary" id="saveIntegrations">Salvar configurações</button>`) + `
      <div class="integration-grid">
      ${integrationCard('ifood', i.ifood, 'Receba pedidos e envie o andamento. O ambiente e a loja são definidos pelas credenciais do servidor.', `<label class="field">Ambiente<select data-field="ifood.mode"><option value="sandbox" ${i.ifood.mode === 'sandbox' ? 'selected' : ''}>Sandbox</option><option value="production" ${i.ifood.mode === 'production' ? 'selected' : ''}>Produção</option></select></label><label class="field">Merchant ID<input data-field="ifood.merchant_id" value="${esc(i.ifood.merchant_id)}"></label><label class="check"><input type="checkbox" id="ifoodAutoConfirm" ${i.ifood.auto_confirm ? 'checked' : ''}> Confirmar pedido automaticamente após salvar</label><label class="check"><input type="checkbox" id="ifoodPollerHere" ${isIfoodPoller() ? 'checked' : ''}> Este computador busca os pedidos do iFood (marque em apenas um, normalmente o do caixa)</label><div class="row"><button type="button" id="ifoodVerify">Verificar vínculo</button><button class="primary" id="ifoodPoll">Buscar pedidos agora</button><button data-simulate="ifood">Simular pedido</button></div>`)}
      ${integrationCard('food99', i.food99, `Pedidos chegam por webhook no servidor (${esc(location.origin)}/api/integrations/food99/webhook). Credenciais no servidor: FOOD99_APP_ID, FOOD99_APP_SECRET e FOOD99_APP_SHOP_ID.`, `<label class="check"><input type="checkbox" id="food99AutoConfirm" ${i.food99.auto_confirm !== false ? 'checked' : ''}> Confirmar automaticamente (a 99Food cancela se não confirmar em 5 minutos)</label><label class="check"><input type="checkbox" id="food99PollerHere" ${isFood99Poller() ? 'checked' : ''}> Este computador recebe os pedidos da 99Food (marque em apenas um)</label><div class="row"><button class="primary" id="food99Poll">Buscar pedidos agora</button><button data-simulate="food99">Simular pedido 99Food</button></div>${food99Orders.length ? `<div class="table-wrap"><table><thead><tr><th>Pedido</th><th>Status</th><th>Ações 99Food</th></tr></thead><tbody>${food99Orders.map((sale) => `<tr><td><b>#${esc(sale.external_display_id || sale.number)}</b><br><span class="muted">${esc(sale.external_order_id)}</span></td><td>${esc(statusName(core, sale))}${sale.external_status ? `<br><span class="muted">99Food: ${esc(sale.external_status)}</span>` : ''}</td><td><div class="row"><button data-food99-order="${esc(sale.external_order_id)}" data-food99-action="confirm">Confirmar</button><button data-food99-order="${esc(sale.external_order_id)}" data-food99-action="ready">Pronto</button>${sale.food99_delivery_type === 2 ? `<button data-food99-order="${esc(sale.external_order_id)}" data-food99-action="delivered">Entregue</button>` : ''}<button class="danger" data-food99-order="${esc(sale.external_order_id)}" data-food99-action="cancel">Cancelar</button></div></td></tr>`).join('')}</tbody></table></div>` : ''}`)}
      <section class="card"><h2>Meta</h2><p class="muted">O catálogo envia eventos pela API de Conversões após autorização do visitante. Pixel, versão da API e token são configurados no servidor.</p></section>
      ${integrationCard('google', i.google, 'GA4 para a jornada do catálogo e Google Ads para conversões e relatórios.', `<label class="field">Measurement ID<input data-field="google.measurement_id" value="${esc(i.google.measurement_id)}" placeholder="G-XXXXXXXXXX"></label><label class="field">Google Ads Customer ID<input data-field="google.ads_customer_id" value="${esc(i.google.ads_customer_id)}"></label>`)}
      ${integrationCard('waha', i.waha, 'Mensagens automáticas por etapa via servidor WAHA. A sessão e a chave ficam no servidor, nunca no navegador.', `<label class="field">Sessão WAHA<input data-field="waha.session" value="${esc(i.waha.session)}"></label><button type="button" id="wahaConnect">Conectar WhatsApp</button><div id="wahaPairing" role="status"></div><a class="btn" href="#/integracoes?outbox=1">Fila do bot (${platform.outbox.filter((item) => item.status === 'pendente').length})</a>`)}
      ${integrationCard('asaas', i.asaas, 'Pix dinâmico no catálogo online. A chave Asaas fica somente no servidor e o pagamento é confirmado por webhook.', `<label class="field">Ambiente<select data-field="asaas.mode"><option value="sandbox" ${i.asaas.mode === 'sandbox' ? 'selected' : ''}>Sandbox</option><option value="production" ${i.asaas.mode === 'production' ? 'selected' : ''}>Produção</option></select></label><p class="muted">Variáveis: ASAAS_API_KEY, ASAAS_ENV e ASAAS_WEBHOOK_SECRET.</p>`)}
      </div>
      <section class="card" style="margin-top:var(--s-4)"><div class="integration-head"><div><span class="eyebrow">Mais conexões</span><h2>Outras integrações possíveis</h2></div></div><p class="muted">Prontas hoje: Asaas, iFood, 99Food, WhatsApp (WAHA), Google Maps, Meta/Google e impressão automática. As abaixo podem ser ligadas seguindo o mesmo padrão: credenciais da própria loja, chaves só no servidor e desligadas por padrão. Guia completo em <b>docs/INTEGRACOES.md</b>.</p><ul class="muted"><li><b>Outros pagamentos online:</b> Mercado Pago, PagBank, Pagar.me/Stone, Cielo, Rede, Getnet, Efí e a API Pix dos bancos (Itaú, Bradesco, Santander, Banco do Brasil, Caixa, Inter, Sicoob, Sicredi), que segue o padrão do Banco Central.</li><li><b>Maquininhas no balcão:</b> Mercado Pago Point, Stone, PagBank ou TEF, por um serviço local como o agente de impressão.</li><li><b>WhatsApp:</b> além do WAHA (QR Code, número atual), a API oficial da Meta (modelos aprovados, cobrança por conversa) ou a plataforma de atendimento que a loja já usa, por API e webhook.</li><li><b>Outros marketplaces:</b> quando a plataforma oferece API para integradores, no mesmo modelo de iFood e 99Food.</li><li><b>Catálogo do sistema atual:</b> exporte a planilha de produtos, converta para o formato de <code>seed/demo-catalog.json</code> e aponte <code>seedUrl</code> no <code>config.js</code> antes de criar a loja.</li><li><b>Nota fiscal, ERP e entregas terceirizadas:</b> por API de emissores de NFC-e, ERPs e plataformas de entrega.</li></ul></section>
      <section class="card" style="margin-top:var(--s-4)"><div class="integration-head"><div><span class="eyebrow">Homologação iFood</span><h2>Ciclo operacional de pedidos</h2></div><button id="ifoodPollTop">Atualizar agora</button></div><p class="muted">Use estes comandos nos pedidos de teste: aceitar (inclusive agendados), iniciar preparo, marcar pronto, despachar ou cancelar com um motivo fornecido pelo iFood.</p><div class="table-wrap"><table><thead><tr><th>Pedido</th><th>Tipo</th><th>Agendamento</th><th>Status local</th><th>Ações iFood</th></tr></thead><tbody>${ifoodOrders.map((sale) => `<tr><td><b>#${esc(sale.external_display_id || sale.number)}</b><br><span class="muted">${esc(sale.external_order_id)}</span></td><td>${sale.channel === 'ifood' ? 'iFood' : esc(sale.channel)}</td><td>${sale.scheduled_for ? new Date(sale.scheduled_for).toLocaleString('pt-BR') : 'Imediato'}</td><td>${esc(statusName(core, sale))}${sale.external_status ? `<br><span class="muted">iFood: ${esc(sale.external_status)}</span>` : ''}</td><td><div class="row"><button class="primary" data-ifood-order="${esc(sale.external_order_id)}" data-ifood-action="confirm">Aceitar</button><button data-ifood-order="${esc(sale.external_order_id)}" data-ifood-action="startPreparation">Iniciar preparo</button><button data-ifood-order="${esc(sale.external_order_id)}" data-ifood-action="readyToPickup">Pronto</button><button data-ifood-order="${esc(sale.external_order_id)}" data-ifood-action="dispatch">Despachar</button><button class="danger" data-ifood-order="${esc(sale.external_order_id)}" data-ifood-action="cancel">Recusar / cancelar</button></div></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum pedido iFood importado. Gere um pedido na sandbox e clique em Atualizar agora.</td></tr>'}</tbody></table></div></section>
      <section class="card bot-settings" style="margin-top:var(--s-4)"><div class="integration-head"><div><span class="eyebrow">WhatsApp</span><h2>Atendimento e acompanhamento</h2></div><span class="chip ${i.waha.enabled ? 'ok' : ''}">${i.waha.enabled ? 'Conector ativo' : 'Conector desligado'}</span></div>
        <div class="feature-grid compact">
          <div class="stack"><label class="check"><input id="botEnabled" type="checkbox" ${platform.bot.enabled ? 'checked' : ''}> Bot ativo</label><label class="check"><input id="botAutomatic" type="checkbox" ${platform.bot.automatic_answering ? 'checked' : ''}> Atendimento automático</label><label class="check"><input id="botTracking" type="checkbox" ${platform.bot.sale_tracking ? 'checked' : ''}> Acompanhamento de pedidos por etapa</label><label class="check"><input id="botDelivery" type="checkbox" ${platform.bot.accepts.delivery ? 'checked' : ''}> Aceitar entrega</label><label class="check"><input id="botPickup" type="checkbox" ${platform.bot.accepts.pickup ? 'checked' : ''}> Aceitar retirada</label></div>
          <div class="stack"><b>Canais acompanhados</b><label class="check"><input id="botChannelDelivery" type="checkbox" ${platform.bot.channels.delivery ? 'checked' : ''}> Delivery e integrações</label><label class="check"><input id="botChannelCounter" type="checkbox" ${platform.bot.channels.counter ? 'checked' : ''}> Balcão e retirada</label><label class="check"><input id="botChannelTicket" type="checkbox" ${platform.bot.channels.ticket ? 'checked' : ''}> Ficha</label></div>
        </div>
        <div class="template-grid"><label class="field">Identificação<textarea id="botIdentification" rows="2">${esc(platform.bot.identification)}</textarea></label><label class="field">Saudação automática<textarea id="botSalutation" rows="2">${esc(platform.bot.salutation)}</textarea></label><label class="field">Orientação de Pix<textarea id="botPix" rows="2">${esc(platform.bot.pix_message)}</textarea></label><label class="field">Despedida<textarea id="botFarewell" rows="2">${esc(platform.bot.farewell)}</textarea></label></div>
        <h3>Mensagens por andamento</h3><div class="template-grid">${Object.entries(platform.bot.templates).map(([key, value]) => `<label class="field"><span class="row" style="justify-content:space-between"><b>${esc(BOT_STATUS_LABELS[key] || key)}</b><span class="check"><input type="checkbox" data-template-enabled="${key}" ${platform.bot.status_notifications?.[key] !== false ? 'checked' : ''}> Enviar</span></span><textarea data-template="${key}" rows="2">${esc(value)}</textarea></label>`).join('')}</div>
        <h3>Correção de andamento</h3><label class="check"><input id="botCorrectionEnabled" type="checkbox" ${platform.bot.correction_enabled !== false ? 'checked' : ''}> Avisar o cliente quando um pedido voltar para uma etapa anterior</label>
        <label class="field">Mensagem de correção<textarea id="botCorrectionTemplate" rows="3">${esc(platform.bot.correction_template)}</textarea><span class="muted">Use {numero}, {status} e {anterior}.</span></label>
        <div class="row"><button id="simulateGreeting">Simular atendimento</button><span class="muted">A simulação não envia mensagem real.</span></div>
      </section>
      <section class="card" style="margin-top:var(--s-4)"><div class="row" style="justify-content:space-between;align-items:center"><h2 class="section-title">Fila de mensagens</h2><button id="processOutbox">Processar fila via WAHA</button></div><div class="table-wrap"><table><thead><tr><th>Data</th><th>Pedido</th><th>Destino</th><th>Mensagem</th><th>Status</th></tr></thead><tbody>${platform.outbox.slice().reverse().map((item) => `<tr><td>${new Date(item.created_at).toLocaleString('pt-BR')}</td><td>#${item.sale_number}</td><td>${esc(item.chat_id || 'sem telefone')}</td><td>${esc(item.text)}</td><td><span class="chip ${item.status === 'enviada' ? 'ok' : ''}">${esc(item.status)}</span></td></tr>`).join('') || '<tr><td colspan="5" class="muted">A fila está vazia.</td></tr>'}</tbody></table></div></section>`;
    $('#wahaConnect', app).onclick = async (event) => {
      const button = event.currentTarget;
      const pairing = $('#wahaPairing', app);
      pairing.textContent = 'Consultando sessão…';
      button.disabled = true;
      try {
        const token = await window.OpenPDVAuth?.token();
        for (let attempt = 0; attempt < 40; attempt++) {
          const response = await fetch('/api/waha/session', {
            method: 'POST', headers: { Authorization: 'Bearer ' + token },
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error);
          if (result.status === 'WORKING') {
            const latest = loadPlatform();
            latest.integrations.waha.enabled = true;
            latest.integrations.waha.status = 'conectado';
            savePlatform(latest);
            pairing.textContent = 'WhatsApp conectado.';
            processOutbox({ silent: true });
            break;
          }
          if (result.qr) {
            let qr = pairing.querySelector('img');
            if (!qr) {
              pairing.textContent = 'Escaneie em Aparelhos conectados no WhatsApp. O QR é renovado automaticamente.';
              pairing.append(document.createElement('br'));
              qr = document.createElement('img');
              qr.alt = 'QR Code para vincular o WhatsApp';
              qr.width = 200;
              pairing.append(qr);
            }
            qr.src = 'data:image/png;base64,' + result.qr;
          } else pairing.textContent = 'Sessão iniciando… aguardando o QR Code.';
          await new Promise((resolve) => setTimeout(resolve, result.qr ? 5000 : 2000));
          if (!document.body.contains(pairing)) break;
        }
      } catch (error) { pairing.textContent = error.message; }
      finally { button.disabled = false; }
    };
    $('#ifoodVerify', app).onclick = async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        const token = await window.OpenPDVAuth?.token();
        const response = await fetch('/api/integrations/ifood/merchant', { headers: { Authorization: 'Bearer ' + token } });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        notify(`Loja vinculada no iFood: ${data.name} (${data.environment})`);
      } catch (error) { notify(error.message || 'Não foi possível verificar o vínculo.', true); }
      finally { button.disabled = false; }
    };
    $('#saveIntegrations', app).onclick = () => {
      $$('[data-field]', app).forEach((field) => { const [key, name] = field.dataset.field.split('.'); platform.integrations[key][name] = field.value.trim(); });
      $$('[data-integration-enable]', app).forEach((field) => { platform.integrations[field.dataset.integrationEnable].enabled = field.checked; });
      platform.bot.enabled = $('#botEnabled', app).checked;
      platform.integrations.ifood.auto_confirm = $('#ifoodAutoConfirm', app).checked; if ($('#ifoodPollerHere', app)) setIfoodPoller($('#ifoodPollerHere', app).checked); if ($('#food99AutoConfirm', app)) platform.integrations.food99.auto_confirm = $('#food99AutoConfirm', app).checked; if ($('#food99PollerHere', app)) setFood99Poller($('#food99PollerHere', app).checked);
      platform.bot.automatic_answering = $('#botAutomatic', app).checked;
      platform.bot.sale_tracking = $('#botTracking', app).checked;
      platform.bot.accepts = { delivery: $('#botDelivery', app).checked, pickup: $('#botPickup', app).checked };
      platform.bot.channels = { delivery: $('#botChannelDelivery', app).checked, counter: $('#botChannelCounter', app).checked, ticket: $('#botChannelTicket', app).checked };
      platform.bot.identification = $('#botIdentification', app).value;
      platform.bot.salutation = $('#botSalutation', app).value;
      platform.bot.pix_message = $('#botPix', app).value;
      platform.bot.farewell = $('#botFarewell', app).value;
      $$('[data-template]', app).forEach((field) => { platform.bot.templates[field.dataset.template] = field.value; });
      platform.bot.status_notifications ||= {};
      $$('[data-template-enabled]', app).forEach((field) => { platform.bot.status_notifications[field.dataset.templateEnabled] = field.checked; });
      platform.bot.correction_enabled = $('#botCorrectionEnabled', app).checked;
      platform.bot.correction_template = $('#botCorrectionTemplate', app).value.trim();
      savePlatform(platform); renderAddon(); notify('Integrações salvas');
    };
    app.onclick = async (event) => {
      const simulate = event.target.closest('[data-simulate]');
      if (simulate) return simulateMarketplaceOrder(simulate.dataset.simulate);
      if (event.target.closest('#ifoodPoll')) return pollIfood(true);
      if (event.target.closest('#ifoodPollTop')) return pollIfood(true);
      if (event.target.closest('#food99Poll')) return pollFood99(true);
      const food99Button = event.target.closest('[data-food99-action]'); if (food99Button) { food99Button.disabled = true; await runFood99OrderAction(food99Button.dataset.food99Order, food99Button.dataset.food99Action); if (route() === 'integracoes') renderAddon(); return; }
      const ifoodButton = event.target.closest('[data-ifood-action]'); if (ifoodButton) { ifoodButton.disabled = true; await runIfoodOrderAction(ifoodButton.dataset.ifoodOrder, ifoodButton.dataset.ifoodAction); if (route() === 'integracoes') renderAddon(); return; }
      if (event.target.closest('#simulateGreeting')) return notify(`${platform.bot.identification.replace('{loja}', activeStore(platform).name)} ${platform.bot.salutation}`);
      if (event.target.closest('#processOutbox')) return processOutbox();
    };
    updateServerIntegrationStatus(app);
  }

  function simulateMarketplaceOrder(origin) {
    const core = loadCore(); const platform = loadPlatform();
    const product = core.items?.find((item) => item.enabled); const variation = product?.variations?.[0];
    if (!product || !variation) return notify('Cadastre um produto ativo antes da simulação', true);
    const first = core.statuses.find((status) => status.type === 'production') || core.statuses[0];
    core.counters ||= { day: today(), delivery_number: 0 };
    if (core.counters.day !== today()) core.counters = { day: today(), delivery_number: 0 };
    const number = ++core.counters.delivery_number;
    const line = { item_id: product.id, name: product.name, variation: variation.name, unit_price: variation.price, quantity: 2, options: [{ group: 'Opções', name: 'Opção A', price: 0 }], notes: 'Embalar separadamente' };
    const district = core.districts?.find((item) => item.enabled) || core.districts?.[0];
    const deliveryFee = district?.fee || 500; const serviceFee = origin === 'ifood' ? 199 : 149;
    const itemsTotal = variation.price * line.quantity; const total = itemsTotal + deliveryFee + serviceFee;
    const pix = core.paymentTypes?.find((item) => item.name.toLowerCase().includes('pix'));
    const coords = origin === 'ifood' ? { lat: -22.9061, lng: -43.1807 } : { lat: -22.9121, lng: -43.1684 };
    core.sales ||= [];
    const sale = { id: uid(core.sales), number, business_day: today(), created_at: now(), channel: origin, customer_id: null, customer_label: `[demo] Cliente ${origin === 'ifood' ? 'iFood' : '99Food'}`, address: `Rua de demonstração, ${origin === 'ifood' ? '125' : '240'} · ${district?.name || 'Centro'}`, district_id: district?.id || null, delivery_fee: deliveryFee, service_fee: serviceFee, items: [line], discount: 0, increase: serviceFee, payments: pix ? [{ payment_type_id: pix.id, amount: total, status: 'paid_online', provider: origin }] : [], notes: `PAGO ONLINE · Taxa de entrega ${brl(deliveryFee)} · Taxa de serviço ${brl(serviceFee)} · Observação do cliente: tocar o interfone`, scheduled_for: null, totals: { items: itemsTotal, fee: deliveryFee, total, paid: pix ? total : 0, change: 0, remaining: pix ? 0 : total }, status_id: first.id, status_entered_at: now(), history: [{ status_id: first.id, at: now() }], canceled: false, cashier_id: null, external_order_id: `${origin.toUpperCase()}-${Date.now()}`, origin, delivery_coordinates: coords, payment_status: pix ? 'paid' : 'pending' };
    core.sales.push(sale);
    platform.integrations[origin].status = 'simulação validada';
    savePlatform(platform); saveCore(core); window.dispatchEvent(new CustomEvent('openpdv:incoming', { detail: { sale_id: sale.id, origin } })); notify(`Pedido ${origin === 'ifood' ? 'iFood' : '99Food'} simulado`);
  }

  function queueBotMessage(core, platform, sale, { previousStatusId = null } = {}) {
    if (!platform.bot.enabled || !platform.bot.sale_tracking) return;
    const channel = ['ifood', 'food99', 'delivery', 'site'].includes(sale.channel) ? 'delivery' : sale.channel === 'ficha' ? 'ticket' : 'counter';
    if (!platform.bot.channels?.[channel]) return;
    const type = statusType(core, sale);
    const currentStatus = core.statuses?.find((status) => status.id === sale.status_id);
    const previousStatus = core.statuses?.find((status) => status.id === previousStatusId);
    const rollback = previousStatus && currentStatus && Number(currentStatus.order) < Number(previousStatus.order);
    const previousType = previousStatus?.type;
    if (!rollback && platform.bot.status_notifications?.[type] === false) return;
    if (rollback && platform.bot.correction_enabled === false) return;
    if (rollback && previousType && platform.bot.status_notifications?.[previousType] === false) return;
    const template = rollback ? platform.bot.correction_template : platform.bot.templates[type];
    if (!template?.trim()) return;
    const customer = core.customers?.find((item) => item.id === sale.customer_id);
    const courier = core.couriers?.find((item) => item.id === sale.courier_id);
    const chatId = whatsappChatId(customer?.phones?.[0]);
    const text = template.replaceAll('{numero}', sale.number).replaceAll('{entregador}', courier?.name || 'nosso entregador').replaceAll('{status}', currentStatus?.name || 'em andamento').replaceAll('{anterior}', previousStatus?.name || 'etapa anterior');
    const messageType = rollback ? `correction:${sale.history?.length || Date.now()}` : type;
    const duplicate = platform.outbox.find((item) => item.sale_id === sale.id && item.status_type === messageType);
    if (!duplicate) platform.outbox.push({ id: uid(platform.outbox), sale_id: sale.id, sale_number: sale.number, status_type: messageType, chat_id: chatId, text, status: chatId ? 'pendente' : 'sem telefone', created_at: now() });
  }

  function whatsappChatId(value) {
    let phone = digits(String(value || '').replace(/@c\.us$/i, '')).replace(/^0+/, '');
    if (/^\d{10,11}$/.test(phone)) phone = '55' + phone;
    return /^[1-9]\d{11,14}$/.test(phone) ? `${phone}@c.us` : '';
  }

  async function processOutbox({ silent = false } = {}) {
    const platform = loadPlatform(); const integration = platform.integrations.waha;
    if (!integration.enabled) { if (!silent) notify('Ative a integração WAHA primeiro', true); return; }
    const pending = platform.outbox.filter((item) => item.status === 'pendente');
    if (!pending.length) { if (!silent) notify('Não há mensagens pendentes'); return; }
    for (const item of pending) {
      try {
        const token = window.OpenPDVAuth ? await window.OpenPDVAuth.token() : '';
        const response = await fetch('/api/waha/send', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ session: integration.session || 'default', chatId: item.chat_id, text: item.text }) });
        if (!response.ok) throw new Error(await response.text());
        item.status = 'enviada'; item.sent_at = now();
      } catch (error) { item.status = 'erro'; item.error = String(error.message || error).slice(0, 180); }
    }
    savePlatform(platform); renderAddon(); if (!silent) notify('Fila processada');
  }

  const PRINT_LABELS = { cashier: 'Caixa', kitchen: 'Produção', smartpos: 'Caixa SmartPOS' };
  const PRINT_CHANNELS = { delivery: 'Delivery', table: 'Mesa', ticket: 'Ficha' };
  function defaultPrintTemplate(device, channel) {
    if (device === 'kitchen') return `<center><b>{{loja}}</b></center>
<line/>
<center><big><b>{{tipo_pedido}}</b></big></center>
<right>{{data_hora}}</right>
<b>Pedido: #{{numero}}</b>
{{dados_cliente}}
{{agendamento}}
<line/>
<center><b>Pedido: #{{numero}}</b></center>
<line/>
{{itens_producao}}
<line/>
{{observacoes}}
{{detalhes_externos}}
<center><b>{{loja}}</b></center>`;
    return `<center><b>{{loja}}</b></center>
<center>CNPJ: {{cnpj}}</center>
<center>{{endereco_loja}}</center>
<center>{{cidade_loja}}</center>
<line/>
<center><big><b>{{tipo_pedido}}</b></big></center>
<right>{{data_hora}}</right>
<b>Pedido: #{{numero}}</b>
{{dados_cliente}}
Pedido interno: {{id_pedido}}
<line/>
{{dados_entrega}}
{{agendamento}}
<line/>
<center><b>Pedido: #{{numero}}</b></center>
<line/>
<small>Quantidade de vezes que pediu na loja: {{vezes_cliente}}</small>
<b>Origem da Venda: {{origem}}</b>
<line/>
Qt.Descrição                         Valor
<line/>
{{itens}}
<line/>
Quantidade de itens: {{quantidade_itens}}
<line/>
{{resumo_financeiro}}
<line/>
<b>Forma de pagamento</b>
{{pagamentos}}
<line/>
{{observacoes}}
{{saldo_restante}}
{{detalhes_externos}}
<center><b>{{loja}}</b></center>
<barcode>{{codigo_barras}}</barcode>
Pedido interno: {{id_pedido}}
<center><b>{{site}}</b></center>`;
  }

  const PRINT_VARIABLES = [
    ['loja', 'Loja'], ['site', 'Site da loja'], ['cnpj', 'CNPJ'], ['endereco_loja', 'Endereço da loja'], ['cidade_loja', 'Cidade da loja'], ['tipo_pedido', 'Entrega/retirada'],
    ['numero', 'Número do pedido'], ['id_pedido', 'ID interno'], ['data_hora', 'Data e hora'], ['cliente', 'Cliente'], ['telefone', 'Telefone'],
    ['endereco', 'Endereço do cliente'], ['bairro', 'Bairro'], ['referencia', 'Referência'], ['entregador', 'Entregador'], ['agendamento', 'Agendamento'],
    ['origem', 'Origem'], ['itens', 'Itens com valores'], ['itens_producao', 'Itens para produção'], ['quantidade_itens', 'Quantidade de itens'],
    ['total_itens', 'Total dos itens'], ['taxa_entrega', 'Taxa de entrega'], ['taxa_servico', 'Taxa de serviço'], ['desconto', 'Desconto'],
    ['total', 'Total do pedido'], ['pagamentos', 'Pagamentos'], ['observacoes', 'Observações'], ['saldo_restante', 'Saldo restante'],
    ['localizador', 'Localizador externo'], ['codigo_retirada', 'Código de retirada'], ['pedido_externo', 'Pedido externo'], ['codigo_barras', 'Código de barras'],
    ['dados_cliente', 'Bloco do cliente'], ['dados_entrega', 'Bloco da entrega'], ['resumo_financeiro', 'Bloco financeiro'], ['detalhes_externos', 'Bloco externo'], ['vezes_cliente', 'Quantidade de pedidos do cliente'],
  ];
  const printColumns = (left, right, width = 42) => { const rhs = String(right || ''); const room = Math.max(1, width - rhs.length - 1); return String(left || '').slice(0, room).padEnd(room + 1) + rhs; };
  const printSource = (sale) => ({ ifood: 'iFood', food99: '99 Food', site: 'Catálogo Online', menu: 'Catálogo Online', pdv: 'PDV' }[String(sale.origin || '').toLowerCase()] || sale.origin || sale.channel || 'PDV');
  const printKind = (sale, channel) => channel === 'table' || sale.channel === 'mesa' ? 'MESA' : channel === 'ticket' || sale.channel === 'ficha' ? 'FICHA' : sale.delivery_by === 'pickup' ? 'RETIRADA' : 'ENTREGA';
  function printValues(core, sale, options, channel) {
    const customer = core.customers?.find((item) => String(item.id) === String(sale.customer_id)) || {}; const courier = core.couriers?.find((item) => String(item.id) === String(sale.courier_id));
    const district = core.districts?.find((item) => String(item.id) === String(sale.district_id || customer.district_id)) || {}; const store = core.store || {};
    const itemRows = (kitchen) => (sale.items || []).map((line) => {
      const value = options.item_value && !kitchen ? brl((line.unit_price || 0) * (line.quantity || 1)) : ''; const code = options.item_code && line.item_id ? `${line.item_id} · ` : '';
      const main = kitchen ? `<b>${line.quantity || 1}x ${code}${line.name || 'Item'}</b>` : `<b>${printColumns(`${line.quantity || 1}  ${code}${line.name || 'Item'}`, value)}</b>`;
      const extras = [line.variation && line.variation !== 'Único' ? `   ${line.variation}` : '', ...(line.options || []).map((option) => `   -${option.quantity || option.qty || 1}x ${option.name || option.label}`), line.notes ? `   Obs: ${line.notes}` : ''].filter(Boolean);
      return [main, ...extras].join('\n');
    }).join('\n\n');
    const itemsTotal = Number(sale.totals?.items ?? (sale.items || []).reduce((sum, line) => sum + Number(line.unit_price || 0) * Number(line.quantity || 1), 0));
    const fee = Number(sale.delivery_fee || 0); const service = Number(sale.service_fee || sale.increase || 0); const discount = Number(sale.discount || 0); const total = Number(sale.totals?.total ?? itemsTotal + fee + service - discount);
    const phone = customer.phones?.[0] || customer.phone || sale.customer_phone || ''; const address = sale.address || [customer.address, customer.number].filter(Boolean).join(', '); const reference = sale.reference || customer.reference || '';
    const paymentRows = (sale.payments || []).map((payment) => printColumns(core.paymentTypes?.find((item) => String(item.id) === String(payment.payment_type_id))?.name || payment.name || 'Pagamento', brl(payment.amount || 0))).join('\n') || 'Pagamento pendente';
    const orderCount = Number(customer.order_count) || (core.sales || []).filter((row) => String(row.customer_id) === String(sale.customer_id)).length; const source = printSource(sale);
    const barcode = String(sale.external_order_id || sale.id || sale.number || '').replace(/\D/g, '').padStart(12, '0').slice(-24); const scheduled = sale.scheduled_for ? `Agendado: ${new Date(sale.scheduled_for).toLocaleString('pt-BR')}` : '';
    const pickupCode = sale.pickup_code || String(sale.notes || '').match(/C[oó]digo (?:de entrega|de retirada):\s*([^·]+)/i)?.[1]?.trim() || ''; const balance = Number(sale.balance_due ?? sale.totals?.remaining ?? 0);
    const data = {
      loja: store.name || BRAND.name || 'Minha Loja', cnpj: store.cnpj || STORE_DEFAULTS.cnpj || '', endereco_loja: store.address || STORE_DEFAULTS.address || '', cidade_loja: [store.city || STORE_DEFAULTS.city, store.district || STORE_DEFAULTS.district].filter(Boolean).join(' - '), site: BRAND.website || '',
      tipo_pedido: printKind(sale, channel), numero: sale.number || sale.external_display_id || sale.id, id_pedido: sale.id || '', data_hora: new Date(sale.created_at || Date.now()).toLocaleString('pt-BR'), cliente: customer.name || sale.customer_label || 'Cliente', telefone: phone,
      endereco: address, bairro: sale.district || district.name || '', referencia: reference, entregador: courier?.name || 'A definir', agendamento: scheduled, origem: source,
      itens: itemRows(false), itens_producao: itemRows(true), quantidade_itens: (sale.items || []).reduce((sum, line) => sum + Number(line.quantity || 1), 0), total_itens: brl(itemsTotal), taxa_entrega: brl(fee), taxa_servico: brl(service), desconto: brl(discount), total: brl(total),
      pagamentos: `${sale.payment_status === 'paid' ? 'Já pago pelo cliente\n' : ''}${paymentRows}`, observacoes: sale.notes ? `OBSERVAÇÕES:\n${sale.notes}` : '', saldo_restante: balance ? printColumns('Cobrar restante', brl(balance)) : '', localizador: sale.external_display_id || '', codigo_retirada: pickupCode,
      pedido_externo: sale.external_order_id || '', codigo_barras: options.barcode ? barcode : '', vezes_cliente: orderCount || 1,
    };
    data.dados_cliente = [data.cliente, data.telefone].filter(Boolean).join('\n'); data.dados_entrega = [data.endereco, [store.city || STORE_DEFAULTS.city, data.bairro].filter(Boolean).join(' - '), data.referencia ? `Ref: ${data.referencia}` : '', `Entregador: ${data.entregador}`].filter(Boolean).join('\n');
    data.resumo_financeiro = [printColumns('Total dos itens', data.total_itens), printColumns('Taxa de entrega', data.taxa_entrega), service ? printColumns('Acréscimo/Taxa de serviço', data.taxa_servico) : '', discount ? printColumns('Desconto', data.desconto) : '', `<b>${printColumns('TOTAL', data.total)}</b>`].filter(Boolean).join('\n');
    data.detalhes_externos = [data.localizador ? `Localizador: ${data.localizador}` : '', data.codigo_retirada ? `Código de retirada: ${data.codigo_retirada}` : '', data.pedido_externo ? `${source} nº ${data.pedido_externo}` : ''].filter(Boolean).join('\n');
    return Object.fromEntries(Object.entries(data).map(([key, value]) => [`{{${key}}}`, String(value ?? '')]));
  }
  function applyPrintValues(template, values) { return Object.entries(values).reduce((text, [token, value]) => text.replaceAll(token, value), template); }
  function printMarkupText(markup) { return String(markup).replace(/<line\s*\/>/gi, '-'.repeat(42)).replace(/<barcode>(.*?)<\/barcode>/gis, '$1').replace(/<\/?(?:b|big|small|center|right)>/gi, '').replace(/\n{3,}/g, '\n\n').trim(); }
  function printMarkupHtml(markup) {
    return esc(String(markup)).replace(/&lt;line\s*\/?&gt;/gi, `<span class="print-rule">${'-'.repeat(42)}</span>`).replace(/&lt;b&gt;/gi, '<strong>').replace(/&lt;\/b&gt;/gi, '</strong>').replace(/&lt;big&gt;/gi, '<span class="print-big">').replace(/&lt;\/big&gt;/gi, '</span>').replace(/&lt;small&gt;/gi, '<span class="print-small">').replace(/&lt;\/small&gt;/gi, '</span>').replace(/&lt;center&gt;/gi, '<span class="print-center">').replace(/&lt;\/center&gt;/gi, '</span>').replace(/&lt;right&gt;/gi, '<span class="print-right">').replace(/&lt;\/right&gt;/gi, '</span>').replace(/&lt;barcode&gt;(.*?)&lt;\/barcode&gt;/gis, (_, value) => value.trim() ? `<span class="print-barcode">${value}</span>` : '').replace(/\n/g, '<br>');
  }
  function samplePrintValues(core, options, channel) {
    return printValues({ ...core, customers: [{ id: 1, name: 'Cliente de exemplo', phones: ['(11) 90000-0000'], order_count: 4 }], districts: [{ id: 1, name: 'Centro' }], paymentTypes: [{ id: 1, name: 'Pix Online' }] }, { id: 123456789, number: 1042, created_at: new Date().toISOString(), customer_id: 1, district_id: 1, address: 'Rua de exemplo, 123', origin: 'food99', external_order_id: '500001', external_display_id: 'A5B2', items: [{ item_id: 1, quantity: 1, name: 'Kit com 3 itens', unit_price: 9790, variation: 'Único', options: [{ quantity: 2, name: 'Item 1' }], notes: 'Embalar para presente' }], delivery_fee: 800, totals: { items: 9790, total: 10590 }, payment_status: 'paid', payments: [{ payment_type_id: 1, amount: 10590 }], notes: 'Entregar na portaria.' }, options, channel);
  }
  function renderPrintPreview(template, core, options, device = 'cashier', channel = 'delivery') {
    return printMarkupHtml(applyPrintValues(template, samplePrintValues(core, options, channel)));
  }

  function salePrintJob(template, core, sale, options, device, channel) {
    const values = printValues(core, sale, options, channel); const markup = applyPrintValues(template, values);
    return { text: printMarkupText(markup), markup, barcode: /<barcode>\s*[^<]+\s*<\/barcode>/i.test(markup) ? values['{{codigo_barras}}'] : '', cut: options.total_cut ? 'total' : (options.partial_cut ? 'partial' : 'none') };
  }

  function browserPrintJob(text, markup = '') {
    let sheet = $('#orderPrintSheet'); if (!sheet) { sheet = document.createElement('article'); sheet.id = 'orderPrintSheet'; sheet.className = 'receipt card order-print-sheet'; document.body.append(sheet); }
    sheet.style.setProperty('--receipt-font-size', `${Number(loadPlatform().printing.options?.font_size) || 11}px`);
    sheet.innerHTML = `<div class="receipt-markup">${markup ? printMarkupHtml(markup) : `<pre>${esc(text)}</pre>`}</div>`; document.body.classList.add('printing-order'); window.print(); setTimeout(() => document.body.classList.remove('printing-order'), 700);
  }

  function showPrintPrompt(job, text) {
    $('#printPrompt')?.remove(); const prompt = document.createElement('div'); prompt.id = 'printPrompt'; prompt.className = 'print-prompt';
    prompt.innerHTML = `<div><b>Imprimir pedido #${job.sale_number}?</b><span>${esc(PRINT_LABELS[job.device])}</span></div><button data-print-no>Agora não</button><button class="primary" data-print-yes>Imprimir</button>`;
    document.body.append(prompt); prompt.querySelector('[data-print-no]').onclick = () => prompt.remove(); prompt.querySelector('[data-print-yes]').onclick = () => { prompt.remove(); browserPrintJob(text, job.markup); };
  }

  async function queueSalePrinting(saleId, manual = false) {
    const core = loadCore(); const platform = loadPlatform(); const sale = core.sales?.find((item) => item.id === Number(saleId)); if (!sale) return;
    const channel = sale.channel === 'ficha' ? 'ticket' : sale.channel === 'mesa' ? 'table' : 'delivery';
    const rule = manual ? 'ask' : (platform.printing.confirmations[`${channel}_sale`] || 'ask'); if (rule === 'never' && !manual) return;
    for (const device of Object.keys(PRINT_LABELS).filter((key) => platform.printing.destinations[key])) {
      if (!manual && platform.printing.jobs.some((item) => Number(item.sale_id) === Number(sale.id) && item.device === device)) continue;
      const templateKey = `${device}.${channel}`; const template = platform.printing.templates?.[templateKey] || defaultPrintTemplate(device, channel);
      const receipt = salePrintJob(template, core, sale, platform.printing.options, device, channel); const text = receipt.text;
      const job = { id: uid(platform.printing.jobs), sale_id: sale.id, sale_number: sale.number, device, channel, text, markup: receipt.markup, barcode: receipt.barcode, cut: receipt.cut, status: 'aguardando', created_at: now() };
      platform.printing.jobs.push(job); savePlatform(platform);
      try {
        const agentUrl = String(platform.printing.agent_url || 'http://127.0.0.1:43120').replace(/\/$/, '');
        const response = await fetch(`${agentUrl}/print`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Print-Agent-Key': platform.printing.agent_key || '' }, body: JSON.stringify({ text, markup: receipt.markup, barcode: receipt.barcode, cut: receipt.cut, printer: platform.printing.printers?.[device] || '' }) });
        if (response.ok) { job.status = 'impressa'; job.printed_at = now(); savePlatform(platform); continue; }
      } catch { /* browser fallback below */ }
      if (rule === 'always') browserPrintJob(text, receipt.markup); else showPrintPrompt(job, text);
    }
  }

  function renderImpressoes(app) {
    const platform = loadPlatform(); const core = loadCore(); const printing = platform.printing;
    printing.templates ||= {};
    const params = new URLSearchParams(location.hash.split('?')[1] || '');
    const device = PRINT_LABELS[params.get('device')] ? params.get('device') : (printing.device || 'cashier');
    const channel = PRINT_CHANNELS[params.get('channel')] ? params.get('channel') : (printing.active_layout[device] || 'delivery');
    const templateKey = `${device}.${channel}`;
    const template = printing.templates[templateKey] || defaultPrintTemplate(device, channel);
    const confirmationRows = [
      ['printer_start', 'Agente local de impressão ao iniciar'], ['delivery_sale', 'Delivery · venda'], ['delivery_fiscal', 'Delivery · cupom fiscal'],
      ['ticket_sale', 'Ficha · venda'], ['ticket_fiscal', 'Ficha · cupom fiscal'], ['table_sale', 'Mesa · venda'], ['table_fiscal', 'Mesa · cupom fiscal'],
    ];
    app.innerHTML = pageHead('Impressoras e layouts', 'Modelos por estação e regras de confirmação.', `<button class="primary" id="savePrinting">Salvar impressão</button>`) + `
      <div class="print-tabs">${Object.entries(PRINT_LABELS).map(([key, label]) => `<a class="btn ${key === device ? 'primary' : ''}" href="#/impressoes?device=${key}&channel=${printing.active_layout[key] || 'delivery'}">${esc(label)}</a>`).join('')}</div>
      <div class="print-tabs sub">${Object.entries(PRINT_CHANNELS).map(([key, label]) => `<a class="btn ${key === channel ? 'primary' : ''}" href="#/impressoes?device=${device}&channel=${key}">${esc(label)}</a>`).join('')}</div>
      <div class="print-layout">
        <section class="card stack"><h2 class="section-title">Configuração do modelo</h2><b>Agente local</b><label class="field">Endereço<input id="printAgentUrl" value="${esc(printing.agent_url || 'http://127.0.0.1:43120')}"></label><label class="field">Chave local<input id="printAgentKey" type="password" value="${esc(printing.agent_key || '')}" autocomplete="off"></label><div class="row"><button id="testAgent" type="button">Testar agente</button><span id="agentStatus" class="muted"></span></div><b>Destinos automáticos</b><label class="check"><input id="printCashier" type="checkbox" ${printing.destinations.cashier ? 'checked' : ''}> Caixa</label><label class="field">Impressora do caixa<input id="printerCashier" value="${esc(printing.printers?.cashier || '')}"></label><label class="check"><input id="printKitchen" type="checkbox" ${printing.destinations.kitchen ? 'checked' : ''}> Produção</label><label class="field">Impressora da produção<input id="printerKitchen" value="${esc(printing.printers?.kitchen || '')}"></label><label class="check"><input id="printSmartpos" type="checkbox" ${printing.destinations.smartpos ? 'checked' : ''}> SmartPOS</label><hr class="divider"><label class="field">Tamanho base da letra<select id="printFontSize">${[9, 10, 11, 12, 13, 14].map((size) => `<option value="${size}" ${Number(printing.options.font_size || 11) === size ? 'selected' : ''}>${size} px</option>`).join('')}</select></label><label class="check"><input id="printItemCode" type="checkbox" ${printing.options.item_code ? 'checked' : ''}> Imprimir código do item</label><label class="check"><input id="printItemValue" type="checkbox" ${printing.options.item_value ? 'checked' : ''}> Imprimir valor do item</label><label class="check"><input id="printBarcode" type="checkbox" ${printing.options.barcode ? 'checked' : ''}> Imprimir código de barras</label><label class="check"><input id="printPartialCut" type="checkbox" ${printing.options.partial_cut ? 'checked' : ''}> Corte parcial</label><label class="check"><input id="printTotalCut" type="checkbox" ${printing.options.total_cut ? 'checked' : ''}> Corte total</label><label class="field">Modelo da comanda</label><div class="print-editor-toolbar" role="toolbar" aria-label="Formatação da comanda"><button type="button" data-print-wrap="b" title="Negrito"><b>N</b></button><button type="button" data-print-wrap="big" title="Aumentar fonte">A+</button><button type="button" data-print-wrap="small" title="Diminuir fonte">A−</button><button type="button" data-print-wrap="center">Centralizar</button><button type="button" data-print-wrap="right">Direita</button><button type="button" data-print-insert="<line/>">Linha</button><button type="button" data-print-insert="<barcode>{{codigo_barras}}</barcode>">Código de barras</button></div><div class="print-variable-picker"><select id="printVariable"><option value="">Escolha uma variável do pedido…</option>${PRINT_VARIABLES.map(([key, label]) => `<option value="{{${key}}}">${esc(label)} · {{${key}}}</option>`).join('')}</select><button type="button" id="insertPrintVariable">Inserir variável</button></div><textarea id="printTemplate" class="print-template-editor" rows="28" spellcheck="false">${esc(template)}</textarea><p class="muted">Você pode alterar qualquer texto. Selecione um trecho e use os botões de formatação; as variáveis entre chaves são preenchidas com os dados reais do pedido.</p><div class="row"><button id="restorePrint">Restaurar padrão</button><button id="testPrint">Imprimir teste</button></div></section>
        <section><article class="receipt card" id="printReceipt" style="--receipt-font-size:${Number(printing.options.font_size) || 11}px"><div class="receipt-markup">${renderPrintPreview(template, core, printing.options, device, channel)}</div></article><div class="notice"><b>Impressão silenciosa exige agente local.</b><p>O navegador sempre abre a janela do sistema. Em produção, um serviço local deve receber a fila e falar com a impressora térmica/ESC-POS.</p></div></section>
      </div>
      <section class="card" style="margin-top:var(--s-4)"><h2 class="section-title">Confirmações de impressão</h2><div class="table-wrap"><table><thead><tr><th>Fluxo</th><th>Regra</th></tr></thead><tbody>${confirmationRows.map(([key, label]) => `<tr><td>${esc(label)}</td><td><select data-confirmation="${key}"><option value="ask" ${printing.confirmations[key] === 'ask' ? 'selected' : ''}>Sempre perguntar</option><option value="always" ${printing.confirmations[key] === 'always' ? 'selected' : ''}>Imprimir automaticamente</option><option value="never" ${printing.confirmations[key] === 'never' ? 'selected' : ''}>Nunca imprimir</option></select></td></tr>`).join('')}</tbody></table></div></section>`;
    const updatePreview = () => { $('#printReceipt', app).style.setProperty('--receipt-font-size', `${Number($('#printFontSize', app).value) || 11}px`); $('#printReceipt .receipt-markup', app).innerHTML = renderPrintPreview($('#printTemplate', app).value, core, { item_code: $('#printItemCode', app).checked, item_value: $('#printItemValue', app).checked, barcode: $('#printBarcode', app).checked, partial_cut: $('#printPartialCut', app).checked, total_cut: $('#printTotalCut', app).checked, font_size: Number($('#printFontSize', app).value) || 11 }, device, channel); };
    $('#printTemplate', app).oninput = updatePreview;
    $$('input[type="checkbox"]', app).forEach((field) => field.addEventListener('change', updatePreview));
    $('#printFontSize', app).onchange = updatePreview;
    $('#restorePrint', app).onclick = () => { $('#printTemplate', app).value = defaultPrintTemplate(device, channel); updatePreview(); };
    const insertEditorText = (before, after = '') => { const editor = $('#printTemplate', app); const start = editor.selectionStart; const end = editor.selectionEnd; const selected = editor.value.slice(start, end); editor.setRangeText(before + selected + after, start, end, 'end'); if (!selected && after) editor.setSelectionRange(start + before.length, start + before.length); editor.focus(); updatePreview(); };
    $$('[data-print-wrap]', app).forEach((button) => { button.onclick = () => { const tag = button.dataset.printWrap; insertEditorText(`<${tag}>`, `</${tag}>`); }; });
    $$('[data-print-insert]', app).forEach((button) => { button.onclick = () => insertEditorText(button.dataset.printInsert); });
    $('#insertPrintVariable', app).onclick = () => { const token = $('#printVariable', app).value; if (token) insertEditorText(token); };
    $('#testPrint', app).onclick = () => { document.body.classList.add('printing-test'); window.print(); setTimeout(() => document.body.classList.remove('printing-test'), 500); };
    $('#testAgent', app).onclick = async () => { const out = $('#agentStatus', app); out.textContent = 'Testando…'; try { const url = $('#printAgentUrl', app).value.replace(/\/$/, ''); const r = await fetch(`${url}/health`, { headers: { 'X-Print-Agent-Key': $('#printAgentKey', app).value } }); out.textContent = r.ok ? 'Agente conectado' : 'Agente recusou a conexão'; } catch { out.textContent = 'Agente não encontrado'; } };
    $('#savePrinting', app).onclick = () => {
      printing.device = device; printing.active_layout[device] = channel; printing.templates[templateKey] = $('#printTemplate', app).value;
      printing.agent_url = $('#printAgentUrl', app).value.trim(); printing.agent_key = $('#printAgentKey', app).value; printing.printers = { cashier: $('#printerCashier', app).value.trim(), kitchen: $('#printerKitchen', app).value.trim(), smartpos: printing.printers?.smartpos || '' };
      printing.destinations = { cashier: $('#printCashier', app).checked, kitchen: $('#printKitchen', app).checked, smartpos: $('#printSmartpos', app).checked };
      printing.options = { item_code: $('#printItemCode', app).checked, item_value: $('#printItemValue', app).checked, barcode: $('#printBarcode', app).checked, partial_cut: $('#printPartialCut', app).checked, total_cut: $('#printTotalCut', app).checked, font_size: Number($('#printFontSize', app).value) || 11 };
      $$('[data-confirmation]', app).forEach((field) => { printing.confirmations[field.dataset.confirmation] = field.value; });
      savePlatform(platform); notify('Configurações de impressão salvas');
    };
  }

  function renderMultiloja(app) {
    if (window.OpenPDVCloud?.enabled) {
      const stores = window.OpenPDVCloud.stores(); const activeId = window.OpenPDVCloud.activeStoreId();
      const cards = stores.map((item) => `<article class="card store-card ${item.id === activeId ? 'active-store' : ''}"><div class="row" style="justify-content:space-between"><div><span class="eyebrow">${item.id === activeId ? 'Loja ativa' : 'Unidade'}</span><h2>${esc(item.name)}</h2></div><span class="chip ${item.active ? 'ok' : ''}">${item.active ? 'Ativa' : 'Inativa'}</span></div><p class="muted">/${esc(item.slug)}</p><div class="stats mini"><div><span>Entrega</span><b>${Number(item.delivery_minutes) || 0} min</b></div><div><span>Retirada</span><b>${Number(item.pickup_minutes) || 0} min</b></div><div><span>Base</span><b>Nuvem</b></div></div>${item.id === activeId ? '<a class="btn" href="#/pedidos">Abrir operação</a>' : `<button class="primary" data-cloud-store="${esc(item.id)}">Gerenciar esta loja</button>`}</article>`).join('');
      app.innerHTML = pageHead('Multi lojas', 'Unidades reais isoladas no Supabase, com troca segura de contexto.') + `<div class="store-grid">${cards}</div><section class="card" style="margin-top:var(--s-4);max-width:620px"><h2 class="section-title">Adicionar unidade</h2><form id="cloudStoreForm" class="row"><label class="field grow">Nome da loja<input id="cloudStoreName" required placeholder="Ex.: Unidade Centro"></label><label class="field grow">Endereço do catálogo<input id="cloudStoreSlug" required placeholder="unidade-centro"></label><button class="primary" style="align-self:flex-end">Criar loja</button></form><p class="muted">A nova unidade recebe o catálogo-base, sem pedidos, clientes, caixas ou motoboys.</p></section>`;
      $('#cloudStoreForm', app).onsubmit = async (event) => { event.preventDefault(); const button = event.submitter; button.disabled = true; button.textContent = 'Criando…'; try { await window.OpenPDVCloud.createStore({ name: $('#cloudStoreName', app).value, slug: $('#cloudStoreSlug', app).value }); } catch (error) { button.disabled = false; button.textContent = 'Criar loja'; notify(error.message, true); } };
      app.onclick = async (event) => { const button = event.target.closest('[data-cloud-store]'); if (!button) return; button.disabled = true; try { await window.OpenPDVCloud.switchStore(button.dataset.cloudStore); } catch (error) { button.disabled = false; notify(error.message, true); } };
      return;
    }
    const platform = loadPlatform(); const core = loadCore();
    const cards = platform.stores.map((store) => {
      const snapshot = store.id === platform.active_store_id ? core : store.snapshot;
      const sales = snapshot?.sales || []; const revenue = sales.filter((sale) => !sale.canceled).reduce((sum, sale) => sum + (sale.totals?.total || 0), 0);
      return `<article class="card store-card ${store.id === platform.active_store_id ? 'active-store' : ''}"><div class="row" style="justify-content:space-between"><div><span class="eyebrow">${store.id === platform.active_store_id ? 'Loja ativa' : 'Unidade'}</span><h2>${esc(store.name)}</h2></div><span class="chip ${snapshot?.store?.open ? 'ok' : ''}">${snapshot?.store?.open ? 'Aberta' : 'Fechada'}</span></div><p class="muted">/${esc(store.slug)}</p><div class="stats mini"><div><span>Pedidos</span><b>${sales.length}</b></div><div><span>Faturamento</span><b>${brl(revenue)}</b></div><div><span>Motoboys</span><b>${snapshot?.couriers?.length || 0}</b></div></div>${store.id !== platform.active_store_id ? `<button class="primary" data-switch-store="${store.id}">Gerenciar esta loja</button>` : '<a class="btn" href="#/pedidos">Abrir operação</a>'}</article>`;
    }).join('');
    app.innerHTML = pageHead('Multi lojas', 'Dados operacionais isolados por unidade, com troca de contexto no topo.') + `<div class="store-grid">${cards}</div><section class="card" style="margin-top:var(--s-4);max-width:620px"><h2 class="section-title">Adicionar unidade</h2><form id="storeForm" class="row"><label class="field grow">Nome da loja<input id="storeName" required placeholder="Ex.: Unidade Centro"></label><label class="field grow">Endereço do catálogo<input id="storeSlug" required placeholder="unidade-centro"></label><button class="primary" style="align-self:flex-end">Criar loja</button></form><p class="muted">A nova unidade recebe uma cópia do catálogo e das configurações, sem pedidos, clientes, caixas ou motoboys.</p></section>`;
    $('#storeForm', app).onsubmit = (event) => {
      event.preventDefault(); const name = $('#storeName', app).value.trim(); const slug = $('#storeSlug', app).value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-');
      if (!name || !slug) return;
      const store = { id: `loja-${Date.now()}`, name, slug, snapshot: blankStoreSnapshot(core, name), created_at: now() };
      platform.stores.push(store); savePlatform(platform); renderAddon(); ensureStoreSwitcher(); notify('Nova unidade criada');
    };
    app.onclick = (event) => {
      const button = event.target.closest('[data-switch-store]'); if (!button) return;
      const latest = loadPlatform(); const current = latest.stores.find((store) => store.id === latest.active_store_id); if (current) current.snapshot = loadCore();
      const target = latest.stores.find((store) => store.id === button.dataset.switchStore); latest.active_store_id = target.id;
      savePlatform(latest); localStorage.setItem(CORE_KEY, JSON.stringify(target.snapshot)); location.reload();
    };
  }

  function catalogTotals(core, cart) {
    return cart.reduce((sum, line) => {
      const product = core.items.find((item) => item.id === line.item_id); const variation = product?.variations.find((item) => item.id === line.variation_id);
      return sum + (variation?.price || 0) * line.quantity;
    }, 0);
  }

  function renderLoja(app) {
    const core = loadCore(); const cloudStore = window.OpenPDVCloud?.stores?.().find((item) => item.id === window.OpenPDVCloud?.activeStoreId?.()); const slug = cloudStore?.slug || 'minha-loja'; const menuUrl = `${(window.OPENPDV_CONFIG?.publicMenuUrl || location.origin).replace(/[/]$/, '')}/c/${encodeURIComponent(slug)}`;
    app.innerHTML = pageHead('Catálogo online', 'Administre aqui; os pedidos são feitos somente no catálogo público e entram automaticamente no quadro.') + `<div class="feature-grid"><section class="card stack"><span class="eyebrow">Canal do cliente</span><h2>${esc(core.store?.name || BRAND.name || 'Minha Loja')}</h2><p>O checkout duplicado foi removido do PDV. Para simular uma compra, use o mesmo catálogo que o cliente acessa.</p><div class="row"><a class="btn primary" href="${esc(menuUrl)}" target="_blank" rel="noopener">Abrir catálogo real</a><a class="btn" href="#/catalogo">Editar produtos e complementos</a></div></section><section class="card stack"><span class="eyebrow">Agendamentos</span><h2>Sinal online de 50%</h2><p>Pedidos agendados aceitam Pix Online ou Cartão Online. Após a confirmação, o pedido entra com o saldo restante destacado no card e na impressão.</p><a class="btn" href="#/config">Configurar horários e pedido mínimo</a></section></div>`;
  }

  function checkoutModal(core, platform) {
    const modal = $('#modal'); const box = $('#modalBox'); const total = catalogTotals(core, platform.catalog.cart);
    const releaseCheckout = () => {
      if (!window.OpenPDVCheckoutActive) return;
      window.OpenPDVCheckoutActive = false;
      window.dispatchEvent(new Event('openpdv:checkout-closed'));
    };
    window.OpenPDVCheckoutActive = true;
    const releaseOnBackdrop = (event) => { if (event.target === modal) { releaseCheckout(); modal.removeEventListener('click', releaseOnBackdrop); } };
    modal.addEventListener('click', releaseOnBackdrop);
    box.innerHTML = `<button class="ghost icon modal-close" id="catalogClose" aria-label="Fechar">${icon('x')}</button><h2 id="modalTitle">Finalizar pedido</h2><form id="catalogForm" class="stack"><div class="row"><label class="field grow">Nome<input id="checkoutName" required></label><label class="field grow">WhatsApp<input id="checkoutPhone" required inputmode="tel"></label></div><label class="field">Entrega<select id="checkoutChannel"><option value="delivery">Receber em casa</option><option value="balcao">Retirar na loja</option></select></label><label class="field" id="checkoutAddressLabel">Endereço<input id="checkoutAddress" required></label><label class="field">Área de entrega<select id="checkoutDistrict"><option value="">Selecione</option>${(core.districts || []).filter((item) => item.enabled).map((item) => `<option value="${item.id}">${esc(item.name)} · ${brl(item.fee)}</option>`).join('')}</select></label><label class="field">Pagamento<select id="checkoutPayment">${platform.integrations.asaas?.enabled ? '<option value="asaas_pix">Pix online · Asaas</option><option value="asaas_credit">Cartão de crédito online · Asaas</option>' : ''}${(core.paymentTypes || []).filter((item) => item.enabled && !item.on_the_arm).map((item) => `<option value="${item.id}">${esc(item.name)}</option>`).join('')}</select></label><label class="field" id="checkoutCpfLabel" hidden>CPF/CNPJ do pagador<input id="checkoutCpf" inputmode="numeric"></label><label class="field">Observações<textarea id="checkoutNotes" rows="2"></textarea></label><div class="totals"><div><span>Itens</span><span>${brl(total)}</span></div><div id="checkoutFeeRow"><span>Entrega</span><span id="checkoutFee">R$ 0,00</span></div><div class="grand"><span>Total</span><span id="checkoutTotal">${brl(total)}</span></div></div><button class="primary block">Enviar pedido</button></form>`;
    modal.classList.remove('hidden');
    $('#catalogClose', box).onclick = () => { releaseCheckout(); modal.classList.add('hidden'); };
    $('#checkoutChannel', box).onchange = (event) => { const delivery = event.target.value === 'delivery'; $('#checkoutAddressLabel', box).hidden = !delivery; $('#checkoutDistrict', box).closest('label').hidden = !delivery; };
    $('#checkoutPayment', box).onchange = (event) => { const online = ['asaas_pix', 'asaas_credit'].includes(event.target.value); $('#checkoutCpfLabel', box).hidden = !online; $('#checkoutCpf', box).required = online; };
    $('#checkoutDistrict', box).onchange = () => { const district = core.districts.find((item) => item.id === Number($('#checkoutDistrict', box).value)); const fee = district?.fee || 0; $('#checkoutFee', box).textContent = brl(fee); $('#checkoutTotal', box).textContent = brl(total + fee); };
    $('#checkoutPayment', box).dispatchEvent(new Event('change'));
    $('#catalogForm', box).onsubmit = async (event) => {
      event.preventDefault(); const channel = $('#checkoutChannel', box).value; const districtId = channel === 'delivery' ? Number($('#checkoutDistrict', box).value) : null;
      if (channel === 'delivery' && !districtId) return notify('Selecione a área de entrega', true);
      const phone = digits($('#checkoutPhone', box).value); const name = $('#checkoutName', box).value.trim();
      core.customers ||= []; let customer = core.customers.find((item) => item.phones?.includes(phone));
      const cpf = digits($('#checkoutCpf', box).value); if (!customer) { customer = { id: uid(core.customers), name, phones: [phone], address: $('#checkoutAddress', box).value, number: '', complement: '', district_id: districtId, cpf, notes: '', credit_limit: 0, balance: 0 }; core.customers.push(customer); } else if (cpf) customer.cpf = cpf;
      const district = core.districts.find((item) => item.id === districtId); const fee = channel === 'delivery' ? district?.fee || 0 : 0;
      const lines = platform.catalog.cart.map((line) => { const product = core.items.find((item) => item.id === line.item_id); const variation = product.variations.find((item) => item.id === line.variation_id); return { item_id: product.id, name: product.name, variation: variation.name, unit_price: variation.price, quantity: line.quantity, options: [], notes: '' }; });
      const itemsTotal = catalogTotals(core, platform.catalog.cart); const totalValue = itemsTotal + fee; const first = core.statuses.find((status) => status.type === 'production') || core.statuses[0];
      core.counters ||= { day: today(), delivery_number: 0 }; if (core.counters.day !== today()) core.counters = { day: today(), delivery_number: 0 }; const number = ++core.counters.delivery_number;
      const paymentChoice = $('#checkoutPayment', box).value; const onlinePix = paymentChoice === 'asaas_pix'; const onlineCredit = paymentChoice === 'asaas_credit'; const onlineAsaas = onlinePix || onlineCredit; let paymentData = null; let paymentTimer = null;
      const submit = $('#catalogForm button[type="submit"], #catalogForm button.primary', box); submit.disabled = true; submit.textContent = onlinePix ? 'Gerando Pix…' : onlineCredit ? 'Preparando cartão…' : 'Enviando…';
      if (phone.length < 10 || phone.length > 11) { submit.disabled = false; submit.textContent = 'Enviar pedido'; return notify('Informe um WhatsApp válido com DDD', true); }
      if (onlineAsaas && ![11, 14].includes(cpf.length)) { submit.disabled = false; submit.textContent = 'Enviar pedido'; return notify('Informe um CPF ou CNPJ válido para o pagamento', true); }
      if (onlineAsaas) {
        try {
          const authToken = window.OpenPDVAuth ? await window.OpenPDVAuth.token() : '';
          const response = await fetch(`/api/payments/asaas/${onlinePix ? 'pix' : 'card'}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) }, body: JSON.stringify({ name, cpfCnpj: cpf, mobilePhone: phone, value: totalValue / 100, externalReference: `PEDIDO-${today()}-${number}`, description: `Pedido ${BRAND.name || 'OpenPDV'} #${number}` }) });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok) { submit.disabled = false; submit.textContent = 'Enviar pedido'; return notify(payload.error || 'Não foi possível preparar o pagamento', true); }
          if (!payload.paymentId || (onlinePix && !payload.payload && !payload.encodedImage) || (onlineCredit && !payload.invoiceUrl)) { submit.disabled = false; submit.textContent = 'Enviar pedido'; return notify('O Asaas não devolveu uma cobrança válida', true); }
          paymentData = payload;
        } catch (error) { submit.disabled = false; submit.textContent = 'Enviar pedido'; return notify('Não foi possível conectar ao Asaas. Tente novamente.', true); }
      }
      const paymentType = onlinePix ? core.paymentTypes.find((item) => item.name.toLowerCase().includes('pix'))?.id : onlineCredit ? core.paymentTypes.find((item) => item.name.toLowerCase().includes('crédito'))?.id : Number(paymentChoice);
      core.sales ||= []; const sale = { id: uid(core.sales), number, business_day: today(), created_at: now(), channel: 'site', customer_id: customer.id, address: channel === 'delivery' ? $('#checkoutAddress', box).value : '', district_id: districtId, delivery_fee: fee, items: lines, discount: 0, increase: 0, payments: [{ payment_type_id: paymentType, amount: totalValue, provider: onlineAsaas ? 'asaas' : 'manual', status: onlineAsaas ? 'pending' : 'declared' }], notes: $('#checkoutNotes', box).value, scheduled_for: null, totals: { items: itemsTotal, fee, total: totalValue, paid: onlineAsaas ? 0 : totalValue, change: 0, remaining: onlineAsaas ? totalValue : 0 }, status_id: first.id, status_entered_at: now(), history: [{ status_id: first.id, at: now() }], canceled: false, cashier_id: null, origin: 'site', payment_status: onlineAsaas ? 'pending' : 'declared', payment_provider_id: paymentData?.paymentId };
      core.sales.push(sale); platform.catalog.cart = []; queueBotMessage(core, platform, sale); recordMarketing(platform, 'purchase', { value: totalValue / 100, order_id: number });
      savePlatform(platform); saveCore(core); try { new BroadcastChannel('openpdv-orders').postMessage({ type: 'incoming', sale_id: sale.id }); } catch { /* single-tab fallback */ }
      if (paymentData) box.innerHTML = onlinePix ? `<h2 id="modalTitle">Pague com Pix</h2><div class="pix-checkout">${paymentData.encodedImage ? `<img src="data:image/png;base64,${esc(paymentData.encodedImage)}" alt="QR Code Pix">` : ''}<p>Pedido #${number} · <b>${brl(totalValue)}</b></p><label class="field">Pix copia e cola<textarea readonly rows="4">${esc(paymentData.payload || '')}</textarea></label><p class="muted" id="paymentStatus" role="status">Aguardando o pagamento…</p><button class="primary block" id="paymentDone">Concluir</button></div>` : `<h2 id="modalTitle">Pagamento no cartão</h2><div class="pix-checkout"><p>Pedido #${number} · <b>${brl(totalValue)}</b></p><p>Os dados do cartão serão informados na página segura do Asaas.</p><a class="btn primary block" href="${esc(paymentData.invoiceUrl)}" target="_blank" rel="noopener">Abrir pagamento seguro do Asaas</a><p class="muted" id="paymentStatus" role="status">Aguardando a confirmação do cartão…</p><button class="ghost block" id="paymentDone">Concluir depois</button></div>`, $('#paymentDone', box).onclick = () => { clearInterval(paymentTimer); releaseCheckout(); modal.classList.add('hidden'); renderAddon(); }, paymentTimer = setInterval(async () => {
        try {
          const t = window.OpenPDVAuth ? await window.OpenPDVAuth.token() : ''; const r = await fetch(`/api/payments/asaas/status?id=${encodeURIComponent(paymentData.paymentId)}`, { headers: t ? { Authorization: `Bearer ${t}` } : {} });
          const s = await r.json(); const el = $('#paymentStatus', box); if (!el) return clearInterval(paymentTimer);
          if (s.paid) { clearInterval(paymentTimer); sale.payment_status = 'paid'; sale.payments[0].status = 'paid'; sale.totals.paid = totalValue; sale.totals.remaining = 0; saveCore(core); el.textContent = 'Pagamento confirmado.'; el.className = 'chip ok'; notify(`${onlinePix ? 'Pix' : 'Cartão'} do pedido #${number} confirmado`); }
        } catch { /* tenta de novo no próximo ciclo */ }
      }, 5000);
      else { releaseCheckout(); modal.classList.add('hidden'); renderAddon(); }
      notify(`Pedido #${number} recebido`);
    };
  }

  function recordMarketing(platform, name, params) {
    const last = platform.marketing_events[platform.marketing_events.length - 1];
    if (last && last.name === name && Date.now() - new Date(last.at).getTime() < 2000) return;
    platform.marketing_events.push({ id: uid(platform.marketing_events), name, params, at: now(), store_id: platform.active_store_id });
    platform.marketing_events = platform.marketing_events.slice(-500);
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ event: name, ...params });
  }

  function renderAddon() {
    ensureStoreSwitcher();
    const current = route(); if (!ADDON_ROUTES.has(current)) return;
    const app = $('#app'); if (!app) return;
    $$('.sidebar a').forEach((link) => link.classList.toggle('active', link.getAttribute('href') === `#/${current}`));
    if (current === 'motoboys') renderMotoboys(app);
    if (current === 'entregador') renderEntregador(app);
    if (current === 'integracoes') renderIntegracoes(app);
    if (current === 'multiloja') renderMultiloja(app);
    if (current === 'loja') renderLoja(app);
    if (current === 'impressoes') renderImpressoes(app);
  }

  window.addEventListener('hashchange', () => queueMicrotask(renderAddon));
  window.addEventListener('openpdv:status', (event) => {
    const core = loadCore(); const platform = loadPlatform(); const sale = core.sales?.find((item) => item.id === event.detail.sale_id);
    if (sale) { queueBotMessage(core, platform, sale, { previousStatusId: event.detail.previous_status_id }); savePlatform(platform); processOutbox({ silent: true }); if (sale.origin === 'food99' && /^\d+$/.test(sale.external_order_id || '')) { const type = statusType(core, sale); const action = type === 'waiting' ? 'ready' : (type === 'done' && sale.food99_delivery_type === 2 ? 'delivered' : null); if (action) food99Action(action, { orderId: sale.external_order_id }).then(() => setFood99Status(sale.external_order_id, action === 'ready' ? 'Pronto' : 'Entregue', null)).catch((error) => notify(`99Food: ${error.message}`, true)); }
      if (sale.origin === 'ifood' && sale.external_order_id) { const type = statusType(core, sale); const action = { production: 'startPreparation', waiting: 'readyToPickup', indelivery: 'dispatch' }[type]; const blocked = action === 'dispatch' && ifoodDispatchBlock(sale); if (blocked) { if (event.detail.previous_status_id) { sale.status_id = event.detail.previous_status_id; sale.status_entered_at = now(); saveCore(core); window.dispatchEvent(new CustomEvent('openpdv:order-updated', { detail: { sale_id: sale.id, origin: 'ifood' } })); } notify(blocked, true); } else if (action) ifoodAction(action, { orderId: sale.external_order_id }).catch((error) => notify(`iFood: ${error.message}`, true)); } }
  });
  window.addEventListener('openpdv:incoming', (event) => {
    const core = loadCore(); const platform = loadPlatform(); const sale = core.sales?.find((item) => item.id === Number(event.detail?.sale_id));
    if (sale) queueBotMessage(core, platform, sale); const store = activeStore(platform); if (store) store.snapshot = core; savePlatform(platform); processOutbox({ silent: true });
    queueSalePrinting(event.detail?.sale_id);
  });
  window.addEventListener('openpdv:order', () => { const platform = loadPlatform(); const store = activeStore(platform); if (store) store.snapshot = loadCore(); savePlatform(platform); });
  window.addEventListener('openpdv:order-updated', () => { const platform = loadPlatform(); const store = activeStore(platform); if (store) store.snapshot = loadCore(); savePlatform(platform); });
  window.addEventListener('openpdv:print-order', (event) => queueSalePrinting(event.detail?.sale_id, true));
  window.addEventListener('beforeunload', () => { const platform = loadPlatform(); const store = activeStore(platform); if (store) { store.snapshot = loadCore(); savePlatform(platform); } });

  // ---------- responsividade ----------
  // Altura real do topo (no celular ele quebra em duas linhas): usada pelo menu lateral, fundo escuro e barras fixas.
  const topbarEl = document.querySelector('.topbar');
  const syncTopbar = () => { if (topbarEl) document.documentElement.style.setProperty('--topbar-h', `${Math.round(topbarEl.getBoundingClientRect().height)}px`); };
  if (topbarEl && 'ResizeObserver' in window) new ResizeObserver(syncTopbar).observe(topbarEl); syncTopbar();
  // Tabelas viram cartões no celular: cada célula recebe o título da coluna (data-label). Recibos ficam de fora.
  function labelTables(root = document) {
    root.querySelectorAll('main table').forEach((table) => {
      if (table.closest('.receipt, .order-print-sheet, .no-stack')) return;
      const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim());
      if (!heads.length) return;
      table.classList.add('stackable');
      table.querySelectorAll('tbody tr').forEach((tr) => { let i = 0; [...tr.children].forEach((td) => { if (!td.hasAttribute('data-label')) td.setAttribute('data-label', heads[i] || ''); i += Number(td.colSpan) || 1; }); });
    });
  }
  // Kanban no celular: lista vertical por etapa; atalhos fixos com nome e quantidade rolam até a etapa.
  const listMode = () => window.matchMedia('(max-width: 600px)').matches;
  let jumpScrollBound = false, jumpLockUntil = 0;
  function markCurrentColumn() {
    if (Date.now() < jumpLockUntil) return; // logo após tocar num atalho, mantém o atalho tocado
    const bar = document.querySelector('.kanban-jump'), board = document.querySelector('.kanban'); if (!bar || !board) return;
    if (listMode() && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4) return; // fim da página: não reavalia
    const cols = [...board.querySelectorAll(':scope > .col')]; let i = 0;
    if (listMode()) { const line = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topbar-h')) || 56) + bar.offsetHeight + 8; cols.forEach((col, k) => { if (col.getBoundingClientRect().top <= line) i = k; }); }
    else i = Math.round(board.scrollLeft / Math.max(1, cols[0]?.offsetWidth || 1));
    bar.querySelectorAll('[data-col]').forEach((b) => b.setAttribute('aria-current', String(Number(b.dataset.col) === i)));
  }
  function kanbanJump(root) {
    const board = root.querySelector('.kanban'); if (!board) return;
    const cols = [...board.querySelectorAll(':scope > .col')]; if (!cols.length) return;
    let bar = board.previousElementSibling?.classList.contains('kanban-jump') ? board.previousElementSibling : null;
    const html = cols.map((col, i) => { const n = col.querySelector('.count')?.textContent || '0'; return `<button type="button" data-col="${i}" class="${n === '0' ? 'is-empty' : ''}">${esc(col.querySelector('.col-title')?.textContent || '')} <b>${esc(n)}</b></button>`; }).join('');
    if (!bar) { bar = document.createElement('nav'); bar.className = 'kanban-jump'; bar.setAttribute('aria-label', 'Ir para a etapa'); board.before(bar);
      bar.addEventListener('click', (event) => { const b = event.target.closest('[data-col]'); if (!b) return; const target = board.querySelectorAll(':scope > .col')[Number(b.dataset.col)]; if (!target) return;
        jumpLockUntil = Date.now() + 900; bar.querySelectorAll('[data-col]').forEach((x) => x.setAttribute('aria-current', String(x === b)));
        if (listMode()) target.scrollIntoView({ behavior: 'smooth', block: 'start' }); else board.scrollTo({ left: target.offsetLeft - board.offsetLeft, behavior: 'smooth' }); });
      board.addEventListener('scroll', markCurrentColumn, { passive: true });
    }
    if (!jumpScrollBound) { jumpScrollBound = true; window.addEventListener('scroll', () => requestAnimationFrame(markCurrentColumn), { passive: true }); }
    if (bar.dataset.html !== html) { bar.dataset.html = html; bar.innerHTML = html; markCurrentColumn(); }
  }
  let labelQueued = false;
  const mainEl = document.querySelector('main'); // só para a primeira passada
  // observa a página toda: o app.js troca o <main> ao mudar de tela
  new MutationObserver(() => { if (labelQueued) return; labelQueued = true; requestAnimationFrame(() => { labelQueued = false; const m = document.querySelector('main'); if (m) { labelTables(m); kanbanJump(m); } }); }).observe(document.querySelector('.layout') || document.body, { childList: true, subtree: true });
  labelTables(); if (mainEl) kanbanJump(mainEl);
  // trocar de tela volta ao topo (a página não fica no meio da tela anterior)
  let lastRoute = location.hash.split('?')[0];
  window.addEventListener('hashchange', () => { const r = location.hash.split('?')[0]; if (r !== lastRoute) { lastRoute = r; window.scrollTo(0, 0); } });
  ensureStoreSwitcher();
  renderAddon();
  ifoodPollTimer = setInterval(() => pollIfood(false), 30000);
  setTimeout(() => pollIfood(false), 2500);
  setInterval(() => pollFood99(false), 15000);
  setTimeout(() => pollFood99(false), 3500);
  setTimeout(() => processOutbox({ silent: true }), 4000);
  publicConfigReady.finally(() => { if (ADDON_ROUTES.has(route())) renderAddon(); });
})();
