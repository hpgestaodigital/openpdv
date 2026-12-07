/* Catálogo online em modo demonstração (sem Supabase).
 * Imita as 3 funções públicas do banco (public_menu, place_public_order_v2, public_order_status)
 * usando a loja local do PDV, guardada no navegador (localStorage 'openpdv.v1', ver demo-store.js).
 * Abra o PDV e o catálogo no mesmo endereço (ex.: http://localhost:5173 e http://localhost:5173/c/minha-loja):
 * o pedido feito no catálogo cai no quadro do PDV na hora, e o andamento mudado no PDV aparece para o cliente.
 * Serve para conhecer e demonstrar o sistema. Em produção, configure o Supabase em config.js.
 */
(function () {
  'use strict';
  const DEMO = window.OpenPDVDemo;
  const KEY = DEMO.KEY;
  const today = () => new Date().toLocaleDateString('sv-SE');
  const now = () => new Date().toISOString();
  const digits = (s) => String(s || '').replace(/\D/g, '');
  const uid = (list) => list.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16)));
  const PAY_KEYS = [['cash', /dinheiro/i], ['pix', /pix/i], ['credit', /cr[eé]dito/i], ['debit', /d[eé]bito/i]];

  function load() {
    let db = null;
    try { db = JSON.parse(localStorage.getItem(KEY)); } catch { /* sem armazenamento */ }
    if (!db || !db.store || !Array.isArray(db.items)) { db = DEMO.seed(); save(db); }   // primeira visita: cria a loja de exemplo
    db.sales ||= []; db.customers ||= []; db.counters ||= { day: today(), delivery_number: 0 };
    return db;
  }
  function save(db) { localStorage.setItem(KEY, JSON.stringify(db)); }

  // mesma regra do banco (openpdv.store_is_open): chave manual + grade semanal, no horário de Brasília
  function isOpen(store) {
    if (store.open === false) return false;
    const hours = store.opening_hours; if (!hours || typeof hours !== 'object') return true;
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((p) => [p.type, p.value]));
    const rule = hours[['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday)];
    if (!rule || !rule.enabled || !rule.start || !rule.end || rule.start === rule.end) return false;
    const t = `${parts.hour}:${parts.minute}`;
    return rule.start < rule.end ? t >= rule.start && t <= rule.end : t >= rule.start || t <= rule.end;
  }

  // ids em texto: o catálogo compara valores de <input>, que são sempre strings
  const pid = (i) => 'p' + i.id, vid = (i, v) => `p${i.id}-v${v.id}`, gid = (g) => 'g' + g.id, oid = (g, o) => `g${g.id}-o${o.id}`, did = (d) => 'd' + d.id;
  const payKey = (p) => (PAY_KEYS.find(([, re]) => re.test(p.name)) || ['pt' + p.id])[0];

  function menuOf(db) {
    const cats = (db.categories || []).filter((c) => c.enabled !== false).sort((a, b) => (a.order || 0) - (b.order || 0));
    const catIds = new Set(cats.map((c) => c.id));
    const choice = (id) => (db.choices || []).find((c) => c.id === id);
    const products = (db.items || [])
      .filter((i) => i.enabled !== false && i.available_delivery !== false && (i.variations || []).length && (i.category_id == null || catIds.has(i.category_id)))
      .map((i) => ({
        id: pid(i), category_id: i.category_id == null ? null : 'c' + i.category_id, name: i.name, description: i.description || '', image: i.image || '',
        variations: i.variations.map((v) => ({ id: vid(i, v), name: v.name, price: v.price })),
        groups: (i.choice_ids || []).map(choice).filter(Boolean).map((g) => ({ id: gid(g), name: g.name, min: g.min || 0, max: g.max || 1, options: (g.options || []).map((o) => ({ id: oid(g, o), name: o.name, price: o.price || 0 })) })),
      }));
    const seen = new Set();
    const payments = (db.paymentTypes || []).filter((p) => p.enabled !== false && !p.on_the_arm).map((p) => ({ key: payKey(p), label: p.name })).filter((p) => !seen.has(p.key) && seen.add(p.key));
    return {
      store: { name: db.store.name, open: isOpen(db.store), delivery_minutes: db.store.delivery_minutes || 50, pickup_minutes: db.store.pickup_minutes || 20, phone: db.store.phone || '', scheduling: { ...(db.store.scheduling || {}), enabled: false }, demo: true },
      categories: cats.map((c) => ({ id: 'c' + c.id, name: c.name })),
      products,
      districts: (db.districts || []).filter((d) => d.enabled !== false).map((d) => ({ id: did(d), name: d.name, fee: d.fee || 0 })).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')),
      payments,
    };
  }

  const fail = (code) => ({ data: null, error: { message: code } });

  function placeOrder(p) {
    const db = load();
    if (!isOpen(db.store)) return fail('store_closed');
    if (!p || p.hp) return fail('invalid_request');
    if (!['delivery', 'pickup'].includes(p.channel)) return fail('invalid_channel');
    const delivery = p.channel === 'delivery';
    const name = String(p.customer?.name || '').trim(); let phone = digits(p.customer?.phone);
    if (/^55\d{10,11}$/.test(phone)) phone = phone.slice(2);
    if (name.length < 2 || name.length > 80) return fail('invalid_name');
    if (phone.length < 10 || phone.length > 11) return fail('invalid_phone');
    if (!Array.isArray(p.items) || !p.items.length || p.items.length > 40) return fail('invalid_items');

    // recalcula tudo a partir do catálogo, como o servidor faz
    const lines = [];
    for (const it of p.items) {
      const item = (db.items || []).find((i) => pid(i) === it.product_id && i.enabled !== false && i.available_delivery !== false);
      const variation = item && item.variations.find((v) => vid(item, v) === it.variation_id);
      const qty = Number(it.quantity);
      if (!variation || !Number.isInteger(qty) || qty < 1 || qty > 50) return fail('invalid_items');
      const options = [];
      for (const g of (item.choice_ids || []).map((id) => (db.choices || []).find((c) => c.id === id)).filter(Boolean)) {
        const picked = (it.option_ids || []).filter((x) => String(x).startsWith(gid(g) + '-'));
        if (picked.length < (g.min || 0) || picked.length > (g.max || 1)) return fail('invalid_options');
        for (const x of picked) { const o = (g.options || []).find((op) => oid(g, op) === x); if (!o) return fail('invalid_options'); options.push({ group: g.name, name: o.name, price: o.price || 0 }); }
      }
      if ((it.option_ids || []).length !== options.length) return fail('invalid_options');
      lines.push({ item_id: item.id, name: item.name, variation: variation.name, unit_price: variation.price, quantity: qty, options, notes: String(it.notes || '').slice(0, 200) });
    }
    const itemsTotal = lines.reduce((s, l) => s + (l.unit_price + l.options.reduce((a, o) => a + o.price, 0)) * l.quantity, 0);

    let district = null, address = '';
    if (delivery) {
      district = (db.districts || []).find((d) => did(d) === p.address?.district_id && d.enabled !== false);
      if (!district) return fail('invalid_district');
      const street = String(p.address.street || '').trim(), number = String(p.address.number || '').trim(), complement = String(p.address.complement || '').trim();
      if (street.length < 3 || !number) return fail('invalid_address');
      address = [`${street}, ${number}`, complement, district.name].filter(Boolean).join(' - ');
    }
    const fee = delivery ? district.fee || 0 : 0;
    const total = itemsTotal + fee;
    const payType = (db.paymentTypes || []).find((t) => t.enabled !== false && !t.on_the_arm && payKey(t) === p.payment?.key);
    if (!payType) return fail('payment_unavailable');
    const changeFor = Number(p.payment?.change_for) || 0;
    if (changeFor && (!payType.allows_change || changeFor < total)) return fail('invalid_change');

    // cliente: acha pelo celular ou cadastra
    let customer = db.customers.find((c) => (c.phones || []).some((x) => digits(x) === phone));
    if (!customer) { customer = { id: uid(db.customers), name, phones: [phone], address: '', number: '', complement: '', district_id: null, cpf: '', notes: '', credit_limit: 0, balance: 0 }; db.customers.push(customer); }
    if (delivery) Object.assign(customer, { address: p.address.street.trim(), number: p.address.number.trim(), complement: (p.address.complement || '').trim(), district_id: district.id });

    if (db.settings?.DAILY_RESET_DELIVERY_NUMBER && db.counters.day !== today()) db.counters = { day: today(), delivery_number: 0 };
    db.counters.delivery_number = Math.max(db.counters.delivery_number || 0, ...db.sales.filter((s) => s.business_day === today()).map((s) => s.number || 0)) + 1;
    const statuses = [...(db.statuses || [])].sort((a, b) => a.order - b.order);
    const first = statuses.find((s) => s.type === 'production') || statuses[0];
    const publicId = uuid();
    const sale = {
      id: uid(db.sales), number: db.counters.delivery_number, business_day: today(), created_at: now(),
      channel: delivery ? 'delivery' : 'balcao', customer_id: customer.id, address, district_id: delivery ? district.id : null, delivery_fee: fee,
      items: lines, discount: 0, increase: 0,
      payments: [{ payment_type_id: payType.id, amount: Math.max(total, changeFor || 0), provider: 'manual', status: 'declared' }],
      notes: [String(p.notes || '').slice(0, 300), changeFor ? `Troco para ${(changeFor / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}` : ''].filter(Boolean).join(' · '),
      scheduled_for: null,
      totals: { items: itemsTotal, fee, total, paid: Math.max(total, changeFor || 0), change: changeFor > total ? changeFor - total : 0, remaining: 0 },
      status_id: first.id, status_entered_at: now(), history: [{ status_id: first.id, at: now() }], canceled: false, cashier_id: (db.cashiers || []).find((c) => !c.closed_at)?.id || null,
      origin: 'site', external_order_id: publicId, public_id: publicId, payment_status: 'pending',
    };
    db.sales.push(sale); save(db);
    try { const bc = new BroadcastChannel('openpdv-orders'); bc.postMessage({ type: 'incoming', sale_id: sale.id, origin: 'site' }); bc.close(); } catch { /* o PDV também recarrega pelo evento storage */ }
    return { data: { order_id: publicId, number: sale.number, total, eta_minutes: delivery ? db.store.delivery_minutes : db.store.pickup_minutes, payment_token: null }, error: null };
  }

  function orderStatus(id) {
    const db = load();
    const sale = db.sales.find((s) => s.public_id === id); if (!sale) return { data: null, error: null };
    const st = (db.statuses || []).find((s) => s.id === sale.status_id);
    return { data: { number: sale.number, status: sale.canceled ? 'Cancelado' : (st?.name || 'Recebido'), kind: sale.canceled ? 'cancel' : (st?.type || 'production'), canceled: !!sale.canceled, created_at: sale.created_at,
      channel: sale.channel, total: sale.totals.total, store: db.store.name, eta_minutes: sale.channel === 'delivery' ? db.store.delivery_minutes : db.store.pickup_minutes, payment_status: 'pending' }, error: null };
  }

  // Imita o cliente do Supabase usado em catalogo.js. No modo demonstração não há conta: o cliente já entra "conectado".
  window.OpenPDVCatalogDemo = {
    client() {
      const session = () => { let c = {}; try { c = JSON.parse(localStorage.getItem('openpdv.catalogo.demo.customer')) || {}; } catch { /* ignora */ } return { user: { user_metadata: { full_name: c.name || '', phone: c.phone || '' } } }; };
      return {
        demo: true,
        auth: {
          getSession: async () => ({ data: { session: session() }, error: null }),
          signInWithPassword: async () => ({ data: { session: session() }, error: null }),
          signOut: async () => ({ error: null }),
        },
        async rpc(fn, args) {
          await new Promise((r) => setTimeout(r, 150));   // parece uma chamada de rede
          try {
            if (fn === 'public_menu') return { data: menuOf(load()), error: null };
            if (fn === 'place_public_order_v2' || fn === 'place_public_order') {
              const res = placeOrder(args.p);
              if (!res.error) try { localStorage.setItem('openpdv.catalogo.demo.customer', JSON.stringify({ name: args.p.customer.name, phone: digits(args.p.customer.phone) })); } catch { /* ignora */ }
              return res;
            }
            if (fn === 'public_order_status') return orderStatus(args.p_order);
            return fail('unknown_function');
          } catch (err) { return fail(String(err && err.message || err)); }
        },
      };
    },
  };
})();
