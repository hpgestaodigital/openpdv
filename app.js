/* OpenPDV — MVP of the restaurant order loop.
 * Persistence: localStorage (single store, single browser). Money in integer cents.
 */
(function () {
  'use strict';

  // ---------- utilities ----------
  const KEY = 'openpdv.v1';
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = (cents) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const toCents = (v) => Math.round(parseFloat(String(v).replace(/\./g, '').replace(',', '.')) * 100) || 0;
  const centsToInput = (c) => (c / 100).toFixed(2).replace('.', ',');
  const now = () => new Date().toISOString();
  const today = () => new Date().toLocaleDateString('sv-SE'); // YYYY-MM-DD local
  const digits = (s) => String(s || '').replace(/\D/g, '');
  const minutesSince = (iso) => Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  function orderTiming(sale, status) {
    if (status.type === 'scheduled' && sale.scheduled_for) {
      const scheduledAt = new Date(sale.scheduled_for);
      if (!Number.isNaN(scheduledAt.getTime())) {
        const deltaMs = scheduledAt.getTime() - Date.now();
        const scheduledDay = scheduledAt.toLocaleDateString('sv-SE');
        const time = scheduledAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        const date = scheduledDay === today() ? '' : `${scheduledAt.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} `;
        if (deltaMs > 0) {
          const remaining = Math.max(1, Math.ceil(deltaMs / 60000));
          return { late: false, label: `Agendado ${date}${time} · em ${remaining} min` };
        }
        const overdue = Math.max(0, Math.floor(-deltaMs / 60000));
        return { late: overdue > 0, label: overdue > 0 ? `${overdue} min · atrasado` : `Agendado ${date}${time}` };
      }
    }
    const minutes = Math.max(0, minutesSince(sale.status_entered_at));
    const late = status.limit_minutes > 0 && !STATUS_TYPES[status.type].finished && minutes >= status.limit_minutes;
    return { late, label: `${minutes} min${late ? ' · atrasado' : ''}` };
  }
  const uid = (list, key) => (list.reduce((m, x) => Math.max(m, x[key] || 0), 0) + 1);
  // Decorative SVG icon from the sprite in index.html (hidden from assistive tech).
  const ic = (name) => `<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  const pageHead = (title, sub = '', right = '') => `<div class="page-head"><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ''}</div>${right}</div>`;
  const toneOf = (status) => 'tone-' + status.type;

  // System status types (R-001): kanban columns are store statuses mapped to these.
  const STATUS_TYPES = {
    scheduled: { label: 'Agendamento', cls: 't-scheduled', finished: false, needsCourier: false },
    production: { label: 'Produção', cls: 't-production', finished: false, needsCourier: false },
    waiting: { label: 'Aguardando entrega', cls: 't-waiting', finished: false, needsCourier: false },
    indelivery: { label: 'Em entrega', cls: 't-indelivery', finished: false, needsCourier: true },
    done: { label: 'Finalizado', cls: 't-done', finished: true, needsCourier: false },
    cancel: { label: 'Cancelado', cls: 't-cancel', finished: true, needsCourier: false },
  };
  const WEEK_DAYS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  const defaultOpeningHours = () => Object.fromEntries(WEEK_DAYS.map((_, day) => [day, { enabled: true, start: '00:00', end: '23:59' }]));
  const CHANNELS = { delivery: 'Delivery', balcao: 'Balcão', mesa: 'Mesa', ficha: 'Ficha', site: 'Catálogo online', ifood: 'iFood', food99: '99Food' };
  const CHANNEL_FLAG = { delivery: 'available_delivery', balcao: 'available_counter', mesa: 'available_table', ficha: 'available_counter' };

  // ---------- state ----------
  function seed() {
    const v = (id, name, price) => ({ id, name, price });
    return {
      store: { name: (window.OPENPDV_CONFIG?.brand?.name) || 'Minha Loja', open: true, delivery_minutes: 50, pickup_minutes: 20,
        opening_hours: defaultOpeningHours(),
        scheduling: { enabled: false, start: '09:00', end: '21:00', interval_minutes: 30, lead_minutes: 60, advance_days: 7, minimum: 0 } },
      settings: {
        DAILY_RESET_DELIVERY_NUMBER: 1, SHOW_VALUES_CASHIER_CLOSE: 1, REQUIRE_REASON_TO_CANCEL: 1,
        SOUND_ALERT: 1,
      },
      statuses: [
        { id: 1, name: 'Agendamento', order: 1, type: 'scheduled', limit_minutes: 30, sound: false },
        { id: 2, name: 'Em preparo', order: 2, type: 'production', limit_minutes: 30, sound: true },
        { id: 3, name: 'Aguardando entrega', order: 3, type: 'waiting', limit_minutes: 15, sound: true },
        { id: 4, name: 'Saiu para entrega', order: 4, type: 'indelivery', limit_minutes: 40, sound: true },
        { id: 5, name: 'Entregue', order: 5, type: 'done', limit_minutes: 0, sound: false },
        { id: 6, name: 'Cancelados', order: 6, type: 'cancel', limit_minutes: 0, sound: false },
      ],
      cancelReasons: ['Cliente desistiu', 'Endereço não atendido', 'Item em falta', 'Pedido duplicado'],
      categories: [
        { id: 1, name: 'Destaques', order: 1, enabled: true },
        { id: 2, name: 'Categoria A', order: 2, enabled: true },
        { id: 3, name: 'Kits', order: 3, enabled: true },
      ],
      choices: [
        { id: 1, name: 'Adicionais', min: 0, max: 3, options: [{ id: 1, name: 'Adicional 1', price: 300 }, { id: 2, name: 'Adicional 2', price: 500 }, { id: 3, name: 'Adicional 3', price: 800 }] },
        { id: 2, name: 'Escolha uma opção', min: 0, max: 1, options: [{ id: 1, name: 'Opção A', price: 0 }, { id: 2, name: 'Opção B', price: 0 }, { id: 3, name: 'Opção C', price: 0 }] },
      ],
      items: [
        { id: 1, name: 'Produto exemplo 1', category_id: 1, enabled: true, variations: [v(1, 'Único', 2490)], choice_ids: [1, 2], available_delivery: true, available_counter: true, available_table: true },
        { id: 2, name: 'Produto exemplo 2', category_id: 1, enabled: true, variations: [v(1, 'Pequeno', 1990), v(2, 'Grande', 3990)], choice_ids: [2], available_delivery: true, available_counter: true, available_table: true },
        { id: 3, name: 'Produto exemplo 3', category_id: 2, enabled: true, variations: [v(1, 'Único', 1590)], choice_ids: [1], available_delivery: true, available_counter: true, available_table: true },
        { id: 4, name: 'Produto exemplo 4', category_id: 2, enabled: true, variations: [v(1, 'Unidade', 650), v(2, 'Pacote com 6', 3490)], choice_ids: [], available_delivery: true, available_counter: true, available_table: true },
        { id: 5, name: 'Kit com 3 itens', category_id: 3, enabled: true, variations: [v(1, 'Único', 5990)], choice_ids: [2], available_delivery: true, available_counter: true, available_table: false },
        { id: 6, name: 'Produto indisponível', category_id: 2, enabled: false, variations: [v(1, 'Único', 990)], choice_ids: [], available_delivery: false, available_counter: true, available_table: true },
      ],
      districts: [
        { id: 1, name: 'Centro', fee: 500, courier_value: 400, enabled: true },
        { id: 2, name: 'Bairro Norte', fee: 800, courier_value: 600, enabled: true },
        { id: 3, name: 'Bairro Sul', fee: 1000, courier_value: 700, enabled: true },
      ],
      couriers: [{ id: 1, name: '[demo] Entregador 1', phone: '', enabled: true, delivery_value: (window.OPENPDV_CONFIG?.store?.courierDailyRate) || 0 }, { id: 2, name: '[demo] Entregador 2', phone: '', enabled: true, delivery_value: (window.OPENPDV_CONFIG?.store?.courierDailyRate) || 0 }],
      paymentTypes: [
        { id: 1, name: 'Dinheiro', allows_change: true, enabled: true },
        { id: 2, name: 'Pix', allows_change: false, enabled: true },
        { id: 3, name: 'Cartão de crédito', allows_change: false, enabled: true },
        { id: 4, name: 'Cartão de débito', allows_change: false, enabled: true },
        { id: 5, name: 'Fiado', allows_change: false, enabled: true, on_the_arm: true },
      ],
      customers: [
        { id: 1, name: '[demo] Cliente Exemplo', phones: ['11900000000'], address: 'Rua Exemplo', number: '100', complement: '', district_id: 1, cpf: '', notes: '', credit_limit: 10000, balance: 0 },
      ],
      sales: [],
      cashiers: [],
      counters: { day: today(), delivery_number: 0 },
    };
  }

  let db;
  function load() {
    try { db = JSON.parse(localStorage.getItem(KEY)) || seed(); } catch { db = seed(); }
    if (!db.store) db.store = seed().store;
    db.store.delivery_minutes ||= 50; db.store.pickup_minutes ||= 20;
    db.store.scheduling = Object.assign({ enabled: false, start: '09:00', end: '21:00', interval_minutes: 30, lead_minutes: 60, advance_days: 7, minimum: 0 }, db.store.scheduling || {});
    db.settings ||= {}; db.settings.THEME ||= 'normal';
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { toast('Não foi possível salvar no navegador', true); }
  }

  // ---------- domain ----------
  const statusById = (id) => db.statuses.find((s) => s.id === id) || db.statuses.find((s) => s.type === 'production') || db.statuses[0];
  const sortedStatuses = () => [...db.statuses].sort((a, b) => a.order - b.order);
  const itemById = (id) => db.items.find((i) => i.id === id);
  const choiceById = (id) => db.choices.find((c) => c.id === id);
  const customerById = (id) => db.customers.find((c) => c.id === id);
  const districtById = (id) => db.districts.find((d) => d.id === id);
  const paymentById = (id) => db.paymentTypes.find((p) => p.id === id);
  const openCashier = () => db.cashiers.find((c) => !c.closed_at);

  // R-002: line = (unit + options) × qty; total = items − discount + increase + delivery fee
  function lineTotal(line) {
    const opts = line.options.reduce((s, o) => s + o.price, 0);
    return (line.unit_price + opts) * line.quantity;
  }
  function computeTotals(order) {
    const items = order.items.reduce((s, l) => s + lineTotal(l), 0);
    const fee = order.channel === 'delivery' ? order.delivery_fee || 0 : 0;
    const total = Math.max(0, items - (order.discount || 0) + (order.increase || 0) + fee);
    const paid = order.payments.reduce((s, p) => s + p.amount, 0);
    const cashPaid = order.payments.filter((p) => paymentById(p.payment_type_id)?.allows_change).reduce((s, p) => s + p.amount, 0);
    const change = paid > total ? Math.min(paid - total, cashPaid) : 0;
    return { items, fee, total, paid, change, remaining: Math.max(0, total - paid) };
  }

  // R-004: delivery numbers restart every business day when the setting is on
  function nextSaleNumber() {
    if (db.settings.DAILY_RESET_DELIVERY_NUMBER && db.counters.day !== today()) db.counters = { day: today(), delivery_number: 0 };
    db.counters.delivery_number += 1;
    return db.counters.delivery_number;
  }

  // Motoboy da loja só é exigido quando a loja entrega (delivery próprio ou marketplace com entrega própria).
  const ownDelivery = (s) => s.channel === 'delivery' || (['ifood', 'food99'].includes(s.channel) && s.delivery_by === 'store');
  const DELIVERY_BY_LABEL = { partner: { ifood: 'Entrega iFood', food99: 'Entrega 99Food' }, store: 'Entrega própria', pickup: 'Retirada' };
  function deliveryChip(s) {
    if (!['ifood', 'food99'].includes(s.channel) || !s.delivery_by) return '';
    const label = s.delivery_by === 'partner' ? DELIVERY_BY_LABEL.partner[s.channel] : DELIVERY_BY_LABEL[s.delivery_by];
    return label ? `<span class="chip ${s.delivery_by === 'partner' ? 'partner' : 'info'}" title="${s.delivery_by === 'partner' ? 'Quem entrega é o entregador do aplicativo; não precisa de motoboy da loja' : ''}">${ic('bike')}${esc(label)}</span>` : '';
  }
  function changeStatus(sale, statusId, extra = {}) {
    const target = statusById(statusId);
    const previousStatusId = sale.status_id;
    const type = STATUS_TYPES[target.type];
    // R-003: a status whose type needs a courier requires one on delivery orders
    if (type.needsCourier && ownDelivery(sale) && !sale.courier_id && !extra.courier_id) {
      return pickCourier(sale, statusId);
    }
    if (target.type === 'cancel' && db.settings.REQUIRE_REASON_TO_CANCEL && !extra.cancel_reason) {
      return pickCancelReason(sale, statusId);
    }
    const last = sale.history[sale.history.length - 1];
    if (last && !last.duration_seconds) last.duration_seconds = Math.round((Date.now() - new Date(last.at).getTime()) / 1000);
    Object.assign(sale, extra);
    sale.status_id = statusId;
    sale.status_entered_at = now();
    sale.canceled = target.type === 'cancel';
    sale.history.push({ status_id: statusId, at: now() });
    if (target.sound && db.settings.SOUND_ALERT) beep();
    save();
    window.dispatchEvent(new CustomEvent('openpdv:status', { detail: { sale_id: sale.id, status_id: statusId, previous_status_id: previousStatusId } }));
    render();
  }

  // ---------- UI helpers ----------
  function toast(msg, error = false) {
    const t = $('#toast');
    t.innerHTML = (error ? ic('alert') : '') + esc(msg);
    t.className = 'toast' + (error ? ' error' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.add('hidden'), 2600);
  }
  let lastFocus = null;
  function openModal(html, onMount) {
    lastFocus = document.activeElement;
    $('#modalBox').innerHTML = `<button class="ghost icon modal-close" data-close aria-label="Fechar">${ic('x')}</button>` + html.replace('<h2>', '<h2 id="modalTitle">');
    $('#modal').classList.remove('hidden');
    $('#modalBox [data-close]').onclick = closeModal;
    onMount && onMount($('#modalBox'));
    const first = $('#modalBox input, #modalBox select, #modalBox textarea, #modalBox .modal-actions button');
    (first || $('#modalBox [data-close]')).focus();
  }
  function closeModal() {
    stopIncomingRing();
    $('#modal').classList.add('hidden'); $('#modalBox').classList.remove('wide'); $('#modalBox').innerHTML = '';
    if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  }
  // Keep keyboard focus inside the open dialog.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || $('#modal').classList.contains('hidden')) return;
    const f = $$('#modalBox button, #modalBox input, #modalBox select, #modalBox textarea').filter((el) => !el.disabled && el.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  });
  let audioCtx;
  function beep() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
      o.frequency.value = 880; g.gain.value = 0.08; o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + 0.25);
    } catch { /* audio not available */ }
  }
  let ringTimer = null;
  function phoneRingBurst() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const start = audioCtx.currentTime;
      [0, .34].forEach((offset) => {
        [440, 480].forEach((frequency) => {
          const oscillator = audioCtx.createOscillator(); const gain = audioCtx.createGain();
          oscillator.type = 'sine'; oscillator.frequency.value = frequency; gain.gain.value = .055;
          oscillator.connect(gain); gain.connect(audioCtx.destination);
          oscillator.start(start + offset); oscillator.stop(start + offset + .24);
        });
      });
    } catch { /* audio not available */ }
  }
  function stopIncomingRing() { clearInterval(ringTimer); ringTimer = null; document.body.classList.remove('incoming-ringing'); }
  function startIncomingRing() {
    stopIncomingRing(); document.body.classList.add('incoming-ringing'); phoneRingBurst();
    ringTimer = setInterval(phoneRingBurst, 1800);
  }
  // Fila de alertas: pedidos que chegam juntos (pico) aparecem TODOS na mesma janela; o toque só para quando a fila esvazia.
  const incomingQueue = [];
  function showIncomingOrder(sale) {
    if (!incomingQueue.includes(sale.id)) incomingQueue.push(sale.id);
    // O catálogo de demonstração usa o mesmo dialogo do PDV. Enquanto o cliente
    // estiver concluindo um Pix, mantenha o pedido na fila para nao substituir o
    // QR Code pela janela de "novo pedido".
    if (window.OpenPDVCheckoutActive) return;
    renderIncoming();
  }
  function renderIncoming() {
    for (let i = incomingQueue.length - 1; i >= 0; i--) { const s = db.sales.find((x) => x.id === incomingQueue[i]); if (!s || s.canceled) incomingQueue.splice(i, 1); }
    if (!incomingQueue.length) { stopIncomingRing(); closeModal(); return; }
    const sales = incomingQueue.map((id) => db.sales.find((x) => x.id === id));
    if (!ringTimer) startIncomingRing();
    const card = (sale) => {
      const customer = customerById(sale.customer_id);
      return `<div class="incoming-summary" data-incoming="${sale.id}"><b>#${sale.number} · ${esc(customer?.name || sale.customer_label || 'Cliente')}</b><span>${esc(CHANNELS[sale.channel] || sale.channel)} · ${sale.items.reduce((sum, line) => sum + line.quantity, 0)} item(ns) · ${brl(sale.totals.total)}</span>${sale.delivery_fee ? `<span>Taxa de entrega: ${brl(sale.delivery_fee)}</span>` : ''}${sale.notes ? `<p><b>Observações:</b> ${esc(sale.notes)}</p>` : ''}
        <div class="modal-actions"><button class="primary" data-incoming-open="${sale.id}">Confirmar e abrir</button></div></div>`;
    };
    const many = sales.length > 1;
    openModal(`<div class="incoming-order"><span class="incoming-phone">${ic('alert')}</span><div><span class="eyebrow">${many ? `${sales.length} novos pedidos aguardando` : 'Novo pedido recebido'}</span><h2>${many ? 'Confirme cada pedido' : `Pedido #${sales[0].number}`}</h2></div></div>
      <div class="incoming-list" style="display:grid;gap:12px;max-height:55vh;overflow:auto">${sales.map(card).join('')}</div>
      ${many ? '<div class="modal-actions"><button id="incomingAll">Confirmar todos e ver a fila</button></div>' : ''}`, (box) => {
      const done = (id) => { const i = incomingQueue.indexOf(id); if (i >= 0) incomingQueue.splice(i, 1); };
      box.querySelectorAll('[data-incoming-open]').forEach((btn) => { btn.onclick = () => { const id = Number(btn.dataset.incomingOpen); done(id); const sale = db.sales.find((x) => x.id === id); if (incomingQueue.length) return renderIncoming(); stopIncomingRing(); closeModal(); if (sale) showSale(sale); }; });
      const all = $('#incomingAll', box); if (all) all.onclick = () => { incomingQueue.length = 0; stopIncomingRing(); closeModal(); location.hash = '#/pedidos'; render(); };
    });
  }
  const options = (list, sel, label = 'name', val = 'id') => list.map((x) => `<option value="${x[val]}" ${String(x[val]) === String(sel) ? 'selected' : ''}>${esc(x[label])}</option>`).join('');

  function pickCourier(sale, statusId) {
    const list = db.couriers.filter((c) => c.enabled);
    openModal(`<h2>Quem vai entregar o pedido #${sale.number}?</h2>
      <label class="field">Entregador<select id="courier">${options(list)}</select></label>
      <div class="modal-actions"><button id="cancel">Voltar</button><button class="primary" id="ok">${ic('bike')}Saiu para entrega</button></div>`, (box) => {
      $('#cancel', box).onclick = closeModal;
      $('#ok', box).onclick = () => {
        const courier_id = Number($('#courier', box).value);
        const district = districtById(sale.district_id);
        closeModal();
        changeStatus(sale, statusId, { courier_id, courier_value: district ? district.courier_value : 0 });
      };
    });
  }
  function pickCancelReason(sale, statusId) {
    openModal(`<h2>Cancelar pedido #${sale.number}</h2>
      <label class="field">Motivo<select id="reason">${db.cancelReasons.map((r) => `<option>${esc(r)}</option>`).join('')}</select></label>
      <div class="modal-actions"><button id="cancel">Voltar</button><button class="danger" id="ok">Cancelar pedido</button></div>`, (box) => {
      $('#cancel', box).onclick = closeModal;
      $('#ok', box).onclick = () => { const r = $('#reason', box).value; closeModal(); changeStatus(sale, statusId, { cancel_reason: r }); };
    });
  }

  // ---------- views ----------
  const views = {};

  // Kanban (R-001, R-005)
  views.pedidos = function () {
    const day = today();
    // Um pedido iniciado antes da meia-noite não pode desaparecer no instante
    // em que é concluído/cancelado no dia seguinte. Mantemos na visão do dia
    // tudo que foi criado hoje, continua aberto ou recebeu andamento hoje.
    const visible = db.sales.filter((s) => {
      const finished = STATUS_TYPES[statusById(s.status_id).type].finished;
      const statusDay = s.status_entered_at ? new Date(s.status_entered_at).toLocaleDateString('sv-SE') : '';
      return s.business_day === day || !finished || statusDay === day;
    });
    const active = visible.filter((s) => !STATUS_TYPES[statusById(s.status_id).type].finished);
    const late = active.filter((s) => orderTiming(s, statusById(s.status_id)).late).length;
    const cols = sortedStatuses().map((st) => {
      const orders = visible.filter((s) => s.status_id === st.id).sort((a, b) => a.created_at.localeCompare(b.created_at));
      const cards = orders.map((s) => orderCard(s, st)).join('') || `<div class="empty">Nenhum pedido<span class="muted">Arraste um card para cá</span></div>`;
      return `<section class="col ${toneOf(st)}" data-status="${st.id}" aria-label="${esc(st.name)}, ${orders.length} pedido(s)">
        <div class="col-head"><span class="col-title">${esc(st.name)}</span><span class="count" aria-hidden="true">${orders.length}</span></div>
        <div class="col-body">${cards}</div></section>`;
    }).join('');
    const sub = `${active.length} em andamento` + (late ? ` · <strong style="color:var(--danger)">${late} atrasado(s)</strong>` : '') + ` · Entrega ~${db.store.delivery_minutes} min · Retirada ~${db.store.pickup_minutes} min`;
    return pageHead('Pedidos de hoje', sub, `<form id="quickSearch" class="toolbar">
        <label class="input-icon">${ic('search')}<input id="qPhone" aria-label="Telefone ou nome do cliente" placeholder="Telefone ou nome do cliente" style="min-width:280px"></label>
        <button class="primary">${ic('plus')}Novo pedido</button></form>`) +
      `<div class="kanban" id="kanban">${cols}</div>`;
  };
  function orderCard(s, st) {
    const cust = customerById(s.customer_id);
    const timing = orderTiming(s, st);
    const late = timing.late;
    const idx = sortedStatuses().findIndex((x) => x.id === st.id);
    const next = sortedStatuses()[idx + 1];
    const cancelSt = db.statuses.find((x) => x.type === 'cancel');
    const finished = STATUS_TYPES[st.type].finished;
    const courier = s.courier_id ? db.couriers.find((c) => c.id === s.courier_id) : null;
    const qty = s.items.reduce((a, l) => a + l.quantity, 0);
    const paymentSummary = s.totals?.paid > 0 && s.totals?.remaining > 0 ? `Sinal ${brl(s.totals.paid)} · falta ${brl(s.totals.remaining)}` : s.payments?.length ? s.payments.map((payment) => paymentById(payment.payment_type_id)?.name || 'Pagamento').join(' + ') : 'Pagamento pendente';
    const preview = s.items.slice(0, 3).map((l) => `${l.quantity}× ${l.name}`).join(' · ') + (s.items.length > 3 ? ` · +${s.items.length - 3}` : '');
    return `<article class="order ${toneOf(st)} ${late ? 'late' : ''}" draggable="true" data-sale="${s.id}" aria-label="Pedido ${s.number}, ${esc(cust ? cust.name : 'sem cliente')}">
      <header class="order-head"><div class="order-id"><span class="order-num">#${s.number}</span>${s.origin === 'site' ? '<span class="origin" title="Pedido feito pelo catálogo online">Site</span>' : ''}${s.external_order_id && s.origin !== 'site' ? `<span class="external-id">${esc(s.external_order_id)}</span>` : ''}</div><span class="money order-total">${brl(s.totals.total)}</span></header>
      <h3 class="order-cust">${esc(cust ? cust.name : s.customer_label || 'Sem cliente')}</h3>
      ${preview ? `<p class="order-items">${esc(preview)}</p>` : ''}
      ${s.address ? `<p class="order-address">${ic('pin')}<span>${esc(s.address)}</span></p>` : ''}
      ${s.notes ? `<p class="order-notes"><b>Obs:</b> ${esc(s.notes)}</p>` : ''}
      <div class="order-meta">
        <span class="chip">${CHANNELS[s.channel]}</span>${deliveryChip(s)}
        <span class="chip ${late ? 'late' : ''}">${ic(late ? 'alert' : 'clock')}${esc(timing.label)}</span>
        <span class="chip">${ic('wallet')}${esc(paymentSummary)}</span>
        ${s.delivery_fee ? `<span class="chip">Entrega ${brl(s.delivery_fee)}</span>` : ''}${s.service_fee ? `<span class="chip">Serviço ${brl(s.service_fee)}</span>` : ''}
        ${courier ? `<span class="chip info">${ic('bike')}${esc(courier.name)}</span>` : ''}
        ${s.cancel_reason ? `<span class="chip">${esc(s.cancel_reason)}</span>` : ''}
      </div>
      <div class="order-actions">
        ${!finished && next ? `<button class="ok advance" data-act="next" data-sale="${s.id}" data-to="${next.id}">${esc(next.name)}${ic('arrow')}</button>` : ''}
        <div class="order-sec">
          <button class="small ghost" data-act="view" data-sale="${s.id}" aria-label="Ver pedido ${s.number}">${ic('eye')}Ver</button>
          ${!finished ? `<button class="small ghost" data-act="edit" data-sale="${s.id}">Alterar</button>` : '<span></span>'}
          ${!finished && cancelSt ? `<button class="small ghost danger icon" data-act="cancel" data-sale="${s.id}" data-to="${cancelSt.id}" aria-label="Cancelar pedido ${s.number}" title="Cancelar pedido">${ic('x')}</button>` : '<span></span>'}
        </div>
      </div></article>`;
  }
  function mountKanban(root) {
    $('#quickSearch', root).onsubmit = (e) => {
      e.preventDefault();
      if (!draft || !draftHasContent()) draft = newDraft();
      const lookup = $('#qPhone', root).value.trim(); if (lookup) draft.lookup = lookup;
      persistDraft(); location.hash = '#/novo';
    };
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const sale = db.sales.find((s) => s.id === Number(b.dataset.sale));
      if (b.dataset.act === 'view') return showSale(sale);
      if (b.dataset.act === 'edit') return beginEditSale(sale);
      changeStatus(sale, Number(b.dataset.to));
    });
    $$('.order', root).forEach((el) => {
      el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/plain', el.dataset.sale); el.classList.add('dragging'); });
      el.addEventListener('dragend', () => el.classList.remove('dragging'));
    });
    $$('.col', root).forEach((col) => {
      col.addEventListener('dragover', (e) => { e.preventDefault(); col.classList.add('drag-over'); });
      col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
      col.addEventListener('drop', (e) => {
        e.preventDefault(); col.classList.remove('drag-over');
        const sale = db.sales.find((s) => s.id === Number(e.dataTransfer.getData('text/plain')));
        if (sale && sale.status_id !== Number(col.dataset.status)) changeStatus(sale, Number(col.dataset.status));
      });
    });
  }
  function showSale(s) {
    const cust = customerById(s.customer_id);
    const lines = s.items.map((l) => `<div class="cart-line"><span>${l.quantity}× ${esc(l.name)}${l.variation !== 'Único' ? ' (' + esc(l.variation) + ')' : ''}${l.options.length ? '<br><span class="muted">' + l.options.map((o) => esc(o.name) + (o.price ? ' +' + brl(o.price) : '')).join(', ') + '</span>' : ''}${l.notes ? '<br><span class="muted">Obs: ' + esc(l.notes) + '</span>' : ''}</span><span class="money">${brl(lineTotal(l))}</span></div>`).join('');
    const hist = s.history.map((h) => `<div class="muted">${new Date(h.at).toLocaleTimeString('pt-BR')} — ${esc(statusById(h.status_id)?.name)}${h.duration_seconds ? ' (' + Math.round(h.duration_seconds / 60) + ' min)' : ''}</div>`).join('');
    openModal(`<h2>Pedido #${s.number} · ${CHANNELS[s.channel]}</h2>
      <p>${esc(cust ? cust.name : 'Sem cliente')}${s.address ? '<br>' + esc(s.address) : ''}</p>${lines}
      <div class="totals" style="margin-top:8px">${totalsHtml(s.totals, s)}</div>
      <h2>Pagamentos</h2>${s.payments.map((p) => `<div class="cart-line"><span>${esc(paymentById(p.payment_type_id)?.name)}${p.status === 'paid' ? ' · confirmado' : ''}</span><span class="money">${brl(p.amount)}</span></div>`).join('') || '<p class="muted">Nenhum</p>'}${s.totals?.remaining > 0 && s.totals?.paid > 0 ? `<div class="notice"><b>Saldo a cobrar</b><p class="money">${brl(s.totals.remaining)}</p></div>` : ''}
      <h2>Histórico</h2>${hist}
      ${s.notes ? `<div class="notice"><b>Observações do pedido</b><p>${esc(s.notes)}</p></div>` : ''}
      <div class="modal-actions"><button id="editSale">Alterar pedido</button><button id="reprintSale">Reimprimir</button><button id="close">Fechar</button></div>`, (box) => {
        $('#close', box).onclick = closeModal;
        $('#editSale', box).onclick = () => { closeModal(); beginEditSale(s); };
        $('#reprintSale', box).onclick = () => window.dispatchEvent(new CustomEvent('openpdv:print-order', { detail: { sale_id: s.id, manual: true } }));
      });
  }
  function totalsHtml(t, o) {
    return `<div><span>Itens</span><span class="money">${brl(t.items)}</span></div>
      ${o.discount ? `<div><span>Desconto</span><span class="money">− ${brl(o.discount)}</span></div>` : ''}
      ${o.increase ? `<div><span>${o.service_fee ? 'Taxa de serviço' : 'Acréscimo'}</span><span class="money">${brl(o.increase)}</span></div>` : ''}
      ${t.fee ? `<div><span>Taxa de entrega</span><span class="money">${brl(t.fee)}</span></div>` : ''}
      <div class="grand"><span>Total</span><span class="money">${brl(t.total)}</span></div>
      ${t.paid ? `<div><span>Pago</span><span class="money">${brl(t.paid)}</span></div>` : ''}
      ${t.change ? `<div><span>Troco</span><span class="money">${brl(t.change)}</span></div>` : ''}
      ${t.remaining ? `<div><span>Falta pagar</span><span class="money">${brl(t.remaining)}</span></div>` : ''}`;
  }

  // New order (R-002, R-004, R-009, R-010)
  let draft = null;
  let editingSaleId = null;
  const DRAFT_PREFIX = 'openpdv.draft.v1:';
  const draftStorageKey = () => DRAFT_PREFIX + (localStorage.getItem('openpdv.cloud.store') || 'local');
  function newDraft() {
    return { channel: 'delivery', customer_id: null, lookup: '', district_id: null, address: '', delivery_fee: 0, items: [], discount: 0, increase: 0, payments: [], notes: '', category_id: null, scheduled_for: '' };
  }
  function draftHasContent(value = draft) {
    return !!(value && (value.customer_id || value.lookup?.trim() || value.address?.trim() || value.items?.length || value.payments?.length || value.notes?.trim() || value.discount || value.increase || value.scheduled_for));
  }
  function persistDraft() {
    try {
      if (!draftHasContent() && !editingSaleId) return localStorage.removeItem(draftStorageKey());
      localStorage.setItem(draftStorageKey(), JSON.stringify({ version: 1, saved_at: now(), editing_sale_id: editingSaleId, draft }));
    } catch { toast('Não foi possível salvar o rascunho neste navegador', true); }
  }
  function clearSavedDraft() { try { localStorage.removeItem(draftStorageKey()); } catch { /* navegador sem armazenamento */ } }
  function restoreDraft() {
    try {
      const saved = JSON.parse(localStorage.getItem(draftStorageKey()) || 'null');
      if (!saved?.draft || saved.version !== 1) return;
      draft = Object.assign(newDraft(), saved.draft, { items: Array.isArray(saved.draft.items) ? saved.draft.items : [], payments: Array.isArray(saved.draft.payments) ? saved.draft.payments : [] });
      editingSaleId = saved.editing_sale_id && db.sales.some((sale) => sale.id === saved.editing_sale_id) ? saved.editing_sale_id : null;
    } catch { clearSavedDraft(); }
  }
  views.novo = function () {
    if (!draft) draft = newDraft();
    if (!db.store.open) return pageHead('Novo pedido') + `<div class="empty">${ic('store')}<b>A loja está fechada</b><span>Ative “Loja aberta” no topo da tela para lançar pedidos.</span></div>`;
    const cust = customerById(draft.customer_id);
    const flag = CHANNEL_FLAG[draft.channel];
    const cats = db.categories.filter((c) => c.enabled).sort((a, b) => a.order - b.order);
    const catId = draft.category_id || (cats[0] && cats[0].id);
    const prods = db.items.filter((i) => i.enabled && i[flag] && i.category_id === catId);
    const totals = computeTotals(draft);
    const rm = (attr, i, what) => `<button class="ghost icon" ${attr}="${i}" aria-label="Remover ${esc(what)}">${ic('x')}</button>`;
    return pageHead(editingSaleId ? `Alterar pedido #${db.sales.find((sale) => sale.id === editingSaleId)?.number}` : 'Novo pedido', 'Rascunho salvo automaticamente. Você pode navegar pelo PDV e continuar depois.',
      `<div class="row"><span class="chip ok">Rascunho automático</span><div class="seg" role="group" aria-label="Canal de venda">${Object.entries(CHANNELS).filter(([k]) => k !== 'mesa').map(([k, v]) => `<button data-channel="${k}" class="${draft.channel === k ? 'active' : ''}" aria-pressed="${draft.channel === k}">${v}</button>`).join('')}</div></div>`) + `
    <div class="order-grid">
      <div class="stack">
        <section class="card" aria-labelledby="h-cust">
          <h2 id="h-cust" class="section-title">Cliente${draft.channel === 'delivery' ? ' e entrega' : ''}</h2>
          ${cust ? `<div class="cust-box"><div><b>${esc(cust.name)}</b><div class="muted" style="font-size:var(--text-sm)">${esc(cust.phones.join(', '))}</div></div><button class="small" id="clearCust">Trocar cliente</button></div>` : `
          <form id="lookup" class="row"><label class="input-icon grow">${ic('search')}<input id="lookupInput" aria-label="Telefone ou nome do cliente" value="${esc(draft.lookup)}" placeholder="Telefone ou nome do cliente"></label><button>Buscar</button><button type="button" id="newCust">${ic('plus')}Novo cliente</button></form>
          <div id="lookupResults" style="margin-top:var(--s-2)">${lookupResults()}</div>`}
          ${draft.channel === 'delivery' ? `<div class="row" style="margin-top:var(--s-3)">
            <label class="field grow">Endereço de entrega<input id="address" value="${esc(draft.address)}" autocomplete="street-address"></label>
            <label class="field">Área de entrega<select id="district"><option value="">Selecione</option>${db.districts.filter((d) => d.enabled).map((d) => `<option value="${d.id}" ${d.id === draft.district_id ? 'selected' : ''}>${esc(d.name)} · ${brl(d.fee)}</option>`).join('')}</select></label>
            <label class="field">Agendar para (opcional)<input type="datetime-local" id="scheduled" value="${esc(draft.scheduled_for)}"></label></div>` : ''}
        </section>
        <section class="card" aria-labelledby="h-prod">
          <h2 id="h-prod" class="section-title">Produtos</h2>
          <div class="tabs" role="group" aria-label="Categorias">${cats.map((c) => `<button data-cat="${c.id}" class="${c.id === catId ? 'active' : ''}" aria-pressed="${c.id === catId}">${esc(c.name)}</button>`).join('')}</div>
          <div class="product-grid">${prods.map((p) => `<button class="product" data-add="${p.id}">${p.img ? `<img class="product-img" src="${esc(p.img)}" alt="" loading="lazy">` : ''}<b>${esc(p.name)}</b><span class="price">${p.variations.length > 1 ? 'a partir de ' : ''}${brl(Math.min(...p.variations.map((v) => v.price)))}</span></button>`).join('') || '<div class="empty">Nenhum produto desta categoria está disponível neste canal.</div>'}</div>
        </section>
      </div>
      <aside class="card cart" aria-labelledby="h-cart">
        <h2 id="h-cart" class="section-title">Pedido ${draft.items.length ? `<span class="chip">${draft.items.length}</span>` : ''}</h2>
        ${draft.items.map((l, i) => `<div class="cart-line"><span><b>${l.quantity}×</b> ${esc(l.name)}${l.variation !== 'Único' ? ' · ' + esc(l.variation) : ''}${l.options.length ? '<span class="sub">' + l.options.map((o) => esc(o.name)).join(', ') + '</span>' : ''}${l.notes ? '<span class="sub">Obs: ' + esc(l.notes) + '</span>' : ''}</span><span class="row" style="gap:4px;flex-wrap:nowrap;align-items:center"><span class="money">${brl(lineTotal(l))}</span>${rm('data-remove', i, l.name)}</span></div>`).join('') || '<div class="empty">Nenhum produto ainda<span>Toque em um produto para adicionar</span></div>'}
        <div class="row" style="margin-top:var(--s-3);flex-wrap:nowrap">
          <label class="field" style="flex:1">Desconto (R$)<input id="discount" inputmode="decimal" placeholder="0,00" value="${draft.discount ? centsToInput(draft.discount) : ''}"></label>
          <label class="field" style="flex:1">Acréscimo (R$)<input id="increase" inputmode="decimal" placeholder="0,00" value="${draft.increase ? centsToInput(draft.increase) : ''}"></label>
        </div>
        <div class="totals" style="margin-top:var(--s-3)">${totalsHtml(totals, draft)}</div>
        <h2>Pagamento</h2>
        ${draft.payments.map((p, i) => `<div class="cart-line"><span>${esc(paymentById(p.payment_type_id).name)}</span><span class="row" style="gap:4px;flex-wrap:nowrap;align-items:center"><span class="money">${brl(p.amount)}</span>${rm('data-rmpay', i, 'pagamento')}</span></div>`).join('')}
        <form id="payForm" class="row" style="flex-wrap:nowrap"><select id="payType" aria-label="Forma de pagamento" style="flex:1">${options(db.paymentTypes.filter((p) => p.enabled))}</select><input id="payAmount" aria-label="Valor" inputmode="decimal" placeholder="${centsToInput(totals.remaining)}" style="width:96px"><button aria-label="Adicionar pagamento">${ic('plus')}</button></form>
        <label class="field" style="margin-top:var(--s-3)">Observações do pedido<textarea id="notes" rows="2">${esc(draft.notes)}</textarea></label>
        <div class="stack" style="margin-top:var(--s-4);gap:var(--s-2)"><button class="primary block" id="finish" ${draft.items.length ? '' : 'disabled'}>${editingSaleId ? 'Salvar alterações' : 'Lançar pedido'} · <span class="money">${brl(totals.total)}</span></button><button id="saveDraftExit">Salvar rascunho e voltar aos pedidos</button><button class="ghost" id="discard">${editingSaleId ? 'Cancelar alteração' : 'Descartar rascunho'}</button></div>
      </aside>
    </div>`;
  };
  function lookupResults() {
    const q = draft.lookup.trim().toLowerCase();
    if (!q) return '<span class="muted">Busque um cliente ou siga sem cliente (balcão).</span>';
    const d = digits(q);
    const found = db.customers.filter((c) => (d && c.phones.some((p) => p.includes(d))) || c.name.toLowerCase().includes(q)).slice(0, 8);
    if (!found.length) return `<span class="muted">Nenhum cliente encontrado.</span>`;
    return found.map((c) => `<div class="cart-line"><span><b>${esc(c.name)}</b> · ${esc(c.phones.join(', '))}<br><span class="muted">${esc(c.address)} ${esc(c.number)}</span></span><button class="small primary" data-pick="${c.id}">Selecionar</button></div>`).join('');
  }
  function selectCustomer(c) {
    draft.customer_id = c.id;
    draft.address = [c.address, c.number, c.complement].filter(Boolean).join(', ');
    if (c.district_id) { draft.district_id = c.district_id; draft.delivery_fee = districtById(c.district_id)?.fee || 0; }
  }
  function mountNovo(root) {
    const rerender = () => { persistDraft(); render(); };
    const readInputs = () => {
      if ($('#discount', root)) draft.discount = toCents($('#discount', root).value);
      if ($('#increase', root)) draft.increase = toCents($('#increase', root).value);
      if ($('#notes', root)) draft.notes = $('#notes', root).value;
      if ($('#address', root)) draft.address = $('#address', root).value;
      if ($('#scheduled', root)) draft.scheduled_for = $('#scheduled', root).value;
      if ($('#lookupInput', root) && !draft.customer_id) draft.lookup = $('#lookupInput', root).value;
    };
    root.addEventListener('click', (e) => {
      const t = e.target.closest('button'); if (!t) return;
      readInputs();
      if (t.dataset.channel) { draft.channel = t.dataset.channel; draft.items = draft.items.filter((l) => itemById(l.item_id)[CHANNEL_FLAG[draft.channel]]); return rerender(); }
      if (t.dataset.cat) { draft.category_id = Number(t.dataset.cat); return rerender(); }
      if (t.dataset.pick) { selectCustomer(customerById(Number(t.dataset.pick))); return rerender(); }
      if (t.dataset.add) return addItemModal(itemById(Number(t.dataset.add)));
      if (t.dataset.remove) { draft.items.splice(Number(t.dataset.remove), 1); return rerender(); }
      if (t.dataset.rmpay) { draft.payments.splice(Number(t.dataset.rmpay), 1); return rerender(); }
      if (t.id === 'clearCust') { draft.customer_id = null; return rerender(); }
      if (t.id === 'newCust') return customerModal(null, (c) => { selectCustomer(c); rerender(); });
      if (t.id === 'saveDraftExit') { persistDraft(); location.hash = '#/pedidos'; return toast('Rascunho salvo'); }
      if (t.id === 'discard') { draft = newDraft(); editingSaleId = null; clearSavedDraft(); if (route() === 'novo') location.hash = '#/pedidos'; return render(); }
      if (t.id === 'finish') return finishOrder();
    });
    const lf = $('#lookup', root);
    if (lf) lf.onsubmit = (e) => { e.preventDefault(); readInputs(); draft.lookup = $('#lookupInput', root).value; draft.customer_id = null; rerender(); };
    const dist = $('#district', root);
    if (dist) dist.onchange = () => { readInputs(); draft.district_id = Number(dist.value) || null; draft.delivery_fee = districtById(draft.district_id)?.fee || 0; rerender(); };
    ['#discount', '#increase'].forEach((s) => { const el = $(s, root); el && (el.onchange = () => { readInputs(); rerender(); }); });
    root.addEventListener('input', () => { readInputs(); persistDraft(); });
    $('#payForm', root).onsubmit = (e) => {
      e.preventDefault(); readInputs();
      const totals = computeTotals(draft);
      const amount = $('#payAmount', root).value ? toCents($('#payAmount', root).value) : totals.remaining;
      const pt = paymentById(Number($('#payType', root).value));
      if (amount <= 0) return toast('Informe um valor', true);
      if (!pt.allows_change && amount > totals.remaining) return toast(`${pt.name} não aceita valor acima do restante`, true);
      if (pt.on_the_arm) {
        const c = customerById(draft.customer_id);
        if (!c) return toast('Fiado exige um cliente', true);
        if (c.balance + amount > c.credit_limit) return toast('Limite de fiado excedido', true);
      }
      draft.payments.push({ payment_type_id: pt.id, amount });
      rerender();
    };
    const lk = $('#lookupInput', root); if (lk && !draft.customer_id) lk.focus();
  }

  function beginEditSale(sale) {
    editingSaleId = sale.id;
    draft = {
      channel: sale.channel, customer_id: sale.customer_id, lookup: '', district_id: sale.district_id, address: sale.address || '', delivery_fee: sale.delivery_fee || 0,
      items: JSON.parse(JSON.stringify(sale.items || [])), discount: sale.discount || 0, increase: sale.increase || 0,
      payments: JSON.parse(JSON.stringify(sale.payments || [])), notes: sale.notes || '', category_id: null,
      scheduled_for: sale.scheduled_for ? String(sale.scheduled_for).slice(0, 16) : '',
    };
    persistDraft();
    location.hash = '#/novo'; render();
  }

  // R-010: complement groups with min/max validation
  function addItemModal(item) {
    const groups = item.choice_ids.map(choiceById).filter(Boolean);
    openModal(`<h2>${esc(item.name)}</h2>
      <label class="field">Opção<select id="variation">${item.variations.map((v) => `<option value="${v.id}">${esc(v.name)} — ${brl(v.price)}</option>`).join('')}</select></label>
      ${groups.map((g) => `<fieldset class="choice-group" data-group="${g.id}"><legend>${esc(g.name)} <span class="chip ${g.min ? 'warn' : ''}">${g.min ? 'Obrigatório · ' : ''}${g.min ? g.min + ' a ' : 'até '}${g.max}</span></legend>
        ${g.options.map((o) => `<label class="check"><input type="checkbox" value="${o.id}"> <span style="flex:1">${esc(o.name)}</span> ${o.price ? '<span class="money muted">+' + brl(o.price) + '</span>' : ''}</label>`).join('')}
        <div class="field-error" hidden></div></fieldset>`).join('')}
      <div class="row"><label class="field">Quantidade<input type="number" id="qty" min="1" value="1" style="width:96px"></label><label class="field grow">Observação<input id="lineNotes" placeholder="Ex.: detalhes do item"></label></div>
      <div class="modal-actions"><button id="cancel">Cancelar</button><button class="primary" id="ok">${ic('plus')}Adicionar ao pedido</button></div>`, (box) => {
      $('#cancel', box).onclick = closeModal;
      $$('.choice-group', box).forEach((gEl) => gEl.addEventListener('change', () => {
        const g = choiceById(Number(gEl.dataset.group));
        const checked = $$('input:checked', gEl);
        if (checked.length > g.max) { checked[checked.length - 1].checked = false; toast(`Máximo de ${g.max} em ${g.name}`, true); }
      }));
      $('#ok', box).onclick = () => {
        const opts = [];
        for (const gEl of $$('.choice-group', box)) {
          const g = choiceById(Number(gEl.dataset.group));
          const checked = $$('input:checked', gEl).map((i) => g.options.find((o) => o.id === Number(i.value)));
          const bad = checked.length < g.min || checked.length > g.max;
          gEl.classList.toggle('invalid', bad);
          const err = $('.field-error', gEl); err.hidden = !bad; err.textContent = bad ? `Escolha de ${g.min} a ${g.max} opções.` : '';
          if (bad) { $('input', gEl).focus(); return toast(`Escolha de ${g.min} a ${g.max} em ${g.name}`, true); }
          checked.forEach((o) => opts.push({ group: g.name, name: o.name, price: o.price }));
        }
        const v = item.variations.find((x) => x.id === Number($('#variation', box).value));
        const qty = Math.max(1, parseInt($('#qty', box).value, 10) || 1);
        draft.items.push({ item_id: item.id, name: item.name, variation: v.name, unit_price: v.price, quantity: qty, options: opts, notes: $('#lineNotes', box).value });
        persistDraft(); closeModal(); render();
      };
    });
  }

  function finishOrder() {
    const totals = computeTotals(draft);
    if (draft.channel === 'delivery') {
      if (!draft.customer_id) return toast('Delivery exige um cliente', true);
      if (!draft.district_id) return toast('Selecione a área de entrega', true);
      if (!draft.address.trim()) return toast('Informe o endereço', true);
    }
    const scheduled = draft.scheduled_for && new Date(draft.scheduled_for) > new Date();
    const first = sortedStatuses().find((s) => s.type === (scheduled ? 'scheduled' : 'production'));
    const existing = editingSaleId ? db.sales.find((item) => item.id === editingSaleId) : null;
    const sale = {
      id: uid(db.sales, 'id'), number: nextSaleNumber(), business_day: today(), created_at: now(),
      channel: draft.channel, customer_id: draft.customer_id, address: draft.channel === 'delivery' ? draft.address : '',
      district_id: draft.channel === 'delivery' ? draft.district_id : null, delivery_fee: totals.fee,
      items: draft.items, discount: draft.discount, increase: draft.increase, payments: draft.payments,
      notes: draft.notes, scheduled_for: scheduled ? draft.scheduled_for : null, totals,
      status_id: first.id, status_entered_at: now(), history: [{ status_id: first.id, at: now() }], canceled: false,
      cashier_id: openCashier()?.id || null,
    };
    if (existing) Object.assign(sale, { id: existing.id, number: existing.number, business_day: existing.business_day, created_at: existing.created_at, status_id: existing.status_id, status_entered_at: existing.status_entered_at, history: existing.history, canceled: existing.canceled, cashier_id: existing.cashier_id, origin: existing.origin, external_order_id: existing.external_order_id });
    if (existing) {
      const oldCustomer = customerById(existing.customer_id);
      const oldFiado = existing.payments.filter((p) => paymentById(p.payment_type_id)?.on_the_arm).reduce((sum, payment) => sum + payment.amount, 0);
      if (oldCustomer) oldCustomer.balance = Math.max(0, oldCustomer.balance - oldFiado);
      Object.assign(existing, sale);
    } else db.sales.push(sale);
    const c = customerById(sale.customer_id);
    if (c) {
      const fiado = sale.payments.filter((p) => paymentById(p.payment_type_id)?.on_the_arm).reduce((s, p) => s + p.amount, 0);
      c.balance += fiado;
    }
    if (!existing && first.sound && db.settings.SOUND_ALERT) startIncomingRing();
    draft = newDraft();
    editingSaleId = null;
    clearSavedDraft();
    save();
    window.dispatchEvent(new CustomEvent(existing ? 'openpdv:order-updated' : 'openpdv:incoming', { detail: { sale_id: sale.id, origin: existing ? 'edit' : 'pdv' } }));
    toast(existing ? `Pedido #${sale.number} atualizado` : `Pedido #${sale.number} lançado`);
    location.hash = '#/pedidos';
  }

  // Search
  views.busca = function () {
    const q = (views.busca.q || '').toLowerCase();
    const list = [...db.sales].reverse().filter((s) => !q || String(s.number) === q || (customerById(s.customer_id)?.name || '').toLowerCase().includes(q));
    return pageHead('Busca de pedidos', `${list.length} pedido(s)`, `<form id="searchForm" class="toolbar"><label class="input-icon">${ic('search')}<input id="q" aria-label="Número ou cliente" value="${esc(views.busca.q || '')}" placeholder="Número ou cliente"></label><button>Buscar</button></form>`) + `
      <div class="table-wrap"><table><thead><tr><th>Nº</th><th>Data</th><th>Canal</th><th>Cliente</th><th>Status</th><th class="right">Total</th><th></th></tr></thead><tbody>
      ${list.map((s) => `<tr><td>${s.number}</td><td>${new Date(s.created_at).toLocaleString('pt-BR')}</td><td>${CHANNELS[s.channel]}</td><td>${esc(customerById(s.customer_id)?.name || '—')}</td><td>${esc(statusById(s.status_id)?.name)}</td><td class="right money">${brl(s.totals.total)}</td><td><button class="small" data-view="${s.id}">Ver</button></td></tr>`).join('') || '<tr><td colspan="7" class="muted">Nenhum pedido.</td></tr>'}
      </tbody></table></div>`;
  };
  function mountBusca(root) {
    $('#searchForm', root).onsubmit = (e) => { e.preventDefault(); views.busca.q = $('#q', root).value; render(); };
    root.addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); b && showSale(db.sales.find((s) => s.id === Number(b.dataset.view))); });
  }

  // Menu management (R-009)
  views.catalogo = function () {
    const cats = [...db.categories].sort((a, b) => a.order - b.order);
    return pageHead('Catálogo', `${db.items.length} produtos em ${db.categories.length} categorias`, `<button class="primary" data-edit-item="new">${ic('plus')}Cadastrar produto</button>`) + `<div class="row">
      <div class="card" style="width:280px"><h2 class="section-title">Categorias</h2>
        ${cats.map((c) => `<div class="cart-line"><span>${esc(c.name)}</span><label><input type="checkbox" data-cat-toggle="${c.id}" ${c.enabled ? 'checked' : ''}> ${c.enabled ? 'Ativa' : 'Inativa'}</label></div>`).join('')}
        <form id="catForm" class="row" style="margin-top:8px"><input id="catName" placeholder="Nova categoria" class="grow"><button>Adicionar</button></form>
        <h2>Complementos</h2>
        ${db.choices.map((g) => `<div class="cart-line"><span>${esc(g.name)} <span class="muted">(${g.min}–${g.max}) · ${g.options.length} opções</span></span><button class="small" data-edit-choice="${g.id}">Editar</button></div>`).join('')}
        <button style="margin-top:8px" data-edit-choice="new">Novo grupo</button>
      </div>
      <div class="grow table-wrap">
        <table><thead><tr><th>Produto</th><th>Categoria</th><th>Preço</th><th>Disponível em</th><th>Status</th><th></th></tr></thead><tbody>
        ${db.items.map((i) => `<tr><td><span class="prod-cell">${i.img ? `<img class="thumb" src="${esc(i.img)}" alt="" loading="lazy">` : '<span class="thumb ph" aria-hidden="true"></span>'}${esc(i.name)}</span></td><td>${esc(db.categories.find((c) => c.id === i.category_id)?.name)}</td><td class="money">${i.variations.map((v) => (i.variations.length > 1 ? esc(v.name) + ': ' : '') + brl(v.price)).join('<br>')}</td>
          <td>${[i.available_delivery && 'Delivery', i.available_counter && 'Balcão/Ficha', i.available_table && 'Mesa'].filter(Boolean).join(', ') || '—'}</td>
          <td><label><input type="checkbox" data-item-toggle="${i.id}" ${i.enabled ? 'checked' : ''}> ${i.enabled ? 'Ativo' : 'Inativo'}</label></td><td><button class="small" data-edit-item="${i.id}">Editar</button></td></tr>`).join('')}
        </tbody></table></div></div>`;
  };
  function mountCatalogo(root) {
    $('#catForm', root).onsubmit = (e) => { e.preventDefault(); const n = $('#catName', root).value.trim(); if (!n) return; db.categories.push({ id: uid(db.categories, 'id'), name: n, order: db.categories.length + 1, enabled: true }); save(); render(); };
    root.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.catToggle) { db.categories.find((c) => c.id === Number(t.dataset.catToggle)).enabled = t.checked; save(); render(); }
      if (t.dataset.itemToggle) { itemById(Number(t.dataset.itemToggle)).enabled = t.checked; save(); render(); }
    });
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.editItem) itemModal(b.dataset.editItem === 'new' ? null : itemById(Number(b.dataset.editItem)));
      if (b.dataset.editChoice) choiceModal(b.dataset.editChoice === 'new' ? null : choiceById(Number(b.dataset.editChoice)));
    });
  }
  function itemModal(item) {
    const it = item ? JSON.parse(JSON.stringify(item)) : { id: null, name: '', category_id: db.categories[0]?.id, enabled: true, variations: [{ id: 1, name: 'Único', price: 0 }], choice_ids: [], available_delivery: true, available_counter: true, available_table: true };
    openModal(`<h2>${item ? 'Editar' : 'Novo'} produto</h2>
      <label class="field">Nome<input id="name" value="${esc(it.name)}"></label>
      <label class="field">Categoria<select id="cat">${options(db.categories, it.category_id)}</select></label>
      <label class="field">Variações (uma por linha: nome;preço)<textarea id="vars" rows="3">${it.variations.map((v) => v.name + ';' + centsToInput(v.price)).join('\n')}</textarea></label>
      <div><b>Complementos</b><br>${db.choices.map((g) => `<label style="margin-right:10px"><input type="checkbox" class="ch" value="${g.id}" ${it.choice_ids.includes(g.id) ? 'checked' : ''}> ${esc(g.name)}</label>`).join('')}</div>
      <div style="margin-top:8px"><b>Disponível em</b><br>
        <label><input type="checkbox" id="ad" ${it.available_delivery ? 'checked' : ''}> Delivery</label>
        <label><input type="checkbox" id="ac" ${it.available_counter ? 'checked' : ''}> Balcão/Ficha</label>
        <label><input type="checkbox" id="at" ${it.available_table ? 'checked' : ''}> Mesa</label></div>
      <div class="modal-actions"><button id="cancel">Cancelar</button><button class="primary" id="ok">Salvar</button></div>`, (box) => {
      $('#cancel', box).onclick = closeModal;
      $('#ok', box).onclick = () => {
        const name = $('#name', box).value.trim();
        const vars = $('#vars', box).value.split('\n').map((l) => l.split(';')).filter((p) => p[0] && p[0].trim()).map((p, i) => ({ id: i + 1, name: p[0].trim(), price: toCents(p[1] || '0') }));
        if (!name) return toast('Informe o nome', true);
        if (!vars.length || vars.some((v) => v.price <= 0)) return toast('Cada variação precisa de preço maior que zero', true);
        Object.assign(it, { name, category_id: Number($('#cat', box).value), variations: vars, choice_ids: $$('.ch:checked', box).map((c) => Number(c.value)), available_delivery: $('#ad', box).checked, available_counter: $('#ac', box).checked, available_table: $('#at', box).checked });
        if (item) Object.assign(item, it); else { it.id = uid(db.items, 'id'); db.items.push(it); }
        save(); closeModal(); render();
      };
    });
  }
  function choiceModal(g) {
    const c = g ? JSON.parse(JSON.stringify(g)) : { id: null, name: '', min: 0, max: 1, options: [] };
    openModal(`<h2>${g ? 'Editar' : 'Novo'} grupo de complementos</h2>
      <label class="field">Nome<input id="name" value="${esc(c.name)}"></label>
      <div class="row"><label class="field">Mínimo<input type="number" id="min" min="0" value="${c.min}"></label><label class="field">Máximo<input type="number" id="max" min="1" value="${c.max}"></label></div>
      <label class="field">Opções (uma por linha: nome;preço adicional)<textarea id="opts" rows="5">${c.options.map((o) => o.name + ';' + centsToInput(o.price)).join('\n')}</textarea></label>
      <div class="modal-actions"><button id="cancel">Cancelar</button><button class="primary" id="ok">Salvar</button></div>`, (box) => {
      $('#cancel', box).onclick = closeModal;
      $('#ok', box).onclick = () => {
        const min = parseInt($('#min', box).value, 10) || 0; const max = parseInt($('#max', box).value, 10) || 1;
        const opts = $('#opts', box).value.split('\n').map((l) => l.split(';')).filter((p) => p[0] && p[0].trim()).map((p, i) => ({ id: i + 1, name: p[0].trim(), price: toCents(p[1] || '0') }));
        if (!$('#name', box).value.trim()) return toast('Informe o nome', true);
        if (min > max) return toast('Mínimo não pode ser maior que o máximo', true);
        if (opts.length < min) return toast('Há menos opções que o mínimo', true);
        Object.assign(c, { name: $('#name', box).value.trim(), min, max, options: opts });
        if (g) Object.assign(g, c); else { c.id = uid(db.choices, 'id'); db.choices.push(c); }
        save(); closeModal(); render();
      };
    });
  }

  // Customers (R-008)
  function customerStats() {
    const stats = new Map();
    const yearAgo = Date.now() - 365 * 86400000;
    db.sales.forEach((sale) => {
      if (sale.canceled || sale.customer_id == null) return;
      const current = stats.get(sale.customer_id) || { n: 0, year: 0, tot: 0, last: null };
      current.n += 1;
      current.tot += sale.totals?.total || 0;
      if (new Date(sale.created_at).getTime() >= yearAgo) current.year += 1;
      if (!current.last || sale.created_at > current.last) current.last = sale.created_at;
      stats.set(sale.customer_id, current);
    });
    return stats;
  }
  function customerSegment(stat) {
    if (!stat?.n || !stat.last) return { name: 'Sem pedidos', cls: '' };
    const days = Math.max(0, Math.floor((Date.now() - new Date(stat.last).getTime()) / 86400000));
    if (days >= 90) return { name: 'Perdidos', cls: 'late' };
    if (days >= 30) return { name: 'Em risco', cls: 'warn' };
    if (stat.year >= 8) return { name: 'Campeões', cls: 'ok' };
    if (stat.year >= 4) return { name: 'Fiéis', cls: 'ok' };
    if (stat.year >= 2) return { name: 'Lealdade potencial', cls: 'info' };
    return { name: 'Promissores', cls: 'info' };
  }
  const customerSegmentChip = (stat) => { const segment = customerSegment(stat); return `<span class="chip ${segment.cls}">${esc(segment.name)}</span>`; };

  views.clientes = function () {
    const q = (views.clientes.q || '').trim().toLowerCase();
    const phoneQuery = digits(q);
    const stats = customerStats();
    const segment = views.clientes.segment || 'Todos';
    const sort = views.clientes.sort || 'total';
    const list = db.customers.filter((c) => (!q || c.name.toLowerCase().includes(q) || (phoneQuery && c.phones.some((p) => p.includes(phoneQuery)))) && (segment === 'Todos' || customerSegment(stats.get(c.id)).name === segment));
    list.sort((a, b) => {
      const sa = stats.get(a.id) || { n: 0, tot: 0, last: '' }; const sb = stats.get(b.id) || { n: 0, tot: 0, last: '' };
      if (sort === 'orders') return sb.n - sa.n || a.name.localeCompare(b.name, 'pt-BR');
      if (sort === 'recent') return String(sb.last).localeCompare(String(sa.last)) || a.name.localeCompare(b.name, 'pt-BR');
      if (sort === 'name') return a.name.localeCompare(b.name, 'pt-BR');
      return sb.tot - sa.tot || a.name.localeCompare(b.name, 'pt-BR');
    });
    const pageSize = 50;
    const pages = Math.max(1, Math.ceil(list.length / pageSize));
    const page = Math.min(Math.max(1, Number(views.clientes.page) || 1), pages);
    views.clientes.page = page;
    const shown = list.slice((page - 1) * pageSize, page * pageSize);
    const pager = list.length > pageSize ? `<nav class="pager" aria-label="Páginas de clientes"><button data-cpage="${page - 1}" ${page === 1 ? 'disabled' : ''}>Anterior</button><span>Página <b>${page}</b> de ${pages} · ${list.length} resultado(s)</span><button data-cpage="${page + 1}" ${page === pages ? 'disabled' : ''}>Próxima</button></nav>` : '';
    const segmentOptions = ['Todos', 'Campeões', 'Fiéis', 'Lealdade potencial', 'Promissores', 'Em risco', 'Perdidos', 'Sem pedidos'];
    return pageHead('Clientes', `${db.customers.length} cadastrado(s)${q || segment !== 'Todos' ? ` · ${list.length} encontrado(s)` : ''}`, `<div class="toolbar"><form id="cq" class="toolbar"><label class="input-icon">${ic('search')}<input id="q" aria-label="Nome ou telefone" value="${esc(views.clientes.q || '')}" placeholder="Nome ou telefone"></label><button>Buscar</button></form><select id="cSegment" aria-label="Perfil do cliente">${segmentOptions.map((name) => `<option ${name === segment ? 'selected' : ''}>${name}</option>`).join('')}</select><select id="cSort" aria-label="Ordenar clientes"><option value="total" ${sort === 'total' ? 'selected' : ''}>Quem mais gastou</option><option value="orders" ${sort === 'orders' ? 'selected' : ''}>Mais pedidos</option><option value="recent" ${sort === 'recent' ? 'selected' : ''}>Pedido mais recente</option><option value="name" ${sort === 'name' ? 'selected' : ''}>Nome A–Z</option></select><button id="exportCustomers">Exportar CSV</button><button class="primary" id="addCust">${ic('plus')}Novo cliente</button></div>`) + `
      ${pager}
      <div class="table-wrap"><table><thead><tr><th>Cliente</th><th>Perfil</th><th>Telefones</th><th>Endereço</th><th>Último pedido</th><th class="right">Pedidos</th><th class="right">Total</th><th class="right">Ticket médio</th><th class="right">Fiado</th><th></th></tr></thead><tbody>
      ${shown.map((c) => { const s = stats.get(c.id) || { n: 0, tot: 0, last: null }; const avg = s.n ? Math.round(s.tot / s.n) : 0; return `<tr><td><button class="link-button" data-profile="${c.id}">${esc(c.name)}</button></td><td>${customerSegmentChip(s)}</td><td>${esc(c.phones.join(', '))}</td><td>${esc([c.address, c.number].filter(Boolean).join(', '))}<br><span class="muted">${esc(districtById(c.district_id)?.name || '')}</span></td><td>${s.last ? new Date(s.last).toLocaleDateString('pt-BR') : '—'}</td><td class="right">${s.n}</td><td class="right money">${brl(s.tot)}</td><td class="right money">${brl(avg)}</td><td class="right money">${brl(c.balance)}</td><td><button class="small" data-profile="${c.id}">Ficha</button> <button class="small" data-edit="${c.id}">Editar</button> ${c.balance ? `<button class="small ok" data-settle="${c.id}">Receber</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="10" class="muted">Nenhum cliente.</td></tr>'}
      </tbody></table></div>${pager}`;
  };
  function mountClientes(root) {
    $('#cq', root).onsubmit = (e) => { e.preventDefault(); views.clientes.q = $('#q', root).value; views.clientes.page = 1; render(); };
    $('#cSegment', root).onchange = (e) => { views.clientes.segment = e.target.value; views.clientes.page = 1; render(); };
    $('#cSort', root).onchange = (e) => { views.clientes.sort = e.target.value; views.clientes.page = 1; render(); };
    $('#exportCustomers', root).onclick = exportCustomers;
    $('#addCust', root).onclick = () => customerModal(null, () => render());
    root.addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.cpage) { views.clientes.page = Number(b.dataset.cpage); render(); return; }
      if (b.dataset.profile) { showCustomerProfile(customerById(Number(b.dataset.profile))); return; }
      if (b.dataset.edit) customerModal(customerById(Number(b.dataset.edit)), () => render());
      if (b.dataset.settle) { const c = customerById(Number(b.dataset.settle)); if (confirm(`Registrar recebimento de ${brl(c.balance)} de ${c.name}?`)) { c.balance = 0; save(); render(); } }
    });
  }
  function exportCustomers() {
    const stats = customerStats();
    const cell = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
    const rows = [['Nome', 'Telefones', 'Perfil', 'Pedidos', 'Total gasto', 'Ticket médio', 'Último pedido', 'Endereço', 'Observações']];
    db.customers.forEach((c) => {
      const s = stats.get(c.id) || { n: 0, tot: 0, last: '' };
      rows.push([c.name, c.phones.join(' / '), customerSegment(s).name, s.n, (s.tot / 100).toFixed(2), s.n ? (s.tot / s.n / 100).toFixed(2) : '0.00', s.last ? new Date(s.last).toLocaleDateString('pt-BR') : '', [c.address, c.number, c.complement, districtById(c.district_id)?.name].filter(Boolean).join(', '), c.notes || '']);
    });
    const blob = new Blob(['\ufeff' + rows.map((row) => row.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = `clientes-${today()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function showCustomerProfile(customer) {
    if (!customer) return;
    const sales = db.sales.filter((sale) => sale.customer_id === customer.id && !sale.canceled).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const total = sales.reduce((sum, sale) => sum + (sale.totals?.total || 0), 0);
    const allDates = sales.map((sale) => new Date(sale.created_at).getTime()).filter(Number.isFinite).sort((a, b) => a - b);
    const yearAgo = Date.now() - 365 * 86400000;
    const stat = { n: sales.length, year: allDates.filter((date) => date >= yearAgo).length, tot: total, last: sales[0]?.created_at || null };
    const products = new Map(); const choices = new Map();
    const allItems = sales.flatMap((sale) => sale.items || []);
    allItems.forEach((line) => {
      products.set(line.name, (products.get(line.name) || 0) + Number(line.quantity || 1));
      (line.options || []).forEach((option) => choices.set(option.name, (choices.get(option.name) || 0) + Number(line.quantity || 1)));
    });
    const top = (map) => [...map].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const gaps = allDates.slice(1).map((date, i) => (date - allDates[i]) / 86400000);
    const frequency = gaps.length ? Math.round(gaps.reduce((sum, days) => sum + days, 0) / gaps.length) : null;
    const address = [customer.address, customer.number, customer.complement, districtById(customer.district_id)?.name].filter(Boolean).join(', ');
    const historyRows = [
      ...sales.map((sale) => ({ kind: 'pdv', id: sale.id, number: sale.number, created_at: sale.created_at, channel: CHANNELS[sale.channel] || sale.channel, total: sale.totals?.total || 0 })),
    ].sort((a, b) => b.created_at.localeCompare(a.created_at));
    openModal(`<div class="customer-profile"><h2>${esc(customer.name)}</h2>
      <div class="customer-contact"><span>${esc(customer.phones.join(' · ') || 'Sem telefone')}</span>${customer.email ? `<span>${esc(customer.email)}</span>` : ''}${address ? `<span>${esc(address)}</span>` : ''}</div>
      <div class="profile-stats"><div><span>Perfil</span>${customerSegmentChip(stat)}</div><div><span>Pedidos</span><b>${stat.n}</b></div><div><span>Total gasto</span><b class="money">${brl(total)}</b></div><div><span>Ticket médio</span><b class="money">${brl(stat.n ? Math.round(total / stat.n) : 0)}</b></div><div><span>Último pedido</span><b>${stat.last ? new Date(stat.last).toLocaleDateString('pt-BR') : '—'}</b></div><div><span>Compra a cada</span><b>${frequency == null ? '—' : `~${frequency} dias`}</b></div></div>
      ${customer.notes ? `<div class="notice"><b>Observações do cliente</b><p>${esc(customer.notes)}</p></div>` : ''}
      <div class="profile-columns"><section><h3>Itens mais pedidos</h3>${top(products).map(([name, qty]) => `<div class="cart-line"><span>${esc(name)}</span><b>${qty} un.</b></div>`).join('') || '<p class="muted">Sem itens registrados.</p>'}</section><section><h3>Complementos preferidos</h3>${top(choices).map(([name, qty]) => `<div class="cart-line"><span>${esc(name)}</span><b>${qty}×</b></div>`).join('') || '<p class="muted">Sem complementos registrados.</p>'}</section></div>
      <h3>Histórico de pedidos</h3><div class="customer-orders">${historyRows.slice(0, 100).map((order) => `<div><span>${order.kind === 'pdv' ? `<b>#${order.number}</b>` : ''} · ${new Date(order.created_at).toLocaleString('pt-BR')} · ${esc(order.channel)}</span><span class="money">${brl(order.total)}</span>${order.kind === 'pdv' ? `<button class="small" data-profile-sale="${order.id}">Ver</button>` : '<span class="muted">Arquivo</span>'}</div>`).join('') || '<p class="muted">Este cliente ainda não tem pedidos registrados.</p>'}</div>
      <div class="modal-actions"><button id="profileEdit">Editar cadastro</button><button class="primary" id="profileOrder">Novo pedido</button><button id="profileClose">Fechar</button></div></div>`, (box) => {
        box.classList.add('wide');
        $('#profileClose', box).onclick = closeModal;
        $('#profileEdit', box).onclick = () => { closeModal(); customerModal(customer, () => render()); };
        $('#profileOrder', box).onclick = () => {
          if (draftHasContent()) return toast('Conclua ou descarte o rascunho atual antes de iniciar outro pedido.', true);
          draft = newDraft(); selectCustomer(customer); persistDraft(); closeModal(); location.hash = '#/novo';
        };
        box.addEventListener('click', (event) => { const button = event.target.closest('[data-profile-sale]'); if (button) showSale(db.sales.find((sale) => sale.id === Number(button.dataset.profileSale))); });
      });
  }
  function customerModal(c, done) {
    const x = c ? { ...c, phones: [...c.phones] } : { name: '', phones: [digits(draft?.lookup)].filter(Boolean), address: '', number: '', complement: '', district_id: null, cpf: '', notes: '', credit_limit: 0, balance: 0 };
    openModal(`<h2>${c ? 'Editar' : 'Novo'} cliente</h2>
      <label class="field">Nome<input id="name" value="${esc(x.name)}"></label>
      <label class="field">Telefones (separados por vírgula)<input id="phones" value="${esc(x.phones.join(', '))}"></label>
      <div class="row"><label class="field grow">Endereço<input id="address" value="${esc(x.address)}"></label><label class="field" style="width:90px">Número<input id="number" value="${esc(x.number)}"></label></div>
      <div class="row"><label class="field grow">Complemento<input id="complement" value="${esc(x.complement)}"></label><label class="field">Área<select id="district"><option value="">—</option>${options(db.districts, x.district_id)}</select></label></div>
      <div class="row"><label class="field">CPF<input id="cpf" value="${esc(x.cpf)}"></label><label class="field">Limite de fiado (R$)<input id="limit" value="${centsToInput(x.credit_limit)}"></label></div>
      <label class="field">Observações<input id="notes" value="${esc(x.notes)}"></label>
      <div class="modal-actions"><button id="cancel">Cancelar</button><button class="primary" id="ok">Salvar</button></div>`, (box) => {
      $('#cancel', box).onclick = closeModal;
      $('#ok', box).onclick = () => {
        const phones = $('#phones', box).value.split(',').map(digits).filter(Boolean);
        if (!$('#name', box).value.trim()) return toast('Informe o nome', true);
        if (!phones.length) return toast('Informe ao menos um telefone', true);
        const dup = db.customers.find((o) => o !== c && o.phones.some((p) => phones.includes(p)));
        if (dup) return toast(`Telefone já cadastrado para ${dup.name}`, true);
        Object.assign(x, { name: $('#name', box).value.trim(), phones, address: $('#address', box).value, number: $('#number', box).value, complement: $('#complement', box).value, district_id: Number($('#district', box).value) || null, cpf: digits($('#cpf', box).value), notes: $('#notes', box).value, credit_limit: toCents($('#limit', box).value) });
        let saved = c;
        if (c) Object.assign(c, x); else { x.id = uid(db.customers, 'id'); db.customers.push(x); saved = x; }
        save(); closeModal(); done && done(saved);
      };
    });
  }

  // Delivery areas and couriers, with courier settlement
  views.entrega = function () {
    const day = today();
    const owed = (cid) => db.sales.filter((s) => s.courier_id === cid && s.business_day === day && !s.canceled).reduce((a, s) => a + (s.courier_value || 0), 0);
    return pageHead('Entrega', 'Taxas por bairro e acerto dos entregadores de hoje') + `<div class="row">
      <div class="card grow"><h2 class="section-title">Áreas de entrega</h2><table><thead><tr><th>Bairro</th><th>Taxa cliente</th><th>Valor entregador</th><th>Ativa</th></tr></thead><tbody>
        ${db.districts.map((d) => `<tr><td>${esc(d.name)}</td><td><input data-fee="${d.id}" value="${centsToInput(d.fee)}" style="width:90px"></td><td><input data-cv="${d.id}" value="${centsToInput(d.courier_value)}" style="width:90px"></td><td><input type="checkbox" data-den="${d.id}" ${d.enabled ? 'checked' : ''}></td></tr>`).join('')}
        </tbody></table><form id="dForm" class="row" style="margin-top:8px"><input id="dName" placeholder="Bairro"><input id="dFee" placeholder="Taxa" value="${centsToInput((window.OPENPDV_CONFIG?.store?.defaultDeliveryFee) || 0)}" style="width:80px"><input id="dCv" placeholder="Entregador" style="width:90px"><button>Adicionar</button></form></div>
      <div class="card grow"><h2 class="section-title">Entregadores — acerto de hoje</h2><table><thead><tr><th>Nome</th><th class="right">Entregas</th><th class="right">A pagar</th></tr></thead><tbody>
        ${db.couriers.map((c) => `<tr><td>${esc(c.name)}</td><td class="right">${db.sales.filter((s) => s.courier_id === c.id && s.business_day === day && !s.canceled).length}</td><td class="right money">${brl(owed(c.id))}</td></tr>`).join('')}
        </tbody></table><form id="cForm" class="row" style="margin-top:8px"><input id="cName" placeholder="Nome do entregador"><button>Adicionar</button></form></div></div>`;
  };
  function mountEntrega(root) {
    root.addEventListener('change', (e) => {
      const t = e.target; const d = (id) => districtById(Number(id));
      if (t.dataset.fee) d(t.dataset.fee).fee = toCents(t.value);
      if (t.dataset.cv) d(t.dataset.cv).courier_value = toCents(t.value);
      if (t.dataset.den) d(t.dataset.den).enabled = t.checked;
      save(); toast('Salvo');
    });
    $('#dForm', root).onsubmit = (e) => { e.preventDefault(); const n = $('#dName', root).value.trim(); if (!n) return; db.districts.push({ id: uid(db.districts, 'id'), name: n, fee: toCents($('#dFee', root).value), courier_value: toCents($('#dCv', root).value), enabled: true }); save(); render(); };
    $('#cForm', root).onsubmit = (e) => { e.preventDefault(); const n = $('#cName', root).value.trim(); if (!n) return; db.couriers.push({ id: uid(db.couriers, 'id'), name: n, phone: '', enabled: true }); save(); render(); };
  }

  // Cash register (R-011)
  function cashierSummary(c) {
    const byType = {};
    db.sales.filter((s) => s.cashier_id === c.id && !s.canceled).forEach((s) => {
      const t = computeTotals(s);
      s.payments.forEach((p) => { byType[p.payment_type_id] = (byType[p.payment_type_id] || 0) + p.amount; });
      if (t.change) byType[1] = (byType[1] || 0) - t.change; // change is given back in cash
    });
    const moves = c.moves.reduce((a, m) => a + (m.kind === 'reforco' ? m.amount : -m.amount), 0);
    const expectedCash = c.opening_amount + (byType[1] || 0) + moves;
    return { byType, moves, expectedCash };
  }
  views.caixa = function () {
    const c = openCashier();
    if (!c) {
      const last = [...db.cashiers].reverse().slice(0, 5);
      return pageHead('Frente de caixa', 'Caixa fechado') + `<div class="card" style="max-width:420px"><h2 class="section-title">Abrir caixa</h2>
        <form id="openForm"><label class="field">Valor inicial em dinheiro (R$)<input id="opening" inputmode="decimal" value="0,00"></label><button class="primary" style="margin-top:8px">Abrir frente de caixa</button></form></div>
        <h2>Últimos fechamentos</h2><table><thead><tr><th>Abertura</th><th>Fechamento</th><th class="right">Esperado (dinheiro)</th><th class="right">Contado</th><th class="right">Diferença</th></tr></thead><tbody>
        ${last.map((x) => `<tr><td>${new Date(x.opened_at).toLocaleString('pt-BR')}</td><td>${new Date(x.closed_at).toLocaleString('pt-BR')}</td><td class="right money">${brl(x.expected_cash)}</td><td class="right money">${brl(x.counted_cash)}</td><td class="right money">${brl(x.counted_cash - x.expected_cash)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Nenhum.</td></tr>'}</tbody></table>`;
    }
    const s = cashierSummary(c); const blind = !db.settings.SHOW_VALUES_CASHIER_CLOSE;
    return pageHead('Frente de caixa', `Aberto em ${new Date(c.opened_at).toLocaleString('pt-BR')} com <span class="money">${brl(c.opening_amount)}</span>`) + `
      <div class="row"><div class="card grow"><h2 class="section-title">Resumo parcial</h2>
        ${Object.entries(s.byType).map(([id, v]) => `<div class="cart-line"><span>${esc(paymentById(Number(id))?.name)}</span><span class="money">${brl(v)}</span></div>`).join('') || '<p class="muted">Sem vendas neste caixa.</p>'}
        <div class="cart-line"><span>Sangrias e reforços</span><span class="money">${brl(s.moves)}</span></div>
        <div class="cart-line"><b>Dinheiro esperado na gaveta</b><b class="money">${brl(s.expectedCash)}</b></div></div>
      <div class="card grow"><h2 class="section-title">Movimentar</h2>
        <form id="moveForm" class="row"><select id="kind"><option value="sangria">Retirada (sangria)</option><option value="reforco">Reforço</option></select><input id="mAmount" placeholder="Valor" style="width:90px"><input id="mNote" placeholder="Motivo"><button>Lançar</button></form>
        <h2>Fechar caixa</h2><form id="closeForm"><p class="muted">${blind ? 'Fechamento às cegas: informe o valor contado.' : 'Informe o dinheiro contado na gaveta.'}</p>
        <label class="field">Dinheiro contado (R$)<input id="counted" inputmode="decimal"></label><button class="danger" style="margin-top:8px">Fechar frente de caixa</button></form></div></div>`;
  };
  function mountCaixa(root) {
    const of = $('#openForm', root);
    if (of) of.onsubmit = (e) => { e.preventDefault(); db.cashiers.push({ id: uid(db.cashiers, 'id'), opened_at: now(), closed_at: null, opening_amount: toCents($('#opening', root).value), moves: [] }); save(); render(); };
    const mf = $('#moveForm', root);
    if (mf) mf.onsubmit = (e) => { e.preventDefault(); const amount = toCents($('#mAmount', root).value); if (amount <= 0) return toast('Informe o valor', true); openCashier().moves.push({ kind: $('#kind', root).value, amount, note: $('#mNote', root).value, at: now() }); save(); render(); };
    const cf = $('#closeForm', root);
    if (cf) cf.onsubmit = (e) => {
      e.preventDefault(); const c = openCashier(); const s = cashierSummary(c); const counted = toCents($('#counted', root).value);
      if (!$('#counted', root).value) return toast('Informe o valor contado', true);
      Object.assign(c, { closed_at: now(), expected_cash: s.expectedCash, counted_cash: counted, totals_by_type: s.byType });
      save(); toast(`Caixa fechado. Diferença: ${brl(counted - s.expectedCash)}`); render();
    };
  }

  // Sales by period report
  views.relatorios = function () {
    const from = views.relatorios.from || today(); const to = views.relatorios.to || today();
    const rows = db.sales.filter((s) => s.business_day >= from && s.business_day <= to);
    const ok = rows.filter((s) => !s.canceled); const canc = rows.filter((s) => s.canceled);
    const sum = (l) => l.reduce((a, s) => a + s.totals.total, 0);
    const byCh = Object.keys(CHANNELS).map((k) => { const l = ok.filter((s) => s.channel === k); return { k, n: l.length, v: sum(l) }; }).filter((x) => x.n);
    const byPay = {}; ok.forEach((s) => s.payments.forEach((p) => { byPay[p.payment_type_id] = (byPay[p.payment_type_id] || 0) + p.amount; }));
    const byItem = {}; ok.forEach((s) => s.items.forEach((l) => { byItem[l.name] = byItem[l.name] || { q: 0, v: 0 }; byItem[l.name].q += l.quantity; byItem[l.name].v += lineTotal(l); }));
    return pageHead('Vendas por período', 'Vendas não canceladas no intervalo') + `<form id="pf" class="row" style="align-items:flex-end"><label class="field">De<input type="date" id="from" value="${from}"></label><label class="field">Até<input type="date" id="to" value="${to}"></label><button>Filtrar</button></form>
      <div class="stats" style="margin-top:var(--s-4)">
        <div class="card"><div class="stat-label">Vendas</div><div class="stat">${ok.length}</div></div>
        <div class="card"><div class="stat-label">Faturamento</div><div class="stat">${brl(sum(ok))}</div></div>
        <div class="card"><div class="stat-label">Ticket médio</div><div class="stat">${brl(ok.length ? Math.round(sum(ok) / ok.length) : 0)}</div></div>
        <div class="card"><div class="stat-label">Canceladas</div><div class="stat">${canc.length}</div><div class="muted money" style="font-size:var(--text-sm)">${brl(sum(canc))}</div></div>
      </div>
      <div class="stats" style="margin-top:var(--s-3);grid-template-columns:repeat(auto-fit,minmax(280px,1fr))">
        ${breakdown('Por canal', byCh.map((x) => [`${CHANNELS[x.k]} · ${x.n}`, x.v]))}
        ${breakdown('Por forma de pagamento', Object.entries(byPay).map(([id, v]) => [paymentById(Number(id))?.name, v]))}
        ${breakdown('Itens vendidos', Object.entries(byItem).sort((a, b) => b[1].v - a[1].v).map(([n, x]) => [`${x.q}× ${n}`, x.v]))}
      </div>`;
  };
  // Labelled rows with a proportional bar; value is always printed (colour is never the only cue).
  function breakdown(title, rows) {
    const max = Math.max(1, ...rows.map((r) => r[1]));
    return `<div class="card"><h2 class="section-title">${title}</h2>${rows.map(([label, v]) => `<div style="padding:6px 0"><div class="row" style="justify-content:space-between;flex-wrap:nowrap;font-size:var(--text-sm)"><span>${esc(label)}</span><span class="money">${brl(v)}</span></div><div class="bar" aria-hidden="true"><span style="width:${Math.round((v / max) * 100)}%"></span></div></div>`).join('') || '<div class="empty">Sem vendas no período</div>'}</div>`;
  }
  function mountRelatorios(root) { $('#pf', root).onsubmit = (e) => { e.preventDefault(); views.relatorios.from = $('#from', root).value; views.relatorios.to = $('#to', root).value; render(); }; }

  // Settings: statuses and options (R-001, R-005, R-006, R-011)
  views.config = function () {
    const st = sortedStatuses();
    const hours = Object.assign(defaultOpeningHours(), db.store.opening_hours || {});
    const hoursRows = WEEK_DAYS.map((name, day) => {
      const rule = Object.assign({ enabled: true, start: '00:00', end: '23:59' }, hours[day] || {});
      return `<div class="row opening-hours-row" data-opening-day="${day}"><label class="check" style="min-width:150px"><input type="checkbox" data-opening-enabled ${rule.enabled ? 'checked' : ''}> ${name}</label><label class="field">Abre<input type="time" data-opening-start value="${esc(rule.start)}" ${rule.enabled ? '' : 'disabled'}></label><label class="field">Fecha<input type="time" data-opening-end value="${esc(rule.end)}" ${rule.enabled ? '' : 'disabled'}></label></div>`;
    }).join('');
    const flag = (k, label) => `<label class="check"><input type="checkbox" data-setting="${k}" ${db.settings[k] ? 'checked' : ''}> ${label}</label>`;
    return pageHead('Configurações', 'Etapas do kanban, preferências e formas de pagamento') + `<div class="settings-grid">
      <div class="card"><h2 class="section-title">Status dos pedidos (colunas do kanban)</h2>
        <div class="table-wrap settings-status" tabindex="0" role="region" aria-label="Status dos pedidos"><table><thead><tr><th>Ordem</th><th>Nome</th><th>Tipo</th><th>Limite (min)</th><th>Som</th></tr></thead><tbody>
        ${st.map((s) => `<tr><td><input type="number" data-sorder="${s.id}" value="${s.order}" style="width:60px"></td><td><input data-sname="${s.id}" value="${esc(s.name)}"></td><td>${STATUS_TYPES[s.type].label}</td><td><input type="number" data-slimit="${s.id}" value="${s.limit_minutes}" style="width:70px"></td><td><input type="checkbox" data-ssound="${s.id}" ${s.sound ? 'checked' : ''}></td></tr>`).join('')}
        </tbody></table></div>
        <form id="sForm" class="row" style="margin-top:8px"><input id="sName" placeholder="Nova etapa"><select id="sType">${Object.entries(STATUS_TYPES).filter(([k]) => !['scheduled', 'cancel'].includes(k)).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select><button>Adicionar etapa</button></form></div>
      <div class="card"><h2 class="section-title">Preferências</h2>
        ${flag('DAILY_RESET_DELIVERY_NUMBER', 'Reiniciar a numeração dos pedidos todo dia')}
        ${flag('SHOW_VALUES_CASHIER_CLOSE', 'Mostrar valores esperados no fechamento de caixa (desmarque para fechamento às cegas)')}
        ${flag('REQUIRE_REASON_TO_CANCEL', 'Exigir motivo ao cancelar pedido')}
        ${flag('SOUND_ALERT', 'Tocar som quando um pedido entra em etapa com alerta')}
        <h2>Formas de pagamento</h2>
        ${db.paymentTypes.map((p) => `<label class="check"><input type="checkbox" data-pay="${p.id}" ${p.enabled ? 'checked' : ''}> ${esc(p.name)} ${p.allows_change ? '<span class="chip">aceita troco</span>' : ''}</label>`).join('')}
        <h2>Dados</h2><button id="export">Exportar dados (JSON)</button> <button class="danger" id="reset">Restaurar dados de demonstração</button></div>
      <div class="card"><h2 class="section-title">Horário normal de funcionamento</h2>
        <p class="muted">Define quando pedidos para agora ficam disponíveis. O controle “Loja aberta” no topo continua funcionando como fechamento manual.</p>
        <div class="stack">${hoursRows}</div>
        <button class="primary" id="saveOpeningHours">Salvar horário de funcionamento</button>
        <hr style="margin:var(--s-5) 0;border:0;border-top:1px solid var(--line)">
        <h2 class="section-title">Agendamento no catálogo online</h2>
        <label class="check"><input type="checkbox" id="scheduleEnabled" ${db.store.scheduling.enabled ? 'checked' : ''}> Exigir agendamento para entregas</label>
        <p class="muted">Quando ativado, o cliente escolhe uma data e um horário antes de enviar. Pedidos agendados entram na coluna Agendamento.</p>
        <div class="row"><label class="field">Primeiro horário<input type="time" id="scheduleStart" value="${esc(db.store.scheduling.start)}"></label><label class="field">Último horário<input type="time" id="scheduleEnd" value="${esc(db.store.scheduling.end)}"></label></div>
        <div class="row"><label class="field">Intervalo entre horários<select id="scheduleInterval">${[15, 20, 30, 45, 60].map((n) => `<option value="${n}" ${n === Number(db.store.scheduling.interval_minutes) ? 'selected' : ''}>${n} min</option>`).join('')}</select></label><label class="field">Antecedência mínima<input type="number" id="scheduleLead" min="180" max="1440" step="15" value="${Number(db.store.scheduling.lead_minutes) || 0}"></label></div>
        <div class="row"><label class="field">Dias disponíveis à frente<input type="number" id="scheduleDays" min="1" max="60" value="${Number(db.store.scheduling.advance_days) || 7}"></label><label class="field">Pedido mínimo em produtos (R$), mais frete<input id="scheduleMinimum" inputmode="decimal" value="${centsToInput(db.store.scheduling.minimum || 0)}"></label></div>
        <h3>Medição do catálogo</h3><label class="field">Meta Pixel ID<input id="menuPixel" inputmode="numeric" value="${esc(db.store.tracking?.pixel || '')}"></label><label class="field">Google Tag Manager<input id="menuGtm" placeholder="GTM-XXXXXXX" value="${esc(db.store.tracking?.gtm || '')}"></label>
        <button class="primary" id="saveTracking">Salvar medição</button>
        <button class="primary" id="saveScheduling">Salvar regras de agendamento</button></div></div>`;
  };
  function mountConfig(root) {
    root.addEventListener('change', (e) => {
      const t = e.target; const s = (id) => statusById(Number(id));
      if (t.id.startsWith('schedule') || t.matches('[data-opening-enabled],[data-opening-start],[data-opening-end]') || ['menuPixel', 'menuGtm'].includes(t.id)) {
        if (t.matches('[data-opening-enabled]')) {
          const row = t.closest('[data-opening-day]');
          $$('[data-opening-start],[data-opening-end]', row).forEach((input) => { input.disabled = !t.checked; });
        }
        return;
      }
      if (t.dataset.setting) db.settings[t.dataset.setting] = t.checked ? 1 : 0;
      if (t.dataset.sorder) s(t.dataset.sorder).order = Number(t.value);
      if (t.dataset.sname) s(t.dataset.sname).name = t.value.trim() || s(t.dataset.sname).name;
      if (t.dataset.slimit) s(t.dataset.slimit).limit_minutes = Math.max(0, Number(t.value));
      if (t.dataset.ssound) s(t.dataset.ssound).sound = t.checked;
      if (t.dataset.pay) paymentById(Number(t.dataset.pay)).enabled = t.checked;
      save(); toast('Configuração salva');
    });
    $('#sForm', root).onsubmit = (e) => { e.preventDefault(); const n = $('#sName', root).value.trim(); if (!n) return; db.statuses.push({ id: uid(db.statuses, 'id'), name: n, order: db.statuses.length + 1, type: $('#sType', root).value, limit_minutes: 30, sound: true }); save(); render(); };
    $('#saveTracking', root).onclick = () => {
      const pixel = $('#menuPixel', root).value.trim(), gtm = $('#menuGtm', root).value.trim().toUpperCase();
      if ((pixel && !/^\d{5,24}$/.test(pixel)) || (gtm && !/^GTM-[A-Z0-9]{4,16}$/.test(gtm))) return toast('Confira os identificadores da Meta e do GTM.', true);
      db.store.tracking = { pixel, gtm };
      save(); toast('Medição salva');
    };
    $('#saveOpeningHours', root).onclick = () => {
      const hours = {};
      for (const row of $$('[data-opening-day]', root)) {
        const day = row.dataset.openingDay, enabled = $('[data-opening-enabled]', row).checked;
        const start = $('[data-opening-start]', row).value, end = $('[data-opening-end]', row).value;
        if (enabled && (!start || !end || start === end)) return toast(`Confira os horários de ${WEEK_DAYS[Number(day)]}.`, true);
        hours[day] = { enabled, start: start || '00:00', end: end || '23:59' };
      }
      db.store.opening_hours = hours;
      save(); toast('Horário de funcionamento salvo'); render();
    };
    $('#saveScheduling', root).onclick = () => {
      const start = $('#scheduleStart', root).value, end = $('#scheduleEnd', root).value;
      if (!start || !end || start >= end) return toast('Confira o primeiro e o último horário.', true);
      db.store.scheduling = {
        enabled: $('#scheduleEnabled', root).checked, start, end,
        interval_minutes: Math.max(15, Number($('#scheduleInterval', root).value) || 30),
        lead_minutes: Math.max(180, Math.min(1440, Number($('#scheduleLead', root).value) || 180)),
        advance_days: Math.max(1, Math.min(60, Number($('#scheduleDays', root).value) || 7)),
        minimum: Math.max(0, toCents($('#scheduleMinimum', root).value)),
      };
      save(); toast('Regras de agendamento salvas'); render();
    };
    $('#export', root).onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' })); a.download = 'openpdv-dados.json'; a.click(); };
    $('#reset', root).onclick = () => { if (confirm('Apagar todos os dados deste navegador e voltar aos dados de demonstração?')) { db = seed(); save(); render(); } };
  }

  // ---------- router ----------
  const mounts = { pedidos: mountKanban, novo: mountNovo, busca: mountBusca, catalogo: mountCatalogo, clientes: mountClientes, entrega: mountEntrega, caixa: mountCaixa, relatorios: mountRelatorios, config: mountConfig };
  function route() { return (location.hash.replace(/^#\//, '').split('?')[0]) || 'pedidos'; }
  function render() {
    const r = views[route()] ? route() : 'pedidos';
    const app = $('#app');
    const fresh = app.cloneNode(false); app.replaceWith(fresh); // drop old listeners
    fresh.innerHTML = views[r]();
    mounts[r] && mounts[r](fresh);
    const hasDraft = draftHasContent() || !!editingSaleId;
    const draftLabel = editingSaleId ? 'Continuar alteração' : hasDraft ? 'Continuar rascunho' : 'Novo pedido';
    const topDraft = $('#newOrderTop span'); if (topDraft) topDraft.textContent = draftLabel;
    const navDraft = $('#newOrderNav span'); if (navDraft) navDraft.textContent = draftLabel;
    $$('.sidebar a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#/' + r));
    const c = openCashier();
    const badge = $('#cashierBadge'); badge.textContent = c ? 'Caixa aberto' : 'Caixa fechado'; badge.className = 'cashier-pill' + (c ? ' open' : '');
    $('#storeOpenLabel').textContent = db.store.open ? 'Loja aberta' : 'Loja fechada';
    $('#storeOpen').checked = !!db.store.open;
    const timeOptions = [10, 15, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 120, 150, 180];
    const fillTime = (select, value) => { select.innerHTML = timeOptions.map((minutes) => `<option value="${minutes}" ${minutes === Number(value) ? 'selected' : ''}>${minutes} min</option>`).join(''); };
    fillTime($('#deliveryTimeSelect'), db.store.delivery_minutes || 50);
    fillTime($('#pickupTimeSelect'), db.store.pickup_minutes || 20);
    $('#themeSelect').value = db.settings.THEME;
    document.documentElement.dataset.theme = db.settings.THEME;
  }

  // ---------- boot ----------
  load();
  restoreDraft();
  const setMenu = (open) => { $('#sidebar').classList.toggle('open', open); $('#scrim').hidden = !open; $('#menuToggle').setAttribute('aria-expanded', String(open)); };
  window.addEventListener('hashchange', () => { setMenu(false); render(); $('#app').focus({ preventScroll: true }); });
  window.addEventListener('openpdv:incoming', (event) => {
    load(); const sale = db.sales.find((item) => item.id === Number(event.detail?.sale_id)); if (!sale) return;
    if ((location.hash.replace(/^#\//, '').split('?')[0] || 'pedidos') === 'pedidos') render();   // só redesenha o quadro se ele já está na tela
    queueMicrotask(() => showIncomingOrder(sale));
  });
  window.addEventListener('openpdv:checkout-closed', () => {
    load();
    if (incomingQueue.length) queueMicrotask(renderIncoming);
  });
  window.addEventListener('openpdv:orders-synced', () => {
    load();
    if (location.hash === '' || /^#\/pedidos(?:\?|$)/.test(location.hash)) render();
  });
  window.addEventListener('openpdv:order-updated', () => { load(); render(); });
  try {
    const orderBroadcast = new BroadcastChannel('openpdv-orders');
    orderBroadcast.onmessage = (message) => { if (message.data?.type === 'incoming') window.dispatchEvent(new CustomEvent('openpdv:incoming', { detail: message.data })); };
  } catch { /* BroadcastChannel is optional in older browsers */ }
  $('#menuToggle').onclick = () => setMenu(!$('#sidebar').classList.contains('open'));
  $('#scrim').onclick = () => setMenu(false);
  $('#storeOpen').onchange = (e) => { db.store.open = e.target.checked; save(); render(); };
  $('#deliveryTimeSelect').onchange = (e) => { db.store.delivery_minutes = Number(e.target.value); save(); render(); };
  $('#pickupTimeSelect').onchange = (e) => { db.store.pickup_minutes = Number(e.target.value); save(); render(); };
  $('#themeSelect').onchange = (e) => { db.settings.THEME = e.target.value; document.documentElement.dataset.theme = e.target.value; save(); render(); };
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!$('#modal').classList.contains('hidden')) closeModal(); else setMenu(false); } });
  setInterval(() => { if (route() === 'pedidos' && $('#modal').classList.contains('hidden')) render(); }, 30000); // R-005 late flags
  render();
})();
