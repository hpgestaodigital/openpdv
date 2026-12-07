// Testes da camada de sincronização, com um "banco" falso em memória. Uso: node tests/cloud-map.test.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const M = require('../cloud-map.js');
const here = path.dirname(fileURLToPath(import.meta.url));
const STORE = '11111111-1111-4111-8111-111111111111';
const seed = JSON.parse(fs.readFileSync(path.join(here, '../seed/demo-catalog.json'), 'utf8'));

let pass = 0, fail = 0;
const ok = (cond, msg, extra) => { if (cond) { pass++; console.log('  ok  ', msg); } else { fail++; console.log('  FALHOU', msg, extra ?? ''); } };
const canon = (v) => JSON.stringify(M.stable(v));

// ---- banco falso: guarda linhas por tabela, com a mesma semântica de upsert/delete do PostgREST ----
class FakeDb {
  constructor() { this.t = {}; this.log = []; TABLES.forEach((n) => { this.t[n] = new Map(); }); this.store = { id: STORE }; }
  from(table) {
    const db = this;
    return {
      upsert(rows, opts) {
        const pk = opts.onConflict.split(',');
        for (const r of rows) { const k = pk.map((c) => r[c]).join('|'); db.t[table].set(k, { ...(db.t[table].get(k) || {}), ...JSON.parse(JSON.stringify(r)) }); }
        db.log.push(['upsert', table, rows.length]); return Promise.resolve({ error: null });
      },
      update(row) { return { eq() { db.store = { ...db.store, ...row }; db.log.push(['update', 'stores', 1]); return Promise.resolve({ error: null }); } }; },
      delete() {
        const filters = [];
        const run = () => { let n = 0; for (const [k, r] of [...db.t[table]]) if (filters.every(([c, vals]) => vals.includes(r[c]))) { db.t[table].delete(k); n++; } db.log.push(['delete', table, n]); return Promise.resolve({ error: null }); };
        const b = { in(c, vals) { filters.push([c, vals]); return b; }, eq(c, v) { filters.push([c, [v]]); return b; }, then(res, rej) { return run().then(res, rej); } };
        return b;
      },
    };
  }
  remote() { const R = { store: { name: this.store.name, delivery_minutes: this.store.delivery_minutes, pickup_minutes: this.store.pickup_minutes, theme: this.store.theme, settings: this.store.settings } }; for (const n of TABLES) R[n] = [...this.t[n].values()]; return R; }
}
const TABLES = M.TABLE_ORDER;

async function sync(db, core, ids, shadow) { const d = M.toRows(core, STORE, ids); const r = await M.pushDiff(db, STORE, d, shadow); return { shadow: r.shadow, stats: r.stats, desired: d }; }

console.log('1) Catálogo de exemplo: carga inicial e ida e volta');
const core1 = M.seedToCore(seed);
const idsA = M.makeIds(); const dbx = new FakeDb();
let s1 = await sync(dbx, core1, idsA, null);
ok(core1.items.length === 11 && core1.choices.length === 4 && core1.districts.length === 6, `seed gera 11 produtos, 4 grupos, 6 bairros (${core1.items.length}/${core1.choices.length}/${core1.districts.length})`);
ok(dbx.t.products.size === 11 && dbx.t.option_items.size === 12 && dbx.t.product_variations.size === core1.items.reduce((a, i) => a + i.variations.length, 0), 'linhas no banco: produtos, opções e variações');
ok(dbx.t.product_option_groups.size === core1.items.reduce((a, i) => a + i.choice_ids.length, 0), 'ligações produto↔complemento gravadas');
const idsB = M.makeIds(); const back1 = M.fromRows(dbx.remote(), idsB);
ok(canon(back1) === canon(core1), 'catálogo carregado do banco é idêntico ao original', canon(back1).length + ' vs ' + canon(core1).length);
if (canon(back1) !== canon(core1)) { for (const k of Object.keys(core1)) if (canon(back1[k]) !== canon(core1[k])) console.log('     difere em:', k, canon(back1[k]).slice(0, 220), '|', canon(core1[k]).slice(0, 220)); }

