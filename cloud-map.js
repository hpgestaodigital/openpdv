/* OpenPDV — mapeamento entre os dados do app (localStorage) e as tabelas do Supabase (schema openpdv).
 * Código puro: roda no navegador e no Node (testes). Nada aqui conhece login, rede ou tela.
 *
 *   toRows(core, storeId, ids)    -> { store, tables }   estado desejado no banco
 *   fromRows(remote, ids)         -> core                dados no formato do app
 *   pushDiff(client, ...)         -> envia só o que mudou (upsert) e apaga o que sumiu
 *   seedToCore(seed)              -> core inicial a partir de seed/demo-catalog.json
 *
 * Regras: valores em centavos (inteiros); ids locais (1, 2, 3…) viram uuid via IdMap; linhas-filhas usam
 * ids determinísticos (pai + posição); tudo que não tem coluna própria vai em app_data (nada se perde).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OpenPDVMap = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- utilidades ----------
  function uuid4() {
    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (c && c.randomUUID) return c.randomUUID();
    const b = new Uint8Array(16);
    if (c && c.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
    const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  // uuid determinístico (mesma entrada, mesmo uuid): para linhas-filhas e linhas sem id local próprio
  function det(str) {
    let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
    for (let i = 0, k; i < str.length; i++) {
      k = str.charCodeAt(i);
      h1 = h2 ^ Math.imul(h1 ^ k, 597399067); h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
      h3 = h4 ^ Math.imul(h3 ^ k, 951274213); h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067); h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213); h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    const hex = (n) => (n >>> 0).toString(16).padStart(8, '0');
    const a = hex(h1) + hex(h2) + hex(h3) + hex(h4);
    return `${a.slice(0, 8)}-${a.slice(8, 12)}-4${a.slice(13, 16)}-8${a.slice(17, 20)}-${a.slice(20, 32)}`;
  }
  const int = (v) => Math.round(Number(v) || 0);
  const rest = (obj, keys) => { const o = {}; for (const k of Object.keys(obj || {})) if (!keys.includes(k) && obj[k] !== undefined) o[k] = obj[k]; return o; };
  const stable = (v) => {
    if (Array.isArray(v)) return v.map(stable);
    if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v).sort()) if (v[k] !== undefined) o[k] = stable(v[k]); return o; }
    return v;
  };
  const appData = (obj, mapped, index) => stable({ ...rest(obj, mapped), _i: index });
  const unApp = (data) => { const o = { ...(data || {}) }; delete o._i; return o; };

  // ---------- ids locais <-> uuid ----------
  const COLLECTIONS = ['statuses', 'categories', 'choices', 'items', 'districts', 'paymentTypes', 'couriers', 'customers', 'cashiers', 'sales'];
  function makeIds() {
    const fwd = {}, rev = {}, kids = new Map();
    COLLECTIONS.forEach((c) => { fwd[c] = new Map(); rev[c] = new Map(); });
    return {
      get(c, lid) { const k = String(lid); let u = fwd[c].get(k); if (!u) { u = uuid4(); fwd[c].set(k, u); rev[c].set(u, Number(lid)); } return u; },
      peek(c, lid) { return lid == null ? null : fwd[c].get(String(lid)) || null; },
      set(c, lid, u) { fwd[c].set(String(lid), u); rev[c].set(u, Number(lid)); },
      local(c, u) { return u == null ? null : rev[c].get(u) ?? null; },
      child(key) { return kids.get(key) || det(key); },
      setChild(key, u) { kids.set(key, u); },
      clear() { COLLECTIONS.forEach((c) => { fwd[c].clear(); rev[c].clear(); }); kids.clear(); },
    };
  }

  const TABLE_ORDER = ['order_statuses', 'cancel_reasons', 'menu_categories', 'option_groups', 'option_items', 'products', 'product_variations',
    'product_option_groups', 'delivery_districts', 'payment_types', 'couriers', 'customers', 'customer_phones', 'customer_addresses',
    'cashiers', 'cashier_movements', 'orders', 'order_items', 'payments', 'order_status_history'];
  const PK = { product_option_groups: ['product_id', 'group_id'] };
  const pkOf = (table) => PK[table] || ['id'];
  const keyOf = (table, row) => pkOf(table).map((c) => row[c]).join('|');
  const KNOWN_TOP = ['store', 'settings', 'statuses', 'cancelReasons', 'categories', 'choices', 'items', 'districts', 'couriers', 'paymentTypes', 'customers', 'sales', 'cashiers', 'counters'];

  // ---------- app -> banco ----------
  function toRows(core, storeId, ids) {
    const sid = storeId;
    const T = {}; TABLE_ORDER.forEach((t) => { T[t] = []; });
    const g = (c, l) => ids.get(c, l);
    const typeOfStatus = (lid) => ((core.statuses || []).find((s) => s.id === lid) || {}).type || 'production';

    (core.statuses || []).forEach((s, i) => T.order_statuses.push({
      id: g('statuses', s.id), store_id: sid, name: s.name, sort_order: int(s.order), kind: s.type, limit_minutes: int(s.limit_minutes), sound: !!s.sound,
      app_data: appData(s, ['id', 'name', 'order', 'type', 'limit_minutes', 'sound'], i),
    }));

    const seenReason = new Set();
    (core.cancelReasons || []).forEach((name, i) => { if (!name || seenReason.has(name)) return; seenReason.add(name); T.cancel_reasons.push({ id: det(`${sid}:cr:${name}`), store_id: sid, name, sort_order: i }); });

    (core.categories || []).forEach((c, i) => T.menu_categories.push({
      id: g('categories', c.id), store_id: sid, name: c.name, sort_order: int(c.order), enabled: c.enabled !== false,
      app_data: appData(c, ['id', 'name', 'order', 'enabled'], i),
    }));

    (core.choices || []).forEach((c, i) => {
      const gid = g('choices', c.id); const max = Math.max(1, int(c.max)); const min = Math.min(Math.max(0, int(c.min)), max);
      T.option_groups.push({ id: gid, store_id: sid, name: c.name, min_choices: min, max_choices: max, calc_method: String(c.calc_method ?? 'sum'),
        app_data: appData(c, ['id', 'name', 'min', 'max', 'options', 'calc_method'], i) });
      (c.options || []).forEach((o, j) => T.option_items.push({ id: ids.child(`${gid}:o:${j}`), group_id: gid, name: o.name, extra_price: Math.max(0, int(o.price)), sort_order: j, enabled: o.enabled !== false }));
    });

    (core.items || []).forEach((it, i) => {
      const pid = g('items', it.id);
      T.products.push({
        id: pid, store_id: sid, category_id: it.category_id != null ? ids.peek('categories', it.category_id) : null, name: it.name, description: it.description || '',
        image_path: it.img || null, sort_order: i, enabled: it.enabled !== false, available_delivery: it.available_delivery !== false,
        available_counter: it.available_counter !== false, available_table: it.available_table !== false,
        app_data: appData(it, ['id', 'name', 'category_id', 'enabled', 'variations', 'choice_ids', 'available_delivery', 'available_counter', 'available_table', 'img', 'description'], i),
      });
      (it.variations || []).forEach((v, j) => T.product_variations.push({ id: ids.child(`${pid}:v:${j}`), product_id: pid, name: v.name, price: Math.max(0, int(v.price)), sort_order: j, enabled: v.enabled !== false }));
      (it.choice_ids || []).forEach((cid, j) => { const gid = ids.peek('choices', cid); if (gid) T.product_option_groups.push({ product_id: pid, group_id: gid, sort_order: j }); });
    });

    (core.districts || []).forEach((d, i) => T.delivery_districts.push({
      id: g('districts', d.id), store_id: sid, name: d.name, fee: Math.max(0, int(d.fee)), courier_value: Math.max(0, int(d.courier_value)), enabled: d.enabled !== false,
      app_data: appData(d, ['id', 'name', 'fee', 'courier_value', 'enabled'], i),
    }));

    (core.paymentTypes || []).forEach((p, i) => T.payment_types.push({
      id: g('paymentTypes', p.id), store_id: sid, name: p.name, allows_change: !!p.allows_change, on_the_arm: !!p.on_the_arm, enabled: p.enabled !== false, sort_order: i,
      app_data: appData(p, ['id', 'name', 'allows_change', 'on_the_arm', 'enabled'], i),
    }));

    (core.couriers || []).forEach((c, i) => T.couriers.push({
      id: g('couriers', c.id), store_id: sid, name: c.name, phone: c.phone || null, vehicle: c.vehicle || null, plate: c.plate || null,
      is_default: !!c.is_default, active: c.enabled !== false,
      app_data: appData(c, ['id', 'name', 'phone', 'vehicle', 'plate', 'is_default', 'enabled'], i),
    }));

    const phoneSeen = new Set();
    (core.customers || []).forEach((c, i) => {
      const cid = g('customers', c.id);
      T.customers.push({ id: cid, store_id: sid, name: c.name, email: c.email || null, cpf: c.cpf || null, notes: c.notes || '', credit_limit: Math.max(0, int(c.credit_limit)), balance: int(c.balance),
        app_data: appData(c, ['id', 'name', 'phones', 'address', 'number', 'complement', 'district_id', 'cpf', 'email', 'notes', 'credit_limit', 'balance'], i) });
      (c.phones || []).forEach((ph, j) => { if (!ph || phoneSeen.has(ph)) return; phoneSeen.add(ph); T.customer_phones.push({ id: ids.child(`${cid}:p:${j}`), store_id: sid, customer_id: cid, phone: ph, sort_order: j }); });
      if (c.address || c.number || c.complement) T.customer_addresses.push({ id: ids.child(`${cid}:a:0`), store_id: sid, customer_id: cid, street: c.address || '', number: c.number || '', complement: c.complement || '',
        district_id: c.district_id != null ? ids.peek('districts', c.district_id) : null, is_default: true });
    });

    (core.cashiers || []).forEach((c, i) => {
      const kid = g('cashiers', c.id);
      T.cashiers.push({ id: kid, store_id: sid, opened_at: c.opened_at, closed_at: c.closed_at || null, opening_amount: Math.max(0, int(c.opening_amount)),
        expected_cash: c.expected_cash == null ? null : int(c.expected_cash), counted_cash: c.counted_cash == null ? null : int(c.counted_cash),
        app_data: appData(c, ['id', 'opened_at', 'closed_at', 'opening_amount', 'moves', 'expected_cash', 'counted_cash'], i) });
      (c.moves || []).forEach((m, j) => T.cashier_movements.push({ id: ids.child(`${kid}:m:${j}`), cashier_id: kid, kind: m.kind, amount: Math.max(1, int(m.amount)), note: m.note || '', created_at: m.at || c.opened_at }));
    });

    const MAPPED_SALE = ['id', 'number', 'business_day', 'created_at', 'channel', 'customer_id', 'address', 'district_id', 'delivery_fee', 'items', 'discount', 'increase',
      'payments', 'notes', 'scheduled_for', 'status_id', 'status_entered_at', 'history', 'canceled', 'cashier_id', 'courier_id', 'courier_value', 'cancel_reason'];
    (core.sales || []).forEach((s, i) => {
      const oid = g('sales', s.id); const t = s.totals || {};
      const paid = int(t.paid); const total = int(t.total);
      T.orders.push({
        id: oid, store_id: sid, local_id: s.id, number: int(s.number), business_day: s.business_day, channel: s.channel, status: typeOfStatus(s.status_id),
        customer: {}, delivery: { address: s.address || '', district_id: s.district_id != null ? ids.peek('districts', s.district_id) : null, courier_value: int(s.courier_value) },
        items_total: int(t.items), delivery_fee: int(s.delivery_fee), service_fee: 0, discount: int(s.discount), increase: int(s.increase), total, paid,
        payment_status: paid >= total && total > 0 ? 'paid' : paid > 0 ? 'partial' : 'pending', notes: s.notes || '', scheduled_for: s.scheduled_for || null, created_at: s.created_at,
        status_id: ids.peek('statuses', s.status_id), status_entered_at: s.status_entered_at || null, canceled: !!s.canceled,
        customer_id: s.customer_id != null ? ids.peek('customers', s.customer_id) : null, cashier_id: s.cashier_id != null ? ids.peek('cashiers', s.cashier_id) : null,
        courier_id: s.courier_id != null ? ids.peek('couriers', s.courier_id) : null, cancel_reason: s.cancel_reason || null,
        app_data: appData(s, MAPPED_SALE, i),
      });
      (s.items || []).forEach((l, j) => T.order_items.push({ id: ids.child(`${oid}:i:${j}`), order_id: oid, product_id: l.item_id != null ? ids.peek('items', l.item_id) : null, name: l.name, variation: l.variation || null,
        quantity: Number(l.quantity) || 1, unit_price: int(l.unit_price), options: stable(l.options || []), notes: l.notes || '', sort_order: j }));
      (s.payments || []).forEach((p, j) => {
        const pt = (core.paymentTypes || []).find((x) => x.id === p.payment_type_id);
        T.payments.push({ id: ids.child(`${oid}:pay:${j}`), order_id: oid, method: pt ? pt.name : 'Pagamento', provider: p.provider || null,
          provider_payment_id: p.provider_payment_id || (p.provider === 'asaas' ? s.payment_provider_id || null : null), amount: int(p.amount), status: p.status || (paid >= total && total > 0 ? 'paid' : 'pending'),
          metadata: stable({ payment_type_id: ids.peek('paymentTypes', p.payment_type_id), extra: rest(p, ['payment_type_id', 'amount', 'provider', 'provider_payment_id', 'status']) }) });
      });
      (s.history || []).forEach((h, j) => T.order_status_history.push({ id: ids.child(`${oid}:h:${j}`), order_id: oid, status: ids.peek('statuses', h.status_id) || String(h.status_id), entered_at: h.at, duration_seconds: h.duration_seconds == null ? null : int(h.duration_seconds) }));
    });

    const theme = (core.settings || {}).THEME;
    const store = {
      name: (core.store || {}).name || 'Loja', delivery_minutes: int((core.store || {}).delivery_minutes) || 50, pickup_minutes: int((core.store || {}).pickup_minutes) || 20,
      theme: ['normal', 'dark', 'brand'].includes(theme) ? theme : 'normal',
      settings: stable({ settings: core.settings || {}, store: rest(core.store || {}, ['name', 'delivery_minutes', 'pickup_minutes']), counters: core.counters || {}, extra: rest(core, KNOWN_TOP) }),
    };
    return { store, tables: T };
  }

  // ---------- banco -> app ----------
  const sortRows = (rows, ...fields) => [...(rows || [])].sort((a, b) => {
    for (const f of fields) { const x = f(a), y = f(b); if (x < y) return -1; if (x > y) return 1; }
    return 0;
  });
  const bySO = (r) => r.sort_order ?? 0; const byI = (r) => (r.app_data && r.app_data._i) ?? 0; const byCreated = (r) => r.created_at || ''; const byId = (r) => r.id;

  // Agrupa as linhas-filhas por pai (na mesma ordem usada ao gravar) e registra os ids reais delas.
  // Assim, filhas criadas pelo servidor (ex.: itens de um pedido do site) não são duplicadas quando o app as edita.
  function indexChildren(R, ids) {
    const group = (rows, col, order, tag) => {
      const out = {};
      sortRows(rows, ...order).forEach((r) => { (out[r[col]] ||= []).push(r); });
      Object.entries(out).forEach(([parent, arr]) => arr.forEach((r, j) => ids.setChild(parent + ':' + tag + ':' + j, r.id)));
      return out;
    };
    const ctx = {};
    ctx.optsOf = group(R.option_items, 'group_id', [bySO, byId], 'o');
    ctx.varsOf = group(R.product_variations, 'product_id', [bySO, byId], 'v');
    ctx.grpsOf = {}; sortRows(R.product_option_groups, bySO).forEach((x) => { (ctx.grpsOf[x.product_id] ||= []).push(x); });
    ctx.phonesOf = group(R.customer_phones, 'customer_id', [bySO, byId], 'p');
    ctx.addrOf = {}; (R.customer_addresses || []).forEach((a) => { if (!ctx.addrOf[a.customer_id] || a.is_default) ctx.addrOf[a.customer_id] = a; });
    Object.entries(ctx.addrOf).forEach(([c, a]) => ids.setChild(c + ':a:0', a.id));
    ctx.movesOf = group(R.cashier_movements, 'cashier_id', [byCreated, byId], 'm');
    ctx.itemsOf = group(R.order_items, 'order_id', [bySO, byId], 'i');
    ctx.payOf = group(R.payments, 'order_id', [byCreated, byId], 'pay');
    ctx.histOf = group(R.order_status_history, 'order_id', [(h) => h.entered_at, byId], 'h');
    return ctx;
  }

  function customerFromRow(r, lid, ctx, ids) {
    const a = ctx.addrOf[r.id];
    return Object.assign({ id: lid, name: r.name, phones: (ctx.phonesOf[r.id] || []).map((p) => p.phone), address: a ? a.street : '', number: a ? a.number : '', complement: a ? a.complement : '',
      district_id: a && a.district_id ? ids.local('districts', a.district_id) : null, cpf: r.cpf || '', notes: r.notes || '', credit_limit: r.credit_limit, balance: r.balance }, r.email ? { email: r.email } : {}, unApp(r.app_data));
  }

  function saleFromRow(r, lid, ctx, ids, defaultStatusId) {
    const d = r.delivery || {};
    const s = { id: lid, number: r.number, business_day: r.business_day, created_at: r.created_at, channel: r.channel,
      customer_id: r.customer_id ? ids.local('customers', r.customer_id) : null, address: d.address || '', district_id: d.district_id ? ids.local('districts', d.district_id) : null,
      delivery_fee: r.delivery_fee, discount: r.discount, increase: r.increase, notes: r.notes || '', scheduled_for: r.scheduled_for || null,
      items: (ctx.itemsOf[r.id] || []).map((l) => Object.assign({ name: l.name, variation: l.variation || 'Único', unit_price: l.unit_price, quantity: Number(l.quantity), options: l.options || [], notes: l.notes || '' },
        l.product_id ? { item_id: ids.local('items', l.product_id) } : {})),
      payments: (ctx.payOf[r.id] || []).map((p) => {
        const payment = Object.assign({ payment_type_id: (p.metadata && p.metadata.payment_type_id) ? ids.local('paymentTypes', p.metadata.payment_type_id) : null, amount: p.amount }, (p.metadata && p.metadata.extra) || {});
        if (p.provider) payment.provider = p.provider;
        if (p.provider_payment_id) payment.provider_payment_id = p.provider_payment_id;
        if (p.provider && p.status) payment.status = p.status;
        return payment;
      }),
      status_id: (r.status_id ? ids.local('statuses', r.status_id) : null) ?? defaultStatusId, status_entered_at: r.status_entered_at || r.created_at, canceled: r.canceled,
      history: (ctx.histOf[r.id] || []).map((h) => Object.assign({ status_id: ids.local('statuses', h.status) ?? defaultStatusId, at: h.entered_at || r.status_entered_at || r.created_at }, h.duration_seconds != null ? { duration_seconds: h.duration_seconds } : {})),
      cashier_id: r.cashier_id ? ids.local('cashiers', r.cashier_id) : null };
    if (r.courier_id) { s.courier_id = ids.local('couriers', r.courier_id); s.courier_value = d.courier_value || 0; }
    if (r.cancel_reason) s.cancel_reason = r.cancel_reason;
    const sale = Object.assign(s, unApp(r.app_data));
    if (!sale.totals) sale.totals = { items: r.items_total || 0, fee: r.delivery_fee || 0, total: r.total || 0, paid: r.paid || 0, change: 0, remaining: Math.max(0, (r.total || 0) - (r.paid || 0)) };
    if (!sale.history.length && sale.status_id != null) sale.history.push({ status_id: sale.status_id, at: sale.status_entered_at || sale.created_at });
    return sale;
  }

  function fromRows(R, ids) {
    ids.clear();
    const st = R.store || {}; const sset = st.settings || {};
    const core = Object.assign({}, sset.extra || {});
    core.store = Object.assign({ name: st.name, delivery_minutes: st.delivery_minutes, pickup_minutes: st.pickup_minutes }, sset.store || {});
    core.settings = Object.assign({}, sset.settings || {});
    if (st.theme && !core.settings.THEME) core.settings.THEME = st.theme;
    core.counters = sset.counters || {};

    core.statuses = sortRows(R.order_statuses, bySO, byI, byId).map((r, i) => { ids.set('statuses', i + 1, r.id); return Object.assign({ id: i + 1, name: r.name, order: r.sort_order, type: r.kind, limit_minutes: r.limit_minutes, sound: r.sound }, unApp(r.app_data)); });
    core.cancelReasons = sortRows(R.cancel_reasons, bySO, byCreated).map((r) => r.name);
    core.categories = sortRows(R.menu_categories, bySO, byI, byId).map((r, i) => { ids.set('categories', i + 1, r.id); return Object.assign({ id: i + 1, name: r.name, order: r.sort_order, enabled: r.enabled }, unApp(r.app_data)); });

    const ctx = indexChildren(R, ids);
    core.choices = sortRows(R.option_groups, byI, byCreated, byId).map((r, i) => {
      ids.set('choices', i + 1, r.id);
      return Object.assign({ id: i + 1, name: r.name, min: r.min_choices, max: r.max_choices, options: (ctx.optsOf[r.id] || []).map((o, j) => Object.assign({ id: j + 1, name: o.name, price: o.extra_price }, o.enabled === false ? { enabled: false } : {})) },
        r.calc_method && r.calc_method !== 'sum' ? { calc_method: r.calc_method } : {}, unApp(r.app_data));
    });
    core.items = sortRows(R.products, bySO, byI, byId).map((r, i) => {
      ids.set('items', i + 1, r.id);
      const it = { id: i + 1, name: r.name, category_id: r.category_id ? ids.local('categories', r.category_id) : null, enabled: r.enabled,
        variations: (ctx.varsOf[r.id] || []).map((v, j) => Object.assign({ id: j + 1, name: v.name, price: v.price }, v.enabled === false ? { enabled: false } : {})),
        choice_ids: (ctx.grpsOf[r.id] || []).map((x) => ids.local('choices', x.group_id)).filter((x) => x != null),
        available_delivery: r.available_delivery, available_counter: r.available_counter, available_table: r.available_table };
      if (r.image_path) it.img = r.image_path;
      if (r.description) it.description = r.description;
      return Object.assign(it, unApp(r.app_data));
    });
    core.districts = sortRows(R.delivery_districts, byI, byCreated, byId).map((r, i) => { ids.set('districts', i + 1, r.id); return Object.assign({ id: i + 1, name: r.name, fee: r.fee, courier_value: r.courier_value, enabled: r.enabled }, unApp(r.app_data)); });
    core.paymentTypes = sortRows(R.payment_types, bySO, byId).map((r, i) => { ids.set('paymentTypes', i + 1, r.id); return Object.assign({ id: i + 1, name: r.name, allows_change: r.allows_change, enabled: r.enabled }, r.on_the_arm ? { on_the_arm: true } : {}, unApp(r.app_data)); });
    core.couriers = sortRows(R.couriers, byI, byCreated, byId).map((r, i) => { ids.set('couriers', i + 1, r.id); return Object.assign({ id: i + 1, name: r.name, phone: r.phone || '', enabled: r.active }, r.vehicle ? { vehicle: r.vehicle } : {}, r.plate ? { plate: r.plate } : {}, r.is_default ? { is_default: true } : {}, unApp(r.app_data)); });
    core.customers = sortRows(R.customers, byI, byCreated, byId).map((r, i) => { ids.set('customers', i + 1, r.id); return customerFromRow(r, i + 1, ctx, ids); });
    core.cashiers = sortRows(R.cashiers, (r) => r.opened_at, byId).map((r, i) => {
      ids.set('cashiers', i + 1, r.id);
      const c = { id: i + 1, opened_at: r.opened_at, closed_at: r.closed_at, opening_amount: r.opening_amount, moves: (ctx.movesOf[r.id] || []).map((m) => ({ kind: m.kind, amount: m.amount, note: m.note, at: m.created_at })) };
      if (r.expected_cash != null) c.expected_cash = r.expected_cash; if (r.counted_cash != null) c.counted_cash = r.counted_cash;
      return Object.assign(c, unApp(r.app_data));
    });
    const defaultStatusId = (core.statuses.find((status) => status.type === 'production') || core.statuses[0] || {}).id ?? null;
    core.sales = sortRows(R.orders, byCreated, (r) => r.number, byId).map((r, i) => { ids.set('sales', i + 1, r.id); return saleFromRow(r, i + 1, ctx, ids, defaultStatusId); });
    return core;
  }

  /* Mescla pedidos e clientes remotos, preservando os IDs locais.
   * R traz as linhas dos pedidos alterados: orders, order_items, payments, order_status_history, customers, customer_phones, customer_addresses.
   * Devolve os ids locais dos pedidos novos, na ordem de chegada. */
  function mergeOrders(core, ids, R) {
    const ctx = indexChildren(R, ids); const added = [];
    const defaultStatusId = ((core.statuses || []).find((status) => status.type === 'production') || (core.statuses || [])[0] || {}).id ?? null;
    const nextId = (list) => (list || []).reduce((m, x) => Math.max(m, x.id || 0), 0) + 1;
    core.customers = core.customers || []; core.sales = core.sales || [];
    for (const r of sortRows(R.customers, byCreated, byId)) {
      if (ids.local('customers', r.id) != null) continue;
      const lid = nextId(core.customers); ids.set('customers', lid, r.id); core.customers.push(customerFromRow(r, lid, ctx, ids));
    }
    for (const r of sortRows(R.orders, byCreated, (x) => x.number, byId)) {
      const existing = ids.local('sales', r.id);
      if (existing != null) {
        const index = core.sales.findIndex((sale) => sale.id === existing);
        if (index !== -1) core.sales[index] = saleFromRow(r, existing, ctx, ids, defaultStatusId);
        continue;
      }
      const lid = nextId(core.sales); ids.set('sales', lid, r.id); core.sales.push(saleFromRow(r, lid, ctx, ids, defaultStatusId)); added.push(lid);
      if (core.counters && core.counters.day === r.business_day) core.counters.delivery_number = Math.max(core.counters.delivery_number || 0, r.number);
    }
    return added;
  }

  // ---------- sincronização por diferença ----------
  function indexRows(tables) {
    const out = {};
    for (const t of TABLE_ORDER) { const m = new Map(); for (const row of tables[t] || []) m.set(keyOf(t, row), JSON.stringify(row)); out[t] = m; }
    return out;
  }
  const chunk = (arr, n) => { const out = []; for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };

  /* Envia ao banco só o que mudou desde `shadow`. Apaga primeiro (evita conflito de telefone único), depois grava.
   * Devolve { shadow, stats }. Em erro lança; o que já foi enviado fica registrado no shadow devolvido em err.shadow. */
  async function pushDiff(client, storeId, desired, shadow) {
    const cur = indexRows(desired.tables); const prev = shadow && shadow.tables ? shadow.tables : {};
    const next = { tables: {}, store: shadow ? shadow.store : null };
    TABLE_ORDER.forEach((t) => { next.tables[t] = new Map(prev[t] || []); });
    const stats = { upserts: 0, deletes: 0 };
    const fail = (where, error) => { const e = new Error(`${where}: ${error.message || error}`); e.shadow = next; throw e; };
    try {
      for (const t of [...TABLE_ORDER].reverse()) {
        const gone = [...(prev[t] || new Map()).keys()].filter((k) => !cur[t].has(k));
        if (!gone.length) continue;
        const pk = pkOf(t);
        if (pk.length === 1) { for (const part of chunk(gone, 100)) { const { error } = await client.from(t).delete().in('id', part); if (error) fail(`apagar ${t}`, error); } }
        else for (const k of gone) { const vals = k.split('|'); let q = client.from(t).delete(); pk.forEach((c, i) => { q = q.eq(c, vals[i]); }); const { error } = await q; if (error) fail(`apagar ${t}`, error); }
        gone.forEach((k) => next.tables[t].delete(k)); stats.deletes += gone.length;
      }
      const storeJson = JSON.stringify(desired.store);
      if (!shadow || shadow.store !== storeJson) { const { error } = await client.from('stores').update(desired.store).eq('id', storeId); if (error) fail('atualizar loja', error); next.store = storeJson; }
      for (const t of TABLE_ORDER) {
        const rows = (desired.tables[t] || []).filter((r) => (prev[t] || new Map()).get(keyOf(t, r)) !== cur[t].get(keyOf(t, r)));
        for (const part of chunk(rows, 200)) {
          const { error } = await client.from(t).upsert(part, { onConflict: pkOf(t).join(',') }); if (error) fail(`gravar ${t}`, error);
          part.forEach((r) => next.tables[t].set(keyOf(t, r), cur[t].get(keyOf(t, r)))); stats.upserts += part.length;
        }
      }
    } catch (e) { if (!e.shadow) e.shadow = next; throw e; }
    return { shadow: next, stats };
  }
  const shadowFrom = (desired) => ({ tables: indexRows(desired.tables), store: JSON.stringify(desired.store) });

  // ---------- catálogo de exemplo (seed) -> core ----------
  const DEFAULT_STATUSES = [
    { id: 1, name: 'Agendamento', order: 1, type: 'scheduled', limit_minutes: 30, sound: false },
    { id: 2, name: 'Em preparo', order: 2, type: 'production', limit_minutes: 30, sound: true },
    { id: 3, name: 'Aguardando entrega', order: 3, type: 'waiting', limit_minutes: 15, sound: true },
    { id: 4, name: 'Saiu para entrega', order: 4, type: 'indelivery', limit_minutes: 40, sound: true },
    { id: 5, name: 'Entregue', order: 5, type: 'done', limit_minutes: 0, sound: false },
    { id: 6, name: 'Cancelados', order: 6, type: 'cancel', limit_minutes: 0, sound: false },
  ];
  function seedToCore(seed, opts) {
    const o = Object.assign({ storeName: seed.store.name, withMenu: true, today: new Date().toLocaleDateString('sv-SE') }, opts || {});
    const catId = {}; const grpId = {};
    const categories = o.withMenu ? seed.categories.map((c, i) => { catId[c.key] = i + 1; return { id: i + 1, name: c.name, order: c.sort, enabled: c.enabled }; }) : [];
    const choices = o.withMenu ? seed.option_groups.map((gx, i) => { grpId[gx.key] = i + 1; return { id: i + 1, name: gx.name, min: Math.min(gx.min, Math.max(1, gx.max)), max: Math.max(1, gx.max), calc_method: gx.calc_method,
      options: gx.items.slice().sort((a, b) => a.sort - b.sort).map((x, j) => Object.assign({ id: j + 1, name: x.name, price: x.extra_price }, x.enabled ? {} : { enabled: false })) }; }) : [];
    const items = o.withMenu ? seed.products.slice().sort((a, b) => (a.sort - b.sort) || a.name.localeCompare(b.name)).map((p, i) => Object.assign({
      id: i + 1, name: p.name, category_id: p.category_key ? catId[p.category_key] : null, enabled: p.enabled,
      variations: p.variations.map((v, j) => ({ id: j + 1, name: v.name, price: v.price })), choice_ids: p.group_keys.map((k) => grpId[k]).filter(Boolean),
      available_delivery: true, available_counter: true, available_table: true }, p.image ? { img: p.image } : {}, p.description ? { description: p.description } : {})) : [];
    return {
      store: { name: o.storeName, open: true, delivery_minutes: 50, pickup_minutes: 20 },
      settings: { DAILY_RESET_DELIVERY_NUMBER: 1, SHOW_VALUES_CASHIER_CLOSE: 1, REQUIRE_REASON_TO_CANCEL: 1, SOUND_ALERT: 1, THEME: 'normal' },
      statuses: DEFAULT_STATUSES.map((s) => ({ ...s })),
      cancelReasons: ['Cliente desistiu', 'Endereço não atendido', 'Item em falta', 'Pedido duplicado'],
      categories, choices, items,
      districts: o.withMenu ? seed.districts.map((d, i) => ({ id: i + 1, name: d.name, fee: d.fee, courier_value: d.courier_value, enabled: d.enabled, city: d.city })) : [],
      couriers: [],
      paymentTypes: seed.payment_types.map((p, i) => ({ id: i + 1, name: p.name, allows_change: p.allows_change, enabled: p.enabled, ...(p.on_the_arm ? { on_the_arm: true } : {}) })),
      customers: [], sales: [], cashiers: [], counters: { day: o.today, delivery_number: 0 },
    };
  }

  return { uuid4, det, makeIds, toRows, fromRows, mergeOrders, pushDiff, shadowFrom, seedToCore, indexRows, TABLE_ORDER, pkOf, keyOf, stable };
});