console.log('2) Sem mudança, nada é enviado');
const again = await sync(dbx, back1, idsB, M.shadowFrom(M.toRows(back1, STORE, idsB)));
ok(again.stats.upserts === 0 && again.stats.deletes === 0, 'segunda sincronização envia 0 linhas', JSON.stringify(again.stats));

console.log('3) Cliente, caixa e pedido completo');
const core2 = JSON.parse(JSON.stringify(back1));
core2.customers.push({ id: 1, name: 'Fulano de Teste', phones: ['11900000000', '11900000001'], address: 'Rua Exemplo', number: '10', complement: 'ap 2', district_id: 2, cpf: '', notes: 'cliente frequente', credit_limit: 10000, balance: 0 });
core2.couriers.push({ id: 1, name: 'Motoboy 1', phone: '11900000002', enabled: true, vehicle: 'Moto', plate: 'ABC1D23', is_default: true });
core2.cashiers.push({ id: 1, opened_at: '2026-11-09T12:00:00.000Z', closed_at: null, opening_amount: 10000, moves: [{ kind: 'sangria', amount: 2000, note: 'banco', at: '2026-11-09T13:00:00.000Z' }] });
const prod = core2.items.find((i) => i.name.startsWith('Produto exemplo 1'));
const pix = core2.paymentTypes.findIndex((p) => p.name === 'Pix') + 1;
const sale = { id: 1, number: 1, business_day: '2026-11-09', created_at: '2026-11-09T14:00:00.000Z', channel: 'delivery', customer_id: 1, address: 'Rua Exemplo, 10, ap 2', district_id: 2, delivery_fee: 800,
  items: [{ item_id: prod.id, name: prod.name, variation: 'Único', unit_price: 2290, quantity: 2, options: [{ group: 'Escolha uma opção', name: 'Opção A', price: 0 }, { group: 'Adicionais', name: 'Adicional 1', price: 200 }], notes: 'embalar separado' }],
  discount: 100, increase: 0, payments: [{ payment_type_id: pix, amount: 5380 }], notes: 'portão azul', scheduled_for: null,
  totals: { items: 4980, fee: 800, total: 5680, paid: 5380, change: 0, remaining: 300 }, status_id: 2, status_entered_at: '2026-11-09T14:00:00.000Z',
  history: [{ status_id: 2, at: '2026-11-09T14:00:00.000Z' }], canceled: false, cashier_id: 1, courier_id: 1, courier_value: 400, cancel_reason: undefined, customer_label: 'Fulano' };
delete sale.cancel_reason; core2.sales.push(sale);
core2.counters = { day: '2026-11-09', delivery_number: 1 };
const idsC = idsB; let s3 = await sync(dbx, core2, idsC, M.shadowFrom(M.toRows(back1, STORE, idsC)));
ok(dbx.t.orders.size === 1 && dbx.t.order_items.size === 1 && dbx.t.payments.size === 1 && dbx.t.order_status_history.size === 1, 'pedido, item, pagamento e histórico gravados');
ok(dbx.t.customer_phones.size === 2 && dbx.t.customer_addresses.size === 1 && dbx.t.cashier_movements.size === 1, 'telefones, endereço e sangria gravados');
const ord = [...dbx.t.orders.values()][0];
ok(ord.total === 5680 && ord.paid === 5380 && ord.payment_status === 'partial' && ord.status === 'production' && ord.canceled === false, 'totais, pagamento parcial e status do pedido', JSON.stringify({ t: ord.total, p: ord.paid, ps: ord.payment_status, s: ord.status }));
ok(JSON.stringify(ord.customer) === '{}' && ord.delivery.address.includes('Rua Exemplo'), 'dados pessoais do pedido ficam em delivery/customer_id (apagáveis pela LGPD), não duplicados em customer');
const idsD = M.makeIds(); const back2 = M.fromRows(dbx.remote(), idsD);
ok(canon(back2) === canon(core2), 'tudo volta idêntico do banco (cliente, entregador, caixa, pedido)');
if (canon(back2) !== canon(core2)) { for (const k of Object.keys(core2)) if (canon(back2[k]) !== canon(core2[k])) console.log('     difere em:', k, '\n       banco :', canon(back2[k]).slice(0, 700), '\n       origem:', canon(core2[k]).slice(0, 700)); }

console.log('4) Edição e exclusão enviam só a diferença');
const core3 = JSON.parse(JSON.stringify(back2));
core3.sales[0].status_id = 3; core3.sales[0].status_entered_at = '2026-11-09T14:20:00.000Z'; core3.sales[0].history.push({ status_id: 3, at: '2026-11-09T14:20:00.000Z' }); core3.sales[0].history[0].duration_seconds = 1200;
core3.items.find((i) => i.name.startsWith('Produto exemplo 2')).enabled = false;
core3.customers[0].phones = ['11900000001'];
let sh = M.shadowFrom(M.toRows(back2, STORE, idsD)); dbx.log.length = 0;
const s4 = await sync(dbx, core3, idsD, sh);
ok(s4.stats.upserts <= 7 && s4.stats.deletes === 1, `poucas linhas enviadas (${s4.stats.upserts} gravadas, ${s4.stats.deletes} apagada)`, JSON.stringify(dbx.log));
ok(!dbx.log.some((l) => l[0] === 'upsert' && l[1] === 'products' && l[2] > 1), 'só 1 produto regravado');
const core3b = JSON.parse(JSON.stringify(core3)); core3b.customers = []; core3b.sales[0].customer_id = null;
await sync(dbx, core3b, idsD, s4.shadow);
ok(dbx.t.customers.size === 0 && dbx.t.customer_phones.size === 0, 'apagar cliente remove telefones e endereço');

console.log('5) Dois aparelhos criando o pedido nº 1 ao mesmo tempo não se sobrescrevem');
const dbm = new FakeDb(); const base = M.seedToCore(seed); const i0 = M.makeIds(); const f0 = await sync(dbm, base, i0, null);
const mk = (id, n) => ({ id, number: n, business_day: '2026-11-09', created_at: `2026-11-09T1${id}:00:00.000Z`, channel: 'balcao', customer_id: null, address: '', district_id: null, delivery_fee: 0, items: [], discount: 0, increase: 0, payments: [], notes: '', totals: { items: 0, fee: 0, total: 0, paid: 0 }, status_id: 2, status_entered_at: '2026-11-09T10:00:00.000Z', history: [], canceled: false, cashier_id: null });
const idsX = M.makeIds(); const idsY = M.makeIds(); const cx = M.fromRows(dbm.remote(), idsX); const cy = M.fromRows(dbm.remote(), idsY);
cx.sales.push(mk(1, 1)); cy.sales.push(mk(1, 1));
await sync(dbm, cx, idsX, M.shadowFrom(M.toRows(M.fromRows(dbm.remote(), M.makeIds()), STORE, M.makeIds())));
await sync(dbm, cy, idsY, null).catch(() => {});
ok(dbm.t.orders.size === 2, `2 pedidos distintos no banco (${dbm.t.orders.size})`);

console.log('6) Colunas usadas (para conferir com o banco real)');
const cols = {}; for (const t of M.TABLE_ORDER) { const set = new Set(); for (const r of [...dbx.t[t].values(), ...dbm.t[t].values()]) Object.keys(r).forEach((k) => set.add(k)); cols[t] = [...set].sort(); }
cols.stores = ['name', 'delivery_minutes', 'pickup_minutes', 'theme', 'settings'];
fs.writeFileSync(path.join(here, 'columns-used.json'), JSON.stringify(cols, null, 1));
ok(Object.keys(cols).length === M.TABLE_ORDER.length + 1, 'lista de colunas gerada em tests/columns-used.json');

console.log('7) Pedido do catálogo online chega ao PDV (criado pelo servidor, com ids próprios)');
{
  const db7 = new FakeDb(); const base7 = M.seedToCore(seed); const ids7 = M.makeIds(); const r7 = await sync(db7, base7, ids7, null);
  let core7 = M.fromRows(db7.remote(), ids7); let sh7 = M.shadowFrom(M.toRows(core7, STORE, ids7));
  const prod = core7.items.find((i) => i.name.startsWith('Produto exemplo 1')); const prodU = ids7.get('items', prod.id);
  const dist = core7.districts[1]; const distU = ids7.get('districts', dist.id); const pix = core7.paymentTypes.find((p) => p.name === 'Pix'); const pixU = ids7.get('paymentTypes', pix.id);
  const preparo = core7.statuses.find((s) => s.type === 'production'); const cozU = ids7.get('statuses', preparo.id);
  // o que a função place_public_order grava (ids aleatórios, sem app_data._i, sem local_id)
  const R = { customers: [{ id: M.uuid4(), store_id: STORE, name: 'Maria do Site', email: null, cpf: null, notes: '', credit_limit: 0, balance: 0, app_data: {}, created_at: '2026-11-09T19:30:00+00:00' }],
    customer_phones: [], customer_addresses: [], orders: [], order_items: [], payments: [], order_status_history: [] };
  const cu = R.customers[0].id; const ou = M.uuid4();
  R.customer_phones.push({ id: M.uuid4(), store_id: STORE, customer_id: cu, phone: '11900000003', sort_order: 0 });
  R.customer_addresses.push({ id: M.uuid4(), store_id: STORE, customer_id: cu, street: 'Rua do Site', number: '55', complement: '', district_id: distU, is_default: true });
  R.orders.push({ id: ou, store_id: STORE, local_id: null, number: 7, business_day: core7.counters.day, channel: 'delivery', external_source: 'catalogo_online', external_order_id: ou, status: 'production', customer: {},
    delivery: { address: 'Rua do Site, 55 - ' + dist.name, district_id: distU, courier_value: dist.courier_value }, items_total: 4580, delivery_fee: dist.fee, service_fee: 0, discount: 0, increase: 0, total: 4580 + dist.fee, paid: 4580 + dist.fee,
    payment_status: 'pending', notes: 'portão azul', scheduled_for: '2026-11-10T22:00:00+00:00', created_at: '2026-11-09T19:31:00+00:00', status_id: cozU, status_entered_at: '2026-11-09T19:31:00+00:00', canceled: false, customer_id: cu, cashier_id: null, courier_id: null, cancel_reason: null,
    app_data: { origin: 'site', pickup: false, totals: { items: 4580, fee: dist.fee, total: 4580 + dist.fee, paid: 4580 + dist.fee, change: 0, remaining: 0 } } });
  R.order_items.push({ id: M.uuid4(), order_id: ou, product_id: prodU, name: prod.name, variation: 'Único', quantity: 2, unit_price: 2290, options: [{ group: 'Escolha uma opção', name: 'Opção A', price: 0 }], notes: 'embalar para presente', sort_order: 0 });
  R.payments.push({ id: M.uuid4(), order_id: ou, method: 'Pix', provider: null, amount: 4580 + dist.fee, status: 'pending', metadata: { payment_type_id: pixU, extra: {} }, created_at: '2026-11-09T19:31:00+00:00' });
  R.order_status_history.push({ id: M.uuid4(), order_id: ou, status: cozU, entered_at: '2026-11-09T19:31:00+00:00', duration_seconds: null });
  for (const t of ['customers', 'customer_phones', 'customer_addresses', 'orders', 'order_items', 'payments', 'order_status_history']) for (const row of R[t]) db7.t[t].set(M.keyOf(t, row), row);

  const idsBefore = core7.items.map((i) => i.id).join();
  const added = M.mergeOrders(core7, ids7, R);
  ok(added.length === 1 && core7.sales.length === 1, 'o pedido novo entra no app');
  const sale = core7.sales[0], cust = core7.customers[0];
  ok(sale.channel === 'delivery' && sale.origin === 'site' && sale.number === 7 && sale.address.includes('Rua do Site') && sale.notes === 'portão azul', 'dados do pedido (canal, origem, número, endereço, observação)');
  ok(sale.scheduled_for === '2026-11-10T22:00:00+00:00', 'agendamento chega ao PDV e não fica escondido no app_data');
  ok(sale.items.length === 1 && sale.items[0].quantity === 2 && sale.items[0].item_id === prod.id && sale.items[0].options[0].name === 'Opção A' && sale.items[0].notes === 'embalar para presente', 'item aponta para o produto certo, com complemento e observação');
  ok(sale.payments[0].payment_type_id === pix.id && sale.totals.total === 4580 + dist.fee && sale.status_id === preparo.id && sale.history.length === 1, 'pagamento, total e status (Em preparo)');
  ok(cust.name === 'Maria do Site' && cust.phones[0] === '11900000003' && cust.address === 'Rua do Site' && cust.district_id === dist.id && sale.customer_id === cust.id, 'cliente criado pelo site com telefone e endereço');
  ok(core7.items.map((i) => i.id).join() === idsBefore, 'nada do que já existia foi renumerado');
  ok(core7.counters.delivery_number === 7, 'contador de pedidos do dia avança para 7');
  ok(M.mergeOrders(core7, ids7, R).length === 0 && core7.sales.length === 1, 'receber o mesmo pedido de novo não duplica');

  // o PDV altera o pedido (muda status e edita o item): não pode criar linhas duplicadas no banco
  sh7 = M.shadowFrom(M.toRows(core7, STORE, ids7));
  core7.sales[0].status_id = core7.statuses.find((s) => s.type === 'waiting').id; core7.sales[0].history.push({ status_id: core7.sales[0].status_id, at: '2026-11-09T19:40:00.000Z' });
  core7.sales[0].items[0].quantity = 3; core7.sales[0].items[0].options.push({ group: 'Adicionais', name: 'Adicional 2', price: 0 });
  await sync(db7, core7, ids7, sh7);
  ok(db7.t.order_items.size === 1 && db7.t.payments.size === 1 && db7.t.order_status_history.size === 2, `editar o pedido não duplica filhas (itens=${db7.t.order_items.size}, pagamentos=${db7.t.payments.size}, histórico=${db7.t.order_status_history.size})`);
  ok(db7.t.customer_phones.size === 1 && db7.t.customer_addresses.size === 1, 'telefone e endereço do cliente do site não duplicam');
  ok([...db7.t.order_items.values()][0].quantity === 3 && [...db7.t.orders.values()][0].status_id !== cozU, 'a edição chegou ao banco (quantidade e status)');
  const remoteEdit = db7.remote();
  core7.sales[0].status_id = preparo.id;
  ok(M.mergeOrders(core7, ids7, remoteEdit).length === 0 && core7.sales[0].id === sale.id && core7.sales[0].status_id !== preparo.id && core7.sales[0].history.length === 2, 'uma alteração remota atualiza o status e o histórico sem duplicar o pedido');
  const again7 = M.fromRows(remoteEdit, M.makeIds());
  ok(again7.sales.length === 1 && again7.sales[0].items[0].quantity === 3 && again7.sales[0].origin === 'site' && again7.sales[0].scheduled_for === '2026-11-10T22:00:00+00:00', 'recarregar do banco traz o pedido editado e o agendamento');

  const broken = db7.remote();
  broken.orders[0].status_id = null; broken.orders[0].status_entered_at = null; broken.orders[0].app_data = { origin: 'site' }; broken.order_status_history = [];
  const recovered = M.fromRows(broken, M.makeIds()).sales[0];
  ok(recovered.status_id === preparo.id && recovered.status_entered_at === broken.orders[0].created_at, 'pedido sem status recebe Em preparo e horário de entrada sem derrubar o quadro');
  ok(recovered.totals.total === broken.orders[0].total && recovered.history.length === 1, 'pedido incompleto recompõe totais e histórico para continuar visível');
}

console.log(`\n${pass} passaram, ${fail} falharam`);
process.exit(fail ? 1 : 0);
